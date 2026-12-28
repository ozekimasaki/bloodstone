#ifndef BSG_FRAME_H
#define BSG_FRAME_H

#include <math.h>
#include <stddef.h>
#include <stdint.h>

// フレームパケットの語番号。native/frame.h と engine/frame.blood（SPEC 6.5）に対応する。
enum {
    BSG_FRAME_HDR_WORDS = 80,
    BSG_FRAME_LIGHT_OFFSET = 80,
    BSG_FRAME_LIGHT_STRIDE = 16,
    BSG_FRAME_MAX_LIGHTS = 9,
    BSG_FRAME_INSTANCE_OFFSET = 224,
    BSG_FRAME_INSTANCE_STRIDE = 32,
    BSG_FRAME_MAX_INSTANCES = 256,
    BSG_FRAME_MAX_WORDS = 8416,
    BSG_SHADOW_SIZE = 2048,
};

enum {
    BSG_HDR_INSTANCE_COUNT = 1,
    BSG_HDR_LIGHT_COUNT = 2,
    BSG_HDR_SHADOW_LIGHT_INDEX = 3,
    BSG_HDR_WIDTH = 4,
    BSG_HDR_HEIGHT = 5,
    BSG_HDR_TIME = 6,
    BSG_HDR_VIEW_MODE = 7,
    BSG_HDR_CAMERA_POS = 8,
    BSG_HDR_AMBIENT_SKY = 11,
    BSG_HDR_AMBIENT_GROUND = 14,
    BSG_HDR_AMBIENT_INTENSITY = 17,
    BSG_HDR_VIEW_PROJ = 32,
    BSG_HDR_SHADOW_VIEW_PROJ = 48,
    BSG_HDR_SHADOW_TEXEL_X = 64,
    BSG_HDR_SHADOW_TEXEL_Y = 65,
    BSG_HDR_SHADOW_NORMAL_BIAS = 66,
    BSG_HDR_SHADOW_DEPTH_BIAS = 67,
};

enum {
    BSG_LIGHT_KIND = 0,
    BSG_LIGHT_VEC = 1,
    BSG_LIGHT_COLOR = 4,
    BSG_LIGHT_INTENSITY = 7,
    BSG_LIGHT_RANGE = 8,
};

enum {
    BSG_INST_MODEL = 0,
    BSG_INST_BASE_COLOR = 16,
    BSG_INST_METALLIC = 20,
    BSG_INST_ROUGHNESS = 21,
    BSG_INST_EMISSIVE = 22,
    BSG_INST_EMISSIVE_STRENGTH = 25,
    BSG_INST_MAT_KIND = 26,
    BSG_INST_MESH = 27,
    BSG_INST_PARAMS = 28,
};

// web/gl.js の trsToModel と同じ列優先のモデル行列を作る。
static inline void bsg_model_from_trs(const float *pos, const float *quat, const float *scale, float *m) {
    float x = quat[0], y = quat[1], z = quat[2], w = quat[3];
    float len = sqrtf(x * x + y * y + z * z + w * w);
    if (len > 1e-8f) {
        x /= len;
        y /= len;
        z /= len;
        w /= len;
    } else {
        x = 0.0f;
        y = 0.0f;
        z = 0.0f;
        w = 1.0f;
    }
    float xx = x * x, yy = y * y, zz = z * z;
    float xy = x * y, xz = x * z, yz = y * z;
    float wx = w * x, wy = w * y, wz = w * z;
    float r00 = 1.0f - 2.0f * (yy + zz), r01 = 2.0f * (xy - wz), r02 = 2.0f * (xz + wy);
    float r10 = 2.0f * (xy + wz), r11 = 1.0f - 2.0f * (xx + zz), r12 = 2.0f * (yz - wx);
    float r20 = 2.0f * (xz - wy), r21 = 2.0f * (yz + wx), r22 = 1.0f - 2.0f * (xx + yy);
    m[0] = r00 * scale[0];
    m[1] = r10 * scale[0];
    m[2] = r20 * scale[0];
    m[3] = 0.0f;
    m[4] = r01 * scale[1];
    m[5] = r11 * scale[1];
    m[6] = r21 * scale[1];
    m[7] = 0.0f;
    m[8] = r02 * scale[2];
    m[9] = r12 * scale[2];
    m[10] = r22 * scale[2];
    m[11] = 0.0f;
    m[12] = pos[0];
    m[13] = pos[1];
    m[14] = pos[2];
    m[15] = 1.0f;
}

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
