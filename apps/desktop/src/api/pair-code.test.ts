import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./client";
import { displayPairCode, normalizePairCode, pairWithCode, readConnectSecret } from "./pair-code";

const TOKEN = `mdt_0a1b2c3d_${"0123456789abcdef".repeat(4)}`;
const CODE = "7K3MQ8ZXP2RT9VWYHN4BC6DFG";

afterEach(() => { vi.unstubAllGlobals(); });

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("a pairing code or a device token", () => {
  it("takes a device token as it is, with its device id", () => {
    expect(readConnectSecret(`  ${TOKEN}\n`)).toEqual({ kind: "token", token: TOKEN, deviceId: "0a1b2c3d" });
  });

  it("says when a token is cut short", () => {
    expect(() => readConnectSecret("mdt_0a1b2c3d_abc")).toThrow(/isn't complete/);
  });

  it("takes a pairing code in any grouping and case, as the runtime reads it", () => {
    expect(readConnectSecret(displayPairCode(CODE).toLowerCase())).toEqual({ kind: "code", code: CODE });
    expect(readConnectSecret("7k3mq 8zxp2 rt9vw yhn4b c6dfg")).toEqual({ kind: "code", code: CODE });
    expect(normalizePairCode("o-i-l")).toBe("011");
  });

  it("says how long a code should be when part is missing", () => {
    expect(() => readConnectSecret("7K3MQ-8ZXP2")).toThrow(/10 characters; a whole one has 25/);
  });

  it("refuses anything else", () => {
    expect(() => readConnectSecret("hunter2!")).toThrow(/pairing code .* or a device token/);
    expect(() => readConnectSecret("")).toThrow(/pairing code/);
  });
});

describe("POST /api/auth/pair", () => {
  it("trades a code for a device token (a computer's Mercury or Mercury Cloud)", async () => {
    const fetchMock = respond(200, { token: TOKEN, device: { id: "0a1b2c3d", name: "Mercury Desktop on Mac", platform: "desktop" } });
    expect(await pairWithCode("https://api.mercuryagent.sh/", displayPairCode(CODE), "Mercury Desktop on Mac")).toEqual({ token: TOKEN, deviceId: "0a1b2c3d" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.mercuryagent.sh/api/auth/pair");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ code: CODE, deviceName: "Mercury Desktop on Mac", platform: "desktop" });
  });

  it("takes the device id from the token when the answer has none", async () => {
    respond(200, { token: TOKEN });
    expect((await pairWithCode("https://x", CODE, "d")).deviceId).toBe("0a1b2c3d");
  });

  it("passes on Mercury Cloud's 'allow this device first' so the same code can be used again", async () => {
    respond(403, { error: "Allow this device first: open Mercury Cloud, or the email we just sent you, and choose Allow. Then connect again with the same code.", waitingForOwner: true });
    await expect(pairWithCode("https://x", CODE, "d")).rejects.toThrow(/Allow this device first/);
  });

  it("explains a wrong or used code, an old runtime and remote access off", async () => {
    respond(401, {});
    await expect(pairWithCode("https://x", CODE, "d")).rejects.toThrow(/isn't valid or has run out/);
    respond(404, {});
    await expect(pairWithCode("https://x", CODE, "d")).rejects.toThrow(/too old to pair with a code/);
    respond(403, { remoteOff: true });
    await expect(pairWithCode("https://x", CODE, "d")).rejects.toThrow(/Remote access is turned off/);
  });

  it("keeps Retry-After when there were too many tries", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Too many wrong pairing codes; try again later" }), { status: 429, headers: { "Retry-After": "300" } })));
    const err = await pairWithCode("https://x", CODE, "d").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).retryAfterSeconds).toBe(300);
  });
});
