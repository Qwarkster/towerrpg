import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  TIER1_BALANCE_CONFIG,
  TIER1_CONFIG_VERSION,
  assertValidBalanceConfig,
  validateBalanceConfig,
} from "../src/game/balance/config.ts";
import {
  advanceSimulation,
  createInitialState,
  evaluateFloor,
  evaluateFloors,
  runBalanceSimulation,
  simulateActive,
  simulateIdle,
  simulateOffline,
} from "../src/game/balance/simulator.ts";
import { SeededRng } from "../src/game/balance/rng.ts";
import { MAX_ACTIVE_CLEAR_RATE_MULTIPLIER } from "../src/game/balance/types.ts";

const BASE = TIER1_BALANCE_CONFIG;
const MS_PER_HOUR = 3_600_000;

function withNested(overrides) {
  return {
    ...BASE,
    ...overrides,
  };
}

function assertFiniteNonNegative(value, path = "report") {
  if (typeof value === "number") {
    assert.ok(Number.isFinite(value), `${path} is not finite: ${value}`);
    assert.ok(value >= 0, `${path} is negative: ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertFiniteNonNegative(item, `${path}[${index}]`));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, nested] of Object.entries(value)) assertFiniteNonNegative(nested, `${path}.${key}`);
  }
}

test("Tier 1 config is versioned and passes schema validation", () => {
  assert.equal(BASE.schemaVersion, 1);
  assert.equal(BASE.configVersion, TIER1_CONFIG_VERSION);
  assert.equal(BASE.tier.floorCount, 10);
  assert.equal(BASE.tier.eliteFloor, 5);
  assert.equal(BASE.tier.bossFloor, 10);
  assert.equal(BASE.idle.offlineCapHours, 8);
  assert.equal(BASE.active.clearRateMultiplierCap, MAX_ACTIVE_CLEAR_RATE_MULTIPLIER);
  assert.equal(MAX_ACTIVE_CLEAR_RATE_MULTIPLIER, 2.5);
  assert.ok(BASE.active.clearRateMultiplier > 0 && BASE.active.clearRateMultiplier <= BASE.active.clearRateMultiplierCap);
  const result = validateBalanceConfig(BASE);
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.deepEqual(result.errors, []);
  assert.doesNotThrow(() => assertValidBalanceConfig(BASE));
});

test("config schema validation rejects malformed configs with paths", () => {
  const cases = [
    ["non-object", null],
    ["array", []],
    ["schema version", withNested({ schemaVersion: 2 })],
    ["empty configVersion", withNested({ configVersion: "" })],
    ["active multiplier above cap", withNested({ active: { ...BASE.active, clearRateMultiplier: 2.6 } })],
    ["active cap above 2.5", withNested({ active: { ...BASE.active, clearRateMultiplierCap: 3 } })],
    ["floor count below 2", withNested({ tier: { ...BASE.tier, floorCount: 1 } })],
    ["elite floor equals boss floor", withNested({ tier: { ...BASE.tier, eliteFloor: 10, bossFloor: 10 } })],
    ["boss floor beyond floor count", withNested({ tier: { ...BASE.tier, bossFloor: 11 } })],
    ["elite floor 1", withNested({ tier: { ...BASE.tier, eliteFloor: 1 } })],
    ["offline cap zero", withNested({ idle: { offlineCapHours: 0 } })],
    ["negative enemy hp", withNested({ combat: { ...BASE.combat, enemy: { ...BASE.combat.enemy, baseHp: -1 } } })],
    ["zero player attack interval", withNested({ combat: { ...BASE.combat, player: { ...BASE.combat.player, attackIntervalMs: 0 } } })],
    ["elite damage multiplier zero", withNested({ combat: { ...BASE.combat, enemy: { ...BASE.combat.enemy, elite: { ...BASE.combat.enemy.elite, damageMultiplier: 0 } } } })],
    ["inverted gold variance", withNested({ economy: { ...BASE.economy, gold: { ...BASE.economy.gold, varianceMin: 1.2, varianceMax: 1.1 } } })],
    ["shard drop chance above 1", withNested({ economy: { ...BASE.economy, emberShards: { ...BASE.economy.emberShards, baseDropChance: 1.5 } } })],
    ["upgrade reference floor out of range", withNested({ economy: { ...BASE.economy, upgrade: { ...BASE.economy.upgrade, referenceFloor: 11 } } })],
    ["upgrade base cost zero", withNested({ economy: { ...BASE.economy, upgrade: { ...BASE.economy.upgrade, baseGoldCost: 0 } } })],
    ["upgrade rank count zero", withNested({ economy: { ...BASE.economy, upgrade: { ...BASE.economy.upgrade, ranksPerTier: 0 } } })],
    ["negative active minutes", withNested({ economy: { ...BASE.economy, session: { activeMinutes: -1 } } })],
    ["missing economy", withNested({ economy: null })],
  ];
  for (const [label, config] of cases) {
    const result = validateBalanceConfig(config);
    assert.equal(result.ok, false, `${label} should be rejected`);
    assert.ok(result.errors.length > 0, `${label} should explain the error`);
  }
  assert.throws(() => runBalanceSimulation(withNested({ schemaVersion: 2 }), { hours: 1, seed: 1 }), /invalid balance config/);
  assert.throws(() => simulateIdle(BASE, { hours: -1, seed: 1 }), /hours/);
  assert.throws(() => simulateIdle(BASE, { hours: 1, seed: 1.5 }), /seed/);
  assert.throws(() => simulateIdle(BASE, { hours: 1, seed: Number.NaN }), /seed/);
});

test("seeded RNG and simulation reports are deterministic per seed and differ across seeds", () => {
  assert.equal(new SeededRng(42).next(), new SeededRng(42).next());
  const rngA = new SeededRng(42);
  const rngB = new SeededRng(42);
  const rngC = new SeededRng(43);
  const valuesA = Array.from({ length: 8 }, () => rngA.next());
  const valuesB = Array.from({ length: 8 }, () => rngB.next());
  const valuesC = Array.from({ length: 8 }, () => rngC.next());
  assert.deepEqual(valuesA, valuesB);
  assert.notDeepEqual(valuesA, valuesC);
  assert.ok(valuesA.every((value) => value >= 0 && value < 1));
  assert.throws(() => new SeededRng(-1));
  assert.throws(() => new SeededRng(1.5));

  const first = runBalanceSimulation(BASE, { hours: 8, seed: 1 });
  const second = runBalanceSimulation(BASE, { hours: 8, seed: 1 });
  const otherSeed = runBalanceSimulation(BASE, { hours: 8, seed: 2 });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.notDeepEqual(first, otherSeed);
  assert.notEqual(JSON.stringify(first), JSON.stringify(otherSeed));
  assert.ok(
    first.idle.gold !== otherSeed.idle.gold ||
      first.idle.emberShards !== otherSeed.idle.emberShards ||
      first.active.gold !== otherSeed.active.gold,
    "different seeds should change simulated reward rolls",
  );
  assert.deepEqual(first.economy, otherSeed.economy);
});

test("idle progression stops before the elite gate and before the boss/tier gate", () => {
  const freshIdle = simulateIdle(BASE, { hours: 8, seed: 1 });
  assert.equal(freshIdle.floorCleared, 4);
  assert.equal(freshIdle.stoppedAtGate, 5);
  assert.equal(freshIdle.stoppedAtTierGate, false);
  assert.equal(freshIdle.stoppedAtUnwinnable, null);
  assert.equal(freshIdle.clearsByFloor[4], 0, "idle must not clear the elite gate at floor 5");
  assert.ok(freshIdle.clearsByFloor[3] > 0, "idle farms the last open floor before the gate");

  const afterElite = simulateIdle(BASE, { hours: 8, seed: 1, state: createInitialState(BASE, { floorCleared: 5 }) });
  assert.equal(afterElite.floorCleared, 9);
  assert.equal(afterElite.stoppedAtGate, 10);
  assert.equal(afterElite.clearsByFloor[9], 0, "idle must not clear the boss gate at floor 10");
  for (let floor = 6; floor <= 9; floor += 1) assert.ok(afterElite.clearsByFloor[floor - 1] > 0, `floor ${floor} should be farmed`);

  const beforeBoss = simulateIdle(BASE, { hours: 8, seed: 1, state: createInitialState(BASE, { floorCleared: 9 }) });
  assert.equal(beforeBoss.floorCleared, 9);
  assert.equal(beforeBoss.stoppedAtGate, 10);
  assert.equal(beforeBoss.clearsByFloor[9], 0);
  assert.ok(beforeBoss.clearsByFloor[8] > 0);

  const active = simulateActive(BASE, { hours: 8, seed: 1 });
  assert.equal(active.floorCleared, 10);
  assert.equal(active.stoppedAtTierGate, true);
  assert.equal(active.stoppedAtGate, null);
  assert.equal(active.stoppedAtUnwinnable, null);
  for (let floor = 1; floor <= 10; floor += 1) {
    assert.ok(active.clearsByFloor[floor - 1] > 0, `active should clear and farm floor ${floor}`);
  }
  assert.equal(active.clearsByFloor.length, 10, "Tier 1 has no floor beyond the tier gate");
});

test("offline progression caps at 8 hours and matches live idle progression", () => {
  const offline24 = simulateOffline(BASE, { hours: 24, seed: 5 });
  const idle8 = simulateIdle(BASE, { hours: 8, seed: 5 });
  assert.equal(offline24.capped, true);
  assert.equal(offline24.requestedHours, 24);
  assert.equal(offline24.appliedHours, 8);
  assert.equal(offline24.capHours, 8);
  assert.equal(offline24.mode, "idle");
  assert.equal(offline24.elapsedMs, idle8.elapsedMs);
  assert.equal(offline24.elapsedHours, 8);
  assert.equal(offline24.floorCleared, idle8.floorCleared);
  assert.equal(offline24.totalClears, idle8.totalClears);
  assert.deepEqual(offline24.clearsByFloor, idle8.clearsByFloor);
  assert.equal(offline24.gold, idle8.gold);
  assert.equal(offline24.emberShards, idle8.emberShards);
  assert.equal(offline24.goldPerHour, idle8.goldPerHour);
  assert.equal(offline24.emberShardsPerHour, idle8.emberShardsPerHour);
  assert.equal(offline24.stoppedAtGate, idle8.stoppedAtGate);
  assert.equal(offline24.stoppedAtUnwinnable, idle8.stoppedAtUnwinnable);
  assert.equal(offline24.stoppedAtTierGate, idle8.stoppedAtTierGate);

  const offline3 = simulateOffline(BASE, { hours: 3, seed: 5 });
  const idle3 = simulateIdle(BASE, { hours: 3, seed: 5 });
  assert.equal(offline3.capped, false);
  assert.equal(offline3.appliedHours, 3);
  assert.equal(offline3.gold, idle3.gold);
  assert.equal(offline3.totalClears, idle3.totalClears);
  assert.equal(offline3.elapsedMs, 3 * MS_PER_HOUR);

  const offline0 = simulateOffline(BASE, { hours: 0, seed: 5 });
  assert.equal(offline0.capped, false);
  assert.equal(offline0.appliedHours, 0);
  assert.equal(offline0.gold, 0);
  assert.equal(offline0.emberShards, 0);
  assert.equal(offline0.elapsedMs, 0);
});

test("chunked live idle stepping is identical to a single offline/live calculation", () => {
  const floors = evaluateFloors(BASE);
  const singleState = createInitialState(BASE);
  const chunkedState = createInitialState(BASE);
  const singleRng = new SeededRng(9);
  const chunkedRng = new SeededRng(9);

  const singleElapsed = advanceSimulation(BASE, singleState, "idle", 8 * MS_PER_HOUR, singleRng, floors);
  let chunkedElapsed = 0;
  const chunkMs = 60_000;
  for (let index = 0; index < 8 * 60; index += 1) {
    chunkedElapsed += advanceSimulation(BASE, chunkedState, "idle", chunkMs, chunkedRng, floors);
  }
  assert.equal(chunkedElapsed, singleElapsed);
  assert.deepEqual(chunkedState, singleState);

  const report = simulateIdle(BASE, { hours: 8, seed: 9 });
  assert.equal(report.gold, singleState.gold);
  assert.equal(report.emberShards, singleState.emberShards);
  assert.equal(report.totalClears, singleState.totalClears);
  assert.deepEqual(report.clearsByFloor, singleState.clearsByFloor);
  assert.equal(report.elapsedMs, singleElapsed);
});

test("active clear rate is capped at <= 2.5x idle clear rate", () => {
  const floors = evaluateFloors(BASE);
  for (const floor of floors) {
    assert.ok(floor.idleClearRatePerHour > 0);
    assert.ok(floor.activeClearRatePerHour > floor.idleClearRatePerHour, `floor ${floor.floor} active speedup`);
    assert.ok(floor.activeRateRatio <= 2.5 + 1e-9, `floor ${floor.floor} ratio ${floor.activeRateRatio}`);
    assert.ok(floor.activeClearRatePerHour <= 2.5 * floor.idleClearRatePerHour + 1e-9);
    assert.ok(floor.activeRateRatio <= BASE.active.clearRateMultiplier + 1e-9);
  }

  const cappedConfig = withNested({ active: { ...BASE.active, clearRateMultiplier: 2.5 } });
  assert.equal(validateBalanceConfig(cappedConfig).ok, true);
  for (const floor of evaluateFloors(cappedConfig)) {
    assert.ok(floor.activeRateRatio <= 2.5 + 1e-9);
    assert.ok(floor.activeClearRatePerHour <= 2.5 * floor.idleClearRatePerHour + 1e-9);
  }
  assert.ok(Math.max(...evaluateFloors(cappedConfig).map((floor) => floor.activeRateRatio)) > 2.4);
});

test("unwinnable-floor detection reports idle-only and fully unwinnable floors", () => {
  const defaultFloors = evaluateFloors(BASE);
  for (let floor = 1; floor <= 9; floor += 1) {
    const evaluation = defaultFloors[floor - 1];
    assert.equal(evaluation.idleWinnable, true, `floor ${floor} should be idle-winnable`);
    assert.equal(evaluation.activeWinnable, true, `floor ${floor} should be active-winnable`);
    assert.equal(evaluation.unwinnable, false);
  }
  const boss = defaultFloors[9];
  assert.equal(boss.kind, "boss");
  assert.equal(boss.isGate, true);
  assert.equal(boss.idleWinnable, false);
  assert.equal(boss.activeWinnable, true);
  assert.equal(boss.unwinnable, false);

  const defaultReport = runBalanceSimulation(BASE, { hours: 24, seed: 1 });
  assert.deepEqual(defaultReport.unwinnableFloors, []);
  assert.deepEqual(defaultReport.idleUnwinnableFloors, [10]);
  assert.equal(defaultReport.ok, true);

  const lethal = withNested({
    combat: {
      ...BASE.combat,
      enemy: { ...BASE.combat.enemy, baseDamage: 120, damageGrowthPerFloor: 1.3 },
    },
  });
  assert.equal(validateBalanceConfig(lethal).ok, true);
  const lethalFloors = evaluateFloors(lethal);
  const firstUnwinnable = lethalFloors.find((floor) => floor.unwinnable);
  assert.ok(firstUnwinnable, "lethal config should produce an unwinnable floor");
  assert.equal(firstUnwinnable.floor, 4);
  assert.equal(firstUnwinnable.activeWinnable, false);
  assert.equal(evaluateFloor(lethal, 4).unwinnable, true);
  assert.ok(lethalFloors.slice(0, 3).every((floor) => floor.activeWinnable));

  const lethalReport = runBalanceSimulation(lethal, { hours: 8, seed: 1 });
  assert.ok(lethalReport.unwinnableFloors.includes(4));
  assert.equal(lethalReport.ok, false);
  assert.equal(lethalReport.active.floorCleared, 3);
  assert.equal(lethalReport.active.stoppedAtUnwinnable, 4);
  assert.equal(lethalReport.active.clearsByFloor[3], 0);
  assert.ok(lethalReport.sanity.ok);

  const overflow = withNested({
    combat: {
      ...BASE.combat,
      enemy: { ...BASE.combat.enemy, baseHp: 1e308, hpGrowthPerFloor: 10 },
    },
  });
  assert.equal(validateBalanceConfig(overflow).ok, true);
  const overflowReport = runBalanceSimulation(overflow, { hours: 1, seed: 1 });
  assert.equal(overflowReport.sanity.ok, false);
  assert.ok(overflowReport.sanity.issues.length > 0);
  assert.ok(overflowReport.sanity.issues.some((issue) => /not finite|exceeds safe/.test(issue)));
  assert.equal(overflowReport.ok, false);
});

test("economy sanity reports upgrade cadence and flags unreachable targets", () => {
  const report = runBalanceSimulation(BASE, { hours: 24, seed: 1 });
  assert.equal(report.economy.referenceFloor, 4);
  assert.ok(report.economy.goldPerSession > 0);
  assert.ok(report.economy.offlineGoldPerSession > report.economy.activeGoldPerSession);
  assert.ok(report.economy.sessionsPerUpgrade !== null);
  assert.ok(report.economy.sessionsPerUpgrade >= 2 && report.economy.sessionsPerUpgrade <= 3);
  assert.equal(report.economy.upgradeTargetReachable, true);
  assert.deepEqual(report.economy.issues, []);
  assert.equal(report.economy.ranks.length, BASE.economy.upgrade.ranksPerTier);
  assert.equal(report.economy.ranks[0].goldCost, report.economy.upgradeGoldCost);

  const expensive = withNested({
    economy: { ...BASE.economy, upgrade: { ...BASE.economy.upgrade, baseGoldCost: 1_000_000_000 } },
  });
  const expensiveReport = runBalanceSimulation(expensive, { hours: 8, seed: 1 });
  assert.equal(expensiveReport.economy.upgradeTargetReachable, false);
  assert.ok(expensiveReport.economy.sessionsPerUpgrade > 3);
  assert.ok(expensiveReport.economy.issues.some((issue) => /exceeds target/.test(issue)));
  assert.equal(expensiveReport.sanity.ok, true);
  assert.equal(expensiveReport.ok, false);

  const cheap = withNested({
    economy: { ...BASE.economy, upgrade: { ...BASE.economy.upgrade, baseGoldCost: 1 } },
  });
  const cheapReport = runBalanceSimulation(cheap, { hours: 8, seed: 1 });
  assert.equal(cheapReport.economy.upgradeTargetReachable, false);
  assert.ok(cheapReport.economy.sessionsPerUpgrade < 2);
  assert.ok(cheapReport.economy.issues.some((issue) => /below target/.test(issue)));
  assert.equal(cheapReport.ok, false);
});

test("default report and 1000-hour soak stay finite, non-negative and bounded", () => {
  const report = runBalanceSimulation(BASE, { hours: 24, seed: 1 });
  assertFiniteNonNegative(report);

  const startedAt = performance.now();
  const soak = runBalanceSimulation(BASE, { hours: 1000, seed: 1 });
  const elapsedMs = performance.now() - startedAt;
  assertFiniteNonNegative(soak);
  assert.equal(soak.ok, true);
  assert.equal(soak.idle.floorCleared, 4);
  assert.equal(soak.offline.appliedHours, 8);
  assert.equal(soak.active.floorCleared, 10);
  assert.equal(soak.active.stoppedAtTierGate, true);
  assert.deepEqual(soak.unwinnableFloors, []);
  assert.equal(soak.sanity.ok, true);
  assert.equal(soak.economy.upgradeTargetReachable, true);
  assert.ok(soak.idle.gold > report.idle.gold);
  assert.ok(soak.active.gold > soak.idle.gold);
  assert.ok(elapsedMs < 5000, `1000h soak took ${elapsedMs.toFixed(0)} ms`);
});

test("npm run sim:balance script prints the JSON report", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "scripts/balance-sim.mjs", "--hours", "1", "--seed", "3"], {
    cwd: root,
    encoding: "utf8",
  });
  const report = JSON.parse(stdout);
  assert.equal(report.seed, 3);
  assert.equal(report.hours, 1);
  assert.equal(report.configVersion, TIER1_CONFIG_VERSION);
  assert.equal(report.offline.capHours, 8);
  assert.equal(report.offline.appliedHours, 1);
  assert.equal(report.offline.capped, false);
  assert.equal(report.ok, true);
});
