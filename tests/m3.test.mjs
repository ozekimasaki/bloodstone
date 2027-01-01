import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

test("m3 instancer frame batch = 1 draw for 1024 instances", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "inst");
  const mat = e.materialFind("default");
  const ins = e.instancerAdd(mesh, mat, 1024);
  assert.equal(ins, 0);
  for (let i = 0; i < 1024; i++) {
    const m = new Float32Array(16);
    m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
    m[12] = (i % 32) - 16; m[13] = 0.5; m[14] = Math.floor(i / 32) - 16;
    assert.equal(e.instancerSetMatrix(ins, i, m), 0);
  }
  e.instancerSetFlags(ins, 0xFFFF, true);
  // pool cap is 16384 (S1); 1024 used, so 15361 more overflows -> BS_ERR_CAPACITY
  assert.equal(e.instancerAdd(mesh, mat, 15361), -3);
  const frame = e.buildFrameView(64, 64, false);
  assert.equal(frame[105], 1);
  assert.equal(frame[107], 1024);
  const descBase = frame[104] | 0;
  assert.equal(frame[descBase + 2], 1024);
  assert.equal(frame[descBase + 4], 1);
  const matOff = frame[106] | 0;
  assert.equal(frame[matOff + 3 * 16 + 12], (3 % 32) - 16);
  const info = e.instancerRead(ins);
  assert.equal(info.count, 1024);
  assert.equal(info.cast, true);
  assert.equal(e.instancerSetCount(ins, 512), 0);
  const f2 = e.buildFrameView(64, 64, false);
  assert.equal(f2[107], 512);
});

test("m3 LOD selection by camera distance and shadow top level", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const near = e.meshAddPrimitive(2, 0, 0, "near");
  const far = e.meshAddPrimitive(1, 0, 0, "far");
  const set = e.lodAdd();
  assert.equal(e.lodSetLevel(set, 0, near, 0), 0);
  assert.equal(e.lodSetLevel(set, 1, far, 20), 0);
  const ent = e.entityAdd(near, e.materialFind("default"));
  e.entitySetTransform(ent, new Float32Array([0, 0.5, 0, 0, 0, 0, 1, 1, 1, 1]));
  e.entitySetLod(ent, set);
  e.entitySetFlags(ent, true, true);
  const frame = e.buildFrameView(64, 64, false);
  const instBase = frame[100] | 0;
  const instTotal = frame[101] | 0;
  let found = -1;
  for (let i = 0; i < instTotal; i++) {
    const off = instBase + i * 32;
    if (frame[off + 17] === near || frame[off + 17] === far) found = off;
  }
  assert.ok(found >= 0);
  // default camera distance ~13.5 < 20 -> near mesh; shadow word20 = top LOD (near)
  assert.equal(frame[found + 17], near);
  assert.equal(frame[found + 20], near);
  const pc = e.cameraAdd(1, 0xFFFF);
  e.cameraSetTransform(pc, 0, 0.5, 60, 0, 0.5, 0, 0.8, 0.1, 200, 16);
  e.cameraSetActive(pc);
  const f2 = e.buildFrameView(64, 64, false);
  let found2 = -1;
  for (let i = 0; i < f2[101]; i++) {
    const off = (f2[100] | 0) + i * 32;
    if (f2[off + 17] === near || f2[off + 17] === far) found2 = off;
  }
  assert.equal(f2[found2 + 17], far);
  assert.equal(f2[found2 + 20], near);
});

test("m3 particles deterministic xorshift and fixed step", () => {
  const run = () => {
    const e = fresh();
    e.sceneClear();
    e.sceneDefault();
    e.particleSeed(12345);
    e.particleSetSim([0, -9.81, 0], 0.2);
    e.particleEmit(64, [0, 3, 0], 1, 2, 2, 0.1, [1, 0.5, 0.2, 1]);
    e.setPaused(false);
    for (let i = 0; i < 60; i++) e.physicsStepOnce();
    const out = [];
    for (let i = 0; i < 4096; i++) {
      const p = e.particleRead(i);
      if (p) out.push([p.pos[0], p.pos[1], p.pos[2], p.lifeFrac]);
    }
    return out;
  };
  const a = run();
  const b = run();
  assert.ok(a.length > 0);
  assert.deepEqual(a, b);
});

test("m3 sprites / points / lines frame sections and capacity", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const s0 = e.spriteAdd([1, 2, 3], 0.5, 0.25, [1, 0, 0, 0.5], 0);
  assert.equal(s0, 0);
  const p0 = e.pointAdd([0, 1, 0], 0.2, [0, 1, 0, 1]);
  assert.equal(p0, 0);
  assert.equal(e.lineSet(new Float32Array([0, 0, 0, 1, 1, 1]), new Uint32Array([0xFFFFFFFF, 0xFF000000]), 2), 0);
  assert.equal(e.lineSet(new Float32Array([0, 0, 0]), new Uint32Array([0]), 1), -4);
  const frame = e.buildFrameView(64, 64, false);
  assert.equal(frame[109], 1);
  assert.equal(frame[111], 1);
  assert.equal(frame[113], 2);
  const sb = frame[108] | 0;
  assert.equal(frame[sb + 3], 0.5);
  const lb = frame[112] | 0;
  const bits = new Uint32Array(new Float32Array([frame[lb + 3]]).buffer);
  assert.equal(bits[0], 0xFFFFFFFF);
  assert.equal(e.spriteRemove(s0), 0);
  assert.equal(e.pointRemove(p0), 0);
  const f2 = e.buildFrameView(64, 64, false);
  assert.equal(f2[109], 0);
  assert.equal(f2[111], 0);
});

test("m3 render targets / post / camera bind roundtrip", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const rt = e.rendertargetAdd(320, 240, 4);
  assert.equal(rt, 0);
  assert.equal(e.rendertargetAdd(1, 1, 3), -4);
  assert.equal(e.cameraSetTarget(0, rt), 0);
  assert.equal(e.postAdd(0, 0, [1, 2.2, 1, 0, 0, 0]), 0);
  assert.equal(e.postAdd(3, 0, [0.3, 0.7, 0.3, 0, 0, 0]), 0);
  assert.equal(e.postAdd(9, 0, [0, 0, 0, 0, 0, 0]), -4);
  const saved = e.sceneSave();
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  assert.equal(e2.rendertargetCount(), 1);
  const info = e2.rendertargetInfo(0);
  assert.equal(info.width, 320);
  assert.equal(info.samples, 4);
  assert.equal(info.format, 0);
  assert.equal(info.depth, 0);
  assert.equal(e2.cameraTarget(0), 0);
  assert.equal(e2.postCount(), 2);
  const p0 = e2.postRead(0);
  assert.equal(p0.kind, 0);
  assert.ok(Math.abs(p0.params[1] - 2.2) < 1e-5);
  const frame = e2.buildFrameView(64, 64, false);
  assert.equal(frame[115], 1);
  assert.equal(frame[117], 2);
  assert.equal(frame[119], 8);
});

test("m3 rendertarget HDR format (RGBA16F / D32F) roundtrip + frame words", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const rt = e.rendertargetAddFmt(128, 96, 2, 1, 1);
  assert.equal(rt, 0);
  assert.equal(e.rendertargetAddFmt(64, 64, 1, 3, 0), -4);
  assert.equal(e.rendertargetAddFmt(64, 64, 1, 0, 2), -4);
  const info = e.rendertargetInfo(0);
  assert.equal(info.format, 1);
  assert.equal(info.depth, 1);
  assert.equal(info.samples, 2);
  e.cameraSetTarget(0, rt);
  const frame = e.buildFrameView(64, 64, false);
  assert.equal(frame[91], 1);
  const rtBase = frame[114];
  assert.equal(frame[rtBase + 4], 1);
  assert.equal(frame[rtBase + 5], 1);
  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(json.version, 12);
  assert.equal(json.rendertargets[0].format, 1);
  assert.equal(json.rendertargets[0].depth, 1);
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  const info2 = e2.rendertargetInfo(0);
  assert.equal(info2.format, 1);
  assert.equal(info2.depth, 1);
  const e3 = fresh();
  e3.sceneClear();
  e3.sceneDefault();
  e3.rendertargetAdd(64, 64, 1);
  const f3 = e3.buildFrameView(64, 64, false);
  assert.equal(f3[91], 0);
});

test("m3 bscene v4 roundtrip keeps instancers / lods / sprites / points / lines / particles", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "s");
  const mat = e.materialFind("default");
  const ins = e.instancerAdd(mesh, mat, 16);
  for (let i = 0; i < 16; i++) {
    const m = new Float32Array(16);
    m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1; m[12] = i * 0.5;
    e.instancerSetMatrix(ins, i, m);
  }
  e.instancerSetFlags(ins, 0xFFFF, true);
  const lod = e.lodAdd();
  e.lodSetLevel(lod, 0, mesh, 0);
  e.lodSetLevel(lod, 1, mesh, 30);
  e.entitySetLod(0, lod);
  e.spriteAdd([1, 2, 3], 0.5, 0.2, [1, 0, 0, 0.5], 0);
  e.pointAdd([0, 1, 0], 0.2, [0, 1, 0, 1]);
  e.lineSet(new Float32Array([0, 0, 0, 1, 1, 1]), new Uint32Array([0xFFFFFFFF, 0xFF000000]), 2);
  e.particleSeed(7);
  e.particleSetSim([0, -9, 0], 0.1);
  e.particleEmit(5, [0, 2, 0], 0.5, 1, 2, 0.1, [1, 1, 0, 1]);
  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(json.version, 12);
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  assert.equal(e2.instancerCount(), 1);
  assert.equal(e2.lodCount(), 1);
  assert.equal(e2.spriteCount(), 1);
  assert.equal(e2.pointCount(), 1);
  assert.equal(e2.lineCount(), 2);
  assert.equal(e2.particleCount(), 5);
  assert.equal(e2.entityLod(0), 0);
  const m3 = e2.instancerMatrix(ins, 3);
  assert.equal(m3[12], 1.5);
  const l = e2.lodRead(0);
  assert.equal(l.dists[1], 30);
});

test("m15 CPU frustum cull compacts off-screen instances deterministically (ABI 17)", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(1, 0, 0, "cull");
  const ins = e.instancerAdd(mesh, e.materialFind("default"), 4);
  const at = (x) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]);
  e.instancerSetMatrix(ins, 0, at(0));
  e.instancerSetMatrix(ins, 1, at(2));
  e.instancerSetMatrix(ins, 2, at(1000));
  e.instancerSetMatrix(ins, 3, at(-1000));
  // cull off: all 4 instances emitted
  e.cullSetMode(0);
  let f = e.buildFrameView(64, 64, false);
  assert.equal(f[107], 4);
  let st = e.cullStats();
  assert.equal(st[1], 4, "visible off");
  assert.equal(st[2], 0, "culled off");
  // cull on: the two far instances are culled, near ones kept
  e.cullSetMode(1);
  f = e.buildFrameView(64, 64, false);
  st = e.cullStats();
  assert.ok(st[2] >= 2, `culled=${st[2]}`);
  assert.equal(st[1] + st[2], 4);
  assert.equal(f[107], st[1], "frame matrix count == visible");
  assert.equal(f[123], st[1], "extras count == visible");
  // drawcmd populated (I35): box indexCount 36, instanceCount == visible, baseInstance 0
  assert.equal(f[125], 1, "drawcmd count");
  assert.equal(f[393216], 36, "drawcmd indexCount");
  assert.equal(f[393217], st[1], "drawcmd instanceCount");
  assert.equal(f[393220], 0, "drawcmd baseInstance");
  // determinism: repeated build is byte-identical over the compacted matrices
  const f2 = e.buildFrameView(64, 64, false);
  const n = st[1] * 16;
  assert.deepEqual(Array.from(f.subarray(131072, 131072 + n)), Array.from(f2.subarray(131072, 131072 + n)));
  assert.equal(e.cullSetMode(2), -4);
});