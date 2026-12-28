#!/usr/bin/env node
// Builds the documented compressed copy of the TowerRPG hero GLB for the PlayCanvas spike:
// weld -> meshopt (EXT_meshopt_compression, QUANTIZE method) via glTF-Transform.
// Usage: node scripts/optimize-asset.mjs [--src <hero_fighter_textured.glb>] [--out <file.glb>]
import { mkdir, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const here = path.dirname(fileURLToPath(import.meta.url));
const spikeRoot = path.resolve(here, "..");
const defaultSrc = path.resolve(spikeRoot, "../../../../agents/agents/generalist/artifacts/towerrpg-visuals-3d/models/hero_fighter_textured.glb");
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const src = path.resolve(arg("--src", process.env.TOWER_RPG_SOURCE_GLB || defaultSrc));
const out = path.resolve(arg("--out", path.join(spikeRoot, "assets/hero_fighter_textured.meshopt.glb")));
const reportPath = path.resolve(arg("--report", path.join(spikeRoot, "results/asset-optimize.json")));

async function sha256(file) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", resolve).on("error", reject);
  });
  return hash.digest("hex");
}

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(src);
const root = doc.getRoot();
const before = {
  bytes: (await stat(src)).size,
  sha256: await sha256(src),
  meshes: root.listMeshes().length,
  primitives: root.listMeshes().reduce((n, m) => n + m.listPrimitives().length, 0),
  accessors: root.listAccessors().length,
};

const t0 = performance.now();
await doc.transform(
  weld(),
  meshopt({ encoder: MeshoptEncoder, level: "medium" }),
);
await mkdir(path.dirname(out), { recursive: true });
await io.write(out, doc);
const optimizeMs = Math.round(performance.now() - t0);
const afterBytes = (await stat(out)).size;
const report = {
  source: { file: path.basename(src), bytes: before.bytes, sha256: before.sha256 },
  output: { file: path.relative(spikeRoot, out), bytes: afterBytes, sha256: await sha256(out) },
  options: { weld: true, meshopt: { level: "medium", method: "QUANTIZE", encoder: "meshoptimizer MeshoptEncoder" } },
  before,
  after: { bytes: afterBytes, reductionRatio: Number((afterBytes / before.bytes).toFixed(4)) },
  optimizeMs,
};
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
