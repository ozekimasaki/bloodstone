#include "glplatform.h"

#include <mach-o/dyld.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef struct _CGLContextObject *CGLContextObj;
typedef struct _CGLPixelFormatObject *CGLPixelFormatObj;
typedef int CGLError;
typedef int GLintC;

extern CGLError CGLChoosePixelFormat(const int *attribs, CGLPixelFormatObj *pix, GLintC *npix);
extern CGLError CGLCreateContext(CGLPixelFormatObj pix, CGLContextObj share, CGLContextObj *ctx);
extern CGLError CGLDestroyContext(CGLContextObj ctx);
extern CGLError CGLDestroyPixelFormat(CGLPixelFormatObj pix);
extern CGLError CGLSetCurrentContext(CGLContextObj ctx);

enum {
    kCGLPFAAllRenderers = 1,
    kCGLPFADoubleBuffer = 5,
    kCGLPFAColorSize = 8,
    kCGLPFADepthSize = 12,
    kCGLPFAOpenGLProfile = 99,
    kCGLOGLPVersion_3_2_Core = 0x3200,
};

extern void *dlopen(const char *path, int mode);
extern void *dlsym(void *handle, const char *name);
extern char *dlerror(void);
#define BSG_RTLD_LAZY 0x1
#define BSG_RTLD_LOCAL 0x4

struct BsgWindow {
    CGLContextObj ctx;
    int width;
    int height;
    char title[128];
    int visible;
};

static int g_inited = 0;
static void *g_gl_handle = NULL;

int bsg_platform_init(char *err, size_t err_cap) {
    if (!g_inited) {
        g_gl_handle = dlopen("/System/Library/Frameworks/OpenGL.framework/OpenGL", BSG_RTLD_LAZY | BSG_RTLD_LOCAL);
    }
    g_inited = 1;
    (void)err;
    (void)err_cap;
    return 0;
}

void bsg_platform_shutdown(void) {}

int bsg_platform_has_window(void) {
    return 0;
}

BsgWindow *bsg_window_create(int width, int height, const char *title, int visible, char *err, size_t err_cap) {
    if (visible) {
        snprintf(err, err_cap,
                 "The OpenGL host on macOS is offscreen-only. Use the Metal viewer (bloodstone-view) for a window.");
        return NULL;
    }
    const int attribs[] = {
        kCGLPFAOpenGLProfile, kCGLOGLPVersion_3_2_Core,
        kCGLPFAColorSize, 24,
        kCGLPFADepthSize, 24,
        0,
    };
    CGLPixelFormatObj pix = NULL;
    GLintC npix = 0;
    CGLError e = CGLChoosePixelFormat(attribs, &pix, &npix);
    if (e != 0 || !pix) {
        snprintf(err, err_cap, "Could not create the OpenGL 3.2 core pixel format (CGL error %d)", (int)e);
        return NULL;
    }
    CGLContextObj ctx = NULL;
    e = CGLCreateContext(pix, NULL, &ctx);
    CGLDestroyPixelFormat(pix);
    if (e != 0 || !ctx) {
        snprintf(err, err_cap, "Could not create the OpenGL context (CGL error %d)", (int)e);
        return NULL;
    }
    CGLSetCurrentContext(ctx);
    BsgWindow *w = (BsgWindow *)calloc(1, sizeof(BsgWindow));
    if (!w) {
        CGLDestroyContext(ctx);
        snprintf(err, err_cap, "Could not allocate the window structure");
        return NULL;
    }
    w->ctx = ctx;
    w->width = width;
    w->height = height;
    snprintf(w->title, sizeof(w->title), "%s", title ? title : "Bloodstone");
    w->visible = 0;
    return w;
}

void bsg_window_destroy(BsgWindow *w) {
    if (!w) {
        return;
    }
    if (w->ctx) {
        CGLSetCurrentContext(NULL);
        CGLDestroyContext(w->ctx);
    }
    free(w);
}

int bsg_window_poll(BsgWindow *w, BsgEvent *ev) {
    (void)w;
    (void)ev;
    return 0;
}

void bsg_window_swap(BsgWindow *w) {
    (void)w;
}

int bsg_window_width(const BsgWindow *w) {
    return w ? w->width : 0;
}

int bsg_window_height(const BsgWindow *w) {
    return w ? w->height : 0;
}

int bsg_window_should_close(const BsgWindow *w) {
    (void)w;
    return 0;
}

void *bsg_get_proc(const char *name) {
    void *p = g_gl_handle ? dlsym(g_gl_handle, name) : NULL;
    if (!p) {
        p = dlsym((void *)-2, name);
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
    uint32_t size = (uint32_t)cap;
    if (_NSGetExecutablePath(out, &size) != 0) {
        return -1;
    }
    int i = (int)strlen(out) - 1;
    while (i >= 0 && out[i] != '/') {
        i--;
    }
    if (i < 0) {
        return -1;
    }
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
