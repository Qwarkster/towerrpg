// Authoring-side multi-mesh LOD generator for TowerRPG A5 (enemy/boss archetypes).
// Merge-by-position + optional UV-seam-preserving meshoptimizer decimation + crease normals + meshopt GLB export.
//
// Toolchain (matches manifest in public/assets/manifest.json):
//   Node.js v20.20.2
//   @gltf-transform/core 4.5.1, @gltf-transform/extensions 4.5.1, @gltf-transform/functions 4.5.1
//   meshoptimizer 1.3.0
//   npm install --no-save --package-lock=false @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 @gltf-transform/functions@4.5.1 meshoptimizer@1.3.0
//
// Unlike build-hero-lods.mjs (single textured mesh), this handles multi-body CAD assemblies:
// every mesh primitive is decimated independently with a triangle budget proportional to its
// source triangle share, while preserving the node hierarchy and per-primitive material slots.
//
// Usage:
//   node scripts/assets/build-model-lods.mjs assets/source/enemy_bonewalker.glb \
//     public/assets/enemy_bonewalker.lod0.meshopt.glb 40000 --normal=crease --angle=60 --level=high
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const args = process.argv.slice(2);
const src = args[0], out = args[1], targetTris = Number(args[2]);
const opt = (name, def) => { const a = args.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };
const normalMode = opt('normal', 'smooth');
const angleDeg = Number(opt('angle', '60'));
const uvWeight = Number(opt('uvweight', '0.05'));
const level = opt('level', 'medium');
const reportPath = opt('report', '');
if (!src || !out || !Number.isFinite(targetTris)) { console.error('usage: build-model-lods.mjs <src.glb> <out.glb> <targetTris> [options]'); process.exit(2); }

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const srcBytes = readFileSync(src);
const doc = await io.read(src);
const root = doc.getRoot();
const meshes = root.listMeshes();

function primitiveSourceTris(prim) {
  const pos = prim.getAttribute('POSITION');
  if (!pos) return 0;
  const indices = prim.getIndices();
  return Math.floor((indices ? indices.getCount() : pos.getCount()) / 3);
}

// 1) Collect primitive budgets and allocate the target proportionally to each source triangle share.
const primitives = [];
for (const mesh of meshes) {
  for (const prim of mesh.listPrimitives()) {
    const sourceTris = primitiveSourceTris(prim);
    if (sourceTris > 0) primitives.push({ prim, sourceTris });
  }
}
const sourceTotalTris = primitives.reduce((sum, entry) => sum + entry.sourceTris, 0);
if (sourceTotalTris === 0) throw new Error('source GLB has no triangle geometry');
// Small CAD primitives (boxes/plates with <=64 tris) are kept intact: collapsing a 12-tri
// box to a tetrahedron loses a visible slab (e.g. a blade or hammer head) for ~8 tris saved.
const SMALL_PRIM_TRI_LIMIT = 64;
const MIN_PRIM_TRIS = 24;
const keptSmall = primitives.map((entry) => entry.sourceTris <= SMALL_PRIM_TRI_LIMIT);
const keptTris = primitives.reduce((sum, entry, index) => sum + (keptSmall[index] ? entry.sourceTris : 0), 0);
const budgetForLarge = Math.max(0, targetTris - keptTris);
const largeTotal = primitives.reduce((sum, entry, index) => sum + (keptSmall[index] ? 0 : entry.sourceTris), 0);
const exactTargets = primitives.map((entry, index) => (keptSmall[index] || largeTotal === 0 ? entry.sourceTris : (entry.sourceTris * budgetForLarge) / largeTotal));
const allocated = primitives.map((entry, index) => {
  if (keptSmall[index]) return entry.sourceTris;
  return Math.min(entry.sourceTris, Math.max(Math.min(entry.sourceTris, MIN_PRIM_TRIS), Math.floor(exactTargets[index])));
});
let remaining = targetTris - allocated.reduce((sum, value) => sum + value, 0);
const fractions = exactTargets
  .map((value, index) => ({ index, frac: value - Math.floor(value), room: keptSmall[index] ? 0 : primitives[index].sourceTris - allocated[index] }))
  .filter((entry) => entry.room > 0)
  .sort((a, b) => b.frac - a.frac || a.index - b.index);
if (remaining > 0) {
  const roomTotal = fractions.reduce((sum, entry) => sum + entry.room, 0);
  if (remaining >= roomTotal) {
    for (const entry of fractions) { allocated[entry.index] += entry.room; remaining -= entry.room; }
  } else {
    let passes = 0;
    while (remaining > 0 && passes < 8) {
      const active = fractions.filter((entry) => allocated[entry.index] < primitives[entry.index].sourceTris);
      if (active.length === 0) break;
      const share = remaining / active.length;
      let progressed = false;
      for (const entry of active) {
        if (remaining <= 0) break;
        const room = primitives[entry.index].sourceTris - allocated[entry.index];
        const add = Math.min(room, remaining, Math.max(1, Math.floor(share)));
        allocated[entry.index] += add; remaining -= add; progressed = progressed || add > 0;
      }
      if (!progressed) break;
      passes += 1;
    }
    for (const entry of fractions) {
      if (remaining <= 0) break;
      const room = primitives[entry.index].sourceTris - allocated[entry.index];
      const add = Math.min(room, remaining);
      allocated[entry.index] += add; remaining -= add;
    }
  }
}
while (remaining < 0) {
  let index = -1;
  for (let i = 0; i < allocated.length; i += 1) {
    if (!keptSmall[i] && allocated[i] > Math.min(primitives[i].sourceTris, MIN_PRIM_TRIS) && (index === -1 || allocated[i] > allocated[index])) index = i;
  }
  if (index === -1) break;
  allocated[index] -= 1;
  remaining += 1;
}

function uvArray(accessor) {
  const array = accessor.getArray();
  if (array instanceof Float32Array) return array;
  const out = new Float32Array(accessor.getCount() * 2);
  const scratch = [0, 0];
  for (let i = 0; i < accessor.getCount(); i += 1) {
    accessor.getElement(i, scratch);
    out[i * 2] = scratch[0];
    out[i * 2 + 1] = scratch[1];
  }
  return out;
}

let totalOutTris = 0;
let totalOutVerts = 0;
let maxErrorRel = 0;
let maxErrorAbs = 0;

// 2) Decimate each primitive independently (same seam-safe + crease-normal algorithm as build-hero-lods.mjs).
for (let primIndex = 0; primIndex < primitives.length; primIndex += 1) {
  const { prim, sourceTris } = primitives[primIndex];
  const primTarget = allocated[primIndex];
  const posAcc = prim.getAttribute('POSITION');
  const uvAcc = prim.getAttribute('TEXCOORD_0');
  const idxAcc = prim.getIndices();
  const P0 = posAcc.getArray();
  const hasUV = Boolean(uvAcc);
  const T0 = hasUV ? uvArray(uvAcc) : null;
  const V = P0.length / 3;
  let I0;
  if (idxAcc) {
    const raw = idxAcc.getArray();
    I0 = raw instanceof Uint32Array ? raw : new Uint32Array(raw);
  } else {
    I0 = new Uint32Array(V);
    for (let i = 0; i < V; i += 1) I0[i] = i;
  }

  // Merge by exact POSITION, preserving UV seams by splitting vertices per (position, UV).
  const posKey = new Map(); const cornerPos = new Uint32Array(V); let U = 0;
  for (let i = 0; i < V; i += 1) {
    const k = `${P0[i * 3]}|${P0[i * 3 + 1]}|${P0[i * 3 + 2]}`;
    let id = posKey.get(k);
    if (id === undefined) { id = U++; posKey.set(k, id); }
    cornerPos[i] = id;
  }
  const splitKey = new Map(); const cornerSplit = new Uint32Array(V); let S = 0;
  const sp = [], su = [], sPosId = [];
  for (let i = 0; i < V; i += 1) {
    const k = hasUV ? `${cornerPos[i]}|${T0[i * 2]}|${T0[i * 2 + 1]}` : `${cornerPos[i]}`;
    let id = splitKey.get(k);
    if (id === undefined) {
      id = S++; splitKey.set(k, id);
      sp.push(P0[i * 3], P0[i * 3 + 1], P0[i * 3 + 2]);
      if (hasUV) su.push(T0[i * 2], T0[i * 2 + 1]);
      sPosId.push(cornerPos[i]);
    }
    cornerSplit[i] = id;
  }
  const spos = new Float32Array(sp);
  const suv0 = hasUV ? new Float32Array(su) : null;
  const sPosIdArr = new Uint32Array(sPosId);
  const stri = new Uint32Array(I0.length);
  for (let i = 0; i < I0.length; i += 1) stri[i] = cornerSplit[I0[i]];

  let decPos;
  let decUV;
  let decPosId;
  let decTris;
  let unique;
  if (primTarget < sourceTris) {
    let rawIdx;
    let err = 0;
    const meshScale = MeshoptSimplifier.getScale(spos, 3);
    if (hasUV) {
      const weights = [uvWeight, uvWeight];
      [rawIdx, err] = MeshoptSimplifier.simplifyWithAttributes(stri, spos, 3, suv0, 2, weights, null, primTarget * 3, 1.0, ['Permissive']);
    } else {
      [rawIdx, err] = MeshoptSimplifier.simplify(stri, spos, 3, primTarget * 3, 1.0, ['Permissive']);
    }
    const [remap, compactUnique] = MeshoptSimplifier.compactMesh(rawIdx);
    unique = compactUnique;
    const oldForNew = new Int32Array(unique).fill(-1);
    for (let old = 0; old < remap.length; old += 1) {
      const ni = remap[old];
      if (ni !== 0xffffffff && ni < unique && oldForNew[ni] === -1) oldForNew[ni] = old;
    }
    decPos = new Float32Array(unique * 3);
    decUV = hasUV ? new Float32Array(unique * 2) : null;
    decPosId = new Uint32Array(unique);
    for (let n = 0; n < unique; n += 1) {
      const old = oldForNew[n];
      if (old < 0) throw new Error(`unmapped vertex in primitive ${primIndex}`);
      decPos[n * 3] = spos[old * 3]; decPos[n * 3 + 1] = spos[old * 3 + 1]; decPos[n * 3 + 2] = spos[old * 3 + 2];
      if (decUV) { decUV[n * 2] = suv0[old * 2]; decUV[n * 2 + 1] = suv0[old * 2 + 1]; }
      decPosId[n] = sPosIdArr[old];
    }
    decTris = rawIdx;
    maxErrorRel = Math.max(maxErrorRel, err);
    maxErrorAbs = Math.max(maxErrorAbs, err * meshScale);
  } else {
    unique = S;
    decPos = spos;
    decUV = suv0;
    decPosId = sPosIdArr;
    decTris = stri;
  }

  // 3) Compute normals on the decimated geometry, grouping by original position id so UV seams keep matching normals.
  const faceN = new Float32Array(decTris.length);
  for (let t = 0; t < decTris.length; t += 3) {
    const a = decTris[t], b = decTris[t + 1], c = decTris[t + 2];
    const ax = decPos[b * 3] - decPos[a * 3], ay = decPos[b * 3 + 1] - decPos[a * 3 + 1], az = decPos[b * 3 + 2] - decPos[a * 3 + 2];
    const bx = decPos[c * 3] - decPos[a * 3], by = decPos[c * 3 + 1] - decPos[a * 3 + 1], bz = decPos[c * 3 + 2] - decPos[a * 3 + 2];
    faceN[t] = ay * bz - az * by; faceN[t + 1] = az * bx - ax * bz; faceN[t + 2] = ax * by - ay * bx;
  }
  const posFaces = new Map();
  for (let t = 0; t < decTris.length; t += 3) {
    for (let k = 0; k < 3; k += 1) {
      const pid = decPosId[decTris[t + k]];
      let list = posFaces.get(pid);
      if (!list) { list = []; posFaces.set(pid, list); }
      list.push(t);
    }
  }
  const cosT = Math.cos((angleDeg * Math.PI) / 180);
  const outPos = [], outUV = [], outNrm = [];
  const outIdx = new Uint32Array(decTris.length);
  const vkey = new Map();
  let Vout = 0;
  for (let t = 0; t < decTris.length; t += 3) {
    const fx = faceN[t], fy = faceN[t + 1], fz = faceN[t + 2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    const fnx = fx / fl, fny = fy / fl, fnz = fz / fl;
    for (let k = 0; k < 3; k += 1) {
      const v = decTris[t + k];
      let nx = 0, ny = 0, nz = 0;
      if (normalMode === 'smooth') {
        for (const ft of posFaces.get(decPosId[v])) { nx += faceN[ft]; ny += faceN[ft + 1]; nz += faceN[ft + 2]; }
      } else {
        for (const ft of posFaces.get(decPosId[v])) {
          const gx = faceN[ft], gy = faceN[ft + 1], gz = faceN[ft + 2];
          const gl = Math.hypot(gx, gy, gz) || 1;
          if ((gx * fnx + gy * fny + gz * fnz) / gl >= cosT) { nx += gx; ny += gy; nz += gz; }
        }
      }
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const key = `${v}|${Math.round(nx * 10000)}|${Math.round(ny * 10000)}|${Math.round(nz * 10000)}`;
      let ni = vkey.get(key);
      if (ni === undefined) {
        ni = Vout++; vkey.set(key, ni);
        outPos.push(decPos[v * 3], decPos[v * 3 + 1], decPos[v * 3 + 2]);
        if (hasUV) outUV.push(decUV[v * 2], decUV[v * 2 + 1]);
        outNrm.push(nx, ny, nz);
      }
      outIdx[t + k] = ni;
    }
  }
  const finalPos = new Float32Array(outPos);
  const finalNrm = new Float32Array(outNrm);
  const posAccNew = doc.createAccessor('POSITION').setType('VEC3').setArray(finalPos);
  const nrmAccNew = doc.createAccessor('NORMAL').setType('VEC3').setArray(finalNrm);
  const idxAccNew = doc.createAccessor('indices').setType('SCALAR').setArray(outIdx);
  prim.setAttribute('POSITION', posAccNew).setAttribute('NORMAL', nrmAccNew).setIndices(idxAccNew);
  if (hasUV) {
    const finalUV = new Float32Array(outUV);
    const uvAccNew = doc.createAccessor('TEXCOORD_0').setType('VEC2').setArray(finalUV);
    prim.setAttribute('TEXCOORD_0', uvAccNew);
  }
  totalOutTris += outIdx.length / 3;
  totalOutVerts += Vout;
}

// 4) Drop orphaned source accessors, then quantize + meshopt level high.
await doc.transform(prune({ keepSolidTextures: true }), meshopt({ encoder: MeshoptEncoder, level }));
const outBytes = await io.writeBinary(doc);
writeFileSync(out, outBytes);
const report = {
  src, out, targetTris, triangles: totalOutTris, vertices: totalOutVerts,
  meshes: primitives.length, materials: root.listMaterials().length, textures: root.listTextures().length,
  simplificationErrorRel: maxErrorRel, simplificationErrorAbs: maxErrorAbs,
  normalMode, angleDeg, uvWeight, meshoptLevel: level,
  bytes: outBytes.length, gzipBytes: gzipSync(outBytes, { level: 9 }).length,
  sha256: sha256(outBytes), srcSha256: sha256(srcBytes),
};
if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
