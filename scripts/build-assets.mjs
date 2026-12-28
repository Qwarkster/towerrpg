#!/usr/bin/env node
// Deterministic TowerRPG hero LOD build wrapper for the landed A5 Step 1 pipeline.
// Rebuilds public/assets/hero_fighter.lod{0,1,2}.meshopt.glb from
// assets/source/hero_fighter_textured.glb via scripts/assets/build-hero-lods.mjs
// (merge-by-position + UV-seam-preserving meshoptimizer decimation + crease-60
// normals + meshopt level high), then verifies public/assets/manifest.json.
// Requires Node >= 20.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const SOURCE_SHA256 = "7a7022a35a32781648c63aed8c005a8fd99eec15591d75cc0aca9a8fb07638e3";
const sourceRel = argValue("--source") ?? "assets/source/hero_fighter_textured.glb";
const outDirRel = argValue("--out-dir") ?? "public";
const LODS = [
  { lod: 0, targetTris: 78000 },
  { lod: 1, targetTris: 31500 },
  { lod: 2, targetTris: 15000 },
];

const major = Number(process.versions.node.split(".")[0]);
if (major < 20) throw new Error(`build-assets requires Node >= 20 (running ${process.versions.node})`);

const sourcePath = resolve(root, sourceRel);
const sourceSha256 = createHash("sha256").update(readFileSync(sourcePath)).digest("hex");
if (sourceSha256 !== SOURCE_SHA256) throw new Error(`source sha256 mismatch: ${sourceSha256} != ${SOURCE_SHA256}`);

const buildScript = resolve(root, "scripts/assets/build-hero-lods.mjs");
for (const { lod, targetTris } of LODS) {
  const outPath = resolve(root, outDirRel, `assets/hero_fighter.lod${lod}.meshopt.glb`);
  mkdirSync(dirname(outPath), { recursive: true });
  const stdout = execFileSync(
    process.execPath,
    [buildScript, sourcePath, outPath, String(targetTris), "--normal=crease", "--angle=60", "--uvweight=0.05", "--level=high"],
    { cwd: root, encoding: "utf8" },
  );
  const reportLine = stdout.trim().split("\n").reverse().find((line) => line.startsWith("{"));
  const report = JSON.parse(reportLine);
  console.log(`LOD${lod}: ${report.triangles} tris / ${report.vertices} verts / ${report.bytes} B raw / ${report.sha256}`);
}

if (outDirRel === "public") {
  execFileSync(process.execPath, [resolve(root, "scripts/assets/verify-manifest.mjs")], { cwd: root, stdio: "inherit" });
  console.log("Deterministic LOD build confirmed against public/assets/manifest.json");
} else {
  console.log(`Wrote LODs to ${outDirRel}; skipped manifest verification for non-default --out-dir`);
}
