// パフォーマンス計測（SPEC 17.6 / 18）。`node tests/perf.mjs` で実行する。
// 対話実行の WebGL2 ビューアで 300 フレームの平均・95 パーセンタイルを読み、
// 128 ボディの物理ステップとフレーム生成コストをページ内で計測する。

const fs = await import("node:fs");

if (typeof globalThis.createTaskSpace !== "function") {
  const path = await import("node:path");
  const { spawnSync, spawn } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");

  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const port = Number(process.env.BLOODSTONE_PORT || 4173);
  const health = `http://localhost:${port}/web/index.html`;

  async function alive() {
    try {
      const res = await fetch(health);
      return res.status === 200;
    } catch {
      return false;
    }
  }

  let server = null;
  if (!(await alive())) {
    const log = fs.openSync(`${(await import("node:os")).tmpdir()}/bloodstone-serve-perf.log`, "w");
    server = spawn(process.execPath, [path.join(root, "tools/serve.mjs"), "--port", String(port), "--quiet"], {
      cwd: root,
      stdio: ["ignore", log, log],
    });
    for (let i = 0; i < 100 && !(await alive()); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!(await alive())) {
      server.kill();
      console.error("perf: ローカルサーバーを起動できませんでした。");
      process.exit(1);
    }
  }

  const source = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
  const prelude = `const E2E_ROOT = ${JSON.stringify(root)};\nconst E2E_PORT = ${port};\n`;
  const res = spawnSync("ego-browser", ["nodejs"], {
    input: prelude + source,
    stdio: ["pipe", "inherit", "inherit"],
    cwd: root,
    timeout: 300000,
  });
  let status = res.status ?? 1;
  if (res.error) {
    console.error("perf: ego-browser の実行に失敗しました:", res.error.message);
    status = 1;
  }
  if (server) server.kill();
  if (status === 0) {
    const finish = [
      'const NAME = "bloodstone perf";',
      "const entry = (await listTaskSpaces()).find((s) => s.name === NAME);",
      "if (entry) { const task = await useTaskSpace(NAME); await task.finish({ keep: [] }); }",
      'console.log("perf space finished");',
    ].join("\n");
    spawnSync("ego-browser", ["nodejs"], {
      input: finish,
      stdio: ["pipe", "inherit", "inherit"],
      cwd: root,
      timeout: 60000,
    });
  }
  process.exit(status);
}

// ---- ここから ego-browser 内 ----

const ROOT = E2E_ROOT;
const PORT = E2E_PORT;
const BASE = `http://localhost:${PORT}`;
const OUT = `${ROOT}/tests/fixtures/out`;
fs.mkdirSync(OUT, { recursive: true });

let failed = 0;
let passed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`ok   ${name}`);
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail !== undefined ? ` ${JSON.stringify(detail)}` : ""}`);
  }
}

const NAME = "bloodstone perf";
const entry = (await listTaskSpaces()).find((s) => s.name === NAME);
let task;
if (!entry) task = await createTaskSpace(NAME);
else if (entry.ownership === "user") task = await claimTaskSpace(NAME);
else if (entry.ownership === "agentDelegatedToUser") task = await takeOverTaskSpace(NAME);
else {
  try {
    task = await useTaskSpace(NAME);
  } catch {
    task = await claimTaskSpace(NAME);
  }
}
let page;
try {
  page = task.page("p1");
} catch {
  const tabs = await task.tabs();
  page = task.page(tabs[0].label);
}

await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
  source: [
    "window.__perfErrors = [];",
    "const __pe = console.error;",
    "console.error = function (...a) { window.__perfErrors.push('console: ' + a.map(String).join(' ')); __pe.apply(console, a); };",
    "window.addEventListener('error', (e) => window.__perfErrors.push('error: ' + e.message));",
    "window.addEventListener('unhandledrejection', (e) => window.__perfErrors.push('rejection: ' + ((e.reason && e.reason.message) || e.reason)));",
  ].join("\n"),
});

const metrics = (w, h, dsf) =>
  page.cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dsf, mobile: false });
const waitReady = () =>
  page.waitForFunction(() => window.__bloodstoneReady === "1" || !!window.__bloodstoneError, undefined, { timeout: 20000 });
const waitTime = (ms) => page.waitForTimeout(ms);
const waitFrames = (n) =>
  page.waitForFunction(
    (want) => {
      const s = window.__bloodstone && window.__bloodstone.stats;
      return !!s && s.frames >= want;
    },
    n,
    { timeout: 30000 },
  );
const pngSize = (p) => {
  const b = fs.readFileSync(p);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
};

const readShowcase = () =>
  page.evaluate(() => {
    const bs = window.__bloodstone;
    const canvas = document.getElementById("view");
    return {
      stats: { ...bs.stats },
      state: { paused: bs.state.paused, auto: bs.state.cameraAuto },
      fpsText: document.getElementById("stat-fps").textContent,
      fpsMain: document.getElementById("stat-fps-main").textContent,
      p95Text: document.getElementById("stat-p95").textContent,
      p95Display: getComputedStyle(document.getElementById("stat-p95")).display,
      fpsMainDisplay: getComputedStyle(document.getElementById("stat-fps-main")).display,
      statusOverflow: (() => {
        const sb = document.getElementById("statusbar");
        return sb.scrollWidth - sb.clientWidth;
      })(),
      canvas: { w: canvas.width, h: canvas.height },
      errors: window.__perfErrors || [],
    };
  });

const summary = {};

// ---- 1. Web 対話実行 1440×900 DPR 1 ----

await metrics(1440, 900, 1);
await page.cdp("Emulation.setEmulatedMedia", { features: [] });
await page.goto(`${BASE}/web/?mode=showcase`);
await waitReady();
await waitTime(300);
// 起動直後のコンポジタ揺らぎを除くため 360 フレーム待ち、直近 300 フレームで評価
await page.waitForFunction(() => window.__bloodstone && window.__bloodstone.stats.framesTotal >= 360, undefined, { timeout: 30000 });
const w1 = await readShowcase();
summary.web1440 = w1.stats;
console.log(
  `web 1440x900 DPR1: fps=${w1.stats.fps} avg=${w1.stats.frameMsAvg}ms p95=${w1.stats.frameMsP95}ms cpu_avg=${w1.stats.cpuMsAvg}ms cpu_p95=${w1.stats.cpuMsP95}ms frames=${w1.stats.frames} entities=${w1.stats.entities} bodies=${w1.stats.bodies} substeps=${w1.stats.substeps} canvas=${w1.canvas.w}x${w1.canvas.h}`,
);
check(
  "1a. Web 1440×900 DPR 1: 平均 60fps 以上",
  w1.stats.fps >= 60 && w1.stats.frameMsAvg <= 16.7,
  w1.stats,
);
check(
  "1b. Web 1440×900 DPR 1: p95 16.7ms 以下（60Hz vsync のペーシング揺らぎは +2ms まで許容、SPEC 18）",
  w1.stats.frameMsP95 > 0 && (w1.stats.frameMsP95 <= 16.7 || (w1.stats.fps >= 60 && w1.stats.frameMsP95 <= 18.7)),
  { p95: w1.stats.frameMsP95, fps: w1.stats.fps },
);
check(
  "1c. HUD に fps と p95 が表示される",
  /^\d+ fps$/.test(w1.fpsMain) && /p95 [\d.]+ ms$/.test(w1.p95Text) && w1.p95Display !== "none",
  { fpsMain: w1.fpsMain, p95Text: w1.p95Text, disp: w1.p95Display },
);
check(
  "1d. 300 フレーム計測・再生中・自動周回・エラー 0",
  w1.stats.frames === 300 && w1.stats.backend === "WebGL2" && w1.state.paused === false && w1.state.auto === true && w1.errors.length === 0,
  { frames: w1.stats.frames, state: w1.state, errors: w1.errors },
);
const shot1440 = `${OUT}/perf-web-1440.png`;
await page.screenshot({ path: shot1440 });
console.log(`shot ${shot1440} ${JSON.stringify(pngSize(shot1440))}`);

// ---- 1.5. 狭い幅でのステータスバー ----

await metrics(375, 667, 1);
await waitTime(300);
const w375 = await readShowcase();
check(
  "1e. 375px では p95 を隠し fps を残し、ステータスバーがはみ出さない",
  w375.p95Display === "none" && w375.fpsMainDisplay !== "none" && /^\d+ fps$/.test(w375.fpsMain) && w375.statusOverflow <= 1,
  { p95Display: w375.p95Display, fpsMainDisplay: w375.fpsMainDisplay, fpsMain: w375.fpsMain, overflow: w375.statusOverflow },
);
const shot375 = `${OUT}/perf-web-375.png`;
await page.screenshot({ path: shot375 });

// ---- 2. Web 1440×900 DPR 2（参考値） ----

await metrics(1440, 900, 2);
await page.goto(`${BASE}/web/?mode=showcase`);
await waitReady();
await waitTime(300);
await waitFrames(300);
const w2 = await readShowcase();
summary.web1440Dpr2 = w2.stats;
console.log(
  `web 1440x900 DPR2 (参考): fps=${w2.stats.fps} avg=${w2.stats.frameMsAvg}ms p95=${w2.stats.frameMsP95}ms frames=${w2.stats.frames} canvas=${w2.canvas.w}x${w2.canvas.h}`,
);
check(
  "2a. Web 1440×900 DPR 2: 300 フレーム計測・canvas 2880px 幅・エラー 0",
  w2.stats.frames === 300 && w2.canvas.w === 2880 && w2.errors.length === 0,
  { frames: w2.stats.frames, canvas: w2.canvas, errors: w2.errors },
);
const shotDpr2 = `${OUT}/perf-web-1440-dpr2.png`;
await page.screenshot({ path: shotDpr2 });
console.log(`shot ${shotDpr2} ${JSON.stringify(pngSize(shotDpr2))}`);

// ---- 3. 128 ボディの物理ステップとフレーム生成 ----

await metrics(1440, 900, 1);
await page.goto(`${BASE}/web/?mode=plain&w=1440&h=900`);
await waitReady();
await waitTime(200);
const phys = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    let max = 0;
    for (let i = 0; i < times.length; i++) {
      sum += times[i];
      if (times[i] > max) max = times[i];
    }
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]), max: round3(max) };
  }
  eng.sceneClear();
  const rcDefault = eng.sceneDefault();
  const mesh = eng.meshAddPrimitive(2, 0, 0, "perf-sphere");
  let addErrors = 0;
  for (let i = 0; i < 127; i++) {
    const gx = (i % 10) - 4.5;
    const gz = Math.floor(i / 10) - 6;
    const y = 1.0 + (i % 6) * 0.45;
    const e = eng.entityAdd(mesh, 0);
    if (e < 0) addErrors += 1;
    if (eng.entitySetTransform(e, new Float32Array([gx * 1.3, y, gz * 1.3, 0, 0, 0, 1, 1, 1, 1])) !== 0) addErrors += 1;
    if (eng.entitySetBody(e, new Float32Array([1, 0, 0.5, 0, 0, 0, 1.0, 0.3, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0])) !== 0) addErrors += 1;
  }
  const st = eng.worldState();
  eng.setPaused(false);
  const N = 300;

  const once = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    eng.physicsStepOnce();
    once[i] = performance.now() - t;
  }

  eng.physicsReset();
  const dt60 = new Float64Array(N);
  let sub60 = 0;
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    sub60 += eng.physicsStep(1 / 60);
    dt60[i] = performance.now() - t;
  }

  eng.physicsReset();
  const dt50 = new Float64Array(N);
  let sub50 = 0;
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    sub50 += eng.physicsStep(0.05);
    dt50[i] = performance.now() - t;
  }

  const frameGen = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    eng.buildFrame(1440, 900, false);
    renderer.syncMeshes();
    frameGen[i] = performance.now() - t;
  }

  return {
    rcDefault,
    mesh,
    addErrors,
    entities: st[13] | 0,
    bodies: st[15] | 0,
    pausedBefore: st[0],
    once: summarize(once),
    dt60: { ...summarize(dt60), substepsAvg: round3(sub60 / N) },
    dt50: { ...summarize(dt50), substepsAvg: round3(sub50 / N) },
    frameGen: summarize(frameGen),
  };
});
summary.physics = phys;
console.log(
  `physics 128 bodies: once(1 substep) avg=${phys.once.avg}ms p95=${phys.once.p95}ms max=${phys.once.max}ms`,
);
console.log(
  `physics 128 bodies: dt=1/60 avg=${phys.dt60.avg}ms p95=${phys.dt60.p95}ms max=${phys.dt60.max}ms substeps=${phys.dt60.substepsAvg}`,
);
console.log(
  `physics 128 bodies: dt=0.05 (6 substeps) avg=${phys.dt50.avg}ms p95=${phys.dt50.p95}ms max=${phys.dt50.max}ms substeps=${phys.dt50.substepsAvg}`,
);
console.log(
  `frame gen + mesh sync (128 entities, 1440x900): avg=${phys.frameGen.avg}ms p95=${phys.frameGen.p95}ms max=${phys.frameGen.max}ms`,
);
check(
  "3a. 128 ボディ（平面 1 + 球 127）が構築できた",
  phys.rcDefault === 0 && phys.addErrors === 0 && phys.entities === 128 && phys.bodies === 128 && phys.pausedBefore === 1,
  phys,
);
check("3b. 128 ボディ・最大 6 サブステップで 1 フレーム 1ms 未満（平均）", phys.dt50.avg < 1.0 && phys.dt50.substepsAvg >= 5.5, phys.dt50);
check("3c. 128 ボディ・最大 6 サブステップで p95 も 1ms 未満", phys.dt50.p95 < 1.0, phys.dt50);
check("3d. 通常フレーム（dt=1/60）は 2 サブステップ", phys.dt60.substepsAvg >= 1.8 && phys.dt60.substepsAvg <= 2.05, phys.dt60);
check("3e. フレーム生成とメッシュ同期が 0.5ms 未満（平均）", phys.frameGen.avg < 0.5, phys.frameGen);
// ---- 3f. 固定シード 128 ボディ再生の決定性（2 回ビット一致） ----

const m3f = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  function run() {
    eng.sceneClear();
    eng.sceneDefault();
    const mat = eng.materialFind("default");
    const mesh = eng.meshAddPrimitive(2, 0, 0, "det");
    for (let i = 0; i < 127; i++) {
      const e = eng.entityAdd(mesh, mat);
      const x = ((i * 37) % 23) - 11;
      const y = 2 + ((i * 13) % 7);
      const z = ((i * 53) % 19) - 9;
      eng.entitySetTransform(e, new Float32Array([x * 0.6, y, z * 0.6, 0, 0, 0, 1, 0.4, 0.4, 0.4]));
      eng.entitySetBody(e, new Float32Array([1, 0, 0.4, 0, 0, 0, 1, 0.3, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]));
    }
    eng.setPaused(false);
    for (let i = 0; i < 120; i++) eng.physicsStepOnce();
    const st = Array.from(eng.worldStateView());
    st[11] = 0; // scene_revision は実行履歴で増えるため決定性比較から除外
    const out = st;
    for (let e = 0; e < eng.entityCount(); e++) {
      const r = eng.entityRead(e);
      if (r) for (let k = 0; k < r.length; k++) out.push(r[k]);
    }
    return out;
  }
  const a = run();
  const b = run();
  let same = a.length === b.length;
  if (same) for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) { same = false; break; }
  return { same, words: a.length };
});
summary.m3f = m3f;
console.log(`m3f determinism replay: same=${m3f.same} words=${m3f.words}`);
check(
  "3f. 固定シード 128 ボディ 120 ステップの再生が 2 回ビット一致",
  m3f.same && m3f.words > 1000,
  m3f,
);


// ---- 4. ストレス: 256 entity / 128 awake body / 9 lights / 6 substeps ----

const stress = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    let max = 0;
    for (let i = 0; i < times.length; i++) {
      sum += times[i];
      if (times[i] > max) max = times[i];
    }
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]), max: round3(max) };
  }
  eng.sceneClear();
  const rcDefault = eng.sceneDefault();
  const mesh = eng.meshAddPrimitive(2, 0, 0, "stress-sphere");
  let addErrors = 0;
  let extra = 0;
  for (let i = eng.entityCount(); i < 256; i++) {
    const e = eng.entityAdd(mesh, 0);
    if (e < 0) {
      addErrors += 1;
      continue;
    }
    extra += 1;
    const gx = (extra % 16) - 7.5;
    const gz = Math.floor(extra / 16) - 7.5;
    const y = 1.0 + (extra % 5) * 0.6;
    if (eng.entitySetTransform(e, new Float32Array([gx * 1.2, y, gz * 1.2, 0, 0, 0, 1, 1, 1, 1])) !== 0) addErrors += 1;
  }
  let bodies = eng.worldState()[15] | 0;
  for (let i = 0; i < eng.entityCount() && bodies < 128; i++) {
    const e = eng.entityRead(i);
    if (!e || e[0] !== 1 || e[5] !== 0) continue;
    if (eng.entitySetBody(i, new Float32Array([1, 0, 0.5, 0, 0, 0, 1.0, 0.3, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0])) === 0) {
      bodies += 1;
    }
  }
  let lights = eng.lightCount();
  for (let i = 0; lights < 9 && i < 8; i++) {
    const x = (i - 3.5) * 2.2;
    const z = ((i % 3) - 1) * 2.5;
    const li = eng.lightAdd(new Float32Array([1, x, 3.0, z, 0.5 + (i % 3) * 0.2, 0.6, 0.9 - (i % 3) * 0.2, 2.5, 8.0, 0, 0, 0, 0, 0, 0, 0]));
    if (li >= 0) lights += 1;
  }

  eng.setPaused(false);
  eng.physicsReset();
  renderer.render(-1);
  const passesBefore = renderer.shadowPasses;
  const skipsBefore = renderer.shadowSkips;
  const N = 90;
  const physics = new Float64Array(N);
  const frameGen = new Float64Array(N);
  const submit = new Float64Array(N);
  let sub = 0;
  let movingDraws = null;
  for (let i = 0; i < N; i++) {
    let t = performance.now();
    sub += eng.physicsStep(0.05);
    physics[i] = performance.now() - t;
    t = performance.now();
    eng.buildFrameView(1440, 900, false);
    frameGen[i] = performance.now() - t;
    t = performance.now();
    renderer.render(-1);
    submit[i] = performance.now() - t;
    if (!movingDraws && renderer.lastDraws.shadowPass === 1) {
      movingDraws = { ...renderer.lastDraws };
    }
  }
  const movingPasses = renderer.shadowPasses - passesBefore;
  const movingSkips = renderer.shadowSkips - skipsBefore;
  const lastDraws = { ...renderer.lastDraws };

  eng.setPaused(true);
  eng.cameraSetAuto(false);
  renderer.render(-1);
  const staticPassesBefore = renderer.shadowPasses;
  const staticSkipsBefore = renderer.shadowSkips;
  const STATIC = 60;
  for (let i = 0; i < STATIC; i++) renderer.render(-1);
  const staticPasses = renderer.shadowPasses - staticPassesBefore;
  const staticSkips = renderer.shadowSkips - staticSkipsBefore;

  return {
    rcDefault,
    mesh,
    addErrors,
    entities: eng.entityCount(),
    bodies: eng.worldState()[15] | 0,
    lights: eng.lightCount(),
    physics: { ...summarize(physics), substepsAvg: round3(sub / N) },
    frameGen: summarize(frameGen),
    submit: summarize(submit),
    movingPasses,
    movingSkips,
    staticPasses,
    staticSkips,
    staticFrames: STATIC,
    movingDraws: movingDraws || { ...renderer.lastDraws },
    lastDraws,
  };
});
summary.stress = stress;
console.log(
  `stress 256 entities / ${stress.bodies} bodies / ${stress.lights} lights: physics(6 substeps) avg=${stress.physics.avg}ms p95=${stress.physics.p95}ms substeps=${stress.physics.substepsAvg} buildFrame avg=${stress.frameGen.avg}ms p95=${stress.frameGen.p95}ms renderSubmit avg=${stress.submit.avg}ms p95=${stress.submit.p95}ms`,
);
console.log(
  `stress shadow cache: moving passes=${stress.movingPasses} skips=${stress.movingSkips} over 90 frames; static passes=${stress.staticPasses} skips=${stress.staticSkips} over ${stress.staticFrames} frames; movingDraws=${JSON.stringify(stress.movingDraws)} staticDraws=${JSON.stringify(stress.lastDraws)}`,
);
check(
  "4a. ストレス構築: 256 entity / 128 body / 9 lights",
  stress.rcDefault === 0 && stress.addErrors === 0 && stress.entities === 256 && stress.bodies === 128 && stress.lights === 9,
  stress,
);
check("4b. 128 body・6 サブステップの物理が 1ms 未満（平均）", stress.physics.avg < 1.0 && stress.physics.substepsAvg >= 5.5, stress.physics);
check("4c. 256 entity の buildFrame が 0.5ms 未満（平均）", stress.frameGen.avg < 0.5, stress.frameGen);
check(
  "4d. 動くシーンでは変化したフレームで影を再描画し、変化がなければ省略",
  stress.movingPasses >= 20 && stress.movingPasses + stress.movingSkips === 90,
  { passes: stress.movingPasses, skips: stress.movingSkips },
);
check(
  "4e. 静止シーンでは影を省略（60 フレームで再描画 0 回）",
  stress.staticPasses === 0 && stress.staticSkips >= 60,
  { passes: stress.staticPasses, skips: stress.staticSkips },
);
check(
  "4f. 描画コール数: 影 255（床は cast_shadow なし）+ シーン 256 + 空 1",
  stress.movingDraws.shadowDraws === 255 && stress.movingDraws.sceneDraws === 256 && stress.movingDraws.skyDraws === 1,
  stress.movingDraws,
);

// ---- 4g. カメラのみ移動では影を再描画しない（コアハッシュはカメラ除外） ----

const m4g = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  eng.cameraOrbit(0.3, 0.1);
  eng.buildFrameView(1440, 900, false);
  renderer.render(-1);
  const d1 = renderer.lastDraws.shadowDraws;
  eng.cameraOrbit(-0.2, 0.05);
  eng.buildFrameView(1440, 900, false);
  renderer.render(-1);
  const d2 = renderer.lastDraws.shadowDraws;
  return { d1, d2 };
});
summary.m4g = m4g;
console.log(`m4g camera-only shadow draws: ${m4g.d1}, ${m4g.d2}`);
check(
  "4g. カメラのみ移動では影を再描画しない（コアハッシュはカメラ除外）",
  m4g.d1 === 0 && m4g.d2 === 0,
  m4g,
);

// ---- 5. M1: 影 2 スロットとライト容量 ----

const m1 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  eng.sceneClear();
  const rcDefault = eng.sceneDefault();
  const baseLights = eng.lightCount();
  const mesh = eng.meshAddPrimitive(1, 0, 0, "m1-box");
  const mat = Math.max(0, eng.materialFind("default"));
  const ent = eng.entityAdd(mesh, mat);
  const trc = ent < 0 ? ent : eng.entitySetTransform(ent, new Float32Array([0, 1, 0, 0, 0, 0, 1, 1, 1, 1]));
  if (ent >= 0) eng.entitySetFlags(ent, true, true);

  const spotSpec = new Float32Array(24);
  spotSpec[0] = 2;
  spotSpec[1] = 2.5;
  spotSpec[2] = 4.0;
  spotSpec[3] = 2.5;
  spotSpec[4] = 1.0;
  spotSpec[5] = 0.95;
  spotSpec[6] = 0.85;
  spotSpec[7] = 30.0;
  spotSpec[8] = 14.0;
  spotSpec[9] = 1.0;
  spotSpec[11] = -2.5;
  spotSpec[12] = -3.0;
  spotSpec[13] = -2.5;
  spotSpec[14] = Math.cos((18 * Math.PI) / 180);
  spotSpec[15] = Math.cos((32 * Math.PI) / 180);
  const spotIdx = eng.lightAdd(spotSpec);
  const lightsAfterAdd = eng.lightCount();

  eng.setPaused(true);
  const passesBefore = renderer.shadowPasses;
  renderer.render(-1);
  const firstPasses = renderer.shadowPasses - passesBefore;
  const firstDraws = { ...renderer.lastDraws };

  const frame = eng.buildFrameView(1440, 900, false);
  const version = frame[0] | 0;
  const headerShadowCount = frame[82] | 0;
  const emittedLights = frame[2] | 0;
  const sectionLightOffset = frame[96] | 0;
  const sectionLightCount = frame[97] | 0;
  const sectionShadowOffset = frame[102] | 0;
  const sectionShadowCount = frame[103] | 0;
  let vpDiffer = false;
  let vpFinite = false;
  if (sectionShadowCount === 2) {
    const s0 = sectionShadowOffset + 8;
    const s1 = sectionShadowOffset + 128 + 8;
    vpFinite = true;
    for (let k = 0; k < 16; k++) {
      if (!Number.isFinite(frame[s0 + k]) || !Number.isFinite(frame[s1 + k])) vpFinite = false;
      if (Math.abs(frame[s0 + k] - frame[s1 + k]) > 1e-4) vpDiffer = true;
    }
  }
  const shadowLightIdx = [];
  for (let s = 0; s < sectionShadowCount; s++) shadowLightIdx.push(frame[sectionShadowOffset + s * 128] | 0);

  const skipsBefore = renderer.shadowSkips;
  renderer.render(-1);
  const staticSkips = renderer.shadowSkips - skipsBefore;
  const staticPasses = renderer.lastDraws.shadowPass;

  eng.sceneClear();
  eng.sceneDefault();
  function makeSpec(kind) {
    const s = new Float32Array(24);
    s[0] = kind;
    s[4] = 1;
    s[5] = 1;
    s[6] = 1;
    s[7] = 1;
    if (kind === 0) {
      s[1] = 0.3;
      s[2] = 1;
      s[3] = 0.2;
    } else if (kind === 1) {
      s[1] = 1;
      s[2] = 2;
      s[3] = 1;
      s[8] = 8;
    } else if (kind === 2) {
      s[1] = 1;
      s[2] = 3;
      s[3] = 1;
      s[8] = 12;
      s[11] = -0.3;
      s[12] = -1;
      s[13] = -0.3;
      s[14] = 0.9;
      s[15] = 0.8;
    } else {
      s[4] = 0.5;
      s[5] = 0.6;
      s[6] = 0.9;
      s[7] = 0.5;
      s[11] = 0.2;
      s[12] = 0.2;
      s[13] = 0.15;
    }
    return s;
  }
  function fillKind(kind) {
    let ok = 0;
    let err = 0;
    for (let i = 0; i < 40; i++) {
      const r = eng.lightAdd(makeSpec(kind));
      if (r >= 0) ok += 1;
      else {
        err = r;
        break;
      }
    }
    return { ok, err };
  }
  const dirFill = fillKind(0);
  const pointFill = fillKind(1);
  const spotFill = fillKind(2);
  const hemiFill = fillKind(3);
  const kindCounts = [0, 0, 0, 0];
  for (let i = 0; i < eng.lightCount(); i++) {
    const ls = eng.lightRead(i);
    if (!ls) continue;
    const k = ls[0] | 0;
    if (k >= 0 && k < 4) kindCounts[k] += 1;
  }
  const totalLights = eng.lightCount();
  const removed = eng.lightRemove(0);
  const refill = eng.lightAdd(makeSpec(0));

  return {
    rcDefault,
    baseLights,
    trc,
    spotIdx,
    lightsAfterAdd,
    firstPasses,
    firstDraws,
    version,
    headerShadowCount,
    emittedLights,
    sectionLightOffset,
    sectionLightCount,
    sectionShadowOffset,
    sectionShadowCount,
    vpDiffer,
    vpFinite,
    shadowLightIdx,
    staticSkips,
    staticPasses,
    dirFill,
    pointFill,
    spotFill,
    hemiFill,
    kindCounts,
    totalLights,
    removed,
    refill,
  };
});
summary.m1 = m1;
console.log(
  `m1 shadow slots: firstPasses=${m1.firstPasses} firstDraws=${JSON.stringify(m1.firstDraws)} slots=${m1.sectionShadowCount} shadowLights=${JSON.stringify(m1.shadowLightIdx)} staticSkips=${m1.staticSkips}`,
);
console.log(
  `m1 light caps: dir=${m1.dirFill.ok}+err${m1.dirFill.err} point=${m1.pointFill.ok}+err${m1.pointFill.err} spot=${m1.spotFill.ok}+err${m1.spotFill.err} hemi=${m1.hemiFill.ok}+err${m1.hemiFill.err} total=${m1.totalLights} kinds=${JSON.stringify(m1.kindCounts)}`,
);
check(
  "5a. 影 2 スロット: frame v6 のセクション表に 2 シャドウ、別々の VP、描画は 1 キャスター × 2 スロット",
  m1.rcDefault === 0 &&
    m1.baseLights === 1 &&
    m1.trc === 0 &&
    m1.spotIdx >= 0 &&
    m1.lightsAfterAdd === 2 &&
    m1.version === 6 &&
    m1.headerShadowCount === 2 &&
    m1.emittedLights === 2 &&
    m1.sectionLightCount === 2 &&
    m1.sectionShadowCount === 2 &&
    m1.vpFinite &&
    m1.vpDiffer &&
    m1.firstPasses === 1 &&
    m1.firstDraws.shadowDraws === 2 &&
    m1.firstDraws.sceneDraws === 2 &&
    m1.staticPasses === 0 &&
    m1.staticSkips === 1,
  m1,
);
check(
  "5b. ライト容量: 方向 4 / 点 8 / スポット 8 / 半球 2（超過は BS_ERR_CAPACITY）、計 22、削除で枠が空く",
  m1.dirFill.ok === 3 &&
    m1.dirFill.err === -3 &&
    m1.pointFill.ok === 8 &&
    m1.pointFill.err === -3 &&
    m1.spotFill.ok === 8 &&
    m1.spotFill.err === -3 &&
    m1.hemiFill.ok === 2 &&
    m1.hemiFill.err === -3 &&
    m1.totalLights === 22 &&
    m1.kindCounts[0] === 4 &&
    m1.kindCounts[1] === 8 &&
    m1.kindCounts[2] === 8 &&
    m1.kindCounts[3] === 2 &&
    m1.removed === 0 &&
    m1.refill >= 0,
  m1,
);

// ---- 6. M2: テクスチャ付きシーンの submit 予算と透明ソート ----

const m2 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    for (let i = 0; i < times.length; i++) sum += times[i];
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]) };
  }
  eng.sceneClear();
  eng.sceneDefault();
  function makeTex(size, fn, srgb) {
    const tid = eng.textureCreate(size, size, srgb);
    const px = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = fn(x, y);
        const i = (y * size + x) * 4;
        px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3];
      }
    }
    eng.textureUpload(tid, 0, px);
    return tid;
  }
  const albedo = makeTex(256, (x, y) => (((x >> 4) + (y >> 4)) & 1) ? [220, 220, 220, 255] : [180, 60, 60, 255], true);
  const normal = makeTex(256, () => [128, 128, 255, 255], false);
  const mr = makeTex(256, () => [0, 140, 180, 255], false);
  const maskAlbedo = makeTex(256, (x, y) => (((x >> 4) + (y >> 4)) & 1) ? [255, 255, 255, 255] : [255, 255, 255, 0], true);
  function spec(over) {
    const s = new Float32Array(32);
    s.set([0, 1, 1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
    Object.assign(s, over);
    return s;
  }
  const matPbr = eng.materialAdd(spec({ 15: 16 | 64 | 32, 16: albedo, 17: mr, 18: normal }), "m2-perf-pbr");
  const matBlend = eng.materialAdd(spec({ 15: 2 | 16, 16: albedo, 4: 0.5 }), "m2-perf-blend");
  const matMask = eng.materialAdd(spec({ 15: 1 | 16, 16: maskAlbedo, 21: 0.5 }), "m2-perf-mask");
  const mesh = eng.meshAddPrimitive(2, 0, 0, "m2-perf-sphere");
  const box = eng.meshAddPrimitive(1, 0, 0, "m2-perf-box");
  let added = 0;
  for (let i = 0; i < 64; i++) {
    const mat = i % 4 === 0 ? matBlend : (i % 4 === 1 ? matMask : matPbr);
    const m = i % 4 === 1 ? box : mesh;
    const e = eng.entityAdd(m, mat);
    if (e < 0) continue;
    const gx = (i % 8) - 3.5;
    const gz = Math.floor(i / 8) - 3.5;
    eng.entitySetTransform(e, new Float32Array([gx * 1.4, 0.8 + (i % 3) * 0.5, gz * 1.4, 0, 0, 0, 1, 0.8, 0.8, 0.8]));
    eng.entitySetFlags(e, true, true);
    added += 1;
  }
  eng.setPaused(true);
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const texRevBefore = eng.textureRevision();
  const N = 60;
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    eng.buildFrameView(1440, 900, false);
    const t = performance.now();
    renderer.render(-1);
    raw[i] = performance.now() - t;
  }
  // GC / スケジューラの外れ値（50ms 超）を除いた定常状態の提出時間を評価する
  const steady = Array.from(raw).filter((v) => v <= 50);
  const submit = Float64Array.from(steady.length ? steady : [0]);
  const draws = { ...renderer.lastDraws };
  const texRevAfter = eng.textureRevision();
  const frame = eng.buildFrameView(1440, 900, false);
  const instBase = frame[96 + 4] | 0;
  const instTotal = frame[96 + 5] | 0;
  const opaqueCount = frame[80] | 0;
  const transparentCount = frame[81] | 0;
  const eye = [frame[8], frame[9], frame[10]];
  const camInfo = eng.cameraInfo(eng.cameraActive());
  const fwd = [camInfo[14], camInfo[15], camInfo[16]];
  let sortedDesc = true;
  let prevDist = Infinity;
  for (let i = opaqueCount; i < instTotal; i++) {
    const off = instBase + i * 32;
    const dx = frame[off + 12] - eye[0];
    const dy = frame[off + 13] - eye[1];
    const dz = frame[off + 14] - eye[2];
    const d = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
    if (d > prevDist + 1e-4) sortedDesc = false;
    prevDist = d;
  }
  return {
    added,
    textures: eng.textureCount(),
    submit: summarize(submit),
    outliers: N - steady.length,
    draws,
    texRevStable: texRevBefore === texRevAfter,
    opaqueCount,
    transparentCount,
    countsSum: opaqueCount + transparentCount === instTotal,
    sortedDesc,
  };
});
summary.m2 = m2;
console.log(
  `m2 textured: added=${m2.added} textures=${m2.textures} submit avg=${m2.submit.avg}ms p95=${m2.submit.p95}ms draws=${JSON.stringify(m2.draws)} opaque=${m2.opaqueCount} transparent=${m2.transparentCount} sortedDesc=${m2.sortedDesc} texRevStable=${m2.texRevStable}`,
);
check(
  "6a. テクスチャ付き 64 entity の renderSubmit が平均 1ms / p95 2ms 未満、テクスチャキャッシュは再アップロードしない",
  m2.added === 64 && m2.textures >= 4 && m2.submit.avg < 1.0 && m2.submit.p95 < 2.0 && m2.outliers <= 2 && m2.texRevStable,
  m2,
);
check(
  "6b. 透明は opaque の後に遠→近でソートされ、MASK は不透明側、blend のみ透明側",
  m2.countsSum && m2.sortedDesc && m2.transparentCount > 0 && m2.opaqueCount > 0 &&
    m2.draws.transparentDraws === m2.transparentCount && m2.draws.opaqueDraws === m2.opaqueCount,
  m2,
);

// ---- 7. M3: インスタンス / スプライト / パーティクル / ポストのドロー単位 ----

const m3 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    for (let i = 0; i < times.length; i++) sum += times[i];
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]) };
  }
  eng.sceneClear();
  eng.sceneDefault();
  const mesh = eng.meshAddPrimitive(2, 0, 0, "m3-inst");
  const mat = eng.materialFind("default");
  const ins = eng.instancerAdd(mesh, mat, 1024);
  for (let i = 0; i < 1024; i++) {
    const gx = (i % 32) - 15.5;
    const gz = Math.floor(i / 32) - 15.5;
    const m = new Float32Array(16);
    m[0] = 0.3; m[5] = 0.3; m[10] = 0.3; m[15] = 1;
    m[12] = gx * 0.8; m[13] = 0.4; m[14] = gz * 0.8;
    eng.instancerSetMatrix(ins, i, m);
  }
  eng.instancerSetFlags(ins, 0xFFFF, true);
  const tex = eng.textureCreate(32, 32, true);
  eng.textureUpload(tex, 0, new Uint8Array(32 * 32 * 4).fill(220));
  eng.spriteAdd([0, 2.5, 0], 1.0, 0.3, [1, 0.6, 0.2, 0.8], tex);
  for (let i = 0; i < 200; i++) eng.pointAdd([(i % 20) - 9.5, 1.5, Math.floor(i / 20) - 5], 0.15, [1, 0.9, 0.4, 0.9]);
  eng.particleSeed(42);
  eng.particleSetSim([0, -3, 0], 0.5);
  eng.particleEmit(300, [0, 3, 0], 1, 2, 2, 0.12, [1, 0.5, 0.2, 1]);
  eng.setPaused(true);
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const m0 = new Float32Array(16);
  m0[0] = 0.3; m0[5] = 0.3; m0[10] = 0.3; m0[15] = 1; m0[12] = -15.5 * 0.8; m0[13] = 0.4; m0[14] = -15.5 * 0.8;
  eng.instancerSetMatrix(ins, 0, m0);
  renderer.render(-1);
  const shadowDrawsFresh = renderer.lastDraws.shadowDraws;
  const N = 60;
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    eng.buildFrameView(1440, 900, false);
    const t = performance.now();
    renderer.render(-1);
    raw[i] = performance.now() - t;
  }
  const steady = Array.from(raw).filter((v) => v <= 50);
  const noPost = { ...renderer.lastDraws };
  const submitNoPost = summarize(Float64Array.from(steady.length ? steady : [0]));
  eng.postAdd(0, 0, [1.0, 2.2, 1, 0, 0, 0]);
  eng.postAdd(3, 0, [0.35, 0.75, 0.35, 0, 0, 0]);
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const raw2 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    eng.buildFrameView(1440, 900, false);
    const t = performance.now();
    renderer.render(-1);
    raw2[i] = performance.now() - t;
  }
  const steady2 = Array.from(raw2).filter((v) => v <= 50);
  const withPost = { ...renderer.lastDraws };
  const submitPost = summarize(Float64Array.from(steady2.length ? steady2 : [0]));
  return {
    instancers: eng.instancerCount(),
    particles: eng.particleCount(),
    shadowDrawsFresh,
    noPost,
    withPost,
    submitNoPost,
    submitPost,
    outliers: (N - steady.length) + (N - steady2.length),
  };
});
summary.m3 = m3;
console.log(
  `m3 instanced: instancers=${m3.instancers} particles=${m3.particles} noPost=${JSON.stringify(m3.noPost)} withPost=${JSON.stringify(m3.withPost)} submitNoPost avg=${m3.submitNoPost.avg}ms p95=${m3.submitNoPost.p95}ms submitPost avg=${m3.submitPost.avg}ms p95=${m3.submitPost.p95}ms`,
);
check(
  "7a. 1024 インスタンス = シーン 1 ドロー + 影 1 ドロー（インスタンス単位ではなくドロー単位）",
  m3.instancers === 1 && m3.noPost.opaqueDraws === 2 && m3.shadowDrawsFresh === 1 && m3.noPost.sceneDraws >= 3,
  m3,
);
check(
  "7b. スプライト / ポイント / パーティクルは透明パスに統合され、ポスト有効でも提出予算内",
  m3.noPost.transparentDraws >= 2 && m3.particles > 0 && m3.submitNoPost.avg < 1.0 && m3.submitNoPost.p95 < 2.0 &&
    m3.submitPost.avg < 2.0 && m3.submitPost.p95 < 4.0 && m3.outliers <= 4,
  m3,
);


// ---- 8. M4: スキン / モーフ / アニメーションの提出予算と影キャッシュ ----

const m4 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    for (let i = 0; i < times.length; i++) sum += times[i];
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]) };
  }
  eng.sceneClear();
  eng.sceneDefault();
  const mat = eng.materialFind("default");
  const jmesh = eng.meshAddPrimitive(1, 0, 0, "m4-j");
  const j0 = eng.entityAdd(jmesh, mat);
  const j1 = eng.entityAdd(jmesh, mat);
  eng.entitySetTransform(j0, new Float32Array([-1, 1.2, 0, 0, 0, 0, 1, 0.15, 0.15, 0.15]));
  eng.entitySetTransform(j1, new Float32Array([1, 1.2, 0, 0, 0, 0, 1, 0.15, 0.15, 0.15]));
  const smesh = eng.meshAddPrimitive(2, 0, 0, "m4-s");
  eng.entityAdd(smesh, mat);
  const skin = eng.skinAdd(smesh, 2);
  const inv = 1 / 0.15;
  const ibm0 = new Float32Array(16);
  ibm0[0] = inv; ibm0[5] = inv; ibm0[10] = inv; ibm0[15] = 1; ibm0[12] = inv; ibm0[13] = -1.2 * inv;
  const ibm1 = new Float32Array(16);
  ibm1[0] = inv; ibm1[5] = inv; ibm1[10] = inv; ibm1[15] = 1; ibm1[12] = -inv; ibm1[13] = -1.2 * inv;
  eng.skinSetJoint(skin, 0, -1, j0, ibm0);
  eng.skinSetJoint(skin, 1, -1, j1, ibm1);
  const rd = eng.meshRead(smesh);
  const n = rd.vertexCount;
  const vf = new Float32Array(rd.vertices.buffer, rd.vertices.byteOffset, n * 16);
  const joints = new Uint16Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    joints[i * 4] = vf[i * 16] < 0 ? 0 : 1;
    weights[i * 4] = 1;
  }
  eng.meshSetSkinAttrs(smesh, joints, weights);
  const mmesh = eng.meshAddPrimitive(2, 0, 0, "m4-m");
  const ment = eng.entityAdd(mmesh, mat);
  eng.entitySetTransform(ment, new Float32Array([2.6, 0.9, 0, 0, 0, 0, 1, 0.8, 0.8, 0.8]));
  const mn = eng.meshInfo(mmesh).vertexCount;
  const deltas = new Float32Array(mn * 6);
  for (let i = 0; i < mn; i++) deltas[i * 6 + 1] = 0.6;
  eng.morphAdd(mmesh, mn, deltas);
  eng.entitySetMorphWeights(ment, new Float32Array([0.75, 0, 0, 0, 0, 0, 0, 0]));
  const keys = new Float32Array([0, 1, 1.2, 0, 0.15, 1, 1, 2.0, 0, 0.15]);
  const clip = eng.animClipAdd(0, 1, j1, keys, 2);
  const pl = eng.animPlay(clip, 1);
  eng.setPaused(true);
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const fresh = [];
  for (let i = 0; i < 10; i++) {
    eng.animUpdate(1 / 60);
    eng.buildFrameView(1440, 900, false);
    renderer.render(-1);
    fresh.push(renderer.lastDraws.shadowDraws);
  }
  eng.animPause(pl, 1);
  eng.buildFrameView(1440, 900, false);
  renderer.render(-1);
  const pausedShadow = renderer.lastDraws.shadowDraws;
  const N = 60;
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    eng.buildFrameView(1440, 900, false);
    const t = performance.now();
    renderer.render(-1);
    raw[i] = performance.now() - t;
  }
  const steady = Array.from(raw).filter((v) => v <= 50);
  return {
    skins: eng.skinCount(),
    morphs: eng.morphCount(),
    clips: eng.animClipCount(),
    playingFresh: fresh.every((d) => d >= 1),
    pausedShadow,
    submit: summarize(Float64Array.from(steady.length ? steady : [0])),
    outliers: N - steady.length,
    draws: { ...renderer.lastDraws },
  };
});
summary.m4 = m4;
console.log(
  `m4 skin/morph: skins=${m4.skins} morphs=${m4.morphs} clips=${m4.clips} playingFresh=${m4.playingFresh} pausedShadow=${m4.pausedShadow} submit avg=${m4.submit.avg}ms p95=${m4.submit.p95}ms draws=${JSON.stringify(m4.draws)}`,
);
check(
  "8a. スキン + モーフシーンの提出は平均 1ms / p95 2ms 未満、再生中は影毎フレーム・停止中はキャッシュ",
  m4.skins === 1 && m4.morphs === 1 && m4.clips === 1 && m4.playingFresh && m4.pausedShadow === 0 &&
    m4.submit.avg < 1.0 && m4.submit.p95 < 2.0 && m4.outliers <= 2,
  m4,
);

// ---- 8b. M4: 静止スキンシーンのパレットアップロードは 0、再生で再アップロード ----

const m4b = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  // section 8 のスキン + モーフシーンが paused で残っている
  for (let i = 0; i < 3; i++) renderer.render(-1);
  const before = renderer.paletteUploads;
  for (let i = 0; i < 30; i++) {
    eng.buildFrameView(1440, 900, false);
    renderer.render(-1);
  }
  const staticUploads = renderer.paletteUploads - before;
  const pl = 0;
  eng.animPause(pl, 0);
  eng.animSetTime(pl, 0);
  eng.animUpdate(1 / 60);
  eng.buildFrameView(1440, 900, false);
  renderer.render(-1);
  const playingUploads = renderer.paletteUploads - before - staticUploads;
  eng.animPause(pl, 1);
  return { staticUploads, playingUploads, skins: eng.skinCount() };
});
summary.m4b = m4b;
console.log(`m4 palette gate: staticUploads=${m4b.staticUploads} playingUploads=${m4b.playingUploads}`);
check(
  "8b. 静止スキンシーンはパレット再アップロード 0、アニメーション変化で再アップロード",
  m4b.skins === 1 && m4b.staticUploads === 0 && m4b.playingUploads >= 1,
  m4b,
);



// ---- 9. M5: glTF data URI / サンプラー / UV transform シーンの提出予算 ----

const m5 = await page.evaluate(async () => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    for (let i = 0; i < times.length; i++) sum += times[i];
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]) };
  }
  const res = await fetch("/tests/fixtures/out/parity_m5gltf.bscene");
  const rc = eng.sceneLoad(new Uint8Array(await res.arrayBuffer()));
  eng.setPaused(true);
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const N = 60;
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    eng.buildFrameView(1440, 900, false);
    const t = performance.now();
    renderer.render(-1);
    raw[i] = performance.now() - t;
  }
  const steady = Array.from(raw).filter((v) => v <= 50);
  return {
    rc,
    submit: summarize(Float64Array.from(steady.length ? steady : [0])),
    outliers: N - steady.length,
    glError: renderer.gl.getError(),
  };
});
summary.m5 = m5;
console.log(
  `m5 gltf scene: rc=${m5.rc} submit avg=${m5.submit.avg}ms p95=${m5.submit.p95}ms glError=${m5.glError}`,
);
check(
  "9a. M5 glTF シーン（clamp/nearest サンプラー + UV transform + ポイントライト）の提出が平均 1ms / p95 2ms 未満",
  m5.rc > 0 && m5.submit.avg < 1.0 && m5.submit.p95 < 2.0 && m5.outliers <= 2 && m5.glError === 0,
  m5,
);

// ---- 9b. M15: 16384 インスタンス 1 バッチ + CPU cull の提出予算とドロー単位 ----

const m15 = await page.evaluate(async () => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  function summarize(times) {
    const sorted = Float64Array.from(times);
    sorted.sort();
    let sum = 0;
    for (let i = 0; i < times.length; i++) sum += times[i];
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
    return { avg: round3(sum / times.length), p95: round3(sorted[idx]) };
  }
  const res = await fetch("/tests/fixtures/out/parity_m15big.bscene");
  const rc = eng.sceneLoad(new Uint8Array(await res.arrayBuffer()));
  eng.cullSetMode(0);
  const f0 = eng.buildFrameView(1440, 900, false);
  const pool0 = Math.min(f0[107] | 0, 16384);
  eng.cullSetMode(1);
  const f1 = eng.buildFrameView(1440, 900, false);
  const pool1 = Math.min(f1[107] | 0, 16384);
  const stats = Array.from(eng.cullStats());
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const N = 60;
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    eng.buildFrameView(1440, 900, false);
    const t = performance.now();
    renderer.render(-1);
    raw[i] = performance.now() - t;
  }
  const draws = { ...renderer.lastDraws };
  const steady = Array.from(raw).filter((v) => v <= 50);
  eng.cullSetMode(0);
  return {
    rc,
    pool0,
    pool1,
    visible: round3(stats[1]),
    culled: round3(stats[2]),
    submit: summarize(Float64Array.from(steady.length ? steady : [0])),
    outliers: N - steady.length,
    draws,
    glError: renderer.gl.getError(),
  };
});
summary.m15 = m15;
console.log(
  `m15 16k culled: rc=${m15.rc} pool ${m15.pool1}/${m15.pool0} visible=${m15.visible} submit avg=${m15.submit.avg}ms p95=${m15.submit.p95}ms draws=${JSON.stringify(m15.draws)} glError=${m15.glError}`,
);
check(
  "9ba. 16384 インスタンスが CPU cull で圧縮され、pool 残りが bs_cull_stats の visible 合計と一致（culled 込みで総数保存）",
  m15.rc > 0 && m15.pool0 === 16384 && m15.pool1 > 0 && m15.pool1 < m15.pool0 &&
    m15.visible === m15.pool1 && m15.visible + m15.culled === m15.pool0,
  m15,
);
check(
  "9bb. cull 有効 16k シーンの提出が平均 3ms / p95 6ms 未満（1 draw バッチ、glError ゼロ）",
  m15.submit.avg < 3.0 && m15.submit.p95 < 6.0 && m15.outliers <= 2 && m15.glError === 0,
  m15,
);


console.log(`summary ${JSON.stringify(summary)}`);
console.log(failed === 0 ? `perf: ok (${passed} checks)` : `perf: failed (${passed} ok, ${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);
