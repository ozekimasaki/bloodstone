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

if (!fs.existsSync(FBX_WASM)) {
  execFileSync("sh", [path.join(ROOT, "native/fbx_decode/build_wasm.sh")], { cwd: ROOT, stdio: "inherit" });
}
if (!fs.existsSync(fileURLToPath(FIX))) {
  execFileSync("node", [path.join(ROOT, "tools/make_fbx_fixture.mjs")], { cwd: ROOT, stdio: "inherit" });
}

const engineWasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(engineWasm, {});
const fbxInstance = await WebAssembly.instantiate(fs.readFileSync(FBX_WASM), {});
const decoder = createFbxDecoder(fbxInstance);
const FBX = fs.readFileSync(FIX);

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