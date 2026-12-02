import { File, FileImage, FileText, FileVideo, Music, Presentation, Sheet, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { artifactBlobUrl, formatBytes, KIND_LABEL, type ArtifactKind, type ArtifactRef } from "~/api/artifacts";
import { Dialog } from "~/components/ui/Dialog";
import { cx } from "~/lib/cx";
import { ArtifactViewer } from "./ArtifactViewer";
import { Lightbox } from "./Lightbox";
import { AudioCard, isVisual, VisualMedia } from "./ReplyMedia";

/**
 * Artifacts as cards: a real thumbnail for images, an icon for the rest
 * (videos aren't downloaded just to draw a tile). The strip under a reply
 * opens each one in the previewer.
 */

const TONE: Record<ArtifactKind, string> = {
  image: "bg-cyan/15 text-cyan", video: "bg-accent/15 text-accent", audio: "bg-amber/15 text-amber", pdf: "bg-red/12 text-red",
  document: "bg-ink/[0.07] text-ink2", text: "bg-ink/[0.07] text-ink2", file: "bg-ink/[0.07] text-ink3",
};

export function ArtifactIcon({ kind, name, size = 32 }: { kind: ArtifactKind; name: string; size?: number }) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const Icon = kind === "image" ? FileImage : kind === "video" ? FileVideo : kind === "audio" ? Music : kind === "pdf" ? FileText
    : kind === "document" ? (/^(xlsx?|ods|numbers|csv)$/.test(ext) ? Sheet : /^(pptx?|odp|key)$/.test(ext) ? Presentation : FileText)
    : kind === "text" ? FileText : File;
  return (
    <span className={cx("flex shrink-0 items-center justify-center rounded-lg", TONE[kind])} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.5)} />
    </span>
  );
}

export function ArtifactThumb({ id, kind, name, className }: { id: string; kind: ArtifactKind; name: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (kind !== "image") return;
    let live = true;
    void artifactBlobUrl(id).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [id, kind]);
  if (kind === "image" && url) return <img src={url} alt={name} className={cx("h-full w-full object-cover", className)} loading="lazy" draggable={false} />;
  return (
    <span className={cx("relative flex h-full w-full items-center justify-center bg-soft", className)}>
      <ArtifactIcon kind={kind} name={name} size={40} />
      {kind === "video" && <Play size={14} className="absolute bottom-2 right-2 fill-current text-ink3" />}
      <span className="absolute left-2 top-2 rounded bg-surface/90 px-1.5 font-mono text-2xs uppercase text-ink3">{name.split(".").pop()}</span>
    </span>
  );
}

/**
 * Pictures, clips and sounds are shown large and playable in the reply, whether a media model
 * made them (generate_image, _video, _music, _speech) or Mercury downloaded or saved them.
 */
export function isPlayable(a: Pick<ArtifactRef, "kind">): boolean {
  return a.kind === "image" || a.kind === "video" || a.kind === "audio";
}

/** Under a reply: what this turn made, one tap from a preview. */
export function ArtifactStrip({ items, onOpenThread, fresh = false }: { items: ArtifactRef[]; onOpenThread?: (threadId: string) => void; fresh?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  /** Which picture or video the full-screen slideshow shows (the rest open in the viewer). */
  const [viewing, setViewing] = useState<number | null>(null);
  if (!items.length) return null;
  const visuals = items.filter(isVisual);
  const sounds = items.filter((a) => a.kind === "audio");
  const rest = items.filter((a) => !isPlayable(a));
  const prompts = [...new Set(visuals.map((a) => a.prompt).filter(Boolean))];
  const prompt = prompts.length === 1 ? prompts[0] : undefined;
  return (
    <div className="mt-3 flex flex-col gap-2" aria-label="Artifacts">
      {visuals.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <VisualMedia items={visuals} fresh={fresh} onOpen={setViewing} />
          {visuals.length > 1 && (
            <p className="line-clamp-1 text-2xs text-ink4" title={prompt}>{countLabel(visuals)}{prompt ? ` · ${prompt}` : ""}</p>
          )}
        </div>
      )}
      {sounds.map((a) => <AudioCard key={a.id} a={a} fresh={fresh} onOpen={() => setOpen(a.id)} />)}
      {viewing !== null && visuals.length > 0 && (
        <Lightbox items={visuals} index={Math.min(viewing, visuals.length - 1)} onIndex={setViewing} onClose={() => setViewing(null)} onDetails={(id) => { setViewing(null); setOpen(id); }} />
      )}
      {rest.length > 0 && <div className="flex flex-wrap gap-2">
      {rest.map((a) => (
        <button key={a.id} onClick={() => setOpen(a.id)} title={a.path}
          className="group flex w-[220px] items-center gap-2.5 overflow-hidden rounded-xl border border-line bg-surface p-1.5 pr-3 text-left transition-colors hover:border-ink/25">
          <span className="h-12 w-12 shrink-0 overflow-hidden rounded-lg"><ArtifactThumb id={a.id} kind={a.kind} name={a.name} /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-ink">{a.name}</span>
            <span className="block text-xs text-ink4">{KIND_LABEL[a.kind]} · {formatBytes(a.size)}</span>
          </span>
        </button>
      ))}
      </div>}
      <Dialog open={!!open} onOpenChange={(o) => { if (!o) setOpen(null); }} title="Artifact" width={860}>
        {open && <div className="-m-5 h-[70vh]"><ArtifactViewer id={open} onOpenThread={onOpenThread ? (t) => { setOpen(null); onOpenThread(t); } : undefined} onDeleted={() => setOpen(null)} /></div>}
      </Dialog>
    </div>
  );
}

/** "4 images", "2 videos", "3 images and a video". */
export function countLabel(items: Pick<ArtifactRef, "kind">[]): string {
  const images = items.filter((a) => a.kind === "image").length;
  const videos = items.length - images;
  const part = (n: number, one: string) => (n === 1 ? `a ${one}` : `${n} ${one}s`);
  if (!videos) return `${images} images`;
  if (!images) return `${videos} videos`;
  return `${part(images, "image").replace(/^a /, "1 ")} and ${part(videos, "video")}`;
}
