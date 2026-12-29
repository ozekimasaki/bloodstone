const SHADER_FILES = [
  'fullscreen.vert.glsl',
  'sky.frag.glsl',
  'shadow.vert.glsl',
  'shadow.frag.glsl',
  'main.vert.glsl',
  'main.frag.glsl',
  'line.vert.glsl',
  'line.frag.glsl',
];

const SHADOW_SIZE = 2048;
const VERTEX_STRIDE = 32;
const SELECTION_COLOR = [0.30, 0.90, 1.00];
const SELECTION_MARGIN = 0.04;

const MAX_SHADOWS = 2;
const MAX_INSTANCES = 1024;
const LIGHT_STRIDE = 24;
const MATERIAL_STRIDE = 32;
const INSTANCE_STRIDE = 32;
const SHADOW_STRIDE = 24;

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
      const res = await fetch(new URL(file, base));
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

    this._dirDir = new Float32Array(4 * 3);
    this._dirColor = new Float32Array(4 * 3);
    this._dirIntensity = new Float32Array(4);
    this._dirShadow = new Int32Array(4);
    this._pointPos = new Float32Array(8 * 3);
    this._pointColor = new Float32Array(8 * 3);
    this._pointIntensity = new Float32Array(8);
    this._pointRange = new Float32Array(8);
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
    this._shadowVp = new Float32Array(MAX_SHADOWS * 16);
    this._shadowTexel = new Float32Array(MAX_SHADOWS * 4);
    for (let s = 0; s < MAX_SHADOWS; s++) {
      this._shadowVp[s * 16] = 1;
      this._shadowVp[s * 16 + 5] = 1;
      this._shadowVp[s * 16 + 10] = 1;
      this._shadowVp[s * 16 + 15] = 1;
      this._shadowTexel[s * 4] = 1 / SHADOW_SIZE;
      this._shadowTexel[s * 4 + 1] = 1 / SHADOW_SIZE;
      this._shadowTexel[s * 4 + 3] = 0.0015;
    }

    this._lineBuf = new Float32Array(24 * 3);
    this._shadowKeyValid = false;
    this.shadowPasses = 0;
    this.shadowSkips = 0;
    this.lastDraws = { shadowPass: 0, shadowDraws: 0, sceneDraws: 0, lineDraws: 0, skyDraws: 0 };
    this._skShadowCount = -1;
    this._skSceneRev = -1;
    this._skMeshRev = -1;
    this._skMatRev = -1;
    this._skVP = new Float32Array(MAX_SHADOWS * 16);
    this._skTex = new Float32Array(MAX_SHADOWS * 4);
    this._skCasterCount = -1;
    this._skCasterMesh = new Int32Array(MAX_INSTANCES);
    this._skCasterMat = new Int32Array(MAX_INSTANCES);
    this._skCasterFlag = new Int32Array(MAX_INSTANCES);
    this._skCasterModels = new Float32Array(MAX_INSTANCES * 16);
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
    this.progShadow = linkProgram(gl, s['shadow.vert.glsl'], s['shadow.frag.glsl'], [[0, 'a_position']], 'Shadow');
    this.progMain = linkProgram(gl, s['main.vert.glsl'], s['main.frag.glsl'], [[0, 'a_position'], [1, 'a_normal'], [2, 'a_uv']], 'Main');
    this.progLine = linkProgram(gl, s['line.vert.glsl'], s['line.frag.glsl'], [[0, 'a_position']], 'Lines');
    this.uShadow = collectUniforms(gl, this.progShadow);
    this.uMain = collectUniforms(gl, this.progMain);
    this.uLine = collectUniforms(gl, this.progLine);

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
    for (let slot = 0; slot < MAX_SHADOWS; slot++) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error(`Could not create shadow framebuffer ${slot} (0x${status.toString(16)}).`);
      }
      this.shadowTex.push(tex);
      this.shadowFbo.push(fbo);
    }

    this.meshes = [];
    this.meshRevision = -1;
  }

  async restore() {
    this._createResources();
    this.syncMeshes();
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
      gl.bindVertexArray(null);
      meshes[i] = { vao, vbo, ibo, indexCount: data.indexCount };
    }
    this.meshes = meshes;
    this.meshRevision = rev;
  }

  _shadowKeyMatches(frame, instBase, instTotal, shadowCount, shadowBase, sceneRev, meshRev, matRev) {
    if (!this._shadowKeyValid) return false;
    if (shadowCount !== this._skShadowCount || sceneRev !== this._skSceneRev || meshRev !== this._skMeshRev || matRev !== this._skMatRev) {
      return false;
    }
    const vpCache = this._skVP;
    const texCache = this._skTex;
    for (let s = 0; s < shadowCount; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      for (let k = 0; k < 16; k++) {
        if (frame[soff + 8 + k] !== vpCache[s * 16 + k]) return false;
      }
      for (let k = 0; k < 4; k++) {
        if (frame[soff + 1 + k] !== texCache[s * 4 + k]) return false;
      }
    }
    const meshCache = this._skCasterMesh;
    const matCache = this._skCasterMat;
    const flagCache = this._skCasterFlag;
    const modelCache = this._skCasterModels;
    let ci = 0;
    for (let i = 0; i < instTotal; i++) {
      const off = instBase + i * INSTANCE_STRIDE;
      const cast = frame[off + 19] | 0;
      if (cast === 0) continue;
      if (ci >= this._skCasterCount) return false;
      if ((frame[off + 17] | 0) !== meshCache[ci] || (frame[off + 16] | 0) !== matCache[ci] || cast !== flagCache[ci]) {
        return false;
      }
      const base = ci * 16;
      for (let j = 0; j < 16; j++) {
        if (frame[off + j] !== modelCache[base + j]) return false;
      }
      ci++;
    }
    return ci === this._skCasterCount;
  }

  _cacheShadowKey(frame, instBase, instTotal, shadowCount, shadowBase, sceneRev, meshRev, matRev) {
    this._shadowKeyValid = true;
    this._skShadowCount = shadowCount;
    this._skSceneRev = sceneRev;
    this._skMeshRev = meshRev;
    this._skMatRev = matRev;
    for (let s = 0; s < shadowCount; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      for (let k = 0; k < 16; k++) this._skVP[s * 16 + k] = frame[soff + 8 + k];
      for (let k = 0; k < 4; k++) this._skTex[s * 4 + k] = frame[soff + 1 + k];
    }
    let ci = 0;
    for (let i = 0; i < instTotal; i++) {
      const off = instBase + i * INSTANCE_STRIDE;
      const cast = frame[off + 19] | 0;
      if (cast === 0) continue;
      if (ci >= MAX_INSTANCES) break;
      this._skCasterMesh[ci] = frame[off + 17] | 0;
      this._skCasterMat[ci] = frame[off + 16] | 0;
      this._skCasterFlag[ci] = cast;
      const base = ci * 16;
      for (let j = 0; j < 16; j++) this._skCasterModels[base + j] = frame[off + j];
      ci++;
    }
    this._skCasterCount = ci;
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

    const frame = this.engine.buildFrameView(width, height, false);
    const viewMode = frame[7] | 0;
    const time = frame[6];
    const sceneRev = this.engine.sceneRevision();
    const meshRev = this.engine.meshRevision();
    const matRev = this.engine.materialRevision();

    const lightBase = frame[96] | 0;
    const lightTotal = Math.min(frame[97] | 0, 32);
    const matBase = frame[98] | 0;
    const matTotal = Math.min(frame[99] | 0, 256);
    const instBase = frame[100] | 0;
    const instTotal = Math.min(frame[101] | 0, MAX_INSTANCES);
    const shadowBase = frame[102] | 0;
    const shadowTotal = Math.min(frame[103] | 0, MAX_SHADOWS);

    const dirDir = this._dirDir;
    const dirColor = this._dirColor;
    const dirIntensity = this._dirIntensity;
    const dirShadow = this._dirShadow;
    let dirCount = 0;
    const pointPos = this._pointPos;
    const pointColor = this._pointColor;
    const pointIntensity = this._pointIntensity;
    const pointRange = this._pointRange;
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
    for (let s = 0; s < shadowTotal; s++) {
      const soff = shadowBase + s * SHADOW_STRIDE;
      shadowTexel[s * 4] = frame[soff + 1];
      shadowTexel[s * 4 + 1] = frame[soff + 2];
      shadowTexel[s * 4 + 2] = frame[soff + 3];
      shadowTexel[s * 4 + 3] = frame[soff + 4];
      for (let k = 0; k < 16; k++) shadowVp[s * 16 + k] = frame[soff + 8 + k];
    }

    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    const draws = { shadowPass: 0, shadowDraws: 0, sceneDraws: 0, lineDraws: 0, skyDraws: 0 };
    if (shadowTotal > 0) {
      if (!this._shadowKeyMatches(frame, instBase, instTotal, shadowTotal, shadowBase, sceneRev, meshRev, matRev)) {
        this.shadowPasses += 1;
        draws.shadowPass = 1;
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.clearDepth(1.0);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2.0);
        gl.useProgram(this.progShadow);
        for (let s = 0; s < shadowTotal; s++) {
          const soff = shadowBase + s * SHADOW_STRIDE;
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo[s]);
          gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
          gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.uniformMatrix4fv(this.uShadow.u_light_view_proj, false, frame.subarray(soff + 8, soff + 24));
          let boundMesh = -1;
          for (let i = 0; i < instTotal; i++) {
            const off = instBase + i * INSTANCE_STRIDE;
            if ((frame[off + 19] | 0) === 0) continue;
            const meshIdx = frame[off + 17] | 0;
            const mesh = this.meshes[meshIdx];
            if (!mesh) continue;
            if (boundMesh !== meshIdx) {
              gl.bindVertexArray(mesh.vao);
              boundMesh = meshIdx;
            }
            gl.uniformMatrix4fv(this.uShadow.u_model, false, frame.subarray(off, off + 16));
            gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
            draws.shadowDraws += 1;
          }
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
        this._cacheShadowKey(frame, instBase, instTotal, shadowTotal, shadowBase, sceneRev, meshRev, matRev);
      } else {
        this.shadowSkips += 1;
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.progSky);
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
    gl.uniform1i(u.u_shadow_count, shadowTotal);
    gl.uniformMatrix4fv(u.u_shadow_vp, false, shadowVp);
    gl.uniform4fv(u.u_shadow_texel, shadowTexel);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex[0]);
    gl.uniform1i(u.u_shadow_map0, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex[1]);
    gl.uniform1i(u.u_shadow_map1, 1);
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
    gl.uniform1f(u.u_time, time);
    gl.uniformMatrix4fv(u.u_view_proj, false, frame.subarray(32, 48));

    const normalTmp = this._normalTmp;
    let boundMesh = -1;
    for (let i = 0; i < instTotal; i++) {
      const off = instBase + i * INSTANCE_STRIDE;
      const meshIdx = frame[off + 17] | 0;
      const mesh = this.meshes[meshIdx];
      if (!mesh) continue;
      if (boundMesh !== meshIdx) {
        gl.bindVertexArray(mesh.vao);
        boundMesh = meshIdx;
      }
      const model = frame.subarray(off, off + 16);
      gl.uniformMatrix4fv(u.u_model, false, model);
      gl.uniformMatrix3fv(u.u_normal_matrix, false, normalFromModel(model, normalTmp));
      let matIdx = frame[off + 16] | 0;
      if (matIdx < 0 || matIdx >= matTotal) matIdx = 0;
      const moff = matBase + matIdx * MATERIAL_STRIDE;
      gl.uniform4f(u.u_base_color, frame[moff + 1], frame[moff + 2], frame[moff + 3], frame[moff + 4]);
      gl.uniform1f(u.u_metallic, frame[moff + 5]);
      gl.uniform1f(u.u_roughness, frame[moff + 6]);
      gl.uniform3f(u.u_emissive, frame[moff + 7], frame[moff + 8], frame[moff + 9]);
      gl.uniform1f(u.u_emissive_strength, frame[moff + 10]);
      gl.uniform1i(u.u_mat_kind, frame[moff] | 0);
      gl.uniform4f(u.u_params, frame[moff + 11], frame[moff + 12], frame[moff + 13], frame[moff + 14]);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
      draws.sceneDraws += 1;
    }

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

    gl.bindVertexArray(null);
    this.lastDraws = draws;
  }
}
