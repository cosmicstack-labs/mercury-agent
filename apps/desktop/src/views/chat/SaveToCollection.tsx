import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Bookmark, BookmarkCheck, BookmarkMinus, Check, FolderPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { setThreadSaved } from "~/app/events";
import { collectionOf, createCollection, refreshCollections, useCollections } from "~/app/collections";
import { Button } from "~/components/ui/Button";
import { Dialog } from "~/components/ui/Dialog";
import { Input } from "~/components/ui/Input";
import { Tooltip } from "~/components/ui/Tooltip";
import { cx } from "~/lib/cx";

/** Longest collection name the runtime accepts. */
export const NAME_MAX = 40;

/**
 * The bookmark in a chat's header. Like saving a post: one click saves to
 * Saved at once, and a small menu opens to move it to another collection or
 * a new one. Clicking a saved chat's bookmark opens the same menu, which can
 * also unsave it. `openSignal` opens it from the keyboard (⌘S).
 */
export function SaveToCollection({ threadId, savedAt, collectionId, openSignal }: {
  threadId: string;
  savedAt?: string;
  collectionId?: string;
  openSignal: number;
}) {
  const collections = useCollections((s) => s.list);
  const supported = useCollections((s) => s.supported);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const saved = !!savedAt;
  const current = collectionOf(collections, collectionId);

  useEffect(() => { void refreshCollections(); }, []);

  const activate = () => {
    if (!saved) {
      void setThreadSaved(threadId, true).catch(() => {});
      // A runtime without collections: a plain bookmark, nothing to choose.
      if (supported) setOpen(true);
      return;
    }
    if (supported) setOpen(true);
    else void setThreadSaved(threadId, false).catch(() => {});
  };

  useEffect(() => { if (openSignal > 0) activate(); }, [openSignal]);

  return (
    <>
      <Dropdown.Root open={open} onOpenChange={setOpen} modal={false}>
        <Tooltip label={saved ? `Saved in ${current.name}` : "Save for later"} shortcut="⌘S" side="bottom">
          <Dropdown.Trigger asChild>
            <Button
              variant="ghost" size="sm" icon
              onPointerDown={(e) => { e.preventDefault(); activate(); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } }}
              aria-label={saved ? `Saved in ${current.name}. Change collection` : "Save this chat"}
              aria-pressed={saved}>
              {saved ? <BookmarkCheck size={16} className="text-accent" /> : <Bookmark size={16} />}
            </Button>
          </Dropdown.Trigger>
        </Tooltip>
        <Dropdown.Portal>
          <Dropdown.Content align="start" side="bottom" sideOffset={6} collisionPadding={12}
            className="z-50 w-[248px] rounded-lg border border-line bg-raised p-1 text-sm text-ink shadow-xl animate-fade-in">
            <div className="px-2 pb-1.5 pt-1.5 text-sm">
              <span className="text-ink3">Saved to </span><span className="font-medium text-ink">{current.name}</span>
            </div>
            <Dropdown.Separator className="my-1 h-px bg-line" />
            <Dropdown.Label className="px-2 pb-1 pt-1 text-2xs font-medium uppercase tracking-wider text-ink3">Move to</Dropdown.Label>
            <div className="max-h-[260px] overflow-y-auto">
              {collections.map((c) => (
                <Dropdown.Item key={c.id}
                  onSelect={() => { if (c.id !== current.id) void setThreadSaved(threadId, true, c.id).catch(() => {}); }}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-ink/[0.06]">
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="font-mono text-2xs text-ink4">{c.count || ""}</span>
                  {c.id === current.id && <Check size={14} className="text-accent" aria-hidden="true" />}
                </Dropdown.Item>
              ))}
            </div>
            <Dropdown.Item onSelect={() => setCreating(true)}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-ink/[0.06]">
              <FolderPlus size={14} className="text-ink3" aria-hidden="true" />
              <span className="flex-1">New collection…</span>
            </Dropdown.Item>
            <Dropdown.Separator className="my-1 h-px bg-line" />
            <Dropdown.Item onSelect={() => void setThreadSaved(threadId, false).catch(() => {})}
              className={cx("flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-ink3 outline-none data-[highlighted]:bg-ink/[0.06] data-[highlighted]:text-ink")}>
              <BookmarkMinus size={14} aria-hidden="true" />
              <span className="flex-1">Remove from saved</span>
            </Dropdown.Item>
          </Dropdown.Content>
        </Dropdown.Portal>
      </Dropdown.Root>
      <NewCollectionDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => void setThreadSaved(threadId, true, id).catch(() => {})}
      />
    </>
  );
}

/** Name a new collection; the chat moves into it. */
export function NewCollectionDialog({ open, onClose, onCreated, title = "New collection" }: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
  title?: string;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.replace(/\s+/g, " ").trim();

  useEffect(() => { if (open) { setName(""); setError(null); } }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!clean || clean.length > NAME_MAX || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createCollection(clean);
      onCreated(created.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the collection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }} title={title} description="Group saved chats by topic, project or anything you like.">
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="collection-name" className="text-sm font-medium">Name</label>
          <Input id="collection-name" value={name} autoFocus disabled={busy} placeholder="Trip ideas" onChange={(e) => setName(e.target.value)} aria-describedby="collection-name-length" />
          <p id="collection-name-length" className={cx("text-xs", clean.length > NAME_MAX ? "text-red" : "text-ink3")}>{clean.length}/{NAME_MAX} characters</p>
          {error && <p role="alert" className="text-sm text-red">{error}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || !clean || clean.length > NAME_MAX}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
