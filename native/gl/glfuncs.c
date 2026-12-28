#include "glfuncs.h"

#include <stdio.h>

#define BSG_GL_DEFINE(type, name) type name = NULL;
BSG_GL_FUNCTIONS(BSG_GL_DEFINE)
#undef BSG_GL_DEFINE

int bsgl_load(void *(*get_proc)(const char *name), char *missing, size_t missing_cap) {
    int count = 0;
    int first = 1;
#define BSG_GL_LOAD(type, name)                                                              \
    do {                                                                                     \
        void *fn_ = get_proc(#name);                                                         \
        if (!fn_) {                                                                          \
            count++;                                                                         \
            if (first) {                                                                     \
                first = 0;                                                                   \
                if (missing && missing_cap > 0) {                                            \
                    snprintf(missing, missing_cap, "%s", #name);                             \
                }                                                                            \
            }                                                                                \
        }                                                                                    \
        *(void **)(&name) = fn_;                                                             \
    } while (0);
    BSG_GL_FUNCTIONS(BSG_GL_LOAD)
#undef BSG_GL_LOAD
    return count;
}
