import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifestPath = join(root, "public/assets/manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

const SOURCE_SHA256 = "7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3";
const THREE_VERSION = "0.188.0";
const APPROVED = {
  0: { maxTriangles: 80_000, maxVertices: 50_000, maxRawBytes: 1_200_000, maxGzipBytes: 1_200_000, targetGzipBytes: 900_000 },
  1: { maxTriangles: 32_000, maxVertices: 20_000, maxRawBytes: 800_000, maxGzipBytes: 650_000 },
  2: { maxTriangles: 16_000, maxVertices: 10_000, maxRawBytes: 650_000, maxGzipBytes: 550_000 },
};
const TOTAL_HERO_MAX_RAW_BYTES = 3_000_000;
const SINGLE_MAX_RAW_BYTES = 2_000_000;
const SINGLE_MAX_GZIP_BYTES = 1_500_000;
const PUBLIC_ASSETS_MAX_RAW_BYTES = 3_500_000;

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const gzipBytes = (buffer) => gzipSync(buffer, { level: 9 }).length;

function parseGlb(buffer) {
  assert.equal(buffer.readUInt32LE(0), 0x46546c67, "GLB magic");
  let offset = 12;
  let gltf = null;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    if (type === 0x4e4f534a) gltf = JSON.parse(buffer.subarray(offset + 8, offset + 8 + length).toString("utf8"));
    offset += 8 + length;
  }
  assert.ok(gltf, "GLB has a JSON chunk");
  return gltf;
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
    images: (gltf.images ?? []).length,
    textures: (gltf.textures ?? []).length,
  };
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

test("asset manifest declares the approved A5 ceilings, LODs and source provenance", () => {
  assert.equal(manifest.schema, "towerrpg.assets/1");
  assert.equal(manifest.verdict, "pass");
  assert.deepEqual(manifest.violations, []);
  assert.equal(manifest.source.path, "assets/source/hero_fighter_textured.glb");
  assert.equal(manifest.source.sha256, SOURCE_SHA256);
  assert.equal(manifest.source.bytes, 33_981_712);
  assert.equal(manifest.source.runtimeShipped, false);

  const sourcePath = join(root, manifest.source.path);
  assert.ok(existsSync(sourcePath), "authoring source exists outside public/");
  const source = readFileSync(sourcePath);
  assert.equal(source.length, manifest.source.bytes);
  assert.equal(sha256(source), SOURCE_SHA256);

  assert.equal(manifest.assets.length, 3);
  for (const lod of [0, 1, 2]) {
    const asset = manifest.assets.find((candidate) => candidate.lod === lod);
    assert.ok(asset, `LOD${lod} present`);
    assert.equal(asset.role, "hero");
    assert.equal(asset.sourceSha256, SOURCE_SHA256);
    assert.equal(asset.source.sha256, SOURCE_SHA256);
    assert.equal(asset.path, `public/assets/hero_fighter.lod${lod}.meshopt.glb`);
    assert.equal(asset.url, `./assets/hero_fighter.lod${lod}.meshopt.glb`);
    assert.equal(asset.tool, "gltf-transform");
    assert.ok(asset.toolVersion);
    assert.match(asset.command, /scripts\/build-assets\.mjs/);
    assert.match(asset.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(asset.budget.verdict, "pass");
    assert.deepEqual(asset.budget.ceilings, APPROVED[lod]);
  }
  assert.equal(manifest.budgetPolicy.totalHeroMaxRawBytes, TOTAL_HERO_MAX_RAW_BYTES);
  assert.equal(manifest.budgetPolicy.publicAssetsMaxRawBytes, PUBLIC_ASSETS_MAX_RAW_BYTES);
  assert.equal(manifest.budgetPolicy.singleBinaryApproval.maxRawBytesWithoutApproval, SINGLE_MAX_RAW_BYTES);
  assert.equal(manifest.budgetPolicy.singleBinaryApproval.maxGzipBytesWithoutApproval, SINGLE_MAX_GZIP_BYTES);
});

test("production hero LOD binaries meet hashes, triangle/vertex ceilings and raw/gzip ceilings", () => {
  let totalRaw = 0;
  let totalGzip = 0;
  for (const asset of manifest.assets) {
    const lod = asset.lod;
    const limits = APPROVED[lod];
    assert.ok(limits, `known LOD ${lod}`);
    const filePath = join(root, asset.path);
    assert.ok(existsSync(filePath), `${asset.path} exists`);
    const bytes = readFileSync(filePath);
    assert.equal(bytes.length, asset.bytes, `${asset.id} raw bytes match manifest`);
    assert.equal(sha256(bytes), asset.sha256, `${asset.id} sha256 matches manifest`);
    // zlib patch versions (Node 18/20) can differ by a few bytes or ~0.1%; exact sha256 covers bytes.
    const recomputedGzip = gzipBytes(bytes);
    const gzipTolerance = Math.max(512, Math.ceil(asset.gzipBytes * 0.005));
    assert.ok(Math.abs(recomputedGzip - asset.gzipBytes) <= gzipTolerance, `${asset.id} gzip -9 bytes match manifest (±${gzipTolerance})`);

    const stats = glbStats(parseGlb(bytes));
    assert.equal(stats.triangles, asset.triangles, `${asset.id} triangles match manifest`);
    assert.equal(stats.vertices, asset.vertices, `${asset.id} vertices match manifest`);
    assert.ok(stats.triangles <= limits.maxTriangles, `${asset.id} triangles ${stats.triangles} <= ${limits.maxTriangles}`);
    assert.ok(stats.vertices <= limits.maxVertices, `${asset.id} vertices ${stats.vertices} <= ${limits.maxVertices}`);
    assert.ok(bytes.length <= limits.maxRawBytes, `${asset.id} raw ${bytes.length} <= ${limits.maxRawBytes}`);
    assert.ok(asset.gzipBytes <= limits.maxGzipBytes, `${asset.id} gzip ${asset.gzipBytes} <= ${limits.maxGzipBytes}`);
    if (limits.targetGzipBytes) {
      assert.equal(asset.budget.targetMet, asset.gzipBytes <= limits.targetGzipBytes);
    }
    if (bytes.length > SINGLE_MAX_RAW_BYTES || asset.gzipBytes > SINGLE_MAX_GZIP_BYTES) {
      assert.ok(asset.pmApproval?.note, `${asset.id} needs pmApproval note over single-binary threshold`);
    }

    for (const extension of ["EXT_meshopt_compression", "KHR_mesh_quantization"]) {
      assert.ok(stats.extensionsUsed.includes(extension), `${asset.id} extensionsUsed ${extension}`);
      assert.ok(stats.extensionsRequired.includes(extension), `${asset.id} extensionsRequired ${extension}`);
    }
    assert.equal(stats.textures, 3, `${asset.id} preserves 3 textures`);
    assert.equal(stats.images, 3, `${asset.id} preserves 3 images`);
    assert.ok(asset.extensionsUsed.includes("EXT_meshopt_compression"));
    assert.ok(asset.extensionsUsed.includes("KHR_mesh_quantization"));

    totalRaw += bytes.length;
    totalGzip += asset.gzipBytes;
  }
  assert.ok(totalRaw <= TOTAL_HERO_MAX_RAW_BYTES, `total production hero binaries raw ${totalRaw} <= ${TOTAL_HERO_MAX_RAW_BYTES}`);
  assert.equal(manifest.totals.productionHeroBinariesRawBytes, totalRaw);
  assert.equal(manifest.totals.productionHeroBinariesGzipBytes, totalGzip);
});

test("public/assets ships only the manifest and derivatives within total size budget (no 34 MB source)", () => {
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
  assert.equal(files.length, 4);
  assert.ok(total <= PUBLIC_ASSETS_MAX_RAW_BYTES, `public/assets total ${total} <= ${PUBLIC_ASSETS_MAX_RAW_BYTES}`);
  assert.ok(!existsSync(join(root, "public/assets/hero_fighter_textured.glb")), "34 MB source is not shipped from public/");
  const publicFiles = walkFiles(join(root, "public"));
  assert.ok(publicFiles.every((file) => statSync(file).size < 3_000_000), "no multi-MB source file under public/");
  assert.ok(!existsSync(join(root, ".gitattributes")) || !/filter=lfs/.test(readFileSync(join(root, ".gitattributes"), "utf8")), "no Git LFS");
});

test("self-hosted meshopt decoder is version-matched to three@0.188.0 and wired into GLTFLoader", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.dependencies.three, THREE_VERSION);
  assert.equal(manifest.decoder.threeVersion, THREE_VERSION);
  assert.equal(manifest.decoder.module, "MeshoptDecoder");
  assert.equal(manifest.decoder.importPath, "three/examples/jsm/libs/meshopt_decoder.module.js");
  assert.equal(manifest.decoder.selfHosted, true);

  const threePkg = JSON.parse(readFileSync(join(root, "node_modules/three/package.json"), "utf8"));
  assert.equal(threePkg.version, THREE_VERSION);
  const decoder = readFileSync(join(root, "node_modules/three/examples/jsm/libs/meshopt_decoder.module.js"));
  assert.equal(sha256(decoder), manifest.decoder.sha256);
  assert.equal(decoder.length, manifest.decoder.bytes);
  const decoderGzip = gzipBytes(decoder);
  assert.ok(Math.abs(decoderGzip - manifest.decoder.gzipBytes) <= Math.max(256, Math.ceil(manifest.decoder.gzipBytes * 0.02)), "decoder gzip bytes match manifest (±2%)");
  assert.match(decoder.toString("utf8"), /export \{ MeshoptDecoder \}/);

  const loader = readFileSync(join(root, "src/game/gltf/load-gltf.ts"), "utf8");
  assert.match(loader, /import \{ MeshoptDecoder \} from "three\/examples\/jsm\/libs\/meshopt_decoder\.module\.js"/);
  assert.match(loader, /loader\.setMeshoptDecoder\(MeshoptDecoder\)/);
  assert.doesNotMatch(loader, /https?:\/\//, "decoder is bundled/self-hosted, no CDN");

  const assets = readFileSync(join(root, "src/app/assets.ts"), "utf8");
  const lod0 = manifest.assets.find((asset) => asset.lod === 0);
  assert.ok(assets.includes(`"${lod0.url}"`));
  assert.doesNotMatch(assets, /hero_fighter_textured\.glb/);
  const spike = readFileSync(join(root, "src/app/spike.ts"), "utf8");
  assert.ok(spike.includes("hero_fighter.lod0.meshopt.glb"));
  assert.doesNotMatch(spike, /hero_fighter_textured\.glb/);

  const lod0Asset = manifest.assets.find((asset) => asset.lod === 0);
  assert.equal(manifest.totals.heroLod0PlusDecoderRawBytes, lod0Asset.bytes + decoder.length);
  assert.equal(manifest.totals.heroLod0PlusDecoderGzipBytes, lod0Asset.gzipBytes + manifest.decoder.gzipBytes);
  assert.ok(manifest.totals.heroLod0PlusDecoderGzipBytes <= 3_000_000, "LOD0 + decoder gzip within 3 MB first-playable target");
  assert.ok(manifest.totals.heroLod0PlusDecoderGzipBytes <= 5_000_000, "LOD0 + decoder gzip within 5 MB first-playable ceiling");
});
