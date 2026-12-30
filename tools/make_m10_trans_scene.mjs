// M10b transmission parity scene: opaque colored boxes behind a transmissive glass sphere/box.
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());

function mat(name, base, opts = {}) {
  const s = new Float32Array(64);
  s[0] = 0;
  s[1] = base[0]; s[2] = base[1]; s[3] = base[2]; s[4] = 1;
  s[5] = opts.metallic ?? 0; s[6] = opts.rough ?? 0.5;
  s[21] = 0.5; s[22] = 1; s[23] = 1;
  s[24] = 0; s[25] = 0; s[26] = 1; s[27] = 1;
  s[28] = 1; s[29] = 0; s[30] = 0; s[31] = 1;
  s[45] = opts.ior ?? 1.5; s[46] = 1; s[47] = 1; s[48] = 1; s[49] = 1;
  if (opts.transmission !== undefined) {
    s[51] = opts.transmission;
    s[52] = opts.thickness ?? 1.0;
    s[53] = opts.attDist ?? 4.0;
    const ac = opts.attColor ?? [1, 1, 1];
    s[54] = ac[0]; s[55] = ac[1]; s[56] = ac[2];
    s[50] = opts.dispersion ?? 0;
  }
  const idx = engine.materialAdd(s, name);
  fail("mat " + name, idx);
  return idx;
}

const mRed = mat("t-red", [0.8, 0.1, 0.1], { rough: 0.6 });
const mGreen = mat("t-green", [0.1, 0.7, 0.2], { rough: 0.6 });
const mBlue = mat("t-blue", [0.1, 0.2, 0.8], { rough: 0.6 });
const mGlass = mat("t-glass", [1, 1, 1], { rough: 0.05, transmission: 1.0, thickness: 1.2, ior: 1.5, attDist: 6, attColor: [0.9, 0.95, 1.0] });
const mGlassDisp = mat("t-glassdisp", [1, 1, 1], { rough: 0.05, transmission: 1.0, thickness: 1.2, ior: 1.5, dispersion: 0.6, attDist: 6, attColor: [1, 1, 1] });
const mTint = mat("t-tint", [1, 1, 1], { rough: 0.1, transmission: 0.9, thickness: 2.0, attDist: 1.5, attColor: [0.9, 0.3, 0.2] });

const boxMesh = engine.meshAddPrimitive(1, 0, 0, "t-box");
const sphMesh = engine.meshAddPrimitive(2, 0, 0, "t-sphere");

function put(mesh, m, x, y, z, sx, sy, sz) {
  const e = engine.entityAdd(mesh, m);
  fail("e", e);
  fail("eT", engine.entitySetTransform(e, new Float32Array([x, y, z, 0, 0, 0, 1, sx, sy, sz])));
  fail("eF", engine.entitySetFlags(e, true, true));
  return e;
}

put(boxMesh, mRed, -2.4, 0.8, -3, 1.2, 1.6, 0.3);
put(boxMesh, mGreen, 0, 0.8, -3, 1.2, 1.6, 0.3);
put(boxMesh, mBlue, 2.4, 0.8, -3, 1.2, 1.6, 0.3);
put(sphMesh, mGlass, -1.6, 0.9, 0, 0.9, 0.9, 0.9);
put(sphMesh, mGlassDisp, 0.4, 0.9, 0, 0.9, 0.9, 0.9);
put(boxMesh, mTint, 2.2, 0.9, 0, 0.9, 0.9, 0.9);

const dir = new Float32Array(24);
dir[0] = 0;
dir[1] = 0.4; dir[2] = 0.8; dir[3] = 0.45;
dir[4] = 1.0; dir[5] = 0.96; dir[6] = 0.9;
dir[7] = 3.0;
dir[9] = 0.0;
fail("dir", engine.lightAdd(dir));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m10trans.bscene", import.meta.url), scene);
console.log(`parity_m10trans.bscene bytes=${scene.length} entities=${engine.entityCount()} materials=${engine.materialCount()}`);