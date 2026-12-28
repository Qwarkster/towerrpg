import { advanceSimulation, evaluateFloors, isGateFloor } from "../game/balance/simulator";
import { SeededRng } from "../game/balance/rng";
import type { BalanceConfig, FloorEvaluation, SimulationState } from "../game/balance/types";
import { BOOST_REWARD_MULTIPLIER } from "./contract";
import { deriveIdleSeed } from "./sha256";
import type { Profile } from "./store";

export interface IdlePreview {
  readonly awayMs: number;
  readonly appliedMs: number;
  readonly capMs: number;
  readonly capped: boolean;
  readonly elapsedMs: number;
  readonly baseRewards: { readonly gold: number; readonly emberShards: number };
  readonly rewards: { readonly gold: number; readonly emberShards: number };
  readonly boostApplied: boolean;
  readonly boostMultiplier: number;
  readonly clears: { readonly total: number; readonly byFloor: readonly number[] };
  readonly floorClearedBefore: number;
  readonly floorClearedAfter: number;
  readonly floorCount: number;
  readonly progressMs: number;
  readonly stoppedAtGate: number | null;
  readonly stoppedAtTierGate: boolean;
  readonly stoppedAtUnwinnable: number | null;
}

type IdleProfile = Pick<
  Profile,
  "floorCleared" | "idleProgressMs" | "lastIdleAtMs" | "idleSeed" | "idleEpoch" | "boostArmed"
>;

/**
 * Computes idle progression from server-issued elapsed time without mutating the profile.
 * Time is capped at the active config's offlineCapHours (8h in tier1-v1); idle progression
 * farms the highest cleared floor and never advances through an elite/boss gate.
 */
export function computeIdlePreview(config: BalanceConfig, profile: IdleProfile, nowMs: number): IdlePreview {
  const floorCount = config.tier.floorCount;
  const floorClearedBefore = Math.min(Math.max(profile.floorCleared, 0), floorCount);
  const capMs = Math.round(config.idle.offlineCapHours * 3_600_000);
  const awayMs = Math.max(0, Math.floor(nowMs - profile.lastIdleAtMs));
  const appliedMs = Math.min(awayMs, capMs);

  const state: SimulationState = {
    floorCleared: floorClearedBefore,
    progressMs: Math.max(0, Math.floor(profile.idleProgressMs)),
    gold: 0,
    emberShards: 0,
    totalClears: 0,
    clearsByFloor: new Array<number>(floorCount).fill(0),
  };
  const floors: readonly FloorEvaluation[] = evaluateFloors(config);
  const rng = new SeededRng(deriveIdleSeed(profile.idleSeed, profile.idleEpoch));
  const elapsedMs = advanceSimulation(config, state, "idle", appliedMs, rng, floors);

  const baseRewards = { gold: state.gold, emberShards: state.emberShards };
  const boostApplied = profile.boostArmed && (baseRewards.gold > 0 || baseRewards.emberShards > 0);
  const boostMultiplier = boostApplied ? BOOST_REWARD_MULTIPLIER : 1;
  const rewards = {
    gold: baseRewards.gold * boostMultiplier,
    emberShards: baseRewards.emberShards * boostMultiplier,
  };

  const floorClearedAfter = state.floorCleared;
  let stoppedAtGate: number | null = null;
  let stoppedAtTierGate = false;
  let stoppedAtUnwinnable: number | null = null;
  if (floorClearedAfter >= floorCount) {
    stoppedAtTierGate = true;
  } else {
    const nextFloor = floorClearedAfter + 1;
    if (isGateFloor(config, nextFloor)) stoppedAtGate = nextFloor;
    else if (!floors[nextFloor - 1].idleWinnable) stoppedAtUnwinnable = nextFloor;
  }

  return {
    awayMs,
    appliedMs,
    capMs,
    capped: awayMs > capMs,
    elapsedMs,
    baseRewards,
    rewards,
    boostApplied,
    boostMultiplier,
    clears: { total: state.totalClears, byFloor: state.clearsByFloor },
    floorClearedBefore,
    floorClearedAfter,
    floorCount,
    progressMs: state.progressMs,
    stoppedAtGate,
    stoppedAtTierGate,
    stoppedAtUnwinnable,
  };
}
