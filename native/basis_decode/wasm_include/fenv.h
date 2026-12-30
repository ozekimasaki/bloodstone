#ifndef BS_BASIS_FENV_H
#define BS_BASIS_FENV_H
typedef int fenv_t; typedef int fexcept_t;
#define FE_ALL_EXCEPT 0
#ifdef __cplusplus
extern "C" {
#endif
int feclearexcept(int); int fetestexcept(int); int fegetenv(fenv_t*); int fesetenv(const fenv_t*);
#ifdef __cplusplus
}
#endif
#endif
