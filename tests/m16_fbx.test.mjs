import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Engine, BS_ERR_UNSUPPORTED } from "../web/wasm.js";
import { createFbxDecoder } from "../web/fbx_decode.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FBX_WASM = path.join(ROOT, "dist/fbx_decode.wasm");
const FIX = new URL("./fixtures/fbx/tri_quad.fbx", import.meta.url);
const RIG_FIX = new URL("./fixtures/fbx/rig.fbx", import.meta.url);

if (!fs.existsSync(FBX_WASM)) {
  execFileSync("sh", [path.join(ROOT, "native/fbx_decode/build_wasm.sh")], { cwd: ROOT, stdio: "inherit" });
}
if (!fs.existsSync(fileURLToPath(FIX))) {
  execFileSync("node", [path.join(ROOT, "tools/make_fbx_fixture.mjs")], { cwd: ROOT, stdio: "inherit" });
}
if (!fs.existsSync(fileURLToPath(RIG_FIX))) {
  execFileSync("node", [path.join(ROOT, "tools/make_fbx_rig_fixture.mjs")], { cwd: ROOT, stdio: "inherit" });
}

const engineWasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(engineWasm, {});
const fbxInstance = await WebAssembly.instantiate(fs.readFileSync(FBX_WASM), {});
const decoder = createFbxDecoder(fbxInstance);
const FBX = fs.readFileSync(FIX);
const RIG = fs.readFileSync(RIG_FIX);

const near = (t, a, b, eps = 1e-4, what = "") =>
  assert.ok(Math.abs(a - b) < eps, `${what}: got ${a}, want ${b}`);

test("m16 fbx imports geometry via host fbx decoder", () => {
  const e = new Engine(instance);
  e.setFbxDecoder(decoder);
  e.sceneClear();
  const rc = e.fbxImport(FBX);
  assert.ok(rc > 0, `rc=${rc}`);
  assert.equal(e.entityCount(), 2);
  assert.equal(e.meshCount(), 2);
  assert.ok(e.materialCount() >= 1);
  const tri = e.meshInfo(0);
  const quad = e.meshInfo(1);
  assert.equal(tri.vertexCount, 3);
  assert.equal(tri.indexCount, 3);
  assert.equal(quad.vertexCount, 6);
  assert.equal(quad.indexCount, 6);
});

test("m16 fbx import without decoder is unsupported", () => {
  const e = new Engine(instance);
  e.sceneClear();
  assert.equal(e.fbxImport(FBX), BS_ERR_UNSUPPORTED);
});

test("m16 fbx vertex data survives import (positions + normals)", () => {
  const e = new Engine(instance);
  e.setFbxDecoder(decoder);
  e.sceneClear();
  assert.ok(e.fbxImport(FBX) > 0);
  const read = e.meshRead(0);
  assert.ok(read);
  assert.equal(read.vertexCount, 3);
  const v = new Float32Array(read.vertices.buffer, read.vertices.byteOffset, 3 * 16);
  assert.deepEqual(Array.from(v.slice(0, 3)), [0, 0, 0]);
  assert.deepEqual(Array.from(v.slice(3, 6)), [0, 0, 1]);
  assert.deepEqual(Array.from(v.slice(16, 19)), [1, 0, 0]);
  assert.deepEqual(Array.from(read.indices), [0, 1, 2]);
});

test("m16 fbx import is deterministic", () => {
  const a = new Engine(instance);
  a.setFbxDecoder(decoder);
  a.sceneClear();
  assert.ok(a.fbxImport(FBX) > 0);
  const b = new Engine(instance);
  b.setFbxDecoder(decoder);
  b.sceneClear();
  assert.ok(b.fbxImport(FBX) > 0);
  assert.deepEqual(a.meshInfo(0), b.meshInfo(0));
  assert.deepEqual(a.meshInfo(1), b.meshInfo(1));
  assert.deepEqual(Array.from(a.meshRead(1).indices), Array.from(b.meshRead(1).indices));
});
// ---- L2: materials / skinning / animation from the rig fixture ----

function rigWorld() {
  const e = new Engine(instance);
  e.setFbxDecoder(decoder);
  e.sceneClear();
  const rc = e.fbxImport(RIG);
  assert.ok(rc > 0, `rig import rc=${rc}`);
  return e;
}

function entByName(e, name) {
  for (let i = 0; i < e.entityCount(); i++) {
    if (e.entityName(i) === name) return i;
  }
  assert.fail(`entity ${name} not found`);
}

test("m16 fbx rig imports node hierarchy with evaluated local TRS", () => {
  const e = rigWorld();
  assert.equal(e.entityCount(), 4); // RootNode scene container is skipped
  const cube = entByName(e, "AnimCube");
  const skin = entByName(e, "SkinMesh");
  const b0 = entByName(e, "Bone0");
  const b1 = entByName(e, "Bone1");
  const trs = e.entityRead(cube);
  near(e, 0, 0, 1e-6, "cube exists");
  assert.deepEqual([trs[8], trs[9], trs[10]], [1, 2, 3]);
  assert.deepEqual([e.entityRead(skin)[8], e.entityRead(skin)[15]], [0, 1]);
  assert.equal(e.entityParent(b1), b0);
  const t0 = e.entityWorldMatrix(b0);
  near(e, t0[13], 0, 1e-6, "bone0 world y");
  const t1 = e.entityWorldMatrix(b1);
  near(e, t1[13], 1, 1e-4, "bone1 inherits parent translation");
});

test("m16 fbx rig maps materials (lambert/phong factors + emissive)", () => {
  const e = rigWorld();
  assert.equal(e.materialCount(), 2);
  assert.ok(e.materialFind("M_Red") >= 0);
  assert.ok(e.materialFind("M_Glow") >= 0);
  const red = e.materialRead(e.materialFind("M_Red"));
  near(e, red[1], 0.8, 1e-5, "M_Red base r");
  near(e, red[2], 0.2, 1e-5, "M_Red base g");
  near(e, red[3], 0.1, 1e-5, "M_Red base b");
  near(e, red[4], 1, 1e-5, "M_Red base a");
  const glow = e.materialRead(e.materialFind("M_Glow"));
  near(e, glow[7], 0, 1e-5, "M_Glow emissive r");
  near(e, glow[8], 1, 1e-5, "M_Glow emissive g");
  near(e, glow[9], 0.5, 1e-5, "M_Glow emissive b");
  // entities pick up their primitive material
  const cube = entByName(e, "AnimCube");
  const skin = entByName(e, "SkinMesh");
  assert.equal(e.entityRead(cube)[2], e.materialFind("M_Red"));
  assert.equal(e.entityRead(skin)[2], e.materialFind("M_Glow"));
});

test("m16 fbx decoder exposes texture references on materials", () => {
  const scene = decoder.decodeScene(RIG);
  assert.equal(scene.textures.length, 1);
  assert.equal(scene.textures[0].name, "checker.png");
  const red = scene.materials.find((m) => m.name === "M_Red");
  assert.equal(red.textures[0], 0); // diffuse -> baseColor slot
  assert.deepEqual(red.textures.slice(1), [-1, -1, -1]); // other slots empty
  const glow = scene.materials.find((m) => m.name === "M_Glow");
  assert.deepEqual(glow.textures, [-1, -1, -1, -1]);
});

test("m16 fbx rig imports skin: joints, weights, bind palette", () => {
  const e = rigWorld();
  assert.equal(e.skinCount(), 1);
  const info = e.skinInfo(0);
  assert.equal(info.jointCount, 2);
  const skin = entByName(e, "SkinMesh");
  const mesh = e.entityRead(skin)[1];
  assert.equal(e.meshSkin(mesh), 0);
  const sr = e.meshSkinRead(mesh);
  // Engine layout: 4 joint/weight slots per expanded corner. The fixture
  // faces (0,1,2) (1,3,2) expand to corners c0..c5 = verts v0,v1,v2,v1,v3,v2.
  // Ground truth: bottom verts v0,v1 -> Bone0 cluster (joint 0); top verts
  // v2,v3 -> Bone1 cluster (joint 1). Corner 5 (the second v2 occurrence)
  // must resolve through the Bone1 cluster to joint 1, not joint 0.
  assert.deepEqual(Array.from(sr.joints), [
    0, 0, 0, 0,
    0, 0, 0, 0,
    1, 0, 0, 0,
    0, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ]);
  assert.equal(sr.joints[5 * 4], 1, "corner5 -> joint 1");
  // Per-corner weights: primary weight 1.0 in slot 0, sum over slots == 1.
  for (let c = 0; c < 6; c++) {
    near(e, sr.weights[c * 4], 1, 1e-5, `corner ${c} primary weight`);
    const sum = sr.weights[c * 4] + sr.weights[c * 4 + 1] + sr.weights[c * 4 + 2] + sr.weights[c * 4 + 3];
    near(e, sum, 1, 1e-5, `corner ${c} weight sum`);
  }
  const pal = e.skinPalette(0);
  assert.equal(pal.length, 32);
  // bind pose: palette_j = jointWorld * IBM_j = identity for both bones
  for (const j of [0, 1]) {
    const o = j * 16;
    near(e, pal[o + 0], 1, 1e-4, `j${j} m0`);
    near(e, pal[o + 5], 1, 1e-4, `j${j} m5`);
    near(e, pal[o + 10], 1, 1e-4, `j${j} m10`);
    near(e, pal[o + 15], 1, 1e-4, `j${j} m15`);
    near(e, pal[o + 13], 0, 1e-4, `j${j} ty`);
  }
});

test("m16 fbx rig animation clips sample at t=0.5 (linear + cubic)", () => {
  const e = rigWorld();
  assert.equal(e.animClipCount(), 3);
  const kinds = [];
  for (let c = 0; c < e.animClipCount(); c++) kinds.push(e.animClipInfo(c).kind);
  // engine clip kinds: translation=0, rotation=2, scale=3
  assert.deepEqual(kinds.slice().sort((a, b) => a - b), [0, 2, 3]);
  const players = e.animPlayerCount();
  assert.ok(players >= 3, `players=${players}`);
  for (let p = 0; p < players; p++) {
    e.animSetTime(p, 0.5);
    e.animUpdate(0);
  }
  const cube = entByName(e, "AnimCube");
  const b1 = entByName(e, "Bone1");
  const trs = e.entityRead(cube);
  // LINEAR translation (1,2,3)->(2,2,3): midpoint (1.5, 2, 3)
  near(e, trs[8], 1.5, 1e-4, "cube tx");
  near(e, trs[9], 2, 1e-4, "cube ty");
  near(e, trs[10], 3, 1e-4, "cube tz");
  // CUBIC scale 1->2 with tangent slope 1.5/key: Hermite midpoint stays 1.5
  near(e, trs[15], 1.5, 1e-3, "cube scale x");
  near(e, trs[16], 1.5, 1e-3, "cube scale y");
  // LINEAR euler Z 0->90 on Bone1 -> slerp midpoint quat (0,0,~0.3827,~0.9239)
  const q = e.entityRead(b1);
  near(e, q[11], 0, 1e-3, "bone1 quat x");
  near(e, q[12], 0, 1e-3, "bone1 quat y");
  near(e, q[13], 0.38268343, 1e-3, "bone1 quat z");
  near(e, q[14], 0.92387953, 1e-3, "bone1 quat w");
});

test("m16 fbx rig import is deterministic end to end", () => {
  const a = rigWorld();
  const b = rigWorld();
  assert.equal(a.entityCount(), b.entityCount());
  assert.equal(a.materialCount(), b.materialCount());
  assert.equal(a.skinCount(), b.skinCount());
  assert.equal(a.animClipCount(), b.animClipCount());
  for (let i = 0; i < a.entityCount(); i++) {
    assert.deepEqual(a.entityRead(i), b.entityRead(i), `entity ${i}`);
  }
  assert.deepEqual(Array.from(a.meshRead(1).indices), Array.from(b.meshRead(1).indices));
});
