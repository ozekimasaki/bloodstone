// Bloodstone W35: line pass (selection AABB + editor gizmos).
// Port of shaders/glsl/line.vert.glsl + line.frag.glsl. Colors are written
// directly (no tonemap), matching the GLSL line shader.

struct LineUniforms {
  view_proj: mat4x4<f32>,
  color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> line: LineUniforms;

@vertex
fn vs_main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {
  return line.view_proj * vec4<f32>(position, 1.0);
}

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return vec4<f32>(line.color.rgb, 1.0);
}