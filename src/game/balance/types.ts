export const BALANCE_CONFIG_SCHEMA_VERSION = 1 as const;
export const MAX_ACTIVE_CLEAR_RATE_MULTIPLIER = 2.5;

export type FloorKind = "trash" | "elite" | "boss";
export type SimulationMode = "idle" | "active";

export interface TierBalance {
  readonly id: number;
  readonly name: string;
  readonly floorCount: number;
  readonly eliteFloor: number;
  readonly bossFloor: number;
}

export interface IdleBalance {
  readonly offlineCapHours: number;
}

export interface ActiveBalance {
  readonly clearRateMultiplier: number;
  readonly clearRateMultiplierCap: number;
}

export interface PlayerCombatStats {
  readonly maxHp: number;
  readonly attackDamage: number;
  readonly attackIntervalMs: number;
}

export interface EnemyKindModifiers {
  readonly hpMultiplier: number;
  readonly damageMultiplier: number;
}

export interface EnemyCombatStats {
  readonly baseHp: number;
  readonly hpGrowthPerFloor: number;
  readonly baseDamage: number;
  readonly damageGrowthPerFloor: number;
  readonly attackIntervalMs: number;
  readonly approachMs: number;
  readonly elite: EnemyKindModifiers;
  readonly boss: EnemyKindModifiers;
}

export interface CombatBalance {
  readonly player: PlayerCombatStats;
  readonly enemy: EnemyCombatStats;
}

export interface GoldBalance {
  readonly basePerClear: number;
  readonly growthPerFloor: number;
  readonly eliteMultiplier: number;
  readonly bossMultiplier: number;
  readonly varianceMin: number;
  readonly varianceMax: number;
}

export interface EmberShardBalance {
  readonly baseDropChance: number;
  readonly baseAmount: number;
  readonly eliteDropChance: number;
  readonly eliteAmount: number;
  readonly bossDropChance: number;
  readonly bossAmount: number;
}

export interface UpgradeBalance {
  readonly baseGoldCost: number;
  readonly costGrowthPerRank: number;
  readonly ranksPerTier: number;
  readonly referenceFloor: number;
  readonly targetSessionsMin: number;
  readonly targetSessionsMax: number;
}

export interface SessionBalance {
  readonly activeMinutes: number;
}

export interface EconomyBalance {
  readonly gold: GoldBalance;
  readonly emberShards: EmberShardBalance;
  readonly upgrade: UpgradeBalance;
  readonly session: SessionBalance;
}

export interface BalanceConfig {
  readonly schemaVersion: typeof BALANCE_CONFIG_SCHEMA_VERSION;
  readonly configVersion: string;
  readonly tier: TierBalance;
  readonly idle: IdleBalance;
  readonly active: ActiveBalance;
  readonly combat: CombatBalance;
  readonly economy: EconomyBalance;
}

export interface FloorEvaluation {
  readonly floor: number;
  readonly kind: FloorKind;
  readonly isGate: boolean;
  readonly requiresActive: boolean;
  readonly enemyHp: number;
  readonly enemyDamage: number;
  readonly enemyAttackIntervalMs: number;
  readonly hitsToKill: number;
  readonly hitsTakenIdle: number;
  readonly hitsTakenActive: number;
  readonly idleTimeToClearMs: number;
  readonly activeTimeToClearMs: number;
  readonly idleClearRatePerHour: number;
  readonly activeClearRatePerHour: number;
  readonly activeRateRatio: number;
  readonly idleWinnable: boolean;
  readonly activeWinnable: boolean;
  readonly unwinnable: boolean;
  readonly goldPerClear: number;
  readonly expectedGoldPerClear: number;
  readonly expectedEmberShardsPerClear: number;
  readonly expectedGoldPerHourIdle: number;
  readonly expectedEmberShardsPerHourIdle: number;
  readonly expectedGoldPerHourActive: number;
  readonly expectedEmberShardsPerHourActive: number;
}

export interface SimulationState {
  floorCleared: number;
  progressMs: number;
  gold: number;
  emberShards: number;
  totalClears: number;
  clearsByFloor: number[];
}

export interface SimulationOptions {
  readonly hours: number;
  readonly seed: number;
  readonly state?: SimulationState;
}

export interface SimulationResult {
  readonly mode: SimulationMode;
  readonly requestedHours: number;
  readonly elapsedMs: number;
  readonly elapsedHours: number;
  readonly floorCleared: number;
  readonly totalClears: number;
  readonly clearsByFloor: readonly number[];
  readonly gold: number;
  readonly emberShards: number;
  readonly goldPerHour: number;
  readonly emberShardsPerHour: number;
  readonly stoppedAtGate: number | null;
  readonly stoppedAtUnwinnable: number | null;
  readonly stoppedAtTierGate: boolean;
}

export interface OfflineResult extends SimulationResult {
  readonly appliedHours: number;
  readonly capHours: number;
  readonly capped: boolean;
}

export interface UpgradeRankReport {
  readonly rank: number;
  readonly goldCost: number;
  readonly sessionsPerUpgrade: number | null;
}

export interface EconomyReport {
  readonly referenceFloor: number;
  readonly referenceFloorKind: FloorKind;
  readonly offlineCapHours: number;
  readonly activeMinutesPerSession: number;
  readonly offlineGoldPerSession: number;
  readonly activeGoldPerSession: number;
  readonly goldPerSession: number;
  readonly upgradeGoldCost: number;
  readonly sessionsPerUpgrade: number | null;
  readonly targetSessionsMin: number;
  readonly targetSessionsMax: number;
  readonly upgradeTargetReachable: boolean;
  readonly ranks: readonly UpgradeRankReport[];
  readonly issues: readonly string[];
}

export interface SanityReport {
  readonly ok: boolean;
  readonly issues: readonly string[];
}

export interface BalanceSimulationReport {
  readonly schemaVersion: typeof BALANCE_CONFIG_SCHEMA_VERSION;
  readonly configVersion: string;
  readonly seed: number;
  readonly hours: number;
  readonly tier: TierBalance;
  readonly gates: {
    readonly eliteFloor: number;
    readonly bossFloor: number;
  };
  readonly floors: readonly FloorEvaluation[];
  readonly idle: SimulationResult;
  readonly offline: OfflineResult;
  readonly active: SimulationResult;
  readonly unwinnableFloors: readonly number[];
  readonly idleUnwinnableFloors: readonly number[];
  readonly economy: EconomyReport;
  readonly sanity: SanityReport;
  readonly ok: boolean;
}
