import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

test("m15 16384-instance capacity, overflow and cull determinism (ABI 17)", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(1, 0, 0, "i16k");
  const mat = e.materialFind("default");
  const ins = e.instancerAdd(mesh, mat, 16384);
  assert.equal(ins, 0);
  // pool is full at 16384 -> one more overflows
  assert.equal(e.instancerAdd(mesh, mat, 1), -3);
  const m = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  for (let i = 0; i < 16384; i++) e.instancerSetMatrix(ins, i, m);
  // cull off: all 16384 emitted
  e.cullSetMode(0);
  const f1 = e.buildFrameView(64, 64, false);
  assert.equal(f1[107], 16384, "matrix count off");
  assert.equal(f1[123], 16384, "extras count off");
  assert.equal(f1[125], 1, "drawcmd count");
  assert.equal(f1[393217], 16384, "drawcmd instanceCount");
  // determinism: repeated build byte-identical over the compacted batch matrices
  const f2 = e.buildFrameView(64, 64, false);
  const n = 16384 * 16;
  assert.deepEqual(
    Array.from(f1.subarray(131072, 131072 + n)),
    Array.from(f2.subarray(131072, 131072 + n)),
  );
  // cull on: identity instances at origin stay visible (camera targets origin)
  e.cullSetMode(1);
  const f3 = e.buildFrameView(64, 64, false);
  const st = e.cullStats();
  assert.equal(st[1] + st[2], 16384, "visible + culled == total");
  assert.equal(f3[107], st[1], "frame matrix count == visible");
  assert.ok(st[1] > 0, "origin instances visible");
});

test("m15 16k stress scene generator round-trips through .bscene", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(1, 0, 0, "rt16k");
  const ins = e.instancerAdd(mesh, e.materialFind("default"), 16384);
  let s = 0x9e3779b9 >>> 0;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const m = new Float32Array(16);
  for (let i = 0; i < 16384; i++) {
    const x = (rnd() - 0.5) * 200, y = (rnd() - 0.5) * 200, z = (rnd() - 0.5) * 200;
    m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
    e.instancerSetMatrix(ins, i, m);
  }
  const saved = e.sceneSave();
  assert.ok(saved.length > 1024 && saved.length <= 8388608, "scene within 8MiB");
  const e2 = fresh();
  assert.ok(e2.sceneLoad(saved) > 0);
  assert.equal(e2.instancerCount(), 1);
  const a = e.instancerMatrix(ins, 12345);
  const b = e2.instancerMatrix(ins, 12345);
  assert.deepEqual(Array.from(a), Array.from(b), "instance 12345 round-trips");
});