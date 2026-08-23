// Chat area — local LLM client (left sessions + right chat window).
// NOTE: this is a visual restyle only. All behavior (persistence through the
// /api/notes endpoints, streaming, model selection) is unchanged.

import { useEffect, useRef, useState } from "react";
import { api, type ChatMessage, type Note } from "../api";
import { IconPlus, IconTrash, IconChevronDown, IconSend } from "../components/Icon";
import { renderMarkdown } from "../lib/markdown";

type Msg = { role: "user" | "assistant"; content: string };

function titleOf(msgs: Msg[]): string {
  const firstUser = msgs.find((m) => m.role === "user");
  if (!firstUser) return "New chat";
  const t = firstUser.content.trim().replace(/\s+/g, " ");
  return t.length > 32 ? t.slice(0, 32) + "…" : t || "New chat";
}

export default function Chat() {
  const [convos, setConvos] = useState<Note[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sendBtnRef = useRef<HTMLButtonElement>(null);
  // 模型选择器：列出 Settings → LLM 保存的历史配置
  const [llmEntries, setLlmEntries] = useState<
    { id: number; model: string; engine: string; baseUrl: string }[]
  >([]);
  const [modelId, setModelId] = useState<number | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  // last assistant debug info (time / tokens)
  const [lastMeta, setLastMeta] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setLlmEntries(
          (s.llmHistory || []).map((h) => ({
            id: h.id,
            model: h.model,
            engine: h.engine,
            baseUrl: h.baseUrl,
          }))
        );
        setModelId(s.defaultLlmId ?? null);
      })
      .catch(() => {});
  }, []);

  async function loadConvos() {
    const list = await api.listNotes();
    setConvos(list);
    if (!activeId && list.length) {
      setActiveId(list[0].id);
      try {
        const body = JSON.parse(list[0].body || "[]");
        setMsgs(Array.isArray(body) ? body : []);
      } catch {
        setMsgs([]);
      }
    }
  }
  useEffect(() => {
    loadConvos();
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  async function newChat() {
    const row = await api.createNote({ title: "New chat", body: "[]" });
    setConvos((c) => [row, ...c]);
    setActiveId(row.id);
    setMsgs([]);
    setError(null);
    setLastMeta(null);
  }

  async function select(id: string) {
    const n = convos.find((c) => c.id === id);
    if (!n) return;
    setActiveId(id);
    setError(null);
    setLastMeta(null);
    try {
      const body = JSON.parse(n.body || "[]");
      setMsgs(Array.isArray(body) ? body : []);
    } catch {
      setMsgs([]);
    }
  }

  async function persist(next: Msg[]) {
    if (!activeId) return;
    const title = titleOf(next);
    const body = JSON.stringify(next);
    await api.updateNote(activeId, { title, body });
    setConvos((c) =>
      c.map((n) => (n.id === activeId ? { ...n, title, body } : n))
    );
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    const userMsg: Msg = { role: "user", content: text };
    const next = [...msgs, userMsg];
    setMsgs([...next, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    setError(null);
    setLastMeta(null);
    const t0 = performance.now();
    try {
      let sys = "You are a helpful, concise assistant.";
      try {
        const s = await api.getSettings();
        const L = s.languages.learning || "en";
        const N = s.languages.native || "en";
        sys = `You are a helpful language-learning assistant. The user is learning ${L} and their native language is ${N}. Answer clearly and concisely.`;
      } catch {
        /* ignore — fall back to generic */
      }
      const payload: ChatMessage[] = [
        { role: "system", content: sys },
        ...next.map((m) => ({ role: m.role, content: m.content })),
      ];
      const finalText = await api.chatStream(payload, (t) => {
        setMsgs([...next, { role: "assistant", content: t }]);
      }, modelId);
      const finalMsgs: Msg[] = [...next, { role: "assistant", content: finalText }];
      setMsgs(finalMsgs);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      const toks = Math.round((finalText.length + next.reduce((a, m) => a + m.content.length, 0)) / 4);
      setLastMeta(`${secs}s · ~${toks} tokens`);
      await persist(finalMsgs);
    } catch (e: any) {
      setError(e.message || "Chat failed");
      setMsgs(next);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api.deleteNote(id);
    const remaining = convos.filter((c) => c.id !== id);
    setConvos(remaining);
    if (activeId === id) {
      if (remaining.length) {
        setActiveId(remaining[0].id);
        try {
          const body = JSON.parse(remaining[0].body || "[]");
          setMsgs(Array.isArray(body) ? body : []); setLastMeta(null);
        } catch {
          setMsgs([]);
        }
      } else {
        setActiveId(null);
        setMsgs([]);
        setLastMeta(null);
      }
    }
  }

  // Delete a single message within the current conversation.
  async function deleteMsg(i: number) {
    const next = msgs.filter((_, idx) => idx !== i);
    setMsgs(next);
    await persist(next);
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const activeModel = llmEntries.find((h) => h.id === modelId);
  const modelLabel = activeModel ? `${activeModel.model}` : "Ornith-1.5-98-MLX-4bit";

  return (
    <div className="flex h-full">
      {/* Conversation list */}
      <div className="w-[280px] border-r border-border flex flex-col shrink-0 bg-sidebar">
        <div className="flex items-center justify-between px-4 py-3">
          <button
            className="btn btn-primary inline-flex items-center gap-1"
            onClick={newChat}
            title="New conversation"
          >
            <IconPlus size={15} /> New chat
          </button>
        </div>
        <div className="px-4 pt-4 pb-2 flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
            Recents
          </span>
        </div>
        <div className="scroll flex-1 px-2 pb-2 space-y-0.5">
          {convos.length === 0 && (
            <div className="text-sm text-muted-foreground p-4">No conversations yet.</div>
          )}
          {convos.map((n) => (
            <div
              key={n.id}
              className={`sidebar-item justify-between ${activeId === n.id ? "active" : ""}`}
              onClick={() => select(n.id)}
            >
              <span className="truncate flex-1">{n.title}</span>
              <span
                className="text-muted-foreground text-xs opacity-60 hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(n.id);
                }}
                title="Delete"
              >
                <IconTrash size={14} />
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Chat area */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {!activeId ? (
          <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground gap-3">
            <div className="text-sm">Start a new conversation with your local LLM.</div>
            <button className="btn btn-primary inline-flex items-center gap-1" onClick={newChat}>
              <IconPlus size={15} /> New conversation
            </button>
          </div>
        ) : (
          <>
            {/* Model selector bar */}
            <div className="shrink-0 border-b border-border px-4 py-2.5 flex items-center gap-2">
              <span
                className="inline-block w-2 h-2 rounded-full"
                style={{ background: "#22c55e" }}
                title="Local model ready"
              />
              <span className="text-[13px] font-medium">{modelLabel}</span>
              <div className="relative">
                <button
                  className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
                  onClick={() => setModelOpen((v) => !v)}
                >
                  Mix <IconChevronDown size={13} />
                </button>
                {modelOpen && (
                  <div
                    className="absolute z-20 mt-1 w-64 rounded-lg border border-border bg-popover p-1 shadow-none"
                    style={{ boxShadow: "none" }}
                  >
                    <button
                      className="sidebar-item w-full justify-start"
                      onClick={() => { setModelId(null); setModelOpen(false); }}
                    >
                      <span className={modelId === null ? "text-primary" : ""}>Default model</span>
                    </button>
                    {llmEntries.map((h) => (
                      <button
                        key={h.id}
                        className="sidebar-item w-full justify-start"
                        onClick={() => { setModelId(h.id); setModelOpen(false); }}
                      >
                        <span className={modelId === h.id ? "text-primary" : ""}>
                          {h.model} · {h.engine}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="ml-auto text-[10px] text-muted-foreground">
                Local LLM · streaming
              </span>
            </div>

            {/* Messages */}
            <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto">
              <div className="mx-auto max-w-3xl w-full px-4 py-6 space-y-5">
                {msgs.length === 0 && !busy && (
                  <div className="text-sm text-muted-foreground text-center mt-10">
                    Say something to begin. Press Enter to send, Shift+Enter for a new line.
                  </div>
                )}
                {msgs.map((m, i) => (
                  <div
                    key={i}
                    className={`chat-row group ${m.role === "user" ? "chat-row-user" : "chat-row-assistant"}`}
                  >
                    {m.role === "assistant" && (
                      <div className="chat-avatar chat-avatar-bot">AI</div>
                    )}
                    <div
                      className={`chat-bubble ${m.role === "user" ? "chat-bubble-user chat-bubble-filled" : "chat-bubble-assistant"}`}
                    >
                      {m.role === "assistant"
                        ? <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.content) }} />
                        : m.content}
                      <div className="mt-1.5 flex justify-end gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          className="ask-msg-btn"
                          title="Delete"
                          aria-label="Delete message"
                          onClick={() => deleteMsg(i)}
                        >
                          <IconTrash size={12} />
                        </button>
                      </div>
                      {m.role === "assistant" && i === msgs.length - 1 && lastMeta && (
                        <div className="chat-meta mt-2">{lastMeta}</div>
                      )}
                    </div>
                    {m.role === "user" && (
                      <div className="chat-avatar chat-avatar-user">You</div>
                    )}
                  </div>
                ))}
                {busy && (
                  <div className="chat-row chat-row-assistant">
                    <div className="chat-avatar chat-avatar-bot">AI</div>
                    <div className="chat-bubble chat-bubble-assistant">
                      <span className="chat-typing">
                        <span></span>
                        <span></span>
                        <span></span>
                      </span>
                    </div>
                  </div>
                )}
                {error && (
                  <div className="text-sm text-red-500 text-center">{error}</div>
                )}
              </div>
            </div>

            {/* Composer */}
            <div className="px-4 py-3 shrink-0">
              <div className="mx-auto max-w-3xl w-full">
                <div className="flex items-end gap-2 rounded-2xl border border-border bg-secondary/60 px-3 py-3">
                  <textarea
                    className="textarea chat-input flex-1 border-0 bg-transparent p-0 focus:shadow-none"
                    style={{ background: "transparent", border: "none" }}
                    rows={3}
                    placeholder="Type a message..."
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={onKey}
                  />
                  <button
                    ref={sendBtnRef}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-primary text-primary-foreground disabled:opacity-40 shrink-0"
                    onClick={send}
                    disabled={busy || !input.trim()}
                    title="Send"
                    aria-label="Send"
                  >
                    <IconSend size={16} />
                  </button>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>Enter to send</span>
                  <span>Local LLM only · configure in Settings → LLM.</span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
