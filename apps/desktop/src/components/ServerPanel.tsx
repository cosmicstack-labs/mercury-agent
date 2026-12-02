import { Check, Cloud, Copy, ExternalLink, Lock, Plus, QrCode, ShieldAlert, ShieldCheck, Smartphone, X } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { create } from "zustand";
import * as api from "~/api/mercury";
import type { PairedDevice, SecurityStatus } from "~/api/mercury";
import { Button } from "~/components/ui/Button";
import { Dialog } from "~/components/ui/Dialog";
import { Input } from "~/components/ui/Input";
import { Switch } from "~/components/ui/Switch";
import { Spinner } from "~/components/ui/bits";
import { useHealth } from "~/app/health";
import { PairPhone } from "~/views/settings/PairPhone";
import { desktop } from "~/shell/tauri";
import { useConnections } from "~/shell/connections";

/**
 * Remote access (/server) as a window of its own: typed in the chat, it
 * opens here instead of running as a chat turn (no loader in the
 * conversation, no menu stuck in the transcript). Everything goes through
 * /api/security/*, which answers only on the computer Mercury runs on.
 */

export const useServerPanel = create<{ open: boolean; pair: string | null; show: (pair?: string | null) => void; hide: () => void; startPair: (address?: string) => void; endPair: () => void }>((set) => ({
  open: false,
  pair: null,
  show: (pair = null) => set({ open: true, pair }),
  hide: () => set({ open: false, pair: null }),
  startPair: (address = "") => set({ pair: address }),
  endPair: () => set({ pair: null }),
}));

/** The composer hands "/server …" here. */
export function isServerCommand(text: string): boolean {
  return /^\/server(\s|$)/i.test(text.trim());
}

export function pairRequest(text: string): string | null {
  const m = /^\/server\s+pair(?:\s+(\S+))?\s*$/i.exec(text.trim());
  return m ? m[1] ?? "" : null;
}

const TAILSCALE = "100.64.0.0/10";

const ago = (iso: string | null | undefined): string => {
  if (!iso) return "never used";
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
};

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  return (
    <section className="border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-sm font-medium text-ink">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-ink3">{hint}</p>}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function Toggle({ id, label, detail, checked, onChange, busy }: { id: string; label: string; detail: string; checked: boolean; onChange: (v: boolean) => void; busy: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm text-ink">{label}</label>
        <p className="text-xs text-ink3">{detail}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={busy} />
    </div>
  );
}

/** The /server window: the same controls as Settings → Remote access, opened from the chat. */
export function ServerPanel() {
  const open = useServerPanel((s) => s.open);
  const hide = useServerPanel((s) => s.hide);
  const pair = useServerPanel((s) => s.pair);
  const startPair = useServerPanel((s) => s.startPair);
  const endPair = useServerPanel((s) => s.endPair);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) hide(); }} title="Remote access" description="Which other devices can reach this Mercury, and how." width={560}>
      {open && <RemoteAccess pair={pair} onPair={(p) => (p === null ? endPair() : startPair(p))} />}
    </Dialog>
  );
}

/**
 * Everything /server does, for the owner on the computer Mercury runs on: remote access on or
 * off, allowed addresses, the phone address, paired devices, QR pairing, device tokens, the
 * security check. Mercury decides what "this computer" is: when Desktop is connected to a
 * Mercury elsewhere (another computer, a server, the cloud), it says these are managed there.
 */
export function RemoteAccess({ pair, onPair }: { pair: string | null; onPair: (address: string | null) => void }) {
  const startPair = (address = "") => onPair(address);
  const endPair = () => onPair(null);
  const connection = useConnections((st) => st.connections.find((c) => c.id === st.activeId));
  const canPair = !!useHealth()?.features?.includes("auth.pairCode");
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phoneAddress, setPhoneAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [ip, setIp] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [token, setToken] = useState<{ name: string; value: string } | null>(null);
  // The runtime decides what "this computer" is (a remote connection can be a loopback one).
  const [elsewhere, setElsewhere] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await api.server.status()); setError(null); setElsewhere(false); }
    catch (e) {
      if ((e as { status?: number }).status === 403) { setElsewhere(true); return; }
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  // Fresh every time it shows; nothing lingers once it's gone (a token least of all: it unmounts).
  useEffect(() => { void load(); }, [load, connection?.id]);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setNote(null);
    setError(null);
    try { await fn(); if (done) setNote(done); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  const r = status?.remote;

  function addIp(e?: FormEvent, value = ip) {
    e?.preventDefault();
    const rule = value.trim();
    if (!rule || !r) return;
    void act(async () => { await api.server.setRemote({ allowIps: [...new Set([...r.allowIps, rule])] }); setIp(""); }, `Allowed ${rule}. Only listed addresses can connect now.`);
  }

  function savePhoneAddress(e?: FormEvent, value: string | null = phoneAddress) {
    e?.preventDefault();
    if (value !== null && !value.trim()) return;
    void act(async () => {
      const saved = await api.server.setAddress(value === null ? null : value.trim());
      setNote(saved.message);
      setPhoneAddress("");
    });
  }

  function makeToken(e: FormEvent) {
    e.preventDefault();
    const name = tokenName.trim() || "Manual token";
    void act(async () => { const made = await api.server.createDevice(name); setToken({ name: made.device.name, value: made.token }); setTokenName(""); });
  }

  async function copyToken() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token.value);
      // Copied: the token leaves the screen, as it was the point of showing it.
      setNote(`Token for “${token.name}” copied. Paste it into the device; it isn't shown again.`);
      setToken(null);
    } catch {
      setError("Couldn't reach the clipboard: select the token and copy it, then press Done.");
    }
  }

  return (
    <>
      {elsewhere ? (
        <ManagedElsewhere name={connection?.name} />
      ) : !status ? (
        error ? <p className="text-sm text-red">{error}</p> : <div className="flex justify-center py-8"><Spinner /></div>
      ) : (
        <div className="flex flex-col gap-4">
          {(note || error) && (
            // Pinned to the top of the window: a result is seen wherever the owner scrolled to.
            <div role="status" className={`sticky top-0 z-10 rounded-md border px-2.5 py-1.5 text-xs shadow-sm ${error ? "border-red/30 bg-raised text-red" : "border-accent/40 bg-raised text-ink2"}`}>{error ?? note}</div>
          )}

          {canPair && (
            <div className="flex flex-col gap-3 rounded-xl border border-accent/40 bg-accent/[0.06] p-4 sm:flex-row sm:items-center">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent" aria-hidden="true"><Smartphone size={22} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">Connect a phone</p>
                <p className="mt-0.5 text-xs text-ink3">
                  Show a QR code here and scan it with the Mercury app. No password: showing the code is your approval.
                  {status.devices.length ? ` ${status.devices.length} device${status.devices.length === 1 ? "" : "s"} paired.` : ""}
                </p>
              </div>
              <Button size="md" variant="primary" className="shrink-0" disabled={busy || !!token} onClick={() => startPair()}><QrCode size={15} /> Pair a phone</Button>
            </div>
          )}

          {status.pending.length > 0 && (
            <Section title={`Waiting for you (${status.pending.length})`}>
              {status.pending.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 py-1">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink">{p.title}</p>
                    <p className="text-xs text-ink3">Code {p.code}{p.ip ? ` · from ${p.ip}` : ""}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.security.decide(p.id, "deny"), `Denied: ${p.title}.`)}>Deny</Button>
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => void act(() => api.security.decide(p.id, "allow"), `Approved: ${p.title}.`)}><ShieldCheck size={13} /> Approve</Button>
                  </div>
                </div>
              ))}
            </Section>
          )}

          <Section title="Access">
            <Toggle id="srv-remote" label="Remote access" detail={r!.enabled ? "Approved devices can connect from other computers and phones." : "Only this computer can use Mercury."} checked={r!.enabled} busy={busy}
              onChange={(v) => void act(() => api.server.setRemote({ enabled: v }), v ? "Remote access is on." : "Remote access is off: every other device is refused.")} />
            <Toggle id="srv-shell" label="Terminal for remote devices" detail={r!.allowShell ? "On: each command still asks you first." : "Off: remote devices can't run commands."} checked={r!.allowShell} busy={busy}
              onChange={(v) => void act(() => api.server.setRemote({ allowShell: v }), v ? "Remote devices may use the terminal; each command asks you." : "The terminal is off for remote devices.")} />
            <div className="flex items-start justify-between gap-4 py-1.5">
              <div className="min-w-0">
                <p className="text-sm text-ink">Web dashboard</p>
                <p className="text-xs text-ink3">Opens signed in on this computer. Other devices sign in with a device token.</p>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => { const { url } = await api.server.browserLink(); await desktop.openExternal(url); }, "Opened the dashboard in your browser.")}><ExternalLink size={13} /> Open in browser</Button>
            </div>
          </Section>

          <Section title="Allowed addresses" hint={r!.allowIps.length ? "Only these addresses can connect." : "Any address (approved devices from anywhere)."}>
            {r!.allowIps.map((rule) => (
              <div key={rule} className="flex items-center justify-between py-0.5">
                <span className="font-mono text-sm text-ink">{rule}</span>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${rule}`} onClick={() => void act(() => api.server.setRemote({ allowIps: r!.allowIps.filter((x) => x !== rule) }), `Removed ${rule}.`)}><X size={13} /> Remove</Button>
              </div>
            ))}
            <form className="mt-1.5 flex gap-2" onSubmit={(e) => addIp(e)}>
              <Input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="203.0.113.7 or 192.168.1.0/24" mono aria-label="Address or range to allow" autoComplete="off" spellCheck={false} />
              <Button type="submit" size="md" variant="outline" disabled={busy || !ip.trim()}><Plus size={13} /> Add</Button>
            </form>
            <div className="mt-2 flex flex-wrap gap-2">
              {!r!.allowIps.includes(TAILSCALE) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => addIp(undefined, TAILSCALE)}>Add my Tailscale network</Button>}
              {status.lastRemote?.clientIpKnown && !r!.allowIps.includes(status.lastRemote.ip) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => addIp(undefined, status.lastRemote!.ip)}>Add {status.lastRemote.ip} (last remote device)</Button>}
              {r!.allowIps.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.server.setRemote({ allowIps: [] }), "Any address may connect again (devices still need approval).")}>Allow any address</Button>}
            </div>
            {status.lastRemote && !status.lastRemote.clientIpKnown && r!.allowIps.length > 0 && (
              <p className="mt-2 text-xs text-amber">Your tunnel doesn't pass client addresses, so this list refuses every remote device until it does.</p>
            )}
          </Section>

          {status.phone && (
            <Section title="Phone address" hint="Pairing QR codes send phones here: your https tunnel to Mercury (Tailscale Serve, Cloudflare Tunnel…).">
              <div className="flex items-center justify-between gap-2 py-0.5">
                <span className="truncate font-mono text-sm text-ink">{status.phone.address ?? "Not set"}</span>
                <span className="shrink-0 text-xs text-ink4">{status.phone.address ? (status.phone.source === "saved" ? "saved" : "found through Tailscale Serve") : ""}</span>
              </div>
              {status.phone.problem && <p className="mt-1 text-xs text-amber">{status.phone.problem}</p>}
              <form className="mt-1.5 flex gap-2" onSubmit={(e) => savePhoneAddress(e)}>
                <Input value={phoneAddress} onChange={(e) => setPhoneAddress(e.target.value)} placeholder="https://mac.tail1234.ts.net" mono aria-label="Address phones open Mercury at" autoComplete="off" spellCheck={false} />
                <Button type="submit" size="md" variant="outline" disabled={busy || !phoneAddress.trim()}>{status.phone.saved ? "Change" : "Save"}</Button>
              </form>
              {status.phone.saved && <Button className="mt-2" size="sm" variant="ghost" disabled={busy} onClick={() => savePhoneAddress(undefined, null)}>Clear (find it through Tailscale Serve)</Button>}
            </Section>
          )}

          <Section title={`Devices (${status.devices.length} of ${r!.maxDevices})`} hint={r!.idleDays ? `Unused devices stop working after ${r!.idleDays} days.` : "Devices never expire."}>
            {status.devices.length === 0 && <p className="text-sm text-ink3">No devices are paired.</p>}
            {status.devices.map((d: PairedDevice) => (
              <div key={d.id} className="flex items-center justify-between gap-3 py-1">
                <div className="min-w-0">
                  <p className="truncate text-sm text-ink">{d.name}</p>
                  <p className="text-xs text-ink3">{d.platform} · {ago(d.lastSeenAt)}{d.lastIp ? ` · ${d.lastIp}` : ""}</p>
                </div>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.server.revokeDevice(d.id), `Signed out “${d.name}”.`)}>Sign out</Button>
              </div>
            ))}
            {token ? (
              <div className="mt-2 rounded-lg border border-accent/40 bg-soft p-3">
                <p className="text-sm font-medium text-ink">Token for “{token.name}”</p>
                <p className="mt-0.5 text-xs text-ink3">Shown only now. Paste it into the device: Connect with a device token.</p>
                <p className="mt-2 select-all break-all rounded-md bg-surface p-2 font-mono text-xs text-ink">{token.value}</p>
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => { setToken(null); setNote(`Token for “${token.name}” made.`); }}><Check size={13} /> Done</Button>
                  <Button size="sm" variant="primary" onClick={() => void copyToken()}><Copy size={13} /> Copy and close</Button>
                </div>
              </div>
            ) : (
              <>
              <p className="mt-3 text-xs text-ink3">No camera, or another computer? Make a device token and paste it there.</p>
              <form className="mt-1.5 flex gap-2" onSubmit={makeToken} aria-label="Make a device token by hand">
                <Input value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="Device name, e.g. My phone" aria-label="Name of the device" autoComplete="off" />
                <Button type="submit" size="md" variant="outline" disabled={busy}>Make a token</Button>
              </form>
              </>
            )}
            {status.devices.length > 1 && (
              <Button className="mt-2" size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => api.server.revokeAll(), "Signed out every device.")}>Sign out every device</Button>
            )}
          </Section>

          <Section title={`Security check: ${status.check.summary}`}>
            {status.check.findings.filter((f) => f.level !== "ok").length === 0 ? (
              <p className="flex items-center gap-1.5 text-sm text-ink2"><ShieldCheck size={14} className="text-accent" /> Nothing to fix.</p>
            ) : status.check.findings.filter((f) => f.level !== "ok").map((f, i) => (
              <div key={i} className="flex items-start gap-2 py-1">
                <ShieldAlert size={14} className={`mt-0.5 shrink-0 ${f.level === "risk" ? "text-red" : "text-amber"}`} />
                <div className="min-w-0">
                  <p className="text-sm text-ink">{f.title}</p>
                  {(f.detail || f.fix) && <p className="text-xs text-ink3">{[f.detail, f.fix].filter(Boolean).join(" ")}</p>}
                </div>
              </div>
            ))}
          </Section>
          {busy && <div className="flex justify-end"><Spinner size={12} /></div>}
        </div>
      )}
      <Dialog open={canPair && !elsewhere && pair !== null} onOpenChange={(o) => { if (!o) { endPair(); void load(); } }} title="Pair a phone" description="Scan the code with the Mercury app on your phone.">
        {canPair && !elsewhere && pair !== null && <PairPhone initialAddress={pair || undefined} onPaired={() => void load()} onClose={() => { endPair(); void load(); }} />}
      </Dialog>
    </>
  );
}

/** Desktop is connected to a Mercury on another computer or in the cloud: what can be done, and where. */
function ManagedElsewhere({ name }: { name?: string }) {
  const items = ["Turning remote access on or off", "Allowed addresses and the phone address", "Pairing a phone with a QR code", "Making device tokens and signing devices out", "The security check"];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3 rounded-lg border border-line bg-soft p-3.5">
        <Cloud size={18} className="mt-0.5 shrink-0 text-ink3" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">Managed where {name ? `“${name}”` : "this Mercury"} runs</p>
          <p className="mt-0.5 text-sm text-ink3">
            This Mercury runs on another computer or in the cloud, not on this one. For safety its remote access can only be changed there: open Mercury Desktop on that computer, or type <code className="font-mono text-xs">/server</code> in its terminal.
          </p>
        </div>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink4">Available there</p>
        <ul className="mt-1.5 flex flex-col gap-1">
          {items.map((t) => (
            <li key={t} className="flex items-center gap-2 text-sm text-ink4"><Lock size={12} className="shrink-0" /> {t}</li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-ink3">Paired devices for this connection are listed in Settings → Connections → Paired devices.</p>
    </div>
  );
}
