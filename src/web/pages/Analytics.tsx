// Analytics — main-nav page. Shows learning activity statistics on the right
// side: counts of newly added audio / video / reading / words / notes /
// highlights / comments / AI conversations within a user-selected time range,
// plus a timestamped "recent activity" feed and optional local-LLM analysis.

import { useEffect, useState } from "react";
import { api } from "../api";
import { IconChart, IconChevronDown } from "../components/Icon";

type Range = "week" | "month" | "year" | "all";

interface ActivityItem {
  id: string;
  kind: string;
  label: string;
  createdAt: number;
}

interface ActivityResp {
  generatedAt: number;
  range: string;
  items: ActivityItem[];
  summary: {
    total: number;
    byKind: Record<string, number>;
    byDay: Record<string, number>;
  };
}

const KIND_LABELS: Record<string, string> = {
  audio: "Audio",
  video: "Video",
  read: "Reading",
  word: "Words",
  note: "Notes",
  highlight: "Highlights",
  chat: "AI chats",
};

const RANGE_OPTIONS: { value: Range; label: string }[] = [
  { value: "week", label: "Past week" },
  { value: "month", label: "Past month" },
  { value: "year", label: "Past year" },
  { value: "all", label: "All time" },
];

export default function Analytics() {
  const [range, setRange] = useState<Range>("all");
  const [data, setData] = useState<ActivityResp | null>(null);
  const [busy, setBusy] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [page, setPage] = useState(0);

    async function load() {
    setBusy(true);
    try {
      const d = await api.getActivity(range);
      setData(d);
      setSummary(null);
      setPage(0);
    } catch (e: any) {
      setData(null);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    load();
  }, [range]);

  async function analyze() {
    if (!data) return;
    const payload = data.items.map((it) => ({
      t: new Date(it.createdAt).toISOString(),
      kind: it.kind,
      label: it.label,
    }));
    const sys =
      "You are a learning-analytics assistant. Given the user's activity log " +
      "(timestamped events of audio/video/reading/word/highlight/note/chat creations), " +
      "produce a concise English bullet summary: total volume per category, daily rhythm, " +
      "what they focused on, and one actionable suggestion. Keep it under 150 words.";
    setAnalyzing(true);
    setSummary("");
    try {
      const text = await api.chat([
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify(payload) },
      ]);
      setSummary(text.content || "");
    } catch (e: any) {
      setSummary(
        "⚠️ Local LLM not connected or analysis failed: " + (e.message || "unknown error")
      );
    } finally {
      setAnalyzing(false);
    }
  }

  const byKind = data?.summary.byKind || {};
  const cards: { key: string; value: number }[] = [
    { key: "audio", value: byKind.audio || 0 },
    { key: "video", value: byKind.video || 0 },
    { key: "read", value: byKind.read || 0 },
    { key: "word", value: byKind.word || 0 },
    { key: "highlight", value: byKind.highlight || 0 },
    { key: "note", value: byKind.note || 0 },
    { key: "chat", value: byKind.chat || 0 },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-6 py-6">
        {/* Header + range selector */}
        <div className="flex items-center gap-3 mb-5">
          <IconChart size={22} />
          <h1 className="text-xl font-semibold tracking-tight">Learning analytics</h1>

          <div className="relative ml-auto">
            <button
              className="inline-flex items-center gap-1 text-[13px] text-muted-foreground border border-border rounded-lg px-3 py-1.5 hover:text-foreground"
              onClick={() => setRangeOpen((v) => !v)}
            >
              <IconChevronDown size={14} />
              {RANGE_OPTIONS.find((o) => o.value === range)?.label}
            </button>
            {rangeOpen && (
              <div
                className="absolute z-20 mt-1 right-0 w-44 rounded-lg border border-border bg-popover p-1 shadow-lg"
                onMouseLeave={() => setRangeOpen(false)}
              >
                {RANGE_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    className={`sidebar-item w-full justify-start ${
                      range === o.value ? "text-primary" : ""
                    }`}
                    onClick={() => {
                      setRange(o.value);
                      setRangeOpen(false);
                    }}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {busy && !data && (
          <div className="text-sm text-muted-foreground py-10 text-center">Loading…</div>
        )}

        {data && (
          <>
            {/* Stat cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mb-6">
              {cards.map((c) => (
                <div key={c.key} className="rounded-xl border border-border px-3 py-3">
                  <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    {KIND_LABELS[c.key]}
                  </div>
                  <div className="text-2xl font-semibold mt-1">{c.value}</div>
                </div>
              ))}
            </div>

            {/* AI analysis */}
            <div className="mb-6">
              <button
                className="btn btn-primary inline-flex items-center gap-1"
                disabled={analyzing || !data}
                onClick={analyze}
              >
                {analyzing ? "Analyzing…" : "Analyze with local AI"}
              </button>
              <span className="ml-2 text-[11px] text-muted-foreground">
                Summarizes only the selected time range.
              </span>
              {summary && (
                <div className="mt-3 rounded-lg border border-border bg-secondary/40 p-3 text-[13px] whitespace-pre-wrap">
                  {summary}
                </div>
  )}
            </div>

            {/* Recent activity by time */}
            <div className="text-[13px] font-medium mb-2">
              Recent activity by time{range !== "all" ? ` · ${RANGE_OPTIONS.find((o) => o.value === range)?.label}` : ""}
            </div>
            {data.items.length === 0 ? (
              <div className="rounded-xl border border-border px-3 py-6 text-sm text-muted-foreground text-center">
                No activity in this period.
              </div>
            ) : (() => {
              const PAGE_SIZE = 20;
              const ordered = data.items.slice().reverse();
              const totalPages = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
              const safePage = Math.min(page, totalPages - 1);
              const pageItems = ordered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
              return (
                <>
                  <div className="rounded-xl border border-border divide-y divide-border max-h-[46vh] overflow-y-auto">
                    {pageItems.map((it) => (
                      <div key={it.id} className="px-3 py-2 flex items-center gap-2 text-[13px]">
                        <span className="text-muted-foreground w-36 shrink-0">
                          {new Date(it.createdAt).toLocaleString("en-US")}
                        </span>
                        <span className="rounded px-1.5 py-0.5 text-[10px] bg-secondary shrink-0">
                          {KIND_LABELS[it.kind] || it.kind}
                        </span>
                        <span className="truncate">{it.label}</span>
                      </div>
                    ))}
                  </div>

                  {totalPages > 1 && (
                    <div className="mt-3 flex items-center justify-between text-[12px] text-muted-foreground">
                      <span>
                        Page {safePage + 1} / {totalPages} · {ordered.length} items
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          className="btn btn-secondary disabled:opacity-40"
                          disabled={safePage === 0}
                          onClick={() => setPage((p) => Math.max(0, p - 1))}
                        >
                          Prev
                        </button>
                        <button
                          className="btn btn-secondary disabled:opacity-40"
                          disabled={safePage >= totalPages - 1}
                          onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}
