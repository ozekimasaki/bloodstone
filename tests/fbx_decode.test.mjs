import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM = path.join(ROOT, "dist/fbx_decode.wasm");
const FIX = new URL("./fixtures/fbx/tri_quad.fbx", import.meta.url);

// Self-contained: build the decoder wasm if it is not present yet.
if (!fs.existsSync(WASM)) {
  execFileSync("sh", [path.join(ROOT, "native/fbx_decode/build_wasm.sh")], { cwd: ROOT, stdio: "inherit" });
}
if (!fs.existsSync(fileURLToPath(FIX))) {
  execFileSync("node", [path.join(ROOT, "tools/make_fbx_fixture.mjs")], { cwd: ROOT, stdio: "inherit" });
}

const wasm = fs.readFileSync(WASM);
const { instance } = await WebAssembly.instantiate(wasm, {});
const ex = instance.exports;

function u32(p) { return new DataView(ex.memory.buffer).getUint32(p, true); }

// Decode all meshes; returns { rc, meshes: [{ nv, ni, info, vertices, indices }] }.
function decode(src) {
  ex.bs_reset();
  const inP = ex.bs_alloc(src.length, 16);
  new Uint8Array(ex.memory.buffer, inP, src.length).set(src);
  const h = ex.bsf_open(inP, src.length);
  if (h < 0) { ex.bs_reset(); return { rc: h, meshes: [] }; }
  const mc = ex.bsf_mesh_count(h);
  const infoP = ex.bs_alloc(8 * 4, 16);
  const meshes = [];
  for (let i = 0; i < mc; i++) {
    const irc = ex.bsf_mesh_info(h, i, infoP, 8);
    const info = Array.from(new Float32Array(ex.memory.buffer, infoP, 8));
    const nv = info[1];
    const vP = ex.bs_alloc(nv * 64, 16);
    const iP = ex.bs_alloc(nv * 4, 16);
    const a = ex.bs_alloc(4, 4), b = ex.bs_alloc(4, 4);
    const rc = ex.bsf_mesh_data(h, i, vP, nv, iP, nv, a, b);
    const onv = u32(a), oni = u32(b);
    meshes.push({
      rc, nv: onv, ni: oni, info,
      vertices: new Uint8Array(ex.memory.buffer, vP, onv * 64).slice(),
      indices: new Uint32Array(ex.memory.buffer, iP, oni).slice(),
    });
  }
  ex.bsf_close(h);
  ex.bs_reset();
  return { rc: 0, meshes };
}

test("fbx wasm has zero imports and required exports", () => {
  const mod = new WebAssembly.Module(wasm);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const req of ["bsf_open", "bsf_close", "bsf_mesh_count", "bsf_mesh_info", "bsf_mesh_data", "bs_alloc", "bs_reset", "memory"]) {
    assert.ok(names.includes(req), `missing ${req}`);
  }
});

test("fbx decodes tri_quad fixture to expected counts", () => {
  const src = fs.readFileSync(FIX);
  const r = decode(src);
  assert.equal(r.rc, 0, `rc=${r.rc}`);
  assert.equal(r.meshes.length, 2);
  const [tri, quad] = r.meshes;
  // triangle: 3 logical verts, 1 triangle, 3 expanded corners
  assert.equal(tri.info[0], 3);
  assert.equal(tri.info[2], 1);
  assert.equal(tri.nv, 3);
  assert.equal(tri.ni, 3);
  assert.deepEqual(Array.from(tri.indices), [0, 1, 2]);
  // quad: 4 logical verts, 2 triangles, 6 expanded corners
  assert.equal(quad.info[0], 4);
  assert.equal(quad.info[2], 2);
  assert.equal(quad.nv, 6);
  assert.equal(quad.ni, 6);
  assert.deepEqual(Array.from(quad.indices), [0, 1, 2, 3, 4, 5]);
  // normals present (generated or authored), UVs present
  assert.equal(tri.info[3], 1);
  assert.equal(tri.info[4], 1);
});

test("fbx vertex data is sane (positions, normals, uvs)", () => {
  const r = decode(fs.readFileSync(FIX));
  const tri = r.meshes[0];
  const v = new Float32Array(tri.vertices.buffer, tri.vertices.byteOffset, tri.nv * 16);
  // first corner position (0,0,0), normal (0,0,1), uv (0,0)
  assert.deepEqual(Array.from(v.slice(0, 3)), [0, 0, 0]);
  assert.deepEqual(Array.from(v.slice(3, 6)), [0, 0, 1]);
  assert.deepEqual(Array.from(v.slice(6, 8)), [0, 0]);
  // second corner position (1,0,0)
  assert.deepEqual(Array.from(v.slice(16, 19)), [1, 0, 0]);
  // every index in range
  for (const m of r.meshes) {
    for (const i of m.indices) assert.ok(i < m.nv, `index ${i} >= ${m.nv}`);
    assert.equal(m.ni % 3, 0);
  }
});

test("fbx decode is deterministic", () => {
  const src = fs.readFileSync(FIX);
  const a = decode(src);
  const b = decode(src);
  assert.equal(a.rc, 0);
  assert.equal(a.meshes.length, b.meshes.length);
  for (let i = 0; i < a.meshes.length; i++) {
    assert.deepEqual(Array.from(a.meshes[i].vertices), Array.from(b.meshes[i].vertices));
    assert.deepEqual(Array.from(a.meshes[i].indices), Array.from(b.meshes[i].indices));
  }
});

test("fbx garbage / truncated input fails cleanly", () => {
  const garbage = new Uint8Array(64).fill(0x41);
  assert.ok(decode(garbage).rc < 0);
  const src = fs.readFileSync(FIX);
  assert.ok(decode(src.subarray(0, 16)).rc < 0);
  assert.ok(decode(new Uint8Array(0)).rc < 0);
});

test("fbx wasm matches native byte-for-byte", () => {
  const selfcheck = path.join(ROOT, "dist/fbx_selfcheck");
  if (!fs.existsSync(selfcheck)) {
    execFileSync("sh", [path.join(ROOT, "native/fbx_decode/build.sh")], { cwd: ROOT, stdio: "inherit" });
  }
  const fixFile = fileURLToPath(FIX);
  const dump = path.join(os.tmpdir(), `fbx_native_${process.pid}.bin`);
  execFileSync(selfcheck, [fixFile, dump]);
  const nb = fs.readFileSync(dump);
  fs.unlinkSync(dump);

  // Build the identical dump layout from wasm: u32 mesh_count, then per mesh
  // u32 nv, u32 ni, nv*64 Vtx bytes, ni*4 index bytes.
  const r = decode(fs.readFileSync(fixFile));
  assert.equal(r.rc, 0);
  const parts = [Buffer.alloc(4)];
  parts[0].writeUInt32LE(r.meshes.length, 0);
  for (const m of r.meshes) {
    const hdr = Buffer.alloc(8);
    hdr.writeUInt32LE(m.nv, 0);
    hdr.writeUInt32LE(m.ni, 4);
    parts.push(hdr, Buffer.from(m.vertices), Buffer.from(m.indices.buffer, m.indices.byteOffset, m.indices.byteLength));
  }
  const wb = Buffer.concat(parts);
  assert.equal(wb.length, nb.length, "dump length differs");
  assert.ok(nb.equals(wb), "fbx output differs between wasm and native");
});