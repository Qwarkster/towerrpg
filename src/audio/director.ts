import type { HudEvent, HudSettings, HudSnapshot } from "../contracts/hud-bridge";
import {
  ambiencePolicy,
  effectiveReducedMotion,
  guardianIdOf,
  mixerGains,
  planSfxCue,
  resolveSfxCue,
  type SfxCueId,
  type SfxCuePlan,
} from "./cues";
import {
  createDefaultAudioContext,
  playProceduralSfx,
  startProceduralAmbience,
  type AmbienceHandle,
  type AudioContextLike,
  type GainNodeLike,
} from "./synth";

export interface AudioGestureTarget {
  addEventListener(type: string, listener: () => void, options?: { passive?: boolean }): void;
  removeEventListener(type: string, listener: () => void, options?: { passive?: boolean }): void;
}

export interface AudioDocumentTarget {
  readonly hidden: boolean;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface AudioDirectorOptions {
  readonly getSettings: () => HudSettings;
  readonly osPrefersReducedMotion?: boolean;
  readonly createContext?: () => AudioContextLike | null;
  readonly gestureTarget?: AudioGestureTarget | null;
  readonly documentTarget?: AudioDocumentTarget | null;
  /** Wall-clock source for cue throttling (not the pausable game clock). */
  readonly now?: () => number;
  /** Called after a cue passes the throttle/unlock/mixer gates and is scheduled. */
  readonly onCue?: (cue: SfxCueId) => void;
  readonly onError?: (message: string, error: unknown) => void;
}

export interface AudioDirector {
  readonly unlock: () => void;
  readonly isUnlocked: () => boolean;
  readonly isEnabled: () => boolean;
  readonly handleEvent: (event: HudEvent) => void;
  readonly handleSnapshot: (snapshot: HudSnapshot) => void;
  readonly applySettings: (settings?: HudSettings) => void;
  readonly dispose: () => void;
}

const GESTURE_EVENTS = ["pointerdown", "keydown", "touchstart"] as const;

function defaultNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

/**
 * Shell-owned Phase 2 audio cue director.
 *
 * - AudioContext is created and resumed lazily on the first user gesture (browser policy);
 *   cues emitted before that are skipped. No gesture target means no implicit unlock.
 * - The persisted `HudSettings.audio` mixer (master/music/sfx) is applied to gain-node
 *   routing live; 0 is mute and skips scheduling.
 * - Reduced motion (OS preference OR in-app setting) skips the continuous ambience bed and
 *   attenuates the floor whoosh (see `cues.ts`).
 * - Every browser/WebAudio failure degrades to silence; nothing throws into the shell.
 */
export function createAudioDirector(options: AudioDirectorOptions): AudioDirector {
  const now = options.now ?? defaultNow;
  const report = options.onError ?? ((message: string, error: unknown) => console.warn(`[towerrpg] ${message}`, error));
  const gestureTarget =
    options.gestureTarget !== undefined
      ? options.gestureTarget
      : typeof window !== "undefined"
        ? (window as unknown as AudioGestureTarget)
        : null;
  const documentTarget =
    options.documentTarget !== undefined
      ? options.documentTarget
      : typeof document !== "undefined"
        ? (document as unknown as AudioDocumentTarget)
        : null;
  const osReducedMotion = () => options.osPrefersReducedMotion === true;

  let context: AudioContextLike | null = null;
  let contextAttempted = false;
  let masterGain: GainNodeLike | null = null;
  let sfxGain: GainNodeLike | null = null;
  let musicGain: GainNodeLike | null = null;
  let ambience: AmbienceHandle | null = null;
  let unlocked = false;
  let disposed = false;
  let gestureListenersBound = false;
  let documentListenerBound = false;
  let lastGuardianId: string | null = null;
  const lastPlayedAt = new Map<SfxCueId, number>();

  const onGesture = () => unlock();

  const bindGestureListeners = () => {
    if (gestureListenersBound || !gestureTarget) return;
    gestureListenersBound = true;
    for (const type of GESTURE_EVENTS) gestureTarget.addEventListener(type, onGesture, { passive: true });
  };

  const unbindGestureListeners = () => {
    if (!gestureListenersBound || !gestureTarget) return;
    gestureListenersBound = false;
    for (const type of GESTURE_EVENTS) gestureTarget.removeEventListener(type, onGesture, { passive: true });
  };

  const onVisibilityChange = () => applySettings();

  const bindDocumentListener = () => {
    if (documentListenerBound || !documentTarget) return;
    documentListenerBound = true;
    documentTarget.addEventListener("visibilitychange", onVisibilityChange);
  };

  const unbindDocumentListener = () => {
    if (!documentListenerBound || !documentTarget) return;
    documentListenerBound = false;
    documentTarget.removeEventListener("visibilitychange", onVisibilityChange);
  };

  const stopAmbience = () => {
    const current = ambience;
    ambience = null;
    if (!current) return;
    try {
      current.stop();
    } catch (error) {
      report("Audio ambience stop failed", error);
    }
  };

  const ensureContext = (): AudioContextLike | null => {
    if (context) return context;
    if (contextAttempted) return null;
    contextAttempted = true;
    try {
      const factory = options.createContext ?? createDefaultAudioContext;
      const created = factory();
      if (!created) return null;
      const master = created.createGain();
      const sfx = created.createGain();
      const music = created.createGain();
      sfx.connect(master);
      music.connect(master);
      master.connect(created.destination);
      context = created;
      masterGain = master;
      sfxGain = sfx;
      musicGain = music;
      applyMixer(options.getSettings());
      return context;
    } catch (error) {
      report("AudioContext unavailable; continuing silently", error);
      context = null;
      masterGain = null;
      sfxGain = null;
      musicGain = null;
      return null;
    }
  };

  const applyMixer = (settings: HudSettings) => {
    if (!masterGain || !sfxGain || !musicGain) return;
    const gains = mixerGains(settings.audio);
    masterGain.gain.value = gains.master;
    sfxGain.gain.value = gains.sfx;
    musicGain.gain.value = gains.music;
  };

  const syncAmbience = (settings: HudSettings) => {
    const hidden = documentTarget?.hidden === true;
    const policy = ambiencePolicy(settings, osReducedMotion(), hidden);
    if (!unlocked || !context || !musicGain || !policy.enabled) {
      stopAmbience();
      return;
    }
    if (ambience) return;
    try {
      ambience = startProceduralAmbience(context, musicGain);
    } catch (error) {
      report("Audio ambience start failed; continuing silently", error);
      ambience = null;
    }
  };

  const applySettings = (settings?: HudSettings) => {
    if (disposed) return;
    const next = settings ?? options.getSettings();
    try {
      applyMixer(next);
      syncAmbience(next);
    } catch (error) {
      report("Audio settings update failed; continuing silently", error);
    }
  };

  const schedulePlan = (plan: SfxCuePlan, settings: HudSettings) => {
    if (disposed || !unlocked || !context || !sfxGain) return;
    const gains = mixerGains(settings.audio);
    if (gains.master * gains.sfx <= 0) return;
    const timestamp = now();
    const last = lastPlayedAt.get(plan.cue);
    if (last !== undefined && timestamp - last < plan.minIntervalMs) return;
    lastPlayedAt.set(plan.cue, timestamp);
    try {
      applyMixer(settings);
      playProceduralSfx(context, plan.cue, sfxGain, { pitch: plan.pitch, gain: plan.gain });
      options.onCue?.(plan.cue);
    } catch (error) {
      report("Audio cue failed; continuing silently", error);
    }
  };

  const unlock = () => {
    if (disposed) return;
    unlocked = true;
    unbindGestureListeners();
    const ctx = ensureContext();
    if (!ctx) return;
    try {
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        const resumed = ctx.resume();
        if (resumed && typeof (resumed as Promise<void>).catch === "function") {
          void (resumed as Promise<void>).catch((error: unknown) => report("AudioContext resume failed", error));
        }
      }
    } catch (error) {
      report("AudioContext resume failed; continuing silently", error);
    }
    applySettings();
  };

  const handleEvent = (event: HudEvent) => {
    if (disposed) return;
    const settings = options.getSettings();
    const reducedMotion = effectiveReducedMotion(settings, osReducedMotion());
    const plan = resolveSfxCue(event, reducedMotion);
    if (!plan) return;
    schedulePlan(plan, settings);
  };

  const handleSnapshot = (snapshot: HudSnapshot) => {
    if (disposed) return;
    const guardianId = guardianIdOf(snapshot.combat?.enemy);
    if (!guardianId || guardianId === lastGuardianId) return;
    lastGuardianId = guardianId;
    const settings = options.getSettings();
    const reducedMotion = effectiveReducedMotion(settings, osReducedMotion());
    schedulePlan(planSfxCue("boss-stinger", 1, 1, reducedMotion), settings);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unlocked = false;
    unbindGestureListeners();
    unbindDocumentListener();
    stopAmbience();
    lastPlayedAt.clear();
    lastGuardianId = null;
    try {
      if (context && typeof context.close === "function") {
        const closing = context.close();
        if (closing && typeof (closing as Promise<void>).catch === "function") {
          void (closing as Promise<void>).catch(() => {});
        }
      }
    } catch (error) {
      report("AudioContext close failed", error);
    }
    context = null;
    masterGain = null;
    sfxGain = null;
    musicGain = null;
  };

  bindGestureListeners();
  bindDocumentListener();

  return {
    unlock,
    isUnlocked: () => unlocked,
    isEnabled: () => !disposed && context !== null,
    handleEvent,
    handleSnapshot,
    applySettings,
    dispose,
  };
}

export interface AudioShellBinding {
  readonly events: (listener: (event: HudEvent) => void) => () => void;
  readonly subscribe: (listener: (snapshot: HudSnapshot) => void) => () => void;
}

export interface AudioSettingsBinding {
  readonly get: () => HudSettings;
  readonly subscribe: (listener: (settings: HudSettings) => void) => () => void;
}

/**
 * Connects a director to the shell's event/snapshot stream and shared settings store, the
 * same seam `src/main.ts` uses for the HUD and stage. Returns the disposer.
 */
export function connectAudioToShell(
  audio: AudioDirector,
  shell: AudioShellBinding,
  settings: AudioSettingsBinding,
): () => void {
  const offSettings = settings.subscribe((next) => audio.applySettings(next));
  const offEvents = shell.events((event) => audio.handleEvent(event));
  const offSnapshots = shell.subscribe((snapshot) => audio.handleSnapshot(snapshot));
  audio.applySettings(settings.get());
  return () => {
    offSettings();
    offEvents();
    offSnapshots();
    audio.dispose();
  };
}
