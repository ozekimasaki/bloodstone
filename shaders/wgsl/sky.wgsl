// Bloodstone W35: sky fullscreen pass (WebGPU host).
// Port of shaders/glsl/sky.frag.glsl + fullscreen.vert.glsl. SPEC §11.4/§12:
// identical constants and computation order. Clip space 0..1; the fullscreen
// triangle keeps NDC xy in [-1,3] so v_ndc matches the GLSL host.

const GAMMA = 2.2;
const ACES_A = 2.51;
const ACES_B = 0.03;
const ACES_C = 2.43;
const ACES_D = 0.59;
const ACES_E = 0.14;
const DITHER_SCALE = 52.9829189;
const DITHER_DOT_X = 0.06711056;
const DITHER_DOT_Y = 0.00583715;

struct FrameUniforms {
  view_proj: mat4x4<f32>,
  camera_pos: vec4<f32>,
  ambient_sky: vec4<f32>,
  ambient_ground: vec4<f32>,
  ambient_intensity: vec4<f32>,
  shadow_info: vec4<f32>,
  shadow_texel: array<vec4<f32>, 4>,
  shadow_vp: array<mat4x4<f32>, 24>,
  shadow_meta: array<vec4<f32>, 4>,
  csm_splits: vec4<f32>,
  csm_cam_fwd: vec4<f32>,
  dir_count: vec4<f32>,
  dir_direction: array<vec4<f32>, 4>,
  dir_color: array<vec4<f32>, 4>,
  point_count: vec4<f32>,
  point_pos: array<vec4<f32>, 8>,
  point_color: array<vec4<f32>, 8>,
  point_range: array<vec4<f32>, 8>,
  spot_count: vec4<f32>,
  spot_pos: array<vec4<f32>, 8>,
  spot_dir: array<vec4<f32>, 8>,
  spot_color: array<vec4<f32>, 8>,
  spot_params: array<vec4<f32>, 8>,
  hemi_count: vec4<f32>,
  hemi_sky: array<vec4<f32>, 2>,
  hemi_ground: array<vec4<f32>, 2>,
  viewport: vec4<f32>,
  linear_out: vec4<f32>,
  fog: vec4<f32>,
  fog_color: vec4<f32>,
  env: vec4<f32>,
  probe_sh: array<vec4<f32>, 9>,
  probe_active: vec4<f32>,
  time: vec4<f32>,
  counts2: vec4<f32>,   // w: bg_mode
  bg_color: vec4<f32>,
  cam_forward: vec4<f32>,
  cam_params: vec4<f32>, // x: fov, y: aspect, z: kind
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var env_tex: texture_cube<f32>;
@group(0) @binding(2) var env_samp: sampler;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = positions[vertex_index];
  var out: VsOut;
  out.ndc = p;
  out.position = vec4<f32>(p, 1.0, 1.0);
  return out;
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

fn sky_procedural(ndc: vec2<f32>) -> vec3<f32> {
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let t = clamp(uv.y, 0.0, 1.0);
  let grad = mix(vec3<f32>(0.020, 0.028, 0.055), vec3<f32>(0.004, 0.006, 0.012), t);
  let d = (uv - vec2<f32>(0.5, 0.38)) * vec2<f32>(1.6, 1.0);
  let glow_t = clamp(1.0 - length(d) / 0.7, 0.0, 1.0);
  let glow = vec3<f32>(0.025, 0.055, 0.075) * pow(glow_t, 2.0);
  return grad + glow;
}

fn sky_direction(ndc: vec2<f32>) -> vec3<f32> {
  let forward = normalize(frame.cam_forward.xyz);
  if (i32(frame.cam_params.z) == 2) {
    return forward;
  }
  let up_ref = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, -1.0), abs(forward.y) > 0.999);
  let right = normalize(cross(forward, up_ref));
  let up = cross(right, forward);
  let t = tan(frame.cam_params.x * 0.5);
  return normalize(forward + right * (ndc.x * t * frame.cam_params.y) + up * (ndc.y * t));
}

fn apply_sky_fog(color: vec3<f32>) -> vec3<f32> {
  let fog_mode = i32(frame.fog.x);
  if (fog_mode == 1) {
    return frame.fog_color.xyz;
  }
  if (fog_mode == 2) {
    let d = frame.fog.y * frame.fog.w;
    return mix(frame.fog_color.xyz, color, exp(-(d * d)));
  }
  return color;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  var linear_color: vec3<f32>;
  let bg_mode = i32(frame.counts2.w);
  if (bg_mode == 1) {
    linear_color = frame.bg_color.xyz;
  } else if (bg_mode == 2) {
    linear_color = textureSampleLevel(env_tex, env_samp, sky_direction(in.ndc), 0.0).rgb;
  } else {
    linear_color = sky_procedural(in.ndc);
  }
  linear_color = apply_sky_fog(linear_color);
  // Lower-left origin pixel center like gl_FragCoord.xy (see main.wgsl).
  let pixel_coord = vec2<f32>(in.position.x, frame.viewport.y - in.position.y);
  let rgb = select(finalize_lit(linear_color, pixel_coord), linear_color, frame.linear_out.x != 0.0);
  return vec4<f32>(rgb, 1.0);
}