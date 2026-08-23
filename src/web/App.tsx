import { Routes, Route, NavLink, Navigate } from "react-router-dom";
import { useEffect, useState, type ReactNode } from "react";
import Resources from "./pages/Resources";
import Words from "./pages/Words";
import Chat from "./pages/Chat";
import Read from "./pages/Read";
import Settings from "./pages/Settings";
import Notes from "./pages/Notes";
import Analytics from "./pages/Analytics";
import {
  IconAudio,
  IconVideo,
  IconRead,
  IconWords,
  IconChat,
  IconNotes,
  IconSettings,
  IconShieldCheck,
  IconPanelLeft,
  IconChart,
} from "./components/Icon";
import { t } from "./lib/locale";

const NAV_ITEMS: { to: string; key: string; icon: ReactNode }[] = [
  { to: "/chat", key: "chat", icon: <IconChat size={18} /> },
  { to: "/resources/audio", key: "audio", icon: <IconAudio size={18} /> },
  { to: "/resources/video", key: "video", icon: <IconVideo size={18} /> },
  { to: "/read", key: "read", icon: <IconRead size={18} /> },
  { to: "/words", key: "words", icon: <IconWords size={18} /> },
  { to: "/notes", key: "notes", icon: <IconNotes size={18} /> },
  { to: "/analytics", key: "analytics", icon: <IconChart size={18} /> },
  { to: "/settings", key: "settings", icon: <IconSettings size={18} /> },
];

export function applyTheme(theme: string) {
  const dark =
    theme === "dark" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export default function App() {
  // Theme: persisted in localStorage, reacts to Settings changes + OS switch.
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    applyTheme(localStorage.getItem("lingo-theme") || "dark");
    const onTheme = () => applyTheme(localStorage.getItem("lingo-theme") || "dark");
    const onSys = () => {
      if ((localStorage.getItem("lingo-theme") || "dark") === "system") applyTheme("system");
    };
    window.addEventListener("lingo-theme-change", onTheme);
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", onSys);
    return () => {
      window.removeEventListener("lingo-theme-change", onTheme);
      window.matchMedia("(prefers-color-scheme: dark)").removeEventListener("change", onSys);
    };
  }, []);

  return (
    <div className="flex h-full">
      {/* Left sidebar — flat icon+label nav; collapses to an icon-only rail */}
      <aside
        className="flex flex-col border-r border-border bg-sidebar shrink-0"
        style={{ width: sidebarOpen ? 220 : 56 }}
      >
        {/* Header: brand + toggle. Collapsed → only the toggle icon shows. */}
        <div
          className={`flex items-center h-14 px-4 ${sidebarOpen ? "justify-between" : "justify-center"}`}
        >
          {sidebarOpen && (
            <div className="text-[15px] font-semibold tracking-tight text-foreground">Lingutribe</div>
          )}
          <button
            className="text-muted-foreground hover:text-foreground"
            title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <IconPanelLeft size={18} />
          </button>
        </div>

        <nav className={`flex flex-col gap-0.5 ${sidebarOpen ? "px-3 py-3" : "px-2 py-3 items-center"}`}>
          {NAV_ITEMS.map((n) => {
            const label = t(n.key as any);
            return (
              <NavLink
                key={n.to}
                to={n.to}
                title={label}
                className={({ isActive }) =>
                  `sidebar-item ${sidebarOpen ? "" : "justify-center"} ${isActive ? "active" : ""}`
                }
              >
                <span className="shrink-0">{n.icon}</span>
                {sidebarOpen && <span className="truncate">{label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div
          className={`mt-auto text-muted-foreground flex items-center gap-1 ${
            sidebarOpen ? "px-4 py-3 text-[10px]" : "px-0 py-3 justify-center"
          }`}
        >
          <IconShieldCheck size={sidebarOpen ? 14 : 18} />
          {sidebarOpen && <span>100% local · no cloud</span>}
        </div>
      </aside>

      {/* Right content area */}
      <main className="flex-1 min-w-0 flex flex-col">
        <div className="flex-1 min-h-0 overflow-hidden">
          <Routes>
            <Route path="/" element={<Navigate to="/chat" replace />} />
            <Route path="/resources" element={<Navigate to="/resources/audio" replace />} />
            <Route path="/resources/:tab" element={<Resources />} />
            <Route path="/read" element={<Read />} />
            <Route path="/words" element={<Words />} />
            <Route path="/notes" element={<Notes />} />
            <Route path="/chat" element={<Chat />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}
