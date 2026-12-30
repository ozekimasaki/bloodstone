// KTX2/Basis Universal -> RGBA8 transcode export (shared native + wasm).
#include "basisu_transcoder.h"
#include <stdint.h>
#include <stddef.h>

// Transcodes one mip level of a KTX2 (ETC1S/UASTC) image to RGBA8.
// Returns 0 on success; negative on error. out_w/out_h receive the level dimensions.
// dst must hold at least width*height*4 bytes (dst_cap in bytes).
extern "C" int bsk_transcode_rgba8(const uint8_t *src, uint32_t src_len, uint32_t level,
                                   uint8_t *dst, uint32_t dst_cap, uint32_t *out_w, uint32_t *out_h) {
    basisu::enable_debug_printf(true);
    basist::basisu_transcoder_init();
    basist::ktx2_transcoder *kt = new basist::ktx2_transcoder();
    int rc = 0;
    if (!kt->init(src, src_len)) {
        rc = -1;
    } else if (!kt->start_transcoding()) {
        rc = -2;
    } else {
        basist::ktx2_image_level_info info;
        if (!kt->get_image_level_info(info, level, 0, 0)) {
            rc = -3;
        } else {
            uint32_t w = info.m_orig_width, h = info.m_orig_height;
            if (out_w) *out_w = w;
            if (out_h) *out_h = h;
            uint32_t need = w * h * 4u;
            if (dst_cap < need) {
                rc = -4;
            } else if (!kt->transcode_image_level(level, 0, 0, dst, w * h,
                           basist::transcoder_texture_format::cTFRGBA32, 0, w, h)) {
                rc = -5;
            }
        }
    }
    delete kt;
    return rc;
}

// Reports the number of mip levels (after init), or negative on error.
extern "C" int bsk_level_count(const uint8_t *src, uint32_t src_len, uint32_t *out_levels,
                               uint32_t *out_w, uint32_t *out_h) {
    basisu::enable_debug_printf(true);
    basist::basisu_transcoder_init();
    basist::ktx2_transcoder *kt = new basist::ktx2_transcoder();
    int rc = 0;
    if (!kt->init(src, src_len)) {
        rc = -1;
    } else {
        if (out_levels) *out_levels = kt->get_levels();
        if (out_w) *out_w = kt->get_width();
        if (out_h) *out_h = kt->get_height();
    }
    delete kt;
    return rc;
}