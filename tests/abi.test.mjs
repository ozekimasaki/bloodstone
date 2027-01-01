// SPEC 17.2 Node ABI テスト（ABI 16 / frame v5）。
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
  BS_ERR_CAPACITY,
  BS_ERR_RANGE,
  BS_ERR_BUFFER_TOO_SMALL,
  BS_ERR_UNSUPPORTED,
  BS_ERR_STATE,
} from "../web/wasm.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM_BYTES = fs.readFileSync(path.join(ROOT, "dist", "bloodstone.wasm"));
const GLB_BYTES = fs.readFileSync(path.join(ROOT, "assets", "sample.glb"));
const MATERIALS_DIR = path.join(ROOT, "materials");

const FRAME_MAX_WORDS = 409600;
const SCENE_MAX_BYTES = 8388608;
const LIGHT_OFFSET = 128;
const LIGHT_WORDS = 24;
const MATERIAL_OFFSET = 896;
const MATERIAL_WORDS = 64;
const INSTANCE_OFFSET = 17280;
const INSTANCE_WORDS = 32;
const SHADOW_OFFSET = 50048;
const SHADOW_WORDS = 128;
const LAYER_ALL = 0xffff;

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
  if (kind === "basic") return 3;
  throw new Error(`unknown kind: ${kind}`);
}

function specFromBmat(json) {
  const spec = new Array(64).fill(0);
  spec[0] = materialKindId(json.kind ?? "pbr");
  const baseColor = json.baseColor ?? [1, 1, 1, 1];
  for (let i = 0; i < 4; i++) spec[1 + i] = baseColor[i];
  spec[5] = json.metallic ?? 0;
  spec[6] = json.roughness ?? 0.5;
  const emissive = json.emissive ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) spec[7 + i] = emissive[i];
  spec[10] = json.emissiveStrength ?? 0;
  const params = json.params ?? [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) spec[11 + i] = params[i];
  const maps = json.maps ?? {};
  spec[16] = maps.albedo ?? 0;
  spec[17] = maps.metalRough ?? 0;
  spec[18] = maps.normal ?? 0;
  spec[19] = maps.occlusion ?? 0;
  spec[20] = maps.emissive ?? 0;
  let flags = 0;
  const alphaMode = json.alphaMode ?? "OPAQUE";
  if (alphaMode === "MASK") flags |= 1;
  if (alphaMode === "BLEND") flags |= 2;
  if (json.doubleSided === false) flags |= 4;
  if (json.vertexColors === true) flags |= 8;
  if (spec[16] !== 0) flags |= 16;
  if (spec[17] !== 0) flags |= 32;
  if (spec[18] !== 0) flags |= 64;
  if (spec[19] !== 0) flags |= 128;
  if (spec[20] !== 0) flags |= 256;
  if (spec[0] === 3) flags |= 512;
  spec[15] = flags;
  spec[21] = json.alphaCutoff ?? 0.5;
  spec[22] = json.normalScale ?? 1;
  spec[23] = json.occlusionStrength ?? 1;
  const uv = json.uvTransform ?? [0, 0, 1, 1];
  for (let i = 0; i < 4; i++) spec[24 + i] = uv[i];
  const rot = json.uvRotationMatrix ?? [1, 0, 0, 1];
  for (let i = 0; i < 4; i++) spec[28 + i] = rot[i];
  spec[40] = 1;
  spec[45] = 1.5;
  spec[46] = 1;
  spec[47] = 1;
  spec[48] = 1;
  spec[49] = 1;
  if (Array.isArray(json.physical)) {
    for (let i = 0; i < 25 && i < json.physical.length; i++) spec[32 + i] = json.physical[i];
  }
  return spec;
}

test("1. wasm をインポートなしでインスタンス化できる", async () => {
  const mod = await WebAssembly.compile(WASM_BYTES);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const required of [
    "blood_alloc", "blood_free",
    "bs_abi_version", "bs_abi_info", "bs_world_size", "bs_frame_max_words", "bs_scene_max_bytes",
    "bs_world_init", "bs_demo_build", "bs_world_state", "bs_build_frame",
    "bs_physics_step_once", "bs_mesh_info", "bs_mesh_read",
    "bs_scene_save", "bs_scene_load", "bs_gltf_import",
    "bs_material_export", "bs_material_import", "bs_material_revision",
    "bs_entity_read", "bs_pick", "bs_raycast",
    "bs_entity_add_group", "bs_entity_set_parent", "bs_entity_parent",
    "bs_entity_set_layer", "bs_entity_layer", "bs_entity_world_matrix",
    "bs_camera_add", "bs_camera_remove", "bs_camera_set_active", "bs_camera_active",
    "bs_camera_count", "bs_camera_set_layers", "bs_camera_set_transform",
    "bs_camera_set_ortho", "bs_camera_info",
    "bs_light_add", "bs_light_set", "bs_light_read", "bs_light_remove", "bs_light_count",
    "bs_texture_create", "bs_texture_upload", "bs_texture_remove", "bs_texture_info",
    "bs_texture_count", "bs_texture_revision", "bs_texture_read",
    "bs_env_set_cube", "bs_env_set_equirect", "bs_env_clear", "bs_env_set_active",
    "bs_env_set_background", "bs_env_info", "bs_env_read", "bs_env_revision",
    "bs_brdf_lut", "bs_fog_set",
    "bs_gltf_import_tex", "bs_gltf_image_info", "bs_gltf_image_read",
    "bs_rendertarget_add", "bs_rendertarget_add_fmt", "bs_rendertarget_info",
    "bs_anim_sm_create", "bs_anim_sm_free", "bs_anim_sm_state_add", "bs_anim_sm_transition_add",
    "bs_anim_sm_param_set", "bs_anim_sm_param_get", "bs_anim_sm_play", "bs_anim_sm_stop",
    "bs_anim_sm_state", "bs_anim_sm_time", "bs_anim_sm_info", "bs_anim_sm_state_info",
    "bs_anim_sm_trans_info", "bs_anim_sm_player_info",
    "bs_anim_tree_create", "bs_anim_tree_free", "bs_anim_tree_stop_add", "bs_anim_tree_set",
    "bs_anim_tree_get", "bs_anim_tree_info", "bs_anim_tree_stop_info",
    "bs_anim_clip_set_mask", "bs_anim_clip_mask_n", "bs_anim_clip_mask_read",
    "bs_anim_event_add", "bs_anim_event_count", "bs_anim_event_read", "bs_anim_event_name",
    "bs_anim_event_queue_count", "bs_anim_event_queue_dropped", "bs_anim_event_queue_peek", "bs_anim_event_queue_pop",
    "bs_anim_set_root", "bs_anim_clip_root", "bs_anim_player_root_delta",
  ]) {
    assert.ok(names.includes(required), `missing export ${required}`);
  }
  assert.equal(names.filter((n) => n.startsWith("bs_")).length, 247, "bs_ export count");
  const instance = await WebAssembly.instantiate(mod, {});
  assert.equal(instance.exports.bs_abi_version(), 18);
});

test("2. ABI バージョンとサイズ定数", async () => {
  const { instance } = await WebAssembly.instantiate(WASM_BYTES, {});
  const ex = instance.exports;
  assert.equal(ex.bs_abi_version(), 18);
  assert.equal(ex.bs_world_size(), 33569576, "world_size");
  assert.equal(ex.bs_frame_max_words(), FRAME_MAX_WORDS);
  assert.equal(ex.bs_scene_max_bytes(), SCENE_MAX_BYTES);
  const engine = await freshEngine();
  arrayNearly(engine.abiInfo(), [
    18, 6, 13, 4,
    65536, 262144, 128, 256, 1024, 128, 32, 64,
    8, 4, 8388608, 409600,
    128, 128, 24, 32, 896, 64, 256,
    17280, 32, 1024, 50048, 128, 4, 16, 2048, 64,
  ], 0, "abi info");
});

test("2b. abi_info 64-word 拡張と len-tolerant 互換", async () => {
  const engine = await freshEngine();
  const info32 = engine.abiInfo();
  assert.equal(info32.length, 32, "32-word caller stays compatible");
  const info = engine.abiInfo64();
  assert.equal(info.length, 64);
  arrayNearly(info.subarray(0, 32), info32, 0, "first 32 words unchanged");
  arrayNearly(info.subarray(32, 64), [
    64, 16384, 50560, 5, 131072, 256, 4, 1024,
    67280, 10, 4096, 77520, 5, 8192, 98000, 4,
    4096, 4, 130768, 8, 8, 130800, 8, 130864,
    130880, 28, 64, 16384, 64, 32, 256, 128,
  ], 0, "extended caps/offsets");
  const ex = engine.ex;
  const buf = engine._alloc(64 * 4, 16);
  assert.equal(ex.bs_abi_info(buf, 31), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_abi_info(buf, 32), BS_OK);
  assert.equal(ex.bs_abi_info(buf, 64), BS_OK);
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
    [engine.vPtr, 65536 * 32],
    [engine.iPtr, 262144 * 4],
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

test("4. demo_build とフレームパケット v2 の内容", async () => {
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
  const full = engine.buildFrameView(800, 600, 0);
  assert.equal(full.length, FRAME_MAX_WORDS);
  assert.equal(frame[0], 6, "packet version");
  assert.equal(frame[1], 34, "instance_count");
  assert.equal(frame[2], 2, "light_count");
  assert.equal(frame[3], 1, "shadow_count");
  assert.equal(frame[4], 800);
  assert.equal(frame[5], 600);
  assert.equal(frame[6], 0);
  assert.equal(frame[7], 0);
  arrayNearly(frame.slice(8, 11), [7.4599514, 7.1047659, 9.8130865], 1e-4, "eye");
  arrayNearly(frame.slice(11, 18), [0.055, 0.07, 0.1, 0.02, 0.018, 0.015, 1], 1e-5, "ambient");
  arrayNearly(frame.slice(18, 24), [0.5, 0.55, 0.6, 0.02, 5, 40], 1e-5, "fog");
  assert.equal(frame[24], 0, "header[24] reserved");
  assert.equal(frame[25], 0, "background mode procedural");
  arrayNearly(frame.slice(26, 29), [0.043, 0.051, 0.067], 1e-5, "background color");
  for (let i = 29; i <= 31; i++) assert.equal(frame[i], 0, `reserved header[${i}]`);
  allFinite(frame.subarray(32, 48), "view_proj");
  assert.ok(frame.subarray(32, 48).some((v) => v !== 0), "view_proj nonzero");
  for (let i = 48; i < 80; i++) assert.equal(frame[i], 0, `reserved header[${i}]`);
  assert.equal(frame[80], 34, "opaque_count");
  assert.equal(frame[81], 0, "transparent_count");
  assert.equal(frame[82], 1, "shadow_count dup");
  assert.equal(frame[83], 1, "exposure");
  assert.equal(frame[84], 0, "env slot + 1 (none active)");
  assert.equal(frame[85], 0, "fog mode off");
  assert.equal(frame[86], 0, "background mode dup");
  for (let i = 87; i < 91; i++) assert.ok(Number.isFinite(frame[i]) && frame[i] >= 0 && frame[i] < 65536, `shadow hash header[${i}]`);
  assert.ok(frame[87] + frame[88] + frame[89] + frame[90] > 0, "shadow hash nonzero");
  for (let i = 91; i < 96; i++) assert.equal(frame[i], 0, `reserved header[${i}]`);

  arrayNearly(frame.slice(96, 104), [128, 2, 896, 13, 17280, 34, 50048, 1], 0, "section table");
  for (const i of [12, 15]) {
    assert.equal(frame[96 + i * 2], 0, `section ${i} offset`);
    assert.equal(frame[96 + i * 2 + 1], 0, `section ${i} count`);
  }
  assert.equal(frame[122], 50896, "extras offset");
  assert.equal(frame[123], 0, "extras count (demo has no instancers)");
  assert.equal(frame[124], 393216, "drawcmd offset");
  assert.equal(frame[125], 0, "drawcmd count (reserved)");

  const dir = Array.from(full.subarray(LIGHT_OFFSET, LIGHT_OFFSET + LIGHT_WORDS));
  assert.equal(dir[0], 0, "directional kind");
  assert.equal(dir[1], 1, "directional casts shadow");
  assert.equal(dir[2], LAYER_ALL, "directional layer");
  arrayNearly(dir.slice(3, 6), [0, 0, 0], 0, "directional position");
  nearly(Math.hypot(dir[6], dir[7], dir[8]), 1, 1e-5, "directional dir length");
  arrayNearly(dir.slice(6, 9), [-0.44943854, 0.79900187, 0.39950094], 1e-4, "directional dir");
  arrayNearly(dir.slice(9, 12), [1.0, 0.94, 0.86], 1e-5, "directional color");
  nearly(dir[12], 3.2, 1e-5, "directional intensity");
  assert.equal(dir[13], 0);
  assert.equal(dir[14], 0);
  assert.equal(dir[15], 0);
  assert.equal(dir[16], 0, "directional shadow slot");
  for (let i = 17; i < 24; i++) assert.equal(dir[i], 0, `reserved dir light[${i}]`);

  const point = Array.from(full.subarray(LIGHT_OFFSET + LIGHT_WORDS, LIGHT_OFFSET + 2 * LIGHT_WORDS));
  assert.equal(point[0], 1, "point kind");
  assert.equal(point[1], 0, "point casts shadow");
  assert.equal(point[2], LAYER_ALL);
  arrayNearly(point.slice(3, 6), [0, 2.6, 0], 1e-4, "point position");
  arrayNearly(point.slice(9, 12), [0.35, 0.85, 1.0], 1e-5, "point color");
  nearly(point[12], 4.125, 1e-4, "point intensity at t=0 (pulse)");
  nearly(point[13], 14, 1e-4, "point range");
  assert.equal(point[16], -1, "point shadow slot");
  for (let i = 17; i < 24; i++) assert.equal(point[i], 0, `reserved point light[${i}]`);

  const sh0 = Array.from(full.subarray(SHADOW_OFFSET, SHADOW_OFFSET + SHADOW_WORDS));
  assert.equal(sh0[0], 0, "shadow light index");
  nearly(sh0[1], 1 / 2048, 1e-7, "shadow_texel_x");
  nearly(sh0[2], 1 / 2048, 1e-7, "shadow_texel_y");
  nearly(sh0[3], 0.02, 1e-6, "shadow_normal_bias");
  nearly(sh0[4], 0.0015, 1e-6, "shadow_depth_bias");
  assert.equal(sh0[5], 0, "shadow type single");
  assert.equal(sh0[6], 1, "shadow face count");
  assert.equal(sh0[7], 0, "reserved shadow[7]");
  allFinite(sh0.slice(8, 24), "shadow view_proj");
  assert.ok(sh0.slice(8, 24).some((v) => v !== 0), "shadow view_proj nonzero");

  assert.equal(frame[99], 13, "material table count");
  for (let m = 0; m < 13; m++) {
    const entry = Array.from(frame.subarray(MATERIAL_OFFSET + m * MATERIAL_WORDS, MATERIAL_OFFSET + (m + 1) * MATERIAL_WORDS));
    arrayNearly(entry.slice(15, 28), [
      0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1,
    ], 0, `material ${m} v2 fields`);
    arrayNearly(entry.slice(28, 32), [1, 0, 0, 1], 0, `material ${m} uv rotation identity`);
    arrayNearly(entry.slice(32, 64), [
      0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1.5, 1, 1,
      1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ], 0, `material ${m} physical defaults`);
  }
  arrayNearly(frame.slice(MATERIAL_OFFSET, MATERIAL_OFFSET + 7), [0, 0.7, 0.7, 0.7, 1, 0, 0.6], 1e-5, "default material spec");
  arrayNearly(
    frame.slice(MATERIAL_OFFSET + MATERIAL_WORDS, MATERIAL_OFFSET + MATERIAL_WORDS + 16),
    [1, 0.035, 0.04, 0.05, 1, 0, 0.75, 0.1, 0.42, 0.5, 1, 1.5, 1, 1, 18, 0], 1e-5, "floor material spec",
  );
  arrayNearly(
    frame.slice(MATERIAL_OFFSET + 2 * MATERIAL_WORDS, MATERIAL_OFFSET + 2 * MATERIAL_WORDS + 16),
    [0, 0.08, 0.09, 0.11, 1, 0.1, 0.85, 0, 0, 0, 0, 0, 0, 0, 0, 0], 1e-5, "wall material spec",
  );
  arrayNearly(
    frame.slice(MATERIAL_OFFSET + 12 * MATERIAL_WORDS, MATERIAL_OFFSET + 12 * MATERIAL_WORDS + 16),
    [2, 0.05, 0.12, 0.15, 1, 0, 0.3, 0.25, 0.85, 1.0, 6, 1.4, 1.8, 2.2, 0.35, 0], 1e-5, "plasma material spec",
  );

  const inst = frameInstances(frame, 34);
  for (let i = 0; i < inst.length; i++) {
    allFinite(inst[i], `instance ${i}`);
    const mesh = inst[i][17];
    const material = inst[i][16];
    assert.ok(Number.isInteger(mesh) && mesh >= 0 && mesh < engine.meshCount(), `instance ${i} mesh`);
    assert.ok(Number.isInteger(material) && material >= 0 && material < 13, `instance ${i} material`);
    assert.equal(inst[i][18], 1, `instance ${i} layer`);
    assert.equal(inst[i][21], 0, `instance ${i} word 21`);
    assert.equal(inst[i][23], 0, `instance ${i} word 23`);
    assert.ok(Number.isInteger(inst[i][22]) && inst[i][22] >= 0, `instance ${i} word 22`);
    arrayNearly(inst[i].slice(24, 32), [1, 1, 1, 1, 0, 0, 0, 0], 0, `instance ${i} reserved`);
  }
  arrayNearly(inst[0].slice(0, 16), [
    25, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 25, 0,
    0, 0, 0, 1,
  ], 1e-5, "floor model matrix");
  assert.equal(inst[0][16], 1, "floor material index");
  assert.equal(inst[0][17], 0, "floor mesh index");
  assert.equal(inst[0][19], 0, "floor castShadow");

  arrayNearly(inst[1].slice(0, 16), [
    0.4, 0, 0, 0,
    0, 1.2, 0, 0,
    0, 0, 24.8, 0,
    12.2, 0.6, 0, 1,
  ], 1e-4, "wall 1 model matrix");
  assert.equal(inst[1][16], 2, "wall material index");
  assert.equal(inst[1][17], 1, "wall mesh index");
  assert.equal(inst[1][19], 1, "wall castShadow");

  assert.equal(inst[31][16], 12, "plasma orb material index");
  assert.equal(inst[31][17], 2, "plasma orb mesh index");
  assert.equal(inst[31][19], 0, "plasma orb castShadow");
  arrayNearly([inst[31][12], inst[31][13], inst[31][14]], [0, 2.6, 0], 1e-4, "plasma orb translation");

  for (const idx of [32, 33]) {
    assert.equal(inst[idx][16], 11, `ring ${idx} material`);
    assert.equal(inst[idx][17], 3, `ring ${idx} mesh`);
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
  assert.equal(fa.length, INSTANCE_OFFSET + 34 * INSTANCE_WORDS);
  const count = a.entityCount();
  assert.equal(count, 34);
  for (let i = 0; i < count; i++) {
    sameBits(a.entityRead(i), b.entityRead(i));
    assert.equal(a.entityName(i), b.entityName(i));
    allFinite(a.entityRead(i), `entity ${i}`);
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
    assert.equal(data.vertices.length, expected[m][0] * 64);
    assert.equal(data.indices.length, expected[m][1]);
    for (let i = 0; i < data.indices.length; i++) {
      assert.ok(data.indices[i] < expected[m][0], `mesh ${m} index ${i} out of range`);
    }
    const dv = new DataView(data.vertices.buffer, data.vertices.byteOffset, data.vertices.byteLength);
    for (let v = 0; v < expected[m][0]; v++) {
      const base = v * 64;
      const pos = [0, 1, 2].map((k) => dv.getFloat32(base + k * 4, true));
      const nrm = [0, 1, 2].map((k) => dv.getFloat32(base + 12 + k * 4, true));
      const uv = [dv.getFloat32(base + 24, true), dv.getFloat32(base + 28, true)];
      const tan = [0, 1, 2, 3].map((k) => dv.getFloat32(base + 32 + k * 4, true));
      const col = [0, 1, 2, 3].map((k) => dv.getFloat32(base + 48 + k * 4, true));
      allFinite(pos, `mesh ${m} v${v} pos`);
      allFinite(nrm, `mesh ${m} v${v} normal`);
      allFinite(uv, `mesh ${m} v${v} uv`);
      allFinite(tan, `mesh ${m} v${v} tangent`);
      allFinite(col, `mesh ${m} v${v} color`);
      nearly(Math.hypot(...nrm), 1, 1e-4, `mesh ${m} v${v} normal length`);
      nearly(Math.hypot(tan[0], tan[1], tan[2]), 1, 1e-4, `mesh ${m} v${v} tangent length`);
      assert.ok(Math.abs(tan[3]) === 1, `mesh ${m} v${v} tangent w`);
      arrayNearly(col, [1, 1, 1, 1], 0, `mesh ${m} v${v} default color`);
      assert.ok(uv[0] >= -1e-6 && uv[0] <= 1 + 1e-6);
      assert.ok(uv[1] >= -1e-6 && uv[1] <= 1 + 1e-6);
    }
    for (let k = 0; k < 3; k++) {
      nearly(info.min[k], Math.min(...Array.from({ length: expected[m][0] }, (_, v) => dv.getFloat32(v * 64 + k * 4, true))), 1e-6, `mesh ${m} min[${k}]`);
    }
  }
  const plane = engine.meshRead(0);
  const pdv = new DataView(plane.vertices.buffer, plane.vertices.byteOffset, plane.vertices.byteLength);
  for (let v = 0; v < 4; v++) {
    arrayNearly(
      [0, 1, 2].map((k) => pdv.getFloat32(v * 64 + 12 + k * 4, true)),
      [0, 1, 0], 1e-6, `plane normal ${v}`,
    );
  }
  const sph = engine.meshRead(2);
  const sdv = new DataView(sph.vertices.buffer, sph.vertices.byteOffset, sph.vertices.byteLength);
  for (let v = 0; v < 693; v += 37) {
    const pos = [0, 1, 2].map((k) => sdv.getFloat32(v * 64 + k * 4, true));
    const nrm = [0, 1, 2].map((k) => sdv.getFloat32(v * 64 + 12 + k * 4, true));
    const len = Math.hypot(...pos);
    if (len > 1e-5) arrayNearly(nrm, pos.map((x) => x / len), 1e-4, `sphere normal ${v}`);
  }
});

test("7. シーン v2 保存と読み込みの往復", async () => {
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
  assert.equal(parsed.version, 13);
  assert.equal(parsed.entities.length, 34);
  assert.equal(parsed.meshes.length, 4);
  assert.equal(parsed.materials.length, 13);
  assert.equal(parsed.lights.length, 2);
  assert.equal(parsed.cameras.length, 1);
  assert.equal(parsed.cameras[0].kind, "orbit");
  assert.equal(parsed.cameras[0].active, true);
  assert.equal(parsed.lights[0].kind, "directional");
  assert.equal(parsed.lights[0].castsShadow, true);
  assert.equal(parsed.lights[1].kind, "point");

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
    // 87..90 は revision 依存の影ハッシュ、回転は保存・読み込みで正規化し直すため 1 ulp 程度の差が出る
    if (i >= 87 && i <= 90) continue;
    nearly(frameAfter[i], frameBefore[i], 1e-5, `frame word ${i}`);
  }

  assert.equal(dst.meshCount(), 4);
  assert.equal(dst.materialCount(), 13);
  assert.equal(dst.lightCount(), 2);
  assert.equal(dst.cameraCount(), 1);
  assert.equal(dst.cameraActive(), 0);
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
    for (let k = 33; k <= 35; k++) {
      assert.ok(Object.is(r[k], b.read[k]), `entity ${i} word ${k}`);
    }
  }

  const again = dst.sceneSave();
  assert.ok(again.length > 1024);
  const parsedAgain = JSON.parse(new TextDecoder().decode(again));
  assert.equal(parsedAgain.version, 13);
  assert.equal(parsedAgain.entities.length, 34);
  assert.equal(parsedAgain.cameras.length, 1);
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
  const enc = new TextEncoder();

  const nineCams = {
    format: "bloodstone.scene",
    version: 2,
    cameras: Array.from({ length: 9 }, () => ({ kind: "perspective" })),
  };
  const threeHemi = {
    format: "bloodstone.scene",
    version: 2,
    lights: Array.from({ length: 3 }, () => ({ kind: "hemisphere" })),
  };
  const selfParent = {
    format: "bloodstone.scene",
    version: 2,
    entities: [{ name: "a", parent: 0, group: true }],
  };
  const missingParent = {
    format: "bloodstone.scene",
    version: 2,
    entities: [{ name: "a", parent: 3, group: true }],
  };

  const cases = [
    ["empty", new Uint8Array(0), BS_ERR_FORMAT],
    ["truncated", saved.subarray(0, saved.length >> 1), BS_ERR_FORMAT],
    ["not json", enc.encode("not a scene"), BS_ERR_FORMAT],
    ["wrong version", enc.encode(text.replace('"version":13', '"version":14')), BS_ERR_VERSION],
    ["wrong format", enc.encode(text.replace('"bloodstone.scene"', '"bloodstone.other"')), BS_ERR_FORMAT],
    ["broken tail", enc.encode(text.slice(0, text.length - 7)), BS_ERR_FORMAT],
    ["bad reference", enc.encode(text.replace('"mesh":0', '"mesh":99')), BS_ERR_RANGE],
    ["bad base64", enc.encode(text.replace(/"vertices":"[A-Za-z0-9+/]/, '"vertices":"!!')), BS_ERR_FORMAT],
    ["nine cameras", enc.encode(JSON.stringify(nineCams)), BS_ERR_CAPACITY],
    ["three hemispheres", enc.encode(JSON.stringify(threeHemi)), BS_ERR_CAPACITY],
    ["self parent", enc.encode(JSON.stringify(selfParent)), BS_ERR_STATE],
    ["missing parent", enc.encode(JSON.stringify(missingParent)), BS_ERR_RANGE],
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

test("9. assets/sample.glb の取り込みと階層保持", async () => {
  const engine = await freshEngine();
  const rc = engine.gltfImport(GLB_BYTES);
  assert.equal(rc, 6, "added entity count (Stage + PanelNode groups included)");
  assert.equal(engine.entityCount(), 6);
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
  assert.deepEqual(parsed.entities.map((e) => e.name), [
    "Stage", "CubeNode", "PanelNode", "PanelNode:0", "PanelNode:1", "Mirror",
  ]);
  assert.deepEqual(parsed.entities.map((e) => e.parent), [-1, 0, 0, 2, 2, 0]);
  assert.equal(parsed.entities[0].group, true);
  assert.equal(parsed.entities[2].group, true);

  const stage = engine.entityRead(0);
  assert.equal(stage[0], 1, "active");
  assert.equal(stage[33], 0, "Stage has no mesh");
  assert.equal(stage[4], 0, "Stage castShadow");
  assert.equal(engine.entityParent(0), -1);
  assert.equal(engine.entityLayer(0), 1);
  arrayNearly(stage.slice(8, 11), [0, 0, -2], 1e-5, "Stage position");
  const wmStage = engine.entityWorldMatrix(0);
  arrayNearly([wmStage[12], wmStage[13], wmStage[14]], [0, 0, -2], 1e-5, "Stage world");

  const cube = engine.entityRead(1);
  assert.equal(cube[0], 1);
  assert.equal(cube[1], 0, "CubeNode mesh");
  assert.equal(cube[2], 0, "CubeNode material");
  assert.equal(cube[3], 1, "visible");
  assert.equal(cube[4], 1, "castShadow");
  assert.equal(cube[5], 0, "hasBody");
  assert.equal(cube[33], 1, "hasMesh");
  assert.equal(cube[34], 0, "CubeNode parent");
  assert.equal(cube[35], 1, "CubeNode layer");
  arrayNearly(cube.slice(8, 11), [0, 0.75, 0], 1e-5, "CubeNode local position");
  arrayNearly(cube.slice(11, 15), [0, 0.3826834, 0, 0.9238795], 1e-5, "CubeNode rotation");
  nearly(Math.hypot(cube[11], cube[12], cube[13], cube[14]), 1, 1e-5, "CubeNode rotation normalized");
  arrayNearly(cube.slice(15, 18), [1, 1, 1], 1e-5, "CubeNode scale");
  const wmCube = engine.entityWorldMatrix(1);
  arrayNearly([wmCube[12], wmCube[13], wmCube[14]], [0, 0.75, -2], 1e-5, "CubeNode world translation");
  nearly(wmCube[0], 0.70710677, 1e-5, "CubeNode world rotation cos");
  nearly(wmCube[2], -0.70710677, 1e-5, "CubeNode world rotation -sin");

  const panelGroup = engine.entityRead(2);
  assert.equal(panelGroup[33], 0, "PanelNode group has no mesh");
  arrayNearly(panelGroup.slice(8, 11), [-1.2, 0.8, 0], 1e-5, "PanelNode local position");
  arrayNearly(panelGroup.slice(15, 18), [1.6, 1, 1], 1e-5, "PanelNode scale");
  for (const idx of [3, 4]) {
    const e = engine.entityRead(idx);
    assert.equal(e[0], 1);
    assert.equal(e[1], idx - 2, `PanelNode:${idx - 3} mesh`);
    assert.equal(e[2], idx - 2, `PanelNode:${idx - 3} material`);
    assert.equal(e[33], 1, "hasMesh");
    assert.equal(e[34], 2, "parent PanelNode group");
    arrayNearly(e.slice(8, 11), [0, 0, 0], 1e-5, "child local position");
    arrayNearly(e.slice(15, 18), [1, 1, 1], 1e-5, "child local scale");
    const wm = engine.entityWorldMatrix(idx);
    arrayNearly([wm[12], wm[13], wm[14]], [-1.2, 0.8, -2], 1e-5, `PanelNode:${idx - 3} world translation`);
    nearly(wm[0], 1.6, 1e-5, `PanelNode:${idx - 3} world scale x`);
  }

  const mirror = engine.entityRead(5);
  assert.equal(mirror[0], 1);
  assert.equal(mirror[1], 3, "Mirror mesh");
  assert.equal(mirror[2], 0, "Mirror material Copper");
  assert.equal(mirror[34], 0, "Mirror parent Stage");
  arrayNearly(mirror.slice(8, 11), [1.2, 0.75, 0], 1e-5, "Mirror local position");
  arrayNearly(mirror.slice(15, 18), [-0.6, 0.6, 0.6], 1e-5, "Mirror scale");
  const wmMirror = engine.entityWorldMatrix(5);
  arrayNearly([wmMirror[12], wmMirror[13], wmMirror[14]], [1.2, 0.75, -2], 1e-5, "Mirror world translation");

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
      [0, 1, 2].map((k) => pdv.getFloat32(v * 64 + 12 + k * 4, true)),
      [0, 0, 1], 1e-5, `panel computed normal ${v}`,
    );
  }
  const tri = engine.meshRead(2);
  const tdv = new DataView(tri.vertices.buffer, tri.vertices.byteOffset, tri.vertices.byteLength);
  for (let v = 0; v < 3; v++) {
    arrayNearly(
      [0, 1, 2].map((k) => tdv.getFloat32(v * 64 + 12 + k * 4, true)),
      [0, 0, 1], 1e-5, `tri computed normal ${v}`,
    );
  }

  const full = engine.buildFrameView(800, 600, 0);
  assert.equal(full[1], 4, "frame instance_count after import (groups excluded)");
  assert.equal(full[2], 0, "no lights");
  assert.equal(full[99], 3, "material table count");
  const inst = frameInstances(full, 4);
  assert.deepEqual(inst.map((i) => [i[16], i[17], i[18], i[19]]), [
    [0, 0, 1, 1],
    [1, 1, 1, 1],
    [2, 2, 1, 1],
    [0, 3, 1, 1],
  ]);
  arrayNearly([inst[0][12], inst[0][13], inst[0][14]], [0, 0.75, -2], 1e-5, "CubeNode instance world translation");
  arrayNearly([inst[1][12], inst[1][13], inst[1][14]], [-1.2, 0.8, -2], 1e-5, "PanelNode:0 instance world translation");
  arrayNearly([inst[3][12], inst[3][13], inst[3][14]], [1.2, 0.75, -2], 1e-5, "Mirror instance world translation");

  const before = engine.worldState();
  const short = engine.gltfImport(GLB_BYTES.subarray(0, 64));
  assert.equal(short, BS_ERR_FORMAT, "truncated GLB must fail");
  sameBits(engine.worldState(), before);
  assert.equal(engine.entityCount(), 6);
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
    assert.equal(demoSpec.length, 64);
    for (let k = 0; k < 64; k++) {
      nearly(demoSpec[k], expected[k], 1e-6, `demo ${name} spec[${k}]`);
    }

    const fresh = await freshEngine();
    const idx = fresh.materialImport(bytes);
    assert.equal(idx, 0, `import ${name} into empty world`);
    assert.equal(fresh.materialName(idx), parsed.name);
    const spec = fresh.materialRead(idx);
    for (let k = 0; k < 64; k++) {
      nearly(spec[k], expected[k], 1e-6, `imported ${name} spec[${k}]`);
    }

    const exported = fresh.materialExport(idx);
    assert.ok(exported && exported.length > 0, `export ${name}`);
    const outJson = JSON.parse(new TextDecoder().decode(exported));
    assert.equal(outJson.format, "bloodstone.material");
    assert.equal(outJson.version, 4);
    assert.equal(outJson.name, parsed.name);
    assert.deepEqual(outJson.maps, parsed.maps);
    assert.equal(outJson.alphaMode, parsed.alphaMode);
    nearly(outJson.alphaCutoff, parsed.alphaCutoff, 1e-6, `exported ${name} alphaCutoff`);
    assert.equal(outJson.doubleSided, parsed.doubleSided);
    nearly(outJson.normalScale, parsed.normalScale, 1e-6, `exported ${name} normalScale`);
    nearly(outJson.occlusionStrength, parsed.occlusionStrength, 1e-6, `exported ${name} occlusionStrength`);
    arrayNearly(outJson.uvTransform, parsed.uvTransform, 0, `exported ${name} uvTransform`);
    assert.equal(outJson.vertexColors, parsed.vertexColors);

    const idx2 = roundtrip.materialImport(exported);
    assert.equal(idx2, i, `roundtrip index for ${name}`);
    assert.equal(roundtrip.materialName(idx2), parsed.name);
    const spec2 = roundtrip.materialRead(idx2);
    for (let k = 0; k < 64; k++) {
      assert.ok(Object.is(spec2[k], spec[k]), `roundtrip ${name} spec[${k}]: ${spec2[k]} !== ${spec[k]}`);
    }
    sameBits(roundtrip.materialExport(idx2), exported);
  }
  assert.equal(roundtrip.materialCount(), files.length);

  const before = roundtrip.worldState();
  assert.equal(roundtrip.materialImport(new TextEncoder().encode("{}")), BS_ERR_FORMAT);
  assert.equal(roundtrip.materialImport(new TextEncoder().encode('{"format":"bloodstone.material","version":2,"name":"x","kind":"unknown"}')), BS_ERR_UNSUPPORTED);
  sameBits(roundtrip.worldState(), before);
  assert.equal(roundtrip.materialCount(), files.length);

  const bad = new TextEncoder().encode('{"format":"bloodstone.material","version":5,"name":"x","kind":"pbr"}');
  assert.equal(roundtrip.materialImport(bad), BS_ERR_VERSION);

  const legacy = await freshEngine();
  const legacyRc = legacy.materialImport(new TextEncoder().encode(
    '{"format":"bloodstone.material","version":1,"name":"legacy","kind":"pbr","baseColor":[0.2,0.3,0.4,1],"metallic":0.5,"roughness":0.25}',
  ));
  assert.equal(legacyRc, 0, "v1 .bmat still imports");
  const legacySpec = legacy.materialRead(0);
  arrayNearly(legacySpec.slice(0, 7), [0, 0.2, 0.3, 0.4, 1, 0.5, 0.25], 1e-6, "v1 material spec");
  arrayNearly(legacySpec.slice(15, 28), [0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1], 0, "v1 material zero-extended fields");
  arrayNearly(legacySpec.slice(28, 32), [1, 0, 0, 1], 0, "v1 uv rotation identity");
});

test("11. 無効入力のエラーコードと状態の保全", async () => {
  const engine = await freshEngine();
  engine.demoBuild();
  for (let i = 0; i < 10; i++) engine.physicsStepOnce();
  const ex = engine.ex;
  const w = engine.world;
  const scratch = engine._alloc(8192, 16);
  const scratch2 = engine._alloc(4096, 16);
  const name65 = engine._alloc(80, 16);
  const f32Buf = engine._alloc(256, 16);
  new Uint8Array(ex.memory.buffer, name65, 65).fill(0x41);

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
  assert.equal(ex.bs_entity_set_parent(w, 999, 0), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_parent(w, 999), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_set_layer(w, 999, 1), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_layer(w, 999), BS_ERR_RANGE);
  assert.equal(ex.bs_entity_world_matrix(w, 999, scratch, 16), BS_ERR_RANGE);
  assert.equal(engine.materialRead(-1), null);
  assert.equal(engine.materialRead(999), null);
  assert.equal(ex.bs_light_read(w, 99, scratch, 24), BS_ERR_RANGE);
  assert.equal(ex.bs_light_remove(w, 99), BS_ERR_RANGE);
  assert.equal(ex.bs_set_view_mode(w, 4), BS_ERR_RANGE);
  assert.equal(ex.bs_camera_info(w, 9, scratch, 20), BS_ERR_RANGE);
  assert.equal(ex.bs_camera_set_active(w, 99), BS_ERR_RANGE);
  assert.equal(ex.bs_camera_set_layers(w, 9, 1), BS_ERR_RANGE);
  checkIntact("invalid index");

  // 短いバッファ
  assert.equal(ex.bs_abi_info(scratch, 31), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_world_state(w, scratch, 39), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_camera_read(w, scratch, 11), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_camera_info(w, 0, scratch, 19), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_mesh_info(w, 0, scratch, 7), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_material_read(w, 0, scratch, 31), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_entity_read(w, 0, scratch, 39), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_entity_world_matrix(w, 0, scratch, 15), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_light_add(w, scratch, 15), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_light_read(w, 0, scratch, 23), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_raycast(w, 0, 0, 10, 0, 0, -1, 0, 0, 1, scratch, 1), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_scene_save(w, scratch, 16), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_material_export(w, 0, scratch, 8), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_build_frame(w, 800, 600, 0, scratch, 16), BS_ERR_BUFFER_TOO_SMALL);
  assert.equal(ex.bs_entity_name(w, 0, scratch, 2), BS_ERR_BUFFER_TOO_SMALL);
  checkIntact("short buffer");

  // NaN と状態エラー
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
  new Float32Array(ex.memory.buffer, f32Buf, 32).set([0, NaN, 1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
  assert.equal(ex.bs_material_set(w, 0, f32Buf, 32), BS_ERR_RANGE);
  assert.equal(ex.bs_raycast(w, NaN, 0, 10, 0, 0, -1, 0, 0, 1, scratch, 32), BS_ERR_RANGE);
  assert.equal(ex.bs_raycast(w, 0, 0, 10, 0, 0, 0, 0, 0, 1, scratch, 32), BS_ERR_RANGE);
  assert.equal(ex.bs_camera_set_transform(w, 0, 0, 0, 5, 0, 0, 0, 0.8, 0.1, 10, 16), BS_ERR_STATE);
  checkIntact("NaN");

  // 巨大な名前
  assert.equal(ex.bs_entity_set_name(w, 0, name65, 65), BS_ERR_RANGE);
  new Float32Array(ex.memory.buffer, f32Buf, 64).set(specFromBmat({
    kind: "pbr", baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5,
    emissive: [0, 0, 0], emissiveStrength: 0, params: [0, 0, 0, 0],
  }));
  assert.equal(ex.bs_material_add(w, f32Buf, 32, name65, 65), BS_ERR_RANGE);
  assert.equal(ex.bs_scene_generate_material_name(w, name65, 65, scratch2, 128), BS_ERR_RANGE);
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

test("12. リビジョン分離とシャドウ/マテリアルキャッシュ無効化", async () => {
  const engine = await freshEngine();
  assert.equal(engine.demoBuild(), BS_OK);
  const sr0 = engine.sceneRevision();
  const mr0 = engine.meshRevision();
  const matr0 = engine.materialRevision();

  assert.equal(engine.entitySetFlags(0, 1, 1), BS_OK);
  const sr1 = engine.sceneRevision();
  assert.ok(sr1 > sr0, "entity_set_flags bumps scene revision");
  assert.equal(engine.meshRevision(), mr0, "entity_set_flags does not bump mesh revision");
  assert.equal(engine.materialRevision(), matr0, "entity_set_flags does not bump material revision");

  assert.equal(engine.entitySetMaterial(0, 2), BS_OK);
  const sr2 = engine.sceneRevision();
  assert.ok(sr2 > sr1, "entity_set_material bumps scene revision");
  assert.ok(engine.materialRevision() > matr0, "entity_set_material bumps material revision");
  const matr1 = engine.materialRevision();

  assert.equal(engine.entitySetMesh(0, 0), BS_OK);
  const sr3 = engine.sceneRevision();
  assert.ok(sr3 > sr2, "entity_set_mesh bumps scene revision");
  assert.equal(engine.meshRevision(), mr0, "entity_set_mesh does not bump mesh revision");
  assert.equal(engine.materialRevision(), matr1, "entity_set_mesh does not bump material revision");

  const pointSpec = new Float32Array([1, 0, 3, 0.5, 1, 0.8, 0.6, 2, 6, 0, 0, 0, 0, 0, 0, 0]);
  const li = engine.lightAdd(pointSpec);
  assert.equal(li, 2, "light_add succeeds");
  const sr4 = engine.sceneRevision();
  assert.ok(sr4 > sr3, "light_add bumps scene revision");

  assert.equal(engine.lightSet(li, pointSpec), BS_OK);
  const sr5 = engine.sceneRevision();
  assert.ok(sr5 > sr4, "light_set bumps scene revision");

  assert.equal(engine.lightRemove(li), BS_OK);
  const sr6 = engine.sceneRevision();
  assert.ok(sr6 > sr5, "light_remove bumps scene revision");

  const cr0 = engine.cameraRevision();
  const cam = engine.cameraAdd(2, 2);
  assert.equal(cam, 1);
  const sr7 = engine.sceneRevision();
  assert.equal(sr7, sr6, "camera_add does not bump scene revision (ABI 7)");
  assert.ok(engine.cameraRevision() > cr0, "camera_add bumps camera revision");
  const cr1 = engine.cameraRevision();
  assert.equal(engine.cameraSetTransform(cam, 0, 4, 10, 0, 1, 0, 1, 0.1, 50, 8), BS_OK);
  assert.ok(engine.cameraRevision() > cr1, "camera_set_transform bumps camera revision");
  const cr2 = engine.cameraRevision();
  assert.equal(engine.cameraSetOrtho(cam, 12, 0.2, 60), BS_OK);
  assert.ok(engine.cameraRevision() > cr2, "camera_set_ortho bumps camera revision");
  const cr3 = engine.cameraRevision();
  assert.equal(engine.cameraSetLayers(cam, 4), BS_OK);
  assert.ok(engine.cameraRevision() > cr3, "camera_set_layers bumps camera revision");
  const cr4 = engine.cameraRevision();
  assert.equal(engine.cameraSetActive(cam), BS_OK);
  assert.ok(engine.cameraRevision() > cr4, "camera_set_active bumps camera revision");
  const cr5 = engine.cameraRevision();
  assert.equal(engine.cameraRemove(cam), BS_OK);
  assert.ok(engine.cameraRevision() > cr5, "camera_remove bumps camera revision");
  assert.equal(engine.sceneRevision(), sr7, "camera ops leave scene revision unchanged");
  const mr0b = engine.matrixRevision();
  assert.equal(engine.entitySetTransform(0, new Float32Array([1, 2, 3, 0, 0, 0, 1, 1, 1, 1])), BS_OK);
  assert.ok(engine.matrixRevision() > mr0b, "entity_set_transform bumps matrix revision");

  const extraSpec = new Float32Array([0, 0.2, 0.3, 0.4, 1, 0.5, 0.6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
  const m = engine.materialAdd(extraSpec, "extra");
  assert.equal(m, 13);
  const matr2 = engine.materialRevision();
  assert.ok(matr2 > matr1, "material_add bumps material revision");
  assert.equal(engine.materialSet(m, extraSpec), BS_OK);
  const matr3 = engine.materialRevision();
  assert.ok(matr3 > matr2, "material_set bumps material revision");
  const sameName = new TextEncoder().encode('{"format":"bloodstone.material","version":2,"name":"extra","kind":"pbr","roughness":0.9}');
  const imp = engine.materialImport(sameName);
  assert.equal(imp, m, "material_import updates the same-name material");
  const matr4 = engine.materialRevision();
  assert.ok(matr4 > matr3, "material_import update bumps material revision");
  assert.ok(Math.abs(engine.materialRead(m)[6] - 0.9) < 1e-5, "material_import applies the parsed roughness");

  const mp = engine.meshAddPrimitive(1, 1, 1, "extra");
  assert.ok(mp >= 0, "mesh_add_primitive succeeds");
  const mr1 = engine.meshRevision();
  assert.ok(mr1 > mr0, "mesh_add_primitive bumps mesh revision");
  assert.equal(engine.materialRevision(), matr4, "mesh_add_primitive does not bump material revision");

  assert.equal(engine.sceneClear(), BS_OK);
  assert.ok(engine.meshRevision() > mr1, "scene_clear bumps mesh revision");
  assert.ok(engine.sceneRevision() > sr7, "scene_clear bumps scene revision");
  assert.ok(engine.materialRevision() > matr4, "scene_clear bumps material revision");

  const frame = engine.buildFrame(800, 600, 0);
  assert.equal(frame[24], 0, "header[24] reserved");
  for (let i = 29; i <= 31; i++) assert.equal(frame[i], 0, `header[${i}] reserved`);
  for (let i = 48; i <= 79; i++) assert.equal(frame[i], 0, `header[${i}] reserved`);
  for (let i = 87; i <= 90; i++) assert.ok(Number.isFinite(frame[i]) && frame[i] >= 0 && frame[i] < 65536, `shadow hash header[${i}]`);
  for (let i = 91; i <= 95; i++) assert.equal(frame[i], 0, `header[${i}] reserved`);
  for (const i of [12, 15]) {
    assert.equal(frame[96 + i * 2], 0, `section ${i} offset`);
    assert.equal(frame[96 + i * 2 + 1], 0, `section ${i} count`);
  }
  assert.equal(frame[122], 50896, "extras offset");
  assert.equal(frame[123], 0, "extras count (demo has no instancers)");
  assert.equal(frame[124], 393216, "drawcmd offset");
  assert.equal(frame[125], 0, "drawcmd count (reserved)");
});

test("13. ABI 2 階層・カメラプール・レイキャスト・ライト/影/レイヤ", async () => {
  const engine = await freshEngine();
  assert.equal(engine.sceneClear(), BS_OK);
  assert.equal(engine.setViewport(800, 600), BS_OK);

  const matSpec = new Float32Array([0, 0.5, 0.5, 0.5, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
  assert.equal(engine.materialAdd(matSpec, "a"), 0);
  assert.equal(engine.materialAdd(matSpec, "b"), 1);
  assert.equal(engine.meshAddPrimitive(1, 0, 0, "box"), 0);

  const g = engine.entityAddGroup();
  assert.equal(g, 0);
  assert.equal(engine.entitySetTransform(g, [10, 0, 0, 0, 0, 0, 1, 2, 2, 2]), BS_OK);
  const child = engine.entityAdd(0, 1);
  assert.equal(child, 1);
  assert.equal(engine.entitySetTransform(child, [1, 2, 3, 0, 0, 0, 1, 1, 1, 1]), BS_OK);
  assert.equal(engine.entitySetParent(child, g), BS_OK);
  assert.equal(engine.entityParent(child), g);
  assert.equal(engine.entitySetLayer(child, 4), BS_OK);
  assert.equal(engine.entityLayer(child), 4);
  assert.equal(engine.entitySetParent(g, child), BS_ERR_STATE);
  assert.equal(engine.entitySetParent(g, g), BS_ERR_STATE);
  assert.equal(engine.entitySetParent(g, 99), BS_ERR_RANGE);
  const wm = engine.entityWorldMatrix(child);
  arrayNearly([wm[0], wm[5], wm[10]], [2, 2, 2], 1e-5, "child world scale");
  arrayNearly([wm[12], wm[13], wm[14]], [12, 4, 6], 1e-5, "child world translation");

  const nearEnt = engine.entityAdd(0, 0);
  assert.equal(nearEnt, 2);
  assert.equal(engine.entitySetTransform(nearEnt, [0, 0, 0, 0, 0, 0, 1, 1, 1, 1]), BS_OK);
  const farEnt = engine.entityAdd(0, 0);
  assert.equal(farEnt, 3);
  assert.equal(engine.entitySetTransform(farEnt, [0, 0, -3, 0, 0, 0, 1, 1, 1, 1]), BS_OK);

  // 透視カメラ（slot 1、レイヤ 1）
  assert.equal(engine.cameraCount(), 1);
  assert.equal(engine.cameraActive(), 0);
  const cp = engine.cameraAdd(1, 1);
  assert.equal(cp, 1);
  assert.equal(engine.cameraCount(), 2);
  assert.equal(engine.cameraSetTransform(cp, 0, 0, 10, 0, 0, 0, 0.785398, 0.1, 100, 16), BS_OK);
  assert.equal(engine.cameraSetActive(cp), BS_OK);
  assert.equal(engine.cameraActive(), 1);
  assert.equal(engine.cameraOrbit(1, 0), BS_ERR_STATE);
  const info = engine.cameraInfo(cp);
  assert.equal(info.length, 20);
  assert.equal(info[0], 1);
  assert.equal(info[1], 1);
  assert.equal(info[2], 1);
  assert.equal(info[3], 1);
  arrayNearly([info[4], info[5], info[6]], [0, 0, 10], 1e-5, "camera eye");
  arrayNearly([info[7], info[8], info[9]], [0, 0, 0], 1e-5, "camera target");
  arrayNearly([info[14], info[15], info[16]], [0, 0, -1], 1e-5, "camera forward");
  assert.equal(engine.cameraInfo(9), null);

  assert.equal(engine.pick(0, 0), nearEnt, "center picks nearest layer-1 mesh");
  const r1 = engine.raycast(0, 0, 10, 0, 0, -1, 0, 0, 4);
  assert.equal(r1.rc, 2);
  assert.deepEqual(r1.hits.map((h) => h.entity), [nearEnt, farEnt]);
  nearly(r1.hits[0].t, 9.5, 1e-4, "near hit t");
  nearly(r1.hits[1].t, 12.5, 1e-4, "far hit t");
  const r2 = engine.raycast(0, 0, 10, 0, 0, -1, 11, 0, 4);
  assert.equal(r2.rc, 1);
  assert.equal(r2.hits[0].entity, nearEnt);
  const r3 = engine.raycast(12, 4, 10, 0, 0, -1, 0, 4, 4);
  assert.equal(r3.rc, 1, "layer 4 mask hits child only");
  assert.equal(r3.hits[0].entity, child);
  nearly(r3.hits[0].t, 3, 1e-4, "child world ray t");
  const r4 = engine.raycast(0, 0, 10, 0, 0, -1, 0, 0, 1);
  assert.equal(r4.rc, 1);
  assert.equal(r4.hits[0].entity, nearEnt);

  // カメラレイヤ 1: layer 4 の child はフレームから外れる
  const full = engine.buildFrameView(800, 600, 0);
  assert.equal(full[1], 2, "instances filtered by camera layer");
  assert.equal(full[99], 2, "material table count");
  assert.equal(readInstance(full, 0, 16), 0);
  assert.equal(readInstance(full, 0, 18), 1);
  assert.equal(readInstance(full, 1, 16), 0);
  arrayNearly(
    [full[INSTANCE_OFFSET + 12], full[INSTANCE_OFFSET + 13], full[INSTANCE_OFFSET + 14]],
    [0, 0, 0], 1e-4, "near instance translation",
  );

  // 正射影カメラ（slot 2、全レイヤ）
  const co = engine.cameraAdd(2, 0);
  assert.equal(co, 2);
  assert.equal(engine.cameraSetTransform(co, 0, 0, 10, 0, 0, 0, 0.8, 0.1, 100, 4), BS_OK);
  assert.equal(engine.cameraSetOrtho(co, 10, 0.2, 50), BS_OK);
  assert.equal(engine.cameraSetActive(co), BS_OK);
  assert.equal(engine.cameraSetOrtho(cp, 10, 0.2, 50), BS_ERR_STATE);
  const oinfo = engine.cameraInfo(co);
  assert.equal(oinfo[0], 2);
  nearly(oinfo[13], 10, 1e-5, "ortho height");
  assert.equal(engine.pick(0, 0), nearEnt);
  assert.equal(engine.pick(0.9, 0), -1, "ortho ray misses box");
  assert.equal(engine.cameraSetActive(0), BS_OK);
  assert.equal(engine.cameraActive(), 0);
  assert.equal(engine.cameraSetActive(cp), BS_OK);

  // ライト: spot（影）+ dir（影）+ hemi（カメラ layer 1）
  const spot = new Float32Array([2, 2, 5, 0, 1, 0.97, 0.92, 6, 20, 1, 1, 0, -1, 0, 0.9, 0.5]);
  const dirSpec = new Float32Array([0, -0.45, 0.8, 0.4, 1, 0.94, 0.86, 3.2, 0, 1, 1, 0, 0, 0, 0, 0]);
  const hemi = new Float32Array([3, 0, 0, 0, 0.2, 0.3, 0.4, 1.5, 0, 0, 1, 0.08, 0.05, 0.03, 0, 0]);
  assert.equal(engine.lightAdd(spot), 0);
  assert.equal(engine.lightAdd(dirSpec), 1);
  assert.equal(engine.lightAdd(hemi), 2);
  assert.equal(engine.lightCount(), 3);
  const spotRead = engine.lightRead(0);
  assert.equal(spotRead.length, 24);
  assert.equal(spotRead[0], 2);
  assert.equal(spotRead[9], 1);
  assert.equal(spotRead[10], 1);
  nearly(spotRead[14], 0.9, 1e-5, "spot inner cos");
  nearly(spotRead[15], 0.5, 1e-5, "spot outer cos");
  assert.equal(engine.lightRead(99), null);

  const f = engine.buildFrameView(800, 600, 0);
  assert.equal(f[2], 3, "emitted light count");
  assert.equal(f[3], 2, "shadow count");
  assert.equal(f[82], 2);
  const l0 = LIGHT_OFFSET;
  const l1 = LIGHT_OFFSET + LIGHT_WORDS;
  const l2 = LIGHT_OFFSET + 2 * LIGHT_WORDS;
  assert.equal(f[l0], 2, "light0 spot");
  assert.equal(f[l0 + 1], 1, "spot casts shadow");
  assert.equal(f[l0 + 16], 0, "spot shadow slot 0");
  arrayNearly([f[l0 + 3], f[l0 + 4], f[l0 + 5]], [2, 5, 0], 1e-5, "spot position");
  arrayNearly([f[l0 + 6], f[l0 + 7], f[l0 + 8]], [0, -1, 0], 1e-5, "spot direction");
  nearly(f[l0 + 14], 0.9, 1e-5);
  nearly(f[l0 + 15], 0.5, 1e-5);
  assert.equal(f[l1], 0, "light1 directional");
  assert.equal(f[l1 + 1], 1, "dir casts shadow");
  assert.equal(f[l1 + 16], 1, "dir shadow slot 1");
  assert.equal(f[l2], 3, "light2 hemisphere");
  assert.equal(f[l2 + 1], 0);
  assert.equal(f[l2 + 16], -1);
  arrayNearly([f[l2 + 6], f[l2 + 7], f[l2 + 8]], [0.08, 0.05, 0.03], 1e-5, "hemi ground");
  arrayNearly([f[l2 + 9], f[l2 + 10], f[l2 + 11]], [0.2, 0.3, 0.4], 1e-5, "hemi sky");
  const sh0 = Array.from(f.subarray(SHADOW_OFFSET, SHADOW_OFFSET + SHADOW_WORDS));
  const sh1 = Array.from(f.subarray(SHADOW_OFFSET + SHADOW_WORDS, SHADOW_OFFSET + 2 * SHADOW_WORDS));
  assert.equal(sh0[0], 0, "shadow0 light index (spot)");
  assert.equal(sh1[0], 1, "shadow1 light index (dir)");
  allFinite(sh0.slice(8, 24), "spot shadow VP");
  allFinite(sh1.slice(8, 24), "dir shadow VP");
  assert.ok(sh0.slice(8, 24).some((v) => v !== 0), "spot shadow VP nonzero");
  assert.ok(sh1.slice(8, 24).some((v) => v !== 0), "dir shadow VP nonzero");
  assert.notDeepEqual(sh0.slice(8, 24), sh1.slice(8, 24));

  // ライトのレイヤフィルタ（layer 2 の hemi は layer 1 カメラから外れる）
  assert.equal(engine.lightSet(2, new Float32Array([3, 0, 0, 0, 0.2, 0.3, 0.4, 1.5, 0, 0, 2, 0.08, 0.05, 0.03, 0, 0])), BS_OK);
  const f2 = engine.buildFrameView(800, 600, 0);
  assert.equal(f2[2], 2, "layer-2 hemisphere excluded from layer-1 camera");
  assert.equal(f2[97], 2);
  assert.equal(engine.lightRemove(0), BS_OK);
  assert.equal(engine.lightRead(0), null);
  assert.equal(engine.lightCount(), 3, "removed slot stays allocated");
  assert.equal(engine.lightAdd(spot), 0, "re-add reuses removed slot");
  assert.equal(engine.lightSet(99, spot), BS_ERR_RANGE);
});

function readInstance(frame, index, word) {
  return frame[INSTANCE_OFFSET + index * INSTANCE_WORDS + word];
}
