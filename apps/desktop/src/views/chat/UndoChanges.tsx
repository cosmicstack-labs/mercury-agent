import { History, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { undo as undoApi } from "~/api/mercury";
import { useConversationStore } from "~/app/conversation";
import { Button } from "~/components/ui/Button";
import { Dialog } from "~/components/ui/Dialog";

/**
 * Under a finished task that changed files: "3 files changed · Undo changes"
 * (ADR-054). Undo shows what it will put back, then does it. A file changed
 * again after the task is left alone, and what can't be undone (a sent
 * message, a push) is named.
 */
export function UndoChanges({ threadId, lastYours, busy }: { threadId: string | null; lastYours: string | null; busy: boolean }) {
  const store = useConversationStore();
  const offer = store((s) => s.undo);
  const [plan, setPlan] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Opening a chat: offer the undo of its last task, if that task is still the last thing you asked.
  useEffect(() => {
    setResult(null);
    setError(null);
    if (!threadId || !lastYours) return;
    let live = true;
    undoApi.tasks(threadId).then(({ tasks }) => {
      const last = tasks[0];
      if (!live || !last || last.undoneAt) return;
      if (last.title.trim() !== lastYours.replace(/\s+/g, " ").trim().slice(0, 200)) return;
      if (!store.getState().undo) store.getState().setUndo({ id: last.id, title: last.title, summary: last.summary });
    }).catch(() => { /* an older runtime has no undo */ });
    return () => { live = false; };
  }, [threadId, lastYours, store]);

  async function ask() {
    if (!offer) return;
    setError(null);
    setWorking(true);
    try {
      setPlan((await undoApi.plan(offer.id)).text);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't check what to undo.");
    } finally {
      setWorking(false);
    }
  }

  async function run() {
    if (!offer) return;
    setPlan(null);
    setWorking(true);
    try {
      const done = await undoApi.run(offer.id);
      setResult(done.text);
      store.getState().setUndo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't undo that.");
    } finally {
      setWorking(false);
    }
  }

  if (busy) return null;
  if (result) {
    return <p className="ml-10 whitespace-pre-line text-xs text-ink3" role="status">{result}</p>;
  }
  if (!offer) return null;
  return (
    <div className="ml-10 flex items-center gap-2 text-xs text-ink3">
      <History size={13} aria-hidden="true" />
      <span>{offer.summary}</span>
      <span aria-hidden="true">·</span>
      <button
        onClick={() => void ask()}
        disabled={working}
        className="flex h-6 items-center gap-1 rounded-md px-1.5 text-ink2 hover:bg-ink/[0.06] hover:text-ink disabled:opacity-60"
        title="Put back what this task changed"
      >
        {working && <Loader2 size={13} className="animate-spin" />}
        Undo changes
      </button>
      {error && <span className="text-red" role="alert">{error}</span>}
      <Dialog open={plan !== null} onOpenChange={(open) => { if (!open) setPlan(null); }} title="Undo this task's changes?" description="Files changed again since then are left as they are.">
        <p className="mb-4 max-h-64 overflow-y-auto whitespace-pre-line text-sm text-ink2">{plan}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setPlan(null)}>Keep them</Button>
          <Button variant="primary" onClick={() => void run()}>Undo changes</Button>
        </div>
      </Dialog>
    </div>
  );
}
