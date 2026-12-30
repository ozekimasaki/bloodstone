// 4MiB 超 8MiB 以下の有効 .bscene を生成する（e2e 16e 用）。
// 1024² RGBA テクスチャの base64（約 5.6MiB）を含むシーンを書き出す。
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const out = process.argv[2];
if (!out) {
  console.error("usage: node tools/make_big_scene.mjs <out.bscene>");
  process.exit(2);
}
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
engine.sceneClear();
engine.sceneDefault();
const tid = engine.textureCreate(1024, 1024, true);
const px = new Uint8Array(1024 * 1024 * 4);
for (let i = 0; i < px.length; i += 4) {
  px[i] = i & 255;
  px[i + 1] = (i >> 8) & 255;
  px[i + 2] = 128;
  px[i + 3] = 255;
}
engine.textureUpload(tid, 0, px);
const saved = engine.sceneSave();
fs.writeFileSync(out, saved);
console.log(`big scene: ${saved.length} bytes -> ${out}`);