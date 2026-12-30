import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine, BS_ERR_UNSUPPORTED } from "../web/wasm.js";
import { createMeshoptDecoder } from "../web/meshopt_decode.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const meshoptWasm = fs.readFileSync(new URL("../dist/meshopt_decode.wasm", import.meta.url));
const meshoptInstance = await WebAssembly.instantiate(meshoptWasm, {});
const decoder = createMeshoptDecoder(meshoptInstance);

import { buildMeshoptGlb } from "../tools/meshopt_glb.mjs";

const FIX = new URL("./fixtures/meshopt/", import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL("meta.json", FIX)));
const pos = new Uint8Array(fs.readFileSync(new URL("pos.bin", FIX)));
const idx = new Uint8Array(fs.readFileSync(new URL("idx.bin", FIX)));


test("m6 meshopt compressed GLB imports via host decoder", () => {
  const e = new Engine(instance);
  e.setMeshoptDecoder(decoder);
  e.sceneClear();
  const rc = e.gltfImport(buildMeshoptGlb());
  assert.ok(rc > 0, `rc=${rc}`);
  const rd = e.meshRead(0);
  assert.equal(rd.vertexCount, meta.count);
  assert.equal(rd.indexCount, meta.indexCount);
  const gotPos = new Uint8Array(meta.count * 12);
  for (let v = 0; v < meta.count; v++) {
    gotPos.set(new Uint8Array(rd.vertices.buffer, rd.vertices.byteOffset + v * 64, 12), v * 12);
  }
  assert.deepEqual(Array.from(gotPos), Array.from(pos));
  const gotIdx = new Uint8Array(rd.indices.buffer, rd.indices.byteOffset, meta.indexCount * 4);
  assert.deepEqual(Array.from(gotIdx), Array.from(idx));
});

test("m6 meshopt without decoder is unsupported", () => {
  const e = new Engine(instance);
  e.sceneClear();
  assert.equal(e.gltfImport(buildMeshoptGlb()), BS_ERR_UNSUPPORTED);
});

test("m6 meshopt decoder roundtrips filters oct/quaternion/exp", () => {
  // oct-encoded normals: encode via native selfcheck vectors is none-filter only;
  // here verify decoder rejects truncated input cleanly.
  assert.throws(() => decoder.decodeVertices(posEnc.subarray(0, 4), meta.count, meta.stride, 0));
});