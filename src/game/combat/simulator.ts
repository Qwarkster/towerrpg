import type {
  CombatIntensity,
  CombatSnapshot,
  Direction,
  EnemyState,
  FloaterSpec,
  FloorState,
  HudEvent,
  PlayerState,
  PromptState,
  ResourceState,
  SkillId,
  SkillKey,
  SkillStateView,
  StrikeStateView,
  TelegraphState,
} from "../../contracts/hud-bridge";
import { SeededRng } from "../balance/rng";

/**
 * Deterministic Tier 1 combat simulation behind the HUD bridge (Phase 2.1).
 *
 * The simulation is DOM-free and advances on a fixed 50 ms timestep with a seeded RNG, so
 * the same seed + command + step sequence always yields the same snapshot and event stream.
 * It owns one archetype (Ember Warden), auto-battle, one active skill signature, the
 * Perfect Cast strike window, telegraph block/dodge/interrupt windows, waves, floors and
 * gold/ember-shard rewards. The shell controller serialises these into HudSnapshot and
 * HudEvents; nothing here touches the DOM or wall clock.
 */

export const COMBAT_STEP_MS = 50;
export const COMBAT_SEED = 1;
export const COMBAT_FLOORS_TOTAL = 30;
export const COMBAT_WAVES_TOTAL = 5;
export const COMBAT_TIER = "Ember Vault";

export const PLAYER_NAME = "Kael";
export const PLAYER_ARCHETYPE = "Ember Warden";
export const PLAYER_LEVEL = 1;
export const PLAYER_HP_MAX = 2400;
export const PLAYER_ATTACK_DAMAGE = 70;
export const PLAYER_ATTACK_INTERVAL_MS = 1000;
export const WAVE_CLEAR_HEAL = 120;

export const CLEAVE_DAMAGE = 150;
export const CLEAVE_COOLDOWN_MS = 5000;
export const LANCE_DAMAGE = 200;
export const LANCE_COOLDOWN_MS = 4000;
export const WARD_SHIELD = 144;
export const WARD_COOLDOWN_MS = 3000;
export const WARD_TAP_BLOCK_MS = 500;
export const INFERNO_DAMAGE = 520;
export const INFERNO_COOLDOWN_MS = 8000;
export const INFERNO_CHARGE_MS = 12000;

export const STRIKE_DAMAGE = 160;
export const STRIKE_WINDOW_MS = 1200;
export const STRIKE_COOLDOWN_MS = 1200;
export const PERFECT_MIN_PROGRESS = 0.85;
export const GOOD_MIN_PROGRESS = 0.4;
export const PERFECT_DAMAGE_MULTIPLIER = 1.35;
export const PERFECT_PROMPT_ID = "perfect-cast";
export const PERFECT_PROMPT_TEXT = "Tap when the ring closes · PERFECT CAST +35%";

export const TELEGRAPH_DURATION_MS = 1200;
export const TELEGRAPH_FIRST_DELAY_MS = 1800;
export const TELEGRAPH_INTERVAL_MS = 5000;
export const TELEGRAPH_INTERRUPT_DAMAGE = 120;
export const TELEGRAPH_FAIL_MULTIPLIER = 2.5;
export const ENEMY_ATTACK_INTERVAL_MS = 3000;

export const ENEMY_BASE_HP = 380;
export const ENEMY_HP_GROWTH = 1.05;
export const ENEMY_BASE_DAMAGE = 28;
export const ENEMY_DAMAGE_GROWTH = 1.03;
export const ENEMY_GUARDIAN_HP_MULTIPLIER = 1.7;
export const ENEMY_GUARDIAN_DAMAGE_MULTIPLIER = 1.4;
export const ENEMY_SPAWN_DELAY_MS = 600;
export const FLOOR_TRANSITION_MS = 900;
export const TRAIL_DECAY_PER_SEC = 160;

export const COMBO_TIMEOUT_MS = 3000;
export const DPS_WINDOW_MS = 5000;

export const GOLD_PER_MIN_WINDOW_MS = 60000;
export const GOLD_BASE_PER_CLEAR = 20;
export const GOLD_GROWTH_PER_FLOOR = 1.16;
export const GOLD_GUARDIAN_MULTIPLIER = 5;
export const EMBER_SHARD_DROP_CHANCE = 0.15;
export const EMBER_SHARD_GUARDIAN_AMOUNT = 3;

export interface CombatSkillDef {
  readonly id: SkillId;
  readonly key: SkillKey;
  readonly name: string;
  readonly icon: string;
}

export const COMBAT_SKILLS: readonly CombatSkillDef[] = [
  { id: "cleave", key: "1", name: "CLEAVE", icon: "sword" },
  { id: "ward", key: "2", name: "WARD", icon: "shield" },
  { id: "lance", key: "3", name: "LANCE", icon: "bolt" },
  { id: "inferno", key: "ULT", name: "INFERNO", icon: "flame" },
];

type TelegraphKind = "block" | "dodge" | "interrupt";
const TELEGRAPH_CYCLE: readonly TelegraphKind[] = ["block", "dodge", "interrupt"];
const TELEGRAPH_META: Record<TelegraphKind, { readonly title: string; readonly hint: string }> = {
  block: { title: "CINDER SLAM", hint: "Hold WARD to block" },
  dodge: { title: "SHADOW STEP", hint: "Tap LANCE to dodge" },
  interrupt: { title: "EMBER HOWL", hint: "Tap CLEAVE to interrupt" },
};

const ENEMY_NAMES = ["Cinder Wraith", "Ash Hound", "Crypt Stalker", "Ember Shade", "Dusk Revenant"] as const;
const GUARDIAN_NAME = "Vault Sentinel";

interface EnemyInternal {
  readonly id: string;
  readonly name: string;
  readonly levelLabel: string;
  hp: number;
  readonly hpMax: number;
  trailingHp: number;
  readonly damage: number;
  readonly guardian: boolean;
  readonly statusTags: EnemyState["statusTags"];
  attackTimerMs: number;
  telegraphTimerMs: number;
}

interface ActiveTelegraph {
  readonly kind: TelegraphKind;
  readonly state: TelegraphState;
  remainingMs: number;
}

interface TimingWindow {
  readonly windowMs: number;
  readonly closeAtMs: number;
  elapsedMs: number;
}

export interface SavedCombatProgress {
  readonly floor?: number;
  readonly resources?: { readonly gold?: number; readonly emberShards?: number; readonly gems?: number };
  readonly playerName?: string;
  readonly playerArchetype?: string;
}

export interface CombatSimulationOptions {
  readonly seed?: number;
  /** Monotonic game clock (HudBridge.now) in ms; used for timing-window closeAtMs. */
  readonly now?: () => number;
  /** Auto-battle starts from the shared setting (default true). */
  readonly autoBattle?: boolean;
  readonly initialFloor?: number;
  readonly initialResources?: { readonly gold?: number; readonly emberShards?: number; readonly gems?: number };
  readonly playerName?: string;
  readonly playerArchetype?: string;
  readonly emit?: (event: HudEvent) => void;
}

export interface CombatSimulation {
  readonly getSnapshot: () => CombatSnapshot;
  readonly advance: (deltaMs: number) => number;
  readonly onEvent: (listener: (event: HudEvent) => void) => () => void;
  readonly skillTap: (skillId: SkillId) => void;
  readonly skillHoldStart: (skillId: SkillId) => void;
  readonly skillHoldEnd: (skillId: SkillId) => void;
  readonly skillCancel: (skillId: SkillId) => void;
  readonly strikeTap: () => void;
  readonly strikeHoldStart: () => void;
  readonly strikeHoldEnd: () => void;
  readonly setAutoBattle: (on: boolean) => void;
  readonly ascendFloor: () => void;
  readonly descendFloor: () => void;
  /** Restores server-authoritative saved progress after bootstrap/claim; never emits HUD events. */
  readonly setSavedProgress: (progress: SavedCombatProgress) => void;
  readonly dispose: () => void;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function ceilMs(value: number): number {
  return Math.max(0, Math.ceil(value));
}

function savedAmount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

export function createCombatSimulation(options: CombatSimulationOptions = {}): CombatSimulation {
  const seed = options.seed ?? COMBAT_SEED;
  const rng = new SeededRng(seed);
  const now = options.now ?? (() => 0);
  const listeners = new Set<(event: HudEvent) => void>();
  if (options.emit) listeners.add(options.emit);

  let floor = Math.min(COMBAT_FLOORS_TOTAL, Math.max(1, options.initialFloor ?? 1));
  let direction: Direction = "ascent";
  let wave = 1;
  let clearedWavesInFloor = 0;
  let elapsedMs = 0;
  let accumulatorMs = 0;
  let gold = savedAmount(options.initialResources?.gold);
  let emberShards = savedAmount(options.initialResources?.emberShards);
  let gems = savedAmount(options.initialResources?.gems);
  let hp = PLAYER_HP_MAX;
  let autoBattle = options.autoBattle ?? true;
  let playerName = options.playerName && options.playerName.trim().length > 0 ? options.playerName : PLAYER_NAME;
  let playerArchetype = options.playerArchetype && options.playerArchetype.trim().length > 0 ? options.playerArchetype : PLAYER_ARCHETYPE;

  let enemy: EnemyInternal | null = null;
  let enemySeq = 0;
  let spawnDelayMs = 0;
  let floorTransitionMs = 0;
  let encounterStarted = false;

  let wardHeld = false;
  let wardTapRemainingMs = 0;
  let lanceHeld = false;
  let telegraph: ActiveTelegraph | null = null;
  let telegraphSeq = 0;
  let telegraphKindIndex = 0;
  let dodgePressed = false;
  let interruptPressed = false;

  const cooldowns: Record<SkillId, number> = { cleave: 0, ward: 0, lance: 0, inferno: 0 };
  let infernoCharge = 0;
  let lastChargePercent = -1;

  let strikeCooldownMs = 0;
  let timing: TimingWindow | null = null;
  let prompt: PromptState | null = null;

  let comboCount = 0;
  let lastHitAtMs = Number.NEGATIVE_INFINITY;
  const damageWindow: { at: number; amount: number }[] = [];
  const goldGains: { at: number; amount: number }[] = [];

  let floaterSeq = 0;
  let autoAttackTimerMs = PLAYER_ATTACK_INTERVAL_MS;

  const emit = (event: HudEvent) => {
    for (const listener of [...listeners]) listener(event);
  };

  const wardActive = (): boolean => wardHeld || wardTapRemainingMs > 0;

  const currentShield = (): number => (wardActive() ? WARD_SHIELD : 0);

  const pruneDamageWindow = () => {
    const cutoff = elapsedMs - DPS_WINDOW_MS;
    while (damageWindow.length > 0 && damageWindow[0].at <= cutoff) damageWindow.shift();
  };

  const currentDps = (): number => {
    let total = 0;
    for (const entry of damageWindow) total += entry.amount;
    return Math.round(total / (DPS_WINDOW_MS / 1000));
  };

  const goldPerMinute = (): number => {
    const cutoff = elapsedMs - GOLD_PER_MIN_WINDOW_MS;
    while (goldGains.length > 0 && goldGains[0].at <= cutoff) goldGains.shift();
    let total = 0;
    for (const entry of goldGains) total += entry.amount;
    return Math.round(total);
  };

  const emitFloater = (kind: FloaterSpec["kind"], text: string, sub?: string) => {
    const seq = floaterSeq;
    floaterSeq += 1;
    const x = 520 + ((seq * 53 + (seed % 97)) % 240);
    const y = 690 + ((seq * 37 + (seed % 31)) % 230);
    const floater: FloaterSpec = sub
      ? { id: `floater-${seq}`, kind, text, sub, x, y }
      : { id: `floater-${seq}`, kind, text, x, y };
    emit({ type: "floater", floater });
  };

  const emitCombo = () => {
    emit({ type: "combo:changed", combo: comboCount > 0 ? { count: comboCount, dps: currentDps() } : null });
  };

  const resetCombo = () => {
    if (comboCount === 0 && damageWindow.length === 0) return;
    comboCount = 0;
    damageWindow.length = 0;
    emitCombo();
  };

  const recordComboHit = (amount: number) => {
    comboCount += 1;
    lastHitAtMs = elapsedMs;
    damageWindow.push({ at: elapsedMs, amount });
    pruneDamageWindow();
    emitCombo();
  };

  const clearEncounterTransients = () => {
    if (telegraph) {
      const id = telegraph.state.id;
      telegraph = null;
      dodgePressed = false;
      interruptPressed = false;
      emit({ type: "telegraph:end", telegraphId: id, blocked: true });
    }
    if (timing) {
      timing = null;
      emit({ type: "strike:timing-result", result: "miss" });
    }
    if (prompt) {
      const promptId = prompt.id;
      prompt = null;
      emit({ type: "prompt:hide", promptId });
    }
  };

  const spawnEnemy = () => {
    spawnDelayMs = 0;
    enemySeq += 1;
    const guardian = wave === COMBAT_WAVES_TOTAL;
    const hpMax = Math.max(
      1,
      Math.round(ENEMY_BASE_HP * Math.pow(ENEMY_HP_GROWTH, floor - 1) * (guardian ? ENEMY_GUARDIAN_HP_MULTIPLIER : 1)),
    );
    const damage = Math.max(
      1,
      Math.round(ENEMY_BASE_DAMAGE * Math.pow(ENEMY_DAMAGE_GROWTH, floor - 1) * (guardian ? ENEMY_GUARDIAN_DAMAGE_MULTIPLIER : 1)),
    );
    const name = guardian ? GUARDIAN_NAME : ENEMY_NAMES[(floor * 3 + wave) % ENEMY_NAMES.length];
    enemy = {
      id: `${guardian ? "guardian" : "enemy"}-f${floor}-w${wave}-${enemySeq}`,
      name,
      levelLabel: guardian ? "GUARDIAN" : `Lv ${floor}`,
      hp: hpMax,
      hpMax,
      trailingHp: hpMax,
      damage,
      guardian,
      statusTags: [],
      attackTimerMs: ENEMY_ATTACK_INTERVAL_MS,
      telegraphTimerMs: TELEGRAPH_FIRST_DELAY_MS,
    };
    autoAttackTimerMs = PLAYER_ATTACK_INTERVAL_MS;
    dodgePressed = false;
    interruptPressed = false;
    encounterStarted = true;
  };

  const startWardCooldown = () => {
    cooldowns.ward = WARD_COOLDOWN_MS;
    emit({ type: "skill:cooldown", skillId: "ward", remainingMs: WARD_COOLDOWN_MS, totalMs: WARD_COOLDOWN_MS });
  };

  const castCleave = () => {
    if (!enemy || cooldowns.cleave > 0 || floorTransitionMs > 0) return;
    if (telegraph && telegraph.kind === "interrupt") interruptPressed = true;
    emit({ type: "skill:started", skillId: "cleave" });
    cooldowns.cleave = CLEAVE_COOLDOWN_MS;
    emit({ type: "skill:cooldown", skillId: "cleave", remainingMs: CLEAVE_COOLDOWN_MS, totalMs: CLEAVE_COOLDOWN_MS });
    applyEnemyDamage(CLEAVE_DAMAGE);
  };

  const fireLance = () => {
    if (!enemy) return;
    if (telegraph && telegraph.kind === "dodge") dodgePressed = true;
    cooldowns.lance = LANCE_COOLDOWN_MS;
    emit({ type: "skill:cooldown", skillId: "lance", remainingMs: LANCE_COOLDOWN_MS, totalMs: LANCE_COOLDOWN_MS });
    applyEnemyDamage(LANCE_DAMAGE);
  };

  const castInferno = () => {
    if (!enemy || cooldowns.inferno > 0 || infernoCharge < 1) return;
    emit({ type: "skill:started", skillId: "inferno" });
    cooldowns.inferno = INFERNO_COOLDOWN_MS;
    infernoCharge = 0;
    lastChargePercent = -1;
    emit({ type: "skill:cooldown", skillId: "inferno", remainingMs: INFERNO_COOLDOWN_MS, totalMs: INFERNO_COOLDOWN_MS });
    applyEnemyDamage(INFERNO_DAMAGE, { kind: "crit", sub: "ULT!" });
  };

  const progressResult = (progress: number): "perfect" | "good" | "miss" => {
    if (progress >= PERFECT_MIN_PROGRESS && progress < 1) return "perfect";
    if (progress >= GOOD_MIN_PROGRESS) return "good";
    return "miss";
  };

  const resolveStrikeTiming = (result: "perfect" | "good" | "miss") => {
    if (!timing) return;
    const hadPrompt = prompt !== null;
    const promptId = prompt?.id ?? PERFECT_PROMPT_ID;
    timing = null;
    prompt = null;
    emit({ type: "strike:timing-result", result });
    if (hadPrompt) emit({ type: "prompt:hide", promptId });
    strikeCooldownMs = STRIKE_COOLDOWN_MS;
    if (result === "miss" || !enemy) return;
    const damage = Math.round(STRIKE_DAMAGE * (result === "perfect" ? PERFECT_DAMAGE_MULTIPLIER : 1));
    if (result === "perfect") {
      applyEnemyDamage(damage, { kind: "damage", extraFloater: { kind: "perfect", text: "+35%" } });
    } else {
      applyEnemyDamage(damage, { kind: "damage" });
    }
  };

  const resolveTelegraph = () => {
    if (!telegraph) return;
    const active = telegraph;
    telegraph = null;
    const succeeded =
      active.kind === "block" ? wardActive() : active.kind === "dodge" ? dodgePressed : interruptPressed;
    dodgePressed = false;
    interruptPressed = false;
    emit({ type: "telegraph:end", telegraphId: active.state.id, blocked: succeeded });
    if (succeeded) {
      if (active.kind === "interrupt" && enemy) {
        applyEnemyDamage(TELEGRAPH_INTERRUPT_DAMAGE, { kind: "damage" });
      }
      return;
    }
    if (enemy) damagePlayer(Math.round(enemy.damage * TELEGRAPH_FAIL_MULTIPLIER));
  };

  const startTelegraph = () => {
    if (!enemy || telegraph) return;
    const kind = TELEGRAPH_CYCLE[telegraphKindIndex % TELEGRAPH_CYCLE.length];
    telegraphKindIndex += 1;
    telegraphSeq += 1;
    const meta = TELEGRAPH_META[kind];
    const state: TelegraphState = {
      id: `telegraph-${telegraphSeq}-${kind}`,
      kind,
      title: meta.title,
      hint: `${meta.hint} · ${(TELEGRAPH_DURATION_MS / 1000).toFixed(1)}s`,
      durationMs: TELEGRAPH_DURATION_MS,
      remainingMs: TELEGRAPH_DURATION_MS,
    };
    telegraph = { kind, state, remainingMs: TELEGRAPH_DURATION_MS };
    dodgePressed = false;
    interruptPressed = false;
    emit({ type: "telegraph:start", telegraph: { ...state } });
  };

  const damagePlayer = (amount: number) => {
    const dealt = Math.max(1, Math.round(amount));
    hp = Math.max(1, hp - dealt);
    emit({ type: "player:damage", hp, hpMax: PLAYER_HP_MAX, shield: currentShield() });
  };

  const changeFloor = (nextFloor: number, nextDirection: Direction) => {
    if (nextFloor < 1 || nextFloor > COMBAT_FLOORS_TOTAL || nextFloor === floor) return;
    floor = nextFloor;
    direction = nextDirection;
    wave = 1;
    clearedWavesInFloor = 0;
    enemy = null;
    spawnDelayMs = 0;
    floorTransitionMs = FLOOR_TRANSITION_MS;
    hp = PLAYER_HP_MAX;
    resetCombo();
    clearEncounterTransients();
    const transition = direction === "descent" ? "crossfade" : floor % 5 === 0 ? "portal" : "stairs";
    emit({
      type: "floor:change",
      current: floor,
      total: COMBAT_FLOORS_TOTAL,
      tier: COMBAT_TIER,
      direction,
      transition,
    });
  };

  const handleEnemyDefeated = () => {
    const defeated = enemy;
    if (!defeated) return;
    enemy = null;
    clearEncounterTransients();

    const variance = 0.9 + 0.2 * rng.next();
    const baseGold = GOLD_BASE_PER_CLEAR * Math.pow(GOLD_GROWTH_PER_FLOOR, floor - 1) * (defeated.guardian ? GOLD_GUARDIAN_MULTIPLIER : 1);
    const goldGain = Math.max(1, Math.round(baseGold * variance));
    gold += goldGain;
    goldGains.push({ at: elapsedMs, amount: goldGain });
    if (goldGains.length > 128) goldGains.shift();
    if (rng.next() < (defeated.guardian ? 1 : EMBER_SHARD_DROP_CHANCE)) {
      emberShards += defeated.guardian ? EMBER_SHARD_GUARDIAN_AMOUNT : 1;
    }
    emit({ type: "enemy:defeated", enemyId: defeated.id, xp: floor * 10, gold: goldGain });

    const clearedWave = wave;
    emit({ type: "wave:clear", wave: clearedWave, wavesTotal: COMBAT_WAVES_TOTAL });
    clearedWavesInFloor = clearedWave;

    if (hp < PLAYER_HP_MAX) {
      const heal = Math.min(PLAYER_HP_MAX - hp, WAVE_CLEAR_HEAL);
      hp += heal;
      if (heal > 0) emitFloater("heal", `+${heal}`);
    }

    if (clearedWave < COMBAT_WAVES_TOTAL) {
      wave = clearedWave + 1;
      spawnDelayMs = ENEMY_SPAWN_DELAY_MS;
      return;
    }

    clearedWavesInFloor = 0;
    if (floor < COMBAT_FLOORS_TOTAL) {
      floor += 1;
      direction = "ascent";
      wave = 1;
      hp = PLAYER_HP_MAX;
      floorTransitionMs = FLOOR_TRANSITION_MS;
      resetCombo();
      emit({
        type: "floor:change",
        current: floor,
        total: COMBAT_FLOORS_TOTAL,
        tier: COMBAT_TIER,
        direction,
        transition: floor % 5 === 0 ? "portal" : "stairs",
      });
    } else {
      wave = 1;
      spawnDelayMs = ENEMY_SPAWN_DELAY_MS;
    }
  };

  function applyEnemyDamage(
    amount: number,
    opts: { kind?: FloaterSpec["kind"]; sub?: string; extraFloater?: { kind: FloaterSpec["kind"]; text: string } } = {},
  ): number {
    if (!enemy || enemy.hp <= 0) return 0;
    const dealt = Math.max(1, Math.round(amount));
    enemy.trailingHp = Math.max(enemy.trailingHp, enemy.hp);
    enemy.hp = Math.max(0, enemy.hp - dealt);
    recordComboHit(dealt);
    emit({
      type: "enemy:damage",
      enemyId: enemy.id,
      hp: enemy.hp,
      hpMax: enemy.hpMax,
      trailingHp: Math.max(enemy.hp, enemy.trailingHp),
    });
    emitFloater(opts.kind ?? "damage", String(dealt), opts.sub);
    if (opts.extraFloater) emitFloater(opts.extraFloater.kind, opts.extraFloater.text);
    if (enemy.hp <= 0) handleEnemyDefeated();
    return dealt;
  }

  const stepOnce = (stepMs: number) => {
    elapsedMs += stepMs;

    for (const id of ["cleave", "ward", "lance", "inferno"] as const) {
      if (cooldowns[id] <= 0) continue;
      cooldowns[id] = Math.max(0, cooldowns[id] - stepMs);
      if (cooldowns[id] === 0 && id !== "inferno") {
        emit({ type: "skill:ready", skillId: id });
      }
    }

    if (wardTapRemainingMs > 0) {
      wardTapRemainingMs = Math.max(0, wardTapRemainingMs - stepMs);
      if (wardTapRemainingMs === 0) startWardCooldown();
    }

    if (strikeCooldownMs > 0) strikeCooldownMs = Math.max(0, strikeCooldownMs - stepMs);

    if (comboCount > 0 && elapsedMs - lastHitAtMs >= COMBO_TIMEOUT_MS) {
      resetCombo();
    } else {
      pruneDamageWindow();
    }

    if (enemy && cooldowns.inferno <= 0 && infernoCharge < 1) {
      infernoCharge = Math.min(1, infernoCharge + stepMs / INFERNO_CHARGE_MS);
      const pct = Math.floor(infernoCharge * 100);
      if (pct !== lastChargePercent) {
        lastChargePercent = pct;
        emit({ type: "skill:charge", skillId: "inferno", charge: infernoCharge });
      }
      if (infernoCharge >= 1) emit({ type: "skill:ready", skillId: "inferno" });
    }

    if (timing) {
      timing.elapsedMs += stepMs;
      if (timing.elapsedMs >= timing.windowMs) resolveStrikeTiming("miss");
    }

    if (telegraph) {
      telegraph.remainingMs = Math.max(0, telegraph.remainingMs - stepMs);
      if (telegraph.remainingMs <= 0) resolveTelegraph();
    }

    if (enemy && enemy.trailingHp > enemy.hp) {
      enemy.trailingHp = Math.max(enemy.hp, enemy.trailingHp - (TRAIL_DECAY_PER_SEC * stepMs) / 1000);
    }

    if (floorTransitionMs > 0) {
      floorTransitionMs = Math.max(0, floorTransitionMs - stepMs);
      if (floorTransitionMs === 0) spawnEnemy();
      return;
    }

    if (!enemy) {
      if (!encounterStarted) {
        encounterStarted = true;
        spawnDelayMs = 0;
        spawnEnemy();
        return;
      }
      if (spawnDelayMs > 0) {
        spawnDelayMs = Math.max(0, spawnDelayMs - stepMs);
        if (spawnDelayMs === 0) spawnEnemy();
      }
      return;
    }

    if (!telegraph) {
      enemy.telegraphTimerMs -= stepMs;
      if (enemy.telegraphTimerMs <= 0) {
        enemy.telegraphTimerMs = TELEGRAPH_INTERVAL_MS;
        startTelegraph();
      }
    }

    if (enemy && !telegraph) {
      enemy.attackTimerMs -= stepMs;
      if (enemy.attackTimerMs <= 0) {
        enemy.attackTimerMs = ENEMY_ATTACK_INTERVAL_MS;
        if (!wardActive()) damagePlayer(enemy.damage);
      }
    }

    if (autoBattle && enemy) {
      autoAttackTimerMs -= stepMs;
      if (autoAttackTimerMs <= 0) {
        autoAttackTimerMs += PLAYER_ATTACK_INTERVAL_MS;
        applyEnemyDamage(PLAYER_ATTACK_DAMAGE);
      }
      if (enemy && cooldowns.cleave <= 0) castCleave();
    }
  };

  const skillViews = (): SkillStateView[] => {
    const disabled = floorTransitionMs > 0;
    return COMBAT_SKILLS.map((def) => {
      if (disabled) return { ...def, state: "disabled" as const };
      if (def.id === "cleave") {
        if (cooldowns.cleave > 0) {
          return { ...def, state: "cooldown" as const, cooldownMs: ceilMs(cooldowns.cleave), cooldownMsMax: CLEAVE_COOLDOWN_MS };
        }
        return { ...def, state: "ready" as const };
      }
      if (def.id === "ward") {
        if (wardActive()) return { ...def, state: "active" as const };
        if (cooldowns.ward > 0) {
          return { ...def, state: "cooldown" as const, cooldownMs: ceilMs(cooldowns.ward), cooldownMsMax: WARD_COOLDOWN_MS };
        }
        return { ...def, state: "ready" as const };
      }
      if (def.id === "lance") {
        if (lanceHeld) return { ...def, state: "active" as const };
        if (cooldowns.lance > 0) {
          return { ...def, state: "cooldown" as const, cooldownMs: ceilMs(cooldowns.lance), cooldownMsMax: LANCE_COOLDOWN_MS };
        }
        return { ...def, state: "ready" as const };
      }
      if (cooldowns.inferno > 0) {
        return { ...def, state: "cooldown" as const, cooldownMs: ceilMs(cooldowns.inferno), cooldownMsMax: INFERNO_COOLDOWN_MS };
      }
      if (infernoCharge >= 1) return { ...def, state: "ready" as const };
      return { ...def, state: "charging" as const, charge: clamp01(infernoCharge) };
    });
  };

  const getSnapshot = (): CombatSnapshot => {
    const floorState: FloorState = {
      current: floor,
      total: COMBAT_FLOORS_TOTAL,
      tier: COMBAT_TIER,
      direction,
      wave,
      wavesTotal: COMBAT_WAVES_TOTAL,
      progress: clamp01(clearedWavesInFloor / COMBAT_WAVES_TOTAL),
      nextFloor: Math.min(COMBAT_FLOORS_TOTAL, floor + 1),
    };
    const resources: ResourceState = {
      gold,
      goldPerMin: goldPerMinute(),
      emberShards,
      gems,
    };
    const player: PlayerState = {
      name: playerName,
      archetype: playerArchetype,
      level: PLAYER_LEVEL,
      hp,
      hpMax: PLAYER_HP_MAX,
      shield: currentShield(),
    };
    const enemyState: EnemyState | null = enemy
      ? {
          id: enemy.id,
          name: enemy.name,
          levelLabel: enemy.levelLabel,
          hp: enemy.hp,
          hpMax: enemy.hpMax,
          trailingHp: Math.max(enemy.hp, Math.round(enemy.trailingHp)),
          statusTags: enemy.statusTags,
          alert: telegraph !== null,
        }
      : null;
    const strike: StrikeStateView = timing
      ? {
          state: "ready",
          timing: {
            windowOpen: true,
            windowMs: timing.windowMs,
            ringProgress: clamp01(timing.elapsedMs / timing.windowMs),
          },
        }
      : strikeCooldownMs > 0
        ? { state: "cooldown", cooldownMs: ceilMs(strikeCooldownMs), timing: null }
        : { state: "ready", timing: null };
    const telegraphState: TelegraphState | null = telegraph
      ? { ...telegraph.state, remainingMs: ceilMs(telegraph.remainingMs) }
      : null;
    const combo = comboCount > 0 ? { count: comboCount, dps: currentDps() } : null;
    const activeLayer = Boolean(telegraph || timing || prompt || wardActive() || lanceHeld);
    const intensity: CombatIntensity = activeLayer ? "active" : "idle";
    return {
      intensity,
      floor: floorState,
      resources,
      player,
      enemy: enemyState,
      autoBattle,
      skills: skillViews(),
      strike,
      telegraph: telegraphState,
      prompt: prompt ? { ...prompt } : null,
      combo,
      floaters: [],
    };
  };

  return {
    getSnapshot,
    advance: (deltaMs) => {
      if (!Number.isFinite(deltaMs) || deltaMs <= 0) return 0;
      accumulatorMs += deltaMs;
      let processed = 0;
      while (accumulatorMs >= COMBAT_STEP_MS) {
        accumulatorMs -= COMBAT_STEP_MS;
        stepOnce(COMBAT_STEP_MS);
        processed += COMBAT_STEP_MS;
      }
      return processed;
    },
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    skillTap: (skillId) => {
      if (floorTransitionMs > 0 || !enemy) return;
      if (skillId === "cleave") {
        castCleave();
      } else if (skillId === "ward") {
        if (cooldowns.ward > 0 || wardActive()) return;
        emit({ type: "skill:started", skillId: "ward" });
        wardTapRemainingMs = WARD_TAP_BLOCK_MS;
      } else if (skillId === "lance") {
        if (cooldowns.lance > 0 || lanceHeld) return;
        emit({ type: "skill:started", skillId: "lance" });
        fireLance();
      } else if (skillId === "inferno") {
        castInferno();
      }
    },
    skillHoldStart: (skillId) => {
      if (floorTransitionMs > 0 || !enemy) return;
      if (skillId === "ward") {
        if (cooldowns.ward > 0 || wardActive()) return;
        wardHeld = true;
        emit({ type: "skill:started", skillId: "ward" });
      } else if (skillId === "lance") {
        if (cooldowns.lance > 0 || lanceHeld) return;
        lanceHeld = true;
        emit({ type: "skill:started", skillId: "lance" });
      }
    },
    skillHoldEnd: (skillId) => {
      if (skillId === "ward") {
        if (!wardHeld) return;
        wardHeld = false;
        startWardCooldown();
      } else if (skillId === "lance") {
        if (!lanceHeld) return;
        lanceHeld = false;
        if (enemy && floorTransitionMs === 0) fireLance();
        else emit({ type: "skill:ready", skillId: "lance" });
      }
    },
    skillCancel: (skillId) => {
      if (skillId === "ward") {
        if (wardHeld) {
          wardHeld = false;
          emit({ type: "skill:ready", skillId: "ward" });
        } else if (wardTapRemainingMs > 0) {
          wardTapRemainingMs = 0;
          emit({ type: "skill:ready", skillId: "ward" });
        }
      } else if (skillId === "lance") {
        if (lanceHeld) {
          lanceHeld = false;
          emit({ type: "skill:ready", skillId: "lance" });
        }
      }
    },
    strikeTap: () => {
      if (floorTransitionMs > 0 || !enemy) return;
      if (timing) {
        resolveStrikeTiming(progressResult(timing.elapsedMs / timing.windowMs));
        return;
      }
      if (strikeCooldownMs > 0) return;
      strikeCooldownMs = STRIKE_COOLDOWN_MS;
      applyEnemyDamage(STRIKE_DAMAGE);
    },
    strikeHoldStart: () => {
      if (floorTransitionMs > 0 || !enemy || timing || strikeCooldownMs > 0) return;
      const windowMs = STRIKE_WINDOW_MS;
      const closeAtMs = now() + windowMs;
      timing = { windowMs, closeAtMs, elapsedMs: 0 };
      prompt = { id: PERFECT_PROMPT_ID, kind: "perfect-cast", text: PERFECT_PROMPT_TEXT };
      emit({ type: "strike:timing-window", windowMs, closeAtMs });
      emit({ type: "prompt:show", prompt: { ...prompt } });
    },
    strikeHoldEnd: () => {
      if (!timing) return;
      resolveStrikeTiming(progressResult(timing.elapsedMs / timing.windowMs));
    },
    setAutoBattle: (on) => {
      autoBattle = Boolean(on);
    },
    ascendFloor: () => changeFloor(floor + 1, "ascent"),
    descendFloor: () => changeFloor(floor - 1, "descent"),
    setSavedProgress: (progress) => {
      if (progress.floor !== undefined && Number.isFinite(progress.floor)) {
        const nextFloor = Math.min(COMBAT_FLOORS_TOTAL, Math.max(1, Math.floor(progress.floor)));
        if (nextFloor !== floor) {
          floor = nextFloor;
          direction = "ascent";
          wave = 1;
          clearedWavesInFloor = 0;
          enemy = null;
          spawnDelayMs = 0;
          floorTransitionMs = 0;
          hp = PLAYER_HP_MAX;
          resetCombo();
          clearEncounterTransients();
        }
      }
      if (progress.resources) {
        if (typeof progress.resources.gold === "number" && Number.isFinite(progress.resources.gold) && progress.resources.gold >= 0) {
          gold = Math.floor(progress.resources.gold);
        }
        if (typeof progress.resources.emberShards === "number" && Number.isFinite(progress.resources.emberShards) && progress.resources.emberShards >= 0) {
          emberShards = Math.floor(progress.resources.emberShards);
        }
        if (typeof progress.resources.gems === "number" && Number.isFinite(progress.resources.gems) && progress.resources.gems >= 0) {
          gems = Math.floor(progress.resources.gems);
        }
      }
      if (progress.playerName && progress.playerName.trim().length > 0) playerName = progress.playerName;
      if (progress.playerArchetype && progress.playerArchetype.trim().length > 0) playerArchetype = progress.playerArchetype;
    },
    dispose: () => {
      listeners.clear();
      accumulatorMs = 0;
    },
  };
}
