#ifndef BSG_HUD_H
#define BSG_HUD_H

#include <stddef.h>

typedef struct BsGlHud BsGlHud;

typedef struct {
    int visible;
    int paused;
    int auto_orbit;
    int fly_enabled;
    int view_mode;
    int entities;
    int bodies;
    int substeps;
    char selection[128];
    int has_fps;
    double fps;
    double p95_ms;
    int pointer_x;
    int pointer_y;
    int pointer_down;
} BsHudState;

enum {
    BSG_HUD_BTN_PLAY = 0,
    BSG_HUD_BTN_STEP = 1,
    BSG_HUD_BTN_RESET = 2,
    BSG_HUD_BTN_AUTO = 3,
    BSG_HUD_BTN_VIEW = 4,
    BSG_HUD_BTN_FLY = 5,
    BSG_HUD_BTN_COUNT = 6,
};

// フォントを読み込んでテキストアトラスと HUD 用シェーダーを用意する。
int bsg_hud_create(BsGlHud **out, char *err, size_t err_cap);
void bsg_hud_destroy(BsGlHud *h);

// 直前の draw で確定したボタン矩形に対する当たり判定。該当がなければ -1。
int bsg_hud_button_at(const BsGlHud *h, int x, int y);

void bsg_hud_draw(BsGlHud *h, int fb_w, int fb_h, const BsHudState *st);

#endif
