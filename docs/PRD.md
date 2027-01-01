# Bloodstone Product Requirements Document

> Canonical documentation: https://ozekimasaki.github.io/bloodstone/en/project/prd/ (this file is the migration source and archive).

## 1. Overview

Bloodstone is a 3D engine written in the Blood language. The core of the engine (ECS, physics simulation, the draw data handed to shaders, glTF import, scene save/load, material assets, cameras, picking, and showcase scene construction) is implemented entirely in Blood. Only screen rendering and OS integration are delegated to thin hosts, and the same Blood core runs on WebGL2, macOS Metal, and Linux / Windows OpenGL 3.3 backends.

There are four deliverables.

- **Showcase**: a 3D demo where physics simulation and PBR shaders run together. It can be operated directly in the browser.
- **Editor**: a web app with a scene list, inspector, play / pause / step, material editing, glTF import, and scene save/load.
- **Native viewer (macOS)**: a macOS app that renders the same Blood core with Metal. It has controls and a HUD, and is also used for verification through offscreen PNG export.
- **Native viewer (Linux / Windows)**: a portable host that renders the same core with OpenGL 3.3. It runs using only the OS-standard windowing facilities (X11/GLX, Win32/WGL) and has the same controls, HUD, and offscreen export as the Metal version.

The engine name is Bloodstone, the ABI export prefix is `bs_`, and the ABI version is 8 (2 at M1, 3 at M2, 4 at M3, 5 at M4, 6 at M5, and 7 then 8 during M6. The frame packet is version 2, the scene format is version 6, and the material format is version 2).

## 2. Background and Goals

Blood 0.0.22 is a memory-safe language without GC that can emit both wasm32 and native code. The official packages provide math (`math`), GPU abstraction (`gpu`), shader description (`shader`), and material definition (`materials`), but there is no 3D engine itself. `gpu` has no hardware backend, and `shader` and `materials` target full-screen 2D.

Bloodstone has three goals.

1. Make the core of a 3D engine stand on Blood alone, and demonstrate that the hot paths (physics, ECS, draw-data generation) run on Blood.
2. Drive WebGL2, Metal, and OpenGL 3.3 from a single core, obtaining the same physics results and appearance across platforms.
3. Handle physics simulation, PBR shaders, the editor, and asset formats in one repository, brought to a level usable for production work.

## 3. Targets and Delivery Forms

| Form | Runtime environment | Host technology | Role |
| --- | --- | --- | --- |
| Web app | Modern browsers with WebGL2 (macOS, Linux, Windows) | HTML, CSS, JavaScript (ES Modules), WebGL2 | The showcase and editor themselves. Runs without installation. |
| Native app (macOS) | macOS (Apple Silicon) | Objective-C, AppKit, MetalKit, Metal | Metal execution of the shared core. Viewer and HUD, offscreen export. |
| Native app (Linux) | Linux (X11, OpenGL 3.3) | C, Xlib, GLX | OpenGL execution of the shared core. Window, HUD, input, offscreen export. |
| Native app (Windows) | Windows (OpenGL 3.3, x64) | C, Win32, WGL | OpenGL execution of the shared core. The EXE loads `bloodstone.dll` at runtime. Build steps and source are provided; real-hardware verification has not been performed. |
| Engine library | wasm32, macOS staticlib, Linux staticlib, Windows cdylib | C ABI | The shared core that the hosts above link or load. |

The Blood core is implemented as a single package `bloodstone`, generating the wasm cdylib and the native staticlib / cdylib from the same source.

## 4. Users and Usage Scenarios

- **Developers trying graphics or game creation in Blood**: launch the engine and operate the scene, and read or write Blood source to add features when needed.
- **Users who want to check 3D presentation or watch a demo**: open the showcase in the browser and watch with only camera control and play/pause.
- **Scene editors**: place primitives and glTF models in the editor, adjust materials and physics properties, and save to `.bscene`.
- **Users who want to confirm native execution on macOS**: launch the native viewer and confirm the same scene is rendered with Metal.
- **Users who want native execution on Linux / Windows**: build and launch the OpenGL 3.3 host and operate the same showcase without a browser.

## 5. Pillars of the Experience

### 5.1 Showcase

In a dark studio-style arena, physics-simulated spheres and cubes are stirred by rotating paddles. The floor has a procedural grid, and a pulsing plasma sphere with metal rings around it floats in the center. The camera orbits by drag, zooms with the wheel, and pans with right-drag or Shift-drag. When idle it slowly auto-orbits.

### 5.2 Editor

The editor view can be toggled from the same screen as the showcase. The scene list handles selection and visibility toggling, and entities with hierarchy are shown indented. The inspector edits name, position / rotation / scale, parent and layer, visibility, material, and physics properties. It provides play, pause, single-step, reset, adjustment of gravity / restitution / time scale, and debug views (lighting, albedo, normal, shadow factor). It can add primitives and groups, add physics bodies, delete, manage the camera pool (add / switch perspective / orthographic), manage lights (add spot / hemisphere, edit color / intensity / shadow, delete), import glTF (GLB), save/load `.bscene`, and import/export `.bmat`.

### 5.3 Native Viewer

The same showcase is displayed with Metal. The top bar holds play / pause, step, reset, auto-orbit, display mode, and stats. Mouse controls are shared with the web version, and the selected entity name is shown in the HUD. In offscreen rendering mode it writes a PNG at the specified resolution.

For Linux / Windows, an OpenGL 3.3 native viewer with the same controls and HUD is provided. Linux runs in an X11 window, and Windows runs in a Win32 window with `bloodstone.dll` (Windows is before real-hardware verification).

## 6. Functional Requirements

### 6.1 Shared Core and ABI

| Priority | Requirement |
| --- | --- |
| Must | All state (meshes, materials, entities, physics bodies, lights, cameras, simulation state) is held in a fixed-capacity flat `World` struct, and Blood operates on memory allocated by the host. |
| Must | `World` contains no dynamic arrays and is exposed as the same C ABI for both the wasm cdylib and the native staticlib. |
| Must | The engine performs no dynamic heap allocation and processes using only `World`, host-provided buffers, and fixed-length arrays. |
| Must | Every public function returns an error code for invalid indices or out-of-range values and does not crash the process. |
| Must | Fixed layouts for sharing meshes, frame packets, scenes, and materials with the host are specified. |
| Must | Blood unit tests verify physics, ECS, hierarchy, camera pool, raycast, lights, shadows, frame v2, JSON, scene, material, and primitive generation. |
| Must | The ABI version and the capacity / frame section table can be obtained via `bs_abi_info` (32 words), and ABI changes are accompanied by a version-number update and a specification revision. |

### 6.2 Physics Simulation

| Priority | Requirement |
| --- | --- |
| Must | Three shape types: sphere, oriented box (OBB), and infinite plane (half-space). Body types are dynamic, static, and kinematic. |
| Must | Collision detection supports sphere-sphere, sphere-OBB, sphere-plane, OBB-plane, and OBB-OBB. OBB-OBB uses separating-axis tests and face clipping for a contact point set (up to 4 points). |
| Must | The solver is sequential impulse. It handles restitution, Coulomb friction, position correction, sleep, and kinematic rotation. |
| Must | Fixed time step of 1/120 second. The same input sequence yields the same result independent of frame rate. |
| Must | Provides gravity, restitution scale, time scale, pause, single-step, and reset to the initial state. |
| Must | Tests confirm that spheres do not pass through the floor, no NaN is produced, and bodies do not keep jittering at rest. |

### 6.3 Shaders and Rendering

| Priority | Requirement |
| --- | --- |
| Must | Direct and ambient light via PBR (Cook-Torrance, GGX, Smith, Schlick). Supports metallic, roughness, and emissive color. |
| Must | Lights handle up to 4 directional, 8 point, 8 spot, and 2 hemisphere (22 total, 32 slots), and targets can be filtered by layer. |
| Must | Shadows use up to 2 slots (directional and spot) rendered with a 2048-square shadow map and 3x3 PCF. The shadow VP does not depend on the camera and is determined by the light type, direction, and range. Contribution from a shadow-casting light is attenuated by the shadow factor; lights without shadows are added as-is. |
| Must | On frames where the shadow inputs (shadow lights, shadow matrices, caster meshes and model matrices, and the core-computed shadow hash) are unchanged, all three hosts skip re-rendering the shadow pass. |
| Must | Three material kinds: standard PBR, grid floor, and plasma (animated emission). |
| Must | Includes a sky gradient background, ACES tone mapping, gamma correction, and dithering. |
| Must | Four display modes: lighting, albedo, world normal, and shadow factor. |
| Must | GLSL ES 3.00 (WebGL2) and MSL (Metal) are implemented one-to-one, producing equivalent images from the same scene state, camera, and time. |
| Must | An OpenGL 3.3 renderer runs the same GLSL converted to GLSL 330 core and draws the same frame packet as WebGL2 / Metal. |
| Must | A wireframe bounding box is shown for the entity selected in the editor. |

### 6.4 ECS

| Priority | Requirement |
| --- | --- |
| Must | An entity has a transform, name, visibility attributes, parent-child relationship, layer (16 bits), an optional mesh renderer, and an optional physics body. |
| Must | The parent-child hierarchy is evaluated over an ancestor chain of up to 64 levels, and the world matrix is used for frame generation, picking, and shadows. Group nodes without a mesh are excluded from drawing and picking and serve as the transform reference for children. Cycles, self-parenting, and depth overflow are errors; deleting a parent reparents its children to the parent's parent. |
| Must | An entity with a physics body must be a root (violation is `BS_ERR_STATE`). |
| Must | Picking and raycast use triangle intersection (Moller-Trumbore), filtered by layer mask, visibility / active state, and maximum distance. `bs_pick` returns the nearest single hit; `bs_raycast` returns up to 16 hits in nearest order. |
| Must | Held in fixed-capacity column-oriented arrays, with deterministic index-order traversal. |
| Must | Add, delete, reuse, and component configuration are done through the ABI. Deletion invalidates a slot; addition reuses a free slot. |
| Must | During play, physics body poses are written back to transforms. Editing a transform updates the corresponding body. |

### 6.5 glTF Import

| Priority | Requirement |
| --- | --- |
| Must | Imports self-contained GLB (glTF 2.0 binary). |
| Must | Imports mesh primitives (triangles), POSITION, NORMAL, TEXCOORD_0, TANGENT, COLOR_0, indices, node local TRS and parent-child hierarchy, PBR metallic-roughness factors, emissive color, alpha mode, and embedded images (PNG / JPEG via bufferView / data URI). |
| Must | When normals are absent they are generated with area weighting. The node hierarchy is preserved as Groups and parent-child links; a single-primitive mesh node becomes one entity, and nodes without a mesh or with multiple primitives become Groups. Node names are truncated to 64 bytes (UTF-8). |
| Must | On import failure the scene is restored to its pre-import state. Capacity overflow is returned as an error code. |
| Out of scope | Draco / KTX2 / Basis compression, `KHR_materials_*` extensions other than emissive strength / unlit / texture transform, the glTF CUBICSPLINE channel, and `KHR_texture_transform` rotation (M6+). Skinning / animation / morphs were implemented at M4; EXT_meshopt_compression and the glTF rotation channel were implemented during M6. |

### 6.6 Material Asset Pipeline

| Priority | Requirement |
| --- | --- |
| Must | Materials are defined in the `.bmat` JSON format and can be imported and exported. |
| Must | Colors are held in linear RGB and converted to sRGB for editor display. |
| Must | Parameters for standard PBR, grid, plasma, and Basic (unlit) can be edited from both `.bmat` and the editor. |
| Must | Alpha mode (OPAQUE / MASK / BLEND), cutoff, double-sided, vertex color, five texture maps, normal scale, occlusion strength, and UV transform can be edited from `.bmat` v2 and the editor. |
| Must | The full set of materials used by the showcase is bundled in `materials/`, and tests confirm they match the built-in definitions. |
| Must | Materials are referenced from entities, and the same material can be shared by multiple entities. |

### 6.7 Scene Save/Load

| Priority | Requirement |
| --- | --- |
| Must | The `.bscene` JSON format self-containedly saves and restores the camera pool (orbit / perspective / orthographic), gravity, time, materials, lights (directional / point / spot / hemisphere), mesh vertex / index data, entities (name / TRS / visibility / shadow / layer / parent / Group), and bodies. |
| Must | The save format is version 6 and versions 1-6 can be loaded. Saving writes to a host-provided buffer, and insufficient capacity is returned as an error code (limit 8MiB). |
| Must | Loading replaces the existing scene and preserves the original scene on failure. Out-of-range references, cycles, bodies with a parent, and capacity overflow are rejected at load time. |

### 6.8 Editor

| Priority | Requirement |
| --- | --- |
| Must | The showcase view and editor view can be toggled. |
| Must | Has a scene list (selection, visibility toggle, name, delete, hierarchy indent, Group marker), inspector (name, transform, Hierarchy, visibility, rendering, material, physics, Group note, Simulation, Cameras, Lights), playback controls, simulation adjustment, display-mode switching, and stats. |
| Must | Adding primitives and groups, duplicating materials, adding / removing physics bodies, adding / deleting / activating cameras and adjusting FOV and orthographic height, adding / editing / deleting spot and hemisphere lights, glTF import, scene save/load, and material import/export can be performed from the UI. |
| Must | Clicking in the 3D view selects an entity (filtered by the active camera's layer). Camera control is drag-orbit, wheel-zoom, and right- or Shift-drag pan. Activating an added perspective / orthographic camera renders and selects from that viewpoint. |
| Must | Errors (capacity overflow, malformed format, load failure) are shown with English messages. |
| Must | No emojis; Lucide icons are used as inline SVG. Supports keyboard operation, focus indication, AA contrast, and `prefers-reduced-motion`. |
| Must | Panels can be collapsed below a screen width of 900px. |
| Out of scope | Multi-scene management and multi-viewport. (The 3D transform gizmo and undo/redo were implemented during M6.) |

### 6.9 Native Viewer

| Priority | Requirement |
| --- | --- |
| Must | On launch, displays the same showcase in a Metal window. |
| Must | Has a HUD showing play / pause, step, reset, auto-orbit, display mode, selected name, and FPS. |
| Must | Accepts the same camera controls, picking, and keyboard shortcuts as the web version. |
| Must | With offscreen rendering arguments, writes a PNG via `bs_demo_build` at the specified step count, display mode, and resolution. |
| Must | Offscreen execution returns a non-zero exit code on rendering or input failure. |
| Must | Can load and render a `.bscene` of the same scene state. |
| Must | On Linux, displays the same showcase with an X11/GLX OpenGL 3.3 host and provides the same HUD, input, and offscreen export as the Metal version. Requires no additional runtime or external libraries. |
| Must | On Windows, provides a script to build the Win32/WGL OpenGL 3.3 host and `bloodstone.dll`. Real-hardware execution verification is out of scope. |
| Must | On macOS the OpenGL host runs as CGL offscreen-only and can be used for comparison with the Metal version. |

### 6.10 Tools and Distribution

| Priority | Requirement |
| --- | --- |
| Must | wasm and staticlib can be built with a single command. |
| Must | The web app can be launched with a local static server. |
| Must | Provides verification scripts covering browser automation, ABI verification, image comparison, and native builds. |
| Must | The web app runs without external CDNs or network connections. |
| Must | Provides build scripts for the portable OpenGL host (`build.sh` for Linux / macOS, `build_windows.ps1` for Windows) and the verification script `verify-gl.sh`. |

## 7. Showcase Contents

### 7.1 Stage

- A 24m-square floor (height 0, grid material). Four low walls around the perimeter, 1.2m high and 0.4m thick.
- Two brass paddles on the left and right. Cuboids 6m long, 1.6m high, and 0.5m thick, kinematic bodies counter-rotating about their centers. Angular velocity is +/-0.55 rad/s.
- As dynamic bodies, 20 spheres of radius 0.35-0.60m and 4 cubes of side 0.55-0.75m. They start at heights of 3-7m, fall under gravity, and are stirred by the paddles.
- A plasma sphere of radius 0.8m above the center (no physics, emissive material). Two brass tori tilted around it. A point light at the plasma sphere position pulses in intensity over time.

### 7.2 Lighting and Color

- Directional key light: warm-tinted white, from above and slightly left, with a shadow map.
- Ambient light: hemisphere interpolation between a sky-tinted upper hemisphere and a warm-tinted lower hemisphere.
- Point light: linked to the cyan emission of the plasma sphere, intensity varying periodically in the range 1+/-0.35.
- Materials: brass, copper, chrome, ivory, teal enamel, vermilion, terracotta, and dark slate floor and walls.
- Background: a gradient from dark indigo to near-black navy.

### 7.3 Camera and Controls

- The default camera targets (0, 1.6, 0), azimuth about 37 degrees, elevation about 24 degrees, distance 13.5m, vertical FOV 45 degrees.
- Drag to orbit, wheel to zoom, right-drag or Shift-drag to pan. Auto-orbit is 0.12 radians per second.
- Shared controls: drag, wheel, Shift, click. Keyboard: Space for play/pause, `.` for step, R for reset, A for auto-orbit, 1-4 for display mode, Esc to deselect, Delete or Backspace to delete the selection (editor). Shortcuts are disabled while an input field is focused.

## 8. Non-Functional Requirements

### 8.1 Performance

- On Apple M5 with a 1440x900 window, both WebGL2 and Metal target rendering the showcase at an average of 60fps or more and a 95th-percentile frame time of 16.7ms or less.
- Physics targets under 1ms for 128 bodies with up to 6 substeps per frame.
- Per-frame Blood calls are limited to three: physics step, camera update, and frame-packet generation. No per-entity ABI calls are made.
- On frames where the shadow inputs (shadow lights, shadow matrices, caster meshes and model matrices, and the core-computed shadow hash) are unchanged, all hosts skip the shadow pass. A static scene renders shadows zero times.
- The frame packet uses the version 2 section table to indicate the positions and counts of lights, materials, instances, and shadows, with a maximum of 131072 words.
- Distribution and performance measurement use `--release` builds. Mesh sync occurs only when `mesh_revision` changes, and scene-info rescan only when `scene_revision` changes.
- Under stress (256 entities, 128 bodies, 9 lights), 6-substep physics averages under 1ms, `buildFrame` averages under 0.5ms, and web draw submission averages under 0.5ms.

### 8.2 Determinism

- Physics state for a fixed step sequence is reproducible bit-for-bit on the same platform and same binary.
- Even if the frame rate changes, the same state results when the number of executed fixed steps is the same.
- Because floating-point transcendental functions may differ between wasm and native, exact physics-state agreement is not required. Rendering agreement is evaluated by sharing the same scene state via `.bscene`.

### 8.3 Reliability and Safety

- All host inputs (files, pointers, lengths, indices, numbers) are validated at the ABI boundary.
- Passing arbitrary byte sequences to glTF, scene, or material loading returns an error code without memory corruption or process termination.
- Loading preserves `World` consistency even if it fails partway.
- No external transmission, telemetry, or auto-update is performed.

### 8.4 Accessibility and UI Quality

- All interactive elements are reachable by keyboard and have a visible focus ring.
- Text/background contrast meets WCAG AA (4.5:1 or more for normal text).
- State is not conveyed by color alone (selection, pause, and errors use text or icons as well).
- Under `prefers-reduced-motion: reduce`, auto-orbit stops and UI transitions are removed.
- No emojis. Icons are unified as Lucide line art.
- UI display text (labels, notifications, errors, HUD) is unified in English.

### 8.5 Maintainability

- Each Blood module is one file per responsibility, separating the `World` layout definition, physics, camera, mesh, material, JSON, glTF, scene, frame generation, showcase, and ABI.
- GLSL and MSL keep the same function names and expression structure, and constants use the same values in both.
- ABI changes are accompanied by version-number and specification updates.

### 8.6 Runtime Environment

- Baseline development and verification environment: macOS 27.2, Apple M5, Xcode 27.3, Apple clang 21, Node.js 26.13, Blood 0.0.22.
- Linux verification environment: Ubuntu 24.04 (x86_64), clang 18, X11 (Xvfb), Mesa llvmpipe, Blood 0.0.22. Real-GPU performance measurement is out of scope.
- Windows build environment: Visual Studio Build Tools (`cl` or `clang-cl`), Blood 0.0.22. Real-hardware execution is unverified.
- The native app targets macOS Apple Silicon. The OpenGL host targets Linux (X11, OpenGL 3.3) and Windows (x64, OpenGL 3.3).
- The native app requires no additional runtime or external libraries (Linux uses only the X11 and OpenGL standard libraries; Windows uses only opengl32 / user32 / gdi32).
- The web app targets current Chrome, Edge, Firefox, and Safari with WebGL2 and ES Modules. Automated verification uses Chromium 158-series.

## 9. Success Metrics and Acceptance Criteria

1. `blood check`, `blood lint`, and `blood test` succeed for the engine package.
2. The wasm cdylib and staticlib build from the same source, and header struct-size verification passes.
3. Node ABI verification succeeds for World initialization, showcase construction, fixed stepping, frame-packet generation, scene save/load, glTF import, and material import/export.
4. The showcase displays in the browser, physics runs, camera control / playback control / display-mode switching work, and there are zero console errors.
5. In the editor, selection, transform editing, material editing, primitive addition, deletion, physics-body addition, glTF import, and save/load work.
6. Browser screenshots are captured and visually checked for layout breakage, garbled text, overflow, or inoperable controls.
7. The native viewer launches, displays the showcase, and the HUD and mouse / keyboard controls work.
8. Rendering the same `.bscene` at 800x600 in WebGL2 and Metal yields a mean absolute error of 4/255 or less and a 99th-percentile difference of 24/255 or less.
9. Physics tests confirm spheres and cubes do not pass through the floor, no NaN after 300 steps, and two runs of the same binary agree bit-for-bit.
10. The web and native showcase frame times meet the performance targets.
11. On Linux the OpenGL host builds, and offscreen 4 display modes, exit codes, determinism, and windowed launch with HUD display / operation work. lit / albedo / normal rendering is equivalent to WebGL2 / Metal, and shadow differences are recorded in the specification.
12. M1 foundation: hierarchy (Group, parent-child, world matrix, cycle and depth rejection), layers, camera pool (perspective / orthographic), spot and hemisphere lights, 2 shadow slots, triangle raycast, and `.bscene` v2 work in the core and all three hosts, and WebGL2 / Metal parity stays within thresholds for M1 scenes too. Group / parent-child / camera / light can be operated in the editor with zero console errors.
13. M2: textures (PNG / JPEG, deterministic mips, sRGB), PBR maps (albedo / metalRough / normal / occlusion / emissive), MASK / BLEND, Basic, environment-cube IBL, skybox, and fog work in the core and all three hosts, and WebGL2 / Metal parity stays within thresholds for M2 scenes too (OpenGL 3.3 uses the same thresholds as filter error). `.bmat` v2 / `.bscene` v3 round-trip and glTF embedded-image import work.
14. M3: instancing (1024 instances = 1 draw / 1 shadow draw), LOD distance selection, sprites / points / lines, particles (deterministic), and render targets / post work in the core and all three hosts, with parity within thresholds. `.bscene` v4 round-trip works.
15. M4: clips / mixer (STEP / LINEAR / crossfade), skinning (RGBA32F palette, including shadows), and morph targets (8 weights) work in the core and all three hosts, with fixed-time parity within thresholds. glTF animations / skins / morphs are imported, and `.bscene` v5 round-trip works.
16. M5: full glTF 2.0 (`.gltf` external buffers / data URI / sparse / normalized / samplers / cameras / `KHR_lights_punctual` / `KHR_texture_transform`), OBJ+MTL / STL / PLY, and pointer-lock + WASD fly work in all three hosts, with parity within thresholds. `.bscene` v6 round-trip works.

## 10. Out of Scope

- Image-texture animation, video textures, 3D / 2D array textures, compressed textures (BC / ASTC).
- Ray tracing, screen-space reflections (bloom / FXAA / vignette / tone mapping were implemented at M3; IBL at M2).
- Shadows for more than 2 lights, point-light shadows, hemisphere-light shadows, cascaded shadows.
- Soft bodies, cloth, fluids, joint constraints, character controllers.
- Audio, input-device management, gameplay scripting runtime.
- Multiplayer, network synchronization.
- Mobile native, Wayland native, EGL surfaceless rendering.
- Native execution verification on real Windows hardware (source and build scripts are provided).
- Prefabs and multi-scene management. (The 3D transform gizmo and undo/redo were implemented during M6.)

## 11. Constraints and Assumptions

- Blood is pre-alpha as of 0.0.22, and the language specification or standard library may change. The dependent toolchain and `math` package versions are pinned, and updates are treated as separate work.
- Blood has no process-wide shared mutable global state, and structs containing dynamic arrays cannot be passed as `@export` arguments. Therefore engine state lives in a fixed-capacity flat `World` allocated by the host. Capacities are defined by the specification, and overflow is treated as an error.
- Fixed-capacity array lengths must be numeric literals. The correspondence between capacity constants and struct definitions is managed in the specification.
- Rendering is done by the host. The Blood core does not call the GPU directly; it supplies the matrices, lights, instances, and material parameters needed for drawing as a frame packet.
- The native host on macOS is written in Objective-C and Metal, linking the Blood staticlib through a C header.
- The Linux / Windows hosts are written in C using only the OS-standard windowing APIs (X11/GLX, Win32/WGL) and use OpenGL 3.3 core. No additional libraries are used. Linux links the staticlib directly; Windows loads the cdylib (`bloodstone.dll`) at runtime.
- Building on Linux requires Clang 16 or later (a Blood requirement).
- The portable OpenGL host converts the same GLSL as WebGL2 to GLSL 330 core. At shadow boundaries, a one-texel-wide difference appears due to polygon-offset differences between OpenGL and Metal / ANGLE.
- Camera operations bump `camera_revision` (separated from `scene_revision` at ABI 7). The shadow cache is decided by a core-computed hash (header words 87..90, camera excluded), so moving only the camera does not re-render shadows. With a static scene and camera the shadow pass is skipped.
- The web host uses plain ES Modules without build tools and assumes HTTP delivery.

## 12. Release Plan

| Wave | Contents | Completion criterion |
| --- | --- | --- |
| Wave 0 | Repository foundation, PRD and SPEC, build-script skeleton, Blood workspace and pinned `math` dependency | After specification approval, an empty engine builds to wasm and staticlib. |
| Wave 1 | Core (World, ECS, camera, mesh, material, physics, showcase) and WebGL2 showcase | The physics showcase runs and is operable in the browser. |
| Wave 2 | Metal backend and native viewer, offscreen export, rendering parity verification | WebGL2 and Metal images of the same scene agree within tolerance. |
| Wave 3 | Material assets, JSON foundation, `.bscene` save/load, glTF (GLB) import | Save/restore and GLB import are confirmed by ABI tests and on screen. |
| Wave 4 | Editor UI completion, native HUD and control polish, accessibility and responsive support | The full sequence of edit, save, load, and import completes in the browser. |
| Wave 5 | Physics stabilization and performance improvement, all tests, image verification, README and control documentation | Acceptance criteria 1-10 are met. |
| Wave 6 | Linux (X11/GLX) and Windows (Win32/WGL) OpenGL 3.3 native hosts, HUD, build steps, Linux verification | Acceptance criterion 11 is met. Windows provides source and build scripts, with execution marked unverified. |
| Wave 7 (M1 foundation) | Hierarchy and Group, layers, camera pool, spot / hemisphere lights, 2 shadow slots, triangle raycast, frame v2 and ABI 2, scene v2, three-host and editor support | Acceptance criterion 12 is met. ABI 2 / FRAME 2 / SCENE 2. |
| Wave 8 (M2) | Textures / PBR maps / transparency / IBL / fog / skybox, `.bmat` v2 / `.bscene` v3, glTF embedded images, three-host and editor support | Acceptance criterion 13 is met. ABI 3 / SCENE 3 / MATERIAL 2. |
| Wave 9 (M3) | Instancing / LOD / sprites / points / lines / particles / RT / post, `.bscene` v4, three-host support | Acceptance criterion 14 is met. ABI 4 / SCENE 4. |
| Wave 10 (M4) | Animation clips / mixer / skinning / morphs, glTF animations / skins / morphs, `.bscene` v5, three-host support | Acceptance criterion 15 is met. ABI 5 / SCENE 5. |
| Wave 11 (M5) | Full glTF / OBJ/STL/PLY / fly controls / README comparison table / SPEC finalization, `.bscene` v6 | Acceptance criterion 16 is met. ABI 6 / SCENE 6. |
| M4-M6 (implemented) | M4 animation / skinning / morphs; M5 full glTF / OBJ / STL / PLY / fly; M6 EXT_meshopt_compression / glTF rotation channel / editor UX (gizmo, undo/redo, Euler orders, sampler UI) / audit optimizations | ABI 5 / SCENE 5 at M4, ABI 6 / SCENE 6 at M5, ABI 7 then 8 during M6. Acceptance criteria 15 and 16 satisfied. |

## 13. Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Blood language constraints prevent the intended structs or arrays | Core-design rework | A fixed-array flat `World`, C ABI, wasm execution, staticlib linking, and Metal offscreen rendering were proven in advance. Small verifications are passed first during implementation. |
| Physics diverges due to Blood numeric / math precision differences | Showcase breakdown | Fixed stepping, velocity and position clamping, NaN checks, automatic out-of-range recovery, and physics unit tests are run each wave. |
| Appearance drifts due to shader differences between the two backends | Parity failure | Color space, tone mapping, lighting equations, and constants are fixed by the specification, and image comparison of the same `.bscene` is automated. |
| Fixed-capacity overflow | Import failure for large models | Capacities are stated in the specification, required amounts are computed before import, and overflow is returned. The editor shows the reason in English. |
| Browser GPU differences or headless rendering differences | Verification instability | Offscreen comparison is done at 1x, without MSAA, at fixed resolution; performance measurement is done interactively. |
| Objective-C host implementation grows | Schedule delay | The host is limited to rendering, input, file I/O, and HUD; all logic lives in the Blood core. |
| Linux / Windows GPU driver differences or unverified environments | Native appearance or behavior differences | Limited to OS-standard APIs and OpenGL 3.3 core; Linux is auto-verified with Xvfb and Mesa llvmpipe. Windows provides only source and build scripts, with execution verification marked not performed. |
| pre-alpha Blood updates break the build | Reduced reproducibility | The toolchain and `math` tags are pinned, and verification scripts check versions. |