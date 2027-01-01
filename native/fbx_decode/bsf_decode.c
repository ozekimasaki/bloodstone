// Bloodstone FBX decode boundary over vendored ufbx (Phases L1+L2).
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
// L1 scope: GEOMETRY. Meshes are expanded to per-triangle-corner vertices
// in the engine's 64-byte Vtx layout (pos3/nrm3/uv2/tangent4/color4 = 16 f32)
// with sequential u32 indices.
// L2 scope: MATERIALS (FBX Lambert/Phong/PBR maps + texture refs + embedded
// blobs), SKINS (skin deformer clusters -> per-corner joints/weights +
// geometry_to_bone matrices), ANIMATION (anim stack props -> raw keyframes
// incl. cubic tangents), NODES (hierarchy + raw Lcl TRS). The boundary hands
// out raw scene data only; every glTF/quat/sRGB conversion happens host-side
// (web/fbx_decode.js) so all hosts agree bit-for-bit without extra libm.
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

// ---- L2: materials / skins / animation / nodes ----

// Element-pointer -> collection index lookups (linear; fixture-sized scenes).
static int32_t bsf_node_idx(const ufbx_node *n) {
    if (!n || !bsf_scene) return -1;
    for (size_t i = 0; i < bsf_scene->nodes.count; i++) {
        if (bsf_scene->nodes.data[i] == n) return (int32_t)i;
    }
    return -1;
}

static int32_t bsf_material_idx(const ufbx_material *m) {
    if (!m || !bsf_scene) return -1;
    for (size_t i = 0; i < bsf_scene->materials.count; i++) {
        if (bsf_scene->materials.data[i] == m) return (int32_t)i;
    }
    return -1;
}

static int32_t bsf_texture_idx(const ufbx_texture *t) {
    if (!t || !bsf_scene) return -1;
    for (size_t i = 0; i < bsf_scene->textures.count; i++) {
        if (bsf_scene->textures.data[i] == t) return (int32_t)i;
    }
    return -1;
}

static int32_t bsf_skin_idx(const ufbx_skin_deformer *sd) {
    if (!sd || !bsf_scene) return -1;
    for (size_t i = 0; i < bsf_scene->skin_deformers.count; i++) {
        if (bsf_scene->skin_deformers.data[i] == sd) return (int32_t)i;
    }
    return -1;
}

static int32_t bsf_mesh_idx(const ufbx_mesh *m) {
    if (!m || !bsf_scene) return -1;
    for (size_t i = 0; i < bsf_scene->meshes.count; i++) {
        if (bsf_scene->meshes.data[i] == m) return (int32_t)i;
    }
    return -1;
}

static size_t bsf_str_copy(ufbx_string s, char *out, uint32_t cap) {
    uint32_t n = s.length < (size_t)(cap - 1u) ? (uint32_t)s.length : (cap > 0 ? cap - 1u : 0);
    if (out && cap > 0) {
        for (uint32_t i = 0; i < n; i++) out[i] = s.data[i];
        out[n] = '\0';
    }
    return n;
}

uint32_t bsf_node_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->nodes.count : 0;
}

// Node info (double, cap >= 14):
//   [0]  parent index + 1 (0 = no parent / scene root attachment)
//   [1..3]   local translation (raw FBX units, cm not rescaled -- L1 convention)
//   [4..7]   local rotation quaternion xyzw (ufbx-evaluated, order-correct)
//   [8..10]  local scale
//   [11] mesh index + 1 (0 = node has no mesh)
//   [12] skin deformer index + 1 of that mesh's first skin (0 = none)
//   [13] 1 if the node attribute is a bone
//   [14] rotation order (ufbx_rotation_order, 0..5) -- for animated euler->quat
int32_t bsf_node_info(int32_t handle, uint32_t i, double *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->nodes.count || !info || cap < 15) return -4;
    const ufbx_node *n = s->nodes.data[i];
    ufbx_transform lt = n->local_transform;
    info[0] = n->parent ? (double)(bsf_node_idx(n->parent) + 1) : 0.0;
    info[1] = lt.translation.x; info[2] = lt.translation.y; info[3] = lt.translation.z;
    info[4] = lt.rotation.x; info[5] = lt.rotation.y; info[6] = lt.rotation.z; info[7] = lt.rotation.w;
    info[8] = lt.scale.x; info[9] = lt.scale.y; info[10] = lt.scale.z;
    info[11] = n->mesh ? (double)(bsf_mesh_idx(n->mesh) + 1) : 0.0;
    info[12] = (n->mesh && n->mesh->skin_deformers.count > 0)
        ? (double)(bsf_skin_idx(n->mesh->skin_deformers.data[0]) + 1) : 0.0;
    info[13] = n->attrib_type == UFBX_ELEMENT_BONE ? 1.0 : 0.0;
    info[14] = (double)n->rotation_order;
    return 0;
}

int32_t bsf_node_name(int32_t handle, uint32_t i, char *out, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->nodes.count || !out || cap == 0) return -4;
    bsf_str_copy(s->nodes.data[i]->name, out, cap);
    return 0;
}

// Per-corner material index (scene materials, 0 = none) in the SAME expansion
// order as bsf_mesh_data (per-face fan triangulation). cap >= num_triangles*3.
int32_t bsf_mesh_corner_mat(int32_t handle, uint32_t i, uint32_t *out, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->meshes.count || !out) return -4;
    const ufbx_mesh *m = s->meshes.data[i];
    uint32_t ni = (uint32_t)(m->num_triangles * 3u);
    if (cap < ni) return -4;
    uint32_t tri[256];
    uint32_t tri_cap = (uint32_t)m->max_face_triangles * 3u;
    if (tri_cap < 3u) tri_cap = 3u;
    if (tri_cap > 256u) return -2;
    uint32_t o = 0;
    for (size_t f = 0; f < m->faces.count; f++) {
        ufbx_face face = m->faces.data[f];
        if (face.num_indices < 3) continue;
        uint32_t nt = ufbx_triangulate_face(tri, tri_cap, m, face);
        uint32_t mi = 0;
        if (f < m->face_material.count && m->face_material.data[f] < m->materials.count) {
            mi = (uint32_t)(bsf_material_idx(m->materials.data[m->face_material.data[f]]) + 1);
        }
        for (uint32_t t = 0; t < nt * 3u; t++) {
            if (o >= ni) return -4;
            out[o++] = mi;
        }
    }
    return 0;
}

uint32_t bsf_material_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->materials.count : 0;
}

// Material info (f32, cap >= 12). Prefers the ufbx-evaluated PBR maps (defined
// for Lambert/Phong too, approximated), falls back to FBX builtin maps:
//   [0..3] baseColor rgba (a = pbr opacity, else 1)   [4] metallic
//   [5] roughness                                     [6..8] emissive rgb
//   [9] emissive strength (1 if emission has a value) [10] doubleSided flag
//   [11] shader type (ufbx_shader_type)
// Colors pass through raw (FBX stores them as authored; no gamma applied here,
// host-side conversion is web/fbx_decode.js's job on ALL hosts).
int32_t bsf_material_info(int32_t handle, uint32_t i, float *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->materials.count || !info || cap < 12) return -4;
    const ufbx_material *m = s->materials.data[i];
    for (int k = 0; k < 12; k++) info[k] = 0.0f;
    info[3] = 1.0f;   // alpha default
    info[5] = 1.0f;   // roughness default (glTF neutral)
    info[10] = 1.0f;  // double-sided default (FBX default shading)

    if (m->pbr.base_color.has_value && m->pbr.base_color.value_components >= 3) {
        info[0] = (float)m->pbr.base_color.value_vec3.x;
        info[1] = (float)m->pbr.base_color.value_vec3.y;
        info[2] = (float)m->pbr.base_color.value_vec3.z;
    } else if (m->fbx.diffuse_color.has_value) {
        ufbx_real f = m->fbx.diffuse_factor.has_value ? m->fbx.diffuse_factor.value_real : 1.0;
        info[0] = (float)(m->fbx.diffuse_color.value_vec3.x * f);
        info[1] = (float)(m->fbx.diffuse_color.value_vec3.y * f);
        info[2] = (float)(m->fbx.diffuse_color.value_vec3.z * f);
    } else {
        ufbx_real f = m->pbr.base_factor.has_value ? m->pbr.base_factor.value_real : 1.0;
        info[0] = info[1] = info[2] = (float)f;
    }
    if (m->pbr.opacity.has_value) {
        info[3] = (float)m->pbr.opacity.value_real;
    } else if (m->fbx.transparency_color.has_value) {
        info[3] = 1.0f - (float)m->fbx.transparency_color.value_vec3.x;
    }
    if (m->pbr.metalness.has_value) info[4] = (float)m->pbr.metalness.value_real;
    if (m->pbr.roughness.has_value) info[5] = (float)m->pbr.roughness.value_real;
    float er = 0, eg = 0, eb = 0;
    int hasE = 0;
    if (m->pbr.emission_color.has_value) {
        er = (float)m->pbr.emission_color.value_vec3.x;
        eg = (float)m->pbr.emission_color.value_vec3.y;
        eb = (float)m->pbr.emission_color.value_vec3.z;
        hasE = 1;
        if (m->pbr.emission_factor.has_value) {
            float ef = (float)m->pbr.emission_factor.value_real;
            er *= ef; eg *= ef; eb *= ef;
        }
    } else if (m->fbx.emission_color.has_value) {
        er = (float)m->fbx.emission_color.value_vec3.x;
        eg = (float)m->fbx.emission_color.value_vec3.y;
        eb = (float)m->fbx.emission_color.value_vec3.z;
        hasE = er > 0 || eg > 0 || eb > 0;
    }
    info[6] = er; info[7] = eg; info[8] = eb;
    info[9] = hasE ? 1.0f : 0.0f;
    info[11] = (float)m->shader_type;
    return 0;
}

int32_t bsf_material_name(int32_t handle, uint32_t i, char *out, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->materials.count || !out || cap == 0) return -4;
    bsf_str_copy(s->materials.data[i]->name, out, cap);
    return 0;
}

// Texture connected to a material slot. Slots:
//   0 baseColor  1 metallicRough (metalness, then roughness)  2 normal (normal_map, bump)
//   3 emissive   4 occlusion (pbr ambient occlusion if present)
// tex_out = texture index + 1, 0 = none.
int32_t bsf_material_texture(int32_t handle, uint32_t i, uint32_t slot, int32_t *tex_out) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->materials.count || !tex_out) return -4;
    const ufbx_material *m = s->materials.data[i];
    const ufbx_texture *t = NULL;
    switch (slot) {
    case 0: t = m->pbr.base_color.texture ? m->pbr.base_color.texture : m->fbx.diffuse_color.texture; break;
    case 1: t = m->pbr.metalness.texture ? m->pbr.metalness.texture : m->pbr.roughness.texture; break;
    case 2: t = m->pbr.normal_map.texture ? m->pbr.normal_map.texture :
             (m->fbx.normal_map.texture ? m->fbx.normal_map.texture : m->fbx.bump.texture); break;
    case 3: t = m->pbr.emission_color.texture ? m->pbr.emission_color.texture : m->fbx.emission_color.texture; break;
    default: break;
    }
    *tex_out = t ? (bsf_texture_idx(t) + 1) : 0;
    return 0;
}

uint32_t bsf_texture_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->textures.count : 0;
}

// Texture info (f32, cap >= 4): [0] type (ufbx_texture_type), [1] embedded
// content size, [2] 1 if relative_filename non-empty, [3] 1 if content present.
int32_t bsf_texture_info(int32_t handle, uint32_t i, float *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->textures.count || !info || cap < 4) return -4;
    const ufbx_texture *t = s->textures.data[i];
    info[0] = (float)t->type;
    info[1] = (float)t->content.size;
    info[2] = t->relative_filename.length > 0 ? 1.0f : 0.0f;
    info[3] = t->content.size > 0 ? 1.0f : 0.0f;
    return 0;
}

int32_t bsf_texture_name(int32_t handle, uint32_t i, char *out, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->textures.count || !out || cap == 0) return -4;
    const ufbx_texture *t = s->textures.data[i];
    bsf_str_copy(t->relative_filename.length > 0 ? t->relative_filename : t->filename, out, cap);
    return 0;
}

// Copy embedded texture bytes (PNG/JPEG/etc). -2 if no content.
int32_t bsf_texture_content(int32_t handle, uint32_t i, uint8_t *out, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->textures.count || !out) return -4;
    const ufbx_blob *b = &s->textures.data[i]->content;
    if (b->size == 0) return -2;
    if (cap < (uint32_t)b->size) return -4;
    const uint8_t *src = (const uint8_t *)b->data;
    for (size_t k = 0; k < b->size; k++) out[k] = src[k];
    return (int32_t)b->size;
}

uint32_t bsf_skin_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->skin_deformers.count : 0;
}

// Skin deformer info (double, cap >= 3):
//   [0] cluster count, [1] bound mesh index + 1 (0 = none), [2] max weights/vertex
int32_t bsf_skin_info(int32_t handle, uint32_t i, double *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->skin_deformers.count || !info || cap < 3) return -4;
    const ufbx_skin_deformer *sd = s->skin_deformers.data[i];
    info[0] = (double)sd->clusters.count;
    int32_t mesh = -1;
    for (size_t k = 0; k < s->meshes.count && mesh < 0; k++) {
        const ufbx_mesh *m = s->meshes.data[k];
        for (size_t d = 0; d < m->skin_deformers.count; d++) {
            if (m->skin_deformers.data[d] == sd) { mesh = (int32_t)k; break; }
        }
    }
    info[1] = (double)(mesh + 1);
    info[2] = (double)sd->max_weights_per_vertex;
    return 0;
}

// Cluster info (double, cap >= 2): [0] bone node index + 1 (0 = no bone node).
int32_t bsf_skin_cluster_info(int32_t handle, uint32_t skin, uint32_t cl,
                              double *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (skin >= s->skin_deformers.count || !info || cap < 2) return -4;
    const ufbx_skin_deformer *sd = s->skin_deformers.data[skin];
    if (cl >= sd->clusters.count) return -4;
    const ufbx_skin_cluster *c = sd->clusters.data[cl];
    info[0] = (double)(bsf_node_idx(c->bone_node) + 1);
    return 0;
}

// Cluster geometry_to_bone as 4x4 f32 ROW-MAJOR (ufbx stores affine 4x3 in
// column order; host transposes for glTF IBM). Bottom row is (0,0,0,1).
int32_t bsf_skin_cluster_matrix(int32_t handle, uint32_t skin, uint32_t cl,
                                float *m16, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (skin >= s->skin_deformers.count || !m16 || cap < 16) return -4;
    const ufbx_skin_deformer *sd = s->skin_deformers.data[skin];
    if (cl >= sd->clusters.count) return -4;
    const ufbx_matrix *g = &sd->clusters.data[cl]->geometry_to_bone;
    for (int row = 0; row < 3; row++) {
        for (int col = 0; col < 4; col++) {
            m16[row * 4 + col] = (float)g->cols[col].v[row];
        }
    }
    m16[12] = 0.0f; m16[13] = 0.0f; m16[14] = 0.0f; m16[15] = 1.0f;
    return 0;
}

// Per-corner skin weights in the SAME expansion order as bsf_mesh_data:
// jout 4 u32/corner (cluster indices), wout 4 f32/corner (normalized when raw
// sum > 0, else zeros). -2 if the mesh has no skin deformer.
int32_t bsf_mesh_weights(int32_t handle, uint32_t i,
                         uint32_t *jout, float *wout, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (i >= s->meshes.count || !jout || !wout) return -4;
    const ufbx_mesh *m = s->meshes.data[i];
    if (m->skin_deformers.count == 0) return -2;
    const ufbx_skin_deformer *sd = m->skin_deformers.data[0];
    uint32_t ni = (uint32_t)(m->num_triangles * 3u);
    if (cap < ni) return -4;
    uint32_t tri[256];
    uint32_t tri_cap = (uint32_t)m->max_face_triangles * 3u;
    if (tri_cap < 3u) tri_cap = 3u;
    if (tri_cap > 256u) return -2;
    uint32_t o = 0;
    for (size_t f = 0; f < m->faces.count; f++) {
        ufbx_face face = m->faces.data[f];
        if (face.num_indices < 3) continue;
        uint32_t nt = ufbx_triangulate_face(tri, tri_cap, m, face);
        for (uint32_t t = 0; t < nt * 3u; t++) {
            if (o >= ni) return -4;
            size_t corner = tri[t];
            uint32_t *j = jout + (size_t)o * 4u;
            float *w = wout + (size_t)o * 4u;
            j[0] = j[1] = j[2] = j[3] = 0;
            w[0] = w[1] = w[2] = w[3] = 0.0f;
            size_t vi = corner; // positions unique per logical vertex
            if (corner < m->vertex_position.indices.count) {
                vi = m->vertex_position.indices.data[corner];
            }
            if (vi < sd->vertices.count) {
                ufbx_skin_vertex sv = sd->vertices.data[vi];
                float sum = 0.0f;
                uint32_t nw = sv.num_weights < 4u ? sv.num_weights : 4u;
                for (uint32_t k = 0; k < nw; k++) {
                    ufbx_skin_weight sw = sd->weights.data[sv.weight_begin + k];
                    j[k] = sw.cluster_index;
                    w[k] = (float)sw.weight;
                    sum += w[k];
                }
                if (sum > 0.0f) {
                    for (uint32_t k = 0; k < 4u; k++) w[k] /= sum;
                }
            }
            o++;
        }
    }
    return 0;
}

// ---- Animation ----
// Raw keyframes only: the host maps FBX interpolation/tangents to the engine
// clip model. Curve times are as stored in the file (seconds); the host
// subtracts the stack's time_begin.

uint32_t bsf_anim_stack_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->anim_stacks.count : 0;
}
uint32_t bsf_anim_layer_count(int32_t handle) {
    ufbx_scene *s = scene_of(handle);
    return s ? (uint32_t)s->anim_layers.count : 0;
}

// Anim stack info (double, cap >= 3): [0] time_begin, [1] time_end,
// [2] total animated props across all layers.
int32_t bsf_anim_info(int32_t handle, uint32_t stack, double *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (stack >= s->anim_stacks.count || !info || cap < 3) return -4;
    const ufbx_anim_stack *st = s->anim_stacks.data[stack];
    uint32_t props = 0;
    for (size_t l = 0; l < st->layers.count; l++) {
        props += (uint32_t)st->layers.data[l]->anim_props.count;
    }
    info[0] = st->time_begin;
    info[1] = st->time_end;
    info[2] = (double)props;
    return 0;
}

// Connection property names keep their raw FBX spelling ("Lcl Translation"),
// so compare against the normalized (space-stripped) form used by ufbx props.
static int bsf_prop_is(ufbx_string s, const char *name) {
    size_t ni = 0;
    for (size_t si = 0; si < s.length; si++) {
        char c = s.data[si];
        if (c == ' ') continue;
        if (name[ni] == '\0' || c != name[ni]) return 0;
        ni++;
    }
    return name[ni] == '\0';
}

static const ufbx_anim_prop *bsf_anim_prop_at(const ufbx_anim_stack *st, uint32_t p) {
    for (size_t l = 0; l < st->layers.count; l++) {
        const ufbx_anim_layer *layer = st->layers.data[l];
        if (p < (uint32_t)layer->anim_props.count) {
            return &layer->anim_props.data[p];
        }
        p -= (uint32_t)layer->anim_props.count;
    }
    return NULL;
}

uint32_t bsf_anim_prop_count(int32_t handle, uint32_t stack) {
    ufbx_scene *s = scene_of(handle);
    if (!s || stack >= s->anim_stacks.count) return 0;
    const ufbx_anim_stack *st = s->anim_stacks.data[stack];
    uint32_t props = 0;
    for (size_t l = 0; l < st->layers.count; l++) {
        props += (uint32_t)st->layers.data[l]->anim_props.count;
    }
    return props;
}

// Anim prop info (double, cap >= 8):
//   [0] target kind: 1 = node TRS, 2 = blend-channel weight, 0 = unsupported
//   [1] node index for kind 1; mesh index for kind 2 (-1 if unresolved)
//   [2] prop: 0 LclTranslation, 1 LclRotation, 2 LclScaling, 3 weight, -1 other
//   [3..5] default value (raw; euler degrees for rotation)
//   [6] blend channel index within the node mesh's first blend deformer (kind 2)
int32_t bsf_anim_prop_info(int32_t handle, uint32_t stack, uint32_t p,
                           double *info, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (stack >= s->anim_stacks.count || !info || cap < 8) return -4;
    const ufbx_anim_stack *st = s->anim_stacks.data[stack];
    const ufbx_anim_prop *ap = bsf_anim_prop_at(st, p);
    info[0] = 0; info[1] = -1; info[2] = -1;
    info[3] = info[4] = info[5] = 0; info[6] = -1;
    if (!ap) return -4;
    if (ap->anim_value) {
        info[3] = ap->anim_value->default_value.x;
        info[4] = ap->anim_value->default_value.y;
        info[5] = ap->anim_value->default_value.z;
    }
    ufbx_element *el = ap->element;
    if (!el) return 0;
    if (el->type == UFBX_ELEMENT_NODE) {
        int32_t prop = -1;
        // Normalized FBX property names (spaces stripped by ufbx).
        if (bsf_prop_is(ap->prop_name, "LclTranslation")) prop = 0;
        else if (bsf_prop_is(ap->prop_name, "LclRotation")) prop = 1;
        else if (bsf_prop_is(ap->prop_name, "LclScaling")) prop = 2;
        info[0] = prop >= 0 ? 1 : 0;
        info[1] = (double)bsf_node_idx((const ufbx_node *)el);
        info[2] = (double)prop;
        return 0;
    }
    if (el->type == UFBX_ELEMENT_BLEND_CHANNEL) {
        const ufbx_blend_channel *ch = (const ufbx_blend_channel *)el;
        // Resolve channel -> deformer -> mesh -> node (first instance).
        for (size_t mi = 0; mi < s->meshes.count; mi++) {
            const ufbx_mesh *m = s->meshes.data[mi];
            for (size_t di = 0; di < m->blend_deformers.count; di++) {
                const ufbx_blend_deformer *bd = m->blend_deformers.data[di];
                for (size_t ci = 0; ci < bd->channels.count; ci++) {
                    if (bd->channels.data[ci] != ch) continue;
                    int32_t node = -1;
                    for (size_t ni = 0; ni < s->nodes.count; ni++) {
                        if (s->nodes.data[ni]->mesh == m) { node = (int32_t)ni; break; }
                    }
                    info[0] = 2;
                    info[1] = (double)node;
                    info[2] = 3; // weight
                    info[6] = (double)ci;
                    return 0;
                }
            }
        }
    }
    return 0;
}

// Keyframe count for curve component `comp` (0..2) of prop p.
uint32_t bsf_anim_curve_count(int32_t handle, uint32_t stack, uint32_t p, uint32_t comp) {
    ufbx_scene *s = scene_of(handle);
    if (!s || stack >= s->anim_stacks.count || comp > 2) return 0;
    const ufbx_anim_prop *ap = bsf_anim_prop_at(s->anim_stacks.data[stack], p);
    if (!ap || !ap->anim_value) return 0;
    const ufbx_anim_curve *c = ap->anim_value->curves[comp];
    return c ? (uint32_t)c->keyframes.count : 0;
}

// Keys for curve component `comp`: 7 doubles per keyframe:
//   time, value, interpolation (ufbx_interpolation),
//   left.dx, left.dy, right.dx, right.dy
int32_t bsf_anim_curve(int32_t handle, uint32_t stack, uint32_t p, uint32_t comp,
                       double *out, uint32_t cap) {
    ufbx_scene *s = scene_of(handle);
    if (!s) return -5;
    if (stack >= s->anim_stacks.count || !out || comp > 2) return -4;
    const ufbx_anim_prop *ap = bsf_anim_prop_at(s->anim_stacks.data[stack], p);
    if (!ap || !ap->anim_value) return -4;
    const ufbx_anim_curve *c = ap->anim_value->curves[comp];
    if (!c) return 0;
    if (cap < (uint32_t)c->keyframes.count * 7u) return -4;
    for (size_t k = 0; k < c->keyframes.count; k++) {
        const ufbx_keyframe *kf = &c->keyframes.data[k];
        double *o = out + k * 7u;
        o[0] = kf->time;
        o[1] = (double)kf->value;
        o[2] = (double)kf->interpolation;
        o[3] = (double)kf->left.dx;
        o[4] = (double)kf->left.dy;
        o[5] = (double)kf->right.dx;
        o[6] = (double)kf->right.dy;
    }
    return (int32_t)c->keyframes.count;
}