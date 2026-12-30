#ifndef BSG_BSAPI_H
#define BSG_BSAPI_H

#include <stddef.h>
#include <stdint.h>

struct bloodstone_World;

// ポータブルホストが使う bs_* 関数。Linux/macOS は staticlib へ直接リンクし、
// Windows は bloodstone.dll から実行時に解決する（bsapi_static.c / bsapi_dll.c）。
typedef struct BsApi {
    uint32_t (*world_size)(void);
    int32_t (*world_init)(struct bloodstone_World *w);
    int32_t (*world_state)(const struct bloodstone_World *w, float *out_ptr, size_t out_len);
    int32_t (*scene_load)(struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len);
    int32_t (*gltf_import)(struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len);
    int32_t (*demo_build)(struct bloodstone_World *w);
    int32_t (*physics_step_once)(struct bloodstone_World *w);
    int32_t (*physics_step)(struct bloodstone_World *w, float dt);
    int32_t (*physics_reset)(struct bloodstone_World *w);
    int32_t (*set_viewport)(struct bloodstone_World *w, uint32_t width, uint32_t height);
    int32_t (*set_view_mode)(struct bloodstone_World *w, uint32_t mode);
    int32_t (*set_paused)(struct bloodstone_World *w, uint32_t paused);
    int32_t (*build_frame)(struct bloodstone_World *w, uint32_t width, uint32_t height,
                           uint32_t clip_zero_to_one, float *out_ptr, size_t out_len);
    int32_t (*camera_tick)(struct bloodstone_World *w, float dt, uint32_t input_hold);
    int32_t (*camera_orbit)(struct bloodstone_World *w, float dx, float dy);
    int32_t (*camera_pan)(struct bloodstone_World *w, float dx, float dy);
    int32_t (*camera_zoom)(struct bloodstone_World *w, float delta);
    int32_t (*camera_set_auto)(struct bloodstone_World *w, uint32_t enabled);
    int32_t (*pick)(const struct bloodstone_World *w, float ndc_x, float ndc_y);
    int32_t (*entity_read)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*entity_name)(const struct bloodstone_World *w, int32_t idx, uint8_t *out_ptr, size_t out_len);
    uint32_t (*entity_count)(const struct bloodstone_World *w);
    uint32_t (*scene_revision)(const struct bloodstone_World *w);
    uint32_t (*mesh_revision)(const struct bloodstone_World *w);
    uint32_t (*mesh_count)(const struct bloodstone_World *w);
    int32_t (*mesh_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*mesh_read)(const struct bloodstone_World *w, int32_t idx, uint8_t *vout_ptr, size_t vout_len,
                         uint32_t *iout_ptr, size_t iout_len);
    uint32_t (*abi_version)(void);
    int32_t (*abi_info)(float *out_ptr, size_t out_len);
    uint32_t (*material_revision)(const struct bloodstone_World *w);
    uint32_t (*material_count)(const struct bloodstone_World *w);
    int32_t (*material_read)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*entity_world_matrix)(struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*entity_add_group)(struct bloodstone_World *w);
    int32_t (*entity_set_parent)(struct bloodstone_World *w, int32_t idx, int32_t parent);
    int32_t (*entity_parent)(const struct bloodstone_World *w, int32_t idx);
    int32_t (*entity_layer)(const struct bloodstone_World *w, int32_t idx);
    int32_t (*entity_set_layer)(struct bloodstone_World *w, int32_t idx, uint32_t layer);
    int32_t (*camera_add)(struct bloodstone_World *w, uint32_t kind, uint32_t layers);
    int32_t (*camera_remove)(struct bloodstone_World *w, int32_t idx);
    int32_t (*camera_set_active)(struct bloodstone_World *w, int32_t idx);
    uint32_t (*camera_active)(const struct bloodstone_World *w);
    uint32_t (*camera_count)(const struct bloodstone_World *w);
    int32_t (*camera_set_layers)(struct bloodstone_World *w, int32_t idx, uint32_t layers);
    int32_t (*camera_set_transform)(struct bloodstone_World *w, int32_t idx, float px, float py, float pz,
                                    float tx, float ty, float tz, float fov, float near_v, float far_v,
                                    float ortho_h);
    int32_t (*camera_set_ortho)(struct bloodstone_World *w, int32_t idx, float height, float near_v, float far_v);
    int32_t (*camera_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*camera_reset)(struct bloodstone_World *w);
    int32_t (*camera_target)(const struct bloodstone_World *w, int32_t cam);
    int32_t (*rendertarget_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    uint32_t (*texture_revision)(const struct bloodstone_World *w);
    uint32_t (*texture_count)(const struct bloodstone_World *w);
    int32_t (*texture_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*texture_read)(const struct bloodstone_World *w, int32_t idx, uint32_t level, uint8_t *out_ptr, size_t out_len);
    uint32_t (*env_revision)(const struct bloodstone_World *w);
    int32_t (*env_info)(const struct bloodstone_World *w, uint32_t slot, float *out_ptr, size_t out_len);
    int32_t (*env_read)(const struct bloodstone_World *w, uint32_t slot, uint32_t face, uint32_t level,
                        uint8_t *out_ptr, size_t out_len);
    int32_t (*brdf_lut)(struct bloodstone_World *w, uint8_t *out_ptr, size_t out_len);
    int32_t (*texture_create)(struct bloodstone_World *w, uint32_t width, uint32_t height, uint32_t srgb);
    int32_t (*texture_upload)(struct bloodstone_World *w, int32_t idx, uint32_t level,
                              const uint8_t *pixels_ptr, size_t pixels_len);
    int32_t (*texture_remove)(struct bloodstone_World *w, int32_t idx);
    int32_t (*gltf_image_info)(const struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len,
                               uint32_t idx, float *out_ptr, size_t out_len);
    int32_t (*gltf_image_read)(const struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len,
                               uint32_t idx, uint8_t *out_ptr, size_t out_len);
    int32_t (*gltf_import_tex)(struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len,
                               const uint32_t *tex_ids_ptr, size_t tex_ids_len);
    uint32_t (*instancer_revision)(const struct bloodstone_World *w);
    uint32_t (*skin_revision)(const struct bloodstone_World *w);
    uint32_t (*skin_count)(const struct bloodstone_World *w);
    int32_t (*skin_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*skin_palette)(struct bloodstone_World *w, int32_t skin, float *out_ptr, size_t out_len);
    int32_t (*mesh_skin)(const struct bloodstone_World *w, int32_t mesh);
    int32_t (*mesh_skin_read)(const struct bloodstone_World *w, int32_t mesh, uint16_t *joints_ptr, size_t joints_len,
                              float *weights_ptr, size_t weights_len);
    uint32_t (*morph_revision)(const struct bloodstone_World *w);
    int32_t (*mesh_morph_count)(const struct bloodstone_World *w, int32_t mesh);
    int32_t (*mesh_morph_target)(const struct bloodstone_World *w, int32_t mesh, uint32_t i);
    int32_t (*morph_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*morph_read)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*entity_morph_weights)(const struct bloodstone_World *w, int32_t ent, float *out_ptr, size_t out_len);
    uint32_t (*anim_revision)(const struct bloodstone_World *w);
    int32_t (*texture_sampler_info)(const struct bloodstone_World *w, int32_t idx, float *out_ptr, size_t out_len);
    int32_t (*gltf_meshopt_count)(const struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len);
    int32_t (*gltf_meshopt_info)(const struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len, uint32_t idx, float *out_ptr, size_t out_len);
    int32_t (*gltf_decoded_view)(struct bloodstone_World *w, uint32_t bv, const uint8_t *bytes_ptr, size_t bytes_len);
    int32_t (*gltf_draco_count)(const struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len);
    int32_t (*gltf_draco_info)(const struct bloodstone_World *w, const uint8_t *bytes_ptr, size_t bytes_len, uint32_t idx, float *out_ptr, size_t out_len);
    int32_t (*anim_update)(struct bloodstone_World *w, float dt);
} BsApi;

extern BsApi bs_api;

int bs_api_load(char *err, size_t err_cap);

#endif
