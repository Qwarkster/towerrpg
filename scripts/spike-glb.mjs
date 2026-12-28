import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const path = process.argv[2] ?? new URL("../public/assets/hero_fighter.lod0.meshopt.glb", import.meta.url).pathname;
const raw = readFileSync(path);
let offset = 12;
let jsonChunk = null;
while (offset + 8 <= raw.length) {
  const length = raw.readUInt32LE(offset);
  const type = raw.readUInt32LE(offset + 4);
  if (type === 0x4e4f534a) jsonChunk = raw.subarray(offset + 8, offset + 8 + length);
  offset += 8 + length;
}
if (!jsonChunk) throw new Error("GLB has no JSON chunk");
const gltf = JSON.parse(jsonChunk.toString("utf8"));
const accessors = gltf.accessors ?? [];
let triangles = 0;
let vertices = 0;
for (const mesh of gltf.meshes ?? []) {
  for (const primitive of mesh.primitives ?? []) {
    if (primitive.mode !== undefined && primitive.mode !== 4) continue;
    const indices = primitive.indices !== undefined ? accessors[primitive.indices]?.count ?? 0 : accessors[primitive.attributes?.POSITION]?.count ?? 0;
    triangles += indices / 3;
    vertices += accessors[primitive.attributes?.POSITION]?.count ?? 0;
  }
}
const report = {
  path,
  bytes: raw.length,
  gzipBytes: gzipSync(raw, { level: 9 }).length,
  bytesMiB: Number((raw.length / 1048576).toFixed(2)),
  gzipMiB: Number((gzipSync(raw, { level: 9 }).length / 1048576).toFixed(2)),
  primitives: (gltf.meshes ?? []).reduce((sum, mesh) => sum + (mesh.primitives?.length ?? 0), 0),
  triangles: Math.round(triangles),
  vertices: Math.round(vertices),
  textures: gltf.textures?.length ?? 0,
  materials: gltf.materials?.length ?? 0,
  animations: gltf.animations?.length ?? 0,
  extensionsUsed: gltf.extensionsUsed ?? [],
  extensionsRequired: gltf.extensionsRequired ?? [],
};
console.log(JSON.stringify(report, null, 2));
