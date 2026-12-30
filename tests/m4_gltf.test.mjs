import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine, BS_ERR_UNSUPPORTED } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

function buildGlb({ interpolation = "LINEAR", path = "translation", withSkin = true, withMorph = true } = {}) {
  const pos = new Float32Array([-1, 0, 0, 1, 0, 0, -1, 2, 0, 1, 2, 0]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const idx = new Uint16Array([0, 1, 2, 1, 3, 2]);
  const joints = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const delta = new Float32Array([0, 0.5, 0, 0, 0.5, 0, 0, 0.5, 0, 0, 0.5, 0]);
  const times = new Float32Array([0, 1]);
  const cubic = interpolation === "CUBICSPLINE";
  const trans = cubic
    ? new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 1, 0, 0, 0, 0])
    : new Float32Array([0, 0, 0, 0, 1, 0]);
  const wout = new Float32Array([0, 1]);
  const ibm = new Float32Array(16);
  ibm[0] = 1; ibm[5] = 1; ibm[10] = 1; ibm[15] = 1;
  const rotq = cubic
    ? new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.70710678, 0, 0.70710678, 0, 0, 0, 0])
    : new Float32Array([0, 0, 0, 1, 0, 0.70710678, 0, 0.70710678]);

  const chunks = [pos, nrm, idx, joints, weights, delta, times, path === "rotation" ? rotq : trans, wout, ibm];
  const views = [];
  const accessors = [];
  let off = 0;
  const pad = (n) => (n + 3) & ~3;
  const binParts = [];
  const comps = [5126, 5126, 5123, 5121, 5126, 5126, 5126, 5126, 5126, 5126];
  const types = ["VEC3", "VEC3", "SCALAR", "VEC4", "VEC4", "VEC3", "SCALAR", path === "rotation" ? "VEC4" : "VEC3", "SCALAR", "MAT4"];
  const counts = [4, 4, 6, 4, 4, 4, 2, cubic ? 6 : 2, 2, 1];
  for (let i = 0; i < chunks.length; i++) {
    const bytes = new Uint8Array(chunks[i].buffer);
    views.push({ buffer: 0, byteOffset: off, byteLength: bytes.length });
    accessors.push({ bufferView: i, componentType: comps[i], count: counts[i], type: types[i] });
    binParts.push(bytes);
    off = pad(off + bytes.length);
  }
  const bin = new Uint8Array(off);
  let at = 0;
  for (const part of binParts) {
    bin.set(part, at);
    at = pad(at + part.length);
  }

  const attributes = { POSITION: 0, NORMAL: 1 };
  if (withSkin) { attributes.JOINTS_0 = 3; attributes.WEIGHTS_0 = 4; }
  const prim = { attributes, indices: 2 };
  if (withMorph) prim.targets = [{ POSITION: 5 }];
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [1] }],
    nodes: [
      { name: "joint", translation: [0, 0, 0] },
      { name: "mesh", mesh: 0, children: [0], weights: withMorph ? [0.5] : undefined, skin: withSkin ? 0 : undefined },
    ],
    meshes: [{ primitives: [prim] }],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  if (withSkin) json.skins = [{ joints: [0], inverseBindMatrices: 9 }];
  json.animations = [{
    samplers: [
      { input: 6, output: 7, interpolation },
      { input: 6, output: 8, interpolation: "STEP" },
    ],
    channels: [
      { sampler: 0, target: { node: 0, path } },
      { sampler: 1, target: { node: 1, path: "weights" } },
    ],
  }];
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = pad(jsonBytes.length);
  const total = 12 + 8 + jsonPad + 8 + bin.length;
  const glb = new Uint8Array(total);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.fill(0x20, 20, 20 + jsonPad);
  glb.set(jsonBytes, 20);
  const binStart = 20 + jsonPad;
  dv.setUint32(binStart, bin.length, true);
  dv.setUint32(binStart + 4, 0x004e4942, true);
  glb.set(bin, binStart + 8);
  return glb;
}

test("m4 gltf imports skins / morphs / animations", () => {
  const e = fresh();
  e.sceneClear();
  const rc = e.gltfImport(buildGlb());
  assert.ok(rc > 0, `import rc=${rc}`);
  assert.equal(e.skinCount(), 1);
  assert.equal(e.morphCount(), 1);
  assert.equal(e.animClipCount(), 2);
  assert.equal(e.animPlayerCount(), 2);
  const mesh = 0;
  assert.equal(e.meshSkin(mesh), 0);
  assert.equal(e.meshMorphCount(mesh), 1);
  const skinEnt = 0;
  const w = e.entityMorphWeights(skinEnt);
  assert.ok(Math.abs(w[0] - 0.5) < 1e-5, `node weights w0=${w[0]}`);
  const sr = e.meshSkinRead(mesh);
  assert.equal(sr.weights[0], 1);
  const pi = e.animPlayerInfo(0);
  assert.equal(pi.clip, 0);
  e.animSetTime(0, 0.5);
  e.animUpdate(0);
  const trs = e.entityRead(1);
  assert.ok(Math.abs(trs[9] - 0.5) < 1e-4, `joint y=${trs[9]}`);
  const pal = e.skinPalette(0);
  assert.ok(Math.abs(pal[13] - 0.5) < 1e-4, `palette ty=${pal[13]}`);
  const frame = e.buildFrameView(64, 64, false);
  const ib = frame[100] | 0;
  let found = -1;
  for (let i = 0; i < frame[101]; i++) {
    const o = ib + i * 32;
    if (frame[o + 21] === 1) found = o;
  }
  assert.ok(found >= 0, "skinned instance present");
  assert.equal(frame[found + 23], mesh + 1);
});

test("m4 gltf imports CUBICSPLINE channels (Hermite)", () => {
  const e = fresh();
  e.sceneClear();
  const rc = e.gltfImport(buildGlb({ interpolation: "CUBICSPLINE", withSkin: false, withMorph: false }));
  assert.ok(rc > 0, `rc=${rc}`);
  const info = e.animClipInfo(0);
  assert.equal(info.interp, 2);
  // node0 (joint) -> entity index 1
  const ent = 1;
  e.animSetTime(0, 0.5);
  e.animUpdate(0);
  const trs = e.entityRead(ent);
  const a = 0.5, a2 = a * a, a3 = a2 * a;
  const h00 = 2 * a3 - 3 * a2 + 1, h10 = a3 - 2 * a2 + a, h01 = -2 * a3 + 3 * a2, h11 = a3 - a2;
  // val0.y=0, val1.y=1, out0.y=0, in1.y=4, dt=1
  const expY = h00 * 0 + h10 * 1 * 0 + h01 * 1 + h11 * 1 * 4;
  assert.ok(Math.abs(trs[9] - expY) < 1e-3, `cubic y=${trs[9]} exp=${expY}`);
});

test("m4 gltf rotation channel drives entity quaternion (slerp)", () => {
  const e = fresh();
  e.sceneClear();
  const rc = e.gltfImport(buildGlb({ path: "rotation", withSkin: false, withMorph: false }));
  assert.ok(rc > 0, `rc=${rc}`);
  const info = e.animClipInfo(0);
  assert.equal(info.kind, 2);
  // node0 (joint) is applied second => entity index 1
  const ent = 1;
  e.animSetTime(0, 0.5);
  e.animUpdate(0);
  const q = e.entityRead(ent);
  // halfway slerp between identity and 90deg about Y -> ~45deg => y=sin(22.5)=0.38268
  assert.ok(Math.abs(q[12] - 0.38268343) < 1e-3, `quat y=${q[12]}`);
  assert.ok(Math.abs(q[14] - 0.92387953) < 1e-3, `quat w=${q[14]}`);
});

test("m4 gltf without skin / morph still imports animation", () => {
  const e = fresh();
  e.sceneClear();
  const rc = e.gltfImport(buildGlb({ withSkin: false, withMorph: false }));
  assert.ok(rc > 0, `import rc=${rc}`);
  assert.equal(e.skinCount(), 0);
  assert.equal(e.morphCount(), 0);
  assert.equal(e.animClipCount(), 2);
});