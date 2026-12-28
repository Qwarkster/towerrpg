import type {
  ColorblindMode,
  FlashIntensity,
  HudEvent,
  HudCommands,
  HudSettings,
  HudSnapshot,
  QualityTier,
  SkillId,
  SkillKey,
  SkillStateView,
  TextScale,
} from "../contracts/hud-bridge";
import type { TierId } from "../game/budget/budgets";

const STORAGE_KEY = "towerrpg.settings.v1";
const TEXT_SCALES: readonly TextScale[] = [100, 115, 125, 145];
const COLORBLIND_MODES: readonly ColorblindMode[] = ["off", "deuteranopia", "protanopia", "tritanopia"];
const FLASH_INTENSITIES: readonly FlashIntensity[] = ["off", "low", "full"];

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Settings model from hud-bridge.ts (§4.5), shared by the scene and the HUD. */
export function defaultSettings(): HudSettings {
  return {
    textScale: 100,
    highContrast: false,
    reduceMotion: false,
    haptics: true,
    colorblind: "off",
    enemyHpPatterns: false,
    flashIntensity: "low",
    oneThumb: true,
    autoBattleDefault: true,
    audio: { master: 0.7, music: 0.7, sfx: 0.7 },
  };
}

/** OS accessibility preferences are the defaults; in-app values override (D-10). */
export function osDefaultSettings(prefersReducedMotion = false, hasVibration = false): HudSettings {
  return { ...defaultSettings(), reduceMotion: prefersReducedMotion, haptics: hasVibration };
}

function clamp01(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
}

/** Keeps only known keys/values of HudSettings so a corrupt or stale save cannot poison the shell. */
export function sanitizeSettings(input: unknown, base: HudSettings): HudSettings {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: HudSettings = { ...base, audio: { ...base.audio } };
  if (TEXT_SCALES.includes(raw.textScale as TextScale)) out.textScale = raw.textScale as TextScale;
  if (typeof raw.highContrast === "boolean") out.highContrast = raw.highContrast;
  if (typeof raw.reduceMotion === "boolean") out.reduceMotion = raw.reduceMotion;
  if (typeof raw.haptics === "boolean") out.haptics = raw.haptics;
  if (COLORBLIND_MODES.includes(raw.colorblind as ColorblindMode)) out.colorblind = raw.colorblind as ColorblindMode;
  if (typeof raw.enemyHpPatterns === "boolean") out.enemyHpPatterns = raw.enemyHpPatterns;
  if (FLASH_INTENSITIES.includes(raw.flashIntensity as FlashIntensity)) out.flashIntensity = raw.flashIntensity as FlashIntensity;
  if (typeof raw.oneThumb === "boolean") out.oneThumb = raw.oneThumb;
  if (typeof raw.autoBattleDefault === "boolean") out.autoBattleDefault = raw.autoBattleDefault;
  const audio = (raw.audio && typeof raw.audio === "object" ? raw.audio : {}) as Record<string, unknown>;
  out.audio = {
    master: clamp01(audio.master, out.audio.master),
    music: clamp01(audio.music, out.audio.music),
    sfx: clamp01(audio.sfx, out.audio.sfx),
  };
  return out;
}

export function settingsEqual(a: HudSettings, b: HudSettings): boolean {
  return (
    a.textScale === b.textScale &&
    a.highContrast === b.highContrast &&
    a.reduceMotion === b.reduceMotion &&
    a.haptics === b.haptics &&
    a.colorblind === b.colorblind &&
    a.enemyHpPatterns === b.enemyHpPatterns &&
    a.flashIntensity === b.flashIntensity &&
    a.oneThumb === b.oneThumb &&
    a.autoBattleDefault === b.autoBattleDefault &&
    a.audio.master === b.audio.master &&
    a.audio.music === b.audio.music &&
    a.audio.sfx === b.audio.sfx
  );
}

export interface SettingsStore {
  get(): HudSettings;
  set(next: HudSettings): void;
  update<K extends keyof HudSettings>(key: K, value: HudSettings[K]): void;
  reset(): HudSettings;
  /** Undoes the last reset within the 5 s undo window (D-11); returns the restored settings or null. */
  undoReset(): HudSettings | null;
  subscribe(listener: (settings: HudSettings) => void): () => void;
  dispose(): void;
}

export function createSettingsStore(options: {
  /** Starting settings (persisted override); OS defaults when omitted. */
  readonly initial?: HudSettings;
  /** OS defaults restored by reset() (D-11); kept separate from `initial` (persisted settings). */
  readonly defaults?: HudSettings;
  readonly storage?: SettingsStorage | null;
  /** Wall-clock source (ms) for the 5 s undo window; not the pausable game clock (B5). */
  readonly now?: () => number;
} = {}): SettingsStore {
  const defaults = options.defaults ?? defaultSettings();
  const base = options.initial ?? defaults;
  const storage = options.storage ?? null;
  const now = options.now ?? (() => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now()));
  let current = base;
  let lastReset: { readonly previous: HudSettings; readonly at: number } | null = null;
  const listeners = new Set<(settings: HudSettings) => void>();

  const emit = () => {
    for (const listener of listeners) listener(current);
  };
  const commit = (next: HudSettings) => {
    current = next;
    storage?.setItem(STORAGE_KEY, JSON.stringify(next));
    emit();
  };

  return {
    get: () => current,
    set: (next) => {
      if (settingsEqual(current, next)) return;
      lastReset = null;
      commit(next);
    },
    update: (key, value) => {
      const next = { ...current, [key]: value } as HudSettings;
      if (settingsEqual(current, next)) return;
      lastReset = null;
      commit(next);
    },
    reset: () => {
      if (settingsEqual(current, defaults)) return defaults;
      lastReset = { previous: current, at: now() };
      commit(defaults);
      return defaults;
    },
    undoReset: () => {
      if (!lastReset || now() - lastReset.at > 5000) return null;
      const previous = lastReset.previous;
      lastReset = null;
      commit(previous);
      return previous;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: () => listeners.clear(),
  };
}

/** Loads persisted settings over OS defaults; any storage/JSON failure falls back silently. */
export function loadSettings(base: HudSettings, storage: SettingsStorage | null): HudSettings {
  if (!storage) return base;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? sanitizeSettings(JSON.parse(raw), base) : base;
  } catch {
    return base;
  }
}

// ---------------------------------------------------------------------------
// Scene-side projection of HudSettings (obligation 5: scene reads the shared store).
// Pure functions so they are unit-testable without WebGL or a DOM.
// ---------------------------------------------------------------------------

export interface SceneProjection {
  readonly qualityTier: QualityTier;
  readonly reduceMotion: boolean;
  readonly flashIntensity: FlashIntensity;
  readonly colorblind: ColorblindMode;
  readonly highContrast: boolean;
  readonly enemyHpPatterns: boolean;
  readonly oneThumb: boolean;
  readonly audio: HudSettings["audio"];
}

export function qualityTierFor(tierId: TierId): QualityTier {
  return tierId === "high" || tierId === "low" ? tierId : "mid";
}

/** Scene motion rule: the OS preference applies until the user overrides it in-app (D-10). */
export function effectiveReduceMotion(settings: HudSettings, osPrefersReducedMotion: boolean): boolean {
  return settings.reduceMotion || osPrefersReducedMotion;
}

export function projectSceneSettings(settings: HudSettings, tierId: TierId, osPrefersReducedMotion: boolean): SceneProjection {
  return {
    qualityTier: qualityTierFor(tierId),
    reduceMotion: effectiveReduceMotion(settings, osPrefersReducedMotion),
    flashIntensity: settings.flashIntensity,
    colorblind: settings.colorblind,
    highContrast: settings.highContrast,
    enemyHpPatterns: settings.enemyHpPatterns,
    oneThumb: settings.oneThumb,
    audio: settings.audio,
  };
}

/** 1 while animation may advance, 0 in reduced motion (frame loop still renders paused frames). */
export function motionScale(projection: Pick<SceneProjection, "reduceMotion">): number {
  return projection.reduceMotion ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Shell baseline gameplay model (Phase 2.1 placeholder; real combat replaces the
// producer behind the same HudSnapshot/event surface). Kept pure for node:test.
// ---------------------------------------------------------------------------

export interface ShellSkillSeed {
  readonly id: SkillId;
  readonly key: SkillKey;
  readonly name: string;
  readonly icon: string;
}

export const SHELL_SKILLS: readonly ShellSkillSeed[] = [
  { id: "cleave", key: "1", name: "Cleave", icon: "sword" },
  { id: "ward", key: "2", name: "Ward", icon: "shield" },
  { id: "lance", key: "3", name: "Lance", icon: "bolt" },
  { id: "inferno", key: "ULT", name: "Inferno", icon: "flame" },
];

/** First-run starting state the shell can honestly report before combat exists. */
export function createShellSnapshot(settings: HudSettings, scene: HudSnapshot["scene"], vibration: boolean): HudSnapshot {
  const skills: SkillStateView[] = SHELL_SKILLS.map((skill) => ({ ...skill, state: "ready" as const }));
  return {
    revision: 0,
    mode: "combat",
    combat: {
      intensity: "idle",
      floor: { current: 1, total: 30, tier: "Ember Vault", direction: "ascent", wave: 1, wavesTotal: 5, progress: 0, nextFloor: 2 },
      resources: { gold: 0, goldPerMin: 0, emberShards: 0, gems: 0 },
      player: { name: "Kael", archetype: "Ember Warden", level: 1, hp: 2400, hpMax: 2400, shield: 0 },
      enemy: null,
      autoBattle: settings.autoBattleDefault,
      skills,
      strike: { state: "ready", timing: null },
      telegraph: null,
      prompt: null,
      combo: null,
      floaters: [],
    },
    sessionReturn: null,
    onboarding: null,
    settings,
    capabilities: { vibration },
    scene,
  };
}

export interface CommandLogEntry {
  readonly command: string;
  readonly detail?: unknown;
  readonly atMs: number;
}

export interface ShellController {
  readonly snapshot: () => HudSnapshot;
  readonly subscribe: (listener: (snapshot: HudSnapshot) => void) => () => void;
  readonly events: (listener: (event: HudEvent) => void) => () => void;
  readonly emit: (event: HudEvent) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly setContext: (context: HudSnapshot["scene"]["context"]) => void;
  readonly setQuality: (quality: QualityTier) => void;
  readonly commands: HudCommands;
  readonly log: readonly CommandLogEntry[];
  readonly dispose: () => void;
}

export interface ShellControllerOptions {
  readonly settings: SettingsStore;
  readonly initialScene: HudSnapshot["scene"];
  readonly vibration?: boolean;
  readonly now?: () => number;
  readonly schedule?: (flush: () => void) => () => void;
  /** Deterministic fixture mode seeds the controller with the fixture snapshot (D6). */
  readonly initialSnapshot?: HudSnapshot;
}

/** Minimal bridge state holder: revision guard, frame coalescing, command log, pause flags. */
export function createShellController(options: ShellControllerOptions): ShellController {
  const now = options.now ?? (() => 0);
  // Frame coalescing: the shell delivers at most one snapshot per animation frame (UI-05).
  const schedule = options.schedule ?? ((flush: () => void) => {
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(flush, 16);
    return () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
  });
  let current = options.initialSnapshot
    ? { ...options.initialSnapshot, settings: options.settings.get() }
    : createShellSnapshot(options.settings.get(), options.initialScene, options.vibration ?? false);
  let cancelFlush: (() => void) | null = null;
  const subscribers = new Set<(snapshot: HudSnapshot) => void>();
  const eventListeners = new Set<(event: HudEvent) => void>();
  const log: CommandLogEntry[] = [];

  const flushNow = () => {
    if (cancelFlush) {
      cancelFlush();
      cancelFlush = null;
    }
    const snapshot = current;
    for (const listener of subscribers) listener(snapshot);
  };
  const scheduleFlush = () => {
    if (cancelFlush) return;
    cancelFlush = schedule(flushNow);
  };
  const bump = (patch: Partial<HudSnapshot>) => {
    current = { ...current, ...patch, revision: current.revision + 1, settings: options.settings.get() };
    scheduleFlush();
  };
  const record = (command: string, detail?: unknown) => {
    log.push(detail === undefined ? { command, atMs: now() } : { command, detail, atMs: now() });
  };

  const unsubscribeSettings = options.settings.subscribe((settings) => {
    bump({ settings });
  });

  const commands: HudCommands = {
    skillTap: (skillId) => record("skillTap", skillId),
    skillHoldStart: (skillId) => record("skillHoldStart", skillId),
    skillHoldEnd: (skillId) => record("skillHoldEnd", skillId),
    skillCancel: (skillId) => record("skillCancel", skillId),
    strikeTap: () => record("strikeTap"),
    strikeHoldStart: () => record("strikeHoldStart"),
    strikeHoldEnd: () => record("strikeHoldEnd"),
    setAutoBattle: (on) => {
      record("setAutoBattle", on);
      const combat = current.combat;
      if (combat) bump({ combat: { ...combat, autoBattle: on } });
    },
    ascendFloor: () => record("ascendFloor"),
    descendFloor: () => record("descendFloor"),
    openSettings: () => {
      record("openSettings");
      bump({ mode: "settings", scene: { ...current.scene, paused: true } });
    },
    closeSheet: (sheet) => {
      record("closeSheet", sheet);
      if (current.mode === "settings" || current.mode === "session-return" || current.mode === "onboarding") {
        bump({ mode: "combat", scene: { ...current.scene, paused: false } });
      }
    },
    claimIdle: (request) => record("claimIdle", request),
    useBoost: (request) => record("useBoost", request),
    updateSetting: (key, value) => {
      record("updateSetting", { key, value });
      options.settings.update(key, value);
    },
    resetSettings: () => {
      record("resetSettings");
      options.settings.reset();
    },
    undoResetSettings: () => {
      record("undoResetSettings");
      options.settings.undoReset();
    },
    coachNext: () => record("coachNext"),
    coachBack: () => record("coachBack"),
    coachSkip: () => record("coachSkip"),
    replayOnboarding: () => record("replayOnboarding"),
  };

  return {
    snapshot: () => current,
    subscribe: (listener) => {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    events: (listener) => {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    emit: (event) => {
      for (const listener of eventListeners) listener(event);
    },
    setPaused: (paused) => bump({ scene: { ...current.scene, paused } }),
    setContext: (context) => bump({ scene: { ...current.scene, context } }),
    setQuality: (quality) => bump({ scene: { ...current.scene, quality } }),
    commands,
    log,
    dispose: () => {
      unsubscribeSettings();
      subscribers.clear();
      eventListeners.clear();
      if (cancelFlush) {
        cancelFlush();
        cancelFlush = null;
      }
    },
  };
}
