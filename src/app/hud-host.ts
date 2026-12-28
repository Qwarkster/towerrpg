import type { HudBridge, HudHandle } from "../contracts/hud-bridge";

/**
 * Host seam for the Phase 2.0 HUD module (`src/hud/`, owned by frontend). Until that
 * module lands, `mountHudIfPresent` catches the miss and the app shell boots with an
 * empty `#hud-root`. Frontend replaces the body with `export { mountHud } from "../hud/index"`.
 */
export function mountHud(root: HTMLElement, bridge: HudBridge): HudHandle {
  const marker = root.id || "hud-root";
  const error = new Error(`HUD module not built yet (src/hud/index); root=${marker}; revision=${bridge.getSnapshot().revision}`) as Error & { code?: string };
  error.code = "HUD_NOT_BUILT";
  throw error;
}
