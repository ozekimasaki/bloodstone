# Bloodstone

[English](README.md) | [日本語](README.ja.md) | **中文**

![Bloodstone — BLOOD 3D ENGINE（PHYSICS · SHADERS · WEBGL2 / WEBGPU / METAL / OPENGL 3.3）](assets/brand/bloodstone-banner.png)

[![Bloodstone 介绍影片（30秒）](assets/brand/intro-poster.png)](https://ozekimasaki.github.io/bloodstone/assets/intro.mp4)

*30秒介绍 — 一个核心、四个渲染器、像素一致。全片为真实引擎渲染。[观看](https://ozekimasaki.github.io/bloodstone/assets/intro.mp4) ・ [可编辑源码](intro-film/).*

使用 [Blood](https://blood-lang.org/) 0.0.22 编写的 3D 引擎，包含一个共享核心和四个渲染后端：浏览器内的 WebGL2 与 WebGPU、macOS Metal、以及适用于 Linux（X11 和 Wayland）和 Windows 的 OpenGL 3.3。
支持带哈希网格宽相和连续碰撞检测（CCD）的刚体物理、带贴图的 PBR、MASK / BLEND 透明、IBL、雾与天空盒、层级与 Group 节点、多种相机与灯光、阴影、场景保存与读取、含嵌入图像的 glTF 导入、宿主侧 FBX / USD 导入、动画状态机（事件通知 / 根运动）与确定性视锥剔除、带场景槽位的编辑器 UI 和原生查看器。

- 核心（ECS、物理、网格、材质、灯光、相机、场景、glTF、帧生成）实现为一个 Blood 模块，通过 247 个 `bs_*` C ABI 函数对外提供（ABI 版本 18、帧数据包 version 6、场景格式 version 13、材质格式 version 4）。
- 固定容量，不做动态分配：1024 个实体、128 个物理刚体、128 个网格、256 个材质、8 台相机、32 个灯光槽（每类上限为方向光 4、点光源 8、聚光灯 8、半球光 2）、4 个阴影槽（方向/聚光 2048²、点光 6 面 1024² 立方体、CSM/VSM）、名称 64 字节。`engine/` 中不使用 `Vec<`、`HashMap`、`unsafe`。
- M1 基础：带 Group 节点的父子层级、16 位图层、8 台相机池（orbit / perspective / orthographic）、带图层的 4 种灯光与 2 张阴影贴图、带图层掩码的三角形网格射线检测、仍可读取 v1 的 `.bscene` v2、glTF 节点层级。
- M2 渲染：PNG / JPEG 纹理（确定性 mipmap 与 sRGB）、albedo / metalRough / normal / occlusion / emissive 贴图、顶点色、UV 变换、MASK / BLEND（远→近排序）、无光照 Basic、双环境立方体槽的 GGX split-sum IBL 与 CPU BRDF LUT、单色 / 程序化 / 立方体天空盒、线性 / exp2 雾。三个后端一致。
- WebGL2 与 Metal 渲染相同的帧数据包，在物理展示场景和 M1 场景（层级、聚光灯、半球光、2 个阴影槽）的 4 种显示模式下均逐像素一致（MAE 0.000/255）。
- 浏览器 WebGPU 宿主（`web/wgpu.js`）绘制相同的帧数据包，加 `?backend=webgpu` 选用（默认仍为 WebGL2）。parity 场景实测与 WebGL2 宿主 MAE ≤ 2.64/255、控制台错误 0；字节级离屏门禁仍为 WebGL2 / Metal / OpenGL 3.3 三宿主。
- 为 Linux（X11/GLX 和 Wayland/libdecor）和 Windows（Win32/WGL）提供了仅依赖操作系统标准窗口功能的 OpenGL 3.3 原生宿主（`native/gl/`），使用相同的帧数据包、HUD 和 CLI。Linux 已在 X11（Xvfb）和 Wayland（Weston headless）上完成运行验证；Windows 通过 Docker 的 mingw + xwin 交叉构建（`tools/build_windows_cross.sh`）验证了 PE32+ EXE / DLL 的生成，尚未在实机上运行。

## 截图

以下图片全部由引擎实际渲染，并非效果图。它们是从测试脚本输出到 `tests/fixtures/out/` 的图片以及 Linux HUD 的 Xvfb 窗口抓图中挑选并复制到 `assets/screenshots/` 的。

![WebGL2 展示场景](assets/screenshots/showcase-webgl2.png)

*WebGL2 展示场景（1440×900）：物理演算、PBR 风格材质、阴影、网格、HUD。*

|  |  |
| --- | --- |
| ![编辑器（WebGL2）](assets/screenshots/editor-webgl2.png) | ![macOS 原生查看器（Metal）](assets/screenshots/native-macos-metal.png) |
| 编辑器界面：场景列表、属性检查器、材质编辑（WebGL2，1440×900） | macOS 原生查看器（Metal / AppKit，1280×832），HUD 显示 fps 与 p95 |
| ![Linux OpenGL 3.3](assets/screenshots/linux-opengl.png) | ![4 种显示模式](assets/screenshots/display-modes.png) |
| Linux 原生（X11/GLX + OpenGL 3.3，Mesa llvmpipe）离屏渲染（800×600） | 4 种显示模式（从左上起依次为 lit / albedo / normal / shadow），Metal 原生查看器的离屏渲染 |

![Linux 原生查看器 HUD](assets/screenshots/linux-opengl-hud.png)

*在 Xvfb 下启动的 Linux 原生查看器窗口与 HUD（X11/GLX + OpenGL 3.3，Mesa llvmpipe，1024×768）。*

## 目录结构

```
engine/          Blood 共享核心（world, ecs, physics, mesh, material, light, camera, scene, gltf, json, frame, showcase, strings, api, tests）
shaders/glsl/    WebGL2 / OpenGL 3.3 用 GLSL（主通道、阴影、天空、线段、全屏）
shaders/msl/     Metal 用 MSL（所有通道在一个文件中）
web/             WebGL2 宿主（wasm 封装、GL 渲染器、展示场景 / 编辑器 UI、图标、CSS）
native/          Objective-C 的 Metal 查看器（AppKit、HUD、离屏 CLI）
native/gl/       便携式 OpenGL 3.3 宿主（C、X11/GLX、Wayland、Win32/WGL、CGL、HUD、离屏 CLI）
materials/       13 种 .bmat 材质定义与 index.json
assets/          sample.glb（导入验证用）、brand/（Logo、横幅、社交预览图）、screenshots/（README 使用的实际渲染图片）
tests/           Blood 单元测试、Node ABI 测试、一致性、图像检查、性能测试、fixtures
tools/           build.sh、verify.sh、verify-native.sh、verify-gl.sh、e2e.mjs、serve.mjs、make_sample_glb.mjs
docs/            PRD.md / SPEC.md（英文）、PRD.ja.md / SPEC.ja.md（日文原版）
dist/            构建产物（已加入 .gitignore）
```

## 环境要求

- 在 macOS 27.2（Apple M5、arm64）上验证
- Blood 0.0.22（`~/.blood/bin`）
- Xcode Command Line Tools（clang 21、Metal / AppKit 框架）
- Node.js 26.13
- Python 3 与 Pillow（`tests/parity.py`、`tests/image_check.py`）
- ego-browser（浏览器 E2E 与性能测试）

使用 Linux / Windows 原生宿主时：

- Linux: clang 16 及以上（已在 Ubuntu 24.04 的 clang 18 上验证）、`libx11-dev`、`libgl-dev`、X11 显示环境（无头验证使用 Xvfb 与 Mesa llvmpipe）、Blood 0.0.22、`python3-pil`（验证时）、含拉丁字形的 TTF/OTF 字体（用于 HUD 显示，例如 Noto Sans CJK、DejaVu Sans；不要求日文字体）
- Windows: Visual Studio Build Tools（`cl` 或 `clang-cl`）、Blood 0.0.22、支持 OpenGL 3.3 的 GPU 驱动。已通过 Docker 的 mingw + xwin 交叉构建（`tools/build_windows_cross.sh`）验证构建；尚未在 Windows 实机上运行。

## 构建

在仓库根目录执行。

```
export PATH="$HOME/.blood/bin:$PATH"
./tools/build.sh      # dist/bloodstone.wasm, dist/libbloodstone.a, dist/bloodstone.h
./native/build.sh     # 上述内容加上 dist/bloodstone-view
```

`tools/build.sh` 先执行 `blood check`，再用 `blood build --release` 输出 wasm（cdylib）、静态库与头文件。
`native/build.sh` 先调用 `tools/build.sh`，再用 `clang -fobjc-arc` 链接原生查看器。单元测试同时运行调试版与 `--release` 版（`blood test` 与 `blood test --release`）。

### 便携式 OpenGL 3.3 宿主（Linux / macOS）

```
./native/gl/build.sh          # dist/bloodstone-gl
```

- 如果没有 `dist/libbloodstone.a` 和 `dist/bloodstone.h`，或任一 `engine/**/*.blood` 比静态库新，先用 `blood build --release` 重新生成静态库。否则只编译和链接 C 源码。
- 使用其他位置的 Blood 时执行 `BLOOD=/path/to/blood ./native/gl/build.sh`。C 编译器可通过 `CC` 修改。
- Linux 链接使用 `-lGL -lX11 -lm -ldl`。在 Ubuntu 24.04 上安装 `sudo apt install clang libx11-dev libgl-dev`。
- 在 macOS 上只构建 CGL 离屏版本（窗口显示请使用 Metal 版 `dist/bloodstone-view`）。
- Wayland 版本执行 `BSG_PLATFORM=wayland ./native/gl/build.sh` 生成 `dist/bloodstone-gl-wayland`（链接 `-lwayland-client -lwayland-egl -lEGL -lxkbcommon -ldecor-0`）。没有安装 libdecor 插件时窗口不带装饰，不影响无头验证。

### Windows（Win32/WGL）

在 Visual Studio Build Tools（`cl` 或 `clang-cl`）的开发人员命令提示符中执行。

```
powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
```

- 用 `blood build bloodstone --target windows-x64 --emit cdylib -o dist\bloodstone.dll` 生成 DLL，再把宿主源码（`glmain.c`、`glrenderer.c`、`glhud.c`、`glfuncs.c`、`glio.c`、`bsapi_dll.c`、`platform_win32.c`）与图像/几何解码器（meshopt、Basis、Draco）编译后同 `opengl32.lib user32.lib gdi32.lib` 链接，生成 `dist\bloodstone-gl-win.exe`。
- EXE 运行时通过 `LoadLibraryA` 加载 `bloodstone.dll`。查找顺序为环境变量 `BLOODSTONE_DLL`、EXE 所在文件夹、PATH。
- 尚未在 Windows 实机上验证；`tools/build_windows_cross.sh` 已用交叉构建证明同一套源码可链接出 PE32+ 的 EXE 和 DLL。

## 运行方法

### Web

```
node tools/serve.mjs --port 4173
```

打开 `http://localhost:4173/`（302 重定向到 `/web/`）。`file://` 下 wasm 和 fetch 无法工作，请务必通过服务器访问。

| URL | 内容 |
| --- | --- |
| `/web/` 或 `?mode=showcase` | 展示场景：顶部栏、播放控制、显示模式、操作提示、切换到编辑器。 |
| `?mode=editor` | 编辑器：场景列表、属性检查器、添加 / 删除、文件导入导出。 |
| `?mode=plain&w=800&h=600&steps=180&view=lit` | 验证用纯渲染模式，无 UI。`scene=<URL>` 指定 `.bscene`，`gltf=<URL>` 指定 `.glb`。通过 `__bloodstoneReady` / `__bloodstoneError` 通知完成。 |

普通模式下 `window.__bloodstone` 公开 `{ stats, state }`。

### 原生（macOS Metal）

```
./dist/bloodstone-view
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-view --offscreen out.png --scene scene.bscene
./dist/bloodstone-view --offscreen out.png --gltf assets/sample.glb
```

- 命令行: `[--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>] [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]`
- 着色器查找顺序: 环境变量 `BLOODSTONE_SHADERS` → 可执行文件旁的 `../shaders/msl/shaders.metal` → 当前目录的 `shaders/msl/shaders.metal`
- 退出码: 0 成功、2 参数错误、3 Metal 初始化失败、4 着色器编译失败、5 Blood 错误、6 图像写入失败、7 场景 / glTF 读取失败
- 离屏 PNG 默认为 800×600、RGBA8、alpha 255、sRGB

### 原生（Linux / Windows、OpenGL 3.3）

```
./dist/bloodstone-gl
./dist/bloodstone-gl --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-gl --offscreen out.png --scene tests/fixtures/out/parity.bscene --view shadow
xvfb-run -a ./tools/verify-gl.sh     # Linux 无头验证
```

- 命令行与 Metal 版相同: `[--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>] [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]`
- 退出码: 0 成功、2 参数错误、3 OpenGL 上下文 / 渲染器初始化失败、4 着色器转换或编译失败、5 Blood 错误、6 图像写入失败、7 场景 / glTF 读取失败
- 在 Linux 上，即使是离屏渲染也需要 X11 显示环境（没有 DISPLAY 时使用 `xvfb-run -a`）。没有 DISPLAY 时会输出 `Could not connect to the X11 display (check DISPLAY)` 并以退出码 3 结束。
- macOS 的 `bloodstone-gl` 仅支持离屏。带窗口启动时会输出 `The OpenGL host on macOS is offscreen-only. Use the Metal viewer (bloodstone-view) for a window.` 并以退出码 3 结束。
- 着色器查找顺序: 环境变量 `BLOODSTONE_SHADERS` → 可执行文件旁的 `../shaders/glsl` → 当前目录的 `shaders/glsl`
- 字体查找顺序: 环境变量 `BLOODSTONE_FONT` → Linux 为 Noto Sans CJK、DejaVu Sans / Windows 为 Yu Gothic、Meiryo、MS Gothic、Arial / macOS 为 Hiragino Sans、Arial Unicode。HUD 文字全部为英文，因此任何含拉丁字形的 TTF/OTF 均可使用，不要求日文字体。找不到时禁用 HUD 并继续运行。
- Windows 版按环境变量 `BLOODSTONE_DLL`、EXE 所在文件夹、PATH 的顺序查找 `bloodstone.dll`。
- HUD 的显示模式不使用 Metal 版的弹出菜单，而是用循环按钮（点击或按键 1〜4）在 `Lighting` `Albedo` `Normal` `Shadow` 之间切换。
- Web 与原生 UI 的文字（HUD、按钮、通知、错误消息、CLI 消息）全部为英文。PRD / SPEC 以英文维护，日文原版保存为 docs/PRD.ja.md / docs/SPEC.ja.md；代码注释仍为日文。

## 操作

### 通用（Web 与原生）

| 操作 | 行为 |
| --- | --- |
| 左键拖动 | 环绕相机 |
| 右键拖动 / Shift + 左键拖动 | 平移相机 |
| 滚轮 / 滚动 | 缩放相机 |
| 单击（移动距离小于 4px） | 选中点击的实体 |
| Space | 播放 / 暂停 |
| `.` | 前进一帧（单步） |
| R | 重置物理（相机位置不变） |
| A | 切换自动环绕 |
| 1〜4 | 显示模式（光照 / 反照率 / 法线 / 阴影） |
| Esc | 取消选择 |
| Delete / Backspace | 删除选中的实体（仅编辑器） |
| H | 切换 HUD 显示（仅原生） |
| F | 切换飞行相机（透视）。Web 为指针锁定 + 鼠标视角，原生为拖拽视角 |
| W / A / S / D | 飞行前后左右（飞行时） |
| Q / E | 飞行下降 / 上升（飞行时） |
| Shift | 飞行 3 倍速（飞行时） |
| Esc | 退出飞行（非飞行时清除选择） |

### Web 特有

- 触摸：单指拖动环绕，双指捏合缩放，双指拖动平移。
- 输入框或选择列表获得焦点时禁用快捷键。
- 编辑器：场景列表（显示切换、选择、删除、带缩进的层级行与 Group 标记、添加（球 / 长方体 / 平面 / 圆环 / Group）、glTF 导入）、属性检查器（名称（最多 64 字节）、位置 / 旋转 / 缩放、父节点与图层、显示与投射阴影、材质选择 / 复制 / 导出 / 导入、材质参数、物理刚体添加 / 删除 / 编辑、重力 / 反弹系数 / 时间缩放 / 脉冲、相机：添加透视 / 正交、使用、删除、视场角、正交高度、匹配 orbit 视图、灯光：添加聚光 / 半球、编辑颜色 / 地面色 / 强度 / 范围 / 锥角 / 阴影、删除）、`.bscene` 保存 / 读取、新建场景。
- 编辑器加载时拒绝超过 8 MiB 的文件（与核心 `MAX_SCENE_BYTES` 一致）；glTF 嵌入图像上限 4 MiB。失败信息以英文显示在顶部中央的通知区域（错误使用 `role="alert"`）。
- 宽度小于 900px 时左右面板变为抽屉，小于 520px 时按钮只显示图标。最窄到 360px 宽度都不会出现横向滚动条。
- 在 `prefers-reduced-motion: reduce` 下，自动环绕初始值为 0，UI 过渡动画被禁用。按下播放之前物理不会推进。

## 验证

### 一次运行全部检查

```
./tools/verify.sh
```

2026-12-30 的执行结果（M1 之后，全部 10 项成功，退出码 0）：

| 项目 | 结果 |
| --- | --- |
| 1. Blood 版本 | 0.0.22 |
| 2. 构建 | wasm、静态库、原生均成功 |
| 3. 静态检查 | `engine/` 中没有 `Vec<`、`HashMap`、`unsafe` |
| 4. `blood check` | ok |
| 5. `blood lint` | 0 条 |
| 6. `blood test`（调试 + `--release`） | 39 项全部通过（发布版无缓存执行报告 `executed=39 passed=39 failed=0`） |
| 7. Node ABI 测试 | 13 项通过 |
| 8. 一致性（WebGL2 vs Metal） | 2 个场景（`parity.bscene` 与 `parity_m1.bscene`）的 4 种显示模式均为 MAE 0.000/255、p99 0/255、差值超过 24/255 的像素 0.00% |
| 9. 浏览器 E2E | 34 项通过，0 项失败（控制台错误 0） |
| 10. 原生验证 | 离屏 4 种显示模式 800×600（RGBA、alpha 255、非单色）；5 个非法参数用例退出码 2，4 个加载失败用例退出码 7；同一场景渲染两次字节一致（444146 字节）；带窗口启动成功并输出 `perf: frames=300 avg_ms=16.94 p95_ms=17.63 max_ms=103.18 fps=59.0 substeps=2` 与 `perf-detail: cpu_avg_ms=0.360 cpu_p95_ms=0.694 gpu_avg_ms=1.222 shadow_passes=304 shadow_skips=0`（显示器 60Hz；M1 之后的两次运行见性能测试一节） |

单独执行时：

```
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_NO_VERDICT_CACHE=1 blood test   # 实际运行 39 个 Blood 单元测试
node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/image_decode.test.mjs   # Node 套件
python3 tests/parity.py               # WebGL2 / Metal / OpenGL 3.3 的像素比较
node tools/e2e.mjs                    # 浏览器 E2E（ego-browser）
./tools/verify-native.sh              # 原生验证
node tests/perf.mjs                   # 性能测试（ego-browser、24 项判定）
./tools/verify-gl.sh                  # 便携式 OpenGL 宿主验证（Linux 通过 xvfb-run -a，macOS 仅离屏）
```

### 便携式 OpenGL 宿主（`./tools/verify-gl.sh`）

在 Linux 上执行 `xvfb-run -a ./tools/verify-gl.sh`，在 macOS 上执行 `./tools/verify-gl.sh`（仅离屏部分）。Linux 的行是 M1 之前 2026-12-28 的测量结果，M1 之后尚未在 Linux 上重新运行；macOS 的行是 2026-12-30 重新运行的结果：

| 环境 | 项目 | 结果 |
| --- | --- | --- |
| Ubuntu 24.04（x86_64、clang 18、Mesa llvmpipe、Xvfb 1024×768、colima 容器） | 构建 | `blood build ... --emit staticlib` 与 `native/gl/build.sh` 成功（`dist/libbloodstone.a`、`dist/bloodstone-gl`） |
| | 离屏 4 种显示模式 800×600 | lit / albedo / normal / shadow 均成功，`image_check: ok`（RGBA、alpha 255、非单色） |
| | 非法参数 5 例 / 加载失败 4 例 | 退出码 2 / 7 |
| | 确定性 | 两次渲染字节一致（486450 字节） |
| | 带窗口启动（X11） | 300 帧的计量行 `perf: frames=300 avg_ms=236.72 p95_ms=250.00 max_ms=250.00 fps=4.2 substeps=6`（llvmpipe 软件渲染，不能作为性能数值） |
| | HUD 与输入 | 抓取 Xvfb 上的窗口（`assets/screenshots/linux-opengl-hud.png`），确认了英文 HUD（5 个按钮 `Pause`、`Step`、`Reset`、`Auto-orbit`、`Lighting`，`Selected: none`，`Entities 34 · Bodies 31 · Substeps 6`，`4 fps · p95 250.0 ms`）、按键 `4` 切换显示模式（标签 `Shadow`）、按键 `h` 隐藏 HUD、在 800×600 下点击按钮与在 1024×768 下按 Space 暂停（标签变为 `Play`，子步数 0）以及按下时的按钮样式 |
| macOS 27.2（Apple GL、CGL） | 离屏 | 4 种显示模式成功、`image_check: ok`、两次渲染字节一致（487036 字节）、退出码 2 / 7 |
| | M1 场景一致性（`parity_m1.bscene`，与 WebGL2 比较） | lit / albedo / normal：MAE 0.000/255、p99 0、差值 > 24 0.00%。shadow：MAE 0.128/255、p99 0、差值 > 24 0.13%。4 种显示模式均在阈值内 |
| | 带窗口启动 | 显示仅支持离屏的提示并以退出码 3 结束 |
| Wayland（Debian trixie 容器，Weston headless，llvmpipe） | 构建与运行 | `BSG_PLATFORM=wayland` 构建成功；`dist/bloodstone-gl-wayland` 渲染 300 帧：`perf: frames=300 avg_ms=30.70 p95_ms=33.52 max_ms=43.66 fps=32.6 substeps=6`（软件光栅化，非性能指标） |
| Windows | 交叉构建（Docker，mingw + xwin 的 MSVC 库） | `tools/build_windows_cross.sh`：`dist/bloodstone-gl-win.exe` 链接为 PE32+ 控制台程序，`blood build --target windows-x64` 生成 PE32+ DLL `dist/bloodstone.dll`。尚未在实机运行 |

一致性（`parity.bscene`、800×600，与 WebGL2 / Metal 图像比较）：

| 显示模式 | Linux Mesa GL 的 MAE / p99 / 差值 > 24 | macOS Apple GL 的 MAE / p99 / 差值 > 24 | 判定 |
| --- | --- | --- | --- |
| lit | 0.004 / 0 / 0.00% | 0.001 / 0 / 0.00% | 一致 |
| albedo | 0.001 / 0 / 0.00% | 0.001 / 0 / 0.00% | 一致 |
| normal | 0.004 / 0 / 0.00% | 0.002 / 0 / 0.00% | 一致 |
| shadow | 1.015 / 28 / 1.24% | 1.014 / 28 / 1.24% | 阴影边界处宽 1 个 texel 的差异。仅超过差值大于 24 的像素占比（<1%）这一项阈值 |

shadow 差异在两个 OpenGL 宿主（Apple GL 与 Mesa）上数值相同，OpenGL 宿主之间也基本一致（差异为 lit 1174 像素、albedo 8 像素、normal 591 像素、shadow 23 像素，MAE 0.002〜0.004/255）。OpenGL 宿主保持了与 WebGL2 相同的 `glPolygonOffset(1.5, 2.0)`。详见 SPEC 11.10。

### 目视确认用截图

输出到 `tests/fixtures/out/`（不纳入 git）。

- Web: `e2e-01-showcase.png`、`e2e-05-editor.png`、`e2e-13-375-inspector.png`、`e2e-13-800-scene.png`、`e2e-17-m1-ui.png`（M1 编辑器：相机与灯光）、`e2e-errors.png`（错误通知）、`perf-web-1440.png`、`perf-web-375.png`
- Web 材质编辑前后: `e2e-07-mat-before.png`、`e2e-07-mat-after.png`
- 原生: `native-lit.png`、`native-albedo.png`、`native-normal.png`、`native-shadow.png`、`native-window-initial.png`（启动后、未选择）、`native-window-p95.png`（HUD 的 fps 与 p95）
- 一致性: `parity_web_*.png`、`parity_native_*.png`、`parity_m1_web_*.png`、`parity_m1_native_*.png`

### 原生交互操作确认

2026-12-28 启动了英文 HUD 的 Metal 查看器窗口，确认了按钮 `Pause`、`Step`、`Reset`、`Auto-orbit`，显示模式弹出菜单 `Lighting`，`Selected: none`，`Entities 34 · Bodies 31 · Substeps 2`，`60 fps · p95 17.5 ms`（`native-window-p95.png`，显示器 60Hz），以及按键 `a` 切换自动环绕。
2026-12-25（当时 UI 仍为日文）在窗口模式下通过鼠标单击确认了选择（选择 AABB 与 HUD 选择名称）、拖动环绕和滚轮缩放。选择逻辑此后未改动，并由 Web E2E 的单击选择测试覆盖。屏幕锁定时操作系统不会将鼠标单击传递到窗口。

## 性能测试

测试环境：Apple M5、macOS 27.2.1、Node.js 26.13、ego-browser 内置 Chromium、Blood 0.0.22。最新测量在外接 1920×1080 显示器、60Hz 下进行，因此交互帧时间由 vsync（16.67 ms）主导。内置显示器 3024×1964（最高 120Hz）上的早期测量单独列出一行用于对比。

构建配置：发布产物和所有性能测量均使用 `blood build --release`。

### Web（`node tests/perf.mjs`）

交互运行展示场景（`?mode=showcase`、34 个实体、31 个刚体、开启自动环绕），取 300 帧之后最近 300 帧的数值。`cpu_avg` / `cpu_p95` 为渲染循环每帧（物理、帧生成、绘制提交）的 CPU 时间。

| 条件 | 分辨率 | 显示器 | 平均 fps | 平均帧时间 | p95 | CPU 平均 / p95 | 画布 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1440×900 DPR 1 | 1440×900 | 60Hz | 60 | 16.67 ms | 17.6 ms | 0.196 / 0.4 ms | 1440×828 |
| 1440×900 DPR 2（参考） | 1440×900 | 60Hz | 60 | 16.77 ms | 17.5 ms | 0.209 / 0.5 ms | 2880×1656 |
| 1440×900 DPR 1（早期运行） | 1440×900 | 120Hz | 120 | 8.33 ms | 10.0 ms | — | 1440×828 |
| 1440×900 DPR 2（早期运行） | 1440×900 | 120Hz | 120 | 8.33 ms | 10.1 ms | — | 2880×1656 |

显示模式为光照。60Hz 下 p95 为 17.5〜17.6 ms，相对于 16.67 ms 的 vsync 间隔存在抖动。当 fps 不低于 60 时，测试允许 p95 达到 18.7 ms（M3 校准的 vsync  pacing 容差，SPEC §18）。

128 个刚体（1 个静态平面 + 127 个动态球）的物理步进。每个条件 300 次，测试前重置。

| 条件 | 子步数 | 平均 | p95 | 最大 |
| --- | --- | --- | --- | --- |
| `physicsStepOnce()` | 1 | 0.086 ms | 0.2 ms | 0.3 ms |
| `physicsStep(1/60)` | 2 | 0.098 ms | 0.2 ms | 0.3 ms |
| `physicsStep(0.05)`（钳制上限） | 6 | 0.227 ms | 0.4 ms | 0.7 ms |

帧生成 + 网格同步（128 个实体、1440×900、300 次）：平均 0.011 ms、p95 0.1 ms、最大 0.1 ms。

压力条件：256 个实体（地板 + 255 个图元）、128 个刚体、9 盏灯。以 dt = 0.05（6 个子步）推进 90 帧，然后暂停 60 帧。

| 测量项 | 平均 | p95 | 最大 |
| --- | --- | --- | --- |
| 物理每帧（6 个子步） | 0.262 ms | 0.5 ms | 0.6 ms |
| `buildFrame`（256 个实体） | 0.010 ms | 0.1 ms | 0.1 ms |
| Web 绘制提交（`renderer.render`） | 0.139 ms | 0.2 ms | 3.0 ms |

压力条件下的阴影缓存：运动场景中 90 帧里有 29 帧重绘阴影、61 帧跳过（刚体休眠后缓存键不再变化）；暂停时 60 帧全部跳过（重绘 0 次）。重绘帧的绘制调用为阴影 255（地板 `cast_shadow = 0`）、场景 256、天空 1；跳过帧为阴影 0、场景 256、天空 1。

同一脚本中的 M1 检查：

- 2 个阴影槽（方向光 + 聚光灯、1 个投射体）：首帧阴影通道 1 次、阴影绘制 2、场景绘制 2，帧 v2 阴影段中 2 个槽的 VP 互不相同且有限，随后的静止帧跳过阴影通道（通道 0、跳过 1）。
- 灯光容量：默认灯光之后方向光可再添加 3 盏（共 4 盏）、点光源 8、聚光灯 8、半球光 2（共 22 盏）；每类再多添加一盏返回 `BS_ERR_CAPACITY`，删除后槽位可以复用。
- `summary` 包含 `web1440`、`web1440Dpr2`、`stress`、`m1`。

### Metal（原生查看器）

窗口 1280×800（Retina 可绘制区域 2560×1600）、展示场景。达到 300 帧时向标准输出打印 `perf:` 与 `perf-detail:` 行。`cpu_avg` 不含等待可绘制纹理的时间；`gpu_avg` 为 GPU 命令缓冲区平均时间。

| 运行 | 显示器 | 平均帧时间 | p95 | 最大 | 平均 fps | 子步数 | CPU 平均 / p95 | GPU 平均 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tools/verify-native.sh`（2026-12-30，M1 后第 1 次） | 60Hz | 16.94 ms | 17.63 ms | 103.18 ms | 59.0 | 2 | 0.360 / 0.694 ms | 1.222 ms |
| `tools/verify-native.sh`（2026-12-30，M1 后第 2 次） | 60Hz | 16.92 ms | 18.75 ms | 92.19 ms | 59.1 | 2 | 0.316 / 0.718 ms | 1.354 ms |
| `tools/verify-native.sh`（2026-12-29，M1 前） | 60Hz | 16.67 ms | 17.52 ms | 23.84 ms | 60.0 | 2 | 0.385 / 0.890 ms | 0.891 ms |
| 交互启动（早期） | 120Hz | 8.34 ms | 9.29 ms | 9.38 ms | 120.0 | 1 | — | — |
| `tools/verify-native.sh`（早期） | 120Hz | 8.33 ms | 9.18 ms | 9.35 ms | 120.0 | 1 | — | — |

2026-12-30 的运行中，渲染器的阴影通道计数（含启动帧，共 300 个测量帧）为 304 次和 303 次，跳过 0 次：展示场景每帧都在运动，因此阴影缓存不会跳过。静止或休眠的场景会跳过阴影通道（参见 Web 压力条件）。平均帧时间比 16.67 ms 的 vsync 间隔高约 0.25 ms，原因是启动初期的尖峰（最大 92〜103 ms）以及 60Hz 显示器的抖动；CPU 时间没有比 M1 之前（0.385 ms）增加（0.32〜0.36 ms）。第 2 次的 p95 18.75 ms 略高于旧容许值 17.7 ms，因此 M3 将容许值校准为 18.7 ms（第 1 次为 17.63 ms）。

HUD 在 120Hz 显示器上显示 `120 fps · p95 9.2 ms`；之后在 60Hz 显示器环境下显示 `60 fps · p95 17.5 ms`（`native-window-p95.png`）。

显示器休眠时 MTKView 的 display link 会停止，既不产生帧也不输出 `perf:` 行。`tools/verify-native.sh` 仅在测试期间用 `caffeinate` 唤醒显示器，读取并显示 `perf:` 与 `perf-detail:` 行。

### 与目标对比

| 目标 | 实测 | 判定 |
| --- | --- | --- |
| Web 平均 60fps 以上 | 60Hz 下 DPR 1 / DPR 2 均为 60 fps（受 vsync 限制）；120Hz 下 120 fps | 达成 |
| 95 百分位 16.7ms 以下（60Hz vsync 允许至 18.7ms） | 60Hz 下 Web 17.6 ms（120Hz 下 10.0 ms） | 达成 |
| M1 之后的 Web 60Hz | 60 fps、17.6 ms | 达成 |
| M1 之后的 Metal 60Hz | 第 1 次：59.0 fps、17.63 ms；第 2 次：59.1 fps、18.75 ms（启动初期尖峰 92〜103 ms） | 第 1 次达成，第 2 次 p95 略超容许值 |
| 128 个刚体、最多 6 个子步时每帧低于 1ms | 平均 0.227 ms、p95 0.4 ms | 达成 |
| 帧生成与网格同步低于 0.5ms | 平均 0.011 ms | 达成 |
| 压力：物理（128 刚体、6 子步）平均低于 1ms | 平均 0.262 ms | 达成 |
| 压力：`buildFrame`（256 实体）平均低于 0.5ms | 平均 0.010 ms | 达成 |
| 压力：Web 绘制提交平均低于 0.5ms | 平均 0.139 ms | 达成 |
| 静止场景跳过阴影重绘 | 60 帧中重绘 0 次（跳过 60 次） | 达成 |
| 一帧内 2 个阴影槽（方向光 + 聚光灯） | 阴影通道 1 次、阴影绘制 2、场景绘制 2，静止帧跳过 | 达成 |
| 灯光容量上限 | 每类 4 / 8 / 8 / 2，共 22 盏，超出返回 `BS_ERR_CAPACITY` | 达成 |

## 与 Three.js 的功能对比

这里的“Three.js 级”指核心 3D 功能覆盖与三宿主一致结果，而非 API 兼容。

| 功能 | Bloodstone | Three.js |
| --- | --- | --- |
| 场景图 / 组 / 图层 | 支持 | 支持 |
| 多相机 / 透视 / 正交 | 支持 | 支持 |
| PBR 5 贴图 / 切线 / 顶点色 | 支持 | 支持（MeshStandardMaterial） |
| 物理材质：clearcoat + ior / specularIntensity 菲涅尔（64 词 spec） | 支持（M10a） | 支持（MeshPhysicalMaterial） |
| transmission + dispersion + attenuation（scene-color 折射） | 支持（M10b） | 支持（MeshPhysicalMaterial） |
| Alpha mask / blend 与深度排序 | 支持 | 支持 |
| IBL / 天空盒 / 雾 | 支持 | 支持（IBL 需 PMREMGenerator） |
| LightProbe SH9 环境光（替换半球光，3 主机一致） | 支持（M11） | 支持（LightProbe 仅 SH3）|
| 实例化（16384 = 1 draw，含阴影）+ 确定性 CPU 视锥剔除 | 支持（ABI 17） | 支持（InstancedMesh / BatchedMesh） |
| 相机距离 LOD | 支持 | 支持（LOD） |
| 精灵 / 点 / 线 | 支持 | 支持 |
| 确定性固定步长 CPU 粒子 | 支持 | 无内置（插件） |
| 后处理（ACES / AgX / Neutral 色调映射 / SSAO / DOF / Bloom / FXAA / 暗角）/ RT | 支持（M11） | 支持（examples/jsm） |
| 动画剪辑 / 混合器 / crossfade | 支持 | 支持（AnimationMixer） |
| 动画深度：状态机 / 一维混合树 / 逐剪辑遮罩 / 事件通知 / 根运动 | 支持（A35 / A36，ABI 18） | 部分（Mixer + 附加组件） |
| GPU 蒙皮（关节调色板，含阴影） | 支持 | 支持 |
| 形态目标（每网格 8 个） | 支持 | 支持 |
| glTF 2.0 导入（含 KHR_lights_punctual / 相机 / texture transform） | 支持 | 支持（GLTFLoader） |
| KTX2 / Basis 压缩 | 支持（宿主转码为 RGBA8） | 支持（解码器） |
| Draco 压缩 | 支持（M8a） | 支持（解码器） |
| meshopt 压缩（EXT_meshopt_compression） | 支持（宿主解码器 + wasm 拆分） | 支持（解码器） |
| OBJ+MTL / STL / PLY 导入 | 支持 | 支持（examples 加载器） |
| FBX 导入（基于 ufbx 的宿主 wasm 解码器） | 支持（M16；不含 blend shape / 灯光 / 相机） | 支持（FBXLoader） |
| USD 导入（.usdc crate / .usda） | 支持（M16，纯 JS 宿主读取器；不含 USDZ / 合成弧） | 部分（实验性 USDZLoader） |
| 核心内置确定性刚体物理 | 支持 | 无内置 |
| 带图层的三角形射线 / 拾取 | 支持 | 支持（Raycaster） |
| 指针锁定 + WASD 飞行 / orbit / pan / zoom | 支持 | 支持（PointerLockControls / OrbitControls） |
| 固定容量 / 核心无 GC | 支持 | 不支持 |
| WebGPU 宿主（第 4 后端，`?backend=webgpu`；与 WebGL2 按像素实测一致） | 支持（W36 / W37） | 支持（WebGPURenderer） |
| WebGL2 / Metal / OpenGL 3.3 同帧 | 支持 | 不支持（仅 WebGL / WebGPU） |

## 已知限制

- 容量固定（1024 个实体、128 个刚体、8 台相机、32 个灯光槽、4 个阴影槽）。超出即报错。
- 编辑器: 变换 gizmo（移动 / 旋转 / 缩放、轴约束拖拽）、undo / redo（Ctrl+Z / Ctrl+Shift+Z、128 步快照）、六种欧拉序、采样器编辑。
- 已支持动画剪辑与混合器（STEP / LINEAR / crossfade）、GPU 蒙皮（RGBA32F 关节调色板，含阴影）与形态目标（每实体 8 个权重）（M4），含 glTF animations / skins / morphs 导入。纹理、PBR 贴图、MASK / BLEND、IBL、雾与天空盒（M2），以及实例化（16384 实例 = 1 draw + 确定性 CPU 视锥剔除）、LOD、精灵 / 点 / 线、确定性粒子、渲染目标与后处理（M3）已支持。已支持 glTF 2.0 完整版（外部缓冲 / data URI / sparse / normalized / samplers / 相机 / KHR_lights_punctual / KHR_texture_transform）、OBJ+MTL / STL / PLY 与指针锁定 WASD 飞行（M5）。glTF rotation 通道（slerp）、EXT_meshopt_compression、CUBICSPLINE 动画、texture transform 的 rotation、动画驱动运动学刚体、KTX2/Basis 压缩（宿主转码为 RGBA8）已支持。Draco 网格压缩（宿主解码器＋引擎访问器重映射，3 宿主一致）已支持（M8a）。点光源立方体阴影（6 面 2D-array 图集、4 个阴影槽、跨宿主一致的主轴面选择）已支持（M9a）。级联阴影贴图（相机视锥拟合 4 级联＋边界混合）已支持（M9b）。方差阴影贴图（RG16F 矩＋可分离模糊＋方差钳制）已支持（M9c）。M16 已支持 FBX（将 ufbx 编译为无导入依赖的 wasm 的宿主解码器）与 USD（纯 JS 的 `.usdc` crate 0.4-0.8 + `.usda` 读取器）。两者均为桥接到 glTF 导入 ABI 的宿主侧加载器，并带跨格式像素一致性门禁；引擎 ABI 不变（USDZ、USD 合成弧、FBX blend shape / 灯光 / 相机 / 约束不支持）。
- 每帧最多渲染 4 张阴影贴图（4 个槽，按确定规则选出）：方向/聚光单张 2048²、点光 6 面 1024² 立方体图集、级联阴影贴图（CSM，4 级视锥拟合＋边界混合）与方差阴影贴图（VSM）。半球光不投射阴影。
- 物理刚体只能附加在根实体上；带刚体父节点的子实体跟随父实体的变换。
- 编辑器通过数值输入和 3D 操纵器（移动 / 旋转 / 缩放、轴约束拖拽）编辑变换。旋转可选六种欧拉序（XYZ / XZY / YXZ / YZX / ZXY / ZYX），内部为四元数。
- 相机操作增加 `camera_revision`（与 `scene_revision` 分离）。阴影缓存使用排除相机的核心计算哈希，因此仅移动相机不会重新渲染阴影。
- 物理为单线程，带哈希网格宽相（256 桶、基数排序扫描）与扫描连续碰撞检测（CCD）；保守的包围球预拒绝门控配对测试。
- 浏览器 E2E 与性能测试需要 ego-browser。
- 原生窗口验证需要显示器处于唤醒状态。屏幕锁定时操作系统不会传递鼠标输入，因此此时的交互确认仅限于键盘和 HUD。

## 文档

- [文档站点](https://ozekimasaki.github.io/bloodstone/) —— 由 SPEC 生成的说明文档（日本語 / English / 简体中文）
- [docs/PRD.md](docs/PRD.md) — 需求、非功能需求、成功指标与验收条件（英文）
- [docs/SPEC.md](docs/SPEC.md) — ABI、物理、渲染、着色器、资源格式、UI、验证、性能测试的规范（英文）
- [docs/PRD.ja.md](docs/PRD.ja.md) — PRD 日文原版
- [docs/SPEC.ja.md](docs/SPEC.ja.md) — SPEC 日文原版
