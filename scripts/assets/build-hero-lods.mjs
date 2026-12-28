// Authoring-side hero LOD generator for TowerRPG A5 step 1.
// Merge-by-position + UV-seam-preserving meshoptimizer decimation + crease normals + meshopt GLB export.
//
// Toolchain (matches manifest in public/assets/manifest.json):
//   Node.js v20.20.2
//   @gltf-transform/core 4.5.1, @gltf-transform/extensions 4.5.1, @gltf-transform/functions 4.5.1
//   meshoptimizer 1.3.0
//   npm install --no-save --package-lock=false @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 @gltf-transform/functions@4.5.1 meshoptimizer@1.3.0
//
// Usage:
//   node scripts/assets/build-hero-lods.mjs public/assets/hero_fighter_textured.glb \
//     public/assets/hero_fighter.lod0.meshopt.glb 78000 --normal=crease --angle=60 --uvweight=0.05 --level=high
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
if (!src || !out || !Number.isFinite(targetTris)) { console.error('usage: make-lod.mjs <src.glb> <out.glb> <targetTris> [options]'); process.exit(2); }

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const srcBytes = readFileSync(src);
const doc = await io.read(src);
const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
const P0 = prim.getAttribute('POSITION').getArray();
const T0 = prim.getAttribute('TEXCOORD_0').getArray();
const I0 = prim.getIndices().getArray();
const V = P0.length / 3;

// 1) Merge by exact POSITION, preserving UV seams by splitting vertices per (position, uv).
const posKey = new Map(); const cornerPos = new Uint32Array(V); let U = 0;
for (let i = 0; i < V; i++) { const k = `${P0[i*3]}|${P0[i*3+1]}|${P0[i*3+2]}`; let id = posKey.get(k); if (id === undefined) { id = U++; posKey.set(k, id); } cornerPos[i] = id; }
const splitKey = new Map(); const cornerSplit = new Uint32Array(V); let S = 0;
const sp = [], su = [], sPosId = [];
for (let i = 0; i < V; i++) { const k = `${cornerPos[i]}|${T0[i*2]}|${T0[i*2+1]}`; let id = splitKey.get(k); if (id === undefined) { id = S++; splitKey.set(k, id); sp.push(P0[i*3], P0[i*3+1], P0[i*3+2]); su.push(T0[i*2], T0[i*2+1]); sPosId.push(cornerPos[i]); } cornerSplit[i] = id; }
const spos = new Float32Array(sp), suv0 = new Float32Array(su), sPosIdArr = new Uint32Array(sPosId);
const stri = new Uint32Array(I0.length); for (let i = 0; i < I0.length; i++) stri[i] = cornerSplit[I0[i]];

// 2) Decimate split topology with permissive seam-safe simplification + UV attribute guidance.
const weights = [uvWeight, uvWeight];
const meshScale = MeshoptSimplifier.getScale(spos, 3);
const [rawIdx, err] = MeshoptSimplifier.simplifyWithAttributes(stri, spos, 3, suv0, 2, weights, null, targetTris * 3, 1.0, ['Permissive']);
const [remap, unique] = MeshoptSimplifier.compactMesh(rawIdx);
const oldForNew = new Int32Array(unique).fill(-1);
for (let old = 0; old < remap.length; old++) { const ni = remap[old]; if (ni !== 0xffffffff && ni < unique && oldForNew[ni] === -1) oldForNew[ni] = old; }
const decPos = new Float32Array(unique * 3), decUV = new Float32Array(unique * 2), decPosId = new Uint32Array(unique);
for (let n = 0; n < unique; n++) { const old = oldForNew[n]; if (old < 0) throw new Error('unmapped vertex'); decPos[n*3] = spos[old*3]; decPos[n*3+1] = spos[old*3+1]; decPos[n*3+2] = spos[old*3+2]; decUV[n*2] = suv0[old*2]; decUV[n*2+1] = suv0[old*2+1]; decPosId[n] = sPosIdArr[old]; }
const decTris = rawIdx; // compacted in place
if (decTris.length !== targetTris * 3) console.error(`warning: got ${decTris.length/3} tris (target ${targetTris})`);

// 3) Compute normals on the decimated geometry. Face normals are area-weighted; grouping is by original position id so UV seams keep matching normals.
const faceN = new Float32Array(decTris.length); // one VEC3 per triangle
for (let t = 0; t < decTris.length; t += 3) {
  const a = decTris[t], b = decTris[t+1], c = decTris[t+2];
  const ax = decPos[b*3] - decPos[a*3], ay = decPos[b*3+1] - decPos[a*3+1], az = decPos[b*3+2] - decPos[a*3+2];
  const bx = decPos[c*3] - decPos[a*3], by = decPos[c*3+1] - decPos[a*3+1], bz = decPos[c*3+2] - decPos[a*3+2];
  const nx = ay*bz - az*by, ny = az*bx - ax*bz, nz = ax*by - ay*bx;
  faceN[t] = nx; faceN[t+1] = ny; faceN[t+2] = nz;
}
// per-position incident faces
const posFaces = new Map();
for (let t = 0; t < decTris.length; t += 3) { for (let k = 0; k < 3; k++) { const pid = decPosId[decTris[t+k]]; let l = posFaces.get(pid); if (!l) { l = []; posFaces.set(pid, l); } l.push(t); } }
const cosT = Math.cos(angleDeg * Math.PI / 180);
const outPos = [], outUV = [], outNrm = [], outIdx = new Uint32Array(decTris.length);
const vkey = new Map(); let Vout = 0;
for (let t = 0; t < decTris.length; t += 3) {
  const fx = faceN[t], fy = faceN[t+1], fz = faceN[t+2]; const fl = Math.hypot(fx, fy, fz) || 1; const fnx = fx/fl, fny = fy/fl, fnz = fz/fl;
  for (let k = 0; k < 3; k++) {
    const v = decTris[t+k];
    let nx, ny, nz;
    if (normalMode === 'smooth') {
      nx = 0; ny = 0; nz = 0;
      for (const ft of posFaces.get(decPosId[v])) { nx += faceN[ft]; ny += faceN[ft+1]; nz += faceN[ft+2]; }
    } else {
      nx = 0; ny = 0; nz = 0;
      for (const ft of posFaces.get(decPosId[v])) {
        const gx = faceN[ft], gy = faceN[ft+1], gz = faceN[ft+2]; const gl = Math.hypot(gx, gy, gz) || 1;
        const dot = (gx*fnx + gy*fny + gz*fnz) / gl;
        if (dot >= cosT) { nx += gx; ny += gy; nz += gz; }
      }
    }
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    // quantize normal key to 1e-4 to merge identical normals
    const key = `${v}|${Math.round(nx*10000)}|${Math.round(ny*10000)}|${Math.round(nz*10000)}`;
    let ni = vkey.get(key);
    if (ni === undefined) {
      ni = Vout++; vkey.set(key, ni);
      outPos.push(decPos[v*3], decPos[v*3+1], decPos[v*3+2]);
      outUV.push(decUV[v*2], decUV[v*2+1]);
      outNrm.push(nx, ny, nz);
    }
    outIdx[t+k] = ni;
  }
}
const finalPos = new Float32Array(outPos), finalUV = new Float32Array(outUV), finalNrm = new Float32Array(outNrm);

// 4) Replace geometry accessors in the document, preserving material, textures, node hierarchy.
const posAcc = doc.createAccessor('POSITION').setType('VEC3').setArray(finalPos);
const nrmAcc = doc.createAccessor('NORMAL').setType('VEC3').setArray(finalNrm);
const uvAcc = doc.createAccessor('TEXCOORD_0').setType('VEC2').setArray(finalUV);
const idxAcc = doc.createAccessor('indices').setType('SCALAR').setArray(outIdx);
const oldAttrs = prim.listAttributes().slice();
const oldIndices = prim.getIndices();
prim.setAttribute('POSITION', posAcc).setAttribute('NORMAL', nrmAcc).setAttribute('TEXCOORD_0', uvAcc).setIndices(idxAcc);
for (const a of oldAttrs) { if (a !== posAcc && a !== nrmAcc && a !== uvAcc) a.dispose(); }
if (oldIndices && oldIndices !== idxAcc) oldIndices.dispose();
await doc.transform(prune({ keepSolidTextures: true }), meshopt({ encoder: MeshoptEncoder, level }));
const outBytes = await io.writeBinary(doc);
writeFileSync(out, outBytes);
const report = {
  src, out, targetTris, triangles: outIdx.length / 3, vertices: Vout,
  decimatedVerts: unique, mergedPositions: U, splitVertsBeforeDecimation: S,
  uvWeight, meshScale, simplificationErrorRel: err, simplificationErrorAbs: err * meshScale,
  normalMode, angleDeg, meshoptLevel: level,
  bytes: outBytes.length, gzipBytes: gzipSync(outBytes, { level: 9 }).length,
  sha256: sha256(outBytes), srcSha256: sha256(srcBytes),
};
if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
