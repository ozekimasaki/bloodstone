// M10a glTF KHR_materials_* physical extension import mapping.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

function buildGlb(material) {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const idx = new Uint16Array([0, 1, 2]);
  const chunks = [pos, nrm, idx];
  const comps = [5126, 5126, 5123];
  const types = ["VEC3", "VEC3", "SCALAR"];
  const counts = [3, 3, 3];
  const views = [];
  const accessors = [];
  const binParts = [];
  let off = 0;
  const pad = (n) => (n + 3) & ~3;
  for (let i = 0; i < chunks.length; i++) {
    const bytes = new Uint8Array(chunks[i].buffer);
    views.push({ buffer: 0, byteOffset: off, byteLength: bytes.length });
    accessors.push({ bufferView: i, componentType: comps[i], count: counts[i], type: types[i] });
    binParts.push(bytes);
    off = pad(off + bytes.length);
  }
  const bin = new Uint8Array(off);
  let at = 0;
  for (const part of binParts) { bin.set(part, at); at = pad(at + part.length); }
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [material],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: bin.length }],
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = pad(jsonBytes.length);
  const jsonChunk = new Uint8Array(jsonPad);
  jsonChunk.set(jsonBytes);
  for (let i = jsonBytes.length; i < jsonPad; i++) jsonChunk[i] = 0x20;
  const binPad = pad(bin.length);
  const binChunk = new Uint8Array(binPad);
  binChunk.set(bin);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const glb = new Uint8Array(total);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonChunk.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.set(jsonChunk, 20);
  let o = 20 + jsonChunk.length;
  dv.setUint32(o, binChunk.length, true);
  dv.setUint32(o + 4, 0x004e4942, true);
  glb.set(binChunk, o + 8);
  return glb;
}

function nearly(a, b, label) {
  assert.ok(Math.abs(a - b) < 1e-5, `${label}: expected ${b}, got ${a}`);
}

test("glTF KHR_materials_* physical extensions map to spec words 32..56", () => {
  const e = fresh();
  const mat = {
    name: "phys",
    pbrMetallicRoughness: { baseColorFactor: [0.5, 0.5, 0.5, 1], metallicFactor: 0, roughnessFactor: 0.5 },
    extensions: {
      KHR_materials_clearcoat: { clearcoatFactor: 0.8, clearcoatRoughnessFactor: 0.2 },
      KHR_materials_sheen: { sheenColorFactor: [0.5, 0.6, 0.7], sheenRoughnessFactor: 0.3 },
      KHR_materials_ior: { ior: 1.8 },
      KHR_materials_specular: { specularFactor: 0.6, specularColorFactor: [1, 0.9, 0.8] },
      KHR_materials_iridescence: { iridescenceFactor: 1, iridescenceIor: 1.3, iridescenceThicknessMinimum: 100, iridescenceThicknessMaximum: 400 },
      KHR_materials_anisotropy: { anisotropyStrength: 0.5, anisotropyRotation: 0.7 },
      KHR_materials_transmission: { transmissionFactor: 0.9 },
      KHR_materials_volume: { thicknessFactor: 2, attenuationDistance: 5, attenuationColor: [0.2, 0.4, 0.6] },
    },
  };
  const rc = e.gltfImport(buildGlb(mat));
  assert.ok(rc >= 0, `import rc=${rc}`);
  const s = e.materialRead(0);
  assert.equal(s.length, 64);
  nearly(s[32], 0.8, "clearcoat");
  nearly(s[33], 0.2, "clearcoatRoughness");
  nearly(s[34], 1.0, "sheen present");
  nearly(s[35], 0.3, "sheenRoughness");
  nearly(s[36], 0.5, "sheenColor.r");
  nearly(s[37], 0.6, "sheenColor.g");
  nearly(s[38], 0.7, "sheenColor.b");
  nearly(s[39], 1.0, "iridescence");
  nearly(s[40], 1.3, "iridescenceIOR");
  nearly(s[41], 100, "iridescenceThicknessMin");
  nearly(s[42], 400, "iridescenceThicknessMax");
  nearly(s[43], 0.5, "anisotropy");
  nearly(s[44], 0.7, "anisotropyRotation");
  nearly(s[45], 1.8, "ior");
  nearly(s[46], 0.6, "specularIntensity");
  nearly(s[47], 1.0, "specularColor.r");
  nearly(s[48], 0.9, "specularColor.g");
  nearly(s[49], 0.8, "specularColor.b");
  nearly(s[51], 0.9, "transmission");
  nearly(s[52], 2.0, "thickness");
  nearly(s[53], 5.0, "attenuationDistance");
  nearly(s[54], 0.2, "attenuationColor.r");
  nearly(s[55], 0.4, "attenuationColor.g");
  nearly(s[56], 0.6, "attenuationColor.b");
});

test("glTF material without physical extensions keeps defaults", () => {
  const e = fresh();
  const mat = { name: "plain", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.5 } };
  const rc = e.gltfImport(buildGlb(mat));
  assert.ok(rc >= 0, `import rc=${rc}`);
  const s = e.materialRead(0);
  nearly(s[32], 0, "clearcoat default");
  nearly(s[34], 0, "sheen default");
  nearly(s[45], 1.5, "ior default");
  nearly(s[46], 1.0, "specularIntensity default");
  nearly(s[47], 1.0, "specularColor.r default");
  nearly(s[48], 1.0, "specularColor.g default");
  nearly(s[49], 1.0, "specularColor.b default");
  nearly(s[51], 0, "transmission default");
});