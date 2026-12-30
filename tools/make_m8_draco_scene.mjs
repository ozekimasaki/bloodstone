// KHR_draco_mesh_compression GLB を取り込んだシーンを parity 用に保存する。
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
import { createDracoDecoder } from "../web/draco_decode.js";

const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
const dw = fs.readFileSync(new URL("../dist/draco_decode.wasm", import.meta.url));
const di = await WebAssembly.instantiate(dw, {});
engine.setDracoDecoder(createDracoDecoder(di));
engine.sceneClear();
const glb = fs.readFileSync(new URL("../tests/fixtures/draco/small.glb", import.meta.url));
const rc = engine.gltfImport(glb);
if (rc < 0) {
  console.error("draco import failed", rc);
  process.exit(1);
}
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m8draco.bscene", import.meta.url), scene);
console.log(`parity_m8draco.bscene bytes=${scene.length} entities=${engine.entityCount()} meshes=${engine.meshCount()}`);