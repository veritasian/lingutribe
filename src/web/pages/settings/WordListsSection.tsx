// Settings → Word Lists tab: custom word lists (CET-4 / CET-6 / GRE / IELTS…).
// Lists are stored as library/wordlists/*.txt (each line "head TAB definition…"
// or one word per line). Supports pasting multi-line text or uploading .txt;
// imported lists are auto-deduplicated and usable as a filter on the Layout page.
import { useEffect, useRef, useState } from "react";
import { api, type WordListMeta } from "../../api";

export default function WordListsSection() {
  const [lists, setLists] = useState<WordListMeta[]>([]);
  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      setLists(await api.listWordLists());
    } catch (e: any) {
      setMsg(`Failed to load: ${e.message}`);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function doImport(text: string) {
    const n = name.trim();
    if (!n) {
      setMsg("Enter a list name first (e.g. IELTS / CET-4 / CET-6 / GRE)");
      return;
    }
    if (!text.trim()) {
      setMsg("The word list is empty");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const row = await api.importWordList(n,  text);
      setMsg(`Imported "${row.name}" · ${row.count} words ✓`);
      setName("");
      setContent("");
      await load();
    } catch (e: any) {
      setMsg(`Import failed: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    const n = name.trim() || f.name.replace(/\.(txt|md)$/i, "");
    setBusy(true);
    setMsg("");
    try {
      const row = await api.importWordListFile(n, f);
      setMsg(`Imported "${row.name}" · ${row.count} words ✓`);
      setName("");
      setContent("");
      await load();
    } catch (err: any) {
      setMsg(`Import failed: ${err.message}`);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(id: string) {
    await api.deleteWordList(id);
    setLists(lists.filter((l) => l.id !== id));
  }

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[15px] font-semibold">Word Lists</div>
        <div className="text-xs text-muted-foreground mt-1">
          Custom word lists (CET-4 / CET-6 / GRE / IELTS…). After importing, you can
          select one in the "Word list filter" on the Layout page to focus on words
          outside that list (default = all / COCA).
        </div>
      </div>

      {msg && <div className="text-xs text-primary/90">{msg}</div>}

      {/* Existing lists */}
      <div className="space-y-1.5">
        {lists.length === 0 && (
          <div className="text-sm text-muted-foreground">No custom word lists yet.</div>
        )}
        {lists.map((l) => (
          <div key={l.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 bg-muted/30">
            <span className="text-sm font-medium flex-1 truncate">{l.name}</span>
            <span className="text-xs text-muted-foreground">{l.count} words</span>
            <button
              className="text-muted-foreground hover:text-red-500"
              title="Delete word list"
              aria-label={`Delete ${l.name}`}
              onClick={() => remove(l.id)}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* Add new */}
      <div className="rounded-lg border p-4 space-y-2.5">
        <div className="text-sm font-medium">Add word list</div>
        <input
          className="input w-full"
          placeholder="Name (e.g. IELTS / CET-4 / CET-6 / GRE)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <textarea
          className="textarea w-full"
          rows={6}
          placeholder={"Paste a list (one word per line, or word[TAB]definition per line):\nexample:\napple\ta red fruit\nbook\ta written work"}
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        <div className="flex items-center gap-2">
          <button
            className="btn btn-primary"
            disabled={busy || !name.trim() || !content.trim()}
            onClick={() => doImport(content)}
          >
            {busy ? "Importing…" : "Import from text"}
          </button>
          <button
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            Upload .txt file
          </button>
          <input ref={fileRef} type="file" hidden accept=".txt,.md,.tsv,text/plain" onChange={onUpload} />
        </div>
        <div className="text-[10px] text-muted-foreground">
          UTF-8 / GBK encoding supported; head words are lowercased and deduplicated
          (first definition kept); blank lines and # comment lines are ignored.
        </div>
      </div>
    </div>
  );
}
