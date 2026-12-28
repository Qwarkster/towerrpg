# TowerRPG asset pipeline and A5 measurement harness

Status: implemented 2026-12-28 (pm-approved A5 plan, `notes/ASSET-OPTIMISATION.md`,
approval record `agents/pm/artifacts/towerrpg/towerrpg-a5-asset-optimisation-approval-2026-12-28.md`).
Owners: implementer (Steps 2–3), generalist (Step 1 visual QA).

## 1. Deterministic build and manifest (Step 2)

- Authoring source: `assets/source/hero_fighter_textured.glb` (33,981,712 B, sha256
  `7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3`). It was moved out
  of `public/` so the 34 MB source is not shipped at runtime.
- Build command (Node 20+; tooling is devDependency-only, no runtime dependency):
  `npm run assets:build -- --date 2026-12-28` (or `node scripts/build-assets.mjs`).
- Pipeline: read source GLB; clear per-corner `NORMAL`; `weld` by identical
  position/UV; meshoptimizer `simplify` (`ratio` 0.25 / 0.08 / 0.035, `error` 0.001);
  recompute area-weighted smooth normals grouped by exact position; `meshopt`
  (`level: medium`, position 14 bits / normal 8 bits / texcoord 10 bits) which writes
  `EXT_meshopt_compression` + `KHR_mesh_quantization`; retain the material and all 3
  PNG textures.
- Outputs under `public/assets/`: `hero_fighter.lod0.meshopt.glb`,
  `hero_fighter.lod1.meshopt.glb`, `hero_fighter.lod2.meshopt.glb`, and
  `manifest.json`. Re-running with a fixed `--date` produces byte-identical GLBs and
  manifest (verified by comparing two builds).
- Manifest records: schema, date, source path/sha256/bytes, decoder (three@0.188.0
  module import path/sha256/bytes/gzip), pipeline tool versions + command + parameters,
  approved budget policy, per-LOD path/role/lod/sha256/raw bytes/gzip -9 bytes/
  triangles/vertices/extensions/tool+version+command/date/budget ceilings + verdict,
  and totals including LOD0 + decoder payload.
- `node:test` gate: `test/assets-gate.test.mjs` (runs as part of `npm test`, entirely
  local/no network) validates manifest hashes, exact sha256 against files, triangle/
  vertex ceilings, raw/gzip ceilings, `EXT_meshopt_compression` +
  `KHR_mesh_quantization` in `extensionsUsed` and `extensionsRequired`, 3 preserved
  textures, total production hero raw <=3,000,000 B, single binary <=2 MB raw /
  <=1.5 MB gzip unless pm-approved, total `public/assets` <=3,500,000 B, no 34 MB
  source under `public/`, no Git LFS, self-hosted decoder match to `three@0.188.0`,
  and loader/asset wiring. gzip sizes are recomputed with a small tolerance because
  Node 18 vs Node 20 zlib patches differ by a few bytes; sha256 is exact.

### Built asset measurements (2026-12-28)

| LOD | Triangles | Vertices | Raw bytes | gzip -9 bytes | ceils (tris/verts/raw/gzip) | verdict |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| LOD0 | 77,676 | 47,887 | 938,788 | 801,361 | <=80k / <=50k / <=1.20 MB / <=1.20 MB (target <=0.90 MB) | pass |
| LOD1 | 24,856 | 18,942 | 637,496 | 585,986 | <=32k / <=20k / <=0.80 MB / <=0.65 MB | pass |
| LOD2 | 10,874 | 8,906 | 530,064 | 507,666 | <=16k / <=10k / <=0.65 MB / <=0.55 MB | pass |

Total production hero binaries: 2,106,348 B raw / 1,895,013 B gzip -9 (limit 3 MB raw).
LOD0 + decoder: 967,777 B raw / 809,112 B gzip (first-playable asset payload accounting;
  app JS/CSS measured separately in the harness below).
The LOD0 gzip value is under the 0.90 MB target; the 3 PNG textures are preserved.
The 50% LOD fallback remains pre-approved if visual QA of Step 1 rejects these derivatives.

### Three.js r188 meshopt wiring

`src/game/gltf/load-gltf.ts` imports `MeshoptDecoder` from
`three/examples/jsm/libs/meshopt_decoder.module.js` (the pinned `three@0.188.0`
package, bundled same-origin by Vite; no CDN/network request) and calls
`loader.setMeshoptDecoder(MeshoptDecoder)` before loading. The runtime stage asset URL
is `./assets/hero_fighter.lod0.meshopt.glb` (`src/app/assets.ts`); the spike page
defaults to the same URL. The vendored decoder sha256 is
`09052bd8176290a56cc8fadae456c8a42b62d4d686f3d470aa78b368cf986e47`, 28,989 B raw /
7,751 B gzip on Node 20.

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
- Representation caveat: after main #13 merged, the measured app stage is the Tier 1
  crypt scene (hero + crypt environment/enemies; 19 draw calls / 78,330 triangles / 4
  textures), not the A4 representative 100–200 draw-call scene. A4 draw calls are
  recorded separately (`summary.representativeSceneDrawCalls`) and NOT validated here.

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

## 3. Recorded evidence (2026-12-28, Three.js r188 / WebGL2 headless proxy)

Committed evidence JSON + screenshots:
`spike/three-test/results/reference-4g-three-r188.json` (+ `reference-4g/` PNGs) and
`spike/three-test/results/stress-4g-three-r188.json` (+ `stress-4g/` PNGs). The JSON
`commit` field names the code commit the dist was built from.

| Profile | Runs | First playable (nav -> first frame) | Boot complete | First frame after asset | Payload (br) | LOD0 br asset | Decode/parse | Context loss | Heap (post-load) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| reference-4g cold | 3 | median **1,856 ms** (min 1,774 / max 1,904) | median 1,627 ms | median 234 ms (max 261) | **1,096,983 B** | 774,593 B | median 110.2 ms | 3/3 pass | 8.4–9.1 MB |
| reference-4g warm | 1 | **950 ms** | 759 ms | 193 ms | 1,096,983 B logical (HTML 565 B served, assets cache-hit) | cache hit | 96.1 ms | pass | 11.4 MB |
| stress-4g cold (`--throttle`) | 3 | median **6,504 ms** (min 6,489 / max 6,507) | median 6,285 ms | median 226 ms (max 227) | 1,096,983 B | 774,593 B | median 99.1 ms | 3/3 pass | 6.3–9.2 MB |
| stress-4g warm (`--throttle`) | 1 | **990 ms** | 805 ms | 189 ms | HTML served, assets cache-hit | cache hit | 96.5 ms | pass | 8.5 MB |

- Canonical reference-4g A5: first playable <=5,000 ms cold **pass** (median 1,856 ms;
  all 3 cold runs <=1,904 ms); first-playable gzip payload <=3 MB target / <=5 MB
  ceiling **pass** (1,096,983 B brotli; 1,071.3 KiB); context-loss recovery **pass**.
- Stress-4g revised A5: cold <=9,000 ms **pass**; warm <=5,000 ms **pass**; payload
  <=2 MB gzip **pass** (1,096,983 B; also under 1.5 MB target).
- `renderer.info`: 19 render calls, 78,330 triangles, 4 textures in all runs (Tier 1
  crypt stage: hero + environment/enemies after main #13); representative-scene A4
  draw calls are not measured here and are recorded separately.
- Serving used brotli quality 11 for all 7 cold requests (HTML, 2 CSS, 3 JS chunks,
  LOD0 GLB); gzip -9 is the fallback. All payload/budget byte observations are from
  `performance` resource entries and the server request log; screenshots are 780x1688
  (390x844 @ DPR 2).
- These numbers are **headless SwiftShader proxy — unverified on physical hardware**;
  they do not satisfy A3, thermal, physical iOS/WebKit, or the device-lab slots.

## 4. Reproduce / verify

```bash
npm ci
npm test                                   # includes test/assets-gate.test.mjs
npm run typecheck
npm run build
npm run assets:build -- --date 2026-12-28  # needs Node 20+; deterministic rebuild
node scripts/spike-browser.mjs --profile reference-4g --target app --runs 3 --warm 1 \
  --screenshot-dir spike/three-test/results/reference-4g \
  --out spike/three-test/results/reference-4g-three-r188.json
node scripts/spike-browser.mjs --throttle --target app --runs 3 --warm 1 \
  --screenshot-dir spike/three-test/results/stress-4g \
  --out spike/three-test/results/stress-4g-three-r188.json
```
