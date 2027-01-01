#include "glplatform.h"

#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <wayland-client.h>
#include <wayland-egl.h>
#include <libdecor.h>
#include <xkbcommon/xkbcommon.h>

#include <dlfcn.h>
#include <poll.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <linux/input-event-codes.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

#define BSG_EGL_PLATFORM_WAYLAND_KHR 0x3138u
#define BSG_EGL_PLATFORM_SURFACELESS_MESA 0x31DDu

#define BSG_EV_QUEUE 256

struct BsgWindow {
    int width;
    int height;
    int should_close;
    int visible;
    int surfaceless;

    struct wl_display *display;
    struct wl_registry *registry;
    struct wl_compositor *compositor;
    struct wl_seat *seat;
    struct wl_keyboard *keyboard;
    struct wl_pointer *pointer;
    struct wl_surface *surface;
    struct xkb_context *xkb_ctx;
    struct xkb_keymap *keymap;
    struct xkb_state *xkb_state;
    struct wl_egl_window *egl_window;
    struct libdecor *decor;
    struct libdecor_frame *frame;

    EGLDisplay egl_display;
    EGLContext egl_ctx;
    EGLSurface egl_surface;

    double mouse_x;
    double mouse_y;
    double wheel_accum;
    int key_down[512];

    BsgEvent queue[BSG_EV_QUEUE];
    int q_head;
    int q_count;
};

static void *g_gl_handle = NULL;
static void *g_egl_handle = NULL;

static void *get_egl_proc(const char *name) {
    void *p = (void *)eglGetProcAddress(name);
    if (!p && g_egl_handle) {
        p = dlsym(g_egl_handle, name);
    }
    return p;
}

int bsg_platform_init(char *err, size_t err_cap) {
    (void)err;
    (void)err_cap;
    if (!g_gl_handle) {
        g_gl_handle = dlopen("libGL.so.1", RTLD_LAZY | RTLD_GLOBAL);
    }
    if (!g_egl_handle) {
        g_egl_handle = dlopen("libEGL.so.1", RTLD_LAZY | RTLD_GLOBAL);
    }
    return 0;
}

void bsg_platform_shutdown(void) {
    if (g_egl_handle) {
        dlclose(g_egl_handle);
        g_egl_handle = NULL;
    }
    if (g_gl_handle) {
        dlclose(g_gl_handle);
        g_gl_handle = NULL;
    }
}

int bsg_platform_has_window(void) {
    struct wl_display *dpy = wl_display_connect(NULL);
    if (!dpy) {
        return 0;
    }
    wl_display_disconnect(dpy);
    return 1;
}

static int map_keysym(xkb_keysym_t ks) {
    if (ks >= XKB_KEY_A && ks <= XKB_KEY_Z) {
        ks = ks - XKB_KEY_A + XKB_KEY_a;
    }
    switch (ks) {
        case XKB_KEY_space:
            return BSG_KEY_SPACE;
        case XKB_KEY_Escape:
            return BSG_KEY_ESCAPE;
        case XKB_KEY_period:
            return BSG_KEY_DOT;
        case XKB_KEY_r:
            return BSG_KEY_R;
        case XKB_KEY_a:
            return BSG_KEY_A;
        case XKB_KEY_h:
            return BSG_KEY_H;
        case XKB_KEY_1:
            return BSG_KEY_1;
        case XKB_KEY_2:
            return BSG_KEY_2;
        case XKB_KEY_3:
            return BSG_KEY_3;
        case XKB_KEY_4:
            return BSG_KEY_4;
        default:
            return BSG_KEY_OTHER;
    }
}

static void q_push(BsgWindow *w, const BsgEvent *ev) {
    if (w->q_count >= BSG_EV_QUEUE) {
        return;
    }
    int tail = (w->q_head + w->q_count) % BSG_EV_QUEUE;
    w->queue[tail] = *ev;
    w->q_count++;
}

static int shift_active(struct BsgWindow *w) {
    if (!w->xkb_state) {
        return 0;
    }
    return xkb_state_mod_name_is_active(w->xkb_state, XKB_MOD_NAME_SHIFT, XKB_STATE_MODS_EFFECTIVE);
}

static void keyboard_handle_keymap(void *data, struct wl_keyboard *kb, uint32_t format, int fd, uint32_t size) {
    (void)kb;
    (void)format;
    BsgWindow *w = (BsgWindow *)data;
    if (size == 0) {
        close(fd);
        return;
    }
    char *map = (char *)mmap(NULL, size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);
    if (map == MAP_FAILED) {
        return;
    }
    if (!w->xkb_ctx) {
        w->xkb_ctx = xkb_context_new(XKB_CONTEXT_NO_FLAGS);
    }
    if (w->xkb_ctx) {
        if (w->keymap) {
            xkb_keymap_unref(w->keymap);
        }
        if (w->xkb_state) {
            xkb_state_unref(w->xkb_state);
        }
        w->keymap = xkb_keymap_new_from_string(w->xkb_ctx, map, XKB_KEYMAP_FORMAT_TEXT_V1,
                                               XKB_KEYMAP_COMPILE_NO_FLAGS);
        if (w->keymap) {
            w->xkb_state = xkb_state_new(w->keymap);
        }
    }
    munmap(map, size);
}

static void keyboard_handle_enter(void *data, struct wl_keyboard *kb, uint32_t serial, struct wl_surface *surface,
                                  struct wl_array *keys) {
    (void)data;
    (void)kb;
    (void)serial;
    (void)surface;
    (void)keys;
}

static void keyboard_handle_leave(void *data, struct wl_keyboard *kb, uint32_t serial, struct wl_surface *surface) {
    (void)data;
    (void)kb;
    (void)serial;
    (void)surface;
}

static void keyboard_handle_key(void *data, struct wl_keyboard *kb, uint32_t serial, uint32_t time, uint32_t key,
                                uint32_t state) {
    (void)kb;
    (void)serial;
    (void)time;
    BsgWindow *w = (BsgWindow *)data;
    if (!w->xkb_state) {
        return;
    }
    xkb_keycode_t kc = key + 8;
    xkb_keysym_t sym = xkb_state_key_get_one_sym(w->xkb_state, kc);
    int was_down = kc < 512 ? w->key_down[kc] : 0;
    if (state == WL_KEYBOARD_KEY_STATE_PRESSED) {
        if (kc < 512) {
            w->key_down[kc] = 1;
        }
        xkb_state_update_key(w->xkb_state, kc, XKB_KEY_DOWN);
        BsgEvent ev;
        memset(&ev, 0, sizeof(ev));
        ev.type = BSG_EV_KEY;
        ev.key = map_keysym(sym);
        ev.repeat = was_down;
        ev.shift = shift_active(w);
        ev.x = w->mouse_x;
        ev.y = w->mouse_y;
        q_push(w, &ev);
    } else {
        if (kc < 512) {
            w->key_down[kc] = 0;
        }
        xkb_state_update_key(w->xkb_state, kc, XKB_KEY_UP);
    }
}

static void keyboard_handle_modifiers(void *data, struct wl_keyboard *kb, uint32_t serial, uint32_t mods_depressed,
                                      uint32_t mods_latched, uint32_t mods_locked, uint32_t group) {
    (void)kb;
    (void)serial;
    BsgWindow *w = (BsgWindow *)data;
    if (w->xkb_state) {
        xkb_state_update_mask(w->xkb_state, mods_depressed, mods_latched, mods_locked, 0, 0, group);
    }
}

static void keyboard_handle_repeat_info(void *data, struct wl_keyboard *kb, int32_t rate, int32_t delay) {
    (void)data;
    (void)kb;
    (void)rate;
    (void)delay;
}

static const struct wl_keyboard_listener keyboard_listener = {
    keyboard_handle_keymap,
    keyboard_handle_enter,
    keyboard_handle_leave,
    keyboard_handle_key,
    keyboard_handle_modifiers,
    keyboard_handle_repeat_info,
};

static void pointer_handle_enter(void *data, struct wl_pointer *pointer, uint32_t serial, struct wl_surface *surface,
                                 wl_fixed_t sx, wl_fixed_t sy) {
    (void)pointer;
    (void)serial;
    (void)surface;
    BsgWindow *w = (BsgWindow *)data;
    w->mouse_x = wl_fixed_to_double(sx);
    w->mouse_y = wl_fixed_to_double(sy);
}

static void pointer_handle_leave(void *data, struct wl_pointer *pointer, uint32_t serial,
                                 struct wl_surface *surface) {
    (void)data;
    (void)pointer;
    (void)serial;
    (void)surface;
}

static void pointer_handle_motion(void *data, struct wl_pointer *pointer, uint32_t time, wl_fixed_t sx,
                                  wl_fixed_t sy) {
    (void)pointer;
    (void)time;
    BsgWindow *w = (BsgWindow *)data;
    w->mouse_x = wl_fixed_to_double(sx);
    w->mouse_y = wl_fixed_to_double(sy);
    BsgEvent ev;
    memset(&ev, 0, sizeof(ev));
    ev.type = BSG_EV_MOUSE_MOVE;
    ev.shift = shift_active(w);
    ev.x = w->mouse_x;
    ev.y = w->mouse_y;
    q_push(w, &ev);
}

static void pointer_handle_button(void *data, struct wl_pointer *pointer, uint32_t serial, uint32_t time,
                                  uint32_t button, uint32_t state) {
    (void)pointer;
    (void)serial;
    (void)time;
    BsgWindow *w = (BsgWindow *)data;
    int btn = -1;
    if (button == BTN_LEFT) {
        btn = 0;
    } else if (button == BTN_RIGHT) {
        btn = 1;
    }
    if (btn < 0) {
        return;
    }
    BsgEvent ev;
    memset(&ev, 0, sizeof(ev));
    ev.type = state == WL_POINTER_BUTTON_STATE_PRESSED ? BSG_EV_MOUSE_DOWN : BSG_EV_MOUSE_UP;
    ev.button = btn;
    ev.shift = shift_active(w);
    ev.x = w->mouse_x;
    ev.y = w->mouse_y;
    q_push(w, &ev);
}

static void pointer_handle_axis(void *data, struct wl_pointer *pointer, uint32_t time, uint32_t axis,
                                wl_fixed_t value) {
    (void)pointer;
    (void)time;
    BsgWindow *w = (BsgWindow *)data;
    if (axis != WL_POINTER_AXIS_VERTICAL_SCROLL) {
        return;
    }
    w->wheel_accum += wl_fixed_to_double(value) / 120.0;
}

static void pointer_handle_frame(void *data, struct wl_pointer *pointer) {
    (void)pointer;
    BsgWindow *w = (BsgWindow *)data;
    if (w->wheel_accum != 0.0) {
        BsgEvent ev;
        memset(&ev, 0, sizeof(ev));
        ev.type = BSG_EV_WHEEL;
        ev.dy = w->wheel_accum;
        ev.x = w->mouse_x;
        ev.y = w->mouse_y;
        q_push(w, &ev);
        w->wheel_accum = 0.0;
    }
}

static void pointer_handle_axis_source(void *data, struct wl_pointer *pointer, uint32_t axis_source) {
    (void)data;
    (void)pointer;
    (void)axis_source;
}

static void pointer_handle_axis_stop(void *data, struct wl_pointer *pointer, uint32_t time, uint32_t axis) {
    (void)data;
    (void)pointer;
    (void)time;
    (void)axis;
}

static void pointer_handle_axis_discrete(void *data, struct wl_pointer *pointer, uint32_t axis, int32_t discrete) {
    (void)data;
    (void)pointer;
    (void)axis;
    (void)discrete;
}

static const struct wl_pointer_listener pointer_listener = {
    pointer_handle_enter,
    pointer_handle_leave,
    pointer_handle_motion,
    pointer_handle_button,
    pointer_handle_axis,
    pointer_handle_frame,
    pointer_handle_axis_source,
    pointer_handle_axis_stop,
    pointer_handle_axis_discrete,
};

static void seat_handle_capabilities(void *data, struct wl_seat *seat, uint32_t caps) {
    BsgWindow *w = (BsgWindow *)data;
    if ((caps & WL_SEAT_CAPABILITY_KEYBOARD) && !w->keyboard) {
        w->keyboard = wl_seat_get_keyboard(seat);
        wl_keyboard_add_listener(w->keyboard, &keyboard_listener, w);
    } else if (!(caps & WL_SEAT_CAPABILITY_KEYBOARD) && w->keyboard) {
        wl_keyboard_destroy(w->keyboard);
        w->keyboard = NULL;
    }
    if ((caps & WL_SEAT_CAPABILITY_POINTER) && !w->pointer) {
        w->pointer = wl_seat_get_pointer(seat);
        wl_pointer_add_listener(w->pointer, &pointer_listener, w);
    } else if (!(caps & WL_SEAT_CAPABILITY_POINTER) && w->pointer) {
        wl_pointer_destroy(w->pointer);
        w->pointer = NULL;
    }
}

static void seat_handle_name(void *data, struct wl_seat *seat, const char *name) {
    (void)data;
    (void)seat;
    (void)name;
}

static const struct wl_seat_listener seat_listener = {
    seat_handle_capabilities,
    seat_handle_name,
};

static void registry_handle_global(void *data, struct wl_registry *registry, uint32_t id, const char *iface,
                                   uint32_t version) {
    BsgWindow *w = (BsgWindow *)data;
    if (strcmp(iface, "wl_compositor") == 0) {
        w->compositor = (struct wl_compositor *)wl_registry_bind(registry, id, &wl_compositor_interface, 1);
    } else if (strcmp(iface, "wl_seat") == 0) {
        w->seat = (struct wl_seat *)wl_registry_bind(registry, id, &wl_seat_interface, 5);
        if (w->seat) {
            wl_seat_add_listener(w->seat, &seat_listener, w);
        }
    }
    (void)version;
}

static void registry_handle_global_remove(void *data, struct wl_registry *registry, uint32_t id) {
    (void)data;
    (void)registry;
    (void)id;
}

static const struct wl_registry_listener registry_listener = {
    registry_handle_global,
    registry_handle_global_remove,
};

static void decor_handle_error(struct libdecor *context, enum libdecor_error error, const char *message) {
    (void)context;
    (void)error;
    (void)message;
}

static struct libdecor_interface decor_interface = {
    decor_handle_error,
};

static void frame_handle_configure(struct libdecor_frame *frame, struct libdecor_configuration *configuration,
                                   void *user_data) {
    BsgWindow *w = (BsgWindow *)user_data;
    int width = w->width;
    int height = w->height;
    libdecor_configuration_get_content_size(configuration, frame, &width, &height);
    struct libdecor_state *state = libdecor_state_new(width, height);
    if (state) {
        libdecor_frame_commit(frame, state, configuration);
        libdecor_state_free(state);
    }
    if (width != w->width || height != w->height) {
        w->width = width;
        w->height = height;
        if (w->egl_window) {
            wl_egl_window_resize(w->egl_window, width, height, 0, 0);
        }
        BsgEvent ev;
        memset(&ev, 0, sizeof(ev));
        ev.type = BSG_EV_RESIZE;
        ev.width = width;
        ev.height = height;
        q_push(w, &ev);
    }
}

static void frame_handle_close(struct libdecor_frame *frame, void *user_data) {
    (void)frame;
    BsgWindow *w = (BsgWindow *)user_data;
    w->should_close = 1;
}

static void frame_handle_commit(struct libdecor_frame *frame, void *user_data) {
    (void)frame;
    (void)user_data;
}

static void frame_handle_dismiss_popup(struct libdecor_frame *frame, const char *seat_name, void *user_data) {
    (void)frame;
    (void)seat_name;
    (void)user_data;
}

static struct libdecor_frame_interface frame_interface = {
    frame_handle_configure,
    frame_handle_close,
    frame_handle_commit,
    frame_handle_dismiss_popup,
};

static EGLConfig choose_config(EGLDisplay dpy, EGLint surface_type) {
    const EGLint cfg_attrs[] = {EGL_SURFACE_TYPE,
                                surface_type,
                                EGL_RENDERABLE_TYPE,
                                EGL_OPENGL_BIT,
                                EGL_RED_SIZE,
                                8,
                                EGL_GREEN_SIZE,
                                8,
                                EGL_BLUE_SIZE,
                                8,
                                EGL_ALPHA_SIZE,
                                8,
                                EGL_DEPTH_SIZE,
                                24,
                                EGL_NONE};
    EGLConfig cfg;
    EGLint ncfg = 0;
    if (eglChooseConfig(dpy, cfg_attrs, &cfg, 1, &ncfg) && ncfg >= 1) {
        return cfg;
    }
    return (EGLConfig)0;
}

static EGLContext create_gl33_context(EGLDisplay dpy, EGLConfig cfg) {
    eglBindAPI(EGL_OPENGL_API);
    const EGLint ctx_attrs[] = {EGL_CONTEXT_MAJOR_VERSION,
                                3,
                                EGL_CONTEXT_MINOR_VERSION,
                                3,
                                EGL_CONTEXT_OPENGL_PROFILE_MASK,
                                EGL_CONTEXT_OPENGL_CORE_PROFILE_BIT,
                                EGL_NONE};
    return eglCreateContext(dpy, cfg, EGL_NO_CONTEXT, ctx_attrs);
}

static BsgWindow *create_surfaceless(int width, int height, char *err, size_t err_cap) {
    BsgWindow *w = (BsgWindow *)calloc(1, sizeof(BsgWindow));
    if (!w) {
        snprintf(err, err_cap, "Could not allocate the window structure");
        return NULL;
    }
    w->width = width;
    w->height = height;
    w->surfaceless = 1;
    w->egl_display = EGL_NO_DISPLAY;
    w->egl_ctx = EGL_NO_CONTEXT;
    w->egl_surface = EGL_NO_SURFACE;

    EGLDisplay dpy = EGL_NO_DISPLAY;
    PFNEGLGETPLATFORMDISPLAYPROC get_platform = (PFNEGLGETPLATFORMDISPLAYPROC)(intptr_t)get_egl_proc("eglGetPlatformDisplay");
    if (!get_platform) {
        get_platform = (PFNEGLGETPLATFORMDISPLAYPROC)(intptr_t)get_egl_proc("eglGetPlatformDisplayEXT");
    }
    if (get_platform) {
        dpy = get_platform(BSG_EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, NULL);
    }
    if (dpy == EGL_NO_DISPLAY) {
        dpy = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    }
    if (dpy == EGL_NO_DISPLAY || !eglInitialize(dpy, NULL, NULL)) {
        snprintf(err, err_cap, "Could not initialize EGL (surfaceless)");
        free(w);
        return NULL;
    }
    w->egl_display = dpy;

    EGLConfig cfg = choose_config(dpy, EGL_PBUFFER_BIT);
    if (cfg == (EGLConfig)0) {
        cfg = EGL_NO_CONFIG_KHR;
    }
    w->egl_ctx = create_gl33_context(dpy, cfg);
    if (w->egl_ctx == EGL_NO_CONTEXT) {
        snprintf(err, err_cap, "Could not create an OpenGL 3.3 core context (EGL)");
        eglTerminate(dpy);
        free(w);
        return NULL;
    }
    const EGLint pbuf_attrs[] = {EGL_WIDTH, 64, EGL_HEIGHT, 64, EGL_NONE};
    w->egl_surface = eglCreatePbufferSurface(dpy, cfg, pbuf_attrs);
    if (w->egl_surface == EGL_NO_SURFACE || !eglMakeCurrent(dpy, w->egl_surface, w->egl_surface, w->egl_ctx)) {
        // EGL_KHR_surfaceless_context: no surface needed for FBO rendering
        if (!w->egl_surface || !eglMakeCurrent(dpy, EGL_NO_SURFACE, EGL_NO_SURFACE, w->egl_ctx)) {
            snprintf(err, err_cap, "Could not make the OpenGL context current (surfaceless)");
            eglDestroyContext(dpy, w->egl_ctx);
            eglTerminate(dpy);
            free(w);
            return NULL;
        }
        w->egl_surface = EGL_NO_SURFACE;
    }
    return w;
}

BsgWindow *bsg_window_create(int width, int height, const char *title, int visible, char *err, size_t err_cap) {
    if (!visible) {
        return create_surfaceless(width, height, err, err_cap);
    }
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) {
        snprintf(err, err_cap, "Could not connect to the Wayland display (check WAYLAND_DISPLAY)");
        return NULL;
    }
    BsgWindow *w = (BsgWindow *)calloc(1, sizeof(BsgWindow));
    if (!w) {
        snprintf(err, err_cap, "Could not allocate the window structure");
        wl_display_disconnect(display);
        return NULL;
    }
    w->display = display;
    w->width = width;
    w->height = height;
    w->visible = 1;
    w->egl_display = EGL_NO_DISPLAY;
    w->egl_ctx = EGL_NO_CONTEXT;
    w->egl_surface = EGL_NO_SURFACE;

    w->registry = wl_display_get_registry(display);
    wl_registry_add_listener(w->registry, &registry_listener, w);
    wl_display_roundtrip(display);
    if (!w->compositor) {
        snprintf(err, err_cap, "Compositor does not provide wl_compositor");
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }

    w->decor = libdecor_new(display, &decor_interface);
    if (!w->decor) {
        snprintf(err, err_cap, "Could not initialize libdecor");
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }

    w->surface = wl_compositor_create_surface(w->compositor);
    if (!w->surface) {
        snprintf(err, err_cap, "Could not create a Wayland surface");
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }

    w->frame = libdecor_decorate(w->decor, w->surface, &frame_interface, w);
    if (!w->frame) {
        snprintf(err, err_cap, "Could not decorate the Wayland surface");
        wl_surface_destroy(w->surface);
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }
    libdecor_frame_set_title(w->frame, title ? title : "Bloodstone");
    libdecor_frame_set_app_id(w->frame, "dev.bloodstone.gl");
    libdecor_frame_set_min_content_size(w->frame, 640, 400);
    libdecor_frame_set_capabilities(w->frame,
                                    LIBDECOR_ACTION_MOVE | LIBDECOR_ACTION_RESIZE |
                                        LIBDECOR_ACTION_FULLSCREEN | LIBDECOR_ACTION_MINIMIZE | LIBDECOR_ACTION_CLOSE);

    EGLDisplay egl_display = EGL_NO_DISPLAY;
    PFNEGLGETPLATFORMDISPLAYPROC get_platform = (PFNEGLGETPLATFORMDISPLAYPROC)(intptr_t)get_egl_proc("eglGetPlatformDisplay");
    if (get_platform) {
        egl_display = get_platform(BSG_EGL_PLATFORM_WAYLAND_KHR, display, NULL);
    }
    if (egl_display == EGL_NO_DISPLAY) {
        egl_display = eglGetDisplay((EGLNativeDisplayType)display);
    }
    if (egl_display == EGL_NO_DISPLAY || !eglInitialize(egl_display, NULL, NULL)) {
        snprintf(err, err_cap, "Could not initialize EGL on Wayland");
        libdecor_frame_unref(w->frame);
        wl_surface_destroy(w->surface);
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }
    w->egl_display = egl_display;

    EGLConfig cfg = choose_config(egl_display, EGL_WINDOW_BIT);
    if (cfg == (EGLConfig)0) {
        snprintf(err, err_cap, "No EGL config found (Wayland)");
        eglTerminate(egl_display);
        libdecor_frame_unref(w->frame);
        wl_surface_destroy(w->surface);
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }
    w->egl_ctx = create_gl33_context(egl_display, cfg);
    if (w->egl_ctx == EGL_NO_CONTEXT) {
        snprintf(err, err_cap, "Could not create an OpenGL 3.3 core context (EGL/Wayland)");
        eglTerminate(egl_display);
        libdecor_frame_unref(w->frame);
        wl_surface_destroy(w->surface);
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }

    w->egl_window = wl_egl_window_create(w->surface, width, height);
    if (!w->egl_window) {
        snprintf(err, err_cap, "Could not create the wl_egl_window");
        eglDestroyContext(egl_display, w->egl_ctx);
        eglTerminate(egl_display);
        libdecor_frame_unref(w->frame);
        wl_surface_destroy(w->surface);
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }
    w->egl_surface = eglCreateWindowSurface(egl_display, cfg, (EGLNativeWindowType)w->egl_window, NULL);
    if (w->egl_surface == EGL_NO_SURFACE || !eglMakeCurrent(egl_display, w->egl_surface, w->egl_surface, w->egl_ctx)) {
        snprintf(err, err_cap, "Could not make the OpenGL context current (Wayland)");
        wl_egl_window_destroy(w->egl_window);
        eglDestroyContext(egl_display, w->egl_ctx);
        eglTerminate(egl_display);
        libdecor_frame_unref(w->frame);
        wl_surface_destroy(w->surface);
        libdecor_unref(w->decor);
        free(w);
        wl_display_disconnect(display);
        return NULL;
    }
    eglSwapInterval(egl_display, 1);

    libdecor_frame_map(w->frame);
    wl_surface_commit(w->surface);
    wl_display_roundtrip(display);
    return w;
}

void bsg_window_destroy(BsgWindow *w) {
    if (!w) {
        return;
    }
    if (w->egl_display != EGL_NO_DISPLAY) {
        eglMakeCurrent(w->egl_display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (w->egl_surface != EGL_NO_SURFACE) {
            eglDestroySurface(w->egl_display, w->egl_surface);
        }
        if (w->egl_ctx != EGL_NO_CONTEXT) {
            eglDestroyContext(w->egl_display, w->egl_ctx);
        }
        eglTerminate(w->egl_display);
    }
    if (w->egl_window) {
        wl_egl_window_destroy(w->egl_window);
    }
    if (w->keyboard) {
        wl_keyboard_destroy(w->keyboard);
    }
    if (w->pointer) {
        wl_pointer_destroy(w->pointer);
    }
    if (w->xkb_state) {
        xkb_state_unref(w->xkb_state);
    }
    if (w->keymap) {
        xkb_keymap_unref(w->keymap);
    }
    if (w->xkb_ctx) {
        xkb_context_unref(w->xkb_ctx);
    }
    if (w->frame) {
        libdecor_frame_unref(w->frame);
    }
    if (w->surface) {
        wl_surface_destroy(w->surface);
    }
    if (w->decor) {
        libdecor_unref(w->decor);
    }
    if (w->seat) {
        wl_seat_destroy(w->seat);
    }
    if (w->registry) {
        wl_registry_destroy(w->registry);
    }
    if (w->compositor) {
        wl_compositor_destroy(w->compositor);
    }
    if (w->display) {
        wl_display_disconnect(w->display);
    }
    free(w);
}

static void wl_pump(BsgWindow *w) {
    if (!w->display) {
        return;
    }
    while (wl_display_prepare_read(w->display) != 0) {
        wl_display_dispatch_pending(w->display);
    }
    wl_display_flush(w->display);
    struct pollfd pfd;
    pfd.fd = wl_display_get_fd(w->display);
    pfd.events = POLLIN;
    pfd.revents = 0;
    poll(&pfd, 1, 0);
    wl_display_read_events(w->display);
    wl_display_dispatch_pending(w->display);
    if (w->decor) {
        libdecor_dispatch(w->decor, 0);
    }
}

int bsg_window_poll(BsgWindow *w, BsgEvent *ev) {
    if (!w || w->surfaceless) {
        return 0;
    }
    if (w->q_count == 0) {
        wl_pump(w);
    }
    if (w->q_count == 0) {
        return 0;
    }
    *ev = w->queue[w->q_head];
    w->q_head = (w->q_head + 1) % BSG_EV_QUEUE;
    w->q_count--;
    return 1;
}

void bsg_window_swap(BsgWindow *w) {
    if (!w || w->egl_display == EGL_NO_DISPLAY || w->egl_surface == EGL_NO_SURFACE) {
        return;
    }
    eglSwapBuffers(w->egl_display, w->egl_surface);
}

int bsg_window_width(const BsgWindow *w) {
    return w ? w->width : 0;
}

int bsg_window_height(const BsgWindow *w) {
    return w ? w->height : 0;
}

int bsg_window_should_close(const BsgWindow *w) {
    return w ? w->should_close : 0;
}

void *bsg_get_proc(const char *name) {
    void *p = (void *)eglGetProcAddress(name);
    if (!p) {
        p = dlsym(RTLD_DEFAULT, name);
    }
    if (!p && g_gl_handle) {
        p = dlsym(g_gl_handle, name);
    }
    if (!p && g_egl_handle) {
        p = dlsym(g_egl_handle, name);
    }
    return p;
}

double bsg_time_seconds(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec * 1e-9;
}

void bsg_sleep_ms(int ms) {
    if (ms <= 0) {
        return;
    }
    struct timespec ts;
    ts.tv_sec = ms / 1000;
    ts.tv_nsec = (long)(ms % 1000) * 1000000L;
    nanosleep(&ts, NULL);
}

int bsg_exe_dir(char *out, size_t cap) {
    char buf[4096];
    ssize_t n = readlink("/proc/self/exe", buf, sizeof(buf) - 1);
    if (n <= 0) {
        return -1;
    }
    buf[n] = 0;
    int i = (int)n - 1;
    while (i >= 0 && buf[i] != '/') {
        i--;
    }
    if (i < 0 || (size_t)i + 1 > cap) {
        return -1;
    }
    memcpy(out, buf, (size_t)i);
    out[i] = 0;
    return 0;
}

void *bsg_aligned_alloc(size_t size, size_t align) {
    void *p = NULL;
    if (align < sizeof(void *)) {
        align = sizeof(void *);
    }
    if (posix_memalign(&p, align, size) != 0) {
        return NULL;
    }
    return p;
}

void bsg_aligned_free(void *p) {
    free(p);
}
