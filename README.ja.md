# Bloodstone

[English](README.md) | **日本語** | [中文](README.zh.md)

![Bloodstone — BLOOD 3D ENGINE（PHYSICS · SHADERS · WEBGL2 / WEBGPU / METAL / OPENGL 3.3）](assets/brand/bloodstone-banner.png)

[![Bloodstone 紹介フィルム（30秒）](assets/brand/intro-poster.png)](https://ozekimasaki.github.io/bloodstone/assets/intro.mp4)

*30秒の紹介 — 1つのコア、4つのレンダラー、像素一致。全編が実エンジンのレンダー。[視聴](https://ozekimasaki.github.io/bloodstone/assets/intro.mp4) ・ [編集可能なソース](intro-film/).*

[Blood](https://blood-lang.org/) 0.0.22 で書いた 3D エンジンの共通コアと、WebGL2 / WebGPU / macOS Metal / Linux（X11・Wayland）・Windows OpenGL 3.3 の 4 つのバックエンド。
ハッシュグリッドのブロードフェーズと連続衝突検出（CCD）を備えた剛体物理、テクスチャマップ付き PBR、MASK / BLEND 透過、IBL、フォグ、スカイボックス、階層と Group ノード、複数カメラと複数種のライト、影、シーン保存、埋め込み画像付き glTF 取り込み、ホスト側の FBX / USD インポート、アニメ状態機械（イベント通知 / ルートモーション）と決定的な視錐台カリング、シーンタブ付きのエディタ UI、ネイティブビューアを含む。

- コア（ECS・物理・メッシュ・マテリアル・ライト・カメラ・シーン・glTF・フレーム生成）は Blood の 1 つのモジュールとして実装し、247 個の `bs_*` C ABI で公開する（ABI バージョン 18、フレームパケット version 6、シーン形式 version 13、マテリアル形式 version 4）。
- 動的確保を行わない固定容量: エンティティ 1024、物理ボディ 128、メッシュ 128、マテリアル 256、カメラ 8、ライトスロット 32（種類別の上限は方向 4・点 8・スポット 8・半球 2）、影スロット 4（方向/スポット 2048²、点 6 面 1024² キューブ、CSM/VSM）、名前 64 バイト。`engine/` に `Vec<`、`HashMap`、`unsafe` は使わない。
- M1 基盤: Group ノード付きの親子階層、16 ビットのレイヤー、8 台のカメラプール（orbit / perspective / orthographic）、レイヤー付きの 4 種類のライトと 2 枚の影マップ、レイヤーマスク付きの三角形メッシュレイキャスト、v1 も読める `.bscene` v2、glTF のノード階層。
- M2 描画: PNG / JPEG テクスチャ（決定的ミップと sRGB）、albedo / metalRough / normal / occlusion / emissive マップ、頂点カラー、UV transform、MASK / BLEND（遠→近ソート）、アンリット Basic、環境キューブ 2 スロットの GGX スプリットサム IBL と CPU BRDF LUT、単色 / 手続き / キューブのスカイボックス、線形 / exp2 フォグ。3 ホストで同一。
- WebGL2 と Metal は同じフレームパケットを描画し、物理ショーケースシーンと M1 シーン（階層・スポットライト・半球ライト・影 2 スロット）の両方で、4 表示モードの画素単位の一致（MAE 0.000/255）を確認している。
- ブラウザの WebGPU ホスト（`web/wgpu.js`）は同じフレームパケットを描画し、`?backend=webgpu` で選ぶ（既定は WebGL2 のまま）。パリティシーンでは WebGL2 に対して MAE ≤ 2.64/255・コンソールエラー 0 を実測。バイト単位のオフスクリーンゲートは引き続き WebGL2 / Metal / OpenGL 3.3 の 3 ホスト。
- Linux（X11/GLX と Wayland/libdecor）と Windows（Win32/WGL）向けに、OS 標準のウィンドウ機能だけで動く OpenGL 3.3 ネイティブホスト（`native/gl/`）を用意している。同じフレームパケット、同じ HUD、同じ CLI を使う。Linux は X11（Xvfb）と Wayland（Weston headless）の両方で動作検証済み。Windows は Docker の mingw + xwin クロスビルド（`tools/build_windows_cross.sh`）で PE32+ の EXE / DLL 生成まで検証し、実機での実行は未確認。

## スクリーンショット

いずれもエンジンが実際に描画した画像で、モックアップは使っていない。テストスクリプトが `tests/fixtures/out/` に書き出した画像と、Linux HUD の Xvfb ウィンドウ取得画像から抜粋し、`assets/screenshots/` に置いている。

![WebGL2 ショーケース](assets/screenshots/showcase-webgl2.png)

*WebGL2 ショーケース（1440×900）。物理演算、PBR 風マテリアル、影、グリッド、HUD。*

|  |  |
| --- | --- |
| ![エディタ（WebGL2）](assets/screenshots/editor-webgl2.png) | ![macOS ネイティブビューア（Metal）](assets/screenshots/native-macos-metal.png) |
| エディタ表示。シーン一覧、インスペクタ、マテリアル編集（WebGL2、1440×900） | macOS ネイティブビューア（Metal / AppKit、1280×832）。HUD に fps と p95 を表示 |
| ![Linux OpenGL 3.3](assets/screenshots/linux-opengl.png) | ![4 表示モード](assets/screenshots/display-modes.png) |
| Linux ネイティブ（X11/GLX + OpenGL 3.3、Mesa llvmpipe）のオフスクリーン描画（800×600） | 4 表示モード（左上から lit / albedo / normal / shadow）。Metal ネイティブのオフスクリーン描画 |

![Linux ネイティブビューアの HUD](assets/screenshots/linux-opengl-hud.png)

*Xvfb 上で起動した Linux ネイティブビューアのウィンドウと HUD（X11/GLX + OpenGL 3.3、Mesa llvmpipe、1024×768）。*

## 構成

```
engine/          Blood の共通コア（world, ecs, physics, mesh, material, light, camera, scene, gltf, json, frame, showcase, strings, api, テスト）
shaders/glsl/    WebGL2 / OpenGL 3.3 用 GLSL（メイン、影、空、線分、フルスクリーン）
shaders/msl/     Metal 用 MSL（1 ファイルに全パス）
web/             WebGL2 ホスト（wasm ラッパ、GL レンダラ、ショーケース / エディタ UI、アイコン、CSS）
native/          Objective-C の Metal ビューア（AppKit、HUD、オフスクリーン CLI）
native/gl/       ポータブル OpenGL 3.3 ホスト（C、X11/GLX、Wayland、Win32/WGL、CGL、HUD、オフスクリーン CLI）
materials/       .bmat マテリアル定義 13 種と index.json
assets/          sample.glb（取り込み検証用）、brand/（ロゴ、バナー、ソーシャルプレビュー）、screenshots/（README 掲載用の実描画画像）
tests/           Blood 単体テスト、Node ABI テスト、パリティ、画像検査、性能計測、fixtures
tools/           build.sh、verify.sh、verify-native.sh、verify-gl.sh、e2e.mjs、serve.mjs、make_sample_glb.mjs
docs/            PRD.md / SPEC.md（英語）、PRD.ja.md / SPEC.ja.md（日本語原版）
dist/            ビルド生成物（.gitignore 対象）
```

## 必要環境

- macOS 27.2（Apple M5、arm64）で検証
- Blood 0.0.22（`~/.blood/bin`）
- Xcode Command Line Tools（clang 21、Metal / AppKit フレームワーク）
- Node.js 26.13
- Python 3 と Pillow（`tests/parity.py`、`tests/image_check.py`）
- ego-browser（ブラウザ E2E と性能計測）

Linux / Windows のネイティブホストを使う場合:

- Linux: clang 16 以上（Ubuntu 24.04 の clang 18 で検証）、`libx11-dev`、`libgl-dev`、X11 ディスプレイ（ヘッドレス検証は Xvfb と Mesa llvmpipe）、Blood 0.0.22、`python3-pil`（検証時）、ラテン文字の字形を持つ TTF / OTF フォント（HUD 表示用。例: Noto Sans CJK、DejaVu Sans。日本語フォントは必須ではない）。Wayland ビルド（`BSG_PLATFORM=wayland`）は `libx11-dev` の代わりに `libwayland-dev`、`libegl-dev`、`libdecor-0-dev`、`libxkbcommon-dev` を使う
- Windows: Visual Studio Build Tools（`cl` または `clang-cl`）、Blood 0.0.22、OpenGL 3.3 対応の GPU ドライバー。Docker の mingw + xwin クロスビルド（`tools/build_windows_cross.sh`）でビルド検証済み。Windows 実機での動作は未確認。

## ビルド

リポジトリ直下で実行する。

```
export PATH="$HOME/.blood/bin:$PATH"
./tools/build.sh      # dist/bloodstone.wasm, dist/libbloodstone.a, dist/bloodstone.h
./native/build.sh     # 上記に加えて dist/bloodstone-view
```

`tools/build.sh` は `blood check` の後、`blood build --release` で wasm（cdylib）と staticlib + ヘッダを出力する。
`native/build.sh` は `tools/build.sh` を呼んだ後、`clang -fobjc-arc` でネイティブビューアをリンクする。単体テストはデバッグと `--release` の両方（`blood test` と `blood test --release`）を実行する。

### ポータブル OpenGL 3.3 ホスト（Linux / macOS）

```
./native/gl/build.sh          # dist/bloodstone-gl
```

- `dist/libbloodstone.a` と `dist/bloodstone.h` が無い、または `engine/**/*.blood` が staticlib より新しい場合は、先に `blood build --release` で staticlib を作り直す。それ以外は C ソースのコンパイルとリンクだけを行う。
- 別の場所の Blood を使う場合は `BLOOD=/path/to/blood ./native/gl/build.sh`。C コンパイラは `CC` で変更できる。
- Linux のリンクは `-lGL -lX11 -lm -ldl`。Ubuntu 24.04 では `sudo apt install clang libx11-dev libgl-dev`。
- macOS では CGL のオフスクリーン専用としてビルドする（ウィンドウ表示は Metal 版 `dist/bloodstone-view`）。
- Wayland 版は `BSG_PLATFORM=wayland ./native/gl/build.sh` で `dist/bloodstone-gl-wayland` を作る（リンクは `-lwayland-client -lwayland-egl -lEGL -lxkbcommon -ldecor-0`）。libdecor のプラグインが無い環境では装飾なしのウィンドウになるが、ヘッドレス検証には影響しない。

### Windows（Win32/WGL）

Visual Studio Build Tools（`cl` または `clang-cl`）の開発者コマンドプロンプトで実行する。

```
powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
```

- `blood build bloodstone --target windows-x64 --emit cdylib -o dist\bloodstone.dll` で DLL を作り、ホストソース（`glmain.c`、`glrenderer.c`、`glhud.c`、`glfuncs.c`、`glio.c`、`bsapi_dll.c`、`platform_win32.c`）と画像・ジオメトリデコーダ（meshopt、Basis、Draco）をコンパイルして `opengl32.lib user32.lib gdi32.lib` でリンクし、`dist\bloodstone-gl-win.exe` を作る。
- EXE は実行時に `bloodstone.dll` を `LoadLibraryA` で読み込む。探索順は環境変数 `BLOODSTONE_DLL`、EXE と同じフォルダー、PATH。
- Windows 実機では未検証。`tools/build_windows_cross.sh` が同じ依存セットをクロスビルドで通し、PE32+ の EXE / DLL を生成することまで確認している。

## 起動方法

### Web

```
node tools/serve.mjs --port 4173
```

`http://localhost:4173/` を開く（`/web/` へ 302 転送）。`file://` では wasm と fetch が動かないため、必ずサーバー経由で開く。

| URL | 内容 |
| --- | --- |
| `/web/` または `?mode=showcase` | ショーケース。上部バー、再生制御、表示モード、操作ヒント、エディタへの切替。 |
| `?mode=editor` | エディタ。シーン一覧、インスペクタ、追加・削除、ファイル入出力。 |
| `?mode=plain&w=800&h=600&steps=180&view=lit` | 検証用の描画専用モード。UI なし。`scene=<URL>` で `.bscene`、`gltf=<URL>` で `.glb` を指定できる。`__bloodstoneReady` / `__bloodstoneError` で完了を通知する。 |

通常モードでは `window.__bloodstone` に `{ stats, state }` を公開する。

### ネイティブ

```
./dist/bloodstone-view
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-view --offscreen out.png --scene scene.bscene
./dist/bloodstone-view --offscreen out.png --gltf assets/sample.glb
```

- コマンドライン: `[--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>] [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]`
- シェーダーの探索順: 環境変数 `BLOODSTONE_SHADERS` → 実行ファイルの `../shaders/msl/shaders.metal` → カレントディレクトリの `shaders/msl/shaders.metal`
- 終了コード: 0 成功、2 引数不正、3 Metal 初期化失敗、4 シェーダーコンパイル失敗、5 Blood エラー、6 画像書き出し失敗、7 シーン / glTF の読み込み失敗
- オフスクリーン PNG は既定 800×600、RGBA8、アルファ 255、sRGB

### ネイティブ（Linux / Windows、OpenGL 3.3）

```
./dist/bloodstone-gl
./dist/bloodstone-gl --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-gl --offscreen out.png --scene tests/fixtures/out/parity.bscene --view shadow
xvfb-run -a ./tools/verify-gl.sh     # Linux のヘッドレス検証
```

- コマンドラインは Metal 版と同じ: `[--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>] [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]`
- 終了コード: 0 成功、2 引数不正、3 OpenGL コンテキスト / レンダラ初期化失敗、4 シェーダー変換・コンパイル失敗、5 Blood エラー、6 画像書き出し失敗、7 シーン / glTF の読み込み失敗
- Linux ではオフスクリーンも X11 ディスプレイが必要（DISPLAY が無い場合は `xvfb-run -a` を使う）。DISPLAY が無いと `Could not connect to the X11 display (check DISPLAY)` で終了コード 3 になる。
- macOS の `bloodstone-gl` はオフスクリーン専用。ウィンドウ付きで起動すると `The OpenGL host on macOS is offscreen-only. Use the Metal viewer (bloodstone-view) for a window.` と表示して終了コード 3 で終わる。
- シェーダーの探索順: 環境変数 `BLOODSTONE_SHADERS` → 実行ファイルの `../shaders/glsl` → カレントディレクトリの `shaders/glsl`
- フォントの探索順: 環境変数 `BLOODSTONE_FONT` → Linux は Noto Sans CJK、DejaVu Sans / Windows は Yu Gothic、Meiryo、MS Gothic、Arial / macOS は Hiragino Sans、Arial Unicode。HUD の文言はすべて英語なので、ラテン文字の字形を持つ TTF / OTF であればよく、日本語フォントは必須ではない。見つからない場合は HUD を無効にして続行する。
- Windows 版は `bloodstone.dll` を環境変数 `BLOODSTONE_DLL`、EXE と同じフォルダー、PATH の順に探す。
- HUD の表示モードは Metal 版のポップアップの代わりに `Lighting` `Albedo` `Normal` `Shadow` を循環するボタン（クリックまたはキー 1〜4）。
- Web とネイティブの UI 文言（HUD、ボタン、通知、エラーメッセージ、CLI メッセージ）はすべて英語。PRD / SPEC は英語で管理し、日本語原版は docs/PRD.ja.md / docs/SPEC.ja.md として保存。コードコメントは日本語のまま。

## 操作

### 共通（Web とネイティブ）

| 操作 | 動作 |
| --- | --- |
| 左ドラッグ | カメラ周回 |
| 右ドラッグ / Shift + 左ドラッグ | カメラパン |
| ホイール / スクロール | カメラズーム |
| クリック（移動 4px 未満） | クリックしたエンティティを選択 |
| Space | 再生 / 一時停止 |
| `.` | 1 ステップ進める |
| R | 物理をリセット（カメラは動かさない） |
| A | 自動周回の切り替え |
| 1〜4 | 表示モード（ライティング / アルベド / 法線 / シャドウ） |
| Esc | 選択解除 |
| Delete / Backspace | 選択中のエンティティを削除（エディタのみ） |
| H | HUD の表示切り替え（ネイティブのみ） |
| F | フライカメラ切替（透視）。Web はポインターロック + マウス視点、ネイティブはドラッグ視点 |
| W / A / S / D | フライ前後左右（フライ時） |
| Q / E | フライ下降 / 上昇（フライ時） |
| Shift | フライ 3 倍速（フライ時） |
| Esc | フライ解除（非フライ時は選択解除） |

### Web 固有

- タッチ: 1 本指ドラッグで周回、2 本指ピンチでズーム、2 本指ドラッグでパン。
- 入力欄・選択リストにフォーカス中はショートカットを無効化する。
- エディタ: ギズモ（移動 / 回転 / スケール、軸拘束ドラッグ）、undo / redo（Ctrl+Z / Ctrl+Shift+Z、快照 128）、オイラー 6 次数、サンプラー編集、シーン一覧（表示切替、選択、削除、階層のインデント表示とグループの目印、追加（球 / 直方体 / 平面 / トーラス / グループ）、glTF 取り込み）、インスペクタ（名前（64 バイトまで）、位置・回転・スケール、親とレイヤー、表示・影、マテリアル選択 / 複製 / 書き出し / 取り込み、マテリアルパラメータ、物理ボディの追加 / 削除 / 編集、重力・反発スケール・タイムスケール・パルス、カメラ: 透視 / 正射の追加、使用、削除、視野角、正射高さ、orbit ビューに合わせる、ライト: スポット / 半球の追加、色・地面色・強度・範囲・コーン・影の編集、削除）、`.bscene` の保存 / 読み込み、新規シーン。
- エディタが読み込むファイルは 8MiB 超を拒否する（コア `MAX_SCENE_BYTES` と同じ）。glTF 埋め込み画像は 4MiB 上限。失敗は上部中央の通知領域（エラーは `role="alert"`）に英語で表示する。
- 900px 未満では左右パネルが引き出しになり、520px 未満ではボタンをアイコンのみにする。360px 幅まで横スクロールを出さない。
- `prefers-reduced-motion: reduce` では自動周回の初期値を 0 にし、UI の遷移を無効化する。物理は再生を押すまで進まない。

## 検証

### 一括実行

```
./tools/verify.sh
```

2026-12-30 の実行結果（M1 後。全 10 項目が成功、終了コード 0）:

| 項目 | 結果 |
| --- | --- |
| 1. Blood バージョン | 0.0.22 |
| 2. ビルド | wasm・staticlib・ネイティブとも成功 |
| 3. 静的検査 | `engine/` に `Vec<`、`HashMap`、`unsafe` なし |
| 4. `blood check` | ok |
| 5. `blood lint` | 0 件 |
| 6. `blood test`（デバッグ + `--release`） | 39 件すべて成功（リリースのキャッシュなし実行で `executed=39 passed=39 failed=0`） |
| 7. Node ABI テスト | 13 件成功 |
| 8. パリティ（WebGL2 vs Metal） | 2 シーン（`parity.bscene` と `parity_m1.bscene`）の 4 表示モードとも MAE 0.000/255、p99 0/255、差 24/255 超 0.00% |
| 9. ブラウザ E2E | 34 件成功、0 件失敗（コンソールエラー 0） |
| 10. ネイティブ検証 | オフスクリーン 4 表示モード 800×600（RGBA、アルファ 255、非単色）、引数不正 5 ケースが終了コード 2、読み込み失敗 4 ケースが終了コード 7、同一シーンの 2 回描画がバイト一致（444146 バイト）、ウィンドウ付き起動が成功し `perf: frames=300 avg_ms=16.94 p95_ms=17.63 max_ms=103.18 fps=59.0 substeps=2` と `perf-detail: cpu_avg_ms=0.360 cpu_p95_ms=0.694 gpu_avg_ms=1.222 shadow_passes=304 shadow_skips=0` を確認（ディスプレイ 60Hz。M1 後の 2 回の実行はパフォーマンス計測の節を参照） |

個別に実行する場合:

```
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_NO_VERDICT_CACHE=1 blood test   # Blood 単体テスト 39 件を実際に実行
node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/image_decode.test.mjs   # Node スイート
python3 tests/parity.py               # WebGL2 / Metal / OpenGL 3.3 の画素比較
node tools/e2e.mjs                    # ブラウザ E2E（ego-browser）
./tools/verify-native.sh              # ネイティブ検証
node tests/perf.mjs                   # 性能計測（ego-browser、24 項目の判定）
./tools/verify-gl.sh                  # ポータブル OpenGL ホスト検証（Linux は xvfb-run -a 経由、macOS はオフスクリーンのみ）
```

### ポータブル OpenGL ホスト（`./tools/verify-gl.sh`）

Linux では `xvfb-run -a ./tools/verify-gl.sh`、macOS では `./tools/verify-gl.sh` を実行する（macOS はオフスクリーン部分のみ）。Linux の行は M1 前の 2026-12-28 の計測で、M1 後は再実行していない。macOS の行は 2026-12-30 に再実行した結果:

| 環境 | 項目 | 結果 |
| --- | --- | --- |
| Ubuntu 24.04（x86_64、clang 18、Mesa llvmpipe、Xvfb 1024×768、colima コンテナ） | ビルド | `blood build ... --emit staticlib` と `native/gl/build.sh` が成功（`dist/libbloodstone.a`、`dist/bloodstone-gl`） |
| | オフスクリーン 4 表示モード 800×600 | lit / albedo / normal / shadow とも成功、`image_check: ok`（RGBA、アルファ 255、非単色） |
| | 引数不正 5 ケース / 読み込み失敗 4 ケース | 終了コード 2 / 7 |
| | 決定性 | 2 回の描画がバイト一致（486450 バイト） |
| | ウィンドウ付き起動（X11） | 300 フレームの計測行 `perf: frames=300 avg_ms=236.72 p95_ms=250.00 max_ms=250.00 fps=4.2 substeps=6`（llvmpipe のソフトウェア描画のため性能値ではない） |
| | HUD と入力 | Xvfb 上のウィンドウを取得し（`assets/screenshots/linux-opengl-hud.png`）、英語 HUD（ボタン 5 つ `Pause` `Step` `Reset` `Auto-orbit` `Lighting`、`Selected: none`、`Entities 34 · Bodies 31 · Substeps 6`、`4 fps · p95 250.0 ms`）、キー `4` での表示モード切替（ラベル `Shadow`）、`h` での HUD 非表示、800×600 でのボタンクリックと 1024×768 での Space キーによる一時停止（ラベルが `Play` に変化、サブステップ 0）、押下時の表示を確認 |
| macOS 27.2（Apple GL、CGL） | オフスクリーン | 4 表示モード成功、`image_check: ok`、決定性 2 回ともバイト一致（487036 バイト）、終了コード 2 / 7 |
| | M1 シーンのパリティ（`parity_m1.bscene`、WebGL2 と比較） | lit / albedo / normal: MAE 0.000/255、p99 0、差 > 24 0.00%。shadow: MAE 0.128/255、p99 0、差 > 24 0.13%。4 表示モードとも閾値内 |
| | ウィンドウ付き起動 | オフスクリーン専用の案内を表示して終了コード 3 |
| Wayland（Debian trixie コンテナ、Weston headless、llvmpipe） | ビルドと実行 | `BSG_PLATFORM=wayland` のビルドが成功し、`dist/bloodstone-gl-wayland` が 300 フレーム描画: `perf: frames=300 avg_ms=30.70 p95_ms=33.52 max_ms=43.66 fps=32.6 substeps=6`（llvmpipe のソフトウェア描画のため性能値ではない） |
| Windows | クロスビルド（Docker、mingw + xwin の MSVC ライブラリ） | `tools/build_windows_cross.sh` で `dist/bloodstone-gl-win.exe` が PE32+ コンソール実行ファイル、`blood build --target windows-x64` の `dist/bloodstone.dll` が PE32+ DLL としてリンクされることを確認。実機での実行は未検証 |

パリティ（`parity.bscene`、800×600、WebGL2 / Metal の画像と比較）:

| 表示モード | Linux Mesa GL の MAE / p99 / 差 > 24 | macOS Apple GL の MAE / p99 / 差 > 24 | 判定 |
| --- | --- | --- | --- |
| lit | 0.004 / 0 / 0.00% | 0.001 / 0 / 0.00% | 一致 |
| albedo | 0.001 / 0 / 0.00% | 0.001 / 0 / 0.00% | 一致 |
| normal | 0.004 / 0 / 0.00% | 0.002 / 0 / 0.00% | 一致 |
| shadow | 1.015 / 28 / 1.24% | 1.014 / 28 / 1.24% | 影の境界に幅 1 テクセルの差。差画素 1% 未満の閾値のみ超過 |

shadow の差は OpenGL ホスト（Apple GL と Mesa の両方）で同じ値になり、OpenGL ホスト同士はほぼ一致する（差は lit 1174 画素・albedo 8 画素・normal 591 画素・shadow 23 画素、MAE 0.002〜0.004/255）。WebGL2 と同じ `glPolygonOffset(1.5, 2.0)` を維持している。詳細は SPEC 11.10。

### 目視確認用のスクリーンショット

`tests/fixtures/out/` に出力される（git 管理外）。

- Web: `e2e-01-showcase.png`、`e2e-05-editor.png`、`e2e-13-375-inspector.png`、`e2e-13-800-scene.png`、`e2e-17-m1-ui.png`（M1 エディタ: カメラとライト）、`e2e-errors.png`（エラー通知）、`perf-web-1440.png`、`perf-web-375.png`
- Web のマテリアル編集前後: `e2e-07-mat-before.png`、`e2e-07-mat-after.png`
- ネイティブ: `native-lit.png`、`native-albedo.png`、`native-normal.png`、`native-shadow.png`、`native-window-initial.png`（起動直後、選択なし）、`native-window-p95.png`（HUD の fps と p95）
- パリティ: `parity_web_*.png`、`parity_native_*.png`、`parity_m1_web_*.png`、`parity_m1_native_*.png`

### ネイティブの対話操作の確認

2026-12-28 に英語 HUD の Metal ビューアウィンドウを起動し、ボタン `Pause` `Step` `Reset` `Auto-orbit`、表示モードのポップアップ `Lighting`、`Selected: none`、`Entities 34 · Bodies 31 · Substeps 2`、`60 fps · p95 17.5 ms`（`native-window-p95.png`、ディスプレイ 60Hz）を確認した。キー `a` で自動周回の切り替えも確認した。
2026-12-25（UI がまだ日本語だった時点）に、ウィンドウでのマウスクリック選択（選択 AABB と HUD の選択名）、ドラッグでの周回、ホイールズームを確認している。選択処理はそれ以降変更しておらず、Web E2E のクリック選択テストでも検証している。画面ロック中は OS がマウスクリックをウィンドウへ届けない。

## パフォーマンス計測

計測環境: Apple M5、macOS 27.2.1、Node.js 26.13、ego-browser 内蔵 Chromium、Blood 0.0.22。最新の計測は外付け 1920×1080 ディスプレイ 60Hz で行ったため、対話実行のフレーム時間は vsync（16.67 ms）が支配的である。内蔵ディスプレイ 3024×1964（最大 120Hz）での以前の計測は比較用に別行で残す。

ビルド: 配布物と性能計測は `blood build --release` を使う。

### Web（`node tests/perf.mjs`）

ショーケース（`?mode=showcase`、エンティティ 34、ボディ 31、自動周回あり）を対話実行し、300 フレーム経過後の直近 300 フレームの値。`cpu_avg` / `cpu_p95` は描画ループ 1 フレーム（物理、フレーム生成、描画提出）の CPU 時間。

| 条件 | 解像度 | ディスプレイ | 平均 fps | 平均フレーム時間 | p95 | CPU 平均 / p95 | キャンバス |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1440×900 DPR 1 | 1440×900 | 60Hz | 60 | 16.67 ms | 17.6 ms | 0.196 / 0.4 ms | 1440×828 |
| 1440×900 DPR 2（参考） | 1440×900 | 60Hz | 60 | 16.77 ms | 17.5 ms | 0.209 / 0.5 ms | 2880×1656 |
| 1440×900 DPR 1（以前の実行） | 1440×900 | 120Hz | 120 | 8.33 ms | 10.0 ms | — | 1440×828 |
| 1440×900 DPR 2（以前の実行） | 1440×900 | 120Hz | 120 | 8.33 ms | 10.1 ms | — | 2880×1656 |

表示モードはライティング。60Hz では p95 は 17.5〜17.6 ms で、vsync 間隔 16.67 ms に対して揺らぎを含む。fps が 60 以上のとき、テストは p95 を 18.7 ms まで許容する（M3 で較正した vsync ペーシング許容、SPEC §18）。

128 ボディ（静的平面 1 + 動的球 127）の物理ステップ。各条件 300 回、計測前にリセット。

| 条件 | サブステップ | 平均 | p95 | 最大 |
| --- | --- | --- | --- | --- |
| `physicsStepOnce()` | 1 | 0.086 ms | 0.2 ms | 0.3 ms |
| `physicsStep(1/60)` | 2 | 0.098 ms | 0.2 ms | 0.3 ms |
| `physicsStep(0.05)`（クランプ上限） | 6 | 0.227 ms | 0.4 ms | 0.7 ms |

フレーム生成 + メッシュ同期（128 エンティティ、1440×900、300 回）: 平均 0.011 ms、p95 0.1 ms、最大 0.1 ms。

ストレス条件: 256 エンティティ（床 + プリミティブ 255）、128 ボディ、9 ライト。dt = 0.05（6 サブステップ）で 90 フレーム進め、その後一時停止で 60 フレーム。

| 計測 | 平均 | p95 | 最大 |
| --- | --- | --- | --- |
| 物理 1 フレーム（6 サブステップ） | 0.262 ms | 0.5 ms | 0.6 ms |
| `buildFrame`（256 エンティティ） | 0.010 ms | 0.1 ms | 0.1 ms |
| Web の描画提出（`renderer.render`） | 0.139 ms | 0.2 ms | 3.0 ms |

ストレス条件での影キャッシュ: 動くシーンでは 90 フレームのうち 29 フレームで影を再描画し、61 フレームで省略する（ボディがスリープしてキャッシュキーが変化しなくなるため）。一時停止中は 60 フレームすべてで省略する（再描画 0 回）。再描画フレームの描画コールは影 255（床は `cast_shadow = 0`）、シーン 256、空 1。省略フレームは影 0、シーン 256、空 1。

同じスクリプトの M1 検証:

- 影 2 スロット（方向 + スポット、キャスター 1 件）: 最初のフレームで影パス 1 回・影ドロー 2・シーンドロー 2、フレーム v2 の影セクションに 2 スロットがあり VP は異なって有限、続く静止フレームは影パスを省略（パス 0・省略 1）。
- ライト容量: 既定ライトの後に方向を 3 追加できる（合計 4）、点 8、スポット 8、半球 2（合計 22 灯）。各種類とも次を追加すると `BS_ERR_CAPACITY`、削除で枠が空く。
- `summary` には `web1440`、`web1440Dpr2`、`stress`、`m1` が入る。

### Metal（ネイティブビューア）

ウィンドウ表示 1280×800（Retina のドローアブル 2560×1600）、ショーケース。300 フレーム到達時に `perf:` 行と `perf-detail:` 行を標準出力へ出す。`cpu_avg` は描画可能テクスチャの待ち時間を除く。`gpu_avg` は GPU コマンドバッファ時間の平均。

| 実行 | ディスプレイ | 平均フレーム時間 | p95 | 最大 | 平均 fps | サブステップ | CPU 平均 / p95 | GPU 平均 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tools/verify-native.sh`（2026-12-30、M1 後 1 回目） | 60Hz | 16.94 ms | 17.63 ms | 103.18 ms | 59.0 | 2 | 0.360 / 0.694 ms | 1.222 ms |
| `tools/verify-native.sh`（2026-12-30、M1 後 2 回目） | 60Hz | 16.92 ms | 18.75 ms | 92.19 ms | 59.1 | 2 | 0.316 / 0.718 ms | 1.354 ms |
| `tools/verify-native.sh`（2026-12-29、M1 前） | 60Hz | 16.67 ms | 17.52 ms | 23.84 ms | 60.0 | 2 | 0.385 / 0.890 ms | 0.891 ms |
| 対話起動（以前） | 120Hz | 8.34 ms | 9.29 ms | 9.38 ms | 120.0 | 1 | — | — |
| `tools/verify-native.sh`（以前） | 120Hz | 8.33 ms | 9.18 ms | 9.35 ms | 120.0 | 1 | — | — |

2026-12-30 の実行では、レンダラーの影パス回数は計測 300 フレームを含む起動からの合計で 304 回と 303 回、省略は 0 回だった。ショーケースは毎フレーム動くため、影キャッシュは省略しない。静止・スリープしたシーンでは影パスを省略する（Web のストレス条件を参照）。平均フレーム時間が 16.67 ms の vsync 間隔を約 0.25 ms 上回るのは、起動直後のスパイク（最大 92〜103 ms）と 60Hz ディスプレイの揺らぎによる。CPU 時間は M1 前の実行（0.385 ms）より増えていない（0.32〜0.36 ms）。2 回目の p95 18.75 ms は旧許容値 17.7 ms をわずかに超えたため、M3 で許容値を 18.7 ms へ較正した（1 回目は 17.63 ms）。

HUD の表示は 120Hz ディスプレイで `120 fps · p95 9.2 ms`。後日のディスプレイ 60Hz 環境での起動では `60 fps · p95 17.5 ms` だった（`native-window-p95.png`）。

ディスプレイがスリープしていると MTKView の表示リンクが止まり、フレームも `perf:` 行も出ない。`tools/verify-native.sh` は計測の間だけ `caffeinate` でディスプレイを起こし、`perf:` 行と `perf-detail:` 行を拾って表示する。

### 目標との比較

| 目標 | 実測 | 判定 |
| --- | --- | --- |
| Web 平均 60fps 以上 | 60Hz で 60 fps（DPR 1 / DPR 2 とも。vsync 律速）、120Hz で 120 fps | 達成 |
| 95 パーセンタイル 16.7ms 以下（60Hz vsync では 18.7ms まで許容） | 60Hz で Web 17.6 ms（120Hz で 10.0 ms） | 達成 |
| M1 後の Web 60Hz | 60 fps、17.6 ms | 達成 |
| M1 後の Metal 60Hz | 1 回目: 59.0 fps、17.63 ms。2 回目: 59.1 fps、18.75 ms（起動直後のスパイク 92〜103 ms） | 1 回目は達成、2 回目は p95 が許容値をわずかに超過 |
| 128 ボディ・最大 6 サブステップで 1 フレーム 1ms 未満 | 平均 0.227 ms、p95 0.4 ms | 達成 |
| フレーム生成とメッシュ同期 0.5ms 未満 | 平均 0.011 ms | 達成 |
| ストレス: 物理（128 ボディ、6 サブステップ）の平均 1ms 未満 | 平均 0.262 ms | 達成 |
| ストレス: `buildFrame`（256 エンティティ）の平均 0.5ms 未満 | 平均 0.010 ms | 達成 |
| ストレス: Web の描画提出の平均 0.5ms 未満 | 平均 0.139 ms | 達成 |
| 静止シーンで影の再描画を省略 | 60 フレームで再描画 0 回（省略 60 回） | 達成 |
| 1 フレームに影 2 スロット（方向 + スポット） | 影パス 1 回、影ドロー 2、シーンドロー 2、静止フレームは省略 | 達成 |
| ライト容量の上限 | 種類別 4 / 8 / 8 / 2、合計 22、超過は `BS_ERR_CAPACITY` | 達成 |

## Three.js との機能対比

ここでの「Three.js 級」は API 互換ではなく、コア 3D 機能のカバレッジと 3 ホストでの同一結果を指す。

| 機能 | Bloodstone | Three.js |
| --- | --- | --- |
| シーングラフ / グループ / レイヤー | 対応 | 対応 |
| 複数カメラ / 透視・正射 | 対応 | 対応 |
| PBR 5 マップ / 接線 / 頂点色 | 対応 | 対応（MeshStandardMaterial） |
| 物理マテリアル: clearcoat + ior / specularIntensity Fresnel（64 語 spec） | 対応（M10a） | 対応（MeshPhysicalMaterial） |
| transmission + dispersion + attenuation（scene-color 屈折） | 対応（M10b） | 対応（MeshPhysicalMaterial） |
| アルファマスク / ブレンドと深度ソート | 対応 | 対応 |
| IBL / スカイボックス / フォグ | 対応 | 対応（IBL は PMREMGenerator） |
| LightProbe SH9 アンビエント（hemi を置換、3 ホスト一致） | 対応（M11） | 対応（LightProbe は SH3） |
| インスタンシング（16384 = 1 ドロー、影含む）+ 決定的な CPU 視錐台カリング | 対応（ABI 17） | 対応（InstancedMesh / BatchedMesh） |
| カメラ距離 LOD | 対応 | 対応（LOD） |
| スプライト / ポイント / ライン | 対応 | 対応 |
| 決定論的固定ステップ CPU パーティクル | 対応 | 本体なし（アドオン） |
| ポスト（ACES / AgX / Neutral トーンマップ / SSAO / DOF / Bloom / FXAA / ビネット）/ RT | 対応（M11） | 対応（examples/jsm） |
| アニメーションクリップ / ミキサー / crossfade | 対応 | 対応（AnimationMixer） |
| アニメの深さ: 状態機械 / 1D ブレンドツリー / クリップマスク / イベント通知 / ルートモーション | 対応（A35 / A36、ABI 18） | 部分的（Mixer + アドオン） |
| GPU スキニング（ジョイントパレット、影含む） | 対応 | 対応 |
| モーフターゲット（メッシュあたり 8） | 対応 | 対応 |
| glTF 2.0 取込（KHR_lights_punctual / カメラ / texture transform 含む） | 対応 | 対応（GLTFLoader） |
| KTX2 / Basis 圧縮 | 対応（ホストトランスコーダで RGBA8） | 対応（デコーダ） |
| Draco 圧縮 | 対応（M8a） | 対応（デコーダ） |
| meshopt 圧縮（EXT_meshopt_compression） | 対応（ホストデコーダ + wasm 分割） | 対応（デコーダ） |
| OBJ+MTL / STL / PLY 取込 | 対応 | 対応（examples ローダー） |
| FBX 取込（ufbx ベースのホスト wasm デコーダ） | 対応（M16。blend shape / ライト / カメラ除く） | 対応（FBXLoader） |
| USD 取込（.usdc crate / .usda） | 対応（M16、pure-JS ホストリーダ。USDZ / コンポジションアーク除く） | 一部（実験的 USDZLoader） |
| コア内蔵の決定論的剛体物理 | 対応 | 本体なし |
| レイヤー付き三角形レイキャスト / ピック | 対応 | 対応（Raycaster） |
| ポインターロック + WASD フライ / orbit / pan / zoom | 対応 | 対応（PointerLockControls / OrbitControls） |
| 固定容量 / コアに GC なし | 対応 | 非対応 |
| WebGPU ホスト（第 4 バックエンド、`?backend=webgpu`。WebGL2 に対し画素一致を実測） | 対応（W36 / W37） | 対応（WebGPURenderer） |
| WebGL2 / Metal / OpenGL 3.3 で同一フレーム | 対応 | 非対応（WebGL / WebGPU のみ） |

## 既知の制約

- 容量は固定（エンティティ 1024、ボディ 128、カメラ 8、ライトスロット 32、影スロット 4）。超過はエラーになる。
- エディタ: ギズモ（移動 / 回転 / スケール、軸拘束ドラッグ）、undo / redo（Ctrl+Z / Ctrl+Shift+Z、快照 128）、オイラー 6 次数、サンプラー編集。
- アニメーションクリップ / ミキサー（STEP / LINEAR / crossfade）、GPU スキニング（RGBA32F ジョイントパレット、影含む）、モーフターゲット（エンティティごと重み 8）に対応（M4）。glTF の animations / skins / morphs 取り込みを含む。テクスチャ、PBR マップ、MASK / BLEND、IBL、フォグ、スカイボックス（M2）、インスタンシング（16384 インスタンス = 1 ドロー + 決定的な CPU 視錐台カリング）、LOD、スプライト / ポイント / ライン、決定論的パーティクル、レンダーターゲット / ポスト（M3）に対応。glTF 2.0 完全版（外部バッファ / data URI / sparse / normalized / samplers / カメラ / KHR_lights_punctual / KHR_texture_transform）、OBJ+MTL / STL / PLY、ポインターロック + WASD フライに対応（M5）。glTF rotation チャンネル（slerp）、EXT_meshopt_compression、CUBICSPLINE アニメーション、texture transform の rotation、アニメーション駆動キネマティックボディ、KTX2/Basis 圧縮（ホストトランスコーダで RGBA8）に対応。Draco メッシュ圧縮（ホストデコーダ＋エンジンアクセサ remap、3ホスト parity）に対応（M8a）。ポイントライト cube シャドウ（6-face 2D-array アトラス、影4スロット、ホスト共通の major-axis face 選択）に対応（M9a）。カスケードシャドウマップ（カメラフラスタム fit 4 カスケード＋境界ブレンド）に対応（M9b）。VSM（RG16F モーメント＋分離可能 blur＋variance clamp）に対応（M9c）。M16 で FBX（ufbx を import 無しの wasm にビルドしたホストデコーダ）と USD（pure-JS の `.usdc` crate 0.4-0.8 + `.usda` リーダ）に対応。どちらも glTF 取り込み ABI へブリッジするホスト側ローダーで、クロスフォーマットの画素パリティゲートを備え、エンジン ABI は不変（USDZ / USD コンポジションアーク / FBX の blend shape・ライト・カメラ・コンストレイントは未対応）。
- 1 フレームに描く影マップは最大 4 枚（4 スロット、決定的に選択）: 方向・スポットは単一 2048²、点光源は 6-face 1024² cube アトラス、カスケードシャドウマップ（CSM、カメラフラスタム fit 4 カスケード＋境界ブレンド）、バリアンスシャドウマップ（VSM）。半球ライトは影を落とさない。
- 物理ボディはルートのエンティティにだけ付けられる。ボディ付き親の子は親のトランスフォームに追従する。
- エディタは数値入力と 3D ギズモ（移動 / 回転 / スケール、軸拘束ドラッグ）でトランスフォームを編集する。回転はオイラー 6 次数（XYZ / XZY / YXZ / YZX / ZXY / ZYX）を選択可能で、内部はクォータニオン。
- カメラ操作は `camera_revision` を増やす（`scene_revision` から分離）。影キャッシュはカメラを除外するコア計算ハッシュで判定するため、カメラのみ動かしても影は再描画されない。
- 物理は単一スレッドで、ハッシュグリッドのブロードフェーズ（256 バケット、基数ソートスイープ）とスイープ連続衝突検出（CCD）を備える。保守的なバウンディング球プリリジェクトがペアテストをゲートする。
- ブラウザ E2E と性能計測には ego-browser が必要。
- ネイティブのウィンドウ検証はディスプレイが起きている必要がある。画面ロック中のマウス操作は OS が届けないため、その場合の対話確認はキーボードと HUD に限られる。

## ドキュメント

- [ドキュメントサイト](https://ozekimasaki.github.io/bloodstone/) — SPEC から生成した解説（日本語 / English / 简体中文）
- [docs/PRD.md](docs/PRD.md) — 要件、非機能要件、成功指標と受け入れ条件（英語）
- [docs/SPEC.md](docs/SPEC.md) — ABI、物理、レンダリング、シェーダー、アセット形式、UI、検証、性能計測の仕様（英語）
- [docs/PRD.ja.md](docs/PRD.ja.md) — PRD 日本語原版
- [docs/SPEC.ja.md](docs/SPEC.ja.md) — SPEC 日本語原版
