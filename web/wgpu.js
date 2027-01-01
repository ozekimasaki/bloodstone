// Bloodstone W35: WebGPU render host — real scene rendering.
// Mirrors the WebGL2 Renderer surface in web/gl.js (constructor / init /
// render / restore / drawGizmoLines) so web/main.js can swap backends.
// Reuses the backend-agnostic Engine (web/wasm.js) and the shared frame
// packet (SPEC 6.5). WebGPU clip space is 0..1, so buildFrameView is called
// with clipZeroToOne=true (the Metal host convention).
// W35 scope: revision-gated mesh/texture/env/batch sync + main PBR pass +
// lights + sky + depth (view modes 0/1/2). Shadows, post, transmission and
// skinning are stubbed gracefully and land in W36.

const SHADER_FILES = ['main.wgsl', 'sky.wgsl', 'line.wgsl'];

const VERTEX_STRIDE = 64;
const MAX_INSTANCES = 1024;
const LIGHT_STRIDE = 24;
const MATERIAL_STRIDE = 64;
const INSTANCE_STRIDE = 32;
const SHADOW_STRIDE = 128;
const MAX_SHADOWS = 4;
const SHADOW_FACES = 6;
const CSM_FACES = 4;
const MAX_TEXTURES = 64;
const ENV_SLOTS = 2;
const ENV_LEVELS = 7;
const BRDF_LUT_SIZE = 64;
const MAX_BATCH_DESCS = 64;
const MAX_BATCH_MATS = 16384;
const MAX_MATERIALS = 256;

const MAT_FLAG_ALPHA_MASK = 1;
const MAT_FLAG_ALPHA_BLEND = 2;
const MAT_FLAG_CULL_BACK = 4;
const MAT_FLAG_MAP_ALBEDO = 16;
const MAT_FLAG_MAP_METAL_ROUGH = 32;
const MAT_FLAG_MAP_NORMAL = 64;
const MAT_FLAG_MAP_OCCLUSION = 128;
const MAT_FLAG_MAP_EMISSIVE = 256;

const SELECTION_COLOR = [0.30, 0.90, 1.00];
const SELECTION_MARGIN = 0.04;

// Frame uniform block: float4-packed like native/renderer.m MainFrameUniforms.
// Word offsets mirror the FrameUniforms struct in shaders/wgsl/main.wgsl.
const FRAME_UNIFORM_WORDS = 828; // 3312 bytes
const FW = {
  view_proj: 0, camera_pos: 16, ambient_sky: 20, ambient_ground: 24,
  ambient_intensity: 28, shadow_info: 32, shadow_texel: 36, shadow_vp: 52,
  shadow_meta: 436, csm_splits: 452, csm_cam_fwd: 456, dir_count: 460,
  dir_direction: 464, dir_color: 480, point_count: 496, point_pos: 500,
  point_color: 532, point_range: 564, spot_count: 596, spot_pos: 600,
  spot_dir: 632, spot_color: 664, spot_params: 696, hemi_count: 728,
  hemi_sky: 732, hemi_ground: 740, viewport: 748, linear_out: 752, fog: 756,
  fog_color: 760, env: 764, probe_sh: 768, probe_active: 804, time: 808,
  counts2: 812, bg_color: 816, cam_forward: 820, cam_params: 824,
};

// Per-draw dynamic uniform slots (256-byte alignment).
const DRAW_SLOT_STRIDE = 256;
const DRAW_SLOTS = MAX_INSTANCES + MAX_BATCH_DESCS;

const VERTEX_ATTRIBUTES = [
  { shaderLocation: 0, offset: 0, format: 'float32x3' },
  { shaderLocation: 1, offset: 12, format: 'float32x3' },
  { shaderLocation: 2, offset: 24, format: 'float32x2' },
  { shaderLocation: 3, offset: 32, format: 'float32x4' },
  { shaderLocation: 4, offset: 48, format: 'float32x4' },
];

async function fetchShaderSources() {
  const base = new URL('../shaders/wgsl/', import.meta.url);
  const entries = await Promise.all(
    SHADER_FILES.map(async (file) => {
      const res = await fetch(new URL(file, base), { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Failed to load shader ${file} (HTTP ${res.status}).`);
      }
      return [file, await res.text()];
    }),
  );
  return Object.fromEntries(entries);
}

function samplerDescFromCodes(sp) {
  const wraps = ['repeat', 'clamp-to-edge', 'mirror-repeat'];
  const mag = (sp[2] | 0) === 0 ? 'nearest' : 'linear';
  const minCode = sp[3] | 0;
  const minFilter = (minCode === 0 || minCode === 2 || minCode === 4) ? 'nearest' : 'linear';
  const mipmapFilter = minCode >= 4 ? 'linear' : 'nearest';
  const desc = {
    addressModeU: wraps[sp[0] | 0] || 'repeat',
    addressModeV: wraps[sp[1] | 0] || 'repeat',
    magFilter: mag,
    minFilter,
    mipmapFilter,
  };
  // GL NEAREST / LINEAR min filters sample only level 0.
  if (minCode <= 1) desc.lodMaxClamp = 0;
  return desc;
}

export class Renderer {
  constructor(canvas, engine, options = {}) {
    this.canvas = canvas;
    this.engine = engine;
    this.options = options;
    this.device = null;
    this.context = null;
    this.format = 'bgra8unorm';
    this.sources = null;
    this._deviceLost = false;
    this._lastVP = null;
    this._lastW = 0;
    this._lastH = 0;
    this.shadowPasses = 0;
    this.shadowSkips = 0;
    this.lastDraws = {
      shadowPass: 0, shadowDraws: 0, opaqueDraws: 0, transparentDraws: 0,
      sceneDraws: 0, lineDraws: 0, skyDraws: 0,
    };
    this._uniformData = new Float32Array(FRAME_UNIFORM_WORDS);
    this._drawInfoData = new Int32Array(DRAW_SLOTS * (DRAW_SLOT_STRIDE / 4));
    this._lineData = new Float32Array(20); // mat4 + vec4
    this._selectionBuf = new Float32Array(24 * 3);
    this.meshes = [];
    this.meshRevision = -1;
    this.texCache = new Map();
    this.texRevision = -1;
    this.envCubes = [null, null];
    this.envRevision = -1;
    this.matRevision = -1;
    this.matTotal = -1;
    this.instancerRevision = -1;
    this.batchDescs = [];
    this.matBindGroups = new Map();
    this.skyBindGroup = null;
    this._skyEnvKey = null;
    this._displayEnvKey = null;
    this.depthTex = null;
    this.depthView = null;
    this._depthW = 0;
    this._depthH = 0;
  }

  async init() {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      throw new Error('Could not initialize WebGPU. Check that your browser supports WebGPU (navigator.gpu is unavailable).');
    }
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      throw new Error('Could not initialize WebGPU. No suitable GPU adapter was found.');
    }
    this.device = await adapter.requestDevice();
    this.device.lost.then((info) => {
      if (info.reason !== 'destroyed') {
        this._deviceLost = true;
        console.warn(`WebGPU device lost: ${info.message}`);
      }
    });
    this.device.addEventListener('uncapturederror', (e) => {
      console.error(`WebGPU validation error: ${e.error.message}`);
    });
    this.context = this.canvas.getContext('webgpu');
    if (!this.context) {
      throw new Error('Could not initialize WebGPU. The canvas context is unavailable (already bound to another context type?).');
    }
    this.sources = await fetchShaderSources();
    this._configure();
    await this._createResources();
  }

  _configure() {
    this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
  }

  async _createModule(name, code) {
    const module = this.device.createShaderModule({ label: name, code });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter((m) => m.type === 'error');
    if (errors.length > 0) {
      const detail = errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('\n');
      throw new Error(`Failed to compile WGSL ${name}:\n${detail}`);
    }
    return module;
  }

  async _createPipeline(label, desc) {
    const device = this.device;
    device.pushErrorScope('validation');
    const pipeline = device.createRenderPipeline(desc);
    const err = await device.popErrorScope();
    if (err) {
      throw new Error(`Failed to create WebGPU pipeline ${label}: ${err.message}`);
    }
    return pipeline;
  }
  async _createResources() {
    const device = this.device;
    const s = this.sources;

    // ---- Bind group layouts ----
    this.bglFrame = device.createBindGroupLayout({
      label: 'frame',
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } },
      ],
    });
    const fragTex = (binding, dim) => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: dim } });
    const fragSamp = (binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } });
    this.bglMat = device.createBindGroupLayout({
      label: 'material',
      entries: [
        fragTex(0, '2d'), fragTex(1, '2d'), fragTex(2, '2d'), fragTex(3, '2d'), fragTex(4, '2d'),
        fragSamp(5), fragSamp(6), fragSamp(7), fragSamp(8), fragSamp(9),
        fragTex(10, 'cube'), fragSamp(11), fragTex(12, '2d'), fragSamp(13),
      ],
    });
    this.bglSky = device.createBindGroupLayout({
      label: 'sky',
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        fragTex(1, 'cube'), fragSamp(2),
      ],
    });
    this.bglLine = device.createBindGroupLayout({
      label: 'line',
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });

    // ---- Buffers ----
    const buf = (label, size, usage) => device.createBuffer({ label, size, usage });
    this.uniformBuf = buf('frame-uniforms', FRAME_UNIFORM_WORDS * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.instanceBuf = buf('instances', MAX_INSTANCES * INSTANCE_STRIDE * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.materialBuf = buf('materials', MAX_MATERIALS * MATERIAL_STRIDE * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.batchBuf = buf('batch-matrices', MAX_BATCH_MATS * 16 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.drawInfoBuf = buf('draw-info', DRAW_SLOTS * DRAW_SLOT_STRIDE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.lineUniformBuf = buf('line-uniforms', 80, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.gizmoBuf = buf('gizmo-vertices', 64 * 3 * 4, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST);
    this.selectionVbo = buf('selection-vertices', 24 * 3 * 4, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST);

    // ---- Modules ----
    const mainModule = await this._createModule('main', s['main.wgsl']);
    const skyModule = await this._createModule('sky', s['sky.wgsl']);
    const lineModule = await this._createModule('line', s['line.wgsl']);

    // ---- Pipelines ----
    const vertexLayout = [{ arrayStride: VERTEX_STRIDE, attributes: VERTEX_ATTRIBUTES }];
    const mainLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bglFrame, this.bglMat] });
    const blendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
    };
    // Index: (blend ? 2 : 0) + (cull ? 1 : 0). depthWrite = !blend.
    const mkMain = async (vs, blend, cull) => this._createPipeline(`main-${vs}-${blend}-${cull}`, {
      label: `main-${vs}-${blend}-${cull}`,
      layout: mainLayout,
      vertex: { module: mainModule, entryPoint: vs, buffers: vertexLayout },
      fragment: {
        module: mainModule, entryPoint: 'fs_main',
        targets: [{ format: this.format, blend: blend ? blendState : undefined }],
      },
      primitive: { topology: 'triangle-list', cullMode: cull ? 'back' : 'none', frontFace: 'ccw' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: !blend, depthCompare: 'less' },
    });
    this.mainPipelines = [
      await mkMain('vs_main', false, false),
      await mkMain('vs_main', false, true),
      await mkMain('vs_main', true, false),
      await mkMain('vs_main', true, true),
    ];
    this.batchPipelines = [
      await mkMain('vs_batch', false, false),
      await mkMain('vs_batch', false, true),
      await mkMain('vs_batch', true, false),
      await mkMain('vs_batch', true, true),
    ];
    this.skyPipeline = await this._createPipeline('sky', {
      label: 'sky',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.bglSky] }),
      vertex: { module: skyModule, entryPoint: 'vs_main' },
      fragment: { module: skyModule, entryPoint: 'fs_main', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
    });
    const lineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bglLine] });
    const lineVertex = { module: lineModule, entryPoint: 'vs_main', buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] };
    const lineFragment = { module: lineModule, entryPoint: 'fs_main', targets: [{ format: this.format }] };
    this.lineDepthPipeline = await this._createPipeline('line-depth', {
      label: 'line-depth', layout: lineLayout, vertex: lineVertex, fragment: lineFragment,
      primitive: { topology: 'line-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.lineNoDepthPipeline = await this._createPipeline('line-nodepth', {
      label: 'line-nodepth', layout: lineLayout, vertex: lineVertex, fragment: lineFragment,
      primitive: { topology: 'line-list', cullMode: 'none' },
    });

    // ---- Static textures / samplers ----
    this.whiteTex = device.createTexture({ label: 'white', size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: this.whiteTex }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1]);
    this.whiteView = this.whiteTex.createView();
    this.whiteSamp = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

    this.dummyCube = device.createTexture({ label: 'dummy-cube', size: [1, 1, 6], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const black = new Uint8Array([0, 0, 0, 255]);
    for (let face = 0; face < 6; face++) {
      device.queue.writeTexture({ texture: this.dummyCube, origin: [0, 0, face] }, black, { bytesPerRow: 4 }, [1, 1]);
    }
    this.dummyCubeView = this.dummyCube.createView({ dimension: 'cube' });

    this.envSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' });
    this.brdfSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.brdfTex = device.createTexture({ label: 'brdf-lut', size: [BRDF_LUT_SIZE, BRDF_LUT_SIZE], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const lut = this.engine.brdfLut();
    if (lut) {
      device.queue.writeTexture({ texture: this.brdfTex }, lut, { bytesPerRow: BRDF_LUT_SIZE * 4 }, [BRDF_LUT_SIZE, BRDF_LUT_SIZE]);
    }
    this.brdfView = this.brdfTex.createView();

    // ---- Bind groups ----
    this.frameBindGroup = device.createBindGroup({
      label: 'frame', layout: this.bglFrame,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.materialBuf } },
        { binding: 3, resource: { buffer: this.batchBuf } },
        { binding: 4, resource: { buffer: this.drawInfoBuf, size: 16 } },
      ],
    });
    this.lineBindGroup = device.createBindGroup({
      label: 'line', layout: this.bglLine,
      entries: [{ binding: 0, resource: { buffer: this.lineUniformBuf } }],
    });

    // ---- Reset revision gates / caches ----
    this.meshes = [];
    this.meshRevision = -1;
    this.texCache = new Map();
    this.texRevision = -1;
    this.envCubes = [null, null];
    this.envRevision = -1;
    this.matRevision = -1;
    this.matTotal = -1;
    this.instancerRevision = -1;
    this.batchDescs = [];
    this.matBindGroups = new Map();
    this.skyBindGroup = null;
    this._skyEnvKey = null;
    this._displayEnvKey = null;
    this.depthTex = null;
    this.depthView = null;
    this._depthW = 0;
    this._depthH = 0;
  }

  async restore() {
    if (!this.device || this._deviceLost) {
      throw new Error('WebGPU device is lost; reload the page to restore rendering.');
    }
    this._configure();
    await this._createResources();
  }

  // ---- Revision-gated resource sync (mirrors web/gl.js) ----

  syncMeshes() {
    const engine = this.engine;
    const device = this.device;
    const rev = engine.meshRevision();
    const count = engine.meshCount();
    if (this.meshRevision === rev && this.meshes.length === count) return;
    for (const m of this.meshes) {
      if (!m) continue;
      m.vbo.destroy();
      m.ibo.destroy();
    }
    const meshes = new Array(count);
    for (let i = 0; i < count; i++) {
      const data = engine.meshRead(i);
      if (!data || data.indexCount === 0) continue;
      const vbo = device.createBuffer({ label: `mesh-vbo-${i}`, size: data.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(vbo, 0, data.vertices.buffer, data.vertices.byteOffset, data.vertices.byteLength);
      const ibo = device.createBuffer({ label: `mesh-ibo-${i}`, size: data.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ibo, 0, data.indices.buffer, data.indices.byteOffset, data.indices.byteLength);
      meshes[i] = { vbo, ibo, indexCount: data.indexCount };
    }
    this.meshes = meshes;
    this.meshRevision = rev;
  }

  syncTextures() {
    const engine = this.engine;
    const device = this.device;
    const rev = engine.textureRevision();
    if (this.texRevision === rev) return;
    for (const entry of this.texCache.values()) entry.texture.destroy();
    this.texCache.clear();
    for (let idx = 1; idx < MAX_TEXTURES; idx++) {
      const info = engine.textureInfo(idx);
      if (!info || !info.used) continue;
      const format = info.srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
      const texture = device.createTexture({
        label: `tex-${idx}`, size: [info.width, info.height], mipLevelCount: info.mips,
        format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      let w = info.width;
      let h = info.height;
      for (let level = 0; level < info.mips; level++) {
        const pixels = engine.textureRead(idx, level);
        if (!pixels) break;
        device.queue.writeTexture({ texture, mipLevel: level }, pixels, { bytesPerRow: w * 4, rowsPerImage: h }, [w, h]);
        w = Math.max(1, w >> 1);
        h = Math.max(1, h >> 1);
      }
      const sp = engine.textureSamplerInfo(idx) || [0, 0, 1, 5];
      const sampler = device.createSampler(samplerDescFromCodes(sp));
      this.texCache.set(idx, { texture, view: texture.createView(), sampler, srgb: info.srgb });
    }
    this.texRevision = rev;
    this.matBindGroups.clear();
  }

  syncEnvironment() {
    const engine = this.engine;
    const device = this.device;
    const rev = engine.envRevision();
    if (this.envRevision === rev) return;
    for (let slot = 0; slot < ENV_SLOTS; slot++) {
      if (this.envCubes[slot]) {
        this.envCubes[slot].texture.destroy();
        this.envCubes[slot] = null;
      }
      const info = engine.envInfo(slot);
      if (!info || !info.used) continue;
      const texture = device.createTexture({
        label: `env-${slot}`, size: [64, 64, 6], mipLevelCount: ENV_LEVELS,
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      for (let level = 0; level < ENV_LEVELS; level++) {
        const dim = Math.max(1, 64 >> level);
        for (let face = 0; face < 6; face++) {
          const pixels = engine.envRead(slot, face, level);
          if (!pixels) continue;
          device.queue.writeTexture({ texture, mipLevel: level, origin: [0, 0, face] }, pixels, { bytesPerRow: dim * 4, rowsPerImage: dim }, [dim, dim]);
        }
      }
      this.envCubes[slot] = { texture, view: texture.createView({ dimension: 'cube' }) };
    }
    this.envRevision = rev;
    this.matBindGroups.clear();
    this.skyBindGroup = null;
    this._skyEnvKey = null;
  }

  syncBatches(frame) {
    const rev = this.engine.instancerRevision();
    const descBase = frame[104] | 0;
    const descCount = Math.min(frame[105] | 0, MAX_BATCH_DESCS);
    const matOff = frame[106] | 0;
    const matCount = Math.min(frame[107] | 0, MAX_BATCH_MATS);
    if (rev === this.instancerRevision && this.batchDescs.length === descCount) return;
    this.instancerRevision = rev;
    this.batchDescs = [];
    for (let i = 0; i < descCount; i++) {
      const b = descBase + i * 5;
      this.batchDescs.push({
        mesh: frame[b] | 0, mat: frame[b + 1] | 0, count: frame[b + 2] | 0,
        off: frame[b + 3] | 0, cast: (frame[b + 4] | 0) !== 0,
      });
    }
    if (matCount > 0) {
      this.device.queue.writeBuffer(this.batchBuf, 0, frame.buffer, frame.byteOffset + matOff * 4, matCount * 16 * 4);
    }
  }

  _uploadMaterials(frame, matBase, matTotal) {
    const rev = this.engine.materialRevision();
    if (rev === this.matRevision && matTotal === this.matTotal) return;
    this.matRevision = rev;
    this.matTotal = matTotal;
    if (matTotal > 0) {
      this.device.queue.writeBuffer(this.materialBuf, 0, frame.buffer, frame.byteOffset + matBase * 4, matTotal * MATERIAL_STRIDE * 4);
    }
    this.matBindGroups.clear();
  }

  _ensureDepth(width, height) {
    if (this.depthTex && this._depthW === width && this._depthH === height) return;
    if (this.depthTex) this.depthTex.destroy();
    this.depthTex = this.device.createTexture({
      label: 'scene-depth', size: [width, height], format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.depthView = this.depthTex.createView();
    this._depthW = width;
    this._depthH = height;
  }

  _displayEnv(envActive) {
    if (envActive > 0 && envActive <= ENV_SLOTS && this.envCubes[envActive - 1]) {
      return this.envCubes[envActive - 1].view;
    }
    if (this.envCubes[0]) return this.envCubes[0].view;
    return this.dummyCubeView;
  }

  _materialBindGroup(frame, matBase, matIdx, envView) {
    const cached = this.matBindGroups.get(matIdx);
    if (cached) return cached;
    const views = [this.whiteView, this.whiteView, this.whiteView, this.whiteView, this.whiteView];
    const samps = [this.whiteSamp, this.whiteSamp, this.whiteSamp, this.whiteSamp, this.whiteSamp];
    if (matIdx >= 0) {
      const moff = matBase + matIdx * MATERIAL_STRIDE;
      const flags = frame[moff + 15] | 0;
      const bits = [MAT_FLAG_MAP_ALBEDO, MAT_FLAG_MAP_METAL_ROUGH, MAT_FLAG_MAP_NORMAL, MAT_FLAG_MAP_OCCLUSION, MAT_FLAG_MAP_EMISSIVE];
      for (let k = 0; k < 5; k++) {
        if ((flags & bits[k]) !== 0) {
          const id = frame[moff + 16 + k] | 0;
          const entry = id > 0 ? this.texCache.get(id) : null;
          if (entry) { views[k] = entry.view; samps[k] = entry.sampler; }
        }
      }
    }
    const entries = [];
    for (let k = 0; k < 5; k++) entries.push({ binding: k, resource: views[k] });
    for (let k = 0; k < 5; k++) entries.push({ binding: 5 + k, resource: samps[k] });
    entries.push({ binding: 10, resource: envView });
    entries.push({ binding: 11, resource: this.envSamp });
    entries.push({ binding: 12, resource: this.brdfView });
    entries.push({ binding: 13, resource: this.brdfSamp });
    const group = this.device.createBindGroup({ label: `mat-${matIdx}`, layout: this.bglMat, entries });
    this.matBindGroups.set(matIdx, group);
    return group;
  }

  _skyBindGroupFor(envView) {
    if (this.skyBindGroup && this._skyEnvKey === envView) return this.skyBindGroup;
    this.skyBindGroup = this.device.createBindGroup({
      label: 'sky', layout: this.bglSky,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: envView },
        { binding: 2, resource: this.envSamp },
      ],
    });
    this._skyEnvKey = envView;
    return this.skyBindGroup;
  }

  _packFrame(frame, width, height, counts) {
    const u = this._uniformData;
    u.fill(0);
    const set4 = (off, x, y, z, w) => { u[off] = x; u[off + 1] = y; u[off + 2] = z; u[off + 3] = w; };
    const { lightBase, lightTotal, matBase, matTotal, instBase, instTotal, shadowBase, shadowTotal, batchMatCount, viewMode, envActive, bgMode } = counts;

    u.set(frame.subarray(32, 48), FW.view_proj);
    set4(FW.camera_pos, frame[8], frame[9], frame[10], 0);
    set4(FW.ambient_sky, frame[11], frame[12], frame[13], 0);
    set4(FW.ambient_ground, frame[14], frame[15], frame[16], 0);
    set4(FW.ambient_intensity, frame[17], 0, 0, 0);
    set4(FW.shadow_info, shadowTotal, viewMode, 0, 0);

    // Shadow metadata (packed for W36; sampling is stubbed in W35).
    for (let s = 0; s < shadowTotal; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      set4(FW.shadow_texel + s * 4, frame[soff + 1], frame[soff + 2], frame[soff + 3], frame[soff + 4]);
      const type = frame[soff + 5] | 0;
      set4(FW.shadow_meta + s * 4, type, frame[soff + 104], frame[soff + 105], frame[soff + 106]);
      const faces = type === 1 ? SHADOW_FACES : (type === 2 ? CSM_FACES : 1);
      for (let f = 0; f < faces; f++) {
        u.set(frame.subarray(soff + 8 + f * 16, soff + 24 + f * 16), FW.shadow_vp + (s * SHADOW_FACES + f) * 16);
      }
      if (type === 2) {
        set4(FW.csm_splits, frame[soff + 104], frame[soff + 105], frame[soff + 106], frame[soff + 107]);
      }
    }

    let dirCount = 0, pointCount = 0, spotCount = 0, hemiCount = 0;
    for (let i = 0; i < lightTotal; i++) {
      const off = lightBase + i * LIGHT_STRIDE;
      const kind = frame[off] | 0;
      const slot = frame[off + 16] | 0;
      const slotW = slot >= 0 ? slot + 1 : 0;
      if (kind === 0 && dirCount < 4) {
        const k = dirCount++;
        set4(FW.dir_direction + k * 4, frame[off + 6], frame[off + 7], frame[off + 8], slotW);
        set4(FW.dir_color + k * 4, frame[off + 9], frame[off + 10], frame[off + 11], frame[off + 12]);
      } else if (kind === 1 && pointCount < 8) {
        const k = pointCount++;
        set4(FW.point_pos + k * 4, frame[off + 3], frame[off + 4], frame[off + 5], 0);
        set4(FW.point_color + k * 4, frame[off + 9], frame[off + 10], frame[off + 11], frame[off + 12]);
        set4(FW.point_range + k * 4, frame[off + 13], slotW, 0, 0);
      } else if (kind === 2 && spotCount < 8) {
        const k = spotCount++;
        set4(FW.spot_pos + k * 4, frame[off + 3], frame[off + 4], frame[off + 5], 0);
        set4(FW.spot_dir + k * 4, frame[off + 6], frame[off + 7], frame[off + 8], slotW);
        set4(FW.spot_color + k * 4, frame[off + 9], frame[off + 10], frame[off + 11], frame[off + 12]);
        set4(FW.spot_params + k * 4, frame[off + 13], frame[off + 14], frame[off + 15], 0);
      } else if (kind === 3 && hemiCount < 2) {
        const k = hemiCount++;
        set4(FW.hemi_sky + k * 4, frame[off + 9], frame[off + 10], frame[off + 11], 0);
        set4(FW.hemi_ground + k * 4, frame[off + 6], frame[off + 7], frame[off + 8], frame[off + 12]);
      }
    }
    set4(FW.dir_count, dirCount, 0, 0, 0);
    set4(FW.point_count, pointCount, 0, 0, 0);
    set4(FW.spot_count, spotCount, 0, 0, 0);
    set4(FW.hemi_count, hemiCount, 0, 0, 0);

    const camInfo = this.engine.cameraInfo(this.engine.cameraActive());
    const camKind = camInfo ? (camInfo[0] | 0) : 0;
    const camFov = camInfo ? camInfo[10] : 0.8;
    const fx = camInfo ? camInfo[14] : 0;
    const fy = camInfo ? camInfo[15] : 0;
    const fz = camInfo ? camInfo[16] : -1;
    set4(FW.csm_cam_fwd, fx, fy, fz, 0);
    set4(FW.cam_forward, fx, fy, fz, 0);
    set4(FW.cam_params, camFov, width / height, camKind, 0);

    set4(FW.viewport, width, height, 0, 0);
    set4(FW.linear_out, 0, 0, 0, 0); // W35: no post / transmission scene copy
    set4(FW.fog, frame[85], frame[21], frame[22], frame[23]);
    set4(FW.fog_color, frame[18], frame[19], frame[20], 0);
    set4(FW.env, envActive, 0, 0, 0);

    const probeBase = frame[120] | 0;
    const probeOn = (frame[121] | 0) > 0;
    set4(FW.probe_active, probeOn ? 1 : 0, 0, 0, 0);
    if (probeOn) {
      for (let i = 0; i < 9; i++) {
        const f = probeBase + 1 + i * 3;
        set4(FW.probe_sh + i * 4, frame[f], frame[f + 1], frame[f + 2], 0);
      }
    }
    set4(FW.time, frame[6], 0, 0, 0);
    set4(FW.counts2, matTotal, instTotal, batchMatCount, bgMode);
    set4(FW.bg_color, frame[26], frame[27], frame[28], 1);

    this.device.queue.writeBuffer(this.uniformBuf, 0, u.buffer, u.byteOffset, u.byteLength);
  }

  _clampMat(matIdx, matTotal) {
    if (matTotal > 0) {
      if (matIdx < 0 || matIdx >= matTotal) return 0;
      return matIdx;
    }
    return -1;
  }

  _pipelineIndex(flags) {
    const blend = (flags & MAT_FLAG_ALPHA_BLEND) !== 0 && (flags & MAT_FLAG_ALPHA_MASK) === 0;
    const cull = (flags & MAT_FLAG_CULL_BACK) !== 0;
    return (blend ? 2 : 0) + (cull ? 1 : 0);
  }

  render(selection = -1) {
    const device = this.device;
    if (!device || this._deviceLost || !this.context) return;
    const canvas = this.canvas;
    const width = canvas.width;
    const height = canvas.height;
    if (width <= 0 || height <= 0) return;

    this.syncMeshes();
    this.syncTextures();
    this.syncEnvironment();

    // WebGPU clip space is 0..1 (like Metal), unlike the WebGL2 host.
    const frame = this.engine.buildFrameView(width, height, true);
    this._lastVP = Float32Array.from(frame.subarray(32, 48));
    this._lastW = width;
    this._lastH = height;

    const lightBase = frame[96] | 0;
    const lightTotal = Math.min(frame[97] | 0, 32);
    const matBase = frame[98] | 0;
    const matTotal = Math.min(frame[99] | 0, MAX_MATERIALS);
    const instBase = frame[100] | 0;
    const instTotal = Math.min(frame[101] | 0, MAX_INSTANCES);
    const shadowBase = frame[102] | 0;
    const shadowTotal = Math.min(frame[103] | 0, MAX_SHADOWS);
    const batchMatCount = Math.min(frame[107] | 0, MAX_BATCH_MATS);
    const viewMode = frame[7] | 0;
    const envActive = frame[84] | 0;
    const bgMode = frame[25] | 0;

    this.syncBatches(frame);
    this._uploadMaterials(frame, matBase, matTotal);
    if (instTotal > 0) {
      device.queue.writeBuffer(this.instanceBuf, 0, frame.buffer, frame.byteOffset + instBase * 4, instTotal * INSTANCE_STRIDE * 4);
    }
    const counts = { lightBase, lightTotal, matBase, matTotal, instBase, instTotal, shadowBase, shadowTotal, batchMatCount, viewMode, envActive, bgMode };
    this._packFrame(frame, width, height, counts);
    this._ensureDepth(width, height);

    const envView = this._displayEnv(envActive);
    if (this._displayEnvKey !== envView) {
      this._displayEnvKey = envView;
      this.matBindGroups.clear();
    }

    // Per-draw info slots: instances first, then batch descriptors.
    const di = this._drawInfoData;
    const flagsOf = (matIdx) => (matIdx >= 0 ? (frame[matBase + matIdx * MATERIAL_STRIDE + 15] | 0) : 0);
    for (let i = 0; i < instTotal; i++) {
      const matIdx = this._clampMat(frame[instBase + i * INSTANCE_STRIDE + 16] | 0, matTotal);
      const o = i * (DRAW_SLOT_STRIDE / 4);
      di[o] = i; di[o + 1] = matIdx; di[o + 2] = 0; di[o + 3] = 0;
    }
    for (let b = 0; b < this.batchDescs.length; b++) {
      const d = this.batchDescs[b];
      const matIdx = this._clampMat(d.mat, matTotal);
      const o = (instTotal + b) * (DRAW_SLOT_STRIDE / 4);
      di[o] = d.off; di[o + 1] = matIdx; di[o + 2] = 1; di[o + 3] = 0;
    }
    const usedSlots = instTotal + this.batchDescs.length;
    if (usedSlots > 0) {
      device.queue.writeBuffer(this.drawInfoBuf, 0, di.buffer, di.byteOffset, usedSlots * DRAW_SLOT_STRIDE);
    }

    let texture;
    try {
      texture = this.context.getCurrentTexture();
    } catch {
      return;
    }
    const view = texture.createView();
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });

    const draws = { shadowPass: 0, shadowDraws: 0, opaqueDraws: 0, transparentDraws: 0, sceneDraws: 0, lineDraws: 0, skyDraws: 0 };

    // Sky (no depth write, covers the whole screen).
    pass.setPipeline(this.skyPipeline);
    pass.setBindGroup(0, this._skyBindGroupFor(envView));
    pass.draw(3);
    draws.skyDraws = 1;

    // Main pass: opaque then transparent in frame order (depth-sorted by core).
    const drawInstance = (i, transparentPass) => {
      const off = instBase + i * INSTANCE_STRIDE;
      const mesh = this.meshes[frame[off + 17] | 0];
      if (!mesh) return;
      const matIdx = this._clampMat(frame[off + 16] | 0, matTotal);
      const flags = flagsOf(matIdx);
      pass.setPipeline(this.mainPipelines[this._pipelineIndex(flags)]);
      pass.setBindGroup(0, this.frameBindGroup, [i * DRAW_SLOT_STRIDE]);
      pass.setBindGroup(1, this._materialBindGroup(frame, matBase, matIdx, envView));
      pass.setVertexBuffer(0, mesh.vbo);
      pass.setIndexBuffer(mesh.ibo, 'uint32');
      pass.drawIndexed(mesh.indexCount, 1, 0, 0, 0);
      draws.sceneDraws += 1;
      if (transparentPass) draws.transparentDraws += 1; else draws.opaqueDraws += 1;
    };
    let opaqueCount = frame[80] | 0;
    if (opaqueCount < 0) opaqueCount = 0;
    if (opaqueCount > instTotal) opaqueCount = instTotal;
    for (let i = 0; i < opaqueCount; i++) drawInstance(i, false);
    // Transmissive instances render opaque in W35 (transmission stubbed);
    // BLEND-flag instances use the blend pipeline with depth write off.
    for (let i = opaqueCount; i < instTotal; i++) drawInstance(i, true);

    // Batches (instanced).
    for (let b = 0; b < this.batchDescs.length; b++) {
      const d = this.batchDescs[b];
      const mesh = this.meshes[d.mesh];
      if (!mesh || d.count <= 0) continue;
      const matIdx = this._clampMat(d.mat, matTotal);
      const flags = flagsOf(matIdx);
      const blend = (flags & MAT_FLAG_ALPHA_BLEND) !== 0 && (flags & MAT_FLAG_ALPHA_MASK) === 0;
      pass.setPipeline(this.batchPipelines[this._pipelineIndex(flags)]);
      pass.setBindGroup(0, this.frameBindGroup, [(instTotal + b) * DRAW_SLOT_STRIDE]);
      pass.setBindGroup(1, this._materialBindGroup(frame, matBase, matIdx, envView));
      pass.setVertexBuffer(0, mesh.vbo);
      pass.setIndexBuffer(mesh.ibo, 'uint32');
      pass.drawIndexed(mesh.indexCount, d.count, 0, 0, 0);
      draws.sceneDraws += 1;
      if (blend) draws.transparentDraws += 1; else draws.opaqueDraws += 1;
    }

    // Selection AABB lines (depth test, no depth write).
    if (selection >= 0 && this._buildSelectionLines(selection, this._selectionBuf)) {
      this._lineData.set(this._lastVP, 0);
      this._lineData[16] = SELECTION_COLOR[0];
      this._lineData[17] = SELECTION_COLOR[1];
      this._lineData[18] = SELECTION_COLOR[2];
      this._lineData[19] = 1;
      device.queue.writeBuffer(this.lineUniformBuf, 0, this._lineData.buffer, 0, 80);
      device.queue.writeBuffer(this.selectionVbo, 0, this._selectionBuf.buffer, 0, 24 * 3 * 4);
      pass.setPipeline(this.lineDepthPipeline);
      pass.setBindGroup(0, this.lineBindGroup);
      pass.setVertexBuffer(0, this.selectionVbo);
      pass.draw(24);
      draws.lineDraws = 1;
    }

    pass.end();
    device.queue.submit([encoder.finish()]);
    this.lastDraws = draws;
  }

  drawGizmoLines(vertices, count, color) {
    const device = this.device;
    if (!device || this._deviceLost || !this.context || !this._lastVP || count <= 0) return;
    let texture;
    try {
      texture = this.context.getCurrentTexture();
    } catch {
      return;
    }
    this._lineData.set(this._lastVP, 0);
    this._lineData[16] = color[0];
    this._lineData[17] = color[1];
    this._lineData[18] = color[2];
    this._lineData[19] = 1;
    device.queue.writeBuffer(this.lineUniformBuf, 0, this._lineData.buffer, 0, 80);
    device.queue.writeBuffer(this.gizmoBuf, 0, vertices.buffer, vertices.byteOffset, count * 3 * 4);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: texture.createView(), loadOp: 'load', storeOp: 'store' }],
    });
    pass.setPipeline(this.lineNoDepthPipeline);
    pass.setBindGroup(0, this.lineBindGroup);
    pass.setVertexBuffer(0, this.gizmoBuf);
    pass.draw(count);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }

  _buildSelectionLines(selection, out) {
    const engine = this.engine;
    const e = engine.entityRead(selection);
    if (!e || e[0] !== 1 || e[33] !== 1) return false;
    const info = engine.meshInfo(e[1] | 0);
    if (!info) return false;
    const m = engine.entityWorldMatrix(selection);
    if (!m) return false;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 8; c++) {
      const lx = (c & 1) ? info.max[0] : info.min[0];
      const ly = (c & 2) ? info.max[1] : info.min[1];
      const lz = (c & 4) ? info.max[2] : info.min[2];
      const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
      const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
      const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
      if (wx < min[0]) min[0] = wx;
      if (wy < min[1]) min[1] = wy;
      if (wz < min[2]) min[2] = wz;
      if (wx > max[0]) max[0] = wx;
      if (wy > max[1]) max[1] = wy;
      if (wz > max[2]) max[2] = wz;
    }
    for (let k = 0; k < 3; k++) {
      min[k] -= SELECTION_MARGIN;
      max[k] += SELECTION_MARGIN;
    }
    const edges = [
      [0, 1], [2, 3], [4, 5], [6, 7],
      [0, 2], [1, 3], [4, 6], [5, 7],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    let at = 0;
    for (const [a, b] of edges) {
      for (const c of [a, b]) {
        out[at++] = (c & 1) ? max[0] : min[0];
        out[at++] = (c & 2) ? max[1] : min[1];
        out[at++] = (c & 4) ? max[2] : min[2];
      }
    }
    return true;
  }
}
