// M11 LightProbe engine API: SH9 set / read / clear / active.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Engine, BS_OK, BS_ERR_BUFFER_TOO_SMALL, BS_ERR_RANGE } from "../web/wasm.js";

const wasm = fs.readFileSync(new URL("../dist/bloodstone.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(wasm, {});
const fresh = () => new Engine(instance);

test("lightprobe set / read / clear / active", () => {
  const e = fresh();
  assert.equal(e.lightprobeActive(), 0);
  const sh = new Float32Array(27);
  for (let i = 0; i < 27; i++) sh[i] = (i + 1) * 0.1;
  assert.equal(e.lightprobeSet(sh), BS_OK);
  assert.equal(e.lightprobeActive(), 1);
  const read = e.lightprobeRead();
  assert.equal(read.length, 27);
  for (let i = 0; i < 27; i++) assert.ok(Math.abs(read[i] - sh[i]) < 1e-6, `sh[${i}]`);
  assert.equal(e.lightprobeClear(), BS_OK);
  assert.equal(e.lightprobeActive(), 0);
  const zero = e.lightprobeRead();
  for (let i = 0; i < 27; i++) assert.equal(zero[i], 0);
});

test("lightprobe rejects short buffer and NaN", () => {
  const e = fresh();
  assert.equal(e.lightprobeSet(new Float32Array(26)), BS_ERR_BUFFER_TOO_SMALL);
  const bad = new Float32Array(27);
  bad[5] = NaN;
  assert.equal(e.lightprobeSet(bad), BS_ERR_RANGE);
  assert.equal(e.lightprobeActive(), 0);
});

test("lightprobe reaches the frame via section pair 120/121", () => {
  const e = fresh();
  const sh = new Float32Array(27);
  for (let i = 0; i < 27; i++) sh[i] = (i % 7) * 0.05 + 0.1;
  assert.equal(e.lightprobeSet(sh), BS_OK);
  const frame = e.buildFrameView(800, 600, 0);
  assert.equal(frame[120], 130880);
  assert.equal(frame[121], 28);
  assert.equal(frame[130880], 1);
  for (let i = 0; i < 27; i++) assert.ok(Math.abs(frame[130881 + i] - sh[i]) < 1e-6, `frame sh[${i}]`);
  assert.equal(e.lightprobeClear(), BS_OK);
  const f2 = e.buildFrameView(800, 600, 0);
  assert.equal(f2[120], 0);
  assert.equal(f2[121], 0);
});

test("lightprobe survives .bscene save / load roundtrip", () => {
  const e = fresh();
  const sh = new Float32Array(27);
  for (let i = 0; i < 27; i++) sh[i] = 0.2 + 0.05 * Math.sin(i * 1.7);
  assert.equal(e.lightprobeSet(sh), BS_OK);
  const saved = new Uint8Array(e.sceneSave());
  const text = new TextDecoder().decode(saved);
  assert.ok(text.includes('"version":13'), "scene v13");
  assert.ok(text.includes('"lightprobe"'), "lightprobe key");
  const e2 = fresh();
  assert.ok(e2.sceneLoad(saved) >= 0);
  assert.equal(e2.lightprobeActive(), 1);
  const back = e2.lightprobeRead();
  for (let i = 0; i < 27; i++) assert.ok(Math.abs(back[i] - sh[i]) < 1e-5, `sh[${i}]`);
});

test("scene without lightprobe key loads with probe off", () => {
  const e = fresh();
  const sh = new Float32Array(27).fill(0.3);
  assert.equal(e.lightprobeSet(sh), BS_OK);
  let text = new TextDecoder().decode(e.sceneSave());
  text = text.replace(/,"lightprobe":\{"active":1,"sh":\[[^\]]*\]\}/, "");
  assert.ok(!text.includes("lightprobe"));
  const e2 = fresh();
  assert.ok(e2.sceneLoad(new TextEncoder().encode(text)) >= 0);
  assert.equal(e2.lightprobeActive(), 0);
});

test("sceneClear resets the probe", () => {
  const e = fresh();
  assert.equal(e.lightprobeSet(new Float32Array(27).fill(0.25)), BS_OK);
  assert.equal(e.lightprobeActive(), 1);
  e.sceneClear();
  assert.equal(e.lightprobeActive(), 0);
});