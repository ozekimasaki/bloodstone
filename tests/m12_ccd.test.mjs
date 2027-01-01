// M12b: entity 速度 API と CCD（トンネリング防止）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});

const MAT64 = new Float32Array(64);

function makeWorld() {
  const e = new Engine(instance);
  e.sceneClear();
  e.sceneDefault();
  return e;
}

function addStaticBox(e, x, y, z, hx, hy, hz) {
  const mesh = e.meshAddPrimitive(1, 0, 0, "ccd-box");
  const mat = e.materialAdd(MAT64, "ccd-mat");
  const ent = e.entityAdd(mesh, mat);
  assert.equal(e.entitySetTransform(ent, new Float32Array([x, y, z, 0, 0, 0, 1, hx, hy, hz])), 0);
  assert.equal(e.entitySetFlags(ent, true, false), 0);
  assert.equal(e.entitySetBody(ent, new Float32Array([0, 1, 0, hx, hy, hz, 0, 0, 0.6, 0, 0, 0, 0, 0, 0, 0])), 0);
  return ent;
}

function addSphereBody(e, x, y, z, r, kind) {
  const mesh = e.meshAddPrimitive(2, 0, 0, "ccd-sph");
  const mat = e.materialAdd(MAT64, "ccd-mat2");
  const ent = e.entityAdd(mesh, mat);
  assert.equal(e.entitySetTransform(ent, new Float32Array([x, y, z, 0, 0, 0, 1, r, r, r])), 0);
  assert.equal(e.entitySetFlags(ent, true, false), 0);
  assert.equal(e.entitySetBody(ent, new Float32Array([kind, 0, r, 0, 0, 0, 1, 0, 0.9, 0, 0, 0, 0, 0, 0, 0])), 0);
  return ent;
}

test("m12 velocity API: set/read roundtrip とエラーコード", () => {
  const e = makeWorld();
  const ball = addSphereBody(e, 0, 40, 0, 0.15, 1);
  const wall = addStaticBox(e, 0, 2, 0, 2, 0.05, 2);
  assert.equal(e.entitySetVelocity(ball, 0, 120, -30), 0);
  assert.deepEqual(Array.from(e.entityReadVelocity(ball)), [0, 120, -30]);
  assert.equal(e.entitySetVelocity(ball, NaN, 0, 0), -4);
  assert.equal(e.entitySetVelocity(wall, 0, 5, 0), -7); // 静的ボディは速度を持てない
  const orphan = e.entityAdd(e.meshAddPrimitive(1, 0, 0, "ccd-plain"), 0);
  assert.equal(e.entitySetVelocity(orphan, 0, 1, 0), -7);
  assert.equal(e.entitySetVelocity(-1, 0, 1, 0), -4);
  const v = e.entityReadVelocity(ball);
  assert.equal(v.length, 3);
});

test("m12 CCD: 高速球が薄い箱を抜きけない（速度 API 駆動）", () => {
  const e = makeWorld();
  e.setGravity(0, 0, 0);
  const ball = addSphereBody(e, 0, 40, 0, 0.15, 1);
  addStaticBox(e, 0, 2, 0, 2, 0.05, 2);
  assert.equal(e.entitySetVelocity(ball, 0, -160, 0), 0);
  let minY = Infinity;
  for (let i = 0; i < 240; i++) {
    e.physicsStepOnce();
    const y = e.entityRead(ball)[9];
    if (y < minY) minY = y;
  }
  const y = e.entityRead(ball)[9];
  assert.ok(minY > 1.9, `CCD 失敗: 球が床板より下まで抜けた (min y=${minY})`);
  assert.ok(y > 2.0 && y < 2.5, `静止位置が板上にない (y=${y})`);
});

test("m12 CCD: 高速球が平面を貫通しない", () => {
  const e = makeWorld();
  e.setGravity(0, -40, 0);
  const ground = e.meshAddPrimitive(0, 0, 0, "ccd-plane");
  const mat = e.materialAdd(MAT64, "ccd-gmat");
  const g = e.entityAdd(ground, mat);
  assert.equal(e.entitySetTransform(g, new Float32Array([0, 0, 0, 0, 0, 0, 1, 10, 1, 10])), 0);
  assert.equal(e.entitySetFlags(g, true, false), 0);
  assert.equal(e.entitySetBody(g, new Float32Array([0, 2, 0, 0, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 0, 0, 0])), 0);
  const ball = addSphereBody(e, 0, 60, 0, 0.15, 1);
  assert.equal(e.entitySetVelocity(ball, 0, -300, 0), 0);
  let minY = Infinity;
  for (let i = 0; i < 400; i++) {
    e.physicsStepOnce();
    const y = e.entityRead(ball)[9];
    if (y < minY) minY = y;
  }
  const y = e.entityRead(ball)[9];
  assert.ok(minY > -0.05, `平面を貫通した (min y=${minY})`);
  assert.ok(y > 0.0 && y < 0.5, `静止位置が平面にない (y=${y})`);
});

test("m12 CCD: 低速な通常接触は従来動作（板上で静止）", () => {
  const e = makeWorld();
  e.setGravity(0, -20, 0);
  const ball = addSphereBody(e, 0, 4, 0, 0.15, 1);
  addStaticBox(e, 0, 2, 0, 2, 0.05, 2);
  for (let i = 0; i < 360; i++) e.physicsStepOnce();
  const y = e.entityRead(ball)[9];
  assert.ok(y > 2.0 && y < 2.5, `低速落下が板上で静止しない (y=${y})`);
});
