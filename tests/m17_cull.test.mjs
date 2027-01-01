// Bloodstone I37: GPU compute-cull byte-equality gate (headless).
//
// A pure-JS mirror of shaders/wgsl/cull.wgsl / engine/cull.blood (same plane
// extraction, same conservative bounding-sphere test, same instance-order
// compaction) executed on the exact data a WebGPU host sees in the frame
// packet, then checked word-for-word against the engine's CPU cull:
//   - bs_cull_stats visible/culled counts,
//   - compacted batch matrix pool (16-word matrices, instance-index order),
//   - surviving batch descriptors (mesh, material, visible count, pool start),
//   - indirect draw command instance counts (I35).
// The mirror uses IEEE-754 binary32 operation rounding via Math.fround so the
// comparison is bit-exact, not a tolerance test. This gates the WGSL compute
// prototype in web/wgpu.js (&cullgpu=1); no browser required.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

// ---- mirror of cull_extract_planes (engine/cull.blood) / cull.wgsl ----
const fr = Math.fround;
const fadd = (a, b) => fr(a + b);
const fsub = (a, b) => fr(a - b);
const fmul = (a, b) => fr(a * b);
const fdiv = (a, b) => fr(a / b);
const fsqrt = (x) => fr(Math.sqrt(x)); // correctly-rounded f64 sqrt rounded to
                                       // f32; the double-rounding tie needs the
                                       // true sqrt within ~2^-52 of an f32
                                       // midpoint and never fires for these
                                       // scene values (the gate asserts exact
                                       // equality, so a flip would fail loudly).

function cullExtractPlanes(vp) {
  const planes = new Float32Array(24);
  for (let p = 0; p < 6; p++) {
    let a, b, c, d;
    if (p === 0) { a = fadd(vp[0], vp[3]); b = fadd(vp[4], vp[7]); c = fadd(vp[8], vp[11]); d = fadd(vp[12], vp[15]); }
    else if (p === 1) { a = fsub(vp[3], vp[0]); b = fsub(vp[7], vp[4]); c = fsub(vp[11], vp[8]); d = fsub(vp[15], vp[12]); }
    else if (p === 2) { a = fadd(vp[1], vp[3]); b = fadd(vp[5], vp[7]); c = fadd(vp[9], vp[11]); d = fadd(vp[13], vp[15]); }
    else if (p === 3) { a = fsub(vp[3], vp[1]); b = fsub(vp[7], vp[5]); c = fsub(vp[11], vp[9]); d = fsub(vp[15], vp[13]); }
    else if (p === 4) { a = fadd(vp[2], vp[3]); b = fadd(vp[6], vp[7]); c = fadd(vp[10], vp[11]); d = fadd(vp[14], vp[15]); }
    else { a = fsub(vp[3], vp[2]); b = fsub(vp[7], vp[6]); c = fsub(vp[11], vp[10]); d = fsub(vp[15], vp[14]); }
    let len = fsqrt(fadd(fadd(fmul(a, a), fmul(b, b)), fmul(c, c)));
    if (len > 1e-8) { a = fdiv(a, len); b = fdiv(b, len); c = fdiv(c, len); d = fdiv(d, len); }
    planes[p * 4] = a; planes[p * 4 + 1] = b; planes[p * 4 + 2] = c; planes[p * 4 + 3] = d;
  }
  return planes;
}

// mm: 16 column-major words (matrices[base + li] in the WGSL pass).
function cullSphereVisible(mm, mn, mx, planes) {
  const cx = fmul(fadd(mn[0], mx[0]), 0.5);
  const cy = fmul(fadd(mn[1], mx[1]), 0.5);
  const cz = fmul(fadd(mn[2], mx[2]), 0.5);
  const wx = fadd(fadd(fadd(fmul(mm[0], cx), fmul(mm[4], cy)), fmul(mm[8], cz)), mm[12]);
  const wy = fadd(fadd(fadd(fmul(mm[1], cx), fmul(mm[5], cy)), fmul(mm[9], cz)), mm[13]);
  const wz = fadd(fadd(fadd(fmul(mm[2], cx), fmul(mm[6], cy)), fmul(mm[10], cz)), mm[14]);
  const hx = fmul(fsub(mx[0], mn[0]), 0.5);
  const hy = fmul(fsub(mx[1], mn[1]), 0.5);
  const hz = fmul(fsub(mx[2], mn[2]), 0.5);
  const sx = fsqrt(fadd(fadd(fmul(mm[0], mm[0]), fmul(mm[1], mm[1])), fmul(mm[2], mm[2])));
  const sy = fsqrt(fadd(fadd(fmul(mm[4], mm[4]), fmul(mm[5], mm[5])), fmul(mm[6], mm[6])));
  const sz = fsqrt(fadd(fadd(fmul(mm[8], mm[8]), fmul(mm[9], mm[9])), fmul(mm[10], mm[10])));
  let s = sx;
  if (sy > s) s = sy;
  if (sz > s) s = sz;
  const r = fmul(fsqrt(fadd(fadd(fmul(hx, hx), fmul(hy, hy)), fmul(hz, hz))), s);
  for (let p = 0; p < 6; p++) {
    const dist = fadd(fadd(fadd(fmul(planes[p * 4], wx), fmul(planes[p * 4 + 1], wy)), fmul(planes[p * 4 + 2], wz)), planes[p * 4 + 3]);
    if (dist < -r) return false;
  }
  return true;
}

// Run the mirror on the host-visible (cull mode 0) frame snapshot:
// per-batch descriptors at frame[104..105] with pool start/count in words
// 104+3 / 104+2, matrix pool at frame[106..107], vp at frame[32..47].
// Returns { visible, culled, flags, desc, pool } exactly as the compute pass
// and CPU compaction would produce them (instance-index order preserved).
function mirrorCull(engine, f0, poolTotal) {
  const planes = cullExtractPlanes(f0.subarray(32, 48));
  const matOff = f0[106] | 0;
  const descBase = f0[104] | 0;
  const descCount = f0[105] | 0;
  const flags = new Uint8Array(poolTotal);
  const desc = [];
  const pool = []; // visible matrix words, in emission order
  let run = 0;
  for (let i = 0; i < descCount; i++) {
    const mesh = f0[descBase + i * 5] | 0;
    const mat = f0[descBase + i * 5 + 1] | 0;
    const count = f0[descBase + i * 5 + 2] | 0;
    const off = f0[descBase + i * 5 + 3] | 0;
    const info = engine.meshInfo(mesh);
    assert.ok(info, `mesh ${mesh} has bounds`);
    let vc = 0;
    for (let k = 0; k < count; k++) {
      const pi = off + k;
      const mm = f0.subarray(matOff + pi * 16, matOff + pi * 16 + 16);
      if (cullSphereVisible(mm, info.min, info.max, planes)) {
        flags[pi] = 1;
        for (let w = 0; w < 16; w++) pool.push(mm[w]);
        vc += 1;
      }
    }
    if (vc === 0) continue; // engine skips fully-culled batches
    desc.push({ mesh, mat, vc, off: run });
    run += vc;
  }
  return {
    flags,
    desc,
    pool: new Float32Array(pool),
    visible: run,
    culled: poolTotal - run,
  };
}

function build16kScene() {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(1, 0, 0, "i37_16k");
  const mat = e.materialFind("default");
  const ins = e.instancerAdd(mesh, mat, 16384);
  assert.equal(ins, 0);
  let s = 0x9e3779b9 >>> 0;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const m = new Float32Array(16);
  for (let i = 0; i < 16384; i++) {
    const x = (rnd() - 0.5) * 200, y = (rnd() - 0.5) * 200, z = (rnd() - 0.5) * 200;
    m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
    e.instancerSetMatrix(ins, i, m);
  }
  return e;
}

// Camera seeds around the [-100, 100]^3 scatter: [px,py,pz, tx,ty,tz, fov].
// Views look at off-center targets so the frustum slices the field (partial
// cull) instead of trivially containing or rejecting everything.
const SEEDS = [
  [160, 60, 160, 20, 10, 20, 0.9],
  [-150, 40, 30, -40, 0, 60, 1.05],
  [10, 220, 5, 0, 40, 0, 0.75],
  [70, -80, -140, 0, -30, -60, 0.95],
  [-30, 15, 190, 15, 5, 90, 0.6],
  [120, 120, -120, -20, -10, 30, 1.2],
  [-190, -20, -30, -90, 10, -70, 0.85],
  [5, 5, 5, 80, 60, -90, 1.1],
];

test("m17 JS mirror of the WGSL compute cull equals CPU cull across 8 camera seeds (16k instanced scene)", () => {
  const e = build16kScene();
  const cam = e.cameraActive();
  let sawPartial = 0;
  let sawVisible = 0;
  for (let s = 0; s < SEEDS.length; s++) {
    const [px, py, pz, tx, ty, tz, fov] = SEEDS[s];
    for (const zo of [true, false]) {
      // host-visible baseline: engine cull off => full pool in the frame.
      e.cameraSetTransform(cam, px, py, pz, tx, ty, tz, fov, 0.1, 400, 5);
      e.cullSetMode(0);
      const f0 = Float32Array.from(e.buildFrameView(640, 360, zo));
      assert.equal(f0[105], 1, "one batch descriptor");
      const poolTotal = f0[107] | 0;
      assert.equal(poolTotal, 16384, "full pool with cull off");
      // ground truth: deterministic CPU cull on the same camera state.
      e.cullSetMode(1);
      const f1 = Float32Array.from(e.buildFrameView(640, 360, zo));
      const st = e.cullStats();
      assert.equal(st[0], 1, "stats report cull mode");
      // same camera -> same vp words, so the mirror consumes f0's planes
      const vp0 = new Uint32Array(f0.buffer, f0.byteOffset + 128, 16);
      const vp1 = new Uint32Array(f1.buffer, f1.byteOffset + 128, 16);
      for (let w = 0; w < 16; w++) {
        assert.equal(vp0[w], vp1[w], `vp word ${w} bit-identical between builds`);
      }
      const m = mirrorCull(e, f0, poolTotal);
      // counts bit-identical vs bs_cull_stats
      assert.equal(m.visible, st[1], `seed ${s} zo=${zo}: visible count`);
      assert.equal(m.culled, st[2], `seed ${s} zo=${zo}: culled count`);
      assert.equal(m.visible + m.culled, poolTotal, "visible + culled == total");
      // visible index sequence: compacted pool word-for-word identical
      const ePoolWords = f1[107] | 0;
      assert.equal(ePoolWords, st[1], "frame matrix count == visible");
      const epool = f1.subarray(f1[106], f1[106] + ePoolWords * 16);
      const mu = new Uint32Array(m.pool.buffer, m.pool.byteOffset, m.pool.length);
      const eu = new Uint32Array(epool.buffer, epool.byteOffset, epool.length);
      assert.equal(mu.length, eu.length, `seed ${s} zo=${zo}: pool word count`);
      let firstDiff = -1;
      for (let w = 0; w < mu.length; w++) {
        if (mu[w] !== eu[w]) { firstDiff = w; break; }
      }
      assert.equal(firstDiff, -1, `seed ${s} zo=${zo}: compacted pool bit-identical (first differing word ${firstDiff})`);
      // surviving descriptors + indirect drawcmd counts
      assert.equal(f1[105], m.desc.length, `seed ${s} zo=${zo}: batch count`);
      const db = f1[104] | 0;
      for (let i = 0; i < m.desc.length; i++) {
        assert.equal(f1[db + i * 5] | 0, m.desc[i].mesh, "desc mesh");
        assert.equal(f1[db + i * 5 + 1] | 0, m.desc[i].mat, "desc material");
        assert.equal(f1[db + i * 5 + 2] | 0, m.desc[i].vc, "desc visible count");
        assert.equal(f1[db + i * 5 + 3] | 0, m.desc[i].off, "desc pool start");
      }
      assert.equal(f1[125], m.desc.length, "drawcmd count");
      const cb = f1[124] | 0;
      for (let i = 0; i < m.desc.length; i++) {
        assert.equal(f1[cb + i * 8 + 1] | 0, m.desc[i].vc, "drawcmd instanceCount");
        assert.equal(f1[cb + i * 8 + 4] | 0, m.desc[i].off, "drawcmd matrix pool base");
      }
      // extras mark exactly the visible instances
      assert.equal(f1[123], m.visible, "extras count == visible");
      if (m.culled > 0 && m.visible > 0) sawPartial += 1;
      if (m.visible > 0) sawVisible += 1;
    }
  }
  assert.ok(sawVisible >= SEEDS.length, "some instances stay visible for every orbit");
  assert.equal(sawPartial, SEEDS.length * 2, "every seed exercises real partial culling");
});

test("m17 mirror matches all-visible and all-culled degenerate batches (multi-batch order)", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const box = e.meshAddPrimitive(1, 0, 0, "i37a");
  const mat = e.materialFind("default");
  // two instancers at separated regions => batch order = instancer id order
  const a = e.instancerAdd(box, mat, 64);
  const b = e.instancerAdd(box, mat, 64);
  assert.equal(a, 0);
  assert.equal(b, 1);
  const m = new Float32Array(16);
  for (let i = 0; i < 64; i++) {
    m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30 + i * 2, 0, 0, 1]);
    e.instancerSetMatrix(a, i, m);
    m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30 + i * 2, 0, 400, 1]);
    e.instancerSetMatrix(b, i, m);
  }
  const cam = e.cameraActive();
  e.cameraSetTransform(cam, 150, 30, 0, 90, 0, 0, 0.9, 0.1, 500, 5); // looks down -x row, z=0: batch a near/visible zone, batch b behind camera
  e.cullSetMode(0);
  const f0 = Float32Array.from(e.buildFrameView(640, 360, true));
  assert.equal(f0[105], 2, "two batches with cull off");
  assert.equal(f0[107], 128, "pool = 128 matrices");
  e.cullSetMode(1);
  const f1 = Float32Array.from(e.buildFrameView(640, 360, true));
  const st = e.cullStats();
  const mm = mirrorCull(e, f0, 128);
  assert.equal(mm.visible, st[1], "visible count");
  assert.equal(mm.culled, st[2], "culled count");
  const epool = f1.subarray(f1[106], f1[106] + (f1[107] | 0) * 16);
  assert.deepEqual(Array.from(mm.pool), Array.from(epool), "compacted pool bit-identical");
  assert.ok(st[2] > 0, "batch b (z=400 behind view) is culled");
  // pool start of each surviving desc must follow batch emission order
  const db = f1[104] | 0;
  let run = 0;
  for (let i = 0; i < (f1[105] | 0); i++) {
    assert.equal(f1[db + i * 5 + 3], run, "desc pool start order");
    run += f1[db + i * 5 + 2];
  }
});
