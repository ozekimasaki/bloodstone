// EXT_meshopt_compression decoder backed by dist/meshopt_decode.wasm (no imports).

export function createMeshoptDecoder(instance) {
  const inst = instance && instance.instance ? instance.instance : instance;
  const ex = inst.exports;
  for (const name of ['bsm_decode_vertices', 'bsm_decode_indices', 'bs_alloc', 'bs_reset', 'memory']) {
    if (!(name in ex)) {
      throw new Error(`meshopt decoder WASM is missing export: ${name}`);
    }
  }

  function run(src, outLen, call) {
    const inPtr = ex.bs_alloc(src.length, 16);
    const outPtr = ex.bs_alloc(outLen, 16);
    if (!inPtr || !outPtr) {
      ex.bs_reset();
      throw new Error('meshopt decoder out of memory');
    }
    new Uint8Array(ex.memory.buffer, inPtr, src.length).set(src);
    const rc = call(inPtr, outPtr);
    if (rc !== 0) {
      ex.bs_reset();
      throw new Error(`meshopt decode failed (code ${rc})`);
    }
    const out = new Uint8Array(ex.memory.buffer, outPtr, outLen).slice();
    ex.bs_reset();
    return out;
  }

  return {
    decodeVertices(src, count, stride, filter) {
      return run(src, count * stride, (i, o) => ex.bsm_decode_vertices(o, count, stride, i, src.length, filter));
    },
    decodeIndices(src, count, indexSize, sequence) {
      return run(src, count * indexSize, (i, o) => ex.bsm_decode_indices(o, count, indexSize, i, src.length, sequence ? 1 : 0));
    },
  };
}

export async function loadMeshoptDecoder(url = 'dist/meshopt_decode.wasm') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Could not load meshopt decoder: ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return createMeshoptDecoder(instance);
}
