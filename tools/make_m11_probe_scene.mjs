// M11 LightProbe parity scene: SH9 ambient over spheres/box/ground, cool top-lit band.
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());

const NEAR = 0.5, FAR = 30, FOV = 0.8;
const plane = engine.meshAddPrimitive(0, 0, 0, "probe-plane");
const sph = engine.meshAddPrimitive(2, 0, 0, "probe-sphere");
const box = engine.meshAddPrimitive(1, 0, 0, "probe-box");

function mat(name, base, rough) {
  const s = new Float32Array(64);
  s[0] = 0;
  s[1] = base[0]; s[2] = base[1]; s[3] = base[2]; s[4] = 1;
  s[5] = 0; s[6] = rough;
  s[21] = 0.5; s[22] = 1; s[23] = 1;
  s[24] = 0; s[25] = 0; s[26] = 1; s[27] = 1;
  s[28] = 1; s[29] = 0; s[30] = 0; s[31] = 1;
  s[45] = 1.5; s[46] = 1; s[47] = 1; s[48] = 1; s[49] = 1;
  const m = engine.materialAdd(s, name);
  fail("mat " + name, m);
  return m;
}
const mGround = mat("probe-ground", [0.6, 0.6, 0.62], 0.8);
const mRed = mat("probe-red", [0.75, 0.2, 0.18], 0.5);
const mGreen = mat("probe-green", [0.2, 0.6, 0.3], 0.5);
const mBlue = mat("probe-blue", [0.2, 0.3, 0.7], 0.5);

function put(mesh, m, x, y, z, sx, sy, sz) {
  const e = engine.entityAdd(mesh, m);
  fail("e", e);
  fail("eT", engine.entitySetTransform(e, new Float32Array([x, y, z, 0, 0, 0, 1, sx, sy, sz])));
  fail("eF", engine.entitySetFlags(e, true, true));
}
put(plane, mGround, 0, 0, 0, 12, 1, 12);
put(sph, mRed, -1.6, 0.7, 0, 0.7, 0.7, 0.7);
put(sph, mGreen, 0, 0.7, 0.4, 0.7, 0.7, 0.7);
put(sph, mBlue, 1.6, 0.7, -0.2, 0.7, 0.7, 0.7);
put(box, mRed, 0.2, 0.5, -1.8, 0.9, 0.5, 0.9);

const dir = new Float32Array(24);
dir[0] = 0; dir[1] = 0.4; dir[2] = 0.8; dir[3] = 0.45;
dir[4] = 1; dir[5] = 0.96; dir[6] = 0.9; dir[7] = 1.2; dir[9] = 0;
fail("dir", engine.lightAdd(dir));

const cam = engine.cameraAdd(1, 0xffff);
fail("cam", cam);
fail("camT", engine.cameraSetTransform(cam, 5, 4.5, 7, 0, 0.5, 0, FOV, NEAR, FAR, 16));
fail("camA", engine.cameraSetActive(cam));

// 係数は irradiance ドメイン、格納 sh[i*3+c]、基底順 [L0, y, z, x, xy, yz, 3z²−1, xz, x²−y²]。
const sh = new Float32Array(27);
const putSh = (i, r, g, b) => { sh[i * 3] = r; sh[i * 3 + 1] = g; sh[i * 3 + 2] = b; };
putSh(0, 0.28, 0.34, 0.48);
putSh(2, 0.10, 0.14, 0.22);
putSh(3, 0.06, 0.01, -0.04);
putSh(1, 0.01, 0.02, 0.03);
putSh(6, 0.02, 0.02, 0.04);
fail("probe", engine.lightprobeSet(sh));
fail("tonemap", engine.postAdd(0, 0, [1.0, 2.2, 1.0, 0, 0, 0]));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m11probe.bscene", import.meta.url), scene);
console.log(`parity_m11probe.bscene bytes=${scene.length} entities=${engine.entityCount()}`);
