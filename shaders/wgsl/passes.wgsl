// Bloodstone W36: sprite / point / line2 passes (WebGPU host).
// Composed with common.wgsl by web/wgpu.js. Ports sprite.vert+frag,
// point.vert+frag and line2.vert+frag from shaders/glsl/.
//
// WebGPU has no point primitives: points render as 6-vertex billboard quads
// sized in NDC from the same pixel size gl.js derives (clamp(size*scale/d,
// 1, 64)); the radial disc math is symmetric so the top-left fragment origin
// needs no correction. Lines and sprites consume the frame packet through
// storage buffers (bit patterns copied verbatim from the Float32Array view).

// Sprite albedo comes through the material-style group 1 (bglMat layouts are
// reused; the host caches one bind group per sprite texture id).
@group(1) @binding(0) var albedo_tex: texture_2d<f32>;
@group(1) @binding(5) var albedo_samp: sampler;

// ---- Sprites (billboard quads, host-sorted back to front) ----

struct SpriteVsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

fn sprite_corner(vid: u32) -> vec2<f32> {
  // Same two-triangle corner table as sprite.vert.glsl.
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-0.5, -0.5), vec2<f32>(0.5, -0.5), vec2<f32>(0.5, 0.5),
    vec2<f32>(-0.5, -0.5), vec2<f32>(0.5, 0.5), vec2<f32>(-0.5, 0.5),
  );
  return corners[vid];
}

@vertex
fn vs_sprite(@builtin(vertex_index) vid: u32) -> SpriteVsOut {
  let c = sprite_corner(vid);
  let cs = cos(sprite.size_rot.y);
  let sn = sin(sprite.size_rot.y);
  let r = vec2<f32>(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  let world = sprite.pos.xyz + (sprite.right.xyz * r.x + sprite.up.xyz * r.y) * sprite.size_rot.x;
  var out: SpriteVsOut;
  out.uv = c + vec2<f32>(0.5);
  out.position = frame.view_proj * vec4<f32>(world, 1.0);
  return out;
}

@fragment
fn fs_sprite(in: SpriteVsOut) -> @location(0) vec4<f32> {
  var c = sprite.color;
  if (sprite.has_map.x > 0.5) {
    // Texture records upload row 0 first on both hosts, so v_uv maps to the
    // same texel without the framebuffer flip.
    c *= textureSample(albedo_tex, albedo_samp, in.uv);
  }
  if (c.a <= 0.0) {
    discard;
  }
  return vec4<f32>(c.rgb, c.a);
}

// ---- Points (instanced 6-vertex quads; WebGPU lacks POINTS) ----

struct PointVsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) corner: vec2<f32>,
  @location(1) @interpolate(flat) color: u32,
};

@vertex
fn vs_point(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> PointVsOut {
  let base = iid * 5u;
  let pos = vec3<f32>(
    bitcast<f32>(point_data[base]),
    bitcast<f32>(point_data[base + 1u]),
    bitcast<f32>(point_data[base + 2u]),
  );
  let size = bitcast<f32>(point_data[base + 3u]);
  let clip = frame.view_proj * vec4<f32>(pos, 1.0);
  let dist = max(length(pos - frame.camera_pos.xyz), 0.001);
  let size_px = clamp(size * frame.point_scale.x / dist, 1.0, 64.0);
  let c = sprite_corner(vid); // same 6-corner table
  // Corner offsets are symmetric, so the top-left raster origin cancels out.
  let ndc = vec2<f32>(size_px / frame.viewport.x, size_px / frame.viewport.y);
  var out: PointVsOut;
  out.corner = c;
  out.color = point_data[base + 4u];
  out.position = vec4<f32>(clip.xy + c * ndc * clip.w, clip.z, clip.w);
  return out;
}

@fragment
fn fs_point(in: PointVsOut) -> @location(0) vec4<f32> {
  let cv = in.color;
  let c = vec4<f32>(
    f32(cv & 255u), f32((cv >> 8u) & 255u), f32((cv >> 16u) & 255u), f32((cv >> 24u) & 255u),
  ) / 255.0;
  let r = length(in.corner);
  if (r > 0.5) {
    discard;
  }
  let a = c.a * smoothstep(0.5, 0.35, r);
  if (a <= 0.0) {
    discard;
  }
  return vec4<f32>(c.rgb, a);
}

// ---- Line2 (screen-space width lines; line list) ----

struct Line2VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(flat) color: u32,
};

@vertex
fn vs_line2(@builtin(vertex_index) vid: u32) -> Line2VsOut {
  let base = vid * 4u;
  let pos = vec3<f32>(
    bitcast<f32>(line2_data[base]),
    bitcast<f32>(line2_data[base + 1u]),
    bitcast<f32>(line2_data[base + 2u]),
  );
  var out: Line2VsOut;
  out.color = line2_data[base + 3u];
  out.position = frame.view_proj * vec4<f32>(pos, 1.0);
  return out;
}

@fragment
fn fs_line2(in: Line2VsOut) -> @location(0) vec4<f32> {
  let cv = in.color;
  return vec4<f32>(
    vec3<f32>(f32(cv & 255u), f32((cv >> 8u) & 255u), f32((cv >> 16u) & 255u)) / 255.0, 1.0,
  );
}
