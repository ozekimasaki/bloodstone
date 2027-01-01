#ifndef BLOODSTONE_NATIVE_FRAME_H
#define BLOODSTONE_NATIVE_FRAME_H

#include <stddef.h>
#include <stdint.h>
#include <simd/simd.h>

// フレームパケット v5 のオフセット（docs/SPEC.md 6.5）
enum {
    BS_FRAME_VERSION = 6,
    BS_FRAME_HDR_WORDS = 128,
    BS_FRAME_LIGHT_OFFSET = 128,
    BS_FRAME_LIGHT_STRIDE = 24,
    BS_FRAME_MAX_LIGHTS = 32,
    BS_FRAME_MATERIAL_OFFSET = 896,
    BS_FRAME_MATERIAL_STRIDE = 64,
    BS_FRAME_MAX_MATERIALS = 256,
    BS_FRAME_INSTANCE_OFFSET = 17280,
    BS_FRAME_INSTANCE_STRIDE = 32,
    BS_FRAME_MAX_INSTANCES = 1024,
    BS_FRAME_SHADOW_OFFSET = 50048,
    BS_FRAME_SHADOW_STRIDE = 128,
    BS_FRAME_MAX_SHADOWS = 4,
    BS_FRAME_SECTION_COUNT = 16,
    BS_FRAME_MAX_WORDS = 409600,
    BS_SHADOW_SIZE = 2048,
    BS_POINT_SHADOW_SIZE = 1024,
    BS_SHADOW_FACES = 6,
    BS_CSM_FACES = 4,
};

// ヘッダの語番号（SPEC 6.5.1）
enum {
    BS_HDR_VERSION = 0,
    BS_HDR_INSTANCE_COUNT = 1,
    BS_HDR_LIGHT_COUNT = 2,
    BS_HDR_SHADOW_COUNT = 3,
    BS_HDR_WIDTH = 4,
    BS_HDR_HEIGHT = 5,
    BS_HDR_TIME = 6,
    BS_HDR_VIEW_MODE = 7,
    BS_HDR_CAMERA_POS = 8,
    BS_HDR_AMBIENT_SKY = 11,
    BS_HDR_AMBIENT_GROUND = 14,
    BS_HDR_AMBIENT_INTENSITY = 17,
    BS_HDR_FOG_COLOR = 18,
    BS_HDR_FOG_DENSITY = 21,
    BS_HDR_FOG_NEAR = 22,
    BS_HDR_FOG_FAR = 23,
    BS_HDR_BG_MODE = 25,
    BS_HDR_BG_COLOR = 26,
    BS_HDR_VIEW_PROJ = 32,
    BS_HDR_OPAQUE_COUNT = 80,
    BS_HDR_TRANSPARENT_COUNT = 81,
    BS_HDR_SHADOW_COUNT_MIRROR = 82,
    BS_HDR_EXPOSURE = 83,
    BS_HDR_ENV_MAP = 84,
    BS_HDR_FOG = 85,
    BS_HDR_BG_MODE_MIRROR = 86,
    BS_HDR_SECTION_TABLE = 96,
    BS_HDR_BATCH_OFFSET = 104,
    BS_HDR_BATCH_COUNT = 105,
    BS_HDR_BATCH_MATRIX_OFFSET = 106,
    BS_HDR_BATCH_MATRIX_COUNT = 107,
    BS_HDR_SPRITE_OFFSET = 108,
    BS_HDR_SPRITE_COUNT = 109,
    BS_HDR_POINT_OFFSET = 110,
    BS_HDR_POINT_COUNT = 111,
    BS_HDR_LINE_OFFSET = 112,
    BS_HDR_LINE_COUNT = 113,
    BS_HDR_RT_OFFSET = 114,
    BS_HDR_RT_COUNT = 115,
    BS_HDR_POST_OFFSET = 116,
    BS_HDR_POST_COUNT = 117,
    BS_HDR_CAMTARGET_OFFSET = 118,
    BS_HDR_CAMTARGET_COUNT = 119,
    BS_HDR_PROBE_OFFSET = 120,
    BS_HDR_PROBE_COUNT = 121,
};

enum {
    BS_FRAME_BATCH_OFFSET = 50560,
    BS_FRAME_BATCH_WORDS = 5,
    BS_FRAME_BATCH_MATRIX_OFFSET = 50896,
    BS_FRAME_SPRITE_OFFSET = 67280,
    BS_FRAME_SPRITE_WORDS = 10,
    BS_FRAME_POINT_OFFSET = 77520,
    BS_FRAME_POINT_WORDS = 5,
    BS_FRAME_LINE_OFFSET = 98000,
    BS_FRAME_LINE_WORDS = 4,
    BS_FRAME_RT_OFFSET = 130768,
    BS_FRAME_RT_WORDS = 8,
    BS_FRAME_POST_OFFSET = 130800,
    BS_FRAME_POST_WORDS = 8,
    BS_FRAME_CAMTARGET_OFFSET = 130864,
    BS_FRAME_CAMTARGET_WORDS = 2,
    BS_FRAME_PROBE_OFFSET = 130880,
    BS_FRAME_PROBE_WORDS = 28,
    BS_MAX_BATCHES = 64,
    BS_MAX_BATCH_INSTANCES = 16384,
    BS_MAX_SPRITES = 1024,
    BS_MAX_POINTS = 4096,
    BS_MAX_LINE_VERTS = 8192,
    BS_MAX_POST = 8,
    BS_MAX_RTS = 4,
};

// ヘッダのセクションテーブル（0/1 ライト, 2/3 マテリアル, 4/5 インスタンス, 6/7 シャドウ）
enum {
    BS_SEC_LIGHT_OFFSET = 0,
    BS_SEC_LIGHT_COUNT = 1,
    BS_SEC_MATERIAL_OFFSET = 2,
    BS_SEC_MATERIAL_COUNT = 3,
    BS_SEC_INSTANCE_OFFSET = 4,
    BS_SEC_INSTANCE_COUNT = 5,
    BS_SEC_SHADOW_OFFSET = 6,
    BS_SEC_SHADOW_COUNT = 7,
};

// ライト種別
enum {
    BS_LIGHT_KIND_DIR = 0,
    BS_LIGHT_KIND_POINT = 1,
    BS_LIGHT_KIND_SPOT = 2,
    BS_LIGHT_KIND_HEMI = 3,
};

// ライトの相対語番号（SPEC 6.5.2）
enum {
    BS_LIGHT_KIND = 0,
    BS_LIGHT_SHADOW_FLAG = 1,
    BS_LIGHT_LAYER = 2,
    BS_LIGHT_POS = 3,
    BS_LIGHT_DIR = 6,
    BS_LIGHT_COLOR = 9,
    BS_LIGHT_INTENSITY = 12,
    BS_LIGHT_RANGE = 13,
    BS_LIGHT_INNER_COS = 14,
    BS_LIGHT_OUTER_COS = 15,
    BS_LIGHT_SHADOW_SLOT = 16,
};

// マテリアル表の相対語番号（SPEC 6.5.3）
enum {
    BS_MAT_KIND = 0,
    BS_MAT_BASE_COLOR = 1,
    BS_MAT_METALLIC = 5,
    BS_MAT_ROUGHNESS = 6,
    BS_MAT_EMISSIVE = 7,
    BS_MAT_EMISSIVE_STRENGTH = 10,
    BS_MAT_PARAMS = 11,
    BS_MAT_FLAGS = 15,
    BS_MAT_MAP_ALBEDO = 16,
    BS_MAT_MAP_METAL_ROUGH = 17,
    BS_MAT_MAP_NORMAL = 18,
    BS_MAT_MAP_OCCLUSION = 19,
    BS_MAT_MAP_EMISSIVE = 20,
    BS_MAT_ALPHA_CUTOFF = 21,
    BS_MAT_NORMAL_SCALE = 22,
    BS_MAT_OCCLUSION_STRENGTH = 23,
    BS_MAT_UV_TRANSFORM = 24,
};

// マテリアルフラグ（SPEC 6.5.3）
enum {
    BS_MAT_FLAG_ALPHA_MASK = 1,
    BS_MAT_FLAG_ALPHA_BLEND = 2,
    BS_MAT_FLAG_CULL_BACK = 4,
    BS_MAT_FLAG_VERTEX_COLORS = 8,
    BS_MAT_FLAG_MAP_ALBEDO = 16,
    BS_MAT_FLAG_MAP_METAL_ROUGH = 32,
    BS_MAT_FLAG_MAP_NORMAL = 64,
    BS_MAT_FLAG_MAP_OCCLUSION = 128,
    BS_MAT_FLAG_MAP_EMISSIVE = 256,
    BS_MAT_FLAG_UNLIT = 512,
};

// インスタンスの相対語番号（SPEC 6.5.4）
enum {
    BS_INST_MODEL = 0,
    BS_INST_MATERIAL = 16,
    BS_INST_MESH = 17,
    BS_INST_LAYER = 18,
    BS_INST_CAST_SHADOW = 19,
    BS_INST_SHADOW_MESH = 20,
    BS_INST_SKIN = 21,
    BS_INST_ENTITY = 22,
    BS_INST_MORPH_MESH = 23,
};

// シャドウの相対語番号（SPEC 6.5.5）
enum {
    BS_SHADOW_LIGHT_INDEX = 0,
    BS_SHADOW_TEXEL_X = 1,
    BS_SHADOW_TEXEL_Y = 2,
    BS_SHADOW_NORMAL_BIAS = 3,
    BS_SHADOW_DEPTH_BIAS = 4,
    BS_SHADOW_TYPE = 5,
    BS_SHADOW_FACE_COUNT = 6,
    BS_SHADOW_VIEW_PROJ = 8,
    BS_SHADOW_POS_X = 104,
    BS_SHADOW_POS_Y = 105,
    BS_SHADOW_POS_Z = 106,
    BS_SHADOW_RANGE = 107,
};

// ユニフォーム構造体。shaders/msl/shaders.metal の同名構造体とバイト配置を一致させる。
// メインのフレームユニフォームは全メンバーを float4 にして配置を自明にしている。

typedef struct {
    simd_float4x4 u_model;
    simd_float4x4 u_view_proj;
    simd_float3x3 u_normal_matrix;
    int32_t u_skin;
    int32_t u_morph_count;
    float u_morph_weights[8];
} MainVertexUniforms;

typedef struct {
    simd_float4x4 u_model;
    simd_float4x4 u_light_view_proj;
    simd_float4 u_uv_transform;
    simd_float4 u_uv_rotation;
    int32_t u_skin;
    int32_t u_morph_count;
    float u_morph_weights[8];
} ShadowVertexUniforms;

typedef struct {
    simd_float4 u_mask_t;
} ShadowFragmentUniforms;

typedef struct {
    simd_float4x4 u_view_proj;
    simd_float4 u_cam_right;
    simd_float4 u_cam_up;
    simd_float4 u_pos_size;
    simd_float4 u_color;
    float u_rot;
    float u_has_map;
    float pad0;
    float pad1;
} SpriteUniforms;

typedef struct {
    simd_float4x4 u_view_proj;
    simd_float4 u_camera_pos;
    simd_float4 u_params;
} PointUniforms;

typedef struct {
    simd_float4 u_p0;
    simd_float4 u_p1;
    simd_float4 u_meta;
} PostUniforms;

typedef struct {
    simd_float4x4 u_view_proj;
} LineVertexUniforms;

typedef struct {
    simd_float4 u_color;
} LineFragmentUniforms;

typedef struct {
    simd_float4 u_viewport_t;
    simd_float4 u_linear_out;
    simd_float4 u_bg_t;
    simd_float4 u_bg_color_t;
    simd_float4 u_cam_forward_t;
    simd_float4 u_fog_t;
    simd_float4 u_fog_color_t;
} SkyFragmentUniforms;

typedef struct {
    simd_float4 u_camera_pos_t;           // xyz: カメラ位置
    simd_float4 u_ambient_sky_t;          // xyz: 半球光スカイ色
    simd_float4 u_ambient_ground_t;       // xyz: 半球光グラウンド色
    simd_float4 u_ambient_intensity_t;    // x: 半球光強度
    simd_float4 u_shadow_info_t;          // x: シャドウ数, y: 表示モード
    simd_float4 u_shadow_texel_t[4];      // xy: テクセルサイズ, z: 法線バイアス, w: 深度バイアス
    simd_float4 u_shadow_vp_t[4][6][4];   // [スロット][face][列]
    simd_float4 u_shadow_meta_t[4];       // x: タイプ(0 単面/1 point/2 CSM), yzw: 光源位置
    simd_float4 u_csm_splits_t;           // 4 カスケードの far 分割距離
    simd_float4 u_csm_cam_fwd_t;          // xyz: カメラ前方
    simd_float4 u_dir_count_t;            // x: 平行光数
    simd_float4 u_dir_direction_t[4];     // xyz: 向き（光源へ）, w: シャドウスロット + 1（0 = なし）
    simd_float4 u_dir_color_t[4];         // xyz: 色, w: 強度
    simd_float4 u_point_count_t;          // x: 点ライト数
    simd_float4 u_point_pos_t[8];         // xyz: 位置
    simd_float4 u_point_color_t[8];       // xyz: 色, w: 強度
    simd_float4 u_point_range_t[8];       // x: 到達距離, y: シャドウスロット + 1（0 = なし）
    simd_float4 u_spot_count_t;           // x: スポットライト数
    simd_float4 u_spot_pos_t[8];          // xyz: 位置
    simd_float4 u_spot_dir_t[8];          // xyz: 向き, w: シャドウスロット + 1（0 = なし）
    simd_float4 u_spot_color_t[8];        // xyz: 色, w: 強度
    simd_float4 u_spot_params_t[8];       // x: 到達距離, y: 内側コサイン, z: 外側コサイン
    simd_float4 u_hemi_count_t;           // x: 半球ライト数
    simd_float4 u_hemi_sky_t[2];          // xyz: スカイ色
    simd_float4 u_hemi_ground_t[2];       // xyz: グラウンド色, w: 強度
    simd_float4 u_viewport_t;             // xy: レンダーターゲットの画素サイズ
    simd_float4 u_linear_out;             // x: 1 = リニア出力（ポスト前）
    simd_float4 u_fog_t;                  // x: fog モード, y: 密度, z: near, w: far
    simd_float4 u_fog_color_t;            // xyz: fog 色（リニア）
    simd_float4 u_env_t;                  // x: env アクティブ（0 なし / 1 / 2）
    simd_float4 u_probe_sh_t[9];         // xyz: SH9 係数（irradiance ドメイン）
    simd_float4 u_probe_active_t;        // x: probe アクティブ
} MainFrameUniforms;

typedef struct {
    simd_float4 u_base_color_t;
    simd_float4 u_emissive_t;             // xyz: 自己発光色, w: 強度
    simd_float4 u_material_t;             // x: metallic, y: roughness, z: マテリアル表索引, w: 時間
    simd_float4 u_params_t;
} MainInstanceUniforms;

_Static_assert(sizeof(MainVertexUniforms) == 224, "MainVertexUniforms size mismatch");
_Static_assert(sizeof(ShadowVertexUniforms) == 208, "ShadowVertexUniforms size mismatch");
_Static_assert(sizeof(ShadowFragmentUniforms) == 16, "ShadowFragmentUniforms size mismatch");
_Static_assert(sizeof(LineVertexUniforms) == 64, "LineVertexUniforms size mismatch");
_Static_assert(sizeof(LineFragmentUniforms) == 16, "LineFragmentUniforms size mismatch");
_Static_assert(sizeof(SkyFragmentUniforms) == 112, "SkyFragmentUniforms size mismatch");
typedef struct {
    simd_float4 u_dir_texel;
    simd_float4 u_layer;
} BlurUniforms;
_Static_assert(sizeof(BlurUniforms) == 32, "BlurUniforms size mismatch");

_Static_assert(sizeof(MainFrameUniforms) == 3168, "MainFrameUniforms size mismatch");
_Static_assert(sizeof(MainInstanceUniforms) == 64, "MainInstanceUniforms size mismatch");
_Static_assert(sizeof(SpriteUniforms) == 144, "SpriteUniforms size mismatch");
_Static_assert(sizeof(PointUniforms) == 96, "PointUniforms size mismatch");
_Static_assert(sizeof(PostUniforms) == 48, "PostUniforms size mismatch");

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
