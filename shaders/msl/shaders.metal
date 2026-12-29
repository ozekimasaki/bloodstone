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

// ---- ユニフォーム構造（native/frame.h の同一名 C 構造体とバイト配置を一致させる） ----

struct MainVertexUniforms {
    float4x4 u_model;
    float4x4 u_view_proj;
    float3x3 u_normal_matrix;
};
static_assert(sizeof(MainVertexUniforms) == 176, "MainVertexUniforms size mismatch");

struct ShadowVertexUniforms {
    float4x4 u_model;
    float4x4 u_light_view_proj;
};
static_assert(sizeof(ShadowVertexUniforms) == 128, "ShadowVertexUniforms size mismatch");

struct LineVertexUniforms {
    float4x4 u_view_proj;
};
static_assert(sizeof(LineVertexUniforms) == 64, "LineVertexUniforms size mismatch");

struct LineFragmentUniforms {
    float4 u_color;
};
static_assert(sizeof(LineFragmentUniforms) == 16, "LineFragmentUniforms size mismatch");

struct SkyFragmentUniforms {
    float u_viewport_height;
    float _pad0;
    float _pad1;
    float _pad2;
};
static_assert(sizeof(SkyFragmentUniforms) == 16, "SkyFragmentUniforms size mismatch");

struct MainFrameUniforms {
    float4 u_camera_pos_t;           // xyz: カメラ位置
    float4 u_ambient_sky_t;          // xyz: 半球光スカイ色
    float4 u_ambient_ground_t;       // xyz: 半球光グラウンド色
    float4 u_ambient_intensity_t;    // x: 半球光強度
    float4 u_shadow_info_t;          // x: シャドウ数, y: 表示モード
    float4 u_shadow_texel_t[2];      // xy: テクセルサイズ, z: 法線バイアス, w: 深度バイアス
    float4 u_shadow_vp_t[2][4];      // [スロット][列]
    float4 u_dir_count_t;            // x: 平行光数
    float4 u_dir_direction_t[4];     // xyz: 向き（光源へ）, w: シャドウスロット + 1（0 = なし）
    float4 u_dir_color_t[4];         // xyz: 色, w: 強度
    float4 u_point_count_t;          // x: 点ライト数
    float4 u_point_pos_t[8];         // xyz: 位置
    float4 u_point_color_t[8];       // xyz: 色, w: 強度
    float4 u_point_range_t[8];       // x: 到達距離
    float4 u_spot_count_t;           // x: スポットライト数
    float4 u_spot_pos_t[8];          // xyz: 位置
    float4 u_spot_dir_t[8];          // xyz: 向き, w: シャドウスロット + 1（0 = なし）
    float4 u_spot_color_t[8];        // xyz: 色, w: 強度
    float4 u_spot_params_t[8];       // x: 到達距離, y: 内側コサイン, z: 外側コサイン
    float4 u_hemi_count_t;           // x: 半球ライト数
    float4 u_hemi_sky_t[2];          // xyz: スカイ色
    float4 u_hemi_ground_t[2];       // xyz: グラウンド色, w: 強度
    float4 u_viewport_t;             // xy: レンダーターゲットの画素サイズ
};
static_assert(sizeof(MainFrameUniforms) == 1408, "MainFrameUniforms size mismatch");

struct MainInstanceUniforms {
    float4 u_base_color_t;
    float4 u_emissive_t;             // xyz: 自己発光色, w: 強度
    float4 u_material_t;             // x: metallic, y: roughness, z: マテリアル種別, w: 時間
    float4 u_params_t;
};
static_assert(sizeof(MainInstanceUniforms) == 64, "MainInstanceUniforms size mismatch");

// ---- 頂点入力 ----

struct MainVertexIn {
    float3 a_position [[attribute(0)]];
    float3 a_normal [[attribute(1)]];
    float2 a_uv [[attribute(2)]];
};

struct LineVertexIn {
    float3 a_position [[attribute(0)]];
};

struct SkyVertexOut {
    float4 position [[position]];
    float2 v_ndc;
};

struct MainVertexOut {
    float4 position [[position]];
    float3 v_world_pos;
    float3 v_normal_world;
    float2 v_uv;
};

struct MainFragmentIn {
    float4 position [[position]];
    float3 v_world_pos;
    float3 v_normal_world;
    float2 v_uv;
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

static inline float3 sky_linear(float2 ndc) {
    float2 uv = float2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    float t = clamp(uv.y, 0.0, 1.0);
    float3 grad = mix(float3(0.020, 0.028, 0.055), float3(0.004, 0.006, 0.012), float3(t));
    float2 d = (uv - float2(0.5, 0.38)) * float2(1.6, 1.0);
    float glow_t = clamp(1.0 - length(d) / 0.7, 0.0, 1.0);
    float3 glow = float3(0.025, 0.055, 0.075) * pow(glow_t, 2.0);
    return grad + glow;
}

fragment float4 sky_fragment(SkyVertexOut in [[stage_in]],
                             constant SkyFragmentUniforms &F [[buffer(0)]]) {
    float3 linear_color = sky_linear(in.v_ndc);
    float2 pixel_coord = float2(in.position.x, F.u_viewport_height - in.position.y);
    return float4(finalize_lit(linear_color, pixel_coord), 1.0);
}

// ---- シャドウ（深度のみ） ----

vertex float4 shadow_vertex(MainVertexIn in [[stage_in]],
                            constant ShadowVertexUniforms &V [[buffer(1)]]) {
    return V.u_light_view_proj * V.u_model * float4(in.a_position, 1.0);
}

// ---- メイン ----

vertex MainVertexOut main_vertex(MainVertexIn in [[stage_in]],
                                 constant MainVertexUniforms &V [[buffer(1)]]) {
    float4 world = V.u_model * float4(in.a_position, 1.0);
    MainVertexOut out;
    out.v_world_pos = world.xyz;
    out.v_normal_world = normalize(V.u_normal_matrix * in.a_normal);
    out.v_uv = in.a_uv;
    out.position = V.u_view_proj * world;
    return out;
}

static inline float eval_shadow(constant MainFrameUniforms &U, int slot, float3 world_pos, float3 N,
                                depth2d<float> u_shadow_map0, depth2d<float> u_shadow_map1) {
    int u_shadow_count = int(U.u_shadow_info_t.x);
    if (slot < 0 || slot >= u_shadow_count || slot >= 2) {
        return 1.0;
    }
    float4x4 u_shadow_view_proj;
    if (slot == 0) {
        u_shadow_view_proj = float4x4(U.u_shadow_vp_t[0][0], U.u_shadow_vp_t[0][1], U.u_shadow_vp_t[0][2], U.u_shadow_vp_t[0][3]);
    } else {
        u_shadow_view_proj = float4x4(U.u_shadow_vp_t[1][0], U.u_shadow_vp_t[1][1], U.u_shadow_vp_t[1][2], U.u_shadow_vp_t[1][3]);
    }
    float4 u_shadow_texel = U.u_shadow_texel_t[slot];
    float4 sp = u_shadow_view_proj * float4(world_pos + N * u_shadow_texel.z, 1.0);
    float2 uv = sp.xy / sp.w * 0.5 + 0.5;
    float z = sp.z / sp.w;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || z < 0.0 || z > 1.0) {
        return 1.0;
    }
    constexpr sampler u_shadow_sampler(coord::normalized, filter::nearest, address::clamp_to_edge);
    float sum = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            float2 sample_uv = float2(uv.x, 1.0 - uv.y) + float2(float(dx), float(dy)) * u_shadow_texel.xy;
            float stored = slot == 0 ? u_shadow_map0.sample(u_shadow_sampler, sample_uv)
                                     : u_shadow_map1.sample(u_shadow_sampler, sample_uv);
            sum += (stored + u_shadow_texel.w < z) ? 0.0 : 1.0;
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

static inline float3 eval_brdf(float3 N, float3 V, float3 L, float3 H, float ndl, float3 f0, float3 base_color, float metallic, float rough, float alpha) {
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
    float3 spec = d * g * f / (4.0 * ndl * ndv + SPEC_DENOM_EPS);
    float3 diff = (float3(1.0) - f) * (1.0 - metallic) * base_color / PI;
    return (spec + diff) * ndl;
}

static inline float3 eval_point_lights(constant MainFrameUniforms &U, float3 N, float3 V, float3 world_pos, float3 f0, float3 base_color, float metallic, float rough, float alpha) {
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
        float3 radiance = U.u_point_color_t[i].xyz * U.u_point_color_t[i].w * atten;
        sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha) * radiance;
    }
    return sum;
}

static inline float3 eval_spot_lights(constant MainFrameUniforms &U, float3 N, float3 V, float3 world_pos, float3 f0, float3 base_color, float metallic, float rough, float alpha,
                                      depth2d<float> u_shadow_map0, depth2d<float> u_shadow_map1) {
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
        float shadow = eval_shadow(U, slot, world_pos, N, u_shadow_map0, u_shadow_map1);
        float3 radiance = U.u_spot_color_t[i].xyz * U.u_spot_color_t[i].w * atten * cone * shadow;
        sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha) * radiance;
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
                              depth2d<float> u_shadow_map0 [[texture(0)]],
                              depth2d<float> u_shadow_map1 [[texture(1)]]) {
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
            s0 = eval_shadow(U, 0, world_pos, N, u_shadow_map0, u_shadow_map1);
        }
        return float4(float3(s0), 1.0);
    }

    float metallic = clamp(I.u_material_t.x, 0.0, 1.0);
    float rough = clamp(I.u_material_t.y, ROUGH_MIN, 1.0);
    float alpha = rough * rough;
    float3 base_color = I.u_base_color_t.rgb;
    float3 emissive_term = float3(0.0);
    eval_material_kind(U, I, int(I.u_material_t.z), world_pos, N, V, base_color, emissive_term);
    float3 f0 = mix(float3(F0_DIELECTRIC), base_color, float3(metallic));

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
            float shadow = eval_shadow(U, slot, world_pos, N, u_shadow_map0, u_shadow_map1);
            float3 radiance = U.u_dir_color_t[i].xyz * U.u_dir_color_t[i].w * shadow;
            direct += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha) * radiance;
        }
    }
    direct += eval_point_lights(U, N, V, world_pos, f0, base_color, metallic, rough, alpha);
    direct += eval_spot_lights(U, N, V, world_pos, f0, base_color, metallic, rough, alpha, u_shadow_map0, u_shadow_map1);
    float3 ambient = eval_ambient(U, N, V, f0, base_color, metallic, rough);
    ambient += eval_hemi_lights(U, N, V, f0, base_color, metallic, rough);
    float3 linear_color = direct + ambient + emissive_term;
    float2 pixel_coord = float2(in.position.x, U.u_viewport_t.y - in.position.y);
    return float4(finalize_lit(linear_color, pixel_coord), 1.0);
}

// ---- 選択枠線 ----

vertex float4 line_vertex(LineVertexIn in [[stage_in]],
                          constant LineVertexUniforms &V [[buffer(1)]]) {
    return V.u_view_proj * float4(in.a_position, 1.0);
}

fragment float4 line_fragment(constant LineFragmentUniforms &F [[buffer(0)]]) {
    return float4(F.u_color.xyz, 1.0);
}
