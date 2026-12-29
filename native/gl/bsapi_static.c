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
    bs_api.abi_version = bs_abi_version;
    bs_api.abi_info = bs_abi_info;
    bs_api.material_revision = bs_material_revision;
    bs_api.material_count = bs_material_count;
    bs_api.material_read = bs_material_read;
    bs_api.entity_world_matrix = bs_entity_world_matrix;
    bs_api.entity_add_group = bs_entity_add_group;
    bs_api.entity_set_parent = bs_entity_set_parent;
    bs_api.entity_parent = bs_entity_parent;
    bs_api.entity_layer = bs_entity_layer;
    bs_api.entity_set_layer = bs_entity_set_layer;
    bs_api.camera_add = bs_camera_add;
    bs_api.camera_remove = bs_camera_remove;
    bs_api.camera_set_active = bs_camera_set_active;
    bs_api.camera_active = bs_camera_active;
    bs_api.camera_count = bs_camera_count;
    bs_api.camera_set_layers = bs_camera_set_layers;
    bs_api.camera_set_transform = bs_camera_set_transform;
    bs_api.camera_set_ortho = bs_camera_set_ortho;
    bs_api.camera_info = bs_camera_info;
    bs_api.camera_reset = bs_camera_reset;
    bs_api.texture_revision = bs_texture_revision;
    bs_api.texture_count = bs_texture_count;
    bs_api.texture_info = bs_texture_info;
    bs_api.texture_read = bs_texture_read;
    bs_api.env_revision = bs_env_revision;
    bs_api.env_info = bs_env_info;
    bs_api.env_read = bs_env_read;
    bs_api.brdf_lut = bs_brdf_lut;
    bs_api.texture_create = bs_texture_create;
    bs_api.texture_upload = bs_texture_upload;
    bs_api.texture_remove = bs_texture_remove;
    bs_api.gltf_image_info = bs_gltf_image_info;
    bs_api.gltf_image_read = bs_gltf_image_read;
    bs_api.gltf_import_tex = bs_gltf_import_tex;
    bs_api.instancer_revision = bs_instancer_revision;
    bs_api.skin_revision = bs_skin_revision;
    bs_api.skin_count = bs_skin_count;
    bs_api.skin_info = bs_skin_info;
    bs_api.skin_palette = bs_skin_palette;
    bs_api.mesh_skin = bs_mesh_skin;
    bs_api.mesh_skin_read = bs_mesh_skin_read;
    bs_api.morph_revision = bs_morph_revision;
    bs_api.mesh_morph_count = bs_mesh_morph_count;
    bs_api.mesh_morph_target = bs_mesh_morph_target;
    bs_api.morph_info = bs_morph_info;
    bs_api.morph_read = bs_morph_read;
    bs_api.entity_morph_weights = bs_entity_morph_weights;
    bs_api.anim_revision = bs_anim_revision;
    bs_api.anim_update = bs_anim_update;

    return 0;
}
