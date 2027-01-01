# Bloodstone 用語対訳 / Glossary (ja · en · zh)

翻訳の基準。ja が原本、en は既存翻訳、zh は新規。`bs_*` 識別子・ファイル拡張子・バージョン名・コードブロックは**翻訳しない**。見出しスラッグは英語统一。

| ja | en | zh | 備考 |
| --- | --- | --- | --- |
| World | World | World | 固有名詞・維持 |
| エンティティ | entity | 实体 | |
| 剛体 / ボディ | rigid body / body | 刚体 | |
| メッシュ | mesh | 网格 | |
| マテリアル | material | 材质 | |
| ライト | light | 灯光 | |
| カメラ | camera | 相机 | |
| シーン | scene | 场景 | |
| フレームパケット | frame packet | 帧数据包 | |
| ブロードフェーズ | broadphase | 宽相 | hash-grid |
| 連続衝突検出 (CCD) | continuous collision detection (CCD) | 连续碰撞检测 (CCD) | |
| 包围球 / バウンディング球 | bounding sphere | 包围球 | |
| 影スロット | shadow slot | 阴影槽 | 4 slots |
| カスケードシャドウマップ (CSM) | cascaded shadow maps (CSM) | 级联阴影贴图 (CSM) | |
| バリアンスシャドウマップ (VSM) | variance shadow maps (VSM) | 方差阴影贴图 (VSM) | |
| 点光源 cube シャドウ | point-light cube shadows | 点光源立方体阴影 | 6-face atlas |
| トーンマップ | tonemap | 色调映射 | AgX / Neutral / ACES |
| スキニング | skinning | 蒙皮 | GPU joint palette |
| モーフターゲット | morph target | 形态目标 | 8 weights |
| アニメーションクリップ | animation clip | 动画剪辑 | |
| ミキサー | mixer | 混合器 | |
| クロスフェード | crossfade | 交叉淡入淡出 | |
| 加算（additive）レイヤ | additive layer | 加色层 | |
| インスタンサ | instancer | 实例化器 | |
| インスタンス | instance | 实例 | 16384 cap |
| LOD | LOD | LOD | 維持 |
| スプライト | sprite | 精灵 | |
| パーティクル | particle | 粒子 | |
| レンダーターゲット | render target | 渲染目标 | |
| ポスト処理 | post-processing | 后处理 | |
| 被写界深度 (DOF) | depth of field (DOF) | 景深 (DOF) | |
| 環境光遮蔽 (SSAO) | screen-space ambient occlusion (SSAO) | 屏幕空间环境光遮蔽 (SSAO) | |
| 画像ベースライティング (IBL) | image-based lighting (IBL) | 基于图像的照明 (IBL) | |
| ライトプローブ | light probe | 光照探针 | SH9 |
| 屈折 / 透過 | transmission | 透射 | |
| 分散 | dispersion | 色散 | |
| フォグ | fog | 雾 | |
| スカイボックス | skybox | 天空盒 | |
| パリティ / 一致 | parity | 一致性 | 3-host byte parity |
| 決定論 | determinism | 确定性 | |
| 固定容量 | fixed capacity | 固定容量 | |
| 無アロケーション | no allocation | 无分配 | engine/ no Vec/HashMap |
| ホスト | host | 宿主 | WebGL2 / Metal / OpenGL / WebGPU |
| ネイティブビューア | native viewer | 原生查看器 | |
| オフスクリーン | offscreen | 离屏 | |
| エディタ | editor | 编辑器 | |
| ギズモ | gizmo | 操纵器 | |
| 取り込み / インポート | import | 导入 | |
| 書き出し / エクスポート | export | 导出 | |
| デコーダ | decoder | 解码器 | |
| 圧縮 | compression | 压缩 | meshopt / Draco / KTX2 / Basis |
| 検証 | verification | 验证 | |
| 受け入れ条件 | acceptance criteria | 验收标准 | |
| 実装ウェーブ | implementation wave | 实现波次 | |
| 改訂番号 | revision | 修订号 | |
| 包围球プリリジェクト | bounding-sphere pre-reject | 包围球预拒绝 | |
| 巻き戻し | rewind | 回退 | CCD |
| 運動学（キネマティック） | kinematic | 运动学 | |
| 静的 / 動的 | static / dynamic | 静态 / 动态 | |
| 睡眠（スリープ） | sleep | 休眠 | physics |
| 摩擦 / 反発 | friction / restitution | 摩擦 / 恢复 | |
| 階層 | hierarchy | 层级 | |
| Group ノード | Group node | Group 节点 | |
| レイヤー | layer | 图层 | 16-bit |
| 射线 / レイキャスト | raycast | 射线检测 | |
|  picking / ピック | pick | 拾取 | |
| 周回カメラ | orbit camera | 环绕相机 | |
| 透視 / 正射 | perspective / orthographic | 透视 / 正交 | |
| 視錐台 | frustum | 视锥 | |
| カリング | culling | 剔除 | CPU frustum |
| 間接描画 | indirect draw | 间接绘制 | |
| 頂点 | vertex | 顶点 | 64-byte layout |
| 法線 | normal | 法线 | |
| 接線 | tangent | 切线 | |
|  UV | UV | UV | 維持 |
| 纹理 / テクスチャ | texture | 纹理 | |
| ミップマップ | mipmap | mipmap | 維持 |
| sRGB | sRGB | sRGB | 維持 |
| 線形色 | linear color | 线性颜色 | |
| 環境キューブ | environment cube | 环境立方体 | |
| BRDF LUT | BRDF LUT | BRDF LUT | 維持 |
| 異方性 | anisotropy | 各向异性 | |
| クリアコート | clearcoat | 清漆 | |
| シーン | sheen | 光泽 | |
| 虹彩 | iridescence | 虹彩 | |
| 金属度 / 粗さ | metallic / roughness | 金属度 / 粗糙度 | |
| 放射 | emissive | 自发光 | |
| アルファマスク / ブレンド | alpha mask / blend | alpha 遮罩 / 混合 | |
| 両面 | double-sided | 双面 | |
| 深度 | depth | 深度 | |
| 深度バイアス | depth bias | 深度偏移 | |
| 法線バイアス | normal bias | 法线偏移 | |
| MSAA | MSAA | MSAA | 維持 |
| ブルーム | bloom | 泛光 | |
| FXAA | FXAA | FXAA | 維持 |
| ビネット | vignette | 暗角 | |
| 露光 | exposure | 曝光 | |
| 背景 | background | 背景 | |
| 空 / 大気 | sky | 天空 | |
| 手続き的 | procedural | 程序化 | |
| グリッド | grid | 网格 | material kind |
| プラズマ | plasma | 等离子 | material kind |
| アンリット / Basic | unlit / Basic | 无光照 / Basic | |
| 物理演算 | physics | 物理 | |
| 重力 | gravity | 重力 | |
| 時間スケール | time scale | 时间缩放 | |
| 固定ステップ | fixed step | 固定步长 | 1/120 |
| サブステップ | substep | 子步 | |
| 接触 | contact | 接触 | |
| 求解 / ソルバ | solver | 求解器 | |
| 接線基底 | tangent basis | 切线基 | |
| 位置補正 | position correction | 位置修正 | |
| スイープ | sweep | 扫掠 | CCD |
| 二次方程式 | quadratic | 二次方程 | sphere-sphere CCD |
| スラブ | slab |  slab | sphere-box CCD |
| 多様体 / マニフォールド | manifold | 流形 | box-box |
| 探针 / プローブ | probe | 探针 | |
| 球面調和関数 (SH) | spherical harmonics (SH) | 球谐函数 (SH) | SH9 |
| 視野 | field of view | 视场 | |
| 近 / 遠クリップ | near / far clip | 近 / 远裁剪 | |
| アスペクト比 | aspect ratio | 宽高比 | |
| 行列 | matrix | 矩阵 | column-major |
| 四元数 / クォータニオン | quaternion | 四元数 | xyzw |
| 球面線形補間 (slerp) | slerp | 球面线性插值 | |
| 正規化線形補間 (nlerp) | nlerp | 归一化线性插值 | |
| エルミート補間 | Hermite interpolation | 埃尔米特插值 | CUBICSPLINE |
| 補間 | interpolation | 插值 | STEP / LINEAR / CUBIC |
| キーフレーム | keyframe | 关键帧 | |
| 接線（タンジェント） | tangent | 切线 | animation in/out |
| ルートモーション | root motion | 根运动 | |
| リターゲット | retargeting | 重定向 | |
| 状態機械 / ステートマシン | state machine | 状态机 | |
| ブレンドツリー | blend tree | 混合树 | |
| ブレンドスペース | blend space | 混合空间 | |
| ボーンマスク | bone mask | 骨骼遮罩 | |
| ジョイント / 関節 | joint | 关节 | |
| 逆バインド行列 | inverse bind matrix | 逆绑定矩阵 | |
| パレット | palette | 调色板 | joint palette |
| 权重 / ウェイト | weight | 权重 | |
| 形状 / シェイプ | shape | 形状 | physics |
| 球 / ボックス / 平面 | sphere / box / plane | 球 / 盒 / 平面 | |
| 半 extents | half extents | 半 extents | box |
| 半径 | radius | 半径 | |
| 速度 | velocity | 速度 | |
| 角速度 | angular velocity | 角速度 | |
| 質量 | mass | 质量 | |
| 慣性 | inertia | 惯性 | |
| 減衰 | damping | 阻尼 | |
| 閾値 | threshold | 阈值 | |
| 許容誤差 | tolerance | 容差 | parity |
| 平均絶対誤差 (MAE) | mean absolute error (MAE) | 平均绝对误差 (MAE) | |
| p99 | p99 | p99 | 維持 |
| バイト一致 | byte-identical | 字节一致 | |
| 画素 / ピクセル | pixel | 像素 | |
| 描画 / ドロー | draw | 绘制 | |
| ドローコール | draw call | 绘制调用 | |
| 描画パス | render pass | 渲染 pass | |
| 不透明 / 透過 | opaque / transparent | 不透明 / 透明 | |
| 屈折インスタンス | transmissive instance | 透射实例 | |
| 深度ソート | depth sort | 深度排序 | |
| 影パス | shadow pass | 阴影 pass | |
| 影キャッシュ | shadow cache | 阴影缓存 | |
| 影ハッシュ | shadow hash | 阴影哈希 | FNV-1a |
| 資源同期 | resource sync | 资源同步 | revision-gated |
| 頂点バッファ | vertex buffer | 顶点缓冲 | |
| インデックスバッファ | index buffer | 索引缓冲 | |
| ユニフォーム | uniform | uniform | 維持 |
| ストレージバッファ | storage buffer | 存储缓冲 | |
| バインドグループ | bind group | 绑定组 | WebGPU |
| パイプライン | pipeline | 管线 | |
| シェーダー | shader | 着色器 | |
| 顶点シェーダー | vertex shader | 顶点着色器 | |
| フラグメントシェーダー | fragment shader | 片段着色器 | |
| コンピュートシェーダー | compute shader | 计算着色器 | |
| 深度テクスチャ | depth texture | 深度纹理 | |
| フレームバッファ | framebuffer | 帧缓冲 | |
| 解決 / resolve | resolve | 解析 | MSAA |
| 提示 / present | present | 呈现 | |
| 交換連鎖 / スワップチェーン | swap chain | 交换链 | |
| 界面 / 表面 | surface | 表面 | |
| ディスプレイ | display | 显示 | |
| ウィンドウ | window | 窗口 | |
| 装飾 | decoration | 装饰 | libdecor |
| 入力 | input | 输入 | |
| キーボード | keyboard | 键盘 | |
| マウス / ポインタ | mouse / pointer | 鼠标 / 指针 | |
| ホイール | wheel | 滚轮 | |
| イベントキュー | event queue | 事件队列 | |
| 終了コード | exit code | 退出码 | |
| 引数 | argument | 参数 | CLI |
| 命令列 / CLI | CLI | 命令行 | |
| 字体 / フォント | font | 字体 | |
| HUD | HUD | HUD | 維持 |
| 統計 / stats | stats | 统计 | |
| fps | fps | fps | 維持 |
| p95 | p95 | p95 | 維持 |
| 計測 | measurement | 测量 | |
| 性能 / パフォーマンス | performance | 性能 | |
| 目標 | target | 目标 | |
| 予算 | budget | 预算 | |
| 提出 / submission | submission | 提交 | draw submission |
| ストレス | stress | 压力 | stress test |
| 回帰 | regression | 回归 | |
| 修正 | fix | 修复 | |
| バグ | bug | 缺陷 | |
| 既知の制約 | known constraints | 已知约束 | |
| 将来拡張 | future work | 未来工作 | |
| ロードマップ | roadmap | 路线图 | |
| 変更履歴 | changelog | 变更日志 | |
| 要件 | requirements | 需求 | |
| 仕様 | specification | 规范 | |
| 設計 | design | 设计 | |
| 原本 | canonical / original | 原本 | ja canonical |
| 翻訳 | translation | 翻译 | |
|  stub / スタブ | stub | 桩 | |
| 骨架 / スケルトン | skeleton | 骨架 | |
| 足場 / スキャフォールド | scaffold | 脚手架 | |
| 移植 / port | port | 移植 | |
| 接続 / seam | seam | 接缝 | integration seam |
| 抽象 | abstraction | 抽象 | |
| 依存 | dependency | 依赖 | |
|  vendored | vendored |  vendored | 維持 |
| 自由-standing / freestanding | freestanding | 独立式 | wasm no imports |
| アリーナ | arena | 竞技场 | memory arena |
|  bump allocator | bump allocator | 碰撞分配器 | |
| 線形 | linear | 线性 | |
| 指数 | exponential | 指数 | fog exp2 |
| 手続き的 | procedural | 程序化 | |
| 決定的 xorshift | deterministic xorshift | 确定性 xorshift | |
| 基数ソート | radix sort | 基数排序 | broadphase |
| 空間ハッシュ | spatial hash | 空间哈希 | |
| バケット | bucket | 桶 | 256 buckets |
| 候補 | candidate | 候选 | |
| 重複排除 | dedup | 去重 | |
| 等価 | equivalence | 等价 | |
| 参照 | reference | 参考 | |
| 交差 / cross | cross | 交叉 | cross-check |
| 検証ツール | verification tool | 验证工具 | |
| 参照ツール | reference tool | 参考工具 | usdcat |
| 帰属 / attribution | attribution | 归属 | Apache-2.0 |
| ライセンス | license | 许可证 | |
| 版 / バージョン | version | 版本 | |
|  ABI | ABI | ABI | 維持 |
| 輸出 / エクスポート関数 | export | 导出函数 | 212 |
| 容量 | capacity | 容量 | |
| 上限 | cap / limit | 上限 | |
| 溢出 / overflow | overflow | 溢出 | |
| 错误コード | error code | 错误码 | |
| 範囲 | range | 范围 | |
| 状態 | state | 状态 | |
| 未対応 | unsupported | 不支持 | |
| バッファ不足 | buffer too small | 缓冲不足 | |
| 形式 | format | 格式 | |
| 無効 | invalid | 无效 | |
| 切り詰め | truncated | 截断 | |
| 壊れた | corrupted | 损坏 | |
| 往復 / roundtrip | roundtrip | 往返 | save/load |
| 保存 | save | 保存 | |
| 読み込み | load | 加载 | |
| 基底 / base64 | base64 | base64 | 維持 |
| 埋め込み | embedded | 嵌入 | |
| 外部バッファ | external buffer | 外部缓冲 | |
| データ URI | data URI | 数据 URI | |
| 稀疏 / sparse | sparse | 稀疏 | glTF |
| 正規化 | normalized | 归一化 | glTF accessor |
| サンプラー | sampler | 采样器 | |
| 拡張 | extension | 扩展 | glTF KHR/EXT |
| 圧縮メッシュ | compressed mesh | 压缩网格 | |
| 转码 / トランスコード | transcode | 转码 | KTX2/Basis |
| 解码 / デコード | decode | 解码 | |
| 符号化 | encode | 编码 | |
| 画素形式 | pixel format | 像素格式 | RGBA8 |
| 次元 / 尺寸 | dimension | 尺寸 | |
| 縮小 | downscale | 缩小 | |
|  mip | mip | mip | 維持 |
| 过滤 / フィルタ | filter | 过滤 | |
| 最近傍 | nearest | 最近邻 | |
| 線形フィルタ | linear filter | 线性过滤 | |
| 異方性フィルタ | anisotropic filter | 各向异性过滤 | |
| .wrap / ラップ | wrap | 环绕 | |
| クランプ | clamp | 钳制 | |
| 反復 | repeat | 重复 | |
| 鏡像 / mirror | mirror | 镜像 | |
| 座標系 | coordinate system | 坐标系 | RH +Y up -Z forward |
| 右手系 | right-handed | 右手系 | |
| 列優先 | column-major | 列主序 | |
| 単位 | unit | 单位 | |
| 縮尺 / スケール | scale | 缩放 | |
| 回転 | rotation | 旋转 | |
| 平行移動 | translation | 平移 | |
| 変換 / transform | transform | 变换 | |
| 局部 / ローカル | local | 局部 | |
| 世界 / ワールド | world | 世界 | |
| 親 / 子 | parent / child | 父 / 子 | |
| 可視 | visible | 可见 | |
| 影を落とす | cast shadow | 投射阴影 | |
|  active | active | 激活 | |
| 選択 | selection | 选择 | |
|  inspector | inspector | 检查器 | |
| 数値入力 | numeric input | 数值输入 | |
| 軸拘束 | axis constraint | 轴约束 | |
| ドラッグ | drag | 拖拽 | |
| undo / redo | undo / redo | 撤销 / 重做 | |
| 快照 / スナップショット | snapshot | 快照 | |
| 场景槽 / シーンスロット | scene slot | 场景槽 | |
| 保存済み | saved | 已保存 | |
|  localStorage | localStorage | localStorage | 維持 |
| 响应 / responsive | responsive | 响应式 | |
| 低減 / reduced-motion | reduced-motion | 减少动态 | |
| 錯誤表示 | error display | 错误显示 | |
| 操作 / controls | controls | 控制 | |
| 共有 | shared | 共享 | |
| 固有 | specific | 特定 | |
| 暂停 / pause | pause | 暂停 | |
| 步骤 / step | step | 单步 | |
| 重置 / reset | reset | 重置 | |
| 自動周回 | auto-orbit | 自动环绕 | |
| 照明 / lighting | lighting | 光照 | |
| 表示モード | display mode | 显示模式 | lit/albedo/normal/shadow |
| 線形出力 | linear output | 线性输出 | |
|  gamma | gamma | gamma | 維持 |
| デザリング / dither | dither | 抖动 | IGN |
| 画面空間 | screen-space | 屏幕空间 | |
| 屈折サンプリング | refraction sampling | 折射采样 | |
| Beer-Lambert | Beer-Lambert | Beer-Lambert | 維持 |
| 減衰 / attenuation | attenuation | 衰减 | |
| 厚み | thickness | 厚度 | |
| 減衰距離 | attenuation distance | 衰减距离 | |
| 減衰色 | attenuation color | 衰减颜色 | |
| 折射率 / IOR | IOR | 折射率 | |
| 分散 | dispersion | 色散 | |
| 物理マテリアル | physical material | 物理材质 | |
| 鏡面反射 | specular | 镜面反射 | |
| 鏡面色 | specular color | 镜面颜色 | |
| 鏡面強度 | specular intensity | 镜面强度 | |
| 異方性回転 | anisotropy rotation | 各向异性旋转 | |
| 虹彩 IOR | iridescence IOR | 虹彩折射率 | |
| 虹彩厚み | iridescence thickness | 虹彩厚度 | |
| シーン粗さ | sheen roughness | 光泽粗糙度 | |
| シーン色 | sheen color | 光泽颜色 | |
| クリアコート粗さ | clearcoat roughness | 清漆粗糙度 | |
| 放射強度 | emissive strength | 自发光强度 | |
|  UV 変換 | UV transform | UV 变换 | |
| UV 回転 | UV rotation | UV 旋转 | |
| 法線強度 | normal scale | 法线强度 | |
| 遮蔽強度 | occlusion strength | 遮蔽强度 | |
| アルファカットオフ | alpha cutoff | alpha 截止 | |
| 頂点色 | vertex color | 顶点颜色 | |
|  base color | base color | 基础颜色 | |
| 金属度 | metallic | 金属度 | |
| 粗さ | roughness | 粗糙度 | |
| 放射 | emissive | 自发光 | |
| 環境 | environment | 环境 | |
| 背景モード | background mode | 背景模式 | |
| 背景色 | background color | 背景颜色 | |
| 環境スロット | environment slot | 环境槽 | |
| 活性 | active | 激活 | |
|  fog mode | fog mode | 雾模式 | |
|  fog 色 | fog color | 雾颜色 | |
|  fog 密度 | fog density | 雾密度 | |
|  fog near/far | fog near/far | 雾近/远 | |
| 露光 | exposure | 曝光 | |
|  ambient | ambient | 环境光 | |
|  ambient 色 | ambient color | 环境光颜色 | |
|  SH 係数 | SH coefficients | SH 系数 | |
| プローブ活性 | probe active | 探针激活 | |
|  view mode | view mode | 视图模式 | |
|  time | time | 时间 | |
| 幅 / 高さ | width / height | 宽 / 高 | |
|  instance count | instance count | 实例数 | |
|  light count | light count | 灯光数 | |
|  shadow count | shadow count | 阴影数 | |
|  section table | section table | 段表 | |
|  header word | header word | 头字 | |
|  offset | offset | 偏移 | |
|  stride | stride | 步长 | |
|  word | word | 字 | f32 unit |
|  tail | tail | 尾部 | batch matrix tail |
|  extras | extras | 额外 | per-instance extras |
|  draw command | draw command | 绘制命令 | indirect |
|  index count | index count | 索引数 | |
|  base vertex | base vertex | 基础顶点 | |
|  base instance | base instance | 基础实例 | |
|  first index | first index | 首索引 | |
| 可視数 | visible count | 可见数 | |
| cull 数 | culled count | 剔除数 | |
|  mode | mode | 模式 | |
| 包围球テスト | bounding-sphere test | 包围球测试 | |
| 視錐台平面 | frustum plane | 视锥平面 | |
|  Gribb-Hartmann | Gribb-Hartmann | Gribb-Hartmann | 維持 |
| 保守的 | conservative | 保守 | |
| 正規化 | normalize | 归一化 | |
| 圧縮 | compact | 压缩 | compaction |
| 决定的 | deterministic | 确定性 | |
| 结构性 parity | structural parity | 结构性一致 | |
| 数值 parity | numerical parity | 数值一致 | |
| 间接消费 | indirect consumption | 间接消费 | |
| 共享索引缓冲 | shared index buffer | 共享索引缓冲 | |
|  per-mesh IBO | per-mesh IBO | 每网格 IBO | Metal |
|  emulate | emulate | 模拟 | GL indirect emulate |