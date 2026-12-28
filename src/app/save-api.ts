import type { HudBridge, HudEvent } from "../contracts/hud-bridge";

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
      const outcome: ClaimOutcome = doFetch
        ? await doFetch(`${baseUrl}${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": key },
            body: JSON.stringify({ idempotencyKey: key }),
          }).then(
            (response): ClaimOutcome => (response.ok ? { ok: true } : { ok: false, error: `request failed (${response.status})` }),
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
