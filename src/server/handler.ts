import { TIER1_BALANCE_CONFIG, validateBalanceConfig } from "../game/balance/config";
import type { BalanceConfig } from "../game/balance/types";
import {
  BOOST_REWARD_MULTIPLIER,
  DEFAULT_INITIAL_BOOSTS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_SERVICE_RELEASE,
  DEFAULT_SERVICE_VERSION,
  DEFAULT_SESSION_TTL_MS,
  HEALTH_MIN_DISK_FREE_MB,
  IDEMPOTENCY_MAX_RECORDS_PER_SCOPE,
  IDEMPOTENCY_TTL_MS,
  MAX_BODY_BYTES,
  MAX_EMBER_SHARDS,
  MAX_GOLD,
  MAX_TELEMETRY_STORED_EVENTS_PER_PROFILE,
  SAVE_SCHEMA_VERSION,
  TELEMETRY_SCHEMA_VERSION,
} from "./contract";
import type {
  ActiveConfigInfo,
  ApiRequest,
  ApiResponse,
  HealthSnapshot,
  RateLimitConfig,
  RateScope,
  ServiceInfo,
} from "./contract";
import { computeIdlePreview } from "./idle";
import { bytesToHex, seedFromString, sha256Hex } from "./sha256";
import {
  cloneResources,
  cloneSettings,
  cloneSettingsMeta,
  createInMemoryStore,
  createSettingsMeta,
  defaultProfileSettings,
} from "./store";
import type { IdempotencyRecord, InMemoryStore, Profile, SessionRecord } from "./store";
import {
  validateGuestRequest,
  validateIdempotencyKey,
  validateSaveUpdate,
  validateTelemetryBatch,
} from "./validate";
import type { NormalizedSaveUpdate, SettingsPatch, ValidationIssue } from "./validate";

export interface ApiHandlerOptions {
  readonly store?: InMemoryStore;
  readonly configOverride?: unknown;
  readonly now?: () => number;
  readonly randomBytes?: (length: number) => Uint8Array;
  readonly service?: Partial<ServiceInfo>;
  readonly health?: () => HealthSnapshot;
  readonly sessionTtlMs?: number;
  readonly initialBoosts?: number;
  readonly rateLimits?: Partial<RateLimitConfig>;
  readonly maxBodyBytes?: number;
}

export interface ApiHandler {
  readonly handle: (request: ApiRequest) => ApiResponse;
  readonly store: InMemoryStore;
  readonly activeConfig: ActiveConfigInfo;
  readonly maxBodyBytes: number;
  readonly service: ServiceInfo;
}

interface AuthSuccess {
  readonly session: SessionRecord;
  readonly sessionHash: string;
  readonly profile: Profile;
}

interface RateBucket {
  windowStartMs: number;
  count: number;
}

function defaultRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const cryptoObject = globalThis.crypto;
  if (cryptoObject && typeof cryptoObject.getRandomValues === "function") {
    cryptoObject.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < length; i += 1) out[i] = Math.floor(Math.random() * 256);
  return out;
}

function createMonotonicClock(raw: () => number): () => number {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const value = raw();
    if (typeof value === "number" && Number.isFinite(value)) {
      const ms = Math.floor(value);
      if (ms > last) last = ms;
    }
    return Number.isFinite(last) ? last : 0;
  };
}

function resolveActiveConfig(configOverride: unknown): ActiveConfigInfo {
  if (configOverride === undefined || configOverride === null) {
    return { config: TIER1_BALANCE_CONFIG, source: "bundled", fallback: false, fallbackReason: null };
  }
  const validation = validateBalanceConfig(configOverride);
  if (validation.ok) {
    return { config: configOverride as BalanceConfig, source: "override", fallback: false, fallbackReason: null };
  }
  return { config: TIER1_BALANCE_CONFIG, source: "bundled", fallback: true, fallbackReason: "override_invalid" };
}

function headerValue(request: ApiRequest, name: string): string | undefined {
  if (!request.headers) return undefined;
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(request.headers)) {
    if (key.toLowerCase() !== wanted) continue;
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.length > 0 ? value[0] : undefined;
    return undefined;
  }
  return undefined;
}

function jsonHeaders(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extra,
  };
}

function success(status: number, body: unknown, extraHeaders: Readonly<Record<string, string>> = {}): ApiResponse {
  return { status, headers: jsonHeaders(extraHeaders), body };
}

function failure(
  nowMs: number,
  status: number,
  code: string,
  message: string,
  options: {
    readonly details?: unknown;
    readonly headers?: Readonly<Record<string, string>>;
    readonly extra?: Readonly<Record<string, unknown>>;
  } = {},
): ApiResponse {
  const error: Record<string, unknown> = { code, message };
  if (options.details !== undefined) error.details = options.details;
  return {
    status,
    headers: jsonHeaders(options.headers),
    body: { error, serverTimeMs: nowMs, ...(options.extra ?? {}) },
  };
}

function parsePathname(rawPath: string): string | null {
  try {
    return new URL(rawPath, "http://localhost").pathname;
  } catch {
    return null;
  }
}

function parseJsonBody(
  request: ApiRequest,
  nowMs: number,
  maxBodyBytes: number,
  allowEmpty: boolean,
): { ok: true; value: unknown } | { ok: false; response: ApiResponse } {
  const raw = request.body ?? "";
  const bytes = new TextEncoder().encode(raw).length;
  if (bytes > maxBodyBytes) {
    return {
      ok: false,
      response: failure(nowMs, 413, "payload_too_large", `request body exceeds ${maxBodyBytes} bytes`, {
        details: { limitBytes: maxBodyBytes, receivedBytes: bytes },
      }),
    };
  }
  if (raw.trim() === "") {
    if (allowEmpty) return { ok: true, value: {} };
    return { ok: false, response: failure(nowMs, 400, "invalid_json", "request body is required") };
  }
  const contentType = headerValue(request, "content-type");
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    return {
      ok: false,
      response: failure(nowMs, 415, "unsupported_media_type", "content-type must be application/json"),
    };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, response: failure(nowMs, 400, "invalid_json", "request body must be valid JSON") };
  }
}

function enforceRateLimit(
  rateBuckets: Map<string, RateBucket>,
  rateLimits: RateLimitConfig,
  nowMs: number,
  scope: RateScope,
  subject: string,
): { readonly allowed: true } | { readonly allowed: false; readonly limit: number; readonly windowMs: number; readonly retryAfterMs: number } {
  const limit = rateLimits[scope];
  const windowMs = rateLimits.windowMs;
  if (!(limit > 0) || !(windowMs > 0)) return { allowed: true };
  const key = `${scope}:${subject}`;
  const bucket = rateBuckets.get(key);
  if (!bucket || nowMs - bucket.windowStartMs >= windowMs) {
    rateBuckets.set(key, { windowStartMs: nowMs, count: 1 });
    return { allowed: true };
  }
  if (bucket.count >= limit) {
    const retryAfterMs = Math.max(1, windowMs - (nowMs - bucket.windowStartMs));
    return { allowed: false, limit, windowMs, retryAfterMs };
  }
  bucket.count += 1;
  return { allowed: true };
}

export function createApiHandler(options: ApiHandlerOptions = {}): ApiHandler {
  const store = options.store ?? createInMemoryStore();
  const randomBytes = options.randomBytes ?? defaultRandomBytes;
  const clock = createMonotonicClock(options.now ?? (() => Date.now()));
  const activeConfig = resolveActiveConfig(options.configOverride);
  const service: ServiceInfo = {
    version: options.service?.version && options.service.version.length > 0 ? options.service.version : DEFAULT_SERVICE_VERSION,
    release: options.service?.release && options.service.release.length > 0 ? options.service.release : DEFAULT_SERVICE_RELEASE,
  };
  const sessionTtlMs =
    typeof options.sessionTtlMs === "number" && Number.isFinite(options.sessionTtlMs) && options.sessionTtlMs > 0
      ? Math.floor(options.sessionTtlMs)
      : DEFAULT_SESSION_TTL_MS;
  const initialBoosts =
    typeof options.initialBoosts === "number" && Number.isFinite(options.initialBoosts) && options.initialBoosts >= 0
      ? Math.floor(options.initialBoosts)
      : DEFAULT_INITIAL_BOOSTS;
  const maxBodyBytes =
    typeof options.maxBodyBytes === "number" && Number.isFinite(options.maxBodyBytes) && options.maxBodyBytes > 0
      ? Math.floor(options.maxBodyBytes)
      : MAX_BODY_BYTES;
  const rateLimits: RateLimitConfig = { ...DEFAULT_RATE_LIMITS, ...(options.rateLimits ?? {}) };
  const rateBuckets = new Map<string, RateBucket>();
  let uniqueCounter = 0;
  const persistStore = (): void => {
    store.persist?.();
  };

  const randomHex = (byteLength: number): string => bytesToHex(randomBytes(byteLength));

  const generateProfileId = (): string => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = `p_${randomHex(16)}`;
      if (!store.profiles.has(id)) return id;
    }
    let id = "";
    do {
      uniqueCounter += 1;
      id = `p_${randomHex(12)}_${uniqueCounter.toString(36)}`;
    } while (store.profiles.has(id));
    return id;
  };

  const generateToken = (): string => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const token = randomHex(32);
      if (!store.sessions.has(sha256Hex(token))) return token;
    }
    let token = "";
    do {
      uniqueCounter += 1;
      token = `${randomHex(24)}${uniqueCounter.toString(16).padStart(16, "0")}`;
    } while (store.sessions.has(sha256Hex(token)));
    return token;
  };

  const profileSummary = (profile: Profile): Record<string, unknown> => ({
    id: profile.id,
    displayName: profile.displayName,
    archetype: profile.archetype,
    createdAtMs: profile.createdAtMs,
    updatedAtMs: profile.updatedAtMs,
  });

  const toSaveView = (profile: Profile): Record<string, unknown> => ({
    schemaVersion: SAVE_SCHEMA_VERSION,
    player: { name: profile.displayName, archetype: profile.archetype },
    progress: {
      floorCleared: profile.floorCleared,
      floorCount: activeConfig.config.tier.floorCount,
      idleProgressMs: profile.idleProgressMs,
      lastIdleAtMs: profile.lastIdleAtMs,
    },
    resources: cloneResources(profile.resources),
    boosts: { available: profile.boostsAvailable, armed: profile.boostArmed },
    settings: cloneSettings(profile.settings),
    settingsMeta: cloneSettingsMeta(profile.settingsMeta),
    updatedAtMs: profile.updatedAtMs,
  });

  const applySettingsPatch = (profile: Profile, patch: SettingsPatch, nowMs: number, sequence: number): void => {
    if (patch.textScale !== undefined) {
      profile.settings.textScale = patch.textScale;
      profile.settingsMeta.textScale = { updatedAtMs: nowMs, sequence };
    }
    if (patch.highContrast !== undefined) {
      profile.settings.highContrast = patch.highContrast;
      profile.settingsMeta.highContrast = { updatedAtMs: nowMs, sequence };
    }
    if (patch.reduceMotion !== undefined) {
      profile.settings.reduceMotion = patch.reduceMotion;
      profile.settingsMeta.reduceMotion = { updatedAtMs: nowMs, sequence };
    }
    if (patch.haptics !== undefined) {
      profile.settings.haptics = patch.haptics;
      profile.settingsMeta.haptics = { updatedAtMs: nowMs, sequence };
    }
    if (patch.colorblind !== undefined) {
      profile.settings.colorblind = patch.colorblind;
      profile.settingsMeta.colorblind = { updatedAtMs: nowMs, sequence };
    }
    if (patch.enemyHpPatterns !== undefined) {
      profile.settings.enemyHpPatterns = patch.enemyHpPatterns;
      profile.settingsMeta.enemyHpPatterns = { updatedAtMs: nowMs, sequence };
    }
    if (patch.flashIntensity !== undefined) {
      profile.settings.flashIntensity = patch.flashIntensity;
      profile.settingsMeta.flashIntensity = { updatedAtMs: nowMs, sequence };
    }
    if (patch.oneThumb !== undefined) {
      profile.settings.oneThumb = patch.oneThumb;
      profile.settingsMeta.oneThumb = { updatedAtMs: nowMs, sequence };
    }
    if (patch.autoBattleDefault !== undefined) {
      profile.settings.autoBattleDefault = patch.autoBattleDefault;
      profile.settingsMeta.autoBattleDefault = { updatedAtMs: nowMs, sequence };
    }
    if (patch.audio !== undefined) {
      profile.settings.audio = { ...patch.audio };
      profile.settingsMeta.audio = { updatedAtMs: nowMs, sequence };
    }
  };

  const applySaveUpdate = (profile: Profile, update: NormalizedSaveUpdate, nowMs: number, sequence: number): void => {
    if (update.player) {
      if (update.player.name !== undefined) profile.displayName = update.player.name;
      if (update.player.archetype !== undefined) profile.archetype = update.player.archetype;
    }
    if (update.progress) {
      if (update.progress.floorCleared > profile.floorCleared) profile.idleProgressMs = 0;
      profile.floorCleared = update.progress.floorCleared;
    }
    if (update.resources) {
      if (update.resources.gold !== undefined) profile.resources.gold = update.resources.gold;
      if (update.resources.emberShards !== undefined) profile.resources.emberShards = update.resources.emberShards;
      if (update.resources.gems !== undefined) profile.resources.gems = update.resources.gems;
    }
    if (update.settings) applySettingsPatch(profile, update.settings, nowMs, sequence);
  };

  const checkRate = (nowMs: number, scope: RateScope, subject: string): ApiResponse | null => {
    const decision = enforceRateLimit(rateBuckets, rateLimits, nowMs, scope, subject);
    if (decision.allowed) return null;
    return failure(nowMs, 429, "rate_limited", `rate limit exceeded for ${scope}`, {
      headers: { "retry-after": String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000))) },
      details: {
        scope,
        limit: decision.limit,
        windowMs: decision.windowMs,
        retryAfterMs: decision.retryAfterMs,
      },
    });
  };

  const authenticate = (request: ApiRequest, nowMs: number): { ok: true; value: AuthSuccess } | { ok: false; response: ApiResponse } => {
    const header = headerValue(request, "authorization");
    if (!header) {
      return {
        ok: false,
        response: failure(nowMs, 401, "unauthorized", "missing Authorization bearer token", {
          details: { reason: "missing_token" },
        }),
      };
    }
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      return {
        ok: false,
        response: failure(nowMs, 401, "unauthorized", "Authorization must use the Bearer scheme", {
          details: { reason: "invalid_token" },
        }),
      };
    }
    const token = match[1].trim();
    if (!/^[a-f0-9]{64}$/.test(token)) {
      return {
        ok: false,
        response: failure(nowMs, 401, "unauthorized", "invalid session token", { details: { reason: "invalid_token" } }),
      };
    }
    const sessionHash = sha256Hex(token);
    const session = store.sessions.get(sessionHash);
    if (!session) {
      return {
        ok: false,
        response: failure(nowMs, 401, "unauthorized", "invalid session token", { details: { reason: "invalid_token" } }),
      };
    }
    if (session.expiresAtMs <= nowMs) {
      store.sessions.delete(sessionHash);
      persistStore();
      return {
        ok: false,
        response: failure(nowMs, 401, "unauthorized", "session expired", { details: { reason: "session_expired" } }),
      };
    }
    const profile = store.profiles.get(session.profileId);
    if (!profile) {
      store.sessions.delete(sessionHash);
      persistStore();
      return {
        ok: false,
        response: failure(nowMs, 401, "unauthorized", "invalid session token", { details: { reason: "invalid_token" } }),
      };
    }
    return { ok: true, value: { session, sessionHash, profile } };
  };

  const parseIdempotencyRequest = (
    request: ApiRequest,
    body: unknown,
    nowMs: number,
  ): { ok: true; key: string } | { ok: false; response: ApiResponse } => {
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return {
        ok: false,
        response: failure(nowMs, 400, "validation_error", "request body must be a JSON object", {
          details: { issues: [{ path: "body", message: "must be a JSON object" }] },
        }),
      };
    }
    const record = body as Record<string, unknown>;
    const issues: ValidationIssue[] = [];
    for (const key of Object.keys(record)) {
      if (key !== "idempotencyKey") issues.push({ path: key, message: "unknown field" });
    }
    if (issues.length > 0) {
      return {
        ok: false,
        response: failure(nowMs, 400, "validation_error", "invalid idempotent request", { details: { issues } }),
      };
    }
    if (!Object.prototype.hasOwnProperty.call(record, "idempotencyKey")) {
      return {
        ok: false,
        response: failure(nowMs, 400, "missing_idempotency_key", "body.idempotencyKey is required"),
      };
    }
    const parsed = validateIdempotencyKey(record.idempotencyKey);
    if (!parsed.ok) {
      return {
        ok: false,
        response: failure(nowMs, 400, "validation_error", "invalid idempotencyKey", { details: { issues: parsed.issues } }),
      };
    }
    const headerKey = headerValue(request, "idempotency-key");
    if (headerKey !== undefined) {
      const trimmed = headerKey.trim();
      if (trimmed !== parsed.key) {
        return {
          ok: false,
          response: failure(nowMs, 400, "idempotency_key_mismatch", "Idempotency-Key header must match body.idempotencyKey", {
            details: { header: trimmed, body: parsed.key },
          }),
        };
      }
    }
    return { ok: true, key: parsed.key };
  };

  const pruneIdempotency = (profileId: string, scope: "claim" | "boost", nowMs: number): void => {
    const prefix = `${profileId}:${scope}:`;
    const expired: string[] = [];
    const active: Array<[string, IdempotencyRecord]> = [];
    for (const [key, record] of store.idempotency) {
      if (!key.startsWith(prefix)) continue;
      if (nowMs - record.createdAtMs > IDEMPOTENCY_TTL_MS) expired.push(key);
      else active.push([key, record]);
    }
    for (const key of expired) store.idempotency.delete(key);
    if (active.length >= IDEMPOTENCY_MAX_RECORDS_PER_SCOPE) {
      active.sort((a, b) => a[1].createdAtMs - b[1].createdAtMs);
      const excess = active.length - IDEMPOTENCY_MAX_RECORDS_PER_SCOPE + 1;
      for (let i = 0; i < excess; i += 1) store.idempotency.delete(active[i][0]);
    }
  };

  const replayOrInFlight = (
    record: IdempotencyRecord,
    nowMs: number,
    scope: "claim" | "boost",
    key: string,
  ): ApiResponse => {
    if (record.status === "in_flight") {
      return failure(nowMs, 409, "idempotency_in_flight", "a request with this idempotency key is already in progress", {
        headers: { "retry-after": "1" },
        details: { scope, key },
      });
    }
    if (record.response) {
      return {
        status: record.response.status,
        headers: { ...record.response.headers, "idempotency-replayed": "true" },
        body: record.response.body,
      };
    }
    return failure(nowMs, 500, "internal_error", "idempotency record is incomplete");
  };

  const methodNotAllowed = (nowMs: number, allowed: readonly string[]): ApiResponse => {
    const allow = allowed.join(", ");
    return failure(nowMs, 405, "method_not_allowed", `method not allowed; allowed: ${allow}`, {
      headers: { allow },
      details: { allowed },
    });
  };

  const healthRoute = (): ApiResponse => {
    const snapshot = options.health ? options.health() : { db: "ok" as const, diskFreeMb: 5200 };
    const dbOk = snapshot.db === "ok";
    const diskFreeMb =
      typeof snapshot.diskFreeMb === "number" && Number.isFinite(snapshot.diskFreeMb)
        ? Math.max(0, Math.floor(snapshot.diskFreeMb))
        : 0;
    const healthy = dbOk && diskFreeMb >= HEALTH_MIN_DISK_FREE_MB;
    return {
      status: healthy ? 200 : 503,
      headers: jsonHeaders(),
      body: {
        status: healthy ? "ok" : "degraded",
        version: service.version,
        release: service.release,
        db: dbOk ? "ok" : "error",
        disk_free_mb: diskFreeMb,
      },
    };
  };

  const configRoute = (nowMs: number): ApiResponse =>
    success(
      200,
      {
        ok: true,
        schemaVersion: activeConfig.config.schemaVersion,
        configVersion: activeConfig.config.configVersion,
        source: activeConfig.source,
        fallback: activeConfig.fallback,
        fallbackReason: activeConfig.fallbackReason,
        serverTimeMs: nowMs,
        config: activeConfig.config,
      },
      { "x-config-version": activeConfig.config.configVersion },
    );

  const guestRoute = (request: ApiRequest, nowMs: number): ApiResponse => {
    const limited = checkRate(nowMs, "guestCreate", request.remoteAddress ?? "unknown");
    if (limited) return limited;
    const parsed = parseJsonBody(request, nowMs, maxBodyBytes, true);
    if (!parsed.ok) return parsed.response;
    const validation = validateGuestRequest(parsed.value);
    if (!validation.ok) {
      return failure(nowMs, 400, "validation_error", "invalid guest request", { details: { issues: validation.issues } });
    }
    const profileId = generateProfileId();
    const token = generateToken();
    const tokenHash = sha256Hex(token);
    const profile: Profile = {
      id: profileId,
      displayName: validation.value.displayName,
      archetype: validation.value.archetype,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      serverSequence: 0,
      floorCleared: 0,
      idleProgressMs: 0,
      lastIdleAtMs: nowMs,
      idleSeed: seedFromString(`${profileId}:${tokenHash}`),
      idleEpoch: 0,
      resources: { gold: 0, emberShards: 0, gems: 0 },
      boostsAvailable: initialBoosts,
      boostArmed: false,
      settings: defaultProfileSettings(),
      settingsMeta: createSettingsMeta(nowMs, 0),
    };
    store.profiles.set(profileId, profile);
    const expiresAtMs = nowMs + sessionTtlMs;
    store.sessions.set(tokenHash, { tokenHash, profileId, createdAtMs: nowMs, expiresAtMs });
    persistStore();
    return success(201, {
      ok: true,
      serverTimeMs: nowMs,
      profile: profileSummary(profile),
      session: { token, createdAtMs: nowMs, expiresAtMs },
      serverSequence: profile.serverSequence,
    });
  };

  const sessionRoute = (nowMs: number, auth: AuthSuccess): ApiResponse =>
    success(200, {
      ok: true,
      serverTimeMs: nowMs,
      serverSequence: auth.profile.serverSequence,
      profile: profileSummary(auth.profile),
      session: { createdAtMs: auth.session.createdAtMs, expiresAtMs: auth.session.expiresAtMs },
    });

  const logoutRoute = (nowMs: number, auth: AuthSuccess): ApiResponse => {
    store.sessions.delete(auth.sessionHash);
    persistStore();
    return success(200, { ok: true, serverTimeMs: nowMs, revokedAtMs: nowMs });
  };

  const progressRoute = (nowMs: number, profile: Profile): ApiResponse => {
    const preview = computeIdlePreview(activeConfig.config, profile, nowMs);
    return success(200, {
      ok: true,
      serverTimeMs: nowMs,
      serverSequence: profile.serverSequence,
      profile: profileSummary(profile),
      progress: {
        awayMs: preview.awayMs,
        appliedMs: preview.appliedMs,
        capMs: preview.capMs,
        capped: preview.capped,
        remainingCapMs: Math.max(0, preview.capMs - preview.awayMs),
        elapsedMs: preview.elapsedMs,
        floorClearedBefore: preview.floorClearedBefore,
        floorClearedAfter: preview.floorClearedAfter,
        floorCount: preview.floorCount,
        progressMs: preview.progressMs,
        stoppedAtGate: preview.stoppedAtGate,
        stoppedAtTierGate: preview.stoppedAtTierGate,
        stoppedAtUnwinnable: preview.stoppedAtUnwinnable,
        clears: { total: preview.clears.total, byFloor: [...preview.clears.byFloor] },
        baseRewards: { ...preview.baseRewards },
        rewards: { ...preview.rewards },
        boost: { armed: profile.boostArmed, applied: preview.boostApplied, multiplier: preview.boostMultiplier },
        boostsAvailable: profile.boostsAvailable,
      },
      resources: cloneResources(profile.resources),
    });
  };

  const saveGetRoute = (nowMs: number, profile: Profile): ApiResponse =>
    success(200, {
      ok: true,
      serverTimeMs: nowMs,
      serverSequence: profile.serverSequence,
      save: toSaveView(profile),
    });

  const savePutRoute = (request: ApiRequest, nowMs: number, profile: Profile): ApiResponse => {
    const limited = checkRate(nowMs, "save", profile.id);
    if (limited) return limited;
    const parsed = parseJsonBody(request, nowMs, maxBodyBytes, false);
    if (!parsed.ok) return parsed.response;
    const validation = validateSaveUpdate(parsed.value, {
      floorCleared: profile.floorCleared,
      floorCount: activeConfig.config.tier.floorCount,
      resources: profile.resources,
    });
    if (!validation.ok) {
      return failure(nowMs, 400, "validation_error", "invalid save update", {
        details: { issues: validation.issues },
      });
    }
    if (validation.baseSequence !== profile.serverSequence) {
      const reason = validation.baseSequence > profile.serverSequence ? "ahead" : "stale";
      return failure(
        nowMs,
        409,
        "save_conflict",
        reason === "stale"
          ? "baseSequence is stale; the newer server sequence wins"
          : "baseSequence is ahead of the server sequence",
        {
          details: { reason, baseSequence: validation.baseSequence, serverSequence: profile.serverSequence },
          extra: {
            serverSequence: profile.serverSequence,
            conflict: { reason },
            save: toSaveView(profile),
          },
        },
      );
    }
    const nextSequence = profile.serverSequence + 1;
    applySaveUpdate(profile, validation.update, nowMs, nextSequence);
    profile.serverSequence = nextSequence;
    profile.updatedAtMs = nowMs;
    persistStore();
    return success(200, {
      ok: true,
      serverTimeMs: nowMs,
      serverSequence: nextSequence,
      conflict: false,
      save: toSaveView(profile),
    });
  };

  const claimRoute = (request: ApiRequest, nowMs: number, profile: Profile): ApiResponse => {
    const limited = checkRate(nowMs, "claim", profile.id);
    if (limited) return limited;
    const parsed = parseJsonBody(request, nowMs, maxBodyBytes, false);
    if (!parsed.ok) return parsed.response;
    const keyResult = parseIdempotencyRequest(request, parsed.value, nowMs);
    if (!keyResult.ok) return keyResult.response;
    const key = keyResult.key;
    const recordKey = `${profile.id}:claim:${key}`;
    const existing = store.idempotency.get(recordKey);
    if (existing) return replayOrInFlight(existing, nowMs, "claim", key);
    pruneIdempotency(profile.id, "claim", nowMs);
    store.idempotency.set(recordKey, { scope: "claim", key, status: "in_flight", createdAtMs: nowMs });
    try {
      const preview = computeIdlePreview(activeConfig.config, profile, nowMs);
      const nextSequence = profile.serverSequence + 1;
      profile.floorCleared = preview.floorClearedAfter;
      profile.idleProgressMs = preview.progressMs;
      profile.lastIdleAtMs = nowMs;
      if (preview.appliedMs > 0) profile.idleEpoch += 1;
      profile.resources.gold = Math.min(MAX_GOLD, profile.resources.gold + preview.rewards.gold);
      profile.resources.emberShards = Math.min(MAX_EMBER_SHARDS, profile.resources.emberShards + preview.rewards.emberShards);
      if (preview.boostApplied) profile.boostArmed = false;
      profile.serverSequence = nextSequence;
      profile.updatedAtMs = nowMs;
      const response = success(200, {
        ok: true,
        serverTimeMs: nowMs,
        serverSequence: nextSequence,
        claim: {
          idempotencyKey: key,
          awayMs: preview.awayMs,
          appliedMs: preview.appliedMs,
          capMs: preview.capMs,
          capped: preview.capped,
          elapsedMs: preview.elapsedMs,
          rewards: { ...preview.rewards },
          baseRewards: { ...preview.baseRewards },
          boostApplied: preview.boostApplied,
          boostMultiplier: preview.boostMultiplier,
          clears: { total: preview.clears.total, byFloor: [...preview.clears.byFloor] },
          floorClearedBefore: preview.floorClearedBefore,
          floorClearedAfter: preview.floorClearedAfter,
          floorCount: preview.floorCount,
          progressMs: preview.progressMs,
          stoppedAtGate: preview.stoppedAtGate,
          stoppedAtTierGate: preview.stoppedAtTierGate,
          stoppedAtUnwinnable: preview.stoppedAtUnwinnable,
        },
        resources: cloneResources(profile.resources),
        boosts: { available: profile.boostsAvailable, armed: profile.boostArmed },
      });
      store.idempotency.set(recordKey, { scope: "claim", key, status: "completed", createdAtMs: nowMs, response });
      persistStore();
      return response;
    } catch (error) {
      store.idempotency.delete(recordKey);
      throw error;
    }
  };

  const boostRoute = (request: ApiRequest, nowMs: number, profile: Profile): ApiResponse => {
    const limited = checkRate(nowMs, "boost", profile.id);
    if (limited) return limited;
    const parsed = parseJsonBody(request, nowMs, maxBodyBytes, false);
    if (!parsed.ok) return parsed.response;
    const keyResult = parseIdempotencyRequest(request, parsed.value, nowMs);
    if (!keyResult.ok) return keyResult.response;
    const key = keyResult.key;
    const recordKey = `${profile.id}:boost:${key}`;
    const existing = store.idempotency.get(recordKey);
    if (existing) return replayOrInFlight(existing, nowMs, "boost", key);
    pruneIdempotency(profile.id, "boost", nowMs);
    store.idempotency.set(recordKey, { scope: "boost", key, status: "in_flight", createdAtMs: nowMs });
    try {
      let response: ApiResponse;
      if (profile.boostsAvailable <= 0) {
        response = failure(nowMs, 409, "boost_unavailable", "no boosts are available", {
          details: { boostsAvailable: 0 },
        });
      } else if (profile.boostArmed) {
        response = failure(nowMs, 409, "boost_already_armed", "a boost is already armed for the next idle claim", {
          details: { boostsAvailable: profile.boostsAvailable },
        });
      } else {
        const nextSequence = profile.serverSequence + 1;
        profile.boostsAvailable -= 1;
        profile.boostArmed = true;
        profile.serverSequence = nextSequence;
        profile.updatedAtMs = nowMs;
        response = success(200, {
          ok: true,
          serverTimeMs: nowMs,
          serverSequence: nextSequence,
          boost: {
            idempotencyKey: key,
            appliesTo: "next_idle_claim",
            boostMultiplier: BOOST_REWARD_MULTIPLIER,
            boostArmed: true,
            boostsAvailable: profile.boostsAvailable,
          },
          boosts: { available: profile.boostsAvailable, armed: profile.boostArmed },
        });
      }
      store.idempotency.set(recordKey, { scope: "boost", key, status: "completed", createdAtMs: nowMs, response });
      persistStore();
      return response;
    } catch (error) {
      store.idempotency.delete(recordKey);
      throw error;
    }
  };

  const telemetryRoute = (request: ApiRequest, nowMs: number, profile: Profile): ApiResponse => {
    const limited = checkRate(nowMs, "telemetry", profile.id);
    if (limited) return limited;
    const parsed = parseJsonBody(request, nowMs, maxBodyBytes, false);
    if (!parsed.ok) return parsed.response;
    const validation = validateTelemetryBatch(parsed.value);
    if (!validation.ok) {
      return failure(nowMs, 400, "validation_error", "invalid telemetry batch", {
        details: { issues: validation.issues },
      });
    }
    const batches = store.telemetry.get(profile.id) ?? [];
    batches.push({
      receivedAtMs: nowMs,
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      client: validation.value.client,
      events: validation.value.events,
    });
    let total = 0;
    for (const batch of batches) total += batch.events.length;
    while (total > MAX_TELEMETRY_STORED_EVENTS_PER_PROFILE && batches.length > 0) {
      const removed = batches.shift();
      if (!removed) break;
      total -= removed.events.length;
    }
    store.telemetry.set(profile.id, batches);
    persistStore();
    return success(202, {
      ok: true,
      accepted: validation.value.events.length,
      receivedAtMs: nowMs,
      serverTimeMs: nowMs,
    });
  };

  const accountDeleteRoute = (nowMs: number, auth: AuthSuccess): ApiResponse => {
    const profileId = auth.profile.id;
    const limited = checkRate(nowMs, "accountDelete", profileId);
    if (limited) return limited;
    let sessions = 0;
    for (const [hash, session] of Array.from(store.sessions.entries())) {
      if (session.profileId !== profileId) continue;
      store.sessions.delete(hash);
      sessions += 1;
    }
    let idempotencyKeys = 0;
    const prefix = `${profileId}:`;
    for (const key of Array.from(store.idempotency.keys())) {
      if (!key.startsWith(prefix)) continue;
      store.idempotency.delete(key);
      idempotencyKeys += 1;
    }
    const batches = store.telemetry.get(profileId) ?? [];
    let telemetryEvents = 0;
    for (const batch of batches) telemetryEvents += batch.events.length;
    const telemetryBatches = batches.length;
    store.telemetry.delete(profileId);
    store.profiles.delete(profileId);
    for (const bucketKey of Array.from(rateBuckets.keys())) {
      if (bucketKey.endsWith(`:${profileId}`)) rateBuckets.delete(bucketKey);
    }
    persistStore();
    return success(200, {
      ok: true,
      profileId,
      deletedAtMs: nowMs,
      serverTimeMs: nowMs,
      deleted: { sessions, idempotencyKeys, telemetryBatches, telemetryEvents },
    });
  };

  type ProtectedHandler = (request: ApiRequest, nowMs: number, auth: AuthSuccess) => ApiResponse;
  const protectedRoutes: Record<string, Partial<Record<string, ProtectedHandler>>> = {
    "/api/auth/session": { GET: (_request, nowMs, auth) => sessionRoute(nowMs, auth) },
    "/api/auth/logout": { POST: (_request, nowMs, auth) => logoutRoute(nowMs, auth) },
    "/api/progress": { GET: (_request, nowMs, auth) => progressRoute(nowMs, auth.profile) },
    "/api/save": {
      GET: (_request, nowMs, auth) => saveGetRoute(nowMs, auth.profile),
      PUT: (request, nowMs, auth) => savePutRoute(request, nowMs, auth.profile),
    },
    "/api/idle/claim": { POST: (request, nowMs, auth) => claimRoute(request, nowMs, auth.profile) },
    "/api/idle/boost": { POST: (request, nowMs, auth) => boostRoute(request, nowMs, auth.profile) },
    "/api/telemetry": { POST: (request, nowMs, auth) => telemetryRoute(request, nowMs, auth.profile) },
    "/api/account": { DELETE: (_request, nowMs, auth) => accountDeleteRoute(nowMs, auth) },
  };

  const handle = (request: ApiRequest): ApiResponse => {
    const nowMs = clock();
    try {
      const method = (request.method || "GET").toUpperCase();
      const pathname = parsePathname(request.path);
      if (pathname === null) {
        return failure(nowMs, 400, "validation_error", "invalid request path", {
          details: { issues: [{ path: "path", message: "invalid URL path" }] },
        });
      }
      if (pathname === "/healthz") {
        if (method !== "GET") return methodNotAllowed(nowMs, ["GET"]);
        return healthRoute();
      }
      if (pathname === "/api/config") {
        if (method !== "GET") return methodNotAllowed(nowMs, ["GET"]);
        return configRoute(nowMs);
      }
      if (pathname === "/api/auth/guest") {
        if (method !== "POST") return methodNotAllowed(nowMs, ["POST"]);
        return guestRoute(request, nowMs);
      }
      const route = protectedRoutes[pathname];
      if (!route) return failure(nowMs, 404, "not_found", "route not found");
      const allowed = Object.keys(route);
      const routeHandler = route[method];
      if (!routeHandler) return methodNotAllowed(nowMs, allowed);
      const auth = authenticate(request, nowMs);
      if (!auth.ok) return auth.response;
      return routeHandler(request, nowMs, auth.value);
    } catch {
      return failure(nowMs, 500, "internal_error", "internal server error");
    }
  };

  return { handle, store, activeConfig, maxBodyBytes, service };
}
