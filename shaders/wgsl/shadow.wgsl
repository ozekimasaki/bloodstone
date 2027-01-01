// Bloodstone W36: shadow map passes (WebGPU host).
// Port of shaders/glsl/shadow.vert.glsl + shadow.frag.glsl +
// shadow_vsm.frag.glsl + shadow_inst.vert.glsl + blur.frag.glsl, mirroring
// the Metal host (native/renderer.m + shaders/msl/shaders.metal, verified
// parity under the same 0..1 clip convention).
//
// WebGPU has no polygon offset: the GL host's gl.polygonOffset(1.5, 2.0) is
// emulated in fs_depth via frag_depth (factor*max(|dz/dx|,|dz/dy|) +
// units*r, r = 1/2^24). fs_vsm stores the raw interpolated depth like the
// MSL host (shadow_vsm_fragment reads in.position.z) — the offset is ~1e-7,
// far below RG16F moment precision.

@group(1) @binding(0) var albedo_tex: texture_2d<f32>;
@group(1) @binding(5) var albedo_samp: sampler;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) @interpolate(flat) mat_idx: i32,
  // (clip.z, clip.w) perspective-interpolated; the fragment recovers the
  // exact window depth as z/w instead of interpolating it linearly, and
  // takes the slope from that (dpdx(@builtin(position).z) is UB in WGSL).
  @location(2) clipzw: vec2<f32>,
};

// Per-material shadow discard params, same defaults as web/gl.js when the
// material index is -1 (mask off, base alpha 1, cutoff 0.5, identity uv).
struct ShadowMat {
  mask: bool,
  base_alpha: f32,
  cutoff: f32,
  uv_x: f32,
  uv_y: f32,
  uv_z: f32,
  uv_w: f32,
  r_x: f32,
  r_y: f32,
  r_z: f32,
  r_w: f32,
};

fn shadow_mat(idx: i32) -> ShadowMat {
  var m: ShadowMat;
  m.mask = false;
  m.base_alpha = 1.0;
  m.cutoff = 0.5;
  m.uv_x = 0.0;
  m.uv_y = 0.0;
  m.uv_z = 1.0;
  m.uv_w = 1.0;
  m.r_x = 1.0;
  m.r_y = 0.0;
  m.r_z = 0.0;
  m.r_w = 1.0;
  if (idx >= 0) {
    let o = u32(idx) * 64u;
    let flags = i32(materials[o + 15u]);
    m.mask = (flags & 1) != 0;
    m.base_alpha = materials[o + 4u];
    m.cutoff = materials[o + 21u];
    m.uv_x = materials[o + 24u];
    m.uv_y = materials[o + 25u];
    m.uv_z = materials[o + 26u];
    m.uv_w = materials[o + 27u];
    m.r_x = materials[o + 28u];
    m.r_y = materials[o + 29u];
    m.r_z = materials[o + 30u];
    m.r_w = materials[o + 31u];
  }
  return m;
}

fn shadow_uv(raw: vec2<f32>, m: ShadowMat) -> vec2<f32> {
  let uv_s = raw * vec2<f32>(m.uv_z, m.uv_w);
  return vec2<f32>(m.r_x * uv_s.x + m.r_y * uv_s.y,
                   m.r_z * uv_s.x + m.r_w * uv_s.y) + vec2<f32>(m.uv_x, m.uv_y);
}

@vertex
fn vs_main(
  @location(0) position: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(5) joints: vec4<u32>,
  @location(6) weights: vec4<f32>,
  @builtin(vertex_index) vid: u32,
) -> VsOut {
  let inst = draw.draw_index;
  let off = inst * 32u;
  let m = skin_meta_base_u32(inst);
  var pos = position;
  if (skin_meta[m + 2u] > 0u) {
    pos = bs_morph_pos(pos, vid, m);
  }
  if (skin_meta[m + 12u] != 0u) {
    pos = bs_skin_pos(vec4<f32>(pos, 1.0), joints, weights, m).xyz;
  }
  let sm = shadow_mat(draw.mat_idx);
  var out: VsOut;
  out.uv = shadow_uv(uv, sm);
  let model = load_mat4(&instances, off);
  let cp = shadow_pass.lvp * model * vec4<f32>(pos, 1.0);
  out.position = cp;
  out.clipzw = cp.zw;
  out.mat_idx = draw.mat_idx;
  return out;
}

// Batch casters: model from the instancer matrix pool (shadow_inst.vert.glsl
// fed per-instance matrix attributes; batch matrices live in storage here).
@vertex
fn vs_batch(
  @location(0) position: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @builtin(instance_index) instance_index: u32,
) -> VsOut {
  let sm = shadow_mat(draw.mat_idx);
  var out: VsOut;
  out.uv = shadow_uv(uv, sm);
  let model = load_mat4(&batch_matrices, (draw.draw_index + instance_index) * 16u);
  let cp = shadow_pass.lvp * model * vec4<f32>(position, 1.0);
  out.position = cp;
  out.clipzw = cp.zw;
  out.mat_idx = draw.mat_idx;
  return out;
}

fn masked(in: VsOut) -> bool {
  // Sample unconditionally (implicit-LOD sampling wants uniform flow); when
  // masking is off the material is bound to the white texture anyway.
  let sm = shadow_mat(in.mat_idx);
  let a = sm.base_alpha * textureSample(albedo_tex, albedo_samp, in.uv).a;
  return sm.mask && a < sm.cutoff;
}

const DEPTH_MIN_RES = 1.0 / 16777216.0; // depth24 step ≈ GL polygon offset r

@fragment
fn fs_depth(in: VsOut) -> @builtin(frag_depth) f32 {
  // gl.polygonOffset(1.5, 2.0) equivalent applied to the window depth,
  // computed before the discard so the slope terms stay in uniform flow.
  let z = in.clipzw.x / in.clipzw.y;
  let slope = max(abs(dpdx(z)), abs(dpdy(z)));
  let biased = z + (1.5 * slope + 2.0 * DEPTH_MIN_RES);
  if (masked(in)) {
    discard;
  }
  return biased;
}

// VSM moments: (z, z^2) into RG16F, like shadow_vsm.frag.glsl reading
// gl_FragCoord.z (the MSL host uses the raw interpolated position.z).
@fragment
fn fs_vsm(in: VsOut) -> @location(0) vec4<f32> {
  if (masked(in)) {
    discard;
  }
  let z = in.position.z;
  return vec4<f32>(z, z * z, 0.0, 1.0);
}
