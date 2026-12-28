# TowerRPG Tier 1 crypt 3D stage (Phase 2 vertical slice 1)

Owner: `implementer`. Date: 2026-12-28. Engine: Three.js r188 (`three@0.188.0`, pinned,
no engine change). HUD bridge contract `src/contracts/hud-bridge.ts` is unchanged.

## What was built

- `src/game/render/crypt-mapping.ts` — pure (DOM/Three-free) mapping from the signed-off
  `CombatSnapshot`/`HudEvent` stream + shared settings projection to Tier 1 crypt stage cues:
  enemy presence/HP/guardian, telegraph shape/colour/countdown, enemy/player hit pulses,
  defeat animation, skill/inferno charge + cast cue, Perfect Cast strike ring, wave-clear
  pulse, floor portal/stairs/crossfade transition, reduced-motion / flash-intensity /
  colour-blind / quality-tier handling. Palette follows the Package B crypt concept
  (indigo/slate, amber torchlight, arcane teal, threat crimson, bone).
- `src/game/render/crypt-stage.ts` — procedural crypt rig rendering the mapped cues:
  crypt floor/dais, teal rune circle (wave/floor/inferno/player-hit reactive), four pillars
  (two braziers with amber point lights + flame motion), back arch with corridor glow and
  portal disc for floor transitions, ambient ember points, enemy placeholder (crypt and
  guardian variants), telegraph shapes (ring = block, chevrons = dodge, diamond = interrupt),
  telegraph outcome flash, strike timing ring, and hero FX (cleave slash, ward shield, lance
  streak, inferno AoE disc, player-hit ring).
- `src/game/render/scene.ts` — `Stage` now exposes `applySnapshot`, `handleEvent`,
  `applyProjection`, `cryptState()`, `cryptActivity()`, `inspect()` and `stats()` while
  keeping `addModel` (hero GLB), `applyPose` and `update(elapsedMs, gameNowMs?)` for the
  existing boot/spike callers.
- `src/main.ts` — wires the live shell controller into the stage in the same seam as the
  HUD (`subscribe` snapshots + `events` -> `handleEvent`, timestamps from `clock.now()`) and
  projects the shared settings store (reduce-motion, flash, colour-blind, quality) into the
  stage. Pause/lost-context/hidden-tab still stop the shell clock and therefore stage cue
  timers.
- `src/game/render/stage-stats.ts` — scene-graph draw-call/mesh/triangle/texture inventory
  used for the A4 budget report below (no WebGL needed).
- `src/app/boot.ts` / `src/main.ts` — `injectContextLoss(canvas)` QA helper driving
  `WEBGL_lose_context` + `window.__towerrpgBoot.loseContext()/restoreContext()` /
  `sceneStats()` / `inspectStage()` hooks; `startRenderLoop` passes the shell game clock to
  `stage.update` so reduced-motion freezes animation only, not cue timers.

## Assets

Hero asset stays the vendored Package B GLB (no new binaries were added in this PR):

| Asset | Status | Bytes | gzip -9 | sha256 |
| --- | --- | --- | --- | --- |
| `public/assets/hero_fighter_textured.glb` | vendored (loaded as `hero`) | 33,981,712 | 10,476,085 | `7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3` |

Package B candidates for the procedural placeholders (from
`agents/generalist/artifacts/towerrpg-visuals-3d/models/`, not vendored yet):

| Asset | Intended slot | Bytes | gzip -9 | Triangles | sha256 |
| --- | --- | --- | --- | --- | --- |
| `enemy_bonewalker.glb` | Tier 1 crypt enemy | 8,013,416 | 2,624,256 | 330,116 | `32cc36e3f52ead82c42b36df9bff716ee250144d4d0270027bc102290c539fa0` |
| `boss_spire_warden.glb` | guardian/boss | 9,492,640 | 3,212,820 | 391,204 | `eb37079f3cb49db673e3a156a7463ad94e803153714a114f9de81c4f376d5b72` |
| `tower_floor_stair.glb` | crypt floor ring/stair | 4,161,248 | 1,309,511 | 168,172 | `eacee18fb897f9e33c782b2756b407e11cb033cf26635bac76d4fe9bab232f2b` |
| `tower_portal_arch.glb` | portal/stairs arch | 2,987,688 | 997,279 | 121,788 | `466c1c69c60445804c94ab674ed2db4dfda8a4c7933d54e026a08b658b70c5fa` |

Why procedural placeholders instead of vendoring the four GLBs now:

- Reviewer Phase 1 exit-gate note (residual risk 6) asks to avoid adding more large binaries
  while the repo already carries 33.98 MB `hero_fighter_textured.glb` + 9.09 MB PlayCanvas
  meshopt copy; the Phase 2 asset-optimisation/A5 plan (owner `researcher`) is still pending.
- Adding all four candidates would add 24,654,992 raw bytes (~23.5 MiB), 8,143,866 gzip
  bytes (~7.77 MiB) and 1,011,280 triangles (total ~1.32M tris with the hero), pushing the
  before-first-combat gzip budget (20 MiB; hero alone is 9.99 MiB gzip) and first-playable
  load further past their current misses. The procedural crypt rig instead adds 1,500
  triangles and 0 textures.
- The drop-in slot is isolated in `createCryptStageRig` / `scene.addModel`: swapping in the
  Package B GLBs is a follow-up once the optimised derivatives are approved.

## Representative-scene counts vs A4 budgets

Measured from the real scene graph (`stage.stats()`, `test/crypt-stage.test.mjs`; host has
no WebGL2 so these are scene-graph draw-call estimates counted the way `WebGLRenderer` draws:
one call per visible single-material mesh/points, N per multi-material mesh; not
`renderer.info` from a GPU frame).

| Scene | Draw calls | Visible meshes | Triangles (visible / total) | Textures | Lights |
| --- | --- | --- | --- | --- | --- |
| Crypt environment only (no hero/enemy yet) | 21 | 20 (+1 points) | 662 / 1,500 | 0 | 5 (2 torch point lights) |
| Representative all-cues procedural stage (enemy + telegraph + strike ring + ward shield + inferno + wave pulse + portal + hit flashes) | 34 | 33 (+1 points) | 1,072 / 1,500 | 0 | 5 |
| Representative stage + vendored hero GLB (`hero_fighter_textured.glb`) | **35** | 34 (+1 points) | **311,782 / 312,210** | **3** | 5 |
| Low tier (`quality=low`) | 33 (embers + 2 torch lights off) | 33 | 311,782 / 312,210 | 3 | 3 |

Budget verdicts (`src/game/budget/budgets.ts`):

- **Draw calls:** 35 vs A4 caps — low tier target 100, working target 150–200, mobile vendor
  100–200, absolute max 200 → **within budget on every tier** (unit test asserts
  `checkDrawCallBudget(stats.drawCalls, tier)` passes for high/mid/low). The representative
  scene is 35 draw calls, not the single-hero 1 draw call.
- **Textures:** 3 × 512×512 PNG (hero GLB) + 0 procedural; 512 ≤ 2048 character/prop cap and
  ≤ 4096 atlas cap → **within budget**. `checkTextureSize(512, 512, "character-prop")` ok.
- **Triangles:** A4/budgets.ts has no explicit triangle ceiling; the hero GLB's 310,710
  triangles are 99.5% of the 312,210 total, procedural crypt content is 1,500. Hero
  decimation/LOD is the pending Phase 2 asset-optimisation deliverable (researcher).
- **Download:** unchanged by this PR (hero 33,981,712 B raw / 10,476,085 B gzip; bundle
  sizes unchanged); before-first-combat 20 MiB gzip cap remains satisfied for the current
  single-asset payload, first-playable 3–5 MiB still tracked by the asset plan.

Reproduce the counts:

```bash
node --import tsx --test test/crypt-stage.test.mjs
node scripts/spike-glb.mjs   # hero GLB triangles/textures/bytes
```

## Context-loss coverage (WEBGL_lose_context)

- `test/context-loss.test.mjs` (node:test, no WebGL2 needed) verifies the existing
  `watchContextLoss` wiring end-to-end in jsdom: `webglcontextlost` is canceled with
  `preventDefault()`, maps to `controller.setContext("lost")`, freezes the live combat
  clock; `webglcontextrestored` maps back to `"ok"` and resumes combat; `dispose()` removes
  both listeners.
- It also drives `injectContextLoss(canvas)` with a fake `WEBGL_lose_context` extension:
  `lose()`/`restore()` invoke `loseContext()`/`restoreContext()` and feed the real
  `watchContextLoss` -> controller wiring; missing context/extension degrades to `null`.
- Runtime hook for browser/device QA (available as `window.__towerrpgBoot.loseContext()` /
  `restoreContext()` on the live app): drives the canvas' WebGL2 `WEBGL_lose_context`
  extension and should surface `scene.context = lost` then `ok` in the HUD snapshot.
- **What was verified on host:** Node 18.19.1 unit/integration tests above (event dispatch
  + fake extension). The host's headless Chromium lacks a WebGL2 context
  (`notes/SPIKE-ENGINE.md` browser caveat), so a real GPU `WEBGL_lose_context` loss/restore
  cycle and frame rendering are **not** verified on this host; run
  `window.__towerrpgBoot.loseContext(); window.__towerrpgBoot.restoreContext()` on a
  WebGL2-capable desktop/device (or the Phase 2 device-matrix harness) to close that gap.

## Verification commands

```bash
npm test          # 130 tests (124 baseline + 3 crypt-stage + 3 context-loss)
npm run typecheck
npm run build
```
