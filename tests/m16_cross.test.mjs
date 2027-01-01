import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Engine } from "../web/wasm.js";
import { createUsdDecoder } from "../web/usd_decode.js";
import { createFbxDecoder } from "../web/fbx_decode.js";

// L3 cross-format gate: the SAME authored asset (cross scene: World + animated
// AnimCube cube + SkelRoot/Skeleton/Bone0/Bone1 + 2-triangle SkinMesh +
// M_Red/M_Glow materials) is imported four ways through the same web-host
// paths the app uses: glTF (.glb), FBX (.fbx via ufbx wasm), USD ASCII
// (.usda) and USD crate (.usdc). Everything the formats agree on must agree
// within f32 round-trip tolerance; per-axis diffs are reported in messages.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIX = path.join(ROOT, "tests/fixtures/usd");
const FBX_WASM = path.join(ROOT, "dist/fbx_decode.wasm");

if (!fs.existsSync(path.join(FIX, "cross.usdc"))) {
  execFileSync("node", [path.join(ROOT, "tools/make_usd_fixture.mjs")], { cwd: ROOT, stdio: "inherit" });
}
if (!fs.existsSync(FBX_WASM)) {
  execFileSync("sh", [path.join(ROOT, "native/fbx_decode/build_wasm.sh")], { cwd: ROOT, stdio: "inherit" });
}

const { instance } = await WebAssembly.instantiate(fs.readFileSync(path.join(ROOT, "dist/bloodstone.wasm")), {});
const fbxInst = await WebAssembly.instantiate(fs.readFileSync(FBX_WASM), {});

// Tolerance table (max abs diff per component, all well under one f32 ULP at
// these magnitudes): glb/usda/usdc are f32-exact authored values, so 1e-6;
// the ufbx path passes through f7 ASCII + double, so 1e-5.
const TOL = { glb: 1e-6, usda: 1e-6, usdc: 1e-6, fbx: 1e-5 };

function loadWorld(kind) {
  const e = new Engine(instance);
  e.sceneClear();
  let rc;
  if (kind === "glb") {
    rc = e.gltfImport(fs.readFileSync(path.join(FIX, "cross.glb")));
  } else if (kind === "fbx") {
    e.setFbxDecoder(createFbxDecoder(fbxInst));
    rc = e.fbxImport(fs.readFileSync(path.join(FIX, "cross.fbx")));
  } else {
    e.setUsdDecoder(createUsdDecoder());
    rc = e.usdImport(fs.readFileSync(path.join(FIX, `cross.${kind}`)));
  }
  assert.ok(rc > 0, `${kind} import rc=${rc}`);
  return e;
}

const WORLDS = Object.fromEntries(["glb", "fbx", "usda", "usdc"].map((k) => [k, loadWorld(k)]));

function entByName(e, name) {
  for (let i = 0; i < e.entityCount(); i++) {
    if (e.entityName(i) === name) return i;
  }
  assert.fail(`entity ${name} missing in this world`);
}

// compare component k of arrays a/b with a named, per-axis message
function cmpAxes(kind, a, b, want, epsA, epsB) {
  const eps = Math.max(epsA, epsB);
  for (let k = 0; k < want.length; k++) {
    assert.ok(Number.isFinite(a[k]), `${kind}[${k}] not finite: ${a[k]}`);
    assert.ok(Math.abs(a[k] - b[k]) <= eps, `${kind} axis ${k}: got ${a[k]} vs ${b[k]} (want ${want[k]}, tol ${eps})`);
    assert.ok(Math.abs(a[k] - want[k]) <= eps, `${kind} axis ${k}: got ${a[k]}, authored ${want[k]} (tol ${eps})`);
  }
}

const fmt = (arr) => Array.from(arr).map((x) => +x.toFixed(7)).join(",");

test("m16 cross: all four import paths produce the same entity set", () => {
  const names = Object.fromEntries(Object.entries(WORLDS).map(([k, e]) => [
    k,
    Array.from({ length: e.entityCount() }, (_, i) => e.entityName(i)).sort().join(","),
  ]));
  for (const k of Object.keys(names)) {
    assert.equal(names[k], names.glb, `${k} entity name set == glb (fbx differs only in order)`);
  }
  assert.equal(WORLDS.glb.entityCount(), 7);
});

test("m16 cross: entity transforms agree within tolerance", () => {
  const WANT = {
    World: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
    AnimCube: [1, 2, 3, 0, 0, 0, 1, 1, 1, 1],
    Bone0: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
    Bone1: [0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
    SkinMesh: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1],
  };
  for (const [name, want] of Object.entries(WANT)) {
    const perKind = {};
    for (const kind of Object.keys(WORLDS)) {
      const e = WORLDS[kind];
      const r = e.entityRead(entByName(e, name));
      perKind[kind] = Array.from(r.slice(8, 18)); // t.xyz q.xyzw s.xyz
      cmpAxes(`${name}.${kind}`, perKind[kind], perKind.glb, want, TOL[kind], TOL.glb);
    }
  }
});

test("m16 cross: hierarchy (parent by name) matches across formats", () => {
  for (const kind of Object.keys(WORLDS)) {
    const e = WORLDS[kind];
    const pname = (n) => {
      const p = e.entityParent(entByName(e, n));
      return p < 0 ? null : e.entityName(p);
    };
    const want = { World: null, AnimCube: "World", SkelRoot: "World", Skeleton: "SkelRoot", Bone0: "Skeleton", Bone1: "Bone0", SkinMesh: "World" };
    for (const [n, p] of Object.entries(want)) {
      assert.equal(pname(n), p, `${kind} ${n} parent`);
    }
  }
});

test("m16 cross: material slot values agree (baseColor/metallic/roughness/emissive)", () => {
  const WANT = {
    M_Red: { base: [0.8, 0.2, 0.1, 1], metallic: 0, roughness: 1, emissive: [0, 0, 0] },
    M_Glow: { base: [0.1, 0.1, 0.1, 1], metallic: 0, roughness: 1, emissive: [0, 1, 0.5] },
  };
  for (const kind of Object.keys(WORLDS)) {
    const e = WORLDS[kind];
    for (const [mname, w] of Object.entries(WANT)) {
      const idx = e.materialFind(mname);
      assert.ok(idx >= 0, `${kind} material ${mname} present`);
      const spec = e.materialRead(idx);
      cmpAxes(`${mname}.${kind}.base`, Array.from(spec.slice(1, 5)), Array.from(WORLDS.glb.materialRead(WORLDS.glb.materialFind(mname)).slice(1, 5)), w.base, TOL[kind], TOL.glb);
      cmpAxes(`${mname}.${kind}.metallic`, [spec[5]], [WORLDS.glb.materialRead(WORLDS.glb.materialFind(mname))[5]], [w.metallic], TOL[kind], TOL.glb);
      cmpAxes(`${mname}.${kind}.roughness`, [spec[6]], [WORLDS.glb.materialRead(WORLDS.glb.materialFind(mname))[6]], [w.roughness], TOL[kind], TOL.glb);
      cmpAxes(`${mname}.${kind}.emissive`, Array.from(spec.slice(7, 10)), Array.from(WORLDS.glb.materialRead(WORLDS.glb.materialFind(mname)).slice(7, 10)), w.emissive, TOL[kind], TOL.glb);
    }
    // entity bindings resolve to the same material NAMES (indices may differ:
    // ufbx emits materials in reverse author order)
    const redIdx = e.entityRead(entByName(e, "AnimCube"))[2];
    const glowIdx = e.entityRead(entByName(e, "SkinMesh"))[2];
    assert.equal(e.materialName(redIdx), "M_Red", `${kind} AnimCube -> M_Red`);
    assert.equal(e.materialName(glowIdx), "M_Glow", `${kind} SkinMesh -> M_Glow`);
  }
});

test("m16 cross: SkinMesh corner positions agree", () => {
  const WANT = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0],
    [1, 0, 0], [1, 1, 0], [0, 1, 0],
  ];
  const views = {};
  for (const kind of Object.keys(WORLDS)) {
    const e = WORLDS[kind];
    const mesh = e.entityRead(entByName(e, "SkinMesh"))[1];
    assert.ok(mesh >= 0, `${kind} SkinMesh has mesh`);
    const m = e.meshRead(mesh);
    assert.equal(m.vertexCount, 6, `${kind} SkinMesh corner count`);
    const v = new Float32Array(m.vertices.buffer, m.vertices.byteOffset, m.vertexCount * 16);
    views[kind] = v;
    for (let c = 0; c < 6; c++) {
      const got = Array.from(v.slice(c * 16, c * 16 + 3));
      cmpAxes(`${kind} corner ${c}`, got, Array.from(views.glb.slice(c * 16, c * 16 + 3)), WANT[c], TOL[kind], TOL.glb);
    }
  }
});

test("m16 cross: skinning primary joints and weight sums agree", () => {
  // ufbx packs (primary,0,0,0); USD stores the authored tuple verbatim
  // ([0,0,0,0]/[1,1,1,1]); the format-independent fact is the argmax joint.
  const WANT = [0, 0, 1, 0, 1, 1];
  for (const kind of Object.keys(WORLDS)) {
    const e = WORLDS[kind];
    assert.equal(e.skinCount(), 1, `${kind} one skin`);
    assert.equal(e.skinInfo(0).jointCount, 2, `${kind} two joints`);
    const mesh = e.entityRead(entByName(e, "SkinMesh"))[1];
    assert.equal(e.meshSkin(mesh), 0, `${kind} SkinMesh skinned`);
    const sr = e.meshSkinRead(mesh);
    for (let c = 0; c < 6; c++) {
      const w = Array.from(sr.weights.slice(c * 4, c * 4 + 4));
      const primary = w.indexOf(Math.max(...w));
      assert.equal(sr.joints[c * 4 + primary], WANT[c], `${kind} corner ${c} primary joint (w=${fmt(w)})`);
      const sum = w.reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1) <= TOL[kind], `${kind} corner ${c} weight sum ${sum}`);
      assert.ok(Math.abs(Math.max(...w) - 1) <= TOL[kind], `${kind} corner ${c} primary weight ${Math.max(...w)}`);
    }
    // bind palette identity for both joints, all formats
    const pal = e.skinPalette(0);
    assert.equal(pal.length, 32, `${kind} palette length`);
    for (const j of [0, 1]) {
      const o = j * 16;
      for (const [k, want] of [[0, 1], [5, 1], [10, 1], [15, 1], [1, 0], [2, 0], [3, 0], [4, 0], [6, 0], [7, 0], [8, 0], [9, 0], [11, 0], [12, 0], [13, 0], [14, 0]]) {
        assert.ok(Math.abs(pal[o + k] - want) <= 1e-4, `${kind} palette j${j} m${k} = ${pal[o + k]}, want ${want}`);
      }
    }
  }
});

test("m16 cross: translation clip samples AnimCube identically", () => {
  for (const kind of Object.keys(WORLDS)) {
    const e = WORLDS[kind];
    const mover = entByName(e, "AnimCube");
    const kinds = Array.from({ length: e.animClipCount() }, (_, c) => e.animClipInfo(c).kind);
    assert.ok(kinds.includes(0), `${kind} has translation clip (kinds=${kinds})`);
    assert.equal(e.animPlayerCount() >= 1, true, `${kind} has a player`);
    const at = (t) => {
      for (let p = 0; p < e.animPlayerCount(); p++) e.animSetTime(p, t);
      e.animUpdate(0);
      return Array.from(e.entityRead(mover).slice(8, 11));
    };
    const wantT = { 0: [1, 2, 3], 0.25: [1.25, 2, 3], 0.5: [1.5, 2, 3], 0.75: [1.75, 2, 3] };
    for (const [t, want] of Object.entries(wantT)) {
      const got = at(Number(t));
      cmpAxes(`${kind} AnimCube@${t}`, got, want, want, TOL[kind] * 2, TOL[kind] * 2);
    }
    // static authored pose before any player eval (fresh world) is the bind
    const e2 = loadWorld(kind);
    assert.deepEqual(Array.from(e2.entityRead(entByName(e2, "AnimCube")).slice(8, 11)).map((x) => +x.toFixed(5)), [1, 2, 3], `${kind} rest transform`);
  }
});
