import { useEffect, useState } from "react";
import { artifactBlobUrl, artifactProgress, forgetArtifactBlob, onArtifactProgress } from "~/api/artifacts";

/**
 * An artifact's file as a blob URL, with how far the download got (0..1, or null when the
 * server didn't say the size), whether it failed, and a retry. Pictures and videos show a
 * loader from this instead of an empty box while a big file comes in.
 */
export function useArtifactBlob(id: string | undefined): { url: string | null; progress: number | null; failed: boolean; retry: () => void } {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let live = true;
    setUrl(null);
    setFailed(false);
    setProgress(artifactProgress(id));
    const off = onArtifactProgress(id, (p) => { if (live) setProgress(p); });
    void artifactBlobUrl(id).then((u) => {
      if (!live) return;
      if (u) setUrl(u); else setFailed(true);
    });
    return () => { live = false; off(); };
  }, [id, attempt]);
  return { url, progress, failed, retry: () => { if (id) forgetArtifactBlob(id); setAttempt((n) => n + 1); } };
}
