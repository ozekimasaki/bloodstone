#ifndef BSG_FRAME_H
#define BSG_FRAME_H

#include <math.h>
#include <stddef.h>
#include <stdint.h>

// フレームパケット v2 の語番号。native/frame.h と engine/frame.blood（SPEC 6.5）に対応する。
enum {
    BSG_FRAME_HDR_WORDS = 128,
    BSG_FRAME_LIGHT_OFFSET = 128,
    BSG_FRAME_LIGHT_STRIDE = 24,
    BSG_FRAME_MAX_LIGHTS = 32,
    BSG_FRAME_MATERIAL_OFFSET = 896,
    BSG_FRAME_MATERIAL_STRIDE = 64,
    BSG_FRAME_MAX_MATERIALS = 256,
    BSG_FRAME_INSTANCE_OFFSET = 17280,
    BSG_FRAME_INSTANCE_STRIDE = 32,
    BSG_FRAME_MAX_INSTANCES = 1024,
    BSG_FRAME_SHADOW_OFFSET = 50048,
    BSG_FRAME_SHADOW_STRIDE = 128,
    BSG_FRAME_MAX_SHADOWS = 4,
    BSG_FRAME_SECTION_COUNT = 16,
    BSG_FRAME_MAX_WORDS = 131072,
    BSG_SHADOW_SIZE = 2048,
    BSG_POINT_SHADOW_SIZE = 1024,
    BSG_SHADOW_FACES = 6,
    BSG_CSM_FACES = 4,
};

enum {
    BSG_HDR_VERSION = 0,
    BSG_HDR_INSTANCE_COUNT = 1,
    BSG_HDR_LIGHT_COUNT = 2,
    BSG_HDR_SHADOW_COUNT = 3,
    BSG_HDR_WIDTH = 4,
    BSG_HDR_HEIGHT = 5,
    BSG_HDR_TIME = 6,
    BSG_HDR_VIEW_MODE = 7,
    BSG_HDR_CAMERA_POS = 8,
    BSG_HDR_AMBIENT_SKY = 11,
    BSG_HDR_AMBIENT_GROUND = 14,
    BSG_HDR_AMBIENT_INTENSITY = 17,
    BSG_HDR_FOG_COLOR = 18,
    BSG_HDR_FOG_DENSITY = 21,
    BSG_HDR_FOG_NEAR = 22,
    BSG_HDR_FOG_FAR = 23,
    BSG_HDR_BG_MODE = 25,
    BSG_HDR_BG_COLOR = 26,
    BSG_HDR_VIEW_PROJ = 32,
    BSG_HDR_OPAQUE_COUNT = 80,
    BSG_HDR_TRANSPARENT_COUNT = 81,
    BSG_HDR_SHADOW_COUNT_MIRROR = 82,
    BSG_HDR_EXPOSURE = 83,
    BSG_HDR_ENV_MAP = 84,
    BSG_HDR_FOG = 85,
    BSG_HDR_BG_MODE_MIRROR = 86,
    BSG_HDR_SECTION_TABLE = 96,
    BSG_HDR_BATCH_OFFSET = 104,
    BSG_HDR_BATCH_COUNT = 105,
    BSG_HDR_BATCH_MATRIX_OFFSET = 106,
    BSG_HDR_BATCH_MATRIX_COUNT = 107,
    BSG_HDR_SPRITE_OFFSET = 108,
    BSG_HDR_SPRITE_COUNT = 109,
    BSG_HDR_POINT_OFFSET = 110,
    BSG_HDR_POINT_COUNT = 111,
    BSG_HDR_LINE_OFFSET = 112,
    BSG_HDR_LINE_COUNT = 113,
    BSG_HDR_POST_OFFSET = 116,
    BSG_HDR_POST_COUNT = 117,
};

enum {
    BSG_FRAME_BATCH_OFFSET = 50560,
    BSG_FRAME_BATCH_WORDS = 5,
    BSG_FRAME_BATCH_MATRIX_OFFSET = 50896,
    BSG_FRAME_SPRITE_OFFSET = 67280,
    BSG_FRAME_SPRITE_WORDS = 10,
    BSG_FRAME_POINT_OFFSET = 77520,
    BSG_FRAME_POINT_WORDS = 5,
    BSG_FRAME_LINE_OFFSET = 98000,
    BSG_FRAME_LINE_WORDS = 4,
    BSG_FRAME_POST_OFFSET = 130800,
    BSG_FRAME_POST_WORDS = 8,
    BSG_MAX_BATCHES = 64,
    BSG_MAX_BATCH_INSTANCES = 1024,
    BSG_MAX_SPRITES = 1024,
    BSG_MAX_POINTS = 4096,
    BSG_MAX_LINE_VERTS = 8192,
    BSG_MAX_POST = 8,
    BSG_MAX_RTS = 4,
};

enum {
    BSG_SEC_LIGHT_OFFSET = 0,
    BSG_SEC_LIGHT_COUNT = 1,
    BSG_SEC_MATERIAL_OFFSET = 2,
    BSG_SEC_MATERIAL_COUNT = 3,
    BSG_SEC_INSTANCE_OFFSET = 4,
    BSG_SEC_INSTANCE_COUNT = 5,
    BSG_SEC_SHADOW_OFFSET = 6,
    BSG_SEC_SHADOW_COUNT = 7,
};

enum {
    BSG_LIGHT_KIND_DIR = 0,
    BSG_LIGHT_KIND_POINT = 1,
    BSG_LIGHT_KIND_SPOT = 2,
    BSG_LIGHT_KIND_HEMI = 3,
};

enum {
    BSG_LIGHT_KIND = 0,
    BSG_LIGHT_SHADOW_FLAG = 1,
    BSG_LIGHT_LAYER = 2,
    BSG_LIGHT_POS = 3,
    BSG_LIGHT_DIR = 6,
    BSG_LIGHT_COLOR = 9,
    BSG_LIGHT_INTENSITY = 12,
    BSG_LIGHT_RANGE = 13,
    BSG_LIGHT_INNER_COS = 14,
    BSG_LIGHT_OUTER_COS = 15,
    BSG_LIGHT_SHADOW_SLOT = 16,
};

enum {
    BSG_MAT_KIND = 0,
    BSG_MAT_BASE_COLOR = 1,
    BSG_MAT_METALLIC = 5,
    BSG_MAT_ROUGHNESS = 6,
    BSG_MAT_EMISSIVE = 7,
    BSG_MAT_EMISSIVE_STRENGTH = 10,
    BSG_MAT_PARAMS = 11,
    BSG_MAT_FLAGS = 15,
    BSG_MAT_MAP_ALBEDO = 16,
    BSG_MAT_MAP_METAL_ROUGH = 17,
    BSG_MAT_MAP_NORMAL = 18,
    BSG_MAT_MAP_OCCLUSION = 19,
    BSG_MAT_MAP_EMISSIVE = 20,
    BSG_MAT_ALPHA_CUTOFF = 21,
    BSG_MAT_NORMAL_SCALE = 22,
    BSG_MAT_OCCLUSION_STRENGTH = 23,
    BSG_MAT_UV_TRANSFORM = 24,
    BSG_MAT_CLEARCOAT = 32,
    BSG_MAT_CLEARCOAT_ROUGHNESS = 33,
    BSG_MAT_SHEEN = 34,
    BSG_MAT_SHEEN_ROUGHNESS = 35,
    BSG_MAT_SHEEN_COLOR = 36,
    BSG_MAT_ANISOTROPY = 43,
    BSG_MAT_ANISOTROPY_ROTATION = 44,
    BSG_MAT_IOR = 45,
    BSG_MAT_SPECULAR_INTENSITY = 46,
    BSG_MAT_SPECULAR_COLOR = 47,
};

enum {
    BSG_MAT_FLAG_ALPHA_MASK = 1,
    BSG_MAT_FLAG_ALPHA_BLEND = 2,
    BSG_MAT_FLAG_CULL_BACK = 4,
    BSG_MAT_FLAG_VERTEX_COLORS = 8,
    BSG_MAT_FLAG_MAP_ALBEDO = 16,
    BSG_MAT_FLAG_MAP_METAL_ROUGH = 32,
    BSG_MAT_FLAG_MAP_NORMAL = 64,
    BSG_MAT_FLAG_MAP_OCCLUSION = 128,
    BSG_MAT_FLAG_MAP_EMISSIVE = 256,
    BSG_MAT_FLAG_UNLIT = 512,
};

enum {
    BSG_INST_MODEL = 0,
    BSG_INST_MATERIAL = 16,
    BSG_INST_MESH = 17,
    BSG_INST_LAYER = 18,
    BSG_INST_CAST_SHADOW = 19,
    BSG_INST_SHADOW_MESH = 20,
    BSG_INST_SKIN = 21,
    BSG_INST_ENTITY = 22,
    BSG_INST_MORPH_MESH = 23,
};

enum {
    BSG_SHADOW_LIGHT_INDEX = 0,
    BSG_SHADOW_TEXEL_X = 1,
    BSG_SHADOW_TEXEL_Y = 2,
    BSG_SHADOW_NORMAL_BIAS = 3,
    BSG_SHADOW_DEPTH_BIAS = 4,
    BSG_SHADOW_TYPE = 5,
    BSG_SHADOW_FACE_COUNT = 6,
    BSG_SHADOW_VIEW_PROJ = 8,
    BSG_SHADOW_POS_X = 104,
    BSG_SHADOW_POS_Y = 105,
    BSG_SHADOW_POS_Z = 106,
    BSG_SHADOW_RANGE = 107,
};

// web/gl.js の normalFromModel と同じ逆転置 3×3 を作る。
static inline void bsg_normal_from_model(const float *m, float *out) {
    float c0x = m[0], c0y = m[1], c0z = m[2];
    float c1x = m[4], c1y = m[5], c1z = m[6];
    float c2x = m[8], c2y = m[9], c2z = m[10];
    float u1x = c1y * c2z - c1z * c2y;
    float u1y = c1z * c2x - c1x * c2z;
    float u1z = c1x * c2y - c1y * c2x;
    float det = c0x * u1x + c0y * u1y + c0z * u1z;
    if (fabsf(det) < 1e-12f) {
        out[0] = 1.0f; out[1] = 0.0f; out[2] = 0.0f;
        out[3] = 0.0f; out[4] = 1.0f; out[5] = 0.0f;
        out[6] = 0.0f; out[7] = 0.0f; out[8] = 1.0f;
        return;
    }
    float inv = 1.0f / det;
    float u2x = c2y * c0z - c2z * c0y;
    float u2y = c2z * c0x - c2x * c0z;
    float u2z = c2x * c0y - c2y * c0x;
    float u3x = c0y * c1z - c0z * c1y;
    float u3y = c0z * c1x - c0x * c1z;
    float u3z = c0x * c1y - c0y * c1x;
    out[0] = u1x * inv; out[1] = u1y * inv; out[2] = u1z * inv;
    out[3] = u2x * inv; out[4] = u2y * inv; out[5] = u2z * inv;
    out[6] = u3x * inv; out[7] = u3y * inv; out[8] = u3z * inv;
}

#endif
