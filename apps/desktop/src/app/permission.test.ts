import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Auto / Ask Me / Allow All is one setting with two toggles on screen (the
 * composer's picker and the status bar). Changing either, or changing it in
 * a terminal, must show the same mode everywhere.
 */

type Patch = { bypassPermissions?: boolean; permissionMode?: "auto" | "ask-me" | "allow-all" };
const updateSettings = vi.fn(async (p: Patch) => ({ bypassPermissions: !!p.bypassPermissions, permissionMode: p.permissionMode ?? null, restrictUser: false, workspace: "" }));
const settings = vi.fn(async (): Promise<{ bypassPermissions: boolean; permissionMode?: "auto" | "ask-me" | "allow-all" | null; restrictUser: boolean; workspace: string }> => ({ bypassPermissions: false, restrictUser: false, workspace: "" }));
vi.mock("~/api/mercury", () => ({ chat: { settings: () => settings(), updateSettings: (p: Patch) => updateSettings(p) } }));

const { useRuntimeState } = await import("./store");
const { setPermissionMode, refreshPermissionMode, modeFrom, nextMode } = await import("./permission");
const { conversations } = await import("./conversation");
const { handleEvent } = await import("./events");

describe("permission mode", () => {
  beforeEach(() => {
    useRuntimeState.setState({ permission: null });
    updateSettings.mockClear();
  });

  it("reads the runtime's mode once, Auto included", async () => {
    await refreshPermissionMode();
    expect(useRuntimeState.getState().permission).toBe("ask-me");
    settings.mockResolvedValueOnce({ bypassPermissions: false, permissionMode: "auto", restrictUser: false, workspace: "" });
    await refreshPermissionMode();
    expect(useRuntimeState.getState().permission).toBe("auto");
  });

  it("a change from one toggle is what every toggle reads, and an older runtime still gets the flag", async () => {
    useRuntimeState.setState({ permission: "ask-me" });
    await setPermissionMode("auto");
    expect(updateSettings).toHaveBeenCalledWith({ permissionMode: "auto", bypassPermissions: false });
    expect(useRuntimeState.getState().permission).toBe("auto");
    await setPermissionMode("allow-all");
    expect(updateSettings).toHaveBeenLastCalledWith({ permissionMode: "allow-all", bypassPermissions: true });
    expect(useRuntimeState.getState().permission).toBe("allow-all");
  });

  it("goes back if the runtime refuses the change", async () => {
    useRuntimeState.setState({ permission: "ask-me" });
    updateSettings.mockRejectedValueOnce(new Error("offline"));
    await setPermissionMode("allow-all");
    expect(useRuntimeState.getState().permission).toBe("ask-me");
  });

  it("follows a change made elsewhere (terminal /permissions, another device) through the status event", () => {
    useRuntimeState.setState({ permission: "ask-me" });
    handleEvent(conversations.chat, "status", JSON.stringify({ permission: "allow-all", provider: "Anthropic" }));
    expect(useRuntimeState.getState().permission).toBe("allow-all");
    handleEvent(conversations.chat, "status", JSON.stringify({ permission: "auto" }));
    expect(useRuntimeState.getState().permission).toBe("auto");
    handleEvent(conversations.chat, "status", JSON.stringify({ provider: "OpenAI" }));
    expect(useRuntimeState.getState().permission).toBe("auto");
  });

  it("an older runtime without Auto reads as its flag; the status bar cycles through all three", () => {
    expect(modeFrom({ bypassPermissions: true, permissionMode: "auto" })).toBe("allow-all");
    expect(modeFrom({ bypassPermissions: false })).toBe("ask-me");
    expect(nextMode("auto")).toBe("ask-me");
    expect(nextMode("ask-me")).toBe("allow-all");
    expect(nextMode("allow-all")).toBe("auto");
  });
});
