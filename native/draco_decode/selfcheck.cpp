// Draco native selfcheck: decode a .drc buffer and verify mesh counts.
#include <cstdio>
#include <cstdint>
#include <vector>
extern "C" int bsd_decode_mesh(const uint8_t *, uint32_t, float *, uint32_t, float *, uint32_t,
                               float *, uint32_t, uint32_t *, uint32_t, uint32_t *, uint32_t *);
int main(int argc, char **argv) {
    if (argc < 2) { printf("usage: draco_selfcheck <file.drc>\n"); return 2; }
    FILE *f = fopen(argv[1], "rb");
    if (!f) { printf("selfcheck: open fail\n"); return 1; }
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    std::vector<uint8_t> src(n);
    if (fread(src.data(), 1, n, f) != (size_t)n) { fclose(f); return 1; }
    fclose(f);
    std::vector<float> pos(200000 * 3), nrm(200000 * 3), uv(200000 * 2);
    std::vector<uint32_t> idx(600000);
    uint32_t npts = 0, nidx = 0;
    int rc = bsd_decode_mesh(src.data(), (uint32_t)n, pos.data(), 200000, nrm.data(), 200000,
                             uv.data(), 200000, idx.data(), 600000, &npts, &nidx);
    if (rc != 0 || npts == 0 || nidx == 0) { printf("selfcheck: decode fail rc=%d npts=%u nidx=%u\n", rc, npts, nidx); return 1; }
    printf("draco selfcheck: ok npts=%u nidx=%u pos0=%.3f,%.3f,%.3f\n", npts, nidx, pos[0], pos[1], pos[2]);
    if (argc >= 3) {
        FILE *o = fopen(argv[2], "wb");
        if (!o) { printf("selfcheck: dump open fail\n"); return 1; }
        fwrite(&npts, 4, 1, o); fwrite(&nidx, 4, 1, o);
        fwrite(pos.data(), 4, npts * 3, o);
        fwrite(idx.data(), 4, nidx, o);
        fclose(o);
    }
    return 0;
}
