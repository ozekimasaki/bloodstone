const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

export const BS_OK = 0;
export const BS_ERR_FORMAT = -1;
export const BS_ERR_VERSION = -2;
export const BS_ERR_CAPACITY = -3;
export const BS_ERR_RANGE = -4;
export const BS_ERR_BUFFER_TOO_SMALL = -5;
export const BS_ERR_UNSUPPORTED = -6;
export const BS_ERR_STATE = -7;

export function errorMessage(code) {
  switch (code) {
    case BS_ERR_FORMAT: return 'Invalid file format.';
    case BS_ERR_VERSION: return 'Unsupported version.';
    case BS_ERR_CAPACITY: return 'Capacity limit reached (vertices, indices, meshes, materials, entities, bodies, or lights).';
    case BS_ERR_RANGE: return 'Value or index is out of range.';
    case BS_ERR_BUFFER_TOO_SMALL: return 'Output buffer is too small.';
    case BS_ERR_UNSUPPORTED: return 'Unsupported feature.';
    case BS_ERR_STATE: return 'Cannot perform this action in the current state.';
    default: return `Unknown error (code ${code}).`;
  }
}

export class EngineError extends Error {
  constructor(code) {
    super(errorMessage(code));
    this.name = 'EngineError';
    this.code = code;
  }
}

export async function loadEngine(url = 'dist/bloodstone.wasm') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load WASM (HTTP ${res.status}).`);
  }
  const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
  return new Engine(instance);
}

const NAME_SCRATCH = 128;
const MAT_JSON_SCRATCH = 4096;

export class Engine {
  constructor(instance) {
    const ex = instance.exports;
    this.ex = ex;
    if (typeof ex.__wasm_call_ctors === 'function') {
      ex.__wasm_call_ctors();
    }
    const abi = ex.bs_abi_version();
    if (abi !== 2) {
      throw new Error(`Unsupported ABI version (${abi}).`);
    }
    this.worldSize = ex.bs_world_size();
    this.frameMaxWords = ex.bs_frame_max_words();
    this.sceneMaxBytes = ex.bs_scene_max_bytes();
    this.world = this._alloc(this.worldSize, 16);
    const rc = ex.bs_world_init(this.world);
    if (rc !== BS_OK) {
      throw new EngineError(rc);
    }
    this.framePtr = this._alloc(this.frameMaxWords * 4, 16);
    this.scenePtr = this._alloc(this.sceneMaxBytes, 16);
    this.vPtr = this._alloc(65536 * 32, 16);
    this.iPtr = this._alloc(262144 * 4, 16);
    this.scratch = this._alloc(8192, 16);
    this._frameView = null;
    this._frameViewBuf = null;
    this._stateView = null;
    this._stateViewBuf = null;
    this.off = {
      state: 0,
      cam: 256,
      camInfo: 320,
      ray: 416,
      mat: 672,
      lightSpec: 736,
      light: 832,
      ent: 928,
      info: 1088,
      name: 1120,
      matJson: 1248,
      trs: 5344,
      body: 5408,
      worldMat: 5472,
      rayOut: 5568,
      abiInfo: 5696,
    };
  }

  _alloc(size, align) {
    const p = this.ex.blood_alloc(size, align);
    if (!p) {
      throw new Error('Failed to allocate WASM memory.');
    }
    return p;
  }

  _readF32(ptr, n) {
    return new Float32Array(this.ex.memory.buffer, ptr, n).slice();
  }

  _writeF32(ptr, arr) {
    new Float32Array(this.ex.memory.buffer, ptr, arr.length).set(arr);
  }

  _readU8(ptr, n) {
    return new Uint8Array(this.ex.memory.buffer, ptr, n).slice();
  }

  _putBytes(ptr, bytes) {
    new Uint8Array(this.ex.memory.buffer, ptr, bytes.length).set(bytes);
  }

  _decode(ptr, n) {
    return textDecoder.decode(new Uint8Array(this.ex.memory.buffer, ptr, n));
  }

  _putName(name) {
    const bytes = textEncoder.encode(name);
    if (bytes.length > NAME_SCRATCH) {
      return -1;
    }
    this._putBytes(this.scratch + this.off.name, bytes);
    return bytes.length;
  }

  // ---- ライフサイクル ----

  demoBuild() {
    return this.ex.bs_demo_build(this.world);
  }

  sceneClear() {
    return this.ex.bs_scene_clear(this.world);
  }

  sceneDefault() {
    return this.ex.bs_scene_default(this.world);
  }

  sceneRevision() {
    return this.ex.bs_scene_revision(this.world) >>> 0;
  }

  meshRevision() {
    return this.ex.bs_mesh_revision(this.world) >>> 0;
  }

  materialRevision() {
    return this.ex.bs_material_revision(this.world) >>> 0;
  }

  abiInfo() {
    const rc = this.ex.bs_abi_info(this.scratch + this.off.abiInfo, 32);
    if (rc !== BS_OK) {
      throw new EngineError(rc);
    }
    return this._readF32(this.scratch + this.off.abiInfo, 32);
  }

  worldState() {
    const rc = this.ex.bs_world_state(this.world, this.scratch + this.off.state, 40);
    if (rc !== BS_OK) {
      throw new EngineError(rc);
    }
    return this._readF32(this.scratch + this.off.state, 40);
  }

  worldStateView() {
    const rc = this.ex.bs_world_state(this.world, this.scratch + this.off.state, 40);
    if (rc !== BS_OK) {
      throw new EngineError(rc);
    }
    const buf = this.ex.memory.buffer;
    if (this._stateViewBuf !== buf) {
      this._stateViewBuf = buf;
      this._stateView = new Float32Array(buf, this.scratch + this.off.state, 40);
    }
    return this._stateView;
  }

  setViewport(width, height) {
    return this.ex.bs_set_viewport(this.world, width, height);
  }

  setViewMode(mode) {
    return this.ex.bs_set_view_mode(this.world, mode);
  }

  viewMode() {
    return this.ex.bs_view_mode(this.world) >>> 0;
  }

  // ---- シミュレーション ----

  physicsStep(dt) {
    return this.ex.bs_physics_step(this.world, dt);
  }

  physicsStepOnce() {
    return this.ex.bs_physics_step_once(this.world);
  }

  physicsReset() {
    return this.ex.bs_physics_reset(this.world);
  }

  setPaused(paused) {
    return this.ex.bs_set_paused(this.world, paused ? 1 : 0);
  }

  setGravity(x, y, z) {
    return this.ex.bs_set_gravity(this.world, x, y, z);
  }

  setRestitutionScale(scale) {
    return this.ex.bs_set_restitution_scale(this.world, scale);
  }

  setTimeScale(scale) {
    return this.ex.bs_set_time_scale(this.world, scale);
  }

  setPulse(enabled) {
    return this.ex.bs_set_pulse(this.world, enabled ? 1 : 0);
  }

  setPulseLight(light, baseIntensity, depth, speed) {
    return this.ex.bs_set_pulse_light(this.world, light, baseIntensity, depth, speed);
  }

  // ---- カメラと選択 ----

  cameraOrbit(dx, dy) {
    return this.ex.bs_camera_orbit(this.world, dx, dy);
  }

  cameraPan(dx, dy) {
    return this.ex.bs_camera_pan(this.world, dx, dy);
  }

  cameraZoom(delta) {
    return this.ex.bs_camera_zoom(this.world, delta);
  }

  cameraTick(dt, inputHold) {
    return this.ex.bs_camera_tick(this.world, dt, inputHold ? 1 : 0);
  }

  cameraReset() {
    return this.ex.bs_camera_reset(this.world);
  }

  cameraSetAuto(enabled) {
    return this.ex.bs_camera_set_auto(this.world, enabled ? 1 : 0);
  }

  cameraRead() {
    const rc = this.ex.bs_camera_read(this.world, this.scratch + this.off.cam, 12);
    if (rc !== BS_OK) {
      throw new EngineError(rc);
    }
    return this._readF32(this.scratch + this.off.cam, 12);
  }

  cameraAdd(kind, layers = 0) {
    return this.ex.bs_camera_add(this.world, kind, layers);
  }

  cameraRemove(idx) {
    return this.ex.bs_camera_remove(this.world, idx);
  }

  cameraSetActive(idx) {
    return this.ex.bs_camera_set_active(this.world, idx);
  }

  cameraActive() {
    return this.ex.bs_camera_active(this.world) >>> 0;
  }

  cameraCount() {
    return this.ex.bs_camera_count(this.world) >>> 0;
  }

  cameraSetLayers(idx, layers) {
    return this.ex.bs_camera_set_layers(this.world, idx, layers);
  }

  cameraSetTransform(idx, px, py, pz, tx, ty, tz, fov, near, far, orthoHeight) {
    return this.ex.bs_camera_set_transform(
      this.world, idx, px, py, pz, tx, ty, tz, fov, near, far, orthoHeight,
    );
  }

  cameraSetOrtho(idx, height, near, far) {
    return this.ex.bs_camera_set_ortho(this.world, idx, height, near, far);
  }

  cameraInfo(idx) {
    const rc = this.ex.bs_camera_info(this.world, idx, this.scratch + this.off.camInfo, 20);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.camInfo, 20);
  }

  raycast(ox, oy, oz, dx, dy, dz, maxDist = 0, mask = 0, maxHits = 1) {
    const rc = this.ex.bs_raycast(
      this.world, ox, oy, oz, dx, dy, dz, maxDist, mask, maxHits,
      this.scratch + this.off.rayOut, 32,
    );
    if (rc < 0) {
      return { rc, hits: [] };
    }
    const f = this._readF32(this.scratch + this.off.rayOut, rc * 2);
    const hits = [];
    for (let i = 0; i < rc; i++) {
      hits.push({ entity: f[i * 2] | 0, t: f[i * 2 + 1] });
    }
    return { rc, hits };
  }

  pick(ndcX, ndcY) {
    return this.ex.bs_pick(this.world, ndcX, ndcY);
  }

  // ---- メッシュ ----

  meshCount() {
    return this.ex.bs_mesh_count(this.world) >>> 0;
  }

  meshAddPrimitive(kind, p0, p1, name = '') {
    const n = this._putName(name);
    if (n < 0) {
      return BS_ERR_RANGE;
    }
    return this.ex.bs_mesh_add_primitive(this.world, kind, p0, p1, this.scratch + this.off.name, n);
  }

  meshInfo(idx) {
    const rc = this.ex.bs_mesh_info(this.world, idx, this.scratch + this.off.info, 8);
    if (rc !== BS_OK) {
      return null;
    }
    const f = this._readF32(this.scratch + this.off.info, 8);
    return {
      vertexCount: f[0],
      indexCount: f[1],
      min: [f[2], f[3], f[4]],
      max: [f[5], f[6], f[7]],
    };
  }

  meshRead(idx) {
    const info = this.meshInfo(idx);
    if (!info) {
      return null;
    }
    const vCount = info.vertexCount;
    const iCount = info.indexCount;
    const rc = this.ex.bs_mesh_read(
      this.world, idx,
      this.vPtr, vCount * 32,
      this.iPtr, iCount,
    );
    if (rc !== BS_OK) {
      return null;
    }
    return {
      vertexCount: vCount,
      indexCount: iCount,
      vertices: this._readU8(this.vPtr, vCount * 32),
      indices: new Uint32Array(this.ex.memory.buffer, this.iPtr, iCount).slice(),
    };
  }

  // ---- マテリアル ----

  materialCount() {
    return this.ex.bs_material_count(this.world) >>> 0;
  }

  materialAdd(spec, name) {
    this._writeF32(this.scratch + this.off.mat, spec);
    const n = this._putName(name);
    if (n < 0) {
      return BS_ERR_RANGE;
    }
    return this.ex.bs_material_add(this.world, this.scratch + this.off.mat, 16, this.scratch + this.off.name, n);
  }

  materialSet(idx, spec) {
    this._writeF32(this.scratch + this.off.mat, spec);
    return this.ex.bs_material_set(this.world, idx, this.scratch + this.off.mat, 16);
  }

  materialRead(idx) {
    const rc = this.ex.bs_material_read(this.world, idx, this.scratch + this.off.mat, 16);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.mat, 16);
  }

  materialName(idx) {
    const rc = this.ex.bs_material_name(this.world, idx, this.scratch + this.off.name, NAME_SCRATCH);
    if (rc < 0) {
      return null;
    }
    return this._decode(this.scratch + this.off.name, rc);
  }

  materialFind(name) {
    const n = this._putName(name);
    if (n < 0) {
      return -1;
    }
    return this.ex.bs_material_find(this.world, this.scratch + this.off.name, n);
  }

  materialImport(bytes) {
    if (bytes.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, bytes);
    return this.ex.bs_material_import(this.world, this.scenePtr, bytes.length);
  }

  materialExport(idx) {
    const rc = this.ex.bs_material_export(this.world, idx, this.scratch + this.off.matJson, MAT_JSON_SCRATCH);
    if (rc < 0) {
      return null;
    }
    return this._readU8(this.scratch + this.off.matJson, rc);
  }

  generateMaterialName(base) {
    const n = this._putName(base);
    if (n < 0) {
      return null;
    }
    const rc = this.ex.bs_scene_generate_material_name(
      this.world,
      this.scratch + this.off.name, n,
      this.scratch + this.off.matJson, NAME_SCRATCH,
    );
    if (rc < 0) {
      return null;
    }
    return this._decode(this.scratch + this.off.matJson, rc);
  }

  // ---- エンティティ ----

  entityCount() {
    return this.ex.bs_entity_count(this.world) >>> 0;
  }

  entityAdd(mesh, material) {
    return this.ex.bs_entity_add(this.world, mesh, material);
  }

  entityAddGroup() {
    return this.ex.bs_entity_add_group(this.world);
  }

  entitySetParent(idx, parent) {
    return this.ex.bs_entity_set_parent(this.world, idx, parent);
  }

  entityParent(idx) {
    return this.ex.bs_entity_parent(this.world, idx);
  }

  entitySetLayer(idx, layer) {
    return this.ex.bs_entity_set_layer(this.world, idx, layer);
  }

  entityLayer(idx) {
    return this.ex.bs_entity_layer(this.world, idx);
  }

  entityWorldMatrix(idx) {
    const rc = this.ex.bs_entity_world_matrix(this.world, idx, this.scratch + this.off.worldMat, 16);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.worldMat, 16);
  }

  entityRemove(idx) {
    return this.ex.bs_entity_remove(this.world, idx);
  }

  entitySetTransform(idx, trs) {
    this._writeF32(this.scratch + this.off.trs, trs);
    return this.ex.bs_entity_set_transform(this.world, idx, this.scratch + this.off.trs, 10);
  }

  entitySetMesh(idx, mesh) {
    return this.ex.bs_entity_set_mesh(this.world, idx, mesh);
  }

  entitySetMaterial(idx, material) {
    return this.ex.bs_entity_set_material(this.world, idx, material);
  }

  entitySetFlags(idx, visible, castShadow) {
    return this.ex.bs_entity_set_flags(this.world, idx, visible ? 1 : 0, castShadow ? 1 : 0);
  }

  entitySetName(idx, name) {
    const n = this._putName(name);
    if (n < 0) {
      return BS_ERR_RANGE;
    }
    return this.ex.bs_entity_set_name(this.world, idx, this.scratch + this.off.name, n);
  }

  entityRead(idx) {
    const rc = this.ex.bs_entity_read(this.world, idx, this.scratch + this.off.ent, 40);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.ent, 40);
  }

  entityName(idx) {
    const rc = this.ex.bs_entity_name(this.world, idx, this.scratch + this.off.name, NAME_SCRATCH);
    if (rc < 0) {
      return null;
    }
    return this._decode(this.scratch + this.off.name, rc);
  }

  entitySetBody(idx, spec) {
    this._writeF32(this.scratch + this.off.body, spec);
    return this.ex.bs_entity_set_body(this.world, idx, this.scratch + this.off.body, 16);
  }

  entityClearBody(idx) {
    return this.ex.bs_entity_clear_body(this.world, idx);
  }

  // ---- ライト ----

  lightCount() {
    return this.ex.bs_light_count(this.world) >>> 0;
  }

  _putLightSpec(spec) {
    const n = Math.min(Math.max(spec.length, 16), 24);
    const tmp = new Float32Array(n);
    tmp.set(spec.subarray ? spec.subarray(0, n) : spec.slice(0, n));
    this._writeF32(this.scratch + this.off.lightSpec, tmp);
    return n;
  }

  lightAdd(spec) {
    const n = this._putLightSpec(spec);
    return this.ex.bs_light_add(this.world, this.scratch + this.off.lightSpec, n);
  }

  lightSet(idx, spec) {
    const n = this._putLightSpec(spec);
    return this.ex.bs_light_set(this.world, idx, this.scratch + this.off.lightSpec, n);
  }

  lightRead(idx) {
    const rc = this.ex.bs_light_read(this.world, idx, this.scratch + this.off.light, 24);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.light, 24);
  }

  lightRemove(idx) {
    return this.ex.bs_light_remove(this.world, idx);
  }

  // ---- シーン入出力 ----

  sceneSpawnPrimitive(kind, material) {
    return this.ex.bs_scene_spawn_primitive(this.world, kind, material);
  }

  sceneSave() {
    const rc = this.ex.bs_scene_save(this.world, this.scenePtr, this.sceneMaxBytes);
    if (rc < 0) {
      throw new EngineError(rc);
    }
    return this._readU8(this.scenePtr, rc);
  }

  sceneLoad(bytes) {
    if (bytes.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, bytes);
    return this.ex.bs_scene_load(this.world, this.scenePtr, bytes.length);
  }

  gltfImport(bytes) {
    if (bytes.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, bytes);
    return this.ex.bs_gltf_import(this.world, this.scenePtr, bytes.length);
  }

  // ---- フレーム ----

  buildFrame(width, height, clipZeroToOne) {
    const wc = this.ex.bs_build_frame(
      this.world, width, height, clipZeroToOne ? 1 : 0,
      this.framePtr, this.frameMaxWords,
    );
    if (wc < 0) {
      throw new EngineError(wc);
    }
    return this._readF32(this.framePtr, wc);
  }

  buildFrameView(width, height, clipZeroToOne) {
    const wc = this.ex.bs_build_frame(
      this.world, width, height, clipZeroToOne ? 1 : 0,
      this.framePtr, this.frameMaxWords,
    );
    if (wc < 0) {
      throw new EngineError(wc);
    }
    const buf = this.ex.memory.buffer;
    if (this._frameViewBuf !== buf) {
      this._frameViewBuf = buf;
      this._frameView = new Float32Array(buf, this.framePtr, this.frameMaxWords);
    }
    return this._frameView;
  }
}
