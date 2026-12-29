import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadImageDecoder,
  createImageDecoder,
  IMAGE_ERR_FORMAT,
  IMAGE_ERR_RANGE,
  IMAGE_ERR_BUFFER_TOO_SMALL,
} from "../web/image_decode.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WASM_BYTES = fs.readFileSync(path.join(ROOT, "dist", "image_decode.wasm"));
const IMAGES = path.join(ROOT, "tests", "fixtures", "images");

const SAMPLE_PNG_W = 16;
const SAMPLE_PNG_H = 16;
const SAMPLE_PNG_FNV = 0x09300bd0;
// Expected straight RGBA8 pixels from Pillow's decode of sample.png.
const SAMPLE_PNG_PIXELS = [
  [0, 0, 0, 0, 0, 0],
  [3, 4, 51, 68, 73, 128],
  [5, 7, 85, 119, 126, 128],
  [8, 9, 136, 153, 173, 128],
  [10, 2, 170, 34, 96, 128],
  [15, 15, 255, 255, 44, 0],
];

const SAMPLE_JPG_W = 32;
const SAMPLE_JPG_H = 32;
const JPG_MAE_LIMIT = 3;

function fnv1a(bytes) {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

async function makeDecoder() {
  const result = await WebAssembly.instantiate(WASM_BYTES, {});
  return { result, decoder: createImageDecoder(result) };
}

test('wasm module has no imports and expected exports', async () => {
  const mod = await WebAssembly.compile(WASM_BYTES);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const names = WebAssembly.Module.exports(mod).map((e) => e.name);
  for (const required of ['bs_decode_image', 'bs_alloc', 'bs_reset', 'memory']) {
    assert.ok(names.includes(required), `missing export ${required}`);
  }
  assert.equal(IMAGE_ERR_FORMAT, -1);
  assert.equal(IMAGE_ERR_RANGE, -3);
  assert.equal(IMAGE_ERR_BUFFER_TOO_SMALL, -5);
});

test('PNG decodes to exact straight RGBA8 pixels', async () => {
  const { decoder } = await makeDecoder();
  const png = fs.readFileSync(path.join(IMAGES, 'sample.png'));
  const img = decoder.decode(png);
  assert.equal(img.width, SAMPLE_PNG_W);
  assert.equal(img.height, SAMPLE_PNG_H);
  assert.equal(img.data.length, SAMPLE_PNG_W * SAMPLE_PNG_H * 4);
  assert.equal(fnv1a(img.data), SAMPLE_PNG_FNV, 'decoded pixel hash');
  for (const [x, y, r, g, b, a] of SAMPLE_PNG_PIXELS) {
    const i = (y * SAMPLE_PNG_W + x) * 4;
    assert.deepEqual(
      [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]],
      [r, g, b, a],
      `pixel (${x},${y})`,
    );
  }
});

test('JPEG decodes to 32x32 and matches Pillow within a few LSBs', async () => {
  const { decoder } = await makeDecoder();
  const jpg = fs.readFileSync(path.join(IMAGES, 'sample.jpg'));
  const reference = fs.readFileSync(path.join(IMAGES, 'sample.jpg.rgba'));
  const img = decoder.decode(jpg);
  assert.equal(img.width, SAMPLE_JPG_W);
  assert.equal(img.height, SAMPLE_JPG_H);
  assert.equal(img.data.length, reference.length);
  const sums = [0, 0, 0, 0];
  let maxChannelDiff = 0;
  for (let i = 0; i < reference.length; i += 4) {
    assert.equal(img.data[i + 3], 255, 'JPEG alpha must be opaque');
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(img.data[i + c] - reference[i + c]);
      sums[c] += d;
      if (d > maxChannelDiff) maxChannelDiff = d;
    }
  }
  const pixels = SAMPLE_JPG_W * SAMPLE_JPG_H;
  for (let c = 0; c < 3; c++) {
    const mae = sums[c] / pixels;
    assert.ok(mae < JPG_MAE_LIMIT, `channel ${c} MAE ${mae.toFixed(3)} >= ${JPG_MAE_LIMIT}`);
  }
  assert.ok(maxChannelDiff < 32, `max channel diff ${maxChannelDiff}`);
});

test('oversized PNG is rejected with code -3', async () => {
  const { decoder } = await makeDecoder();
  const big = fs.readFileSync(path.join(IMAGES, 'too_big.png'));
  assert.throws(
    () => decoder.decode(big),
    (err) => {
      assert.equal(err.code, IMAGE_ERR_RANGE);
      assert.match(err.message, /1024/);
      return true;
    },
  );
});

test('invalid data is rejected with code -1', async () => {
  const { decoder } = await makeDecoder();
  assert.throws(
    () => decoder.decode(new Uint8Array(Buffer.from('this is not an image'))),
    (err) => err.code === IMAGE_ERR_FORMAT,
  );
  const png = fs.readFileSync(path.join(IMAGES, 'sample.png'));
  assert.throws(
    () => decoder.decode(new Uint8Array(png.subarray(0, 40))),
    (err) => err.code === IMAGE_ERR_FORMAT,
  );
  assert.throws(() => decoder.decode(new Uint8Array(0)), (err) => err.code === IMAGE_ERR_FORMAT);
});

test('bs_decode_image returns -5 when out_cap is too small', async () => {
  const { result } = await makeDecoder();
  const ex = result.instance.exports;
  const png = fs.readFileSync(path.join(IMAGES, 'sample.png'));
  const inPtr = ex.bs_alloc(png.length);
  const outPtr = ex.bs_alloc(4);
  const wPtr = ex.bs_alloc(4);
  const hPtr = ex.bs_alloc(4);
  new Uint8Array(ex.memory.buffer, inPtr, png.length).set(png);
  const rc = ex.bs_decode_image(inPtr, png.length, outPtr, 4, wPtr, hPtr);
  ex.bs_reset();
  assert.equal(rc, IMAGE_ERR_BUFFER_TOO_SMALL);
});

test('decoder resets its arena between calls and supports loadImageDecoder with bytes', async () => {
  const decoder = await loadImageDecoder(new Uint8Array(WASM_BYTES));
  const png = fs.readFileSync(path.join(IMAGES, 'sample.png'));
  const jpg = fs.readFileSync(path.join(IMAGES, 'sample.jpg'));
  const a = decoder.decode(png);
  const j = decoder.decode(jpg);
  const b = decoder.decode(png);
  assert.equal(a.width, SAMPLE_PNG_W);
  assert.equal(j.width, SAMPLE_JPG_W);
  assert.equal(fnv1a(a.data), fnv1a(b.data));
  assert.equal(fnv1a(b.data), SAMPLE_PNG_FNV);
});
