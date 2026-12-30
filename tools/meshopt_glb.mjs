import fs from "node:fs";

const FIX = new URL("../tests/fixtures/meshopt/", import.meta.url);
const meta = JSON.parse(fs.readFileSync(new URL("meta.json", FIX)));
const posEnc = new Uint8Array(fs.readFileSync(new URL("pos_enc.bin", FIX)));
const idxEnc = new Uint8Array(fs.readFileSync(new URL("idx_enc.bin", FIX)));

export function buildMeshoptGlb() {
  const bin = new Uint8Array(posEnc.length + idxEnc.length);
  bin.set(posEnc, 0);
  bin.set(idxEnc, posEnc.length);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "meshopt" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: meta.count, type: "VEC3" },
      { bufferView: 1, componentType: 5125, count: meta.indexCount, type: "SCALAR" },
    ],
    bufferViews: [
      {
        buffer: 0, byteOffset: 0, byteLength: posEnc.length,
        extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: posEnc.length, byteStride: meta.stride, mode: "ATTRIBUTES", filter: "none" } },
      },
      {
        buffer: 0, byteOffset: posEnc.length, byteLength: idxEnc.length,
        extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: posEnc.length, byteLength: idxEnc.length, byteStride: 4, mode: "INDICES", filter: "none" } },
      },
    ],
    buffers: [{ byteLength: bin.length }],
    extensionsUsed: ["EXT_meshopt_compression"],
  };
  const jb = new TextEncoder().encode(JSON.stringify(json));
  const jp = (jb.length + 3) & ~3;
  const total = 12 + 8 + jp + 8 + bin.length;
  const g = new Uint8Array(total);
  const dv = new DataView(g.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jp, true);
  dv.setUint32(16, 0x4e4f534a, true);
  g.fill(0x20, 20, 20 + jp);
  g.set(jb, 20);
  const bs = 20 + jp;
  dv.setUint32(bs, bin.length, true);
  dv.setUint32(bs + 4, 0x004e4942, true);
  g.set(bin, bs + 8);
  return g;
}
