#!/usr/bin/env node
// assets/sample.glb を生成する（依存なし、決定的出力）。
// 使い方: node tools/make_sample_glb.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets", "sample.glb");

const chunks = [];
let binLength = 0;

function align4() {
  while (binLength % 4 !== 0) {
    chunks.push(Buffer.alloc(1, 0));
    binLength += 1;
  }
}

function addView(bytes, stride) {
  align4();
  const offset = binLength;
  chunks.push(bytes);
  binLength += bytes.length;
  const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
  if (stride) view.byteStride = stride;
  return view;
}

// ---- ジオメトリ ----

function buildCube() {
  const faces = [
    { n: [1, 0, 0], u: [0, 0, -1] },
    { n: [-1, 0, 0], u: [0, 0, 1] },
    { n: [0, 1, 0], u: [1, 0, 0] },
    { n: [0, -1, 0], u: [1, 0, 0] },
    { n: [0, 0, 1], u: [1, 0, 0] },
    { n: [0, 0, -1], u: [-1, 0, 0] },
  ];
  const verts = [];
  const indices = [];
  for (const { n, u } of faces) {
    const v = [
      n[1] * u[2] - n[2] * u[1],
      n[2] * u[0] - n[0] * u[2],
      n[0] * u[1] - n[1] * u[0],
    ];
    const c = [n[0] * 0.5, n[1] * 0.5, n[2] * 0.5];
    const corners = [
      [-1, -1, 0, 0],
      [1, -1, 1, 0],
      [1, 1, 1, 1],
      [-1, 1, 0, 1],
    ];
    const base = verts.length / 8;
    for (const [su, sv, tu, tv] of corners) {
      verts.push(
        c[0] + (u[0] * su + v[0] * sv) * 0.5,
        c[1] + (u[1] * su + v[1] * sv) * 0.5,
        c[2] + (u[2] * su + v[2] * sv) * 0.5,
        n[0], n[1], n[2],
        tu, tv,
      );
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const interleaved = Buffer.alloc(verts.length * 4);
  for (let i = 0; i < verts.length; i++) interleaved.writeFloatLE(verts[i], i * 4);
  const idx = Buffer.alloc(indices.length * 2);
  for (let i = 0; i < indices.length; i++) idx.writeUInt16LE(indices[i], i * 2);
  return { interleaved, vertexCount: verts.length / 8, idx, indexCount: indices.length };
}

const cube = buildCube();

// 2 三角形の板（インデックス・法線なし。法線は面積加重で計算される）
const panelPos = [
  -0.5, -0.5, 0.0, 0.5, -0.5, 0.0, 0.5, 0.5, 0.0,
  -0.5, -0.5, 0.0, 0.5, 0.5, 0.0, -0.5, 0.5, 0.0,
];
const panelUv = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];

// 1 三角形（材質なし → glTF Default）
const triPos = [-0.3, -0.2, 0.01, 0.3, -0.2, 0.01, 0.0, 0.3, 0.01];

function f32(values) {
  const b = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) b.writeFloatLE(values[i], i * 4);
  return b;
}

const views = [];
const cubeView = addView(cube.interleaved, 32);
views.push(cubeView);
const cubeIdxView = addView(cube.idx);
views.push(cubeIdxView);
const panelPosView = addView(f32(panelPos));
views.push(panelPosView);
const panelUvView = addView(f32(panelUv));
views.push(panelUvView);
const triPosView = addView(f32(triPos));
views.push(triPosView);

const accessors = [
  { bufferView: 0, byteOffset: 0, componentType: 5126, count: cube.vertexCount, type: "VEC3", min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
  { bufferView: 0, byteOffset: 12, componentType: 5126, count: cube.vertexCount, type: "VEC3" },
  { bufferView: 0, byteOffset: 24, componentType: 5126, count: cube.vertexCount, type: "VEC2" },
  { bufferView: 1, byteOffset: 0, componentType: 5123, count: cube.indexCount, type: "SCALAR" },
  { bufferView: 2, byteOffset: 0, componentType: 5126, count: 6, type: "VEC3", min: [-0.5, -0.5, 0.0], max: [0.5, 0.5, 0.0] },
  { bufferView: 3, byteOffset: 0, componentType: 5126, count: 6, type: "VEC2" },
  { bufferView: 4, byteOffset: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.3, -0.2, 0.01], max: [0.3, 0.3, 0.01] },
];

align4();
const bin = Buffer.concat(chunks);

const gltf = {
  asset: { version: "2.0", generator: "bloodstone tools/make_sample_glb.mjs" },
  buffers: [{ byteLength: bin.length }],
  bufferViews: views,
  accessors,
  materials: [
    {
      name: "Copper",
      pbrMetallicRoughness: { baseColorFactor: [0.72, 0.45, 0.2, 1.0], metallicFactor: 1.0, roughnessFactor: 0.3 },
    },
    {
      name: "Glow",
      pbrMetallicRoughness: { baseColorFactor: [0.1, 0.2, 0.3, 1.0], metallicFactor: 0.0, roughnessFactor: 0.8 },
      emissiveFactor: [0.2, 0.6, 1.0],
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2.5 } },
    },
  ],
  meshes: [
    {
      name: "Cube",
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }],
    },
    {
      name: "Panel",
      primitives: [
        { attributes: { POSITION: 4, TEXCOORD_0: 5 }, material: 1 },
        { attributes: { POSITION: 6 } },
      ],
    },
  ],
  nodes: [
    { name: "Stage", translation: [0, 0, -2], children: [1, 2, 3] },
    { name: "CubeNode", mesh: 0, translation: [0, 0.75, 0], rotation: [0, 0.3826834, 0, 0.9238795] },
    { name: "PanelNode", mesh: 1, translation: [-1.2, 0.8, 0], scale: [1.6, 1, 1] },
    {
      name: "Mirror",
      mesh: 0,
      matrix: [
        -0.6, 0, 0, 0,
        0, 0.6, 0, 0,
        0, 0, 0.6, 0,
        1.2, 0.75, 0, 1,
      ],
    },
  ],
  scenes: [{ name: "Sample", nodes: [0] }],
  scene: 0,
  extensionsUsed: ["KHR_materials_emissive_strength"],
};

let jsonBuf = Buffer.from(JSON.stringify(gltf), "utf8");
while (jsonBuf.length % 4 !== 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(" ")]);

const total = 12 + 8 + jsonBuf.length + 8 + bin.length;
const header = Buffer.alloc(12);
header.write("glTF", 0, "ascii");
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);

function chunkHeader(len, type) {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(len, 0);
  h.writeUInt32LE(type, 4);
  return h;
}

const glb = Buffer.concat([
  header,
  chunkHeader(jsonBuf.length, 0x4e4f534a),
  jsonBuf,
  chunkHeader(bin.length, 0x004e4942),
  bin,
]);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, glb);
console.log(`sample.glb: ${glb.length} bytes`);
