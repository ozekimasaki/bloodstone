#ifndef BSG_PLATFORM_H
#define BSG_PLATFORM_H

#include <stddef.h>
#include <stdint.h>

typedef struct BsgWindow BsgWindow;

enum {
    BSG_KEY_UNKNOWN = 0,
    BSG_KEY_SPACE,
    BSG_KEY_ESCAPE,
    BSG_KEY_DOT,
    BSG_KEY_R,
    BSG_KEY_A,
    BSG_KEY_H,
    BSG_KEY_1,
    BSG_KEY_2,
    BSG_KEY_3,
    BSG_KEY_4,
    BSG_KEY_OTHER,
};

enum {
    BSG_EV_KEY = 1,
    BSG_EV_MOUSE_DOWN,
    BSG_EV_MOUSE_UP,
    BSG_EV_MOUSE_MOVE,
    BSG_EV_WHEEL,
    BSG_EV_RESIZE,
};

typedef struct {
    int type;
    int key;
    int repeat;
    int button;  // 0 左、1 右
    int shift;
    double x;
    double y;
    double dy;   // ホイール量（正 = 上方向）
    int width;
    int height;
} BsgEvent;

// GL コンテキストの作成まで行う。オフスクリーンでもコンテキストが必要。
int bsg_platform_init(char *err, size_t err_cap);
void bsg_platform_shutdown(void);
int bsg_platform_has_window(void);

// visible が 0 のときは画面に出さないウィンドウでコンテキストだけを作る。
BsgWindow *bsg_window_create(int width, int height, const char *title, int visible, char *err, size_t err_cap);
void bsg_window_destroy(BsgWindow *w);
int bsg_window_poll(BsgWindow *w, BsgEvent *ev);
void bsg_window_swap(BsgWindow *w);
int bsg_window_width(const BsgWindow *w);
int bsg_window_height(const BsgWindow *w);
int bsg_window_should_close(const BsgWindow *w);

void *bsg_get_proc(const char *name);
double bsg_time_seconds(void);
void bsg_sleep_ms(int ms);
int bsg_exe_dir(char *out, size_t cap);
void *bsg_aligned_alloc(size_t size, size_t align);
void bsg_aligned_free(void *p);
int bsg_read_file(const char *path, uint8_t **out, size_t *out_len);

#endif
