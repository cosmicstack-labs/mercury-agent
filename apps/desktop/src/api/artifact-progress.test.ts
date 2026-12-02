import { afterEach, describe, expect, it, vi } from "vitest";

describe("artifact downloads report progress", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("counts the bytes in against the size the server gave, and retries a failure", async () => {
    const chunks = [new Uint8Array(40), new Uint8Array(60)];
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response(null, { status: 500 });
      const body = new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(x); c.close(); } });
      return new Response(body, { status: 200, headers: { "content-length": "100", "content-type": "video/mp4" } });
    }));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    const api = await import("./artifacts");
    expect(await api.artifactBlobUrl("v1")).toBeNull();
    const seen: Array<number | null> = [];
    const off = api.onArtifactProgress("v1", (p) => seen.push(p));
    expect(await api.artifactBlobUrl("v1")).toBe("blob:x");
    off();
    expect(seen).toEqual([0, 0.4, 1]);
    expect(api.artifactProgress("v1")).toBe(1);
  });
});
