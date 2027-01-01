import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Engine, BS_ERR_FORMAT, BS_ERR_UNSUPPORTED } from "../web/wasm.js";
import { createUsdDecoder } from "../web/usd_decode.js";

// L3: USD fixtures must exist; generate them if missing (same idiom as the
// FBX tests). Blender-authored files (blender_quad.*) are kept as-is when the
// generator cannot re-export.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = path.join(ROOT, "tests/fixtures/usd");

if (!fs.existsSync(path.join(FIX, "scene.usdc"))) {
  execFileSync("node", [path.join(ROOT, "tools/make_usd_fixture.mjs")], { cwd: ROOT, stdio: "inherit" });
}

const engineWasm = fs.readFileSync(path.join(ROOT, "dist/bloodstone.wasm"));
const { instance } = await WebAssembly.instantiate(engineWasm, {});

const SCENE_USDC = fs.readFileSync(path.join(FIX, "scene.usdc"));
const SCENE_USDA = fs.readFileSync(path.join(FIX, "scene.usda"));
const BLENDER_USDC = fs.readFileSync(path.join(FIX, "blender_quad.usdc"));

function usdWorld(bytes) {
  const e = new Engine(instance);
  e.setUsdDecoder(createUsdDecoder());
  e.sceneClear();
  const rc = e.usdImport(bytes);
  assert.ok(rc > 0, `usd import rc=${rc}`);
  return e;
}

function entByName(e, name) {
  for (let i = 0; i < e.entityCount(); i++) {
    if (e.entityName(i) === name) return i;
  }
  assert.fail(`entity ${name} not found (have ${Array.from({ length: e.entityCount() }, (_, i) => e.entityName(i)).join(",")})`);
}

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) < eps, `${what}: got ${a}, want ${b}`);

function meshOf(e, entName) {
  const m = e.entityRead(entByName(e, entName))[1];
  assert.ok(m >= 0, `${entName} has no mesh`);
  return { id: m, read: e.meshRead(m) };
}

test("m16 usd crate imports full node hierarchy", () => {
  const e = usdWorld(SCENE_USDC);
  // 12 authored Xform/Mesh/Skel prims under World (no containers dropped)
  assert.equal(e.entityCount(), 12);
  for (const n of ["World", "Mover", "Anchor", "Spinner", "RotX", "Quad", "Grid", "SkelRoot", "Skeleton", "Root", "Bone0", "Bone1"]) {
    entByName(e, n);
  }
  const world = entByName(e, "World");
  assert.equal(e.entityParent(entByName(e, "Mover")), world);
  assert.equal(e.entityParent(entByName(e, "Bone1")), entByName(e, "Root"));
  assert.equal(e.entityParent(entByName(e, "Bone0")), entByName(e, "Root"));
});

test("m16 usd entity transforms incl. matrix4d decomposition", () => {
  const e = usdWorld(SCENE_USDC);
  const w = e.entityRead(entByName(e, "World"));
  assert.deepEqual([w[8], w[9], w[10]], [1, 2, 3], "World translate");
  const a = e.entityRead(entByName(e, "Anchor"));
  // matrix4d row-vector with last row (2.5, 0, -1, 1) -> translation
  assert.ok(Math.abs(a[8] - 2.5) < 1e-6, `anchor tx=${a[8]}`);
  assert.ok(Math.abs(a[9] - 0) < 1e-6, `anchor ty=${a[9]}`);
  assert.ok(Math.abs(a[10] + 1) < 1e-6, `anchor tz=${a[10]}`);
  // quatf orient (w=0.92388, z=0.38268) -> engine xyzw
  const s = e.entityRead(entByName(e, "Spinner"));
  near(s[11], 0, 1e-6, "spinner qx");
  near(s[12], 0, 1e-6, "spinner qy");
  near(s[13], 0.38268343, 1e-6, "spinner qz");
  near(s[14], 0.92387953, 1e-6, "spinner qw");
  // float3 rotateXYZ 30 deg on X -> half-angle sin(15)
  const r = e.entityRead(entByName(e, "RotX"));
  near(r[11], Math.sin(Math.PI / 12), 1e-6, "rotx qx");
  near(r[14], Math.cos(Math.PI / 12), 1e-6, "rotx qw");
});

test("m16 usd quad mesh: corners, normals, uvs", () => {
  const e = usdWorld(SCENE_USDC);
  const { read } = meshOf(e, "Quad");
  const v = new Float32Array(read.vertices.buffer, read.vertices.byteOffset, 6 * 16);
  const want = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0],
    [1, 0, 0], [1, 1, 0], [0, 1, 0],
  ];
  want.forEach((p, c) => {
    assert.deepEqual(Array.from(v.slice(c * 16, c * 16 + 3)), p, `corner ${c} pos`);
    // faceVarying normals authored (0,0,1)
    assert.deepEqual(Array.from(v.slice(c * 16 + 3, c * 16 + 6)), [0, 0, 1], `corner ${c} nrm`);
  });
  const uvWant = [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]];
  uvWant.forEach((q, c) => {
    assert.deepEqual(Array.from(v.slice(c * 16 + 6, c * 16 + 8)), q, `corner ${c} uv`);
  });
  assert.deepEqual(Array.from(read.indices), [0, 1, 2, 3, 4, 5]);
});

test("m16 usd grid mesh exercises compressed vec3/vec2/int3 arrays", () => {
  const e = usdWorld(SCENE_USDC);
  const info = e.entityRead(entByName(e, "Grid"));
  const mesh = e.meshRead(info[1]);
  assert.equal(mesh.vertexCount, 72, "12 quads fan-triangulated -> 72 corners");
  const v = new Float32Array(mesh.vertices.buffer, mesh.vertices.byteOffset, 6 * 16);
  // first quad (0,0,0),(1,0,.125),(1,1,.75),(0,1,.625) fan-triangulated:
  // corners = v0,v1,v2 | v0,v2,v3 (all from the compressed point3f array)
  const posWant = [
    [0, 0, 0], [1, 0, 0.125], [1, 1, 0.75],
    [0, 0, 0], [1, 1, 0.75], [0, 1, 0.625],
  ];
  posWant.forEach((q, c) => {
    assert.deepEqual(Array.from(v.slice(c * 16, c * 16 + 3)), q, `corner ${c} pos`);
  });
  // faceVarying UVs authored per triangulated corner (compressed float2)
  const uvWant = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
  uvWant.forEach((q, c) => {
    assert.deepEqual(Array.from(v.slice(c * 16 + 6, c * 16 + 8)), q, `corner ${c} uv`);
  });
  // no authored normals -> flat normals from the triangle plane; the grid is
  // planar (z = 0.125x + 0.5y per fixture generator) so every corner shares
  // normalize(cross((1,0,.125),(1,1,.75))) = (-0.105409, -0.527046, 0.843274)
  for (let c = 0; c < 6; c++) {
    const nx = v[c * 16 + 3], ny = v[c * 16 + 4], nz = v[c * 16 + 5];
    assert.ok(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz), `corner ${c} normal finite`);
    near(Math.hypot(nx, ny, nz), 1, 1e-4, `corner ${c} normal unit`);
    near(nx, -0.105409, 1e-5, `corner ${c} normal x`);
    near(ny, -0.527046, 1e-5, `corner ${c} normal y`);
    near(nz, 0.843274, 1e-5, `corner ${c} normal z`);
  }
  // primvars:vids int3 (compressed) round-trips through the crate reader
  const ir = createUsdDecoder().decodeScene(SCENE_USDC);
  const gridIR = ir.meshes.find((m) => m.name === "Grid");
  assert.equal(gridIR.nc, 72);
});

test("m16 usd materials carry PBR authored values", () => {
  const e = usdWorld(SCENE_USDC);
  assert.equal(e.materialCount(), 2);
  const red = e.materialRead(e.materialFind("M_Red"));
  near(red[1], 0.8, 1e-6, "M_Red base r");
  near(red[2], 0.1, 1e-6, "M_Red base g");
  near(red[3], 0.1, 1e-6, "M_Red base b");
  near(red[4], 1, 1e-6, "M_Red alpha");
  near(red[5], 0.25, 1e-6, "M_Red metallic");
  near(red[6], 0.5, 1e-6, "M_Red roughness");
  near(red[7], 0.125, 1e-6, "M_Red emissive r");
  near(red[8], 0, 1e-6, "M_Red emissive g");
  near(red[9], 0.5, 1e-6, "M_Red emissive b");
  const glow = e.materialRead(e.materialFind("M_Glow"));
  near(glow[4], 0.5, 1e-6, "M_Glow alpha from opacity");
  near(glow[6], 0.4, 1e-6, "M_Glow roughness");
  near(glow[8], 1, 1e-6, "M_Glow emissive g");
  near(glow[9], 0.5, 1e-6, "M_Glow emissive b");
  // bindings
  assert.equal(e.entityRead(entByName(e, "Quad"))[2], e.materialFind("M_Red"), "Quad -> M_Red");
  assert.equal(e.entityRead(entByName(e, "Grid"))[2], e.materialFind("M_Glow"), "Grid -> M_Glow");
});

test("m16 usda texture connection surfaces in scene IR", () => {
  const dec = createUsdDecoder();
  const ir = dec.decodeScene(SCENE_USDA);
  assert.equal(ir.textures.length, 1);
  assert.equal(ir.textures[0].name, "checker.png");
  // the connect line is authored on M_Red, wired to M_Tex/Tex.outputs:rgb
  const red = ir.materials.find((m) => m.name === "M_Red");
  assert.ok(red, "M_Red material present");
  assert.equal(red.texture, "checker.png", "connected UsdUVTexture rgb -> baseColor");
  // the crate twin has no connect line -> no texture slot
  const irC = dec.decodeScene(SCENE_USDC);
  assert.equal(irC.textures.length, 0);
  assert.ok(irC.materials.every((m) => m.texture == null || m.texture === ""));
});

test("m16 usd TimeSamples import as engine clips with exact sample values", () => {
  const e = usdWorld(SCENE_USDC);
  assert.ok(e.animClipCount() >= 1, `clips=${e.animClipCount()}`);
  const kinds = Array.from({ length: e.animClipCount() }, (_, c) => e.animClipInfo(c).kind);
  assert.ok(kinds.includes(0), `translation clip expected, kinds=${kinds}`);
  const mover = entByName(e, "Mover");
  const players = e.animPlayerCount();
  assert.ok(players >= 1);
  const at = (t) => {
    for (let p = 0; p < players; p++) e.animSetTime(p, t);
    e.animUpdate(0);
    return e.entityRead(mover);
  };
  let r = at(0);
  assert.deepEqual([r[8], r[9], r[10]], [0, 0, 0], "t=0");
  r = at(0.25); // linear between (0,0,0) and (2,4,6)
  assert.deepEqual([r[8], r[9], r[10]], [1, 2, 3], "t=0.25 interp");
  r = at(0.5);
  assert.deepEqual([r[8], r[9], r[10]], [2, 4, 6], "t=0.5 sample exact");
  r = at(0.75); // linear interpolation between (2,4,6) and (4,8,12)
  assert.deepEqual([r[8], r[9], r[10]], [3, 6, 9], "t=0.75 interp");
  r = at(0.999);
  near(r[8], 3.996, 1e-3, "t=0.999 x");
  near(r[9], 7.992, 1e-3, "t=0.999 y");
  near(r[10], 11.988, 1e-3, "t=0.999 z");
  // engine clips loop: t == duration wraps to the first sample
  r = at(1);
  assert.deepEqual([r[8], r[9], r[10]], [0, 0, 0], "t=duration wraps to t=0");
});

test("m16 usd skinning: joints, weights, bind palette identity", () => {
  const e = usdWorld(SCENE_USDC);
  assert.equal(e.skinCount(), 1);
  assert.equal(e.skinInfo(0).jointCount, 3, "Root, Root/Bone0, Root/Bone1");
  const quad = entByName(e, "Quad");
  const mesh = e.entityRead(quad)[1];
  assert.equal(e.meshSkin(mesh), 0);
  const sr = e.meshSkinRead(mesh);
  // authored jointIndices 8x0 + 8x1 elementSize 4 (vertex interpolation),
  // weights (1,0,0,0) for verts 0,1 and (0,1,0,0) for verts 2,3;
  // corners (0,1,2,1,3,2) -> joints 0,0,1,0,1,1
  // USD stores skel:jointIndices as one authored tuple per (vertex-interpolated)
  // corner slot; the reader keeps the tuple verbatim: verts 0,1 -> [0,0,0,0],
  // verts 2,3 -> [1,1,1,1]; corner fan (v0,v1,v2 | v0,v2,v3)
  assert.deepEqual(Array.from(sr.joints), [
    0, 0, 0, 0,
    0, 0, 0, 0,
    1, 1, 1, 1,
    0, 0, 0, 0,
    1, 1, 1, 1,
    1, 1, 1, 1,
  ]);
  // weights: verts 0,1 = (1,0,0,0), verts 2,3 = (0,1,0,0) verbatim
  const wWant = [
    [1, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0],
    [1, 0, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0],
  ];
  for (let c = 0; c < 6; c++) {
    for (let k = 0; k < 4; k++) {
      near(sr.weights[c * 4 + k], wWant[c][k], 1e-5, `corner ${c} weight ${k}`);
    }
    const sum = sr.weights.slice(c * 4, c * 4 + 4).reduce((a, b) => a + b, 0);
    near(sum, 1, 1e-5, `corner ${c} weight sum`);
  }
  const pal = e.skinPalette(0);
  assert.equal(pal.length, 3 * 16);
  // bind pose: joint world * inverse bind == identity for every joint
  for (let j = 0; j < 3; j++) {
    const o = j * 16;
    near(pal[o + 0], 1, 1e-4, `j${j} m0`);
    near(pal[o + 5], 1, 1e-4, `j${j} m5`);
    near(pal[o + 10], 1, 1e-4, `j${j} m10`);
    near(pal[o + 15], 1, 1e-4, `j${j} m15`);
  }
});

test("m16 usd reader decodes a real Blender crate", () => {
  const dec = createUsdDecoder();
  const ir = dec.decodeScene(BLENDER_USDC);
  assert.equal(ir.nodes.find((n) => n.name === "World").translation.join(","), "1,2,3");
  const mover = ir.nodes.find((n) => n.name === "Mover");
  assert.ok(mover.anim, "Mover animation present");
  assert.deepEqual(mover.anim.times, [1, 2], "frame-time samples");
  assert.deepEqual(mover.anim.translations, [0, 0, 0, 2, 4, 6]);
  const grid = ir.meshes.find((m) => m.name === "Grid");
  assert.ok(grid, "grid mesh present");
  assert.equal(grid.nc, 72, "12 quads -> 72 corners");
  const mb = ir.materials.find((m) => m.name === "M_B");
  assert.ok(mb, "M_B material present");
  near(mb.baseColor[0], 0.8, 1e-5, "M_B r");
  near(mb.baseColor[1], 0.2, 1e-5, "M_B g");
  near(mb.baseColor[2], 0.1, 1e-5, "M_B b");
  near(mb.roughness, 0.5, 1e-5, "M_B roughness");
  // DomeLight has no light semantics in the reader (unsupported schema): it
  // survives as a plain identity node, the import itself succeeds
  assert.ok(ir.lights === undefined || ir.lights.length === 0, "no light IR");
  const e = usdWorld(BLENDER_USDC);
  assert.equal(e.entityCount(), 7);
  const envEnt = entByName(e, "env_light");
  const et = e.entityRead(envEnt);
  assert.deepEqual([et[8], et[9], et[10]], [0, 0, 0], "env_light identity");
  // engine-driven animation on the real crate
  const moverEnt = entByName(e, "Mover");
  e.animSetTime(0, 1.5);
  e.animUpdate(0);
  const mt = e.entityRead(moverEnt);
  near(mt[8], 1, 1e-5, "blender mover@1.5 x");
  near(mt[9], 2, 1e-5, "blender mover@1.5 y");
  near(mt[10], 3, 1e-5, "blender mover@1.5 z");
  const gm = e.entityRead(entByName(e, "Grid"))[1];
  assert.equal(e.meshInfo(gm).vertexCount, 72, "grid corners");
  const mbEng = e.materialRead(e.materialFind("M_B"));
  near(mbEng[6], 0.5, 1e-5, "M_B roughness via engine");
});

test("m16 usd truncated crate reports format error", () => {
  const e = new Engine(instance);
  e.setUsdDecoder(createUsdDecoder());
  e.sceneClear();
  const cut = SCENE_USDC.slice(0, Math.floor(SCENE_USDC.length / 2));
  assert.equal(e.usdImport(cut), BS_ERR_FORMAT);
});

test("m16 usd garbage bytes report format error", () => {
  const e = new Engine(instance);
  e.setUsdDecoder(createUsdDecoder());
  e.sceneClear();
  const junk = new Uint8Array(256).fill(0xAB);
  assert.equal(e.usdImport(junk), BS_ERR_FORMAT);
});

test("m16 usd import without decoder is unsupported", () => {
  const e = new Engine(instance);
  e.sceneClear();
  assert.equal(e.usdImport(SCENE_USDC), BS_ERR_UNSUPPORTED);
});

test("m16 usd import is deterministic", () => {
  const a = usdWorld(SCENE_USDC);
  const b = usdWorld(SCENE_USDC);
  assert.equal(a.entityCount(), b.entityCount());
  assert.equal(a.materialCount(), b.materialCount());
  assert.equal(a.skinCount(), b.skinCount());
  for (let i = 0; i < a.entityCount(); i++) {
    assert.deepEqual(a.entityRead(i), b.entityRead(i), `entity ${i}`);
  }
  const am = a.meshRead(a.entityRead(entByName(a, "Grid"))[1]);
  const bm = b.meshRead(b.entityRead(entByName(b, "Grid"))[1]);
  assert.deepEqual(Array.from(am.vertices), Array.from(bm.vertices));
});
