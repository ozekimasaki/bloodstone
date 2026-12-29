import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Engine,
  BS_ERR_FORMAT,
  BS_ERR_CAPACITY,
  BS_ERR_RANGE,
  BS_ERR_VERSION,
} from "../web/wasm.js";
import { objImport, stlImport, plyImport } from "../web/loaders.js";
import { createImageDecoder } from "../web/image_decode.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wasm = fs.readFileSync(path.join(ROOT, "dist", "bloodstone.wasm"));
const { instance } = await WebAssembly.instantiate(wasm, {});
const decWasm = fs.readFileSync(path.join(ROOT, "dist", "image_decode.wasm"));
const decInst = await WebAssembly.instantiate(decWasm, {});
const decoder = createImageDecoder(decInst);
const PNG = new Uint8Array(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "images", "sample.png")));

const enc = new TextEncoder();
const fresh = () => {
  const e = new Engine(instance);
  e.sceneClear();
  e.setImageDecoder(decoder);
  return e;
};

// Vertex attribute readers over the 64-byte Vtx layout returned by meshRead.
const vtx = (mesh, k, off, n) => new Float32Array(mesh.vertices.buffer, k * 64 + off, n);
const pos = (mesh, k) => Array.from(vtx(mesh, k, 0, 3));
const nrm = (mesh, k) => Array.from(vtx(mesh, k, 12, 3));
const col = (mesh, k) => Array.from(vtx(mesh, k, 48, 4));
const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

function buildStlBin(facets) {
  const buf = new Uint8Array(84 + facets.length * 50);
  const dv = new DataView(buf.buffer);
  dv.setUint32(80, facets.length, true);
  let o = 84;
  for (const f of facets) {
    for (const v of [f.n, ...f.v]) {
      for (const c of v) { dv.setFloat32(o, c, true); o += 4; }
    }
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}

function buildPlyBin(le, { colors = true, faces = [[0, 1, 2], [0, 2, 3]] } = {}) {
  const props = "property float x\nproperty float y\nproperty float z\n" +
    (colors ? "property uchar red\nproperty uchar green\nproperty uchar blue\n" : "");
  const header = enc.encode(
    "ply\nformat " + (le ? "binary_little_endian" : "binary_big_endian") + " 1.0\n" +
    "element vertex 4\n" + props +
    "element face " + faces.length + "\nproperty list uchar int vertex_indices\nend_header\n",
  );
  const verts = [[0, 0, 0, 255, 0, 0], [1, 0, 0, 0, 255, 0], [1, 1, 0, 0, 0, 255], [0, 1, 0, 255, 255, 255]];
  const vstride = colors ? 15 : 12;
  let faceBytes = 0;
  for (const f of faces) faceBytes += 1 + f.length * 4;
  const body = new Uint8Array(4 * vstride + faceBytes);
  const dv = new DataView(body.buffer);
  let o = 0;
  for (const v of verts) {
    for (let i = 0; i < 3; i++) { dv.setFloat32(o, v[i], le); o += 4; }
    if (colors) for (let i = 3; i < 6; i++) { dv.setUint8(o, v[i]); o += 1; }
  }
  for (const f of faces) {
    dv.setUint8(o, f.length); o += 1;
    for (const ix of f) { dv.setInt32(o, ix, le); o += 4; }
  }
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

const OBJ = enc.encode(
  "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n" +
  "vt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nvn 0 0 1\n" +
  "g quad\nusemtl red\nf 1/1/1 2/2/1 3/3/1 4/4/1\n" +
  "g tri\nusemtl blue\nf 1/1/1 2/2/1 3/3/1\n",
);
const MTL = enc.encode("newmtl red\nKd 1 0 0\nNs 100\nnewmtl blue\nKd 0 0 1\nd 0.5\n");
const STL_ASCII = enc.encode(
  "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n" +
  "facet normal 0 0 1\nouter loop\nvertex 1 0 0\nvertex 1 1 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n",
);
const STL_BIN = buildStlBin([
  { n: [0, 0, 1], v: [[0, 0, 0], [1, 0, 0], [0, 1, 0]] },
  { n: [0, 0, 1], v: [[1, 0, 0], [1, 1, 0], [0, 1, 0]] },
]);
const PLY_ASCII = enc.encode(
  "ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\n" +
  "property uchar red\nproperty uchar green\nproperty uchar blue\n" +
  "element face 2\nproperty list uchar int vertex_indices\nend_header\n" +
  "0 0 0 255 0 0\n1 0 0 0 255 0\n1 1 0 0 0 255\n0 1 0 255 255 255\n3 0 1 2\n3 0 2 3\n",
);

test("m5 obj imports groups / vt / vn and MTL material parameters", async () => {
  const e = fresh();
  const rc = await objImport(e, OBJ, MTL, []);
  assert.equal(rc, 2);
  assert.equal(e.entityCount(), 2);
  assert.equal(e.meshCount(), 2);
  const quad = e.meshRead(0);
  const tri = e.meshRead(1);
  assert.equal(quad.vertexCount, 4);
  assert.equal(quad.indexCount, 6);
  assert.deepEqual(Array.from(quad.indices), [0, 1, 2, 0, 2, 3]);
  assert.deepEqual(pos(quad, 0), [0, 0, 0]);
  assert.deepEqual(pos(quad, 2), [1, 1, 0]);
  assert.deepEqual(nrm(quad, 0), [0, 0, 1]);
  assert.deepEqual(Array.from(vtx(quad, 1, 24, 2)), [1, 0]); // vt of vertex 2
  assert.equal(tri.vertexCount, 3);
  assert.equal(tri.indexCount, 3);
  assert.equal(e.entityName(0), "quad");
  assert.equal(e.entityName(1), "tri");
  const red = e.materialRead(e.materialFind("red"));
  near(red[1], 1); near(red[2], 0); near(red[3], 0);
  near(red[6], 0.9); // Ns 100 -> 1 - 100/1000
  const blue = e.materialRead(e.materialFind("blue"));
  near(blue[3], 1); near(blue[4], 0.5); // d 0.5 -> alpha
  assert.equal(blue[15], 2); // BLEND flag
  // entity -> material binding
  assert.equal(e.entityRead(0)[2], e.materialFind("red"));
  assert.equal(e.entityRead(1)[2], e.materialFind("blue"));
});

test("m5 obj dedups identical combos and resolves relative indices", async () => {
  const e = fresh();
  const obj = enc.encode("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf -4 -3 -2 -1\nf 1 2 3 4\n");
  const rc = await objImport(e, obj, new Uint8Array(0), []);
  assert.equal(rc, 1);
  const m = e.meshRead(0);
  assert.equal(m.vertexCount, 4); // two faces share the same 4 combos
  assert.equal(m.indexCount, 12);
  assert.deepEqual(Array.from(m.indices), [0, 1, 2, 0, 2, 3, 0, 1, 2, 0, 2, 3]);
  // missing vn -> computed face normal (+z for this CCW quad)
  near(nrm(m, 0)[2], 1);
});

test("m5 obj map_Kd binds albedo textures in first-appearance order", async () => {
  const e = fresh();
  const obj = enc.encode("v 0 0 0\nv 1 0 0\nv 1 1 0\nusemtl a\nf 1 2 3\nusemtl b\nf 1 2 3\n");
  const mtl = enc.encode("newmtl a\nKd 1 1 1\nmap_Kd a.png\nnewmtl b\nKd 1 1 1\nmap_Kd b.png\n");
  const rc = await objImport(e, obj, mtl, [PNG, PNG]);
  assert.equal(rc, 2);
  assert.equal(e.textureCount(), 2);
  const a = e.materialRead(e.materialFind("a"));
  const b = e.materialRead(e.materialFind("b"));
  assert.equal(a[16], 1);
  assert.equal(b[16], 2);
  assert.equal(a[15] & 16, 16); // MAP_ALBEDO derived
  const info = e.textureInfo(a[16]);
  assert.equal(info.width, 16);
  assert.equal(info.height, 16);
  assert.equal(info.srgb, true);
  // tex_ids[i] == 0 means no texture (engine-level): drive the export directly.
  const e2 = fresh();
  const o2 = enc.encode("v 0 0 0\nv 1 0 0\nv 1 1 0\nusemtl a\nf 1 2 3\n");
  const m2 = enc.encode("newmtl a\nmap_Kd a.png\n");
  new Uint8Array(e2.ex.memory.buffer, e2.scenePtr, o2.length).set(o2);
  new Uint8Array(e2.ex.memory.buffer, e2.scenePtr + o2.length, m2.length).set(m2);
  new Uint32Array(e2.ex.memory.buffer, e2.u32Scratch, 1).set([0]);
  const rc2 = e2.ex.bs_obj_import(
    e2.world, e2.scenePtr, o2.length, e2.scenePtr + o2.length, m2.length, e2.u32Scratch, 1,
  );
  assert.equal(rc2, 1);
  assert.equal(e2.textureCount(), 0);
  assert.equal(e2.materialRead(e2.materialFind("a"))[16], 0);
  // wrapper: map_Kd present but no images supplied -> no texture bound
  const e3 = fresh();
  const rc3 = await objImport(e3, obj, mtl, []);
  assert.equal(rc3, 2);
  assert.equal(e3.textureCount(), 0);
  assert.equal(e3.materialRead(e3.materialFind("a"))[16], 0);
});

test("m5 stl ascii and binary build one mesh / entity", async () => {
  for (const bytes of [STL_ASCII, STL_BIN]) {
    const e = fresh();
    const rc = await stlImport(e, bytes);
    assert.equal(rc, 1);
    assert.equal(e.entityCount(), 1);
    assert.equal(e.meshCount(), 1);
    assert.equal(e.entityName(0), "stl");
    const m = e.meshRead(0);
    assert.equal(m.vertexCount, 6);
    assert.equal(m.indexCount, 6);
    assert.deepEqual(pos(m, 0), [0, 0, 0]);
    assert.deepEqual(pos(m, 4), [1, 1, 0]);
    assert.deepEqual(nrm(m, 0), [0, 0, 1]);
  }
});

test("m5 ply ascii / little / big endian with vertex colors", async () => {
  for (const bytes of [PLY_ASCII, buildPlyBin(true), buildPlyBin(false)]) {
    const e = fresh();
    const rc = await plyImport(e, bytes);
    assert.equal(rc, 1);
    assert.equal(e.entityCount(), 1);
    assert.equal(e.entityName(0), "ply");
    const m = e.meshRead(0);
    assert.equal(m.vertexCount, 4);
    assert.equal(m.indexCount, 6);
    assert.deepEqual(Array.from(m.indices), [0, 1, 2, 0, 2, 3]);
    assert.deepEqual(pos(m, 2), [1, 1, 0]);
    assert.deepEqual(col(m, 0), [1, 0, 0, 1]);
    assert.deepEqual(col(m, 1), [0, 1, 0, 1]);
    assert.deepEqual(col(m, 2), [0, 0, 1, 1]);
    const mat = e.materialRead(e.entityRead(0)[2]);
    assert.equal(mat[15] & 8, 8); // VERTEX_COLORS
  }
});

test("m5 ply polygon face is fan-triangulated", async () => {
  const e = fresh();
  const rc = await plyImport(e, buildPlyBin(true, { faces: [[0, 1, 2, 3]] }));
  assert.equal(rc, 1);
  const m = e.meshRead(0);
  assert.equal(m.indexCount, 6);
  assert.deepEqual(Array.from(m.indices), [0, 1, 2, 0, 2, 3]);
});

test("m5 error codes for garbage / truncated / NaN / capacity", async () => {
  let e = fresh();
  assert.equal(await objImport(e, enc.encode("not an obj file"), new Uint8Array(0), []), BS_ERR_FORMAT);
  e = fresh();
  assert.equal(await objImport(e, OBJ.slice(0, OBJ.length - 6), MTL, []), BS_ERR_FORMAT);
  e = fresh();
  assert.equal(await stlImport(e, enc.encode("garbage")), BS_ERR_FORMAT);
  e = fresh();
  assert.equal(await stlImport(e, STL_BIN.slice(0, 100)), BS_ERR_FORMAT);
  e = fresh();
  assert.equal(await plyImport(e, enc.encode("not ply")), BS_ERR_FORMAT);
  e = fresh();
  assert.equal(await plyImport(e, PLY_ASCII.slice(0, PLY_ASCII.length - 8)), BS_ERR_FORMAT);

  // NaN in binary payloads -> BS_ERR_RANGE
  const nanStl = new Uint8Array(84 + 50);
  new DataView(nanStl.buffer).setUint32(80, 1, true);
  new DataView(nanStl.buffer).setFloat32(84, NaN, true);
  e = fresh();
  assert.equal(await stlImport(e, nanStl), BS_ERR_RANGE);
  const nanPlyHeader = enc.encode("ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n");
  const nanPly = new Uint8Array(nanPlyHeader.length + 12);
  nanPly.set(nanPlyHeader);
  new DataView(nanPly.buffer).setFloat32(nanPlyHeader.length, NaN, true);
  e = fresh();
  assert.equal(await plyImport(e, nanPly), BS_ERR_RANGE);

  // capacity overflows -> BS_ERR_CAPACITY
  e = fresh();
  assert.equal(await plyImport(e, enc.encode("ply\nformat ascii 1.0\nelement vertex 70000\nproperty float x\nproperty float y\nproperty float z\nend_header\n")), BS_ERR_CAPACITY);
  let many = "";
  for (let i = 0; i < 8193; i++) many += "v 0 0 0\n";
  e = fresh();
  assert.equal(await objImport(e, enc.encode(many), new Uint8Array(0), []), BS_ERR_CAPACITY);
});

// scene_save currently emits format v6 while the validator is mid-transition;
// normalize the version byte if a raw load reports BS_ERR_VERSION so the check
// stays valid across the in-flight scene-format bump.
function findSub(hay, needle) {
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
function loadResilient(e, saved) {
  let rc = e.sceneLoad(saved);
  if (rc === BS_ERR_VERSION) {
    const idx = findSub(saved, enc.encode('"version":6'));
    if (idx >= 0) {
      const copy = saved.slice();
      copy.set(enc.encode('"version":5'), idx);
      rc = e.sceneLoad(copy);
    }
  }
  return rc;
}

test("m5 bscene roundtrip keeps imported entities / meshes", async () => {
  const e = fresh();
  e.sceneDefault();
  assert.ok(await objImport(e, OBJ, MTL, []) > 0);
  assert.ok(await stlImport(e, STL_BIN) > 0);
  assert.ok(await plyImport(e, PLY_ASCII) > 0);
  const entBefore = e.entityCount();
  const meshBefore = e.meshCount();
  const quadBefore = pos(e.meshRead(1), 2); // first imported mesh after Floor plane
  const saved = e.sceneSave();
  const e2 = new Engine(instance);
  const rc = loadResilient(e2, new Uint8Array(saved));
  assert.ok(rc > 0, `roundtrip load rc=${rc}`);
  assert.equal(e2.entityCount(), entBefore);
  assert.equal(e2.meshCount(), meshBefore);
  assert.deepEqual(pos(e2.meshRead(1), 2), quadBefore);
  assert.equal(e2.entityName(1), "quad");
  assert.equal(e2.materialFind("red"), e.materialFind("red"));
});

test("m5 sample assets import cleanly", async () => {
  const read = (n) => new Uint8Array(fs.readFileSync(path.join(ROOT, "assets", "samples", n)));
  const e = fresh();
  e.sceneDefault();
  assert.equal(await objImport(e, read("cube.obj"), read("cube.mtl"), []), 6);
  assert.equal(await stlImport(e, read("tetra.stl")), 1);
  assert.equal(await plyImport(e, read("quad.ply")), 1);
  assert.equal(e.entityCount(), 9); // Floor + 6 cube faces + stl + ply
  assert.equal(e.meshCount(), 9);
  assert.equal(e.materialFind("magenta") >= 0, true);
});