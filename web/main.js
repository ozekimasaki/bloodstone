import { loadEngine, EngineError, BS_OK } from './wasm.js';
import { loadImageDecoder } from './image_decode.js';
import { loadMeshoptDecoder } from './meshopt_decode.js';
import { loadBasisDecoder } from './basis_decode.js';
import { loadDracoDecoder } from './draco_decode.js';
import { Renderer } from './gl.js';
import { icon } from './icons.js';

const params = new URLSearchParams(window.location.search);

function parseMode() {
  const m = params.get('mode');
  if (m === 'plain' || m === 'editor' || m === 'showcase') return m;
  return 'showcase';
}

const MODE = parseMode();
const BACKEND = params.get('backend') === 'webgpu' ? 'webgpu' : 'webgl2';
const BACKEND_LABEL = BACKEND === 'webgpu' ? 'WebGPU' : 'WebGL2';
const VIEW_IDS = { lit: 0, albedo: 1, normal: 2, shadow: 3 };
const VIEW_COUNT = 4;
const STATUS_INTERVAL_MS = 200;

// backend=webgpu selects the WebGPU host (web/wgpu.js); default stays WebGL2.
async function createRenderer(canvas, engine, options) {
  if (BACKEND === 'webgpu') {
    const { Renderer: WgpuRenderer } = await import('./wgpu.js');
    return new WgpuRenderer(canvas, engine, options);
  }
  return new Renderer(canvas, engine, options);
}

const bs = (window.__bloodstone = window.__bloodstone || {});
bs.ready = false;
bs.error = null;
bs.stats = { fps: 0, frameMsAvg: 0, frameMsP95: 0, frames: 0, framesTotal: 0, cpuMsAvg: 0, cpuMsP95: 0, entities: 0, bodies: 0, substeps: 0, backend: BACKEND_LABEL };
bs.state = { paused: false, viewMode: 0, cameraAuto: false, selected: -1 };
bs.fly = { enabled: false, locked: false, yaw: 0, pitch: 0, pos: [0, 0, 0], camera: -1 };

document.body.dataset.mode = MODE;

function errorMessage(err) {
  if (err && typeof err.message === 'string' && err.message.length > 0) return err.message;
  return String(err);
}

function wasmUrl() {
  return new URL('../dist/bloodstone.wasm', import.meta.url).href;
}

async function attachImageDecoder(engine) {
  try {
    const decoder = await loadImageDecoder(new URL('../dist/image_decode.wasm', import.meta.url).href);
    engine.setImageDecoder(decoder);
    const meshopt = await loadMeshoptDecoder(new URL('../dist/meshopt_decode.wasm', import.meta.url).href);
    engine.setMeshoptDecoder(meshopt);
    const basis = await loadBasisDecoder(new URL('../dist/basis_decode.wasm', import.meta.url).href);
    engine.setBasisDecoder(basis);
    const draco = await loadDracoDecoder(new URL('../dist/draco_decode.wasm', import.meta.url).href);
    engine.setDracoDecoder(draco);
  } catch (err) {
    console.warn('Image decoder unavailable; glTF textures will be skipped.', err);
  }
}

function clampIntParam(value, fallback, min, max) {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.trunc(n);
  if (i < min) return min;
  if (i > max) return max;
  return i;
}

function notify(message, kind = 'status', timeoutMs = 4000) {
  const root = document.getElementById('notifications');
  if (!root) return null;
  const el = document.createElement('div');
  el.className = 'notification';
  el.dataset.kind = kind;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const msg = document.createElement('span');
  msg.className = 'notification-msg';
  msg.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'notification-close';
  close.setAttribute('aria-label', 'Close notification');
  close.title = 'Close';
  close.innerHTML = icon('x', 14);
  close.addEventListener('click', () => el.remove());
  el.append(msg, close);
  root.appendChild(el);
  if (kind !== 'error') {
    window.setTimeout(() => el.remove(), timeoutMs);
  }
  return el;
}

// ---- 描画専用モード ----

async function bootPlain() {
  const w = clampIntParam(params.get('w'), 800, 1, 8192);
  const h = clampIntParam(params.get('h'), 600, 1, 8192);
  const steps = clampIntParam(params.get('steps'), 0, 0, 100000);
  const viewName = params.get('view') || 'lit';
  if (!Object.prototype.hasOwnProperty.call(VIEW_IDS, viewName)) {
    throw new Error(`Unsupported display mode (${viewName}).`);
  }
  const view = VIEW_IDS[viewName];
  const sceneUrl = params.get('scene');
  const gltfUrl = params.get('gltf');
  const canvas = document.getElementById('view');
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.width = w;
  canvas.height = h;

  const engine = await loadEngine(wasmUrl());
  await attachImageDecoder(engine);
  if (sceneUrl) {
    const res = await fetch(sceneUrl);
    if (!res.ok) throw new Error(`Failed to load scene (HTTP ${res.status}).`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // .usd/.usda/.usdc route through the JS USD reader (L3); everything else
    // stays on the native bscene path.
    const scenePath = new URL(sceneUrl, window.location.href).pathname;
    let rc;
    if (/\.usda?c?$/i.test(scenePath)) {
      const { createUsdDecoder } = await import('./usd_decode.js');
      engine.setUsdDecoder(createUsdDecoder());
      rc = engine.usdImport(bytes);
    } else if (/\.fbx$/i.test(scenePath)) {
      const { loadFbxDecoder } = await import('./fbx_decode.js');
      const decoder = await loadFbxDecoder(new URL('../dist/fbx_decode.wasm', import.meta.url).href);
      engine.setFbxDecoder(decoder);
      rc = engine.fbxImport(bytes);
    } else if (/\.gl(b|tf)$/i.test(scenePath)) {
      rc = engine.gltfImport(bytes);
    } else {
      rc = engine.sceneLoad(bytes);
    }
    if (rc < 0) throw new EngineError(rc);
  } else if (!gltfUrl) {
    const rc = engine.demoBuild();
    if (rc !== BS_OK) throw new EngineError(rc);
  }
  if (gltfUrl) {
    const res = await fetch(gltfUrl);
    if (!res.ok) throw new Error(`Failed to load glTF (HTTP ${res.status}).`);
    const rc = engine.gltfImport(new Uint8Array(await res.arrayBuffer()));
    if (rc < 0) throw new EngineError(rc);
  }
  engine.setPaused(true);
  for (let i = 0; i < steps; i++) {
    engine.physicsStepOnce();
  }
  engine.setViewport(w, h);
  const rcView = engine.setViewMode(view);
  if (rcView !== BS_OK) throw new EngineError(rcView);

  const renderer = await createRenderer(canvas, engine, { antialias: false, preserveDrawingBuffer: true });
  await renderer.init();
  renderer.render(-1);

  const st = engine.worldState();
  bs.engine = engine;
  bs.renderer = renderer;
  bs.stats = { fps: 0, frameMsAvg: 0, frameMsP95: 0, frames: 0, framesTotal: 0, cpuMsAvg: 0, cpuMsP95: 0, entities: st[13] | 0, bodies: st[15] | 0, substeps: 0, backend: BACKEND_LABEL };
  bs.state = { paused: true, viewMode: view, cameraAuto: st[10] !== 0, selected: -1 };
  bs.ready = true;
  window.__bloodstoneReady = '1';
}

// ---- 通常モード ----

async function importMaterials(engine) {
  let names;
  try {
    const res = await fetch(new URL('../materials/index.json', import.meta.url).href);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    names = Array.isArray(data.materials) ? data.materials : [];
  } catch (err) {
    notify(`Could not load the material list (${errorMessage(err)}).`, 'error');
    return { total: 0, failed: 1 };
  }
  let failed = 0;
  for (const name of names) {
    if (typeof name !== 'string' || name.length === 0) continue;
    try {
      const res = await fetch(new URL(`../materials/${encodeURIComponent(name)}.bmat`, import.meta.url).href);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rc = engine.materialImport(new Uint8Array(await res.arrayBuffer()));
      if (rc < 0) throw new EngineError(rc);
    } catch (err) {
      failed += 1;
      notify(`Could not load material "${name}" (${errorMessage(err)})`, 'error');
    }
  }
  return { total: names.length, failed };
}

async function bootInteractive() {
  const $ = (id) => document.getElementById(id);
  const canvas = $('view');
  const wrap = $('view-wrap');
  const playBtn = $('btn-play');
  const playIcon = $('play-icon');
  const playLabel = $('play-label');
  const stepBtn = $('btn-step');
  const resetBtn = $('btn-reset');
  const autoBtn = $('btn-auto');
  const editorBtn = $('btn-editor');
  const drawerSceneBtn = $('btn-drawer-scene');
  const drawerInspectorBtn = $('btn-drawer-inspector');
  const panelScene = $('panel-scene');
  const panelInspector = $('panel-inspector');
  const viewBtns = Array.from(document.querySelectorAll('.view-btn'));
  const statEls = {
    fps: $('stat-fps-main'),
    p95: $('stat-p95'),
    entities: $('stat-entities'),
    bodies: $('stat-bodies'),
    substeps: $('stat-substeps'),
    run: $('stat-run'),
  };

  stepBtn.innerHTML = icon('step-forward');
  resetBtn.innerHTML = icon('rotate-ccw');
  autoBtn.innerHTML = icon('orbit');
  drawerSceneBtn.innerHTML = `${icon('panel-left')}<span class="drawer-label">Scene</span>`;
  drawerInspectorBtn.innerHTML = `${icon('panel-right')}<span class="drawer-label">Inspector</span>`;
  $('btn-new').innerHTML = `${icon('file-plus')}<span>New</span>`;
  $('btn-load').innerHTML = `${icon('upload')}<span>Load</span>`;
  $('btn-save').innerHTML = `${icon('save')}<span>Save</span>`;

  const engine = await loadEngine(wasmUrl());
  await attachImageDecoder(engine);
  const rcDemo = engine.demoBuild();
  if (rcDemo !== BS_OK) throw new EngineError(rcDemo);

  const renderer = await createRenderer(canvas, engine, { antialias: true, preserveDrawingBuffer: false });
  await renderer.init();

  let selection = -1;
  let editorHandle = null;
  let editorLoading = null;
  let contextLost = false;
  let rafId = 0;
  let lastFrameTime = 0;
  let lastStatusAt = 0;
  let announcedReady = false;

  const frameRing = new Float32Array(300);
  let totalFrames = 0;
  const cpuRing = new Float32Array(300);
  let ringCount = 0;
  let ringPos = 0;
  const statsScratch = new Array(300).fill(Infinity);
  const compareNumeric = (a, b) => a - b;

  function currentMode() {
    return document.body.dataset.mode;
  }

  // ---- ワールド状態の UI 反映 ----

  let uiPaused = null;
  let uiAuto = null;
  let uiView = -1;
  const uiText = { fps: '', p95: '', entities: '', bodies: '', substeps: '', run: '' };

  function setStat(el, key, text) {
    if (uiText[key] === text) return;
    uiText[key] = text;
    el.textContent = text;
  }

  function applyWorldState(st) {
    const paused = st[0] !== 0;
    const auto = st[10] !== 0;
    const view = st[8] | 0;
    bs.state.paused = paused;
    bs.state.cameraAuto = auto;
    bs.state.viewMode = view;
    bs.state.selected = selection;
    if (paused !== uiPaused) {
      uiPaused = paused;
      playIcon.innerHTML = icon(paused ? 'play' : 'pause');
      playLabel.textContent = paused ? 'Paused' : 'Running';
      playBtn.setAttribute('aria-label', paused ? 'Paused (press to play)' : 'Running (press to pause)');
      playBtn.title = paused ? 'Play (Space)' : 'Pause (Space)';
    }
    if (auto !== uiAuto) {
      uiAuto = auto;
      autoBtn.setAttribute('aria-pressed', auto ? 'true' : 'false');
    }
    if (view !== uiView) {
      uiView = view;
      for (const b of viewBtns) {
        b.setAttribute('aria-pressed', Number(b.dataset.view) === view ? 'true' : 'false');
      }
    }
  }

  function updateStatusBar(substeps, st) {
    setStat(statEls.fps, 'fps', `${bs.stats.fps} fps`);
    setStat(statEls.p95, 'p95', bs.stats.frames > 0 ? ` · p95 ${bs.stats.frameMsP95} ms` : '');
    setStat(statEls.entities, 'entities', `Entities ${st[13] | 0}`);
    setStat(statEls.bodies, 'bodies', `Bodies ${st[15] | 0}`);
    setStat(statEls.substeps, 'substeps', `Substeps ${substeps}`);
    setStat(statEls.run, 'run', (st[0] | 0) !== 0 ? 'Paused' : 'Running');
  }

  // ---- 操作 ----

  function togglePlay() {
    const paused = engine.worldState()[0] !== 0;
    engine.setPaused(!paused);
    applyWorldState(engine.worldState());
  }

  function stepOnce() {
    engine.physicsStepOnce();
  }

  function resetPhysics() {
    engine.physicsReset();
    applyWorldState(engine.worldState());
  }

  function toggleAuto() {
    const auto = engine.worldState()[10] !== 0;
    engine.cameraSetAuto(!auto);
    applyWorldState(engine.worldState());
  }

  function setViewMode(mode) {
    if (!Number.isInteger(mode) || mode < 0 || mode >= VIEW_COUNT) return;
    engine.setViewMode(mode);
    applyWorldState(engine.worldState());
  }

  function setSelection(index, source = 'api') {
    let next = -1;
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      const e = engine.entityRead(index);
      if (e && e[0] === 1) next = index;
    }
    if (next === selection) return;
    selection = next;
    bs.state.selected = selection;
    if (editorHandle && typeof editorHandle.onSelectionChanged === 'function') {
      editorHandle.onSelectionChanged(selection, source);
    }
  }

  // ---- モード切替 ----

  function updateUrlMode(m) {
    const url = new URL(window.location.href);
    if (m === 'showcase') url.searchParams.delete('mode');
    else url.searchParams.set('mode', m);
    try {
      window.history.replaceState(null, '', url.toString());
    } catch (err) {
      // file:// など履歴を書き換えられない環境では無視する
    }
  }

  function setBodyMode(m) {
    document.body.dataset.mode = m;
    editorBtn.setAttribute('aria-pressed', m === 'editor' ? 'true' : 'false');
    updateUrlMode(m);
    if (m === 'showcase') closeDrawers();
    if (editorHandle && typeof editorHandle.onModeChanged === 'function') {
      editorHandle.onModeChanged(m);
    }
  }

  function closeDrawers() {
    panelScene.classList.remove('open');
    panelInspector.classList.remove('open');
    drawerSceneBtn.setAttribute('aria-expanded', 'false');
    drawerInspectorBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleDrawer(which) {
    const panel = which === 'scene' ? panelScene : panelInspector;
    const btn = which === 'scene' ? drawerSceneBtn : drawerInspectorBtn;
    const willOpen = !panel.classList.contains('open');
    closeDrawers();
    if (willOpen) {
      panel.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  async function enterEditor() {
    if (editorHandle) {
      setBodyMode('editor');
      return true;
    }
    if (editorLoading) return editorLoading;
    setBodyMode('editor');
    editorLoading = (async () => {
      try {
        const mod = await import('./editor.js');
        editorHandle = mod.initEditor(app);
        if (typeof editorHandle.onModeChanged === 'function') editorHandle.onModeChanged('editor');
        return true;
      } catch (err) {
        console.error(err);
        setBodyMode('showcase');
        notify(`Could not load the editor (${errorMessage(err)}).`, 'error');
        return false;
      } finally {
        editorLoading = null;
      }
    })();
    return editorLoading;
  }

  function leaveEditor() {
    setBodyMode('showcase');
  }

  const app = {
    engine,
    renderer,
    canvas,
    params,
    notify,
    get mode() { return currentMode(); },
    get selection() { return selection; },
    get gizmoMode() { return gizmoMode; },
    setGizmoMode(m) { gizmoMode = m; },
    setSelection,
    getEditor: () => editorHandle,
    enterEditor,
    leaveEditor,
    togglePlay,
    stepOnce,
    resetPhysics,
    toggleAuto,
    setViewMode,
    resize,
    requestRender() {},
  };

  bs.engine = engine;
  bs.renderer = renderer;
  bs.app = app;

  // ---- ボタン ----

  playBtn.addEventListener('click', togglePlay);
  stepBtn.addEventListener('click', stepOnce);
  resetBtn.addEventListener('click', resetPhysics);
  autoBtn.addEventListener('click', toggleAuto);
  for (const b of viewBtns) {
    b.addEventListener('click', () => setViewMode(Number(b.dataset.view)));
  }
  editorBtn.addEventListener('click', () => {
    if (currentMode() === 'editor') leaveEditor();
    else enterEditor();
  });
  drawerSceneBtn.addEventListener('click', () => toggleDrawer('scene'));
  drawerInspectorBtn.addEventListener('click', () => toggleDrawer('inspector'));

  document.addEventListener('pointerdown', (e) => {
    if (currentMode() !== 'editor') return;
    const t = e.target;
    if (t instanceof Element && (t.closest('.panel') || t.closest('.drawer-btn'))) return;
    closeDrawers();
  }, true);

  // ---- 3D ビューの入力 ----

  const pointers = new Map();
  let mouseDrag = null;
  let twoFinger = null;

  function measureTouches() {
    const it = pointers.values();
    const a = it.next().value;
    const b = it.next().value;
    return {
      cx: (a.x + b.x) * 0.5,
      cy: (a.y + b.y) * 0.5,
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }

  function handleCanvasClick(e) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    const hit = engine.pick(nx, ny);
    setSelection(hit >= 0 ? hit : -1, 'pick');
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());


  // ---- ギズモ（エディタ: 移動 / 回転 / スケール、軸拘束ドラッグ） ----
  let gizmoMode = 'translate';
  let gizmoDrag = null;
  const GIZMO_COLORS = [[0.9, 0.25, 0.25], [0.3, 0.8, 0.3], [0.3, 0.5, 0.95]];
  const GIZMO_AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm3 = (a) => { const l = len3(a); return l > 1e-9 ? scale3(a, 1 / l) : [0, 0, 0]; };
  function mulQuat(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
  }
  function gizmoActive() { return currentMode() === 'editor' && selection >= 0 && !fly.enabled; }
  function gizmoLen(o) {
    const ci = engine.cameraInfo(engine.cameraActive());
    if (!ci) return 1;
    return Math.max(0.5, len3(sub3([ci[4], ci[5], ci[6]], o)) * 0.12);
  }
  function projectPoint(p, w, h) {
    const vp = renderer._lastVP;
    if (!vp) return null;
    const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
    const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
    const zz = vp[2] * p[0] + vp[6] * p[1] + vp[10] * p[2] + vp[14];
    const ww = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
    if (ww <= 1e-6) return null;
    // Screen x/y map identically on both hosts (NDC xy stays -1..1 in WebGPU;
    // only the depth range differs: WebGL2 clip z is -1..1, WebGPU/Metal 0..1
    // because buildFrameView(w,h,true) selects the graphics-API convention).
    const ndcZ = BACKEND === 'webgpu' ? zz / ww : 2 * (zz / ww) - 1;
    return [(x / ww + 1) / 2 * w, (1 - y / ww) / 2 * h, ndcZ];
  }
  function distPointSeg(px, py, a, b) {
    const abx = b[0] - a[0], aby = b[1] - a[1];
    const l2 = abx * abx + aby * aby;
    let t = l2 > 1e-9 ? ((px - a[0]) * abx + (py - a[1]) * aby) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (a[0] + abx * t), py - (a[1] + aby * t));
  }
  function gizmoHit(cx, cy) {
    const rect = canvas.getBoundingClientRect();
    const e = engine.entityRead(selection);
    if (!e) return -1;
    const o = [e[8], e[9], e[10]];
    const L = gizmoLen(o);
    let best = -1, bestD = 12;
    for (let a = 0; a < 3; a++) {
      const p0 = projectPoint(o, rect.width, rect.height);
      const p1 = projectPoint(add3(o, scale3(GIZMO_AXES[a], L)), rect.width, rect.height);
      if (!p0 || !p1) continue;
      const d = distPointSeg(cx - rect.left, cy - rect.top, p0, p1);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best;
  }
  function camRay(nx, ny, w, h) {
    const ci = engine.cameraInfo(engine.cameraActive());
    if (!ci) return null;
    const eye = [ci[4], ci[5], ci[6]];
    const f = norm3([ci[14], ci[15], ci[16]]);
    let right = norm3(cross3(f, [0, 1, 0]));
    if (len3(right) < 1e-6) right = [1, 0, 0];
    const up = cross3(right, f);
    if (ci[0] === 2) {
      const hh = ci[13] / 2, aspect = w / h;
      return { o: add3(eye, add3(scale3(right, nx * hh * aspect), scale3(up, ny * hh))), d: f };
    }
    const t = Math.tan(ci[10] / 2), aspect = w / h;
    return { o: eye, d: norm3(add3(f, add3(scale3(right, nx * t * aspect), scale3(up, ny * t)))) };
  }
  function planePoint(ray, o, n) {
    const den = dot3(ray.d, n);
    if (Math.abs(den) < 1e-6) return null;
    const t = dot3(sub3(o, ray.o), n) / den;
    return add3(ray.o, scale3(ray.d, t));
  }
  function pointerRay(e) {
    const rect = canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    return camRay(nx, ny, rect.width, rect.height);
  }
  function applyGizmo(e) {
    const g = gizmoDrag;
    const ray = pointerRay(e);
    if (!ray) return;
    const A = GIZMO_AXES[g.axis];
    const pos = g.pos.slice();
    const rot = g.rot.slice();
    const scl = g.scale.slice();
    if (g.mode === 'translate') {
      const ad = cross3(A, ray.d);
      const den = dot3(ad, ad);
      if (den < 1e-9) return;
      const t = dot3(cross3(sub3(ray.o, g.pos), ray.d), ad) / den;
      const np = add3(g.pos, scale3(A, t));
      pos[0] = np[0]; pos[1] = np[1]; pos[2] = np[2];
    } else if (g.mode === 'rotate') {
      const q = planePoint(ray, g.pos, A);
      if (!q || !g.q0) return;
      const v0 = sub3(g.q0, g.pos), v1 = sub3(q, g.pos);
      if (len3(v0) < 1e-6 || len3(v1) < 1e-6) return;
      const ang = Math.atan2(dot3(A, cross3(v0, v1)), dot3(v0, v1));
      const s = Math.sin(ang / 2), c = Math.cos(ang / 2);
      const qd = [A[0] * s, A[1] * s, A[2] * s, c];
      const nr = mulQuat(qd, g.rot);
      rot[0] = nr[0]; rot[1] = nr[1]; rot[2] = nr[2]; rot[3] = nr[3];
    } else {
      if (!g.p0s) return;
      const d0 = (g.sx - g.p0s[0]) * g.us[0] + (g.sy - g.p0s[1]) * g.us[1];
      const d1 = (e.clientX - g.p0s[0]) * g.us[0] + (e.clientY - g.p0s[1]) * g.us[1];
      if (Math.abs(d0) < 4) return;
      const f = Math.max(0.05, Math.min(20, d1 / d0));
      scl[g.axis] = Math.max(0.01, g.scale[g.axis] * f);
    }
    engine.entitySetTransform(selection, new Float32Array([...pos, ...rot, ...scl]));
    if (editorHandle && typeof editorHandle.onExternalTransform === 'function') editorHandle.onExternalTransform(selection);
  }
  function drawGizmo() {
    if (!gizmoActive()) return;
    const er = engine.entityRead(selection);
    if (!er) return;
    const o = [er[8], er[9], er[10]];
    const L = gizmoLen(o);
    const buf = new Float32Array(6);
    for (let a = 0; a < 3; a++) {
      const e1 = add3(o, scale3(GIZMO_AXES[a], L));
      buf.set(o, 0);
      buf.set(e1, 3);
      renderer.drawGizmoLines(buf, 2, GIZMO_COLORS[a]);
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (fly.enabled && fly.locked) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      // ポインタが既に解放されている場合は無視する
    }
    pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      type: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
    });
    if (e.pointerType === 'touch') {
      if (pointers.size >= 2) {
        twoFinger = measureTouches();
      }
    } else {
      if (gizmoActive() && e.button === 0 && !e.shiftKey) {
        const axis = gizmoHit(e.clientX, e.clientY);
        if (axis >= 0) {
          const er = engine.entityRead(selection);
          const ray = pointerRay(e);
          if (er && ray) {
            const rect0 = canvas.getBoundingClientRect();
            const p0s = projectPoint([er[8], er[9], er[10]], rect0.width, rect0.height);
            const p1s = projectPoint(add3([er[8], er[9], er[10]], scale3(GIZMO_AXES[axis], gizmoLen([er[8], er[9], er[10]]))), rect0.width, rect0.height);
            let us = [1, 0];
            if (p0s && p1s) {
              const ux = p1s[0] - p0s[0], uy = p1s[1] - p0s[1];
              const ul = Math.hypot(ux, uy);
              if (ul > 1e-6) us = [ux / ul, uy / ul];
            }
            gizmoDrag = {
              id: e.pointerId, axis, mode: gizmoMode,
              pos: [er[8], er[9], er[10]], rot: [er[11], er[12], er[13], er[14]], scale: [er[15], er[16], er[17]],
              q0: planePoint(ray, [er[8], er[9], er[10]], GIZMO_AXES[axis]),
              p0s, us, sx: e.clientX, sy: e.clientY,
            };
            if (editorHandle && typeof editorHandle.recordUndo === 'function') editorHandle.recordUndo('gizmo');
            canvas.classList.add('dragging');
            e.preventDefault();
            return;
          }
        }
      }
      const dragMode = fly.enabled ? 'fly' : (e.button === 2 || (e.button === 0 && e.shiftKey) ? 'pan' : 'orbit');
      mouseDrag = { id: e.pointerId, mode: dragMode, moved: 0, startX: e.clientX, startY: e.clientY };
      canvas.classList.add('dragging');
    }
    e.preventDefault();
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (p.type === 'touch') {
      if (fly.enabled) return;
      if (pointers.size >= 2) {
        const m = measureTouches();
        if (twoFinger) {
          engine.cameraPan(m.cx - twoFinger.cx, m.cy - twoFinger.cy);
          engine.cameraZoom(-(m.dist - twoFinger.dist) * 2.5);
        }
        twoFinger = m;
      } else if (dx !== 0 || dy !== 0) {
        engine.cameraOrbit(dx, dy);
      }
    } else if (gizmoDrag && gizmoDrag.id === e.pointerId) {
      applyGizmo(e);
      e.preventDefault();
      return;
    } else if (mouseDrag && mouseDrag.id === e.pointerId) {
      if (dx === 0 && dy === 0) return;
      if (mouseDrag.mode === 'fly') flyLook(dx, dy);
      else if (mouseDrag.mode === 'orbit') engine.cameraOrbit(dx, dy);
      else engine.cameraPan(dx, dy);
      const dist = Math.hypot(e.clientX - mouseDrag.startX, e.clientY - mouseDrag.startY);
      if (dist > mouseDrag.moved) mouseDrag.moved = dist;
      e.preventDefault();
    }
  });

  function endPointer(e) {
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (!p) return;
    if (p.type === 'touch') {
      twoFinger = pointers.size >= 2 ? measureTouches() : null;
      return;
    }
    if (gizmoDrag && gizmoDrag.id === e.pointerId) {
      gizmoDrag = null;
      canvas.classList.remove('dragging');
      return;
    }
    if (mouseDrag && mouseDrag.id === e.pointerId) {
      const drag = mouseDrag;
      mouseDrag = null;
      canvas.classList.remove('dragging');
      if (e.type === 'pointerup' && drag.mode === 'orbit' && drag.moved < 4 && !fly.enabled) {
        handleCanvasClick(e);
      }
    }
  }

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (fly.enabled) return;
    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 16;
    else if (e.deltaMode === 2) delta *= 100;
    engine.cameraZoom(delta);
  }, { passive: false });

  // ---- フライカメラ（透視投影専用） ----

  const FLY_SPEED = 4;
  const FLY_BOOST = 3;
  const FLY_LOOK_SENS = 0.0025;
  const FLY_PITCH_LIMIT = 89 * Math.PI / 180;
  const HINT_DEFAULT = 'Left drag: orbit · Right drag / Shift + drag: pan · Wheel: zoom · Space: play / pause · 1–4: display mode · F: fly';
  const HINT_FLY = 'Fly: mouse look · W/A/S/D move · Q/E down/up · Shift 3× speed · F or Esc exit';
  const hintEl = $('hint');

  const fly = {
    enabled: false,
    locked: false,
    yaw: 0,
    pitch: 0,
    pos: [0, 0, 0],
    slot: -1,
    prevActive: -1,
    fov: 0.785398,
    near: 0.1,
    far: 120,
    orthoH: 16,
    keys: new Set(),
    shift: false,
  };

  const flyBtn = document.createElement('button');
  flyBtn.type = 'button';
  flyBtn.id = 'btn-fly';
  flyBtn.className = 'btn toggle-btn';
  flyBtn.textContent = 'Fly';
  flyBtn.title = 'Fly camera (F)';
  flyBtn.setAttribute('aria-label', 'Fly camera');
  flyBtn.setAttribute('aria-pressed', 'false');
  autoBtn.insertAdjacentElement('afterend', flyBtn);

  function flyForward() {
    const cp = Math.cos(fly.pitch);
    return [Math.sin(fly.yaw) * cp, Math.sin(fly.pitch), -Math.cos(fly.yaw) * cp];
  }

  function applyFlyTransform() {
    const f = flyForward();
    const [px, py, pz] = fly.pos;
    engine.cameraSetTransform(
      fly.slot, px, py, pz, px + f[0], py + f[1], pz + f[2],
      fly.fov, fly.near, fly.far, fly.orthoH,
    );
  }

  function syncFlyUi() {
    flyBtn.setAttribute('aria-pressed', fly.enabled ? 'true' : 'false');
    flyBtn.title = fly.enabled ? 'Exit fly (F or Esc)' : 'Fly camera (F)';
    canvas.classList.toggle('flying', fly.enabled);
    if (hintEl) hintEl.textContent = fly.enabled ? HINT_FLY : HINT_DEFAULT;
  }

  function flySeedFromInfo(info) {
    fly.pos = [info[4], info[5], info[6]];
    fly.yaw = Math.atan2(info[14], -info[16]);
    fly.pitch = Math.asin(Math.min(1, Math.max(-1, info[15])));
    fly.fov = info[10];
    fly.near = info[11];
    fly.far = info[12];
    fly.orthoH = info[13];
  }

  function enterFly() {
    if (fly.enabled) return;
    const active = engine.cameraActive();
    const info = engine.cameraInfo(active);
    let slot = active;
    if (info && info[0] === 1) {
      // アクティブが透視投影ならそれをそのままフライカメラにする
      flySeedFromInfo(info);
    } else {
      if (fly.slot < 0 || !engine.cameraInfo(fly.slot)) {
        const rc = engine.cameraAdd(1, 0xFFFF);
        if (rc < 0) {
          notify('Could not create a fly camera.', 'error');
          return;
        }
        fly.slot = rc;
      }
      slot = fly.slot;
      if (info) {
        flySeedFromInfo(info);
      } else {
        fly.pos = [0, 2, 10];
        fly.yaw = 0;
        fly.pitch = 0;
      }
    }
    fly.slot = slot;
    fly.prevActive = active;
    fly.enabled = true;
    fly.keys.clear();
    fly.shift = false;
    engine.cameraSetActive(slot);
    applyFlyTransform();
    syncFlyUi();
    try {
      const p = canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (err) {
      // ポインタロックが拒否されてもフライは有効（ドラッグで視点操作）
    }
  }

  function exitFly() {
    if (!fly.enabled) return;
    fly.enabled = false;
    fly.keys.clear();
    fly.shift = false;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (fly.prevActive >= 0 && engine.cameraInfo(fly.prevActive)) {
      engine.cameraSetActive(fly.prevActive);
    }
    syncFlyUi();
  }

  function toggleFly() {
    if (fly.enabled) exitFly();
    else enterFly();
  }

  function flyLook(dx, dy) {
    fly.yaw += dx * FLY_LOOK_SENS;
    fly.pitch = Math.min(FLY_PITCH_LIMIT, Math.max(-FLY_PITCH_LIMIT, fly.pitch - dy * FLY_LOOK_SENS));
  }

  function flyTick(dt) {
    if (!engine.cameraInfo(fly.slot)) {
      // エディタ操作でフライカメラが削除された場合は終了する
      exitFly();
      return;
    }
    if (engine.cameraActive() !== fly.slot) engine.cameraSetActive(fly.slot);
    const k = fly.keys;
    let fwd = 0;
    let strafe = 0;
    let lift = 0;
    if (k.has('KeyW')) fwd += 1;
    if (k.has('KeyS')) fwd -= 1;
    if (k.has('KeyD')) strafe += 1;
    if (k.has('KeyA')) strafe -= 1;
    if (k.has('KeyE')) lift += 1;
    if (k.has('KeyQ')) lift -= 1;
    if (fwd !== 0 || strafe !== 0 || lift !== 0) {
      const speed = FLY_SPEED * (fly.shift ? FLY_BOOST : 1) * dt;
      const sy = Math.sin(fly.yaw);
      const cy = Math.cos(fly.yaw);
      let mx = sy * fwd + cy * strafe;
      let mz = -cy * fwd + sy * strafe;
      const len = Math.hypot(mx, mz);
      if (len > 1) {
        mx /= len;
        mz /= len;
      }
      fly.pos[0] += mx * speed;
      fly.pos[2] += mz * speed;
      fly.pos[1] += lift * speed;
    }
    applyFlyTransform();
  }

  flyBtn.addEventListener('click', toggleFly);

  document.addEventListener('pointerlockchange', () => {
    fly.locked = document.pointerLockElement === canvas;
    if (fly.enabled && !fly.locked) exitFly();
  });
  document.addEventListener('pointerlockerror', () => {
    fly.locked = false;
  });

  document.addEventListener('mousemove', (e) => {
    if (!fly.enabled || !fly.locked) return;
    flyLook(e.movementX || 0, e.movementY || 0);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') fly.shift = false;
    fly.keys.delete(e.code);
  });
  window.addEventListener('blur', () => {
    fly.keys.clear();
    fly.shift = false;
  });

  syncFlyUi();

  // ---- キーボード ----

  function isTextTarget(t) {
    if (!(t instanceof Element)) return false;
    const tag = t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return t.isContentEditable === true;
  }

  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextTarget(e.target)) return;
    const key = e.key;
    if (key === 'f' || key === 'F') {
      e.preventDefault();
      toggleFly();
      return;
    }
    if (fly.enabled) {
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        fly.shift = true;
        return;
      }
      if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' ||
          e.code === 'KeyD' || e.code === 'KeyQ' || e.code === 'KeyE') {
        e.preventDefault();
        fly.keys.add(e.code);
        return;
      }
    }
    if (key === ' ' || e.code === 'Space') {
      e.preventDefault();
      togglePlay();
    } else if (key === '.') {
      e.preventDefault();
      stepOnce();
    } else if (key === 'r' || key === 'R') {
      e.preventDefault();
      resetPhysics();
    } else if (key === 'a' || key === 'A') {
      e.preventDefault();
      toggleAuto();
    } else if (key >= '1' && key <= '4') {
      e.preventDefault();
      setViewMode(Number(key) - 1);
    } else if (key === 'Escape') {
      if (fly.enabled) exitFly();
      if (currentMode() === 'editor') {
        closeDrawers();
        setSelection(-1, 'escape');
      }
    } else if (key === 'Delete' || key === 'Backspace') {
      if (currentMode() === 'editor') {
        e.preventDefault();
        if (editorHandle && typeof editorHandle.deleteSelected === 'function') {
          editorHandle.deleteSelected();
        }
      }
    }
  });

  // ---- リサイズ ----

  function resize() {
    const rect = wrap.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    engine.setViewport(w, h);
  }

  const ro = new ResizeObserver(resize);
  ro.observe(wrap);
  window.addEventListener('resize', resize);

  // ---- コンテキスト喪失 ----

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    stopLoop();
    notify('WebGL context lost. Waiting for it to be restored.', 'error');
  });

  canvas.addEventListener('webglcontextrestored', async () => {
    try {
      await renderer.restore();
      contextLost = false;
      lastFrameTime = 0;
      startLoop();
      notify('WebGL context restored.');
    } catch (err) {
      console.error(err);
      notify(`Failed to restore the WebGL context (${errorMessage(err)}).`, 'error');
    }
  });

  // ---- フレームループ ----

  function recordFrame(ms) {
    totalFrames += 1;
    frameRing[ringPos] = ms;
    ringPos = (ringPos + 1) % frameRing.length;
    if (ringCount < frameRing.length) ringCount += 1;
  }

  function computeFrameStats() {
    const n = ringCount;
    if (n === 0) return;
    let sum = 0;
    let cpuSum = 0;
    for (let i = 0; i < n; i++) {
      sum += frameRing[i];
      cpuSum += cpuRing[i];
    }
    for (let i = 0; i < n; i++) statsScratch[i] = frameRing[i];
    for (let i = n; i < 300; i++) statsScratch[i] = Infinity;
    statsScratch.sort(compareNumeric);
    const avg = sum / n;
    const idx = Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1));
    const cpuP95 = statsScratch[idx];
    for (let i = 0; i < n; i++) statsScratch[i] = cpuRing[i];
    for (let i = n; i < 300; i++) statsScratch[i] = Infinity;
    statsScratch.sort(compareNumeric);
    bs.stats.fps = avg > 0 ? Math.round(1000 / avg) : 0;
    bs.stats.frameMsAvg = Math.round(avg * 100) / 100;
    bs.stats.frameMsP95 = Math.round(cpuP95 * 100) / 100;
    bs.stats.cpuMsAvg = Math.round((cpuSum / n) * 1000) / 1000;
    bs.stats.cpuMsP95 = Math.round(statsScratch[idx] * 1000) / 1000;
    bs.stats.frames = n;
    bs.stats.framesTotal = totalFrames;
  }

  function tick(now) {
    rafId = window.requestAnimationFrame(tick);
    if (contextLost) return;
    const cpuStart = performance.now();
    const dtMs = lastFrameTime > 0 ? now - lastFrameTime : 0;
    lastFrameTime = now;
    const dt = Math.min(Math.max(dtMs / 1000, 0), 0.05);
    if (fly.enabled) {
      flyTick(dt);
    } else {
      engine.cameraTick(dt, pointers.size > 0);
    }
    const substeps = engine.physicsStep(dt);
    engine.animUpdate(dt);
    renderer.render(currentMode() === 'editor' ? selection : -1);
    drawGizmo();
    if (dtMs > 0 && dtMs < 250) {
      cpuRing[ringPos] = performance.now() - cpuStart;
      recordFrame(dtMs);
    }
    const st = engine.worldStateView();
    bs.stats.entities = st[13] | 0;
    bs.stats.bodies = st[15] | 0;
    bs.stats.substeps = substeps;
    bs.stats.backend = BACKEND_LABEL;
    applyWorldState(st);
    bs.fly.enabled = fly.enabled;
    bs.fly.locked = fly.locked;
    bs.fly.yaw = fly.yaw;
    bs.fly.pitch = fly.pitch;
    bs.fly.pos[0] = fly.pos[0];
    bs.fly.pos[1] = fly.pos[1];
    bs.fly.pos[2] = fly.pos[2];
    bs.fly.camera = engine.cameraActive();
    if (now - lastStatusAt >= STATUS_INTERVAL_MS) {
      lastStatusAt = now;
      computeFrameStats();
      updateStatusBar(substeps, st);
    }
    if (!announcedReady) {
      announcedReady = true;
      bs.ready = true;
      window.__bloodstoneReady = '1';
    }
  }

  function startLoop() {
    if (rafId) return;
    rafId = window.requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  // ---- 初期化の続き ----

  resize();
  await importMaterials(engine);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reducedMotion.matches) {
    engine.cameraSetAuto(false);
    engine.setPaused(true);
  }
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', (ev) => {
      if (ev.matches) engine.cameraSetAuto(false);
    });
  }

  if (MODE === 'editor') {
    await enterEditor();
  }
  applyWorldState(engine.worldState());
  startLoop();
}

async function boot() {
  if (MODE === 'plain') {
    try {
      await bootPlain();
    } catch (err) {
      console.error(err);
      bs.error = errorMessage(err);
      window.__bloodstoneError = bs.error;
    }
    return;
  }
  try {
    await bootInteractive();
  } catch (err) {
    console.error(err);
    bs.error = errorMessage(err);
    notify(bs.error, 'error');
  }
}

boot();
