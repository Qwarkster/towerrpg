# TowerRPG local-service API contract

Status: Phase 3 slice 1 home-host deployment (systemd user unit, LAN/Tailscale access,
storage decision recorded) on top of Phase 2 slice 2 local save API + durable local store
(`schemaVersion` 1), 2026-12-29 UTC. Owner: implementer.
Scope: the local Node/TypeScript service on the home host (amendment §2 and §4 P1-I). The
service is reachable on the home LAN and, when the human enrolls/serves the host, through
personal Tailscale (`tailscale serve`). It is not publicly hosted; there are no
Cloudflare/D1/R2/domain assumptions.

This document is the source of truth for the HTTP contract. The runnable reference
implementation lives in `src/server/` (`createApiHandler` pure handler,
`createInMemoryStore` for tests, `createDurableStore` for the Phase 2 local file store,
`startHttpServer` adapter and `src/server/main.mjs` local service entry). Contract tests
live in `test/api-contract.test.mjs`; durable-store and shell persistence tests live in
`test/save-persistence.test.mjs` and `test/save-shell.test.mjs`.

## 1. Deployment and trust boundary

- **Phase 2 local deployment:** `npm run build && npm start` runs `src/server/main.mjs` on
  `127.0.0.1:8792` by default, serves the built `dist/` PWA and the API from the same
  origin, and persists state to `TOWER_RPG_STATE_DIR` (default `./.towerrpg-state`,
  gitignored; file `<state dir>/state.json`). `TOWER_RPG_HOST`, `TOWER_RPG_PORT` and
  `TOWER_RPG_DIST_DIR` configure the bind and static directory. The Vite dev/preview server
  proxies `/api` and `/healthz` to `TOWER_RPG_API_URL` (default `http://127.0.0.1:8792`).
  The store stays file-backed JSON (§6; Phase 3 slice 1 decision).
- **Phase 3 slice 1 always-on deployment:** `deploy/systemd/towerrpg.service` runs
  `src/server/main.mjs` as a systemd user unit from `~/towerrpg` with
  `TOWER_RPG_HOST=0.0.0.0`, `TOWER_RPG_PORT=8792`,
  `TOWER_RPG_STATE_DIR=~/.local/share/towerrpg`, `TOWER_RPG_DIST_DIR=~/towerrpg/dist`,
  `TOWER_RPG_RELEASE` from `~/.config/towerrpg/towerrpg.env`, `Restart=on-failure`,
  `RestartSec=5` and `WantedBy=default.target`; logs go to the user journal. Install,
  release/rollback, health-probe timer and quarantine/incident steps are in
  `docs/DEPLOY.md` and `docs/RUNBOOK.md`. `loginctl enable-linger` and Tailscale
  enrollment remain operator/human steps; backup/restore and org-inbox alert delivery
  are gated Phase 3 slice 2.
- **Canonical PWA origin:** `https://<host>.<tailnet>.ts.net` served by
  `tailscale serve --bg http://127.0.0.1:<port>` (Tailscale-terminated TLS). The canonical
  origin is the single account/PWA origin because `http://<lan-ip>` and the Tailscale HTTPS
  origin are different browser origins (separate local storage, IndexedDB, service workers
  and installs).
- **LAN bind:** the Phase 3 unit binds `0.0.0.0:8792` for LAN clients
  (`http://<lan-ip>:8792`). `tailscale serve --bg http://127.0.0.1:8792` proxies only
  loopback, which works with a `0.0.0.0` bind. The reference factory
  (`src/server/http-server.mjs`) defaults to `127.0.0.1:0` (ephemeral loopback) for tests.
- **No TLS termination in this app:** the Node service speaks plain HTTP. Tailscale Serve
  terminates TLS for the canonical origin; LAN clients use degraded plain HTTP (WebGL2 +
  IndexedDB still work; service workers/PWA install/WebCrypto need the HTTPS tailnet origin,
  research brief §1.2). Do not assume TLS termination or `Secure` cookies in auth design.
- **Never trust proxy/Tailscale identity headers for auth.** LAN clients can spoof
  `Tailscale-User-*`, `X-Forwarded-For`, `X-Forwarded-Proto`, etc. Authentication uses only
  the server-issued opaque bearer token in `Authorization` and server-side session records.
  The reference handler does not read `X-Forwarded-*` or `Tailscale-*` headers at all.
- **Single-household identity:** no public accounts, no email/password/passkeys, no shared
  API secret in the client bundle. Each browser creates a guest profile and receives a
  random opaque bearer token once; the server stores only its SHA-256 hash. Access is
  limited by the household network boundary (LAN + personal tailnet ACL/firewall). Guest
  creation is rate-limited per socket source address (not trusting forwarded headers).
- **Origin split:** a browser on LAN HTTP and the same device on Tailscale HTTPS have
  separate storage, so each origin creates its own guest profile in Phase 1. Account linking
  across origins is a later phase.
- **No cross-origin CORS headers** in Phase 1: in production the service serves the built
  PWA and the API from the same origin. (The Vite dev server may proxy `/api` locally.)

## 2. Common conventions

- **Base paths:** `/healthz`, `/api/auth/*`, `/api/progress`, `/api/save`, `/api/idle/claim`,
  `/api/idle/boost`, `/api/config`, `/api/telemetry`, `/api/account`.
- **Request bodies:** JSON UTF-8, `Content-Type: application/json` (parameters such as
  `; charset=utf-8` allowed). Non-empty bodies without that content type return
  `415 unsupported_media_type`. Malformed JSON returns `400 invalid_json`. Maximum request
  body is **64 KiB (65,536 bytes)**; larger returns `413 payload_too_large` (default; the
  handler option `maxBodyBytes` can lower it).
- **Response bodies:** all responses are JSON with `Content-Type: application/json;
  charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`. Error responses are documented in §3.
- **Authentication:** protected endpoints require `Authorization: Bearer <token>` where
  `<token>` is the 64-character lowercase-hex token returned once by `POST /api/auth/guest`.
  Missing/malformed/unknown/expired token returns `401 unauthorized`.
- **Server-issued timestamps:** every response carries `serverTimeMs` (integer Unix epoch
  ms) from the server clock. Clients must never supply authoritative time; request headers
  or fields such as `Date`, `X-Client-Time` or query `?now=` are ignored for progression.
  The server clock is clamped to be monotonically non-decreasing: if the host clock steps
  backwards, issued timestamps hold at the last issued value and elapsed idle time is
  never negative. `receivedAtMs`, `createdAtMs`, `updatedAtMs`, `lastIdleAtMs`,
  `expiresAtMs`, `settingsMeta[key].updatedAtMs` are all server-issued.
- **Monotonic server sequence:** each profile has an integer `serverSequence` starting at 0.
  State-changing operations (`PUT /api/save`, `POST /api/idle/claim`,
  `POST /api/idle/boost`) increment it by 1 and return the new value. The server sequence,
  not a client timestamp, orders saves; stale updates are rejected with `409 save_conflict`
  and the newer server state (see §5). Unknown fields are rejected (`400 validation_error`)
  at every schema level to catch drift.
- **Idempotency keys:** `POST /api/idle/claim` and `POST /api/idle/boost` require a string
  `idempotencyKey` in the JSON body (1..128 characters matching `[A-Za-z0-9._:-]`). If the
  `Idempotency-Key` header is present it must equal `body.idempotencyKey`, otherwise
  `400 idempotency_key_mismatch`. Keys are scoped per profile **and** per operation, retained
  for 7 days (bounded to 256 records per profile/operation; oldest evicted). The same key
  returns the stored outcome byte-for-byte with the header `Idempotency-Replayed: true` and
  never credits twice. One request may be in flight per key; a concurrent duplicate returns
  `409 idempotency_in_flight` with `Retry-After: 1` (the reference handler is synchronous, so
  in-flight is an atomic check-set critical section; the persistent store must enforce the
  same uniqueness transactionally, as the synchronous durable store does). This is compatible with the existing browser client
  `src/app/save-api.ts`, which POSTs `/api/idle/claim` and `/api/idle/boost` with header
  `idempotency-key` and body `{ "idempotencyKey": "..." }`.
- **Settings model:** `settings` is the `HudSettings` object from
  `src/contracts/hud-bridge.ts` (same keys/defaults as `src/app/settings-store.ts`):
  `textScale` (`100|115|125|145`), `highContrast`, `reduceMotion`, `haptics`, `colorblind`
  (`off|deuteranopia|protanopia|tritanopia`), `enemyHpPatterns`, `flashIntensity`
  (`off|low|full`), `oneThumb`, `autoBattleDefault` (booleans), `audio`
  `{ master, music, sfx }` (finite numbers 0..1). Settings live inside the profile save and
  are versioned by the save `schemaVersion`; each key has a server `settingsMeta[key] =
  { updatedAtMs, sequence }` used for per-key last-write-wins merges.

## 3. Error shape

All non-2xx responses except `/healthz` 503 use:

```json
{
  "error": {
    "code": "validation_error",
    "message": "human-readable summary",
    "details": { "issues": [{ "path": "settings.textScale", "message": "..." }] }
  },
  "serverTimeMs": 1800000000000
}
```

`details` is omitted when not applicable. `PUT /api/save` conflicts additionally include
`serverSequence`, `conflict`, and `save` at the top level (§5).

| HTTP | `error.code` | Meaning |
| --- | --- | --- |
| 400 | `invalid_json` | Body missing (where required) or not valid JSON. |
| 400 | `validation_error` | Schema/type/bounds failure; `details.issues[]` lists field paths. |
| 400 | `missing_idempotency_key` | Claim/boost body omitted `idempotencyKey`. |
| 400 | `idempotency_key_mismatch` | `Idempotency-Key` header differs from body key. |
| 401 | `unauthorized` | Missing/malformed/unknown token (`details.reason` = `missing_token` or `invalid_token`) or expired session (`session_expired`). |
| 404 | `not_found` | Unknown route. |
| 405 | `method_not_allowed` | Known route, wrong method; `Allow` header and `details.allowed`. |
| 409 | `save_conflict` | `baseSequence` is stale or ahead; newer server sequence wins. |
| 409 | `boost_unavailable` | No boosts available. |
| 409 | `boost_already_armed` | A boost is already armed and another boost remains. |
| 409 | `idempotency_in_flight` | Same idempotency key currently in progress. |
| 413 | `payload_too_large` | Body exceeds the byte limit. |
| 415 | `unsupported_media_type` | Non-empty body without `application/json`. |
| 429 | `rate_limited` | Rate limit exceeded; `Retry-After` header (seconds) and `details.retryAfterMs`. |
| 500 | `internal_error` | Unexpected server failure (no internal details leaked). |

## 4. Rate limits

Defaults are fixed-window per scope/subject; all windows are 60,000 ms. Over-limit responses
return `429 rate_limited` with `Retry-After` and `details: { scope, limit, windowMs,
retryAfterMs }`. Request rate checks happen after authentication (for protected endpoints),
before body parsing, and count replays. Authenticated scopes are keyed by profile id; guest
creation is keyed by the socket `remoteAddress` only.

| Scope | Default limit | Subject |
| --- | --- | --- |
| `guestCreate` | 10 / min | socket source address |
| `save` | 30 / min | profile id |
| `claim` | 10 / min | profile id |
| `boost` | 10 / min | profile id |
| `telemetry` | 12 / min | profile id |
| `accountDelete` | 5 / min | profile id |

The reference handler accepts `rateLimits` overrides for tests; the defaults above are the contract.
Behind `tailscale serve` every proxied request arrives from loopback, so tailnet clients
share one `guestCreate` bucket; this is deliberate for a single household and avoids
trusting spoofable forwarded/Tailscale headers.

## 5. Endpoints

### 5.1 `GET /healthz` (public)

Unauthenticated health probe for the systemd/probe timer and monitoring (research brief
§1.7). No secrets. Shape:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "release": "dev",
  "db": "ok",
  "disk_free_mb": 5200
}
```

- `status`: `"ok"` or `"degraded"`.
- `version`: service/package version; `release`: release/build marker.
- `db`: `"ok"` or `"error"` (reference handler: injected snapshot, default ok; local
  service entry: ok while the durable store is loaded/operational; a future storage-engine
  probe can replace this).
- `disk_free_mb`: non-negative integer MiB free on the state filesystem (local service
  entry probes the state directory with `statfs` when available; handler default/injected
  value otherwise).
- **200** when `db == "ok"` and `disk_free_mb >= 100`; **503** with the same body shape
  (status `"degraded"`) otherwise. Probe timers should alert after 2 consecutive failures.
  `scripts/health-probe.mjs` implements this (default `--fail-threshold 2`), and the
  versioned `deploy/systemd/towerrpg-health.timer` + `towerrpg-health.service` run it
  every 60s with journal output (`docs/DEPLOY.md`, `docs/RUNBOOK.md`).
- Other methods: `405 method_not_allowed` (`Allow: GET`).

### 5.2 `GET /api/config` (public)

Serves the active versioned balance configuration with a bundled-default fallback marker.
The default is `TIER1_BALANCE_CONFIG` (`configVersion: "tier1-v1"`, `schemaVersion: 1`)
validated by `validateBalanceConfig` in `src/game/balance/config.ts`.

Response **200** (header `X-Config-Version: <configVersion>`):

```json
{
  "ok": true,
  "schemaVersion": 1,
  "configVersion": "tier1-v1",
  "source": "bundled",
  "fallback": false,
  "fallbackReason": null,
  "serverTimeMs": 1800000000000,
  "config": { "schemaVersion": 1, "configVersion": "tier1-v1", "...": "BalanceConfig" }
}
```

- `source`: `"override"` when a valid configured override is active, otherwise `"bundled"`.
- If an override was supplied but failed schema validation, the service serves the bundled
  config with `source: "bundled"`, `fallback: true`, `fallbackReason: "override_invalid"`
  (no raw validation details are exposed). With no override, `fallback: false`,
  `fallbackReason: null`.
- The active config drives progress/claim idle progression (cap and gates). Malformed
  drafts are rejected by the validator; tuning changes bump `configVersion`, structural
  changes bump `schemaVersion`.
- Wrong method: `405` (`Allow: GET`). No auth/rate limit.

### 5.3 `POST /api/auth/guest` (public, rate-limited `guestCreate`)

Creates a new single-household guest profile and its bearer session. No public account,
email or password; no shared secret ships in the client bundle. Optional request body
(empty body or `{}` accepted):

```json
{ "displayName": "Kael", "archetype": "Vanguard" }
```

Validation: `displayName` 1..24 characters after trimming, no control characters (default
`"Wanderer"`); `archetype` 1..32 characters matching `[A-Za-z][A-Za-z0-9 '-]*` (default
`"Vanguard"`); unknown fields rejected.

Response **201**:

```json
{
  "ok": true,
  "serverTimeMs": 1800000000000,
  "profile": {
    "id": "p_0123456789abcdef0123456789abcdef",
    "displayName": "Kael",
    "archetype": "Vanguard",
    "createdAtMs": 1800000000000,
    "updatedAtMs": 1800000000000
  },
  "session": {
    "token": "<64 lowercase hex characters>",
    "createdAtMs": 1800000000000,
    "expiresAtMs": 1802592000000
  },
  "serverSequence": 0
}
```

- `session.token` is 256 bits of server randomness (64 hex characters), returned **once**;
  the server stores only `SHA-256(token)`. Client persists it locally (e.g. localStorage/
  IndexedDB) and sends it as `Authorization: Bearer <token>`. Default session TTL: 30 days.
- Tokens are never placed in URLs or cookies; this avoids the LAN-HTTP vs Tailscale-HTTPS
  `Secure` cookie split and CSRF via ambient credentials.
- Errors: `400 validation_error`, `413`, `415`, `429 rate_limited`.

### 5.4 `GET /api/auth/session` (authenticated)

Returns the current profile/session summary; does not echo the token.

Response **200**:

```json
{
  "ok": true,
  "serverTimeMs": 1800000000000,
  "serverSequence": 0,
  "profile": { "id": "p_...", "displayName": "Kael", "archetype": "Vanguard", "createdAtMs": 1800000000000, "updatedAtMs": 1800000000000 },
  "session": { "createdAtMs": 1800000000000, "expiresAtMs": 1802592000000 }
}
```

Errors: `401 unauthorized` (reason `missing_token` / `invalid_token` / `session_expired`).

### 5.5 `POST /api/auth/logout` (authenticated)

Revokes the presented session token immediately; the profile, save and telemetry remain.
No body required. Response **200**:

```json
{ "ok": true, "serverTimeMs": 1800000000000, "revokedAtMs": 1800000000000 }
```

After logout the token returns `401 unauthorized` (`invalid_token`). Errors: `401`; `405`
for wrong method.

### 5.6 `GET /api/progress` (authenticated)

Computes idle progression from **server-issued** elapsed time since the profile's
`lastIdleAtMs`. It is read-only: it does not credit resources, change `lastIdleAtMs`,
or increment `serverSequence` (repeated calls at the same clock return the same body).
Client query parameters or headers are not trusted for time (`?now=` is ignored).

Rules (using the active balance config):

- `awayMs = max(0, serverTimeMs - lastIdleAtMs)`.
- `capMs = round(config.idle.offlineCapHours * 3,600,000)`; for `tier1-v1` this is
  **28,800,000 ms (8 h)**. `appliedMs = min(awayMs, capMs)`; `capped = awayMs > capMs`;
  `remainingCapMs = max(0, capMs - awayMs)`.
- Idle simulation starts from the persisted `floorCleared`/`idleProgressMs`, runs the
  deterministic seeded idle model in `src/game/balance/simulator.ts` (`advanceSimulation`,
  mode `"idle"`, server-side seed derived from the profile seed + epoch), and **never
  advances through an elite/boss floor gate**. At an elite gate it stops advancing and
  farms the highest cleared floor (Tier 1: floor 4 before elite floor 5, reported as
  `stoppedAtGate: 5`). At the final tier/boss floor (`floorCleared == floorCount`) it
  reports `stoppedAtTierGate: true`; because the Tier 1 boss floor 10 is idle-unwinnable
  in the balance config (`idleWinnable: false`), idle progression stalls there with zero
  clears/rewards until active play advances the tier. Gate floors come from config.
- Rewards are a pending preview (not credited until claim). If a boost is armed and
  rewards are positive, the preview shows the doubled `rewards` along with `baseRewards`.

Response **200**:

```json
{
  "ok": true,
  "serverTimeMs": 1800000000000,
  "serverSequence": 0,
  "profile": { "id": "p_...", "displayName": "Kael", "archetype": "Vanguard", "createdAtMs": 0, "updatedAtMs": 0 },
  "progress": {
    "awayMs": 1800000,
    "appliedMs": 1800000,
    "capMs": 28800000,
    "capped": false,
    "remainingCapMs": 27000000,
    "elapsedMs": 1800000,
    "floorClearedBefore": 0,
    "floorClearedAfter": 4,
    "floorCount": 10,
    "progressMs": 312000,
    "stoppedAtGate": 5,
    "stoppedAtTierGate": false,
    "stoppedAtUnwinnable": null,
    "clears": { "total": 98, "byFloor": [53, 44, 39, 34, 0, 0, 0, 0, 0, 0] },
    "baseRewards": { "gold": 2318, "emberShards": 4 },
    "rewards": { "gold": 2318, "emberShards": 4 },
    "boost": { "armed": false, "applied": false, "multiplier": 1 },
    "boostsAvailable": 1
  },
  "resources": { "gold": 0, "emberShards": 0, "gems": 0 }
}
```

`resources` are the currently persisted resources; `progress.rewards` is the unclaimed
preview. `clears.byFloor` is indexed floor 1..`floorCount`. Errors: `401`.

### 5.7 `GET /api/save` (authenticated)

Returns the authoritative profile save view:

```json
{
  "ok": true,
  "serverTimeMs": 1800000000000,
  "serverSequence": 2,
  "save": {
    "schemaVersion": 1,
    "player": { "name": "Kael", "archetype": "Vanguard" },
    "progress": { "floorCleared": 1, "floorCount": 10, "idleProgressMs": 0, "lastIdleAtMs": 1800000000000 },
    "resources": { "gold": 100, "emberShards": 2, "gems": 0 },
    "boosts": { "available": 1, "armed": false },
    "settings": {
      "textScale": 125,
      "highContrast": false,
      "reduceMotion": false,
      "haptics": true,
      "colorblind": "deuteranopia",
      "enemyHpPatterns": false,
      "flashIntensity": "low",
      "oneThumb": true,
      "autoBattleDefault": true,
      "audio": { "master": 0.7, "music": 0.7, "sfx": 0.7 }
    },
    "settingsMeta": {
      "textScale": { "updatedAtMs": 1800000000000, "sequence": 1 },
      "audio": { "updatedAtMs": 1800000000000, "sequence": 0 },
      "...": "one entry per settings key"
    },
    "updatedAtMs": 1800000000000
  }
}
```

### 5.8 `PUT /api/save` (authenticated, rate-limited `save`)

Applies a validated client save update with optimistic concurrency on `serverSequence`.

Request (strict schema; unknown fields rejected):

```json
{
  "schemaVersion": 1,
  "baseSequence": 1,
  "player": { "name": "Kael", "archetype": "Vanguard" },
  "progress": { "floorCleared": 2 },
  "resources": { "gold": 250, "emberShards": 4, "gems": 0 },
  "settings": { "textScale": 125, "audio": { "master": 0.5, "music": 0.5, "sfx": 0.5 } }
}
```

- `schemaVersion`: must be `1`.
- `baseSequence`: non-negative integer; must equal the profile's current `serverSequence`.
- At least one of `player`, `progress`, `resources`, `settings` must be present; each
  present object must contain at least one field.
- `player` (partial): `name` 1..24 trimmed characters, no control characters; `archetype`
  1..32 matching `[A-Za-z][A-Za-z0-9 '-]*`.
- `progress.floorCleared`: integer in `[0, config.tier.floorCount]` (10 for Tier 1), must
  not decrease, and may increase by at most **1** per save (active play advances one floor
  at a time; idle claims advance floors server-side). Advancing resets `idleProgressMs` to 0.
- `resources` (partial, at least one field): `gold` integer `[0, 1_000_000_000_000]`,
  `emberShards` integer `[0, 1_000_000_000]`, `gems` integer `[0, 1_000_000_000]`.
  Decreases are allowed (spending). Per-save increase bounds: gold `+1_000_000`,
  emberShards `+1_000`, gems `+1_000` compared with the server's current resources;
  larger jumps return `400 validation_error` (`increase exceeds the rate bound`).
- `settings` (partial, at least one key): keys and value bounds exactly as §2; unknown
  keys are rejected; `audio` must include all three channels `master`, `music`, `sfx`,
  each a finite number in `[0, 1]`.
- **Sequence conflict resolution (newer server sequence wins):**
  - `baseSequence < serverSequence`: the update is stale and is **not applied**. Response
    **409** `save_conflict` with `details.reason: "stale"`, top-level `serverSequence`,
    `conflict: { reason }`, and the authoritative `save`. Clients reconcile from this body
    and retry with the returned sequence.
  - `baseSequence > serverSequence`: invalid/future sequence. Response **409**
    `save_conflict` with `details.reason: "ahead"`, same authoritative fields; nothing
    applied.
  - `baseSequence == serverSequence`: accepted. The server applies the update, assigns
    `serverSequence + 1`, sets `updatedAtMs = serverTimeMs`, and returns **200**:

    ```json
    { "ok": true, "serverTimeMs": 1800000000000, "serverSequence": 2, "conflict": false, "save": { "schemaVersion": 1, "...": "SaveView" } }
    ```

- **Settings last-write-wins per key:** an accepted save changes only the settings keys
  present in the request. Each changed key is stamped with the server timestamp
  `updatedAtMs = serverTimeMs` and the new `serverSequence` in `settingsMeta[key]`; all
  untouched keys keep their values and older metadata. A later accepted write to the same
  key wins (newer server timestamp/sequence); updates to different keys merge. There is no
  client-supplied settings timestamp — the server stamps every write.
- **Validation errors:** `400 validation_error` with `details.issues[]` for schema/type/
  bound failures (checked before sequence conflict), `400 invalid_json`, `413`, `415`,
  `429`, `401`.
- `PUT /api/save` is not idempotency-keyed; retrying a stale request safely returns `409`
  and never overwrites newer state. Use `GET /api/save` after conflicts.

### 5.9 `POST /api/idle/claim` (authenticated, rate-limited `claim`, idempotent)

Commits the idle progression preview for server-issued elapsed time up to `serverTimeMs`.

Request body (strict):

```json
{ "idempotencyKey": "claim-178..." }
```

Optional `Idempotency-Key` header must match the body key. Missing key:
`400 missing_idempotency_key`; bad format: `400 validation_error`; mismatch:
`400 idempotency_key_mismatch`. The path, method, body key and `Idempotency-Key` header
match `src/app/save-api.ts`.

Behavior:

- Uses the same computation as `GET /api/progress` at claim time. `awayMs` is the raw
  server-measured elapsed time; `appliedMs = min(awayMs, capMs)` (8 h cap for `tier1-v1`);
  time beyond the cap is forfeited when claimed. The claim consumes the full elapsed period
  by setting `lastIdleAtMs = serverTimeMs` (also when the cap was hit). Idle progression
  stops advancing floors at elite/boss gates (reports `stoppedAtGate` / `stoppedAtTierGate`)
  and farms the highest cleared floor before an elite gate; at the Tier 1 boss floor 10 it
  stalls (boss is idle-unwinnable). `floorClearedAfter`, `progressMs`, `clears` and
  `rewards` are committed.
- Server-side deterministic RNG seed advances per profile/period; a repeated `GET /progress`
  at the same clock produces the same preview as the claim.
- Adds `claim.rewards` to `resources` (clamped to the resource maxima in §5.8), increments
  `serverSequence` by 1, and sets `updatedAtMs = serverTimeMs`. If a boost is armed and
  rewards are positive, `rewards` are doubled (`boostApplied: true`, `boostMultiplier: 2`)
  and the boost is consumed; if rewards are zero (e.g. immediate second claim), the boost
  stays armed.
- **Idempotency:** the same key (per profile + `"claim"` scope) returns the exact stored
  response body and original status with `Idempotency-Replayed: true`; resources and
  sequence are not changed again. A different key immediately after a claim returns a
  200 with `appliedMs: 0` and zero rewards (single credit).
- Concurrent duplicate key: `409 idempotency_in_flight` with `Retry-After: 1`.

Response **200**:

```json
{
  "ok": true,
  "serverTimeMs": 1800000000000,
  "serverSequence": 1,
  "claim": {
    "idempotencyKey": "claim-178...",
    "awayMs": 1800000,
    "appliedMs": 1800000,
    "capMs": 28800000,
    "capped": false,
    "elapsedMs": 1800000,
    "rewards": { "gold": 2318, "emberShards": 4 },
    "baseRewards": { "gold": 2318, "emberShards": 4 },
    "boostApplied": false,
    "boostMultiplier": 1,
    "clears": { "total": 98, "byFloor": [53, 44, 39, 34, 0, 0, 0, 0, 0, 0] },
    "floorClearedBefore": 0,
    "floorClearedAfter": 4,
    "floorCount": 10,
    "progressMs": 312000,
    "stoppedAtGate": 5,
    "stoppedAtTierGate": false,
    "stoppedAtUnwinnable": null
  },
  "resources": { "gold": 2318, "emberShards": 4, "gems": 0 },
  "boosts": { "available": 1, "armed": false }
}
```

Errors: `400`, `401`, `409 idempotency_in_flight`, `413`, `415`, `429` (and stored domain
`409`s are not produced by claim).

### 5.10 `POST /api/idle/boost` (authenticated, rate-limited `boost`, idempotent)

Consumes one available boost and arms a ×2 reward multiplier (`BOOST_REWARD_MULTIPLIER = 2`)
for the next idle claim that has positive rewards. Profiles start with 1 free boost; no
refill schedule is defined in this Phase 1 contract (a later balance decision).

Request body and idempotency rules are identical to claim (`{ "idempotencyKey": "..." }`,
optional matching `Idempotency-Key` header, scope `"boost"`).

- If `boostsAvailable == 0`: **409 `boost_unavailable`** (stored against the key; no
  `serverSequence` change).
- Else if a boost is already armed: **409 `boost_already_armed`** (stored; no sequence
  change, no boost consumed).
- Otherwise: decrements `boostsAvailable`, sets `armed = true`, increments `serverSequence`
  by 1, returns **200**:

```json
{
  "ok": true,
  "serverTimeMs": 1800000000000,
  "serverSequence": 1,
  "boost": {
    "idempotencyKey": "boost-178...",
    "appliesTo": "next_idle_claim",
    "boostMultiplier": 2,
    "boostArmed": true,
    "boostsAvailable": 0
  },
  "boosts": { "available": 0, "armed": true }
}
```

- The same key replays the stored outcome (body/status identical, `Idempotency-Replayed:
  true`) without consuming another boost. An armed boost has no expiry in Phase 1; it is
  consumed by the next claim with positive rewards and survives zero-reward claims.
- Errors: `400`, `401`, `409 boost_unavailable`, `409 boost_already_armed`,
  `409 idempotency_in_flight`, `413`, `415`, `429`.

### 5.11 `POST /api/telemetry` (authenticated, rate-limited `telemetry`)

Batches privacy-preserving client telemetry; bounded ingestion, no secrets or PII beyond
the documented fields. Body max 64 KiB; batch max 50 events.

Request (strict schema; unknown fields rejected at every level):

```json
{
  "schemaVersion": 1,
  "client": {
    "appVersion": "0.1.0",
    "platform": "android",
    "deviceClass": "mid",
    "renderer": "webgl2"
  },
  "events": [
    { "name": "app_load", "value": 1234, "tags": { "tier": "mid", "outcome": "ok" } },
    { "name": "frame_time", "value": 16.7 },
    { "name": "save_result", "tags": { "outcome": "success" } }
  ]
}
```

- `schemaVersion`: must be `1`.
- `client` optional; allowed keys only: `appVersion` (1..32 chars matching
  `[A-Za-z0-9.+_-]`), `platform` (`android|ios|desktop|other`), `deviceClass`
  (`low|mid|high|unknown`), `renderer` (`webgl2|webgpu|unknown`). Raw user agents, GPU
  strings, names, emails, IPs and tokens are not accepted.
- `events`: array of **1..50** objects. Each event has:
  - `name` (required): one of `app_load`, `frame_time`, `render_tier`, `draw_calls`,
    `context_loss`, `context_recovery`, `save_result`, `api_latency`, `session_start`,
    `session_end`, `idle_return`, `idle_claim`, `idle_boost`, `install_event`, `onboarding`,
    `economy_funnel`, `client_error`.
  - `value` (optional): finite number in `[-1e9, 1e9]` (e.g. ms, count, tier code).
  - `tags` (optional): object with at most 8 entries; keys match
    `[a-z][a-z0-9_]{0,23}`; values are finite numbers in `[-1e9, 1e9]` or short machine
    tokens 1..32 chars matching `[A-Za-z0-9._:-]` (no free-form text, spaces, `@`/emails,
    names or secrets).
- The server assigns `receivedAtMs = serverTimeMs` when the batch is accepted; client
  clocks are not trusted. Stored per profile up to 5,000 events (oldest batches evicted).
- Response **202**:

```json
{ "ok": true, "accepted": 3, "receivedAtMs": 1800000000000, "serverTimeMs": 1800000000000 }
```

Errors: `400 validation_error`, `401`, `413`, `415`, `429`.

### 5.12 `DELETE /api/account` (authenticated, rate-limited `accountDelete`)

Self-serve account/profile deletion. No body required. Removes the profile, all of its
sessions (every device token), save/settings, claim/boost idempotency records, telemetry
batches/events and profile-scoped rate-limit buckets. Response **200**:

```json
{
  "ok": true,
  "profileId": "p_...",
  "deletedAtMs": 1800000000000,
  "serverTimeMs": 1800000000000,
  "deleted": { "sessions": 1, "idempotencyKeys": 2, "telemetryBatches": 1, "telemetryEvents": 3 }
}
```

After deletion, the old bearer token returns `401 unauthorized` (`invalid_token`) on every
protected endpoint; a new guest can be created normally. A second delete with the same
token also returns `401`. Errors: `401`, `405`, `429`.

## 6. Phase 2 local store implementation and tests

- `src/server/contract.ts` — schema versions, limits, defaults (`DEFAULT_SETTINGS`,
  `DEFAULT_RATE_LIMITS`), telemetry enums, request/response types.
- `src/server/store.ts` — the Map-shaped store seam plus two implementations:
  - `createInMemoryStore()` for tests/ephemeral handlers (`profiles`, `sessions` keyed by
    token hash, `idempotency`, `telemetry`).
  - `createDurableStore({ stateDir, filename?, now?, logger? })` for the local service:
    loads/saves `<stateDir>/state.json` (`format: "towerrpg.state"`, `schemaVersion: 1`;
    profiles, sessions, completed idempotency records with their stored responses, and
    telemetry batches). Persistence uses a same-directory temp file, `fsync` and atomic
    `rename` with mode `0600`; only SHA-256 token hashes are written (never raw bearer
    tokens). No state directory or state file is committed to git.
  - The API handler calls `store.persist()` after each mutating operation (guest creation,
    logout, session expiry cleanup, `PUT /api/save`, claim, boost, telemetry, account
    deletion). Rate-limit buckets stay in-memory per process and reset on service restart.
  - **Load validation and corrupt-store recovery:** the whole file is validated strictly
    (schema version, known keys, profile/settings/resource bounds, session and idempotency
    foreign keys, telemetry event schema). A malformed JSON file or schema-invalid state is
    quarantined as `state.json.corrupt-<timestamp>[-n]` (never overwritten), a warning is
    logged, and the store starts empty rather than crashing; the next mutation writes a
    fresh valid state file.
  - **Idempotency across restarts:** a completed claim/boost record with its response is
    persisted atomically with the profile mutation. After a restart the same idempotency key
    returns the stored response body/status with `Idempotency-Replayed: true` and does not
    credit again; a different key immediately after a claim returns zero rewards. In-flight
    markers are memory-only because the handler is synchronous and persists only completion,
    so a crash before persist leaves the previous state and a retry safely recomputes.
- `src/server/validate.ts` — strict validators for guest, settings patch, save update and
  telemetry batch (collects path-tagged issues, never trusts client types).
- `src/server/idle.ts` — pure idle preview using the balance simulator
  (`src/game/balance/simulator.ts`) with the active config, 8 h cap and gate stops; uses
  server-derived deterministic RNG seeds.
- `src/server/handler.ts` — DOM-free pure request handler `createApiHandler(options)`:
  `handle({ method, path, headers, body, remoteAddress }) -> { status, headers, body }`.
  Options: injected `now` clock, `randomBytes`, `store` (in-memory or durable), `configOverride`,
  `service`, `health`, `sessionTtlMs`, `initialBoosts`, `rateLimits`, `maxBodyBytes`.
- `src/server/http-server.mjs` — optional `node:http` adapter (`createHttpServer`,
  `startHttpServer`) listening on `127.0.0.1:0` by default, returning `{ url, port, close }`;
  when `staticDir` is supplied it also serves the built PWA (with SPA index fallback and
  traversal-safe path resolution) from the same origin.
- `src/server/main.mjs` — local service entry (`npm start`): durable store in
  `TOWER_RPG_STATE_DIR`, API + built `dist/` on `TOWER_RPG_HOST:TOWER_RPG_PORT`, graceful
  SIGINT/SIGTERM close.
- **Shell save wiring (Phase 2 slice 2):** `src/app/save-api.ts` persists the guest session
  descriptor (bearer token + profile metadata, never committed) under localStorage key
  `towerrpg.session.v1`; `src/main.ts` restores the session/save on boot (or creates a guest
  on first load), applies server settings and floor/resources to the shared store and HUD
  snapshot, sends settings/progress via `PUT /api/save` (optimistic `baseSequence`,
  monotonic floor and bounded resource deltas), and relays claim/boost with the bearer
  token and per-sheet idempotency keys. The HUD bridge contract is unchanged.
- Tests: `test/api-contract.test.mjs` exercises the handler directly and the HTTP adapter on
  `127.0.0.1:0` for every endpoint; `test/save-persistence.test.mjs` covers durable
  round-trip validation, persistence across reload/service restart, claim/boost replay after
  restart, corrupt-store quarantine recovery and static serving; `test/save-shell.test.mjs`
  covers localStorage session validation, shell save sync across reload+restart, expired/
  offline session bootstrap and save-client bearer/response wiring. Run with `npm test`
  (and `npm run typecheck`, `npm run build`).
- Reproducible local check: `npm run verify:persistence` starts `src/server/main.mjs`
  twice against a temp state directory and asserts guest/save/claim replay survive both
  restarts without double-crediting.
- Quick local HTTP smoke (ephemeral loopback port): `node --import tsx --input-type=module -e 'import { startHttpServer } from "./src/server/http-server.mjs"; const s = await startHttpServer(); console.log(s.url); await s.close();'`.

No new runtime dependency is added; `@types/node` is a dev-only type dependency for the
server store. Node 18.19.1 (host) and Node 20+ (CI/engines) are supported by the local
service.

### Phase 3 slice 1 storage decision (2026-12-29, decided)

**Keep the durable JSON store (`createDurableStore`, `state.json`); do not adopt
`node:sqlite` in Phase 3 slice 1.**

- Scope is a single household on one home host: one Node process, synchronous
  handler/store with no multi-writer contention. The existing store already provides the
  required durability and recovery: same-directory temp file + `fsync` + atomic `rename`
  with mode `0600`, strict whole-file load validation, and quarantine of a corrupt file
  as `state.json.corrupt-<timestamp>[-n]` without overwriting it (`test/save-persistence.test.mjs`).
- Host compatibility: the home host runs Node 18.19.1; `node:sqlite` only exists in
  Node 22.5+ (still experimental without a flag in early releases), and a third-party
  SQLite binding would add a native runtime dependency. JSON needs neither.
- Chain-of-trust invariants are preserved unchanged by the JSON store and any future
  replacement: only SHA-256 token hashes are persisted (never raw bearer tokens),
  timestamps are server-issued and monotonic-clamped, `serverSequence` is monotonic per
  profile, claim/boost idempotency keys are unique/replayable with their stored response
  committed atomically with the profile mutation, and telemetry is bounded
  (`MAX_TELEMETRY_STORED_EVENTS_PER_PROFILE`).
- Revisit only if a concrete need appears (e.g. multiple writer processes, large state
  size, or Node 22+ becoming the host baseline); any SQLite proposal must justify Node
  18/20 compatibility and preserve the invariants above.

## 7. Compatibility notes

- `src/app/save-api.ts` continues to work unchanged: `POST /api/idle/claim` and
  `POST /api/idle/boost`, headers `content-type: application/json` and
  `idempotency-key`, body `{ idempotencyKey }`. The client treats any 2xx as
  `{ ok: true }` and non-2xx/network failure as `{ ok: false, error }`; the documented
  response bodies are what the shell relays to the HUD in Phase 2.
- HUD `SessionReturnPayload` fields map to progress/claim fields (`awayMs`, `capMs`,
  `floorHeld`, `rewards`, `boosts.available`); the shell is responsible for formatting.
- `settings` inside the save matches `HudSettings` from `src/contracts/hud-bridge.ts`
  (Q-06: versioned save, server-timestamp per-key last-write-wins).
- Phase 2 slice 2 adds the durable local file store, shell guest/session/save wiring and
  static `dist/` serving through `npm start`.
- Phase 3 slice 1 adds the always-on home-host systemd user unit and deploy artifacts
  (`deploy/systemd/`, `docs/DEPLOY.md`), health-probe script/timer
  (`scripts/health-probe.mjs`, `deploy/systemd/towerrpg-health.*`), bounded soak check
  (`scripts/soak-lan.mjs`, `test/soak-lan.test.mjs`), and records the keep-JSON storage
  decision above; LAN and human-only Tailscale access are documented in `docs/DEPLOY.md`.
  Backup/restore drill and org-inbox alert delivery remain queued as gated Phase 3 slice
  2 (`docs/RUNBOOK.md`).
