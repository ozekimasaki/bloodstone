// Bloodstone FBX decode boundary over vendored ufbx (Phase L1: geometry).
//
// Contract (mirrors bsd_decode_mesh / bsk_transcode_rgba8 style):
//   - Host calls bsf_open once per file -> handle, enumerates meshes, extracts
//     each mesh into caller-provided buffers, feeds the engine per mesh, then
//     bsf_close + bs_reset. No whole-scene staging in engine scratch.
//   - ufbx internal math is double (UFBX_REAL_TYPE=double). ALL f64->f32 casts
//     happen here at the boundary, never inside ufbx. Both native and wasm use
//     the SAME deterministic soft-libm (bsf_math.c) and -ffp-contract=off, so
//     the f32 output is bit-identical across hosts.
//   - wasm: ufbx built UFBX_NO_LIBC/UFBX_NO_STDIO; allocations go through
//     ufbx_malloc -> bump arena in decode_wasm.c; free() no-op; bs_reset/call.
//
// L1 scope: GEOMETRY only. Meshes are expanded to per-triangle-corner vertices
// in the engine's 64-byte Vtx layout (pos3/nrm3/uv2/tangent4/color4 = 16 f32)
// with sequential u32 indices. Materials/animation/skins are enumerated but
// their extraction returns -2 (NOT IMPLEMENTED) for L2.
//
// Error codes: 0 ok, -1 parse/format, -2 not implemented, -3 out of memory,
//              -4 bad argument, -5 no scene open.

#include "ufbx.h"

#include <stddef.h>
#include <stdint.h>

// Single open scene; handle is always 1 on success.
static ufbx_scene *bsf_scene;

#define BSF_HANDLE 1

// Arena-bound memory limit so a huge FBX fails cleanly instead of exhausting
// the 48 MiB wasm bump arena (native uses libc malloc but the same limit).
#define BSF_MEM_LIMIT ((size_t)40u * 1024u * 1024u)

int32_t bsf_open(const uint8_t *data, uint32_t len) {
    if (bsf_scene) { ufbx_free_scene(bsf_scene); bsf_scene = NULL; }
    if (!data || len == 0) return -4;

    ufbx_load_opts opts = {0}; // ufbx convention: zero = defaults
    opts.ignore_animation = true;   // L1: geometry only (L2 re-enables)
    opts.ignore_embedded = true;    // L1: skip embedded texture blobs (L2)
    opts.generate_missing_normals = true; // always provide normals to engine
    opts.temp_allocator.memory_limit = BSF_MEM_LIMIT;
    opts.result_allocator.memory_limit = BSF_MEM_LIMIT;

    ufbx_error err;
    bsf_scene = ufbx_load_memory(data, (size_t)len, &opts, &err);
    if (!bsf_scene) {
        return (err.type == UFBX_ERROR_OUT_OF_MEMORY ||
                err.type == UFBX_ERROR_MEMORY_LIMIT ||
                err.type == UFBX_ERROR_ALLOCATION_LIMIT) ? -3 : -1;
    }
    return BSF_HANDLE;
}

void bsf_close(int32_t handle) {
    if (handle != BSF_HANDLE) return;
    if (bsf_scene) { ufbx_free_scene(bsf_scene); bsf_scene = NULL; }
}

static ufbx_scene *scene_of(int32_t handle) {
    return (handle == BSF_HANDLE) ? bsf_scene : NULL;
}

uint32_t bsf_mesh_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->meshes.count : 0;
}

// info layout (f32, cap >= 8):
//   [0] num_vertices (ufbx logical points)
//   [1] expanded vertex count == index count (num_triangles * 3)
//   [2] num_triangles
//   [3] has_normal
//   [4] has_uv
//   [5] num_materials (mesh parts)
//   [6] has_tangent
//   [7] has_color
int32_t bsf_mesh_info(int32_t handle, uint32_t i, float *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->meshes.count || !info || cap < 8) return -4;
    const ufbx_mesh *m = s->meshes.data[i];
    info[0] = (float)m->num_vertices;
    info[1] = (float)(m->num_triangles * 3u);
    info[2] = (float)m->num_triangles;
    info[3] = m->vertex_normal.exists ? 1.0f : 0.0f;
    info[4] = m->vertex_uv.exists ? 1.0f : 0.0f;
    info[5] = (float)m->materials.count;
    info[6] = m->vertex_tangent.exists ? 1.0f : 0.0f;
    info[7] = m->vertex_color.exists ? 1.0f : 0.0f;
    return 0;
}

// Pack one mesh into the engine Vtx layout. Triangulates every face and emits
// one Vtx per triangle corner (positions duplicated, attributes per-corner),
// with sequential indices 0..nv-1. vcap/icap are element capacities.
//   vout: nv * 16 floats (64 bytes/Vtx)
//   ivout: ni u32 indices (ni == nv)
int32_t bsf_mesh_data(int32_t handle, uint32_t i,
                      float *vout, uint32_t vcap,
                      uint32_t *ivout, uint32_t icap,
                      uint32_t *out_nv, uint32_t *out_ni) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->meshes.count || !vout || !ivout || !out_nv || !out_ni) return -4;
    const ufbx_mesh *m = s->meshes.data[i];

    // Triangulated corner count (one Vtx + one index per corner). ufbx's
    // num_indices is the RAW polygon-corner count, so size by num_triangles*3.
    uint32_t ni = (uint32_t)(m->num_triangles * 3u);
    uint32_t nv = ni;
    if (vcap < nv || icap < ni) return -4;

    const ufbx_vertex_vec3 *vp = &m->vertex_position;
    const ufbx_vertex_vec3 *vn = &m->vertex_normal;
    const ufbx_vertex_vec2 *vu = &m->vertex_uv;
    const ufbx_vertex_vec3 *vt = &m->vertex_tangent;
    const ufbx_vertex_vec4 *vc = &m->vertex_color;

    // Scratch for one face's triangulation (max_face_triangles * 3 corners).
    uint32_t tri_cap = (uint32_t)m->max_face_triangles * 3u;
    if (tri_cap < 3u) tri_cap = 3u;
    uint32_t tri[256];
    if (tri_cap > 256u) {
        // Faces with > 85 vertices are unsupported in L1; fail cleanly.
        return -2;
    }

    uint32_t o = 0; // output corner cursor
    for (size_t f = 0; f < m->faces.count; f++) {
        ufbx_face face = m->faces.data[f];
        if (face.num_indices < 3) continue; // skip degenerate faces
        uint32_t nt = ufbx_triangulate_face(tri, tri_cap, m, face);
        for (uint32_t t = 0; t < nt * 3u; t++) {
            if (o >= nv) return -4; // capacity guard (should not trigger)
            uint32_t idx = tri[t]; // mesh corner index
            ufbx_vec3 p = ufbx_get_vertex_vec3(vp, idx);
            float *v = vout + (size_t)o * 16u;
            v[0] = (float)p.x; v[1] = (float)p.y; v[2] = (float)p.z;

            if (vn->exists) {
                ufbx_vec3 n = ufbx_get_vertex_vec3(vn, idx);
                v[3] = (float)n.x; v[4] = (float)n.y; v[5] = (float)n.z;
            } else {
                v[3] = 0.0f; v[4] = 1.0f; v[5] = 0.0f;
            }
            if (vu->exists) {
                ufbx_vec2 u = ufbx_get_vertex_vec2(vu, idx);
                v[6] = (float)u.x; v[7] = (float)u.y;
            } else {
                v[6] = 0.0f; v[7] = 0.0f;
            }
            if (vt->exists) {
                ufbx_vec3 tg = ufbx_get_vertex_vec3(vt, idx);
                v[8] = (float)tg.x; v[9] = (float)tg.y; v[10] = (float)tg.z; v[11] = 1.0f;
            } else {
                v[8] = 1.0f; v[9] = 0.0f; v[10] = 0.0f; v[11] = -1.0f;
            }
            if (vc->exists) {
                ufbx_vec4 c = ufbx_get_vertex_vec4(vc, idx);
                v[12] = (float)c.x; v[13] = (float)c.y; v[14] = (float)c.z; v[15] = (float)c.w;
            } else {
                v[12] = 1.0f; v[13] = 1.0f; v[14] = 1.0f; v[15] = 1.0f;
            }
            ivout[o] = o;
            o++;
        }
    }
    *out_nv = o;
    *out_ni = o;
    return 0;
}

// ---- L2 stubs (enumerated, extraction not implemented) ----

uint32_t bsf_material_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->materials.count : 0;
}
int32_t bsf_material_info(int32_t handle, uint32_t i, float *info, uint32_t cap) {
    (void)handle; (void)i; (void)info; (void)cap;
    return -2;
}
uint32_t bsf_anim_stack_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->anim_stacks.count : 0;
}
uint32_t bsf_anim_layer_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->anim_layers.count : 0;
}
int32_t bsf_anim_info(int32_t handle, uint32_t stack, float *info, uint32_t cap) {
    (void)handle; (void)stack; (void)info; (void)cap;
    return -2;
}
uint32_t bsf_skin_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->skin_deformers.count : 0;
}
int32_t bsf_skin_info(int32_t handle, uint32_t i, float *info, uint32_t cap) {
    (void)handle; (void)i; (void)info; (void)cap;
    return -2;
}