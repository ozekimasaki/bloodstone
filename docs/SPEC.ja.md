# Bloodstone 技術仕様書

> 正典となるドキュメントは https://ozekimasaki.github.io/bloodstone/ja/（このファイルは移行元兼アーカイブです）。

対応する製品要件: `docs/PRD.md`
対象バージョン: Bloodstone 0.1.0、ABI バージョン 18、フレームパケットバージョン 6、シーン形式バージョン 13、マテリアル形式バージョン 4
基準ツールチェーン: Blood 0.0.22（`math` v0.0.22）、Node.js 26.13、Apple clang 21、macOS 27.2（Apple Silicon）
ポータブル OpenGL 3.3 ホストの検証環境: Ubuntu 24.04（clang 18、Mesa llvmpipe の Xvfb 上）。Windows（Win32/WGL）はソースとビルドスクリプトのみで、実行検証は未実施。

## 1. 全体構成

```
                   ┌──────────────────────────────┐
                   │  engine/ (Blood パッケージ)   │
                   │  bloodstone                   │
                   │  ECS / 物理 / カメラ / メッシュ  │
                   │  マテリアル / JSON / glTF       │
                   │  シーン / フレーム生成 / デモ    │
                   └──────────────┬───────────────┘
                                  │ 固定容量 World を共有
              ┌───────────────────┴───────────────────┐
              │                                       │
      wasm32 cdylib (C ABI)              native staticlib / cdylib (C ABI)
              │                                       │
      ┌───────┴────────┐            ┌─────────────────┴───────────────┐
      │ web/           │            │ native/ (macOS) │ native/gl/      │
      │ ES Modules     │            │ Objective-C     │ ポータブル C     │
      │ WebGL2 ホスト   │            │ AppKit + Metal  │ OpenGL 3.3 ホスト │
      │ ショーケース＋  │            │ ビューア＋HUD    │ X11/GLX, Win32/WGL│
      │ エディタ        │            │ オフスクリーン    │ CGL, HUD, CLI    │
      └────────────────┘            └─────────────────┴─────────────────┘
```

- Blood コアは GPU API を呼ばない。物理状態、シーン状態、描画用のフレームパケットを生成する。
- ホストは `World` 用メモリと入出力バッファを確保し、ABI 関数を呼び、フレームパケットを解釈して GPU に描画する。
- Web とネイティブは同じフレームパケット、同じシーン形式、同じライティング式を使う。
- `web/wgpu.js` はブラウザの WebGPU ホストで、`?backend=webgpu` で選ぶ（既定は WebGL2 のまま）。同じフレームパケット v6 を消費し、GLSL パイプラインを WGSL（`shaders/wgsl/`）に写す: 影スロット（単面 / ポイントキューブ / CSM / VSM）、ポスト連鎖（AgX / Neutral トーンマップ、ブロム、FXAA、ビネット、SSAO、DOF）、スキニング / モーフ、バッチ、スプライト / ポイント / ライン、transmission。パリティシーンでは WebGL2 に対して MAE ≤ 2.64/255・コンソールエラー 0 を実測。バイト単位のオフスクリーンゲートは引き続き WebGL2 / Metal / OpenGL 3.3 の 3 ホスト。
- `native/gl/` は同じフレームパケットを OpenGL 3.3 core で描画するポータブルホスト。Linux は X11/GLX（ウィンドウとオフスクリーン）、Windows は Win32/WGL（`bloodstone.dll` を実行時ロード）、macOS は CGL（オフスクリーンのみ、Metal 版との比較用）。

## 2. リポジトリ構成

```
.
├── workspace.blood          ワークスペース定義（members: ["engine"]）
├── package.lock             依存ロック（math v0.0.22）
├── README.md               英語（メイン）
├── README.ja.md            日本語
├── README.zh.md            中国語（簡体字）
├── docs/
│   ├── PRD.md
│   └── SPEC.md
├── engine/
│   ├── package.blood        パッケージ bloodstone
│   ├── world.blood          World 定義、容量、定数、初期化
│   ├── ecs.blood            エンティティとコンポーネント列
│   ├── physics.blood        形状、衝突検出、接触マニフォールド、ソルバ
│   ├── camera.blood         カメラプール（周回/透視/正射）、行列生成、レイキャスト、ピッキング
│   ├── light.blood          ライト表（指向性、点、スポット、半球）
│   ├── mesh.blood           プリミティブ生成、メッシュ情報、頂点読み出し
│   ├── material.blood       マテリアル表、.bmat 入出力
│   ├── json.blood           動的確保なしの JSON カーソルとライタ
│   ├── gltf.blood           GLB 取り込み
│   ├── scene.blood          .bscene 保存・読み込み
│   ├── frame.blood          フレームパケット生成
│   ├── showcase.blood       ショーケース構築と既定シーン
│   ├── strings.blood        固定長 UTF-8 文字列、base64、数値書式
│   ├── api.blood            @export 関数（bs_*）
│   └── bloodstone_tests.blood  Blood 単体テスト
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
│       └── shaders.metal    全パイプラインのシェーダー関数
├── web/
│   ├── index.html
│   ├── style.css
│   ├── main.js              起動、モード切替、フレームループ
│   ├── wasm.js              wasm 読み込み、World とバッファ確保、ABI ラッパ
│   ├── gl.js                WebGL2 レンダラ
│   ├── editor.js            シーン一覧、インスペクタ、操作
│   ├── materials.js         .bmat ユーティリティと sRGB 変換
│   └── icons.js             Lucide インライン SVG
├── native/
│   ├── main.m               引数解析、アプリ起動、オフスクリーン
│   ├── app.m / app.h        AppKit ウィンドウ、HUD、入力
│   ├── renderer.m / renderer.h  Metal レンダラ
│   ├── frame.h              フレームパケットのオフセット定数
│   ├── Info.plist
│   ├── build.sh
│   └── gl/                  ポータブル OpenGL 3.3 ホスト（C）
│       ├── glmain.c         CLI、ウィンドウループ、HUD 状態、オフスクリーン
│       ├── glrenderer.c / glrenderer.h  OpenGL 3.3 レンダラ
│       ├── glhud.c / glhud.h  フォントアトラスと HUD 描画（stb_truetype）
│       ├── glfuncs.c / glfuncs.h  GL 定数と関数ポインタの読み込み
│       ├── bsapi.h、bsapi_static.c（staticlib リンク）、bsapi_dll.c（DLL ロード）
│       ├── glio.c / glio.h  ファイル入出力と PNG 書き出し（stb_image_write）
│       ├── glplatform.h、bsg_frame.h  プラットフォーム境界とパケット定数
│       ├── platform_x11.c   Linux: X11/GLX
│       ├── platform_win32.c Windows: Win32/WGL
│       ├── platform_cgl.c   macOS: CGL（オフスクリーンのみ）
│       ├── vendor/          stb_truetype.h、stb_image_write.h
│       ├── build.sh         Linux / macOS ビルド
│       └── build_windows.ps1 Windows ビルド（DLL + EXE）
├── materials/
│   ├── index.json
│   └── *.bmat               ショーケース用マテリアル
├── assets/
│   ├── sample.glb           検証用 GLB（生成スクリプトで再生成可能）
│   ├── brand/               ロゴ（bloodstone-banner.svg / .png、bloodstone-mark.svg / .png）
│   └── screenshots/         README 掲載用の実描画画像（テスト出力からの抜粋）
├── tools/
│   ├── build.sh             wasm と staticlib のビルド
│   ├── serve.mjs            静的 HTTP サーバー
│   ├── e2e.mjs              ブラウザ自動検証（ego-browser）
│   ├── make_sample_glb.mjs  検証用 GLB 生成
│   ├── verify.sh            全検証の一括実行
│   └── verify-gl.sh         ポータブル OpenGL ホストの検証
├── tests/
│   ├── abi.test.mjs         Node による ABI 検証
│   ├── parity.py            WebGL2 と Metal の画像比較
│   ├── image_check.py       スクリーンショットの基本検査
│   └── fixtures/            検証用の小さな JSON と画像出力先
└── dist/                    ビルド成果物（.gitignore 対象）
```

## 3. ビルドと実行

### 3.1 Blood マニフェスト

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

`blood pkg lock` で `math` v0.0.22 を `package.lock` に固定する。依存を変えた場合は必ずロックを更新する。

### 3.2 ビルドコマンド

リポジトリ直下で実行する。

```
blood pkg lock
blood check
blood lint
blood test
blood test --release
blood build bloodstone --release --target wasm32-unknown-unknown --emit cdylib -o dist/bloodstone.wasm
blood build bloodstone --release --emit staticlib -o dist/libbloodstone.a --emit-header dist/bloodstone.h
```

- wasm 出力は `dist/bloodstone.wasm`（インポート不要）。
- ネイティブ出力は `dist/libbloodstone.a` と `dist/bloodstone.h`。
- `tools/build.sh` は上記 2 つのビルドを `--release` 付きで順に行い、生成物の存在を確認する。配布物と性能計測は `--release` ビルドを使う。`blood test` はデバッグと `--release` の両方を実行する。
- `native/gl/build.sh` は `dist/libbloodstone.a` が無いか、`engine/` の `.blood` が staticlib より新しい場合に `--release` で staticlib を作り直してから OpenGL ホストをリンクする。

### 3.3 Web の実行

```
node tools/serve.mjs --port 4173
```

`http://localhost:4173/` を開く。URL クエリで表示モードを切り替える。

| クエリ | 内容 |
| --- | --- |
| なし、または `?mode=showcase` | ショーケース表示。コンパクトな上部バーと操作ヒント、エディタへの切替ボタン。 |
| `?mode=editor` | エディタ表示。シーン一覧、インスペクタ、各種編集操作。 |
| `?mode=plain&w=800&h=600&steps=180&view=lit` | 検証用の描画専用モード。UI なし、キャンバスは CSS ピクセルで `w`×`h`、devicePixelRatio は 1 固定。`steps` 回の固定ステップ実行後に 1 フレーム描画し、`window.__bloodstoneReady` を `"1"` にする。失敗時は `window.__bloodstoneError` にメッセージを入れる。`scene=<URL>` を付けると、デモの代わりにその `.bscene` を読み込んでから `steps` を実行する（`steps=0` なら読み込んだ状態をそのまま描画）。`gltf=<URL>` を付けると、その `.glb` を `bs_gltf_import` で追加する。`scene` も `gltf` もない場合はデモを構築し、`gltf` だけの場合は空のシーンへ追加する。`scene` または `gltf` の取得・解釈に失敗した場合は `window.__bloodstoneError` にメッセージを入れ、`__bloodstoneReady` は立てない。`view` は `lit`、`albedo`、`normal`、`shadow`。 |

通常モードでは `window.__bloodstone` に `{ ready, error, stats: { fps, frameMsP95, entities, bodies, substeps, backend }, state: { paused, viewMode, cameraAuto, selected } }` を公開し、E2E 検証から読み取れるようにする。

`tools/serve.mjs` はリポジトリ直下を配信し、`.wasm` に `application/wasm`、`.js` と `.mjs` に `text/javascript`、`.glb` に `model/gltf-binary`、`.bmat` と `.bscene` に `application/json`、`.glsl` に `text/plain` を返す。キャッシュを許可しない。`/`（および `/index.html`・`/web`）へのリクエストはクエリを保ったまま `/web/` へ 302 で転送する。

### 3.4 ネイティブのビルドと実行

```
native/build.sh
./dist/bloodstone-view
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --steps 180 --view lit
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --scene scene.bscene
./dist/bloodstone-view --offscreen out.png --width 800 --height 600 --gltf assets/sample.glb
```

`native/build.sh` は `tools/build.sh` を呼んで `dist/libbloodstone.a` と `dist/bloodstone.h` を生成した後、`clang -fobjc-arc` で `native/*.m` をコンパイルし、`dist/bloodstone-view` をリンクする。フレームワークは Foundation、AppKit、Metal、MetalKit、QuartzCore、ImageIO、CoreGraphics を使う。リンクする追加ライブラリは不要。

実行時のシェーダー探索順は次のとおり。

1. 環境変数 `BLOODSTONE_SHADERS`
2. 実行ファイルの `../shaders/msl/shaders.metal`
3. カレントディレクトリの `shaders/msl/shaders.metal`

### 3.5 ポータブル OpenGL 3.3 ホスト

Linux と Windows でネイティブに動く OpenGL 3.3 core のホストを `native/gl/` に置く。OS 標準のウィンドウ機能（Linux は X11/GLX、Windows は Win32/WGL）だけで動き、追加のランタイムや外部ライブラリを必要としない。描画は `shaders/glsl/` を実行時に GLSL 330 core へ変換して使う。Metal 版と同じフレームパケット、同じ HUD、同じ入力、同じ CLI を使う。

Linux でのビルド:

```
sudo apt install clang libx11-dev libgl-dev     # Ubuntu 24.04 の例
./native/gl/build.sh
```

- `dist/libbloodstone.a` と `dist/bloodstone.h` が無い場合は先に `blood build bloodstone --emit staticlib` を実行してから、`native/gl/*.c` を `clang -O2` でコンパイルし、`-lGL -lX11 -lm -ldl` でリンクして `dist/bloodstone-gl` を作る。
- Blood は Clang 16 以上が必要（Ubuntu 22.04 の clang 14 では失敗する。Ubuntu 24.04 の clang 18 で検証）。
- 別の場所の Blood は `BLOOD=/path/to/blood`、C コンパイラは `CC` で指定する。
- オフスクリーンも含めて X11 ディスプレイが必要。ヘッドレス環境では `xvfb-run -a ./tools/verify-gl.sh` のように Xvfb を使う。

macOS でのビルド:

- `./native/gl/build.sh` で `dist/bloodstone-gl` をビルドする。CGL のオフスクリーン専用で、Metal 版との比較に使う。ウィンドウ表示には Metal 版 `dist/bloodstone-view` を使う。

Windows でのビルド:

```
powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
```

- Visual Studio Build Tools（`cl` または `clang-cl`）の開発者コマンドプロンプトから実行する。
- `blood build bloodstone --target windows-x64 --emit cdylib -o dist\bloodstone.dll` で DLL を作り、`native\gl\*.c` を `opengl32.lib user32.lib gdi32.lib` でリンクして `dist\bloodstone-gl.exe` を作る（`bsapi_dll.c` を使い、`bsapi_static.c` と `platform_x11.c` / `platform_cgl.c` は含めない）。
- EXE は実行時に `LoadLibraryA` と `GetProcAddress` で `bloodstone.dll` を読み込む（インポートライブラリ不要）。探索順は環境変数 `BLOODSTONE_DLL`、EXE と同じフォルダー、PATH。
- Windows は実機でのビルド・実行検証を行っていない。ソースとビルドスクリプトの提供までとし、動作は未確認として扱う。

実行:

```
./dist/bloodstone-gl
./dist/bloodstone-gl --offscreen out.png --width 800 --height 600 --steps 180 --view lit
```

- コマンドライン引数、終了コード、オフスクリーン PNG の仕様は §15.4 と同じ。3 は OpenGL コンテキストまたはレンダラ初期化の失敗、4 はシェーダーの変換・コンパイル失敗。
- シェーダーディレクトリの探索順: 環境変数 `BLOODSTONE_SHADERS` → 実行ファイルの `../shaders/glsl` → カレントディレクトリの `shaders/glsl`。
- フォントの探索順: 環境変数 `BLOODSTONE_FONT` → OS ごとの候補（Linux: Noto Sans CJK、DejaVu Sans。Windows: Yu Gothic、Meiryo、MS Gothic、Arial。macOS: Hiragino Sans、Arial Unicode）。HUD の文言はすべて英語なので、ラテン文字の字形を持つ TTF / OTF であればよく、日本語フォントは必須ではない。見つからない場合、HUD は無効になりウィンドウ付き起動は継続する（オフスクリーンは影響を受けない）。
- macOS でのウィンドウ付き起動は `The OpenGL host on macOS is offscreen-only. Use the Metal viewer (bloodstone-view) for a window.` と表示して終了コード 3 で終わる。

## 4. 共通コアの原則

### 4.1 動的確保を行わない

- エンジンの関数は `Vec<T>` や `Vec<u8>` によるヒープ確保を行わない。
- 状態はホストが確保した `World` に、固定長配列とスカラーカウンタだけで格納する。
- 入力はホスト提供のスライス、出力はホスト提供のバッファへ書く。
- 一時領域は固定長のローカル配列と `World` 内の配列で足りる範囲に収める。
- `tests/` の静的検査で、`engine/` に `Vec<` による割り当てが存在しないことを確認する。

この方針により、wasm と staticlib で同じ状態表現を使え、破棄処理、GC、メモリリークの管理が不要になる。

### 4.2 座標系と単位

- 右手系、+Y 上、-Z 前方向。長さはメートル、質量はキログラム、時間は秒、角度はラジアン。
- 行列は列優先で、メモリ上に `m[col * 4 + row]` の順で並ぶ。
- クォータニオンは `(x, y, z, w)` の順。回転は右手系の軸角度に従う。
- オイラー角はエディタ UI だけの表現で、XYZ 順（X 回転、Y 回転、Z 回転の順に適用）とする。エンジンはクォータニオンのみを保持する。
- 色はすべてリニア RGB。sRGB への変換は表示の最終段とエディタ UI だけで行う。
- カメラの垂直視野角はラジアン。NDC の Y は上向き。

### 4.3 バージョン番号

| 対象 | 値 | 取得方法 |
| --- | --- | --- |
| ABI | 18 | `bs_abi_version()`。容量・ストライドは `bs_abi_info` で取得する（32 語。64 語拡張ブロックは batch/instancer/sprite/point/line/RT/post/anim の容量とオフセットを追加）。 |
| フレームパケット | 6 | ヘッダ語 0 |
| シーン形式 | 13 | JSON の `version`。読み込みは 1〜13 を受け付ける。 |
| マテリアル形式 | 4 | JSON の `version`。読み込みは 1・2・3・4 を受け付ける。 |

## 5. 固定容量と World

### 5.1 容量

| 定数 | 値 | 内容 |
| --- | --- | --- |
| `MAX_VERTICES` | 65536 | 頂点ストアの総数。1 頂点 64 バイト。 |
| `MAX_INDICES` | 262144 | インデックスストアの総数。1 要素 32 ビット。 |
| `MAX_MESHES` | 128 | メッシュ数。 |
| `MAX_MATERIALS` | 256 | マテリアル数。 |
| `MAX_ENTITIES` | 1024 | エンティティスロット数。 |
| `MAX_BODIES` | 128 | 剛体ボディ数。 |
| `MAX_CONTACTS` | 2048 | 接触マニフォールドの固定プール。 |
| `MAX_LIGHTS` | 32 | ライトスロット数（指向性 4、点 8、スポット 8、半球 2 の合計は最大 22 灯）。 |
| `MAX_NAME_BYTES` | 64 | エンティティ、メッシュ、マテリアル名の UTF-8 バイト長上限。 |
| `MAX_CAMERAS` | 8 | カメラプールのスロット数。 |
| `MAX_SHADOWS` | 4 | 影スロット数（影を落とす指向性・点光源・スポットから最大 4 灯。点光源は 6-face cube アトラス）。 |
| `MAX_SCENE_BYTES` | 8388608 | `.bscene` の保存バッファと読み込み入力の上限（8 MiB）。 |
| `MAX_INSTANCERS` | 64 | インスタンサ数。 |
| `MAX_BATCH_INSTANCES` | 16384 | インスタンサ行列プールの総インスタンス数（ABI 17、旧 1024）。 |
| `MAX_LOD_SETS` | 256 | LOD セット数。 |
| `LOD_LEVELS` | 4 | LOD セットあたりのレベル数。 |
| `MAX_SPRITES` | 1024 | スプライト（ビルボード）数。 |
| `MAX_POINTS` | 4096 | ポイント数。 |
| `MAX_LINE_VERTS` | 8192 | ラインセグメント頂点数。 |
| `MAX_PARTICLES` | 4096 | パーティクル数。 |
| `MAX_RTS` | 4 | レンダーターゲット数。 |
| `MAX_POST_STEPS` | 8 | ポストパス段数。 |
| `LAYER_ALL` | 0xFFFF | 全 16 ビットが立ったレイヤーマスク。ライトとカメラの既定値。 |
| `LAYER_DEFAULT` | 1 | エンティティの既定レイヤー。 |
| `SHADOW_SIZE` | 2048 | 影の深度テクスチャの一辺（ピクセル）。 |
| `MAX_TEXTURES` | 64 | テクスチャスロット数（id 1〜63。0 は「マップなし」）。 |
| `TEXTURE_ARENA_BYTES` | 16777216 | テクスチャ画素アリーナ（16 MiB）。ミップ全段を含む。 |
| `MAX_TEXTURE_DIM` | 1024 | テクスチャの一辺の上限（ピクセル）。 |
| `ENV_SLOTS` | 2 | 環境キューブのスロット数。 |
| `ENV_SIZE` | 64 | 環境キューブベース面の一辺（ピクセル）。 |
| `ENV_LEVELS` | 7 | 環境キューブのミップ段数（64〜1）。 |
| `BRDF_LUT_SIZE` | 64 | GGX スプリットサム BRDF LUT の一辺（ピクセル）。 |
| `MAX_CLIPS` | 64 | アニメーションクリップ数（M4）。 |
| `MAX_KEYS` | 16384 | キーフレーム総数（時刻 + 値 4 の f32、M4）。 |
| `MAX_PLAYERS` | 64 | ミキサーのプレイヤー数（M4）。 |
| `MAX_SKINS` | 32 | スキン数（M4）。 |
| `MAX_JOINTS` | 256 | ジョイント総数（M4）。 |
| `MAX_JOINTS_PER_SKIN` | 64 | 1 スキンあたりのジョイント上限（M4）。 |
| `MAX_MORPH_TARGETS` | 128 | モーフターゲット総数（M4）。 |
| `MAX_MORPH_PER_MESH` | 8 | メッシュあたりのモーフターゲット上限（M4）。 |
| `MAX_MORPH_VERTS` | 65536 | モーフデルタプールの頂点総数（M4）。 |
| glTF バッファ数 | 8 | `engine/gltf.blood` のリテラル上限（M5、定数名なし）。 |
| glTF バイナリ作業領域 | 786432 | GLB bin / 外部バッファ / data URI 復号の合計（M5、ローカル配列）。 |
| glTF サンプラー数 | 64 | 同上（M5）。 |
| glTF カメラ数 | 64 | 同上（M5）。 |
| `GV_MAX_BV` / `GV_MAX_ACC` | 256 / 512 | glTF bufferView / アクセサ表上限（gltf.blood:7-24）。 |
| `GV_MAX_MESH` / `GV_MAX_NODE` / `GV_MAX_PRIM` / `GV_MAX_TEX` | 64 / 256 / 64 / 256 | glTF メッシュ / ノード / プリミティブ / テクスチャ表上限。 |

- 容量は `World` 内の固定配列長として数値リテラルで記述する。`engine/world.blood` の容量定数と配列長は一致させる。フレームパケットのオフセット定数（`FRAME_*`）も同ファイルで定義する。
- `World` の概算サイズは約 32.0MiB（33569576 バイト、M4 でクリップ / ミキサー / スキン / モーフ、M5 でサンプラー metadata、ABI 7 でワールド行列キャッシュ / 接線キャッシュ / camera_revision、ABI 8 で meshopt デコードビューアリーナ、ABI 9 で RT フォーマット / デプス列、ABI 10 で CUBICSPLINE 接線アリーナ、ABI 11 でキネマティックアニメ駆動フラグ、ABI 15 で broadphase / CCD 列、ABI 17 で 16384 インスタンスのバッチ行列プール・morph-8 hi-weight / hi-tangent アリーナ・CPU cull mode/stats・additive クリップフラグ列・N-clip blend stack 列（pl_blend_n/clip/w）、ABI 18 でステートマシン / ブレンドツリー / クリップマスク列（sm_ / tree_ / cl_mask_ / pl_sm_）、A36 で ABI を上げずにイベント / ルートモーション列（cl_root / ev_ / evq_ / pl_ev_ / pl_rt_）を追加）。正確な値は `bs_world_size()` が返す。
- ホストは `bs_world_size()` バイトを 16 バイト境界に確保し、`bs_world_init` を 1 回呼んでから使う。
- wasm では `blood_alloc(size, 16)`、ネイティブでは `calloc(1, size)` または `aligned_alloc` を使う。
- `World` の内部フィールド配置は生成ヘッダに従う。ホストが直接参照してよいのは生成ヘッダの型名とサイズだけで、状態の読み書きは ABI 関数を使う。ただしネイティブホストは生成ヘッダ経由で `World` の値を読んでもよい。

### 5.2 World が保持するもの

- メッシュストア: 頂点配列、インデックス配列、頂点数、インデックス数、メッシュ記述子列。
- マテリアル表: 名前、種別、色、金属度、粗さ、放射色・強度、パラメータ 4 個。
- ECS 列: アクティブフラグ、ローカルトランスフォーム、親（-1 はルート）、レイヤー、メッシュ有無、レンダラ情報、名前バッファ。
- 剛体列: 形状、種別、質量と逆質量、慣性、速度、摩擦、反発、減衰、スリープ状態、初期姿勢。
- ライト列: スロット 32。種別（0 指向性、1 点光源、2 スポット、3 半球）、方向または位置、色（半球は天空色）、地面色、強度、範囲、影フラグ、レイヤー、コーン内外コサイン。
- カメラプール: スロット 8。種別（0 周回、1 透視、2 正射）、レイヤー、注視点、位置、方位、仰角、距離、視野角、ニア、ファー、正射高、自動周回フラグと、アクティブなスロット番号。
- シミュレーション: 重力、タイムスケール、反発係数スケール、一時停止、累積時間、固定ステップ時刻、パルス設定。
- 表示: 表示モード、環境光の上半球色・下半球色・強度、ビューポートサイズ（既定 800×600）。
- 改訂番号: `scene_revision`、`mesh_revision`、`material_revision` の 3 つを持つ。
  - `scene_revision` は、エンティティの追加・削除・トランスフォーム・名前・表示/影フラグ・メッシュ割り当て・マテリアル割り当て・親子・レイヤー、カメラの追加・設定・削除・アクティブ切替、ライトの追加・設定・削除、マテリアルの追加・更新、シーン・デモの構築、glTF 取り込み、読み込みの巻き戻し、シーン内容の消去で増える。ホストのシーンメタデータ同期（エンティティ走査、選択の解除、影キャッシュの無効化）に使う。
  - `mesh_revision` は、メッシュの追加、全消去、glTF 取り込みと巻き戻しで増える。ホストの GPU メッシュバッファ同期に使う。
  - `material_revision` は、`material_clear_all`、`material_add`、`material_set`、`material_import`（新規追加と同名更新の両方）、`entity_set_material`、シーン消去・読み込み・glTF 取り込みの巻き戻しで増える。3 ホストの影キャッシュキーに含める。`world_init` は 3 つとも 0 に戻す。

### 5.3 エンティティとコンポーネント

- エンティティはスロット番号で参照する。
- すべてのアクティブなエンティティはトランスフォーム、名前、親（-1 はルート）、16 ビットのレイヤーマスク（既定 `LAYER_DEFAULT`）を持つ。
- エンティティはメッシュとマテリアルを持つ描画ノードか、それらを持たない Group（空ノード）のどちらか。Group は `entity_add_group` で作り、シーン形式では `group: true` で表す。Group は描画・影・レイキャストの対象外で、子のトランスフォームと表示の基準になる。
- ワールド行列はルートから自分までのローカル行列（`scale`、`rotation`、`translation` の順で合成）の積。親チェーンの深さは 64 までとする。
- 物理ボディは任意で、`entity` フィールドで所属エンティティを示す。ボディを持つエンティティはルートでなければならない。子へのボディ設定と、ボディを持つエンティティへ子を付ける操作は `BS_ERR_STATE`。親にボディがある子は、親の物理更新（姿勢の書き戻し）に追従して描画・影・レイキャストに反映される。
- 追加は最小の非アクティブスロットを再利用する。存在しなければ `entity_count` を増やす。
- 削除はスロットを非アクティブにし、対応するボディを非アクティブにする。直下の子は削除したノードの親へ付け替える。他のエンティティのインデックスは変えない。
- 構造変更（追加、削除、読み込み、取り込み）の後、ホストはシーン情報を読み直す。削除したエンティティの選択は解除する。
- 走査順は常にインデックス昇順。これが物理のペア生成順、フレームパケットのインスタンス順、シーン保存の親参照順になる。

## 6. C ABI 仕様

### 6.1 呼び出し規約

- エクスポート名は `bs_` で始まる。
- スカラーは `u32`、`i32`、`f32` をそのまま渡す。
- `World` はポインタとして渡す。生成ヘッダでは `bloodstone_World *` または `const bloodstone_World *`。
- 可変スライス `mut [T]` は「ポインタと要素数」で渡す。不変スライス `[T]` も同様。
- 空スライスは長さ 0 と任意の非ヌルポインタで表せる。ヌルポインタは渡さない。
- 1 回の呼び出しに渡す全ポインタは、互いに重ならないメモリ領域を指すこと。生成コードは書き込み引数を含む組み合わせの重なりをトラップする。ホストは `World`、フレームバッファ、シーンバッファ、入力バッファ、スクラッチを別領域として確保する。
- wasm ではメモリが成長すると既存の `ArrayBuffer` ビューは無効になる。JS ホストは呼び出し直前に最新の `memory.buffer` からビューを作る。
- ネイティブホストは開始時に `blood_thread_enter()`、終了時に `blood_thread_leave()` を呼ぶ。Blood 内でトラップが起きた場合は `blood_last_trap_code()` と `blood_last_trap_msg()` を読み、エラーとして扱う。
- wasm ホストは `WebAssembly.RuntimeError` を捕まえ、UI にエラーを表示する。

### 6.2 エラーコード

| 名前 | 値 | 意味 |
| --- | --- | --- |
| `BS_OK` | 0 | 成功。 |
| `BS_ERR_FORMAT` | -1 | JSON、GLB、数値の形式が不正。 |
| `BS_ERR_VERSION` | -2 | 未対応のバージョン。 |
| `BS_ERR_CAPACITY` | -3 | 固定容量超過。 |
| `BS_ERR_RANGE` | -4 | インデックス範囲外、値が非有限、名前長超過。 |
| `BS_ERR_BUFFER_TOO_SMALL` | -5 | 出力バッファ不足。 |
| `BS_ERR_UNSUPPORTED` | -6 | 未対応の機能（拡張、プリミティブ種別など）。 |
| `BS_ERR_STATE` | -7 | 現在の状態では実行できない操作。 |

インデックスを返す関数は成功時に 0 以上のインデックスを返し、失敗時に負のコードを返す。件数を返す関数は成功時に 0 以上、失敗時に負のコードを返す。

### 6.3 文字列とスライスの規約

- 文字列は UTF-8 バイト列で、NUL 終端しない。長さは別引数で渡す。
- エンジンに保存する名前は `MAX_NAME_BYTES` 以下。超える入力は `BS_ERR_RANGE`。
- glTF やシーンから読み込む名前が長すぎる場合は、UTF-8 の文字境界で 64 バイト以下に切り詰める。
- 数値を含む構造化スライスは、すべて `f32` の固定個数配列とする。整数値も `f32` で正確に表せる範囲（16777216 未満）に収める。
- 小数を含む入力値が NaN の場合は `BS_ERR_RANGE`。無限大や範囲外は仕様された範囲へクランプする。

### 6.4 エクスポート一覧

以下は Blood 側のシグネチャで示す。JS では各スライス引数が「ポインタ、長さ」の 2 引数に展開される。

#### 6.4.1 ライフサイクルと情報

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_abi_version() -> u32` | 6 | ABI バージョン（M5）。 |
| `bs_abi_info(mut out: [f32]) -> i32` | 0 | ABI 情報を書く（下の表）。len-tolerant: out 長 ≥ 32 で先頭 32 語、≥ 64 で拡張ブロック（語 32–63）も書く。32 未満は `BS_ERR_BUFFER_TOO_SMALL`。旧 32 語 caller はそのまま動く。 |
| `bs_world_size() -> u32` | バイト数 | `World` のサイズ。 |
| `bs_world_init(mut w: World) -> i32` | 0 | 全領域をゼロ化し、既定カメラ（周回カメラ 1 台）、既定環境光、既定シミュレーション値、ビューポート 800×600、改訂番号 0 にする。シーンは空。 |
| `bs_scene_clear(mut w: World) -> i32` | 0 | シーン内容を空にし、カメラプールを既定の周回カメラ 1 台、既定環境光、既定シミュレーション値（時刻 0、一時停止、重力 (0,-9.81,0)、タイムスケール 1、反発スケール 1）へ戻し、表示モードを 0 にする。`mesh_revision` と `material_revision` も増える。 |
| `bs_scene_default(mut w: World) -> i32` | 0 | 空にして、既定マテリアル（`default`、`grid`）と平面メッシュ、床 1 枚（静的平面ボディ）、指向性ライト 1 灯を置く。一時停止・自動周回なしで開始。 |
| `bs_demo_build(mut w: World) -> i32` | 0 | ショーケースを構築する。7 章の内容に一致させる。実行状態（一時停止なし）で開始。 |
| `bs_scene_revision(w: World) -> u32` | 改訂番号 | シーン構造・階層・レイヤー・表示・影フラグ・ライト・カメラ・マテリアル割り当て・メッシュ変更で増える番号。ホストのシーン情報同期と影キャッシュ無効化に使う。 |
| `bs_mesh_revision(w: World) -> u32` | 改訂番号 | メッシュストアの変更（追加、全消去、glTF 取り込み）で増える番号。ホストの GPU メッシュ同期に使う。 |
| `bs_material_revision(w: World) -> u32` | 改訂番号 | マテリアルデータの変更（追加、設定、取り込み、エンティティへの割り当て、シーン消去）で増える番号。影キャッシュキーに含める。 |
| `bs_set_viewport(mut w: World, width: u32, height: u32) -> i32` | 0 | `bs_pick` のレイ生成に使うビューポート（既定 800×600）を設定する。`width` か `height` が 0 なら `BS_ERR_RANGE`。 |
| `bs_world_state(w: World, mut out: [f32]) -> i32` | 0 | 40 語の状態を書く。out 長 40 未満は `BS_ERR_BUFFER_TOO_SMALL`。 |

`bs_abi_info` の先頭 32 語:

| 語 | 内容 | 語 | 内容 |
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

拡張ブロック（語 32–63、out 長 ≥ 64 のときのみ書く）。ホストはハードコードでなくここから cap/offset を読む:

| 語 | 内容 | 語 | 内容 |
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

`bs_world_state` の出力:

| 語 | 内容 |
| --- | --- |
| 0 | paused（0/1） |
| 1 | time_scale |
| 2 | restitution_scale |
| 3..5 | gravity x, y, z |
| 6 | time |
| 7 | pulse_enabled（0/1） |
| 8 | view_mode（0〜3） |
| 9 | accumulator |
| 10 | camera_auto（0/1） |
| 11 | scene_revision |
| 12 | entity_count |
| 13 | active_entity_count |
| 14 | body_count |
| 15 | active_body_count |
| 16..39 | 予約。0 |

#### 6.4.2 シミュレーション制御

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_physics_step(mut w: World, dt: f32) -> i32` | 実行サブステップ数 | 9.1 の手順で進める。一時停止中は 0。`dt` が NaN なら `BS_ERR_RANGE`。 |
| `bs_physics_step_once(mut w: World) -> i32` | 1 | 一時停止中でも固定ステップを 1 回実行する。タイムスケールは適用しない。 |
| `bs_physics_reset(mut w: World) -> i32` | 0 | 全ボディを初期姿勢・初期速度へ戻し、累積時間と時刻を 0 にし、パルス光を基準強度に戻す。一時停止状態は変えない。 |
| `bs_set_paused(mut w: World, paused: u32) -> i32` | 0 | 一時停止を設定する（0 以外は 1）。 |
| `bs_set_gravity(mut w: World, x: f32, y: f32, z: f32) -> i32` | 0 | 重力を設定する。各成分 [-100, 100] にクランプ。スリープ中の動的ボディを起こす。 |
| `bs_set_restitution_scale(mut w: World, scale: f32) -> i32` | 0 | 反発係数スケールを [0, 2] にクランプ。 |
| `bs_set_time_scale(mut w: World, scale: f32) -> i32` | 0 | タイムスケールを [0, 2] にクランプ。 |
| `bs_set_pulse(mut w: World, enabled: u32) -> i32` | 0 | パルス光の有効無効。無効にした時点で対象ライトの強度を基準強度へ戻す。有効時は次のサブステップで現在時刻の式から再計算する。 |
| `bs_set_view_mode(mut w: World, mode: u32) -> i32` | 0 | 0 ライティング、1 アルベド、2 法線、3 シャドウ係数。範囲外は `BS_ERR_RANGE`。 |
| `bs_view_mode(w: World) -> u32` | 0〜3 | 現在の表示モード。 |

#### 6.4.3 カメラと選択

カメラはスロット `0..MAX_CAMERAS-1` のプールで管理する。種別は 0 周回（orbit）、1 透視（perspective）、2 正射（orthographic）。常に 1 つのアクティブスロットがあり、`bs_world_init`、`bs_scene_clear`、`bs_scene_default`、`bs_demo_build` はスロット 0 に周回カメラを作ってアクティブにする。

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_camera_orbit(mut w: World, dx: f32, dy: f32) -> i32` | 0 | アクティブな周回カメラを回す。ドラッグ移動量（ピクセル）を [-100000, 100000] にクランプし、`yaw -= dx * 0.005`、`pitch = clamp(pitch - dy * 0.005, -0.10, 1.45)`。NaN は `BS_ERR_RANGE`。 |
| `bs_camera_pan(mut w: World, dx: f32, dy: f32) -> i32` | 0 | 注視点をカメラの右・上方向へ移動。`target += (-right*dx + up*dy) * distance * 0.0015`。`target` は x,z [-15, 15]、y [-2, 12] にクランプ。NaN は `BS_ERR_RANGE`。 |
| `bs_camera_zoom(mut w: World, delta: f32) -> i32` | 0 | `delta` はホイール量。`distance *= exp(clamp(delta, -500, 500) * 0.0012)` を [3.0, 40.0] にクランプ。NaN は `BS_ERR_RANGE`。 |
| `bs_camera_tick(mut w: World, dt: f32, input_hold: u32) -> i32` | 0 | 自動周回が有効で `input_hold == 0` のとき `yaw += 0.12 * clamp(dt, -1, 1)`。NaN は `BS_ERR_RANGE`。 |
| `bs_camera_reset(mut w: World) -> i32` | 0 | アクティブなカメラを既定値へ戻す。周回なら target (0, 1.6, 0)、yaw 0.65、pitch 0.42、distance 13.5、fov 0.785398、near 0.1、far 120。透視・正射なら fov/near/far/ortho_h を fov 0.785398、near 0.1、far 120、ortho_h 16 へ戻す。自動周回フラグは維持する。 |
| `bs_camera_set_auto(mut w: World, enabled: u32) -> i32` | 0 | アクティブな周回カメラの自動周回を設定する（0 以外は 1）。 |
| `bs_camera_read(w: World, mut out: [f32]) -> i32` | 0 | アクティブなカメラの状態を 12 語で返す（下表）。`out` が 12 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。 |
| `bs_camera_add(mut w: World, kind: u32, layers: u32) -> i32` | スロット番号 | カメラを追加してスロット番号を返す。`kind > 2` は `BS_ERR_RANGE`。最小の未使用スロットを使い、空きが無ければ `BS_ERR_CAPACITY`。`layers` は `& 0xFFFF` し、0 なら `LAYER_ALL`。周回以外は並進・回転・クリップ面を既定の周回視点から初期化し、正射は `ortho_h` を 16 にする。アクティブは変えない。 |
| `bs_camera_remove(mut w: World, idx: i32) -> i32` | 0 | スロットを削除する。範囲外・未使用は `BS_ERR_RANGE`、残り 1 つなら `BS_ERR_STATE`。アクティブを消した場合は最小番号の使用中スロットがアクティブになる。 |
| `bs_camera_set_active(mut w: World, idx: i32) -> i32` | 0 | アクティブスロットを切り替える。範囲外・未使用は `BS_ERR_RANGE`。 |
| `bs_camera_active(w: World) -> u32` | スロット番号 | アクティブなスロット番号。 |
| `bs_camera_count(w: World) -> u32` | 0〜8 | 使用中のカメラ数。 |
| `bs_camera_set_layers(mut w: World, idx: i32, layers: u32) -> i32` | 0 | レイヤーマスクを設定する。`layers` は `& 0xFFFF` し、0 なら `LAYER_ALL`。範囲外・未使用は `BS_ERR_RANGE`。 |
| `bs_camera_set_transform(mut w: World, idx: i32, px: f32, py: f32, pz: f32, tx: f32, ty: f32, tz: f32, fov: f32, near: f32, far: f32, ortho_h: f32) -> i32` | 0 | 透視・正射カメラの視点、注視点、視野角、クリップ面、正射高を設定する。周回カメラは `BS_ERR_STATE`。範囲外・未使用は `BS_ERR_RANGE`。NaN は `BS_ERR_RANGE`。`near > 0`、`far > near`、`0.01 < fov < 3.14159`、`ortho_h > 0.001`。位置と注視点は各成分 ±1000000 にクランプ。 |
| `bs_camera_set_ortho(mut w: World, idx: i32, height: f32, near: f32, far: f32) -> i32` | 0 | 正射カメラの高さとクリップ面を設定する。正射以外は `BS_ERR_STATE`。範囲外・未使用は `BS_ERR_RANGE`。NaN は `BS_ERR_RANGE`。`height > 0.001`、`near > 0`、`far > near`。 |
| `bs_camera_info(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | スロット `idx` の情報を 20 語で返す（下表）。`out` が 20 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。範囲外・未使用は `BS_ERR_RANGE`。 |
| `bs_raycast(w: World, ox: f32, oy: f32, oz: f32, dx: f32, dy: f32, dz: f32, max_dist: f32, mask: u32, max_hits: u32, mut out: [f32]) -> i32` | ヒット数 | ワールド空間のレイと表示中のメッシュ三角形の交差を近い順に返す（下記）。 |
| `bs_pick(mut w: World, ndc_x: f32, ndc_y: f32) -> i32` | エンティティ番号または -1 | アクティブなカメラのレイで `bs_raycast` を最大 1 件実行し、最初のエンティティ番号を返す（下記）。 |

`bs_camera_read` の出力:

| 語 | 内容 |
| --- | --- |
| 0..2 | target x, y, z |
| 3 | yaw |
| 4 | pitch |
| 5 | distance |
| 6 | fovY |
| 7 | near |
| 8 | far |
| 9 | auto（0/1） |
| 10 | 種別（0 周回、1 透視、2 正射） |
| 11 | アクティブなスロット番号 |

`bs_camera_info` の出力:

| 語 | 内容 |
| --- | --- |
| 0 | 種別（0 周回、1 透視、2 正射） |
| 1 | 使用中フラグ（1） |
| 2 | アクティブなら 1、そうでなければ 0 |
| 3 | レイヤーマスク |
| 4..6 | 視点（周回は注視点・角度・距離から計算） |
| 7..9 | 注視点 |
| 10 | fovY |
| 11 | near |
| 12 | far |
| 13 | 正射高 `ortho_h` |
| 14..16 | 前方ベクトル（単位ベクトル、退化時は (0, 0, -1)） |
| 17 | 自動周回フラグ（0/1） |
| 18..19 | 予約。0 |

周回操作（`bs_camera_orbit`、`bs_camera_pan`、`bs_camera_zoom`、`bs_camera_tick`、`bs_camera_set_auto`）は、アクティブなカメラが周回（種別 0）でなければ `BS_ERR_STATE` を返す。

周回カメラの制約: `pitch` は [-0.10, 1.45]、`distance` は [3.0, 40.0]、`target` は x,z が [-15, 15]、y が [-2, 12]、`fovY` は 0.785398、`near` 0.1、`far` 120.0。周回カメラの視点は `target + distance * (sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch))`。周回の前方ベクトルは `normalize(target - eye)`。透視・正射カメラは `bs_camera_set_transform` で位置と注視点を別に持ち、前方ベクトルは `normalize(target - position)`。

`bs_raycast` の仕様:

- 入力の NaN は `BS_ERR_RANGE`。`(dx, dy, dz)` を正規化し、長さの二乗が `1e-12` 未満なら `BS_ERR_RANGE`。
- `out` の長さが 2 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。最大件数は `min(max_hits, out.len()/2, 16)`、0 なら 1。
- `mask` は `& 0xFFFF`。0 なら `LAYER_ALL`。
- 対象はアクティブかつ表示中でメッシュを持つエンティティのうち `(entity_layer & mask) != 0` のもの。Group は対象外。
- 交差は Möller–Trumbore 法。三角形はメッシュのローカル空間で判定し、レイをエンティティのローカル変換の逆で変換する（祖先は 64 段まで）。いずれかのスケール成分の絶対値が `1e-9` 未満のエンティティは飛ばす。`|det| > 1e-12`、`0 <= u <= 1`、`v >= 0`、`u + v <= 1`、`t > 1e-6` を交差とする。`t` はワールド空間の距離。
- `max_dist > 0` のとき `t > max_dist` を除外する（0 以下は無制限）。
- 結果は `t` 昇順、同値ならエンティティ番号昇順。`out[2i]` にエンティティ番号、`out[2i+1]` に `t` を書く。

`bs_pick` の仕様:

- `ndc_x`、`ndc_y` の NaN は `BS_ERR_RANGE`。値は [-1000, 1000] にクランプする。
- アクティブなカメラと `bs_set_viewport` で設定したビューポート（既定 800×600）からレイを作る。アスペクト比は `width / height`。
  - 周回・透視: 原点は視点、方向は `normalize(forward + right * ndc_x * aspect * tan(fov/2) + up * ndc_y * tan(fov/2))`。
  - 正射: 原点は `eye + right * ndc_x * half_w + up * ndc_y * half_h`、方向は `forward`。`half_h = ortho_h * 0.5`、`half_w = half_h * aspect`。
- レイキャストは `max_dist = 0`、`mask = アクティブなカメラのレイヤーマスク`、`max_hits = 1`。
- ヒットがあればエンティティ番号、無ければ -1 を返す。NaN 以外でエラーを返すことはない。

#### 6.4.4 メッシュ

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_mesh_add_primitive(mut w: World, kind: u32, p0: f32, p1: f32, name: [u8]) -> i32` | メッシュ番号 | プリミティブを生成して追加。kind: 0 平面、1 直方体、2 球、3 トーラス。名前が空なら既定名。 |
| `bs_mesh_count(w: World) -> u32` | 件数 | メッシュ数。 |
| `bs_mesh_info(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 8 語: 頂点数、インデックス数、bounds min xyz、bounds max xyz。out 長 8 未満はエラー。 |
| `bs_mesh_read(w: World, idx: i32, mut vout: [u8], mut iout: [u32]) -> i32` | 0 | 頂点を 32 バイト×頂点数、インデックスを 4 バイト×インデックス数でコピー。不足は `BS_ERR_BUFFER_TOO_SMALL`。 |

プリミティブ形状（8 章参照）:

| kind | 形状 | パラメータ | 頂点数 | インデックス数 | 既定名 |
| --- | --- | --- | --- | --- | --- |
| 0 | 1×1 の平面。XZ 平面、y=0、法線 +Y。 | なし | 4 | 6 | `plane` |
| 1 | 1×1×1 の直方体。原点中心。面ごとに 4 頂点。 | なし | 24 | 36 | `box` |
| 2 | 半径 0.5 の球。経度 32 分割、緯度 20 分割。 | なし | 693 | 3840 | `sphere` |
| 3 | トーラス。XZ 平面上、中心半径 `p0`、管半径 `p1`。 | `p0` 既定 0.5、`p1` 既定 0.15。両方正、`p1 < p0 * 0.9` | 1029（48×21＋継ぎ目） | 5760 | `torus` |

`p0` や `p1` が 0 以下のときは既定値を使う。

#### 6.4.5 マテリアル

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_material_count(w: World) -> u32` | 件数 | マテリアル数。 |
| `bs_material_add(mut w: World, spec: [f32], name: [u8]) -> i32` | 番号 | 32 語の spec で追加（16 語以上 32 語未満は 0 埋め、v1 互換）。 |
| `bs_material_set(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | パラメータを置き換える。名前は維持。 |
| `bs_material_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 32 語の spec を書く。 |
| `bs_material_name(w: World, idx: i32, mut out: [u8]) -> i32` | バイト数 | 名前を書く。out 長不足はエラー。 |
| `bs_material_find(w: World, name: [u8]) -> i32` | 番号または -1 | 名前が一致する最初のマテリアル。 |
| `bs_material_import(mut w: World, json: [u8]) -> i32` | 番号 | `.bmat` を取り込む。同名があれば更新、なければ追加。 |
| `bs_material_export(w: World, idx: i32, mut out: [u8]) -> i32` | バイト数 | `.bmat` JSON を書く。不足は `BS_ERR_BUFFER_TOO_SMALL`。 |

マテリアル spec の 32 語（v2）:

| 語 | 内容 |
| --- | --- |
| 0 | kind: 0 PBR、1 グリッド、2 プラズマ、3 Basic（アンリット） |
| 1..4 | base_color r, g, b, a（リニア） |
| 5 | metallic |
| 6 | roughness |
| 7..9 | emissive r, g, b（リニア） |
| 10 | emissiveStrength |
| 11..14 | params[0..3] |
| 15 | flags（下表） |
| 16..20 | マップのテクスチャ id: albedo, metalRough, normal, occlusion, emissive（0 = なし） |
| 21 | alphaCutoff |
| 22 | normalScale |
| 23 | occlusionStrength |
| 24..27 | uvTransform: offset u, v / scale u, v |
| 28..31 | 予約（0） |

flags のビット:

| ビット | 値 | 意味 |
| --- | --- | --- |
| 0 | 1 | ALPHA_MASK（アルファテスト） |
| 1 | 2 | ALPHA_BLEND（アルファブレンド） |
| 2 | 4 | CULL_BACK（背面カリング。既定 0 = 両面） |
| 3 | 8 | VERTEX_COLORS（頂点カラーを乗算） |
| 4 | 16 | MAP_ALBEDO |
| 5 | 32 | MAP_METAL_ROUGH |
| 6 | 64 | MAP_NORMAL |
| 7 | 128 | MAP_OCCLUSION |
| 8 | 256 | MAP_EMISSIVE |
| 9 | 512 | UNLIT（kind 3 で自動設定） |

正規化: metallic と roughness は [0,1]、base_color は [0,1]、emissive は [0,8]、emissiveStrength は [0,32]、params は [-64,64]、alphaCutoff と occlusionStrength は [0,1]、normalScale は [-16,16]、uvTransform は [-1024,1024] にクランプ。kind が 0〜3 以外なら `BS_ERR_RANGE`。マップ id は 0〜63 以外なら `BS_ERR_RANGE`。MASK と BLEND が同時に立った場合は MASK を優先する（BLEND ビットを落とす）。NaN を含む spec は `BS_ERR_RANGE`。

#### 6.4.6 エンティティ

`idx` を取る関数は、スロット外なら `BS_ERR_RANGE`、スロット内だが非アクティブなら `BS_ERR_STATE` を返す。ただし `bs_entity_read` は非アクティブなスロット内の番号に対して全語 0 を書いて 0 を返す。

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_entity_count(w: World) -> u32` | スロット数 | `entity_count`（未使用スロットを含む）。 |
| `bs_entity_add(mut w: World, mesh: i32, material: i32) -> i32` | エンティティ番号 | 最小の非アクティブスロット（無ければ末尾）に描画ノードを追加する。`mesh` と `material` が範囲外なら `BS_ERR_RANGE`、空きが無ければ `BS_ERR_CAPACITY`。初期値は原点、単位姿勢、スケール 1、表示 1、影 1、名前 `Entity N`（N はスロット番号 + 1）、親 -1、レイヤー `LAYER_DEFAULT`、ボディなし。 |
| `bs_entity_add_group(mut w: World) -> i32` | エンティティ番号 | メッシュとマテリアルを持たない Group を同じ規則で追加する。影は 0、名前は `Group N`。 |
| `bs_entity_set_parent(mut w: World, idx: i32, parent: i32) -> i32` | 0 | 親を設定する。`parent < -1` と範囲外・非アクティブな親は `BS_ERR_RANGE`。自分自身・循環・チェーン 65 段以上・アクティブなボディを持つ子は `BS_ERR_STATE`。`-1` でルートへ戻す。 |
| `bs_entity_parent(w: World, idx: i32) -> i32` | 親の番号または -1 | 親を返す。 |
| `bs_entity_set_layer(mut w: World, idx: i32, layer: u32) -> i32` | 0 | レイヤーマスクを設定する。`layer & 0xFFFF`。 |
| `bs_entity_layer(w: World, idx: i32) -> i32` | レイヤーマスク | レイヤーを返す。 |
| `bs_entity_world_matrix(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | ワールド行列を 16 語（列優先）で返す。`out` が 16 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。 |
| `bs_entity_remove(mut w: World, idx: i32) -> i32` | 0 | 無効化し、対応ボディも無効化する。直下の子は削除するノードの親へ付け替える。他のインデックスは変えない。 |
| `bs_entity_set_transform(mut w: World, idx: i32, trs: [f32]) -> i32` | 0 | 10 語: position xyz、quaternion xyzw、scale xyz。NaN は `BS_ERR_RANGE`。位置は ±1000000、スケールは ±10000 にクランプ。クォータニオンは正規化（零なら単位姿勢）。ボディがあれば現在姿勢と初期姿勢を更新し、速度を 0 に、スリープを解除する。 |
| `bs_entity_set_mesh(mut w: World, idx: i32, mesh: i32) -> i32` | 0 | メッシュを差し替える。範囲外は `BS_ERR_RANGE`。Group にメッシュを設定すると描画ノードになる。ボディ形状は変えない。 |
| `bs_entity_set_material(mut w: World, idx: i32, material: i32) -> i32` | 0 | マテリアルを差し替える。範囲外は `BS_ERR_RANGE`。`scene_revision` と `material_revision` を増やす。 |
| `bs_entity_set_flags(mut w: World, idx: i32, visible: u32, cast_shadow: u32) -> i32` | 0 | 表示と影の投射を設定する（0 以外は 1）。 |
| `bs_entity_set_name(mut w: World, idx: i32, name: [u8]) -> i32` | 0 | 名前を設定する。`MAX_NAME_BYTES`（64 バイト）超は `BS_ERR_RANGE`。`scene_revision` を増やす。 |
| `bs_entity_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 40 語の情報を書く。`out` が 40 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。 |
| `bs_entity_name(w: World, idx: i32, mut out: [u8]) -> i32` | バイト数 | 名前を書く。`out` が名前より短ければ `BS_ERR_BUFFER_TOO_SMALL`。 |
| `bs_entity_set_body(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | ボディを設定または置換する（下記）。 |
| `bs_entity_clear_body(mut w: World, idx: i32) -> i32` | 0 | ボディを無効化する。ボディがなくても 0。 |

`bs_entity_read` の 40 語:

| 語 | 内容 |
| --- | --- |
| 0 | active（0/1） |
| 1 | mesh 番号 |
| 2 | material 番号 |
| 3 | visible（0/1） |
| 4 | cast_shadow（0/1） |
| 5 | has_body（0/1） |
| 6 | body_kind（0 static、1 dynamic、2 kinematic） |
| 7 | shape（0 sphere、1 box、2 plane） |
| 8..10 | position xyz（ローカル） |
| 11..14 | rotation xyzw（ローカル） |
| 15..17 | scale xyz（ローカル） |
| 18 | radius（sphere のとき。それ以外 0） |
| 19..21 | half_extents xyz（box のとき。それ以外 0） |
| 22 | mass |
| 23 | restitution |
| 24 | friction |
| 25 | linear_damping |
| 26 | angular_damping |
| 27..29 | angular_velocity xyz（現在値） |
| 30..32 | linear_velocity xyz（現在値） |
| 33 | has_mesh（0/1。Group は 0） |
| 34 | parent（-1 はルート） |
| 35 | layer（レイヤーマスク） |
| 36..39 | 予約。0 |

ボディ spec の 16 語:

| 語 | 内容 |
| --- | --- |
| 0 | kind: 0 static、1 dynamic、2 kinematic |
| 1 | shape: 0 sphere、1 box、2 plane |
| 2 | radius（sphere。0 より大） |
| 3..5 | half_extents xyz（box。各 0 より大） |
| 6 | mass（dynamic のとき 0 より大。static/kinematic では無視） |
| 7 | restitution [0,1] |
| 8 | friction [0,2] |
| 9 | linear_damping [0,10] |
| 10 | angular_damping [0,10] |
| 11..13 | angular_velocity xyz（rad/s。kinematic は保持し続ける軸速度、dynamic は初期角速度） |
| 14..15 | 予約（0） |

- 平面形状はエンティティ位置を通り、回転で変換したローカル +Y を法線とする半空間 `dot(n, p - position) >= 0` の外側が衝突領域。
- ボディは親を持つエンティティに設定できない（`BS_ERR_STATE`）。また、アクティブなボディを持つエンティティへ子を付けることもできない（`bs_entity_set_parent` が `BS_ERR_STATE`）。ボディを持つエンティティの子はルート扱いで描画され、親が物理で動くと追従する。
- ボディの初期姿勢は `bs_entity_set_body` を呼んだ時点のエンティティ姿勢。`bs_physics_reset` はこの姿勢へ戻す。
- エンティティに既にボディがある状態で `bs_entity_set_body` を呼ぶと、ボディを新しい仕様で置き換え、初期姿勢を現在のトランスフォームにする。ボディスロットは最小の非アクティブを再利用し、無ければ末尾へ追加する（`MAX_BODIES` 超は `BS_ERR_CAPACITY`）。
- `bs_entity_set_transform` は現在姿勢と初期姿勢の両方を更新する。静的・キネマティックボディの姿勢も即座に反映する。
- `bs_entity_set_parent`、`bs_entity_set_layer`、`bs_entity_set_transform`、`bs_entity_set_flags`、`bs_entity_set_mesh`、`bs_entity_set_body`、`bs_entity_clear_body`、`bs_entity_add`、`bs_entity_add_group`、`bs_entity_remove` は成功時に `scene_revision` を増やす。

#### 6.4.7 ライト

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_light_count(w: World) -> u32` | スロット数 | `light_count`（削除済みの未使用スロットを含む）。 |
| `bs_light_add(mut w: World, spec: [f32]) -> i32` | 番号 | spec を検証して追加し、スロット番号を返す。最小の非アクティブスロットを再利用し、無ければ末尾へ追加する。種別ごとの上限超過または `MAX_LIGHTS` 超過は `BS_ERR_CAPACITY`。 |
| `bs_light_set(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | スロットを置き換える。種別を変えられる（自分自身は上限の数から除く）。範囲外は `BS_ERR_RANGE`、非アクティブは `BS_ERR_STATE`。対象がパルス点光源で、新しい種別が点光源でなければパルスを解除する。 |
| `bs_light_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 正規化後の 24 語を書く（下表）。`out` が 24 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。範囲外は `BS_ERR_RANGE`、非アクティブは `BS_ERR_STATE`。 |
| `bs_light_remove(mut w: World, idx: i32) -> i32` | 0 | インデックスを詰めずに無効化する。範囲外は `BS_ERR_RANGE`、非アクティブは `BS_ERR_STATE`。対象がパルス点光源ならパルスを解除する。 |
| `bs_set_pulse_light(mut w: World, light: i32, base_intensity: f32, depth: f32, speed: f32) -> i32` | 0 | パルス対象の点光源を設定する。`light` が -1 ならパルスなし。NaN は `BS_ERR_RANGE`。範囲外・非アクティブ・点光源以外は `BS_ERR_RANGE`。`base_intensity` は [0, 1000]、`depth` は [0, 1]、`speed` は [0, 100] にクランプ。 |

ライト spec（16 語以上、24 語まで読む。16 語未満は `BS_ERR_BUFFER_TOO_SMALL`、NaN は `BS_ERR_RANGE`）:

| 語 | 内容 |
| --- | --- |
| 0 | kind: 0 指向性、1 点光源、2 スポット、3 半球。それ以外は `BS_ERR_RANGE`。 |
| 1..3 | 指向性: 光源へ向かう方向ベクトル（±1000 にクランプして正規化。零なら (0, 1, 0)）。点光源・スポット: 位置 xyz（±1000 にクランプ）。半球: 無視。 |
| 4..6 | 色 r, g, b（[0, 64] にクランプ）。半球は天空色。 |
| 7 | intensity（[0, 1000] にクランプ） |
| 8 | range（点光源・スポット: 0 より大が必須、無効なら `BS_ERR_RANGE`。[0.001, 1000] にクランプ。指向性・半球では無視） |
| 9 | casts_shadow（0 以外は 1。指向性とスポットでのみ有効） |
| 10 | layer（0 より大なら整数化して `& 0xFFFF`、結果が 0 なら `LAYER_ALL`。0 以下なら `LAYER_ALL`） |
| 11..13 | スポット: 照射方向（正規化。零なら (0, -1, 0)）。半球: 地面色 r, g, b（[0, 64] にクランプ）。指向性・点光源: 無視。 |
| 14 | スポット: 内側コサイン（`outer` 以上にクランプ、上限 1） |
| 15 | スポット: 外側コサイン（[0.001, 1] にクランプ） |
| 16..23 | 予約（0。読むが無視する） |

`bs_light_read` の 24 語:

| 語 | 内容 |
| --- | --- |
| 0 | kind（0〜3） |
| 1..3 | 指向性: 光源へ向かう単位方向。点光源・スポット: 位置。半球: 0。 |
| 4..6 | 色（半球は天空色） |
| 7 | intensity |
| 8 | range（点光源・スポット。それ以外 0） |
| 9 | casts_shadow（0/1） |
| 10 | layer |
| 11..13 | スポット: 照射方向。半球: 地面色。それ以外 0。 |
| 14 | innerCos（スポット。それ以外 0） |
| 15 | outerCos（スポット。それ以外 0） |
| 16..23 | 予約。0 |

種別ごとの上限は指向性 4、点光源 8、スポット 8、半球 2（合計最大 22 灯、スロットは 32）。フレームパケットへの出力はカメラのレイヤーマスクとライトのレイヤーマスクの論理積が 0 でないライトに限る（6.5.2）。影を落とせるのは指向性・点光源・スポットで、発行順に最大 `MAX_SHADOWS`（4）灯。パルスは点光源にだけ適用され、`pulse_apply` が `time` から強度を計算する。

#### 6.4.8 シーン入出力と glTF

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_scene_save(mut w: World, mut out: [u8]) -> i32` | バイト数 | `.bscene` JSON（形式バージョン 3）を書く。`out` 不足は `BS_ERR_BUFFER_TOO_SMALL`、`MAX_SCENE_BYTES` 超は `BS_ERR_CAPACITY`。 |
| `bs_scene_load(mut w: World, bytes: [u8]) -> i32` | アクティブエンティティ数 | 検証後に置き換える。失敗時は元のシーンを保つ。形式バージョン 1〜6 を受け付ける。 |
| `bs_scene_max_bytes() -> u32` | 8388608 | 保存バッファの最大バイト数。読み込み入力の上限も同じ（超えると `BS_ERR_CAPACITY`）。 |
| `bs_gltf_import(mut w: World, bytes: [u8]) -> i32` | 追加エンティティ数 | GLB を取り込む（画像はデコードしない）。失敗時は元のシーンを保つ。 |
| `bs_gltf_image_info(w: World, bytes: [u8], idx: u32, mut out: [f32]) -> i32` | 0 | 4 語: 画像数、idx のエンコード済みバイト数、mime（0 PNG / 1 JPEG）、srgb（0/1）。 |
| `bs_gltf_image_read(w: World, bytes: [u8], idx: u32, mut out: [u8]) -> i32` | 0 | idx のエンコード済み画像バイトを書く。 |
| `bs_gltf_import_tex(mut w: World, bytes: [u8], tex_ids: [u32]) -> i32` | 追加エンティティ数 | 画像ごとに登録済みテクスチャ id を割り当てて GLB を取り込む。 |
| `bs_scene_spawn_primitive(mut w: World, kind: u32, material: i32) -> i32` | エンティティ番号 | プリミティブ用メッシュを探すか作って、エンティティを追加。位置はカメラ注視点（平面は y=0）。 |
| `bs_scene_generate_material_name(mut w: World, base: [u8], mut out: [u8]) -> i32` | バイト数 | 既存名と重複しない `base`, `base 2`, `base 3` ... を返す。 |

`bs_scene_load` は 2 パスで行う。第 1 パスで構文、バージョン、容量、参照、base64 の長さ、重複キー、カメラ・ライトの種別上限を完全に検証し、第 2 パスで `World` を `bs_scene_clear` と同じ状態にしてから書き込む。第 1 パスで失敗した場合は `World` に触れない。構文・重複キー・base64 の誤りは `BS_ERR_FORMAT`、存在しないメッシュ・マテリアル・ライトを指す参照、範囲外のカメラ番号・親番号、`layer < 0` は `BS_ERR_RANGE`、形式バージョンが 1 でも 2 でもなければ `BS_ERR_VERSION`、容量超過は `BS_ERR_CAPACITY`、親を持つエンティティへのボディ指定は `BS_ERR_STATE` を返す。

`bs_scene_load` は成功時に `bs_scene_clear` と同じ内容で `World` を初期化してから読み込む（カメラプール、環境光、シミュレーション設定、一時停止、表示モードは既定値に戻る）。`cameras` が無いか空なら周回カメラ 1 台を既定値で作る。各カメラは `bs_camera_add` で追加し、`active: true` の最後のカメラをアクティブにする。`active` の指定が無ければ先頭がアクティブになる。旧形式の `camera` オブジェクトは、アクティブなカメラの周回パラメータ（target、yaw、pitch、distance、fovY、near、far、auto）として適用する。

`bs_gltf_import` はトップレベルの全キーを先に走査して各セクションの位置と件数を記録し、buffers → bufferViews → accessors → meshes → nodes → scenes の依存順に解析する（13.3.1）。ノード階層はエンティティの親子として保持する（13.3）。失敗時は追加分を巻き戻し、元のシーンを保つ。

#### 6.4.9 フレーム生成

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_frame_max_words() -> u32` | 409600 | フレームパケットの最大語数（`f32` 単位、`FRAME_MAX_WORDS`）。 |
| `bs_build_frame(w: World, width: u32, height: u32, clip_zero_to_one: u32, mut out: [f32]) -> i32` | 書き込んだ語数 | 6.5 のパケットを書く。`width` と `height` が 0 なら `BS_ERR_RANGE`。`out` が 409600 語未満なら `BS_ERR_BUFFER_TOO_SMALL`。`clip_zero_to_one` は WebGL2 で 0、Metal と OpenGL 3.3 ホストで 1。戻り値は `17280 + 32 * instance_count`。 |

#### 6.4.10 テクスチャ

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_texture_revision(w: World) -> u32` | 改訂番号 | テクスチャの登録・アップロード・削除で増える。ホストの GPU 同期と影キャッシュキーに使う。 |
| `bs_texture_count(w: World) -> u32` | 件数 | 使用中スロット数。 |
| `bs_texture_create(mut w: World, width: u32, height: u32, srgb: u32) -> i32` | id | 空きスロット（1〜63）にミップ全段を確保する。容量不足は `BS_ERR_CAPACITY`、寸法不正は `BS_ERR_RANGE`。 |
| `bs_texture_upload(mut w: World, idx: i32, level: u32, pixels: [u8]) -> i32` | 0 | level 0 の書き込みは全ミップを再生成する。level > 0 はその段のみ。 |
| `bs_texture_remove(mut w: World, idx: i32) -> i32` | 0 | スロットを解放する。 |
| `bs_texture_info(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 8 語: used, width, height, mips, srgb, arena offset, base bytes, total bytes。 |
| `bs_texture_read(w: World, idx: i32, level: u32, mut out: [u8]) -> i32` | 0 | 指定ミップの RGBA8 を書く。 |

- ミップは engine が決定的に生成する（ボックスフィルタ。sRGB マップはリニアで平均して sRGB に戻す）。ホストは GPU 側でミップを生成せず、全段をアップロードする。
- sRGB マップ（albedo / emissive）は GPU で `SRGB8_ALPHA8`（Metal は `RGBA8Unorm_sRGB`）、データマップ（metalRough / normal / occlusion）と環境キューブ・BRDF LUT は `RGBA8` リニアとしてアップロードする。

#### 6.4.11 環境・フォグ・BRDF

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_env_revision(w: World) -> u32` | 改訂番号 | 環境キューブ・アクティブ・背景・フォグの変更で増える。 |
| `bs_env_set_cube(mut w: World, slot: u32, faces: [u8], srgb: u32) -> i32` | 0 | 6 面（+X,-X,+Y,-Y,+Z,-Z の順、各 64×64 RGBA8）を設定し、プリフィルタ済みミップ 1..6 を生成する。 |
| `bs_env_set_equirect(mut w: World, slot: u32, width: u32, height: u32, pixels: [u8], srgb: u32) -> i32` | 0 | エクイレクト画像をキューブ 6 面へ変換して設定する。 |
| `bs_env_clear(mut w: World, slot: u32) -> i32` | 0 | スロットを解放する。アクティブなら解除する。 |
| `bs_env_set_active(mut w: World, idx: i32) -> i32` | 0 | -1（なし）〜1。使用済みスロットのみ指定できる。 |
| `bs_env_set_background(mut w: World, mode: u32, r: f32, g: f32, b: f32) -> i32` | 0 | 0 手続き的空、1 単色（リニア）、2 環境キューブ。 |
| `bs_env_info(w: World, slot: u32, mut out: [f32]) -> i32` | 0 | 8 語: used, size, levels, active, bg_mode, bg r, g, b。 |
| `bs_env_read(w: World, slot: u32, face: u32, level: u32, mut out: [u8]) -> i32` | 0 | 指定面・ミップの RGBA8（リニア）を書く。 |
| `bs_brdf_lut(mut w: World, mut out: [u8]) -> i32` | 0 | 64×64 RGBA8 の GGX スプリットサム LUT（R=scale, G=bias）を決定的に生成して書く。 |
| `bs_fog_set(mut w: World, mode: u32, r: f32, g: f32, b: f32, density: f32, near: f32, far: f32) -> i32` | 0 | 0 なし、1 線形、2 exp2。色はリニア、density [0,64]、near/far [0,100000]。 |

#### 6.4.12 インスタンサと LOD（M3）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_instancer_add(mut w, mesh, material, capacity) -> i32` | 番号 | 行列プールから capacity 件を確保してインスタンサを追加。プール残不足は `BS_ERR_CAPACITY`。 |
| `bs_instancer_remove / set_count / set_matrix / set_material / set_flags` | 0 | 編集。`set_count` は capacity 以下。`set_matrix` は 16 語列優先。 |
| `bs_instancer_read(w, idx, out[8])` | 0 | used, mesh, material, count, capacity, matrix_off, layer, cast。 |
| `bs_instancer_matrix(w, idx, i, out[16])` | 0 | i 番目の行列。 |
| `bs_instancer_count / bs_instancer_revision` | 数 | 件数 / 改訂番号（影キャッシュと GPU 同期キー）。 |
| `bs_cull_set_mode(mut w, mode: u32)` | 0 | CPU frustum culling（ABI 17）: 0 = off（既定、出力不変）、1 = 決定的 Gribb-Hartmann frustum cull＋バッチインスタンスの compaction（mesh AABB × 行列の保守的包围球テスト）。mode > 1 は `BS_ERR_RANGE`。culling は engine 側で実行するため全ホストが同一の compacted frame を消費する（structural parity）。extras セクションが可視インスタンスをマークする。 |
| `bs_cull_stats(w, mut out: [f32])` | 0 | 3 語: mode、直近 `build_frame` の可視件数、cull 件数。 |
| `bs_lod_add() -> i32` | 番号 | LOD セットを追加。 |
| `bs_lod_set_level(set, level, mesh, dist)` | 0 | レベルのメッシュと距離閾値。 |
| `bs_lod_read / remove / count` | - | 読取 / 削除 / 件数。 |
| `bs_entity_set_lod(ent, set)` / `bs_entity_lod(ent)` | 0 / 番号 | エンティティへ LOD セットを割当（-1 で解除）。 |

- `build_frame` はアクティブカメラの eye からエンティティ位置までの距離で LOD メッシュを選び、インスタンス word 17 に書く。影は word 20 に最上位 LOD（レベル 0）のメッシュを書く。
- フレームのバッチ記述子は 5 語（mesh, material, count, matrix_off, cast）。行列は 16 語×count をバッチ行列セクションへ連続配置する。ホストは 1 インスタンサにつき 1 ドロー（`drawElementsInstanced` / `drawIndexedPrimitives:instanceCount:` / `glDrawElementsInstanced`）。

#### 6.4.13 スプライト / ポイント / ライン（M3）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_sprite_add(pos[3], size, rot, color[4], tex) -> i32` | 番号 | カメラ向きビルボード。 |
| `bs_sprite_set / remove / read / count` | - | 編集 / 削除 / 読取（10 語）/ 件数。 |
| `bs_point_add(pos[3], size, color[4]) -> i32` | 番号 | サイズ減衰ポイント。 |
| `bs_point_set / remove / read / count` | - | 編集 / 削除 / 読取（8 語）/ 件数。 |
| `bs_line_set(pos[3n], col[n], n)` | 0 | ラインセグメント頂点を置換（n は偶数、8192 以下）。色は RGBA8 パック u32。 |
| `bs_line_clear / count` | - | 消去 / 頂点数。 |

- スプライト / ポイント / パーティクルは透明パスに統合し、深度書き込みなし・ブレンドあり。ピック対象外。
- ポイント色とライン色は RGBA8 を u32 にパックし、フレームでは f32 ビットキャストで運ぶ。シェーダーは uint 属性（Metal は `[[flat]]`）で受け取りビット展開する（NaN 正規化を避ける）。
- ポイントサイズは `size * (height / (2 * tan(fov/2))) / dist` を [1, 64] にクランプ。GL は `GL_PROGRAM_POINT_SIZE` を有効化する。

#### 6.4.14 パーティクル（M3）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_particle_clear / seed(seed)` | 0 | 全消去 / xorshift シード（0 不可）。 |
| `bs_particle_emit(count, pos[3], spread, speed, life, size, color[4]) -> i32` | 発生数 |  burst 発生。 |
| `bs_particle_set_sim(gravity[3], drag)` | 0 | 重力と抵抗。 |
| `bs_particle_set_emitter(rate, pos, spread, speed, life, size, color, tex)` | 0 | 連続エミッタ（rate/秒）。 |
| `bs_particle_read(idx, out[10]) / count` | - | pos3, size, color4, life_frac / 生存数。 |

- シミュレーションは `physics_step` / `physics_step_once` の固定ステップ内で進む（`paused` と `time_scale` の影響を受ける）。決定論的 xorshift。
- フレームではポイントセクションにユーザ point の後ろへ続けて書く（寿命比率でサイズとアルファを減衰）。影なし。

#### 6.4.15 レンダーターゲットとポスト（M3）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_rendertarget_add(width, height, samples) -> i32` | 番号 | RGBA8 + D24S8。samples は 1/2/4。 |
| `bs_rendertarget_remove / info / count` | - | 削除 / 読取（8 語）/ 件数。 |
| `bs_camera_set_target(cam, rt)` / `bs_camera_target(cam)` | 0 / 番号 | カメラ→RT バインド（-1 で既定）。 |
| `bs_post_clear / add(kind, mode, params[6]) / read / count / revision` | - | ポスト段。kind 0 tonemap（mode 0 ACES / 1 Reinhard / 2 Linear / 3 None）、1 bloom、2 fxaa、3 vignette。 |

- ポスト無効時は既存の直接描画パスを維持（4 表示モードのパリティを保つ）。ポスト有効時はシーンをリニアでオフスクリーンに描き、フルスクリーンパスで合成する（`u_linear_out`）。
- オフスクリーン / パリティ出力は MSAA なし RGBA8 + D24S8 で同一経路。MSAA は Web / Metal の既定パスのみ。HDR 浮動小数点 RT は M6+。

#### 6.4.16 アニメーションクリップとミキサー（M4）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_anim_clip_add(mut w, kind: u32, interp: u32, target: i32, keys: [f32], count: u32) -> i32` | クリップ番号 | keys は昇順。kind 0 = TRS（pos3 + 一様スケール）、1 = モーフ重み 0..7（8 ウェイト、ABI 17）、2 = 回転 quat、3 = 非一様スケール（scale3、ABI 17）。interp 0 = STEP、1 = LINEAR、2 = CUBICSPLINE（Hermite、M8）。key layout: TRS / ROT / scale = (time, v0..v3) × count 5 語/key（CUBIC 13 語/key = time, in0..3, val0..3, out0..3）、morph = (time, v0..v7) × count 9 語/key（CUBIC 25 語/key = time, in0..7, val0..7, out0..7）。NaN・非昇順は `BS_ERR_RANGE`、容量超過は `BS_ERR_CAPACITY`。 |
| `bs_anim_clip_remove / info / keys / count` | — | 削除は参照プレイヤーも停止する。info は 6 語（used, kind, interp, target, key_count, key_off）。 |
| `bs_anim_play(mut w, clip: i32, loop_on: u32) -> i32` | プレイヤー番号 | 再生開始。loop_on != 0 でループ。 |
| `bs_anim_stop / pause / set_time / set_speed / set_loop` | 0 | ミキサー操作。set_time は 0 以上。 |
| `bs_anim_crossfade(mut w, player: i32, clip_b: i32, weight: f32) -> i32` | 0 | 2 クリップの重みブレンド（weight は 0..1 にクランプ）。 |
| `bs_anim_clip_set_additive(mut w, clip: i32, flag: u32) -> i32` | 0 | クリップを加算モードにする（ABI 17）。クロスフェードの clip_b に加算クリップを指定すると、t=0 の基準サンプルからの差分を weight 倍して主クリップへ加算する。回転は差分クォータニオンを slerp で適用する。 |
| `bs_anim_blend_set(mut w, player: i32, clips: [i32], weights: [f32], n: u32) -> i32` | 0 | 最大 4 の N クリップ加重ブレンドスタック（ABI 17）。n > 0 の間はその player の 2 クリップクロスフェード経路を置き換える。各クリップを player の現在時刻でサンプルし、sum(weight_i * sample_i) / sum(weight_i) で合成、回転は結果を正規化する。clips は player の主クリップと同 kind であることが前提。n = 0 で従来（legacy）のクロスフェードに戻る。player / clip の不正、n > 4、NaN 重みは `BS_ERR_RANGE`、clips / weights が n 要素未満は `BS_ERR_BUFFER_TOO_SMALL`。 |
| `bs_anim_player_info / count` | — | info は 8 語（used, clip, clip_b, weight, time, speed, loop, playing）。 |
| `bs_anim_update(mut w, dt: f32)` | — | ホストが毎フレーム呼ぶ。プレイヤー時刻を進め、ターゲットのローカル TRS・非一様スケール・モーフ重み 0..7 へサンプリングする。剛体付きエンティティは対象外（§2）。`build_frame` はサンプリング済みのローカル値からワールド行列を計算する。 |
| `bs_anim_revision(w) -> u32` | 改訂番号 | クリップ / プレイヤー / サンプリング変更で増える。影キャッシュキーに含める。 |

#### 6.4.17 スキニング（M4）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_skin_add(mut w, mesh: i32, joint_count: u32) -> i32` | スキン番号 | 1 メッシュ 1 スキン。joint_count は 1〜64。 |
| `bs_skin_set_joint(mut w, skin, j: u32, parent: i32, entity: i32, ibm: [f32]) -> i32` | 0 | parent はスキン内ジョイント番号（-1 = ルート）、entity はジョイントのエンティティ、ibm は逆バインド行列 16 語（列優先）。 |
| `bs_skin_info / joint_read / count / remove` | — | joint_read は 18 語（parent, entity, ibm16）。 |
| `bs_skin_palette(w, skin, mut out: [f32]) -> i32` | 0 | jointWorld × inverseBind を count×16 語で返す。ホストは RGBA32F テクスチャ（ジョイントあたり 4 テクセル）としてアップロードする。 |
| `bs_mesh_set_skin_attrs(mut w, mesh, joints: [u16], weights: [f32]) -> i32` | 0 | 頂点あたり joints u16×4 + weights f32×4。別プールに保持し `Vtx` 64B は維持。 |
| `bs_mesh_skin_read / bs_mesh_skin` | — | 属性読取とメッシュのスキン番号（無しは -1）。 |
| `bs_skin_revision(w) -> u32` | 改訂番号 | スキン / ジョイント / 属性変更で増える。 |

#### 6.4.18 モーフターゲット（M4）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_morph_add(mut w, mesh: i32, vcount: u32, deltas: [f32]) -> i32` | ターゲット番号 | deltas は (pos3, normal3) × vcount の加算デルタ。メッシュあたり 8、合計 128、プール 65536 頂点。 |
| `bs_morph_info / read / count` | — | info は 4 語（used, mesh, vcount, delta_off）。 |
| `bs_mesh_morph_count / bs_mesh_morph_target` | 件数 / 番号 | メッシュのモーフセット参照（インスタンス word 23）。 |
| `bs_entity_set_morph_weights / bs_entity_morph_weights` | 0 / — | エンティティごと 8 f32（0..1 にクランプ）。 |
| `bs_morph_revision(w) -> u32` | 改訂番号 | モーフ / 重み変更で増える。 |

#### 6.4.19 glTF 2.0 完全版（M5）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_gltf_import_ext(mut w, bytes: [u8], ext: [u8], ext_offs: [u32], ext_lens: [u32], ext_n: u32, tex_ids: [u32]) -> i32` | 追加エンティティ数 | `.glb` と `.gltf`（JSON のみ）の両方を受け付ける。外部 uri バッファはホスト供給の `ext` 表（buffer 索引順）から複製、`data:` uri バッファはエンジンが base64 復号。合計 `MAX_GLTF_DATA_BYTES` 超過は `BS_ERR_CAPACITY`。 |
| `bs_texture_set_sampler(mut w, idx, wrap_s, wrap_t, mag, min) -> i32` | 0 | wrap 0=repeat 1=clamp 2=mirror、mag 0=nearest 1=linear、min 0..5（nearest / linear / nearest_mip_nearest / linear_mip_nearest / nearest_mip_linear / linear_mip_linear）。 |
| `bs_texture_sampler_info(w, idx, mut out: [f32]) -> i32` | 0 | 4 語（wrap_s, wrap_t, mag, min）。 |

- アクセサ: sparse（indices / values の bufferView と componentType）、normalized（5120/5121/5122/5123 を 127/255/32767/65535 で除算）、符号付き 5120/5122 に対応。
- サンプラー: `samplers` の magFilter / minFilter / wrapS / wrapT を上記コードへ写像し、テクスチャ作成時にエンジンへ反映。ホストは GPU サンプリング状態へ適用する（§11.18）。
- `KHR_texture_transform`: offset / scale をマテリアル spec 24..27 へ。rotation != 0 は `BS_ERR_UNSUPPORTED`。
- `KHR_lights_punctual`: directional / point / spot をエンジンライトへ（ノードのワールド行列から位置・方向、spot は cone 角を cos へ変換、range 未指定は 100）。
- `cameras`: perspective / orthographic をカメラプールへ追加（yfov / znear / zfar / ymag×2）。アクティブカメラは変更しない。
- `EXT_meshopt_compression`: ホスト側デコーダ（native/meshopt_decode、vendored meshoptimizer MIT）が復号し `bs_gltf_decoded_view` でエンジンへ渡す。Web は dist/meshopt_decode.wasm、ネイティブはリンク済みオブジェクト。ATTRIBUTES（none/oct/quaternion/exp）と INDICES に対応。デコーダ不在時は `BS_ERR_UNSUPPORTED`。
- glTF `rotation` チャンネル: quaternion トラック（clip kind 2、LINEAR は slerp）に対応。
- 未対応: `KHR_draco_mesh_compression` / `KHR_texture_basisu` / CUBICSPLINE / `KHR_texture_transform` rotation / 運動学的ボディは `BS_ERR_UNSUPPORTED` または未実装（M6 後半）。

#### 6.4.20 ローダー（M5）

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_obj_import(mut w, obj: [u8], mtl: [u8], tex_ids: [u32]) -> i32` | 追加エンティティ数 | v/vt/vn/f（多角形はファン）、g/o/usemtl で分割。MTL の Kd/Ns/d/map_Kd をマテリアルへ（map_Kd は tex_ids を出現順に使用）。 |
| `bs_stl_import(mut w, bytes: [u8]) -> i32` | 追加エンティティ数 | ASCII / バイナリ自動判定。ファセット法線を使用。 |
| `bs_ply_import(mut w, bytes: [u8]) -> i32` | 追加エンティティ数 | ascii / binary_little_endian / binary_big_endian。位置・法線・色・face リスト。 |

パーサは `engine/loaders.blood`（§17.2.4）。スタック上限対策の固定上限（OBJ 頂点参照 8192 等）超過は `BS_ERR_CAPACITY`。

### 6.5 フレームパケット

ワードはすべて 32 ビットの `f32`。整数も正確に表せる値として格納する。パケットバージョンは 5。セクションは固定オフセットに置く。

| セクション | 開始語 | 1 件の語数 | 最大件数 | 内容 |
| --- | --- | --- | --- | --- |
| ヘッダ | 0 | 128 | 1 | 6.5.1 |
| ライト | 128（`FRAME_LIGHT_OFFSET`） | 24 | 32 | 6.5.2 |
| マテリアル | 896（`FRAME_MATERIAL_OFFSET`） | 32 | 256 | 6.5.3 |
| インスタンス | 9088（`FRAME_INSTANCE_OFFSET`） | 32 | 1024 | 6.5.4 |
| 影 | 41856（`FRAME_SHADOW_OFFSET`） | 24 | 2 | 6.5.5 |

- 最大語数は `FRAME_MAX_WORDS` = 409600。
- 書き込みのたびにヘッダ 128 語（0..127）を 0 で初期化し、以下に挙げる語だけを書く。セクション内の未使用スロットの語は書かない。
- ホストはセクションテーブル（96..127）の offset と count を使って各セクションを読む。件数 0 のセクションは存在しないものとして扱う。

#### 6.5.1 ヘッダ

| 語 | 内容 |
| --- | --- |
| 0 | パケットバージョン（5） |
| 1 | instance_count |
| 2 | light_count（カメラのレイヤーで絞った後の発行数） |
| 3 | shadow_count（0〜2） |
| 4 | width |
| 5 | height |
| 6 | time（シェーダーのアニメーション時刻） |
| 7 | view_mode（0〜3） |
| 8..10 | camera_pos xyz（アクティブなカメラの視点） |
| 11..13 | ambient_sky r, g, b |
| 14..16 | ambient_ground r, g, b |
| 17 | ambient_intensity |
| 18..20 | fog_color r, g, b（リニア） |
| 21 | fog_density |
| 22 | fog_near |
| 23 | fog_far |
| 24 | 予約。0 |
| 25 | bg_mode（0 手続き的、1 単色、2 環境キューブ） |
| 26..28 | bg_color r, g, b（リニア） |
| 29..31 | 予約。0 |
| 32..47 | view_proj（16 語、列優先。アクティブなカメラのビュー射影行列） |
| 48..79 | 予約。0 |
| 80 | opaque_count（不透明インスタンス数） |
| 81 | transparent_count（半透明インスタンス数） |
| 82 | shadow_count（ミラー） |
| 83 | exposure（1） |
| 84 | env_map: アクティブな環境スロット + 1（0 = なし） |
| 85 | fog_mode（0〜2） |
| 86 | bg_mode（ミラー） |
| 87..95 | 予約。0 |
| 96..127 | セクションテーブル（16 組の offset, count。下表） |

セクションテーブル:

| 語 | 内容 |
| --- | --- |
| 96 / 97 | ライト: offset 128、count light_count |
| 98 / 99 | マテリアル: offset 896、count `mat_count`（≤ 256） |
| 100 / 101 | インスタンス: offset 9088、count instance_count |
| 102 / 103 | 影: offset 41856、count shadow_count |
| 104 / 105 | バッチ記述子: offset 50560、count instancer 数 |
| 106 / 107 | バッチ行列: offset 131072（tail）、count 総インスタンス数（上限 16384） |
| 108 / 109 | スプライト: offset 67280、count |
| 110 / 111 | ポイント: offset 77520、count（ユーザ point + パーティクル） |
| 112 / 113 | ライン: offset 98000、count 頂点数 |
| 114 / 115 | レンダーターゲット: offset 130768、count |
| 116 / 117 | ポスト: offset 130800、count 段数 |
| 118 / 119 | カメラ→RT: offset 130864、count 8 |
| 120 / 121 | LightProbe SH9: offset 130880、probe active 時 count 28（inactive 時 0。M11） |
| 122 / 123 | per-instance extras: offset 50896、count バッチインスタンス数（LOD/cull-visible/layer をパック。ABI 17 ではゼロ予約、culling pass が充填） |
| 124 / 125 | indirect draw command: offset 393216、count（8 語×64。ABI 17 ではゼロ予約、indirect 描画接続まで count 0） |
| 126 / 127 | 予約。0 |

`view_proj` は 10.1 の行列。周回・透視カメラは `perspective_rh_no`（`clip_zero_to_one == 0`）または `perspective_rh_zo`（`1`）、正射カメラは `orthographic_rh_no/zo(-half_w, half_w, -half_h, half_h, near, far)`、`half_h = ortho_h * 0.5`、`half_w = half_h * aspect`。アスペクト比は `width / height`。

#### 6.5.2 ライト（各 24 語、128 語目から）

アクティブなライトをスロット順に並べ、`(light_layer & カメラのレイヤーマスク) != 0` のものだけを最大 32 灯書く（ライトのレイヤーが 0 なら `LAYER_ALL` として扱う）。intensity はパルス反映後の現在値。

| 相対語 | 内容 |
| --- | --- |
| 0 | kind（0 指向性、1 点光源、2 スポット、3 半球） |
| 1 | shadow flag（影スロットを得たライトは 1、それ以外 0） |
| 2 | layer（照合したレイヤーマスク） |
| 3..5 | 点光源・スポット: 位置 xyz。指向性・半球: 0。 |
| 6..8 | 指向性: 光源へ向かう単位方向。スポット: 照射方向（単位）。半球: 地面色 r, g, b。点光源: 0。 |
| 9..11 | 色 r, g, b（半球は天空色） |
| 12 | intensity（パルス反映後の現在値） |
| 13 | range（点光源・スポット。それ以外 0） |
| 14 | innerCos（スポット。それ以外 0） |
| 15 | outerCos（スポット。それ以外 0） |
| 16 | 影スロット番号（0〜3）。影を落とさないライトは -1。 |
| 17..23 | 予約。0 |

#### 6.5.3 マテリアル（各 32 語、896 語目から）

`mat_count`（最大 256）件をマテリアル番号順に書く。内容は 6.4.5 の 32 語 spec と同じ（正規化済み）。

| 相対語 | 内容 |
| --- | --- |
| 0..14 | kind / base_color / metallic / roughness / emissive / emissiveStrength / params |
| 15 | flags |
| 16..20 | マップのテクスチャ id（albedo, metalRough, normal, occlusion, emissive） |
| 21 | alphaCutoff |
| 22 | normalScale |
| 23 | occlusionStrength |
| 24..27 | uvTransform |
| 28..31 | 予約。0 |

#### 6.5.4 インスタンス（各 32 語、9088 語目から）

アクティブかつ `visible != 0` かつ `has_mesh != 0` で `(entity_layer & カメラのレイヤーマスク) != 0` のエンティティを最大 1024 件書く。Group は含まれない。順序は不透明（BLEND フラグなし）をエンティティ昇順の元順で先に、半透明（BLEND フラグあり）を視線深度 `dot(pos - eye, forward)` の降順（同値はエンティティ昇順）で後に並べる。ヘッダ 80/81 がそれぞれの件数。

| 相対語 | 内容 |
| --- | --- |
| 0..15 | model（16 語、列優先）。ルートから自分までのローカル行列の積。 |
| 16 | material 番号 |
| 17 | mesh 番号 |
| 18 | layer（エンティティのレイヤーマスク） |
| 19 | cast_shadow（0/1） |
| 20 | shadow_mesh（影パスで使うメッシュ。LOD は最上位レベル） |
| 21 | skin + 1（スキン無しは 0） |
| 22 | entity 番号（モーフ重みの参照元） |
| 23 | morph mesh + 1（モーフセット参照。モーフ無しは 0） |
| 24..27 | 予約。1.0 を書く。 |
| 28..31 | 予約。0 |

#### 6.5.5 影（各 24 語、41856 語目から）

発行順に、`cast_shadow` フラグが立ち、種別が指向性（0）・点光源（1）・スポット（2）のライトへ最大 4 スロット（`MAX_SHADOWS`）割り当てる。スロット番号はライトセクションの相対語 16 とヘッダの shadow_count に反映される。

| 相対語 | 内容 |
| --- | --- |
| 0 | 発行ライト番号（ライトセクション内の 0 始まりのインデックス） |
| 1 | texel_x（1/2048） |
| 2 | texel_y（1/2048） |
| 3 | normal_bias（0.02 m） |
| 4 | depth_bias（0.0015、深度 [0, 1] 基準） |
| 5..7 | 予約。0 |
| 8..23 | shadow_view_proj（16 語、列優先） |

影行列の作り方:

- 指向性: `d` は光源へ向かう単位方向。焦点は (0, 0.5, 0)、光源位置は `focus + d * 30`。注視点は焦点。アップは `|d.x| < 0.0001` かつ `|d.z| < 0.0001` のとき (0, 0, 1)、それ以外 (0, 1, 0)。`look_at_rh(light_pos, focus, up)` と `orthographic_rh_zo/no(-18, 18, -18, 18, 1, 70)` の積。
- スポット: 位置 `p`、照射方向 `d`（零なら (0, -1, 0)）、注視点 `p + d * 10`。アップは `|d.y| > 0.999` のとき (0, 0, 1)、それ以外 (0, 1, 0)。range は 0.2 未満なら 0.2、outer コサインは [0.001, 1] にクランプし、`fov = 2 * acos(outer)`、`perspective_rh_zo/no(fov, 1.0, 0.1, range)` と `look_at_rh(p, target, up)` の積。

`clip_zero_to_one` に従い、0 のとき `no`（-1..1）、1 のとき `zo`（0..1）を使う。

### 6.6 頂点レイアウト

`bs_mesh_read` の `vout` に書かれる 1 頂点は 64 バイトで、リトルエンディアンの `f32` 16 個。

| バイト | 内容 |
| --- | --- |
| 0..11 | position x, y, z |
| 12..23 | normal x, y, z（正規化済み） |
| 24..31 | uv u, v |
| 32..47 | tangent x, y, z, w（w はミラー符号 ±1。UV から決定的に生成） |
| 48..63 | color r, g, b, a（リニア。既定 1,1,1,1） |

インデックスはリトルエンディアンの `u32`。プリミティブ生成メッシュは tangent と color を常に埋める。glTF 取り込みは TANGENT / COLOR_0 があればそれを使い、なければ生成する。

## 7. ショーケース

### 7.1 構成

| 種別 | 件数 | 内容 |
| --- | --- | --- |
| 床 | 1 | 平面メッシュ、スケール (25, 1, 25)、マテリアル `floor`、静的平面ボディ、影を落とさない。 |
| 壁 | 4 | 直方体メッシュ、x=±12.2 と z=±12.2、高さ 1.2、厚さ 0.4、長さ 24.8。静的ボックスボディ。マテリアル `wall`。 |
| パドル | 2 | x=±5.2、y=1.0、z=0。スケール (0.5, 2.0, 6.0)。キネマティックボックス。角速度 (0, ±0.55, 0)。マテリアル `brass`。 |
| 球 | 20 | 半径 0.35〜0.60、質量 0.8〜1.6。動的球。初期高さ 3.0〜7.0。マテリアルは `copper`、`chrome`、`ivory`、`teal`、`vermilion` を巡回。 |
| 立方体 | 4 | 一辺 0.55〜0.75、質量 1.0〜1.8。動的ボックス。初期高さ 4.0〜7.5。マテリアルは `terracotta`、`slate`。 |
| プラズマ球 | 1 | 球メッシュ、スケール 1.6（半径 0.8）、位置 (0, 2.6, 0)、マテリアル `plasma`、ボディなし、影を落とさない。 |
| リング | 2 | トーラス（中心半径 1.35、管半径 0.045）、位置 (0, 2.6, 0)。姿勢 1 は `Quat.from_axis_angle(Z, 20°) * Quat.from_axis_angle(X, 70°)`、姿勢 2 は `Quat.from_axis_angle(Y, 30°) * Quat.from_axis_angle(X, -55°)`（右の回転を先に適用）。マテリアル `gold_ring`、ボディなし、影なし。 |

- ボールと立方体の初期位置は、`showcase.blood` に固定の表として持ち、乱数を使わない。x は -4.2〜4.2、z は -2.4〜2.4 に格子状に置き、行ごとに高さを変える。
- パドルは左が +Y 軸まわりに +0.55 rad/s、右が -0.55 rad/s。
- 床と壁は表示・影の投射の設定を明示し、床は `cast_shadow = 0`、壁は `cast_shadow = 1`。
- プラズマ球の位置に点光源を 1 灯置く。色 (0.35, 0.85, 1.0)、基準強度 5.0、範囲 14.0、影なし。
- 指向性キーライト: 光源へ向かう方向を正規化した (-0.45, 0.80, 0.40)、色 (1.0, 0.94, 0.86)、強度 3.2、影あり。
- パルス: 有効、対象はプラズマ球の点光源、基準強度 5.0、深さ 0.35、速度 2.8 rad/s。
- 環境光: 上半球 (0.055, 0.070, 0.100)、下半球 (0.020, 0.018, 0.015)、強度 1.0。
- 重力 (0, -12, 0)、タイムスケール 1.0、反発スケール 1.0、時刻 0、一時停止なし、表示モード 0。
- カメラ: target (0, 1.6, 0)、yaw 0.65、pitch 0.42、distance 13.5、fovY 0.785398、near 0.1、far 120、auto 1。

### 7.2 マテリアル初期値

リニア RGB。組み込み定義と `materials/*.bmat` は同じ値にする。

| 名前 | kind | baseColor (r,g,b,a) | metallic | roughness | emissive (r,g,b) | emissiveStrength | params |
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

- 数値は初期の視覚調整値。実装中に調整してよいが、`engine/showcase.blood` の値と `materials/*.bmat` の値は常に一致させる。
- 球の反発係数は 0.55、立方体は 0.30。摩擦は球 0.35、立方体 0.50。線形減衰 0.02、角減衰 0.05。

## 8. メッシュ生成

- 頂点法線は正規化済み。UV は u が経度・幅方向、v が緯度・高さ方向で [0,1]。
- 平面: 頂点 (-0.5,0,-0.5)、(0.5,0,-0.5)、(-0.5,0,0.5)、(0.5,0,0.5) の順に並べ、向きは両面描画を前提とする。法線 (0,1,0)。UV は (0,0)、(1,0)、(0,1)、(1,1)。
- 直方体: 6 面それぞれ独立した 4 頂点。法線は面法線。UV は面内 0〜1。
- 球: 緯度 `theta = pi * i / 20`（i=0..20）、経度 `phi = 2*pi * j / 32`（j=0..32）。位置 `(0.5*sin(theta)*cos(phi), 0.5*cos(theta), 0.5*sin(theta)*sin(phi))`、法線は位置の正規化、UV `(j/32, i/20)`。インデックスは各四角形を 2 三角形に分ける。極では退化三角形を作らず、同じ極頂点を共有する。
- トーラス: 大円 `theta = 2*pi * i / 48`（i=0..48）、管 `phi = 2*pi * j / 20`（j=0..20）。位置 `((R + r*cos(phi))*cos(theta), r*sin(phi), (R + r*cos(phi))*sin(theta))`、法線 `(cos(phi)*cos(theta), sin(phi), cos(phi)*sin(theta))`、UV `(i/48, j/20)`。
- 境界: 生成した全頂点から AABB を計算して `Mesh` に保存する。球の境界は ±0.5、トーラスの境界は ±(R+r)。
- 容量不足は `BS_ERR_CAPACITY` を返し、部分的な書き込みを残さない。

## 9. 物理

### 9.1 ステップ手順

固定ステップ `H = 1/120` 秒。1 サブステップは次の順で行う。

1. キネマティックボディの姿勢を角速度で進める。`q = normalize(integrate(q, omega, H))`。
2. 動的で起きているボディに重力を加え、速度と角速度を減衰させる。`v *= 1 / (1 + linear_damping * H)`、`omega *= 1 / (1 + angular_damping * H)`。
3. 候補ペアを列挙する。i < j の全組み合わせのうち、両方がアクティブで、両方が静的でなく、両方がキネマティックでなく、少なくとも一方が動的であるペアを順に処理する。
4. 衝突検出とマニフォールド生成を行う。スリープ中の動的ボディに、動いている相手やキネマティックから有効な接触が生じたら起こす。
5. 速度反復を 8 回行う。接触ごとに法線 1 方向と接線 2 方向の累積インパルスを求め、反発とクーロン摩擦を適用する。
6. 速度を積分して姿勢を更新する。位置は `p += v * H`。姿勢は `q = normalize(integrate(q, omega, H))`。
7. 位置補正を 2 回行う。めり込み `pen > slop` の接触だけ、`percent * (pen - slop)` を逆質量の比で押し戻す。`slop = 0.005`、`percent = 0.4`。
8. スリープ判定を更新する。
9. 全ボディの姿勢を対応エンティティへ書き戻す。
10. 時刻を `H` 進め、パルス設定に従って対象点光源の強度を更新する。

`bs_physics_step` は `dt` を [0, 0.05] にクランプし、`accumulator += dt * time_scale` とする。`accumulator >= H` の間、最大 6 回サブステップを実行する。6 回実行後も `accumulator >= H` なら、遅れを捨てて `accumulator = 0` にする。`time_scale` が 0 のときはサブステップを実行しない。

### 9.2 形状と質量

| 形状 | パラメータ | 慣性テンソル（動的） |
| --- | --- | --- |
| sphere | 半径 r | `I = (2/5) m r^2`（等方） |
| box | 半長 hx, hy, hz | `Ix = (1/12) m (4hy^2 + 4hz^2)`、`Iy = (1/12) m (4hx^2 + 4hz^2)`、`Iz = (1/12) m (4hx^2 + 4hy^2)` |
| plane | 法線 n、位置 p | 静的のみ（動的不可、`BS_ERR_RANGE`） |

- 静的ボディは逆質量 0、逆慣性 0。キネマティックボディも逆質量 0、逆慣性 0 で、速度は `v = omega × r` で接触点に与える。
- 動的ボディの逆質量は `1/m`、ワールド逆慣性は `R * diag(invInertiaLocal) * R^T`。
- 反発係数の合成は `e = clamp(max(eA, eB) * restitution_scale, 0, 1)`。
- 摩擦係数の合成は `mu = sqrt(frictionA * frictionB)`。

### 9.3 衝突検出

接触点は「位置・A から B へ向かう単位法線・めり込み量」で表す。A を i、B を j とする。法線は A から B へ向く。平面が A のときは平面法線、平面が B のときは負の平面法線になる。主語が A の形状と B の形状の順はペアの (i, j) に対応する。

| ペア | 手法 |
| --- | --- |
| 球と球 | 中心差と半径和。中心が一致する場合は法線 (0,1,0) とする。接触点 1 点。 |
| 球と OBB | 球中心を OBB のローカルへ変換し、各軸にクランプした最近点を求める。中心が箱の内側にある場合は最小めり込みの面へ押し出す。接触点 1 点。 |
| 球と平面 | 平面法線と球中心の距離。めり込みが半径未満なら接触。接触点は球表面。 |
| OBB と平面 | 8 頂点のうち負の側にあるものを接触点とし、最大 4 点（平面からの深さ順に上位 4 点）を使う。法線は平面法線。 |
| OBB と OBB | 分離軸判定 15 軸（A の面 3、B の面 3、辺の外積 9）。分離があれば接触なし。最大分離軸が面軸なら参照面と入射面を選び、入射面の多角形を参照面の側面 4 枚でクリッピングして最大 4 点を作る。最大分離軸が辺軸なら最近接辺の 1 点を使う。めり込みは 0 以上にクランプする。 |

- 数値誤差対策として、分離軸判定の許容値は 1e-5、正規化前の外積軸の長さが 1e-6 未満なら辺軸を飛ばす。
- 接触点はサブステップごとに 1 回計算し、速度反復中は固定する。

### 9.4 ソルバ

各接触について、接触点の位置での相対速度を求める。

- `rA = contact - pA`、`rB = contact - pB`。
- `vA = vA + omegaA × rA`、`vB = vB + omegaB × rB`（キネマティックの `v` と `omega` も含む）。
- 法線方向の有効質量は `1 / (invMassA + invMassB + n · ((IA^-1 (rA × n)) × rA + (IB^-1 (rB × n)) × rB))`。逆質量と逆慣性がすべて 0 なら接触を無視する。
- 接線基底 `t1`、`t2` を法線から作る。法線が (0,1,0) に近い場合は基準軸 (1,0,0)、それ以外は (0,1,0) を使って直交化する。
- 反発の目標は、接触ごとに 1 回だけ初期法線速度 `vn0` から求める。`vn0 < -1.0` なら `bias = -e * vn0`、そうでなければ `bias = 0`。
- 反復では `vn = dot(vB - vA, n)` を求め、`lambda = -(vn - bias) / effMassN` を計算し、`accumN = max(accumN + lambda, 0)` となるよう差分インパルスを適用する。
- 摩擦は `jt = -dot(vB - vA, t) / effMassT` を 2 接線方向について計算し、`|accumT| <= mu * accumN` にクランプして差分を適用する。接線方向の有効質量は法線と同じ式で `n` を `t1`、`t2` に置き換える。
- 反発の速度しきい値は `1.0 m/s`。

### 9.5 スリープ

- 動的ボディは、速度二乗が `0.0025` 未満、角速度二乗が `0.0225` 未満の状態が `0.6` 秒続くとスリープする。速度と角速度を 0 にする。
- スリープ中のボディは重力積分とソルバから外す。接触生成は行い、動いている相手との接触で起こす。
- 起こす条件: `bs_entity_set_transform`、重力変更、反発スケール変更、ボディ置換、接触相手が起きていて相対速度が 0.05 m/s を超える場合。
- 接触で起きたボディと同じ接触グラフでつながるスリープ中の動的ボディも連鎖して起こす。連鎖は固定配列の幅優先で行い、順序は接触ペアの生成順に従う。

### 9.6 リセット

`bs_physics_reset` は、各アクティブボディの姿勢を初期姿勢へ、動的ボディの線形速度を 0、角速度を「ボディ作成時の角速度」へ戻し、スリープとタイマーを解除する。キネマティックの角速度は作成時の値を維持する。エンティティのトランスフォームを同期し、`accumulator = 0`、`time = 0`、パルス光の強度を基準値へ戻す。

### 9.7 決定性

- 乱数、ハッシュ表の順序、並列実行を使わない。
- ペアは (i, j) の昇順、接触はペア順、接触点は生成順、ソルバ反復は接触順で処理する。
- 固定ステップの回数が同じなら、同じ初期状態から同じ浮動小数点演算列をたどる。
- テストは、同一プロセス内で同じシーンを 2 回構築し、同じステップ数を実行した後の全ボディ状態がビット単位で一致することを確認する。

## 10. カメラとフレーム生成

### 10.1 カメラ行列

- カメラは最大 8 台のプールで管理し、`active` の 1 台が描画と入力操作の対象になる。種類は 0（オービット）、1（透視投影）、2（正射影）の 3 種。
- カメラ位置 `eye` と注視点 `target`:
  - オービット: `eye = target + distance * (sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch))`。`target`、`yaw`、`pitch`、`distance` を使う。
  - 透視投影・正射影: `eye = pos`、注視点は `target`（`bs_camera_set_transform` で設定した値）。
- 視線方向 `forward = normalize(target - eye)`。
- ビュー行列は `look_at_rh(eye, target, up)`。`up` は通常 `(0,1,0)`、`|forward.y| > 0.999` のときは `(0,0,-1)`。
- 射影行列は `aspect = width / height` とし、`clip_zero_to_one`（§6.4.9）が 0 なら RH no（-1..1）、1 なら RH zo（0..1）を使う。
  - オービット・透視投影: `perspective_rh_no/zo(fovY, aspect, near, far)`。
  - 正射影: `half_h = ortho_h * 0.5`、`half_w = half_h * aspect` として `orthographic_rh_no/zo(-half_w, half_w, -half_h, half_h, near, far)`。
- ビュー射影行列 `view_proj = projection * view` をフレームヘッダの `[32..47]` に書く（§6.5.1）。
- アクティブカメラのレイヤーマスク `camera_layers` に対し `(layer & camera_layers) == 0` のライトとインスタンスはフレームパケットに含めない（§6.5.2、§6.5.4）。同じマスクは `bs_pick` の対象判定にも使う（§10.2）。
- 影の行列はシャドウセクションにライトの種類ごとに書く（式は §6.5.5）。指向性ライトとスポットライトの最大 2 灯が対象で、カメラには依存しない。
- 影を落とすライトがないフレームでは `shadow_count = 0` になり、シェーダーは影を 1（光）として扱う。

### 10.2 ピッキング

- ピッキングは `bs_raycast` と `bs_pick`（§6.4.3）の三角形交差で行う。軸平行境界箱やスラブ法は使わない。
- `bs_raycast(origin, dir, max_dist, layer_mask, out)`:
  - 原点 `origin`、方向 `dir` を正規化し、長さの 2 乗が `1e-12` 未満なら `BS_ERR_RANGE`。
  - アクティブで表示中（`visible != 0`）かつメッシュを持ち、`(entity_layer & layer_mask) != 0` の全エンティティを対象にする（`layer_mask == 0` は `LAYER_ALL` として全レイヤー）。`layer_mask` は下位 16 ビットだけを使う。
  - レイをエンティティのローカル空間へ変換し、メッシュの全三角形と Möller–Trumbore で交差判定する。変換は親をたどった（最大 64 段）ワールド行列の逆行列による。行列式の絶対値が `1e-12` 以下、またはスケール成分のいずれかが `1e-9` 未満のエンティティは対象外。
  - 交差条件は `u ∈ [0,1]`、`v >= 0`、`u + v <= 1`、`t > 1e-6`。`max_dist > 0` なら `t > max_dist` の交差を除く。
  - 交差は `t` の昇順、同じ `t` ならエンティティ番号の昇順で並べ、先頭から `min(max_hits, out.len()/2, 16)` 件（`max_hits == 0` は 1 件）を `(entity, t)` の順に `out` へ書く。戻り値は書き込んだ件数。
- `bs_pick(ndc_x, ndc_y)`:
  - NDC は `[-1,1]` を想定し、範囲外は `±1000` に clamp する。ビューポートは `bs_set_viewport` の値（既定 800×600）を使い、`aspect = width / height`。
  - 基底は `right = normalize(cross(forward, (0,1,0)))`、長さの 2 乗が `1e-12` 未満なら `cross(forward, (0,0,1))`、`up = cross(right, forward)`。
  - 透視投影・オービット: `dir = normalize(forward + right * ndc_x * aspect * tan(fovY/2) + up * ndc_y * tan(fovY/2))`、原点は `eye`。
  - 正射影: `half_h = ortho_h * 0.5`、`half_w = half_h * aspect`、原点 `eye + right * ndc_x * half_w + up * ndc_y * half_h`、方向は `forward`。
  - アクティブカメラのレイヤーマスク、`max_dist = 0`、`max_hits = 1` でレイキャストし、最も近いエンティティ番号を返す。交差がなければ -1。
## 11. レンダリング

### 11.1 パス構成

1. **空パス**: フルスクリーン三角形で背景グラデーションを描く。深度テストなし、深度書き込みなし。
2. **シャドウパス**: シャドウセクションのスロット数（最大 2）だけ繰り返す。スロット `s` の行列 `VP_s` で、フレームのインスタンスのうち `castShadow`（`instance[19]`）が立っているものを 2048×2048 の深度テクスチャへ深度のみで描く。対象はフレームパケットに含まれるインスタンス（アクティブ・表示中・メッシュあり・カメラのレイヤー一致）なので、ホストはエンティティを走査しない。
   - すべてのホスト（WebGL2、Metal、OpenGL 3.3）は影パスをキャッシュする。次の値がすべて等しいフレームでは影パスを省略し、前回の深度テクスチャをそのままメインパスで使う: `shadow_count`、`scene_revision`、`mesh_revision`、`material_revision`、各スロットの `VP`（16 語）と `(texel_x, texel_y, normal_bias, depth_bias)`、キャスター数、キャスターごとの `mesh`・`material`・`castShadow` フラグ・モデル行列（16 語）。
   - キャスターはフレームのインスタンス順（インスタンスをスキップしても順序は保たれる）で比較する。キャスター数が前回と異なればキャッシュミス。
   - `shadow_count == 0` のフレームは影パスを実行せず、キャッシュの判定も更新もしない。コンテキスト復元、リサイズによる再初期化、メッシュの再同期でもキャッシュを無効にする。
   - ホストは影パス回数とキャッシュヒット回数を数値として持つ（WebGL2 は `shadowPasses` / `shadowSkips` と `lastDraws`、Metal は `_shadowPasses` / `_shadowSkips`、OpenGL 3.3 は `shadow_passes` / `shadow_skips`）。
3. **メインパス（不透明）**: ヘッダ 80 の `opaque_count` 件を元順で描く。深度テスト有効（less）、深度書き込み有効、ブレンドなし。カリングはマテリアル flags の CULL_BACK ビットに従う（既定は両面）。
4. **メインパス（半透明）**: 残りの `transparent_count` 件を奥→手前順で描く。深度テスト有効、深度書き込みなし、ブレンドは `SRC_ALPHA / ONE_MINUS_SRC_ALPHA`、アルファチャンネルは `ZERO / ONE`（出力アルファは常に 1 を保ち、PNG のアルファ 255 契約を維持する）。
5. **選択パス**（エディタとネイティブビューアのみ）: 選択エンティティのワールド AABB を 0.04m 広げた線分 12 本を描く。色は (0.30, 0.90, 1.00)。深度テスト有効、深度書き込みなし。選択状態は `World` に含めず、ホストが保持する。

- マテリアルはフレームのマテリアル表（32 語）から引く。フラグメントシェーダーは両面で法線を視線方向に応じて反転する。
- テクスチャユニットは 9 個: 0 影 0、1 影 1、2 環境キューブ（シャドウパスでは 2D の albedo または白）、3 BRDF LUT、4 albedo、5 metalRough、6 normal、7 occlusion、8 emissive。マップが無いユニットは 1×1 白をバインドする。
- シャドウパスは MASK マテリアルのキャスターについて albedo のアルファでディスクカードする（`u_mask_enabled` / `u_base_alpha` / `u_mat_cutoff` / `u_uv_transform`）。OPAQUE は従来どおり深度のみ。
- 影キャッシュのキーには `texture_revision` を加える（M2）。
- 選択パスはパリティ検証の対象外（検証時は選択なし）。
- 両面描画のため、面の裏表で法線を反転する。GLSL は `gl_FrontFacing`、MSL は `front_facing` 属性を使う。
- 解像度はフレームの width・height。ビューポートは全面。

### 11.2 シェーディング

フラグメントシェーダーの共通式。ワールド法線 `N` は両面補正後、視線 `V = normalize(camera_pos - world_pos)`。

- 入力: `baseColor`（リニア RGB）、`metallic`、`roughness`、`emissive`（リニア RGB）、`emissiveStrength`、`params`、マテリアル種別 `kind`。
- `rough = clamp(roughness, 0.04, 1.0)`、`alpha = rough * rough`。
- `F0 = mix(vec3(0.04), baseColor, metallic)`。
- 直接光は、指向性ライト 4 灯、点光源 8 灯、スポットライト 8 灯、半球ライト 2 灯までを次の BRDF で合計する。

```
D = alpha^2 / (pi * ((N·H)^2 * (alpha^2 - 1) + 1)^2)
G1(x) = x / (x * (1 - k) + k), k = (rough + 1)^2 / 8
G = G1(N·L) * G1(N·V)
F = F0 + (1 - F0) * (1 - V·H)^5
spec = D * G * F / (4 * (N·L) * (N·V) + 1e-4)
diff = (1 - F) * (1 - metallic) * baseColor / pi
contribution = (spec + diff) * radiance * (N·L)
```

- `H = normalize(L + V)`。和の長さが `1e-6` 以下なら `H = N`。`N·L`、`N·V`、`V·H` は `clamp(..., 0, 1)` する。
- 指向性ライト: `L = direction`（光源へ向かう単位ベクトル）、`shadow = eval_shadow(shadow_slot, world_pos, N)`、`radiance = color * intensity * shadow`。`N·L <= 0` なら寄与 0。
- 点光源: `to_light = light_pos - world_pos`、`d = length(to_light)`、`L = to_light / max(d, 1e-6)`。`d < range` のとき `ratio = d / range`、`falloff = 1 - ratio^4`、`attenuation = falloff^2 / (d^2 + 0.25)`、それ以外は 0。`radiance = color * intensity * attenuation`。点光源に影はない。
- スポットライト: 減衰は点光源と同じ。さらに `c = dot(-L, spot_dir)`、`t = clamp((c - outer) / max(inner - outer, 1e-5), 0, 1)`、`cone = t * t * (3 - 2 * t)`。`cone <= 0` なら寄与 0。`shadow = eval_shadow(shadow_slot, world_pos, N)`、`radiance = color * intensity * attenuation * cone * shadow`。`inner`・`outer` はコサイン値（§6.5.2）。
- 環境光: `hemi = mix(ambient_ground, ambient_sky, 0.5 + 0.5 * N.y) * ambient_intensity`。
  - `F_amb = F0 + (max(vec3(1 - rough), F0) - F0) * (1 - max(N·V, 0))^5`。
  - `ambient_diff = (1 - F_amb) * (1 - metallic) * baseColor * hemi`。
  - `ambient_spec = F_amb * hemi * (1 - rough * 0.7)`。
  - 半球ライトは 1 灯ごとに `hemi_i = mix(ground, sky, 0.5 + 0.5 * N.y) * intensity` として同じ `ambient_diff + ambient_spec` を計算し、環境光に加算する。
- 合計 `linear = direct_sum + ambient + emissive_term`。`emissive_term` はマテリアル種別で決まる（11.3）。

影の計算 `eval_shadow(slot, world_pos, N)`:

- `slot < 0`、`slot >= shadow_count`、または `slot >= 2` なら `shadow = 1`。
- シャドウセクションのスロット `slot` の行列 `svp` と `texel = (texel_x, texel_y, normal_bias, depth_bias)` を使う。
- `sp = svp * vec4(world_pos + N * normal_bias, 1)` を計算する。
- WebGL2: `uvz = sp.xyz / sp.w * 0.5 + 0.5`。
- Metal: `uv = sp.xy / sp.w * 0.5 + 0.5`、`z = sp.z / sp.w`。
- `uv` が [0,1] の外、または `z` が [0,1] の外なら `shadow = 1`。
- スロットに対応する影テクスチャの 3×3 近傍を `(texel_x, texel_y)` 間隔で比較し、`stored_depth + depth_bias < z` なら影（0）、そうでなければ光（1）とし、9 タップの平均を `shadow` とする。WebGL2 は `u_shadow_map0`（スロット 0）・`u_shadow_map1`（スロット 1）、Metal はフラグメントテクスチャのインデックス 0・1、OpenGL 3.3 はテクスチャユニット 0・1 の `u_shadow_map0`・`u_shadow_map1` を使う。
- シャドウ行列とスロットの対応はライトの `shadow_slot` が持つ（§6.5.2）。レンダラーはスロットの行列を読むだけで、ライトの種類は問わない。

### 11.3 マテリアル種別

`emissive_term` と、シェーディング前の `baseColor` の加工を種別ごとに定める。`time` はフレームヘッダの値。

- **kind 0（PBR）**: `emissive_term = emissive * emissiveStrength`。`baseColor` はそのまま。
- **kind 1（グリッド）**:
  - `cell = params[0]`、`lineIntensity = params[1]`、`majorStrength = params[2]`、`fadeDistance = params[3]`。
  - `p = world_pos.xz / cell`、`p4 = p * 0.25`。
  - `g = abs(fract(p - 0.5) - 0.5) / fwidth(p)`、`minor = 1 - clamp(min(g.x, g.y), 0, 1)`。
  - `g4 = abs(fract(p4 - 0.5) - 0.5) / fwidth(p4)`、`major = 1 - clamp(min(g4.x, g4.y), 0, 1)`。
  - `fade = clamp(1 - length(world_pos.xz - camera_pos.xz) / fadeDistance, 0, 1)`。
  - `line = max(minor * 0.45, major * majorStrength) * fade * lineIntensity`。
  - `baseColor = mix(baseColor, emissive, clamp(line, 0, 1) * 0.25)`。
  - `emissive_term = emissive * line`。
- **kind 2（プラズマ）**:
  - `speed = params[0]`、`scale = params[1]`、`rimPower = params[2]`、`pulseDepth = params[3]`。
  - `q = world_pos * scale + vec3(0, time * speed, 0)`。
  - `n1 = 0.5 + 0.5 * sin(q.x * 1.7 + 1.3 * sin(q.z * 2.3 + q.y * 1.1))`。
  - `n2 = 0.5 + 0.5 * sin(q.z * 2.9 - q.y * 1.9 + 1.7 * sin(q.x * 1.3))`。
  - `bands = pow(clamp(n1 * n2 * 1.6, 0, 1), 1.5)`。
  - `pulse = 1 - pulseDepth * (0.5 + 0.5 * sin(time * speed * 2.0))`。
  - `rim = pow(clamp(1 - max(dot(N, V), 0), 0, 1), rimPower)`。
  - `energy = (0.25 + 0.75 * bands) * pulse`。
  - `hot = mix(baseColor, vec3(1), clamp(rim * 0.8 + bands * 0.35, 0, 1))`。
  - `emissive_term = hot * emissiveStrength * (energy + rim * 1.2)`。

### 11.4 空

- フルスクリーン三角形の NDC 座標を `ndc` とし、上端 0・下端 1 の画面座標 `uv = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5)`。
- `t = clamp(uv.y, 0, 1)`。
- `grad = mix(vec3(0.020, 0.028, 0.055), vec3(0.004, 0.006, 0.012), t)`。上端が `t=0` の色。
- `glow = vec3(0.025, 0.055, 0.075) * pow(clamp(1 - length((uv - vec2(0.5, 0.38)) * vec2(1.6, 1.0)) / 0.7, 0, 1), 2)`。
- 空のリニア色は `grad + glow`。メインパスと同じトーンマップ・ガンマ・ディザを通す。

### 11.5 トーンマップと最終出力

ライティング表示（view_mode 0）の最終出力:

```
x = linear
aces(x) = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1)
color = pow(aces(x), vec3(1 / 2.2))
n = fract(52.9829189 * fract(dot(pixel_coord, vec2(0.06711056, 0.00583715))))
color += (n - 0.5) / 255
output = color
```

`pixel_coord` はフラグメントのピクセル中心座標（左下原点、+0.5 を含む）。GLSL は `gl_FragCoord.xy`、MSL は `in.position.xy`。

デバッグ表示の最終出力（トーンマップ・ガンマ・ディザなしで直接書く）:

- view_mode 1（アルベド）: `pow(baseColor.rgb, vec3(1/2.2))`。マテリアル種別による `baseColor` の加工は行わない。
- view_mode 2（法線）: `N * 0.5 + 0.5`。
- view_mode 3（シャドウ係数）: `vec3(shadow)`。
- 空はどの表示モードでも通常の空を描く。
- デバッグ表示では追加のライティング計算を行わなくてよい。ただしアルベドと法線はメインパスの同じジオメトリを使う。

### 11.6 出力色とフレームバッファ

- シェーダーはガンマ符号化済みの値を書く。フレームバッファは 8 ビット UNORM（WebGL2 は RGBA8、Metal は bgra8Unorm）で、sRGB 変換付きフォーマットは使わない。
- 透明度は常に 1。
- パリティ検証とオフスクリーン書き出しは MSAA なし。対話表示の WebGL2 はコンテキストの `antialias: true`、Metal は `sampleCount = 4`（非対応なら 1）を使う。

### 11.7 WebGL2 実装

- コンテキスト属性: `alpha: false`、`depth: true`、`antialias: true`（plain モードとパリティ時は `false`）、`premultipliedAlpha: false`、`preserveDrawingBuffer: false`（plain モードは `true`）。
- シェーダーは `shaders/glsl/*.glsl` を `fetch` で読み込み、`#version 300 es` を先頭に付けてコンパイルする。リンク失敗時はログを収集してエラー表示する。
- 影の深度テクスチャはスロット 0 と 1 の 2 枚（`shadowTex[0..1]`）。各スロットは 2048×2048 の `DEPTH_COMPONENT24`、フィルタ `NEAREST`、ラップ `CLAMP_TO_EDGE`、比較モードなしの深度テクスチャで、それぞれ専用の FBO に `DEPTH_ATTACHMENT` として付ける。FBO は `drawBuffers([NONE])` と `readBuffer(NONE)` を設定し、色バッファを持たない。フラグメントでは `sampler2D` として `texture(...).r` を読む。
- シャドウパスはスロットごとに `shadowFbo[s]` をバインドしてビューポート 2048×2048、深度クリア、`gl.enable(gl.POLYGON_OFFSET_FILL)`、`gl.polygonOffset(1.5, 2.0)` でキャスターを描く。プログラムは `progShadow`（`u_light_view_proj` と `u_model`）。
- 影キャッシュは §11.1 のキー（`sceneRev`・`meshRev`・`matRev`、スロットごとの `VP` と texel/bias、キャスターの `mesh`・`material`・フラグ・モデル 16 語、キャスター数）を保持し、ヒット時は `shadowSkips += 1`、ミス時は全スロットを描き直して `shadowPasses += 1`、スロット×キャスターごとに `shadowDraws += 1` する。`lastDraws` は `{ shadowPass, shadowDraws, sceneDraws, lineDraws, skyDraws }`。
- メインパスでは `u_shadow_map0` をテクスチャユニット 0（`shadowTex[0]`）、`u_shadow_map1` をテクスチャユニット 1（`shadowTex[1]`）に対応させ、`u_shadow_count`、`u_shadow_vp[2]`、`u_shadow_texel[2]`、指向性（`u_dir_*`、影スロットは配列）、点光源（`u_point_*`）、スポット（`u_spot_*`、影スロットは配列）、半球（`u_hemi_*`）をフレームごとに 1 回設定する。マテリアルはフレームのマテリアル表 `moff = matBase + matIdx * 32` から読み、インスタンスごとに設定する。
- フラグメントユニフォームは約 146 ベクタ（GL ES 3.0 の下限 224 ベクタ内）。頂点ステージではインスタンスごとにモデル（`u_model`）・法線行列（`u_normal_matrix`）を、フレームごとにビュー射影（`u_view_proj`）を設定する。
- メッシュごとに VAO を作り、頂点属性は `location 0: position`、`1: normal`、`2: uv`。インスタンスは VAO を切り替えず、メッシュが変わるたびに VAO をバインドする。
- 解像度は CSS サイズに `min(devicePixelRatio, 2)` を掛ける。plain モードは devicePixelRatio を 1 に固定し、クエリの w×h をそのまま使う。
- `webglcontextlost` ではループを止めてエラーメッセージを表示し、`webglcontextrestored` で全リソースを再作成して継続する。

### 11.8 Metal 実装

- ランタイムで `newLibraryWithSource:` により MSL をコンパイルする。失敗時はエラー文字列を表示し、オフスクリーンでは終了コード 4 で終了する。
- パイプライン: 空、シャドウ（頂点のみ、フラグメントなし）、メイン、線分。
- テクスチャ形式: カラーは `bgra8Unorm`（オフスクリーンは `rgba8Unorm`）、深度は `depth32Float`。OFFSCREEN のカラーテクスチャは共有ストレージで読み戻す。
- 影テクスチャと影パス用 `MTLRenderPassDescriptor` はスロット 0 と 1 の 2 組（`_shadowTexture[0..1]`、`_shadowPass[0..1]`）。影テクスチャは 2048×2048 の `depth32Float`、サンプラは `nearest`、`clamp_to_edge`。`depth2d<float>` を `sample` して深度を得る。フラグメントシェーダーにはスロット 0 をテクスチャインデックス 0、スロット 1 をテクスチャインデックス 1 でバインドする。
- シャドウパスはスロットごとに `_shadowPass[s]` からエンコーダを作り、ビューポート 2048×2048、`setDepthBias:2.0 slopeScale:1.5 clamp:0.0`、`MTLCullModeNone`、`ShadowVertexUniforms`（128 バイト: `u_model`、`u_light_view_proj`）でキャスターを描く。キャスターはフレームのインスタンスのうち `castShadow`（`instance[19] >= 0.5`）のもの。影キャッシュは §11.1 のキー（`sceneRev`・`meshRev`・`matRev`、スロットごとの `VP` と texel/bias、キャスターの `mesh`・`material`・フラグ・モデル 16 語、キャスター数）を保持し、ヒット時は `_shadowSkips++`、ミス時は `_shadowPasses++`。
- フレーム共通のフラグメントユニフォームは `MainFrameUniforms`（1408 バイト、`simd_float4` で 88 要素）。フィールド順: `u_camera_pos_t`、`u_ambient_sky_t`、`u_ambient_ground_t`、`u_ambient_intensity_t`（x 強度）、`u_shadow_info_t`（x シャドウ数、y 表示モード）、`u_shadow_texel_t[2]`（xy texel、z normal bias、w depth bias）、`u_shadow_vp_t[2][4]`、`u_dir_count_t`（x 灯数）、`u_dir_direction_t[4]`（w に影スロット + 1、影なしは 0）、`u_dir_color_t[4]`（w に強度）、`u_point_count_t`、`u_point_pos_t[8]`、`u_point_color_t[8]`（w に強度）、`u_point_range_t[8]`（x 到達距離）、`u_spot_count_t`、`u_spot_pos_t[8]`、`u_spot_dir_t[8]`（w に影スロット + 1）、`u_spot_color_t[8]`（w に強度）、`u_spot_params_t[8]`（x 到達距離、y 内側コサイン、z 外側コサイン）、`u_hemi_count_t`、`u_hemi_sky_t[2]`、`u_hemi_ground_t[2]`（w に強度）、`u_viewport_t`。
- インスタンス固有のフラグメントユニフォームは `MainInstanceUniforms`（64 バイト: `u_base_color_t`、`u_emissive_t`（w に強度）、`u_material_t`（x metallic、y roughness、z マテリアル種別、w 時間）、`u_params_t`）。構造体は `native/frame.h` と `shaders/msl/shaders.metal` で同じオフセットを持ち、両方に `_Static_assert` がある。共通部分はシーンパスで 1 回だけ `setFragmentBytes:atIndex:0` で書き、インスタンスごとに `MainInstanceUniforms` を `atIndex:1` へ書く。頂点ステージは `MainVertexUniforms`（176 バイト）を `setVertexBytes:atIndex:1` で渡す。
- フレームパケットのオフセットは `native/frame.h` の `BS_FRAME_*`・`BS_HDR_*`・`BS_SEC_*` 列挙子（§6.5 と同値）。マテリアルはフレームのマテリアル表から引く。
- 頂点記述: position と normal は `float3`、uv は `float2`、頂点ストライド 32 バイト。
- 対話描画は MTKView の `sampleCount = 4`（`supportsTextureSampleCount:` で確認）、オフスクリーンは 1。
- シーンパスの描画エンコーダは `setFrontFacingWinding:MTLWindingCounterClockwise` を設定する。エンコーダ既定の Clockwise では `in.front_facing` が GLSL の `gl_FrontFacing` と逆になり、両面補正の向きが入れ替わるため。
- オフスクリーンでは `MTLRenderPassDescriptor` の `storeAction = store`、clear color は任意（空が全面を覆う）。

### 11.9 パリティ検証

- WebGL2 と Metal は同じ `.bscene`、同じ解像度（800×600）、同じ時刻、MSAA なし、選択なしで描画する。
- WebGL2 は `?mode=plain&w=800&h=600&steps=0&view=<mode>` でシーンを保存した状態から描画し、Canvas のスクリーンショットを取得する。
- Metal は `--offscreen` と `--scene` で同じファイルを描画する。
- 比較は `tests/parity.py` で行い、4 つの表示モードすべてについて平均絶対誤差と 99 パーセンタイルを計算する。
- 許容値: 平均絶対誤差 4/255 以下、差の 99 パーセンタイル 24/255 以下。差の大きな画素は全体の 1% 未満であること。
- M2 用に `parity_m2.bscene`（テクスチャ 5 種、PBR マップ、BLEND、MASK、Basic、環境キューブ + スカイボックス、exp2 フォグ）を追加する。WebGL2 / Metal は厳密一致（MAE 0.000〜0.001）、OpenGL 3.3 はフィルタ誤差として同じ閾値で比較する（`parity_m2gl`、macOS Apple GL で lit MAE 0.138 / p99 1、shadow MAE 0.250 / 差 > 24 0.33%）。

### 11.10 OpenGL 3.3 実装（`native/gl/`）

- GL の定数と関数ポインタは `glfuncs.h` に自前で定義し、起動時に `glXGetProcAddressARB`（Linux）、`wglGetProcAddress`（Windows）、`dlsym`（macOS）で読み込む。OpenGL のヘッダファイルには依存しない。
- コンテキストは OpenGL 3.3 core を要求する。Linux は GLX の `GLX_ARB_create_context`、Windows は WGL の `WGL_ARB_create_context`、macOS は CGL の 3.2 core（Apple GL は 4.1 までの core プロファイルのみ）。
- シェーダーは `shaders/glsl/*.glsl` を読み、先頭に `#version 330 core` を付け、元の `#version` 行と `precision` 行を取り除いてコンパイルする。リンク前に `glBindAttribLocation` で `a_position=0`、`a_normal=1`、`a_uv=2`、`a_tangent=3`、`a_color=4` をバインドし（シャドウは 0 と 2 のみ）、`glBindFragDataLocation(prog, 0, "frag_color")` を設定する。
- 影の深度テクスチャはスロット 0 と 1 の 2 枚（`shadow_tex[2]`、`shadow_fbo[2]`）。各スロットは 2048×2048 の `GL_DEPTH_COMPONENT24`、フィルタ NEAREST、ラップ CLAMP_TO_EDGE、比較モードなしで、専用の FBO の `GL_DEPTH_ATTACHMENT` に付ける。シャドウパスはスロットごとに `shadow_fbo[s]` をバインドし、`shadow_vp` の 16 語を `u_light_view_proj` に渡して、`glEnable(GL_POLYGON_OFFSET_FILL)` と `glPolygonOffset(1.5, 2.0)`（WebGL2 と同じ）でキャスターを描く。キャスターはフレームのインスタンスのうち `castShadow`（`instance[19] >= 0.5`）のもの。
- 影キャッシュは §11.1 のキー（`bs_scene_revision`・`bs_mesh_revision`・`bs_material_revision`、スロットごとの `VP`（16 語）と texel/bias（4 語）、キャスターの `mesh`・`material`・フラグ・モデル 16 語、キャスター数）を保持し、ヒット時は `shadow_skips++`、ミス時は全スロットを描き直して `shadow_passes++`。`sync_meshes` は `bs_mesh_revision` が変わったときだけメッシュバッファを作り直し、作り直したときに影キャッシュを無効化する。
- メインパスのターゲットは RGBA8 テクスチャ + `GL_DEPTH_COMPONENT24` の FBO。オフスクリーンでは読み戻して上下を反転し、stb_image_write で PNG を書く。メインパスでは `shadow_tex[0]` をテクスチャユニット 0（`u_shadow_map0`）、`shadow_tex[1]` をユニット 1（`u_shadow_map1`）にバインドし、`u_shadow_count`、`u_shadow_vp`、`u_shadow_texel`、指向性（`u_dir_*`、影スロットは配列）、点光源（`u_point_*`）、スポット（`u_spot_*`）、半球（`u_hemi_*`）、`u_view_mode`、`u_time`、`u_view_proj`（フレームヘッダ `[32..47]`）をフレームごとに設定する。
- 頂点は VAO に position / normal / uv / tangent / color の 5 属性（ロケーション 0〜4、ストライド 64 バイト）。インスタンスごとにモデル行列・法線行列と、フレームのマテリアル表から読んだマテリアルのユニフォーム（flags / maps / cutoff / normalScale / occlusionStrength / uvTransform を含む）を設定する。不透明→半透明の 2 パスで、ブレンド・深度書き込み・カリングをマテリアルごとに切り替える。フレームパケットのオフセットは `bsg_frame.h`（`native/frame.h` と同値）の `BSG_FRAME_*`・`BSG_HDR_*`・`BSG_SEC_*` 列挙子（§6.5 と同値）を使う。選択枠線は VAO の頂点バッファを初期化時に確保し、毎フレームは `glBufferSubData` で内容だけ更新する。
- 空、シャドウ、メイン、線分（選択 AABB）、トーンマップ、ディザ、IBL、フォグ、スカイボックスは WebGL2 と同じ GLSL 式を使う。テクスチャ・環境キューブ・BRDF LUT は `texture_revision` / `env_revision` が変わったときだけ再アップロードする。
- HUD は高さ 44px、色トークンとボタン配置は §14.7 と §15.1 に合わせる。フォントは stb_truetype でラスタライズし、2048×2048 の R8 アトラスにキャッシュする。グリフの検索は 8192 スロットのオープンアドレッシング表を使い、アトラスを初期化したときに表もクリアする。表示モードはポップアップの代わりに `Lighting` `Albedo` `Normal` `Shadow` を循環するボタンにする。左側のボタン群と重なる場合は右側の統計・fps の表示を省略する（幅 640px では統計行が省略され、800px では表示される）。
- 入力とフレームループは §15.2 と §15.3 と同じ。キーリピートは X11 では Xkb の detectable autorepeat、Win32 では `lParam` のビット 30 で判定し、Ctrl / Alt / Meta 付きのキーは無視する。swap interval は 1。
- パリティの実測（`tests/fixtures/out/parity.bscene`、800×600、WebGL2 / Metal の画像と比較）:

| 表示モード | Linux Mesa GL の MAE / p99 / 差 > 24 | macOS Apple GL の MAE / p99 / 差 > 24 | 判定 |
| --- | --- | --- | --- |
| lit | 0.004 / 255 / 0 / 0.00% | 0.001 / 255 / 0 / 0.00% | §11.9 の閾値内 |
| albedo | 0.001 / 255 / 0 / 0.00% | 0.001 / 255 / 0 / 0.00% | 閾値内 |
| normal | 0.004 / 255 / 0 / 0.00% | 0.002 / 255 / 0 / 0.00% | 閾値内 |
| shadow | 1.015 / 255 / 28 / 1.24% | 1.014 / 255 / 28 / 1.24% | 差画素の 1% 未満の項目のみ超過 |

- shadow の差は Apple GL（macOS）と Mesa llvmpipe（Linux、Xvfb）で同じ値になり、OpenGL ホスト同士はほぼ一致する（Apple GL と Mesa の差は lit 1174 画素・albedo 8 画素・normal 591 画素・shadow 23 画素、MAE 0.002〜0.004/255）。差は影の境界に沿った幅 1 テクセルの線で、Metal / ANGLE と OpenGL のポリゴンオフセットの扱いの差による。WebGL2 と同じ `glPolygonOffset(1.5, 2.0)` を維持し、OpenGL ホストの比較ではこの値を記録する。`glPolygonOffset(0, 0)` にすると Apple GL では MAE 0.642/255、p99 0、差画素 0.83% で閾値内になるが、Web の設定と変わるため採用しない。
- depth テクスチャを `GL_DEPTH_COMPONENT32F` にしても shadow の差は変わらなかった。
- M1 シーン（`tests/fixtures/out/parity_m1.bscene`、階層・スポット・半球・影 2 スロット）の macOS Apple GL での実測（2026-12-30、WebGL2 の画像と比較）: lit・albedo・normal は MAE 0.000/255・p99 0・差 > 24 0.00%、shadow は MAE 0.128/255・p99 0・差 > 24 0.13%。4 表示モードとも §11.9 の閾値内。Linux Mesa GL での M1 シーンの計測は未実施。

### 11.11 インスタンシングと LOD（M3）

- インスタンサは行列プール（1024）を共有し、フレームのバッチセクション経由でホストへ渡る。ホストは `instancer_revision` が変わったときだけ行列を GPU バッファへ転送する。
- 影パスもインスタンス描画（1 ドロー）。影キャッシュキーに `instancer_revision` を含める。
- LOD は `build_frame` がカメラ距離で選択。影は最上位 LOD。

### 11.12 スプライト / ポイント / ライン（M3）

- スプライトはカメラ right/up でビルボード化（6 頂点）。ポイントは `gl_PointSize` / `[[point_size]]`。ラインは 1px 幅（GL の lineWidth 制限に依存せず 1px）。
- いずれも透明パス統合・深度書き込みなし。選択線シェーダーを一般化して再利用（line2）。

### 11.13 パーティクル（M3）

- エンジン内 CPU シミュレーション（固定ステップ・xorshift）。ホストはポイントとして描画（影なし・ブレンド・深度書き込みなし）。

### 11.14 レンダーターゲットとポスト（M3）

- RT は RGBA8 + D24S8、MSAA サンプル数指定（エンジン / API / `.bscene` まで）。**ホスト側の RT 描画（カメラ→RT バインドと MSAA リゾルブ）は 3 ホストとも未実装（M6）**。現状カメラは常に既定の描画先へ描く。
- ポスト段は最大 8。tonemap / bloom / fxaa / vignette をフルスクリーンパスで合成。ポスト有効時はシーンをリニア出力（`u_linear_out=1`）し、合成段でトーンマップ + ガンマ + ディザを適用。
- Metal のポストはテクスチャ原点左上のため UV の Y を反転してサンプルする。

### 11.15 アニメーション（M4）

- ホストはフレームループで `bs_anim_update(dt)` を呼ぶ（物理ステップの後）。テスト / パリティは `bs_anim_set_time` + `bs_anim_update(0)` で時刻を固定する。
- 影キャッシュキーに `anim_revision` / `skin_revision` / `morph_revision` を追加する（3 ホスト同時）。再生中は毎フレーム影を再描画し、停止中はキャッシュヒットする。

### 11.16 スキニング（M4）

- エンジンが `bs_skin_palette` でパレットを計算し、ホストは RGBA32F（jointCount×4 × 1、NEAREST）として毎改訂アップロードする。頂点シェーダーは `texelFetch`（Metal は `read`）で 4 ウェイト合成する。
- スキン頂点属性は joints u16×4（整数属性）+ weights f32×4。WebGL2 / GL はスキン用 VAO、非スキン VAO はダミーバッファ（divisor 1）で属性 5/6 を常に有効にする。Metal は頂点記述子に attribute 5/6 を追加し、非スキン時はダミーバッファをバインドする。
- 影パスも同じパレット / 属性でスキンする。パレット / モーフのサンプラーは未使用時も安全なテクスチャをバインドする（WebGL2 の framebuffer feedback loop 回避）。

### 11.17 モーフターゲット（M4）

- ホストはメッシュごとに RGBA32F（vcount × targets×2、行 t*2 = 位置デルタ、t*2+1 = 法線デルタ）をアップロードし、`gl_VertexID` / `vertex_id` で texelFetch する。重みはエンティティの 8 f32 を uniform で渡す。影パスも同様。

### 11.18 テクスチャサンプラー（M5）

- Web / GL は `bs_texture_sampler_info` のコードを GL enum へ写像して `texParameteri` / `texParameteri` 相当へ適用する。
- Metal はテクスチャごとに `MTLSamplerState` を生成し、メインパスはマップ 5 枚分を sampler 0..4、影パスはアルベド用を sampler 0 へバインドする。MSL の `main_fragment` / `shadow_fragment` は constexpr ではなく引数サンプラーを使う。
- サンプラー未指定のテクスチャは既定（repeat / linear / linear_mip_linear）。

## 12. シェーダー仕様

- GLSL と MSL は、関数分割、変数名、定数値、計算順序を対応させる。
- 共通の定数: 反発なし、鏡面の最小値 0.04、粗さの下限 0.04、拡散の pi 除算、ACES の係数 (2.51, 0.03, 2.43, 0.59, 0.14)、ディザ係数。
- ライトの上限: 指向性 4、点光源 8、スポット 8、半球 2、影スロット 2。
- 影 PCF: 3×3 タップを `(texel_x, texel_y)` 間隔で行い、`stored_depth + depth_bias < z` を影と判定する。ヘルパー `eval_shadow(slot, world_pos, N)` は §11.2 の規則で `shadow` を返し、スロットが無効なら 1 を返す。
- スポットのコーンは `t = clamp((c - outer) / max(inner - outer, 1e-5), 0, 1)`、`cone = t * t * (3 - 2 * t)`。`inner`・`outer` はコサイン値。
- ディザの `pixel_coord` は左下原点のピクセル中心。GLSL と MSL で同じ値になる。
- `N·L`、`N·V`、`V·H` は `clamp(..., 0, 1)` してから使う。分母の 0 割りを防ぐため鏡面項の分母には `+ 1e-4` を入れる。
- 両面補正: GLSL は `if (!gl_FrontFacing) N = -N;`、MSL は `if (!in.front_facing) N = -N;`。法線の補正はワールド法線に対して行う。
- M2 のフラグメント処理順: 表示モード 1〜3 は M1 と同じ式で早期 return（マップ・flags を見ない）。次に flags から MASK / BLEND / UNLIT を判定し、UV transform（`uv * scale + offset`）、頂点カラー、albedo マップを乗算してアルファを [0,1] にクランプ。MASK は `alpha < alphaCutoff` で discard。出力アルファは BLEND かつ非 MASK のとき alpha、それ以外 1。
- アンリット（flags UNLIT または kind 3）はライティングを行わず、`apply_fog(base_color)` をトーンマップして返す。
- PBR: metalRough マップは B=metallic、G=roughness を係数として乗算。occlusion マップは R を `occlusionStrength` で 1 と補間し、環境光（IBL または半球アンビエント）にのみ乗算する（半球ライトには掛けない）。normal マップは kind 0 のみ適用し、接線は法線行列で変換した `a_tangent.xyz` を N に対して直交化、`a_tangent.w` でビットangent の符号を決める。`normalScale` は nt.xy に乗算。
- emissive は `emissiveColor * emissiveStrength`。kind 0 かつ MAP_EMISSIVE のときはマップの rgb を追加で乗算する。
- IBL: `env_active > 0` のとき、拡散は環境キューブを N で lod 5、鏡面は反射ベクトル R で lod `rough * 5`、BRDF LUT を `(ndv, rough)` で引いて GGX スプリットサム近似する。env が無いときは M1 の半球アンビエントにフォールバックする。
- フォグ: リニア空間でトーンマップ前に適用。線形は `clamp((far - dist) / max(far - near, 1e-5), 0, 1)`、exp2 は `exp(-(density * dist)^2)` で fog 色と補間。空は線形フォグで fog 色そのもの、exp2 は `density * fog_far` で補間する。
- スカイボックス: bg_mode 2 のときカメラ前方・fov・アスペクトからレイを生成して環境キューブを lod 0 でサンプルする（正射カメラは前方一定）。bg_mode 1 は単色（リニア）、0 は M1 の手続き的空。
- 法線行列: モデル行列の左上 3×3 の逆転置を、Web とネイティブの両ホストが CPU 側で計算してシェーダーへ渡す（GLSL は `uniform mat3`、MSL は `float3x3`）。頂点シェーダーでは `normal_world = normalize(normal_matrix * normal)` とする。負のスケールや非一様スケールでも正しい法線を得るため、`mat3(model)` を直接使わない。
- 頂点シェーダーは `world = model * vec4(position, 1)`、`gl_Position = view_proj * world` を計算し、ワールド位置・ワールド法線・UV をフラグメントへ渡す。ビュー射影はフレームヘッダの `[32..47]`（§6.5.1）をそのまま使う。
- 空シェーダーは頂点シェーダーでフルスクリーン 3 頂点を生成し、ジオメトリバッファなしで描く。
- 頂点シェーダーはワールド接線（`normal_matrix * a_tangent.xyz`、正規化しない）と接線符号、頂点カラーをフラグメントへ渡す。
- Metal の `MainInstanceUniforms` は 64 バイトのまま（`u_material_t.z` にマテリアル表索引）。マテリアル表は別のバッファ（index 2）で渡し、フラグメント側で 32 語を読む。`MainFrameUniforms` は 1456 バイト（fog / fog_color / env を追加）。

## 13. アセット形式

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

- `format` が `"bloodstone.material"` でない場合は `BS_ERR_FORMAT`。`version` は 1 と 2 を受け付け、保存は常に 2。
- 必須: `name`、`kind`。省略時の既定: `baseColor` [1,1,1,1]、`metallic` 0、`roughness` 0.5、`emissive` [0,0,0]、`emissiveStrength` 0、`params` [0,0,0,0]、`maps` 全 0、`alphaMode` "OPAQUE"、`alphaCutoff` 0.5、`doubleSided` true、`vertexColors` false、`normalScale` 1、`occlusionStrength` 1、`uvTransform` [0,0,1,1]。
- `kind` は `"pbr"`、`"grid"`、`"plasma"`、`"basic"` のいずれか。それ以外は `BS_ERR_UNSUPPORTED`。
- `alphaMode` は `"OPAQUE"` / `"MASK"` / `"BLEND"`。`maps` の値はテクスチャ id（0 = なし）。v1 の読み込み時はこれらを既定値で補う。
- `baseColor` は 4 要素、`emissive` は 3 要素、`params` は 4 要素。長さが違う場合は `BS_ERR_FORMAT`。
- 未知のキーは無視する。入れ子の深さは 8 まで。
- エクスポート時は上記の全キーを常に出力し、数値は f32 を往復できる精度で書く。

`kind` ごとの `params`:

| kind | params[0] | params[1] | params[2] | params[3] |
| --- | --- | --- | --- | --- |
| pbr | 未使用 | 未使用 | 未使用 | 未使用 |
| grid | セル寸法 (m) | 線の強度 | 主線の強さ | フェード距離 (m) |
| plasma | 速度 | 空間スケール | リム指数 | パルス深さ |
| basic | 未使用 | 未使用 | 未使用 | 未使用 |

### 13.2 `.bscene`

トップレベルの例（v3。v1/v2 も読み込み可能）:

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

- `format` は `"bloodstone.scene"`。`version` は 1〜6（および未記載）を受け付け、保存は常に 6。v6 はテクスチャの `sampler`（wrapS / wrapT / mag / min コード）を追加する。v4 は `instancers` / `lods` / `sprites` / `points` / `lines` / `particles` / `rendertargets` / `cameraTargets` / `post` とエンティティの `lod` を追加する。v5 は `clips` / `players` / `skins`、メッシュの `skin` / `morphs`、エンティティの `morphWeights` を追加する。v1 と v2 の違いはカメラの書き方だけで、どちらのフィールドも同じパーサで読む。v3 は `textures` と `environment` を追加する。format の不一致は `BS_ERR_FORMAT`、1〜5 以外のバージョンは `BS_ERR_VERSION`。
- `textures` は `{ id, width, height, srgb, pixels }` の配列。`pixels` はレベル 0 の RGBA8 を base64 で書いたもの（`null` なら画素なし）。id は昇順・重複なし。読み込み時は `texture_create_slot` で確保し、画素を復号してミップを再生成する。アリーナ容量（16 MiB）超は `BS_ERR_CAPACITY`。
- `environment` は `{ active, background: { mode, color }, fog: { mode, color, density, near, far }, cubes: [{ slot, faces }] }`。`faces` は 6 面 × 64×64 のリニア RGBA8 を base64 で連結したもの（`null` ならそのキューブは復元しない）。読み込み後は `env_set_active` / `env_set_background` / `fog_set` を適用する。
- 参照は配列インデックスで行う。`entities[].mesh` は `meshes` のインデックス、`entities[].material` は `materials` のインデックス。範囲外は `BS_ERR_RANGE`。
- 省略時の既定: `time` 0、`gravity` [0,-9.81,0]、`restitutionScale` 1（[0,2] に clamp）、`camera` と `cameras` なし（既定の orbit カメラ 1 台）、`pulse` は無効、`materials`、`meshes`、`lights`、`entities` は空配列。
- カメラ:
  - v2 の `cameras` 配列がカメラプールを決める。空配列なら `camera_defaults` の orbit カメラ 1 台。`active` が真の最後の要素をアクティブにし、真がなければ先頭をアクティブにする。要素数が `MAX_CAMERAS` を超えると `BS_ERR_CAPACITY`。
  - 要素のフィールドと既定: `kind`（`"orbit"` / `"perspective"` / `"orthographic"`、既定 `"perspective"`、それ以外は `BS_ERR_UNSUPPORTED`）、`layer`（既定 `LAYER_ALL`、0 は `LAYER_ALL` に正規化）、`target`（[0,0,1.6]）、`position`（[6,3,6]）、`yaw`（0.65）、`pitch`（0.42）、`distance`（13.5）、`fovY`（0.785398）、`near`（0.1）、`far`（120）、`orthoHeight`（16）、`auto`（false）、`active`（false）。
  - `orbit` は `target`・`yaw`・`pitch`・`distance`・`fovY`・`near`・`far`・`auto` をそのまま設定する（`position` と `orthoHeight` は使わない）。`perspective`・`orthographic` は `bs_camera_set_transform` と同じ規則で検証し（不正値は `BS_ERR_RANGE`）、`position`・`target`・`fovY`・`near`・`far`・`orthoHeight` を設定する。
  - v1 の `camera` オブジェクトはアクティブカメラの orbit フィールド（`target`・`yaw`・`pitch`・`distance`・`fovY`・`near`・`far`・`auto`）を設定する後方互換用で、`cameras` がないファイルではこれが唯一のカメラ指定になる。読み込み時に target を ±1000、pitch を [-1.5,1.5]、distance を [0.1,1000]、fovY を [0.05,3.0]、near を [0.001,100.0]、far を [near+0.001, 10000] に clamp する。
  - 保存は `camera` と `cameras` の両方を書く。`camera` はアクティブカメラの orbit フィールド（種類に関係なくその値を保存する）、`cameras` は使用中の全カメラをスロット順に書く。`cameras[].position` には `cam_slot_eye` の値（orbit は計算した視線位置）を書く。
- ライト:
  - `kind` は必須で `"directional"`、`"point"`、`"spot"`、`"hemisphere"` のいずれか。それ以外は `BS_ERR_UNSUPPORTED`。
  - 省略時の既定: `color` [1,1,1]、`intensity` 1.0、`range` 10.0（point / spot）、`castsShadow` false、`layer` 0（`LAYER_ALL`）、`direction` [0,1,0]、`position` [0,0,0]、`spotDirection` [0,-1,0]、`groundColor` [0.25,0.25,0.25]、`innerCos` 0.5、`outerCos` 0.7。
  - 値は `bs_light_add` と同じ `light_prepare` で正規化・clamp する（`range <= 0` の point / spot は `BS_ERR_RANGE` など）。種類ごとの合計上限（§6.4.7）を超えると `BS_ERR_CAPACITY`。
- エンティティ:
  - 省略時の既定: `name` は `Entity N`（N は保存順の 1 始まり）、`visible` true、`castShadow` true、`position` [0,0,0]、`rotation` [0,0,0,1]（正規化して保存）、`scale` [1,1,1]、`layer` 1、`parent` -1。
  - `group` が真、または `mesh` と `material` の両方がない場合は Group エンティティ（メッシュなし、`castShadow` は強制的に偽）。`mesh` と `material` の片方だけがある場合は `BS_ERR_FORMAT`。
  - `parent` は保存順のインデックス（-1 はルート）。全エンティティを作成した後に親を設定するため前方参照も読み込める。自分自身・循環・64 段を超える連鎖は `BS_ERR_STATE`、範囲外は `BS_ERR_RANGE`。親を持つエンティティが `body` を持つと `BS_ERR_STATE`。
  - `body` は §6.4.6 の 16 語のボディ指定と同じフィールドを持つ（`kind`、`shape`、`radius`、`halfExtents`、`mass`、`restitution`、`friction`、`linearDamping`、`angularDamping`、`angularVelocity`）。
- 非アクティブなエンティティとボディは保存しない。ライトも非アクティブを除いて詰め、`pulse.light` は保存後のライト配列のインデックスへ変換する（対象がない場合は -1）。メッシュとマテリアルは使用有無にかかわらず全件保存する。
- `bs_scene_load` は読み込み後に一時停止状態にし、`accumulator` を 0 にする。表示モードは 0 に戻す。時刻 `time` は保存値を復元する。パルスが有効で対象ライトがある場合、そのライトの強度は読み込んだ時刻と `baseIntensity`、`depth`、`speed` から再計算する。
- 保存は最小限の空白を入れた 1 行の JSON にし、末尾に改行を付けない。キーの順序は `format`、`version`、`time`、`gravity`、`restitutionScale`、`camera`、`cameras`、`pulse`、`materials`、`meshes`、`lights`、`entities`。エンティティの `parent` は保存後の順序インデックスに変換する。
- 保存バッファと読み込み入力の上限は 8388608 バイト（`MAX_SCENE_BYTES`）。読み込み入力が上限を超える場合、および保存バッファが上限以上なら `BS_ERR_CAPACITY`。

### 13.3 glTF（GLB）取り込み

対応する glTF 2.0 の範囲:

- コンテナ: GLB のみ。ヘッダはマジック `glTF`、バージョン 2、全長。チャンクは JSON（`0x4E4F534A`）と BIN（`0x004E4942`）。JSON チャンクを先頭に置く。未知のチャンクは読み飛ばす。
- バッファ: `buffers` は BIN チャンクのバッファ 0 のみ。`uri` 付きバッファ、複数バッファは `BS_ERR_UNSUPPORTED`。
- バッファビュー: `byteOffset`、`byteLength`、`byteStride`（省略時は密に詰まっている）。範囲は BIN チャンク内に収まること。
- アクセサ: `componentType` は FLOAT (5126)、UNSIGNED_BYTE (5121)、UNSIGNED_SHORT (5123)、UNSIGNED_INT (5125)。`type` は SCALAR、VEC2、VEC3。`byteOffset` は考慮し、`normalized` が真のアクセサは `BS_ERR_UNSUPPORTED`。スパースアクセサは `BS_ERR_UNSUPPORTED`。
- プリミティブ: `mode` は省略または 4（TRIANGLES）のみ。それ以外は `BS_ERR_UNSUPPORTED`。`attributes.POSITION` は必須。`NORMAL`、`TEXCOORD_0`、`indices`、`material` は任意。その他の属性は無視する。
- インデックス: 型は UNSIGNED_BYTE、UNSIGNED_SHORT、UNSIGNED_INT。値は頂点数未満であること。インデックスなしなら 0 から順に生成する。インデックス数は 3 の倍数、インデックスなしの頂点数も 3 の倍数であること。
- 法線: 提供された場合は正規化する。ゼロベクトルや未提供の場合は、プリミティブの三角形から面積加重の頂点法線を計算する。計算後もゼロなら (0,1,0) とする。
- 材質: `pbrMetallicRoughness.baseColorFactor`（既定 [1,1,1,1]）、`metallicFactor`（既定 1）、`roughnessFactor`（既定 1）、`emissiveFactor`（既定 [0,0,0]）、`extensions.KHR_materials_emissive_strength.emissiveStrength`（既定 1）。画像テクスチャとテクスチャ結線は無視する。材質名は `name`、なければ `Material N`。材質がないプリミティブには、最初に必要になった時点で `glTF Default` マテリアルを 1 つ作る。
- ノード: シーンの `scenes[scene].nodes`（`scene` 省略時は 0）から深さ優先でたどる。子ノードは `children` 配列順。`matrix` があれば列優先 16 要素の行列、なければ `translation`、`rotation`（xyzw）、`scale` から上位変換を計算する。行列は TRS に分解する。行列式が負の場合は X スケールを負にして鏡像を表す。
- エンティティ: ノードの親子関係をエンティティの親子関係として保つ。トランスフォームはノードの親に対するローカル TRS（`translation`、`rotation`、`scale`、または `matrix` を分解したもの）。通常のメッシュノードはメッシュを持ち、Group ノードはメッシュを持たず子を束ねる。ボディは作らない。
- 名前と戻り値: エンティティ名はノード名（なければ `Node N`、N は 0 始まり）、メッシュ名は `ノード名:プリミティブ番号`。どちらも 64 バイト（`MAX_NAME_BYTES`）を超える場合は UTF-8 境界で切り詰める。`bs_gltf_import` の戻り値は追加したエンティティ数（Group とプリミティブの合計）。
- 容量: 追加前に必要量を計算し、頂点、インデックス、メッシュ、マテリアル、エンティティのいずれかが不足する場合は `BS_ERR_CAPACITY` を返す。失敗時は追加済みのエンティティ、メッシュ、マテリアル、頂点、インデックスをすべて巻き戻す。
- 上限: JSON の入れ子は 64 段、ノードの深さは 64、メッシュあたりの頂点数は `MAX_VERTICES`。BIN チャンクがない場合は空のバッファとして扱う。

#### 13.3.1 実装上の決定

- エラーコードの対応: 壊れた GLB、不正な参照、3 の倍数でないインデックス数や頂点数、`mode` 以外の矛盾は `BS_ERR_FORMAT`。GLB バージョンが 2 以外は `BS_ERR_VERSION`。`uri` 付きバッファ、複数バッファ、`bufferView.buffer` が 0 以外、`normalized: true`、スパース、三角形以外の `mode`、未対応の `componentType` や `type`、`buffers` 自体がない参照は `BS_ERR_UNSUPPORTED`。テーブル上限やエンジン容量の超過は `BS_ERR_CAPACITY`。頂点や法線のバイナリ値に NaN や無限大がある場合は `BS_ERR_RANGE`。
- テーブル上限: bufferView 256、accessor 512、mesh 64、node 256、メッシュあたりのプリミティブ 64。超えると `BS_ERR_CAPACITY`。
- GLB の全長はファイル長と一致していること。チャンクは境界を越えないこと。先頭チャンクは JSON で、JSON チャンクの重複は `BS_ERR_FORMAT`。BIN チャンクは省略可。JSON オブジェクトの後ろの空白は許容する。
- ノードの深さはルートを 0 とする。同じノードへの複数回の到達と循環は `BS_ERR_FORMAT`。`matrix` と TRS の同時指定は `BS_ERR_FORMAT`。`scene` の既定値は 0。
- `bufferView` がないアクセサは 0 埋めとして読む。`byteStride` は 4 以上 252 以下で、要素サイズ以上であること。インデックスアクセサでも `byteStride` を尊重する。`byteOffset` と `count` から計算した終端が `bufferView` に収まること（`count == 0` は `byteOffset <= byteLength`）。
- 属性の検証: POSITION と NORMAL は VEC3、TEXCOORD_0 は VEC2。インデックスは SCALAR かつ FLOAT 以外。頂点数は 1 以上。インデックスがない場合は頂点数が 3 の倍数。インデックス数の 0 は許容する（3 の倍数のため）。インデックス値は頂点数未満。
- 既定名の番号 N は 0 始まり（`Node N`、`Material N`、プリミティブ番号）。材質名とノード名は 256 バイトを上限としてデコードし、64 バイトへ UTF-8 境界で切り詰める。`glTF Default` は既存の同名マテリアルがあれば再利用する。
- ノードのエンティティ化:
  - メッシュを持ち、そのメッシュのプリミティブが 1 つのノード: ノード自身をメッシュエンティティにし、親ノードのエンティティを `entity_set_parent` で親にする。ローカル TRS、名前はノード名、`visible` と `castShadow` は真。メッシュ名は `ノード名:0`。
  - メッシュを持たないノード: Group エンティティ（`entity_add_group`、`visible` 1、`castShadow` 0）をノードのローカル TRS で作り、子ノードのエンティティをその Group の下に付ける。
  - プリミティブが 2 つ以上のノード: ノードのローカル TRS を持つ Group エンティティを作り、プリミティブごとに単位 TRS の子メッシュエンティティを Group の下に作る。子の名前は `ノード名:プリミティブ番号`、メッシュ名も同じ。
  - ルートノードのエンティティは親を持たない。

- 材質は glTF のマテリアル番号ごとに初回使用時に 1 回だけ取り込む。未使用のマテリアルは追加しない。名前付きマテリアルの spec は `mat_prepare` で正規化する。
- プリミティブの検証と計数（パス A）は適用前に行い、材質の JSON もパス A で検証する。エンジン容量の確認後に適用（パス C）を行い、失敗時はスナップショットへ巻き戻す。
- トップレベルのセクションは JSON 内の出現順に依存しない。まず全キーを走査して各配列の位置と件数を記録し、その後 buffers → bufferViews → accessors → meshes → nodes → scenes の依存順に解析する。各セクションの重複キーは `BS_ERR_FORMAT`。`scene` の値は走査時に読む。

#### 13.3.2 FBX / USD ホストローダー（M16）

FBX と USD は**ホスト側**でメモリ上の GLB にデコードし、既存の glTF ABI（`bs_gltf_import`）で取り込む。エンジン側の export / フォーマット版本は増えない（ABI 18 / SCENE 13 のまま）。デコーダを注入しないと `BS_ERR_UNSUPPORTED`（Draco と同型）。plain モードは `?scene=` を拡張子で振り分ける: `.fbx` → FBX、`.glb` / `.gltf` → glTF、`.usd` / `.usda` / `.usdc` → USD、その他 `.bscene`。

- **FBX**: ufbx（MIT・単一 C99 ファイル）を `native/fbx_decode/` に vendor、`bsf_open/mesh_count/mesh_info/mesh_data/close` + `bs_alloc/bs_reset/memory` を export。`build_wasm.sh` が import 無しの `dist/fbx_decode.wasm` を生成する。ufbx は double 計算で、f64→f32 はすべて境界に集約するため wasm とネイティブがビット単位で一致する。対応: ジオメトリ（64 バイト Vtx: pos3/nrm3/uv2/tangent4/color4）、評価済みローカル TRS のノード階層、Lambert/Phon フォールバック付き PBR マテリアル、埋め込み / 参照テクスチャ（名前は公開、取得はしない）、スキンデフォルマ（cluster → JOINTS_0/WEIGHTS_0 + IBM）、LINEAR/CUBIC アニメスタック。意図的未対応: blend shape / モーフ、デュアル Quaternion スキニング、スキンメッシュの面別マテリアル分割、ライト / カメラ / コンストレイント。
- **USD**: `web/usd_decode.js` は pure-JS のリーダで、Pixar crate `.usdc` 0.4.0-0.8.0（LZ4 構造セクション、intcode インデックス配列、圧縮 int/float 配列、u64 サイズ）と ASCII `.usda` を読む。対応: Xform（+TimeSamples）、Mesh（三角化、法線、`primvars:st`）、UsdPreviewSurface（+接続テクスチャ）、material:binding、skel:rootJoint スキニング。意図的未対応: USDZ、コンポジションアーク（references / subLayers / payloads / variants / inherits / specializes）、SkelAnimation 評価、サブディビジョン、非 LINEAR スプライン、UV transform 入力、外部テクスチャ読み込み、upAxis 変換、ライトスキーマ。
- **ゲート**: `tests/parity.py` は同一アセット（`tests/fixtures/usd/cross.glb/fbx/usda/usdc`）を 4 ローダーで WebGL2 ホスト描画し、GLB 基準の lit スクリーンショットを §11.9 閾値で比較する。

### 13.4 JSON 基盤

- エンジンは動的確保なしのカーソル方式 JSON リーダとライタを使う。
- 対応: オブジェクト、配列、文字列（`\"`、`\\`、`\/`、`\b`、`\f`、`\n`、`\r`、`\t`、`\uXXXX` を UTF-8 に変換）、数値（整数、小数、指数）、`true`、`false`、`null`。
- オブジェクトのキー重複は `BS_ERR_FORMAT`。配列とオブジェクトの入れ子はシーンとマテリアルで 32 段、glTF で 64 段。
- 未知のキーは値を読み飛ばして無視する。
- 数値の範囲は有限であること。NaN や無限大は不可。
- 書き出しの `f32` は、10 進で最大 9 桁の有効数字を使い、必要なら指数表記にする。読み戻すと元の `f32` とビット単位で一致すること。

## 14. エディタ UI

### 14.1 画面構成

- 画面に表示する文言（ボタン、ラベル、通知、エラー、`aria-label`、`title`）はすべて英語にする。HTML は `<html lang="en">` とし、日本語コードコメントと日本語向けドキュメントを除き、ユーザーに表示する文字列に日本語を含めない。
- 上部バー（高さ 48px）: 左に「BLOODSTONE」のワードマークと状態表示、中央に再生制御、右に表示モード切替（4 ボタン: `Lighting` / `Albedo` / `Normal` / `Shadow`）、エディタ切替（`Editor`）、新規・読み込み・保存（`New` / `Load` / `Save`）。
- ショーケース表示: 上部バーはブランド、再生制御、表示モード、エディタ切替だけを残す。下部中央に操作ヒント `Left drag: orbit · Right drag / Shift + drag: pan · Wheel: zoom · Space: play / pause · 1–4: display mode` を出す。
- エディタ表示: 左パネル（幅 260px、見出し `Scene`、件数 `N items`）、中央 3D ビュー、右パネル（幅 320px、見出し `Inspector`）。
- 下部ステータスバー（高さ 24px）: FPS、p95（直近 300 フレームの 95 パーセンタイルフレーム時間、ms、` · p95 <値> ms` 形式）、`Entities <N>`、`Bodies <N>`、`Substeps <N>`、バックエンド名（`WebGL2`）、実行状態（`Running` / `Paused`）。FPS は直近 300 フレームの平均から求める。値は 200ms ごとに更新する。
- 900px 未満では左右パネルをオーバーレイの引き出しにし、上部バーに `Scene` / `Inspector` ボタン（`aria-label` は `Open scene list` / `Open inspector`、`title` は `Scene list` / `Inspector`）を追加する。360px 幅まで崩れないこと。520px 未満ではボタンをアイコンのみにし、`aria-label` と `title` で名前を示す。閉じた引き出しは画面外に置くが、横スクロールを発生させない。520px 未満ではステータスバーの p95、ボディ数、サブステップ数を隠し、FPS・エンティティ数・バックエンド名・実行状態を残す。

### 14.2 再生制御とショートカット

- 再生・一時停止ボタン、ステップボタン（`Step`）、リセットボタン（`Reset`）、自動周回トグル（`Auto-orbit`）を置く。
- 再生状態は文言（`Running` / `Paused`）とアイコン（Pause、Play）の両方で示す。再生ボタンの `aria-label` は実行中 `Running (press to pause)`、一時停止中 `Paused (press to play)`、`title` は実行中 `Pause (Space)`、一時停止中 `Play (Space)` とする。
- Space: 再生・一時停止。`.`: ステップ。R: リセット。A: 自動周回。1〜4: 表示モード。Esc: 選択解除。Delete または Backspace: 選択中のエンティティを削除（エディタのみ）。
- 入力欄、テキストエリア、セレクト、カラー入力にフォーカスがあるときはショートカットを無効化する。
- リセットは物理リセットのみを行い、カメラは動かさない。

### 14.3 シーン一覧

- アクティブなエンティティをインデックス順のフラットな一覧として並べる。親子関係は並び順を変えず、祖先の連鎖の深さ（最大 64 段）に応じて左インデントを `min(depth, 6) × 10px` 付ける（`padding-left` はインデントが 0 より大きいとき `2 + indent` px）。
- 各行は表示切替ボタン（Eye / EyeOff、`aria-label` は `Hide <名前>` / `Show <名前>`、`title` は `Hide` / `Show`）、名前、削除ボタン（Trash2、`aria-label` は `Delete <名前>`、`title` は `Delete`）を持つ。メッシュを持たないグループ行には表示切替と名前の間に目印（`row-mark`、`title` は `Group`、13px のフォルダアイコン、`aria-hidden="true"`）を置き、行に `entity-row-group` クラスと `data-group="true"` を付ける。選択行は `selected` クラスと左 2px のアクセント色の縁取りで示す。表示切替ボタンの `aria-pressed` とラベルは、インスペクタの `Visible` チェックボックスと同じ状態を反映する。
- 行をクリックすると選択し、インスペクタを更新する。3D ビューのクリック選択も同じ状態を使う。
- `Add` メニュー（ボタンの `title` は `Add entity`、`aria-haspopup="menu"`、`aria-expanded` を持つ）: `Sphere`、`Box`、`Plane`、`Torus`（`bs_scene_spawn_primitive`）と `Group`（`bs_entity_add_group`、メッシュを持たないルートノード）。Esc またはメニュー外のポインタ押下で閉じる。プリミティブ追加後はそのエンティティを選択し、`<名前> added.` を通知する。グループ追加後はそのエンティティを選択し、`Group added.` を通知する。
- `Import glTF` ボタン（`title` は `Import glTF (.glb)`）: `.glb` を選び、`bs_gltf_import` を呼ぶ。成功後は一覧を再取得し、`Added <N> entities from glTF.` を通知する（`N` はグループを含む追加エンティティ数）。
- 削除は選択を解除し、`Entity deleted.` を通知し、一覧を再取得する。
- シーン一覧は下部にスクロールし、256 件でも高さを超えない。
- 選択がないときは `No entities.` を表示する。

### 14.4 インスペクタ

選択中エンティティについて次を編集できる。セクションの順は Name、Transform、Hierarchy、Display、（メッシュあり: Rendering、Material、Physics / メッシュなし: Group）、続いて選択の有無にかかわらず Simulation、Cameras、Lights とする。値の変更は毎フレームにまとめて ABI へ送る。

- **Name**: テキスト入力（`maxlength="64"`、UTF-8 で 64 バイトを超える分はコア側で切り詰める）。Enter またはフォーカスアウトで確定。空文字（または空白のみ）は不可で、元の名前に戻して `Name cannot be empty.` を通知する。確定後はシーン一覧を更新する。
- **Transform**: Position XYZ（数値、単位 m、刻み 0.05）、Rotation XYZ（度、刻み 1、範囲 -180〜180）、Scale XYZ（数値、刻み 0.05、最小 0.01）。度とクォータニオンの変換は UI 側で行う。
- **Hierarchy**:
  - `Parent` セレクト（`insp-parent`）: 先頭に `None (root)`（値 -1）、続いて選択中エンティティ自身とその子孫を除くすべてのアクティブエンティティをインデックス順に並べる。グループには `<名前> (group)` と付記する。変更で `bs_entity_set_parent` を呼び、失敗時は元の値へ戻してエラーを通知する。成功時は一覧とインスペクタを更新し、`Parent updated.` を通知する。
  - `Layer` 数値入力（`insp-layer`、1〜65535、刻み 1、`aria-label` は `Layer (1 to 65535)`、単位表示は `bit mask (1–65535)`）: 範囲外または非数値は元の値へ戻して `Layer must be between 1 and 65535.` を通知する。変更は `bs_entity_set_layer` を呼ぶ。
- **Display**: `Visible` チェックボックス。メッシュを持つエンティティには `Cast shadow` チェックボックスも表示し、メッシュを持たないエンティティには表示しない。
- **Rendering**（メッシュあり）: メッシュの種類 `Mesh type` を表示（読み取り専用、`Plane` / `Box` / `Sphere` / `Torus` / `Other (<N> vertices)`）。`Material` 選択ドロップダウン。マテリアルの `Duplicate` ボタン（`title` は `Duplicate and assign the material`、`base` 名のコピーを作り、選択エンティティに割り当てる）、`Export` ボタン（`title` は `Export the material as .bmat`、`.bmat` をダウンロード）、`Import` ボタン（`title` は `Import a material from .bmat`、`.bmat` を読み込み、選択エンティティのマテリアルを差し替える）。
- **Material**（メッシュあり）: 種別ごとに見出し `Material (PBR)` / `Material (Grid)` / `Material (Plasma)` で次を表示する。
  - 共通: `Base color`（カラーピッカーと sRGB 16 進テキスト）、`Metallic`（0〜1）、`Roughness`（0〜1）、`Emissive color`、`Emissive strength`（0〜16）。
  - grid: `Cell size`（0.1〜10）、`Line strength`（0〜4）、`Major line strength`（0〜4）、`Fade distance`（1〜60）。
  - plasma: `Speed`（0〜6）、`Spatial scale`（0.1〜8）、`Rim exponent`（0.5〜6）、`Pulse depth`（0〜1）。
  - マテリアルは複数エンティティで共有される。編集は参照する全エンティティに反映される。
- **Physics**（メッシュあり）: ボディがなければ `This entity has no physics body.` と `Add physics body` ボタン（`title` は `Build a physics body from the mesh shape`）を表示する。メッシュ形状を判定できない場合は `Could not determine a body shape from this mesh.` を通知する。押すとメッシュから形状を決める（球プリミティブは球、平面は静的平面、それ以外は境界ボックスから直方体）。サイズは現在のスケールから計算し、球と直方体は動的ボディとして追加して `Physics body added.` を通知する。ボディがあれば `Type`（`Dynamic`・`Static`・`Kinematic`。キネマティックは角速度編集可）、`Mass`（kg、0.01〜1000）、`Restitution`（0〜1）、`Friction`（0〜2）、`Linear damping`（0〜10）、`Angular damping`（0〜10）、`Angular velocity`（rad/s）を編集でき、`Remove physics body` ボタン（`title` は `Remove the physics body`、通知は `Physics body removed.`）を表示する。`Shape` と半径・半長（` · radius <値> m` / ` · half extents <値> × <値> × <値> m`）は表示のみ。物理プロパティの変更は、現在の姿勢を初期姿勢としてボディを作り直す（速度はリセットされる）。質量が 0 のボディを動的へ切り替えたときは、質量を 1 にしてから作り直す。親を持つエンティティにボディがある場合は、`bs_entity_set_body` の `BS_ERR_STATE` をエラーとして通知する。
- **Group**（メッシュなし）: `Group` 見出しと注記 `Group nodes have no mesh. Transforms and visibility apply to child entities.` を表示する。
- **Simulation**（選択なしでも表示）: `Gravity Y`（m/s²、-30〜0）、`Restitution scale`（0〜1.5）、`Time scale`（0〜2）、`Enable pulse` チェックボックス。
- **Cameras**（選択なしでも表示）: 見出しは `Cameras (<使用中のスロット数>)`。使用中のスロット順に項目を並べ、各行は `${種類} #${スロット}`（種類は `Orbit` / `Perspective` / `Orthographic`）、`Use` ボタン（アクティブなカメラでは `Active` 表示で無効、`title` はアクティブ時 `Active camera`、それ以外 `Make this the active camera`）、`Remove` ボタン（使用中のカメラが 1 件のときは無効で `title` は `The last camera cannot be removed`、それ以外は `Remove this camera`）を持つ。`Use` は `bs_camera_set_active` を呼び、`Active camera: <種類> #<スロット>.` を通知する。`Remove` は `bs_camera_remove` を呼び、`Camera removed.` を通知する（アクティブカメラを削除した場合は、残っている中で最も小さいスロットがアクティブになる）。
  - アクティブカメラが orthographic のとき: `Ortho height` スライダー（`insp-cam-<スロット>-ortho`、単位 `m (0.5–40)`、0.5〜40、刻み 0.1、`bs_camera_set_ortho`）。
  - アクティブカメラが perspective のとき: `Field of view` スライダー（`insp-cam-<スロット>-fov`、単位 `deg (10–150)`、10〜150、刻み 1、`bs_camera_set_transform` で FOV だけを更新）。
  - アクティブカメラが orbit のとき: 注記 `Use the viewport to orbit, pan, and zoom.` を表示する。
  - アクティブカメラが非 orbit で orbit カメラが存在するとき: `Match orbit view` ボタン（`btn-cam-match-<スロット>`、`title` は `Copy the orbit camera position and angles`）を表示し、orbit カメラの eye・target・FOV・near・far・ortho height をアクティブカメラへ写して `Camera matched the orbit view.` を通知する。
  - 下部に `Add perspective` と `Add orthographic` ボタン（`title` は `Add a perspective camera` / `Add an orthographic camera`）を置く。`bs_camera_add(kind, 0)` で追加した後、orbit カメラの eye・target・FOV・near・far と現在の ortho height を写し、そのカメラをアクティブにして `Perspective camera added.` / `Orthographic camera added.` を通知する（8 スロットを超える追加は `BS_ERR_CAPACITY` のエラー通知になる）。
- **Lights**（選択なしでも表示）: 見出しは `Lights`。アクティブなスロット順にカードを並べ、カードは見出し `${種類} #${スロット}`（種類は `Directional` / `Point` / `Spot` / `Hemisphere`）と `Remove` ボタン（`title` は `Remove this light`、`bs_light_remove`、`Light removed.` を通知）、カラーピッカー（ラベルは hemisphere では `Sky color`、それ以外は `Color`）、hemisphere には `Ground color` のカラーピッカー、`Intensity` スライダー（directional / hemisphere は 0〜10 刻み 0.05、point / spot は 0〜100 刻み 0.5、単位表示は `0–<最大値>`）、directional と spot には `Cast shadow` チェックボックスを持つ。編集は `bs_light_read` の 24 語を書き換えて `bs_light_set` に送る。ライトがないときは `No lights.` を表示する。下部に `Add spot`（kind 2、位置 (2.5, 4, 2.5)、色 (1, 0.95, 0.85)、強度 30、範囲 14、方向 (-2.5, -3, -2.5)、inner cos 18°、outer cos 32°、`Spot light added.` を通知）と `Add hemisphere`（kind 3、sky (0.5, 0.65, 0.9)、強度 0.6、ground (0.25, 0.2, 0.15)、`Hemisphere light added.` を通知）ボタンを置く（`title` は `Add a spot light` / `Add a hemisphere light`）。種類ごとの上限（§6.4.7）を超える追加は `BS_ERR_CAPACITY` のエラー通知になる。
- **選択なし**: `Select an entity` と Simulation、Cameras、Lights を表示する。

### 14.5 マテリアルとファイル操作

- 起動時にまず `bs_demo_build` を呼び、その後 `materials/index.json` に列挙された `.bmat` を `bs_material_import` で登録する。名前が一致するものは上書きされ、組み込み値と同じ値になる。`index.json` に追加のマテリアルがあればエディタの選択肢に加わる。`index.json` の形式は `{"materials": ["名前", ...]}` とし、各名前は `materials/<名前>.bmat` に対応する。
- 新規シーンは `bs_scene_default` を呼び、選択を解除し、パネルを更新する。
- 保存は `bs_scene_save` の結果を `scene.bscene` としてダウンロードする。保存形式は version 6 で、カメラプール、ライト種別、階層（`parent`）、レイヤー、テクスチャ（サンプラー含む）、環境・フォグ・背景、クリップ / プレイヤー / スキン / モーフを含む（§13.2）。保存結果が `MAX_SCENE_BYTES`（8MiB）以上のときは `bs_scene_save` が `BS_ERR_CAPACITY` を返し、エラーを通知する。
- 読み込みは `.bscene` を読み、`bs_scene_load` を呼び、メッシュ・テクスチャ・環境を再同期して一覧とインスペクタを更新する。version 1〜6 の `.bscene` は同じパーサーで読み込む（§13.2）。
- マテリアル書き出しは `bs_material_export` の結果を `<name>.bmat` としてダウンロードする。取り込みは `.bmat` を読み、`bs_material_import` を呼び、ドロップダウンを更新して選択エンティティに適用する。
- ファイル読み込みは 8MiB を超えるファイル（`size > 8 * 1024 * 1024`）を UI 側で拒否する（コア `MAX_SCENE_BYTES` と同じ、§13.2）。glTF 埋め込み画像の復号バッファは 4MiB 上限。8MiB 以下は受け付けたうえで内容を検証し、不正ならエラー通知を出す。エラー通知は自動では消さない。成功通知は約 4 秒で消える。
- すべての失敗（容量、形式、読み込みエラー、WebGL エラー）は上部中央の通知領域に英語で表示し、閉じるボタン（`aria-label` は `Close notification`、`title` は `Close`）を付ける。通知は `role="status"`、エラーは `role="alert"`。

### 14.6 3D ビュー操作

- 左ドラッグ: 周回（`bs_camera_orbit`）。
- 左ドラッグで移動量が 4px 未満のまま離した場合: クリックとみなし、`bs_pick`（三角形交差、アクティブカメラのレイヤーマスクで絞り込み、§10.2）で選択する。
- 右ドラッグまたは Shift + 左ドラッグ: パン（`bs_camera_pan`）。
- ホイール: ズーム（`bs_camera_zoom`）。`preventDefault` でページスクロールを止める。
- タッチ: 1 本指ドラッグで周回、2 本指ピンチでズーム、2 本指ドラッグでパン。ピンチとパンの同時判定は 2 本指の重心移動と距離変化から行う。
- ポインタ操作中は `bs_camera_tick` に `input_hold = 1` を渡し、自動周回を止める。離した後は自動周回フラグが有効なら再開する。

### 14.7 見た目とアクセシビリティ

- 色トークン: 背景 `#0b0d11`、パネル `#12151c`、境界 `#262b36`、本文 `#e7e9ee`、補助 `#9aa3b2`、アクセント `#5cc8d8`、危険 `#ff6b6b`。
- フォント: `system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif`（英語文言はラテン文字の字形で表示し、日本語フォントは必須ではない）。数値は `ui-monospace, "SF Mono", monospace`。
- パネルは角丸 8px、1px の境界線、半透明にしない。絵文字とグラデーション装飾は使わない。
- フォーカスは 2px の `#7ad7e6` のアウトラインと 2px のオフセットで示す。フォーカスリングを消さない。
- アイコンボタンには `aria-label` と `title` を付ける。アイコンのみで状態を伝えない。
- スライダーと数値入力には対応する `label` と単位を付ける。変更は `input` イベントで反映するが、数値の妥当性検査は `change` でも行う。
- `prefers-reduced-motion: reduce` のとき、自動周回の初期値を 0 にし、UI の `transition` と `animation` を無効にする。3D の物理演算はユーザーが再生を押した場合のみ進む。
- 色のコントラストは、補助テキスト `#9aa3b2` とパネル `#12151c` で 4.5:1 以上を確保する。アクセント色は境界線や選択表示に使い、本文には使わない。
- スクリーンリーダー向けに、キャンバスに `aria-label="3D view"`、状態バーに `aria-live="polite"` を付ける。

## 15. ネイティブビューア

### 15.1 ウィンドウと HUD

- ウィンドウタイトルは `Bloodstone`、初期サイズ 1280×800、最小 640×400、リサイズ可能。
- MTKView を全面に置き、その上に高さ 44px の HUD バーを重ねる。HUD は不透明な暗色（`#12151c`）で、左から `Pause` / `Play`（実行中は `Pause`、一時停止中は `Play`）、`Step`、`Reset`、`Auto-orbit` ボタン、表示モードのポップアップ（`Lighting` / `Albedo` / `Normal` / `Shadow`）、右側に `Selected: <名前>`（選択なしは `Selected: none`）、`Entities <N> · Bodies <N> · Substeps <N>`、FPS と p95（95 パーセンタイルフレーム時間、ms、`<FPS> fps · p95 <値> ms`）を表示する。HUD と CLI・エラー表示の文言は英語にする。
- HUD は H キーで表示・非表示を切り替える。マウス操作は HUD の外でのみ 3D ビューへ渡す。
- メニューはアプリ名と `Quit Bloodstone` だけの最小構成。アプリケーションポリシーは Regular。
- ボタンの状態とショートカットは Web と同じ。選択は HUD に名前を出す。
- ポータブル OpenGL ホストでは表示モードのポップアップの代わりに循環ボタンを使う（§11.10）。

### 15.2 入力

- 左ドラッグで周回、右ドラッグまたは Shift + 左ドラッグでパン、スクロールでズーム。
- クリック（移動 4px 未満）でピックし、選択を更新する。
- キー: Space、`.`、R、A、1〜4、Esc、H。テキスト入力はないため常に有効。
- ポインタ操作中は自動周回を止める。
- ウィンドウのバックグラウンド色と HUD の文字色は 14.7 の色トークンに合わせる。

### 15.3 フレームループ

- `MTKViewDelegate` の `drawInRect:` で描画する。前フレームからの経過時間を 0.05 秒にクランプし、`bs_camera_tick` と `bs_physics_step` を呼ぶ。
- `MTKView` の `preferredFramesPerSecond` をディスプレイの最大リフレッシュレート（`screen.maximumFramesPerSecond`、macOS 12 以降）に合わせる。
- フレームパケットは `malloc` した `BS_FRAME_MAX_WORDS`（131072）語のバッファに `bs_build_frame(w, w, h, 1, out)` で書く。
- 描画後に選択 AABB の線分を描く。AABB は `bs_entity_read` と `bs_mesh_info` から作る。
- FPS は直近 300 フレームの平均、p95 は同じ 300 フレームの 95 パーセンタイルフレーム時間として、0.5 秒ごとに HUD へ出す（`"<FPS> fps · p95 <値> ms"`、区切りは U+00B7。フレームがまだないときは `-- fps`）。エンティティ数、ボディ数、サブステップ数も `Entities <N> · Bodies <N> · Substeps <N>` として HUD に出す。
- 300 フレームを計測した時点で、`perf: frames=300 avg_ms=<値> p95_ms=<値> max_ms=<値> fps=<値> substeps=<値>` を標準出力へ 1 回書いてフラッシュする。
- 同じタイミングで `perf-detail: cpu_avg_ms=<値> cpu_p95_ms=<値> gpu_avg_ms=<値> shadow_passes=<値> shadow_skips=<値>` も 1 回書く。CPU 時間は描画開始からコマンドバッファ提出までの `drawInRect:` 内の処理から、描画可能テクスチャ取得（`currentDrawable` と `currentRenderPassDescriptor`）の待ち時間を除いたもの、GPU 時間は `MTLCommandBuffer` の `addCompletedHandler:` で集計した `GPUEndTime - GPUStartTime` の平均、影の回数はレンダラーの累計。
- `drawInRect:` の本体は `@autoreleasepool` で囲む。フレームパケットは再利用可能な 1 個の `BS_FRAME_MAX_WORDS` 語バッファに書く。
- シーンパスのフレーム共通ユニフォーム（`MainFrameUniforms`、1456 バイト）はパスごとに `fragment` のバッファ 0 へ 1 回だけ書き、マテリアル表をバッファ 2 へ、インスタンス固有ユニフォーム（`MainInstanceUniforms`、64 バイト）はインスタンスごとにバッファ 1 へ書く（§11.8）。不透明→半透明の 2 パスで、ブレンドはパイプライン、深度書き込みは深度ステンシル状態、カリングはエンコーダ状態でマテリアルごとに切り替える。影パスは `shadow_count` 個のスロットごとに別のレンダーエンコーダで描き、入力が変わらないフレームはスキップする（§11.1、§11.8）。

### 15.4 コマンドラインとオフスクリーン

```
bloodstone-view [--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>]
                [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]
```

- 引数なし: ショーケースをウィンドウで表示する。
- `--offscreen`: ウィンドウを開かずに描画し、PNG を書き出す。`--width` と `--height` の既定は 800×600。
- `--steps N`: シーン構築の後、`bs_physics_step_once` を N 回実行してから描画する（自動周回なし、カメラ既定、時刻はステップ分進んだ値）。`--scene` や `--gltf` と同時に指定した場合は、読み込み・取り込みの後に N 回実行する。
- `--scene`: `.bscene` を読み込む。読み込み後の一時停止状態を保ち、`--steps` がなければ追加のステップを実行しない。
- `--gltf`: `.glb` を読み込んで `bs_gltf_import` で追加する。`--scene` と同時なら読み込んだ後に追加し、`--gltf` だけなら空のシーンへ追加する（デモは構築しない）。
- `--view`: 表示モード。既定は `lit`。
- 終了コード: 0 成功、2 引数不正、3 Metal 初期化失敗、4 シェーダーコンパイル失敗、5 Blood エラーまたはトラップ、6 画像書き出し失敗、7 シーンまたは glTF の読み込み失敗。
- PNG は RGBA8、アルファ 1、sRGB カラープロファイルで、行順は上から下。
- オフスクリーンでは MSAA なし、`clip_zero_to_one = 1`。

## 16. エラー処理と境界

- すべてのインデックス引数は、対象配列の現在の件数またはスロット数と照合する。範囲外は `BS_ERR_RANGE`。非アクティブなエンティティの読み出しはゼロ埋めで成功する。
- カメラ引数: インデックス範囲外・NaN は `BS_ERR_RANGE`。`bs_camera_set_transform` は orbit カメラに `BS_ERR_STATE`、`near <= 0`・`far <= near`・`fov <= 0.01`・`fov >= 3.14159`・`ortho_h <= 0.001` に `BS_ERR_RANGE` を返し、位置と注視点は ±1e6 にクランプする。`bs_camera_set_ortho` は正射以外に `BS_ERR_STATE`、`height <= 0.001`・`near <= 0`・`far <= near`・NaN に `BS_ERR_RANGE` を返す。ピッキング・レイキャストの NaN や長さ 2 乗 1e-12 未満の方向は `BS_ERR_RANGE`。
- 名前は UTF-8 で `MAX_NAME_BYTES`（64）バイトまで。`bs_entity_set_name` は超過を `BS_ERR_RANGE` で拒否し、シーン読み込みと glTF 取り込みは 64 バイト境界で切り詰める（§13.3.1）。
- 階層: `bs_entity_set_parent` は自分自身・循環・祖先連鎖 64 段超・アクティブなボディを持つ子への設定を `BS_ERR_STATE`、非アクティブまたは範囲外の親を `BS_ERR_RANGE` で拒否する。`bs_entity_set_body` は親を持つエンティティに `BS_ERR_STATE`、必要な長さ（16 語）未満の入力に `BS_ERR_BUFFER_TOO_SMALL` を返す。
- ライト: 種類ごとの上限（方向 4、点 8、スポット 8、半球 2、合計 22）を超える追加は `BS_ERR_CAPACITY`、`range <= 0` や範囲外の cone 角は `BS_ERR_RANGE`。`bs_light_set` は対象スロット自身を上限計算から除く。
- スライスの長さが仕様より短い場合は `BS_ERR_BUFFER_TOO_SMALL`。`bs_raycast` は出力が 2 語（1 ヒット分）未満で `BS_ERR_BUFFER_TOO_SMALL`。
- `bs_scene_load` と `bs_gltf_import` は失敗時に元のシーンを保つ。`bs_scene_load` は 2 パス検証、`bs_gltf_import` は追加分の巻き戻しで保証する。`bs_scene_load` の入力サイズ上限は `MAX_SCENE_BYTES`（8MiB）で、超過は `BS_ERR_CAPACITY`。`bs_scene_save` は出力バッファが 8MiB 以上なら `BS_ERR_CAPACITY`。`bs_scene_load` は version 1・2・省略のいずれも受け付け、その他は `BS_ERR_VERSION`、`format` 不一致は `BS_ERR_FORMAT`。
- 物理計算の結果が非有限になった場合、そのボディの速度を 0 にし、位置と姿勢を直前の有効値へ戻してスリープさせる。NaN を `World` に残さない。
- フレーム生成時、`width` や `height` が 0 なら `BS_ERR_RANGE`。out が `bs_frame_max_words()`（131072 語）より短ければ `BS_ERR_BUFFER_TOO_SMALL`。フレームパケットは version 2（§6.5）。
- ホストは Blood 呼び出しのトラップを捕まえ、現在の操作を中止して通知を出す。状態が不明な場合は `bs_demo_build` または `bs_scene_load` で復帰する。
- エラーコードから UI メッセージへの対応（Web の `errorMessage`、Metal と OpenGL の `bs_error_message` で同じ英語文言を使う）:

| コード | UI メッセージ |
| --- | --- |
| `BS_ERR_FORMAT` | `Invalid file format.` |
| `BS_ERR_VERSION` | `Unsupported version.` |
| `BS_ERR_CAPACITY` | `Capacity limit reached (vertices, indices, meshes, materials, entities, bodies, or lights).` |
| `BS_ERR_RANGE` | `Value or index is out of range.` |
| `BS_ERR_BUFFER_TOO_SMALL` | `Output buffer is too small.` |
| `BS_ERR_UNSUPPORTED` | `Unsupported feature.` |
| `BS_ERR_STATE` | `Cannot perform this action in the current state.` |
| その他 | `Unknown error (code <N>).`（コード不明時は `Unknown error.`） |

## 17. テストと検証

### 17.1 Blood 単体テスト（`blood test`）

- JSON: 数値、文字列エスケープ、`\uXXXX`、入れ子、キー重複エラー、深さ制限、未知キーの読み飛ばし。
- 文字列・数値: 64 バイト（`MAX_NAME_BYTES`）の UTF-8 切り詰めと名前、f32 の 10 進往復、base64 の往復と不正入力。
- プリミティブ: 頂点数、インデックス数、境界、法線の正規化、容量超過の拒否。
- ECS: 追加、削除、再利用、名前、トランスフォーム、ボディ同期、削除時のボディ無効化。
- ABI と階層（M1）: `bs_abi_info` の 32 語（バージョン、容量、フレームのセクション表、31 語未満で `BS_ERR_BUFFER_TOO_SMALL`）、`entity_add_group`、エンティティ名、親子の設定・循環・深さ 64 超・ボディ付き子の拒否、親削除時の付け替え、レイヤー、ワールド行列。
- カメラ: 周回・パン・ズームのクランプ、行列の有限性、ピッキングの最近交差と AABB 精緻化。M1 でカメラプール（8 スロット、orbit / perspective / orthographic の追加・削除・アクティブ切替・レイヤー・正射高さ・非 orbit の transform）と三角形レイキャスト・ピック（最近傍、レイヤー、最大距離、正射）を追加。
- 物理:
  - 球と球の正面衝突で運動量が保存される。
  - 球が静止平面に落ちて 3 秒後に貫通せず、跳ね返り係数に応じた高さで静止または減衰する。
  - 球と OBB のめり込みが正しく押し戻される。
  - OBB と平面の多点接触で箱が傾かない。
  - OBB と OBB の軸分離と面接触のマニフォールド点数が期待どおり。
  - 動的ボックスが静的ボックスと床の上で安定し、速度が発散しない。
  - キネマティックボックスが回転して球を押す。
  - 2 回実行の決定性（全ボディの位置、姿勢、速度のビット一致）。
  - 300 ステップ後の全値が有限。
- 改訂番号: `entity_set_flags`、`entity_set_mesh`、`entity_set_name`、`entity_set_parent`、`entity_set_layer`、`entity_set_transform`、エンティティの追加・削除、`light_add`、`light_set`、`light_remove`、カメラ操作（orbit / pan / zoom / tick / reset / set_auto / add / remove / set_active / set_layers / set_transform / set_ortho）は `scene_revision` を増やし、`mesh_revision` は増やさない。`mesh_add_primitive` は `scene_revision` と `mesh_revision` を、`mesh_clear_all` と `scene_clear` は `mesh_revision` を増やす。`material_add`、`material_import`（同名更新を含む）、`material_clear_all`、`entity_set_material` は `scene_revision` と `material_revision` を、`material_set` は `material_revision` だけを増やす。フレームパケットの予約語は 0 のまま。
- マテリアル: 既定値、クランプ、`.bmat` 往復、未知 kind の拒否、同名更新（`material_revision` の更新を含む）。
- ライトと影（M1）: 4 種ライトの既定値・クランプ・レイヤー・上限（方向 4 / 点 8 / スポット 8 / 半球 2、合計 22、削除で枠が空く）、`light_read` / `light_set`（対象自身を上限から除く）/ `light_remove`、フレーム v2 のセクション表・ライト 24 語・影 2 スロット（ライト番号、VP、texel とバイアス）・レイヤーの絞り込み・予約語 0、ライト 32 スロットとインスタンス 1024 件の容量境界。
- シーン: `bs_scene_save` と `bs_scene_load` の往復、壊れた JSON で元のシーンが不変、容量超過の拒否。M1 でシーン v2（カメラプール、ライト 4 種、階層、Group、レイヤー、影）の往復と version 1 の読み込みを追加。
- ショーケース: `bs_demo_build` 後のエンティティ数 34、ボディ数 31、メッシュ数 4、マテリアル数 13、ライト数 2、インスタンス数 34、`bs_demo_build` のマテリアル値が表 7.2 と一致。

### 17.2 Node ABI テスト（`tests/abi.test.mjs`）

1. `dist/bloodstone.wasm` を読み込み、インポートなしでインスタンス化する。
2. `bs_abi_version() == 8`、`bs_abi_info` の 32 語（バージョン、容量、フレームのセクション表）、`bs_world_size()`、`bs_frame_max_words() == 131072` を確認する。
3. `blood_alloc(size, 16)` で `World` と各バッファを別領域に確保する。
4. `bs_world_init`、`bs_demo_build`、`bs_world_state`、`bs_build_frame(w, 800, 600, 0, out)` を実行し、フレーム v2 のヘッダ、セクション表、ライト（24 語）、マテリアル表、インスタンス（32 語）の行列とマテリアル値を検証する。
5. 180 ステップの `bs_physics_step_once` を 2 回実行し、エンティティ読み出しの結果がビット一致することを確認する。
6. `bs_mesh_info` と `bs_mesh_read` でメッシュデータを取得し、頂点長、インデックス範囲、法線長を確認する。
7. `bs_scene_save` → `bs_scene_load` 往復で、状態（カメラプール、ライト、階層、レイヤー、影を含む）とフレームパケットが一致することを確認する。
8. `bs_scene_load` に壊れた入力（version 不一致、範囲外参照、自己親、循環、親を持つボディ、容量超過など）を渡し、状態が変わらないことを確認する。
9. `assets/sample.glb` を `bs_gltf_import` し、メッシュ、エンティティ、マテリアル、トランスフォームに加えて階層（単一プリミティブのメッシュノードと Group）が保持されることを確認する。
10. `bs_material_export` → `bs_material_import` 往復と、全マテリアル `.bmat` の値一致を確認する。
11. 無効インデックス、短いバッファ、NaN、巨大な名前、切り詰めたファイルで、エラーコードが返り状態が壊れないことを確認する。
12. `scene_revision` と `mesh_revision`、`material_revision` が分離して増えること（フラグ・メッシュ割り当て・名前・ライト・カメラ操作は scene、メッシュ追加・消去は mesh、マテリアル変更は material）と、影/マテリアルのキャッシュが各改訂番号で無効化されること、フレームパケットの予約語が 0 であることを確認する。
13. M1 の ABI 2 機能: 階層（親子、グループ、循環・深さ・ボディ付き子の拒否、ワールド行列）、レイヤー、カメラプール（追加・削除・アクティブ・正射・レイヤー）、三角形レイキャストとピック、ライト 4 種と種類ごとの上限、影 2 スロットとフレーム v2 のセクション表を確認する。

### 17.2.0 M3 テスト（`tests/m3.test.mjs`）

1. インスタンサ 1024 = フレームのバッチ 1 件・行列 1024、capacity 超過は `BS_ERR_CAPACITY`、`set_count` で行列数追従。
2. LOD のカメラ距離選択と影の最上位 LOD。
3. パーティクルの xorshift 決定性（2 回実行ビット一致）。
4. スプライト / ポイント / ラインのフレームセクションと容量・偶数制約。
5. RT / ポスト / カメラバインドの往復。
6. `.bscene` v4 往復（instancers / lods / sprites / points / lines / particles）。

### 17.2.1 M2 テスト（`tests/m2.test.mjs`）

1. テクスチャ登録・上限・改訂番号: 63 スロット、64 件目は `BS_ERR_CAPACITY`、削除で枠が空く、寸法 0 / 1025 は `BS_ERR_RANGE`、1024×1024 は確保できる。
2. ミップ: 4×4 で 3 段、ボックスフィルタの値、1×1 は 1 段、範囲外 level は null。
3. マテリアル v2 の export / import 往復（32 語一致）と v1 `.bmat` の読み込み。
4. `.bscene` v3 往復: テクスチャ画素、環境キューブ、フォグ、背景、ヘッダの fog / bg / env 語が一致。
5. legacy `scene_v2.bscene` の読み込み。
6. フレームの不透明元順・半透明遠→近ソート・予約語 0。
7. マテリアル 256 / テクスチャ 256×256（9 ミップ）の容量境界。

### 17.2.2 デコーダテスト（`tests/image_decode.test.mjs`）

- `dist/image_decode.wasm` はインポート 0・エクスポート 4。PNG / JPEG の RGBA8 復号が Pillow と一致、1024 超は拒否、壊れた入力はエラー。

### 17.2.3 M4 テスト（`tests/m4.test.mjs` / `tests/m4_gltf.test.mjs`）

1. クリップの STEP / LINEAR サンプリングと crossfade の重みブレンド、非昇順キー / 補間 2 の拒否。
2. 剛体付きエンティティがアニメーション対象外である不変条件。
3. スキンパレット = jointWorld × inverseBind、フレーム word 21 = skin+1。
4. モーフターゲット / 重み、word 23 = morph mesh+1、メッシュあたり 8 超過は `BS_ERR_CAPACITY`。
5. `.bscene` v5 往復（clips / players / skins / morphs / morphWeights）。
6. glTF の skins / morphs / animations 取り込み（JOINTS_0 / WEIGHTS_0 / targets / IBM / translation / weights チャンネル）。CUBICSPLINE と rotation チャンネルは `BS_ERR_UNSUPPORTED`、失敗時は M4 状態もロールバック。

### 17.2.4 M5 テスト（`tests/m5_gltf.test.mjs` / `tests/m5_loaders.test.mjs`）

1. `.gltf` + ホスト供給外部バッファ表、data URI バッファのエンジン復号。
2. sparse アクセサの上書き、normalized アクセサの除算。
3. サンプラー metadata のエンジン反映、`KHR_texture_transform` の offset / scale と rotation 拒否。
4. カメラ / `KHR_lights_punctual` の取り込み、Draco / meshopt / Basis の拒否。
5. OBJ+MTL / STL / PLY の位置・法線・色・インデックスと `.bscene` 往復（`tests/m5_loaders.test.mjs`）。
6. parity_m5gltf / parity_m5gltfgl / parity_m5（ローダー）で 3 ホスト画素一致。

### 17.3 ブラウザ E2E（`tools/e2e.mjs`）

ego-browser でローカルサーバーを開き、次の順で検証する。各画面でスクリーンショットを `tests/fixtures/out/` に保存し、目視で確認する。

1. `?mode=showcase` を 1440×900 で開く。WebGL2 が初期化され、`__bloodstoneReady` が立つまで待つ。コンソールエラーとページエラーが 0 件であること。
2. スクリーンショットを確認し、オーブ、床のグリッド、パドル、球、リング、影、HUD が表示されていること。
3. キャンバスをドラッグ、ホイール、Shift + ドラッグし、カメラ状態が変わることを `window.__bloodstone` のデバッグ情報で確認する。
4. 一時停止、ステップ、リセット、表示モード 4 種、自動周回を操作し、状態と表示が変わることを確認する。
5. エディタに切り替え、シーン一覧の行を選択し、インスペクタで位置 X を変更して、その値が保持されることを確認する。
6. 球を追加し、削除し、選択が解除されることを確認する。
7. マテリアルのラフネスを変更し、色が変わることをスクリーンショットで確認する。
8. 球を追加し、インスペクタで位置 Y を 3 に上げてから（追加直後の球はカメラ注視点の高さに置かれ、3c のパンで低くなっているため）物理ボディを追加し、再生して落下することを確認する。
9. `.bscene` 保存を実行し、保存された内容を `bs_scene_load` に再入力できることを確認する（ダウンロードはブラウザ API から取得する）。
10. glTF 取り込みで `assets/sample.glb` を渡し、エンティティが 6 件増える（階層 Group を含む）ことを確認する。
11. 選択中にイベントを発火せず、テキスト入力にフォーカスがある状態で Space を押しても再生状態が変わらないことを確認する。
12. `prefers-reduced-motion: reduce` を模擬し、自動周回が初期状態で無効、UI のアニメーションが 0 であることを確認する。
13. 幅 800px と 375px でパネルの引き出しが開閉でき、横スクロールが発生しないことを確認する。
14. `?mode=plain&w=800&h=600&steps=0&view=lit` を開き、800×600 のスクリーンショットを保存する。
15. `?mode=plain&w=800&h=600&steps=0&view=lit&gltf=/assets/sample.glb` と `scene=` 併用を開き、取り込んだジオメトリとマテリアルが描画されることをスクリーンショットで確認する。
16. エラー通知とファイル検証（スクリーンショット `e2e-errors.png`）: 16a 不正な `.bmat` は `Invalid file format.` の alert 通知になり状態は変わらず、閉じるボタンで消える。16b 不正な `.glb` / `.bscene` と 8MiB 超のファイル（`File is too large (exceeds 8 MiB).`）を拒否する。16e 4MiB 超 8MiB 以下の有効 GLB（65536 頂点）はエラーなく読み込める。16c 新しい名前の `.bmat` を取り込むとマテリアルが増えて選択エンティティに適用され、`Imported material "<名前>".` を通知する。16d エディタ操作中のコンソールエラー 0。
17. M1 エディタ UI（スクリーンショット `e2e-17-m1-ui.png`）: 17a `Group` を追加するとメッシュなしのルートノードになり、インスペクタに `Parent` 選択と `Group` 注記が出る。17b 親を設定すると子がグループのワールド変換に追従し、一覧の行がインデントされる。17c 親を `None (root)` に戻すとルートへ戻る。17d 正射カメラを追加して高さを変更し、透視カメラを追加して orbit カメラへ戻せる。17e スポットと半球ライトを追加できる。17f スポットの強度・影を編集でき、半球ライトを削除できる。17g M1 エディタ操作後のコンソールエラー 0。
18. M2 エディタ UI（18a-18d）: マテリアル 5 マップ / アルファモード / UV transform の編集と反映、テクスチャ付きエンティティの描画、コンソールエラー 0。
19. M3（19a-19d）: 512 インスタンス = 1 ドロー（影も 1）、スプライト / ポイント / パーティクルの透明パス統合、LOD 距離切替とポスト、コンソールエラー 0。
20. M4（20a-20c）: parity_m4 シーンのスキン / モーフ / クリップ読込（word 21/23）、静止時影キャッシュ・再生中毎フレーム影、GL / コンソールエラー 0。
21. M5 フライ（21a-21b）: F でフライ有効・W で移動・Esc で復帰、コンソールエラー 0。
22. M5 glTF（22a-22b）: .gltf data URI 取込・UV transform・サンプラーのエンジン反映、コンソールエラー 0。
23. M6-UX（23a-23e）: ギズモ移動の軸拘束、回転 / スケールドラッグ、Ctrl+Z / Ctrl+Shift+Z、オイラー次数切替、サンプラー UI 反映、コンソールエラー 0。

### 17.4 ネイティブ検証

`tools/verify-native.sh` が次を順に実行する。

1. `dist/bloodstone-view` が存在することを確認する（`tools/verify.sh` では直前の `native/build.sh` が生成する）。
2. オフスクリーンで lit、albedo、normal、shadow の 4 枚を 800×600・180 ステップで書き出し、`tests/image_check.py` で PNG であること、寸法、RGBA、全画素のアルファ 255、単色でないことを検査する。
3. 無効な引数（`--bogus`、`--view nope`、`--width abc`、値なしの `--scene`、負の `--steps`）で終了コード 2、存在しない・不正な `.bscene` と `.glb` で終了コード 7 を返すことを確認する。
4. 同じシーンを 2 回オフスクリーン描画し、PNG がバイト単位で一致することを確認する。
5. 一時的な `.app` バンドルからウィンドウ付きで起動し、プロセスが立ち上がることを確認する。計測の間は `caffeinate` でディスプレイのスリープを防ぎ（ディスプレイがスリープすると MTKView の表示リンクが止まり、フレームが進まない）、300 フレームの計測行 `perf: ...` が標準出力に出るまで待って表示し、プロセスを終了する。計測行が出なかった場合は起動確認だけを `ok` とし、`note:` を表示する。
6. 対話起動でのウィンドウ表示、HUD と 3D ビューの描画、マウス操作・キー操作による状態変化は、コンピュータ操作で確認してスクリーンショットを `tests/fixtures/out/` に保存する（§17.4 の手動確認）。

### 17.5 パリティ検証（`tests/parity.py`）

1. Node で `bs_demo_build` 後に 180 ステップ実行したシーンを保存し、`tests/fixtures/out/parity.bscene` を作る。続けて M1 用のシーン `tests/fixtures/out/parity_m1.bscene` も作る（既定シーンを消去し、回転した Group の下の Box とその子の Cube、同じ Group の下の Sphere、影を落とすスポットライト、半球ライトを含む）。
2. Web の plain モードで両方の `.bscene` を読み込み、4 表示モードを 800×600 で描画してスクリーンショットを保存する。plain モードは `scene=<URL>` クエリで `.bscene` を読み込めるようにする。Web 側の画像は描画済みキャンバスの `toDataURL("image/png")` から保存する（`preserveDrawingBuffer: true` で初期化する）。
3. ネイティブ（Metal）で同じ `.bscene` を 4 表示モードでオフスクリーン描画する。M2 シーンは OpenGL 3.3 ホストでも描画し、フィルタ誤差の許容比較を行う。
4. Pillow で各シーン・各モードの平均絶対誤差と 99 パーセンタイルを計算し、閾値（平均 4/255 以下、99 パーセンタイル 24/255 以下、差が 24/255 を超える画素が 1% 未満）内であることを確認する。閾値を超えた場合は差分画像を `tests/fixtures/out/parity_diff_<シーン>_<mode>.png` に保存する。

### 17.6 静的検査と性能測定

- `tools/verify.sh` は、Blood バージョン（0.0.22）の確認、`tools/build.sh`（共有画像デコーダを含む）と `native/build.sh`、静的検査の grep、`blood check`、`blood lint`、`blood test`（デバッグと `--release`）、`node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/image_decode.test.mjs`、`python3 tests/parity.py`、`node tests/perf.mjs`、`node tools/e2e.mjs`、`tools/verify-native.sh` を順に実行し、最初の失敗で非ゼロ終了する。
- 静的検査として、`engine/` に `Vec<`、`HashMap`、`unsafe` が現れないことを grep で確認する。あわせて `blood lint` を 0 件で通す。
- 性能は対話実行の Web と Metal で、直近 300 フレームの平均と 95 パーセンタイルを HUD と `window.__bloodstone.stats` に記録する。ヘッドレス実行の数値は性能判定に使わない。
- Web の計測は `node tests/perf.mjs` が ego-browser 上で行う（`?mode=showcase` を 1440×900・DPR 1 と参考の DPR 2 で 300 フレーム計測し、`window.__bloodstone.stats` とステータスバーの表示を検証する。128 ボディの物理ステップとフレーム生成・メッシュ同期の時間を plain モードのページ内で計測する）。スクリーンショットは `tests/fixtures/out/perf-web-*.png` に保存する。
- `tests/perf.mjs` はストレス条件も計測する: 256 エンティティ（床 + 255 のプリミティブ）、128 ボディ、9 ライトを構築し、6 サブステップの物理、`buildFrame`、描画提出の時間を測る。動くシーンでは変化したフレームだけ影を再描画し（90 フレームで再描画と省略の合計が 90）、一時停止した静止シーンでは 60 フレームすべてで影を省略すること、描画コール数が影 255（床は `cast_shadow = 0`）・シーン 256・空 1 であることを検証する。
- `tests/perf.mjs` の M1 検証は、方向ライトとスポットライトの 2 スロット影があるシーン（キャスター 1 件）で、フレーム v2 のセクション表に影 2 件が入り、2 スロットの VP が異なり有限であること、最初のフレームで影パス 1 回・影ドロー 2・シーンドロー 2、続く静止フレームで影を省略することを確認する。さらにライト容量（方向 4 / 点 8 / スポット 8 / 半球 2、合計 22、超過は `BS_ERR_CAPACITY`、削除で枠が空く）を確認する。M2 検証（6a〜6b）はテクスチャ付き 64 エンティティで描画提出が平均 1ms / p95 2ms 未満、テクスチャキャッシュが再アップロードしないこと、半透明が opaque の後に遠→近でソートされ MASK は不透明側・BLEND のみ透明側であることを確認する。M3 検証（7a〜7b）は 1024 インスタンス = 1 ドロー / 影 1 ドローとスプライト / ポイント / パーティクル / ポストの提出予算、M4 検証（8a）はスキン + モーフシーンの提出予算と再生中 / 停止中の影キャッシュ挙動を確認する。チェック総数は 24 で、`summary` に `web1440`、`web1440Dpr2`、`stress`、`m1`、`m2`、`m3`、`m4` の計測値を出力する。
- `window.__bloodstone.stats` には `fps`、`frameMsAvg`、`frameMsP95`、`cpuMsAvg`、`cpuMsP95`、`entities`、`bodies`、`substeps`、`backend` を含める。Web レンダラーは影パス実行回数 `shadowPasses`、省略回数 `shadowSkips` と、直近フレームの描画コール数 `lastDraws = { shadowPass, shadowDraws, opaqueDraws, transparentDraws, sceneDraws, lineDraws, skyDraws }` を公開する。
- ポータブル OpenGL ホストも `perf-detail: cpu_avg_ms=<値> cpu_p95_ms=<値> shadow_passes=<値> shadow_skips=<値>` を `perf:` の直後に出す。CPU 時間はカメラ更新からスワップまでの 1 フレームの処理時間。
- ポータブル OpenGL ホストの検証は `tools/verify-gl.sh` を Linux または macOS で個別に実行する（`tools/verify.sh` には含めない）。

### 17.7 ポータブル OpenGL 検証（`tools/verify-gl.sh`）

Linux では DISPLAY が必要（無い場合はエラーで終了する）。macOS では CGL のオフスクリーン部分だけを実行する。

1. `dist/bloodstone-gl` が実行可能であることを確認する。
2. オフスクリーンで lit、albedo、normal、shadow の 4 枚を 800×600・180 ステップで書き出し、`tests/image_check.py` で PNG、寸法、RGBA、全画素のアルファ 255、単色でないことを検査する。
3. 無効な引数（`--bogus`、`--view nope`、`--width abc`、値なしの `--scene`、負の `--steps`）で終了コード 2、存在しない・不正な `.bscene` と `.glb` で終了コード 7 を返すことを確認する。
4. 同じシーンを 2 回オフスクリーン描画し、PNG がバイト単位で一致することを確認する。
5. Linux ではウィンドウ付きで起動し（ソフトウェアラスタライザでは 800×600 の 300 フレームに数分かかるため 320×240）、300 フレームの計測行 `perf: ...` が標準出力に出るまで最大 300 秒待って表示し、プロセスを終了する。

Linux（Ubuntu 24.04、clang 18、Mesa llvmpipe、Xvfb 1024×768）での実行結果:

- オフスクリーン 4 表示モード 800×600 が成功、`image_check: ok`。
- 引数不正 5 ケースが終了コード 2、読み込み失敗 4 ケースが終了コード 7。
- 決定性: 2 回の描画がバイト一致（486450 バイト）。
- ウィンドウ付き起動: `perf: frames=300 avg_ms=236.72 p95_ms=250.00 max_ms=250.00 fps=4.2 substeps=6`。llvmpipe のソフトウェア描画の値であり、性能判定には使わない。
- Xvfb 上のウィンドウを `import` で取得し（`assets/screenshots/linux-opengl-hud.png`）、英語 HUD（ボタン `Pause`・`Step`・`Reset`・`Auto-orbit`・`Lighting`、`Selected: none`、`Entities 34 · Bodies 31 · Substeps 6`、`4 fps · p95 250.0 ms`）、キー `4` での表示モード切替（ラベル `Shadow`）、`h` での HUD 非表示、800×600 でのボタンクリックと 1024×768 での Space キーによる一時停止（ラベルが `Play` に変わり、サブステップ数 0）、押下時の表示を確認した。
- 4 表示モードのうち lit・albedo・normal は WebGL2 / Metal と MAE 0.004/255 以下、p99 0。shadow は §11.10 のとおり。

macOS（Apple GL、CGL）での実行結果: オフスクリーン部分が成功し、WebGL2 / Metal とのパリティは lit 0.001/255、albedo 0.001/255、normal 0.002/255（p99 0、差 > 24 は 0.00%）、shadow 1.014/255・p99 28・差 > 24 が 1.24%。Linux の Mesa との差は §11.10 のとおり 4 表示モードとも小さい。ウィンドウ付き起動は終了コード 3 とオフスクリーン専用の案内を返すことを確認した。

## 18. パフォーマンス目標と計測

- 対象環境: Apple M5、macOS 27.2、1440×900、DPR 1（Web は DPR 2 も参考値として記録）。
- 目標: 平均 60fps 以上、95 パーセンタイルのフレーム時間 16.7ms 以下。60Hz の vsync 待ちが支配的な環境では、`fps >= 60` かつ p95 が 18.7ms 以下（vsync 間隔 16.67ms に +2ms のペーシング揺らぎを許容。持続負荷時のサーマルペーシングを含む。M3 で較正）なら合格とする。計測は起動直後の 60 フレームを除いた直近 300 フレーム（`framesTotal >= 360`）で行う。
- 物理: 128 ボディ、最大 6 サブステップで 1 フレーム 1ms 未満。
- フレーム生成とメッシュ同期: 通常フレームで 0.5ms 未満。メッシュ同期は `mesh_revision` が変わったときだけ行う。シーンのメタデータ再走査は `scene_revision` が変わったときだけ行う。
- 影: 静止シーンでは影パスを省略する。動くシーンでも影の入力（シャドウライト、影行列、インスタンスのメッシュとモデル行列、シーン・メッシュ改訂番号）が変わらないフレームでは省略する。
- 描画提出と物理: ストレス条件（256 エンティティ、128 ボディ、9 ライト）でも、6 サブステップの物理が平均 1ms 未満、`buildFrame` が平均 0.5ms 未満、Web の描画提出が平均 0.5ms 未満であること。
- テクスチャ付きシーン（64 エンティティ、4 テクスチャ、BLEND / MASK 混在）: Web の描画提出が平均 1ms / p95 2ms 未満。テクスチャと環境は改訂番号が変わったときだけ再アップロードする。
- ビルド: 配布物と性能計測は `--release` ビルドを使う。
- 計測方法:
  - Web: `node tests/perf.mjs`。ego-browser で `?mode=showcase` を 1440×900・DPR 1 で開き、`window.__bloodstone.stats.frames` が 300 に達してから `fps`、`frameMsAvg`、`frameMsP95`、`substeps` とステータスバーの表示を読む。DPR 2 は `deviceScaleFactor: 2` で同じ手順を繰り返し、参考値として記録する。
  - 物理: plain モードのページで平面 1（静的）+ 球 127（動的）の 128 ボディを構築し、`physicsStepOnce` 300 回、`physicsStep(1/60)` 300 回（2 サブステップ）、`physicsStep(0.05)` 300 回（6 サブステップ、クランプ上限）の平均・p95・最大を `performance.now()` で測る。リセットは各条件の前に行う。
  - フレーム生成とメッシュ同期: 同じ 128 エンティティのシーンで `buildFrame(1440, 900)` と、`mesh_revision` が変わらない通常フレームの `syncMeshes()` を 300 回まとめて測る。
  - ストレス: 256 エンティティ・128 ボディ・9 ライトのシーンで、物理（6 サブステップ）、`buildFrame`、Web の描画提出（`renderer.render`）を測り、影パス回数と描画コール数を確認する。
  - Metal: ウィンドウ表示中に HUD が直近 300 フレームの平均と p95 を表示し、300 フレーム到達時に標準出力へ `perf:` 行と `perf-detail:` 行を出す。`tools/verify-native.sh` はディスプレイを起こして両方を拾い、表示する。
- 計測結果は README に環境、解像度、平均、95 パーセンタイル、サブステップ数を記録する。
- ポータブル OpenGL ホストの `perf:` 行は、llvmpipe などのソフトウェアラスタライザでは数 fps になる（Linux の Xvfb で 4.0 fps）。この数値は性能の判定に使わず、実 GPU 上の対話実行で計測する。

### 計測結果（2026-12-30、M1 後、Apple M5・macOS 27.2.1・外付け 1920×1080 60Hz）

- Web ショーケース（1440×900、DPR 1、300 フレーム、60Hz vsync 律速）: 60 fps、平均 16.67 ms、p95 17.6 ms、CPU 平均 0.196 ms、p95 0.4 ms、エンティティ 34、ボディ 31、サブステップ 2。DPR 2（参考、canvas 2880×1656）: 60 fps、平均 16.77 ms、p95 17.5 ms、CPU 平均 0.209 ms、p95 0.5 ms、サブステップ 1。
- 物理 128 ボディ（300 回）: `once` 平均 0.086 ms / p95 0.2 ms / 最大 0.3 ms、`dt=1/60`（2 サブステップ）平均 0.098 ms / p95 0.2 ms / 最大 0.3 ms、`dt=0.05`（6 サブステップ）平均 0.227 ms / p95 0.4 ms / 最大 0.7 ms。
- フレーム生成 + メッシュ同期（128 エンティティ）: 平均 0.011 ms / p95 0.1 ms。
- ストレス（256 エンティティ、128 ボディ、9 ライト、6 サブステップ）: 物理 平均 0.262 ms / p95 0.5 ms / 最大 0.6 ms、`buildFrame` 平均 0.01 ms / p95 0.1 ms、Web 描画提出 平均 0.139 ms / p95 0.2 ms。動くシーンは 90 フレーム中 29 回再描画・61 回省略、静止 60 フレームは 0 回再描画・60 回省略。再描画フレームの描画コールは影 255（床は `cast_shadow = 0`）・シーン 256・空 1。
- M1 影 2 スロット（方向 + スポット、キャスター 1 件）: 最初のフレームで影パス 1 回、影ドロー 2、シーンドロー 2、空 1。フレーム v2 の影セクションに 2 スロット（VP は異なり有限）。続く静止フレームは影パス 0 回・省略 1 回。
- ライト容量: 方向 3 追加で 4 目が `BS_ERR_CAPACITY`（-3）、点 8 追加で 9 目が -3、スポット 8 追加で 9 目が -3、半球 2 追加で 3 目が -3。合計 22、削除で枠が空き再追加できる。
- Metal ネイティブビューア（1280×800、Retina、ショーケース、2 回の実行）: 1 回目 300 フレームで平均 16.94 ms、p95 17.63 ms、最大 103.18 ms、59.0 fps、CPU 平均 0.360 ms / p95 0.694 ms、GPU 平均 1.222 ms、影パス 304・省略 0。2 回目は平均 16.92 ms、p95 18.75 ms、最大 92.19 ms、59.1 fps、CPU 平均 0.316 ms / p95 0.718 ms、GPU 平均 1.354 ms、影パス 303・省略 0。M1 前の計測（平均 16.67 ms、p95 17.52 ms、60.0 fps）と比べて CPU 時間は増えておらず、起動直後のスパイクと 60Hz ディスプレイの vsync 揺らぎで平均が 16.9 ms になった。p95 は 17.6〜18.8 ms で、目標の 17.7 ms を 2 回目の実行ではわずかに超える。
- ポータブル OpenGL ホスト（macOS Apple GL、CGL）: オフスクリーン 4 表示モード成功、決定性 2 回ともバイト一致（487036 バイト）。パリティは §11.10 のとおり。
- パリティ（WebGL2 vs Metal、800×600）: `parity.bscene`・`parity_m1.bscene`・`parity_m2.bscene` のすべてで 4 表示モードとも MAE 0.000〜0.001/255、p99 0/255、差 > 24 0.00%。
- M2 テクスチャ付き提出（64 エンティティ、4 テクスチャ）: 平均 0.037 ms / p95 0.1 ms。不透明 49 / 半透明 16、遠→近ソート一致、テクスチャ改訂番号は 60 フレームで不変。
- M2 の OpenGL 3.3（macOS Apple GL）: lit MAE 0.138 / p99 1、albedo 0.001 / 0、normal 0.001 / 0、shadow 0.250 / 0（差 > 24 は 0.33%）。すべて §11.9 の閾値内。

## 19. 実装ウェーブと完了条件

### Wave 0: 基盤

- `workspace.blood`、`engine/package.blood`、`package.lock`、`tools/build.sh`、空の `api.blood` を用意する。
- `blood check` と wasm・staticlib ビルドが通り、`bs_abi_version()` が 1 を返す。

### Wave 1: コアと WebGL2 ショーケース

- `world`、`ecs`、`camera`、`mesh`、`material`、`physics`（全形状とソルバ）、`strings`、`showcase`、`frame`、`api` を実装する。
- WebGL2 ホスト（wasm ラッパ、GL レンダラ、シェーダー）とショーケース表示、再生制御、カメラ操作、表示モードを実装する。
- Blood の物理・ECS・メッシュテストと Node ABI の基本検証が通る。
- ブラウザでショーケースが動作し、スクリーンショットとコンソール 0 エラーを確認する。

### Wave 2: Metal とパリティ

- MSL シェーダー、Metal レンダラ、Objective-C アプリ、HUD、オフスクリーン書き出しを実装する。
- `tests/parity.py` が 4 表示モードで閾値内に入る。
- ネイティブの対話起動とオフスクリーン再現性を確認する。

### Wave 3: 資産とシーン

- `json`、`.bmat` 入出力、`.bscene` 保存・読み込み、GLB 取り込み、`assets/sample.glb`、マテリアルファイル一式を実装する。
- Node ABI テストの往復、破損入力、GLB 検証が通る。
- シーン保存・読み込みと glTF 取り込みをブラウザとネイティブの画面で確認する。

### Wave 4: エディタと UI 仕上げ

- シーン一覧、インスペクタ、追加・削除、物理ボディ操作、マテリアル編集、ファイル入出力、選択 AABB、ショートカット、レスポンシブ、通知を実装する。
- ネイティブ HUD と入力の仕上げ、アクセシビリティ確認を行う。
- E2E の全項目とスクリーンショットの目視確認を行う。

### Wave 5: 安定化と仕上げ

- 物理の安定性、スリープ、性能を調整し、パフォーマンスを計測する（Web は `tests/perf.mjs`、ネイティブは HUD と `perf:` 行）。
- `tools/verify.sh` の全項目を通し、README に構成、起動方法、操作、検証結果を書く。
- 受け入れ条件 1〜10 を満たす。

### Wave 6: Linux / Windows ネイティブ対応

- `native/gl/` にポータブル OpenGL 3.3 ホストを追加する（Linux: X11/GLX、Windows: Win32/WGL + `bloodstone.dll` の実行時ロード、macOS: CGL のオフスクリーン）。
- `native/gl/build.sh`、`native/gl/build_windows.ps1`、`tools/verify-gl.sh` を用意する。
- Linux（Ubuntu 24.04、Mesa llvmpipe、Xvfb）でビルド、オフスクリーン 4 表示モード、終了コード、決定性、ウィンドウ付き起動と HUD 操作を確認する。
- Windows はソースとビルドスクリプトの提供までとし、実機でのビルド・実行は未検証と明記する。

### Wave 7: M1 基盤（ABI 2 / FRAME 2 / SCENE 2）

- 階層（`parent`、Group、ワールド行列、親削除時の付け替え、ボディはルートのみ）、レイヤー（16 ビット）、エンティティ名の改訂番号更新を実装する。
- カメラプール（8 スロット、orbit / perspective / orthographic、レイヤー、正射高さ）、三角形レイキャストとピックを実装する。
- ライト 32 スロット（方向 4 / 点 8 / スポット 8 / 半球 2）、影 2 スロット（方向・スポット）、フレーム v2（セクション表、24 語ライト、32 語インスタンス、マテリアル表、131072 語）を実装する。
- 3 ホスト（WebGL2 / Metal / OpenGL 3.3）で影 2 枚、ライト配列、レイヤー絞り込み、フレーム v2 の読み取り、キャッシュキーの改訂番号対応を実装する。
- エディタに Group、Parent、Layer、Group 注記、カメラ（追加・削除・アクティブ・FOV・正射高さ・orbit ビュー一致）、ライト（スポット・半球の追加、強度・色・影編集・削除）を追加する。
- `.bscene` v2（カメラプール、ライト 4 種、階層、Group、レイヤー、影）の保存・読み込みと version 1 互換、glTF の階層保持を実装する。
- `tests/abi.test.mjs`、`tests/parity.py`（M1 シーン追加）、`tests/perf.mjs`（M1 チェック追加）、`tools/e2e.mjs`（16 と 17 を追加）を更新し、`tools/verify.sh` と `tools/verify-gl.sh` を通す。

### Wave 8: M2 テクスチャ / PBR / 透過 / IBL / フォグ（ABI 3 / FRAME 2 / SCENE 3）

- 頂点 64 バイト（tangent / color）、マテリアル 32 語（flags / maps / alpha / normalScale / occlusionStrength / uvTransform）、kind 3 Basic を実装する。
- 共有 PNG/JPEG デコーダ（`native/image_decode/`、stb_image）を native と wasm の両方へビルドし、glTF 埋め込み画像（bufferView / data URI）をテクスチャとして取り込む。
- テクスチャ API（63 スロット、16 MiB アリーナ、1024 上限、決定的ミップ）と環境キューブ 2 スロット（7 ミップ）、BRDF LUT、フォグ、背景モードを実装する。
- フレームは不透明元順 + 半透明遠→近の 2 パス、ヘッダに opaque / transparent / env / fog / bg を書く。
- 3 ホストで TBN 法線マップ、metalRough / AO / emissive マップ、頂点カラー、UV transform、MASK シャドウ、IBL、スカイボックス、フォグ、ブレンド（出力アルファ 1）を実装する。Metal はマテリアル表を別バッファで渡し、ブレンドはパイプラインキャッシュで切り替える。
- `.bmat` v2 / `.bscene` v3（textures / environment）の保存・読み込みと v1 / v2 互換を実装する。
- `tests/m2.test.mjs`、`tests/image_decode.test.mjs`、`tests/perf.mjs`（6a〜6b）、`tests/parity.py`（parity_m2 / parity_m2gl）、`tools/e2e.mjs`（18a〜18d）を追加し、`tools/verify.sh` と `tools/verify-gl.sh` を通す。

### Wave 9: M3 インスタンシング / LOD / スプライト / パーティクル / ポスト（ABI 4 / SCENE 4）

- インスタンサ 64（行列プール 1024）とバッチセクション、3 ホストのインスタンスドロー（1 ドロー / 影 1 ドロー）。
- LOD 4 段×256、`build_frame` の距離選択と影の最上位 LOD。
- スプライト 1024 / ポイント 4096 / ライン 8192、透明パス統合、uint パック色。
- パーティクル 4096（xorshift・固定ステップ）、ポイントとして描画。
- RT 4 / ポスト 8 / カメラ→RT、リニアシーン→合成、ポスト無効時は直接描画を維持。
- `.bscene` v4、`tests/m3.test.mjs`、perf 7a-7b、e2e 19a-19d、parity_m3 / parity_m3fx を追加し全ゲートを通す。

### Wave 10: M4 アニメーション / スキニング / モーフ（ABI 5 / SCENE 5）

- クリップ 64 / キー 16384 / プレイヤー 64、STEP / LINEAR、crossfade、ホスト `bs_anim_update(dt)`、剛体除外。
- スキン 32 / ジョイント 256（1 スキン 64）、RGBA32F パレット、3 ホストの頂点テクスチャスキニング（影含む）。
- モーフ 128（メッシュあたり 8）、エンティティ重み 8、3 ホストのデルタ加算（影含む）。
- glTF animations / skins / morphs 取り込み（CUBICSPLINE / rotation は未対応エラー）。
- `.bscene` v5、`tests/m4.test.mjs` / `tests/m4_gltf.test.mjs`、perf 8a、e2e 20a-20c、parity_m4 / parity_m4gl を追加し全ゲートを通す。

### Wave 15: glTF rotation チャンネル（コア変更のみ）

- clip kind 2 = quaternion トラック。LINEAR は slerp、STEP はキー値。crossfade は nlerp+正規化。
- glTF `rotation` チャンネル取込（VEC4 出力）。tests/m4_gltf に slerp 検証追加。

### Wave 14: EXT_meshopt_compression（ABI 8 / SCENE 6）

- vendored meshoptimizer デコーダ（native object + 無 import wasm、selfcheck で encode→decode roundtrip 検証）。
- エンジン: 圧縮ビュー列挙 export（bs_gltf_meshopt_count/info）と decoded-view アリーナ 4MiB（bs_gltf_decoded_view）。
- Web は import 前に JS で圧縮ビューを復号、ネイティブは gltf_images.c の prepare_meshopt が復号。
- tests/m6_meshopt.test.mjs、parity_m6meshopt / parity_m6meshoptgl、verify-native / verify-gl に meshopt GLB 取込ステップ。

### Wave 13: エディタ UX（コア変更なし）

- ギズモ（移動 / 回転 / スケール、軸拘束ドラッグ、スクリーン空間ヒットテストとレイ投射）。
- アンドゥ / リドゥ（快照スタック 128、1 秒コアレス、Ctrl+Z / Y / Shift+Z、ツールバー）。
- オイラー 6 次数選択（three.js 方式抽出 + 次数別ジンバル復元、全次数 roundtrip 検証）。
- サンプラー編集 UI（アルベドマップの Wrap / Mag / Min）。
- e2e 23a-23e 追加（56 checks）。

### Wave 12: 監査最適化（ABI 7 / SCENE 6）

（ABI 8 は Wave 14 で meshopt decoded-view アリーナを追加した際に更新）

- 影キャッシュハッシュ: コアが FNV-1a 2 系統で影入力をハッシュしヘッダ 87..90 へ書く（カメラ除外）。3 ホストは 4 語比較のみ（旧 revision + VP + キャスター比較は削除）。
- ワールド行列キャッシュ: `matrix_revision` + スロット毎キャッシュで親子チェーン乗算をメモ化（root→leaf 順は維持、ビット一致）。
- 物理: バウンディング球のプリリジェクト（保守的）、ソルバ接線基底を prepass でキャッシュ。
- `anim_update` はサンプリング結果が変化したときだけ revision を bump。Web パレットは revision ゲート + texSubImage2D。
- `camera_revision` 新設（カメラ操作を scene_revision から分離）。`bs_camera_revision` / `bs_matrix_revision` 追加（export 193）。
- wasm 境界: morph weights ゼロコピー view、model 行列 tmp 再利用。stats 集計は 5Hz。
- エディタファイル上限 8MiB（コアと整合）。ドキュメント stale 修正、v6 サンプラー往復テスト、perf 3f/4g/8b/9a、e2e 16e。

### Wave 11: M5 ローダー / ユーティリティ（ABI 6 / SCENE 6）

- glTF 2.0 完全版: `.gltf` 外部バッファ / data URI、sparse / normalized、samplers、`KHR_lights_punctual`、cameras、`KHR_texture_transform`、Draco / meshopt / KTX2 / Basis は未対応エラー。
- OBJ+MTL / STL / PLY パーサとサンプル、3 ホストパリティ。
- ポインターロック + WASD フライ（透視カメラ）、orbit / pan / zoom 維持。
- `.bscene` v6（テクスチャサンプラー）、README 3 言語の Three.js 対比表、SPEC 確定。

### Wave 16: M7 HDR レンダターゲット（ABI 9 / SCENE 7）

- コア: `bs_rendertarget_add_fmt`（カラー RGBA8 / RGBA16F / RGBA32F、デプス D24S8 / D32F、サンプル 1/2/4）。`World` に `rt_format` / `rt_depth` 列を追加。フレームの RT セクション語 4/5 にフォーマット/デプスを記録し、ヘッダ語 91 が HDR フラグ。`.bscene` v7 で RT フォーマット/デプスを往復（1〜7 を受理）。
- ホスト: WebGL2 / Metal / OpenGL 3.3 でカメラ→RT 描画を実装。アクティブカメラはバインドされた RT に描画し、MSAA はリsolve（WebGL2 blit、Metal マルチサンプルリsolve、GL blit）。ポストチェーンはリsolve 済み RT を消費し、ポスト非活性時は RT をデフォルトターゲットへ提示（RGBA8 blit、float はトーンマップ）。Metal はフォーマット別に RT パイプラインバリアントを作成、GL は `glRenderbufferStorageMultisample` / `glBlitFramebuffer` と RT 関数ポインタを読み込む。
- `tests/m3.test.mjs` に HDR RT 往復 + フレーム語検証。`parity_m7rt` / `parity_m7rtgl`（RGBA16F + MSAA4 + ポスト トーンマップ、lit モード）は厳格閾値内。

### Wave 17: M8 KHR_texture_transform 回転（MATERIAL 3）

- マテリアル仕様語 28..31 にコア計算済みの UV 回転行列（R00,R01,R10,R11、既定は単位行列）を格納。glTF の `KHR_texture_transform.rotation` はコアで行列へ変換（ホスト側三角関数なし）。`.bmat` v3 は省略可能な `uvRotationMatrix` を追加。
- UV 変換は GLSL main/shadow と MSL main/shadow で `uv = R * (uv * scale) + offset`（1:1）。Metal の `ShadowVertexUniforms` に `u_uv_rotation`（208 バイト）。GL は main/shadow/batch プログラムで `u_uv_rotation` uniform を読み込む。
- `parity_m8rot` / `parity_m8rotgl`（回転市松テクスチャ、4 モード全種）はホスト間で MAE 0.000。

### Wave 18: M8 CUBICSPLINE アニメーション（ABI 10 / SCENE 8）

- `INTERP_CUBIC = 2`。クリップ値は 1 キー 5 語のストアを維持し、出入りタンジェントは別アリーナ `clip_tangents`（1 キー 8 語、`clip_tan_off` / `clip_tan_total`）。`anim_clip_add` は 13 語/キーの立方キーを受理し、glTF の CUBICSPLINE チャネル（出力アクセサ 3 組）は Hermite トラック（平行移動 / 回転 / スケール / ウェイト）として輸入。
- サンプリングは立方 Hermite（`cubic_sample`）。回転トラックは成分別 Hermite 後に正規化。`.bscene` v8 は 13 語/キーで往復。
- `tests/m4.test.mjs` に解析的 Hermite サンプリング + v8 往復、`tests/m4_gltf.test.mjs` に CUBICSPLINE 輸入。決定論的（純 f32、ホスト RNG なし）。

### Wave 19: M8 アニメーション駆動キネマティックボディ（ABI 11）

- `body_anim_driven` フラグ。`anim_update` はキネマティックボディ付きエンティティ（TRS / 回転クリップ）をスキップせず、サンプリング姿勢を `body_pos` / `body_rot` へ同期し、dt あくたり姿勢差分から `body_vel` / `body_omega` を導出して接触応答に使い、フラグを立てる。物理側はフラグ付きボディのキネマティック回転積分をスキップ（姿勢は外部駆動）。接触ソルバは導出速度を使う。静的/動的ボディは従来どおり除外。
- `tests/m4.test.mjs` にアニメーション駆動 + 決定論的再生。

### Wave 20: M8b KTX2 / Basis Universal 圧縮

- basis_universal v1_50_0 トランスコーダとデコード専用 zstd をベンダー化（`native/basis_decode/`、`native/zstd/`）。meshopt と同じ分割で、 freel-standing wasm32 モジュール（スタブ libc/STL: algorithm/limits/type_traits/iterator/utility/memory/string/new/atomic、バンプアロケータ + libc + math）+ ネイティブオブジェクト。`bsk_transcode_rgba8` / `bsk_level_count` をエクスポートし、ETC1S/UASTC（Zstd 超圧縮含む）を RGBA8 へトランスコード。
- エンジン: `KHR_texture_basisu` テクスチャ拡張を解析（`source` → KTX2 image）、画像 mime 2（`image/ktx2`）。ホストが KTX2 → RGBA8 トランスコード後に `texture_create`/`texture_upload`（web は `basis_decode.js`、ネイティブは `gltf_images.c`）。デコーダがない場合 KTX2 輸入は `BS_ERR_UNSUPPORTED`。
- wasm トランスコーダ出力はネイティブとバイト一致。`tests/ktx2_decode.test.mjs`（7 件）、`tests/m8_ktx2.test.mjs`（3 件）、`parity_m8ktx2` / `parity_m8ktx2gl`（4 モード全種、MAE 0.000）。

### Wave 21: M9 高度なシャドウ（ABI 12 / FRAME 3）

- シャドウレコードを 128 語へ拡張、`MAX_SHADOWS` 4。タイプ 0 は単一フェース（方向/スポット 2048²）、タイプ 1 はポイントキューブ（6 フェース 1024² 2D-array アトラス、主軸フェース選択）、タイプ 2 は CSM（カメラ視錐台にフィットする 4 キャスケード、境界 10% ブレンド）、タイプ 3 は VSM（RG16F モーメント z/z² + 9 タップ分離ガウシアンブラー + 光漏れ低減付き Chebyshev 分散クランプ）。
- ホストはフェース別に 2D-array のデプス/カラーをバインド（WebGL2 `framebufferTextureLayer`、Metal アタッチメントスライス、GL `glFramebufferTextureLayer`）。GLSL/MSL のシャドウサンプリングは 1:1（MSL y フリップ）。ライト仕様語 16 に CSM フラグ、語 17 に VSM フラグ（シャドウ値 2）。`.bscene` は `cascades` / `vsm` を往復。
- `parity_m9point` / `parity_m9csm` / `parity_m9vsm`（+ `gl` 版）は厳格閾値内（Web↔Metal MAE 0.000、VSM 0.006）。

### Wave 22: M10a 物理マテリアル基盤（ABI 13 / FRAME 4 / MATERIAL 4 / SCENE 10）

- マテリアル仕様を 32→64 語へ拡張（`MAT_SPEC_WORDS` 64、`mat_spec [f32;16384]`）。Instance と後続フレームセクションが (+8192 語) シフト。語 32..63 は clearcoat / sheen / iridescence / anisotropy / dispersion / ior / specular / transmission 用。`mat_prepare` は 32〜64 語を受理し、省略時は既定値（ior 1.5、specularIntensity 1.0、specularColor 1,1,1）。`.bmat` v4 は `physical` 配列（語 32..56）を追加、輸入は v1〜4 対応。
- 実装シェーディング（GLSL↔MSL 1:1）: clearcoat GGX ロブ（語 32/33）、ior/specularIntensity からの誘電体 F0（`F0 = ((ior-1)/(ior+1))²·specularIntensity`、語 45/46）に specularColor（語 47..49）で色付き、sheen ロブ（語 34/35/36..38）は Charlie 微細面分布 + Neubert 可視性（エネルギー保存近似）、異方性 GGX（語 43/44）は anisotropyRotation で回転した接空間（D_GGX_Anisotropic + Smith 相関異方性可視性）、薄膜 iridescence（語 39/40/42）は波長 650/550/450 nm の Airy 二界面干渉反射でスペキュラ Fresnel に色を乗せる。dispersion/transmission は M10b（Wave 23）。
- ホストは物理 uniform をアップロード（WebGL2 main/batch、GL main/batch）または 64 語マテリアルテーブルを読取る（Metal）。`web/wasm.js` は ABI 13 ゲートと 64 語マテリアル API、ネイティブはフレームヘッダがシフト。
- glTF 輸入は `KHR_materials_clearcoat` / `sheen` / `ior` / `specular` / `iridescence` / `anisotropy` / `transmission` / `volume` を語 32..56 へ対応付け（`gv_mat_phys_obj`）。`GvMat.spec` は 64 語で物理既定値を持つため、拡張なしマテリアルも正しい F0 を保つ。`tests/m10_gltf.test.mjs` が対応付けと既定値を検証。
- `parity_m10phys` / `parity_m10physgl`（clearcoat + ior/specular の球、4 モード全種）は MAE 0.000（Web↔Metal）。`tests/abi.test.mjs` / `m2` / `perf` を ABI 13 / FRAME 4 / MATERIAL 4 / 64 語仕様に更新。

### Wave 23: M10b transmission + dispersion（FRAME 4、ヘッダ語 92）

- フレームがインスタンスを 不透明（transmission 0、BLEND なし）→ 屈折（transmission > 0、BLEND なし、原順序）→ 透明（BLEND、デプスソート）へ分割。ヘッダ語 92 は transmissive_count、`frame_emit_entity` ヘルパがインスタンスを書く。後方互換（既存シーンは transmissive_count 0）。
- 屈折シェーディング（GLSL↔MSL 1:1）: カメラ基準のビュー空間法線 → スクリーン空間屈折オフセットでシーンカラーコピーをサンプリング。dispersion（語 50）は RGB 3 サンプルのチャネル別オフセットを拡大、Beer-Lambert 減衰 `exp(-(1-attenuationColor)/attenuationDistance · thickness)`（語 52/53/54..56）、transmission（語 51）で PBR カラーと混合。
- ホストは transmissive_count > 0 のときシーンをリニアなオフスクリーンターゲットへ描画し、不透明カラーをシーンカラーテクスチャへコピー（WebGL2 は unit 13 へ blit、Metal は texture 9 へ blit + エンコーダ分割 + StoreAndMultisampleResolve、GL は unit 13 へ blit）、屈折パスをそれをサンプルして描画、続いて透明、最後にトーンマップ提示（aces + gamma + dither）。シーンサイズは `u_resolution` / `u_viewport_t` で伝達。
- `parity_m10trans` / `parity_m10transgl`（色パネル上のガラス / 分散 / 減衰ボックス、lit）は閾値内（Web↔Metal MAE 0.97、Web↔GL 0.001）。シーンは `tools/make_m10_trans_scene.mjs` が生成。

### Wave 24: M11 AgX / Neutral トーンマップ（ポストモード 4/5）

- ポストのトーンマップにモード 4（AgX）とモード 5（Khronos PBR Neutral）を追加、GLSL↔MSL 1:1。AgX は inset/outset 行列 + log2 エンコード + シグモイド対比近似、Neutral は start compression / 脱飽和ピークレマップ。`TONEMAP_AGX` / `TONEMAP_NEUTRAL` 定数、`post_add` はモード ≤ 5 を受理。
- `parity_m11agx` / `parity_m11neutral`（+ `gl`、lit）は明るい発光 + 金属球で閾値内（Web↔Metal MAE 0.62/0.64、Web↔GL 0.000）。シーンは `tools/make_m11_tonemap_scene.mjs` が生成。

### Wave 25: M11 SSAO（ポスト op 4）

- ポスト op 4 = スクリーン空間アンビエントオクルージョン: サンプル可能なデプステクスチャからビューデプスを復元（`u_p1.z` でクリップモード対応）、12 サンプルの黄金角スパイラル半球テスト + 範囲チェック + 距離フェード、カラーへ乗算。`POST_SSAO` 定数、`post_add` は kind ≤ 4 を受理。
- ポストのデプスアタッチメントを renderbuffer からテクスチャへ変更（WebGL2 / GL）してサンプル可能に。Metal は `_sceneDepth` を保持（`MTLStoreActionStore`）しポスト/提示パスの texture 1 にバインド。ポストシェーダに `u_depth` サンプラを追加。
- `parity_m11ssao` / `parity_m11ssaogl`（接触遮蔽、lit）は閾値内（Web↔Metal MAE 0.94、Web↔GL 2.21）。クリップモード差の SSAO ノイズを防ぐためデプス精度比（near/far）は締めて維持。`tools/make_m11_ssao_scene.mjs`。

### Wave 26: M11 被写界深度（ポスト op 5）

- ポスト op 5 = 被写界深度: クリップモード対応のビューデプス → 混同円 `clamp(|z-focus|·aperture, 0, maxCoC)`、12 サンプルのポアソンディスク収集ブラー（対称カーネル、向きの依存なし）。パラメータ `u_p0=(focus, aperture, maxCoC, 0)`、`u_p1=(near, far, clipzo, 0)`。`POST_DOF` 定数、`post_add` は kind ≤ 5 を受理。SSAO のデプステクスチャバインドを再利用。
- `parity_m11dof` / `parity_m11dofgl`（中段にフォーカス、lit）は閾値内（Web↔Metal MAE 0.99、Web↔GL 1.17）。クリップモード境界のエッジ発散を抑えるためブラー強度は控えめ。`tools/make_m11_dof_scene.mjs`。

### Wave 27: M11 LightProbe SH9 アンビエント（ABI 14 / FRAME 5 / SCENE 11）

- エンジン API `bs_lightprobe_set/read/clear/active`（ABI 14）。`World.probe_sh[27]` + `probe_active`。保存は係数_major_ `sh[i*3+c]`（i = 0..8、c = RGB）、基底順 `[L0, y, z, x, xy, yz, 3z²−1, xz, x²−y²]`、照射輝度ドメインで A0 = 0.886227 / A1 = 1.023328 / A2 = 0.858086 を事前ベーク（UE4/Frostbite 慣習）。非有限値は `BS_ERR_RANGE`。
- フレームパケット v5: プロブ活性時は固定オフセット 130880 に 28 語（語 0 = active、語 1..27 = 係数）を書いてヘッダセクション対 120/121 で公開。非活性なら対は 0 のまま、hemi パスは v4 とビット一致。
- シェーダ: GLSL に `u_probe_active` / `u_probe_sh[9]`、MSL の `MainFrameUniforms` は 3008 → 3168 バイト（`u_probe_sh_t[9]` + `u_probe_active_t`）。アンビエント選択の優先順位は `env (IBL) > probe (SH9) > hemi`。プロブは hemi アンビエントを置換し `ambient_intensity` は無視（係数は絶対値）。9 項の累計は両シェーダソースで文言一致、評価済み照射輝度はチャネル別 `max(0, e)` クランプ。
- `.bscene` v11: 最上位 `"lightprobe":{"active":0|1,"sh":[27]}` を常に書く。v ≤ 10 はキーがなくプロブオフで読込み。`scene_clear` はプロブをリセット。
- `parity_m11probe` / `parity_m11probegl`（球/ボックス/地面に上向きの帯、lit）は閾値内（Web↔Metal MAE 0.91 p99 1、Web↔GL MAE 0.33 p99 0）。シーンは `tools/make_m11_probe_scene.mjs` が生成。

### Wave 28: M12a 物理ブロードフェーズ（空間ハッシュ、ABI 変更なし）

- `engine/physics.blood` に一様グリッドの空間ハッシュ・ブロードフェーズ（`broad_hash/broad_cell/broad_push/broad_sort/broad_span/broad_candidates`）。ボディ AABB のセルを 256 バケットへハッシュし、ペアキーを `broad_keys` へ昇順に基数ソート、バケット別ビットセット（`broad_mark`）で重複除去するため、候補列は旧 O(n²) ペア列の部分集合。ナローフェーズは無変更。
- World は `broad_keys/broad_keys2/broad_hist/broad_head/broad_hcnt[256]/broad_mark` を追加（+512 バイト）、`bs_world_size()` = 31694392。
- 総当たりとのビット一致: `tools/check_broad_equivalence.mjs` はブロードフェーズ導入前のエンジン（`BS_REF_ENGINE` で読込み）へ 4 シード × 480 歩を再生し、スナップショットのバイト一致を検証。既存の物理テスト（§18 の各種スイート含む）は無変更で全通過。

### Wave 29: M12b OBB 連続衝突（CCD）+ 速度 API（ABI 15）

- `entity_set_velocity` / `entity_read_velocity`（`bs_entity_set_velocity` / `bs_entity_read_velocity`、ABI 15、エクスポート 208 個）: NaN/Inf は `BS_ERR_RANGE`、ボディなし/静的ボディは `BS_ERR_STATE`。設定でボディはウェイクアップ。
- 位置補正の後のスイープ通過（サブステップ段 7b）: ボディ 変位² ≥ `CCD_MIN_DISP_SQ` とペア別 `ccd_fast_enough`（相対スイープ変位² > 4·size_sum²、size_sum = r+r、r+minhalf、minha+minhb）でゲート。球-球は正確な二次方程式、球-ボックスはボックスローカル座標（逆回転）で正確なスラブスイープ、ボックス-ボックスは保守的バウンディング球ウィンドウ + `box_box_manifold` による 4 点 lerp プローブ、平面は開始分離/終了侵入で自己ゲート。巻き戻しは動ボディのみ接触時刻へ lerp し、ボックス回転は終端姿勢のまま、キネマティックは巻き戻さない。
- 低速シーンはビット一致を維持（CCD 組み込み後も等価性ハーネスが 4 シード通過）: ゲートは高速閾値未満では発火しない。
- テスト `tests/m12_ccd.test.mjs`: 速度の往復/エラーコード、v=−160 の球が薄いボックスを抜けない、v=−300 の球が平面を貫通しない、低速落下は従来どおり板上で静止。参考 HEAD は高速 2 ケースともトンネリングする。ABI は 14 → 15（`web/wasm.js` ゲート、`tests/abi.test.mjs`）。

### Wave 30: M12c エディタの名前付きシーン枠（コア変更なし）

- `web/editor.js` のトップバー ファイル操作にシーン枠マネージャ（`#btn-scenes`）: 現シーンを名前付き枠（最大 8、自動名前 `scene-N`）へキャプチャ、読込み、削除。枠は `localStorage`（`bloodstone.sceneSlots.v1`、`.bscene` バイトの base64）に永続化し、クォータ超過は通知して既存枠を保つ。
- 読込みは undo 1 エントリ（`scene-slot-load`）を記録し、シーン一覧とインスペクタを更新。e2e セクション 24（`tools/e2e.mjs`）はキャプチャ → 読込み → 削除をコンソールエラーゼロで検証。

### Wave 31: M12d プラットフォーム検証 — Linux/X11 実走、Wayland、Windows（エンジン変更なし）

- `native/gl/platform_wayland.c`: EGL-on-Wayland ホスト（`EGL_PLATFORM_WAYLAND_KHR`、`wl_egl_window`、libdecor のトップレベル（configure/close）、xkbcommon キーボード、ポインタはボタン + v120 ホイール蓄積）。`visible=0` は `EGL_PLATFORM_SURFACELESS_MESA` + pbuffer/surfaceless コンテキストへフォールバック。`native/gl/build.sh` は `BSG_PLATFORM=wayland` で選択（リンクは `-lwayland-client -lwayland-egl -lEGL -lxkbcommon -ldecor-0`）。
- Debian trixie コンテナ（`bs-verify`）で検証: Weston headless + llvmpipe 上で Wayland ホストの実走（ウィンドウ付き 300 フレームの perf 行を確認）、既存 X11 経路は Xvfb 上で `verify-gl: ok`（オフスクリーン 4 ビュー + ウィンドウ付き 300 フレーム計測行）。
- `tools/build_windows_cross.sh`: Docker で `dist/bloodstone-gl-win.exe`（PE32+ コンソール、mingw-w64、静的リンク）と `dist/bloodstone.dll`（PE32+ DLL、`blood build --target windows-x64 --emit cdylib`、xwin で splat した MSVC/SDK ライブラリを `LIB=...;...` でリンク）を生成。実機 Windows での実行は未検証のまま。
- `native/gl/build_windows.ps1` はホストリンクに必要な全依存（gltf_images.c、decode.c、meshopt、basis + zstd、draco）をコンパイルするよう修正。
- mingw の `-Warray-bounds` で実バグを発見・修正: `glrenderer.c` の `TEX_UNIT_COUNT` が 11 で unit 13（`scene_copy_tex`）のバインドが範囲外だったため 14 へ（mac・Linux の GL ホストを再ビルドして再検証）。

## 20. 既知の制約と将来拡張

- 容量は固定で、超過はエラーになる（§5.1 の表）。容量を増やす場合は `world.blood` の配列長と容量表を同時に更新し、ABI バージョンを上げる。World のサイズは `bs_world_size()` で取得する（ABI 15 時点で 31694392 バイト）。
- テクスチャ / PBR マップ / 透過 / IBL / フォグ / スカイボックスは M2、インスタンシング / LOD / スプライト / パーティクル / ポストは M3、アニメーション / スキニング / モーフは M4、glTF 完全版 / OBJ / STL / PLY / フライ操作は M5、EXT_meshopt_compression と glTF rotation チャンネルは M6、HDR レンダターゲットとホスト描画は M7、`KHR_texture_transform` rotation、CUBICSPLINE、アニメ駆動キネマティックボディ、KTX2/Basis は M8、Draco メッシュ圧縮（ホストデコーダ + エンジンのアクセサ再マップ）は M8a、ポイントキューブ / カスケード / バリアンスシャドウは M9、clearcoat + ior/specularIntensity Fresnel を含む 64 語の物理マテリアル仕様は M10a で実装済み。アニメーションは剛体付きエンティティ（静的/動的）を対象外とする。glTF バイナリ作業領域は 768KiB 固定。
- 影は最大 4 スロット（`MAX_SHADOWS`）。指向性/スポットは単一 2048² フェース、ポイントライトは 6 フェース 1024² キューブアトラス（M9a）、指向性はカスケードシャドウマップ（4 キャスケード、M9b）かバリアンスシャドウマップ（RG16F モーメント + 分離ブラー + Chebyshev クランプ、M9c）を選べる。半球ライトは影を落とさない。影の VP はカメラに依存しない固定の注視点と範囲（指向性 ±18 / 1..70、スポットはコーンと範囲）で決まる。CSM キャスケードはカメラ視錐台にフィットし、カメラ移動で再描画する。
- レイキャストは三角形交差のみで、AABB のブロードフェーズや BVH を持たない。ヒット数は最大 16 件（`bs_raycast`）で、`bs_pick` は最近 1 件だけを返す。
- 剛体を持つエンティティはルートでなければならない（親を持つエンティティへの `bs_entity_set_body` は `BS_ERR_STATE`）。物理はボディのワールド姿勢をエンティティのローカル姿勢へ直接は書き戻さず、ルートのトランスフォームとして同期する。
- カメラ操作（orbit / pan / zoom / tick）は `camera_revision` を増やす（ABI 7 で `scene_revision` から分離）。影キャッシュはコア計算ハッシュ（ヘッダ 87..90、カメラ除外）で判定するため、カメラのみ移動では影を再描画しない。静止したシーンとカメラでは影パスは省略される。
- エディタは数値入力と 3D ギズモ（移動 / 回転 / スケール、軸拘束ドラッグ、ワールド軸）でトランスフォームを編集する。ギズモ操作は undo スタックに 1 エントリとして記録される。
- アンドゥ / リドゥ: シーン快照スタック（上限 128、同一操作は 1 秒窓でコアレス）。Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y とツールバーボタン。
- 回転はオイラー 6 次数（XYZ / XZY / YXZ / YZX / ZXY / ZYX、適用順表記）を選択可能。内部は quaternion、次数切替は表示角を維持して再解釈する。ジンバルロック時は自由度 1 を 0 に固定して復元（roundtrip 検証済み）。
- マテリアルのアルベドマップがある場合、サンプラー UI（Wrap S/T、Mag、Min）から `bs_texture_set_sampler` を編集できる。
- ファイル読み込み上限はコアと同じ 8MiB（埋め込み画像は 4MiB）。
- 物理は単一スレッド。ブロードフェーズはボディ AABB セルの空間ハッシュグリッド（M12a、Wave 28）で、ナローフェーズに保守的バウンディング球の事前除外を残し、旧総当たりと同じ結果をビット一致で再現する。
- エンティティ名は 64 バイト（UTF-8）まで。シーン読み込みと glTF 取り込みでは切り詰める。
- Windows のネイティブホスト（Win32/WGL）は Docker でクロスビルド検証済み（`tools/build_windows_cross.sh`: mingw-w64 のホスト exe + `blood --target windows-x64 --emit cdylib` の DLL を xwin splat の MSVC/SDK ライブラリでリンク）。実機 Windows での実行は未検証のまま。
- Linux の OpenGL ホストは X11（既定）と Wayland（`BSG_PLATFORM=wayland`、Wave 31）に対応。Wayland ビルドのオフスクリーン（`--offscreen`）は EGL surfaceless を使い、X11 ビルドは Xvfb 内でオフスクリーン描画する。Wayland は Weston headless + llvmpipe で実走検証済み。
- macOS の OpenGL ホストはオフスクリーン専用。ウィンドウ表示には Metal 版 `bloodstone-view` を使う。
- OpenGL ホストの shadow 表示は Metal / WebGL2 と影の境界で 1 テクセル幅の差が出やすく、p99 が §11.9 の閾値を超える場合がある（§11.10）。lit / albedo / normal は一致する。
- Linux でのビルドには Clang 16 以上が必要（Blood の要件）。Ubuntu 22.04 の clang 14 ではビルドできない。
- その後の実装: M9 ポイントキューブ / カスケード / バリアンスシャドウ、M10a/b 物理マテリアル + transmission / dispersion、M11 AgX / Neutral トーンマップ・SSAO・DOF・LightProbe、M12a 空間分割ブロードフェーズ、M12b OBB 連続衝突 + 速度 API、M12c エディタのシーン枠、M12d Wayland ネイティブ + EGL surfaceless + Windows クロスビルド検証、M16 FBX（ufbx ホスト wasm）/ USD（.usdc crate + .usda pure-JS リーダ）のホストローダーを glTF 取り込みにブリッジしクロスフォーマット画素パリティゲート付き（§13.3.2。USDZ / コンポジションアーク / FBX blend shape は未対応）。I37 コンピュート cull プロトタイプ: `shaders/wgsl/cull.wgsl` は WebGPU ホストで `&cullgpu=1` オプトインにより `bs_cull_set_mode` の CPU cull をミラーし、ヘッドレス（`tests/m17_cull.test.mjs`、Math.fround ミラー）で語単位、ブラウザ内で CPU ground truth とバイト単位一致を検証済み。cull はエンジン側のままなので全ホストは同じ圧縮フレームを消費する（ABI 変更なし）。将来拡張: レイトレースの BVH / ブロードフェーズ、物理のスレッド並列化。
