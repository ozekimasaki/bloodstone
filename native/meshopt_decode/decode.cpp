// EXT_meshopt_compression decoder wrapper (vendored meshoptimizer, MIT).
#include "meshoptimizer.h"
#include <stddef.h>

extern "C" int bsm_decode_vertices(void *dst, size_t count, size_t stride,
                                   const void *src, size_t src_size, int filter) {
    int rc = meshopt_decodeVertexBuffer(dst, count, stride, (const unsigned char *)src, src_size);
    if (rc != 0) return rc;
    if (filter == 1) meshopt_decodeFilterOct(dst, count, stride);
    else if (filter == 2) meshopt_decodeFilterQuat(dst, count, stride);
    else if (filter == 3) meshopt_decodeFilterExp(dst, count, stride);
    return 0;
}

extern "C" int bsm_decode_indices(void *dst, size_t count, size_t index_size,
                                  const void *src, size_t src_size, int sequence) {
    if (sequence) {
        return meshopt_decodeIndexSequence(dst, count, index_size, (const unsigned char *)src, src_size);
    }
    return meshopt_decodeIndexBuffer(dst, count, index_size, (const unsigned char *)src, src_size);
}
