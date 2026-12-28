# TowerRPG Phase 1 device and performance matrix

Status: plan — no physical-device measurements recorded yet. Phase 1 exit gate checked
2026-12-28: **GO-with-conditions**
(`agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` §7;
independent review:
`agents/reviewer/artifacts/towerrpg-phase1-exit-gate-review-2026-12-28.md`).
Physical devices remain pending; A3/thermal/memory stay **unverified** if absent.
Owner: `pm`; drafted by `generalist`. Date: 2026-12-28.

## Summary

The Phase 1 exit gate requires A3-A5 evidence on two Android phones and two iPhones;
exact models and OS versions are pending human availability (scope amendment §5 item 2,
`:145-147`). Until devices are provided, headless profile runs from PR #1 (Three.js) and
PR #2 (PlayCanvas) are recorded as fallback evidence and the affected budgets stay
**unverified** (the 2026-12-28 exit-gate verdict is GO-with-conditions, `amendment` §7;
A3/thermal/memory stay unverified if physical devices are absent). This page defines the
target matrix, what to measure, the run steps and the recording template mapped to
proposal A3-A5 (`towerrpg-proposal.md:34-36`, `:257-276`) and the Phase 1 gate
(`amendment:128-138`). It records no numbers itself.

## 1. Target device matrix

Targets are a representative matrix, not an exhaustive list (proposal §2.5 `:261`).
Exact model/OS/browser cells are filled when the human confirms access.

| Slot | Tier | Reference class | Exact model / OS / browser | Status |
| --- | --- | --- | --- | --- |
| Android-1 | high | recent flagship Android | TBD — human provides | pending |
| Android-2 | mid or low | 2022-23 mid-range Android; Android 12+ mid GPU for low | TBD — human provides | pending |
| iPhone-1 | high | iPhone 13 or newer | TBD — human provides | pending |
| iPhone-2 | mid | iPhone 11/12 class | TBD — human provides | pending |

- Record exact model, OS version, browser + version, DPR, screen size, and WebGL/WebGPU
  renderer string (PR #1 harness `webglProbe`; `chrome://gpu` on Android; Safari
  feature flags on iOS) for every slot.
- Map the human's actual devices to the closest tier and note coverage gaps (e.g. no
  low-tier device) instead of inventing a substitute.
- Do not assume device access; physical-device availability is a human decision
  (amendment `:145-147`).

## 2. What to measure

| Metric | Definition | Instrument / current source | Budget ref |
| --- | --- | --- | --- |
| Bundle + asset size | Raw / gzip / brotli for initial JS+HTML, asset variant, total first-playable payload | `npm run build`; `scripts/spike-model.mjs`, `spike-glb.mjs` (PR #1); PlayCanvas result `bundle` / `asset.sizes` (PR #2) | A5: <=3-5 MB gzip first playable, <=20 MB gzip before first combat |
| Load / first playable | Navigation -> first rendered hero / first playable; stage timeline (engine, asset download, parse/upload) | PR #1 report `loadMs`, `firstPlayableMs` (measured from load start, not navigation); PR #2 timeline `firstHeroFrameAtMs` and stage timings | A5: first playable <5 s on mid-range Android over 4G |
| Frame time p50/p95 | rAF frame interval percentiles and fps after warmup | PR #1 `frames.p50Ms/p95Ms/maxMs/fps`; PR #2 `frameTime` (`rawIntervalsMs`, median/p95) | A3: high 60 fps, mid 30-60 adaptive, low 30; render scale 0.75-1.0 / 0.5-0.85 / 0.5-0.75, DPR cap 2 |
| Draw calls (plus triangles/textures) | Max per frame; material/texture counts | PR #1 `frames.drawCallsMax`, `trianglesMax`, `model`; PR #2 `finalStats` / VRAM | A4: 100-200 draw calls mobile (working 150-200, low tier 100); textures <=2048 chars/props, <=4096 atlas |
| Memory | JS heap, GPU/VRAM, process peak, leak over soak | PR #2 records `vram` (`geom`, `totalUsed`); neither harness records JS heap or OS process memory yet — capture externally (Chrome remote DevTools, Safari Web Inspector, `adb shell dumpsys meminfo`) and add fields before the gate | Report peak + baseline; no separate numeric A-budget |
| Context loss | `WEBGL_lose_context` `loseContext()`/`restoreContext()`; confirm renderer recovers with saved state intact on the server | No injection in either Phase 1 harness yet; add a test hook or validate in the Phase 2 app shell before the gate | Proposal table 6 (`:275`): recover from `webglcontextlost` with state intact on the server |
| Thermal soak | Sustained loop (proposed 15 min) recording start/end fps and p50/p95, thermal signal, battery % | Devices only (proposed default 15 min; state actual duration); Android `dumpsys thermalservice`, iOS thermal state | A3 sustained fps; emulator fallback cannot validate |

## 3. Emulator / headless-profile fallback (explicit limits)

Existing proxy runs (record these as fallback only):

- Three.js (PR #1): `scripts/spike-browser.mjs` drives headless Chromium 131 at
  390x844 @ DPR 2 with SwiftShader. `--throttle` applies CDP cellular4g 1.6 Mbps down /
  750 kbps up / 150 ms RTT + 4x CPU; loopback HTTP, uncompressed, cache disabled. On the
  current shared host WebGL2 context creation failed (no display/X; SwiftShader
  `xcb_connect`), so no browser numbers were obtained (PR #1 `notes/SPIKE-ENGINE.md:69-81`).
- PlayCanvas (PR #2): `spike/playcanvas/scripts/run-spike.mjs` drives headless Chromium
  131 with ANGLE Vulkan SwiftShader. Profiles: `desktop` (1280x720, DPR 1), `mobile`
  (390x844, DPR 2), `mobile-4g` (390x844, DPR 2, CDP 9 Mbps down / 1.5 Mbps up / 40 ms
  RTT + 4x CPU); loopback HTTP, uncompressed, `no-store`. Measured 4G first hero frame
  median **11,828.8 ms** (meshopt 9.09 MB asset) and **33,058.6 ms** (original 34 MB),
  1 forward draw call, rAF medians 279-643 ms on software rendering
  (`notes/SPIKE-ENGINE-PLAYCANVAS.md:135-205`, `:248-294`).

Explicit limits:

- SwiftShader software rasterization on a shared CPU host is **not** phone-GPU frame
  time; it cannot lock the A3 60/30 fps gates (`notes/SPIKE-ENGINE-PLAYCANVAS.md:250-257`).
- The two harnesses' "4G" profiles differ (1.6 Mbps / 150 ms vs 9 Mbps / 40 ms RTT).
  Record the exact profile with every number; align both to the same profile before any
  engine comparison.
- CDP emulation has no TLS, CDN, packet loss or HTTP compression; both servers send
  uncompressed bytes, so production gzip/brotli would lower transfer (PlayCanvas notes
  `:258-263`).
- No real iOS/WebKit/Safari, no thermal throttling, no memory pressure, no mobile GPU
  driver quirks. Android emulator (AVD with GPU acceleration) and iOS Simulator are
  host-class proxies only; useful for functional/context-loss checks and rough timing.
- The PlayCanvas harness leaves the host desktop UA in mobile emulation; the Three.js
  harness sets mobile metrics and records `ua`.
- Mark every fallback row `proxy - unverified on hardware`; never substitute proxy
  numbers for a missing physical slot.

## 4. Run steps

PR #1 and PR #2 are merged on `main` (`b35c557`); run these on `main`. Node
20+ is required (`engines`), though this host may be Node 18.19.1 (warning only).

A. Build and unit gate (before any device pass):

```bash
npm ci && npm test && npm run build && npm run typecheck
npm run spike:model && npm run spike:glb
cd spike/playcanvas && npm ci && npm run spike -- --profile mobile-4g --asset meshopt --runs 3 --frames 10
```

B. Host fallback (no device):

```bash
npm run spike:browser -- --throttle   # prints JSON to stdout; writes a screenshot under spike/three-test/out/
```

Save the printed JSON and screenshot as evidence. Three.js `--throttle` applies the
cellular4g profile above; PlayCanvas writes `spike/playcanvas/results/<label>.json`.
For a same-profile engine comparison, match CDP throttle values in both runners and
state the profile in the row.

C. Physical devices (once the human provides devices and a LAN host/URL):

1. Build (`npm run build`) and serve on the home host's LAN, e.g.
   `npm run preview -- --host 0.0.0.0` (Three.js harness is at
   `/spike/three-test/index.html?asset=./assets/hero_fighter_textured.glb`). Do not add
   public exposure; Tailscale is only needed for remote devices and the home host is not
   yet joined (`agents/docs/tailscale-runbook.md:8`).
2. PlayCanvas note: `npm run serve` binds `127.0.0.1` only
   (`spike/playcanvas/scripts/server.mjs:42,85-86`) — add a `HOST` option or the
   equivalent LAN-accessible route before device runs; the page shows load/frame/draw-call
   results in its HUD and `window.__SPIKE_RESULT__`.
3. On each device, in its real browser: use a fresh/private tab or clear cache for cold
   loads; capture 3 cold loads (use the median) and then 3 runs x at least 10 frames
   during steady state after warmup (PR #1 harness `durationMs` default 4000 ms; PR #2
   `--runs 3 --frames 10`). Record device/browser/profile details and a screenshot.
4. Run context-loss injection (`WEBGL_lose_context`) and the thermal soak; record both.
5. Enter every device result in the §5 template. Leave missing slots `pending - human
   device` and their budgets `unverified`.

## 5. Recording template

Copy one block per device/slot (physical device preferred; proxy rows explicitly marked):

```text
slot:            Android-1 | Android-2 | iPhone-1 | iPhone-2 | fallback-<profile>
evidence type:   physical | emulator | headless-proxy
device:          <model> / <OS version> / <browser + version>
GPU/WebGL:       <unmasked renderer string>
tier:            high | mid | low
harness:         three-test (PR #1) | playcanvas (PR #2) | Phase 2 app
commit/run:      <sha or branch>; date/time (UTC); host
renderer:        WebGL2 | WebGPU; render scale <0.5-1.0>; DPR <1-2>
asset variant:   original 33,981,712 B | meshopt 9,094,236 B | other <bytes>
build:           initial JS+HTML <raw/gzip/brotli>; first-playable payload <gzip>; before-first-combat <gzip>
network profile: <LAN | cellular4g 1.6 Mbps/750 kbps/150 ms + 4x CPU | 9 Mbps/1.5 Mbps/40 ms + 4x CPU | other>
load:            loadMs <..>; firstPlayableMs <..>; stages <engine/asset/parse-upload>
frame time:      p50 <..> ms; p95 <..> ms; max <..> ms; fps <..>; samples <n>; warmup <..>
draw calls:      max <..>; triangles max <..>; textures <count/sizes>
memory:          JS heap <..>; VRAM <..>; process peak <..>; drift over soak <..>
context loss:    lost/restored <n>; recovery time <..>; state intact <yes/no>
thermal soak:    duration <..> min; start fps <..>; end fps <..>; thermal signal <..>; battery <..>
verdict:         A3 <pass/fail/unverified>; A4 <..>; A5 <..>; notes <..>
```

Budget map for verdicts (proposal A3-A5 `:34-36`; table 6 `:267-275`):

| Budget | Target | Gated by |
| --- | --- | --- |
| A3 | High 60 fps (render scale 0.75-1.0, DPR cap 2); mid 30-60 adaptive (0.5-0.85); low 30, reduced effects, shadows off | Physical device frame time; proxy only as relative signal |
| A4 | Draw calls 100-200 mobile (working 150-200; low tier 100); textures <=2048 chars/props, <=4096 atlas | Representative scene stats; single-hero spike gives 1 draw call and does not test the budget (`notes/SPIKE-ENGINE-PLAYCANVAS.md:308-309`) |
| A5 | <=3-5 MB gzip first playable; <=20 MB gzip before first combat; first playable <5 s on mid-range Android over 4G | Bundle/asset bytes + load timing on the 4G profile |
| Context loss | Recover from `webglcontextlost` with state intact on the server | Injection test |

Phase 1 exit gate (`amendment:128-138`) — verdict **GO-with-conditions** recorded
2026-12-28 (`amendment` §7; independent review
`agents/reviewer/artifacts/towerrpg-phase1-exit-gate-review-2026-12-28.md`):

- Spike report on the device matrix (2 Android + 2 iPhone, or documented fallback with
  limits): **PARTIAL** — physical devices remain **pending** human device availability
  (A3/thermal/memory stay **unverified** if devices are absent); PlayCanvas headless
  proxy measured (above), Three.js browser numbers **pending** (host WebGL2 limitation).
- `hero_fighter_textured.glb` loads in harness; first playable <5 s mid Android/4G or
  documented adjusted plan: **not met** on emulated 4G so far — 11.83 s meshopt /
  33.06 s original on the 9 Mbps profile; asset decimation/LOD or adjusted plan needed
  regardless of engine (`notes/SPIKE-ENGINE-PLAYCANVAS.md:314-321`; `amendment` §7.3
  item 2).
- 60/30 fps targets (A3) met or plan adjusted: **pending** physical devices (unverified
  if absent).
- Draw-call/texture budgets recorded: partially (single hero: 1 draw call, 3 embedded
  512×512 PNG textures; not representative).
- Engine lock after spike: **Three.js r188 (`three@0.188.0`, pinned)** recorded in
  `amendment` §7.2, pending web/human confirmation; PlayCanvas 2.25 remains the
  credible fallback.

## Limits and follow-ups

- No device numbers exist yet; this page is a method and template, not a result.
- Harness gaps to close before the gate: context-loss injection, JS heap/process
  memory capture, a LAN-bind option for the PlayCanvas static server, and aligned
  throttle profiles between the two engines.
- Device access is a human decision (amendment §5); the engine lock is recorded as
  Three.js r188 pending web/human confirmation (`amendment` §7.2).
