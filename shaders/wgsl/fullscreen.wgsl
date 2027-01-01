// Bloodstone W34: fullscreen unlit triangle (WebGPU host skeleton).
// Clip space is 0..1 (like Metal). The canvas format is bgra8unorm (non-srgb),
// so gamma encoding is done here; all colors in the frame packet are linear.
// W35+ replaces this with the PBR scene pass; the uniform layout is kept
// float4-packed like native/renderer.m's MainFrameUniforms.

struct FrameUniforms {
  // bg_color (header words 26..28, linear), alpha 1.
  clear_color: vec4<f32>,
  // view_proj (header words 32..47, column-major, clip 0..1).
  view_proj: mat4x4<f32>,
  // instance_count, light_count, shadow_count, view_mode (words 1, 2, 3, 7).
  counts: vec4<f32>,
  // width, height, time, bg_mode (words 4, 5, 6, 25).
  size_time: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;

struct VsOut {
  @builtin(position) position: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  var output: VsOut;
  output.position = vec4<f32>(positions[vertex_index], 0.0, 1.0);
  return output;
}

@fragment
fn fs_main(input: VsOut) -> @location(0) vec4<f32> {
  let linear_color = frame.clear_color.rgb;
  let encoded = pow(linear_color, vec3<f32>(1.0 / 2.2));
  return vec4<f32>(encoded, 1.0);
}