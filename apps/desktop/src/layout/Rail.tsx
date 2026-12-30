import { Bot, Brain, Code2, MessageSquare, Puzzle, Settings, Sparkles, Layers } from "lucide-react";
import { useEffect, useMemo } from "react";
import { cx } from "~/lib/cx";
import { useChat, useRuntimeState, useUi, type View, useBots } from "~/app/store";
import { Mark } from "~/components/Logo";
import { LABELS } from "~/components/indicators/StateOrb";
import { Tooltip } from "~/components/ui/Tooltip";
import { useNotify } from "~/app/notify/store";
import { listOf, useCodeSessions } from "~/app/conversation";

const ITEMS: Array<{ view: View; label: string; icon: typeof MessageSquare; key: string }> = [
  { view: "chat", label: "Chat", icon: MessageSquare, key: "1" },
  { view: "artifacts", label: "Artifacts", icon: Layers, key: "7" },
  { view: "code", label: "Code", icon: Code2, key: "2" },
  { view: "bots", label: "Bots", icon: Bot, key: "3" },
  { view: "brain", label: "Brain", icon: Brain, key: "4" },
  { view: "plugins", label: "Plugins", icon: Puzzle, key: "5" },
  { view: "skills", label: "Skills", icon: Sparkles, key: "6" },
];

/**
 * The left rail: the mark, the places, settings. The agent's state lives
 * in the top bar and status bar, not on the mark.
 * Switching is a store write, so it is instant and keeps every view's
 * scroll position and drafts.
 */
export function Rail({ connectionName }: { connectionName: string }) {
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const agent = useRuntimeState((s) => s.agent);
  const prompts = useRuntimeState((s) => s.prompts.length);
  const unread = useNotify((s) => s.unread);
  const waiting = useNotify((s) => s.waiting);
  const codeIds = useCodeSessions((s) => s.sessions);
  const threads = useChat((s) => s.threads);
  // Bots: amber when one needs you, blue when the inbox has something unread.
  const botsWaiting = useBots((s) => s.bots.filter((b) => b.needsYou).length + s.approvals.length);
  const botsUnread = useBots((s) => s.unread);
  // Count only conversations that are in that list, so every dot here has a dot to find there.
  const dots = useMemo(() => {
    const code = new Set(codeIds.map((c) => c.id));
    const where = new Map(threads.map((t) => [t.id, listOf(t, code)]));
    const of = (ids: string[], surface: "chat" | "code") => ids.filter((id) => where.get(id) === surface).length;
    return {
      chat: { waiting: of(Object.keys(waiting), "chat"), unread: of(Object.keys(unread), "chat") },
      code: { waiting: of(Object.keys(waiting), "code"), unread: of(Object.keys(unread), "code") },
    };
  }, [unread, waiting, codeIds, threads]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const hit = ITEMS.find((i) => i.key === e.key);
      if (hit) { e.preventDefault(); setView(hit.view); }
      if (e.key === ",") { e.preventDefault(); setView("settings"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setView]);

  return (
    <nav className="flex w-full shrink-0 flex-row items-center border-t border-line bg-soft px-1 pb-[env(safe-area-inset-bottom)] md:h-full md:w-[56px] md:flex-col md:border-r md:border-t-0 md:px-0 md:pb-3 md:pt-[14px]" data-tauri-drag-region aria-label="Primary">
      <Tooltip label={`${LABELS[agent]} · ${connectionName}`}>
        <button onClick={() => setView("chat")} className="mb-4 hidden h-9 w-9 items-center justify-center rounded-md md:flex" aria-label="Mercury">
          <Mark size={26} />
        </button>
      </Tooltip>

      <div className="flex flex-1 flex-row justify-around md:flex-none md:flex-col md:justify-start md:gap-1">
        {ITEMS.map(({ view: v, label, icon: Icon, key }) => (
          <Tooltip key={v} label={label} shortcut={`⌘${key}`}>
            <button
              onClick={() => setView(v)}
              aria-current={view === v ? "page" : undefined}
              className={cx("relative flex h-12 w-11 items-center justify-center rounded-md transition-colors md:h-9 md:w-9", view === v ? "bg-ink/[0.08] text-ink" : "text-ink3 hover:bg-ink/[0.05] hover:text-ink")}
            >
              <Icon size={18} strokeWidth={1.75} />
              {(v === "chat" || v === "code") && (() => {
                const d = dots[v];
                const wait = d.waiting + (v === "chat" ? prompts : 0);
                if (wait > 0) return <span className="absolute right-1.5 top-1.5 block h-1.5 w-1.5 rounded-full bg-amber" aria-label={`${wait} waiting for you`} />;
                if (d.unread > 0) return <span className="absolute right-1.5 top-1.5 block h-1.5 w-1.5 rounded-full bg-blue" aria-label={`${d.unread} with something new`} />;
                return null;
              })()}
              {v === "bots" && (botsWaiting > 0
                ? <span className="absolute right-1.5 top-1.5 block h-1.5 w-1.5 rounded-full bg-amber" aria-label={`${botsWaiting} bot${botsWaiting === 1 ? "" : "s"} need you`} />
                : botsUnread > 0 ? <span className="absolute right-1.5 top-1.5 block h-1.5 w-1.5 rounded-full bg-blue" aria-label={`${botsUnread} unread in the bots inbox`} /> : null)}
            </button>
          </Tooltip>
        ))}
      </div>

      <div className="hidden flex-1 md:block" />

      <Tooltip label="Settings" shortcut="⌘,">
        <button
          onClick={() => setView("settings")}
          aria-current={view === "settings" ? "page" : undefined}
          className={cx("flex h-12 w-11 items-center justify-center rounded-md transition-colors md:h-9 md:w-9", view === "settings" ? "bg-ink/[0.08] text-ink" : "text-ink3 hover:bg-ink/[0.05] hover:text-ink")}
        >
          <Settings size={18} strokeWidth={1.75} />
        </button>
      </Tooltip>
    </nav>
  );
}
