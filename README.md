# towerrpg

TowerRPG: a browser-served, mobile-first 3D idle/semi-interactive RPG set in a tower, dungeon, cave or mountain (Three.js + TypeScript + Vite).

## Stack

- TypeScript + Vite 6, `three@0.188.0` (MIT), Node.js 20+ for tooling.
- `node:test` (via `tsx` for TypeScript sources) as the unit-test runner.
- WebGL2 is the default renderer for v1. `WebGPURenderer` is opt-in behind
  `?quality=high&webgpu=1` (or `?renderer=webgpu`); `?forceWebGL=1` forces the
  WebGL2 backend for QA.

## Commands

```bash
npm install       # install dependencies (node_modules/)
npm test          # unit tests (what CI/PR evidence runs)
npm run typecheck # tsc --noEmit
npm run build     # tsc --noEmit && vite build -> dist/
npm run dev       # Vite dev server (proxies /api and /healthz to TOWER_RPG_API_URL)
npm start         # local service: durable store + API + built dist/ (run npm run build first)
npm run verify:persistence # scripted check: state survives reload + service restart
npm run verify:deploy  # /healthz 200 + built dist/ + SHA-256-only state + SIGTERM smoke
npm run soak:lan       # bounded concurrent LAN/Tailscale soak + restart persistence
npm run health:probe   # /healthz probe (exit 1 after 2 consecutive failures; see docs/DEPLOY.md)
npm run preview   # serve the built bundle
npm run assets:build  # deterministic hero + crypt archetype LOD rebuild + manifest verification (Node 20+)
npm run assets:verify # verify public/assets/manifest.json and LOD artifacts offline
npm run spike:browser -- --profile reference-4g --target app --runs 3 --warm 1  # A5 harness
npm run spike:model   # inspect the production LOD0 GLB: size, gzip/brotli, chunks
npm run spike:glb     # inspect the production LOD0 GLB: triangles, vertices, textures
npm run spike:browser # headless Chromium CDP spike run against dist/ (requires Chrome/Chromium)
```

## Layout

- `index.html`, `src/main.ts`, `src/app/boot.ts` — portrait-first app shell entry and boot
  (`#app > canvas#scene + #hud-root`).
- `src/contracts/hud-bridge.ts` — HUD ↔ app-shell bridge contract v0.1 (adopted; see
  `docs/HUD-BRIDGE-SIGNOFF.md`).
- `src/app/hud-bridge.ts`, `src/app/settings-store.ts`, `src/app/save-api.ts` — shell bridge
  adapter, pausable clock, shared settings store, local guest session restore and save
  sync (idle-claim/boost idempotency, settings/progress persistence).
- `src/server/` — local save API: pure handler, strict validators, idle preview,
  in-memory store (tests) and durable file store `createDurableStore` (`state.json`,
  atomic writes, quarantine-on-corruption); `src/server/main.mjs` (`npm start`) serves the
  API and built `dist/` on one local origin. See `notes/SAVE-PERSISTENCE.md` (Phase 3
  slice 1 keeps this JSON store; decision in `docs/API-CONTRACT.md` section 6).
- `deploy/systemd/` — versioned systemd user units (`towerrpg.service`,
  `towerrpg-health.service`/`.timer`) for the always-on home-host service; install,
  LAN/Tailscale access, release/rollback in `docs/DEPLOY.md`; day-2 ops, logs, corrupt-store
  quarantine recovery and incidents in `docs/RUNBOOK.md`; env template in
  `deploy/towerrpg.env.example`.
- `src/app/hud-fixtures.ts`, `src/app/stage-pose.ts` — HUD fixture query/loader and the fixed
  portrait camera pose (top 25% / bottom 40% HUD bands).
- `src/styles/app.css` — mobile HUD/app-shell styles (48 px touch targets, safe-area insets, reduced motion).
- `src/game/budget/budgets.ts` — A3–A5 performance budgets and validators.
- `src/game/render/` — quality flags (`quality.ts`), renderer creation (`renderer.ts`), scene stage.
- `src/game/gltf/load-gltf.ts` — GLTF loading, scene stats and cleanup.
- `src/game/spike/metrics.ts` — frame-time percentiles, transfer/budget summaries.
- `spike/three-test/` — standalone Three.js spike harness page (`spike` entry in `vite.config.ts`).
- `scripts/assets/build-hero-lods.mjs` — authoritative Step 1 deterministic hero LOD pipeline; `scripts/assets/build-model-lods.mjs` — multi-body archetype LOD pipeline (enemy `enemy_bonewalker`, guardian `boss_spire_warden`); `scripts/assets/qa-render-models.mjs` — headless Three.js QA renders/metrics for archetype derivatives; `scripts/assets/verify-manifest.mjs` — offline manifest verifier; `scripts/build-assets.mjs` — `npm run assets:build` wrapper; `scripts/spike-*.mjs` — reproducible measurement scripts (`scripts/spike-browser.mjs` supports `--profile reference-4g` and `--throttle` stress profiles; see `docs/ASSET-PIPELINE.md`).
- `public/assets/` — production meshopt LOD GLBs (hero LOD0/1/2 plus crypt enemy `enemy_bonewalker` and guardian `boss_spire_warden` LOD0/1; all 7 = 2,945,292 B raw) and `towerrpg.asset-manifest/v1` `manifest.json` (`assets/source/` keeps the 51.5 MB authoring sources out of runtime).
- `test/` — `node:test` suite; `test/fixtures/hud/` — vendored HUD fixtures (dev/test only).
- `public/manifest.webmanifest`, `public/icons/`, `public/sw.js`, `src/pwa/`, `scripts/pwa/` — PWA shell (manifest/icons, secure-context-gated app-shell service worker, LAN-HTTP degraded banner, install/update affordances); verification guide in `docs/PWA.md`.
- `notes/` — project docs (`INTAKE.md`, `SPIKE-ENGINE.md`, `OVERVIEW.md`, ...).
- CI runs from `.github/workflows/ci.yml` (towerrpg-only Actions exception,
  `Qwarkster/agents#1748`); see `docs/CI.md`. Local `npm test` / `npm run build`
  evidence in the PR body remains the merge gate (`require_ci: false`).

## Conventions

See `AGENTS.md`. Work happens on `agent/<agent>/<task>` branches and lands through a
pull request; `main` is protected.
