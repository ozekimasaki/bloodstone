# FBX decoder evaluation — ufbx (Phase L0, 2027-01-01)

## Verdict: FEASIBLE — high confidence, best-in-class fit for the repo's freestanding-wasm pattern

ufbx is a single-file C99 FBX loader with **first-class freestanding support**
(documented `UFBX_NO_LIBC` / `UFBX_EXTERNAL_*` hooks). It is dramatically closer
to the stb_image/Draco/Basis vendoring pattern than any C++ alternative.

## What was vendored (verified)

| File | Bytes | Source |
|---|---|---|
| `ufbx.c` | 1,186,231 | `raw.githubusercontent.com/ufbx/ufbx/main/ufbx.c` |
| `ufbx.h` | 225,584 | same repo, `ufbx.h` |
| `LICENSE` | — | dual **MIT / Unlicense** (MIT option matches repo precedent) |

- Version: `UFBX_HEADER_VERSION = ufbx_pack_version(0, 25, 0)`; latest tag `v0.25.0` (main == tag at fetch time).
- **Repo moved**: `bqqbarbhce/ufbx` now 404s (GitHub API + raw + web all confirmed). Canonical repo is `ufbx/ufbx`, default branch `main`. Task brief's URL is stale; recorded here.

## What was actually built and run (verified, not assumed)

1. **Native C99 compile**: `clang -O2 -std=c99 -Wall -c ufbx.c` — clean, no warnings (Apple clang 21.0.0). `build.sh` produces `build/libfbx_decode.a` (ufbx.o + bsf_decode.o).
2. **Freestanding wasm compile + link**: `build_wasm.sh` with `--target=wasm32 -O2 -nostdlib -fno-builtin -DUFBX_NO_LIBC -DUFBX_NO_STDIO -DUFBX_NO_SSE -DUFBX_NO_ASSERT` → `build/fbx_decode.wasm` = **294,628 bytes (~288 KiB)**, far under the 2 MiB basis precedent gate.
3. **Zero-import check (Node)**: `WebAssembly.Module.imports` = `[]`; all 15 exports present (`bsf_*`, `bs_alloc`, `bs_reset`, `memory`).
4. **Runtime smoke test (error paths only)**: instantiated with `{}`, `bsf_open(0,0) = -4`, `bsf_open(garbage,64) = -1`, `bsf_mesh_count() = 0`, `bs_reset()` ok.

**NOT verified**: decoding any real FBX file (no fixture exists yet), wasm-vs-native
bit-identity, math accuracy. `bsf_mesh_data` / `bsf_material_info` / `bsf_anim_info` /
`bsf_skin_info` are explicit `-2` (NOT IMPLEMENTED) stubs. `bsf_open`/counts/`bsf_mesh_info`
are real thin wrappers but have only been exercised on error paths.

## Freestanding-wasm fit (source-verified)

- `UFBX_NO_LIBC` removes ALL libc header includes; `UFBX_NO_STDIO` compiles out every
  FILE API path (memory-only loading via `ufbx_load_memory`). **No `file_utils_stub.cpp`
  equivalent is needed** (unlike Draco).
- **`wasm_include/` is EMPTY — 0 stub headers required** (vs Draco's 46). ufbx only needs
  `stdint/stddef/stdbool/stdarg`, which are compiler-provided freestanding headers.
- External hook surface (all provided in `decode_wasm.c`):
  - malloc: `ufbx_malloc/ufbx_realloc(ptr, old_size, new_size)/ufbx_free(ptr, old_size)` — old_size-aware, maps cleanly onto the bump arena (free = no-op, reset-per-call).
  - string: strlen/memcpy/memmove/memset/memchr/memcmp/strcmp/strncmp (8).
  - math: sqrt/sin/cos/tan/asin/acos/atan/atan2/pow/fmin/fmax/fabs/copysign/nextafter/rint/floor/ceil/isnan (18, all double).
- No pthread/Win32 threading: thread pool is opt-in via callback-based `ufbx_thread_opts`; zeroed opts = single-threaded. SSE gated off on wasm32.
- Allocator is fully hookable per-load (`ufbx_allocator_opts` with `memory_limit` /
  `allocation_limit`) — usable as a hard size gate analogous to basis's <2 MiB input gate.

### Bit-identity risk (the main remaining engineering risk)

ufbx internal math is **double** (`UFBX_REAL_TYPE` default; `UFBX_REAL_IS_FLOAT` exists but
changes internal precision — do NOT use it for parity). Plan:
- Keep double internals; cast f64→f32 **only at the `bsf_*` boundary**.
- Transcendentals (sin/cos/pow/atan…) have no wasm instruction. Host libm results differ
  from any software implementation, so **both native and wasm builds must use the SAME
  vendored deterministic soft-libm** (native also compiled with `UFBX_EXTERNAL_MATH` +
  `UFBX_MATH_PREFIX=ufbx_`). sqrt/fabs/floor/ceil/rint map to exact wasm instructions.
- `decode_wasm.c` currently contains **PLACEHOLDER** Taylor-series math, clearly marked.
  It links and runs error paths but is NOT production quality and NOT parity-safe.
  Replace with an audited soft-libm (e.g. musl-derived, vendored) before any parity claim.

## Feature coverage (header/source-verified types)

Binary + ASCII FBX (ASCII parser present in ufbx.c), meshes with triangulation,
skin deformers/clusters, blend deformers/channels/shapes, anim stacks/layers/values/curves
plus `ufbx_bake_anim` baking API, materials (FBX + PBR property sets), textures with
**embedded content blob** (`ufbx_texture.content` — raw PNG/JPEG bytes, directly feedable to
the existing `bs_decode_image` / `bsk_transcode_rgba8` pipelines), lights, cameras,
constraints, NURBS curves/surfaces/trim (tessellation APIs), LOD groups, cache deformers.
This exceeds the engine's current element vocabulary; unsupported elements (constraints,
NURBS, caches) can be skipped or tessellated at the host boundary.

## Streaming-import integration design (planned, not implemented)

Follows `native/image_decode/gltf_images.c` glue template:
1. Host reads file bytes → `bsf_open(bytes, len)` (wasm: `bs_alloc` input copy; native: direct).
2. Enumerate: `bsf_mesh_count/info`, `bsf_material_count`, `bsf_skin_count`, `bsf_anim_stack_count`.
3. Per element: extract into a malloc'd f32 temp (host) or `bs_alloc` scratch (wasm), then call
   engine ABI **per element**: `bs_mesh_add_raw` (mesh.blood:567), `bs_material_add`
   (material.blood:507), `bs_entity_add` (loaders.blood:162), `bs_skin_*`, `bs_anim_clip_add`.
4. `bsf_close` + `bs_reset` (wasm) / free temps (native). `.slice()` results in web glue like `web/draco_decode.js`.

**Why per-element streaming is mandatory**: engine capacities (128 meshes / 256 materials /
1024 entities / 64 textures 16 MiB / 8 MiB scene scratch / 4 MiB decoded-view arena) cannot
stage a whole FBX scene. ufbx's own scene graph lives in the decoder arena (48 MiB static,
256 MiB wasm max — same as Draco/Basis), never in engine scratch. Large scenes must fail
gracefully per-element at engine capacity, not at decode time. Embedded textures >1024² or
>16 MiB total must be downscaled/rejected at the boundary (existing texture gate).

## Size / arena implications

- wasm module: 288 KiB verified (plenty of headroom under 2 MiB; full extraction code will grow it, estimate <600 KiB).
- Arena: 48 MiB static (matches basis). ufbx temp+result allocations are bump-allocated; free no-op means peak = whole-scene retention until `bs_reset`. For very large FBX (>48 MiB decoded scene) use `ufbx_allocator_opts.memory_limit` to fail cleanly; consider `ignore_geometry`/`ignore_animation` opts for partial loads.
- Input size gate: recommend <32 MiB FBX input initially (arena-bound), enforced host-side like basis's <2 MiB gate.

## Effort estimate (honest)

- Done (this phase): vendoring, native+wasm builds, zero-import verification, error-path smoke. ~0.5 day.
- Soft-libm + parity harness + first binary FBX fixture (mesh-only): ~2–4 days.
- Full extraction (materials/PBR, skins, blendshapes, baked anim, embedded textures) + host glue + web injection + ASCII fixtures + 3-host parity: ~2–3 weeks.
- Riskiest item: deterministic soft-libm parity (double transcendentals used in anim evaluation and NURBS tessellation).

## Skeleton inventory

- `ufbx.c`, `ufbx.h`, `LICENSE` — vendored, unmodified.
- `bsf_decode.c` — planned API; open/counts/mesh_info real-but-untested-on-real-files; data APIs `-2` stubs.
- `decode_wasm.c` — bump arena + ufbx hooks; **placeholder math, marked**.
- `build.sh`, `build_wasm.sh` — **actually run, passing** (see above). Output under `build/` (not `dist/`) to respect Phase L0 new-dirs-only constraint; move to `dist/` at integration.
- `wasm_include/` — intentionally empty (0 stubs needed).
- No selfcheck yet: no FBX fixture exists; deliberately omitted rather than faked.

---

# L1 implementation status (geometry import, 2027-01-01)

## What now works (verified, not assumed)

- **Real geometry decode** over ufbx: `bsf_open(ptr,len)->handle`, `bsf_close`,
  `bsf_mesh_count/info`, `bsf_mesh_data` pack the engine 64-byte Vtx
  (pos3/nrm3/uv2/tangent4/color4) + sequential u32 indices, one Vtx per
  triangulated corner. Materials/anim/skins enumerated but extraction is `-2` (L2).
- **Deterministic soft-libm** (`bsf_math.c`) compiled into BOTH native and wasm;
  the L0 placeholder Taylor math is gone. ufbx uses `UFBX_EXTERNAL_MATH`
  (native) / `UFBX_NO_LIBC` (wasm); both builds use `-ffp-contract=off` so double
  math is exactly rounded and identical across arm64/x86 and wasm32.
- **Bit-identity ACHIEVED for the geometry path**: `tests/fbx_decode.test.mjs`
  compares a native selfcheck dump vs wasm output byte-for-byte (632 bytes for
  the fixture) — exact match. f64->f32 casts only at the `bsf_*` boundary.
- **Builds**: `build.sh` -> `dist/libfbx_decode.a` + `dist/fbx_selfcheck`
  (decodes the fixture, prints counts); `build_wasm.sh` -> `dist/fbx_decode.wasm`
  = ~296 KiB, **zero imports** (Node `WebAssembly.Module.imports == []`), all
  `bsf_*` + `bs_alloc/bs_reset/memory` exports present. Wired into `tools/build.sh`.
- **Host glue**: `web/fbx_decode.js` (zero-import wrapper) + `web/wasm.js`
  `setFbxDecoder`/`fbxImport`. `tests/m16_fbx.test.mjs` imports the fixture ->
  2 entities / 2 meshes (tri 3v/3i, quad 6v/6i), positions+normals verified.
- Fixture: `tools/make_fbx_fixture.mjs` -> `tests/fixtures/fbx/tri_quad.fbx`
  (ASCII FBX 7.4, triangle + quad, ByPolygonVertex normals/UVs).

## Deviation from the brief (honest)

- The brief says call `bs_mesh_add_raw` per mesh. **That symbol is NOT an
  exported engine ABI** — only the internal `World.mesh_add_raw` (mesh.blood:567)
  exists; `dist/bloodstone.wasm` exports no raw-mesh entry point, and `engine/`
  is off-limits. `fbxImport` therefore bridges decoded geometry through the
  existing `bs_gltf_import` ABI (de-interleave Vtx -> minimal glb -> import),
  the SAME host-decode pattern the repo already uses for Draco. It returns the
  added entity count, as requested. No engine change was needed.

## Soft-libm accuracy bounds (determinism != libm-match)

- sin/cos: ~1e-16 rel for |x| < ~1.6e6 (3-part Cody-Waite); deterministic but
  less accurate beyond. ufbx geometry/transform angles are small.
- atan/asin/acos/pow: ~1e-15 rel over normal domains. tan = sin/cos.
- These match between the two Bloodstone builds by construction (same code,
  same flags); they are NOT claimed to match the host libm bit-for-bit.

## What L2 must add

- Re-enable `ignore_animation`/`ignore_embedded` (currently true for L1).
- `bsf_material_info` (PBR factors + embedded texture blobs via existing
  image/basis pipelines), `bsf_skin_info` (clusters/bind -> bs_skin_*),
  `bsf_anim_info` (ufbx_bake_anim -> bs_anim_clip_add). These exercise the
  pow/atan/anim transcendentals already implemented deterministically.
- Node transforms / hierarchy -> entity TRS + parenting (L1 imports meshes in
  local space with identity transforms).
- Native host glue `fbx_import.c` (enumerate -> feed engine) if a non-wasm
  native import path is wanted; the wasm path is what the Node tests exercise.
- Larger/ binary FBX fixtures + 3-host parity beyond the ASCII geometry fixture.