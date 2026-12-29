#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#define STBI_NO_STDIO
#define STBI_NO_HDR
#define STBI_NO_LINEAR
#define STBI_NO_GIF
#define STBI_NO_BMP
#define STBI_NO_PSD
#define STBI_NO_TGA
#define STBI_NO_PIC
#define STBI_NO_PNM

#include "stb_image.h"

#define BS_IMAGE_MAX_DIM 1024u

int bs_decode_image(const uint8_t *data, size_t len, uint8_t *out, size_t out_cap, uint32_t *out_w, uint32_t *out_h) {
    if (!data || !out || !out_w || !out_h || len == 0 || len > (size_t)INT_MAX) {
        return -1;
    }

    int w = 0;
    int h = 0;
    int comp = 0;
    unsigned char *pixels = stbi_load_from_memory(data, (int)len, &w, &h, &comp, 4);
    if (!pixels) {
        return -1;
    }

    if (w <= 0 || h <= 0 || (uint32_t)w > BS_IMAGE_MAX_DIM || (uint32_t)h > BS_IMAGE_MAX_DIM) {
        stbi_image_free(pixels);
        return -3;
    }

    size_t need = (size_t)w * (size_t)h * 4u;
    if (out_cap < need) {
        stbi_image_free(pixels);
        return -5;
    }

    memcpy(out, pixels, need);
    stbi_image_free(pixels);

    *out_w = (uint32_t)w;
    *out_h = (uint32_t)h;
    return 0;
}
