# TowerRPG Tier 1 crypt 3D stage

Owner: `implementer`. Created 2026-12-28 (Phase 2 vertical slice 1); updated 2026-12-28
(Phase 2 slice 5: optimised enemy/guardian archetype assets wired in). Engine: Three.js r188
(`three@0.188.0`, pinned, no engine change). HUD bridge contract `src/contracts/hud-bridge.ts`
is unchanged.

## What was built

- `src/game/render/crypt-mapping.ts` — pure (DOM/Three-free) mapping from the signed-off
  `CombatSnapshot`/`HudEvent` stream + shared settings projection to Tier 1 crypt stage cues:
  enemy presence/HP/guardian, telegraph shape/colour/countdown, enemy/player hit pulses,
  defeat animation, skill/inferno charge + cast cue, Perfect Cast strike ring, wave-clear
  pulse, floor portal/stairs/crossfade transition, reduced-motion / flash-intensity /
  colour-blind / quality-tier handling. Palette follows the Package B crypt concept
  (indigo/slate, amber torchlight, arcane teal, threat crimson, bone).
- `src/game/render/crypt-stage.ts` — crypt rig rendering the mapped cues: crypt floor/dais,
  teal rune circle (wave/floor/inferno/player-hit reactive), four pillars (two braziers with
  amber point lights + flame motion), back arch with corridor glow and portal disc for floor
  transitions, ambient ember points, enemy/guardian slots, telegraph shapes (ring = block,
  chevrons = dodge, diamond = interrupt), telegraph outcome flash, strike timing ring, and
  hero FX (cleave slash, ward shield, lance streak, inferno AoE disc, player-hit ring).
  - **Slice 5:** enemy and guardian slots attach the optimised Package B archetype LOD0s
    (`enemy_bonewalker.lod0.meshopt.glb` for the crypt enemy, `boss_spire_warden.lod0.meshopt.glb`
    for the guardian) via `Stage.addEnemyModel(archetype, gltf)` ->
    `CryptRig.attachEnemyModel`. Attached models are normalised (feet on the dais, XZ centred,
    crypt height 1.28 / guardian 1.62 stage units), keep the existing bob/defeat/hit/rotation
    transform and emissive hit-flash cue, and are switched per `enemy.guardian` snapshot.
    The procedural placeholder body (cone/box/eyes/blade + guardian halo) is hidden for that
    archetype when a real model is attached and remains as the fallback when no model is
    loaded. `inspect().enemyModel` reports `"asset" | "placeholder" | null` for QA/tests.
- `src/game/render/scene.ts` — `Stage` exposes `addModel` (hero GLB), `addEnemyModel`
  (archetype GLBs), `applySnapshot`, `handleEvent`, `applyProjection`, `cryptState()`,
  `cryptActivity()`, `inspect()` and `stats()` while keeping `applyPose` and
  `update(elapsedMs, gameNowMs?)` for existing boot/spike callers.
- `src/app/assets.ts` / `src/app/boot.ts` — `STAGE_ASSETS` now loads the hero LOD0 plus the
  crypt enemy and guardian LOD0 derivatives; `bootApp` attaches enemy/guardian assets through
  `stage.addEnemyModel` instead of disposing them. `src/main.ts` wires the live shell
  controller into the stage in the same seam as the HUD (snapshot/events/projection),
  pause/lost-context/hidden-tab stops the shell clock and therefore stage cue timers.
- `src/game/render/stage-stats.ts` — scene-graph draw-call/mesh/triangle/texture inventory
  used for the A4 budget report below (no WebGL needed).

## Assets

Shipped derivatives (`public/assets/`, `towerrpg.asset-manifest/v1` `manifest.json`; no Git
LFS; authoring sources stay in `assets/source/`, not runtime-shipped):

| Asset | Role / LOD | Triangles | Vertices | Raw bytes | gzip -9 | sha256 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `hero_fighter.lod0.meshopt.glb` | hero / LOD0 (runtime) | 78,000 | 46,073 | 886,476 | 774,220 | `743e0fa9…0936` |
| `enemy_bonewalker.lod0.meshopt.glb` | enemy / LOD0 (runtime) | 59,990 | 31,628 | 305,888 | 222,371 | `d5316612…9a41` |
| `boss_spire_warden.lod0.meshopt.glb` | guardian / LOD0 (runtime) | 63,988 | 33,889 | 330,024 | 240,430 | `47d7a41d…9684` |
| `enemy_bonewalker.lod1.meshopt.glb` | enemy / LOD1 (future adaptive) | 15,998 | 8,978 | 117,800 | 73,794 | `4de861cb…1a07` |
| `boss_spire_warden.lod1.meshopt.glb` | guardian / LOD1 (future adaptive) | 19,988 | 11,392 | 143,104 | 92,232 | `d3c2467a…9428` |
| `hero_fighter.lod1/lod2.meshopt.glb` | hero / LOD1-2 (shipped, unused at runtime) | 31,500 / 15,000 | 19,380 / 9,728 | 629,040 / 532,960 | 585,027 / 510,835 | `3c64faa0…` / `96cf124e…` |

- Package B sources (verified sha256, copied to `assets/source/`, `runtimeShipped:false`;
  canonical artifacts under `agents/generalist/artifacts/towerrpg-visuals-3d/models/`):
  - `enemy_bonewalker.glb` — 8,013,416 B, 330,116 tris, 29 meshes / 5 PBR materials, sha256
    `32cc36e3f52ead82c42b36df9bff716ee250144d4d0270027bc102290c539fa0`.
  - `boss_spire_warden.glb` — 9,492,640 B, 391,204 tris, 31 meshes / 8 PBR materials, sha256
    `eb37079f3cb49db673e3a156a7463ad94e803153714a114f9de81c4f376d5b72`.
- Pipeline: `scripts/assets/build-model-lods.mjs` (multi-body proportional per-primitive
  meshoptimizer decimation, small `<=64`-tri boxes/slabs kept intact so blades/hammer heads
  are not collapsed, crease-60 normals, material/node preservation, quantize +
  `EXT_meshopt_compression` / `KHR_mesh_quantization`, meshopt high) driven by
  `scripts/build-assets.mjs` / `npm run assets:build` (deterministic rebuild verified
  byte-identical); `scripts/assets/verify-manifest.mjs` / `npm run assets:verify` and
  `test/assets-gate.test.mjs` gate hashes, ceilings, extensions, source material/node
  preservation, QA artifacts and runtime wiring offline. Manifest gates: enemy/guardian
  LOD0 ceilings 80,000 tris / 50,000 verts / 600,000 B raw / 450,000 B gzip; LOD1 32,000 /
  20,000 / 350,000 / 250,000. All 7 derivatives total 2,945,292 B raw / 2,498,909 B gzip;
  new archetype binaries 896,816 B raw (limit 1,000,000); no single asset >2 MB raw or
  >1.5 MB gzip, so no pm single-binary approval note is needed.

### Trade-off vs procedural placeholders

- **Fidelity:** placeholders were ~1.3k abstract cone/box proxies in the crypt palette;
  the shipped archetypes are the authored Bonewalker and Warden silhouettes, rune halo,
  weapons and PBR materials.
- **Cost:** runtime loaded LOD0 payload grows from hero-only 886,476 B raw / 774,220 B gzip
  to 1,522,388 B raw / 1,237,021 B gzip (+305,888 B / 222,371 gzip enemy, +330,024 B /
  240,430 gzip guardian; 0 textures on archetypes). Draw calls grow by ~23-24 per visible
  archetype (29/31 single-primitive meshes); triangles grow by 59,990 / 63,988 for the
  visible enemy/guardian LOD0. Still within A4 draw-call budgets and the A5 first-playable
  payload ceiling.
- **Headless reference-4G re-measurement (Phase 2 slice 7, merged tree `deed6e5`, 3 cold
  + 1 warm runs, SwiftShader proxy, not physical hardware):** all three LOD0 assets loaded
  with 0 page errors (1 cold console 404 for `/api/auth/guest` because the static-only
  spike harness has no API; the shell falls back offline); cold first-playable min 2,061
  / **median 2,062** / max 2,112 ms (<=5,000 ms target), warm 1,433 ms; harness payload
  **1,710,236 B brotli** (<=3 MiB target / <=5 MiB ceiling; direct wire arithmetic
  1,499,702 B brotli / 1,646,363 B gzip -9); stress-4G cold median 2,958 ms / warm 1,293
  ms; `WEBGL_lose_context` recovery 4/4 pass; `renderer.info` 42 calls / 138,502 tris /
  4 textures / 41 geometries in 6/8 runs across profiles (hero 78,000 + enemy LOD0 59,990
  + environment; guardian LOD0 loaded but hidden for the crypt enemy), pre-spawn capture
  13 calls / 78,518 tris / 4 textures in 2/8 runs. Historical hero-only reference-4G
  median was 2,013 ms / 1,064,534 B brotli. Physical-device A3, thermal, memory, battery
  and iOS/WebKit remain UNVERIFIED.
- **LOD1** ships for future adaptive LOD but is not selected at runtime yet (stage loads
  LOD0 only, same as hero).

### Visual / numeric QA (archetype derivatives)

Committed in `docs/assets-qa/` (`archetype-lods-metrics.json`,
`<model>-lod-side-by-side.png`, `<model>-lod-diff-heatmap.png`), produced by
`scripts/assets/qa-render-models.mjs` (Three.js r188 GLTFLoader + meshopt decoder, WebGL2
headless Chromium SwiftShader, identical camera/lights/material across source and
derivatives, 5 views at 640x800: front, three-quarter, side, back, close-up; metrics over
the union foreground mask vs render background `0x1b1e26`). Numeric summaries:

| Derivative | Worst silhouette IoU | Min PSNR (dB) | Max fg MAE (0-255) | Max p95 fg diff | Load errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| `enemy_bonewalker` LOD0 | 0.9883 | 42.26 | 0.461 | 2 | 0 |
| `enemy_bonewalker` LOD1 | 0.9739 | 32.99 | 1.269 | 5 | 0 |
| `boss_spire_warden` LOD0 | 0.9879 | 36.60 | 0.830 | 5 | 0 |
| `boss_spire_warden` LOD1 | 0.9827 | 29.96 | 1.751 | 10 | 0 |

All derivatives loaded cleanly in Three.js r188 with world bounds matching source within
0.08 mm and identical mesh/material inventory. The Phase 2 visual polish review of the
Tier 1 crypt stage and asset composites is delivered in
`agents/reviewer/artifacts/towerrpg-phase2-visual-review-2026-12-29/REVIEW.md` (PASS for
palette/motif match and asset visual QA; cosmetic polish gaps recorded as non-blocking).
Human/pm visual confirmation of the committed side-by-side/heatmap sheets remains open;
these are SwiftShader headless proxies.

## Representative-scene counts vs A4 budgets

Measured from the real scene graph (`stage.stats()`, `test/crypt-stage.test.mjs`; host
headless Chromium can also render the app via SwiftShader, but these are scene-graph
draw-call estimates counted the way `WebGLRenderer` draws: one call per visible
single-material mesh/points, N per multi-material mesh). The real archetype models are
counted at their manifest inventory (29 meshes / 59,990 tris enemy, 31 meshes / 63,988 tris
guardian; hero 1 mesh / 78,000 tris / 3 textures).

| Scene | Draw calls | Visible meshes | Triangles (visible / total) | Textures | Lights |
| --- | ---: | ---: | ---: | ---: | ---: |
| Crypt environment only (no hero/enemy) | 21 | 20 (+1 points) | 662 / 1,500 | 0 | 5 (2 torch point lights) |
| Representative all-cues procedural placeholder stage (no hero) | 34 | 33 (+1 points) | 1,072 / 1,500 | 0 | 5 |
| Representative + crypt enemy LOD0 (no hero) | 57 | 56 (+1 points) | 60,920 / 125,478 | 0 | 5 |
| Representative + crypt enemy LOD0 + hero LOD0 | **58** | 57 (+1 points) | **138,920 / 203,478** | **3** | 5 |
| Representative + guardian LOD0 + hero LOD0 | 57 | 56 (+1 points) | 142,832 / 203,478 | 3 | 5 |
| Low tier with crypt enemy LOD0 + hero LOD0 | 55 (embers + 2 torch lights off) | 55 | 138,900 / 203,478 | 3 | 3 |
| Low tier with guardian LOD0 + hero LOD0 | 54 (embers + 2 torch lights off) | 54 | 142,812 / 203,478 | 3 | 3 |

Budget verdicts (`src/game/budget/budgets.ts`):

- **Draw calls:** 54-58 scene-graph calls (measured `renderer.info` 42 calls / 138,502
  triangles on the Tier 1 crypt stage) vs A4 caps — low tier cap 100, mobile vendor cap
  200, absolute max 200 -> **within the <=200/<=100 cap on every tier**, while below the
  100-200 representative A4 target (unit tests assert `checkDrawCallBudget(stats.drawCalls,
  tier)` passes for high/mid/low with attached archetype models, which checks only the
  upper cap). The scene is the Tier 1 crypt stage, not a representative character-dense
  scene, so **A4 representative 100-200 draw calls remains UNVERIFIED**.
- **Textures:** hero 3 x 512x512 PNG + 0 archetype textures; 512 <= 2048 character/prop cap
  and <= 4096 atlas cap -> **within budget**.
- **Triangles:** A4/budgets.ts has no explicit triangle ceiling; visible triangles are
  138,920 (crypt enemy) / 142,832 (guardian) including hero 78,000 and environment; total
  scene-graph triangles 203,478 when both archetype LOD0s are attached (only one is visible
  at a time).
- **Download:** new runtime LOD0 trio 1,522,388 B raw / 1,237,021 B gzip -9; reference-4G
  headless harness payload 1,710,236 B brotli (conservative SW-cache accounting; direct
  wire arithmetic 1,499,702 B brotli / 1,646,363 B gzip -9 for the full first-playable
  page) <= 3 MB first-playable target / 5 MB ceiling; before-first-combat 20 MiB cap
  satisfied. LOD1/LOD2 extras are shipped under `public/assets/` and gated but not loaded
  at runtime.

Reproduce the counts:

```bash
node --import tsx --test test/crypt-stage.test.mjs
node --import tsx --test test/assets-gate.test.mjs
npm run assets:verify
```

## Context-loss coverage (WEBGL_lose_context)

- `test/context-loss.test.mjs` (node:test, no WebGL2 needed) verifies the existing
  `watchContextLoss` wiring end-to-end in jsdom: `webglcontextlost` is canceled with
  `preventDefault()`, maps to `controller.setContext("lost")`, freezes the live combat
  clock; `webglcontextrestored` maps back to `"ok"` and resumes combat; `dispose()` removes
  both listeners. It also drives `injectContextLoss(canvas)` with a fake extension.
- Runtime hook on the live app: `window.__towerrpgBoot.loseContext()` /
  `restoreContext()` drives the canvas' WebGL2 `WEBGL_lose_context` extension and surfaces
  `scene.context = lost` then `ok` in the HUD snapshot.
- Headless SwiftShader WebGL2 re-measurement (Phase 2 slice 7, 3 cold + 1 warm runs on
  merged tree `deed6e5`): context-loss injection 4/4 pass (lost + restored events, frame
  advanced, state recovered), with the three runtime LOD0 assets loaded, 0 page errors
  and the static-harness `/api/auth/guest` 404 console note. Physical-GPU/device
  context-loss remains part of the device-matrix evidence.

## Verification commands

```bash
npm test          # 169 tests (includes crypt-stage archetype wiring + asset gate)
npm run typecheck
npm run build
npm run assets:verify
npm run assets:build   # Node 20+; deterministic byte-identical rebuild + manifest verify
```
