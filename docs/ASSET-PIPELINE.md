# TowerRPG asset pipeline and A5 measurement harness

Status: implemented 2026-12-28 (pm-approved A5 plan, `notes/ASSET-OPTIMISATION.md`,
approval record `agents/pm/artifacts/towerrpg/towerrpg-a5-asset-optimisation-approval-2026-12-28.md`).
Owners: implementer (Steps 2–3), generalist (Step 1 visual QA). Landed Step 1
artifacts and visual QA: `notes/ASSET-OPTIMISATION-STEP1.md` (manifest schema
`towerrpg.asset-manifest/v1`).

## 1. Deterministic build and manifest (Step 2)

- Authoring source: `assets/source/hero_fighter_textured.glb` (33,981,712 B, sha256
  `7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3`). It was moved out
  of `public/` so the 34 MB source is not shipped at runtime; the manifest records
  `source.runtimeShipped: false`.
- Authoritative pipeline: `scripts/assets/build-hero-lods.mjs` (Step 1; deterministic
  merge-by-position + UV-seam-preserving permissive meshoptimizer `simplifyWithAttributes`
  decimation to 78,000 / 31,500 / 15,000 target triangles + area-weighted crease-60
  normals + `meshopt({ level: 'high' })`, writing `EXT_meshopt_compression` +
  `KHR_mesh_quantization` while retaining material `Default` and all 3 source PNGs
  byte-identical). Manifest: `public/assets/manifest.json`
  (`towerrpg.asset-manifest/v1`).
- Rebuild (Node 20+; tooling is devDependency-only, no runtime dependency):
  `npm run assets:build` (`scripts/build-assets.mjs`) invokes the Step 1 script for
  LOD0/1/2 from `assets/source/hero_fighter_textured.glb` into `public/assets/`, then
  runs `scripts/assets/verify-manifest.mjs`. Re-running reproduces byte-identical GLBs
  (LOD0 `743e0fa9…0936`, LOD1 `3c64faa0…aaa5`, LOD2 `96cf124e…d02f`) and leaves the
  manifest unchanged.
- Verifier: `npm run assets:verify` or `node scripts/assets/verify-manifest.mjs`
  (local, no network).
- Manifest records: schema, date, source path/sha256/bytes/texture PNG sha256s, pipeline
  script/tool versions/command template and per-asset commands, approved budget policy,
  per-LOD path/role/LOD/sha256/raw bytes/gzip -9 bytes/triangles/vertices/extensions/
  tool+version+command/date/budget ceilings+checks+verdict, QA metric pointers and
  totals.
- `node:test` gate: `test/assets-gate.test.mjs` (runs as part of `npm test`, entirely
  local/no network) validates the landed manifest schema/provenance, exact sha256/bytes
  and `gzip -9 -c` bytes against files, triangle/vertex ceilings, raw/gzip ceilings,
  `EXT_meshopt_compression` + `KHR_mesh_quantization` in `extensionsUsed` and
  `extensionsRequired`, 3 embedded source PNGs byte-identical (`material Default`),
  total production hero raw <=3,000,000 B, no single asset >2 MB raw / >1.5 MB gzip
  without pm approval, `public/assets/` contains exactly `manifest.json` + 3 LODs
  (<=3,500,000 B total; no 34 MB source under `public/`), no Git LFS, self-hosted
  decoder match to `three@0.188.0` (sha256, module export), and loader/asset wiring;
  LOD0 + decoder gzip <=3 MB first-playable target / <=5 MB ceiling. gzip sizes are
  recomputed with the system `gzip -9 -c` so they match the manifest exactly.

### Built asset measurements (landed Step 1 artifacts, 2026-12-28)

| LOD | Triangles | Vertices | Raw bytes | gzip -9 bytes | ceils (tris/verts/raw/gzip) | verdict |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| LOD0 | 78,000 | 46,073 | 886,476 | 774,220 | <=80k / <=50k / <=1.20 MB / <=1.20 MB (target <=0.90 MB) | pass |
| LOD1 | 31,500 | 19,380 | 629,040 | 585,027 | <=32k / <=20k / <=0.80 MB / <=0.65 MB | pass |
| LOD2 | 15,000 | 9,728 | 532,960 | 510,835 | <=16k / <=10k / <=0.65 MB / <=0.55 MB | pass |

Total production hero binaries: 2,048,476 B raw / 1,870,082 B gzip -9 (limit 3 MB raw).
LOD0 + decoder: 915,465 B raw / 781,882 B gzip -9 (first-playable asset payload accounting;
  app JS/CSS measured separately in the harness below).
All three LODs pass the Step 1 visual QA against the original
(`notes/ASSET-OPTIMISATION-STEP1.md`); the pre-approved 50% LOD fallback was not needed.
The LOD0 gzip value is under the 0.90 MB target; the 3 PNG textures are preserved
byte-identical.

### Tier 1 crypt enemy/guardian archetype LODs (Phase 2 slice 5, 2026-12-28)

Extends the same A5 pipeline to the Package B enemy/guardian archetypes so the crypt stage
can replace its procedural placeholders:

- Sources (sha256-verified, copied to `assets/source/` with `runtimeShipped:false`; Package B
  canonical paths recorded in `manifest.archetypeSources`):
  - `enemy_bonewalker.glb`: 8,013,416 B, 330,116 tris, 29 meshes / 5 PBR materials, sha256
    `32cc36e3f52ead82c42b36df9bff716ee250144d4d0270027bc102290c539fa0`.
  - `boss_spire_warden.glb`: 9,492,640 B, 391,204 tris, 31 meshes / 8 PBR materials, sha256
    `eb37079f3cb49db673e3a156a7463ad94e803153714a114f9de81c4f376d5b72`.
- Pipeline: `scripts/assets/build-model-lods.mjs` — multi-body proportional per-primitive
  meshoptimizer decimation, small `<=64`-tri primitives kept intact (preserves boxes/slabs
  such as the cleaver blade and hammer head), crease-60 normals, per-primitive materials and
  node hierarchy preserved, quantize + `EXT_meshopt_compression` + `KHR_mesh_quantization`
  (meshopt high). `scripts/build-assets.mjs` (`npm run assets:build`) rebuilds hero + all
  four archetype LODs deterministically (byte-identical) and runs the verifier.
- Targets/ceilings: enemy LOD0 60,000 tris target / LOD1 16,000; guardian LOD0 64,000 /
  LOD1 20,000. Manifest ceilings: LOD0 80,000 tris / 50,000 verts / 600,000 B raw /
  450,000 B gzip; LOD1 32,000 / 20,000 / 350,000 / 250,000.
- Manifest entries (`towerrpg.asset-manifest/v1`, `archetypePipeline` + `archetypeSources`
  + `archetypeQa`) record per-LOD sha256, raw/gzip -9 bytes, triangles/vertices, meshes,
  materials, extensions, normal mode, simplification error, command, date, budget checks and
  QA pointers. Runtime loads LOD0 only (`src/app/assets.ts` -> `bootApp` ->
  `Stage.addEnemyModel` -> `CryptRig.attachEnemyModel`); LOD1 ships for future adaptive LOD.

| Derivative | Triangles | Vertices | Raw bytes | gzip -9 bytes | sha256 | QA worst IoU / PSNR / fgMAE |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| `enemy_bonewalker.lod0` | 59,990 | 31,628 | 305,888 | 222,371 | `d53166127647e09a7f52b113bff522e2f3ec064c17ba2537c13d4ac800209a41` | 0.9883 / 42.26 dB / 0.461 |
| `enemy_bonewalker.lod1` | 15,998 | 8,978 | 117,800 | 73,794 | `4de861cb89a386423eddea71d9aba061c94129ce06aabc0866556b2a3e571a07` | 0.9739 / 32.99 dB / 1.269 |
| `boss_spire_warden.lod0` | 63,988 | 33,889 | 330,024 | 240,430 | `47d7a41d141569f5ff1d72fc3faf476db630c9f147787ed3d3c863bdee399684` | 0.9879 / 36.60 dB / 0.830 |
| `boss_spire_warden.lod1` | 19,988 | 11,392 | 143,104 | 92,232 | `d3c2467a022252bc69347490842f49836b5025b1f93b8a4248fe2df5a9de9428` | 0.9827 / 29.96 dB / 1.751 |

Total new archetype binaries 896,816 B raw / 628,827 B gzip -9 (limit 1,000,000 B raw); all
7 production derivatives total 2,945,292 B raw / 2,498,909 B gzip -9 (<=3 MB new runtime
budget); no single asset >2 MB raw or >1.5 MB gzip. Visual/numeric QA evidence:
`docs/assets-qa/archetype-lods-metrics.json`, `<model>-lod-side-by-side.png` and
`<model>-lod-diff-heatmap.png`, reproducible with
`node scripts/assets/qa-render-models.mjs --out <dir>` (Three.js r188 + SwiftShader headless
Chromium, same method as hero QA). Details/trade-off: `notes/CRYPT-STAGE.md`.

### Three.js r188 meshopt wiring

`src/game/gltf/load-gltf.ts` imports `MeshoptDecoder` from
`three/examples/jsm/libs/meshopt_decoder.module.js` (the pinned `three@0.188.0`
package, bundled same-origin by Vite; no CDN/network request) and calls
`loader.setMeshoptDecoder(MeshoptDecoder)` before loading. The runtime stage asset URL
is `./assets/hero_fighter.lod0.meshopt.glb` (`src/app/assets.ts`); the spike page
defaults to the same URL. The vendored decoder sha256 is
`09052bd8176290a56cc8fadae456c8a42b62d4d686f3d470aa78b368cf986e47`, 28,989 B raw /
7,662 B gzip -9.

## 2. Aligned browser harness (Step 3)

`scripts/spike-browser.mjs` now drives Playwright's headless Chromium CDP with
production gzip/brotli serving (prewarmed before launch), per-run device/network
profiles, and JSON output:

```bash
npm run build
node scripts/spike-browser.mjs --profile reference-4g --target app --runs 3 --warm 1
node scripts/spike-browser.mjs --throttle --target app --runs 3 --warm 1
node scripts/spike-browser.mjs --target spike --runs 1   # legacy asset/frame harness
```

- `--profile reference-4g` (canonical): 390x844 CSS @ DPR 2, mobile, CDP
  `Network.emulateNetworkConditions` 9 Mbps down = 1,179,648 B/s, 1.5 Mbps up =
  196,608 B/s, 40 ms RTT, `Emulation.setCPUThrottlingRate(4)`, cache disabled, cold,
  production gzip/brotli serving. Matches PlayCanvas `mobile-4g`.
- `--throttle` = `--profile stress-4g` (non-canonical slow-4G stress): 390x844 @ DPR 2,
  1.6 Mbps down (209,715 B/s) / 750 kbps up (96,000 B/s) / 150 ms RTT, 4x CPU, cache
  disabled; revised A5 <=9,000 ms cold / <=5,000 ms warm, payload <=2 MB gzip
  (target <=1.5 MB).
- `--runs <n>` cold runs use a fresh browser context with cache disabled; `--warm <n>`
  primes the HTTP cache once in a fresh context (production `Cache-Control`) and
  measures the next navigation with cache enabled.
- `--target app` (default) measures the real production app entry (`dist/index.html`,
  HUD + boot + hero); `--target spike` measures the standalone spike page.
- Each run records: exact profile, navigation/resource timing, app boot breakdown
  (HUD mount, surface create, asset request start/response start/response end/download,
  decode/parse after download, asset loaded -> first frame, navigation -> first frame),
  payload encoded/decoded bytes and server request log with chosen encoding, asset
  resource bytes, `renderer.info` (`render.calls/triangles`, memory geometries/textures),
  frame stats, `WEBGL_lose_context` injection/recovery result (`pass`), JS heap from
  CDP `Runtime.getHeapUsage` + performance metrics, screenshot PNG, page/console errors,
  and A5 verdicts.
- Screenshots default to `spike/three-test/out/`; `--out <path>` writes the JSON report.
- Representation caveat: the measured app stage is the Tier 1 crypt scene. After slice 5
  the app loads hero LOD0 + enemy LOD0 + guardian LOD0; the slice-7 re-measurement on the
  merged tree `deed6e5` (8 runs across both profiles) records **42 render calls / 138,502
  triangles / 4 textures / 41 geometries** in 6/8 runs (hero 78,000 tris + visible enemy
  LOD0 59,990 + environment; guardian LOD0 loaded but hidden while the crypt enemy is
  visible), and **13 calls / 78,518 tris / 4 textures / 12 geometries** in 2/8 runs that
  captured the pre-spawn frame before the enemy was visible (reference warm, stress cold
  run 2). The historical Step 3 hero-only numbers were 13–19 calls / 78,518–78,654 tris
  (enemy placeholder). A4 representative scene draw calls (100–200) are recorded
  separately (`summary.representativeSceneDrawCalls`, `notes/CRYPT-STAGE.md`) and NOT
  validated here; A4 stays **UNVERIFIED**.
- PWA precache caveat (slice 3): the service worker registers on the harness origin
  (`127.0.0.1` is a secure context) and precaches the 22-file app shell in the background.
  Those background requests appear in the server request log but are not counted in the
  page's first-playable payload; when a page asset is served from the SW cache its
  `performance` entry reports raw/decoded bytes with `transferSize: 0`, so the harness
  `firstPlayableEncodedBytes` is conservative (see §3).

### Headless WebGL2 on the home host

The Phase 1 hang (`webglProbe.available=false`; SwiftShader Vulkan tried `xcb_connect()`
with no X display) is fixed by launching headless Chromium with
`--ozone-platform=headless --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader --ignore-gpu-blocklist --disable-dev-shm-usage` and
stripping `DISPLAY`/`WAYLAND_DISPLAY` (matching `spike/playcanvas/scripts/run-spike.mjs`).
Verified WebGL2 renderer string: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device
(Subzero) (0x0000C0DE)), SwiftShader driver)`. This is software rasterization on a
4x-throttled CPU — a provisional headless proxy, not phone-GPU evidence; A3 fps,
sustained thermal, real cellular/Wi-Fi, device memory and iOS/WebKit remain unverified
until physical devices are provided.

## 3. Recorded evidence (2026-12-29, Phase 2 slice 7 re-measurement on merged tree `deed6e5`)

Committed evidence JSON + screenshots:
`spike/three-test/results/reference-4g-three-r188.json` (+ `reference-4g/` PNGs),
`spike/three-test/results/stress-4g-three-r188.json` (+ `stress-4g/` PNGs) and
`spike/three-test/results/payload-arithmetic-slice7.json` (reproduce with
`npm run perf:payload`; Node 20.20.2). The JSON `commit` field names the code commit the
dist was built from: **`deed6e59b52eb2ec88cf44cd0c1722afca91bbc7`** = slice-7 branch
merged with `origin/main` `b4ab1d9` (contains PR #19 slice 2, PR #20 slice 3 PWA, PR #22
slice 4 a11y, PR #21 slice 5 enemy/guardian assets, PR #23 slice 6 audio cues). The
preceding single-pass slice-7 measurement on `4046e0b` (before slices 4/6 landed) was
superseded by this merged-tree run; the branch has no `src/`/`public/` changes beyond that
merge, so the runtime bundle is identical to `deed6e5`. All numbers below are headless
Chromium SwiftShader on a 4x-throttled CPU (software rasterization) — a proxy, not
phone-GPU or cellular evidence.

| Profile | Runs | First playable cold (nav -> first frame) | Warm | Boot complete cold median | First frame after asset cold median (max) | Decode/parse cold median | Harness payload cold (br) | Wire arithmetic (br q11 / gzip -9) | Context loss | Heap cold / warm |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| reference-4g cold | 3 | min 2,061 / **median 2,062** / max 2,112 ms | — | 1,812 ms | 261 ms (307) | 186.2 ms | **1,710,236 B** | 1,499,702 B / 1,646,363 B | 3/3 pass | 7.28–9.50 MB |
| reference-4g warm | 1 | — | **1,433 ms** | — | — | — | 3,050,543 B decoded/cache-hit logical | (not compressed) | pass | 9.07 MB |
| stress-4g cold (`--throttle`) | 3 | min 2,914 / **median 2,958** / max 3,904 ms | — | 2,661 ms | 332 ms (851) | 307.4 ms | 1,886,223–1,938,476 B | 1,499,702 B / 1,646,363 B | 3/3 pass | 6.80–7.45 MB |
| stress-4g warm (`--throttle`) | 1 | — | **1,293 ms** | — | — | — | 3,050,543 B decoded/cache-hit logical | (not compressed) | pass | 9.71 MB |

### Payload arithmetic (brotli q11 / `gzip -9 -c`, tree `deed6e5` dist)

First-playable page responses after slices 2/3/4/5/6: `index.html` + 3 JS chunks
(`main`, `hud-host`, `context-loss-probe` with bundled three.js/MeshoptDecoder) + 3 CSS
(`main`, `pwa`, `hud`) + hero/enemy/guardian LOD0 GLBs.
`spike/three-test/results/payload-arithmetic-slice7.json` records each file's
raw/brotli/gzip -9 sizes and matches the reference-4g server log chosen-encoding bytes
exactly (`matchesServerLog: true`; all cold responses were brotli).

| Component | raw bytes | brotli q11 | gzip -9 |
| --- | ---: | ---: | ---: |
| App shell + PWA (HTML, 3 JS, 3 CSS; excludes `/sw.js` registration fetch 1,993 B br and the static-harness `/api/auth/guest` 404 placeholder 9 B) | 1,528,146 | 332,171 | 409,342 |
| Runtime LOD0 trio (hero 886,476 + enemy 305,888 + guardian 330,024 raw) | 1,522,388 | 1,167,531 | 1,237,021 |
| **First-playable page total** | **3,050,534** | **1,499,702** | **1,646,363** |

`public/assets/manifest.json` totals (all 7 shipped LODs): **2,945,292 B raw /
2,498,909 B gzip -9**; `public/assets/` ships only manifest + LODs (2,974,111 B);
`npm run assets:verify` and `test/assets-gate.test.mjs` pass. Single-asset A5 approval
policy: **no asset exceeds 2 MB raw or 1.5 MB gzip** (`anySingleAssetNeedsPmApproval:
false`; thresholds 2,000,000 / 1,500,000 B); largest is hero LOD0 at 886,476 B raw /
774,220 B gzip; archetype LOD0s are enemy 305,888 / 222,371 and guardian 330,024 /
240,430. No pm single-binary approval note is needed.

- **Canonical reference-4g A5: timing pass** (cold median 2,062 ms <= 5,000 ms; all 3
  runs <= 2,112 ms). **Payload pass** under both accountings: harness
  `firstPlayableEncodedBytes` **1,710,236 B brotli** (1,670.2 KiB) <= 3 MiB target
  (3,145,728 B) / <= 5 MiB ceiling (5,242,880 B); direct wire arithmetic 1,499,702 B
  brotli / 1,646,363 B gzip -9 also within the 3 MiB target. Context-loss recovery 4/4
  pass; 0 page errors.
- **Stress-4g (`--throttle`) revised A5: timing pass** (cold median 2,958 ms <= 9,000 ms,
  all <= 3,904 ms; warm 1,293 ms <= 5,000 ms); **cold payload ceiling pass** (harness
  1,886,223–1,938,476 B <= 2 MiB ceiling 2,097,152 B; gzip -9 fallback 1,646,363 B also
  <= 2 MiB); **1.5 MiB target (1,572,864 B) is mixed**: harness-measured cold payload
  exceeds it (1.89–1.94 MB), gzip -9 fallback exceeds it (1,646,363 B), direct brotli wire
  arithmetic is under it (1,499,702 B; also under 1.5 MB decimal). The JSON aggregate
  `summary.a5.verdict.payloadCeilingPass` / `payloadTargetPass` are **false** because
  `runs.every(...)` also evaluates the warm cache-hit run, whose `firstPlayableEncodedBytes`
  is 3,050,543 B decoded/raw logical size (> 2 MiB) rather than compressed transfer; each
  cold run's own `payloadCeilingPass` is `true` and `payloadTargetPass` is `false`.
- **Harness payload is conservative under slice-3 PWA caching.** `firstPlayableEncodedBytes`
  (reference 1,710,236 B; stress 1.89–1.94 MB) sums page `performance` resource entries;
  some GLB entries were served from the service-worker Cache API and report raw/decoded
  bytes with `transferSize: 0` instead of the brotli wire size (the server log confirms
  every cold response used brotli). The SW also fetches the 22-file precache in the
  background: reference cold server log 32 requests / 3,880,932 B br; stress cold runs
  29–30 requests / 3,114,687–3,132,905 B br — background precache is not counted in the
  page first-playable payload. Console: 1 cold error per run (`404 /api/auth/guest`
  because `spike-browser` serves `dist/` only, no API; the shell falls back offline),
  0 page errors; warm runs log the same 404 on prime + measured nav.
- **`renderer.info`**: 6/8 runs (all 3 reference cold + stress cold 1/3 + stress warm)
  record **42 render calls / 138,502 triangles / 4 textures / 41 geometries / 32 points**
  at frame 2–5 (Tier 1 crypt stage: hero LOD0 78,000 tris + visible crypt enemy LOD0
  59,990 tris + environment; guardian LOD0 loaded but hidden while the crypt enemy is
  visible); 2/8 runs (reference warm, stress cold run 2) captured the pre-spawn frame at
  **13 calls / 78,518 triangles / 4 textures / 12 geometries**. The A4 representative-scene
  100–200 draw-call budget is **not** validated here and stays **UNVERIFIED**; scene-graph
  estimates are in `notes/CRYPT-STAGE.md`.
- **Physical-device items remain UNVERIFIED** (unchanged from the §8.2 item 2 register):
  A3 60/30 fps, sustained thermal, device memory, battery, iOS/WebKit, physical
  mid-range Android over 4G timing, and A4 representative 100–200 draw calls. Proxy
  numbers are provisional and are not substituted for device-lab slots.

## 4. Reproduce / verify

```bash
npm ci
npm test                                       # includes test/assets-gate.test.mjs
npm run typecheck
npm run build
node scripts/assets/verify-manifest.mjs        # or: npm run assets:verify
npm run assets:build                           # needs Node 20+; byte-identical deterministic rebuild
node scripts/spike-browser.mjs --profile reference-4g --target app --runs 3 --warm 1 \
  --screenshot-dir spike/three-test/results/reference-4g \
  --out spike/three-test/results/reference-4g-three-r188.json
node scripts/spike-browser.mjs --throttle --target app --runs 3 --warm 1 \
  --screenshot-dir spike/three-test/results/stress-4g \
  --out spike/three-test/results/stress-4g-three-r188.json
npm run perf:payload                           # payload brotli/gzip arithmetic from dist + results
npm run acceptance:tier1                       # Phase 2 slice 7 live-shell Tier 1/idle-return acceptance
```

Build tooling (`gltf-transform` / meshoptimizer / Vite) needs Node >=20 (CI uses
Node 20); the home host's default `/usr/bin/node` is v18.19.1, so run the build tooling
with Node 20 (e.g. Node v20.20.2 on PATH).
