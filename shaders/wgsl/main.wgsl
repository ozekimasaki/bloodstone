// Bloodstone W36: main PBR pass (WebGPU host).
// Port of shaders/glsl/main.vert.glsl + main.frag.glsl. SPEC §12: identical
// constants, function decomposition and computation order to the GLSL host.
// The FrameUniforms / storage binding preamble lives in common.wgsl (prepended
// by web/wgpu.js). Clip space is 0..1 (frame built with clipZeroToOne=true).
// Canvas format is bgra8unorm (non-srgb); gamma is written here, all packet
// colors are linear. Shadow maps sample with the WebGPU row flip (mirror of
// the Metal host), skinning/morphs read the storage pools in common.wgsl, and
// transmission samples the scene-color copy bound by the host mid-frame.

const PI = 3.141592653589793;
const ROUGH_MIN = 0.04;
const F0_DIELECTRIC = 0.04;
const SPEC_DENOM_EPS = 1e-4;
const GAMMA = 2.2;
const ACES_A = 2.51;
const ACES_B = 0.03;
const ACES_C = 2.43;
const ACES_D = 0.59;
const ACES_E = 0.14;
const DITHER_SCALE = 52.9829189;
const DITHER_DOT_X = 0.06711056;
const DITHER_DOT_Y = 0.00583715;

const FLAG_ALPHA_MASK = 1;
const FLAG_ALPHA_BLEND = 2;
const FLAG_CULL_BACK = 4;
const FLAG_VERTEX_COLORS = 8;
const FLAG_MAP_ALBEDO = 16;
const FLAG_MAP_METAL_ROUGH = 32;
const FLAG_MAP_NORMAL = 64;
const FLAG_MAP_OCCLUSION = 128;
const FLAG_MAP_EMISSIVE = 256;
const FLAG_UNLIT = 512;

@group(1) @binding(0) var albedo_tex: texture_2d<f32>;
@group(1) @binding(1) var metal_rough_tex: texture_2d<f32>;
@group(1) @binding(2) var normal_tex: texture_2d<f32>;
@group(1) @binding(3) var occlusion_tex: texture_2d<f32>;
@group(1) @binding(4) var emissive_tex: texture_2d<f32>;
@group(1) @binding(5) var albedo_samp: sampler;
@group(1) @binding(6) var metal_rough_samp: sampler;
@group(1) @binding(7) var normal_samp: sampler;
@group(1) @binding(8) var occlusion_samp: sampler;
@group(1) @binding(9) var emissive_samp: sampler;
@group(1) @binding(10) var env_tex: texture_cube<f32>;
@group(1) @binding(11) var env_samp: sampler;
@group(1) @binding(12) var brdf_tex: texture_2d<f32>;
@group(1) @binding(13) var brdf_samp: sampler;

// ---- Shadow + scene-color group (group 2, web/wgpu.js bglShadow) ----
// Depth arrays (single/CSM/point) with a non-filtering sampler; VSM moment
// arrays (filterable RG16F) and the transmission scene-color copy. WebGPU
// stores the light view top-left while GL is bottom-up: sample_shadow* flips
// uv.y at the choke point, mirroring shadow_pcf in shaders.metal.
@group(2) @binding(0) var shadow0: texture_depth_2d_array;
@group(2) @binding(1) var shadow1: texture_depth_2d_array;
@group(2) @binding(2) var shadow2: texture_depth_2d_array;
@group(2) @binding(3) var shadow3: texture_depth_2d_array;
@group(2) @binding(4) var moment0: texture_2d_array<f32>;
@group(2) @binding(5) var moment1: texture_2d_array<f32>;
@group(2) @binding(6) var moment2: texture_2d_array<f32>;
@group(2) @binding(7) var moment3: texture_2d_array<f32>;
@group(2) @binding(8) var scene_tex: texture_2d<f32>;
@group(2) @binding(9) var shadow_samp: sampler;
@group(2) @binding(10) var moment_samp: sampler;
@group(2) @binding(11) var scene_samp: sampler;

fn sample_shadow(slot: i32, uv: vec2<f32>, layer: u32) -> f32 {
  let suv = vec2<f32>(uv.x, 1.0 - uv.y);
  switch (slot) {
    case 0: { return textureSampleLevel(shadow0, shadow_samp, suv, layer, 0i); }
    case 1: { return textureSampleLevel(shadow1, shadow_samp, suv, layer, 0i); }
    case 2: { return textureSampleLevel(shadow2, shadow_samp, suv, layer, 0i); }
    default: { return textureSampleLevel(shadow3, shadow_samp, suv, layer, 0i); }
  }
}

fn sample_shadow_rg(slot: i32, uv: vec2<f32>, layer: u32) -> vec2<f32> {
  let suv = vec2<f32>(uv.x, 1.0 - uv.y);
  switch (slot) {
    case 0: { return textureSampleLevel(moment0, moment_samp, suv, layer, 0.0).rg; }
    case 1: { return textureSampleLevel(moment1, moment_samp, suv, layer, 0.0).rg; }
    case 2: { return textureSampleLevel(moment2, moment_samp, suv, layer, 0.0).rg; }
    default: { return textureSampleLevel(moment3, moment_samp, suv, layer, 0.0).rg; }
  }
}

struct VertexInput {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) tangent: vec4<f32>,
  @location(4) color: vec4<f32>,
};

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world_pos: vec3<f32>,
  @location(1) normal_world: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) tangent_world: vec3<f32>,
  @location(4) tangent_sign: f32,
  @location(5) color: vec4<f32>,
  @location(6) @interpolate(flat) mat_idx: i32,
};

@vertex
fn vs_main(
  in: VertexInput,
  @location(5) joints: vec4<u32>,
  @location(6) weights: vec4<f32>,
  @builtin(vertex_index) vid: u32,
) -> VsOut {
  let m = skin_meta_base_u32(draw.draw_index);
  var pos = in.position;
  var nrm = in.normal;
  // bs_* order from main.vert.glsl: morph first, then skin (tangent untouched).
  if (skin_meta[m + 2u] > 0u) {
    pos = bs_morph_pos(pos, vid, m);
    nrm = bs_morph_nrm(nrm, vid, m);
  }
  if (skin_meta[m + 12u] != 0u) {
    pos = bs_skin_pos(vec4<f32>(pos, 1.0), joints, weights, m).xyz;
    nrm = bs_skin_nrm(nrm, joints, weights, m);
  }
  let model = load_mat4(&instances, draw.draw_index * 32u);
  let nm = normal_from_model(model);
  let world = model * vec4<f32>(pos, 1.0);
  var out: VsOut;
  out.world_pos = world.xyz;
  out.normal_world = normalize(nm * nrm);
  out.uv = in.uv;
  out.tangent_world = nm * in.tangent.xyz;
  out.tangent_sign = in.tangent.w;
  out.color = in.color;
  out.mat_idx = draw.mat_idx;
  out.position = frame.view_proj * world;
  return out;
}

// Batch instancing: model per instance_index from the batch matrix pool,
// normal matrix = mat3(model) exactly like shaders/glsl/batch.vert.glsl.
@vertex
fn vs_batch(in: VertexInput, @builtin(instance_index) instance_index: u32) -> VsOut {
  let model = load_mat4(&batch_matrices, (draw.draw_index + instance_index) * 16u);
  let nm = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz);
  let world = model * vec4<f32>(in.position, 1.0);
  var out: VsOut;
  out.world_pos = world.xyz;
  out.normal_world = normalize(nm * in.normal);
  out.uv = in.uv;
  out.tangent_world = nm * in.tangent.xyz;
  out.tangent_sign = in.tangent.w;
  out.color = in.color;
  out.mat_idx = draw.mat_idx;
  out.position = frame.view_proj * world;
  return out;
}
// ---- Fragment: port of main.frag.glsl ----

// Material maps use explicit gradients (textureSampleGrad). The gradients are
// computed once at the top of fs_main in uniform control flow (WGSL requires
// dpdx/dpdy/fwidth there), then passed down so sampling stays valid after the
// non-uniform alpha-mask discard / unlit early-return. Mip selection matches
// GLSL texture().
fn sample_map(t: texture_2d<f32>, s: sampler, uv: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> {
  return textureSampleGrad(t, s, uv, dx, dy);
}

struct Material {
  kind: i32,
  flags: i32,
  base_color: vec4<f32>,
  metallic: f32,
  roughness: f32,
  emissive: vec3<f32>,
  emissive_strength: f32,
  params: vec4<f32>,
  alpha_cutoff: f32,
  normal_scale: f32,
  occlusion_strength: f32,
  uv_transform: vec4<f32>,
  uv_rotation: vec4<f32>,
  clearcoat: f32,
  clearcoat_roughness: f32,
  specular_intensity: f32,
  ior: f32,
  specular_color: vec3<f32>,
  sheen: f32,
  sheen_roughness: f32,
  sheen_color: vec3<f32>,
  anisotropy: f32,
  anisotropy_rotation: f32,
  iridescence: f32,
  iridescence_ior: f32,
  iridescence_thickness: f32,
  transmission: f32,
  thickness: f32,
  attenuation_distance: f32,
  attenuation_color: vec3<f32>,
  dispersion: f32,
};

// Defaults match gl.js when matIdx < 0; word indices match the frame material
// table (SPEC 6.5.3) exactly as read by web/gl.js.
fn load_material(idx: i32) -> Material {
  var m: Material;
  m.kind = 0;
  m.flags = 0;
  m.base_color = vec4<f32>(1.0, 1.0, 1.0, 1.0);
  m.metallic = 0.0;
  m.roughness = 0.5;
  m.emissive = vec3<f32>(0.0);
  m.emissive_strength = 0.0;
  m.params = vec4<f32>(0.0);
  m.alpha_cutoff = 0.5;
  m.normal_scale = 1.0;
  m.occlusion_strength = 1.0;
  m.uv_transform = vec4<f32>(0.0, 0.0, 1.0, 1.0);
  m.uv_rotation = vec4<f32>(1.0, 0.0, 0.0, 1.0);
  m.clearcoat = 0.0;
  m.clearcoat_roughness = 0.0;
  m.specular_intensity = 1.0;
  m.ior = 1.5;
  m.specular_color = vec3<f32>(1.0);
  m.sheen = 0.0;
  m.sheen_roughness = 0.0;
  m.sheen_color = vec3<f32>(0.0);
  m.anisotropy = 0.0;
  m.anisotropy_rotation = 0.0;
  m.iridescence = 0.0;
  m.iridescence_ior = 1.0;
  m.iridescence_thickness = 0.0;
  m.transmission = 0.0;
  m.thickness = 0.0;
  m.attenuation_distance = 0.0;
  m.attenuation_color = vec3<f32>(0.0);
  m.dispersion = 0.0;
  if (idx >= 0) {
    let o = u32(idx) * 64u;
    m.kind = i32(materials[o + 0u]);
    m.base_color = vec4<f32>(materials[o + 1u], materials[o + 2u], materials[o + 3u], materials[o + 4u]);
    m.metallic = materials[o + 5u];
    m.roughness = materials[o + 6u];
    m.emissive = vec3<f32>(materials[o + 7u], materials[o + 8u], materials[o + 9u]);
    m.emissive_strength = materials[o + 10u];
    m.params = vec4<f32>(materials[o + 11u], materials[o + 12u], materials[o + 13u], materials[o + 14u]);
    m.flags = i32(materials[o + 15u]);
    m.alpha_cutoff = materials[o + 21u];
    m.normal_scale = materials[o + 22u];
    m.occlusion_strength = materials[o + 23u];
    m.uv_transform = vec4<f32>(materials[o + 24u], materials[o + 25u], materials[o + 26u], materials[o + 27u]);
    m.uv_rotation = vec4<f32>(materials[o + 28u], materials[o + 29u], materials[o + 30u], materials[o + 31u]);
    m.clearcoat = materials[o + 32u];
    m.clearcoat_roughness = materials[o + 33u];
    m.sheen = materials[o + 34u];
    m.sheen_roughness = materials[o + 35u];
    m.sheen_color = vec3<f32>(materials[o + 36u], materials[o + 37u], materials[o + 38u]);
    m.iridescence = materials[o + 39u];
    m.iridescence_ior = materials[o + 40u];
    m.iridescence_thickness = materials[o + 42u];
    m.anisotropy = materials[o + 43u];
    m.anisotropy_rotation = materials[o + 44u];
    m.ior = materials[o + 45u];
    m.specular_intensity = materials[o + 46u];
    m.specular_color = vec3<f32>(materials[o + 47u], materials[o + 48u], materials[o + 49u]);
    m.dispersion = materials[o + 50u];
    m.transmission = materials[o + 51u];
    m.thickness = materials[o + 52u];
    m.attenuation_distance = materials[o + 53u];
    m.attenuation_color = vec3<f32>(materials[o + 54u], materials[o + 55u], materials[o + 56u]);
  }
  return m;
}

fn dither_noise(pixel_coord: vec2<f32>) -> f32 {
  return fract(DITHER_SCALE * fract(dot(pixel_coord, vec2<f32>(DITHER_DOT_X, DITHER_DOT_Y))));
}

fn aces_tonemap(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (ACES_A * x + ACES_B)) / (x * (ACES_C * x + ACES_D) + ACES_E), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn finalize_lit(linear_color: vec3<f32>, pixel_coord: vec2<f32>) -> vec3<f32> {
  var color = pow(aces_tonemap(linear_color), vec3<f32>(1.0 / GAMMA));
  color += vec3<f32>((dither_noise(pixel_coord) - 0.5) / 255.0);
  return color;
}

fn apply_fog(color: vec3<f32>, world_pos: vec3<f32>) -> vec3<f32> {
  let fog_mode = i32(frame.fog.x);
  if (fog_mode == 1) {
    let dist = length(world_pos - frame.camera_pos.xyz);
    let f = clamp((frame.fog.w - dist) / max(frame.fog.w - frame.fog.z, 1e-5), 0.0, 1.0);
    return mix(frame.fog_color.xyz, color, f);
  }
  if (fog_mode == 2) {
    let dist = length(world_pos - frame.camera_pos.xyz);
    let d = frame.fog.y * dist;
    return mix(frame.fog_color.xyz, color, exp(-(d * d)));
  }
  return color;
}

// Shadow evaluation, port of main.frag.glsl shadow_pcf / eval_shadow /
// eval_point_shadow with the WebGPU row flip inside sample_shadow. Window
// depth here is already 0..1 (clipZeroToOne build), so uvz.z = sp.z/sp.w
// without the GL 0.5 remap (mirror of shaders.metal).
fn shadow_pcf(slot: i32, face: i32, world_pos: vec3<f32>, N: vec3<f32>) -> f32 {
  let svp = frame.shadow_vp[u32(slot) * 6u + u32(face)];
  let texel = frame.shadow_texel[u32(slot)];
  let sp = svp * vec4<f32>(world_pos + N * texel.z, 1.0);
  let ndc = sp.xyz / sp.w;
  let uvz = vec3<f32>(ndc.xy * 0.5 + 0.5, ndc.z);
  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) {
    return 1.0;
  }
  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let sample_uv = uvz.xy + vec2<f32>(f32(dx), f32(dy)) * texel.xy;
      let stored = sample_shadow(slot, sample_uv, u32(face));
      if (stored + texel.w >= uvz.z) {
        sum += 1.0;
      }
    }
  }
  return sum / 9.0;
}

fn eval_shadow(slot: i32, world_pos: vec3<f32>, N: vec3<f32>) -> f32 {
  let shadow_count = i32(frame.shadow_info.x);
  if (slot < 0 || slot >= shadow_count || slot >= 4) {
    return 1.0;
  }
  let u_type = i32(frame.shadow_meta[u32(slot)].x);
  if (u_type == 2) {
    let depth = dot(world_pos - frame.camera_pos.xyz, frame.csm_cam_fwd.xyz);
    var c = 3;
    for (var i = 0; i < 4; i++) {
      if (depth < frame.csm_splits[i]) {
        c = i;
        break;
      }
    }
    var s = shadow_pcf(slot, c, world_pos, N);
    if (c < 3) {
      let lo = select(0.0, frame.csm_splits[c - 1], c > 0);
      let hi = frame.csm_splits[c];
      let zone = (hi - lo) * 0.1;
      if (zone > 0.0 && depth > hi - zone) {
        let t = clamp((depth - (hi - zone)) / zone, 0.0, 1.0);
        s = mix(s, shadow_pcf(slot, c + 1, world_pos, N), t);
      }
    }
    return s;
  }
  if (u_type == 3) {
    let svp = frame.shadow_vp[u32(slot) * 6u];
    let texel = frame.shadow_texel[u32(slot)];
    let sp = svp * vec4<f32>(world_pos + N * texel.z, 1.0);
    let ndc = sp.xyz / sp.w;
    let uvz = vec3<f32>(ndc.xy * 0.5 + 0.5, ndc.z);
    if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) {
      return 1.0;
    }
    let mom = sample_shadow_rg(slot, uvz.xy, 0u);
    let m1 = mom.x;
    if (uvz.z <= m1) {
      return 1.0;
    }
    let variance = max(mom.y - m1 * m1, 0.0001);
    let d = uvz.z - m1;
    let p = variance / (variance + d * d);
    return clamp((p - 0.3) / 0.7, 0.0, 1.0);
  }
  return shadow_pcf(slot, 0, world_pos, N);
}

fn eval_point_shadow(slot: i32, world_pos: vec3<f32>, N: vec3<f32>, light_pos: vec3<f32>) -> f32 {
  let shadow_count = i32(frame.shadow_info.x);
  if (slot < 0 || slot >= shadow_count || slot >= 4) {
    return 1.0;
  }
  let texel = frame.shadow_texel[u32(slot)];
  let d = world_pos - light_pos;
  let ad = abs(d);
  var face = 0;
  if (ad.x >= ad.y && ad.x >= ad.z) {
    face = select(1, 0, d.x > 0.0);
  } else if (ad.y >= ad.z) {
    face = select(3, 2, d.y > 0.0);
  } else {
    face = select(5, 4, d.z > 0.0);
  }
  let svp = frame.shadow_vp[u32(slot) * 6u + u32(face)];
  let sp = svp * vec4<f32>(world_pos + N * texel.z, 1.0);
  let ndc = sp.xyz / sp.w;
  let uvz = vec3<f32>(ndc.xy * 0.5 + 0.5, ndc.z);
  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) {
    return 1.0;
  }
  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let sample_uv = uvz.xy + vec2<f32>(f32(dx), f32(dy)) * texel.xy;
      let stored = sample_shadow(slot, sample_uv, u32(face));
      if (stored + texel.w >= uvz.z) {
        sum += 1.0;
      }
    }
  }
  return sum / 9.0;
}

fn half_vector(L: vec3<f32>, V: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
  let s = L + V;
  let len = length(s);
  if (len > 1e-6) {
    return s / len;
  }
  return N;
}

fn eval_iridescence(eta1: f32, cosTheta1: f32, eta2: f32, thickness: f32, baseF0: vec3<f32>) -> vec3<f32> {
  let ratio = eta1 / eta2;
  let sinTheta2Sq = ratio * ratio * (1.0 - cosTheta1 * cosTheta1);
  let cosTheta2Sq = 1.0 - sinTheta2Sq;
  if (cosTheta2Sq < 0.0) {
    return vec3<f32>(1.0);
  }
  let cosTheta2 = sqrt(cosTheta2Sq);
  let opd = 2.0 * eta2 * thickness * cosTheta2;
  let rs = (eta1 * cosTheta1 - eta2 * cosTheta2) / (eta1 * cosTheta1 + eta2 * cosTheta2);
  let rp = (eta1 * cosTheta2 - eta2 * cosTheta1) / (eta1 * cosTheta2 + eta2 * cosTheta1);
  let r1 = 0.5 * (rs * rs + rp * rp);
  let r2 = clamp(baseF0, vec3<f32>(0.0), vec3<f32>(1.0));
  let sr = sqrt(vec3<f32>(r1) * r2);
  let phi = 2.0 * PI * opd / vec3<f32>(650.0, 550.0, 450.0) + PI;
  let c = cos(phi);
  let num = vec3<f32>(r1) + r2 + 2.0 * sr * c;
  let den = vec3<f32>(1.0) + vec3<f32>(r1) * r2 + 2.0 * sr * c;
  return clamp(num / max(den, vec3<f32>(1e-4)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn eval_brdf(N: vec3<f32>, V: vec3<f32>, L: vec3<f32>, H: vec3<f32>, ndl: f32, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32, alpha: f32, aniso: f32, T: vec3<f32>, B: vec3<f32>, irid: f32, irid_ior: f32, irid_thick: f32, m: Material) -> vec3<f32> {
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let ndh = clamp(dot(N, H), 0.0, 1.0);
  let vdh = clamp(dot(V, H), 0.0, 1.0);
  let alpha2 = alpha * alpha;
  let denom_d = ndh * ndh * (alpha2 - 1.0) + 1.0;
  let d = alpha2 / (PI * denom_d * denom_d);
  let k = (rough + 1.0) * (rough + 1.0) / 8.0;
  let g1_nl = ndl / (ndl * (1.0 - k) + k);
  let g1_nv = ndv / (ndv * (1.0 - k) + k);
  let g = g1_nl * g1_nv;
  var f = f0 + (1.0 - f0) * pow(1.0 - vdh, 5.0);
  if (irid > 0.0) {
    let ir = eval_iridescence(1.0, ndv, irid_ior, irid_thick, f0);
    f = mix(f, ir, irid);
  }
  var spec = d * g * f / (4.0 * ndl * ndv + SPEC_DENOM_EPS);
  if (aniso > 0.0) {
    let aspect = sqrt(1.0 - aniso * 0.9);
    let at = alpha / aspect;
    let ab = alpha * aspect;
    let a2 = at * ab;
    let dv = vec3<f32>(ab * dot(T, H), at * dot(B, H), a2 * ndh);
    let w2 = a2 / max(dot(dv, dv), 1e-7);
    let da = a2 * w2 * w2 / PI;
    let gv = ndl * length(vec3<f32>(at * dot(T, V), ab * dot(B, V), ndv));
    let glv = ndv * length(vec3<f32>(at * dot(T, L), ab * dot(B, L), ndl));
    let va = 0.5 / max(gv + glv, 1e-7);
    spec = vec3<f32>(da * va) * f;
  }
  if (m.clearcoat > 0.0) {
    let ccr = clamp(m.clearcoat_roughness, ROUGH_MIN, 1.0);
    let cca = ccr * ccr;
    let cndh = clamp(dot(N, H), 0.0, 1.0);
    let cden = cndh * cndh * (cca - 1.0) + 1.0;
    let cd = cca / (PI * cden * cden);
    let cf = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    spec += vec3<f32>(cd * cf * m.clearcoat);
  }
  if (m.sheen > 0.0) {
    let sr = clamp(m.sheen_roughness, ROUGH_MIN, 1.0);
    let salpha = sr * sr;
    let sinv = 1.0 / salpha;
    let sin2h = max(1.0 - ndh * ndh, 0.0078125);
    let dcharlie = (2.0 + sinv) * pow(sin2h, sinv * 0.5) / (2.0 * PI);
    let vneubert = clamp(1.0 / (4.0 * (ndl + ndv - ndl * ndv) + SPEC_DENOM_EPS), 0.0, 1.0);
    spec += m.sheen_color * (m.sheen * dcharlie * vneubert);
  }
  let diff = (1.0 - f) * (1.0 - metallic) * base_color / PI;
  return (spec + diff) * ndl;
}

fn eval_point_lights(N: vec3<f32>, V: vec3<f32>, world_pos: vec3<f32>, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32, alpha: f32, aniso: f32, T: vec3<f32>, B: vec3<f32>, irid: f32, irid_ior: f32, irid_thick: f32, m: Material) -> vec3<f32> {
  var sum = vec3<f32>(0.0);
  let count = i32(frame.point_count.x);
  for (var i = 0; i < 8; i++) {
    if (i >= count) {
      break;
    }
    let light_pos = frame.point_pos[i].xyz;
    let to_light = light_pos - world_pos;
    let dist = length(to_light);
    let range = frame.point_range[i].x;
    var atten = 0.0;
    if (dist < range) {
      let ratio = dist / range;
      let ratio2 = ratio * ratio;
      let falloff = 1.0 - ratio2 * ratio2;
      atten = falloff * falloff / (dist * dist + 0.25);
    }
    if (atten <= 0.0) {
      continue;
    }
    let L = to_light / max(dist, 1e-6);
    let ndl = clamp(dot(N, L), 0.0, 1.0);
    if (ndl <= 0.0) {
      continue;
    }
    let H = half_vector(L, V, N);
    let sh = eval_point_shadow(i32(frame.point_range[i].y) - 1, world_pos, N, light_pos);
    let radiance = frame.point_color[i].xyz * frame.point_color[i].w * atten * sh;
    sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha, aniso, T, B, irid, irid_ior, irid_thick, m) * radiance;
  }
  return sum;
}

fn eval_spot_lights(N: vec3<f32>, V: vec3<f32>, world_pos: vec3<f32>, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32, alpha: f32, aniso: f32, T: vec3<f32>, B: vec3<f32>, irid: f32, irid_ior: f32, irid_thick: f32, m: Material) -> vec3<f32> {
  var sum = vec3<f32>(0.0);
  let count = i32(frame.spot_count.x);
  for (var i = 0; i < 8; i++) {
    if (i >= count) {
      break;
    }
    let to_light = frame.spot_pos[i].xyz - world_pos;
    let dist = length(to_light);
    let range = frame.spot_params[i].x;
    var atten = 0.0;
    if (dist < range) {
      let ratio = dist / range;
      let ratio2 = ratio * ratio;
      let falloff = 1.0 - ratio2 * ratio2;
      atten = falloff * falloff / (dist * dist + 0.25);
    }
    if (atten <= 0.0) {
      continue;
    }
    let L = to_light / max(dist, 1e-6);
    let c = dot(-L, frame.spot_dir[i].xyz);
    let inner = frame.spot_params[i].y;
    let outer = frame.spot_params[i].z;
    let t = clamp((c - outer) / max(inner - outer, 1e-5), 0.0, 1.0);
    let cone = t * t * (3.0 - 2.0 * t);
    if (cone <= 0.0) {
      continue;
    }
    let ndl = clamp(dot(N, L), 0.0, 1.0);
    if (ndl <= 0.0) {
      continue;
    }
    let H = half_vector(L, V, N);
    let shadow = eval_shadow(i32(frame.spot_dir[i].w) - 1, world_pos, N);
    let radiance = frame.spot_color[i].xyz * frame.spot_color[i].w * atten * cone * shadow;
    sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha, aniso, T, B, irid, irid_ior, irid_thick, m) * radiance;
  }
  return sum;
}

fn eval_ambient(N: vec3<f32>, V: vec3<f32>, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32) -> vec3<f32> {
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let hemi = mix(frame.ambient_ground.xyz, frame.ambient_sky.xyz, 0.5 + 0.5 * N.y) * frame.ambient_intensity.x;
  let f_amb = f0 + (max(vec3<f32>(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
  let ambient_diff = (1.0 - f_amb) * (1.0 - metallic) * base_color * hemi;
  let ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
  return ambient_diff + ambient_spec;
}

// SH9 basis order [L0, y, z, x, xy, yz, 3z²−1, xz, x²−y²], same term order as
// shaders.metal / main.frag.glsl.
fn sh_irradiance(n: vec3<f32>) -> vec3<f32> {
  var e = frame.probe_sh[0].rgb;
  e += frame.probe_sh[1].rgb * n.y;
  e += frame.probe_sh[2].rgb * n.z;
  e += frame.probe_sh[3].rgb * n.x;
  e += frame.probe_sh[4].rgb * (n.x * n.y);
  e += frame.probe_sh[5].rgb * (n.y * n.z);
  e += frame.probe_sh[6].rgb * (n.z * n.z * 3.0 - 1.0);
  e += frame.probe_sh[7].rgb * (n.x * n.z);
  e += frame.probe_sh[8].rgb * (n.x * n.x - n.y * n.y);
  return max(vec3<f32>(0.0), e);
}

fn eval_probe(N: vec3<f32>, V: vec3<f32>, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32) -> vec3<f32> {
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let hemi = sh_irradiance(N);
  let f_amb = f0 + (max(vec3<f32>(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
  let ambient_diff = (1.0 - f_amb) * (1.0 - metallic) * base_color * hemi;
  let ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
  return ambient_diff + ambient_spec;
}

fn eval_ibl(N: vec3<f32>, V: vec3<f32>, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32) -> vec3<f32> {
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let irr = textureSampleLevel(env_tex, env_samp, N, 5.0).rgb;
  let R = reflect(-V, N);
  let pref = textureSampleLevel(env_tex, env_samp, R, rough * 5.0).rgb;
  let kS = f0 + (max(vec3<f32>(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
  let kD = (1.0 - kS) * (1.0 - metallic);
  let brdf = textureSampleLevel(brdf_tex, brdf_samp, vec2<f32>(ndv, rough), 0.0).rg;
  let ambient_diff = kD * base_color * irr;
  let ambient_spec = pref * (kS * brdf.x + brdf.y);
  return ambient_diff + ambient_spec;
}

fn eval_hemi_lights(N: vec3<f32>, V: vec3<f32>, f0: vec3<f32>, base_color: vec3<f32>, metallic: f32, rough: f32) -> vec3<f32> {
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  var sum = vec3<f32>(0.0);
  let count = i32(frame.hemi_count.x);
  for (var i = 0; i < 2; i++) {
    if (i >= count) {
      break;
    }
    let hemi = mix(frame.hemi_ground[i].xyz, frame.hemi_sky[i].xyz, 0.5 + 0.5 * N.y) * frame.hemi_ground[i].w;
    let f_amb = f0 + (max(vec3<f32>(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    let ambient_diff = (1.0 - f_amb) * (1.0 - metallic) * base_color * hemi;
    let ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
    sum += ambient_diff + ambient_spec;
  }
  return sum;
}

fn eval_material_kind(kind: i32, world_pos: vec3<f32>, N: vec3<f32>, V: vec3<f32>, m: Material, base_color: ptr<function, vec3<f32>>, grid_fp: vec2<f32>, grid_fp4: vec2<f32>) -> vec3<f32> {
  if (kind == 1) {
    let cell = max(m.params.x, 1e-4);
    let line_intensity = m.params.y;
    let major_strength = m.params.z;
    let fade_distance = max(m.params.w, 1e-4);
    let p = world_pos.xz / cell;
    let p4 = p * 0.25;
    let fp = grid_fp;
    let fp4 = grid_fp4;
    let g = abs(fract(p - 0.5) - 0.5) / fp;
    let minor = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
    let g4 = abs(fract(p4 - 0.5) - 0.5) / fp4;
    let major = 1.0 - clamp(min(g4.x, g4.y), 0.0, 1.0);
    let fade = clamp(1.0 - length(world_pos.xz - frame.camera_pos.xz) / fade_distance, 0.0, 1.0);
    let line = max(minor * 0.45, major * major_strength) * fade * line_intensity;
    *base_color = mix(*base_color, m.emissive, clamp(line, 0.0, 1.0) * 0.25);
    return m.emissive * line;
  } else if (kind == 2) {
    let speed = m.params.x;
    let scale = m.params.y;
    let rim_power = m.params.z;
    let pulse_depth = m.params.w;
    let q = world_pos * scale + vec3<f32>(0.0, frame.time.x * speed, 0.0);
    let n1 = 0.5 + 0.5 * sin(q.x * 1.7 + 1.3 * sin(q.z * 2.3 + q.y * 1.1));
    let n2 = 0.5 + 0.5 * sin(q.z * 2.9 - q.y * 1.9 + 1.7 * sin(q.x * 1.3));
    let bands = pow(clamp(n1 * n2 * 1.6, 0.0, 1.0), 1.5);
    let pulse = 1.0 - pulse_depth * (0.5 + 0.5 * sin(frame.time.x * speed * 2.0));
    let rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), rim_power);
    let energy = (0.25 + 0.75 * bands) * pulse;
    let hot = mix(*base_color, vec3<f32>(1.0), clamp(rim * 0.8 + bands * 0.35, 0.0, 1.0));
    return hot * m.emissive_strength * (energy + rim * 1.2);
  }
  return m.emissive * m.emissive_strength;
}

@fragment
fn fs_main(in: VsOut, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
  let world_pos = in.world_pos;
  let m = load_material(in.mat_idx);
  // All derivative ops (dpdx/dpdy/fwidth) must run in uniform control flow,
  // i.e. before the front-facing flip, view-mode returns and alpha discard.
  let uv_s = in.uv * m.uv_transform.zw;
  let uv = vec2<f32>(m.uv_rotation.x * uv_s.x + m.uv_rotation.y * uv_s.y,
                     m.uv_rotation.z * uv_s.x + m.uv_rotation.w * uv_s.y) + m.uv_transform.xy;
  let uv_dx = dpdx(uv);
  let uv_dy = dpdy(uv);
  let grid_p = world_pos.xz / max(m.params.x, 1e-4);
  let grid_fp = max(fwidth(grid_p), vec2<f32>(1e-8));
  let grid_fp4 = max(fwidth(grid_p * 0.25), vec2<f32>(1e-8));

  var N = normalize(in.normal_world);
  if (!front_facing) {
    N = -N;
  }
  let V = normalize(frame.camera_pos.xyz - world_pos);
  let view_mode = i32(frame.shadow_info.y);
  // Dither pixel_coord: lower-left origin pixel center like gl_FragCoord.xy
  // (WebGPU framebuffer coords are top-left, so flip Y against the viewport).
  let pixel_coord = vec2<f32>(in.position.x, frame.viewport.y - in.position.y);

  if (view_mode == 1) {
    return vec4<f32>(pow(m.base_color.rgb, vec3<f32>(1.0 / GAMMA)), 1.0);
  }
  if (view_mode == 2) {
    return vec4<f32>(N * 0.5 + 0.5, 1.0);
  }
  if (view_mode == 3) {
    // Shadow-only debug view; quirk ported verbatim from main.frag.glsl:
    // any non-single first slot is evaluated through eval_point_shadow with
    // the light position packed in shadow_meta[0].yzw.
    var s0 = 1.0;
    if (i32(frame.shadow_info.x) > 0) {
      if (frame.shadow_meta[0].x > 0.5) {
        s0 = eval_point_shadow(0, world_pos, N, frame.shadow_meta[0].yzw);
      } else {
        s0 = eval_shadow(0, world_pos, N);
      }
    }
    return vec4<f32>(vec3<f32>(s0), 1.0);
  }

  let flags = m.flags;
  let mask = (flags & FLAG_ALPHA_MASK) != 0;
  let blend = (flags & FLAG_ALPHA_BLEND) != 0;
  let is_unlit = (flags & FLAG_UNLIT) != 0 || m.kind == 3;

  var base_color = m.base_color.rgb;
  var alpha = m.base_color.a;
  if ((flags & FLAG_VERTEX_COLORS) != 0) {
    base_color *= in.color.rgb;
    alpha *= in.color.a;
  }
  if ((flags & FLAG_MAP_ALBEDO) != 0) {
    let alb = sample_map(albedo_tex, albedo_samp, uv, uv_dx, uv_dy);
    base_color *= alb.rgb;
    alpha *= alb.a;
  }
  alpha = clamp(alpha, 0.0, 1.0);
  if (mask && alpha < m.alpha_cutoff) {
    discard;
  }
  let out_alpha = select(1.0, alpha, blend && !mask);

  if (is_unlit) {
    let linear_color = apply_fog(base_color, world_pos);
    let rgb = select(finalize_lit(linear_color, pixel_coord), linear_color, frame.linear_out.x != 0.0);
    return vec4<f32>(rgb, out_alpha);
  }

  var metallic = clamp(m.metallic, 0.0, 1.0);
  var rough = clamp(m.roughness, ROUGH_MIN, 1.0);
  if ((flags & FLAG_MAP_METAL_ROUGH) != 0) {
    let mr = sample_map(metal_rough_tex, metal_rough_samp, uv, uv_dx, uv_dy);
    metallic = clamp(m.metallic * mr.b, 0.0, 1.0);
    rough = clamp(m.roughness * mr.g, ROUGH_MIN, 1.0);
  }
  var ao = 1.0;
  if ((flags & FLAG_MAP_OCCLUSION) != 0) {
    ao = mix(1.0, sample_map(occlusion_tex, occlusion_samp, uv, uv_dx, uv_dy).r, m.occlusion_strength);
  }
  if ((flags & FLAG_MAP_NORMAL) != 0 && m.kind == 0) {
    var nt = sample_map(normal_tex, normal_samp, uv, uv_dx, uv_dy).xyz * 2.0 - 1.0;
    nt = vec3<f32>(nt.xy * m.normal_scale, nt.z);
    let traw = in.tangent_world;
    var T = traw - N * dot(N, traw);
    let tl = length(T);
    if (tl > 1e-6) {
      T = T / tl;
    } else {
      T = normalize(cross(N, select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.999)));
    }
    let B = cross(N, T) * in.tangent_sign;
    N = normalize(T * nt.x + B * nt.y + N * nt.z);
  }

  let alpha_ggx = rough * rough;
  var emissive_term = eval_material_kind(m.kind, world_pos, N, V, m, &base_color, grid_fp, grid_fp4);
  if (m.kind == 0 && (flags & FLAG_MAP_EMISSIVE) != 0) {
    emissive_term = m.emissive * m.emissive_strength * sample_map(emissive_tex, emissive_samp, uv, uv_dx, uv_dy).rgb;
  }
  let f0d = pow((m.ior - 1.0) / (m.ior + 1.0), 2.0) * m.specular_intensity;
  let f0 = mix(vec3<f32>(f0d) * m.specular_color, base_color, metallic);

  let aniso = m.anisotropy;
  var Tan = vec3<f32>(0.0);
  var Ban = vec3<f32>(0.0);
  if (aniso > 0.0) {
    let traw = in.tangent_world;
    var T0 = traw - N * dot(N, traw);
    let tl = length(T0);
    if (tl > 1e-6) {
      T0 = T0 / tl;
    } else {
      T0 = normalize(cross(N, select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.999)));
    }
    let B0 = cross(N, T0) * in.tangent_sign;
    let ca = cos(m.anisotropy_rotation);
    let sa = sin(m.anisotropy_rotation);
    Tan = ca * T0 + sa * B0;
    Ban = -sa * T0 + ca * B0;
  }

  let irid = m.iridescence;
  let irid_ior = m.iridescence_ior;
  let irid_thick = m.iridescence_thickness;

  var direct = vec3<f32>(0.0);
  let dir_count = i32(frame.dir_count.x);
  for (var i = 0; i < 4; i++) {
    if (i >= dir_count) {
      break;
    }
    let L = frame.dir_direction[i].xyz;
    let ndl = clamp(dot(N, L), 0.0, 1.0);
    if (ndl > 0.0) {
      let H = half_vector(L, V, N);
      let shadow = eval_shadow(i32(frame.dir_direction[i].w) - 1, world_pos, N);
      let radiance = frame.dir_color[i].xyz * frame.dir_color[i].w * shadow;
      direct += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha_ggx, aniso, Tan, Ban, irid, irid_ior, irid_thick, m) * radiance;
    }
  }
  direct += eval_point_lights(N, V, world_pos, f0, base_color, metallic, rough, alpha_ggx, aniso, Tan, Ban, irid, irid_ior, irid_thick, m);
  direct += eval_spot_lights(N, V, world_pos, f0, base_color, metallic, rough, alpha_ggx, aniso, Tan, Ban, irid, irid_ior, irid_thick, m);
  var ambient: vec3<f32>;
  if (frame.env.x > 0.0) {
    ambient = eval_ibl(N, V, f0, base_color, metallic, rough);
  } else if (frame.probe_active.x > 0.0) {
    ambient = eval_probe(N, V, f0, base_color, metallic, rough);
  } else {
    ambient = eval_ambient(N, V, f0, base_color, metallic, rough);
  }
  ambient *= ao;
  ambient += eval_hemi_lights(N, V, f0, base_color, metallic, rough);
  let linear_color_pre = apply_fog(direct + ambient + emissive_term, world_pos);
  // Transmission: refract the scene-color copy (host binds white when no
  // copy is available, so the mix below degenerates to opaque background).
  // GL samples bottom-origin screen_uv; the WebGPU RT is top-left, hence the
  // negated refraction y (port of main.frag.glsl's transmission block).
  var linear_color = linear_color_pre;
  if (m.transmission > 0.0) {
    let vright = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), V));
    let vup = cross(V, vright);
    let Nv = vec2<f32>(dot(N, vright), dot(N, vup));
    let screen_uv = vec2<f32>(in.position.x / frame.viewport.x, in.position.y / frame.viewport.y);
    let refr = vec2<f32>(Nv.x, -Nv.y) * m.thickness * 0.05;
    let ds = m.dispersion * 0.5;
    var scene = vec3<f32>(0.0);
    scene.r = textureSampleLevel(scene_tex, scene_samp, clamp(screen_uv + refr * (1.0 + ds), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).r;
    scene.g = textureSampleLevel(scene_tex, scene_samp, clamp(screen_uv + refr, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).g;
    scene.b = textureSampleLevel(scene_tex, scene_samp, clamp(screen_uv + refr * (1.0 - ds), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).b;
    let sigma = (vec3<f32>(1.0) - m.attenuation_color) / max(m.attenuation_distance, 1e-4);
    let transmitted = scene * exp(-sigma * m.thickness);
    linear_color = mix(linear_color, transmitted, m.transmission);
  }
  let rgb = select(finalize_lit(linear_color, pixel_coord), linear_color, frame.linear_out.x != 0.0);
  return vec4<f32>(rgb, out_alpha);
}
