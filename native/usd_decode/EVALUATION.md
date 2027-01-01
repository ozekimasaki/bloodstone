# USD decoder evaluation — tinyusdz / LightUSD (Phase L0, 2027-01-01)

## Verdict: FULL USD via freestanding zero-import wasm = NOT feasible short-term (HIGH risk).
## Recommended: staged approach — hand-rolled single-layer crate reader first (fallback B),
## LightUSD subset freestanding port as a time-boxed research spike (option A).

Nothing was vendored for USD (per task: do NOT vendor the large repo). This is a
docs/source-metadata assessment only. **No USD build was run.**

## Upstream status (verified via GitHub API + raw files, 2027-01-01)

- **tinyusdz was renamed to LightUSD** (`lighttransport/LightUSD`; old URL redirects).
- Maturity: **v1.0.0 stable (26.11)**, v1.1.0 RC. Ships AOUSD Core Spec conformance
  work (Lean formalization), MaterialX + USD Physics support, Python (`lightusd`) and
  npm/wasm (`lightusd.js`) packages. Substantially more mature than the "tinyusdz" the
  task brief assumed.
- **License changed: Apache-2.0** (verified `LICENSE` file header; GitHub spdx =
  NOASSERTION due to mixed helper licenses). The brief's "MIT" is stale — old tinyusdz
  was MIT. Apache-2.0 is still permissive and compatible with vendoring, but the change
  must be recorded in any NOTICES file.
- C++ standard: README says **C++17** for the core; the official WASM build uses
  **C++20 coroutines** for the async JS boundary (web/README.md). Assume core C++17,
  wasm-binding C++20.
- **No exceptions** (`nonstd::expected` + error strings, stated design goal), zero
  external dependencies (no Boost/TBB). RTTI usage not audited — assume present until
  a `-fno-rtti` compile probe proves otherwise.
- Heavy STL: `std::map/vector/string/unique_ptr/function` throughout core types
  (seen in doc/composition.md code excerpts), mutex wrappers (`tsa-mutex.hh`),
  `ResourceLimits` (default resident ceiling **1 GiB** — must be tightened drastically
  for our 48 MiB arena), `LIGHTUSD_NATIVE_IO=OFF` CMake option exists (filesystem I/O
  can be compiled out — a genuine freestanding lever).
- Repo size ~258 MB (tests/assets included). **Do not vendor wholesale.**

## Format & composition coverage (documented, self-assessed by upstream)

- Read **and write** USDA (text), USDC (crate binary), USDZ (zip).
- Crate versions **0.4.0 → 0.14.0** (`src/crate/crate-format.hh` constants verified),
  incl. 0.10 timecode, 0.11 relocates, 0.12/0.13 splines.
- Composition (doc/composition.md): all LIVRPS arcs — sublayers, inherits, variants
  (deferred selection per Spec 10.3.2.5), references, payloads (eager), specializes —
  plus relocates, cycle detection, layer offsets, `active` filtering. Upstream claims
  correctness with honest caveats: nested-arc specializes "globally weaker" edge cases;
  `order` ListEditQual on refs/payloads warns+skips.
- Instancing: detection/grouping (instance keys) implemented; **prototype memory sharing,
  proxy prims, nested instancing NOT implemented** (upstream gap table).
- Two cores exist: new AOUSD-aligned `src/core` (default) and deprecated `legacy`.
  Any vendoring must target core only.

## Freestanding-wasm risk assessment (the BIG risk, confirmed)

- Upstream's own wasm path is **Emscripten** (`emcmake`, 2 GB memory limit, libc/JS
  imports) — the opposite of our zero-import freestanding pattern.
- Porting to our pattern requires Draco-style STL stub headers, but LightUSD's STL
  surface is far larger than Draco's decoder-only subset: ordered `std::map` (red-black
  tree or stub-as-vector), `std::function`, `std::unique_ptr`, streams/format
  (`strfmt.hh`), mutexes, and possibly coroutines in the load path. Draco needed 46
  stub headers for a *decoder-only* subset; estimate **60–100+** here, with semantic
  traps (map ordering affects composition determinism → parity).
- Double-precision math + `std::map` iteration order + hash seeds are additional
  wasm-vs-native bit-identity hazards beyond FBX's soft-libm problem.
- Size: unknown for a freestanding core-only build; Emscripten MinSizeRel sizes are not
  published in the README table ("varies by toolchain"). **Assume 2–6 MiB** — likely
  over the 2 MiB gate precedent. Unverified.

## Recommended vendoring strategy

**Option A (research spike, time-boxed ~3–5 days):** vendor ONLY `src/core`,
`src/crate` (reader files, drop writer), `src/parser` (usda), `src/tydra` render
extraction, `src/nonstd`, `src/external` (lz4 etc.), excluding mcp/python/tools/legacy/
imageproc. Attempt freestanding compile with stub STL. **Decision gate — fall back to B
if ANY of:**
1. stub-header surface exceeds ~60 headers or requires semantically risky stubs
   (ordered map, coroutines, threads) that cannot be made deterministic;
2. module exceeds 2 MiB at -O2 with reader+composition stripped to load-only;
3. 48 MiB arena cannot hold composition of a representative fixture with
   `ResourceLimits` tightened (default 1 GiB resident is 20× our arena);
4. parity vs `usdcat` cannot be made bit-stable across native/wasm.

**Option B (fallback, recommended first production step): hand-rolled crate reader.**
Pixar's crate format is publicly documented (OpenUSD `pxr/usd/usd/crateFormat.dox` and
the crate file layout); LightUSD's `src/crate/crate-format.hh` + `crate-reader*.cc`
(Apache-2.0) serve as a readable reference. Scope: **single-layer USDC**, no composition
arcs — tokens/paths/fields sections, compressed (LZ4) and uncompressed arrays, crate
0.7–0.9 value types covering Mesh points/faceVertexCounts/faceVertexIndices, xformOps,
primvars, basic UsdPreviewSurface material attrs. Fits the Draco pattern exactly:
C++17 or C99, bump arena, zero imports, small module (estimate 100–300 KiB), deterministic.
- USDZ: zip container — vendor a tiny inflate (e.g. puff.c, zlib license) or accept
  stored entries only initially; find the single `.usdc` layer, reject multi-layer.
- USDA: defer, or hand-roll a minimal text parser later (grammar is regular-ish but
  composition-free subset is bounded).
- Composition arcs (references/sublayers/variants): explicitly OUT of scope for B;
  document as unsupported, reject files whose root layer has arcs (detectable from
  crate metadata) with a clear error code.

## Cross-check tooling (dev-only, never runtime)

- `usdcat` from **pip `usd-core`** (Pixar's official wheels): canonical flatten/print for
  parity fixtures, exactly like Pillow for image_decode and the Draco selfcheck pattern.
- LightUSD's own `lusdcat` as a second opinion where usd-core and LightUSD disagree.
- Fixture pipeline: author small USDA → `usdcat -o .usdc` → decode natively + wasm →
  compare f32 element streams (FNV or exact) → feed engine ABI.

## Streaming-import integration design (same seam as FBX)

Host decodes → per-element calls into `bs_mesh_add_raw` / `bs_material_add` /
`bs_entity_add` / `bs_anim_clip_add`. USD scenes (esp. instanced/referenced ones) blow
past engine capacities (128 meshes / 8 MiB scratch / 4 MiB decoded-view arena) even more
readily than FBX; per-element streaming is mandatory, never whole-stage staging.
Instance prototypes map naturally to one engine mesh + N entities (transform-only), which
*helps* the 128-mesh cap. Time-sampled animation → bake/resample at the boundary like FBX.
f64→f32 casts at the boundary only; crate half-float (float16) conversion must be exact
and identical on both hosts (integer bit manipulation, no libm).

## Effort estimate (honest, assumed — no USD build was run)

- Option B single-layer USDC mesh+xform+PreviewSurface reader + fixtures + parity: **~1–2 weeks**.
- Option A spike: ~3–5 days to gate decision; if it passes, full port **several weeks–months**
  (STL stub semantics + composition determinism dominate).
- Full USD (all arcs, variants, instancing sharing, USDZ multi-layer) in freestanding wasm:
  **not committed** — treat as a later milestone contingent on the gate.

## Open items to verify before any USD implementation

1. `-fno-rtti -fno-exceptions` compile probe of the core subset (RTTI usage unaudited).
2. Whether core load path (not just JS bindings) requires C++20 coroutines.
3. Actual freestanding module size and arena peak on a representative crate fixture.
4. Apache-2.0 NOTICES handling for vendored subset (license differs from brief's MIT assumption).