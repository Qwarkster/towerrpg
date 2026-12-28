import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifestPath = join(root, "public/assets/manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

const SOURCE_PATH = "assets/source/hero_fighter_textured.glb";
const SOURCE_SHA256 = "7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3";
const SOURCE_BYTES = 33_981_712;
const THREE_VERSION = "0.188.0";
const DECODER_SHA256 = "09052bd8176290a56cc8fadae456c8a42b62d4d686f3d470aa78b368cf986e47";
const DECODER_BYTES = 28_989;
const APPROVED_CEILINGS = {
  0: { triangles: 80_000, vertices: 50_000, rawBytes: 1_200_000, gzipBytes: 1_200_000 },
  1: { triangles: 32_000, vertices: 20_000, rawBytes: 800_000, gzipBytes: 650_000 },
  2: { triangles: 16_000, vertices: 10_000, rawBytes: 650_000, gzipBytes: 550_000 },
};
const TARGET_GZIP_BYTES = { 0: 900_000 };
const ARCHETYPE_SOURCES = {
  enemy_bonewalker: {
    path: "assets/source/enemy_bonewalker.glb",
    canonicalPackagePath: "agents/generalist/artifacts/towerrpg-visuals-3d/models/enemy_bonewalker.glb",
    sha256: "32cc36e3f52ead82c42b36df9bff716ee250144d4d0270027bc102290c539fa0",
    bytes: 8_013_416,
    triangles: 330_116,
    vertices: 168_063,
    meshes: 29,
    materials: 5,
    textures: 0,
    role: "enemy",
    archetype: "crypt",
  },
  boss_spire_warden: {
    path: "assets/source/boss_spire_warden.glb",
    canonicalPackagePath: "agents/generalist/artifacts/towerrpg-visuals-3d/models/boss_spire_warden.glb",
    sha256: "eb37079f3cb49db673e3a156a7463ad94e803153714a114f9de81c4f376d5b72",
    bytes: 9_492_640,
    triangles: 391_204,
    vertices: 199_073,
    meshes: 31,
    materials: 8,
    textures: 0,
    role: "guardian",
    archetype: "guardian",
  },
};
const ARCHETYPE_CEILINGS = {
  0: { triangles: 80_000, vertices: 50_000, rawBytes: 600_000, gzipBytes: 450_000 },
  1: { triangles: 32_000, vertices: 20_000, rawBytes: 350_000, gzipBytes: 250_000 },
};
const ARCHETYPE_TARGETS = {
  enemy_bonewalker: { 0: 60_000, 1: 16_000 },
  boss_spire_warden: { 0: 64_000, 1: 20_000 },
};
const ARCHETYPE_MAX_RAW_BYTES = 1_000_000;
const RUNTIME_TOTAL_MAX_RAW_BYTES = 3_000_000;
const TOTAL_HERO_MAX_RAW_BYTES = 3_000_000;
const SINGLE_MAX_RAW_BYTES = 2_000_000;
const SINGLE_MAX_GZIP_BYTES = 1_500_000;
const PUBLIC_ASSETS_MAX_RAW_BYTES = 3_500_000;
const PAYLOAD_TARGET_GZIP_BYTES = 3_000_000;
const PAYLOAD_CEILING_GZIP_BYTES = 5_000_000;

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const gzipFileBytes = (filePath) => execFileSync("gzip", ["-9", "-c", filePath], { maxBuffer: 4 * 1024 * 1024 }).length;
const lodNumber = (asset) => Number(String(asset.lod).replace(/^LOD/, ""));
const canon = (value) => {
  if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canon(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};

function parseGlb(buffer) {
  assert.equal(buffer.readUInt32LE(0), 0x46546c67, "GLB magic");
  assert.equal(buffer.readUInt32LE(4), 2, "GLB version 2");
  let offset = 12;
  let gltf = null;
  let bin = null;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) gltf = JSON.parse(data.toString("utf8"));
    else if (type === 0x004e4942) bin = data;
    offset += 8 + length;
  }
  assert.ok(gltf, "GLB has a JSON chunk");
  assert.ok(bin, "GLB has a BIN chunk");
  return { gltf, bin };
}

function glbStats(gltf) {
  const accessors = gltf.accessors ?? [];
  let triangles = 0;
  let vertices = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      if (primitive.mode !== undefined && primitive.mode !== 4) continue;
      const position = accessors[primitive.attributes?.POSITION];
      if (position) vertices += position.count ?? 0;
      if (primitive.indices !== undefined) triangles += Math.floor((accessors[primitive.indices]?.count ?? 0) / 3);
      else if (position) triangles += Math.floor((position.count ?? 0) / 3);
    }
  }
  return {
    triangles,
    vertices,
    extensionsUsed: gltf.extensionsUsed ?? [],
    extensionsRequired: gltf.extensionsRequired ?? [],
    images: gltf.images ?? [],
    textures: gltf.textures ?? [],
    materials: gltf.materials ?? [],
    bufferViews: gltf.bufferViews ?? [],
  };
}

function embeddedPngHashes(gltf, bin) {
  return gltf.images
    .map((image) => {
      assert.equal(image.mimeType, "image/png", "embedded image is PNG");
      assert.ok(Number.isInteger(image.bufferView), "image is embedded via bufferView");
      const view = gltf.bufferViews[image.bufferView];
      const start = view.byteOffset ?? 0;
      return sha256(bin.subarray(start, start + view.byteLength));
    })
    .sort();
}

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out.sort();
}

const heroAssets = manifest.assets.filter((asset) => asset.role === "hero");
const archetypeAssets = manifest.assets.filter((asset) => asset.role !== "hero");

test("landed asset manifest declares the A5 ceilings, LODs and source provenance", () => {
  assert.equal(manifest.schema, "towerrpg.asset-manifest/v1");
  assert.equal(manifest.source.path, SOURCE_PATH);
  assert.equal(manifest.source.runtimeShipped, false);
  assert.equal(manifest.source.sha256, SOURCE_SHA256);
  assert.equal(manifest.source.bytes, SOURCE_BYTES);
  assert.equal(manifest.source.textures, 3);
  assert.equal(manifest.source.texturePngSha256.length, 3);
  for (const hash of manifest.source.texturePngSha256) assert.match(hash, /^[0-9a-f]{64}$/);

  assert.ok(!manifest.source.path.startsWith("public/"), "authoring source lives outside public/");
  const sourcePath = join(root, manifest.source.path);
  assert.ok(existsSync(sourcePath), "authoring source exists");
  const source = readFileSync(sourcePath);
  assert.equal(source.length, SOURCE_BYTES);
  assert.equal(sha256(source), SOURCE_SHA256);
  assert.ok(!existsSync(join(root, "public/assets/hero_fighter_textured.glb")), "34 MB source is not under public/");

  assert.equal(manifest.pipeline.script, "scripts/assets/build-hero-lods.mjs");
  assert.ok(existsSync(join(root, manifest.pipeline.script)), "Step 1 build script is present");
  assert.ok(existsSync(join(root, "scripts/assets/verify-manifest.mjs")), "manifest verifier is present");
  assert.match(manifest.pipeline.commandTemplate, /assets\/source\/hero_fighter_textured\.glb/);
  assert.equal(manifest.pipeline.toolVersions["@gltf-transform/core"], "4.5.1");
  assert.equal(manifest.pipeline.toolVersions.meshoptimizer, "1.3.0");

  assert.equal(manifest.archetypePipeline.script, "scripts/assets/build-model-lods.mjs");
  assert.ok(existsSync(join(root, manifest.archetypePipeline.script)), "archetype multi-mesh LOD builder is present");
  assert.equal(manifest.archetypePipeline.toolVersions["@gltf-transform/core"], "4.5.1");
  assert.equal(manifest.archetypePipeline.toolVersions.meshoptimizer, "1.3.0");
  assert.match(manifest.archetypePipeline.commandTemplate, /assets\/source\/<model>\.glb/);

  for (const [model, expected] of Object.entries(ARCHETYPE_SOURCES)) {
    const descriptor = manifest.archetypeSources[model];
    assert.ok(descriptor, `${model} source descriptor present`);
    assert.equal(descriptor.path, expected.path);
    assert.equal(descriptor.runtimeShipped, false);
    assert.equal(descriptor.canonicalPackagePath, expected.canonicalPackagePath);
    assert.equal(descriptor.sha256, expected.sha256);
    assert.equal(descriptor.bytes, expected.bytes);
    assert.equal(descriptor.triangles, expected.triangles);
    assert.equal(descriptor.vertices, expected.vertices);
    assert.equal(descriptor.meshes, expected.meshes);
    assert.equal(descriptor.materials, expected.materials);
    assert.equal(descriptor.textures, expected.textures);
    const sourceFile = join(root, descriptor.path);
    assert.ok(existsSync(sourceFile), `${model} source exists under assets/source`);
    const buf = readFileSync(sourceFile);
    assert.equal(buf.length, expected.bytes);
    assert.equal(sha256(buf), expected.sha256);
    const parsed = parseGlb(buf);
    const stats = glbStats(parsed.gltf);
    assert.equal(stats.triangles, expected.triangles);
    assert.equal(stats.vertices, expected.vertices);
    assert.equal(parsed.gltf.meshes.length, expected.meshes);
    assert.equal(stats.materials.length, expected.materials);
    assert.equal(stats.images.length, expected.textures);
  }

  assert.equal(manifest.assets.length, 7);
  assert.equal(heroAssets.length, 3);
  assert.equal(archetypeAssets.length, 4);
  for (const lod of [0, 1, 2]) {
    const asset = heroAssets.find((candidate) => candidate.lod === `LOD${lod}`);
    assert.ok(asset, `hero LOD${lod} present`);
    assert.equal(asset.id, `hero_fighter.lod${lod}`);
    assert.equal(asset.role, "hero");
    assert.equal(asset.sourceSha256, SOURCE_SHA256);
    assert.equal(asset.path, `public/assets/hero_fighter.lod${lod}.meshopt.glb`);
    assert.equal(asset.url, `./assets/hero_fighter.lod${lod}.meshopt.glb`);
    assert.equal(asset.textures, 3);
    assert.equal(asset.material, "Default");
    assert.equal(asset.normalMode, "crease-60");
    assert.ok(asset.extensionsUsed.includes("EXT_meshopt_compression"));
    assert.ok(asset.extensionsUsed.includes("KHR_mesh_quantization"));
    assert.ok(asset.extensionsRequired.includes("EXT_meshopt_compression"));
    assert.ok(asset.extensionsRequired.includes("KHR_mesh_quantization"));
    assert.match(asset.command, /scripts\/assets\/build-hero-lods\.mjs/);
    assert.match(asset.command, /assets\/source\/hero_fighter_textured\.glb/);
    assert.match(asset.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(asset.budget.verdict, "pass");
    assert.deepEqual(asset.budget.ceilings, APPROVED_CEILINGS[lod]);
    assert.equal(asset.budget.measured.triangles, asset.triangles);
    assert.equal(asset.budget.measured.vertices, asset.vertices);
    assert.equal(asset.budget.measured.rawBytes, asset.bytes);
    assert.equal(asset.budget.measured.gzipBytes, asset.gzipBytes);
    assert.ok(Object.values(asset.budget.checks).every((passed) => passed === true), `hero LOD${lod} budget checks all true`);
    if (TARGET_GZIP_BYTES[lod] !== undefined) {
      assert.equal(asset.budget.targets.gzipBytes, TARGET_GZIP_BYTES[lod]);
      assert.ok(asset.gzipBytes <= TARGET_GZIP_BYTES[lod], `hero LOD${lod} meets gzip target`);
    }
  }

  const metricsJson = JSON.parse(readFileSync(join(root, manifest.archetypeQa.metricsJson), "utf8"));
  for (const model of Object.keys(ARCHETYPE_SOURCES)) {
    const expected = ARCHETYPE_SOURCES[model];
    for (const lod of [0, 1]) {
      const asset = archetypeAssets.find((candidate) => candidate.model === model && candidate.lod === `LOD${lod}`);
      assert.ok(asset, `${model} LOD${lod} present`);
      assert.equal(asset.id, `${model}.lod${lod}`);
      assert.equal(asset.role, expected.role);
      assert.equal(asset.archetype, expected.archetype);
      assert.equal(asset.sourceSha256, expected.sha256);
      assert.equal(asset.path, `public/assets/${model}.lod${lod}.meshopt.glb`);
      assert.equal(asset.url, `./assets/${model}.lod${lod}.meshopt.glb`);
      assert.equal(asset.textures, 0);
      assert.equal(asset.meshes, expected.meshes);
      assert.equal(asset.materials, expected.materials);
      assert.equal(asset.normalMode, "crease-60");
      assert.ok(asset.extensionsUsed.includes("EXT_meshopt_compression"));
      assert.ok(asset.extensionsUsed.includes("KHR_mesh_quantization"));
      assert.ok(asset.extensionsRequired.includes("EXT_meshopt_compression"));
      assert.ok(asset.extensionsRequired.includes("KHR_mesh_quantization"));
      assert.match(asset.command, /scripts\/assets\/build-model-lods\.mjs/);
      assert.ok(asset.command.includes(expected.path));
      assert.ok(asset.command.includes(` ${ARCHETYPE_TARGETS[model][lod]} `));
      assert.match(asset.date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(asset.budget.verdict, "pass");
      assert.deepEqual(asset.budget.ceilings, ARCHETYPE_CEILINGS[lod]);
      assert.equal(asset.budget.measured.triangles, asset.triangles);
      assert.equal(asset.budget.measured.vertices, asset.vertices);
      assert.equal(asset.budget.measured.rawBytes, asset.bytes);
      assert.equal(asset.budget.measured.gzipBytes, asset.gzipBytes);
      assert.ok(Object.values(asset.budget.checks).every((passed) => passed === true), `${asset.id} budget checks all true`);
      assert.ok(asset.triangles <= ARCHETYPE_TARGETS[model][lod], `${asset.id} respects target ${ARCHETYPE_TARGETS[model][lod]}`);
      assert.ok(asset.triangles >= ARCHETYPE_TARGETS[model][lod] * 0.95, `${asset.id} close to target triangle budget`);
      assert.equal(asset.qa.metricsJson, "docs/assets-qa/archetype-lods-metrics.json");
      assert.ok(existsSync(join(root, asset.qa.sideBySide)), `${asset.id} side-by-side QA image exists`);
      assert.ok(existsSync(join(root, asset.qa.diffHeatmap)), `${asset.id} diff heatmap exists`);
      assert.ok(existsSync(join(root, asset.qa.metricsJson)), `${asset.id} metrics JSON exists`);
      const summary = metricsJson.summary[model][`lod${lod}`];
      assert.equal(asset.qa.worstSilhouetteIoU, summary.worstSilhouetteIoU);
      assert.equal(asset.qa.worstPsnrDb, summary.worstPsnrDb);
      assert.equal(asset.qa.worstFgMae, summary.worstFgMae);
      assert.equal(metricsJson.assets[`${model}.lod${lod}`].triangles, asset.triangles);
      assert.equal(metricsJson.assets[`${model}.lod${lod}`].vertices, asset.vertices);
      assert.deepEqual(metricsJson.assets[`${model}.lod${lod}`].errors, []);
    }
  }

  assert.equal(manifest.budgetPolicy.totalNewProductionHeroRawBytesMax, TOTAL_HERO_MAX_RAW_BYTES);
  assert.equal(manifest.budgetPolicy.singleAssetPmApprovalThresholdRawBytes, SINGLE_MAX_RAW_BYTES);
  assert.equal(manifest.budgetPolicy.singleAssetPmApprovalThresholdGzipBytes, SINGLE_MAX_GZIP_BYTES);
  assert.equal(manifest.budgetPolicy.totalNewProductionArchetypeRawBytesMax, ARCHETYPE_MAX_RAW_BYTES);
  assert.equal(manifest.budgetPolicy.totalNewRuntimeRawBytesMax, RUNTIME_TOTAL_MAX_RAW_BYTES);
  assert.deepEqual(manifest.budgetPolicy.archetypeLod0Ceilings, ARCHETYPE_CEILINGS[0]);
  assert.deepEqual(manifest.budgetPolicy.archetypeLod1Ceilings, ARCHETYPE_CEILINGS[1]);
  assert.equal(manifest.totals.assets, 7);
  assert.equal(manifest.totals.allWithinBudgets, true);
  assert.equal(manifest.totals.within3MBRawBudget, true);
  assert.equal(manifest.totals.archetypesWithin1MBRawBudget, true);
  assert.equal(manifest.totals.anySingleAssetNeedsPmApproval, false);
  assert.equal(manifest.totals.hero.rawBytes, heroAssets.reduce((sum, asset) => sum + asset.bytes, 0));
  assert.equal(manifest.totals.archetypes.rawBytes, archetypeAssets.reduce((sum, asset) => sum + asset.bytes, 0));
  assert.equal(manifest.totals.rawBytes, manifest.totals.hero.rawBytes + manifest.totals.archetypes.rawBytes);
  assert.ok(manifest.totals.rawBytes <= RUNTIME_TOTAL_MAX_RAW_BYTES);
  for (const model of Object.keys(ARCHETYPE_SOURCES)) {
    assert.ok(existsSync(join(root, manifest.archetypeQa.sideBySide[model])), `${model} QA side-by-side exists`);
    assert.ok(existsSync(join(root, manifest.archetypeQa.diffHeatmap[model])), `${model} QA heatmap exists`);
  }
});

test("landed hero LOD binaries meet hashes, ceilings, extensions and preserve all 3 source textures", () => {
  let totalRaw = 0;
  let totalGzip = 0;
  let totalTriangles = 0;
  let totalVertices = 0;
  const sourcePngHashes = [...manifest.source.texturePngSha256].sort();
  for (const asset of heroAssets) {
    const lod = lodNumber(asset);
    const ceilings = APPROVED_CEILINGS[lod];
    assert.ok(ceilings, `known LOD ${asset.lod}`);
    const filePath = join(root, asset.path);
    assert.ok(existsSync(filePath), `${asset.path} exists`);
    const bytes = readFileSync(filePath);
    assert.equal(bytes.length, asset.bytes, `${asset.id} raw bytes match manifest`);
    assert.equal(sha256(bytes), asset.sha256, `${asset.id} sha256 matches manifest`);
    const recomputedGzip = gzipFileBytes(filePath);
    assert.equal(recomputedGzip, asset.gzipBytes, `${asset.id} gzip -9 bytes match manifest`);

    const { gltf, bin } = parseGlb(bytes);
    const stats = glbStats(gltf);
    assert.equal(stats.triangles, asset.triangles, `${asset.id} triangles match manifest`);
    assert.equal(stats.vertices, asset.vertices, `${asset.id} vertices match manifest`);
    assert.ok(stats.triangles <= ceilings.triangles, `${asset.id} triangles ${stats.triangles} <= ${ceilings.triangles}`);
    assert.ok(stats.vertices <= ceilings.vertices, `${asset.id} vertices ${stats.vertices} <= ${ceilings.vertices}`);
    assert.ok(bytes.length <= ceilings.rawBytes, `${asset.id} raw ${bytes.length} <= ${ceilings.rawBytes}`);
    assert.ok(recomputedGzip <= ceilings.gzipBytes, `${asset.id} gzip ${recomputedGzip} <= ${ceilings.gzipBytes}`);
    if (bytes.length > SINGLE_MAX_RAW_BYTES || recomputedGzip > SINGLE_MAX_GZIP_BYTES) {
      assert.ok(asset.pmApproval?.note, `${asset.id} needs pmApproval note over single-binary threshold`);
    }

    for (const extension of ["EXT_meshopt_compression", "KHR_mesh_quantization"]) {
      assert.ok(stats.extensionsUsed.includes(extension), `${asset.id} extensionsUsed ${extension}`);
      assert.ok(stats.extensionsRequired.includes(extension), `${asset.id} extensionsRequired ${extension}`);
    }
    assert.equal(stats.images.length, 3, `${asset.id} preserves 3 embedded PNG images`);
    assert.equal(stats.textures.length, 3, `${asset.id} preserves 3 textures`);
    assert.equal(stats.materials.length, 1, `${asset.id} preserves 1 material`);
    assert.equal(stats.materials[0].name, "Default", `${asset.id} material is Default`);
    assert.deepEqual(embeddedPngHashes(gltf, bin), sourcePngHashes, `${asset.id} embeds the 3 source PNGs byte-identically`);

    totalRaw += bytes.length;
    totalGzip += recomputedGzip;
    totalTriangles += stats.triangles;
    totalVertices += stats.vertices;
  }
  assert.ok(totalRaw <= TOTAL_HERO_MAX_RAW_BYTES, `total hero raw ${totalRaw} <= ${TOTAL_HERO_MAX_RAW_BYTES}`);
  assert.equal(manifest.totals.hero.rawBytes, totalRaw);
  assert.equal(manifest.totals.hero.gzipBytes, totalGzip);
  assert.equal(manifest.totals.hero.triangles, totalTriangles);
  assert.equal(manifest.totals.hero.vertices, totalVertices);
});

test("landed archetype LOD binaries meet hashes, ceilings, extensions and preserve source materials/structure", () => {
  let totalRaw = 0;
  let totalGzip = 0;
  let totalTriangles = 0;
  let totalVertices = 0;
  for (const asset of archetypeAssets) {
    const model = asset.model;
    const expected = ARCHETYPE_SOURCES[model];
    const lod = lodNumber(asset);
    const ceilings = ARCHETYPE_CEILINGS[lod];
    assert.ok(expected && ceilings, `known archetype asset ${asset.id}`);
    const filePath = join(root, asset.path);
    assert.ok(existsSync(filePath), `${asset.path} exists`);
    const bytes = readFileSync(filePath);
    assert.equal(bytes.length, asset.bytes, `${asset.id} raw bytes match manifest`);
    assert.equal(sha256(bytes), asset.sha256, `${asset.id} sha256 matches manifest`);
    const recomputedGzip = gzipFileBytes(filePath);
    assert.equal(recomputedGzip, asset.gzipBytes, `${asset.id} gzip -9 bytes match manifest`);
    assert.ok(bytes.length <= ceilings.rawBytes, `${asset.id} raw ${bytes.length} <= ${ceilings.rawBytes}`);
    assert.ok(recomputedGzip <= ceilings.gzipBytes, `${asset.id} gzip ${recomputedGzip} <= ${ceilings.gzipBytes}`);
    if (bytes.length > SINGLE_MAX_RAW_BYTES || recomputedGzip > SINGLE_MAX_GZIP_BYTES) {
      assert.ok(asset.pmApproval?.note, `${asset.id} needs pmApproval note over single-binary threshold`);
    }

    const { gltf } = parseGlb(bytes);
    const stats = glbStats(gltf);
    assert.equal(stats.triangles, asset.triangles, `${asset.id} triangles match manifest`);
    assert.equal(stats.vertices, asset.vertices, `${asset.id} vertices match manifest`);
    assert.ok(stats.triangles <= ceilings.triangles, `${asset.id} triangles ${stats.triangles} <= ${ceilings.triangles}`);
    assert.ok(stats.vertices <= ceilings.vertices, `${asset.id} vertices ${stats.vertices} <= ${ceilings.vertices}`);
    for (const extension of ["EXT_meshopt_compression", "KHR_mesh_quantization"]) {
      assert.ok(stats.extensionsUsed.includes(extension), `${asset.id} extensionsUsed ${extension}`);
      assert.ok(stats.extensionsRequired.includes(extension), `${asset.id} extensionsRequired ${extension}`);
    }
    if (model === "boss_spire_warden") assert.ok(stats.extensionsUsed.includes("KHR_materials_ior"), "boss retains KHR_materials_ior");
    assert.equal(stats.images.length, 0, `${asset.id} has no embedded images`);
    assert.equal(stats.textures.length, 0, `${asset.id} has no textures`);

    const srcGltf = parseGlb(readFileSync(join(root, expected.path))).gltf;
    assert.equal(gltf.meshes.length, expected.meshes, `${asset.id} preserves mesh count`);
    assert.equal(stats.materials.length, expected.materials, `${asset.id} preserves material count`);
    assert.equal(canon(stats.materials), canon(srcGltf.materials), `${asset.id} preserves PBR material values`);
    assert.equal(canon(gltf.nodes.map((node) => node.name)), canon(srcGltf.nodes.map((node) => node.name)), `${asset.id} preserves node hierarchy names`);
    const slots = (sourceGltf) => sourceGltf.meshes.map((mesh) => ({ name: mesh.name, materials: mesh.primitives.map((prim) => prim.material) }));
    assert.equal(canon(slots(gltf)), canon(slots(srcGltf)), `${asset.id} preserves per-primitive material slots`);
    for (const mesh of gltf.meshes) {
      for (const primitive of mesh.primitives) {
        assert.ok(primitive.attributes?.POSITION !== undefined, `${asset.id} primitive has POSITION`);
        assert.ok(primitive.attributes?.NORMAL !== undefined, `${asset.id} primitive has NORMAL`);
        assert.equal(primitive.attributes?.TEXCOORD_0, undefined, `${asset.id} primitive has no TEXCOORD_0`);
      }
    }
    assert.equal(asset.qa.worstSilhouetteIoU >= 0.97, true, `${asset.id} silhouette IoU ${asset.qa.worstSilhouetteIoU} >= 0.97`);
    assert.equal(asset.qa.worstPsnrDb >= 29, true, `${asset.id} PSNR ${asset.qa.worstPsnrDb} dB >= 29`);
    assert.equal(asset.qa.worstFgMae <= 2, true, `${asset.id} fg MAE ${asset.qa.worstFgMae} <= 2`);

    totalRaw += bytes.length;
    totalGzip += recomputedGzip;
    totalTriangles += stats.triangles;
    totalVertices += stats.vertices;
  }
  assert.ok(totalRaw <= ARCHETYPE_MAX_RAW_BYTES, `total archetype raw ${totalRaw} <= ${ARCHETYPE_MAX_RAW_BYTES}`);
  assert.equal(manifest.totals.archetypes.rawBytes, totalRaw);
  assert.equal(manifest.totals.archetypes.gzipBytes, totalGzip);
  assert.equal(manifest.totals.archetypes.triangles, totalTriangles);
  assert.equal(manifest.totals.archetypes.vertices, totalVertices);
  assert.equal(manifest.totals.rawBytes, manifest.totals.hero.rawBytes + totalRaw);
  assert.equal(manifest.totals.gzipBytes, manifest.totals.hero.gzipBytes + totalGzip);
  assert.equal(manifest.totals.triangles, manifest.totals.hero.triangles + totalTriangles);
  assert.equal(manifest.totals.vertices, manifest.totals.hero.vertices + totalVertices);
  assert.ok(manifest.totals.rawBytes <= RUNTIME_TOTAL_MAX_RAW_BYTES, `new runtime binaries raw ${manifest.totals.rawBytes} <= ${RUNTIME_TOTAL_MAX_RAW_BYTES}`);
});

test("public/assets ships only the manifest and LOD derivatives (no authoring sources)", () => {
  const publicAssetsDir = join(root, "public/assets");
  const files = walkFiles(publicAssetsDir);
  const declared = new Set(manifest.assets.map((asset) => resolve(root, asset.path)));
  const manifestAbs = resolve(manifestPath);
  let total = 0;
  for (const file of files) {
    const abs = resolve(file);
    assert.ok(abs === manifestAbs || declared.has(abs), `unexpected file under public/assets: ${relative(root, file)}`);
    total += statSync(file).size;
  }
  assert.equal(files.length, manifest.assets.length + 1, "public/assets contains exactly manifest + LODs");
  assert.ok(total <= PUBLIC_ASSETS_MAX_RAW_BYTES, `public/assets total ${total} <= ${PUBLIC_ASSETS_MAX_RAW_BYTES}`);
  assert.ok(!existsSync(join(root, "public/assets/hero_fighter_textured.glb")), "34 MB hero source is not shipped from public/");
  assert.ok(!existsSync(join(root, "public/assets/enemy_bonewalker.glb")), "enemy source is not shipped from public/");
  assert.ok(!existsSync(join(root, "public/assets/boss_spire_warden.glb")), "boss source is not shipped from public/");
  const publicFiles = walkFiles(join(root, "public"));
  assert.ok(publicFiles.every((file) => statSync(file).size < 3_000_000), "no multi-MB source file under public/");
  assert.ok(!existsSync(join(root, ".gitattributes")) || !/filter=lfs/.test(readFileSync(join(root, ".gitattributes"), "utf8")), "no Git LFS");
});

test("self-hosted meshopt decoder is version-matched to three@0.188.0 and archetype assets are wired into the stage", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.dependencies.three, THREE_VERSION);
  const threePkg = JSON.parse(readFileSync(join(root, "node_modules/three/package.json"), "utf8"));
  assert.equal(threePkg.version, THREE_VERSION);

  const decoderPath = join(root, "node_modules/three/examples/jsm/libs/meshopt_decoder.module.js");
  const decoder = readFileSync(decoderPath);
  assert.equal(sha256(decoder), DECODER_SHA256);
  assert.equal(decoder.length, DECODER_BYTES);
  assert.match(decoder.toString("utf8"), /export \{ MeshoptDecoder \}/);
  assert.match(decoder.toString("utf8"), /MeshoptDecoder/);

  const loader = readFileSync(join(root, "src/game/gltf/load-gltf.ts"), "utf8");
  assert.match(loader, /import \{ MeshoptDecoder \} from "three\/examples\/jsm\/libs\/meshopt_decoder\.module\.js"/);
  assert.match(loader, /loader\.setMeshoptDecoder\(MeshoptDecoder\)/);
  assert.doesNotMatch(loader, /https?:\/\//, "decoder is bundled/self-hosted, no CDN");

  const lod0 = manifest.assets.find((asset) => asset.role === "hero" && asset.lod === "LOD0");
  assert.ok(lod0, "hero LOD0 present");
  const enemyLod0 = manifest.assets.find((asset) => asset.model === "enemy_bonewalker" && asset.lod === "LOD0");
  const bossLod0 = manifest.assets.find((asset) => asset.model === "boss_spire_warden" && asset.lod === "LOD0");
  assert.ok(enemyLod0 && bossLod0, "archetype LOD0s present");
  const assets = readFileSync(join(root, "src/app/assets.ts"), "utf8");
  for (const asset of [lod0, enemyLod0, bossLod0]) {
    assert.ok(assets.includes(`"${asset.url}"`), `app stage references ${asset.url}`);
  }
  assert.match(assets, /role: "enemy"/);
  assert.match(assets, /role: "guardian"/);
  assert.doesNotMatch(assets, /hero_fighter_textured\.glb/);
  const spike = readFileSync(join(root, "src/app/spike.ts"), "utf8");
  assert.ok(spike.includes("hero_fighter.lod0.meshopt.glb"));
  assert.doesNotMatch(spike, /hero_fighter_textured\.glb/);

  const boot = readFileSync(join(root, "src/app/boot.ts"), "utf8");
  assert.match(boot, /stage\.addEnemyModel\(/);
  const scene = readFileSync(join(root, "src/game/render/scene.ts"), "utf8");
  assert.match(scene, /addEnemyModel:/);
  const crypt = readFileSync(join(root, "src/game/render/crypt-stage.ts"), "utf8");
  assert.match(crypt, /attachEnemyModel/);

  const decoderGzip = gzipFileBytes(decoderPath);
  assert.equal(decoderGzip, 7_662, "decoder gzip -9 bytes");
  const lod0PlusDecoderRawBytes = lod0.bytes + decoder.length;
  const lod0PlusDecoderGzipBytes = lod0.gzipBytes + decoderGzip;
  assert.ok(lod0PlusDecoderRawBytes <= SINGLE_MAX_RAW_BYTES + decoder.length, "LOD0 + decoder raw accounted");
  assert.ok(lod0PlusDecoderGzipBytes <= PAYLOAD_TARGET_GZIP_BYTES, `LOD0 + decoder gzip ${lod0PlusDecoderGzipBytes} <= 3 MB first-playable target`);
  assert.ok(lod0PlusDecoderGzipBytes <= PAYLOAD_CEILING_GZIP_BYTES, "LOD0 + decoder gzip <= 5 MB first-playable ceiling");
  assert.equal(lod0PlusDecoderRawBytes, 886_476 + 28_989, "LOD0 + decoder raw accounting");
  assert.equal(lod0PlusDecoderGzipBytes, 774_220 + 7_662, "LOD0 + decoder gzip -9 accounting");

  // Runtime first-playable asset payload now ships hero + crypt enemy + guardian LOD0 + decoder.
  const runtimeGzip = lod0.gzipBytes + enemyLod0.gzipBytes + bossLod0.gzipBytes + decoderGzip;
  const runtimeRaw = lod0.bytes + enemyLod0.bytes + bossLod0.bytes + decoder.length;
  assert.ok(runtimeGzip <= PAYLOAD_TARGET_GZIP_BYTES, `runtime LOD0 payload gzip ${runtimeGzip} <= 3 MB target`);
  assert.ok(runtimeGzip <= PAYLOAD_CEILING_GZIP_BYTES, "runtime LOD0 payload gzip <= 5 MB ceiling");
  assert.ok(runtimeRaw <= RUNTIME_TOTAL_MAX_RAW_BYTES, "runtime LOD0 payload raw <= 3 MB");
});
