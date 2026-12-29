// Build the M5 parity scene: import the OBJ+MTL, STL and PLY samples into one
// scene (on top of sceneDefault) and save it as tests/fixtures/out/parity_m5.bscene.
// Run: node tools/make_m5_scene.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Engine } from "../web/wasm.js";
import { objImport, stlImport, plyImport } from "../web/loaders.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM = path.join(ROOT, "dist", "bloodstone.wasm");
const SAMPLES = path.join(ROOT, "assets", "samples");
const OUT_DIR = path.join(ROOT, "tests", "fixtures", "out");
const OUT = path.join(OUT_DIR, "parity_m5.bscene");

const read = (name) => new Uint8Array(fs.readFileSync(path.join(SAMPLES, name)));

const { instance } = await WebAssembly.instantiate(fs.readFileSync(WASM), {});
const engine = new Engine(instance);

const rcDefault = engine.sceneDefault();
if (rcDefault < 0) throw new Error(`sceneDefault failed: ${rcDefault}`);

const rcObj = await objImport(engine, read("cube.obj"), read("cube.mtl"), []);
if (rcObj < 0) throw new Error(`cube.obj import failed: ${rcObj}`);

const rcStl = await stlImport(engine, read("tetra.stl"));
if (rcStl < 0) throw new Error(`tetra.stl import failed: ${rcStl}`);

const rcPly = await plyImport(engine, read("quad.ply"));
if (rcPly < 0) throw new Error(`quad.ply import failed: ${rcPly}`);

const saved = engine.sceneSave();
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, saved);

console.log(
  `make_m5_scene: obj+${rcObj} stl+${rcStl} ply+${rcPly} ` +
  `entities=${engine.entityCount()} meshes=${engine.meshCount()} materials=${engine.materialCount()} ` +
  `-> ${path.relative(ROOT, OUT)} (${saved.length} bytes)`,
);