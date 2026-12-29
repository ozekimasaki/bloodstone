#ifndef BLOODSTONE_NATIVE_FRAME_H
#define BLOODSTONE_NATIVE_FRAME_H

#include <stddef.h>
#include <stdint.h>
#include <simd/simd.h>

// フレームパケットのオフセット（docs/SPEC.md 6.5）
enum {
    BS_FRAME_HDR_WORDS = 80,
    BS_FRAME_LIGHT_OFFSET = 80,
    BS_FRAME_LIGHT_STRIDE = 16,
    BS_FRAME_MAX_LIGHTS = 9,
    BS_FRAME_INSTANCE_OFFSET = 224,
    BS_FRAME_INSTANCE_STRIDE = 32,
    BS_FRAME_MAX_INSTANCES = 256,
    BS_FRAME_MAX_WORDS = 8416,
    BS_SHADOW_SIZE = 2048,
};

// ヘッダの語番号（SPEC 6.5.1）
enum {
    BS_HDR_VERSION = 0,
    BS_HDR_INSTANCE_COUNT = 1,
    BS_HDR_LIGHT_COUNT = 2,
    BS_HDR_SHADOW_LIGHT_INDEX = 3,
    BS_HDR_WIDTH = 4,
    BS_HDR_HEIGHT = 5,
    BS_HDR_TIME = 6,
    BS_HDR_VIEW_MODE = 7,
    BS_HDR_CAMERA_POS = 8,
    BS_HDR_AMBIENT_SKY = 11,
    BS_HDR_AMBIENT_GROUND = 14,
    BS_HDR_AMBIENT_INTENSITY = 17,
    BS_HDR_VIEW_PROJ = 32,
    BS_HDR_SHADOW_VIEW_PROJ = 48,
    BS_HDR_SHADOW_TEXEL_X = 64,
    BS_HDR_SHADOW_TEXEL_Y = 65,
    BS_HDR_SHADOW_NORMAL_BIAS = 66,
    BS_HDR_SHADOW_DEPTH_BIAS = 67,
};

// ライトの相対語番号（SPEC 6.5.2）
enum {
    BS_LIGHT_KIND = 0,
    BS_LIGHT_VEC = 1,
    BS_LIGHT_COLOR = 4,
    BS_LIGHT_INTENSITY = 7,
    BS_LIGHT_RANGE = 8,
    BS_LIGHT_CASTS_SHADOW = 9,
};

// インスタンスの相対語番号（SPEC 6.5.3）
enum {
    BS_INST_MODEL = 0,
    BS_INST_BASE_COLOR = 16,
    BS_INST_METALLIC = 20,
    BS_INST_ROUGHNESS = 21,
    BS_INST_EMISSIVE = 22,
    BS_INST_EMISSIVE_STRENGTH = 25,
    BS_INST_MAT_KIND = 26,
    BS_INST_MESH = 27,
    BS_INST_PARAMS = 28,
};

// ユニフォーム構造体。shaders/msl/shaders.metal の同名構造体とバイト配置を一致させる。
// メインのフラグメントユニフォームは全メンバーを float4 にして配置を自明にしている。

typedef struct {
    simd_float4x4 u_model;
    simd_float4x4 u_view_proj;
    simd_float3x3 u_normal_matrix;
} MainVertexUniforms;

typedef struct {
    simd_float4x4 u_model;
    simd_float4x4 u_light_view_proj;
} ShadowVertexUniforms;

typedef struct {
    simd_float4x4 u_view_proj;
} LineVertexUniforms;

typedef struct {
    simd_float4 u_color;
} LineFragmentUniforms;

typedef struct {
    float u_viewport_height;
    float pad0;
    float pad1;
    float pad2;
} SkyFragmentUniforms;

typedef struct {
    simd_float4 u_camera_pos_t;        // xyz: カメラ位置
    simd_float4 u_ambient_sky_t;       // xyz: 半球光スカイ色
    simd_float4 u_ambient_ground_t;    // xyz: 半球光グラウンド色
    simd_float4 u_ambient_intensity_t; // x: 半球光強度
    simd_float4 u_shadow_texel_t;      // xy: テクセルサイズ, z: 法線バイアス, w: 深度バイアス
    simd_float4 u_shadow_params_t;     // x: シャドウライト番号, y: 平行光シャドウ, z: 平行光あり, w: 表示モード
    simd_float4 u_dir_direction_t;     // xyz: 平行光の向き（光源へ）
    simd_float4 u_dir_color_t;         // xyz: 色, w: 強度
    simd_float4 u_point_count_t;       // x: 点ライト数
    simd_float4 u_point_pos_t[8];      // xyz: 位置
    simd_float4 u_point_color_t[8];    // xyz: 色, w: 強度
    simd_float4 u_point_range_t[8];    // x: 到達距離
    simd_float4 u_shadow_view_proj_t[4]; // 列
    simd_float4 u_viewport_t;          // xy: レンダーターゲットの画素サイズ
} MainFrameUniforms;

typedef struct {
    simd_float4 u_base_color_t;
    simd_float4 u_emissive_t;          // xyz: 自己発光色, w: 強度
    simd_float4 u_material_t;          // x: metallic, y: roughness, z: マテリアル種別, w: 時間
    simd_float4 u_params_t;
} MainInstanceUniforms;

_Static_assert(sizeof(MainVertexUniforms) == 176, "MainVertexUniforms size mismatch");
_Static_assert(sizeof(ShadowVertexUniforms) == 128, "ShadowVertexUniforms size mismatch");
_Static_assert(sizeof(LineVertexUniforms) == 64, "LineVertexUniforms size mismatch");
_Static_assert(sizeof(LineFragmentUniforms) == 16, "LineFragmentUniforms size mismatch");
_Static_assert(sizeof(SkyFragmentUniforms) == 16, "SkyFragmentUniforms size mismatch");
_Static_assert(sizeof(MainFrameUniforms) == 608, "MainFrameUniforms size mismatch");
_Static_assert(sizeof(MainInstanceUniforms) == 64, "MainInstanceUniforms size mismatch");

static inline simd_float4x4 bs_mat4_from_cols(const float *m) {
    simd_float4x4 r;
    r.columns[0] = simd_make_float4(m[0], m[1], m[2], m[3]);
    r.columns[1] = simd_make_float4(m[4], m[5], m[6], m[7]);
    r.columns[2] = simd_make_float4(m[8], m[9], m[10], m[11]);
    r.columns[3] = simd_make_float4(m[12], m[13], m[14], m[15]);
    return r;
}

// web/gl.js の trsToModel と同じ列優先のモデル行列を作る。
static inline simd_float4x4 bs_model_from_trs(const float *pos, const float *quat, const float *scale) {
    float x = quat[0], y = quat[1], z = quat[2], w = quat[3];
    float len = sqrtf(x * x + y * y + z * z + w * w);
    if (len > 1e-8f) {
        x /= len; y /= len; z /= len; w /= len;
    } else {
        x = 0; y = 0; z = 0; w = 1;
    }
    float xx = x * x, yy = y * y, zz = z * z;
    float xy = x * y, xz = x * z, yz = y * z;
    float wx = w * x, wy = w * y, wz = w * z;
    float r00 = 1 - 2 * (yy + zz), r01 = 2 * (xy - wz), r02 = 2 * (xz + wy);
    float r10 = 2 * (xy + wz), r11 = 1 - 2 * (xx + zz), r12 = 2 * (yz - wx);
    float r20 = 2 * (xz - wy), r21 = 2 * (yz + wx), r22 = 1 - 2 * (xx + yy);
    float m[16];
    m[0] = r00 * scale[0]; m[1] = r10 * scale[0]; m[2] = r20 * scale[0]; m[3] = 0;
    m[4] = r01 * scale[1]; m[5] = r11 * scale[1]; m[6] = r21 * scale[1]; m[7] = 0;
    m[8] = r02 * scale[2]; m[9] = r12 * scale[2]; m[10] = r22 * scale[2]; m[11] = 0;
    m[12] = pos[0]; m[13] = pos[1]; m[14] = pos[2]; m[15] = 1;
    return bs_mat4_from_cols(m);
}

// web/gl.js の normalFromModel と同じ逆転置 3×3 を作る（列が u1, u2, u3 / det）。
static inline simd_float3x3 bs_normal_from_model(const float *m) {
    float c0x = m[0], c0y = m[1], c0z = m[2];
    float c1x = m[4], c1y = m[5], c1z = m[6];
    float c2x = m[8], c2y = m[9], c2z = m[10];
    float u1x = c1y * c2z - c1z * c2y;
    float u1y = c1z * c2x - c1x * c2z;
    float u1z = c1x * c2y - c1y * c2x;
    float det = c0x * u1x + c0y * u1y + c0z * u1z;
    simd_float3x3 r;
    if (fabsf(det) < 1e-12f) {
        r.columns[0] = simd_make_float3(1, 0, 0);
        r.columns[1] = simd_make_float3(0, 1, 0);
        r.columns[2] = simd_make_float3(0, 0, 1);
        return r;
    }
    float inv = 1.0f / det;
    float u2x = c2y * c0z - c2z * c0y;
    float u2y = c2z * c0x - c2x * c0z;
    float u2z = c2x * c0y - c2y * c0x;
    float u3x = c0y * c1z - c0z * c1y;
    float u3y = c0z * c1x - c0x * c1z;
    float u3z = c0x * c1y - c0y * c1x;
    r.columns[0] = simd_make_float3(u1x * inv, u1y * inv, u1z * inv);
    r.columns[1] = simd_make_float3(u2x * inv, u2y * inv, u2z * inv);
    r.columns[2] = simd_make_float3(u3x * inv, u3y * inv, u3z * inv);
    return r;
}

static inline simd_float3x3 bs_make_float3x3(float m00, float m01, float m02,
                                            float m10, float m11, float m12,
                                            float m20, float m21, float m22) {
    simd_float3x3 r;
    r.columns[0] = simd_make_float3(m00, m10, m20);
    r.columns[1] = simd_make_float3(m01, m11, m21);
    r.columns[2] = simd_make_float3(m02, m12, m22);
    return r;
}

#endif
