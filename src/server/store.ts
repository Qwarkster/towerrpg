import type { HudSettings } from "../contracts/hud-bridge";
import type { ApiResponse, ProfileResources, SettingsKey, TelemetryClient, TelemetryEvent } from "./contract";
import { DEFAULT_SETTINGS, SETTINGS_KEYS } from "./contract";

export interface SettingsMetaEntry {
  readonly updatedAtMs: number;
  readonly sequence: number;
}
export type SettingsMeta = Record<keyof HudSettings, SettingsMetaEntry>;

export interface Profile {
  readonly id: string;
  displayName: string;
  archetype: string;
  readonly createdAtMs: number;
  updatedAtMs: number;
  serverSequence: number;
  floorCleared: number;
  idleProgressMs: number;
  lastIdleAtMs: number;
  readonly idleSeed: number;
  idleEpoch: number;
  resources: { gold: number; emberShards: number; gems: number };
  boostsAvailable: number;
  boostArmed: boolean;
  settings: HudSettings;
  settingsMeta: SettingsMeta;
}

export interface SessionRecord {
  readonly tokenHash: string;
  readonly profileId: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

export interface IdempotencyRecord {
  readonly scope: "claim" | "boost";
  readonly key: string;
  readonly status: "in_flight" | "completed";
  readonly createdAtMs: number;
  readonly response?: ApiResponse;
}

export interface StoredTelemetryBatch {
  readonly receivedAtMs: number;
  readonly schemaVersion: 1;
  readonly client: TelemetryClient | null;
  readonly events: readonly TelemetryEvent[];
}

export interface InMemoryStore {
  readonly profiles: Map<string, Profile>;
  readonly sessions: Map<string, SessionRecord>;
  readonly idempotency: Map<string, IdempotencyRecord>;
  readonly telemetry: Map<string, StoredTelemetryBatch[]>;
}

export function createInMemoryStore(): InMemoryStore {
  return {
    profiles: new Map<string, Profile>(),
    sessions: new Map<string, SessionRecord>(),
    idempotency: new Map<string, IdempotencyRecord>(),
    telemetry: new Map<string, StoredTelemetryBatch[]>(),
  };
}

export function cloneSettings(settings: HudSettings): HudSettings {
  return { ...settings, audio: { ...settings.audio } };
}

export function createSettingsMeta(updatedAtMs: number, sequence = 0): SettingsMeta {
  const meta = {} as Record<SettingsKey, SettingsMetaEntry>;
  for (const key of SETTINGS_KEYS) meta[key] = { updatedAtMs, sequence };
  return meta as SettingsMeta;
}

export function cloneSettingsMeta(meta: SettingsMeta): SettingsMeta {
  const out = {} as Record<SettingsKey, SettingsMetaEntry>;
  for (const key of SETTINGS_KEYS) out[key] = { ...meta[key] };
  return out as SettingsMeta;
}

export function defaultProfileSettings(): HudSettings {
  return cloneSettings(DEFAULT_SETTINGS);
}

export function cloneResources(resources: ProfileResources): { gold: number; emberShards: number; gems: number } {
  return { gold: resources.gold, emberShards: resources.emberShards, gems: resources.gems };
}

export function countTelemetryEvents(store: InMemoryStore, profileId: string): number {
  const batches = store.telemetry.get(profileId) ?? [];
  let total = 0;
  for (const batch of batches) total += batch.events.length;
  return total;
}
