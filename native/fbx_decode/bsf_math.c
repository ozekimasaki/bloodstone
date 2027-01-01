// Deterministic soft-libm for the Bloodstone FBX decoder (Phase L1).
//
// ONE implementation compiled into BOTH the native staticlib and the
// freestanding wasm module, so ufbx's internal double math is bit-identical
// across hosts. ufbx is compiled with UFBX_EXTERNAL_MATH (native) /
// UFBX_NO_LIBC (wasm), routing every math call through these ufbx_* hooks.
//
// Determinism contract:
//   - Only IEEE-754 binary64 +,-,*,/ and exact wasm/native instructions
//     (sqrt/fabs/floor/ceil/rint/copysign) are used. No host libm, no FMA.
//   - BOTH builds MUST use -ffp-contract=off (and no -ffast-math) so the
//     compiler never fuses multiply-add differently between arm64/x86 and
//     wasm32. With that flag every operation below is exactly rounded and
//     identical on both targets.
//   - Transcendentals use fixed polynomial / argument-reduction algorithms
//     (musl-derived kernels for sin/cos; argument-halving for atan; soft
//     exp/log for pow). They are NOT required to match the host libm bit for
//     bit -- only to be identical between the two Bloodstone builds, which
//     they are by construction.
//
// Accuracy notes (honest):
//   - sin/cos: ~1e-16 relative for |x| < ~1.6e6 (3-part Cody-Waite reduction).
//     For larger |x| the reduction loses precision but stays deterministic.
//     ufbx geometry/transform angles are small, well inside the accurate band.
//   - atan/asin/acos/pow: ~1e-15 relative over their normal domains.
//   - tan is sin/cos (double rounding vs a true tan kernel; deterministic).

#include <stddef.h>
#include <stdint.h>

// ---- exact instruction mappings (identical native/wasm) ----
double ufbx_sqrt(double x) { return __builtin_sqrt(x); }
double ufbx_fabs(double x) { return __builtin_fabs(x); }
double ufbx_floor(double x) { return __builtin_floor(x); }
double ufbx_ceil(double x) { return __builtin_ceil(x); }
double ufbx_rint(double x) { return __builtin_rint(x); }
double ufbx_copysign(double x, double y) { return __builtin_copysign(x, y); }
int ufbx_isnan(double x) { return x != x; }

double ufbx_fmin(double a, double b) {
    if (a != a) return b;
    if (b != b) return a;
    if (a < b) return a;
    if (b < a) return b;
    return __builtin_signbit(a) ? a : b; // equal: prefer -0
}
double ufbx_fmax(double a, double b) {
    if (a != a) return b;
    if (b != b) return a;
    if (a > b) return a;
    if (b > a) return b;
    return __builtin_signbit(a) ? b : a; // equal: prefer +0
}

double ufbx_nextafter(double x, double y) {
    union { double d; uint64_t u; } v;
    v.d = x;
    if (x != x || y != y) return x + y;
    if (x == y) return y;
    if (x == 0.0) { v.u = 1; return __builtin_copysign(v.d, y); }
    if ((y > x) == (x > 0.0)) v.u++; else v.u--;
    return v.d;
}

// ---- sin/cos kernels (musl-derived, public-domain Sun constants) ----
static const double
    S1 = -1.66666666666666324348e-01,
    S2 =  8.33333333332248946124e-03,
    S3 = -1.98412698298579493134e-04,
    S4 =  2.75573137070700676789e-06,
    S5 = -2.50507602534068634195e-08,
    S6 =  1.58969099521155010221e-10,
    C1 =  4.16666666666666019037e-02,
    C2 = -1.38888888888741095749e-03,
    C3 =  2.48015872894767294178e-05,
    C4 = -2.75573143513906633035e-07,
    C5 =  2.08757232129817482790e-09,
    C6 = -1.13596475577881948265e-11;

static double ksin(double x, double y, int iy) {
    double z = x * x, w = z * z;
    double r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
    double v = z * x;
    if (iy == 0) return x + v * (S1 + z * r);
    return x - ((z * (0.5 * y - v * r) - y) - v * S1);
}
static double kcos(double x, double y) {
    double z = x * x, w = z * z;
    double r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
    double hz = 0.5 * z;
    double u = 1.0 - hz;
    return u + (((1.0 - u) - hz) + (z * r - x * y));
}

// Reduce x to [-pi/4, pi/4], return quadrant n (x = n*pi/2 + y).
// 3-part Cody-Waite pi/2; accurate for |x| < ~1.6e6, deterministic beyond.
static int rem_pio2(double x, double *y) {
    if (__builtin_fabs(x) <= 0.78539816339744830961) { y[0] = x; y[1] = 0.0; return 0; }
    double fn = __builtin_rint(x * 0.63661977236758138243);
    int n = (int)fn;
    double r = x - fn * 1.57079632673412561417e+00;
    r -= fn * 6.07710050650619224932e-11;
    r -= fn * 2.02226624879595063154e-21;
    y[0] = r; y[1] = 0.0;
    return n;
}
static int quad(int n) { return ((n % 4) + 4) % 4; }

double ufbx_sin(double x) {
    if (__builtin_fabs(x) <= 0.78539816339744830961) return ksin(x, 0.0, 0);
    double y[2];
    int q = quad(rem_pio2(x, y));
    switch (q) {
        case 0: return ksin(y[0], y[1], 0);
        case 1: return kcos(y[0], y[1]);
        case 2: return -ksin(y[0], y[1], 0);
        default: return -kcos(y[0], y[1]);
    }
}
double ufbx_cos(double x) {
    double ax = __builtin_fabs(x);
    if (ax <= 0.78539816339744830961) return kcos(x, 0.0);
    double y[2];
    int q = quad(rem_pio2(ax, y));
    switch (q) {
        case 0: return kcos(y[0], y[1]);
        case 1: return -ksin(y[0], y[1], 0);
        case 2: return -kcos(y[0], y[1]);
        default: return ksin(y[0], y[1], 0);
    }
}
double ufbx_tan(double x) { return ufbx_sin(x) / ufbx_cos(x); }

// ---- atan via exact argument-halving identity + Taylor ----
static double atan_pos(double a) { // a in [0,1]
    int k = 0;
    while (a > 0.1) { a = a / (1.0 + __builtin_sqrt(1.0 + a * a)); k++; }
    double z = a * a;
    double term = a, s = a;
    for (int i = 1; i <= 20; i++) { term *= -z; s += term / (2.0 * i + 1.0); }
    double r = s;
    for (int i = 0; i < k; i++) r *= 2.0;
    return r;
}
double ufbx_atan(double x) {
    if (x != x) return x;
    double ax = __builtin_fabs(x);
    double r = (ax > 1.0)
        ? 1.57079632679489661923 - atan_pos(1.0 / ax)
        : atan_pos(ax);
    return x < 0.0 ? -r : r;
}
double ufbx_atan2(double y, double x) {
    if (x != x || y != y) return x + y;
    const double pi = 3.14159265358979323846;
    const double pio2 = 1.57079632679489661923;
    if (x > 0.0) return ufbx_atan(y / x);
    if (x < 0.0) {
        double a = ufbx_atan(y / x);
        if (y < 0.0 || (y == 0.0 && __builtin_signbit(y))) return a - pi;
        return a + pi;
    }
    if (y > 0.0) return pio2;
    if (y < 0.0) return -pio2;
    // x == 0, y == 0
    if (__builtin_signbit(x)) return __builtin_copysign(pi, y);
    return __builtin_copysign(0.0, y);
}
double ufbx_asin(double x) {
    if (x != x) return x;
    double ax = __builtin_fabs(x);
    if (ax > 1.0) return (x - x) / (x - x); // NaN
    if (ax == 1.0) return __builtin_copysign(1.57079632679489661923, x);
    double r;
    if (ax <= 0.5) {
        r = ufbx_atan2(ax, __builtin_sqrt(1.0 - x * x));
    } else {
        double t = (1.0 - ax) * 0.5;
        r = 1.57079632679489661923 - 2.0 * ufbx_asin(__builtin_sqrt(t));
    }
    return x < 0.0 ? -r : r;
}
double ufbx_acos(double x) {
    if (x != x) return x;
    if (x > 1.0 || x < -1.0) return (x - x) / (x - x); // NaN
    return 1.57079632679489661923 - ufbx_asin(x);
}

// ---- deterministic ldexp / exp / log for pow ----
static double ldexp_det(double x, int n) {
    union { double d; uint64_t u; } u;
    u.d = x;
    if (x == 0.0 || x != x) return x;
    int e = (int)((u.u >> 52) & 0x7ff);
    if (e == 0x7ff) return x; // inf
    if (e == 0) { u.d = x * 0x1p52; e = (int)((u.u >> 52) & 0x7ff) - 52; }
    e += n;
    if (e >= 0x7ff) return __builtin_copysign(1.0 / 0.0, x);
    if (e <= 0) {
        if (e < -52) return __builtin_copysign(0.0, x);
        e += 52;
        u.u = (u.u & 0x800fffffffffffffULL) | ((uint64_t)e << 52);
        return u.d * 0x1p-52;
    }
    u.u = (u.u & 0x800fffffffffffffULL) | ((uint64_t)e << 52);
    return u.d;
}
static double soft_log(double x) { // x > 0
    union { double d; uint64_t u; } u;
    u.d = x;
    int e = (int)((u.u >> 52) & 0x7ff) - 1023;
    if (((u.u >> 52) & 0x7ff) == 0) { u.d = x * 0x1p52; e = (int)((u.u >> 52) & 0x7ff) - 1023 - 52; }
    u.u = (u.u & 0x800fffffffffffffULL) | (1023ULL << 52);
    double m = u.d;
    if (m > 1.41421356237309504880) { m *= 0.5; e += 1; }
    double z = (m - 1.0) / (m + 1.0);
    double z2 = z * z;
    double term = z, s = z;
    for (int i = 1; i <= 25; i++) { term *= z2; s += term / (2.0 * i + 1.0); }
    return 2.0 * s + (double)e * 0.69314718055994530942;
}
static double soft_exp(double t) {
    if (t != t) return t;
    const double ln2 = 0.69314718055994530942;
    double k = __builtin_rint(t / ln2);
    int ki = (int)k;
    double r = t - k * ln2;
    double term = 1.0, s = 1.0;
    for (int i = 1; i <= 22; i++) { term *= r / (double)i; s += term; }
    return ldexp_det(s, ki);
}
double ufbx_pow(double x, double y) {
    if (y == 0.0) return 1.0;
    if (x == 1.0) return 1.0;
    if (y != y || x != x) return x + y;
    if (y == 1.0) return x;
    if (y == __builtin_floor(y) && __builtin_fabs(y) < 1024.0) {
        int n = (int)y;
        int neg = 0;
        if (n < 0) { neg = 1; n = -n; }
        double base = x, r = 1.0;
        while (n > 0) {
            if (n & 1) r *= base;
            base *= base;
            n >>= 1;
        }
        return neg ? 1.0 / r : r;
    }
    if (x == 0.0) return (y > 0.0) ? 0.0 : 1.0 / 0.0;
    if (x < 0.0) return (x - x) / (x - x); // NaN
    return soft_exp(y * soft_log(x));
}