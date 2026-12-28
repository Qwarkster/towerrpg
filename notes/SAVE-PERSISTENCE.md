# TowerRPG Phase 2 slice 2 — local save API + persistence

Status: implemented 2026-12-28 (Phase 2 slice 2). Owner: implementer.
Contract: `docs/API-CONTRACT.md` (updated §1, §5.1, §6, §7).

## What changed

- **Durable local store** behind the existing `src/server/store.ts` Map seam:
  `createDurableStore({ stateDir })` persists profiles, sessions (token SHA-256 hashes only),
  completed claim/boost idempotency records with their stored responses, and telemetry
  batches to `<stateDir>/state.json`.
  - Atomic write: same-directory temp file, `fsync`, mode `0600`, `rename` into place.
  - The API handler calls `store.persist()` after each mutating operation; `GET` routes do
    not rewrite state. Claim/boost completion is persisted together with the profile
    mutation, so replay after a service restart returns the stored response body/status
    with `Idempotency-Replayed: true` and never double-credits.
  - Strict load validation (format version, keys, settings/resource bounds, foreign keys,
    telemetry schema). A corrupt/invalid `state.json` is quarantined as
    `state.json.corrupt-<timestamp>[-n]` and the store starts clean instead of crashing.
  - Rate-limit buckets remain in-memory per process and reset on restart (unchanged
    contract behavior). In-flight idempotency markers are memory-only; only completion is
    durable, so a pre-persist crash leaves the previous state and a retry recomputes.
- **Local service entry** (`src/server/main.mjs`, `npm start`):
  - Serves the API and the built `dist/` PWA from one local origin (optional `staticDir`
    support in `src/server/http-server.mjs` with traversal-safe paths and SPA fallback).
  - Defaults: `TOWER_RPG_HOST=127.0.0.1`, `TOWER_RPG_PORT=8788`,
    `TOWER_RPG_STATE_DIR=./.towerrpg-state`, `TOWER_RPG_DIST_DIR=dist`,
    `TOWER_RPG_RELEASE=local`. Health probes the durable store/disk; SIGINT/SIGTERM closes
    cleanly.
  - Vite dev/preview proxies `/api` and `/healthz` to `TOWER_RPG_API_URL` (default
    `http://127.0.0.1:8788`) so `npm run dev` can talk to the local service.
- **Live shell/save wiring** (`src/app/save-api.ts`, `src/app/settings-store.ts`,
  `src/main.ts`):
  - The guest session descriptor (bearer token + profile metadata) is stored in
    localStorage under `towerrpg.session.v1`; settings remain under
    `towerrpg.settings.v1` and are now mirrored into the server save. Nothing is committed.
  - On boot the shell restores the stored token with `GET /api/save`; an absent/expired
    token creates a guest via `POST /api/auth/guest` and saves the new descriptor. Network
    failures fall back to local settings without throwing into the render loop.
  - Server settings/floor/resources/player seed the shared settings store and combat
    snapshot, so a page reload visibly restores progress. Settings edits are written with a
    short debounce via `PUT /api/save`; combat floor/resource changes are synced with
    optimistic `baseSequence`, monotonic floor (+1 max per save) and bounded resource
    increments.
  - Claim/boost POSTs now include the bearer token and use the existing per-sheet
    idempotency keys; claim responses are relayed to the HUD unchanged and applied to the
    snapshot/save cache. The HUD bridge contract is unchanged.
- No new runtime dependency; `@types/node` is a dev-only type dependency. No SQLite
  (`node:sqlite`) is used yet.

## Phase 2 vs Phase 3 decision

Phase 2 needs local persistence on the home host without committing to the always-on
service design. File-backed JSON behind the existing Map seam is the smallest sound option
for a single-household local service and keeps all existing contract tests valid. The
Phase 3 decision (systemd user unit, LAN/Tailscale serving, storage engine/SQLite,
backup/restore drill, monitoring) is deliberately still open; any Phase 3 store must
preserve the same token hashes, server timestamps, monotonic sequence, idempotency
uniqueness and telemetry bounds.

## Verification

```bash
npm test
npm run typecheck
npm run build
npm run verify:persistence
```

`npm run verify:persistence` starts the real `src/server/main.mjs` entry twice against a
temporary state directory, creates a guest, saves floor/resources/settings, arms a boost,
stores a claim, restarts the service, checks the token/save/claim replay, writes more
progress, restarts again and asserts the final state.

Manual local check:

```bash
npm run build
TOWER_RPG_STATE_DIR=/tmp/towerrpg-state npm start
# open http://127.0.0.1:8788, interact, reload the page, then stop and restart the
# service with the same state dir; the guest token in localStorage + GET /api/save
# restores floor/resources/settings/boost state.
```

Tests added:

- `test/save-persistence.test.mjs`: durable round-trip + validation, reload/service-restart
  persistence, claim/boost replay after restart, corrupt-store quarantine recovery, static
  + API same-origin serving.
- `test/save-shell.test.mjs`: localStorage session validation, shell save sync across
  reload + restart, expired/offline bootstrap, bearer/response wiring, controller restore
  and claim-reward application.

## Limits / follow-ups

- Single-process synchronous persistence (appropriate for single-household LAN/Tailscale);
  no multi-writer locking or backup rotation yet (Phase 3 backup/restore).
- Rate limits reset on restart (documented contract behavior).
- No public accounts or cross-origin account linking (unchanged Phase 1 scope).
- Local service binds loopback by default; LAN/Tailscale/systemd deployment remains Phase 3.
