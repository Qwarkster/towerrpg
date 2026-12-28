// TowerRPG — draft HUD <-> app shell/scene bridge contract v0.1
// Phase 1 HUD component plan artifact (P1-F), 2026-12-28.
// Status: ADOPTED by the P1-A app shell as v0.1 (see docs/HUD-BRIDGE-SIGNOFF.md). The
// contract above the seam notes below is unchanged from frontend's draft; it is the seam
// between the DOM overlay HUD (frontend) and the Three.js app shell/scene (implementer).
//
// Ownership rules modelled by this contract:
//   - The scene/app shell owns gameplay state, the clock, persistence and the WebGL canvas.
//   - The HUD owns #hud-root: all DOM markup, CSS, focus, live regions and formatting.
//   - HUD never reads gameplay state from the WebGL canvas; scene never writes DOM.
//   - All updates flow through HudBridge (snapshot + events + commands). No globals.

export type ScreenMode = 'combat' | 'session-return' | 'settings' | 'onboarding';
export type CombatIntensity = 'idle' | 'active';
export type Direction = 'ascent' | 'descent';
export type SkillId = 'cleave' | 'ward' | 'lance' | 'inferno';
export type SkillKey = '1' | '2' | '3' | 'ULT';
export type SkillState = 'ready' | 'active' | 'cooldown' | 'charging' | 'disabled';
export type ColorblindMode = 'off' | 'deuteranopia' | 'protanopia' | 'tritanopia';
export type TextScale = 100 | 115 | 125 | 145;
export type FlashIntensity = 'off' | 'low' | 'full';
export type QualityTier = 'high' | 'mid' | 'low';
export type SceneContextState = 'ok' | 'lost';

/** Settings model for screen 08. Keys are stable; values persist per profile. */
export interface HudSettings {
  /** Default 100; 125 = "Large" (screen 08 comp); 145 = "XL" (large-text variant comp). */
  textScale: TextScale;
  highContrast: boolean;
  /** Effective setting. Defaults from prefers-reduced-motion until the user changes it. */
  reduceMotion: boolean;
  haptics: boolean;
  colorblind: ColorblindMode;
  enemyHpPatterns: boolean;
  flashIntensity: FlashIntensity;
  oneThumb: boolean;
  autoBattleDefault: boolean;
  /** 0..1. Independent master, music and sfx values. */
  audio: { master: number; music: number; sfx: number };
}

export interface FloorState {
  current: number;
  total: number;
  tier: string;
  direction: Direction;
  wave: number;
  wavesTotal: number;
  /** 0..1 progress toward the next floor. HUD renders the percentage and progressbar. */
  progress: number;
  nextFloor: number;
}

export interface ResourceState {
  gold: number;
  /** Rate shown as the sub-line, e.g. "+412/m". */
  goldPerMin: number;
  emberShards: number;
  gems: number;
}

export interface PlayerState {
  name: string;
  archetype: string;
  level: number;
  hp: number;
  hpMax: number;
  /** Shield as an explicit cap segment on the HP bar; never colour-only. */
  shield: number;
}

export interface EnemyStatusTag {
  kind: 'weak' | 'resist' | 'status';
  label: string;
}

export interface EnemyState {
  id: string;
  name: string;
  /** Pre-formatted by app/i18n: "Lv 12" or "GUARDIAN". */
  levelLabel: string;
  hp: number;
  hpMax: number;
  /** Slow loss trail behind the fill; 0..hpMax. Set equal to hp to disable. */
  trailingHp: number;
  statusTags: EnemyStatusTag[];
  /** Shows the non-colour alert glyph (screen 01 colour-blind comp). */
  alert?: boolean;
}

export interface SkillStateView {
  id: SkillId;
  key: SkillKey;
  name: string;
  /** Icon id from the inline SVG sprite owned by the HUD. */
  icon: string;
  state: SkillState;
  cooldownMs?: number;
  cooldownMsMax?: number;
  /** 0..1 for ultimate charge. */
  charge?: number;
}

export interface StrikeTiming {
  /** True while the Perfect Cast release window is open. */
  windowOpen: boolean;
  /** Total closing time of the ring for this cast. */
  windowMs: number;
  /** 0..1 ring closure progress at snapshot time (HUD animates from bridge.now()). */
  ringProgress: number;
}

export interface StrikeStateView {
  state: 'ready' | 'cooldown';
  cooldownMs?: number;
  timing?: StrikeTiming | null;
}

export interface TelegraphState {
  id: string;
  kind: 'block' | 'dodge' | 'interrupt';
  title: string;
  hint: string;
  durationMs: number;
  remainingMs: number;
}

export interface PromptState {
  id: string;
  kind: 'perfect-cast' | 'combo';
  text: string;
}

export interface ComboState {
  count: number;
  dps: number;
}

export interface FloaterSpec {
  id: string;
  kind: 'damage' | 'crit' | 'perfect' | 'heal';
  text: string;
  /** Optional secondary label, e.g. "CRIT!" or "+35%". */
  sub?: string;
  /** Design-grid anchor (0..1080, 0..1920); HUD converts to viewport position. */
  x: number;
  y: number;
}

export interface CombatSnapshot {
  intensity: CombatIntensity;
  floor: FloorState;
  resources: ResourceState;
  player: PlayerState;
  enemy: EnemyState | null;
  autoBattle: boolean;
  skills: SkillStateView[];
  strike: StrikeStateView;
  telegraph?: TelegraphState | null;
  prompt?: PromptState | null;
  combo?: ComboState | null;
  /** Fixture/deterministic debug only; runtime floaters arrive as HudEvent 'floater'. */
  floaters?: FloaterSpec[];
}

export interface SessionReturnEarning {
  id: string;
  label: string;
  amountLabel: string;
  icon: string;
  /** Rarity/currency kind; HUD adds shape + text, never colour alone. */
  kind: 'currency' | 'item' | 'relic';
  createdAt?: number;
}

export interface SessionReturnPayload {
  playerName: string;
  awayMs: number;
  floorHeld: { current: number; tier: string };
  idleCap: { capMs: number; remainingMs: number; ratePerMin: number };
  earnings: SessionReturnEarning[];
  report: {
    wavesCleared: number;
    wavesTotal: number;
    nowAtWave: number;
    floorAttempts: number;
    guardianAtPercent: number;
    autoEquipped: number;
  };
  dailyBonus: {
    ready: boolean;
    goldBonusPercent: number;
    durationMs: number;
    resetsInMs: number;
  };
  boosts: { available: number };
  footerNote: string;
}

export interface OnboardingStep {
  step: number;
  totalSteps: number;
  title: string;
  body: string;
  note: string;
  /** Component test id of the target to highlight, e.g. "hud-skill-lance". */
  targetTestId: string;
  skippable: boolean;
}

export interface OnboardingState {
  active: boolean;
  step: OnboardingStep;
  /** True while the wave timer is paused for reading. */
  paused: boolean;
}

export interface HudSnapshot {
  /** Monotonic revision counter; HUD ignores snapshots with revision < current. */
  revision: number;
  mode: ScreenMode;
  combat?: CombatSnapshot | null;
  sessionReturn?: SessionReturnPayload | null;
  onboarding?: OnboardingState | null;
  settings: HudSettings;
  capabilities: { vibration: boolean };
  scene: { context: SceneContextState; paused: boolean; quality: QualityTier };
}

/** Discrete events that are not representable as level state. */
export type HudEvent =
  | { type: 'enemy:damage'; enemyId: string; hp: number; hpMax: number; trailingHp: number; floater?: FloaterSpec }
  | { type: 'enemy:defeated'; enemyId: string; xp?: number; gold?: number }
  | { type: 'player:damage'; hp: number; hpMax: number; shield: number }
  | { type: 'skill:started'; skillId: SkillId; durationMs?: number }
  | { type: 'skill:cooldown'; skillId: SkillId; remainingMs: number; totalMs: number }
  | { type: 'skill:ready'; skillId: SkillId }
  | { type: 'skill:charge'; skillId: SkillId; charge: number }
  | { type: 'strike:timing-window'; windowMs: number; closeAtMs: number }
  | { type: 'strike:timing-result'; result: 'perfect' | 'good' | 'miss' }
  | { type: 'telegraph:start'; telegraph: TelegraphState }
  | { type: 'telegraph:end'; telegraphId: string; blocked: boolean }
  | { type: 'prompt:show'; prompt: PromptState }
  | { type: 'prompt:hide'; promptId: string }
  | { type: 'floater'; floater: FloaterSpec }
  | { type: 'combo:changed'; combo: ComboState | null }
  | { type: 'wave:clear'; wave: number; wavesTotal: number }
  | { type: 'floor:change'; current: number; total: number; tier: string; direction: Direction; transition: 'portal' | 'stairs' | 'crossfade' }
  | { type: 'session:return'; payload: SessionReturnPayload }
  | { type: 'session:claim-result'; ok: boolean; error?: string }
  | { type: 'session:boost-result'; ok: boolean; error?: string }
  | { type: 'onboarding:start'; state: OnboardingState }
  | { type: 'onboarding:step'; state: OnboardingState }
  | { type: 'onboarding:end'; reason: 'completed' | 'skipped' }
  | { type: 'toast'; id: string; tone: 'info' | 'success' | 'error'; message: string; actionLabel?: string }
  | { type: 'settings:changed'; settings: HudSettings }
  | { type: 'scene:context'; context: SceneContextState }
  | { type: 'scene:paused'; paused: boolean }
  | { type: 'scene:quality'; quality: QualityTier };

/** Every command the HUD can send to the app shell. None mutates gameplay state directly. */
export interface HudCommands {
  skillTap(skillId: SkillId): void;
  skillHoldStart(skillId: SkillId): void;
  skillHoldEnd(skillId: SkillId): void;
  skillCancel(skillId: SkillId): void;
  strikeTap(): void;
  strikeHoldStart(): void;
  strikeHoldEnd(): void;
  setAutoBattle(on: boolean): void;
  ascendFloor(): void;
  descendFloor(): void;
  openSettings(): void;
  closeSheet(sheet: 'settings' | 'session-return' | 'onboarding'): void;
  /** Idempotent claim: reuse the same key for retries of one sheet session. */
  claimIdle(request: { idempotencyKey: string }): void;
  useBoost(request: { idempotencyKey: string }): void;
  updateSetting<K extends keyof HudSettings>(key: K, value: HudSettings[K]): void;
  resetSettings(): void;
  undoResetSettings(): void;
  coachNext(): void;
  coachBack(): void;
  coachSkip(): void;
  replayOnboarding(): void;
}

export interface HudBridge {
  getSnapshot(): HudSnapshot;
  /** Coalesced by the shell to at most one call per animation frame. */
  subscribe(listener: (snapshot: HudSnapshot) => void): () => void;
  onEvent(listener: (event: HudEvent) => void): () => void;
  commands: HudCommands;
  /** Monotonic game clock in ms. Frozen/fake in fixtures and visual tests. */
  now(): number;
}

export interface HudHandle {
  destroy(): void;
  /** Test/dev only: load a deterministic fixture id (excluded from production bundle). */
  loadFixture?(fixtureId: string): Promise<void>;
  /** Test/dev only: advance the fake clock deterministically. */
  advanceClock?(ms: number): void;
}

/**
 * Implemented by the HUD; called once by the app shell after DOMContentLoaded.
 * (Phase 2.0: frontend `src/hud/` exports `mountHud`; the shell imports it
 * dynamically so the app builds and boots before the HUD module exists.)
 */
export interface HudModule {
  mountHud(root: HTMLElement, bridge: HudBridge): HudHandle;
}

// ---------------------------------------------------------------------------
// Scene-side obligations that are not types (checked in Phase 2 integration):
// ---------------------------------------------------------------------------
// 1. Camera framing reserves the top ~25% and bottom ~40% of the portrait frame for HUD
//    (UX flow zone map); corners and bands are dark and low-detail (Package B grade).
// 2. The scene emits every visual state HUD mirrors (HP, cooldowns, charge, telegraph,
//    timing window, floor/wave progress, resources, session return). HUD never reads pixels.
// 3. Pause from coach marks/sheets stops the game clock and reflected timers.
// 4. webglcontextlost/restored surface as scene:context events; state stays server-side.
// 5. Reduced-motion, flash-intensity, colour-blind and quality settings are read from the
//    shared settings store so scene and HUD stay consistent.
// 6. Deterministic fixture mode uses fixed seed + fixed timestep + bridge fake clock.

// ---------------------------------------------------------------------------
// P1-A shell seam notes (implementer, 2026-12-28). The contract above is
// adopted as written; deltas are tracked in docs/HUD-BRIDGE-SIGNOFF.md.
// ---------------------------------------------------------------------------
// - The app shell owns the bridge (`src/app/hud-bridge.ts`) and the shared
//   settings store (`src/app/settings-store.ts`); `mountHud` is implemented in
//   `src/hud/` (frontend).
// - The shell clock is monotonic and pausable: coach marks, settings and
//   session-return sheets, `scene.paused`, an open sheet and a hidden document
//   stop it. `now()` never goes backwards; in fixture mode it is the fake clock.
// - `subscribe()` is coalesced to at most one call per animation frame by the
//   shell; `getSnapshot()` is always current.
// - HUD fixture JSON uses `towerrpg.hud-fixture/v0.1`; visual tests use a
//   deterministic stub plate (`?plate=scene-dark|scene-bright`) instead of the
//   WebGL scene.
