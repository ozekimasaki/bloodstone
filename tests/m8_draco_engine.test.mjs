import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
import { createDracoDecoder } from "../web/draco_decode.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const dracoWasm = fs.readFileSync(new URL("../dist/draco_decode.wasm", import.meta.url));
const dracoInstance = await WebAssembly.instantiate(dracoWasm, {});
const decoder = createDracoDecoder(dracoInstance);

const GLB = fs.readFileSync(new URL("./fixtures/draco/small.glb", import.meta.url));

function binOffset(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jlen = dv.getUint32(12, true);
  return 20 + ((jlen + 3) & ~3) + 8;
}

// Supply decoded draco attribute buffers to the engine, then import directly
// (exercises the engine-side KHR_draco_mesh_compression path used by native hosts).
function importViaEngine(e, bytes) {
  const ex = e.ex;
  e._putBytes(e.scenePtr, bytes);
  const n = ex.bs_gltf_draco_count(e.world, e.scenePtr, bytes.length);
  if (n <= 0) return ex.bs_gltf_import(e.world, e.scenePtr, bytes.length);
  const bo = binOffset(bytes);
  for (let i = 0; i < n; i++) {
    const ip = e._alloc(36, 16);
    const rc = ex.bs_gltf_draco_info(e.world, e.scenePtr, bytes.length, i, ip, 9);
    if (rc !== 0) return rc;
    const inf = new Float32Array(ex.memory.buffer, ip, 9);
    const bv = inf[0], nrmAcc = inf[2], uvAcc = inf[3], idxAcc = inf[4];
    const nv = inf[5], ni = inf[6], off = inf[7], len = inf[8];
    const d = decoder.decode(bytes.subarray(bo + off, bo + off + len));
    const packed = new Uint8Array(nv * 32 + ni * 4);
    packed.set(new Uint8Array(d.pos.buffer, d.pos.byteOffset, nv * 12), 0);
    if (nrmAcc >= 0) packed.set(new Uint8Array(d.nrm.buffer, d.nrm.byteOffset, nv * 12), nv * 12);
    if (uvAcc >= 0) packed.set(new Uint8Array(d.uv.buffer, d.uv.byteOffset, nv * 8), nv * 24);
    if (idxAcc >= 0) packed.set(new Uint8Array(d.idx.buffer, d.idx.byteOffset, ni * 4), nv * 32);
    const pp = e._alloc(packed.length, 16);
    new Uint8Array(ex.memory.buffer, pp, packed.length).set(packed);
    const dvrc = ex.bs_gltf_decoded_view(e.world, bv, pp, packed.length);
    if (dvrc !== 0) return dvrc;
  }
  return ex.bs_gltf_import(e.world, e.scenePtr, bytes.length);
}

test("m8 draco engine path imports decoded mesh", () => {
  const e = new Engine(instance);
  e.sceneClear();
  const rc = importViaEngine(e, GLB);
  assert.ok(rc > 0, `rc=${rc}`);
  const info = e.meshInfo(0);
  assert.equal(info.vertexCount, 576);
  assert.equal(info.indexCount, 3174);
  const mr = e.meshRead(0);
  const f = new Float32Array(mr.vertices.buffer, mr.vertices.byteOffset, mr.vertexCount * 16);
  let nz = 0; for (let i = 0; i < f.length; i++) if (f[i] !== 0) nz++;
  assert.ok(nz > 576, `nonzero vertex floats=${nz}`);
});

test("m8 draco engine path without decoded data fails", () => {
  const e = new Engine(instance);
  e.sceneClear();
  e._putBytes(e.scenePtr, GLB);
  const rc = e.ex.bs_gltf_import(e.world, e.scenePtr, GLB.length);
  assert.ok(rc < 0, `expected failure without decoded data, got ${rc}`);
});

test("m8 draco engine path is deterministic", () => {
  const a = new Engine(instance); a.sceneClear();
  assert.ok(importViaEngine(a, GLB) > 0);
  const b = new Engine(instance); b.sceneClear();
  assert.ok(importViaEngine(b, GLB) > 0);
  assert.deepEqual(a.meshRead(0).indices, b.meshRead(0).indices);
});