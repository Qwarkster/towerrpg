import { BALANCE_CONFIG_SCHEMA_VERSION, MAX_ACTIVE_CLEAR_RATE_MULTIPLIER } from "./types";
import type { BalanceConfig } from "./types";

export const TIER1_CONFIG_VERSION = "tier1-v1";

/**
 * Tier 1 ("Crypt and dungeon base") balance starting point. Values are data-driven and
 * versioned: tuner edits bump `configVersion`; schema changes bump `schemaVersion`.
 */
export const TIER1_BALANCE_CONFIG: BalanceConfig = {
  schemaVersion: BALANCE_CONFIG_SCHEMA_VERSION,
  configVersion: TIER1_CONFIG_VERSION,
  tier: {
    id: 1,
    name: "Crypt and dungeon base",
    floorCount: 10,
    eliteFloor: 5,
    bossFloor: 10,
  },
  idle: {
    offlineCapHours: 8,
  },
  active: {
    clearRateMultiplier: 2.25,
    clearRateMultiplierCap: MAX_ACTIVE_CLEAR_RATE_MULTIPLIER,
  },
  combat: {
    player: {
      maxHp: 1000,
      attackDamage: 25,
      attackIntervalMs: 1000,
    },
    enemy: {
      baseHp: 300,
      hpGrowthPerFloor: 1.18,
      baseDamage: 15,
      damageGrowthPerFloor: 1.08,
      attackIntervalMs: 2000,
      approachMs: 4000,
      elite: { hpMultiplier: 2.0, damageMultiplier: 1.25 },
      boss: { hpMultiplier: 2.0, damageMultiplier: 1.1 },
    },
  },
  economy: {
    gold: {
      basePerClear: 20,
      growthPerFloor: 1.16,
      eliteMultiplier: 2,
      bossMultiplier: 5,
      varianceMin: 0.9,
      varianceMax: 1.1,
    },
    emberShards: {
      baseDropChance: 0.05,
      baseAmount: 1,
      eliteDropChance: 1,
      eliteAmount: 3,
      bossDropChance: 1,
      bossAmount: 12,
    },
    upgrade: {
      baseGoldCost: 90000,
      costGrowthPerRank: 1.8,
      ranksPerTier: 5,
      referenceFloor: 4,
      targetSessionsMin: 2,
      targetSessionsMax: 3,
    },
    session: {
      activeMinutes: 5,
    },
  },
};

export interface ConfigValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

type UnknownRecord = Record<string, unknown>;

interface NumberRule {
  readonly integer?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly exclusiveMin?: number;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRecord(parent: UnknownRecord, key: string, path: string, errors: string[]): UnknownRecord | null {
  const value = parent[key];
  const full = `${path}.${key}`;
  if (!isRecord(value)) {
    errors.push(`${full} must be an object`);
    return null;
  }
  return value;
}

function readNumber(parent: UnknownRecord, key: string, path: string, errors: string[], rule: NumberRule = {}): number | null {
  const value = parent[key];
  const full = `${path}.${key}`;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push(`${full} must be a finite number`);
    return null;
  }
  if (rule.integer && !Number.isInteger(value)) {
    errors.push(`${full} must be an integer`);
    return null;
  }
  if (rule.min !== undefined && value < rule.min) {
    errors.push(`${full} must be >= ${rule.min}`);
    return null;
  }
  if (rule.exclusiveMin !== undefined && value <= rule.exclusiveMin) {
    errors.push(`${full} must be > ${rule.exclusiveMin}`);
    return null;
  }
  if (rule.max !== undefined && value > rule.max) {
    errors.push(`${full} must be <= ${rule.max}`);
    return null;
  }
  return value;
}

function readString(parent: UnknownRecord, key: string, path: string, errors: string[]): string | null {
  const value = parent[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    errors.push(`${path}.${key} must be a non-empty string`);
    return null;
  }
  return value;
}

function validateTier(root: UnknownRecord, errors: string[]): void {
  const tier = readRecord(root, "tier", "config", errors);
  if (!tier) return;
  readNumber(tier, "id", "config.tier", errors, { integer: true, min: 1 });
  readString(tier, "name", "config.tier", errors);
  const floorCount = readNumber(tier, "floorCount", "config.tier", errors, { integer: true, min: 2 });
  const eliteFloor = readNumber(tier, "eliteFloor", "config.tier", errors, { integer: true, min: 1 });
  const bossFloor = readNumber(tier, "bossFloor", "config.tier", errors, { integer: true, min: 1 });
  if (floorCount !== null) {
    if (eliteFloor !== null && eliteFloor < 2) errors.push("config.tier.eliteFloor must be >= 2 (floor 1 cannot be a gate)");
    if (eliteFloor !== null && eliteFloor > floorCount) errors.push("config.tier.eliteFloor must be <= floorCount");
    if (bossFloor !== null && bossFloor > floorCount) errors.push("config.tier.bossFloor must be <= floorCount");
    if (eliteFloor !== null && bossFloor !== null && eliteFloor >= bossFloor) {
      errors.push("config.tier.eliteFloor must be < bossFloor");
    }
  }
}

function validateActive(root: UnknownRecord, errors: string[]): void {
  const active = readRecord(root, "active", "config", errors);
  if (!active) return;
  const cap = readNumber(active, "clearRateMultiplierCap", "config.active", errors, {
    exclusiveMin: 0,
    max: MAX_ACTIVE_CLEAR_RATE_MULTIPLIER,
  });
  const multiplier = readNumber(active, "clearRateMultiplier", "config.active", errors, { exclusiveMin: 0 });
  if (cap !== null && multiplier !== null && multiplier > cap) {
    errors.push("config.active.clearRateMultiplier must be <= clearRateMultiplierCap");
  }
}

function validateCombat(root: UnknownRecord, errors: string[]): void {
  const combat = readRecord(root, "combat", "config", errors);
  if (!combat) return;
  const player = readRecord(combat, "player", "config.combat", errors);
  if (player) {
    readNumber(player, "maxHp", "config.combat.player", errors, { exclusiveMin: 0 });
    readNumber(player, "attackDamage", "config.combat.player", errors, { exclusiveMin: 0 });
    readNumber(player, "attackIntervalMs", "config.combat.player", errors, { exclusiveMin: 0 });
  }
  const enemy = readRecord(combat, "enemy", "config.combat", errors);
  if (!enemy) return;
  readNumber(enemy, "baseHp", "config.combat.enemy", errors, { exclusiveMin: 0 });
  readNumber(enemy, "hpGrowthPerFloor", "config.combat.enemy", errors, { exclusiveMin: 0 });
  readNumber(enemy, "baseDamage", "config.combat.enemy", errors, { exclusiveMin: 0 });
  readNumber(enemy, "damageGrowthPerFloor", "config.combat.enemy", errors, { exclusiveMin: 0 });
  readNumber(enemy, "attackIntervalMs", "config.combat.enemy", errors, { exclusiveMin: 0 });
  readNumber(enemy, "approachMs", "config.combat.enemy", errors, { min: 0 });
  const elite = readRecord(enemy, "elite", "config.combat.enemy", errors);
  if (elite) {
    readNumber(elite, "hpMultiplier", "config.combat.enemy.elite", errors, { exclusiveMin: 0 });
    readNumber(elite, "damageMultiplier", "config.combat.enemy.elite", errors, { exclusiveMin: 0 });
  }
  const boss = readRecord(enemy, "boss", "config.combat.enemy", errors);
  if (boss) {
    readNumber(boss, "hpMultiplier", "config.combat.enemy.boss", errors, { exclusiveMin: 0 });
    readNumber(boss, "damageMultiplier", "config.combat.enemy.boss", errors, { exclusiveMin: 0 });
  }
}

function validateEconomy(root: UnknownRecord, errors: string[]): void {
  const economy = readRecord(root, "economy", "config", errors);
  if (!economy) return;
  const gold = readRecord(economy, "gold", "config.economy", errors);
  if (gold) {
    readNumber(gold, "basePerClear", "config.economy.gold", errors, { min: 0 });
    readNumber(gold, "growthPerFloor", "config.economy.gold", errors, { exclusiveMin: 0 });
    readNumber(gold, "eliteMultiplier", "config.economy.gold", errors, { min: 0 });
    readNumber(gold, "bossMultiplier", "config.economy.gold", errors, { min: 0 });
    const varianceMin = readNumber(gold, "varianceMin", "config.economy.gold", errors, { min: 0 });
    const varianceMax = readNumber(gold, "varianceMax", "config.economy.gold", errors, { min: 0 });
    if (varianceMin !== null && varianceMax !== null && varianceMax < varianceMin) {
      errors.push("config.economy.gold.varianceMax must be >= varianceMin");
    }
  }
  const shards = readRecord(economy, "emberShards", "config.economy", errors);
  if (shards) {
    readNumber(shards, "baseDropChance", "config.economy.emberShards", errors, { min: 0, max: 1 });
    readNumber(shards, "eliteDropChance", "config.economy.emberShards", errors, { min: 0, max: 1 });
    readNumber(shards, "bossDropChance", "config.economy.emberShards", errors, { min: 0, max: 1 });
    readNumber(shards, "baseAmount", "config.economy.emberShards", errors, { integer: true, min: 0 });
    readNumber(shards, "eliteAmount", "config.economy.emberShards", errors, { integer: true, min: 0 });
    readNumber(shards, "bossAmount", "config.economy.emberShards", errors, { integer: true, min: 0 });
  }
  const upgrade = readRecord(economy, "upgrade", "config.economy", errors);
  if (upgrade) {
    readNumber(upgrade, "baseGoldCost", "config.economy.upgrade", errors, { min: 1 });
    readNumber(upgrade, "costGrowthPerRank", "config.economy.upgrade", errors, { exclusiveMin: 0 });
    readNumber(upgrade, "ranksPerTier", "config.economy.upgrade", errors, { integer: true, min: 1 });
    const targetMin = readNumber(upgrade, "targetSessionsMin", "config.economy.upgrade", errors, { exclusiveMin: 0 });
    const targetMax = readNumber(upgrade, "targetSessionsMax", "config.economy.upgrade", errors, { exclusiveMin: 0 });
    if (targetMin !== null && targetMax !== null && targetMax < targetMin) {
      errors.push("config.economy.upgrade.targetSessionsMax must be >= targetSessionsMin");
    }
  }
  const session = readRecord(economy, "session", "config.economy", errors);
  if (session) {
    readNumber(session, "activeMinutes", "config.economy.session", errors, { min: 0 });
  }
}

/**
 * Validates an untrusted config object against schema version 1. Returns every issue found
 * instead of throwing so tuners can fix a draft config in one pass.
 */
export function validateBalanceConfig(input: unknown): ConfigValidationResult {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["config must be an object"] };
  const root = input;
  const schemaVersion = readNumber(root, "schemaVersion", "config", errors, { integer: true, min: BALANCE_CONFIG_SCHEMA_VERSION });
  if (schemaVersion !== null && schemaVersion !== BALANCE_CONFIG_SCHEMA_VERSION) {
    errors.push(`config.schemaVersion must be ${BALANCE_CONFIG_SCHEMA_VERSION}`);
  }
  readString(root, "configVersion", "config", errors);
  validateTier(root, errors);
  const idle = readRecord(root, "idle", "config", errors);
  if (idle) readNumber(idle, "offlineCapHours", "config.idle", errors, { exclusiveMin: 0 });
  validateActive(root, errors);
  validateCombat(root, errors);
  validateEconomy(root, errors);

  // The upgrade reference floor must exist in the tier; checked here because tier/economy are separate sections.
  if (isRecord(root.tier) && isRecord(root.economy) && isRecord(root.economy.upgrade)) {
    const floorCount = root.tier.floorCount;
    const referenceFloor = root.economy.upgrade.referenceFloor;
    if (typeof referenceFloor !== "number" || !Number.isFinite(referenceFloor)) {
      errors.push("config.economy.upgrade.referenceFloor must be a finite number");
    } else if (!Number.isInteger(referenceFloor) || referenceFloor < 1 || (typeof floorCount === "number" && referenceFloor > floorCount)) {
      errors.push("config.economy.upgrade.referenceFloor must be an integer in [1, tier.floorCount]");
    }
  } else if (isRecord(root.economy) && isRecord(root.economy.upgrade)) {
    readNumber(root.economy.upgrade, "referenceFloor", "config.economy.upgrade", errors, { integer: true, min: 1 });
  }

  return { ok: errors.length === 0, errors };
}

export function assertValidBalanceConfig(input: unknown): asserts input is BalanceConfig {
  const result = validateBalanceConfig(input);
  if (!result.ok) throw new Error(`invalid balance config: ${result.errors.join("; ")}`);
}
