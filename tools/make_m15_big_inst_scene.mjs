// 16384-instance stress scene (M15 / I36), deterministic xorshift32 placement.
// Run: node tools/make_m15_big_inst_scene.mjs <out.bscene>
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const out = process.argv[2];
if (!out) {
  console.error("usage: node tools/make_m15_big_inst_scene.mjs <out.bscene>");
  process.exit(2);
}
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
engine.sceneClear();
engine.sceneDefault();
const mesh = engine.meshAddPrimitive(1, 0, 0, "inst16k");
const mat = engine.materialFind("default");
const N = 16384;
const ins = engine.instancerAdd(mesh, mat, N);
if (ins < 0) throw new Error(`instancerAdd failed: ${ins}`);
let s = 0x12345678 >>> 0;
const rnd = () => {
  s ^= s << 13; s >>>= 0;
  s ^= s >> 17;
  s ^= s << 5; s >>>= 0;
  return s / 4294967296;
};
const m = new Float32Array(16);
for (let i = 0; i < N; i++) {
  const x = (rnd() - 0.5) * 200;
  const y = (rnd() - 0.5) * 200;
  const z = (rnd() - 0.5) * 200;
  const sc = 0.5 + rnd() * 1.5;
  m.set([sc, 0, 0, 0, 0, sc, 0, 0, 0, 0, sc, 0, x, y, z, 1]);
  engine.instancerSetMatrix(ins, i, m);
}
const saved = engine.sceneSave();
fs.writeFileSync(out, saved);
console.log(`16k instance scene: ${saved.length} bytes -> ${out}`);