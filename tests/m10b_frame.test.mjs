// M10b frame groundwork: transmissive instance categorization (opaque -> transmissive -> transparent).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

const INSTANCE_OFFSET = 17280;

function matSpec({ transmission = 0, blend = false } = {}) {
  const s = new Float32Array(64);
  s[0] = 0; s[1] = 1; s[2] = 1; s[3] = 1; s[4] = 1;
  s[5] = 0; s[6] = 0.5;
  s[15] = blend ? 2 : 0;
  s[21] = 0.5; s[22] = 1; s[23] = 1;
  s[24] = 0; s[25] = 0; s[26] = 1; s[27] = 1;
  s[28] = 1; s[29] = 0; s[30] = 0; s[31] = 1;
  s[45] = 1.5; s[46] = 1; s[47] = 1; s[48] = 1; s[49] = 1;
  s[51] = transmission;
  return s;
}

test("frame splits opaque / transmissive / transparent with header counts", () => {
  const e = fresh();
  assert.equal(e.sceneClear(), 0);
  assert.equal(e.setViewport(800, 600), 0);
  const mOpaque = e.materialAdd(matSpec({}), "opaque");
  const mTrans = e.materialAdd(matSpec({ transmission: 0.9 }), "trans");
  const mBlend = e.materialAdd(matSpec({ blend: true }), "blend");
  assert.ok(mOpaque >= 0 && mTrans >= 0 && mBlend >= 0);
  const mesh = e.meshAddPrimitive(1, 0, 0, "box");
  const eO = e.entityAdd(mesh, mOpaque);
  const eT = e.entityAdd(mesh, mTrans);
  const eB = e.entityAdd(mesh, mBlend);
  assert.ok(eO >= 0 && eT >= 0 && eB >= 0);
  const cam = e.cameraAdd(1, 0xffff);
  assert.equal(e.cameraSetTransform(cam, 0, 0, 10, 0, 0, 0, 0.8, 0.1, 100, 16), 0);
  assert.equal(e.cameraSetActive(cam), 0);

  const f = e.buildFrameView(800, 600, 0);
  assert.equal(f[1], 3, "instance_count");
  assert.equal(f[80], 1, "opaque_count");
  assert.equal(f[81], 1, "transparent_count");
  assert.equal(f[92], 1, "transmissive_count");
  // order: opaque, transmissive, transparent
  assert.equal(f[INSTANCE_OFFSET + 16], mOpaque, "instance 0 material opaque");
  assert.equal(f[INSTANCE_OFFSET + 32 + 16], mTrans, "instance 1 material transmissive");
  assert.equal(f[INSTANCE_OFFSET + 64 + 16], mBlend, "instance 2 material blend");
});

test("frame without transmission keeps transmissive_count 0", () => {
  const e = fresh();
  assert.equal(e.demoBuild(), 0);
  const f = e.buildFrameView(800, 600, 0);
  assert.equal(f[92], 0, "demo has no transmissive instances");
  assert.equal(f[1], f[80] + f[81] + f[92], "counts sum to instance_count");
});