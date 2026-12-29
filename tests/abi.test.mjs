// SPEC 17.2 Node ABI テスト。
// dist/bloodstone.wasm を node --test で直接検証する。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Engine,
  BS_OK,
  BS_ERR_FORMAT,
  BS_ERR_VERSION,
  BS_ERR_RANGE,
  BS_ERR_BUFFER_TOO_SMALL,
  BS_ERR_UNSUPPORTED,
} from "../web/wasm.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM_BYTES = fs.readFileSync(path.join(ROOT, "dist", "bloodstone.wasm"));
const GLB_BYTES = fs.readFileSync(path.join(ROOT, "assets", "sample.glb"));
const MATERIALS_DIR = path.join(ROOT, "materials");

const FRAME_MAX_WORDS = 8416;
const SCENE_MAX_BYTES = 4194304;
const HEADER_WORDS = 80;
const LIGHT_WORDS = 16;
const INSTANCE_OFFSET = 224;
const INSTANCE_WORDS = 32;

async function freshEngine() {
  const { instance } = await WebAssembly.instantiate(WASM_BYTES, {});
  return new Engine(instance);
}

function nearly(actual, expected, eps = 1e-4, label = "") {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected}, got ${actual}`,
  );
}

function arrayNearly(actual, expected, eps = 1e-4, label = "") {
  assert.equal(actual.length, expected.length, `${label}: length`);
  for (let i = 0; i < expected.length; i++) {
    nearly(actual[i], expected[i], eps, `${label}[${i}]`);
  }
}

function allFinite(values, label = "") {
  for (let i = 0; i < values.length; i++) {
    assert.ok(Number.isFinite(values[i]), `${label}[${i}] is not finite: ${values[i]}`);
  }
}

function sameBits(a, b) {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.ok(Object.is(a[i], b[i]), `word ${i}: ${a[i]} !== ${b[i]}`);
  }
}

function frameInstances(frame, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const off = INSTANCE_OFFSET + i * INSTANCE_WORDS;
    out.push(Array.from(frame.subarray(off, off + INSTANCE_WORDS)));
  }
  return out;
}

function materialKindId(kind) {
  if (kind === "pbr") return 0;
  if (kind === "grid") return 1;
  if (kind === "plasma") return 2;
  throw new Error(`unknown kind: ${kind}`);
}

function specFromBmat(json) {
  const spec = new Array(16).fill(0);
  spec[0] = materialKindId(json.kind);
  for (let i = 0; i < 4; i++) spec[1 + i] = json.baseColor[i];
  spec[5] = json.metallic;
  spec[6] = json.roughness;
  for (let i = 0; i < 3; i++) spec[7 + i] = json.emissive[i];
  spec[10] = json.emissiveStrength;
  for (let i = 0; i < 4; i++) spec[11 + i] = json.params[i];
  return spec;
}

test("1. wasm をインポートなしでインスタンス化できる", async () => {
  const mod = await WebAssembly.compile(WASM_BYTES);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const required of [
    "blood_alloc", "blood_free",
    "bs_abi_version", "bs_world_size", "bs_frame_max_words", "bs_scene_max_bytes",
    "bs_world_init", "bs_demo_build", "bs_world_state", "bs_build_frame",
    "bs_physics_step_once", "bs_mesh_info", "bs_mesh_read",
    "bs_scene_save", "bs_scene_load", "bs_gltf_import",
    "bs_material_export", "bs_material_import", "bs_entity_read", "bs_pick",
  ]) {
    assert.ok(names.includes(required), `missing export ${required}`);
  }
  const instance = await WebAssembly.instantiate(mod, {});
  assert.equal(instance.exports.bs_abi_version(), 1);
});

test("2. ABI バージョンとサイズ定数", async () => {
  const { instance } = await WebAssembly.instantiate(WASM_BYTES, {});
  const ex = instance.exports;
  assert.equal(ex.bs_abi_version(), 1);
  const worldSize = ex.bs_world_size();
  assert.ok(Number.isInteger(worldSize) && worldSize > 1024, `world_size=${worldSize}`);
  assert.equal(ex.bs_frame_max_words(), FRAME_MAX_WORDS);
  assert.equal(ex.bs_scene_max_bytes(), SCENE_MAX_BYTES);
});

test("3. blood_alloc が別領域を返し、World とバッファが重ならない", async () => {
  const { instance } = await WebAssembly.instantiate(WASM_BYTES, {});
  const ex = instance.exports;
  const ranges = [
    [ex.blood_alloc(1024, 16), 1024],
    [ex.blood_alloc(2048, 16), 2048],
    [ex.blood_alloc(256, 16), 256],
  ];
  const engine = new Engine(instance);
  ranges.push(
    [engine.world, engine.worldSize],
    [engine.framePtr, engine.frameMaxWords * 4],
    [engine.scenePtr, engine.sceneMaxBytes],
    [engine.vPtr, 32768 * 32],
    [engine.iPtr, 131072 * 4],
    [engine.scratch, 8192],
  );
  for (const [ptr, size] of ranges) {
    assert.ok(ptr > 0, "pointer must be non-null");
    assert.equal(ptr % 16, 0, `pointer ${ptr} must be 16-aligned`);
    assert.ok(size > 0);
  }
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sorted.length; i++) {
    const prevEnd = sorted[i - 1][0] + sorted[i - 1][1];
    assert.ok(prevEnd <= sorted[i][0], "regions overlap");
  }
  const mem = new Uint8Array(ex.memory.buffer);
  for (let i = 0; i < ranges.length; i++) {
    mem.fill((i + 1) * 7, ranges[i][0], ranges[i][0] + ranges[i][1]);
  }
  for (let i = 0; i < ranges.length; i++) {
    const [ptr, size] = ranges[i];
    assert.equal(mem[ptr], (i + 1) * 7, `region ${i} start`);
    assert.equal(mem[ptr + size - 1], (i + 1) * 7, `region ${i} end`);
  }
});

test("4. demo_build とフレームパケットの内容", async () => {
  const engine = await freshEngine();
  const initState = engine.worldState();
  assert.equal(initState[0], 0);
  assert.equal(initState[1], 1);
  assert.equal(initState[2], 1);
  arrayNearly(initState.slice(3, 6), [0, -9.81, 0], 1e-4, "default gravity");
  assert.equal(initState[12], 0);

  assert.equal(engine.demoBuild(), BS_OK);
  const state = engine.worldState();
  assert.equal(state[0], 0, "paused");
  assert.equal(state[1], 1, "time_scale");
  assert.equal(state[2], 1, "restitution_scale");
  arrayNearly(state.slice(3, 6), [0, -12, 0], 1e-4, "gravity");
  assert.equal(state[6], 0, "time");
  assert.equal(state[7], 1, "pulse");
  assert.equal(state[8], 0, "view_mode");
  assert.equal(state[9], 0, "accumulator");
  assert.equal(state[10], 1, "camera_auto");
  assert.equal(state[12], 34, "entity_count");
  assert.equal(state[13], 34, "active entities");
  assert.equal(state[14], 31, "body_count");
  assert.equal(state[15], 31, "active bodies");
  for (let i = 16; i < 40; i++) assert.equal(state[i], 0, `reserved state[${i}]`);

  const frame = engine.buildFrame(800, 600, 0);
  assert.equal(frame.length, INSTANCE_OFFSET + 34 * INSTANCE_WORDS);
  assert.equal(frame[0], 1, "packet version");
  assert.equal(frame[1], 34, "instance_count");
  assert.equal(frame[2], 2, "light_count");
  assert.equal(frame[3], 0, "shadow_light_index");
  assert.equal(frame[4], 800);
  assert.equal(frame[5], 600);
  assert.equal(frame[6], 0);
  assert.equal(frame[7], 0);
  for (let i = 18; i < 32; i++) assert.equal(frame[i], 0, `reserved header[${i}]`);
  allFinite(frame.subarray(8, 18), "header camera/ambient");
  allFinite(frame.subarray(32, 64), "view_proj/shadow_view_proj");
  nearly(frame[64], 1 / 2048, 1e-7, "shadow_texel_x");
  nearly(frame[65], 1 / 2048, 1e-7, "shadow_texel_y");
  nearly(frame[66], 0.02, 1e-6, "shadow_normal_bias");
  nearly(frame[67], 0.0015, 1e-6, "shadow_depth_bias");
  for (let i = 68; i < 80; i++) assert.equal(frame[i], 0, `reserved header[${i}]`);

  const dir = Array.from(frame.subarray(HEADER_WORDS, HEADER_WORDS + LIGHT_WORDS));
  assert.equal(dir[0], 0, "directional kind");
  nearly(Math.hypot(dir[1], dir[2], dir[3]), 1, 1e-5, "directional dir length");
  arrayNearly(dir.slice(1, 4), [-0.44943854, 0.79900187, 0.39950094], 1e-4, "directional dir");
  arrayNearly(dir.slice(4, 7), [1.0, 0.94, 0.86], 1e-5, "directional color");
  nearly(dir[7], 3.2, 1e-5, "directional intensity");
  assert.equal(dir[8], 0);
  assert.equal(dir[9], 1);
  for (let i = 10; i < 16; i++) assert.equal(dir[i], 0, `reserved dir light[${i}]`);

  const point = Array.from(frame.subarray(HEADER_WORDS + LIGHT_WORDS, HEADER_WORDS + 2 * LIGHT_WORDS));
  assert.equal(point[0], 1, "point kind");
  arrayNearly(point.slice(1, 4), [0, 2.6, 0], 1e-4, "point position");
  arrayNearly(point.slice(4, 7), [0.35, 0.85, 1.0], 1e-5, "point color");
  nearly(point[7], 4.125, 1e-4, "point intensity at t=0 (pulse)");
  nearly(point[8], 14, 1e-4, "point range");
  assert.equal(point[9], 0);
  for (let i = 10; i < 16; i++) assert.equal(point[i], 0, `reserved point light[${i}]`);

  const inst = frameInstances(frame, 34);
  for (let i = 0; i < inst.length; i++) {
    allFinite(inst[i], `instance ${i}`);
    const mesh = inst[i][27];
    assert.ok(Number.isInteger(mesh) && mesh >= 0 && mesh < engine.meshCount(), `instance ${i} mesh`);
  }
  arrayNearly(inst[0].slice(0, 16), [
    25, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 25, 0,
    0, 0, 0, 1,
  ], 1e-5, "floor model matrix");
  arrayNearly(inst[0].slice(16, 32), [
    0.035, 0.04, 0.05, 1,
    0, 0.75,
    0.1, 0.42, 0.5,
    1, 1,
    0,
    1.5, 1, 1, 18,
  ], 1e-5, "floor material");

  arrayNearly(inst[1].slice(0, 16), [
    0.4, 0, 0, 0,
    0, 1.2, 0, 0,
    0, 0, 24.8, 0,
    12.2, 0.6, 0, 1,
  ], 1e-4, "wall 1 model matrix");
  arrayNearly(inst[1].slice(16, 22), [0.08, 0.09, 0.11, 1, 0.1, 0.85], 1e-5, "wall material");

  arrayNearly(inst[31].slice(16, 32), [
    0.05, 0.12, 0.15, 1,
    0, 0.3,
    0.25, 0.85, 1.0,
    6,
    2,
    2,
    1.4, 1.8, 2.2, 0.35,
  ], 1e-5, "plasma orb material");

  for (const idx of [32, 33]) {
    const m = inst[idx].slice(0, 16);
    const c0 = [m[0], m[1], m[2]];
    const c1 = [m[4], m[5], m[6]];
    const c2 = [m[8], m[9], m[10]];
    nearly(Math.hypot(...c0), 1, 1e-4, `ring ${idx} c0 length`);
    nearly(Math.hypot(...c1), 1, 1e-4, `ring ${idx} c1 length`);
    nearly(Math.hypot(...c2), 1, 1e-4, `ring ${idx} c2 length`);
    nearly(c0[0] * c1[0] + c0[1] * c1[1] + c0[2] * c1[2], 0, 1e-4, `ring ${idx} orthogonal`);
    arrayNearly([m[12], m[13], m[14]], [0, 2.6, 0], 1e-4, `ring ${idx} translation`);
  }
});

test("5. 180 ステップの決定性（2 回実行でビット一致）", async () => {
  const a = await freshEngine();
  const b = await freshEngine();
  assert.equal(a.demoBuild(), BS_OK);
  assert.equal(b.demoBuild(), BS_OK);
  for (let i = 0; i < 180; i++) {
    assert.equal(a.physicsStepOnce(), 1);
    assert.equal(b.physicsStepOnce(), 1);
  }
  const sa = a.worldState();
  const sb = b.worldState();
  sameBits(sa, sb);
  assert.ok(sa[6] > 1.4 && sa[6] < 1.6, `time after 180 steps: ${sa[6]}`);
  const fa = a.buildFrame(800, 600, 0);
  const fb = b.buildFrame(800, 600, 0);
  sameBits(fa, fb);
  const count = a.entityCount();
  assert.equal(count, 34);
  for (let i = 0; i < count; i++) {
    sameBits(a.entityRead(i), b.entityRead(i));
    assert.equal(a.entityName(i), b.entityName(i));
  }
  for (let i = 0; i < 34; i++) {
    const r = a.entityRead(i);
    allFinite(r, `entity ${i}`);
  }
});

test("6. メッシュの読み出しと法線", async () => {
  const engine = await freshEngine();
  engine.demoBuild();
  assert.equal(engine.meshCount(), 4);
  const expected = [
    [4, 6],
    [24, 36],
    [693, 3840],
    [1029, 5760],
  ];
  for (let m = 0; m < 4; m++) {
    const info = engine.meshInfo(m);
    assert.equal(info.vertexCount, expected[m][0], `mesh ${m} vertexCount`);
    assert.equal(info.indexCount, expected[m][1], `mesh ${m} indexCount`);
    assert.ok(info.min[0] <= info.max[0] && info.min[1] <= info.max[1] && info.min[2] <= info.max[2]);
    const data = engine.meshRead(m);
    assert.equal(data.vertices.length, expected[m][0] * 32);
    assert.equal(data.indices.length, expected[m][1]);
    for (let i = 0; i < data.indices.length; i++) {
      assert.ok(data.indices[i] < expected[m][0], `mesh ${m} index ${i} out of range`);
    }
    const dv = new DataView(data.vertices.buffer, data.vertices.byteOffset, data.vertices.byteLength);
    for (let v = 0; v < expected[m][0]; v++) {
      const base = v * 32;
      const pos = [dv.getFloat32(base, true), dv.getFloat32(base + 4, true), dv.getFloat32(base + 8, true)];
      const nrm = [dv.getFloat32(base + 12, true), dv.getFloat32(base + 16, true), dv.getFloat32(base + 20, true)];
      const uv = [dv.getFloat32(base + 24, true), dv.getFloat32(base + 28, true)];
      allFinite(pos, `mesh ${m} v${v} pos`);
      allFinite(nrm, `mesh ${m} v${v} normal`);
      allFinite(uv, `mesh ${m} v${v} uv`);
      nearly(Math.hypot(...nrm), 1, 1e-4, `mesh ${m} v${v} normal length`);
      assert.ok(uv[0] >= -1e-6 && uv[0] <= 1 + 1e-6);
      assert.ok(uv[1] >= -1e-6 && uv[1] <= 1 + 1e-6);
    }
    for (let k = 0; k < 3; k++) {
      nearly(info.min[k], Math.min(...Array.from({ length: expected[m][0] }, (_, v) => dv.getFloat32(v * 32 + k * 4, true))), 1e-6, `mesh ${m} min[${k}]`);
    }
  }
  const plane = engine.meshRead(0);
  const pdv = new DataView(plane.vertices.buffer, plane.vertices.byteOffset, plane.vertices.byteLength);
  for (let v = 0; v < 4; v++) {
    arrayNearly(
      [pdv.getFloat32(v * 32 + 12, true), pdv.getFloat32(v * 32 + 16, true), pdv.getFloat32(v * 32 + 20, true)],
      [0, 1, 0], 1e-6, `plane normal ${v}`,
    );
  }
  const sph = engine.meshRead(2);
  const sdv = new DataView(sph.vertices.buffer, sph.vertices.byteOffset, sph.vertices.byteLength);
  for (let v = 0; v < 693; v += 37) {
    const pos = [0, 1, 2].map((k) => sdv.getFloat32(v * 32 + k * 4, true));
    const nrm = [0, 1, 2].map((k) => sdv.getFloat32(v * 32 + 12 + k * 4, true));
    const len = Math.hypot(...pos);
    if (len > 1e-5) arrayNearly(nrm, pos.map((x) => x / len), 1e-4, `sphere normal ${v}`);
  }
});

test("7. シーン保存と読み込みの往復", async () => {
  const src = await freshEngine();
  src.demoBuild();
  for (let i = 0; i < 180; i++) src.physicsStepOnce();
  src.setPaused(true);
  const stateBefore = src.worldState();
  const frameBefore = src.buildFrame(800, 600, 0);
  const entitiesBefore = [];
  for (let i = 0; i < 34; i++) {
    entitiesBefore.push({ read: src.entityRead(i), name: src.entityName(i) });
  }
  const saved = src.sceneSave();
  assert.equal(saved[0], 0x7b, "scene must start with {");
  assert.ok(saved.length > 1024);
  assert.ok(saved.length <= SCENE_MAX_BYTES);
  const parsed = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(parsed.format, "bloodstone.scene");
  assert.equal(parsed.version, 1);
  assert.equal(parsed.entities.length, 34);
  assert.equal(parsed.meshes.length, 4);
  assert.equal(parsed.materials.length, 13);
  assert.equal(parsed.lights.length, 2);

  const dst = await freshEngine();
  const rc = dst.sceneLoad(saved);
  assert.equal(rc, 34, "scene_load returns active entity count");
  const stateAfter = dst.worldState();
  assert.equal(stateAfter[0], 1, "load pauses the scene");
  for (let i = 0; i < 40; i++) {
    if (i === 11) continue; // scene_revision はワールドごとの構造変更カウンタ
    assert.ok(Object.is(stateBefore[i], stateAfter[i]), `state[${i}]: ${stateBefore[i]} !== ${stateAfter[i]}`);
  }
  const frameAfter = dst.buildFrame(800, 600, 0);
  assert.equal(frameAfter.length, frameBefore.length);
  for (let i = 0; i < frameBefore.length; i++) {
    // 回転は保存・読み込みで正規化し直すため、モデル行列に 1 ulp 程度の差が出る
    nearly(frameAfter[i], frameBefore[i], 1e-5, `frame word ${i}`);
  }

  assert.equal(dst.meshCount(), 4);
  assert.equal(dst.materialCount(), 13);
  assert.equal(dst.lightCount(), 2);
  for (let i = 0; i < 34; i++) {
    const r = dst.entityRead(i);
    const b = entitiesBefore[i];
    assert.equal(dst.entityName(i), b.name, `entity ${i} name`);
    for (let k = 0; k <= 10; k++) {
      assert.ok(Object.is(r[k], b.read[k]), `entity ${i} word ${k}: ${r[k]} !== ${b.read[k]}`);
    }
    for (let k = 11; k <= 14; k++) {
      nearly(r[k], b.read[k], 1e-5, `entity ${i} rotation[${k - 11}]`);
    }
    for (let k = 15; k <= 26; k++) {
      assert.ok(Object.is(r[k], b.read[k]), `entity ${i} word ${k}: ${r[k]} !== ${b.read[k]}`);
    }
    for (let k = 27; k <= 32; k++) {
      if (b.read[6] === 1) {
        assert.equal(r[k], 0, `dynamic entity ${i} velocity[${k}] must reset on load`);
      } else if (b.read[6] === 2) {
        nearly(r[k], b.read[k], 1e-5, `kinematic entity ${i} velocity[${k}]`);
      }
    }
  }

  const again = dst.sceneSave();
  assert.ok(again.length > 1024);
  const parsedAgain = JSON.parse(new TextDecoder().decode(again));
  assert.equal(parsedAgain.entities.length, 34);
  assert.equal(parsedAgain.time, parsed.time);
  assert.equal(parsedAgain.entities[7].position.join(","), parsed.entities[7].position.join(","));
});

test("8. 壊れたシーン入力で状態が変わらない", async () => {
  const engine = await freshEngine();
  engine.demoBuild();
  for (let i = 0; i < 30; i++) engine.physicsStepOnce();
  const stateBefore = engine.worldState();
  const frameBefore = engine.buildFrame(800, 600, 0);
  const namesBefore = Array.from({ length: 34 }, (_, i) => engine.entityName(i));
  const saved = engine.sceneSave();
  const text = new TextDecoder().decode(saved);

  const cases = [
    ["empty", new Uint8Array(0), BS_ERR_FORMAT],
    ["truncated", saved.subarray(0, saved.length >> 1), BS_ERR_FORMAT],
    ["not json", new TextEncoder().encode("not a scene"), BS_ERR_FORMAT],
    ["wrong version", new TextEncoder().encode(text.replace('"version":1', '"version":2')), BS_ERR_VERSION],
    ["wrong format", new TextEncoder().encode(text.replace('"bloodstone.scene"', '"bloodstone.other"')), BS_ERR_FORMAT],
    ["broken tail", new TextEncoder().encode(text.slice(0, text.length - 7)), BS_ERR_FORMAT],
    ["bad reference", new TextEncoder().encode(text.replace('"mesh":0', '"mesh":99')), BS_ERR_RANGE],
    ["bad base64", new TextEncoder().encode(text.replace(/"vertices":"[A-Za-z0-9+/]/, '"vertices":"!!')), BS_ERR_FORMAT],
  ];
  for (const [label, bytes, code] of cases) {
    const rc = engine.sceneLoad(bytes);
    assert.equal(rc, code, `${label}: rc=${rc}`);
    const state = engine.worldState();
    sameBits(state, stateBefore);
    sameBits(engine.buildFrame(800, 600, 0), frameBefore);
    for (let i = 0; i < 34; i++) {
      assert.equal(engine.entityName(i), namesBefore[i], `${label}: entity ${i} name`);
    }
  }
});

test("9. assets/sample.glb の取り込み", async () => {
  const engine = await freshEngine();
  const rc = engine.gltfImport(GLB_BYTES);
  assert.equal(rc, 4, "added entity count");
  assert.equal(engine.entityCount(), 4);
  assert.equal(engine.meshCount(), 4);
  assert.equal(engine.materialCount(), 3);

  const parsed = JSON.parse(new TextDecoder().decode(engine.sceneSave()));
  assert.deepEqual(
    parsed.meshes.map((m) => m.name),
    ["CubeNode:0", "PanelNode:0", "PanelNode:1", "Mirror:0"],
  );
  assert.deepEqual(
    parsed.materials.map((m) => m.name),
    ["Copper", "Glow", "glTF Default"],
  );
  assert.equal(parsed.entities.length, 4);
  assert.equal(parsed.entities[0].name, "CubeNode");
  assert.equal(parsed.entities[1].name, "PanelNode");
  assert.equal(parsed.entities[2].name, "PanelNode");
  assert.equal(parsed.entities[3].name, "Mirror");

  const e0 = engine.entityRead(0);
  assert.equal(e0[0], 1, "active");
  assert.equal(e0[1], 0, "mesh");
  assert.equal(e0[2], 0, "material");
  assert.equal(e0[3], 1, "visible");
  assert.equal(e0[4], 1, "castShadow");
  assert.equal(e0[5], 0, "hasBody");
  arrayNearly(e0.slice(8, 11), [0, 0.75, -2], 1e-5, "CubeNode position");
  arrayNearly(e0.slice(11, 15), [0, 0.3826834, 0, 0.9238795], 1e-5, "CubeNode rotation");
  nearly(Math.hypot(e0[11], e0[12], e0[13], e0[14]), 1, 1e-5, "CubeNode rotation normalized");
  arrayNearly(e0.slice(15, 18), [1, 1, 1], 1e-5, "CubeNode scale");

  for (const idx of [1, 2]) {
    const e = engine.entityRead(idx);
    assert.equal(e[0], 1);
    assert.equal(e[1], idx, `PanelNode mesh ${idx}`);
    assert.equal(e[2], idx, `PanelNode material ${idx}`);
    assert.equal(e[5], 0);
    arrayNearly(e.slice(8, 11), [-1.2, 0.8, -2], 1e-5, "PanelNode position");
    arrayNearly(e.slice(11, 15), [0, 0, 0, 1], 1e-5, "PanelNode rotation");
    arrayNearly(e.slice(15, 18), [1.6, 1, 1], 1e-5, "PanelNode scale");
  }

  const e3 = engine.entityRead(3);
  assert.equal(e3[0], 1);
  assert.equal(e3[1], 3, "Mirror mesh");
  assert.equal(e3[2], 0, "Mirror material Copper");
  arrayNearly(e3.slice(8, 11), [1.2, 0.75, -2], 1e-5, "Mirror position");
  arrayNearly(e3.slice(11, 15), [0, 0, 0, 1], 1e-5, "Mirror rotation");
  arrayNearly(e3.slice(15, 18), [-0.6, 0.6, 0.6], 1e-5, "Mirror scale");

  const expectedMeshes = [[24, 36], [6, 6], [3, 3], [24, 36]];
  for (let m = 0; m < 4; m++) {
    const info = engine.meshInfo(m);
    assert.equal(info.vertexCount, expectedMeshes[m][0], `mesh ${m} vertexCount`);
    assert.equal(info.indexCount, expectedMeshes[m][1], `mesh ${m} indexCount`);
  }

  const copper = engine.materialRead(0);
  arrayNearly(copper.slice(0, 11), [0, 0.72, 0.45, 0.2, 1, 1, 0.3, 0, 0, 0, 1], 1e-5, "Copper");
  const glow = engine.materialRead(1);
  arrayNearly(glow.slice(0, 11), [0, 0.1, 0.2, 0.3, 1, 0, 0.8, 0.2, 0.6, 1, 2.5], 1e-5, "Glow");
  const def = engine.materialRead(2);
  arrayNearly(def.slice(0, 11), [0, 1, 1, 1, 1, 1, 1, 0, 0, 0, 1], 1e-5, "glTF Default");
  assert.equal(engine.materialName(0), "Copper");
  assert.equal(engine.materialName(1), "Glow");
  assert.equal(engine.materialName(2), "glTF Default");

  const panel = engine.meshRead(1);
  const pdv = new DataView(panel.vertices.buffer, panel.vertices.byteOffset, panel.vertices.byteLength);
  for (let v = 0; v < 6; v++) {
    arrayNearly(
      [pdv.getFloat32(v * 32 + 12, true), pdv.getFloat32(v * 32 + 16, true), pdv.getFloat32(v * 32 + 20, true)],
      [0, 0, 1], 1e-5, `panel computed normal ${v}`,
    );
  }
  const tri = engine.meshRead(2);
  const tdv = new DataView(tri.vertices.buffer, tri.vertices.byteOffset, tri.vertices.byteLength);
  for (let v = 0; v < 3; v++) {
    arrayNearly(
      [tdv.getFloat32(v * 32 + 12, true), tdv.getFloat32(v * 32 + 16, true), tdv.getFloat32(v * 32 + 20, true)],
      [0, 0, 1], 1e-5, `tri computed normal ${v}`,
    );
  }

  const frame = engine.buildFrame(800, 600, 0);
  assert.equal(frame[1], 4, "frame instance_count after import");
  assert.equal(frame[2], 0, "no lights");

  const before = engine.worldState();
  const short = engine.gltfImport(GLB_BYTES.subarray(0, 64));
  assert.equal(short, BS_ERR_FORMAT, "truncated GLB must fail");
  sameBits(engine.worldState(), before);
  assert.equal(engine.entityCount(), 4);
  assert.equal(engine.meshCount(), 4);
  assert.equal(engine.materialCount(), 3);
});

test("10. マテリアル出力と .bmat ファイル群の値一致", async () => {
  const files = JSON.parse(fs.readFileSync(path.join(MATERIALS_DIR, "index.json"), "utf8")).materials;
  assert.equal(files.length, 13);

  const engine = await freshEngine();
  engine.demoBuild();
  assert.equal(engine.materialCount(), files.length);

  const roundtrip = await freshEngine();
  for (let i = 0; i < files.length; i++) {
    const name = files[i];
    const bytes = fs.readFileSync(path.join(MATERIALS_DIR, `${name}.bmat`));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    const expected = specFromBmat(parsed);

    const demoIdx = engine.materialFind(name);
    assert.equal(demoIdx, i, `demo material index of ${name}`);
    const demoSpec = engine.materialRead(i);
    for (let k = 0; k < 16; k++) {
      nearly(demoSpec[k], expected[k], 1e-6, `demo ${name} spec[${k}]`);
    }

    const fresh = await freshEngine();
    const idx = fresh.materialImport(bytes);
    assert.equal(idx, 0, `import ${name} into empty world`);
    assert.equal(fresh.materialName(idx), parsed.name);
    const spec = fresh.materialRead(idx);
    for (let k = 0; k < 16; k++) {
      nearly(spec[k], expected[k], 1e-6, `imported ${name} spec[${k}]`);
    }

    const exported = fresh.materialExport(idx);
    assert.ok(exported && exported.length > 0, `export ${name}`);
    const outJson = JSON.parse(new TextDecoder().decode(exported));
    assert.equal(outJson.format, "bloodstone.material");
    assert.equal(outJson.version, 1);
    assert.equal(outJson.name, parsed.name);

    const idx2 = roundtrip.materialImport(exported);
    assert.equal(idx2, i, `roundtrip index for ${name}`);
    assert.equal(roundtrip.materialName(idx2), parsed.name);
    const spec2 = roundtrip.materialRead(idx2);
    for (let k = 0; k < 16; k++) {
      assert.ok(Object.is(spec2[k], spec[k]), `roundtrip ${name} spec[${k}]: ${spec2[k]} !== ${spec[k]}`);
    }
    sameBits(roundtrip.materialExport(idx2), exported);
  }
  assert.equal(roundtrip.materialCount(), files.length);

  const before = roundtrip.worldState();
  assert.equal(roundtrip.materialImport(new TextEncoder().encode("{}")), BS_ERR_FORMAT);
  assert.equal(roundtrip.materialImport(new TextEncoder().encode('{"format":"bloodstone.material","version":1,"name":"x","kind":"unknown"}')), BS_ERR_UNSUPPORTED);
  sameBits(roundtrip.worldState(), before);
  assert.equal(roundtrip.materialCount(), files.length);

  const bad = new TextEncoder().encode('{"format":"bloodstone.material","version":2,"name":"x","kind":"pbr"}');
  assert.equal(roundtrip.materialImport(bad), BS_ERR_VERSION);
});

test("11. 無効入力のエラーコードと状態の保全", async () => {
  const engine = await freshEngine();
  engine.demoBuild();
  for (let i = 0; i < 10; i++) engine.physicsStepOnce();
  const ex = engine.ex;
  const w = engine.world;
  const scratch = engine._alloc(8192, 16);
  const scratch2 = engine._alloc(4096, 16);
  const name49 = engine._alloc(64, 16);
  new Uint8Array(ex.memory.buffer, name49, 49).fill(0x41);
  const f32Buf = engine._alloc(64, 16);

  const snapshot = () => ({
    state: engine.worldState(),
    frame: engine.buildFrame(800, 600, 0),
    names: Array.from({ length: 34 }, (_, i) => engine.entityName(i)),
    entities: Array.from({ length: 34 }, (_, i) => engine.entityRead(i)),
  });
  const before = snapshot();
  const checkIntact = (label) => {
    const after = snapshot();
    sameBits(after.state, before.state);
    sameBits(after.frame, before.frame);
    assert.equal(after.names.length, before.names.length, label);
    for (let i = 0; i < 34; i++) {
      assert.equal(after.names[i], before.names[i], `${label}: name ${i}`);
      sameBits(after.entities[i], before.entities[i]);
    }
    assert.equal(engine.meshCount(), 4, `${label}: meshCount`);
    assert.equal(engine.materialCount(), 13, `${label}: materialCount`);
  };

  // 無効インデックス
  assert.equal(ex.bs_mesh_info(w, -1, scratch, 8), BS_ERR_RANGE);
  assert.equal(ex.bs_mesh_info(w, 999, scratch, 8), BS_ERR_RANGE);
  assert.equal(engine.meshInfo(999), null);
  assert.equal(ex.bs_mesh_read(w, -1, scratch, 0, scratch2, 0), BS_ERR_RANGE);
  assert.equal(engine.entityRead(-1), null);
  assert.equal(engine.entityRead(999), null);
  assert.equal(ex.bs_entity_remove(w, 999), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_remove(w, -1), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_set_flags(w, 999, 1, 1), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_set_transform(w, 999, f32Buf, 10), BS_ERR_RANGE);
  assert.equal(engine.materialRead(-1), null);
  assert.equal(engine.materialRead(999), null);
  assert.equal(ex.bs_light_read(w, 99, scratch, 16), BS_ERR_RANGE);
  assert.equal(ex.bs_set_view_mode(w, 4), BS_ERR_RANGE);
  checkIntact("invalid index");

  // 短いバッファ
  assert.equal(ex.bs_world_state(w, scratch, 39), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_camera_read(w, scratch, 11), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_mesh_info(w, 0, scratch, 7), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_material_read(w, 0, scratch, 15), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_entity_read(w, 0, scratch, 39), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_scene_save(w, scratch, 16), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_material_export(w, 0, scratch, 8), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_build_frame(w, 800, 600, 0, scratch, 16), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_entity_name(w, 0, scratch, 2), BS_ERR_BUFFER_TOO_SMALL);
  checkIntact("short buffer");

  // NaN
  assert.equal(ex.bs_physics_step(w, NaN), BS_ERR_RANGE);
  assert.equal(ex.bs_pick(w, NaN, 0), BS_ERR_RANGE);
  assert.equal(ex.bs_pick(w, 0, NaN), BS_ERR_RANGE);
  assert.equal(ex.bs_camera_orbit(w, NaN, 0), BS_ERR_RANGE);
  assert.equal(ex.bs_camera_zoom(w, NaN), BS_ERR_RANGE);
  assert.equal(ex.bs_set_gravity(w, NaN, 0, 0), BS_ERR_RANGE);
  assert.equal(ex.bs_set_time_scale(w, NaN), BS_ERR_RANGE);
  assert.equal(ex.bs_set_restitution_scale(w, NaN), BS_ERR_RANGE);
  new Float32Array(ex.memory.buffer, f32Buf, 10).set([NaN, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
  assert.equal(ex.bs_entity_set_transform(w, 0, f32Buf, 10), BS_ERR_RANGE);
  new Float32Array(ex.memory.buffer, f32Buf, 16).set([0, NaN, 1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(ex.bs_material_set(w, 0, f32Buf, 16), BS_ERR_RANGE);
  checkIntact("NaN");

  // 巨大な名前
  assert.equal(ex.bs_entity_set_name(w, 0, name49, 49), BS_ERR_RANGE);
  new Float32Array(ex.memory.buffer, f32Buf, 16).set(specFromBmat({
    kind: "pbr", baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5,
    emissive: [0, 0, 0], emissiveStrength: 0, params: [0, 0, 0, 0],
  }));
  assert.equal(ex.bs_material_add(w, f32Buf, 16, name49, 49), BS_ERR_RANGE);
  assert.equal(ex.bs_scene_generate_material_name(w, name49, 49, scratch2, 128), BS_ERR_RANGE);
  checkIntact("huge name");

  // 切り詰めたファイル・壊れた GLB
  assert.equal(engine.gltfImport(GLB_BYTES.subarray(0, 100)), BS_ERR_FORMAT);
  assert.equal(engine.gltfImport(GLB_BYTES.subarray(0, 12)), BS_ERR_FORMAT);
  assert.equal(engine.gltfImport(new Uint8Array(0)), BS_ERR_FORMAT);
  const badMagic = Uint8Array.from(GLB_BYTES);
  badMagic[0] = 0x58;
  assert.equal(engine.gltfImport(badMagic), BS_ERR_FORMAT);
  const badVersion = Uint8Array.from(GLB_BYTES);
  new DataView(badVersion.buffer).setUint32(4, 3, true);
  assert.equal(engine.gltfImport(badVersion), BS_ERR_VERSION);
  const saved = engine.sceneSave();
  assert.equal(engine.sceneLoad(saved.subarray(0, saved.length - 1)), BS_ERR_FORMAT);
  checkIntact("truncated files");

  // 通常のステップは成功する
  assert.ok(engine.physicsStep(1 / 60) >= 0);
  assert.equal(engine.viewMode(), 0);
});

test("12. ビルド/シーンリビジョンの分離とシャドウキャッシュ無効化", async () => {
  const engine = await freshEngine();
  assert.equal(engine.demoBuild(), BS_OK);
  const sr0 = engine.sceneRevision();
  const mr0 = engine.meshRevision();

  assert.equal(engine.entitySetFlags(0, 1, 1), BS_OK);
  const sr1 = engine.sceneRevision();
  assert.ok(sr1 > sr0, "entity_set_flags bumps scene revision");
  assert.equal(engine.meshRevision(), mr0, "entity_set_flags does not bump mesh revision");

  assert.equal(engine.entitySetMesh(0, 0), BS_OK);
  const sr2 = engine.sceneRevision();
  assert.ok(sr2 > sr1, "entity_set_mesh bumps scene revision");
  assert.equal(engine.meshRevision(), mr0, "entity_set_mesh does not bump mesh revision");

  const spec = new Float32Array([1, 0, 3, 0.5, 1, 0.8, 0.6, 2, 6, 0, 0, 0, 0, 0, 0, 0]);
  const li = engine.lightAdd(spec);
  assert.ok(li >= 0, "light_add succeeds");
  const sr3 = engine.sceneRevision();
  assert.ok(sr3 > sr2, "light_add bumps scene revision");

  assert.equal(engine.lightSet(li, spec), BS_OK);
  const sr4 = engine.sceneRevision();
  assert.ok(sr4 > sr3, "light_set bumps scene revision");

  assert.equal(engine.lightRemove(li), BS_OK);
  const sr5 = engine.sceneRevision();
  assert.ok(sr5 > sr4, "light_remove bumps scene revision");

  const m = engine.meshAddPrimitive(1, 1, 1, "extra");
  assert.ok(m >= 0, "mesh_add_primitive succeeds");
  const mr1 = engine.meshRevision();
  assert.ok(mr1 > mr0, "mesh_add_primitive bumps mesh revision");

  assert.equal(engine.sceneClear(), BS_OK);
  assert.ok(engine.meshRevision() > mr1, "scene_clear bumps mesh revision");
  assert.ok(engine.sceneRevision() > sr5, "scene_clear bumps scene revision");

  const frame = engine.buildFrame(800, 600, 0);
  for (let i = 18; i <= 31; i++) assert.equal(frame[i], 0, `header[${i}] reserved`);
  for (let i = 68; i <= 79; i++) assert.equal(frame[i], 0, `header[${i}] reserved`);
});
