#!/usr/bin/env node
// Deterministic TowerRPG hero asset build (pm-approved A5 plan, notes/ASSET-OPTIMISATION.md).
// Decimates assets/source/hero_fighter_textured.glb into LOD0/LOD1/LOD2 meshopt GLBs,
// records the pinned three@0.188.0 MeshoptDecoder in public/assets/manifest.json, and
// fails if any approved triangle/vertex/byte ceiling is exceeded.
// Requires Node >= 20 (gltf-transform 4.5.1 / sharp 0.35).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, simplify, weld } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const SOURCE_SHA256 = "7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3";
const THREE_VERSION = "0.188.0";
const SOURCE_REL = "assets/source/hero_fighter_textured.glb";
const SOURCE_PATH = resolve(root, argValue("--source") ?? SOURCE_REL);
const OUT_DIR = resolve(root, argValue("--out") ?? "public");
const DATE = argValue("--date") ?? new Date().toISOString().slice(0, 10);
const DECODER_SOURCE_REL = `node_modules/three/examples/jsm/libs/meshopt_decoder.module.js`;
const DECODER_SOURCE = resolve(root, DECODER_SOURCE_REL);

const LODS = [
  {
    id: "hero_fighter.lod0",
    lod: 0,
    role: "hero",
    label: "Aurelian Vanguard (LOD0, first playable)",
    file: "assets/hero_fighter.lod0.meshopt.glb",
    ratio: 0.25,
    error: 0.001,
    maxTriangles: 80_000,
    maxVertices: 50_000,
    maxRawBytes: 1_200_000,
    maxGzipBytes: 1_200_000,
    targetGzipBytes: 900_000,
  },
  {
    id: "hero_fighter.lod1",
    lod: 1,
    role: "hero",
    label: "Aurelian Vanguard (LOD1, mid)",
    file: "assets/hero_fighter.lod1.meshopt.glb",
    ratio: 0.08,
    error: 0.001,
    maxTriangles: 32_000,
    maxVertices: 20_000,
    maxRawBytes: 800_000,
    maxGzipBytes: 650_000,
    targetGzipBytes: null,
  },
  {
    id: "hero_fighter.lod2",
    lod: 2,
    role: "hero",
    label: "Aurelian Vanguard (LOD2, low)",
    file: "assets/hero_fighter.lod2.meshopt.glb",
    ratio: 0.035,
    error: 0.001,
    maxTriangles: 16_000,
    maxVertices: 10_000,
    maxRawBytes: 650_000,
    maxGzipBytes: 550_000,
    targetGzipBytes: null,
  },
];
const TOTAL_HERO_MAX_RAW_BYTES = 3_000_000;
const SINGLE_MAX_RAW_BYTES = 2_000_000;
const SINGLE_MAX_GZIP_BYTES = 1_500_000;
const PUBLIC_ASSETS_MAX_RAW_BYTES = 3_500_000;
const PAYLOAD_TARGET_GZIP_BYTES = 3_000_000;
const PAYLOAD_CEILING_GZIP_BYTES = 5_000_000;

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const gzipBytes = (buffer) => gzipSync(buffer, { level: 9 }).length;
const packageVersion = (name) => JSON.parse(readFileSync(resolve(root, "node_modules", name, "package.json"), "utf8")).version;

function analyzeGlb(buffer) {
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB (bad magic)");
  let offset = 12;
  let gltf = null;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    if (type === 0x4e4f534a) gltf = JSON.parse(buffer.subarray(offset + 8, offset + 8 + length).toString("utf8"));
    offset += 8 + length;
  }
  if (!gltf) throw new Error("GLB has no JSON chunk");
  const accessors = gltf.accessors ?? [];
  let triangles = 0;
  let vertices = 0;
  let primitives = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      if (primitive.mode !== undefined && primitive.mode !== 4) continue;
      primitives += 1;
      const position = accessors[primitive.attributes?.POSITION];
      if (position) vertices += position.count ?? 0;
      if (primitive.indices !== undefined) triangles += Math.floor((accessors[primitive.indices]?.count ?? 0) / 3);
      else if (position) triangles += Math.floor((position.count ?? 0) / 3);
    }
  }
  return {
    triangles,
    vertices,
    primitives,
    meshes: gltf.meshes?.length ?? 0,
    materials: gltf.materials?.length ?? 0,
    textures: gltf.textures?.length ?? 0,
    images: gltf.images?.length ?? 0,
    extensionsUsed: gltf.extensionsUsed ?? [],
    extensionsRequired: gltf.extensionsRequired ?? [],
  };
}

// Area-weighted smooth normals, grouped by exact position so UV seams keep identical
// normals across the split (deterministic; replaces the source's per-corner normals).
function computeSmoothNormals(document) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION");
      if (!position) continue;
      const positions = position.getArray();
      const indices = primitive.getIndices()?.getArray() ?? null;
      const count = position.getCount();
      const indexCount = indices ? indices.length : count;
      const groups = new Map();
      const groupOfVertex = new Uint32Array(count);
      for (let i = 0; i < count; i++) {
        const key = `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`;
        let group = groups.get(key);
        if (group === undefined) {
          group = groups.size;
          groups.set(key, group);
        }
        groupOfVertex[i] = group;
      }
      const sums = new Float64Array(groups.size * 3);
      for (let t = 0; t + 2 < indexCount; t += 3) {
        const ia = indices ? indices[t] : t;
        const ib = indices ? indices[t + 1] : t + 1;
        const ic = indices ? indices[t + 2] : t + 2;
        const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
        const bx = positions[ib * 3], by = positions[ib * 3 + 1], bz = positions[ib * 3 + 2];
        const cx = positions[ic * 3], cy = positions[ic * 3 + 1], cz = positions[ic * 3 + 2];
        const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        for (const vertex of [ia, ib, ic]) {
          const group = groupOfVertex[vertex];
          sums[group * 3] += nx;
          sums[group * 3 + 1] += ny;
          sums[group * 3 + 2] += nz;
        }
      }
      const normals = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const group = groupOfVertex[i];
        let nx = sums[group * 3], ny = sums[group * 3 + 1], nz = sums[group * 3 + 2];
        const length = Math.hypot(nx, ny, nz);
        if (length > 1e-12) {
          nx /= length; ny /= length; nz /= length;
        } else {
          nx = 0; ny = 1; nz = 0;
        }
        normals[i * 3] = nx; normals[i * 3 + 1] = ny; normals[i * 3 + 2] = nz;
      }
      const accessor = document.createAccessor().setType("VEC3").setArray(normals).setBuffer(buffer);
      primitive.setAttribute("NORMAL", accessor);
    }
  }
}

async function buildLod(io, sourceBytes, spec, buildCommand) {
  const document = await io.readBinary(sourceBytes);
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) primitive.setAttribute("NORMAL", null);
  }
  await document.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: spec.ratio, error: spec.error }),
  );
  computeSmoothNormals(document);
  await document.transform(meshopt({ encoder: MeshoptEncoder, level: "medium", quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 10 }));
  const glb = Buffer.from(await io.writeBinary(document));
  const stats = analyzeGlb(glb);
  const bytes = glb.length;
  const gz = gzipBytes(glb);
  const violations = [];
  if (stats.triangles > spec.maxTriangles) violations.push(`triangles ${stats.triangles} > ${spec.maxTriangles}`);
  if (stats.vertices > spec.maxVertices) violations.push(`vertices ${stats.vertices} > ${spec.maxVertices}`);
  if (bytes > spec.maxRawBytes) violations.push(`raw bytes ${bytes} > ${spec.maxRawBytes}`);
  if (gz > spec.maxGzipBytes) violations.push(`gzip bytes ${gz} > ${spec.maxGzipBytes}`);
  for (const extension of ["EXT_meshopt_compression", "KHR_mesh_quantization"]) {
    if (!stats.extensionsUsed.includes(extension)) violations.push(`missing extensionsUsed ${extension}`);
    if (!stats.extensionsRequired.includes(extension)) violations.push(`missing extensionsRequired ${extension}`);
  }
  const asset = {
    id: spec.id,
    path: `public/${spec.file}`,
    url: `./${spec.file}`,
    role: spec.role,
    lod: spec.lod,
    label: spec.label,
    sha256: sha256(glb),
    bytes,
    gzipBytes: gz,
    triangles: stats.triangles,
    vertices: stats.vertices,
    primitives: stats.primitives,
    materials: stats.materials,
    textures: stats.textures,
    images: stats.images,
    extensionsUsed: stats.extensionsUsed,
    extensionsRequired: stats.extensionsRequired,
    source: { path: SOURCE_REL, sha256: SOURCE_SHA256 },
    sourceSha256: SOURCE_SHA256,
    tool: "gltf-transform",
    toolVersion: packageVersion("@gltf-transform/core"),
    meshoptimizerVersion: packageVersion("meshoptimizer"),
    command: buildCommand,
    date: DATE,
    budget: {
      ceilings: {
        maxTriangles: spec.maxTriangles,
        maxVertices: spec.maxVertices,
        maxRawBytes: spec.maxRawBytes,
        maxGzipBytes: spec.maxGzipBytes,
        ...(spec.targetGzipBytes ? { targetGzipBytes: spec.targetGzipBytes } : {}),
      },
      targetMet: spec.targetGzipBytes ? gz <= spec.targetGzipBytes : null,
      verdict: violations.length === 0 ? "pass" : "fail",
      violations,
    },
  };
  return { glb, asset };
}

function listFiles(dir) {
  const out = [];
  if (!readdirSafe(dir)) return out;
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}
const readdirSafe = (dir) => {
  try { return readdirSync(dir); } catch { return null; }
};

async function main() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 20) throw new Error(`build-assets requires Node >=20 (running ${process.versions.node})`);
  const sourceBytes = readFileSync(SOURCE_PATH);
  const sourceSha256 = sha256(sourceBytes);
  if (sourceSha256 !== SOURCE_SHA256) throw new Error(`source sha256 mismatch: ${sourceSha256} != ${SOURCE_SHA256}`);
  const threePkg = JSON.parse(readFileSync(resolve(root, "node_modules/three/package.json"), "utf8"));
  if (threePkg.version !== THREE_VERSION) throw new Error(`three version mismatch: ${threePkg.version} != ${THREE_VERSION}`);
  const decoderBytes = readFileSync(DECODER_SOURCE);
  if (!decoderBytes.toString("utf8").includes("export { MeshoptDecoder }")) throw new Error("MeshoptDecoder module export missing");
  const sourceRel = relative(root, SOURCE_PATH);
  const buildCommand = ["node", "scripts/build-assets.mjs", "--date", DATE, ...(argValue("--source") ? ["--source", sourceRel] : [])].join(" ");

  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });

  await mkdir(join(OUT_DIR, "assets"), { recursive: true });

  const assets = [];
  for (const spec of LODS) {
    const { glb, asset } = await buildLod(io, sourceBytes, spec, buildCommand);
    await writeFile(join(OUT_DIR, spec.file), glb);
    assets.push(asset);
  }

  const violations = [];
  const heroRawBytes = assets.reduce((sum, asset) => sum + asset.bytes, 0);
  const heroGzipBytes = assets.reduce((sum, asset) => sum + asset.gzipBytes, 0);
  if (heroRawBytes > TOTAL_HERO_MAX_RAW_BYTES) violations.push(`production hero binaries raw ${heroRawBytes} > ${TOTAL_HERO_MAX_RAW_BYTES}`);
  for (const asset of assets) {
    for (const violation of asset.budget.violations) violations.push(`${asset.id}: ${violation}`);
    if (asset.bytes > SINGLE_MAX_RAW_BYTES || asset.gzipBytes > SINGLE_MAX_GZIP_BYTES) {
      const note = asset.pmApproval?.note ?? null;
      if (!note) violations.push(`${asset.id}: exceeds single-binary 2 MB raw / 1.5 MB gzip without pmApproval note`);
    }
  }
  const lod0 = assets.find((asset) => asset.lod === 0);
  const decoderGzip = gzipBytes(decoderBytes);
  const heroLod0PlusDecoderGzipBytes = (lod0?.gzipBytes ?? 0) + decoderGzip;
  if (heroLod0PlusDecoderGzipBytes > PAYLOAD_TARGET_GZIP_BYTES) violations.push(`LOD0+decoder gzip ${heroLod0PlusDecoderGzipBytes} > ${PAYLOAD_TARGET_GZIP_BYTES}`);

  const manifestPath = join(OUT_DIR, "assets/manifest.json");
  const beforeFiles = listFiles(join(OUT_DIR, "assets")).filter((file) => file !== manifestPath);
  const expected = new Set(LODS.map((spec) => resolve(OUT_DIR, spec.file)));
  for (const file of beforeFiles) {
    if (!expected.has(resolve(file))) violations.push(`unexpected file under public/assets: ${relative(root, file)}`);
  }
  if (existsSync(join(OUT_DIR, "assets/hero_fighter_textured.glb"))) violations.push("34 MB source must not be shipped from public/assets");
  const manifest = {
    schema: "towerrpg.assets/1",
    generatedBy: "scripts/build-assets.mjs",
    date: DATE,
    source: {
      path: sourceRel,
      sha256: SOURCE_SHA256,
      bytes: sourceBytes.length,
      runtimeShipped: false,
      note: "34 MB authoring source stays outside public/; provenance by sha256 (approved A5 plan).",
    },
    decoder: {
      module: "MeshoptDecoder",
      threeVersion: THREE_VERSION,
      importPath: "three/examples/jsm/libs/meshopt_decoder.module.js",
      source: DECODER_SOURCE_REL,
      sha256: sha256(decoderBytes),
      bytes: decoderBytes.length,
      gzipBytes: decoderGzip,
      selfHosted: true,
      bundledByVite: true,
      note: "Imported by src/game/gltf/load-gltf.ts from the pinned three@0.188.0 package and bundled into the same-origin app renderer chunk (no CDN request); counted in the first-playable gzip payload.",
    },
    pipeline: {
      tool: "gltf-transform",
      toolVersion: packageVersion("@gltf-transform/core"),
      meshoptimizerVersion: packageVersion("meshoptimizer"),
      command: buildCommand,
      steps: [
        "read source GLB",
        "clear per-corner NORMAL; weld by identical POSITION+TEXCOORD_0",
        "meshoptimizer simplify (ratio per LOD, error 0.001)",
        "recompute area-weighted smooth normals grouped by exact position",
        "meshopt(level=medium, position 14 bits / normal 8 bits / texcoord 10 bits): reorder + quantize (KHR_mesh_quantization) + EXT_meshopt_compression",
        "write GLB + sha256 + gzip -9 size",
      ],
      date: DATE,
      lodParameters: LODS.map(({ id, lod, ratio, error }) => ({ id, lod, ratio, error })),
    },
    budgetPolicy: {
      lod0: { maxTriangles: 80_000, maxVertices: 50_000, maxRawBytes: 1_200_000, maxGzipBytes: 1_200_000, targetGzipBytes: 900_000 },
      lod1: { maxTriangles: 32_000, maxVertices: 20_000, maxRawBytes: 800_000, maxGzipBytes: 650_000 },
      lod2: { maxTriangles: 16_000, maxVertices: 10_000, maxRawBytes: 650_000, maxGzipBytes: 550_000 },
      totalHeroMaxRawBytes: TOTAL_HERO_MAX_RAW_BYTES,
      singleBinaryApproval: { maxRawBytesWithoutApproval: SINGLE_MAX_RAW_BYTES, maxGzipBytesWithoutApproval: SINGLE_MAX_GZIP_BYTES },
      publicAssetsMaxRawBytes: PUBLIC_ASSETS_MAX_RAW_BYTES,
      firstPlayableTargetGzipBytes: PAYLOAD_TARGET_GZIP_BYTES,
      firstPlayableCeilingGzipBytes: PAYLOAD_CEILING_GZIP_BYTES,
    },
    assets,
    totals: {
      productionHeroBinariesRawBytes: heroRawBytes,
      productionHeroBinariesGzipBytes: heroGzipBytes,
      heroLod0PlusDecoderRawBytes: (lod0?.bytes ?? 0) + decoderBytes.length,
      heroLod0PlusDecoderGzipBytes,
      payloadBudgetChecked: {
        firstPlayableAssetPayloadGzipBytes: heroLod0PlusDecoderGzipBytes,
        targetGzipBytes: PAYLOAD_TARGET_GZIP_BYTES,
        ceilingGzipBytes: PAYLOAD_CEILING_GZIP_BYTES,
        note: "Asset payload (LOD0 + decoder) only; app JS/CSS added at build time and measured by scripts/spike-browser.mjs.",
      },
    },
    verdict: violations.length === 0 ? "pass" : "fail",
    violations,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(manifestPath, manifestText);
  const publicAssetsFiles = listFiles(join(OUT_DIR, "assets"));
  const publicAssetsRawBytes = publicAssetsFiles.reduce((sum, file) => sum + readFileSync(file).length, 0);
  if (publicAssetsRawBytes > PUBLIC_ASSETS_MAX_RAW_BYTES) {
    violations.push(`public assets raw ${publicAssetsRawBytes} > ${PUBLIC_ASSETS_MAX_RAW_BYTES}`);
    manifest.verdict = "fail";
    manifest.violations = violations;
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  console.log(JSON.stringify({ manifest: relative(root, manifestPath), verdict: manifest.verdict, violations, assets: assets.map(({ id, bytes, gzipBytes, triangles, vertices, sha256 }) => ({ id, bytes, gzipBytes, triangles, vertices, sha256 })), totals: manifest.totals, publicAssetsRawBytes }, null, 2));
  if (violations.length > 0) process.exit(1);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
