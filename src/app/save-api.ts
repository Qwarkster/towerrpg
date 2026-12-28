import type { HudBridge, HudEvent, HudSettings } from "../contracts/hud-bridge";

export interface ClaimRequest {
  readonly idempotencyKey: string;
}

export interface ClaimOutcome {
  readonly ok: boolean;
  readonly error?: string;
}

export type FetchLike = (input: string, init?: { readonly method?: string; readonly headers?: Record<string, string>; readonly body?: string }) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}>;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage key for the local guest session descriptor (contains the bearer token). */
export const GUEST_SESSION_KEY = "towerrpg.session.v1";

export interface GuestSessionRecord {
  readonly token: string;
  readonly profileId: string;
  readonly displayName: string;
  readonly archetype: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

export interface SaveResources {
  readonly gold: number;
  readonly emberShards: number;
  readonly gems: number;
}

export interface SaveView {
  readonly schemaVersion: 1;
  readonly player: { readonly name: string; readonly archetype: string };
  readonly progress: {
    readonly floorCleared: number;
    readonly floorCount: number;
    readonly idleProgressMs: number;
    readonly lastIdleAtMs: number;
  };
  readonly resources: SaveResources;
  readonly boosts: { readonly available: number; readonly armed: boolean };
  readonly settings: HudSettings;
  readonly settingsMeta: Readonly<Record<string, { readonly updatedAtMs: number; readonly sequence: number }>>;
  readonly updatedAtMs: number;
}

/**
 * Thin browser client for the idle-claim/boost save API contract (Phase 2.2, P1-I + ops).
 *
 * Shell obligations (plan §5.2 obligation 8):
 * - `claimIdle` and `useBoost` carry the SAME `idempotencyKey` for retries of one sheet
 *   session, so a double tap or retry never double-credits.
 * - The shell is server-authoritative: the HUD only flips the sheet's pending flag until
 *   the response is relayed back as `session:claim-result` / `session:boost-result`.
 * - One in-flight request per command; a second tap while pending is ignored by the HUD.
 *
 * Network failures and non-2xx responses become `{ ok: false, error }` results; nothing
 * throws into the render loop.
 */
export type SaveCommand = "claimIdle" | "useBoost";

export interface SaveApiHooks {
  /** Relays the outcome as `session:claim-result` / `session:boost-result` to the HUD (or null in tests). */
  readonly emit: (event: HudEvent) => void;
  /** Fresh key for a new sheet session; one key per command is reused for retries. */
  readonly createKey?: () => string;
  /** Optional response relay for the shell's save/session cache; never changes the outcome shape. */
  readonly onResponse?: (command: SaveCommand, response: { readonly status: number; readonly body: unknown }) => void;
}

export interface SaveApiClient {
  claimIdle(request: ClaimRequest): Promise<ClaimOutcome>;
  useBoost(request: ClaimRequest): Promise<ClaimOutcome>;
  dispose(): void;
}

export function createSaveApiClient(
  bridge: Pick<HudBridge, "now">,
  hooks: SaveApiHooks,
  options: {
    readonly baseUrl?: string;
    readonly fetch?: FetchLike | null;
    /** Bearer token for the local guest session; omitted in tests/offline mode. */
    readonly getAuthToken?: () => string | null;
  } = {},
): SaveApiClient {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
  const doFetch: FetchLike | null = options.fetch === null ? null : options.fetch ?? (typeof fetch === "function" ? (fetch as unknown as FetchLike) : null);
  const createKey = hooks.createKey ?? (() => `idle-${Math.round(bridge.now())}-${Math.floor(Math.random() * 1e9).toString(36)}`);
  let disposed = false;
  const keys = new Map<string, string>();
  const inFlight = new Map<string, Promise<ClaimOutcome>>();
  // The HUD sends one key per sheet session; reuse it for retries of the same operation.
  const keyFor = (path: string, requestKey: string): string => {
    const key = requestKey || keys.get(path) || createKey();
    keys.set(path, key);
    return key;
  };

  const post = async (command: SaveCommand, path: string, request: ClaimRequest): Promise<ClaimOutcome> => {
    const active = inFlight.get(path);
    if (active) return active;
    const key = keyFor(path, request.idempotencyKey);
    const run = (async (): Promise<ClaimOutcome> => {
      if (disposed) return { ok: false, error: "client disposed" };
      const headers: Record<string, string> = { "content-type": "application/json", "idempotency-key": key };
      const token = options.getAuthToken?.() ?? null;
      if (token) headers.authorization = `Bearer ${token}`;
      const outcome: ClaimOutcome = doFetch
        ? await doFetch(`${baseUrl}${path}`, {
            method: "POST",
            headers,
            body: JSON.stringify({ idempotencyKey: key }),
          }).then(
            async (response): Promise<ClaimOutcome> => {
              if (!response.ok) return { ok: false, error: `request failed (${response.status})` };
              if (hooks.onResponse) {
                let body: unknown = null;
                try {
                  body = await response.json();
                } catch {
                  body = null;
                }
                hooks.onResponse(command, { status: response.status, body });
              }
              return { ok: true };
            },
            (error: unknown): ClaimOutcome => ({ ok: false, error: error instanceof Error ? error.message : "network error" }),
          )
        : { ok: false, error: "network unavailable" };
      // The shell reports the outcome to the HUD; it never throws into the render loop.
      hooks.emit(command === "claimIdle" ? { type: "session:claim-result", ...outcome } : { type: "session:boost-result", ...outcome });
      return outcome;
    })();
    inFlight.set(path, run);
    try {
      return await run;
    } finally {
      inFlight.delete(path);
    }
  };

  return {
    claimIdle: (request) => post("claimIdle", "/api/idle/claim", request),
    useBoost: (request) => post("useBoost", "/api/idle/boost", request),
    dispose: () => {
      disposed = true;
      keys.clear();
      inFlight.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Local guest session + save synchronization (Phase 2 slice 2)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
}

function resolveFetch(option: FetchLike | null | undefined): FetchLike | null {
  if (option === null) return null;
  if (option) return option;
  return typeof fetch === "function" ? (fetch as unknown as FetchLike) : null;
}

function bearerHeaders(token: string | null | undefined, extra: Record<string, string> = {}): Record<string, string> {
  const headers = { ...extra };
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

export function loadGuestSession(storage: KeyValueStorage | null): GuestSessionRecord | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(GUEST_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    const { token, profileId, displayName, archetype, createdAtMs, expiresAtMs } = parsed;
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
    if (typeof profileId !== "string" || profileId.length === 0) return null;
    if (typeof displayName !== "string" || displayName.length === 0) return null;
    if (typeof archetype !== "string" || archetype.length === 0) return null;
    if (!isNonNegativeInteger(createdAtMs) || !isNonNegativeInteger(expiresAtMs)) return null;
    return { token, profileId, displayName, archetype, createdAtMs, expiresAtMs };
  } catch {
    return null;
  }
}

export function saveGuestSession(storage: KeyValueStorage | null, session: GuestSessionRecord): void {
  if (!storage) return;
  try {
    storage.setItem(GUEST_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage denial/quota must not break the live shell; the session still works in memory.
  }
}

export function clearGuestSession(storage: KeyValueStorage | null): void {
  if (!storage) return;
  try {
    storage.removeItem(GUEST_SESSION_KEY);
  } catch {
    // ignore storage denial
  }
}

export function parseSaveView(value: unknown): SaveView | null {
  if (!isRecord(value) || value.schemaVersion !== 1) return null;
  const player = value.player;
  const progress = value.progress;
  const resources = value.resources;
  const boosts = value.boosts;
  const settings = value.settings;
  if (!isRecord(player) || typeof player.name !== "string" || typeof player.archetype !== "string") return null;
  if (
    !isRecord(progress) ||
    !isNonNegativeInteger(progress.floorCleared) ||
    !isNonNegativeInteger(progress.floorCount) ||
    !isNonNegativeInteger(progress.idleProgressMs) ||
    !isNonNegativeInteger(progress.lastIdleAtMs)
  ) {
    return null;
  }
  if (
    !isRecord(resources) ||
    !isNonNegativeInteger(resources.gold) ||
    !isNonNegativeInteger(resources.emberShards) ||
    !isNonNegativeInteger(resources.gems)
  ) {
    return null;
  }
  if (!isRecord(boosts) || !isNonNegativeInteger(boosts.available) || typeof boosts.armed !== "boolean") return null;
  if (!isRecord(settings) || !isNonNegativeInteger(value.updatedAtMs)) return null;
  const settingsMeta = isRecord(value.settingsMeta)
    ? (value.settingsMeta as Readonly<Record<string, { readonly updatedAtMs: number; readonly sequence: number }>>)
    : {};
  return {
    schemaVersion: 1,
    player: { name: player.name, archetype: player.archetype },
    progress: {
      floorCleared: progress.floorCleared,
      floorCount: progress.floorCount,
      idleProgressMs: progress.idleProgressMs,
      lastIdleAtMs: progress.lastIdleAtMs,
    },
    resources: { gold: resources.gold, emberShards: resources.emberShards, gems: resources.gems },
    boosts: { available: boosts.available, armed: boosts.armed },
    settings: settings as unknown as HudSettings,
    settingsMeta,
    updatedAtMs: value.updatedAtMs,
  };
}

function parseResourceUpdate(value: unknown): SaveResources | null {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.gold) ||
    !isNonNegativeInteger(value.emberShards) ||
    !isNonNegativeInteger(value.gems)
  ) {
    return null;
  }
  return { gold: value.gold, emberShards: value.emberShards, gems: value.gems };
}

function parseBoostUpdate(value: unknown): { readonly available: number; readonly armed: boolean } | null {
  if (!isRecord(value) || !isNonNegativeInteger(value.available) || typeof value.armed !== "boolean") return null;
  return { available: value.available, armed: value.armed };
}

interface HttpResult {
  readonly networkError: string | null;
  readonly ok: boolean;
  readonly status: number;
  readonly body: unknown;
}

async function jsonRequest(doFetch: FetchLike, url: string, init?: { readonly method?: string; readonly headers?: Record<string, string>; readonly body?: string }): Promise<HttpResult> {
  try {
    const response = await doFetch(url, init);
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { networkError: null, ok: response.ok, status: response.status, body };
  } catch (error) {
    return { networkError: error instanceof Error ? error.message : "network error", ok: false, status: 0, body: null };
  }
}

export interface SaveSyncOptions {
  readonly storage: KeyValueStorage | null;
  readonly baseUrl?: string;
  readonly fetch?: FetchLike | null;
  readonly profile?: { readonly displayName?: string; readonly archetype?: string };
}

export interface SaveBootstrapResult {
  readonly online: boolean;
  readonly created: boolean;
  readonly session: GuestSessionRecord | null;
  readonly save: SaveView | null;
  readonly serverSequence: number;
  readonly error?: string;
}

/**
 * Restores a stored guest session from localStorage against the server (GET /api/save) or,
 * when absent/expired, creates a guest profile and persists its token descriptor locally.
 * Network errors return `{ online: false }` with any stored session preserved so a later
 * reload can retry; nothing throws into the shell.
 */
export async function bootstrapGuestSave(options: SaveSyncOptions): Promise<SaveBootstrapResult> {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
  const doFetch = resolveFetch(options.fetch);
  const storage = options.storage;
  const prior = loadGuestSession(storage);
  if (prior) {
    if (!doFetch) return { online: false, created: false, session: prior, save: null, serverSequence: 0 };
    const restored = await jsonRequest(doFetch, `${baseUrl}/api/save`, { headers: bearerHeaders(prior.token) });
    if (restored.networkError) {
      return { online: false, created: false, session: prior, save: null, serverSequence: 0, error: restored.networkError };
    }
    if (restored.ok) {
      const save = parseSaveView(isRecord(restored.body) ? restored.body.save : null);
      const sequence = isRecord(restored.body) && isNonNegativeInteger(restored.body.serverSequence) ? restored.body.serverSequence : 0;
      if (save) return { online: true, created: false, session: prior, save, serverSequence: sequence };
      return { online: false, created: false, session: prior, save: null, serverSequence: 0, error: "invalid save response" };
    }
    if (restored.status !== 401) {
      return { online: false, created: false, session: prior, save: null, serverSequence: 0, error: `request failed (${restored.status})` };
    }
    clearGuestSession(storage);
  }

  if (!doFetch) return { online: false, created: false, session: null, save: null, serverSequence: 0 };
  const profile = options.profile ?? prior ?? undefined;
  const guestBody: Record<string, string> = {};
  if (profile?.displayName) guestBody.displayName = profile.displayName;
  if (profile?.archetype) guestBody.archetype = profile.archetype;
  const created = await jsonRequest(doFetch, `${baseUrl}/api/auth/guest`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(guestBody),
  });
  if (created.networkError) {
    return { online: false, created: false, session: null, save: null, serverSequence: 0, error: created.networkError };
  }
  const createdBody = isRecord(created.body) ? created.body : null;
  if (!created.ok || created.status !== 201 || !createdBody) {
    return { online: false, created: false, session: null, save: null, serverSequence: 0, error: `request failed (${created.status})` };
  }
  const profileBody = isRecord(createdBody.profile) ? createdBody.profile : null;
  const sessionBody = isRecord(createdBody.session) ? createdBody.session : null;
  if (
    !profileBody ||
    !sessionBody ||
    typeof profileBody.id !== "string" ||
    typeof profileBody.displayName !== "string" ||
    typeof profileBody.archetype !== "string" ||
    typeof sessionBody.token !== "string" ||
    !/^[a-f0-9]{64}$/.test(sessionBody.token) ||
    !isNonNegativeInteger(sessionBody.createdAtMs) ||
    !isNonNegativeInteger(sessionBody.expiresAtMs)
  ) {
    return { online: false, created: false, session: null, save: null, serverSequence: 0, error: "invalid guest response" };
  }
  const record: GuestSessionRecord = {
    token: sessionBody.token,
    profileId: profileBody.id,
    displayName: profileBody.displayName,
    archetype: profileBody.archetype,
    createdAtMs: sessionBody.createdAtMs,
    expiresAtMs: sessionBody.expiresAtMs,
  };
  saveGuestSession(storage, record);
  const sequence = isNonNegativeInteger(createdBody.serverSequence) ? createdBody.serverSequence : 0;
  const saveRes = await jsonRequest(doFetch, `${baseUrl}/api/save`, { headers: bearerHeaders(record.token) });
  if (saveRes.networkError) {
    return { online: true, created: true, session: record, save: null, serverSequence: sequence, error: saveRes.networkError };
  }
  const save = saveRes.ok ? parseSaveView(isRecord(saveRes.body) ? saveRes.body.save : null) : null;
  const saveSequence =
    saveRes.ok && isRecord(saveRes.body) && isNonNegativeInteger(saveRes.body.serverSequence) ? saveRes.body.serverSequence : sequence;
  return {
    online: true,
    created: true,
    session: record,
    save,
    serverSequence: saveSequence,
    ...(save ? {} : { error: `save request failed (${saveRes.status})` }),
  };
}

export interface SaveProgressPatch {
  readonly floorCleared?: number;
  readonly resources?: Partial<SaveResources>;
}

export interface SaveWriteOutcome {
  readonly ok: boolean;
  readonly error?: string;
  readonly conflict?: boolean;
  readonly unauthorized?: boolean;
  readonly skipped?: boolean;
  readonly save?: SaveView;
  readonly serverSequence?: number;
}

export interface SaveSyncClient {
  bootstrap(): Promise<SaveBootstrapResult>;
  token(): string | null;
  save(): SaveView | null;
  sequence(): number;
  isOnline(): boolean;
  refresh(): Promise<SaveView | null>;
  getProgress(): Promise<Record<string, unknown> | null>;
  putSettings(settings: HudSettings): Promise<SaveWriteOutcome>;
  putProgress(progress: SaveProgressPatch): Promise<SaveWriteOutcome>;
  /** Updates the cached server save from a claim/boost response relayed by the save client. */
  handleCommandResponse(command: SaveCommand, body: unknown): void;
  dispose(): void;
}

/**
 * Shell-side save state: restores/creates the guest session, keeps the cached server
 * save/sequence and writes settings + combat progress with optimistic concurrency.
 * All failures are returned as outcomes; the render loop never sees thrown errors.
 */
export function createSaveSyncClient(options: SaveSyncOptions): SaveSyncClient {
  const baseUrl = (options.baseUrl ?? "").replace(/\/$/, "");
  const doFetch = resolveFetch(options.fetch);
  const storage = options.storage;
  let disposed = false;
  let online = false;
  let session: GuestSessionRecord | null = loadGuestSession(storage);
  let currentSave: SaveView | null = null;
  let currentSequence = 0;

  const refreshInternal = async (): Promise<SaveView | null> => {
    if (disposed || !session || !doFetch) return null;
    const response = await jsonRequest(doFetch, `${baseUrl}/api/save`, { headers: bearerHeaders(session.token) });
    if (response.networkError) {
      online = false;
      return null;
    }
    if (response.status === 401) {
      online = false;
      clearGuestSession(storage);
      return null;
    }
    if (!response.ok) {
      online = false;
      return null;
    }
    const save = parseSaveView(isRecord(response.body) ? response.body.save : null);
    if (!save) return null;
    currentSave = save;
    if (isRecord(response.body) && isNonNegativeInteger(response.body.serverSequence)) {
      currentSequence = response.body.serverSequence;
    }
    online = true;
    return save;
  };

  const bootstrap = async (): Promise<SaveBootstrapResult> => {
    if (disposed) {
      return { online: false, created: false, session, save: currentSave, serverSequence: currentSequence, error: "client disposed" };
    }
    const result = await bootstrapGuestSave({ storage, baseUrl, fetch: doFetch, profile: options.profile });
    online = result.online;
    session = result.session ?? session;
    if (result.save) currentSave = result.save;
    currentSequence = result.serverSequence;
    return result;
  };

  const putSave = async (patch: Record<string, unknown>): Promise<SaveWriteOutcome> => {
    if (disposed) return { ok: false, error: "client disposed" };
    if (!session || !doFetch) return { ok: false, error: "offline" };
    const response = await jsonRequest(doFetch, `${baseUrl}/api/save`, {
      method: "PUT",
      headers: bearerHeaders(session.token, { "content-type": "application/json" }),
      body: JSON.stringify({ schemaVersion: 1, baseSequence: currentSequence, ...patch }),
    });
    if (response.networkError) {
      online = false;
      return { ok: false, error: response.networkError };
    }
    const body = isRecord(response.body) ? response.body : null;
    if (response.ok) {
      const save = parseSaveView(body?.save);
      if (!save) return { ok: false, error: "invalid save response" };
      currentSave = save;
      if (body && isNonNegativeInteger(body.serverSequence)) currentSequence = body.serverSequence;
      online = true;
      return { ok: true, save, serverSequence: currentSequence };
    }
    if (response.status === 401) {
      online = false;
      return { ok: false, error: "unauthorized", unauthorized: true };
    }
    if (response.status === 409 && body) {
      const save = parseSaveView(body.save);
      if (save) currentSave = save;
      if (isNonNegativeInteger(body.serverSequence)) currentSequence = body.serverSequence;
      return { ok: false, error: "save_conflict", conflict: true, ...(save ? { save } : {}), serverSequence: currentSequence };
    }
    const message = body && isRecord(body.error) && typeof body.error.message === "string" ? body.error.message : `request failed (${response.status})`;
    return { ok: false, error: message };
  };

  const putSettings = async (settings: HudSettings): Promise<SaveWriteOutcome> => {
    if (disposed) return { ok: false, error: "client disposed" };
    if (!session) return { ok: false, error: "offline" };
    if (currentSave && JSON.stringify(currentSave.settings) === JSON.stringify(settings)) {
      return { ok: true, skipped: true, save: currentSave, serverSequence: currentSequence };
    }
    return putSave({ settings: { ...settings, audio: { ...settings.audio } } });
  };

  const putProgress = async (progress: SaveProgressPatch): Promise<SaveWriteOutcome> => {
    if (disposed) return { ok: false, error: "client disposed" };
    if (!session) return { ok: false, error: "offline" };
    if (!currentSave) {
      const loaded = await refreshInternal();
      if (!loaded) return { ok: false, error: "save unavailable" };
    }
    let last: SaveWriteOutcome = { ok: true, skipped: true, save: currentSave ?? undefined, serverSequence: currentSequence };
    for (let step = 0; step < 24; step += 1) {
      if (!currentSave) break;
      const serverFloor = currentSave.progress.floorCleared;
      const floorCount = currentSave.progress.floorCount;
      const targetFloor =
        progress.floorCleared !== undefined
          ? Math.min(floorCount, Math.max(0, Math.floor(progress.floorCleared)))
          : serverFloor;
      const patch: Record<string, unknown> = {};
      if (targetFloor > serverFloor) {
        patch.progress = { floorCleared: Math.min(targetFloor, serverFloor + 1) };
      }
      const serverResources = currentSave.resources;
      const desired = {
        gold: Math.max(serverResources.gold, typeof progress.resources?.gold === "number" && Number.isFinite(progress.resources.gold) ? Math.max(0, Math.floor(progress.resources.gold)) : 0),
        emberShards: Math.max(serverResources.emberShards, typeof progress.resources?.emberShards === "number" && Number.isFinite(progress.resources.emberShards) ? Math.max(0, Math.floor(progress.resources.emberShards)) : 0),
        gems: Math.max(serverResources.gems, typeof progress.resources?.gems === "number" && Number.isFinite(progress.resources.gems) ? Math.max(0, Math.floor(progress.resources.gems)) : 0),
      };
      const resourcePatch: Record<string, number> = {};
      const goldDiff = desired.gold - serverResources.gold;
      if (goldDiff > 0) resourcePatch.gold = serverResources.gold + Math.min(goldDiff, 1_000_000);
      const emberDiff = desired.emberShards - serverResources.emberShards;
      if (emberDiff > 0) resourcePatch.emberShards = serverResources.emberShards + Math.min(emberDiff, 1_000);
      const gemDiff = desired.gems - serverResources.gems;
      if (gemDiff > 0) resourcePatch.gems = serverResources.gems + Math.min(gemDiff, 1_000);
      if (Object.keys(resourcePatch).length > 0) patch.resources = resourcePatch;
      if (Object.keys(patch).length === 0) return last;
      const outcome = await putSave(patch);
      last = outcome;
      if (!outcome.ok) return outcome;
    }
    return last;
  };

  const handleCommandResponse = (command: SaveCommand, body: unknown): void => {
    if (!isRecord(body)) return;
    if (isNonNegativeInteger(body.serverSequence)) currentSequence = body.serverSequence;
    const saved = parseSaveView(body.save);
    if (saved) {
      currentSave = saved;
      online = true;
      return;
    }
    if (!currentSave) return;
    const resources = parseResourceUpdate(body.resources);
    const boosts = parseBoostUpdate(body.boosts);
    if (command === "claimIdle") {
      const claim = isRecord(body.claim) ? body.claim : null;
      const floorClearedAfter = claim && isNonNegativeInteger(claim.floorClearedAfter) ? claim.floorClearedAfter : currentSave.progress.floorCleared;
      const progressMs = claim && isNonNegativeInteger(claim.progressMs) ? claim.progressMs : currentSave.progress.idleProgressMs;
      const serverTimeMs = isNonNegativeInteger(body.serverTimeMs) ? body.serverTimeMs : currentSave.progress.lastIdleAtMs;
      currentSave = {
        ...currentSave,
        progress: {
          ...currentSave.progress,
          floorCleared: Math.max(currentSave.progress.floorCleared, floorClearedAfter),
          idleProgressMs: progressMs,
          lastIdleAtMs: serverTimeMs,
        },
        resources: resources ?? currentSave.resources,
        boosts: boosts ?? currentSave.boosts,
        updatedAtMs: serverTimeMs,
      };
    } else {
      currentSave = {
        ...currentSave,
        resources: resources ?? currentSave.resources,
        boosts: boosts ?? currentSave.boosts,
      };
    }
    online = true;
  };

  return {
    bootstrap,
    token: () => session?.token ?? null,
    save: () => currentSave,
    sequence: () => currentSequence,
    isOnline: () => online,
    refresh: () => refreshInternal(),
    getProgress: async () => {
      if (disposed || !session || !doFetch) return null;
      const response = await jsonRequest(doFetch, `${baseUrl}/api/progress`, { headers: bearerHeaders(session.token) });
      if (response.networkError || !response.ok || !isRecord(response.body)) return null;
      online = true;
      return response.body;
    },
    putSettings,
    putProgress,
    handleCommandResponse,
    dispose: () => {
      disposed = true;
    },
  };
}
