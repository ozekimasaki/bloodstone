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