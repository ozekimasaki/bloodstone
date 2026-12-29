#include "gltf_images.h"

#include <stdlib.h>
#include <string.h>

#include "../gl/bsapi.h"

int bs_decode_image(const uint8_t *data, size_t len, uint8_t *out, size_t out_cap, uint32_t *out_w, uint32_t *out_h);

enum {
    GLTF_MAX_IMAGES = 64,
    GLTF_MAX_ENCODED = 4 * 1024 * 1024,
    GLTF_MAX_DECODED = 1024 * 1024 * 4,
};

int bs_gltf_import_images(struct bloodstone_World *w, const uint8_t *bytes, size_t len) {
    float info[4];
    if (bs_api.gltf_image_info(w, bytes, len, 0, info, 4) != 0) {
        return bs_api.gltf_import(w, bytes, len);
    }
    int count = (int)info[0];
    if (count <= 0) {
        return bs_api.gltf_import(w, bytes, len);
    }
    if (count > GLTF_MAX_IMAGES) {
        return -2;
    }
    uint32_t ids[GLTF_MAX_IMAGES];
    memset(ids, 0, sizeof(ids));
    uint8_t *enc = (uint8_t *)malloc(GLTF_MAX_ENCODED);
    uint8_t *rgba = (uint8_t *)malloc(GLTF_MAX_DECODED);
    if (!enc || !rgba) {
        free(enc);
        free(rgba);
        return -2;
    }
    int rc = 0;
    for (int i = 0; i < count; i++) {
        float ii[4];
        if (bs_api.gltf_image_info(w, bytes, len, (uint32_t)i, ii, 4) != 0) {
            continue;
        }
        size_t need = (size_t)ii[1];
        if (need == 0 || need > GLTF_MAX_ENCODED) {
            continue;
        }
        if (bs_api.gltf_image_read(w, bytes, len, (uint32_t)i, enc, need) != 0) {
            rc = -1;
            break;
        }
        uint32_t dw = 0, dh = 0;
        int drc = bs_decode_image(enc, need, rgba, GLTF_MAX_DECODED, &dw, &dh);
        if (drc != 0) {
            rc = drc;
            break;
        }
        int tid = bs_api.texture_create(w, dw, dh, ii[3] > 0.5f ? 1u : 0u);
        if (tid < 0) {
            rc = tid;
            break;
        }
        int up = bs_api.texture_upload(w, tid, 0, rgba, (size_t)dw * dh * 4);
        if (up != 0) {
            bs_api.texture_remove(w, tid);
            rc = up;
            break;
        }
        ids[i] = (uint32_t)tid;
    }
    if (rc == 0) {
        rc = bs_api.gltf_import_tex(w, bytes, len, ids, (size_t)count);
    }
    free(enc);
    free(rgba);
    return rc;
}