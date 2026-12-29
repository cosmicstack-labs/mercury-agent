import { Plug } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { modelsApi, traceEngineApi, type ProviderInfo } from "~/api/models";
import { Button } from "~/components/ui/Button";
import { Spinner } from "~/components/ui/bits";

/**
 * Connect Trace: Trace Engine shows the same code, and once it's approved
 * there Mercury saves the address and key. Cancelling, or closing the
 * dialog, stops the wait and nothing is saved.
 */
export function TraceEngineConnect({ onConnected }: { onConnected: (p: ProviderInfo) => void }) {
  const [connecting, setConnecting] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The attempt on screen; null once it's cancelled or over. */
  const attempt = useRef<object | null>(null);

  function cancel() {
    if (!attempt.current) return;
    attempt.current = null;
    void traceEngineApi.cancel().catch(() => {});
    setConnecting(false);
    setCode(null);
  }
  useEffect(() => cancel, []);

  async function connect() {
    const mine = {};
    attempt.current = mine;
    setConnecting(true);
    setError(null);
    try {
      let s = await traceEngineApi.start();
      while (attempt.current === mine && s.status === "pending") {
        setCode(s.code ?? null);
        await new Promise((r) => setTimeout(r, 1000));
        if (attempt.current === mine) s = await traceEngineApi.progress();
      }
      if (attempt.current !== mine) return;
      if (s.status === "failed") throw new Error(s.error ?? "Couldn't connect to Trace Engine.");
      const next = s.status === "done" ? (await modelsApi.settings()).providers.find((p) => p.id === "traceEngine") : undefined;
      if (next && attempt.current === mine) onConnected(next);
    } catch (e) {
      if (attempt.current === mine) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (attempt.current === mine) {
        attempt.current = null;
        setConnecting(false);
        setCode(null);
      }
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-soft px-3 py-2.5">
      <p className="text-sm text-ink2">
        {code ? "Check that Trace Engine shows this code, then approve it there." : "Get the address and key from Trace Engine on the computer running Mercury."}
      </p>
      {code && (
        <div className="flex items-center gap-3">
          <span className="rounded-md bg-ink/[0.06] px-3 py-1.5 font-mono text-base tracking-widest text-ink">{code}</span>
          <Spinner size={14} />
        </div>
      )}
      {error && <p className="text-xs text-red" role="alert">{error}</p>}
      <div className="flex gap-2">
        {!code && <Button type="button" size="sm" variant="primary" loading={connecting} onClick={() => void connect()}><Plug size={13} /> Connect Trace</Button>}
        {connecting && <Button type="button" size="sm" variant="ghost" onClick={cancel}>Cancel</Button>}
      </div>
    </div>
  );
}
