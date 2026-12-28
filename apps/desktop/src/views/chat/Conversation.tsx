import { ArrowDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PlanCard } from "./PlanCard";
import { jumpLabel, useFollowBottom } from "./follow";
import { cx } from "~/lib/cx";
import { useConversation, useConversationStore } from "~/app/conversation";
import { answerPrompt } from "~/app/events";
import { runningStep } from "~/app/trace";
import { StateLabel } from "~/components/indicators/StateOrb";
import { NeedsYou, rolesFor } from "~/components/needs-you/NeedsYou";
import { describePrompt } from "~/components/needs-you/describe";
import { ThinkingDots } from "~/components/indicators/Thinking";
import { Message, StreamingMessage } from "./Message";
import { MediaSkeleton } from "~/components/MediaSkeleton";
import { useNow } from "~/components/TurnTimeline";
import { Mark } from "~/components/Logo";
import type { PendingMedia } from "~/api/types";
import { Composer, type ComposerProps } from "./Composer";
import { WaitingNotice } from "./Waiting";
import { ResearchBar, ResearchPlan } from "./Research";
import { AlertTriangle, Info } from "lucide-react";
import { UndoChanges } from "./UndoChanges";

const PAGE = 30;

/** Videos and songs being made in the background: their places in the chat, until they arrive (media_ready). */
function PendingMediaList({ items }: { items: PendingMedia[] }) {
  const now = useNow(true);
  return (
    <>
      {items.map((p) => (
        <div key={p.jobId} className="flex gap-4">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true"><Mark size={22} /></span>
          <div className="min-w-0 flex-1">
            <MediaSkeleton shape={{ kind: p.kind, aspect: p.aspect, prompt: p.prompt }} startedAt={p.startedAt} now={now} />
            <p className="mt-1 text-2xs text-ink4">It will appear here when it's ready — you can keep chatting.</p>
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * One conversation column: header, messages (newest PAGE, older on
 * scroll-up with the place kept), approvals, composer. It reads the
 * surface it is rendered in (ConversationContext), so Chat and Code use
 * the same component without sharing any state.
 */
export function Conversation({ header, empty, composer }: { header: ReactNode; empty: ReactNode; composer: ComposerProps }) {
  const store = useConversationStore();
  const messages = useConversation((s) => s.messages);
  const streaming = useConversation((s) => s.streaming);
  const loading = useConversation((s) => s.loading);
  const activeId = useConversation((s) => s.activeId);
  const agent = useConversation((s) => s.agent);
  const step = useConversation((s) => s.step);
  const prompts = useConversation((s) => s.prompts);
  const live = useConversation((s) => s.live);
  const waiting = useConversation((s) => s.waiting);
  const stopping = useConversation((s) => s.stopping);
  const notice = useConversation((s) => s.notice);
  const pendingMedia = useConversation((s) => s.pendingMedia);
  const researching = useConversation((s) => s.research?.run?.state === "running");
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(PAGE);
  const prepend = useRef<{ height: number; top: number } | null>(null);
  const follow = useFollowBottom(scroller, content, activeId);
  const liveStep = live ? runningStep(live) : undefined;
  const busy = !!streaming || stopping || agent === "thinking" || agent === "working" || agent === "streaming";

  // While the reader is up the page: count what arrived, and notice the reply ending.
  const [away, setAway] = useState<{ since: number; wasBusy: boolean } | null>(null);
  useEffect(() => {
    setAway(follow.following ? null : (a) => a ?? { since: messages.length, wasBusy: busy });
  }, [follow.following]); // eslint-disable-line react-hooks/exhaustive-deps
  const unseen = away ? messages.slice(away.since).filter((m) => m.role !== "user").length : 0;
  const finished = !!away?.wasBusy && !busy;

  // Sending a message follows again: you want to see the answer.
  const lastId = messages[messages.length - 1]?.id;
  const lastRole = messages[messages.length - 1]?.role;
  useEffect(() => { if (lastRole === "user") follow.jump(false); }, [lastId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setVisible(PAGE); }, [activeId]);
  const shown = messages.length > visible ? messages.slice(messages.length - visible) : messages;
  // Only your last message can be undone.
  const lastYoursMessage = [...messages].reverse().find((m) => m.role === "user");
  const lastYours = lastYoursMessage?.id;
  const hiddenCount = messages.length - shown.length;
  useLayoutEffect(() => {
    const el = scroller.current;
    const p = prepend.current;
    if (!el || !p) return;
    el.scrollTop = p.top + (el.scrollHeight - p.height);
    prepend.current = null;
  }, [visible]);
  function loadEarlier() {
    const el = scroller.current;
    if (!el || hiddenCount <= 0) return;
    prepend.current = { height: el.scrollHeight, top: el.scrollTop };
    setVisible((v) => v + PAGE);
  }
  const isEmpty = !activeId && messages.length === 0 && !streaming;

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-2 md:px-4" data-tauri-drag-region>
        <div className="flex min-w-0 flex-1 items-center gap-3">{header}</div>
        <StateLabel state={agent} detail={liveStep ? (liveStep.title || liveStep.tool) : step?.tool || undefined} />
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        tabIndex={-1}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.onScroll();
          if (el.scrollTop < 160 && hiddenCount > 0 && !prepend.current) loadEarlier();
        }}
        className={cx("min-h-0 flex-1 overflow-y-auto overflow-x-hidden outline-none", isEmpty && "flex flex-col")}
      >
        {/* Centred with auto margins, not justify-center: when the start screen
            is taller than the window, justify-center pushes its top under the
            header where it can't be scrolled to. Auto margins collapse instead. */}
        {isEmpty ? <div className="m-auto flex w-full justify-center py-8">{empty}</div> : (
          <div ref={content} className="mx-auto flex w-full min-w-0 max-w-[780px] flex-col gap-7 px-4 py-6 md:px-8 md:py-8 [&>*]:min-w-0">
            {loading && messages.length === 0 && <ThinkingDots label="Loading" />}
            {hiddenCount > 0 && (
              <button onClick={loadEarlier} className="self-center rounded-full border border-line px-3 py-1 text-xs text-ink3 hover:text-ink">
                {hiddenCount} earlier message{hiddenCount === 1 ? "" : "s"}
              </button>
            )}
            {shown.map((m) => <Message key={m.id} message={m} undoable={m.id === lastYours} />)}
            {(streaming || (live && (agent === "thinking" || agent === "working" || agent === "streaming" || agent === "needs-you"))) && (
              <StreamingMessage text={streaming} live={live} agent={agent} stopping={stopping} />
            )}
            {pendingMedia.length > 0 && <PendingMediaList items={pendingMedia} />}
            {waiting && !streaming ? (
              <WaitingNotice threadId={activeId} waiting={waiting} />
            ) : !streaming && !live && (agent === "thinking" || agent === "working") && (
              <ThinkingDots label={stopping ? "Stopping" : agent === "working" && step?.tool ? `Running ${step.tool}` : "Thinking"} className="pl-10" />
            )}
            {notice && busy && (
              <p className={cx("ml-10 flex items-start gap-2 text-xs", notice.level === "warning" ? "text-amber" : "text-ink3")} role="status">
                {notice.level === "warning" ? <AlertTriangle size={13} className="mt-px shrink-0" aria-hidden="true" /> : <Info size={13} className="mt-px shrink-0" aria-hidden="true" />}
                {notice.message}
              </p>
            )}
            <UndoChanges threadId={activeId} lastYours={lastYoursMessage?.content ?? null} busy={busy} />
            <ResearchPlan />
          </div>
        )}
      </div>
      {!follow.following && !isEmpty && (
        <button
          onClick={() => follow.jump()}
          className="absolute bottom-4 left-1/2 flex h-8 -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-xs font-medium text-ink2 shadow-md transition-colors hover:border-line-strong hover:text-ink"
          aria-label="Jump to the latest message"
        >
          {busy && unseen === 0 ? <span className="h-1.5 w-1.5 animate-dot-pulse rounded-full bg-accent" aria-hidden="true" /> : null}
          {unseen > 0 && <span className="h-1.5 w-1.5 rounded-full bg-blue" aria-hidden="true" />}
          {jumpLabel({ busy, unseen, finished })}
          <ArrowDown size={13} aria-hidden="true" />
        </button>
      )}
      </div>

      <ResearchBar />
      {/* While research runs, its bar shows the questions (and Details the checklist): one progress display, not two. */}
      {prompts.length > 0 && (
        <div className="shrink-0 px-8 pt-1">
          <div className="mx-auto w-full max-w-[780px]">
            <NeedsYou items={prompts.map((p) => ({
              id: p.id,
              described: describePrompt(p),
              options: rolesFor(p.options),
              list: p.kind === "choice" || p.options.some((o) => o.label.length > 32),
              cancelable: p.kind === "choice",
              onAnswer: (v) => answerPrompt(store, p, v),
            }))} />
          </div>
        </div>
      )}
      {!researching && <PlanCard surface={composer.surface} />}
      <Composer {...composer} />
    </section>
  );
}
