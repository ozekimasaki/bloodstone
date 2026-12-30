import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const wasm = fs.readFileSync(new URL("../dist/basis_decode.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const ex = instance.exports;

const FIX = new URL("./fixtures/ktx2/", import.meta.url);

function put(bytes) {
  const p = ex.bs_alloc(bytes.length, 16);
  new Uint8Array(ex.memory.buffer).set(bytes, p);
  return p;
}
function u32(p) { return new DataView(ex.memory.buffer).getUint32(p, true); }

function transcode(src, level) {
  ex.bs_reset();
  const sp = put(src);
  const wp = ex.bs_alloc(4, 4), hp = ex.bs_alloc(4, 4), lv = ex.bs_alloc(4, 4);
  const rc0 = ex.bsk_level_count(sp, src.length, lv, wp, hp);
  if (rc0 !== 0) return { rc: rc0 };
  const w0 = u32(wp), h0 = u32(hp);
  const dp = ex.bs_alloc(w0 * h0 * 4, 16);
  const ow = ex.bs_alloc(4, 4), oh = ex.bs_alloc(4, 4);
  const rc = ex.bsk_transcode_rgba8(sp, src.length, level, dp, w0 * h0 * 4, ow, oh);
  if (rc !== 0) return { rc, levels: u32(lv), w0, h0 };
  const w = u32(ow), h = u32(oh);
  const out = Buffer.from(new Uint8Array(ex.memory.buffer, dp, w * h * 4));
  return { rc, levels: u32(lv), w, h, out };
}

test("ktx2 wasm has zero imports and required exports", () => {
  const mod = new WebAssembly.Module(wasm);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const req of ["bsk_transcode_rgba8", "bsk_level_count", "bs_alloc", "bs_reset", "memory"]) {
    assert.ok(names.includes(req), `missing ${req}`);
  }
});

for (const f of ["alpha32_etc1s.ktx2", "alpha32_uastc.ktx2"]) {
  test(`ktx2 transcode ${f} to RGBA8`, () => {
    const src = fs.readFileSync(new URL(f, FIX));
    const r = transcode(src, 0);
    assert.equal(r.rc, 0, `rc=${r.rc}`);
    assert.equal(r.levels, 6);
    assert.equal(r.w, 32);
    assert.equal(r.h, 32);
    assert.equal(r.out.length, 32 * 32 * 4);
    let nz = 0; for (const b of r.out) if (b) nz++;
    assert.ok(nz > 1000, `nonzero=${nz}`);
  });

  test(`ktx2 transcode ${f} is deterministic`, () => {
    const src = fs.readFileSync(new URL(f, FIX));
    const a = transcode(src, 0);
    const b = transcode(src, 0);
    assert.ok(a.out.equals(b.out), "repeat transcode differs");
  });
}

test("ktx2 truncated input fails cleanly", () => {
  const src = fs.readFileSync(new URL("alpha32_etc1s.ktx2", FIX));
  const r = transcode(src.subarray(0, 8), 0);
  assert.ok(r.rc < 0, `expected error, got ${r.rc}`);
});

test("ktx2 smaller mip level transcodes", () => {
  const src = fs.readFileSync(new URL("alpha32_etc1s.ktx2", FIX));
  const r = transcode(src, 2);
  assert.equal(r.rc, 0);
  assert.equal(r.w, 8);
  assert.equal(r.h, 8);
});