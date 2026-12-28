# TowerRPG — A5 Step 1: decimated meshopt hero LODs + visual QA

Status: **delivered 2026-12-28** (step 1 of the pm-approved A5 asset optimisation plan,
`notes/ASSET-OPTIMISATION.md`; approval record
`agents/pm/artifacts/towerrpg/towerrpg-a5-asset-optimisation-approval-2026-12-28.md`).
Owner: `generalist`; due 2027-01-04. Follow-ups landed on `main` `58ea0be`: Step 2
(implementer: build script/gate + Three.js r188 loader wiring) and Step 3
(implementer/researcher: aligned reference-4G first-playable proxy measurement; physical
devices remain UNVERIFIED).

## Deliverables

| File | Role | LOD | Triangles | Indexed verts | Raw bytes | `gzip -9` bytes |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `public/assets/hero_fighter.lod0.meshopt.glb` | hero | LOD0 (high / first playable) | 78,000 | 46,073 | 886,476 | 774,220 |
| `public/assets/hero_fighter.lod1.meshopt.glb` | hero | LOD1 (mid) | 31,500 | 19,380 | 629,040 | 585,027 |
| `public/assets/hero_fighter.lod2.meshopt.glb` | hero | LOD2 (low) | 15,000 | 9,728 | 532,960 | 510,835 |

- Manifest: `public/assets/manifest.json` (`towerrpg.asset-manifest/v1`) — path, role/LOD,
  source sha256, derivative sha256, raw/gzip bytes, triangles, vertices, extensions,
  tool + version, exact command, date, budget verdict, totals and QA pointers.
- Authoring script: `scripts/assets/build-hero-lods.mjs` (deterministic; rerun reproduced
  identical sha256s); manifest verifier: `scripts/assets/verify-manifest.mjs`.
- Side-by-side visual QA vs original: `docs/assets-qa/hero_fighter-lod-side-by-side.png`
  and amplified diff heatmap `docs/assets-qa/hero_fighter-lod-diff-heatmap.png`.
- Full-resolution QA renders (original + LOD0/1/2 × 5 views), `qa-render.json` and
  per-view metrics: `agents/generalist/artifacts/towerrpg-a5-step1/qa/`; per-asset build
  reports: `agents/generalist/artifacts/towerrpg-a5-step1/reports/`.

Source: `assets/source/hero_fighter_textured.glb` (moved out of `public/` by Step 2; not
shipped at runtime), sha256
`7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3` (33,981,712 B;
310,710 triangles; 932,130 unindexed vertices; 3×512×512 PNG = 423,149 B).

## Budget verdicts (pm-approved ceilings)

| LOD | Triangles ≤ | Indexed verts ≤ | Raw ≤ | gzip ≤ | Target | Verdict |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| LOD0 | 80,000 → **78,000** | 50,000 → **46,073** | 1.20 MB → **0.886 MB** | 1.20 MB → **0.774 MB** | ≤0.90 MB gzip → **met** | **PASS** |
| LOD1 | 32,000 → **31,500** | 20,000 → **19,380** | 0.80 MB → **0.629 MB** | 0.65 MB → **0.585 MB** | — | **PASS** |
| LOD2 | 16,000 → **15,000** | 10,000 → **9,728** | 0.65 MB → **0.533 MB** | 0.55 MB → **0.511 MB** | — | **PASS** |

Totals: **2,048,476 B raw** (≤3 MB new-production-hero binary gate; gzip 1,870,082 B);
no single asset exceeds the pm-approval thresholds (>2 MB raw or >1.5 MB gzip); no Git LFS.
Sizes are decimal MB as in `notes/ASSET-OPTIMISATION.md`; `gzipBytes` measured with
`gzip -9 -c <file> | wc -c`. The pre-approved 50% fallback was not needed.

## Production method

1. **Merge by position, re-index topology.** The source is an unindexed triangle soup with
   flat per-corner `NORMAL`s. Merging by exact `POSITION` yields 155,415 unique positions
   (310,710 triangles, 30 closed components, 0 boundary/non-manifold/duplicate edges);
   167,516 unique `(position, UV)` vertices exist (11,643 positions carry >1 UV across
   UV seams).
2. **Preserve UV seams.** Vertices are split per `(position, UV)` so UV seams are real
   topology boundaries, then decimated with `meshoptimizer` 1.3.0
   `simplifyWithAttributes` with UV attribute weights `[0.05, 0.05]`, `target_error 1.0`
   and the `Permissive` flag. This collapses along seams in lockstep: geometric crack
   check on all three decimated meshes reports **0 unmatched seam edges**
   (open boundary edges all pair geometrically), and UV values come unchanged from the
   surviving original vertices.
3. **Normals.** Recompute area-weighted normals with a **60° crease angle** (averaging
   incident faces within 60° of each face; grouping across coincident UV-seam positions
   so both sides get matching normals). This keeps hard CAD edges crisp (original was
   flat-shaded) while meeting the indexed-vertex ceilings; smooth-style proxy normals
   would have used fewer verts but lost edge definition. Simplifier max geometric error:
   LOD0 0.0212, LOD1 0.0404, LOD2 0.0744 units on a 209-unit-tall hero.
4. **Material and textures.** Original material `Default` and all three 512×512 embedded
   PNGs are kept byte-identical (sha256 of embedded baseColor / occlusionRoughnessMetallic
   / normal images match the source exactly). `prune({ keepSolidTextures: true })` is
   required because the near-constant normal map would otherwise be pruned as a
   "solid" texture.
5. **meshopt compression.** `@gltf-transform/functions` 4.5.1 `meshopt({ level: 'high' })`
   (reorder + quantize + `EXT_meshopt_compression` FILTER method), with
   `KHR_mesh_quantization`. Both extensions are `extensionsUsed` and `extensionsRequired`.
   Quantization re-expresses node translation/scale; the loaded world-space bounding box
   matches the source within 0.10 units on every axis.
6. **Determinism.** Byte-identical outputs reproduced from the repo source via
   `scripts/assets/build-hero-lods.mjs`; manifest records tool versions (Node v20.20.2;
   `@gltf-transform/core|extensions|functions` 4.5.1; `meshoptimizer` 1.3.0) and exact
   commands.

## Visual QA (Three.js r188 + MeshoptDecoder, WebGL2)

Original and all three derivatives were loaded with **Three.js r188**
`GLTFLoader.setMeshoptDecoder(MeshoptDecoder)` (`meshopt_decoder.module.js`, three
0.188.0) in headless Chromium 131 (WebGL2 via SwiftShader; host has no GPU/display) and
rendered with identical camera, lights and material at 640×800 across five views
(`front`, `threequarter`, `side`, `back`, `torso` close-up). All four assets loaded with
0 page/console errors; each LOD reports 1 mesh / 1 material / 3 textures (512×512 maps), and world bbox
matching the source.

Pixel comparison of each LOD against the original (same view):

| View | LOD0 fgMAE / PSNR / IoU | LOD1 fgMAE / PSNR / IoU | LOD2 fgMAE / PSNR / IoU |
| --- | --- | --- | --- |
| front | 0.85 / 41.6 dB / 99.90% | 1.05 / 39.9 dB / 99.86% | 1.48 / 36.8 dB / 99.79% |
| threequarter | 0.78 / 41.8 dB / 99.95% | 0.97 / 39.8 dB / 99.91% | 1.38 / 36.7 dB / 99.83% |
| side | 0.84 / 45.9 dB / 99.93% | 1.03 / 43.6 dB / 99.90% | 1.43 / 40.4 dB / 99.81% |
| back | 0.62 / 43.4 dB / 99.92% | 0.84 / 40.7 dB / 99.87% | 1.26 / 37.0 dB / 99.83% |
| torso | 0.94 / 36.0 dB / 99.92% | 1.17 / 34.1 dB / 99.88% | 1.61 / 31.8 dB / 99.82% |

(`fgMAE` = mean absolute RGB difference on foreground pixels, /255; `IoU` = silhouette
intersection-over-union; 95th-percentile foreground diff ≤4/255 in every view.)
Visual QA passes; side-by-side sheet and ×8 diff heatmap are linked above. This is a
headless SwiftShader visual proxy, not physical-device/performance evidence.

## Reproduction

```bash
# Tooling (Node 20.20.2 required; host /usr/bin/node is 18.19.1)
# With Node 20 on PATH, the Step 2 wrapper rebuilds all three LODs from assets/source
# and verifies the manifest byte-for-byte:
npm run assets:build
# Equivalent direct invocations:
node scripts/assets/build-hero-lods.mjs assets/source/hero_fighter_textured.glb \
  public/assets/hero_fighter.lod0.meshopt.glb 78000 --normal=crease --angle=60 --uvweight=0.05 --level=high
node scripts/assets/build-hero-lods.mjs assets/source/hero_fighter_textured.glb \
  public/assets/hero_fighter.lod1.meshopt.glb 31500 --normal=crease --angle=60 --uvweight=0.05 --level=high
node scripts/assets/build-hero-lods.mjs assets/source/hero_fighter_textured.glb \
  public/assets/hero_fighter.lod2.meshopt.glb 15000 --normal=crease --angle=60 --uvweight=0.05 --level=high
gzip -9 -c public/assets/hero_fighter.lod0.meshopt.glb | wc -c   # 774220
node scripts/assets/verify-manifest.mjs   # A5 manifest verified: 3 LODs, 2048476 B raw total, all ceilings pass
```

The QA render harness (Three.js r188 headless WebGL2 + Playwright) and full-resolution
outputs live at `agents/generalist/work/towerrpg-a5/tools/qa-render.mjs` and
`agents/generalist/artifacts/towerrpg-a5-step1/qa/`.

## Notes and caveats

- `notes/ASSET-OPTIMISATION.md` is left untouched as the approved plan. Step 2 moved the
  34 MB authoring source to `assets/source/hero_fighter_textured.glb` (manifest
  `source.path` updated; not shipped from `public/`) and wired runtime to the LOD0
  derivative. The 9.09 MB PlayCanvas spike copy remains untouched (optional cleanup).
- `gltf-transform` 4.5.1 CLI/wasm requires Node ≥20; the host `/usr/bin/node` v18.19.1
  fails on `import ... with { type: 'json' }` in sharp. Use Node 20.20.2 for authoring.
- `prune()` defaults to `keepSolidTextures: false` and silently drops the near-constant
  normal map; the script passes `keepSolidTextures: true`.
- The three meshopt GLBs reference no external URIs (all textures embedded); the decoder
  remains the self-hosted Three.js r188 `meshopt_decoder.module.js` (Step 2).
- A5 first-playable timing and payload measurement are recorded in
  `docs/ASSET-PIPELINE.md` §3 and `spike/three-test/results/*-three-r188.json` (headless
  SwiftShader proxy: reference-4G cold median 2,013 ms, payload 1,064,534 B brotli /
  1,172,380 B gzip -9); physical-device evidence remains UNVERIFIED.
