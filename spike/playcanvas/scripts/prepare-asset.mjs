#!/usr/bin/env node
// Copies the original package-B hero GLB into spike/playcanvas/assets/ for the
// "original" (uncompressed) measurement. The committed meshopt copy is the default.
// Usage: node scripts/prepare-asset.mjs [--src <hero_fighter_textured.glb>]
import { copyFile, mkdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const spikeRoot = path.resolve(here, "..");
const defaultSrc = path.resolve(spikeRoot, "../../../../agents/agents/generalist/artifacts/towerrpg-visuals-3d/models/hero_fighter_textured.glb");
const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const src = path.resolve(arg("--src", process.env.TOWER_RPG_SOURCE_GLB || defaultSrc));
const dest = path.join(spikeRoot, "assets/hero_fighter_textured.glb");

async function sha256(file) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", resolve).on("error", reject);
  });
  return hash.digest("hex");
}

try {
  const info = await stat(src);
  if (!info.isFile()) throw new Error("not a file");
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
  console.log(JSON.stringify({ copied: src, to: dest, bytes: info.size, sha256: await sha256(dest) }, null, 2));
} catch (err) {
  console.error(`Could not prepare original hero asset from ${src}: ${err.message}`);
  console.error("Pass --src /path/to/hero_fighter_textured.glb or set TOWER_RPG_SOURCE_GLB. The committed meshopt copy still works without this step.");
  process.exit(1);
}
