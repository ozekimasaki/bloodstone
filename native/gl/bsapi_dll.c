#include "bsapi.h"

#ifdef _WIN32

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>

BsApi bs_api;
static HMODULE bs_dll = NULL;

static int load_one(const char *name, void *out, size_t out_size) {
    FARPROC p = GetProcAddress(bs_dll, name);
    if (!p || out_size != sizeof(p)) {
        return 0;
    }
    memcpy(out, &p, sizeof(p));
    return 1;
}

int bs_api_load(char *err, size_t err_cap) {
    char exe[1024];
    char exe_dll[1200];
    const char *env = getenv("BLOODSTONE_DLL");
    bs_dll = NULL;
    if (env && env[0]) {
        bs_dll = LoadLibraryA(env);
    }
    if (!bs_dll) {
        DWORD n = GetModuleFileNameA(NULL, exe, (DWORD)sizeof(exe));
        if (n > 0 && n < (DWORD)sizeof(exe)) {
            int i = (int)n - 1;
            while (i >= 0 && exe[i] != '\\' && exe[i] != '/') {
                i--;
            }
            exe[i + 1] = 0;
            if (snprintf(exe_dll, sizeof(exe_dll), "%sbloodstone.dll", exe) < (int)sizeof(exe_dll)) {
                bs_dll = LoadLibraryA(exe_dll);
            }
        }
    }
    if (!bs_dll) {
        bs_dll = LoadLibraryA("bloodstone.dll");
    }
    if (!bs_dll) {
        if (err && err_cap > 0) {
            snprintf(err, err_cap,
                     "Could not load bloodstone.dll (place it in BLOODSTONE_DLL, the folder containing the EXE, or on PATH)");
        }
        return -1;
    }
#define BSG_DLL_LOAD(field, name)                                                               \
    do {                                                                                        \
        if (!load_one(#name, &bs_api.field, sizeof(bs_api.field))) {                            \
            if (err && err_cap > 0) {                                                           \
                snprintf(err, err_cap, "bloodstone.dll is missing %s", #name);              \
            }                                                                                   \
            return -1;                                                                          \
        }                                                                                       \
    } while (0);
    BSG_DLL_LOAD(world_size, bs_world_size);
    BSG_DLL_LOAD(world_init, bs_world_init);
    BSG_DLL_LOAD(world_state, bs_world_state);
    BSG_DLL_LOAD(scene_load, bs_scene_load);
    BSG_DLL_LOAD(gltf_import, bs_gltf_import);
    BSG_DLL_LOAD(demo_build, bs_demo_build);
    BSG_DLL_LOAD(physics_step_once, bs_physics_step_once);
    BSG_DLL_LOAD(physics_step, bs_physics_step);
    BSG_DLL_LOAD(physics_reset, bs_physics_reset);
    BSG_DLL_LOAD(set_viewport, bs_set_viewport);
    BSG_DLL_LOAD(set_view_mode, bs_set_view_mode);
    BSG_DLL_LOAD(set_paused, bs_set_paused);
    BSG_DLL_LOAD(build_frame, bs_build_frame);
    BSG_DLL_LOAD(camera_tick, bs_camera_tick);
    BSG_DLL_LOAD(camera_orbit, bs_camera_orbit);
    BSG_DLL_LOAD(camera_pan, bs_camera_pan);
    BSG_DLL_LOAD(camera_zoom, bs_camera_zoom);
    BSG_DLL_LOAD(camera_set_auto, bs_camera_set_auto);
    BSG_DLL_LOAD(pick, bs_pick);
    BSG_DLL_LOAD(entity_read, bs_entity_read);
    BSG_DLL_LOAD(entity_name, bs_entity_name);
    BSG_DLL_LOAD(entity_count, bs_entity_count);
    BSG_DLL_LOAD(scene_revision, bs_scene_revision);
    BSG_DLL_LOAD(mesh_revision, bs_mesh_revision);
    BSG_DLL_LOAD(mesh_count, bs_mesh_count);
    BSG_DLL_LOAD(mesh_info, bs_mesh_info);
    BSG_DLL_LOAD(mesh_read, bs_mesh_read);
    BSG_DLL_LOAD(abi_version, bs_abi_version);
    BSG_DLL_LOAD(abi_info, bs_abi_info);
    BSG_DLL_LOAD(material_revision, bs_material_revision);
    BSG_DLL_LOAD(material_count, bs_material_count);
    BSG_DLL_LOAD(material_read, bs_material_read);
    BSG_DLL_LOAD(entity_world_matrix, bs_entity_world_matrix);
    BSG_DLL_LOAD(entity_add_group, bs_entity_add_group);
    BSG_DLL_LOAD(entity_set_parent, bs_entity_set_parent);
    BSG_DLL_LOAD(entity_parent, bs_entity_parent);
    BSG_DLL_LOAD(entity_layer, bs_entity_layer);
    BSG_DLL_LOAD(entity_set_layer, bs_entity_set_layer);
    BSG_DLL_LOAD(camera_add, bs_camera_add);
    BSG_DLL_LOAD(camera_remove, bs_camera_remove);
    BSG_DLL_LOAD(camera_set_active, bs_camera_set_active);
    BSG_DLL_LOAD(camera_active, bs_camera_active);
    BSG_DLL_LOAD(camera_count, bs_camera_count);
    BSG_DLL_LOAD(camera_set_layers, bs_camera_set_layers);
    BSG_DLL_LOAD(camera_set_transform, bs_camera_set_transform);
    BSG_DLL_LOAD(camera_set_ortho, bs_camera_set_ortho);
    BSG_DLL_LOAD(camera_info, bs_camera_info);
    BSG_DLL_LOAD(camera_reset, bs_camera_reset);
    BSG_DLL_LOAD(camera_target, bs_camera_target);
    BSG_DLL_LOAD(rendertarget_info, bs_rendertarget_info);
    BSG_DLL_LOAD(texture_revision, bs_texture_revision);
    BSG_DLL_LOAD(texture_count, bs_texture_count);
    BSG_DLL_LOAD(texture_info, bs_texture_info);
    BSG_DLL_LOAD(texture_read, bs_texture_read);
    BSG_DLL_LOAD(env_revision, bs_env_revision);
    BSG_DLL_LOAD(env_info, bs_env_info);
    BSG_DLL_LOAD(env_read, bs_env_read);
    BSG_DLL_LOAD(brdf_lut, bs_brdf_lut);
    BSG_DLL_LOAD(texture_create, bs_texture_create);
    BSG_DLL_LOAD(texture_upload, bs_texture_upload);
    BSG_DLL_LOAD(texture_remove, bs_texture_remove);
    BSG_DLL_LOAD(gltf_image_info, bs_gltf_image_info);
    BSG_DLL_LOAD(gltf_image_read, bs_gltf_image_read);
    BSG_DLL_LOAD(gltf_import_tex, bs_gltf_import_tex);
    BSG_DLL_LOAD(instancer_revision, bs_instancer_revision);
    BSG_DLL_LOAD(skin_revision, bs_skin_revision);
    BSG_DLL_LOAD(skin_count, bs_skin_count);
    BSG_DLL_LOAD(skin_info, bs_skin_info);
    BSG_DLL_LOAD(skin_palette, bs_skin_palette);
    BSG_DLL_LOAD(mesh_skin, bs_mesh_skin);
    BSG_DLL_LOAD(mesh_skin_read, bs_mesh_skin_read);
    BSG_DLL_LOAD(morph_revision, bs_morph_revision);
    BSG_DLL_LOAD(mesh_morph_count, bs_mesh_morph_count);
    BSG_DLL_LOAD(mesh_morph_target, bs_mesh_morph_target);
    BSG_DLL_LOAD(morph_info, bs_morph_info);
    BSG_DLL_LOAD(morph_read, bs_morph_read);
    BSG_DLL_LOAD(entity_morph_weights, bs_entity_morph_weights);
    BSG_DLL_LOAD(anim_revision, bs_anim_revision);
    BSG_DLL_LOAD(anim_update, bs_anim_update);
    BSG_DLL_LOAD(texture_sampler_info, bs_texture_sampler_info);
    BSG_DLL_LOAD(gltf_meshopt_count, bs_gltf_meshopt_count);
    BSG_DLL_LOAD(gltf_meshopt_info, bs_gltf_meshopt_info);
    BSG_DLL_LOAD(gltf_decoded_view, bs_gltf_decoded_view);
    BSG_DLL_LOAD(gltf_draco_count, bs_gltf_draco_count);
    BSG_DLL_LOAD(gltf_draco_info, bs_gltf_draco_info);

#undef BSG_DLL_LOAD
    return 0;
}

#endif
