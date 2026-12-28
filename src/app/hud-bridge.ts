import type { HudBridge, HudEvent, HudHandle, HudModule, HudSnapshot } from "../contracts/hud-bridge";
import type { SettingsStore } from "./settings-store";
import { motionScale, projectSceneSettings, type SceneProjection } from "./settings-store";
import type { TierId } from "../game/budget/budgets";

export interface ShellClock {
  /** Monotonic game clock in ms; frozen while paused, fake in fixture mode. */
  now(): number;
  advance(deltaMs: number): void;
  pause(): void;
  resume(): void;
  setPaused(paused: boolean): void;
  isPaused(): boolean;
  tick(deltaMs: number, extraPaused?: boolean): number;
}

/**
 * Pausable monotonic clock behind `HudBridge.now()`. Coach marks, sheets, `scene.paused`
 * and a hidden document stop it (plan §5.2 obligation 3); `advance()` keeps monotonic
 * order in fixture/test mode.
 */
export function createShellClock(initialMs = 0, paused = false): ShellClock {
  let value = initialMs;
  let pausedState = paused;
  return {
    now: () => value,
    advance: (deltaMs) => {
      if (deltaMs > 0) value += deltaMs;
    },
    pause: () => { pausedState = true; },
    resume: () => { pausedState = false; },
    setPaused: (paused) => { pausedState = paused; },
    isPaused: () => pausedState,
    tick: (deltaMs, extraPaused = false) => {
      if (pausedState || extraPaused || deltaMs <= 0) return 0;
      value += deltaMs;
      return deltaMs;
    },
  };
}

export interface ShellBridgeDeps {
  readonly getSnapshot: () => HudSnapshot;
  readonly subscribe: (listener: (snapshot: HudSnapshot) => void) => () => void;
  readonly onEvent: (listener: (event: HudEvent) => void) => () => void;
  readonly commands: HudBridge["commands"];
  readonly clock: ShellClock;
}

/** Wraps the shell controller + clock in the HudBridge contract (§5.1). */
export function createShellBridge(deps: ShellBridgeDeps): HudBridge {
  return {
    getSnapshot: deps.getSnapshot,
    subscribe: deps.subscribe,
    onEvent: deps.onEvent,
    commands: deps.commands,
    now: () => deps.clock.now(),
  };
}

export interface FrameCoalescer {
  readonly request: (snapshot: HudSnapshot) => void;
  readonly flush: () => void;
  readonly dispose: () => void;
  readonly isPending: () => boolean;
}

/**
 * Delivers at most one snapshot per frame to the HUD listener: the latest snapshot wins
 * and stale revisions (revision < last delivered) are dropped by the listener.
 */
export function createFrameCoalescer(
  listener: (snapshot: HudSnapshot) => void,
  schedule: (flush: () => void) => () => void,
): FrameCoalescer {
  let queued: HudSnapshot | null = null;
  let cancel: (() => void) | null = null;
  let lastRevision = -1;
  const deliver = () => {
    const next = queued;
    queued = null;
    if (next && next.revision >= lastRevision) {
      lastRevision = next.revision;
      listener(next);
    }
  };
  const flush = () => {
    cancel = null;
    deliver();
  };
  return {
    request: (snapshot) => {
      if (!queued || snapshot.revision >= queued.revision) queued = snapshot;
      if (!cancel) cancel = schedule(flush);
    },
    flush: () => {
      if (cancel) {
        cancel();
        cancel = null;
      }
      deliver();
    },
    dispose: () => {
      if (cancel) cancel();
      cancel = null;
      queued = null;
    },
    isPending: () => queued !== null,
  };
}

/**
 * Projection the scene reads from the shared settings store every frame (obligation 5:
 * reduced motion, flash, colour-blind, contrast, quality and audio stay consistent).
 */
export function sceneProjectionFor(settings: SettingsStore, tierId: TierId, osPrefersReducedMotion: boolean): SceneProjection {
  return projectSceneSettings(settings.get(), tierId, osPrefersReducedMotion);
}

/** Whether the scene stage should advance this frame (1 = animate, 0 = reduced motion). */
export function sceneMotionScale(projection: SceneProjection): number {
  return motionScale(projection);
}

const HUD_PLACEHOLDER_MESSAGE = "HUD module not built yet";
const HUD_PLACEHOLDER_CODE = "HUD_NOT_BUILT";

function isHudPlaceholderMiss(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.startsWith(HUD_PLACEHOLDER_MESSAGE) || (error as Error & { code?: string }).code === HUD_PLACEHOLDER_CODE;
}

function reportHudMountFailure(phase: "load" | "mount", error: unknown): void {
  console.error(`[towerrpg] HUD ${phase} failed; continuing with an empty #hud-root`, error);
}

/**
 * Calls mountHud(root, bridge) once. The HUD placeholder's "not built yet" miss stays
 * silent until HUD 2.0 lands; any real load or mount failure is logged, not swallowed.
 * The literal import is left visible to Vite so dev resolves it and the build bundles it.
 */
export async function mountHudIfPresent(
  root: HTMLElement,
  bridge: HudBridge,
  loadHost: () => Promise<HudModule> = () => import("./hud-host"),
): Promise<HudHandle | null> {
  let mod: HudModule;
  try {
    mod = await loadHost();
  } catch (error) {
    reportHudMountFailure("load", error);
    return null;
  }
  try {
    return mod.mountHud(root, bridge);
  } catch (error) {
    if (!isHudPlaceholderMiss(error)) reportHudMountFailure("mount", error);
    return null;
  }
}
