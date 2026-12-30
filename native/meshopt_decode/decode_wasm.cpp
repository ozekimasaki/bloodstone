// Freestanding wasm32 runtime for the meshopt decoder: bump allocator + libc surface.
#include <stddef.h>
#include <stdint.h>

#define BSM_ARENA_BYTES (48u * 1024u * 1024u)
static uint8_t bsm_arena[BSM_ARENA_BYTES] __attribute__((aligned(16)));
static uint32_t bsm_bump = 0;

static void *bsm_alloc_raw(size_t size) {
    size_t need = (size + 15u) & ~(size_t)15u;
    if (need < size) return 0;
    size_t off = ((size_t)bsm_bump + 15u) & ~(size_t)15u;
    if (off > BSM_ARENA_BYTES) return 0;
    size_t avail = BSM_ARENA_BYTES - off;
    if (avail < 16u || avail - 16u < need) return 0;
    uint8_t *p = bsm_arena + off;
    ((uint32_t *)p)[0] = (uint32_t)size;
    bsm_bump = (uint32_t)(off + 16u + need);
    return (void *)(p + 16u);
}

extern "C" void *malloc(size_t size) { return bsm_alloc_raw(size); }
extern "C" void *calloc(size_t count, size_t size) {
    size_t total = count * size;
    if (count && total / count != size) return 0;
    void *p = bsm_alloc_raw(total);
    if (p) for (size_t i = 0; i < total; i++) ((uint8_t *)p)[i] = 0;
    return p;
}
extern "C" void *realloc(void *ptr, size_t size) {
    if (!ptr) return bsm_alloc_raw(size);
    if (size == 0) return 0;
    size_t old = ((uint32_t *)ptr)[-1];
    void *p = bsm_alloc_raw(size);
    if (p) for (size_t i = 0; i < (old < size ? old : size); i++) ((uint8_t *)p)[i] = ((uint8_t *)ptr)[i];
    return p;
}
extern "C" void free(void *ptr) { (void)ptr; }

extern "C" void *memcpy(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    for (size_t i = 0; i < n; i++) d[i] = s[i];
    return dst;
}
extern "C" void *memmove(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    if (d < s) { for (size_t i = 0; i < n; i++) d[i] = s[i]; }
    else { for (size_t i = n; i > 0; i--) d[i - 1] = s[i - 1]; }
    return dst;
}
extern "C" void *memset(void *dst, int c, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    for (size_t i = 0; i < n; i++) d[i] = (uint8_t)c;
    return dst;
}
extern "C" int memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *x = (const uint8_t *)a, *y = (const uint8_t *)b;
    for (size_t i = 0; i < n; i++) if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
}
extern "C" size_t strlen(const char *s) {
    size_t n = 0;
    while (s[n]) n++;
    return n;
}

extern "C" void *bs_alloc(size_t size, size_t align) {
    (void)align;
    return bsm_alloc_raw(size);
}
extern "C" void bs_reset(void) { bsm_bump = 0; }

void *operator new(size_t size) { return bsm_alloc_raw(size); }
void *operator new[](size_t size) { return bsm_alloc_raw(size); }
void operator delete(void *p) noexcept { (void)p; }
void operator delete[](void *p) noexcept { (void)p; }
void operator delete(void *p, size_t) noexcept { (void)p; }
void operator delete[](void *p, size_t) noexcept { (void)p; }

extern "C" double sqrt(double x) { return __builtin_sqrt(x); }
extern "C" float sqrtf(float x) { return __builtin_sqrtf(x); }
extern "C" float fabsf(float x) { return __builtin_fabsf(x); }
extern "C" double ldexp(double x, int exp) {
    while (exp > 0) { x *= 2.0; exp--; }
    while (exp < 0) { x *= 0.5; exp++; }
    return x;
}
