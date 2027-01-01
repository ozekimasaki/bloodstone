#include <metal_stdlib>
using namespace metal;

// GLSL (shaders/glsl/) と関数分割・変数名・定数値・計算順序を一致させる。
// 差異は Metal 固有の座標系のみ:
//  - クリップ空間 Z は [0,1]（エンジンに clip_zero_to_one=1 で渡す）
//  - シャドウマップはテクスチャ原点が左上なので v を反転してサンプルする
//  - gl_FragCoord は左下原点、Metal の position は左上原点なので高さで反転する

constant float PI = 3.141592653589793;
constant float ROUGH_MIN = 0.04;
constant float F0_DIELECTRIC = 0.04;
constant float SPEC_DENOM_EPS = 1e-4;
constant float GAMMA = 2.2;
constant float ACES_A = 2.51;
constant float ACES_B = 0.03;
constant float ACES_C = 2.43;
constant float ACES_D = 0.59;
constant float ACES_E = 0.14;
constant float DITHER_SCALE = 52.9829189;
constant float DITHER_DOT_X = 0.06711056;
constant float DITHER_DOT_Y = 0.00583715;

constant int FLAG_ALPHA_MASK = 1;
constant int FLAG_ALPHA_BLEND = 2;
constant int FLAG_CULL_BACK = 4;
constant int FLAG_VERTEX_COLORS = 8;
constant int FLAG_MAP_ALBEDO = 16;
constant int FLAG_MAP_METAL_ROUGH = 32;
constant int FLAG_MAP_NORMAL = 64;
constant int FLAG_MAP_OCCLUSION = 128;
constant int FLAG_MAP_EMISSIVE = 256;
constant int FLAG_UNLIT = 512;

// ---- ユニフォーム構造（native/frame.h の同一名 C 構造体とバイト配置を一致させる） ----

struct MainVertexUniforms {
    float4x4 u_model;
    float4x4 u_view_proj;
    float3x3 u_normal_matrix;
    int u_skin;
    int u_morph_count;
    float u_morph_weights[8];
};
static_assert(sizeof(MainVertexUniforms) == 224, "MainVertexUniforms size mismatch");

struct ShadowVertexUniforms {
    float4x4 u_model;
    float4x4 u_light_view_proj;
    float4 u_uv_transform;
    float4 u_uv_rotation;
    int u_skin;
    int u_morph_count;
    float u_morph_weights[8];
};
static_assert(sizeof(ShadowVertexUniforms) == 208, "ShadowVertexUniforms size mismatch");

struct ShadowFragmentUniforms {
    float4 u_mask_t;                 // x: mask 有効, y: ベースアルファ, z: カットオフ
};
static_assert(sizeof(ShadowFragmentUniforms) == 16, "ShadowFragmentUniforms size mismatch");

struct LineVertexUniforms {
    float4x4 u_view_proj;
};
static_assert(sizeof(LineVertexUniforms) == 64, "LineVertexUniforms size mismatch");

struct LineFragmentUniforms {
    float4 u_color;
};
static_assert(sizeof(LineFragmentUniforms) == 16, "LineFragmentUniforms size mismatch");

struct SkyFragmentUniforms {
    float4 u_viewport_t;
    float4 u_linear_out;             // xy: レンダーターゲットの画素サイズ
    float4 u_bg_t;                   // x: bg モード, y: カメラ種別, z: fov, w: アスペクト
    float4 u_bg_color_t;             // xyz: 単色背景（リニア）
    float4 u_cam_forward_t;          // xyz: カメラ前方向
    float4 u_fog_t;                  // x: fog モード, y: 密度, z: far
    float4 u_fog_color_t;            // xyz: fog 色（リニア）
};
static_assert(sizeof(SkyFragmentUniforms) == 112, "SkyFragmentUniforms size mismatch");

struct MainFrameUniforms {
    float4 u_camera_pos_t;           // xyz: カメラ位置
    float4 u_ambient_sky_t;          // xyz: 半球光スカイ色
    float4 u_ambient_ground_t;       // xyz: 半球光グラウンド色
    float4 u_ambient_intensity_t;    // x: 半球光強度
    float4 u_shadow_info_t;          // x: シャドウ数, y: 表示モード
    float4 u_shadow_texel_t[4];      // xy: テクセルサイズ, z: 法線バイアス, w: 深度バイアス
    float4 u_shadow_vp_t[4][6][4];   // [スロット][face][列]
    float4 u_shadow_meta_t[4];       // x: タイプ(0 単面/1 point/2 CSM), yzw: 光源位置
    float4 u_csm_splits_t;           // 4 カスケードの far 分割距離
    float4 u_csm_cam_fwd_t;          // xyz: カメラ前方
    float4 u_dir_count_t;            // x: 平行光数
    float4 u_dir_direction_t[4];     // xyz: 向き（光源へ）, w: シャドウスロット + 1（0 = なし）
    float4 u_dir_color_t[4];         // xyz: 色, w: 強度
    float4 u_point_count_t;          // x: 点ライト数
    float4 u_point_pos_t[8];         // xyz: 位置
    float4 u_point_color_t[8];       // xyz: 色, w: 強度
    float4 u_point_range_t[8];       // x: 到達距離, y: シャドウスロット + 1（0 = なし）
    float4 u_spot_count_t;           // x: スポットライト数
    float4 u_spot_pos_t[8];          // xyz: 位置
    float4 u_spot_dir_t[8];          // xyz: 向き, w: シャドウスロット + 1（0 = なし）
    float4 u_spot_color_t[8];        // xyz: 色, w: 強度
    float4 u_spot_params_t[8];       // x: 到達距離, y: 内側コサイン, z: 外側コサイン
    float4 u_hemi_count_t;           // x: 半球ライト数
    float4 u_hemi_sky_t[2];          // xyz: スカイ色
    float4 u_hemi_ground_t[2];       // xyz: グラウンド色, w: 強度
    float4 u_viewport_t;             // xy: レンダーターゲットの画素サイズ
    float4 u_linear_out;           // x: 1 = リニア出力（ポスト前）
    float4 u_fog_t;                  // x: fog モード, y: 密度, z: near, w: far
    float4 u_fog_color_t;            // xyz: fog 色（リニア）
    float4 u_env_t;                  // x: env アクティブ（0 なし / 1 / 2）
    float4 u_probe_sh_t[9];          // xyz: SH9 係数（irradiance ドメイン、項順は main.frag.glsl と一致）
    float4 u_probe_active_t;         // x: probe アクティブ
};
static_assert(sizeof(MainFrameUniforms) == 3168, "MainFrameUniforms size mismatch");

struct MainInstanceUniforms {
    float4 u_base_color_t;
    float4 u_emissive_t;             // xyz: 自己発光色, w: 強度
    float4 u_material_t;             // x: metallic, y: roughness, z: マテリアル表索引, w: 時間
    float4 u_params_t;
};
static_assert(sizeof(MainInstanceUniforms) == 64, "MainInstanceUniforms size mismatch");

// ---- 頂点入力 ----

struct MainVertexIn {
    float3 a_position [[attribute(0)]];
    float3 a_normal [[attribute(1)]];
    float2 a_uv [[attribute(2)]];
    float4 a_tangent [[attribute(3)]];
    float4 a_color [[attribute(4)]];
    uint4 a_joints [[attribute(5)]];
    float4 a_weights [[attribute(6)]];
};

struct LineVertexIn {
    float3 a_position [[attribute(0)]];
};

struct SkyVertexOut {
    float4 position [[position]];
    float2 v_ndc;
};

struct ShadowVertexOut {
    float4 position [[position]];
    float2 v_uv;
};

struct MainVertexOut {
    float4 position [[position]];
    float3 v_world_pos;
    float3 v_normal_world;
    float2 v_uv;
    float3 v_tangent_world;
    float v_tangent_sign;
    float4 v_color;
};

struct MainFragmentIn {
    float4 position [[position]];
    float3 v_world_pos;
    float3 v_normal_world;
    float2 v_uv;
    float3 v_tangent_world;
    float v_tangent_sign;
    float4 v_color;
    bool front_facing [[front_facing]];
};

// ---- 空 ----

vertex SkyVertexOut sky_vertex(uint vid [[vertex_id]]) {
    const float2 FULLSCREEN_TRI[3] = {
        float2(-1.0, -1.0),
        float2(3.0, -1.0),
        float2(-1.0, 3.0),
    };
    float2 p = FULLSCREEN_TRI[vid];
    SkyVertexOut out;
    out.v_ndc = p;
    out.position = float4(p, 1.0, 1.0);
    return out;
}

static inline float dither_noise(float2 pixel_coord) {
    return fract(DITHER_SCALE * fract(dot(pixel_coord, float2(DITHER_DOT_X, DITHER_DOT_Y))));
}

static inline float3 aces_tonemap(float3 x) {
    return clamp((x * (ACES_A * x + ACES_B)) / (x * (ACES_C * x + ACES_D) + ACES_E), float3(0.0), float3(1.0));
}

static inline float3 finalize_lit(float3 linear_color, float2 pixel_coord) {
    float3 color = pow(aces_tonemap(linear_color), float3(1.0 / GAMMA));
    color += float3((dither_noise(pixel_coord) - 0.5) / 255.0);
    return color;
}

static inline float3 apply_fog(constant MainFrameUniforms &U, float3 color, float3 world_pos) {
    int u_fog_mode = int(U.u_fog_t.x);
    if (u_fog_mode == 1) {
        float dist = length(world_pos - U.u_camera_pos_t.xyz);
        float f = clamp((U.u_fog_t.w - dist) / max(U.u_fog_t.w - U.u_fog_t.z, 1e-5), 0.0, 1.0);
        return mix(U.u_fog_color_t.xyz, color, float3(f));
    }
    if (u_fog_mode == 2) {
        float dist = length(world_pos - U.u_camera_pos_t.xyz);
        float d = U.u_fog_t.y * dist;
        return mix(U.u_fog_color_t.xyz, color, float3(exp(-(d * d))));
    }
    return color;
}

static inline float3 sky_procedural(float2 ndc) {
    float2 uv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    float t = clamp(uv.y, 0.0, 1.0);
    float3 grad = mix(float3(0.020, 0.028, 0.055), float3(0.004, 0.006, 0.012), float3(t));
    float2 d = (uv - float2(0.5, 0.38)) * float2(1.6, 1.0);
    float glow_t = clamp(1.0 - length(d) / 0.7, 0.0, 1.0);
    float3 glow = float3(0.025, 0.055, 0.075) * pow(glow_t, 2.0);
    return grad + glow;
}

static inline float3 sky_direction(constant SkyFragmentUniforms &F, float2 ndc) {
    float3 forward = normalize(F.u_cam_forward_t.xyz);
    if (int(F.u_bg_t.y) == 2) {
        return forward;
    }
    float3 up_ref = abs(forward.y) > 0.999 ? float3(0.0, 0.0, -1.0) : float3(0.0, 1.0, 0.0);
    float3 right = normalize(cross(forward, up_ref));
    float3 up = cross(right, forward);
    float t = tan(F.u_bg_t.z * 0.5);
    return normalize(forward + right * (ndc.x * t * F.u_bg_t.w) + up * (ndc.y * t));
}

static inline float3 apply_sky_fog(constant SkyFragmentUniforms &F, float3 color) {
    int u_fog_mode = int(F.u_fog_t.x);
    if (u_fog_mode == 1) {
        return F.u_fog_color_t.xyz;
    }
    if (u_fog_mode == 2) {
        float d = F.u_fog_t.y * F.u_fog_t.z;
        return mix(F.u_fog_color_t.xyz, color, float3(exp(-(d * d))));
    }
    return color;
}

fragment float4 sky_fragment(SkyVertexOut in [[stage_in]],
                             constant SkyFragmentUniforms &F [[buffer(0)]],
                             texturecube<float> u_env_map [[texture(2)]]) {
    constexpr sampler env_sampler(coord::normalized, filter::linear, mip_filter::linear, address::clamp_to_edge);
    float3 linear_color;
    int bg_mode = int(F.u_bg_t.x);
    if (bg_mode == 1) {
        linear_color = F.u_bg_color_t.xyz;
    } else if (bg_mode == 2) {
        linear_color = u_env_map.sample(env_sampler, sky_direction(F, in.v_ndc), level(0.0)).rgb;
    } else {
        linear_color = sky_procedural(in.v_ndc);
    }
    linear_color = apply_sky_fog(F, linear_color);
    float2 pixel_coord = float2(in.position.x, F.u_viewport_t.y - in.position.y);
    return float4(F.u_linear_out.x > 0.5 ? linear_color : finalize_lit(linear_color, pixel_coord), 1.0);
}

// ---- M4: モーフ / スキン ----

static inline float3 bs_morph_pos(float3 p, int count, constant float *weights,
                                  texture2d<float, access::read> tex, uint vid) {
    for (int t = 0; t < 8; t++) {
        if (t >= count) break;
        float w = weights[t];
        if (w == 0.0) continue;
        p += w * tex.read(uint2(vid, uint(t * 2))).xyz;
    }
    return p;
}

static inline float3 bs_morph_nrm(float3 n, int count, constant float *weights,
                                  texture2d<float, access::read> tex, uint vid) {
    for (int t = 0; t < 8; t++) {
        if (t >= count) break;
        float w = weights[t];
        if (w == 0.0) continue;
        n += w * tex.read(uint2(vid, uint(t * 2 + 1))).xyz;
    }
    return n;
}

static inline float4x4 bs_palette_mat(uint joint, texture2d<float, access::read> pal) {
    return float4x4(pal.read(uint2(joint * 4 + 0, 0)),
                    pal.read(uint2(joint * 4 + 1, 0)),
                    pal.read(uint2(joint * 4 + 2, 0)),
                    pal.read(uint2(joint * 4 + 3, 0)));
}

static inline float4 bs_skin_pos(float4 p, uint4 joints, float4 weights,
                                 texture2d<float, access::read> pal) {
    float4 sp = float4(0.0);
    for (int j = 0; j < 4; j++) {
        float w = weights[j];
        if (w == 0.0) continue;
        sp += w * (bs_palette_mat(joints[j], pal) * p);
    }
    return sp;
}

static inline float3 bs_skin_nrm(float3 n, uint4 joints, float4 weights,
                                 texture2d<float, access::read> pal) {
    float3 sn = float3(0.0);
    for (int j = 0; j < 4; j++) {
        float w = weights[j];
        if (w == 0.0) continue;
        float4x4 pmat = bs_palette_mat(joints[j], pal);
        sn += w * (float3x3(pmat[0].xyz, pmat[1].xyz, pmat[2].xyz) * n);
    }
    return sn;
}

// ---- シャドウ（深度のみ） ----

vertex ShadowVertexOut shadow_vertex(MainVertexIn in [[stage_in]],
                                     constant ShadowVertexUniforms &V [[buffer(1)]],
                                     texture2d<float, access::read> u_palette [[texture(9)]],
                                     texture2d<float, access::read> u_morph_tex [[texture(10)]],
                                     uint vid [[vertex_id]]) {
    float3 pos = in.a_position;
    if (V.u_morph_count > 0) {
        pos = bs_morph_pos(pos, V.u_morph_count, V.u_morph_weights, u_morph_tex, vid);
    }
    if (V.u_skin != 0) {
        pos = bs_skin_pos(float4(pos, 1.0), in.a_joints, in.a_weights, u_palette).xyz;
    }
    ShadowVertexOut out;
    float2 uv_s = in.a_uv * V.u_uv_transform.zw;
    out.v_uv = float2(V.u_uv_rotation.x * uv_s.x + V.u_uv_rotation.y * uv_s.y,
                      V.u_uv_rotation.z * uv_s.x + V.u_uv_rotation.w * uv_s.y) + V.u_uv_transform.xy;
    out.position = V.u_light_view_proj * V.u_model * float4(pos, 1.0);
    return out;
}

fragment float4 shadow_fragment(ShadowVertexOut in [[stage_in]],
                                constant ShadowFragmentUniforms &F [[buffer(0)]],
                                texture2d<float> u_albedo_map [[texture(2)]],
                                sampler s [[sampler(0)]]) {
    if (int(F.u_mask_t.x) != 0) {
        float a = F.u_mask_t.y * u_albedo_map.sample(s, in.v_uv).a;
        if (a < F.u_mask_t.z) {
            discard_fragment();
        }
    }
    return float4(0.0);
}

fragment float4 shadow_vsm_fragment(ShadowVertexOut in [[stage_in]],
                                constant ShadowFragmentUniforms &F [[buffer(0)]],
                                texture2d<float> u_albedo_map [[texture(2)]],
                                sampler s [[sampler(0)]]) {
    if (int(F.u_mask_t.x) != 0) {
        float a = F.u_mask_t.y * u_albedo_map.sample(s, in.v_uv).a;
        if (a < F.u_mask_t.z) {
            discard_fragment();
        }
    }
    float z = in.position.z;
    return float4(z, z * z, 0.0, 1.0);
}

// ---- メイン ----

vertex MainVertexOut main_vertex(MainVertexIn in [[stage_in]],
                                 constant MainVertexUniforms &V [[buffer(1)]],
                                 texture2d<float, access::read> u_palette [[texture(9)]],
                                 texture2d<float, access::read> u_morph_tex [[texture(10)]],
                                 uint vid [[vertex_id]]) {
    float3 pos = in.a_position;
    float3 nrm = in.a_normal;
    if (V.u_morph_count > 0) {
        pos = bs_morph_pos(pos, V.u_morph_count, V.u_morph_weights, u_morph_tex, vid);
        nrm = bs_morph_nrm(nrm, V.u_morph_count, V.u_morph_weights, u_morph_tex, vid);
    }
    if (V.u_skin != 0) {
        pos = bs_skin_pos(float4(pos, 1.0), in.a_joints, in.a_weights, u_palette).xyz;
        nrm = bs_skin_nrm(nrm, in.a_joints, in.a_weights, u_palette);
    }
    float4 world = V.u_model * float4(pos, 1.0);
    MainVertexOut out;
    out.v_world_pos = world.xyz;
    out.v_normal_world = normalize(V.u_normal_matrix * nrm);
    out.v_uv = in.a_uv;
    out.v_tangent_world = V.u_normal_matrix * in.a_tangent.xyz;
    out.v_tangent_sign = in.a_tangent.w;
    out.v_color = in.a_color;
    out.position = V.u_view_proj * world;
    return out;
}

static inline float sample_shadow_arr(int slot, float2 uv, uint layer,
                                      depth2d_array<float> m0, depth2d_array<float> m1,
                                      depth2d_array<float> m2, depth2d_array<float> m3) {
    constexpr sampler s(coord::normalized, filter::nearest, address::clamp_to_edge);
    if (slot == 0) { return m0.sample(s, uv, layer); }
    if (slot == 1) { return m1.sample(s, uv, layer); }
    if (slot == 2) { return m2.sample(s, uv, layer); }
    return m3.sample(s, uv, layer);
}

static inline float2 sample_shadow_rg(int slot, float2 uv, uint layer,
                                      texture2d_array<float> v0, texture2d_array<float> v1,
                                      texture2d_array<float> v2, texture2d_array<float> v3) {
    constexpr sampler s(coord::normalized, filter::linear, address::clamp_to_edge);
    if (slot == 0) { return v0.sample(s, uv, layer).rg; }
    if (slot == 1) { return v1.sample(s, uv, layer).rg; }
    if (slot == 2) { return v2.sample(s, uv, layer).rg; }
    return v3.sample(s, uv, layer).rg;
}

static inline float shadow_pcf(constant MainFrameUniforms &U, int slot, int face, float3 world_pos, float3 N,
                               depth2d_array<float> m0, depth2d_array<float> m1,
                               depth2d_array<float> m2, depth2d_array<float> m3) {
    float4x4 vp = float4x4(U.u_shadow_vp_t[slot][face][0], U.u_shadow_vp_t[slot][face][1], U.u_shadow_vp_t[slot][face][2], U.u_shadow_vp_t[slot][face][3]);
    float4 texel = U.u_shadow_texel_t[slot];
    float4 sp = vp * float4(world_pos + N * texel.z, 1.0);
    float2 uv = sp.xy / sp.w * 0.5 + 0.5;
    float z = sp.z / sp.w;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || z < 0.0 || z > 1.0) {
        return 1.0;
    }
    float sum = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            float2 suv = float2(uv.x, 1.0 - uv.y) + float2(float(dx), float(dy)) * texel.xy;
            float stored = sample_shadow_arr(slot, suv, uint(face), m0, m1, m2, m3);
            sum += (stored + texel.w < z) ? 0.0 : 1.0;
        }
    }
    return sum / 9.0;
}

static inline float eval_shadow(constant MainFrameUniforms &U, int slot, float3 world_pos, float3 N,
                                depth2d_array<float> m0, depth2d_array<float> m1,
                                depth2d_array<float> m2, depth2d_array<float> m3,
                                texture2d_array<float> v0, texture2d_array<float> v1,
                                texture2d_array<float> v2, texture2d_array<float> v3) {
    int u_shadow_count = int(U.u_shadow_info_t.x);
    if (slot < 0 || slot >= u_shadow_count || slot >= 4) {
        return 1.0;
    }
    int type = int(U.u_shadow_meta_t[slot].x);
    if (type == 3) {
        float4x4 vp = float4x4(U.u_shadow_vp_t[slot][0][0], U.u_shadow_vp_t[slot][0][1], U.u_shadow_vp_t[slot][0][2], U.u_shadow_vp_t[slot][0][3]);
        float4 texel = U.u_shadow_texel_t[slot];
        float4 sp = vp * float4(world_pos + N * texel.z, 1.0);
        float2 uv = sp.xy / sp.w * 0.5 + 0.5;
        float z = sp.z / sp.w;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || z < 0.0 || z > 1.0) {
            return 1.0;
        }
        float2 mom = sample_shadow_rg(slot, float2(uv.x, 1.0 - uv.y), 0, v0, v1, v2, v3);
        float m1 = mom.x;
        if (z <= m1) {
            return 1.0;
        }
        float variance = max(mom.y - m1 * m1, 0.0001);
        float d = z - m1;
        float p = variance / (variance + d * d);
        return clamp((p - 0.3) / 0.7, 0.0, 1.0);
    }
    if (type == 2) {
        float depth = dot(world_pos - U.u_camera_pos_t.xyz, U.u_csm_cam_fwd_t.xyz);
        int c = 3;
        for (int i = 0; i < 4; i++) {
            if (depth < U.u_csm_splits_t[i]) { c = i; break; }
        }
        float s = shadow_pcf(U, slot, c, world_pos, N, m0, m1, m2, m3);
        if (c < 3) {
            float lo = c == 0 ? 0.0 : U.u_csm_splits_t[c - 1];
            float hi = U.u_csm_splits_t[c];
            float zone = (hi - lo) * 0.1;
            if (zone > 0.0 && depth > hi - zone) {
                float t = clamp((depth - (hi - zone)) / zone, 0.0, 1.0);
                s = mix(s, shadow_pcf(U, slot, c + 1, world_pos, N, m0, m1, m2, m3), t);
            }
        }
        return s;
    }
    return shadow_pcf(U, slot, 0, world_pos, N, m0, m1, m2, m3);
}

static inline float eval_point_shadow(constant MainFrameUniforms &U, int slot, float3 world_pos, float3 N, float3 light_pos,
                                      depth2d_array<float> m0, depth2d_array<float> m1,
                                      depth2d_array<float> m2, depth2d_array<float> m3) {
    int u_shadow_count = int(U.u_shadow_info_t.x);
    if (slot < 0 || slot >= u_shadow_count || slot >= 4) {
        return 1.0;
    }
    float4 texel = U.u_shadow_texel_t[slot];
    float3 d = world_pos - light_pos;
    float3 ad = abs(d);
    int face;
    if (ad.x >= ad.y && ad.x >= ad.z) {
        face = d.x > 0.0 ? 0 : 1;
    } else if (ad.y >= ad.z) {
        face = d.y > 0.0 ? 2 : 3;
    } else {
        face = d.z > 0.0 ? 4 : 5;
    }
    float4x4 vp = float4x4(U.u_shadow_vp_t[slot][face][0], U.u_shadow_vp_t[slot][face][1], U.u_shadow_vp_t[slot][face][2], U.u_shadow_vp_t[slot][face][3]);
    float4 sp = vp * float4(world_pos + N * texel.z, 1.0);
    float2 uv = sp.xy / sp.w * 0.5 + 0.5;
    float z = sp.z / sp.w;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || z < 0.0 || z > 1.0) {
        return 1.0;
    }
    float sum = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            float2 suv = float2(uv.x, 1.0 - uv.y) + float2(float(dx), float(dy)) * texel.xy;
            float stored = sample_shadow_arr(slot, suv, uint(face), m0, m1, m2, m3);
            sum += (stored + texel.w < z) ? 0.0 : 1.0;
        }
    }
    return sum / 9.0;
}

static inline float3 half_vector(float3 L, float3 V, float3 N) {
    float3 s = L + V;
    float len = length(s);
    if (len > 1e-6) {
        return s / len;
    }
    return N;
}

static inline float3 eval_iridescence(float eta1, float cosTheta1, float eta2, float thickness, float3 baseF0) {
    float ratio = eta1 / eta2;
    float sinTheta2Sq = ratio * ratio * (1.0 - cosTheta1 * cosTheta1);
    float cosTheta2Sq = 1.0 - sinTheta2Sq;
    if (cosTheta2Sq < 0.0) {
        return float3(1.0);
    }
    float cosTheta2 = sqrt(cosTheta2Sq);
    float opd = 2.0 * eta2 * thickness * cosTheta2;
    float rs = (eta1 * cosTheta1 - eta2 * cosTheta2) / (eta1 * cosTheta1 + eta2 * cosTheta2);
    float rp = (eta1 * cosTheta2 - eta2 * cosTheta1) / (eta1 * cosTheta2 + eta2 * cosTheta1);
    float r1 = 0.5 * (rs * rs + rp * rp);
    float3 r2 = clamp(baseF0, 0.0, 1.0);
    float3 sr = sqrt(float3(r1) * r2);
    float3 phi = 2.0 * PI * opd / float3(650.0, 550.0, 450.0) + PI;
    float3 c = cos(phi);
    float3 num = float3(r1) + r2 + 2.0 * sr * c;
    float3 den = float3(1.0) + float3(r1) * r2 + 2.0 * sr * c;
    return clamp(num / max(den, float3(1e-4)), 0.0, 1.0);
}

static inline float3 eval_brdf(float3 N, float3 V, float3 L, float3 H, float ndl, float3 f0, float3 base_color, float metallic, float rough, float alpha, float cc, float ccr, float sheen, float sheen_rough, float3 sheen_color, float aniso, float3 T, float3 B, float irid, float irid_ior, float irid_thick) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float ndh = clamp(dot(N, H), 0.0, 1.0);
    float vdh = clamp(dot(V, H), 0.0, 1.0);
    float alpha2 = alpha * alpha;
    float denom_d = ndh * ndh * (alpha2 - 1.0) + 1.0;
    float d = alpha2 / (PI * denom_d * denom_d);
    float k = (rough + 1.0) * (rough + 1.0) / 8.0;
    float g1_nl = ndl / (ndl * (1.0 - k) + k);
    float g1_nv = ndv / (ndv * (1.0 - k) + k);
    float g = g1_nl * g1_nv;
    float3 f = f0 + (float3(1.0) - f0) * pow(1.0 - vdh, 5.0);
    if (irid > 0.0) {
        float3 ir = eval_iridescence(1.0, ndv, irid_ior, irid_thick, f0);
        f = mix(f, ir, irid);
    }
    float3 spec = d * g * f / (4.0 * ndl * ndv + SPEC_DENOM_EPS);
    if (aniso > 0.0) {
        float aspect = sqrt(1.0 - aniso * 0.9);
        float at = alpha / aspect;
        float ab = alpha * aspect;
        float a2 = at * ab;
        float3 dv = float3(ab * dot(T, H), at * dot(B, H), a2 * ndh);
        float w2 = a2 / max(dot(dv, dv), 1e-7);
        float da = a2 * w2 * w2 / PI;
        float gv = ndl * length(float3(at * dot(T, V), ab * dot(B, V), ndv));
        float glv = ndv * length(float3(at * dot(T, L), ab * dot(B, L), ndl));
        float va = 0.5 / max(gv + glv, 1e-7);
        spec = float3(da * va) * f;
    }
    if (cc > 0.0) {
        float ccr2 = clamp(ccr, ROUGH_MIN, 1.0);
        float cca = ccr2 * ccr2;
        float cndh = clamp(dot(N, H), 0.0, 1.0);
        float cden = cndh * cndh * (cca - 1.0) + 1.0;
        float cd = cca / (PI * cden * cden);
        float cf = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
        spec += float3(cd * cf * cc);
    }
    if (sheen > 0.0) {
        float sr = clamp(sheen_rough, ROUGH_MIN, 1.0);
        float salpha = sr * sr;
        float sinv = 1.0 / salpha;
        float sin2h = max(1.0 - ndh * ndh, 0.0078125);
        float dcharlie = (2.0 + sinv) * pow(sin2h, sinv * 0.5) / (2.0 * PI);
        float vneubert = clamp(1.0 / (4.0 * (ndl + ndv - ndl * ndv) + SPEC_DENOM_EPS), 0.0, 1.0);
        spec += sheen_color * (sheen * dcharlie * vneubert);
    }
    float3 diff = (float3(1.0) - f) * (1.0 - metallic) * base_color / PI;
    return (spec + diff) * ndl;
}

static inline float3 eval_point_lights(constant MainFrameUniforms &U, float3 N, float3 V, float3 world_pos, float3 f0, float3 base_color, float metallic, float rough, float alpha, float cc, float ccr, float sheen, float sheen_rough, float3 sheen_color, float aniso, float3 T, float3 B, float irid, float irid_ior, float irid_thick,
                                       depth2d_array<float> m0, depth2d_array<float> m1, depth2d_array<float> m2, depth2d_array<float> m3) {
    int u_point_count = int(U.u_point_count_t.x);
    float3 sum = float3(0.0);
    for (int i = 0; i < 8; i++) {
        if (i >= u_point_count) {
            break;
        }
        float3 to_light = U.u_point_pos_t[i].xyz - world_pos;
        float dist = length(to_light);
        float range = U.u_point_range_t[i].x;
        float atten = 0.0;
        if (dist < range) {
            float ratio = dist / range;
            float ratio2 = ratio * ratio;
            float falloff = 1.0 - ratio2 * ratio2;
            atten = falloff * falloff / (dist * dist + 0.25);
        }
        if (atten <= 0.0) {
            continue;
        }
        float3 L = to_light / max(dist, 1e-6);
        float ndl = clamp(dot(N, L), 0.0, 1.0);
        if (ndl <= 0.0) {
            continue;
        }
        float3 H = half_vector(L, V, N);
        int slot = int(U.u_point_range_t[i].y) - 1;
        float sh = eval_point_shadow(U, slot, world_pos, N, U.u_point_pos_t[i].xyz, m0, m1, m2, m3);
        float3 radiance = U.u_point_color_t[i].xyz * U.u_point_color_t[i].w * atten * sh;
        sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha, cc, ccr, sheen, sheen_rough, sheen_color, aniso, T, B, irid, irid_ior, irid_thick) * radiance;
    }
    return sum;
}

static inline float3 eval_spot_lights(constant MainFrameUniforms &U, float3 N, float3 V, float3 world_pos, float3 f0, float3 base_color, float metallic, float rough, float alpha, float cc, float ccr, float sheen, float sheen_rough, float3 sheen_color, float aniso, float3 T, float3 B, float irid, float irid_ior, float irid_thick,
                                      depth2d_array<float> m0, depth2d_array<float> m1, depth2d_array<float> m2, depth2d_array<float> m3,
                                      texture2d_array<float> v0, texture2d_array<float> v1, texture2d_array<float> v2, texture2d_array<float> v3) {
    int u_spot_count = int(U.u_spot_count_t.x);
    float3 sum = float3(0.0);
    for (int i = 0; i < 8; i++) {
        if (i >= u_spot_count) {
            break;
        }
        float3 to_light = U.u_spot_pos_t[i].xyz - world_pos;
        float dist = length(to_light);
        float range = U.u_spot_params_t[i].x;
        float atten = 0.0;
        if (dist < range) {
            float ratio = dist / range;
            float ratio2 = ratio * ratio;
            float falloff = 1.0 - ratio2 * ratio2;
            atten = falloff * falloff / (dist * dist + 0.25);
        }
        if (atten <= 0.0) {
            continue;
        }
        float3 L = to_light / max(dist, 1e-6);
        float c = dot(-L, U.u_spot_dir_t[i].xyz);
        float inner = U.u_spot_params_t[i].y;
        float outer = U.u_spot_params_t[i].z;
        float t = clamp((c - outer) / max(inner - outer, 1e-5), 0.0, 1.0);
        float cone = t * t * (3.0 - 2.0 * t);
        if (cone <= 0.0) {
            continue;
        }
        float ndl = clamp(dot(N, L), 0.0, 1.0);
        if (ndl <= 0.0) {
            continue;
        }
        float3 H = half_vector(L, V, N);
        int slot = int(U.u_spot_dir_t[i].w) - 1;
        float shadow = eval_shadow(U, slot, world_pos, N, m0, m1, m2, m3, v0, v1, v2, v3);
        float3 radiance = U.u_spot_color_t[i].xyz * U.u_spot_color_t[i].w * atten * cone * shadow;
        sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha, cc, ccr, sheen, sheen_rough, sheen_color, aniso, T, B, irid, irid_ior, irid_thick) * radiance;
    }
    return sum;
}

static inline float3 eval_ambient(constant MainFrameUniforms &U, float3 N, float3 V, float3 f0, float3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float3 hemi = mix(U.u_ambient_ground_t.xyz, U.u_ambient_sky_t.xyz, float3(0.5 + 0.5 * N.y)) * U.u_ambient_intensity_t.x;
    float3 f_amb = f0 + (max(float3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    float3 ambient_diff = (float3(1.0) - f_amb) * (1.0 - metallic) * base_color * hemi;
    float3 ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
    return ambient_diff + ambient_spec;
}

// SH9 基底順 [L0, y, z, x, xy, yz, 3z²−1, xz, x²−y²]。項順は main.frag.glsl と一致させる。
static inline float3 sh_irradiance(constant MainFrameUniforms &U, float3 n) {
    float3 e = U.u_probe_sh_t[0].xyz;
    e += U.u_probe_sh_t[1].xyz * n.y;
    e += U.u_probe_sh_t[2].xyz * n.z;
    e += U.u_probe_sh_t[3].xyz * n.x;
    e += U.u_probe_sh_t[4].xyz * (n.x * n.y);
    e += U.u_probe_sh_t[5].xyz * (n.y * n.z);
    e += U.u_probe_sh_t[6].xyz * (n.z * n.z * 3.0 - 1.0);
    e += U.u_probe_sh_t[7].xyz * (n.x * n.z);
    e += U.u_probe_sh_t[8].xyz * (n.x * n.x - n.y * n.y);
    return max(float3(0.0), e);
}

static inline float3 eval_probe(constant MainFrameUniforms &U, float3 N, float3 V, float3 f0, float3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float3 hemi = sh_irradiance(U, N);
    float3 f_amb = f0 + (max(float3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    float3 ambient_diff = (float3(1.0) - f_amb) * (1.0 - metallic) * base_color * hemi;
    float3 ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
    return ambient_diff + ambient_spec;
}

static inline float3 eval_ibl(constant MainFrameUniforms &U, float3 N, float3 V, float3 f0, float3 base_color, float metallic, float rough,
                              texturecube<float> u_env_map, texture2d<float> u_brdf_lut) {
    constexpr sampler env_sampler(coord::normalized, filter::linear, mip_filter::linear, address::clamp_to_edge);
    constexpr sampler brdf_sampler(coord::normalized, filter::linear, address::clamp_to_edge);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float3 irr = u_env_map.sample(env_sampler, N, level(5.0)).rgb;
    float3 R = reflect(-V, N);
    float3 pref = u_env_map.sample(env_sampler, R, level(rough * 5.0)).rgb;
    float3 kS = f0 + (max(float3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    float3 kD = (float3(1.0) - kS) * (1.0 - metallic);
    float2 brdf = u_brdf_lut.sample(brdf_sampler, float2(ndv, rough)).rg;
    float3 ambient_diff = kD * base_color * irr;
    float3 ambient_spec = pref * (kS * brdf.x + brdf.y);
    return ambient_diff + ambient_spec;
}

static inline float3 eval_hemi_lights(constant MainFrameUniforms &U, float3 N, float3 V, float3 f0, float3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float3 sum = float3(0.0);
    int u_hemi_count = int(U.u_hemi_count_t.x);
    for (int i = 0; i < 2; i++) {
        if (i >= u_hemi_count) {
            break;
        }
        float3 hemi = mix(U.u_hemi_ground_t[i].xyz, U.u_hemi_sky_t[i].xyz, float3(0.5 + 0.5 * N.y)) * U.u_hemi_ground_t[i].w;
        float3 f_amb = f0 + (max(float3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
        float3 ambient_diff = (float3(1.0) - f_amb) * (1.0 - metallic) * base_color * hemi;
        float3 ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
        sum += ambient_diff + ambient_spec;
    }
    return sum;
}

static inline void eval_material_kind(constant MainFrameUniforms &U, constant MainInstanceUniforms &I, int kind, float3 world_pos, float3 N, float3 V, thread float3 &base_color, thread float3 &emissive_term) {
    float4 u_params = I.u_params_t;
    float3 u_camera_pos = U.u_camera_pos_t.xyz;
    float3 u_emissive = I.u_emissive_t.xyz;
    float u_emissive_strength = I.u_emissive_t.w;
    float u_time = I.u_material_t.w;
    if (kind == 1) {
        float cell = max(u_params.x, 1e-4);
        float line_intensity = u_params.y;
        float major_strength = u_params.z;
        float fade_distance = max(u_params.w, 1e-4);
        float2 p = world_pos.xz / cell;
        float2 p4 = p * 0.25;
        float2 fp = max(fwidth(p), float2(1e-8));
        float2 fp4 = max(fwidth(p4), float2(1e-8));
        float2 g = abs(fract(p - 0.5) - 0.5) / fp;
        float minor = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
        float2 g4 = abs(fract(p4 - 0.5) - 0.5) / fp4;
        float major = 1.0 - clamp(min(g4.x, g4.y), 0.0, 1.0);
        float fade = clamp(1.0 - length(world_pos.xz - u_camera_pos.xz) / fade_distance, 0.0, 1.0);
        float line = max(minor * 0.45, major * major_strength) * fade * line_intensity;
        base_color = mix(base_color, u_emissive, float3(clamp(line, 0.0, 1.0) * 0.25));
        emissive_term = u_emissive * line;
    } else if (kind == 2) {
        float speed = u_params.x;
        float scale = u_params.y;
        float rim_power = u_params.z;
        float pulse_depth = u_params.w;
        float3 q = world_pos * scale + float3(0.0, u_time * speed, 0.0);
        float n1 = 0.5 + 0.5 * sin(q.x * 1.7 + 1.3 * sin(q.z * 2.3 + q.y * 1.1));
        float n2 = 0.5 + 0.5 * sin(q.z * 2.9 - q.y * 1.9 + 1.7 * sin(q.x * 1.3));
        float bands = pow(clamp(n1 * n2 * 1.6, 0.0, 1.0), 1.5);
        float pulse = 1.0 - pulse_depth * (0.5 + 0.5 * sin(u_time * speed * 2.0));
        float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), rim_power);
        float energy = (0.25 + 0.75 * bands) * pulse;
        float3 hot = mix(base_color, float3(1.0), float3(clamp(rim * 0.8 + bands * 0.35, 0.0, 1.0)));
        emissive_term = hot * u_emissive_strength * (energy + rim * 1.2);
    } else {
        emissive_term = u_emissive * u_emissive_strength;
    }
}

fragment float4 main_fragment(MainFragmentIn in [[stage_in]],
                              constant MainFrameUniforms &U [[buffer(0)]],
                              constant MainInstanceUniforms &I [[buffer(1)]],
                              constant float *material_table [[buffer(2)]],
                              depth2d_array<float> m0 [[texture(0)]],
                              depth2d_array<float> m1 [[texture(1)]],
                              depth2d_array<float> m2 [[texture(11)]],
                              depth2d_array<float> m3 [[texture(12)]],
                              texture2d_array<float> v0 [[texture(13)]],
                              texture2d_array<float> v1 [[texture(14)]],
                              texture2d_array<float> v2 [[texture(15)]],
                              texture2d_array<float> v3 [[texture(16)]],
                              texturecube<float> u_env_map [[texture(2)]],
                              texture2d<float> u_brdf_lut [[texture(3)]],
                              texture2d<float> u_albedo_map [[texture(4)]],
                              texture2d<float> u_metal_rough_map [[texture(5)]],
                              texture2d<float> u_normal_map [[texture(6)]],
                              texture2d<float> u_occlusion_map [[texture(7)]],
                              texture2d<float> u_emissive_map [[texture(8)]],
                              texture2d<float> u_scene_color [[texture(9)]],
                              sampler s_albedo [[sampler(0)]],
                              sampler s_mr [[sampler(1)]],
                              sampler s_nrm [[sampler(2)]],
                              sampler s_occ [[sampler(3)]],
                              sampler s_emis [[sampler(4)]]) {
    int u_view_mode = int(U.u_shadow_info_t.y);
    float3 N = normalize(in.v_normal_world);
    if (!in.front_facing) {
        N = -N;
    }
    float3 world_pos = in.v_world_pos;
    float3 V = normalize(U.u_camera_pos_t.xyz - world_pos);

    if (u_view_mode == 1) {
        return float4(pow(I.u_base_color_t.rgb, float3(1.0 / GAMMA)), 1.0);
    }
    if (u_view_mode == 2) {
        return float4(N * 0.5 + 0.5, 1.0);
    }
    if (u_view_mode == 3) {
        float s0 = 1.0;
        if (int(U.u_shadow_info_t.x) > 0) {
            if (U.u_shadow_meta_t[0].x > 0.5) {
                s0 = eval_point_shadow(U, 0, world_pos, N, U.u_shadow_meta_t[0].yzw, m0, m1, m2, m3);
            } else {
                s0 = eval_shadow(U, 0, world_pos, N, m0, m1, m2, m3, v0, v1, v2, v3);
            }
        }
        return float4(float3(s0), 1.0);
    }

    constant float *M = material_table + uint(I.u_material_t.z) * 64;
    int u_mat_kind = int(M[0]);
    int flags = int(M[15]);
    bool mask = (flags & FLAG_ALPHA_MASK) != 0;
    bool blend = (flags & FLAG_ALPHA_BLEND) != 0;
    bool is_unlit = (flags & FLAG_UNLIT) != 0 || u_mat_kind == 3;

    float4 u_uv_transform = float4(M[24], M[25], M[26], M[27]);
    float4 u_uv_rotation = float4(M[28], M[29], M[30], M[31]);
    float2 uv_s = in.v_uv * u_uv_transform.zw;
    float2 uv = float2(u_uv_rotation.x * uv_s.x + u_uv_rotation.y * uv_s.y,
                       u_uv_rotation.z * uv_s.x + u_uv_rotation.w * uv_s.y) + u_uv_transform.xy;
    float3 base_color = I.u_base_color_t.rgb;
    float alpha = I.u_base_color_t.a;
    if ((flags & FLAG_VERTEX_COLORS) != 0) {
        base_color *= in.v_color.rgb;
        alpha *= in.v_color.a;
    }
    if ((flags & FLAG_MAP_ALBEDO) != 0) {
        float4 alb = u_albedo_map.sample(s_albedo, uv);
        base_color *= alb.rgb;
        alpha *= alb.a;
    }
    alpha = clamp(alpha, 0.0, 1.0);
    if (mask && alpha < M[21]) {
        discard_fragment();
    }
    float out_alpha = (blend && !mask) ? alpha : 1.0;

    float2 pixel_coord = float2(in.position.x, U.u_viewport_t.y - in.position.y);
    if (is_unlit) {
        float3 linear_color = apply_fog(U, base_color, world_pos);
        return float4(U.u_linear_out.x > 0.5 ? linear_color : finalize_lit(linear_color, pixel_coord), out_alpha);
    }

    float metallic = clamp(I.u_material_t.x, 0.0, 1.0);
    float rough = clamp(I.u_material_t.y, ROUGH_MIN, 1.0);
    if ((flags & FLAG_MAP_METAL_ROUGH) != 0) {
        float4 mr = u_metal_rough_map.sample(s_mr, uv);
        metallic = clamp(I.u_material_t.x * mr.b, 0.0, 1.0);
        rough = clamp(I.u_material_t.y * mr.g, ROUGH_MIN, 1.0);
    }
    float ao = 1.0;
    if ((flags & FLAG_MAP_OCCLUSION) != 0) {
        ao = mix(1.0, u_occlusion_map.sample(s_occ, uv).r, M[23]);
    }
    if ((flags & FLAG_MAP_NORMAL) != 0 && u_mat_kind == 0) {
        float3 nt = u_normal_map.sample(s_nrm, uv).xyz * 2.0 - 1.0;
        nt.xy *= M[22];
        float3 traw = in.v_tangent_world;
        float3 T = traw - N * dot(N, traw);
        float tl = length(T);
        if (tl > 1e-6) {
            T = T / tl;
        } else {
            T = normalize(cross(N, abs(N.y) < 0.999 ? float3(0.0, 1.0, 0.0) : float3(1.0, 0.0, 0.0)));
        }
        float3 B = cross(N, T) * in.v_tangent_sign;
        N = normalize(T * nt.x + B * nt.y + N * nt.z);
    }

    float alpha_ggx = rough * rough;
    float3 emissive_term = float3(0.0);
    eval_material_kind(U, I, u_mat_kind, world_pos, N, V, base_color, emissive_term);
    if (u_mat_kind == 0 && (flags & FLAG_MAP_EMISSIVE) != 0) {
        emissive_term = I.u_emissive_t.xyz * I.u_emissive_t.w * u_emissive_map.sample(s_emis, uv).rgb;
    }
    float cc = M[32];
    float ccr = M[33];
    float sheen = M[34];
    float sheen_rough = M[35];
    float3 sheen_color = float3(M[36], M[37], M[38]);
    float3 specular_color = float3(M[47], M[48], M[49]);
    float f0d = pow((M[45] - 1.0) / (M[45] + 1.0), 2.0) * M[46];
    float3 f0 = mix(float3(f0d) * specular_color, base_color, float3(metallic));

    float aniso = M[43];
    float3 Tan = float3(0.0);
    float3 Ban = float3(0.0);
    if (aniso > 0.0) {
        float3 traw = in.v_tangent_world;
        float3 T0 = traw - N * dot(N, traw);
        float tl = length(T0);
        if (tl > 1e-6) {
            T0 = T0 / tl;
        } else {
            T0 = normalize(cross(N, abs(N.y) < 0.999 ? float3(0.0, 1.0, 0.0) : float3(1.0, 0.0, 0.0)));
        }
        float3 B0 = cross(N, T0) * in.v_tangent_sign;
        float ca = cos(M[44]);
        float sa = sin(M[44]);
        Tan = ca * T0 + sa * B0;
        Ban = -sa * T0 + ca * B0;
    }

    float irid = M[39];
    float irid_ior = M[40];
    float irid_thick = M[42];

    float3 direct = float3(0.0);
    int u_dir_count = int(U.u_dir_count_t.x);
    for (int i = 0; i < 4; i++) {
        if (i >= u_dir_count) {
            break;
        }
        float3 L = U.u_dir_direction_t[i].xyz;
        float ndl = clamp(dot(N, L), 0.0, 1.0);
        if (ndl > 0.0) {
            float3 H = half_vector(L, V, N);
            int slot = int(U.u_dir_direction_t[i].w) - 1;
            float shadow = eval_shadow(U, slot, world_pos, N, m0, m1, m2, m3, v0, v1, v2, v3);
            float3 radiance = U.u_dir_color_t[i].xyz * U.u_dir_color_t[i].w * shadow;
            direct += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha_ggx, cc, ccr, sheen, sheen_rough, sheen_color, aniso, Tan, Ban, irid, irid_ior, irid_thick) * radiance;
        }
    }
    direct += eval_point_lights(U, N, V, world_pos, f0, base_color, metallic, rough, alpha_ggx, cc, ccr, sheen, sheen_rough, sheen_color, aniso, Tan, Ban, irid, irid_ior, irid_thick, m0, m1, m2, m3);
    direct += eval_spot_lights(U, N, V, world_pos, f0, base_color, metallic, rough, alpha_ggx, cc, ccr, sheen, sheen_rough, sheen_color, aniso, Tan, Ban, irid, irid_ior, irid_thick, m0, m1, m2, m3, v0, v1, v2, v3);
    float3 ambient;
    if (int(U.u_env_t.x) > 0) {
        ambient = eval_ibl(U, N, V, f0, base_color, metallic, rough, u_env_map, u_brdf_lut);
    } else if (int(U.u_probe_active_t.x) > 0) {
        ambient = eval_probe(U, N, V, f0, base_color, metallic, rough);
    } else {
        ambient = eval_ambient(U, N, V, f0, base_color, metallic, rough);
    }
    ambient *= ao;
    ambient += eval_hemi_lights(U, N, V, f0, base_color, metallic, rough);
    float3 linear_color = apply_fog(U, direct + ambient + emissive_term, world_pos);
    float transmission = M[51];
    if (transmission > 0.0) {
        float3 vright = normalize(cross(float3(0.0, 1.0, 0.0), V));
        float3 vup = cross(V, vright);
        float2 Nv = float2(dot(N, vright), dot(N, vup));
        float2 res = U.u_viewport_t.xy;
        float2 screen_uv = pixel_coord / res;
        float thickness = M[52];
        float2 refr = Nv * thickness * 0.05;
        float ds = M[50] * 0.5;
        constexpr sampler sc_sampler(coord::normalized, filter::linear, address::clamp_to_edge);
        float3 scene;
        scene.r = u_scene_color.sample(sc_sampler, clamp(screen_uv + refr * (1.0 + ds), float2(0.0), float2(1.0))).r;
        scene.g = u_scene_color.sample(sc_sampler, clamp(screen_uv + refr, float2(0.0), float2(1.0))).g;
        scene.b = u_scene_color.sample(sc_sampler, clamp(screen_uv + refr * (1.0 - ds), float2(0.0), float2(1.0))).b;
        float3 att_color = float3(M[54], M[55], M[56]);
        float3 sigma = (float3(1.0) - att_color) / max(M[53], 1e-4);
        float3 transmitted = scene * exp(-sigma * thickness);
        linear_color = mix(linear_color, transmitted, transmission);
    }
    return float4(U.u_linear_out.x > 0.5 ? linear_color : finalize_lit(linear_color, pixel_coord), out_alpha);
}

// ---- 選択枠線 ----

vertex float4 line_vertex(LineVertexIn in [[stage_in]],
                          constant LineVertexUniforms &V [[buffer(1)]]) {
    return V.u_view_proj * float4(in.a_position, 1.0);
}

fragment float4 line_fragment(constant LineFragmentUniforms &F [[buffer(0)]]) {
    return float4(F.u_color.xyz, 1.0);
}
// ---- M3: インスタンス / スプライト / ポイント / ライン / ポスト ----

vertex MainVertexOut batch_vertex(MainVertexIn in [[stage_in]],
                                  constant MainVertexUniforms &V [[buffer(1)]],
                                  constant float4x4 *u_models [[buffer(2)]],
                                  uint iid [[instance_id]]) {
    float4x4 model = u_models[iid];
    float4 world = model * float4(in.a_position, 1.0);
    MainVertexOut out;
    out.v_world_pos = world.xyz;
    out.v_normal_world = normalize(float3x3(model[0].xyz, model[1].xyz, model[2].xyz) * in.a_normal);
    out.v_uv = in.a_uv;
    out.v_tangent_world = float3x3(model[0].xyz, model[1].xyz, model[2].xyz) * in.a_tangent.xyz;
    out.v_tangent_sign = in.a_tangent.w;
    out.v_color = in.a_color;
    out.position = V.u_view_proj * world;
    return out;
}

vertex ShadowVertexOut shadow_batch_vertex(MainVertexIn in [[stage_in]],
                                           constant ShadowVertexUniforms &V [[buffer(1)]],
                                           constant float4x4 *u_models [[buffer(2)]],
                                           uint iid [[instance_id]]) {
    float4x4 model = u_models[iid];
    ShadowVertexOut out;
    float2 uv_s = in.a_uv * V.u_uv_transform.zw;
    out.v_uv = float2(V.u_uv_rotation.x * uv_s.x + V.u_uv_rotation.y * uv_s.y,
                      V.u_uv_rotation.z * uv_s.x + V.u_uv_rotation.w * uv_s.y) + V.u_uv_transform.xy;
    out.position = V.u_light_view_proj * model * float4(in.a_position, 1.0);
    return out;
}

struct SpriteUniforms {
    float4x4 u_view_proj;
    float4 u_cam_right;
    float4 u_cam_up;
    float4 u_pos_size;   // xyz pos, w size
    float4 u_color;
    float u_rot;
    float u_has_map;
    float2 _pad;
};
static_assert(sizeof(SpriteUniforms) == 144, "SpriteUniforms size mismatch");

struct SpriteOut {
    float4 position [[position]];
    float2 v_uv;
};

vertex SpriteOut sprite_vertex(uint vid [[vertex_id]],
                               constant SpriteUniforms &U [[buffer(0)]]) {
    const float2 CORNERS[6] = {
        float2(-0.5, -0.5), float2(0.5, -0.5), float2(0.5, 0.5),
        float2(-0.5, -0.5), float2(0.5, 0.5), float2(-0.5, 0.5)
    };
    float2 c = CORNERS[vid];
    float cs = cos(U.u_rot);
    float sn = sin(U.u_rot);
    float2 r = float2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
    float3 world = U.u_pos_size.xyz + (U.u_cam_right.xyz * r.x + U.u_cam_up.xyz * r.y) * U.u_pos_size.w;
    SpriteOut out;
    out.v_uv = c + float2(0.5);
    out.position = U.u_view_proj * float4(world, 1.0);
    return out;
}

fragment float4 sprite_fragment(SpriteOut in [[stage_in]],
                                constant SpriteUniforms &U [[buffer(0)]],
                                texture2d<float> u_map [[texture(0)]]) {
    constexpr sampler s(coord::normalized, filter::linear, address::clamp_to_edge);
    float4 c = U.u_color;
    if (U.u_has_map > 0.5) {
        c *= u_map.sample(s, in.v_uv);
    }
    if (c.a <= 0.0) {
        discard_fragment();
    }
    return float4(c.rgb, c.a);
}

struct PointVertexIn {
    float3 a_position [[attribute(0)]];
    float a_size [[attribute(1)]];
    uint a_color [[attribute(2)]];
};

struct PointOut {
    float4 position [[position]];
    uint v_color [[flat]];
    float point_size [[point_size]];
};

struct PointUniforms {
    float4x4 u_view_proj;
    float4 u_camera_pos;
    float4 u_params;   // x: point_scale
};
static_assert(sizeof(PointUniforms) == 96, "PointUniforms size mismatch");

vertex PointOut point_vertex(PointVertexIn in [[stage_in]],
                             constant PointUniforms &U [[buffer(1)]]) {
    PointOut out;
    out.v_color = in.a_color;
    float dist = max(length(in.a_position - U.u_camera_pos.xyz), 0.001);
    out.point_size = clamp(in.a_size * U.u_params.x / dist, 1.0, 64.0);
    out.position = U.u_view_proj * float4(in.a_position, 1.0);
    return out;
}

fragment float4 point_fragment(PointOut in [[stage_in]],
                               float2 point_coord [[point_coord]]) {
    float4 c = float4(float(in.v_color & 255u), float((in.v_color >> 8u) & 255u), float((in.v_color >> 16u) & 255u), float((in.v_color >> 24u) & 255u)) / 255.0;
    float2 d = point_coord - float2(0.5);
    float r = length(d);
    if (r > 0.5) {
        discard_fragment();
    }
    float a = c.a * smoothstep(0.5, 0.35, r);
    if (a <= 0.0) {
        discard_fragment();
    }
    return float4(c.rgb, a);
}

struct Line2VertexIn {
    float3 a_position [[attribute(0)]];
    uint a_color [[attribute(1)]];
};

struct Line2Out {
    float4 position [[position]];
    uint v_color [[flat]];
};

vertex Line2Out line2_vertex(Line2VertexIn in [[stage_in]],
                             constant LineVertexUniforms &V [[buffer(1)]]) {
    Line2Out out;
    out.v_color = in.a_color;
    out.position = V.u_view_proj * float4(in.a_position, 1.0);
    return out;
}

fragment float4 line2_fragment(Line2Out in [[stage_in]]) {
    return float4(float3(float(in.v_color & 255u), float((in.v_color >> 8u) & 255u), float((in.v_color >> 16u) & 255u)) / 255.0, 1.0);
}

struct PostUniforms {
    float4 u_p0;
    float4 u_p1;
    float4 u_meta;   // x op, y mode, z texel_x, w texel_y
};
static_assert(sizeof(PostUniforms) == 48, "PostUniforms size mismatch");

vertex SkyVertexOut post_vertex(uint vid [[vertex_id]]) {
    const float2 FULLSCREEN_TRI[3] = {
        float2(-1.0, -1.0),
        float2(3.0, -1.0),
        float2(-1.0, 3.0),
    };
    float2 p = FULLSCREEN_TRI[vid];
    SkyVertexOut out;
    out.v_ndc = p;
    out.position = float4(p, 0.0, 1.0);
    return out;
}

struct BlurUniforms {
    float4 u_dir_texel;
    float4 u_layer;
};

fragment float4 blur_fragment(SkyVertexOut in [[stage_in]],
                              constant BlurUniforms &B [[buffer(0)]],
                              texture2d_array<float> u_moment_tex [[texture(0)]]) {
    constexpr sampler s(coord::normalized, filter::linear, address::clamp_to_edge);
    float2 uv = in.v_ndc * 0.5 + 0.5;
    float2 dir = B.u_dir_texel.xy;
    float2 texel = B.u_dir_texel.zw;
    uint layer = uint(B.u_layer.x);
    float w0 = 0.227027, w1 = 0.1945946, w2 = 0.1216216, w3 = 0.054054, w4 = 0.016216;
    float2 sum = u_moment_tex.sample(s, uv, layer).rg * w0;
    float2 o1 = dir * texel * 1.0, o2 = dir * texel * 2.0, o3 = dir * texel * 3.0, o4 = dir * texel * 4.0;
    sum += (u_moment_tex.sample(s, uv + o1, layer).rg + u_moment_tex.sample(s, uv - o1, layer).rg) * w1;
    sum += (u_moment_tex.sample(s, uv + o2, layer).rg + u_moment_tex.sample(s, uv - o2, layer).rg) * w2;
    sum += (u_moment_tex.sample(s, uv + o3, layer).rg + u_moment_tex.sample(s, uv - o3, layer).rg) * w3;
    sum += (u_moment_tex.sample(s, uv + o4, layer).rg + u_moment_tex.sample(s, uv - o4, layer).rg) * w4;
    return float4(sum, 0.0, 1.0);
}

static inline float3 agx_contrast(float3 x) {
    float3 x2 = x * x;
    float3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
static inline float3 agx_tonemap(float3 color) {
    const float3x3 inset = float3x3(
        float3(0.856627153315983, 0.137318972929847, 0.11189821299995),
        float3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
        float3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const float3x3 outset = float3x3(
        float3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
        float3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
        float3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    color = inset * color;
    color = max(color, float3(1e-10));
    color = log2(color);
    color = clamp(color, float3(-12.47), float3(4.026));
    color = (color + 12.47) / 16.496;
    color = agx_contrast(color);
    color = outset * color;
    return pow(max(color, float3(0.0)), float3(2.2));
}
static inline float3 neutral_tonemap(float3 color) {
    const float start = 0.76;
    const float desat = 0.15;
    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < start) return color;
    float d = 1.0 - start;
    float newPeak = 1.0 - d * d / (peak + d - start);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
    return mix(color, float3(newPeak), g);
}
static inline float3 post_tonemap(float3 c, int mode) {
    if (mode == 1) return c / (c + float3(1.0));
    if (mode == 2) return clamp(c, 0.0, 1.0);
    if (mode == 3) return c;
    if (mode == 4) return agx_tonemap(c);
    if (mode == 5) return neutral_tonemap(c);
    return aces_tonemap(c);
}

fragment float4 post_fragment(SkyVertexOut in [[stage_in]],
                              constant PostUniforms &U [[buffer(0)]],
                              texture2d<float> u_src [[texture(0)]],
                              texture2d<float> u_depth [[texture(1)]]) {
    constexpr sampler s(coord::normalized, filter::linear, address::clamp_to_edge);
    constexpr sampler ds(coord::normalized, filter::nearest, address::clamp_to_edge);
    // Metal のテクスチャ原点は左上なので Y を反転してサンプルする
    float2 uv = float2(in.v_ndc.x * 0.5 + 0.5, 0.5 - in.v_ndc.y * 0.5);
    float2 texel = U.u_meta.zw;
    int op = int(U.u_meta.x);
    int mode = int(U.u_meta.y);
    float3 c = u_src.sample(s, uv).rgb;
    if (op == 0) {
        c = post_tonemap(c * U.u_p0.x, mode);
        c = pow(c, float3(1.0 / max(U.u_p0.y, 0.01)));
        if (U.u_p0.z > 0.5) {
            float2 pc = float2(in.position.x, in.position.y);
            c += float3((dither_noise(pc) - 0.5) / 255.0);
        }
    } else if (op == 1) {
        float3 sum = float3(0.0);
        for (int i = -2; i <= 2; i++) {
            for (int j = -2; j <= 2; j++) {
                float3 sm = u_src.sample(s, uv + float2(float(i), float(j)) * texel * U.u_p0.z).rgb;
                float l = dot(sm, float3(0.2126, 0.7152, 0.0722));
                sum += sm * max(l - U.u_p0.x, 0.0);
            }
        }
        c += sum * (U.u_p0.y / 25.0);
    } else if (op == 2) {
        float3 nw = u_src.sample(s, uv + float2(-1.0, -1.0) * texel).rgb;
        float3 ne = u_src.sample(s, uv + float2(1.0, -1.0) * texel).rgb;
        float3 sw = u_src.sample(s, uv + float2(-1.0, 1.0) * texel).rgb;
        float3 se = u_src.sample(s, uv + float2(1.0, 1.0) * texel).rgb;
        float3 luma = float3(0.299, 0.587, 0.114);
        float lnw = dot(nw, luma), lne = dot(ne, luma), lsw = dot(sw, luma), lse = dot(se, luma), lm = dot(c, luma);
        float lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
        float lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
        float2 dir = float2(-((lnw + lne) - (lsw + lse)), ((lnw + lsw) - (lne + lse)));
        float reduce = max((lnw + lne + lsw + lse) * 0.03125, 0.0078125);
        float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
        dir = clamp(dir * rcp, float2(-8.0), float2(8.0)) * texel;
        float3 a = 0.5 * (u_src.sample(s, uv + dir * (1.0 / 3.0 - 0.5)).rgb + u_src.sample(s, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
        float3 b = a * 0.5 + 0.25 * (u_src.sample(s, uv + dir * -0.5).rgb + u_src.sample(s, uv + dir * 0.5).rgb);
        float lb = dot(b, luma);
        c = (lb < lmin || lb > lmax) ? a : b;
    } else if (op == 3) {
        float2 d = uv - float2(0.5);
        float v = smoothstep(U.u_p0.y, U.u_p0.y - max(U.u_p0.z, 0.001), length(d));
        c *= mix(1.0 - U.u_p0.x, 1.0, v);
    } else if (op == 4) {
        float near = U.u_p1.x;
        float far = U.u_p1.y;
        float fov = U.u_p0.w;
        float aspect = texel.y / texel.x;
        float radius = U.u_p0.x;
        float intensity = U.u_p0.y;
        float bias = U.u_p0.z;
        float d = u_depth.sample(ds, uv).r;
        float z;
        if (U.u_p1.z > 0.5) {
            z = near * far / (far - d * (far - near));
        } else {
            float ndc = 2.0 * d - 1.0;
            z = 2.0 * near * far / (far + near - ndc * (far - near));
        }
        float tanHalf = tan(fov * 0.5);
        float ao = 0.0;
        const int N = 12;
        for (int i = 0; i < N; i++) {
            float fi = float(i);
            float ang = fi * 2.399963;
            float rad = sqrt((fi + 0.5) / float(N));
            float2 off = float2(cos(ang), -sin(ang)) * rad * (radius / max(z, 0.1)) / tanHalf * 0.5;
            off.x /= aspect;
            float2 suv = clamp(uv + off, float2(0.0), float2(1.0));
            float sd = u_depth.sample(ds, suv).r;
            float sz;
            if (U.u_p1.z > 0.5) {
                sz = near * far / (far - sd * (far - near));
            } else {
                float sndc = 2.0 * sd - 1.0;
                sz = 2.0 * near * far / (far + near - sndc * (far - near));
            }
            float dz = z - sz;
            float rangeCheck = smoothstep(0.0, 1.0, radius / max(abs(dz), 1e-4));
            ao += (dz > bias ? 1.0 : 0.0) * rangeCheck;
        }
        ao = 1.0 - (ao / float(N)) * intensity;
        float fade = clamp(1.0 - z / (far * 0.3), 0.0, 1.0);
        ao = mix(1.0, ao, fade);
        c *= clamp(ao, 0.0, 1.0);
    } else if (op == 5) {
        float focus = U.u_p0.x;
        float aperture = U.u_p0.y;
        float maxCoC = U.u_p0.z;
        float near = U.u_p1.x;
        float far = U.u_p1.y;
        float d = u_depth.sample(ds, uv).r;
        float z;
        if (U.u_p1.z > 0.5) {
            z = near * far / (far - d * (far - near));
        } else {
            float ndc = 2.0 * d - 1.0;
            z = 2.0 * near * far / (far + near - ndc * (far - near));
        }
        float coc = clamp(abs(z - focus) * aperture, 0.0, maxCoC);
        const float2 poisson[12] = {
            float2(-0.326, -0.406), float2(-0.840, -0.074), float2(-0.696, 0.457),
            float2(-0.203, 0.621), float2(0.962, -0.195), float2(0.473, -0.480),
            float2(0.519, 0.767), float2(0.185, -0.893), float2(0.507, 0.064),
            float2(0.896, 0.412), float2(-0.322, -0.933), float2(-0.792, -0.598)};
        float3 sum = c;
        float w = 1.0;
        for (int i = 0; i < 12; i++) {
            float2 off = poisson[i] * coc * texel;
            sum += u_src.sample(s, clamp(uv + off, float2(0.0), float2(1.0))).rgb;
            w += 1.0;
        }
        c = sum / w;
    }
    return float4(c, 1.0);
}
