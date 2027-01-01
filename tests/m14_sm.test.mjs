// A35: ステートマシン / ブレンドツリー / クリップマスク（ABI 18 / scene v13）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  Engine,
  BS_OK,
  BS_ERR_CAPACITY,
  BS_ERR_RANGE,
} from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

// pos x 線形 0..1s のクリップ（キー stride: t,x,y,z,interp）
function clipX(e, ent, x0, x1) {
  const keys = new Float32Array([0, x0, 0, 0, 1, 1, x1, 0, 0, 1]);
  return e.animClipAdd(0, 1, ent, keys, 2);
}
// pos x 一定（step 補間）のクリップ
function clipConst(e, ent, x) {
  const keys = new Float32Array([0, x, 0, 0, 0, 1, x, 0, 0, 0]);
  return e.animClipAdd(0, 1, ent, keys, 2);
}
function baseScene(e, name) {
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, name);
  const ent = e.entityAdd(mesh, e.materialFind("default"));
  return { mesh, ent };
}

test("m14 sm: TIME 遷移は閾値経過で発火し、状態/時間/ブレンド合成が手で計算した f32 と一致", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14a");
  const cA = clipX(e, ent, 0, 10);    // x = 10t
  const cB = clipX(e, ent, 100, 110); // x = 100 + 10t
  const pl = e.animPlay(cA, 1);
  const sm = e.animSmCreate();
  assert.equal(sm, 0);
  assert.equal(e.animSmStateAdd(sm, 0, cA, 1), 0);
  assert.equal(e.animSmStateAdd(sm, 0, cB, 0), 1);
  assert.equal(e.animSmTransAdd(sm, 0, 1, 0, 0, 0.5, 1.0), 0);
  assert.equal(e.animSmPlay(pl, sm, 0), BS_OK);

  e.animUpdate(0.25);
  assert.equal(e.animSmState(pl), 0);
  assert.ok(Math.abs(e.animSmTime(pl) - 0.25) < 1e-6);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 2.5) < 1e-4, "no fire yet, x=2.5");

  // t=0.5 で発火。発火フレームのポーズは u=0 → 凍結 src@0.5 のみ。blend_t は後加算。
  e.animUpdate(0.25);
  let info = e.animSmPlayerInfo(pl);
  assert.equal(info.state, 1);
  assert.equal(info.next, 1);
  assert.ok(Math.abs(info.time) < 1e-6, "dst time reset");
  assert.ok(Math.abs(info.blendT - 0.25) < 1e-6, "blend_t advanced after pose");
  assert.equal(info.blendDur, 1.0);
  assert.equal(info.srcKind, 0);
  assert.equal(info.srcRef, cA);
  assert.ok(Math.abs(info.srcTime - 0.5) < 1e-6, "src anchored at fire time");
  assert.ok(Math.abs(e.entityRead(ent)[8] - 5) < 1e-4, "u=0 → pure frozen src");

  // u=0.25: 0.75*5 + 0.25*(100+10*0.25) = 29.375
  e.animUpdate(0.25);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 29.375) < 1e-4, "mid blend f32");

  // u=0.5: 0.5*5 + 0.5*107.5 = 56.25。blend_t→1.0 で完了（next/src クリア）。
  e.animUpdate(0.5);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 56.25) < 1e-4, "u=0.5 blend");
  info = e.animSmPlayerInfo(pl);
  assert.equal(info.next, 255, "blend complete clears next");
  assert.equal(info.srcKind, 255);
  assert.equal(info.srcRef, -1);

  // 完了後は dst 単独。loop=0 なので最終キーでクランプ。
  e.animUpdate(0.5);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 110) < 1e-4, "dst alone, clamped");
});

test("m14 sm: 遷移は登録順優先（同一フレームで両方成立しても index の小さい方）", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14prio");
  const cA = clipX(e, ent, 0, 10);
  const cB = clipX(e, ent, 20, 30);
  const cC = clipX(e, ent, 40, 50);
  const pl = e.animPlay(cA, 1);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 0, cA, 1);
  e.animSmStateAdd(sm, 0, cB, 1);
  e.animSmStateAdd(sm, 0, cC, 1);
  assert.equal(e.animSmTransAdd(sm, 0, 1, 0, 0, 0.1, 0.5), 0); // 先に登録
  assert.equal(e.animSmTransAdd(sm, 0, 2, 0, 0, 0.0, 0.5), 1); // 常に成立
  assert.equal(e.animSmPlay(pl, sm, 0), BS_OK);
  e.animUpdate(0.1);
  assert.equal(e.animSmState(pl), 1, "lower-index transition wins");
});

test("m14 sm: PARAM >= / PARAM < 条件と param get/set", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14param");
  const cA = clipX(e, ent, 0, 10);
  const cB = clipX(e, ent, 20, 30);
  const cC = clipX(e, ent, 40, 50);
  const pl = e.animPlay(cA, 1);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 0, cA, 1);
  e.animSmStateAdd(sm, 0, cB, 1);
  e.animSmStateAdd(sm, 0, cC, 1);
  e.animSmTransAdd(sm, 0, 1, 1, 2, 2.0, 0); // p2 >= 2.0
  e.animSmTransAdd(sm, 1, 2, 2, 3, 1.0, 0); // p3 < 1.0
  assert.equal(e.animSmPlay(pl, sm, 0), BS_OK);
  e.animUpdate(0.1);
  assert.equal(e.animSmState(pl), 0, "p2=0 does not fire");
  assert.equal(e.animSmParamSet(sm, 2, 2.5), BS_OK);
  assert.equal(e.animSmParamGet(sm, 2), 2.5);
  assert.equal(e.animSmParamGet(sm, 3), 0);
  e.animUpdate(0.1);
  assert.equal(e.animSmState(pl), 1, "p2>=2 fired");
  e.animUpdate(0.1);
  assert.equal(e.animSmState(pl), 2, "p3<1 fired instantly");
});

test("m14 sm: blend_dur=0 は瞬時切替（src スナップショットなし）", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14inst");
  const cA = clipX(e, ent, 0, 10);
  const cB = clipX(e, ent, 100, 110);
  const pl = e.animPlay(cA, 1);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 0, cA, 1);
  e.animSmStateAdd(sm, 0, cB, 0);
  e.animSmTransAdd(sm, 0, 1, 0, 0, 0.0, 0.0);
  e.animSmPlay(pl, sm, 0);
  e.animUpdate(0.01);
  const info = e.animSmPlayerInfo(pl);
  assert.equal(info.state, 1);
  assert.equal(info.next, 255);
  assert.equal(info.srcKind, 255);
  assert.equal(info.srcRef, -1);
  assert.equal(info.blendDur, 0);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 100) < 1e-4, "instant → dst pose");
});

test("m14 tree: 3 stop の 2 重み合成・エッジクランプ・重複拒否・単一 stop", () => {
  const e = fresh();
  const { mesh, ent } = baseScene(e, "m14tree");
  const ent2 = e.entityAdd(mesh, e.materialFind("default"));
  const c0 = clipConst(e, ent, 0);
  const c20 = clipConst(e, ent, 20);
  const c100 = clipConst(e, ent, 100);
  const tree = e.animTreeCreate();
  assert.equal(tree, 0);
  assert.equal(e.animTreeStopAdd(tree, c0, 0.5), 0);
  assert.equal(e.animTreeStopAdd(tree, c100, 1.0), 1);
  assert.equal(e.animTreeStopAdd(tree, c20, 0.0), 0, "sorted insert returns index");
  assert.equal(e.animTreeStopAdd(tree, c0, 0.5 + 1e-9), BS_ERR_RANGE, "dup pos rejected");
  assert.equal(e.animTreeStopAdd(tree, c100, 1.5), 3);
  assert.equal(e.animTreeStopAdd(tree, c0, 9.0), BS_ERR_CAPACITY, "TREE_STOPS=4");
  assert.deepEqual([0, 1, 2, 3].map((k) => e.animTreeStopInfo(tree, k).pos), [0, 0.5, 1, 1.5]);

  const pl = e.animPlay(c0, 1);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 1, tree, 1);
  e.animSmPlay(pl, sm, 0);
  e.animTreeSet(tree, 0.25);
  e.animUpdate(0);
  // 0..0.5 間 bw=0.5: 20*0.5 + 0*0.5 = 10
  assert.ok(Math.abs(e.entityRead(ent)[8] - 10) < 1e-4, `tree v=0.25 → 10 (${e.entityRead(ent)[8]})`);
  e.animTreeSet(tree, 1.5);
  e.animUpdate(0);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 100) < 1e-4, "upper clamp → last stop");
  e.animTreeSet(tree, -3.0);
  e.animUpdate(0);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 20) < 1e-4, "lower clamp → first stop");
  assert.equal(e.animTreeGet(tree), -3);

  // 単一 stop ツリーは別実体で検証
  const c7 = clipConst(e, ent2, 7);
  const t1 = e.animTreeCreate();
  assert.equal(t1, 1);
  e.animTreeStopAdd(t1, c7, 0.3);
  const sm2 = e.animSmCreate();
  e.animSmStateAdd(sm2, 1, t1, 1);
  const pl2 = e.animPlay(c0, 1);
  e.animSmPlay(pl2, sm2, 0);
  e.animUpdate(0);
  assert.ok(Math.abs(e.entityRead(ent2)[8] - 7) < 1e-4, "single stop drives ent2");
});

test("m14 mask: 不相交マスクは各自の実体へ、全マスク除外は base pose のまま", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "m14mask");
  const ent0 = e.entityAdd(mesh, e.materialFind("default"));
  const ent1 = e.entityAdd(mesh, e.materialFind("default"));
  const ibm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const skin = e.skinAdd(mesh, 2);
  assert.ok(skin >= 0);
  assert.equal(e.skinSetJoint(skin, 0, -1, ent0, ibm), BS_OK);
  assert.equal(e.skinSetJoint(skin, 1, -1, ent1, ibm), BS_OK);
  const joff = e.skinInfo(skin).jointOff;

  const a0 = clipX(e, ent0, 0, 10);
  const a1 = clipX(e, ent1, 100, 110);
  assert.equal(e.animClipSetMask(a0, [joff]), BS_OK);
  assert.equal(e.animClipSetMask(a1, [joff + 1]), BS_OK);
  assert.equal(e.animClipMaskN(a0), 1);
  assert.deepEqual(Array.from(e.animClipMaskRead(a0)), [joff]);

  const pl = e.animPlay(a0, 1);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 0, a0, 1);
  e.animSmStateAdd(sm, 0, a1, 0);
  e.animSmTransAdd(sm, 0, 1, 0, 0, 0.5, 1.0);
  e.animSmPlay(pl, sm, 0);
  e.animUpdate(0.5); // 発火フレーム: u=0 → src(a0) だけ
  assert.ok(Math.abs(e.entityRead(ent0)[8] - 5) < 1e-4, "src@0.5 → ent0=5");
  assert.ok(Math.abs(e.entityRead(ent1)[8] - 0) < 1e-4, "ent1 untouched");
  e.animUpdate(0.25); // u=0.25。実体別グループなので正規化後は各自フル寄与
  assert.ok(Math.abs(e.entityRead(ent0)[8] - 5) < 1e-4, "a0 contributes only to ent0");
  assert.ok(Math.abs(e.entityRead(ent1)[8] - 102.5) < 1e-4, "a1 contributes only to ent1");

  // 全マスク除外: ent2 向けクリップのマスクが ent0 関節のみ → 書き込みなし
  const ent2 = e.entityAdd(mesh, e.materialFind("default"));
  const blocked = clipConst(e, ent2, 50);
  assert.equal(e.animClipSetMask(blocked, [joff]), BS_OK);
  e.entitySetTransform(ent2, new Float32Array([42, 0, 0, 0, 0, 0, 1, 1, 1]));
  const sm2 = e.animSmCreate();
  e.animSmStateAdd(sm2, 0, blocked, 1);
  const pl2 = e.animPlay(blocked, 1);
  e.animSmPlay(pl2, sm2, 0);
  e.animUpdate(0.3);
  assert.ok(Math.abs(e.entityRead(ent2)[8] - 42) < 1e-6, "fully masked → base pose 42");
  // マスク解除（n=0）で駆動するようになる
  assert.equal(e.animClipSetMask(blocked, []), BS_OK);
  assert.equal(e.animClipMaskN(blocked), 0);
  e.animUpdate(0.1);
  assert.ok(Math.abs(e.entityRead(ent2)[8] - 50) < 1e-4, "mask cleared → clip drives ent2");
});

test("m14 sm: レガシーブレンドと相互排他（再生中は legacy パス無効）", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14xcl");
  const cA = clipX(e, ent, 0, 10);
  const cB = clipX(e, ent, 100, 110);
  const pl = e.animPlay(cA, 1);
  e.animUpdate(0.1);
  assert.ok(Math.abs(e.entityRead(ent)[8] - 1) < 1e-4);
  // クロスフェード投入状態で SM 接続 → legacy fade フィールドは初期化
  e.animCrossfade(pl, cB, 0.5);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 0, cA, 1);
  assert.equal(e.animSmPlay(pl, sm, 0), BS_OK);
  const legacy = e.animPlayerInfo(pl);
  assert.equal(legacy.clipB, -1, "sm_play clears clip_b");
  assert.equal(legacy.weight, 0, "sm_play clears weight");
  // 接続後に crossfade してもポーズは SM 経路のみ
  e.animCrossfade(pl, cB, 1.0);
  e.animUpdate(0.2);
  const x = e.entityRead(ent)[8];
  assert.ok(Math.abs(x - 2) < 1e-4, `SM pose 2.0 (legacy crossfade ignored), got ${x}`);
  assert.equal(e.animSmPlayerInfo(pl).state, 0);
  assert.equal(e.animSmStop(pl), BS_OK);
  assert.equal(e.animSmState(pl), -1);
  assert.equal(e.animSmTime(pl), -1);
});

test("m14 sm: stop 後はクリップ再生がバイト一致で復帰（SM 中は pl_time 不変）", () => {
  const e1 = fresh();
  const a = baseScene(e1, "m14r1");
  const cA1 = clipX(e1, a.ent, 0, 10);
  e1.animPlay(cA1, 1);
  e1.animUpdate(0.3);
  e1.animUpdate(0.2); // t=0.5
  const xRef = e1.entityRead(a.ent)[8];

  const e2 = fresh();
  const b = baseScene(e2, "m14r2");
  const cA2 = clipX(e2, b.ent, 0, 10);
  const cB2 = clipX(e2, b.ent, 100, 110);
  e2.animPlay(cA2, 1);
  e2.animUpdate(0.3);
  const sm = e2.animSmCreate();
  e2.animSmStateAdd(sm, 0, cA2, 1);
  e2.animSmStateAdd(sm, 0, cB2, 0);
  e2.animSmTransAdd(sm, 0, 1, 0, 0, 999.0, 1.0); // 発火しない
  e2.animSmPlay(0, sm, 0);
  e2.animUpdate(0.5); // SM 経由で同じ clipA を采样 → 5
  assert.ok(Math.abs(e2.entityRead(b.ent)[8] - 5) < 1e-4);
  assert.equal(e2.animSmStop(0), BS_OK);
  e2.animUpdate(0.2); // legacy t=0.3→0.5（SM 中に進んでいない）
  assert.equal(e2.entityRead(b.ent)[8], xRef, "byte-identical restore");
});

test("m14 sm: 境界とエラーコード", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14err");
  const clip = clipX(e, ent, 0, 10);
  const sms = [];
  for (let k = 0; k < 8; k++) sms.push(e.animSmCreate());
  assert.deepEqual(sms, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(e.animSmCreate(), BS_ERR_CAPACITY, "SM_MAX=8");
  assert.equal(e.animSmFree(sms[7]), BS_OK);
  assert.equal(e.animSmCreate(), 7, "slot reused");
  assert.equal(e.animSmFree(99), BS_ERR_RANGE);
  assert.equal(e.animSmFree(sms[6]), BS_OK);
  const sm = e.animSmCreate();
  assert.equal(sm, 6);
  assert.equal(e.animSmStateAdd(99, 0, clip, 1), BS_ERR_RANGE);
  assert.equal(e.animSmStateAdd(sm, 2, clip, 1), BS_ERR_RANGE, "kind 0/1 only");
  assert.equal(e.animSmStateAdd(sm, 0, 9999, 1), BS_ERR_RANGE, "bad clip ref");
  assert.equal(e.animSmStateAdd(sm, 0, -1, 1), BS_ERR_RANGE);
  assert.equal(e.animSmStateAdd(sm, 1, 99, 1), BS_ERR_RANGE, "bad tree ref");
  assert.equal(e.animSmStateAdd(sm, 0, clip, 1), 0);
  assert.equal(e.animSmStateAdd(sm, 0, clip, 1), 1);
  assert.equal(e.animSmTransAdd(sm, 0, 5, 0, 0, 1, 1), BS_ERR_RANGE, "to out of range");
  assert.equal(e.animSmTransAdd(sm, 5, 1, 0, 0, 1, 1), BS_ERR_RANGE, "from out of range");
  assert.equal(e.animSmTransAdd(sm, 0, 1, 3, 0, 1, 1), BS_ERR_RANGE, "ckind 0..2");
  assert.equal(e.animSmTransAdd(sm, 0, 1, 1, 8, 1, 1), BS_ERR_RANGE, "cparam 0..7");
  assert.equal(e.animSmTransAdd(sm, 0, 1, 0, 0, 1, -0.5), BS_ERR_RANGE, "bdur >= 0");
  assert.equal(e.animSmParamSet(sm, 8, 1), BS_ERR_RANGE);
  assert.equal(e.animSmParamGet(sm, 8), -1);
  assert.equal(e.animSmParamGet(99, 0), -1);
  const plE = e.animPlay(clip, 1);
  assert.equal(e.animSmPlay(999, sm, 0), BS_ERR_RANGE, "player range");
  assert.equal(e.animSmPlay(63, sm, 0), BS_ERR_RANGE, "unused player");
  assert.equal(e.animSmPlay(plE, 99, 0), BS_ERR_RANGE, "sm range");
  assert.equal(e.animSmPlay(plE, sm, 9), BS_ERR_RANGE, "entry state range");
  assert.equal(e.animSmState(-1), -1);
  assert.equal(e.animSmTime(62), -1, "unattached player");
  // tree
  const trees = [];
  for (let k = 0; k < 8; k++) trees.push(e.animTreeCreate());
  assert.deepEqual(trees, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(e.animTreeCreate(), BS_ERR_CAPACITY, "TREE_MAX=8");
  assert.equal(e.animTreeFree(99), BS_ERR_RANGE);
  assert.equal(e.animTreeGet(99), -1);
  assert.equal(e.animTreeStopAdd(trees[0], -1, 0), BS_ERR_RANGE);
  assert.equal(e.animTreeStopAdd(trees[0], 9999, 0), BS_ERR_RANGE);
  assert.equal(e.animTreeStopAdd(trees[0], clip, Number.NaN), BS_ERR_RANGE);
  for (let k = 1; k <= 4; k++) assert.ok(e.animTreeStopAdd(trees[0], clip, k * 0.2) >= 0);
  assert.equal(e.animTreeStopAdd(trees[0], clip, 0.9), BS_ERR_CAPACITY, "TREE_STOPS=4");
  // mask
  assert.equal(e.animClipSetMask(9999, [0]), BS_ERR_RANGE);
  assert.equal(e.animClipSetMask(clip, [256]), BS_ERR_RANGE, "joint < MAX_JOINTS");
  assert.equal(e.animClipSetMask(clip, [0, -1]), BS_ERR_RANGE);
  assert.equal(e.animClipSetMask(clip, new Array(65).fill(0)), BS_ERR_RANGE, "MASK_MAX=64");
  assert.equal(e.animClipMaskN(9999), BS_ERR_RANGE);
  assert.equal(e.animSmInfo(99), null);
  assert.equal(e.animSmStateInfo(sm, 9), null);
  assert.equal(e.animSmTransInfo(sm, 9), null);
  assert.equal(e.animSmPlayerInfo(999), null);
  assert.equal(e.animTreeInfo(99), null);
  assert.equal(e.animTreeStopInfo(trees[0], 9), null);
});

test("m14 scene v13: save→load で SM/tree/mask/実行状態が再現し、以降のポーズが一致", () => {
  const e = fresh();
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, "m14s13");
  const ent0 = e.entityAdd(mesh, e.materialFind("default"));
  const ent1 = e.entityAdd(mesh, e.materialFind("default"));
  const ibm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const skin = e.skinAdd(mesh, 2);
  e.skinSetJoint(skin, 0, -1, ent0, ibm);
  e.skinSetJoint(skin, 1, -1, ent1, ibm);
  const joff = e.skinInfo(skin).jointOff;

  const cA = clipX(e, ent0, 0, 10);
  const cB = clipX(e, ent1, 100, 110);
  const cTree0 = clipConst(e, ent0, 1);
  const cTree1 = clipConst(e, ent0, 3);
  const tree = e.animTreeCreate();
  e.animTreeStopAdd(tree, cTree0, 0);
  e.animTreeStopAdd(tree, cTree1, 1);
  e.animTreeSet(tree, 0.25);
  const sm = e.animSmCreate();
  e.animSmStateAdd(sm, 1, tree, 1);
  e.animSmStateAdd(sm, 0, cB, 0);
  e.animSmTransAdd(sm, 0, 1, 1, 0, 2.0, 0.25); // p0 >= 2.0
  e.animSmParamSet(sm, 0, 2.5);
  const pl = e.animPlay(cA, 1);
  e.animSmPlay(pl, sm, 0);
  e.animClipSetMask(cA, [joff]);
  e.animUpdate(0.4); // パラ条件が最初から成立 → 発火→blend 完了
  e.animUpdate(0.1); // state1 = cB 単独

  const saved = e.sceneSave();
  const json = JSON.parse(new TextDecoder().decode(saved));
  assert.equal(json.version, 13);
  assert.ok(Array.isArray(json.smachines) && json.smachines.length === 1);
  assert.ok(Array.isArray(json.trees) && json.trees.length === 1);
  assert.ok(Array.isArray(json.smplay) && json.smplay.length === 1);
  const masked = json.clips.filter((c) => Array.isArray(c.mask) && c.mask.length > 0);
  assert.equal(masked.length, 1);
  assert.deepEqual(masked[0].mask, [joff]);

  const before = {
    player: e.animSmPlayerInfo(pl),
    state: e.animSmState(pl),
    time: e.animSmTime(pl),
    smInfo: e.animSmInfo(sm),
    st0: e.animSmStateInfo(sm, 0),
    st1: e.animSmStateInfo(sm, 1),
    tr0: e.animSmTransInfo(sm, 0),
    p0: e.animSmParamGet(sm, 0),
    treeInfo: e.animTreeInfo(tree),
    stop0: e.animTreeStopInfo(tree, 0),
    maskN: e.animClipMaskN(cA),
    mask: Array.from(e.animClipMaskRead(cA)),
  };

  const e2 = fresh();
  e2.sceneClear();
  assert.ok(e2.sceneLoad(new Uint8Array(saved)) > 0);
  assert.deepEqual(e2.animSmPlayerInfo(pl), before.player);
  assert.equal(e2.animSmState(pl), before.state);
  assert.equal(e2.animSmTime(pl), before.time);
  assert.deepEqual(e2.animSmInfo(0), before.smInfo);
  assert.deepEqual(e2.animSmStateInfo(0, 0), before.st0);
  assert.deepEqual(e2.animSmStateInfo(0, 1), before.st1);
  assert.deepEqual(e2.animSmTransInfo(0, 0), before.tr0);
  assert.equal(e2.animSmParamGet(0, 0), before.p0);
  assert.deepEqual(e2.animTreeInfo(0), before.treeInfo);
  assert.deepEqual(e2.animTreeStopInfo(0, 0), before.stop0);
  assert.equal(e2.animTreeGet(0), 0.25);
  assert.equal(e2.animClipMaskN(cA), before.maskN);
  assert.deepEqual(Array.from(e2.animClipMaskRead(cA)), before.mask);

  for (let k = 0; k < 10; k++) {
    e.animUpdate(0.05);
    e2.animUpdate(0.05);
  }
  assert.equal(e2.entityRead(ent0)[8], e.entityRead(ent0)[8]);
  assert.equal(e2.entityRead(ent1)[8], e.entityRead(ent1)[8]);
});

test("m14 scene: trees/smachines/smplay 欠落（v12 的）JSON も読み込める", () => {
  const e = fresh();
  const { ent } = baseScene(e, "m14v12");
  const clip = clipX(e, ent, 0, 10);
  e.animPlay(clip, 1);
  e.animUpdate(0.5);
  const saved = new TextDecoder().decode(e.sceneSave());
  const old = JSON.parse(saved);
  delete old.trees;
  delete old.smachines;
  delete old.smplay;
  const bytes = new TextEncoder().encode(JSON.stringify(old));
  const e2 = fresh();
  e2.sceneClear();
  assert.ok(e2.sceneLoad(bytes) > 0);
  assert.equal(e2.animClipCount(), 1);
  e2.animUpdate(0);
  assert.ok(Math.abs(e2.entityRead(ent)[8] - 5) < 1e-4, "legacy scene still plays");
  assert.equal(e2.animSmState(0), -1, "no sm attached");
});
