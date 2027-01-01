// Bloodstone W36: VSM moment blur (WebGPU host).
// Standalone module (not composed with common.wgsl) so its bind group 0 is
// private. Port of shaders/glsl/blur.frag.glsl + post.vert.glsl.
//
// WebGPU texture arrays store row 0 at the top of the light view, unlike GL;
// the fullscreen triangle keeps GL-space uv (v_ndc*0.5+0.5, bottom origin)
// and sampling flips t so the copy stays a row-identity mapping and remains
// consistent with the main-pass moment/depth flips (mirror of the MSL host).

@group(0) @binding(0) var moment_tex: texture_2d_array<f32>;
@group(0) @binding(1) var moment_samp: sampler;

struct BlurUniforms {
  dir: vec4<f32>,
  texel: vec4<f32>,
};

@group(0) @binding(2) var<uniform> blur: BlurUniforms;

struct BlurOut {
  @builtin(position) position: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_blur(@builtin(vertex_index) vid: u32) -> BlurOut {
  // Same triangle as fullscreen.vert.glsl / post.vert.glsl (z=0).
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var out: BlurOut;
  out.ndc = p[vid];
  out.position = vec4<f32>(p[vid], 0.0, 1.0);
  return out;
}

fn blur_at(suv: vec2<f32>, off: vec2<f32>) -> vec2<f32> {
  // GL-space offset applied along the flipped bottom-origin axis.
  let so = vec2<f32>(off.x, -off.y);
  return textureSample(moment_tex, moment_samp, suv + so, 0u).rg;
}

@fragment
fn fs_blur(in: BlurOut) -> @location(0) vec4<f32> {
  let uv = in.ndc * 0.5 + 0.5;
  let suv = vec2<f32>(uv.x, 1.0 - uv.y);
  let w0 = 0.227027;
  let w1 = 0.1945946;
  let w2 = 0.1216216;
  let w3 = 0.054054;
  let w4 = 0.016216;
  var sum = textureSample(moment_tex, moment_samp, suv, 0u).rg * w0;
  let dt = blur.dir.xy * blur.texel.xy;
  sum += (blur_at(suv, dt) + blur_at(suv, -dt)) * w1;
  sum += (blur_at(suv, dt * 2.0) + blur_at(suv, -dt * 2.0)) * w2;
  sum += (blur_at(suv, dt * 3.0) + blur_at(suv, -dt * 3.0)) * w3;
  sum += (blur_at(suv, dt * 4.0) + blur_at(suv, -dt * 4.0)) * w4;
  return vec4<f32>(sum, 0.0, 1.0);
}
