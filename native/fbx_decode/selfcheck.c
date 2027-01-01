// Native FBX decoder selfcheck (Phase L1). Decodes a fixture, verifies counts,
// and optionally dumps a binary blob for wasm-vs-native bit-identity checks.
//
// Dump layout (little-endian):
//   u32 mesh_count
//   per mesh: u32 nv, u32 ni, nv*64 bytes Vtx, ni*4 bytes u32 indices
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>

int32_t bsf_open(const uint8_t *data, uint32_t len);
void bsf_close(int32_t handle);
uint32_t bsf_mesh_count(int32_t handle);
int32_t bsf_mesh_info(int32_t handle, uint32_t i, float *info, uint32_t cap);
int32_t bsf_mesh_data(int32_t handle, uint32_t i,
                      float *vout, uint32_t vcap,
                      uint32_t *ivout, uint32_t icap,
                      uint32_t *out_nv, uint32_t *out_ni);
uint32_t bsf_node_count(int32_t handle);
uint32_t bsf_material_count(int32_t handle);
uint32_t bsf_texture_count(int32_t handle);
uint32_t bsf_skin_count(int32_t handle);
uint32_t bsf_anim_stack_count(int32_t handle);
uint32_t bsf_anim_prop_count(int32_t handle, uint32_t stack);

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: fbx_selfcheck file.fbx [dump.bin]\n"); return 2; }
    FILE *f = fopen(argv[1], "rb");
    if (!f) { perror("open"); return 2; }
    fseek(f, 0, SEEK_END); long len = ftell(f); fseek(f, 0, SEEK_SET);
    if (len <= 0) { fprintf(stderr, "empty file\n"); fclose(f); return 2; }
    uint8_t *data = (uint8_t *)malloc((size_t)len);
    if (fread(data, 1, (size_t)len, f) != (size_t)len) { fprintf(stderr, "read fail\n"); return 2; }
    fclose(f);

    int32_t h = bsf_open(data, (uint32_t)len);
    if (h < 0) { fprintf(stderr, "bsf_open failed: %d\n", h); free(data); return 1; }
    uint32_t mc = bsf_mesh_count(h);
    printf("meshes=%u\n", mc);

    FILE *dump = (argc > 2) ? fopen(argv[2], "wb") : NULL;
    if (dump) fwrite(&mc, 4, 1, dump);

    int rc = 0;
    for (uint32_t i = 0; i < mc; i++) {
        float info[8];
        if (bsf_mesh_info(h, i, info, 8) != 0) { fprintf(stderr, "mesh_info fail\n"); rc = 1; break; }
        uint32_t cap = (uint32_t)info[1];
        printf("mesh %u: verts=%u idx=%u tris=%u nrm=%u uv=%u mats=%u\n",
               i, (uint32_t)info[0], cap, (uint32_t)info[2],
               (uint32_t)info[3], (uint32_t)info[4], (uint32_t)info[5]);
        float *vout = (float *)malloc((size_t)cap * 64);
        uint32_t *ivout = (uint32_t *)malloc((size_t)cap * 4);
        uint32_t onv = 0, oni = 0;
        int r = bsf_mesh_data(h, i, vout, cap, ivout, cap, &onv, &oni);
        if (r != 0) { fprintf(stderr, "mesh_data fail: %d\n", r); free(vout); free(ivout); rc = 1; break; }
        if (dump) {
            fwrite(&onv, 4, 1, dump);
            fwrite(&oni, 4, 1, dump);
            fwrite(vout, 64, onv, dump);
            fwrite(ivout, 4, oni, dump);
        }
        free(vout); free(ivout);
    }
    if (dump) fclose(dump);
    printf("nodes=%u materials=%u textures=%u skins=%u anim_stacks=%u\n",
           bsf_node_count(h), bsf_material_count(h), bsf_texture_count(h),
           bsf_skin_count(h), bsf_anim_stack_count(h));
    for (uint32_t a = 0; a < bsf_anim_stack_count(h); a++) {
        printf("anim %u: props=%u\n", a, bsf_anim_prop_count(h, a));
    }
    bsf_close(h);
    free(data);
    return rc;
}