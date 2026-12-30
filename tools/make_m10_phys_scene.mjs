// Physical material parity scene (M10a): clearcoat lobe + ior/specularIntensity Fresnel.
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }
engine.sceneClear();
fail("sceneDefault", engine.sceneDefault());

function physMat(name, base, metallic, rough, clearcoat, ccr, ior, specInt, opts = {}) {
  const s = new Float32Array(64);
  s[0] = 0;
  s[1] = base[0]; s[2] = base[1]; s[3] = base[2]; s[4] = 1;
  s[5] = metallic; s[6] = rough;
  s[21] = 0.5; s[22] = 1; s[23] = 1;
  s[24] = 0; s[25] = 0; s[26] = 1; s[27] = 1;
  s[28] = 1; s[29] = 0; s[30] = 0; s[31] = 1;
  s[32] = clearcoat; s[33] = ccr;
  s[45] = ior; s[46] = specInt;
  s[47] = 1; s[48] = 1; s[49] = 1;
  if (opts.specColor) { s[47] = opts.specColor[0]; s[48] = opts.specColor[1]; s[49] = opts.specColor[2]; }
  if (opts.sheen !== undefined) {
    s[34] = opts.sheen;
    s[35] = opts.sheenRough ?? 0.5;
    const sc = opts.sheenColor ?? [1, 1, 1];
    s[36] = sc[0]; s[37] = sc[1]; s[38] = sc[2];
  }
  if (opts.aniso !== undefined) {
    s[43] = opts.aniso;
    s[44] = opts.anisoRot ?? 0;
  }
  if (opts.irid !== undefined) {
    s[39] = opts.irid;
    s[40] = opts.iridIor ?? 1.3;
    s[41] = opts.iridMin ?? 100;
    s[42] = opts.iridMax ?? 400;
  }
  const idx = engine.materialAdd(s, name);
  fail("mat " + name, idx);
  return idx;
}

const mBase = physMat("m10-base", [0.7, 0.2, 0.2], 0.0, 0.5, 0.0, 0.0, 1.5, 1.0);
const mCoat = physMat("m10-coat", [0.7, 0.2, 0.2], 0.0, 0.5, 1.0, 0.03, 1.5, 1.0);
const mCoatRough = physMat("m10-coatrough", [0.2, 0.5, 0.7], 0.0, 0.6, 1.0, 0.4, 1.5, 1.0);
const mIor = physMat("m10-ior", [0.9, 0.9, 0.9], 0.0, 0.2, 0.0, 0.0, 2.4, 1.0);
const mSpec = physMat("m10-spec", [0.9, 0.9, 0.9], 0.0, 0.2, 0.0, 0.0, 1.5, 0.2);
const mMetal = physMat("m10-metal", [0.9, 0.6, 0.2], 1.0, 0.25, 0.6, 0.1, 1.5, 1.0);
const mSheen = physMat("m10-sheen", [0.15, 0.1, 0.3], 0.0, 0.9, 0.0, 0.0, 1.5, 1.0,
  { sheen: 1.0, sheenRough: 0.4, sheenColor: [0.9, 0.5, 0.7] });
const mSpecCol = physMat("m10-speccol", [0.9, 0.9, 0.9], 0.0, 0.15, 0.0, 0.0, 1.5, 1.0,
  { specColor: [1.0, 0.3, 0.2] });
const mAniso = physMat("m10-aniso", [0.85, 0.85, 0.9], 1.0, 0.3, 0.0, 0.0, 1.5, 1.0,
  { aniso: 0.85, anisoRot: 0.6 });
const mIrid = physMat("m10-irid", [0.9, 0.9, 0.9], 0.0, 0.1, 0.0, 0.0, 1.5, 1.0,
  { irid: 1.0, iridIor: 1.3, iridMin: 100, iridMax: 400 });

const sphMesh = engine.meshAddPrimitive(2, 0, 0, "m10-sphere");
const mats = [mBase, mCoat, mCoatRough, mIor, mSpec, mMetal, mSheen, mSpecCol, mAniso, mIrid];
for (let i = 0; i < mats.length; i++) {
  const e = engine.entityAdd(sphMesh, mats[i]);
  fail("e" + i, e);
  const x = (i - 4.5) * 1.8;
  fail("eT" + i, engine.entitySetTransform(e, new Float32Array([x, 0.9, 0, 0, 0, 0, 1, 0.75, 0.75, 0.75])));
  fail("eF" + i, engine.entitySetFlags(e, true, true));
}

const dir = new Float32Array(24);
dir[0] = 0;
dir[1] = 0.4; dir[2] = 0.8; dir[3] = 0.45;
dir[4] = 1.0; dir[5] = 0.96; dir[6] = 0.9;
dir[7] = 3.0;
dir[9] = 0.0;
fail("dir", engine.lightAdd(dir));
engine.setPaused(true);
const scene = engine.sceneSave();
fs.writeFileSync(new URL("../tests/fixtures/out/parity_m10phys.bscene", import.meta.url), scene);
console.log(`parity_m10phys.bscene bytes=${scene.length} entities=${engine.entityCount()} materials=${engine.materialCount()}`);