// KTX2/Basis Universal transcoder backed by dist/basis_decode.wasm (no imports).
// Transcodes ETC1S/UASTC (incl. Zstd supercompression) to RGBA8.

export function createBasisDecoder(instance) {
  const inst = instance && instance.instance ? instance.instance : instance;
  const ex = inst.exports;
  for (const name of ['bsk_transcode_rgba8', 'bsk_level_count', 'bs_alloc', 'bs_reset', 'memory']) {
    if (!(name in ex)) {
      throw new Error(`basis decoder WASM is missing export: ${name}`);
    }
  }

  function u32(p) { return new DataView(ex.memory.buffer).getUint32(p, true); }

  return {
    // Returns { width, height, data: Uint8Array(RGBA8) } for the given mip level.
    transcode(src, level = 0) {
      ex.bs_reset();
      const inPtr = ex.bs_alloc(src.length, 16);
      if (!inPtr) { ex.bs_reset(); throw new Error('basis decoder out of memory'); }
      new Uint8Array(ex.memory.buffer, inPtr, src.length).set(src);
      const lvPtr = ex.bs_alloc(4, 4), wPtr = ex.bs_alloc(4, 4), hPtr = ex.bs_alloc(4, 4);
      const rc0 = ex.bsk_level_count(inPtr, src.length, lvPtr, wPtr, hPtr);
      if (rc0 !== 0) { ex.bs_reset(); throw new Error(`basis level_count failed (code ${rc0})`); }
      const w0 = u32(wPtr), h0 = u32(hPtr);
      const outLen = w0 * h0 * 4;
      const outPtr = ex.bs_alloc(outLen, 16);
      const owPtr = ex.bs_alloc(4, 4), ohPtr = ex.bs_alloc(4, 4);
      if (!outPtr || !owPtr || !ohPtr) { ex.bs_reset(); throw new Error('basis decoder out of memory'); }
      const rc = ex.bsk_transcode_rgba8(inPtr, src.length, level, outPtr, outLen, owPtr, ohPtr);
      if (rc !== 0) { ex.bs_reset(); throw new Error(`basis transcode failed (code ${rc})`); }
      const w = u32(owPtr), h = u32(ohPtr);
      const data = new Uint8Array(ex.memory.buffer, outPtr, w * h * 4).slice();
      ex.bs_reset();
      return { width: w, height: h, data };
    },
    levelCount(src) {
      ex.bs_reset();
      const inPtr = ex.bs_alloc(src.length, 16);
      new Uint8Array(ex.memory.buffer, inPtr, src.length).set(src);
      const lvPtr = ex.bs_alloc(4, 4), wPtr = ex.bs_alloc(4, 4), hPtr = ex.bs_alloc(4, 4);
      const rc = ex.bsk_level_count(inPtr, src.length, lvPtr, wPtr, hPtr);
      const r = rc === 0 ? { levels: u32(lvPtr), width: u32(wPtr), height: u32(hPtr) } : null;
      ex.bs_reset();
      return r;
    },
  };
}

export async function loadBasisDecoder(url = 'dist/basis_decode.wasm') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Could not load basis decoder: ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return createBasisDecoder(instance);
}