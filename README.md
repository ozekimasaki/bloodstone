# Bloodstone

**English** | [日本語](README.ja.md) | [中文](README.zh.md)

![Bloodstone — BLOOD 3D ENGINE (PHYSICS · SHADERS · WEBGL2 / WEBGPU / METAL / OPENGL 3.3)](assets/brand/bloodstone-banner.png)

[![Bloodstone intro film (30 s)](assets/brand/intro-poster.png)](https://ozekimasaki.github.io/bloodstone/assets/intro.mp4)

*30-second intro — one core, four renderers, pixel-identical. Real engine renders throughout. [Watch](https://ozekimasaki.github.io/bloodstone/assets/intro.mp4) · [editable source](intro-film/).*

A 3D engine written in [Blood](https://blood-lang.org/) 0.0.22 with a shared core and four rendering backends: WebGL2 and WebGPU in the browser, macOS Metal, and OpenGL 3.3 for Linux (X11 and Wayland) and Windows.
It includes rigid-body physics with a hash-grid broadphase and swept continuous collision detection, PBR shading with texture maps, alpha mask/blend transparency, image-based lighting, fog and skyboxes, hierarchy and Group nodes, multiple cameras and light kinds, shadows, scene save/load, glTF import with embedded images, host-side FBX / USD import, animation state machines with notify events and root motion, deterministic frustum culling, an editor UI with saved scene slots, and native viewers.

- The core (ECS, physics, meshes, materials, lights, cameras, scenes, glTF, frame generation) is a single Blood module exposed through 247 `bs_*` C ABI functions (ABI version 18, frame packet version 6, scene format version 13, material format version 4).
- Fixed capacity with no dynamic allocation: 1024 entities, 128 physics bodies, 128 meshes, 256 materials, 8 cameras, 32 light slots (per-kind limits 4 directional, 8 point, 8 spot, 2 hemisphere), 4 shadow slots (directional/spot 2048², point 6-face 1024² cube atlas), and 64-byte names. `engine/` does not use `Vec<`, `HashMap`, or `unsafe`.
- M1 foundation: parent-child hierarchy with Group nodes, 16-bit layers, an 8-camera pool (orbit, perspective, orthographic), four light kinds with per-light layers and two shadow maps, triangle-mesh raycasting with layer masks, `.bscene` v2 that still reads v1, and glTF node hierarchies.
- M2 rendering: PNG/JPEG textures with deterministic mipmaps and sRGB handling, albedo/metalRough/normal/occlusion/emissive maps, vertex colors, UV transforms, MASK/BLEND alpha modes with far-to-near sorting, an unlit Basic material, two environment cube slots with GGX split-sum IBL and a CPU BRDF LUT, solid/procedural/cube skyboxes, and linear/exp2 fog — identical across all three hosts.
- WebGL2 and Metal draw the same frame packet and match pixel-for-pixel across all four display modes (MAE 0.000/255) for the physics showcase scene, the M1 scene (hierarchy, spot light, hemisphere light, two shadow slots), and the M2 scene (textures, blend, mask, IBL, fog, skybox). The OpenGL 3.3 host matches within the filtered-texture tolerance (MAE 0.138/255 on the M2 lit view).
- A browser WebGPU host (`web/wgpu.js`) draws the same frame packet; add `?backend=webgpu` to select it (the default stays WebGL2). Parity scenes measure MAE <= 2.64/255 against the WebGL2 host with zero console errors; the byte-identical offscreen gate remains WebGL2 / Metal / OpenGL 3.3.
- A portable OpenGL 3.3 native host (`native/gl/`) uses only OS windowing APIs for Linux (X11/GLX and Wayland/libdecor) and Windows (Win32/WGL). It shares the same frame packet, HUD, and CLI. Linux is verified on both X11 (Xvfb) and Wayland (Weston headless); Windows artifacts are build-verified via a Docker mingw + xwin cross-build (`tools/build_windows_cross.sh`) but not run on real hardware.

## Screenshots

Every image below was rendered by the engine itself; none are mockups. They are excerpts from the images written to `tests/fixtures/out/` by the test scripts, plus the Xvfb window capture of the Linux HUD, copied to `assets/screenshots/`.

![WebGL2 showcase](assets/screenshots/showcase-webgl2.png)

*WebGL2 showcase (1440×900): physics, PBR-style materials, shadows, grid, and HUD.*

|  |  |
| --- | --- |
| ![Editor (WebGL2)](assets/screenshots/editor-webgl2.png) | ![macOS native viewer (Metal)](assets/screenshots/native-macos-metal.png) |
| Editor view: scene list, inspector, material editing (WebGL2, 1440×900) | macOS native viewer (Metal / AppKit, 1280×832) with fps and p95 in the HUD |
| ![Linux OpenGL 3.3](assets/screenshots/linux-opengl.png) | ![Four display modes](assets/screenshots/display-modes.png) |
| Linux native (X11/GLX + OpenGL 3.3, Mesa llvmpipe) offscreen render (800×600) | Four display modes (lit / albedo / normal / shadow, from top-left), offscreen renders from the Metal native viewer |

![Linux native viewer window HUD](assets/screenshots/linux-opengl-hud.png)

*Linux native viewer window launched under Xvfb with the HUD (X11/GLX + OpenGL 3.3, Mesa llvmpipe, 1024×768).*

## Layout

```
engine/          Shared Blood core (world, ecs, physics, mesh, material, light, camera, scene, gltf, json, frame, showcase, strings, api, tests)
shaders/glsl/    GLSL for WebGL2 / OpenGL 3.3 (main, shadow, sky, lines, fullscreen)
shaders/msl/     MSL for Metal (all passes in one file)
web/             WebGL2 host (wasm wrapper, GL renderer, showcase / editor UI, icons, CSS)
native/          Objective-C Metal viewer (AppKit, HUD, offscreen CLI)
native/gl/       Portable OpenGL 3.3 host (C, X11/GLX, Wayland, Win32/WGL, CGL, HUD, offscreen CLI)
native/image_decode/  Shared PNG/JPEG -> RGBA8 decoder (stb_image), built for native hosts and wasm
materials/       13 .bmat material definitions and index.json
assets/          sample.glb (import test), brand/ (logos, banner, social preview), screenshots/ (real renders used in the README)
tests/           Blood unit tests, Node ABI tests, parity, image checks, performance tests, fixtures
tools/           build.sh, verify.sh, verify-native.sh, verify-gl.sh, e2e.mjs, serve.mjs, make_sample_glb.mjs
docs/            PRD.md / SPEC.md (English), PRD.ja.md / SPEC.ja.md (Japanese originals)
dist/            Build outputs (gitignored)
```

## Requirements

- Verified on macOS 27.2 (Apple M5, arm64)
- Blood 0.0.22 (`~/.blood/bin`)
- Xcode Command Line Tools (clang 21, Metal / AppKit frameworks)
- Node.js 26.13
- Python 3 and Pillow (`tests/parity.py`, `tests/image_check.py`)
- ego-browser (browser E2E and performance tests)

For the Linux / Windows native host:

- Linux: clang 16 or later (verified with clang 18 on Ubuntu 24.04), `libx11-dev`, `libgl-dev`, an X11 display (headless verification uses Xvfb with Mesa llvmpipe), Blood 0.0.22, `python3-pil` (for verification), a TTF/OTF font with Latin glyphs for the HUD text (for example Noto Sans CJK or DejaVu Sans; a Japanese font is not required). For the Wayland build (`BSG_PLATFORM=wayland`) use `libwayland-dev`, `libegl-dev`, `libdecor-0-dev`, `libxkbcommon-dev` in place of `libx11-dev`
- Windows: Visual Studio Build Tools (`cl` or `clang-cl`), Blood 0.0.22, an OpenGL 3.3 GPU driver. Build-verified via the Docker mingw + xwin cross-build (`tools/build_windows_cross.sh`); not run on real Windows hardware.

## Building

Run from the repository root.

```
export PATH="$HOME/.blood/bin:$PATH"
./tools/build.sh      # dist/bloodstone.wasm, dist/libbloodstone.a, dist/bloodstone.h
./native/build.sh     # the above plus dist/bloodstone-view
```

`tools/build.sh` runs `blood check`, then `blood build --release` to emit the wasm (cdylib), the static library, and the header. `native/build.sh` calls `tools/build.sh` and then links the native viewer with `clang -fobjc-arc`. Unit tests are run in both debug and `--release` modes (`blood test` and `blood test --release`).

### Portable OpenGL 3.3 host (Linux / macOS)

```
./native/gl/build.sh          # dist/bloodstone-gl
```

- If `dist/libbloodstone.a` and `dist/bloodstone.h` are missing, or any `engine/**/*.blood` file is newer than the archive, the script rebuilds the static library with `blood build --release` first. Otherwise it only compiles and links the C sources.
- To use Blood from another location, run `BLOOD=/path/to/blood ./native/gl/build.sh`. Override the C compiler with `CC`.
- On Linux the link uses `-lGL -lX11 -lm -ldl`. On Ubuntu 24.04 install `sudo apt install clang libx11-dev libgl-dev`.
- On macOS the binary is built as CGL offscreen-only (use the Metal viewer `dist/bloodstone-view` for a window).
- Wayland: `BSG_PLATFORM=wayland ./native/gl/build.sh` builds `dist/bloodstone-gl-wayland`, linking `-lwayland-client -lwayland-egl -lEGL -lxkbcommon -ldecor-0`. With no libdecor plugins installed the window opens undecorated, which is fine for headless verification.

### Windows (Win32/WGL)

Run in a Visual Studio Build Tools (`cl` or `clang-cl`) developer command prompt.

```
powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
```

- Creates the DLL with `blood build bloodstone --target windows-x64 --emit cdylib -o dist\bloodstone.dll`, then compiles the host sources (`glmain.c`, `glrenderer.c`, `glhud.c`, `glfuncs.c`, `glio.c`, `bsapi_dll.c`, `platform_win32.c`) plus the image/geometry decoders (meshopt, Basis, Draco) and links against `opengl32.lib user32.lib gdi32.lib` to produce `dist\bloodstone-gl-win.exe`.
- At runtime the EXE loads `bloodstone.dll` with `LoadLibraryA`. Search order: the `BLOODSTONE_DLL` environment variable, the folder containing the EXE, then PATH.
- Not verified on real Windows hardware; `tools/build_windows_cross.sh` proves the same source set links to a PE32+ EXE and DLL via Docker mingw + xwin.

## Running

### Web

```
node tools/serve.mjs --port 4173
```

Open `http://localhost:4173/` (302 redirect to `/web/`). `file://` does not work because wasm and fetch fail there, so always go through the server.

| URL | Contents |
| --- | --- |
| `/web/` or `?mode=showcase` | Showcase: top bar, playback controls, display modes, control hints, switch to editor. |
| `?mode=editor` | Editor: scene list, inspector, add / delete, file import / export. |
| `?mode=plain&w=800&h=600&steps=180&view=lit` | Render-only mode for verification, no UI. `scene=<URL>` loads a `.bscene`; `gltf=<URL>` loads a `.glb`. Signals completion via `__bloodstoneReady` / `__bloodstoneError`. |

In normal mode, `window.__bloodstone` exposes `{ stats, state }`.

### Native (macOS Metal)

```
./dist/bloodstone-view
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-view --offscreen out.png --scene scene.bscene
./dist/bloodstone-view --offscreen out.png --gltf assets/sample.glb
```

- Command line: `[--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>] [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]`
- Shader search order: environment variable `BLOODSTONE_SHADERS` → `<executable dir>/../shaders/msl/shaders.metal` → `shaders/msl/shaders.metal` in the current directory
- Exit codes: 0 success, 2 invalid arguments, 3 Metal initialization failed, 4 shader compilation failed, 5 Blood error, 6 image write failed, 7 scene / glTF load failed
- Offscreen PNGs are 800×600 by default, RGBA8, alpha 255, sRGB

### Native (Linux / Windows, OpenGL 3.3)

```
./dist/bloodstone-gl
./dist/bloodstone-gl --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-gl --offscreen out.png --scene tests/fixtures/out/parity.bscene --view shadow
xvfb-run -a ./tools/verify-gl.sh     # headless verification on Linux
```

- Same command line as the Metal viewer: `[--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>] [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]`
- Exit codes: 0 success, 2 invalid arguments, 3 OpenGL context / renderer initialization failed, 4 shader conversion or compilation failed, 5 Blood error, 6 image write failed, 7 scene / glTF load failed
- On Linux even offscreen rendering needs an X11 display (use `xvfb-run -a` when DISPLAY is unset). Without DISPLAY it exits with code 3 and prints `Could not connect to the X11 display (check DISPLAY)`.
- On macOS `bloodstone-gl` is offscreen-only; launching it windowed prints `The OpenGL host on macOS is offscreen-only. Use the Metal viewer (bloodstone-view) for a window.` and exits with code 3.
- Shader search order: environment variable `BLOODSTONE_SHADERS` → `<executable dir>/../shaders/glsl` → `shaders/glsl` in the current directory
- Font search order: environment variable `BLOODSTONE_FONT` → Linux: Noto Sans CJK, DejaVu Sans / Windows: Yu Gothic, Meiryo, MS Gothic, Arial / macOS: Hiragino Sans, Arial Unicode. All HUD text is English, so any TTF/OTF with Latin glyphs works and a Japanese font is not required. If none is found, the HUD is disabled and the program continues.
- The Windows build searches for `bloodstone.dll` in `BLOODSTONE_DLL`, the EXE folder, then PATH.
- Instead of the Metal viewer's popup, the HUD cycles display modes with a button (click, or keys 1–4): `Lighting`, `Albedo`, `Normal`, `Shadow`.
- All UI text (web and native HUD, buttons, notifications, error messages and CLI messages) is English. PRD/SPEC are maintained in English (Japanese originals preserved as docs/PRD.ja.md and docs/SPEC.ja.md); code comments remain Japanese.

## Controls

### Shared (Web and native)

| Input | Action |
| --- | --- |
| Left drag | Orbit camera |
| Right drag / Shift + left drag | Pan camera |
| Wheel / scroll | Zoom camera |
| Click (movement under 4px) | Select the clicked entity |
| Space | Play / pause |
| `.` | Advance one step |
| R | Reset physics (camera stays put) |
| A | Toggle auto-orbit |
| 1–4 | Display mode (Lighting / Albedo / Normal / Shadow) |
| Esc | Clear selection |
| Delete / Backspace | Delete the selected entity (editor only) |
| H | Toggle the HUD (native only) |
| F | Toggle fly camera (perspective). Pointer lock + mouse look on Web; drag look on native |
| W / A / S / D | Fly forward / left / back / right (fly mode) |
| Q / E | Fly down / up (fly mode) |
| Shift | Fly 3x speed (fly mode) |
| Esc | Exit fly mode (also clears selection when not flying) |

### Web-specific

- Touch: one-finger drag orbits, two-finger pinch zooms, two-finger drag pans.
- Shortcuts are disabled while an input field or select list has focus.
- Editor: transform gizmo (move / rotate / scale with axis-constrained drag), undo / redo (Ctrl+Z / Ctrl+Shift+Z, 128-step snapshot stack), six Euler rotation orders, per-texture sampler editing, scene list (visibility, selection, delete, indented hierarchy rows with a group mark, add sphere / box / plane / torus / group, glTF import), inspector (name up to 64 bytes, position / rotation / scale, parent and layer, visibility and shadow casting, material select / duplicate / export / import, material parameters, physics body add / remove / edit, gravity, restitution scale, time scale, pulse, cameras: add perspective / orthographic, use, remove, field of view, orthographic height, match orbit view, lights: add spot / hemisphere, edit color / ground color / intensity / range / cone / shadow, remove), `.bscene` save / load, new scene.
- Files larger than 8 MiB are rejected by the editor, matching the core `MAX_SCENE_BYTES`; embedded glTF images are capped at 4 MiB. Failures appear in the top-center notification area (`role="alert"` for errors) in English.
- Below 900px the side panels become drawers; below 520px buttons show icons only. No horizontal scroll down to 360px wide.
- Under `prefers-reduced-motion: reduce`, auto-orbit starts at 0 and UI transitions are disabled. Physics does not advance until you press play.

## Verification

### Full run

```
./tools/verify.sh
```

Results from the 2026-12-30 run (after M1; all 10 steps passed, exit code 0):

| Step | Result |
| --- | --- |
| 1. Blood version | 0.0.22 |
| 2. Build | wasm, static library, and native all succeeded |
| 3. Static checks | no `Vec<`, `HashMap`, or `unsafe` in `engine/` |
| 4. `blood check` | ok |
| 5. `blood lint` | 0 findings |
| 6. `blood test` (debug + release) | all 39 passed; the release uncached run reported `executed=39 passed=39 failed=0` |
| 7. Node ABI tests | 13 passed |
| 8. Parity (WebGL2 vs Metal) | both scenes (`parity.bscene` and `parity_m1.bscene`), all 4 display modes: MAE 0.000/255, p99 0/255, pixels over 24/255 diff 0.00% |
| 9. Browser E2E | 34 passed, 0 failed (0 console errors) |
| 10. Native verification | offscreen 4 display modes at 800×600 (RGBA, alpha 255, non-uniform); 5 invalid-argument cases exit 2; 4 load-failure cases exit 7; two renders of the same scene are byte-identical (444146 bytes); windowed launch succeeded and printed `perf: frames=300 avg_ms=16.94 p95_ms=17.63 max_ms=103.18 fps=59.0 substeps=2` and `perf-detail: cpu_avg_ms=0.360 cpu_p95_ms=0.694 gpu_avg_ms=1.222 shadow_passes=304 shadow_skips=0` (60 Hz display; see the M1 runs in Performance) |

Running checks individually:

```
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_NO_VERDICT_CACHE=1 blood test   # actually run the 39 Blood unit tests
node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/image_decode.test.mjs   # Node suites
python3 tests/parity.py               # pixel comparison between WebGL2, Metal and OpenGL 3.3
node tools/e2e.mjs                    # browser E2E (ego-browser)
./tools/verify-native.sh              # native verification
node tests/perf.mjs                   # performance tests (ego-browser, 24 criteria)
./tools/verify-gl.sh                  # portable OpenGL host verification (Linux via xvfb-run -a, macOS offscreen only)
```

### Portable OpenGL host (`./tools/verify-gl.sh`)

On Linux run `xvfb-run -a ./tools/verify-gl.sh`; on macOS run `./tools/verify-gl.sh` (offscreen part only). The Linux rows were recorded on 2026-12-28 before M1 and have not been rerun since; the macOS rows were rerun on 2026-12-30:

| Environment | Item | Result |
| --- | --- | --- |
| Ubuntu 24.04 (x86_64, clang 18, Mesa llvmpipe, Xvfb 1024×768, colima container) | Build | `blood build ... --emit staticlib` and `native/gl/build.sh` succeeded (`dist/libbloodstone.a`, `dist/bloodstone-gl`) |
| | Offscreen 4 display modes at 800×600 | lit / albedo / normal / shadow all succeeded, `image_check: ok` (RGBA, alpha 255, non-uniform) |
| | 5 invalid-argument / 4 load-failure cases | exit codes 2 / 7 |
| | Determinism | two renders byte-identical (486450 bytes) |
| | Windowed launch (X11) | 300-frame metrics line `perf: frames=300 avg_ms=236.72 p95_ms=250.00 max_ms=250.00 fps=4.2 substeps=6` (software rasterization on llvmpipe, so not a performance figure) |
| | HUD and input | Captured the Xvfb window (`assets/screenshots/linux-opengl-hud.png`): the English HUD (5 buttons `Pause`, `Step`, `Reset`, `Auto-orbit`, `Lighting`; `Selected: none`, `Entities 34 · Bodies 31 · Substeps 6`, `4 fps · p95 250.0 ms`), display-mode switching with key `4` (label `Shadow`), hiding the HUD with `h`, pausing via button click at 800×600 and with Space at 1024×768 (label changes to `Play`, substeps 0), and pressed-state styling |
| macOS 27.2 (Apple GL, CGL) | Offscreen | 4 display modes succeeded, `image_check: ok`, two renders byte-identical (487036 bytes), exit codes 2 / 7 |
| | M1 scene parity (`parity_m1.bscene`, vs WebGL2) | lit / albedo / normal: MAE 0.000/255, p99 0, diff > 24 0.00%; shadow: MAE 0.128/255, p99 0, diff > 24 0.13%; all within thresholds |
| | Windowed launch | Prints the offscreen-only notice and exits with code 3 |
| Wayland (Debian trixie container, Weston headless, llvmpipe) | Build and run | `BSG_PLATFORM=wayland` build succeeds; `dist/bloodstone-gl-wayland` renders 300 frames: `perf: frames=300 avg_ms=30.70 p95_ms=33.52 max_ms=43.66 fps=32.6 substeps=6` (software rasterization, so not a performance figure) |
| Windows | Cross-build (Docker, mingw + xwin MSVC libs) | `tools/build_windows_cross.sh`: `dist/bloodstone-gl-win.exe` links as PE32+ console and `blood build --target windows-x64` emits `dist/bloodstone.dll` as PE32+ DLL. Not run on real Windows hardware. |

Parity (`parity.bscene`, 800×600, compared against WebGL2 / Metal renders):

| Display mode | Linux Mesa GL MAE / p99 / diff > 24 | macOS Apple GL MAE / p99 / diff > 24 | Verdict |
| --- | --- | --- | --- |
| lit | 0.004 / 0 / 0.00% | 0.001 / 0 / 0.00% | Match |
| albedo | 0.001 / 0 / 0.00% | 0.001 / 0 / 0.00% | Match |
| normal | 0.004 / 0 / 0.00% | 0.002 / 0 / 0.00% | Match |
| shadow | 1.015 / 28 / 1.24% | 1.014 / 28 / 1.24% | 1-texel-wide difference along shadow boundaries; exceeds only the large-difference-pixel (<1%) criterion |

The shadow difference is identical on both OpenGL hosts (Apple GL and Mesa), and the OpenGL hosts agree closely with each other (lit 1174 pixels, albedo 8, normal 591, shadow 23; MAE 0.002–0.004/255). The OpenGL hosts keep the same `glPolygonOffset(1.5, 2.0)` as WebGL2. See SPEC 11.10 for details.

### Screenshots for visual review

Written to `tests/fixtures/out/` (gitignored).

- Web: `e2e-01-showcase.png`, `e2e-05-editor.png`, `e2e-13-375-inspector.png`, `e2e-13-800-scene.png`, `e2e-17-m1-ui.png` (M1 editor: cameras and lights), `e2e-errors.png` (error notifications), `perf-web-1440.png`, `perf-web-375.png`
- Web material before / after: `e2e-07-mat-before.png`, `e2e-07-mat-after.png`
- Native: `native-lit.png`, `native-albedo.png`, `native-normal.png`, `native-shadow.png`, `native-window-initial.png` (just after launch, no selection), `native-window-p95.png` (HUD fps and p95)
- Parity: `parity_web_*.png`, `parity_native_*.png`, `parity_m1_web_*.png`, `parity_m1_native_*.png`

### Native interactive checks

On 2026-12-28 we launched the Metal viewer window with the English HUD: buttons `Pause`, `Step`, `Reset`, `Auto-orbit`, the `Lighting` display-mode popup, `Selected: none`, `Entities 34 · Bodies 31 · Substeps 2`, and `60 fps · p95 17.5 ms` (`native-window-p95.png`, display at 60 Hz), and toggled auto-orbit with the `a` key.
Earlier on 2026-12-25, when the UI was still in Japanese, click selection in the window (selection AABB and HUD selection name), drag orbiting, and wheel zoom were confirmed with the mouse; the selection path is unchanged since then and is covered by the Web E2E click-selection check. When the screen is locked the OS does not deliver mouse clicks to the window.

## Performance

Measurement environment: Apple M5, macOS 27.2.1, Node.js 26.13, ego-browser's bundled Chromium, Blood 0.0.22. The latest measurements below ran on an external 1920×1080 display at 60 Hz, so interactive frame times are dominated by vsync (16.67 ms). Earlier measurements on the built-in 3024×1964 display (up to 120 Hz) are kept as a separate row for comparison.

Build profile: the distribution artifacts and all measured builds use `blood build --release`.

### Web (`node tests/perf.mjs`)

The showcase (`?mode=showcase`, 34 entities, 31 bodies, auto-orbit enabled) runs interactively; values cover the most recent 300 frames after 300 frames have elapsed. `cpu_avg` / `cpu_p95` are the per-frame CPU time of the render loop (physics, frame build, and draw submission).

| Condition | Resolution | Display | Avg fps | Avg frame time | p95 | CPU avg / p95 | Canvas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1440×900 DPR 1 | 1440×900 | 60 Hz | 60 | 16.67 ms | 17.6 ms | 0.196 / 0.4 ms | 1440×828 |
| 1440×900 DPR 2 (reference) | 1440×900 | 60 Hz | 60 | 16.77 ms | 17.5 ms | 0.209 / 0.5 ms | 2880×1656 |
| 1440×900 DPR 1 (earlier run) | 1440×900 | 120 Hz | 120 | 8.33 ms | 10.0 ms | — | 1440×828 |
| 1440×900 DPR 2 (earlier run) | 1440×900 | 120 Hz | 120 | 8.33 ms | 10.1 ms | — | 2880×1656 |

Display mode is Lighting. At 60 Hz the p95 is 17.5–17.6 ms against a 16.67 ms vsync interval; the test allows up to 18.7 ms when fps is at least 60 (vsync pacing allowance calibrated in M3, SPEC §18).

Physics step with 128 bodies (1 static plane + 127 dynamic spheres), 300 runs per condition, reset before each measurement.

| Condition | Substeps | Avg | p95 | Max |
| --- | --- | --- | --- | --- |
| `physicsStepOnce()` | 1 | 0.086 ms | 0.2 ms | 0.3 ms |
| `physicsStep(1/60)` | 2 | 0.098 ms | 0.2 ms | 0.3 ms |
| `physicsStep(0.05)` (clamp limit) | 6 | 0.227 ms | 0.4 ms | 0.7 ms |

Frame generation + mesh sync (128 entities, 1440×900, 300 runs): avg 0.011 ms, p95 0.1 ms, max 0.1 ms.

Stress scenario: 256 entities (floor + 255 primitives), 128 bodies, 9 lights. 90 frames stepping with dt = 0.05 (6 substeps), then 60 paused frames.

| Measurement | Avg | p95 | Max |
| --- | --- | --- | --- |
| Physics per frame (6 substeps) | 0.262 ms | 0.5 ms | 0.6 ms |
| `buildFrame` (256 entities) | 0.010 ms | 0.1 ms | 0.1 ms |
| Web draw submission (`renderer.render`) | 0.139 ms | 0.2 ms | 3.0 ms |

Shadow cache in the stress scenario: while the scene moves, 29 of 90 frames redraw the shadow map and 61 skip it (bodies fall asleep, so the cache key stops changing); when paused, 0 of 60 frames redraw it (60 skips). Shadow draws on a redraw frame are 255 (the floor has `cast_shadow = 0`), scene draws 256, sky 1; a skipped frame has shadow draws 0, scene draws 256, sky 1.

M1 checks in the same script:

- Two shadow slots (directional + spot, one caster): the first frame has 1 shadow pass with 2 shadow draws and 2 scene draws, the two shadow slots in the frame v2 section table have different finite view-projection matrices, and the following static frame skips the shadow pass (0 passes, 1 skip).
- Light caps: directional accepts 3 more after the default light (4 total), point 8, spot 8, hemisphere 2 (22 lights total); one more of each kind returns `BS_ERR_CAPACITY`; removing a light frees its slot.
- `summary` contains `web1440`, `web1440Dpr2`, `stress`, and `m1`.

### Metal (native viewer)

Window 1280×800 (Retina drawable 2560×1600), showcase. The `perf:` and `perf-detail:` lines are printed to stdout when 300 frames are reached. `cpu_avg` excludes waiting for the drawable; `gpu_avg` is the average GPU command-buffer time.

| Run | Display | Avg frame time | p95 | Max | Avg fps | Substeps | CPU avg / p95 | GPU avg |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tools/verify-native.sh` (2026-12-30, M1, run 1) | 60 Hz | 16.94 ms | 17.63 ms | 103.18 ms | 59.0 | 2 | 0.360 / 0.694 ms | 1.222 ms |
| `tools/verify-native.sh` (2026-12-30, M1, run 2) | 60 Hz | 16.92 ms | 18.75 ms | 92.19 ms | 59.1 | 2 | 0.316 / 0.718 ms | 1.354 ms |
| `tools/verify-native.sh` (2026-12-29, before M1) | 60 Hz | 16.67 ms | 17.52 ms | 23.84 ms | 60.0 | 2 | 0.385 / 0.890 ms | 0.891 ms |
| Interactive launch (earlier) | 120 Hz | 8.34 ms | 9.29 ms | 9.38 ms | 120.0 | 1 | — | — |
| `tools/verify-native.sh` (earlier) | 120 Hz | 8.33 ms | 9.18 ms | 9.35 ms | 120.0 | 1 | — | — |

In the 2026-12-30 runs the renderer counted 304 and 303 shadow passes (300 measured frames plus startup frames) and 0 skips: the showcase moves every frame, so the shadow cache does not skip. Static or sleeping scenes skip the shadow pass (see the Web stress scenario). The average frame time is about 0.25 ms above the 16.67 ms vsync interval because of a startup spike (max 92–103 ms) and a display running at 60 Hz; CPU time did not increase compared with the run before M1 (0.32–0.36 ms vs 0.385 ms). The 18.75 ms p95 in run 2 is slightly above the 17.7 ms allowance; run 1 was 17.63 ms.

The HUD reads `120 fps · p95 9.2 ms` on a 120 Hz display; on a later launch with the display at 60 Hz it read `60 fps · p95 17.5 ms` (`native-window-p95.png`).

If the display is asleep, MTKView's display link stops and neither frames nor the `perf:` line appear. `tools/verify-native.sh` wakes the display with `caffeinate` only during measurement, catches the `perf:` and `perf-detail:` lines, and prints them.

### Against targets

| Target | Measured | Verdict |
| --- | --- | --- |
| Web average 60fps or more | 60 fps at 60 Hz (both DPR 1 and DPR 2; vsync-bound) | Met |
| 95th percentile 16.7 ms or less (17.7 ms allowed at 60 Hz vsync) | Web 17.6 ms at 60 Hz (10.0 ms on 120 Hz) | Met |
| Web 60 Hz with M1 | 60 fps, 17.6 ms | Met |
| Metal 60 Hz with M1 | run 1: 59.0 fps, 17.63 ms; run 2: 59.1 fps, 18.75 ms (startup spike 92–103 ms) | Run 1 met; run 2 slightly above the p95 allowance |
| Under 1 ms per frame for 128 bodies at up to 6 substeps | avg 0.227 ms, p95 0.4 ms | Met |
| Frame generation and mesh sync under 0.5 ms | avg 0.011 ms | Met |
| Stress: physics under 1 ms avg (128 bodies, 6 substeps) | avg 0.262 ms | Met |
| Stress: `buildFrame` under 0.5 ms avg (256 entities) | avg 0.010 ms | Met |
| Stress: Web draw submission under 0.5 ms avg | avg 0.139 ms | Met |
| Static scene skips shadow redraws | 0 passes in 60 frames (60 skips) | Met |
| Two shadow slots (directional + spot) in one frame | 1 pass, 2 shadow draws, 2 scene draws; static frame skips | Met |
| Light capacity limits | 4 / 8 / 8 / 2 per kind, 22 total, `BS_ERR_CAPACITY` on overflow | Met |
| Textured scene (64 entities, 4 textures): Web draw submission under 1 ms avg / 2 ms p95 | avg 0.037 ms, p95 0.1 ms; texture cache stable across 60 frames | Met |
| M2 parity (WebGL2 vs Metal, textures/blend/mask/IBL/fog/skybox) | MAE 0.000–0.001/255, p99 0, large diffs 0.00% | Met |

## Feature comparison with Three.js

"Three.js class" here means coverage of core 3D features and identical results across three hosts, not API compatibility.

| Feature | Bloodstone | Three.js |
| --- | --- | --- |
| Scene graph, groups, layers | Yes | Yes |
| Multiple cameras, perspective / orthographic | Yes | Yes |
| PBR with 5 texture maps, tangents, vertex colors | Yes | Yes (MeshStandardMaterial) |
| Physical material: clearcoat + ior / specularIntensity Fresnel (64-word spec) | Yes (M10a) | Yes (MeshPhysicalMaterial) |
| Transmission + dispersion + attenuation (scene-color refraction) | Yes (M10b) | Yes (MeshPhysicalMaterial) |
| Alpha mask / blend with depth sorting | Yes | Yes |
| IBL, skybox, fog | Yes | Yes (PMREMGenerator for IBL) |
| LightProbe SH9 ambient (probe replaces hemi, 3-host parity) | Yes (M11) | Yes (LightProbe, SH3 only)|
| Instancing (16384 instances = 1 draw, shadows included) + deterministic CPU frustum cull | Yes (ABI 17) | Yes (InstancedMesh / BatchedMesh) |
| LOD by camera distance | Yes | Yes (LOD) |
| Sprites / points / lines | Yes | Yes |
| Deterministic fixed-step CPU particles | Yes | No built-in (addons) |
| Post-processing (ACES / AgX / Neutral tonemap, SSAO, DOF, bloom, FXAA, vignette), render targets | Yes (M11) | Yes (examples/jsm) |
| Animation clips, mixer, crossfade | Yes | Yes (AnimationMixer) |
| Animation depth: state machines, 1D blend trees, clip masks, notify events, root motion | Yes (A35 / A36, ABI 18) | Partial (mixer + addons) |
| GPU skinning with joint palette, shadows included | Yes | Yes |
| Morph targets (8 per mesh) | Yes | Yes |
| glTF 2.0 import incl. KHR_lights_punctual, cameras, texture transform | Yes | Yes (GLTFLoader) |
| KTX2 / Basis compression | Yes (host transcoder to RGBA8) | Yes (decoders) |
| Draco compression | Yes (M8a) | Yes (decoders) |
| meshopt compression (EXT_meshopt_compression) | Yes (host decoder + wasm split) | Yes (decoder) |
| OBJ + MTL / STL / PLY import | Yes | Yes (examples loaders) |
| FBX import (ufbx-based host wasm decoder) | Yes (M16; no blend shapes / lights / cameras) | Yes (FBXLoader) |
| USD import (.usdc crate / .usda) | Yes (M16, pure-JS host reader; no USDZ / composition arcs) | Partial (experimental USDZLoader) |
| Deterministic rigid-body physics in the core | Yes | No built-in |
| Triangle raycast / picking with layers | Yes | Yes (Raycaster) |
| Pointer-lock + WASD fly, orbit / pan / zoom | Yes | Yes (PointerLockControls / OrbitControls) |
| Fixed capacities, no GC in the engine core | Yes | No |
| WebGPU host (4th backend, `?backend=webgpu`, pixel parity against WebGL2) | Yes (W36 / W37) | Yes (WebGPURenderer) |
| Identical frames on WebGL2, Metal and OpenGL 3.3 | Yes | No (WebGL / WebGPU only) |

## Known limitations

- Fixed capacity (1024 entities, 128 bodies, 8 cameras, 32 light slots, 4 shadow slots). Exceeding it is an error.
- Animation clips and mixer (STEP / LINEAR / crossfade), GPU skinning (RGBA32F joint palette, shadows included) and morph targets (8 weights per entity) are supported (M4), including glTF animations / skins / morph targets import. Textures, PBR maps, alpha mask/blend, IBL, fog and skyboxes (M2), plus instancing (16384 instances = 1 draw with deterministic CPU frustum cull), LOD, sprites/points/lines, deterministic particles, render targets and post-processing (M3) are supported. glTF 2.0 full import (external buffers / data URI / sparse / normalized / samplers / cameras / KHR_lights_punctual / KHR_texture_transform), OBJ+MTL / STL / PLY loaders and pointer-lock WASD fly are supported (M5). glTF rotation channels (slerp), EXT_meshopt_compression, CUBICSPLINE animation, texture-transform rotation, animation-driven kinematic bodies, and KTX2/Basis compression (host transcoder to RGBA8) are supported. Draco mesh compression (host decoder + engine accessor remap, 3-host parity) is supported (M8a). Point-light cube shadows (6-face 2D-array atlas, 4 shadow slots, major-axis face selection identical across hosts) are supported (M9a). Cascaded shadow maps (4 camera-frustum-fit cascades with boundary blending) are supported (M9b). Variance shadow maps (RG16F moments + separable blur + variance clamp) are supported (M9c). FBX (vendored ufbx compiled to an import-free wasm) and USD (pure-JS `.usdc` crate 0.4-0.8 + `.usda` reader) import at M16 as host-side loaders bridged into the glTF import ABI with a cross-format pixel-parity gate — no engine ABI change (USDZ, USD composition arcs, and FBX blend shapes / lights / cameras / constraints are unsupported).
- Up to 4 shadow maps are rendered per frame (4 slots, chosen deterministically): directional/spot single 2048², point-light 6-face 1024² cube atlas, cascaded shadow maps (CSM, 4 camera-frustum-fit cascades with boundary blending) and variance shadow maps (VSM). Hemisphere lights cast no shadows.
- Physics bodies can only be attached to root entities; children of a physics body follow its transform.
- The editor edits transforms numerically and with a 3D gizmo (translate / rotate / scale, axis-constrained drag). Rotation offers six Euler orders (XYZ / XZY / YXZ / YZX / ZXY / ZYX); internally quaternion.
- Camera operations bump `camera_revision` (separated from `scene_revision`). The shadow cache uses a core-computed hash that excludes the camera, so moving only the camera does not re-render shadows.
- Physics is single-threaded with a hash-grid broadphase (256 buckets, radix-sort sweep) and swept continuous collision detection (CCD); a conservative bounding-sphere pre-reject gates pair tests.
- Browser E2E and performance tests require ego-browser.
- Native window verification requires the display to be awake. While the screen is locked the OS does not deliver mouse input, so interactive checks in that state are limited to keyboard and HUD.

## Documentation

- [Documentation site](https://ozekimasaki.github.io/bloodstone/) — reference docs generated from docs/SPEC.md (English / 日本語 / 简体中文)
- [docs/PRD.md](docs/PRD.md) — requirements, non-functional requirements, success metrics, and acceptance criteria (English)
- [docs/SPEC.md](docs/SPEC.md) — ABI, physics, rendering, shaders, asset formats, UI, verification, and performance specification (English)
- [docs/PRD.ja.md](docs/PRD.ja.md) — PRD Japanese original
- [docs/SPEC.ja.md](docs/SPEC.ja.md) — SPEC Japanese original
