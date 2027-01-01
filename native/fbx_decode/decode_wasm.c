// Freestanding wasm32 runtime for the Bloodstone FBX decoder (Phase L1).
// Modeled on native/draco_decode/decode_wasm.cpp + native/image_decode.
//
// ufbx is built with -DUFBX_NO_LIBC -DUFBX_NO_STDIO: no libc headers, all
// external hooks supplied here (malloc/string) and in bsf_math.c (math).
// The deterministic soft-libm lives in bsf_math.c, compiled into BOTH native
// and wasm for bit-identity. This file only provides the bump arena, the
// ufbx malloc/string hooks, and compiler-emitted libcalls.

#include <stddef.h>
#include <stdint.h>

#define BSF_ARENA_BYTES (48u * 1024u * 1024u)
static uint8_t bsf_arena[BSF_ARENA_BYTES] __attribute__((aligned(16)));
static uint32_t bsf_bump = 0;

static void *bsf_alloc_raw(size_t size, size_t align) {
    if (align < 16u) align = 16u;
    size_t need = (size + (align - 1u)) & ~(align - 1u);
    if (need < size) return 0;
    size_t off = ((size_t)bsf_bump + (align - 1u)) & ~(align - 1u);
    if (off > BSF_ARENA_BYTES) return 0;
    size_t avail = BSF_ARENA_BYTES - off;
    if (avail < need) return 0;
    uint8_t *p = bsf_arena + off;
    bsf_bump = (uint32_t)(off + need);
    return (void *)p;
}

// Host scratch allocator (mirrors draco's bs_alloc(size, align)).
void *bs_alloc(uint32_t size, uint32_t align) { return bsf_alloc_raw((size_t)size, (size_t)align); }
void bs_reset(void) { bsf_bump = 0; }

// -- ufbx external malloc (old_size-aware; bump arena, free no-op,
//    reset-per-call like draco/basis).
void *ufbx_malloc(size_t size) { return bsf_alloc_raw(size, 16u); }
void *ufbx_realloc(void *ptr, size_t old_size, size_t new_size) {
    if (!ptr) return bsf_alloc_raw(new_size, 16u);
    if (new_size == 0) return 0;
    void *p = bsf_alloc_raw(new_size, 16u);
    if (p) {
        size_t n = old_size < new_size ? old_size : new_size;
        uint8_t *d = (uint8_t *)p; const uint8_t *s = (const uint8_t *)ptr;
        for (size_t i = 0; i < n; i++) d[i] = s[i];
    }
    return p;
}
void ufbx_free(void *ptr, size_t old_size) { (void)ptr; (void)old_size; }

// -- ufbx external string
size_t ufbx_strlen(const char *s) { size_t n = 0; while (s[n]) n++; return n; }
void *ufbx_memcpy(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst; const uint8_t *s = (const uint8_t *)src;
    for (size_t i = 0; i < n; i++) d[i] = s[i];
    return dst;
}
void *ufbx_memmove(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst; const uint8_t *s = (const uint8_t *)src;
    if (d < s) { for (size_t i = 0; i < n; i++) d[i] = s[i]; }
    else { for (size_t i = n; i > 0; i--) d[i - 1] = s[i - 1]; }
    return dst;
}
void *ufbx_memset(void *dst, int c, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    for (size_t i = 0; i < n; i++) d[i] = (uint8_t)c;
    return dst;
}
const void *ufbx_memchr(const void *ptr, int v, size_t n) {
    const uint8_t *p = (const uint8_t *)ptr;
    for (size_t i = 0; i < n; i++) if (p[i] == (uint8_t)v) return p + i;
    return 0;
}
int ufbx_memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *pa = (const uint8_t *)a; const uint8_t *pb = (const uint8_t *)b;
    for (size_t i = 0; i < n; i++) if (pa[i] != pb[i]) return (int)pa[i] - (int)pb[i];
    return 0;
}
int ufbx_strcmp(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return (int)(uint8_t)*a - (int)(uint8_t)*b;
}
int ufbx_strncmp(const char *a, const char *b, size_t n) {
    for (size_t i = 0; i < n; i++) {
        if (a[i] != b[i] || !a[i]) return (int)(uint8_t)a[i] - (int)(uint8_t)b[i];
    }
    return 0;
}

// -- compiler-emitted libcalls that may appear from optimizations
void *memcpy(void *d, const void *s, size_t n) { return ufbx_memcpy(d, s, n); }
void *memmove(void *d, const void *s, size_t n) { return ufbx_memmove(d, s, n); }
void *memset(void *d, int c, size_t n) { return ufbx_memset(d, c, n); }
int memcmp(const void *a, const void *b, size_t n) { return ufbx_memcmp(a, b, n); }
void abort(void) { for (;;) {} }