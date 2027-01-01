// A35 パリティシーン: parity_m14sm（SM+tree+mask+smplay 実行状態）と
// parity_m14blend（レガシーブレンドスタック）。save 時点のポーズを v13 ごと固定し、
// parity.py は steps=0 で 3 ホスト + WebGPU と読み比べる。
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

const outSm = process.argv[2];
const outBlend = process.argv[3];
if (!outSm || !outBlend) {
  console.error("usage: node tools/make_m14_scene.mjs <m14sm.bscene> <m14blend.bscene>");
  process.exit(2);
}
const bytes = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
function fail(what, rc) {
  if (rc < 0) { console.error(what + " failed", rc); process.exit(1); }
}
const ibm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// pos キー: t,x,y,z,interp（stride 5）
function clipPos(e, ent, k0, k1) {
  const keys = new Float32Array([0, k0[0], k0[1], k0[2], 1, 1, k1[0], k1[1], k1[2], 1]);
  return fail("clipAdd", e.animClipAdd(0, 1, ent, keys, 2));
}
function boxAt(e, x, y, z) {
  const mesh = e.meshAddPrimitive(2, 0, 0, `m14box_${x}_${y}_${z}`);
  const ent = fail("entityAdd", e.entityAdd(mesh, e.materialFind("default")));
  const c = clipPos(e, ent, [0, y, z], [x, y, z]);
  const pl = fail("animPlay", e.animPlay(c, 1));
  e.animUpdate(1.0);
  return { mesh, ent };
}

// ---- parity_m14sm ----
{
  const e = new Engine(instance);
  fail("sceneClear", e.sceneClear());
  fail("sceneDefault", e.sceneDefault());
  e.meshAddPrimitive(0, 0, 0, "m14sm_ground");
  const g = fail("ground", e.entityAdd(0, e.materialFind("default")));
  e.entitySetParent(g, -1);

  const a = boxAt(e, 2.2, 0.6, -0.4);
  const b = boxAt(e, -1.8, 0.6, 0.9);
  const c = boxAt(e, 0, 0.6, 2.2);

  const skin = fail("skinAdd", e.skinAdd(a.mesh, 2));
  fail("joint0", e.skinSetJoint(skin, 0, -1, a.ent, ibm));
  fail("joint1", e.skinSetJoint(skin, 1, -1, b.ent, ibm));
  const joff = e.skinInfo(skin).jointOff;

  // tree: c に沿って y を 1..3 で補間
  const cT0 = clipPos(e, c.ent, [0, 1, 2.2], [0, 1, 2.2]);
  const cT1 = clipPos(e, c.ent, [0, 3, 2.2], [0, 3, 2.2]);
  const tree = fail("treeCreate", e.animTreeCreate());
  fail("stop0", e.animTreeStopAdd(tree, cT0, 0));
  fail("stop1", e.animTreeStopAdd(tree, cT1, 1));
  fail("treeSet", e.animTreeSet(tree, 0.62));

  const cB = clipPos(e, b.ent, [-1.8, 0.6, 0.9], [-0.6, 2.4, 0.9]);
  const sm = fail("smCreate", e.animSmCreate());
  fail("state0", e.animSmStateAdd(sm, 1, tree, 1));
  fail("state1", e.animSmStateAdd(sm, 0, cB, 0));
  fail("trans", e.animSmTransAdd(sm, 0, 1, 1, 0, 2.0, 0.25));
  fail("param", e.animSmParamSet(sm, 0, 2.5));
  const pl = fail("play", e.animPlay(cT0, 1));
  fail("smPlay", e.animSmPlay(pl, sm, 0));
  fail("mask", e.animClipSetMask(cT0, [joff]));
  e.animUpdate(0.4);
  e.animUpdate(0.35);

  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  if (json.version !== 13) throw new Error("expected scene v13, got " + json.version);
  for (const k of ["machines", "trees", "smplay"]) {
    const key = k === "machines" ? "smachines" : k;
    if (!Array.isArray(json[key]) || json[key].length === 0) throw new Error("missing section " + key);
  }
  fs.writeFileSync(outSm, saved);
  console.log(`m14sm scene: ${saved.length} bytes -> ${outSm}`);
}

// ---- parity_m14blend ----
{
  const e = new Engine(instance);
  fail("sceneClear", e.sceneClear());
  fail("sceneDefault", e.sceneDefault());
  e.meshAddPrimitive(0, 0, 0, "m14bl_ground");
  fail("ground", e.entityAdd(0, e.materialFind("default")));

  const ent = fail("entityAdd", e.entityAdd(1, e.materialFind("default")));
  const ent2 = fail("entityAdd2", e.entityAdd(1, e.materialFind("default")));

  const c1 = clipPos(e, ent, [-2, 0.6, 0], [2, 0.6, 0]);
  const c2 = clipPos(e, ent, [2, 2.2, 0], [-2, 2.2, 0]);
  const c3 = clipPos(e, ent, [0, 1.4, 1.6], [0, 1.4, -1.6]);
  const pl = fail("blPlay", e.animPlay(c1, 1));
  fail("blendSet", e.animBlendSet(pl, [c1, c2, c3], [0.5, 0.3, 0.2]));

  // 回転クリップの重みブレンド（kind=1: t,x,y,z,w,interp）
  function clipRot(e, ent, r0, r1) {
    const keys = new Float32Array([0, r0[0], r0[1], r0[2], r0[3], 1, 1, r1[0], r1[1], r1[2], r1[3], 1]);
    return fail("rotClip", e.animClipAdd(2, 1, ent, keys, 2));
  }
  const q0 = [0, 0, 0, 1];
  const s30 = Math.sin(0.35), c30 = Math.cos(0.35);
  const q1 = [0, s30, 0, c30];
  const r1 = clipRot(e, ent2, q0, q0);
  const r2 = clipRot(e, ent2, q1, q1);
  const pl2 = fail("rotPlay", e.animPlay(r1, 1));
  fail("rotBlend", e.animBlendSet(pl2, [r1, r2], [0.25, 0.75]));

  e.animUpdate(0.6);
  const saved = e.sceneSave();
  fs.writeFileSync(outBlend, saved);
  console.log(`m14blend scene: ${saved.length} bytes -> ${outBlend}`);
}
