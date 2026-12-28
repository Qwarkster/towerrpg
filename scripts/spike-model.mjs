import { readFileSync, statSync, existsSync } from "node:fs";
import { gzipSync, constants as zlibConstants } from "node:zlib";
import { execFileSync } from "node:child_process";

const defaultUrl = new URL("../public/assets/hero_fighter.lod0.meshopt.glb", import.meta.url);
const canonical =
  "/home/dave/projects/agents/agents/generalist/artifacts/towerrpg-visuals-3d/models/hero_fighter_textured.glb";
const path = process.argv[2] ?? defaultUrl;
if (!existsSync(path)) throw new Error(`missing GLB: ${path}`);

const raw = readFileSync(path);
const magic = raw.subarray(0, 4).toString("ascii");
const version = raw.readUInt32LE(4);
const totalLength = raw.readUInt32LE(8);

const chunks = [];
let offset = 12;
while (offset + 8 <= raw.length) {
  const chunkLength = raw.readUInt32LE(offset);
  const chunkType = raw.readUInt32LE(offset + 4);
  chunks.push({ length: chunkLength, type: chunkType === 0x4e4f534a ? "JSON" : chunkType === 0x004e4942 ? "BIN" : "other", when: offset });
  offset += 8 + chunkLength;
}

const jsonChunk = chunks.find((chunk) => chunk.type === "JSON");
if (!jsonChunk) throw new Error("GLB has no JSON chunk");
const gltf = JSON.parse(raw.subarray(jsonChunk.when + 8, jsonChunk.when + 8 + jsonChunk.length).toString("utf8"));
const summary = {
  path,
  bytes: raw.length,
  gzipBytes: gzipSync(raw, { level: 9 }).length,
  brotliBytes: (await import("node:zlib")).brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 9 } }).length,
  magic,
  version,
  totalLength,
  chunks,
  license: gltf.asset?.license ?? null,
  generator: gltf.asset?.generator ?? null,
  counts: {
    scenes: gltf.scenes?.length ?? 0,
    nodes: gltf.nodes?.length ?? 0,
    meshes: gltf.meshes?.length ?? 0,
    primitives: (gltf.meshes ?? []).reduce((sum, mesh) => sum + (mesh.primitives?.length ?? 0), 0),
    materials: gltf.materials?.length ?? 0,
    textures: gltf.textures?.length ?? 0,
    images: gltf.images?.length ?? 0,
    samplers: gltf.samplers?.length ?? 0,
    animations: gltf.animations?.length ?? 0,
    skins: gltf.skins?.length ?? 0,
    accessors: gltf.accessors?.length ?? 0,
  },
  extensionsUsed: gltf.extensionsUsed ?? [],
  extensionsRequired: gltf.extensionsRequired ?? [],
  images: (gltf.images ?? []).map((image) => {
    if (image.bufferView === undefined || !gltf.bufferViews?.[image.bufferView]) return { name: image.name ?? null, mimeType: image.mimeType ?? null, bytes: null };
    return { name: image.name ?? null, mimeType: image.mimeType ?? null, bytes: gltf.bufferViews[image.bufferView].byteLength };
  }),
  materials: (gltf.materials ?? []).map((material) => material.name ?? null),
  binaryBytes: raw.length - (jsonChunk.length + 8) - 12,
  canonicalPath: canonical,
  canonicalBytes: existsSync(canonical) ? statSync(canonical).size : null,
  defaultAssetBytes: statSync(defaultUrl).size,
  node: process.version,
};

if (process.argv.includes("--json")) {
  process.stdout.write(JSON.stringify(summary, null, 2));
} else {
  console.log(JSON.stringify(summary, null, 2));
}
