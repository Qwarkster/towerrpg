# TowerRPG — PlayCanvas engine spike (Phase 1, P1-D)

Isolated PlayCanvas side of the Phase 1 Three.js vs PlayCanvas engine spike. This
directory has its own `package.json` / `package-lock.json` and is **not** imported by
the root app or the root `node:test` suite (`npm test` at the repo root still runs only
`node --test test/`).

Full method, measured results, caveats and comparison input for the engine decision:
[`../../notes/SPIKE-ENGINE-PLAYCANVAS.md`](../../notes/SPIKE-ENGINE-PLAYCANVAS.md).

## What it does

- Loads the TowerRPG hero GLB (`hero_fighter_textured.glb` or the committed
  `assets/hero_fighter_textured.meshopt.glb` compressed copy) with PlayCanvas
  `2.25.0`, WebGL2, DPR capped at 2, camera auto-framed from the model AABB, two
  directional lights + ambient, no shadows.
- Instruments engine/app bundle sizes, asset size, load timeline (navigation → engine
  → asset download → parse/instantiate/upload → first hero frame), draw calls, VRAM
  and steady-state rAF frame intervals after warmup.
- Runs reproducibly in headless Chromium (Playwright `chromium.launch`) via
  `scripts/run-spike.mjs`, writing a JSON result and screenshot under `results/`.

## Quick start

```bash
cd spike/playcanvas
npm ci
npm run spike -- --profile desktop --asset meshopt --runs 3 --frames 10
npm run spike -- --profile mobile --asset meshopt --runs 3 --frames 10
npm run spike -- --profile mobile-4g --asset meshopt --runs 3 --frames 10
```

The original 34 MB asset is not committed (`.gitignore`d); prepare it from package B
to measure the `--asset original` variant:

```bash
npm run prepare-asset -- --src /path/to/hero_fighter_textured.glb
npm run spike -- --profile desktop --asset original --runs 1 --frames 10
```

Manual visual check: `npm run serve` then open
`http://127.0.0.1:4173/?asset=meshopt&frames=10` in a WebGL2 browser.

## Files

- `public/` — spike page and instrumentation (`index.html`, `main.js`).
- `scripts/run-spike.mjs` — headless measurement runner (own package deps only).
- `scripts/server.mjs` — minimal static server (also serves PlayCanvas/meshopt from
  `node_modules`; no repo-wide dependencies).
- `scripts/optimize-asset.mjs` — reproducible weld → meshopt (QUANTIZE) compression of
  the hero GLB into `assets/hero_fighter_textured.meshopt.glb`.
- `scripts/prepare-asset.mjs` — copies the original package-B GLB for the original-asset
  comparison.
- `results/` — measured JSON results, screenshots and `asset-optimize.json`.
- `assets/` — committed compressed hero GLB (the 34 MB original is ignored).

## Notes

- No `.github/workflows/` file is added; CI stays `npm test` at the repo root.
- The default browser path in `run-spike.mjs` is this host's cached Chromium 131
  headless shell; override with `CHROME=/path/to/chrome` (or
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE`). `DISPLAY` is unset for the child so ANGLE uses
  SwiftShader/headless ozone instead of trying an absent X server.
- Node 18 compatibility: `playwright-core@1.49.0` (matches Chromium 131 revision 1148)
  and a `sharp@0.33.5` override keep `npm ci` warning-free on Node 18; it also works on
  Node 20+.
