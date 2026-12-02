import { useEffect } from "react";
import * as api from "~/api/mercury";
import type { ChatSettings } from "~/api/types";
import { useRuntimeState, type PermissionModeName } from "./store";

/**
 * Auto / Ask Me / Allow All (ADR-053), shared by every toggle (the composer's
 * picker, the status bar). Reads the runtime once, switches optimistically,
 * and the runtime's status events keep it in sync with changes made elsewhere.
 */
export function usePermissionMode(): { mode: PermissionModeName | null; setMode: (next: PermissionModeName) => Promise<void> } {
  const mode = useRuntimeState((s) => s.permission);
  useEffect(() => {
    if (useRuntimeState.getState().permission === null) void refreshPermissionMode();
  }, []);
  return { mode, setMode: setPermissionMode };
}

/** The mode a settings answer names (an older runtime only says whether Allow All is on). */
export function modeFrom(s: Pick<ChatSettings, "bypassPermissions" | "permissionMode">): PermissionModeName {
  if (s.bypassPermissions) return "allow-all";
  return s.permissionMode === "auto" ? "auto" : "ask-me";
}

export const MODE_LABEL: Record<PermissionModeName, string> = { auto: "Auto", "ask-me": "Ask Me", "allow-all": "Allow All" };

/** The status bar's click: Auto → Ask Me → Allow All → Auto. */
export function nextMode(mode: PermissionModeName): PermissionModeName {
  return mode === "auto" ? "ask-me" : mode === "ask-me" ? "allow-all" : "auto";
}

export async function refreshPermissionMode(): Promise<void> {
  try {
    useRuntimeState.getState().setPermission(modeFrom(await api.chat.settings()));
  } catch { /* keep what we have */ }
}

export async function setPermissionMode(next: PermissionModeName): Promise<void> {
  const st = useRuntimeState.getState();
  const before = st.permission;
  st.setPermission(next);
  try {
    // Both fields: a runtime from before Auto mode reads only the flag (and has no Auto).
    const s = await api.chat.updateSettings({ permissionMode: next, bypassPermissions: next === "allow-all" });
    useRuntimeState.getState().setPermission(modeFrom(s));
  } catch {
    if (before !== null) useRuntimeState.getState().setPermission(before);
  }
}
