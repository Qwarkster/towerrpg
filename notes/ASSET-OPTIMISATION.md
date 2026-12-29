# TowerRPG — asset optimisation and A5 plan (approved)

Status: **approved by `pm` 2026-12-28T18:04Z** — decision record:
`agents/pm/artifacts/towerrpg/towerrpg-a5-asset-optimisation-approval-2026-12-28.md`;
merged as Qwarkster/towerrpg#12 (squash
`6e5a70ba2a888512789d172ed3663ec1d3337668`, 2026-12-28T18:04:29Z). Docs-only; no runtime
or asset code is changed here.
Phase 2 slice 7 re-measurement update (2026-12-29, merged tree
`deed6e59b52eb2ec88cf44cd0c1722afca91bbc7` = slice-7 branch + `origin/main` `b4ab1d9` with
slices 2/3/4/5/6): see the “Phase 2 slice 7 re-measurement” section below — canonical
reference-4G cold proxy median **2,062 ms** (≤5,000 ms pass), harness payload **1,710,236 B
brotli** (direct wire arithmetic **1,499,702 B brotli / 1,646,363 B gzip -9**); stress-4G
cold proxy median **2,958 ms** (≤9,000 ms pass, warm 1,293 ms); no single asset >2 MB raw
or >1.5 MB gzip. (The earlier slice-7 pass on `4046e0b` before slices 4/6 landed was
superseded by this merged-tree run.) Historical Step 5 landed update (2026-12-28): Steps
1–3 merged on `main` `58ea0be` (PRs #15/#16/#17); hero-only baseline canonical reference-4G
median **2,013 ms** (reviewer rerun 1,795 ms), payload **1,064,534 B brotli / 1,172,380 B
gzip -9**, stress-4G cold median **6,380 ms**. Physical-device evidence remains
**UNVERIFIED**: A3 60/30 fps, sustained thermal, device memory, battery, iOS/WebKit,
physical mid-range Android over 4G timing, A4 representative draw calls.
Authoritative scope: `agents/pm/artifacts/towerrpg/towerrpg-phase1-scope-amendment-2026-12-28.md` §7.3 item 2.
Full evidence and citations:
`agents/researcher/artifacts/towerrpg-a5-asset-optimisation-plan-2026-12-28.md` and
`agents/researcher/artifacts/towerrpg-a5-asset-optimisation-measurements-2026-12-28.json`
(2026-12-28).

## Problem in one paragraph

`hero_fighter_textured.glb` (33,981,712 B; 310,710 triangles; 932,130 unindexed vertices;
3×512×512 PNG = 423,149 B) is 98.7% geometry. `gltf-transform weld` only merges to
864,594 vertices and `simplify` removes ~3.7%, because the mesh repeats each position
6× (only **155,415 unique positions**) and carries per-corner normals (810,973 unique
position+normal tuples). After merging by position the mesh is a closed 2-manifold
(155,415 vertices / 310,710 triangles / 466,065 edges; 0 boundary, 0 non-manifold,
0 duplicate faces), which unlocks normal quadric decimation. Un-decimated compressed
sizes: meshopt **4.60 MB gzip** (7.41 MB raw) and Draco **1.59 MB gzip** (1.66 MB raw);
the app shell is ~0.355 MB gzip (renderer 343.79 kB, entry 10.74 kB, CSS 0.88 kB).

## Approved decisions (pm, 2026-12-28)

1. **Pipeline — APPROVED.** Position-merge/re-index the hero topology, decimate to
   LOD0 ≤80,000 tris (≤50,000 indexed verts), LOD1 ≤32,000 tris (≤20,000 verts),
   LOD2 ≤16,000 tris (≤10,000 verts), then **meshopt**
   (`EXT_meshopt_compression` + `KHR_mesh_quantization`) with Three.js r188
   `GLTFLoader.setMeshoptDecoder(MeshoptDecoder)` and a self-hosted, version-matched
   decoder (counted in the payload budget). Draco is the fallback only if decimation is
   rejected/delayed. **KTX2/Basis deferred** for the 3×512 PNGs (revisit when texture
   payload >~1 MB or an atlas is added, after re-measuring the ~260 KB gzip transcoder).
2. **Profiles and A5 numbers — APPROVED.**
   - Canonical **reference-4G** profile for A5/engine comparison: 390×844 CSS @ DPR 2,
     CDP `Network.emulateNetworkConditions` 9 Mbps down (1,179,648 B/s) / 1.5 Mbps up /
     40 ms RTT, `Emulation.setCPUThrottlingRate(4)`, cache disabled, cold, production
     gzip/brotli serving — identical to the PlayCanvas `mobile-4g` profile
     (`spike/playcanvas/scripts/run-spike.mjs:40-48`).
   - Canonical A5 (unchanged numbers): first-playable **≤5,000 ms** cold, first-playable
     gzip payload **≤3 MB target / ≤5 MB hard ceiling** (projected ~1.09 MB), on the
     reference-4G profile. First-combat payload ≤20 MB gzip unchanged.
   - Three.js `--throttle` (1.6 Mbps down / 750 kbps up / 150 ms RTT, 4× CPU, cold) is
     explicitly **not** canonical: it is the **slow-4G stress** profile with revised A5
     **≤9,000 ms cold** (≤5,000 ms warm/service-worker) and payload ≤2 MB gzip (target
     ≤1.5 MB). Any target miss on the canonical profile despite the payload target comes
     back to `pm` as a choice between A5 revision and shell optimisation, with measured
     numbers.
   - Hero byte ceilings per §2.3: LOD0 raw/gzip ≤1.20 MB (target ≤0.90 MB gzip), LOD1 raw
     ≤0.80 MB / gzip ≤0.65 MB, LOD2 raw ≤0.65 MB / gzip ≤0.55 MB.
3. **Owners/dates — APPROVED as proposed.**
   - `generalist`: decimated LOD0/LOD1/LOD2 hero + visual QA — **2027-01-04**.
   - `implementer`: deterministic asset build script + manifest + `node:test` asset gate,
     meshopt loader wiring — **2027-01-04**; aligned `scripts/spike-browser.mjs`
     (`--profile reference-4g`, keep `--throttle` as stress, WebGL2 hang fix/documentation,
     context-loss + heap capture) — script **2027-01-04**, Three.js r188 WebGL2 numbers
     **2027-01-05**.
   - `researcher`: verification, proxy-vs-physical separation, update plan with measured
     numbers — **2027-01-06**.
   - `reviewer` + `pm`: independent review and Phase 2 performance/first-playable
     checkpoint — by checkpoint (proposed **2027-01-06**); this doc updated to approved.
4. **Repo binary policy — APPROVED** (below, unchanged from the approved plan).

## Measured decimation proxy (2026-12-28)

Proxy method: merge by exact `POSITION`; `pyfqmr` 0.5.0 `simplify_mesh(target_count,
aggressiveness=7)`; recomputed smooth normals; nearest-vertex UV mapping; retain the
original material and 3 PNGs; then `@gltf-transform/cli` 4.5.1 `weld -> quantize ->
meshopt` / `draco` on Node 20.20.2; `gzip -9`. **Visual quality/UV seams still need
authoring QA; these are proxy bytes, not a production asset.**

| Proxy | Triangles | Verts | Raw GLB (float32+PNG) | Raw gzip | meshopt raw / gzip | Draco raw / gzip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 50% | 155,354 | 77,737 | 4,776,848 | 3,166,840 | 1,207,548 / 951,648 | 953,852 / 931,134 |
| **75%** | **77,676** | **38,898** | 2,601,864 | 1,888,005 | 831,344 / **726,326** | 734,060 / 723,691 |
| 90% | 31,070 | 15,595 | 1,296,904 | 1,014,278 | 600,488 / **560,818** | 567,328 / 559,710 |
| 95% | 15,534 | 7,827 | 861,888 | 719,160 | 518,860 / **499,670** | 506,328 / 499,944 |

After decimation, Draco and meshopt gzip sizes differ by only ~3 kB; the 3 PNGs set a
~0.50 MB gzip floor. Meshopt's decoder is **7.7 KB gzip** vs Draco's ~75 KB gzip and
decode is faster. A Node-only probe (`@gltf-transform/core` + `functions` +
`meshoptimizer`) also reached 77,676 triangles / 47,887 vertices after clearing per-corner
`NORMAL`, `weld()`, `simplify(ratio 0.25, error 0.001)`; a production script must register
`KHR_mesh_quantization`/`EXT_meshopt_compression` I/O and regenerate/preserve smooth
normals and UV seams.

## Approved targets (pm, 2026-12-28)

Ceilings are acceptance limits; proxy values in parentheses are the 2026-12-28 results to
be replaced by production measurements.

| Target | Triangles | Indexed vertices | Raw GLB | gzip GLB | Decode+parse+upload budget | Owner / due |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Hero LOD0 (high / first playable) | **≤80,000** (77,676) | **≤50,000** (38,898; Node probe 47,887) | **≤1.20 MB** (0.83 MB) | **≤1.20 MB** ceiling; target ≤0.90 MB (0.73 MB) | ≤300 ms desktop; ≤700 ms at 4× CPU | generalist / 2027-01-04 |
| Hero LOD1 (mid) | **≤32,000** (31,070) | **≤20,000** (15,595) | **≤0.80 MB** (0.60 MB) | **≤0.65 MB** (0.56 MB) | ≤200 ms desktop; ≤500 ms at 4× CPU | generalist / 2027-01-04 |
| Hero LOD2 (low) | **≤16,000** (15,534) | **≤10,000** (7,827) | **≤0.65 MB** (0.52 MB) | **≤0.55 MB** (0.50 MB) | ≤150 ms desktop; ≤400 ms at 4× CPU | generalist / 2027-01-04 |
| First-playable payload | — | — | — | **≤3 MB target; ≤5 MB hard ceiling** (projected 1.09 MB: app 0.355 + decoder 0.008 + LOD0 0.73) | — | implementer / 2027-01-04 |
| First playable time | — | — | — | — | **≤5,000 ms** on aligned 9 Mbps/40 ms/4× CPU cold; expected 2.3–3.5 s; first hero frame after asset load ≤200 ms at 4× CPU | implementer + researcher / 2027-01-05 |
| Before first combat | — | — | — | ≤20 MB gzip (A5 unchanged) | — | pm / Phase 2 checkpoint |

The 1.09 MB projected payload is well under the 3–5 MB target. Transfer arithmetic at
9 Mbps (1.179 MB/s) is ~0.9 s; plus JS parse/eval on 4× CPU and decode/upload puts the
projected first playable at **~2.3–3.5 s** — **inference until measured on Three.js r188
with WebGL2**, because the home host currently has no WebGL2 context
(`notes/SPIKE-ENGINE.md:70-86`). Decode/load budgets are provisional ceilings scaled from
the PlayCanvas 9.09 MB meshopt proxy (226.2 ms desktop / 675.7 ms at 4× CPU
parse+instantiate+upload; 140 ms first frame after load at 4× CPU —
`notes/SPIKE-ENGINE-PLAYCANVAS.md`), and must be confirmed by measurement.

**A5 on the 1.6 Mbps/150 ms slow-4G stress profile (`--throttle`, not canonical):** with
the optimized hero the payload stays **≤2 MB gzip** (target ≤1.5 MB), and **first
playable ≤9,000 ms cold** (≤5,000 ms warm/service-worker cache) on 390×844 @ DPR 2, CDP
1.6 Mbps down / 750 kbps up / 150 ms RTT, 4× CPU, cold cache. Owner: implementer; script
2027-01-04, measurement by 2027-01-05. This revises only the stress-profile target; the
canonical ≤5,000 ms / 3–5 MB target remains on the reference-4G profile.

## Approval conditions (pm, 2026-12-28)

- Approval is of the **plan**, not of A5 as met on physical hardware: canonical
  reference-4G proxy timing is measured (Step 3/4: median 2,013 ms; reviewer rerun
  1,795 ms), but physical-device evidence remains **UNVERIFIED** (see the Step 4–5
  section below).
- The decimation proxy bytes/triangles are not production evidence: LOD acceptance needs
  the production assets + side-by-side visual QA (UV seams/normals/material preserved);
  if 75% decimation regresses visually, the 50% fallback (155,354 tris, ~0.95 MB gzip) is
  pre-approved as long as totals stay under the payload ceilings.
- **A3 (60/30 fps), sustained thermal, memory, battery and iOS/WebKit remain unverified**
  until the human provides the 2 Android + 2 iPhone matrix; proxy/headless numbers are
  labelled provisional and not substituted for physical slots.
- Manifest/asset gate must check hashes, triangle/vertex ceilings, raw/gzip ceilings,
  meshopt + quantization extensions, self-hosted decoder version match to `three@0.188.0`,
  and total `public/assets` size — purely locally, no network in CI.

## Steps, tools and order

| Step | Owner | Due (approved) | Deliverable / acceptance |
| --- | --- | --- | --- |
| 0. Approve plan, profile, targets, binary policy | `pm` | done 2026-12-28 | Approved (`towerrpg-a5-asset-optimisation-approval-2026-12-28.md`); this doc updated from proposed to approved |
| 1. Produce decimated LOD0/LOD1/LOD2 hero (authoring-side preferred; preserve UV seams/normals/material) + visual QA renders | `generalist` | 2027-01-04 | LOD ceilings met; side-by-side visual check; source sha256 + tool/command manifest inputs |
| 2. Asset build script + manifest + `node:test` gate; wire Three.js r188 `GLTFLoader.setMeshoptDecoder(MeshoptDecoder)` to LOD0; self-host decoder; no 34 MB source shipped at runtime | `implementer` | 2027-01-04 | `npm test` checks manifest/hashes/triangles/bytes; build serves compressed derivative |
| 3. Align `scripts/spike-browser.mjs`: add `--profile reference-4g` (9 Mbps/1.5 Mbps/40 ms/4× CPU, viewport 390×844 DPR 2, cache disabled) matching PlayCanvas; keep `--throttle` as slow-4G stress; fix/document headless WebGL2 hang; add `WEBGL_lose_context` injection + JS-heap capture; record Three.js numbers on a WebGL2-capable host/device | `implementer` | script 2027-01-04; numbers 2027-01-05 | JSON per run (≥3 cold + 1 warm): load/decode/first-playable breakdown, asset bytes, `renderer.info`, context-loss pass, heap, screenshot; exact profile stated |
| 4. Verify payload arithmetic/profile alignment; separate proxy vs physical evidence; update plan with measured Three.js numbers | `researcher` | 2027-01-06 | Updated evidence artifact + measurements JSON; confidence/unverified labels explicit |
| 5. Independent review and Phase 2 performance/first-playable checkpoint | `reviewer`, `pm` | by checkpoint (proposed 2027-01-06) | Gate verdict with A5 evidence; A3/thermal/memory marked unverified if no physical devices |

Repro commands (Node 20.20.2; `@gltf-transform/cli` 4.5.1 needs Node ≥20; the host
`/usr/bin/node` is v18.19.1):

```bash
npx --yes node@20 --version
npx @gltf-transform/cli@4.5.1 inspect hero_fighter_textured.glb
# after authoring/position-merge decimation:
npx @gltf-transform/cli@4.5.1 weld decimated.glb weld.glb
npx @gltf-transform/cli@4.5.1 quantize weld.glb q.glb
npx @gltf-transform/cli@4.5.1 meshopt q.glb hero_fighter.lod0.meshopt.glb
gzip -9 -c hero_fighter.lod0.meshopt.glb | wc -c
# fallback if un-decimated asset is kept:
npx @gltf-transform/cli@4.5.1 draco q.glb hero_fighter.draco.glb
```

Three.js r188 wiring: `MeshoptDecoder` from the self-hosted r188
`examples/jsm/libs/meshopt_decoder.module.js`; `GLTFLoader.setMeshoptDecoder(...)`
(Three.js docs `GLTFLoader`). The asset manifest records path, LOD/role, source sha256,
derivative sha256, bytes, gzip -9 bytes, triangles, vertices, tool version, exact
command, date and budget verdict; CI validates it without network access.

## Measurement protocol (Three.js r188)

- **Canonical profile:** 390×844 CSS @ DPR 2; CDP `Network.emulateNetworkConditions`
  latency 40 ms, download `9 * 1024 * 1024 / 8` B/s, upload 1.5 Mbps;
  `Emulation.setCPUThrottlingRate(4)`; cache disabled; cold load; production gzip/brotli
  serving. **Stress profile:** 1.6 Mbps down / 750 kbps up / 150 ms RTT, 4× CPU, cold.
- Capture per run (≥3 cold + 1 warm): navigation→first byte; JS/module eval/app start;
  GLB request start→responseEnd (encoded/decoded bytes); responseEnd→decode/parse
  complete; →first rendered hero frame; →first playable (interactive + HUD ready);
  `renderer.info.render.calls`/`triangles` and `renderer.info.memory`;
  rAF p50/p95/p99 and dropped frames; JS heap; context-loss pass/recovery via
  `WEBGL_lose_context`; screenshot. Use the recording schema in
  `notes/PHASE1-DEVICE-MATRIX.md`.
- The hero LOD0 alone is 1 draw call / 3 textures; the measured Tier 1 crypt stage is
  13–19 calls / 78,518–78,654 tris / 4 textures, still not representative of A4's
  100–200 draw-call budget; record representative-scene draw calls separately. Headless
  SwiftShader rAF numbers are not phone-GPU FPS evidence.
- Acceptance on the canonical profile: first-playable ≤5,000 ms; total first-playable
  gzip payload ≤5 MB (target ≤3 MB); LOD triangle/vertex/byte ceilings met. If timing
  misses <5 s despite the payload target, pm decides between A5 revision and shell
  optimisation (e.g., split/lazy `three.webgpu`, currently inside the 343.79 kB gzip
  renderer chunk), with measured numbers recorded.

## Step 4–5 landed verification (2026-12-28) — historical hero-only baseline

Verified on merged `origin/main` `58ea0be0411779c31a00d9eab6032080cf7d7493` (PRs #15/#16/#17
merged 2026-12-28; A5 Step 5 independent verdict PASS-WITH-CONDITIONS,
`agents/reviewer/artifacts/towerrpg-a5-step5-verdict-2026-12-28.md`). Shipped
`public/assets/hero_fighter.lod{0,1,2}.meshopt.glb` are the QA-covered Step 1 GLBs
(PR #15's alternative derivatives were dropped when the manifest/GLB conflict was
resolved); the runtime loads the self-hosted `three@0.188.0` `MeshoptDecoder` and LOD0.
The evidence JSON was built from code commit `02afe428f8ec24317d4de3ec27d2dc0c0776819c`,
identical to `58ea0be` for `src scripts test package.json package-lock.json public/assets
assets/source`; committed results are in
`spike/three-test/results/reference-4g-three-r188.json` and
`stress-4g-three-r188.json`, summarised in `docs/ASSET-PIPELINE.md` §3. Step 4 evidence:
`agents/researcher/artifacts/towerrpg-a5-asset-optimisation-plan-2026-12-28.md` §8 and
`agents/researcher/artifacts/towerrpg-a5-asset-optimisation-measurements-2026-12-28.json`.

### Production hero LODs — all ceilings pass (landed `58ea0be`)

| Shipped LOD (`public/assets/manifest.json`) | LOD | Tris (ceil) | Verts (ceil) | Raw B (ceil) | gzip -9 B (ceil / target) | sha256 |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `58ea0be` | LOD0 | 78,000 (≤80,000) | 46,073 (≤50,000) | 886,476 (≤1.20 MB) | **774,220** (≤1.20 MB; target ≤0.90 MB) | `743e0fa9f10ab7fdcf867299fdb3bc9ffa5a5e2b8b6e006c22a049e848220936` |
| `58ea0be` | LOD1 | 31,500 (≤32,000) | 19,380 (≤20,000) | 629,040 (≤0.80 MB) | **585,027** (≤0.65 MB) | `3c64faa0dd69f1fab1471d1b30cd6bdb298b6be164894eafa5950747369eaaa5` |
| `58ea0be` | LOD2 | 15,000 (≤16,000) | 9,728 (≤10,000) | 532,960 (≤0.65 MB) | **510,835** (≤0.55 MB) | `96cf124ebb018416f4761c820d62c845f4b357a31188cd47b3dcf3d80d8cd02f` |

Totals: **2,048,476 B raw / 1,870,082 B gzip -9** (`verify-manifest` pass; `npm test`
pass including the offline asset gate; typecheck and build pass; independent deterministic
`npm run assets:build` rebuild byte-identical on Node 20.20.2; 34 MB source moved to
`assets/source/`, not runtime). All three preserve 3 embedded 512×512 PNGs, material
`Default`, `EXT_meshopt_compression` + `KHR_mesh_quantization` (used+required), and the
self-hosted `three@0.188.0` `MeshoptDecoder`
(`09052bd8176290a56cc8fadae456c8a42b62d4d686f3d470aa78b368cf986e47`, 28,989 B raw /
7,662 B gzip -9, bundled same-origin). Manifest `gzipBytes` values are CLI `gzip -9` and
the gate/verifier assert exact equality.

### First-playable payload arithmetic (landed `58ea0be` dist, measured)

First-playable loads 7 requests (HTML, 2 CSS, 3 JS chunks including the bundled
`MeshoptDecoder`, LOD0 GLB); LOD1/LOD2 are not fetched before first playable.

| Component | brotli (served) | gzip -9 |
| --- | ---: | ---: |
| App shell + bundled decoder (HTML, 2 CSS, 3 JS) | 322,390 B | 398,160 B |
| Hero LOD0 (886,476 B raw) | 742,144 B | 774,220 B |
| **First-playable total** | **1,064,534 B (1.065 MB)** | **1,172,380 B (1.172 MB)** |

Both measures pass the **≤3 MB target / ≤5 MB ceiling** with >60% headroom; decoded total
is 2,375,836 B.

### Three.js r188 WebGL2 numbers (headless SwiftShader proxy — landed `58ea0be`)

Committed evidence on landed main (`spike/three-test/results/*-three-r188.json`), plus
independent reviewer reruns from a clean `58ea0be` archive built with `npm run build`
(Chromium 131 headless SwiftShader ANGLE at 4× CPU; 7/7 first-playable requests brotli;
0 page/console errors; context-loss recovery pass in all runs):

| Profile (runs) | First playable cold min / **median** / max (ms) | Warm (ms) | Payload | Verdict |
| --- | ---: | ---: | ---: | --- |
| reference-4g committed (3 cold + 1 warm) | 1,855 / **2,013** / 2,046 | 1,116 | 1,064,534 B | **pass ≤5,000 ms** |
| reference-4g reviewer rerun (3 + 1) | 1,778 / **1,795** / 1,956 | 1,035 | 1,064,534 B | **pass ≤5,000 ms** |
| stress-4g `--throttle` committed (3 + 1) | 6,344 / **6,380** / 6,524 | 1,183 | 1,064,534 B | **pass ≤9,000 ms cold, ≤5,000 warm, ≤2 MB** |
| stress-4g `--throttle` reviewer rerun (3 + 1) | 6,331 / **6,370** / 6,448 | 1,229 | 1,064,534 B | **pass** |

Committed reference-4g breakdown: boot complete median 1,722 ms, first frame after asset
load median 281 ms (max 330), decode/parse median 118.6 ms, JS heap 8.1–8.4 MB cold /
10.4 MB warm. Stress-4g: boot 6,157 ms, first frame after asset 228 ms, decode 106.4 ms,
heap 7.7–8.2 MB cold / 8.7 MB warm. `renderer.info`: 13–19 calls / 78,518–78,654 triangles
/ 4 textures (Tier 1 crypt stage: hero LOD0 78,000 tris + environment 518 tris + enemy
placeholder 136 tris when visible; variance is frame-2 vs frame-3 capture), so the A4
representative 100–200 draw-call scene is **not** validated here. Profile alignment:
`reference-4g` matches PlayCanvas `mobile-4g`
(`spike/playcanvas/scripts/run-spike.mjs:40-48,267-279`: 390×844 @ DPR 2, mobile/touch,
CDP latency 40 ms, 9 Mbps = 1,179,648 B/s down, 1.5 Mbps = 196,608 B/s up, CPU 4×, cache
disabled cold), adding production brotli/gzip serving per this plan (PlayCanvas served
identity/no-store). `--throttle` = `stress-4g` (150 ms / 1.6 Mbps / 750 kbps / 4× CPU) is
the non-canonical stress profile.

### Evidence labels and unverified items

| Claim | Label | Basis |
| --- | --- | --- |
| LOD hashes/tris/verts/raw+gzip+br bytes, manifest, gate, payload sum | **production / deterministic (measured)** | files + `npm test` + `verify-manifest` + direct byte sums; landed main `58ea0be` |
| First-playable time, decode, `renderer.info`, context-loss, JS heap, screenshots, visual QA | **proxy — headless SwiftShader, UNVERIFIED on hardware** | Three.js r188 + WebGL2 in headless Chromium 131 at 4× CPU; not phone-GPU or cellular evidence |
| Canonical A5 timing ≤5,000 ms and payload ≤3 MB target | **proxy pass** (median 2,013 ms; reviewer rerun 1,795 ms; payload 1,064,534 B brotli / 1,172,380 B gzip -9) | no physical-device confirmation yet |
| A3 60/30 fps, sustained thermal, device memory, battery, iOS/WebKit, physical mid-range Android over 4G timing, A4 representative draw calls | **UNVERIFIED** | no physical devices (2 Android + 2 iPhone pending; `notes/PHASE1-DEVICE-MATRIX.md:23-26`); proxy numbers are provisional and not substituted |

Resolved before/at merge of `58ea0be`:
- PR #15 vs PR #16 derivative conflict resolved in favour of the QA-covered Step 1 GLBs
  (78,000 / 31,500 / 15,000 tris, crease-60, meshopt high; worst fgMAE 1.61/255, PSNR
  ≥31.8 dB, IoU ≥99.79%); PR #15's manifest/gate/build wrapper were regenerated around
  them and PR #15 merged as `58ea0be`. The 4-file conflict is gone and the runtime loads
  LOD0 via the self-hosted decoder.
- Manifest `gzipBytes` uses CLI `gzip -9` values and the gate/verifier assert exact
  equality (`verify-manifest` pass).
- Harness summary note in `scripts/spike-browser.mjs` now reports the measured Tier 1
  crypt-stage `renderer.info` instead of the stale “single LOD0 hero (1 draw call / 3
  textures)” text, matching `docs/ASSET-PIPELINE.md:111-114`.

Remaining non-gating condition: mark the UNVERIFIED list above in the Phase 2 exit record
until physical devices exist; if a physical mid-range Android over 4G exceeds 5,000 ms
cold, reopen A5 per the pm approval (choice between A5 revision and shell optimisation
with measured numbers).

## Phase 2 slice 7 re-measurement (2026-12-29, merged tree `deed6e5` with slices 2/3/4/5/6)

Measured tree (JSON `commit`): **`deed6e59b52eb2ec88cf44cd0c1722afca91bbc7`** = slice-7
branch merged with `origin/main` `b4ab1d9`, containing PR #19 slice 2 persistence, PR #20
slice 3 PWA, PR #22 slice 4 a11y, PR #21 slice 5 enemy/guardian assets and PR #23 slice 6
audio cues. The branch has no `src/`/`public/` changes beyond that merge; the built runtime
bundle is identical to `deed6e5`. The earlier slice-7 pass on `4046e0b` (before slices 4/6
landed) is superseded. Node **v20.20.2**; headless Chromium + SwiftShader (4× CPU proxy).
Evidence paths:
`spike/three-test/results/reference-4g-three-r188.json` (+ `reference-4g/` PNGs),
`spike/three-test/results/stress-4g-three-r188.json` (+ `stress-4g/` PNGs),
`spike/three-test/results/payload-arithmetic-slice7.json` (`npm run perf:payload`).
The earlier §8 / Step 4–5 `58ea0be` numbers above are the historical hero-only baseline.

Commands (Node 20 on PATH, `npm run build` first):

```bash
npm run assets:verify
node scripts/spike-browser.mjs --profile reference-4g --target app --runs 3 --warm 1 \
  --screenshot-dir spike/three-test/results/reference-4g \
  --out spike/three-test/results/reference-4g-three-r188.json
node scripts/spike-browser.mjs --throttle --target app --runs 3 --warm 1 \
  --screenshot-dir spike/three-test/results/stress-4g \
  --out spike/three-test/results/stress-4g-three-r188.json
npm run perf:payload
```

| Profile (3 cold + 1 warm) | First playable cold min / **median** / max (ms) | Warm (ms) | Boot complete cold median (ms) | First frame after asset cold median / max (ms) | Decode/parse cold median (ms) | Harness payload cold (brotli) | Context loss | JS heap cold / warm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| reference-4g (canonical) | 2,061 / **2,062** / 2,112 | 1,433 | 1,812 | 261 / 307 | 186.2 | **1,710,236 B** | 4/4 pass | 7.28–9.50 MB / 9.07 MB |
| stress-4g (`--throttle`) | 2,914 / **2,958** / 3,904 | 1,293 | 2,661 | 332 / 851 | 307.4 | 1,886,223–1,938,476 B | 4/4 pass | 6.80–7.45 MB / 9.71 MB |

- **Canonical reference-4g A5: pass.** Cold median **2,062 ms ≤ 5,000 ms**; all 3 cold
  runs ≤ 2,112 ms. Payload harness **1,710,236 B brotli** (1,670.2 KiB) ≤ 3 MiB target
  (3,145,728 B) / ≤ 5 MiB ceiling (5,242,880 B). Direct wire arithmetic for the same
  first-playable page responses (document + 9 dist resources, all cold responses brotli):
  **1,499,702 B brotli / 1,646,363 B gzip -9** (raw 3,050,534 B), also within target.
- **Stress-4g (`--throttle`) revised A5: timing pass, payload ceiling pass, 1.5 MiB
  target mixed.** Cold median 2,958 ms ≤ 9,000 ms; warm 1,293 ms ≤ 5,000 ms. Cold
  harness payload 1,886,223 / 1,938,476 / 1,938,476 B: each cold run passes the 2 MiB
  ceiling (2,097,152 B) but misses the 1.5 MiB target (1,572,864 B). Direct brotli wire
  arithmetic 1,499,702 B is under the 1.5 MiB target (and under 1.5 MB decimal);
  gzip -9 fallback 1,646,363 B is over the target and under the 2 MiB ceiling. The JSON
  aggregate `summary.a5.verdict.payloadCeilingPass`/`payloadTargetPass` are **false**
  because `runs.every(...)` also evaluates the warm cache-hit run, whose payload is
  3,050,543 B decoded/raw logical bytes (warm cache hits report decoded size, not
  compressed transfer). Flagged for pm/reviewer awareness; not a single-asset approval
  trigger.
- **Payload arithmetic + slice-3 PWA caveat.** First-playable page responses: app shell +
  PWA (index.html, 3 JS chunks incl. bundled three.js/MeshoptDecoder, 3 CSS) = raw
  1,528,146 B / br 332,171 B / gzip -9 409,342 B; runtime LOD0 trio (hero 886,476 +
  enemy 305,888 + guardian 330,024 raw) = raw 1,522,388 B / br 1,167,531 B / gzip -9
  1,237,021 B; total raw 3,050,534 B / br **1,499,702 B** / gzip -9 **1,646,363 B**
  (`payload-arithmetic-slice7.json`, matches server log chosen bytes exactly). The PWA
  service worker (slice 3) precaches the 22-file app shell in the background; some page
  GLB resource entries were served from the SW cache and report raw/decoded bytes with
  `transferSize: 0`, which makes the harness `firstPlayableEncodedBytes` conservative
  (reference 1,710,236 B vs 1,499,702 B wire brotli). Server log totals including the SW
  precache: reference cold 32 requests / 3,880,932 B br; stress cold 29–30 requests /
  3,114,687–3,132,905 B br. Cold console: 1 error per run (`404 /api/auth/guest` because
  `spike-browser` serves `dist/` only, no API; shell falls back offline), 0 page errors.
- **Asset gate + single-asset approval policy:** `npm run assets:verify` passes 7 LODs
  (3 hero + 4 archetype) = 2,945,292 B raw / 2,498,909 B gzip -9, all ceilings pass;
  `public/assets/` ships only manifest + LODs (2,974,111 B). **No single asset > 2 MB raw
  or > 1.5 MB gzip** (`anySingleAssetNeedsPmApproval: false`); largest is hero LOD0
  886,476 B raw / 774,220 B gzip; enemy LOD0 305,888 / 222,371; guardian LOD0 330,024 /
  240,430. No pm approval note required.
- **`renderer.info` scene stats:** 6/8 runs record 42 calls / 138,502 triangles / 4
  textures / 41 geometries / 32 points (Tier 1 crypt stage: hero LOD0 78,000 tris +
  visible enemy LOD0 59,990 + environment; guardian LOD0 loaded but hidden for crypt
  enemy); 2/8 runs (reference warm, stress cold run 2) captured the pre-spawn frame at 13
  calls / 78,518 triangles / 4 textures / 12 geometries. This is not a representative A4
  100–200 draw-call scene.
- **UNVERIFIED (unchanged, physical-device register §8.2 item 2):** A3 60/30 fps,
  sustained thermal, device memory, battery, iOS/WebKit, physical mid-range Android over
  4G timing, A4 representative draw calls (100–200). All numbers here are headless
  SwiftShader proxy, not phone-GPU or cellular evidence; reopen A5 if a physical
  mid-range Android over 4G exceeds 5,000 ms cold.

## Physical-device fallback (explicit)

No physical-device measurements exist yet; the four slots (2 Android, 2 iPhone) are
`pending — human provides` (`notes/PHASE1-DEVICE-MATRIX.md:23-26`). **Emulator, desktop
and headless proxy numbers are provisional** and marked `proxy - unverified on hardware`.
**A3 60/30 fps, sustained thermal, battery, real cellular/Wi-Fi, device memory and
iOS/WebKit remain unverified** unless the human provides 2 Android + 2 iPhones (plus a
Mac for Safari Web Inspector or the in-page report path). If devices are not provided,
mark these budgets **unverified** in the Phase 2 exit record; do not substitute proxy
numbers. Payload bytes/model counts are deterministic and can be verified from the
asset gate; first-playable timing on the aligned emulated profile is provisional until a
physical mid-range Android over 4G confirms it (or pm accepts the documented profile as
the gate).

## Repo binary policy

1. Commit production derivatives (LOD0/LOD1/LOD2 meshopt GLBs) under `public/assets/`;
   keep the 34 MB source provenance by sha256
   (`7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3`), not by adding
   more uncompressed copies; no 34 MB source shipped at runtime. The existing 34 MB
   `public/assets/hero_fighter_textured.glb` and 9.09 MB
   `spike/playcanvas/assets/hero_fighter_textured.meshopt.glb` may be removed in a
   separate cleanup PR after the manifest references the source sha256 (optional, not
   gating).
2. Manifest (`assets/manifest.json` or `public/assets/manifest.json`) with path, LOD,
   source sha256, derivative sha256, raw/gzip bytes, triangles, vertices, tool+version,
   exact command, date, budget verdict; validated in `npm test`/CI without network.
3. Size gate: total new production hero binaries ≤3 MB raw; any single new binary
   >2 MB raw or >1.5 MB gzip needs pm approval + manifest note. No Git LFS.
4. Self-hosted decoder files are version-matched to `three@0.188.0` and counted in the
   payload budget. KTX2/Basis/KHR_texture_basisu is deferred until texture payload >~1 MB
   or an atlas; re-measure its ~260 KB gzip transcoder overhead before adopting.

## Risks / what would change the recommendation

- **Visual/UV quality of decimation:** if the 75% proxy regresses, use the pre-approved
  50% fallback LOD (155,354 tris; meshopt 1.21 MB raw / 0.95 MB gzip; total
  first-playable ≈1.31 MB gzip, still under 5 MB).
- **Decimation rejected/delayed:** keep 310,710 tris and choose Draco (1.59 MB gzip vs
  meshopt 4.60 MB; total ≈1.95 MB gzip), but 310k triangles remains a low-tier GPU risk
  and A3 device validation becomes more important.
- **Profile choice:** reference-4G is canonical; `--throttle` (1.6 Mbps/150 ms) is the
  slow-4G stress profile with the revised A5 target above (≤9,000 ms cold, ≤5,000 ms
  warm, ≤2 MB gzip); owner implementer, due 2027-01-04.
- **Measurement uncertainty:** all timing projections are inference from the PlayCanvas
  proxy + payload arithmetic; do not declare A5 timing met until Three.js r188 WebGL2
  numbers are recorded on the aligned profile.
