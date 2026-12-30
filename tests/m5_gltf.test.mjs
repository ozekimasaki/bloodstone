import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine, BS_ERR_UNSUPPORTED } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

const quadPos = new Float32Array([-1, 0, 0, 1, 0, 0, -1, 2, 0, 1, 2, 0]);
const quadIdx = new Uint16Array([0, 1, 2, 1, 3, 2]);

function b64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function gltfDoc({ bin, uri, sparse = false, normalized = false, sampler = null, transform = null, cameras = false, lights = false, draco = false }) {
  const views = [];
  const accessors = [];
  const parts = [];
  let off = 0;
  const pad = (n) => (n + 3) & ~3;
  const addView = (bytes) => {
    views.push({ buffer: 0, byteOffset: off, byteLength: bytes.length });
    parts.push(bytes);
    off = pad(off + bytes.length);
    return views.length - 1;
  };
  const posView = addView(new Uint8Array(quadPos.buffer));
  const idxView = addView(new Uint8Array(quadIdx.buffer));
  accessors.push({ bufferView: posView, componentType: 5126, count: 4, type: "VEC3" });
  accessors.push({ bufferView: idxView, componentType: 5123, count: 6, type: "SCALAR" });
  if (sparse) {
    const sIdx = addView(new Uint8Array(new Uint16Array([2]).buffer));
    const sVal = addView(new Uint8Array(new Float32Array([5, 5, 5]).buffer));
    accessors[0].sparse = { count: 1, indices: { bufferView: sIdx, componentType: 5123 }, values: { bufferView: sVal } };
  }
  if (normalized) {
    const uvView = addView(new Uint8Array(new Uint16Array([0, 65535, 32768, 0, 0, 0, 0, 0]).buffer));
    accessors.push({ bufferView: uvView, componentType: 5123, count: 4, type: "VEC2", normalized: true });
  }
  const attributes = { POSITION: 0 };
  if (normalized) attributes.TEXCOORD_0 = 2;
  const prim = { attributes, indices: 1 };
  if (draco) prim.extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } };
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "quad" }],
    meshes: [{ primitives: [prim] }],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: off, uri }],
  };
  if (draco) json.extensionsRequired = ["KHR_draco_mesh_compression"];
  if (sampler) {
    json.samplers = [sampler];
    json.textures = [{ source: 0, sampler: 0 }];
    json.images = [{ uri: "data:image/png;base64," }];
    json.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
    prim.material = 0;
  }
  if (transform) {
    json.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: transform } } } }];
    json.textures = [{ source: 0 }];
    json.images = [{ uri: "data:image/png;base64," }];
    prim.material = 0;
  }
  if (cameras) {
    json.cameras = [{ type: "perspective", perspective: { yfov: 0.9, znear: 0.1, zfar: 200 } }];
    json.nodes[0].camera = 0;
  }
  if (lights) {
    json.extensions = { KHR_lights_punctual: { lights: [{ type: "point", color: [1, 0.5, 0.25], intensity: 3, range: 12 }] } };
    json.nodes[0].extensions = { KHR_lights_punctual: { light: 0 } };
  }
  const binAll = new Uint8Array(off);
  let at = 0;
  for (const p of parts) {
    binAll.set(p, at);
    at = pad(at + p.length);
  }
  return { json, bin: binAll };
}

function docBytes(json) {
  return new TextEncoder().encode(JSON.stringify(json));
}

test("m5 gltf external buffer table via host", () => {
  const e = fresh();
  e.sceneClear();
  const { json, bin } = gltfDoc({ uri: "quad.bin" });
  const rc = e.gltfImportExt(docBytes(json), bin, [0], [bin.length]);
  assert.ok(rc > 0, `rc=${rc}`);
  const rd = e.meshRead(0);
  const vf = new Float32Array(rd.vertices.buffer, rd.vertices.byteOffset, 4 * 16);
  assert.equal(vf[0], -1);
  assert.equal(vf[3 * 16 + 1], 2);
});

test("m5 gltf data URI buffer decoded by engine", () => {
  const e = fresh();
  e.sceneClear();
  const built = gltfDoc({ uri: "placeholder" });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc = e.gltfImportExt(docBytes(json), new Uint8Array(0), [], []);
  assert.ok(rc > 0, `rc=${rc}`);
  const rd = e.meshRead(0);
  const vf = new Float32Array(rd.vertices.buffer, rd.vertices.byteOffset, 4 * 16);
  assert.equal(vf[16], 1);
});

test("m5 gltf sparse accessor overrides base values", () => {
  const e = fresh();
  e.sceneClear();
  const built = gltfDoc({ uri: "placeholder", sparse: true });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc = e.gltfImportExt(docBytes(json), new Uint8Array(0), [], []);
  assert.ok(rc > 0, `rc=${rc}`);
  const rd = e.meshRead(0);
  const vf = new Float32Array(rd.vertices.buffer, rd.vertices.byteOffset, 4 * 16);
  assert.equal(vf[2 * 16], 5);
  assert.equal(vf[2 * 16 + 1], 5);
  assert.equal(vf[0], -1);
});

test("m5 gltf normalized accessors", () => {
  const e = fresh();
  e.sceneClear();
  const built = gltfDoc({ uri: "placeholder", normalized: true });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc = e.gltfImportExt(docBytes(json), new Uint8Array(0), [], []);
  assert.ok(rc > 0, `rc=${rc}`);
  const rd = e.meshRead(0);
  const vf = new Float32Array(rd.vertices.buffer, rd.vertices.byteOffset, 4 * 16);
  assert.ok(Math.abs(vf[6] - 0) < 1e-6, `u0=${vf[6]}`);
  assert.ok(Math.abs(vf[7] - 1) < 1e-6, `v0=${vf[7]}`);
  assert.ok(Math.abs(vf[16 + 6] - 0.5) < 1e-4, `u1=${vf[16 + 6]}`);
});

test("m5 gltf samplers reach engine texture metadata", () => {
  const e = fresh();
  e.sceneClear();
  const tid = e.textureCreate(4, 4, true);
  e.textureUpload(tid, 0, new Uint8Array(4 * 4 * 4).fill(200));
  const built = gltfDoc({ uri: "placeholder", sampler: { wrapS: 33071, wrapT: 33648, magFilter: 9728, minFilter: 9728 } });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc = e.gltfImportExt(docBytes(json), new Uint8Array(0), [], [], [tid]);
  assert.ok(rc > 0, `rc=${rc}`);
  const info = e.ex.bs_texture_sampler_info(e.world, tid, e.scratch + 512, 4);
  assert.equal(info, 0);
  const f = new Float32Array(e.ex.memory.buffer, e.scratch + 512, 4);
  assert.deepEqual(Array.from(f), [1, 2, 0, 0]);
});

test("m5 gltf KHR_texture_transform offset/scale/rotation", () => {
  const e = fresh();
  e.sceneClear();
  const tid = e.textureCreate(4, 4, true);
  e.textureUpload(tid, 0, new Uint8Array(4 * 4 * 4).fill(200));
  const built = gltfDoc({ uri: "placeholder", transform: { offset: [0.25, 0.5], scale: [2, 3] } });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc = e.gltfImportExt(docBytes(json), new Uint8Array(0), [], [], [tid]);
  assert.ok(rc > 0, `rc=${rc}`);
  const spec = e.materialRead(0);
  assert.ok(Math.abs(spec[24] - 0.25) < 1e-6, `offx=${spec[24]}`);
  assert.ok(Math.abs(spec[26] - 2) < 1e-6, `scalex=${spec[26]}`);
  const e2 = fresh();
  e2.sceneClear();
  const rot = gltfDoc({ uri: "placeholder", transform: { rotation: 0.5 } });
  rot.json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc2 = e2.gltfImportExt(docBytes(rot.json), new Uint8Array(0), [], [], [tid]);
  assert.ok(rc2 > 0, `rot rc=${rc2}`);
  const rs = e2.materialRead(0);
  assert.ok(Math.abs(rs[28] - Math.cos(0.5)) < 1e-5, `r00=${rs[28]}`);
  assert.ok(Math.abs(rs[29] + Math.sin(0.5)) < 1e-5, `r01=${rs[29]}`);
  assert.ok(Math.abs(rs[30] - Math.sin(0.5)) < 1e-5, `r10=${rs[30]}`);
  assert.ok(Math.abs(rs[31] - Math.cos(0.5)) < 1e-5, `r11=${rs[31]}`);
});

test("m5 gltf cameras and KHR_lights_punctual", () => {
  const e = fresh();
  e.sceneClear();
  const cams0 = e.cameraCount();
  const lights0 = e.lightCount();
  const built = gltfDoc({ uri: "placeholder", cameras: true, lights: true });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  const rc = e.gltfImportExt(docBytes(json), new Uint8Array(0), [], []);
  assert.ok(rc > 0, `rc=${rc}`);
  assert.equal(e.cameraCount(), cams0 + 1);
  assert.equal(e.lightCount(), lights0 + 1);
});

test("m5 gltf draco rejected; basisu extension allowed", () => {
  const e = fresh();
  e.sceneClear();
  const built = gltfDoc({ uri: "placeholder", draco: true });
  const bin = built.bin;
  const json = built.json;
  json.buffers[0].uri = "data:application/octet-stream;base64," + b64(bin);
  assert.equal(e.gltfImportExt(docBytes(json), new Uint8Array(0), [], []), BS_ERR_UNSUPPORTED);
  const e2 = fresh();
  e2.sceneClear();
  const j2 = { asset: { version: "2.0" }, extensionsUsed: ["KHR_texture_basisu"], scenes: [{ nodes: [] }], nodes: [] };
  assert.ok(e2.gltfImportExt(docBytes(j2), new Uint8Array(0), [], []) >= 0, "basisu extension allowed");
});

test("m5 glb regression: sample.glb still imports", () => {
  const e = fresh();
  e.sceneClear();
  const bytes = new Uint8Array(fs.readFileSync(new URL("../assets/sample.glb", import.meta.url)));
  const rc = e.gltfImport(bytes);
  assert.ok(rc > 0, `rc=${rc}`);
});
test("m5 bscene v7 roundtrip keeps texture sampler metadata", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const tid = e.textureCreate(8, 8, true);
  e.textureUpload(tid, 0, new Uint8Array(8 * 8 * 4).fill(180));
  assert.equal(e.ex.bs_texture_set_sampler(e.world, tid, 1, 2, 0, 0), 0);
  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(json.version, 10);
  const t = json.textures.find((x) => x.id === tid);
  assert.deepEqual(t.sampler, [1, 2, 0, 0]);
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  const sp = e2.textureSamplerInfo(tid);
  assert.deepEqual(Array.from(sp), [1, 2, 0, 0]);
});
