// Shared PNG/JPEG -> RGBA8 decoder backed by dist/image_decode.wasm (no imports).

export const IMAGE_ERR_FORMAT = -1;
export const IMAGE_ERR_RANGE = -3;
export const IMAGE_ERR_BUFFER_TOO_SMALL = -5;

const MAX_DIM = 1024;
const OUT_CAP = 4 * MAX_DIM * MAX_DIM;

export function imageErrorMessage(code) {
  switch (code) {
    case IMAGE_ERR_FORMAT:
      return 'Invalid or unsupported image data.';
    case IMAGE_ERR_RANGE:
      return 'Image dimensions are out of range (1..1024).';
    case IMAGE_ERR_BUFFER_TOO_SMALL:
      return 'Output buffer is too small.';
    default:
      return `Image decode failed (code ${code}).`;
  }
}

export class ImageDecodeError extends Error {
  constructor(code) {
    super(imageErrorMessage(code));
    this.name = 'ImageDecodeError';
    this.code = code;
  }
}

export function createImageDecoder(instance) {
  const inst = instance && instance.instance ? instance.instance : instance;
  const ex = inst.exports;
  for (const name of ['bs_decode_image', 'bs_alloc', 'bs_reset', 'memory']) {
    if (!(name in ex)) {
      throw new Error(`Image decoder WASM is missing export: ${name}`);
    }
  }

  function decode(bytes) {
    let src;
    if (bytes instanceof Uint8Array) {
      src = bytes;
    } else if (ArrayBuffer.isView(bytes)) {
      src = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } else if (bytes instanceof ArrayBuffer) {
      src = new Uint8Array(bytes);
    } else {
      throw new TypeError('decode expects a Uint8Array of PNG or JPEG bytes.');
    }
    if (src.length === 0) {
      throw new ImageDecodeError(IMAGE_ERR_FORMAT);
    }

    const inPtr = ex.bs_alloc(src.length);
    const outPtr = ex.bs_alloc(OUT_CAP);
    const wPtr = ex.bs_alloc(4);
    const hPtr = ex.bs_alloc(4);
    if (!inPtr || !outPtr || !wPtr || !hPtr) {
      ex.bs_reset();
      throw new Error('Image decoder is out of memory.');
    }

    try {
      new Uint8Array(ex.memory.buffer, inPtr, src.length).set(src);
      const rc = ex.bs_decode_image(inPtr, src.length, outPtr, OUT_CAP, wPtr, hPtr);
      if (rc !== 0) {
        throw new ImageDecodeError(rc);
      }
      const view = new DataView(ex.memory.buffer);
      const width = view.getUint32(wPtr, true);
      const height = view.getUint32(hPtr, true);
      const size = width * height * 4;
      if (width === 0 || height === 0 || width > MAX_DIM || height > MAX_DIM || size > OUT_CAP) {
        throw new ImageDecodeError(IMAGE_ERR_FORMAT);
      }
      const data = new Uint8Array(ex.memory.buffer, outPtr, size).slice();
      return { width, height, data };
    } finally {
      ex.bs_reset();
    }
  }

  return { decode };
}

export async function loadImageDecoder(url = 'dist/image_decode.wasm') {
  let bytes;
  if (url instanceof Uint8Array || url instanceof ArrayBuffer) {
    bytes = url;
  } else {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to load image decoder WASM (HTTP ${res.status}).`);
    }
    bytes = await res.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return createImageDecoder(instance);
}
