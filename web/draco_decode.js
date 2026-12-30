// Draco mesh decoder backed by dist/draco_decode.wasm (no imports).
// Decodes KHR_draco_mesh_compression buffers to POSITION/NORMAL/TEX_COORD_0 + indices.

export function createDracoDecoder(instance) {
  const inst = instance && instance.instance ? instance.instance : instance;
  const ex = inst.exports;
  for (const name of ['bsd_decode_mesh', 'bs_alloc', 'bs_reset', 'memory']) {
    if (!(name in ex)) {
      throw new Error(`draco decoder WASM is missing export: ${name}`);
    }
  }

  function u32(p) { return new DataView(ex.memory.buffer).getUint32(p, true); }
  const VC = 500000, IC = 2000000;

  return {
    // Returns { npts, nidx, pos, nrm, uv, idx } (float positions/normals/uvs, u32 indices).
    decode(src) {
      ex.bs_reset();
      const inPtr = ex.bs_alloc(src.length, 16);
      const posPtr = ex.bs_alloc(VC * 3 * 4, 16);
      const nrmPtr = ex.bs_alloc(VC * 3 * 4, 16);
      const uvPtr = ex.bs_alloc(VC * 2 * 4, 16);
      const idxPtr = ex.bs_alloc(IC * 4, 16);
      const npPtr = ex.bs_alloc(4, 4), niPtr = ex.bs_alloc(4, 4);
      if (!inPtr || !posPtr || !nrmPtr || !uvPtr || !idxPtr || !npPtr || !niPtr) {
        ex.bs_reset(); throw new Error('draco decoder out of memory');
      }
      new Uint8Array(ex.memory.buffer, inPtr, src.length).set(src);
      const rc = ex.bsd_decode_mesh(inPtr, src.length, posPtr, VC, nrmPtr, VC, uvPtr, VC, idxPtr, IC, npPtr, niPtr);
      if (rc !== 0) { ex.bs_reset(); throw new Error(`draco decode failed (code ${rc})`); }
      const npts = u32(npPtr), nidx = u32(niPtr);
      const pos = new Float32Array(ex.memory.buffer, posPtr, npts * 3).slice();
      const nrm = new Float32Array(ex.memory.buffer, nrmPtr, npts * 3).slice();
      const uv = new Float32Array(ex.memory.buffer, uvPtr, npts * 2).slice();
      const idx = new Uint32Array(ex.memory.buffer, idxPtr, nidx).slice();
      ex.bs_reset();
      return { npts, nidx, pos, nrm, uv, idx };
    },
  };
}

export async function loadDracoDecoder(url = 'dist/draco_decode.wasm') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Could not load draco decoder: ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return createDracoDecoder(instance);
}