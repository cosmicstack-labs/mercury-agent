import React, { useEffect, useState } from 'react';
import Link from '@docusaurus/Link';
import { ARENA } from '@site/src/data/campaign';
import './styles.css';

/**
 * A temporary ballot ticket on the home page asking for a vote in the Hugging
 * Face Harness Arena. Client-only (it reads localStorage and the live
 * standings), dismissible, and gone when ARENA.active is false.
 */

type Place = { rank: number; of: number };

const KEY = `mx-arena-closed-${ARENA.id}`;

function untilUtcMidnight(now: number): string {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  const s = Math.max(0, Math.floor((next - now) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function usePlace(): Place | null {
  const [place, setPlace] = useState<Place | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(ARENA.api, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const st = d?.standings?.harnesses as Record<string, { votes: number }> | undefined;
        if (!st || !st[ARENA.harnessId]) return;
        const mine = st[ARENA.harnessId].votes;
        // Standard competition ranking: harnesses with more votes, plus one.
        const rank = 1 + Object.values(st).filter((h) => h.votes > mine).length;
        setPlace({ rank, of: Object.keys(st).length });
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);
  return place;
}

export default function ArenaTicket(): React.ReactElement | null {
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState('');
  const place = usePlace();

  useEffect(() => {
    if (!ARENA.active) return;
    let closed = false;
    try { closed = localStorage.getItem(KEY) === '1'; } catch { /* private mode: show it */ }
    if (closed) return;
    const t = setTimeout(() => setOpen(true), 900);
    const tick = () => setClock(untilUtcMidnight(Date.now()));
    tick();
    const i = setInterval(tick, 1000);
    return () => { clearTimeout(t); clearInterval(i); };
  }, []);

  if (!ARENA.active || !open) return null;

  const close = () => {
    setOpen(false);
    try { localStorage.setItem(KEY, '1'); } catch { /* nothing to remember */ }
  };

  return (
    <aside className="mx-ticket" aria-label="Vote for Mercury in the Hugging Face Harness Arena">
      <span className="mx-ticket__tape" aria-hidden="true">Temporary</span>
      <button type="button" className="mx-ticket__close" onClick={close} aria-label="Close">×</button>
      <div className="mx-ticket__stub" aria-hidden="true">
        <span>Admit one vote</span>
        <span className="mx-ticket__serial">No. {place ? String(place.rank).padStart(3, '0') : '···'}</span>
      </div>
      <div className="mx-ticket__body">
        <p className="mx-ticket__kicker">Hugging Face · Harness Arena</p>
        <p className="mx-ticket__title">Vote for <em>Mercury</em></p>
        <p className="mx-ticket__place">
          {place
            ? <>Mercury is <b>#{place.rank}</b> of {place.of} harnesses. Every vote moves it up.</>
            : <>The community picks its favourite agent harness. Mercury is on the ballot.</>}
        </p>
        <ol className="mx-ticket__steps">
          <li>Search <b>“Mercury”</b></li>
          <li>Sign in with <b>HF</b></li>
          <li>Vote <b>daily</b></li>
        </ol>
        <div className="mx-ticket__actions">
          <a className="mx-ticket__vote" href={ARENA.url} target="_blank" rel="noopener noreferrer">
            Vote for Mercury <span aria-hidden="true">↗</span>
          </a>
          <Link className="mx-ticket__why" to={ARENA.blog}>Why it matters</Link>
        </div>
        <p className="mx-ticket__clock">
          Today’s vote counts at 00:00 UTC <span className="mx-ticket__time">{clock}</span>
        </p>
      </div>
    </aside>
  );
}
