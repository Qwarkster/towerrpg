# TowerRPG Three.js engine spike (Phase 1a)

Date: 2026-12-28. Scope: P1-A baseline and measurement harness. This file is owned by
this PR; it does not replace `notes/SPIKE-ENGINE-PLAYCANVAS.md` (P1-D).

## What was built

- `src/game/budget/budgets.ts` — A3–A5 performance budgets (60 fps high, 30–60 mid,
  30 low, render scale 0.5–1.0, DPR cap 2, draw calls 100–200 / working target
  150–200 / low tier 100, textures 2048 / 4096 atlas, 3–5 MB gzip first playable,
  20 MB gzip before first combat, 5 s first playable on mid Android 4G). Boundary
  validation is unit-tested in `test/budgets.test.mjs`.
- `src/game/render/renderer.ts` — WebGL2 (`WebGLRenderer`) is the v1 default;
  `WebGPURenderer` from `three/webgpu` is opt-in for `?quality=high&webgpu=1` or
  `?quality=high&renderer=webgpu`, and `?forceWebGL=1` forces the WebGL2 backend for QA.
  `src/game/render/quality.ts` reads `quality`, `webgpu`, `renderer`, `forceWebGL` and
  `renderScale` query flags and clamps DPR to 2 and render scale to the tier range.
- `src/app/boot.ts`, `src/main.ts`, `index.html`, `src/styles/app.css` — portrait-first
  mobile app shell (390x844 max-width 540 px, 48 px touch targets, safe-area insets,
  reduced-motion media query, loading progress and WebGL2-unavailable fallback panel).
- `spike/three-test/index.html` + `src/app/spike.ts` — Three.js spike harness that loads
  a GLB, renders it in a loop and emits a JSON report: bundle/asset transfer sizes,
  first-playable timing, model mesh/material/texture/triangle counts, draw calls and
  frame-time p50/p95/max/fps with budget verdicts.
- `scripts/spike-model.mjs` / `scripts/spike-glb.mjs` — GLB header/chunk/image/buffer
  inspection (sizes, gzip/brotli, counts). `scripts/spike-browser.mjs` — headless
  Chromium CDP runner (serves `dist/`, opens the harness, captures screenshot, transfers
  and metrics; `--throttle` applies CDP cellular4g 1.6 Mbps down + 4x CPU throttle).

## Reproducible commands

```bash
npm ci                                   # or npm install; Node 20+ required (this host has 18.19.1)
npm test                                 # 124 node:test cases (16 at PR #1 time), TypeScript loaded with tsx
npm run build                            # tsc --noEmit && vite build -> dist/
node scripts/spike-model.mjs             # GLB size/compression/chunk counts
node scripts/spike-glb.mjs               # triangles/vertices/textures/extensions
node scripts/spike-browser.mjs           # headless Chromium CDP (needs dist/ from build)
node scripts/spike-browser.mjs --throttle
```

## Measured assets and bundle

Measured 2026-12-28 on the worktree, Node v18.19.1, Vite 6.4.6, three 0.188.0:

| Item | Value |
| --- | --- |
| `public/assets/hero_fighter_textured.glb` (vendored) | 33,981,712 bytes (32.41 MiB); gzip -9 10,476,085 bytes (9.99 MiB); brotli 7,999,080 bytes |
| GLB contents | JSON 1,852 B + BIN 33,979,832 B; 1 mesh / 1 primitive, 310,710 triangles, 932,130 vertices, 1 material, 3 PNG textures (213,286 + 188,980 + 20,883 B), 0 animations, 0 skins, no extensions |
| App main JS chunk | `dist/assets/renderer-*.js` 1,299.22 kB, gzip 343.63 kB |
| App shell CSS/entry | 2.0 kB CSS (gzip 0.88 kB), 2.5 kB entry (gzip 1.2 kB) |
| Spike harness entry chunk | 2.54 kB (gzip 1.27 kB) |
| Source of vendored GLB | `/home/dave/projects/agents/agents/generalist/artifacts/towerrpg-visuals-3d/models/hero_fighter_textured.glb` (sha256 via `sha256sum`; identical byte size) |

Budget findings from those numbers:

- `first_playable` 3–5 MiB gzip (A5) is exceeded by the unoptimised GLB alone (9.99 MiB
  gzip). `before_first_combat` 20 MiB gzip passes for one hero + bundle (10.5 MiB + 0.34
  MiB). The GLB needs the Phase 2 optimisation pass (meshopt/Draco + KTX2) or a
  compressed copy before the first-playable gate.
- Texture maps are 3× 512×512 embedded PNGs inside the GLB (no authored sizes >2048),
  so the 2048/4096 texture budget is currently satisfied; KTX2 would cut the 10 MB gzip
  further.
- 310k triangles for one hero mesh is heavy for low tier; meshopt/Draco reconstruction
  plus LOD/simplification (meshoptimizer is present transitively) is the Phase 2 lever.
- Repo size: the vendored copy is 34 MB; a compressed hero copy is tracked as a
  follow-up (or the 7.7 MB `hero_fighter.glb` alternative) to keep the repository smaller.

## Browser/profile measurement status

`scripts/spike-browser.mjs` was run against `dist/` with headless Chromium 131
(`chromium_headless_shell-1148`, `--enable-unsafe-swiftshader --use-angle=swiftshader`,
390x844 @ DPR 2, cache disabled). Host caveats: the sandbox has no display/X socket and
the headless shell's SwiftShader Vulkan tries `xcb_connect()` (no X server available), so
`webgl2` context creation fails in this container. The probe reports
`webglProbe.available = false` and the harness reports `THREE.WebGLRenderer: Error
creating WebGL context.` — **no frame-time, draw-call or first-playable browser numbers
were obtained on this host.** That is a host/GPU-headless limitation, not a bundle
failure; run the same command on a desktop or device with WebGL2 (real GPU or a working
SwiftShader/X display) to obtain the numbers. The runner already captures:
`loadMs`, `firstPlayableMs`, `assetBytes`, `model`, `frames.p50Ms/p95Ms/maxMs/fps`,
`drawCallsMax`, `trianglesMax`, `downloadBudget`, `frameBudget`, `drawCallBudget`, and a
screenshot at `spike/three-test/out/`.

Physical-device numbers (2 Android, 2 iPhone) remain for the Phase 1 device-lab gate
(see `notes/PHASE1-DEVICE-MATRIX.md`, owned by another agent); the headless-and-4x-CPU
profile is only a proxy and is marked unverified until measured on hardware.

## Asset pipeline findings (meshopt / KTX2 / Draco)

- The hero GLB is plain glTF 2.0 (no extensions used/required), so it loads with the
  stock Three.js `GLTFLoader` with zero decoder setup. Adding compression requires
  registering decoders: `DRACOLoader` (decoder wasm in `three/examples/jsm/libs/draco`),
  `KTX2Loader` (basis transcoder + a renderer `detectSupport`), and
  `MeshoptDecoder` (`three/examples/jsm/libs/meshopt_decoder.module.js`).
- Recommended path: meshopt (no wasm decoder dependency beyond the small meshopt decoder,
  already in the Three.js examples; `meshoptimizer` 1.1.1 is in `node_modules`) for
  geometry and KTX2/Basis for the three PNG maps, because the GLB is dominated by
  vertex buffer bytes (34 MB BIN, ~932k vertices) and PNG textures; Draco is an
  alternative if the tooling chain favours it but adds a heavier wasm decoder.
- Phase 2 should vendor optimised derivatives (not the 34 MB source) and an
  `assets/manifest` with sha256/tool/command per the proposal §2.7.

## Update 2026-12-28 — A5 asset pipeline + headless WebGL2 harness (Steps 2-3)

- Production derivatives are the landed Step 1 meshopt LODs
  (`public/assets/hero_fighter.lod{0,1,2}.meshopt.glb`; LOD0 78,000 tris / 46,073 verts /
  886,476 B raw / 774,220 B gzip -9, LOD1 31,500 / 19,380 / 629,040 / 585,027, LOD2
  15,000 / 9,728 / 532,960 / 510,835; total 2,048,476 B raw / 1,870,082 B gzip -9) with
  `public/assets/manifest.json` (`towerrpg.asset-manifest/v1`). The authoritative
  deterministic builder is `scripts/assets/build-hero-lods.mjs`; `npm run assets:build`
  (`scripts/build-assets.mjs`) rebuilds byte-identically and verifies the manifest via
  `scripts/assets/verify-manifest.mjs`. `test/assets-gate.test.mjs` validates the landed
  schema/provenance, hashes, LOD triangle/vertex and raw/gzip ceilings,
  `EXT_meshopt_compression` + `KHR_mesh_quantization`, 3 source PNGs byte-identical,
  the self-hosted `three@0.188.0` MeshoptDecoder match, public/assets isolation and
  payload totals. The 34 MB authoring source moved to
  `assets/source/hero_fighter_textured.glb` and is not shipped from `public/`.
- `src/game/gltf/load-gltf.ts` wires `GLTFLoader.setMeshoptDecoder(MeshoptDecoder)` and
  the stage now loads `./assets/hero_fighter.lod0.meshopt.glb`.
- The headless WebGL2 hang recorded above is **fixed** for the home host by launching
  Chromium with `--ozone-platform=headless --use-gl=angle --use-angle=swiftshader
  --enable-unsafe-swiftshader --ignore-gpu-blocklist` and stripping
  `DISPLAY`/`WAYLAND_DISPLAY`; `scripts/spike-browser.mjs` now serves production
  gzip/brotli, supports `--profile reference-4g` (canonical 9 Mbps/40 ms/4x CPU) and
  `--throttle` (stress 1.6 Mbps/150 ms/4x CPU), cold + warm runs, WEBGL_lose_context
  injection, JS heap capture and JSON+screenshot evidence.
  See `docs/ASSET-PIPELINE.md` and `spike/three-test/results/*-three-r188.json`
  (refreshed against the landed Step 1 LODs, commit `02afe42`): reference-4g cold
  first-playable median 2,013 ms (min 1,855 / max 2,046), first-playable payload
  1,064,534 B brotli (LOD0 asset 742,144 B brotli / 886,476 B raw); stress-4g cold
  median 6,380 ms, warm 1,183 ms. `renderer.info` records 13–19 calls /
  78,518–78,654 tris / 4 textures depending on enemy-placeholder visibility at capture
  (hero 78,000 tris + crypt environment 518 tris + enemy 136 tris). Headless SwiftShader
  numbers remain provisional until physical devices are available.

## Notes / limitations

- `npm test` needs `tsx` (devDependency) to load `.ts` sources with `node:test`; Node 20+
  is required by `engines` even though this host ran 18.19.1 (EBADENGINE warning only).
- WebGPURenderer is bundled into the renderer chunk (three.webgpu.js) and is only
  exercised when `?quality=high&webgpu=1`; it was not run on this host (no browser WebGPU).
- The GLB is vendored under `public/assets/` so Vite copies it to `dist/assets/`; the
  repo carries a 34 MB binary in this PR (documented above).
