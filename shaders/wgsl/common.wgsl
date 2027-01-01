// Bloodstone W36: shared WGSL preamble for the WebGPU host.
// Prepended to main.wgsl, shadow.wgsl and passes.wgsl by web/wgpu.js
// (WGSL has no import mechanism). Holds the float4-packed FrameUniforms
// (identical field order to native/renderer.m MainFrameUniforms and
// web/wgl.js FW offsets), the frame-slot storage buffers and the skin /
// morph helpers ported verbatim from shaders/glsl/main.vert.glsl.
//
// WebGPU specifics: clip space is 0..1 z; @builtin(position) in fragments is
// top-left origin. Skinning data arrives through storage buffers instead of
// the GL host's RGBA32F palette texture (palette / morph_data) plus the
// per-instance skin_meta records web/wgpu.js rebuilds from the frame packet.

struct FrameUniforms {
  view_proj: mat4x4<f32>,
  camera_pos: vec4<f32>,
  ambient_sky: vec4<f32>,
  ambient_ground: vec4<f32>,
  ambient_intensity: vec4<f32>,   // x: intensity
  shadow_info: vec4<f32>,         // x: shadow_count, y: view_mode
  shadow_texel: array<vec4<f32>, 4>,
  shadow_vp: array<mat4x4<f32>, 24>,
  shadow_meta: array<vec4<f32>, 4>,
  csm_splits: vec4<f32>,
  csm_cam_fwd: vec4<f32>,
  dir_count: vec4<f32>,
  dir_direction: array<vec4<f32>, 4>,  // xyz: toward light, w: shadow slot + 1
  dir_color: array<vec4<f32>, 4>,      // xyz: color, w: intensity
  point_count: vec4<f32>,
  point_pos: array<vec4<f32>, 8>,
  point_color: array<vec4<f32>, 8>,    // w: intensity
  point_range: array<vec4<f32>, 8>,    // x: range, y: shadow slot + 1
  spot_count: vec4<f32>,
  spot_pos: array<vec4<f32>, 8>,
  spot_dir: array<vec4<f32>, 8>,       // w: shadow slot + 1
  spot_color: array<vec4<f32>, 8>,     // w: intensity
  spot_params: array<vec4<f32>, 8>,    // x: range, y: inner cos, z: outer cos
  hemi_count: vec4<f32>,
  hemi_sky: array<vec4<f32>, 2>,
  hemi_ground: array<vec4<f32>, 2>,    // w: intensity
  viewport: vec4<f32>,                 // xy: pixel size
  linear_out: vec4<f32>,               // x: 1 = linear output (pre-post)
  fog: vec4<f32>,                      // x: mode, y: density, z: near, w: far
  fog_color: vec4<f32>,
  env: vec4<f32>,                      // x: env active (0/1/2)
  probe_sh: array<vec4<f32>, 9>,
  probe_active: vec4<f32>,
  time: vec4<f32>,                     // x: shader time
  counts2: vec4<f32>,                  // x: mat_total, y: inst_total, z: batch mats, w: bg_mode
  bg_color: vec4<f32>,
  cam_forward: vec4<f32>,
  cam_params: vec4<f32>,               // x: fov, y: aspect, z: kind
  point_scale: vec4<f32>,              // x: height / (2 tan(fov/2)) (gl.js point size scale)
};

struct DrawInfo {
  draw_index: u32,
  mat_idx: i32,
  is_batch: u32,
  pad: u32,
};

struct ShadowPassUniforms {
  lvp: mat4x4<f32>,   // light view-proj for this slot/face (frame packet)
  pass_pad: vec4<f32>, // kept for alignment (meta is a WGSL reserved word)
};

// Per-sprite draw slot (gl.js sets these as uniforms per draw; WebGPU gets
// one 256-byte dynamic slot per sprite, back-to-front order pre-sorted host
// side exactly like gl.js).
struct SpriteUniforms {
  pos: vec4<f32>,      // xyz world position
  size_rot: vec4<f32>, // x: size, y: rotation radians
  color: vec4<f32>,
  has_map: vec4<f32>,  // x: 1 when the texture cache entry exists
  right: vec4<f32>,    // camera billboard right / up (gl.js math)
  up: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> instances: array<f32>;
@group(0) @binding(2) var<storage, read> materials: array<f32>;
@group(0) @binding(3) var<storage, read> batch_matrices: array<f32>;
@group(0) @binding(4) var<uniform> draw: DrawInfo;
// W36 per-face shadow view-projection, one 256-byte slot per (slot, face).
@group(0) @binding(5) var<uniform> shadow_pass: ShadowPassUniforms;
@group(0) @binding(6) var<uniform> sprite: SpriteUniforms;
// Pass records uploaded from the frame packet each render (SPEC 6.5).
@group(0) @binding(7) var<storage, read> point_data: array<u32>;    // stride 5
@group(0) @binding(8) var<storage, read> line2_data: array<u32>;    // stride 4
// Skinning pools rebuilt on animRevision / skinRevision / morphRevision.
@group(0) @binding(9) var<storage, read> skin_meta: array<u32>;     // stride 16 / instance
@group(0) @binding(10) var<storage, read> palette: array<vec4<f32>>;
@group(0) @binding(11) var<storage, read> morph_data: array<vec4<f32>>;

// skin_meta layout (u32 words, per instance slot):
//   0 palette base (vec4 index into palette)
//   1 morph base (vec4 index into morph_data)
//   2 morph target count
//   3 morph vertex count (row length)
//   4..11 morph weights (f32 bit patterns)
//   12 skin flag (frame word off+21 > 0)
//   13..15 pad
fn skin_meta_base_u32(instance: u32) -> u32 { return instance * 16u; }

fn load_mat4(buf: ptr<storage, array<f32>, read>, base: u32) -> mat4x4<f32> {
  return mat4x4<f32>(
    vec4<f32>(buf[base + 0u], buf[base + 1u], buf[base + 2u], buf[base + 3u]),
    vec4<f32>(buf[base + 4u], buf[base + 5u], buf[base + 6u], buf[base + 7u]),
    vec4<f32>(buf[base + 8u], buf[base + 9u], buf[base + 10u], buf[base + 11u]),
    vec4<f32>(buf[base + 12u], buf[base + 13u], buf[base + 14u], buf[base + 15u]),
  );
}

// Inverse-transpose 3x3, same cofactor/det decomposition as gl.js
// normalFromModel (column-major output columns u1, u2, u3 scaled by 1/det).
fn normal_from_model(m: mat4x4<f32>) -> mat3x3<f32> {
  let c0 = vec3<f32>(m[0].x, m[0].y, m[0].z);
  let c1 = vec3<f32>(m[1].x, m[1].y, m[1].z);
  let c2 = vec3<f32>(m[2].x, m[2].y, m[2].z);
  let u1 = cross(c1, c2);
  let det = dot(c0, u1);
  if (abs(det) < 1e-12) {
    return mat3x3<f32>(
      vec3<f32>(1.0, 0.0, 0.0),
      vec3<f32>(0.0, 1.0, 0.0),
      vec3<f32>(0.0, 0.0, 1.0),
    );
  }
  let inv = 1.0 / det;
  let u2 = cross(c2, c0);
  let u3 = cross(c0, c1);
  return mat3x3<f32>(u1 * inv, u2 * inv, u3 * inv);
}

// ---- Skinning / morph (port of main.vert.glsl bs_* order) ----
// GL reads texelFetch(u_palette, ivec2(joint*4 + i, 0)) and
// texelFetch(u_morph_tex, ivec2(gl_VertexID, t*2[+1])); the storage-buffer
// layout web/wgpu.js builds is row-major: morph row (t*2 + half) starts at
// morphBase + (t*2 + half)*nv, palette column i at paletteBase + joint*4 + i.

fn bs_morph_pos(p: vec3<f32>, vid: u32, m: u32) -> vec3<f32> {
  let cnt = skin_meta[m + 2u];
  let base = skin_meta[m + 1u];
  let nv = skin_meta[m + 3u];
  var out = p;
  for (var t: u32 = 0u; t < 8u; t++) {
    if (t >= cnt) {
      break;
    }
    let w = bitcast<f32>(skin_meta[m + 4u + t]);
    if (w == 0.0) {
      continue;
    }
    out += w * morph_data[base + (t * 2u) * nv + vid].xyz;
  }
  return out;
}

fn bs_morph_nrm(n: vec3<f32>, vid: u32, m: u32) -> vec3<f32> {
  let cnt = skin_meta[m + 2u];
  let base = skin_meta[m + 1u];
  let nv = skin_meta[m + 3u];
  var out = n;
  for (var t: u32 = 0u; t < 8u; t++) {
    if (t >= cnt) {
      break;
    }
    let w = bitcast<f32>(skin_meta[m + 4u + t]);
    if (w == 0.0) {
      continue;
    }
    out += w * morph_data[base + (t * 2u + 1u) * nv + vid].xyz;
  }
  return out;
}

fn skin_joint_matrix(m: u32, joint: u32) -> mat4x4<f32> {
  let col = skin_meta[m] + joint * 4u;
  return mat4x4<f32>(palette[col], palette[col + 1u], palette[col + 2u], palette[col + 3u]);
}

fn bs_skin_pos(p: vec4<f32>, joints: vec4<u32>, weights: vec4<f32>, m: u32) -> vec4<f32> {
  var sp = vec4<f32>(0.0);
  for (var j: u32 = 0u; j < 4u; j++) {
    let w = weights[j];
    if (w == 0.0) {
      continue;
    }
    sp += w * (skin_joint_matrix(m, joints[j]) * p);
  }
  return sp;
}

fn bs_skin_nrm(n: vec3<f32>, joints: vec4<u32>, weights: vec4<f32>, m: u32) -> vec3<f32> {
  var sn = vec3<f32>(0.0);
  for (var j: u32 = 0u; j < 4u; j++) {
    let w = weights[j];
    if (w == 0.0) {
      continue;
    }
    let pal = skin_joint_matrix(m, joints[j]);
    sn += w * (mat3x3<f32>(pal[0].xyz, pal[1].xyz, pal[2].xyz) * n);
  }
  return sn;
}
