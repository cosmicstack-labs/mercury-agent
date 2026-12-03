import { describe, expect, it } from 'vitest';
import { pcmToUlaw, spoken, ulawDecode, ulawEncode, ulawToPcm } from './watch-relay.js';

describe('the watch call relay', () => {
  it('µ-law round-trips speech within G.711 precision', () => {
    for (const v of [0, 1, -1, 100, -100, 1000, -1000, 8000, -8000, 32000, -32000]) {
      const back = ulawDecode(ulawEncode(v));
      expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(8, Math.abs(v) * 0.04));
    }
    expect(ulawEncode(0)).toBe(0xff);
  });

  it('converts 8 kHz µ-law to 16 kHz PCM and 24 kHz PCM back to 8 kHz µ-law', () => {
    const tone = Buffer.alloc(24_000 * 2);
    for (let i = 0; i < 24_000; i++) tone.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / 24_000) * 10_000), i * 2);
    const ulaw = pcmToUlaw(tone, 24_000);
    expect(ulaw.length).toBe(8000);
    const pcm16k = ulawToPcm(ulaw, 16_000);
    expect(pcm16k.length).toBe(16_000 * 2);
    let peak = 0;
    for (let i = 0; i < 16_000; i++) peak = Math.max(peak, Math.abs(pcm16k.readInt16LE(i * 2)));
    expect(peak).toBeGreaterThan(8_000);
    expect(peak).toBeLessThan(11_000);
  });

  it('reads aloud the answer, not its code, links or tables', () => {
    expect(spoken('Done, I saved it.')).toBe('Done, I saved it.');
    const s = spoken('Here: [docs](https://x.dev)\n```js\ncode()\n```\n| a | b |\n|---|---|');
    expect(s).toContain('docs');
    expect(s).not.toMatch(/https|code\(\)|\|/);
    expect(s).toContain("Mercury chat");
  });
});
