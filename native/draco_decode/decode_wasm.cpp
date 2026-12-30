// Freestanding wasm32 runtime for the Basis Universal transcoder.
#include <stddef.h>
#include <stdint.h>
#include <stdarg.h>

#define BSK_ARENA_BYTES (48u * 1024u * 1024u)
static uint8_t bsk_arena[BSK_ARENA_BYTES] __attribute__((aligned(16)));
static uint32_t bsk_bump = 0;

static void *bsk_alloc_raw(size_t size) {
    size_t need = (size + 15u) & ~(size_t)15u;
    if (need < size) return 0;
    size_t off = ((size_t)bsk_bump + 15u) & ~(size_t)15u;
    if (off > BSK_ARENA_BYTES) return 0;
    size_t avail = BSK_ARENA_BYTES - off;
    if (avail < 16u || avail - 16u < need) return 0;
    uint8_t *p = bsk_arena + off;
    ((uint32_t *)p)[0] = (uint32_t)size;
    bsk_bump = (uint32_t)(off + 16u + need);
    return (void *)(p + 16u);
}

extern "C" void *malloc(size_t size) { return bsk_alloc_raw(size); }
extern "C" void *calloc(size_t count, size_t size) {
    size_t total = count * size;
    if (count && total / count != size) return 0;
    void *p = bsk_alloc_raw(total);
    if (p) for (size_t i = 0; i < total; i++) ((uint8_t *)p)[i] = 0;
    return p;
}
extern "C" void *realloc(void *ptr, size_t size) {
    if (!ptr) return bsk_alloc_raw(size);
    if (size == 0) return 0;
    size_t old = ((uint32_t *)ptr)[-1];
    void *p = bsk_alloc_raw(size);
    if (p) for (size_t i = 0; i < (old < size ? old : size); i++) ((uint8_t *)p)[i] = ((uint8_t *)ptr)[i];
    return p;
}
extern "C" void free(void *ptr) { (void)ptr; }
extern "C" void abort(void) { for(;;){} }
extern "C" void exit(int c) { (void)c; for(;;){} }
extern "C" int abs(int x) { return x<0?-x:x; }

extern "C" void *memcpy(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst; const uint8_t *s = (const uint8_t *)src;
    for (size_t i = 0; i < n; i++) d[i] = s[i];
    return dst;
}
extern "C" void *memmove(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst; const uint8_t *s = (const uint8_t *)src;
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
extern "C" size_t strlen(const char *s) { size_t n = 0; while (s[n]) n++; return n; }
extern "C" int strcmp(const char *a, const char *b) { while (*a && *a == *b) { a++; b++; } return (int)(unsigned char)*a - (int)(unsigned char)*b; }
extern "C" int strncmp(const char *a, const char *b, size_t n) { for (size_t i = 0; i < n; i++) { if (a[i] != b[i]) return (int)(unsigned char)a[i] - (int)(unsigned char)b[i]; if (!a[i]) return 0; } return 0; }
extern "C" char *strcpy(char *d, const char *s) { char *r = d; while ((*d++ = *s++)); return r; }
extern "C" char *strncpy(char *d, const char *s, size_t n) { size_t i = 0; for (; i < n && s[i]; i++) d[i] = s[i]; for (; i < n; i++) d[i] = 0; return d; }
extern "C" char *strchr(const char *s, int c) { for (; *s; s++) if (*s == (char)c) return (char *)s; return c == 0 ? (char *)s : 0; }
extern "C" long labs(long x) { return x < 0 ? -x : x; }
extern "C" long long llabs(long long x) { return x < 0 ? -x : x; }

typedef struct FILE FILE;
extern "C" FILE *stderr = 0;
extern "C" FILE *stdout = 0;
static char bsk_err[1024];
static void bsk_capture(const char *fmt) { size_t i = 0; if (!fmt) { bsk_err[0] = 0; return; } for (; fmt[i] && i < 1023; i++) bsk_err[i] = fmt[i]; bsk_err[i] = 0; }
extern "C" const char *bsk_last_error(void) { return bsk_err; }
extern "C" int printf(const char *fmt, ...) { bsk_capture(fmt); return 0; }
extern "C" int vprintf(const char *fmt, va_list ap) { (void)ap; bsk_capture(fmt); return 0; }
extern "C" int fprintf(FILE *f, const char *fmt, ...) { (void)f; bsk_capture(fmt); return 0; }
extern "C" int snprintf(char *buf, size_t cap, const char *fmt, ...) { (void)fmt; if (cap) buf[0] = 0; return 0; }
extern "C" int vfprintf(FILE *f, const char *fmt, va_list ap) { (void)f; (void)fmt; (void)ap; return 0; }
extern "C" int vsnprintf(char *buf, size_t cap, const char *fmt, va_list ap) { (void)fmt; (void)ap; if (cap) buf[0] = 0; return 0; }

extern "C" void qsort(void *base, size_t n, size_t size, int (*cmp)(const void *, const void *)) {
    uint8_t *b = (uint8_t *)base;
    for (size_t i = 1; i < n; i++) {
        size_t j = i;
        while (j > 0 && cmp(b + j * size, b + (j - 1) * size) < 0) {
            for (size_t k = 0; k < size; k++) { uint8_t t = b[j * size + k]; b[j * size + k] = b[(j - 1) * size + k]; b[(j - 1) * size + k] = t; }
            j--;
        }
    }
}

extern "C" void *bs_alloc(size_t size, size_t align) { (void)align; return bsk_alloc_raw(size); }
extern "C" void bs_reset(void) { bsk_bump = 0; }
extern "C" int __cxa_atexit(void (*fn)(void *), void *arg, void *dso) { (void)fn; (void)arg; (void)dso; return 0; }
extern "C" void __cxa_finalize(void *dso) { (void)dso; }
extern "C" void *__dso_handle = 0;

void *operator new(size_t size) { return bsk_alloc_raw(size); }
void *operator new[](size_t size) { return bsk_alloc_raw(size); }
void operator delete(void *p) noexcept { (void)p; }
void operator delete[](void *p) noexcept { (void)p; }
void operator delete(void *p, size_t) noexcept { (void)p; }
void operator delete[](void *p, size_t) noexcept { (void)p; }

extern "C" double sqrt(double x) { return __builtin_sqrt(x); }
extern "C" float sqrtf(float x) { return __builtin_sqrtf(x); }
extern "C" double fabs(double x) { return __builtin_fabs(x); }
extern "C" float fabsf(float x) { return __builtin_fabsf(x); }
extern "C" double floor(double x) { return __builtin_floor(x); }
extern "C" float floorf(float x) { return __builtin_floorf(x); }
extern "C" double ceil(double x) { return __builtin_ceil(x); }
extern "C" float ceilf(float x) { return __builtin_ceilf(x); }
extern "C" double round(double x) { return __builtin_round(x); }
extern "C" float roundf(float x) { return __builtin_roundf(x); }
extern "C" double pow(double x, double y) { return __builtin_pow(x, y); }
extern "C" float powf(float x, float y) { return __builtin_powf(x, y); }
extern "C" double log2(double x) { return __builtin_log2(x); }
extern "C" float log2f(float x) { return __builtin_log2f(x); }
extern "C" double exp2(double x) { return __builtin_exp2(x); }
extern "C" float exp2f(float x) { return __builtin_exp2f(x); }
extern "C" double log(double x) { return __builtin_log(x); }
extern "C" float logf(float x) { return __builtin_logf(x); }
extern "C" double exp(double x) { return __builtin_exp(x); }
extern "C" float expf(float x) { return __builtin_expf(x); }
extern "C" double fmod(double x, double y) { return __builtin_fmod(x, y); }
extern "C" float fmodf(float x, float y) { return __builtin_fmodf(x, y); }
extern "C" double sin(double x) { return __builtin_sin(x); }
extern "C" float sinf(float x) { return __builtin_sinf(x); }
extern "C" double cos(double x) { return __builtin_cos(x); }
extern "C" float cosf(float x) { return __builtin_cosf(x); }
extern "C" double atan2(double y, double x) { return __builtin_atan2(y, x); }
extern "C" float atan2f(float y, float x) { return __builtin_atan2f(y, x); }
extern "C" double ldexp(double x, int exp) { while (exp > 0) { x *= 2.0; exp--; } while (exp < 0) { x *= 0.5; exp++; } return x; }
extern "C" double trunc(double x) { return __builtin_trunc(x); }
extern "C" float truncf(float x) { return __builtin_truncf(x); }
extern "C" long lrint(double x) { return (long)__builtin_lrint(x); }
extern "C" long lrintf(float x) { return (long)__builtin_lrintf(x); }
extern "C" long long llrint(double x) { return __builtin_llrint(x); }
extern "C" long long llrintf(float x) { return __builtin_llrintf(x); }
extern "C" long lround(double x) { return __builtin_lround(x); }
extern "C" long lroundf(float x) { return __builtin_lroundf(x); }
extern "C" double rint(double x) { return __builtin_rint(x); }
extern "C" float rintf(float x) { return __builtin_rintf(x); }
extern "C" double nearbyint(double x) { return __builtin_nearbyint(x); }
extern "C" float nearbyintf(float x) { return __builtin_nearbyintf(x); }
extern "C" double copysign(double x, double y) { return __builtin_copysign(x, y); }
extern "C" float copysignf(float x, float y) { return __builtin_copysignf(x, y); }
extern "C" double fma(double x, double y, double z) { return __builtin_fma(x, y, z); }
extern "C" float fmaf(float x, float y, float z) { return __builtin_fmaf(x, y, z); }
extern "C" double tan(double x) { return __builtin_tan(x); }
extern "C" float tanf(float x) { return __builtin_tanf(x); }
extern "C" double asin(double x) { return __builtin_asin(x); }
extern "C" float asinf(float x) { return __builtin_asinf(x); }
extern "C" double acos(double x) { return __builtin_acos(x); }
extern "C" float acosf(float x) { return __builtin_acosf(x); }
extern "C" double atan(double x) { return __builtin_atan(x); }
extern "C" float atanf(float x) { return __builtin_atanf(x); }
extern "C" double sinh(double x) { return __builtin_sinh(x); }
extern "C" float sinhf(float x) { return __builtin_sinhf(x); }
extern "C" double cosh(double x) { return __builtin_cosh(x); }
extern "C" float coshf(float x) { return __builtin_coshf(x); }
extern "C" double tanh(double x) { return __builtin_tanh(x); }
extern "C" float tanhf(float x) { return __builtin_tanhf(x); }
extern "C" double frexp(double x, int* e) { return __builtin_frexp(x, e); }
extern "C" float frexpf(float x, int* e) { return __builtin_frexpf(x, e); }
extern "C" double modf(double x, double* i) { return __builtin_modf(x, i); }
extern "C" float modff(float x, float* i) { return __builtin_modff(x, i); }
extern "C" int isnan(double x) { return __builtin_isnan(x); }
extern "C" int isinf(double x) { return __builtin_isinf(x); }
extern "C" int feclearexcept(int e) { (void)e; return 0; }
extern "C" int fetestexcept(int e) { (void)e; return 0; }
extern "C" int fegetenv(void *e) { (void)e; return 0; }
extern "C" int fesetenv(const void *e) { (void)e; return 0; }
#include <ostream>
namespace std { ostream cout; ostream cerr; ostream clog; }
struct timeval; struct timezone;
extern "C" int gettimeofday(struct timeval *tv, struct timezone *tz) { (void)tv; (void)tz; return 0; }
