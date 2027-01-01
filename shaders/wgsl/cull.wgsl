// Bloodstone I37: GPU compute frustum-cull prototype (WebGPU host, web/wgpu.js).
//
// WGSL mirror of the deterministic CPU cull in engine/cull.blood (M15 / ABI
// 17): Gribb-Hartmann 6 planes from the frame view-projection matrix (raw
// frame words 32..47, column-major), a conservative bounding-sphere test per
// batch instance (mesh AABB x matrix, uniform-scale bound), and visibility /
// running totals that preserve instance-index order inside each batch. The
// headless byte-equality gate is tests/m17_cull.test.mjs (pure-JS mirror of
// this exact algorithm vs bs_cull_stats + the engine's compacted frame pool).
//
// Dispatch: one workgroup per (batch, 64-instance chunk); grid is
// [ceil(maxBatchCount/64), batchCount, 1]. Each workgroup:
//   1. reduces the 6 planes from vp (thread 0, uniform control flow, op order
//      identical to cull_extract_planes),
//   2. tests its chunk's instance spheres and writes per-instance visibility
//      flags (0/1),
//   3. runs a workgroup-uniform sequential scan: intra-chunk prefix rank per
//      visible instance (instance-index order) + chunk visible count,
//   4. reserves a per-batch running base via atomicAdd, emits the chunk's
//      pool indices into the compact section, atomicAdds the global total.
//   Cross-chunk completion order within a batch is atomic (unordered) -- the
//   prototype consumes flags/counts only; production compaction would switch
//   to a deterministic two-pass prefix. WGSL f32 +, -, *, / are IEEE-754
//   binary32 without contraction; sqrt is 1 ulp (engine wasm f32.sqrt is
//   correctly rounded -- a rare last-bit boundary cannot flip the sphere
//   test for the gate scenes; the in-browser check reports any mismatch).
//
// Result buffer layout (u32 words; capacity C = batch matrix pool size):
//   [0, C)          per-instance visibility flags (index = pool instance idx)
//   [C, C+64)       per-batch visible running counts
//   [C+64, C+65)    global visible total
//   [C+65, C+65+C)  compacted pool indices (per batch, chunk-ordered)

const CHUNK: u32 = 64u;
const MAX_BATCHES: u32 = 64u;

// Word layout (f32/u32 words): vp 0..15 | cap 16, batch_n 17, chunk 18, pad 19 |
// bounds 20..531 (2 x vec4 per batch: min.xyz then max.xyz) |
// ranges 532..787 (per batch vec4: x=start, y=count). Total 788 words.
// (Uniform-space arrays need stride 16, hence vec4 ranges; plain u32 arrays
// are only legal in storage.)
struct CullParams {
  vp: mat4x4<f32>,
  capacity: u32,
  batch_n: u32,
  chunk: u32,
  _pad0: u32,
  bounds: array<vec4<f32>, MAX_BATCHES * 2u>,
  ranges: array<vec4<u32>, MAX_BATCHES>,
};

@group(0) @binding(0) var<uniform> params: CullParams;
// Same buffer the scene pass binds as batch matrices (frame binding 3): the
// column-major mat4 instance pool, batch-descriptor order.
@group(0) @binding(1) var<storage, read> matrices: array<mat4x4<f32>>;
@group(0) @binding(2) var<storage, read_write> result: array<atomic<u32>>;

// Workgroup-private scratch. WGSL requires var<workgroup> at module scope;
// each workgroup gets its own copy.
var<workgroup> wg_planes: array<f32, 24>;
var<workgroup> wg_vflag: array<u32, CHUNK>;
var<workgroup> wg_vrank: array<u32, CHUNK>;
var<workgroup> wg_chunk_base: u32;

// cull_extract_planes (engine/cull.blood): vp[] are the raw column-major
// words (word = col * 4 + row), identical expression order and normalization.
// Returns the 24 plane components (6 x abc+d) so no workgroup pointer is
// passed into the function (unsupported by some WGSL validators).
fn cull_extract_planes(vp: array<f32, 16>) -> array<f32, 24> {
  var planes: array<f32, 24>;
  for (var p: u32 = 0u; p < 6u; p = p + 1u) {
    var a: f32;
    var b: f32;
    var c: f32;
    var d: f32;
    if (p == 0u) {
      a = vp[0u] + vp[3u]; b = vp[4u] + vp[7u]; c = vp[8u] + vp[11u]; d = vp[12u] + vp[15u];
    } else if (p == 1u) {
      a = vp[3u] - vp[0u]; b = vp[7u] - vp[4u]; c = vp[11u] - vp[8u]; d = vp[15u] - vp[12u];
    } else if (p == 2u) {
      a = vp[1u] + vp[3u]; b = vp[5u] + vp[7u]; c = vp[9u] + vp[11u]; d = vp[13u] + vp[15u];
    } else if (p == 3u) {
      a = vp[3u] - vp[1u]; b = vp[7u] - vp[5u]; c = vp[11u] - vp[9u]; d = vp[15u] - vp[13u];
    } else if (p == 4u) {
      a = vp[2u] + vp[3u]; b = vp[6u] + vp[7u]; c = vp[10u] + vp[11u]; d = vp[14u] + vp[15u];
    } else {
      a = vp[3u] - vp[2u]; b = vp[7u] - vp[6u]; c = vp[11u] - vp[10u]; d = vp[15u] - vp[14u];
    }
    let len = sqrt(a * a + b * b + c * c);
    if (len > 1.0e-8) {
      a = a / len; b = b / len; c = c / len; d = d / len;
    }
    planes[p * 4u] = a;
    planes[p * 4u + 1u] = b;
    planes[p * 4u + 2u] = c;
    planes[p * 4u + 3u] = d;
  }
  return planes;
}

@compute @workgroup_size(64)
fn cs_cull(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let b = wg.y;
  if (b >= params.batch_n) {
    return;
  }
  let base = params.ranges[b].x;
  let cnt = params.ranges[b].y;
  let li = wg.x * CHUNK + local; // instance index within the batch
  let capacity = params.capacity;

  if (local == 0u) {
    var vpa: array<f32, 16>;
    for (var col: u32 = 0u; col < 4u; col = col + 1u) {
      for (var row: u32 = 0u; row < 4u; row = row + 1u) {
        vpa[col * 4u + row] = params.vp[col][row];
      }
    }
    wg_planes = cull_extract_planes(vpa);
    wg_chunk_base = 0u;
  }
  workgroupBarrier();

  var vis: u32 = 0u;
  if (li < cnt) {
    // cull_sphere_visible (engine/cull.blood): same indexing, same op order.
    let m = matrices[base + li];
    let mn = params.bounds[b * 2u];
    let mx = params.bounds[b * 2u + 1u];
    let cx = (mn.x + mx.x) * 0.5f;
    let cy = (mn.y + mx.y) * 0.5f;
    let cz = (mn.z + mx.z) * 0.5f;
    let wx = m[0u][0u] * cx + m[1u][0u] * cy + m[2u][0u] * cz + m[3u][0u];
    let wy = m[0u][1u] * cx + m[1u][1u] * cy + m[2u][1u] * cz + m[3u][1u];
    let wz = m[0u][2u] * cx + m[1u][2u] * cy + m[2u][2u] * cz + m[3u][2u];
    let hx = (mx.x - mn.x) * 0.5f;
    let hy = (mx.y - mn.y) * 0.5f;
    let hz = (mx.z - mn.z) * 0.5f;
    let sx = sqrt(m[0u][0u] * m[0u][0u] + m[0u][1u] * m[0u][1u] + m[0u][2u] * m[0u][2u]);
    let sy = sqrt(m[1u][0u] * m[1u][0u] + m[1u][1u] * m[1u][1u] + m[1u][2u] * m[1u][2u]);
    let sz = sqrt(m[2u][0u] * m[2u][0u] + m[2u][1u] * m[2u][1u] + m[2u][2u] * m[2u][2u]);
    var sc = sx;
    if (sy > sc) { sc = sy; }
    if (sz > sc) { sc = sz; }
    let r = sqrt(hx * hx + hy * hy + hz * hz) * sc;
    var inside: bool = true;
    for (var p: u32 = 0u; p < 6u; p = p + 1u) {
      let dist = wg_planes[p * 4u] * wx + wg_planes[p * 4u + 1u] * wy + wg_planes[p * 4u + 2u] * wz + wg_planes[p * 4u + 3u];
      if (dist < -r) {
        inside = false;
        break;
      }
    }
    vis = select(0u, 1u, inside);
  }
  wg_vflag[local] = vis;
  workgroupBarrier();

  // Workgroup-uniform sequential scan: intra-chunk prefix ranks (instance
  // order) + chunk visible count.
  if (local == 0u) {
    var run: u32 = 0u;
    for (var i: u32 = 0u; i < CHUNK; i = i + 1u) {
      if (wg_vflag[i] != 0u) {
        wg_vrank[i] = run;
        run = run + 1u;
      }
    }
    if (run != 0u) {
      wg_chunk_base = atomicAdd(&result[capacity + b], run);
      atomicAdd(&result[capacity + 64u], run);
    }
  }
  workgroupBarrier();

  if (li < cnt) {
    atomicStore(&result[base + li], vis);
    if (vis != 0u) {
      atomicStore(&result[capacity + 65u + base + wg_chunk_base + wg_vrank[local]], base + li);
    }
  }
}
