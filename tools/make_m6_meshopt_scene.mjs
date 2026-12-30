// meshopt 圧縮 GLB を取り込んだシーンを parity 用に保存する。
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
import { createMeshoptDecoder } from "../web/meshopt_decode.js";
import { buildMeshoptGlb } from "./meshopt_glb.mjs";

const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
const mw = fs.readFileSync(new URL("../dist/meshopt_decode.wasm", import.meta.url));
const mi = await WebAssembly.instantiate(mw, {});
engine.setMeshoptDecoder(createMeshoptDecoder(mi));
engine.sceneClear();
engine.sceneDefault();
const rc = engine.gltfImport(buildMeshoptGlb());
if (rc < 0) {
  console.error("meshopt import failed", rc);
  process.exit(1);
}
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m6meshopt.bscene", import.meta.url), scene);
console.log(`parity_m6meshopt.bscene bytes=${scene.length} entities=${engine.entityCount()}`);
