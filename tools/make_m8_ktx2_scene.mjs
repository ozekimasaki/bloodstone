// KTX2 (KHR_texture_basisu) GLB を取り込んだシーンを parity 用に保存する。
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
import { createBasisDecoder } from "../web/basis_decode.js";

const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
const bw = fs.readFileSync(new URL("../dist/basis_decode.wasm", import.meta.url));
const bi = await WebAssembly.instantiate(bw, {});
engine.setBasisDecoder(createBasisDecoder(bi));
engine.sceneClear();
engine.sceneDefault();
const glb = fs.readFileSync(new URL("../tests/fixtures/ktx2/sample.glb", import.meta.url));
const rc = engine.gltfImport(glb);
if (rc < 0) {
  console.error("ktx2 import failed", rc);
  process.exit(1);
}
const ent = engine.entityCount() - 1;
engine.entitySetTransform(ent, new Float32Array([0, 1.0, 0, 0, 0, 0, 1, 2, 2, 2]));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m8ktx2.bscene", import.meta.url), scene);
console.log(`parity_m8ktx2.bscene bytes=${scene.length} entities=${engine.entityCount()} textures=${engine.textureCount()}`);