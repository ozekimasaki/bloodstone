// Roundtrip selfcheck: encode with meshoptimizer encoders, decode via wrapper.
#include "meshoptimizer.h"
#include <cstdio>
#include <cstring>
#include <vector>
extern "C" int bsm_decode_vertices(void *, size_t, size_t, const void *, size_t, int);
extern "C" int bsm_decode_indices(void *, size_t, size_t, const void *, size_t, int);
int main(int argc, char **argv) {
    const size_t N = 256;
    std::vector<float> pos(N * 3);
    for (size_t i = 0; i < N; i++) {
        pos[i * 3] = float(i % 16);
        pos[i * 3 + 1] = float((i / 16) % 16);
        pos[i * 3 + 2] = float(i % 7) * 0.5f;
    }
    std::vector<unsigned char> enc(meshopt_encodeVertexBufferBound(N, 12));
    size_t es = meshopt_encodeVertexBuffer(enc.data(), enc.size(), pos.data(), N, 12);
    std::vector<float> dec(N * 3);
    int rc = bsm_decode_vertices(dec.data(), N, 12, enc.data(), es, 0);
    if (rc != 0 || memcmp(dec.data(), pos.data(), N * 12) != 0) {
        printf("vertex roundtrip FAILED rc=%d\n", rc);
        return 1;
    }
    std::vector<unsigned int> idx(N * 3);
    for (size_t i = 0; i < N * 3; i++) idx[i] = (unsigned int)((i * 7) % N);
    std::vector<unsigned char> eidx(meshopt_encodeIndexBufferBound(N * 3, N));
    size_t eis = meshopt_encodeIndexBuffer(eidx.data(), eidx.size(), idx.data(), N * 3);
    std::vector<unsigned int> didx(N * 3);
    rc = bsm_decode_indices(didx.data(), N * 3, 4, eidx.data(), eis, 0);
    if (rc != 0 || memcmp(didx.data(), idx.data(), N * 3 * 4) != 0) {
        printf("index roundtrip FAILED rc=%d\n", rc);
        return 1;
    }
    if (argc > 1) {
        const char *dir = argv[1];
        char path[512];
        auto write = [&](const char *name, const void *data, size_t n) {
            snprintf(path, sizeof(path), "%s/%s", dir, name);
            FILE *f = fopen(path, "wb");
            if (f) { fwrite(data, 1, n, f); fclose(f); }
        };
        write("pos.bin", pos.data(), N * 12);
        write("pos_enc.bin", enc.data(), es);
        write("idx.bin", idx.data(), N * 3 * 4);
        write("idx_enc.bin", eidx.data(), eis);
        snprintf(path, sizeof(path), "%s/meta.json", dir);
        FILE *f = fopen(path, "w");
        if (f) { fprintf(f, "{\"count\":%zu,\"stride\":12,\"indexCount\":%zu,\"indexSize\":4}\n", N, N * 3); fclose(f); }
    }
    printf("meshopt selfcheck ok\n");
    return 0;
}
