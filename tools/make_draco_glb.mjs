// Build a KHR_draco_mesh_compression .glb fixture from bunny_gltf.drc.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const drcPath = process.argv[2] || "tests/fixtures/draco/bunny_gltf.drc";
const glbPath = process.argv[3] || "tests/fixtures/draco/bunny.glb";
const drc = fs.readFileSync(root + drcPath);
const wasm = fs.readFileSync(root + "dist/draco_decode.wasm");
const { instance } = await WebAssembly.instantiate(wasm, {});
const ex = instance.exports;

function u32(p) { return new DataView(ex.memory.buffer).getUint32(p, true); }
ex.bs_reset();
const sp = ex.bs_alloc(drc.length, 16);
new Uint8Array(ex.memory.buffer).set(drc, sp);
const vc = 100000, ic = 400000;
const posp = ex.bs_alloc(vc * 3 * 4, 16);
const nrmp = ex.bs_alloc(vc * 3 * 4, 16);
const uvp = ex.bs_alloc(vc * 2 * 4, 16);
const idxp = ex.bs_alloc(ic * 4, 16);
const nptsp = ex.bs_alloc(4, 4), nidxp = ex.bs_alloc(4, 4);
const rc = ex.bsd_decode_mesh(sp, drc.length, posp, vc, nrmp, vc, uvp, vc, idxp, ic, nptsp, nidxp);
if (rc !== 0) { console.error("decode failed rc=" + rc); process.exit(1); }
const npts = u32(nptsp), nidx = u32(nidxp);
const pos = new Float32Array(ex.memory.buffer, posp, npts * 3);
const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < npts; i++) for (let c = 0; c < 3; c++) {
  const v = pos[i * 3 + c];
  if (v < mn[c]) mn[c] = v;
  if (v > mx[c]) mx[c] = v;
}

const doc = {
  asset: { version: "2.0", generator: "bloodstone-make-draco-glb" },
  extensionsUsed: ["KHR_draco_mesh_compression"],
  extensionsRequired: ["KHR_draco_mesh_compression"],
  scene: 0,
  scenes: [{ nodes: [0, 1] }],
  nodes: [{ mesh: 0 }, { camera: 0, translation: [0, 2.2, 3.2], rotation: [-0.2966, 0, 0, 0.955] }],
  cameras: [{ type: "perspective", perspective: { yfov: 0.8, znear: 0.1, zfar: 100 } }],
  meshes: [{ primitives: [{
    attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
    indices: 3, mode: 4, material: 0,
    extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 } } },
  }] }],
  materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
  accessors: [
    { componentType: 5126, count: npts, type: "VEC3", min: mn, max: mx },
    { componentType: 5126, count: npts, type: "VEC3" },
    { componentType: 5126, count: npts, type: "VEC2" },
    { componentType: 5125, count: nidx, type: "SCALAR" },
  ],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: drc.length }],
  buffers: [{ byteLength: drc.length }],
};

const jsonBuf = Buffer.from(JSON.stringify(doc), "utf8");
const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
const jsonChunk = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
const binPad = (4 - (drc.length % 4)) % 4;
const binChunk = Buffer.concat([drc, Buffer.alloc(binPad, 0)]);
const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);
const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonChunk.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
const bh = Buffer.alloc(8); bh.writeUInt32LE(binChunk.length, 0); bh.writeUInt32LE(0x004e4942, 4);
const glb = Buffer.concat([header, jh, jsonChunk, bh, binChunk]);
fs.writeFileSync(root + glbPath, glb);
console.log(`${glbPath} written: npts=${npts} nidx=${nidx} bytes=${glb.length}`);