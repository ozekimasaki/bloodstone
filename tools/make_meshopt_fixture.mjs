import fs from "node:fs";
import { buildMeshoptGlb } from "./meshopt_glb.mjs";
fs.writeFileSync(new URL("../tests/fixtures/meshopt/sample.glb", import.meta.url), buildMeshoptGlb());
console.log("meshopt fixture glb written");
