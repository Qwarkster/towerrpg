import { assertValidBalanceConfig } from "./config";
import { isValidSeed, SeededRng } from "./rng";
import { BALANCE_CONFIG_SCHEMA_VERSION, MAX_ACTIVE_CLEAR_RATE_MULTIPLIER } from "./types";
import type {
  BalanceConfig,
  BalanceSimulationReport,
  EconomyReport,
  FloorEvaluation,
  FloorKind,
  OfflineResult,
  SanityReport,
  SimulationMode,
  SimulationOptions,
  SimulationResult,
  SimulationState,
  UpgradeRankReport,
} from "./types";

const MS_PER_HOUR = 3_600_000;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export function getFloorKind(config: BalanceConfig, floor: number): FloorKind {
  if (floor === config.tier.bossFloor) return "boss";
  if (floor === config.tier.eliteFloor) return "elite";
  return "trash";
}

export function isGateFloor(config: BalanceConfig, floor: number): boolean {
  return floor === config.tier.eliteFloor || floor === config.tier.bossFloor;
}

export function effectiveActiveMultiplier(config: BalanceConfig): number {
  return Math.min(config.active.clearRateMultiplier, config.active.clearRateMultiplierCap, MAX_ACTIVE_CLEAR_RATE_MULTIPLIER);
}

function hitsTakenBeforeKill(attackIntervalMs: number, killMs: number): number {
  if (!Number.isFinite(killMs)) return Infinity;
  if (killMs <= 0) return 0;
  return Math.max(0, Math.ceil(killMs / attackIntervalMs) - 1);
}

function perHour(ratePerHour: number, perClear: number): number {
  if (ratePerHour === 0) return 0;
  return ratePerHour * perClear;
}

export function evaluateFloor(config: BalanceConfig, floor: number): FloorEvaluation {
  if (!Number.isInteger(floor) || floor < 1 || floor > config.tier.floorCount) {
    throw new Error(`floor out of range [1, ${config.tier.floorCount}]: ${String(floor)}`);
  }
  const kind = getFloorKind(config, floor);
  const enemyConfig = config.combat.enemy;
  const modifiers = kind === "elite" ? enemyConfig.elite : kind === "boss" ? enemyConfig.boss : { hpMultiplier: 1, damageMultiplier: 1 };
  const exponent = floor - 1;
  const enemyHp = Math.max(1, Math.round(enemyConfig.baseHp * Math.pow(enemyConfig.hpGrowthPerFloor, exponent) * modifiers.hpMultiplier));
  const enemyDamage = Math.max(1, Math.round(enemyConfig.baseDamage * Math.pow(enemyConfig.damageGrowthPerFloor, exponent) * modifiers.damageMultiplier));

  const player = config.combat.player;
  const hitsToKill = Math.ceil(enemyHp / player.attackDamage);
  const idleKillMs = hitsToKill * player.attackIntervalMs;
  const idleTimeToClearMs = enemyConfig.approachMs + idleKillMs;

  const activeMultiplier = effectiveActiveMultiplier(config);
  const activeKillMs = idleKillMs / activeMultiplier;
  const activeTimeToClearMs = Number.isFinite(idleTimeToClearMs)
    ? Math.max(1, Math.ceil(idleTimeToClearMs / activeMultiplier))
    : Infinity;

  const hitsTakenIdle = hitsTakenBeforeKill(enemyConfig.attackIntervalMs, idleKillMs);
  const hitsTakenActive = hitsTakenBeforeKill(enemyConfig.attackIntervalMs, activeKillMs);
  const idleWinnable = hitsTakenIdle * enemyDamage < player.maxHp;
  const activeWinnable = hitsTakenActive * enemyDamage < player.maxHp;

  const idleClearRatePerHour =
    Number.isFinite(idleTimeToClearMs) && idleTimeToClearMs > 0 ? MS_PER_HOUR / idleTimeToClearMs : 0;
  const activeClearRatePerHour =
    Number.isFinite(activeTimeToClearMs) && activeTimeToClearMs > 0 ? MS_PER_HOUR / activeTimeToClearMs : 0;
  const activeRateRatio =
    Number.isFinite(idleTimeToClearMs) &&
    idleTimeToClearMs > 0 &&
    Number.isFinite(activeTimeToClearMs) &&
    activeTimeToClearMs > 0
      ? idleTimeToClearMs / activeTimeToClearMs
      : 0;

  const goldConfig = config.economy.gold;
  const goldKindMultiplier =
    kind === "elite" ? goldConfig.eliteMultiplier : kind === "boss" ? goldConfig.bossMultiplier : 1;
  const goldPerClear = Math.max(
    0,
    Math.round(goldConfig.basePerClear * Math.pow(goldConfig.growthPerFloor, exponent) * goldKindMultiplier),
  );
  const meanGoldVariance = (goldConfig.varianceMin + goldConfig.varianceMax) / 2;
  const expectedGoldPerClear = goldPerClear * meanGoldVariance;

  const shardConfig = config.economy.emberShards;
  const shardDropChance =
    kind === "elite" ? shardConfig.eliteDropChance : kind === "boss" ? shardConfig.bossDropChance : shardConfig.baseDropChance;
  const shardAmount =
    kind === "elite" ? shardConfig.eliteAmount : kind === "boss" ? shardConfig.bossAmount : shardConfig.baseAmount;
  const expectedEmberShardsPerClear = shardDropChance * shardAmount;

  return {
    floor,
    kind,
    isGate: isGateFloor(config, floor),
    requiresActive: isGateFloor(config, floor),
    enemyHp,
    enemyDamage,
    enemyAttackIntervalMs: enemyConfig.attackIntervalMs,
    hitsToKill,
    hitsTakenIdle,
    hitsTakenActive,
    idleTimeToClearMs,
    activeTimeToClearMs,
    idleClearRatePerHour,
    activeClearRatePerHour,
    activeRateRatio,
    idleWinnable,
    activeWinnable,
    unwinnable: !activeWinnable,
    goldPerClear,
    expectedGoldPerClear,
    expectedEmberShardsPerClear,
    expectedGoldPerHourIdle: perHour(idleClearRatePerHour, expectedGoldPerClear),
    expectedEmberShardsPerHourIdle: perHour(idleClearRatePerHour, expectedEmberShardsPerClear),
    expectedGoldPerHourActive: perHour(activeClearRatePerHour, expectedGoldPerClear),
    expectedEmberShardsPerHourActive: perHour(activeClearRatePerHour, expectedEmberShardsPerClear),
  };
}

export function evaluateFloors(config: BalanceConfig): FloorEvaluation[] {
  const floors: FloorEvaluation[] = [];
  for (let floor = 1; floor <= config.tier.floorCount; floor += 1) floors.push(evaluateFloor(config, floor));
  return floors;
}

export function createInitialState(
  config: BalanceConfig,
  overrides: { readonly floorCleared?: number } = {},
): SimulationState {
  const floorCleared = overrides.floorCleared ?? 0;
  if (!Number.isInteger(floorCleared) || floorCleared < 0 || floorCleared > config.tier.floorCount) {
    throw new Error(`initial floorCleared must be an integer in [0, ${config.tier.floorCount}]`);
  }
  return {
    floorCleared,
    progressMs: 0,
    gold: 0,
    emberShards: 0,
    totalClears: 0,
    clearsByFloor: new Array<number>(config.tier.floorCount).fill(0),
  };
}

function cloneState(state: SimulationState): SimulationState {
  return { ...state, clearsByFloor: [...state.clearsByFloor] };
}

function rollRewards(config: BalanceConfig, floor: FloorEvaluation, rng: SeededRng): { gold: number; shards: number } {
  const goldConfig = config.economy.gold;
  const varianceSpan = goldConfig.varianceMax - goldConfig.varianceMin;
  const factor = goldConfig.varianceMin + varianceSpan * rng.next();
  const gold = Math.max(0, Math.round(floor.goldPerClear * factor));

  const shardConfig = config.economy.emberShards;
  const chance =
    floor.kind === "elite" ? shardConfig.eliteDropChance : floor.kind === "boss" ? shardConfig.bossDropChance : shardConfig.baseDropChance;
  const amount =
    floor.kind === "elite" ? shardConfig.eliteAmount : floor.kind === "boss" ? shardConfig.bossAmount : shardConfig.baseAmount;
  let shards = 0;
  if (chance > 0 && amount > 0 && (chance >= 1 || rng.next() < chance)) shards = amount;
  return { gold, shards };
}

/**
 * Advances a mutable simulation state by up to `durationMs` of progression. Integer
 * millisecond progress makes chunked live stepping and single-shot offline calculation
 * produce identical event sequences and rewards for the same RNG stream.
 *
 * Returns the number of simulated milliseconds actually processed (less than the requested
 * duration only when progression stops at a gate or an unwinnable floor).
 */
export function advanceSimulation(
  config: BalanceConfig,
  state: SimulationState,
  mode: SimulationMode,
  durationMs: number,
  rng: SeededRng,
  floors: readonly FloorEvaluation[] = evaluateFloors(config),
): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new Error("durationMs must be a finite non-negative number");
  }
  const floorCount = config.tier.floorCount;
  let remaining = Math.floor(durationMs);
  let elapsed = 0;

  while (remaining > 0) {
    let targetFloor: number;
    let advancing = false;
    if (state.floorCleared >= floorCount) {
      targetFloor = floorCount;
    } else {
      const nextFloor = state.floorCleared + 1;
      if (mode === "idle" && isGateFloor(config, nextFloor)) {
        targetFloor = Math.max(1, state.floorCleared);
      } else {
        targetFloor = nextFloor;
        advancing = true;
      }
    }

    const target = floors[targetFloor - 1];
    const winnable = mode === "idle" ? target.idleWinnable : target.activeWinnable;
    if (!winnable) break;
    const clearMs = mode === "idle" ? target.idleTimeToClearMs : target.activeTimeToClearMs;
    if (!Number.isFinite(clearMs) || clearMs <= 0) break;

    const needed = clearMs - state.progressMs;
    if (remaining < needed) {
      state.progressMs += remaining;
      elapsed += remaining;
      remaining = 0;
      break;
    }

    remaining -= needed;
    elapsed += needed;
    state.progressMs = 0;
    if (advancing && targetFloor > state.floorCleared) state.floorCleared = targetFloor;
    const reward = rollRewards(config, target, rng);
    state.gold += reward.gold;
    state.emberShards += reward.shards;
    state.totalClears += 1;
    state.clearsByFloor[targetFloor - 1] += 1;
  }

  return elapsed;
}

function validateSimulationOptions(options: SimulationOptions): void {
  if (typeof options !== "object" || options === null) throw new Error("simulation options are required");
  if (!Number.isFinite(options.hours) || options.hours < 0) throw new Error(`hours must be a finite non-negative number: ${String(options.hours)}`);
  if (options.hours * MS_PER_HOUR > MAX_SAFE) throw new Error(`hours is too large: ${String(options.hours)}`);
  if (!isValidSeed(options.seed)) throw new Error(`seed must be an integer in [0, 4294967295]: ${String(options.seed)}`);
}

function simulateModeWithFloors(
  config: BalanceConfig,
  floors: readonly FloorEvaluation[],
  mode: SimulationMode,
  options: SimulationOptions,
): SimulationResult {
  const state = options.state ? cloneState(options.state) : createInitialState(config);
  const rng = new SeededRng(options.seed);
  const durationMs = Math.round(options.hours * MS_PER_HOUR);
  const elapsedMs = advanceSimulation(config, state, mode, durationMs, rng, floors);

  const floorCount = config.tier.floorCount;
  const floorCleared = state.floorCleared;
  let stoppedAtGate: number | null = null;
  let stoppedAtUnwinnable: number | null = null;
  let stoppedAtTierGate = false;
  if (floorCleared >= floorCount) {
    stoppedAtTierGate = true;
  } else {
    const nextFloor = floorCleared + 1;
    if (mode === "idle" && isGateFloor(config, nextFloor)) {
      stoppedAtGate = nextFloor;
    } else {
      const nextWinnable = mode === "idle" ? floors[nextFloor - 1].idleWinnable : floors[nextFloor - 1].activeWinnable;
      if (!nextWinnable) stoppedAtUnwinnable = nextFloor;
    }
  }

  const elapsedHours = elapsedMs / MS_PER_HOUR;
  return {
    mode,
    requestedHours: options.hours,
    elapsedMs,
    elapsedHours,
    floorCleared,
    totalClears: state.totalClears,
    clearsByFloor: state.clearsByFloor,
    gold: state.gold,
    emberShards: state.emberShards,
    goldPerHour: elapsedHours > 0 ? state.gold / elapsedHours : 0,
    emberShardsPerHour: elapsedHours > 0 ? state.emberShards / elapsedHours : 0,
    stoppedAtGate,
    stoppedAtUnwinnable,
    stoppedAtTierGate,
  };
}

function simulateOfflineWithFloors(
  config: BalanceConfig,
  floors: readonly FloorEvaluation[],
  options: SimulationOptions,
): OfflineResult {
  const capHours = config.idle.offlineCapHours;
  const appliedHours = Math.min(options.hours, capHours);
  const result = simulateModeWithFloors(config, floors, "idle", {
    hours: appliedHours,
    seed: options.seed,
    state: options.state,
  });
  return {
    ...result,
    requestedHours: options.hours,
    appliedHours,
    capHours,
    capped: options.hours > capHours,
  };
}

export function simulateIdle(config: BalanceConfig, options: SimulationOptions): SimulationResult {
  assertValidBalanceConfig(config);
  validateSimulationOptions(options);
  return simulateModeWithFloors(config, evaluateFloors(config), "idle", options);
}

export function simulateOffline(config: BalanceConfig, options: SimulationOptions): OfflineResult {
  assertValidBalanceConfig(config);
  validateSimulationOptions(options);
  return simulateOfflineWithFloors(config, evaluateFloors(config), options);
}

export function simulateActive(config: BalanceConfig, options: SimulationOptions): SimulationResult {
  assertValidBalanceConfig(config);
  validateSimulationOptions(options);
  return simulateModeWithFloors(config, evaluateFloors(config), "active", options);
}

export function evaluateEconomy(config: BalanceConfig, floors: readonly FloorEvaluation[]): EconomyReport {
  const upgrade = config.economy.upgrade;
  const reference = floors[upgrade.referenceFloor - 1];
  const offlineCapHours = config.idle.offlineCapHours;
  const activeMinutes = config.economy.session.activeMinutes;

  const offlineGoldPerSession = reference.expectedGoldPerHourIdle * offlineCapHours;
  const activeGoldPerSession = reference.expectedGoldPerHourActive * (activeMinutes / 60);
  const goldPerSession = offlineGoldPerSession + activeGoldPerSession;

  const ranks: UpgradeRankReport[] = [];
  for (let rank = 1; rank <= upgrade.ranksPerTier; rank += 1) {
    const goldCost = Math.max(1, Math.round(upgrade.baseGoldCost * Math.pow(upgrade.costGrowthPerRank, rank - 1)));
    const sessionsPerUpgrade =
      goldPerSession > 0 && Number.isFinite(goldPerSession) ? goldCost / goldPerSession : null;
    ranks.push({ rank, goldCost, sessionsPerUpgrade });
  }
  const upgradeGoldCost = ranks[0].goldCost;
  const sessionsPerUpgrade =
    goldPerSession > 0 && Number.isFinite(goldPerSession) ? upgradeGoldCost / goldPerSession : null;
  const targetSessionsMin = upgrade.targetSessionsMin;
  const targetSessionsMax = upgrade.targetSessionsMax;
  const upgradeTargetReachable =
    sessionsPerUpgrade !== null &&
    Number.isFinite(sessionsPerUpgrade) &&
    sessionsPerUpgrade >= targetSessionsMin &&
    sessionsPerUpgrade <= targetSessionsMax;

  const issues: string[] = [];
  if (!(goldPerSession > 0) || !Number.isFinite(goldPerSession)) {
    issues.push(`reference floor ${reference.floor} yields no finite session gold`);
  }
  if (sessionsPerUpgrade === null) {
    issues.push("sessionsPerUpgrade unavailable: zero session gold");
  } else if (!Number.isFinite(sessionsPerUpgrade)) {
    issues.push(`upgrade cadence is not finite (${String(sessionsPerUpgrade)} sessions)`);
  } else if (sessionsPerUpgrade < targetSessionsMin) {
    issues.push(
      `upgrade cadence ${sessionsPerUpgrade.toFixed(2)} sessions is below target ${targetSessionsMin}-${targetSessionsMax} (upgrade too cheap)`,
    );
  } else if (sessionsPerUpgrade > targetSessionsMax) {
    issues.push(
      `upgrade cadence ${sessionsPerUpgrade.toFixed(2)} sessions exceeds target ${targetSessionsMin}-${targetSessionsMax} (not reachable in target sessions)`,
    );
  }

  return {
    referenceFloor: reference.floor,
    referenceFloorKind: reference.kind,
    offlineCapHours,
    activeMinutesPerSession: activeMinutes,
    offlineGoldPerSession,
    activeGoldPerSession,
    goldPerSession,
    upgradeGoldCost,
    sessionsPerUpgrade,
    targetSessionsMin,
    targetSessionsMax,
    upgradeTargetReachable,
    ranks,
    issues,
  };
}

function collectSanityIssues(value: unknown, path: string, issues: string[]): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      issues.push(`${path} is not finite (${String(value)})`);
    } else if (value < 0) {
      issues.push(`${path} is negative (${value})`);
    } else if (value > MAX_SAFE) {
      issues.push(`${path} exceeds safe numeric range (${value})`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectSanityIssues(item, `${path}[${index}]`, issues));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      collectSanityIssues(nested, path ? `${path}.${key}` : key, issues);
    }
  }
}

export function runBalanceSimulation(config: BalanceConfig, options: SimulationOptions): BalanceSimulationReport {
  assertValidBalanceConfig(config);
  validateSimulationOptions(options);

  const floors = evaluateFloors(config);
  const idle = simulateModeWithFloors(config, floors, "idle", options);
  const offline = simulateOfflineWithFloors(config, floors, options);
  const active = simulateModeWithFloors(config, floors, "active", options);
  const economy = evaluateEconomy(config, floors);

  const unwinnableFloors = floors.filter((floor) => floor.unwinnable).map((floor) => floor.floor);
  const idleUnwinnableFloors = floors.filter((floor) => !floor.idleWinnable).map((floor) => floor.floor);

  const payload = {
    schemaVersion: BALANCE_CONFIG_SCHEMA_VERSION,
    configVersion: config.configVersion,
    seed: options.seed,
    hours: options.hours,
    tier: config.tier,
    gates: { eliteFloor: config.tier.eliteFloor, bossFloor: config.tier.bossFloor },
    floors,
    idle,
    offline,
    active,
    unwinnableFloors,
    idleUnwinnableFloors,
    economy,
  };

  const sanityIssues: string[] = [];
  collectSanityIssues(payload, "", sanityIssues);
  const sanity: SanityReport = { ok: sanityIssues.length === 0, issues: sanityIssues };
  const ok = sanity.ok && economy.upgradeTargetReachable && unwinnableFloors.length === 0;

  return { ...payload, sanity, ok };
}
