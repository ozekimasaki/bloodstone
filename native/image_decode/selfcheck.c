#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

int bs_decode_image(const uint8_t *data, size_t len, uint8_t *out, size_t out_cap, uint32_t *out_w, uint32_t *out_h);

static uint32_t fnv1a(const uint8_t *p, size_t n) {
    uint32_t h = 2166136261u;
    for (size_t i = 0; i < n; i++) {
        h ^= p[i];
        h *= 16777619u;
    }
    return h;
}

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: %s <image>\n", argv[0]);
        return 2;
    }
    FILE *f = fopen(argv[1], "rb");
    if (!f) {
        perror("fopen");
        return 2;
    }
    if (fseek(f, 0, SEEK_END) != 0) {
        fclose(f);
        return 2;
    }
    long n = ftell(f);
    if (n <= 0 || fseek(f, 0, SEEK_SET) != 0) {
        fclose(f);
        return 2;
    }
    uint8_t *in = (uint8_t *)malloc((size_t)n);
    if (!in || fread(in, 1, (size_t)n, f) != (size_t)n) {
        free(in);
        fclose(f);
        return 2;
    }
    fclose(f);

    size_t cap = 4u * 1024u * 1024u;
    uint8_t *out = (uint8_t *)malloc(cap);
    if (!out) {
        free(in);
        return 2;
    }

    uint32_t w = 0;
    uint32_t h = 0;
    int rc = bs_decode_image(in, (size_t)n, out, cap, &w, &h);
    uint32_t hash = rc == 0 ? fnv1a(out, (size_t)w * (size_t)h * 4u) : 0u;
    printf("rc=%d w=%u h=%u fnv=%08x\n", rc, w, h, hash);

    free(out);
    free(in);
    return 0;
}
