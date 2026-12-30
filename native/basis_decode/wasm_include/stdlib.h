#ifndef BS_BASIS_STDLIB_H
#define BS_BASIS_STDLIB_H
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
void *malloc(size_t);
void *calloc(size_t, size_t);
void *realloc(void *, size_t);
void free(void *);
void qsort(void *, size_t, size_t, int (*)(const void *, const void *));
void abort(void);
void exit(int);
int abs(int);
long labs(long);
long long llabs(long long);
#ifdef __cplusplus
}
#endif
#endif
