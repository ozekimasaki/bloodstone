// M5 web wrappers around the shared engine OBJ / STL / PLY importers.
// These mirror how web/wasm.js drives the glTF importer: bytes are staged in
// the engine's scene scratch buffer, textures are created through the public
// Engine texture API, and the export is invoked via engine.ex with (ptr, len)
// slice arguments. No private wasm.js helpers are required.

import { BS_OK, BS_ERR_CAPACITY, BS_ERR_UNSUPPORTED } from './wasm.js';

function toU8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (ArrayBuffer.isView(bytes)) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (bytes == null) return new Uint8Array(0);
  throw new TypeError('Expected a Uint8Array / ArrayBuffer of file bytes.');
}

function putBytes(engine, ptr, bytes) {
  new Uint8Array(engine.ex.memory.buffer, ptr, bytes.length).set(bytes);
}

// Decode PNG/JPEG files through the same shared decoder the glTF path uses
// (engine.imageDecoder, installed via engine.setImageDecoder) and upload each as
// an sRGB albedo texture. Returns texture ids in input order, or a negative code.
function createAlbedoTextures(engine, imageFiles) {
  const ids = [];
  if (!imageFiles || imageFiles.length === 0) return ids;
  if (!engine.imageDecoder) return ids;
  for (const file of imageFiles) {
    let decoded;
    try {
      decoded = engine.imageDecoder.decode(toU8(file));
    } catch {
      return BS_ERR_UNSUPPORTED;
    }
    const tid = engine.textureCreate(decoded.width, decoded.height, true);
    if (tid < 0) return tid;
    const up = engine.textureUpload(tid, 0, decoded.data);
    if (up !== BS_OK) {
      engine.textureRemove(tid);
      return up;
    }
    ids.push(tid);
  }
  return ids;
}

/// Import OBJ geometry with an optional MTL sidecar. `imageFiles` is an array of
/// PNG/JPEG Uint8Arrays in map_Kd first-appearance order; they are decoded and
/// bound as albedo textures. Resolves to the number of entities added, or a
/// negative BS_ERR_* code.
export async function objImport(engine, objBytes, mtlBytes = new Uint8Array(0), imageFiles = []) {
  const obj = toU8(objBytes);
  const mtl = toU8(mtlBytes);
  const texIds = createAlbedoTextures(engine, imageFiles);
  if (typeof texIds === 'number') return texIds; // error code
  if (obj.length + mtl.length > engine.sceneMaxBytes) return BS_ERR_CAPACITY;
  putBytes(engine, engine.scenePtr, obj);
  putBytes(engine, engine.scenePtr + obj.length, mtl);
  const n = texIds.length;
  if (n > 0) {
    new Uint32Array(engine.ex.memory.buffer, engine.u32Scratch, n).set(texIds);
  }
  return engine.ex.bs_obj_import(
    engine.world,
    engine.scenePtr, obj.length,
    engine.scenePtr + obj.length, mtl.length,
    engine.u32Scratch, n,
  );
}

/// Import an STL file (ASCII or binary). Resolves to entities added (1) or a
/// negative BS_ERR_* code.
export async function stlImport(engine, bytes) {
  const b = toU8(bytes);
  if (b.length > engine.sceneMaxBytes) return BS_ERR_CAPACITY;
  putBytes(engine, engine.scenePtr, b);
  return engine.ex.bs_stl_import(engine.world, engine.scenePtr, b.length);
}

/// Import a PLY file (ascii / binary_little_endian / binary_big_endian). Resolves
/// to entities added (1) or a negative BS_ERR_* code.
export async function plyImport(engine, bytes) {
  const b = toU8(bytes);
  if (b.length > engine.sceneMaxBytes) return BS_ERR_CAPACITY;
  putBytes(engine, engine.scenePtr, b);
  return engine.ex.bs_ply_import(engine.world, engine.scenePtr, b.length);
}