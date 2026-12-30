import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine, BS_ERR_UNSUPPORTED } from "../web/wasm.js";
import { createDracoDecoder } from "../web/draco_decode.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const dracoWasm = fs.readFileSync(new URL("../dist/draco_decode.wasm", import.meta.url));
const dracoInstance = await WebAssembly.instantiate(dracoWasm, {});
const decoder = createDracoDecoder(dracoInstance);

const GLB = fs.readFileSync(new URL("./fixtures/draco/small.glb", import.meta.url));

test("m8 draco glTF imports via host draco decoder", () => {
  const e = new Engine(instance);
  e.setDracoDecoder(decoder);
  e.sceneClear();
  const rc = e.gltfImport(GLB);
  assert.ok(rc > 0, `rc=${rc}`);
  assert.equal(e.entityCount(), 2);
  assert.ok(e.meshCount() >= 1, `meshes=${e.meshCount()}`);
  const info = e.meshInfo(0);
  assert.equal(info.vertexCount, 576);
  assert.equal(info.indexCount, 3174);
});

test("m8 draco glTF without decoder is unsupported", () => {
  const e = new Engine(instance);
  e.sceneClear();
  assert.equal(e.gltfImport(GLB), BS_ERR_UNSUPPORTED);
});

test("m8 draco import is deterministic", () => {
  const a = new Engine(instance);
  a.setDracoDecoder(decoder);
  a.sceneClear();
  assert.ok(a.gltfImport(GLB) > 0);
  const b = new Engine(instance);
  b.setDracoDecoder(decoder);
  b.sceneClear();
  assert.ok(b.gltfImport(GLB) > 0);
  assert.deepEqual(a.meshInfo(0), b.meshInfo(0));
});