// FBX geometry decoder backed by dist/fbx_decode.wasm (zero imports).
// Decodes FBX meshes into the engine's 64-byte Vtx layout (pos3/nrm3/uv2/
// tangent4/color4) + sequential u32 indices, one Vtx per triangle corner.
// Materials/animation/skins are L2 and not extracted here.

export function createFbxDecoder(instance) {
  const inst = instance && instance.instance ? instance.instance : instance;
  const ex = inst.exports;
  for (const name of [
    'bsf_open', 'bsf_close', 'bsf_mesh_count', 'bsf_mesh_info', 'bsf_mesh_data',
    'bs_alloc', 'bs_reset', 'memory',
  ]) {
    if (!(name in ex)) {
      throw new Error(`fbx decoder WASM is missing export: ${name}`);
    }
  }

  const u32 = (p) => new DataView(ex.memory.buffer).getUint32(p, true);

  return {
    // Decode every mesh. Returns [{ nv, ni, hasNormal, hasUV, hasTangent,
    // hasColor, vertices: Uint8Array(nv*64), indices: Uint32Array(ni) }].
    decode(bytes) {
      ex.bs_reset();
      const inP = ex.bs_alloc(bytes.length, 16);
      if (!inP) { ex.bs_reset(); throw new Error('fbx decoder out of memory'); }
      new Uint8Array(ex.memory.buffer, inP, bytes.length).set(bytes);
      const h = ex.bsf_open(inP, bytes.length);
      if (h < 0) { ex.bs_reset(); throw new Error(`fbx open failed (code ${h})`); }
      const mc = ex.bsf_mesh_count(h);
      const infoP = ex.bs_alloc(8 * 4, 16);
      const meshes = [];
      try {
        for (let i = 0; i < mc; i++) {
          const rc = ex.bsf_mesh_info(h, i, infoP, 8);
          if (rc !== 0) throw new Error(`fbx mesh_info failed (code ${rc})`);
          const info = new Float32Array(ex.memory.buffer, infoP, 8);
          const nv = info[1], ni = info[1];
          const vP = ex.bs_alloc(nv * 64, 16);
          const iP = ex.bs_alloc(ni * 4, 16);
          const a = ex.bs_alloc(4, 4), b = ex.bs_alloc(4, 4);
          if (!vP || !iP || !a || !b) throw new Error('fbx decoder out of memory');
          const r = ex.bsf_mesh_data(h, i, vP, nv, iP, ni, a, b);
          if (r !== 0) throw new Error(`fbx mesh_data failed (code ${r})`);
          const onv = u32(a), oni = u32(b);
          meshes.push({
            nv: onv,
            ni: oni,
            hasNormal: info[3] !== 0,
            hasUV: info[4] !== 0,
            hasTangent: info[6] !== 0,
            hasColor: info[7] !== 0,
            vertices: new Uint8Array(ex.memory.buffer, vP, onv * 64).slice(),
            indices: new Uint32Array(ex.memory.buffer, iP, oni).slice(),
          });
        }
      } finally {
        ex.bsf_close(h);
        ex.bs_reset();
      }
      return meshes;
    },
  };
}

export async function loadFbxDecoder(url = 'dist/fbx_decode.wasm') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Could not load fbx decoder: ${res.status}`);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return createFbxDecoder(instance);
}