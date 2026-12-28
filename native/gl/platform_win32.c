#ifdef _WIN32

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <windowsx.h>

#include "glplatform.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef HGLRC(WINAPI *CreateContextAttribsFn)(HDC, HGLRC, const int *);
typedef BOOL(WINAPI *SwapIntervalExtFn)(int);

enum {
    BSG_WGL_CONTEXT_MAJOR_VERSION_ARB = 0x2091,
    BSG_WGL_CONTEXT_MINOR_VERSION_ARB = 0x2092,
    BSG_WGL_CONTEXT_FLAGS_ARB = 0x2094,
    BSG_WGL_CONTEXT_PROFILE_MASK_ARB = 0x9126,
    BSG_WGL_CONTEXT_CORE_PROFILE_BIT_ARB = 0x00000001,
};

#define BSG_EVQ_CAP 128

struct BsgWindow {
    HWND hwnd;
    HDC hdc;
    HGLRC ctx;
    int width;
    int height;
    int should_close;
    int created;
    DWORD style;
    int key_down[256];
    int mouse_x;
    int mouse_y;
    BsgEvent evq[BSG_EVQ_CAP];
    int evq_n;
    SwapIntervalExtFn swap_interval;
};

static HMODULE g_opengl32 = NULL;
static int g_class_registered = 0;
static LARGE_INTEGER g_qpc_freq;

static void push_event(BsgWindow *w, const BsgEvent *ev) {
    if (w->evq_n > 0 && ev->type == BSG_EV_MOUSE_MOVE && w->evq[w->evq_n - 1].type == BSG_EV_MOUSE_MOVE) {
        w->evq[w->evq_n - 1] = *ev;
        return;
    }
    if (w->evq_n >= BSG_EVQ_CAP) {
        if (ev->type == BSG_EV_MOUSE_MOVE) {
            return;
        }
        memmove(&w->evq[1], &w->evq[0], (size_t)(BSG_EVQ_CAP - 1) * sizeof(BsgEvent));
        w->evq_n = BSG_EVQ_CAP - 1;
    }
    w->evq[w->evq_n++] = *ev;
}

static int map_vk(WPARAM vk) {
    switch (vk) {
        case VK_SPACE:
            return BSG_KEY_SPACE;
        case VK_ESCAPE:
            return BSG_KEY_ESCAPE;
        case VK_OEM_PERIOD:
            return BSG_KEY_DOT;
        case 'R':
            return BSG_KEY_R;
        case 'A':
            return BSG_KEY_A;
        case 'H':
            return BSG_KEY_H;
        case '1':
            return BSG_KEY_1;
        case '2':
            return BSG_KEY_2;
        case '3':
            return BSG_KEY_3;
        case '4':
            return BSG_KEY_4;
        default:
            return BSG_KEY_OTHER;
    }
}

static LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    BsgWindow *w = (BsgWindow *)GetWindowLongPtrA(hwnd, GWLP_USERDATA);
    switch (msg) {
        case WM_NCCREATE: {
            CREATESTRUCTA *cs = (CREATESTRUCTA *)lp;
            SetWindowLongPtrA(hwnd, GWLP_USERDATA, (LONG_PTR)cs->lpCreateParams);
            return TRUE;
        }
        case WM_CLOSE:
            if (w) {
                w->should_close = 1;
            }
            return 0;
        case WM_DESTROY:
            if (w && w->created) {
                PostQuitMessage(0);
            }
            return 0;
        case WM_ERASEBKGND:
            return 1;
        case WM_PAINT: {
            PAINTSTRUCT ps;
            BeginPaint(hwnd, &ps);
            EndPaint(hwnd, &ps);
            return 0;
        }
        case WM_SIZE: {
            if (w && wp != SIZE_MINIMIZED) {
                int nw = LOWORD(lp);
                int nh = HIWORD(lp);
                if (nw > 0 && nh > 0 && w->created && (nw != w->width || nh != w->height)) {
                    w->width = nw;
                    w->height = nh;
                    BsgEvent ev;
                    memset(&ev, 0, sizeof(ev));
                    ev.type = BSG_EV_RESIZE;
                    ev.width = nw;
                    ev.height = nh;
                    push_event(w, &ev);
                }
            }
            return 0;
        }
        case WM_GETMINMAXINFO: {
            if (w) {
                MINMAXINFO *mmi = (MINMAXINFO *)lp;
                RECT r = {0, 0, 640, 400};
                AdjustWindowRectEx(&r, w->style ? w->style : WS_OVERLAPPEDWINDOW, FALSE, 0);
                mmi->ptMinTrackSize.x = r.right - r.left;
                mmi->ptMinTrackSize.y = r.bottom - r.top;
            }
            return 0;
        }
        case WM_KEYDOWN:
        case WM_KEYUP: {
            if (!w) {
                return 0;
            }
            int down = msg == WM_KEYDOWN;
            unsigned kc = (unsigned)(wp & 0xFF);
            int repeat = 0;
            if (down) {
                repeat = w->key_down[kc];
                w->key_down[kc] = 1;
            } else {
                w->key_down[kc] = 0;
            }
            if (GetKeyState(VK_CONTROL) & 0x8000) {
                return 0;
            }
            if (GetKeyState(VK_MENU) & 0x8000) {
                return 0;
            }
            if ((GetKeyState(VK_LWIN) & 0x8000) || (GetKeyState(VK_RWIN) & 0x8000)) {
                return 0;
            }
            BsgEvent ev;
            memset(&ev, 0, sizeof(ev));
            ev.type = BSG_EV_KEY;
            ev.key = map_vk(wp);
            ev.repeat = down && (repeat || (lp & (1 << 30)) != 0);
            ev.shift = (GetKeyState(VK_SHIFT) & 0x8000) != 0;
            ev.x = w->mouse_x;
            ev.y = w->mouse_y;
            push_event(w, &ev);
            return 0;
        }
        case WM_MOUSEMOVE: {
            if (!w) {
                return 0;
            }
            int x = GET_X_LPARAM(lp);
            int y = GET_Y_LPARAM(lp);
            w->mouse_x = x;
            w->mouse_y = y;
            BsgEvent ev;
            memset(&ev, 0, sizeof(ev));
            ev.type = BSG_EV_MOUSE_MOVE;
            ev.shift = (wp & MK_SHIFT) ? 1 : 0;
            ev.x = x;
            ev.y = y;
            push_event(w, &ev);
            return 0;
        }
        case WM_LBUTTONDOWN:
        case WM_RBUTTONDOWN: {
            if (!w) {
                return 0;
            }
            int x = GET_X_LPARAM(lp);
            int y = GET_Y_LPARAM(lp);
            w->mouse_x = x;
            w->mouse_y = y;
            SetCapture(hwnd);
            BsgEvent ev;
            memset(&ev, 0, sizeof(ev));
            ev.type = BSG_EV_MOUSE_DOWN;
            ev.button = msg == WM_LBUTTONDOWN ? 0 : 1;
            ev.shift = (wp & MK_SHIFT) ? 1 : 0;
            ev.x = x;
            ev.y = y;
            push_event(w, &ev);
            return 0;
        }
        case WM_LBUTTONUP:
        case WM_RBUTTONUP: {
            if (!w) {
                return 0;
            }
            int x = GET_X_LPARAM(lp);
            int y = GET_Y_LPARAM(lp);
            w->mouse_x = x;
            w->mouse_y = y;
            ReleaseCapture();
            BsgEvent ev;
            memset(&ev, 0, sizeof(ev));
            ev.type = BSG_EV_MOUSE_UP;
            ev.button = msg == WM_LBUTTONUP ? 0 : 1;
            ev.shift = (wp & MK_SHIFT) ? 1 : 0;
            ev.x = x;
            ev.y = y;
            push_event(w, &ev);
            return 0;
        }
        case WM_MOUSEWHEEL: {
            if (!w) {
                return 0;
            }
            POINT pt;
            pt.x = GET_X_LPARAM(lp);
            pt.y = GET_Y_LPARAM(lp);
            ScreenToClient(hwnd, &pt);
            w->mouse_x = pt.x;
            w->mouse_y = pt.y;
            short delta = GET_WHEEL_DELTA_WPARAM(wp);
            BsgEvent ev;
            memset(&ev, 0, sizeof(ev));
            ev.type = BSG_EV_WHEEL;
            ev.dy = (double)delta / 120.0;
            ev.shift = (GET_KEYSTATE_WPARAM(wp) & MK_SHIFT) ? 1 : 0;
            ev.x = pt.x;
            ev.y = pt.y;
            push_event(w, &ev);
            return 0;
        }
        case WM_SETCURSOR: {
            if (LOWORD(lp) == HTCLIENT) {
                SetCursor(LoadCursorA(NULL, IDC_ARROW));
                return TRUE;
            }
            break;
        }
        default:
            break;
    }
    return DefWindowProcA(hwnd, msg, wp, lp);
}

static int register_class(HINSTANCE inst) {
    if (g_class_registered) {
        return 0;
    }
    WNDCLASSEXA wc;
    memset(&wc, 0, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.style = CS_OWNDC | CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = inst;
    wc.hCursor = LoadCursorA(NULL, IDC_ARROW);
    wc.hbrBackground = NULL;
    wc.lpszClassName = "BsgWindowClass";
    if (!RegisterClassExA(&wc)) {
        return -1;
    }
    g_class_registered = 1;
    return 0;
}

int bsg_platform_init(char *err, size_t err_cap) {
    (void)err;
    (void)err_cap;
    g_opengl32 = LoadLibraryA("opengl32.dll");
    QueryPerformanceFrequency(&g_qpc_freq);
    {
        typedef BOOL(WINAPI * SetDpiAwareFn)(void);
        FARPROC fp = GetProcAddress(GetModuleHandleA("user32.dll"), "SetProcessDPIAware");
        SetDpiAwareFn fn = NULL;
        memcpy(&fn, &fp, sizeof(fn));
        if (fn) {
            fn();
        }
    }
    return 0;
}

void bsg_platform_shutdown(void) {
    if (g_class_registered) {
        UnregisterClassA("BsgWindowClass", GetModuleHandleA(NULL));
        g_class_registered = 0;
    }
}

int bsg_platform_has_window(void) {
    return 1;
}

static void *get_wgl_proc(const char *name) {
    void *p = NULL;
    PROC proc = wglGetProcAddress(name);
    if (proc != NULL && proc != (PROC)0 && proc != (PROC)1 && proc != (PROC)2 && proc != (PROC)3 &&
        proc != (PROC)-1) {
        p = (void *)proc;
    }
    if (!p && g_opengl32) {
        p = (void *)GetProcAddress(g_opengl32, name);
    }
    return p;
}

BsgWindow *bsg_window_create(int width, int height, const char *title, int visible, char *err, size_t err_cap) {
    HINSTANCE inst = GetModuleHandleA(NULL);
    if (register_class(inst) != 0) {
        snprintf(err, err_cap, "Could not register the window class");
        return NULL;
    }

    char dummy_title[8] = "bsg";
    (void)dummy_title;
    HWND dummy = CreateWindowExA(0, "BsgWindowClass", "bsg-dummy", WS_OVERLAPPEDWINDOW, 0, 0, 32, 32, NULL, NULL,
                                 inst, NULL);
    if (!dummy) {
        snprintf(err, err_cap, "Could not create the dummy window");
        return NULL;
    }
    HDC dummy_dc = GetDC(dummy);
    PIXELFORMATDESCRIPTOR pfd;
    memset(&pfd, 0, sizeof(pfd));
    pfd.nSize = sizeof(pfd);
    pfd.nVersion = 1;
    pfd.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
    pfd.iPixelType = PFD_TYPE_RGBA;
    pfd.cColorBits = 32;
    pfd.cDepthBits = 24;
    pfd.iLayerType = PFD_MAIN_PLANE;
    int dummy_pf = ChoosePixelFormat(dummy_dc, &pfd);
    if (dummy_pf == 0 || !SetPixelFormat(dummy_dc, dummy_pf, &pfd)) {
        snprintf(err, err_cap, "Could not set the pixel format (an OpenGL driver is required)");
        ReleaseDC(dummy, dummy_dc);
        DestroyWindow(dummy);
        return NULL;
    }
    HGLRC dummy_ctx = wglCreateContext(dummy_dc);
    if (!dummy_ctx || !wglMakeCurrent(dummy_dc, dummy_ctx)) {
        snprintf(err, err_cap, "Could not create the OpenGL context (an OpenGL driver is required)");
        if (dummy_ctx) {
            wglDeleteContext(dummy_ctx);
        }
        ReleaseDC(dummy, dummy_dc);
        DestroyWindow(dummy);
        return NULL;
    }
    CreateContextAttribsFn create_attribs = (CreateContextAttribsFn)get_wgl_proc("wglCreateContextAttribsARB");

    BsgWindow *w = (BsgWindow *)calloc(1, sizeof(BsgWindow));
    if (!w) {
        wglMakeCurrent(NULL, NULL);
        wglDeleteContext(dummy_ctx);
        ReleaseDC(dummy, dummy_dc);
        DestroyWindow(dummy);
        snprintf(err, err_cap, "Could not allocate the window structure");
        return NULL;
    }

    DWORD style = WS_OVERLAPPEDWINDOW;
    RECT rc = {0, 0, width, height};
    AdjustWindowRectEx(&rc, style, FALSE, 0);
    w->style = style;
    w->width = width;
    w->height = height;
    HWND hwnd = CreateWindowExA(0, "BsgWindowClass", title ? title : "Bloodstone", style, CW_USEDEFAULT, CW_USEDEFAULT,
                                rc.right - rc.left, rc.bottom - rc.top, NULL, NULL, inst, w);
    if (!hwnd) {
        snprintf(err, err_cap, "Could not create the window");
        wglMakeCurrent(NULL, NULL);
        wglDeleteContext(dummy_ctx);
        ReleaseDC(dummy, dummy_dc);
        DestroyWindow(dummy);
        free(w);
        return NULL;
    }
    HDC hdc = GetDC(hwnd);
    int pf = ChoosePixelFormat(hdc, &pfd);
    if (pf == 0 || !SetPixelFormat(hdc, pf, &pfd)) {
        snprintf(err, err_cap, "Could not set the pixel format");
        ReleaseDC(hwnd, hdc);
        DestroyWindow(hwnd);
        wglMakeCurrent(NULL, NULL);
        wglDeleteContext(dummy_ctx);
        ReleaseDC(dummy, dummy_dc);
        DestroyWindow(dummy);
        free(w);
        return NULL;
    }
    HGLRC ctx = NULL;
    if (create_attribs) {
        const int ctx_attribs[] = {
            BSG_WGL_CONTEXT_MAJOR_VERSION_ARB, 3,
            BSG_WGL_CONTEXT_MINOR_VERSION_ARB, 3,
            BSG_WGL_CONTEXT_PROFILE_MASK_ARB, BSG_WGL_CONTEXT_CORE_PROFILE_BIT_ARB,
            BSG_WGL_CONTEXT_FLAGS_ARB, 0,
            0,
        };
        ctx = create_attribs(hdc, NULL, ctx_attribs);
    }
    wglMakeCurrent(NULL, NULL);
    wglDeleteContext(dummy_ctx);
    ReleaseDC(dummy, dummy_dc);
    DestroyWindow(dummy);
    if (!ctx) {
        snprintf(err, err_cap,
                 "Could not create an OpenGL 3.3 core context (the GPU driver must support OpenGL 3.3)");
        ReleaseDC(hwnd, hdc);
        DestroyWindow(hwnd);
        free(w);
        return NULL;
    }
    if (!wglMakeCurrent(hdc, ctx)) {
        snprintf(err, err_cap, "Could not make the OpenGL context current");
        wglDeleteContext(ctx);
        ReleaseDC(hwnd, hdc);
        DestroyWindow(hwnd);
        free(w);
        return NULL;
    }
    w->hwnd = hwnd;
    w->hdc = hdc;
    w->ctx = ctx;
    w->swap_interval = (SwapIntervalExtFn)get_wgl_proc("wglSwapIntervalEXT");
    if (w->swap_interval) {
        w->swap_interval(1);
    }
    w->created = 1;
    if (visible) {
        ShowWindow(hwnd, SW_SHOW);
        UpdateWindow(hwnd);
        SetForegroundWindow(hwnd);
        SetFocus(hwnd);
    }
    return w;
}

void bsg_window_destroy(BsgWindow *w) {
    if (!w) {
        return;
    }
    if (w->swap_interval) {
        w->swap_interval(0);
    }
    wglMakeCurrent(NULL, NULL);
    if (w->ctx) {
        wglDeleteContext(w->ctx);
    }
    if (w->hdc) {
        ReleaseDC(w->hwnd, w->hdc);
    }
    if (w->hwnd) {
        DestroyWindow(w->hwnd);
    }
    free(w);
}

int bsg_window_poll(BsgWindow *w, BsgEvent *ev) {
    if (w->evq_n > 0) {
        *ev = w->evq[0];
        memmove(&w->evq[0], &w->evq[1], (size_t)(w->evq_n - 1) * sizeof(BsgEvent));
        w->evq_n--;
        return 1;
    }
    MSG msg;
    while (w->evq_n == 0 && PeekMessageA(&msg, NULL, 0, 0, PM_REMOVE)) {
        if (msg.message == WM_QUIT) {
            w->should_close = 1;
            break;
        }
        TranslateMessage(&msg);
        DispatchMessageA(&msg);
    }
    if (w->evq_n > 0) {
        *ev = w->evq[0];
        memmove(&w->evq[0], &w->evq[1], (size_t)(w->evq_n - 1) * sizeof(BsgEvent));
        w->evq_n--;
        return 1;
    }
    return 0;
}

void bsg_window_swap(BsgWindow *w) {
    SwapBuffers(w->hdc);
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
    return get_wgl_proc(name);
}

double bsg_time_seconds(void) {
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    return (double)now.QuadPart / (double)g_qpc_freq.QuadPart;
}

void bsg_sleep_ms(int ms) {
    if (ms > 0) {
        Sleep((DWORD)ms);
    }
}

int bsg_exe_dir(char *out, size_t cap) {
    DWORD n = GetModuleFileNameA(NULL, out, (DWORD)cap);
    if (n == 0 || n >= (DWORD)cap) {
        return -1;
    }
    int i = (int)n - 1;
    while (i >= 0 && out[i] != '\\' && out[i] != '/') {
        i--;
    }
    if (i < 0) {
        return -1;
    }
    out[i] = 0;
    return 0;
}

void *bsg_aligned_alloc(size_t size, size_t align) {
    if (align < sizeof(void *)) {
        align = sizeof(void *);
    }
    return _aligned_malloc(size, align);
}

void bsg_aligned_free(void *p) {
    _aligned_free(p);
}

#endif
