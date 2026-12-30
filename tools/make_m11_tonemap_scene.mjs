// M11 tonemap parity scenes: AgX (mode 4) and Neutral (mode 5) over bright emissive + lit spheres.
import fs from "node:fs";
import { Engine } from "../web/wasm.js";
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = new Engine(instance);
function fail(what, rc) { if (rc < 0) { console.error(what + " failed", rc); process.exit(1); } }

function build(mode, file) {
  engine.sceneClear();
  fail("sceneDefault", engine.sceneDefault());
  const sph = engine.meshAddPrimitive(2, 0, 0, "tm-sphere");
  const specs = [
    { base: [1, 0.2, 0.1], em: [1, 0.3, 0.1], es: 6 },
    { base: [0.2, 1, 0.3], em: [0.2, 1, 0.4], es: 10 },
    { base: [0.2, 0.4, 1], em: [0.3, 0.5, 1], es: 16 },
    { base: [1, 1, 1], em: [0, 0, 0], es: 0 },
  ];
  for (let i = 0; i < specs.length; i++) {
    const s = new Float32Array(64);
    s[0] = 0;
    s[1] = specs[i].base[0]; s[2] = specs[i].base[1]; s[3] = specs[i].base[2]; s[4] = 1;
    s[5] = i === 3 ? 0.9 : 0; s[6] = i === 3 ? 0.2 : 0.5;
    s[7] = specs[i].em[0]; s[8] = specs[i].em[1]; s[9] = specs[i].em[2]; s[10] = specs[i].es;
    s[21] = 0.5; s[22] = 1; s[23] = 1;
    s[24] = 0; s[25] = 0; s[26] = 1; s[27] = 1;
    s[28] = 1; s[29] = 0; s[30] = 0; s[31] = 1;
    s[45] = 1.5; s[46] = 1; s[47] = 1; s[48] = 1; s[49] = 1;
    const m = engine.materialAdd(s, "tm-" + i);
    fail("mat", m);
    const e = engine.entityAdd(sph, m);
    fail("e", e);
    const x = (i - 1.5) * 2.0;
    fail("eT", engine.entitySetTransform(e, new Float32Array([x, 0.9, 0, 0, 0, 0, 1, 0.8, 0.8, 0.8])));
    fail("eF", engine.entitySetFlags(e, true, true));
  }
  const dir = new Float32Array(24);
  dir[0] = 0; dir[1] = 0.4; dir[2] = 0.8; dir[3] = 0.45;
  dir[4] = 1; dir[5] = 0.96; dir[6] = 0.9; dir[7] = 3.0; dir[9] = 0;
  fail("dir", engine.lightAdd(dir));
  fail("post", engine.postAdd(0, mode, [1.0, 2.2, 1.0, 0, 0, 0]));
  engine.setPaused(true);
  const scene = engine.sceneSave();
  fs.writeFileSync(new URL("../tests/fixtures/out/" + file, import.meta.url), scene);
  console.log(`${file} bytes=${scene.length} mode=${mode}`);
}

build(4, "parity_m11agx.bscene");
build(5, "parity_m11neutral.bscene");