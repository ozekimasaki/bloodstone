// ブラウザ E2E（SPEC 17.3）。`node tools/e2e.mjs` で実行する。
// 自分自身を ego-browser nodejs に読み込ませ、ブラウザ側の検証スクリプトとして再実行する。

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
    const log = fs.openSync(`${(await import("node:os")).tmpdir()}/bloodstone-serve-e2e.log`, "w");
    server = spawn(process.execPath, [path.join(root, "tools/serve.mjs"), "--port", String(port), "--quiet"], {
      cwd: root,
      stdio: ["ignore", log, log],
    });
    for (let i = 0; i < 100 && !(await alive()); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!(await alive())) {
      server.kill();
      console.error("e2e: ローカルサーバーを起動できませんでした。");
      process.exit(1);
    }
  }

  const source = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
  const prelude = `const E2E_ROOT = ${JSON.stringify(root)};\nconst E2E_PORT = ${port};\nconst E2E_NODE = ${JSON.stringify(process.execPath)};\n`;
  const res = spawnSync("ego-browser", ["nodejs"], {
    input: prelude + source,
    stdio: ["pipe", "inherit", "inherit"],
    cwd: root,
    timeout: 420000,
  });
  let status = res.status ?? 1;
  if (res.error) {
    console.error("e2e: ego-browser の実行に失敗しました:", res.error.message);
    status = 1;
  }
  if (server) server.kill();
  if (status === 0) {
    const finish = [
      'const NAME = "bloodstone e2e";',
      "const entry = (await listTaskSpaces()).find((s) => s.name === NAME);",
      "if (entry) { const task = await useTaskSpace(NAME); await task.finish({ keep: [] }); }",
      'console.log("e2e space finished");',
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
const TMP = `${(await import("node:os")).tmpdir()}/bloodstone-e2e`;
fs.mkdirSync(TMP, { recursive: true });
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

const NAME = "bloodstone e2e";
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
    "window.__e2eErrors = [];",
    "const __oe = console.error;",
    "console.error = function (...a) { window.__e2eErrors.push('console: ' + a.map(String).join(' ')); __oe.apply(console, a); };",
    "window.addEventListener('error', (e) => window.__e2eErrors.push('error: ' + e.message));",
    "window.addEventListener('unhandledrejection', (e) => window.__e2eErrors.push('rejection: ' + ((e.reason && e.reason.message) || e.reason)));",
  ].join("\n"),
});

const metrics = (w, h) => page.cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const waitReady = () => page.waitForFunction(() => window.__bloodstoneReady === "1" || !!window.__bloodstoneError, undefined, { timeout: 20000 });
const waitTime = (ms) => page.waitForTimeout(ms);
const state = () =>
  page.evaluate(() => {
    const bs = window.__bloodstone;
    const eng = bs && bs.engine;
    return {
      st: eng ? Array.from(eng.worldState()) : null,
      cam: eng ? Array.from(eng.cameraRead()) : null,
      stats: bs && bs.stats ? bs.stats : null,
      sel: bs && bs.state ? bs.state.selected : null,
      errors: window.__e2eErrors || [],
      ready: window.__bloodstoneReady || null,
      err: window.__bloodstoneError || null,
    };
  });
const notes = () =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll(".notification")).map((n) => ({
      role: n.getAttribute("role"),
      msg: n.querySelector(".notification-msg").textContent,
    })),
  );
const clearNotes = () => page.evaluate(() => document.querySelectorAll(".notification-close").forEach((b) => b.click()));
const pngSize = (p) => {
  const b = fs.readFileSync(p);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
};

// ---- 1. ショーケース初期化 ----

await metrics(1440, 900);
await page.cdp("Emulation.setEmulatedMedia", { features: [] });
await page.goto(`${BASE}/web/?mode=showcase`);
await waitReady();
await waitTime(500);
let s = await state();
check(
  "1. showcase が 1440×900 で初期化され、コンソールエラー 0",
  s.ready === "1" && !s.err && s.errors.length === 0 && !!s.stats && s.stats.backend === "WebGL2",
  { ready: s.ready, err: s.err, errors: s.errors, stats: s.stats },
);

// ---- 2. ショーケースの内容 ----

const shot1 = `${OUT}/e2e-01-showcase.png`;
await page.screenshot({ path: shot1 });
const dim1 = pngSize(shot1);
check(
  "2. ショーケースのエンティティ 34・ボディ 31・スクリーンショット 1440×900",
  s.st[12] === 34 && s.st[14] === 31 && dim1.w === 1440 && dim1.h === 900,
  { st: s.st.slice(0, 16), dim1 },
);

// ---- 3. カメラ操作 ----

const rect = await page.evaluate(() => {
  const r = document.getElementById("view").getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
const cx = Math.round(rect.x + rect.w / 2);
const cy = Math.round(rect.y + rect.h / 2);
const cam0 = (await state()).cam;
await page.mouse.move(cx, cy, { label: "orbit start" });
await page.mouse.down({ label: "orbit down" });
await page.mouse.move(cx + 140, cy + 30, { label: "orbit drag" });
await page.mouse.up({ label: "orbit up" });
await waitTime(150);
const cam1 = (await state()).cam;
check("3a. ドラッグでカメラが周回する", Math.abs(cam1[3] - cam0[3]) > 0.15, { yaw0: cam0[3], yaw1: cam1[3] });
await page.mouse.move(cx, cy, { label: "wheel position" });
await page.mouse.wheel(0, 300, { label: "wheel zoom" });
await waitTime(150);
const cam2 = (await state()).cam;
check("3b. ホイールでカメラ距離が変わる", Math.abs(cam2[5] - cam1[5]) > 0.5, { dist0: cam1[5], dist1: cam2[5] });
await page.keyboard.down("Shift");
await page.mouse.move(cx, cy, { label: "pan start" });
await page.mouse.down({ label: "pan down" });
await page.mouse.move(cx + 90, cy - 40, { label: "pan drag" });
await page.mouse.up({ label: "pan up" });
await page.keyboard.up("Shift");
await waitTime(150);
const cam3 = (await state()).cam;
const panDist = Math.hypot(cam3[0] - cam2[0], cam3[1] - cam2[1], cam3[2] - cam2[2]);
check("3c. Shift + ドラッグでカメラ注視点が移動する", panDist > 0.1, { target0: cam2.slice(0, 3), target1: cam3.slice(0, 3) });

// ---- 4. 再生制御・表示モード・自動周回 ----

await page.click("#btn-play");
await page.waitForFunction(() => document.getElementById("stat-run").textContent === "Paused", undefined, { timeout: 3000 });
s = await state();
let ui = await page.evaluate(() => ({
  run: document.getElementById("stat-run").textContent,
  label: document.getElementById("play-label").textContent,
  statePaused: window.__bloodstone.state.paused,
}));
check("4a. 一時停止で状態と文言が変わる", s.st[0] === 1 && ui.run === "Paused" && ui.label === "Paused" && ui.statePaused === true, { st0: s.st[0], ui });

const t0 = s.st[6];
await page.click("#btn-step");
await waitTime(180);
s = await state();
check("4b. ステップで時間が進む", s.st[6] > t0 + 0.005, { t0, t1: s.st[6] });

await page.click("#btn-reset");
await waitTime(180);
s = await state();
check("4c. リセットで時間が 0 に戻る", Math.abs(s.st[6]) < 1e-4, { t: s.st[6] });

const viewResults = [];
for (const v of [1, 2, 3, 0]) {
  await page.click(`.view-btn[data-view="${v}"]`);
  await waitTime(150);
  const vv = await page.evaluate(() => ({
    mode: window.__bloodstone.engine.viewMode(),
    pressed: Array.from(document.querySelectorAll(".view-btn"))
      .filter((b) => b.getAttribute("aria-pressed") === "true")
      .map((b) => Number(b.dataset.view)),
  }));
  viewResults.push({ v, mode: vv.mode, pressed: vv.pressed });
}
check(
  "4d. 表示モード 4 種が切り替わる",
  viewResults.every((r) => r.mode === r.v && r.pressed.length === 1 && r.pressed[0] === r.v),
  viewResults,
);

const auto0 = (await state()).st[10];
await page.click("#btn-auto");
await waitTime(180);
s = await state();
ui = await page.evaluate(() => ({ pressed: document.getElementById("btn-auto").getAttribute("aria-pressed") }));
check(
  "4e. 自動周回トグルが状態と aria-pressed に反映される",
  s.st[10] === (auto0 ? 0 : 1) && ui.pressed === (s.st[10] ? "true" : "false"),
  { auto0, auto1: s.st[10], ui },
);
await page.screenshot({ path: `${OUT}/e2e-04-paused.png` });

// ---- 5. エディタとトランスフォーム編集 ----

await page.click("#btn-editor");
await page.waitForFunction(() => document.body.dataset.mode === "editor");
await page.waitForSelector(".entity-row");
const rows0 = await page.evaluate(() => document.querySelectorAll(".entity-row").length);
await page.click('.entity-row[data-index="5"] .entity-name');
await page.waitForSelector("#insp-pos-x");
s = await state();
if (s.st[0] === 0) {
  await page.click("#btn-play");
  await waitTime(180);
}
if ((await state()).st[10] !== 0) {
  await page.click("#btn-auto");
  await waitTime(120);
}
await page.focus("#insp-pos-x");
await page.fill("#insp-pos-x", "2.5");
await page.press("#insp-pos-x", "Tab");
await page
  .waitForFunction(() => Math.abs(window.__bloodstone.engine.entityRead(5)[8] - 2.5) < 0.001, undefined, { timeout: 3000 })
  .catch(() => {});
await page.click('.entity-row[data-index="6"] .entity-name');
await page.waitForSelector("#insp-name");
await page.click('.entity-row[data-index="5"] .entity-name');
await page.waitForSelector("#insp-pos-x");
const posVal = await page.evaluate(() => ({
  input: document.getElementById("insp-pos-x").value,
  engine: window.__bloodstone.engine.entityRead(5)[8],
}));
check(
  "5. 位置 X の変更が保持される",
  rows0 === 34 && Number(posVal.input) === 2.5 && Math.abs(posVal.engine - 2.5) < 0.001,
  { rows0, posVal },
);
await page.screenshot({ path: `${OUT}/e2e-05-editor.png` });

// ---- 6. 追加と削除 ----

await page.click("#btn-add");
await page.waitForSelector("#add-menu:not([hidden])");
await page.click("#btn-add-sphere");
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 35, undefined, { timeout: 3000 });
const added = await page.evaluate(() => ({
  sel: window.__bloodstone.state.selected,
  name: document.getElementById("insp-name") ? document.getElementById("insp-name").value : null,
}));
await page.click('.entity-row[data-index="34"] .row-btn-danger');
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 34, undefined, { timeout: 3000 });
const deleted = await page.evaluate(() => ({
  sel: window.__bloodstone.state.selected,
  empty: document.querySelector(".insp-empty") ? document.querySelector(".insp-empty").textContent : null,
  rows: document.querySelectorAll(".entity-row").length,
}));
check(
  "6. 球を追加して削除すると選択が解除される",
  added.sel === 34 && added.name === "Entity 35" && deleted.rows === 34 && deleted.sel === -1 && deleted.empty === "Select an entity",
  { added, deleted },
);

// ---- 7. マテリアル編集 ----

await clearNotes();
await page.click('.entity-name:text-is("Sphere 1")');
await page.waitForSelector("#insp-roughness");
await waitTime(300);
await page.screenshot({ path: `${OUT}/e2e-07-mat-before.png` });
const readMat = () =>
  page.evaluate(() => {
    const eng = window.__bloodstone.engine;
    const e = eng.entityRead(window.__bloodstone.state.selected);
    const spec = eng.materialRead(e[2] | 0);
    return {
      name: eng.materialName(e[2] | 0),
      roughness: spec[6],
      base: [spec[1], spec[2], spec[3]],
      hex: document.getElementById("insp-base-color-hex").value,
      range: document.getElementById("insp-roughness-range").value,
    };
  });
const matBefore = await readMat();
await page.focus("#insp-roughness");
await page.fill("#insp-roughness", "0.05");
await page.press("#insp-roughness", "Tab");
await waitTime(150);
await page.focus("#insp-base-color-hex");
await page.fill("#insp-base-color-hex", "#ff3366");
await page.press("#insp-base-color-hex", "Tab");
await waitTime(350);
await page.screenshot({ path: `${OUT}/e2e-07-mat-after.png` });
const matAfter = await readMat();
check(
  "7. ラフネスとベースカラーの変更がマテリアルへ反映される",
  Math.abs(matAfter.roughness - 0.05) < 0.001 &&
    matAfter.hex === "#ff3366" &&
    matAfter.range === "0.05" &&
    Math.abs(matAfter.base[0] - matBefore.base[0]) > 0.1,
  { matBefore, matAfter },
);

// ---- 8. 物理ボディ追加と再生 ----

await page.click("#btn-add");
await page.waitForSelector("#add-menu:not([hidden])");
await page.click("#btn-add-sphere");
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 35, undefined, { timeout: 3000 });
await page.waitForSelector("#btn-body-add");
await page.waitForSelector("#insp-pos-y");
await page.focus("#insp-pos-y");
await page.fill("#insp-pos-y", "3");
await page.press("#insp-pos-y", "Tab");
await page
  .waitForFunction(
    () => {
      const eng = window.__bloodstone.engine;
      const e = eng.entityRead(window.__bloodstone.state.selected);
      return e && Math.abs(e[9] - 3) < 0.001;
    },
    undefined,
    { timeout: 3000 },
  )
  .catch(() => {});
const pre8 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const i = window.__bloodstone.state.selected;
  const e = eng.entityRead(i);
  return { i, has: e[5], pos: [e[8], e[9], e[10]] };
});
await page.click("#btn-body-add");
await page.waitForSelector("#btn-body-remove");
const bodied = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const i = window.__bloodstone.state.selected;
  const e = eng.entityRead(i);
  return {
    has: e[5],
    kind: e[6],
    shape: e[7],
    radius: e[18],
    mass: e[22],
    shapeText: Array.from(document.querySelectorAll(".readonly-value")).map((n) => n.textContent),
  };
});
await page.click("#btn-play");
await page
  .waitForFunction(
    (y0) => {
      const eng = window.__bloodstone.engine;
      const e = eng.entityRead(window.__bloodstone.state.selected);
      return e && Math.abs(e[9] - y0) > 0.1;
    },
    pre8.pos[1],
    { timeout: 5000 },
  )
  .catch(() => {});
const post8 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const i = window.__bloodstone.state.selected;
  const e = eng.entityRead(i);
  return { pos: [e[8], e[9], e[10]], vel: [e[30], e[31], e[32]], paused: eng.worldState()[0] };
});
await page.screenshot({ path: `${OUT}/e2e-08-physics.png` });
await page.click("#btn-play");
await waitTime(180);
const paused8 = (await state()).st[0];
check(
  "8. 物理ボディ追加と再生で球が落下する",
  pre8.has < 0.5 &&
    bodied.has >= 0.5 &&
    bodied.kind === 1 &&
    bodied.shape === 0 &&
    Math.abs(bodied.radius - 0.5) < 0.05 &&
    post8.paused === 0 &&
    Math.abs(post8.pos[1] - pre8.pos[1]) > 0.1 &&
    paused8 === 1,
  { pre8, bodied, post8, paused8 },
);
await page.click('.entity-row[data-index="34"] .row-btn-danger');
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 34, undefined, { timeout: 3000 });
await clearNotes();

// ---- 9. .bscene 保存と再入力 ----

const rowCount9 = await page.evaluate(() => document.querySelectorAll(".entity-row").length);
const dlP = page.waitForEvent("download", { timeout: 15000 });
await page.click("#btn-save");
const dl = await dlP;
const savedName = dl.suggestedFilename();
const savedPath = `${OUT}/e2e-scene.bscene`;
await dl.saveAs(savedPath);
const savedBuf = fs.readFileSync(savedPath);
let savedJson = null;
try {
  savedJson = JSON.parse(savedBuf.toString("utf8"));
} catch {
  savedJson = null;
}
const rt = await page.evaluate(async (b64) => {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const mod = await import("/web/wasm.js");
  const { instance } = await WebAssembly.instantiate(await (await fetch("/dist/bloodstone.wasm")).arrayBuffer(), {});
  const eng = new mod.Engine(instance);
  const rc = eng.sceneLoad(u8);
  return { rc, entities: eng.entityCount(), active: eng.worldState()[13] };
}, savedBuf.toString("base64"));
check(
  "9. .bscene を保存し bs_scene_load に再入力できる",
  savedName === "scene.bscene" &&
    !!savedJson &&
    savedJson.format === "bloodstone.scene" &&
    savedJson.version === 11 &&
    rt.rc === rowCount9 &&
    rt.entities === rowCount9,
  { savedName, bytes: savedBuf.length, format: savedJson && savedJson.format, rt, rowCount9 },
);
await clearNotes();

// ---- 10. glTF 取り込み ----

const ch10 = page.waitForFileChooser({ timeout: 10000 });
await page.click("#btn-gltf");
const chooser10 = await ch10;
await chooser10.setFiles(`${ROOT}/assets/sample.glb`);
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 40, undefined, { timeout: 5000 });
const g10 = await page.evaluate(() => ({
  rows: document.querySelectorAll(".entity-row").length,
  notes: Array.from(document.querySelectorAll(".notification-msg")).map((n) => n.textContent),
}));
await page.screenshot({ path: `${OUT}/e2e-10-gltf.png` });
check("10. glTF 取り込みでエンティティが 6 件増える（階層グループ含む）", g10.rows === 40 && g10.notes.some((t) => t.includes("6 entities")), g10);
await clearNotes();

// ---- 11. 入力欄フォーカス中のショートカット無効化 ----

await page.click('.entity-row[data-index="0"] .entity-name');
await page.waitForSelector("#insp-name");
if ((await state()).st[0] === 0) {
  await page.click("#btn-play");
  await waitTime(180);
}
const before11 = await page.evaluate(() => ({
  paused: window.__bloodstone.engine.worldState()[0],
  sel: window.__bloodstone.state.selected,
  rows: document.querySelectorAll(".entity-row").length,
}));
await page.focus("#insp-name");
await page.keyboard.press("Space");
await waitTime(180);
const afterSpace = await page.evaluate(() => ({
  paused: window.__bloodstone.engine.worldState()[0],
  sel: window.__bloodstone.state.selected,
  name: document.getElementById("insp-name").value,
}));
await page.keyboard.press("Delete");
await page.keyboard.press("Backspace");
await waitTime(180);
const afterDel = await page.evaluate(() => ({
  sel: window.__bloodstone.state.selected,
  rows: document.querySelectorAll(".entity-row").length,
  name: document.getElementById("insp-name").value,
}));
await page.fill("#insp-name", "Floor");
await page.evaluate(() => document.activeElement && document.activeElement.blur());
await waitTime(180);
await page.keyboard.press("Space");
await waitTime(250);
const resumed = await page.evaluate(() => ({
  paused: window.__bloodstone.engine.worldState()[0],
  active: document.activeElement ? document.activeElement.id || document.activeElement.tagName : null,
}));
await page.keyboard.press("Space");
await waitTime(180);
const pausedAgain = (await state()).st[0];
check(
  "11. 入力欄フォーカス中は Space と Delete が効かず、外すと再び効く",
  before11.paused === 1 &&
    afterSpace.paused === 1 &&
    afterSpace.sel === 0 &&
    afterSpace.name.length === 6 &&
    afterSpace.name.trim() === "Floor" &&
    afterDel.sel === 0 &&
    afterDel.rows === 40 &&
    afterDel.name.length < 6 &&
    resumed.paused === 0 &&
    resumed.active !== "insp-name" &&
    pausedAgain === 1,
  { before11, afterSpace, afterDel, resumed, pausedAgain },
);
await clearNotes();

// ---- 12. prefers-reduced-motion ----

await page.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await page.goto(`${BASE}/web/?mode=editor`);
await waitReady();
await waitTime(500);
const rm1 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const st = Array.from(eng.worldState());
  const cs = (sel) => getComputedStyle(document.querySelector(sel)).transitionDuration;
  return {
    reduce: matchMedia("(prefers-reduced-motion: reduce)").matches,
    paused: st[0],
    auto: st[10],
    time: st[6],
    tr: cs(".btn"),
    panelTr: cs(".panel"),
    autoPressed: document.getElementById("btn-auto").getAttribute("aria-pressed"),
    run: document.getElementById("stat-run").textContent,
  };
});
await waitTime(700);
const rm2 = await page.evaluate(() => {
  const st = Array.from(window.__bloodstone.engine.worldState());
  return { paused: st[0], time: st[6] };
});
await page.screenshot({ path: `${OUT}/e2e-12-reduced-motion.png` });
await page.click("#btn-play");
await waitTime(450);
const rm3 = await page.evaluate(() => {
  const st = Array.from(window.__bloodstone.engine.worldState());
  return { paused: st[0], time: st[6] };
});
check(
  "12. reduced-motion で自動周回 0・遷移 0・再生を押すまで物理が進まない",
  rm1.reduce &&
    rm1.auto === 0 &&
    rm1.paused === 1 &&
    rm1.tr === "0s" &&
    rm1.panelTr === "0s" &&
    rm1.autoPressed === "false" &&
    Math.abs(rm2.time - rm1.time) < 1e-4 &&
    rm3.paused === 0 &&
    rm3.time > rm1.time + 0.05,
  { rm1, rm2, rm3 },
);
await page.cdp("Emulation.setEmulatedMedia", { features: [] });

// ---- 13. 幅 800px と 375px の引き出し ----

async function drawerCase(width, height, tag) {
  await metrics(width, height);
  await page.goto(`${BASE}/web/?mode=editor`);
  await waitReady();
  await page.waitForSelector(".entity-row");
  await waitTime(300);
  const base = await page.evaluate(() => {
    const b = document.getElementById("btn-drawer-scene");
    const r = b.getBoundingClientRect();
    const label = b.querySelector(".drawer-label");
    return {
      vw: window.innerWidth,
      scrollW: document.documentElement.scrollWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight,
      btnW: r.width,
      btnText: b.innerText.trim(),
      labelDisplay: label ? getComputedStyle(label).display : "none",
    };
  });
  const box = (id) =>
    page.evaluate((pid) => {
      const p = document.getElementById(pid);
      const r = p.getBoundingClientRect();
      return { open: p.classList.contains("open"), x: r.x, right: r.right, w: r.width, scrollW: document.documentElement.scrollWidth };
    }, id);

  await page.click("#btn-drawer-scene");
  await waitTime(350);
  const openScene = await box("panel-scene");
  const expandedScene = await page.evaluate(() => document.getElementById("btn-drawer-scene").getAttribute("aria-expanded"));
  await page.screenshot({ path: `${OUT}/e2e-13-${tag}-scene.png` });
  await page.click("#btn-drawer-scene");
  await waitTime(350);
  const closedScene = await box("panel-scene");

  await page.click("#btn-drawer-inspector");
  await waitTime(350);
  const openInsp = await box("panel-inspector");
  const expandedInsp = await page.evaluate(() => document.getElementById("btn-drawer-inspector").getAttribute("aria-expanded"));
  await page.screenshot({ path: `${OUT}/e2e-13-${tag}-inspector.png` });
  await page.click("#btn-drawer-inspector");
  await waitTime(350);
  const closedInsp = await box("panel-inspector");

  const ok =
    base.vw === width &&
    base.scrollW === width &&
    openScene.open &&
    openScene.x >= 0 &&
    openScene.right <= width + 0.5 &&
    !closedScene.open &&
    (closedScene.right <= 0.5 || closedScene.x >= width - 0.5) &&
    openInsp.open &&
    openInsp.right <= width + 0.5 &&
    openInsp.x >= -0.5 &&
    !closedInsp.open &&
    (closedInsp.x >= width - 0.5 || closedInsp.right <= 0.5) &&
    expandedScene === "true" &&
    expandedInsp === "true" &&
    openScene.scrollW === width &&
    closedScene.scrollW === width &&
    openInsp.scrollW === width &&
    closedInsp.scrollW === width;
  check(`13. 幅 ${tag}px で引き出しが開閉でき横スクロールなし`, ok, { base, openScene, closedScene, openInsp, closedInsp, expandedScene, expandedInsp });
  return base;
}
const base800 = await drawerCase(800, 700, "800");
const base375 = await drawerCase(375, 700, "375");
check(
  "13e. 幅 800 ではラベル、375 ではアイコンのみ表示",
  base800.btnText === "Scene" && base800.labelDisplay !== "none" && base375.btnText === "" && base375.labelDisplay === "none",
  { base800, base375 },
);

// ---- 14. plain モード lit ----

await metrics(800, 600);
await page.goto(`${BASE}/web/?mode=plain&w=800&h=600&steps=0&view=lit`);
await waitReady();
await waitTime(350);
const p14 = await page.evaluate(() => {
  const c = document.getElementById("view");
  const r = c.getBoundingClientRect();
  return {
    ready: window.__bloodstoneReady,
    err: window.__bloodstoneError || null,
    w: c.width,
    h: c.height,
    rw: Math.round(r.width),
    rh: Math.round(r.height),
    scrollW: document.documentElement.scrollWidth,
    errors: window.__e2eErrors || [],
  };
});
const shot14 = `${OUT}/e2e-14-plain-lit.png`;
await page.screenshot({ path: shot14 });
const dim14 = pngSize(shot14);
check(
  "14. plain モード lit が 800×600 で描画される",
  p14.ready === "1" && !p14.err && p14.w === 800 && p14.h === 600 && p14.rw === 800 && p14.rh === 600 && dim14.w === 800 && dim14.h === 600 && p14.errors.length === 0,
  { p14, dim14 },
);

// ---- 15. plain モード scene + gltf ----

await page.goto(
  `${BASE}/web/?mode=plain&w=800&h=600&steps=0&view=lit&gltf=${encodeURIComponent("/assets/sample.glb")}&scene=${encodeURIComponent("/tests/fixtures/out/e2e-scene.bscene")}`,
);
await waitReady();
await waitTime(350);
const p15 = await page.evaluate(() => {
  const c = document.getElementById("view");
  return {
    ready: window.__bloodstoneReady,
    err: window.__bloodstoneError || null,
    w: c.width,
    h: c.height,
    errors: window.__e2eErrors || [],
    stats: window.__bloodstone.stats || null,
  };
});
const shot15 = `${OUT}/e2e-15-plain-gltf-scene.png`;
await page.screenshot({ path: shot15 });
const dim15 = pngSize(shot15);
check(
  "15. plain モードで scene と gltf を併用して描画される",
  p15.ready === "1" && !p15.err && p15.w === 800 && p15.h === 600 && dim15.w === 800 && dim15.h === 600 && p15.errors.length === 0 && !!p15.stats && p15.stats.entities === 40,
  { p15, dim15 },
);

// ---- 16. 追加: エラー通知とファイル検証（SPEC 14.5） ----

await metrics(1440, 900);
await page.goto(`${BASE}/web/?mode=editor`);
await waitReady();
await page.waitForSelector(".entity-row");
await waitTime(300);
await page.click('.entity-row[data-index="5"] .entity-name');
await page.waitForSelector("#insp-material");
const snap16 = () =>
  page.evaluate(() => ({
    rows: document.querySelectorAll(".entity-row").length,
    matOpts: document.querySelectorAll("#insp-material option").length,
    selMat: (() => {
      const sel = document.getElementById("insp-material");
      return sel && sel.selectedOptions.length ? sel.selectedOptions[0].textContent : null;
    })(),
  }));
const before16 = await snap16();

async function pickWith(button, file) {
  const ch = page.waitForFileChooser({ timeout: 10000 });
  await page.click(button);
  const chooser = await ch;
  await chooser.setFiles(file);
}

await pickWith("#btn-mat-import", `${ROOT}/tests/fixtures/invalid/invalid.bmat`);
await page.waitForFunction(() => document.querySelectorAll(".notification").length === 1, undefined, { timeout: 5000 });
const n1 = await notes();
await page.click(".notification-close");
const closedN = await page.evaluate(() => document.querySelectorAll(".notification").length);
check(
  "16a. 不正な .bmat は alert 通知になり、状態は変わらず、閉じるボタンで消える",
  n1.length === 1 && n1[0].role === "alert" && n1[0].msg === "Invalid file format." && closedN === 0,
  { n1, closedN },
);

await pickWith("#btn-gltf", `${ROOT}/tests/fixtures/invalid/invalid.glb`);
await page.waitForFunction(() => document.querySelectorAll(".notification").length === 1, undefined, { timeout: 8000 });
const n2 = await notes();
await clearNotes();

await pickWith("#btn-load", `${ROOT}/tests/fixtures/invalid/invalid.bscene`);
await page.waitForFunction(() => document.querySelectorAll(".notification").length === 1, undefined, { timeout: 5000 });
const n3 = await notes();
await clearNotes();

const bigFile = `${TMP}/big.bmat`;
fs.writeFileSync(bigFile, Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));
await pickWith("#btn-mat-import", bigFile);
await page.waitForFunction(() => document.querySelectorAll(".notification").length === 1, undefined, { timeout: 5000 });
const n4 = await notes();
const after16 = await snap16();
check(
  "16b. 不正な glb / bscene と 8MiB 超ファイルをエラーで拒否",
  n2[0] && n2[0].role === "alert" && n2[0].msg === "Invalid file format." &&
    n3[0] && n3[0].role === "alert" && n3[0].msg === "Invalid file format." &&
    n4[0] && n4[0].role === "alert" && n4[0].msg === "File is too large (exceeds 8 MiB)." &&
    JSON.stringify(after16) === JSON.stringify(before16),
  { n2, n3, n4, before16, after16 },
);

// 複数通知の重ね表示（スクリーンショット用）
await pickWith("#btn-gltf", `${ROOT}/tests/fixtures/invalid/invalid.glb`);
await page.waitForFunction(() => document.querySelectorAll(".notification").length === 2, undefined, { timeout: 8000 });
await page.screenshot({ path: `${OUT}/e2e-errors.png` });
await clearNotes();

// 新規名の .bmat 取り込み
await pickWith("#btn-mat-import", `${ROOT}/tests/fixtures/invalid/crimson.bmat`);
await page.waitForFunction(() => document.querySelectorAll(".notification").length === 1, undefined, { timeout: 5000 });
const n5 = await notes();
const afterImport = await snap16();
check(
  "16c. 新しい名前の .bmat を取り込むとマテリアルが増えて選択エンティティに適用される",
  n5[0] && n5[0].role === "status" && n5[0].msg === 'Imported material "crimson".' &&
    afterImport.matOpts === before16.matOpts + 1 &&
    afterImport.selMat === "crimson" &&
    afterImport.rows === before16.rows,
  { n5, before16, afterImport },
);

const errs16 = (await state()).errors;
check("16d. エディタ操作中もコンソールエラー 0", errs16.length === 0, errs16);

// 16e: 4MiB 超・8MiB 以下の有効 .bscene（1024² テクスチャ base64 ≈ 5.6MiB）は読み込める
await clearNotes();
const bigScene = `${TMP}/big.bscene`;
{
  const cp = await import("node:child_process");
  const r = cp.spawnSync(E2E_NODE, [`${ROOT}/tools/make_big_scene.mjs`, bigScene], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error("make_big_scene failed: " + (r.error ? r.error.message : "") + " " + (r.stderr || r.stdout || ""));
  }
}
const ch16e = page.waitForFileChooser({ timeout: 10000 });
await page.click("#btn-load");
const chooser16e = await ch16e;
await chooser16e.setFiles(bigScene);
await page.waitForFunction(() => Array.from(document.querySelectorAll(".notification-msg")).some((n) => n.textContent.includes("Loaded scene")), undefined, { timeout: 20000 });
const n16e = await notes();
check(
  "16e. 4MiB 超 8MiB 以下の有効 .bscene はエラーなく読み込める",
  n16e.every((n) => n.role !== "alert") && fs.statSync(bigScene).size > 4 * 1024 * 1024,
  { n16e, size: fs.statSync(bigScene).size },
);


// ---- 17. M1 エディタ UI（階層・カメラ・ライト） ----

await clearNotes();
await page.click("#btn-new");
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 1, undefined, { timeout: 5000 });
await waitTime(150);

await page.click("#btn-add");
await page.waitForSelector("#add-menu:not([hidden])");
await page.click("#btn-add-group");
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 2, undefined, { timeout: 3000 });
await waitTime(150);

const group17 = await page.evaluate(() => {
  const row = document.querySelector('.entity-row[data-group="true"]');
  if (!row) return null;
  const eng = window.__bloodstone.engine;
  const idx = Number(row.dataset.index);
  const e = eng.entityRead(idx);
  return {
    idx,
    active: e[0],
    hasMesh: e[33],
    parent: Math.round(e[34]),
    parentField: !!document.getElementById("insp-parent"),
    materialField: !!document.getElementById("insp-material"),
    groupNote: Array.from(document.querySelectorAll(".insp-title")).some((t) => t.textContent === "Group"),
  };
});
check(
  "17a. Group を追加するとメッシュなしのルートノードになり、インスペクタに親選択と Group 注記が出る",
  !!group17 && group17.active === 1 && group17.hasMesh === 0 && group17.parent === -1 &&
    group17.parentField && !group17.materialField && group17.groupNote,
  group17,
);

await page.click("#btn-add");
await page.waitForSelector("#add-menu:not([hidden])");
await page.click("#btn-add-sphere");
await page.waitForFunction(() => document.querySelectorAll(".entity-row").length === 3, undefined, { timeout: 3000 });
await page.waitForSelector("#insp-parent");
const sphereIdx = await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll(".entity-row"));
  return Number(rows[rows.length - 1].dataset.index);
});
const wmBefore = await page.evaluate((idx) => Array.from(window.__bloodstone.engine.entityWorldMatrix(idx)), sphereIdx);
await page.selectOption("#insp-parent", String(group17.idx));
await waitTime(150);
const parentAfter = await page.evaluate((idx) => window.__bloodstone.engine.entityParent(idx), sphereIdx);
await page.click(`.entity-row[data-index="${group17.idx}"] .entity-name`);
await page.waitForSelector("#insp-pos-x");
await page.focus("#insp-pos-x");
await page.fill("#insp-pos-x", "2");
await page.press("#insp-pos-x", "Tab");
await waitTime(200);
const hierAfter = await page.evaluate((idx) => {
  const eng = window.__bloodstone.engine;
  const row = document.querySelector(`.entity-row[data-index="${idx}"]`);
  return {
    parent: eng.entityParent(idx),
    world: Array.from(eng.entityWorldMatrix(idx)),
    groupWorld: Array.from(eng.entityWorldMatrix(Number(document.querySelector('.entity-row[data-group="true"]').dataset.index))),
    indent: row ? row.style.paddingLeft : "",
  };
}, sphereIdx);
check(
  "17b. 親を設定すると子がグループのワールド変換に追従し、行がインデントされる",
  parentAfter === group17.idx && hierAfter.parent === group17.idx &&
    Math.abs(hierAfter.world[12] - (hierAfter.groupWorld[12] + wmBefore[12])) < 1e-3 &&
    Math.abs(hierAfter.groupWorld[12] - 2) < 1e-3 && hierAfter.indent !== "",
  { parentAfter, hierAfter, wmBefore },
);

await page.click(`.entity-row[data-index="${sphereIdx}"] .entity-name`);
await page.waitForSelector("#insp-parent");
await page.selectOption("#insp-parent", "-1");
await waitTime(150);
const unparented = await page.evaluate((idx) => window.__bloodstone.engine.entityParent(idx), sphereIdx);
check("17c. 親を None に戻すとルートへ戻る", unparented === -1, { unparented });

await page.click("#btn-cam-add-ortho");
await waitTime(200);
const camOrtho = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const active = eng.cameraActive();
  const info = eng.cameraInfo(active);
  return {
    count: eng.cameraCount(),
    active,
    kind: info ? Math.round(info[0]) : -1,
    ortho: info ? info[13] : 0,
    orthoField: !!document.getElementById(`insp-cam-${active}-ortho`),
    matchBtn: !!document.getElementById(`btn-cam-match-${active}`),
    useOrbit: !!document.getElementById("btn-cam-use-0"),
  };
});
await page.focus(`#insp-cam-${camOrtho.active}-ortho`);
await page.fill(`#insp-cam-${camOrtho.active}-ortho`, "8");
await page.press(`#insp-cam-${camOrtho.active}-ortho`, "Tab");
await waitTime(200);
const orthoAfter = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const info = eng.cameraInfo(eng.cameraActive());
  return info ? info[13] : 0;
});
await page.click("#btn-cam-use-0");
await waitTime(150);
const backOrbit = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const info = eng.cameraInfo(eng.cameraActive());
  return { active: eng.cameraActive(), kind: info ? Math.round(info[0]) : -1 };
});
await page.click("#btn-cam-add-persp");
await waitTime(200);
const camPersp = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const active = eng.cameraActive();
  const info = eng.cameraInfo(active);
  return {
    count: eng.cameraCount(),
    active,
    kind: info ? Math.round(info[0]) : -1,
    fovField: !!document.getElementById(`insp-cam-${active}-fov`),
    fov: info ? info[10] : 0,
  };
});
await page.click("#btn-cam-use-0");
await waitTime(150);
const camFinal = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  return {
    active: eng.cameraActive(),
    count: eng.cameraCount(),
    orbit: eng.cameraRead()[10] ?? null,
    kind: Math.round(eng.cameraInfo(eng.cameraActive())[0]),
  };
});
check(
  "17d. 正射カメラを追加して高さを変更し、透視カメラを追加して orbit カメラへ戻せる",
  camOrtho.count === 2 && camOrtho.kind === 2 && camOrtho.orthoField && camOrtho.matchBtn && camOrtho.useOrbit &&
    Math.abs(orthoAfter - 8) < 1e-3 && backOrbit.active === 0 && backOrbit.kind === 0 &&
    camPersp.count === 3 && camPersp.kind === 1 && camPersp.fovField && camPersp.fov > 0.5 && camPersp.fov < 1.2 &&
    camFinal.active === 0 && camFinal.count === 3 && camFinal.kind === 0,
  { camOrtho, orthoAfter, backOrbit, camPersp, camFinal },
);

await page.click("#btn-light-add-spot");
await waitTime(200);
await page.click("#btn-light-add-hemi");
await waitTime(200);
const lightsAfterAdd = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const out = [];
  for (let i = 0; i < eng.lightCount(); i++) {
    const l = eng.lightRead(i);
    if (l) {
      out.push({
        i,
        kind: Math.round(l[0]),
        intensity: l[7],
        range: l[8],
        shadow: l[9],
        color: [l[4], l[5], l[6]],
        ground: [l[11], l[12], l[13]],
        inner: l[14],
        outer: l[15],
      });
    }
  }
  return out;
});
const spotLight = lightsAfterAdd.find((l) => l.kind === 2);
const hemiLight = lightsAfterAdd.find((l) => l.kind === 3);
check(
  "17e. スポットと半球ライトを追加できる",
  !!spotLight && !!hemiLight && spotLight.range > 0 && spotLight.inner >= spotLight.outer && spotLight.outer > 0 &&
    hemiLight.color[2] > hemiLight.ground[2],
  { lightsAfterAdd },
);

let spotEdit = null;
let hemiRemoved = null;
if (spotLight && hemiLight) {
  await page.waitForSelector(`#insp-light-${spotLight.i}-shadow`);
  await page.focus(`#insp-light-${spotLight.i}-intensity`);
  await page.fill(`#insp-light-${spotLight.i}-intensity`, "40");
  await page.press(`#insp-light-${spotLight.i}-intensity`, "Tab");
  await waitTime(200);
  await page.click(`#insp-light-${spotLight.i}-shadow`);
  await waitTime(200);
  spotEdit = await page.evaluate((i) => {
    const l = window.__bloodstone.engine.lightRead(i);
    return l ? { intensity: l[7], shadow: l[9] } : null;
  }, spotLight.i);
  await page.click(`#btn-light-remove-${hemiLight.i}`);
  await waitTime(200);
  hemiRemoved = await page.evaluate((i) => window.__bloodstone.engine.lightRead(i) === null, hemiLight.i);
}
check(
  "17f. スポットの強度・影を編集でき、半球ライトを削除できる",
  !!spotEdit && Math.abs(spotEdit.intensity - 40) < 1e-3 && spotEdit.shadow === 1 && hemiRemoved === true,
  { spotEdit, hemiRemoved },
);

await page.screenshot({ path: `${OUT}/e2e-17-m1-ui.png` });
const errs17 = (await state()).errors;
check("17g. M1 エディタ操作後もコンソールエラー 0", errs17.length === 0, errs17);

// ---- 18. M2: マテリアル v2 UI（アルファ / マップ / UV）とテクスチャ ----

await page.waitForSelector(".entity-row");
const clickRow = (i) =>
  page.evaluate((idx) => {
    const list = document.querySelector(".entity-list");
    if (list) list.scrollTop = 0;
    const row = document.querySelector(`.entity-row[data-index="${idx}"] .entity-name`);
    if (!row) return false;
    row.click();
    return true;
  }, i);
const sel18 = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const list = document.querySelector(".entity-list");
  if (list) list.scrollTop = 0;
  for (let i = 0; i < eng.entityCount(); i++) {
    const e = eng.entityRead(i);
    if (e && e[0] === 1 && e[1] >= 0 && e[2] >= 0) {
      const row = document.querySelector(`.entity-row[data-index="${i}"] .entity-name`);
      if (row) {
        row.click();
        return i;
      }
    }
  }
  return -1;
});
await page.waitForSelector("#insp-alpha-mode");
const texId = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const tid = eng.textureCreate(32, 32, true);
  const px = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = 210;
    px[i + 1] = 90;
    px[i + 2] = 90;
    px[i + 3] = 255;
  }
  eng.textureUpload(tid, 0, px);
  return tid;
});
await page.evaluate((sel) => {
  const list = document.querySelector(".entity-list");
  if (list) list.scrollTop = 0;
  const rows = document.querySelectorAll(".entity-row .entity-name");
  for (const r of rows) {
    const row = r.closest(".entity-row");
    if (row && Number(row.dataset.index) !== sel) { r.click(); return; }
  }
}, sel18);
await waitTime(150);
await clickRow(sel18);
await page.waitForSelector("#insp-map-albedo");
const setSelect = async (id, value) => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await page.evaluate(([i, v]) => {
      const el = document.getElementById(i);
      if (!el) return false;
      el.value = String(v);
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, [id.slice(1), value]);
    if (res) return;
    await clickRow(sel18);
    await waitTime(200);
  }
  throw new Error(`select ${id} not found`);
};
const albedoOpts = await page.evaluate(() =>
  Array.from(document.querySelectorAll("#insp-map-albedo option")).map((o) => Number(o.value)),
);
await setSelect("#insp-map-albedo", texId);
await waitTime(250);
const matOfSel = () =>
  page.evaluate((sel) => {
    const eng = window.__bloodstone.engine;
    const e = eng.entityRead(sel);
    const m = eng.materialRead(e[2] | 0);
    return { flags: m[15] | 0, albedo: m[16] | 0, cutoff: m[21], normalScale: m[22], uv: [m[24], m[25], m[26], m[27]] };
  }, sel18);
const afterMap = await matOfSel();
check(
  "18a. テクスチャがアルベドマップ選択肢に現れ、割り当てるとフラグと ID が立つ",
  albedoOpts.includes(texId) && afterMap.albedo === texId && (afterMap.flags & 16) !== 0,
  { albedoOpts, texId, afterMap },
);

await setSelect("#insp-alpha-mode", 2);
await waitTime(300);
const blendState = await page.evaluate((sel) => ({
  mat: (() => {
    const eng = window.__bloodstone.engine;
    return eng.materialRead(eng.entityRead(sel)[2] | 0)[15] | 0;
  })(),
  draws: { ...window.__bloodstone.renderer.lastDraws },
}), sel18);
await setSelect("#insp-alpha-mode", 1);
await waitTime(250);
await page.waitForSelector("#insp-alpha-cutoff");
await page.focus("#insp-alpha-cutoff");
await page.fill("#insp-alpha-cutoff", "0.3");
await page.press("#insp-alpha-cutoff", "Tab");
await waitTime(250);
const maskState = await matOfSel();
check(
  "18b. Blend で透明パスに回り、Mask でカットオフ欄が出て編集できる",
  (blendState.mat & 2) !== 0 && blendState.draws.transparentDraws > 0 &&
    (maskState.flags & 1) !== 0 && (maskState.flags & 2) === 0 && Math.abs(maskState.cutoff - 0.3) < 1e-3,
  { blendState, maskState },
);

const setCheck = async (id, on) => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await page.evaluate(([i, v]) => {
      const el = document.getElementById(i);
      if (!el) return false;
      el.checked = v;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, [id.slice(1), on]);
    if (res) return;
    await clickRow(sel18);
    await waitTime(200);
  }
  throw new Error(`checkbox ${id} not found`);
};
await setCheck("#insp-double-sided", false);
await setCheck("#insp-vertex-colors", true);
await waitTime(250);
await page.focus("#insp-normal-scale");
await page.fill("#insp-normal-scale", "1.5");
await page.press("#insp-normal-scale", "Tab");
await waitTime(250);
const toggles = await matOfSel();
await setSelect("#insp-alpha-mode", 0);
await waitTime(250);
const opaqueAgain = await page.evaluate((sel) => ({
  flags: (() => {
    const eng = window.__bloodstone.engine;
    return eng.materialRead(eng.entityRead(sel)[2] | 0)[15] | 0;
  })(),
  draws: { ...window.__bloodstone.renderer.lastDraws },
}), sel18);
check(
  "18c. 両面 / 頂点カラー / 法線スケールを編集でき、Opaque に戻すと透明パスが消える",
  (toggles.flags & 4) !== 0 && (toggles.flags & 8) !== 0 && Math.abs(toggles.normalScale - 1.5) < 1e-3 &&
    (opaqueAgain.flags & 3) === 0 && opaqueAgain.draws.transparentDraws === 0,
  { toggles, opaqueAgain },
);

await page.screenshot({ path: `${OUT}/e2e-18-m2-ui.png` });
const errs18 = (await state()).errors;
check("18d. M2 エディタ操作後もコンソールエラー 0", errs18.length === 0, errs18);

// ---- 19. M3: インスタンシング / LOD / スプライト / ポイント / パーティクル / ポスト ----

await page.goto(`${BASE}/web/?mode=plain&w=800&h=600&steps=0`);
await waitReady();
const m3ui = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  eng.sceneClear();
  eng.sceneDefault();
  const mesh = eng.meshAddPrimitive(2, 0, 0, "e2e-inst");
  const mat = eng.materialFind("default");
  const ins = eng.instancerAdd(mesh, mat, 512);
  for (let i = 0; i < 512; i++) {
    const gx = (i % 24) - 11.5;
    const gz = Math.floor(i / 24) - 10.5;
    const m = new Float32Array(16);
    m[0] = 0.3; m[5] = 0.3; m[10] = 0.3; m[15] = 1;
    m[12] = gx * 0.9; m[13] = 0.4; m[14] = gz * 0.9;
    eng.instancerSetMatrix(ins, i, m);
  }
  eng.instancerSetFlags(ins, 0xFFFF, true);
  const tex = eng.textureCreate(32, 32, true);
  eng.textureUpload(tex, 0, new Uint8Array(32 * 32 * 4).fill(220));
  eng.spriteAdd([0, 2.5, 0], 1.0, 0.3, [1, 0.6, 0.2, 0.8], tex);
  for (let i = 0; i < 100; i++) eng.pointAdd([(i % 10) - 4.5, 1.6, Math.floor(i / 10) - 5], 0.15, [1, 0.9, 0.4, 0.9]);
  eng.particleSeed(42);
  eng.particleSetSim([0, -3, 0], 0.5);
  eng.particleEmit(200, [0, 3, 0], 1, 2, 2, 0.12, [1, 0.5, 0.2, 1]);
  const lod = eng.lodAdd();
  eng.lodSetLevel(lod, 0, mesh, 0);
  const far = eng.meshAddPrimitive(1, 0, 0, "e2e-far");
  eng.lodSetLevel(lod, 1, far, 25);
  const ent = eng.entityAdd(mesh, mat);
  eng.entitySetTransform(ent, new Float32Array([0, 0.6, 0, 0, 0, 0, 1, 1, 1, 1]));
  eng.entitySetLod(ent, lod);
  eng.setPaused(true);
  for (let i = 0; i < 5; i++) renderer.render(-1);
  const m0 = new Float32Array(16);
  m0[0] = 0.3; m0[5] = 0.3; m0[10] = 0.3; m0[15] = 1; m0[12] = -10.35; m0[13] = 0.4; m0[14] = -9.45;
  eng.instancerSetMatrix(ins, 0, m0);
  renderer.render(-1);
  const noPost = { ...renderer.lastDraws };
  const frame = eng.buildFrameView(800, 600, false);
  const batchCount = frame[105] | 0;
  const batchInstances = frame[107] | 0;
  eng.postAdd(0, 0, [1.0, 2.2, 1, 0, 0, 0]);
  renderer.render(-1);
  const withPost = { ...renderer.lastDraws };
  const pc = eng.cameraAdd(1, 0xFFFF);
  eng.cameraSetTransform(pc, 0, 0.6, 60, 0, 0.6, 0, 0.8, 0.1, 200, 16);
  eng.cameraSetActive(pc);
  renderer.render(-1);
  const f2 = eng.buildFrameView(800, 600, false);
  let lodMesh = -1;
  const ib = f2[100] | 0;
  for (let i = 0; i < f2[101]; i++) {
    const o = ib + i * 32;
    if (f2[o + 16] === mat && (f2[o + 17] === mesh || f2[o + 17] === far)) lodMesh = f2[o + 17];
  }
  return { noPost, withPost, batchCount, batchInstances, lodMesh, far, particles: eng.particleCount(), glError: renderer.gl.getError() };
});
check(
  "19a. 512 インスタンスが 1 ドロー（影も 1）で描画される",
  m3ui.batchCount === 1 && m3ui.batchInstances === 512 && m3ui.noPost.opaqueDraws === 3 && m3ui.noPost.shadowDraws === 2,
  m3ui,
);
check(
  "19b. スプライト / ポイント / パーティクルが透明パスに統合される",
  m3ui.noPost.transparentDraws >= 2 && m3ui.particles > 0 && m3ui.glError === 0,
  m3ui,
);
check(
  "19c. LOD がカメラ距離で切り替わり、ポスト有効でも描画が破綻しない",
  m3ui.lodMesh === m3ui.far && m3ui.withPost.sceneDraws >= 3 && m3ui.withPost.skyDraws === 1,
  m3ui,
);
await page.screenshot({ path: `${OUT}/e2e-19-m3.png` });
const errs19 = (await state()).errors;
check("19d. M3 操作後もコンソールエラー 0", errs19.length === 0, errs19);


// ---- 20. M4: アニメーション / スキニング / モーフ ----

await page.goto(`${BASE}/web/?mode=plain&w=800&h=600&steps=0`);
await waitReady();
const m4ui = await page.evaluate(async () => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  const res = await fetch("/tests/fixtures/out/parity_m4.bscene");
  const bytes = new Uint8Array(await res.arrayBuffer());
  const rc = eng.sceneLoad(bytes);
  for (let i = 0; i < 3; i++) renderer.render(-1);
  const frame = eng.buildFrameView(800, 600, false);
  const ib = frame[100] | 0;
  let skinWord = 0, morphWord = 0, entWord = -1;
  for (let i = 0; i < frame[101]; i++) {
    const o = ib + i * 32;
    if (frame[o + 21] > 0) skinWord = frame[o + 21];
    if (frame[o + 23] > 0) morphWord = frame[o + 23];
    if (frame[o + 22] >= 0) entWord = frame[o + 22];
  }
  const drawsStatic = { ...renderer.lastDraws };
  renderer.render(-1);
  const cachedShadow = renderer.lastDraws.shadowDraws;
  const pl = 0;
  eng.animPause(pl, 0);
  eng.animSetTime(pl, 0);
  const freshShadows = [];
  for (let i = 0; i < 6; i++) {
    eng.animUpdate(1 / 30);
    renderer.render(-1);
    freshShadows.push(renderer.lastDraws.shadowDraws);
  }
  eng.animPause(pl, 1);
  const trs = eng.entityRead(1);
  renderer.render(-1);
  return {
    rc,
    skins: eng.skinCount(),
    morphs: eng.morphCount(),
    clips: eng.animClipCount(),
    skinWord,
    morphWord,
    entWord,
    cachedShadow,
    freshShadows,
    jointY: trs[9],
    glError: renderer.gl.getError(),
  };
});
check(
  "20a. parity_m4 シーンがスキン / モーフ / クリップ付きで読み込まれる",
  m4ui.rc > 0 && m4ui.skins === 1 && m4ui.morphs === 1 && m4ui.clips === 1 &&
    m4ui.skinWord === 1 && m4ui.morphWord >= 1 && m4ui.entWord >= 0,
  m4ui,
);
check(
  "20b. 静止時は影キャッシュがヒットし、アニメーション中は毎フレーム影が更新される",
  m4ui.cachedShadow === 0 && m4ui.freshShadows.every((d) => d >= 1) && m4ui.jointY > 1.2,
  m4ui,
);
await page.screenshot({ path: `${OUT}/e2e-20-m4.png` });
const errs20 = (await state()).errors;
check("20c. M4 描画後もコンソールエラー / GL エラー 0", errs20.length === 0 && m4ui.glError === 0, { errs20, glError: m4ui.glError });


// ---- 21. M5: ポインターロック / WASD フライ ----

await page.goto(`${BASE}/web/?mode=showcase&w=800&h=600`);
await waitReady();
await page.keyboard.press("f");
await page.waitForFunction(() => window.__bloodstone.fly && window.__bloodstone.fly.enabled, undefined, { timeout: 5000 });
const fly0 = await page.evaluate(() => ({ ...window.__bloodstone.fly, pos: [...window.__bloodstone.fly.pos] }));
await page.keyboard.down("w");
await new Promise((r) => setTimeout(r, 400));
await page.keyboard.up("w");
const fly1 = await page.evaluate(() => ({ ...window.__bloodstone.fly, pos: [...window.__bloodstone.fly.pos] }));
await page.keyboard.press("Escape");
await page.waitForFunction(() => !window.__bloodstone.fly.enabled, undefined, { timeout: 5000 });
const moved = Math.hypot(fly1.pos[0] - fly0.pos[0], fly1.pos[1] - fly0.pos[1], fly1.pos[2] - fly0.pos[2]);
check(
  "21a. F でフライ有効・W で移動・Esc で復帰",
  fly0.enabled === true && moved > 0.05 && fly1.camera >= 0,
  { fly0, fly1, moved },
);
const errs21 = (await state()).errors;
check("21b. フライ操作後もコンソールエラー 0", errs21.length === 0, errs21);

// ---- 22. M5: .gltf 外部バッファ / サンプラー / UV transform ----

const m5ui = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const renderer = window.__bloodstone.renderer;
  eng.sceneClear();
  eng.sceneDefault();
  const tex = eng.textureCreate(8, 8, true);
  eng.textureUpload(tex, 0, new Uint8Array(8 * 8 * 4).fill(210));
  const pos = new Float32Array([-1, 0.02, -1, 1, 0.02, -1, -1, 0.02, 1, 1, 0.02, 1]);
  const idx = new Uint16Array([0, 1, 2, 1, 3, 2]);
  const bin = new Uint8Array(64);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), 48);
  const json = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { offset: [0.25, 0.5], scale: [2, 3] } } } } }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ wrapS: 33071, wrapT: 33648, magFilter: 9728, minFilter: 9728 }],
    images: [{ uri: "data:image/png;base64," }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 12 },
    ],
    buffers: [{ byteLength: 64, uri: "data:application/octet-stream;base64," + btoa(String.fromCharCode(...bin)) }],
  };
  const rc = eng.gltfImportExt(new TextEncoder().encode(JSON.stringify(json)), new Uint8Array(0), [], [], [tex]);
  renderer.render(-1);
  const spec = eng.materialRead(eng.materialCount() - 1);
  const sp = eng.textureSamplerInfo(tex);
  return { rc, off: spec ? spec[24] : null, scale: spec ? spec[26] : null, sp, glError: renderer.gl.getError() };
});
check(
  "22a. .gltf data URI 取込・UV transform・サンプラーがエンジンへ反映",
  m5ui.rc > 0 && Math.abs(m5ui.off - 0.25) < 1e-6 && Math.abs(m5ui.scale - 2) < 1e-6 &&
    m5ui.sp && m5ui.sp[0] === 1 && m5ui.sp[1] === 2 && m5ui.sp[2] === 0 && m5ui.glError === 0,
  m5ui,
);
await page.screenshot({ path: `${OUT}/e2e-22-m5.png` });
const errs22 = (await state()).errors;
check("22b. M5 取込後もコンソールエラー 0", errs22.length === 0, errs22);


// ---- 23. M6-UX: ギズモ / undo・redo / オイラー次数 / サンプラー UI ----

await page.goto(`${BASE}/web/?mode=editor`);
await waitReady();
await page.waitForSelector(".entity-row");
await page.click("#btn-add");
await page.waitForSelector("#add-menu:not([hidden])");
await page.click("#btn-add-sphere");
await waitTime(200);
const name23 = await page.evaluate(() => {
  const names = document.querySelectorAll(".entity-name");
  return names[names.length - 1].textContent;
});
await page.click(`.entity-name:text-is("${name23}")`);
await waitTime(150);
const sel23 = await page.evaluate(() => window.__bloodstone.state.selected);
const g23 = await page.evaluate((sel) => {
  const eng = window.__bloodstone.engine;
  const r = window.__bloodstone.renderer;
  const rect = document.getElementById("view").getBoundingClientRect();
  const e = eng.entityRead(sel);
  const o = [e[8], e[9], e[10]];
  const vp = r._lastVP;
  const proj = (p) => {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    return [rect.x + (x / w + 1) / 2 * rect.width, rect.y + (1 - y / w) / 2 * rect.height];
  };
  const L = 1.5;
  return { rect: { x: rect.x, y: rect.y }, o, p0: proj(o), px: proj([o[0] + L, o[1], o[2]]), py: proj([o[0], o[1] + L, o[2]]), pz: proj([o[0], o[1], o[2] + L]), pos: o, quat: [e[11], e[12], e[13], e[14]], scale: [e[15], e[16], e[17]] };
}, sel23);
// 23a translate: X 軸の中点から軸方向へドラッグ
const mx = (g23.p0[0] + g23.px[0]) / 2, my = (g23.p0[1] + g23.px[1]) / 2;
const dx23 = g23.px[0] - g23.p0[0], dy23 = g23.px[1] - g23.p0[1];
const dl23 = Math.hypot(dx23, dy23) || 1;
await page.mouse.move(mx, my, { label: "gizmo x start" });
await page.mouse.down({ label: "gizmo x down" });
await page.mouse.move(mx + (dx23 / dl23) * 60, my + (dy23 / dl23) * 60, { label: "gizmo x drag" });
await page.mouse.up({ label: "gizmo x up" });
await waitTime(200);
const afterT = await page.evaluate((sel) => {
  const e = window.__bloodstone.engine.entityRead(sel);
  return { pos: [e[8], e[9], e[10]], quat: [e[11], e[12], e[13], e[14]], scale: [e[15], e[16], e[17]] };
}, sel23);
check(
  "23a. ギズモ移動ドラッグで X 軸拘束に変位する",
  Math.abs(afterT.pos[0] - g23.pos[0]) > 0.05 && Math.abs(afterT.pos[1] - g23.pos[1]) < 0.05 && Math.abs(afterT.pos[2] - g23.pos[2]) < 0.05,
  { before: g23.pos, after: afterT.pos },
);
const proj23 = async (sel) => page.evaluate((sel) => {
  const eng = window.__bloodstone.engine;
  const r = window.__bloodstone.renderer;
  const rect = document.getElementById("view").getBoundingClientRect();
  const e = eng.entityRead(sel);
  const o = [e[8], e[9], e[10]];
  const vp = r._lastVP;
  const proj = (p) => {
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    return [rect.x + (x / w + 1) / 2 * rect.width, rect.y + (1 - y / w) / 2 * rect.height];
  };
  const L = 1.5;
  return { p0: proj(o), px: proj([o[0] + L, o[1], o[2]]), pos: o, scale: [e[15], e[16], e[17]] };
}, sel);
// rotate mode
await page.click("#btn-gizmo-rotate");
const gr = await proj23(sel23);
const mxr = (gr.p0[0] + gr.px[0]) / 2, myr = (gr.p0[1] + gr.px[1]) / 2;
const rdx = gr.px[0] - gr.p0[0], rdy = gr.px[1] - gr.p0[1];
const rl = Math.hypot(rdx, rdy) || 1;
await page.mouse.move(mxr, myr, { label: "gizmo rot start" });
await page.mouse.down({ label: "gizmo rot down" });
await page.mouse.move(mxr - (rdy / rl) * 50, myr + (rdx / rl) * 50, { label: "gizmo rot drag" });
await page.mouse.up({ label: "gizmo rot up" });
await waitTime(200);
const afterR = await page.evaluate((sel) => {
  const e = window.__bloodstone.engine.entityRead(sel);
  return [e[11], e[12], e[13], e[14]];
}, sel23);
const quatMoved = Math.max(...afterR.map((v, i) => Math.abs(v - afterT.quat[i]))) > 1e-3;
// scale mode
await page.click("#btn-gizmo-scale");
const gs = await proj23(sel23);
const mxs = (gs.p0[0] + gs.px[0]) / 2, mys = (gs.p0[1] + gs.px[1]) / 2;
const sdx = gs.px[0] - gs.p0[0], sdy = gs.px[1] - gs.p0[1];
const sl = Math.hypot(sdx, sdy) || 1;
await page.mouse.move(mxs, mys, { label: "gizmo scale start" });
await page.mouse.down({ label: "gizmo scale down" });
await page.mouse.move(mxs + (sdx / sl) * 40, mys + (sdy / sl) * 40, { label: "gizmo scale drag" });
await page.mouse.up({ label: "gizmo scale up" });
await waitTime(200);
const afterS = await page.evaluate((sel) => {
  const e = window.__bloodstone.engine.entityRead(sel);
  return [e[15], e[16], e[17]];
}, sel23);
check(
  "23a2. ギズモ回転で quat が、スケールで X 成分が変化する",
  quatMoved && Math.abs(afterS[0] - afterT.scale[0]) > 1e-3 && Math.abs(afterS[1] - afterT.scale[1]) < 1e-6,
  { afterR, afterS, baseScale: afterT.scale },
);
// 23b undo / redo
const posBefore = afterS ? await page.evaluate((sel) => {
  const e = window.__bloodstone.engine.entityRead(sel);
  return e[8];
}, sel23) : 0;
await page.evaluate((v) => {
  const el = document.getElementById("insp-pos-x");
  el.value = String(v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, posBefore + 1);
await waitTime(250);
const posEdited = await page.evaluate((sel) => window.__bloodstone.engine.entityRead(sel)[8], sel23);
await page.keyboard.press("Control+z");
await waitTime(250);
const posUndone = await page.evaluate((sel) => window.__bloodstone.engine.entityRead(sel)[8], sel23);
await page.keyboard.press("Control+Shift+z");
await waitTime(250);
const posRedone = await page.evaluate((sel) => window.__bloodstone.engine.entityRead(sel)[8], sel23);
check(
  "23b. Ctrl+Z で編集が戻り Ctrl+Shift+Z で再適用される",
  Math.abs(posEdited - (posBefore + 1)) < 1e-3 && Math.abs(posUndone - posBefore) < 1e-3 && Math.abs(posRedone - (posBefore + 1)) < 1e-3,
  { posBefore, posEdited, posUndone, posRedone },
);
// 23c euler order (undo/redo で選択が外れるため再選択)
await page.click(`.entity-name:text-is("${name23}")`);
await waitTime(200);
const q23c0 = await page.evaluate((sel) => {
  const e = window.__bloodstone.engine.entityRead(sel);
  return [e[11], e[12], e[13], e[14]];
}, sel23);
await page.evaluate(() => {
  for (const [a, v] of [["x", 20], ["y", 30], ["z", 40]]) {
    const el = document.getElementById(`insp-rot-${a}`);
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
});
await waitTime(250);
const eulerInputs0 = await page.evaluate(() => ["x", "y", "z"].map((a) => document.getElementById(`insp-rot-${a}`).value));
await page.selectOption("#insp-rot-order", "ZYX");
await waitTime(250);
const q23c1 = await page.evaluate((sel) => {
  const e = window.__bloodstone.engine.entityRead(sel);
  return [e[11], e[12], e[13], e[14]];
}, sel23);
const eulerInputs1 = await page.evaluate(() => ["x", "y", "z"].map((a) => document.getElementById(`insp-rot-${a}`).value));
check(
  "23c. オイラー次数切替で表示角は維持され quat が再解釈される",
  JSON.stringify(eulerInputs0) === JSON.stringify(eulerInputs1) && Math.max(...q23c1.map((v, i) => Math.abs(v - q23c0[i]))) > 1e-3,
  { eulerInputs0, eulerInputs1, q23c0, q23c1 },
);
// 23d sampler UI
const samp23 = await page.evaluate((sel) => {
  const eng = window.__bloodstone.engine;
  const tid = eng.textureCreate(4, 4, true);
  eng.textureUpload(tid, 0, new Uint8Array(64).fill(200));
  const spec = Float32Array.from(eng.materialRead(eng.entityRead(sel)[2] | 0));
  spec[16] = tid;
  spec[15] = (spec[15] | 0) | 16;
  const mid = eng.materialAdd(spec, "samp23");
  eng.entitySetMaterial(sel, mid);
  return { tid, mid };
}, sel23);
await waitTime(300);
await page.evaluate(() => document.querySelector(".entity-row .entity-name").click());
await waitTime(150);
await page.click(`.entity-name:text-is("${name23}")`);
await waitTime(200);
const hasSamplerUi = await page.evaluate(() => !!document.querySelector('select[aria-label="Sampler Wrap S"]'));
if (hasSamplerUi) {
  await page.selectOption('select[aria-label="Sampler Wrap S"]', "1");
  await waitTime(200);
}
const sp23 = await page.evaluate((tid) => Array.from(window.__bloodstone.engine.textureSamplerInfo(tid)), samp23.tid);
check(
  "23d. サンプラー UI が表示され Wrap S 変更がエンジンへ反映される",
  hasSamplerUi && sp23[0] === 1,
  { hasSamplerUi, sp23 },
);
await page.screenshot({ path: `${OUT}/e2e-23-ux.png` });
const errs23 = (await state()).errors;
check("23e. UX 操作後もコンソールエラー 0", errs23.length === 0, errs23);

// ---- 24. M12c: 名前付きシーン枠（マルチシーン編集） ----

await page.goto(`${BASE}/web/?mode=editor`);
await waitReady();
await page.waitForSelector(".entity-row");
await page.evaluate(() => localStorage.removeItem("bloodstone.sceneSlots.v1"));
const s24a = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  eng.sceneClear();
  eng.sceneDefault();
  const mesh = eng.meshAddPrimitive(2, 0, 0, "s24");
  const mat = eng.materialAdd(new Float32Array(64), "s24m");
  eng.entityAdd(mesh, mat);
  return { entities: eng.entityCount(), hasBtn: !!document.getElementById("btn-scenes") };
});
check("24a. シーン枠 UI が表示される", s24a.hasBtn && s24a.entities >= 2, s24a);
await page.click("#btn-scenes");
await page.waitForSelector("#scene-slots-menu:not([hidden])");
await page.fill("#scene-slot-name", "alpha");
await page.click("#scene-slot-capture");
await waitTime(150);
const s24b = await page.evaluate(() => {
  const eng = window.__bloodstone.engine;
  const mesh = eng.meshAddPrimitive(1, 0, 0, "s24b");
  const mat = eng.materialAdd(new Float32Array(64), "s24m2");
  eng.entityAdd(mesh, mat);
  eng.entityAdd(mesh, mat);
  const stored = Object.keys(JSON.parse(localStorage.getItem("bloodstone.sceneSlots.v1") || "{}"));
  return { entities: eng.entityCount(), stored, rowShown: !!document.querySelector('[data-load-slot="alpha"]') };
});
check("24b. Capture が localStorage に保存され一覧に出る", s24b.stored.includes("alpha") && s24b.rowShown && s24b.entities > s24a.entities, s24b);
await page.click('[data-load-slot="alpha"]');
await waitTime(200);
const s24c = await page.evaluate(() => ({
  entities: window.__bloodstone.engine.entityCount(),
  menuClosed: document.getElementById("scene-slots-menu").hidden,
}));
check("24c. Load でCapture 時のシーンに戻る", s24c.entities === s24a.entities && s24c.menuClosed, s24c);
await page.click("#btn-scenes");
await page.waitForSelector("#scene-slots-menu:not([hidden])");
await page.click('[data-del-slot="alpha"]');
const s24d = await page.evaluate(() => ({
  stored: Object.keys(JSON.parse(localStorage.getItem("bloodstone.sceneSlots.v1") || "{}")),
}));
check("24d. Del で枠が削除される", !s24d.stored.includes("alpha"), s24d);
await page.screenshot({ path: `${OUT}/e2e-24-slots.png` });
const errs24 = (await state()).errors;
check("24e. シーン枠操作後もコンソールエラー 0", errs24.length === 0, errs24);

console.log(`e2e: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
