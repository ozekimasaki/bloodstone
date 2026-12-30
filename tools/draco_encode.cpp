// Small Draco mesh encoder used to generate test fixtures (native, host STL).
#include "draco/compression/encode.h"
#include "draco/mesh/mesh.h"
#include "draco/attributes/point_attribute.h"
#include "draco/core/data_buffer.h"
#include <cstdio>
#include <cstdint>
#include <cmath>
#include <memory>
#include <vector>

int main(int argc, char **argv) {
  const int N = 24;
  const int nv = N * N;
  std::vector<float> pos(nv * 3), nrm(nv * 3), uv(nv * 2);
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) {
    int i = y * N + x;
    float fx = (float)x / (N - 1), fy = (float)y / (N - 1);
    pos[i * 3] = fx * 2 - 1;
    pos[i * 3 + 1] = 0.35f * sinf(fx * 6.2831853f) * cosf(fy * 6.2831853f);
    pos[i * 3 + 2] = fy * 2 - 1;
    nrm[i * 3] = 0; nrm[i * 3 + 1] = 0; nrm[i * 3 + 2] = 0;
    uv[i * 2] = fx; uv[i * 2 + 1] = fy;
  }
  std::vector<uint32_t> idx;
  for (int y = 0; y < N - 1; y++) for (int x = 0; x < N - 1; x++) {
    uint32_t a = y * N + x, b = a + 1, c = a + N, d = c + 1;
    idx.push_back(a); idx.push_back(c); idx.push_back(b);
    idx.push_back(b); idx.push_back(c); idx.push_back(d);
  }
  draco::Mesh mesh;
  mesh.set_num_points(nv);
  auto pa = std::make_unique<draco::PointAttribute>();
  pa->Init(draco::GeometryAttribute::POSITION, 3, draco::DT_FLOAT32, false, nv);
  pa->buffer()->Update(pos.data(), (int64_t)nv * 12);
  mesh.AddAttribute(std::move(pa));
  auto na = std::make_unique<draco::PointAttribute>();
  na->Init(draco::GeometryAttribute::NORMAL, 3, draco::DT_FLOAT32, false, nv);
  na->buffer()->Update(nrm.data(), (int64_t)nv * 12);
  mesh.AddAttribute(std::move(na));
  auto ua = std::make_unique<draco::PointAttribute>();
  ua->Init(draco::GeometryAttribute::TEX_COORD, 2, draco::DT_FLOAT32, false, nv);
  ua->buffer()->Update(uv.data(), (int64_t)nv * 8);
  mesh.AddAttribute(std::move(ua));
  for (size_t f = 0; f < idx.size() / 3; f++) {
    draco::Mesh::Face face{draco::PointIndex(idx[f * 3]), draco::PointIndex(idx[f * 3 + 1]), draco::PointIndex(idx[f * 3 + 2])};
    mesh.AddFace(face);
  }
  draco::Encoder enc;
  enc.SetSpeedOptions(5, 5);
  enc.SetEncodingMethod(draco::MESH_EDGEBREAKER_ENCODING);
  enc.SetAttributeQuantization(draco::GeometryAttribute::POSITION, 14);
  enc.SetAttributeQuantization(draco::GeometryAttribute::TEX_COORD, 12);
  draco::EncoderBuffer buf;
  draco::Status st = enc.EncodeMeshToBuffer(mesh, &buf);
  if (!st.ok()) { printf("encode fail: %s\n", st.error_msg()); return 1; }
  const char *out = argc >= 2 ? argv[1] : "small.drc";
  FILE *f = fopen(out, "wb");
  if (!f) { printf("open fail\n"); return 1; }
  fwrite(buf.data(), 1, buf.size(), f);
  fclose(f);
  printf("encoded %s: nv=%d ni=%zu bytes=%zu\n", out, nv, idx.size(), buf.size());
  return 0;
}