#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Freestanding runtime for stb_image on wasm32: bump allocator over a static
// arena plus the small libc surface stb_image touches.

#define BS_ARENA_BYTES (48u * 1024u * 1024u)

static uint8_t bs_arena[BS_ARENA_BYTES] __attribute__((aligned(16)));
static uint32_t bs_bump = 0;

static void *bs_alloc_raw(size_t size) {
    size_t need = (size + 15u) & ~(size_t)15u;
    if (need < size) {
        return 0;
    }
    size_t off = ((size_t)bs_bump + 15u) & ~(size_t)15u;
    if (off > BS_ARENA_BYTES) {
        return 0;
    }
    size_t avail = BS_ARENA_BYTES - off;
    if (avail < 16u || avail - 16u < need) {
        return 0;
    }
    uint8_t *p = bs_arena + off;
    ((uint32_t *)p)[0] = (uint32_t)size;
    bs_bump = (uint32_t)(off + 16u + need);
    return (void *)(p + 16u);
}

void *bs_alloc(uint32_t size) {
    return bs_alloc_raw((size_t)size);
}

void bs_reset(void) {
    bs_bump = 0;
}

void *malloc(size_t size) {
    return bs_alloc_raw(size);
}

void *calloc(size_t count, size_t size) {
    if (count != 0 && size > (size_t)-1 / count) {
        return 0;
    }
    size_t n = count * size;
    void *p = bs_alloc_raw(n);
    if (p) {
        memset(p, 0, n);
    }
    return p;
}

void *realloc(void *ptr, size_t size) {
    if (!ptr) {
        return bs_alloc_raw(size);
    }
    if (size == 0) {
        return 0;
    }
    uint32_t old = ((const uint32_t *)ptr)[-4];
    void *next = bs_alloc_raw(size);
    if (!next) {
        return 0;
    }
    size_t n = (size_t)old < size ? (size_t)old : size;
    memcpy(next, ptr, n);
    return next;
}

void free(void *ptr) {
    (void)ptr;
}

void *memset(void *dst, int c, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    uint8_t v = (uint8_t)c;
    for (size_t i = 0; i < n; i++) {
        d[i] = v;
    }
    return dst;
}

void *memcpy(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    for (size_t i = 0; i < n; i++) {
        d[i] = s[i];
    }
    return dst;
}

void *memmove(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    if (d == s || n == 0) {
        return dst;
    }
    if (d < s) {
        for (size_t i = 0; i < n; i++) {
            d[i] = s[i];
        }
    } else {
        for (size_t i = n; i > 0; i--) {
            d[i - 1] = s[i - 1];
        }
    }
    return dst;
}

int memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *pa = (const uint8_t *)a;
    const uint8_t *pb = (const uint8_t *)b;
    for (size_t i = 0; i < n; i++) {
        if (pa[i] != pb[i]) {
            return (int)pa[i] - (int)pb[i];
        }
    }
    return 0;
}

size_t strlen(const char *s) {
    size_t n = 0;
    while (s[n]) {
        n++;
    }
    return n;
}
