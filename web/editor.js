import { icon } from './icons.js';
import {
  BODY_KIND_LABELS,
  BODY_SHAPE_LABELS,
  hexToLinearRgb,
  linearRgbToHex,
  meshDisplayName,
  normalizeHex,
} from './materials.js';
import { EngineError, errorMessage } from './wasm.js';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const PRIMITIVES = [
  { kind: 2, id: 'btn-add-sphere', label: 'Sphere' },
  { kind: 1, id: 'btn-add-box', label: 'Box' },
  { kind: 0, id: 'btn-add-plane', label: 'Plane' },
  { kind: 3, id: 'btn-add-torus', label: 'Torus' },
];
const MATERIAL_KIND_LABELS = ['PBR', 'Grid', 'Plasma', 'Basic'];
const CAMERA_KIND_LABELS = ['Orbit', 'Perspective', 'Orthographic'];
const LIGHT_KIND_LABELS = ['Directional', 'Point', 'Spot', 'Hemisphere'];
const MAX_CAMERA_SLOTS = 8;

function fmt(v, digits = 4) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(Number(n.toFixed(digits)));
}

function check(rc) {
  if (rc < 0) throw new EngineError(rc);
  return rc;
}

function describeError(err) {
  if (err instanceof EngineError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return errorMessage(err);
}

function elem(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function iconSpan(name, size = 14) {
  const span = document.createElement('span');
  span.className = 'btn-icon';
  span.innerHTML = icon(name, size);
  return span;
}

const EULER_ORDERS = ['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'];
function quatFromEulerDeg(deg, order = 'XYZ') {
  const h = deg.map((d) => (d * Math.PI) / 360);
  const ax = (ch) => ch.charCodeAt(0) - 88;
  const axisQuat = (a, half) => {
    const s = Math.sin(half), c = Math.cos(half);
    return a === 0 ? [s, 0, 0, c] : a === 1 ? [0, s, 0, c] : [0, 0, s, c];
  };
  const q = [0, 1, 2].map((i) => axisQuat(ax(order[i]), h[i]));
  const mul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  let acc = q[2];
  acc = mul(acc, q[1]);
  acc = mul(acc, q[0]);
  return acc;
}
function eulerDegFromQuat(q, order = 'XYZ') {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
  // three.js setFromRotationMatrix 相当（列優先 te を行優先 m へ写像）。
  // 本エンジンの合成 q = q2*q1*q0 は three.js の reverse(order) に一致する。
  const m11 = m[0], m12 = m[1], m13 = m[2];
  const m21 = m[3], m22 = m[4], m23 = m[5];
  const m31 = m[6], m32 = m[7], m33 = m[8];
  const cl = (v) => Math.max(-1, Math.min(1, v));
  const rev = order[2] + order[1] + order[0];
  let X, Y, Z;
  if (rev === 'XYZ') {
    Y = Math.asin(cl(m13));
    if (Math.abs(m13) < 0.9999999) { X = Math.atan2(-m23, m33); Z = Math.atan2(-m12, m11); }
    else { X = Math.atan2(m32, m22); Z = 0; }
  } else if (rev === 'YXZ') {
    X = Math.asin(-cl(m23));
    if (Math.abs(m23) < 0.9999999) { Y = Math.atan2(m13, m33); Z = Math.atan2(m21, m22); }
    else { Y = Math.atan2(-m31, m11); Z = 0; }
  } else if (rev === 'ZXY') {
    X = Math.asin(cl(m32));
    if (Math.abs(m32) < 0.9999999) { Y = Math.atan2(-m31, m33); Z = Math.atan2(-m12, m22); }
    else { Y = Math.atan2(m13, m11); Z = 0; }
  } else if (rev === 'ZYX') {
    Y = Math.asin(-cl(m31));
    if (Math.abs(m31) < 0.9999999) { X = Math.atan2(m32, m33); Z = Math.atan2(m21, m11); }
    else { X = Math.atan2(-m12, m22); Z = 0; }
  } else if (rev === 'YZX') {
    Z = Math.asin(cl(m21));
    if (Math.abs(m21) < 0.9999999) { X = Math.atan2(-m23, m22); Y = Math.atan2(-m31, m11); }
    else { X = Math.atan2(m32, m33); Y = 0; }
  } else {
    Z = Math.asin(-cl(m12));
    if (Math.abs(m12) < 0.9999999) { X = Math.atan2(m32, m22); Y = Math.atan2(m13, m11); }
    else { X = Math.atan2(-m23, m33); Y = 0; }
  }
  const ang = { X, Y, Z };
  let a = ang[order[0]], b = ang[order[1]], c = ang[order[2]];
  const midSin = { XYZ: -m31, XZY: m21, YXZ: m32, YZX: -m12, ZXY: -m23, ZYX: m13 }[order];
  if (Math.abs(midSin) >= 0.9999999) {
    // ジンバルロック: 自由度 1 を 0 に固定し残りを行列から復元（roundtrip 検証済み）
    const G = {
      XYZ: [[1, 1, 2, 1, true], [1, -1, 2, -1, false]],
      ZYX: [[3, 1, 4, 1, true], [3, -1, 4, 1, false]],
      XZY: [[2, 1, 8, 1, false], [2, 1, 1, 1, false]],
      YXZ: [[3, 1, 0, 1, false], [2, -1, 0, 1, false]],
      YZX: [[5, -1, 8, 1, false], [5, -1, 3, -1, false]],
      ZXY: [[6, -1, 0, 1, false], [1, -1, 0, 1, false]],
    }[order][midSin > 0 ? 0 : 1];
    const v = Math.atan2(G[1] * m[G[0]], G[3] * m[G[2]]);
    if (G[4]) { a = v; c = 0; } else { a = 0; c = v; }
  }
  const d = 180 / Math.PI;
  return [a * d, b * d, c * d];
}

function meshKindFromInfo(info) {
  if (!info) return null;
  if (info.vertexCount === 4 && info.min[1] === 0 && info.max[1] === 0) return 'plane';
  if (info.vertexCount === 24) return 'box';
  if (info.vertexCount === 693) return 'sphere';
  if (info.vertexCount === 1029) return 'torus';
  return null;
}

export function initEditor(app) {
  const engine = app.engine;
  const sceneBody = document.getElementById('scene-panel-body');
  const inspectorBody = document.getElementById('inspector-panel-body');
  const sceneCount = document.getElementById('scene-count');

  let selection = app.selection;
  let addMenuOpen = false;
  const pending = new Map();
  let flushRaf = 0;
  const state = { trs: null, trsSel: -1, omega: null, omegaSel: -1, trsOrder: 'XYZ' };

  // ---- undo / redo（シーン快照スタック、同一操作は 1 秒窓でコアレス） ----
  const undoStack = [];
  const redoStack = [];
  const UNDO_MAX = 128;
  let undoBtn = null;
  let redoBtn = null;
  let lastUndoKey = '';
  let lastUndoAt = 0;
  function pushUndo(key) {
    const now = performance.now();
    if (key === lastUndoKey && now - lastUndoAt < 1000) {
      lastUndoAt = now;
      return;
    }
    lastUndoKey = key;
    lastUndoAt = now;
    undoStack.push(engine.sceneSave());
    if (undoStack.length > UNDO_MAX) undoStack.shift();
    redoStack.length = 0;
    updateUndoUi();
  }
  function updateUndoUi() {
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
  }
  function applySceneBytes(bytes) {
    const count = engine.sceneLoad(bytes);
    if (count < 0) throw new EngineError(count);
    app.setSelection(-1, 'load');
    buildSceneList();
    buildInspector();
    return count;
  }
  function undo() {
    if (undoStack.length === 0) return;
    redoStack.push(engine.sceneSave());
    runOp(() => applySceneBytes(undoStack.pop()));
    lastUndoKey = '';
    updateUndoUi();
  }
  function redo() {
    if (redoStack.length === 0) return;
    undoStack.push(engine.sceneSave());
    runOp(() => applySceneBytes(redoStack.pop()));
    lastUndoKey = '';
    updateUndoUi();
  }
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const t = e.target;
    if (t instanceof Element && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (k === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if (k === 'y') {
      e.preventDefault();
      redo();
    }
  });

  // ---- 通知・エラー ----

  function runOp(fn) {
    try {
      return fn();
    } catch (err) {
      if (!(err instanceof EngineError)) console.error(err);
      app.notify(describeError(err), 'error');
      return undefined;
    }
  }

  // ---- 毎フレームのまとめ送信 ----

  function flushNow() {
    if (flushRaf) {
      window.cancelAnimationFrame(flushRaf);
      flushRaf = 0;
    }
    if (pending.size === 0) return;
    const jobs = Array.from(pending.values());
    pending.clear();
    for (const job of jobs) {
      try {
        job();
      } catch (err) {
        if (!(err instanceof EngineError)) console.error(err);
        app.notify(describeError(err), 'error');
      }
    }
  }

  function schedule(key, fn) {
    if (pending.size === 0) pushUndo(key);
    pending.set(key, fn);
    if (flushRaf) return;
    flushRaf = window.requestAnimationFrame(() => {
      flushRaf = 0;
      flushNow();
    });
  }

  // ---- ファイル ----

  function pickFile(accept, onBytes) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.hidden = true;
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) {
        app.notify('File is too large (exceeds 8 MiB).', 'error');
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        await onBytes(new Uint8Array(buf), file.name);
      } catch (err) {
        if (!(err instanceof EngineError)) console.error(err);
        app.notify(describeError(err), 'error');
      }
    });
    input.addEventListener('cancel', () => input.remove());
    document.body.appendChild(input);
    input.click();
  }

  function downloadBytes(filename, bytes, mime) {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function safeFilename(name) {
    return name.replace(/[\\/:*?"<>|\s]+/g, '_');
  }

  // ---- フィールド部品 ----

  function sliderField(opts) {
    const num = elem('input', {
      type: 'number',
      id: opts.id,
      min: opts.min,
      max: opts.max,
      step: opts.step,
      value: fmt(opts.value),
      disabled: opts.disabled || null,
    });
    const range = elem('input', {
      type: 'range',
      id: `${opts.id}-range`,
      min: opts.min,
      max: opts.max,
      step: opts.step,
      value: fmt(opts.value),
      'aria-label': `${opts.label} (slider)`,
      disabled: opts.disabled || null,
    });
    function clamp(v) {
      return Math.min(opts.max, Math.max(opts.min, v));
    }
    range.addEventListener('input', () => {
      const v = clamp(Number(range.value));
      if (!Number.isFinite(v)) return;
      num.value = fmt(v);
      opts.onInput(v);
    });
    range.addEventListener('change', flushNow);
    num.addEventListener('input', () => {
      if (num.value === '') return;
      const raw = Number(num.value);
      if (!Number.isFinite(raw)) return;
      const v = clamp(raw);
      range.value = fmt(v);
      opts.onInput(v);
    });
    num.addEventListener('change', () => {
      let raw = Number(num.value);
      if (num.value === '' || !Number.isFinite(raw)) raw = opts.value;
      const v = clamp(raw);
      num.value = fmt(v);
      range.value = fmt(v);
      opts.onInput(v);
      flushNow();
    });
    return elem(
      'div',
      { class: 'field' },
      elem(
        'div',
        { class: 'field-head' },
        elem('label', { for: opts.id, class: 'field-label' }, opts.label),
        elem('span', { class: 'field-unit' }, opts.unit || ''),
      ),
      elem('div', { class: 'field-controls' }, range, num),
    );
  }

  function vec3Field(opts) {
    const axes = ['x', 'y', 'z'];
    const inputs = axes.map((axis, i) => {
      const input = elem('input', {
        type: 'number',
        id: `${opts.id}-${axis}`,
        step: opts.step,
        value: fmt(opts.values[i]),
        'aria-label': `${opts.label} ${axis.toUpperCase()}${opts.unit ? ` (${opts.unit})` : ''}`,
        disabled: opts.disabled || null,
      });
      if (opts.min !== undefined) input.min = String(opts.min);
      if (opts.max !== undefined) input.max = String(opts.max);
      function clamp(v) {
        let c = v;
        if (opts.min !== undefined) c = Math.max(opts.min, c);
        if (opts.max !== undefined) c = Math.min(opts.max, c);
        return c;
      }
      input.addEventListener('input', () => {
        if (input.value === '') return;
        const raw = Number(input.value);
        if (!Number.isFinite(raw)) return;
        opts.onInput(i, clamp(raw));
      });
      input.addEventListener('change', () => {
        let raw = Number(input.value);
        if (input.value === '' || !Number.isFinite(raw)) raw = opts.values[i];
        const v = clamp(raw);
        input.value = fmt(v);
        opts.onInput(i, v);
        flushNow();
      });
      return elem(
        'label',
        { class: 'vec-cell' },
        elem('span', { class: 'axis', 'aria-hidden': 'true' }, axis.toUpperCase()),
        input,
      );
    });
    return elem(
      'div',
      { class: 'field' },
      elem(
        'div',
        { class: 'field-head' },
        elem('span', { class: 'field-label' }, opts.label),
        elem('span', { class: 'field-unit' }, opts.unit || ''),
      ),
      elem('div', { class: 'vec-row' }, inputs),
    );
  }

  function checkField(opts) {
    const input = elem('input', { type: 'checkbox', id: opts.id });
    input.checked = !!opts.checked;
    input.addEventListener('change', () => {
      opts.onChange(input.checked);
      flushNow();
    });
    return elem('div', { class: 'field check-field' }, input, elem('label', { for: opts.id }, opts.label));
  }

  function colorField(opts) {
    const rgb = opts.rgb;
    function hexOf() {
      return linearRgbToHex([rgb[0], rgb[1], rgb[2]]);
    }
    const picker = elem('input', {
      type: 'color',
      id: opts.id,
      value: hexOf(),
      'aria-label': `${opts.label} (color picker)`,
    });
    const text = elem('input', {
      type: 'text',
      id: `${opts.id}-hex`,
      value: hexOf(),
      maxlength: '7',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': `${opts.label} (hex color)`,
    });
    text.value = hexOf();
    picker.addEventListener('input', () => {
      const lin = hexToLinearRgb(picker.value);
      if (!lin) return;
      rgb[0] = lin[0];
      rgb[1] = lin[1];
      rgb[2] = lin[2];
      text.value = picker.value;
      opts.onRgb();
    });
    picker.addEventListener('change', flushNow);
    text.addEventListener('change', () => {
      const norm = normalizeHex(text.value);
      if (!norm) {
        text.value = hexOf();
        return;
      }
      const lin = hexToLinearRgb(norm);
      rgb[0] = lin[0];
      rgb[1] = lin[1];
      rgb[2] = lin[2];
      picker.value = norm;
      text.value = norm;
      opts.onRgb();
      flushNow();
    });
    return elem(
      'div',
      { class: 'field' },
      elem(
        'div',
        { class: 'field-head' },
        elem('label', { for: `${opts.id}-hex`, class: 'field-label' }, opts.label),
        elem('span', { class: 'field-unit' }, 'sRGB'),
      ),
      elem('div', { class: 'color-row' }, picker, text),
    );
  }

  function selectField(opts) {
    const select = elem('select', { id: opts.id, class: 'input' });
    for (const o of opts.options) {
      select.append(elem('option', { value: String(o.value) }, o.label));
    }
    select.value = String(opts.value);
    select.addEventListener('change', () => {
      opts.onChange(Number(select.value));
      flushNow();
    });
    return elem(
      'div',
      { class: 'field' },
      elem('div', { class: 'field-head' }, elem('label', { for: opts.id, class: 'field-label' }, opts.label)),
      select,
    );
  }

  function button(opts) {
    const btn = elem('button', {
      type: 'button',
      id: opts.id || null,
      class: `btn btn-small${opts.danger ? ' btn-danger' : ''}`,
      title: opts.title || null,
    });
    if (opts.icon) btn.append(iconSpan(opts.icon, 14));
    btn.append(elem('span', {}, opts.label));
    if (opts.onClick) btn.addEventListener('click', () => runOp(opts.onClick));
    return btn;
  }

  // ---- シーン一覧 ----

  function listEntities() {
    const total = engine.entityCount();
    const items = [];
    const parents = new Map();
    for (let i = 0; i < total; i++) {
      const e = engine.entityRead(i);
      if (e && e[0] === 1) {
        const name = engine.entityName(i);
        const parent = Math.round(e[34]);
        parents.set(i, parent);
        items.push({
          index: i,
          name: typeof name === 'string' ? name : `Entity ${i + 1}`,
          group: e[33] < 0.5,
          parent,
          depth: 0,
        });
      }
    }
    for (const it of items) {
      let cur = it.parent;
      let depth = 0;
      while (cur >= 0 && depth < 64) {
        depth++;
        cur = parents.has(cur) ? parents.get(cur) : -1;
      }
      it.depth = depth;
    }
    return items;
  }

  function applyFlags(index, visible, castShadow) {
    const name = engine.entityName(index);
    const row = sceneBody ? sceneBody.querySelector(`.entity-row[data-index="${index}"]`) : null;
    const btn = row ? row.querySelector('.row-btn') : null;
    if (btn && (btn.getAttribute('aria-pressed') === 'true') !== visible) {
      const label = typeof name === 'string' && name !== '' ? name : `Entity ${index + 1}`;
      btn.setAttribute('aria-pressed', visible ? 'true' : 'false');
      btn.setAttribute('aria-label', visible ? `Hide ${label}` : `Show ${label}`);
      btn.title = visible ? 'Hide' : 'Show';
      btn.innerHTML = icon(visible ? 'eye' : 'eye-off', 14);
    }
    if (index === selection) {
      const v = document.getElementById('insp-visible');
      if (v && v.checked !== visible) v.checked = visible;
      const s = document.getElementById('insp-shadow');
      if (s && s.checked !== castShadow) s.checked = castShadow;
    }
  }

  function closeAddMenu() {
    if (!addMenuOpen) return;
    addMenuOpen = false;
    const menu = document.getElementById('add-menu');
    const btn = document.getElementById('btn-add');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function openAddMenu() {
    addMenuOpen = true;
    const menu = document.getElementById('add-menu');
    const btn = document.getElementById('btn-add');
    if (menu) menu.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    const first = menu && menu.querySelector('button');
    if (first) first.focus();
  }

  function spawnPrimitive(kind) {
    runOp(() => {
      const defaultMat = engine.materialFind('default');
      pushUndo("spawn");
      const idx = check(engine.sceneSpawnPrimitive(kind, defaultMat >= 0 ? defaultMat : 0));
      buildSceneList();
      app.setSelection(idx, 'add');
      app.notify(`${PRIMITIVES.find((p) => p.kind === kind).label} added.`);
    });
  }

  function spawnGroup() {
    runOp(() => {
      pushUndo("group");
      const idx = check(engine.entityAddGroup());
      buildSceneList();
      app.setSelection(idx, 'add');
      app.notify('Group added.');
    });
  }

  function deleteEntity(index) {
    runOp(() => {
      pushUndo("remove");
      check(engine.entityRemove(index));
      if (selection === index) {
        app.setSelection(-1, 'delete');
      } else {
        buildSceneList();
      }
      app.notify('Entity deleted.');
    });
  }

  function buildSceneList() {
    if (!sceneBody) return;
    const items = listEntities();
    if (sceneCount) sceneCount.textContent = `${items.length} items`;
    closeAddMenu();

    const addMenu = elem('div', { id: 'add-menu', class: 'add-menu-list', role: 'menu', 'aria-label': 'Add', hidden: true });
    for (const p of PRIMITIVES) {
      const item = elem('button', { type: 'button', id: p.id, class: 'menu-item', role: 'menuitem', 'data-kind': String(p.kind) }, p.label);
      item.addEventListener('click', () => {
        closeAddMenu();
        spawnPrimitive(p.kind);
      });
      addMenu.append(item);
    }
    const groupItem = elem('button', { type: 'button', id: 'btn-add-group', class: 'menu-item', role: 'menuitem' }, 'Group');
    groupItem.addEventListener('click', () => {
      closeAddMenu();
      spawnGroup();
    });
    addMenu.append(groupItem);
    const addBtn = elem(
      'button',
      {
        type: 'button',
        id: 'btn-add',
        class: 'btn btn-small',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        title: 'Add entity',
      },
    );
    addBtn.append(iconSpan('plus', 14), elem('span', {}, 'Add'), iconSpan('chevron-down', 14));
    addBtn.addEventListener('click', () => {
      if (addMenuOpen) closeAddMenu();
      else openAddMenu();
    });
    const addWrap = elem('div', { class: 'add-menu' }, addBtn, addMenu);
    addWrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && addMenuOpen) {
        e.stopPropagation();
        e.preventDefault();
        closeAddMenu();
        addBtn.focus();
      }
    });

    const gltfBtn = button({
      id: 'btn-gltf',
      label: 'Import glTF',
      icon: 'upload',
      title: 'Import glTF (.glb)',
      onClick: () => {
        closeAddMenu();
        pickFile('.glb', (bytes) => {
          pushUndo("gltf");
          const added = engine.gltfImport(bytes);
          if (added < 0) throw new EngineError(added);
          buildSceneList();
          app.notify(`Added ${added} entities from glTF.`);
        });
      },
    });

    undoBtn = elem('button', { type: 'button', class: 'btn', id: 'btn-undo', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo' }, 'Undo');
    redoBtn = elem('button', { type: 'button', class: 'btn', id: 'btn-redo', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo' }, 'Redo');
    undoBtn.addEventListener('click', undo);
    redoBtn.addEventListener('click', redo);
    updateUndoUi();
    const gizmoBtns = ['translate', 'rotate', 'scale'].map((m) => {
      const b = elem('button', {
        type: 'button', class: 'btn toggle-btn', id: `btn-gizmo-${m}`,
        'aria-label': `Gizmo ${m}`, 'aria-pressed': String(app.gizmoMode === m),
      }, m[0].toUpperCase() + m.slice(1));
      b.addEventListener('click', () => {
        app.setGizmoMode(m);
        for (const other of ['translate', 'rotate', 'scale']) {
          const ob = document.getElementById(`btn-gizmo-${other}`);
          if (ob) ob.setAttribute('aria-pressed', String(other === m));
        }
      });
      return b;
    });
    const toolbar = elem('div', { class: 'panel-toolbar' }, addWrap, gltfBtn, undoBtn, redoBtn, ...gizmoBtns);
    const list = elem('div', { class: 'entity-list', role: 'list', 'aria-label': 'Entities' });
    for (const it of items) {
      const e = engine.entityRead(it.index);
      const visible = e ? e[3] !== 0 : true;
      const selected = it.index === selection;

      const visBtn = elem('button', {
        type: 'button',
        class: 'row-btn',
        'aria-label': visible ? `Hide ${it.name}` : `Show ${it.name}`,
        'aria-pressed': visible ? 'true' : 'false',
        title: visible ? 'Hide' : 'Show',
      });
      visBtn.innerHTML = icon(visible ? 'eye' : 'eye-off', 14);
      visBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        runOp(() => {
          const cur = engine.entityRead(it.index);
          if (!cur || cur[0] !== 1) return;
          const next = cur[3] < 0.5;
          pushUndo("flags");
          check(engine.entitySetFlags(it.index, next, cur[4] !== 0));
          applyFlags(it.index, next, cur[4] !== 0);
        });
      });

      const nameBtn = elem('button', {
        type: 'button',
        class: 'entity-name',
        title: it.name,
        'aria-current': selected ? 'true' : null,
      }, it.name);
      nameBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        app.setSelection(it.index, 'list');
      });

      const delBtn = elem('button', {
        type: 'button',
        class: 'row-btn row-btn-danger',
        'aria-label': `Delete ${it.name}`,
        title: 'Delete',
      });
      delBtn.innerHTML = icon('trash-2', 14);
      delBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        deleteEntity(it.index);
      });

      let rowMark = null;
      if (it.group) {
        rowMark = elem('span', { class: 'row-mark', title: 'Group', 'aria-hidden': 'true' });
        rowMark.innerHTML = icon('folder', 13);
      }
      const indent = Math.min(it.depth, 6) * 10;
      const row = elem('div', {
        class: `entity-row${selected ? ' selected' : ''}${it.group ? ' entity-row-group' : ''}`,
        role: 'listitem',
        'data-index': String(it.index),
        'data-group': it.group ? 'true' : null,
        style: indent > 0 ? `padding-left:${2 + indent}px` : null,
      }, visBtn, rowMark, nameBtn, delBtn);
      row.addEventListener('click', () => app.setSelection(it.index, 'list'));
      list.append(row);
    }
    if (items.length === 0) {
      list.append(elem('p', { class: 'insp-empty' }, 'No entities.'));
    }
    sceneBody.replaceChildren(toolbar, list);
  }

  document.addEventListener('pointerdown', (e) => {
    if (!addMenuOpen) return;
    const wrap = e.target instanceof Element ? e.target.closest('.add-menu') : null;
    if (!wrap) closeAddMenu();
  }, true);

  // ---- インスペクタ ----

  function buildTransformSection(sel, e) {
    const trs = {
      pos: [e[8], e[9], e[10]],
      euler: eulerDegFromQuat([e[11], e[12], e[13], e[14]], state.trsOrder),
      scale: [e[15], e[16], e[17]],
    };
    state.trs = trs;
    state.trsSel = sel;
    function push() {
      const q = quatFromEulerDeg(trs.euler, state.trsOrder);
      const arr = new Float32Array([trs.pos[0], trs.pos[1], trs.pos[2], q[0], q[1], q[2], q[3], trs.scale[0], trs.scale[1], trs.scale[2]]);
      schedule(`trs:${sel}`, () => {
        check(engine.entitySetTransform(sel, arr));
      });
    }
    return elem(
      'section',
      { class: 'insp-section' },
      elem('h3', { class: 'insp-title' }, 'Transform'),
      vec3Field({
        id: 'insp-pos', label: 'Position', unit: 'm', step: 0.05, values: trs.pos,
        onInput: (i, v) => { trs.pos[i] = v; push(); },
      }),
      vec3Field({
        id: 'insp-rot', label: 'Rotation', unit: 'deg (-180 to 180)', step: 1, min: -180, max: 180, values: trs.euler,
        onInput: (i, v) => { trs.euler[i] = v; push(); },
      }),
      elem('div', { class: 'field' },
        elem('div', { class: 'field-head' }, elem('span', { class: 'field-label' }, 'Rotation order')),
        (() => {
          const orderSel = elem('select', { id: 'insp-rot-order', class: 'input', 'aria-label': 'Rotation order' },
            ...EULER_ORDERS.map((o) => elem('option', { value: o }, o)));
          orderSel.value = state.trsOrder;
          orderSel.addEventListener('change', () => {
            state.trsOrder = orderSel.value;
            const cur = engine.entityRead(sel);
            if (cur) {
              trs.euler = eulerDegFromQuat([cur[11], cur[12], cur[13], cur[14]], state.trsOrder);
              buildInspector();
            }
          });
          return orderSel;
        })()),
      vec3Field({
        id: 'insp-scale', label: 'Scale', unit: 'x (0.01 or more)', step: 0.05, min: 0.01, values: trs.scale,
        onInput: (i, v) => { trs.scale[i] = v; push(); },
      }),
    );
  }

  function buildHierarchySection(sel, e) {
    const all = listEntities();
    const parentOf = new Map(all.map((it) => [it.index, it.parent]));
    const candidates = all.filter((it) => {
      if (it.index === sel) return false;
      let cur = it.index;
      let steps = 0;
      while (cur >= 0 && steps < 64) {
        if (cur === sel) return false;
        cur = parentOf.has(cur) ? parentOf.get(cur) : -1;
        steps++;
      }
      return true;
    });
    const parent = Math.round(e[34]);
    const parentSelect = elem('select', { id: 'insp-parent', class: 'input' });
    parentSelect.append(elem('option', { value: '-1' }, 'None (root)'));
    for (const it of candidates) {
      parentSelect.append(elem('option', { value: String(it.index) }, it.group ? `${it.name} (group)` : it.name));
    }
    parentSelect.value = String(parent >= 0 ? parent : -1);
    parentSelect.addEventListener('change', () => {
      runOp(() => {
        pushUndo("parent");
        const rc = engine.entitySetParent(sel, Number(parentSelect.value));
        if (rc < 0) {
          parentSelect.value = String(engine.entityParent(sel));
          throw new EngineError(rc);
        }
        flushNow();
        buildSceneList();
        buildInspector();
        app.notify('Parent updated.');
      });
    });

    const layer = Math.round(e[35]);
    const layerInput = elem('input', {
      type: 'number',
      id: 'insp-layer',
      class: 'input',
      min: 1,
      max: 65535,
      step: 1,
      value: String(layer),
      'aria-label': 'Layer (1 to 65535)',
    });
    function commitLayer() {
      const cur = engine.entityLayer(sel);
      if (cur < 0) return;
      const raw = Math.round(Number(layerInput.value));
      if (layerInput.value === '' || !Number.isFinite(raw) || raw < 1 || raw > 65535) {
        layerInput.value = String(cur);
        app.notify('Layer must be between 1 and 65535.', 'error');
        return;
      }
      if (raw === cur) return;
      schedule(`layer:${sel}`, () => check(engine.entitySetLayer(sel, raw)));
    }
    layerInput.addEventListener('change', () => { commitLayer(); flushNow(); });

    return elem(
      'section',
      { class: 'insp-section' },
      elem('h3', { class: 'insp-title' }, 'Hierarchy'),
      elem('div', { class: 'field' }, elem('label', { for: 'insp-parent', class: 'field-label' }, 'Parent'), parentSelect),
      elem(
        'div',
        { class: 'field' },
        elem('div', { class: 'field-head' }, elem('label', { for: 'insp-layer', class: 'field-label' }, 'Layer'), elem('span', { class: 'field-unit' }, 'bit mask (1–65535)')),
        layerInput,
      ),
    );
  }

  function materialNames() {
    const count = engine.materialCount();
    const out = [];
    for (let i = 0; i < count; i++) {
      const name = engine.materialName(i);
      out.push({ index: i, name: typeof name === 'string' ? name : `Material ${i}` });
    }
    return out;
  }

  function buildRenderingSection(sel, e) {
    const meshIdx = e[1] | 0;
    const matIdx = e[2] | 0;
    const info = engine.meshInfo(meshIdx);
    const kind = meshKindFromInfo(info);
    const meshText = kind ? meshDisplayName(kind) : `Other (${info ? info.vertexCount : 0} vertices)`;

    const select = elem('select', { id: 'insp-material', class: 'input' });
    for (const m of materialNames()) {
      select.append(elem('option', { value: String(m.index) }, m.name));
    }
    select.value = String(matIdx);
    select.addEventListener('change', () => {
      runOp(() => {
        pushUndo("material");
        check(engine.entitySetMaterial(sel, Number(select.value)));
        flushNow();
        buildInspector();
      });
    });

    const dupBtn = button({
      id: 'btn-mat-dup',
      label: 'Duplicate',
      icon: 'copy',
      title: 'Duplicate and assign the material',
      onClick: () => {
        const mat = engine.entityRead(sel);
        if (!mat || mat[0] !== 1) return;
        const src = mat[2] | 0;
        const base = engine.materialName(src) || 'material';
        const newName = engine.generateMaterialName(base);
        if (typeof newName !== 'string') throw new EngineError(-3);
        const spec = engine.materialRead(src);
        if (!spec) throw new EngineError(-4);
        pushUndo("material-add");
        const idx = check(engine.materialAdd(spec, newName));
        pushUndo("material-add");
        check(engine.entitySetMaterial(sel, idx));
        buildInspector();
        app.notify(`Created material "${newName}".`);
      },
    });
    const exportBtn = button({
      id: 'btn-mat-export',
      label: 'Export',
      icon: 'download',
      title: 'Export the material as .bmat',
      onClick: () => {
        const mat = engine.entityRead(sel);
        if (!mat || mat[0] !== 1) return;
        const idx = mat[2] | 0;
        const bytes = engine.materialExport(idx);
        if (!bytes) throw new Error('Failed to export the material.');
        const name = engine.materialName(idx) || `material-${idx}`;
        downloadBytes(`${safeFilename(name)}.bmat`, bytes, 'application/json');
        app.notify(`Exported material "${name}".`);
      },
    });
    const importBtn = button({
      id: 'btn-mat-import',
      label: 'Import',
      icon: 'upload',
      title: 'Import a material from .bmat',
      onClick: () => {
        pickFile('.bmat', (bytes) => {
          pushUndo("material-import");
          const idx = engine.materialImport(bytes);
          if (idx < 0) throw new EngineError(idx);
          pushUndo("material-import");
          check(engine.entitySetMaterial(sel, idx));
          buildInspector();
          const name = engine.materialName(idx) || '';
          app.notify(`Imported material "${name}".`);
        });
      },
    });

    return elem(
      'section',
      { class: 'insp-section' },
      elem('h3', { class: 'insp-title' }, 'Rendering'),
      elem('div', { class: 'field' }, elem('div', { class: 'field-head' }, elem('span', { class: 'field-label' }, 'Mesh type')), elem('div', { class: 'readonly-value' }, meshText)),
      elem('div', { class: 'field' }, elem('label', { for: 'insp-material', class: 'field-label' }, 'Material'), select),
      elem('div', { class: 'btn-row' }, dupBtn, exportBtn, importBtn),
    );
  }

  function buildMaterialSection(sel, e) {
    const matIdx = e[2] | 0;
    const spec = engine.materialRead(matIdx);
    if (!spec) {
      return elem('section', { class: 'insp-section' }, elem('h3', { class: 'insp-title' }, 'Material'), elem('p', { class: 'insp-note' }, 'Could not load material.'));
    }
    const draft = Float32Array.from(spec);
    const kind = draft[0] | 0;
    function push() {
      schedule(`mat:${matIdx}`, () => {
        check(engine.materialSet(matIdx, draft));
      });
    }

    const baseRgb = [draft[1], draft[2], draft[3]];
    const baseColor = colorField({
      id: 'insp-base-color',
      label: 'Base color',
      rgb: baseRgb,
      onRgb: () => {
        draft[1] = baseRgb[0];
        draft[2] = baseRgb[1];
        draft[3] = baseRgb[2];
        push();
      },
    });
    const emissiveRgb = [draft[7], draft[8], draft[9]];
    const emissiveColor = colorField({
      id: 'insp-emissive',
      label: 'Emissive color',
      rgb: emissiveRgb,
      onRgb: () => {
        draft[7] = emissiveRgb[0];
        draft[8] = emissiveRgb[1];
        draft[9] = emissiveRgb[2];
        push();
      },
    });

    const children = [
      elem('h3', { class: 'insp-title' }, `Material (${MATERIAL_KIND_LABELS[kind] || 'PBR'})`),
      baseColor,
    ];
    if (kind !== 3) {
      children.push(
        sliderField({
          id: 'insp-metallic', label: 'Metallic', unit: '0–1', min: 0, max: 1, step: 0.01, value: draft[5],
          onInput: (v) => { draft[5] = v; push(); },
        }),
        sliderField({
          id: 'insp-roughness', label: 'Roughness', unit: '0–1', min: 0, max: 1, step: 0.01, value: draft[6],
          onInput: (v) => { draft[6] = v; push(); },
        }),
        emissiveColor,
        sliderField({
          id: 'insp-emissive-strength', label: 'Emissive strength', unit: '0–16', min: 0, max: 16, step: 0.1, value: draft[10],
          onInput: (v) => { draft[10] = v; push(); },
        }),
      );
    }
    if (kind === 1) {
      children.push(
        sliderField({
          id: 'insp-grid-cell', label: 'Cell size', unit: '0.1–10', min: 0.1, max: 10, step: 0.05, value: draft[11],
          onInput: (v) => { draft[11] = v; push(); },
        }),
        sliderField({
          id: 'insp-grid-line', label: 'Line strength', unit: '0–4', min: 0, max: 4, step: 0.05, value: draft[12],
          onInput: (v) => { draft[12] = v; push(); },
        }),
        sliderField({
          id: 'insp-grid-major', label: 'Major line strength', unit: '0–4', min: 0, max: 4, step: 0.05, value: draft[13],
          onInput: (v) => { draft[13] = v; push(); },
        }),
        sliderField({
          id: 'insp-grid-fade', label: 'Fade distance', unit: '1–60', min: 1, max: 60, step: 0.5, value: draft[14],
          onInput: (v) => { draft[14] = v; push(); },
        }),
      );
    } else if (kind === 2) {
      children.push(
        sliderField({
          id: 'insp-plasma-speed', label: 'Speed', unit: '0–6', min: 0, max: 6, step: 0.05, value: draft[11],
          onInput: (v) => { draft[11] = v; push(); },
        }),
        sliderField({
          id: 'insp-plasma-scale', label: 'Spatial scale', unit: '0.1–8', min: 0.1, max: 8, step: 0.05, value: draft[12],
          onInput: (v) => { draft[12] = v; push(); },
        }),
        sliderField({
          id: 'insp-plasma-rim', label: 'Rim exponent', unit: '0.5–6', min: 0.5, max: 6, step: 0.05, value: draft[13],
          onInput: (v) => { draft[13] = v; push(); },
        }),
        sliderField({
          id: 'insp-plasma-pulse', label: 'Pulse depth', unit: '0–1', min: 0, max: 1, step: 0.01, value: draft[14],
          onInput: (v) => { draft[14] = v; push(); },
        }),
      );
    }

    const flags = draft[15] | 0;
    const alphaMode = (flags & 1) !== 0 ? 1 : (flags & 2) !== 0 ? 2 : 0;
    children.push(selectField({
      id: 'insp-alpha-mode', label: 'Alpha mode', value: alphaMode,
      options: [
        { value: 0, label: 'Opaque' },
        { value: 1, label: 'Mask' },
        { value: 2, label: 'Blend' },
      ],
      onChange: (v) => {
        draft[15] = (draft[15] & ~3) | (v === 1 ? 1 : v === 2 ? 2 : 0);
        push();
        flushNow();
        buildInspector();
      },
    }));
    if (alphaMode === 1) {
      children.push(sliderField({
        id: 'insp-alpha-cutoff', label: 'Alpha cutoff', unit: '0–1', min: 0, max: 1, step: 0.01, value: draft[21],
        onInput: (v) => { draft[21] = v; push(); },
      }));
    }
    children.push(
      checkField({
        id: 'insp-double-sided', label: 'Double-sided', checked: (flags & 4) === 0,
        onChange: (on) => { draft[15] = on ? (draft[15] & ~4) : (draft[15] | 4); push(); },
      }),
      checkField({
        id: 'insp-vertex-colors', label: 'Vertex colors', checked: (flags & 8) !== 0,
        onChange: (on) => { draft[15] = on ? (draft[15] | 8) : (draft[15] & ~8); push(); },
      }),
    );

    const texOptions = [{ value: 0, label: 'None' }];
    for (let t = 1; t <= 63; t++) {
      const info = engine.textureInfo(t);
      if (info && info.used) {
        texOptions.push({ value: t, label: `#${t} · ${info.width}×${info.height}${info.srgb ? ' · sRGB' : ''}` });
      }
    }
    const mapDefs = [
      { id: 'insp-map-albedo', label: 'Albedo map', word: 16, bit: 16 },
      { id: 'insp-map-metal-rough', label: 'Metal/rough map', word: 17, bit: 32 },
      { id: 'insp-map-normal', label: 'Normal map', word: 18, bit: 64 },
      { id: 'insp-map-occlusion', label: 'Occlusion map', word: 19, bit: 128 },
      { id: 'insp-map-emissive', label: 'Emissive map', word: 20, bit: 256 },
    ];
    for (const m of mapDefs) {
      children.push(selectField({
        id: m.id, label: m.label, value: draft[m.word] | 0, options: texOptions,
        onChange: (v) => {
          draft[m.word] = v;
          draft[15] = v > 0 ? (draft[15] | m.bit) : (draft[15] & ~m.bit);
          push();
        },
      }));
    }
    children.push(
      sliderField({
        id: 'insp-normal-scale', label: 'Normal scale', unit: '0–4', min: 0, max: 4, step: 0.05, value: draft[22],
        onInput: (v) => { draft[22] = v; push(); },
      }),
      sliderField({
        id: 'insp-occlusion-strength', label: 'Occlusion strength', unit: '0–1', min: 0, max: 1, step: 0.01, value: draft[23],
        onInput: (v) => { draft[23] = v; push(); },
      }),
    );
    const uvAxes = [
      { key: 'ox', label: 'OX', word: 24 },
      { key: 'oy', label: 'OY', word: 25 },
      { key: 'sx', label: 'SX', word: 26 },
      { key: 'sy', label: 'SY', word: 27 },
    ];
    const uvCells = uvAxes.map((a) => {
      const input = elem('input', {
        type: 'number', id: `insp-uv-${a.key}`, step: '0.01', value: fmt(draft[a.word]),
        'aria-label': `UV ${a.label}`,
      });
      input.addEventListener('input', () => {
        if (input.value === '') return;
        const raw = Number(input.value);
        if (!Number.isFinite(raw)) return;
        draft[a.word] = raw;
        push();
      });
      input.addEventListener('change', flushNow);
      return elem('label', { class: 'vec-cell' }, elem('span', { class: 'axis', 'aria-hidden': 'true' }, a.label), input);
    });
    children.push(elem(
      'div', { class: 'field' },
      elem('div', { class: 'field-head' }, elem('span', { class: 'field-label' }, 'UV transform')),
      elem('div', { class: 'vec-row uv-row' }, ...uvCells),
    ));

    const albedoId = draft[16] | 0;
    if (albedoId > 0) {
      const sp = engine.textureSamplerInfo(albedoId) || [0, 0, 1, 5];
      const wrapOpts = [['0', 'Repeat'], ['1', 'Clamp'], ['2', 'Mirror']];
      const defs = [
        { label: 'Wrap S', idx: 0, opts: wrapOpts },
        { label: 'Wrap T', idx: 1, opts: wrapOpts },
        { label: 'Mag', idx: 2, opts: [['0', 'Nearest'], ['1', 'Linear']] },
        { label: 'Min', idx: 3, opts: [['0', 'Nearest'], ['1', 'Linear'], ['2', 'N mip N'], ['3', 'L mip N'], ['4', 'N mip L'], ['5', 'L mip L']] },
      ];
      const cells = defs.map((d) => {
        const sel = elem('select', { class: 'input', 'aria-label': `Sampler ${d.label}` },
          ...d.opts.map(([v, t]) => elem('option', { value: v }, t)));
        sel.value = String(sp[d.idx] | 0);
        sel.addEventListener('change', () => {
          pushUndo('sampler');
          const cur = engine.textureSamplerInfo(albedoId) || [0, 0, 1, 5];
          cur[d.idx] = Number(sel.value);
          check(engine.textureSetSampler(albedoId, cur[0], cur[1], cur[2], cur[3]));
        });
        return elem('label', { class: 'vec-cell' }, elem('span', { class: 'axis', 'aria-hidden': 'true' }, d.label), sel);
      });
      children.push(elem(
        'div', { class: 'field' },
        elem('div', { class: 'field-head' }, elem('span', { class: 'field-label' }, 'Sampler (albedo)')),
        elem('div', { class: 'vec-row uv-row' }, ...cells),
      ));
    }

    return elem('section', { class: 'insp-section' }, children);
  }

  function bodySpecForEntity(e) {
    const info = engine.meshInfo(e[1] | 0);
    const kind = meshKindFromInfo(info);
    const sx = Math.max(Math.abs(e[15]), 0.01);
    const sy = Math.max(Math.abs(e[16]), 0.01);
    const sz = Math.max(Math.abs(e[17]), 0.01);
    if (kind === 'plane') {
      return new Float32Array([0, 2, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0, 0]);
    }
    if (kind === 'sphere') {
      const r = 0.5 * Math.max(sx, sy, sz);
      return new Float32Array([1, 0, r, 0, 0, 0, 1.0, 0.5, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]);
    }
    if (!info) return null;
    const hx = Math.max(Math.abs(info.min[0]), Math.abs(info.max[0]), 1e-3) * sx;
    const hy = Math.max(Math.abs(info.min[1]), Math.abs(info.max[1]), 1e-3) * sy;
    const hz = Math.max(Math.abs(info.min[2]), Math.abs(info.max[2]), 1e-3) * sz;
    return new Float32Array([1, 1, 0, hx, hy, hz, 1.0, 0.5, 0.5, 0.02, 0.05, 0, 0, 0, 0, 0]);
  }

  function buildPhysicsSection(sel, e) {
    const sec = elem('section', { class: 'insp-section' }, elem('h3', { class: 'insp-title' }, 'Physics'));
    if (e[5] < 0.5) {
      sec.append(elem('p', { class: 'insp-note' }, 'This entity has no physics body.'));
      sec.append(button({
        id: 'btn-body-add',
        label: 'Add physics body',
        icon: 'plus',
        title: 'Build a physics body from the mesh shape',
        onClick: () => {
          const fresh = engine.entityRead(sel);
          if (!fresh || fresh[0] !== 1) return;
          const spec = bodySpecForEntity(fresh);
          if (!spec) {
            app.notify('Could not determine a body shape from this mesh.', 'error');
            return;
          }
          pushUndo("body");
          pushUndo("body");
        check(engine.entitySetBody(sel, spec));
          buildInspector();
          app.notify('Physics body added.');
        },
      }));
      return sec;
    }

    const shape = e[7] | 0;
    const draft = {
      kind: e[6] | 0,
      mass: e[22],
      restitution: e[23],
      friction: e[24],
      linDamp: e[25],
      angDamp: e[26],
      omega: [e[27], e[28], e[29]],
    };
    state.omega = draft.omega;
    state.omegaSel = sel;

    function pushBody() {
      schedule(`body:${sel}`, () => {
        const cur = engine.entityRead(sel);
        if (!cur || cur[0] !== 1 || cur[5] < 0.5) return;
        const spec = new Float32Array([
          draft.kind, cur[7] | 0, cur[18], cur[19], cur[20], cur[21],
          draft.mass, draft.restitution, draft.friction, draft.linDamp, draft.angDamp,
          draft.omega[0], draft.omega[1], draft.omega[2], 0, 0,
        ]);
        check(engine.entitySetBody(sel, spec));
      });
    }

    const kindSel = elem('select', { id: 'insp-body-kind', class: 'input' });
    BODY_KIND_LABELS.forEach((label, i) => kindSel.append(elem('option', { value: String(i) }, label)));
    kindSel.value = String(draft.kind);
    if (shape === 2) kindSel.disabled = true;
    kindSel.addEventListener('change', () => {
      runOp(() => {
        draft.kind = Number(kindSel.value);
        if (draft.kind === 1 && !(draft.mass > 0)) draft.mass = 1;
        pushBody();
        flushNow();
        buildInspector();
      });
    });
    sec.append(elem('div', { class: 'field' }, elem('label', { for: 'insp-body-kind', class: 'field-label' }, 'Type'), kindSel));

    if (draft.kind === 1) {
      sec.append(sliderField({
        id: 'insp-mass', label: 'Mass', unit: 'kg (0.01–1000)', min: 0.01, max: 1000, step: 0.1, value: draft.mass,
        onInput: (v) => { draft.mass = v; pushBody(); },
      }));
    }
    sec.append(sliderField({
      id: 'insp-restitution', label: 'Restitution', unit: '0–1', min: 0, max: 1, step: 0.01, value: draft.restitution,
      onInput: (v) => { draft.restitution = v; pushBody(); },
    }));
    sec.append(sliderField({
      id: 'insp-friction', label: 'Friction', unit: '0–2', min: 0, max: 2, step: 0.01, value: draft.friction,
      onInput: (v) => { draft.friction = v; pushBody(); },
    }));
    sec.append(sliderField({
      id: 'insp-lin-damp', label: 'Linear damping', unit: '0–10', min: 0, max: 10, step: 0.01, value: draft.linDamp,
      onInput: (v) => { draft.linDamp = v; pushBody(); },
    }));
    sec.append(sliderField({
      id: 'insp-ang-damp', label: 'Angular damping', unit: '0–10', min: 0, max: 10, step: 0.01, value: draft.angDamp,
      onInput: (v) => { draft.angDamp = v; pushBody(); },
    }));
    sec.append(vec3Field({
      id: 'insp-omega', label: 'Angular velocity', unit: 'rad/s', step: 0.05, values: draft.omega, disabled: draft.kind === 0,
      onInput: (i, v) => { draft.omega[i] = v; pushBody(); },
    }));

    let shapeText = BODY_SHAPE_LABELS[shape] || String(shape);
    if (shape === 0) shapeText += ` · radius ${fmt(e[18], 3)} m`;
    else if (shape === 1) shapeText += ` · half extents ${fmt(e[19], 3)} × ${fmt(e[20], 3)} × ${fmt(e[21], 3)} m`;
    sec.append(elem('div', { class: 'field' }, elem('div', { class: 'field-head' }, elem('span', { class: 'field-label' }, 'Shape')), elem('div', { class: 'readonly-value' }, shapeText)));
    sec.append(button({
      id: 'btn-body-remove',
      label: 'Remove physics body',
      icon: 'trash-2',
      danger: true,
      title: 'Remove the physics body',
      onClick: () => {
        pushUndo("body");
        check(engine.entityClearBody(sel));
        buildInspector();
        app.notify('Physics body removed.');
      },
    }));
    return sec;
  }

  function buildSimulationSection() {
    const st = engine.worldState();
    return elem(
      'section',
      { class: 'insp-section' },
      elem('h3', { class: 'insp-title' }, 'Simulation'),
      sliderField({
        id: 'insp-gravity-y', label: 'Gravity Y', unit: 'm/s² (-30 to 0)', min: -30, max: 0, step: 0.1, value: st[4],
        onInput: (v) => schedule('sim:gravity', () => check(engine.setGravity(0, v, 0))),
      }),
      sliderField({
        id: 'insp-restitution-scale', label: 'Restitution scale', unit: '0–1.5', min: 0, max: 1.5, step: 0.01, value: st[2],
        onInput: (v) => schedule('sim:restitution', () => check(engine.setRestitutionScale(v))),
      }),
      sliderField({
        id: 'insp-time-scale', label: 'Time scale', unit: '0–2', min: 0, max: 2, step: 0.01, value: st[1],
        onInput: (v) => schedule('sim:timescale', () => check(engine.setTimeScale(v))),
      }),
      checkField({
        id: 'insp-pulse', label: 'Enable pulse', checked: st[7] !== 0,
        onChange: (v) => schedule('sim:pulse', () => check(engine.setPulse(v))),
      }),
    );
  }

  function orbitViewInfo() {
    for (let i = 0; i < MAX_CAMERA_SLOTS; i++) {
      const info = engine.cameraInfo(i);
      if (info && Math.round(info[0]) === 0) return info;
    }
    return null;
  }

  function addCamera(kind) {
    const view = orbitViewInfo();
    pushUndo("camera");
    const idx = check(engine.cameraAdd(kind, 0));
    if (view) {
      const info = engine.cameraInfo(idx);
      const rc = engine.cameraSetTransform(
        idx,
        view[4], view[5], view[6],
        view[7], view[8], view[9],
        view[10], view[11], view[12],
        info ? info[13] : 6,
      );
      if (rc < 0) throw new EngineError(rc);
    }
    pushUndo("camera");
    check(engine.cameraSetActive(idx));
    flushNow();
    buildInspector();
    app.notify(`${CAMERA_KIND_LABELS[kind]} camera added.`);
  }

  function matchOrbitView(idx) {
    const view = orbitViewInfo();
    const info = engine.cameraInfo(idx);
    if (!view || !info) return;
    check(engine.cameraSetTransform(
      idx,
      view[4], view[5], view[6],
      view[7], view[8], view[9],
      view[10], view[11], view[12],
      info[13],
    ));
    flushNow();
    buildInspector();
    app.notify('Camera matched the orbit view.');
  }

  function buildCamerasSection() {
    const count = engine.cameraCount();
    const sec = elem('section', { class: 'insp-section' }, elem('h3', { class: 'insp-title' }, `Cameras (${count})`));
    const list = elem('div', { class: 'item-list' });
    for (let i = 0; i < MAX_CAMERA_SLOTS; i++) {
      const info = engine.cameraInfo(i);
      if (!info) continue;
      const kind = Math.round(info[0]);
      const isActive = info[2] >= 0.5;
      const useBtn = button({
        id: `btn-cam-use-${i}`,
        label: isActive ? 'Active' : 'Use',
        title: isActive ? 'Active camera' : 'Make this the active camera',
        onClick: () => {
          pushUndo("camera");
          check(engine.cameraSetActive(i));
          flushNow();
          buildInspector();
          app.notify(`Active camera: ${CAMERA_KIND_LABELS[kind]} #${i}.`);
        },
      });
      useBtn.disabled = isActive;
      const delBtn = button({
        id: `btn-cam-remove-${i}`,
        label: 'Remove',
        icon: 'trash-2',
        danger: true,
        title: count > 1 ? 'Remove this camera' : 'The last camera cannot be removed',
        onClick: () => {
          pushUndo("camera");
          check(engine.cameraRemove(i));
          flushNow();
          buildInspector();
          app.notify('Camera removed.');
        },
      });
      delBtn.disabled = count <= 1;
      list.append(elem(
        'div',
        { class: `item-row${isActive ? ' item-row-active' : ''}` },
        elem('span', { class: 'item-label' }, `${CAMERA_KIND_LABELS[kind]} #${i}`),
        useBtn,
        delBtn,
      ));
      if (isActive && kind === 2) {
        list.append(sliderField({
          id: `insp-cam-${i}-ortho`, label: 'Ortho height', unit: 'm (0.5–40)', min: 0.5, max: 40, step: 0.1, value: info[13],
          onInput: (v) => schedule(`cam:${i}`, () => check(engine.cameraSetOrtho(i, v, info[11], info[12]))),
        }));
      } else if (isActive && kind === 1) {
        const fovDeg = (info[10] * 180) / Math.PI;
        list.append(sliderField({
          id: `insp-cam-${i}-fov`, label: 'Field of view', unit: 'deg (10–150)', min: 10, max: 150, step: 1, value: fovDeg,
          onInput: (v) => schedule(`cam:${i}`, () => check(engine.cameraSetTransform(
            i, info[4], info[5], info[6], info[7], info[8], info[9], (v * Math.PI) / 180, info[11], info[12], info[13],
          ))),
        }));
      } else if (isActive && kind === 0) {
        list.append(elem('p', { class: 'insp-note' }, 'Use the viewport to orbit, pan, and zoom.'));
      }
      if (isActive && kind !== 0 && orbitViewInfo()) {
        list.append(elem(
          'div',
          { class: 'btn-row' },
          button({ id: `btn-cam-match-${i}`, label: 'Match orbit view', icon: 'orbit', title: 'Copy the orbit camera position and angles', onClick: () => matchOrbitView(i) }),
        ));
      }
    }
    sec.append(
      list,
      elem(
        'div',
        { class: 'btn-row' },
        button({ id: 'btn-cam-add-persp', label: 'Add perspective', icon: 'plus', title: 'Add a perspective camera', onClick: () => addCamera(1) }),
        button({ id: 'btn-cam-add-ortho', label: 'Add orthographic', icon: 'plus', title: 'Add an orthographic camera', onClick: () => addCamera(2) }),
      ),
    );
    return sec;
  }

  function addSpotLight() {
    const spec = new Float32Array(24);
    spec[0] = 2;
    spec[1] = 2.5; spec[2] = 4.0; spec[3] = 2.5;
    spec[4] = 1.0; spec[5] = 0.95; spec[6] = 0.85;
    spec[7] = 30.0;
    spec[8] = 14.0;
    spec[11] = -2.5; spec[12] = -3.0; spec[13] = -2.5;
    spec[14] = Math.cos((18 * Math.PI) / 180);
    spec[15] = Math.cos((32 * Math.PI) / 180);
    pushUndo("light");
    check(engine.lightAdd(spec));
    flushNow();
    buildInspector();
    app.notify('Spot light added.');
  }

  function addHemiLight() {
    const spec = new Float32Array(24);
    spec[0] = 3;
    spec[4] = 0.5; spec[5] = 0.65; spec[6] = 0.9;
    spec[7] = 0.6;
    spec[11] = 0.25; spec[12] = 0.2; spec[13] = 0.15;
    check(engine.lightAdd(spec));
    flushNow();
    buildInspector();
    app.notify('Hemisphere light added.');
  }

  function buildLightsSection() {
    const count = engine.lightCount();
    const sec = elem('section', { class: 'insp-section' }, elem('h3', { class: 'insp-title' }, 'Lights'));
    let activeCount = 0;
    for (let i = 0; i < count; i++) {
      const spec = engine.lightRead(i);
      if (!spec) continue;
      activeCount++;
      const kind = Math.round(spec[0]);
      const draft = Float32Array.from(spec);
      function push() {
        schedule(`light:${i}`, () => check(engine.lightSet(i, draft)));
      }
      const card = elem('div', { class: 'item-card' });
      card.append(
        elem(
          'div',
          { class: 'item-row' },
          elem('span', { class: 'item-label' }, `${LIGHT_KIND_LABELS[kind]} #${i}`),
          button({
            id: `btn-light-remove-${i}`,
            label: 'Remove',
            icon: 'trash-2',
            danger: true,
            title: 'Remove this light',
            onClick: () => {
              pushUndo("light");
              check(engine.lightRemove(i));
              flushNow();
              buildInspector();
              app.notify('Light removed.');
            },
          }),
        ),
      );
      const color = [draft[4], draft[5], draft[6]];
      card.append(colorField({
        id: `insp-light-${i}-color`,
        label: kind === 3 ? 'Sky color' : 'Color',
        rgb: color,
        onRgb: () => { draft[4] = color[0]; draft[5] = color[1]; draft[6] = color[2]; push(); },
      }));
      if (kind === 3) {
        const ground = [draft[11], draft[12], draft[13]];
        card.append(colorField({
          id: `insp-light-${i}-ground`,
          label: 'Ground color',
          rgb: ground,
          onRgb: () => { draft[11] = ground[0]; draft[12] = ground[1]; draft[13] = ground[2]; push(); },
        }));
      }
      const maxIntensity = kind === 0 || kind === 3 ? 10 : 100;
      card.append(sliderField({
        id: `insp-light-${i}-intensity`,
        label: 'Intensity',
        unit: `0–${maxIntensity}`,
        min: 0,
        max: maxIntensity,
        step: kind === 0 || kind === 3 ? 0.05 : 0.5,
        value: draft[7],
        onInput: (v) => { draft[7] = v; push(); },
      }));
      if (kind === 0 || kind === 2) {
        card.append(checkField({
          id: `insp-light-${i}-shadow`,
          label: 'Cast shadow',
          checked: draft[9] >= 0.5,
          onChange: (v) => { draft[9] = v ? 1 : 0; push(); },
        }));
      }
      sec.append(card);
    }
    if (activeCount === 0) sec.append(elem('p', { class: 'insp-note' }, 'No lights.'));
    sec.append(
      elem(
        'div',
        { class: 'btn-row' },
        button({ id: 'btn-light-add-spot', label: 'Add spot', icon: 'plus', title: 'Add a spot light', onClick: () => addSpotLight() }),
        button({ id: 'btn-light-add-hemi', label: 'Add hemisphere', icon: 'plus', title: 'Add a hemisphere light', onClick: () => addHemiLight() }),
      ),
    );
    return sec;
  }

  function buildInspector(resetScroll = false) {
    if (!inspectorBody) return;
    state.trs = null;
    state.omega = null;
    const scrollTop = resetScroll ? 0 : inspectorBody.scrollTop;
    inspectorBody.replaceChildren();

    if (selection >= 0) {
      const e = engine.entityRead(selection);
      if (e && e[0] === 1) {
        const name = engine.entityName(selection);
        const nameInput = elem('input', {
          type: 'text',
          id: 'insp-name',
          class: 'input',
          value: typeof name === 'string' ? name : '',
          maxlength: '64',
          autocomplete: 'off',
          spellcheck: 'false',
        });
        nameInput.value = typeof name === 'string' ? name : '';
        function commitName() {
          const cur = engine.entityName(selection);
          if (nameInput.value === cur) return;
          if (nameInput.value.trim() === '') {
            nameInput.value = typeof cur === 'string' ? cur : '';
            app.notify('Name cannot be empty.', 'error');
            return;
          }
          const rc = engine.entitySetName(selection, nameInput.value);
          if (rc < 0) {
            nameInput.value = typeof cur === 'string' ? cur : '';
            app.notify(errorMessage(rc), 'error');
            return;
          }
          buildSceneList();
        }
        nameInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            nameInput.blur();
          }
        });
        nameInput.addEventListener('change', commitName);
        const hasMesh = e[33] >= 0.5;
        const entitySections = [
          elem('section', { class: 'insp-section' }, elem('div', { class: 'field' }, elem('label', { for: 'insp-name', class: 'field-label' }, 'Name'), nameInput)),
          buildTransformSection(selection, e),
          buildHierarchySection(selection, e),
          elem(
            'section',
            { class: 'insp-section' },
            elem('h3', { class: 'insp-title' }, 'Display'),
            checkField({
              id: 'insp-visible', label: 'Visible', checked: e[3] !== 0,
              onChange: (v) => schedule(`flags:${selection}`, () => {
                const cur = engine.entityRead(selection);
                if (!cur || cur[0] !== 1) return;
                check(engine.entitySetFlags(selection, v, cur[4] !== 0));
                applyFlags(selection, v, cur[4] !== 0);
              }),
            }),
            hasMesh ? checkField({
              id: 'insp-shadow', label: 'Cast shadow', checked: e[4] !== 0,
              onChange: (v) => schedule(`flags:${selection}`, () => {
                const cur = engine.entityRead(selection);
                if (!cur || cur[0] !== 1) return;
                check(engine.entitySetFlags(selection, cur[3] !== 0, v));
                applyFlags(selection, cur[3] !== 0, v);
              }),
            }) : null,
          ),
        ];
        if (hasMesh) {
          entitySections.push(buildRenderingSection(selection, e), buildMaterialSection(selection, e), buildPhysicsSection(selection, e));
        } else {
          entitySections.push(elem(
            'section',
            { class: 'insp-section' },
            elem('h3', { class: 'insp-title' }, 'Group'),
            elem('p', { class: 'insp-note' }, 'Group nodes have no mesh. Transforms and visibility apply to child entities.'),
          ));
        }
        inspectorBody.append(...entitySections);
      } else {
        inspectorBody.append(elem('p', { class: 'insp-empty' }, 'Select an entity'));
      }
    } else {
      inspectorBody.append(elem('p', { class: 'insp-empty' }, 'Select an entity'));
    }
    inspectorBody.append(buildSimulationSection(), buildCamerasSection(), buildLightsSection());
    inspectorBody.scrollTop = scrollTop;
  }

  // ---- 動的な値の追従（物理実行中） ----

  function setIfIdle(id, value, digits = 4) {
    const el = document.getElementById(id);
    if (!el || document.activeElement === el) return;
    const s = fmt(value, digits);
    if (el.value !== s) el.value = s;
  }

  function refreshDynamic() {
    const st = engine.worldState();
    const simBusy = document.activeElement instanceof Element && inspectorBody && inspectorBody.contains(document.activeElement);
    if (!simBusy) {
      if (!pending.has('sim:gravity')) setIfIdle('insp-gravity-y', st[4], 4);
      if (!pending.has('sim:restitution')) setIfIdle('insp-restitution-scale', st[2], 4);
      if (!pending.has('sim:timescale')) setIfIdle('insp-time-scale', st[1], 4);
      const pulse = document.getElementById('insp-pulse');
      if (pulse) pulse.checked = st[7] !== 0;
    }
    if (selection < 0) return;
    const e = engine.entityRead(selection);
    if (!e || e[0] !== 1) {
      app.setSelection(-1, 'refresh');
      return;
    }
    applyFlags(selection, e[3] !== 0, e[4] !== 0);
    if (simBusy) return;
    const trs = state.trs;
    if (trs && state.trsSel === selection && !pending.has(`trs:${selection}`)) {
      const euler = eulerDegFromQuat([e[11], e[12], e[13], e[14]]);
      const next = { pos: [e[8], e[9], e[10]], euler, scale: [e[15], e[16], e[17]] };
      const axes = ['x', 'y', 'z'];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(trs.pos[i] - next.pos[i]) > 1e-5) {
          trs.pos[i] = next.pos[i];
          setIfIdle(`insp-pos-${axes[i]}`, next.pos[i]);
        }
        if (Math.abs(trs.euler[i] - next.euler[i]) > 1e-3) {
          trs.euler[i] = next.euler[i];
          setIfIdle(`insp-rot-${axes[i]}`, next.euler[i], 2);
        }
        if (Math.abs(trs.scale[i] - next.scale[i]) > 1e-5) {
          trs.scale[i] = next.scale[i];
          setIfIdle(`insp-scale-${axes[i]}`, next.scale[i]);
        }
      }
    }
    const omega = state.omega;
    if (omega && state.omegaSel === selection && !pending.has(`body:${selection}`) && e[5] >= 0.5 && (e[6] | 0) !== 0) {
      const axes = ['x', 'y', 'z'];
      for (let i = 0; i < 3; i++) {
        const cur = e[27 + i];
        if (Math.abs(omega[i] - cur) > 1e-4) {
          omega[i] = cur;
          setIfIdle(`insp-omega-${axes[i]}`, cur);
        }
      }
    }
  }

  let pollRaf = 0;
  let lastPoll = 0;
  function poll(now) {
    pollRaf = window.requestAnimationFrame(poll);
    if (app.mode !== 'editor') return;
    if (now - lastPoll < 150) return;
    lastPoll = now;
    refreshDynamic();
  }
  pollRaf = window.requestAnimationFrame(poll);

  // ---- ファイル操作 ----

  const SCENE_SLOTS_KEY = 'bloodstone.sceneSlots.v1';
  const SCENE_SLOTS_MAX = 8;

  function slotsRead() {
    try {
      const raw = localStorage.getItem(SCENE_SLOTS_KEY);
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (err) {
      return {};
    }
  }

  function slotsWrite(slots) {
    try {
      localStorage.setItem(SCENE_SLOTS_KEY, JSON.stringify(slots));
      return true;
    } catch (err) {
      app.notify('Storage is full. The slot was not saved.');
      return false;
    }
  }

  function b64FromBytes(bytes) {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(s);
  }

  function bytesFromB64(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
    return out;
  }

  function closeSlotsMenu() {
    const menu = document.getElementById('scene-slots-menu');
    const btn = document.getElementById('btn-scenes');
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function renderSceneSlots() {
    const list = document.getElementById('scene-slot-list');
    if (!list) return;
    list.textContent = '';
    const slots = slotsRead();
    const names = Object.keys(slots);
    if (names.length === 0) {
      list.append(elem('div', { class: 'scene-slot-empty', text: 'No slots yet.' }));
      return;
    }
    for (const name of names) {
      let size = 0;
      try {
        size = atob(slots[name]).length;
      } catch (err) {
        size = -1;
      }
      const loadBtn = button({
        label: 'Load',
        title: `Load "${name}"`,
        onClick: () => {
          const raw = slotsRead()[name];
          if (!raw) {
            app.notify('The slot no longer exists.');
            renderSceneSlots();
            return;
          }
          flushNow();
          pushUndo('scene-slot-load');
          const count = engine.sceneLoad(bytesFromB64(raw));
          if (count < 0) throw new EngineError(count);
          app.setSelection(-1, 'load');
          buildSceneList();
          buildInspector();
          closeSlotsMenu();
          app.notify(`Loaded scene slot "${name}" (${count} items).`);
        },
      });
      const delBtn = button({
        label: 'Del',
        title: `Delete "${name}"`,
        danger: true,
        onClick: () => {
          const slotsNow = slotsRead();
          delete slotsNow[name];
          slotsWrite(slotsNow);
          renderSceneSlots();
          app.notify(`Deleted scene slot "${name}".`);
        },
      });
      loadBtn.setAttribute('data-load-slot', name);
      delBtn.setAttribute('data-del-slot', name);
      list.append(elem(
        'div',
        { class: 'scene-slot-row', dataset: { name } },
        elem('span', { class: 'scene-slot-name', title: name, text: name }),
        elem('span', { class: 'scene-slot-size', text: size >= 0 ? `${size} B` : 'bad' }),
        loadBtn,
        delBtn,
      ));
    }
  }

  function attachSceneSlots(actionsEl) {
    const wrap = elem('div', { class: 'add-menu' });
    const btn = elem('button', {
      type: 'button',
      class: 'btn',
      id: 'btn-scenes',
      title: 'Named scene slots (kept in this browser)',
      'aria-haspopup': 'true',
      'aria-expanded': 'false',
    }, elem('span', { text: 'Scenes' }));
    const menu = elem('div', {
      class: 'add-menu-list scene-slots-menu',
      id: 'scene-slots-menu',
      role: 'menu',
      'aria-label': 'Scene slots',
      hidden: true,
    });
    const nameInput = elem('input', {
      type: 'text',
      id: 'scene-slot-name',
      class: 'input',
      placeholder: 'slot name',
      maxlength: '48',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Scene slot name',
    });
    const captureBtn = button({
      id: 'scene-slot-capture',
      label: 'Capture',
      title: 'Store the current scene in a named slot',
      onClick: () => {
        flushNow();
        const slots = slotsRead();
        let name = (nameInput.value || '').trim();
        if (!name) {
          let n = 1;
          while (slots[`scene-${n}`]) n += 1;
          name = `scene-${n}`;
        }
        if (!slots[name] && Object.keys(slots).length >= SCENE_SLOTS_MAX) {
          app.notify(`Scene slots are full (${SCENE_SLOTS_MAX}). Delete one first.`);
          return;
        }
        const bytes = engine.sceneSave();
        slots[name] = b64FromBytes(bytes);
        if (slotsWrite(slots)) {
          nameInput.value = '';
          renderSceneSlots();
          app.notify(`Captured scene slot "${name}".`);
        }
      },
    });
    const row0 = elem('div', { class: 'scene-slot-capture' }, nameInput, captureBtn);
    const listEl = elem('div', { id: 'scene-slot-list', class: 'scene-slot-list' });
    menu.append(row0, listEl);
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const open = !menu.hidden;
      menu.hidden = open;
      btn.setAttribute('aria-expanded', String(!open));
      if (!open) renderSceneSlots();
    });
    menu.addEventListener('click', (ev) => ev.stopPropagation());
    wrap.append(btn, menu);
    actionsEl.prepend(wrap);
    document.addEventListener('click', () => closeSlotsMenu());
    renderSceneSlots();
  }

  function attachTopbar() {
    const newBtn = document.getElementById('btn-new');
    const loadBtn = document.getElementById('btn-load');
    const saveBtn = document.getElementById('btn-save');
    if (newBtn) {
      newBtn.addEventListener('click', () => runOp(() => {
        flushNow();
        pushUndo("new");
        check(engine.sceneDefault());
        app.setSelection(-1, 'new');
        buildSceneList();
        buildInspector();
        app.notify('Created a new scene.');
      }));
    }
    if (loadBtn) {
      loadBtn.addEventListener('click', () => {
        pickFile('.bscene', (bytes) => {
          flushNow();
          pushUndo("load");
          const count = engine.sceneLoad(bytes);
          if (count < 0) throw new EngineError(count);
          app.setSelection(-1, 'load');
          buildSceneList();
          buildInspector();
          app.notify(`Loaded scene (${count} items).`);
        });
      });
    }
    if (saveBtn) {
      saveBtn.addEventListener('click', () => runOp(() => {
        flushNow();
        const bytes = engine.sceneSave();
        downloadBytes('scene.bscene', bytes, 'application/json');
        app.notify('Saved scene (scene.bscene).');
      }));
    }
    const fileActions = document.querySelector('.file-actions');
    if (fileActions) attachSceneSlots(fileActions);
  }

  // ---- 公開ハンドル ----

  function onSelectionChanged(next, source) {
    selection = next;
    closeAddMenu();
    buildSceneList();
    buildInspector(true);
    if (selection >= 0 && (source === 'pick' || source === 'list' || source === 'add')) {
      const row = sceneBody ? sceneBody.querySelector(`.entity-row[data-index="${selection}"]`) : null;
      if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    }
  }

  function onModeChanged(mode) {
    closeAddMenu();
    if (mode === 'editor') {
      buildSceneList();
      buildInspector();
    } else {
      flushNow();
    }
  }

  function deleteSelected() {
    if (selection >= 0) deleteEntity(selection);
  }

  attachTopbar();
  buildSceneList();
  buildInspector();

  function recordUndo(key) {
    pushUndo(key);
  }
  function onExternalTransform(sel) {
    if (state.trsSel !== sel || !state.trs) return;
    const e = engine.entityRead(sel);
    if (!e) return;
    state.trs.pos = [e[8], e[9], e[10]];
    state.trs.euler = eulerDegFromQuat([e[11], e[12], e[13], e[14]], state.trsOrder);
    state.trs.scale = [e[15], e[16], e[17]];
    buildInspector();
  }
  return { onSelectionChanged, onModeChanged, deleteSelected, recordUndo, onExternalTransform };
}
