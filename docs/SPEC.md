# Bloodstone 技術仕様書

対応する製品要件: `docs/PRD.md`
対象バージョン: Bloodstone 0.1.0、ABI バージョン 1、シーン形式バージョン 1、マテリアル形式バージョン 1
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
│   ├── camera.blood         周回カメラ、行列生成、ピッキング
│   ├── mesh.blood           プリミティブ生成、メッシュ情報、頂点読み出し
│   ├── material.blood       マテリアル表、.bmat 入出力
│   ├── json.blood           動的確保なしの JSON カーソルとライタ
│   ├── gltf.blood           GLB 取り込み
│   ├── scene.blood          .bscene 保存・読み込み
│   ├── frame.blood          フレームパケット生成
│   ├── showcase.blood       ショーケース構築と既定シーン
│   ├── strings.blood        固定長 UTF-8 文字列、base64、数値書式
│   ├── api.blood            @export 関数（bs_*）
│   └── tests.blood          Blood 単体テスト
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
| ABI | 1 | `bs_abi_version()` |
| フレームパケット | 1 | ヘッダ語 0 |
| シーン形式 | 1 | JSON の `version` |
| マテリアル形式 | 1 | JSON の `version` |

## 5. 固定容量と World

### 5.1 容量

| 定数 | 値 | 内容 |
| --- | --- | --- |
| `MAX_VERTICES` | 32768 | 頂点ストアの総数。1 頂点 32 バイト。 |
| `MAX_INDICES` | 131072 | インデックスストアの総数。1 要素 32 ビット。 |
| `MAX_MESHES` | 32 | メッシュ数。 |
| `MAX_MATERIALS` | 32 | マテリアル数。 |
| `MAX_ENTITIES` | 256 | エンティティスロット数。 |
| `MAX_BODIES` | 128 | 剛体ボディ数。 |
| `MAX_LIGHTS` | 9 | ライト総数（指向性 1 灯まで、点光源 8 灯まで）。 |
| `MAX_NAME_BYTES` | 48 | エンティティ、メッシュ、マテリアル名の UTF-8 バイト長上限。 |

- 容量は `World` 内の固定配列長として数値リテラルで記述する。`engine/world.blood` の容量定数と配列長は一致させる。
- `World` の概算サイズは約 1.6MB。正確な値は `bs_world_size()` が返す。
- ホストは `bs_world_size()` バイトを 16 バイト境界に確保し、`bs_world_init` を 1 回呼んでから使う。
- wasm では `blood_alloc(size, 16)`、ネイティブでは `calloc(1, size)` または `aligned_alloc` を使う。
- `World` の内部フィールド配置は生成ヘッダに従う。ホストが直接参照してよいのは生成ヘッダの型名とサイズだけで、状態の読み書きは ABI 関数を使う。ただしネイティブホストは生成ヘッダ経由で `World` の値を読んでもよい。

### 5.2 World が保持するもの

- メッシュストア: 頂点配列、インデックス配列、頂点数、インデックス数、メッシュ記述子列。
- マテリアル表: 名前、種別、色、金属度、粗さ、放射色・強度、パラメータ 4 個。
- ECS 列: アクティブフラグ、トランスフォーム、レンダラ情報、名前バッファ。
- 剛体列: 形状、種別、質量と逆質量、慣性、速度、摩擦、反発、減衰、スリープ状態、初期姿勢。
- ライト列: 種別、方向または位置、色、強度、範囲、影フラグ。
- カメラ: 注視点、方位、仰角、距離、視野角、ニア、ファー、自動周回フラグ。
- シミュレーション: 重力、タイムスケール、反発係数スケール、一時停止、累積時間、固定ステップ時刻、パルス設定。
- 表示: 表示モード、環境光の上半球色・下半球色・強度。
- 改訂番号: `scene_revision` と `mesh_revision` の 2 つを持つ。
  - `scene_revision` は、エンティティの追加・削除・表示/影フラグ・メッシュ割り当て、ライトの追加・設定・削除、マテリアルの追加・更新、シーン・デモの構築、glTF 取り込み、読み込みの巻き戻し、シーン内容の消去で増える。ホストのシーンメタデータ同期（エンティティ走査、選択の解除、影キャッシュの無効化）に使う。
  - `mesh_revision` は、メッシュの追加、全消去、glTF 取り込みと巻き戻しで増える。ホストの GPU メッシュバッファ同期に使う。`world_init` は両方を 0 に戻す。

### 5.3 エンティティとコンポーネント

- エンティティはスロット番号で参照する。
- すべてのアクティブなエンティティはトランスフォームと名前を持つ。
- すべてのエンティティは有効なメッシュとマテリアルを持つ（レンダラは常に存在する）。
- 物理ボディは任意で、`entity` フィールドで所属エンティティを示す。
- 追加は最小の非アクティブスロットを再利用する。存在しなければ `entity_count` を増やす。
- 削除はスロットを非アクティブにし、対応するボディを非アクティブにする。他のエンティティのインデックスは変えない。
- 構造変更（追加、削除、読み込み、取り込み）の後、ホストはシーン情報を読み直す。削除したエンティティの選択は解除する。
- 走査順は常にインデックス昇順。これが物理のペア生成順とフレームパケットのインスタンス順になる。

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
- glTF やシーンから読み込む名前が長すぎる場合は、UTF-8 の文字境界で 48 バイト以下に切り詰める。
- 数値を含む構造化スライスは、すべて `f32` の固定個数配列とする。整数値も `f32` で正確に表せる範囲（16777216 未満）に収める。
- 小数を含む入力値が NaN の場合は `BS_ERR_RANGE`。無限大や範囲外は仕様された範囲へクランプする。

### 6.4 エクスポート一覧

以下は Blood 側のシグネチャで示す。JS では各スライス引数が「ポインタ、長さ」の 2 引数に展開される。

#### 6.4.1 ライフサイクルと情報

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_abi_version() -> u32` | 1 | ABI バージョン。 |
| `bs_world_size() -> u32` | バイト数 | `World` のサイズ。 |
| `bs_world_init(mut w: World) -> i32` | 0 | 全領域をゼロ化し、既定カメラ、既定環境光、既定シミュレーション値にする。シーンは空。 |
| `bs_scene_clear(mut w: World) -> i32` | 0 | シーン内容を空にし、既定カメラ、時刻 0、一時停止、重力 (0,-9.81,0)、タイムスケール 1、反発スケール 1、表示モード 0 にする。 |
| `bs_scene_default(mut w: World) -> i32` | 0 | 空にして、既定マテリアルとグリッドマテリアル、平面メッシュ、床 1 枚（静的平面ボディ）、指向性ライト 1 灯を置く。一時停止状態で開始。 |
| `bs_demo_build(mut w: World) -> i32` | 0 | ショーケースを構築する。7 章の内容に一致させる。実行状態（一時停止なし）で開始。 |
| `bs_scene_revision(w: World) -> u32` | 改訂番号 | シーン構造・表示・影フラグ・ライト・マテリアル・メッシュ変更で増える番号。ホストのシーン情報同期と影キャッシュ無効化に使う。 |
| `bs_mesh_revision(w: World) -> u32` | 改訂番号 | メッシュストアの変更（追加、全消去、glTF 取り込み）で増える番号。ホストの GPU メッシュ同期に使う。 |
| `bs_world_state(w: World, mut out: [f32]) -> i32` | 0 | 40 語の状態を書く。out 長 40 未満は `BS_ERR_BUFFER_TOO_SMALL`。 |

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

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_camera_orbit(mut w: World, dx: f32, dy: f32) -> i32` | 0 | ドラッグ移動量（ピクセル）。`yaw -= dx * 0.005`、`pitch -= dy * 0.005`。 |
| `bs_camera_pan(mut w: World, dx: f32, dy: f32) -> i32` | 0 | 注視点をカメラの右・上方向へ移動。`target += (-right*dx + up*dy) * distance * 0.0015`。 |
| `bs_camera_zoom(mut w: World, delta: f32) -> i32` | 0 | `delta` はホイール量。`distance *= exp(clamp(delta, -500, 500) * 0.0012)`。 |
| `bs_camera_tick(mut w: World, dt: f32, input_hold: u32) -> i32` | 0 | 自動周回が有効で `input_hold == 0` のとき `yaw += 0.12 * dt`。 |
| `bs_camera_reset(mut w: World) -> i32` | 0 | カメラを既定値へ戻す（自動周回フラグは維持）。 |
| `bs_camera_set_auto(mut w: World, enabled: u32) -> i32` | 0 | 自動周回の有効無効。 |
| `bs_camera_read(w: World, mut out: [f32]) -> i32` | 0 | 12 語: target xyz、yaw、pitch、distance、fovY、near、far、auto（0/1）、予約 2。 |
| `bs_pick(w: World, ndc_x: f32, ndc_y: f32) -> i32` | エンティティ番号または -1 | 表示中のエンティティのワールド境界球とレイの最近交差。 |

カメラ制約: `pitch` は [-0.10, 1.45]、`distance` は [3.0, 40.0]、`target` は x,z が [-15, 15]、y が [-2, 12]、`fovY` は固定 0.785398、`near` 0.1、`far` 120.0。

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
| `bs_material_add(mut w: World, spec: [f32], name: [u8]) -> i32` | 番号 | 16 語の spec で追加。 |
| `bs_material_set(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | パラメータを置き換える。名前は維持。 |
| `bs_material_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 16 語の spec を書く。 |
| `bs_material_name(w: World, idx: i32, mut out: [u8]) -> i32` | バイト数 | 名前を書く。out 長不足はエラー。 |
| `bs_material_find(w: World, name: [u8]) -> i32` | 番号または -1 | 名前が一致する最初のマテリアル。 |
| `bs_material_import(mut w: World, json: [u8]) -> i32` | 番号 | `.bmat` を取り込む。同名があれば更新、なければ追加。 |
| `bs_material_export(w: World, idx: i32, mut out: [u8]) -> i32` | バイト数 | `.bmat` JSON を書く。不足は `BS_ERR_BUFFER_TOO_SMALL`。 |

マテリアル spec の 16 語:

| 語 | 内容 |
| --- | --- |
| 0 | kind: 0 PBR、1 グリッド、2 プラズマ |
| 1..4 | base_color r, g, b, a（リニア） |
| 5 | metallic |
| 6 | roughness |
| 7..9 | emissive r, g, b（リニア） |
| 10 | emissiveStrength |
| 11..14 | params[0..3] |
| 15 | 予約（0） |

正規化: metallic と roughness は [0,1]、base_color は [0,1]、emissive は [0,8]、emissiveStrength は [0,32]、params は [-64,64] にクランプ。kind が 0〜2 以外なら `BS_ERR_RANGE`。

#### 6.4.6 エンティティ

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_entity_count(w: World) -> u32` | スロット数 | `entity_count`（未使用スロットを含む）。 |
| `bs_entity_add(mut w: World, mesh: i32, material: i32) -> i32` | エンティティ番号 | 原点・単位姿勢・表示・影あり、名前 `Entity N`、ボディなしで追加。 |
| `bs_entity_remove(mut w: World, idx: i32) -> i32` | 0 | 無効化し、対応ボディも無効化。 |
| `bs_entity_set_transform(mut w: World, idx: i32, trs: [f32]) -> i32` | 0 | 10 語: position xyz、quaternion xyzw、scale xyz。正規化して保持。ボディがあれば姿勢と初期姿勢を更新し、速度を 0 に、スリープを解除。 |
| `bs_entity_set_mesh(mut w: World, idx: i32, mesh: i32) -> i32` | 0 | メッシュを差し替える。ボディ形状は変えない。 |
| `bs_entity_set_material(mut w: World, idx: i32, material: i32) -> i32` | 0 | マテリアルを差し替える。 |
| `bs_entity_set_flags(mut w: World, idx: i32, visible: u32, cast_shadow: u32) -> i32` | 0 | 表示と影の投射を設定。 |
| `bs_entity_set_name(mut w: World, idx: i32, name: [u8]) -> i32` | 0 | 名前を設定。48 バイト超は `BS_ERR_RANGE`。 |
| `bs_entity_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 40 語の情報を書く。 |
| `bs_entity_name(w: World, idx: i32, mut out: [u8]) -> i32` | バイト数 | 名前を書く。 |
| `bs_entity_set_body(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | ボディを設定または置換。既存ボディは同じスロットで更新する。 |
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
| 8..10 | position xyz |
| 11..14 | rotation xyzw |
| 15..17 | scale xyz |
| 18 | radius（sphere のとき。それ以外 0） |
| 19..21 | half_extents xyz（box のとき。それ以外 0） |
| 22 | mass |
| 23 | restitution |
| 24 | friction |
| 25 | linear_damping |
| 26 | angular_damping |
| 27..29 | angular_velocity xyz（現在値） |
| 30..32 | linear_velocity xyz（現在値） |
| 33..39 | 予約。0 |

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
- ボディの初期姿勢は `bs_entity_set_body` を呼んだ時点のエンティティ姿勢。`bs_physics_reset` はこの姿勢へ戻す。
- エンティティに既にボディがある状態で `bs_entity_set_body` を呼ぶと、ボディを新しい仕様で置き換え、初期姿勢を現在のトランスフォームにする。
- `bs_entity_set_transform` は現在姿勢と初期姿勢の両方を更新する。静的・キネマティックボディの姿勢も即座に反映する。

#### 6.4.7 ライト

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_light_count(w: World) -> u32` | 件数 | ライト数。 |
| `bs_light_add(mut w: World, spec: [f32]) -> i32` | 番号 | 16 語の spec で追加。指向性が既にあり 2 灯目なら `BS_ERR_CAPACITY`。 |
| `bs_light_set(mut w: World, idx: i32, spec: [f32]) -> i32` | 0 | ライトを置き換える。 |
| `bs_light_read(w: World, idx: i32, mut out: [f32]) -> i32` | 0 | 16 語の spec を書く。 |
| `bs_light_remove(mut w: World, idx: i32) -> i32` | 0 | インデックスを詰めずに無効化する。 |
| `bs_set_pulse_light(mut w: World, light: i32, base_intensity: f32, depth: f32, speed: f32) -> i32` | 0 | パルス対象の点光源を設定する。`light` が -1 ならパルスなし。 |

ライト spec の 16 語:

| 語 | 内容 |
| --- | --- |
| 0 | kind: 0 指向性、1 点光源 |
| 1..3 | 指向性: 光源へ向かう方向ベクトル（エンジンが正規化）。点光源: 位置 xyz。 |
| 4..6 | color r, g, b（リニア） |
| 7 | intensity（≥ 0） |
| 8 | range（点光源。0 より大。指向性では無視） |
| 9 | casts_shadow（0/1。指向性のみ有効） |
| 10..15 | 予約（0） |

- 影を落とすのは、`casts_shadow != 0` の最初の指向性ライト 1 灯だけ。
- 有効なライトは 1 灯の指向性と最大 8 灯の点光源。追加・設定・削除後もこの上限を守る。

#### 6.4.8 シーン入出力と glTF

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_scene_save(mut w: World, mut out: [u8]) -> i32` | バイト数 | `.bscene` JSON を書く。不足は `BS_ERR_BUFFER_TOO_SMALL`。 |
| `bs_scene_load(mut w: World, bytes: [u8]) -> i32` | アクティブエンティティ数 | 検証後に置き換える。失敗時は元のシーンを保つ。 |
| `bs_scene_max_bytes() -> u32` | 4194304 | 保存バッファの最大バイト数。読み込み入力の上限も同じ。 |
| `bs_gltf_import(mut w: World, bytes: [u8]) -> i32` | 追加エンティティ数 | GLB を取り込む。失敗時は元のシーンを保つ。 |
| `bs_scene_spawn_primitive(mut w: World, kind: u32, material: i32) -> i32` | エンティティ番号 | プリミティブ用メッシュを探すか作って、エンティティを追加。位置はカメラ注視点（平面は y=0）。 |
| `bs_scene_generate_material_name(mut w: World, base: [u8], mut out: [u8]) -> i32` | バイト数 | 既存名と重複しない `base`, `base 2`, `base 3` ... を返す。 |

`bs_scene_load` は 2 パスで行う。第 1 パスで構文、バージョン、容量、参照、base64 の長さを完全に検証し、第 2 パスで `World` を空にして書き込む。第 1 パスで失敗した場合は `World` に触れない。構文や base64 の誤りは `BS_ERR_FORMAT`、存在しないメッシュ・マテリアル・ライトを指す参照は `BS_ERR_RANGE`、バージョンが 1 以外は `BS_ERR_VERSION` を返す。

`bs_gltf_import` はトップレベルの全キーを先に走査して各セクションの位置と件数を記録し、buffers → bufferViews → accessors → meshes → nodes → scenes の依存順に解析する（13.3.1）。失敗時は追加分を巻き戻し、元のシーンを保つ。

#### 6.4.9 フレーム生成

| 関数 | 戻り値 | 内容 |
| --- | --- | --- |
| `bs_frame_max_words() -> u32` | 8416 | フレームパケットの最大語数（`f32` 単位）。 |
| `bs_build_frame(w: World, width: u32, height: u32, clip_zero_to_one: u32, mut out: [f32]) -> i32` | 書き込んだ語数 | 10.1 のパケットを書く。`width` と `height` は 1 以上。`clip_zero_to_one` は WebGL2 で 0、Metal で 1。 |

### 6.5 フレームパケット

ワードはすべて 32 ビットの `f32`。整数も正確に表せる値として格納する。

- ヘッダ: 先頭 80 語。
- ライト: 80 語目から、1 灯 16 語、最大 9 灯（144 語）。
- インスタンス: 224 語目から、1 件 32 語、最大 256 件（8192 語）。
- 最大語数: 224 + 8192 = 8416。

#### 6.5.1 ヘッダ

| 語 | 内容 |
| --- | --- |
| 0 | パケットバージョン（1） |
| 1 | instance_count |
| 2 | light_count |
| 3 | shadow_light_index（影を落とす指向性ライトの番号。なければ -1） |
| 4 | width |
| 5 | height |
| 6 | time（シェーダーのアニメーション時刻） |
| 7 | view_mode（0〜3） |
| 8..10 | camera_pos xyz |
| 11..13 | ambient_sky r, g, b |
| 14..16 | ambient_ground r, g, b |
| 17 | ambient_intensity |
| 18..31 | 予約。0 |
| 32..47 | view_proj（16 語、列優先） |
| 48..63 | shadow_view_proj（16 語、列優先。影なしなら単位行列） |
| 64 | shadow_texel_x（1/2048） |
| 65 | shadow_texel_y（1/2048） |
| 66 | shadow_normal_bias（0.02 m） |
| 67 | shadow_depth_bias（0.0015、深度 [0,1] 基準） |
| 68..79 | 予約。0 |

`view_proj` と `shadow_view_proj` は `clip_zero_to_one` に従って作る。

- `clip_zero_to_one == 0`: `perspective_rh_no`、影は `orthographic_rh_no`。
- `clip_zero_to_one == 1`: `perspective_rh_zo`、影は `orthographic_rh_zo`。

#### 6.5.2 ライト（各 16 語、80 語目から）

| 相対語 | 内容 |
| --- | --- |
| 0 | kind（0 指向性、1 点光源） |
| 1..3 | 指向性: 光源へ向かう単位方向。点光源: 位置 xyz。 |
| 4..6 | color r, g, b（リニア） |
| 7 | intensity（パルス反映後の現在値） |
| 8 | range（点光源） |
| 9 | casts_shadow（0/1） |
| 10..15 | 予約。0 |

#### 6.5.3 インスタンス（各 32 語、224 語目から）

アクティブで `visible != 0` のエンティティをインデックス昇順に並べる。

| 相対語 | 内容 |
| --- | --- |
| 0..15 | model（16 語、列優先）。`from_scale_rotation_translation`。 |
| 16..19 | base_color r, g, b, a（リニア） |
| 20 | metallic |
| 21 | roughness |
| 22..24 | emissive r, g, b（リニア） |
| 25 | emissiveStrength |
| 26 | material kind（0、1、2） |
| 27 | mesh 番号 |
| 28..31 | params[0..3] |

予約語は必ず 0 を書く。ホストは `instance_count` と `light_count` の範囲だけを読む。

### 6.6 頂点レイアウト

`bs_mesh_read` の `vout` に書かれる 1 頂点は 32 バイトで、リトルエンディアンの `f32` 8 個。

| バイト | 内容 |
| --- | --- |
| 0..11 | position x, y, z |
| 12..23 | normal x, y, z（正規化済み） |
| 24..31 | uv u, v |

インデックスはリトルエンディアンの `u32`。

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

- 注視点 `target`、`yaw`、`pitch`、`distance` からカメラ位置を求める。
  `eye = target + distance * (sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch))`
- ビュー行列は `look_at_rh(eye, target, (0,1,0))`。
- 射影行列は、`clip_zero_to_one` が 0 なら `perspective_rh_no(fovY, aspect, near, far)`、1 なら `perspective_rh_zo(fovY, aspect, near, far)`。`aspect = width / height`。
- 影の行列は、`shadow_light_index` の指向性ライトの方向 `d`（光源へ向かう単位ベクトル）から求める。
  - 注視点 `focus = (0, 0.5, 0)`。
  - 光源位置 `light_pos = focus + d * 30`。
  - ビュー行列 `look_at_rh(light_pos, focus, up)`。`d` が (0, ±1, 0) に近い場合は `up = (0,0,1)`、それ以外は `(0,1,0)`。
  - 射影行列は半幅 18、near 1、far 70 の正射影。`clip_zero_to_one` が 0 なら `orthographic_rh_no`、1 なら `orthographic_rh_zo`。
- 影を落とすライトがない場合、`shadow_light_index = -1`、`shadow_view_proj` は単位行列。

### 10.2 ピッキング

- NDC の `ndc_x`、`ndc_y` からカメラ位置 `eye` と視線方向を求める。
  `forward = normalize(target - eye)`、`right = normalize(cross(forward, (0,1,0)))`、`up = cross(right, forward)`。
  `dir = normalize(forward + right * ndc_x * aspect * tan(fovY/2) + up * ndc_y * tan(fovY/2))`。
- アクティブで表示中の全エンティティについて、メッシュ境界 `[mesh_min, mesh_max]` をエンティティのローカル空間に変換した軸平行境界箱で判定する。
  - レイをローカル空間へ変換する。`ol = conjugate(rot) * (eye - pos) / scale`、`dl = conjugate(rot) * dir / scale`（除算は成分ごと）。スケールのいずれかの成分の絶対値が `1e-9` 未満のエンティティは対象外。
  - スラブ法で交差区間 `[tmin, tmax]` を求める。`dl` の成分の絶対値が `1e-12` 未満の軸は、`ol` の成分が境界内なら制約なし、外なら非交差。それ以外の軸は `(min - ol) / dl` と `(max - ol) / dl` を小さい順に `ta`, `tb` として `tmin = max(tmin, ta)`、`tmax = min(tmax, tb)`。
  - `tmax >= tmin` かつ `tmax > 0` なら交差とし、`t = tmin`（`tmin > 0`）または `t = tmax`（`tmin <= 0`、カメラが箱の内側）。
- 交差したエンティティのうち `t > 0` が最小のものを選び、そのエンティティ番号を返す。交差がなければ -1。

## 11. レンダリング

### 11.1 パス構成

1. **空パス**: フルスクリーン三角形で背景グラデーションを描く。深度テストなし、深度書き込みなし。
2. **シャドウパス**: 影を落とす指向性ライトから、影を落とすアクティブエンティティを深度のみで描く。対象は 2048×2048 の深度テクスチャ。フレームパケットに `castShadow` は含めないため、ホストは `bs_entity_read` で全エンティティを走査し、`active && visible && castShadow` のものを描く。
   - すべてのホスト（WebGL2、Metal、OpenGL 3.3）は影パスをキャッシュする。前回の影パス実行時と次の値がすべて等しいフレームでは影パスを省略し、前回の深度テクスチャをそのままメインパスで使う: `shadow_light_index`、`scene_revision`、`mesh_revision`、インスタンス数、`shadow_view_proj`、各インスタンスのメッシュ番号とモデル行列 16 語。
   - 比較対象はフレームパケットの全インスタンス（フレームに含まれるのはアクティブかつ表示中のエンティティ）とする。影を落とさないエンティティの変更でもキャッシュは無効になるが、見た目は変わらない。
   - 影を落とすライトが無いフレーム（`shadow_light_index < 0`）はキャッシュを判定しない。コンテキスト復元、リサイズによる再初期化、メッシュの再同期でもキャッシュを無効にする。
3. **メインパス**: インスタンスを 1 件ずつ描く。深度テスト有効（less）、深度書き込み有効、カリングなし（両面描画）。フラグメントシェーダーは両面で法線を視線方向に応じて反転する。
4. **選択パス**（エディタとネイティブビューアのみ）: 選択エンティティのワールド AABB を 0.04m 広げた線分 12 本を描く。色は (0.30, 0.90, 1.00)。深度テスト有効、深度書き込みなし。選択状態は `World` に含めず、ホストが保持する。

- 選択パスはパリティ検証の対象外（検証時は選択なし）。
- 両面描画のため、面の裏表で法線を反転する。GLSL は `gl_FrontFacing`、MSL は `front_facing` 属性を使う。
- 解像度はフレームの width・height。ビューポートは全面。

### 11.2 シェーディング

フラグメントシェーダーの共通式。ワールド法線 `N` は両面補正後、視線 `V = normalize(camera_pos - world_pos)`。

- 入力: `baseColor`（リニア RGB）、`metallic`、`roughness`、`emissive`（リニア RGB）、`emissiveStrength`、`params`。
- `rough = clamp(roughness, 0.04, 1.0)`、`alpha = rough * rough`。
- `F0 = mix(vec3(0.04), baseColor, metallic)`。
- 直接光（指向性 1 灯と点光源 8 灯まで）の合計を次の式で求める。

```
D = alpha^2 / (pi * ((N·H)^2 * (alpha^2 - 1) + 1)^2)
G1(x) = x / (x * (1 - k) + k), k = (rough + 1)^2 / 8
G = G1(N·L) * G1(N·V)
F = F0 + (1 - F0) * (1 - V·H)^5
spec = D * G * F / (4 * (N·L) * (N·V) + 1e-4)
diff = (1 - F) * (1 - metallic) * baseColor / pi
contribution = (spec + diff) * radiance * (N·L)
```

- 指向性ライトの放射輝度 `radiance = color * intensity * shadow`。`N·L <= 0` なら寄与 0。
- 点光源の `radiance = color * intensity * attenuation`。`d = length(light_pos - world_pos)`、`if d >= range then attenuation = 0 else attenuation = (1 - (d/range)^4)^2 / (d^2 + 0.25)`。点光源に影はない。
- 環境光: `hemi = mix(ambient_ground, ambient_sky, 0.5 + 0.5 * N.y) * ambient_intensity`。
  - `F_amb = F0 + (max(vec3(1 - rough), F0) - F0) * (1 - max(N·V, 0))^5`。
  - `ambient_diff = (1 - F_amb) * (1 - metallic) * baseColor * hemi`。
  - `ambient_spec = F_amb * hemi * (1 - rough * 0.7)`。
- 合計 `linear = direct_sum + ambient_diff + ambient_spec + emissive_term`。`emissive_term` はマテリアル種別で決まる（11.3）。

影の計算:

- フラグメントで `sp = shadow_view_proj * vec4(world_pos + N * shadow_normal_bias, 1)` を計算する。
- WebGL2: `uvz = sp.xyz / sp.w * 0.5 + 0.5`。
- Metal: `uv = sp.xy / sp.w * 0.5 + 0.5`、`z = sp.z / sp.w`。
- `uv` が [0,1] の外、または `z` が [0,1] の外なら `shadow = 1`。
- 影テクスチャの 3×3 近傍を `shadow_texel` 間隔で比較し、`stored_depth + shadow_depth_bias < z` なら影（0）、そうでなければ光（1）とし、9 タップの平均を `shadow` とする。
- 影を落とすライトが無効（`shadow_light_index < 0`）のときは `shadow = 1`。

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
- 影の深度テクスチャは `DEPTH_COMPONENT24`、フィルタ `NEAREST`、ラップ `CLAMP_TO_EDGE`、比較モードなし。フラグメントでは `sampler2D` として `texture(...).r` を読む。
- シャドウパスの深度バイアスは `gl.enable(gl.POLYGON_OFFSET_FILL)`、`gl.polygonOffset(1.5, 2.0)`。
- 各インスタンスはユニフォームで描く。1 ドローあたりのユニフォームは 80 ベクタ未満に収める（モデル、法線行列、ビュー射影、影行列、環境光、指向性 1 灯、点光源 8 灯、マテリアル）。
- メッシュごとに VAO を作り、頂点属性は `location 0: position`、`1: normal`、`2: uv`。インスタンスは VAO を切り替えず、メッシュが変わるたびに VAO をバインドする。
- 解像度は CSS サイズに `min(devicePixelRatio, 2)` を掛ける。plain モードは devicePixelRatio を 1 に固定し、クエリの w×h をそのまま使う。
- `webglcontextlost` ではループを止めてエラーメッセージを表示し、`webglcontextrestored` で全リソースを再作成して継続する。

### 11.8 Metal 実装

- ランタイムで `newLibraryWithSource:` により MSL をコンパイルする。失敗時はエラー文字列を表示し、オフスクリーンでは終了コード 4 で終了する。
- パイプライン: 空、シャドウ（頂点のみ、フラグメントなし）、メイン、線分。
- テクスチャ形式: カラーは `bgra8Unorm`（オフスクリーンは `rgba8Unorm`）、深度は `depth32Float`。OFFSCREEN のカラーテクスチャは共有ストレージで読み戻す。
- 影の深度テクスチャは `depth32Float`、サンプラは `nearest`、`clamp_to_edge`。`depth2d<float>` を `sample` して深度を得る。
- シャドウパスの深度バイアスは `setDepthBias:2.0 slopeScale:1.5 clamp:0.0`。
- フレーム共通のフラグメントユニフォームは `MainFrameUniforms`（608 バイト）、インスタンス固有のフラグメントユニフォームは `MainInstanceUniforms`（64 バイト）。構造体は `native/frame.h` と `shaders/msl/shaders.metal` で同じオフセットを持ち、両方に `_Static_assert` がある。共通部分はシーンパスで 1 回だけ `setFragmentBytes:atIndex:0` で書き、インスタンスごとに `MainInstanceUniforms` を `atIndex:1` へ書く。頂点ステージのモデル・ビュー射影・法線行列は従来どおり `setVertexBytes:atIndex:1`。
- シャドウパスの `MTLRenderPassDescriptor` は初期化時に 1 つ作り、キャッシュミス時の影パスで再利用する。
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

### 11.10 OpenGL 3.3 実装（`native/gl/`）

- GL の定数と関数ポインタは `glfuncs.h` に自前で定義し、起動時に `glXGetProcAddressARB`（Linux）、`wglGetProcAddress`（Windows）、`dlsym`（macOS）で読み込む。OpenGL のヘッダファイルには依存しない。
- コンテキストは OpenGL 3.3 core を要求する。Linux は GLX の `GLX_ARB_create_context`、Windows は WGL の `WGL_ARB_create_context`、macOS は CGL の 3.2 core（Apple GL は 4.1 までの core プロファイルのみ）。
- シェーダーは `shaders/glsl/*.glsl` を読み、先頭に `#version 330 core` を付け、元の `#version` 行と `precision` 行を取り除いてコンパイルする。リンク前に `glBindAttribLocation` で `a_position=0`、`a_normal=1`、`a_uv=2` をバインドし、`glBindFragDataLocation(prog, 0, "frag_color")` を設定する。
- 影の深度テクスチャは 2048×2048 の `GL_DEPTH_COMPONENT24`、フィルタ NEAREST、ラップ CLAMP_TO_EDGE、比較モードなし。シャドウパスは `glEnable(GL_POLYGON_OFFSET_FILL)` と `glPolygonOffset(1.5, 2.0)`（WebGL2 と同じ）。
- メインパスのターゲットは RGBA8 テクスチャ + `GL_DEPTH_COMPONENT24` の FBO。オフスクリーンでは読み戻して上下を反転し、stb_image_write で PNG を書く。
- 頂点は VAO に position / normal / uv の 3 属性（ロケーション 0〜2）。インスタンスごとにモデル行列・法線行列・マテリアルをユニフォームで渡す。フレームパケットのオフセットは `bsg_frame.h`（`native/frame.h` と同値）。選択枠線は VAO の頂点バッファを初期化時に確保し、毎フレームは `glBufferSubData` で内容だけ更新する。`sync_meshes` は `bs_mesh_revision` が変わったときだけメッシュバッファを作り直し、作り直したときに影キャッシュを無効化する。
- 空、シャドウ、メイン、線分（選択 AABB）、トーンマップ、ディザは WebGL2 と同じ GLSL 式を使う。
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

## 12. シェーダー仕様

- GLSL と MSL は、関数分割、変数名、定数値、計算順序を対応させる。
- 共通の定数: 反発なし、鏡面の最小値 0.04、粗さの下限 0.04、拡散の pi 除算、ACES の係数 (2.51, 0.03, 2.43, 0.59, 0.14)、ディザ係数、影 PCF 3×3。
- ディザの `pixel_coord` は左下原点のピクセル中心。GLSL と MSL で同じ値になる。
- `N·L`、`N·V`、`V·H` は `clamp(..., 0, 1)` してから使う。分母の 0 割りを防ぐため鏡面項の分母には `+ 1e-4` を入れる。
- 両面補正: GLSL は `if (!gl_FrontFacing) N = -N;`、MSL は `if (!in.front_facing) N = -N;`。法線の補正はワールド法線に対して行う。
- 法線行列: モデル行列の左上 3×3 の逆転置を、Web とネイティブの両ホストが CPU 側で計算してシェーダーへ渡す（GLSL は `uniform mat3`、MSL は `float3x3`）。頂点シェーダーでは `normal_world = normalize(normal_matrix * normal)` とする。負のスケールや非一様スケールでも正しい法線を得るため、`mat3(model)` を直接使わない。
- 空シェーダーは頂点シェーダーでフルスクリーン 3 頂点を生成し、ジオメトリバッファなしで描く。

## 13. アセット形式

### 13.1 `.bmat`

```json
{
  "format": "bloodstone.material",
  "version": 1,
  "name": "brass",
  "kind": "pbr",
  "baseColor": [0.72, 0.45, 0.12, 1.0],
  "metallic": 0.95,
  "roughness": 0.28,
  "emissive": [0.0, 0.0, 0.0],
  "emissiveStrength": 0.0,
  "params": [0.0, 0.0, 0.0, 0.0]
}
```

- `format` が `"bloodstone.material"` でない、または `version` が 1 でない場合はエラー（`BS_ERR_FORMAT` または `BS_ERR_VERSION`）。
- 必須: `name`、`kind`。省略時の既定: `baseColor` [1,1,1,1]、`metallic` 0、`roughness` 0.5、`emissive` [0,0,0]、`emissiveStrength` 0、`params` [0,0,0,0]。
- `kind` は `"pbr"`、`"grid"`、`"plasma"` のいずれか。それ以外は `BS_ERR_UNSUPPORTED`。
- `baseColor` は 4 要素、`emissive` は 3 要素、`params` は 4 要素。長さが違う場合は `BS_ERR_FORMAT`。
- 未知のキーは無視する。入れ子の深さは 8 まで。
- エクスポート時は上記の全キーを常に出力し、数値は f32 を往復できる精度で書く。

`kind` ごとの `params`:

| kind | params[0] | params[1] | params[2] | params[3] |
| --- | --- | --- | --- | --- |
| pbr | 未使用 | 未使用 | 未使用 | 未使用 |
| grid | セル寸法 (m) | 線の強度 | 主線の強さ | フェード距離 (m) |
| plasma | 速度 | 空間スケール | リム指数 | パルス深さ |

### 13.2 `.bscene`

```json
{
  "format": "bloodstone.scene",
  "version": 1,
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
    { "name": "sphere", "vertices": "<base64>", "indices": "<base64>" }
  ],
  "lights": [
    {
      "kind": "directional",
      "direction": [-0.45, 0.80, 0.40],
      "color": [1.0, 0.94, 0.86],
      "intensity": 3.2,
      "range": 0.0,
      "castsShadow": true
    }
  ],
  "entities": [
    {
      "name": "Sphere 01",
      "visible": true,
      "castShadow": true,
      "position": [0.0, 4.0, 0.0],
      "rotation": [0.0, 0.0, 0.0, 1.0],
      "scale": [1.0, 1.0, 1.0],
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

- 参照は配列インデックスで行う。`entities[].mesh` は `meshes` のインデックス、`entities[].material` は `materials` のインデックス。
- 省略時の既定: `time` 0、`gravity` [0,-9.81,0]、`restitutionScale` 1、`camera` は既定カメラ（auto なし）、`pulse` は無効、`materials`、`meshes`、`lights`、`entities` は空配列。
- ライトの省略時の既定: `kind` は必須、`color` [1,1,1]、`intensity` 1.0、`range` 10.0（点光源）、`castsShadow` false、`direction` [0,1,0]、`position` [0,0,0]。
- メッシュとマテリアルの名前は必須。エンティティ名は省略時 `Entity N`（N は保存順の 1 始まり）。
- `materials` の要素は `.bmat` のマテリアル本体と同じフィールドを持つ（`format` と `version` は不要）。
- `meshes[].vertices` と `indices` は、リトルエンディアンの生バイト（頂点は 32 バイト固定、インデックスは 4 バイト）を base64 で符号化したもの。改行や空白は入れない。読み込み時は空白を無視する。
- `entities[].rotation` は正規化していないクォータニオンでも受け付け、正規化して保存する。
- 非アクティブなエンティティとボディは保存しない。ライトも非アクティブを除いて詰め、`pulse.light` は保存後のライト配列のインデックスへ変換する（対象がない場合は -1）。メッシュとマテリアルは使用有無にかかわらず全件保存する。
- `bs_scene_load` は読み込み後に一時停止状態にし、`accumulator` を 0 にする。表示モードは 0 に戻す。時刻 `time` は保存値を復元する。パルスが有効で対象ライトがある場合、そのライトの強度は読み込んだ時刻と `baseIntensity`、`depth`、`speed` から再計算する。
- 保存は最小限の空白を入れた 1 行の JSON にし、末尾に改行を付けない。
- 保存バッファと読み込み入力の上限は 4194304 バイト。入力が上限を超える場合は `BS_ERR_CAPACITY`。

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
- エンティティ: メッシュを持つノードのプリミティブごとに 1 つ作る。名前はノード名（なければ `Node N`）、トランスフォームはノードのワールド変換。ボディは作らない。`visible` と `castShadow` は真。
- メッシュ名: `ノード名:プリミティブ番号`。48 バイトを超える場合は UTF-8 境界で切り詰める。
- 容量: 追加前に必要量を計算し、頂点、インデックス、メッシュ、マテリアル、エンティティのいずれかが不足する場合は `BS_ERR_CAPACITY` を返す。失敗時は追加済みのエンティティ、メッシュ、マテリアル、頂点、インデックスをすべて巻き戻す。
- 上限: JSON の入れ子は 64 段、ノードの深さは 64、メッシュあたりの頂点数は `MAX_VERTICES`。BIN チャンクがない場合は空のバッファとして扱う。

#### 13.3.1 実装上の決定

- エラーコードの対応: 壊れた GLB、不正な参照、3 の倍数でないインデックス数や頂点数、`mode` 以外の矛盾は `BS_ERR_FORMAT`。GLB バージョンが 2 以外は `BS_ERR_VERSION`。`uri` 付きバッファ、複数バッファ、`bufferView.buffer` が 0 以外、`normalized: true`、スパース、三角形以外の `mode`、未対応の `componentType` や `type`、`buffers` 自体がない参照は `BS_ERR_UNSUPPORTED`。テーブル上限やエンジン容量の超過は `BS_ERR_CAPACITY`。頂点や法線のバイナリ値に NaN や無限大がある場合は `BS_ERR_RANGE`。
- テーブル上限: bufferView 256、accessor 512、mesh 64、node 256、メッシュあたりのプリミティブ 64。超えると `BS_ERR_CAPACITY`。
- GLB の全長はファイル長と一致していること。チャンクは境界を越えないこと。先頭チャンクは JSON で、JSON チャンクの重複は `BS_ERR_FORMAT`。BIN チャンクは省略可。JSON オブジェクトの後ろの空白は許容する。
- ノードの深さはルートを 0 とする。同じノードへの複数回の到達と循環は `BS_ERR_FORMAT`。`matrix` と TRS の同時指定は `BS_ERR_FORMAT`。`scene` の既定値は 0。
- `bufferView` がないアクセサは 0 埋めとして読む。`byteStride` は 4 以上 252 以下で、要素サイズ以上であること。インデックスアクセサでも `byteStride` を尊重する。`byteOffset` と `count` から計算した終端が `bufferView` に収まること（`count == 0` は `byteOffset <= byteLength`）。
- 属性の検証: POSITION と NORMAL は VEC3、TEXCOORD_0 は VEC2。インデックスは SCALAR かつ FLOAT 以外。頂点数は 1 以上。インデックスがない場合は頂点数が 3 の倍数。インデックス数の 0 は許容する（3 の倍数のため）。インデックス値は頂点数未満。
- 既定名の番号 N は 0 始まり（`Node N`、`Material N`、プリミティブ番号）。材質名とノード名は 256 バイトを上限としてデコードし、48 バイトへ UTF-8 境界で切り詰める。`glTF Default` は既存の同名マテリアルがあれば再利用する。
- 材質は glTF のマテリアル番号ごとに初回使用時に 1 回だけ取り込む。未使用のマテリアルは追加しない。名前付きマテリアルの spec は `mat_prepare` で正規化する。
- プリミティブの検証と計数（パス A）は適用前に行い、材質の JSON もパス A で検証する。エンジン容量の確認後に適用（パス C）を行い、失敗時はスナップショットへ巻き戻す。
- トップレベルのセクションは JSON 内の出現順に依存しない。まず全キーを走査して各配列の位置と件数を記録し、その後 buffers → bufferViews → accessors → meshes → nodes → scenes の依存順に解析する。各セクションの重複キーは `BS_ERR_FORMAT`。`scene` の値は走査時に読む。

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

- アクティブなエンティティをインデックス順に並べる。
- 各行は表示切替ボタン（Eye / EyeOff、`aria-label` は `Hide <名前>` / `Show <名前>`、`title` は `Hide` / `Show`）、名前、削除ボタン（Trash2、`aria-label` は `Delete <名前>`、`title` は `Delete`）を持つ。選択行は左 2px のアクセント色の縁取りと背景色で示す。表示切替ボタンの `aria-pressed` とラベルは、インスペクタの `Visible` チェックボックスと同じ状態を反映する。
- 行をクリックすると選択し、インスペクタを更新する。3D ビューのクリック選択も同じ状態を使う。
- `Add` メニュー（`title` は `Add primitive`）: `Sphere`、`Box`、`Plane`、`Torus`（`bs_scene_spawn_primitive`）。追加後はそのエンティティを選択し、`<名前> added.` を通知する。
- `Import glTF` ボタン（`title` は `Import glTF (.glb)`）: `.glb` を選び、`bs_gltf_import` を呼ぶ。成功後は一覧を再取得し、`Added <N> entities from glTF.` を通知する。
- 削除は選択を解除し、`Entity deleted.` を通知し、一覧を再取得する。
- シーン一覧は下部にスクロールし、256 件でも高さを超えない。
- 選択がないときは `No entities.` を表示する。

### 14.4 インスペクタ

選択中エンティティについて次を編集できる。値の変更は毎フレームにまとめて ABI へ送る。

- **Name**: テキスト入力。Enter またはフォーカスアウトで確定。空文字は不可（`Name cannot be empty.` を通知する）。
- **Transform**: Position XYZ（数値、単位 m、刻み 0.05）、Rotation XYZ（度、刻み 1、範囲 -180〜180）、Scale XYZ（数値、刻み 0.05、最小 0.01）。度とクォータニオンの変換は UI 側で行う。
- **Display**: `Visible` チェックボックス、`Cast shadow` チェックボックス。
- **Rendering**: メッシュの種類 `Mesh type` を表示（読み取り専用、`Plane` / `Box` / `Sphere` / `Torus` / `Other (<N> vertices)`）。`Material` 選択ドロップダウン。マテリアルの `Duplicate` ボタン（`title` は `Duplicate and assign the material`、`base` 名のコピーを作り、選択エンティティに割り当てる）、`Export` ボタン（`title` は `Export the material as .bmat`、`.bmat` をダウンロード）、`Import` ボタン（`title` は `Import a material from .bmat`、`.bmat` を読み込み、選択エンティティのマテリアルを差し替える）。
- **Material**: 種別ごとに見出し `Material (PBR)` / `Material (Grid)` / `Material (Plasma)` で次を表示する。
  - 共通: `Base color`（カラーピッカーと sRGB 16 進テキスト）、`Metallic`（0〜1）、`Roughness`（0〜1）、`Emissive color`、`Emissive strength`（0〜16）。
  - grid: `Cell size`（0.1〜10）、`Line strength`（0〜4）、`Major line strength`（0〜4）、`Fade distance`（1〜60）。
  - plasma: `Speed`（0〜6）、`Spatial scale`（0.1〜8）、`Rim exponent`（0.5〜6）、`Pulse depth`（0〜1）。
  - マテリアルは複数エンティティで共有される。編集は参照する全エンティティに反映される。
- **Physics**: ボディがなければ `This entity has no physics body.` と `Add physics body` ボタン（`title` は `Build a physics body from the mesh shape`）を表示する。メッシュ形状を判定できない場合は `Could not determine a body shape from this mesh.` を通知する。押すとメッシュから形状を決める（球プリミティブは球、平面は静的平面、それ以外は境界ボックスから直方体）。サイズは現在のスケールから計算し、球と直方体は動的ボディとして追加して `Physics body added.` を通知する。ボディがあれば `Type`（`Dynamic`・`Static`・`Kinematic`。キネマティックは角速度編集可）、`Mass`（kg、0.01〜1000）、`Restitution`（0〜1）、`Friction`（0〜2）、`Linear damping`（0〜10）、`Angular damping`（0〜10）、`Angular velocity`（rad/s）を編集でき、`Remove physics body` ボタン（`title` は `Remove the physics body`、通知は `Physics body removed.`）を表示する。`Shape` と半径・半長（` · radius <値> m` / ` · half extents <値> × <値> × <値> m`）は表示のみ。物理プロパティの変更は、現在の姿勢を初期姿勢としてボディを作り直す（速度はリセットされる）。質量が 0 のボディを動的へ切り替えたときは、質量を 1 にしてから作り直す。
- **Simulation**（選択なしでも表示）: `Gravity Y`（m/s²、-30〜0）、`Restitution scale`（0〜1.5）、`Time scale`（0〜2）、`Enable pulse` チェックボックス。
- **選択なし**: `Select an entity` と Simulation 設定を表示する。

### 14.5 マテリアルとファイル操作

- 起動時にまず `bs_demo_build` を呼び、その後 `materials/index.json` に列挙された `.bmat` を `bs_material_import` で登録する。名前が一致するものは上書きされ、組み込み値と同じ値になる。`index.json` に追加のマテリアルがあればエディタの選択肢に加わる。`index.json` の形式は `{"materials": ["名前", ...]}` とし、各名前は `materials/<名前>.bmat` に対応する。
- 新規シーンは `bs_scene_default` を呼び、選択を解除し、パネルを更新する。
- 保存は `bs_scene_save` の結果を `scene.bscene` としてダウンロードする。読み込みは `.bscene` を読み、`bs_scene_load` を呼び、メッシュを再同期して一覧とインスペクタを更新する。
- マテリアル書き出しは `bs_material_export` の結果を `<name>.bmat` としてダウンロードする。取り込みは `.bmat` を読み、`bs_material_import` を呼び、ドロップダウンを更新して選択エンティティに適用する。
- ファイル読み込みは 4MiB を超えるファイル（`size > 4 * 1024 * 1024`）を UI 側で拒否する。4MiB 以下は受け付けたうえで内容を検証し、不正ならエラー通知を出す。エラー通知は自動では消さない。成功通知は約 4 秒で消える。
- すべての失敗（容量、形式、読み込みエラー、WebGL エラー）は上部中央の通知領域に英語で表示し、閉じるボタン（`aria-label` は `Close notification`、`title` は `Close`）を付ける。通知は `role="status"`、エラーは `role="alert"`。

### 14.6 3D ビュー操作

- 左ドラッグ: 周回（`bs_camera_orbit`）。
- 左ドラッグで移動量が 4px 未満のまま離した場合: クリックとみなし、`bs_pick` で選択する。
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
- フレームパケットは `malloc` した 8416 語のバッファに `bs_build_frame(w, w, h, 1, out)` で書く。
- 描画後に選択 AABB の線分を描く。AABB は `bs_entity_read` と `bs_mesh_info` から作る。
- FPS は直近 300 フレームの平均、p95 は同じ 300 フレームの 95 パーセンタイルフレーム時間として、0.5 秒ごとに HUD へ出す（`"<FPS> fps · p95 <値> ms"`、区切りは U+00B7。フレームがまだないときは `-- fps`）。エンティティ数、ボディ数、サブステップ数も `Entities <N> · Bodies <N> · Substeps <N>` として HUD に出す。
- 300 フレームを計測した時点で、`perf: frames=300 avg_ms=<値> p95_ms=<値> max_ms=<値> fps=<値> substeps=<値>` を標準出力へ 1 回書いてフラッシュする。
- 同じタイミングで `perf-detail: cpu_avg_ms=<値> cpu_p95_ms=<値> gpu_avg_ms=<値> shadow_passes=<値> shadow_skips=<値>` も 1 回書く。CPU 時間は描画開始からコマンドバッファ提出までの `drawInRect:` 内の処理から、描画可能テクスチャ取得（`currentDrawable` と `currentRenderPassDescriptor`）の待ち時間を除いたもの、GPU 時間は `MTLCommandBuffer` の `addCompletedHandler:` で集計した `GPUEndTime - GPUStartTime` の平均、影の回数はレンダラーの累計。
- `drawInRect:` の本体は `@autoreleasepool` で囲む。フレームパケットは再利用可能な 1 個の 8416 語バッファに書く。
- シーンパスのフレーム共通ユニフォーム（`MainFrameUniforms`、608 バイト）はパスごとに `fragment` のバッファ 0 へ 1 回だけ書き、インスタンス固有ユニフォーム（`MainInstanceUniforms`、64 バイト）はインスタンスごとにバッファ 1 へ書く（§11.8）。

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

- すべてのインデックス引数は、対象配列の現在の件数またはスロット数と照合する。範囲外は `BS_ERR_RANGE`。
- スライスの長さが仕様より短い場合は `BS_ERR_BUFFER_TOO_SMALL`。
- `bs_scene_load` と `bs_gltf_import` は失敗時に元のシーンを保つ。`bs_scene_load` は 2 パス検証、`bs_gltf_import` は追加分の巻き戻しで保証する。
- 物理計算の結果が非有限になった場合、そのボディの速度を 0 にし、位置と姿勢を直前の有効値へ戻してスリープさせる。NaN を `World` に残さない。
- フレーム生成時、`width` や `height` が 0 なら `BS_ERR_RANGE`。out が `bs_frame_max_words()` より短ければ `BS_ERR_BUFFER_TOO_SMALL`。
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
- 文字列・数値: 48 バイトの UTF-8 切り詰め、f32 の 10 進往復、base64 の往復と不正入力。
- プリミティブ: 頂点数、インデックス数、境界、法線の正規化、容量超過の拒否。
- ECS: 追加、削除、再利用、名前、トランスフォーム、ボディ同期、削除時のボディ無効化。
- カメラ: 周回・パン・ズームのクランプ、行列の有限性、ピッキングの最近交差。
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
- 改訂番号: `entity_set_flags`、`entity_set_mesh`、`light_add`、`light_set`、`light_remove` は `scene_revision` だけを増やし、`mesh_add_primitive` は `scene_revision` と `mesh_revision` を、`mesh_clear_all` と `scene_clear` は `mesh_revision` を増やす。フレームパケットの予約語は 0 のまま。
- マテリアル: 既定値、クランプ、`.bmat` 往復、未知 kind の拒否、同名更新。
- シーン: `bs_scene_save` と `bs_scene_load` の往復、壊れた JSON で元のシーンが不変、容量超過の拒否。
- ショーケース: `bs_demo_build` 後のエンティティ数 34、ボディ数 31、メッシュ数 4、マテリアル数 13、ライト数 2、インスタンス数 34、`bs_demo_build` のマテリアル値が表 7.2 と一致。

### 17.2 Node ABI テスト（`tests/abi.test.mjs`）

1. `dist/bloodstone.wasm` を読み込み、インポートなしでインスタンス化する。
2. `bs_abi_version() == 1`、`bs_world_size()` と `bs_frame_max_words()` を確認する。
3. `blood_alloc(size, 16)` で `World` と各バッファを別領域に確保する。
4. `bs_world_init`、`bs_demo_build`、`bs_world_state`、`bs_build_frame(800,600,0)` を実行し、ヘッダ、ライト数、インスタンス数、インスタンスの行列とマテリアル値を検証する。
5. 180 ステップの `bs_physics_step_once` を 2 回実行し、エンティティ読み出しの結果がビット一致することを確認する。
6. `bs_mesh_info` と `bs_mesh_read` でメッシュデータを取得し、頂点長、インデックス範囲、法線長を確認する。
7. `bs_scene_save` → `bs_scene_load` 往復で、状態とフレームパケットが一致することを確認する。
8. `bs_scene_load` に壊れた入力を渡し、状態が変わらないことを確認する。
9. `assets/sample.glb` を `bs_gltf_import` し、メッシュ、エンティティ、マテリアル、トランスフォームを確認する。
10. `bs_material_export` → `bs_material_import` 往復と、全マテリアル `.bmat` の値一致を確認する。
11. 無効インデックス、短いバッファ、NaN、巨大な名前、切り詰めたファイルで、エラーコードが返り状態が壊れないことを確認する。
12. `bs_scene_revision` と `bs_mesh_revision` が分離して増えること（フラグ・メッシュ割り当て・ライト操作は scene のみ、メッシュ追加・消去は mesh も増える）と、フレームパケットの予約語が 0 であることを確認する。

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
10. glTF 取り込みで `assets/sample.glb` を渡し、エンティティが増えることを確認する。
11. 選択中にイベントを発火せず、テキスト入力にフォーカスがある状態で Space を押しても再生状態が変わらないことを確認する。
12. `prefers-reduced-motion: reduce` を模擬し、自動周回が初期状態で無効、UI のアニメーションが 0 であることを確認する。
13. 幅 800px と 375px でパネルの引き出しが開閉でき、横スクロールが発生しないことを確認する。
14. `?mode=plain&w=800&h=600&steps=0&view=lit` を開き、800×600 のスクリーンショットを保存する。
15. `?mode=plain&w=800&h=600&steps=0&view=lit&gltf=/assets/sample.glb` と `scene=` 併用を開き、取り込んだジオメトリとマテリアルが描画されることをスクリーンショットで確認する。

### 17.4 ネイティブ検証

`tools/verify-native.sh` が次を順に実行する。

1. `dist/bloodstone-view` が存在することを確認する（`tools/verify.sh` では直前の `native/build.sh` が生成する）。
2. オフスクリーンで lit、albedo、normal、shadow の 4 枚を 800×600・180 ステップで書き出し、`tests/image_check.py` で PNG であること、寸法、RGBA、全画素のアルファ 255、単色でないことを検査する。
3. 無効な引数（`--bogus`、`--view nope`、`--width abc`、値なしの `--scene`、負の `--steps`）で終了コード 2、存在しない・不正な `.bscene` と `.glb` で終了コード 7 を返すことを確認する。
4. 同じシーンを 2 回オフスクリーン描画し、PNG がバイト単位で一致することを確認する。
5. 一時的な `.app` バンドルからウィンドウ付きで起動し、プロセスが立ち上がることを確認する。計測の間は `caffeinate` でディスプレイのスリープを防ぎ（ディスプレイがスリープすると MTKView の表示リンクが止まり、フレームが進まない）、300 フレームの計測行 `perf: ...` が標準出力に出るまで待って表示し、プロセスを終了する。計測行が出なかった場合は起動確認だけを `ok` とし、`note:` を表示する。
6. 対話起動でのウィンドウ表示、HUD と 3D ビューの描画、マウス操作・キー操作による状態変化は、コンピュータ操作で確認してスクリーンショットを `tests/fixtures/out/` に保存する（§17.4 の手動確認）。

### 17.5 パリティ検証（`tests/parity.py`）

1. Web で `bs_demo_build` 後に 180 ステップ実行したシーンを保存し、`tests/fixtures/out/parity.bscene` を作る（Node またはブラウザで実行）。
2. Web の plain モードで `parity.bscene` を読み込み、4 表示モードを 800×600 で描画してスクリーンショットを保存する。plain モードは `scene=<URL>` クエリで `.bscene` を読み込めるようにする。Web 側の画像は描画済みキャンバスの `toDataURL("image/png")` から保存する（`preserveDrawingBuffer: true` で初期化する）。
3. ネイティブで同じ `parity.bscene` を 4 表示モードでオフスクリーン描画する。
4. Pillow で各モードの平均絶対誤差と 99 パーセンタイルを計算し、閾値（平均 4/255 以下、99 パーセンタイル 24/255 以下、差が 24/255 を超える画素が 1% 未満）内であることを確認する。閾値を超えた場合は差分画像を `tests/fixtures/out/parity_diff_<mode>.png` に保存する。

### 17.6 静的検査と性能測定

- `tools/verify.sh` は、Blood バージョン（0.0.22）の確認、`tools/build.sh` と `native/build.sh`、静的検査の grep、`blood check`、`blood lint`、`blood test`（デバッグと `--release`）、`node --test tests/abi.test.mjs`、`python3 tests/parity.py`、`node tools/e2e.mjs`、`tools/verify-native.sh` を順に実行し、最初の失敗で非ゼロ終了する。
- 静的検査として、`engine/` に `Vec<`、`HashMap`、`unsafe` が現れないことを grep で確認する。あわせて `blood lint` を 0 件で通す。
- 性能は対話実行の Web と Metal で、直近 300 フレームの平均と 95 パーセンタイルを HUD と `window.__bloodstone.stats` に記録する。ヘッドレス実行の数値は性能判定に使わない。
- Web の計測は `node tests/perf.mjs` が ego-browser 上で行う（`?mode=showcase` を 1440×900・DPR 1 と参考の DPR 2 で 300 フレーム計測し、`window.__bloodstone.stats` とステータスバーの表示を検証する。128 ボディの物理ステップとフレーム生成・メッシュ同期の時間を plain モードのページ内で計測する）。スクリーンショットは `tests/fixtures/out/perf-web-*.png` に保存する。
- `tests/perf.mjs` はストレス条件も計測する: 256 エンティティ（床 + 255 のプリミティブ）、128 ボディ、9 ライトを構築し、6 サブステップの物理、`buildFrame`、描画提出の時間を測る。動くシーンでは変化したフレームだけ影を再描画し（90 フレームで再描画と省略の合計が 90）、一時停止した静止シーンでは 60 フレームすべてで影を省略すること、描画コール数が影 255（床は `cast_shadow = 0`）・シーン 256・空 1 であることを検証する。
- `window.__bloodstone.stats` には `fps`、`frameMsAvg`、`frameMsP95`、`cpuMsAvg`、`cpuMsP95`、`entities`、`bodies`、`substeps`、`backend` を含める。Web レンダラーは影パス実行回数 `shadowPasses`、省略回数 `shadowSkips` と、直近フレームの描画コール数 `lastDraws = { shadowPass, shadowDraws, sceneDraws, lineDraws, skyDraws }` を公開する。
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
- 目標: 平均 60fps 以上、95 パーセンタイルのフレーム時間 16.7ms 以下。60Hz の vsync 待ちが支配的な環境では、`fps >= 60` かつ p95 が 17.7ms 以下（vsync 間隔 16.67ms に +1ms の揺らぎを許容）なら合格とする。
- 物理: 128 ボディ、最大 6 サブステップで 1 フレーム 1ms 未満。
- フレーム生成とメッシュ同期: 通常フレームで 0.5ms 未満。メッシュ同期は `mesh_revision` が変わったときだけ行う。シーンのメタデータ再走査は `scene_revision` が変わったときだけ行う。
- 影: 静止シーンでは影パスを省略する。動くシーンでも影の入力（シャドウライト、影行列、インスタンスのメッシュとモデル行列、シーン・メッシュ改訂番号）が変わらないフレームでは省略する。
- 描画提出と物理: ストレス条件（256 エンティティ、128 ボディ、9 ライト）でも、6 サブステップの物理が平均 1ms 未満、`buildFrame` が平均 0.5ms 未満、Web の描画提出が平均 0.5ms 未満であること。
- ビルド: 配布物と性能計測は `--release` ビルドを使う。
- 計測方法:
  - Web: `node tests/perf.mjs`。ego-browser で `?mode=showcase` を 1440×900・DPR 1 で開き、`window.__bloodstone.stats.frames` が 300 に達してから `fps`、`frameMsAvg`、`frameMsP95`、`substeps` とステータスバーの表示を読む。DPR 2 は `deviceScaleFactor: 2` で同じ手順を繰り返し、参考値として記録する。
  - 物理: plain モードのページで平面 1（静的）+ 球 127（動的）の 128 ボディを構築し、`physicsStepOnce` 300 回、`physicsStep(1/60)` 300 回（2 サブステップ）、`physicsStep(0.05)` 300 回（6 サブステップ、クランプ上限）の平均・p95・最大を `performance.now()` で測る。リセットは各条件の前に行う。
  - フレーム生成とメッシュ同期: 同じ 128 エンティティのシーンで `buildFrame(1440, 900)` と、`mesh_revision` が変わらない通常フレームの `syncMeshes()` を 300 回まとめて測る。
  - ストレス: 256 エンティティ・128 ボディ・9 ライトのシーンで、物理（6 サブステップ）、`buildFrame`、Web の描画提出（`renderer.render`）を測り、影パス回数と描画コール数を確認する。
  - Metal: ウィンドウ表示中に HUD が直近 300 フレームの平均と p95 を表示し、300 フレーム到達時に標準出力へ `perf:` 行と `perf-detail:` 行を出す。`tools/verify-native.sh` はディスプレイを起こして両方を拾い、表示する。
- 計測結果は README に環境、解像度、平均、95 パーセンタイル、サブステップ数を記録する。
- ポータブル OpenGL ホストの `perf:` 行は、llvmpipe などのソフトウェアラスタライザでは数 fps になる（Linux の Xvfb で 4.0 fps）。この数値は性能の判定に使わず、実 GPU 上の対話実行で計測する。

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

## 20. 既知の制約と将来拡張

- 容量は固定で、超過はエラーになる。容量を増やす場合は `world.blood` の配列長と容量表を同時に更新し、ABI バージョンを上げる。
- テクスチャ画像、スキニング、アニメーションは扱わない。UV はグリッドやプラズマの手続き生成に使う。
- 影は指向性ライト 1 灯のみ。点光源に影はない。
- エディタは数値入力によるトランスフォーム編集で、3D ギズモを持たない。
- オイラー角は XYZ 順のみ。
- エンティティの親子階層は持たず、glTF の階層はワールド変換へ展開して取り込む。
- 物理は単一スレッドで、128 ボディの全ペア走査を行う。ブロードフェーズの空間分割は、この容量で性能不足が出た場合の拡張とする。
- Windows のネイティブホスト（Win32/WGL）はソースとビルドスクリプトのみで、Windows 実機でのビルド・実行は未検証。
- Linux の OpenGL ホストはオフスクリーンも含めて X11 が必要。Wayland ネイティブや EGL のサーフェスレス描画は未対応で、XWayland または Xvfb を使う。
- macOS の OpenGL ホストはオフスクリーン専用。ウィンドウ表示には Metal 版 `bloodstone-view` を使う。
- OpenGL ホストの shadow 表示は Metal / WebGL2 と影の境界で 1 テクセル幅の差があり、p99 が §11.9 の閾値をわずかに超える（§11.10）。lit / albedo / normal は一致する。
- Linux でのビルドには Clang 16 以上が必要（Blood の要件）。Ubuntu 22.04 の clang 14 ではビルドできない。
- 将来の拡張候補: トランスフォームギズモ、アンドゥ・リドゥ、複数シーン、テクスチャ、アニメーション、OBB の連続衝突検出、空間分割、追加のマテリアル種別。
