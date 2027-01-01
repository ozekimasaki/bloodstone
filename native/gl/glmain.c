#include "bsapi.h"
#include "../image_decode/gltf_images.h"
#include "bsg_frame.h"
#include "glfuncs.h"
#include "glhud.h"
#include "glplatform.h"
#include "glrenderer.h"

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "vendor/stb_image_write.h"

enum {
    BS_ERR_FORMAT_C = -1,
    BS_ERR_VERSION_C = -2,
    BS_ERR_CAPACITY_C = -3,
    BS_ERR_RANGE_C = -4,
    BS_ERR_BUFFER_TOO_SMALL_C = -5,
    BS_ERR_UNSUPPORTED_C = -6,
    BS_ERR_STATE_C = -7,
};

typedef struct {
    const char *scenePath;
    const char *gltfPath;
    const char *offscreenPath;
    int width;
    int height;
    int steps;
    int hasSteps;
    int viewMode;
    int hasView;
} CLOptions;

static void print_usage(FILE *out) {
    fprintf(out,
            "usage: bloodstone-gl [--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>]\n"
            "                      [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]\n");
}

static int parse_int_arg(const char *text, long minValue, long maxValue, long *out) {
    if (!text || text[0] == '\0') {
        return 0;
    }
    errno = 0;
    char *end = NULL;
    long v = strtol(text, &end, 10);
    if (errno != 0 || end == text || *end != '\0') {
        return 0;
    }
    if (v < minValue || v > maxValue) {
        return 0;
    }
    *out = v;
    return 1;
}

static int parse_args(int argc, char **argv, CLOptions *opt) {
    memset(opt, 0, sizeof(*opt));
    for (int i = 1; i < argc; i++) {
        const char *a = argv[i];
        if (strcmp(a, "--help") == 0 || strcmp(a, "-h") == 0) {
            print_usage(stdout);
            exit(0);
        } else if (strcmp(a, "--scene") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--scene requires a value\n");
                return 2;
            }
            opt->scenePath = argv[++i];
        } else if (strcmp(a, "--gltf") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--gltf requires a value\n");
                return 2;
            }
            opt->gltfPath = argv[++i];
        } else if (strcmp(a, "--offscreen") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--offscreen requires a value\n");
                return 2;
            }
            opt->offscreenPath = argv[++i];
        } else if (strcmp(a, "--width") == 0 || strcmp(a, "--height") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "%s requires a value\n", a);
                return 2;
            }
            long v = 0;
            if (!parse_int_arg(argv[++i], 1, 16384, &v)) {
                fprintf(stderr, "%s has an invalid value\n", a);
                return 2;
            }
            if (a[2] == 'w') {
                opt->width = (int)v;
            } else {
                opt->height = (int)v;
            }
        } else if (strcmp(a, "--steps") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--steps requires a value\n");
                return 2;
            }
            long v = 0;
            if (!parse_int_arg(argv[++i], 0, 1000000, &v)) {
                fprintf(stderr, "--steps has an invalid value\n");
                return 2;
            }
            opt->steps = (int)v;
            opt->hasSteps = 1;
        } else if (strcmp(a, "--view") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--view requires a value\n");
                return 2;
            }
            const char *v = argv[++i];
            if (strcmp(v, "lit") == 0) {
                opt->viewMode = 0;
            } else if (strcmp(v, "albedo") == 0) {
                opt->viewMode = 1;
            } else if (strcmp(v, "normal") == 0) {
                opt->viewMode = 2;
            } else if (strcmp(v, "shadow") == 0) {
                opt->viewMode = 3;
            } else {
                fprintf(stderr, "--view has an invalid value: %s\n", v);
                return 2;
            }
            opt->hasView = 1;
        } else {
            fprintf(stderr, "Unknown argument: %s\n", a);
            print_usage(stderr);
            return 2;
        }
    }
    return 0;
}

static const char *bs_error_message(int32_t code) {
    switch (code) {
        case BS_ERR_FORMAT_C:
            return "Invalid file format.";
        case BS_ERR_VERSION_C:
            return "Unsupported version.";
        case BS_ERR_CAPACITY_C:
            return "Capacity limit reached (vertices, indices, meshes, materials, entities, bodies, or lights).";
        case BS_ERR_RANGE_C:
            return "Value or index is out of range.";
        case BS_ERR_BUFFER_TOO_SMALL_C:
            return "Output buffer is too small.";
        case BS_ERR_UNSUPPORTED_C:
            return "Unsupported feature.";
        case BS_ERR_STATE_C:
            return "Cannot perform this action in the current state.";
        default:
            return "Unknown error.";
    }
}

static struct bloodstone_World *bs_world_create(void) {
    size_t size = bs_api.world_size();
    size_t aligned = (size + 15u) & ~(size_t)15u;
    void *mem = bsg_aligned_alloc(aligned, 16);
    if (!mem) {
        return NULL;
    }
    memset(mem, 0, aligned);
    return (struct bloodstone_World *)mem;
}

static int bs_setup_world(struct bloodstone_World *world, const CLOptions *opt) {
    if (opt->scenePath) {
        uint8_t *data = NULL;
        size_t len = 0;
        if (bsg_read_file(opt->scenePath, &data, &len) != 0) {
            fprintf(stderr, "Could not read scene file: %s\n", opt->scenePath);
            return 7;
        }
        int32_t rc = bs_api.scene_load(world, data, len);
        free(data);
        if (rc < 0) {
            fprintf(stderr, "Failed to load scene (%s): %s\n", bs_error_message(rc), opt->scenePath);
            return 7;
        }
    } else if (opt->gltfPath) {
        // glTF のみの指定では空のシーンへ取り込む
    } else {
        int32_t rc = bs_api.demo_build(world);
        if (rc != 0) {
            fprintf(stderr, "Failed to build the demo scene: %s\n", bs_error_message(rc));
            return 5;
        }
    }
    if (opt->gltfPath) {
        uint8_t *data = NULL;
        size_t len = 0;
        if (bsg_read_file(opt->gltfPath, &data, &len) != 0) {
            fprintf(stderr, "Could not read glTF file: %s\n", opt->gltfPath);
            return 7;
        }
        int32_t rc = bs_gltf_import_images(world, data, len);
        free(data);
        if (rc < 0) {
            fprintf(stderr, "Failed to import glTF (%s): %s\n", bs_error_message(rc), opt->gltfPath);
            return 7;
        }
    }
    if (opt->hasSteps && opt->steps > 0) {
        for (int i = 0; i < opt->steps; i++) {
            int32_t rc = bs_api.physics_step_once(world);
            if (rc < 0) {
                fprintf(stderr, "Physics step failed: %s\n", bs_error_message(rc));
                return 5;
            }
        }
    }
    return 0;
}

static int run_offscreen(struct bloodstone_World *world, const CLOptions *opt) {
    int width = opt->width > 0 ? opt->width : 800;
    int height = opt->height > 0 ? opt->height : 600;
    char err[1024];
    char missing[128];
    err[0] = 0;

    BsgWindow *win = bsg_window_create(width, height, "Bloodstone", 0, err, sizeof(err));
    if (!win) {
        fprintf(stderr, "%s\n", err[0] ? err : "Could not initialize the OpenGL context");
        return BSG_ERR_GL;
    }
    if (bsgl_load(bsg_get_proc, missing, sizeof(missing)) != 0) {
        fprintf(stderr, "Could not load OpenGL functions: %s\n", missing);
        bsg_window_destroy(win);
        return BSG_ERR_GL;
    }
    {
        const GLubyte *ver = glGetString(GL_VERSION);
        if (ver) {
            int major = 0;
            const char *p = (const char *)ver;
            while (*p >= '0' && *p <= '9') {
                major = major * 10 + (*p - '0');
                p++;
            }
            if (major < 3) {
                fprintf(stderr, "OpenGL 3.3 is required (this environment reports: %s)\n", (const char *)ver);
                bsg_window_destroy(win);
                return BSG_ERR_GL;
            }
        }
    }

    int err_code = BSG_ERR_GL;
    BsGlRenderer *renderer = NULL;
    if (bsg_renderer_create(&renderer, &err_code, err, sizeof(err)) != 0) {
        fprintf(stderr, "%s\n", err[0] ? err : "OpenGL renderer initialization failed");
        bsg_window_destroy(win);
        return err_code;
    }

    float *frame = (float *)malloc((size_t)BSG_FRAME_MAX_WORDS * sizeof(float));
    if (!frame) {
        fprintf(stderr, "Could not allocate the frame buffer\n");
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return 6;
    }
    bs_api.set_viewport(world, (uint32_t)width, (uint32_t)height);
    bs_api.set_view_mode(world, (uint32_t)opt->viewMode);
    int32_t words = bs_api.build_frame(world, (uint32_t)width, (uint32_t)height, 1, frame, BSG_FRAME_MAX_WORDS);
    if (words < 0) {
        fprintf(stderr, "Frame build failed: %s\n", bs_error_message(words));
        free(frame);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return 5;
    }
    if (frame[0] != (float)BSG_FRAME_VERSION) {
        fprintf(stderr, "Frame packet version mismatch: got %g, expected %d\n", frame[0], BSG_FRAME_VERSION);
        free(frame);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return 5;
    }
    bsg_renderer_sync_meshes(renderer, world);

    err[0] = 0;
    if (bsg_renderer_target_create(renderer, width, height, err, sizeof(err)) != 0) {
        fprintf(stderr, "%s\n", err[0] ? err : "Could not create offscreen textures");
        free(frame);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return BSG_ERR_GL;
    }
    if (bsg_renderer_render(renderer, world, frame, -1, width, height) != 0) {
        fprintf(stderr, "Render failed\n");
        free(frame);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return BSG_ERR_GL;
    }

    size_t rowBytes = (size_t)width * 4u;
    size_t byteCount = rowBytes * (size_t)height;
    uint8_t *pixels = (uint8_t *)malloc(byteCount);
    if (!pixels) {
        free(frame);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return 6;
    }
    if (bsg_renderer_target_read(renderer, width, height, pixels) != 0) {
        fprintf(stderr, "Could not read the rendered image\n");
        free(pixels);
        free(frame);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return BSG_ERR_GL;
    }
    for (size_t i = 3; i < byteCount; i += 4) {
        pixels[i] = 255;
    }
    int wrote = stbi_write_png(opt->offscreenPath, width, height, 4, pixels, (int)rowBytes);
    free(pixels);
    free(frame);
    bsg_renderer_destroy(renderer);
    bsg_window_destroy(win);
    if (!wrote) {
        fprintf(stderr, "Failed to write PNG: %s\n", opt->offscreenPath);
        return 6;
    }
    return 0;
}

typedef struct {
    struct bloodstone_World *world;
    BsGlRenderer *renderer;
    BsGlHud *hud;
    float *frame;
    int width;
    int height;
    int selection;
    int pointer_hold;
    int drag_mode;
    int drag_button;
    double last_x;
    double last_y;
    double drag_dist;
    int press_btn;
    int hud_hover_down;
    int hud_visible;
    int mouse_x;
    int mouse_y;
    int last_substeps;
    int render_error_shown;
    int fly_enabled;
    int fly_cam;
    int fly_prev_active;
    float fly_yaw;
    float fly_pitch;
    float fly_pos[3];
    float fly_fov;
    float fly_near;
    float fly_far;
    float fly_ortho_h;
} AppState;

static void app_toggle_play(AppState *a) {
    float st[40];
    if (bs_api.world_state(a->world, st, 40) != 0) {
        return;
    }
    bs_api.set_paused(a->world, st[0] > 0.5f ? 0u : 1u);
}

static void app_step_once(AppState *a) {
    bs_api.physics_step_once(a->world);
}

static void app_reset_physics(AppState *a) {
    bs_api.physics_reset(a->world);
}

static void app_toggle_auto(AppState *a) {
    float st[40];
    if (bs_api.world_state(a->world, st, 40) != 0) {
        return;
    }
    bs_api.camera_set_auto(a->world, st[10] > 0.5f ? 0u : 1u);
}

static void app_set_view(AppState *a, int mode) {
    if (mode < 0 || mode > 3) {
        return;
    }
    bs_api.set_view_mode(a->world, (uint32_t)mode);
}

static void app_cycle_view(AppState *a) {
    float st[40];
    if (bs_api.world_state(a->world, st, 40) != 0) {
        return;
    }
    int view = (int)st[8];
    if (view < 0 || view > 3) {
        view = 0;
    }
    bs_api.set_view_mode(a->world, (uint32_t)((view + 1) % 4));
}

// ---- フライカメラ（透視投影専用） ----
// 制限: プラットフォーム層は Space/Esc/./R/A/H/1-4 と shift フラグしか転送せず、
// F/W/S/D/Q/E の生キーコードや key-up は届かない（platform_*.c は編集不可）。
// そのため代替バインドを使う: Shift+A でフライ切替（HUD の Fly ボタンでも可）、
// ドラッグで視点、ホイールで前後移動、A/R で左右ストレイフ、Space/. で上下、
// Shift で 3 倍ブースト。キーのオートリピートが押しっぱなし移動を近似する。

#define FLY_BOOST 3.0f
#define FLY_LOOK_SENS 0.0025f
#define FLY_PITCH_LIMIT 1.5533430f /* 89 度 */
#define FLY_IMPULSE 0.5f

static void fly_forward(const AppState *a, float *f) {
    float cp = cosf(a->fly_pitch);
    f[0] = sinf(a->fly_yaw) * cp;
    f[1] = sinf(a->fly_pitch);
    f[2] = -cosf(a->fly_yaw) * cp;
}

static void fly_apply_transform(AppState *a) {
    float f[3];
    fly_forward(a, f);
    bs_api.camera_set_transform(a->world, a->fly_cam,
                                a->fly_pos[0], a->fly_pos[1], a->fly_pos[2],
                                a->fly_pos[0] + f[0], a->fly_pos[1] + f[1], a->fly_pos[2] + f[2],
                                a->fly_fov, a->fly_near, a->fly_far, a->fly_ortho_h);
}

static void fly_seed(AppState *a, const float *info) {
    a->fly_pos[0] = info[4];
    a->fly_pos[1] = info[5];
    a->fly_pos[2] = info[6];
    float fy = info[15];
    if (fy > 1.0f) fy = 1.0f;
    if (fy < -1.0f) fy = -1.0f;
    a->fly_pitch = asinf(fy);
    a->fly_yaw = atan2f(info[14], -info[16]);
    a->fly_fov = info[10];
    a->fly_near = info[11];
    a->fly_far = info[12];
    a->fly_ortho_h = info[13];
}

static void app_enter_fly(AppState *a) {
    if (a->fly_enabled) {
        return;
    }
    int active = (int)bs_api.camera_active(a->world);
    float info[20];
    int has_info = bs_api.camera_info(a->world, active, info, 20) == 0;
    int slot = active;
    if (has_info && (int)info[0] == 1) {
        // アクティブが透視投影ならそれをそのままフライカメラにする
        fly_seed(a, info);
    } else {
        float probe[20];
        if (a->fly_cam < 0 || bs_api.camera_info(a->world, a->fly_cam, probe, 20) != 0) {
            int32_t rc = bs_api.camera_add(a->world, 1, 0xFFFF);
            if (rc < 0) {
                return;
            }
            a->fly_cam = (int)rc;
        }
        slot = a->fly_cam;
        if (has_info) {
            fly_seed(a, info);
        } else {
            a->fly_pos[0] = 0.0f;
            a->fly_pos[1] = 2.0f;
            a->fly_pos[2] = 10.0f;
            a->fly_yaw = 0.0f;
            a->fly_pitch = 0.0f;
        }
    }
    a->fly_cam = slot;
    a->fly_prev_active = active;
    a->fly_enabled = 1;
    bs_api.camera_set_active(a->world, slot);
    fly_apply_transform(a);
}

static void app_exit_fly(AppState *a) {
    if (!a->fly_enabled) {
        return;
    }
    a->fly_enabled = 0;
    float info[20];
    if (a->fly_prev_active >= 0 && bs_api.camera_info(a->world, a->fly_prev_active, info, 20) == 0) {
        bs_api.camera_set_active(a->world, a->fly_prev_active);
    }
}

static void app_toggle_fly(AppState *a) {
    if (a->fly_enabled) {
        app_exit_fly(a);
    } else {
        app_enter_fly(a);
    }
}

static void fly_move(AppState *a, float fwd, float strafe, float lift, float boost) {
    float sy = sinf(a->fly_yaw);
    float cy = cosf(a->fly_yaw);
    float mx = sy * fwd + cy * strafe;
    float mz = -cy * fwd + sy * strafe;
    float len = hypotf(mx, mz);
    if (len > 1.0f) {
        mx /= len;
        mz /= len;
    }
    float step = FLY_IMPULSE * boost;
    a->fly_pos[0] += mx * step;
    a->fly_pos[2] += mz * step;
    a->fly_pos[1] += lift * step;
    fly_apply_transform(a);
}

static void fly_look(AppState *a, float dx, float dy) {
    a->fly_yaw += dx * FLY_LOOK_SENS;
    a->fly_pitch -= dy * FLY_LOOK_SENS;
    if (a->fly_pitch > FLY_PITCH_LIMIT) a->fly_pitch = FLY_PITCH_LIMIT;
    if (a->fly_pitch < -FLY_PITCH_LIMIT) a->fly_pitch = -FLY_PITCH_LIMIT;
    fly_apply_transform(a);
}

static void app_button(AppState *a, int btn) {
    switch (btn) {
        case BSG_HUD_BTN_PLAY:
            app_toggle_play(a);
            break;
        case BSG_HUD_BTN_STEP:
            app_step_once(a);
            break;
        case BSG_HUD_BTN_RESET:
            app_reset_physics(a);
            break;
        case BSG_HUD_BTN_AUTO:
            app_toggle_auto(a);
            break;
        case BSG_HUD_BTN_VIEW:
            app_cycle_view(a);
            break;
        case BSG_HUD_BTN_FLY:
            app_toggle_fly(a);
            break;
        default:
            break;
    }
}

static void app_handle_event(AppState *a, const BsgEvent *ev) {
    switch (ev->type) {
        case BSG_EV_KEY: {
            if (ev->key == BSG_KEY_ESCAPE) {
                if (a->fly_enabled) {
                    app_exit_fly(a);
                }
                a->selection = -1;
                break;
            }
            if (ev->key == BSG_KEY_A && ev->shift) {
                if (!ev->repeat) {
                    app_toggle_fly(a);
                }
                break;
            }
            if (a->fly_enabled) {
                float boost = ev->shift ? FLY_BOOST : 1.0f;
                switch (ev->key) {
                    case BSG_KEY_A:
                        fly_move(a, 0.0f, -1.0f, 0.0f, boost);
                        break;
                    case BSG_KEY_R:
                        fly_move(a, 0.0f, 1.0f, 0.0f, boost);
                        break;
                    case BSG_KEY_SPACE:
                        fly_move(a, 0.0f, 0.0f, 1.0f, boost);
                        break;
                    case BSG_KEY_DOT:
                        fly_move(a, 0.0f, 0.0f, -1.0f, boost);
                        break;
                    case BSG_KEY_H:
                        a->hud_visible = !a->hud_visible;
                        break;
                    case BSG_KEY_1:
                    case BSG_KEY_2:
                    case BSG_KEY_3:
                    case BSG_KEY_4:
                        app_set_view(a, ev->key - BSG_KEY_1);
                        break;
                    default:
                        break;
                }
                break;
            }
            switch (ev->key) {
                case BSG_KEY_SPACE:
                    if (!ev->repeat) {
                        app_toggle_play(a);
                    }
                    break;
                case BSG_KEY_DOT:
                    app_step_once(a);
                    break;
                case BSG_KEY_R:
                    app_reset_physics(a);
                    break;
                case BSG_KEY_A:
                    app_toggle_auto(a);
                    break;
                case BSG_KEY_H:
                    a->hud_visible = !a->hud_visible;
                    break;
                case BSG_KEY_1:
                case BSG_KEY_2:
                case BSG_KEY_3:
                case BSG_KEY_4:
                    app_set_view(a, ev->key - BSG_KEY_1);
                    break;
                default:
                    break;
            }
            break;
        }
        case BSG_EV_MOUSE_DOWN: {
            a->mouse_x = (int)ev->x;
            a->mouse_y = (int)ev->y;
            if (a->hud_visible && a->hud && ev->y < 44.0) {
                int btn = ev->button == 0 ? bsg_hud_button_at(a->hud, (int)ev->x, (int)ev->y) : -1;
                if (btn >= 0) {
                    a->press_btn = btn;
                    a->hud_hover_down = 1;
                }
                break;
            }
            a->drag_mode = (ev->button == 1 || ev->shift) ? 2 : 1;
            a->drag_button = ev->button;
            a->last_x = ev->x;
            a->last_y = ev->y;
            a->drag_dist = 0.0;
            a->pointer_hold = 1;
            break;
        }
        case BSG_EV_MOUSE_UP: {
            a->mouse_x = (int)ev->x;
            a->mouse_y = (int)ev->y;
            if (a->press_btn >= 0) {
                int btn = a->press_btn;
                a->press_btn = -1;
                a->hud_hover_down = 0;
                if (ev->button == 0 && a->hud && bsg_hud_button_at(a->hud, (int)ev->x, (int)ev->y) == btn) {
                    app_button(a, btn);
                }
                break;
            }
            if (a->drag_mode != 0 && ev->button == a->drag_button) {
                if (a->drag_mode == 1 && a->drag_dist < 4.0 && !a->fly_enabled) {
                    int w = a->width;
                    int h = a->height;
                    if (w > 0 && h > 0) {
                        float ndcX = (float)(ev->x / (double)w) * 2.0f - 1.0f;
                        float ndcY = 1.0f - (float)(ev->y / (double)h) * 2.0f;
                        int32_t hit = bs_api.pick(a->world, ndcX, ndcY);
                        a->selection = hit >= 0 ? (int)hit : -1;
                    }
                }
                a->drag_mode = 0;
                a->pointer_hold = 0;
            }
            break;
        }
        case BSG_EV_MOUSE_MOVE: {
            a->mouse_x = (int)ev->x;
            a->mouse_y = (int)ev->y;
            if (a->drag_mode != 0) {
                double dx = ev->x - a->last_x;
                double dy = ev->y - a->last_y;
                a->drag_dist += hypot(dx, dy);
                a->last_x = ev->x;
                a->last_y = ev->y;
                if (a->fly_enabled) {
                    fly_look(a, (float)dx, (float)dy);
                } else if (a->drag_mode == 1) {
                    bs_api.camera_orbit(a->world, (float)dx, (float)dy);
                } else {
                    bs_api.camera_pan(a->world, (float)dx, (float)dy);
                }
            }
            break;
        }
        case BSG_EV_WHEEL: {
            a->mouse_x = (int)ev->x;
            a->mouse_y = (int)ev->y;
            if (a->hud_visible && a->hud && ev->y < 44.0) {
                break;
            }
            if (a->fly_enabled) {
                fly_move(a, (float)ev->dy, 0.0f, 0.0f, ev->shift ? FLY_BOOST : 1.0f);
                break;
            }
            bs_api.camera_zoom(a->world, (float)(-ev->dy * 100.0));
            break;
        }
        default:
            break;
    }
}

static void frame_stats(const double *samples, int n, double *out_avg, double *out_p95, double *out_max) {
    double sorted[300];
    double sum = 0.0;
    for (int i = 0; i < n; i++) {
        sorted[i] = samples[i];
        sum += samples[i];
    }
    for (int i = 1; i < n; i++) {
        double v = sorted[i];
        int j = i - 1;
        while (j >= 0 && sorted[j] > v) {
            sorted[j + 1] = sorted[j];
            j--;
        }
        sorted[j + 1] = v;
    }
    int idx = (int)ceil(0.95 * (double)n) - 1;
    if (idx < 0) {
        idx = 0;
    }
    if (idx > n - 1) {
        idx = n - 1;
    }
    *out_avg = n > 0 ? sum / (double)n : 0.0;
    *out_p95 = n > 0 ? sorted[idx] : 0.0;
    *out_max = n > 0 ? sorted[n - 1] : 0.0;
}

static int run_windowed(struct bloodstone_World *world, const CLOptions *opt) {
    int start_width = opt->width > 0 ? opt->width : 1280;
    int start_height = opt->height > 0 ? opt->height : 800;
    char err[1024];
    char missing[128];
    err[0] = 0;

    BsgWindow *win = bsg_window_create(start_width, start_height, "Bloodstone", 1, err, sizeof(err));
    if (!win) {
        fprintf(stderr, "%s\n", err[0] ? err : "Could not initialize the OpenGL context");
        return BSG_ERR_GL;
    }
    if (bsgl_load(bsg_get_proc, missing, sizeof(missing)) != 0) {
        fprintf(stderr, "Could not load OpenGL functions: %s\n", missing);
        bsg_window_destroy(win);
        return BSG_ERR_GL;
    }
    {
        const GLubyte *ver = glGetString(GL_VERSION);
        if (ver) {
            int major = 0;
            const char *p = (const char *)ver;
            while (*p >= '0' && *p <= '9') {
                major = major * 10 + (*p - '0');
                p++;
            }
            if (major < 3) {
                fprintf(stderr, "OpenGL 3.3 is required (this environment reports: %s)\n", (const char *)ver);
                bsg_window_destroy(win);
                return BSG_ERR_GL;
            }
        }
    }

    int err_code = BSG_ERR_GL;
    BsGlRenderer *renderer = NULL;
    if (bsg_renderer_create(&renderer, &err_code, err, sizeof(err)) != 0) {
        fprintf(stderr, "%s\n", err[0] ? err : "OpenGL renderer initialization failed");
        bsg_window_destroy(win);
        return err_code;
    }
    if (opt->hasView) {
        bs_api.set_view_mode(world, (uint32_t)opt->viewMode);
    }

    BsGlHud *hud = NULL;
    err[0] = 0;
    if (bsg_hud_create(&hud, err, sizeof(err)) != 0) {
        fprintf(stderr, "HUD disabled: %s\n", err[0] ? err : "initialization failed");
        hud = NULL;
    }

    AppState a;
    memset(&a, 0, sizeof(a));
    a.world = world;
    a.renderer = renderer;
    a.hud = hud;
    a.frame = (float *)malloc((size_t)BSG_FRAME_MAX_WORDS * sizeof(float));
    if (!a.frame) {
        fprintf(stderr, "Could not allocate the frame buffer\n");
        bsg_hud_destroy(hud);
        bsg_renderer_destroy(renderer);
        bsg_window_destroy(win);
        return 6;
    }
    a.selection = -1;
    a.hud_visible = 1;
    a.width = start_width;
    a.height = start_height;
    a.fly_cam = -1;
    a.fly_prev_active = -1;
    a.fly_fov = 0.785398f;
    a.fly_near = 0.1f;
    a.fly_far = 120.0f;
    a.fly_ortho_h = 16.0f;

    double last_frame = 0.0;
    double hud_update = 0.0;
    double frame_times[300];
    int frame_time_count = 0;
    int frame_time_pos = 0;
    double cpu_times[300];
    int cpu_time_count = 0;
    int cpu_time_pos = 0;
    int perf_logged = 0;
    double fps = 0.0;
    double fps_p95 = 0.0;

    while (!bsg_window_should_close(win)) {
        BsgEvent ev;
        while (bsg_window_poll(win, &ev)) {
            app_handle_event(&a, &ev);
        }
        if (bsg_window_should_close(win)) {
            break;
        }

        double now = bsg_time_seconds();
        double raw = last_frame > 0.0 ? now - last_frame : 0.0;
        if (raw < 0.0) {
            raw = 0.0;
        }
        if (raw > 0.25) {
            raw = 0.25;
        }
        last_frame = now;
        float dt = (float)(raw > 0.05 ? 0.05 : raw);

        double cpu_start = bsg_time_seconds();
        if (!a.fly_enabled) {
            bs_api.camera_tick(world, dt, a.pointer_hold ? 1u : 0u);
        }
        int32_t substeps = bs_api.physics_step(world, dt);
        bs_api.anim_update(world, dt);
        if (substeps >= 0) {
            a.last_substeps = (int)substeps;
        }

        int w = bsg_window_width(win);
        int h = bsg_window_height(win);
        a.width = w;
        a.height = h;
        if (w <= 0 || h <= 0) {
            bsg_sleep_ms(1);
            continue;
        }
        bs_api.set_viewport(world, (uint32_t)w, (uint32_t)h);
        int32_t words = bs_api.build_frame(world, (uint32_t)w, (uint32_t)h, 1, a.frame, BSG_FRAME_MAX_WORDS);
        if (words < 0) {
            bsg_sleep_ms(1);
            continue;
        }
        if (a.frame[0] != (float)BSG_FRAME_VERSION) {
            bsg_sleep_ms(1);
            continue;
        }
        bsg_renderer_sync_meshes(renderer, world);
        if (bsg_renderer_render(renderer, world, a.frame, a.selection, w, h) != 0) {
            if (!a.render_error_shown) {
                a.render_error_shown = 1;
                fprintf(stderr, "Render error: OpenGL draw failed\n");
            }
            continue;
        }

        if (hud) {
            BsHudState hs;
            memset(&hs, 0, sizeof(hs));
            float st[40];
            if (bs_api.world_state(world, st, 40) == 0) {
                hs.paused = st[0] > 0.5f;
                int view = (int)st[8];
                if (view < 0 || view > 3) {
                    view = 0;
                }
                hs.view_mode = view;
                hs.auto_orbit = st[10] > 0.5f;
                hs.fly_enabled = a.fly_enabled;
                hs.entities = (int)st[13];
                hs.bodies = (int)st[15];
            }
            hs.substeps = a.last_substeps;
            if (a.selection >= 0) {
                float e[40];
                if (bs_api.entity_read(world, a.selection, e, 40) == 0 && e[0] > 0.5f) {
                    uint8_t name[64];
                    int32_t len = bs_api.entity_name(world, a.selection, name, sizeof(name) - 1);
                    if (len >= 0) {
                        if (len > (int32_t)(sizeof(name) - 1)) {
                            len = (int32_t)(sizeof(name) - 1);
                        }
                        name[len] = 0;
                        snprintf(hs.selection, sizeof(hs.selection), "%s", (const char *)name);
                    }
                }
            }
            hs.has_fps = fps > 0.0;
            hs.fps = fps;
            hs.p95_ms = fps_p95;
            hs.pointer_x = a.mouse_x;
            hs.pointer_y = a.mouse_y;
            hs.pointer_down = a.hud_hover_down;
            hs.visible = a.hud_visible;
            bsg_hud_draw(hud, w, h, &hs);
        }
        cpu_times[cpu_time_pos] = (bsg_time_seconds() - cpu_start) * 1000.0;
        cpu_time_pos = (cpu_time_pos + 1) % 300;
        if (cpu_time_count < 300) {
            cpu_time_count++;
        }
        bsg_window_swap(win);

        if (raw > 0.0) {
            frame_times[frame_time_pos] = raw * 1000.0;
            frame_time_pos = (frame_time_pos + 1) % 300;
            if (frame_time_count < 300) {
                frame_time_count++;
            }
        }
        if (hud_update == 0.0) {
            hud_update = now;
        }
        if (now - hud_update >= 0.5) {
            double avg_ms = 0.0;
            double p95_ms = 0.0;
            double max_ms = 0.0;
            frame_stats(frame_times, frame_time_count, &avg_ms, &p95_ms, &max_ms);
            fps = avg_ms > 0.0 ? 1000.0 / avg_ms : 0.0;
            fps_p95 = p95_ms;
            hud_update = now;
            if (frame_time_count >= 300 && !perf_logged) {
                perf_logged = 1;
                printf("perf: frames=300 avg_ms=%.2f p95_ms=%.2f max_ms=%.2f fps=%.1f substeps=%d\n", avg_ms, p95_ms,
                       max_ms, fps, a.last_substeps);
                double cpu_avg = 0.0, cpu_p95 = 0.0, cpu_max = 0.0;
                frame_stats(cpu_times, cpu_time_count, &cpu_avg, &cpu_p95, &cpu_max);
                printf("perf-detail: cpu_avg_ms=%.3f cpu_p95_ms=%.3f shadow_passes=%llu shadow_skips=%llu\n", cpu_avg,
                       cpu_p95, bsg_renderer_shadow_passes(renderer), bsg_renderer_shadow_skips(renderer));
                fflush(stdout);
            }
        }
    }

    free(a.frame);
    bsg_hud_destroy(hud);
    bsg_renderer_destroy(renderer);
    bsg_window_destroy(win);
    return 0;
}

int main(int argc, char **argv) {
    CLOptions opt;
    int parseCode = parse_args(argc, argv, &opt);
    if (parseCode != 0) {
        return parseCode;
    }

    char err[1024];
    if (bsg_platform_init(err, sizeof(err)) != 0) {
        fprintf(stderr, "%s\n", err[0] ? err : "Platform initialization failed");
        return BSG_ERR_GL;
    }
    err[0] = 0;
    if (bs_api_load(err, sizeof(err)) != 0) {
        fprintf(stderr, "%s\n", err[0] ? err : "Could not load the engine API");
        bsg_platform_shutdown();
        return BSG_ERR_GL;
    }

    struct bloodstone_World *world = bs_world_create();
    if (!world) {
        fprintf(stderr, "Could not allocate the World\n");
        bsg_platform_shutdown();
        return 5;
    }
    int32_t rc = bs_api.world_init(world);
    if (rc != 0) {
        fprintf(stderr, "World initialization failed: %s\n", bs_error_message(rc));
        bsg_aligned_free(world);
        bsg_platform_shutdown();
        return 5;
    }
    int setupCode = bs_setup_world(world, &opt);
    if (setupCode != 0) {
        bsg_aligned_free(world);
        bsg_platform_shutdown();
        return setupCode;
    }

    int code;
    if (opt.offscreenPath) {
        code = run_offscreen(world, &opt);
    } else {
        code = run_windowed(world, &opt);
    }
    bsg_aligned_free(world);
    bsg_platform_shutdown();
    return code;
}
