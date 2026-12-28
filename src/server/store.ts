import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join, resolve } from "node:path";

import type { HudSettings } from "../contracts/hud-bridge";
import type { ApiResponse, ProfileResources, SettingsKey, TelemetryClient, TelemetryEvent } from "./contract";
import {
  COLORBLIND_MODES,
  DEFAULT_SETTINGS,
  FLASH_INTENSITIES,
  MAX_EMBER_SHARDS,
  MAX_GEMS,
  MAX_GOLD,
  MAX_TELEMETRY_STORED_EVENTS_PER_PROFILE,
  SETTINGS_KEYS,
  TELEMETRY_SCHEMA_VERSION,
  TEXT_SCALES,
} from "./contract";
import { validateTelemetryBatch } from "./validate";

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
  /** Optional persistence hook invoked by the API handler after a mutating request. */
  readonly persist?: () => void;
  readonly close?: () => void;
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


// ---------------------------------------------------------------------------
// Durable local store (Phase 2 slice 2)
// ---------------------------------------------------------------------------
// The handler only needs the Map-shaped InMemoryStore seam. The local durable store keeps
// that seam and adds atomic JSON persistence (temp file + fsync + rename), strict load
// validation and quarantine-on-corruption recovery. No raw bearer tokens are stored: the
// sessions map is keyed by SHA-256(token) as before. SQLite/always-on service choices stay
// a Phase 3 decision; see docs/API-CONTRACT.md §6.

export const DURABLE_STATE_FILENAME = "state.json";
export const DURABLE_STATE_FORMAT = "towerrpg.state";
export const DURABLE_STATE_SCHEMA_VERSION = 1 as const;

interface SerializedIdempotencyEntry {
  readonly key: string;
  readonly record: IdempotencyRecord;
}

interface SerializedTelemetryEntry {
  readonly profileId: string;
  readonly batches: readonly StoredTelemetryBatch[];
}

interface SerializedDurableState {
  readonly format: typeof DURABLE_STATE_FORMAT;
  readonly schemaVersion: typeof DURABLE_STATE_SCHEMA_VERSION;
  readonly savedAtMs: number;
  readonly profiles: readonly Profile[];
  readonly sessions: readonly SessionRecord[];
  readonly idempotency: readonly SerializedIdempotencyEntry[];
  readonly telemetry: readonly SerializedTelemetryEntry[];
}

export interface ParsedDurableState {
  readonly savedAtMs: number;
  readonly profiles: readonly Profile[];
  readonly sessions: readonly SessionRecord[];
  readonly idempotency: readonly SerializedIdempotencyEntry[];
  readonly telemetry: readonly SerializedTelemetryEntry[];
}

export type DurableStateValidationResult =
  | { readonly ok: true; readonly state: ParsedDurableState }
  | { readonly ok: false; readonly issues: readonly string[] };

export interface DurableStoreLoadReport {
  readonly stateFile: string;
  /** True when a valid state file was loaded on startup. */
  readonly loaded: boolean;
  /** Path of a quarantined corrupt state file, when recovery occurred. */
  readonly quarantinedPath: string | null;
  /** Parse/validation error for a quarantined file (null when fresh or valid). */
  readonly error: string | null;
}

export interface DurableStore extends InMemoryStore {
  readonly stateDir: string;
  readonly stateFile: string;
  readonly loadReport: DurableStoreLoadReport;
  readonly persist: () => void;
  readonly close: () => void;
}

export interface DurableStoreOptions {
  readonly stateDir: string;
  readonly filename?: string;
  readonly now?: () => number;
  readonly logger?: (message: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) return false;
  }
  return true;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value);
}

function isValidHudSettings(value: unknown): value is HudSettings {
  if (!isRecord(value) || !hasOnlyKeys(value, SETTINGS_KEYS)) return false;
  for (const key of SETTINGS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) return false;
  }
  if (!(TEXT_SCALES as readonly unknown[]).includes(value.textScale)) return false;
  if (!(COLORBLIND_MODES as readonly unknown[]).includes(value.colorblind)) return false;
  if (!(FLASH_INTENSITIES as readonly unknown[]).includes(value.flashIntensity)) return false;
  for (const key of ["highContrast", "reduceMotion", "haptics", "enemyHpPatterns", "oneThumb", "autoBattleDefault"] as const) {
    if (typeof value[key] !== "boolean") return false;
  }
  if (!isRecord(value.audio) || !hasOnlyKeys(value.audio, ["master", "music", "sfx"])) return false;
  for (const key of ["master", "music", "sfx"] as const) {
    const channel = value.audio[key];
    if (typeof channel !== "number" || !Number.isFinite(channel) || channel < 0 || channel > 1) return false;
  }
  return true;
}

function isValidSettingsMeta(value: unknown): value is SettingsMeta {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== SETTINGS_KEYS.length) return false;
  if (!hasOnlyKeys(value, SETTINGS_KEYS)) return false;
  for (const key of SETTINGS_KEYS) {
    const entry = value[key];
    if (!isRecord(entry) || !hasOnlyKeys(entry, ["updatedAtMs", "sequence"])) return false;
    if (!isNonNegativeInteger(entry.updatedAtMs) || !isNonNegativeInteger(entry.sequence)) return false;
  }
  return true;
}

function isValidResources(value: unknown): value is { gold: number; emberShards: number; gems: number } {
  if (!isRecord(value) || !hasOnlyKeys(value, ["gold", "emberShards", "gems"])) return false;
  if (!isNonNegativeInteger(value.gold) || value.gold > MAX_GOLD) return false;
  if (!isNonNegativeInteger(value.emberShards) || value.emberShards > MAX_EMBER_SHARDS) return false;
  if (!isNonNegativeInteger(value.gems) || value.gems > MAX_GEMS) return false;
  return true;
}

function isValidStoredProfile(value: unknown): value is Profile {
  if (!isRecord(value)) return false;
  if (
    !hasOnlyKeys(value, [
      "id",
      "displayName",
      "archetype",
      "createdAtMs",
      "updatedAtMs",
      "serverSequence",
      "floorCleared",
      "idleProgressMs",
      "lastIdleAtMs",
      "idleSeed",
      "idleEpoch",
      "resources",
      "boostsAvailable",
      "boostArmed",
      "settings",
      "settingsMeta",
    ])
  ) {
    return false;
  }
  if (typeof value.id !== "string" || !/^p_[A-Za-z0-9_]+$/.test(value.id)) return false;
  if (typeof value.displayName !== "string" || value.displayName.trim().length < 1 || value.displayName.length > 64) return false;
  if (typeof value.archetype !== "string" || value.archetype.trim().length < 1 || value.archetype.length > 64) return false;
  if (!isNonNegativeInteger(value.createdAtMs) || !isNonNegativeInteger(value.updatedAtMs)) return false;
  if (!isNonNegativeInteger(value.serverSequence)) return false;
  if (!isNonNegativeInteger(value.floorCleared) || value.floorCleared > 1_000_000) return false;
  if (!isNonNegativeInteger(value.idleProgressMs)) return false;
  if (!isNonNegativeInteger(value.lastIdleAtMs)) return false;
  if (!isFiniteInteger(value.idleSeed)) return false;
  if (!isNonNegativeInteger(value.idleEpoch)) return false;
  if (!isValidResources(value.resources)) return false;
  if (!isNonNegativeInteger(value.boostsAvailable) || value.boostsAvailable > 1_000_000) return false;
  if (typeof value.boostArmed !== "boolean") return false;
  if (!isValidHudSettings(value.settings)) return false;
  if (!isValidSettingsMeta(value.settingsMeta)) return false;
  return true;
}

function isValidStoredSession(value: unknown): value is SessionRecord {
  if (!isRecord(value) || !hasOnlyKeys(value, ["tokenHash", "profileId", "createdAtMs", "expiresAtMs"])) return false;
  if (typeof value.tokenHash !== "string" || !/^[a-f0-9]{64}$/.test(value.tokenHash)) return false;
  if (typeof value.profileId !== "string" || value.profileId.length === 0) return false;
  if (!isNonNegativeInteger(value.createdAtMs) || !isNonNegativeInteger(value.expiresAtMs)) return false;
  if (value.expiresAtMs < value.createdAtMs) return false;
  return true;
}

function isValidStoredResponse(value: unknown): value is ApiResponse {
  if (!isRecord(value) || !hasOnlyKeys(value, ["status", "headers", "body"])) return false;
  if (!isFiniteInteger(value.status) || value.status < 100 || value.status > 599) return false;
  if (!isRecord(value.headers)) return false;
  for (const headerValue of Object.values(value.headers)) {
    if (typeof headerValue !== "string") return false;
  }
  return Object.prototype.hasOwnProperty.call(value, "body");
}

function isValidStoredIdempotencyRecord(value: unknown): value is IdempotencyRecord {
  if (!isRecord(value) || !hasOnlyKeys(value, ["scope", "key", "status", "createdAtMs", "response"])) return false;
  if (value.scope !== "claim" && value.scope !== "boost") return false;
  if (typeof value.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value.key)) return false;
  if (value.status !== "in_flight" && value.status !== "completed") return false;
  if (!isNonNegativeInteger(value.createdAtMs)) return false;
  if (value.status === "completed") {
    if (!isValidStoredResponse(value.response)) return false;
  } else if (value.response !== undefined && !isValidStoredResponse(value.response)) {
    return false;
  }
  return true;
}

function isValidStoredTelemetryBatch(value: unknown): value is StoredTelemetryBatch {
  if (!isRecord(value) || !hasOnlyKeys(value, ["receivedAtMs", "schemaVersion", "client", "events"])) return false;
  if (!isNonNegativeInteger(value.receivedAtMs)) return false;
  if (value.schemaVersion !== TELEMETRY_SCHEMA_VERSION) return false;
  if (!Object.prototype.hasOwnProperty.call(value, "client")) return false;
  if (value.client !== null && !isRecord(value.client)) return false;
  if (!Array.isArray(value.events)) return false;
  const request: Record<string, unknown> = { schemaVersion: value.schemaVersion, events: value.events };
  if (value.client !== null) request.client = value.client;
  return validateTelemetryBatch(request).ok;
}

export function validateDurableState(value: unknown): DurableStateValidationResult {
  const issues: string[] = [];
  if (!isRecord(value)) return { ok: false, issues: ["root must be a JSON object"] };
  if (!hasOnlyKeys(value, ["format", "schemaVersion", "savedAtMs", "profiles", "sessions", "idempotency", "telemetry"])) {
    issues.push("root has unknown fields");
  }
  if (value.format !== DURABLE_STATE_FORMAT) issues.push("unsupported format");
  if (value.schemaVersion !== DURABLE_STATE_SCHEMA_VERSION) issues.push("unsupported schemaVersion");
  if (!isNonNegativeInteger(value.savedAtMs)) issues.push("savedAtMs must be a non-negative integer");
  if (!Array.isArray(value.profiles)) issues.push("profiles must be an array");
  if (!Array.isArray(value.sessions)) issues.push("sessions must be an array");
  if (!Array.isArray(value.idempotency)) issues.push("idempotency must be an array");
  if (!Array.isArray(value.telemetry)) issues.push("telemetry must be an array");
  if (issues.length > 0) return { ok: false, issues };

  const profiles: Profile[] = [];
  const profileIds = new Set<string>();
  (value.profiles as unknown[]).forEach((profile, index) => {
    if (!isValidStoredProfile(profile)) {
      issues.push(`profiles[${index}] is invalid`);
      return;
    }
    if (profileIds.has(profile.id)) {
      issues.push(`profiles[${index}] duplicates id ${profile.id}`);
      return;
    }
    profileIds.add(profile.id);
    profiles.push(profile);
  });

  const sessions: SessionRecord[] = [];
  const tokenHashes = new Set<string>();
  (value.sessions as unknown[]).forEach((session, index) => {
    if (!isValidStoredSession(session)) {
      issues.push(`sessions[${index}] is invalid`);
      return;
    }
    if (!profileIds.has(session.profileId)) {
      issues.push(`sessions[${index}] references an unknown profile`);
      return;
    }
    if (tokenHashes.has(session.tokenHash)) {
      issues.push(`sessions[${index}] duplicates tokenHash`);
      return;
    }
    tokenHashes.add(session.tokenHash);
    sessions.push(session);
  });

  const idempotency: SerializedIdempotencyEntry[] = [];
  const idempotencyKeys = new Set<string>();
  (value.idempotency as unknown[]).forEach((entry, index) => {
    if (!isRecord(entry) || !hasOnlyKeys(entry, ["key", "record"])) {
      issues.push(`idempotency[${index}] is invalid`);
      return;
    }
    const { key, record } = entry;
    if (typeof key !== "string" || !isValidStoredIdempotencyRecord(record)) {
      issues.push(`idempotency[${index}] is invalid`);
      return;
    }
    const match = /^([^:]+):(claim|boost):(.+)$/.exec(key);
    if (!match || !profileIds.has(match[1]) || record.scope !== match[2] || record.key !== match[3]) {
      issues.push(`idempotency[${index}] key/record mismatch`);
      return;
    }
    if (idempotencyKeys.has(key)) {
      issues.push(`idempotency[${index}] duplicates key`);
      return;
    }
    idempotencyKeys.add(key);
    idempotency.push({ key, record });
  });

  const telemetry: SerializedTelemetryEntry[] = [];
  const telemetryProfiles = new Set<string>();
  (value.telemetry as unknown[]).forEach((entry, index) => {
    if (!isRecord(entry) || !hasOnlyKeys(entry, ["profileId", "batches"])) {
      issues.push(`telemetry[${index}] is invalid`);
      return;
    }
    const { profileId, batches } = entry;
    if (typeof profileId !== "string" || !profileIds.has(profileId) || !Array.isArray(batches)) {
      issues.push(`telemetry[${index}] is invalid`);
      return;
    }
    if (telemetryProfiles.has(profileId)) {
      issues.push(`telemetry[${index}] duplicates profileId`);
      return;
    }
    let totalEvents = 0;
    for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
      const batch = batches[batchIndex];
      if (!isValidStoredTelemetryBatch(batch)) {
        issues.push(`telemetry[${index}].batches[${batchIndex}] is invalid`);
        return;
      }
      totalEvents += batch.events.length;
    }
    if (totalEvents > MAX_TELEMETRY_STORED_EVENTS_PER_PROFILE) {
      issues.push(`telemetry[${index}] exceeds stored event limit`);
      return;
    }
    telemetryProfiles.add(profileId);
    telemetry.push({ profileId, batches: batches as StoredTelemetryBatch[] });
  });

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    state: { savedAtMs: value.savedAtMs as number, profiles, sessions, idempotency, telemetry },
  };
}

export function parseDurableState(raw: string): DurableStateValidationResult {
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch (error) {
    return { ok: false, issues: [`invalid JSON: ${error instanceof Error ? error.message : "parse failed"}`] };
  }
  return validateDurableState(value);
}

export function serializeDurableState(store: InMemoryStore, savedAtMs: number): string {
  const state: SerializedDurableState = {
    format: DURABLE_STATE_FORMAT,
    schemaVersion: DURABLE_STATE_SCHEMA_VERSION,
    savedAtMs: Number.isFinite(savedAtMs) ? Math.max(0, Math.floor(savedAtMs)) : Date.now(),
    profiles: Array.from(store.profiles.values()),
    sessions: Array.from(store.sessions.values()),
    idempotency: Array.from(store.idempotency.entries()).map(([key, record]) => ({ key, record })),
    telemetry: Array.from(store.telemetry.entries()).map(([profileId, batches]) => ({ profileId, batches })),
  };
  return JSON.stringify(state);
}

function quarantineStateFile(stateFile: string, nowMs: number): string {
  const safeNow = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
  const stamp = new Date(safeNow).toISOString().replace(/[:.]/g, "-");
  let target = `${stateFile}.corrupt-${stamp}`;
  let suffix = 1;
  while (existsSync(target)) {
    target = `${stateFile}.corrupt-${stamp}-${suffix}`;
    suffix += 1;
  }
  try {
    renameSync(stateFile, target);
  } catch {
    // Cross-device or permission edge: preserve a copy before removing the bad file.
    copyFileSync(stateFile, target);
    unlinkSync(stateFile);
  }
  return target;
}

export function createDurableStore(options: DurableStoreOptions): DurableStore {
  const stateDir = resolve(options.stateDir);
  mkdirSync(stateDir, { recursive: true });
  const stateFile = join(stateDir, options.filename ?? DURABLE_STATE_FILENAME);
  const now = options.now ?? (() => Date.now());
  const logger = options.logger;
  const maps = createInMemoryStore();
  let loadReport: DurableStoreLoadReport = { stateFile, loaded: false, quarantinedPath: null, error: null };

  if (existsSync(stateFile)) {
    try {
      const raw = readFileSync(stateFile, "utf8");
      const parsed = parseDurableState(raw);
      if (!parsed.ok) {
        throw new Error(parsed.issues.slice(0, 4).join("; "));
      }
      for (const profile of parsed.state.profiles) maps.profiles.set(profile.id, profile);
      for (const session of parsed.state.sessions) maps.sessions.set(session.tokenHash, session);
      for (const entry of parsed.state.idempotency) maps.idempotency.set(entry.key, entry.record);
      for (const entry of parsed.state.telemetry) maps.telemetry.set(entry.profileId, [...entry.batches]);
      loadReport = { stateFile, loaded: true, quarantinedPath: null, error: null };
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") {
        loadReport = { stateFile, loaded: false, quarantinedPath: null, error: null };
      } else {
        const message = error instanceof Error ? error.message : String(error);
        const quarantinedPath = quarantineStateFile(stateFile, now());
        loadReport = { stateFile, loaded: false, quarantinedPath, error: message };
        logger?.(`corrupt state quarantined to ${quarantinedPath}: ${message}`);
      }
    }
  }

  let tempCounter = 0;
  const persist = (): void => {
    const raw = serializeDurableState(maps, now());
    tempCounter += 1;
    const tempFile = `${stateFile}.${process.pid}.${tempCounter}.tmp`;
    let fd: number | null = null;
    try {
      fd = openSync(tempFile, "wx", 0o600);
      writeSync(fd, raw);
      fsyncSync(fd);
      closeSync(fd);
      fd = null;
      renameSync(tempFile, stateFile);
    } catch (error) {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // ignore cleanup failure
        }
      }
      try {
        unlinkSync(tempFile);
      } catch {
        // temp file may not exist
      }
      throw error;
    }
  };

  return {
    profiles: maps.profiles,
    sessions: maps.sessions,
    idempotency: maps.idempotency,
    telemetry: maps.telemetry,
    stateDir,
    stateFile,
    loadReport,
    persist,
    close: () => {},
  };
}
