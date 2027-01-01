// Bloodstone W36: post chain (WebGPU host). Standalone module so its bind
// group 0 is private. Verbatim port of shaders/glsl/post.frag.glsl.
//
// Coordinate contract (shared with blur.wgsl): the vertex keeps GL-space
// v_ndc and the fragment derives uv = v_ndc*0.5+0.5 exactly like GLSL, but
// every texture read flips it to WebGPU's top-left origin via sm(). Offsets
// are expressed in GL space and negated in y inside sm(). Dither uses the GL
// gl_FragCoord = (position.x, viewport.y - position.y) mapping.
//
// Window depth in both hosts is [0,1] (gl_FragCoord.z / WebGPU position.z),
// so the depth->linear reconstruction carries over unchanged.

struct PostUniforms {
  op_mode: vec2<i32>, // x = u_op, y = u_mode
  p0: vec4<f32>,
  p1: vec4<f32>,
  texel: vec4<f32>, // xy = 1/w, 1/h
  viewport: vec4<f32>, // xy = w, h (dither row flip)
};

@group(0) @binding(0) var<uniform> post: PostUniforms;
@group(0) @binding(1) var src_tex: texture_2d<f32>;
@group(0) @binding(2) var src_samp: sampler;
@group(0) @binding(3) var depth_tex: texture_depth_2d;
@group(0) @binding(4) var depth_samp: sampler;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var out: VsOut;
  out.ndc = p[vid];
  out.position = vec4<f32>(p[vid], 0.0, 1.0);
  return out;
}

fn sm(uv: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(uv.x, 1.0 - uv.y);
}

fn smp_src(uv: vec2<f32>) -> vec3<f32> {
  return textureSample(src_tex, src_samp, sm(uv)).rgb;
}

fn smp_src_off(uv: vec2<f32>, off: vec2<f32>) -> vec3<f32> {
  return textureSample(src_tex, src_samp, sm(uv) + vec2<f32>(off.x, -off.y)).rgb;
}

fn smp_depth(uv: vec2<f32>) -> f32 {
  return textureSample(depth_tex, depth_samp, sm(uv));
}

fn smp_depth_off(uv: vec2<f32>, off: vec2<f32>) -> f32 {
  return textureSample(depth_tex, depth_samp, sm(uv) + vec2<f32>(off.x, -off.y));
}

fn tonemap_aces(x: vec3<f32>) -> vec3<f32> {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn agx_contrast(x: vec3<f32>) -> vec3<f32> {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn tonemap_agx(color_in: vec3<f32>) -> vec3<f32> {
  let inset = mat3x3<f32>(
    vec3<f32>(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3<f32>(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3<f32>(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  let outset = mat3x3<f32>(
    vec3<f32>(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3<f32>(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3<f32>(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  var color = inset * color_in;
  color = max(color, vec3<f32>(1e-10));
  color = log2(color);
  color = clamp(color, vec3<f32>(-12.47), vec3<f32>(4.026));
  color = (color + 12.47) / 16.496;
  color = agx_contrast(color);
  color = outset * color;
  return pow(max(color, vec3<f32>(0.0)), vec3<f32>(2.2));
}

fn tonemap_neutral(color_in: vec3<f32>) -> vec3<f32> {
  let start = 0.76;
  let desat = 0.15;
  var color = color_in;
  let x = min(color.r, min(color.g, color.b));
  var offset = 0.04;
  if (x < 0.08) {
    offset = x - 6.25 * x * x;
  }
  color -= vec3<f32>(offset);
  let peak = max(color.r, max(color.g, color.b));
  if (peak < start) {
    return color;
  }
  let d = 1.0 - start;
  let newPeak = 1.0 - d * d / (peak + d - start);
  color *= newPeak / peak;
  let g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
  return mix(color, vec3<f32>(newPeak), g);
}

fn tonemap(c: vec3<f32>) -> vec3<f32> {
  let mode = post.op_mode.y;
  if (mode == 1) { return c / (c + vec3<f32>(1.0)); }
  if (mode == 2) { return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)); }
  if (mode == 3) { return c; }
  if (mode == 4) { return tonemap_agx(c); }
  if (mode == 5) { return tonemap_neutral(c); }
  return tonemap_aces(c);
}

fn linear_depth(d: f32, near: f32, far: f32, linearize: f32) -> f32 {
  if (linearize > 0.5) {
    return near * far / (far - d * (far - near));
  }
  let ndc = 2.0 * d - 1.0;
  return 2.0 * near * far / (far + near - ndc * (far - near));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let uv = in.ndc * 0.5 + 0.5;
  var c = smp_src(uv);
  let op = post.op_mode.x;
  if (op == 0) {
    c = tonemap(c * post.p0.x);
    c = pow(c, vec3<f32>(1.0 / max(post.p0.y, 0.01)));
    if (post.p0.z > 0.5) {
      // dither: GL gl_FragCoord.xy maps to (position.x, viewport.y - position.y)
      // here (mirror of main.wgsl's pixel_coord).
      let fc = vec2<f32>(in.position.x, post.viewport.y - in.position.y);
      let n = fract(52.9829189 * fract(dot(fc, vec2<f32>(0.06711056, 0.00583715))));
      c += vec3<f32>((n - 0.5) / 255.0);
    }
  } else if (op == 1) {
    var sum = vec3<f32>(0.0);
    for (var i = -2; i <= 2; i = i + 1) {
      for (var j = -2; j <= 2; j = j + 1) {
        let off = vec2<f32>(f32(i), f32(j)) * post.texel.xy * post.p0.z;
        let s = smp_src_off(uv, off);
        let l = dot(s, vec3<f32>(0.2126, 0.7152, 0.0722));
        sum += s * max(l - post.p0.x, 0.0);
      }
    }
    c += sum * (post.p0.y / 25.0);
  } else if (op == 2) {
    let nw = smp_src_off(uv, vec2<f32>(-1.0, -1.0) * post.texel.xy);
    let ne = smp_src_off(uv, vec2<f32>(1.0, -1.0) * post.texel.xy);
    let sw = smp_src_off(uv, vec2<f32>(-1.0, 1.0) * post.texel.xy);
    let se = smp_src_off(uv, vec2<f32>(1.0, 1.0) * post.texel.xy);
    let m = smp_src(uv);
    let luma = vec3<f32>(0.299, 0.587, 0.114);
    let lnw = dot(nw, luma); let lne = dot(ne, luma);
    let lsw = dot(sw, luma); let lse = dot(se, luma);
    let lm = dot(m, luma);
    let lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
    let lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
    var dir = vec2<f32>(-((lnw + lne) - (lsw + lse)), ((lnw + lsw) - (lne + lse)));
    let reduce = max((lnw + lne + lsw + lse) * 0.03125, 0.0078125);
    let rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
    dir = clamp(dir * rcp, vec2<f32>(-8.0), vec2<f32>(8.0)) * post.texel.xy;
    let a = 0.5 * (smp_src_off(uv, dir * (1.0 / 3.0 - 0.5)) + smp_src_off(uv, dir * (2.0 / 3.0 - 0.5)));
    let b = a * 0.5 + 0.25 * (smp_src_off(uv, dir * -0.5) + smp_src_off(uv, dir * 0.5));
    let lb = dot(b, luma);
    if (lb >= lmin && lb <= lmax) {
      c = b;
    } else {
      c = a;
    }
  } else if (op == 3) {
    let d = uv - vec2<f32>(0.5);
    let v = smoothstep(post.p0.y, post.p0.y - max(post.p0.z, 0.001), length(d));
    c *= mix(1.0 - post.p0.x, 1.0, v);
  } else if (op == 4) {
    let near = post.p1.x;
    let far = post.p1.y;
    let fov = post.p0.w;
    let aspect = post.texel.y / post.texel.x;
    let radius = post.p0.x;
    let intensity = post.p0.y;
    let bias = post.p0.z;
    let d = smp_depth(uv);
    let z = linear_depth(d, near, far, post.p1.z);
    let tanHalf = tan(fov * 0.5);
    var ao = 0.0;
    for (var i = 0; i < 12; i = i + 1) {
      let fi = f32(i);
      let ang = fi * 2.399963;
      let rad = sqrt((fi + 0.5) / 12.0);
      var off = vec2<f32>(cos(ang), sin(ang)) * rad * (radius / max(z, 0.1)) / tanHalf * 0.5;
      off.x /= aspect;
      let sd = smp_depth_off(uv, off);
      let sz = linear_depth(sd, near, far, post.p1.z);
      let dz = z - sz;
      let rangeCheck = smoothstep(0.0, 1.0, radius / max(abs(dz), 1e-4));
      if (dz > bias) {
        ao += rangeCheck;
      }
    }
    ao = 1.0 - (ao / 12.0) * intensity;
    let fade = clamp(1.0 - z / (far * 0.3), 0.0, 1.0);
    ao = mix(1.0, ao, fade);
    c *= clamp(vec3<f32>(ao), vec3<f32>(0.0), vec3<f32>(1.0));
  } else if (op == 5) {
    let focus = post.p0.x;
    let aperture = post.p0.y;
    let maxCoC = post.p0.z;
    let near = post.p1.x;
    let far = post.p1.y;
    let d = smp_depth(uv);
    let z = linear_depth(d, near, far, post.p1.z);
    let coc = clamp(abs(z - focus) * aperture, 0.0, maxCoC);
    let poisson = array<vec2<f32>, 12>(
      vec2<f32>(-0.326, -0.406), vec2<f32>(-0.840, -0.074), vec2<f32>(-0.696, 0.457),
      vec2<f32>(-0.203, 0.621), vec2<f32>(0.962, -0.195), vec2<f32>(0.473, -0.480),
      vec2<f32>(0.519, 0.767), vec2<f32>(0.185, -0.893), vec2<f32>(0.507, 0.064),
      vec2<f32>(0.896, 0.412), vec2<f32>(-0.322, -0.933), vec2<f32>(-0.792, -0.598));
    var sum = c;
    var w = 1.0;
    for (var i = 0; i < 12; i = i + 1) {
      let off = poisson[i] * coc * post.texel.xy;
      sum += smp_src(clamp(uv + off, vec2<f32>(0.0), vec2<f32>(1.0)));
      w += 1.0;
    }
    c = sum / w;
  }
  return vec4<f32>(c, 1.0);
}
