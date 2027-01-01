// 空間ブロードフェーズ対総当たり（HEAD 参照 wasm との物理ビット一致検証）。
// 使い方: git worktree add /tmp/bsref HEAD && (cd /tmp/bsref && blood build bloodstone --release --target wasm32-unknown-unknown --emit cdylib -o /tmp/bsref/bloodstone_ref.wasm)
//        node -I tools/check_broad_equivalence.mjs
import fs from "node:fs";
import { Engine } from "../web/wasm.js";

async function load(path, Cls = Engine) {
  const bytes = fs.readFileSync(path);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return new Cls(instance);
}
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function build(e, r) {
  e.sceneClear();
  e.sceneDefault();
  const ground = e.meshAddPrimitive(0, 0, 0, "g");
  const sphere = e.meshAddPrimitive(2, 0, 0, "s");
  const box = e.meshAddPrimitive(1, 0, 0, "b");
  const gm = e.materialAdd(new Float32Array([0, 0.5, 0.5, 0.55, 1, 0, 0.9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]), "m");
  // 地（巨大 box → big リスト経路）
  const eg = e.entityAdd(ground, gm);
  e.entitySetTransform(eg, new Float32Array([0, 0, 0, 0, 0, 0, 1, 30, 1, 30]));
  e.entitySetFlags(eg, true, true);
  e.entitySetBody(eg, new Float32Array([0, 1, 0, 15, 0.5, 15, 0, 0, 0.6, 0, 0, 0, 0, 0, 0, 0]));
  // 128 未満の混合ボディを密集配置
  for (let i = 0; i < 110; i++) {
    const isBox = r() < 0.5;
    const mesh = isBox ? box : sphere;
    const ent = e.entityAdd(mesh, gm);
    const x = (r() - 0.5) * 10 + (i % 7 === 0 ? 40 : 0); // 離れ孤立群も含める
    const y = 1.5 + r() * 12;
    const z = (r() - 0.5) * 10;
    e.entitySetTransform(ent, new Float32Array([x, y, z, 0, 0, 0, 1, 1, 1, 1]));
    e.entitySetFlags(ent, true, true);
    const half = 0.2 + r() * 0.5;
    const spec = isBox
      ? [1, 1, 0, half, half, half, 0.6 + r() * 2, r(), 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]
      : [1, 0, half, 0, 0, 0, 0.6 + r() * 2, r(), 0.5, 0.02, 0.05, 0, 0, 0, 0, 0];
    e.entitySetBody(ent, new Float32Array(spec));
    // 初期角速度のみ多様性（線形速度 API は M12b で追加）
  }
  const cam = e.cameraAdd(1, 0xffff);
  e.cameraSetTransform(cam, 6, 6, 10, 0, 1, 0, 0.8, 0.1, 100, 16);
  e.cameraSetActive(cam);
}

function snapshot(e) {
  const out = [];
  for (let i = 0; i < e.entityCount(); i++) out.push(Array.from(e.entityRead(i)));
  out.push(Array.from(e.worldState()));
  return out;
}
function deepEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x.length !== y.length) return false;
    for (let j = 0; j < x.length; j++) {
      if (x[j] !== y[j]) {
        if (Number.isNaN(x[j]) && Number.isNaN(y[j])) continue;
        return false;
      }
    }
  }
  return true;
}

// 参照 wasm は ABI 14 用の HEAD 側 Engine クラスでロードする（ABI ゲートが異なるため）。
const RefEngine = process.env.BS_REF_ENGINE
  ? (await import(process.env.BS_REF_ENGINE)).Engine
  : Engine;
const ref = await load("/tmp/bsref/bloodstone_ref.wasm", RefEngine);
const cur = await load(new URL("../dist/bloodstone.wasm", import.meta.url));

let fails = 0;
for (const seed of [1, 7, 42, 1234]) {
  build(ref, rng(seed));
  build(cur, rng(seed));
  let divergence = -1;
  for (let step = 0; step < 480; step++) {
    ref.physicsStepOnce();
    cur.physicsStepOnce();
    if (step % 60 === 0 || step === 479) {
      if (!deepEqual(snapshot(ref), snapshot(cur))) { divergence = step; break; }
    }
  }
  if (divergence < 0) console.log(`seed ${seed}: bit-identical over 480 steps`);
  else { console.log(`seed ${seed}: DIVERGED at step ${divergence}`); fails++; }
}
process.exit(fails ? 1 : 0);
