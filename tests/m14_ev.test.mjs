// A36: アニメイベント通知 / ルートモーション / glTF scale・morph8・pointer スキップ（ABI 18 / scene v13）。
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

// pos x 線形 0..dur のクリップ（キー stride: t,x,y,z,scale）
function clipX(e, ent, dur, xEnd) {
  const keys = new Float32Array([0, 0, 0, 0, 1, dur, xEnd, 0, 0, 1]);
  return e.animClipAdd(0, 1, ent, keys, 2);
}
function baseScene(e, name) {
  e.sceneClear();
  e.sceneDefault();
  const mesh = e.meshAddPrimitive(2, 0, 0, name);
  const ent = e.entityAdd(mesh, e.materialFind("default"));
  return { mesh, ent };
}
// キューを全部ドレインして "clip:evt:player" 文字列列に
function drain(e) {
  const out = [];
  for (;;) {
    const p = e.animEventQueuePop();
    if (!p) break;
    out.push(`${p.clip}:${p.event}:${p.player}`);
  }
  return out;
}
// f32 をビット列として比較用シリアライズ
const fbits = (arr) => Array.from(new Uint8Array(new Float32Array(arr).buffer)).join(",");

// ---- glTF ビルダ（m4 の buildGlb を scale / morph8 / pointer 向けに特化） ----
function pad4(n) { return (n + 3) & ~3; }
function packGlb(json, chunks) {
  const views = [];
  const accessors = json._accessors;
  let off = 0;
  const binParts = [];
  for (let i = 0; i < chunks.length; i++) {
    const bytes = new Uint8Array(chunks[i].buffer);
    views.push({ buffer: 0, byteOffset: off, byteLength: bytes.length });
    accessors.push({ bufferView: i, componentType: chunks[i].ct, count: chunks[i].count, type: chunks[i].type });
    binParts.push(bytes);
    off = pad4(off + bytes.length);
  }
  delete json._accessors;
  json.bufferViews = views;
  json.accessors = accessors;
  json.buffers = [{ byteLength: off }];
  const bin = new Uint8Array(off);
  let at = 0;
  for (const part of binParts) { bin.set(new Uint8Array(part.buffer), at); at = pad4(at + part.buffer.byteLength); }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = pad4(jsonBytes.length);
  const total = 12 + 8 + jsonPad + 8 + bin.length;
  const glb = new Uint8Array(total);
  const dv = new DataView(glb.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true);
  glb.fill(0x20, 20, 20 + jsonPad);
  glb.set(jsonBytes, 20);
  const binStart = 20 + jsonPad;
  dv.setUint32(binStart, bin.length, true);
  dv.setUint32(binStart + 4, 0x004e4942, true);
  glb.set(bin, binStart + 8);
  return glb;
}
const f32 = (arr) => { const a = new Float32Array(arr); a.ct = 5126; return a; };
const u16 = (arr) => { const a = new Uint16Array(arr); a.ct = 5123; return a; };

// scale チャネル: node0(joint, entity 1) の scale を (2,3,4)->(4,6,8) で線形アニメ
function buildScaleGlb() {
  const pos = f32([-1, 0, 0, 1, 0, 0, -1, 2, 0, 1, 2, 0]);
  pos.count = 4; pos.type = "VEC3";
  const idx = u16([0, 1, 2, 1, 3, 2]);
  idx.count = 6; idx.type = "SCALAR";
  const times = f32([0, 1]);
  times.count = 2; times.type = "SCALAR";
  const out = f32([2, 3, 4, 4, 6, 8]);
  out.count = 2; out.type = "VEC3";
  const json = {
    _accessors: [],
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [1] }],
    nodes: [{ name: "joint" }, { name: "mesh", mesh: 0, children: [0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    animations: [{
      samplers: [{ input: 2, output: 3, interpolation: "LINEAR" }],
      channels: [{ sampler: 0, target: { node: 0, path: "scale" } }],
    }],
  };
  return packGlb(json, [pos, idx, times, out]);
}

test("m14 ev: イベント格納 — add/count/read/name と 17件・不正名・負時間の拒否", () => {
  const e = fresh();
  const { ent } = baseScene(e, "ev1");
  const c = clipX(e, ent, 1, 2);
  for (let i = 0; i < 16; i++) {
    assert.equal(e.animEventAdd(c, 0.05 * (i + 1), `n${i}`, i, i / 2), i, `add ${i}`);
  }
  assert.equal(e.animEventCount(c), 16);
  assert.equal(e.animEventAdd(c, 0.99, "over", 0, 0), BS_ERR_CAPACITY, "17th per clip");
  assert.equal(e.animEventAdd(c, -0.1, "neg", 0, 0), BS_ERR_RANGE, "negative time");
  assert.equal(e.animEventAdd(c, NaN, "nan", 0, 0), BS_ERR_RANGE, "nan time");
  assert.equal(e.animEventAdd(c, 0.1, "", 0, 0), BS_ERR_RANGE, "empty name");
  assert.equal(e.animEventAdd(c, 0.1, "x".repeat(65), 0, 0), BS_ERR_RANGE, "65-byte name");
  assert.equal(e.animEventCount(c), 16, "invalid adds change nothing");
  const r3 = e.animEventRead(c, 3);
  assert.ok(Math.abs(r3.time - 0.2) < 1e-6, `time=${r3.time}`);
  assert.equal(r3.ival, 3);
  assert.equal(r3.fval, 1.5);
  assert.equal(e.animEventName(c, 3), "n3");
  assert.equal(e.animEventRead(c, 16), null, "idx out of range");
  assert.equal(e.animEventName(c, 99), null);
  assert.equal(e.animEventRead(c, -1), null);
});

test("m14 ev: 初回サンプルは t0 以下を全発火、シークは無音（再配置のみ）", () => {
  const e = fresh();
  const { ent } = baseScene(e, "ev2");
  const c = clipX(e, ent, 1, 2);
  e.animEventAdd(c, 0.1, "a", 0, 0);
  e.animEventAdd(c, 0.3, "b", 0, 0);
  e.animEventAdd(c, 0.5, "c", 0, 0);
  const p = e.animPlay(c, 1);
  assert.equal(e.animSetTime(p, 0.4), BS_OK);
  e.animUpdate(0);
  assert.deepEqual(drain(e), ["0:0:0", "0:1:0"], "first sample fires <= 0.4");
  // 前進なし（t 不変）では再発火なし
  e.animUpdate(0);
  assert.deepEqual(drain(e), []);
  // 後方シークはサイレント再配置: 発火なし、かつ次窓から継続
  assert.equal(e.animSetTime(p, 0.2), BS_OK);
  e.animUpdate(0);
  assert.deepEqual(drain(e), [], "seek repositions, no fire");
  e.animUpdate(0.2); // (0.2, 0.4] — 巻き戻しで b@0.3 を再.crossing
  assert.deepEqual(drain(e), ["0:1:0"]);
  e.animUpdate(0.2); // (0.4, 0.6] — c@0.5 発火
  assert.deepEqual(drain(e), ["0:2:0"]);
});

test("m14 ev: ループ巻き返しで (prev,dur]+[0,t] 窓が発火", () => {
  const e = fresh();
  const { ent } = baseScene(e, "ev3");
  const c = clipX(e, ent, 1, 2);
  e.animEventAdd(c, 0.9, "late", 9, 0);
  const p = e.animPlay(c, 1);
  e.animUpdate(0.6); // 0.9 > 0.6: 未発火
  assert.equal(e.animEventQueueCount(), 0);
  e.animUpdate(0.6); // 0.6 -> 1.2 巻き 0.2: (0.6,1]+[0,0.2] ∋ 0.9
  assert.deepEqual(drain(e), ["0:0:0"]);
  e.animUpdate(0.2); // 巻きなし区間の重复発火なし
  assert.deepEqual(drain(e), []);
});

test("m14 ev: クロスフェード寄与重み < 0.5 のクリップは発火しない（>=0.5 は発火）", () => {
  const e = fresh();
  const { ent } = baseScene(e, "ev4");
  const cA = clipX(e, ent, 1, 2);
  const cB = clipX(e, ent, 1, 8);
  e.animEventAdd(cA, 0.3, "a", 0, 0);
  e.animEventAdd(cB, 0.6, "b", 1, 0);
  const p = e.animPlay(cA, 1);
  assert.equal(e.animCrossfade(p, cB, 0.4), BS_OK); // a=0.6, b=0.4
  e.animUpdate(0.4); // 初回: a(0.6)>=0.5 → a@0.3 発火。b(0.4)<0.5 → 不発火
  assert.deepEqual(drain(e), ["0:0:0"]);
  e.animUpdate(0.6); // 巻き 0.0: (0.4,1]+[0,0] ∋ b@0.6 だが重み不足
  assert.deepEqual(drain(e), []);
  assert.equal(e.animCrossfade(p, cB, 0.7), BS_OK); // b slot 再arm、a=0.3 減重
  e.animUpdate(0.5); // t=0.5: b 初回サンプル ≤0.5 に b@0.6 なし
  assert.deepEqual(drain(e), []);
  e.animUpdate(0.3); // b: (0.5,0.8] ∋ 0.6 発火。a(0.3) は窓外かつ重み不足
  assert.deepEqual(drain(e), ["1:0:0"]);
});

test("m14 ev: キュー 64 飽和 — 最古 drop、dropped 計上、pop 空は null", () => {
  const e = fresh();
  const { ent } = baseScene(e, "ev5");
  const c = clipX(e, ent, 1, 2);
  for (let i = 0; i < 16; i++) e.animEventAdd(c, 0.05 * (i + 1), `e${i}`, i, 0);
  const p = e.animPlay(c, 1);
  // 6 回 × 全16件発火 = 96 push → 64 保持・32 drop（dt=0.99 で毎回全窓カバー）
  for (let k = 0; k < 6; k++) {
    e.animUpdate(0.99);
    assert.equal(e.animEventQueueCount(), Math.min((k + 1) * 16, 64));
  }
  assert.equal(e.animEventQueueCount(), 64);
  assert.equal(e.animEventQueueDropped(), 32);
  // 保持されているのは最後の 4 ラウンド（push 33..96）→ イベント 0..15 の 4 組
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 16; i++) {
      const pk = e.animEventQueuePeek(r * 16 + i);
      assert.equal(pk.clip, 0);
      assert.equal(pk.event, i, `round ${r} evt ${i}`);
      assert.equal(pk.player, 0);
    }
  }
  assert.equal(e.animEventQueuePeek(64), null);
  const all = drain(e);
  assert.equal(all.length, 64);
  assert.equal(e.animEventQueuePop(), null, "pop on empty");
  assert.equal(e.animEventQueueCount(), 0);
});

test("m14 root: TRS ルートクリップ — エンティティは動かず、ステップ差分 = サンプル delta", () => {
  const e = fresh();
  const { ent } = baseScene(e, "rt1");
  const c = clipX(e, ent, 1, 2); // x = 2t
  assert.equal(e.animClipRoot(c), -1, "未設定は -1");
  assert.equal(e.animSetRoot(c, 0), BS_OK);
  assert.equal(e.animSetRoot(c, 9999), BS_ERR_RANGE, "joint 上限外");
  assert.equal(e.animClipRoot(c), 0);
  const p = e.animPlay(c, 1);
  e.animUpdate(0.4);
  const d = e.animPlayerRootDelta(p);
  assert.ok(Math.abs(d.dx - 0.8) < 1e-6, `dx=${d.dx}`); // x(0.4)-x(0)
  assert.ok(Math.abs(d.dy) < 1e-9 && Math.abs(d.dz) < 1e-9);
  assert.equal(d.qw, 1);
  assert.equal(d.qx, 0);
  const trs = e.entityRead(ent);
  assert.equal(trs[8], 0, "ルート除外: pos 非適用");
  e.animUpdate(0.2); // 0.4 -> 0.6: delta 0.4（毎ステップ相対）
  const d2 = e.animPlayerRootDelta(p);
  assert.ok(Math.abs(d2.dx - 0.4) < 1e-6, `dx2=${d2.dx}`);
  // 解除 → 再アーム: 以降は通常適用で delta なし
  assert.equal(e.animSetRoot(c, -1), BS_OK);
  assert.equal(e.animClipRoot(c), -1);
  e.animUpdate(0.2);
  const d3 = e.animPlayerRootDelta(p);
  assert.equal(d3.dx, 0, "解除後は蓄積なし");
  assert.ok(e.entityRead(ent)[8] > 0.8, "解除後はエンティティへ適用");
});

test("m14 root: ROT ルート差分は単位化 quat（yaw 45° over 0.5s of 0..90°）", () => {
  const e = fresh();
  const { ent } = baseScene(e, "rt2");
  const keys = new Float32Array([0, 0, 0, 0, 1, 1, 0, 0.70710678, 0, 0.70710678]);
  const c = e.animClipAdd(2, 1, ent, keys, 2);
  assert.equal(e.animSetRoot(c, 0), BS_OK);
  const p = e.animPlay(c, 1);
  e.animUpdate(0.5);
  const d = e.animPlayerRootDelta(p);
  assert.ok(Math.abs(Math.hypot(d.qx, d.qy, d.qz, d.qw) - 1) < 1e-6);
  assert.ok(Math.abs(d.qy - 0.3826834) < 1e-4, `qy=${d.qy}`);
  assert.ok(Math.abs(d.qw - 0.9238795) < 1e-4, `qw=${d.qw}`);
  assert.equal(d.dx, 0);
  const trs = e.entityRead(ent);
  assert.equal(trs[12], 0, "rot 非適用");
  assert.equal(trs[14], 1);
});

test("m14 root: SM ブレンド中 — 寄与重みで重み付けされたルート差分（bit 決定論込み）", () => {
  const run = () => {
    const e = fresh();
    const { ent } = baseScene(e, "rt3");
    const cA = clipX(e, ent, 2, 4); // x = 2t
    const cB = clipX(e, ent, 1, 4); // x = 4t
    e.animSetRoot(cA, 0);
    e.animSetRoot(cB, 0);
    const p = e.animPlay(cA, 1);
    const sm = e.animSmCreate();
    assert.ok(sm >= 0);
    assert.equal(e.animSmStateAdd(sm, 0, cA, 1), 0);
    assert.equal(e.animSmStateAdd(sm, 0, cB, 1), 1);
    assert.equal(e.animSmTransAdd(sm, 0, 1, 0, 0, 0.5, 1.0), 0);
    assert.equal(e.animSmPlay(p, sm, 0), BS_OK);
    const deltas = [];
    for (let k = 0; k < 4; k++) {
      e.animUpdate(0.25);
      const d = e.animPlayerRootDelta(p);
      deltas.push([d.dx, d.dy, d.dz, d.qx, d.qy, d.qz, d.qw]);
      assert.equal(e.entityRead(ent)[8], 0, "両クリップルート: pos 不动");
    }
    return { deltas, bits: fbits(deltas.flat()) };
  };
  const a = run();
  const b = run();
  assert.equal(a.bits, b.bits, "二実行ビット一致");
  const flat = a.deltas.map((d) => d[0]);
  // step1 事前: 2*0.25=0.5。step2 遷移発火フレーム: src 凍結 u=0 → 0.5
  // SM はブレンド中 src を凍結するため src 寄与の差分は 0。dst 差分 1.0 に
  // ポーズ同一の寄与重み u を掛ける: step3 u=0.25 → 0.25、step4 u=0.5 → 0.5
  assert.ok(Math.abs(flat[0] - 0.5) < 1e-5, `d0=${flat[0]}`);
  assert.ok(Math.abs(flat[1] - 0.5) < 1e-5, `d1=${flat[1]}`);
  assert.ok(Math.abs(flat[2] - 0.25) < 1e-5, `d2=${flat[2]}`);
  assert.ok(Math.abs(flat[3] - 0.5) < 1e-5, `d3=${flat[3]}`);
});

test("m14 ev: SM ブレンドツリー — 寄与重みのある停止のクリップのみ発火", () => {
  const e = fresh();
  const { ent } = baseScene(e, "ev6");
  const cA = clipX(e, ent, 1, 2);
  const cB = clipX(e, ent, 1, 8);
  e.animEventAdd(cA, 0.3, "a", 0, 0);
  e.animEventAdd(cB, 0.25, "b", 1, 0);
  const tree = e.animTreeCreate();
  assert.ok(tree >= 0);
  assert.equal(e.animTreeStopAdd(tree, cA, 0), 0);
  assert.equal(e.animTreeStopAdd(tree, cB, 1), 1);
  assert.equal(e.animTreeSet(tree, 0), BS_OK); // 全重み cA
  const p = e.animPlay(cA, 1);
  const sm = e.animSmCreate();
  assert.equal(e.animSmStateAdd(sm, 1, tree, 1), 0);
  assert.equal(e.animSmPlay(p, sm, 0), BS_OK);
  e.animUpdate(0.4); // 初回サンプル: a@0.3 (w=1) 発火、b@0.25 は重み 0
  assert.deepEqual(drain(e), ["0:0:0"]);
  e.animUpdate(0.5); // t=0.9: b(重み0) は依然不発火、a は窓外
  assert.deepEqual(drain(e), []);
});

test("m14 gltf: scale チャネルを 3 時刻でサンプル（(2,3,4)->(4,6,8)）", () => {
  const e = fresh();
  e.sceneClear();
  const rc = e.gltfImport(buildScaleGlb());
  assert.ok(rc > 0, `import rc=${rc}`);
  assert.equal(e.animClipCount(), 1);
  const info = e.animPlayerInfo(0);
  assert.equal(info.clip, 0);
  const ent = 1; // joint（mesh ルートの後、DFS 2番目）
  const readScale = (t) => {
    assert.equal(e.animSetTime(0, t), BS_OK);
    e.animUpdate(0);
    const trs = e.entityRead(ent);
    return [trs[15], trs[16], trs[17]];
  };
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-4, `scale[${i}]=${v} want ${want[i]}`));
  near(readScale(0), [2, 3, 4]);
  near(readScale(0.5), [3, 4.5, 6]);
  // インポート時プレイヤーは loop=1 なので t=1.0 は 0 に巻き戻る。巻き直前を採る。
  near(readScale(0.999999), [4, 6, 8]);
});

// 8 morph ターゲット + SCALAR(count 16) の weights アニメ（8 重み対応の証明）
function buildWeightsGlb() {
  const pos = f32([-1, 0, 0, 1, 0, 0, -1, 2, 0, 1, 2, 0]);
  pos.count = 4; pos.type = "VEC3";
  const idx = u16([0, 1, 2, 1, 3, 2]);
  idx.count = 6; idx.type = "SCALAR";
  const chunks = [pos, idx];
  for (let t = 0; t < 8; t++) {
    const d = f32([0, 0.1 * (t + 1), 0, 0, 0.1 * (t + 1), 0, 0, 0.1 * (t + 1), 0, 0, 0.1 * (t + 1), 0]);
    d.count = 4; d.type = "VEC3";
    chunks.push(d);
  }
  const times = f32([0, 1]);
  times.count = 2; times.type = "SCALAR";
  chunks.push(times);
  const out = f32([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
  out.count = 16; out.type = "SCALAR";
  chunks.push(out);
  const json = {
    _accessors: [],
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "mesh", mesh: 0, weights: [0, 0, 0, 0, 0, 0, 0, 0] }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0 },
        indices: 1,
        targets: [2, 3, 4, 5, 6, 7, 8, 9].map((a) => ({ POSITION: a })),
      }],
    }],
    animations: [{
      samplers: [{ input: 10, output: 11, interpolation: "LINEAR" }],
      channels: [{ sampler: 0, target: { node: 0, path: "weights" } }],
    }],
  };
  return packGlb(json, chunks);
}

test("m14 gltf: 8 番目の morph 重みがインポート→サンプル→scene 往復で保持される", () => {
  const e = fresh();
  e.sceneClear();
  const rc = e.gltfImport(buildWeightsGlb());
  assert.ok(rc > 0, `import rc=${rc}`);
  assert.equal(e.morphCount(), 8, "ターゲット総数");
  assert.equal(e.meshMorphCount(0), 8);
  assert.equal(e.animClipCount(), 1);
  assert.equal(e.animSetTime(0, 0.5), BS_OK);
  e.animUpdate(0);
  const w = Array.from(e.entityMorphWeights(0));
  assert.ok(Math.abs(w[7] - 0.5) < 1e-4, `w7=${w[7]}`, "8 番目重みが 4 を超えて届く");
  assert.ok(Math.abs(w[0] - 0.5) < 1e-4);
  // SCENE 往復: clip_morph_hi（重み 5..8）がキー base64 と共に再構築される
  const bytes = e.sceneSave();
  const b = fresh();
  assert.ok(b.sceneLoad(bytes) >= 0, "scene load");
  assert.equal(b.animClipCount(), 1);
  assert.equal(b.animSetTime(0, 0.5), BS_OK);
  b.animUpdate(0);
  const w2 = Array.from(b.entityMorphWeights(0));
  assert.equal(fbits(w), fbits(w2), "往復後の 8 重みがビット一致");
});

test("m14 scene: 往復 — イベント/ルートが保存され、同一ステップ列でポーズとキューが一致", () => {
  const mk = () => {
    const e = fresh();
    const { ent } = baseScene(e, "rt");
    const c = clipX(e, ent, 1, 2);
    assert.equal(e.animEventAdd(c, 0.35, "hit", 7, 2.5), 0);
    assert.equal(e.animEventAdd(c, 0.9, "end", 8, 0), 1);
    assert.equal(e.animSetRoot(c, 0), BS_OK);
    e.animPlay(c, 1);
    return { e, ent, c };
  };
  const a = mk();
  const bytes = a.e.sceneSave();
  const b = fresh();
  assert.ok(b.sceneLoad(bytes) >= 0, "scene load");
  assert.equal(b.animClipCount(), 1);
  assert.equal(b.animPlayerCount(), 1);
  assert.equal(b.animClipRoot(0), 0, "root が往復");
  assert.equal(b.animEventCount(0), 2, "イベントが往復");
  const nr = b.animEventRead(0, 0);
  assert.ok(Math.abs(nr.time - 0.35) < 1e-6 && nr.ival === 7);
  assert.equal(b.animEventName(0, 1), "end");
  const traceA = [];
  const traceB = [];
  for (let k = 0; k < 6; k++) {
    a.e.animUpdate(0.25);
    b.animUpdate(0.25);
    traceA.push(...drain(a.e));
    traceB.push(...drain(b));
    assert.equal(fbits(Array.from(a.e.entityRead(a.ent))), fbits(Array.from(b.entityRead(a.ent))), `step ${k} pose`);
    assert.equal(fbits(Array.from(Object.values(a.e.animPlayerRootDelta(0)))),
      fbits(Array.from(Object.values(b.animPlayerRootDelta(0)))), `step ${k} root`);
  }
  assert.ok(traceA.length >= 2, "イベントが発火していること");
  assert.deepEqual(traceB, traceA, "同一のイベント追跡");
  assert.equal(b.animEventQueueCount(), a.e.animEventQueueCount());
});

test("m14 gltf: KHR_animation_pointer チャネルはエラーにせずスキップ（他チャネルは importing）", () => {
  const e = fresh();
  e.sceneClear();
  // scale チャネル + ptr のみ（node なし）の pointer チャネル
  const glb = (() => {
    const pos = f32([-1, 0, 0, 1, 0, 0, -1, 2, 0, 1, 2, 0]);
    pos.count = 4; pos.type = "VEC3";
    const idx = u16([0, 1, 2, 1, 3, 2]);
    idx.count = 6; idx.type = "SCALAR";
    const times = f32([0, 1]);
    times.count = 2; times.type = "SCALAR";
    const out = f32([2, 3, 4, 4, 6, 8]);
    out.count = 2; out.type = "VEC3";
    const json = {
      _accessors: [],
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [1] }],
      nodes: [{ name: "joint" }, { name: "mesh", mesh: 0, children: [0] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      animations: [{
        samplers: [{ input: 2, output: 3, interpolation: "LINEAR" }],
        channels: [
          { sampler: 0, target: { ptr: "#/nodes/0/scale", path: "scale" } },
          { sampler: 0, target: { node: 0, path: "scale" } },
        ],
      }],
    };
    return packGlb(json, [pos, idx, times, out]);
  })();
  const rc = e.gltfImport(glb);
  assert.ok(rc > 0, `pointer チャネル付きで import 成功すべき rc=${rc}`);
  assert.equal(e.animClipCount(), 1, "pointer チャネルはスキップされ正規チャネルのみ");
  assert.equal(e.animPlayerCount(), 1);
});
