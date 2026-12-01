import { describe, expect, it } from 'vitest';
import { FETCH_HEADERS, readCappedBody } from './fetch-url.js';

/** A Response whose body streams `chunks` forever, counting how many the consumer pulls. */
function endlessStream(chunk: Uint8Array, totalChunks: number): { resp: Response; pulled: () => number } {
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= totalChunks) {
        controller.close();
        return;
      }
      index += 1;
      controller.enqueue(chunk);
    },
  });
  return { resp: new Response(stream), pulled: () => index };
}

describe('fetch_url — decompression bomb guard (#227)', () => {
  it('never asks for brotli, so the CVE-2026-111497 decoder is not exercised', () => {
    expect(FETCH_HEADERS['Accept-Encoding']).not.toContain('br');
    expect(FETCH_HEADERS['Accept-Encoding']).toContain('gzip');
    expect(FETCH_HEADERS['Accept-Encoding']).toContain('deflate');
  });

  it('stops reading once the byte cap is reached', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    // ~1 GB available if the reader kept pulling.
    const { resp, pulled } = endlessStream(chunk, 16_384);

    const body = await readCappedBody(resp, 256 * 1024);

    expect(body.length).toBe(256 * 1024);
    // Four chunks fill the cap; the guard must not have drained the rest.
    expect(pulled()).toBeLessThanOrEqual(5);
  });

  it('returns the whole body when it fits', async () => {
    const { resp } = endlessStream(new TextEncoder().encode('hello'), 1);
    expect(await readCappedBody(resp, 1024)).toBe('hello');
  });

  it('handles a body-less response', async () => {
    expect(await readCappedBody(new Response(null), 1024)).toBe('');
  });
});
