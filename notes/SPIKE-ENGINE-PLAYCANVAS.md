# TowerRPG — Phase 1 PlayCanvas engine spike (P1-D)

Date: 2026-12-28 (UTC)
Owner: generalist (towerrpg)
Status: measured local spike; input to the Three.js vs PlayCanvas engine decision (pm decides, does not merge here)
Scope: PlayCanvas side only (P1-A / `notes/SPIKE-ENGINE.md` owns the Three.js side).

## 1. Summary for the engine decision

- PlayCanvas `2.25.0` (MIT, engine-only, no editor/hosted dependency) loaded the TowerRPG
  hero asset in a minimal WebGL2 scene and rendered it successfully in headless Chromium
  131 on this host. Screenshots in `spike/playcanvas/results/` show the hero figure
  (non-blank foreground pixels, consistent across runs).
- `hero_fighter_textured.glb` (33,981,712 B, 310,710 triangles, 3× 512 px PBR maps) is
  too heavy as a first playable for the A5 budget. A documented lossless-geometry,
  lossy-quantization meshopt copy (`weld` + `EXT_meshopt_compression` QUANTIZE) is
  **9,094,236 B** (26.76 % of original), loads with the 29 KB meshopt decoder, and
  reduces GPU geometry buffers from 33.56 MB to 21.02 MB. It does not reduce the
  310,710 triangles.
- On an emulated 4G profile (9 Mbps down / 1.5 Mbps up / 40 ms RTT, 4× CPU throttle,
  390×844 @ DPR 2), the meshopt copy still reaches first hero frame at a median
  **11,828.8 ms** (range 11,816.8–12,108.3 ms over 3 runs). Of that, ~2.92 s is HTML +
  3.0 MB engine/app JS + decoder, and ~8.56 s is the 9.09 MB asset request. This misses
  the proposal A5 “first playable under 5 s on mid-range Android over 4G” target by
  design of the current inputs: 12.12 MB raw cannot arrive in 5 s at 9 Mbps even with
  zero processing (theoretical floor ≈ 10.8 s). The original 34 MB asset reaches first
  hero frame at **33,058.6 ms** on the same profile.
- Initial compressed download with the meshopt copy is ~6.42 MB gzip (engine + app +
  decoder + asset gzip) vs the A5 target of 3–5 MB gzip. The 34 MB original is ~11.25 MB
  gzip (no decoder).
- PlayCanvas scene overhead is small and clean for this asset: **1 forward draw call**
  (0 shadow/depth), 1 mesh instance, 1 material, 3 textures, CPU render submission
  ~0.8–3.35 ms median. Draw-call count is far under the A4 100–200 budget because the
  spike is a single static hero; it does not exercise instancing, batching, shadows,
  environments or HUD.
- Absolute frame times here are **SwiftShader software-rasterizer** numbers on a shared
  4-core host (median rAF frame interval 279 ms desktop, 638 ms mobile, 643 ms
  mobile-4g). They are **not** phone-GPU FPS evidence and cannot by themselves lock the
  60/30 fps A3 gates; they are useful only as a relative comparison if P1-B measures the
  same asset and profile with the same headless/software setup (or as a baseline before
  the physical-device matrix).
- Comparison input / provisional read: both engines face the same asset-size and
  triangle-count problem; PlayCanvas’s meshopt GLB loading worked with a 29 KB decoder
  and no custom loader code, which is a convenience advantage, while its prebuilt
  minified browser bundle is 2.98 MB raw / 773 KB gzip (603 KB brotli) before
  tree-shaking and already costs ~2.9 s of the 4G load time. Per the proposal, keep
  Three.js as the advised default if P1-B meets the same gates; PlayCanvas remains a
  credible fallback. Asset pipeline work (decimation/LOD, HTTP gzip/brotli, KTX2 or
  texture compression, engine tree-shaking) is required regardless of engine to meet
  A5. Do not lock the engine from this spike alone.

## 2. What was built (isolated under `spike/playcanvas/`)

No root files are modified: root `package.json`, `src/`, `test/`, `README.md`,
`AGENTS.md`, `notes/OVERVIEW.md`, `notes/PHASE1-DEVICE-MATRIX.md` and
`notes/SPIKE-ENGINE.md` are untouched. No `.github/workflows/` file is added. The spike
is excluded from root tests because root `npm test` runs `node --test test/` only and
the spike has its own `package.json` / `package-lock.json` and `node_modules`:

```bash
# root, unchanged behavior:
npm test          # 2 pass / 0 fail on this branch
```

Spike contents (`spike/playcanvas/`):

- `public/index.html`, `public/main.js` — engine-only PlayCanvas 2.25.0 scene (WebGL2,
  DPR capped at 2, camera auto-framed from the model AABB, two directional lights +
  ambient, no shadows), with load timeline, resource-timing, draw-call/VRAM and frame
  interval instrumentation.
- `scripts/server.mjs` — dependency-free static server (serves spike page, PlayCanvas
  `build/playcanvas.min.mjs` and `meshoptimizer/meshopt_decoder.mjs` from the spike’s
  own `node_modules`, and `assets/`).
- `scripts/run-spike.mjs` — reproducible headless driver using
  `playwright-core@1.49.0` + cached Chromium 131 headless shell. Profiles:
  `desktop` (1280×720, DPR 1, no throttling), `mobile` (390×844, DPR 2, no
  throttling), `mobile-4g` (390×844, DPR 2, CDP network 9 Mbps down / 1.5 Mbps up /
  40 ms RTT, 4× CPU throttle). Writes `results/<label>.json` and a PNG screenshot;
  records per-run load timeline, asset timing, draw calls, VRAM, rAF frame intervals,
  network bytes and host/browser/WebGL info.
- `scripts/optimize-asset.mjs` — reproducible `weld()` → `meshopt({ level: "medium" })`
  (QUANTIZE) compression using `@gltf-transform/core`/`functions@4.5.1` and
  `meshoptimizer@1.3.0`; writes `assets/hero_fighter_textured.meshopt.glb` and
  `results/asset-optimize.json`.
- `scripts/prepare-asset.mjs` — copies the original package-B GLB into
  `assets/hero_fighter_textured.glb` (gitignored, 34 MB) for the `original` variant.
- `assets/hero_fighter_textured.meshopt.glb` — committed compressed copy (9.09 MB).
- `results/` — measured result JSONs, screenshots and `asset-optimize.json` (committed
  as evidence).
- `README.md` — quick start and file map.

### Asset provenance and compression

- Source: package B
  `/home/dave/projects/agents/agents/generalist/artifacts/towerrpg-visuals-3d/models/hero_fighter_textured.glb`
  (sha256 `7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3`,
  33,981,712 B).
- Compressed copy:
  `spike/playcanvas/assets/hero_fighter_textured.meshopt.glb` sha256
  `73aa3511b642710fdbf841063249f9238235ad345634936ff2e8a47108e75bf7`,
  9,094,236 B (26.76 % of original; 24,887,476 B / 73.2 % saved), built in ~2.5 s.
  Uses required extensions `EXT_meshopt_compression` and `KHR_mesh_quantization`
  (PlayCanvas loads it after `pc.meshoptInitialize({ url })` with the 29,019 B
  `meshopt_decoder.mjs`).
- Geometry/content: 1 mesh, 1 primitive, 1 material, 3 embedded 512×512 PBR images
  (423,149 B total), **310,710 triangles** (unchanged), vertices 932,130 → 864,594
  after `weld()`, 0 animations. This is a quantization/meshopt compression pass, not a
  triangle decimation or texture-compression pass.

## 3. Bundle and asset sizes (measured on disk and in-browser)

Disk sizes with gzip -9 and brotli q11 (`bundle` / `asset.sizes` in
`results/desktop-meshopt.json`):

| Item | Raw bytes | gzip bytes | brotli bytes |
| --- | ---: | ---: | ---: |
| PlayCanvas engine (`playcanvas@2.25.0`, `build/playcanvas.min.mjs`) | 2,982,314 | 773,183 | 602,848 |
| meshopt decoder (`meshoptimizer@1.3.0`, `meshopt_decoder.mjs`) | 29,019 | 7,675 | 6,867 |
| Spike app JS (`public/main.js`) | 13,382 | 4,210 | 3,708 |
| Spike HTML (`public/index.html`) | 1,038 | 638 | 451 |
| **Initial JS+HTML with meshopt decoder** | **3,025,753** | **785,706** | **613,874** |
| **Initial JS+HTML without decoder** | **2,996,734** | **778,031** | **607,007** |
| Hero asset — meshopt copy | 9,094,236 | 5,631,199 | 4,220,588 |
| Hero asset — original package B | 33,981,712 | 10,476,085 | 6,959,236 |

Notes: the engine size is the prebuilt monolithic ESM bundle; a bundled/tree-shaken
app should be compared separately against P1-A’s Three.js build. The harness server
served files uncompressed (`Cache-Control: no-store`); resource-timing transfer sizes
matched disk sizes exactly. Production static hosting with gzip/brotli would reduce
the 4G transfer (meshopt GLB gzip 5.63 MB, engine+app gzip 0.79 MB), but even gzipped
the first-playable payload is ~6.42 MB, above the A5 3–5 MB gzip target. Server-observed
first-playable bytes per run: **12,119,989 B** (meshopt, including HTML/JS/decoder) and
**36,978,446 B** (original, no decoder).

## 4. Measured load timeline (median; min–max where repeated)

Environment: headless Chromium **131.0.6778.33** (`chromium_headless_shell-1148`,
Playwright `chromium.launch`, flags in `run-spike.mjs`), **ANGLE Vulkan SwiftShader
software renderer** (`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)
(0x0000C0DE)), SwiftShader driver)`), WebGL2. Host: Intel Core i5-4590, 4 logical
CPUs, 31 GiB RAM, Linux x64, Node 18.19.1; host load average during runs 3.1–9.4 on 4
cores (shared host). All times in ms from `performance.now()` relative to navigation
start; `firstHeroFrameAtMs` is the PlayCanvas `frameend` of the first frame rendered
with the hero present (render submitted; not a compositor/paint timestamp).

| Metric | desktop / meshopt (3 runs) | mobile / meshopt (3 runs) | mobile-4g / meshopt (3 runs) | desktop / original (1 run) | mobile-4g / original (1 run) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Viewport / canvas backing | 1280×720 / 1280×720 | 390×844 / 780×1688 | 390×844 / 780×1688 | 1280×720 / 1280×720 | 390×844 / 780×1688 |
| DPR (cap 2) | 1 | 2 | 2 | 1 | 2 |
| Network / CPU throttle | none / 1× | none / 1× | 4G / 4× | none / 1× | 4G / 4× |
| Navigation → module evaluated (engine loaded) | 158.8 (130.7–159.0) | 170.3 (136.2–196.7) | 2,922.6 (2,906.0–2,943.7) | 163.2 | 2,976.2 |
| App started | 223.2 (190.1–225.0) | 238.9 (196.1–258.9) | 3,113.8 (3,081.9–3,120.2) | 218.7 | 3,155.7 |
| Asset request start | 223.2 (190.1–225.0) | 238.9 (196.1–258.9) | 3,113.8 (3,081.9–3,120.2) | 218.7 | 3,155.7 |
| Asset loaded (callback) | 537.0 (450.3–578.4) | 570.9 (448.9–585.6) | 11,676.8 (11,674.5–11,968.5) | 545.9 | 32,929.5 |
| Asset request → loaded | 312.0 (260.1–355.2) | 326.7 (252.8–332.0) | 8,560.6 (8,556.6–8,886.5) | 327.2 | 29,773.7 |
| Asset download (resource timing start→responseEnd) | 83.5 (55.4–90.2) | 75.5 (54.5–84.8) | 7,878.9 (7,871.3–7,954.2) | 171.1 | 29,260.4 |
| Asset parse + instantiate + upload (asset callback − responseEnd) | 226.2 (202.2–262.3) | 239.1 (195.5–253.8) | 675.7 (671.2–922.0) | 153.8 | 503.7 |
| First hero frame (from navigation) | **581.1 (497.4–626.2)** | **624.2 (499.3–638.0)** | **11,828.8 (11,816.8–12,108.3)** | **596.1** | **33,058.6** |
| First frame after asset loaded | 47.1 (44.1–47.8) | 52.4 (50.4–53.3) | 140.0 (139.8–154.3) | 50.2 | 129.1 |

First-byte times were ~24–64 ms across all profiles and runs. On the 4G profile the
engine/HTML/decoder transfer + parse up to app start is
~3.1 s and the meshopt asset download is ~7.88 s (the remaining ~0.68 s is
request/queue and meshopt decode/upload; parse+instantiate+upload is ~0.68 s with 4×
CPU throttle vs ~0.23 s unthrottled). The mobile-4g original run shows the 34 MB asset
dominating: ~29.26 s download + ~0.50 s parse/upload.

Run-to-run noise is visible in the ranges (shared host load); medians are the primary
numbers and every run is preserved in the result JSONs.

## 5. Draw calls, VRAM, scene stats and frame time

Scene: single hero entity, 1 mesh instance, 1 material, 3 textures, 2 directional
lights + ambient, no shadows, no environment map, no animation, dark clear color.
Camera was auto-fitted to the model AABB (bounds roughly −61..66 × 0..209 × −28..32
asset units) with 42° FOV.

| Metric | desktop / meshopt | mobile / meshopt | mobile-4g / meshopt | desktop / original | mobile-4g / original |
| --- | ---: | ---: | ---: | ---: | ---: |
| Draw calls per frame (forward / depth / shadow / total) | 1 / 0 / 0 / 1 | 1 / 0 / 0 / 1 | 1 / 0 / 0 / 1 | 1 / 0 / 0 / 1 | 1 / 0 / 0 / 1 |
| Mesh instances / render components | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 |
| VRAM geometry buffers (`vram.geom`) | 21,020,444 B | 21,020,444 B | 21,020,444 B | 33,556,724 B | 33,556,724 B |
| VRAM total used (`vram.totalUsed`) | 25,256,924 B | 25,256,924 B | 25,256,924 B | 37,793,204 B | 37,793,204 B |
| rAF frame interval median (ms) | 279.1 (270.35–354.25) | 638.2 (465.5–694.25) | 643.3 (613.4–680.7) | 274.8 | 609.9 |
| rAF frame interval p95 (ms) | 573.1 (533.7–800.2) | 924.8 (849.4–934.5) | 845.4 (749.1–1,236.1) | 616.1 | 738.7 |
| rAF frame interval mean (ms) | 316.3 (273.37–404.21) | 641.87 (509.45–686.73) | 699.12 (634.52–743.39) | 292.78 | 623.6 |
| FPS from mean interval | 3.16 (2.47–3.66) | 1.56 (1.46–1.96) | 1.43 (1.35–1.58) | 3.42 | 1.60 |
| PlayCanvas CPU `renderTime` median (ms) | 1.2 (0.6–1.2) | 0.8 (0.7–0.95) | 3.35 (3.3–4.15) | 0.9 | 2.3 |

Frame-time method: after the first hero frame, warm up for at least 10 frames and
3,000 ms, then record 10 rAF `frameend` intervals per run; 3 runs per profile (1 run
for the original-asset comparisons). PlayCanvas `stats.frame.renderTime` is the JS-side
render submission time; the large rAF intervals are dominated by SwiftShader software
rasterization on a shared, loaded CPU host. Outliers (p95 up to ~800–1,236 ms) reflect
host contention/scheduler noise, not a phone GPU. Raw per-frame intervals for each run
are in the result JSONs (`frameTime.rawIntervalsMs`).

Screenshots (PNG, written by the runner; foreground fraction measured against the
corner background pixel): `results/desktop-meshopt-screenshot.png` (1280×720,
foreground 8.15 %), `results/mobile-meshopt-screenshot.png` (780×1688, 30.5 %),
`results/mobile-4g-meshopt-screenshot.png`, `results/desktop-original-screenshot.png`,
`results/mobile-4g-original-screenshot.png`. All runs had zero page errors and zero
console warnings/errors. Visual review of the PNGs confirms the hero figure renders
(centered armoured figure with sword/shield/legs); this is not a full visual quality
pass.

## 6. Reproducible commands

On this host (from the repo root after checkout):

```bash
cd spike/playcanvas
npm ci

# Reported meshopt runs (measured commands; 3 runs x 10 frames each):
npm run spike -- --profile desktop --asset meshopt --runs 3 --frames 10
npm run spike -- --profile mobile --asset meshopt --runs 3 --frames 10
npm run spike -- --profile mobile-4g --asset meshopt --runs 3 --frames 10

# Reported original-asset runs (original GLB is gitignored; copy from package B first):
npm run prepare-asset -- --src /home/dave/projects/agents/agents/generalist/artifacts/towerrpg-visuals-3d/models/hero_fighter_textured.glb
npm run spike -- --profile desktop --asset original --runs 1 --frames 10
npm run spike -- --profile mobile-4g --asset original --runs 1 --frames 10

# Rebuild the committed compressed copy and its report:
npm run optimize-asset

# Manual visual check in a WebGL2 browser:
npm run serve   # http://127.0.0.1:4173/?asset=meshopt&frames=10
```

`node scripts/run-spike.mjs --help` lists profiles/assets/environment variables.
`CHROME=/path/to/chrome` overrides the default cached Chromium path
(`/home/dave/.cache/ms-playwright/chromium_headless_shell-1148/chrome-linux/headless_shell`).
On a machine without that browser, install Playwright Chromium or point `CHROME` at a
WebGL2-capable Chromium/Chrome. The runner clears `DISPLAY` for the child and passes
`--ozone-platform=headless --use-gl=angle --use-angle=swiftshader
--enable-unsafe-swiftshader --ignore-gpu-blocklist --no-sandbox
--disable-dev-shm-usage` plus background-throttling flags; without clearing `DISPLAY`
this host’s absent X server makes ANGLE fail EGL init.

Root test check (excluded from spike):

```bash
npm test   # node --test test/ -> 2 pass / 0 fail
```

## 7. Caveats and limits

- **Software rendering, not a phone GPU.** SwiftShader (ANGLE Vulkan) on an Intel
  i5-4590 has no /dev/dri; frame times are dominated by CPU software rasterization and
  host contention (load average 3.1–9.4 on 4 cores during runs). They do not validate
  the proposal A3 60/30 fps targets; physical Android/iPhone measurements or the
  emulator/profile fallback in `notes/PHASE1-DEVICE-MATRIX.md` are still required.
- **Shared host noise.** Frame intervals varied between runs (e.g. 465–694 ms mobile
  medians) and include a few scheduler outliers. Medians over 3 runs × 10 frames are
  reported; every raw run is in `results/*.json`.
- **4G profile is CDP emulation**, not cellular: 9 Mbps down / 1.5 Mbps up / 40 ms
  RTT + 4× CPU throttle on loopback HTTP (no TLS, no CDN, no packet loss, no HTTP
  compression). It is a relative load-time profile only. The harness also leaves
  Chromium’s desktop user agent in mobile emulation (viewport, DPR, touch and
  `isMobile` are emulated; UA is not).
- **First hero frame** is the PlayCanvas `frameend` for the first frame containing the
  hero (render submitted); it is not a browser compositor-presented/paint timestamp.
  The screenshot is taken after the measurement window and confirms the hero rendered,
  but it is not a trace of compositor presentation.
- **Single static asset scene.** No shadows, environment map, tone-mapping, animation,
  HUD, other characters, tower geometry, post-processing or batching/instancing are
  exercised. Draw calls = 1 and CPU render submission ~1–3 ms say little about the
  full game; A4 draw-call behavior needs a representative scene. Textures are 3×
  512 px (within the A4 ≤2048 character/prop budget) but are uncompressed PNGs in the
  GLB.
- **Compression is a variant, not the original.** The 9.09 MB meshopt copy is a
  quantization/meshopt pass (weld + `EXT_meshopt_compression` QUANTIZE), not a
  triangle reduction or KTX2 texture compression. It preserves 310,710 triangles and
  is lossy at the quantization level; visual regression was only checked by screenshot.
  Both variants are measured and labelled; any Three.js comparison must state which
  variant it uses. The compressed copy is committed; the 34 MB original is copied from
  package B on demand and is not in git.
- **Bundle comparison caveat.** `playcanvas.min.mjs` is the prebuilt monolithic
  minified ESM bundle; it was not tree-shaken by an app bundler. P1-A’s Three.js bundle
  should be compared using equivalent production bundling settings (or engine core
  only), and its asset/load/frame methodology should match this document’s definitions
  before making a decision.
- **Host toolchain mismatch note.** The root `package.json` declares Node >=20, but
  this host’s `node` is 18.19.1. The spike pins Node-18-compatible tooling
  (`playwright-core@1.49.0` matching Chromium 131 revision 1148; `sharp@0.33.5`
  override for `@gltf-transform/functions`’ `ndarray-pixels`) so `npm ci` and the
  runner work on this host and on Node 20+. No root dependency or root config was
  changed.
- **No Actions workflow** was added at PR #2 time; the towerrpg-only Actions exception
  had not landed yet then. CI now exists (`.github/workflows/ci.yml`, `docs/CI.md`);
  local `npm test` / `npm run build` evidence remains the merge gate (`require_ci:
  false`).

## 8. Comparison input for the Three.js vs PlayCanvas decision

For P1-A/P1-B and pm’s review checkpoint, align these fields (all are present in
`spike/playcanvas/results/*.json`):

1. Bundle size: engine minified raw/gzip/brotli; total initial JS+HTML with the glTF
   compression decoder; and whether the build is tree-shaken.
2. Asset variant: original 33.98 MB / 310,710 triangles vs the 9.09 MB meshopt copy;
   raw/gzip/brotli size; parse+upload cost and GPU geometry-memory cost.
3. Load timeline on the same profiles: navigation → engine evaluated → app start →
   asset download → parse/instantiate/upload → first hero frame; plus total network
   bytes. Report the 4G profile configuration alongside numbers.
4. Draw calls, mesh/material/texture counts and VRAM geometry; note that the single
   hero yields 1 draw call and does not exercise the 100–200 draw-call budget.
5. Frame time: rAF median/p95 and CPU render-submission time with the same browser,
   viewport/DPR, warmup and sample count; state the renderer (SwiftShader vs real
   GPU) and host load. Do not compare phone-GPU frame times against SwiftShader numbers
   as if they were equivalent.
6. Decision gates from the amendment and proposal: A5 first playable ≤5 s on
   mid-range Android/4G and ≤3–5 MB gzip first playable; A3 60/30 fps on the device
   matrix; A4 draw calls/textures. Current evidence says **A5 is not met by the current
   hero + engine bundle on emulated 4G for either asset variant** (11.83 s / 33.06 s),
   so the plan needs asset decimation/LOD or a revised A5 target regardless of engine,
   and the frame-time/A3 gate still needs physical devices. PlayCanvas is viable and
   loaded the meshopt GLB cleanly; keep the proposal’s advised default (Three.js r188)
   unless P1-B’s numbers are materially worse on the same tests.

## 9. Evidence index

- Results: `spike/playcanvas/results/desktop-meshopt.json`,
  `desktop-original.json`, `mobile-meshopt.json`, `mobile-4g-meshopt.json`,
  `mobile-4g-original.json`, `asset-optimize.json`.
- Screenshots: `spike/playcanvas/results/*-screenshot.png`.
- Harness: `spike/playcanvas/public/main.js`, `spike/playcanvas/scripts/run-spike.mjs`,
  `spike/playcanvas/scripts/server.mjs`, `spike/playcanvas/scripts/optimize-asset.mjs`,
  `spike/playcanvas/scripts/prepare-asset.mjs`.
- Compressed asset: `spike/playcanvas/assets/hero_fighter_textured.meshopt.glb`.
