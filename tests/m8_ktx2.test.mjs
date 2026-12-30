import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine, BS_ERR_UNSUPPORTED } from "../web/wasm.js";
import { createBasisDecoder } from "../web/basis_decode.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const basisWasm = fs.readFileSync(new URL("../dist/basis_decode.wasm", import.meta.url));
const basisInstance = await WebAssembly.instantiate(basisWasm, {});
const decoder = createBasisDecoder(basisInstance);

const KTX2 = fs.readFileSync(new URL("./fixtures/ktx2/alpha32_etc1s.ktx2", import.meta.url));

function buildKtx2Glb(ktx2) {
  const pos = new Float32Array([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1]);
  const idx = new Uint16Array([0, 1, 2, 1, 3, 2]);
  const posB = new Uint8Array(pos.buffer);
  const idxB = new Uint8Array(idx.buffer);
  const pad = (n) => (n + 3) & ~3;
  const parts = [posB, idxB, ktx2];
  const views = [];
  let off = 0;
  for (const p of parts) { views.push({ buffer: 0, byteOffset: off, byteLength: p.length }); off = pad(off + p.length); }
  const bin = new Uint8Array(off);
  let at = 0;
  for (const p of parts) { bin.set(p, at); at = pad(at + p.length); }
  const json = {
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_texture_basisu"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "quad" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 1 } }],
    textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }],
    images: [{ bufferView: 2, mimeType: "image/ktx2" }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-1, 0, -1], max: [1, 0, 1] },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  const jb = new TextEncoder().encode(JSON.stringify(json));
  const jp = pad(jb.length);
  const total = 12 + 8 + jp + 8 + bin.length;
  const glb = new Uint8Array(total);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jp, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.fill(0x20, 20, 20 + jp);
  glb.set(jb, 20);
  const bs = 20 + jp;
  dv.setUint32(bs, bin.length, true);
  dv.setUint32(bs + 4, 0x004e4942, true);
  glb.set(bin, bs + 8);
  return glb;
}

test("m8 ktx2 glTF imports via host basis decoder", () => {
  const e = new Engine(instance);
  e.setBasisDecoder(decoder);
  e.sceneClear();
  const rc = e.gltfImport(buildKtx2Glb(KTX2));
  assert.ok(rc > 0, `rc=${rc}`);
  assert.ok(e.textureCount() >= 1, `textures=${e.textureCount()}`);
  assert.equal(e.entityCount(), 1);
});

test("m8 ktx2 glTF without decoder is unsupported", () => {
  const e = new Engine(instance);
  e.sceneClear();
  assert.equal(e.gltfImport(buildKtx2Glb(KTX2)), BS_ERR_UNSUPPORTED);
});

test("m8 ktx2 image info reports mime 2", () => {
  const e = new Engine(instance);
  e.sceneClear();
  const glb = buildKtx2Glb(KTX2);
  const info = e.gltfImageInfo(glb, 0);
  assert.ok(info, "info null");
  assert.equal(info.count, 1);
  assert.equal(info.mime, 2);
  assert.equal(info.byteLength, KTX2.length);
});