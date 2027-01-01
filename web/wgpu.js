// Bloodstone W36: WebGPU render host — full frame pipeline.
// Mirrors the WebGL2 Renderer surface in web/gl.js (constructor / init /
// render / restore / drawGizmoLines) so web/main.js can swap backends.
// Reuses the backend-agnostic Engine (web/wasm.js) and the shared frame
// packet (SPEC 6.5). WebGPU clip space is 0..1, so buildFrameView is called
// with clipZeroToOne=true (the Metal host convention).
// W36 adds: shadow maps (single/point/CSM/VSM with the same PCF/VSM math as
// gl.js, sampled through the WebGPU row flip), the post chain (tonemap ops,
// bloom, FXAA, vignette, SSAO, DOF, ping-pong to canvas), skinning + morphs
// via storage pools, sprite/point/line2 passes, and the two-pass
// transmission scene-color copy. Render-target camera targets (rtInfo) stay
// on the WebGL2 host.

const SHADER_FILES = ['common.wgsl', 'main.wgsl', 'shadow.wgsl', 'blur.wgsl', 'post.wgsl', 'passes.wgsl', 'sky.wgsl', 'line.wgsl', 'cull.wgsl'];

const VERTEX_STRIDE = 64;
const MAX_INSTANCES = 1024;
const LIGHT_STRIDE = 24;
const MATERIAL_STRIDE = 64;
const INSTANCE_STRIDE = 32;
const SHADOW_STRIDE = 128;
const MAX_SHADOWS = 4;
const SHADOW_FACES = 6;
const CSM_FACES = 4;
const SHADOW_SIZE = 2048;
const POINT_SHADOW_SIZE = 1024;
const MAX_TEXTURES = 64;
const ENV_SLOTS = 2;
const ENV_LEVELS = 7;
const BRDF_LUT_SIZE = 64;
const MAX_BATCH_DESCS = 64;
const MAX_BATCH_MATS = 16384;
const MAX_MATERIALS = 256;
const MAX_SPRITES = 1024;
const MAX_POINTS = 4096;
const MAX_LINES2 = 8192;
const MAX_POST_OPS = 8;
const SPRITE_WORDS = 24; // SpriteUniforms vec4 count
const PALETTE_INIT_VEC4 = 4096;
const MORPH_INIT_VEC4 = 65536;
const DUMMY_SKIN_VERTS = 65536;

// I37 compute-cull prototype (shaders/wgsl/cull.wgsl). Params uniform is 788
// words: vp 16 | cap/batch_n/chunk/pad 4 | bounds 128*4 | ranges 64*4
// (per-batch vec4: x=start, y=count; uniform arrays need stride 16).
// Result u32 layout: vis[0, MAX_BATCH_MATS) | batch counts [C, C+64) | total
// C+64 | compacted indices [C+65, 2C+65).
const CULL_PARAMS_WORDS = 788;
const CULL_RESULT_WORDS = MAX_BATCH_MATS * 2 + 65;
const CULL_CHUNK = 64;
const CULL_CHECK_INTERVAL_MS = 1000;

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
// Word offsets mirror the FrameUniforms struct in shaders/wgsl/common.wgsl.
const FRAME_UNIFORM_WORDS = 832; // 3328 bytes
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
  point_scale: 828,
};

// Per-draw dynamic uniform slots (256-byte alignment, matches the WGSL
// dynamic-offset contract for bindings 4 (draw) / 5 (shadow_pass) /
// 6 (sprite)).
const DRAW_SLOT_STRIDE = 256;
const DRAW_SLOTS = MAX_INSTANCES + MAX_BATCH_DESCS;

const VERTEX_ATTRIBUTES = [
  { shaderLocation: 0, offset: 0, format: 'float32x3' },
  { shaderLocation: 1, offset: 12, format: 'float32x3' },
  { shaderLocation: 2, offset: 24, format: 'float32x2' },
  { shaderLocation: 3, offset: 32, format: 'float32x4' },
  { shaderLocation: 4, offset: 48, format: 'float32x4' },
];

// Skinned meshes add joint indices (uint16x4) and weights (float32x4) as
// separate vertex buffers, same locations 5/6 as the GL host attributes.
const SKIN_VERTEX_BUFFERS = [
  { arrayStride: VERTEX_STRIDE, attributes: VERTEX_ATTRIBUTES },
  { arrayStride: 8, attributes: [{ shaderLocation: 5, offset: 0, format: 'uint16x4' }] },
  { arrayStride: 16, attributes: [{ shaderLocation: 6, offset: 0, format: 'float32x4' }] },
];
const BATCH_VERTEX_BUFFERS = [
  { arrayStride: VERTEX_STRIDE, attributes: VERTEX_ATTRIBUTES },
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
    this.paletteUploads = 0;
    this.lastDraws = {
      shadowPass: 0, shadowDraws: 0, opaqueDraws: 0, transparentDraws: 0,
      sceneDraws: 0, lineDraws: 0, skyDraws: 0,
    };
    this._uniformData = new Float32Array(FRAME_UNIFORM_WORDS);
    this._drawInfoData = new Int32Array(DRAW_SLOTS * (DRAW_SLOT_STRIDE / 4));
    this._lineData = new Float32Array(20); // mat4 + vec4
    this._selectionBuf = new Float32Array(24 * 3);
    this._skinMetaData = new Uint32Array(MAX_INSTANCES * 16);
    this._spriteData = new Float32Array(MAX_SPRITES * (DRAW_SLOT_STRIDE / 4));
    this._weightBits = new Uint32Array(8);
    this._weightF32 = new Float32Array(this._weightBits.buffer);
    this._postUniformBuf8 = new ArrayBuffer(MAX_POST_OPS * DRAW_SLOT_STRIDE);
    this._postUniformF32 = new Float32Array(this._postUniformBuf8);
    this._postUniformI32 = new Int32Array(this._postUniformBuf8);
    this._blurData = new Float32Array(2 * (DRAW_SLOT_STRIDE / 4));
    this._shadowPassData = new Float32Array(MAX_SHADOWS * SHADOW_FACES * (DRAW_SLOT_STRIDE / 4));
    this._shadowPassBits = new Int32Array(this._shadowPassData.buffer);
    this._spriteBits = new Int32Array(this._spriteData.buffer);
    this._maxVerts = 0;
    // I37 compute-cull prototype state. URL flag &cullgpu=1 (or options.cullGpu)
    // enables a compute pass over the batch pool; the default host path is
    // untouched when disabled.
    let cullGpuOpt = options.cullGpu === true;
    if (options.cullGpu === undefined && typeof window !== 'undefined' && window.location) {
      try {
        const q = new URLSearchParams(window.location.search).get('cullgpu');
        cullGpuOpt = q === '1' || q === 'true';
      } catch { /* non-browser context */ }
    }
    this.cullGpu = cullGpuOpt;
    this.cullGpuLastCheck = null;
    this._cullPending = false;
    this._cullLastCheck = 0;
    this._cullBoundsCache = new Map();
    this._cullBoundsRev = -1;
    this._cullParamF32 = null;
    this._cullParamU32 = null;
    // Resource caches (populated in _createResources / reset below).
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
    this._resetW36State();
  }

  _resetW36State() {
    // Skin / morph pools
    this.skinJointsBuf = [];
    this.skinWeightsBuf = [];
    this._skinVboRev = -1;
    this._skinMeshRev = -1;
    this._morphRev = -1;
    this._morphMeshRev = -1;
    this._morphBase = [];
    this._morphCnt = [];
    this._morphNv = [];
    this._paletteCapVec4 = PALETTE_INIT_VEC4;
    this._morphCapVec4 = MORPH_INIT_VEC4;
    this._paletteF32 = new Float32Array(PALETTE_INIT_VEC4 * 4);
    this._morphF32 = new Float32Array(MORPH_INIT_VEC4 * 4);
    // Shadow slots
    this.shadowTex = [null, null, null, null];
    this.shadowTexB = [null, null, null, null];
    this.shadowViews = [null, null, null, null];
    this.shadowLayerViews = [null, null, null, null];
    this.shadowMomentViews = [null, null, null, null];
    this._shadowAlloc = [null, null, null, null];
    this._shadowKeyValid = false;
    this._skShadowCount = -1;
    this._skH0 = NaN; this._skH1 = NaN; this._skH2 = NaN; this._skH3 = NaN;
    // Post / transmission targets
    this.postTex = [null, null];
    this.postViews = [null, null];
    this.postW = 0;
    this.postH = 0;
    this.sampleDepthTex = null;
    this.sampleDepthView = null;
    this.sceneCopyTex = null;
    this.sceneCopyView = null;
    this._sceneCopyW = 0;
    this._sceneCopyH = 0;
    // Bind group caches with staleness flags
    this.frameBindGroup = null;
    this._frameBgDirty = true;
    this.shadowBindGroups = null; // [whiteGroup, copyGroup]
    this._shadowBgDirty = true;
    this.postBindGroups = null; // [postTex0 bg, postTex1 bg]
    this.presentBindGroup = null;
    this._postBgDirty = true;
    this.spriteBindGroups = new Map();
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
    const COMMON = s['common.wgsl'];

    // ---- Bind group layouts ----
    const vert = GPUShaderStage.VERTEX;
    const frag = GPUShaderStage.FRAGMENT;
    const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.bglFrame = device.createBindGroupLayout({
      label: 'frame',
      entries: [
        { binding: 0, visibility: both, buffer: { type: 'uniform' } },
        { binding: 1, visibility: vert, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: both, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: vert, buffer: { type: 'read-only-storage' } },
        { binding: 4, visibility: vert, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 5, visibility: vert, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 6, visibility: both, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 7, visibility: vert, buffer: { type: 'read-only-storage' } },
        { binding: 8, visibility: vert, buffer: { type: 'read-only-storage' } },
        { binding: 9, visibility: vert, buffer: { type: 'read-only-storage' } },
        { binding: 10, visibility: vert, buffer: { type: 'read-only-storage' } },
        { binding: 11, visibility: vert, buffer: { type: 'read-only-storage' } },
      ],
    });
    const fragTex = (binding, dim) => ({ binding, visibility: frag, texture: { sampleType: 'float', viewDimension: dim } });
    const fragSamp = (binding) => ({ binding, visibility: frag, sampler: { type: 'filtering' } });
    this.bglMat = device.createBindGroupLayout({
      label: 'material',
      entries: [
        fragTex(0, '2d'), fragTex(1, '2d'), fragTex(2, '2d'), fragTex(3, '2d'), fragTex(4, '2d'),
        fragSamp(5), fragSamp(6), fragSamp(7), fragSamp(8), fragSamp(9),
        fragTex(10, 'cube'), fragSamp(11), fragTex(12, '2d'), fragSamp(13),
      ],
    });
    this.bglShadow = device.createBindGroupLayout({
      label: 'shadow',
      entries: [
        { binding: 0, visibility: frag, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 1, visibility: frag, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 2, visibility: frag, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        { binding: 3, visibility: frag, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
        fragTex(4, '2d-array'), fragTex(5, '2d-array'), fragTex(6, '2d-array'), fragTex(7, '2d-array'),
        fragTex(8, '2d'),
        { binding: 9, visibility: frag, sampler: { type: 'non-filtering' } },
        fragSamp(10), fragSamp(11),
      ],
    });
    this.bglBlur = device.createBindGroupLayout({
      label: 'blur',
      entries: [
        fragTex(0, '2d-array'), fragSamp(1),
        { binding: 2, visibility: frag, buffer: { type: 'uniform', hasDynamicOffset: true } },
      ],
    });
    this.bglPost = device.createBindGroupLayout({
      label: 'post',
      entries: [
        { binding: 0, visibility: frag, buffer: { type: 'uniform', hasDynamicOffset: true } },
        fragTex(1, '2d'), fragSamp(2),
        { binding: 3, visibility: frag, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 4, visibility: frag, sampler: { type: 'non-filtering' } },
      ],
    });
    this.bglSky = device.createBindGroupLayout({
      label: 'sky',
      entries: [
        { binding: 0, visibility: frag, buffer: { type: 'uniform' } },
        fragTex(1, 'cube'), fragSamp(2),
      ],
    });
    this.bglLine = device.createBindGroupLayout({
      label: 'line',
      entries: [{ binding: 0, visibility: both, buffer: { type: 'uniform' } }],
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
    // W36 pass buffers
    this.shadowPassBuf = buf('shadow-pass', MAX_SHADOWS * SHADOW_FACES * DRAW_SLOT_STRIDE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.spriteBuf = buf('sprite-uniforms', MAX_SPRITES * DRAW_SLOT_STRIDE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.pointBuf = buf('point-data', MAX_POINTS * 5 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.line2Buf = buf('line2-data', MAX_LINES2 * 4 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.skinMetaBuf = buf('skin-meta', MAX_INSTANCES * 16 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.paletteBuf = buf('palette', this._paletteCapVec4 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.morphBuf = buf('morph-data', this._morphCapVec4 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.postUniformBuf = buf('post-uniforms', MAX_POST_OPS * DRAW_SLOT_STRIDE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    this.blurUniformBuf = buf('blur-uniforms', 2 * DRAW_SLOT_STRIDE, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    // Dummy skin vertex buffers (GL generic-attribute defaults: joints 0,
    // weights (0,0,0,1)).
    this.dummyJoints = buf('dummy-joints', DUMMY_SKIN_VERTS * 8, GPUBufferUsage.VERTEX);
    this.dummyWeights = buf('dummy-weights', DUMMY_SKIN_VERTS * 16, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST);
    {
      const w = new Float32Array(DUMMY_SKIN_VERTS * 4);
      for (let i = 0; i < DUMMY_SKIN_VERTS; i++) w[i * 4 + 3] = 1.0;
      device.queue.writeBuffer(this.dummyWeights, 0, w.buffer, 0, w.byteLength);
    }

    // ---- Modules (common.wgsl is prepended to the composed shaders; WGSL
    // has no import mechanism) ----
    const mainModule = await this._createModule('main', COMMON + '\n' + s['main.wgsl']);
    const shadowModule = await this._createModule('shadow', COMMON + '\n' + s['shadow.wgsl']);
    const passesModule = await this._createModule('passes', COMMON + '\n' + s['passes.wgsl']);
    const blurModule = await this._createModule('blur', s['blur.wgsl']);
    const postModule = await this._createModule('post', s['post.wgsl']);
    const skyModule = await this._createModule('sky', s['sky.wgsl']);
    const lineModule = await this._createModule('line', s['line.wgsl']);

    // ---- Pipelines ----
    const mainLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bglFrame, this.bglMat, this.bglShadow] });
    const shadowLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bglFrame, this.bglMat] });
    const passLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bglFrame] });
    const blendState = {
      color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
    };
    const depthState = (write, compare) => ({ format: 'depth24plus', depthWriteEnabled: write, depthCompare: compare });
    // Index: (blend ? 2 : 0) + (cull ? 1 : 0). depthWrite = !blend.
    const mkMain = async (vs, blend, cull) => this._createPipeline(`main-${vs}-${blend}-${cull}`, {
      label: `main-${vs}-${blend}-${cull}`,
      layout: mainLayout,
      vertex: { module: mainModule, entryPoint: vs, buffers: vs === 'vs_main' ? SKIN_VERTEX_BUFFERS : BATCH_VERTEX_BUFFERS },
      fragment: {
        module: mainModule, entryPoint: 'fs_main',
        targets: [{ format: this.format, blend: blend ? blendState : undefined }],
      },
      primitive: { topology: 'triangle-list', cullMode: cull ? 'back' : 'none', frontFace: 'ccw' },
      depthStencil: depthState(!blend, 'less'),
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

    // Shadow caster pipelines: depth-only (no color targets) and VSM moments.
    const mkShadow = async (vs, vsm) => this._createPipeline(`shadow-${vs}-${vsm ? 'vsm' : 'depth'}`, {
      label: `shadow-${vs}-${vsm ? 'vsm' : 'depth'}`,
      layout: shadowLayout,
      vertex: { module: shadowModule, entryPoint: vs, buffers: vs === 'vs_main' ? SKIN_VERTEX_BUFFERS : BATCH_VERTEX_BUFFERS },
      fragment: vsm
        ? { module: shadowModule, entryPoint: 'fs_vsm', targets: [{ format: 'rg16float' }] }
        : { module: shadowModule, entryPoint: 'fs_depth', targets: [] },
      primitive: { topology: 'triangle-list', cullMode: 'none', frontFace: 'ccw' },
      depthStencil: vsm ? undefined : depthState(true, 'less'),
    });
    this.shadowInstDepth = await mkShadow('vs_main', false);
    this.shadowInstVsm = await mkShadow('vs_main', true);
    this.shadowBatchDepth = await mkShadow('vs_batch', false);
    this.shadowBatchVsm = await mkShadow('vs_batch', true);

    this.blurPipeline = await this._createPipeline('blur', {
      label: 'blur',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.bglBlur] }),
      vertex: { module: blurModule, entryPoint: 'vs_blur' },
      fragment: { module: blurModule, entryPoint: 'fs_blur', targets: [{ format: 'rg16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    this.postPipeline = await this._createPipeline('post', {
      label: 'post',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.bglPost] }),
      vertex: { module: postModule, entryPoint: 'vs_main' },
      fragment: { module: postModule, entryPoint: 'fs_main', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });

    // Sprites / points / line2 (mirror gl.js state: blend+no depth write for
    // sprites/points, LEQUAL no write for line2).
    this.spritePipeline = await this._createPipeline('sprite', {
      label: 'sprite',
      layout: shadowLayout,
      vertex: { module: passesModule, entryPoint: 'vs_sprite' },
      fragment: { module: passesModule, entryPoint: 'fs_sprite', targets: [{ format: this.format, blend: blendState }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: depthState(false, 'less'),
    });
    this.pointPipeline = await this._createPipeline('point', {
      label: 'point',
      layout: passLayout,
      vertex: { module: passesModule, entryPoint: 'vs_point' },
      fragment: { module: passesModule, entryPoint: 'fs_point', targets: [{ format: this.format, blend: blendState }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: depthState(false, 'less'),
    });
    this.line2Pipeline = await this._createPipeline('line2', {
      label: 'line2',
      layout: passLayout,
      vertex: { module: passesModule, entryPoint: 'vs_line2' },
      fragment: { module: passesModule, entryPoint: 'fs_line2', targets: [{ format: this.format }] },
      primitive: { topology: 'line-list', cullMode: 'none' },
      depthStencil: depthState(false, 'less-equal'),
    });

    this.skyPipeline = await this._createPipeline('sky', {
      label: 'sky',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.bglSky] }),
      vertex: { module: skyModule, entryPoint: 'vs_main' },
      fragment: { module: skyModule, entryPoint: 'fs_main', targets: [{ format: this.format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: depthState(false, 'always'),
    });
    const lineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.bglLine] });
    const lineVertex = { module: lineModule, entryPoint: 'vs_main', buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] };
    const lineFragment = { module: lineModule, entryPoint: 'fs_main', targets: [{ format: this.format }] };
    this.lineDepthPipeline = await this._createPipeline('line-depth', {
      label: 'line-depth', layout: lineLayout, vertex: lineVertex, fragment: lineFragment,
      primitive: { topology: 'line-list', cullMode: 'none' },
      depthStencil: depthState(false, 'less-equal'),
    });
    this.lineNoDepthPipeline = await this._createPipeline('line-nodepth', {
      label: 'line-nodepth', layout: lineLayout, vertex: lineVertex, fragment: lineFragment,
      primitive: { topology: 'line-list', cullMode: 'none' },
    });

    // ---- I37 compute-cull prototype (&cullgpu=1) ----
    if (this.cullGpu) {
      const cullModule = await this._createModule('cull', s['cull.wgsl']);
      this.cullPipeline = device.createComputePipeline({
        label: 'cull',
        layout: 'auto',
        compute: { module: cullModule, entryPoint: 'cs_cull' },
      });
      this.cullParamBuf = buf('cull-params', CULL_PARAMS_WORDS * 4, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      this.cullResultBuf = buf('cull-result', CULL_RESULT_WORDS * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
      this.cullStagingBuf = buf('cull-staging', CULL_RESULT_WORDS * 4, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      this._cullParamBuf8 = new ArrayBuffer(CULL_PARAMS_WORDS * 4);
      this._cullParamF32 = new Float32Array(this._cullParamBuf8);
      this._cullParamU32 = new Uint32Array(this._cullParamBuf8);
      this._cullZero = new Uint8Array(65 * 4);
      this.cullBindGroup = device.createBindGroup({
        label: 'cull',
        layout: this.cullPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.cullParamBuf } },
          { binding: 1, resource: { buffer: this.batchBuf } },
          { binding: 2, resource: { buffer: this.cullResultBuf } },
        ],
      });
    } else {
      this.cullPipeline = null;
      this.cullBindGroup = null;
      if (this.cullParamBuf) { this.cullParamBuf.destroy(); this.cullParamBuf = null; }
      if (this.cullResultBuf) { this.cullResultBuf.destroy(); this.cullResultBuf = null; }
      if (this.cullStagingBuf) { this.cullStagingBuf.destroy(); this.cullStagingBuf = null; }
    }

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

    // 1x1 stand-ins for the shadow / moment arrays before slots allocate.
    this.dummyDepthArray = device.createTexture({ label: 'dummy-shadow', size: [1, 1, 1], format: 'depth24plus', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.dummyDepthArrayView = this.dummyDepthArray.createView({ dimension: '2d-array' });
    this.dummyMomentArray = device.createTexture({ label: 'dummy-moment', size: [1, 1, 1], format: 'rg16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.dummyMomentArrayView = this.dummyMomentArray.createView({ dimension: '2d-array' });
    this.dummyDepth2d = device.createTexture({ label: 'dummy-depth-2d', size: [1, 1], format: 'depth24plus', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.dummyDepth2dView = this.dummyDepth2d.createView();

    this.shadowSamp = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.momentSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.sceneSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.postSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.depthSamp = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.envSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' });
    this.brdfSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.brdfTex = device.createTexture({ label: 'brdf-lut', size: [BRDF_LUT_SIZE, BRDF_LUT_SIZE], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const lut = this.engine.brdfLut();
    if (lut) {
      device.queue.writeTexture({ texture: this.brdfTex }, lut, { bytesPerRow: BRDF_LUT_SIZE * 4 }, [BRDF_LUT_SIZE, BRDF_LUT_SIZE]);
    }
    this.brdfView = this.brdfTex.createView();

    // ---- Bind groups ----
    this.lineBindGroup = device.createBindGroup({
      label: 'line', layout: this.bglLine,
      entries: [{ binding: 0, resource: { buffer: this.lineUniformBuf } }],
    });
    this._frameBgDirty = true;

    // ---- Reset revision gates / caches ----
    this.meshes = [];
    this.meshRevision = -1;
    for (const entry of this.texCache.values()) entry.texture.destroy();
    this.texCache = new Map();
    this.texRevision = -1;
    for (let slot = 0; slot < ENV_SLOTS; slot++) {
      if (this.envCubes[slot]) {
        this.envCubes[slot].texture.destroy();
        this.envCubes[slot] = null;
      }
    }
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
    if (this.depthTex) { this.depthTex.destroy(); this.depthTex = null; this.depthView = null; }
    this._depthW = 0;
    this._depthH = 0;
    for (const t of this.shadowTex) if (t) t.destroy();
    for (const t of this.shadowTexB) if (t) t.destroy();
    for (const t of this.postTex) if (t) t.destroy();
    if (this.sampleDepthTex) this.sampleDepthTex.destroy();
    if (this.sceneCopyTex) this.sceneCopyTex.destroy();
    for (const b of this.skinJointsBuf) if (b) b.destroy();
    for (const b of this.skinWeightsBuf) if (b) b.destroy();
    this.paletteBuf.destroy();
    this.morphBuf.destroy();
    this._resetW36State();
    this.paletteBuf = buf('palette', this._paletteCapVec4 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this.morphBuf = buf('morph-data', this._morphCapVec4 * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    this._frameBgDirty = true;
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
    let maxVerts = 0;
    for (let i = 0; i < count; i++) {
      const data = engine.meshRead(i);
      if (!data || data.indexCount === 0) continue;
      const vbo = device.createBuffer({ label: `mesh-vbo-${i}`, size: data.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(vbo, 0, data.vertices.buffer, data.vertices.byteOffset, data.vertices.byteLength);
      const ibo = device.createBuffer({ label: `mesh-ibo-${i}`, size: data.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ibo, 0, data.indices.buffer, data.indices.byteOffset, data.indices.byteLength);
      meshes[i] = { vbo, ibo, indexCount: data.indexCount };
      const vc = data.vertices.byteLength / VERTEX_STRIDE;
      if (vc > maxVerts) maxVerts = vc;
    }
    if (maxVerts > DUMMY_SKIN_VERTS) console.warn(`bloodstone: mesh vertex count ${maxVerts} exceeds dummy skin buffer`);
    this._maxVerts = Math.min(maxVerts, DUMMY_SKIN_VERTS);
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
    this.spriteBindGroups.clear();
    this._shadowKeyValid = false;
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

  // Skin/morph resource sync (gl.js syncSkinMorph): per-mesh joint/weight
  // vertex buffers keyed to skinRevision/meshRevision, plus the packed
  // morph delta pool keyed to morphRevision/meshRevision.
  syncSkinMorph() {
    const engine = this.engine;
    const device = this.device;
    const skinRev = engine.skinRevision();
    const morphRev = engine.morphRevision();
    const meshRev = engine.meshRevision();
    if (skinRev !== this._skinVboRev || meshRev !== this._skinMeshRev) {
      this._skinVboRev = skinRev;
      this._skinMeshRev = meshRev;
      for (const b of this.skinJointsBuf) if (b) b.destroy();
      for (const b of this.skinWeightsBuf) if (b) b.destroy();
      this.skinJointsBuf = [];
      this.skinWeightsBuf = [];
      for (let m = 0; m < this.meshes.length; m++) {
        if (!this.meshes[m]) continue;
        if (engine.meshSkin(m) < 0) continue;
        const data = engine.meshSkinRead(m);
        if (!data) continue;
        const joints = data.joints instanceof Uint16Array ? data.joints : new Uint16Array(data.joints);
        const weights = data.weights instanceof Float32Array ? data.weights : new Float32Array(data.weights);
        const jb = device.createBuffer({ label: `skin-joints-${m}`, size: Math.max(4, joints.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(jb, 0, joints.buffer, joints.byteOffset, joints.byteLength);
        const wb = device.createBuffer({ label: `skin-weights-${m}`, size: Math.max(4, weights.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(wb, 0, weights.buffer, weights.byteOffset, weights.byteLength);
        this.skinJointsBuf[m] = jb;
        this.skinWeightsBuf[m] = wb;
      }
    }
    if (morphRev !== this._morphRev || meshRev !== this._morphMeshRev) {
      this._morphRev = morphRev;
      this._morphMeshRev = meshRev;
      this._morphBase = [];
      this._morphCnt = [];
      this._morphNv = [];
      let at = 0;
      for (let m = 0; m < this.meshes.length; m++) {
        const cnt = engine.meshMorphCount(m);
        if (cnt <= 0) continue;
        const info = engine.meshInfo(m);
        if (!info) continue;
        const nv = info.vertexCount;
        const rows = cnt * 2;
        if (at + nv * rows > this._morphCapVec4) this._growMorph(at + nv * rows);
        for (let t = 0; t < cnt; t++) {
          const target = engine.meshMorphTarget(m, t);
          const deltas = engine.morphRead(target);
          if (!deltas) continue;
          for (let v = 0; v < nv; v++) {
            const dpos = at + (t * 2 * nv + v) * 4;
            const dnrm = at + ((t * 2 + 1) * nv + v) * 4;
            this._morphF32[dpos] = deltas[v * 6];
            this._morphF32[dpos + 1] = deltas[v * 6 + 1];
            this._morphF32[dpos + 2] = deltas[v * 6 + 2];
            this._morphF32[dnrm] = deltas[v * 6 + 3];
            this._morphF32[dnrm + 1] = deltas[v * 6 + 4];
            this._morphF32[dnrm + 2] = deltas[v * 6 + 5];
          }
        }
        this._morphBase[m] = at;
        this._morphCnt[m] = cnt;
        this._morphNv[m] = nv;
        at += nv * rows;
      }
      this.device.queue.writeBuffer(this.morphBuf, 0, this._morphF32.buffer, 0, Math.max(16, at * 16));
    }
  }

  _growPalette(vec4Count) {
    const cap = Math.max(vec4Count, this._paletteCapVec4 * 2);
    this.paletteBuf.destroy();
    this.paletteBuf = this.device.createBuffer({ label: 'palette', size: cap * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this._paletteF32 = new Float32Array(cap * 4);
    this._paletteCapVec4 = cap;
    this._frameBgDirty = true;
  }

  _growMorph(vec4Count) {
    const cap = Math.max(vec4Count, this._morphCapVec4 * 2);
    this.morphBuf.destroy();
    this.morphBuf = this.device.createBuffer({ label: 'morph-data', size: cap * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this._morphF32 = new Float32Array(cap * 4);
    this._morphCapVec4 = cap;
    this._frameBgDirty = true;
  }

  // Per-frame skin_meta records + palette pool (gl.js _bindSkinMorph reads
  // the same frame words: 21 = skin+1, 22 = entity, 23 = morph mesh+1).
  _buildSkinMeta(frame, instBase, instTotal) {
    const engine = this.engine;
    const meta = this._skinMetaData;
    meta.fill(0);
    const skinCount = engine.skinCount ? engine.skinCount() : 0;
    const skinBase = new Map();
    let palAt = 0;
    let palDirty = false;
    for (let i = 0; i < instTotal; i++) {
      const off = instBase + i * INSTANCE_STRIDE;
      const m0 = i * 16;
      const skin = (frame[off + 21] | 0) - 1;
      const morphMesh = (frame[off + 23] | 0) - 1;
      const ent = frame[off + 22] | 0;
      if (skin >= 0 && skin < skinCount) {
        let base = skinBase.get(skin);
        if (base === undefined) {
          const info = engine.skinInfo(skin);
          const pal = info && info.used ? engine.skinPalette(skin) : null;
          const joints = info ? (info.jointCount | 0) : 0;
          if (pal && joints > 0 && pal.length >= joints * 16) {
            if (palAt + joints * 4 > this._paletteCapVec4) this._growPalette(palAt + joints * 4);
            base = palAt;
            palAt += joints * 4;
            this._paletteF32.set(pal.length > joints * 16 ? pal.subarray(0, joints * 16) : pal.subarray(0, joints * 16), base * 4);
            skinBase.set(skin, base);
            palDirty = true;
          } else {
            base = -1;
          }
        }
        if (base >= 0) {
          meta[m0] = base;
          meta[m0 + 12] = 1;
        }
      }
      if (morphMesh >= 0 && (this._morphCnt[morphMesh] | 0) > 0) {
        meta[m0 + 1] = this._morphBase[morphMesh];
        meta[m0 + 2] = this._morphCnt[morphMesh];
        meta[m0 + 3] = this._morphNv[morphMesh];
        const w = engine.entityMorphWeights(ent);
        if (w) {
          // Zero-copy view: consume immediately (SPEC 6.5).
          this._weightF32.set(w.length >= 8 ? w.subarray(0, 8) : w);
          for (let t = 0; t < 8; t++) meta[m0 + 4 + t] = this._weightBits[t];
        }
      }
    }
    this.device.queue.writeBuffer(this.skinMetaBuf, 0, meta.buffer, 0, Math.max(64, instTotal * 64));
    if (palDirty) {
      this.device.queue.writeBuffer(this.paletteBuf, 0, this._paletteF32.buffer, 0, Math.max(16, palAt * 16));
      this.paletteUploads += skinBase.size;
    }
  }

  _ensureDepth(width, height) {
    if (this.depthTex && this._depthW === width && this._depthH === height) return;
    if (this.depthTex) this.depthTex.destroy();
    this.depthTex = this.device.createTexture({
      label: 'scene-depth', size: [width, height], format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this.depthView = this.depthTex.createView();
    this._depthW = width;
    this._depthH = height;
    this._postBgDirty = true;
    this._shadowBgDirty = true;
  }

  // postTex[0] doubles as the linear scene target when the post chain or the
  // transmission copy is active (gl.js _ensurePost + sceneFbo=postFbo[0]).
  _ensurePost(w, h) {
    if (this.postW === w && this.postH === h && this.postTex[0]) return;
    const device = this.device;
    for (let i = 0; i < 2; i++) {
      if (this.postTex[i]) this.postTex[i].destroy();
      this.postTex[i] = device.createTexture({
        label: `post-${i}`, size: [w, h], format: this.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      });
      this.postViews[i] = this.postTex[i].createView();
    }
    if (this.sampleDepthTex) this.sampleDepthTex.destroy();
    this.sampleDepthTex = device.createTexture({
      label: 'sample-depth', size: [w, h], format: 'depth24plus',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.sampleDepthView = this.sampleDepthTex.createView();
    this.postW = w;
    this.postH = h;
    this._postBgDirty = true;
    this._shadowBgDirty = true; // scene color fallback is postTex-independent; safe
  }

  _ensureSceneCopy(w, h) {
    if (this.sceneCopyTex && this._sceneCopyW === w && this._sceneCopyH === h) return;
    if (this.sceneCopyTex) this.sceneCopyTex.destroy();
    this.sceneCopyTex = this.device.createTexture({
      label: 'scene-copy', size: [w, h], format: this.format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.sceneCopyView = this.sceneCopyTex.createView();
    this._sceneCopyW = w;
    this._sceneCopyH = h;
    this._shadowBgDirty = true;
  }

  // gl.js _ensureShadowSlot: depth24plus 2D-array per depth slot; an RG16F
  // ping-pong pair for VSM.
  _ensureShadowSlot(slot, type) {
    const size = type === 1 ? POINT_SHADOW_SIZE : SHADOW_SIZE;
    const layers = type === 1 ? SHADOW_FACES : (type === 2 ? CSM_FACES : 1);
    const cur = this._shadowAlloc[slot];
    if (cur && cur.size === size && cur.layers === layers && cur.type === type) return;
    if (this.shadowTex[slot]) this.shadowTex[slot].destroy();
    if (this.shadowTexB[slot]) this.shadowTexB[slot].destroy();
    this.shadowTex[slot] = null;
    this.shadowTexB[slot] = null;
    this.shadowViews[slot] = null;
    this.shadowLayerViews[slot] = null;
    this.shadowMomentViews[slot] = null;
    const device = this.device;
    if (type === 3) {
      const mk = () => {
        const t = device.createTexture({
          label: `shadow-vsm-${slot}`, size: [size, size, 1], format: 'rg16float', arrayLayerCount: 1,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        return [t, t.createView({ dimension: '2d-array' }), t.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 1 })];
      };
      const [ta, tav, tal0] = mk();
      const [tb, tbv, tbl0] = mk();
      this.shadowTex[slot] = ta;
      this.shadowMomentViews[slot] = tav;
      this.shadowViews[slot] = tal0;
      this.shadowTexB[slot] = tb;
      if (!this.shadowMomentViewsB) this.shadowMomentViewsB = [null, null, null, null];
      if (!this.shadowViewsB) this.shadowViewsB = [null, null, null, null];
      this.shadowMomentViewsB[slot] = tbv;
      this.shadowViewsB[slot] = tbl0;
      if (!this.shadowLayerViews[slot]) this.shadowLayerViews[slot] = [];
      this.shadowLayerViews[slot][0] = tal0;
    } else {
      const t = device.createTexture({
        label: `shadow-depth-${slot}`, size: [size, size, layers], format: 'depth24plus', arrayLayerCount: layers,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.shadowTex[slot] = t;
      this.shadowViews[slot] = t.createView({ dimension: '2d-array' });
      this.shadowLayerViews[slot] = [];
      for (let f = 0; f < layers; f++) {
        this.shadowLayerViews[slot][f] = t.createView({ dimension: '2d-array', baseArrayLayer: f, arrayLayerCount: 1 });
      }
    }
    this._shadowAlloc[slot] = { size, layers, type };
    this._shadowKeyValid = false;
    this._shadowBgDirty = true;
  }

  _ensureFrameBindGroup() {
    if (!this._frameBgDirty && this.frameBindGroup) return this.frameBindGroup;
    const device = this.device;
    this.frameBindGroup = device.createBindGroup({
      label: 'frame', layout: this.bglFrame,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: { buffer: this.instanceBuf } },
        { binding: 2, resource: { buffer: this.materialBuf } },
        { binding: 3, resource: { buffer: this.batchBuf } },
        { binding: 4, resource: { buffer: this.drawInfoBuf, size: 16 } },
        { binding: 5, resource: { buffer: this.shadowPassBuf, size: 80 } },
        { binding: 6, resource: { buffer: this.spriteBuf, size: SPRITE_WORDS * 4 } },
        { binding: 7, resource: { buffer: this.pointBuf } },
        { binding: 8, resource: { buffer: this.line2Buf } },
        { binding: 9, resource: { buffer: this.skinMetaBuf } },
        { binding: 10, resource: { buffer: this.paletteBuf } },
        { binding: 11, resource: { buffer: this.morphBuf } },
      ],
    });
    this._frameBgDirty = false;
    return this.frameBindGroup;
  }

  _ensureShadowBindGroups() {
    if (!this._shadowBgDirty && this.shadowBindGroups) return this.shadowBindGroups;
    const device = this.device;
    const depthViews = [];
    const momentViews = [];
    for (let s = 0; s < MAX_SHADOWS; s++) {
      const alloc = this._shadowAlloc[s];
      depthViews.push(!alloc || alloc.type === 3 ? this.dummyDepthArrayView : this.shadowViews[s]);
      momentViews.push(alloc && alloc.type === 3 ? this.shadowMomentViews[s] : this.dummyMomentArrayView);
    }
    const mk = (sceneView) => {
      const entries = [];
      for (let s = 0; s < MAX_SHADOWS; s++) entries.push({ binding: s, resource: depthViews[s] });
      for (let s = 0; s < MAX_SHADOWS; s++) entries.push({ binding: 4 + s, resource: momentViews[s] });
      entries.push({ binding: 8, resource: sceneView });
      entries.push({ binding: 9, resource: this.shadowSamp });
      entries.push({ binding: 10, resource: this.momentSamp });
      entries.push({ binding: 11, resource: this.sceneSamp });
      return device.createBindGroup({ label: 'shadow', layout: this.bglShadow, entries });
    };
    this.shadowBindGroups = [mk(this.whiteView), mk(this.sceneCopyView || this.whiteView)];
    this._shadowBgDirty = false;
    return this.shadowBindGroups;
  }

  _ensurePostBindGroups() {
    if (!this._postBgDirty && this.postBindGroups) return this.postBindGroups;
    const device = this.device;
    const depthView = this.sampleDepthView || this.dummyDepth2dView;
    const mk = (srcView) => device.createBindGroup({
      label: 'post', layout: this.bglPost,
      entries: [
        { binding: 0, resource: { buffer: this.postUniformBuf, size: 80 } },
        { binding: 1, resource: srcView },
        { binding: 2, resource: this.postSamp },
        { binding: 3, resource: depthView },
        { binding: 4, resource: this.depthSamp },
      ],
    });
    this.postBindGroups = [mk(this.postViews[0]), mk(this.postViews[1])];
    this.presentBindGroup = mk(this.postViews[0]);
    this._postBgDirty = false;
    return this.postBindGroups;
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

  _spriteBindGroup(texId) {
    const cached = this.spriteBindGroups.get(texId);
    if (cached) return cached;
    const entry = texId > 0 ? this.texCache.get(texId) : null;
    const albedoView = entry ? entry.view : this.whiteView;
    const albedoSamp = entry ? entry.sampler : this.whiteSamp;
    const entries = [
      { binding: 0, resource: albedoView },
      { binding: 1, resource: this.whiteView },
      { binding: 2, resource: this.whiteView },
      { binding: 3, resource: this.whiteView },
      { binding: 4, resource: this.whiteView },
      { binding: 5, resource: albedoSamp },
      { binding: 6, resource: this.whiteSamp },
      { binding: 7, resource: this.whiteSamp },
      { binding: 8, resource: this.whiteSamp },
      { binding: 9, resource: this.whiteSamp },
      { binding: 10, resource: this.dummyCubeView },
      { binding: 11, resource: this.envSamp },
      { binding: 12, resource: this.brdfView },
      { binding: 13, resource: this.brdfSamp },
    ];
    const group = this.device.createBindGroup({ label: `sprite-${texId}`, layout: this.bglMat, entries });
    this.spriteBindGroups.set(texId, group);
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

  _packFrame(frame, width, height, counts, linearOut) {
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

    let dirCount = 0, pointL = 0, spotCount = 0, hemiCount = 0;
    for (let i = 0; i < lightTotal; i++) {
      const off = lightBase + i * LIGHT_STRIDE;
      const kind = frame[off] | 0;
      const slot = frame[off + 16] | 0;
      const slotW = slot >= 0 ? slot + 1 : 0;
      if (kind === 0 && dirCount < 4) {
        const k = dirCount++;
        set4(FW.dir_direction + k * 4, frame[off + 6], frame[off + 7], frame[off + 8], slotW);
        set4(FW.dir_color + k * 4, frame[off + 9], frame[off + 10], frame[off + 11], frame[off + 12]);
      } else if (kind === 1 && pointL < 8) {
        const k = pointL++;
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
    set4(FW.point_count, pointL, 0, 0, 0);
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
    // gl.js _drawSpritesPointsLines: u_point_scale = height / (2 tan(fov/2)).
    set4(FW.point_scale, height / (2 * Math.tan(camFov * 0.5)), 0, 0, 0);

    set4(FW.viewport, width, height, 0, 0);
    set4(FW.linear_out, linearOut ? 1 : 0, 0, 0, 0);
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
    return { camFov, fx, fy, fz };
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

  _shadowKeyMatches(frame, shadowCount) {
    return this._shadowKeyValid && shadowCount === this._skShadowCount &&
      frame[87] === this._skH0 && frame[88] === this._skH1 &&
      frame[89] === this._skH2 && frame[90] === this._skH3;
  }

  _cacheShadowKey(frame, shadowCount) {
    this._shadowKeyValid = true;
    this._skShadowCount = shadowCount;
    this._skH0 = frame[87];
    this._skH1 = frame[88];
    this._skH2 = frame[89];
    this._skH3 = frame[90];
  }

  // gl.js shadow light loop: depth-array layers or VSM rg16f moments with a
  // separable 5-tap blur (texA -> texB horizontal, texB -> texA vertical).
  // WebGPU has no polygon offset, so shadow.wgsl fs_depth biases
  // z + 1.5 * slope + 2 * DEPTH_MIN_RES in the fragment (GL polygonOffset
  // (1.5, 2.0) factor/units, identical constants).
  renderShadowPasses(encoder, frame, counts, envView, draws) {
    const { shadowBase, shadowTotal, instBase, instTotal, matBase, matTotal } = counts;
    if (shadowTotal <= 0) return;
    if (this._shadowKeyMatches(frame, shadowTotal)) {
      this.shadowSkips += 1;
      return;
    }
    const device = this.device;
    const types = [];
    for (let s = 0; s < shadowTotal; s++) {
      const type = frame[shadowBase + s * SHADOW_STRIDE + 5] | 0;
      types.push(type);
      this._ensureShadowSlot(s, type);
    }
    const SW = DRAW_SLOT_STRIDE / 4;
    const pd = this._shadowPassData;
    pd.fill(0);
    for (let s = 0; s < shadowTotal; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      const faces = types[s] === 1 ? SHADOW_FACES : (types[s] === 2 ? CSM_FACES : 1);
      for (let f = 0; f < faces; f++) {
        pd.set(frame.subarray(soff + 8 + f * 16, soff + 24 + f * 16), (s * SHADOW_FACES + f) * SW);
      }
    }
    device.queue.writeBuffer(this.shadowPassBuf, 0, pd.buffer, pd.byteOffset, shadowTotal * SHADOW_FACES * DRAW_SLOT_STRIDE);
    const fbg = this._ensureFrameBindGroup();
    this.shadowPasses += 1;
    draws.shadowPass = 1;

    for (let s = 0; s < shadowTotal; s++) {
      const isVsm = types[s] === 3;
      const faces = types[s] === 1 ? SHADOW_FACES : (types[s] === 2 ? CSM_FACES : 1);
      const ssize = types[s] === 1 ? POINT_SHADOW_SIZE : SHADOW_SIZE;
      for (let f = 0; f < faces; f++) {
        const dyn = (s * SHADOW_FACES + f) * DRAW_SLOT_STRIDE;
        const desc = isVsm
          ? { colorAttachments: [{ view: this.shadowViews[s], clearValue: { r: 1, g: 1, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }] }
          : { colorAttachments: [], depthStencilAttachment: { view: this.shadowLayerViews[s][f], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } };
        const pass = encoder.beginRenderPass(desc);
        let boundMat = -2;
        for (let i = 0; i < instTotal; i++) {
          const off = instBase + i * INSTANCE_STRIDE;
          if ((frame[off + 19] | 0) === 0) continue;
          const meshIdx = frame[off + 17] | 0;
          const mesh = this.meshes[meshIdx];
          if (!mesh) continue;
          const matIdx = this._clampMat(frame[off + 16] | 0, matTotal);
          pass.setPipeline(isVsm ? this.shadowInstVsm : this.shadowInstDepth);
          pass.setBindGroup(0, fbg, [i * DRAW_SLOT_STRIDE, dyn, 0]);
          if (matIdx !== boundMat) {
            pass.setBindGroup(1, this._materialBindGroup(frame, matBase, matIdx, envView));
            boundMat = matIdx;
          }
          pass.setVertexBuffer(0, mesh.vbo);
          pass.setVertexBuffer(1, this.skinJointsBuf[meshIdx] || this.dummyJoints);
          pass.setVertexBuffer(2, this.skinWeightsBuf[meshIdx] || this.dummyWeights);
          pass.setIndexBuffer(mesh.ibo, 'uint32');
          pass.drawIndexed(mesh.indexCount);
          draws.shadowDraws += 1;
        }
        for (let b = 0; b < this.batchDescs.length; b++) {
          const d = this.batchDescs[b];
          if (!d.cast) continue;
          const mesh = this.meshes[d.mesh];
          if (!mesh || d.count <= 0) continue;
          const matIdx = this._clampMat(d.mat, matTotal);
          pass.setPipeline(isVsm ? this.shadowBatchVsm : this.shadowBatchDepth);
          pass.setBindGroup(0, fbg, [(instTotal + b) * DRAW_SLOT_STRIDE, dyn, 0]);
          if (matIdx !== boundMat) {
            pass.setBindGroup(1, this._materialBindGroup(frame, matBase, matIdx, envView));
            boundMat = matIdx;
          }
          pass.setVertexBuffer(0, mesh.vbo);
          pass.setIndexBuffer(mesh.ibo, 'uint32');
          pass.drawIndexed(mesh.indexCount, d.count);
          draws.shadowDraws += 1;
        }
        pass.end();
      }
      if (isVsm) {
        // gl.js blur: u_texel = 1/SHADOW_SIZE both passes, dirs (1,0) then (0,1).
        const bd = this._blurData;
        bd.fill(0);
        bd[0] = 1; bd[4] = 1 / ssize; bd[5] = 1 / ssize;
        bd[SW + 1] = 1; bd[SW + 4] = 1 / ssize; bd[SW + 5] = 1 / ssize;
        device.queue.writeBuffer(this.blurUniformBuf, 0, bd.buffer, bd.byteOffset, 2 * DRAW_SLOT_STRIDE);
        const mkBlurBg = (srcArrayView) => device.createBindGroup({
          label: 'blur', layout: this.bglBlur,
          entries: [
            { binding: 0, resource: srcArrayView },
            { binding: 1, resource: this.momentSamp },
            { binding: 2, resource: { buffer: this.blurUniformBuf, size: 32 } },
          ],
        });
        const bgA = mkBlurBg(this.shadowMomentViews[s]);
        const bgB = mkBlurBg(this.shadowMomentViewsB[s]);
        let p = encoder.beginRenderPass({ colorAttachments: [{ view: this.shadowViewsB[s], loadOp: 'load', storeOp: 'store' }] });
        p.setPipeline(this.blurPipeline);
        p.setBindGroup(0, bgA, [0]);
        p.draw(3);
        p.end();
        p = encoder.beginRenderPass({ colorAttachments: [{ view: this.shadowViews[s], loadOp: 'load', storeOp: 'store' }] });
        p.setPipeline(this.blurPipeline);
        p.setBindGroup(0, bgB, [DRAW_SLOT_STRIDE]);
        p.draw(3);
        p.end();
      }
    }
    this._cacheShadowKey(frame, shadowTotal);
  }

  // gl.js _drawSpritesPointsLines data prep: camera-basis billboard slots,
  // back-to-front sorted; points/line2 records are raw word slices.
  _uploadSpritesPointsLines(frame, fx, fy, fz, fov, width, height) {
    const eye = [frame[8], frame[9], frame[10]];
    const fl = Math.hypot(fx, fy, fz) || 1;
    const fwd = [fx / fl, fy / fl, fz / fl];
    const upRef = Math.abs(fwd[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
    const right = [
      fwd[1] * upRef[2] - fwd[2] * upRef[1],
      fwd[2] * upRef[0] - fwd[0] * upRef[2],
      fwd[0] * upRef[1] - fwd[1] * upRef[0],
    ];
    const rl = Math.hypot(right[0], right[1], right[2]) || 1;
    right[0] /= rl; right[1] /= rl; right[2] /= rl;
    const up = [
      right[1] * fwd[2] - right[2] * fwd[1],
      right[2] * fwd[0] - right[0] * fwd[2],
      right[0] * fwd[1] - right[1] * fwd[0],
    ];
    const depthOf = (x, y, z) => (x - eye[0]) * fwd[0] + (y - eye[1]) * fwd[1] + (z - eye[2]) * fwd[2];

    const SW = DRAW_SLOT_STRIDE / 4;
    const sprBase = frame[108] | 0;
    const sprCount = Math.min(frame[109] | 0, MAX_SPRITES);
    const list = [];
    for (let i = 0; i < sprCount; i++) {
      const b = sprBase + i * 10;
      list.push({
        x: frame[b], y: frame[b + 1], z: frame[b + 2], d: depthOf(frame[b], frame[b + 1], frame[b + 2]),
        i, tex: frame[b + 9] | 0,
      });
    }
    list.sort((a, b) => b.d - a.d);
    const sd = this._spriteData;
    for (let slot = 0; slot < list.length; slot++) {
      const sp = list[slot];
      const b = sprBase + sp.i * 10;
      const o = slot * SW;
      sd[o] = frame[b]; sd[o + 1] = frame[b + 1]; sd[o + 2] = frame[b + 2];
      sd[o + 4] = frame[b + 3]; sd[o + 5] = frame[b + 4];
      sd[o + 8] = frame[b + 5]; sd[o + 9] = frame[b + 6]; sd[o + 10] = frame[b + 7]; sd[o + 11] = frame[b + 8];
      let has = 0;
      if (sp.tex > 0) {
        const entry = this.texCache.get(sp.tex);
        if (entry) has = 1;
      }
      sd[o + 12] = has;
      sd[o + 16] = right[0]; sd[o + 17] = right[1]; sd[o + 18] = right[2];
      sd[o + 20] = up[0]; sd[o + 21] = up[1]; sd[o + 22] = up[2];
      sp.slot = slot;
    }
    if (list.length > 0) {
      this.device.queue.writeBuffer(this.spriteBuf, 0, sd.buffer, sd.byteOffset, list.length * DRAW_SLOT_STRIDE);
    }

    const ptBase = frame[110] | 0;
    const ptCount = Math.min(frame[111] | 0, MAX_POINTS);
    if (ptCount > 0) {
      this.device.queue.writeBuffer(this.pointBuf, 0, frame.buffer, frame.byteOffset + ptBase * 4, ptCount * 5 * 4);
    }
    const lnBase = frame[112] | 0;
    const lnCount = Math.min(frame[113] | 0, MAX_LINES2);
    if (lnCount > 0) {
      this.device.queue.writeBuffer(this.line2Buf, 0, frame.buffer, frame.byteOffset + lnBase * 4, lnCount * 4 * 4);
    }
    return { sprites: list, ptCount, lnCount };
  }

  _drawSpritesPointsLines(pass, fbg, passInfo, draws) {
    const { sprites, ptCount, lnCount } = passInfo;
    for (const sp of sprites) {
      pass.setPipeline(this.spritePipeline);
      pass.setBindGroup(0, fbg, [0, 0, sp.slot * DRAW_SLOT_STRIDE]);
      pass.setBindGroup(1, this._spriteBindGroup(sp.tex));
      pass.draw(6);
      draws.sceneDraws += 1;
      draws.transparentDraws += 1;
    }
    if (ptCount > 0) {
      pass.setPipeline(this.pointPipeline);
      pass.setBindGroup(0, fbg, [0, 0, 0]);
      pass.draw(6, ptCount);
      draws.sceneDraws += 1;
      draws.transparentDraws += 1;
    }
    if (lnCount > 0) {
      pass.setPipeline(this.line2Pipeline);
      pass.setBindGroup(0, fbg, [0, 0, 0]);
      pass.draw(lnCount);
      draws.lineDraws += 1;
    }
  }

  // gl.js _runPost: ping-pong postTex[0/1]; last op writes the default FBO.
  _runPost(encoder, canvasView, frame, postBase, postCount, w, h) {
    const f32 = this._postUniformF32;
    const i32 = this._postUniformI32;
    const SW = DRAW_SLOT_STRIDE / 4;
    for (let i = 0; i < postCount; i++) {
      const b = postBase + i * 8;
      const o = i * SW;
      i32[o] = frame[b] | 0;
      i32[o + 1] = frame[b + 1] | 0;
      f32[o + 4] = frame[b + 2]; f32[o + 5] = frame[b + 3]; f32[o + 6] = frame[b + 4]; f32[o + 7] = frame[b + 5];
      f32[o + 8] = frame[b + 6]; f32[o + 9] = frame[b + 7];
      f32[o + 12] = 1 / w; f32[o + 13] = 1 / h;
      f32[o + 16] = w; f32[o + 17] = h;
    }
    this.device.queue.writeBuffer(this.postUniformBuf, 0, this._postUniformBuf8, 0, postCount * DRAW_SLOT_STRIDE);
    const bgs = this._ensurePostBindGroups();
    let srcIdx = 0;
    for (let i = 0; i < postCount; i++) {
      const last = i === postCount - 1;
      const dstIdx = 1 - (i % 2);
      const dstView = last ? canvasView : this.postViews[dstIdx];
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: dstView, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(this.postPipeline);
      pass.setBindGroup(0, bgs[srcIdx], [i * DRAW_SLOT_STRIDE]);
      pass.draw(3);
      pass.end();
      if (!last) srcIdx = dstIdx;
    }
  }

  // gl.js _presentLinearTonemap: op 0 / mode 0 / p0 = (1, 2.2, 1, 0) over postTex[0].
  _presentTonemap(encoder, canvasView, w, h) {
    const f32 = this._postUniformF32;
    const i32 = this._postUniformI32;
    i32[0] = 0; i32[1] = 0;
    f32[4] = 1.0; f32[5] = 2.2; f32[6] = 1.0; f32[7] = 0.0;
    f32[8] = 0; f32[9] = 0; f32[10] = 0; f32[11] = 0;
    f32[12] = 1 / w; f32[13] = 1 / h;
    f32[16] = w; f32[17] = h;
    this.device.queue.writeBuffer(this.postUniformBuf, 0, this._postUniformBuf8, 0, DRAW_SLOT_STRIDE);
    const bgs = this._ensurePostBindGroups();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: canvasView, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
    });
    pass.setPipeline(this.postPipeline);
    pass.setBindGroup(0, this.presentBindGroup || bgs[0], [0]);
    pass.draw(3);
    pass.end();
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
    this.syncSkinMorph();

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
    let opaqueCount = frame[80] | 0;
    if (opaqueCount < 0) opaqueCount = 0;
    if (opaqueCount > instTotal) opaqueCount = instTotal;
    let transCount = frame[92] | 0;
    if (transCount < 0) transCount = 0;
    if (opaqueCount + transCount > instTotal) transCount = instTotal - opaqueCount;
    const transStart = opaqueCount;
    const transEnd = opaqueCount + transCount;
    const hasTrans = transCount > 0 && viewMode === 0;
    const postCount = Math.min(frame[117] | 0, MAX_POST_OPS);
    const postBase = frame[116] | 0;
    const postActive = postCount > 0 && viewMode === 0;

    this.syncBatches(frame);
    this._uploadMaterials(frame, matBase, matTotal);
    if (instTotal > 0) {
      device.queue.writeBuffer(this.instanceBuf, 0, frame.buffer, frame.byteOffset + instBase * 4, instTotal * INSTANCE_STRIDE * 4);
    }
    this._buildSkinMeta(frame, instBase, instTotal);
    const counts = { lightBase, lightTotal, matBase, matTotal, instBase, instTotal, shadowBase, shadowTotal, batchMatCount, viewMode, envActive, bgMode };
    const cam = this._packFrame(frame, width, height, counts, (postActive || hasTrans) ? 1 : 0);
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
    const canvasView = texture.createView();
    const encoder = device.createCommandEncoder();
    const draws = { shadowPass: 0, shadowDraws: 0, opaqueDraws: 0, transparentDraws: 0, sceneDraws: 0, lineDraws: 0, skyDraws: 0 };

    // I37: compute-cull prototype pass (no-op unless &cullgpu=1). Draw submit
    // itself is unchanged; the pass validates GPU vs CPU cull semantics.
    const cullChecked = this._runCullPass(encoder, frame);

    // gl.js: sceneFbo = postFbo[0] whenever postActive || hasTrans (the
    // transmission copy needs a COPY_SRC color surface). Targets must exist
    // before the shadow bind groups resolve their scene-color fallback.
    const offscreen = postActive || hasTrans;
    if (offscreen) this._ensurePost(width, height);
    if (hasTrans) this._ensureSceneCopy(width, height);

    this.renderShadowPasses(encoder, frame, counts, envView, draws);
    const shadowBgs = this._ensureShadowBindGroups();
    const passInfo = this._uploadSpritesPointsLines(frame, cam.fx, cam.fy, cam.fz, cam.camFov, width, height);

    const sceneView = offscreen ? this.postViews[0] : canvasView;
    const fbg = this._ensureFrameBindGroup();

    const drawInstance = (pass, i, transparentPass, sbg) => {
      const off = instBase + i * INSTANCE_STRIDE;
      const meshIdx = frame[off + 17] | 0;
      const mesh = this.meshes[meshIdx];
      if (!mesh) return;
      const matIdx = this._clampMat(frame[off + 16] | 0, matTotal);
      const flags = flagsOf(matIdx);
      pass.setPipeline(this.mainPipelines[this._pipelineIndex(flags)]);
      pass.setBindGroup(0, fbg, [i * DRAW_SLOT_STRIDE, 0, 0]);
      pass.setBindGroup(1, this._materialBindGroup(frame, matBase, matIdx, envView));
      pass.setBindGroup(2, sbg);
      pass.setVertexBuffer(0, mesh.vbo);
      pass.setVertexBuffer(1, this.skinJointsBuf[meshIdx] || this.dummyJoints);
      pass.setVertexBuffer(2, this.skinWeightsBuf[meshIdx] || this.dummyWeights);
      pass.setIndexBuffer(mesh.ibo, 'uint32');
      pass.drawIndexed(mesh.indexCount);
      draws.sceneDraws += 1;
      if (transparentPass) draws.transparentDraws += 1; else draws.opaqueDraws += 1;
    };
    const drawBatches = (pass, sbg) => {
      for (let b = 0; b < this.batchDescs.length; b++) {
        const d = this.batchDescs[b];
        const mesh = this.meshes[d.mesh];
        if (!mesh || d.count <= 0) continue;
        const matIdx = this._clampMat(d.mat, matTotal);
        const flags = flagsOf(matIdx);
        const blend = (flags & MAT_FLAG_ALPHA_BLEND) !== 0 && (flags & MAT_FLAG_ALPHA_MASK) === 0;
        pass.setPipeline(this.batchPipelines[this._pipelineIndex(flags)]);
        pass.setBindGroup(0, fbg, [(instTotal + b) * DRAW_SLOT_STRIDE, 0, 0]);
        pass.setBindGroup(1, this._materialBindGroup(frame, matBase, matIdx, envView));
        pass.setBindGroup(2, sbg);
        pass.setVertexBuffer(0, mesh.vbo);
        pass.setIndexBuffer(mesh.ibo, 'uint32');
        pass.drawIndexed(mesh.indexCount, d.count);
        draws.sceneDraws += 1;
        if (blend) draws.transparentDraws += 1; else draws.opaqueDraws += 1;
      }
    };
    const drawSelection = (pass) => {
      if (selection < 0 || !this._buildSelectionLines(selection, this._selectionBuf)) return;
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
    };

    const scenePassDesc = {
      colorAttachments: [{ view: sceneView, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    };
    let pass = encoder.beginRenderPass(scenePassDesc);
    pass.setPipeline(this.skyPipeline);
    pass.setBindGroup(0, this._skyBindGroupFor(envView));
    pass.draw(3);
    draws.skyDraws = 1;
    for (let i = 0; i < transStart; i++) drawInstance(pass, i, false, shadowBgs[0]);

    if (hasTrans) {
      pass.end();
      // gl.js _copySceneColor + depth sample for post SSAO/DOF (always copied
      // so the post bind group stays valid even when post starts later).
      encoder.copyTextureToTexture(
        { texture: this.postTex[0] }, { texture: this.sceneCopyTex }, [width, height, 1]);
      encoder.copyTextureToTexture(
        { texture: this.depthTex }, { texture: this.sampleDepthTex }, [width, height, 1]);
      pass = encoder.beginRenderPass({
        colorAttachments: [{ view: this.postViews[0], loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: { view: this.depthView, depthLoadOp: 'load', depthStoreOp: 'store' },
      });
      for (let i = transStart; i < transEnd; i++) drawInstance(pass, i, false, shadowBgs[1]);
      for (let i = transEnd; i < instTotal; i++) drawInstance(pass, i, true, shadowBgs[1]);
    } else {
      for (let i = opaqueCount; i < instTotal; i++) drawInstance(pass, i, true, shadowBgs[0]);
    }

    drawBatches(pass, hasTrans ? shadowBgs[1] : shadowBgs[0]);
    this._drawSpritesPointsLines(pass, fbg, passInfo, draws);
    drawSelection(pass);
    pass.end();

    if (postActive) {
      this._runPost(encoder, canvasView, frame, postBase, postCount, width, height);
    } else if (hasTrans) {
      this._presentTonemap(encoder, canvasView, width, height);
    }

    device.queue.submit([encoder.finish()]);
    this.lastDraws = draws;
    if (cullChecked) {
      try {
        this._cullVerify(frame, width, height);
      } catch (err) {
        this._cullPending = false;
        console.warn('[cullgpu] verification failed:', err);
      }
    }
  }

  // ---- I37 compute-cull prototype (engine/cull.blood + shaders/wgsl/cull.wgsl) ----

  // Packs the CullParams uniform from the frame packet: vp words 32..47, the
  // per-batch pool start/count from the batch descriptors (frame 104..105 /
  // 106..107) and the per-batch mesh AABBs (engine meshInfo, mesh-revision
  // cached). Returns { batchN, maxCount } or null when the pass must be
  // skipped (no batches / mesh info unavailable).
  _packCullParams(frame) {
    const descs = this.batchDescs;
    const batchN = Math.min(descs.length, MAX_BATCH_DESCS);
    const poolTotal = Math.min(frame[107] | 0, MAX_BATCH_MATS);
    if (batchN <= 0 || poolTotal <= 0) return null;
    const meshRev = this.engine.meshRevision();
    if (meshRev !== this._cullBoundsRev) {
      this._cullBoundsCache.clear();
      this._cullBoundsRev = meshRev;
    }
    const f = this._cullParamF32;
    const u = this._cullParamU32;
    f.fill(0);
    f.set(frame.subarray(32, 48), 0);
    u[16] = MAX_BATCH_MATS;
    u[17] = batchN;
    u[18] = CULL_CHUNK;
    let maxCount = 0;
    for (let i = 0; i < batchN; i++) {
      const d = descs[i];
      let info = this._cullBoundsCache.get(d.mesh);
      if (info === undefined) {
        info = this.engine.meshInfo(d.mesh) || null;
        this._cullBoundsCache.set(d.mesh, info);
      }
      if (!info) return null; // mesh vanished mid-frame: skip the prototype pass
      const start = Math.max(0, d.off | 0);
      let count = Math.max(0, d.count | 0);
      if (start + count > poolTotal) count = Math.max(0, poolTotal - start);
      const bo = 20 + i * 8;
      f[bo] = info.min[0]; f[bo + 1] = info.min[1]; f[bo + 2] = info.min[2];
      f[bo + 4] = info.max[0]; f[bo + 5] = info.max[1]; f[bo + 6] = info.max[2];
      u[532 + i * 4] = start;
      u[532 + i * 4 + 1] = count;
      if (count > maxCount) maxCount = count;
    }
    if (maxCount <= 0) return null;
    return { batchN, maxCount };
  }

  // Records the compute pass into the frame encoder. When a check is due
  // (>=1s since the last, none pending, engine cull off so the pool is the
  // full un-compacted one), also records the result -> staging copy and
  // returns true so render() runs _cullVerify after submit.
  _runCullPass(encoder, frame) {
    if (!this.cullGpu || !this.cullPipeline) return false;
    const packed = this._packCullParams(frame);
    if (!packed) return false;
    const device = this.device;
    device.queue.writeBuffer(this.cullParamBuf, 0, this._cullParamBuf8, 0, CULL_PARAMS_WORDS * 4);
    device.queue.writeBuffer(this.cullResultBuf, MAX_BATCH_MATS * 4, this._cullZero, 0, 65 * 4);
    const pass = encoder.beginComputePass({ label: 'cull' });
    pass.setPipeline(this.cullPipeline);
    pass.setBindGroup(0, this.cullBindGroup);
    pass.dispatchWorkgroups(Math.ceil(packed.maxCount / CULL_CHUNK), packed.batchN, 1);
    pass.end();
    if (this._cullPending) return false;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this._cullLastCheck < CULL_CHECK_INTERVAL_MS) return false;
    if ((this.engine.cullStats()[0] | 0) !== 0) return false; // engine already culls
    encoder.copyBufferToBuffer(this.cullResultBuf, 0, this.cullStagingBuf, 0, CULL_RESULT_WORDS * 4);
    this._cullPending = true;
    this._cullLastCheck = now;
    return true;
  }

  // Byte-equality check against the engine CPU cull for this exact frame:
  // snapshot the mode-0 pool from the live frame view, toggle the engine to
  // cull mode 1, rebuild, and derive per-instance visibility from the
  // compacted stream (word identity, instance-index order). GPU results are
  // compared on the async map; the engine mode is restored synchronously.
  _cullVerify(frame, width, height) {
    const engine = this.engine;
    const C = MAX_BATCH_MATS;
    const poolTotal = Math.min(frame[107] | 0, C);
    const matOff = frame[106] | 0;
    const bytes = (view, wordOff, wordCount) => new Uint32Array(
      view.buffer.slice(view.byteOffset + wordOff * 4, view.byteOffset + (wordOff + wordCount) * 4));
    const pool0 = bytes(frame, matOff, poolTotal * 16);
    const desc0 = [];
    for (let i = 0; i < this.batchDescs.length && i < MAX_BATCH_DESCS; i++) {
      const d = this.batchDescs[i];
      let count = Math.max(0, d.count | 0);
      if ((d.off | 0) + count > poolTotal) count = Math.max(0, poolTotal - (d.off | 0));
      desc0.push({ mesh: d.mesh | 0, mat: d.mat | 0, off: d.off | 0, count });
    }
    engine.cullSetMode(1);
    const f1 = engine.buildFrameView(width, height, true);
    const batchN1 = Math.min(f1[105] | 0, MAX_BATCH_DESCS);
    const db1 = f1[104] | 0;
    const visTotal = Math.min(f1[107] | 0, C);
    const pool1 = bytes(f1, f1[106] | 0, visTotal * 16);
    const desc1 = [];
    for (let i = 0; i < batchN1; i++) {
      desc1.push({ mesh: f1[db1 + i * 5] | 0, mat: f1[db1 + i * 5 + 1] | 0, count: f1[db1 + i * 5 + 2] | 0 });
    }
    const stats = Array.from(engine.cullStats());
    engine.cullSetMode(0);
    // CPU flags: walk each surviving batch's pool segment against the
    // compacted stream (mode-1 descriptors are an order-preserving subsequence).
    const cpuFlags = new Uint8Array(poolTotal);
    let streamAt = 0;
    let j0 = 0;
    let flagErr = null;
    for (const d1 of desc1) {
      while (j0 < desc0.length && (desc0[j0].mesh !== d1.mesh || desc0[j0].mat !== d1.mat)) j0 += 1;
      if (j0 >= desc0.length) { flagErr = `mode-1 descriptor ${d1.mesh}/${d1.mat} unmatched`; break; }
      const d0 = desc0[j0];
      j0 += 1;
      let found = 0;
      for (let k = 0; k < d0.count; k++) {
        const p0 = (d0.off + k) * 16;
        if (streamAt + 16 <= pool1.length && pool0.subarray(p0, p0 + 16).every((w, t) => w === pool1[streamAt + t])) {
          cpuFlags[d0.off + k] = 1;
          streamAt += 16;
          found += 1;
          if (found === d1.count) break;
        }
      }
      if (found !== d1.count) { flagErr = `batch ${d1.mesh}: stream ${found} != desc ${d1.count}`; break; }
    }
    if (flagErr || streamAt !== pool1.length) {
      this._cullPending = false;
      console.warn('[cullgpu] CPU snapshot inconsistency:', flagErr || `stream ${streamAt} vs pool ${pool1.length}`);
      return;
    }
    const staging = this.cullStagingBuf;
    // mapAsync takes a GPUFlagsConstant, not a usage-dictionary array
    staging.mapAsync(GPUMapMode.READ).then(() => {
      const gpu = new Uint32Array(staging.getMappedRange().slice(0));
      staging.unmap();
      const gpuTotal = gpu[C + 64];
      let mismatches = 0;
      let firstMismatch = -1;
      for (let i = 0; i < poolTotal; i++) {
        if ((gpu[i] & 1) !== cpuFlags[i]) {
          mismatches += 1;
          if (firstMismatch < 0) firstMismatch = i;
        }
      }
      // Per-batch running totals: the GPU count slots are indexed by the
      // mode-0 descriptor slots packed into CullParams, so compare them
      // against the CPU flag sums over the same pool segments.
      let countMismatch = 0;
      for (let jj = 0; jj < desc0.length; jj++) {
        const d0 = desc0[jj];
        let expect = 0;
        for (let k = 0; k < d0.count; k++) expect += cpuFlags[d0.off + k];
        if (gpu[C + jj] !== expect) countMismatch += 1;
      }
      const totalMismatch = gpuTotal !== stats[1];
      const ok = !totalMismatch && mismatches === 0 && countMismatch === 0;
      this.cullGpuLastCheck = {
        ok, poolTotal, batchN0: desc0.length, batchN1,
        cpuVisible: stats[1] | 0, gpuVisible: gpuTotal,
        flagMismatches: mismatches, firstFlagMismatch: firstMismatch,
        countMismatches: countMismatch, ts: Date.now(),
      };
      if (ok) {
        console.info(`[cullgpu] byte-equal vs CPU: ${gpuTotal}/${poolTotal} visible, ${batchN1} batches`);
      } else {
        console.warn(`[cullgpu] MISMATCH vs CPU: gpu total ${gpuTotal} vs ${stats[1] | 0}, flags ${mismatches} (first ${firstMismatch}), counts ${countMismatch}`);
      }
      this._cullPending = false;
    }).catch((err) => {
      this._cullPending = false;
      console.warn('[cullgpu] readback failed:', err);
    });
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
