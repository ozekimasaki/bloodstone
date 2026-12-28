#include "glplatform.h"

#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/keysym.h>
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

typedef unsigned long GLXDrawableC;
typedef unsigned long GLXWindowC;
typedef struct __GLXFBConfigRec *GLXFBConfigC;
typedef struct __GLXcontextRec *GLXContextC;
typedef void (*GLXextFuncPtrC)(void);

extern GLXextFuncPtrC glXGetProcAddressARB(const unsigned char *name);
extern GLXFBConfigC *glXChooseFBConfig(Display *dpy, int screen, const int *attribs, int *nelements);
extern XVisualInfo *glXGetVisualFromFBConfig(Display *dpy, GLXFBConfigC config);
extern GLXWindowC glXCreateWindow(Display *dpy, GLXFBConfigC config, Window win, const int *attribs);
extern void glXDestroyWindow(Display *dpy, GLXWindowC win);
extern Bool glXMakeContextCurrent(Display *dpy, GLXDrawableC draw, GLXDrawableC read, GLXContextC ctx);
extern void glXSwapBuffers(Display *dpy, GLXDrawableC draw);
extern void glXDestroyContext(Display *dpy, GLXContextC ctx);
extern Bool XkbSetDetectableAutoRepeat(Display *dpy, Bool detectable, Bool *supported);

enum {
    BSG_GLX_RGBA_TYPE = 0x8014,
    BSG_GLX_DOUBLEBUFFER = 5,
    BSG_GLX_RED_SIZE = 8,
    BSG_GLX_GREEN_SIZE = 9,
    BSG_GLX_BLUE_SIZE = 10,
    BSG_GLX_ALPHA_SIZE = 11,
    BSG_GLX_DEPTH_SIZE = 12,
    BSG_GLX_DRAWABLE_TYPE = 0x8010,
    BSG_GLX_RENDER_TYPE = 0x8011,
    BSG_GLX_X_RENDERABLE = 0x8012,
    BSG_GLX_WINDOW_BIT = 0x00000001,
    BSG_GLX_RGBA_BIT = 0x00000001,
    BSG_GLX_CONTEXT_MAJOR_VERSION_ARB = 0x2091,
    BSG_GLX_CONTEXT_MINOR_VERSION_ARB = 0x2092,
    BSG_GLX_CONTEXT_FLAGS_ARB = 0x2094,
    BSG_GLX_CONTEXT_PROFILE_MASK_ARB = 0x9126,
    BSG_GLX_CONTEXT_CORE_PROFILE_BIT_ARB = 0x00000001,
};

typedef GLXContextC (*CreateContextAttribsFn)(Display *, GLXFBConfigC, GLXContextC, Bool, const int *);
typedef void (*SwapIntervalExtFn)(Display *, GLXDrawableC, int);

struct BsgWindow {
    Display *dpy;
    Window win;
    GLXWindowC glxwin;
    GLXContextC ctx;
    Colormap cmap;
    Atom wm_delete;
    int width;
    int height;
    int should_close;
    int visible;
    int key_down[256];
    int mouse_x;
    int mouse_y;
    SwapIntervalExtFn swap_interval;
};

static void *g_gl_handle = NULL;

int bsg_platform_init(char *err, size_t err_cap) {
    (void)err;
    (void)err_cap;
    if (!g_gl_handle) {
        g_gl_handle = dlopen("libGL.so.1", RTLD_LAZY | RTLD_GLOBAL);
    }
    return 0;
}

void bsg_platform_shutdown(void) {}

int bsg_platform_has_window(void) {
    return 1;
}

static int map_keysym(KeySym ks) {
    switch (ks) {
        case XK_space:
            return BSG_KEY_SPACE;
        case XK_Escape:
            return BSG_KEY_ESCAPE;
        case XK_period:
            return BSG_KEY_DOT;
        case XK_r:
            return BSG_KEY_R;
        case XK_a:
            return BSG_KEY_A;
        case XK_h:
            return BSG_KEY_H;
        case XK_1:
            return BSG_KEY_1;
        case XK_2:
            return BSG_KEY_2;
        case XK_3:
            return BSG_KEY_3;
        case XK_4:
            return BSG_KEY_4;
        default:
            return BSG_KEY_OTHER;
    }
}

BsgWindow *bsg_window_create(int width, int height, const char *title, int visible, char *err, size_t err_cap) {
    Display *dpy = XOpenDisplay(NULL);
    if (!dpy) {
        snprintf(err, err_cap, "Could not connect to the X11 display (check DISPLAY)");
        return NULL;
    }
    int screen = DefaultScreen(dpy);
    Bool xkb_ok = False;
    XkbSetDetectableAutoRepeat(dpy, True, &xkb_ok);

    const int fb_attribs[] = {
        BSG_GLX_X_RENDERABLE, True,
        BSG_GLX_DRAWABLE_TYPE, BSG_GLX_WINDOW_BIT,
        BSG_GLX_RENDER_TYPE, BSG_GLX_RGBA_BIT,
        BSG_GLX_RED_SIZE, 8,
        BSG_GLX_GREEN_SIZE, 8,
        BSG_GLX_BLUE_SIZE, 8,
        BSG_GLX_ALPHA_SIZE, 8,
        BSG_GLX_DEPTH_SIZE, 24,
        BSG_GLX_DOUBLEBUFFER, True,
        0,
    };
    int ncfg = 0;
    GLXFBConfigC *configs = glXChooseFBConfig(dpy, screen, fb_attribs, &ncfg);
    if (!configs || ncfg <= 0) {
        snprintf(err, err_cap, "No GLX FBConfig found (check the OpenGL driver)");
        if (configs) {
            XFree(configs);
        }
        XCloseDisplay(dpy);
        return NULL;
    }
    GLXFBConfigC cfg = configs[0];
    XFree(configs);

    CreateContextAttribsFn create_attribs = NULL;
    {
        GLXextFuncPtrC p = glXGetProcAddressARB((const unsigned char *)"glXCreateContextAttribsARB");
        memcpy(&create_attribs, &p, sizeof(p));
    }
    if (!create_attribs) {
        snprintf(err, err_cap, "Could not create an OpenGL 3.3 core context (GLX_ARB_create_context is required)");
        XCloseDisplay(dpy);
        return NULL;
    }
    const int ctx_attribs[] = {
        BSG_GLX_CONTEXT_MAJOR_VERSION_ARB, 3,
        BSG_GLX_CONTEXT_MINOR_VERSION_ARB, 3,
        BSG_GLX_CONTEXT_PROFILE_MASK_ARB, BSG_GLX_CONTEXT_CORE_PROFILE_BIT_ARB,
        BSG_GLX_CONTEXT_FLAGS_ARB, 0,
        0,
    };
    GLXContextC ctx = create_attribs(dpy, cfg, NULL, True, ctx_attribs);
    if (!ctx) {
        snprintf(err, err_cap, "Could not create an OpenGL 3.3 core context (GLX error)");
        XCloseDisplay(dpy);
        return NULL;
    }
    XVisualInfo *vi = glXGetVisualFromFBConfig(dpy, cfg);
    if (!vi) {
        snprintf(err, err_cap, "Could not get a GLX visual");
        glXDestroyContext(dpy, ctx);
        XCloseDisplay(dpy);
        return NULL;
    }
    Window root = RootWindow(dpy, vi->screen);
    Colormap cmap = XCreateColormap(dpy, root, vi->visual, AllocNone);
    XSetWindowAttributes swa;
    memset(&swa, 0, sizeof(swa));
    swa.colormap = cmap;
    swa.border_pixel = 0;
    swa.background_pixel = 0;
    swa.event_mask = ExposureMask | StructureNotifyMask | KeyPressMask | KeyReleaseMask | ButtonPressMask |
                     ButtonReleaseMask | PointerMotionMask | FocusChangeMask;
    Window win = XCreateWindow(dpy, root, 0, 0, (unsigned)width, (unsigned)height, 0, vi->depth, InputOutput,
                               vi->visual, CWColormap | CWBorderPixel | CWBackPixel | CWEventMask, &swa);
    if (!win) {
        snprintf(err, err_cap, "Could not create the X11 window");
        XFree(vi);
        XFreeColormap(dpy, cmap);
        glXDestroyContext(dpy, ctx);
        XCloseDisplay(dpy);
        return NULL;
    }
    XFree(vi);

    GLXWindowC glxwin = glXCreateWindow(dpy, cfg, win, NULL);
    if (!glxwin) {
        snprintf(err, err_cap, "Could not create the GLX window");
        XDestroyWindow(dpy, win);
        XFreeColormap(dpy, cmap);
        glXDestroyContext(dpy, ctx);
        XCloseDisplay(dpy);
        return NULL;
    }
    if (!glXMakeContextCurrent(dpy, glxwin, glxwin, ctx)) {
        snprintf(err, err_cap, "Could not make the OpenGL context current");
        glXDestroyWindow(dpy, glxwin);
        glXDestroyContext(dpy, ctx);
        XDestroyWindow(dpy, win);
        XFreeColormap(dpy, cmap);
        XCloseDisplay(dpy);
        return NULL;
    }

    BsgWindow *w = (BsgWindow *)calloc(1, sizeof(BsgWindow));
    if (!w) {
        snprintf(err, err_cap, "Could not allocate the window structure");
        glXDestroyWindow(dpy, glxwin);
        glXDestroyContext(dpy, ctx);
        XDestroyWindow(dpy, win);
        XFreeColormap(dpy, cmap);
        XCloseDisplay(dpy);
        return NULL;
    }
    w->dpy = dpy;
    w->win = win;
    w->glxwin = glxwin;
    w->ctx = ctx;
    w->cmap = cmap;
    w->width = width;
    w->height = height;
    w->wm_delete = XInternAtom(dpy, "WM_DELETE_WINDOW", False);
    XSetWMProtocols(dpy, win, &w->wm_delete, 1);
    XStoreName(dpy, win, title ? title : "Bloodstone");
    XClassHint ch;
    ch.res_name = (char *)"bloodstone-gl";
    ch.res_class = (char *)"Bloodstone";
    XSetClassHint(dpy, win, &ch);
    XSizeHints sh;
    memset(&sh, 0, sizeof(sh));
    sh.flags = PMinSize;
    sh.min_width = 640;
    sh.min_height = 400;
    XSetWMNormalHints(dpy, win, &sh);

    {
        GLXextFuncPtrC p = glXGetProcAddressARB((const unsigned char *)"glXSwapIntervalEXT");
        if (!p) {
            p = glXGetProcAddressARB((const unsigned char *)"glXSwapIntervalMESA");
        }
        memcpy(&w->swap_interval, &p, sizeof(p));
    }
    if (w->swap_interval) {
        w->swap_interval(dpy, glxwin, 1);
    }

    w->visible = visible ? 1 : 0;
    if (visible) {
        XMapWindow(dpy, win);
        XFlush(dpy);
    }
    return w;
}

void bsg_window_destroy(BsgWindow *w) {
    if (!w) {
        return;
    }
    glXMakeContextCurrent(w->dpy, 0, 0, NULL);
    if (w->swap_interval) {
        w->swap_interval(w->dpy, w->glxwin, 0);
    }
    glXDestroyWindow(w->dpy, w->glxwin);
    glXDestroyContext(w->dpy, w->ctx);
    XDestroyWindow(w->dpy, w->win);
    XFreeColormap(w->dpy, w->cmap);
    XCloseDisplay(w->dpy);
    free(w);
}

int bsg_window_poll(BsgWindow *w, BsgEvent *ev) {
    while (XPending(w->dpy)) {
        XEvent e;
        XNextEvent(w->dpy, &e);
        memset(ev, 0, sizeof(*ev));
        switch (e.type) {
            case KeyPress: {
                unsigned kc = e.xkey.keycode & 0xFF;
                int repeat = w->key_down[kc];
                w->key_down[kc] = 1;
                if (e.xkey.state & (ControlMask | Mod1Mask | Mod4Mask)) {
                    break;
                }
                ev->type = BSG_EV_KEY;
                ev->key = map_keysym(XLookupKeysym(&e.xkey, 0));
                ev->repeat = repeat;
                ev->shift = (e.xkey.state & ShiftMask) != 0;
                ev->x = w->mouse_x;
                ev->y = w->mouse_y;
                return 1;
            }
            case KeyRelease: {
                unsigned kc = e.xkey.keycode & 0xFF;
                w->key_down[kc] = 0;
                break;
            }
            case ButtonPress: {
                unsigned b = e.xbutton.button;
                w->mouse_x = e.xbutton.x;
                w->mouse_y = e.xbutton.y;
                if (b == Button1 || b == Button3) {
                    ev->type = BSG_EV_MOUSE_DOWN;
                    ev->button = b == Button1 ? 0 : 1;
                    ev->shift = (e.xbutton.state & ShiftMask) != 0;
                    ev->x = e.xbutton.x;
                    ev->y = e.xbutton.y;
                    return 1;
                } else if (b == Button4 || b == Button5) {
                    ev->type = BSG_EV_WHEEL;
                    ev->dy = b == Button4 ? 1.0 : -1.0;
                    ev->x = e.xbutton.x;
                    ev->y = e.xbutton.y;
                    return 1;
                }
                break;
            }
            case ButtonRelease: {
                unsigned b = e.xbutton.button;
                if (b != Button1 && b != Button3) {
                    break;
                }
                ev->type = BSG_EV_MOUSE_UP;
                ev->button = b == Button1 ? 0 : 1;
                ev->shift = (e.xbutton.state & ShiftMask) != 0;
                ev->x = e.xbutton.x;
                ev->y = e.xbutton.y;
                return 1;
            }
            case MotionNotify: {
                w->mouse_x = e.xmotion.x;
                w->mouse_y = e.xmotion.y;
                ev->type = BSG_EV_MOUSE_MOVE;
                ev->shift = (e.xmotion.state & ShiftMask) != 0;
                ev->x = e.xmotion.x;
                ev->y = e.xmotion.y;
                return 1;
            }
            case ConfigureNotify: {
                if (e.xconfigure.width != w->width || e.xconfigure.height != w->height) {
                    w->width = e.xconfigure.width;
                    w->height = e.xconfigure.height;
                    ev->type = BSG_EV_RESIZE;
                    ev->width = w->width;
                    ev->height = w->height;
                    return 1;
                }
                break;
            }
            case ClientMessage: {
                if ((Atom)e.xclient.data.l[0] == w->wm_delete) {
                    w->should_close = 1;
                }
                break;
            }
            case DestroyNotify: {
                w->should_close = 1;
                break;
            }
            default:
                break;
        }
    }
    return 0;
}

void bsg_window_swap(BsgWindow *w) {
    glXSwapBuffers(w->dpy, w->glxwin);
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
    void *p = NULL;
    GLXextFuncPtrC g = glXGetProcAddressARB((const unsigned char *)name);
    memcpy(&p, &g, sizeof(p));
    if (!p) {
        p = dlsym(RTLD_DEFAULT, name);
    }
    if (!p && g_gl_handle) {
        p = dlsym(g_gl_handle, name);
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
