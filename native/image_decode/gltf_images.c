#include "gltf_images.h"

#include <stdlib.h>
#include <string.h>

#include "../gl/bsapi.h"

int bs_decode_image(const uint8_t *data, size_t len, uint8_t *out, size_t out_cap, uint32_t *out_w, uint32_t *out_h);
int bsm_decode_vertices(void *dst, size_t count, size_t stride, const void *src, size_t src_size, int filter);
int bsm_decode_indices(void *dst, size_t count, size_t index_size, const void *src, size_t src_size, int sequence);
int bsk_transcode_rgba8(const uint8_t *src, uint32_t src_len, uint32_t level, uint8_t *dst, uint32_t dst_cap, uint32_t *out_w, uint32_t *out_h);
int bsd_decode_mesh(const uint8_t *data, uint32_t len, float *pos, uint32_t pos_cap, float *nrm, uint32_t nrm_cap,
                    float *uv, uint32_t uv_cap, uint32_t *idx, uint32_t idx_cap, uint32_t *out_npts, uint32_t *out_nidx);

// EXT_meshopt_compression: GLB 内の圧縮ビューをホスト側で復号してエンジンへ渡す。
static int prepare_meshopt(struct bloodstone_World *w, const uint8_t *bytes, size_t len) {
    int n = bs_api.gltf_meshopt_count(w, bytes, len);
    if (n <= 0) return 0;
    size_t bin_off = 0;
    int has_bin = 0;
    if (len >= 20 && bytes[0] == 'g' && bytes[1] == 'l' && bytes[2] == 'T' && bytes[3] == 'F') {
        size_t off = 12;
        while (off + 8 <= len) {
            uint32_t clen = (uint32_t)bytes[off] | ((uint32_t)bytes[off + 1] << 8) | ((uint32_t)bytes[off + 2] << 16) | ((uint32_t)bytes[off + 3] << 24);
            uint32_t ctype = (uint32_t)bytes[off + 4] | ((uint32_t)bytes[off + 5] << 8) | ((uint32_t)bytes[off + 6] << 16) | ((uint32_t)bytes[off + 7] << 24);
            if (ctype == 0x004E4942u) { bin_off = off + 8; has_bin = 1; break; }
            off += 8 + ((clen + 3) & ~(uint32_t)3);
        }
    }
    if (!has_bin) return -6;
    for (int i = 0; i < n; i++) {
        float info[9];
        if (bs_api.gltf_meshopt_info(w, bytes, len, (uint32_t)i, info, 9) != 0) return -1;
        uint32_t bv = (uint32_t)info[0];
        uint32_t buffer = (uint32_t)info[1];
        size_t coff = (size_t)info[2];
        size_t clen = (size_t)info[3];
        size_t stride = (size_t)info[4];
        int mode = (int)info[5];
        int filter = (int)info[6];
        size_t count = (size_t)info[7];
        size_t isize = (size_t)info[8];
        if (buffer != 0 || coff + clen > len - bin_off) return -6;
        size_t out_len = mode ? count * isize : count * stride;
        uint8_t *out = (uint8_t *)malloc(out_len ? out_len : 1);
        if (!out) return -3;
        int rc = mode ? bsm_decode_indices(out, count, isize, bytes + bin_off + coff, clen, 0)
                      : bsm_decode_vertices(out, count, stride, bytes + bin_off + coff, clen, filter);
        if (rc != 0) { free(out); return -1; }
        rc = bs_api.gltf_decoded_view(w, bv, out, out_len);
        free(out);
        if (rc != 0) return rc;
    }
    return 0;
}

// KHR_draco_mesh_compression: ホスト側で復号し packed 属性バッファをエンジンへ渡す。
static int prepare_draco(struct bloodstone_World *w, const uint8_t *bytes, size_t len) {
    int n = bs_api.gltf_draco_count(w, bytes, len);
    if (n <= 0) return 0;
    size_t bin_off = 0;
    int has_bin = 0;
    if (len >= 20 && bytes[0] == 'g' && bytes[1] == 'l' && bytes[2] == 'T' && bytes[3] == 'F') {
        size_t off = 12;
        while (off + 8 <= len) {
            uint32_t clen = (uint32_t)bytes[off] | ((uint32_t)bytes[off + 1] << 8) | ((uint32_t)bytes[off + 2] << 16) | ((uint32_t)bytes[off + 3] << 24);
            uint32_t ctype = (uint32_t)bytes[off + 4] | ((uint32_t)bytes[off + 5] << 8) | ((uint32_t)bytes[off + 6] << 16) | ((uint32_t)bytes[off + 7] << 24);
            if (ctype == 0x004E4942u) { bin_off = off + 8; has_bin = 1; break; }
            off += 8 + ((clen + 3) & ~(uint32_t)3);
        }
    }
    if (!has_bin) return -6;
    for (int i = 0; i < n; i++) {
        float info[9];
        if (bs_api.gltf_draco_info(w, bytes, len, (uint32_t)i, info, 9) != 0) return -1;
        uint32_t bv = (uint32_t)info[0];
        int nrm_acc = (int)info[2], uv_acc = (int)info[3], idx_acc = (int)info[4];
        size_t nv = (size_t)info[5], ni = (size_t)info[6];
        size_t coff = (size_t)info[7], clen = (size_t)info[8];
        if (nv == 0 || coff + clen > len - bin_off) return -6;
        float *pos = (float *)malloc(nv * 3 * 4);
        float *nrm = (float *)malloc(nv * 3 * 4);
        float *uv = (float *)malloc(nv * 2 * 4);
        uint32_t *idx = (uint32_t *)malloc((ni ? ni : 1) * 4);
        if (!pos || !nrm || !uv || !idx) { free(pos); free(nrm); free(uv); free(idx); return -3; }
        uint32_t npts = 0, nidx = 0;
        int rc = bsd_decode_mesh(bytes + bin_off + coff, (uint32_t)clen, pos, (uint32_t)nv, nrm, (uint32_t)nv,
                                 uv, (uint32_t)nv, idx, (uint32_t)ni, &npts, &nidx);
        if (rc != 0) { free(pos); free(nrm); free(uv); free(idx); return -1; }
        size_t packed_len = nv * 32 + ni * 4;
        uint8_t *packed = (uint8_t *)malloc(packed_len ? packed_len : 1);
        if (!packed) { free(pos); free(nrm); free(uv); free(idx); return -3; }
        memcpy(packed, pos, nv * 12);
        if (nrm_acc >= 0) memcpy(packed + nv * 12, nrm, nv * 12); else memset(packed + nv * 12, 0, nv * 12);
        if (uv_acc >= 0) memcpy(packed + nv * 24, uv, nv * 8); else memset(packed + nv * 24, 0, nv * 8);
        if (idx_acc >= 0) memcpy(packed + nv * 32, idx, ni * 4);
        rc = bs_api.gltf_decoded_view(w, bv, packed, packed_len);
        free(pos); free(nrm); free(uv); free(idx); free(packed);
        if (rc != 0) return rc;
    }
    return 0;
}

enum {
    GLTF_MAX_IMAGES = 64,
    GLTF_MAX_ENCODED = 4 * 1024 * 1024,
    GLTF_MAX_DECODED = 1024 * 1024 * 4,
};

int bs_gltf_import_images(struct bloodstone_World *w, const uint8_t *bytes, size_t len) {
    int pm = prepare_meshopt(w, bytes, len);
    if (pm != 0) return pm;
    int pd = prepare_draco(w, bytes, len);
    if (pd != 0) return pd;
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
        int drc;
        if (ii[2] > 1.5f) {
            drc = bsk_transcode_rgba8(enc, (uint32_t)need, 0, rgba, GLTF_MAX_DECODED, &dw, &dh);
        } else {
            drc = bs_decode_image(enc, need, rgba, GLTF_MAX_DECODED, &dw, &dh);
        }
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