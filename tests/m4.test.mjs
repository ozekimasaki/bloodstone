import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

test("m4 clip sampling STEP/LINEAR and mixer crossfade", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const ent = e.entityAdd(e.meshAddPrimitive(2, 0, 0, "m4"), e.materialFind("default"));
  e.entitySetTransform(ent, new Float32Array([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]));
  const keys = new Float32Array([0, 0, 0, 0, 1, 1, 10, 0, 0, 1]);
  const clip = e.animClipAdd(0, 1, ent, keys, 2);
  assert.equal(clip, 0);
  const pl = e.animPlay(clip, 0);
  assert.equal(pl, 0);
  e.animSetTime(pl, 0.5);
  e.animUpdate(0);
  let trs = e.entityRead(ent);
  assert.ok(Math.abs(trs[8] - 5) < 1e-4, `linear x=${trs[8]}`);
  const clipS = e.animClipAdd(0, 0, ent, keys, 2);
  const plS = e.animPlay(clipS, 0);
  e.animSetTime(plS, 0.5);
  e.animUpdate(0);
  trs = e.entityRead(ent);
  assert.ok(Math.abs(trs[8] - 0) < 1e-4, `step x=${trs[8]}`);
  e.animStop(plS);
  e.animCrossfade(pl, clipS, 0.5);
  e.animSetTime(pl, 0.5);
  e.animUpdate(0);
  trs = e.entityRead(ent);
  assert.ok(Math.abs(trs[8] - 2.5) < 1e-4, `crossfade x=${trs[8]}`);
  assert.equal(e.animClipAdd(0, 3, ent, keys, 2), -4);
  assert.equal(e.animClipAdd(0, 1, ent, new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 2), -4);
});

test("m4 CUBICSPLINE core sampling + scene v8 roundtrip", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const ent = e.entityAdd(e.meshAddPrimitive(2, 0, 0, "m4c"), e.materialFind("default"));
  e.entitySetTransform(ent, new Float32Array([0, 0, 0, 0, 0, 0, 1, 1, 1, 1]));
  // 13 floats/key: time, in0..3, val0..3, out0..3
  const keys = new Float32Array([
    0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 0, 0, 0,
    1, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0,
  ]);
  const clip = e.animClipAdd(0, 2, ent, keys, 2);
  assert.equal(clip, 0);
  const pl = e.animPlay(clip, 0);
  e.animSetTime(pl, 0.5);
  e.animUpdate(0);
  const trs = e.entityRead(ent);
  const a = 0.5, a2 = a * a, a3 = a2 * a;
  const h00 = 2 * a3 - 3 * a2 + 1, h10 = a3 - 2 * a2 + a, h01 = -2 * a3 + 3 * a2, h11 = a3 - a2;
  const expX = h00 * 0 + h10 * 1 * 3 + h01 * 2 + h11 * 1 * 1;
  assert.ok(Math.abs(trs[8] - expX) < 1e-4, `cubic x=${trs[8]} exp=${expX}`);
  assert.equal(e.animClipAdd(0, 2, ent, new Float32Array(10), 2), -5);
  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(json.version, 10);
  assert.equal(json.clips[0].interp, 2);
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  assert.equal(e2.animClipInfo(0).interp, 2);
  const pl2 = e2.animPlay(0, 0);
  e2.animSetTime(pl2, 0.5);
  e2.animUpdate(0);
  const trs2 = e2.entityRead(ent);
  assert.ok(Math.abs(trs2[8] - expX) < 1e-4, `cubic roundtrip x=${trs2[8]}`);
});

test("m4 rigid-body entities are not animated", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const ent = e.entityAdd(e.meshAddPrimitive(2, 0, 0, "m4b"), e.materialFind("default"));
  e.entitySetBody(ent, new Float32Array([1, 0, 0.5, 0, 0, 0, 1, 0.3, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]));
  const keys = new Float32Array([0, 5, 5, 5, 1, 1, 5, 5, 5, 1]);
  const clip = e.animClipAdd(0, 1, ent, keys, 2);
  const pl = e.animPlay(clip, 1);
  e.animSetTime(pl, 0.5);
  e.animUpdate(0);
  const trs = e.entityRead(ent);
  assert.ok(Math.abs(trs[8]) < 1e-4, `body x should stay 0, got ${trs[8]}`);
});

test("m4 kinematic bodies are animation-driven", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const ent = e.entityAdd(e.meshAddPrimitive(2, 0, 0, "m4k"), e.materialFind("default"));
  e.entitySetBody(ent, new Float32Array([2, 0, 0.5, 0, 0, 0, 1, 0.3, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]));
  const keys = new Float32Array([0, 0, 0, 0, 1, 1, 5, 0, 0, 1]);
  const clip = e.animClipAdd(0, 1, ent, keys, 2);
  assert.ok(clip >= 0);
  const pl = e.animPlay(clip, 1);
  e.animSetTime(pl, 0.5);
  e.animUpdate(0);
  const trs = e.entityRead(ent);
  assert.ok(Math.abs(trs[8] - 2.5) < 1e-4, `kinematic x=${trs[8]}`);
  const e2 = fresh();
  e2.sceneClear();
  e2.sceneDefault();
  const ent2 = e2.entityAdd(e2.meshAddPrimitive(2, 0, 0, "m4k2"), e2.materialFind("default"));
  e2.entitySetBody(ent2, new Float32Array([2, 0, 0.5, 0, 0, 0, 1, 0.3, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]));
  const clip2 = e2.animClipAdd(0, 1, ent2, keys, 2);
  const pl2 = e2.animPlay(clip2, 1);
  e2.animSetTime(pl2, 0.5);
  e2.animUpdate(0);
  const trs2 = e2.entityRead(ent2);
  assert.ok(Object.is(trs2[8], trs[8]), "kinematic animation deterministic");
});

test("m4 skin palette = jointWorld x inverseBind", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "m4skin");
  const joint = e.entityAdd(e.meshAddPrimitive(1, 0, 0, "joint"), e.materialFind("default"));
  e.entitySetTransform(joint, new Float32Array([2, 0, 0, 0, 0, 0, 1, 1, 1, 1]));
  const skinEnt = e.entityAdd(mesh, e.materialFind("default"));
  const skin = e.skinAdd(mesh, 1);
  assert.equal(skin, 0);
  const ibm = new Float32Array(16);
  ibm[0] = 1; ibm[5] = 1; ibm[10] = 1; ibm[15] = 1; ibm[12] = -2;
  assert.equal(e.skinSetJoint(skin, 0, -1, joint, ibm), 0);
  const pal = e.skinPalette(skin);
  assert.ok(Math.abs(pal[12] - 0) < 1e-4, `palette tx=${pal[12]}`);
  const n = e.meshInfo(mesh).vertexCount;
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) weights[i * 4] = 1;
  assert.equal(e.meshSetSkinAttrs(mesh, joints, weights), 0);
  const read = e.meshSkinRead(mesh);
  assert.equal(read.weights[0], 1);
  assert.equal(e.meshSkin(mesh), 0);
  const frame = e.buildFrameView(64, 64, false);
  const ib = frame[100] | 0;
  let found = -1;
  for (let i = 0; i < frame[101]; i++) {
    const o = ib + i * 32;
    if (frame[o + 17] === mesh) found = o;
  }
  assert.ok(found >= 0);
  assert.equal(frame[found + 21], 1);
});

test("m4 morph targets and per-entity weights", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "m4morph");
  const n = e.meshInfo(mesh).vertexCount;
  const deltas = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) deltas[i * 6] = 0.5;
  const t0 = e.morphAdd(mesh, n, deltas);
  assert.equal(t0, 0);
  assert.equal(e.meshMorphCount(mesh), 1);
  const ent = e.entityAdd(mesh, e.materialFind("default"));
  assert.equal(e.entitySetMorphWeights(ent, new Float32Array([0.5, 0, 0, 0, 0, 0, 0, 0])), 0);
  const w = e.entityMorphWeights(ent);
  assert.equal(w[0], 0.5);
  const frame = e.buildFrameView(64, 64, false);
  const ib = frame[100] | 0;
  let found = -1;
  for (let i = 0; i < frame[101]; i++) {
    const o = ib + i * 32;
    if (frame[o + 17] === mesh) found = o;
  }
  assert.equal(frame[found + 23], mesh + 1);
  for (let i = 0; i < 7; i++) assert.ok(e.morphAdd(mesh, n, deltas) >= 0);
  assert.equal(e.morphAdd(mesh, n, deltas), -3);
});

test("m4 bscene v5 roundtrip keeps clips / players / skins / morphs", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "m4rt");
  const ent = e.entityAdd(mesh, e.materialFind("default"));
  const keys = new Float32Array([0, 0, 0, 0, 1, 1, 10, 0, 0, 1]);
  const clip = e.animClipAdd(0, 1, ent, keys, 2);
  const pl = e.animPlay(clip, 1);
  e.animSetTime(pl, 0.25);
  const joint = e.entityAdd(e.meshAddPrimitive(1, 0, 0, "j"), e.materialFind("default"));
  const skin = e.skinAdd(mesh, 1);
  const ibm = new Float32Array(16);
  ibm[0] = 1; ibm[5] = 1; ibm[10] = 1; ibm[15] = 1;
  e.skinSetJoint(skin, 0, -1, joint, ibm);
  const n = e.meshInfo(mesh).vertexCount;
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) weights[i * 4] = 1;
  e.meshSetSkinAttrs(mesh, joints, weights);
  const deltas = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) deltas[i * 6] = 0.25;
  e.morphAdd(mesh, n, deltas);
  e.entitySetMorphWeights(ent, new Float32Array([0.75, 0, 0, 0, 0, 0, 0, 0]));
  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(json.version, 10);
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  assert.equal(e2.animClipCount(), 1);
  assert.equal(e2.animPlayerCount(), 1);
  assert.equal(e2.skinCount(), 1);
  assert.equal(e2.morphCount(), 1);
  const info = e2.animClipInfo(0);
  assert.equal(info.keyCount, 2);
  const k2 = e2.animClipKeys(0);
  assert.equal(k2[5], 1);
  const pi = e2.animPlayerInfo(0);
  assert.ok(Math.abs(pi.time - 0.25) < 1e-5);
  const w2 = e2.entityMorphWeights(ent);
  assert.ok(Math.abs(w2[0] - 0.75) < 1e-5);
  const pal = e2.skinPalette(0);
  assert.ok(Math.abs(pal[0] - 1) < 1e-5);
});
test("m4 clip_sample binary search handles 16384 keys and boundary times", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const ent = e.entityAdd(e.meshAddPrimitive(2, 0, 0, "m4big"), e.materialFind("default"));
  const N = 16384;
  const keys = new Float32Array(N * 5);
  for (let i = 0; i < N; i++) {
    keys[i * 5] = i * 0.01;
    keys[i * 5 + 1] = i;
    keys[i * 5 + 2] = 0;
    keys[i * 5 + 3] = 0;
    keys[i * 5 + 4] = 1;
  }
  const clip = e.animClipAdd(0, 1, ent, keys, N);
  assert.equal(clip, 0);
  const pl = e.animPlay(clip, 0);
  const at = (t) => {
    e.animSetTime(pl, t);
    e.animUpdate(0);
    return e.entityRead(ent)[8];
  };
  assert.ok(Math.abs(at(0) - 0) < 1e-3, "first key");
  assert.ok(Math.abs(at(163.83) - 16383) < 1e-2, "last key");
  assert.ok(Math.abs(at(81.925) - 8192.5) < 1e-2, "mid interval");
  assert.ok(Math.abs(at(0.005) - 0.5) < 1e-3, "first interval");
  assert.ok(Math.abs(at(200) - 16383) < 1e-2, "past end clamps");
  const players = [pl];
  for (let i = 1; i < 64; i++) players.push(e.animPlay(clip, 0));
  const t0 = performance.now();
  for (let i = 0; i < 100; i++) {
    for (const p of players) e.animSetTime(p, (i % 16383) * 0.01 + 0.005);
    e.animUpdate(0);
  }
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `64 players x 16384 keys x 100 updates took ${ms}ms`);
});
