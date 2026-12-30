import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

function checker(size, srgb) {
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const on = ((x >> 3) + (y >> 3)) & 1;
      const i = (y * size + x) * 4;
      px[i] = on ? 240 : 20;
      px[i + 1] = on ? 240 : 20;
      px[i + 2] = on ? 240 : 20;
      px[i + 3] = 255;
    }
  }
  return px;
}

test("m2 texture register / limit / revision", () => {
  const e = fresh();
  assert.equal(e.textureCount(), 0);
  const rev0 = e.textureRevision();
  const ids = [];
  for (let i = 0; i < 63; i++) {
    const id = e.textureCreate(4, 4, false);
    assert.ok(id >= 1 && id <= 63, `slot ${id}`);
    ids.push(id);
  }
  assert.equal(e.textureCount(), 63);
  assert.equal(e.textureCreate(4, 4, false), -3);
  assert.ok(e.textureRevision() > rev0);
  const revBeforeRemove = e.textureRevision();
  assert.equal(e.textureRemove(ids[0]), 0);
  assert.equal(e.textureCount(), 62);
  assert.ok(e.textureRevision() > revBeforeRemove);
  const reused = e.textureCreate(4, 4, false);
  assert.equal(reused, ids[0]);
  const e3 = fresh();
  assert.equal(e3.textureCreate(0, 4, false), -4);
  assert.equal(e3.textureCreate(1025, 4, false), -4);
  assert.ok(e3.textureCreate(1024, 1024, false) >= 1);
});

test("m2 mip chain dims and box filter", () => {
  const e = fresh();
  const id = e.textureCreate(4, 4, false);
  const px = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    px[i * 4] = i * 16;
    px[i * 4 + 1] = 0;
    px[i * 4 + 2] = 0;
    px[i * 4 + 3] = 255;
  }
  assert.equal(e.textureUpload(id, 0, px), 0);
  const info = e.textureInfo(id);
  assert.equal(info.mips, 3);
  assert.equal(info.width, 4);
  assert.equal(info.height, 4);
  const l1 = e.textureRead(id, 1);
  assert.equal(l1.length, 2 * 2 * 4);
  // level1[0] = mean of level0 rows0-1 cols0-1 = (0+16+64+80)/4 = 40
  assert.equal(l1[0], 40);
  const l2 = e.textureRead(id, 2);
  assert.equal(l2.length, 4);
  assert.equal(e.textureRead(id, 3), null);
  const one = e.textureCreate(1, 1, false);
  assert.equal(e.textureInfo(one).mips, 1);
});

test("m2 material v2 export / import roundtrip and v1 import", () => {
  const e = fresh();
  const spec = new Float32Array(32);
  spec.set([0, 0.8, 0.2, 0.1, 0.6, 0.7, 0.3, 1, 0.5, 0.25, 2, 0, 0, 0, 0, 1 | 16, 3, 0, 0, 0, 0, 0.4, 1.5, 0.8, 0.1, 0.2, 2, 3, 0, 0, 0, 0]);
  const idx = e.materialAdd(spec, "m2-roundtrip");
  assert.ok(idx >= 0);
  const read = e.materialRead(idx);
  assert.equal(read.length, 32);
  assert.equal(read[15], 1 | 16);
  assert.ok(Math.abs(read[21] - 0.4) < 1e-6);
  assert.equal(read[28], 1);
  assert.equal(read[29], 0);
  assert.equal(read[30], 0);
  assert.equal(read[31], 1);
  const bytes = e.materialExport(idx);
  const json = JSON.parse(new TextDecoder().decode(bytes));
  assert.equal(json.version, 3);
  assert.equal(json.alphaMode, "MASK");
  assert.equal(json.maps.albedo, 3);
  const e2 = fresh();
  const idx2 = e2.materialImport(bytes);
  assert.ok(idx2 >= 0);
  const read2 = e2.materialRead(idx2);
  for (let i = 0; i < 32; i++) assert.ok(Math.abs(read2[i] - read[i]) < 1e-6, `word ${i}`);
  const legacy = fs.readFileSync(new URL("./fixtures/legacy/material_v1.bmat", import.meta.url));
  const idx3 = e2.materialImport(new Uint8Array(legacy));
  assert.ok(idx3 >= 0);
  const read3 = e2.materialRead(idx3);
  assert.equal(read3.length, 32);
  assert.equal(read3[15], 0);
  assert.equal(read3[21], 0.5);
  assert.equal(read3[26], 1);
});

test("m2 bscene v3 roundtrip keeps textures, env, fog, background", () => {
  const e = fresh();
  e.demoBuild();
  const tid = e.textureCreate(8, 8, true);
  e.textureUpload(tid, 0, checker(8, true));
  const faces = new Uint8Array(6 * 64 * 64 * 4);
  for (let f = 0; f < 6; f++) {
    for (let i = 0; i < 64 * 64; i++) {
      const o = (f * 64 * 64 + i) * 4;
      faces[o] = 30 + f * 30;
      faces[o + 1] = 60;
      faces[o + 2] = 120;
      faces[o + 3] = 255;
    }
  }
  assert.equal(e.envSetCube(0, faces, false), 0);
  assert.equal(e.envSetActive(0), 0);
  assert.equal(e.envSetBackground(2, 0, 0, 0), 0);
  assert.equal(e.fogSet(2, 0.4, 0.5, 0.6, 0.03, 4, 50), 0);
  const saved = e.sceneSave();
  const e2 = fresh();
  const rc = e2.sceneLoad(new Uint8Array(saved));
  assert.ok(rc > 0);
  assert.equal(e2.textureCount(), e.textureCount());
  const a = e.textureRead(tid, 0);
  const b = e2.textureRead(tid, 0);
  assert.deepEqual(Array.from(b), Array.from(a));
  const env = e2.envInfo(0);
  assert.equal(env.used, true);
  assert.equal(env.active, 0);
  assert.equal(env.bgMode, 2);
  assert.equal(env.levels, 7);
  const f1 = e.buildFrameView(64, 64, false);
  const f2 = e2.buildFrameView(64, 64, false);
  for (const w of [18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 84, 85, 86]) {
    assert.equal(f2[w], f1[w], `header word ${w}`);
  }
  const cube = e2.envRead(0, 2, 0);
  assert.equal(cube[0], 30 + 2 * 30);
});

test("m2 legacy scene v2 loads", () => {
  const e = fresh();
  const bytes = fs.readFileSync(new URL("./fixtures/legacy/scene_v2.bscene", import.meta.url));
  const rc = e.sceneLoad(new Uint8Array(bytes));
  assert.ok(rc > 0, `rc=${rc}`);
  assert.equal(e.textureCount(), 0);
});

test("m2 frame split: opaque original order, transparent far-to-near, reserved words", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "m2-sort");
  const blend = e.materialAdd(new Float32Array([0, 1, 1, 1, 0.5, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]), "m2-blend");
  const opaque = e.materialAdd(new Float32Array([0, 1, 1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]), "m2-opaque");
  const positions = [[0, 1, -2], [0, 1, -8], [0, 1, -5], [3, 1, -3]];
  const ents = positions.map((p, i) => {
    const en = e.entityAdd(mesh, i < 3 ? blend : opaque);
    e.entitySetTransform(en, new Float32Array([p[0], p[1], p[2], 0, 0, 0, 1, 1, 1, 1]));
    return en;
  });
  const frame = e.buildFrameView(64, 64, false);
  const instBase = frame[100] | 0;
  const instTotal = frame[101] | 0;
  const opaqueCount = frame[80] | 0;
  const transparentCount = frame[81] | 0;
  assert.equal(opaqueCount + transparentCount, instTotal);
  assert.equal(transparentCount, 3);
  assert.equal(opaqueCount, instTotal - 3);
  const cam = e.cameraInfo(e.cameraActive());
  const eye = [frame[8], frame[9], frame[10]];
  const fwd = [cam[14], cam[15], cam[16]];
  const depthOf = (i) => {
    const off = instBase + i * 32;
    return (frame[off + 12] - eye[0]) * fwd[0] + (frame[off + 13] - eye[1]) * fwd[1] + (frame[off + 14] - eye[2]) * fwd[2];
  };
  let prev = Infinity;
  for (let i = opaqueCount; i < instTotal; i++) {
    const d = depthOf(i);
    assert.ok(d <= prev + 1e-4, `transparent order at ${i}`);
    prev = d;
  }
  for (let i = 0; i < instTotal; i++) {
    const off = instBase + i * 32;
    for (const w of [21, 23, 28, 29, 30, 31]) assert.equal(frame[off + w], 0, `inst word ${w}`);
    assert.ok(Number.isInteger(frame[off + 22]) && frame[off + 22] >= 0, `inst word 22`);
    for (const w of [24, 25, 26, 27]) assert.equal(frame[off + w], 1, `inst word ${w}`);
  }
  for (const w of [24, 29, 30, 31]) assert.equal(frame[w], 0, `header word ${w}`);
  for (let w = 87; w <= 90; w++) assert.ok(Number.isFinite(frame[w]) && frame[w] >= 0 && frame[w] < 65536, `shadow hash header[${w}]`);
  for (let w = 91; w <= 95; w++) assert.equal(frame[w], 0, `header word ${w}`);
  for (let w = 48; w < 80; w++) assert.equal(frame[w], 0, `header word ${w}`);
  assert.equal(ents.length, 4);
});

test("m2 material and texture capacity boundaries", () => {
  const e = fresh();
  let added = 0;
  let last = 0;
  for (let i = 0; i < 300; i++) {
    const rc = e.materialAdd(new Float32Array(32), `cap-${i}`);
    if (rc < 0) {
      last = rc;
      break;
    }
    added += 1;
  }
  assert.equal(added, 256);
  assert.equal(last, -3);
  const e2 = fresh();
  const id = e2.textureCreate(256, 256, false);
  assert.ok(id >= 1);
  assert.equal(e2.textureInfo(id).mips, 9);
  assert.equal(e2.textureUpload(id, 8, new Uint8Array(4)), 0);
  assert.equal(e2.textureUpload(id, 9, new Uint8Array(4)), -4);
});