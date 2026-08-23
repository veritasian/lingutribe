// Resource routes — CRUD + transcribe + analysis cache.
import express from "express";
import fs from "fs";
import path from "path";
import { getDb, genId, typeDir, resolveResourceFile } from "../db.js";
import { transcribeFile, alignFile } from "../engines/index.js";
import { collapseRepetition } from "../segments.js";
import {
  readAnalysisCache,
  writeAnalysisCache,
  fingerprintFile,
  probeDuration,
  computePeaks,
  buildSegmentsFromWords,
  type AnalysisCache,
} from "../analysis.js";

interface ResourcesCtx {
  now: () => number;
  readSettings: () => any;
  upload: any;
}

export function registerResourcesRoutes(app: express.Express, ctx: ResourcesCtx) {
  const { now, readSettings, upload } = ctx;
// --- Resources ---
app.get("/api/resources", (req, res) => {
  const includeArchived = req.query.includeArchived === "1" || req.query.includeArchived === "true";
  const sql = includeArchived
    ? "SELECT * FROM resources ORDER BY createdAt DESC"
    : "SELECT * FROM resources WHERE archived = 0 ORDER BY createdAt DESC";
  const rows = getDb().prepare(sql).all();
  res.json(rows);
});

app.post("/api/resources", upload.single("file"), (req, res) => {
  try {
    const f = req.file!;
    const type = (req.body.type || "audio") as string;
    const name = req.body.name || f.originalname;
    // multer's destination callback may run before req.body.type is parsed
    // (field ordering), so move the file into the correct type folder now to
    // keep relativePath and the on-disk location in sync.
    const target = path.join(typeDir(type), f.filename);
    if (path.resolve(f.path) !== path.resolve(target)) {
      fs.mkdirSync(typeDir(type), { recursive: true });
      fs.renameSync(f.path, target);
    }
    const row = {
      id: genId(),
      type,
      name,
      filename: f.originalname,
      relativePath: `${type}/${f.filename}`,
      size: f.size,
      duration: req.body.duration ? Number(req.body.duration) : null,
      mimeType: f.mimetype,
      transcript: "",
      note: "",
      createdAt: now(),
      updatedAt: now(),
    };
    getDb().prepare(
      `INSERT INTO resources(id,type,name,filename,relativePath,size,duration,mimeType,transcript,note,createdAt,updatedAt)
       VALUES(@id,@type,@name,@filename,@relativePath,@size,@duration,@mimeType,@transcript,@note,@createdAt,@updatedAt)`
    ).run(row);
    res.json(row);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/resources/:id", (req, res) => {
  const row = getDb().prepare("SELECT * FROM resources WHERE id=?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(row);
});

app.get("/api/resources/:id/file", (req, res) => {
  const row = getDb().prepare("SELECT * FROM resources WHERE id=?").get(req.params.id) as any;
  if (!row) return res.status(404).json({ error: "not found" });
  const fp = resolveResourceFile(row.relativePath);
  if (!fp) return res.status(404).json({ error: "file missing" });
  res.sendFile(fp);
});

app.delete("/api/resources/:id", (req, res) => {
  const row = getDb().prepare("SELECT * FROM resources WHERE id=?").get(req.params.id) as any;
  if (row) {
    const fp = resolveResourceFile(row.relativePath);
    try {
      fp && fs.unlinkSync(fp);
    } catch {
      /* ignore */
    }
    getDb().prepare("DELETE FROM resources WHERE id=?").run(req.params.id);
  }
  res.json({ ok: true });
});

app.put("/api/resources/:id", (req, res) => {
  const b = req.body;
  const fields: string[] = [];
  const vals: any[] = [];
  if (b.transcript !== undefined) { fields.push("transcript=?"); vals.push(b.transcript); }
  if (b.words !== undefined) { fields.push("words=?"); vals.push(b.words); }
  if (b.note !== undefined) { fields.push("note=?"); vals.push(b.note); }
  if (b.name !== undefined) { fields.push("name=?"); vals.push(b.name); }
  if (b.archived !== undefined) { fields.push("archived=?"); vals.push(b.archived ? 1 : 0); }
  if (fields.length === 0) {
    return res.json({ ok: true, noop: true });
  }
  fields.push("updatedAt=?");
  vals.push(now());
  vals.push(req.params.id);
  getDb().prepare(`UPDATE resources SET ${fields.join(", ")} WHERE id=?`).run(...vals);
  res.json({ ok: true });
});

app.post("/api/resources/:id/transcribe", async (req, res) => {
  const row = getDb().prepare("SELECT * FROM resources WHERE id=?").get(req.params.id) as any;
  if (!row) return res.status(404).json({ error: "not found" });
  const fp = resolveResourceFile(row.relativePath);
  if (!fp) return res.status(404).json({ error: "file missing" });
  // Guard: if this resource already carries a transcript (e.g. an imported
  // YouTube video with its own captions/subtitles), do NOT run speech
  // recognition again. Re-STT-ing already-subtitled media is redundant and
  // risks re-introducing engine loop-repetition artifacts into otherwise clean
  // caption text (the earlier "repeated sentences" bug). Only transcribe when
  // there is genuinely no transcript yet.
  const existingTranscript = (row.transcript || "").toString().trim();
  if (existingTranscript.length > 0) {
    const existingWords =
      typeof row.words === "string" ? JSON.parse(row.words || "[]") : row.words || [];
    res.json({
      transcript: row.transcript,
      words: existingWords,
      skipped: true,
      reason: "already_has_subtitles",
    });
    return;
  }
  try {
    const settings = readSettings();
    const result = await transcribeFile(
      fp,
      settings.engines.stt.model,
      req.body.language || "en"
    );
    // STT engines (Whisper/echogarden) occasionally loop during silence or
    // "[music]" tags, emitting verbatim repeated word-runs. Collapse those once
    // so the stored transcript/words read like a clean authored caption. Only
    // rebuild the transcript text from words when we actually have word
    // timings — otherwise keep the engine's own transcript.
    const rawWords = (result.words || []) as { text: string; start: number; end: number }[];
    const words = rawWords.length
      ? collapseRepetition(rawWords as any)
      : rawWords;
    const transcript = rawWords.length
      ? words.map((w: any) => w.text).join(" ")
      : (result.transcript || "");
    getDb().prepare("UPDATE resources SET transcript=?, words=?, updatedAt=? WHERE id=?").run(
      transcript,
      JSON.stringify(words),
      now(),
      req.params.id
    );
    // Pre-compute analysis cache so subsequent opens load instantly.
    try {
      const fpStat = await fingerprintFile(fp);
      const segs = buildSegmentsFromWords(words);
      let peaks: number[] = [];
      let duration = 0;
      try {
        const out = await computePeaks(fp);
        peaks = out.peaks;
        duration = out.duration;
      } catch (pe) {
        // ffmpeg decode failed — keep an empty peaks array, fall back to
        // duration probe.
        try { duration = await probeDuration(fp); } catch { /* ignore */ }
        console.warn("[analysis] peaks failed:", (pe as Error).message);
      }
      const cache: AnalysisCache = {
        version: 3,
        resourceId: req.params.id,
        md5: fpStat,
        createdAt: new Date().toISOString(),
        duration: duration || (segs[segs.length - 1]?.endTime ?? 0),
        durationProbedAt: Date.now(),
        transcript,
        words,
        segments: segs,
        peaks,
        peaksPerSec: 100,
      };
      await writeAnalysisCache(cache);
    } catch (e: any) {
      console.warn("[analysis] cache write failed:", e.message);
    }
    res.json(result);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/resources/:id/align
 *
 * Forced alignment: align the resource's audio against a *known* transcript to
 * produce precise per-word timestamps. This is more accurate than Whisper's
 * free-form word timeline when the correct text is already available, and it is
 * the only way to get clickable word timings for a resource that has a
 * transcript but no word-level data.
 *
 * Body:
 *   - transcript?: string  Known/corrected text to align against. If omitted,
 *                          the resource's stored transcript is used.
 *   - language?:  string   ISO-639-1 code (default "en").
 *
 * On success, stores the aligned `words` (and normalized `transcript`) and
 * regenerates the analysis cache so the player reloads with new timings.
 */
app.post("/api/resources/:id/align", async (req, res) => {
  const row = getDb().prepare("SELECT * FROM resources WHERE id=?").get(req.params.id) as any;
  if (!row) return res.status(404).json({ error: "not found" });
  const fp = resolveResourceFile(row.relativePath);
  if (!fp) return res.status(404).json({ error: "file missing" });

  // Prefer a transcript supplied by the caller (a known/corrected script),
  // otherwise fall back to the one already stored on the resource.
  const supplied = (req.body.transcript || "").toString().trim();
  const existing = (row.transcript || "").toString().trim();
  const transcript = supplied || existing;
  if (!transcript) {
    return res.status(400).json({
      error: "No transcript to align. Transcribe the audio first, or provide one in the request body.",
    });
  }
  const language = (req.body.language || "en").toString().trim() || "en";

  try {
    const result = await alignFile(fp, transcript, language);
    const rawWords = (result.words || []) as { text: string; start: number; end: number }[];
    const words = rawWords.length ? rawWords : [];
    const outTranscript = words.length
      ? words.map((w) => w.text).join(" ")
      : (result.transcript || transcript);

    getDb().prepare("UPDATE resources SET transcript=?, words=?, updatedAt=? WHERE id=?").run(
      outTranscript,
      JSON.stringify(words),
      now(),
      req.params.id
    );

    // Regenerate the analysis cache (segments/peaks) so the player reloads
    // with the new word timings instead of a stale cache keyed by file hash.
    try {
      const fpStat = await fingerprintFile(fp);
      const segs = buildSegmentsFromWords(words);
      let peaks: number[] = [];
      let duration = 0;
      try {
        const out = await computePeaks(fp);
        peaks = out.peaks;
        duration = out.duration;
      } catch (pe) {
        try { duration = await probeDuration(fp); } catch { /* ignore */ }
        console.warn("[analysis] peaks failed:", (pe as Error).message);
      }
      const cache: AnalysisCache = {
        version: 3,
        resourceId: req.params.id,
        md5: fpStat,
        createdAt: new Date().toISOString(),
        duration: duration || (segs[segs.length - 1]?.endTime ?? 0),
        durationProbedAt: Date.now(),
        transcript: outTranscript,
        words,
        segments: segs,
        peaks,
        peaksPerSec: 100,
      };
      await writeAnalysisCache(cache);
    } catch (e: any) {
      console.warn("[analysis] cache write failed:", e.message);
    }

    res.json({ transcript: outTranscript, words, aligned: true, method: "dtw" });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/resources/:id/analysis
 *
 * Returns the pre-computed analysis (peaks, segments, transcript, duration)
 * for a resource, or 404 if not yet cached. The renderer uses this on open:
 *   - peaks + duration → wavesurfer.load(url, peaks, duration) (skip decode)
 *   - segments          → subtitle list (#1 #2 #3 …) without recompute
 *
 * If words are in the DB but the cache file is missing/stale, the server
 * regenerates the cache synchronously (skipping peaks if ffmpeg fails).
 */
/**
 * GET /api/activity
 *
 * Returns a unified, timestamped activity feed across all learning artefacts:
 * resources (audio/video/read=news), words, notes, highlights, and AI chat
 * conversations. Designed so the Analytics page can correlate "what happened at
 * time X" and let an agent or the local LLM summarize learning behavior.
 *
 * Optional query: ?range=week|month|year|all (default all). Filters by createdAt.
 * Response:
 *   {
 *     generatedAt, range,
 *     items: [ { id, kind, label, createdAt } ],
 *     summary: {
 *       total,
 *       byKind: { audio, video, read, word, note, highlight, comment, chat },
 *       byDay: { "YYYY-MM-DD": n }
 *     }
 *   }
 */
app.get("/api/activity", (req, res) => {
  const range = (req.query.range as string) || "all";
  const db = getDb();
  const now = Date.now();
  let minTs = 0;
  if (range === "week") minTs = now - 7 * 24 * 3600 * 1000;
  else if (range === "month") minTs = now - 30 * 24 * 3600 * 1000;
  else if (range === "year") minTs = now - 365 * 24 * 3600 * 1000;

  const resRows = db
    .prepare("SELECT id, type, name, createdAt FROM resources WHERE createdAt >= ?")
    .all(minTs) as any[];
  const wordRows = db
    .prepare("SELECT id, term, createdAt FROM words WHERE createdAt >= ?")
    .all(minTs) as any[];
  // Notes = free-form notes / 随想 (general reflections not tied to a resource).
  const noteRows = db
    .prepare("SELECT id, title, createdAt FROM notes WHERE createdAt >= ? AND (resourceId IS NULL OR resourceId = '')")
    .all(minTs) as any[];
  // Highlights = 划词摘录 (highlighted excerpts with optional annotations).
  const highlightRows = db
    .prepare("SELECT id, text, createdAt FROM highlights WHERE createdAt >= ?")
    .all(minTs) as any[];
  // AI conversations = distinct chat threads (one per distinct thread id).
  const chatRows = db
    .prepare(
      "SELECT thread, MIN(createdAt) AS createdAt FROM chat_messages WHERE createdAt >= ? GROUP BY thread"
    )
    .all(minTs) as any[];

  const items: any[] = [];
  for (const r of resRows) {
    const kind = r.type === "audio" ? "audio" : r.type === "video" ? "video" : "read";
    items.push({ id: r.id, kind, label: r.name, createdAt: r.createdAt });
  }
  for (const w of wordRows) {
    items.push({ id: w.id, kind: "word", label: w.term, createdAt: w.createdAt });
  }
  for (const n of noteRows) {
    items.push({ id: n.id, kind: "note", label: n.title, createdAt: n.createdAt });
  }
  for (const h of highlightRows) {
    items.push({ id: h.id, kind: "highlight", label: h.text, createdAt: h.createdAt });
  }
  for (const c of chatRows) {
    items.push({ id: c.thread, kind: "chat", label: "AI conversation", createdAt: c.createdAt });
  }
  items.sort((a, b) => a.createdAt - b.createdAt);

  const byKind: Record<string, number> = {};
  const byDay: Record<string, number> = {};
  const dayKey = (ts: number) => new Date(ts).toISOString().slice(0, 10);
  for (const it of items) {
    byKind[it.kind] = (byKind[it.kind] || 0) + 1;
    const d = dayKey(it.createdAt);
    byDay[d] = (byDay[d] || 0) + 1;
  }

  res.json({
    generatedAt: now,
    range,
    items,
    summary: { total: items.length, byKind, byDay },
  });
});

app.get("/api/resources/:id/analysis", async (req, res) => {
  const row = getDb().prepare("SELECT * FROM resources WHERE id=?").get(req.params.id) as any;
  if (!row) return res.status(404).json({ error: "not found" });
  const fp = resolveResourceFile(row.relativePath);
  if (!fp) return res.status(404).json({ error: "file missing" });
  try {
    const fpStat = await fingerprintFile(fp);
    const r = await readAnalysisCache(req.params.id, fpStat);
    if (r.status === "hit") {
      return res.json(r.data);
    }
    // Cache miss — regenerate if we have word data to segment.
    const wordsRaw = row.words as string | null;
    const words: { text: string; start: number; end: number }[] = wordsRaw
      ? (JSON.parse(wordsRaw) as any[])
      : [];
    const segs = buildSegmentsFromWords(words);
    let peaks: number[] = [];
    let duration = 0;
    try {
      const out = await computePeaks(fp);
      peaks = out.peaks;
      duration = out.duration;
    } catch {
      try { duration = await probeDuration(fp); } catch { /* ignore */ }
    }
    const cache: AnalysisCache = {
      version: 3,
      resourceId: req.params.id,
      md5: fpStat,
      createdAt: new Date().toISOString(),
      duration: duration || (segs[segs.length - 1]?.endTime ?? 0),
      durationProbedAt: Date.now(),
      transcript: row.transcript || "",
      words,
      segments: segs,
      peaks,
      peaksPerSec: 100,
    };
    await writeAnalysisCache(cache);
    res.json(cache);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});
}
