# Bloodstone

**English** | [日本語](README.ja.md) | [中文](README.zh.md)

![Bloodstone — BLOOD 3D ENGINE (PHYSICS · SHADERS · WEBGL2 / METAL / OPENGL 3.3)](assets/brand/bloodstone-banner.png)

A 3D engine written in [Blood](https://blood-lang.org/) 0.0.22 with a shared core and three rendering backends: WebGL2, macOS Metal, and OpenGL 3.3 for Linux and Windows.
It includes rigid-body physics, PBR-style shaders, shadows, scene save/load, glTF import, an editor UI, and native viewers.

- The core (ECS, physics, meshes, materials, scenes, glTF, frame generation) is a single Blood module exposed through 65 `bs_*` C ABI functions.
- Fixed capacity with no dynamic allocation (256 entities, 128 physics bodies). `engine/` does not use `Vec<`, `HashMap`, or `unsafe`.
- WebGL2 and Metal draw the same frame packet and match pixel-for-pixel across all four display modes (MAE 0.000/255).
- A portable OpenGL 3.3 native host (`native/gl/`) uses only OS windowing APIs for Linux (X11/GLX) and Windows (Win32/WGL). It shares the same frame packet, HUD, and CLI. Linux has been built and verified; Windows ships source and build scripts only and has not been run.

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
native/gl/       Portable OpenGL 3.3 host (C, X11/GLX, Win32/WGL, CGL, HUD, offscreen CLI)
materials/       13 .bmat material definitions and index.json
assets/          sample.glb (import test), brand/ (logos, banner, social preview), screenshots/ (real renders used in the README)
tests/           Blood unit tests, Node ABI tests, parity, image checks, performance tests, fixtures
tools/           build.sh, verify.sh, verify-native.sh, verify-gl.sh, e2e.mjs, serve.mjs, make_sample_glb.mjs
docs/            PRD.md (requirements and acceptance criteria), SPEC.md (specification)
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

- Linux: clang 16 or later (verified with clang 18 on Ubuntu 24.04), `libx11-dev`, `libgl-dev`, an X11 display (headless verification uses Xvfb with Mesa llvmpipe), Blood 0.0.22, `python3-pil` (for verification), a TTF/OTF font with Latin glyphs for the HUD text (for example Noto Sans CJK or DejaVu Sans; a Japanese font is not required)
- Windows: Visual Studio Build Tools (`cl` or `clang-cl`), Blood 0.0.22, an OpenGL 3.3 GPU driver. Not verified on real Windows hardware.

## Building

Run from the repository root.

```
export PATH="$HOME/.blood/bin:$PATH"
./tools/build.sh      # dist/bloodstone.wasm, dist/libbloodstone.a, dist/bloodstone.h
./native/build.sh     # the above plus dist/bloodstone-view
```

`tools/build.sh` runs `blood build` to emit the wasm (cdylib), the static library, and the header.
`native/build.sh` calls `tools/build.sh` and then links the native viewer with `clang -fobjc-arc`.

### Portable OpenGL 3.3 host (Linux / macOS)

```
./native/gl/build.sh          # dist/bloodstone-gl
```

- If `dist/libbloodstone.a` and `dist/bloodstone.h` are missing, build the static library with `blood build` first. Otherwise the script only compiles and links the C sources.
- To use Blood from another location, run `BLOOD=/path/to/blood ./native/gl/build.sh`. Override the C compiler with `CC`.
- On Linux the link uses `-lGL -lX11 -lm -ldl`. On Ubuntu 24.04 install `sudo apt install clang libx11-dev libgl-dev`.
- On macOS the binary is built as CGL offscreen-only (use the Metal viewer `dist/bloodstone-view` for a window).

### Windows (Win32/WGL)

Run in a Visual Studio Build Tools (`cl` or `clang-cl`) developer command prompt.

```
powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
```

- Creates the DLL with `blood build bloodstone --target windows-x64 --emit cdylib -o dist\bloodstone.dll`, then links `native\gl\*.c` (including `platform_win32.c` and `bsapi_dll.c`) against `opengl32.lib user32.lib gdi32.lib` to produce `dist\bloodstone-gl.exe`.
- At runtime the EXE loads `bloodstone.dll` with `LoadLibraryA`. Search order: the `BLOODSTONE_DLL` environment variable, the folder containing the EXE, then PATH.
- Not verified on real Windows hardware (source and build script only).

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
- All UI text (web and native HUD, buttons, notifications, error messages and CLI messages) is English. PRD/SPEC documents and code comments remain Japanese.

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

### Web-specific

- Touch: one-finger drag orbits, two-finger pinch zooms, two-finger drag pans.
- Shortcuts are disabled while an input field or select list has focus.
- Editor: scene list (visibility, selection, delete, add sphere / box / plane / torus, glTF import), inspector (name, position / rotation / scale, visibility and shadow casting, material select / duplicate / export / import, material parameters, physics body add / remove / edit, gravity, restitution scale, time scale, pulse), `.bscene` save / load, new scene.
- Files larger than 4 MiB are rejected on load. Failures appear in the top-center notification area (`role="alert"` for errors) in English.
- Below 900px the side panels become drawers; below 520px buttons show icons only. No horizontal scroll down to 360px wide.
- Under `prefers-reduced-motion: reduce`, auto-orbit starts at 0 and UI transitions are disabled. Physics does not advance until you press play.

## Verification

### Full run

```
./tools/verify.sh
```

Results from the 2026-12-28 run (all 10 steps passed, exit code 0):

| Step | Result |
| --- | --- |
| 1. Blood version | 0.0.22 |
| 2. Build | wasm, static library, and native all succeeded |
| 3. Static checks | no `Vec<`, `HashMap`, or `unsafe` in `engine/` |
| 4. `blood check` | ok |
| 5. `blood lint` | 0 findings |
| 6. `blood test` | all 31 passed (uncached run reported `executed=31 passed=31 failed=0`) |
| 7. Node ABI tests | 11 passed |
| 8. Parity (WebGL2 vs Metal) | all 4 display modes: MAE 0.000/255, p99 0/255, pixels over 24/255 diff 0.00% |
| 9. Browser E2E | 27 passed, 0 failed (0 console errors) |
| 10. Native verification | offscreen 4 display modes at 800×600 (RGBA, alpha 255, non-uniform); 5 invalid-argument cases exit 2; 4 load-failure cases exit 7; two renders of the same scene are byte-identical (444146 bytes); windowed launch succeeded and printed `perf: frames=300 avg_ms=16.83 p95_ms=17.61 max_ms=79.36 fps=59.4 substeps=2` (display at 60 Hz in this run; a 120 Hz run produced avg 8.33 ms, p95 9.18 ms, 120.0 fps) |

Running checks individually:

```
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_NO_VERDICT_CACHE=1 blood test   # actually run the 31 Blood unit tests
node --test tests/abi.test.mjs        # Node ABI tests
python3 tests/parity.py               # pixel comparison between WebGL2 and Metal
node tools/e2e.mjs                    # browser E2E (ego-browser)
./tools/verify-native.sh              # native verification
node tests/perf.mjs                   # performance tests (ego-browser, 11 criteria)
./tools/verify-gl.sh                  # portable OpenGL host verification (Linux via xvfb-run -a, macOS offscreen only)
```

### Portable OpenGL host (`./tools/verify-gl.sh`)

On Linux run `xvfb-run -a ./tools/verify-gl.sh`; on macOS run `./tools/verify-gl.sh` (offscreen part only). Results from the 2026-12-28 runs:

| Environment | Item | Result |
| --- | --- | --- |
| Ubuntu 24.04 (x86_64, clang 18, Mesa llvmpipe, Xvfb 1024×768, colima container) | Build | `blood build ... --emit staticlib` and `native/gl/build.sh` succeeded (`dist/libbloodstone.a`, `dist/bloodstone-gl`) |
| | Offscreen 4 display modes at 800×600 | lit / albedo / normal / shadow all succeeded, `image_check: ok` (RGBA, alpha 255, non-uniform) |
| | 5 invalid-argument / 4 load-failure cases | exit codes 2 / 7 |
| | Determinism | two renders byte-identical (486450 bytes) |
| | Windowed launch (X11) | 300-frame metrics line `perf: frames=300 avg_ms=236.72 p95_ms=250.00 max_ms=250.00 fps=4.2 substeps=6` (software rasterization on llvmpipe, so not a performance figure) |
| | HUD and input | Captured the Xvfb window (`assets/screenshots/linux-opengl-hud.png`): the English HUD (5 buttons `Pause`, `Step`, `Reset`, `Auto-orbit`, `Lighting`; `Selected: none`, `Entities 34 · Bodies 31 · Substeps 6`, `4 fps · p95 250.0 ms`), display-mode switching with key `4` (label `Shadow`), hiding the HUD with `h`, pausing via button click at 800×600 and with Space at 1024×768 (label changes to `Play`, substeps 0), and pressed-state styling |
| macOS 27.2 (Apple GL, CGL) | Offscreen | 4 display modes succeeded, `image_check: ok`, two renders byte-identical (487036 bytes), exit codes 2 / 7 |
| | Windowed launch | Prints the offscreen-only notice and exits with code 3 |
| Windows | Cross-compile | All sources build with zig cc (x86_64-windows-gnu) and the EXE links (321536 bytes). Not run on real Windows hardware. |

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

- Web: `e2e-01-showcase.png`, `e2e-05-editor.png`, `e2e-13-375-inspector.png`, `e2e-13-800-scene.png`, `perf-web-1440.png`, `perf-web-375.png`
- Web material before / after: `e2e-07-mat-before.png`, `e2e-07-mat-after.png`
- Native: `native-lit.png`, `native-albedo.png`, `native-normal.png`, `native-shadow.png`, `native-window-initial.png` (just after launch, no selection), `native-window-p95.png` (HUD fps and p95)
- Parity: `parity_web_*.png` and `parity_native_*.png`

### Native interactive checks

On 2026-12-28 we launched the Metal viewer window with the English HUD: buttons `Pause`, `Step`, `Reset`, `Auto-orbit`, the `Lighting` display-mode popup, `Selected: none`, `Entities 34 · Bodies 31 · Substeps 2`, and `60 fps · p95 17.5 ms` (`native-window-p95.png`, display at 60 Hz), and toggled auto-orbit with the `a` key.
Earlier on 2026-12-25, when the UI was still in Japanese, click selection in the window (selection AABB and HUD selection name), drag orbiting, and wheel zoom were confirmed with the mouse; the selection path is unchanged since then and is covered by the Web E2E click-selection check. When the screen is locked the OS does not deliver mouse clicks to the window.

## Performance

Measurement environment: Apple M5, macOS 27.2.1, built-in 3024×1964 Retina display (up to 120Hz), Node.js 26.13, ego-browser's bundled Chromium, Blood 0.0.22.

### Web (`node tests/perf.mjs`)

The showcase (`?mode=showcase`, 34 entities, 31 bodies, auto-orbit enabled) runs interactively; values cover the most recent 300 frames after 300 frames have elapsed.

| Condition | Resolution | Avg fps | Avg frame time | p95 | Canvas |
| --- | --- | --- | --- | --- | --- |
| 1440×900 DPR 1 | 1440×900 | 120 | 8.33 ms | 10.0 ms | 1440×828 |
| 1440×900 DPR 2 (reference) | 1440×900 | 120 | 8.33 ms | 10.1 ms | 2880×1656 |

Display mode is Lighting; normal frames (dt = 1/60 s) use 2 substeps.

Physics step with 128 bodies (1 static plane + 127 dynamic spheres), 300 runs per condition, reset before each measurement.

| Condition | Substeps | Avg | p95 | Max |
| --- | --- | --- | --- | --- |
| `physicsStepOnce()` | 1 | 0.113 ms | 0.2 ms | 0.3 ms |
| `physicsStep(1/60)` | 2 | 0.112 ms | 0.2 ms | 0.3 ms |
| `physicsStep(0.05)` (clamp limit) | 6 | 0.215 ms | 0.4 ms | 0.6 ms |

Frame generation + mesh sync (128 entities, 1440×900, 300 runs): avg 0.005 ms, p95 0 ms, max 0.2 ms. The 0 ms p95 comes from the resolution of `performance.now()`.

### Metal (native viewer)

Window 1280×800 (Retina drawable 2560×1600), 120Hz, showcase. The `perf:` line printed to stdout when 300 frames are reached.

| Run | Avg frame time | p95 | Max | Avg fps | Substeps |
| --- | --- | --- | --- | --- | --- |
| Interactive launch (started via computer use) | 8.34 ms | 9.29 ms | 9.38 ms | 120.0 | 1 |
| `tools/verify-native.sh` | 8.33 ms | 9.18 ms | 9.35 ms | 120.0 | 1 |

The HUD reads `120 fps · p95 9.2 ms` on a 120 Hz display; on a later launch with the display at 60 Hz it read `60 fps · p95 17.5 ms` (`native-window-p95.png`).

If the display is asleep, MTKView's display link stops and neither frames nor the `perf:` line appear. `tools/verify-native.sh` wakes the display with `caffeinate` only during measurement, catches the `perf:` line, and prints it.

### Against targets

| Target | Measured | Verdict |
| --- | --- | --- |
| Web average 60fps or more | 120 fps (both DPR 1 and DPR 2) | Met |
| 95th percentile 16.7ms or less | Web 10.0 ms, Metal 9.29 ms | Met |
| Under 1 ms per frame for 128 bodies at up to 6 substeps | avg 0.215 ms, p95 0.4 ms | Met |
| Frame generation and mesh sync under 0.5 ms | avg 0.005 ms | Met |

## Known limitations

- Fixed capacity (256 entities, 128 bodies). Exceeding it is an error.
- No texture images, skinning, or animation. UVs are used for the grid and procedural plasma.
- Shadows come from a single directional light only.
- The editor edits transforms numerically and has no 3D gizmo. Rotation is XYZ Euler angles only.
- No entity parent-child hierarchy. glTF hierarchies are flattened into world transforms on import.
- Physics is single-threaded and checks all pairs.
- Browser E2E and performance tests require ego-browser.
- Native window verification requires the display to be awake. While the screen is locked the OS does not deliver mouse input, so interactive checks in that state are limited to keyboard and HUD.

## Documentation

- [docs/PRD.md](docs/PRD.md) — requirements, non-functional requirements, success metrics, and acceptance criteria (Japanese)
- [docs/SPEC.md](docs/SPEC.md) — ABI, physics, rendering, shaders, asset formats, UI, verification, and performance specification (Japanese)
