#ifndef BSG_RENDERER_H
#define BSG_RENDERER_H

#include <stddef.h>
#include <stdint.h>

struct bloodstone_World;
typedef struct BsGlRenderer BsGlRenderer;

enum {
    BSG_ERR_GL = 3,
    BSG_ERR_SHADER = 4,
};

// シェーダーを読み込んで GL 3.3 core のリソース一式を作る。
// 失敗時は NULL を返し、*err_code に BSG_ERR_GL / BSG_ERR_SHADER を入れる。
int bsg_renderer_create(BsGlRenderer **out, int *err_code, char *err, size_t err_cap);
void bsg_renderer_destroy(BsGlRenderer *r);

void bsg_renderer_sync_meshes(BsGlRenderer *r, const struct bloodstone_World *world);

// 影 → 空 → メイン → 選択線分を描く。オフスクリーンターゲットがあればそこへ、
// なければ現在のフレームバッファ（ウィンドウ）へ描く。
int bsg_renderer_render(BsGlRenderer *r, const struct bloodstone_World *world, const float *frame,
                        int selection, int width, int height);

int bsg_renderer_target_create(BsGlRenderer *r, int width, int height, char *err, size_t err_cap);
void bsg_renderer_target_destroy(BsGlRenderer *r);
uint32_t bsg_renderer_target_fbo(const BsGlRenderer *r);
// オフスクリーンターゲットを読み込み、上下を反転して上端始まりの RGBA8 にする。
int bsg_renderer_target_read(BsGlRenderer *r, int width, int height, uint8_t *rgba);
unsigned long long bsg_renderer_shadow_passes(const BsGlRenderer *r);
unsigned long long bsg_renderer_shadow_skips(const BsGlRenderer *r);

#endif
