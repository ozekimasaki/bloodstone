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

// Build a minimal binary glTF from decoded FBX meshes (engine Vtx layout).
// One mesh + node per FBX mesh, a single default material. Attributes are
// de-interleaved from the 64-byte Vtx into POSITION/NORMAL/TEXCOORD_0/TANGENT/
// COLOR_0 accessors so the engine's glTF importer creates meshes + entities.
function fbxBuildGlb(meshes) {
  const FLOAT = 5126, UINT = 5125, ARRAY = 34962, ELEMENT = 34963;
  const bin = [];
  let binLen = 0;
  const bufferViews = [];
  const accessors = [];
  const gltfMeshes = [];
  const nodes = [];
  const align4 = () => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) { bin.push(new Uint8Array(pad)); binLen += pad; }
  };
  const addView = (bytes, target) => {
    align4();
    const off = binLen;
    bin.push(bytes);
    binLen += bytes.length;
    const bv = { buffer: 0, byteOffset: off, byteLength: bytes.length };
    if (target) bv.target = target;
    bufferViews.push(bv);
    return bufferViews.length - 1;
  };
  const addAccessor = (bytes, type, count, target, minMax) => {
    const view = addView(bytes, target);
    const acc = { bufferView: view, componentType: FLOAT, count, type };
    if (minMax) { acc.min = minMax.min; acc.max = minMax.max; }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const u8 = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (const m of meshes) {
    const nv = m.nv;
    const v = new Float32Array(m.vertices.buffer, m.vertices.byteOffset, nv * 16);
    const pos = new Float32Array(nv * 3);
    const nrm = new Float32Array(nv * 3);
    const uv = new Float32Array(nv * 2);
    const tan = new Float32Array(nv * 4);
    const col = new Float32Array(nv * 4);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < nv; i++) {
      const b = i * 16;
      pos[i * 3] = v[b]; pos[i * 3 + 1] = v[b + 1]; pos[i * 3 + 2] = v[b + 2];
      nrm[i * 3] = v[b + 3]; nrm[i * 3 + 1] = v[b + 4]; nrm[i * 3 + 2] = v[b + 5];
      uv[i * 2] = v[b + 6]; uv[i * 2 + 1] = v[b + 7];
      tan[i * 4] = v[b + 8]; tan[i * 4 + 1] = v[b + 9]; tan[i * 4 + 2] = v[b + 10]; tan[i * 4 + 3] = v[b + 11];
      col[i * 4] = v[b + 12]; col[i * 4 + 1] = v[b + 13]; col[i * 4 + 2] = v[b + 14]; col[i * 4 + 3] = v[b + 15];
      for (let k = 0; k < 3; k++) {
        const p = pos[i * 3 + k];
        if (p < min[k]) min[k] = p;
        if (p > max[k]) max[k] = p;
      }
    }
    const aPos = addAccessor(u8(pos), 'VEC3', nv, ARRAY, { min, max });
    const aNrm = addAccessor(u8(nrm), 'VEC3', nv, ARRAY);
    const aUV = addAccessor(u8(uv), 'VEC2', nv, ARRAY);
    const aTan = addAccessor(u8(tan), 'VEC4', nv, ARRAY);
    const aCol = addAccessor(u8(col), 'VEC4', nv, ARRAY);
    const idxView = addView(u8(m.indices), ELEMENT);
    accessors.push({ bufferView: idxView, componentType: UINT, count: m.ni, type: 'SCALAR' });
    const aIdx = accessors.length - 1;
    gltfMeshes.push({
      primitives: [{
        attributes: { POSITION: aPos, NORMAL: aNrm, TEXCOORD_0: aUV, TANGENT: aTan, COLOR_0: aCol },
        indices: aIdx,
        material: 0,
        mode: 4,
      }],
    });
    nodes.push({ mesh: gltfMeshes.length - 1 });
  }
  align4();
  const doc = {
    asset: { version: '2.0', generator: 'Bloodstone fbxImport' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    materials: [{
      name: 'fbx_default',
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
    }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };
  const jsonBuf = textEncoder.encode(JSON.stringify(doc));
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonChunk = new Uint8Array(jsonBuf.length + jsonPad);
  jsonChunk.set(jsonBuf);
  jsonChunk.fill(0x20, jsonBuf.length);
  const binPad = (4 - (binLen % 4)) % 4;
  const binChunk = new Uint8Array(binLen + binPad);
  let bo = 0;
  for (const c of bin) { binChunk.set(c, bo); bo += c.length; }
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonChunk.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonChunk, 20);
  const bh = 20 + jsonChunk.length;
  dv.setUint32(bh, binChunk.length, true);
  dv.setUint32(bh + 4, 0x004e4942, true);
  out.set(binChunk, bh + 8);
  return out;
}

export class Engine {
  constructor(instance) {
    const ex = instance.exports;
    this.ex = ex;
    if (typeof ex.__wasm_call_ctors === 'function') {
      ex.__wasm_call_ctors();
    }
    const abi = ex.bs_abi_version();
    if (abi !== 18) {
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
    this.vPtr = this._alloc(65536 * 64, 16);
    this.iPtr = this._alloc(262144 * 4, 16);
    this.scratch = this._alloc(8192, 16);
    this.u32Scratch = this._alloc(1024, 16);
    this.imgPtr = this._alloc(4 * 1024 * 1024, 16);
    this.imageDecoder = null;
    this.dracoDecoder = null;
    this.fbxDecoder = null;
    this._frameView = null;
    this._frameViewBuf = null;
    this._stateView = null;
    this._stateViewBuf = null;
    this.off = {
      state: 0,
      cam: 256,
      camInfo: 320,
      ray: 416,
      mat: 512,
      lightSpec: 768,
      light: 864,
      ent: 960,
      info: 1120,
      name: 1152,
      matJson: 1280,
      trs: 5376,
      body: 5416,
      worldMat: 5480,
      rayOut: 5568,
      abiInfo: 5696,
      texInfo: 5824,
      envInfo: 5856,
      imgInfo: 5888,
      insRead: 5904,
      insMat: 5936,
      lodRead: 6000,
      sprRead: 6032,
      ptRead: 6072,
      pRead: 6104,
      rtInfo: 6144,
      postRead: 6176,
      smRead: 6208,
      maskRead: 6248,
      evName: 6512,
      evRead: 6592,
      rootDelta: 6656,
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

  _putBytesAt(ptr, bytes) {
    const mem = new Uint8Array(this.ex.memory.buffer);
    mem.set(bytes, ptr);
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
  cameraRevision() {
    return this.ex.bs_camera_revision(this.world) >>> 0;
  }
  matrixRevision() {
    return this.ex.bs_matrix_revision(this.world) >>> 0;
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

  abiInfo64() {
    const ptr = this._alloc(64 * 4, 16);
    const rc = this.ex.bs_abi_info(ptr, 64);
    if (rc !== BS_OK) {
      throw new EngineError(rc);
    }
    return this._readF32(ptr, 64);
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
      this.vPtr, vCount * 64,
      this.iPtr, iCount,
    );
    if (rc !== BS_OK) {
      return null;
    }
    return {
      vertexCount: vCount,
      indexCount: iCount,
      vertices: this._readU8(this.vPtr, vCount * 64),
      indices: new Uint32Array(this.ex.memory.buffer, this.iPtr, iCount).slice(),
    };
  }

  // ---- マテリアル ----

  materialCount() {
    return this.ex.bs_material_count(this.world) >>> 0;
  }

  _putMatSpec(spec) {
    const n = Math.min(spec.length, 64);
    const src = spec.subarray ? spec.subarray(0, n) : spec.slice(0, n);
    const tmp = new Float32Array(64);
    tmp.set(src);
    this._writeF32(this.scratch + this.off.mat, tmp);
    return n;
  }

  materialAdd(spec, name) {
    const n = this._putMatSpec(spec);
    const nl = this._putName(name);
    if (nl < 0) {
      return BS_ERR_RANGE;
    }
    return this.ex.bs_material_add(this.world, this.scratch + this.off.mat, n, this.scratch + this.off.name, nl);
  }

  materialSet(idx, spec) {
    const n = this._putMatSpec(spec);
    return this.ex.bs_material_set(this.world, idx, this.scratch + this.off.mat, n);
  }

  materialRead(idx) {
    const rc = this.ex.bs_material_read(this.world, idx, this.scratch + this.off.mat, 64);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.mat, 64);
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

  entitySetVelocity(idx, x, y, z) {
    return this.ex.bs_entity_set_velocity(this.world, idx, x, y, z);
  }

  entityReadVelocity(idx) {
    const rc = this.ex.bs_entity_read_velocity(this.world, idx, this.scratch + this.off.body, 3);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.body, 3);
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

  // EXT_meshopt_compression: ホスト側デコーダで復号してからエンジンへ渡す。
  _prepareMeshopt(bytes, extBytes, extOffs, extLens) {
    let jsonText;
    let binOff = -1;
    let binLen = 0;
    if (bytes.length >= 20 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const jlen = dv.getUint32(12, true);
      jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + jlen));
      let off = 20 + ((jlen + 3) & ~3);
      if (off + 8 <= bytes.length && dv.getUint32(off + 4, true) === 0x004e4942) {
        binOff = off + 8;
        binLen = dv.getUint32(off, true);
      }
    } else {
      jsonText = new TextDecoder().decode(bytes);
    }
    let doc;
    try {
      doc = JSON.parse(jsonText);
    } catch {
      return BS_OK;
    }
    const views = doc.bufferViews || [];
    const accessors = doc.accessors || [];
    const buffers = doc.buffers || [];
    for (let i = 0; i < views.length; i++) {
      const ext = views[i].extensions && views[i].extensions.EXT_meshopt_compression;
      if (!ext) continue;
      if (!this.meshoptDecoder) return BS_ERR_UNSUPPORTED;
      const bi = ext.buffer !== undefined ? ext.buffer : views[i].buffer;
      const coff = ext.byteOffset !== undefined ? ext.byteOffset : views[i].byteOffset;
      const clen = ext.byteLength !== undefined ? ext.byteLength : views[i].byteLength;
      let src = null;
      if (binOff >= 0 && bi === 0) {
        src = bytes.subarray(binOff + coff, binOff + coff + clen);
      } else if (buffers[bi] && typeof buffers[bi].uri === 'string' && buffers[bi].uri.startsWith('data:')) {
        const b64 = buffers[bi].uri.slice(buffers[bi].uri.indexOf(',') + 1);
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        src = bin.subarray(coff, coff + clen);
      } else if (extBytes && bi < extOffs.length) {
        src = extBytes.subarray(extOffs[bi] + coff, extOffs[bi] + coff + clen);
      }
      if (!src) return BS_ERR_UNSUPPORTED;
      const acc = accessors.find((a) => a.bufferView === i);
      if (!acc) return BS_ERR_FORMAT;
      const stride = ext.byteStride || 0;
      const filter = { none: 0, oct: 1, quaternion: 2, exp: 3 }[ext.filter || 'none'];
      if (filter === undefined) return BS_ERR_UNSUPPORTED;
      let decoded;
      if (ext.mode === 'INDICES') {
        const indexSize = acc.componentType === 5123 ? 2 : acc.componentType === 5125 ? 4 : 1;
        decoded = this.meshoptDecoder.decodeIndices(src, acc.count, indexSize, 0);
      } else {
        if (stride <= 0 || stride > 252) return BS_ERR_FORMAT;
        decoded = this.meshoptDecoder.decodeVertices(src, acc.count, stride, filter);
      }
      const ptr = this._alloc(decoded.length, 16);
      if (!ptr) return BS_ERR_CAPACITY;
      new Uint8Array(this.ex.memory.buffer, ptr, decoded.length).set(decoded);
      const rc = this.ex.bs_gltf_decoded_view(this.world, i, ptr, decoded.length);
      if (rc !== BS_OK) return rc;
    }
    return BS_OK;
  }

  // Decode KHR_draco_mesh_compression primitives host-side and rewrite the glTF
  // to uncompressed accessors so the engine imports it without draco support.
  _prepareDraco(bytes) {
    let jsonText, binOff = -1, binLen = 0;
    const isGlb = bytes.length >= 20 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
    if (isGlb) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const jlen = dv.getUint32(12, true);
      jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + jlen));
      const off = 20 + ((jlen + 3) & ~3);
      if (off + 8 <= bytes.length && dv.getUint32(off + 4, true) === 0x004e4942) {
        binOff = off + 8;
        binLen = dv.getUint32(off, true);
      }
    } else {
      jsonText = new TextDecoder().decode(bytes);
    }
    let doc;
    try { doc = JSON.parse(jsonText); } catch { return null; }
    const meshes = doc.meshes || [];
    let hasDraco = false;
    for (const m of meshes) for (const p of (m.primitives || [])) {
      if (p.extensions && p.extensions.KHR_draco_mesh_compression) hasDraco = true;
    }
    if (!hasDraco) return null;
    if (!this.dracoDecoder) return { err: BS_ERR_UNSUPPORTED };
    if (!isGlb || binOff < 0) return { err: BS_ERR_UNSUPPORTED };
    const views = doc.bufferViews || [];
    const accessors = doc.accessors || [];
    const buffers = doc.buffers || [];
    const newViews = [];
    const appends = [];
    let appendLen = 0;
    const u8 = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const addView = (data) => {
      const pad = (4 - (data.length % 4)) % 4;
      const vi = views.length + newViews.length;
      newViews.push({ buffer: 0, byteOffset: binLen + appendLen, byteLength: data.length });
      appends.push({ data, pad });
      appendLen += data.length + pad;
      return vi;
    };
    const bind = (accIdx, arr, ct, count, type) => {
      if (accIdx === undefined || !accessors[accIdx]) return;
      const a = accessors[accIdx];
      a.bufferView = addView(u8(arr));
      a.byteOffset = 0;
      a.byteStride = 0;
      a.componentType = ct;
      a.count = count;
      a.type = type;
      delete a.min; delete a.max;
    };
    for (const m of meshes) for (const p of (m.primitives || [])) {
      const ext = p.extensions && p.extensions.KHR_draco_mesh_compression;
      if (!ext) continue;
      const view = views[ext.bufferView];
      if (!view) return { err: BS_ERR_FORMAT };
      const vo = view.byteOffset || 0;
      const src = bytes.subarray(binOff + vo, binOff + vo + view.byteLength);
      let dec;
      try { dec = this.dracoDecoder.decode(src); } catch { return { err: BS_ERR_UNSUPPORTED }; }
      const attr = p.attributes || {};
      bind(attr.POSITION, dec.pos, 5126, dec.npts, "VEC3");
      bind(attr.NORMAL, dec.nrm, 5126, dec.npts, "VEC3");
      bind(attr.TEXCOORD_0, dec.uv, 5126, dec.npts, "VEC2");
      bind(p.indices, dec.idx, 5125, dec.nidx, "SCALAR");
      delete p.extensions;
    }
    doc.bufferViews = views.concat(newViews);
    if (doc.extensionsUsed) doc.extensionsUsed = doc.extensionsUsed.filter((e) => e !== "KHR_draco_mesh_compression");
    if (doc.extensionsRequired) {
      doc.extensionsRequired = doc.extensionsRequired.filter((e) => e !== "KHR_draco_mesh_compression");
      if (!doc.extensionsRequired.length) delete doc.extensionsRequired;
    }
    const newBinLen = binLen + appendLen;
    if (buffers[0]) buffers[0].byteLength = newBinLen;
    const jsonBuf = new TextEncoder().encode(JSON.stringify(doc));
    const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
    const jsonChunk = new Uint8Array(jsonBuf.length + jsonPad);
    jsonChunk.set(jsonBuf);
    jsonChunk.fill(0x20, jsonBuf.length);
    const binPad = (4 - (newBinLen % 4)) % 4;
    const binChunk = new Uint8Array(newBinLen + binPad);
    binChunk.set(bytes.subarray(binOff, binOff + binLen), 0);
    let bo = binLen;
    for (const ap of appends) { binChunk.set(ap.data, bo); bo += ap.data.length + ap.pad; }
    const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
    const out = new Uint8Array(total);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, 0x46546c67, true);
    odv.setUint32(4, 2, true);
    odv.setUint32(8, total, true);
    odv.setUint32(12, jsonChunk.length, true);
    odv.setUint32(16, 0x4e4f534a, true);
    out.set(jsonChunk, 20);
    const bh = 20 + jsonChunk.length;
    odv.setUint32(bh, binChunk.length, true);
    odv.setUint32(bh + 4, 0x004e4942, true);
    out.set(binChunk, bh + 8);
    return { bytes: out };
  }

  gltfImport(bytes) {
    if (bytes.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    const dr = this._prepareDraco(bytes);
    if (dr && dr.err !== undefined) return dr.err;
    if (dr && dr.bytes) bytes = dr.bytes;
    if (!this.basisDecoder) {
      const probe = this.gltfImageInfo(bytes, 0);
      if (probe && probe.count > 0) {
        for (let i = 0; i < probe.count; i++) {
          const inf = this.gltfImageInfo(bytes, i);
          if (inf && inf.mime === 2) return BS_ERR_UNSUPPORTED;
        }
      }
    }
    if (this.imageDecoder || this.basisDecoder) {
      const first = this.gltfImageInfo(bytes, 0);
      if (first && first.count > 0) {
        const ids = new Array(first.count).fill(0);
        for (let i = 0; i < first.count; i++) {
          const info = this.gltfImageInfo(bytes, i);
          if (!info || info.byteLength <= 0) {
            continue;
          }
          const enc = this.gltfImageRead(bytes, i);
          if (!enc) {
            return BS_ERR_FORMAT;
          }
          let decoded;
          try {
            if (info.mime === 2) {
              if (!this.basisDecoder) return BS_ERR_UNSUPPORTED;
              decoded = this.basisDecoder.transcode(enc);
            } else {
              if (!this.imageDecoder) return BS_ERR_UNSUPPORTED;
              decoded = this.imageDecoder.decode(enc);
            }
          } catch {
            return BS_ERR_UNSUPPORTED;
          }
          const tid = this.textureCreate(decoded.width, decoded.height, info.srgb);
          if (tid < 0) {
            return tid;
          }
          const up = this.textureUpload(tid, 0, decoded.data);
          if (up !== BS_OK) {
            this.textureRemove(tid);
            return up;
          }
          ids[i] = tid;
        }
        return this.gltfImportTex(bytes, ids);
      }
    }
    const pm = this._prepareMeshopt(bytes, null, [], []);
    if (pm !== BS_OK) return pm;
    this._putBytes(this.scenePtr, bytes);
    return this.ex.bs_gltf_import(this.world, this.scenePtr, bytes.length);
  }

  // ---- テクスチャ ----

  textureRevision() {
    return this.ex.bs_texture_revision(this.world) >>> 0;
  }

  textureCount() {
    return this.ex.bs_texture_count(this.world) >>> 0;
  }

  textureCreate(width, height, srgb = false) {
    return this.ex.bs_texture_create(this.world, width, height, srgb ? 1 : 0);
  }

  textureUpload(idx, level, pixels) {
    if (pixels.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, pixels);
    return this.ex.bs_texture_upload(this.world, idx, level, this.scenePtr, pixels.length);
  }

  textureRemove(idx) {
    return this.ex.bs_texture_remove(this.world, idx);
  }

  textureSetSampler(idx, wrapS, wrapT, mag, min) {
    return this.ex.bs_texture_set_sampler(this.world, idx, wrapS, wrapT, mag, min);
  }
  textureSamplerInfo(idx) {
    const rc = this.ex.bs_texture_sampler_info(this.world, idx, this.scratch + this.off.info, 4);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readF32(this.scratch + this.off.info, 4);
  }
  textureInfo(idx) {
    const rc = this.ex.bs_texture_info(this.world, idx, this.scratch + this.off.texInfo, 8);
    if (rc !== BS_OK) {
      return null;
    }
    const f = this._readF32(this.scratch + this.off.texInfo, 8);
    return {
      used: f[0] !== 0,
      width: f[1],
      height: f[2],
      mips: f[3],
      srgb: f[4] !== 0,
      offset: f[5],
      baseBytes: f[6],
      totalBytes: f[7],
    };
  }

  textureRead(idx, level) {
    const info = this.textureInfo(idx);
    if (!info || level < 0 || level >= info.mips) {
      return null;
    }
    let w = info.width;
    let h = info.height;
    for (let l = 0; l < level; l++) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
    const need = w * h * 4;
    const rc = this.ex.bs_texture_read(this.world, idx, level, this.scenePtr, need);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readU8(this.scenePtr, need);
  }

  // ---- 環境・フォグ ----

  envRevision() {
    return this.ex.bs_env_revision(this.world) >>> 0;
  }

  envSetCube(slot, faces, srgb = false) {
    if (faces.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, faces);
    return this.ex.bs_env_set_cube(this.world, slot, this.scenePtr, faces.length, srgb ? 1 : 0);
  }

  envSetEquirect(slot, width, height, pixels, srgb = false) {
    if (pixels.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, pixels);
    return this.ex.bs_env_set_equirect(this.world, slot, width, height, this.scenePtr, pixels.length, srgb ? 1 : 0);
  }

  envClear(slot) {
    return this.ex.bs_env_clear(this.world, slot);
  }

  envSetActive(idx) {
    return this.ex.bs_env_set_active(this.world, idx);
  }

  envSetBackground(mode, r, g, b) {
    return this.ex.bs_env_set_background(this.world, mode, r, g, b);
  }

  envInfo(slot) {
    const rc = this.ex.bs_env_info(this.world, slot, this.scratch + this.off.envInfo, 8);
    if (rc !== BS_OK) {
      return null;
    }
    const f = this._readF32(this.scratch + this.off.envInfo, 8);
    return {
      used: f[0] !== 0,
      size: f[1],
      levels: f[2],
      active: f[3],
      bgMode: f[4],
      bgColor: [f[5], f[6], f[7]],
    };
  }

  envRead(slot, face, level) {
    const dim = Math.max(1, 64 >> level);
    const need = dim * dim * 4;
    const rc = this.ex.bs_env_read(this.world, slot, face, level, this.scenePtr, need);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readU8(this.scenePtr, need);
  }

  brdfLut() {
    const rc = this.ex.bs_brdf_lut(this.world, this.scenePtr, 16384);
    if (rc !== BS_OK) {
      return null;
    }
    return this._readU8(this.scenePtr, 16384);
  }

  fogSet(mode, r, g, b, density, near, far) {
    return this.ex.bs_fog_set(this.world, mode, r, g, b, density, near, far);
  }

  lightprobeSet(sh) {
    const ptr = this.scratch + this.off.abiInfo;
    const n = Math.min(sh.length, 27);
    const tmp = new Float32Array(27);
    tmp.set(sh.subarray ? sh.subarray(0, n) : sh.slice(0, n));
    this._writeF32(ptr, tmp);
    return this.ex.bs_lightprobe_set(this.world, ptr, n);
  }

  lightprobeRead() {
    const ptr = this.scratch + this.off.abiInfo;
    const rc = this.ex.bs_lightprobe_read(this.world, ptr, 27);
    if (rc !== BS_OK) return null;
    return this._readF32(ptr, 27);
  }

  lightprobeClear() {
    return this.ex.bs_lightprobe_clear(this.world);
  }

  lightprobeActive() {
    return this.ex.bs_lightprobe_active(this.world) >>> 0;
  }

  // ---- glTF 画像 ----

  setImageDecoder(decoder) {
    this.imageDecoder = decoder;
  }
  setMeshoptDecoder(decoder) {
    this.meshoptDecoder = decoder;
  }
  setBasisDecoder(decoder) {
    this.basisDecoder = decoder;
  }
  setDracoDecoder(decoder) {
    this.dracoDecoder = decoder;
  }
  setFbxDecoder(decoder) {
    this.fbxDecoder = decoder;
  }
  setUsdDecoder(decoder) {
    this.usdDecoder = decoder;
  }

  // USD import (Track L3). Decodes host-side via the injected pure-JS USD
  // reader (web/usd_decode.js: .usdc crate + .usda ASCII), then feeds the
  // engine through the existing glTF import ABI -- exactly the FBX bridge.
  // Returns the added entity count (>0) or an error.
  usdImport(bytes) {
    if (!this.usdDecoder) return BS_ERR_UNSUPPORTED;
    let glb;
    try {
      glb = this.usdDecoder.buildGlb(this.usdDecoder.decodeScene(bytes));
    } catch {
      return BS_ERR_FORMAT;
    }
    return this.gltfImport(glb);
  }

  // FBX import (Track L1/L2). Decodes host-side via the injected ufbx wasm
  // decoder, then feeds the engine through the existing glTF import ABI.
  // L2 decoders expose decodeScene/buildGlb and produce materials, node TRS,
  // skins and animations; older mesh-only decoders fall back to fbxBuildGlb.
  // NOTE: the engine does not export bs_mesh_add_raw (only the internal
  // World.mesh_add_raw), and engine/ is alloc-free/off-limits, so we bridge
  // decoded data through bs_gltf_import -- the Draco host-decode pattern.
  // Returns the added entity count (>0) or an error.
  fbxImport(bytes) {
    if (!this.fbxDecoder) return BS_ERR_UNSUPPORTED;
    let glb;
    try {
      if (this.fbxDecoder.decodeScene && this.fbxDecoder.buildGlb) {
        glb = this.fbxDecoder.buildGlb(this.fbxDecoder.decodeScene(bytes));
      } else {
        const meshes = this.fbxDecoder.decode(bytes);
        if (!meshes.length) return BS_ERR_FORMAT;
        glb = fbxBuildGlb(meshes);
      }
    } catch {
      return BS_ERR_FORMAT;
    }
    return this.gltfImport(glb);
  }

  gltfImageInfo(bytes, idx) {
    if (bytes.length > this.sceneMaxBytes) {
      return null;
    }
    this._putBytes(this.scenePtr, bytes);
    const rc = this.ex.bs_gltf_image_info(
      this.world, this.scenePtr, bytes.length, idx,
      this.scratch + this.off.imgInfo, 4,
    );
    if (rc !== BS_OK) {
      return null;
    }
    const f = this._readF32(this.scratch + this.off.imgInfo, 4);
    return { count: f[0], byteLength: f[1], mime: f[2], srgb: f[3] !== 0 };
  }

  gltfImageRead(bytes, idx) {
    const info = this.gltfImageInfo(bytes, idx);
    if (!info) {
      return null;
    }
    const need = info.byteLength;
    if (need > 4 * 1024 * 1024) {
      return null;
    }
    const rc = this.ex.bs_gltf_image_read(
      this.world, this.scenePtr, bytes.length, idx, this.imgPtr, need,
    );
    if (rc !== BS_OK) {
      return null;
    }
    return this._readU8(this.imgPtr, need);
  }

  gltfImportExt(bytes, extBytes, extOffs, extLens, texIds = []) {
    if (bytes.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    const pm = this._prepareMeshopt(bytes, extBytes, extOffs, extLens);
    if (pm !== BS_OK) return pm;
    this._putBytes(this.scenePtr, bytes);
    const extPtr = this._alloc(Math.max(extBytes.length, 16), 16);
    this._putBytesAt(extPtr, extBytes);
    const offPtr = this._alloc(Math.max(extOffs.length * 4, 16), 16);
    new Uint32Array(this.ex.memory.buffer, offPtr, extOffs.length).set(extOffs);
    const lenPtr = this._alloc(Math.max(extLens.length * 4, 16), 16);
    new Uint32Array(this.ex.memory.buffer, lenPtr, extLens.length).set(extLens);
    const idsPtr = this._alloc(Math.max(texIds.length * 4, 16), 16);
    new Uint32Array(this.ex.memory.buffer, idsPtr, texIds.length).set(texIds);
    return this.ex.bs_gltf_import_ext(
      this.world, this.scenePtr, bytes.length, extPtr, extBytes.length,
      offPtr, extOffs.length, lenPtr, extLens.length, extOffs.length,
      idsPtr, texIds.length,
    );
  }
  gltfImportTex(bytes, texIds) {
    if (bytes.length > this.sceneMaxBytes) {
      return BS_ERR_CAPACITY;
    }
    this._putBytes(this.scenePtr, bytes);
    new Uint32Array(this.ex.memory.buffer, this.u32Scratch, texIds.length).set(texIds);
    return this.ex.bs_gltf_import_tex(
      this.world, this.scenePtr, bytes.length, this.u32Scratch, texIds.length,
    );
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

  // ---- M3: インスタンサ / LOD ----

  instancerAdd(mesh, material, capacity) {
    return this.ex.bs_instancer_add(this.world, mesh, material, capacity);
  }

  instancerRemove(idx) {
    return this.ex.bs_instancer_remove(this.world, idx);
  }

  instancerSetCount(idx, count) {
    return this.ex.bs_instancer_set_count(this.world, idx, count);
  }

  instancerSetMatrix(idx, i, m) {
    this._writeF32(this.scratch + this.off.insMat, m);
    return this.ex.bs_instancer_set_matrix(this.world, idx, i, this.scratch + this.off.insMat, 16);
  }

  instancerSetMaterial(idx, material) {
    return this.ex.bs_instancer_set_material(this.world, idx, material);
  }

  instancerSetFlags(idx, layer, cast) {
    return this.ex.bs_instancer_set_flags(this.world, idx, layer, cast ? 1 : 0);
  }

  instancerRead(idx) {
    const rc = this.ex.bs_instancer_read(this.world, idx, this.scratch + this.off.insRead, 8);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.insRead, 8);
    return { used: f[0] !== 0, mesh: f[1], material: f[2], count: f[3], capacity: f[4], matrixOff: f[5], layer: f[6], cast: f[7] !== 0 };
  }

  instancerMatrix(idx, i) {
    const rc = this.ex.bs_instancer_matrix(this.world, idx, i, this.scratch + this.off.insMat, 16);
    if (rc !== BS_OK) return null;
    return this._readF32(this.scratch + this.off.insMat, 16);
  }

  instancerCount() {
    return this.ex.bs_instancer_count(this.world) >>> 0;
  }

  instancerRevision() {
    return this.ex.bs_instancer_revision(this.world) >>> 0;
  }

  cullSetMode(mode) {
    return this.ex.bs_cull_set_mode(this.world, mode);
  }

  cullStats() {
    const ptr = this._alloc(3 * 4, 16);
    const rc = this.ex.bs_cull_stats(this.world, ptr, 3);
    if (rc !== BS_OK) throw new EngineError(rc);
    return this._readF32(ptr, 3);
  }

  lodAdd() {
    return this.ex.bs_lod_add(this.world);
  }

  lodSetLevel(set, level, mesh, dist) {
    return this.ex.bs_lod_set_level(this.world, set, level, mesh, dist);
  }

  lodRemove(set) {
    return this.ex.bs_lod_remove(this.world, set);
  }

  lodRead(set) {
    const rc = this.ex.bs_lod_read(this.world, set, this.scratch + this.off.lodRead, 8);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.lodRead, 8);
    return { meshes: [f[0], f[1], f[2], f[3]], dists: [f[4], f[5], f[6], f[7]] };
  }

  lodCount() {
    return this.ex.bs_lod_count(this.world) >>> 0;
  }

  entitySetLod(idx, set) {
    return this.ex.bs_entity_set_lod(this.world, idx, set);
  }

  entityLod(idx) {
    return this.ex.bs_entity_lod(this.world, idx);
  }

  // ---- M3: スプライト / ポイント / ライン ----

  spriteAdd(pos, size, rot, color, tex = 0) {
    this._writeF32(this.scratch + this.off.sprRead, pos);
    this._writeF32(this.scratch + this.off.sprRead + 12, color);
    return this.ex.bs_sprite_add(this.world, this.scratch + this.off.sprRead, 3, size, rot, this.scratch + this.off.sprRead + 12, 4, tex);
  }

  spriteSet(idx, pos, size, rot, color, tex = 0) {
    this._writeF32(this.scratch + this.off.sprRead, pos);
    this._writeF32(this.scratch + this.off.sprRead + 12, color);
    return this.ex.bs_sprite_set(this.world, idx, this.scratch + this.off.sprRead, 3, size, rot, this.scratch + this.off.sprRead + 12, 4, tex);
  }

  spriteRemove(idx) {
    return this.ex.bs_sprite_remove(this.world, idx);
  }

  spriteRead(idx) {
    const rc = this.ex.bs_sprite_read(this.world, idx, this.scratch + this.off.sprRead, 10);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.sprRead, 10);
    return { pos: [f[0], f[1], f[2]], size: f[3], rot: f[4], color: [f[5], f[6], f[7], f[8]], tex: f[9] };
  }

  spriteCount() {
    return this.ex.bs_sprite_count(this.world) >>> 0;
  }

  pointAdd(pos, size, color) {
    this._writeF32(this.scratch + this.off.ptRead, pos);
    this._writeF32(this.scratch + this.off.ptRead + 12, color);
    return this.ex.bs_point_add(this.world, this.scratch + this.off.ptRead, 3, size, this.scratch + this.off.ptRead + 12, 4);
  }

  pointSet(idx, pos, size, color) {
    this._writeF32(this.scratch + this.off.ptRead, pos);
    this._writeF32(this.scratch + this.off.ptRead + 12, color);
    return this.ex.bs_point_set(this.world, idx, this.scratch + this.off.ptRead, 3, size, this.scratch + this.off.ptRead + 12, 4);
  }

  pointRemove(idx) {
    return this.ex.bs_point_remove(this.world, idx);
  }

  pointCount() {
    return this.ex.bs_point_count(this.world) >>> 0;
  }

  lineSet(positions, colors, count) {
    const need = count * 3;
    if (need > 24576) return BS_ERR_CAPACITY;
    this._putBytes(this.scenePtr, new Uint8Array(new Float32Array(positions).buffer, 0, need * 4));
    const colBytes = new Uint8Array(new Uint32Array(colors).buffer, 0, count * 4);
    const colPtr = this.scenePtr + need * 4;
    this._putBytesAt(colPtr, colBytes);
    return this.ex.bs_line_set(this.world, this.scenePtr, need, colPtr, count, count);
  }

  lineClear() {
    return this.ex.bs_line_clear(this.world);
  }

  lineCount() {
    return this.ex.bs_line_count(this.world) >>> 0;
  }

  // ---- M3: パーティクル ----

  particleClear() {
    return this.ex.bs_particle_clear(this.world);
  }

  particleSeed(seed) {
    return this.ex.bs_particle_seed(this.world, seed);
  }

  particleEmit(count, pos, spread, speed, life, size, color) {
    this._writeF32(this.scratch + this.off.pRead, pos);
    this._writeF32(this.scratch + this.off.pRead + 12, color);
    return this.ex.bs_particle_emit(this.world, count, this.scratch + this.off.pRead, 3, spread, speed, life, size, this.scratch + this.off.pRead + 12, 4);
  }

  particleSetSim(gravity, drag) {
    this._writeF32(this.scratch + this.off.pRead, gravity);
    return this.ex.bs_particle_set_sim(this.world, this.scratch + this.off.pRead, 3, drag);
  }

  particleSetEmitter(rate, pos, spread, speed, life, size, color, tex = 0) {
    this._writeF32(this.scratch + this.off.pRead, pos);
    this._writeF32(this.scratch + this.off.pRead + 12, color);
    return this.ex.bs_particle_set_emitter(this.world, rate, this.scratch + this.off.pRead, 3, spread, speed, life, size, this.scratch + this.off.pRead + 12, 4, tex);
  }

  particleRead(idx) {
    const rc = this.ex.bs_particle_read(this.world, idx, this.scratch + this.off.pRead, 10);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.pRead, 10);
    return { pos: [f[0], f[1], f[2]], size: f[3], color: [f[4], f[5], f[6], f[7]], lifeFrac: f[9] };
  }

  particleCount() {
    return this.ex.bs_particle_count(this.world) >>> 0;
  }

  // ---- M3: レンダーターゲット / ポスト ----

  rendertargetAdd(width, height, samples = 1) {
    return this.ex.bs_rendertarget_add(this.world, width, height, samples);
  }

  rendertargetAddFmt(width, height, samples, format, depth) {
    return this.ex.bs_rendertarget_add_fmt(this.world, width, height, samples, format, depth);
  }

  rendertargetRemove(idx) {
    return this.ex.bs_rendertarget_remove(this.world, idx);
  }

  rendertargetInfo(idx) {
    const rc = this.ex.bs_rendertarget_info(this.world, idx, this.scratch + this.off.rtInfo, 8);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.rtInfo, 8);
    return { used: f[0] !== 0, width: f[1], height: f[2], samples: f[3], format: f[4], depth: f[5] };
  }

  rendertargetCount() {
    return this.ex.bs_rendertarget_count(this.world) >>> 0;
  }

  cameraSetTarget(cam, rt) {
    return this.ex.bs_camera_set_target(this.world, cam, rt);
  }

  cameraTarget(cam) {
    return this.ex.bs_camera_target(this.world, cam);
  }

  postClear() {
    return this.ex.bs_post_clear(this.world);
  }

  postAdd(kind, mode, params) {
    this._writeF32(this.scratch + this.off.postRead, params);
    return this.ex.bs_post_add(this.world, kind, mode, this.scratch + this.off.postRead, 6);
  }

  postRead(idx) {
    const rc = this.ex.bs_post_read(this.world, idx, this.scratch + this.off.postRead, 8);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.postRead, 8);
    return { kind: f[0], mode: f[1], params: [f[2], f[3], f[4], f[5], f[6], f[7]] };
  }

  postCount() {
    return this.ex.bs_post_count(this.world) >>> 0;
  }

  postRevision() {
    return this.ex.bs_post_revision(this.world) >>> 0;
  }

  // ---- M4: アニメーション / スキン / モーフ ----

  animClipAdd(kind, interp, target, keys, count) {
    const arr = new Float32Array(keys);
    this._putBytes(this.scenePtr, new Uint8Array(arr.buffer, 0, arr.length * 4));
    return this.ex.bs_anim_clip_add(this.world, kind, interp, target, this.scenePtr, arr.length, count);
  }

  animClipRemove(idx) { return this.ex.bs_anim_clip_remove(this.world, idx); }

  animClipInfo(idx) {
    const rc = this.ex.bs_anim_clip_info(this.world, idx, this.scratch + this.off.insRead, 6);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.insRead, 6);
    return { used: f[0] !== 0, kind: f[1], interp: f[2], target: f[3], keyCount: f[4], keyOff: f[5] };
  }

  animClipKeys(idx) {
    const info = this.animClipInfo(idx);
    if (!info) return null;
    const need = info.keyCount * 5;
    const rc = this.ex.bs_anim_clip_keys(this.world, idx, this.scenePtr, need);
    if (rc !== BS_OK) return null;
    return this._readF32(this.scenePtr, need);
  }

  animClipCount() { return this.ex.bs_anim_clip_count(this.world) >>> 0; }
  animPlay(clip, loop = 1) { return this.ex.bs_anim_play(this.world, clip, loop ? 1 : 0); }
  animStop(player) { return this.ex.bs_anim_stop(this.world, player); }
  animPause(player, paused) { return this.ex.bs_anim_pause(this.world, player, paused ? 1 : 0); }
  animSetTime(player, t) { return this.ex.bs_anim_set_time(this.world, player, t); }
  animSetSpeed(player, s) { return this.ex.bs_anim_set_speed(this.world, player, s); }
  animSetLoop(player, loop) { return this.ex.bs_anim_set_loop(this.world, player, loop ? 1 : 0); }
  animCrossfade(player, clipB, weight) { return this.ex.bs_anim_crossfade(this.world, player, clipB, weight); }
  animClipSetAdditive(clip, flag) { return this.ex.bs_anim_clip_set_additive(this.world, clip, flag); }
  animBlendSet(player, clips, weights) {
    const n = Math.min(clips.length, weights.length);
    const ci = new Int32Array(clips);
    const wf = new Float32Array(weights);
    this._putBytes(this.scenePtr, new Uint8Array(ci.buffer, 0, n * 4));
    this._putBytes(this.scratch + this.off.insRead, new Uint8Array(wf.buffer, 0, n * 4));
    return this.ex.bs_anim_blend_set(this.world, player, this.scenePtr, n, this.scratch + this.off.insRead, n, n);
  }
  animUpdate(dt) { return this.ex.bs_anim_update(this.world, dt); }
  animPlayerCount() { return this.ex.bs_anim_player_count(this.world) >>> 0; }
  animRevision() { return this.ex.bs_anim_revision(this.world) >>> 0; }

  animPlayerInfo(idx) {
    const rc = this.ex.bs_anim_player_info(this.world, idx, this.scratch + this.off.insRead, 8);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.insRead, 8);
    return { used: f[0] !== 0, clip: f[1], clipB: f[2], weight: f[3], time: f[4], speed: f[5], loop: f[6] !== 0, playing: f[7] !== 0 };
  }

  // ---- A35: ステートマシン / ブレンドツリー / マスク ----

  animSmCreate() { return this.ex.bs_anim_sm_create(this.world); }
  animSmFree(sm) { return this.ex.bs_anim_sm_free(this.world, sm); }
  animSmStateAdd(sm, kind, ref, loop) { return this.ex.bs_anim_sm_state_add(this.world, sm, kind, ref, loop ? 1 : 0); }
  animSmTransAdd(sm, from, to, ckind, cparam, cth, bdur) {
    return this.ex.bs_anim_sm_transition_add(this.world, sm, from, to, ckind, cparam, cth, bdur);
  }
  animSmParamSet(sm, idx, v) { return this.ex.bs_anim_sm_param_set(this.world, sm, idx, v); }
  animSmParamGet(sm, idx) { return this.ex.bs_anim_sm_param_get(this.world, sm, idx); }
  animSmPlay(player, sm, entry) { return this.ex.bs_anim_sm_play(this.world, player, sm, entry); }
  animSmStop(player) { return this.ex.bs_anim_sm_stop(this.world, player); }
  animSmState(player) { return this.ex.bs_anim_sm_state(this.world, player); }
  animSmTime(player) { return this.ex.bs_anim_sm_time(this.world, player); }

  animSmInfo(sm) {
    const rc = this.ex.bs_anim_sm_info(this.world, sm, this.scratch + this.off.smRead, 2);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.smRead, 2);
    return { stateN: f[0], transN: f[1] };
  }

  animSmStateInfo(sm, st) {
    const rc = this.ex.bs_anim_sm_state_info(this.world, sm, st, this.scratch + this.off.smRead, 3);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.smRead, 3);
    return { kind: f[0], ref: f[1], loop: f[2] !== 0 };
  }

  animSmTransInfo(sm, k) {
    const rc = this.ex.bs_anim_sm_trans_info(this.world, sm, k, this.scratch + this.off.smRead, 6);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.smRead, 6);
    return { from: f[0], to: f[1], ckind: f[2], cparam: f[3], cval: f[4], bdur: f[5] };
  }

  animSmPlayerInfo(player) {
    const rc = this.ex.bs_anim_sm_player_info(this.world, player, this.scratch + this.off.smRead, 9);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.smRead, 9);
    return { sm: f[0], state: f[1], time: f[2], next: f[3], blendT: f[4], blendDur: f[5], srcKind: f[6], srcRef: f[7], srcTime: f[8] };
  }

  animTreeCreate() { return this.ex.bs_anim_tree_create(this.world); }
  animTreeFree(t) { return this.ex.bs_anim_tree_free(this.world, t); }
  animTreeStopAdd(t, clip, pos) { return this.ex.bs_anim_tree_stop_add(this.world, t, clip, pos); }
  animTreeSet(t, v) { return this.ex.bs_anim_tree_set(this.world, t, v); }
  animTreeGet(t) { return this.ex.bs_anim_tree_get(this.world, t); }

  animTreeInfo(t) {
    const rc = this.ex.bs_anim_tree_info(this.world, t, this.scratch + this.off.smRead, 2);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.smRead, 2);
    return { stopN: f[0], val: f[1] };
  }

  animTreeStopInfo(t, k) {
    const rc = this.ex.bs_anim_tree_stop_info(this.world, t, k, this.scratch + this.off.smRead, 2);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.smRead, 2);
    return { clip: f[0], pos: f[1] };
  }

  animClipSetMask(clip, joints) {
    const arr = new Int32Array(joints);
    this._putBytes(this.scenePtr, new Uint8Array(arr.buffer, 0, arr.length * 4));
    return this.ex.bs_anim_clip_set_mask(this.world, clip, this.scenePtr, arr.length, arr.length);
  }
  animClipMaskN(clip) { return this.ex.bs_anim_clip_mask_n(this.world, clip); }

  animClipMaskRead(clip) {
    const n = this.ex.bs_anim_clip_mask_n(this.world, clip);
    if (n < 0) return null;
    const rc = this.ex.bs_anim_clip_mask_read(this.world, clip, this.scratch + this.off.maskRead, n);
    if (rc !== n) return null;
    return new Int32Array(this.ex.memory.buffer, this.scratch + this.off.maskRead, n).slice();
  }

  // ---- A36: イベント通知 / ルートモーション ----

  animEventAdd(clip, time, name, ival, fval) {
    const bytes = textEncoder.encode(name);
    if (bytes.length < 1 || bytes.length > 64) return BS_ERR_RANGE;
    this._putBytes(this.scratch + this.off.evName, bytes);
    return this.ex.bs_anim_event_add(this.world, clip, time, this.scratch + this.off.evName, bytes.length, ival, fval);
  }
  animEventCount(clip) { return this.ex.bs_anim_event_count(this.world, clip); }

  animEventRead(clip, idx) {
    const rc = this.ex.bs_anim_event_read(this.world, clip, idx, this.scratch + this.off.evRead, 3);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.evRead, 3);
    return { time: f[0], ival: f[1], fval: f[2] };
  }

  animEventName(clip, idx) {
    const rc = this.ex.bs_anim_event_name(this.world, clip, idx, this.scratch + this.off.evName, 64);
    if (rc < 0) return null;
    return this._decode(this.scratch + this.off.evName, rc);
  }

  animEventQueueCount() { return this.ex.bs_anim_event_queue_count(this.world); }
  animEventQueueDropped() { return this.ex.bs_anim_event_queue_dropped(this.world); }

  animEventQueuePeek(k) {
    const rc = this.ex.bs_anim_event_queue_peek(this.world, k, this.scratch + this.off.evRead, 3);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.evRead, 3);
    return { clip: f[0], event: f[1], player: f[2] };
  }

  animEventQueuePop() {
    const rc = this.ex.bs_anim_event_queue_pop(this.world, this.scratch + this.off.evRead, 3);
    if (rc !== 1) return null;
    const f = this._readF32(this.scratch + this.off.evRead, 3);
    return { clip: f[0], event: f[1], player: f[2] };
  }

  animSetRoot(clip, jointOrNeg) { return this.ex.bs_anim_set_root(this.world, clip, jointOrNeg); }
  animClipRoot(clip) { return this.ex.bs_anim_clip_root(this.world, clip); }

  animPlayerRootDelta(player) {
    const rc = this.ex.bs_anim_player_root_delta(this.world, player, this.scratch + this.off.rootDelta, 7);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.rootDelta, 7);
    return { dx: f[0], dy: f[1], dz: f[2], qx: f[3], qy: f[4], qz: f[5], qw: f[6] };
  }

  skinAdd(mesh, jointCount) { return this.ex.bs_skin_add(this.world, mesh, jointCount); }

  skinSetJoint(skin, j, parent, entity, ibm) {
    this._writeF32(this.scratch + this.off.insMat, ibm);
    return this.ex.bs_skin_set_joint(this.world, skin, j, parent, entity, this.scratch + this.off.insMat, 16);
  }

  skinInfo(idx) {
    const rc = this.ex.bs_skin_info(this.world, idx, this.scratch + this.off.insRead, 4);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.insRead, 4);
    return { used: f[0] !== 0, jointCount: f[1], jointOff: f[2], mesh: f[3] };
  }

  skinPalette(skin) {
    const info = this.skinInfo(skin);
    if (!info) return null;
    const need = info.jointCount * 16;
    const rc = this.ex.bs_skin_palette(this.world, skin, this.scenePtr, need);
    if (rc !== BS_OK) return null;
    return this._readF32(this.scenePtr, need);
  }

  skinRemove(skin) { return this.ex.bs_skin_remove(this.world, skin); }
  skinCount() { return this.ex.bs_skin_count(this.world) >>> 0; }
  skinRevision() { return this.ex.bs_skin_revision(this.world) >>> 0; }
  meshSkin(mesh) { return this.ex.bs_mesh_skin(this.world, mesh); }

  meshSetSkinAttrs(mesh, joints, weights) {
    const n = joints.length;
    this._putBytes(this.scenePtr, new Uint8Array(new Uint16Array(joints).buffer, 0, n * 2));
    const wPtr = this.scenePtr + n * 2;
    this._putBytesAt(wPtr, new Uint8Array(new Float32Array(weights).buffer, 0, n * 4));
    return this.ex.bs_mesh_set_skin_attrs(this.world, mesh, this.scenePtr, n, wPtr, n);
  }

  meshSkinRead(mesh) {
    const info = this.meshInfo(mesh);
    if (!info) return null;
    const n = info.vertexCount * 4;
    const rc = this.ex.bs_mesh_skin_read(this.world, mesh, this.scenePtr, n, this.scenePtr + n * 2, n);
    if (rc !== BS_OK) return null;
    const joints = Array.from(new Uint16Array(this.ex.memory.buffer, this.scenePtr, n));
    const weights = this._readF32(this.scenePtr + n * 2, n);
    return { joints, weights };
  }

  morphAdd(mesh, vcount, deltas) {
    this._putBytes(this.scenePtr, new Uint8Array(new Float32Array(deltas).buffer, 0, vcount * 6 * 4));
    return this.ex.bs_morph_add(this.world, mesh, vcount, this.scenePtr, vcount * 6);
  }

  morphInfo(idx) {
    const rc = this.ex.bs_morph_info(this.world, idx, this.scratch + this.off.insRead, 4);
    if (rc !== BS_OK) return null;
    const f = this._readF32(this.scratch + this.off.insRead, 4);
    return { used: f[0] !== 0, mesh: f[1], vcount: f[2], deltaOff: f[3] };
  }

  morphRead(idx) {
    const info = this.morphInfo(idx);
    if (!info) return null;
    const need = info.vcount * 6;
    const rc = this.ex.bs_morph_read(this.world, idx, this.scenePtr, need);
    if (rc !== BS_OK) return null;
    return this._readF32(this.scenePtr, need);
  }

  morphCount() { return this.ex.bs_morph_count(this.world) >>> 0; }
  meshMorphCount(mesh) { return this.ex.bs_mesh_morph_count(this.world, mesh); }
  meshMorphTarget(mesh, i) { return this.ex.bs_mesh_morph_target(this.world, mesh, i); }
  morphRevision() { return this.ex.bs_morph_revision(this.world) >>> 0; }

  entitySetMorphWeights(ent, weights) {
    this._writeF32(this.scratch + this.off.insRead, weights);
    return this.ex.bs_entity_set_morph_weights(this.world, ent, this.scratch + this.off.insRead, 8);
  }

  entityMorphWeights(ent) {
    const rc = this.ex.bs_entity_morph_weights(this.world, ent, this.scratch + this.off.insRead, 8);
    if (rc !== BS_OK) return null;
    // ゼロコピー view: 呼び出し側は即時消費すること（次の ABI 呼び出しで無効）
    return new Float32Array(this.ex.memory.buffer, this.scratch + this.off.insRead, 8);
  }
}
