# Bloodstone Technical Specification

> Canonical documentation: https://ozekimasaki.github.io/bloodstone/en/ (this file is the migration source and archive).

Corresponding product requirements: `docs/PRD.md`
Target version: Bloodstone 0.1.0, ABI version 18, frame packet version 6, scene format version 13, material format version 4
Baseline toolchain: Blood 0.0.22 (`math` v0.0.22), Node.js 26.13, Apple clang 21, macOS 27.2 (Apple Silicon)
Portable OpenGL 3.3 host verification environment: Ubuntu 24.04 (clang 18, Mesa llvmpipe on Xvfb). Windows (Win32/WGL) provides source and build scripts only; execution verification has not been performed.

## 1. Overall Architecture

```
                   +------------------------------+
                   |  engine/ (Blood package)     |
                   |  bloodstone                  |
                   |  ECS / physics / camera / mesh |
                   |  material / JSON / glTF      |
                   |  scene / frame gen / demo    |
                   +--------------+---------------+
                                  | shares a fixed-capacity World
              +-------------------+-------------------+
              |                                       |
      wasm32 cdylib (C ABI)              native staticlib / cdylib (C ABI)
              |                                       |
      +-------+--------+            +-----------------+---------------+
      | web/           |            | native/ (macOS) | native/gl/      |
      | ES Modules     |            | Objective-C     | portable C      |
      | WebGL2 host    |            | AppKit + Metal  | OpenGL 3.3 host |
      | showcase +     |            | viewer + HUD    | X11/GLX, Win32/WGL |
      | editor         |            | offscreen       | CGL, HUD, CLI   |
      +----------------+            +-----------------+-----------------+
```

- The Blood core does not call GPU APIs. It produces physics state, scene state, and the frame packet used for drawing.
- The host allocates memory for `World` and I/O buffers, calls ABI functions, interprets the frame packet, and draws to the GPU.
- Web and native use the same frame packet, the same scene format, and the same lighting equations.
- `web/wgpu.js` is the browser WebGPU host, selected with `?backend=webgpu` (the default stays WebGL2). It consumes the same frame packet v6 and mirrors the GLSL pipeline in WGSL (`shaders/wgsl/`): shadow slots (single-face / point cube / CSM / VSM), the post chain (AgX / Neutral tonemap, bloom, FXAA, vignette, SSAO, DOF), skinning / morphs, batches, sprites / points / lines, and transmission. Parity scenes measure MAE <= 2.64/255 against the WebGL2 host with zero console errors; the byte-identical offscreen gate remains WebGL2 / Metal / OpenGL 3.3.
- `native/gl/` is a portable host that draws the same frame packet with OpenGL 3.3 core. Linux uses X11/GLX (window and offscreen), Windows uses Win32/WGL (loading `bloodstone.dll` at runtime), and macOS uses CGL (offscreen only, for comparison with the Metal version).

## 2. Repository Layout

```
.
├── workspace.blood          Workspace definition (members: ["engine"])
├── package.lock             Dependency lock (math v0.0.22)
├── README.md               English (main)
├── README.ja.md            Japanese
├── README.zh.md            Chinese (Simplified)
├── docs/
│   ├── PRD.md              Product requirements (English)
│   ├── SPEC.md             Technical specification (English)
│   ├── PRD.ja.md           Product requirements (Japanese original)
│   └── SPEC.ja.md          Technical specification (Japanese original)
├── engine/
│   ├── package.blood        Package bloodstone
│   ├── world.blood          World definition, capacities, constants, initialization
│   ├── ecs.blood            Entity and component columns
│   ├── physics.blood        Shapes, collision detection, contact manifolds, solver
│   ├── camera.blood         Camera pool (orbit/perspective/orthographic), matrices, raycast, picking
│   ├── light.blood          Light table (directional, point, spot, hemisphere)
│   ├── mesh.blood           Primitive generation, mesh info, vertex readout
│   ├── material.blood       Material table, .bmat import/export
│   ├── json.blood           Allocation-free JSON cursor and writer
│   ├── gltf.blood           GLB import
│   ├── scene.blood          .bscene save/load
│   ├── frame.blood          Frame packet generation
│   ├── showcase.blood       Showcase construction and default scene
│   ├── strings.blood        Fixed-length UTF-8 strings, base64, number formatting
│   ├── api.blood            @export functions (bs_*)
│   └── bloodstone_tests.blood  Blood unit tests
├── shaders/
│   ├── glsl/
│   │   ├── fullscreen.vert.glsl
│   │   ├── sky.frag.glsl
│   │   ├── shadow.vert.glsl
│   │   ├── shadow.frag.glsl
│   │   ├── main.vert.glsl
│   │   ├── main.frag.glsl
│   │   ├── line.vert.glsl
│   │   └── line.frag.glsl
│   └── msl/
│       └── shaders.metal    Shader functions for all passes
├── web/
│   ├── index.html
│   ├── style.css
│   ├── main.js              Boot, mode switching, frame loop
│   ├── wasm.js              wasm loading, World and buffer allocation, ABI wrappers
│   ├── gl.js                WebGL2 renderer
│   ├── editor.js            Scene list, inspector, operations
│   ├── materials.js         .bmat utilities and sRGB conversion
│   └── icons.js             Lucide inline SVG
├── native/
│   ├── main.m               Argument parsing, app launch, offscreen
│   ├── app.m / app.h        AppKit window, HUD, input
│   ├── renderer.m / renderer.h  Metal renderer
│   ├── frame.h              Frame packet offset constants
│   ├── Info.plist
│   ├── build.sh
│   └── gl/                  Portable OpenGL 3.3 host (C)
│       ├── glmain.c         CLI, window loop, HUD state, offscreen
│       ├── glrenderer.c / glrenderer.h  OpenGL 3.3 renderer
│       ├── glhud.c / glhud.h  Font atlas and HUD drawing (stb_truetype)
│       ├── glfuncs.c / glfuncs.h  GL constants and function-pointer loading
│       ├── bsapi.h, bsapi_static.c (staticlib link), bsapi_dll.c (DLL load)
│       ├── glio.c / glio.h  File I/O and PNG export (stb_image_write)
│       ├── glplatform.h, bsg_frame.h  Platform boundary and packet constants
│       ├── platform_x11.c   Linux: X11/GLX
│       ├── platform_win32.c Windows: Win32/WGL
│       ├── platform_cgl.c   macOS: CGL (offscreen only)
│       ├── vendor/          stb_truetype.h, stb_image_write.h
│       ├── build.sh         Linux / macOS build
│       └── build_windows.ps1 Windows build (DLL + EXE)
├── materials/
│   ├── index.json
│   └── *.bmat               Showcase materials
├── assets/
│   ├── sample.glb           Import-test GLB (regenerable via script)
│   ├── brand/               Logos (bloodstone-banner.svg / .png, bloodstone-mark.svg / .png)
│   └── screenshots/         Real renders used in the README (excerpts from test output)
├── tools/
│   ├── build.sh             wasm and staticlib build
│   ├── serve.mjs            Static HTTP server
│   ├── e2e.mjs              Browser automation (ego-browser)
│   ├── make_sample_glb.mjs  Import-test GLB generation
│   ├── verify.sh            Runs all verification
│   └── verify-gl.sh         Portable OpenGL host verification
├── tests/
│   ├── abi.test.mjs         Node ABI verification
│   ├── parity.py            WebGL2 vs Metal image comparison
│   ├── image_check.py       Basic screenshot checks
│   └── fixtures/            Small JSON for verification and image output directory
└── dist/                    Build outputs (gitignored)
```

## 3. Build and Run

### 3.1 Blood Manifests

`workspace.blood`:

```
Workspace {
    members: ["engine"]
}
```

`engine/package.blood`:

```
Package {
    name: "bloodstone"
    version: "0.1.0"
    ffi: Ffi { symbols: ["bs_*"] }
    caps: []
    deps: [Dep { name: "math", source: .Blood, caps: [] }]
    test_caps: []
}
```

`blood pkg lock` pins `math` v0.0.22 into `package.lock`. Always update the lock when dependencies change.

### 3.2 Build Commands

Run from the repository root.

```
blood pkg lock
blood check
blood lint
blood test
blood test --release
blood build bloodstone --release --target wasm32-unknown-unknown --emit cdylib -o dist/bloodstone.wasm
blood build bloodstone --release --emit staticlib -o dist/libbloodstone.a --emit-header dist/bloodstone.h
```

- The wasm output is `dist/bloodstone.wasm` (no imports required).
- The native outputs are `dist/libbloodstone.a` and `dist/bloodstone.h`.
- `tools/build.sh` runs the two builds above in sequence with `--release` and checks that the outputs exist. Distribution and performance measurement use `--release` builds. `blood test` runs both debug and `--release`.
- `native/gl/build.sh` rebuilds the staticlib with `--release` when `dist/libbloodstone.a` is missing or any `.blood` in `engine/` is newer than the staticlib, then links the OpenGL host.

### 3.3 Running the Web App

```
node tools/serve.mjs --port 4173
```

Open `http://localhost:4173/`. The display mode is switched via URL query.

| Query | Meaning |
| --- | --- |
| none, or `?mode=showcase` | Showcase view. Compact top bar with control hints and a button to switch to the editor. |
| `?mode=editor` | Editor view. Scene list, inspector, and editing operations. |
| `?mode=plain&w=800&h=600&steps=180&view=lit` | Draw-only mode for verification. No UI; the canvas is `w`×`h` in CSS pixels with devicePixelRatio fixed at 1. After `steps` fixed steps it draws one frame and sets `window.__bloodstoneReady` to `"1"`. On failure it puts a message in `window.__bloodstoneError`. Adding `scene=<URL>` loads that `.bscene` instead of the demo before running `steps` (with `steps=0` it draws the loaded state as-is). Adding `gltf=<URL>` adds that `.glb` via `bs_gltf_import`. With neither `scene` nor `gltf` it builds the demo; with only `gltf` it adds to an empty scene. If fetching or parsing `scene` or `gltf` fails, it puts a message in `window.__bloodstoneError` and does not set `__bloodstoneReady`. `view` is `lit`, `albedo`, `normal`, or `shadow`. |

In normal modes `window.__bloodstone` exposes `{ ready, error, stats: { fps, frameMsP95, entities, bodies, substeps, backend }, state: { paused, viewMode, cameraAuto, selected } }` so E2E verification can read it.

`tools/serve.mjs` serves the repository root, returning `application/wasm` for `.wasm`, `text/javascript` for `.js` and `.mjs`, `model/gltf-binary` for `.glb`, `application/json` for `.bmat` and `.bscene`, and `text/plain` for `.glsl`. It does not allow caching. Requests to `/` (and `/index.html`, `/web`) are 302-redirected to `/web/` preserving the query.

### 3.4 Native Build and Run

```
native/build.sh
./dist/bloodstone-view
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --scene scene.bscene
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --gltf assets/sample.glb
```

`native/build.sh` calls `tools/build.sh` to produce `dist/libbloodstone.a` and `dist/bloodstone.h`, then compiles `native/*.m` with `clang -fobjc-arc` and links `dist/bloodstone-view`. The frameworks used are Foundation, AppKit, Metal, MetalKit, QuartzCore, ImageIO, and CoreGraphics. No additional libraries need to be linked.

The runtime shader search order is:

1. Environment variable `BLOODSTONE_SHADERS`
2. `../shaders/msl/shaders.metal` relative to the executable
3. `shaders/msl/shaders.metal` in the current directory

### 3.5 Portable OpenGL 3.3 Host

The OpenGL 3.3 core host that runs natively on Linux and Windows lives in `native/gl/`. It runs using only the OS-standard windowing facilities (X11/GLX on Linux, Win32/WGL on Windows) and requires no additional runtime or external libraries. Drawing converts `shaders/glsl/` to GLSL 330 core at runtime. It uses the same frame packet, HUD, input, and CLI as the Metal version.

Building on Linux:

```
sudo apt install clang libx11-dev libgl-dev     # example for Ubuntu 24.04
./native/gl/build.sh
```

- If `dist/libbloodstone.a` and `dist/bloodstone.h` are missing, it first runs `blood build bloodstone --emit staticlib`, then compiles `native/gl/*.c` with `clang -O2` and links with `-lGL -lX11 -lm -ldl` to produce `dist/bloodstone-gl`.
- Blood requires Clang 16 or later (clang 14 on Ubuntu 22.04 fails; verified with clang 18 on Ubuntu 24.04).
- A Blood in another location is specified with `BLOOD=/path/to/blood`, and the C compiler with `CC`.
- An X11 display is required even for offscreen. In headless environments use Xvfb, e.g. `xvfb-run -a ./tools/verify-gl.sh`.

Building on macOS:

- `./native/gl/build.sh` builds `dist/bloodstone-gl`. It is CGL offscreen-only, used for comparison with the Metal version. For a window use the Metal version `dist/bloodstone-view`.

Building on Windows:

```
powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
```

- Run from a Visual Studio Build Tools (`cl` or `clang-cl`) developer command prompt.
- It builds the DLL with `blood build bloodstone --target windows-x64 --emit cdylib -o dist\bloodstone.dll`, then links `native\gl\*.c` with `opengl32.lib user32.lib gdi32.lib` to produce `dist\bloodstone-gl.exe` (using `bsapi_dll.c`, excluding `bsapi_static.c` and `platform_x11.c` / `platform_cgl.c`).
- The EXE loads `bloodstone.dll` at runtime via `LoadLibraryA` and `GetProcAddress` (no import library needed). The search order is the environment variable `BLOODSTONE_DLL`, the EXE folder, then PATH.
- Windows build and execution have not been verified on real hardware. Only source and build scripts are provided; behavior is treated as unconfirmed.

Running:

```
./dist/bloodstone-gl
./dist/bloodstone-gl --offscreen out.png --width 800 --height 600 --steps 180 --view lit
```

- Command-line arguments, exit codes, and offscreen PNG behavior are the same as §15.4. Exit 3 is OpenGL context or renderer initialization failure; exit 4 is shader conversion/compilation failure.
- Shader directory search order: environment variable `BLOODSTONE_SHADERS` → `../shaders/glsl` relative to the executable → `shaders/glsl` in the current directory.
- Font search order: environment variable `BLOODSTONE_FONT` → per-OS candidates (Linux: Noto Sans CJK, DejaVu Sans; Windows: Yu Gothic, Meiryo, MS Gothic, Arial; macOS: Hiragino Sans, Arial Unicode). All HUD text is English, so any TTF/OTF with Latin glyphs works and a Japanese font is not required. If none is found, the HUD is disabled and windowed launch continues (offscreen is unaffected).
- Windowed launch on macOS prints `The OpenGL host on macOS is offscreen-only. Use the Metal viewer (bloodstone-view) for a window.` and exits with code 3.

## 4. Shared Core Principles

### 4.1 No Dynamic Allocation

- Engine functions perform no heap allocation via `Vec<T>` or `Vec<u8>`.
- State is stored in the host-allocated `World` using only fixed-length arrays and scalar counters.
- Inputs are host-provided slices; outputs are written to host-provided buffers.
- Temporary space is kept within what fixed-length local arrays and arrays inside `World` can hold.
- A static check in `tests/` confirms that `engine/` contains no `Vec<` allocation.

This policy lets wasm and staticlib use the same state representation and removes the need for destruction, GC, and memory-leak management.

### 4.2 Coordinate System and Units

- Right-handed, +Y up, -Z forward. Lengths in meters, mass in kilograms, time in seconds, angles in radians.
- Matrices are column-major, laid out in memory as `m[col * 4 + row]`.
- Quaternions are in `(x, y, z, w)` order. Rotation follows right-handed axis-angle.
- Euler angles are an editor-UI representation only. The editor offers six orders (XYZ / XZY / YXZ / YZX / ZXY / ZYX, named by application order); the engine stores only quaternions.
- All colors are linear RGB. Conversion to sRGB happens only at the final display stage and in the editor UI.
- Camera vertical FOV is in radians. NDC Y points up.

### 4.3 Version Numbers

| Item | Value | How to obtain |
| --- | --- | --- |
| ABI | 18 | `bs_abi_version()`. Capacities and strides via `bs_abi_info` (32 words; 64-word extended block adds batch/instancer/sprite/point/line/RT/post/anim caps and offsets). |
| Frame packet | 6 | Header word 0 |
| Scene format | 13 | JSON `version`. Loading accepts 1-13. |
| Material format | 4 | JSON `version`. Loading accepts 1, 2, 3, and 4. |

## 5. Fixed Capacities and World

### 5.1 Capacities

| Constant | Value | Meaning |
| --- | --- | --- |
| `MAX_VERTICES` | 65536 | Total vertex store. 64 bytes per vertex. |
| `MAX_INDICES` | 262144 | Total index store. 32 bits per element. |
| `MAX_MESHES` | 128 | Number of meshes. |
| `MAX_MATERIALS` | 256 | Number of materials. |
| `MAX_ENTITIES` | 1024 | Number of entity slots. |
| `MAX_BODIES` | 128 | Number of rigid bodies. |
| `MAX_CONTACTS` | 2048 | Fixed pool of contact manifolds. |
| `MAX_LIGHTS` | 32 | Number of light slots (directional 4, point 8, spot 8, hemisphere 2; up to 22 total). |
| `MAX_NAME_BYTES` | 64 | UTF-8 byte-length limit for entity, mesh, and material names. |
| `MAX_CAMERAS` | 8 | Number of camera-pool slots. |
| `MAX_SHADOWS` | 4 | Number of shadow slots (up to 4 shadow-casting directional/point/spot lights; point uses a 6-face cube atlas). |
| `MAX_SCENE_BYTES` | 8388608 | Limit for the `.bscene` save buffer and load input (8 MiB). |
| `MAX_INSTANCERS` | 64 | Number of instancers. |
| `MAX_BATCH_INSTANCES` | 16384 | Total instances in the instancer matrix pool (ABI 17; was 1024). |
| `MAX_LOD_SETS` | 256 | Number of LOD sets. |
| `LOD_LEVELS` | 4 | Levels per LOD set. |
| `MAX_SPRITES` | 1024 | Number of sprites (billboards). |
| `MAX_POINTS` | 4096 | Number of points. |
| `MAX_LINE_VERTS` | 8192 | Number of line-segment vertices. |
| `MAX_PARTICLES` | 4096 | Number of particles. |
| `MAX_RTS` | 4 | Number of render targets. |
| `MAX_POST_STEPS` | 8 | Number of post passes. |
| `LAYER_ALL` | 0xFFFF | Layer mask with all 16 bits set. Default for lights and cameras. |
| `LAYER_DEFAULT` | 1 | Default entity layer. |
| `SHADOW_SIZE` | 2048 | Side length of the shadow depth texture (pixels). |
| `MAX_TEXTURES` | 64 | Number of texture slots (id 1-63; 0 means "no map"). |
| `TEXTURE_ARENA_BYTES` | 16777216 | Texture pixel arena (16 MiB). Includes all mip levels. |
| `MAX_TEXTURE_DIM` | 1024 | Maximum texture side length (pixels). |
| `ENV_SLOTS` | 2 | Number of environment-cube slots. |
| `ENV_SIZE` | 64 | Environment-cube base face side length (pixels). |
| `ENV_LEVELS` | 7 | Environment-cube mip levels (64 down to 1). |
| `BRDF_LUT_SIZE` | 64 | Side length of the GGX split-sum BRDF LUT (pixels). |
| `MAX_CLIPS` | 64 | Number of animation clips (M4). |
| `MAX_KEYS` | 16384 | Total keyframes (time + 4 f32 values, M4). |
| `MAX_PLAYERS` | 64 | Number of mixer players (M4). |
| `MAX_SKINS` | 32 | Number of skins (M4). |
| `MAX_JOINTS` | 256 | Total joints (M4). |
| `MAX_JOINTS_PER_SKIN` | 64 | Joint limit per skin (M4). |
| `MAX_MORPH_TARGETS` | 128 | Total morph targets (M4). |
| `MAX_MORPH_PER_MESH` | 8 | Morph-target limit per mesh (M4). |
| `MAX_MORPH_VERTS` | 65536 | Total vertices in the morph delta pool (M4). |
| glTF buffer count | 8 | Literal limit in `engine/gltf.blood` (M5, no constant name). |
| glTF binary scratch | 786432 | Total for GLB bin / external buffers / data URI decoding (M5, local array). |
| glTF sampler count | 64 | Same as above (M5). |
| glTF camera count | 64 | Same as above (M5). |
| `GV_MAX_BV` / `GV_MAX_ACC` | 256 / 512 | glTF bufferView / accessor table limits (gltf.blood:7-24). |
| `GV_MAX_MESH` / `GV_MAX_NODE` / `GV_MAX_PRIM` / `GV_MAX_TEX` | 64 / 256 / 64 / 256 | glTF mesh / node / primitive / texture table limits. |

- Capacities are written as numeric literals for the fixed array lengths inside `World`. The capacity constants and array lengths in `engine/world.blood` must match. The frame packet offset constants (`FRAME_*`) are defined in the same file.
- The approximate size of `World` is about 32.0 MiB (33,569,576 bytes; clips / mixer / skin / morph added at M4, sampler metadata at M5, world-matrix cache / tangent cache / camera_revision at ABI 7, the meshopt decoded-view arena at ABI 8, RT format/depth columns at ABI 9, the CUBICSPLINE tangent arena at ABI 10, the kinematic animation-driven flag at ABI 11, the broadphase / CCD columns at ABI 15, the 16384-instance batch matrix pool + morph-8 hi-weight / hi-tangent arenas + CPU-cull mode/stats + additive-clip flag columns + the N-clip blend stack columns (pl_blend_n/pl_blend_clip/pl_blend_w) at ABI 17, the state machine / blend tree / per-clip joint mask columns (sm_ / tree_ / cl_mask_ / pl_sm_) at ABI 18, the event / root-motion columns (cl_root / ev_count / ev_time / evq_ / pl_ev_ / pl_rt_) added at A36 without bumping the ABI). The exact value is returned by `bs_world_size()`.
- The host allocates `bs_world_size()` bytes on a 16-byte boundary and calls `bs_world_init` once before use.
- On wasm use `blood_alloc(size, 16)`; on native use `calloc(1, size)` or `aligned_alloc`.
- The internal field layout of `World` follows the generated header. The host may directly reference only the type names and sizes from the generated header; state reads and writes use ABI functions. Native hosts may, however, read `World` values through the generated header.

### 5.2 What World Holds

- Mesh store: vertex array, index array, vertex counts, index counts, mesh descriptor column.
- Material table: name, kind, color, metallic, roughness, emissive color / strength, 4 parameters.
- ECS columns: active flag, local transform, parent (-1 is root), layer, mesh presence, renderer info, name buffer.
- Rigid-body columns: shape, kind, mass and inverse mass, inertia, velocity, friction, restitution, damping, sleep state, initial pose.
- Light columns: 32 slots. Kind (0 directional, 1 point, 2 spot, 3 hemisphere), direction or position, color (sky color for hemisphere), ground color, intensity, range, shadow flag, layer, cone inner/outer cosines.
- Camera pool: 8 slots. Kind (0 orbit, 1 perspective, 2 orthographic), layer, target, position, yaw, pitch, distance, FOV, near, far, ortho height, auto-orbit flag, and the active slot number.
- Simulation: gravity, time scale, restitution scale, pause, accumulated time, fixed-step time, pulse settings.
- Display: display mode, ambient upper/lower hemisphere colors and intensity, viewport size (default 800×600).
- Revision numbers: `scene_revision`, `mesh_revision`, and `material_revision`, plus `texture_revision`, `env_revision`, `instancer_revision`, `post_revision`, `anim_revision`, `skin_revision`, `morph_revision`, `camera_revision`, and `matrix_revision`.
  - `scene_revision` increases on entity add/remove/transform/name/visibility/shadow flag/mesh assignment/material assignment/parent/layer, camera add/configure/remove/active switch, light add/configure/remove, material add/update, scene/demo construction, glTF import, load rollback, and clearing scene contents. Used for host scene-metadata sync (entity scan, deselection, shadow-cache invalidation).
  - `mesh_revision` increases on mesh add, clear-all, and glTF import/rollback. Used for host GPU mesh-buffer sync.
  - `material_revision` increases on `material_clear_all`, `material_add`, `material_set`, `material_import` (both new add and same-name update), `entity_set_material`, and scene clear/load/glTF-import rollback. Included in the three hosts' shadow-cache key. `world_init` resets all three to 0.
  - `camera_revision` (added at ABI 7) increases on camera operations, separated from `scene_revision`. `matrix_revision` increases when world-matrix inputs change and drives the per-slot world-matrix memo.

### 5.3 Entities and Components

- Entities are referenced by slot number.
- Every active entity has a transform, name, parent (-1 is root), and a 16-bit layer mask (default `LAYER_DEFAULT`).
- An entity is either a draw node with a mesh and material, or a Group (empty node) without them. Groups are created with `entity_add_group` and represented as `group: true` in the scene format. Groups are excluded from drawing, shadows, and raycast, and serve as the transform and visibility reference for children.
- The world matrix is the product of local matrices (`scale`, `rotation`, `translation` composed in that order) from root to self. Parent-chain depth is limited to 64.
- A physics body is optional and indicates its owning entity via the `entity` field. An entity with a body must be a root. Setting a body on a child, or attaching a child to an entity with a body, is `BS_ERR_STATE`. A child of a body follows the parent's physics update (pose write-back) for drawing, shadows, and raycast.
- Addition reuses the lowest inactive slot; if none exists it increases `entity_count`.
- Deletion marks the slot inactive and deactivates the corresponding body. Immediate children are reparented to the deleted node's parent. Other entities' indices are unchanged.
- After structural changes (add, remove, load, import) the host re-reads scene info. A deleted entity is deselected.
- Traversal order is always ascending index. This determines physics pair-generation order, frame-packet instance order, and scene-save parent-reference order.

## 6. C ABI Specification

### 6.1 Calling Convention

- Export names start with `bs_`.
- Scalars are passed as `u32`, `i32`, `f32` directly.
- `World` is passed as a pointer. In the generated header it is `bloodstone_World *` or `const bloodstone_World *`.
- A mutable slice `mut [T]` is passed as "pointer and element count". An immutable slice `[T]` likewise.
- An empty slice can be represented by length 0 and any non-null pointer. Do not pass a null pointer.
- All pointers passed in a single call must point to mutually non-overlapping memory regions. Generated code traps on overlap for combinations that include write arguments. The host allocates `World`, frame buffer, scene buffer, input buffer, and scratch as separate regions.
- On wasm, existing `ArrayBuffer` views become invalid when memory grows. The JS host creates views from the latest `memory.buffer` immediately before each call.
- Native hosts call `blood_thread_enter()` at start and `blood_thread_leave()` at exit. If a trap occurs inside Blood, read `blood_last_trap_code()` and `blood_last_trap_msg()` and treat it as an error.
- The wasm host catches `WebAssembly.RuntimeError` and displays the error in the UI.

### 6.2 Error Codes

| Name | Value | Meaning |
| --- | --- | --- |
| `BS_OK` | 0 | Success. |
| `BS_ERR_FORMAT` | -1 | Malformed JSON, GLB, or number. |
| `BS_ERR_VERSION` | -2 | Unsupported version. |
| `BS_ERR_CAPACITY` | -3 | Fixed-capacity overflow. |
| `BS_ERR_RANGE` | -4 | Index out of range, non-finite value, name too long. |
| `BS_ERR_BUFFER_TOO_SMALL` | -5 | Output buffer too small. |
| `BS_ERR_UNSUPPORTED` | -6 | Unsupported feature (extension, primitive kind, etc.). |
| `BS_ERR_STATE` | -7 | Operation not allowed in the current state. |

Functions that return an index return a non-negative index on success and a negative code on failure. Functions that return a count return non-negative on success and a negative code on failure.

### 6.3 String and Slice Conventions

- Strings are UTF-8 byte sequences, not NUL-terminated. Length is passed as a separate argument.
- Names stored in the engine are at most `MAX_NAME_BYTES`. Longer input is `BS_ERR_RANGE`.
- Names loaded from glTF or scenes that are too long are truncated to 64 bytes or less at a UTF-8 character boundary.
- Structured slices containing numbers are all fixed-count `f32` arrays. Integer values are kept within the range exactly representable as `f32` (below 16777216).
- A NaN floating-point input is `BS_ERR_RANGE`. Infinity or out-of-range values are clamped to the specified range.

### 6.4 Export List

The following shows Blood-side signatures. In JS each slice argument expands into two arguments, "pointer, length".

#### 6.4.1 Lifecycle and Info

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_abi_version() -> u32` | 8 | ABI version. |
| `bs_abi_info(mut out: [f32]) -> i32` | 0 | Writes ABI info (tables below). Len-tolerant: out length ≥ 32 writes the first 32 words; ≥ 64 also writes the extended block (words 32–63). Below 32 is `BS_ERR_BUFFER_TOO_SMALL`. Old 32-word callers keep working. |
| `bs_world_size() -> u32` | byte count | Size of `World`. |
| `bs_world_init(mut w: World) -> i32` | 0 | Zeroes all regions, sets a default camera (one orbit camera), default ambient light, default simulation values, viewport 800×600, and revision numbers 0. The scene is empty. |
| `bs_scene_clear(mut w: World) -> i32` | 0 | Empties scene contents, resets the camera pool to one default orbit camera, default ambient light, default simulation values (time 0, paused, gravity (0,-9.81,0), time scale 1, restitution scale 1), and display mode 0. `mesh_revision` and `material_revision` also increase. |
| `bs_scene_default(mut w: World) -> i32` | 0 | Empties, then places default materials (`default`, `grid`), a plane mesh, one floor (static plane body), and one directional light. Starts paused with no auto-orbit. |
| `bs_demo_build(mut w: World) -> i32` | 0 | Builds the showcase. Matches the contents of chapter 7. Starts running (not paused). |
| `bs_scene_revision(w: World) -> u32` | revision | Number that increases on scene structure / hierarchy / layer / visibility / shadow flag / light / camera / material assignment / mesh changes. Used for host scene-info sync and shadow-cache invalidation. |
| `bs_mesh_revision(w: World) -> u32` | revision | Number that increases on mesh-store changes (add, clear-all, glTF import). Used for host GPU mesh sync. |
| `bs_material_revision(w: World) -> u32` | revision | Number that increases on material-data changes (add, set, import, entity assignment, scene clear). Included in the shadow-cache key. |
| `bs_set_viewport(mut w: World, width: u32, height: u32) -> i32` | 0 | Sets the viewport (default 800×600) used for `bs_pick` ray generation. `width` or `height` of 0 is `BS_ERR_RANGE`. |
| `bs_world_state(w: World, mut out: [f32]) -> i32` | 0 | Writes 40 words of state. out length below 40 is `BS_ERR_BUFFER_TOO_SMALL`. |

The first 32 words of `bs_abi_info`:

| Word | Content | Word | Content |
| --- | --- | --- | --- |
| 0 | `ABI_VERSION` | 16 | `FRAME_HEADER_WORDS` |
| 1 | `FRAME_VERSION` | 17 | `FRAME_LIGHT_OFFSET` |
| 2 | `SCENE_FORMAT_VERSION` | 18 | `FRAME_LIGHT_WORDS` |
| 3 | `MATERIAL_FORMAT_VERSION` | 19 | `FRAME_MAX_LIGHTS` |
| 4 | `MAX_VERTICES` | 20 | `FRAME_MATERIAL_OFFSET` |
| 5 | `MAX_INDICES` | 21 | `FRAME_MATERIAL_WORDS` |
| 6 | `MAX_MESHES` | 22 | `FRAME_MAX_MATERIALS` |
| 7 | `MAX_MATERIALS` | 23 | `FRAME_INSTANCE_OFFSET` |
| 8 | `MAX_ENTITIES` | 24 | `FRAME_INSTANCE_WORDS` |
| 9 | `MAX_BODIES` | 25 | `FRAME_MAX_INSTANCES` |
| 10 | `MAX_LIGHTS` | 26 | `FRAME_SHADOW_OFFSET` |
| 11 | `MAX_NAME_BYTES` | 27 | `FRAME_SHADOW_WORDS` |
| 12 | `MAX_CAMERAS` | 28 | `FRAME_MAX_SHADOWS` |
| 13 | `MAX_SHADOWS` | 29 | `FRAME_SECTION_COUNT` |
| 14 | `MAX_SCENE_BYTES` | 30 | `SHADOW_SIZE` |
| 15 | `FRAME_MAX_WORDS` | 31 | `MAX_TEXTURES` |

The extended block (words 32–63, written only when out length ≥ 64). Hosts read caps/offsets from here instead of hardcoding them:

| Word | Content | Word | Content |
| --- | --- | --- | --- |
| 32 | `MAX_INSTANCERS` | 48 | `MAX_PARTICLES` |
| 33 | `MAX_BATCH_INSTANCES` | 49 | `MAX_RTS` |
| 34 | `FRAME_BATCH_OFFSET` | 50 | `FRAME_RT_OFFSET` |
| 35 | `FRAME_BATCH_WORDS` | 51 | `FRAME_RT_WORDS` |
| 36 | `FRAME_BATCH_MATRIX_OFFSET` | 52 | `MAX_POST_STEPS` |
| 37 | `MAX_LOD_SETS` | 53 | `FRAME_POST_OFFSET` |
| 38 | `LOD_LEVELS` | 54 | `FRAME_POST_WORDS` |
| 39 | `MAX_SPRITES` | 55 | `FRAME_CAMTARGET_OFFSET` |
| 40 | `FRAME_SPRITE_OFFSET` | 56 | `FRAME_PROBE_OFFSET` |
| 41 | `FRAME_SPRITE_WORDS` | 57 | `FRAME_PROBE_WORDS` |
| 42 | `MAX_POINTS` | 58 | `MAX_CLIPS` |
| 43 | `FRAME_POINT_OFFSET` | 59 | `MAX_KEYS` |
| 44 | `FRAME_POINT_WORDS` | 60 | `MAX_PLAYERS` |
| 45 | `MAX_LINE_VERTS` | 61 | `MAX_SKINS` |
| 46 | `FRAME_LINE_OFFSET` | 62 | `MAX_JOINTS` |
| 47 | `FRAME_LINE_WORDS` | 63 | `MAX_MORPH_TARGETS` |

Output of `bs_world_state`:

| Word | Content |
| --- | --- |
| 0 | paused (0/1) |
| 1 | time_scale |
| 2 | restitution_scale |
| 3..5 | gravity x, y, z |
| 6 | time |
| 7 | pulse_enabled (0/1) |
| 8 | view_mode (0-3) |
| 9 | accumulator |
| 10 | camera_auto (0/1) |
| 11 | scene_revision |
| 12 | entity_count |
| 13 | active_entity_count |
| 14 | body_count |
| 15 | active_body_count |
| 16..39 | Reserved. 0 |

#### 6.4.2 Simulation Control

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_physics_step(mut w: World, dt: f32) -> i32` | substeps executed | Advances per the procedure in 9.1. Returns 0 while paused. NaN `dt` is `BS_ERR_RANGE`. |
| `bs_physics_step_once(mut w: World) -> i32` | 1 | Executes one fixed step even while paused. Time scale is not applied. |
| `bs_physics_reset(mut w: World) -> i32` | 0 | Returns all bodies to initial pose and velocity, zeroes accumulated time and time, and restores the pulse light to base intensity. Pause state is unchanged. |
| `bs_set_paused(mut w: World, paused: u32) -> i32` | 0 | Sets pause (non-zero becomes 1). |
| `bs_set_gravity(mut w: World, x: f32, y: f32, z: f32) -> i32` | 0 | Sets gravity. Each component clamped to [-100, 100]. Wakes sleeping dynamic bodies. |
| `bs_set_restitution_scale(mut w: World, scale: f32) -> i32` | 0 | Clamps restitution scale to [0, 2]. |
| `bs_set_time_scale(mut w: World, scale: f32) -> i32` | 0 | Clamps time scale to [0, 2]. |
| `bs_set_pulse(mut w: World, enabled: u32) -> i32` | 0 | Enables/disables the pulse light. On disable, restores the target light's intensity to base. When enabled, recomputes from the current-time formula at the next substep. |
| `bs_set_view_mode(mut w: World, mode: u32) -> i32` | 0 | 0 lighting, 1 albedo, 2 normal, 3 shadow factor. Out of range is `BS_ERR_RANGE`. |
| `bs_view_mode(w: World) -> u32` | 0-3 | Current display mode. |

#### 6.4.3 Camera and Selection

Cameras are managed in a pool of slots `0..MAX_CAMERAS-1`. Kinds are 0 orbit, 1 perspective, 2 orthographic. There is always one active slot; `bs_world_init`, `bs_scene_clear`, `bs_scene_default`, and `bs_demo_build` create an orbit camera in slot 0 and make it active.

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_camera_orbit(mut w: World, dx: f32, dy: f32) -> i32` | 0 | Rotates the active orbit camera. Drag delta (pixels) clamped to [-100000, 100000], `yaw -= dx * 0.005`, `pitch = clamp(pitch - dy * 0.005, -0.10, 1.45)`. NaN is `BS_ERR_RANGE`. |
| `bs_camera_pan(mut w: World, dx: f32, dy: f32) -> i32` | 0 | Moves the target along the camera's right/up. `target += (-right*dx + up*dy) * distance * 0.0015`. `target` clamped to x,z [-15, 15], y [-2, 12]. NaN is `BS_ERR_RANGE`. |
| `bs_camera_zoom(mut w: World, delta: f32) -> i32` | 0 | `delta` is the wheel amount. `distance *= exp(clamp(delta, -500, 500) * 0.0012)` clamped to [3.0, 40.0]. NaN is `BS_ERR_RANGE`. |
| `bs_camera_tick(mut w: World, dt: f32, input_hold: u32) -> i32` | 0 | When auto-orbit is enabled and `input_hold == 0`, `yaw += 0.12 * clamp(dt, -1, 1)`. NaN is `BS_ERR_RANGE`. |
| `bs_camera_reset(mut w: World) -> i32` | 0 | Resets the active camera to defaults. For orbit: target (0, 1.6, 0), yaw 0.65, pitch 0.42, distance 13.5, fov 0.785398, near 0.1, far 120. For perspective/orthographic: fov/near/far/ortho_h reset to fov 0.785398, near 0.1, far 120, ortho_h 16. The auto-orbit flag is preserved. |
| `bs_camera_set_auto(mut w: World, enabled: u32) -> i32` | 0 | Sets auto-orbit on the active orbit camera (non-zero becomes 1). |
| `bs_camera_read(w: World, mut out: [f32]) -> i32` | 0 | Returns the active camera state in 12 words (table below). `out` below 12 words is `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_camera_add(mut w: World, kind: u32, layers: u32) -> i32` | slot number | Adds a camera and returns its slot number. `kind > 2` is `BS_ERR_RANGE`. Uses the lowest unused slot; if none, `BS_ERR_CAPACITY`. `layers` is `& 0xFFFF`, and 0 becomes `LAYER_ALL`. Non-orbit kinds initialize translation/rotation/clip planes from the default orbit viewpoint; orthographic sets `ortho_h` to 16. The active camera is unchanged. |
| `bs_camera_remove(mut w: World, idx: i32) -> i32` | 0 | Removes a slot. Out of range or unused is `BS_ERR_RANGE`; if only one remains, `BS_ERR_STATE`. If the active camera is removed, the lowest-numbered used slot becomes active. |
| `bs_camera_set_active(mut w: World, idx: i32) -> i32` | 0 | Switches the active slot. Out of range or unused is `BS_ERR_RANGE`. |
| `bs_camera_active(w: World) -> u32` | slot number | The active slot number. |
| `bs_camera_count(w: World) -> u32` | 0-8 | Number of cameras in use. |
| `bs_camera_set_layers(mut w: World, idx: i32, layers: u32) -> i32` | 0 | Sets the layer mask. `layers` is `& 0xFFFF`, and 0 becomes `LAYER_ALL`. Out of range or unused is `BS_ERR_RANGE`. |
| `bs_camera_set_transform(mut w: World, idx: i32, px: f32, py: f32, pz: f32, tx: f32, ty: f32, tz: f32, fov: f32, near: f32, far: f32, ortho_h: f32) -> i32` | 0 | Sets the viewpoint, target, FOV, clip planes, and ortho height of a perspective/orthographic camera. Orbit cameras return `BS_ERR_STATE`. Out of range or unused is `BS_ERR_RANGE`. NaN is `BS_ERR_RANGE`. Requires `near > 0`, `far > near`, `0.01 < fov < 3.14159`, `ortho_h > 0.001`. Position and target are clamped to ±1000000 per component. |
| `bs_camera_set_ortho(mut w: World, idx: i32, height: f32, near: f32, far: f32) -> i32` | 0 | Sets the height and clip planes of an orthographic camera. Non-orthographic returns `BS_ERR_STATE`. Out of range or unused is `BS_ERR_RANGE`. NaN is `BS_ERR_RANGE`. Requires `height > 0.001`, `near > 0`, `far > near`. |
| `bs_camera_info(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | Returns slot `idx` info in 20 words (table below). `out` below 20 words is `BS_ERR_BUFFER_TOO_SMALL`. Out of range or unused is `BS_ERR_RANGE`. |
| `bs_raycast(w: World, ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32, max_dist: f32, mask: u32, max_hits: u32, mut out: [f32]) -> i32` | hit count | Returns intersections of a world-space ray with visible mesh triangles in nearest order (below). |
| `bs_pick(mut w: World, ndc_x: f32, ndc_y: f32) -> i32` | entity number or -1 | Runs `bs_raycast` with the active camera's ray for at most 1 hit and returns the first entity number (below). |

Output of `bs_camera_read`:

| Word | Content |
| --- | --- |
| 0..2 | target x, y, z |
| 3 | yaw |
| 4 | pitch |
| 5 | distance |
| 6 | fovY |
| 7 | near |
| 8 | far |
| 9 | auto (0/1) |
| 10 | kind (0 orbit, 1 perspective, 2 orthographic) |
| 11 | active slot number |

Output of `bs_camera_info`:

| Word | Content |
| --- | --- |
| 0 | kind (0 orbit, 1 perspective, 2 orthographic) |
| 1 | in-use flag (1) |
| 2 | 1 if active, else 0 |
| 3 | layer mask |
| 4..6 | viewpoint (orbit computed from target/angles/distance) |
| 7..9 | target |
| 10 | fovY |
| 11 | near |
| 12 | far |
| 13 | ortho height `ortho_h` |
| 14..16 | forward vector (unit; (0, 0, -1) when degenerate) |
| 17 | auto-orbit flag (0/1) |
| 18..19 | Reserved. 0 |

Orbit operations (`bs_camera_orbit`, `bs_camera_pan`, `bs_camera_zoom`, `bs_camera_tick`, `bs_camera_set_auto`) return `BS_ERR_STATE` if the active camera is not orbit (kind 0).

Orbit camera constraints: `pitch` in [-0.10, 1.45], `distance` in [3.0, 40.0], `target` x,z in [-15, 15] and y in [-2, 12], `fovY` 0.785398, `near` 0.1, `far` 120.0. The orbit viewpoint is `target + distance * (sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch))`. The orbit forward vector is `normalize(target - eye)`. Perspective/orthographic cameras hold position and target separately via `bs_camera_set_transform`, with forward `normalize(target - position)`.

`bs_raycast` specification:

- NaN input is `BS_ERR_RANGE`. `(dx, dy, dz)` is normalized; if its squared length is below `1e-12`, `BS_ERR_RANGE`.
- If `out` length is below 2 words, `BS_ERR_BUFFER_TOO_SMALL`. Maximum hits is `min(max_hits, out.len()/2, 16)`; 0 becomes 1.
- `mask` is `& 0xFFFF`. 0 becomes `LAYER_ALL`.
- Targets are active, visible entities with a mesh where `(entity_layer & mask) != 0`. Groups are excluded.
- Intersection uses Moller-Trumbore. Triangles are tested in mesh local space; the ray is transformed by the inverse of the entity's local transform (ancestors up to 64 levels). Entities with any scale component whose absolute value is below `1e-9` are skipped. Intersection requires `|det| > 1e-12`, `0 <= u <= 1`, `v >= 0`, `u + v <= 1`, `t > 1e-6`. `t` is world-space distance.
- When `max_dist > 0`, `t > max_dist` is excluded (0 or less is unlimited).
- Results are sorted by ascending `t`, ties by ascending entity number. `out[2i]` holds the entity number, `out[2i+1]` holds `t`.

`bs_pick` specification:

- NaN `ndc_x`, `ndc_y` is `BS_ERR_RANGE`. Values are clamped to [-1000, 1000].
- The ray is built from the active camera and the viewport set by `bs_set_viewport` (default 800×600). Aspect ratio is `width / height`.
  - Orbit/perspective: origin is the viewpoint, direction is `normalize(forward + right * ndc_x * aspect * tan(fov/2) + up * ndc_y * tan(fov/2))`.
  - Orthographic: origin is `eye + right * ndc_x * half_w + up * ndc_y * half_h`, direction is `forward`. `half_h = ortho_h * 0.5`, `half_w = half_h * aspect`.
- The raycast uses `max_dist = 0`, `mask = active camera's layer mask`, `max_hits = 1`.
- Returns the entity number on a hit, else -1. It never returns an error other than for NaN.

#### 6.4.4 Mesh

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_mesh_add_primitive(mut w: World, kind: u32, p0: f32, p1: f32, name: [u8]) -> i32` | mesh number | Generates and adds a primitive. kind: 0 plane, 1 box, 2 sphere, 3 torus. Empty name uses the default. |
| `bs_mesh_count(w: World) -> u32` | count | Number of meshes. |
| `bs_mesh_info(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 8 words: vertex count, index count, bounds min xyz, bounds max xyz. out length below 8 is an error. |
| `bs_mesh_read(w: World, idx: i32, mut vout: [u8], mut iout: [u32]) -> i32` | 0 | Copies vertices as 32 bytes × vertex count and indices as 4 bytes × index count. Insufficient buffer is `BS_ERR_BUFFER_TOO_SMALL`. |

Primitive shapes (see chapter 8):

| kind | Shape | Parameters | Vertices | Indices | Default name |
| --- | --- | --- | --- | --- | --- |
| 0 | 1×1 plane. XZ plane, y=0, normal +Y. | none | 4 | 6 | `plane` |
| 1 | 1×1×1 box. Centered at origin. 4 vertices per face. | none | 24 | 36 | `box` |
| 2 | Sphere of radius 0.5. 32 longitude divisions, 20 latitude divisions. | none | 693 | 3840 | `sphere` |
| 3 | Torus. On the XZ plane, center radius `p0`, tube radius `p1`. | `p0` default 0.5, `p1` default 0.15. Both positive, `p1 < p0 * 0.9` | 1029 (48×21 + seam) | 5760 | `torus` |

When `p0` or `p1` is 0 or less, the default is used.

#### 6.4.5 Material

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_material_count(w: World) -> u32` | count | Number of materials. |
| `bs_material_add(mut w: World, spec: [f32], name: [u8]) -> i32` | number | Adds with a 32–64-word spec. Words 32..63 (physical) are optional; omitted words take defaults. Below 32 words is `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_material_set(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | Replaces parameters. Name is preserved. |
| `bs_material_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | Writes the 64-word spec. Below 64 words is `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_material_name(w: World, idx: i32, mut out: [u8]) -> i32` | byte count | Writes the name. Insufficient out length is an error. |
| `bs_material_find(w: World, name: [u8]) -> i32` | number or -1 | First material whose name matches. |
| `bs_material_import(mut w: World, json: [u8]) -> i32` | number | Imports a `.bmat`. Updates if the name exists, else adds. |
| `bs_material_export(w: World, idx: i32, mut out: [u8]) -> i32` | byte count | Writes `.bmat` JSON. Insufficient buffer is `BS_ERR_BUFFER_TOO_SMALL`. |

The 64 words of the material spec (v4):

| Word | Content |
| --- | --- |
| 0 | kind: 0 PBR, 1 grid, 2 plasma, 3 Basic (unlit) |
| 1..4 | base_color r, g, b, a (linear) |
| 5 | metallic |
| 6 | roughness |
| 7..9 | emissive r, g, b (linear) |
| 10 | emissiveStrength |
| 11..14 | params[0..3] |
| 15 | flags (table below) |
| 16..20 | map texture ids: albedo, metalRough, normal, occlusion, emissive (0 = none) |
| 21 | alphaCutoff |
| 22 | normalScale |
| 23 | occlusionStrength |
| 24..27 | uvTransform: offset u, v / scale u, v |
| 28..31 | UV rotation matrix R00, R01, R10, R11 (identity 1,0,0,1 by default; M8) |
| 32 | clearcoat [0,1] (M10a; extra GGX lobe) |
| 33 | clearcoatRoughness [0,1] (M10a) |
| 34 | sheen [0,1] (M10a; Charlie/Neubert lobe) |
| 35 | sheenRoughness [0,1] (M10a) |
| 36..38 | sheenColor r, g, b (M10a) |
| 39 | iridescence [0,1] (M10a; thin-film interference) |
| 40 | iridescenceIOR [1,2.5] (M10a; default 1.0 after clamp) |
| 41..42 | iridescenceThickness min/max [0,2000] (M10a; max used as film thickness) |
| 43 | anisotropy [0,1] (M10a; anisotropic GGX) |
| 44 | anisotropyRotation [-2π,2π] (M10a) |
| 45 | ior [1,2.5] (M10a; dielectric F0 = ((ior-1)/(ior+1))²·specularIntensity; default 1.5) |
| 46 | specularIntensity [0,1] (M10a; default 1.0) |
| 47..49 | specularColor r, g, b (M10a; tints dielectric F0; default 1,1,1) |
| 50 | dispersion [0,1] (reserved; M10b) |
| 51 | transmission [0,1] (reserved; M10b) |
| 52 | thickness [0,64] (reserved; M10b) |
| 53 | attenuationDistance [0,1000] (reserved; M10b) |
| 54..56 | attenuationColor r, g, b (reserved; M10b) |
| 57..63 | reserved (0) |

Flag bits:

| Bit | Value | Meaning |
| --- | --- | --- |
| 0 | 1 | ALPHA_MASK (alpha test) |
| 1 | 2 | ALPHA_BLEND (alpha blend) |
| 2 | 4 | CULL_BACK (back-face culling; default 0 = double-sided) |
| 3 | 8 | VERTEX_COLORS (multiply vertex color) |
| 4 | 16 | MAP_ALBEDO |
| 5 | 32 | MAP_METAL_ROUGH |
| 6 | 64 | MAP_NORMAL |
| 7 | 128 | MAP_OCCLUSION |
| 8 | 256 | MAP_EMISSIVE |
| 9 | 512 | UNLIT (auto-set for kind 3) |

Normalization: metallic and roughness clamped to [0,1], base_color to [0,1], emissive to [0,8], emissiveStrength to [0,32], params to [-64,64], alphaCutoff and occlusionStrength to [0,1], normalScale to [-16,16], uvTransform to [-1024,1024]. kind outside 0-3 is `BS_ERR_RANGE`. Map id outside 0-63 is `BS_ERR_RANGE`. If MASK and BLEND are both set, MASK wins (the BLEND bit is cleared). A spec containing NaN is `BS_ERR_RANGE`. Physical words (32..63) are clamped per the table above; when a spec shorter than 64 words is supplied, omitted physical words take defaults (ior 1.5, specularIntensity 1.0, specularColor 1,1,1, iridescenceIOR clamped to 1.0, all others 0). Words marked reserved are stored and round-tripped but not yet shaded (M10a implements clearcoat + ior/specularIntensity + specularColor + sheen + anisotropy + iridescence; dispersion/transmission land in M10b).

#### 6.4.6 Entity

Functions taking `idx` return `BS_ERR_RANGE` if outside the slots, and `BS_ERR_STATE` if within slots but inactive. However `bs_entity_read` writes all-zero words and returns 0 for an inactive in-range slot.

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_entity_count(w: World) -> u32` | slot count | `entity_count` (including unused slots). |
| `bs_entity_add(mut w: World, mesh: i32, material: i32) -> i32` | entity number | Adds a draw node to the lowest inactive slot (or the end if none). Out-of-range `mesh`/`material` is `BS_ERR_RANGE`; no free slot is `BS_ERR_CAPACITY`. Initial values: origin, identity pose, scale 1, visible 1, shadow 1, name `Entity N` (N = slot number + 1), parent -1, layer `LAYER_DEFAULT`, no body. |
| `bs_entity_add_group(mut w: World) -> i32` | entity number | Adds a Group without mesh or material under the same rules. Shadow is 0, name `Group N`. |
| `bs_entity_set_parent(mut w: World, idx: i32, parent: i32) -> i32` | 0 | Sets the parent. `parent < -1` and out-of-range/inactive parents are `BS_ERR_RANGE`. Self, cycle, chain of 65+ levels, or a child with an active body is `BS_ERR_STATE`. `-1` returns to root. |
| `bs_entity_parent(w: World, idx: i32) -> i32` | parent number or -1 | Returns the parent. |
| `bs_entity_set_layer(mut w: World, idx: i32, layer: u32) -> i32` | 0 | Sets the layer mask. `layer & 0xFFFF`. |
| `bs_entity_layer(w: World, idx: i32) -> i32` | layer mask | Returns the layer. |
| `bs_entity_world_matrix(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | Returns the world matrix in 16 words (column-major). `out` below 16 words is `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_entity_remove(mut w: World, idx: i32) -> i32` | 0 | Invalidates, and invalidates the corresponding body. Immediate children are reparented to the removed node's parent. Other indices are unchanged. |
| `bs_entity_set_transform(mut w: World, idx: i32, trs: [f32]) -> i32` | 0 | 10 words: position xyz, quaternion xyzw, scale xyz. NaN is `BS_ERR_RANGE`. Position clamped to ±1000000, scale to ±10000. Quaternion normalized (identity if zero). If a body exists, updates current and initial pose, zeroes velocity, and wakes it. |
| `bs_entity_set_mesh(mut w: World, idx: i32, mesh: i32) -> i32` | 0 | Replaces the mesh. Out of range is `BS_ERR_RANGE`. Setting a mesh on a Group makes it a draw node. Body shape is unchanged. |
| `bs_entity_set_material(mut w: World, idx: i32, material: i32) -> i32` | 0 | Replaces the material. Out of range is `BS_ERR_RANGE`. Increases `scene_revision` and `material_revision`. |
| `bs_entity_set_flags(mut w: World, idx: i32, visible: u32, cast_shadow: u32) -> i32` | 0 | Sets visibility and shadow casting (non-zero becomes 1). |
| `bs_entity_set_name(mut w: World, idx: i32, name: [u8]) -> i32` | 0 | Sets the name. Beyond `MAX_NAME_BYTES` (64 bytes) is `BS_ERR_RANGE`. Increases `scene_revision`. |
| `bs_entity_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | Writes 40 words of info. `out` below 40 words is `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_entity_name(w: World, idx: i32, mut out: [u8]) -> i32` | byte count | Writes the name. `out` shorter than the name is `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_entity_set_body(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | Sets or replaces a body (below). |
| `bs_entity_clear_body(mut w: World, idx: i32) -> i32` | 0 | Invalidates the body. Returns 0 even without a body. |

The 40 words of `bs_entity_read`:

| Word | Content |
| --- | --- |
| 0 | active (0/1) |
| 1 | mesh number |
| 2 | material number |
| 3 | visible (0/1) |
| 4 | cast_shadow (0/1) |
| 5 | has_body (0/1) |
| 6 | body_kind (0 static, 1 dynamic, 2 kinematic) |
| 7 | shape (0 sphere, 1 box, 2 plane) |
| 8..10 | position xyz (local) |
| 11..14 | rotation xyzw (local) |
| 15..17 | scale xyz (local) |
| 18 | radius (for sphere; else 0) |
| 19..21 | half_extents xyz (for box; else 0) |
| 22 | mass |
| 23 | restitution |
| 24 | friction |
| 25 | linear_damping |
| 26 | angular_damping |
| 27..29 | angular_velocity xyz (current) |
| 30..32 | linear_velocity xyz (current) |
| 33 | has_mesh (0/1; Group is 0) |
| 34 | parent (-1 is root) |
| 35 | layer (layer mask) |
| 36..39 | Reserved. 0 |

The 16 words of the body spec:

| Word | Content |
| --- | --- |
| 0 | kind: 0 static, 1 dynamic, 2 kinematic |
| 1 | shape: 0 sphere, 1 box, 2 plane |
| 2 | radius (sphere; greater than 0) |
| 3..5 | half_extents xyz (box; each greater than 0) |
| 6 | mass (greater than 0 for dynamic; ignored for static/kinematic) |
| 7 | restitution [0,1] |
| 8 | friction [0,2] |
| 9 | linear_damping [0,10] |
| 10 | angular_damping [0,10] |
| 11..13 | angular_velocity xyz (rad/s; kinematic keeps a persistent axis velocity, dynamic is initial angular velocity) |
| 14..15 | Reserved (0) |

- The plane shape is a half-space passing through the entity position with normal equal to the local +Y transformed by rotation; the collision region is the outside of `dot(n, p - position) >= 0`.
- A body cannot be set on an entity with a parent (`BS_ERR_STATE`). Also, a child cannot be attached to an entity with an active body (`bs_entity_set_parent` returns `BS_ERR_STATE`). Children of a body-bearing entity are drawn as roots and follow when the parent moves under physics.
- A body's initial pose is the entity pose at the time `bs_entity_set_body` is called. `bs_physics_reset` returns to this pose.
- Calling `bs_entity_set_body` when a body already exists replaces it with the new spec and sets the initial pose to the current transform. The body slot reuses the lowest inactive one, or appends if none (beyond `MAX_BODIES` is `BS_ERR_CAPACITY`).
- `bs_entity_set_transform` updates both current and initial pose. Static/kinematic body poses are reflected immediately.
- `bs_entity_set_parent`, `bs_entity_set_layer`, `bs_entity_set_transform`, `bs_entity_set_flags`, `bs_entity_set_mesh`, `bs_entity_set_body`, `bs_entity_clear_body`, `bs_entity_add`, `bs_entity_add_group`, and `bs_entity_remove` increase `scene_revision` on success.

#### 6.4.7 Light

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_light_count(w: World) -> u32` | slot count | `light_count` (including removed unused slots). |
| `bs_light_add(mut w: World, spec: [f32]) -> i32` | number | Validates the spec, adds, and returns the slot number. Reuses the lowest inactive slot, or appends if none. Per-kind limit overflow or `MAX_LIGHTS` overflow is `BS_ERR_CAPACITY`. |
| `bs_light_set(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | Replaces a slot. The kind can change (the slot itself is excluded from the limit count). Out of range is `BS_ERR_RANGE`, inactive is `BS_ERR_STATE`. If the target is a pulse point light and the new kind is not point, the pulse is cleared. |
| `bs_light_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | Writes the normalized 24 words (table below). `out` below 24 words is `BS_ERR_BUFFER_TOO_SMALL`. Out of range is `BS_ERR_RANGE`, inactive is `BS_ERR_STATE`. |
| `bs_light_remove(mut w: World, idx: i32) -> i32` | 0 | Invalidates without compacting indices. Out of range is `BS_ERR_RANGE`, inactive is `BS_ERR_STATE`. If the target is a pulse point light, the pulse is cleared. |
| `bs_set_pulse_light(mut w: World, light: i32, base_intensity: f32, depth: f32, speed: f32) -> i32` | 0 | Sets the pulse target point light. `light` of -1 means no pulse. NaN is `BS_ERR_RANGE`. Out of range, inactive, or non-point is `BS_ERR_RANGE`. `base_intensity` clamped to [0, 1000], `depth` to [0, 1], `speed` to [0, 100]. |

Light spec (16 words or more, read up to 24; below 16 is `BS_ERR_BUFFER_TOO_SMALL`, NaN is `BS_ERR_RANGE`):

| Word | Content |
| --- | --- |
| 0 | kind: 0 directional, 1 point, 2 spot, 3 hemisphere. Else `BS_ERR_RANGE`. |
| 1..3 | Directional: direction toward the light (clamped to ±1000 and normalized; (0, 1, 0) if zero). Point/spot: position xyz (clamped to ±1000). Hemisphere: ignored. |
| 4..6 | color r, g, b (clamped to [0, 64]). Hemisphere is sky color. |
| 7 | intensity (clamped to [0, 1000]) |
| 8 | range (point/spot: must be greater than 0, else `BS_ERR_RANGE`; clamped to [0.001, 1000]; ignored for directional/hemisphere) |
| 9 | casts_shadow (non-zero becomes 1; valid only for directional and spot) |
| 10 | layer (if greater than 0, integerize and `& 0xFFFF`, result 0 becomes `LAYER_ALL`; if 0 or less, `LAYER_ALL`) |
| 11..13 | Spot: illumination direction (normalized; (0, -1, 0) if zero). Hemisphere: ground color r, g, b (clamped to [0, 64]). Directional/point: ignored. |
| 14 | Spot: inner cosine (clamped to at least `outer`, max 1) |
| 15 | Spot: outer cosine (clamped to [0.001, 1]) |
| 16..23 | Reserved (0; read but ignored) |

The 24 words of `bs_light_read`:

| Word | Content |
| --- | --- |
| 0 | kind (0-3) |
| 1..3 | Directional: unit direction toward the light. Point/spot: position. Hemisphere: 0. |
| 4..6 | color (hemisphere is sky color) |
| 7 | intensity |
| 8 | range (point/spot; else 0) |
| 9 | casts_shadow (0/1) |
| 10 | layer |
| 11..13 | Spot: illumination direction. Hemisphere: ground color. Else 0. |
| 14 | innerCos (spot; else 0) |
| 15 | outerCos (spot; else 0) |
| 16..23 | Reserved. 0 |

Per-kind limits are directional 4, point 8, spot 8, hemisphere 2 (up to 22 total, 32 slots). Output to the frame packet is limited to lights whose layer mask AND the camera's layer mask is non-zero (6.5.2). Directional, point, and spot can cast shadows, up to `MAX_SHADOWS` (4) in emission order. Pulse applies only to point lights; `pulse_apply` computes intensity from `time`.

#### 6.4.8 Scene I/O and glTF

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_scene_save(mut w: World, mut out: [u8]) -> i32` | byte count | Writes `.bscene` JSON (format version 8). Insufficient `out` is `BS_ERR_BUFFER_TOO_SMALL`; beyond `MAX_SCENE_BYTES` is `BS_ERR_CAPACITY`. |
| `bs_scene_load(mut w: World, bytes: [u8]) -> i32` | active entity count | Replaces after validation. Preserves the original scene on failure. Accepts format versions 1-10. |
| `bs_scene_max_bytes() -> u32` | 8388608 | Maximum save-buffer bytes. The load-input limit is the same (overflow is `BS_ERR_CAPACITY`). |
| `bs_gltf_import(mut w: World, bytes: [u8]) -> i32` | added entity count | Imports a GLB (images are not decoded). Preserves the original scene on failure. |
| `bs_gltf_image_info(w: World, bytes: [u8], idx: u32, mut out: [f32]) -> i32` | 0 | 4 words: image count, encoded byte count of idx, mime (0 PNG / 1 JPEG), srgb (0/1). |
| `bs_gltf_image_read(w: World, bytes: [u8], idx: u32, mut out: [u8]) -> i32` | 0 | Writes the encoded image bytes of idx. |
| `bs_gltf_import_tex(mut w: World, bytes: [u8], tex_ids: [u32]) -> i32` | added entity count | Imports a GLB assigning a registered texture id per image. |
| `bs_scene_spawn_primitive(mut w: World, kind: u32, material: i32) -> i32` | entity number | Finds or creates a primitive mesh and adds an entity. Position is the camera target (plane at y=0). |
| `bs_scene_generate_material_name(mut w: World, base: [u8], mut out: [u8]) -> i32` | byte count | Returns `base`, `base 2`, `base 3` ... that does not collide with existing names. |

`bs_scene_load` runs in two passes. Pass 1 fully validates syntax, version, capacity, references, base64 lengths, duplicate keys, and camera/light kind limits; pass 2 sets `World` to the same state as `bs_scene_clear` and then writes. If pass 1 fails, `World` is untouched. Syntax/duplicate-key/base64 errors are `BS_ERR_FORMAT`; references to nonexistent meshes/materials/lights, out-of-range camera/parent numbers, and `layer < 0` are `BS_ERR_RANGE`; a format version outside 1-6 is `BS_ERR_VERSION`; capacity overflow is `BS_ERR_CAPACITY`; a body on an entity with a parent is `BS_ERR_STATE`.

On success `bs_scene_load` initializes `World` with the same contents as `bs_scene_clear` before loading (camera pool, ambient light, simulation settings, pause, and display mode return to defaults). If `cameras` is absent or empty, one orbit camera is created with defaults. Each camera is added via `bs_camera_add`, and the last camera with `active: true` becomes active. With no `active` specified, the first becomes active. A legacy `camera` object is applied as the active camera's orbit parameters (target, yaw, pitch, distance, fovY, near, far, auto).

`bs_gltf_import` first scans all top-level keys to record each section's position and count, then parses in dependency order buffers → bufferViews → accessors → meshes → nodes → scenes (13.3.1). The node hierarchy is preserved as entity parent-child (13.3). On failure it rolls back the additions and preserves the original scene.

#### 6.4.9 Frame Generation

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_frame_max_words() -> u32` | 409600 | Maximum frame-packet words (`f32` units, `FRAME_MAX_WORDS`). |
| `bs_build_frame(w: World, width: u32, height: u32, clip_zero_to_one: u32, mut out: [f32]) -> i32` | words written | Writes the packet of 6.5. `width` or `height` of 0 is `BS_ERR_RANGE`. `out` below 409600 words is `BS_ERR_BUFFER_TOO_SMALL`. `clip_zero_to_one` is 0 for WebGL2 and 1 for Metal and OpenGL 3.3 hosts. The return value is `17280 + 32 * instance_count`. |

#### 6.4.10 Texture

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_texture_revision(w: World) -> u32` | revision | Increases on texture register/upload/remove. Used for host GPU sync and the shadow-cache key. |
| `bs_texture_count(w: World) -> u32` | count | Number of used slots. |
| `bs_texture_create(mut w: World, width: u32, height: u32, srgb: u32) -> i32` | id | Allocates all mip levels in a free slot (1-63). Insufficient capacity is `BS_ERR_CAPACITY`; invalid dimensions are `BS_ERR_RANGE`. |
| `bs_texture_upload(mut w: World, idx: i32, level: u32, pixels: [u8]) -> i32` | 0 | Writing level 0 regenerates all mips. level > 0 writes only that level. |
| `bs_texture_remove(mut w: World, idx: i32) -> i32` | 0 | Frees the slot. |
| `bs_texture_info(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 8 words: used, width, height, mips, srgb, arena offset, base bytes, total bytes. |
| `bs_texture_read(w: World, idx: i32, level: u32, mut out: [u8]) -> i32` | 0 | Writes the RGBA8 of the specified mip. |

- Mips are generated deterministically by the engine (box filter; sRGB maps are averaged in linear and converted back to sRGB). The host does not generate mips on the GPU; it uploads all levels.
- sRGB maps (albedo / emissive) are uploaded as `SRGB8_ALPHA8` on the GPU (`RGBA8Unorm_sRGB` on Metal); data maps (metalRough / normal / occlusion) and the environment cube / BRDF LUT are uploaded as linear `RGBA8`.

#### 6.4.11 Environment, Fog, BRDF

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_env_revision(w: World) -> u32` | revision | Increases on environment-cube / active / background / fog changes. |
| `bs_env_set_cube(mut w: World, slot: u32, faces: [u8], srgb: u32) -> i32` | 0 | Sets 6 faces (+X,-X,+Y,-Y,+Z,-Z order, each 64×64 RGBA8) and generates prefiltered mips 1..6. |
| `bs_env_set_equirect(mut w: World, slot: u32, width: u32, height: u32, pixels: [u8], srgb: u32) -> i32` | 0 | Converts an equirectangular image to 6 cube faces and sets it. |
| `bs_env_clear(mut w: World, slot: u32) -> i32` | 0 | Frees the slot. Deactivates if active. |
| `bs_env_set_active(mut w: World, idx: i32) -> i32` | 0 | -1 (none) to 1. Only used slots can be specified. |
| `bs_env_set_background(mut w: World, mode: u32, r: f32, g: f32, b: f32) -> i32` | 0 | 0 procedural sky, 1 solid (linear), 2 environment cube. |
| `bs_env_info(w: World, slot: u32, mut out: [f32]) -> i32` | 0 | 8 words: used, size, levels, active, bg_mode, bg r, g, b. |
| `bs_env_read(w: World, slot: u32, face: u32, level: u32, mut out: [u8]) -> i32` | 0 | Writes the RGBA8 (linear) of the specified face/mip. |
| `bs_brdf_lut(mut w: World, mut out: [u8]) -> i32` | 0 | Deterministically generates and writes the 64×64 RGBA8 GGX split-sum LUT (R=scale, G=bias). |
| `bs_fog_set(mut w: World, mode: u32, r: f32, g: f32, b: f32, density: f32, near: f32, far: f32) -> i32` | 0 | 0 none, 1 linear, 2 exp2. Color is linear, density [0,64], near/far [0,100000]. |

#### 6.4.12 Instancer and LOD (M3)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_instancer_add(mut w, mesh, material, capacity) -> i32` | number | Adds an instancer reserving `capacity` entries from the matrix pool. Insufficient pool is `BS_ERR_CAPACITY`. |
| `bs_instancer_remove / set_count / set_matrix / set_material / set_flags` | 0 | Editing. `set_count` is at most capacity. `set_matrix` is 16 words column-major. |
| `bs_instancer_read(w, idx, out[8])` | 0 | used, mesh, material, count, capacity, matrix_off, layer, cast. |
| `bs_instancer_matrix(w, idx, i, out[16])` | 0 | The i-th matrix. |
| `bs_instancer_count / bs_instancer_revision` | number | Count / revision (shadow-cache and GPU-sync key). |
| `bs_cull_set_mode(mut w, mode: u32)` | 0 | CPU frustum culling (ABI 17): 0 = off (default, output unchanged), 1 = deterministic Gribb-Hartmann frustum cull + compaction of batch instances (conservative bounding-sphere test from mesh AABB × matrix). mode > 1 is `BS_ERR_RANGE`. Culling runs engine-side, so all hosts consume the identical compacted frame (structural parity); the extras section marks visible instances. |
| `bs_cull_stats(w, mut out: [f32])` | 0 | 3 words: mode, visible count, culled count from the last `build_frame`. |
| `bs_lod_add() -> i32` | number | Adds a LOD set. |
| `bs_lod_set_level(set, level, mesh, dist)` | 0 | The level's mesh and distance threshold. |
| `bs_lod_read / remove / count` | - | Read / remove / count. |
| `bs_entity_set_lod(ent, set)` / `bs_entity_lod(ent)` | 0 / number | Assigns a LOD set to an entity (-1 clears). |

- `build_frame` selects the LOD mesh by distance from the active camera's eye to the entity position and writes it to instance word 17. Shadows write the top LOD (level 0) mesh to word 20.
- The frame batch descriptor is 5 words (mesh, material, count, matrix_off, cast). Matrices are placed contiguously as 16 words × count in the batch-matrix section. The host issues one draw per instancer (`drawElementsInstanced` / `drawIndexedPrimitives:instanceCount:` / `glDrawElementsInstanced`).

#### 6.4.13 Sprite / Point / Line (M3)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_sprite_add(pos[3], size, rot, color[4], tex) -> i32` | number | Camera-facing billboard. |
| `bs_sprite_set / remove / read / count` | - | Edit / remove / read (10 words) / count. |
| `bs_point_add(pos[3], size, color[4]) -> i32` | number | Size-attenuated point. |
| `bs_point_set / remove / read / count` | - | Edit / remove / read (8 words) / count. |
| `bs_line_set(pos[3n], col[n], n)` | 0 | Replaces line-segment vertices (n even, at most 8192). Color is RGBA8 packed u32. |
| `bs_line_clear / count` | - | Clear / vertex count. |

- Sprites / points / particles are merged into the transparent pass, with no depth write and blending on. Excluded from picking.
- Point and line colors pack RGBA8 into u32 and are carried in the frame as f32 bit-casts. Shaders receive them as uint attributes (`[[flat]]` on Metal) and bit-unpack (avoiding NaN normalization).
- Point size is `size * (height / (2 * tan(fov/2))) / dist` clamped to [1, 64]. GL enables `GL_PROGRAM_POINT_SIZE`.

#### 6.4.14 Particle (M3)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_particle_clear / seed(seed)` | 0 | Clear all / xorshift seed (0 not allowed). |
| `bs_particle_emit(count, pos[3], spread, speed, life, size, color[4]) -> i32` | emitted count | Burst emission. |
| `bs_particle_set_sim(gravity[3], drag)` | 0 | Gravity and drag. |
| `bs_particle_set_emitter(rate, pos, spread, speed, life, size, color, tex)` | 0 | Continuous emitter (rate/second). |
| `bs_particle_read(idx, out[10]) / count` | - | pos3, size, color4, life_frac / alive count. |

- Simulation advances within the fixed steps of `physics_step` / `physics_step_once` (affected by `paused` and `time_scale`). Deterministic xorshift.
- In the frame they are written into the point section after user points (size and alpha attenuated by life fraction). No shadows.

#### 6.4.15 Render Target and Post (M3)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_rendertarget_add(width, height, samples) -> i32` | number | RGBA8 + D24S8. samples is 1/2/4. |
| `bs_rendertarget_add_fmt(width, height, samples, format, depth) -> i32` | number | format 0 RGBA8 / 1 RGBA16F / 2 RGBA32F; depth 0 D24S8 / 1 D32F. samples is 1/2/4. |
| `bs_rendertarget_remove / info / count` | - | Remove / read (8 words: used, width, height, samples, format, depth, 0, 0) / count. |
| `bs_camera_set_target(cam, rt)` / `bs_camera_target(cam)` | 0 / number | Camera→RT binding (-1 for default). |
| `bs_post_clear / add(kind, mode, params[6]) / read / count / revision` | - | Post steps. kind 0 tonemap (mode 0 ACES / 1 Reinhard / 2 Linear / 3 None), 1 bloom, 2 fxaa, 3 vignette. |

- With post disabled the existing direct-draw path is maintained (preserving parity across the 4 display modes). With post enabled the scene is drawn linearly offscreen and composited via full-screen passes (`u_linear_out`).
- Offscreen / parity output uses the same path with MSAA-less RGBA8 + D24S8. MSAA is only on the default Web / Metal path. RT formats RGBA8 / RGBA16F / RGBA32F and depth D24S8 / D32F are supported in the engine / API / `.bscene` (M7). Host-side RT drawing is implemented on all three hosts (M7): when the active camera is bound to an RT, the scene renders into that RT (with its format/depth/samples), MSAA is resolved, and the post chain consumes the RT; without post the RT is presented to the default target (RGBA8 blit, float tone-mapped). The frame RT section words 4/5 carry format/depth and header word 91 is the HDR flag.

#### 6.4.16 Animation Clip and Mixer (M4)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_anim_clip_add(mut w, kind: u32, interp: u32, target: i32, keys: [f32], count: u32) -> i32` | clip number | kind 0 = TRS (pos3 + uniform scale), 1 = morph weights 0..7 (8 weights, ABI 17), 2 = quaternion rotation track, 3 = non-uniform scale (scale3, ABI 17). interp 0 = STEP, 1 = LINEAR, 2 = CUBICSPLINE (Hermite, M8). Key layout: TRS / ROT / scale = (time, v0..v3) × count, 5 words/key (CUBIC 13 words/key = time, in0..3, val0..3, out0..3); morph = (time, v0..v7) × count, 9 words/key (CUBIC 25 words/key = time, in0..7, val0..7, out0..7). NaN / non-ascending is `BS_ERR_RANGE`; capacity overflow is `BS_ERR_CAPACITY`. |
| `bs_anim_clip_remove / info / keys / count` | — | Removal also stops referencing players. info is 6 words (used, kind, interp, target, key_count, key_off). |
| `bs_anim_play(mut w, clip: i32, loop_on: u32) -> i32` | player number | Starts playback. loop_on != 0 loops. |
| `bs_anim_stop / pause / set_time / set_speed / set_loop` | 0 | Mixer operations. set_time is 0 or greater. |
| `bs_anim_crossfade(mut w, player: i32, clip_b: i32, weight: f32) -> i32` | 0 | Weighted blend of two clips (weight clamped to 0..1). |
| `bs_anim_clip_set_additive(mut w, clip: i32, flag: u32) -> i32` | 0 | Marks the clip as additive (ABI 17). When crossfade's clip_b is additive, its delta from the t=0 reference sample is weighted onto the main clip; rotation tracks apply the delta quaternion through slerp. |
| `bs_anim_blend_set(mut w, player: i32, clips: [i32], weights: [f32], n: u32) -> i32` | 0 | N-clip weighted blend stack, max 4 (ABI 17). While n > 0 it replaces the two-clip crossfade path on that player: each clip is sampled at the player time, blended as sum(weight_i * sample_i) / sum(weight_i), and rotation results are normalized. Clips are expected to share the player's main-clip kind. n = 0 restores the legacy crossfade. Invalid player or clip, n > 4, or NaN weight is `BS_ERR_RANGE`; slices shorter than n are `BS_ERR_BUFFER_TOO_SMALL`. |
| `bs_anim_player_info / count` | — | info is 8 words (used, clip, clip_b, weight, time, speed, loop, playing). |
| `bs_anim_update(mut w, dt: f32)` | — | Called by the host each frame. Advances player time and samples into the target's local TRS, non-uniform scale, or morph weights 0..7. Entities with static/dynamic rigid bodies are excluded; kinematic bodies are animation-driven (pose synced to the body, velocity derived from the pose delta for contact response, M8). `build_frame` computes world matrices from the sampled local values. |
| `bs_anim_revision(w) -> u32` | revision | Increases on clip / player / sampling changes. Included in the shadow-cache key. |

#### 6.4.17 Skinning (M4)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_skin_add(mut w, mesh: i32, joint_count: u32) -> i32` | skin number | One skin per mesh. joint_count is 1-64. |
| `bs_skin_set_joint(mut w, skin, j: u32, parent: i32, entity: i32, ibm: [f32]) -> i32` | 0 | parent is the in-skin joint number (-1 = root), entity is the joint's entity, ibm is the 16-word inverse bind matrix (column-major). |
| `bs_skin_info / joint_read / count / remove` | — | joint_read is 18 words (parent, entity, ibm16). |
| `bs_skin_palette(w, skin, mut out: [f32]) -> i32` | 0 | Returns jointWorld × inverseBind as count×16 words. The host uploads it as an RGBA32F texture (4 texels per joint). |
| `bs_mesh_set_skin_attrs(mut w, mesh, joints: [u16], weights: [f32]) -> i32` | 0 | Per vertex joints u16×4 + weights f32×4. Held in a separate pool; the 64B `Vtx` is preserved. |
| `bs_mesh_skin_read / bs_mesh_skin` | — | Attribute read and the mesh's skin number (-1 if none). |
| `bs_skin_revision(w) -> u32` | revision | Increases on skin / joint / attribute changes. |

#### 6.4.18 Morph Target (M4)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_morph_add(mut w, mesh: i32, vcount: u32, deltas: [f32]) -> i32` | target number | deltas is (pos3, normal3) × vcount additive deltas. 8 per mesh, 128 total, pool 65536 vertices. |
| `bs_morph_info / read / count` | — | info is 4 words (used, mesh, vcount, delta_off). |
| `bs_mesh_morph_count / bs_mesh_morph_target` | count / number | The mesh's morph-set reference (instance word 23). |
| `bs_entity_set_morph_weights / bs_entity_morph_weights` | 0 / — | 8 f32 per entity (clamped to 0..1). |
| `bs_morph_revision(w) -> u32` | revision | Increases on morph / weight changes. |

#### 6.4.19 Full glTF 2.0 (M5)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_gltf_import_ext(mut w, bytes: [u8], ext: [u8], ext_offs: [u32], ext_lens: [u32], ext_n: u32, tex_ids: [u32]) -> i32` | added entity count | Accepts both `.glb` and `.gltf` (JSON only). External uri buffers are copied from the host-supplied `ext` table (in buffer index order); `data:` uri buffers are base64-decoded by the engine. Total beyond `MAX_GLTF_DATA_BYTES` is `BS_ERR_CAPACITY`. |
| `bs_texture_set_sampler(mut w, idx, wrap_s, wrap_t, mag, min) -> i32` | 0 | wrap 0=repeat 1=clamp 2=mirror, mag 0=nearest 1=linear, min 0..5 (nearest / linear / nearest_mip_nearest / linear_mip_nearest / nearest_mip_linear / linear_mip_linear). |
| `bs_texture_sampler_info(w, idx, mut out: [f32]) -> i32` | 0 | 4 words (wrap_s, wrap_t, mag, min). |

- Accessors: sparse (indices / values bufferView and componentType), normalized (5120/5121/5122/5123 divided by 127/255/32767/65535), and signed 5120/5122 are supported.
- Samplers: `samplers` magFilter / minFilter / wrapS / wrapT are mapped to the codes above and reflected into the engine at texture creation. The host applies them to GPU sampling state (§11.18).
- `KHR_texture_transform`: offset / scale go to material spec 24..27; rotation is converted to a core-computed 2×2 matrix in spec 28..31 (M8), applied as `uv = R * (uv * scale) + offset` in both GLSL and MSL.
- `KHR_lights_punctual`: directional / point / spot become engine lights (position/direction from the node world matrix; spot cone angle converted to cos; unspecified range is 100).
- `cameras`: perspective / orthographic are added to the camera pool (yfov / znear / zfar / ymag×2). The active camera is unchanged.
- `EXT_meshopt_compression`: a host-side decoder (native/meshopt_decode, vendored meshoptimizer MIT) decodes and passes data to the engine via `bs_gltf_decoded_view`. Web uses dist/meshopt_decode.wasm; native uses linked objects. ATTRIBUTES (none/oct/quaternion/exp) and INDICES are supported. Without a decoder it is `BS_ERR_UNSUPPORTED`.
- glTF `rotation` channel: quaternion tracks are supported (clip kind 2, LINEAR uses slerp).
- `KHR_draco_mesh_compression` imports via the host Draco decoder (M8a): the host decodes the compressed primitive to POSITION/NORMAL/TEXCOORD_0/indices and supplies a decoded buffer view; the engine remaps the primitive accessors onto it. Without a decoder it is `BS_ERR_UNSUPPORTED`. KTX2 / Basis (`KHR_texture_basisu`) imports via the host transcoder to RGBA8 (M8b).

#### 6.4.20 Loader (M5)

| Function | Return | Meaning |
| --- | --- | --- |
| `bs_obj_import(mut w, obj: [u8], mtl: [u8], tex_ids: [u32]) -> i32` | added entity count | v/vt/vn/f (polygons fan-triangulated), split by g/o/usemtl. MTL Kd/Ns/d/map_Kd become materials (map_Kd uses tex_ids in order of appearance). |
| `bs_stl_import(mut w, bytes: [u8]) -> i32` | added entity count | ASCII / binary auto-detected. Uses facet normals. |
| `bs_ply_import(mut w, bytes: [u8]) -> i32` | added entity count | ascii / binary_little_endian / binary_big_endian. Position, normal, color, face lists. |

Parsers live in `engine/loaders.blood` (§17.2.4). Overflow of fixed limits guarding the stack (e.g. OBJ vertex references 8192) is `BS_ERR_CAPACITY`.

### 6.5 Frame Packet

All words are 32-bit `f32`. Integers are stored as exactly representable values. Packet version is 5. Sections are placed at fixed offsets.

| Section | Start word | Words per item | Max items | Content |
| --- | --- | --- | --- | --- |
| Header | 0 | 128 | 1 | 6.5.1 |
| Light | 128 (`FRAME_LIGHT_OFFSET`) | 24 | 32 | 6.5.2 |
| Material | 896 (`FRAME_MATERIAL_OFFSET`) | 64 | 256 | 6.5.3 |
| Instance | 17280 (`FRAME_INSTANCE_OFFSET`) | 32 | 1024 | 6.5.4 |
| Shadow | 50048 (`FRAME_SHADOW_OFFSET`) | 128 | 4 | 6.5.5 |

- Maximum words is `FRAME_MAX_WORDS` = 409600.
- On each write the 128 header words (0..127) are zero-initialized and only the words listed below are written. Words for unused slots within a section are not written.
- The host reads each section using the offset and count from the section table (96..127). A section with count 0 is treated as absent.

#### 6.5.1 Header

| Word | Content |
| --- | --- |
| 0 | packet version (5) |
| 1 | instance_count |
| 2 | light_count (emitted count after filtering by camera layer) |
| 3 | shadow_count (0-2) |
| 4 | width |
| 5 | height |
| 6 | time (shader animation time) |
| 7 | view_mode (0-3) |
| 8..10 | camera_pos xyz (active camera viewpoint) |
| 11..13 | ambient_sky r, g, b |
| 14..16 | ambient_ground r, g, b |
| 17 | ambient_intensity |
| 18..20 | fog_color r, g, b (linear) |
| 21 | fog_density |
| 22 | fog_near |
| 23 | fog_far |
| 24 | Reserved. 0 |
| 25 | bg_mode (0 procedural, 1 solid, 2 environment cube) |
| 26..28 | bg_color r, g, b (linear) |
| 29..31 | Reserved. 0 |
| 32..47 | view_proj (16 words, column-major; active camera view-projection matrix) |
| 48..79 | Reserved. 0 |
| 80 | opaque_count (opaque instance count) |
| 81 | transparent_count (transparent instance count) |
| 82 | shadow_count (mirror) |
| 83 | exposure (1) |
| 84 | env_map: active environment slot + 1 (0 = none) |
| 85 | fog_mode (0-2) |
| 86 | bg_mode (mirror) |
| 87..90 | Core-computed shadow-input hash (FNV-1a, two seeds split into 16-bit halves; camera excluded). Hosts compare these 4 words to decide shadow-cache hits. |
| 91 | HDR flag (1 if any used RT has a float format, else 0) |
| 92 | transmissive_count (instances with material transmission > 0; M10b) |
| 93..95 | Reserved. 0 |
| 96..127 | Section table (16 offset/count pairs; table below) |

Section table:

| Word | Content |
| --- | --- |
| 96 / 97 | Light: offset 128, count light_count |
| 98 / 99 | Material: offset 896, count `mat_count` (≤ 256) |
| 100 / 101 | Instance: offset 17280, count instance_count |
| 102 / 103 | Shadow: offset 50048, count shadow_count |
| 104 / 105 | Batch descriptor: offset 50560, count instancer count |
| 106 / 107 | Batch matrix: offset 131072 (tail), count total instances (cap 16384) |
| 108 / 109 | Sprite: offset 67280, count |
| 110 / 111 | Point: offset 77520, count (user points + particles) |
| 112 / 113 | Line: offset 98000, count vertex count |
| 114 / 115 | Render target: offset 130768, count |
| 116 / 117 | Post: offset 130800, count steps |
| 118 / 119 | Camera→RT: offset 130864, count 8 |
| 120 / 121 | LightProbe SH9: offset 130880, count 28 when a probe is active (0 when inactive; M11) |
| 122 / 123 | Per-instance extras: offset 50896, count batch instances (packed LOD/cull-visible/layer; zero-reserved at ABI 17, populated by the culling pass) |
| 124 / 125 | Indirect draw commands: offset 393216, count (8 words × 64; zero-reserved at ABI 17, count 0 until indirect drawing is wired) |
| 126 / 127 | Reserved. 0 |

`view_proj` is the matrix of 10.1. Orbit/perspective cameras use `perspective_rh_no` (`clip_zero_to_one == 0`) or `perspective_rh_zo` (`1`); orthographic cameras use `orthographic_rh_no/zo(-half_w, half_w, -half_h, half_h, near, far)`, `half_h = ortho_h * 0.5`, `half_w = half_h * aspect`. Aspect ratio is `width / height`.

#### 6.5.2 Light (24 words each, from word 128)

Active lights are listed in slot order, writing only those with `(light_layer & camera layer mask) != 0`, up to 32 (a light layer of 0 is treated as `LAYER_ALL`). intensity is the current value after pulse.

| Relative word | Content |
| --- | --- |
| 0 | kind (0 directional, 1 point, 2 spot, 3 hemisphere) |
| 1 | shadow flag (1 for lights that got a shadow slot, else 0) |
| 2 | layer (matched layer mask) |
| 3..5 | Point/spot: position xyz. Directional/hemisphere: 0. |
| 6..8 | Directional: unit direction toward the light. Spot: illumination direction (unit). Hemisphere: ground color r, g, b. Point: 0. |
| 9..11 | color r, g, b (hemisphere is sky color) |
| 12 | intensity (current value after pulse) |
| 13 | range (point/spot; else 0) |
| 14 | innerCos (spot; else 0) |
| 15 | outerCos (spot; else 0) |
| 16 | shadow slot number (0 or 1). Lights that cast no shadow are -1. |
| 17..23 | Reserved. 0 |

#### 6.5.3 Material (64 words each, from word 896)

Writes `mat_count` (max 256) items in material-number order. Content is the same as the 64-word spec of 6.4.5 (normalized).

| Relative word | Content |
| --- | --- |
| 0..14 | kind / base_color / metallic / roughness / emissive / emissiveStrength / params |
| 15 | flags |
| 16..20 | map texture ids (albedo, metalRough, normal, occlusion, emissive) |
| 21 | alphaCutoff |
| 22 | normalScale |
| 23 | occlusionStrength |
| 24..27 | uvTransform |
| 28..31 | UV rotation matrix R00, R01, R10, R11 |
| 32..63 | physical words (clearcoat / sheen / iridescence / anisotropy / ior / specular / dispersion / transmission; see 6.4.5) |

#### 6.5.4 Instance (32 words each, from word 17280)

Writes up to 1024 entities that are active, `visible != 0`, `has_mesh != 0`, and `(entity_layer & camera layer mask) != 0`. Groups are excluded. Order: opaque (no BLEND flag, transmission 0) first in original ascending-entity order, then transmissive (transmission > 0, no BLEND) in original order, then transparent (BLEND flag) in descending view depth `dot(pos - eye, forward)` (ties by ascending entity). Header 80/81/92 hold the opaque/transparent/transmissive counts.

| Relative word | Content |
| --- | --- |
| 0..15 | model (16 words, column-major). Product of local matrices from root to self. |
| 16 | material number |
| 17 | mesh number |
| 18 | layer (entity layer mask) |
| 19 | cast_shadow (0/1) |
| 20 | shadow_mesh (mesh used in the shadow pass; LOD uses the top level) |
| 21 | skin + 1 (0 if no skin) |
| 22 | entity number (source for morph weights) |
| 23 | morph mesh + 1 (morph-set reference; 0 if no morph) |
| 24..27 | Reserved. Write 1.0. |
| 28..31 | Reserved. 0 |

#### 6.5.5 Shadow (128 words each, from word 50048)

In emission order, assigns up to 4 slots (`MAX_SHADOWS`) to lights with the `cast_shadow` flag set and kind directional (0), point (1), or spot (2). The slot number is reflected in light-section relative word 16 and the header shadow_count. Directional/spot use a single 2048² face; point uses a 6-layer 1024² 2D-array atlas (one 90° face per cube direction, +X,-X,+Y,-Y,+Z,-Z).

| Relative word | Content |
| --- | --- |
| 0 | emitting light number (0-based index within the light section) |
| 1 | texel_x (1/2048 single-face, 1/1024 point) |
| 2 | texel_y (same) |
| 3 | normal_bias (0.02 m) |
| 4 | depth_bias (0.0015, depth [0, 1] basis) |
| 5 | shadow type (0 single-face directional/spot, 1 point cube, 2 CSM, 3 VSM) |
| 6 | face count (1, 6 point, 4 CSM, or 1 VSM) |
| 7 | Reserved. 0 |
| 8..23 | face 0 shadow_view_proj (16 words, column-major) |
| 24..103 | faces 1..5 shadow_view_proj (5 × 16 words; point only) |
| 104..106 | point light position x, y, z (point only); CSM cascade far splits 0..2 |
| 107 | point range (point only); CSM cascade far split 3 |
| 108..127 | Reserved. 0 |

How shadow matrices are built:

- Directional: `d` is the unit direction toward the light. Focus is (0, 0.5, 0), light position is `focus + d * 30`. Target is the focus. Up is (0, 0, 1) when `|d.x| < 0.0001` and `|d.z| < 0.0001`, else (0, 1, 0). Product of `look_at_rh(light_pos, focus, up)` and `orthographic_rh_zo/no(-18, 18, -18, 18, 1, 70)`.
- Spot: position `p`, illumination direction `d` ((0, -1, 0) if zero), target `p + d * 10`. Up is (0, 0, 1) when `|d.y| > 0.999`, else (0, 1, 0). range below 0.2 becomes 0.2; outer cosine clamped to [0.001, 1]; `fov = 2 * acos(outer)`; product of `perspective_rh_zo/no(fov, 1.0, 0.1, range)` and `look_at_rh(p, target, up)`.
- Point: position `p`, range clamped ≥ 0.2. For each of the 6 face directions `fd` with face up `fu` (+X:(0,-1,0), -X:(0,-1,0), +Y:(0,0,1), -Y:(0,0,-1), +Z:(0,-1,0), -Z:(0,-1,0)), product of `perspective_rh_zo/no(π/2, 1.0, 0.1, range)` and `look_at_rh(p, p + fd, fu)`. The fragment shader selects the face by the major axis of `world_pos - p` and samples the corresponding array layer; this face-select + UV math is identical across GLSL/MSL.
- VSM (directional/spot with `vsm` flag): the shadow pass renders window-space depth moments (z, z²) to an RG16F color target, then a separable 9-tap Gaussian blur (horizontal + vertical, fixed deterministic kernel). The fragment shader samples the blurred moments and applies a Chebyshev variance clamp (`p_max = variance / (variance + (z - m1)²)`, light-bleeding reduction `clamp((p_max - 0.3) / 0.7, 0, 1)`). VSM bleeding edges are a justified tolerance.
- CSM (directional with `cascades` ≥ 4): 4 cascades over uniform camera near/far splits. Each cascade fits a bounding sphere of its camera-frustum segment (center `eye + forward * (nc+fc)/2`, radius = max corner distance); ortho half-size = radius, light position `center + d * 2*radius`, far `4*radius`. The 4 cascade VPs occupy faces 0..3 and the far splits occupy words 104..107. The fragment shader selects the cascade by view depth `dot(world_pos - eye, forward)` and blends across a 10% zone at each split boundary. Because cascade VPs depend on the camera, the shadow hash (which hashes the VPs) naturally invalidates on camera motion only when CSM is active.

Per `clip_zero_to_one`, use `no` (-1..1) when 0 and `zo` (0..1) when 1.

### 6.6 Vertex Layout

One vertex written to `vout` of `bs_mesh_read` is 64 bytes: 16 little-endian `f32`.

| Byte | Content |
| --- | --- |
| 0..11 | position x, y, z |
| 12..23 | normal x, y, z (normalized) |
| 24..31 | uv u, v |
| 32..47 | tangent x, y, z, w (w is mirror sign ±1; generated deterministically from UV) |
| 48..63 | color r, g, b, a (linear; default 1,1,1,1) |

Indices are little-endian `u32`. Primitive-generated meshes always fill tangent and color. glTF import uses TANGENT / COLOR_0 when present, else generates them.

## 7. Showcase

### 7.1 Composition

| Kind | Count | Content |
| --- | --- | --- |
| Floor | 1 | Plane mesh, scale (25, 1, 25), material `floor`, static plane body, casts no shadow. |
| Wall | 4 | Box mesh, x=±12.2 and z=±12.2, height 1.2, thickness 0.4, length 24.8. Static box bodies. Material `wall`. |
| Paddle | 2 | x=±5.2, y=1.0, z=0. Scale (0.5, 2.0, 6.0). Kinematic boxes. Angular velocity (0, ±0.55, 0). Material `brass`. |
| Sphere | 20 | Radius 0.35-0.60, mass 0.8-1.6. Dynamic spheres. Initial height 3.0-7.0. Materials cycle through `copper`, `chrome`, `ivory`, `teal`, `vermilion`. |
| Cube | 4 | Side 0.55-0.75, mass 1.0-1.8. Dynamic boxes. Initial height 4.0-7.5. Materials `terracotta`, `slate`. |
| Plasma sphere | 1 | Sphere mesh, scale 1.6 (radius 0.8), position (0, 2.6, 0), material `plasma`, no body, casts no shadow. |
| Ring | 2 | Torus (center radius 1.35, tube radius 0.045), position (0, 2.6, 0). Pose 1 is `Quat.from_axis_angle(Z, 20°) * Quat.from_axis_angle(X, 70°)`, pose 2 is `Quat.from_axis_angle(Y, 30°) * Quat.from_axis_angle(X, -55°)` (right rotation applied first). Material `gold_ring`, no body, no shadow. |

- Initial positions of balls and cubes are held as a fixed table in `showcase.blood`, using no randomness. x is placed grid-like in -4.2..4.2, z in -2.4..2.4, with height varied per row.
- The left paddle rotates +0.55 rad/s about +Y, the right -0.55 rad/s.
- Floor and wall explicitly set visibility and shadow casting: floor `cast_shadow = 0`, wall `cast_shadow = 1`.
- One point light at the plasma sphere position. Color (0.35, 0.85, 1.0), base intensity 5.0, range 14.0, no shadow.
- Directional key light: normalized direction toward the light (-0.45, 0.80, 0.40), color (1.0, 0.94, 0.86), intensity 3.2, with shadow.
- Pulse: enabled, target is the plasma sphere's point light, base intensity 5.0, depth 0.35, speed 2.8 rad/s.
- Ambient light: upper hemisphere (0.055, 0.070, 0.100), lower hemisphere (0.020, 0.018, 0.015), intensity 1.0.
- Gravity (0, -12, 0), time scale 1.0, restitution scale 1.0, time 0, not paused, display mode 0.
- Camera: target (0, 1.6, 0), yaw 0.65, pitch 0.42, distance 13.5, fovY 0.785398, near 0.1, far 120, auto 1.

### 7.2 Material Initial Values

Linear RGB. The built-in definitions and `materials/*.bmat` use the same values.

| Name | kind | baseColor (r,g,b,a) | metallic | roughness | emissive (r,g,b) | emissiveStrength | params |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `default` | pbr | 0.70, 0.70, 0.70, 1.0 | 0.0 | 0.60 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `floor` | grid | 0.035, 0.040, 0.050, 1.0 | 0.0 | 0.75 | 0.10, 0.42, 0.50 | 1.0 | 1.5, 1.0, 1.0, 18.0 |
| `wall` | pbr | 0.080, 0.090, 0.110, 1.0 | 0.1 | 0.85 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `brass` | pbr | 0.72, 0.45, 0.12, 1.0 | 0.95 | 0.28 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `copper` | pbr | 0.78, 0.34, 0.18, 1.0 | 0.95 | 0.32 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `chrome` | pbr | 0.82, 0.84, 0.87, 1.0 | 1.0 | 0.12 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `ivory` | pbr | 0.80, 0.76, 0.66, 1.0 | 0.0 | 0.45 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `teal` | pbr | 0.04, 0.36, 0.34, 1.0 | 0.2 | 0.25 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `vermilion` | pbr | 0.62, 0.08, 0.04, 1.0 | 0.05 | 0.32 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `terracotta` | pbr | 0.52, 0.22, 0.12, 1.0 | 0.0 | 0.72 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `slate` | pbr | 0.12, 0.13, 0.16, 1.0 | 0.3 | 0.55 | 0, 0, 0 | 0.0 | 0, 0, 0, 0 |
| `gold_ring` | pbr | 0.80, 0.58, 0.20, 1.0 | 1.0 | 0.20 | 0.30, 0.20, 0.05 | 0.3 | 0, 0, 0, 0 |
| `plasma` | plasma | 0.05, 0.12, 0.15, 1.0 | 0.0 | 0.30 | 0.25, 0.85, 1.00 | 6.0 | 1.4, 1.8, 2.2, 0.35 |

- The numbers are initial visual-tuning values. They may be adjusted during implementation, but the values in `engine/showcase.blood` and `materials/*.bmat` must always match.
- Sphere restitution is 0.55, cube 0.30. Friction is sphere 0.35, cube 0.50. Linear damping 0.02, angular damping 0.05.

## 8. Mesh Generation

- Vertex normals are normalized. UV has u along longitude/width and v along latitude/height, in [0,1].
- Plane: vertices in order (-0.5,0,-0.5), (0.5,0,-0.5), (-0.5,0,0.5), (0.5,0,0.5); orientation assumes double-sided drawing. Normal (0,1,0). UV (0,0), (1,0), (0,1), (1,1).
- Box: 6 faces, each with 4 independent vertices. Normals are face normals. UV is 0-1 within each face.
- Sphere: latitude `theta = pi * i / 20` (i=0..20), longitude `phi = 2*pi * j / 32` (j=0..32). Position `(0.5*sin(theta)*cos(phi), 0.5*cos(theta), 0.5*sin(theta)*sin(phi))`, normal is normalized position, UV `(j/32, i/20)`. Indices split each quad into 2 triangles. At the poles no degenerate triangles are made; the same pole vertex is shared.
- Torus: major circle `theta = 2*pi * i / 48` (i=0..48), tube `phi = 2*pi * j / 20` (j=0..20). Position `((R + r*cos(phi))*cos(theta), r*sin(phi), (R + r*cos(phi))*sin(theta))`, normal `(cos(phi)*cos(theta), sin(phi), cos(phi)*sin(theta))`, UV `(i/48, j/20)`.
- Bounds: an AABB is computed from all generated vertices and stored in `Mesh`. Sphere bounds are ±0.5; torus bounds are ±(R+r).
- Insufficient capacity returns `BS_ERR_CAPACITY` and leaves no partial write.

## 9. Physics

### 9.1 Step Procedure

Fixed step `H = 1/120` second. One substep proceeds in this order.

1. Advance kinematic body poses by angular velocity. `q = normalize(integrate(q, omega, H))`.
2. Apply gravity to awake dynamic bodies and damp velocity and angular velocity. `v *= 1 / (1 + linear_damping * H)`, `omega *= 1 / (1 + angular_damping * H)`.
3. Enumerate candidate pairs. Among all i < j combinations, process in order pairs where both are active, both are not static, both are not kinematic, and at least one is dynamic.
4. Perform collision detection and manifold generation. Wake a sleeping dynamic body when a valid contact arises with a moving or kinematic partner.
5. Run 8 velocity iterations. Per contact, compute accumulated impulses in 1 normal and 2 tangent directions, applying restitution and Coulomb friction.
6. Integrate velocity to update pose. Position is `p += v * H`. Pose is `q = normalize(integrate(q, omega, H))`.
7. Run 2 position-correction passes. Only for contacts with penetration `pen > slop`, push back by `percent * (pen - slop)` in inverse-mass ratio. `slop = 0.005`, `percent = 0.4`.
8. Update sleep decisions.
9. Write all body poses back to their entities.
10. Advance time by `H` and update the target point light's intensity per the pulse settings.

`bs_physics_step` clamps `dt` to [0, 0.05] and sets `accumulator += dt * time_scale`. While `accumulator >= H`, it runs up to 6 substeps. If `accumulator >= H` still after 6, it discards the lag and sets `accumulator = 0`. When `time_scale` is 0, no substep runs.

### 9.2 Shapes and Mass

| Shape | Parameters | Inertia tensor (dynamic) |
| --- | --- | --- |
| sphere | radius r | `I = (2/5) m r^2` (isotropic) |
| box | half-lengths hx, hy, hz | `Ix = (1/12) m (4hy^2 + 4hz^2)`, `Iy = (1/12) m (4hx^2 + 4hz^2)`, `Iz = (1/12) m (4hx^2 + 4hy^2)` |
| plane | normal n, position p | Static only (dynamic not allowed, `BS_ERR_RANGE`) |

- Static bodies have inverse mass 0 and inverse inertia 0. Kinematic bodies also have inverse mass 0 and inverse inertia 0, with velocity given to contact points by `v = omega × r`.
- A dynamic body's inverse mass is `1/m`; world inverse inertia is `R * diag(invInertiaLocal) * R^T`.
- Restitution combination is `e = clamp(max(eA, eB) * restitution_scale, 0, 1)`.
- Friction combination is `mu = sqrt(frictionA * frictionB)`.

### 9.3 Collision Detection

A contact point is represented by "position, unit normal from A to B, penetration depth". Let A be i and B be j. The normal points from A to B. When the plane is A it is the plane normal; when the plane is B it is the negated plane normal. The order of A's shape and B's shape corresponds to the pair (i, j).

| Pair | Method |
| --- | --- |
| Sphere-sphere | Center difference and radius sum. If centers coincide, normal (0,1,0). 1 contact point. |
| Sphere-OBB | Transform the sphere center into OBB local space and find the closest point clamped per axis. If the center is inside the box, push out to the face of least penetration. 1 contact point. |
| Sphere-plane | Distance between plane normal and sphere center. Contact if penetration is less than radius. Contact point on the sphere surface. |
| OBB-plane | Use vertices on the negative side among the 8 as contact points, up to 4 (top 4 by depth from the plane). Normal is the plane normal. |
| OBB-OBB | Separating-axis test on 15 axes (3 A faces, 3 B faces, 9 edge cross products). If separated, no contact. If the max-separation axis is a face axis, choose reference and incident faces and clip the incident polygon against the reference face's 4 side planes to make up to 4 points. If the max-separation axis is an edge axis, use 1 point on the closest edges. Penetration clamped to 0 or greater. |

- For numerical robustness, the separating-axis tolerance is 1e-5, and edge axes whose pre-normalization cross-product length is below 1e-6 are skipped.
- Contact points are computed once per substep and held fixed during velocity iterations.

### 9.4 Solver

For each contact, compute the relative velocity at the contact point.

- `rA = contact - pA`, `rB = contact - pB`.
- `vA = vA + omegaA × rA`, `vB = vB + omegaB × rB` (including kinematic `v` and `omega`).
- Normal effective mass is `1 / (invMassA + invMassB + n · ((IA^-1 (rA × n)) × rA + (IB^-1 (rB × n)) × rB))`. If all inverse masses and inverse inertias are 0, ignore the contact.
- Build tangent basis `t1`, `t2` from the normal. When the normal is near (0,1,0) use reference axis (1,0,0), else (0,1,0), and orthogonalize.
- The restitution target is computed once per contact from the initial normal velocity `vn0`. If `vn0 < -1.0` then `bias = -e * vn0`, else `bias = 0`.
- In iterations compute `vn = dot(vB - vA, n)`, `lambda = -(vn - bias) / effMassN`, and apply the delta impulse so that `accumN = max(accumN + lambda, 0)`.
- Friction computes `jt = -dot(vB - vA, t) / effMassT` for the 2 tangent directions, clamps to `|accumT| <= mu * accumN`, and applies the delta. Tangent effective mass uses the same formula as the normal with `n` replaced by `t1`, `t2`.
- The restitution velocity threshold is `1.0 m/s`.

### 9.5 Sleep

- A dynamic body sleeps when squared velocity below `0.0025` and squared angular velocity below `0.0225` persist for `0.6` seconds. Velocity and angular velocity are zeroed.
- Sleeping bodies are excluded from gravity integration and the solver. Contact generation still runs, and they wake on contact with a moving partner.
- Wake conditions: `bs_entity_set_transform`, gravity change, restitution-scale change, body replacement, or a contact partner that is awake with relative velocity above 0.05 m/s.
- Sleeping dynamic bodies connected in the same contact graph as a body woken by contact also wake in chain. The chain uses a fixed-array breadth-first traversal, ordered by contact-pair generation order.

### 9.6 Reset

`bs_physics_reset` returns each active body's pose to its initial pose, dynamic bodies' linear velocity to 0 and angular velocity to "the angular velocity at body creation", and clears sleep and timers. Kinematic angular velocity keeps its creation value. Entity transforms are synced, `accumulator = 0`, `time = 0`, and the pulse light intensity returns to base.

### 9.7 Determinism

- No randomness, hash-table ordering, or parallel execution is used.
- Pairs are processed in ascending (i, j), contacts in pair order, contact points in generation order, and solver iterations in contact order.
- With the same number of fixed steps, the same initial state follows the same floating-point operation sequence.
- Tests build the same scene twice within one process and confirm that all body state agrees bit-for-bit after the same number of steps.

## 10. Camera and Frame Generation

### 10.1 Camera Matrices

- Cameras are managed in a pool of up to 8; the one `active` camera is the target of drawing and input. Kinds are 0 (orbit), 1 (perspective), 2 (orthographic).
- Camera position `eye` and target `target`:
  - Orbit: `eye = target + distance * (sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch))`. Uses `target`, `yaw`, `pitch`, `distance`.
  - Perspective/orthographic: `eye = pos`, target is `target` (values set by `bs_camera_set_transform`).
- View direction `forward = normalize(target - eye)`.
- The view matrix is `look_at_rh(eye, target, up)`. `up` is normally `(0,1,0)`, or `(0,0,-1)` when `|forward.y| > 0.999`.
- The projection matrix uses `aspect = width / height`; if `clip_zero_to_one` (§6.4.9) is 0 use RH no (-1..1), if 1 use RH zo (0..1).
  - Orbit/perspective: `perspective_rh_no/zo(fovY, aspect, near, far)`.
  - Orthographic: with `half_h = ortho_h * 0.5`, `half_w = half_h * aspect`, use `orthographic_rh_no/zo(-half_w, half_w, -half_h, half_h, near, far)`.
- The view-projection matrix `view_proj = projection * view` is written to frame header `[32..47]` (§6.5.1).
- For the active camera's layer mask `camera_layers`, lights and instances with `(layer & camera_layers) == 0` are excluded from the frame packet (§6.5.2, §6.5.4). The same mask is used for `bs_pick` target filtering (§10.2).
- Shadow matrices are written to the shadow section per light kind (equations in §6.5.5). Up to 2 directional and spot lights are eligible; they do not depend on the camera.
- On frames with no shadow-casting light, `shadow_count = 0` and the shader treats shadow as 1 (lit).

### 10.2 Picking

- Picking uses triangle intersection via `bs_raycast` and `bs_pick` (§6.4.3). No axis-aligned bounding box or slab method is used.
- `bs_raycast(origin, dir, max_dist, layer_mask, out)`:
  - Origin `origin`, direction `dir` normalized; if squared length is below `1e-12`, `BS_ERR_RANGE`.
  - Targets all entities that are active, visible (`visible != 0`), have a mesh, and `(entity_layer & layer_mask) != 0` (`layer_mask == 0` is `LAYER_ALL`, all layers). `layer_mask` uses only the low 16 bits.
  - The ray is transformed into entity local space and tested against all mesh triangles with Moller-Trumbore. The transform is the inverse of the world matrix obtained by walking parents (up to 64 levels). Entities with matrix determinant absolute value at or below `1e-12`, or any scale component below `1e-9`, are excluded.
  - Intersection conditions are `u ∈ [0,1]`, `v >= 0`, `u + v <= 1`, `t > 1e-6`. If `max_dist > 0`, intersections with `t > max_dist` are excluded.
  - Intersections are sorted by ascending `t`, ties by ascending entity number, and the first `min(max_hits, out.len()/2, 16)` (`max_hits == 0` is 1) are written to `out` as `(entity, t)`. The return value is the count written.
- `bs_pick(ndc_x, ndc_y)`:
  - NDC assumes `[-1,1]`; out of range is clamped to `±1000`. The viewport uses the `bs_set_viewport` value (default 800×600), `aspect = width / height`.
  - Basis is `right = normalize(cross(forward, (0,1,0)))`, or `cross(forward, (0,0,1))` if squared length is below `1e-12`; `up = cross(right, forward)`.
  - Perspective/orbit: `dir = normalize(forward + right * ndc_x * aspect * tan(fovY/2) + up * ndc_y * tan(fovY/2))`, origin is `eye`.
  - Orthographic: `half_h = ortho_h * 0.5`, `half_w = half_h * aspect`, origin `eye + right * ndc_x * half_w + up * ndc_y * half_h`, direction is `forward`.
  - Raycasts with the active camera's layer mask, `max_dist = 0`, `max_hits = 1`, and returns the nearest entity number. -1 if no intersection.

## 11. Rendering

### 11.1 Pass Structure

1. **Sky pass**: draws the background gradient with a full-screen triangle. No depth test, no depth write.
2. **Shadow pass**: repeats for the number of shadow-section slots (up to 2). For slot `s`'s matrix `VP_s`, draws frame instances with `castShadow` (`instance[19]`) set into a 2048×2048 depth texture, depth only. Targets are the instances in the frame packet (active, visible, has mesh, camera-layer match), so the host does not scan entities.
   - All hosts (WebGL2, Metal, OpenGL 3.3) cache the shadow pass using the core-computed shadow-input hash in header words 87..90 (FNV-1a, two seeds split into 16-bit halves, camera excluded). When those 4 words equal the previous frame's, the shadow pass is skipped and the previous depth texture is reused in the main pass. The hash covers shadow lights, shadow matrices, caster meshes and model matrices, and the scene/mesh/material/texture/env/instancer/anim/skin/morph revisions.
   - A frame with `shadow_count == 0` runs no shadow pass and neither checks nor updates the cache. Context restore, reinitialization on resize, and mesh re-sync also invalidate the cache.
   - Hosts keep numeric shadow-pass and cache-hit counts (WebGL2 `shadowPasses` / `shadowSkips` and `lastDraws`, Metal `_shadowPasses` / `_shadowSkips`, OpenGL 3.3 `shadow_passes` / `shadow_skips`).
3. **Main pass (opaque)**: draws header 80's `opaque_count` items in original order. Depth test on (less), depth write on, no blending. Culling follows the material flags' CULL_BACK bit (default double-sided).
4. **Main pass (transparent)**: draws the remaining `transparent_count` items back-to-front. Depth test on, depth write off, blend `SRC_ALPHA / ONE_MINUS_SRC_ALPHA`, alpha channel `ZERO / ONE` (output alpha always stays 1, preserving the PNG alpha-255 contract).
5. **Selection pass** (editor and native viewer only): draws 12 line segments of the selected entity's world AABB expanded by 0.04m. Color (0.30, 0.90, 1.00). Depth test on, depth write off. Selection state is not in `World`; the host holds it.

- Materials are looked up from the frame material table (64 words). The fragment shader flips the normal for double-sided rendering based on view direction.
- There are 9 texture units: 0 shadow 0, 1 shadow 1, 2 environment cube (2D albedo or white in the shadow pass), 3 BRDF LUT, 4 albedo, 5 metalRough, 6 normal, 7 occlusion, 8 emissive. Units without a map bind 1×1 white.
- The shadow pass discards by albedo alpha for MASK-material casters (`u_mask_enabled` / `u_base_alpha` / `u_mat_cutoff` / `u_uv_transform`). OPAQUE is depth-only as before.
- `texture_revision` is folded into the core shadow hash (M2).
- The selection pass is excluded from parity verification (no selection during verification).
- For double-sided drawing the normal is flipped between front and back faces. GLSL uses `gl_FrontFacing`, MSL uses the `front_facing` attribute.
- Resolution is the frame's width/height. The viewport is full-screen.

### 11.2 Shading

Common fragment-shader equations. World normal `N` is after double-sided correction; view `V = normalize(camera_pos - world_pos)`.

- Inputs: `baseColor` (linear RGB), `metallic`, `roughness`, `emissive` (linear RGB), `emissiveStrength`, `params`, material kind `kind`.
- `rough = clamp(roughness, 0.04, 1.0)`, `alpha = rough * rough`.
- `F0 = mix(vec3(0.04), baseColor, metallic)`.
- Direct light sums up to 4 directional, 8 point, 8 spot, and 2 hemisphere lights with the following BRDF.

```
D = alpha^2 / (pi * ((N·H)^2 * (alpha^2 - 1) + 1)^2)
G1(x) = x / (x * (1 - k) + k), k = (rough + 1)^2 / 8
G = G1(N·L) * G1(N·V)
F = F0 + (1 - F0) * (1 - V·H)^5
spec = D * G * F / (4 * (N·L) * (N·V) + 1e-4)
diff = (1 - F) * (1 - metallic) * baseColor / pi
contribution = (spec + diff) * radiance * (N·L)
```

- `H = normalize(L + V)`. If the sum's length is at or below `1e-6`, `H = N`. `N·L`, `N·V`, `V·H` are `clamp(..., 0, 1)`.
- Directional light: `L = direction` (unit vector toward the light), `shadow = eval_shadow(shadow_slot, world_pos, N)`, `radiance = color * intensity * shadow`. If `N·L <= 0`, contribution 0.
- Point light: `to_light = light_pos - world_pos`, `d = length(to_light)`, `L = to_light / max(d, 1e-6)`. When `d < range`, `ratio = d / range`, `falloff = 1 - ratio^4`, `attenuation = falloff^2 / (d^2 + 0.25)`, else 0. `radiance = color * intensity * attenuation`. Point lights have no shadow.
- Spot light: attenuation same as point. Additionally `c = dot(-L, spot_dir)`, `t = clamp((c - outer) / max(inner - outer, 1e-5), 0, 1)`, `cone = t * t * (3 - 2 * t)`. If `cone <= 0`, contribution 0. `shadow = eval_shadow(shadow_slot, world_pos, N)`, `radiance = color * intensity * attenuation * cone * shadow`. `inner`/`outer` are cosine values (§6.5.2).
- Ambient: `hemi = mix(ambient_ground, ambient_sky, 0.5 + 0.5 * N.y) * ambient_intensity`.
  - `F_amb = F0 + (max(vec3(1 - rough), F0) - F0) * (1 - max(N·V, 0))^5`.
  - `ambient_diff = (1 - F_amb) * (1 - metallic) * baseColor * hemi`.
  - `ambient_spec = F_amb * hemi * (1 - rough * 0.7)`.
  - Each hemisphere light computes the same `ambient_diff + ambient_spec` with `hemi_i = mix(ground, sky, 0.5 + 0.5 * N.y) * intensity` and adds it to ambient.
- Total `linear = direct_sum + ambient + emissive_term`. `emissive_term` depends on material kind (11.3).

Shadow computation `eval_shadow(slot, world_pos, N)`:

- If `slot < 0`, `slot >= shadow_count`, or `slot >= 2`, then `shadow = 1`.
- Uses slot `slot`'s matrix `svp` and `texel = (texel_x, texel_y, normal_bias, depth_bias)` from the shadow section.
- Computes `sp = svp * vec4(world_pos + N * normal_bias, 1)`.
- WebGL2: `uvz = sp.xyz / sp.w * 0.5 + 0.5`.
- Metal: `uv = sp.xy / sp.w * 0.5 + 0.5`, `z = sp.z / sp.w`.
- If `uv` is outside [0,1] or `z` outside [0,1], `shadow = 1`.
- Compares the 3×3 neighborhood of the slot's shadow texture at `(texel_x, texel_y)` spacing; if `stored_depth + depth_bias < z` it is shadow (0), else lit (1); the average of 9 taps is `shadow`. WebGL2 uses `u_shadow_map0` (slot 0) / `u_shadow_map1` (slot 1), Metal uses fragment texture indices 0/1, OpenGL 3.3 uses texture units 0/1 `u_shadow_map0` / `u_shadow_map1`.
- The shadow-matrix-to-slot mapping is held by the light's `shadow_slot` (§6.5.2). The renderer only reads the slot's matrix, regardless of light kind.

### 11.3 Material Kinds

`emissive_term` and the pre-shading `baseColor` processing are defined per kind. `time` is the frame-header value.

- **kind 0 (PBR)**: `emissive_term = emissive * emissiveStrength`. `baseColor` unchanged.
- **kind 1 (grid)**:
  - `cell = params[0]`, `lineIntensity = params[1]`, `majorStrength = params[2]`, `fadeDistance = params[3]`.
  - `p = world_pos.xz / cell`, `p4 = p * 0.25`.
  - `g = abs(fract(p - 0.5) - 0.5) / fwidth(p)`, `minor = 1 - clamp(min(g.x, g.y), 0, 1)`.
  - `g4 = abs(fract(p4 - 0.5) - 0.5) / fwidth(p4)`, `major = 1 - clamp(min(g4.x, g4.y), 0, 1)`.
  - `fade = clamp(1 - length(world_pos.xz - camera_pos.xz) / fadeDistance, 0, 1)`.
  - `line = max(minor * 0.45, major * majorStrength) * fade * lineIntensity`.
  - `baseColor = mix(baseColor, emissive, clamp(line, 0, 1) * 0.25)`.
  - `emissive_term = emissive * line`.
- **kind 2 (plasma)**:
  - `speed = params[0]`, `scale = params[1]`, `rimPower = params[2]`, `pulseDepth = params[3]`.
  - `q = world_pos * scale + vec3(0, time * speed, 0)`.
  - `n1 = 0.5 + 0.5 * sin(q.x * 1.7 + 1.3 * sin(q.z * 2.3 + q.y * 1.1))`.
  - `n2 = 0.5 + 0.5 * sin(q.z * 2.9 - q.y * 1.9 + 1.7 * sin(q.x * 1.3))`.
  - `bands = pow(clamp(n1 * n2 * 1.6, 0, 1), 1.5)`.
  - `pulse = 1 - pulseDepth * (0.5 + 0.5 * sin(time * speed * 2.0))`.
  - `rim = pow(clamp(1 - max(dot(N, V), 0), 0, 1), rimPower)`.
  - `energy = (0.25 + 0.75 * bands) * pulse`.
  - `hot = mix(baseColor, vec3(1), clamp(rim * 0.8 + bands * 0.35, 0, 1))`.
  - `emissive_term = hot * emissiveStrength * (energy + rim * 1.2)`.

### 11.4 Sky

- Let the full-screen triangle's NDC coordinates be `ndc`; screen coordinates `uv = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5)` with top 0 and bottom 1.
- `t = clamp(uv.y, 0, 1)`.
- `grad = mix(vec3(0.020, 0.028, 0.055), vec3(0.004, 0.006, 0.012), t)`. The top is the `t=0` color.
- `glow = vec3(0.025, 0.055, 0.075) * pow(clamp(1 - length((uv - vec2(0.5, 0.38)) * vec2(1.6, 1.0)) / 0.7, 0, 1), 2)`.
- The sky's linear color is `grad + glow`. It passes through the same tone map / gamma / dither as the main pass.

### 11.5 Tone Map and Final Output

Final output for the lighting view (view_mode 0):

```
x = linear
aces(x) = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1)
color = pow(aces(x), vec3(1 / 2.2))
n = fract(52.9829189 * fract(dot(pixel_coord, vec2(0.06711056, 0.00583715))))
color += (n - 0.5) / 255
output = color
```

`pixel_coord` is the fragment's pixel-center coordinate (lower-left origin, including +0.5). GLSL uses `gl_FragCoord.xy`, MSL uses `in.position.xy`.

Final output for debug views (written directly without tone map / gamma / dither):

- view_mode 1 (albedo): `pow(baseColor.rgb, vec3(1/2.2))`. No kind-based `baseColor` processing.
- view_mode 2 (normal): `N * 0.5 + 0.5`.
- view_mode 3 (shadow factor): `vec3(shadow)`.
- The sky draws the normal sky in every display mode.
- Debug views need no additional lighting computation. However albedo and normal use the same geometry as the main pass.

### 11.6 Output Color and Framebuffer

- Shaders write gamma-encoded values. The framebuffer is 8-bit UNORM (RGBA8 on WebGL2, bgra8Unorm on Metal); no sRGB-conversion format is used.
- Alpha is always 1.
- Parity verification and offscreen export use no MSAA. Interactive WebGL2 uses context `antialias: true`, Metal uses `sampleCount = 4` (1 if unsupported).

### 11.7 WebGL2 Implementation

- Context attributes: `alpha: false`, `depth: true`, `antialias: true` (`false` in plain mode and parity), `premultipliedAlpha: false`, `preserveDrawingBuffer: false` (`true` in plain mode).
- Shaders are loaded from `shaders/glsl/*.glsl` via `fetch`, prefixed with `#version 300 es`, and compiled. On link failure, logs are collected and an error displayed.
- Shadow depth textures are 2 for slots 0 and 1 (`shadowTex[0..1]`). Each slot is a 2048×2048 `DEPTH_COMPONENT24` depth texture with filter `NEAREST`, wrap `CLAMP_TO_EDGE`, no compare mode, attached as `DEPTH_ATTACHMENT` to its own FBO. The FBO sets `drawBuffers([NONE])` and `readBuffer(NONE)` and has no color buffer. The fragment reads `texture(...).r` as `sampler2D`.
- The shadow pass binds `shadowFbo[s]` per slot, viewport 2048×2048, depth clear, `gl.enable(gl.POLYGON_OFFSET_FILL)`, `gl.polygonOffset(1.5, 2.0)`, and draws casters. The program is `progShadow` (`u_light_view_proj` and `u_model`).
- The shadow cache compares the core-computed hash in header words 87..90 (§11.1); on a hit `shadowSkips += 1`, on a miss it redraws all slots and `shadowPasses += 1`, with `shadowDraws += 1` per slot×caster. `lastDraws` is `{ shadowPass, shadowDraws, sceneDraws, lineDraws, skyDraws }`.
- In the main pass `u_shadow_map0` maps to texture unit 0 (`shadowTex[0]`), `u_shadow_map1` to unit 1 (`shadowTex[1]`); `u_shadow_count`, `u_shadow_vp[2]`, `u_shadow_texel[2]`, directional (`u_dir_*`, shadow slots as arrays), point (`u_point_*`), spot (`u_spot_*`, shadow slots as arrays), and hemisphere (`u_hemi_*`) are set once per frame. Materials are read from the frame material table `moff = matBase + matIdx * 32` and set per instance.
- Fragment uniforms are about 146 vectors (within the GL ES 3.0 minimum of 224 vectors). The vertex stage sets model (`u_model`) and normal matrix (`u_normal_matrix`) per instance, and view-projection (`u_view_proj`) per frame.
- A VAO is created per mesh; vertex attributes are `location 0: position`, `1: normal`, `2: uv`. Instances do not switch VAOs; the VAO is bound whenever the mesh changes.
- Resolution is CSS size times `min(devicePixelRatio, 2)`. Plain mode fixes devicePixelRatio at 1 and uses the query w×h directly.
- On `webglcontextlost` the loop stops and an error message is shown; on `webglcontextrestored` all resources are recreated and it continues.

### 11.8 Metal Implementation

- MSL is compiled at runtime via `newLibraryWithSource:`. On failure an error string is displayed; offscreen exits with code 4.
- Pipelines: sky, shadow (vertex only, no fragment), main, line.
- Texture formats: color `bgra8Unorm` (offscreen `rgba8Unorm`), depth `depth32Float`. The OFFSCREEN color texture uses shared storage for readback.
- Shadow textures and shadow-pass `MTLRenderPassDescriptor` are 2 sets for slots 0 and 1 (`_shadowTexture[0..1]`, `_shadowPass[0..1]`). Shadow textures are 2048×2048 `depth32Float`, sampler `nearest`, `clamp_to_edge`. Depth is obtained by `sample` on `depth2d<float>`. The fragment shader binds slot 0 at texture index 0 and slot 1 at index 1.
- The shadow pass creates an encoder from `_shadowPass[s]` per slot, viewport 2048×2048, `setDepthBias:2.0 slopeScale:1.5 clamp:0.0`, `MTLCullModeNone`, `ShadowVertexUniforms` (128 bytes: `u_model`, `u_light_view_proj`), and draws casters. Casters are frame instances with `castShadow` (`instance[19] >= 0.5`). The shadow cache compares the core-computed hash in header words 87..90 (§11.1); on a hit `_shadowSkips++`, on a miss `_shadowPasses++`.
- The frame-common fragment uniforms are `MainFrameUniforms` (1408 bytes, 88 elements as `simd_float4`). Field order: `u_camera_pos_t`, `u_ambient_sky_t`, `u_ambient_ground_t`, `u_ambient_intensity_t` (x intensity), `u_shadow_info_t` (x shadow count, y display mode), `u_shadow_texel_t[2]` (xy texel, z normal bias, w depth bias), `u_shadow_vp_t[2][4]`, `u_dir_count_t` (x count), `u_dir_direction_t[4]` (w shadow slot + 1, 0 if no shadow), `u_dir_color_t[4]` (w intensity), `u_point_count_t`, `u_point_pos_t[8]`, `u_point_color_t[8]` (w intensity), `u_point_range_t[8]` (x range), `u_spot_count_t`, `u_spot_pos_t[8]`, `u_spot_dir_t[8]` (w shadow slot + 1), `u_spot_color_t[8]` (w intensity), `u_spot_params_t[8]` (x range, y inner cosine, z outer cosine), `u_hemi_count_t`, `u_hemi_sky_t[2]`, `u_hemi_ground_t[2]` (w intensity), `u_viewport_t`.
- Per-instance fragment uniforms are `MainInstanceUniforms` (64 bytes: `u_base_color_t`, `u_emissive_t` (w strength), `u_material_t` (x metallic, y roughness, z material kind, w time), `u_params_t`). The struct has the same offsets in `native/frame.h` and `shaders/msl/shaders.metal`, with `_Static_assert` in both. The common part is written once in the scene pass via `setFragmentBytes:atIndex:0`, and `MainInstanceUniforms` per instance at `atIndex:1`. The vertex stage passes `MainVertexUniforms` (176 bytes) via `setVertexBytes:atIndex:1`.
- Frame packet offsets use the `BS_FRAME_*` / `BS_HDR_*` / `BS_SEC_*` enumerators in `native/frame.h` (same values as §6.5). Materials are looked up from the frame material table.
- Vertex description: position and normal are `float3`, uv is `float2`, vertex stride 32 bytes.
- Interactive drawing uses MTKView `sampleCount = 4` (checked via `supportsTextureSampleCount:`); offscreen uses 1.
- The scene-pass draw encoder sets `setFrontFacingWinding:MTLWindingCounterClockwise`. With the encoder default Clockwise, `in.front_facing` would be reversed relative to GLSL `gl_FrontFacing`, flipping the double-sided correction.
- Offscreen uses `MTLRenderPassDescriptor` `storeAction = store`; clear color is arbitrary (the sky covers everything).

### 11.9 Parity Verification

- WebGL2 and Metal draw the same `.bscene`, same resolution (800×600), same time, no MSAA, no selection.
- WebGL2 draws from the saved scene state via `?mode=plain&w=800&h=600&steps=0&view=<mode>` and captures a canvas screenshot.
- Metal draws the same file via `--offscreen` and `--scene`.
- Comparison is done by `tests/parity.py`, computing mean absolute error and 99th percentile for all 4 display modes.
- Tolerances: mean absolute error at or below 4/255, 99th percentile of difference at or below 24/255. Pixels with large difference must be below 1% of the total.
- For M2, `parity_m2.bscene` (5 texture kinds, PBR maps, BLEND, MASK, Basic, environment cube + skybox, exp2 fog) is added. WebGL2 / Metal match strictly (MAE 0.000-0.001); OpenGL 3.3 is compared at the same thresholds as filter error (`parity_m2gl`, macOS Apple GL lit MAE 0.138 / p99 1, shadow MAE 0.250 / diff > 24 0.33%).

### 11.10 OpenGL 3.3 Implementation (`native/gl/`)

- GL constants and function pointers are defined in-house in `glfuncs.h` and loaded at startup via `glXGetProcAddressARB` (Linux), `wglGetProcAddress` (Windows), `dlsym` (macOS). No dependency on OpenGL header files.
- The context requests OpenGL 3.3 core. Linux uses GLX `GLX_ARB_create_context`, Windows uses WGL `WGL_ARB_create_context`, macOS uses CGL 3.2 core (Apple GL supports core profiles only up to 4.1).
- Shaders read `shaders/glsl/*.glsl`, prefix `#version 330 core`, remove the original `#version` and `precision` lines, and compile. Before linking, `glBindAttribLocation` binds `a_position=0`, `a_normal=1`, `a_uv=2`, `a_tangent=3`, `a_color=4` (shadow uses only 0 and 2), and `glBindFragDataLocation(prog, 0, "frag_color")` is set.
- Shadow depth textures are 2 for slots 0 and 1 (`shadow_tex[2]`, `shadow_fbo[2]`). Each slot is 2048×2048 `GL_DEPTH_COMPONENT24`, filter NEAREST, wrap CLAMP_TO_EDGE, no compare mode, attached to its own FBO's `GL_DEPTH_ATTACHMENT`. The shadow pass binds `shadow_fbo[s]` per slot, passes the 16 words of `shadow_vp` to `u_light_view_proj`, and draws casters with `glEnable(GL_POLYGON_OFFSET_FILL)` and `glPolygonOffset(1.5, 2.0)` (same as WebGL2). Casters are frame instances with `castShadow` (`instance[19] >= 0.5`).
- The shadow cache compares the core-computed hash in header words 87..90 (§11.1); on a hit `shadow_skips++`, on a miss it redraws all slots and `shadow_passes++`. `sync_meshes` rebuilds mesh buffers only when `bs_mesh_revision` changes, and invalidates the shadow cache when it rebuilds.
- The main-pass target is an FBO with RGBA8 texture + `GL_DEPTH_COMPONENT24`. Offscreen reads back, flips vertically, and writes PNG via stb_image_write. In the main pass `shadow_tex[0]` binds to texture unit 0 (`u_shadow_map0`), `shadow_tex[1]` to unit 1 (`u_shadow_map1`); `u_shadow_count`, `u_shadow_vp`, `u_shadow_texel`, directional (`u_dir_*`, shadow slots as arrays), point (`u_point_*`), spot (`u_spot_*`), hemisphere (`u_hemi_*`), `u_view_mode`, `u_time`, `u_view_proj` (frame header `[32..47]`) are set per frame.
- Vertices use a VAO with 5 attributes position / normal / uv / tangent / color (locations 0-4, stride 64 bytes). Per instance, the model matrix, normal matrix, and material uniforms read from the frame material table (including flags / maps / cutoff / normalScale / occlusionStrength / uvTransform) are set. Two passes opaque→transparent switch blend, depth write, and culling per material. Frame packet offsets use the `BSG_FRAME_*` / `BSG_HDR_*` / `BSG_SEC_*` enumerators in `bsg_frame.h` (same values as `native/frame.h`, §6.5). The selection box allocates its VAO vertex buffer at initialization and updates only contents via `glBufferSubData` each frame.
- Sky, shadow, main, line (selection AABB), tone map, dither, IBL, fog, and skybox use the same GLSL equations as WebGL2. Textures, environment cubes, and BRDF LUT are re-uploaded only when `texture_revision` / `env_revision` changes.
- The HUD is 44px high; color tokens and button layout follow §14.7 and §15.1. Fonts are rasterized with stb_truetype and cached in a 2048×2048 R8 atlas. Glyph lookup uses an 8192-slot open-addressing table, cleared when the atlas is initialized. Display mode uses a button cycling `Lighting` `Albedo` `Normal` `Shadow` instead of a popup. When overlapping the left button group, the right-side stats/fps display is omitted (the stats row is omitted at width 640px and shown at 800px).
- Input and frame loop are the same as §15.2 and §15.3. Key repeat is detected via Xkb detectable autorepeat on X11 and bit 30 of `lParam` on Win32; keys with Ctrl / Alt / Meta are ignored. Swap interval is 1.
- Measured parity (`tests/fixtures/out/parity.bscene`, 800×600, compared with WebGL2 / Metal images):

| Display mode | Linux Mesa GL MAE / p99 / diff > 24 | macOS Apple GL MAE / p99 / diff > 24 | Verdict |
| --- | --- | --- | --- |
| lit | 0.004 / 255 / 0 / 0.00% | 0.001 / 255 / 0 / 0.00% | Within §11.9 thresholds |
| albedo | 0.001 / 255 / 0 / 0.00% | 0.001 / 255 / 0 / 0.00% | Within thresholds |
| normal | 0.004 / 255 / 0 / 0.00% | 0.002 / 255 / 0 / 0.00% | Within thresholds |
| shadow | 1.015 / 255 / 28 / 1.24% | 1.014 / 255 / 28 / 1.24% | Exceeds only the sub-1% diff-pixel item |

- The shadow difference is the same on Apple GL (macOS) and Mesa llvmpipe (Linux, Xvfb); OpenGL hosts agree closely (Apple GL vs Mesa differ by lit 1174 pixels, albedo 8, normal 591, shadow 23, MAE 0.002-0.004/255). The difference is a 1-texel-wide line along shadow boundaries, due to polygon-offset handling differences between Metal / ANGLE and OpenGL. The same `glPolygonOffset(1.5, 2.0)` as WebGL2 is maintained, and this value is recorded for OpenGL-host comparison. With `glPolygonOffset(0, 0)`, Apple GL gives MAE 0.642/255, p99 0, diff pixels 0.83% (within thresholds), but it is not adopted because it differs from the web setting.
- Changing the depth texture to `GL_DEPTH_COMPONENT32F` did not change the shadow difference.
- M1 scene (`tests/fixtures/out/parity_m1.bscene`, hierarchy / spot / hemisphere / 2 shadow slots) measured on macOS Apple GL (2026-12-30, compared with WebGL2 images): lit/albedo/normal MAE 0.000/255, p99 0, diff > 24 0.00%; shadow MAE 0.128/255, p99 0, diff > 24 0.13%. All 4 modes within §11.9 thresholds. The M1 scene has not been measured on Linux Mesa GL.

### 11.11 Instancing and LOD (M3)

- Instancers share the matrix pool (1024) and reach the host via the frame batch section. The host transfers matrices to the GPU buffer only when `instancer_revision` changes.
- The shadow pass also uses instanced drawing (1 draw). `instancer_revision` is folded into the core shadow hash.
- LOD is selected by `build_frame` from camera distance. Shadows use the top LOD.

### 11.12 Sprite / Point / Line (M3)

- Sprites are billboarded with camera right/up (6 vertices). Points use `gl_PointSize` / `[[point_size]]`. Lines are 1px wide (1px regardless of GL lineWidth limits).
- All are merged into the transparent pass with no depth write. The selection-line shader is generalized and reused (line2).

### 11.13 Particle (M3)

- In-engine CPU simulation (fixed step, xorshift). The host draws them as points (no shadow, blending, no depth write).

### 11.14 Render Target and Post (M3)

- RT supports RGBA8 / RGBA16F / RGBA32F color and D24S8 / D32F depth with an MSAA sample count (engine / API / `.bscene`; M7). Host-side RT drawing (camera→RT binding and MSAA resolve) is implemented on all three hosts (M7). When the active camera is bound to an RT the scene renders into it; the resolved RT feeds the post chain, or is presented to the default target when post is inactive.
- Up to 8 post steps. tonemap / bloom / fxaa / vignette are composited via full-screen passes. With post enabled the scene outputs linear (`u_linear_out=1`), and the composite stage applies tone map + gamma + dither.
- Metal post flips UV Y when sampling because its texture origin is top-left.

### 11.15 Animation (M4)

- The host calls `bs_anim_update(dt)` in the frame loop (after the physics step). Tests / parity fix time via `bs_anim_set_time` + `bs_anim_update(0)`.
- `anim_revision` / `skin_revision` / `morph_revision` are folded into the core shadow hash (all three hosts). During playback shadows are re-rendered each frame; while stopped the cache hits.

### 11.16 Skinning (M4)

- The engine computes the palette via `bs_skin_palette`; the host uploads it as RGBA32F (jointCount×4 × 1, NEAREST) per revision. The vertex shader composites 4 weights via `texelFetch` (`read` on Metal).
- Skin vertex attributes are joints u16×4 (integer attributes) + weights f32×4. WebGL2 / GL use a skin VAO; the non-skin VAO keeps attributes 5/6 always enabled with a dummy buffer (divisor 1). Metal adds attributes 5/6 to the vertex descriptor and binds a dummy buffer when non-skinned.
- The shadow pass skins with the same palette / attributes. Palette / morph samplers bind a safe texture even when unused (avoiding WebGL2 framebuffer feedback loops).

### 11.17 Morph Target (M4)

- The host uploads RGBA32F per mesh (vcount × targets×2; row t*2 = position delta, t*2+1 = normal delta) and texelFetches via `gl_VertexID` / `vertex_id`. Weights are passed as the entity's 8 f32 uniforms. The shadow pass likewise.

### 11.18 Texture Sampler (M5)

- Web / GL map the codes from `bs_texture_sampler_info` to GL enums and apply them via `texParameteri` equivalents.
- Metal creates an `MTLSamplerState` per texture; the main pass binds the 5 maps to samplers 0..4, and the shadow pass binds the albedo sampler to sampler 0. MSL `main_fragment` / `shadow_fragment` use argument samplers rather than constexpr.
- Textures without a specified sampler use the default (repeat / linear / linear_mip_linear).

## 12. Shader Specification

- GLSL and MSL correspond in function decomposition, variable names, constant values, and computation order.
- Common constants: no restitution, specular minimum 0.04, roughness floor 0.04, diffuse pi division, ACES coefficients (2.51, 0.03, 2.43, 0.59, 0.14), dither coefficients.
- Light limits: directional 4, point 8, spot 8, hemisphere 2, shadow slots 2.
- Shadow PCF: 3×3 taps at `(texel_x, texel_y)` spacing; `stored_depth + depth_bias < z` is judged shadow. The helper `eval_shadow(slot, world_pos, N)` returns `shadow` per §11.2 rules, or 1 if the slot is invalid.
- Spot cone is `t = clamp((c - outer) / max(inner - outer, 1e-5), 0, 1)`, `cone = t * t * (3 - 2 * t)`. `inner`/`outer` are cosine values.
- Dither `pixel_coord` is the lower-left-origin pixel center. GLSL and MSL produce the same value.
- `N·L`, `N·V`, `V·H` are `clamp(..., 0, 1)` before use. The specular denominator includes `+ 1e-4` to prevent division by zero.
- Double-sided correction: GLSL `if (!gl_FrontFacing) N = -N;`, MSL `if (!in.front_facing) N = -N;`. Normal correction is applied to the world normal.
- M2 fragment processing order: display modes 1-3 early-return with the same equations as M1 (ignoring maps/flags). Then flags determine MASK / BLEND / UNLIT; UV transform (`uv * scale + offset`), vertex color, and albedo map are multiplied and alpha clamped to [0,1]. MASK discards when `alpha < alphaCutoff`. Output alpha is alpha when BLEND and not MASK, else 1.
- Unlit (flags UNLIT or kind 3) performs no lighting and returns `apply_fog(base_color)` tone-mapped.
- PBR: the metalRough map multiplies B=metallic, G=roughness as factors. The occlusion map interpolates R toward 1 by `occlusionStrength` and multiplies only ambient (IBL or hemisphere ambient), not hemisphere lights. The normal map applies only to kind 0; the tangent is `a_tangent.xyz` transformed by the normal matrix and orthogonalized against N, with `a_tangent.w` determining the bitangent sign. `normalScale` multiplies nt.xy.
- emissive is `emissiveColor * emissiveStrength`. For kind 0 with MAP_EMISSIVE, the map's rgb is additionally multiplied.
- IBL: when `env_active > 0`, diffuse samples the environment cube by N at lod 5, specular by reflection vector R at lod `rough * 5`, and the BRDF LUT is looked up by `(ndv, rough)` for the GGX split-sum approximation. Without env it falls back to the M1 hemisphere ambient.
- Fog: applied in linear space before tone mapping. Linear is `clamp((far - dist) / max(far - near, 1e-5), 0, 1)`; exp2 is `exp(-(density * dist)^2)`, interpolating with the fog color. The sky uses the fog color itself for linear fog, and interpolates by `density * fog_far` for exp2.
- Skybox: for bg_mode 2, a ray is generated from camera forward / fov / aspect and the environment cube sampled at lod 0 (orthographic camera uses constant forward). bg_mode 1 is solid (linear); 0 is the M1 procedural sky.
- Normal matrix: the inverse transpose of the model matrix's upper-left 3×3 is computed on the CPU by both web and native hosts and passed to the shader (GLSL `uniform mat3`, MSL `float3x3`). The vertex shader uses `normal_world = normalize(normal_matrix * normal)`. `mat3(model)` is not used directly, so normals are correct under negative or non-uniform scale.
- The vertex shader computes `world = model * vec4(position, 1)`, `gl_Position = view_proj * world`, and passes world position, world normal, and UV to the fragment. View-projection uses frame header `[32..47]` (§6.5.1) directly.
- The sky shader generates 3 full-screen vertices in the vertex shader and draws without a geometry buffer.
- The vertex shader passes the world tangent (`normal_matrix * a_tangent.xyz`, not normalized), tangent sign, and vertex color to the fragment.
- Metal `MainInstanceUniforms` stays 64 bytes (`u_material_t.z` holds the material-table index). The material table is passed in a separate buffer (index 2), and the fragment reads 64 words. `MainFrameUniforms` is 1456 bytes (adding fog / fog_color / env).

## 13. Asset Formats

### 13.1 `.bmat`

```json
{
  "format": "bloodstone.material",
  "version": 2,
  "name": "brass",
  "kind": "pbr",
  "baseColor": [0.72, 0.45, 0.12, 1.0],
  "metallic": 0.95,
  "roughness": 0.28,
  "emissive": [0.0, 0.0, 0.0],
  "emissiveStrength": 0.0,
  "params": [0.0, 0.0, 0.0, 0.0],
  "maps": { "albedo": 0, "metalRough": 0, "normal": 0, "occlusion": 0, "emissive": 0 },
  "alphaMode": "OPAQUE",
  "alphaCutoff": 0.5,
  "doubleSided": true,
  "vertexColors": false,
  "normalScale": 1.0,
  "occlusionStrength": 1.0,
  "uvTransform": [0.0, 0.0, 1.0, 1.0]
}
```

- If `format` is not `"bloodstone.material"`, `BS_ERR_FORMAT`. `version` accepts 1, 2, and 3; saving is always 3. v3 adds an optional `uvRotationMatrix` [R00,R01,R10,R11] (omitted when identity).
- Required: `name`, `kind`. Defaults when omitted: `baseColor` [1,1,1,1], `metallic` 0, `roughness` 0.5, `emissive` [0,0,0], `emissiveStrength` 0, `params` [0,0,0,0], `maps` all 0, `alphaMode` "OPAQUE", `alphaCutoff` 0.5, `doubleSided` true, `vertexColors` false, `normalScale` 1, `occlusionStrength` 1, `uvTransform` [0,0,1,1].
- `kind` is one of `"pbr"`, `"grid"`, `"plasma"`, `"basic"`. Else `BS_ERR_UNSUPPORTED`.
- `alphaMode` is `"OPAQUE"` / `"MASK"` / `"BLEND"`. `maps` values are texture ids (0 = none). When loading v1 these are filled with defaults.
- `baseColor` is 4 elements, `emissive` 3, `params` 4. Wrong length is `BS_ERR_FORMAT`.
- Unknown keys are ignored. Nesting depth is up to 8.
- On export all keys above are always written, with numbers at a precision that round-trips f32.

`params` per `kind`:

| kind | params[0] | params[1] | params[2] | params[3] |
| --- | --- | --- | --- | --- |
| pbr | unused | unused | unused | unused |
| grid | cell size (m) | line strength | major line strength | fade distance (m) |
| plasma | speed | spatial scale | rim exponent | pulse depth |
| basic | unused | unused | unused | unused |

### 13.2 `.bscene`

Top-level example (v3; v1/v2 also loadable):

```json
{
  "format": "bloodstone.scene",
  "version": 3,
  "time": 0.0,
  "gravity": [0.0, -12.0, 0.0],
  "restitutionScale": 1.0,
  "camera": {
    "target": [0.0, 1.6, 0.0],
    "yaw": 0.65,
    "pitch": 0.42,
    "distance": 13.5,
    "fovY": 0.785398,
    "near": 0.1,
    "far": 120.0,
    "auto": true
  },
  "cameras": [
    {
      "kind": "orbit",
      "layer": 65535,
      "target": [0.0, 1.6, 0.0],
      "position": [7.46, 7.11, 9.81],
      "yaw": 0.65,
      "pitch": 0.42,
      "distance": 13.5,
      "fovY": 0.785398,
      "near": 0.1,
      "far": 120.0,
      "orthoHeight": 16.0,
      "auto": true,
      "active": true
    },
    {
      "kind": "orthographic",
      "layer": 1,
      "target": [0.0, 1.0, 0.0],
      "position": [10.0, 8.0, 10.0],
      "yaw": 0.0,
      "pitch": 0.0,
      "distance": 0.0,
      "fovY": 0.785398,
      "near": 0.1,
      "far": 120.0,
      "orthoHeight": 12.0,
      "auto": false,
      "active": false
    }
  ],
  "pulse": {
    "enabled": true,
    "light": 1,
    "baseIntensity": 5.0,
    "depth": 0.35,
    "speed": 2.8
  },
  "materials": [
    {
      "name": "floor",
      "kind": "grid",
      "baseColor": [0.035, 0.040, 0.050, 1.0],
      "metallic": 0.0,
      "roughness": 0.75,
      "emissive": [0.10, 0.42, 0.50],
      "emissiveStrength": 1.0,
      "params": [1.5, 1.0, 1.0, 18.0]
    },
    {
      "name": "brass",
      "kind": "pbr",
      "baseColor": [0.72, 0.45, 0.12, 1.0],
      "metallic": 0.95,
      "roughness": 0.28,
      "emissive": [0.0, 0.0, 0.0],
      "emissiveStrength": 0.0,
      "params": [0.0, 0.0, 0.0, 0.0]
    }
  ],
  "meshes": [
    { "name": "plane", "vertices": "<base64>", "indices": "<base64>" },
    { "name": "sphere", "vertices": "<base64>", "indices": "<base64>" },
    { "name": "box", "vertices": "<base64>", "indices": "<base64>" }
  ],
  "lights": [
    {
      "kind": "directional",
      "direction": [-0.45, 0.80, 0.40],
      "color": [1.0, 0.94, 0.86],
      "intensity": 3.2,
      "range": 0.0,
      "castsShadow": true,
      "layer": 65535,
      "innerCos": 0.5,
      "outerCos": 0.7
    },
    {
      "kind": "point",
      "position": [0.0, 2.4, 0.0],
      "color": [0.40, 0.75, 1.0],
      "intensity": 5.0,
      "range": 14.0,
      "castsShadow": false,
      "layer": 65535,
      "innerCos": 0.5,
      "outerCos": 0.7
    }
  ],
  "entities": [
    {
      "name": "Floor",
      "visible": true,
      "castShadow": false,
      "position": [0.0, 0.0, 0.0],
      "rotation": [0.0, 0.0, 0.0, 1.0],
      "scale": [25.0, 1.0, 25.0],
      "layer": 1,
      "parent": -1,
      "mesh": 0,
      "material": 0,
      "body": {
        "kind": "static",
        "shape": "plane",
        "radius": 0.0,
        "halfExtents": [25.0, 0.5, 25.0],
        "mass": 0.0,
        "restitution": 0.0,
        "friction": 0.5,
        "linearDamping": 0.0,
        "angularDamping": 0.0,
        "angularVelocity": [0.0, 0.0, 0.0]
      }
    },
    {
      "name": "Turntable",
      "visible": true,
      "castShadow": false,
      "position": [0.0, 1.0, 0.0],
      "rotation": [0.0, 0.0, 0.0, 1.0],
      "scale": [1.0, 1.0, 1.0],
      "layer": 1,
      "parent": -1,
      "group": true
    },
    {
      "name": "Cube",
      "visible": true,
      "castShadow": true,
      "position": [1.0, 0.0, 0.0],
      "rotation": [0.0, 0.0, 0.0, 1.0],
      "scale": [1.0, 1.0, 1.0],
      "layer": 1,
      "parent": 1,
      "mesh": 2,
      "material": 1
    },
    {
      "name": "Sphere 01",
      "visible": true,
      "castShadow": true,
      "position": [0.0, 4.0, 0.0],
      "rotation": [0.0, 0.0, 0.0, 1.0],
      "scale": [1.0, 1.0, 1.0],
      "layer": 1,
      "parent": -1,
      "mesh": 1,
      "material": 1,
      "body": {
        "kind": "dynamic",
        "shape": "sphere",
        "radius": 0.5,
        "halfExtents": [0.5, 0.5, 0.5],
        "mass": 1.2,
        "restitution": 0.55,
        "friction": 0.35,
        "linearDamping": 0.02,
        "angularDamping": 0.05,
        "angularVelocity": [0.0, 0.0, 0.0]
      }
    }
  ]
}
```

- `format` is `"bloodstone.scene"`. `version` accepts 1-10 (and omitted); saving is always 10. v10 adds the material `physical` array (spec words 32..56). v8 stores CUBICSPLINE clip keys as 13 words/key (time, in-tangent, value, out-tangent). v7 adds render-target `format` (0 RGBA8 / 1 RGBA16F / 2 RGBA32F) and `depth` (0 D24S8 / 1 D32F). v6 adds texture `sampler` (wrapS / wrapT / mag / min codes). v4 adds `instancers` / `lods` / `sprites` / `points` / `lines` / `particles` / `rendertargets` / `cameraTargets` / `post` and entity `lod`. v5 adds `clips` / `players` / `skins`, mesh `skin` / `morphs`, and entity `morphWeights`. The difference between v1 and v2 is only how the camera is written; both fields are read by the same parser. v3 adds `textures` and `environment`. A format mismatch is `BS_ERR_FORMAT`; a version outside 1-10 is `BS_ERR_VERSION`.
- `textures` is an array of `{ id, width, height, srgb, pixels }`. `pixels` is level-0 RGBA8 written as base64 (`null` means no pixels). ids are ascending and unique. On load, slots are allocated via `texture_create_slot`, pixels decoded, and mips regenerated. Beyond arena capacity (16 MiB) is `BS_ERR_CAPACITY`.
- `environment` is `{ active, background: { mode, color }, fog: { mode, color, density, near, far }, cubes: [{ slot, faces }] }`. `faces` is 6 faces × 64×64 linear RGBA8 concatenated as base64 (`null` means that cube is not restored). After loading, `env_set_active` / `env_set_background` / `fog_set` are applied.
- References use array indices. `entities[].mesh` is an index into `meshes`; `entities[].material` into `materials`. Out of range is `BS_ERR_RANGE`.
- Defaults when omitted: `time` 0, `gravity` [0,-9.81,0], `restitutionScale` 1 (clamped to [0,2]), no `camera`/`cameras` (one default orbit camera), `pulse` disabled, `materials`/`meshes`/`lights`/`entities` empty arrays.
- Cameras:
  - The v2 `cameras` array determines the camera pool. An empty array means one orbit camera from `camera_defaults`. The last element with `active` true becomes active; if none, the first. More than `MAX_CAMERAS` elements is `BS_ERR_CAPACITY`.
  - Element fields and defaults: `kind` (`"orbit"` / `"perspective"` / `"orthographic"`, default `"perspective"`, else `BS_ERR_UNSUPPORTED`), `layer` (default `LAYER_ALL`, 0 normalized to `LAYER_ALL`), `target` ([0,0,1.6]), `position` ([6,3,6]), `yaw` (0.65), `pitch` (0.42), `distance` (13.5), `fovY` (0.785398), `near` (0.1), `far` (120), `orthoHeight` (16), `auto` (false), `active` (false).
  - `orbit` sets `target`/`yaw`/`pitch`/`distance`/`fovY`/`near`/`far`/`auto` directly (`position` and `orthoHeight` unused). `perspective`/`orthographic` validate under the same rules as `bs_camera_set_transform` (invalid values `BS_ERR_RANGE`) and set `position`/`target`/`fovY`/`near`/`far`/`orthoHeight`.
  - The v1 `camera` object is a backward-compatibility field setting the active camera's orbit fields (`target`/`yaw`/`pitch`/`distance`/`fovY`/`near`/`far`/`auto`); in files without `cameras` it is the only camera specification. On load, target is clamped to ±1000, pitch to [-1.5,1.5], distance to [0.1,1000], fovY to [0.05,3.0], near to [0.001,100.0], far to [near+0.001, 10000].
  - Saving writes both `camera` and `cameras`. `camera` holds the active camera's orbit fields (its values regardless of kind); `cameras` writes all used cameras in slot order. `cameras[].position` holds the `cam_slot_eye` value (for orbit, the computed eye position).
- Lights:
  - `kind` is required and one of `"directional"`, `"point"`, `"spot"`, `"hemisphere"`. Else `BS_ERR_UNSUPPORTED`.
  - Defaults when omitted: `color` [1,1,1], `intensity` 1.0, `range` 10.0 (point/spot), `castsShadow` false, `layer` 0 (`LAYER_ALL`), `direction` [0,1,0], `position` [0,0,0], `spotDirection` [0,-1,0], `groundColor` [0.25,0.25,0.25], `innerCos` 0.5, `outerCos` 0.7.
  - Values are normalized/clamped by the same `light_prepare` as `bs_light_add` (e.g. point/spot with `range <= 0` is `BS_ERR_RANGE`). Exceeding the per-kind total limit (§6.4.7) is `BS_ERR_CAPACITY`.
- Entities:
  - Defaults when omitted: `name` is `Entity N` (N is 1-based save order), `visible` true, `castShadow` true, `position` [0,0,0], `rotation` [0,0,0,1] (normalized for saving), `scale` [1,1,1], `layer` 1, `parent` -1.
  - If `group` is true, or both `mesh` and `material` are absent, it is a Group entity (no mesh, `castShadow` forced false). If only one of `mesh`/`material` is present, `BS_ERR_FORMAT`.
  - `parent` is a save-order index (-1 is root). Parents are set after all entities are created, so forward references load. Self, cycle, or chains beyond 64 levels are `BS_ERR_STATE`; out of range is `BS_ERR_RANGE`. An entity with a parent having a `body` is `BS_ERR_STATE`.
  - `body` has the same fields as the 16-word body spec of §6.4.6 (`kind`, `shape`, `radius`, `halfExtents`, `mass`, `restitution`, `friction`, `linearDamping`, `angularDamping`, `angularVelocity`).
- Inactive entities and bodies are not saved. Lights are also compacted excluding inactive ones, and `pulse.light` is converted to an index into the saved light array (-1 if no target). Meshes and materials are all saved regardless of use.
- After loading, `bs_scene_load` sets the paused state and zeroes `accumulator`. Display mode returns to 0. Time `time` restores the saved value. If pulse is enabled with a target light, that light's intensity is recomputed from the loaded time and `baseIntensity`, `depth`, `speed`.
- Saving produces single-line JSON with minimal whitespace and no trailing newline. Key order is `format`, `version`, `time`, `gravity`, `restitutionScale`, `camera`, `cameras`, `pulse`, `materials`, `meshes`, `lights`, `entities`. Entity `parent` is converted to a post-save order index.
- The save-buffer and load-input limit is 8388608 bytes (`MAX_SCENE_BYTES`). Load input beyond the limit, and a save buffer at or above the limit, are `BS_ERR_CAPACITY`.

### 13.3 glTF (GLB) Import

Supported glTF 2.0 scope:

- Container: GLB only. Header is magic `glTF`, version 2, total length. Chunks are JSON (`0x4E4F534A`) and BIN (`0x004E4942`). The JSON chunk comes first. Unknown chunks are skipped.
- Buffers: `buffers` is only buffer 0 of the BIN chunk. Buffers with `uri`, or multiple buffers, are `BS_ERR_UNSUPPORTED`.
- Buffer views: `byteOffset`, `byteLength`, `byteStride` (tightly packed when omitted). Ranges must fit within the BIN chunk.
- Accessors: `componentType` is FLOAT (5126), UNSIGNED_BYTE (5121), UNSIGNED_SHORT (5123), UNSIGNED_INT (5125). `type` is SCALAR, VEC2, VEC3. `byteOffset` is honored; accessors with `normalized` true are `BS_ERR_UNSUPPORTED`. Sparse accessors are `BS_ERR_UNSUPPORTED`.
- Primitives: `mode` is omitted or 4 (TRIANGLES) only. Else `BS_ERR_UNSUPPORTED`. `attributes.POSITION` is required. `NORMAL`, `TEXCOORD_0`, `indices`, `material` are optional. Other attributes are ignored.
- Indices: types UNSIGNED_BYTE, UNSIGNED_SHORT, UNSIGNED_INT. Values must be below the vertex count. Without indices they are generated from 0 in order. Index count is a multiple of 3; vertex count without indices is also a multiple of 3.
- Normals: normalized when provided. For zero vectors or when absent, area-weighted vertex normals are computed from the primitive's triangles. If still zero after computation, (0,1,0).
- Materials: `pbrMetallicRoughness.baseColorFactor` (default [1,1,1,1]), `metallicFactor` (default 1), `roughnessFactor` (default 1), `emissiveFactor` (default [0,0,0]), `extensions.KHR_materials_emissive_strength.emissiveStrength` (default 1). Image textures and texture wiring are ignored. Material name is `name`, else `Material N`. A primitive without a material gets one `glTF Default` material created at first need.
- Nodes: traversed depth-first from the scene's `scenes[scene].nodes` (`scene` defaults to 0). Child nodes follow `children` array order. If `matrix` is present it is a 16-element column-major matrix; otherwise the parent transform is computed from `translation`, `rotation` (xyzw), `scale`. The matrix is decomposed to TRS. A negative determinant is represented by negating X scale (mirror).
- Entities: node parent-child is preserved as entity parent-child. The transform is the node's local TRS relative to its parent (`translation`, `rotation`, `scale`, or decomposed `matrix`). A normal mesh node has a mesh; a Group node has no mesh and bundles children. No bodies are created.
- Names and return value: entity name is the node name (else `Node N`, N 0-based); mesh name is `node name:primitive number`. Both are truncated at a UTF-8 boundary if beyond 64 bytes (`MAX_NAME_BYTES`). `bs_gltf_import` returns the number of added entities (Groups plus primitives).
- Capacity: required amounts are computed before adding; if any of vertices, indices, meshes, materials, entities is insufficient, `BS_ERR_CAPACITY`. On failure all added entities, meshes, materials, vertices, indices are rolled back.
- Limits: JSON nesting 64 levels, node depth 64, vertices per mesh `MAX_VERTICES`. Without a BIN chunk it is treated as an empty buffer.

#### 13.3.1 Implementation Decisions

- Error-code mapping: broken GLB, invalid references, index/vertex counts not a multiple of 3, and `mode`-related inconsistencies are `BS_ERR_FORMAT`. GLB version other than 2 is `BS_ERR_VERSION`. Buffers with `uri`, multiple buffers, `bufferView.buffer` other than 0, `normalized: true`, sparse, `mode` other than triangles, unsupported `componentType`/`type`, and references without `buffers` itself are `BS_ERR_UNSUPPORTED`. Table-limit or engine-capacity overflow is `BS_ERR_CAPACITY`. NaN or infinity in vertex/normal binary values is `BS_ERR_RANGE`.
- Table limits: bufferView 256, accessor 512, mesh 64, node 256, primitives per mesh 64. Overflow is `BS_ERR_CAPACITY`.
- GLB total length must match the file length. Chunks must not cross boundaries. The first chunk is JSON; a duplicate JSON chunk is `BS_ERR_FORMAT`. The BIN chunk may be omitted. Whitespace after the JSON object is allowed.
- Node depth counts root as 0. Multiple arrivals at the same node and cycles are `BS_ERR_FORMAT`. Specifying both `matrix` and TRS is `BS_ERR_FORMAT`. `scene` defaults to 0.
- Accessors without `bufferView` are read as zero-filled. `byteStride` is 4 to 252 and at least the element size. `byteStride` is honored even for index accessors. The end computed from `byteOffset` and `count` must fit in the `bufferView` (`count == 0` requires `byteOffset <= byteLength`).
- Attribute validation: POSITION and NORMAL are VEC3, TEXCOORD_0 is VEC2. Indices are SCALAR and not FLOAT. Vertex count is 1 or more. Without indices the vertex count is a multiple of 3. An index count of 0 is allowed (a multiple of 3). Index values are below the vertex count.
- Default-name number N is 0-based (`Node N`, `Material N`, primitive number). Material and node names are decoded up to 256 bytes and truncated to 64 bytes at a UTF-8 boundary. `glTF Default` reuses an existing same-name material if present.
- Node-to-entity conversion:
  - A node with a mesh whose mesh has 1 primitive: the node itself becomes a mesh entity, with the parent node's entity set as parent via `entity_set_parent`. Local TRS, name is the node name, `visible` and `castShadow` true. Mesh name is `node name:0`.
  - A node without a mesh: a Group entity (`entity_add_group`, `visible` 1, `castShadow` 0) is created with the node's local TRS, and child node entities are attached under that Group.
  - A node with 2 or more primitives: a Group entity with the node's local TRS is created, and per primitive a child mesh entity with identity TRS is created under the Group. Child names are `node name:primitive number`, and mesh names likewise.
  - Root node entities have no parent.

- Materials are imported once per glTF material number at first use. Unused materials are not added. Named-material specs are normalized by `mat_prepare`.
- Primitive validation and counting (pass A) happen before applying; material JSON is also validated in pass A. After checking engine capacity, applying (pass C) runs, rolling back to a snapshot on failure.
- Top-level sections do not depend on their order of appearance in the JSON. First all keys are scanned to record each array's position and count, then parsing proceeds in dependency order buffers → bufferViews → accessors → meshes → nodes → scenes. Duplicate keys per section are `BS_ERR_FORMAT`. The `scene` value is read during the scan.

#### 13.3.2 FBX / USD host loaders (M16)

FBX and USD files are decoded **host-side** into an in-memory GLB and imported through the existing glTF ABI (`bs_gltf_import`). The engine adds no exports and no format versions (ABI 18 / SCENE 13 unchanged). Without an injected decoder the host import returns `BS_ERR_UNSUPPORTED` (Draco pattern). Plain mode routes `?scene=` by extension: `.fbx` → FBX, `.glb` / `.gltf` → glTF, `.usd` / `.usda` / `.usdc` → USD, otherwise `.bscene`.

- **FBX**: ufbx (MIT, single-file C99) vendored at `native/fbx_decode/`, exports `bsf_open/mesh_count/mesh_info/mesh_data/close` + `bs_alloc/bs_reset/memory`; `build_wasm.sh` produces the import-free `dist/fbx_decode.wasm`. ufbx computes in double and all f64→f32 casts happen at the boundary, so wasm and native decode bit-identically. Covered: geometry (64-byte Vtx: pos3/nrm3/uv2/tangent4/color4), node hierarchy with evaluated local TRS, PBR materials with Lambert/Phong fallbacks, embedded/referenced textures (names surfaced, no fetch), skin deformers (clusters → JOINTS_0/WEIGHTS_0 + IBMs), LINEAR/CUBIC animation stacks. Unsupported by design: blend shapes / morphs, dual-quaternion skinning, per-face material splitting of skinned meshes, lights / cameras / constraints.
- **USD**: `web/usd_decode.js` is a pure-JS reader for Pixar crate `.usdc` 0.4.0-0.8.0 (LZ4 structural sections, intcode index arrays, compressed int/float arrays, u64 sizes) and ASCII `.usda`. Covered: Xform (+TimeSamples), Mesh (triangulated, normals, `primvars:st`), UsdPreviewSurface (+connected textures), material:binding, skel:rootJoint skinning. Unsupported by design: USDZ, composition arcs (references / subLayers / payloads / variants / inherits / specializes), SkelAnimation evaluation, subdivision, non-LINEAR splines, UV transform inputs, external texture loading, upAxis conversion, light schemas.
- **Gate**: `tests/parity.py` renders one asset imported via all four loaders (`tests/fixtures/usd/cross.glb/fbx/usda/usdc`) through the WebGL2 host and compares lit screenshots against the GLB reference (§11.9 thresholds).

### 13.4 JSON Foundation

- The engine uses an allocation-free cursor-based JSON reader and writer.
- Supported: objects, arrays, strings (`\"`, `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t`, `\uXXXX` converted to UTF-8), numbers (integer, decimal, exponent), `true`, `false`, `null`.
- Duplicate object keys are `BS_ERR_FORMAT`. Array/object nesting is 32 levels for scenes and materials, 64 for glTF.
- Unknown keys are skipped and ignored.
- Number ranges must be finite. NaN and infinity are not allowed.
- Written `f32` uses up to 9 significant decimal digits, with exponent notation when needed. Reading back must match the original `f32` bit-for-bit.

## 14. Editor UI

### 14.1 Screen Layout

- All text shown on screen (buttons, labels, notifications, errors, `aria-label`, `title`) is English. HTML uses `<html lang="en">`; apart from Japanese code comments and Japanese-facing documentation, no user-visible string contains Japanese.
- Top bar (48px high): left has the "BLOODSTONE" wordmark and status, center has playback controls, right has display-mode switching (4 buttons: `Lighting` / `Albedo` / `Normal` / `Shadow`), editor toggle (`Editor`), and new/load/save (`New` / `Load` / `Save`).
- Showcase view: the top bar keeps only brand, playback controls, display mode, and editor toggle. Bottom center shows the control hint `Left drag: orbit · Right drag / Shift + drag: pan · Wheel: zoom · Space: play / pause · 1–4: display mode`.
- Editor view: left panel (260px wide, heading `Scene`, count `N items`), center 3D view, right panel (320px wide, heading `Inspector`).
- Bottom status bar (24px high): FPS, p95 (95th-percentile frame time over the last 300 frames, ms, in ` · p95 <value> ms` form), `Entities <N>`, `Bodies <N>`, `Substeps <N>`, backend name (`WebGL2`), run state (`Running` / `Paused`). FPS is the average over the last 300 frames. Values update every 200ms.
- Below 900px the left/right panels become overlay drawers, and the top bar adds `Scene` / `Inspector` buttons (`aria-label` `Open scene list` / `Open inspector`, `title` `Scene list` / `Inspector`). Must not break down to 360px width. Below 520px buttons become icon-only, with names shown via `aria-label` and `title`. Closed drawers are placed off-screen but must not cause horizontal scrolling. Below 520px the status bar hides p95, body count, and substeps, keeping FPS, entity count, backend name, and run state.

### 14.2 Playback Controls and Shortcuts

- Play/pause button, step button (`Step`), reset button (`Reset`), auto-orbit toggle (`Auto-orbit`).
- Run state is shown by both text (`Running` / `Paused`) and icon (Pause, Play). The play button's `aria-label` is `Running (press to pause)` while running and `Paused (press to play)` while paused; `title` is `Pause (Space)` while running and `Play (Space)` while paused.
- Space: play/pause. `.`: step. R: reset. A: auto-orbit. 1-4: display mode. Esc: deselect. Delete or Backspace: delete the selected entity (editor only).
- Shortcuts are disabled while an input, textarea, select, or color input is focused.
- Reset performs only a physics reset; the camera is not moved.
- Undo/redo: a scene snapshot stack (limit 128, identical operations coalesced within a 1-second window), via Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y and toolbar buttons. Gizmo operations are recorded as one undo entry.

### 14.3 Scene List

- Active entities are listed flat in index order. Parent-child does not change the order; a left indent of `min(depth, 6) × 10px` is added per ancestor-chain depth (up to 64 levels) (`padding-left` is `2 + indent` px when indent is greater than 0).
- Each row has a visibility toggle button (Eye / EyeOff, `aria-label` `Hide <name>` / `Show <name>`, `title` `Hide` / `Show`), name, and delete button (Trash2, `aria-label` `Delete <name>`, `title` `Delete`). Group rows without a mesh place a marker (`row-mark`, `title` `Group`, 13px folder icon, `aria-hidden="true"`) between the visibility toggle and name, and carry the `entity-row-group` class and `data-group="true"`. The selected row shows the `selected` class and a 2px accent-color left border. The visibility toggle's `aria-pressed` and label reflect the same state as the inspector's `Visible` checkbox.
- Clicking a row selects it and updates the inspector. 3D-view click selection uses the same state.
- `Add` menu (button `title` `Add entity`, with `aria-haspopup="menu"` and `aria-expanded`): `Sphere`, `Box`, `Plane`, `Torus` (`bs_scene_spawn_primitive`) and `Group` (`bs_entity_add_group`, a root node without a mesh). Closes on Esc or a pointer press outside the menu. After adding a primitive, that entity is selected and `<name> added.` is notified. After adding a group, that entity is selected and `Group added.` is notified.
- `Import glTF` button (`title` `Import glTF (.glb)`): picks a `.glb` and calls `bs_gltf_import`. On success the list is re-fetched and `Added <N> entities from glTF.` is notified (`N` is the added entity count including groups).
- Deletion deselects, notifies `Entity deleted.`, and re-fetches the list.
- The scene list scrolls at the bottom and does not exceed its height even with 256 items.
- With no selection, `No entities.` is shown.

### 14.4 Inspector

The following can be edited for the selected entity. Section order is Name, Transform, Hierarchy, Display, (with mesh: Rendering, Material, Physics / without mesh: Group), then Simulation, Cameras, Lights regardless of selection. Value changes are batched to the ABI each frame.

- **Name**: text input (`maxlength="64"`; beyond 64 UTF-8 bytes is truncated core-side). Confirmed on Enter or focus-out. Empty (or whitespace-only) is not allowed; it reverts to the original name and notifies `Name cannot be empty.`. After confirmation the scene list is updated.
- **Transform**: Position XYZ (numeric, unit m, step 0.05), Rotation XYZ (degrees, step 1, range -180..180) with a selectable Euler order (XYZ / XZY / YXZ / YZX / ZXY / ZYX), Scale XYZ (numeric, step 0.05, min 0.01). Degree/quaternion conversion is done UI-side. A 3D gizmo (translate / rotate / scale, axis-constrained drag) is also available in the viewport.
- **Hierarchy**:
  - `Parent` select (`insp-parent`): first `None (root)` (value -1), then all active entities except the selected entity itself and its descendants, in index order. Groups are annotated `<name> (group)`. A change calls `bs_entity_set_parent`; on failure it reverts and notifies an error. On success the list and inspector update and `Parent updated.` is notified.
  - `Layer` numeric input (`insp-layer`, 1-65535, step 1, `aria-label` `Layer (1 to 65535)`, unit display `bit mask (1–65535)`): out of range or non-numeric reverts and notifies `Layer must be between 1 and 65535.`. A change calls `bs_entity_set_layer`.
- **Display**: `Visible` checkbox. Entities with a mesh also show a `Cast shadow` checkbox; entities without a mesh do not.
- **Rendering** (with mesh): shows the mesh kind `Mesh type` (read-only, `Plane` / `Box` / `Sphere` / `Torus` / `Other (<N> vertices)`). `Material` select dropdown. Material `Duplicate` button (`title` `Duplicate and assign the material`, creates a copy of the `base` name and assigns it to the selected entity), `Export` button (`title` `Export the material as .bmat`, downloads `.bmat`), `Import` button (`title` `Import a material from .bmat`, loads `.bmat` and replaces the selected entity's material).
- **Material** (with mesh): under a heading `Material (PBR)` / `Material (Grid)` / `Material (Plasma)` per kind, shows the following.
  - Common: `Base color` (color picker and sRGB hex text), `Metallic` (0-1), `Roughness` (0-1), `Emissive color`, `Emissive strength` (0-16).
  - grid: `Cell size` (0.1-10), `Line strength` (0-4), `Major line strength` (0-4), `Fade distance` (1-60).
  - plasma: `Speed` (0-6), `Spatial scale` (0.1-8), `Rim exponent` (0.5-6), `Pulse depth` (0-1).
  - When the material has an albedo map, a sampler UI (Wrap S/T, Mag, Min) edits `bs_texture_set_sampler`.
  - Materials are shared by multiple entities. Edits reflect to all referencing entities.
- **Physics** (with mesh): without a body, shows `This entity has no physics body.` and an `Add physics body` button (`title` `Build a physics body from the mesh shape`). If the mesh shape cannot be determined, notifies `Could not determine a body shape from this mesh.`. Pressing determines the shape from the mesh (sphere primitive → sphere, plane → static plane, else box from bounding box). Size is computed from the current scale; sphere and box are added as dynamic bodies and `Physics body added.` is notified. With a body, edits `Type` (`Dynamic`/`Static`/`Kinematic`; kinematic allows angular-velocity editing), `Mass` (kg, 0.01-1000), `Restitution` (0-1), `Friction` (0-2), `Linear damping` (0-10), `Angular damping` (0-10), `Angular velocity` (rad/s), and shows a `Remove physics body` button (`title` `Remove the physics body`, notification `Physics body removed.`). `Shape` and radius/half-lengths (` · radius <value> m` / ` · half extents <value> × <value> × <value> m`) are display-only. Physics-property changes rebuild the body with the current pose as initial pose (velocity is reset). Switching a zero-mass body to dynamic sets mass to 1 before rebuilding. A body on an entity with a parent notifies the `BS_ERR_STATE` from `bs_entity_set_body` as an error.
- **Group** (without mesh): shows a `Group` heading and the note `Group nodes have no mesh. Transforms and visibility apply to child entities.`.
- **Simulation** (shown even without selection): `Gravity Y` (m/s², -30..0), `Restitution scale` (0-1.5), `Time scale` (0-2), `Enable pulse` checkbox.
- **Cameras** (shown even without selection): heading `Cameras (<used slot count>)`. Items in used-slot order; each row is `${kind} #${slot}` (kind `Orbit` / `Perspective` / `Orthographic`), a `Use` button (disabled with `Active` display for the active camera, `title` `Active camera` when active else `Make this the active camera`), and a `Remove` button (disabled when only one camera is in use, `title` `The last camera cannot be removed`, else `Remove this camera`). `Use` calls `bs_camera_set_active` and notifies `Active camera: <kind> #<slot>.`. `Remove` calls `bs_camera_remove` and notifies `Camera removed.` (removing the active camera makes the smallest remaining slot active).
  - When the active camera is orthographic: `Ortho height` slider (`insp-cam-<slot>-ortho`, unit `m (0.5–40)`, 0.5-40, step 0.1, `bs_camera_set_ortho`).
  - When the active camera is perspective: `Field of view` slider (`insp-cam-<slot>-fov`, unit `deg (10–150)`, 10-150, step 1, updates only FOV via `bs_camera_set_transform`).
  - When the active camera is orbit: shows the note `Use the viewport to orbit, pan, and zoom.`.
  - When the active camera is non-orbit and an orbit camera exists: shows a `Match orbit view` button (`btn-cam-match-<slot>`, `title` `Copy the orbit camera position and angles`), copying the orbit camera's eye/target/FOV/near/far/ortho height to the active camera and notifying `Camera matched the orbit view.`.
  - At the bottom, `Add perspective` and `Add orthographic` buttons (`title` `Add a perspective camera` / `Add an orthographic camera`). After adding via `bs_camera_add(kind, 0)`, copies the orbit camera's eye/target/FOV/near/far and current ortho height, makes that camera active, and notifies `Perspective camera added.` / `Orthographic camera added.` (adding beyond 8 slots becomes a `BS_ERR_CAPACITY` error notification).
- **Lights** (shown even without selection): heading `Lights`. Cards in active-slot order; each card has heading `${kind} #${slot}` (kind `Directional` / `Point` / `Spot` / `Hemisphere`) and a `Remove` button (`title` `Remove this light`, `bs_light_remove`, notifies `Light removed.`), a color picker (label `Sky color` for hemisphere, else `Color`), a `Ground color` picker for hemisphere, an `Intensity` slider (directional/hemisphere 0-10 step 0.05, point/spot 0-100 step 0.5, unit display `0–<max>`), and a `Cast shadow` checkbox for directional and spot. Edits rewrite the 24 words of `bs_light_read` and send to `bs_light_set`. With no lights, `No lights.` is shown. At the bottom, `Add spot` (kind 2, position (2.5, 4, 2.5), color (1, 0.95, 0.85), intensity 30, range 14, direction (-2.5, -3, -2.5), inner cos 18°, outer cos 32°, notifies `Spot light added.`) and `Add hemisphere` (kind 3, sky (0.5, 0.65, 0.9), intensity 0.6, ground (0.25, 0.2, 0.15), notifies `Hemisphere light added.`) buttons (`title` `Add a spot light` / `Add a hemisphere light`). Adding beyond the per-kind limit (§6.4.7) becomes a `BS_ERR_CAPACITY` error notification.
- **No selection**: shows `Select an entity` and Simulation, Cameras, Lights.

### 14.5 Material and File Operations

- On startup, first calls `bs_demo_build`, then registers the `.bmat` listed in `materials/index.json` via `bs_material_import`. Same-name entries are overwritten to match the built-in values. Additional materials in `index.json` join the editor's choices. `index.json` format is `{"materials": ["name", ...]}`, each name corresponding to `materials/<name>.bmat`.
- A new scene calls `bs_scene_default`, deselects, and updates the panels.
- Saving downloads the result of `bs_scene_save` as `scene.bscene`. The save format is version 6, including the camera pool, light kinds, hierarchy (`parent`), layers, textures (including samplers), environment/fog/background, and clips/players/skins/morphs (§13.2). When the save result is at or above `MAX_SCENE_BYTES` (8MiB), `bs_scene_save` returns `BS_ERR_CAPACITY` and an error is notified.
- Loading reads a `.bscene`, calls `bs_scene_load`, re-syncs meshes/textures/environment, and updates the list and inspector. `.bscene` versions 1-10 are read by the same parser (§13.2).
- Material export downloads the result of `bs_material_export` as `<name>.bmat`. Import reads a `.bmat`, calls `bs_material_import`, updates the dropdown, and applies it to the selected entity.
- File loading rejects files above 8MiB (`size > 8 * 1024 * 1024`) UI-side (same as core `MAX_SCENE_BYTES`, §13.2). The glTF embedded-image decode buffer is limited to 4MiB. Files at or below 8MiB are accepted and then validated; invalid content produces an error notification. Error notifications do not auto-dismiss. Success notifications disappear after about 4 seconds.
- All failures (capacity, format, load error, WebGL error) are shown in English in the top-center notification area with a close button (`aria-label` `Close notification`, `title` `Close`). Notifications use `role="status"`, errors `role="alert"`.

### 14.6 3D View Operations

- Left drag: orbit (`bs_camera_orbit`).
- Left drag released with movement below 4px: treated as a click, selecting via `bs_pick` (triangle intersection, filtered by the active camera's layer mask, §10.2).
- Right drag or Shift + left drag: pan (`bs_camera_pan`).
- Wheel: zoom (`bs_camera_zoom`). `preventDefault` stops page scrolling.
- Touch: one-finger drag orbits, two-finger pinch zooms, two-finger drag pans. Simultaneous pinch/pan is judged from the two-finger centroid movement and distance change.
- During pointer operations, `bs_camera_tick` receives `input_hold = 1` to stop auto-orbit. After release, auto-orbit resumes if the flag is enabled.
- With an entity selected, the 3D gizmo (translate / rotate / scale) supports axis-constrained dragging via screen-space hit testing and ray projection; pointer events are exclusive with fly/orbit. Each gizmo drag is one undo entry.

### 14.7 Appearance and Accessibility

- Color tokens: background `#0b0d11`, panel `#12151c`, border `#262b36`, body `#e7e9ee`, secondary `#9aa3b2`, accent `#5cc8d8`, danger `#ff6b6b`.
- Font: `system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif` (English text renders with Latin glyphs; a Japanese font is not required). Numbers use `ui-monospace, "SF Mono", monospace`.
- Panels have 8px rounded corners and a 1px border; not translucent. No emojis or gradient decoration.
- Focus is shown with a 2px `#7ad7e6` outline and 2px offset. The focus ring is not removed.
- Icon buttons have `aria-label` and `title`. State is not conveyed by icons alone.
- Sliders and numeric inputs have a corresponding `label` and unit. Changes apply on the `input` event, with numeric validity also checked on `change`.
- Under `prefers-reduced-motion: reduce`, auto-orbit defaults to 0 and UI `transition`/`animation` are disabled. 3D physics advances only when the user presses play.
- Color contrast ensures at least 4.5:1 for secondary text `#9aa3b2` on panel `#12151c`. The accent color is used for borders and selection, not body text.
- For screen readers, the canvas has `aria-label="3D view"` and the status bar `aria-live="polite"`.

## 15. Native Viewer

### 15.1 Window and HUD

- Window title `Bloodstone`, initial size 1280×800, minimum 640×400, resizable.
- An MTKView fills the window, with a 44px-high HUD bar overlaid. The HUD is opaque dark (`#12151c`), showing from the left `Pause` / `Play` (`Pause` while running, `Play` while paused), `Step`, `Reset`, `Auto-orbit` buttons, a display-mode popup (`Lighting` / `Albedo` / `Normal` / `Shadow`), and on the right `Selected: <name>` (`Selected: none` with no selection), `Entities <N> · Bodies <N> · Substeps <N>`, and FPS and p95 (95th-percentile frame time, ms, `<FPS> fps · p95 <value> ms`). HUD, CLI, and error text are English.
- The HUD toggles visibility with the H key. Mouse operations reach the 3D view only outside the HUD.
- The menu is minimal: app name and `Quit Bloodstone` only. Application policy is Regular.
- Button states and shortcuts match the web. Selection shows the name in the HUD.
- The portable OpenGL host uses a cycling button instead of the display-mode popup (§11.10).

### 15.2 Input

- Left drag orbits, right drag or Shift + left drag pans, scroll zooms.
- Click (movement below 4px) picks and updates the selection.
- Keys: Space, `.`, R, A, 1-4, Esc, H. Always enabled since there is no text input.
- Auto-orbit stops during pointer operations.
- Window background color and HUD text color follow the 14.7 color tokens.

### 15.3 Frame Loop

- Draws in `MTKViewDelegate`'s `drawInRect:`. Elapsed time since the previous frame is clamped to 0.05 seconds, then `bs_camera_tick` and `bs_physics_step` are called.
- `MTKView`'s `preferredFramesPerSecond` matches the display's maximum refresh rate (`screen.maximumFramesPerSecond`, macOS 12+).
- The frame packet is written via `bs_build_frame(w, w, h, 1, out)` into a `malloc`ed buffer of `BS_FRAME_MAX_WORDS` (131072) words.
- After drawing, the selection AABB lines are drawn. The AABB is built from `bs_entity_read` and `bs_mesh_info`.
- FPS is the average over the last 300 frames and p95 the 95th-percentile frame time over the same 300 frames, output to the HUD every 0.5 seconds (`"<FPS> fps · p95 <value> ms"`, separator U+00B7; `-- fps` when no frames yet). Entity, body, and substep counts are also output to the HUD as `Entities <N> · Bodies <N> · Substeps <N>`.
- Upon measuring 300 frames, `perf: frames=300 avg_ms=<value> p95_ms=<value> max_ms=<value> fps=<value> substeps=<value>` is written once to stdout and flushed.
- At the same time `perf-detail: cpu_avg_ms=<value> cpu_p95_ms=<value> gpu_avg_ms=<value> shadow_passes=<value> shadow_skips=<value>` is written once. CPU time is the processing within `drawInRect:` from draw start to command-buffer submission, excluding the wait for a drawable texture (`currentDrawable` and `currentRenderPassDescriptor`); GPU time is the average of `GPUEndTime - GPUStartTime` aggregated via `MTLCommandBuffer`'s `addCompletedHandler:`; shadow counts are the renderer's cumulative totals.
- The body of `drawInRect:` is wrapped in `@autoreleasepool`. The frame packet is written to a single reusable `BS_FRAME_MAX_WORDS`-word buffer.
- The scene-pass frame-common uniforms (`MainFrameUniforms`, 1456 bytes) are written once per pass to fragment buffer 0, the material table to buffer 2, and per-instance uniforms (`MainInstanceUniforms`, 64 bytes) per instance to buffer 1 (§11.8). Two passes opaque→transparent switch blend via pipeline, depth write via depth-stencil state, and culling via encoder state per material. The shadow pass draws each of `shadow_count` slots in a separate render encoder, skipping frames whose inputs are unchanged (§11.1, §11.8).

### 15.4 Command Line and Offscreen

```
bloodstone-view [--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>]
                [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]
```

- No arguments: shows the showcase in a window.
- `--offscreen`: draws without opening a window and writes a PNG. `--width` and `--height` default to 800×600.
- `--steps N`: after scene construction, runs `bs_physics_step_once` N times before drawing (no auto-orbit, default camera, time advanced by the steps). With `--scene` or `--gltf`, runs N times after loading/importing.
- `--scene`: loads a `.bscene`. Keeps the post-load paused state; without `--steps` no additional steps run.
- `--gltf`: loads a `.glb` and adds via `bs_gltf_import`. With `--scene` it adds after loading; with only `--gltf` it adds to an empty scene (no demo built).
- `--view`: display mode. Default `lit`.
- Exit codes: 0 success, 2 invalid arguments, 3 Metal initialization failure, 4 shader compilation failure, 5 Blood error or trap, 6 image export failure, 7 scene or glTF load failure.
- PNG is RGBA8, alpha 1, sRGB color profile, rows top to bottom.
- Offscreen uses no MSAA and `clip_zero_to_one = 1`.

## 16. Error Handling and Boundaries

- Every index argument is checked against the target array's current count or slot count. Out of range is `BS_ERR_RANGE`. Reading an inactive entity succeeds with zero-fill.
- Camera arguments: out-of-range index or NaN is `BS_ERR_RANGE`. `bs_camera_set_transform` returns `BS_ERR_STATE` for orbit cameras, and `BS_ERR_RANGE` for `near <= 0`, `far <= near`, `fov <= 0.01`, `fov >= 3.14159`, `ortho_h <= 0.001`; position and target are clamped to ±1e6. `bs_camera_set_ortho` returns `BS_ERR_STATE` for non-orthographic, and `BS_ERR_RANGE` for `height <= 0.001`, `near <= 0`, `far <= near`, NaN. Picking/raycast NaN or direction with squared length below 1e-12 is `BS_ERR_RANGE`.
- Names are up to `MAX_NAME_BYTES` (64) bytes in UTF-8. `bs_entity_set_name` rejects overflow with `BS_ERR_RANGE`; scene load and glTF import truncate at a 64-byte boundary (§13.3.1).
- Hierarchy: `bs_entity_set_parent` rejects self, cycle, ancestor chain beyond 64 levels, or setting on a child with an active body with `BS_ERR_STATE`, and inactive or out-of-range parents with `BS_ERR_RANGE`. `bs_entity_set_body` returns `BS_ERR_STATE` for an entity with a parent, and `BS_ERR_BUFFER_TOO_SMALL` for input below the required length (16 words).
- Lights: adding beyond the per-kind limit (directional 4, point 8, spot 8, hemisphere 2, total 22) is `BS_ERR_CAPACITY`; `range <= 0` or out-of-range cone angles are `BS_ERR_RANGE`. `bs_light_set` excludes the target slot itself from the limit calculation.
- A slice shorter than specified is `BS_ERR_BUFFER_TOO_SMALL`. `bs_raycast` returns `BS_ERR_BUFFER_TOO_SMALL` if output is below 2 words (one hit).
- `bs_scene_load` and `bs_gltf_import` preserve the original scene on failure. `bs_scene_load` guarantees this via two-pass validation; `bs_gltf_import` via rollback of additions. `bs_scene_load`'s input-size limit is `MAX_SCENE_BYTES` (8MiB); overflow is `BS_ERR_CAPACITY`. `bs_scene_save` returns `BS_ERR_CAPACITY` if the output buffer is at or above 8MiB. `bs_scene_load` accepts versions 1-10 and omitted; others are `BS_ERR_VERSION`; a `format` mismatch is `BS_ERR_FORMAT`.
- If a physics computation becomes non-finite, that body's velocity is zeroed, position and pose restored to the last valid values, and it is put to sleep. No NaN is left in `World`.
- During frame generation, `width` or `height` of 0 is `BS_ERR_RANGE`. out shorter than `bs_frame_max_words()` (131072 words) is `BS_ERR_BUFFER_TOO_SMALL`. The frame packet is version 2 (§6.5).
- The host catches traps from Blood calls, aborts the current operation, and notifies. If state is unknown, it recovers via `bs_demo_build` or `bs_scene_load`.
- Error-code-to-UI-message mapping (Web `errorMessage`, Metal and OpenGL `bs_error_message` use the same English text):

| Code | UI message |
| --- | --- |
| `BS_ERR_FORMAT` | `Invalid file format.` |
| `BS_ERR_VERSION` | `Unsupported version.` |
| `BS_ERR_CAPACITY` | `Capacity limit reached (vertices, indices, meshes, materials, entities, bodies, or lights).` |
| `BS_ERR_RANGE` | `Value or index is out of range.` |
| `BS_ERR_BUFFER_TOO_SMALL` | `Output buffer is too small.` |
| `BS_ERR_UNSUPPORTED` | `Unsupported feature.` |
| `BS_ERR_STATE` | `Cannot perform this action in the current state.` |
| Other | `Unknown error (code <N>).` (`Unknown error.` when the code is unknown) |

## 17. Tests and Verification

### 17.1 Blood Unit Tests (`blood test`)

- JSON: numbers, string escapes, `\uXXXX`, nesting, duplicate-key errors, depth limits, skipping unknown keys.
- Strings/numbers: 64-byte (`MAX_NAME_BYTES`) UTF-8 truncation and names, f32 decimal round-trip, base64 round-trip and invalid input.
- Primitives: vertex count, index count, bounds, normal normalization, capacity-overflow rejection.
- ECS: add, remove, reuse, name, transform, body sync, body invalidation on removal.
- ABI and hierarchy (M1): the 32 words of `bs_abi_info` (versions, capacities, frame section table, `BS_ERR_BUFFER_TOO_SMALL` below 31 words), `entity_add_group`, entity names, parent setting / cycle / depth beyond 64 / rejection of a child with a body, reparenting on parent removal, layers, world matrix.
- Camera: orbit/pan/zoom clamping, matrix finiteness, picking nearest intersection and AABB refinement. M1 adds the camera pool (8 slots, orbit/perspective/orthographic add/remove/active switch/layer/ortho height/non-orbit transform) and triangle raycast/pick (nearest, layer, max distance, orthographic).
- Physics:
  - Momentum is conserved in a head-on sphere-sphere collision.
  - A sphere falling onto a static plane does not penetrate after 3 seconds and rests or decays at a height according to restitution.
  - Sphere-OBB penetration is pushed back correctly.
  - A box does not tilt under multi-point OBB-plane contact.
  - OBB-OBB axis separation and face-contact manifold point counts are as expected.
  - A dynamic box is stable on a static box and the floor, with velocity not diverging.
  - A rotating kinematic box pushes spheres.
  - Determinism of two runs (bit-match of all bodies' position, pose, velocity).
  - All values finite after 300 steps.
- Revision numbers: `entity_set_flags`, `entity_set_mesh`, `entity_set_name`, `entity_set_parent`, `entity_set_layer`, `entity_set_transform`, entity add/remove, `light_add`, `light_set`, `light_remove`, and camera operations (orbit/pan/zoom/tick/reset/set_auto/add/remove/set_active/set_layers/set_transform/set_ortho) increase `scene_revision` but not `mesh_revision`. `mesh_add_primitive` increases `scene_revision` and `mesh_revision`; `mesh_clear_all` and `scene_clear` increase `mesh_revision`. `material_add`, `material_import` (including same-name update), `material_clear_all`, `entity_set_material` increase `scene_revision` and `material_revision`; `material_set` increases only `material_revision`. Frame-packet reserved words stay 0.
- Material: defaults, clamping, `.bmat` round-trip, unknown-kind rejection, same-name update (including `material_revision` update).
- Lights and shadows (M1): defaults/clamping/layers/limits of the 4 light kinds (directional 4 / point 8 / spot 8 / hemisphere 2, total 22, removal frees a slot), `light_read` / `light_set` (excluding the target itself from the limit) / `light_remove`, frame v2 section table / 24-word lights / 2 shadow slots (light number, VP, texel and bias) / layer filtering / reserved words 0, capacity boundaries of 32 light slots and 1024 instances.
- Scene: `bs_scene_save` / `bs_scene_load` round-trip, original scene unchanged on broken JSON, capacity-overflow rejection. M1 adds scene v2 (camera pool, 4 light kinds, hierarchy, Group, layers, shadows) round-trip and version-1 loading.
- Showcase: after `bs_demo_build`, entity count 34, body count 31, mesh count 4, material count 13, light count 2, instance count 34; `bs_demo_build` material values match table 7.2.

### 17.2 Node ABI Tests (`tests/abi.test.mjs`)

1. Load `dist/bloodstone.wasm` and instantiate with no imports.
2. Confirm `bs_abi_version() == 8`, the 32 words of `bs_abi_info` (versions, capacities, frame section table), `bs_world_size()`, `bs_frame_max_words() == 131072`.
3. Allocate `World` and each buffer in separate regions via `blood_alloc(size, 16)`.
4. Run `bs_world_init`, `bs_demo_build`, `bs_world_state`, `bs_build_frame(w, 800, 600, 0, out)`, and verify frame v2 header, section table, lights (24 words), material table, and instance (32 words) matrices and material values.
5. Run 180 steps of `bs_physics_step_once` twice and confirm entity readouts match bit-for-bit.
6. Obtain mesh data via `bs_mesh_info` and `bs_mesh_read`, confirming vertex length, index range, normal length.
7. Confirm `bs_scene_save` → `bs_scene_load` round-trip matches state (including camera pool, lights, hierarchy, layers, shadows) and frame packet.
8. Pass broken input to `bs_scene_load` (version mismatch, out-of-range reference, self-parent, cycle, body with a parent, capacity overflow, etc.) and confirm state is unchanged.
9. `bs_gltf_import` `assets/sample.glb` and confirm meshes, entities, materials, transforms, and hierarchy (single-primitive mesh nodes and Groups) are preserved.
10. Confirm `bs_material_export` → `bs_material_import` round-trip and value match of all material `.bmat`.
11. With invalid indices, short buffers, NaN, huge names, and truncated files, confirm error codes are returned and state is not corrupted.
12. Confirm `scene_revision`, `mesh_revision`, `material_revision` increase separately (flags/mesh assignment/name/light/camera operations → scene; mesh add/clear → mesh; material changes → material), that shadow/material caches invalidate per revision, and that frame-packet reserved words are 0.
13. M1 ABI 2 features: hierarchy (parent-child, group, rejection of cycle/depth/child-with-body, world matrix), layers, camera pool (add/remove/active/orthographic/layer), triangle raycast and pick, 4 light kinds and per-kind limits, 2 shadow slots and the frame v2 section table.

### 17.2.0 M3 Tests (`tests/m3.test.mjs`)

1. Instancer 1024 = 1 frame batch, 1024 matrices; capacity overflow is `BS_ERR_CAPACITY`; `set_count` tracks matrix count.
2. LOD camera-distance selection and top LOD for shadows.
3. Particle xorshift determinism (two runs bit-match).
4. Sprite/point/line frame sections and capacity/even constraints.
5. RT/post/camera-binding round-trip.
6. `.bscene` v4 round-trip (instancers/lods/sprites/points/lines/particles).

### 17.2.1 M2 Tests (`tests/m2.test.mjs`)

1. Texture register/limit/revision: 63 slots, the 64th is `BS_ERR_CAPACITY`, removal frees a slot, dimension 0/1025 is `BS_ERR_RANGE`, 1024×1024 allocates.
2. Mips: 4×4 gives 3 levels, box-filter values, 1×1 gives 1 level, out-of-range level is null.
3. Material v2 export/import round-trip (32-word match) and v1 `.bmat` loading.
4. `.bscene` v3 round-trip: texture pixels, environment cube, fog, background, and header fog/bg/env words match.
5. Loading legacy `scene_v2.bscene`.
6. Frame opaque original order, transparent far→near sort, reserved words 0.
7. Capacity boundaries of material 256 / texture 256×256 (9 mips).

### 17.2.2 Decoder Tests (`tests/image_decode.test.mjs`)

- `dist/image_decode.wasm` has 0 imports and 4 exports. PNG/JPEG RGBA8 decoding matches Pillow, above 1024 is rejected, broken input is an error.

### 17.2.3 M4 Tests (`tests/m4.test.mjs` / `tests/m4_gltf.test.mjs`)

1. Clip STEP/LINEAR sampling and crossfade weight blending, rejection of non-ascending keys / interpolation 2.
2. The invariant that entities with static/dynamic rigid bodies are excluded from animation (kinematic bodies are animation-driven, M8).
3. Skin palette = jointWorld × inverseBind, frame word 21 = skin+1.
4. Morph targets/weights, word 23 = morph mesh+1, beyond 8 per mesh is `BS_ERR_CAPACITY`.
5. `.bscene` v5 round-trip (clips/players/skins/morphs/morphWeights).
6. glTF skins/morphs/animations import (JOINTS_0/WEIGHTS_0/targets/IBM/translation/weights channels). The rotation channel imports as a quaternion track (slerp); CUBICSPLINE imports as Hermite spline tracks (M8); on failure M4 state also rolls back.

### 17.2.4 M5 Tests (`tests/m5_gltf.test.mjs` / `tests/m5_loaders.test.mjs`)

1. `.gltf` + host-supplied external buffer table, engine decoding of data URI buffers.
2. Sparse accessor override, normalized accessor division.
3. Sampler metadata reflected into the engine, `KHR_texture_transform` offset/scale and rotation rejection.
4. Camera / `KHR_lights_punctual` import; Draco rejection; EXT_meshopt_compression and KTX2/Basis import via the host decoders (and rejection without a decoder).
5. OBJ+MTL / STL / PLY position/normal/color/index and `.bscene` round-trip (`tests/m5_loaders.test.mjs`).
6. Three-host pixel match via parity_m5gltf / parity_m5gltfgl / parity_m5 (loaders).

### 17.3 Browser E2E (`tools/e2e.mjs`)

Opens the local server with ego-browser and verifies in the following order. Each screen saves a screenshot to `tests/fixtures/out/` for visual confirmation.

1. Open `?mode=showcase` at 1440×900. Wait until WebGL2 initializes and `__bloodstoneReady` is set. Console errors and page errors must be 0.
2. Confirm the screenshot shows the orb, floor grid, paddles, spheres, rings, shadows, and HUD.
3. Drag the canvas, wheel, Shift + drag, and confirm camera state changes via `window.__bloodstone` debug info.
4. Operate pause, step, reset, the 4 display modes, and auto-orbit, confirming state and display change.
5. Switch to the editor, select a scene-list row, change position X in the inspector, and confirm the value is retained.
6. Add a sphere, delete it, and confirm selection is cleared.
7. Change material roughness and confirm the color changes via screenshot.
8. Add a sphere, raise position Y to 3 in the inspector (a newly added sphere is placed at the camera target height, lowered by the pan in 3c), add a physics body, play, and confirm it falls.
9. Run `.bscene` save and confirm the saved content can be re-fed to `bs_scene_load` (the download is obtained via the browser API).
10. Pass `assets/sample.glb` to glTF import and confirm 6 entities are added (including hierarchy Groups).
11. With a selection and no event fired, confirm pressing Space while a text input is focused does not change the run state.
12. Simulate `prefers-reduced-motion: reduce` and confirm auto-orbit is initially disabled and UI animations are 0.
13. At widths 800px and 375px, confirm panel drawers open/close and no horizontal scrolling occurs.
14. Open `?mode=plain&w=800&h=600&steps=0&view=lit` and save an 800×600 screenshot.
15. Open `?mode=plain&w=800&h=600&steps=0&view=lit&gltf=/assets/sample.glb` and with `scene=` combined, and confirm imported geometry and materials are drawn via screenshot.
16. Error notifications and file validation (screenshot `e2e-errors.png`): 16a an invalid `.bmat` becomes an `Invalid file format.` alert notification with state unchanged, dismissible via the close button. 16b invalid `.glb`/`.bscene` and files above 8MiB (`File is too large (exceeds 8 MiB).`) are rejected. 16e a valid GLB above 4MiB and at or below 8MiB (65536 vertices) loads without error. 16c importing a `.bmat` with a new name adds a material applied to the selected entity and notifies `Imported material "<name>".`. 16d console errors during editor operations are 0.
17. M1 editor UI (screenshot `e2e-17-m1-ui.png`): 17a adding `Group` creates a root node without a mesh, and the inspector shows a `Parent` select and `Group` note. 17b setting a parent makes the child follow the group's world transform and indents the list row. 17c setting the parent back to `None (root)` returns to root. 17d adding an orthographic camera and changing its height, adding a perspective camera and returning to the orbit camera. 17e spot and hemisphere lights can be added. 17f spot intensity/shadow can be edited and a hemisphere light deleted. 17g console errors after M1 editor operations are 0.
18. M2 editor UI (18a-18d): editing and reflection of material 5 maps / alpha mode / UV transform, drawing of textured entities, console errors 0.
19. M3 (19a-19d): 512 instances = 1 draw (shadow also 1), sprite/point/particle transparent-pass merging, LOD distance switching and post, console errors 0.
20. M4 (20a-20c): parity_m4 scene skin/morph/clip loading (words 21/23), shadow cache at rest / per-frame shadow during playback, GL / console errors 0.
21. M5 fly (21a-21b): F enables fly, W moves, Esc returns, console errors 0.
22. M5 glTF (22a-22b): .gltf data URI import, UV transform, sampler reflection into the engine, console errors 0.
23. M6-UX (23a-23e): gizmo translate axis constraint, rotate/scale drag, Ctrl+Z / Ctrl+Shift+Z, Euler order switching, sampler UI reflection, console errors 0.

### 17.4 Native Verification

`tools/verify-native.sh` runs the following in order.

1. Confirm `dist/bloodstone-view` exists (generated by the preceding `native/build.sh` in `tools/verify.sh`).
2. Offscreen-export 4 images lit, albedo, normal, shadow at 800×600 and 180 steps, and check via `tests/image_check.py` that they are PNG, with correct dimensions, RGBA, alpha 255 for all pixels, and not solid color.
3. Confirm invalid arguments (`--bogus`, `--view nope`, `--width abc`, `--scene` without a value, negative `--steps`) return exit code 2, and nonexistent/invalid `.bscene` and `.glb` return exit code 7.
4. Draw the same scene offscreen twice and confirm the PNGs match byte-for-byte.
5. Launch windowed from a temporary `.app` bundle and confirm the process starts. During measurement, `caffeinate` prevents display sleep (when the display sleeps, MTKView's display link stops and frames do not advance); wait until the 300-frame measurement line `perf: ...` appears on stdout, display it, and terminate the process. If no measurement line appears, only the launch check is `ok` and a `note:` is shown.
6. Window display, HUD and 3D-view drawing, and state changes via mouse/keyboard during interactive launch are confirmed by computer operation, with screenshots saved to `tests/fixtures/out/` (manual confirmation of §17.4).

### 17.5 Parity Verification (`tests/parity.py`)

1. In Node, save a scene after `bs_demo_build` and 180 steps to create `tests/fixtures/out/parity.bscene`. Then also create the M1 scene `tests/fixtures/out/parity_m1.bscene` (clear the default scene; includes a Box under a rotated Group and its child Cube, a Sphere under the same Group, a shadow-casting spot light, and a hemisphere light).
2. In web plain mode, load both `.bscene`, draw the 4 display modes at 800×600, and save screenshots. Plain mode allows loading `.bscene` via the `scene=<URL>` query. Web images are saved from the drawn canvas's `toDataURL("image/png")` (initialized with `preserveDrawingBuffer: true`).
3. On native (Metal), draw the same `.bscene` offscreen in the 4 display modes. The M2 scene is also drawn on the OpenGL 3.3 host for a filter-error tolerant comparison.
4. With Pillow, compute mean absolute error and 99th percentile per scene/mode and confirm they are within thresholds (mean at or below 4/255, 99th percentile at or below 24/255, pixels with difference above 24/255 below 1%). If exceeded, save a difference image to `tests/fixtures/out/parity_diff_<scene>_<mode>.png`.

### 17.6 Static Checks and Performance Measurement

- `tools/verify.sh` runs, in order: Blood version (0.0.22) check, `tools/build.sh` (including the shared image decoder) and `native/build.sh`, static-check grep, `blood check`, `blood lint`, `blood test` (debug and `--release`), `node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/m6_meshopt.test.mjs tests/image_decode.test.mjs`, `python3 tests/parity.py`, `node tests/perf.mjs`, `node tools/e2e.mjs`, `tools/verify-native.sh`, and the offscreen portion of `tools/verify-gl.sh` (the Linux windowed portion is guarded by DISPLAY), exiting non-zero on the first failure.
- As a static check, grep confirms `engine/` contains no `Vec<`, `HashMap`, or `unsafe`. `blood lint` also passes with 0 findings.
- Performance is measured on interactive Web and Metal, recording the average and 95th percentile over the last 300 frames in the HUD and `window.__bloodstone.stats`. Headless numbers are not used for performance judgment.
- Web measurement is done by `node tests/perf.mjs` on ego-browser (`?mode=showcase` at 1440×900, DPR 1 and reference DPR 2, measuring 300 frames and verifying `window.__bloodstone.stats` and the status-bar display; measuring 128-body physics steps and frame generation/mesh sync within a plain-mode page). Screenshots are saved to `tests/fixtures/out/perf-web-*.png`.
- `tests/perf.mjs` also measures stress: builds 256 entities (floor + 255 primitives), 128 bodies, 9 lights, and measures 6-substep physics, `buildFrame`, and draw submission. It verifies that a moving scene re-renders shadows only on changed frames (re-renders plus skips total 90 over 90 frames), a paused static scene skips shadows on all 60 frames, and draw calls are shadow 255 (floor `cast_shadow = 0`), scene 256, sky 1.
- The M1 check in `tests/perf.mjs` uses a scene with 2-slot shadows from a directional and spot light (1 caster), confirming the frame v2 section table holds 2 shadows with distinct finite VPs, the first frame has 1 shadow pass / 2 shadow draws / 2 scene draws, and subsequent static frames skip shadows. It also confirms light capacity (directional 4 / point 8 / spot 8 / hemisphere 2, total 22, overflow `BS_ERR_CAPACITY`, removal frees a slot). The M2 check (6a-6b) confirms textured 64-entity draw submission averages below 1ms / p95 2ms, the texture cache does not re-upload, and transparent is sorted far→near after opaque with MASK on the opaque side and only BLEND on the transparent side. The M3 check (7a-7b) confirms 1024 instances = 1 draw / 1 shadow draw and the submission budget for sprites/points/particles/post; the M4 check (8a) confirms the submission budget and playback/stopped shadow-cache behavior of a skin+morph scene. Additional checks cover physics determinism (3f), camera-only shadow skip (4g), static-skin palette upload (8b), and M5 loader submission (9a). The total check count is 28, and `summary` outputs measurements for `web1440`, `web1440Dpr2`, `stress`, `m1`, `m2`, `m3`, `m4`, `m5`, and `m6meshopt`.
- `window.__bloodstone.stats` includes `fps`, `frameMsAvg`, `frameMsP95`, `cpuMsAvg`, `cpuMsP95`, `entities`, `bodies`, `substeps`, `backend`. The web renderer exposes shadow-pass count `shadowPasses`, skip count `shadowSkips`, and the last frame's draw calls `lastDraws = { shadowPass, shadowDraws, opaqueDraws, transparentDraws, sceneDraws, lineDraws, skyDraws }`.
- The portable OpenGL host also outputs `perf-detail: cpu_avg_ms=<value> cpu_p95_ms=<value> shadow_passes=<value> shadow_skips=<value>` immediately after `perf:`. CPU time is the per-frame processing time from camera update to swap.
- The portable OpenGL host is verified by `tools/verify-gl.sh`; its offscreen portion is integrated into `tools/verify.sh` (the Linux windowed portion runs only when DISPLAY is set).

### 17.7 Portable OpenGL Verification (`tools/verify-gl.sh`)

On Linux, DISPLAY is required (exits with an error if absent). On macOS, only the CGL offscreen portion runs.

1. Confirm `dist/bloodstone-gl` is executable.
2. Offscreen-export 4 images lit, albedo, normal, shadow at 800×600 and 180 steps, and check via `tests/image_check.py` that they are PNG, with correct dimensions, RGBA, alpha 255 for all pixels, and not solid color.
3. Confirm invalid arguments (`--bogus`, `--view nope`, `--width abc`, `--scene` without a value, negative `--steps`) return exit code 2, and nonexistent/invalid `.bscene` and `.glb` return exit code 7.
4. Draw the same scene offscreen twice and confirm the PNGs match byte-for-byte.
5. On Linux, launch windowed (320×240, since 300 frames at 800×600 takes minutes on a software rasterizer), wait up to 300 seconds for the 300-frame measurement line `perf: ...` on stdout, display it, and terminate the process.

Results on Linux (Ubuntu 24.04, clang 18, Mesa llvmpipe, Xvfb 1024×768):

- Offscreen 4 display modes at 800×600 succeed, `image_check: ok`.
- 5 invalid-argument cases return exit code 2; 4 load-failure cases return exit code 7.
- Determinism: two draws match byte-for-byte (486450 bytes).
- Windowed launch: `perf: frames=300 avg_ms=236.72 p95_ms=250.00 max_ms=250.00 fps=4.2 substeps=6`. These are llvmpipe software-rendering values, not used for performance judgment.
- The Xvfb window was captured with `import` (`assets/screenshots/linux-opengl-hud.png`), confirming the English HUD (buttons `Pause`, `Step`, `Reset`, `Auto-orbit`, `Lighting`; `Selected: none`; `Entities 34 · Bodies 31 · Substeps 6`; `4 fps · p95 250.0 ms`), display-mode switching with key `4` (label `Shadow`), HUD hiding with `h`, button clicks at 800×600, and pausing with Space at 1024×768 (label changes to `Play`, substeps 0), and the display while pressed.
- Of the 4 display modes, lit/albedo/normal are within MAE 0.004/255 and p99 0 versus WebGL2 / Metal. Shadow is as in §11.10.

Results on macOS (Apple GL, CGL): the offscreen portion succeeds; parity with WebGL2 / Metal is lit 0.001/255, albedo 0.001/255, normal 0.002/255 (p99 0, diff > 24 0.00%), shadow 1.014/255, p99 28, diff > 24 1.24%. Differences from Linux Mesa are small in all 4 modes as in §11.10. Windowed launch was confirmed to return exit code 3 with the offscreen-only guidance.

## 18. Performance Targets and Measurement

- Target environment: Apple M5, macOS 27.2, 1440×900, DPR 1 (web DPR 2 also recorded as a reference).
- Target: average 60fps or more, 95th-percentile frame time 16.7ms or less. In environments dominated by 60Hz vsync wait, passing requires `fps >= 60` and p95 at or below 18.7ms (allowing +2ms pacing jitter over the 16.67ms vsync interval, including thermal pacing under sustained load; calibrated at M3). Measurement uses the last 300 frames excluding the first 60 after startup (`framesTotal >= 360`).
- Physics: 128 bodies, up to 6 substeps, below 1ms per frame.
- Frame generation and mesh sync: below 0.5ms on a normal frame. Mesh sync occurs only when `mesh_revision` changes. Scene-metadata rescan only when `scene_revision` changes.
- Shadows: skipped on a static scene. Even in a moving scene, skipped on frames where the shadow inputs (the core-computed hash covering shadow lights, shadow matrices, instance meshes and model matrices, and scene/mesh revisions) are unchanged.
- Draw submission and physics: under stress (256 entities, 128 bodies, 9 lights), 6-substep physics averages below 1ms, `buildFrame` below 0.5ms, and web draw submission below 0.5ms.
- Textured scene (64 entities, 4 textures, mixed BLEND/MASK): web draw submission averages below 1ms / p95 2ms. Textures and environment are re-uploaded only when their revision changes.
- Build: distribution and performance measurement use `--release` builds.
- Measurement method:
  - Web: `node tests/perf.mjs`. Opens `?mode=showcase` at 1440×900, DPR 1 with ego-browser, and after `window.__bloodstone.stats.frames` reaches 300 reads `fps`, `frameMsAvg`, `frameMsP95`, `substeps`, and the status-bar display. DPR 2 repeats the same procedure with `deviceScaleFactor: 2`, recorded as a reference.
  - Physics: on a plain-mode page, builds 128 bodies of 1 plane (static) + 127 spheres (dynamic), and measures the average/p95/max of `physicsStepOnce` 300 times, `physicsStep(1/60)` 300 times (2 substeps), and `physicsStep(0.05)` 300 times (6 substeps, clamp ceiling) via `performance.now()`. Reset before each condition.
  - Frame generation and mesh sync: on the same 128-entity scene, measures `buildFrame(1440, 900)` and `syncMeshes()` on normal frames where `mesh_revision` is unchanged, 300 times in batch.
  - Stress: on a scene of 256 entities, 128 bodies, 9 lights, measures physics (6 substeps), `buildFrame`, and web draw submission (`renderer.render`), and confirms shadow-pass count and draw-call count.
  - Metal: while the window is displayed, the HUD shows the average and p95 over the last 300 frames, and upon reaching 300 frames outputs `perf:` and `perf-detail:` lines to stdout. `tools/verify-native.sh` wakes the display, picks up both, and displays them.
- Measurement results are recorded in the README with environment, resolution, average, 95th percentile, and substep count.
- The portable OpenGL host's `perf:` line is a few fps on software rasterizers such as llvmpipe (4.0 fps on Linux Xvfb). This number is not used for performance judgment; measure interactively on a real GPU.

### Measurement Results (2026-12-30, after M1, Apple M5, macOS 27.2.1, external 1920×1080 60Hz)

- Web showcase (1440×900, DPR 1, 300 frames, 60Hz vsync-limited): 60 fps, average 16.67 ms, p95 17.6 ms, CPU average 0.196 ms, p95 0.4 ms, entities 34, bodies 31, substeps 2. DPR 2 (reference, canvas 2880×1656): 60 fps, average 16.77 ms, p95 17.5 ms, CPU average 0.209 ms, p95 0.5 ms, substeps 1.
- Physics 128 bodies (300 runs): `once` average 0.086 ms / p95 0.2 ms / max 0.3 ms; `dt=1/60` (2 substeps) average 0.098 ms / p95 0.2 ms / max 0.3 ms; `dt=0.05` (6 substeps) average 0.227 ms / p95 0.4 ms / max 0.7 ms.
- Frame generation + mesh sync (128 entities): average 0.011 ms / p95 0.1 ms.
- Stress (256 entities, 128 bodies, 9 lights, 6 substeps): physics average 0.262 ms / p95 0.5 ms / max 0.6 ms; `buildFrame` average 0.01 ms / p95 0.1 ms; web draw submission average 0.139 ms / p95 0.2 ms. The moving scene re-rendered 29 times and skipped 61 times over 90 frames; the static 60 frames re-rendered 0 times and skipped 60 times. Draw calls on re-render frames were shadow 255 (floor `cast_shadow = 0`), scene 256, sky 1.
- M1 2 shadow slots (directional + spot, 1 caster): first frame 1 shadow pass, 2 shadow draws, 2 scene draws, 1 sky. The frame v2 shadow section has 2 slots (distinct finite VPs). Subsequent static frames: 0 shadow passes, 1 skip.
- Light capacity: adding a 4th directional gives `BS_ERR_CAPACITY` (-3); a 9th point gives -3; a 9th spot gives -3; a 3rd hemisphere gives -3. Total 22; removal frees a slot for re-adding.
- Metal native viewer (1280×800, Retina, showcase, 2 runs): run 1 over 300 frames average 16.94 ms, p95 17.63 ms, max 103.18 ms, 59.0 fps, CPU average 0.360 ms / p95 0.694 ms, GPU average 1.222 ms, shadow passes 304 / skips 0. Run 2 average 16.92 ms, p95 18.75 ms, max 92.19 ms, 59.1 fps, CPU average 0.316 ms / p95 0.718 ms, GPU average 1.354 ms, shadow passes 303 / skips 0. Compared with the pre-M1 measurement (average 16.67 ms, p95 17.52 ms, 60.0 fps), CPU time has not increased; startup spikes and 60Hz display vsync jitter brought the average to 16.9 ms. p95 is 17.6-18.8 ms, slightly exceeding the 17.7 ms target on run 2.
- Portable OpenGL host (macOS Apple GL, CGL): offscreen 4 display modes succeed; determinism matches byte-for-byte on both runs (487036 bytes). Parity is as in §11.10.
- Parity (WebGL2 vs Metal, 800×600): for all of `parity.bscene`, `parity_m1.bscene`, `parity_m2.bscene`, all 4 display modes give MAE 0.000-0.001/255, p99 0/255, diff > 24 0.00%.
- M2 textured submission (64 entities, 4 textures): average 0.037 ms / p95 0.1 ms. Opaque 49 / transparent 16, far→near sort matches, texture revision unchanged over 60 frames.
- M2 OpenGL 3.3 (macOS Apple GL): lit MAE 0.138 / p99 1, albedo 0.001 / 0, normal 0.001 / 0, shadow 0.250 / 0 (diff > 24 0.33%). All within §11.9 thresholds.

## 19. Implementation Waves and Completion Criteria

### Wave 0: Foundation

- Prepare `workspace.blood`, `engine/package.blood`, `package.lock`, `tools/build.sh`, and an empty `api.blood`.
- `blood check` and wasm/staticlib builds pass, and `bs_abi_version()` returns 1.

### Wave 1: Core and WebGL2 Showcase

- Implement `world`, `ecs`, `camera`, `mesh`, `material`, `physics` (all shapes and solver), `strings`, `showcase`, `frame`, `api`.
- Implement the WebGL2 host (wasm wrapper, GL renderer, shaders), showcase display, playback controls, camera operations, and display modes.
- Blood physics/ECS/mesh tests and basic Node ABI verification pass.
- The showcase runs in the browser; screenshots and 0 console errors are confirmed.

### Wave 2: Metal and Parity

- Implement MSL shaders, Metal renderer, Objective-C app, HUD, and offscreen export.
- `tests/parity.py` stays within thresholds in the 4 display modes.
- Native interactive launch and offscreen reproducibility are confirmed.

### Wave 3: Assets and Scene

- Implement `json`, `.bmat` import/export, `.bscene` save/load, GLB import, `assets/sample.glb`, and the full material file set.
- Node ABI round-trip, broken-input, and GLB verification pass.
- Scene save/load and glTF import are confirmed on browser and native screens.

### Wave 4: Editor and UI Polish

- Implement the scene list, inspector, add/remove, physics-body operations, material editing, file I/O, selection AABB, shortcuts, responsive layout, and notifications.
- Polish the native HUD and input; confirm accessibility.
- Perform all E2E items and visual screenshot confirmation.

### Wave 5: Stabilization and Polish

- Tune physics stability, sleep, and performance, and measure performance (web via `tests/perf.mjs`, native via HUD and `perf:` lines).
- Pass all items of `tools/verify.sh`, and write structure, launch, controls, and verification results in the README.
- Meet acceptance criteria 1-10.

### Wave 6: Linux / Windows Native Support

- Add the portable OpenGL 3.3 host in `native/gl/` (Linux: X11/GLX; Windows: Win32/WGL + runtime loading of `bloodstone.dll`; macOS: CGL offscreen).
- Prepare `native/gl/build.sh`, `native/gl/build_windows.ps1`, `tools/verify-gl.sh`.
- On Linux (Ubuntu 24.04, Mesa llvmpipe, Xvfb), confirm build, offscreen 4 display modes, exit codes, determinism, and windowed launch with HUD operation.
- Windows provides source and build scripts only; real-hardware build/execution is marked unverified.

### Wave 7: M1 Foundation (ABI 2 / FRAME 2 / SCENE 2)

- Implement hierarchy (`parent`, Group, world matrix, reparenting on parent removal, bodies root-only), layers (16 bits), and entity-name revision updates.
- Implement the camera pool (8 slots, orbit/perspective/orthographic, layers, ortho height) and triangle raycast/pick.
- Implement 32 light slots (directional 4 / point 8 / spot 8 / hemisphere 2), 2 shadow slots (directional/spot), and frame v2 (section table, 24-word lights, 32-word instances, material table, 131072 words).
- On all three hosts (WebGL2 / Metal / OpenGL 3.3), implement 2 shadow maps, light arrays, layer filtering, frame v2 reading, and cache-key revision handling.
- Add to the editor: Group, Parent, Layer, Group note, cameras (add/remove/active/FOV/ortho height/orbit view match), lights (spot/hemisphere add, intensity/color/shadow editing, removal).
- Implement `.bscene` v2 (camera pool, 4 light kinds, hierarchy, Group, layers, shadows) save/load with version-1 compatibility, and glTF hierarchy preservation.
- Update `tests/abi.test.mjs`, `tests/parity.py` (M1 scene added), `tests/perf.mjs` (M1 checks added), `tools/e2e.mjs` (16 and 17 added), and pass `tools/verify.sh` and `tools/verify-gl.sh`.

### Wave 8: M2 Texture / PBR / Transparency / IBL / Fog (ABI 3 / FRAME 2 / SCENE 3)

- Implement 64-byte vertices (tangent/color), 32-word materials (flags/maps/alpha/normalScale/occlusionStrength/uvTransform), and kind 3 Basic.
- Build the shared PNG/JPEG decoder (`native/image_decode/`, stb_image) for both native and wasm, and import glTF embedded images (bufferView/data URI) as textures.
- Implement the texture API (63 slots, 16 MiB arena, 1024 limit, deterministic mips), 2 environment-cube slots (7 mips), BRDF LUT, fog, and background modes.
- The frame uses 2 passes: opaque original order + transparent far→near; the header writes opaque/transparent/env/fog/bg.
- On all three hosts, implement TBN normal mapping, metalRough/AO/emissive maps, vertex color, UV transform, MASK shadows, IBL, skybox, fog, and blending (output alpha 1). Metal passes the material table in a separate buffer and switches blending via the pipeline cache.
- Implement `.bmat` v2 / `.bscene` v3 (textures/environment) save/load with v1/v2 compatibility.
- Add `tests/m2.test.mjs`, `tests/image_decode.test.mjs`, `tests/perf.mjs` (6a-6b), `tests/parity.py` (parity_m2 / parity_m2gl), `tools/e2e.mjs` (18a-18d), and pass `tools/verify.sh` and `tools/verify-gl.sh`.

### Wave 9: M3 Instancing / LOD / Sprite / Particle / Post (ABI 4 / SCENE 4)

- Instancer 64 (matrix pool 1024) and batch section; instanced drawing on all three hosts (1 draw / 1 shadow draw).
- LOD 4 levels × 256, `build_frame` distance selection and top LOD for shadows.
- Sprites 1024 / points 4096 / lines 8192, transparent-pass merging, uint packed colors.
- Particles 4096 (xorshift, fixed step), drawn as points.
- RT 4 / post 8 / camera→RT, linear scene→composite, direct drawing maintained when post is disabled.
- Add `.bscene` v4, `tests/m3.test.mjs`, perf 7a-7b, e2e 19a-19d, parity_m3 / parity_m3fx, and pass all gates.

### Wave 10: M4 Animation / Skinning / Morph (ABI 5 / SCENE 5)

- Clips 64 / keys 16384 / players 64, STEP/LINEAR, crossfade, host `bs_anim_update(dt)`, rigid-body exclusion.
- Skins 32 / joints 256 (64 per skin), RGBA32F palette, vertex-texture skinning on all three hosts (including shadows).
- Morphs 128 (8 per mesh), entity weights 8, delta addition on all three hosts (including shadows).
- glTF animations/skins/morphs import (CUBICSPLINE / rotation unsupported-error at this wave).
- Add `.bscene` v5, `tests/m4.test.mjs` / `tests/m4_gltf.test.mjs`, perf 8a, e2e 20a-20c, parity_m4 / parity_m4gl, and pass all gates.

### Wave 15: glTF rotation Channel (core change only)

- clip kind 2 = quaternion track. LINEAR uses slerp, STEP uses key values. Crossfade uses nlerp + normalize.
- glTF `rotation` channel import (VEC4 output). Adds slerp verification to tests/m4_gltf.

### Wave 14: EXT_meshopt_compression (ABI 8 / SCENE 6)

- Vendored meshoptimizer decoder (native object + import-free wasm, encode→decode roundtrip verified by selfcheck).
- Engine: compressed-view enumeration exports (bs_gltf_meshopt_count/info) and a 4MiB decoded-view arena (bs_gltf_decoded_view).
- Web decodes compressed views in JS before import; native decodes via prepare_meshopt in gltf_images.c.
- tests/m6_meshopt.test.mjs, parity_m6meshopt / parity_m6meshoptgl, meshopt GLB import steps in verify-native / verify-gl.

### Wave 13: Editor UX (no core change)

- Gizmo (translate / rotate / scale, axis-constrained drag, screen-space hit testing and ray projection).
- Undo/redo (snapshot stack 128, 1-second coalescing, Ctrl+Z / Y / Shift+Z, toolbar).
- Euler 6-order selection (three.js-style extraction + per-order gimbal restoration, roundtrip verified for all orders).
- Sampler editing UI (Wrap / Mag / Min for the albedo map).
- Adds e2e 23a-23e (56 checks).

### Wave 12: Audit Optimizations (ABI 7 / SCENE 6)

(ABI 8 was updated when Wave 14 added the meshopt decoded-view arena.)

- Shadow-cache hash: the core hashes shadow inputs with two FNV-1a streams into header words 87..90 (camera excluded). The three hosts compare only 4 words (the old revision + VP + caster comparison was removed).
- World-matrix cache: `matrix_revision` + per-slot cache memoizes parent-chain multiplication (root→leaf order preserved, bit-match).
- Physics: bounding-sphere pre-reject (conservative), solver tangent basis cached in the prepass.
- `anim_update` bumps revision only when the sampling result changes. The web palette uses a revision gate + texSubImage2D.
- `camera_revision` added (camera operations separated from scene_revision). `bs_camera_revision` / `bs_matrix_revision` added (193 exports).
- wasm boundary: zero-copy morph-weights view, model-matrix tmp reuse. Stats aggregation at 5Hz.
- Editor file limit 8MiB (consistent with core). Documentation stale fixes, v6 sampler roundtrip test, perf 3f/4g/8b/9a, e2e 16e.

### Wave 11: M5 Loaders / Utilities (ABI 6 / SCENE 6)

- Full glTF 2.0: `.gltf` external buffers / data URI, sparse / normalized, samplers, `KHR_lights_punctual`, cameras, `KHR_texture_transform`; Draco / meshopt / KTX2 / Basis unsupported-error at this wave.
- OBJ+MTL / STL / PLY parsers and samples, three-host parity.
- Pointer-lock + WASD fly (perspective camera), orbit/pan/zoom maintained.
- `.bscene` v6 (texture samplers), Three.js comparison table in the 3-language README, SPEC finalized.

### Wave 16: M7 HDR Render Targets (ABI 9 / SCENE 7)

- Core: `bs_rendertarget_add_fmt` (color RGBA8 / RGBA16F / RGBA32F, depth D24S8 / D32F, samples 1/2/4). `World` gains `rt_format` / `rt_depth` columns; frame RT section words 4/5 carry format/depth, header word 91 is the HDR flag. `.bscene` v7 round-trips RT format/depth (accepts 1-7).
- Hosts: camera→RT drawing implemented on WebGL2 / Metal / OpenGL 3.3. The active camera renders into its bound RT; MSAA is resolved (WebGL2 blit, Metal multisample resolve, GL blit); the post chain consumes the resolved RT, or the RT is presented to the default target when post is inactive (RGBA8 blit, float tone-mapped). Metal creates per-format RT pipeline variants; GL loads `glRenderbufferStorageMultisample` / `glBlitFramebuffer` and RT function pointers.
- `tests/m3.test.mjs` HDR RT round-trip + frame-word checks; `parity_m7rt` / `parity_m7rtgl` (RGBA16F + MSAA4 + post tonemap, lit mode) within strict thresholds.

### Wave 17: M8 KHR_texture_transform rotation (MATERIAL 3)

- Material spec words 28..31 carry a core-computed UV rotation matrix (R00,R01,R10,R11; identity default). glTF `KHR_texture_transform.rotation` is converted to the matrix in the core (no per-host trig); `.bmat` v3 adds an optional `uvRotationMatrix`.
- UV transform becomes `uv = R * (uv * scale) + offset` in GLSL main/shadow and MSL main/shadow (1:1). Metal `ShadowVertexUniforms` gains `u_uv_rotation` (208 bytes); GL loads the `u_uv_rotation` uniform in main/shadow/batch programs.
- `parity_m8rot` / `parity_m8rotgl` (rotated checker texture, all 4 modes) match at MAE 0.000 across hosts.

### Wave 18: M8 CUBICSPLINE animation (ABI 10 / SCENE 8)

- `INTERP_CUBIC = 2`. Clip values stay in the 5-word/key store; in/out tangents live in a separate `clip_tangents` arena (8 words/key, `clip_tan_off` / `clip_tan_total`). `anim_clip_add` accepts 13-word/key cubic keys; glTF CUBICSPLINE channels (3× output accessor) import as Hermite tracks (translation / rotation / scale / weights).
- Sampling uses cubic Hermite (`cubic_sample`); rotation tracks normalize after component-wise Hermite. `.bscene` v8 round-trips cubic keys (13 words/key).
- `tests/m4.test.mjs` analytic-Hermite sampling + scene v8 round-trip; `tests/m4_gltf.test.mjs` CUBICSPLINE import. Deterministic (pure f32, no host RNG).

### Wave 19: M8 animation-driven kinematic bodies (ABI 11)

- `body_anim_driven` flag. `anim_update` no longer skips kinematic-bodied entities (TRS / rotation clips): it syncs the sampled pose to `body_pos` / `body_rot`, derives `body_vel` / `body_omega` from the pose delta over dt for contact response, and sets the flag. Physics skips kinematic rotation integration for flagged bodies (pose is externally driven); the contact solver still uses the derived velocity. Static/dynamic bodies remain excluded.
- `tests/m4.test.mjs` kinematic animation drives the body + deterministic replay.

### Wave 20: M8b KTX2 / Basis Universal compression

- Vendored basis_universal v1_50_0 transcoder + decode-only zstd (`native/basis_decode/`, `native/zstd/`). Freestanding wasm32 module (stub libc/STL: algorithm/limits/type_traits/iterator/utility/memory/string/new/atomic, bump allocator + libc + math) plus native objects, mirroring the meshopt split. Exports `bsk_transcode_rgba8` / `bsk_level_count`; transcodes ETC1S/UASTC (incl. Zstd supercompression) to RGBA8.
- Engine: `KHR_texture_basisu` texture extension parsed (`source` → KTX2 image), image mime 2 (`image/ktx2`). Host transcodes KTX2 → RGBA8 then `texture_create`/`texture_upload` (web `basis_decode.js`, native `gltf_images.c`). Without a decoder, KTX2 import returns `BS_ERR_UNSUPPORTED`.
- wasm transcoder output is byte-identical to native. `tests/ktx2_decode.test.mjs` (7), `tests/m8_ktx2.test.mjs` (3), `parity_m8ktx2` / `parity_m8ktx2gl` (all 4 modes, MAE 0.000).

### Wave 21: M9 advanced shadows (ABI 12 / FRAME 3)

- Shadow record grows to 128 words; `MAX_SHADOWS` 4. Type 0 single-face (directional/spot 2048²), type 1 point cube (6-face 1024² 2D-array atlas, major-axis face select), type 2 CSM (4 cascades fit to the camera frustum with 10% boundary blend), type 3 VSM (RG16F moments z/z² + 9-tap separable Gaussian blur + Chebyshev variance clamp with light-bleed reduction).
- Hosts bind 2D-array depth/color per face (WebGL2 `framebufferTextureLayer`, Metal attachment slice, GL `glFramebufferTextureLayer`); GLSL/MSL shadow sampling 1:1 (MSL y-flip). CSM flag in light spec word 16, VSM flag word 17 (shadow value 2); `.bscene` round-trips `cascades` / `vsm`.
- `parity_m9point` / `parity_m9csm` / `parity_m9vsm` (+ `gl` variants) within strict thresholds (Web↔Metal MAE 0.000, VSM 0.006).

### Wave 22: M10a physical material foundation (ABI 13 / FRAME 4 / MATERIAL 4 / SCENE 10)

- Material spec expands 32→64 words (`MAT_SPEC_WORDS` 64, `mat_spec [f32;16384]`); Instance and downstream frame sections shift (+8192 words). Words 32..63 reserve clearcoat / sheen / iridescence / anisotropy / dispersion / ior / specular / transmission. `mat_prepare` accepts 32–64 words; omitted physical words take defaults (ior 1.5, specularIntensity 1.0, specularColor 1,1,1). `.bmat` v4 adds a `physical` array (words 32..56); import accepts v1–4.
- Implemented shading (GLSL↔MSL 1:1): clearcoat GGX lobe (words 32/33), dielectric F0 from ior/specularIntensity (`F0 = ((ior-1)/(ior+1))²·specularIntensity`, words 45/46) tinted by specularColor (words 47..49), and a sheen lobe (words 34/35/36..38) using the Charlie microfacet distribution + Neubert visibility (energy-conserving approximation), and anisotropic GGX (words 43/44) using the tangent frame rotated by anisotropyRotation (D_GGX_Anisotropic + Smith-correlated anisotropic visibility), and thin-film iridescence (words 39/40/42) tinting the specular Fresnel with an Airy two-interface interference reflectance at RGB wavelengths 650/550/450 nm. Dispersion/transmission are shaded in M10b (Wave 23).
- Hosts upload the physical uniforms (WebGL2 main/batch, GL main/batch) or read the 64-word material table (Metal). `web/wasm.js` ABI gate 13 and 64-word material API; native frame headers shifted.
- glTF import maps `KHR_materials_clearcoat` / `sheen` / `ior` / `specular` / `iridescence` / `anisotropy` / `transmission` / `volume` to spec words 32..56 (`gv_mat_phys_obj`); `GvMat.spec` is 64 words with physical defaults (ior 1.5, specularIntensity 1.0, specularColor 1,1,1) so extension-less materials keep correct F0. `tests/m10_gltf.test.mjs` verifies the mapping and defaults.
- `parity_m10phys` / `parity_m10physgl` (clearcoat + ior/specular spheres, all 4 modes) match at MAE 0.000 (Web↔Metal). `tests/abi.test.mjs` / `m2` / `perf` updated to ABI 13 / FRAME 4 / MATERIAL 4 / 64-word spec.

### Wave 23: M10b transmission + dispersion (FRAME 4, header word 92)

- Frame splits instances into opaque (transmission 0, no BLEND) → transmissive (transmission > 0, no BLEND, original order) → transparent (BLEND, depth-sorted). Header word 92 = transmissive_count; `frame_emit_entity` helper writes instances. Backward compatible (existing scenes transmissive_count 0).
- Transmission shading (GLSL↔MSL 1:1): camera-basis view-space normal → screen-space refraction offset sampling a scene-color copy; dispersion (word 50) scales per-channel offset for RGB 3-sample; Beer-Lambert attenuation `exp(-(1-attenuationColor)/attenuationDistance · thickness)` (words 52/53/54..56); mixed with the PBR color by transmission (word 51).
- Hosts render the scene into a linear offscreen target when transmissive_count > 0, copy the opaque color to a scene-color texture (WebGL2 blit to unit 13, Metal blit to texture 9 with encoder split + StoreAndMultisampleResolve, GL blit to unit 13), draw the transmissive pass sampling it, then transparent, then tonemap-present (aces + gamma + dither). `u_resolution` / `u_viewport_t` carry the scene size.
- `parity_m10trans` / `parity_m10transgl` (glass / dispersion / attenuation boxes over colored panels, lit) match within tolerance (Web↔Metal MAE 0.97, Web↔GL 0.001). `tools/make_m10_trans_scene.mjs` generates the scene.

### Wave 24: M11 AgX / Neutral tonemap (post mode 4/5)

- Post tonemap gains mode 4 (AgX) and mode 5 (Khronos PBR Neutral), GLSL↔MSL 1:1. AgX uses the inset/outset matrices + log2 encode + sigmoid contrast approx; Neutral uses the start-compression / desaturation peak remap. `TONEMAP_AGX` / `TONEMAP_NEUTRAL` constants; `post_add` accepts mode ≤ 5.
- `parity_m11agx` / `parity_m11neutral` (+ `gl`, lit) over bright emissive + metallic spheres match within tolerance (Web↔Metal MAE 0.62/0.64, Web↔GL 0.000). `tools/make_m11_tonemap_scene.mjs` generates the scenes.

### Wave 25: M11 SSAO (post op 4)

- Post op 4 = screen-space ambient occlusion: reconstruct view depth from a sampleable depth texture (clip-mode aware via `u_p1.z`), 12-sample golden-angle spiral hemisphere test with range check, distance fade, multiply into color. `POST_SSAO` constant; `post_add` accepts kind ≤ 4.
- Post depth attachments converted from renderbuffer to texture (WebGL2 / GL) so they are sampleable; Metal `_sceneDepth` stored (`MTLStoreActionStore`) and bound at texture 1 in post / present passes. `u_depth` sampler added to post shader.
- `parity_m11ssao` / `parity_m11ssaogl` (contact occlusion, lit) match within tolerance (Web↔Metal MAE 0.94, Web↔GL 2.21). Depth precision ratio (near/far) kept tight to avoid cross-clip-mode SSAO noise. `tools/make_m11_ssao_scene.mjs`.

### Wave 26: M11 depth of field (post op 5)

- Post op 5 = depth of field: clip-mode-aware view depth → circle of confusion `clamp(|z-focus|·aperture, 0, maxCoC)`, 12-sample Poisson-disk gather blur (symmetric kernel, orientation-independent). Params `u_p0=(focus, aperture, maxCoC, 0)`, `u_p1=(near, far, clipzo, 0)`. `POST_DOF` constant; `post_add` accepts kind ≤ 5. Reuses the SSAO depth-texture binding.
- `parity_m11dof` / `parity_m11dofgl` (focus on middle row, lit) match within tolerance (Web↔Metal MAE 0.99, Web↔GL 1.17). Blur strength kept moderate to limit cross-clip-mode edge divergence. `tools/make_m11_dof_scene.mjs`.

### Wave 27: M11 LightProbe SH9 ambient (ABI 14 / FRAME 5 / SCENE 11)

- Engine API `bs_lightprobe_set/read/clear/active` (ABI 14). `World.probe_sh[27]` + `probe_active`. Storage is coefficient-major `sh[i*3+c]` (i = 0..8, c = RGB), basis order `[L0, y, z, x, xy, yz, 3z²−1, xz, x²−y²]`, irradiance domain with A0 = 0.886227 / A1 = 1.023328 / A2 = 0.858086 pre-baked (UE4/Frostbite convention). Non-finite input is `BS_ERR_RANGE`.
- Frame packet v5: when a probe is active, 28 words are written at fixed offset 130880 (word 0 = active, words 1..27 = coefficients) and published through header section pair 120/121. Inactive leaves the pair 0 and the hemi path bit-identical to v4.
- Shaders: GLSL gains `u_probe_active` / `u_probe_sh[9]`; MSL `MainFrameUniforms` grows 3008 → 3168 bytes (`u_probe_sh_t[9]` + `u_probe_active_t`). Ambient selection precedence `env (IBL) > probe (SH9) > hemi`; the probe replaces the hemi ambient and ignores `ambient_intensity` (coefficients are absolute). The 9-term accumulation is textually identical in both shader sources; evaluated irradiance is clamped per-channel with `max(0, e)`.
- `.bscene` v11: top-level `"lightprobe":{"active":0|1,"sh":[27]}` written always; v ≤ 10 files lack the key and load with the probe off. `scene_clear` resets the probe.
- `parity_m11probe` / `parity_m11probegl` (cool top-lit SH band over spheres/box/ground, lit) match within tolerance (Web↔Metal MAE 0.91 p99 1, Web↔GL MAE 0.33 p99 0). `tools/make_m11_probe_scene.mjs` generates the scene.

### Wave 28: M12a physics broadphase (spatial hash, no ABI change)

- Uniform-grid spatial hash broadphase in `engine/physics.blood`: `broad_hash/broad_cell/broad_push/broad_sort/broad_span/broad_candidates`. Body AABB cells are hashed into 256 buckets, pair keys are radix-sorted into `broad_keys` ascending, and a per-bucket bitset (`broad_mark`) removes duplicates, so the candidate stream is a subset of the old O(n²) pair stream. The narrow phase is untouched.
- World grows `broad_keys/broad_keys2/broad_hist/broad_head/broad_hcnt[256]/broad_mark` (+512 bytes); `bs_world_size()` = 31694392.
- Bit-identical to brute force: `tools/check_broad_equivalence.mjs` replays 4 seeds × 480 steps against the pre-broadphase engine (loaded via `BS_REF_ENGINE`) and asserts byte-equal snapshots. All existing physics tests (including the §18 physics suites) pass unchanged.

### Wave 29: M12b OBB continuous collision (CCD) + velocity API (ABI 15)

- `entity_set_velocity` / `entity_read_velocity` (`bs_entity_set_velocity` / `bs_entity_read_velocity`, ABI 15; 208 exports): NaN/Inf input `BS_ERR_RANGE`, bodyless or static body `BS_ERR_STATE`; setting velocity wakes the body.
- Swept-collision pass after position correction (substep stage 7b): gate on body displacement² ≥ `CCD_MIN_DISP_SQ` and per-pair `ccd_fast_enough` (relative sweep displacement² > 4·size_sum²; size_sum = r+r, r+minhalf, minha+minhb). Sphere-sphere solves the exact quadratic; sphere-box sweeps the exact slab in the box-local frame (conjugate rotation); box-box uses a conservative bounding-sphere window plus 4 lerp probes through `box_box_manifold`; planes self-gate on start-separated/end-penetrating. Rewind lerps only dynamic bodies to the contact time; box rotations stay at the end pose; kinematics are not rewound.
- Slow scenes remain bit-identical (the equivalence harness passes 4 seeds with CCD compiled in): the gate never fires below the fast-moving threshold.
- Tests `tests/m12_ccd.test.mjs`: velocity roundtrip/error codes, v=−160 sphere vs thin box no tunnel, v=−300 sphere vs plane no penetration, slow fall still rests. Reference HEAD tunnels both fast cases; ABI bumped 14 → 15 (`web/wasm.js` gate, `tests/abi.test.mjs`).

### Wave 30: M12c named scene slots in the editor (no core change)

- `web/editor.js` scene-slot manager in the topbar file actions (`#btn-scenes`): capture the current scene into a named slot (≤ 8, auto-name `scene-N`), load and delete slots. Slots persist in `localStorage` (`bloodstone.sceneSlots.v1`, base64 of the `.bscene` bytes); quota failure notifies and leaves existing slots intact.
- Load records one undo entry (`scene-slot-load`) and refreshes the scene list and inspector. e2e section 24 (`tools/e2e.mjs`) covers capture → reload → delete with zero console errors.

### Wave 31: M12d platform verification — Linux/X11 runtime, Wayland, Windows (no engine change)

- `native/gl/platform_wayland.c`: EGL-on-Wayland host (`EGL_PLATFORM_WAYLAND_KHR`, `wl_egl_window`, libdecor toplevel with configure/close, xkbcommon keyboard, pointer button/axis with v120 wheel accumulation). `visible=0` falls back to `EGL_PLATFORM_SURFACELESS_MESA` with a pbuffer/surfaceless context. `native/gl/build.sh` selects it via `BSG_PLATFORM=wayland` (links `-lwayland-client -lwayland-egl -lEGL -lxkbcommon -ldecor-0`).
- Verified in a Debian trixie container (`bs-verify`): built host under Weston headless with llvmpipe (windowed frame loop runs), plus the existing X11 path under Xvfb (`verify-gl: ok`, offscreen 4 views + windowed 300-frame perf line).
- `tools/build_windows_cross.sh`: Docker cross-build producing `dist/bloodstone-gl-win.exe` (PE32+ console, mingw-w64, static) and `dist/bloodstone.dll` (PE32+ DLL, `blood build --target windows-x64 --emit cdylib` linked with xwin-splat MSVC/SDK libs via `LIB=...;...`). Real-hardware execution remains unverified by design.
- `native/gl/build_windows.ps1` fixed to compile the full dependency set (gltf_images.c, decode.c, meshopt, basis + zstd, draco) that the host link requires.
- Real bug found via mingw `-Warray-bounds`: `glrenderer.c` `TEX_UNIT_COUNT` was 11 while unit 13 (`scene_copy_tex`) is bound; raised to 14 (mac and Linux GL hosts rebuilt and re-verified).

## 20. Known Constraints and Future Work

- Capacities are fixed; overflow is an error (table in §5.1). To increase capacity, update the array lengths in `world.blood` and the capacity table together and raise the ABI version. The size of `World` is obtained via `bs_world_size()` (31694392 bytes as of ABI 15).
- Textures / PBR maps / transparency / IBL / fog / skybox were implemented at M2; instancing / LOD / sprites / particles / post at M3; animation / skinning / morphs at M4; full glTF / OBJ / STL / PLY / fly at M5; EXT_meshopt_compression and the glTF rotation channel during M6; HDR render targets with host drawing at M7; `KHR_texture_transform` rotation, CUBICSPLINE animation, animation-driven kinematic bodies, and KTX2/Basis compression at M8; Draco mesh compression (host decoder + engine accessor remap) at M8a; point-cube / cascaded / variance shadows at M9; the 64-word physical material spec with clearcoat + ior/specularIntensity Fresnel at M10a. Animation excludes entities with static/dynamic rigid bodies. The glTF binary scratch area is fixed at 768KiB.
- Shadows use up to 4 slots (`MAX_SHADOWS`). Directional/spot use a single 2048² face; point lights use a 6-face 1024² cube atlas (M9a); directional lights may use cascaded shadow maps (4 cascades, M9b) or variance shadow maps (RG16F moments + separable blur + Chebyshev clamp, M9c). Hemisphere lights cast none. The shadow VP is determined by a fixed target and range independent of the camera (directional ±18 / 1..70; spot by cone and range); CSM cascades fit the camera frustum and re-render on camera move.
- Raycast uses triangle intersection only, with no AABB broadphase or BVH. Hit count is up to 16 (`bs_raycast`); `bs_pick` returns only the nearest 1.
- An entity with a rigid body must be a root (`bs_entity_set_body` on an entity with a parent is `BS_ERR_STATE`). Physics does not write a body's world pose directly into the entity's local pose; it syncs as the root's transform.
- Camera operations (orbit/pan/zoom/tick) increase `camera_revision` (separated from `scene_revision` at ABI 7). The shadow cache is decided by the core-computed hash (header words 87..90, camera excluded), so moving only the camera does not re-render shadows. With a static scene and camera the shadow pass is skipped.
- The editor edits transforms via numeric input and a 3D gizmo (translate / rotate / scale, axis-constrained drag, world axes). A gizmo operation is recorded as one undo-stack entry.
- Undo/redo: a scene snapshot stack (limit 128, identical operations coalesced within a 1-second window). Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y and toolbar buttons.
- Rotation offers six Euler orders (XYZ / XZY / YXZ / YZX / ZXY / ZYX, named by application order). Internally quaternion; switching order reinterprets while preserving the displayed angles. At gimbal lock, one degree of freedom is fixed to 0 for restoration (roundtrip verified).
- When a material has an albedo map, the sampler UI (Wrap S/T, Mag, Min) edits `bs_texture_set_sampler`.
- The file-load limit is the same 8MiB as the core (embedded images 4MiB).
- Physics is single-threaded; the broadphase is a spatial hash grid over body AABB cells (M12a, Wave 28) with a conservative bounding-sphere pre-reject in the narrow phase, and it reproduces the old brute-force results bit-identically.
- Entity names are up to 64 bytes (UTF-8). Scene load and glTF import truncate.
- The Windows native host (Win32/WGL) is cross-build-verified in Docker (`tools/build_windows_cross.sh`: mingw-w64 host exe + `blood --target windows-x64 --emit cdylib` DLL linked against xwin-splat MSVC/SDK libs). Running on real Windows hardware remains unverified.
- The Linux OpenGL host supports X11 (default) and Wayland (`BSG_PLATFORM=wayland`, Wave 31). Offscreen (`--offscreen`) uses EGL surfaceless on the Wayland build; the X11 build runs offscreen inside Xvfb. Wayland was runtime-verified under Weston headless with llvmpipe.
- The macOS OpenGL host is offscreen-only. For a window use the Metal version `bloodstone-view`.
- The OpenGL host's shadow display tends to differ from Metal / WebGL2 by a 1-texel width at shadow boundaries, and p99 may exceed the §11.9 threshold (§11.10). lit / albedo / normal match.
- Building on Linux requires Clang 16 or later (a Blood requirement). clang 14 on Ubuntu 22.04 cannot build.
- Implemented: M4 animation / skinning / morphs; M5 full glTF / OBJ / STL / PLY / fly; M6 EXT_meshopt_compression / glTF rotation channel / transform gizmo / undo-redo / Euler-order selection / sampler editing UI / audit optimizations; M7 HDR render targets with host drawing; M8 `KHR_texture_transform` rotation / CUBICSPLINE / animation-driven kinematic bodies / KTX2-Basis transcoder; M8a Draco mesh compression (host C+wasm decoder, engine accessor remap, 3-host parity). Implemented later: M9 point-cube / cascaded / variance shadows; M10a/b physical materials + transmission / dispersion; M11 AgX / Neutral tonemap, SSAO, DOF, LightProbe; M12a spatial-partition broadphase, M12b OBB continuous collision + velocity API, M12c editor scene slots, M12d Wayland native + EGL surfaceless + Windows cross-build verification; M16 FBX (ufbx host wasm) / USD (.usdc crate + .usda pure-JS reader) host loaders bridged into glTF import with a cross-format pixel-parity gate (§13.3.2; USDZ / composition arcs / FBX blend shapes unsupported). I37 compute-cull prototype: `shaders/wgsl/cull.wgsl` mirrors the CPU cull of `bs_cull_set_mode` on the WebGPU host behind the `&cullgpu=1` opt-in, verified word-for-word headlessly (`tests/m17_cull.test.mjs`, Math.fround mirror) and byte-for-byte against CPU ground truth in the live browser; culling stays engine-side so all hosts still consume the identical compacted frame (ABI unchanged). Future work: BVH / broadphase for raycast, multi-threaded physics.
