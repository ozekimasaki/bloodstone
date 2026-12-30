#ifndef BS_BASIS_MATH_H
#define BS_BASIS_MATH_H
#ifdef __cplusplus
extern "C" {
#endif
double sqrt(double); float sqrtf(float);
double fabs(double); float fabsf(float);
double floor(double); float floorf(float);
double ceil(double); float ceilf(float);
double round(double); float roundf(float);
double pow(double, double); float powf(float, float);
double log2(double); float log2f(float);
double exp2(double); float exp2f(float);
double log(double); float logf(float);
double exp(double); float expf(float);
double fmod(double, double); float fmodf(float, float);
double ldexp(double, int);
double trunc(double); float truncf(float);
long lrint(double); long lrintf(float);
long long llrint(double); long long llrintf(float);
long lround(double); long lroundf(float);
double rint(double); float rintf(float);
double nearbyint(double); float nearbyintf(float);
double copysign(double, double); float copysignf(float, float);
double fma(double, double, double); float fmaf(float, float, float);
double tan(double); float tanf(float);
double asin(double); float asinf(float);
double acos(double); float acosf(float);
double atan(double); float atanf(float);
double sinh(double); float sinhf(float);
double cosh(double); float coshf(float);
double tanh(double); float tanhf(float);
double frexp(double, int*); float frexpf(float, int*);
double modf(double, double*); float modff(float, float*);
int isnan(double); int isinf(double);
double sin(double); float sinf(float);
double cos(double); float cosf(float);
double atan2(double, double); float atan2f(float, float);
#ifdef __cplusplus
}
#endif
#endif
