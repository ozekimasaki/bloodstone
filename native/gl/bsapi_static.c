#include "bsapi.h"

#include "bloodstone.h"

BsApi bs_api;

int bs_api_load(char *err, size_t err_cap) {
    (void)err;
    (void)err_cap;
    bs_api.world_size = bs_world_size;
    bs_api.world_init = bs_world_init;
    bs_api.world_state = bs_world_state;
    bs_api.scene_load = bs_scene_load;
    bs_api.gltf_import = bs_gltf_import;
    bs_api.demo_build = bs_demo_build;
    bs_api.physics_step_once = bs_physics_step_once;
    bs_api.physics_step = bs_physics_step;
    bs_api.physics_reset = bs_physics_reset;
    bs_api.set_viewport = bs_set_viewport;
    bs_api.set_view_mode = bs_set_view_mode;
    bs_api.set_paused = bs_set_paused;
    bs_api.build_frame = bs_build_frame;
    bs_api.camera_tick = bs_camera_tick;
    bs_api.camera_orbit = bs_camera_orbit;
    bs_api.camera_pan = bs_camera_pan;
    bs_api.camera_zoom = bs_camera_zoom;
    bs_api.camera_set_auto = bs_camera_set_auto;
    bs_api.pick = bs_pick;
    bs_api.entity_read = bs_entity_read;
    bs_api.entity_name = bs_entity_name;
    bs_api.entity_count = bs_entity_count;
    bs_api.scene_revision = bs_scene_revision;
    bs_api.mesh_revision = bs_mesh_revision;
    bs_api.mesh_count = bs_mesh_count;
    bs_api.mesh_info = bs_mesh_info;
    bs_api.mesh_read = bs_mesh_read;
    return 0;
}
