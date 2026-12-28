import type { HudSettings } from "../contracts/hud-bridge";
import type { BalanceConfig } from "../game/balance/types";

export const SAVE_SCHEMA_VERSION = 1 as const;
export const TELEMETRY_SCHEMA_VERSION = 1 as const;
export const API_SCHEMA_VERSION = 1 as const;

export const DEFAULT_SERVICE_VERSION = "0.1.0";
export const DEFAULT_SERVICE_RELEASE = "dev";

export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
export const MAX_DISPLAY_NAME_LENGTH = 24;
export const MAX_ARCHETYPE_LENGTH = 32;
export const MAX_TELEMETRY_EVENTS = 50;
export const MAX_TELEMETRY_TAGS = 8;
export const MAX_TELEMETRY_TAG_VALUE_LENGTH = 32;
export const MAX_TELEMETRY_STORED_EVENTS_PER_PROFILE = 5000;
export const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_INITIAL_BOOSTS = 1;
export const BOOST_REWARD_MULTIPLIER = 2;
export const HEALTH_MIN_DISK_FREE_MB = 100;
export const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_MAX_RECORDS_PER_SCOPE = 256;

export const MAX_GOLD = 1_000_000_000_000;
export const MAX_EMBER_SHARDS = 1_000_000_000;
export const MAX_GEMS = 1_000_000_000;
export const MAX_GOLD_GAIN_PER_SAVE = 1_000_000;
export const MAX_EMBER_SHARDS_GAIN_PER_SAVE = 1_000;
export const MAX_GEMS_GAIN_PER_SAVE = 1_000;
export const MAX_FLOOR_STEP_PER_SAVE = 1;

export const DEFAULT_SETTINGS: HudSettings = {
  textScale: 100,
  highContrast: false,
  reduceMotion: false,
  haptics: true,
  colorblind: "off",
  enemyHpPatterns: false,
  flashIntensity: "low",
  oneThumb: true,
  autoBattleDefault: true,
  audio: { master: 0.7, music: 0.7, sfx: 0.7 },
};

export const SETTINGS_KEYS = [
  "textScale",
  "highContrast",
  "reduceMotion",
  "haptics",
  "colorblind",
  "enemyHpPatterns",
  "flashIntensity",
  "oneThumb",
  "autoBattleDefault",
  "audio",
] as const;
export type SettingsKey = (typeof SETTINGS_KEYS)[number];

export const TEXT_SCALES = [100, 115, 125, 145] as const;
export const COLORBLIND_MODES = ["off", "deuteranopia", "protanopia", "tritanopia"] as const;
export const FLASH_INTENSITIES = ["off", "low", "full"] as const;

export const TELEMETRY_EVENT_NAMES = [
  "app_load",
  "frame_time",
  "render_tier",
  "draw_calls",
  "context_loss",
  "context_recovery",
  "save_result",
  "api_latency",
  "session_start",
  "session_end",
  "idle_return",
  "idle_claim",
  "idle_boost",
  "install_event",
  "onboarding",
  "economy_funnel",
  "client_error",
] as const;
export type TelemetryEventName = (typeof TELEMETRY_EVENT_NAMES)[number];

export const TELEMETRY_PLATFORMS = ["android", "ios", "desktop", "other"] as const;
export type TelemetryPlatform = (typeof TELEMETRY_PLATFORMS)[number];
export const TELEMETRY_DEVICE_CLASSES = ["low", "mid", "high", "unknown"] as const;
export type TelemetryDeviceClass = (typeof TELEMETRY_DEVICE_CLASSES)[number];
export const TELEMETRY_RENDERERS = ["webgl2", "webgpu", "unknown"] as const;
export type TelemetryRenderer = (typeof TELEMETRY_RENDERERS)[number];

export interface TelemetryClient {
  readonly appVersion?: string;
  readonly platform?: TelemetryPlatform;
  readonly deviceClass?: TelemetryDeviceClass;
  readonly renderer?: TelemetryRenderer;
}

export interface TelemetryEvent {
  readonly name: TelemetryEventName;
  readonly value?: number;
  readonly tags?: Readonly<Record<string, string | number>>;
}

export interface RateLimitConfig {
  readonly windowMs: number;
  readonly guestCreate: number;
  readonly save: number;
  readonly claim: number;
  readonly boost: number;
  readonly telemetry: number;
  readonly accountDelete: number;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  windowMs: 60_000,
  guestCreate: 10,
  save: 30,
  claim: 10,
  boost: 10,
  telemetry: 12,
  accountDelete: 5,
};

export type RateScope = "guestCreate" | "save" | "claim" | "boost" | "telemetry" | "accountDelete";

export interface ServiceInfo {
  readonly version: string;
  readonly release: string;
}

export interface HealthSnapshot {
  readonly db: "ok" | "error";
  readonly diskFreeMb: number;
}

export interface ActiveConfigInfo {
  readonly config: BalanceConfig;
  readonly source: "bundled" | "override";
  readonly fallback: boolean;
  readonly fallbackReason: "override_invalid" | null;
}

export interface ApiRequest {
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body?: string;
  readonly remoteAddress?: string;
}

export interface ApiResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export interface ProfileResources {
  readonly gold: number;
  readonly emberShards: number;
  readonly gems: number;
}
