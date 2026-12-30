import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const wasm = fs.readFileSync(new URL("../dist/draco_decode.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const ex = instance.exports;

const FIX = new URL("./fixtures/draco/", import.meta.url);

function put(bytes) {
  const p = ex.bs_alloc(bytes.length, 16);
  new Uint8Array(ex.memory.buffer).set(bytes, p);
  return p;
}
function u32(p) { return new DataView(ex.memory.buffer).getUint32(p, true); }

function decode(src) {
  ex.bs_reset();
  const sp = put(src);
  const vc = 100000, ic = 400000;
  const posp = ex.bs_alloc(vc * 3 * 4, 16);
  const nrmp = ex.bs_alloc(vc * 3 * 4, 16);
  const uvp = ex.bs_alloc(vc * 2 * 4, 16);
  const idxp = ex.bs_alloc(ic * 4, 16);
  const nptsp = ex.bs_alloc(4, 4), nidxp = ex.bs_alloc(4, 4);
  const rc = ex.bsd_decode_mesh(sp, src.length, posp, vc, nrmp, vc, uvp, vc, idxp, ic, nptsp, nidxp);
  const npts = u32(nptsp), nidx = u32(nidxp);
  if (rc !== 0) return { rc, npts, nidx };
  const pos = new Float32Array(ex.memory.buffer, posp, npts * 3);
  const idx = new Uint32Array(ex.memory.buffer, idxp, nidx);
  return { rc, npts, nidx, pos: Float32Array.from(pos), idx: Uint32Array.from(idx) };
}

test("draco wasm has zero imports and required exports", () => {
  const mod = new WebAssembly.Module(wasm);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const req of ["bsd_decode_mesh", "bs_alloc", "bs_reset", "memory"]) {
    assert.ok(names.includes(req), `missing ${req}`);
  }
});

test("draco decodes bunny_gltf.drc to expected counts", () => {
  const src = fs.readFileSync(new URL("bunny_gltf.drc", FIX));
  const r = decode(src);
  assert.equal(r.rc, 0, `rc=${r.rc}`);
  assert.equal(r.npts, 34834);
  assert.equal(r.nidx, 208353);
  assert.equal(r.idx.length % 3, 0);
  let maxIdx = 0; for (const i of r.idx) if (i > maxIdx) maxIdx = i;
  assert.ok(maxIdx < r.npts, `index ${maxIdx} out of range ${r.npts}`);
  let nz = 0; for (const v of r.pos) if (v !== 0) nz++;
  assert.ok(nz > r.npts, `nonzero positions=${nz}`);
});

test("draco decode is deterministic", () => {
  const src = fs.readFileSync(new URL("bunny_gltf.drc", FIX));
  const a = decode(src);
  const b = decode(src);
  assert.equal(a.rc, 0);
  assert.deepEqual(Array.from(a.pos), Array.from(b.pos));
  assert.deepEqual(Array.from(a.idx), Array.from(b.idx));
});

test("draco truncated input fails cleanly", () => {
  const src = fs.readFileSync(new URL("bunny_gltf.drc", FIX));
  const r = decode(src.subarray(0, 8));
  assert.ok(r.rc < 0, `expected error, got ${r.rc}`);
});

test("draco wasm matches native byte-for-byte", () => {
  const bin = new URL("../dist/draco_selfcheck", import.meta.url);
  if (!fs.existsSync(bin)) return;
  const fixFile = fileURLToPath(new URL("bunny_gltf.drc", FIX));
  const dump = path.join(os.tmpdir(), `draco_native_${process.pid}.bin`);
  execFileSync(fileURLToPath(bin), [fixFile, dump]);
  const nb = fs.readFileSync(dump);
  fs.unlinkSync(dump);
  const npts = nb.readUInt32LE(0), nidx = nb.readUInt32LE(4);
  const r = decode(fs.readFileSync(fixFile));
  assert.equal(r.rc, 0);
  assert.equal(r.npts, npts);
  assert.equal(r.nidx, nidx);
  const npos = nb.subarray(8, 8 + npts * 3 * 4);
  const nidxb = nb.subarray(8 + npts * 3 * 4, 8 + npts * 3 * 4 + nidx * 4);
  const wpos = Buffer.from(r.pos.buffer, r.pos.byteOffset, r.pos.byteLength);
  const widx = Buffer.from(r.idx.buffer, r.idx.byteOffset, r.idx.byteLength);
  assert.ok(npos.equals(wpos), "positions differ between wasm and native");
  assert.ok(nidxb.equals(widx), "indices differ between wasm and native");
});