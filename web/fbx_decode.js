// FBX decoder backed by dist/fbx_decode.wasm (zero imports).
//
// L1: geometry meshes in the engine's 64-byte Vtx layout (pos3/nrm3/uv2/
//     tangent4/color4) + sequential u32 indices, one Vtx per triangle corner.
// L2: node hierarchy (with ufbx-evaluated TRS quaternions), materials
//     (PBR with FBX Lambert/Phong fallbacks), referenced/embedded textures,
//     skin deformers (clusters, geometry_to_bone, per-corner joint/weights),
//     and animation stacks (per-component keyframes with tangents).
//
// buildGlb() maps a decoded scene into a binary glTF that the engine's
// existing glTF importer consumes: skins (JOINTS_0/WEIGHTS_0 + IBM),
// CUBICSPLINE/LINEAR animation clips and pbrMetallicRoughness materials.
// Deliberately unsupported in L2: blend shapes / morph targets (blend-weight
// animation channels are dropped), material texture BINDINGS into the engine
// texture table (embedded image bytes are preserved as glTF images and
// referenced filenames are surfaced via decodeScene().textures), dual
// quaternion skinning, and per-face material splitting of SKINNED meshes
// (engine skinning requires a single primitive, so the first material wins).

export function createFbxDecoder(instance) {
  const inst = instance && instance.instance ? instance.instance : instance;
  const ex = inst.exports;
  for (const name of [
    'bsf_open', 'bsf_close', 'bsf_mesh_count', 'bsf_mesh_info', 'bsf_mesh_data',
    'bs_alloc', 'bs_reset', 'memory',
  ]) {
    if (!(name in ex)) {
      throw new Error(`fbx decoder WASM is missing export: ${name}`);
    }
  }

  const u8 = (p, n) => new Uint8Array(ex.memory.buffer, p, n);
  const u32 = (p, n) => new Uint32Array(ex.memory.buffer, p, n);
  const f32 = (p, n) => new Float32Array(ex.memory.buffer, p, n);
  const f64 = (p, n) => new Float64Array(ex.memory.buffer, p, n);
  const u32v = (p) => new DataView(ex.memory.buffer).getUint32(p, true);
  const NAME = 128;

  function readName(fn, ...args) {
    const p = ex.bs_alloc(NAME, 16);
    if (!p) throw new Error('fbx decoder out of memory');
    fn(...args, p, NAME);
    const bytes = u8(p, NAME);
    let n = 0;
    while (n < NAME && bytes[n] !== 0) n++;
    return textDecode(bytes.subarray(0, n));
  }

  function decodeScene(bytes) {
    ex.bs_reset();
    const inP = ex.bs_alloc(bytes.length, 16);
    if (!inP) { ex.bs_reset(); throw new Error('fbx decoder out of memory'); }
    u8(inP, bytes.length).set(bytes);
    const h = ex.bsf_open(inP, bytes.length);
    if (h < 0) { ex.bs_reset(); throw new Error(`fbx open failed (code ${h})`); }
    try {
      // ---- meshes (L1 payload + L2 per-corner materials/weights) ----
      const mc = ex.bsf_mesh_count(h);
      const meshes = [];
      const infoP = ex.bs_alloc(8 * 4, 16);
      for (let i = 0; i < mc; i++) {
        let rc = ex.bsf_mesh_info(h, i, infoP, 8);
        if (rc !== 0) throw new Error(`fbx mesh_info failed (code ${rc})`);
        const info = f32(infoP, 8);
        const ncorner = info[1]; // == index count == triangles * 3
        const vP = ex.bs_alloc(ncorner * 64, 16);
        const iP = ex.bs_alloc(ncorner * 4, 16);
        const a = ex.bs_alloc(4, 4), b = ex.bs_alloc(4, 4);
        if (!vP || !iP || !a || !b) throw new Error('fbx decoder out of memory');
        rc = ex.bsf_mesh_data(h, i, vP, ncorner, iP, ncorner, a, b);
        if (rc !== 0) throw new Error(`fbx mesh_data failed (code ${rc})`);
        const nv = u32v(a), ni = u32v(b);
        const mesh = {
          nv, ni,
          hasNormal: info[3] !== 0,
          hasUV: info[4] !== 0,
          hasTangent: info[6] !== 0,
          hasColor: info[7] !== 0,
          numMaterials: info[5] | 0,
          vertices: u8(vP, nv * 64).slice(),
          indices: u32(iP, ni).slice(),
          cornerMat: null,
          joints: null,
          weights: null,
        };
        if (ex.bsf_mesh_corner_mat) {
          const cmP = ex.bs_alloc(ni * 4, 16);
          if (!cmP) throw new Error('fbx decoder out of memory');
          rc = ex.bsf_mesh_corner_mat(h, i, cmP, ni);
          if (rc === 0) mesh.cornerMat = u32(cmP, ni).slice();
          else if (rc !== -2) throw new Error(`fbx mesh_corner_mat failed (code ${rc})`);
        }
        if (ex.bsf_mesh_weights) {
          const jP = ex.bs_alloc(ni * 4 * 4, 16);
          const wP = ex.bs_alloc(ni * 4 * 4, 16);
          if (!jP || !wP) throw new Error('fbx decoder out of memory');
          rc = ex.bsf_mesh_weights(h, i, jP, wP, ni * 4);
          if (rc === 0) {
            mesh.joints = u32(jP, ni * 4).slice();
            mesh.weights = f32(wP, ni * 4).slice();
          } else if (rc !== -2) throw new Error(`fbx mesh_weights failed (code ${rc})`);
        }
        meshes.push(mesh);
      }

      // ---- nodes ----
      const nodes = [];
      if (ex.bsf_node_count) {
        const nc = ex.bsf_node_count(h);
        const dP = ex.bs_alloc(16 * 8, 16);
        if (!dP) throw new Error('fbx decoder out of memory');
        for (let i = 0; i < nc; i++) {
          const rc = ex.bsf_node_info(h, i, dP, 16);
          if (rc !== 0) throw new Error(`fbx node_info failed (code ${rc})`);
          const d = f64(dP, 16);
          nodes.push({
            name: readName(ex.bsf_node_name, h, i),
            parent: d[0] > 0 ? d[0] - 1 : -1,
            translation: [d[1], d[2], d[3]],
            rotation: [d[4], d[5], d[6], d[7]], // xyzw quaternion (ufbx-evaluated)
            scale: [d[8], d[9], d[10]],
            mesh: d[11] > 0 ? d[11] - 1 : -1,
            skin: d[12] > 0 ? d[12] - 1 : -1,
            bone: d[13] !== 0,
            rotationOrder: d[14] | 0,
          });
        }
      }

      // ---- materials ----
      const materials = [];
      if (ex.bsf_material_count) {
        const n = ex.bsf_material_count(h);
        const fp = ex.bs_alloc(16 * 4, 16);
        const ip = ex.bs_alloc(4, 4);
        if (!fp || !ip) throw new Error('fbx decoder out of memory');
        for (let i = 0; i < n; i++) {
          const rc = ex.bsf_material_info(h, i, fp, 12);
          if (rc !== 0) throw new Error(`fbx material_info failed (code ${rc})`);
          const m = f32(fp, 12);
          const textures = [-1, -1, -1, -1];
          // bsf_material_texture writes texture index + 1 (0 = none); the
          // scene representation uses texture index or -1.
          if (ex.bsf_material_texture) {
            const i32 = new Int32Array(ex.memory.buffer, ip, 1);
            for (let t = 0; t < 4; t++) {
              i32[0] = -1;
              if (ex.bsf_material_texture(h, i, t, ip) === 0) {
                const v = i32[0];
                textures[t] = v > 0 ? v - 1 : -1;
              }
            }
          }
          materials.push({
            name: readName(ex.bsf_material_name, h, i),
            baseColor: [m[0], m[1], m[2], m[3]],
            metallic: m[4],
            roughness: m[5],
            emissive: [m[6], m[7], m[8]],
            emissiveStrength: m[9],
            doubleSided: m[10] !== 0,
            shader: m[11] | 0,
            textures, // [baseColor, metallicRough, normal, emissive] texture idx or -1
          });
        }
      }

      // ---- textures ----
      const textures = [];
      if (ex.bsf_texture_count) {
        const n = ex.bsf_texture_count(h);
        const fp = ex.bs_alloc(4 * 4, 16);
        if (!fp) throw new Error('fbx decoder out of memory');
        for (let i = 0; i < n; i++) {
          const rc = ex.bsf_texture_info(h, i, fp, 4);
          if (rc !== 0) throw new Error(`fbx texture_info failed (code ${rc})`);
          const t = f32(fp, 4);
          let content = null;
          if (t[3] !== 0 && ex.bsf_texture_content) {
            const size = t[1] | 0;
            const cp = ex.bs_alloc(size || 1, 16);
            if (!cp) throw new Error('fbx decoder out of memory');
            if (ex.bsf_texture_content(h, i, cp, size) >= 0) content = u8(cp, size).slice();
          }
          textures.push({ name: readName(ex.bsf_texture_name, h, i), type: t[0] | 0, content });
        }
      }

      // ---- skins ----
      const skins = [];
      if (ex.bsf_skin_count) {
        const n = ex.bsf_skin_count(h);
        const dp = ex.bs_alloc(8 * 8, 16);
        const mp = ex.bs_alloc(16 * 4, 16);
        if (!dp || !mp) throw new Error('fbx decoder out of memory');
        for (let i = 0; i < n; i++) {
          let rc = ex.bsf_skin_info(h, i, dp, 3);
          if (rc !== 0) throw new Error(`fbx skin_info failed (code ${rc})`);
          const d = f64(dp, 3);
          const clusters = [];
          const cn = d[0] | 0;
          for (let c = 0; c < cn; c++) {
            rc = ex.bsf_skin_cluster_info(h, i, c, dp, 2);
            if (rc !== 0) throw new Error(`fbx skin_cluster_info failed (code ${rc})`);
            const bone = f64(dp, 1)[0] - 1;
            rc = ex.bsf_skin_cluster_matrix(h, i, c, mp, 16);
            if (rc !== 0) throw new Error(`fbx skin_cluster_matrix failed (code ${rc})`);
            clusters.push({ bone, matrix: f32(mp, 16).slice() }); // row-major 4x4
          }
          skins.push({ mesh: d[1] > 0 ? d[1] - 1 : -1, maxWeights: d[2] | 0, clusters });
        }
      }

      // ---- animation stacks ----
      const stacks = [];
      if (ex.bsf_anim_stack_count) {
        const ns = ex.bsf_anim_stack_count(h);
        const dp = ex.bs_alloc(8 * 8, 16);
        if (!dp) throw new Error('fbx decoder out of memory');
        for (let s = 0; s < ns; s++) {
          let rc = ex.bsf_anim_info(h, s, dp, 3);
          if (rc !== 0) throw new Error(`fbx anim_info failed (code ${rc})`);
          const ai = f64(dp, 3).slice(0, 3);
          const props = [];
          const np = ex.bsf_anim_prop_count(h, s);
          for (let p = 0; p < np; p++) {
            rc = ex.bsf_anim_prop_info(h, s, p, dp, 8);
            if (rc !== 0) throw new Error(`fbx anim_prop_info failed (code ${rc})`);
            const pi = f64(dp, 8);
            const prop = {
              kind: pi[0] | 0,   // 1 = node TRS, 2 = blend weight, 0 = unsupported
              node: pi[1] | 0,
              prop: pi[2] | 0,   // 0 translation, 1 rotation, 2 scale, 3 weight
              defaults: [pi[3], pi[4], pi[5]],
              curves: [null, null, null],
            };
            for (let comp = 0; comp < 3; comp++) {
              const kc = ex.bsf_anim_curve_count(h, s, p, comp);
              if (kc === 0) continue;
              const cp = ex.bs_alloc(kc * 7 * 8, 16);
              if (!cp) throw new Error('fbx decoder out of memory');
              rc = ex.bsf_anim_curve(h, s, p, comp, cp, kc * 7);
              if (rc < 0) throw new Error(`fbx anim_curve failed (code ${rc})`);
              // [time, value, interp, left.dx, left.dy, right.dx, right.dy] per key
              prop.curves[comp] = f64(cp, kc * 7).slice();
            }
            props.push(prop);
          }
          stacks.push({ timeBegin: ai[0], timeEnd: ai[1], props });
        }
      }

      return { meshes, nodes, materials, textures, skins, stacks };
    } finally {
      ex.bsf_close(h);
      ex.bs_reset();
    }
  }

  const textDecode = (() => {
    const td = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
    return (bytes) => (td ? td.decode(bytes)
      : Array.from(bytes).map((c) => String.fromCharCode(c)).join(''));
  })();

  return {
    // L1 compatibility path: geometry only.
    decode(bytes) {
      return decodeScene(bytes).meshes;
    },
    decodeScene,
    // Binary glTF for the engine's glTF importer (skins + anims + materials).
    buildGlb(scene) {
      return buildFbxGlb(scene);
    },
  };
}

// ---------------------------------------------------------------------------
// glTF assembly
// ---------------------------------------------------------------------------

const FLOAT = 5126, UBYTE = 5121, USHORT = 5123, UINT = 5125;
const ARRAY = 34962, ELEMENT = 34963;
const MAX_JOINTS_PER_SKIN = 64;
const MAX_SAMPLERS_PER_ANIM = 128;

// FBX euler orders (ufbx: order XYZ means R = Z*Y*X, right-to-left).
const EULER_AXIS = [
  [0, 1, 2], [0, 2, 1], [1, 2, 0], [1, 0, 2], [2, 0, 1], [2, 1, 0],
];

function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
    a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function axisQuat(axis, rad) {
  const s = Math.sin(rad / 2), c = Math.cos(rad / 2);
  return [axis === 0 ? s : 0, axis === 1 ? s : 0, axis === 2 ? s : 0, c];
}

// euler deg per axis index -> quaternion [x,y,z,w], applying axes in the
// order listed and multiplying right-to-left (first listed applied first).
function eulerToQuat(eulerDeg, order) {
  const axes = EULER_AXIS[order] || EULER_AXIS[0];
  let q = [0, 0, 0, 1];
  for (const ax of axes) {
    q = quatMul(axisQuat(ax, eulerDeg[ax] * Math.PI / 180), q);
  }
  return q;
}

// dq/dt = 0.5 * q (x) (0, omega) for euler-rate omega (rad/s) in LOCAL axes,
// composed the same way as the euler itself (per-axis local contributions).
function eulerRateToQuatTan(q, eulerRateDeg, order) {
  const axes = EULER_AXIS[order] || EULER_AXIS[0];
  let w = [0, 0, 0];
  for (const ax of axes) {
    w[ax] += eulerRateDeg[ax] * Math.PI / 180;
  }
  const wq = [w[0], w[1], w[2], 0];
  const prod = quatMul(q, wq);
  return [0.5 * prod[0], 0.5 * prod[1], 0.5 * prod[2], 0.5 * prod[3]];
}

// FBX interp enum: 0/1 constant, 2 linear, 3 cubic (Hermite with dx/dy
// tangents: derivative = dy/dx of the stored control-handle delta).
// Keyframe layout from bsf_anim_curve: time, value, interp,
// left.dx, left.dy, right.dx, right.dy (handle vectors; slope = dy/dx).
function keySlopeRight(curve, k) {
  const i = k * 7;
  return curve[i + 5] !== 0 ? curve[i + 6] / curve[i + 5] : 0;
}
function keySlopeLeft(curve, k) {
  const i = k * 7;
  return curve[i + 3] !== 0 ? curve[i + 4] / curve[i + 3] : 0;
}

// Evaluate one scalar FBX curve at time t (keys sorted). Returns the value
// plus the in/out derivatives at t: at an exact key these are the key's own
// left/right tangents; mid-segment both are the local Hermite derivative.
function sampleCurve(curve, t) {
  const n = curve.length / 7;
  if (n === 0) return { value: 0, sIn: 0, sOut: 0, cubic: false };
  const eps = 1e-9 * (1 + Math.abs(t));
  for (let k = 0; k < n; k++) {
    if (Math.abs(curve[k * 7] - t) <= eps) {
      return {
        value: curve[k * 7 + 1],
        sIn: keySlopeLeft(curve, k),
        sOut: keySlopeRight(curve, k),
        cubic: curve[k * 7 + 2] === 3,
      };
    }
  }
  if (t <= curve[0]) {
    return { value: curve[1], sIn: keySlopeLeft(curve, 0), sOut: keySlopeRight(curve, 0), cubic: curve[2] === 3 };
  }
  if (t >= curve[(n - 1) * 7]) {
    const k = n - 1;
    return { value: curve[k * 7 + 1], sIn: keySlopeLeft(curve, k), sOut: keySlopeRight(curve, k), cubic: curve[k * 7 + 2] === 3 };
  }
  let i = 0;
  while (i + 2 < n && curve[(i + 1) * 7] <= t) i++;
  const k0 = i * 7, k1 = (i + 1) * 7;
  const t0 = curve[k0], t1 = curve[k1];
  const v0 = curve[k0 + 1], v1 = curve[k1 + 1];
  const interp = curve[k0 + 2];
  if (interp === 0 || interp === 1) return { value: v0, sIn: 0, sOut: 0, cubic: false };
  const dt = t1 - t0;
  const s = dt > 0 ? (t - t0) / dt : 0;
  if (interp !== 3) {
    return { value: v0 + (v1 - v0) * s, sIn: dt > 0 ? (v1 - v0) / dt : 0, sOut: dt > 0 ? (v1 - v0) / dt : 0, cubic: false };
  }
  const m0 = keySlopeRight(curve, i);
  const m1 = keySlopeLeft(curve, i + 1);
  const s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  const value = h00 * v0 + h10 * dt * m0 + h01 * v1 + h11 * dt * m1;
  const dh00 = 6 * s2 - 6 * s, dh10 = 3 * s2 - 4 * s + 1;
  const dh01 = -6 * s2 + 6 * s, dh11 = 3 * s2 - 2 * s;
  const slope = dt > 0 ? (dh00 * v0 + dh10 * dt * m0 + dh01 * v1 + dh11 * dt * m1) / dt : 0;
  return { value, sIn: slope, sOut: slope, cubic: true };
}

// Build a sampler for one (node, path): returns {input, outTriples, cubic} or
// null when no component has keys. Values/tangents are resampled onto the
// first keyed component's times (FBX files routinely share them).
function buildChannelSampler(curves, defaults) {
  let base = null;
  for (let c = 0; c < 3; c++) {
    if (curves[c] && curves[c].length >= 7) { base = curves[c]; break; }
  }
  if (!base) return null;
  const nKeys = base.length / 7;
  const times = new Float32Array(nKeys);
  for (let k = 0; k < nKeys; k++) times[k] = base[k * 7];

  let anyCubic = false;
  const comps = [];
  for (let c = 0; c < 3; c++) {
    const cr = curves[c];
    const vals = new Float32Array(nKeys);
    const ins = new Float32Array(nKeys);
    const outs = new Float32Array(nKeys);
    for (let k = 0; k < nKeys; k++) {
      const t = times[k];
      let v, dIn, dOut, cub;
      if (cr) {
        const s = sampleCurve(cr, t);
        v = s.value; dIn = s.sIn; dOut = s.sOut; cub = s.cubic;
      } else {
        v = defaults[c] || 0; dIn = 0; dOut = 0; cub = false;
      }
      if (cub) anyCubic = true;
      vals[k] = v; ins[k] = dIn; outs[k] = dOut;
    }
    comps.push({ vals, ins, outs });
  }
  return { times, comps, cubic: anyCubic };
}

export function buildFbxGlb(scene) {
  const { meshes, nodes, materials, textures, skins, stacks } = scene;
  const bin = [];
  let binLen = 0;
  const bufferViews = [];
  const accessors = [];
  const images = [];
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
  const addFloat = (arr, type, count, target, minMax) => {
    const view = addView(u8bytes(arr), target);
    const acc = { bufferView: view, componentType: FLOAT, count, type };
    if (minMax) { acc.min = minMax.min; acc.max = minMax.max; }
    accessors.push(acc);
    return accessors.length - 1;
  };

  // ---- node mapping (skip FBX scene-root node when unnamed) ----
  let rootFbx = -1;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].parent === -1) { rootFbx = i; break; }
  }
  const skip = rootFbx >= 0 && (nodes[rootFbx].name === '' || nodes[rootFbx].name === 'RootNode');
  const nodeMap = new Int32Array(nodes.length).fill(-1);
  const gltfNodes = [];
  for (let i = 0; i < nodes.length; i++) {
    if (skip && i === rootFbx) continue;
    nodeMap[i] = gltfNodes.length;
    const n = nodes[i];
    const skinned = n.skin >= 0 && n.mesh >= 0;
    const node = {};
    if (n.name) node.name = n.name;
    // Skinned mesh nodes keep the L1 identity convention: positions are
    // already mesh-local and the joint chain + IBM carry the skinning.
    if (!skinned) {
      if (n.translation.some((v) => v !== 0)) node.translation = n.translation;
      if (n.rotation[3] !== 1) node.rotation = n.rotation;
      if (n.scale.some((v) => v !== 1)) node.scale = n.scale;
    }
    gltfNodes.push(node);
  }
  for (let i = 0; i < nodes.length; i++) {
    if (nodeMap[i] < 0) continue;
    const n = nodes[i];
    const p = n.parent;
    if (p >= 0 && nodeMap[p] >= 0) {
      const pn = gltfNodes[nodeMap[p]];
      (pn.children || (pn.children = [])).push(nodeMap[i]);
    }
  }

  // ---- materials ----
  const gltfMaterials = materials.map((m) => {
    const mat = {
      name: m.name || undefined,
      pbrMetallicRoughness: {
        baseColorFactor: m.baseColor,
        metallicFactor: m.metallic,
        roughnessFactor: m.roughness,
      },
    };
    if (m.emissive.some((v) => v !== 0)) mat.emissiveFactor = m.emissive;
    if (m.doubleSided) mat.doubleSided = true;
    if (m.baseColor[3] < 1) mat.alphaMode = 'BLEND';
    return mat;
  });

  // ---- embedded texture images (bytes preserved; bindings are L3+) ----
  const imageOf = new Map();
  textures.forEach((t, ti) => {
    if (!t.content || t.content.length === 0) return;
    let mime = null;
    if (t.content[0] === 0x89 && t.content[1] === 0x50) mime = 'image/png';
    else if (t.content[0] === 0xff && t.content[1] === 0xd8) mime = 'image/jpeg';
    if (!mime) return;
    const view = addView(t.content);
    images.push({ bufferView: view, mimeType: mime, name: t.name || undefined });
    imageOf.set(ti, images.length - 1);
  });

  // ---- meshes + skins ----
  const gltfMeshes = [];
  const meshNodeHasSkin = [];
  const deinterleave = (mesh, from, to) => {
    const count = to - from;
    const v = new Float32Array(mesh.vertices.buffer, mesh.vertices.byteOffset, mesh.nv * 16);
    const pos = new Float32Array(count * 3);
    const nrm = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const tan = new Float32Array(count * 4);
    const col = new Float32Array(count * 4);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      const b = (from + i) * 16, o = i * 16;
      pos[i * 3] = v[b]; pos[i * 3 + 1] = v[b + 1]; pos[i * 3 + 2] = v[b + 2];
      nrm[i * 3] = v[b + 3]; nrm[i * 3 + 1] = v[b + 4]; nrm[i * 3 + 2] = v[b + 5];
      uv[i * 2] = v[b + 6]; uv[i * 2 + 1] = v[b + 7];
      tan[i * 4] = v[b + 8]; tan[i * 4 + 1] = v[b + 9]; tan[i * 4 + 2] = v[b + 10]; tan[i * 4 + 3] = v[b + 11];
      col[i * 4] = v[b + 12]; col[i * 4 + 1] = v[b + 13]; col[i * 4 + 2] = v[b + 14]; col[i * 4 + 3] = v[b + 15];
      void o;
      for (let k = 0; k < 3; k++) {
        const p = pos[i * 3 + k];
        if (p < min[k]) min[k] = p;
        if (p > max[k]) max[k] = p;
      }
    }
    return { pos, nrm, uv, tan, col, min, max };
  };

  const skinOfMesh = new Map();
  skins.forEach((sk, si) => { if (sk.mesh >= 0) if (!skinOfMesh.has(sk.mesh)) skinOfMesh.set(sk.mesh, si); });

  meshes.forEach((m, mi) => {
    const skinIdx = skinOfMesh.has(mi) ? skinOfMesh.get(mi) : -1;
    // Split unskinned meshes into primitives by contiguous material runs;
    // skinned meshes must stay a single primitive (engine skinning rule).
    const ranges = [];
    if (skinIdx >= 0 || !m.cornerMat) {
      ranges.push([0, m.ni]);
    } else {
      let start = 0;
      for (let c = 3; c <= m.ni; c += 3) {
        if (c === m.ni || m.cornerMat[c] !== m.cornerMat[start]) {
          ranges.push([start, c]);
          start = c;
        }
      }
    }
    const prims = ranges.map(([from, to]) => {
      const count = to - from;
      const attrs = deinterleave(m, from, to);
      const aPos = addFloat(attrs.pos, 'VEC3', count, ARRAY, { min: attrs.min, max: attrs.max });
      const aNrm = addFloat(attrs.nrm, 'VEC3', count, ARRAY);
      const aUV = addFloat(attrs.uv, 'VEC2', count, ARRAY);
      const aTan = addFloat(attrs.tan, 'VEC4', count, ARRAY);
      const aCol = addFloat(attrs.col, 'VEC4', count, ARRAY);
      const idx = new Uint32Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      const idxView = addView(u8bytes(idx), ELEMENT);
      accessors.push({ bufferView: idxView, componentType: UINT, count, type: 'SCALAR' });
      const attributes = { POSITION: aPos, NORMAL: aNrm, TEXCOORD_0: aUV, TANGENT: aTan, COLOR_0: aCol };
      const prim = { attributes, indices: accessors.length - 1, mode: 4 };
      if (m.cornerMat && m.cornerMat[from] > 0) prim.material = m.cornerMat[from] - 1;
      if (skinIdx >= 0 && m.joints) {
        const j = m.joints.subarray(from * 4, to * 4);
        const w = m.weights.subarray(from * 4, to * 4);
        // FLOAT components (like the engine's own m4 skin fixture): the
        // engine double-divides normalized integer weights, so raw floats
        // are the only format that lands as joints 0..63 / weights 0..1.
        const jf = new Float32Array(count * 4);
        const wf = new Float32Array(count * 4);
        for (let i = 0; i < count * 4; i++) {
          jf[i] = Math.max(0, Math.min(63, j[i] | 0));
          wf[i] = Math.max(0, Math.min(1, w[i]));
        }
        attributes.JOINTS_0 = addFloat(jf, 'VEC4', count, ARRAY);
        attributes.WEIGHTS_0 = addFloat(wf, 'VEC4', count, ARRAY);
      }
      return prim;
    });
    gltfMeshes.push({ primitives: prims });
    void mi;
  });

  // attach mesh + skin to nodes, build skins
  const gltfSkins = [];
  nodes.forEach((n, i) => {
    if (nodeMap[i] < 0) return;
    const gn = gltfNodes[nodeMap[i]];
    if (n.mesh >= 0) gn.mesh = n.mesh;
    if (n.mesh >= 0 && n.skin >= 0) {
      gn.skin = n.skin;
      meshNodeHasSkin.push(nodeMap[i]);
    }
  });
  skins.forEach((sk, si) => {
    const joints = [];
    const ibm = new Float32Array(sk.clusters.length * 16);
    let jointOfCluster = [];
    sk.clusters.forEach((cl, ci) => {
      if (cl.bone < 0 || nodeMap[cl.bone] < 0) return;
      if (joints.length >= MAX_JOINTS_PER_SKIN) return;
      jointOfCluster.push(ci);
      joints.push(nodeMap[cl.bone]);
      // row-major from C -> column-major for glTF, transposed
      const o = (joints.length - 1) * 16;
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          ibm[o + col * 4 + row] = cl.matrix[row * 4 + col];
        }
      }
    });
    void jointOfCluster;
    const acc = addFloat(ibm, 'MAT4', joints.length);
    gltfSkins.push({ joints, inverseBindMatrices: acc });
  });

  // ---- animations ----
  const gltfAnims = [];
  stacks.forEach((st) => {
    const samplers = [], channels = [];
    // Engine applies clips in creation order; a translation (TRS) clip also
    // writes uniform scale, so emit scale channels last to let animated
    // scale win over the static uniform scale baked into TRS keys.
    const props = st.props
      .map((prop, i) => ({ prop, i }))
      .sort((a, b) => (a.prop.kind - b.prop.kind) || (a.prop.prop - b.prop.prop) || (a.i - b.i))
      .map((x) => x.prop);
    props.forEach((prop) => {
      if (prop.kind !== 1 || samplers.length >= MAX_SAMPLERS_PER_ANIM) return;
      if (prop.node < 0 || nodeMap[prop.node] < 0) return;
      const sampler = buildChannelSampler(prop.curves, prop.defaults);
      if (!sampler) return;
      const nKeys = sampler.times.length;
      const path = prop.prop === 0 ? 'translation' : prop.prop === 1 ? 'rotation' : 'scale';
      let input, output, interp;
      if (path === 'rotation') {
        const node = nodes[prop.node];
        const order = node.rotationOrder | 0;
        const quatOut = new Float32Array(nKeys * (sampler.cubic ? 3 : 1) * 4);
        for (let k = 0; k < nKeys; k++) {
          const e = [sampler.comps[0].vals[k], sampler.comps[1].vals[k], sampler.comps[2].vals[k]];
          const q = eulerToQuat(e, order);
          const write = (slot, quat) => {
            const o = (k * (sampler.cubic ? 3 : 1) + slot) * 4;
            quatOut[o] = quat[0]; quatOut[o + 1] = quat[1]; quatOut[o + 2] = quat[2]; quatOut[o + 3] = quat[3];
          };
          if (!sampler.cubic) {
            write(0, q);
          } else {
            const tIn = eulerRateToQuatTan(q, [sampler.comps[0].ins[k], sampler.comps[1].ins[k], sampler.comps[2].ins[k]], order);
            const tOut = eulerRateToQuatTan(q, [sampler.comps[0].outs[k], sampler.comps[1].outs[k], sampler.comps[2].outs[k]], order);
            write(0, tIn); write(1, q); write(2, tOut);
          }
        }
        input = addFloat(sampler.times, 'SCALAR', nKeys);
        output = addFloat(quatOut, 'VEC4', nKeys * (sampler.cubic ? 3 : 1));
        interp = sampler.cubic ? 'CUBICSPLINE' : 'LINEAR';
      } else {
        const width = 3;
        const perKey = sampler.cubic ? 3 : 1;
        const out = new Float32Array(nKeys * perKey * width);
        for (let k = 0; k < nKeys; k++) {
          const put = (slot, x, y, z) => {
            const o = (k * perKey + slot) * width;
            out[o] = x; out[o + 1] = y; out[o + 2] = z;
          };
          const x = sampler.comps[0].vals[k], y = sampler.comps[1].vals[k], z = sampler.comps[2].vals[k];
          if (!sampler.cubic) {
            put(0, x, y, z);
          } else {
            put(0, sampler.comps[0].ins[k], sampler.comps[1].ins[k], sampler.comps[2].ins[k]);
            put(1, x, y, z);
            put(2, sampler.comps[0].outs[k], sampler.comps[1].outs[k], sampler.comps[2].outs[k]);
          }
        }
        input = addFloat(sampler.times, 'SCALAR', nKeys);
        output = addFloat(out, 'VEC3', nKeys * perKey);
        interp = sampler.cubic ? 'CUBICSPLINE' : 'LINEAR';
      }
      samplers.push({ input, interpolation: interp, output });
      channels.push({ sampler: samplers.length - 1, target: { node: nodeMap[prop.node], path } });
    });
    if (channels.length > 0) gltfAnims.push({ name: undefined, samplers, channels });
  });

  // ---- document ----
  align4();
  const roots = [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodeMap[i] < 0) continue;
    const n = nodes[i];
    if (n.parent < 0 || (skip && n.parent === rootFbx) || (n.parent >= 0 && nodeMap[n.parent] < 0)) roots.push(nodeMap[i]);
  }
  const doc = {
    asset: { version: '2.0', generator: 'Bloodstone fbxImport L2' },
    scene: 0,
    scenes: [{ nodes: roots }],
    nodes: gltfNodes,
    meshes: gltfMeshes,
    materials: gltfMaterials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };
  if (gltfSkins.length > 0) doc.skins = gltfSkins;
  if (gltfAnims.length > 0) doc.animations = gltfAnims;
  if (images.length > 0) doc.images = images;

  const jsonBuf = new TextEncoder().encode(JSON.stringify(doc));
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonChunk = new Uint8Array(jsonBuf.length + jsonPad);
  jsonChunk.set(jsonBuf);
  jsonChunk.fill(0x20, jsonBuf.length);
  const binChunk = new Uint8Array(binLen + ((4 - (binLen % 4)) % 4));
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

function u8bytes(a) {
  return new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
}

export async function loadFbxDecoder(url = 'dist/fbx_decode.wasm') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Could not load fbx decoder: ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return createFbxDecoder(instance);
}
