import { AlertCircle, ExternalLink, Play, RotateCw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { formatBytes, type ArtifactRef } from "~/api/artifacts";
import { useConnections } from "~/shell/connections";
import { isTauri } from "~/shell/tauri";
import { cx } from "~/lib/cx";
import { mediaGrid } from "~/components/MediaSkeleton";
import { useArtifactBlob } from "./useArtifactBlob";

/* ═══════════════════════════════════════════════════════════════
   Pictures and videos in a reply, the way chat apps show them: one is a
   card at its own shape, several are a grid of tiles (nine at most, then
   "+N"). A video is its first frame with a play button, never a bulky
   player in the text. Any tile opens the full-screen slideshow, which
   plays videos too. While a file downloads the tile shimmers and, for a
   big one, shows how far it got; a failure offers Retry and Open.
   ═══════════════════════════════════════════════════════════════ */

/** Pictures and videos: shown as tiles and opened in the slideshow. */
export function isVisual(a: Pick<ArtifactRef, "kind">): boolean {
  return a.kind === "image" || a.kind === "video";
}

/** Tiles shown in a reply; more open in the slideshow. */
export const SHOWN = 9;

/** The percentage is shown only for files big enough to take a moment. */
const SHOW_PERCENT_FROM = 1.5 * 1024 ** 2;

/** Open the file in its own app (Desktop on Mercury's computer); else show it in Finder. */
export async function openOutside(path: string): Promise<string | null> {
  try {
    const { openPath, revealItemInDir } = await import("@tauri-apps/plugin-opener");
    try { await openPath(path); return null; }
    catch { await revealItemInDir(path); return "Shown in Finder: open it from there."; }
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

function useCanOpenOutside(): boolean {
  const local = useConnections((s) => s.connections.find((c) => c.id === s.activeId)?.kind === "local");
  return isTauri && !!local;
}

/** What a tile shows until its file is in: a shimmer, a ring with the percentage, or the failure. */
function Loading({ a, progress, failed, retry, compact }: { a: ArtifactRef; progress: number | null; failed: boolean; retry: () => void; compact?: boolean }) {
  const outside = useCanOpenOutside();
  const [note, setNote] = useState<string | null>(null);
  if (failed) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-soft p-2 text-center">
        <AlertCircle size={compact ? 16 : 20} className="text-ink4" />
        {!compact && <span className="text-xs text-ink3">Couldn't load {a.kind === "video" ? "the video" : "the picture"}</span>}
        <div className="flex flex-wrap justify-center gap-1.5">
          <button onClick={(e) => { e.stopPropagation(); retry(); }} className="flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-2xs text-ink2 ring-1 ring-line hover:text-ink" aria-label={`Retry ${a.name}`}>
            <RotateCw size={11} /> Retry
          </button>
          {outside && (
            <button onClick={(e) => { e.stopPropagation(); void openOutside(a.path).then(setNote); }} className="flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-2xs text-ink2 ring-1 ring-line hover:text-ink" aria-label={`Open ${a.name} in another app`}>
              <ExternalLink size={11} /> Open
            </button>
          )}
        </div>
        {note && !compact && <span className="text-2xs text-ink4">{note}</span>}
      </div>
    );
  }
  const pct = progress == null ? null : Math.round(progress * 100);
  const showPct = pct != null && (a.size ?? 0) >= SHOW_PERCENT_FROM;
  return (
    <div className="absolute inset-0 overflow-hidden bg-soft" role="progressbar" aria-label={`Loading ${a.name}`} aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
      <div className="media-sweep absolute inset-0" aria-hidden="true" />
      {showPct ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <Ring value={progress ?? 0} size={compact ? 30 : 40} />
          {!compact && <span className="font-mono text-2xs text-ink3">{pct}% · {formatBytes(a.size ?? 0)}</span>}
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-ink4/40 border-t-ink3" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

function Ring({ value, size }: { value: number; size: number }) {
  const r = size / 2 - 3;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--ink-4) / 0.3)" strokeWidth="3" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--ink-2))" strokeWidth="3" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - value)} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: "stroke-dashoffset 200ms" }} />
    </svg>
  );
}

function PlayBadge({ big }: { big?: boolean }) {
  return (
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
      <span className={cx("flex items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-sm", big ? "h-14 w-14" : "h-9 w-9")}>
        <Play size={big ? 24 : 15} className="ml-0.5 fill-current" />
      </span>
    </span>
  );
}

/** One tile's picture or first video frame, over its loader. */
function Frame({ a, big, children }: { a: ArtifactRef; big?: boolean; children?: ReactNode }) {
  const { url, progress, failed, retry } = useArtifactBlob(a.id);
  return (
    <>
      {url && a.kind === "image" && (
        <img src={url} alt={a.name} draggable={false}
          className="absolute inset-0 block h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]" />
      )}
      {url && a.kind === "video" && (
        // The first frame as the poster: muted, never playing here.
        <video src={`${url}#t=0.1`} muted playsInline preload="metadata" tabIndex={-1}
          className="absolute inset-0 block h-full w-full object-cover" />
      )}
      {url && a.kind === "video" && <PlayBadge big={big} />}
      {!url && <Loading a={a} progress={progress} failed={failed} retry={retry} compact={!big} />}
      {children}
    </>
  );
}

/** One picture at its own shape; a square holds the place while it loads. */
function NaturalImage({ a }: { a: ArtifactRef }) {
  const { url, progress, failed, retry } = useArtifactBlob(a.id);
  if (url) return <img src={url} alt={a.name} className="block h-auto w-full" draggable={false} />;
  return <div className="relative aspect-square w-full"><Loading a={a} progress={progress} failed={failed} retry={retry} /></div>;
}

/** A reply's pictures and videos: one card, or a grid; each opens the slideshow at itself. */
export function VisualMedia({ items, fresh, onOpen }: { items: ArtifactRef[]; fresh: boolean; onOpen: (index: number) => void }) {
  if (!items.length) return null;
  if (items.length === 1) {
    const a = items[0];
    if (a.kind === "video") {
      return (
        <button onClick={() => onOpen(0)} title={a.name} aria-label={`Play ${a.name}`}
          className={cx("group relative block aspect-video w-full max-w-[520px] overflow-hidden rounded-xl border border-line bg-black", fresh && "media-reveal")}>
          <Frame a={a} big />
        </button>
      );
    }
    return (
      <button onClick={() => onOpen(0)} title={a.name} aria-label={`Open ${a.name}`}
        className={cx("group relative block w-full max-w-[380px] overflow-hidden rounded-xl border border-line bg-soft", fresh && "media-reveal")}>
        <NaturalImage a={a} />
      </button>
    );
  }
  const grid = mediaGrid(items.length);
  return (
    <div className="grid gap-2" style={{ maxWidth: grid.maxWidth, gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))` }}>
      {items.slice(0, SHOWN).map((a, i) => (
        <button key={a.id} onClick={() => onOpen(i)} title={a.name} aria-label={`Open ${a.name}`}
          className={cx("group relative block aspect-square overflow-hidden rounded-xl border border-line bg-soft", fresh && "media-reveal")}
          style={fresh ? { animationDelay: `${i * 90}ms` } : undefined}>
          <Frame a={a}>
            {i === SHOWN - 1 && items.length > SHOWN && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-lg font-medium text-white">+{items.length - SHOWN + 1}</span>
            )}
          </Frame>
        </button>
      ))}
    </div>
  );
}

/** A sound in the reply: a compact player, with its loader until the file is in. */
export function AudioCard({ a, fresh, onOpen }: { a: ArtifactRef; fresh: boolean; onOpen: () => void }) {
  const { url, progress, failed, retry } = useArtifactBlob(a.id);
  return (
    <div className={cx("flex w-full max-w-[420px] flex-col gap-1.5 rounded-xl border border-line bg-surface px-3 py-2.5", fresh && "media-reveal")}>
      {url ? <audio src={url} controls preload="metadata" className="h-9 w-full" /> : <div className="relative h-9 overflow-hidden rounded-lg"><Loading a={a} progress={progress} failed={failed} retry={retry} compact /></div>}
      <button onClick={onOpen} className="truncate text-left text-xs text-ink4 hover:text-ink2">{a.name}{a.size ? ` · ${formatBytes(a.size)}` : ""}</button>
    </div>
  );
}
