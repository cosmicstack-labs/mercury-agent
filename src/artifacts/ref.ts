import type { ArtifactKind } from './classify.js';
import type { Artifact } from './store.js';

/** What a message or an event carries about an artifact (never the stored path). */
export interface ArtifactRef { id: string; name: string; kind: ArtifactKind; mime: string; size: number; path: string; tool?: string; batch?: string; prompt?: string }

export function artifactRef(a: Artifact): ArtifactRef {
  // `tool`: the apps show what a media model made (generate_*) large and playable.
  return { id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size, path: a.originalPath, ...(a.tool ? { tool: a.tool } : {}), ...(a.batch ? { batch: a.batch } : {}), ...(a.prompt ? { prompt: a.prompt } : {}) };
}

const LABEL: Record<ArtifactKind, string> = { image: 'image', video: 'video', audio: 'audio', pdf: 'PDF', document: 'document', text: 'notes', file: 'file' };
export function artifactKindLabel(kind: ArtifactKind): string {
  return LABEL[kind];
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = Math.round(n / 1024);
  if (kb < 1024) return `${kb} KB`;
  const mb = n / 1024 ** 2;
  if (Math.round(mb * 10) / 10 < 1024) return `${mb.toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
