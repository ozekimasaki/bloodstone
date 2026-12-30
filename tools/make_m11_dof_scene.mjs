// M11 DOF parity scene: focus on the middle row, blur foreground/background.
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());

const NEAR = 0.5, FAR = 30, FOV = 0.8;
const sph = engine.meshAddPrimitive(2, 0, 0, "dof-sphere");
function mat(name, base) {
  const s = new Float32Array(64);
  s[0] = 0;
  s[1] = base[0]; s[2] = base[1]; s[3] = base[2]; s[4] = 1;
  s[5] = 0; s[6] = 0.4;
  s[21] = 0.5; s[22] = 1; s[23] = 1;
  s[24] = 0; s[25] = 0; s[26] = 1; s[27] = 1;
  s[28] = 1; s[29] = 0; s[30] = 0; s[31] = 1;
  s[45] = 1.5; s[46] = 1; s[47] = 1; s[48] = 1; s[49] = 1;
  const m = engine.materialAdd(s, name);
  fail("mat", m);
  return m;
}
const cols = [[0.8, 0.2, 0.2], [0.2, 0.7, 0.3], [0.2, 0.3, 0.8], [0.8, 0.7, 0.2]];
const rows = [4, 0, -4];
for (let r = 0; r < rows.length; r++) {
  for (let i = 0; i < 3; i++) {
    const m = mat(`dof-${r}-${i}`, cols[(r + i) % 4]);
    const e = engine.entityAdd(sph, m);
    fail("e", e);
    const x = (i - 1) * 2.0;
    fail("eT", engine.entitySetTransform(e, new Float32Array([x, 0.8, rows[r], 0, 0, 0, 1, 0.7, 0.7, 0.7])));
    fail("eF", engine.entitySetFlags(e, true, true));
  }
}
const dir = new Float32Array(24);
dir[0] = 0; dir[1] = 0.4; dir[2] = 0.8; dir[3] = 0.45;
dir[4] = 1; dir[5] = 0.96; dir[6] = 0.9; dir[7] = 3.0; dir[9] = 0;
fail("dir", engine.lightAdd(dir));
const cam = engine.cameraAdd(1, 0xffff);
fail("cam", cam);
fail("camT", engine.cameraSetTransform(cam, 0, 2.5, 10, 0, 0.8, 0, FOV, NEAR, FAR, 16));
fail("camA", engine.cameraSetActive(cam));
// DOF (focus, aperture, maxCoC, 0, near, far) then ACES tonemap.
fail("dof", engine.postAdd(5, 0, [10.0, 0.3, 5.0, 0, NEAR, FAR]));
fail("tonemap", engine.postAdd(0, 0, [1.0, 2.2, 1.0, 0, 0, 0]));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m11dof.bscene", import.meta.url), scene);
console.log(`parity_m11dof.bscene bytes=${scene.length} entities=${engine.entityCount()}`);