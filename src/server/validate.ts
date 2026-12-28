import type { HudSettings } from "../contracts/hud-bridge";
import {
  COLORBLIND_MODES,
  FLASH_INTENSITIES,
  MAX_ARCHETYPE_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_EMBER_SHARDS,
  MAX_EMBER_SHARDS_GAIN_PER_SAVE,
  MAX_FLOOR_STEP_PER_SAVE,
  MAX_GEMS,
  MAX_GEMS_GAIN_PER_SAVE,
  MAX_GOLD,
  MAX_GOLD_GAIN_PER_SAVE,
  MAX_TELEMETRY_EVENTS,
  MAX_TELEMETRY_TAGS,
  MAX_TELEMETRY_TAG_VALUE_LENGTH,
  SAVE_SCHEMA_VERSION,
  SETTINGS_KEYS,
  TELEMETRY_DEVICE_CLASSES,
  TELEMETRY_EVENT_NAMES,
  TELEMETRY_PLATFORMS,
  TELEMETRY_RENDERERS,
  TELEMETRY_SCHEMA_VERSION,
  TEXT_SCALES,
} from "./contract";
import type {
  ProfileResources,
  TelemetryClient,
  TelemetryEvent,
  TelemetryDeviceClass,
  TelemetryEventName,
  TelemetryPlatform,
  TelemetryRenderer,
} from "./contract";

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(object: UnknownRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function checkAllowedKeys(
  object: UnknownRecord,
  allowed: readonly string[],
  path: string,
  issues: ValidationIssue[],
): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ path: path ? `${path}.${key}` : key, message: "unknown field" });
    }
  }
}

function readString(value: unknown, path: string, issues: ValidationIssue[]): string | null {
  if (typeof value !== "string") {
    issues.push({ path, message: "must be a string" });
    return null;
  }
  return value;
}

export function validateDisplayName(value: unknown, path: string, issues: ValidationIssue[]): string | null {
  const raw = readString(value, path, issues);
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
    issues.push({ path, message: `must be 1..${MAX_DISPLAY_NAME_LENGTH} characters after trimming` });
    return null;
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    issues.push({ path, message: "must not contain control characters" });
    return null;
  }
  return trimmed;
}

export function validateArchetype(value: unknown, path: string, issues: ValidationIssue[]): string | null {
  const raw = readString(value, path, issues);
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_ARCHETYPE_LENGTH || !/^[A-Za-z][A-Za-z0-9 '-]*$/.test(trimmed)) {
    issues.push({ path, message: `must be 1..${MAX_ARCHETYPE_LENGTH} characters matching [A-Za-z][A-Za-z0-9 '-]*` });
    return null;
  }
  return trimmed;
}

export function validateIdempotencyKey(value: unknown): { ok: true; key: string } | { ok: false; issues: ValidationIssue[] } {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    return {
      ok: false,
      issues: [{ path: "idempotencyKey", message: "must be 1..128 characters matching [A-Za-z0-9._:-]" }],
    };
  }
  return { ok: true, key: value };
}

export interface NormalizedGuestRequest {
  readonly displayName: string;
  readonly archetype: string;
}

export function validateGuestRequest(
  input: unknown,
): { ok: true; value: NormalizedGuestRequest } | { ok: false; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) return { ok: false, issues: [{ path: "body", message: "must be a JSON object" }] };
  checkAllowedKeys(input, ["displayName", "archetype"], "", issues);
  let displayName = "Wanderer";
  let archetype = "Vanguard";
  if (hasOwn(input, "displayName")) {
    const parsed = validateDisplayName(input.displayName, "displayName", issues);
    if (parsed !== null) displayName = parsed;
  }
  if (hasOwn(input, "archetype")) {
    const parsed = validateArchetype(input.archetype, "archetype", issues);
    if (parsed !== null) archetype = parsed;
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { displayName, archetype } };
}

export interface SettingsPatch {
  readonly textScale?: HudSettings["textScale"];
  readonly highContrast?: boolean;
  readonly reduceMotion?: boolean;
  readonly haptics?: boolean;
  readonly colorblind?: HudSettings["colorblind"];
  readonly enemyHpPatterns?: boolean;
  readonly flashIntensity?: HudSettings["flashIntensity"];
  readonly oneThumb?: boolean;
  readonly autoBattleDefault?: boolean;
  readonly audio?: HudSettings["audio"];
}

export function validateSettingsPatch(input: unknown, basePath: string): { ok: boolean; issues: ValidationIssue[]; patch: SettingsPatch } {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ path: basePath, message: "must be an object" }], patch: {} };
  }
  checkAllowedKeys(input, SETTINGS_KEYS, basePath, issues);
  if (Object.keys(input).length === 0) {
    issues.push({ path: basePath, message: "must include at least one setting" });
  }
  const patch: Record<string, unknown> = {};

  if (hasOwn(input, "textScale")) {
    const value = input.textScale;
    if (typeof value === "number" && (TEXT_SCALES as readonly number[]).includes(value)) patch.textScale = value;
    else issues.push({ path: `${basePath}.textScale`, message: `must be one of ${TEXT_SCALES.join(", ")}` });
  }
  const booleanKeys = [
    "highContrast",
    "reduceMotion",
    "haptics",
    "enemyHpPatterns",
    "oneThumb",
    "autoBattleDefault",
  ] as const;
  for (const key of booleanKeys) {
    if (!hasOwn(input, key)) continue;
    if (typeof input[key] === "boolean") patch[key] = input[key];
    else issues.push({ path: `${basePath}.${key}`, message: "must be a boolean" });
  }
  if (hasOwn(input, "colorblind")) {
    const value = input.colorblind;
    if (typeof value === "string" && (COLORBLIND_MODES as readonly string[]).includes(value)) patch.colorblind = value;
    else issues.push({ path: `${basePath}.colorblind`, message: `must be one of ${COLORBLIND_MODES.join(", ")}` });
  }
  if (hasOwn(input, "flashIntensity")) {
    const value = input.flashIntensity;
    if (typeof value === "string" && (FLASH_INTENSITIES as readonly string[]).includes(value)) patch.flashIntensity = value;
    else issues.push({ path: `${basePath}.flashIntensity`, message: `must be one of ${FLASH_INTENSITIES.join(", ")}` });
  }
  if (hasOwn(input, "audio")) {
    const audio = input.audio;
    if (!isRecord(audio)) {
      issues.push({ path: `${basePath}.audio`, message: "must be an object with master, music and sfx" });
    } else {
      checkAllowedKeys(audio, ["master", "music", "sfx"], `${basePath}.audio`, issues);
      const out: { master?: number; music?: number; sfx?: number } = {};
      for (const channel of ["master", "music", "sfx"] as const) {
        if (!hasOwn(audio, channel)) {
          issues.push({ path: `${basePath}.audio.${channel}`, message: "is required" });
          continue;
        }
        const value = audio[channel];
        if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1) out[channel] = value;
        else issues.push({ path: `${basePath}.audio.${channel}`, message: "must be a finite number in [0, 1]" });
      }
      if (out.master !== undefined && out.music !== undefined && out.sfx !== undefined) {
        patch.audio = { master: out.master, music: out.music, sfx: out.sfx };
      }
    }
  }
  return { ok: issues.length === 0, issues, patch: patch as SettingsPatch };
}

export interface NormalizedSaveUpdate {
  readonly player?: { readonly name?: string; readonly archetype?: string };
  readonly progress?: { readonly floorCleared: number };
  readonly resources?: Partial<{ gold: number; emberShards: number; gems: number }>;
  readonly settings?: SettingsPatch;
}

export type SaveValidationResult =
  | { ok: true; baseSequence: number; update: NormalizedSaveUpdate }
  | { ok: false; issues: ValidationIssue[] };

export function validateSaveUpdate(
  input: unknown,
  context: { readonly floorCleared: number; readonly floorCount: number; readonly resources: ProfileResources },
): SaveValidationResult {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) return { ok: false, issues: [{ path: "body", message: "must be a JSON object" }] };
  checkAllowedKeys(input, ["schemaVersion", "baseSequence", "player", "progress", "resources", "settings"], "", issues);

  if (input.schemaVersion !== SAVE_SCHEMA_VERSION) {
    issues.push({ path: "schemaVersion", message: `must be ${SAVE_SCHEMA_VERSION}` });
  }
  let baseSequence = 0;
  if (typeof input.baseSequence !== "number" || !Number.isInteger(input.baseSequence) || input.baseSequence < 0) {
    issues.push({ path: "baseSequence", message: "must be a non-negative integer" });
  } else {
    baseSequence = input.baseSequence;
  }

  let mutationCount = 0;
  const update: {
    player?: { name?: string; archetype?: string };
    progress?: { floorCleared: number };
    resources?: Partial<{ gold: number; emberShards: number; gems: number }>;
    settings?: SettingsPatch;
  } = {};

  if (hasOwn(input, "player")) {
    mutationCount += 1;
    const player = input.player;
    if (!isRecord(player)) {
      issues.push({ path: "player", message: "must be an object" });
    } else {
      checkAllowedKeys(player, ["name", "archetype"], "player", issues);
      if (Object.keys(player).length === 0) issues.push({ path: "player", message: "must include name or archetype" });
      const out: { name?: string; archetype?: string } = {};
      if (hasOwn(player, "name")) {
        const name = validateDisplayName(player.name, "player.name", issues);
        if (name !== null) out.name = name;
      }
      if (hasOwn(player, "archetype")) {
        const archetype = validateArchetype(player.archetype, "player.archetype", issues);
        if (archetype !== null) out.archetype = archetype;
      }
      if (Object.keys(out).length > 0) update.player = out;
    }
  }

  if (hasOwn(input, "progress")) {
    mutationCount += 1;
    const progress = input.progress;
    if (!isRecord(progress)) {
      issues.push({ path: "progress", message: "must be an object" });
    } else {
      checkAllowedKeys(progress, ["floorCleared"], "progress", issues);
      if (!hasOwn(progress, "floorCleared")) {
        issues.push({ path: "progress.floorCleared", message: "is required" });
      } else {
        const floorCleared = progress.floorCleared;
        if (typeof floorCleared !== "number" || !Number.isInteger(floorCleared) || floorCleared < 0 || floorCleared > context.floorCount) {
          issues.push({ path: "progress.floorCleared", message: `must be an integer in [0, ${context.floorCount}]` });
        } else if (floorCleared < context.floorCleared) {
          issues.push({ path: "progress.floorCleared", message: "must not decrease" });
        } else if (floorCleared > context.floorCleared + MAX_FLOOR_STEP_PER_SAVE) {
          issues.push({ path: "progress.floorCleared", message: `cannot increase by more than ${MAX_FLOOR_STEP_PER_SAVE} per save` });
        } else {
          update.progress = { floorCleared };
        }
      }
    }
  }

  if (hasOwn(input, "resources")) {
    mutationCount += 1;
    const resources = input.resources;
    if (!isRecord(resources)) {
      issues.push({ path: "resources", message: "must be an object" });
    } else {
      checkAllowedKeys(resources, ["gold", "emberShards", "gems"], "resources", issues);
      if (Object.keys(resources).length === 0) {
        issues.push({ path: "resources", message: "must include at least one of gold, emberShards, gems" });
      }
      const out: Partial<{ gold: number; emberShards: number; gems: number }> = {};
      const fields = [
        ["gold", MAX_GOLD, MAX_GOLD_GAIN_PER_SAVE],
        ["emberShards", MAX_EMBER_SHARDS, MAX_EMBER_SHARDS_GAIN_PER_SAVE],
        ["gems", MAX_GEMS, MAX_GEMS_GAIN_PER_SAVE],
      ] as const;
      for (const [field, max, maxGain] of fields) {
        if (!hasOwn(resources, field)) continue;
        const value = resources[field];
        if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
          issues.push({ path: `resources.${field}`, message: `must be an integer in [0, ${max}]` });
        } else if (value > context.resources[field] + maxGain) {
          issues.push({
            path: `resources.${field}`,
            message: `increase exceeds the rate bound (max +${maxGain} per save)`,
          });
        } else {
          out[field] = value;
        }
      }
      if (Object.keys(out).length > 0) update.resources = out;
    }
  }

  if (hasOwn(input, "settings")) {
    mutationCount += 1;
    const result = validateSettingsPatch(input.settings, "settings");
    issues.push(...result.issues);
    if (result.ok && Object.keys(result.patch).length > 0) update.settings = result.patch;
  }

  if (mutationCount === 0) {
    issues.push({ path: "body", message: "must include at least one of player, progress, resources, settings" });
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, baseSequence, update };
}

export interface NormalizedTelemetryBatch {
  readonly client: TelemetryClient | null;
  readonly events: readonly TelemetryEvent[];
}

export function validateTelemetryBatch(
  input: unknown,
): { ok: true; value: NormalizedTelemetryBatch } | { ok: false; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) return { ok: false, issues: [{ path: "body", message: "must be a JSON object" }] };
  checkAllowedKeys(input, ["schemaVersion", "client", "events"], "", issues);
  if (input.schemaVersion !== TELEMETRY_SCHEMA_VERSION) {
    issues.push({ path: "schemaVersion", message: `must be ${TELEMETRY_SCHEMA_VERSION}` });
  }

  let client: TelemetryClient | null = null;
  if (hasOwn(input, "client")) {
    const raw = input.client;
    if (!isRecord(raw)) {
      issues.push({ path: "client", message: "must be an object" });
    } else {
      checkAllowedKeys(raw, ["appVersion", "platform", "deviceClass", "renderer"], "client", issues);
      const out: { appVersion?: string; platform?: TelemetryPlatform; deviceClass?: TelemetryDeviceClass; renderer?: TelemetryRenderer } = {};
      if (hasOwn(raw, "appVersion")) {
        const value = raw.appVersion;
        if (typeof value === "string" && /^[A-Za-z0-9.+_-]{1,32}$/.test(value)) out.appVersion = value;
        else issues.push({ path: "client.appVersion", message: "must be 1..32 characters matching [A-Za-z0-9.+_-]" });
      }
      if (hasOwn(raw, "platform")) {
        const value = raw.platform;
        if (typeof value === "string" && (TELEMETRY_PLATFORMS as readonly string[]).includes(value)) out.platform = value as TelemetryPlatform;
        else issues.push({ path: "client.platform", message: `must be one of ${TELEMETRY_PLATFORMS.join(", ")}` });
      }
      if (hasOwn(raw, "deviceClass")) {
        const value = raw.deviceClass;
        if (typeof value === "string" && (TELEMETRY_DEVICE_CLASSES as readonly string[]).includes(value)) {
          out.deviceClass = value as TelemetryDeviceClass;
        } else {
          issues.push({ path: "client.deviceClass", message: `must be one of ${TELEMETRY_DEVICE_CLASSES.join(", ")}` });
        }
      }
      if (hasOwn(raw, "renderer")) {
        const value = raw.renderer;
        if (typeof value === "string" && (TELEMETRY_RENDERERS as readonly string[]).includes(value)) out.renderer = value as TelemetryRenderer;
        else issues.push({ path: "client.renderer", message: `must be one of ${TELEMETRY_RENDERERS.join(", ")}` });
      }
      client = out;
    }
  }

  const events: TelemetryEvent[] = [];
  if (!hasOwn(input, "events") || !Array.isArray(input.events)) {
    issues.push({ path: "events", message: "must be an array" });
  } else if (input.events.length < 1 || input.events.length > MAX_TELEMETRY_EVENTS) {
    issues.push({ path: "events", message: `must contain 1..${MAX_TELEMETRY_EVENTS} events` });
  } else {
    input.events.forEach((rawEvent, index) => {
      const path = `events[${index}]`;
      const issuesBefore = issues.length;
      if (!isRecord(rawEvent)) {
        issues.push({ path, message: "must be an object" });
        return;
      }
      checkAllowedKeys(rawEvent, ["name", "value", "tags"], path, issues);
      let name: TelemetryEventName | null = null;
      if (typeof rawEvent.name !== "string" || !(TELEMETRY_EVENT_NAMES as readonly string[]).includes(rawEvent.name)) {
        issues.push({ path: `${path}.name`, message: `must be one of ${TELEMETRY_EVENT_NAMES.join(", ")}` });
      } else {
        name = rawEvent.name as TelemetryEventName;
      }
      let value: number | undefined;
      if (hasOwn(rawEvent, "value")) {
        const rawValue = rawEvent.value;
        if (typeof rawValue === "number" && Number.isFinite(rawValue) && Math.abs(rawValue) <= 1_000_000_000) {
          value = rawValue;
        } else {
          issues.push({ path: `${path}.value`, message: "must be a finite number in [-1e9, 1e9]" });
        }
      }
      const tags: Record<string, string | number> = {};
      if (hasOwn(rawEvent, "tags")) {
        const rawTags = rawEvent.tags;
        if (!isRecord(rawTags)) {
          issues.push({ path: `${path}.tags`, message: "must be an object" });
        } else if (Object.keys(rawTags).length > MAX_TELEMETRY_TAGS) {
          issues.push({ path: `${path}.tags`, message: `must contain at most ${MAX_TELEMETRY_TAGS} entries` });
        } else {
          for (const [tagKey, tagValue] of Object.entries(rawTags)) {
            if (!/^[a-z][a-z0-9_]{0,23}$/.test(tagKey)) {
              issues.push({ path: `${path}.tags.${tagKey}`, message: "tag key must match [a-z][a-z0-9_]{0,23}" });
              continue;
            }
            if (typeof tagValue === "number") {
              if (Number.isFinite(tagValue) && Math.abs(tagValue) <= 1_000_000_000) tags[tagKey] = tagValue;
              else issues.push({ path: `${path}.tags.${tagKey}`, message: "numeric tag must be finite in [-1e9, 1e9]" });
            } else if (typeof tagValue === "string") {
              const tokenPattern = new RegExp(`^[A-Za-z0-9._:-]{1,${MAX_TELEMETRY_TAG_VALUE_LENGTH}}$`);
              if (tokenPattern.test(tagValue)) tags[tagKey] = tagValue;
              else {
                issues.push({
                  path: `${path}.tags.${tagKey}`,
                  message: `string tag must be 1..${MAX_TELEMETRY_TAG_VALUE_LENGTH} characters matching [A-Za-z0-9._:-]`,
                });
              }
            } else {
              issues.push({ path: `${path}.tags.${tagKey}`, message: "tag value must be a string token or finite number" });
            }
          }
        }
      }
      if (name !== null && issues.length === issuesBefore) {
        const event: { name: TelemetryEventName; value?: number; tags?: Record<string, string | number> } = { name };
        if (value !== undefined) event.value = value;
        if (Object.keys(tags).length > 0) event.tags = tags;
        events.push(event);
      }
    });
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: { client, events } };
}
