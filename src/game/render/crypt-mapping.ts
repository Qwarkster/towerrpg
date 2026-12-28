import type {
  ColorblindMode,
  CombatSnapshot,
  Direction,
  EnemyState,
  FlashIntensity,
  HudEvent,
  QualityTier,
  SkillId,
  TelegraphState,
} from "../../contracts/hud-bridge";

/**
 * Pure Tier 1 crypt stage mapping (Phase 2 vertical slice 1).
 *
 * Converts the signed-off HUD bridge combat snapshot/events and the shared settings
 * projection into stage cue state + visual descriptors. Kept free of Three.js/DOM so the
 * scene/event mapping is unit-testable under node:test without WebGL.
 *
 * Palette from the Package B crypt concept (agents/generalist/artifacts/towerrpg-visuals-3d):
 * indigo/slate stone, amber torchlight, arcane teal rune inlay, threat crimson, bone.
 */

export type TelegraphKind = TelegraphState["kind"];
export type FloorTransitionKind = "portal" | "stairs" | "crossfade";
export type TelegraphShape = "ring" | "chevrons" | "diamond";
export type SkillEffectShape = "slash" | "shield" | "lance" | "inferno";

export const CRYPT_PALETTE = {
  slateDeep: 0x1b1f3b,
  slateMid: 0x2e3554,
  amber: 0xffb347,
  gold: 0xf5d061,
  teal: 0x2dd4bf,
  cyan: 0x38bdf8,
  crimson: 0xe11d48,
  bone: 0xe8dcc0,
  void: 0x0b0e22,
} as const;

export const CRYPT_TIMINGS = {
  enemyHitMs: 220,
  playerHitMs: 320,
  enemyDefeatMs: 420,
  wavePulseMs: 700,
  telegraphOutcomeMs: 360,
  floorTransitionMs: 900,
} as const;

export interface CryptProjection {
  readonly qualityTier: QualityTier;
  readonly reduceMotion: boolean;
  readonly flashIntensity: FlashIntensity;
  readonly colorblind: ColorblindMode;
}

export const DEFAULT_CRYPT_PROJECTION: CryptProjection = Object.freeze({
  qualityTier: "mid",
  reduceMotion: false,
  flashIntensity: "low",
  colorblind: "off",
});

export const TELEGRAPH_LABELS: Record<TelegraphKind, string> = {
  block: "ward-block",
  dodge: "dodge-shift",
  interrupt: "interrupt-break",
};

export function telegraphShapeFor(kind: TelegraphKind): TelegraphShape {
  if (kind === "block") return "ring";
  if (kind === "dodge") return "chevrons";
  return "diamond";
}

/** Non-colour-only: each telegraph kind has a distinct shape; colour also adapts to colour-blind mode. */
export function telegraphColorFor(kind: TelegraphKind, colorblind: ColorblindMode = "off"): number {
  if (colorblind === "deuteranopia" || colorblind === "protanopia") {
    if (kind === "block") return CRYPT_PALETTE.cyan;
    if (kind === "dodge") return CRYPT_PALETTE.gold;
    return CRYPT_PALETTE.bone;
  }
  if (colorblind === "tritanopia") {
    if (kind === "block") return CRYPT_PALETTE.teal;
    if (kind === "dodge") return CRYPT_PALETTE.amber;
    return CRYPT_PALETTE.crimson;
  }
  if (kind === "block") return CRYPT_PALETTE.cyan;
  if (kind === "dodge") return CRYPT_PALETTE.gold;
  return CRYPT_PALETTE.crimson;
}

export function floorTransitionColorFor(transition: FloorTransitionKind): number {
  if (transition === "portal") return CRYPT_PALETTE.teal;
  if (transition === "stairs") return CRYPT_PALETTE.gold;
  return CRYPT_PALETTE.cyan;
}

export interface SkillCueDescriptor {
  readonly skillId: SkillId;
  readonly shape: SkillEffectShape;
  readonly color: number;
  readonly durationMs: number;
}

export const CRYPT_SKILL_CUES: Record<SkillId, SkillCueDescriptor> = {
  cleave: { skillId: "cleave", shape: "slash", color: CRYPT_PALETTE.amber, durationMs: 260 },
  ward: { skillId: "ward", shape: "shield", color: CRYPT_PALETTE.cyan, durationMs: 500 },
  lance: { skillId: "lance", shape: "lance", color: CRYPT_PALETTE.teal, durationMs: 320 },
  inferno: { skillId: "inferno", shape: "inferno", color: CRYPT_PALETTE.amber, durationMs: 900 },
};

export interface EnemyCue {
  readonly id: string;
  readonly name: string;
  readonly levelLabel: string;
  readonly guardian: boolean;
  readonly hpRatio: number;
  readonly trailingRatio: number;
  readonly alert: boolean;
}

export interface TelegraphCue {
  readonly id: string;
  readonly kind: TelegraphKind;
  readonly durationMs: number;
  readonly remainingMs: number;
}

export interface FloorTransitionCue {
  readonly atMs: number;
  readonly fromFloor: number;
  readonly toFloor: number;
  readonly total: number;
  readonly direction: Direction;
  readonly transition: FloorTransitionKind;
}

export interface CryptCueState {
  readonly projection: CryptProjection;
  readonly floor: number;
  readonly floorTotal: number;
  readonly tier: string;
  readonly direction: Direction;
  readonly wave: number;
  readonly wavesTotal: number;
  readonly floorProgress: number;
  readonly enemy: EnemyCue | null;
  readonly defeatedEnemy: (EnemyCue & { readonly atMs: number }) | null;
  readonly telegraph: TelegraphCue | null;
  readonly telegraphOutcome: { readonly blocked: boolean; readonly atMs: number } | null;
  readonly enemyHitAtMs: number | null;
  readonly playerHitAtMs: number | null;
  readonly skillCue: { readonly skillId: SkillId; readonly atMs: number } | null;
  readonly wavePulseAtMs: number | null;
  readonly floorTransition: FloorTransitionCue | null;
  readonly playerHpRatio: number;
  readonly playerShieldRatio: number;
  readonly infernoCharge: number;
  readonly wardActive: boolean;
  readonly strikeRing: { readonly open: boolean; readonly progress: number } | null;
  readonly comboCount: number;
  readonly autoBattle: boolean;
}

export interface CryptCueActivity {
  readonly projection: CryptProjection;
  readonly reducedMotion: boolean;
  readonly flashScale: number;
  readonly qualityTier: QualityTier;
  readonly colorblind: ColorblindMode;
  readonly enemy: EnemyCue | null;
  readonly enemyVisible: boolean;
  readonly enemyHit: number;
  readonly enemyDefeat: { readonly enemy: EnemyCue; readonly progress: number } | null;
  readonly telegraph: TelegraphCue | null;
  readonly telegraphVisual: { readonly shape: TelegraphShape; readonly color: number; readonly label: string; readonly progress: number } | null;
  readonly telegraphOutcome: { readonly blocked: boolean; readonly color: number; readonly intensity: number } | null;
  readonly playerHit: number;
  readonly playerHpRatio: number;
  readonly playerShieldRatio: number;
  readonly wardActive: boolean;
  readonly skill: { readonly skillId: SkillId; readonly shape: SkillEffectShape; readonly color: number; readonly progress: number; readonly intensity: number } | null;
  readonly infernoCharge: number;
  readonly strikeRing: { readonly open: boolean; readonly progress: number } | null;
  readonly wavePulse: number;
  readonly floorTransition: { readonly transition: FloorTransitionKind; readonly progress: number; readonly color: number; readonly direction: Direction; readonly toFloor: number } | null;
  readonly floor: number;
  readonly floorTotal: number;
  readonly tier: string;
  readonly wave: number;
  readonly wavesTotal: number;
  readonly floorProgress: number;
  readonly comboCount: number;
  readonly autoBattle: boolean;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function createCryptCueState(projection: Partial<CryptProjection> = {}): CryptCueState {
  return {
    projection: { ...DEFAULT_CRYPT_PROJECTION, ...projection },
    floor: 1,
    floorTotal: 30,
    tier: "Ember Vault",
    direction: "ascent",
    wave: 1,
    wavesTotal: 5,
    floorProgress: 0,
    enemy: null,
    defeatedEnemy: null,
    telegraph: null,
    telegraphOutcome: null,
    enemyHitAtMs: null,
    playerHitAtMs: null,
    skillCue: null,
    wavePulseAtMs: null,
    floorTransition: null,
    playerHpRatio: 1,
    playerShieldRatio: 0,
    infernoCharge: 0,
    wardActive: false,
    strikeRing: null,
    comboCount: 0,
    autoBattle: true,
  };
}

export function enemyCueFor(enemy: EnemyState): EnemyCue {
  const hpMax = Math.max(1, enemy.hpMax);
  return {
    id: enemy.id,
    name: enemy.name,
    levelLabel: enemy.levelLabel,
    guardian: enemy.levelLabel === "GUARDIAN" || enemy.id.startsWith("guardian"),
    hpRatio: clamp01(enemy.hp / hpMax),
    trailingRatio: clamp01(enemy.trailingHp / hpMax),
    alert: Boolean(enemy.alert),
  };
}

/** Reconciles persistent stage state from the live combat snapshot (the bridge is unchanged). */
export function syncCryptSnapshot(state: CryptCueState, combat: CombatSnapshot | null): CryptCueState {
  if (!combat) return state;
  const enemy = combat.enemy ? enemyCueFor(combat.enemy) : null;
  const telegraph: TelegraphCue | null = combat.telegraph
    ? {
        id: combat.telegraph.id,
        kind: combat.telegraph.kind,
        durationMs: combat.telegraph.durationMs,
        remainingMs: combat.telegraph.remainingMs,
      }
    : null;
  const inferno = combat.skills.find((skill) => skill.id === "inferno");
  const infernoCharge = inferno ? (inferno.state === "ready" ? 1 : inferno.state === "charging" ? clamp01(inferno.charge ?? 0) : 0) : 0;
  const ward = combat.skills.find((skill) => skill.id === "ward");
  const strikeTiming = combat.strike.timing;
  const strikeRing = strikeTiming?.windowOpen ? { open: true, progress: clamp01(strikeTiming.ringProgress) } : null;
  return {
    ...state,
    floor: combat.floor.current,
    floorTotal: combat.floor.total,
    tier: combat.floor.tier,
    direction: combat.floor.direction,
    wave: combat.floor.wave,
    wavesTotal: combat.floor.wavesTotal,
    floorProgress: clamp01(combat.floor.progress),
    enemy,
    defeatedEnemy: enemy ? null : state.defeatedEnemy,
    telegraph,
    playerHpRatio: clamp01(combat.player.hp / Math.max(1, combat.player.hpMax)),
    playerShieldRatio: clamp01(combat.player.shield / Math.max(1, combat.player.hpMax)),
    infernoCharge,
    wardActive: ward?.state === "active",
    strikeRing,
    comboCount: combat.combo?.count ?? 0,
    autoBattle: combat.autoBattle,
  };
}

/** Applies one discrete HudEvent to the stage cue state at the shell game clock time. */
export function applyCryptEvent(state: CryptCueState, event: HudEvent, atMs: number): CryptCueState {
  switch (event.type) {
    case "enemy:damage": {
      if (!state.enemy || state.enemy.id !== event.enemyId) return { ...state, enemyHitAtMs: atMs };
      const hpMax = Math.max(1, event.hpMax);
      return {
        ...state,
        enemy: { ...state.enemy, hpRatio: clamp01(event.hp / hpMax), trailingRatio: clamp01(event.trailingHp / hpMax) },
        enemyHitAtMs: atMs,
      };
    }
    case "enemy:defeated": {
      const fallen = state.enemy && state.enemy.id === event.enemyId ? state.enemy : null;
      return {
        ...state,
        enemy: null,
        telegraph: null,
        defeatedEnemy: fallen ? { ...fallen, hpRatio: 0, trailingRatio: 0, atMs } : null,
        enemyHitAtMs: null,
      };
    }
    case "player:damage": {
      const hpMax = Math.max(1, event.hpMax);
      return {
        ...state,
        playerHitAtMs: atMs,
        playerHpRatio: clamp01(event.hp / hpMax),
        playerShieldRatio: clamp01(event.shield / hpMax),
      };
    }
    case "skill:started": {
      return {
        ...state,
        skillCue: { skillId: event.skillId, atMs },
        ...(event.skillId === "inferno" ? { infernoCharge: 0 } : {}),
        ...(event.skillId === "ward" ? { wardActive: true } : {}),
      };
    }
    case "skill:charge": {
      return event.skillId === "inferno" ? { ...state, infernoCharge: clamp01(event.charge) } : state;
    }
    case "skill:ready": {
      if (event.skillId === "inferno") return { ...state, infernoCharge: 1 };
      if (event.skillId === "ward") return { ...state, wardActive: false };
      return state;
    }
    case "skill:cooldown": {
      if (event.skillId === "ward") return { ...state, wardActive: false };
      return state;
    }
    case "strike:timing-window": {
      return { ...state, strikeRing: { open: true, progress: 0 } };
    }
    case "strike:timing-result": {
      return { ...state, strikeRing: null };
    }
    case "telegraph:start": {
      return {
        ...state,
        telegraph: {
          id: event.telegraph.id,
          kind: event.telegraph.kind,
          durationMs: event.telegraph.durationMs,
          remainingMs: event.telegraph.remainingMs,
        },
        telegraphOutcome: null,
      };
    }
    case "telegraph:end": {
      return { ...state, telegraph: null, telegraphOutcome: { blocked: event.blocked, atMs } };
    }
    case "combo:changed": {
      return { ...state, comboCount: event.combo?.count ?? 0 };
    }
    case "wave:clear": {
      return {
        ...state,
        wavePulseAtMs: atMs,
        floorProgress: clamp01(event.wave / Math.max(1, event.wavesTotal)),
      };
    }
    case "floor:change": {
      return {
        ...state,
        floor: event.current,
        floorTotal: event.total,
        tier: event.tier,
        direction: event.direction,
        wave: 1,
        floorProgress: 0,
        enemy: null,
        defeatedEnemy: null,
        telegraph: null,
        telegraphOutcome: null,
        strikeRing: null,
        wavePulseAtMs: null,
        floorTransition: {
          atMs,
          fromFloor: state.floor,
          toFloor: event.current,
          total: event.total,
          direction: event.direction,
          transition: event.transition,
        },
      };
    }
    default:
      return state;
  }
}

export function applyCryptProjection(state: CryptCueState, projection: Partial<CryptProjection>): CryptCueState {
  return { ...state, projection: { ...state.projection, ...projection } };
}

function pulseAt(atMs: number | null, durationMs: number, nowMs: number, reducedMotion: boolean): number {
  if (atMs === null || reducedMotion) return 0;
  const elapsed = nowMs - atMs;
  if (elapsed < 0) return 1;
  if (elapsed >= durationMs) return 0;
  return 1 - elapsed / durationMs;
}

export function flashScaleFor(intensity: FlashIntensity): number {
  if (intensity === "off") return 0;
  if (intensity === "low") return 0.5;
  return 1;
}

/** Resolves the current visual activity for the stage at a game-clock timestamp. */
export function resolveCryptActivity(state: CryptCueState, nowMs: number): CryptCueActivity {
  const { projection } = state;
  const reducedMotion = projection.reduceMotion;
  const flashScale = flashScaleFor(projection.flashIntensity);

  const enemyHit = pulseAt(state.enemyHitAtMs, CRYPT_TIMINGS.enemyHitMs, nowMs, reducedMotion) * flashScale;
  const playerHit = pulseAt(state.playerHitAtMs, CRYPT_TIMINGS.playerHitMs, nowMs, reducedMotion) * flashScale;
  const wavePulse = pulseAt(state.wavePulseAtMs, CRYPT_TIMINGS.wavePulseMs, nowMs, reducedMotion);

  let enemyDefeat: CryptCueActivity["enemyDefeat"] = null;
  if (state.defeatedEnemy && !reducedMotion) {
    const elapsed = Math.max(0, nowMs - state.defeatedEnemy.atMs);
    if (elapsed < CRYPT_TIMINGS.enemyDefeatMs) {
      enemyDefeat = { enemy: state.defeatedEnemy, progress: clamp01(elapsed / CRYPT_TIMINGS.enemyDefeatMs) };
    }
  }
  const enemy = state.enemy ?? enemyDefeat?.enemy ?? null;

  let telegraphVisual: CryptCueActivity["telegraphVisual"] = null;
  if (state.telegraph) {
    const { kind, durationMs, remainingMs } = state.telegraph;
    telegraphVisual = {
      shape: telegraphShapeFor(kind),
      color: telegraphColorFor(kind, projection.colorblind),
      label: TELEGRAPH_LABELS[kind],
      progress: clamp01(1 - remainingMs / Math.max(1, durationMs)),
    };
  }

  let telegraphOutcome: CryptCueActivity["telegraphOutcome"] = null;
  if (state.telegraphOutcome) {
    const pulse = pulseAt(state.telegraphOutcome.atMs, CRYPT_TIMINGS.telegraphOutcomeMs, nowMs, reducedMotion);
    if (pulse > 0) {
      telegraphOutcome = {
        blocked: state.telegraphOutcome.blocked,
        color: state.telegraphOutcome.blocked ? CRYPT_PALETTE.teal : CRYPT_PALETTE.crimson,
        intensity: pulse,
      };
    }
  }

  let skill: CryptCueActivity["skill"] = null;
  if (state.skillCue) {
    const cue = CRYPT_SKILL_CUES[state.skillCue.skillId];
    const elapsed = Math.max(0, nowMs - state.skillCue.atMs);
    if (!reducedMotion && elapsed < cue.durationMs) {
      skill = {
        skillId: cue.skillId,
        shape: cue.shape,
        color: cue.color,
        progress: clamp01(elapsed / cue.durationMs),
        intensity: 1 - elapsed / cue.durationMs,
      };
    }
  }

  let floorTransition: CryptCueActivity["floorTransition"] = null;
  if (state.floorTransition) {
    const elapsed = Math.max(0, nowMs - state.floorTransition.atMs);
    if (elapsed < CRYPT_TIMINGS.floorTransitionMs) {
      floorTransition = {
        transition: state.floorTransition.transition,
        progress: reducedMotion ? 0 : clamp01(elapsed / CRYPT_TIMINGS.floorTransitionMs),
        color: floorTransitionColorFor(state.floorTransition.transition),
        direction: state.floorTransition.direction,
        toFloor: state.floorTransition.toFloor,
      };
    }
  }

  return {
    projection,
    reducedMotion,
    flashScale,
    qualityTier: projection.qualityTier,
    colorblind: projection.colorblind,
    enemy,
    enemyVisible: state.enemy !== null || enemyDefeat !== null,
    enemyHit,
    enemyDefeat,
    telegraph: state.telegraph,
    telegraphVisual,
    telegraphOutcome,
    playerHit,
    playerHpRatio: state.playerHpRatio,
    playerShieldRatio: state.playerShieldRatio,
    wardActive: state.wardActive,
    skill,
    infernoCharge: state.infernoCharge,
    strikeRing: state.strikeRing,
    wavePulse,
    floorTransition,
    floor: state.floor,
    floorTotal: state.floorTotal,
    tier: state.tier,
    wave: state.wave,
    wavesTotal: state.wavesTotal,
    floorProgress: state.floorProgress,
    comboCount: state.comboCount,
    autoBattle: state.autoBattle,
  };
}
