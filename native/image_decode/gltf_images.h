#ifndef BLOODSTONE_GLTF_IMAGES_H
#define BLOODSTONE_GLTF_IMAGES_H

#include <stddef.h>
#include <stdint.h>

struct bloodstone_World;

// glTF の埋め込み画像を共有デコーダで RGBA8 に展開してテクスチャ登録し、
// bs_gltf_import_tex で取り込む。画像がなければ bs_gltf_import にフォールバック。
int bs_gltf_import_images(struct bloodstone_World *w, const uint8_t *bytes, size_t len);

#endif