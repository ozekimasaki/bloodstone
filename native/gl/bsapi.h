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
    int32_t (*build_frame)(const struct bloodstone_World *w, uint32_t width, uint32_t height,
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
} BsApi;

extern BsApi bs_api;

int bs_api_load(char *err, size_t err_cap);

#endif
