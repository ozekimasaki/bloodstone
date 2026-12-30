// Draco mesh decoder C export (shared native + wasm).
#include "draco/compression/decode.h"
#include "draco/mesh/mesh.h"
#include "draco/attributes/geometry_attribute.h"
#include <stdint.h>

// Decodes a Draco buffer to a triangle mesh, extracting POSITION/NORMAL/TEX_COORD_0
// and face indices. Returns 0 on success, negative on error.
extern "C" int bsd_decode_mesh(const uint8_t *data, uint32_t len,
                               float *pos, uint32_t pos_cap,
                               float *nrm, uint32_t nrm_cap,
                               float *uv, uint32_t uv_cap,
                               uint32_t *idx, uint32_t idx_cap,
                               uint32_t *out_npts, uint32_t *out_nidx) {
    draco::DecoderBuffer buffer;
    buffer.Init(reinterpret_cast<const char *>(data), len);
    draco::Decoder decoder;
    draco::Mesh mesh;
    if (!decoder.DecodeBufferToGeometry(&buffer, &mesh).ok()) return -1;
    uint32_t npts = (uint32_t)mesh.num_points();
    uint32_t nfaces = (uint32_t)mesh.num_faces();
    if (out_npts) *out_npts = npts;
    if (out_nidx) *out_nidx = nfaces * 3;
    const draco::PointAttribute *pa = mesh.GetNamedAttribute(draco::GeometryAttribute::POSITION);
    if (pa && pos) {
        for (uint32_t i = 0; i < npts && i < pos_cap; i++) {
            float v[3] = {0, 0, 0};
            pa->GetValue(draco::AttributeValueIndex(i), v);
            pos[i * 3] = v[0]; pos[i * 3 + 1] = v[1]; pos[i * 3 + 2] = v[2];
        }
    }
    const draco::PointAttribute *na = mesh.GetNamedAttribute(draco::GeometryAttribute::NORMAL);
    if (na && nrm) {
        for (uint32_t i = 0; i < npts && i < nrm_cap; i++) {
            float v[3] = {0, 0, 0};
            na->GetValue(draco::AttributeValueIndex(i), v);
            nrm[i * 3] = v[0]; nrm[i * 3 + 1] = v[1]; nrm[i * 3 + 2] = v[2];
        }
    }
    const draco::PointAttribute *ta = mesh.GetNamedAttribute(draco::GeometryAttribute::TEX_COORD);
    if (ta && uv) {
        for (uint32_t i = 0; i < npts && i < uv_cap; i++) {
            float v[2] = {0, 0};
            ta->GetValue(draco::AttributeValueIndex(i), v);
            uv[i * 2] = v[0]; uv[i * 2 + 1] = v[1];
        }
    }
    if (idx) {
        for (uint32_t f = 0; f < nfaces && f * 3 + 2 < idx_cap; f++) {
            const draco::Mesh::Face face = mesh.face(draco::FaceIndex(f));
            idx[f * 3] = face[0].value();
            idx[f * 3 + 1] = face[1].value();
            idx[f * 3 + 2] = face[2].value();
        }
    }
    return 0;
}