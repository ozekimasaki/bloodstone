#!/usr/bin/env python3
"""WebGL2 と Metal のパリティ検証（SPEC 11.9 / 17.5）。

1. Node で demo_build + 180 ステップのシーンを tests/fixtures/out/parity.bscene に保存する。
2. Web の plain モードで parity.bscene を 4 表示モード描画し、canvas の PNG を保存する。
3. ネイティブを同じシーン・同じモードでオフスクリーン描画する。
4. Pillow で比較し、閾値を超えたら差分画像を保存して非ゼロ終了する。
"""

import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures" / "out"
SCENE = OUT / "parity.bscene"
VIEWER = ROOT / "dist" / "bloodstone-view"
VIEWER_GL = ROOT / "dist" / "bloodstone-gl"
MODES = ["lit", "albedo", "normal", "shadow"]
WIDTH = 800
HEIGHT = 600
STEPS = 180

MAE_LIMIT = 4.0
WGPU_MAE_LIMIT = 4.0
WGPU_P99_LIMIT = 64
WGPU_LARGE_LIMIT = 0.02
# ANGLE rounds/anchors gl_PointSize per-vendor; the WebGPU host's emulated
# point/sprite quads can't reproduce that halo bit-for-bit. Sprite-heavy scenes
# get a wider p99/large allowance (MAE gate unchanged).
WGPU_SPRITE_P99_LIMIT = 160
WGPU_SPRITE_LARGE_LIMIT = 0.03
# L2/L3: same asset imported via glb vs fbx/usda/usdc must render identically (lit).
LOADER_MAE_LIMIT = 4.0
LOADER_P99_LIMIT = 64
LOADER_LARGE_LIMIT = 0.02
P99_LIMIT = 24
LARGE_DIFF = 24
LARGE_LIMIT = 0.01

DEFAULT_PORT = 4173


def ensure_pillow():
    try:
        import PIL  # noqa: F401
        return
    except ImportError:
        pass
    me = os.path.realpath(sys.executable)
    candidates = ["/usr/bin/python3", shutil.which("python3.13"), shutil.which("python3.12"),
                  shutil.which("python3.11"), shutil.which("python3.10"), shutil.which("python3.9")]
    for cand in candidates:
        if not cand or not os.path.exists(cand) or os.path.realpath(cand) == me:
            continue
        probe = subprocess.run([cand, "-c", "import PIL"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if probe.returncode == 0:
            os.execv(cand, [cand, os.path.abspath(__file__), *sys.argv[1:]])
    sys.exit("Pillow を読み込める Python が見つかりません（Pillow をインストールしてください）。")


ensure_pillow()
from PIL import Image, ImageChops  # noqa: E402

NODE_MAKE_SCENE = """
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
let rc = engine.demoBuild();
if (rc !== 0) { console.error("demoBuild failed", rc); process.exit(1); }
for (let i = 0; i < %d; i++) {
  rc = engine.physicsStepOnce();
  if (rc < 0) { console.error("physicsStepOnce failed", rc); process.exit(1); }
}
const scene = engine.sceneSave();
fs.writeFileSync(%s, scene);
console.log("parity.bscene bytes=" + scene.length);
""" % (STEPS, repr(str(SCENE)))


def run_node(args, **kwargs):
    return subprocess.run(["node", "--no-warnings", *args], cwd=str(ROOT), text=True, **kwargs)


NODE_MAKE_M1 = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) {
  if (rc < 0) { console.error(what + " failed", rc); process.exit(1); }
}
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
const q40 = [0, Math.sin((20 * Math.PI) / 180), 0, Math.cos((20 * Math.PI) / 180)];
const q25 = [0, Math.sin((12.5 * Math.PI) / 180), 0, Math.cos((12.5 * Math.PI) / 180)];
const group = engine.entityAddGroup();
fail("group", group);
fail("groupT", engine.entitySetTransform(group, new Float32Array([0.8, 0.5, -0.5, ...q40, 1, 1, 1])));
const boxMesh = engine.meshAddPrimitive(1, 0, 0, "m1-box");
const sphMesh = engine.meshAddPrimitive(2, 0, 0, "m1-sphere");
const mat = Math.max(0, engine.materialFind("default"));
const box = engine.entityAdd(boxMesh, mat);
fail("box", box);
fail("boxT", engine.entitySetTransform(box, new Float32Array([0, 0.6, 0, 0, 0, 0, 1, 1, 1, 1])));
fail("boxP", engine.entitySetParent(box, group));
fail("boxF", engine.entitySetFlags(box, true, true));
const sph = engine.entityAdd(sphMesh, mat);
fail("sph", sph);
fail("sphT", engine.entitySetTransform(sph, new Float32Array([1.5, 0.45, 0.3, 0, 0, 0, 1, 0.8, 0.8, 0.8])));
fail("sphP", engine.entitySetParent(sph, group));
fail("sphF", engine.entitySetFlags(sph, true, true));
const cube2 = engine.entityAdd(boxMesh, mat);
fail("cube2", cube2);
fail("cube2T", engine.entitySetTransform(cube2, new Float32Array([0, 1.4, 0, ...q25, 0.6, 0.6, 0.6])));
fail("cube2P", engine.entitySetParent(cube2, box));
fail("cube2F", engine.entitySetFlags(cube2, true, true));
const spot = new Float32Array(24);
spot[0] = 2;
spot[1] = 2.5;
spot[2] = 4.0;
spot[3] = 2.5;
spot[4] = 1.0;
spot[5] = 0.9;
spot[6] = 0.75;
spot[7] = 28.0;
spot[8] = 14.0;
spot[9] = 1.0;
spot[11] = -2.5;
spot[12] = -3.0;
spot[13] = -2.5;
spot[14] = Math.cos((18 * Math.PI) / 180);
spot[15] = Math.cos((36 * Math.PI) / 180);
fail("spot", engine.lightAdd(spot));
const hemi = new Float32Array(24);
hemi[0] = 3;
hemi[4] = 0.45;
hemi[5] = 0.6;
hemi[6] = 0.9;
hemi[7] = 0.7;
hemi[11] = 0.32;
hemi[12] = 0.24;
hemi[13] = 0.18;
fail("hemi", engine.lightAdd(hemi));
const scene = engine.sceneSave();
fs.writeFileSync(%s, scene);
console.log("parity_m1.bscene bytes=" + scene.length + " entities=" + engine.entityCount() + " lights=" + engine.lightCount());
""" % repr(str(OUT / "parity_m1.bscene"))


NODE_MAKE_M2 = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
function makeTex(w, h, fn, srgb) {
  const tid = engine.textureCreate(w, h, srgb);
  fail("textureCreate", tid);
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y);
    const i = (y * w + x) * 4;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3];
  }
  fail("textureUpload", engine.textureUpload(tid, 0, px));
  return tid;
}
const albedo = makeTex(64, 64, (x, y) => (((x >> 3) + (y >> 3)) & 1) ? [230, 230, 230, 255] : [200, 40, 40, 255], true);
const maskAlbedo = makeTex(64, 64, (x, y) => (((x >> 3) + (y >> 3)) & 1) ? [255, 255, 255, 255] : [255, 255, 255, 0], true);
const normal = makeTex(64, 64, () => [128, 128, 255, 255], false);
const metalRough = makeTex(64, 64, () => [0, 120, 200, 255], false);
const occlusion = makeTex(64, 64, (x, y) => [((x + y) & 63) * 4, 0, 0, 255], false);
const emissive = makeTex(64, 64, (x, y) => [0, ((x * 4) & 255), ((y * 4) & 255), 255], true);
function spec(over) {
  const s = new Float32Array(32);
  s.set([0, 1, 1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
  Object.assign(s, over);
  return s;
}
const matA = engine.materialAdd(spec({ 15: 16 | 32 | 64 | 128 | 256, 16: albedo, 17: metalRough, 18: normal, 19: occlusion, 20: emissive, 7: 1, 8: 1, 9: 1, 10: 0.6 }), "m2-pbr-maps");
fail("matA", matA);
const matB = engine.materialAdd(spec({ 15: 2 | 16, 16: albedo, 4: 0.45 }), "m2-blend");
fail("matB", matB);
const matC = engine.materialAdd(spec({ 15: 1 | 16, 16: maskAlbedo, 21: 0.5 }), "m2-mask");
fail("matC", matC);
const matD = engine.materialAdd(spec({ 0: 3, 15: 512 | 16, 16: albedo }), "m2-basic");
fail("matD", matD);
const sph = engine.meshAddPrimitive(2, 0, 0, "m2-sphere");
const box = engine.meshAddPrimitive(1, 0, 0, "m2-box");
function place(mesh, mat, trs, name) {
  const e = engine.entityAdd(mesh, mat);
  fail(name, e);
  fail(name + "T", engine.entitySetTransform(e, new Float32Array(trs)));
  fail(name + "F", engine.entitySetFlags(e, true, true));
  return e;
}
place(sph, matA, [-1.4, 0.7, 0, 0, 0, 0, 1, 1, 1, 1], "entA");
place(sph, matB, [0, 0.7, 0.8, 0, 0, 0, 1, 1, 1, 1], "entB");
place(box, matC, [1.4, 0.7, 0, 0, 0, 0, 1, 1, 1, 1], "entC");
place(sph, matD, [0, 1.9, -0.8, 0, 0, 0, 1, 0.8, 0.8, 0.8], "entD");
const faces = new Uint8Array(6 * 64 * 64 * 4);
const faceCols = [[200, 60, 60], [60, 200, 60], [60, 60, 200], [200, 200, 60], [200, 60, 200], [60, 200, 200]];
for (let f = 0; f < 6; f++) for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
  const i = (f * 64 * 64 + y * 64 + x) * 4;
  const t = y / 63;
  faces[i] = Math.round(faceCols[f][0] * (0.3 + 0.7 * t));
  faces[i + 1] = Math.round(faceCols[f][1] * (0.3 + 0.7 * t));
  faces[i + 2] = Math.round(faceCols[f][2] * (0.3 + 0.7 * t));
  faces[i + 3] = 255;
}
fail("envSetCube", engine.envSetCube(0, faces, false));
fail("envSetActive", engine.envSetActive(0));
fail("envSetBackground", engine.envSetBackground(2, 0, 0, 0));
fail("fogSet", engine.fogSet(2, 0.5, 0.55, 0.6, 0.05, 5, 40));
const scene = engine.sceneSave();
fs.writeFileSync(%s, scene);
console.log("parity_m2.bscene bytes=" + scene.length + " entities=" + engine.entityCount() + " textures=" + engine.textureCount());
""" % repr(str(OUT / "parity_m2.bscene"))


NODE_MAKE_M3 = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
const mesh = engine.meshAddPrimitive(2, 0, 0, "m3-sphere");
const mat = engine.materialFind("default");
const ins = engine.instancerAdd(mesh, mat, 256);
fail("ins", ins);
for (let i = 0; i < 256; i++) {
  const gx = (i % 16) - 7.5, gz = Math.floor(i / 16) - 7.5;
  const m = new Float32Array(16);
  m[0] = 0.35; m[5] = 0.35; m[10] = 0.35; m[15] = 1;
  m[12] = gx * 1.1; m[13] = 0.5; m[14] = gz * 1.1;
  fail("mat", engine.instancerSetMatrix(ins, i, m));
}
fail("flags", engine.instancerSetFlags(ins, 0xFFFF, true));
const tex = engine.textureCreate(32, 32, true);
engine.textureUpload(tex, 0, new Uint8Array(32 * 32 * 4).fill(230));
engine.setPaused(true);
for (let i = 0; i < 40; i++) engine.physicsStepOnce();
fail("post", engine.postAdd(0, 0, [1.0, 2.2, 1, 0, 0, 0]));
const scene = engine.sceneSave();
fs.writeFileSync(__OUT__, scene);
console.log("parity_m3.bscene bytes=" + scene.length + " instancers=" + engine.instancerCount() + " particles=" + engine.particleCount());
""".replace("__OUT__", repr(str(OUT / "parity_m3.bscene")))


NODE_MAKE_M3FX = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
const tex = engine.textureCreate(32, 32, true);
engine.textureUpload(tex, 0, new Uint8Array(32 * 32 * 4).fill(230));
fail("spr", engine.spriteAdd([0, 3, 0], 1.2, 0.2, [1, 0.7, 0.3, 0.85], tex));
for (let i = 0; i < 120; i++) engine.pointAdd([(i % 12) - 5.5, 2.0, Math.floor(i / 12) - 5], 0.18, [0.9, 0.9, 0.5, 0.9]);
engine.particleSeed(99);
engine.particleSetSim([0, -4, 0], 0.4);
engine.particleEmit(150, [0, 4, 0], 1.2, 1.5, 3, 0.14, [1, 0.5, 0.25, 1]);
engine.setPaused(true);
for (let i = 0; i < 40; i++) engine.physicsStepOnce();
const scene = engine.sceneSave();
fs.writeFileSync(__OUT__, scene);
console.log("parity_m3fx.bscene bytes=" + scene.length + " sprites=" + engine.spriteCount() + " points=" + engine.pointCount() + " particles=" + engine.particleCount());
""".replace("__OUT__", repr(str(OUT / "parity_m3fx.bscene")))

NODE_MAKE_M7RT = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("demo", engine.demoBuild());
engine.setPaused(true);
for (let i = 0; i < 60; i++) engine.physicsStepOnce();
const rt = engine.rendertargetAddFmt(800, 600, 4, 1, 0);
fail("rt", rt);
fail("camtarget", engine.cameraSetTarget(engine.cameraActive(), rt));
fail("post", engine.postAdd(0, 0, [1.0, 2.2, 1, 0, 0, 0]));
const scene = engine.sceneSave();
fs.writeFileSync(__OUT__, scene);
console.log("parity_m7rt.bscene bytes=" + scene.length + " rts=" + engine.rendertargetCount());
""".replace("__OUT__", repr(str(OUT / "parity_m7rt.bscene")))

NODE_MAKE_M8ROT = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
const tid = engine.textureCreate(8, 8, true);
const px = new Uint8Array(8 * 8 * 4);
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
  const c = ((x + y) & 1) ? 230 : 40; const i = (y * 8 + x) * 4;
  px[i] = c; px[i + 1] = c; px[i + 2] = c; px[i + 3] = 255;
}
engine.textureUpload(tid, 0, px);
const c = Math.cos(0.5), s = Math.sin(0.5);
const spec = new Float32Array(32);
spec[0] = 0; spec[1] = 1; spec[2] = 1; spec[3] = 1; spec[4] = 1;
spec[5] = 0; spec[6] = 0.8; spec[15] = 16; spec[16] = tid;
spec[24] = 0; spec[25] = 0; spec[26] = 3; spec[27] = 3;
spec[28] = c; spec[29] = -s; spec[30] = s; spec[31] = c;
const mat = engine.materialAdd(spec, "rot");
fail("mat", mat);
const mesh = engine.meshAddPrimitive(0, 0, 0, "plane");
const ent = engine.entityAdd(mesh, mat);
fail("ent", ent);
engine.entitySetTransform(ent, new Float32Array([0, 0.02, 0, 0, 0, 0, 1, 8, 1, 8]));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(__OUT__, scene);
console.log("parity_m8rot.bscene bytes=" + scene.length + " materials=" + engine.materialCount());
""".replace("__OUT__", repr(str(OUT / "parity_m8rot.bscene")))


NODE_MAKE_M4 = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
const mat = engine.materialFind("default");
const jmesh = engine.meshAddPrimitive(1, 0, 0, "m4-joint");
const j0 = engine.entityAdd(jmesh, mat);
const j1 = engine.entityAdd(jmesh, mat);
fail("j0", j0); fail("j1", j1);
engine.entitySetTransform(j0, new Float32Array([-1, 1.2, 0, 0, 0, 0, 1, 0.15, 0.15, 0.15]));
engine.entitySetTransform(j1, new Float32Array([1, 1.2, 0, 0, 0, 0, 1, 0.15, 0.15, 0.15]));
const smesh = engine.meshAddPrimitive(2, 0, 0, "m4-skin");
const sent = engine.entityAdd(smesh, mat);
fail("sent", sent);
const skin = engine.skinAdd(smesh, 2);
fail("skin", skin);
const inv = 1 / 0.15;
const ibm0 = new Float32Array(16);
ibm0[0] = inv; ibm0[5] = inv; ibm0[10] = inv; ibm0[15] = 1;
ibm0[12] = inv; ibm0[13] = -1.2 * inv;
const ibm1 = new Float32Array(16);
ibm1[0] = inv; ibm1[5] = inv; ibm1[10] = inv; ibm1[15] = 1;
ibm1[12] = -inv; ibm1[13] = -1.2 * inv;
fail("joint0", engine.skinSetJoint(skin, 0, -1, j0, ibm0));
fail("joint1", engine.skinSetJoint(skin, 1, -1, j1, ibm1));
const rd = engine.meshRead(smesh);
const n = rd.vertexCount;
const vf = new Float32Array(rd.vertices.buffer, rd.vertices.byteOffset, n * 16);
const joints = new Uint16Array(n * 4);
const weights = new Float32Array(n * 4);
for (let i = 0; i < n; i++) {
  const x = vf[i * 16];
  const j = x < 0 ? 0 : 1;
  joints[i * 4] = j;
  weights[i * 4] = 1;
}
fail("skinAttrs", engine.meshSetSkinAttrs(smesh, joints, weights));
const keys = new Float32Array([0, 1, 1.2, 0, 0.15, 1, 1, 2.0, 0, 0.15]);
const clip = engine.animClipAdd(0, 1, j1, keys, 2);
fail("clip", clip);
const pl = engine.animPlay(clip, 0);
fail("play", pl);
fail("setTime", engine.animSetTime(pl, 0.5));
engine.animUpdate(0);
fail("pause", engine.animPause(pl, 1));
const mmesh = engine.meshAddPrimitive(2, 0, 0, "m4-morph");
const ment = engine.entityAdd(mmesh, mat);
engine.entitySetTransform(ment, new Float32Array([2.6, 0.9, 0, 0, 0, 0, 1, 0.8, 0.8, 0.8]));
const mn = engine.meshInfo(mmesh).vertexCount;
const deltas = new Float32Array(mn * 6);
for (let i = 0; i < mn; i++) deltas[i * 6 + 1] = 0.6;
fail("morph", engine.morphAdd(mmesh, mn, deltas));
fail("weights", engine.entitySetMorphWeights(ment, new Float32Array([0.75, 0, 0, 0, 0, 0, 0, 0])));
const rmesh = engine.meshAddPrimitive(2, 0, 0, "m4-ref");
const rent = engine.entityAdd(rmesh, mat);
engine.entitySetTransform(rent, new Float32Array([-2.6, 0.9, 0, 0, 0, 0, 1, 0.8, 0.8, 0.8]));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(__OUT__, scene);
console.log("parity_m4.bscene bytes=" + scene.length + " skins=" + engine.skinCount() + " morphs=" + engine.morphCount() + " clips=" + engine.animClipCount());
""".replace("__OUT__", repr(str(OUT / "parity_m4.bscene")))


NODE_MAKE_M5GLTF = r"""
import fs from "node:fs";
import { Engine } from "./web/wasm.js";
const bytes = fs.readFileSync("dist/bloodstone.wasm");
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());
const tex = engine.textureCreate(32, 32, true);
const px = new Uint8Array(32 * 32 * 4);
for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
  const o = (y * 32 + x) * 4;
  px[o] = x * 8; px[o + 1] = y * 8; px[o + 2] = 128; px[o + 3] = 255;
}
engine.textureUpload(tex, 0, px);
const pos = new Float32Array([-1.5, 0.02, -1.5, 1.5, 0.02, -1.5, -1.5, 0.02, 1.5, 1.5, 0.02, 1.5]);
const nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
const uv = new Uint16Array([0, 0, 65535, 0, 0, 65535, 65535, 65535]);
const idx = new Uint16Array([0, 1, 2, 1, 3, 2]);
const parts = [pos, nrm, uv, idx];
const views = []; const accessors = []; let off = 0; const pad = (n) => (n + 3) & ~3;
const comps = [5126, 5126, 5123, 5123];
const types = ["VEC3", "VEC3", "VEC2", "SCALAR"];
const counts = [4, 4, 4, 6];
for (let i = 0; i < parts.length; i++) {
  const b = new Uint8Array(parts[i].buffer);
  views.push({ buffer: 0, byteOffset: off, byteLength: b.length });
  accessors.push({ bufferView: i, componentType: comps[i], count: counts[i], type: types[i], normalized: i === 2 });
  off = pad(off + b.length);
}
const bin = new Uint8Array(off);
let at = 0;
for (const p of parts) { bin.set(new Uint8Array(p.buffer), at); at = pad(at + p.byteLength); }
const json = {
  asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: "m5quad" }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { offset: [0.1, 0.2], scale: [0.5, 0.5] } } }, metallicFactor: 0.1, roughnessFactor: 0.6 } }],
  textures: [{ source: 0, sampler: 0 }],
  samplers: [{ wrapS: 33071, wrapT: 33071, magFilter: 9728, minFilter: 9728 }],
  images: [{ uri: "data:image/png;base64," }],
  accessors, bufferViews: views,
  buffers: [{ byteLength: off, uri: "data:application/octet-stream;base64," + Buffer.from(bin).toString("base64") }],
  extensions: { KHR_lights_punctual: { lights: [{ type: "point", color: [1, 0.8, 0.6], intensity: 6, range: 20 }] } },
};
json.nodes[0].extensions = { KHR_lights_punctual: { light: 0 } };
const rc = engine.gltfImportExt(new TextEncoder().encode(JSON.stringify(json)), new Uint8Array(0), [], [], [tex]);
fail("gltfImportExt", rc);
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(__OUT__, scene);
console.log("parity_m5gltf.bscene bytes=" + scene.length + " entities=" + engine.entityCount() + " lights=" + engine.lightCount());
""".replace("__OUT__", repr(str(OUT / "parity_m5gltf.bscene")))


def make_files():
    OUT.mkdir(parents=True, exist_ok=True)
    for script, label in ((NODE_MAKE_SCENE, "parity.bscene"), (NODE_MAKE_M1, "parity_m1.bscene"), (NODE_MAKE_M2, "parity_m2.bscene"), (NODE_MAKE_M3, "parity_m3.bscene"), (NODE_MAKE_M3FX, "parity_m3fx.bscene"), (NODE_MAKE_M4, "parity_m4.bscene"), (NODE_MAKE_M5GLTF, "parity_m5gltf.bscene"), (NODE_MAKE_M7RT, "parity_m7rt.bscene"), (NODE_MAKE_M8ROT, "parity_m8rot.bscene")):
        res = run_node(["--input-type=module", "-e", script], capture_output=True)
        if res.returncode != 0:
            raise RuntimeError(f"{label} を作成できませんでした:\n" + res.stderr)
        if res.stdout.strip():
            print(res.stdout.strip())
    res = run_node(["tools/make_m6_meshopt_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m6meshopt.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m5_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m5.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m8_ktx2_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m8ktx2.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m8_draco_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m8draco.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m9_point_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m9point.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m9_csm_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m9csm.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m9_vsm_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m9vsm.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m10_phys_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m10phys.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m10_trans_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m10trans.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m11_tonemap_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m11 tonemap シーンを作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m11_ssao_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m11ssao.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m11_dof_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m11dof.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m11_probe_scene.mjs"], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m11probe.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m15_big_inst_scene.mjs", str(OUT / "parity_m15big.bscene")], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m15big.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())
    res = run_node(["tools/make_m14_scene.mjs", str(OUT / "parity_m14sm.bscene"), str(OUT / "parity_m14blend.bscene")], capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(f"parity_m14sm/parity_m14blend.bscene を作成できませんでした:\n" + res.stderr)
    if res.stdout.strip():
        print(res.stdout.strip())


def server_alive(port):
    try:
        with urllib.request.urlopen(f"http://localhost:{port}/web/index.html", timeout=1.0) as res:
            return res.status == 200
    except Exception:
        return False


def pick_port():
    env = os.environ.get("BLOODSTONE_PORT")
    if env:
        return int(env)
    return DEFAULT_PORT


WEB_SCRIPT = r"""
const fs = await import("node:fs");
const OUT = __OUT__;
const PORT = __PORT__;
const W = __W__;
const H = __H__;
const SCENE = __SCENE__;
const PREFIX = __PREFIX__;
const NAME = "bloodstone parity";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
let task;
if (!entry) task = await createTaskSpace(NAME);
else if (entry.ownership === "user") task = await claimTaskSpace(NAME);
else if (entry.ownership === "agentDelegatedToUser") task = await takeOverTaskSpace(NAME);
else {
  try {
    task = await useTaskSpace(NAME);
  } catch (err) {
    task = await claimTaskSpace(NAME);
  }
}
let page;
try {
  page = task.page("p1");
} catch (err) {
  const tabs = await task.tabs();
  page = task.page(tabs[0].label);
}
let failed = false;
const done = [];
for (const view of ["lit", "albedo", "normal", "shadow"]) {
  const scene = encodeURIComponent(SCENE);
  const url = `http://localhost:${PORT}/web/?mode=plain&w=${W}&h=${H}&steps=0&view=${view}&scene=${scene}`;
  await page.goto(url);
  await page.waitForFunction(() => window.__bloodstoneReady === "1" || !!window.__bloodstoneError, undefined, { timeout: 20000 });
  const status = await page.evaluate(() => {
    const c = document.getElementById("view");
    return { ready: window.__bloodstoneReady, error: window.__bloodstoneError, w: c ? c.width : 0, h: c ? c.height : 0 };
  });
  if (status.error || status.ready !== "1" || status.w !== W || status.h !== H) {
    console.log("WEB_FAIL " + view + " " + JSON.stringify(status));
    failed = true;
    continue;
  }
  const data = await page.evaluate(() => document.getElementById("view").toDataURL("image/png"));
  fs.writeFileSync(`${OUT}/${PREFIX}_web_${view}.png`, Buffer.from(data.split(",")[1], "base64"));
  done.push(view);
}
console.log("WEB_DONE " + done.join(","));
if (failed) process.exit(1);
"""

FINISH_SCRIPT = r"""
const NAME = "bloodstone parity";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
if (entry) {
  const task = await useTaskSpace(NAME);
  await task.finish({ keep: [] });
}
console.log("parity space finished");
"""


WGPU_SCRIPT = r"""
const fs = await import("node:fs");
const OUT = __OUT__;
const PORT = __PORT__;
const W = __W__;
const H = __H__;
const SCENE = __SCENE__;
const PREFIX = __PREFIX__;
const NAME = "bloodstone parity wgpu";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
let task;
if (!entry) task = await createTaskSpace(NAME);
else if (entry.ownership === "user") task = await claimTaskSpace(NAME);
else if (entry.ownership === "agentDelegatedToUser") task = await takeOverTaskSpace(NAME);
else {
  try {
    task = await useTaskSpace(NAME);
  } catch (err) {
    task = await claimTaskSpace(NAME);
  }
}
let page;
try {
  page = task.page("p1");
} catch (err) {
  const tabs = await task.tabs();
  page = task.page(tabs[0].label);
}
await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: [
  "window.__e2eErrors = [];",
  "window.addEventListener('error', (e) => window.__e2eErrors.push('error: ' + e.message));",
  "window.addEventListener('unhandledrejection', (e) => window.__e2eErrors.push('rejection: ' + ((e.reason && e.reason.message) || e.reason)));",
].join("\n") });
let failed = false;
const done = [];
async function shoot(url, file) {
  await page.goto(url);
  await page.waitForFunction(() => window.__bloodstoneReady === "1" || !!window.__bloodstoneError, undefined, { timeout: 20000 });
  const status = await page.evaluate(() => {
    const c = document.getElementById("view");
    const r = c.getBoundingClientRect();
    return { ready: window.__bloodstoneReady, error: window.__bloodstoneError, w: c ? c.width : 0, h: c ? c.height : 0,
             x: r.x, y: r.y, cw: r.width, ch: r.height, errors: (window.__e2eErrors || []).slice(0, 3) };
  });
  if (status.error || status.ready !== "1" || status.w !== W || status.h !== H || (status.errors && status.errors.length)) {
    console.log("WEBGPU_FAIL " + file + " " + JSON.stringify(status));
    return false;
  }
  const shot = await page.cdp("Page.captureScreenshot", {
    format: "png",
    clip: { x: status.x, y: status.y, width: status.cw, height: status.ch, scale: 1 },
    captureBeyondViewport: true,
  });
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return true;
}
// Both backends captured through the same compositor path (CDP screenshot) so color
// management cancels; toDataURL (raw buffer) vs screenshot would not be comparable.
for (const view of ["lit", "albedo", "normal", "shadow"]) {
  const scene = encodeURIComponent(SCENE);
  const base = `http://localhost:${PORT}/web/?mode=plain&w=${W}&h=${H}&steps=0&view=${view}&scene=${scene}`;
  const okWeb = await shoot(`${base}`, `${OUT}/${PREFIX}_shotweb_${view}.png`);
  const okGpu = await shoot(`${base}&backend=webgpu`, `${OUT}/${PREFIX}_webgpu_${view}.png`);
  if (okWeb && okGpu) done.push(view); else failed = true;
}
console.log("WEBGPU_DONE " + done.join(","));
if (failed) process.exit(1);
"""

FINISH_WGPU_SCRIPT = r"""
const NAME = "bloodstone parity wgpu";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
if (entry) {
  const task = await useTaskSpace(NAME);
  await task.finish({ keep: [] });
}
console.log("parity wgpu space finished");
"""


LOADER_SCRIPT = r"""
import fs from "node:fs";
const OUT = __OUT__;
const PORT = __PORT__;
const W = __W__;
const H = __H__;
const PREFIX = __PREFIX__;
const NAME = "bloodstone parity loader";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
let task;
if (!entry) task = await createTaskSpace(NAME);
else if (entry.ownership === "user") task = await claimTaskSpace(NAME);
else if (entry.ownership === "agentDelegatedToUser") task = await takeOverTaskSpace(NAME);
else {
  try {
    task = await useTaskSpace(NAME);
  } catch (err) {
    task = await claimTaskSpace(NAME);
  }
}
let page;
try {
  page = task.page("p1");
} catch (err) {
  const tabs = await task.tabs();
  page = task.page(tabs[0].label);
}
await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: [
  "window.__e2eErrors = [];",
  "window.addEventListener('error', (e) => window.__e2eErrors.push('error: ' + e.message));",
  "window.addEventListener('unhandledrejection', (e) => window.__e2eErrors.push('rejection: ' + ((e.reason && e.reason.message) || e.reason)));",
].join("\n") });
let failed = false;
const done = [];
async function shoot(scenePath, tag) {
  const scene = encodeURIComponent(scenePath);
  const url = `http://localhost:${PORT}/web/?mode=plain&w=${W}&h=${H}&steps=0&view=lit&scene=${scene}`;
  await page.goto(url);
  await page.waitForFunction(() => window.__bloodstoneReady === "1" || !!window.__bloodstoneError, undefined, { timeout: 20000 });
  const status = await page.evaluate(() => {
    const c = document.getElementById("view");
    const r = c.getBoundingClientRect();
    return { ready: window.__bloodstoneReady, error: window.__bloodstoneError, w: c ? c.width : 0, h: c ? c.height : 0,
             x: r.x, y: r.y, cw: r.width, ch: r.height, errors: (window.__e2eErrors || []).slice(0, 3) };
  });
  const file = `${OUT}/${PREFIX}_loader_${tag}_lit.png`;
  if (status.error || status.ready !== "1" || status.w !== W || status.h !== H || (status.errors && status.errors.length)) {
    console.log("LOADER_FAIL " + file + " " + JSON.stringify(status));
    return false;
  }
  const shot = await page.cdp("Page.captureScreenshot", {
    format: "png",
    clip: { x: status.x, y: status.y, width: status.cw, height: status.ch, scale: 1 },
    captureBeyondViewport: true,
  });
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
  return true;
}
for (const [tag, sp] of [["glb", "/tests/fixtures/usd/cross.glb"], ["fbx", "/tests/fixtures/usd/cross.fbx"],
                         ["usda", "/tests/fixtures/usd/cross.usda"], ["usdc", "/tests/fixtures/usd/cross.usdc"]]) {
  if (await shoot(sp, tag)) done.push(tag); else failed = true;
}
console.log("LOADER_DONE " + done.join(","));
if (failed) process.exit(1);
"""

FINISH_LOADER_SCRIPT = r"""
const NAME = "bloodstone parity loader";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
if (entry) {
  const task = await useTaskSpace(NAME);
  await task.finish({ keep: [] });
}
console.log("parity loader space finished");
"""


def capture_loaders(port):
    script = (LOADER_SCRIPT
              .replace("__OUT__", repr(str(OUT)))
              .replace("__PORT__", str(port))
              .replace("__W__", str(WIDTH))
              .replace("__H__", str(HEIGHT))
              .replace("__PREFIX__", repr("parity_m16")))
    res = subprocess.run(["ego-browser", "nodejs"], input=script, text=True, capture_output=True, cwd=str(ROOT), timeout=240)
    sys.stdout.write(res.stdout)
    if res.returncode != 0:
        sys.stderr.write(res.stderr)
        raise RuntimeError("ローダーパリティのスクリーンショット取得に失敗しました。")
    fin = subprocess.run(["ego-browser", "nodejs"], input=FINISH_LOADER_SCRIPT, text=True, capture_output=True, cwd=str(ROOT), timeout=60)
    if fin.returncode == 0:
        sys.stdout.write(fin.stdout)


def compare_loader(fmt, mae_limit=LOADER_MAE_LIMIT, p99_limit=LOADER_P99_LIMIT, large_limit=LOADER_LARGE_LIMIT):
    ref = OUT / "parity_m16_loader_glb_lit.png"
    got = OUT / f"parity_m16_loader_{fmt}_lit.png"
    if not ref.exists() or not got.exists():
        print(f"parity_m16({fmt}) lit  画像不足 NG [loader]")
        return False
    diff = ImageChops.difference(Image.open(ref).convert("RGB"), Image.open(got).convert("RGB"))
    mae, p99, large = _diff_stats(diff)
    ok = mae <= mae_limit and p99 <= p99_limit and large < large_limit
    print(f"parity_m16({fmt:4s}) lit  MAE={mae:6.3f}/255  p99={p99:3d}/255  diff>{LARGE_DIFF}={large * 100:5.2f}%  {'OK' if ok else 'NG'} [loader]")
    if ok:
        down = OUT / f"parity_m16_loader_diff_{fmt}_lit.png"
        if down.exists():
            down.unlink()
    else:
        diff_path = OUT / f"parity_m16_loader_diff_{fmt}_lit.png"
        diff.point(lambda v: min(255, v * 8)).save(diff_path)
        print(f"  差分画像を保存しました: {diff_path}")
    return ok


def capture_webgpu(port, scene_url, prefix):
    script = (WGPU_SCRIPT
              .replace("__OUT__", repr(str(OUT)))
              .replace("__PORT__", str(port))
              .replace("__W__", str(WIDTH))
              .replace("__H__", str(HEIGHT))
              .replace("__SCENE__", repr(scene_url))
              .replace("__PREFIX__", repr(prefix)))
    res = subprocess.run(["ego-browser", "nodejs"], input=script, text=True, capture_output=True, cwd=str(ROOT), timeout=240)
    sys.stdout.write(res.stdout)
    if res.returncode != 0:
        sys.stderr.write(res.stderr)
        raise RuntimeError("WebGPU のスクリーンショット取得に失敗しました。")
    fin = subprocess.run(["ego-browser", "nodejs"], input=FINISH_WGPU_SCRIPT, text=True, capture_output=True, cwd=str(ROOT), timeout=60)
    if fin.returncode == 0:
        sys.stdout.write(fin.stdout)


def capture_web(port, scene_url, prefix):
    script = (WEB_SCRIPT
              .replace("__OUT__", repr(str(OUT)))
              .replace("__PORT__", str(port))
              .replace("__W__", str(WIDTH))
              .replace("__H__", str(HEIGHT))
              .replace("__SCENE__", repr(scene_url))
              .replace("__PREFIX__", repr(prefix)))
    res = subprocess.run(["ego-browser", "nodejs"], input=script, text=True, capture_output=True, cwd=str(ROOT), timeout=180)
    sys.stdout.write(res.stdout)
    if res.returncode != 0:
        sys.stderr.write(res.stderr)
        raise RuntimeError("Web のスクリーンショット取得に失敗しました。")
    fin = subprocess.run(["ego-browser", "nodejs"], input=FINISH_SCRIPT, text=True, capture_output=True, cwd=str(ROOT), timeout=60)
    if fin.returncode == 0:
        sys.stdout.write(fin.stdout)


def render_native(scene, prefix):
    if not VIEWER.exists():
        raise RuntimeError("dist/bloodstone-view がありません。先に ./native/build.sh を実行してください。")
    for mode in MODES:
        png = OUT / f"{prefix}_native_{mode}.png"
        res = subprocess.run(
            [str(VIEWER), "--offscreen", str(png), "--scene", str(scene),
             "--width", str(WIDTH), "--height", str(HEIGHT), "--view", mode],
            cwd=str(ROOT), text=True, capture_output=True,
        )
        if res.returncode != 0:
            raise RuntimeError(f"ネイティブ描画に失敗しました（{prefix}/{mode}、終了コード {res.returncode}）:\n{res.stderr}")


def render_native_gl(scene, prefix):
    if not VIEWER_GL.exists():
        raise RuntimeError("dist/bloodstone-gl がありません。先に ./native/gl/build.sh を実行してください。")
    for mode in MODES:
        png = OUT / f"{prefix}_native_{mode}.png"
        res = subprocess.run(
            [str(VIEWER_GL), "--offscreen", str(png), "--scene", str(scene),
             "--width", str(WIDTH), "--height", str(HEIGHT), "--view", mode],
            cwd=str(ROOT), text=True, capture_output=True,
        )
        if res.returncode != 0:
            raise RuntimeError(f"GL ネイティブ描画に失敗しました（{prefix}/{mode}、終了コード {res.returncode}）:\n{res.stderr}")


def _diff_stats(diff):
    pixels = diff.getdata()
    total = WIDTH * HEIGHT
    hist = [0] * 256
    sum_diff = 0
    for r, g, b in pixels:
        d = r if r >= g and r >= b else (g if g >= b else b)
        hist[d] += 1
        sum_diff += d
    mae = sum_diff / total
    target = math.ceil(0.99 * total)
    acc = 0
    p99 = 0
    for v in range(256):
        acc += hist[v]
        if acc >= target:
            p99 = v
            break
    large = sum(hist[LARGE_DIFF + 1:]) / total
    return mae, p99, large


def compare(prefix, mode, mae_limit=MAE_LIMIT, p99_limit=P99_LIMIT, large_limit=LARGE_LIMIT):
    web_path = OUT / f"{prefix}_web_{mode}.png"
    native_path = OUT / f"{prefix}_native_{mode}.png"
    diff_path = OUT / f"{prefix}_diff_{mode}.png"
    web = Image.open(web_path).convert("RGB")
    native = Image.open(native_path).convert("RGB")
    if web.size != (WIDTH, HEIGHT) or native.size != (WIDTH, HEIGHT):
        raise RuntimeError(f"{mode}: 画像サイズが {WIDTH}x{HEIGHT} ではありません（Web {web.size}、ネイティブ {native.size}）")
    diff = ImageChops.difference(web, native)
    mae, p99, large = _diff_stats(diff)
    ok = mae <= mae_limit and p99 <= p99_limit and large < large_limit
    print(f"{prefix:9s} {mode:6s} MAE={mae:6.3f}/255  p99={p99:3d}/255  diff>{LARGE_DIFF}={large * 100:5.2f}%  {'OK' if ok else 'NG'}")
    if ok:
        if diff_path.exists():
            diff_path.unlink()
    else:
        amp = diff.point(lambda v: min(255, v * 8))
        amp.save(diff_path)
        print(f"  差分画像を保存しました: {diff_path}")
    return ok


def compare_webgpu(prefix, mode, mae_limit=WGPU_MAE_LIMIT, p99_limit=WGPU_P99_LIMIT, large_limit=WGPU_LARGE_LIMIT):
    a_path = OUT / f"{prefix}_shotweb_{mode}.png"
    b_path = OUT / f"{prefix}_webgpu_{mode}.png"
    diff_path = OUT / f"{prefix}_wgpu_diff_{mode}.png"
    a = Image.open(a_path).convert("RGB")
    b = Image.open(b_path).convert("RGB")
    if a.size != (WIDTH, HEIGHT) or b.size != (WIDTH, HEIGHT):
        raise RuntimeError(f"{mode}: 画像サイズが {WIDTH}x{HEIGHT} ではありません（WebGL2 shot {a.size}、WebGPU {b.size}）")
    diff = ImageChops.difference(a, b)
    mae, p99, large = _diff_stats(diff)
    ok = mae <= mae_limit and p99 <= p99_limit and large < large_limit
    print(f"{prefix:9s} {mode:6s} MAE={mae:6.3f}/255  p99={p99:3d}/255  diff>{LARGE_DIFF}={large * 100:5.2f}%  {'OK' if ok else 'NG'} [wgpu]")
    if ok:
        if diff_path.exists():
            diff_path.unlink()
    else:
        amp = diff.point(lambda v: min(255, v * 8))
        amp.save(diff_path)
        print(f"  差分画像を保存しました: {diff_path}")
    return ok


def main():
    port = pick_port()
    server_proc = None
    if not server_alive(port):
        log = open(os.path.join(tempfile.gettempdir(), "bloodstone-serve-parity.log"), "w")
        server_proc = subprocess.Popen(
            ["node", "tools/serve.mjs", "--port", str(port), "--quiet"],
            cwd=str(ROOT), stdout=log, stderr=log,
        )
        try:
            for _ in range(50):
                if server_alive(port):
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError(f"ローカルサーバーがポート {port} で起動しませんでした。")
        except Exception:
            server_proc.terminate()
            raise
    try:
        make_files()
        results = []
        for prefix in ("parity", "parity_m1", "parity_m2", "parity_m3", "parity_m4"):
            capture_web(port, f"/tests/fixtures/out/{prefix}.bscene", prefix)
            render_native(OUT / f"{prefix}.bscene", prefix)
            results.extend(compare(prefix, mode) for mode in MODES)
        # M2 はフィルタ付きテクスチャを含むため GL は許容誤差で比較する
        capture_web(port, "/tests/fixtures/out/parity_m2.bscene", "parity_m2gl")
        render_native_gl(OUT / "parity_m2.bscene", "parity_m2gl")
        results.extend(compare("parity_m2gl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m3.bscene", "parity_m3gl")
        render_native_gl(OUT / "parity_m3.bscene", "parity_m3gl")
        results.extend(compare("parity_m3gl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m3fx.bscene", "parity_m3fx")
        render_native(OUT / "parity_m3fx.bscene", "parity_m3fx")
        results.extend(compare("parity_m3fx", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m3fx.bscene", "parity_m3fxgl")
        render_native_gl(OUT / "parity_m3fx.bscene", "parity_m3fxgl")
        results.extend(compare("parity_m3fxgl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m4.bscene", "parity_m4gl")
        render_native_gl(OUT / "parity_m4.bscene", "parity_m4gl")
        results.extend(compare("parity_m4gl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m5gltf.bscene", "parity_m5gltf")
        render_native(OUT / "parity_m5gltf.bscene", "parity_m5gltf")
        results.extend(compare("parity_m5gltf", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m5gltf.bscene", "parity_m5gltfgl")
        render_native_gl(OUT / "parity_m5gltf.bscene", "parity_m5gltfgl")
        results.extend(compare("parity_m5gltfgl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m5.bscene", "parity_m5")
        render_native(OUT / "parity_m5.bscene", "parity_m5")
        results.extend(compare("parity_m5", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m5.bscene", "parity_m5gl")
        render_native_gl(OUT / "parity_m5.bscene", "parity_m5gl")
        results.extend(compare("parity_m5gl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m6meshopt.bscene", "parity_m6meshopt")
        render_native(OUT / "parity_m6meshopt.bscene", "parity_m6meshopt")
        results.extend(compare("parity_m6meshopt", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m6meshopt.bscene", "parity_m6meshoptgl")
        render_native_gl(OUT / "parity_m6meshopt.bscene", "parity_m6meshoptgl")
        results.extend(compare("parity_m6meshoptgl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m8ktx2.bscene", "parity_m8ktx2")
        render_native(OUT / "parity_m8ktx2.bscene", "parity_m8ktx2")
        results.extend(compare("parity_m8ktx2", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m8ktx2.bscene", "parity_m8ktx2gl")
        render_native_gl(OUT / "parity_m8ktx2.bscene", "parity_m8ktx2gl")
        results.extend(compare("parity_m8ktx2gl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m8draco.bscene", "parity_m8draco")
        render_native(OUT / "parity_m8draco.bscene", "parity_m8draco")
        results.extend(compare("parity_m8draco", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m8draco.bscene", "parity_m8dracogl")
        render_native_gl(OUT / "parity_m8draco.bscene", "parity_m8dracogl")
        results.extend(compare("parity_m8dracogl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m9point.bscene", "parity_m9point")
        render_native(OUT / "parity_m9point.bscene", "parity_m9point")
        results.extend(compare("parity_m9point", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m9point.bscene", "parity_m9pointgl")
        render_native_gl(OUT / "parity_m9point.bscene", "parity_m9pointgl")
        results.extend(compare("parity_m9pointgl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m9csm.bscene", "parity_m9csm")
        render_native(OUT / "parity_m9csm.bscene", "parity_m9csm")
        results.extend(compare("parity_m9csm", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m9csm.bscene", "parity_m9csmgl")
        render_native_gl(OUT / "parity_m9csm.bscene", "parity_m9csmgl")
        results.extend(compare("parity_m9csmgl", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m9vsm.bscene", "parity_m9vsm")
        render_native(OUT / "parity_m9vsm.bscene", "parity_m9vsm")
        results.extend(compare("parity_m9vsm", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m9vsm.bscene", "parity_m9vsmgl")
        render_native_gl(OUT / "parity_m9vsm.bscene", "parity_m9vsmgl")
        results.extend(compare("parity_m9vsmgl", mode) for mode in MODES)
        # M7 RT: RGBA16F + MSAA4 + post tonemap. lit のみ比較（debug view は RT present の対象外）。
        capture_web(port, "/tests/fixtures/out/parity_m7rt.bscene", "parity_m7rt")
        render_native(OUT / "parity_m7rt.bscene", "parity_m7rt")
        results.append(compare("parity_m7rt", "lit"))
        capture_web(port, "/tests/fixtures/out/parity_m7rt.bscene", "parity_m7rtgl")
        render_native_gl(OUT / "parity_m7rt.bscene", "parity_m7rtgl")
        results.append(compare("parity_m7rtgl", "lit"))
        # M8 rotation: core-computed UV rotation matrix, all 4 modes.
        capture_web(port, "/tests/fixtures/out/parity_m8rot.bscene", "parity_m8rot")
        render_native(OUT / "parity_m8rot.bscene", "parity_m8rot")
        results.extend(compare("parity_m8rot", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m8rot.bscene", "parity_m8rotgl")
        render_native_gl(OUT / "parity_m8rot.bscene", "parity_m8rotgl")
        results.extend(compare("parity_m8rotgl", mode) for mode in MODES)
        # M10a physical: clearcoat lobe + ior/specularIntensity Fresnel, all 4 modes.
        capture_web(port, "/tests/fixtures/out/parity_m10phys.bscene", "parity_m10phys")
        render_native(OUT / "parity_m10phys.bscene", "parity_m10phys")
        results.extend(compare("parity_m10phys", mode) for mode in MODES)
        capture_web(port, "/tests/fixtures/out/parity_m10phys.bscene", "parity_m10physgl")
        render_native_gl(OUT / "parity_m10phys.bscene", "parity_m10physgl")
        results.extend(compare("parity_m10physgl", mode) for mode in MODES)
        # M10b transmission: scene-color copy + transmissive pass (lit only; debug views bypass transmission).
        capture_web(port, "/tests/fixtures/out/parity_m10trans.bscene", "parity_m10trans")
        render_native(OUT / "parity_m10trans.bscene", "parity_m10trans")
        results.append(compare("parity_m10trans", "lit"))
        capture_web(port, "/tests/fixtures/out/parity_m10trans.bscene", "parity_m10transgl")
        render_native_gl(OUT / "parity_m10trans.bscene", "parity_m10transgl")
        results.append(compare("parity_m10transgl", "lit"))
        # M11 tonemap: AgX (mode 4) / Neutral (mode 5), lit only.
        for tm in ("parity_m11agx", "parity_m11neutral"):
            capture_web(port, f"/tests/fixtures/out/{tm}.bscene", tm)
            render_native(OUT / f"{tm}.bscene", tm)
            results.append(compare(tm, "lit"))
            capture_web(port, f"/tests/fixtures/out/{tm}.bscene", tm + "gl")
            render_native_gl(OUT / f"{tm}.bscene", tm + "gl")
            results.append(compare(tm + "gl", "lit"))
        # M11 SSAO: contact occlusion, lit only.
        capture_web(port, "/tests/fixtures/out/parity_m11ssao.bscene", "parity_m11ssao")
        render_native(OUT / "parity_m11ssao.bscene", "parity_m11ssao")
        results.append(compare("parity_m11ssao", "lit"))
        capture_web(port, "/tests/fixtures/out/parity_m11ssao.bscene", "parity_m11ssaogl")
        render_native_gl(OUT / "parity_m11ssao.bscene", "parity_m11ssaogl")
        results.append(compare("parity_m11ssaogl", "lit"))
        # M11 DOF: focus blur, lit only.
        capture_web(port, "/tests/fixtures/out/parity_m11dof.bscene", "parity_m11dof")
        render_native(OUT / "parity_m11dof.bscene", "parity_m11dof")
        results.append(compare("parity_m11dof", "lit"))
        capture_web(port, "/tests/fixtures/out/parity_m11dof.bscene", "parity_m11dofgl")
        render_native_gl(OUT / "parity_m11dof.bscene", "parity_m11dofgl")
        results.append(compare("parity_m11dofgl", "lit"))
        # M11 LightProbe: SH9 ambient, lit only.
        capture_web(port, "/tests/fixtures/out/parity_m11probe.bscene", "parity_m11probe")
        render_native(OUT / "parity_m11probe.bscene", "parity_m11probe")
        results.append(compare("parity_m11probe", "lit"))
        capture_web(port, "/tests/fixtures/out/parity_m11probe.bscene", "parity_m11probegl")
        render_native_gl(OUT / "parity_m11probe.bscene", "parity_m11probegl")
        results.append(compare("parity_m11probegl", "lit"))
        # M15 batch 16384: full batch pool through header-driven upload (lit only).
        capture_web(port, "/tests/fixtures/out/parity_m15big.bscene", "parity_m15big")
        render_native(OUT / "parity_m15big.bscene", "parity_m15big")
        results.append(compare("parity_m15big", "lit"))
        capture_web(port, "/tests/fixtures/out/parity_m15big.bscene", "parity_m15biggl")
        render_native_gl(OUT / "parity_m15big.bscene", "parity_m15biggl")
        results.append(compare("parity_m15biggl", "lit"))
        # A35: scene v13 SM/tree/mask round-trip and legacy blend stack (lit).
        for px in ("parity_m14sm", "parity_m14blend"):
            capture_web(port, f"/tests/fixtures/out/{px}.bscene", px)
            render_native(OUT / f"{px}.bscene", px)
            results.extend(compare(px, mode) for mode in MODES)
            capture_web(port, f"/tests/fixtures/out/{px}.bscene", px + "gl")
            render_native_gl(OUT / f"{px}.bscene", px + "gl")
            results.extend(compare(px + "gl", mode) for mode in MODES)
        # L2/L3: glb/fbx/usda/usdc 同一アセットの WebGL2 描画一致性（lit）。
        capture_loaders(port)
        results.extend(compare_loader(fmt) for fmt in ("fbx", "usda", "usdc"))
        # W37: WebGPU host vs WebGL2, pixel-level (MAE gate, not byte-identical).
        wgpu_all = ("parity", "parity_m1", "parity_m2", "parity_m3", "parity_m4", "parity_m3fx",
                    "parity_m5gltf", "parity_m5", "parity_m6meshopt", "parity_m8ktx2", "parity_m8draco",
                    "parity_m9point", "parity_m9csm", "parity_m9vsm", "parity_m8rot", "parity_m10phys",
                    "parity_m14sm", "parity_m14blend")
        wgpu_lit = ("parity_m7rt", "parity_m10trans", "parity_m11agx", "parity_m11neutral",
                    "parity_m11ssao", "parity_m11dof", "parity_m11probe", "parity_m15big")
        wgpu_sprite = {"parity_m3fx": (WGPU_MAE_LIMIT, WGPU_SPRITE_P99_LIMIT, WGPU_SPRITE_LARGE_LIMIT)}
        for prefix in wgpu_all:
            capture_webgpu(port, f"/tests/fixtures/out/{prefix}.bscene", prefix)
            lim = wgpu_sprite.get(prefix)
            if lim:
                results.extend(compare_webgpu(prefix, mode, *lim) for mode in MODES)
            else:
                results.extend(compare_webgpu(prefix, mode) for mode in MODES)
        for prefix in wgpu_lit:
            capture_webgpu(port, f"/tests/fixtures/out/{prefix}.bscene", prefix)
            results.append(compare_webgpu(prefix, "lit"))
    finally:
        if server_proc is not None:
            server_proc.terminate()
            try:
                server_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server_proc.kill()
    if all(results):
        print("parity: ok")
        return 0
    print("parity: failed")
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001
        print(f"parity: error: {exc}", file=sys.stderr)
        sys.exit(1)
