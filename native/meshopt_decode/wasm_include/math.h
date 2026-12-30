#ifndef BS_WASM_MATH_H
#define BS_WASM_MATH_H
#ifdef __cplusplus
extern "C" {
#endif
double sqrt(double x);
float sqrtf(float x);
float fabsf(float x);
double ldexp(double x, int exp);
#ifdef __cplusplus
}
#endif
#endif
