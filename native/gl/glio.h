#ifndef BSG_GLIO_H
#define BSG_GLIO_H

#include <stddef.h>
#include <stdint.h>

// ファイル全体を読み込み、末尾に NUL を付けたバッファを返す。成功で 0。
int bsg_read_file(const char *path, uint8_t **out, size_t *out_len);

#endif
