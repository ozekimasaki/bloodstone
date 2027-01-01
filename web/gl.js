const SHADER_FILES = [
  'fullscreen.vert.glsl',
  'sky.frag.glsl',
  'shadow.vert.glsl',
  'shadow.frag.glsl',
  'shadow_vsm.frag.glsl',
  'blur.frag.glsl',
  'main.vert.glsl',
  'main.frag.glsl',
  'line.vert.glsl',
  'line.frag.glsl',
  'batch.vert.glsl',
  'shadow_inst.vert.glsl',
  'sprite.vert.glsl',
  'sprite.frag.glsl',
  'point.vert.glsl',
  'point.frag.glsl',
  'line2.vert.glsl',
  'line2.frag.glsl',
  'post.vert.glsl',
  'post.frag.glsl',
];

const SHADOW_SIZE = 2048;
const POINT_SHADOW_SIZE = 1024;
const SHADOW_FACES = 6;
const CSM_FACES = 4;
const VERTEX_STRIDE = 64;
const ZERO_MORPH_WEIGHTS = new Float32Array(8);
const SELECTION_COLOR = [0.30, 0.90, 1.00];
const SELECTION_MARGIN = 0.04;

const MAX_SHADOWS = 4;
const MAX_INSTANCES = 1024;
const LIGHT_STRIDE = 24;
const MATERIAL_STRIDE = 64;
const INSTANCE_STRIDE = 32;
const SHADOW_STRIDE = 128;
const MAX_TEXTURES = 64;
const ENV_SLOTS = 2;
const ENV_LEVELS = 7;
const BRDF_LUT_SIZE = 64;

const MAT_FLAG_ALPHA_MASK = 1;
const MAT_FLAG_ALPHA_BLEND = 2;
const MAT_FLAG_CULL_BACK = 4;
const MAT_FLAG_MAP_ALBEDO = 16;
const MAT_FLAG_MAP_METAL_ROUGH = 32;
const MAT_FLAG_MAP_NORMAL = 64;
const MAT_FLAG_MAP_OCCLUSION = 128;
const MAT_FLAG_MAP_EMISSIVE = 256;

const UNIT_SHADOW0 = 0;
const UNIT_SHADOW1 = 1;
const UNIT_SHADOW2 = 11;
const UNIT_SHADOW3 = 12;
const UNIT_ENV = 2;
const UNIT_BRDF = 3;
const UNIT_ALBEDO = 4;
const UNIT_METAL_ROUGH = 5;
const UNIT_NORMAL = 6;
const UNIT_OCCLUSION = 7;
const UNIT_EMISSIVE = 8;
const UNIT_PALETTE = 9;
const UNIT_MORPH = 10;
const UNIT_SCENE_COLOR = 13;
const UNIT_SHADOW_ALBEDO = 2;

export function trsToModel(pos, quat, scale, out = new Float32Array(16)) {
  let x = quat[0];
  let y = quat[1];
  let z = quat[2];
  let w = quat[3];
  const len = Math.hypot(x, y, z, w);
  if (len > 1e-8) {
    x /= len;
    y /= len;
    z /= len;
    w /= len;
  } else {
    x = 0;
    y = 0;
    z = 0;
    w = 1;
  }
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  const r00 = 1 - 2 * (yy + zz);
  const r01 = 2 * (xy - wz);
  const r02 = 2 * (xz + wy);
  const r10 = 2 * (xy + wz);
  const r11 = 1 - 2 * (xx + zz);
  const r12 = 2 * (yz - wx);
  const r20 = 2 * (xz - wy);
  const r21 = 2 * (yz + wx);
  const r22 = 1 - 2 * (xx + yy);
  const sx = scale[0];
  const sy = scale[1];
  const sz = scale[2];
  out[0] = r00 * sx;
  out[1] = r10 * sx;
  out[2] = r20 * sx;
  out[3] = 0;
  out[4] = r01 * sy;
  out[5] = r11 * sy;
  out[6] = r21 * sy;
  out[7] = 0;
  out[8] = r02 * sz;
  out[9] = r12 * sz;
  out[10] = r22 * sz;
  out[11] = 0;
  out[12] = pos[0];
  out[13] = pos[1];
  out[14] = pos[2];
  out[15] = 1;
  return out;
}

export function normalFromModel(m, out = new Float32Array(9)) {
  const c0x = m[0];
  const c0y = m[1];
  const c0z = m[2];
  const c1x = m[4];
  const c1y = m[5];
  const c1z = m[6];
  const c2x = m[8];
  const c2y = m[9];
  const c2z = m[10];
  const u1x = c1y * c2z - c1z * c2y;
  const u1y = c1z * c2x - c1x * c2z;
  const u1z = c1x * c2y - c1y * c2x;
  const det = c0x * u1x + c0y * u1y + c0z * u1z;
  if (Math.abs(det) < 1e-12) {
    out[0] = 1; out[1] = 0; out[2] = 0;
    out[3] = 0; out[4] = 1; out[5] = 0;
    out[6] = 0; out[7] = 0; out[8] = 1;
    return out;
  }
  const inv = 1 / det;
  const u2x = c2y * c0z - c2z * c0y;
  const u2y = c2z * c0x - c2x * c0z;
  const u2z = c2x * c0y - c2y * c0x;
  const u3x = c0y * c1z - c0z * c1y;
  const u3y = c0z * c1x - c0x * c1z;
  const u3z = c0x * c1y - c0y * c1x;
  out[0] = u1x * inv;
  out[1] = u1y * inv;
  out[2] = u1z * inv;
  out[3] = u2x * inv;
  out[4] = u2y * inv;
  out[5] = u2z * inv;
  out[6] = u3x * inv;
  out[7] = u3y * inv;
  out[8] = u3z * inv;
  return out;
}

async function fetchShaderSources() {
  const base = new URL('../shaders/glsl/', import.meta.url);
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

function compileShader(gl, type, source, label) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, '#version 300 es\n' + source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || '(no log)';
    gl.deleteShader(shader);
    throw new Error(`Failed to compile shader ${label}: ${log}`);
  }
  return shader;
}

function linkProgram(gl, vertSource, fragSource, attribs, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSource, `${label} vertex`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSource, `${label} fragment`);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  for (const [location, name] of attribs) {
    gl.bindAttribLocation(program, location, name);
  }
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || '(no log)';
    gl.deleteProgram(program);
    throw new Error(`Failed to link shader ${label}: ${log}`);
  }
  return program;
}

function collectUniforms(gl, program) {
  const out = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, '');
    out[name] = gl.getUniformLocation(program, name);
  }
  return out;
}

export class Renderer {
  constructor(canvas, engine, options = {}) {
    this.canvas = canvas;
    this.engine = engine;
    this.options = options;
    this.gl = null;
    this.sources = null;
    this.meshes = [];
    this.meshRevision = -1;
    this._normalTmp = new Float32Array(9);
    this._modelTmp = new Float32Array(16);

    this._dirDir = new Float32Array(4 * 3);
    this._dirColor = new Float32Array(4 * 3);
    this._dirIntensity = new Float32Array(4);
    this._dirShadow = new Int32Array(4);
    this._pointPos = new Float32Array(8 * 3);
    this._pointColor = new Float32Array(8 * 3);
    this._pointIntensity = new Float32Array(8);
    this._pointRange = new Float32Array(8);
    this._pointShadow = new Int32Array(8);
    this._spotPos = new Float32Array(8 * 3);
    this._spotDir = new Float32Array(8 * 3);
    this._spotColor = new Float32Array(8 * 3);
    this._spotIntensity = new Float32Array(8);
    this._spotRange = new Float32Array(8);
    this._spotInner = new Float32Array(8);
    this._spotOuter = new Float32Array(8);
    this._spotShadow = new Int32Array(8);
    this._hemiSky = new Float32Array(2 * 3);
    this._hemiGround = new Float32Array(2 * 3);
    this._hemiIntensity = new Float32Array(2);
    this._shadowVp = new Float32Array(MAX_SHADOWS * SHADOW_FACES * 16);
    this._shadowTexel = new Float32Array(MAX_SHADOWS * 4);
    this._shadowMeta = new Float32Array(MAX_SHADOWS * 4);
    this._probeSh = new Float32Array(36);
    this._shadowType = new Int32Array(MAX_SHADOWS);
    for (let s = 0; s < MAX_SHADOWS; s++) {
      for (let f = 0; f < SHADOW_FACES; f++) {
        const b = (s * SHADOW_FACES + f) * 16;
        this._shadowVp[b] = 1;
        this._shadowVp[b + 5] = 1;
        this._shadowVp[b + 10] = 1;
        this._shadowVp[b + 15] = 1;
      }
      this._shadowTexel[s * 4] = 1 / SHADOW_SIZE;
      this._shadowTexel[s * 4 + 1] = 1 / SHADOW_SIZE;
      this._shadowTexel[s * 4 + 3] = 0.0015;
    }

    this._lineBuf = new Float32Array(24 * 3);
    this._shadowKeyValid = false;
    this.shadowPasses = 0;
    this.shadowSkips = 0;
    this.lastDraws = {
      shadowPass: 0, shadowDraws: 0, opaqueDraws: 0, transparentDraws: 0,
      sceneDraws: 0, lineDraws: 0, skyDraws: 0,
    };
    this._skShadowCount = -1;

    this.texCache = new Map();
    this.texRevision = -1;
    this.envCubes = [null, null];
    this.envRevision = -1;
    this._bound2D = new Array(9).fill(null);
    this._boundCube = new Array(9).fill(null);
    this._activeUnit = -1;
  }

  async init() {
    this.sources = await fetchShaderSources();
    this.gl = this.canvas.getContext('webgl2', {
      alpha: false,
      depth: true,
      antialias: this.options.antialias !== false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: this.options.preserveDrawingBuffer === true,
      powerPreference: 'high-performance',
    });
    if (!this.gl) {
      throw new Error('Could not initialize WebGL2. Check that your browser supports WebGL2.');
    }
    this._createResources();
  }

  _createResources() {
    const gl = this.gl;
    const s = this.sources;
    this.progSky = linkProgram(gl, s['fullscreen.vert.glsl'], s['sky.frag.glsl'], [], 'Sky');
    this.progShadow = linkProgram(gl, s['shadow.vert.glsl'], s['shadow.frag.glsl'], [[0, 'a_position'], [2, 'a_uv'], [5, 'a_joints'], [6, 'a_weights']], 'Shadow');
    this.progMain = linkProgram(gl, s['main.vert.glsl'], s['main.frag.glsl'], [
      [0, 'a_position'], [1, 'a_normal'], [2, 'a_uv'], [3, 'a_tangent'], [4, 'a_color'],
      [5, 'a_joints'], [6, 'a_weights'],
    ], 'Main');
    this.progLine = linkProgram(gl, s['line.vert.glsl'], s['line.frag.glsl'], [[0, 'a_position']], 'Lines');
    this.progBatch = linkProgram(gl, s['batch.vert.glsl'], s['main.frag.glsl'], [
      [0, 'a_position'], [1, 'a_normal'], [2, 'a_uv'], [3, 'a_tangent'], [4, 'a_color'],
      [5, 'a_model0'], [6, 'a_model1'], [7, 'a_model2'], [8, 'a_model3'],
    ], 'Batch');
    this.progShadowBatch = linkProgram(gl, s['shadow_inst.vert.glsl'], s['shadow.frag.glsl'], [
      [0, 'a_position'], [2, 'a_uv'], [5, 'a_model0'], [6, 'a_model1'], [7, 'a_model2'], [8, 'a_model3'],
    ], 'ShadowBatch');
    this.progShadowVsm = linkProgram(gl, s['shadow.vert.glsl'], s['shadow_vsm.frag.glsl'], [[0, 'a_position'], [2, 'a_uv'], [5, 'a_joints'], [6, 'a_weights']], 'ShadowVSM');
    this.progShadowVsmBatch = linkProgram(gl, s['shadow_inst.vert.glsl'], s['shadow_vsm.frag.glsl'], [
      [0, 'a_position'], [2, 'a_uv'], [5, 'a_model0'], [6, 'a_model1'], [7, 'a_model2'], [8, 'a_model3'],
    ], 'ShadowVSMBatch');
    this.progBlur = linkProgram(gl, s['fullscreen.vert.glsl'], s['blur.frag.glsl'], [], 'Blur');
    this.uBlur = collectUniforms(gl, this.progBlur);
    this.uShadowVsm = collectUniforms(gl, this.progShadowVsm);
    this.uShadowVsmBatch = collectUniforms(gl, this.progShadowVsmBatch);
    this.progSprite = linkProgram(gl, s['sprite.vert.glsl'], s['sprite.frag.glsl'], [], 'Sprite');
    this.progPoint = linkProgram(gl, s['point.vert.glsl'], s['point.frag.glsl'], [[0, 'a_position'], [1, 'a_size'], [2, 'a_color']], 'Point');
    this.progLine2 = linkProgram(gl, s['line2.vert.glsl'], s['line2.frag.glsl'], [[0, 'a_position'], [1, 'a_color']], 'Lines2');
    this.progPost = linkProgram(gl, s['post.vert.glsl'], s['post.frag.glsl'], [], 'Post');
    this.uSky = collectUniforms(gl, this.progSky);
    this.uShadow = collectUniforms(gl, this.progShadow);
    this.uMain = collectUniforms(gl, this.progMain);
    this.uLine = collectUniforms(gl, this.progLine);
    this.uBatch = collectUniforms(gl, this.progBatch);
    this.uShadowBatch = collectUniforms(gl, this.progShadowBatch);
    this.uSprite = collectUniforms(gl, this.progSprite);
    this.uPoint = collectUniforms(gl, this.progPoint);
    this.uLine2 = collectUniforms(gl, this.progLine2);
    this.uPost = collectUniforms(gl, this.progPost);
    this.batchInstanceBuf = gl.createBuffer();
    this.batchVaos = [];
    this.batchDescs = [];
    this.instancerRevision = -1;
    this.pointVao = gl.createVertexArray();
    this.pointVbo = gl.createBuffer();
    gl.bindVertexArray(this.pointVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribIPointer(2, 1, gl.UNSIGNED_INT, 20, 16);
    gl.bindVertexArray(null);
    this.line2Vao = gl.createVertexArray();
    this.line2Vbo = gl.createBuffer();
    gl.bindVertexArray(this.line2Vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.line2Vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 16, 12);
    gl.bindVertexArray(null);
    this.postFbo = [null, null];
    this.postTex = [null, null];
    this.postDepth = [null, null];
    this.postW = 0;
    this.postH = 0;

    this.rtFbo = [];
    this.rtTex = [];
    this.rtDepth = [];
    this.rtMsaaColor = [];
    this.rtMsaaDepth = [];
    this.rtResolveFbo = [];
    this.rtSig = [];
    this._extColorFloat = gl.getExtension('EXT_color_buffer_float');
    this._extFloatLinear = gl.getExtension('OES_texture_float_linear');

    this.emptyVao = gl.createVertexArray();

    this.lineVao = gl.createVertexArray();
    this.lineVbo = gl.createBuffer();
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, 24 * 3 * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);

    this.shadowTex = [];
    this.shadowFbo = [];
    this.shadowTexB = [];
    this.shadowFboB = [];
    this._shadowAlloc = [];
    for (let slot = 0; slot < MAX_SHADOWS; slot++) {
      this.shadowTex.push(null);
      this.shadowFbo.push(null);
      this.shadowTexB.push(null);
      this.shadowFboB.push(null);
      this._shadowAlloc.push(null);
    }
    this._ensureShadowSlot(0, 0);

    this.whiteTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.whiteTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.dummyCube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.dummyCube);
    const black = new Uint8Array([0, 0, 0, 255]);
    for (let face = 0; face < 6; face++) {
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, black);
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

    this.brdfTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.brdfTex);
    const lut = this.engine.brdfLut();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, BRDF_LUT_SIZE, BRDF_LUT_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.texCache = new Map();
    this.texRevision = -1;
    this.envCubes = [null, null];
    this.envRevision = -1;
    this._bound2D.fill(null);
    this._boundCube.fill(null);
    this._activeUnit = -1;

    this.meshes = [];
    this.meshRevision = -1;
    this._shadowKeyValid = false;
    this._skH0 = -1;
    this._skH1 = -1;
    this._skH2 = -1;
    this._skH3 = -1;
    this.skinVao = [];
    this.skinJointsBuf = [];
    this.skinWeightsBuf = [];
    this.dummyJointsBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dummyJointsBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint16Array(4), gl.STATIC_DRAW);
    this.dummyWeightsBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dummyWeightsBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(4), gl.STATIC_DRAW);
    this.paletteTex = [];
    this.paletteRec = [];
    this.paletteUploads = 0;
    this._palRev = { ar: -1, sr: -1, cr: -1 };
    this.morphTex = [];
    this.skinRevision = -1;
    this.morphRevision = -1;
    for (const v of this.batchVaos) { if (v) gl.deleteVertexArray(v); }
    this.batchVaos = [];
  }

  async restore() {
    this._createResources();
    this.syncMeshes();
  }

  _bind2D(unit, tex) {
    const gl = this.gl;
    if (this._activeUnit !== unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      this._activeUnit = unit;
    }
    if (this._bound2D[unit] !== tex) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      this._bound2D[unit] = tex;
    }
  }

  _bind2DArray(unit, tex) {
    const gl = this.gl;
    if (this._activeUnit !== unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      this._activeUnit = unit;
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    this._bound2D[unit] = null;
  }

  _ensureShadowSlot(slot, type) {
    const gl = this.gl;
    const size = type === 1 ? POINT_SHADOW_SIZE : SHADOW_SIZE;
    const layers = type === 1 ? SHADOW_FACES : (type === 2 ? CSM_FACES : 1);
    const cur = this._shadowAlloc[slot];
    if (cur && cur.size === size && cur.layers === layers && cur.type === type) {
      return;
    }
    if (this.shadowTex[slot]) {
      gl.deleteTexture(this.shadowTex[slot]);
      gl.deleteFramebuffer(this.shadowFbo[slot]);
    }
    if (this.shadowTexB[slot]) {
      gl.deleteTexture(this.shadowTexB[slot]);
      gl.deleteFramebuffer(this.shadowFboB[slot]);
      this.shadowTexB[slot] = null;
      this.shadowFboB[slot] = null;
    }
    const mkTex = (internal, format, texType, filter) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
      gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, internal, size, size, layers, 0, format, texType, null);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    let tex;
    let fbo;
    if (type === 3) {
      tex = mkTex(gl.RG16F, gl.RG, gl.HALF_FLOAT, gl.LINEAR);
      const texB = mkTex(gl.RG16F, gl.RG, gl.HALF_FLOAT, gl.LINEAR);
      fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D_ARRAY, tex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      const fboB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D_ARRAY, texB, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      this.shadowTexB[slot] = texB;
      this.shadowFboB[slot] = fboB;
    } else {
      tex = mkTex(gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_COMPARE_MODE, gl.NONE);
      fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D_ARRAY, tex, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
    }
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Could not create shadow framebuffer ${slot} (0x${status.toString(16)}).`);
    }
    this.shadowTex[slot] = tex;
    this.shadowFbo[slot] = fbo;
    this._shadowAlloc[slot] = { size, layers, type };
    this._shadowKeyValid = false;
  }

  _bindCube(unit, tex) {
    const gl = this.gl;
    if (this._activeUnit !== unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      this._activeUnit = unit;
    }
    if (this._boundCube[unit] !== tex) {
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
      this._boundCube[unit] = tex;
    }
  }

  _disposeMeshes() {
    const gl = this.gl;
    for (const m of this.meshes) {
      if (!m) continue;
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.vbo);
      gl.deleteBuffer(m.ibo);
    }
    this.meshes = [];
    this.meshRevision = -1;
    this._shadowKeyValid = false;
  }

  syncMeshes() {
    const engine = this.engine;
    const gl = this.gl;
    const rev = engine.meshRevision();
    const count = engine.meshCount();
    if (this.meshRevision === rev && this.meshes.length === count) {
      return;
    }
    this._disposeMeshes();
    const meshes = new Array(count);
    for (let i = 0; i < count; i++) {
      const data = engine.meshRead(i);
      if (!data || data.indexCount === 0) continue;
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, VERTEX_STRIDE, 48);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dummyJointsBuf);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribIPointer(5, 4, gl.UNSIGNED_SHORT, 8, 0);
      gl.vertexAttribDivisor(5, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dummyWeightsBuf);
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 16, 0);
      gl.vertexAttribDivisor(6, 1);
      gl.bindVertexArray(null);
      meshes[i] = { vao, vbo, ibo, indexCount: data.indexCount };
    }
    this.meshes = meshes;
    this.meshRevision = rev;
  }

  syncTextures() {
    const engine = this.engine;
    const gl = this.gl;
    const rev = engine.textureRevision();
    if (this.texRevision === rev) return;
    for (const entry of this.texCache.values()) {
      gl.deleteTexture(entry.tex);
    }
    this.texCache.clear();
    for (let idx = 1; idx < MAX_TEXTURES; idx++) {
      const info = engine.textureInfo(idx);
      if (!info || !info.used) continue;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      let w = info.width;
      let h = info.height;
      const internal = info.srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
      for (let level = 0; level < info.mips; level++) {
        const pixels = engine.textureRead(idx, level);
        if (!pixels) break;
        gl.texImage2D(gl.TEXTURE_2D, level, internal, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        w = Math.max(1, w >> 1);
        h = Math.max(1, h >> 1);
      }
      const sp = engine.textureSamplerInfo(idx) || [0, 0, 1, 5];
      const wraps = [gl.REPEAT, gl.CLAMP_TO_EDGE, gl.MIRRORED_REPEAT];
      const mags = [gl.NEAREST, gl.LINEAR];
      const mins = [gl.NEAREST, gl.LINEAR, gl.NEAREST_MIPMAP_NEAREST, gl.LINEAR_MIPMAP_NEAREST, gl.NEAREST_MIPMAP_LINEAR, gl.LINEAR_MIPMAP_LINEAR];
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mins[sp[3] | 0]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mags[sp[2] | 0]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wraps[sp[0] | 0]);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wraps[sp[1] | 0]);
      this.texCache.set(idx, { tex, srgb: info.srgb });
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    this._bound2D.fill(null);
    this.texRevision = rev;
    this._shadowKeyValid = false;
  }

  syncEnvironment() {
    const engine = this.engine;
    const gl = this.gl;
    const rev = engine.envRevision();
    if (this.envRevision === rev) return;
    for (let slot = 0; slot < ENV_SLOTS; slot++) {
      if (this.envCubes[slot]) {
        gl.deleteTexture(this.envCubes[slot]);
        this.envCubes[slot] = null;
      }
      const info = engine.envInfo(slot);
      if (!info || !info.used) continue;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, tex);
      for (let level = 0; level < ENV_LEVELS; level++) {
        const dim = Math.max(1, 64 >> level);
        for (let face = 0; face < 6; face++) {
          const pixels = engine.envRead(slot, face, level);
          if (!pixels) continue;
          gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, level, gl.RGBA8, dim, dim, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        }
      }
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      this.envCubes[slot] = tex;
    }
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    this._boundCube.fill(null);
    this.envRevision = rev;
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

  render(selection = -1) {
    const gl = this.gl;
    const canvas = this.canvas;
    if (!gl || gl.isContextLost()) return;
    const width = canvas.width;
    const height = canvas.height;
    if (width <= 0 || height <= 0) return;

    this.syncMeshes();
    this.syncTextures();
    this.syncEnvironment();
    this.syncSkinMorph();

    const engine = this.engine;
    const frame = engine.buildFrameView(width, height, false);
    this._lastVP = Float32Array.from(frame.subarray(32, 48));
    this._lastW = width;
    this._lastH = height;
    const viewMode = frame[7] | 0;
    const time = frame[6];
    const meshRev = engine.meshRevision();
    const matRev = engine.materialRevision();
    const texRev = this.texRevision;
    const instRev = engine.instancerRevision();
    this.syncBatches(frame);

    const lightBase = frame[96] | 0;
    const lightTotal = Math.min(frame[97] | 0, 32);
    const matBase = frame[98] | 0;
    const matTotal = Math.min(frame[99] | 0, 256);
    const instBase = frame[100] | 0;
    const instTotal = Math.min(frame[101] | 0, MAX_INSTANCES);
    const shadowBase = frame[102] | 0;
    const shadowTotal = Math.min(frame[103] | 0, MAX_SHADOWS);
    let opaqueCount = frame[80] | 0;
    if (opaqueCount < 0) opaqueCount = 0;
    if (opaqueCount > instTotal) opaqueCount = instTotal;
    let transCount = frame[92] | 0;
    if (transCount < 0) transCount = 0;
    if (opaqueCount + transCount > instTotal) transCount = instTotal - opaqueCount;
    const transStart = opaqueCount;
    const transEnd = opaqueCount + transCount;
    const hasTrans = transCount > 0 && viewMode === 0;

    const envActive = frame[84] | 0;
    const fogMode = frame[85] | 0;
    const bgMode = frame[25] | 0;
    let displayEnv = null;
    if (envActive > 0 && envActive <= ENV_SLOTS && this.envCubes[envActive - 1]) {
      displayEnv = this.envCubes[envActive - 1];
    } else if (this.envCubes[0]) {
      displayEnv = this.envCubes[0];
    }
    const envCube = displayEnv || this.dummyCube;

    const camInfo = engine.cameraInfo(engine.cameraActive());
    const camKind = camInfo ? (camInfo[0] | 0) : 0;
    const camFov = camInfo ? camInfo[10] : 0.8;
    const camFwdX = camInfo ? camInfo[14] : 0;
    const camFwdY = camInfo ? camInfo[15] : 0;
    const camFwdZ = camInfo ? camInfo[16] : -1;

    const dirDir = this._dirDir;
    const dirColor = this._dirColor;
    const dirIntensity = this._dirIntensity;
    const dirShadow = this._dirShadow;
    let dirCount = 0;
    const pointPos = this._pointPos;
    const pointColor = this._pointColor;
    const pointIntensity = this._pointIntensity;
    const pointRange = this._pointRange;
    const pointShadow = this._pointShadow;
    let pointCount = 0;
    const spotPos = this._spotPos;
    const spotDir = this._spotDir;
    const spotColor = this._spotColor;
    const spotIntensity = this._spotIntensity;
    const spotRange = this._spotRange;
    const spotInner = this._spotInner;
    const spotOuter = this._spotOuter;
    const spotShadow = this._spotShadow;
    let spotCount = 0;
    const hemiSky = this._hemiSky;
    const hemiGround = this._hemiGround;
    const hemiIntensity = this._hemiIntensity;
    let hemiCount = 0;
    for (let i = 0; i < lightTotal; i++) {
      const off = lightBase + i * LIGHT_STRIDE;
      const kind = frame[off] | 0;
      const slot = frame[off + 16] | 0;
      if (kind === 0 && dirCount < 4) {
        const k = dirCount++;
        dirDir[k * 3] = frame[off + 6];
        dirDir[k * 3 + 1] = frame[off + 7];
        dirDir[k * 3 + 2] = frame[off + 8];
        dirColor[k * 3] = frame[off + 9];
        dirColor[k * 3 + 1] = frame[off + 10];
        dirColor[k * 3 + 2] = frame[off + 11];
        dirIntensity[k] = frame[off + 12];
        dirShadow[k] = slot;
      } else if (kind === 1 && pointCount < 8) {
        const k = pointCount++;
        pointPos[k * 3] = frame[off + 3];
        pointPos[k * 3 + 1] = frame[off + 4];
        pointPos[k * 3 + 2] = frame[off + 5];
        pointColor[k * 3] = frame[off + 9];
        pointColor[k * 3 + 1] = frame[off + 10];
        pointColor[k * 3 + 2] = frame[off + 11];
        pointIntensity[k] = frame[off + 12];
        pointRange[k] = frame[off + 13];
        pointShadow[k] = slot;
      } else if (kind === 2 && spotCount < 8) {
        const k = spotCount++;
        spotPos[k * 3] = frame[off + 3];
        spotPos[k * 3 + 1] = frame[off + 4];
        spotPos[k * 3 + 2] = frame[off + 5];
        spotDir[k * 3] = frame[off + 6];
        spotDir[k * 3 + 1] = frame[off + 7];
        spotDir[k * 3 + 2] = frame[off + 8];
        spotColor[k * 3] = frame[off + 9];
        spotColor[k * 3 + 1] = frame[off + 10];
        spotColor[k * 3 + 2] = frame[off + 11];
        spotIntensity[k] = frame[off + 12];
        spotRange[k] = frame[off + 13];
        spotInner[k] = frame[off + 14];
        spotOuter[k] = frame[off + 15];
        spotShadow[k] = slot;
      } else if (kind === 3 && hemiCount < 2) {
        const k = hemiCount++;
        hemiGround[k * 3] = frame[off + 6];
        hemiGround[k * 3 + 1] = frame[off + 7];
        hemiGround[k * 3 + 2] = frame[off + 8];
        hemiSky[k * 3] = frame[off + 9];
        hemiSky[k * 3 + 1] = frame[off + 10];
        hemiSky[k * 3 + 2] = frame[off + 11];
        hemiIntensity[k] = frame[off + 12];
      }
    }

    const shadowVp = this._shadowVp;
    const shadowTexel = this._shadowTexel;
    const shadowMeta = this._shadowMeta;
    const shadowType = this._shadowType;
    for (let s = 0; s < shadowTotal; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      shadowTexel[s * 4] = frame[soff + 1];
      shadowTexel[s * 4 + 1] = frame[soff + 2];
      shadowTexel[s * 4 + 2] = frame[soff + 3];
      shadowTexel[s * 4 + 3] = frame[soff + 4];
      const type = frame[soff + 5] | 0;
      shadowType[s] = type;
      shadowMeta[s * 4] = type;
      shadowMeta[s * 4 + 1] = frame[soff + 104];
      shadowMeta[s * 4 + 2] = frame[soff + 105];
      shadowMeta[s * 4 + 3] = frame[soff + 106];
      const faces = type === 1 ? SHADOW_FACES : (type === 2 ? CSM_FACES : 1);
      for (let f = 0; f < faces; f++) {
        for (let k = 0; k < 16; k++) shadowVp[(s * SHADOW_FACES + f) * 16 + k] = frame[soff + 8 + f * 16 + k];
      }
      this._ensureShadowSlot(s, type);
    }

    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    const draws = {
      shadowPass: 0, shadowDraws: 0, opaqueDraws: 0, transparentDraws: 0,
      sceneDraws: 0, lineDraws: 0, skyDraws: 0,
    };
    if (shadowTotal > 0) {
      if (!this._shadowKeyMatches(frame, shadowTotal)) {
        this.shadowPasses += 1;
        draws.shadowPass = 1;
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.clearDepth(1.0);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2.0);
        gl.useProgram(this.progShadow);
        gl.uniform1i(this.uShadow.u_albedo_map, UNIT_SHADOW_ALBEDO);
        this._bind2D(UNIT_SHADOW_ALBEDO, this.whiteTex);
        for (let s = 0; s < shadowTotal; s++) {
          const soff = shadowBase + s * SHADOW_STRIDE;
          const stype = shadowType[s];
          const faces = stype === 1 ? SHADOW_FACES : (stype === 2 ? CSM_FACES : 1);
          const ssize = stype === 1 ? POINT_SHADOW_SIZE : SHADOW_SIZE;
          const isVsm = stype === 3;
          const su = isVsm ? this.uShadowVsm : this.uShadow;
          const sprog = isVsm ? this.progShadowVsm : this.progShadow;
          const sbu = isVsm ? this.uShadowVsmBatch : this.uShadowBatch;
          const sbprog = isVsm ? this.progShadowVsmBatch : this.progShadowBatch;
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo[s]);
          gl.viewport(0, 0, ssize, ssize);
          for (let f = 0; f < faces; f++) {
          if (isVsm) {
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D_ARRAY, this.shadowTex[s], 0);
            gl.clearColor(1.0, 1.0, 0.0, 1.0);
            gl.clear(gl.COLOR_BUFFER_BIT);
          } else {
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, this.shadowTex[s], 0, f);
            gl.clear(gl.DEPTH_BUFFER_BIT);
          }
          gl.useProgram(sprog);
          gl.uniform1i(su.u_albedo_map, UNIT_SHADOW_ALBEDO);
          gl.uniform1i(su.u_face, f);
          gl.uniformMatrix4fv(su.u_light_view_proj, false, frame.subarray(soff + 8 + f * 16, soff + 24 + f * 16));
          let boundVao = null;
          let boundMat = -1;
          for (let i = 0; i < instTotal; i++) {
            const off = instBase + i * INSTANCE_STRIDE;
            if ((frame[off + 19] | 0) === 0) continue;
            const meshIdx = frame[off + 17] | 0;
            const mesh = this.meshes[meshIdx];
            if (!mesh) continue;
            const vao = this._bindSkinMorph(su, frame, off, meshIdx);
            if (boundVao !== vao) {
              gl.bindVertexArray(vao);
              boundVao = vao;
            }
            let matIdx = frame[off + 16] | 0;
            if (matTotal > 0) {
              if (matIdx < 0 || matIdx >= matTotal) matIdx = 0;
            } else {
              matIdx = -1;
            }
            if (boundMat !== matIdx) {
              let maskOn = 0;
              let baseAlpha = 1;
              let cutoff = 0.5;
              let uvx = 0;
              let uvy = 0;
              let uvz = 1;
              let uvw = 1;
              let rx = 1;
              let ry = 0;
              let rz = 0;
              let rw = 1;
              let albedoTex = this.whiteTex;
              if (matIdx >= 0) {
                const moff = matBase + matIdx * MATERIAL_STRIDE;
                const flags = frame[moff + 15] | 0;
                baseAlpha = frame[moff + 4];
                cutoff = frame[moff + 21];
                uvx = frame[moff + 24];
                uvy = frame[moff + 25];
                uvz = frame[moff + 26];
                uvw = frame[moff + 27];
                rx = frame[moff + 28];
                ry = frame[moff + 29];
                rz = frame[moff + 30];
                rw = frame[moff + 31];
                if ((flags & MAT_FLAG_ALPHA_MASK) !== 0) {
                  maskOn = 1;
                  if ((flags & MAT_FLAG_MAP_ALBEDO) !== 0) {
                    const albedoId = frame[moff + 16] | 0;
                    const entry = this.texCache.get(albedoId);
                    if (entry) albedoTex = entry.tex;
                  }
                }
              }
              gl.uniform1i(su.u_mask_enabled, maskOn);
              gl.uniform1f(su.u_base_alpha, baseAlpha);
              gl.uniform1f(su.u_mat_cutoff, cutoff);
              gl.uniform4f(su.u_uv_transform, uvx, uvy, uvz, uvw);
              gl.uniform4f(su.u_uv_rotation, rx, ry, rz, rw);
              this._bind2D(UNIT_SHADOW_ALBEDO, albedoTex);
              boundMat = matIdx;
            }
            gl.uniformMatrix4fv(su.u_model, false, frame.subarray(off, off + 16));
            gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
            draws.shadowDraws += 1;
          }
          for (const d of this.batchDescs) {
            if (!d.cast) continue;
            const bmesh = this.meshes[d.mesh];
            if (!bmesh) continue;
            const vao = this._batchVao(d.mesh);
            if (!vao) continue;
            const sb = sbu;
            let maskOn = 0; let baseAlpha = 1; let cutoff = 0.5; let uvt = [0, 0, 1, 1]; let uvr = [1, 0, 0, 1]; let albedoTex = this.whiteTex;
            if (d.mat >= 0 && d.mat < matTotal) {
              const moff = matBase + d.mat * MATERIAL_STRIDE;
              const flags = frame[moff + 15] | 0;
              baseAlpha = frame[moff + 4];
              cutoff = frame[moff + 21];
              uvt = [frame[moff + 24], frame[moff + 25], frame[moff + 26], frame[moff + 27]];
              uvr = [frame[moff + 28], frame[moff + 29], frame[moff + 30], frame[moff + 31]];
              if ((flags & MAT_FLAG_ALPHA_MASK) !== 0) {
                maskOn = 1;
                if ((flags & MAT_FLAG_MAP_ALBEDO) !== 0) {
                  const entry = this.texCache.get(frame[moff + 16] | 0);
                  if (entry) albedoTex = entry.tex;
                }
              }
            }
            gl.useProgram(sbprog);
            gl.uniform1i(sb.u_mask_enabled, maskOn);
            gl.uniform1f(sb.u_base_alpha, baseAlpha);
            gl.uniform1f(sb.u_mat_cutoff, cutoff);
            gl.uniform4f(sb.u_uv_transform, uvt[0], uvt[1], uvt[2], uvt[3]);
            gl.uniform4f(sb.u_uv_rotation, uvr[0], uvr[1], uvr[2], uvr[3]);
            gl.uniform1i(sb.u_albedo_map, UNIT_SHADOW_ALBEDO);
            this._bind2D(UNIT_SHADOW_ALBEDO, albedoTex);
            gl.uniform1i(sb.u_face, f);
            gl.uniformMatrix4fv(sb.u_light_view_proj, false, frame.subarray(soff + 8 + f * 16, soff + 24 + f * 16));
            gl.bindVertexArray(vao);
            gl.drawElementsInstanced(gl.TRIANGLES, bmesh.indexCount, gl.UNSIGNED_INT, 0, d.count);
            draws.shadowDraws += 1;
          }
          }
          if (isVsm) {
            const texel = 1.0 / ssize;
            gl.disable(gl.DEPTH_TEST);
            gl.useProgram(this.progBlur);
            gl.bindVertexArray(null);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFboB[s]);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D_ARRAY, this.shadowTexB[s], 0);
            gl.viewport(0, 0, ssize, ssize);
            this._bind2DArray(UNIT_SHADOW0, this.shadowTex[s]);
            gl.uniform1i(this.uBlur.u_moment_tex, UNIT_SHADOW0);
            gl.uniform1f(this.uBlur.u_layer, 0);
            gl.uniform2f(this.uBlur.u_texel, texel, texel);
            gl.uniform2f(this.uBlur.u_dir, 1, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo[s]);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D_ARRAY, this.shadowTex[s], 0);
            this._bind2DArray(UNIT_SHADOW0, this.shadowTexB[s]);
            gl.uniform2f(this.uBlur.u_dir, 0, 1);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.enable(gl.DEPTH_TEST);
          }
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
        this._cacheShadowKey(frame, shadowTotal);
      } else {
        this.shadowSkips += 1;
      }
    }

    const postCount = Math.min(frame[117] | 0, 8);
    const postBase = frame[116] | 0;
    const postActive = postCount > 0 && viewMode === 0;
    const camRt = engine.cameraTarget(engine.cameraActive());
    const rtInfo = camRt >= 0 ? engine.rendertargetInfo(camRt) : null;
    if (rtInfo) this._ensureRt(camRt, rtInfo);
    const rtFloat = rtInfo && rtInfo.format > 0;
    const linearOut = (postActive || rtFloat || hasTrans) ? 1 : 0;
    this._linearOut = linearOut;
    const sceneW = rtInfo ? rtInfo.width : width;
    const sceneH = rtInfo ? rtInfo.height : height;
    if (postActive) this._ensurePost(width, height);
    if (hasTrans) { this._ensurePost(sceneW, sceneH); this._ensureSceneCopy(sceneW, sceneH); }
    const sceneFbo = rtInfo ? this.rtFbo[camRt] : ((postActive || hasTrans) ? this.postFbo[0] : null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
    gl.viewport(0, 0, sceneW, sceneH);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.progSky);
    {
      const su = this.uSky;
      gl.uniform1i(su.u_bg_mode, bgMode);
      gl.uniform1i(su.u_linear_out, linearOut);
      gl.uniform3f(su.u_bg_color, frame[26], frame[27], frame[28]);
      gl.uniform1i(su.u_env_map, UNIT_ENV);
      gl.uniform1i(su.u_fog_mode, fogMode);
      gl.uniform3f(su.u_fog_color, frame[18], frame[19], frame[20]);
      gl.uniform1f(su.u_fog_density, frame[21]);
      gl.uniform1f(su.u_fog_far, frame[23]);
      gl.uniform3f(su.u_cam_forward, camFwdX, camFwdY, camFwdZ);
      gl.uniform1f(su.u_cam_fov, camFov);
      gl.uniform1f(su.u_cam_aspect, width / height);
      gl.uniform1i(su.u_cam_kind, camKind);
    }
    this._bindCube(UNIT_ENV, envCube);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    draws.skyDraws = 1;

    gl.depthMask(true);
    gl.clearDepth(1.0);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);

    const u = this.uMain;
    gl.useProgram(this.progMain);
    gl.uniform3f(u.u_camera_pos, frame[8], frame[9], frame[10]);
    gl.uniform3f(u.u_ambient_sky, frame[11], frame[12], frame[13]);
    gl.uniform3f(u.u_ambient_ground, frame[14], frame[15], frame[16]);
    gl.uniform1f(u.u_ambient_intensity, frame[17]);
    this._setProbe(u, frame);
    gl.uniform1i(u.u_shadow_count, shadowTotal);
    gl.uniformMatrix4fv(u.u_shadow_vp, false, shadowVp);
    gl.uniform4fv(u.u_shadow_texel, shadowTexel);
    gl.uniform4fv(u.u_shadow_meta, shadowMeta);
    this._uploadCsm(u, frame, camFwdX, camFwdY, camFwdZ);
    gl.uniform1i(u.u_shadow_map0, UNIT_SHADOW0);
    gl.uniform1i(u.u_shadow_map1, UNIT_SHADOW1);
    gl.uniform1i(u.u_shadow_map2, UNIT_SHADOW2);
    gl.uniform1i(u.u_shadow_map3, UNIT_SHADOW3);
    gl.uniform1i(u.u_scene_color, UNIT_SCENE_COLOR);
    this._bind2D(UNIT_SCENE_COLOR, this.whiteTex);
    this._bind2DArray(UNIT_SHADOW0, this.shadowTex[0]);
    this._bind2DArray(UNIT_SHADOW1, this.shadowTex[1] || this.shadowTex[0]);
    this._bind2DArray(UNIT_SHADOW2, this.shadowTex[2] || this.shadowTex[0]);
    this._bind2DArray(UNIT_SHADOW3, this.shadowTex[3] || this.shadowTex[0]);
    gl.uniform1i(u.u_dir_count, dirCount);
    gl.uniform3fv(u.u_dir_direction, dirDir);
    gl.uniform3fv(u.u_dir_color, dirColor);
    gl.uniform1fv(u.u_dir_intensity, dirIntensity);
    gl.uniform1iv(u.u_dir_shadow, dirShadow);
    gl.uniform1i(u.u_point_count, pointCount);
    gl.uniform3fv(u.u_point_pos, pointPos);
    gl.uniform3fv(u.u_point_color, pointColor);
    gl.uniform1fv(u.u_point_intensity, pointIntensity);
    gl.uniform1fv(u.u_point_range, pointRange);
    gl.uniform1iv(u.u_point_shadow, pointShadow);
    gl.uniform1i(u.u_spot_count, spotCount);
    gl.uniform3fv(u.u_spot_pos, spotPos);
    gl.uniform3fv(u.u_spot_dir, spotDir);
    gl.uniform3fv(u.u_spot_color, spotColor);
    gl.uniform1fv(u.u_spot_intensity, spotIntensity);
    gl.uniform1fv(u.u_spot_range, spotRange);
    gl.uniform1fv(u.u_spot_inner, spotInner);
    gl.uniform1fv(u.u_spot_outer, spotOuter);
    gl.uniform1iv(u.u_spot_shadow, spotShadow);
    gl.uniform1i(u.u_hemi_count, hemiCount);
    gl.uniform3fv(u.u_hemi_sky, hemiSky);
    gl.uniform3fv(u.u_hemi_ground, hemiGround);
    gl.uniform1fv(u.u_hemi_intensity, hemiIntensity);
    gl.uniform1i(u.u_view_mode, viewMode);
    gl.uniform1i(u.u_linear_out, linearOut);
    gl.uniform2f(u.u_resolution, sceneW, sceneH);
    gl.uniform1f(u.u_time, time);
    gl.uniformMatrix4fv(u.u_view_proj, false, frame.subarray(32, 48));
    gl.uniform1i(u.u_env_active, envActive);
    gl.uniform1i(u.u_env_map, UNIT_ENV);
    gl.uniform1i(u.u_brdf_lut, UNIT_BRDF);
    gl.uniform1i(u.u_albedo_map, UNIT_ALBEDO);
    gl.uniform1i(u.u_metal_rough_map, UNIT_METAL_ROUGH);
    gl.uniform1i(u.u_normal_map, UNIT_NORMAL);
    gl.uniform1i(u.u_occlusion_map, UNIT_OCCLUSION);
    gl.uniform1i(u.u_emissive_map, UNIT_EMISSIVE);
    gl.uniform1i(u.u_fog_mode, fogMode);
    gl.uniform3f(u.u_fog_color, frame[18], frame[19], frame[20]);
    gl.uniform1f(u.u_fog_density, frame[21]);
    gl.uniform1f(u.u_fog_near, frame[22]);
    gl.uniform1f(u.u_fog_far, frame[23]);
    this._bindCube(UNIT_ENV, envCube);
    this._bind2D(UNIT_BRDF, this.brdfTex);
    this._bind2D(UNIT_ALBEDO, this.whiteTex);
    this._bind2D(UNIT_METAL_ROUGH, this.whiteTex);
    this._bind2D(UNIT_NORMAL, this.whiteTex);
    this._bind2D(UNIT_OCCLUSION, this.whiteTex);
    this._bind2D(UNIT_EMISSIVE, this.whiteTex);

    const state = { blend: false, cull: false, depthMask: true };
    const applyState = (flags) => {
      const wantBlend = (flags & MAT_FLAG_ALPHA_BLEND) !== 0 && (flags & MAT_FLAG_ALPHA_MASK) === 0;
      if (wantBlend !== state.blend) {
        if (wantBlend) {
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        } else {
          gl.disable(gl.BLEND);
        }
        state.blend = wantBlend;
      }
      const wantDepth = !wantBlend;
      if (wantDepth !== state.depthMask) {
        gl.depthMask(wantDepth);
        state.depthMask = wantDepth;
      }
      const wantCull = (flags & MAT_FLAG_CULL_BACK) !== 0;
      if (wantCull !== state.cull) {
        if (wantCull) {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
          gl.frontFace(gl.CCW);
        } else {
          gl.disable(gl.CULL_FACE);
        }
        state.cull = wantCull;
      }
    };

    const bindMap = (unit, enabled, id) => {
      let tex = this.whiteTex;
      if (enabled && id > 0) {
        const entry = this.texCache.get(id);
        if (entry) tex = entry.tex;
      }
      this._bind2D(unit, tex);
    };

    const normalTmp = this._normalTmp;
    const modelTmp = this._modelTmp;
    const pass = (from, to, transparentPass) => {
      let boundVao = null;
      let boundMat = -1;
      for (let i = from; i < to; i++) {
        const off = instBase + i * INSTANCE_STRIDE;
        const meshIdx = frame[off + 17] | 0;
        const mesh = this.meshes[meshIdx];
        if (!mesh) continue;
        const vao = this._bindSkinMorph(u, frame, off, meshIdx);
        if (boundVao !== vao) {
          gl.bindVertexArray(vao);
          boundVao = vao;
        }
        const model = modelTmp;
        for (let k = 0; k < 16; k++) model[k] = frame[off + k];
        gl.uniformMatrix4fv(u.u_model, false, model);
        gl.uniformMatrix3fv(u.u_normal_matrix, false, normalFromModel(model, normalTmp));
        let matIdx = frame[off + 16] | 0;
        if (matTotal > 0) {
          if (matIdx < 0 || matIdx >= matTotal) matIdx = 0;
        } else {
          matIdx = -1;
        }
        let flags = 0;
        if (boundMat !== matIdx) {
          let baseColor = [1, 1, 1, 1];
          let metallic = 0;
          let roughness = 0.5;
          let emissive = [0, 0, 0];
          let emissiveStrength = 0;
          let params = [0, 0, 0, 0];
          let matKind = 0;
          let cutoff = 0.5;
          let normalScale = 1;
          let occlusionStrength = 1;
          let uvTransform = [0, 0, 1, 1];
          let uvRotation = [1, 0, 0, 1];
          let mapIds = [0, 0, 0, 0, 0];
          let clearcoat = 0;
          let clearcoatRoughness = 0;
          let specularIntensity = 1;
          let ior = 1.5;
          let specularColor = [1, 1, 1];
          let sheen = 0;
          let sheenRoughness = 0;
          let sheenColor = [0, 0, 0];
          let anisotropy = 0;
          let anisotropyRotation = 0;
          let iridescence = 0;
          let iridescenceIor = 1;
          let iridescenceThickness = 0;
          let transmission = 0;
          let thickness = 0;
          let attenuationDistance = 0;
          let attenuationColor = [0, 0, 0];
          let dispersion = 0;
          if (matIdx >= 0) {
            const moff = matBase + matIdx * MATERIAL_STRIDE;
            matKind = frame[moff] | 0;
            baseColor = [frame[moff + 1], frame[moff + 2], frame[moff + 3], frame[moff + 4]];
            metallic = frame[moff + 5];
            roughness = frame[moff + 6];
            emissive = [frame[moff + 7], frame[moff + 8], frame[moff + 9]];
            emissiveStrength = frame[moff + 10];
            params = [frame[moff + 11], frame[moff + 12], frame[moff + 13], frame[moff + 14]];
            flags = frame[moff + 15] | 0;
            mapIds = [frame[moff + 16] | 0, frame[moff + 17] | 0, frame[moff + 18] | 0, frame[moff + 19] | 0, frame[moff + 20] | 0];
            cutoff = frame[moff + 21];
            normalScale = frame[moff + 22];
            occlusionStrength = frame[moff + 23];
            uvTransform = [frame[moff + 24], frame[moff + 25], frame[moff + 26], frame[moff + 27]];
            uvRotation = [frame[moff + 28], frame[moff + 29], frame[moff + 30], frame[moff + 31]];
            clearcoat = frame[moff + 32];
            clearcoatRoughness = frame[moff + 33];
            ior = frame[moff + 45];
            specularIntensity = frame[moff + 46];
            specularColor = [frame[moff + 47], frame[moff + 48], frame[moff + 49]];
            sheen = frame[moff + 34];
            sheenRoughness = frame[moff + 35];
            sheenColor = [frame[moff + 36], frame[moff + 37], frame[moff + 38]];
            anisotropy = frame[moff + 43];
            anisotropyRotation = frame[moff + 44];
            iridescence = frame[moff + 39];
            iridescenceIor = frame[moff + 40];
            iridescenceThickness = frame[moff + 42];
            transmission = frame[moff + 51];
            thickness = frame[moff + 52];
            attenuationDistance = frame[moff + 53];
            attenuationColor = [frame[moff + 54], frame[moff + 55], frame[moff + 56]];
            dispersion = frame[moff + 50];
          }
          gl.uniform1i(u.u_mat_kind, matKind);
          gl.uniform1i(u.u_mat_flags, flags);
          gl.uniform4f(u.u_base_color, baseColor[0], baseColor[1], baseColor[2], baseColor[3]);
          gl.uniform1f(u.u_metallic, metallic);
          gl.uniform1f(u.u_roughness, roughness);
          gl.uniform3f(u.u_emissive, emissive[0], emissive[1], emissive[2]);
          gl.uniform1f(u.u_emissive_strength, emissiveStrength);
          gl.uniform4f(u.u_params, params[0], params[1], params[2], params[3]);
          gl.uniform1f(u.u_alpha_cutoff, cutoff);
          gl.uniform1f(u.u_normal_scale, normalScale);
          gl.uniform1f(u.u_occlusion_strength, occlusionStrength);
          gl.uniform4f(u.u_uv_transform, uvTransform[0], uvTransform[1], uvTransform[2], uvTransform[3]);
          gl.uniform4f(u.u_uv_rotation, uvRotation[0], uvRotation[1], uvRotation[2], uvRotation[3]);
          gl.uniform1f(u.u_clearcoat, clearcoat);
          gl.uniform1f(u.u_clearcoat_roughness, clearcoatRoughness);
          gl.uniform1f(u.u_specular_intensity, specularIntensity);
          gl.uniform1f(u.u_ior, ior);
          gl.uniform3f(u.u_specular_color, specularColor[0], specularColor[1], specularColor[2]);
          gl.uniform1f(u.u_sheen, sheen);
          gl.uniform1f(u.u_sheen_roughness, sheenRoughness);
          gl.uniform3f(u.u_sheen_color, sheenColor[0], sheenColor[1], sheenColor[2]);
          gl.uniform1f(u.u_anisotropy, anisotropy);
          gl.uniform1f(u.u_anisotropy_rotation, anisotropyRotation);
          gl.uniform1f(u.u_iridescence, iridescence);
          gl.uniform1f(u.u_iridescence_ior, iridescenceIor);
          gl.uniform1f(u.u_iridescence_thickness, iridescenceThickness);
          gl.uniform1f(u.u_transmission, transmission);
          gl.uniform1f(u.u_thickness, thickness);
          gl.uniform1f(u.u_attenuation_distance, attenuationDistance);
          gl.uniform3f(u.u_attenuation_color, attenuationColor[0], attenuationColor[1], attenuationColor[2]);
          gl.uniform1f(u.u_dispersion, dispersion);
          bindMap(UNIT_ALBEDO, (flags & MAT_FLAG_MAP_ALBEDO) !== 0, mapIds[0]);
          bindMap(UNIT_METAL_ROUGH, (flags & MAT_FLAG_MAP_METAL_ROUGH) !== 0, mapIds[1]);
          bindMap(UNIT_NORMAL, (flags & MAT_FLAG_MAP_NORMAL) !== 0, mapIds[2]);
          bindMap(UNIT_OCCLUSION, (flags & MAT_FLAG_MAP_OCCLUSION) !== 0, mapIds[3]);
          bindMap(UNIT_EMISSIVE, (flags & MAT_FLAG_MAP_EMISSIVE) !== 0, mapIds[4]);
          boundMat = matIdx;
        }
        applyState(flags);
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
        draws.sceneDraws += 1;
        if (transparentPass) draws.transparentDraws += 1; else draws.opaqueDraws += 1;
      }
    };
    pass(0, opaqueCount, false);
    if (hasTrans) {
      this._copySceneColor(sceneFbo, sceneW, sceneH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
      gl.viewport(0, 0, sceneW, sceneH);
      this._bind2D(UNIT_SCENE_COLOR, this.sceneCopyTex);
      pass(transStart, transEnd, false);
      pass(transEnd, instTotal, true);
    } else {
      pass(opaqueCount, instTotal, true);
    }
    this._drawBatches(frame, matBase, matTotal, draws);
    this._drawSpritesPointsLines(frame, camFwdX, camFwdY, camFwdZ, camFov, width, height, draws);

    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(true);

    if (selection >= 0) {
      const lines = this._lineBuf;
      if (this._buildSelectionLines(selection, lines)) {
        gl.useProgram(this.progLine);
        gl.uniformMatrix4fv(this.uLine.u_view_proj, false, frame.subarray(32, 48));
        gl.uniform3f(this.uLine.u_color, SELECTION_COLOR[0], SELECTION_COLOR[1], SELECTION_COLOR[2]);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, lines);
        gl.bindVertexArray(this.lineVao);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        gl.drawArrays(gl.LINES, 0, 24);
        draws.lineDraws = 1;
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);
      }
    }

    if (rtInfo) {
      if (rtInfo.samples > 1) this._resolveRt(camRt, rtInfo);
      if (postActive) {
        this._runPost(frame, postBase, postCount, width, height, this.rtTex[camRt]);
      } else if (hasTrans) {
        this._presentLinearTonemap(this.rtTex[camRt], width, height);
      } else {
        this._presentRt(camRt, rtInfo, width, height);
      }
    } else if (postActive) {
      this._runPost(frame, postBase, postCount, width, height);
    } else if (hasTrans) {
      this._presentLinearTonemap(this.postTex[0], width, height);
    }
    gl.bindVertexArray(null);
    this.lastDraws = draws;
  }

  drawGizmoLines(vertices, count, color) {
    const gl = this.gl;
    if (!this._gizmoVbo) {
      this._gizmoVbo = gl.createBuffer();
      this._gizmoVao = gl.createVertexArray();
      gl.bindVertexArray(this._gizmoVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._gizmoVbo);
      gl.bufferData(gl.ARRAY_BUFFER, 64 * 3 * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.bindVertexArray(null);
    }
    gl.useProgram(this.progLine);
    gl.uniformMatrix4fv(this.uLine.u_view_proj, false, this._lastVP);
    gl.uniform3f(this.uLine.u_color, color[0], color[1], color[2]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._gizmoVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
    gl.bindVertexArray(this._gizmoVao);
    gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.LINES, 0, count);
    gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }

  syncBatches(frame) {
    const gl = this.gl;
    const rev = this.engine.instancerRevision();
    const descBase = frame[104] | 0;
    const descCount = Math.min(frame[105] | 0, 64);
    const matOff = frame[106] | 0;
    const matCount = Math.min(frame[107] | 0, 16384);
    if (rev === this.instancerRevision && this.batchDescs.length === descCount) return;
    this.instancerRevision = rev;
    this.batchDescs = [];
    for (let i = 0; i < descCount; i++) {
      const b = descBase + i * 5;
      this.batchDescs.push({
        mesh: frame[b] | 0,
        mat: frame[b + 1] | 0,
        count: frame[b + 2] | 0,
        off: frame[b + 3] | 0,
        cast: (frame[b + 4] | 0) !== 0,
      });
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.batchInstanceBuf);
    gl.bufferData(gl.ARRAY_BUFFER, frame.subarray(matOff, matOff + matCount * 16), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    for (const v of this.batchVaos) { if (v) gl.deleteVertexArray(v); }
    this.batchVaos = [];
    this._shadowKeyValid = false;
  }

  _batchVao(meshIdx) {
    const gl = this.gl;
    if (this.batchVaos[meshIdx]) return this.batchVaos[meshIdx];
    const mesh = this.meshes[meshIdx];
    if (!mesh) return null;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    for (let a = 0; a < 5; a++) {
      gl.enableVertexAttribArray(a);
    }
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, VERTEX_STRIDE, 48);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.batchInstanceBuf);
    for (let a = 5; a < 9; a++) {
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 64, (a - 5) * 16);
      gl.vertexAttribDivisor(a, 1);
    }
    gl.bindVertexArray(null);
    this.batchVaos[meshIdx] = vao;
    return vao;
  }

  _setMatUniforms(u, frame, matBase, matIdx) {
    const gl = this.gl;
    let flags = 0;
    let baseColor = [1, 1, 1, 1];
    let metallic = 0; let roughness = 0.5;
    let emissive = [0, 0, 0]; let emissiveStrength = 0;
    let params = [0, 0, 0, 0]; let matKind = 0;
    let cutoff = 0.5; let normalScale = 1; let occlusionStrength = 1;
    let uvTransform = [0, 0, 1, 1]; let uvRotation = [1, 0, 0, 1]; let mapIds = [0, 0, 0, 0, 0];
    let clearcoat = 0; let clearcoatRoughness = 0; let specularIntensity = 1; let ior = 1.5;
    let specularColor = [1, 1, 1]; let sheen = 0; let sheenRoughness = 0; let sheenColor = [0, 0, 0];
    let anisotropy = 0; let anisotropyRotation = 0;
    let iridescence = 0; let iridescenceIor = 1; let iridescenceThickness = 0;
    if (matIdx >= 0) {
      const moff = matBase + matIdx * MATERIAL_STRIDE;
      matKind = frame[moff] | 0;
      baseColor = [frame[moff + 1], frame[moff + 2], frame[moff + 3], frame[moff + 4]];
      metallic = frame[moff + 5];
      roughness = frame[moff + 6];
      emissive = [frame[moff + 7], frame[moff + 8], frame[moff + 9]];
      emissiveStrength = frame[moff + 10];
      params = [frame[moff + 11], frame[moff + 12], frame[moff + 13], frame[moff + 14]];
      flags = frame[moff + 15] | 0;
      mapIds = [frame[moff + 16] | 0, frame[moff + 17] | 0, frame[moff + 18] | 0, frame[moff + 19] | 0, frame[moff + 20] | 0];
      cutoff = frame[moff + 21];
      normalScale = frame[moff + 22];
      occlusionStrength = frame[moff + 23];
      uvTransform = [frame[moff + 24], frame[moff + 25], frame[moff + 26], frame[moff + 27]];
      uvRotation = [frame[moff + 28], frame[moff + 29], frame[moff + 30], frame[moff + 31]];
      clearcoat = frame[moff + 32];
      clearcoatRoughness = frame[moff + 33];
      ior = frame[moff + 45];
      specularIntensity = frame[moff + 46];
      specularColor = [frame[moff + 47], frame[moff + 48], frame[moff + 49]];
      sheen = frame[moff + 34];
      sheenRoughness = frame[moff + 35];
      sheenColor = [frame[moff + 36], frame[moff + 37], frame[moff + 38]];
      anisotropy = frame[moff + 43];
      anisotropyRotation = frame[moff + 44];
      iridescence = frame[moff + 39];
      iridescenceIor = frame[moff + 40];
      iridescenceThickness = frame[moff + 42];
    }
    gl.uniform1i(u.u_mat_kind, matKind);
    gl.uniform1i(u.u_mat_flags, flags);
    gl.uniform4f(u.u_base_color, baseColor[0], baseColor[1], baseColor[2], baseColor[3]);
    gl.uniform1f(u.u_metallic, metallic);
    gl.uniform1f(u.u_roughness, roughness);
    gl.uniform3f(u.u_emissive, emissive[0], emissive[1], emissive[2]);
    gl.uniform1f(u.u_emissive_strength, emissiveStrength);
    gl.uniform4f(u.u_params, params[0], params[1], params[2], params[3]);
    gl.uniform1f(u.u_alpha_cutoff, cutoff);
    gl.uniform1f(u.u_normal_scale, normalScale);
    gl.uniform1f(u.u_occlusion_strength, occlusionStrength);
    gl.uniform4f(u.u_uv_transform, uvTransform[0], uvTransform[1], uvTransform[2], uvTransform[3]);
    gl.uniform4f(u.u_uv_rotation, uvRotation[0], uvRotation[1], uvRotation[2], uvRotation[3]);
    gl.uniform1f(u.u_clearcoat, clearcoat);
    gl.uniform1f(u.u_clearcoat_roughness, clearcoatRoughness);
    gl.uniform1f(u.u_specular_intensity, specularIntensity);
    gl.uniform1f(u.u_ior, ior);
    gl.uniform3f(u.u_specular_color, specularColor[0], specularColor[1], specularColor[2]);
    gl.uniform1f(u.u_sheen, sheen);
    gl.uniform1f(u.u_sheen_roughness, sheenRoughness);
    gl.uniform3f(u.u_sheen_color, sheenColor[0], sheenColor[1], sheenColor[2]);
    gl.uniform1f(u.u_anisotropy, anisotropy);
    gl.uniform1f(u.u_anisotropy_rotation, anisotropyRotation);
    gl.uniform1f(u.u_iridescence, iridescence);
    gl.uniform1f(u.u_iridescence_ior, iridescenceIor);
    gl.uniform1f(u.u_iridescence_thickness, iridescenceThickness);
    const bindMap = (unit, enabled, id) => {
      let tex = this.whiteTex;
      if (enabled && id > 0) {
        const entry = this.texCache.get(id);
        if (entry) tex = entry.tex;
      }
      this._bind2D(unit, tex);
    };
    bindMap(UNIT_ALBEDO, (flags & MAT_FLAG_MAP_ALBEDO) !== 0, mapIds[0]);
    bindMap(UNIT_METAL_ROUGH, (flags & MAT_FLAG_MAP_METAL_ROUGH) !== 0, mapIds[1]);
    bindMap(UNIT_NORMAL, (flags & MAT_FLAG_MAP_NORMAL) !== 0, mapIds[2]);
    bindMap(UNIT_OCCLUSION, (flags & MAT_FLAG_MAP_OCCLUSION) !== 0, mapIds[3]);
    bindMap(UNIT_EMISSIVE, (flags & MAT_FLAG_MAP_EMISSIVE) !== 0, mapIds[4]);
    return flags;
  }

  _applyState(flags) {
    const gl = this.gl;
    const wantBlend = (flags & MAT_FLAG_ALPHA_BLEND) !== 0 && (flags & MAT_FLAG_ALPHA_MASK) === 0;
    if (wantBlend) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    } else {
      gl.disable(gl.BLEND);
    }
    gl.depthMask(!wantBlend);
    if ((flags & MAT_FLAG_CULL_BACK) !== 0) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.frontFace(gl.CCW);
    } else {
      gl.disable(gl.CULL_FACE);
    }
    return wantBlend;
  }

  _uploadCsm(u, frame, fx, fy, fz) {
    const gl = this.gl;
    const shadowBase = frame[102] | 0;
    const shadowTotal = Math.min(frame[103] | 0, MAX_SHADOWS);
    const splits = [0, 0, 0, 0];
    for (let s = 0; s < shadowTotal; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      if ((frame[soff + 5] | 0) === 2) {
        for (let k = 0; k < 4; k++) splits[k] = frame[soff + 104 + k];
        break;
      }
    }
    gl.uniform4f(u.u_csm_splits, splits[0], splits[1], splits[2], splits[3]);
    gl.uniform3f(u.u_csm_cam_fwd, fx, fy, fz);
  }

  _setProbe(u, frame) {
    if (u.u_probe_active == null) return;
    const gl = this.gl;
    const base = frame[120] | 0;
    const on = (frame[121] | 0) > 0;
    gl.uniform1i(u.u_probe_active, on ? 1 : 0);
    if (u.u_probe_sh == null) return;
    const psh = this._probeSh;
    psh.fill(0);
    if (on) {
      for (let i = 0; i < 9; i++) {
        const f = base + 1 + i * 3;
        psh[i * 4] = frame[f];
        psh[i * 4 + 1] = frame[f + 1];
        psh[i * 4 + 2] = frame[f + 2];
      }
    }
    gl.uniform4fv(u.u_probe_sh, psh);
  }

  _setFrameUniforms(u, frame, width, height) {
    const gl = this.gl;    const lightBase = frame[96] | 0;
    const lightTotal = Math.min(frame[97] | 0, 32);
    const shadowBase = frame[102] | 0;
    const shadowTotal = Math.min(frame[103] | 0, MAX_SHADOWS);
    gl.uniform3f(u.u_camera_pos, frame[8], frame[9], frame[10]);
    gl.uniform3f(u.u_ambient_sky, frame[11], frame[12], frame[13]);
    gl.uniform3f(u.u_ambient_ground, frame[14], frame[15], frame[16]);
    gl.uniform1f(u.u_ambient_intensity, frame[17]);
    this._setProbe(u, frame);
    gl.uniform1i(u.u_shadow_count, shadowTotal);
    const vp = this._shadowVp;
    const texel = this._shadowTexel;
    const meta = this._shadowMeta;
    gl.uniformMatrix4fv(u.u_shadow_vp, false, vp);
    gl.uniform4fv(u.u_shadow_texel, texel);
    gl.uniform4fv(u.u_shadow_meta, meta);
    const ci = this.engine.cameraInfo(this.engine.cameraActive());
    this._uploadCsm(u, frame, ci ? ci[14] : 0, ci ? ci[15] : 0, ci ? ci[16] : -1);
    const dirDir = this._dirDir, dirColor = this._dirColor, dirIntensity = this._dirIntensity, dirShadow = this._dirShadow;
    const pointPos = this._pointPos, pointColor = this._pointColor, pointIntensity = this._pointIntensity, pointRange = this._pointRange, pointShadow = this._pointShadow;
    const spotPos = this._spotPos, spotDir = this._spotDir, spotColor = this._spotColor, spotIntensity = this._spotIntensity, spotRange = this._spotRange, spotInner = this._spotInner, spotOuter = this._spotOuter, spotShadow = this._spotShadow;
    const hemiSky = this._hemiSky, hemiGround = this._hemiGround, hemiIntensity = this._hemiIntensity;
    let dirCount = 0, pointCount = 0, spotCount = 0, hemiCount = 0;
    for (let i = 0; i < lightTotal; i++) {
      const off = lightBase + i * LIGHT_STRIDE;
      const kind = frame[off] | 0;
      const slot = frame[off + 16] | 0;
      if (kind === 0 && dirCount < 4) {
        const k = dirCount++;
        for (let j = 0; j < 3; j++) { dirDir[k * 3 + j] = frame[off + 6 + j]; dirColor[k * 3 + j] = frame[off + 9 + j]; }
        dirIntensity[k] = frame[off + 12]; dirShadow[k] = slot;
      } else if (kind === 1 && pointCount < 8) {
        const k = pointCount++;
        for (let j = 0; j < 3; j++) { pointPos[k * 3 + j] = frame[off + 3 + j]; pointColor[k * 3 + j] = frame[off + 9 + j]; }
        pointIntensity[k] = frame[off + 12]; pointRange[k] = frame[off + 13]; pointShadow[k] = slot;
      } else if (kind === 2 && spotCount < 8) {
        const k = spotCount++;
        for (let j = 0; j < 3; j++) { spotPos[k * 3 + j] = frame[off + 3 + j]; spotDir[k * 3 + j] = frame[off + 6 + j]; spotColor[k * 3 + j] = frame[off + 9 + j]; }
        spotIntensity[k] = frame[off + 12]; spotRange[k] = frame[off + 13];
        spotInner[k] = frame[off + 14]; spotOuter[k] = frame[off + 15]; spotShadow[k] = slot;
      } else if (kind === 3 && hemiCount < 2) {
        const k = hemiCount++;
        for (let j = 0; j < 3; j++) { hemiGround[k * 3 + j] = frame[off + 6 + j]; hemiSky[k * 3 + j] = frame[off + 9 + j]; }
        hemiIntensity[k] = frame[off + 12];
      }
    }
    gl.uniform1i(u.u_dir_count, dirCount);
    gl.uniform3fv(u.u_dir_direction, dirDir);
    gl.uniform3fv(u.u_dir_color, dirColor);
    gl.uniform1fv(u.u_dir_intensity, dirIntensity);
    gl.uniform1iv(u.u_dir_shadow, dirShadow);
    gl.uniform1i(u.u_point_count, pointCount);
    gl.uniform3fv(u.u_point_pos, pointPos);
    gl.uniform3fv(u.u_point_color, pointColor);
    gl.uniform1fv(u.u_point_intensity, pointIntensity);
    gl.uniform1fv(u.u_point_range, pointRange);
    gl.uniform1iv(u.u_point_shadow, pointShadow);
    gl.uniform1i(u.u_spot_count, spotCount);
    gl.uniform3fv(u.u_spot_pos, spotPos);
    gl.uniform3fv(u.u_spot_dir, spotDir);
    gl.uniform3fv(u.u_spot_color, spotColor);
    gl.uniform1fv(u.u_spot_intensity, spotIntensity);
    gl.uniform1fv(u.u_spot_range, spotRange);
    gl.uniform1fv(u.u_spot_inner, spotInner);
    gl.uniform1fv(u.u_spot_outer, spotOuter);
    gl.uniform1iv(u.u_spot_shadow, spotShadow);
    gl.uniform1i(u.u_hemi_count, hemiCount);
    gl.uniform3fv(u.u_hemi_sky, hemiSky);
    gl.uniform3fv(u.u_hemi_ground, hemiGround);
    gl.uniform1fv(u.u_hemi_intensity, hemiIntensity);
    gl.uniform1i(u.u_view_mode, frame[7] | 0);
    gl.uniform1f(u.u_time, frame[6]);
    gl.uniform1i(u.u_env_active, frame[84] | 0);
    gl.uniform1i(u.u_fog_mode, frame[85] | 0);
    gl.uniform3f(u.u_fog_color, frame[18], frame[19], frame[20]);
    gl.uniform1f(u.u_fog_density, frame[21]);
    gl.uniform1f(u.u_fog_near, frame[22]);
    gl.uniform1f(u.u_fog_far, frame[23]);
  }

  syncSkinMorph() {
    const gl = this.gl;
    const engine = this.engine;
    const skinRev = engine.skinRevision();
    const morphRev = engine.morphRevision();
    const meshRev = engine.meshRevision();
    this._palRev = { ar: engine.animRevision(), sr: skinRev, cr: engine.sceneRevision() };
    if (skinRev !== this.skinRevision || meshRev !== this.meshRevisionSkin) {
      this.skinRevision = skinRev;
      this.meshRevisionSkin = meshRev;
      for (const v of this.skinVao) { if (v) gl.deleteVertexArray(v); }
      for (const b of this.skinJointsBuf) { if (b) gl.deleteBuffer(b); }
      for (const b of this.skinWeightsBuf) { if (b) gl.deleteBuffer(b); }
      this.skinVao = [];
      this.skinJointsBuf = [];
      this.skinWeightsBuf = [];
      for (let m = 0; m < this.meshes.length; m++) {
        const mesh = this.meshes[m];
        if (!mesh) continue;
        if (engine.meshSkin(m) < 0) continue;
        const data = engine.meshSkinRead(m);
        if (!data) continue;
        const jb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, jb);
        gl.bufferData(gl.ARRAY_BUFFER, new Uint16Array(data.joints), gl.STATIC_DRAW);
        const wb = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, wb);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.weights), gl.STATIC_DRAW);
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
        for (let a = 0; a < 5; a++) gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
        gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);
        gl.vertexAttribPointer(4, 4, gl.FLOAT, false, VERTEX_STRIDE, 48);
        gl.bindBuffer(gl.ARRAY_BUFFER, jb);
        gl.enableVertexAttribArray(5);
        gl.vertexAttribIPointer(5, 4, gl.UNSIGNED_SHORT, 8, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, wb);
        gl.enableVertexAttribArray(6);
        gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 16, 0);
        gl.bindVertexArray(null);
        this.skinVao[m] = vao;
        this.skinJointsBuf[m] = jb;
        this.skinWeightsBuf[m] = wb;
      }
    }
    if (morphRev !== this.morphRevision || meshRev !== this.meshRevisionMorph) {
      this.morphRevision = morphRev;
      this.meshRevisionMorph = meshRev;
      for (const t of this.morphTex) { if (t) gl.deleteTexture(t); }
      this.morphTex = [];
      for (let m = 0; m < this.meshes.length; m++) {
        const cnt = engine.meshMorphCount(m);
        if (cnt <= 0) continue;
        const info = engine.meshInfo(m);
        if (!info) continue;
        const nv = info.vertexCount;
        const data = new Float32Array(nv * cnt * 2 * 4);
        for (let t = 0; t < cnt; t++) {
          const target = engine.meshMorphTarget(m, t);
          const deltas = engine.morphRead(target);
          if (!deltas) continue;
          for (let v = 0; v < nv; v++) {
            for (let c = 0; c < 3; c++) {
              data[(t * 2 * nv + v) * 4 + c] = deltas[v * 6 + c];
              data[((t * 2 + 1) * nv + v) * 4 + c] = deltas[v * 6 + 3 + c];
            }
          }
        }
        const tex = gl.createTexture();
        this._bind2D(UNIT_MORPH, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, nv, cnt * 2, 0, gl.RGBA, gl.FLOAT, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.morphTex[m] = tex;
      }
    }
  }

  _paletteFor(skin) {
    const gl = this.gl;
    const engine = this.engine;
    const info = engine.skinInfo(skin);
    if (!info) return this.whiteTex;
    const rev = this._palRev;
    const rec = this.paletteRec[skin];
    let tex = this.paletteTex[skin];
    if (tex && rec && rec.ar === rev.ar && rec.sr === rev.sr && rec.cr === rev.cr && rec.joints === info.jointCount) {
      this._bind2D(UNIT_PALETTE, tex);
      return tex;
    }
    const pal = engine.skinPalette(skin);
    if (!pal) return this.whiteTex;
    if (!tex) {
      tex = gl.createTexture();
      this.paletteTex[skin] = tex;
    }
    this._bind2D(UNIT_PALETTE, tex);
    if (rec && rec.joints === info.jointCount) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, info.jointCount * 4, 1, gl.RGBA, gl.FLOAT, pal);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, info.jointCount * 4, 1, 0, gl.RGBA, gl.FLOAT, pal);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    this.paletteRec[skin] = { ar: rev.ar, sr: rev.sr, cr: rev.cr, joints: info.jointCount };
    this.paletteUploads++;
    return tex;
  }

  _bindSkinMorph(u, frame, off, meshIdx) {
    const gl = this.gl;
    const skin = (frame[off + 21] | 0) - 1;
    const morphMesh = (frame[off + 23] | 0) - 1;
    const ent = frame[off + 22] | 0;
    if (skin >= 0) {
      this._paletteFor(skin);
      gl.uniform1i(u.u_skin, 1);
    } else {
      gl.uniform1i(u.u_skin, 0);
      this._bind2D(UNIT_PALETTE, this.whiteTex);
    }
    gl.uniform1i(u.u_palette, UNIT_PALETTE);
    if (morphMesh >= 0 && this.morphTex[morphMesh]) {
      const cnt = this.engine.meshMorphCount(morphMesh);
      this._bind2D(UNIT_MORPH, this.morphTex[morphMesh]);
      gl.uniform1i(u.u_morph_count, cnt);
      const w = this.engine.entityMorphWeights(ent) || ZERO_MORPH_WEIGHTS;
      gl.uniform1fv(u.u_morph_weights, w);
    } else {
      gl.uniform1i(u.u_morph_count, 0);
      this._bind2D(UNIT_MORPH, this.whiteTex);
    }
    gl.uniform1i(u.u_morph_tex, UNIT_MORPH);
    return skin >= 0 && this.skinVao[meshIdx] ? this.skinVao[meshIdx] : this.meshes[meshIdx].vao;
  }

  _drawBatches(frame, matBase, matTotal, draws) {
    const gl = this.gl;
    if (this.batchDescs.length === 0) return;
    gl.useProgram(this.progBatch);
    this._setFrameUniforms(this.uBatch, frame, this.canvas.width, this.canvas.height);
    gl.uniform1i(this.uBatch.u_linear_out, this._linearOut || 0);
    gl.uniformMatrix4fv(this.uBatch.u_view_proj, false, frame.subarray(32, 48));
    gl.uniform1i(this.uBatch.u_shadow_map0, UNIT_SHADOW0);
    gl.uniform1i(this.uBatch.u_shadow_map1, UNIT_SHADOW1);
    gl.uniform1i(this.uBatch.u_shadow_map2, UNIT_SHADOW2);
    gl.uniform1i(this.uBatch.u_shadow_map3, UNIT_SHADOW3);
    gl.uniform1i(this.uBatch.u_scene_color, UNIT_SCENE_COLOR);
    this._bind2D(UNIT_SCENE_COLOR, this.whiteTex);
    gl.uniform1i(this.uBatch.u_env_map, UNIT_ENV);
    gl.uniform1i(this.uBatch.u_brdf_lut, UNIT_BRDF);
    gl.uniform1i(this.uBatch.u_albedo_map, UNIT_ALBEDO);
    gl.uniform1i(this.uBatch.u_metal_rough_map, UNIT_METAL_ROUGH);
    gl.uniform1i(this.uBatch.u_normal_map, UNIT_NORMAL);
    gl.uniform1i(this.uBatch.u_occlusion_map, UNIT_OCCLUSION);
    gl.uniform1i(this.uBatch.u_emissive_map, UNIT_EMISSIVE);
    for (const d of this.batchDescs) {
      const mesh = this.meshes[d.mesh];
      if (!mesh || d.count <= 0) continue;
      const vao = this._batchVao(d.mesh);
      if (!vao) continue;
      let matIdx = d.mat;
      if (matTotal > 0) { if (matIdx < 0 || matIdx >= matTotal) matIdx = 0; } else matIdx = -1;
      const flags = this._setMatUniforms(this.uBatch, frame, matBase, matIdx);
      const blend = this._applyState(flags);
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0, d.count);
      draws.sceneDraws += 1;
      if (blend) draws.transparentDraws += 1; else draws.opaqueDraws += 1;
    }
  }

  _drawSpritesPointsLines(frame, fx, fy, fz, fov, width, height, draws) {
    const gl = this.gl;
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

    const sprBase = frame[108] | 0;
    const sprCount = Math.min(frame[109] | 0, 1024);
    const sprites = [];
    for (let i = 0; i < sprCount; i++) {
      const b = sprBase + i * 10;
      sprites.push({
        x: frame[b], y: frame[b + 1], z: frame[b + 2], size: frame[b + 3], rot: frame[b + 4],
        r: frame[b + 5], g: frame[b + 6], bl: frame[b + 7], a: frame[b + 8], tex: frame[b + 9] | 0,
        d: depthOf(frame[b], frame[b + 1], frame[b + 2]),
      });
    }
    sprites.sort((a, b) => b.d - a.d);
    if (sprites.length > 0) {
      gl.useProgram(this.progSprite);
      gl.uniformMatrix4fv(this.uSprite.u_view_proj, false, frame.subarray(32, 48));
      gl.uniform3f(this.uSprite.u_cam_right, right[0], right[1], right[2]);
      gl.uniform3f(this.uSprite.u_cam_up, up[0], up[1], up[2]);
      gl.uniform1i(this.uSprite.u_map, UNIT_ALBEDO);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(this.emptyVao);
      for (const sp of sprites) {
        gl.uniform3f(this.uSprite.u_pos, sp.x, sp.y, sp.z);
        gl.uniform1f(this.uSprite.u_size, sp.size);
        gl.uniform1f(this.uSprite.u_rot, sp.rot);
        gl.uniform4f(this.uSprite.u_color, sp.r, sp.g, sp.bl, sp.a);
        let tex = this.whiteTex;
        let has = 0;
        if (sp.tex > 0) {
          const entry = this.texCache.get(sp.tex);
          if (entry) { tex = entry.tex; has = 1; }
        }
        gl.uniform1i(this.uSprite.u_has_map, has);
        this._bind2D(UNIT_ALBEDO, tex);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        draws.sceneDraws += 1;
        draws.transparentDraws += 1;
      }
    }

    const ptBase = frame[110] | 0;
    const ptCount = Math.min(frame[111] | 0, 4096);
    if (ptCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pointVbo);
      gl.bufferData(gl.ARRAY_BUFFER, frame.subarray(ptBase, ptBase + ptCount * 5), gl.DYNAMIC_DRAW);
      gl.useProgram(this.progPoint);
      gl.uniformMatrix4fv(this.uPoint.u_view_proj, false, frame.subarray(32, 48));
      gl.uniform3f(this.uPoint.u_camera_pos, eye[0], eye[1], eye[2]);
      gl.uniform1f(this.uPoint.u_point_scale, height / (2 * Math.tan(fov * 0.5)));
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.bindVertexArray(this.pointVao);
      gl.drawArrays(gl.POINTS, 0, ptCount);
      draws.sceneDraws += 1;
      draws.transparentDraws += 1;
    }

    const lnBase = frame[112] | 0;
    const lnCount = Math.min(frame[113] | 0, 8192);
    if (lnCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.line2Vbo);
      gl.bufferData(gl.ARRAY_BUFFER, frame.subarray(lnBase, lnBase + lnCount * 4), gl.DYNAMIC_DRAW);
      gl.useProgram(this.progLine2);
      gl.uniformMatrix4fv(this.uLine2.u_view_proj, false, frame.subarray(32, 48));
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.bindVertexArray(this.line2Vao);
      gl.drawArrays(gl.LINES, 0, lnCount);
      draws.lineDraws += 1;
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
    }
  }

  _ensurePost(w, h) {
    const gl = this.gl;
    if (this.postW === w && this.postH === h && this.postFbo[0]) return;
    for (let i = 0; i < 2; i++) {
      if (this.postFbo[i]) gl.deleteFramebuffer(this.postFbo[i]);
      if (this.postTex[i]) gl.deleteTexture(this.postTex[i]);
      if (this.postDepth[i]) gl.deleteTexture(this.postDepth[i]);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const depth = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.postTex[i] = tex;
      this.postDepth[i] = depth;
      this.postFbo[i] = fbo;
    }
    this.postW = w;
    this.postH = h;
    this._bound2D.fill(null);
    this._activeUnit = -1;
  }

  _runPost(frame, postBase, postCount, w, h, inputTex) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.progPost);
    gl.uniform1i(this.uPost.u_src, 0);
    gl.uniform1i(this.uPost.u_depth, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.postDepth[0]);
    this._bound2D[1] = this.postDepth[0];
    gl.uniform2f(this.uPost.u_texel, 1 / w, 1 / h);
    gl.bindVertexArray(this.emptyVao);
    let srcTex = inputTex || this.postTex[0];
    for (let i = 0; i < postCount; i++) {
      const b = postBase + i * 8;
      const last = i === postCount - 1;
      const dstIdx = 1 - (i % 2);
      gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : this.postFbo[dstIdx]);
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      this._bound2D[0] = srcTex;
      this._activeUnit = 0;
      gl.uniform1i(this.uPost.u_op, frame[b] | 0);
      gl.uniform1i(this.uPost.u_mode, frame[b + 1] | 0);
      gl.uniform4f(this.uPost.u_p0, frame[b + 2], frame[b + 3], frame[b + 4], frame[b + 5]);
      gl.uniform4f(this.uPost.u_p1, frame[b + 6], frame[b + 7], 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!last) srcTex = this.postTex[dstIdx];
    }
    gl.depthMask(true);
  }

  _ensureSceneCopy(w, h) {
    const gl = this.gl;
    if (this.sceneCopyW === w && this.sceneCopyH === h && this.sceneCopyFbo) return;
    if (this.sceneCopyFbo) gl.deleteFramebuffer(this.sceneCopyFbo);
    if (this.sceneCopyTex) gl.deleteTexture(this.sceneCopyTex);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.sceneCopyTex = tex;
    this.sceneCopyFbo = fbo;
    this.sceneCopyW = w;
    this.sceneCopyH = h;
    this._bound2D.fill(null);
    this._activeUnit = -1;
  }

  _copySceneColor(srcFbo, w, h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, srcFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneCopyFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  _presentLinearTonemap(tex, w, h) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.progPost);
    gl.uniform1i(this.uPost.u_src, 0);
    gl.uniform2f(this.uPost.u_texel, 1 / w, 1 / h);
    gl.uniform1i(this.uPost.u_op, 0);
    gl.uniform1i(this.uPost.u_mode, 0);
    gl.uniform4f(this.uPost.u_p0, 1.0, 2.2, 1.0, 0.0);
    gl.bindVertexArray(this.emptyVao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    this._bound2D[0] = tex;
    this._activeUnit = 0;
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
  }

  _ensureRt(slot, info) {
    const gl = this.gl;
    const w = info.width, h = info.height, samples = info.samples, format = info.format, depth = info.depth;
    const sig = `${w}x${h}x${samples}x${format}x${depth}`;
    if (this.rtSig[slot] === sig && this.rtFbo[slot]) return;
    if (this.rtFbo[slot]) gl.deleteFramebuffer(this.rtFbo[slot]);
    if (this.rtResolveFbo[slot] && this.rtResolveFbo[slot] !== this.rtFbo[slot]) gl.deleteFramebuffer(this.rtResolveFbo[slot]);
    if (this.rtTex[slot]) gl.deleteTexture(this.rtTex[slot]);
    if (this.rtDepth[slot]) gl.deleteRenderbuffer(this.rtDepth[slot]);
    if (this.rtMsaaColor[slot]) gl.deleteRenderbuffer(this.rtMsaaColor[slot]);
    if (this.rtMsaaDepth[slot]) gl.deleteRenderbuffer(this.rtMsaaDepth[slot]);
    const internal = format === 2 ? gl.RGBA32F : format === 1 ? gl.RGBA16F : gl.RGBA8;
    const type = format === 2 ? gl.FLOAT : format === 1 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const filter = (format === 2 && !this._extFloatLinear) ? gl.NEAREST : gl.LINEAR;
    const depthInternal = depth === 1 ? gl.DEPTH_COMPONENT32F : gl.DEPTH_COMPONENT24;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.rtTex[slot] = tex;
    if (samples > 1) {
      const mc = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, mc);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, internal, w, h);
      const md = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, md);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, depthInternal, w, h);
      const mf = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, mf);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, mc);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, md);
      const rf = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, rf);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.rtMsaaColor[slot] = mc;
      this.rtMsaaDepth[slot] = md;
      this.rtFbo[slot] = mf;
      this.rtResolveFbo[slot] = rf;
      this.rtDepth[slot] = null;
    } else {
      const dr = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, dr);
      gl.renderbufferStorage(gl.RENDERBUFFER, depthInternal, w, h);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dr);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.rtDepth[slot] = dr;
      this.rtFbo[slot] = f;
      this.rtResolveFbo[slot] = f;
      this.rtMsaaColor[slot] = null;
      this.rtMsaaDepth[slot] = null;
    }
    this.rtSig[slot] = sig;
    this._bound2D.fill(null);
    this._activeUnit = -1;
  }

  _resolveRt(slot, info) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.rtFbo[slot]);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.rtResolveFbo[slot]);
    gl.blitFramebuffer(0, 0, info.width, info.height, 0, 0, info.width, info.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  _presentRt(slot, info, w, h) {
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    if (info.format === 0) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.rtResolveFbo[slot]);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, info.width, info.height, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.progPost);
      gl.uniform1i(this.uPost.u_src, 0);
      gl.uniform2f(this.uPost.u_texel, 1 / w, 1 / h);
      gl.uniform1i(this.uPost.u_op, 0);
      gl.uniform1i(this.uPost.u_mode, 0);
      gl.uniform4f(this.uPost.u_p0, 1, 2.2, 1, 0);
      gl.uniform4f(this.uPost.u_p1, 0, 0, 0, 0);
      gl.bindVertexArray(this.emptyVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.rtTex[slot]);
      this._bound2D[0] = this.rtTex[slot];
      this._activeUnit = 0;
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.depthMask(true);
  }
}
