# Agent conventions — towerrpg

Read this before changing anything in this repository.

## Workflow

- Never commit directly to `main`; it is protected. Branch as `agent/<agent>/<task>`,
  push, and open a pull request.
- Only the project lead merges, and only when CI is green.
- Keep changes small and reviewable; one concern per pull request.

## Build and test

```bash
npm install
npm test
npm run build
```

- `npm test` runs `node:test` over `test/*.test.mjs` with `tsx` loading TypeScript
  sources (`node --import tsx --test test/*.test.mjs`). It is the PR gate.
- `npm run build` runs `tsc --noEmit && vite build` and must produce `dist/`.
- `npm run typecheck` runs `tsc --noEmit` alone.
- `npm run test:hud` runs `scripts/hud-check.mjs`: headless Chromium (`playwright-core`)
  against the Vite dev fixtures (`?fixture=<id>&plate=scene-dark|scene-bright`), writing
  screenshots and `report.json` under `test/visual/latest/` (or `-- --out <dir>`). It needs
  a local Chromium (`HUD_CHROMIUM` or the Playwright cache) and is not part of `npm test`.
- Node 20+ is required by `engines`; `tsx`/`vite`/`jsdom`/`playwright-core` are devDependencies.

## Layout conventions

- Game/client code lives under `src/` (`src/app/` shell, `src/contracts/` HUD bridge
  contract, `src/hud/` HUD overlay owned by frontend, `src/game/budget/`,
  `src/game/render/`, `src/game/gltf/`, `src/game/spike/`).
- The scene/renderer must not write DOM; HUD state flows only through the
  `HudBridge` contract (`src/contracts/hud-bridge.ts`, `docs/HUD-BRIDGE-SIGNOFF.md`).
  `index.html` keeps `#app > canvas#scene + #hud-root` as the single overlay seam.
- Pure logic (budgets, quality flags, metrics) must stay importable without a DOM so
  `node:test` can unit-test it; do not add runtime dependencies without need.
- `three` stays pinned to `0.188.0`; WebGL2 is the default renderer and WebGPURenderer
  stays behind the `webgpu`/`quality=high` flag with `forceWebGL` for QA.
- Performance constants come from A3–A5 in the proposal; update the tests when budgets
  change.
- Spike harness lives in `spike/three-test/` with reproducible commands in
  `notes/SPIKE-ENGINE.md`; keep other agents' notes (`OVERVIEW.md`,
  `PHASE1-DEVICE-MATRIX.md`, `SPIKE-ENGINE-PLAYCANVAS.md`) untouched unless assigned.

## Secrets

- Never commit credentials. `.env.example` documents the variables; real values live in
  the org's `copilot.env` or the host environment.
- Do not edit `copilot.env` from a run.

## Notes

- `notes/INTAKE.md` — what/why/policy (written at intake).
- `notes/OVERVIEW.md` — stack, build/test, CI and secrets (written by the first survey).
- `notes/SPIKE-ENGINE.md` — Three.js r188/WebGL2 baseline and hero-asset spike.
