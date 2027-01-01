// Bloodstone USD loader (milestone L3): .usdc crate + .usda ASCII readers and
// a USD -> engine-glTF bridge. Pure JS; mirrors the FBX wiring pattern
// (Engine.setUsdDecoder / Engine.usdImport feed the existing glTF import ABI).
//
// Supported .usdc (crate) versions: 0.4.0 .. 0.8.0 as written by OpenUSD
// usdcat -- LZ4-compressed structural sections (TOKENS/STRINGS/FIELDS/
// FIELDSETS/PATHS/SPECS), Sdf integer-coded index arrays, compressed int/
// float arrays (0.5/0.6+), u64 array sizes (0.7+). Value reps: all scalar
// numeric types, string/token/asset (inlined indices), arrays,
// dictionaries, list-ops, time samples.
//
// Supported scene features: Xform (static + xformOp TimeSamples), Mesh
// (points, polygons/triangles, faceVarying/uniform/vertex normals and
// primvars:st uv), UsdPreviewSurface materials (diffuseColor/metallic/
// roughness/emissiveColor/opacity incl. connected Texture inputs),
// material:binding, skinning via skel:rootJoint (token or path value) +
// skel:jointIndices/
// skel:jointWeights (bind pose = static joint transforms). .usda covers the
// same subset (single layer, no references/sublayers).
//
// Deliberately unsupported: USDZ packages, sublayer/reference/payload
// resolution, SkelAnimation jointTargets evaluation (joints resolved
// structurally under rootJoint), subdivision (base mesh shipped, scheme
// recorded), spline interpolation (samples treated LINEAR), UV transform
// inputs, external texture file loading (asset paths surfaced on
// scene.textures like the FBX decoder), upAxis conversion (imported as
// authored), variants and unknown schemas.

// ---------------------------------------------------------------------------
// LZ4 block codec + TfFastCompression framing.
// Framing: first byte 0 => one LZ4 block follows; else chunk count with
// [int32 uncompressed size][LZ4 block] per chunk. Blocks here are always
// under LZ4_MAX_INPUT_SIZE, so multi-chunk input is rejected as unsupported.
// ---------------------------------------------------------------------------

export function lz4DecodeBlock(src, s, sEnd, dst, d, dEnd) {
  while (s < sEnd) {
    const tok = src[s++];
    let lit = tok >> 4;
    if (lit === 15) {
      for (;;) {
        const b = src[s++];
        lit += b;
        if (b !== 255) break;
      }
    }
    if (lit) {
      if (s + lit > sEnd || d + lit > dEnd) throw new Error('lz4: literal overflow');
      dst.set(src.subarray(s, s + lit), d);
      s += lit; d += lit;
    }
    if (s === sEnd) break; // final sequence is literals only
    if (s + 2 > sEnd) throw new Error('lz4: truncated match offset');
    const off = src[s] | (src[s + 1] << 8);
    s += 2;
    if (off === 0 || d - off < 0) throw new Error('lz4: bad offset');
    let len = (tok & 15) + 4;
    if ((tok & 15) === 15) {
      for (;;) {
        const b = src[s++];
        len += b;
        if (b !== 255) break;
      }
    }
    if (d + len > dEnd) throw new Error('lz4: match overflow');
    let from = d - off;
    for (let i = 0; i < len; i++) dst[d++] = dst[from++];
  }
  return d;
}

// Decompress a TfFastCompression-framed buffer. Real crate files always use
// the single-chunk form (input <= LZ4_MAX_INPUT_SIZE); multi-chunk is
// rejected. When expectSize is given the buffer is sized exactly.
export function lz4Uncompress(src, srcOff, srcLen, expectSize) {
  if (srcLen < 1) throw new Error('lz4: empty frame');
  if (src[srcOff] !== 0) throw new Error('lz4: multi-chunk frames unsupported');
  const dst = new Uint8Array(expectSize || Math.max(1 << 16, srcLen * 32));
  const end = lz4DecodeBlock(src, srcOff + 1, srcOff + srcLen, dst, 0, dst.length);
  return expectSize ? (end === expectSize ? dst : (() => { const t = new Uint8Array(expectSize); t.set(dst.subarray(0, expectSize)); return t; })()) : dst.subarray(0, end);
}

// LZ4 all-literals encoder (valid block; used by the fixture crate writer).
export function lz4CompressLiterals(data) {
  const n = data.length;
  const ext = [];
  let rem = Math.max(0, n - 15);
  while (rem >= 255) { ext.push(255); rem -= 255; }
  if (n >= 15) ext.push(rem);
  const out = new Uint8Array(1 + 1 + ext.length + n);
  out[0] = 0; // single chunk
  out[1] = (n >= 15 ? 15 : n) << 4;
  out.set(ext, 2);
  out.set(data, 2 + ext.length);
  return out;
}

// ---------------------------------------------------------------------------
// Sdf_IntegerCompression: int32 common value + ceil(n*2/8) two-bit code
// bytes (4 ints per byte, LSB-first) + varint little-endian payload
// (01=i8, 10=i16, 11=i32 / for 64-bit: i16/i32/i64). Values are deltas of
// signed inputs against the previous value (first delta against 0). Ties in
// the most-common-value pick take the largest.
// ---------------------------------------------------------------------------

export function intCompressDecode(bytes, off, size, out, n) {
  if (n === 0) return;
  const is64 = out instanceof BigInt64Array || out instanceof BigUint64Array;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let common, codes, vints;
  if (is64) {
    common = dv.getBigInt64(off, true);
    off += 8;
  } else {
    common = dv.getInt32(off, true);
    off += 4;
  }
  const codesLen = (n * 2 + 7) >> 3;
  codes = off;
  vints = off + codesLen;
  let prev = is64 ? 0n : 0;
  let ci = codes, vi = vints;
  let remaining = n;
  while (remaining > 0) {
    const k = Math.min(4, remaining);
    const codeByte = bytes[ci++];
    for (let i = 0; i < k; i++) {
      const code = (codeByte >> (2 * i)) & 3;
      let delta;
      if (code === 0) delta = is64 ? common : common;
      else if (is64) {
        if (code === 1) { delta = BigInt.asIntN(16, BigInt(dv.getInt16(vi, true))); vi += 2; }
        else if (code === 2) { delta = BigInt(dv.getInt32(vi, true)); vi += 4; }
        else { delta = dv.getBigInt64(vi, true); vi += 8; }
      } else {
        if (code === 1) { delta = dv.getInt8(vi); vi += 1; }
        else if (code === 2) { delta = dv.getInt16(vi, true); vi += 2; }
        else { delta = dv.getInt32(vi, true); vi += 4; }
      }
      prev = is64 ? prev + delta : (prev + delta) | 0;
      if (out instanceof Int32Array) out[n - remaining + i] = Number(BigInt.asIntN(32, is64 ? prev : BigInt(prev)));
      else if (out instanceof Uint32Array) out[n - remaining + i] = is64 ? Number(prev & 0xFFFFFFFFn) : prev >>> 0;
      else out[n - remaining + i] = prev;
    }
    remaining -= k;
  }
  void size;
}

export function intCompressEncode(ints) {
  // ints: Int32Array (values already signed). Returns Uint8Array block.
  const n = ints.length;
  if (n === 0) return new Uint8Array(0);
  const counts = new Map();
  let commonValue = 0, commonCount = 0, prev = 0;
  const deltas = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const v = ints[i] | 0;
    const d = (v - prev) | 0;
    deltas[i] = d;
    prev = v;
    const c = (counts.get(d) || 0) + 1;
    counts.set(d, c);
    if (c > commonCount) { commonValue = d; commonCount = c; }
    else if (c === commonCount && d > commonValue) commonValue = d;
  }
  const codesLen = (n * 2 + 7) >> 3;
  const out = new Uint8Array(4 + codesLen + n * 4);
  const dv = new DataView(out.buffer);
  dv.setInt32(0, commonValue, true);
  let ci = 4, vi = 4 + codesLen, prevVal = 0;
  let i = 0;
  while (i < n) {
    const k = Math.min(4, n - i);
    let codeByte = 0;
    for (let j = 0; j < k; j++) {
      const v = ints[i + j] | 0;
      const d = (v - prevVal) | 0;
      prevVal = v;
      let code;
      if (d === commonValue) code = 0;
      else if (d >= -128 && d <= 127) code = 1;
      else if (d >= -32768 && d <= 32767) code = 2;
      else code = 3;
      codeByte |= code << (2 * j);
      if (code === 1) { out[vi++] = d & 0xFF; }
      else if (code === 2) { dv.setInt16(vi, d, true); vi += 2; }
      else if (code === 3) { dv.setInt32(vi, d, true); vi += 4; }
    }
    out[ci++] = codeByte;
    i += k;
  }
  return out.subarray(0, vi);
}

const TYPES = {
  1: ['bool', 1, 'b'], 2: ['uchar', 1, 'i'], 3: ['int', 4, 'i'],
  4: ['uint', 4, 'i'], 5: ['int64', 8, 'i'], 6: ['uint64', 8, 'i'],
  7: ['half', 2, 'f'], 8: ['float', 4, 'f'], 9: ['double', 8, 'f'],
  10: ['string', 4, 's'], 11: ['token', 4, 's'], 12: ['asset', 4, 's'],
  13: ['matrix2d', 32, 'd'], 14: ['matrix3d', 72, 'd'], 15: ['matrix4d', 128, 'd'],
  16: ['quatd', 32, 'd'], 17: ['quatf', 16, 'f'], 18: ['quath', 8, 'h'],
  19: ['double2', 16, 'd'], 20: ['float2', 8, 'f'], 21: ['half2', 4, 'h'], 22: ['int2', 8, 'i2'],
  23: ['double3', 24, 'd'], 24: ['float3', 12, 'f'], 25: ['half3', 6, 'h'], 26: ['int3', 12, 'i2'],
  27: ['double4', 32, 'd'], 28: ['float4', 16, 'f'], 29: ['half4', 8, 'h'], 30: ['int4', 16, 'i2'],
  31: ['dictionary', 0, 'x'],
  32: ['tokenlistop', 4, 'L'], 33: ['stringlistop', 4, 'L'], 34: ['pathlistop', 4, 'L'],
  35: ['referencelistop', 0, 'R'], 36: ['intlistop', 4, 'L'], 37: ['int64listop', 8, 'L'],
  38: ['uintlistop', 4, 'L'], 39: ['uint64listop', 8, 'L'],
  40: ['pathvector', 4, 'P'], 41: ['tokenvector', 4, 's'],
  42: ['specifier', 4, 'e'], 43: ['permission', 4, 'e'], 44: ['variability', 4, 'e'],
  45: ['variantSelectionMap', 0, 'x'], 46: ['timeSamples', 0, 'T'],
  47: ['payload', 0, 'y'], 48: ['doublevector', 8, 'D'], 49: ['layerOffsetVector', 0, 'x'],
  50: ['stringvector', 4, 's'], 51: ['block', 0, 'B'], 52: ['value', 8, 'V'],
  53: ['unregistered', 0, 'x'], 55: ['payloadlistop', 0, 'x'],
  56: ['timecode', 8, 'f'], 57: ['pathExpression', 4, 's'], 58: ['relocates', 0, 'x'],
  59: ['spline', 0, 'x'], 60: ['animationBlock', 0, 'B'], 61: ['duration', 8, 'i6'],
};
// Per-type element count for "compound" kinds.
const ELEMS = { 13: 4, 14: 9, 15: 16, 16: 4, 17: 4, 18: 4, 19: 2, 20: 2, 21: 2, 22: 2,
  23: 3, 24: 3, 25: 3, 26: 3, 27: 4, 28: 4, 29: 4, 30: 4 };
const ALWAYS_INLINED = new Set([1, 2, 3, 4, 7, 8, 10, 11, 12, 42, 43, 44]);

export class Rep {
  constructor(hi, lo) {
    this.isArray = !!(hi & 0x80000000);
    this.isInlined = !!(hi & 0x40000000);
    this.isCompressed = !!(hi & 0x20000000);
    this.isArrayEdit = !!(hi & 0x10000000);
    this.type = (hi >>> 16) & 0xFF;
    this.payload = (hi & 0xFFFF) * 0x100000000 + lo;
  }
}

export class CrateFile {
  constructor(bytes) {
    this.b = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(...bytes.subarray(0, 8));
    if (magic !== 'PXR-USDC') throw new Error('not a USD crate file');
    this.version = [bytes[8], bytes[9], bytes[10]];
    if (this.version[0] !== 0 || this.version[1] < 4 || this.version[1] > 8) {
      throw new Error(`unsupported crate version ${this.version.join('.')}`);
    }
    this.tocOffset = Number(this.dv.getBigInt64(16, true));
    this._readTOC();
    this._readTokens();
    this._readStrings();
    this._readFields();
    this._readFieldSets();
    this._readPaths();
    this._readSpecs();
  }

  get isPost06() { return this.version[1] >= 7; } // u64 array counts
  get compressedIntArrays() { return this.version[1] >= 5; }
  get compressedFloatArrays() { return this.version[1] >= 6; }

  _section(name) { return this.sections.get(name); }

  _readTOC() {
    const dv = this.dv;
    let p = this.tocOffset;
    const n = Number(dv.getBigUint64(p, true)); p += 8;
    const sections = new Map();
    const td = new TextDecoder();
    for (let i = 0; i < n; i++) {
      const raw = this.b.subarray(p, p + 16);
      let len = 0; while (len < 16 && raw[len] !== 0) len++;
      const name = td.decode(raw.subarray(0, len));
      const start = Number(dv.getBigInt64(p + 16, true));
      const size = Number(dv.getBigInt64(p + 24, true));
      sections.set(name, { start, size });
      p += 32;
    }
    this.sections = sections;
  }

  _sectionBytes(name) {
    const s = this._section(name);
    return s ? this.b.subarray(s.start, s.start + s.size) : null;
  }

  _readTokens() {
    const s = this._section('TOKENS');
    this.tokens = [];
    if (!s) return;
    const dv = this.dv;
    let p = s.start;
    const num = Number(dv.getBigUint64(p, true)); p += 8;
    let chars;
    if (this.version[1] < 4) throw new Error('crate <0.4 unsupported');
    const usize = Number(dv.getBigUint64(p, true)); p += 8;
    const csize = Number(dv.getBigUint64(p, true)); p += 8;
    chars = lz4Uncompress(this.b, p, csize, usize);
    const td = new TextDecoder();
    let q = 0;
    for (let i = 0; i < num; i++) {
      let e = q; while (e < chars.length && chars[e] !== 0) e++;
      this.tokens.push(td.decode(chars.subarray(q, e)));
      q = e + 1;
    }
  }

  _readStrings() {
    const s = this._section('STRINGS');
    this.strings = [];
    if (!s) return;
    const dv = this.dv;
    let p = s.start;
    const n = Number(dv.getBigUint64(p, true)); p += 8;
    for (let i = 0; i < n; i++) {
      this.strings.push(this.tokens[dv.getUint32(p, true)] ?? '');
      p += 4;
    }
  }

  _readCompressedInts(p, n, out) {
    // [u64 lz4Size][LZ4(int-coded bytes)]
    const cs = Number(this.dv.getBigUint64(p, true));
    const raw = lz4Uncompress(this.b, p + 8, cs, n * 4 + ((n * 2 + 7) >> 3) + 8);
    intCompressDecode(raw, 0, raw.length, out, n);
    return p + 8 + cs;
  }

  _readFields() {
    const s = this._section('FIELDS');
    this.fields = [];
    if (!s) return;
    const dv = this.dv;
    let p = s.start;
    const n = Number(dv.getBigUint64(p, true)); p += 8;
    const toks = new Uint32Array(n);
    p = this._readCompressedInts(p, n, toks);
    const repsSize = Number(dv.getBigUint64(p, true)); p += 8;
    const repsBuf = lz4Uncompress(this.b, p, repsSize, n * 8);
    const rdv = new DataView(repsBuf.buffer, repsBuf.byteOffset, repsBuf.byteLength);
    for (let i = 0; i < n; i++) {
      this.fields.push({ token: this.tokens[toks[i]] ?? '', rep: new Rep(rdv.getUint32(i * 8 + 4, true), rdv.getUint32(i * 8, true)) });
    }
  }

  _readFieldSets() {
    const s = this._section('FIELDSETS');
    this.fieldSets = [];
    if (!s) return;
    const dv = this.dv;
    let p = s.start;
    const n = Number(dv.getBigUint64(p, true)); p += 8;
    const vals = new Uint32Array(n);
    this._readCompressedInts(p, n, vals);
    this.fieldSets = vals;
  }

  _readPaths() {
    const s = this._section('PATHS');
    this.pathStrs = [];
    if (!s) return;
    const dv = this.dv;
    let p = s.start;
    const numPaths = Number(dv.getBigUint64(p, true)); p += 8;
    const paths = new Array(numPaths).fill(null);
    const num = Number(dv.getBigUint64(p, true)); p += 8;
    const pathIdx = new Uint32Array(num); p = this._readCompressedInts(p, num, pathIdx);
    const elemTok = new Int32Array(num); p = this._readCompressedInts(p, num, elemTok);
    const jumps = new Int32Array(num); this._readCompressedInts(p, num, jumps);
    // DFS reconstruction (serial equivalent of _BuildDecompressedPathsImpl).
    // Row index = pathIdx[thisIndex] (explicit), NOT visit order.
    const stack = []; // deferred [index, parentPath] from both-child-and-sibling
    const go = (curIndex, parentPath) => {
      let hasChild = false, hasSibling = false;
      do {
        const thisIndex = curIndex++;
        const jump = jumps[thisIndex];
        hasChild = jump > 0 || jump === -1;
        hasSibling = jump >= 0;
        let pathStr;
        if (parentPath === null) {
          pathStr = '/';
        } else {
          const et = elemTok[thisIndex];
          const join = parentPath === '/' ? '' : parentPath;
          if (et < 0) pathStr = join + '.' + (this.tokens[-et] ?? '');
          else pathStr = join + '/' + (this.tokens[et] ?? '');
        }
        paths[pathIdx[thisIndex]] = pathStr;
        if (hasChild) {
          if (hasSibling) stack.push([thisIndex + jump, parentPath]);
          parentPath = pathStr;
        }
      } while (hasChild || hasSibling);
    };
    go(0, null);
    while (stack.length) {
      const t = stack.pop();
      go(t[0], t[1]);
    }
    this.pathStrs = paths;
  }

  _readSpecs() {
    const s = this._section('SPECS');
    this.specs = [];
    if (!s) return;
    const dv = this.dv;
    let p = s.start;
    const n = Number(dv.getBigUint64(p, true)); p += 8;
    const pathI = new Uint32Array(n); p = this._readCompressedInts(p, n, pathI);
    const fsI = new Uint32Array(n); p = this._readCompressedInts(p, n, fsI);
    const types = new Uint32Array(n); this._readCompressedInts(p, n, types);
    const DEF = 0xFFFFFFFF;
    for (let i = 0; i < n; i++) {
      const fields = new Map();
      let fi = fsI[i];
      while (fi < this.fieldSets.length && this.fieldSets[fi] !== DEF) {
        const f = this.fields[this.fieldSets[fi++]];
        if (f) fields.set(f.token, f.rep);
      }
      this.specs.push({ path: this.pathStrs[pathI[i]] ?? null, specType: types[i], fields });
    }
  }

  // -- value unpacking -------------------------------------------------

  unpack(rep) {
    const td = TYPES[rep.type];
    if (!td) return { t: 'unknown' + rep.type, v: null };
    const [name, , kind] = td;
    const dv = this.dv;
    if (rep.isArray) {
      return this._unpackArray(rep);
    }
    if (rep.isArrayEdit) return { t: name, arr: false, edit: true, v: null };
    if (ELEMS[rep.type]) {
      // Compound scalar (vec/quat/matrix): inline small-int or raw offset.
      return { t: name, v: this._readCompound(rep) };
    }
    switch (kind) {
      case 'b': return { t: 'bool', v: (rep.payload & 0xFF) !== 0 };
      case 'i': {
        if (name === 'int64' || name === 'uint64') {
          return { t: name, v: rep.isInlined ? rep.payload : this._readScalarAt(rep.payload, name) };
        }
        if (name === 'uchar') return { t: name, v: rep.payload & 0xFF };
        return { t: name, v: name === 'int' ? (rep.payload | 0) : (rep.payload >>> 0) };
      }
      case 'i6': return { t: name, v: this._readScalarAt(rep.payload, name) };
      case 'f': {
        if (rep.isInlined) {
          if (name === 'half') { const u = new Uint16Array(1); u[0] = rep.payload & 0xFFFF; return { t: 'half', v: f16(u[0]) }; }
          if (name === 'float' || name === 'timecode') {
            const u = new Uint32Array([rep.payload >>> 0]);
            return { t: name === 'timecode' ? 'float' : 'float', v: new Float32Array(u.buffer)[0] };
          }
          // Double inlines as the float32 bit pattern when exactly
          // representable (usdcat behaviour verified empirically).
          const u = new Uint32Array([rep.payload >>> 0]);
          return { t: 'double', v: new Float32Array(u.buffer)[0] };
        }
        return { t: name === 'timecode' ? 'float' : name, v: this._readScalarAt(rep.payload, name) };
      }
      case 's': {
        const idx = rep.payload >>> 0;
        if (name === 'string') return { t: 'string', v: this.strings[idx] ?? '' };
        if (name === 'asset') return { t: 'asset', v: this.tokens[idx] ?? '' };
        return { t: name === 'token' || name === 'pathExpression' ? 'token' : 'string', v: this.tokens[idx] ?? '' };
      }
      case 'e': return { t: name, v: rep.payload | 0 };
      case 'd': case 'h': case 'i2':
        return { t: name, v: this._readCompound(rep) };
      case 'i6':
        return { t: name, v: this._readScalarAt(rep.payload, name) };
      case 'D': return this._readDoubleVector(rep.payload);
      case 'P': return this._readPathVector(rep.payload);
      case 'L': case 'R': return this._readListOp(rep, kind === 'R' ? 'reference' : name);
      case 'T': return this._readTimeSamples(rep.payload);
      case 'B': return { t: 'block', v: null };
      case 'V': return this.unpack(new Rep(dv.getUint32(rep.payload + 4, true), dv.getUint32(rep.payload, true)));
      case 'y': return this._readPayload(rep.payload);
      case 'x':
        if (name === 'dictionary') return this._readDict(rep.payload);
        if (name === 'variantSelectionMap') return this._readVariantMap(rep.payload);
        return { t: name, v: null, unsupported: true };
      default:
        return { t: name, v: null, unsupported: true };
    }
  }

  _scalarFromByte(b, name) {
    // Inline small-component value: int8 two's complement.
    const s = b >= 128 ? b - 256 : b;
    if (name === 'int') return s;
    return s;
  }

  _readScalarAt(off, name) {
    const dv = this.dv;
    switch (name) {
      case 'bool': return dv.getUint8(off) !== 0;
      case 'uchar': return dv.getUint8(off);
      case 'int': return dv.getInt32(off, true);
      case 'uint': return dv.getUint32(off, true);
      case 'int64': return Number(dv.getBigInt64(off, true));
      case 'uint64': return Number(dv.getBigUint64(off, true));
      case 'half': return f16(dv.getUint16(off, true));
      case 'float': return dv.getFloat32(off, true);
      case 'double': case 'timecode': return dv.getFloat64(off, true);
      case 'duration': return Number(dv.getBigInt64(off, true));
      default: return null;
    }
  }

  _readCompound(rep) {
    const [name, size, kind] = TYPES[rep.type];
    const n = ELEMS[rep.type];
    if (rep.isInlined) {
      // Small-integer inline encoding: components packed as signed int8
      // (verified against usdcat output). Matrices inline as identity-ish
      // special values we do not author; return zeros.
      if (n >= 2 && n <= 4 && size <= 32) {
        const out = new Array(n);
        const scalar = { d: 'double', f: 'float', h: 'half', i2: 'int' }[kind];
        for (let i = 0; i < n; i++) {
          out[i] = this._scalarFromByte((rep.payload >> (8 * i)) & 0xFF, scalar);
        }
        return out;
      }
      return new Array(n).fill(0);
    }
    const dv = this.dv;
    const off = rep.payload;
    const comps = [];
    const scalar = { d: 'double', f: 'float', h: 'half', i2: 'int' }[kind];
    for (let i = 0; i < n; i++) comps.push(this._readScalarAt(off + i * size / n, scalar));
    return comps;
  }

  _readDoubleVector(off) {
    const dv = this.dv;
    const n = Number(dv.getBigUint64(off, true));
    const v = new Array(n);
    for (let i = 0; i < n; i++) v[i] = dv.getFloat64(off + 8 + i * 8, true);
    return { t: 'doublevector', v };
  }

  _readPathVector(off) {
    const dv = this.dv;
    const n = Number(dv.getBigUint64(off, true));
    const v = new Array(n);
    for (let i = 0; i < n; i++) v[i] = this.pathStrs[dv.getUint32(off + 8 + i * 4, true)] ?? '';
    return { t: 'pathvector', v };
  }

  _readListOp(rep, listName) {
    // Payload = offset of _ListOpHeader + arrays. Element type from enum.
    const dv = this.dv;
    let off = rep.payload;
    const bits = dv.getUint8(off); off += 1;
    const elemOf = { tokenlistop: 'token', stringlistop: 'string', pathlistop: 'path',
      intlistop: 'int', int64listop: 'int64', uintlistop: 'uint', uint64listop: 'uint64',
      referencelistop: 'reference' }[listName] || 'token';
    const readArr = () => {
      // ListOp member arrays use the generic vector writer: u64 count then
      // per-element writes (u32 index or raw int), NOT the array-rep form.
      const count = Number(dv.getBigUint64(off, true)); off += 8;
      const out = new Array(count);
      for (let i = 0; i < count; i++) {
        if (elemOf === 'token') { out[i] = this.tokens[dv.getUint32(off, true)] ?? ''; off += 4; }
        else if (elemOf === 'string') { out[i] = this.strings[dv.getUint32(off, true)] ?? ''; off += 4; }
        else if (elemOf === 'path') { out[i] = this.pathStrs[dv.getUint32(off, true)] ?? ''; off += 4; }
        else if (elemOf === 'int' || elemOf === 'uint') { out[i] = elemOf === 'int' ? dv.getInt32(off, true) : dv.getUint32(off, true); off += 4; }
        else if (elemOf === 'int64' || elemOf === 'uint64') { out[i] = Number(dv.getBigInt64(off, true)); off += 8; }
        else { // reference: asset token + path + layerOffset(16B) + customData map
          const asset = this.tokens[dv.getUint32(off, true)] ?? ''; off += 4;
          const prim = this.pathStrs[dv.getUint32(off, true)] ?? ''; off += 4;
          off += 16;
          const nEntries = Number(dv.getBigUint64(off, true)); off += 8;
          void nEntries; void asset; void prim;
          out[i] = null;
        }
      }
      return out;
    };
    const out = { op: (bits & 1) ? 'explicit' : 'intersect', explicit: [], added: [], prepended: [], appended: [], deleted: [], ordered: [] };
    if (bits & 2) out.explicit = readArr();
    if (bits & 4) out.added = readArr();
    // NOTE: writers emit prepended before appended? OpenUSD writes explicit,
    // added, prepended, appended, deleted, ordered but header bits are
    // HasPrepended=32 HasAppended=64; the Write() order in crateFile.cpp is
    // explicit, added, prepended, appended, deleted, ordered.
    if (bits & 32) out.prepended = readArr();
    if (bits & 64) out.appended = readArr();
    if (bits & 8) out.deleted = readArr();
    if (bits & 16) out.ordered = readArr();
    return { t: 'listop', elem: elemOf, v: out };
  }

  _readPayload(off) {
    const dv = this.dv;
    const asset = this.tokens[dv.getUint32(off, true)] ?? '';
    const prim = this.pathStrs[dv.getUint32(off + 4, true)] ?? '';
    return { t: 'payload', v: { asset, prim } };
  }

  _readTimeSamples(off) {
    // Block layout (crateFile.cpp Write/Read<TimeSamples>):
    //   [i64 jumpA][u64 nTimes][nTimes x f64][u64 timesRep][i64 jumpB]
    //   [u64 N][N x u64 reps]
    // jumpA/jumpB are relative to the position of themselves.
    const dv = this.dv;
    const jumpA = Number(dv.getBigInt64(off, true));
    const timesPos = off + jumpA;
    const timesRep = new Rep(dv.getUint32(timesPos + 4, true), dv.getUint32(timesPos, true));
    const times = this.unpack(timesRep);
    const jumpBPos = timesPos + 8;
    const jumpB = Number(dv.getBigInt64(jumpBPos, true));
    const nPos = jumpBPos + jumpB;
    const n = Number(dv.getBigUint64(nPos, true));
    const reps = [];
    for (let i = 0; i < n; i++) {
      reps.push(new Rep(dv.getUint32(nPos + 8 + i * 8 + 4, true), dv.getUint32(nPos + 8 + i * 8, true)));
    }
    return { t: 'timeSamples', v: { times: times.v || [], reps }, crate: this };
  }

  unpackSample(rep) { return this.unpack(rep); }

  _readDict(off) {
    const dv = this.dv;
    const n = Number(dv.getBigUint64(off, true)); off += 8;
    const m = new Map();
    for (let i = 0; i < n; i++) {
      const key = this.strings[dv.getUint32(off, true)] ?? ''; off += 4;
      const rep = new Rep(dv.getUint32(off + 4, true), dv.getUint32(off, true)); off += 8;
      m.set(key, this.unpack(rep));
    }
    return { t: 'dictionary', v: m };
  }

  _readVariantMap(off) {
    const dv = this.dv;
    const n = Number(dv.getBigUint64(off, true)); off += 8;
    const m = new Map();
    for (let i = 0; i < n; i++) {
      const k = this.tokens[dv.getUint32(off, true)] ?? ''; off += 4;
      const v = this.tokens[dv.getUint32(off, true)] ?? ''; off += 4;
      m.set(k, v);
    }
    return { t: 'variantSelectionMap', v: m };
  }

  _unpackArray(rep) {
    const td = TYPES[rep.type];
    const name = td ? td[0] : 'unknown';
    if (rep.payload === 0) return { t: name, arr: true, v: [] };
    const dv = this.dv;
    let off = rep.payload;
    const n = this.isPost06 ? Number(dv.getBigUint64(off, true)) : dv.getUint32(off, true);
    off += this.isPost06 ? 8 : 4;
    if (rep.isCompressed && n >= 16) {
      const [ , , kind] = td;
      const isInt = kind === 'i' || kind === 'i2';
      if (isInt || (kind === 'f' || kind === 'd' || kind === 'h')) {
        if (isInt) {
          const per = rep.type === 22 ? 2 : rep.type === 26 ? 3 : rep.type === 30 ? 4 : 1;
          const out = kind === 'i2'
            ? new Int32Array(n * per)
            : new Int32Array(n);
          off = this._readCompressedInts(off, kind === 'i2' ? n * per : n, out);
          if (kind === 'i2') {
            const v = [];
            for (let i = 0; i < n; i++) v.push(Array.from(out.subarray(i * per, i * per + per)));
            return { t: name, arr: true, v };
          }
          return { t: name, arr: true, v: Array.from(out) };
        }
        // float compressed: code byte
        const code = this.b[off]; off += 1;
        const scalarName = kind === 'f' ? 'float' : kind === 'd' ? 'double' : 'half';
        const elems = ELEMS[rep.type] || 1;
        if (code === 0x69 /* 'i' */) {
          // Component counts are coded: n * elems integer components.
          const ints = new Int32Array(n * elems);
          off = this._readCompressedInts(off, n * elems, ints);
          const v = [];
          if (elems === 1) for (let i = 0; i < n; i++) v.push(ints[i]);
          else for (let i = 0; i < n; i++) v.push(Array.from(ints.subarray(i * elems, i * elems + elems)));
          void scalarName;
          return { t: name, arr: true, v };
        } else if (code === 0x74 /* 't' */) {
          const lutN = dv.getUint32(off, true); off += 4;
          const lut = new Array(lutN);
          for (let i = 0; i < lutN; i++) {
            lut[i] = this._readScalarAt(off, scalarName);
            off += td[1] / elems;
          }
          const idx = new Uint32Array(n * elems);
          off = this._readCompressedInts(off, n * elems, idx);
          const v = [];
          if (elems === 1) for (let i = 0; i < n; i++) v.push(lut[idx[i]] ?? 0);
          else for (let i = 0; i < n; i++) {
            const c = [];
            for (let k = 0; k < elems; k++) c.push(lut[idx[i * elems + k]] ?? 0);
            v.push(c);
          }
          return { t: name, arr: true, v };
        }
      }
    }
    // Uncompressed contiguous elements.
    const [ , size, kind] = td;
    const per = ELEMS[rep.type] || 1;
    const v = [];
    for (let i = 0; i < n; i++) {
      if (kind === 's') v.push(name === 'path' ? (this.pathStrs[dv.getUint32(off, true)] ?? '') : name === 'string' ? (this.strings[dv.getUint32(off, true)] ?? '') : (this.tokens[dv.getUint32(off, true)] ?? ''));
      else if (kind === 'i6') v.push(Number(dv.getBigInt64(off, true)));
      else if (per > 1) {
        const c = [];
        for (let k = 0; k < per; k++) c.push(this._readScalarAt(off + k * size / per, { d: 'double', f: 'float', h: 'half', i2: 'int' }[kind]));
        v.push(c);
      } else v.push(this._readScalarAt(off, { 1: 'bool', 2: 'uchar', 3: 'int', 4: 'uint', 5: 'int64', 6: 'uint64', 7: 'half', 8: 'float', 9: 'double', 56: 'timecode', 61: 'duration' }[rep.type] || 'double'));
      off += size;
    }
    return { t: name, arr: true, v };
  }
}

function f16(u) {
  // IEEE 754 half -> float.
  const s = (u & 0x8000) ? -1 : 1;
  const e = (u >> 10) & 0x1F;
  const f = u & 0x03FF;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1F) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

const KEYWORDS = new Set(['def', 'over', 'class', 'rel', 'custom', 'uniform', 'dictionary']);

// base type -> [crateName, arity, scalarKind]
const BASET = {
  bool: ['bool', 1, 'b'], uchar: ['uchar', 1, 'i'],
  int: ['int', 1, 'i'], uint: ['uint', 1, 'i'], int64: ['int64', 1, 'i6'], uint64: ['uint64', 1, 'i6'],
  float: ['float', 1, 'f'], double: ['double', 1, 'd'], half: ['half', 1, 'h'],
  timecode: ['timecode', 1, 'd'], duration: ['duration', 1, 'd'],
  string: ['string', 1, 's'], token: ['token', 1, 's'], asset: ['asset', 1, 's'],
  path: ['path', 1, 'P'], specifier: ['specifier', 1, 's'], variability: ['variability', 1, 'i'],
  color3f: ['color3f', 3, 'f'], color3d: ['color3d', 3, 'd'],
  normal3f: ['normal3f', 3, 'f'], normal3d: ['normal3d', 3, 'd'],
  point3f: ['point3f', 3, 'f'], point3d: ['point3d', 3, 'd'],
  vector3f: ['vector3f', 3, 'f'], vector3d: ['vector3d', 3, 'd'],
  float3: ['float3', 3, 'f'], double3: ['double3', 3, 'd'], float2: ['float2', 2, 'f'],
  double2: ['double2', 2, 'd'], int2: ['int2', 2, 'i'], int3: ['int3', 3, 'i'], int4: ['int4', 4, 'i'],
  float4: ['float4', 4, 'f'], double4: ['double4', 4, 'd'],
  texCoord2f: ['texCoord2f', 2, 'f'], texCoord3f: ['texCoord3f', 3, 'f'],
  texCoord2d: ['texCoord2d', 2, 'd'], texCoord3d: ['texCoord3d', 3, 'd'],
  quatf: ['quatf', 4, 'f'], quatd: ['quatd', 4, 'd'], quath: ['quath', 4, 'h'],
  matrix3d: ['matrix3d', 9, 'd'], matrix4f: ['matrix4f', 16, 'f'], matrix4d: ['matrix4d', 16, 'd'],
};

class UsdaError extends Error {}

class Scan {
  constructor(text) { this.s = text; this.p = 0; this.line = 1; }
  ws() {
    for (;;) {
      while (this.p < this.s.length && ' \t\r\n'.includes(this.s[this.p])) {
        if (this.s[this.p] === '\n') this.line++;
        this.p++;
      }
      if (this.s[this.p] === '#') { while (this.p < this.s.length && this.s[this.p] !== '\n') this.p++; continue; }
      return;
    }
  }
  eof() { this.ws(); return this.p >= this.s.length; }
  peekC() { this.ws(); return this.s[this.p]; }
  isKw(kw) {
    this.ws();
    if (!/[A-Za-z_]/.test(this.s[this.p] || '')) return false;
    let q = this.p; while (q < this.s.length && /[A-Za-z0-9_]/.test(this.s[q])) q++;
    if (this.s.slice(this.p, q) !== kw) return false;
    this.p = q; return true;
  }
  tryCh(c) { this.ws(); if (this.s[this.p] === c) { this.p++; return true; } return false; }
  needCh(c) { if (!this.tryCh(c)) throw new UsdaError(`line ${this.line}: expected '${c}' got '${this.s[this.p]}'`); }
  ident() {
    this.ws();
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.s.slice(this.p));
    if (!m) throw new UsdaError(`line ${this.line}: expected identifier`);
    this.p += m[0].length;
    return m[0];
  }
  // Full attribute/property name: ident (':' ident)* and optional '.suffix'
  propName() {
    let n = this.ident();
    for (;;) {
      const save = this.p;
      if (this.s[this.p] === ':') { this.p++; const m = /^[A-Za-z_][A-Za-z0-9_:]*/.exec(this.s.slice(this.p)); if (!m) { this.p = save; break; } this.p += m[0].length; n += ':' + m[0]; continue; }
      break;
    }
    return n;
  }
  number() {
    this.ws();
    const m = /^[+-]?(inf|nan|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(this.s.slice(this.p));
    if (!m) throw new UsdaError(`line ${this.line}: expected number`);
    this.p += m[0].length;
    const t = m[0];
    if (t.endsWith('inf')) return t.startsWith('-') ? -Infinity : Infinity;
    return parseFloat(t);
  }
  string() {
    this.needCh('"');
    let out = '';
    while (this.p < this.s.length && this.s[this.p] !== '"') {
      let c = this.s[this.p];
      if (c === '\\') {
        const n = this.s[this.p + 1];
        c = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f' }[n] ?? n;
        this.p += n === 'u' ? 2 : 1;
      } else if (c === '\n') this.line++;
      out += c; this.p++;
    }
    this.needCh('"');
    return out;
  }
  path() {
    this.needCh('<');
    let out = '';
    while (this.p < this.s.length && this.s[this.p] !== '>') { out += this.s[this.p]; if (this.s[this.p] === '\n') this.line++; this.p++; }
    this.needCh('>');
    return out || '/';
  }
  asset() {
    this.needCh('@');
    let out = '';
    while (this.p < this.s.length && this.s[this.p] !== '@') { out += this.s[this.p++]; }
    this.needCh('@');
    return out;
  }
}

// Generic raw value: returns tagged object with kind hints; type-driven
// conversion happens in conv().
function rawValue(sc) {
  const c = sc.peekC();
  if (c === undefined) throw new UsdaError('unexpected eof');
  if (c === '"') return { k: 'str', v: sc.string() };
  if (c === '<') return { k: 'path', v: sc.path() };
  if (c === '@') return { k: 'asset', v: sc.asset() };
  if (c === '[') {
    sc.p++; const arr = [];
    for (;;) {
      if (sc.tryCh(']')) break;
      arr.push(rawValue(sc));
      if (sc.tryCh(',')) continue;
      if (sc.tryCh(']')) break;
      throw new UsdaError(`line ${sc.line}: bad array`);
    }
    return { k: 'arr', v: arr };
  }
  if (c === '(') {
    sc.p++; const arr = [];
    for (;;) {
      if (sc.tryCh(')')) break;
      arr.push(rawValue(sc));
      if (sc.tryCh(',')) { if (sc.tryCh(')')) break; continue; }
      if (sc.tryCh(')')) break;
      // tuple entries are whitespace/newline separated
      if (sc.p < sc.s.length && !' \t\r\n'.includes(sc.s[sc.p]) && sc.s[sc.p] !== ')') continue;
    }
    return { k: 'tup', v: arr };
  }
  if (c === '{') {
    sc.p++; const entries = [];
    const name = () => {
      const m = /^[A-Za-z_][A-Za-z0-9_:]*/.exec(sc.s.slice(sc.p));
      if (!m) throw new UsdaError(`line ${sc.line}: dict key expected`);
      sc.p += m[0].length;
      return m[0];
    };
    for (;;) {
      if (sc.tryCh('}')) break;
      let k;
      if (sc.peekC() === '"') k = sc.string();
      else {
        // usda dict entries may carry an optional type word: `bool generated = 1`,
        // `dictionary Blender = { ... }`
        k = name();
        sc.ws();
        if (sc.s[sc.p] !== '=') { k = name(); sc.ws(); }
      }
      sc.needCh('=');
      entries.push([k, rawValue(sc)]);
      sc.tryCh(',');
    }
    return { k: 'dict', v: entries };
  }
  if (/[0-9.]/.test(c) || ((c === '+' || c === '-') && /[0-9.]/.test(sc.s[sc.p + 1] || ''))) {
    return { k: 'num', v: sc.number() };
  }
  if (/[A-Za-z_]/.test(c)) {
    const save = sc.p;
    let q = sc.p; while (q < sc.s.length && /[A-Za-z0-9_]/.test(sc.s[q])) q++;
    const t = sc.s.slice(sc.p, q);
    if (t === 'true' || t === 'false') { sc.p = q; return { k: 'bool', v: t === 'true' }; }
    if (t === 'None') { sc.p = q; return { k: 'num', v: 0 }; }
    // token: may contain ':' etc.
    sc.p = q;
    let tok = t;
    for (;;) {
      if (sc.s[sc.p] === ':') { sc.p++; const m = /^[A-Za-z0-9_.-]+/.exec(sc.s.slice(sc.p)); if (!m) break; tok += ':' + m[0]; sc.p += m[0].length; continue; }
      break;
    }
    void save;
    return { k: 'tok', v: tok };
  }
  throw new UsdaError(`line ${sc.line}: cannot parse value at '${c}'`);
}

// Convert raw value to typed {t, v, arr} using declared USD type name.
function conv(raw, typeName) {
  const arr = typeName.endsWith('[]');
  const base = arr ? typeName.slice(0, -2) : typeName;
  if (raw.k === 'dict') {
    const m = new Map();
    for (const [k, v] of raw.v) m.set(k, conv(v, 'token'));
    return { t: 'dict', v: m };
  }
  const td = BASET[base];
  if (!td) {
    // unknown/untyped: keep generic
    if (raw.k === 'str') return { t: 'string', v: raw.v };
    if (raw.k === 'path') return { t: 'path', v: raw.v };
    if (raw.k === 'asset') return { t: 'asset', v: raw.v };
    if (raw.k === 'num') return { t: 'double', v: raw.v };
    if (raw.k === 'tok') return { t: 'token', v: raw.v };
    if (raw.k === 'arr') return { t: 'unknown', arr: true, v: raw.v.map((r) => conv(r, base || 'token')) };
    return { t: 'unknown', v: null };
  }
  const [, n, kind] = td;
  const one = (r) => {
    if (kind === 'b') return r.k === 'bool' ? (r.v ? 1 : 0) : Number(r.v);
    if (kind === 's') {
      if (r.k === 'path') return r.v;
      if (r.k === 'str') return base === 'token' || base === 'asset' ? r.v : r.v;
      if (r.k === 'asset') return r.v;
      return String(r.v);
    }
    if (n === 1) return r.k === 'num' ? r.v : Number(r.v);
    // compound: tuple of numbers; quat gets real-last reorder. Nested
    // tuples (matrix rows authored as (x,y,z,w)) are flattened first.
    const items = r.k === 'tup' ? r.v : (r.k === 'arr' ? r.v : [r]);
    const num = (x) => {
      if (x && typeof x === 'object') return Number(x.v !== undefined ? x.v : x);
      return Number(x);
    };
    const flatten = (arr) => arr.flatMap((x) => (x && (x.k === 'tup' || x.k === 'arr')) ? flatten(x.v) : [num(x)]);
    let v = flatten(items);
    if (base.startsWith('quat') && v.length === 4) v = [v[1], v[2], v[3], v[0]]; // usda (w,x,y,z) -> [x,y,z,w]
    if (base.startsWith('matrix')) {
      const per = Math.round(Math.sqrt(v.length));
      const out = []; for (let i = 0; i < v.length; i += per) out.push(v.slice(i, i + per));
      v = out;
    }
    return v;
  };
  if (arr) return { t: typeName, arr: true, v: raw.k === 'arr' ? raw.v.map(one) : [raw].map(one) };
  return { t: typeName, v: one(raw) };
}

// Parse .usda text -> { specs: [ {path, specType, fields:Map} ], warnings:[] }
export function parseUsda(text) {
  const sc = new Scan(text);
  const specs = [];
  const warnings = [];

  if (sc.s[sc.p] === '#') { while (sc.p < sc.s.length && sc.s[sc.p] !== '\n') sc.p++; } // header line
  // layer metadata
  const pseudoFields = new Map();
  if (sc.peekC() === '(') {
    sc.p++;
    while (!sc.tryCh(')')) {
      const key = sc.ident();
      sc.needCh('=');
      const raw = rawValue(sc);
      const typeName = { defaultPrim: 'token', upAxis: 'token', metersPerUnit: 'double', timeCodesPerSecond: 'double', startsWith: 'double', endsWith: 'double', framesPerSecond: 'double', doc: 'string' }[key] || 'token';
      pseudoFields.set(key, conv(raw, typeName));
      sc.tryCh(',');
    }
  }
  specs.push({ path: '/', specType: 7, fields: pseudoFields });

  const parseBody = (parentPath) => {
    sc.needCh('{');
    for (;;) {
      if (sc.tryCh('}')) break;
      if (sc.eof()) throw new UsdaError('unexpected eof in prim body');
      const save = sc.p;
      {
        const save2 = sc.p;
        if (sc.isKw('def')) { parsePrim(parentPath, 0); continue; }
        if (sc.isKw('over')) { parsePrim(parentPath, 1); continue; }
        if (sc.isKw('class')) { parsePrim(parentPath, 2); continue; }
        sc.p = save2;
      }
      void save;
      if (sc.isKw('rel')) {
        const name = sc.propName();
        sc.needCh('=');
        const raw = rawValue(sc);
        const fields = new Map();
        fields.set('variability', { t: 'variability', v: 1 });
        const targets = raw.k === 'arr' ? raw.v.map((r) => r.v) : [raw.v];
        fields.set('targetPaths', { t: 'listop', v: { op: 'explicit', explicit: targets, added: [], prepended: [], appended: [], deleted: [], ordered: [] } });
        specs.push({ path: joinPath(parentPath, '.' + name), specType: 8, fields });
        continue;
      }
      if (sc.isKw('dictionary')) {
        // dictionary name = { ... } — store as dict value
        const name = sc.propName();
        sc.needCh('=');
        const raw = rawValue(sc);
        const fields = new Map();
        fields.set('typeName', { t: 'token', v: 'dictionary' });
        fields.set('default', conv(raw, 'dictionary'));
        specs.push({ path: joinPath(parentPath, '.' + name), specType: 1, fields });
        continue;
      }
      // attribute: [custom] [uniform] TYPE name[[]][.suffix] = value [ ( meta ) ]
      let custom = false, variability = 0;
      if (sc.isKw('custom')) custom = true;
      if (sc.isKw('uniform')) variability = 1;
      if (sc.isKw('custom')) custom = true;
      const typeTok = sc.propName(); // type identifier (no ':' expected)
      if (sc.peekC() === '=') {
        // Typeless declaration: `name = <path>` is an implicit relationship.
        sc.p++;
        const raw = rawValue(sc);
        const fields = new Map();
        fields.set('variability', { t: 'variability', v: 1 });
        const targets = raw.k === 'arr' ? raw.v.map((r) => r.v) : [raw.v];
        fields.set('targetPaths', { t: 'listop', v: { op: 'explicit', explicit: targets, added: [], prepended: [], appended: [], deleted: [], ordered: [] } });
        specs.push({ path: joinPath(parentPath, '.' + typeTok), specType: 8, fields });
        continue;
      }
      let typeName = typeTok;
      if (sc.tryCh('[')) { sc.needCh(']'); typeName = typeTok + '[]'; }
      const name = sc.propName();
      let suffix = null;
      if (sc.s[sc.p] === '.') { sc.p++; suffix = sc.ident(); }
      const fields = new Map();
      fields.set('custom', { t: 'bool', v: custom });
      fields.set('typeName', { t: 'token', v: typeName });
      fields.set('variability', { t: 'variability', v: variability });
      const path = joinPath(parentPath, '.' + name);
      if (suffix === 'timeSamples') {
        sc.needCh('=');
        sc.needCh('{');
        const times = [], samples = [];
        while (!sc.tryCh('}')) {
          const t = sc.number();
          sc.needCh(':');
          const raw = rawValue(sc);
          times.push(t); samples.push(conv(raw, typeName));
          sc.tryCh(',');
        }
        fields.set('timeSamples', { t: 'timeSamples', v: { times, samples } });
      } else if (suffix === 'connect' || suffix === 'connection' || suffix === 'connects') {
        sc.needCh('=');
        const raw = rawValue(sc);
        const targets = raw.k === 'arr' ? raw.v.map((r) => r.v) : [raw.v];
        fields.set('connections', { t: 'pathvector', v: targets });
      } else if (sc.tryCh('=')) {
        const raw = rawValue(sc);
        fields.set('default', conv(raw, typeName));
      }
      // bare declaration (e.g. `token outputs:surface`) is valid: no default.
      // optional trailing metadata ( ... )
      if (sc.peekC() === '(') {
        sc.p++;
        while (!sc.tryCh(')')) {
          const key = sc.ident();
          sc.needCh('=');
          const raw = rawValue(sc);
          const tn = { interpolation: 'token', elementSize: 'int', displayUnit: 'string', label: 'token', hidden: 'bool', role: 'token' }[key] || 'token';
          fields.set(key, conv(raw, tn));
          sc.tryCh(',');
        }
      }
      specs.push({ path, specType: 1, fields });
    }
  };

  const parsePrim = (parentPath, specifier) => {
    let typeName = null;
    if (sc.peekC() !== '"') typeName = sc.propName(); // bare identifier
    const name = sc.string();
    const path = parentPath === '/' ? '/' + name : parentPath + '/' + name;
    const fields = new Map();
    fields.set('specifier', { t: 'specifier', v: specifier });
    if (typeName) fields.set('typeName', { t: 'token', v: typeName });
    if (sc.peekC() === '(') {
      sc.p++;
      while (!sc.tryCh(')')) {
        // list-editing prefixes on metadata keys, e.g. ( prepend apiSchemas = [...] )
        for (;;) {
          const save = sc.p;
          if (sc.isKw('prepend') || sc.isKw('append') || sc.isKw('delete') || sc.isKw('add') || sc.isKw('block') || sc.isKw('custom')) continue;
          sc.p = save; break;
        }
        const key = sc.ident();
        sc.needCh('=');
        const raw = rawValue(sc);
        if (key === 'kind') fields.set('kind', conv(raw, 'token'));
        else if (key === 'references' || key === 'payloads' || key === 'variantSetOptions') warnings.push(`unsupported prim metadata '${key}' on ${path}`);
        else fields.set(key, conv(raw, 'token'));
        sc.tryCh(',');
      }
    }
    specs.push({ path, specType: 6, fields });
    if (sc.peekC() === '{') parseBody(path);
    else if (sc.s[sc.p] === ';') sc.p++;
  };

  // top level
  while (!sc.eof()) {
    const c = sc.peekC();
    if (c === '}') break;
    if (sc.isKw('def')) { parsePrim('/', 0); continue; }
    if (sc.isKw('over')) { parsePrim('/', 1); continue; }
    if (sc.isKw('class')) { parsePrim('/', 2); continue; }
    throw new UsdaError(`line ${sc.line}: unexpected top-level token '${sc.s[sc.p]}'`);
  }
  return { specs, warnings };
}

function joinPath(parent, prop) {
  return parent === '/' ? '/' + prop.slice(1) : parent + prop;
}

const FLOAT = 5126;
const UINT = 5125;
const ARRAY = 34962;
const ELEMENT = 34963;
const MAX_JOINTS_PER_SKIN = 64;

// ---------------------------------------------------------------------------
// Column-major 4x4 matrices (m[c*4+r]), USD row-vector semantics.
// ---------------------------------------------------------------------------

function matIdent() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }

function matMul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1]
                   + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function matTranslate(v) {
  const m = matIdent();
  m[12] = Number(v[0]); m[13] = Number(v[1]); m[14] = Number(v[2]);
  return m;
}

function matScale(v) {
  const m = matIdent();
  m[0] = Number(v[0]); m[5] = Number(v[1]); m[10] = Number(v[2]);
  return m;
}

// Right-hand rotation about `axis` by `deg` degrees, column form.
function matAxisAngle(axis, deg) {
  const x = Number(axis[0]), y = Number(axis[1]), z = Number(axis[2]);
  const n = Math.hypot(x, y, z) || 1;
  const ux = x / n, uy = y / n, uz = z / n;
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t), ic = 1 - c;
  return [
    ux * ux * ic + c,      ux * uy * ic + uz * s, ux * uz * ic - uy * s, 0,
    uy * ux * ic - uz * s, uy * uy * ic + c,      uy * uz * ic + ux * s, 0,
    uz * ux * ic + uy * s, uz * uy * ic - ux * s, uz * uz * ic + c,      0,
    0, 0, 0, 1,
  ];
}

// USD rotateXYZ = row Rx*Ry*Rz = column Rz*Ry*Rx.
function matRotateXYZ(v) {
  let m = matAxisAngle([1, 0, 0], v[0]);
  m = matMul(matAxisAngle([0, 1, 0], v[1]), m);
  m = matMul(matAxisAngle([0, 0, 1], v[2]), m);
  return m;
}

function matQuat(q) { // [x,y,z,w]
  const x = Number(q[0]), y = Number(q[1]), z = Number(q[2]), w = Number(q[3]);
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

// matrix4d in usda/crate is row-ordered; convert to column-major.
function matFromRows(flat) {
  // USD matrix4d is row-vector with the translation in the LAST ROW. The
  // engine matrix is column-vector, column-major linear (translation at
  // m[12..15]) — the transpose of a row-major linear array — so the same
  // linear order carries over unchanged: m[i] = f[i].
  const f = Array.isArray(flat[0]) ? flat.flat() : flat;
  return f.slice(0, 16).map(Number);
}

function decomposeTRS(m) {
  const len = (o) => Math.hypot(m[o], m[o + 1], m[o + 2]); // column offset
  let sx = len(0), sy = len(4), sz = len(8);
  const det3 = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  if (det3 < 0) sx = -sx;
  const rx = [m[0] / sx, m[1] / sx, m[2] / sx];
  const ry = [m[4] / sy, m[5] / sy, m[6] / sy];
  const rz = [m[8] / sz, m[9] / sz, m[10] / sz];
  const tr = rx[0] + ry[1] + rz[2];
  let q;
  if (tr > 0) {
    const s2 = Math.sqrt(tr + 1) * 2;
    q = [(ry[2] - rz[1]) / s2, (rz[0] - rx[2]) / s2, (rx[1] - ry[0]) / s2, 0.25 * s2];
  } else if (rx[0] > ry[1] && rx[0] > rz[2]) {
    const s2 = Math.sqrt(1 + rx[0] - ry[1] - rz[2]) * 2;
    q = [0.25 * s2, (ry[0] + rx[1]) / s2, (rz[0] + rx[2]) / s2, (rz[1] - ry[2]) / s2];
  } else if (ry[1] > rz[2]) {
    const s2 = Math.sqrt(1 + ry[1] - rx[0] - rz[2]) * 2;
    q = [(ry[0] + rx[1]) / s2, 0.25 * s2, (rz[1] + ry[2]) / s2, (rx[2] - rz[0]) / s2];
  } else {
    const s2 = Math.sqrt(1 + rz[2] - rx[0] - ry[1]) * 2;
    q = [(rz[0] + rx[2]) / s2, (rz[1] + ry[2]) / s2, 0.25 * s2, (rx[1] - ry[0]) / s2];
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return { t: [m[12], m[13], m[14]], q: q.map((x) => x / l), s: [sx, sy, sz] };
}

function matAffineInverse(a) {
  const R = [a[0], a[1], a[2], a[4], a[5], a[6], a[8], a[9], a[10]];
  const t = [a[12], a[13], a[14]];
  const det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[3] * (R[1] * R[8] - R[5] * R[6]) + R[6] * (R[1] * R[7] - R[4] * R[2]);
  if (!isFinite(det) || Math.abs(det) < 1e-12) return matIdent();
  const c = [
    (R[4] * R[8] - R[5] * R[7]) / det, (R[2] * R[7] - R[1] * R[8]) / det, (R[1] * R[5] - R[2] * R[4]) / det,
    (R[5] * R[6] - R[3] * R[8]) / det, (R[0] * R[8] - R[2] * R[6]) / det, (R[2] * R[3] - R[0] * R[5]) / det,
    (R[3] * R[7] - R[4] * R[6]) / det, (R[1] * R[6] - R[0] * R[7]) / det, (R[0] * R[4] - R[1] * R[3]) / det,
  ];
  // c is row-major inverse(R); column-major:
  const o = matIdent();
  o[0] = c[0]; o[1] = c[3]; o[2] = c[6];
  o[4] = c[1]; o[5] = c[4]; o[6] = c[7];
  o[8] = c[2]; o[9] = c[5]; o[10] = c[8];
  o[12] = -(c[0] * t[0] + c[3] * t[1] + c[6] * t[2]);
  o[13] = -(c[1] * t[0] + c[4] * t[1] + c[7] * t[2]);
  o[14] = -(c[2] * t[0] + c[5] * t[1] + c[8] * t[2]);
  return o;
}

// ---------------------------------------------------------------------------
// Layer normalization.
// ---------------------------------------------------------------------------

export function layerFromCrate(crate) {
  return crate.specs.map((s) => {
    const fields = new Map();
    for (const [k, rep] of s.fields) {
      let val = crate.unpack(rep);
      if (val && val.t === 'timeSamples') {
        val = { t: 'timeSamples', v: { times: val.v.times, samples: val.v.reps.map((r) => crate.unpack(r)) } };
      }
      fields.set(k, val);
    }
    return { path: s.path, specType: s.specType, fields };
  });
}

const NUMERIC_T = /^(float|double|half|int|uint|int64|uint64|timecode|bool)/;

function num(v) { return typeof v === 'number' ? v : Number(v); }

// LINEAR sample value at time t for one attr value {t,v,arr} or timeSamples.
function sampleValue(val, t) {
  if (!val) return null;
  if (val.t !== 'timeSamples') return val;
  const { times, samples } = val.v;
  if (times.length === 0) return null;
  if (t <= times[0]) return samples[0];
  if (t >= times[times.length - 1]) return samples[samples.length - 1];
  let i = 0;
  while (i + 1 < times.length && times[i + 1] < t) i++;
  const t0 = times[i], t1 = times[i + 1];
  const a = samples[i], b = samples[i + 1];
  if (t === t0) return a;
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  const lerp1 = (x, y) => x + (y - x) * f;
  if (typeof a.v === 'number') {
    // quat-ish types keep unit via nlerp
    return { t: a.t, v: lerp1(num(a.v), num(b.v)) };
  }
  const va = a.v, vb = b.v;
  if (Array.isArray(va) && Array.isArray(va[0])) {
    // nested (matrix) — linear on flat list
    const out = va.map((row, r) => row.map((x, c2) => lerp1(x, vb[r][c2])));
    return { t: a.t, v: out };
  }
  if (Array.isArray(va)) {
    const out = va.map((x, k) => lerp1(num(x), num(vb[k])));
    if (a.t.startsWith('quat')) {
      const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
      for (let k = 0; k < 4; k++) out[k] /= l;
    }
    return { t: a.t, v: out };
  }
  return a; // strings/tokens: hold previous (step)
}

// ---------------------------------------------------------------------------
// Scene IR.
// ---------------------------------------------------------------------------

export function buildScene(specsIn, warnings) {
  const warn = warnings || [];
  const specs = specsIn.filter((s) => typeof s.path === 'string');

  const prims = new Map(); // path -> {typeName, specifier, children:[], meta}
  const attrs = new Map(); // '/P.attr' -> fields Map
  const rels = new Map(); // '/P.rel' -> targets[]
  let meta = {};
  for (const s of specs) {
    if (s.specType === 7) {
      for (const [k, v] of s.fields) meta[k] = v;
      continue;
    }
    if (s.specType === 1) { attrs.set(s.path, s.fields); continue; }
    if (s.specType === 8) {
      const tp = s.fields.get('targetPaths');
      let targets = [];
      if (tp && tp.t === 'listop') targets = tp.v.explicit.concat(tp.v.added);
      else if (tp && tp.t === 'pathvector') targets = tp.v;
      const conn = s.fields.get('connections');
      if (conn && Array.isArray(conn.v)) targets = targets.concat(conn.v);
      rels.set(s.path, targets);
      continue;
    }
    if (s.specType === 6) {
      const tn = s.fields.get('typeName');
      const sp = s.fields.get('specifier');
      const kind = s.fields.get('kind');
      const rec = prims.get(s.path) || { typeName: null, specifier: 0, meta: {} };
      if (tn) rec.typeName = tn.v;
      if (sp) rec.specifier = sp.v;
      if (kind) rec.meta.kind = kind.v;
      for (const [k, v] of s.fields) {
        if (k === 'apiSchemas') warn.push(`apiSchemas on ${s.path} ignored`);
        if (k === 'references' || k === 'payload') warn.push(`external references/payloads unsupported (${s.path})`);
        if (k === 'variantSets') warn.push(`variants unsupported (${s.path})`);
      }
      prims.set(s.path, rec);
      continue;
    }
    // specType 9/10: relationship target / attribute connection child specs.
    const parent = s.path.replace(/\.[^.]*$/, '');
    const tgt = s.fields.get('target');
    if (tgt && (rels.has(parent) || attrs.has(s.path))) {
      const v = tgt.v;
      if (attrs.has(s.path) && !rels.has(s.path)) {
        const f = attrs.get(s.path);
        const ex = f.get('connections');
        if (ex) ex.v.push(v); else f.set('connections', { t: 'pathvector', v: [v] });
      } else if (rels.has(parent)) {
        rels.get(parent).push(v);
      }
    }
  }

  const attr = (p) => attrs.get(p);
  const attrDefault = (p) => { const f = attr(p); return f ? f.get('default') : undefined; };

  const isUnder = (p, anc) => p === anc || p.startsWith(anc + '/') || p.startsWith(anc + '.');

  // ---- materials + shaders ----
  const materials = []; // {name, baseColor, metallic, roughness, emissive, doubleSided}
  const matIndex = new Map();
  const textureNames = [];
  const textureSet = new Map();
  const shadersByMaterial = new Map(); // material path -> [shader paths]
  const shaderInputs = (sp) => {
    const out = new Map();
    for (const [ap, f] of attrs) if (ap.startsWith(sp + '.') && ap.slice(sp.length + 1).lastIndexOf('.') === -1) out.set(ap.slice(sp.length + 1), f);
    return out;
  };
  for (const [p, rec] of prims) {
    if (rec.typeName === 'Material' && rec.specifier !== 1) {
      matIndex.set(p, materials.length);
      materials.push({ name: p.split('/').pop(), baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5, emissive: [0, 0, 0], doubleSided: false, texture: null });
      const list = [];
      for (const q of prims.keys()) if (isUnder(q, p) && q !== p) {
        const typ = prims.get(q).typeName;
        if (typ === 'Shader' || attrs.has(q + '.inputs:file') || attrs.has(q + '.info:id')) list.push(q);
      }
      shadersByMaterial.set(p, list.sort());
    }
  }
  const addTexture = (name) => {
    if (!textureSet.has(name)) { textureSet.set(name, textureNames.length); textureNames.push(name); }
    return textureSet.get(name);
  };
  // resolve a shader output attr target (e.g. Tex.outputs:rgb) to texture file
  const resolveOutput = (targetPath) => {
    // target like /World/Materials/M_Tex/Tex.outputs:rgb
    const si = targetPath.lastIndexOf('.');
    if (si <= 0) return null;
    const shaderPath = targetPath.slice(0, si);
    const rec = prims.get(shaderPath);
    if (!rec || rec.typeName !== 'Shader') return null;
    const ins = shaderInputs(shaderPath);
    const info = attrs.get(shaderPath + '.info:id');
    const id = info ? String(info.get('default')?.v ?? rec.meta?.id ?? 'UsdUVTexture') : 'UsdUVTexture';
    if (id === 'UsdUVTexture' || id === 'UsdTransform2d' || id === 'UsdPrimvarReader_float2') {
      const file = ins.get('inputs:file');
      if (file) {
        const f = String(file.get('default')?.v ?? '');
        return f ? addTexture(f) : null;
      }
      // transform chain: follow inputs:st connection
      const stc = ins.get('inputs:st');
      if (stc) {
        const conn = stc.get('connections');
        if (conn && conn.v.length) return resolveOutput(String(conn.v[0]));
      }
      return null;
    }
    return null;
  };
  materials.forEach((mat, mi) => {
    const matPath = [...matIndex.keys()][mi];
    const shaders = shadersByMaterial.get(matPath) || [];
    let surface = null;
    for (const sp of shaders) {
      const idv = attrDefault(sp + '.info:id');
      if (idv && idv.v === 'UsdPreviewSurface') surface = sp;
    }
    if (!surface) return;
    const ins = shaderInputs(surface);
    const getVal = (name) => {
      const f = ins.get(name);
      if (!f) return null;
      const conn = f.get('connections');
      return { def: f.get('default'), conn: conn ? conn.v : null };
    };
    const c = getVal('inputs:diffuseColor');
    if (c) {
      if (c.conn && c.conn.length) { const ti = resolveOutput(String(c.conn[0])); if (ti !== null) mat.texture = textureNames[ti]; }
      if (c.def && Array.isArray(c.def.v)) mat.baseColor = [num(c.def.v[0]), num(c.def.v[1]), num(c.def.v[2]), 1];
    }
    const o = getVal('inputs:opacity');
    if (o && o.def && typeof o.def.v === 'number') mat.baseColor[3] = o.def.v;
    const me = getVal('inputs:metallic');
    if (me && me.def && typeof me.def.v === 'number') mat.metallic = me.def.v;
    const ro = getVal('inputs:roughness');
    if (ro && ro.def && typeof ro.def.v === 'number') mat.roughness = ro.def.v;
    const em = getVal('inputs:emissiveColor');
    if (em && em.def && Array.isArray(em.def.v)) mat.emissive = [num(em.def.v[0]), num(em.def.v[1]), num(em.def.v[2])];
    void ins;
  });

  // ---- nodes ----
  // Which prim paths become nodes: Xform / untyped / Mesh etc., excluding
  // Material/Shader/Skeleton subtrees (Skeleton joints become nodes too —
  // glTF skins reference them; SkelRoot itself is a node).
  const materialSubtree = new Set();
  for (const mp of matIndex.keys()) {
    for (const q of prims.keys()) if (isUnder(q, mp)) materialSubtree.add(q);
  }
  const nodes = [];
  const nodeIdx = new Map();
  const sortedPrimPaths = [...prims.keys()].filter((p) => p !== '/').sort();
  const subtreeOf = (p) => [...prims.keys()].filter((q) => isUnder(q, p) && q !== p);
  const isNodePrim = (p) => {
    const rec = prims.get(p);
    if (!rec) return false;
    if (materialSubtree.has(p)) return false;
    if (rec.typeName === 'Material' || rec.typeName === 'Shader') return false;
    if (rec.typeName === 'Scope') {
      // material/asset container: no renderable nodes in the subtree
      const kids = subtreeOf(p);
      const content = kids.filter((q) => {
        const r = prims.get(q);
        return r && r.typeName !== 'Material' && r.typeName !== 'Shader';
      });
      if (content.length === 0) return false;
    }
    return true;
  };
  // DFS from top-level prims so parents precede children.
  const topPaths = sortedPrimPaths.filter((p) => !p.slice(1).includes('/'));
  const addNode = (p) => {
    if (nodeIdx.has(p)) return nodeIdx.get(p);
    const parentPath = p.lastIndexOf('/') > 0 ? p.slice(0, p.lastIndexOf('/')) : '/';
    let parent = -1;
    if (parentPath !== '/' && isNodePrim(parentPath)) parent = addNode(parentPath);
    const rec = prims.get(p);
    const n = {
      name: p.split('/').pop(),
      parent,
      translation: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
      mesh: -1,
      skin: -1,
      bone: rec.typeName === 'Skeleton' ? false : false,
      path: p,
      anim: null,
    };
    nodeIdx.set(p, nodes.push(n) - 1);
    for (const q of sortedPrimPaths) {
      const pp = q.lastIndexOf('/') > 0 ? q.slice(0, q.lastIndexOf('/')) : '/';
      if (pp === p && isNodePrim(q)) addNode(q);
    }
    return nodeIdx.get(p);
  };
  for (const p of topPaths) if (isNodePrim(p)) addNode(p);

  // ---- xform ops ----
  const XFORM_OPS = ['translate', 'rotateX', 'rotateY', 'rotateZ', 'rotateXYZ', 'rotateXYX', 'orient', 'rotateQuaternion', 'scale', 'transform'];
  const opMatrix = (opName, val) => {
    if (!val) return matIdent();
    const base = opName.split(':')[1] ? opName : 'xformOp:' + opName;
    const short = base.slice('xformOp:'.length).split(':')[0];
    const v = val.v;
    switch (short) {
      case 'translate': return matTranslate(v);
      case 'scale': return matScale(v);
      case 'rotateX': return matAxisAngle([1, 0, 0], num(v));
      case 'rotateY': return matAxisAngle([0, 1, 0], num(v));
      case 'rotateZ': return matAxisAngle([0, 0, 1], num(v));
      case 'rotateXYZ': return matRotateXYZ(v);
      case 'orient': return matQuat(v); // quatf [w,x,y,z] -> reader returns [x,y,z,w]? orientation is quatf; crate quat = xyzw already
      case 'rotateQuaternion': return matQuat(v);
      case 'transform': return matFromRows(v);
      default: warn.push(`xformOp '${short}' unsupported (treated as identity)`); return matIdent();
    }
  };
  const primMatrixAt = (p, t) => {
    const orderF = attr(p + '.xformOpOrder');
    const order = orderF ? (attrDefault(p + '.xformOpOrder')?.v || []) : [];
    if (!Array.isArray(order) || order.length === 0) return matIdent();
    let m = matIdent();
    for (const opName of order) {
      const f = attr(`${p}.${opName}`);
      if (!f) { warn.push(`missing ${opName} on ${p}`); continue; }
      let v = null;
      if (f.get('timeSamples')) v = sampleValue({ t: 'timeSamples', v: tsOf(f) }, t);
      else v = f.get('default');
      // column composition: USD row p*M1*M2 -> column ...M2*M1 (prepend)
      m = matMul(opMatrix(String(opName), v), m);
    }
    return m;
  };
  function tsOf(f) {
    const ts = f.get('timeSamples');
    return ts ? ts.v : { times: [], samples: [] };
  }

  // static pose + animation keys
  for (const n of nodes) {
    const p = n.path;
    const orderF = attr(p + '.xformOpOrder');
    const order = orderF ? (attrDefault(p + '.xformOpOrder')?.v || []) : [];
    let animated = false;
    const times = new Set();
    for (const opName of order) {
      const f = attr(`${p}.${opName}`);
      if (f && f.get('timeSamples')) { animated = true; for (const t of tsOf(f).times) times.add(t); }
    }
    const trs0 = decomposeTRS(primMatrixAt(p, animated ? Math.min(...times) : 0));
    n.translation = trs0.t; n.rotation = trs0.q; n.scale = trs0.s;
    if (animated) {
      const T = [...times].sort((a, b) => a - b);
      const translations = [], rotations = [], scales = [];
      for (const t of T) {
        const d = decomposeTRS(primMatrixAt(p, t));
        translations.push(d.t[0], d.t[1], d.t[2]);
        rotations.push(d.q[0], d.q[1], d.q[2], d.q[3]);
        scales.push(d.s[0], d.s[1], d.s[2]);
      }
      n.anim = { times: T, translations, rotations, scales };
    }
  }

  // ---- meshes ----
  const meshes = [];
  for (const [p, rec] of sortedPrimPaths.map((q) => [q, prims.get(q)])) {
    if (rec && rec.typeName === 'Mesh' && !materialSubtree.has(p)) {
      meshes.push(buildMesh(p, warn));
    }
  }
  function buildMesh(p, warn) {
    const pts = attrDefault(`${p}.points`);
    if (!pts || !Array.isArray(pts.v)) { warn.push(`mesh ${p} without points skipped`); return null; }
    const positions = pts.v.map((v) => [num(v[0]), num(v[1]), num(v[2])]);
    const fvc = attrDefault(`${p}.faceVertexCounts`)?.v || [];
    const fvi = attrDefault(`${p}.faceVertexIndices`)?.v || [];
    const triangles = []; // arrays of [v0,v1,v2]
    let idx = 0;
    for (const c of fvc) {
      const cnt = c | 0;
      if (idx + cnt > fvi.length) break;
      for (let k = 1; k + 1 < cnt; k++) {
        triangles.push([fvi[idx] | 0, fvi[idx + k] | 0, fvi[idx + k + 1] | 0]);
      }
      idx += cnt;
    }
    const subdiv = attrDefault(`${p}.subdivisionScheme`);
    if (subdiv && subdiv.v && subdiv.v !== 'none') warn.push(`subdivision '${subdiv.v}' on ${p} skipped`);
    const nc = triangles.length * 3;
    const pos = new Float32Array(nc * 3);
    const nrm = new Float32Array(nc * 3);
    const uv = new Float32Array(nc * 2);
    const tan = new Float32Array(nc * 4);
    const col = new Float32Array(nc * 4);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < nc; i++) {
      const v = positions[triangles[Math.floor(i / 3)][i % 3]] || [0, 0, 0];
      pos[i * 3] = v[0]; pos[i * 3 + 1] = v[1]; pos[i * 3 + 2] = v[2];
      for (let k = 0; k < 3; k++) {
        if (v[k] < min[k]) min[k] = v[k];
        if (v[k] > max[k]) max[k] = v[k];
      }
      tan[i * 4] = 1; tan[i * 4 + 3] = 1;
      col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = col[i * 4 + 3] = 1;
    }
    const expand = (name, width, outArr, stride) => {
      const f = attr(`${p}.${name}`);
      if (!f) return false;
      const def = f.get('default');
      if (!def) return false;
      const interp = String(f.get('interpolation')?.v || (name === 'primvars:st' ? 'vertex' : 'vertex'));
        if (interp === 'faceVarying') {
        const vals = def.v;
        if (vals.length !== nc) {
          // e.g. authored on untriangulated quads; caller falls back (flat normals / no uv)
          warn.push(`${p}.${name} faceVarying count ${vals.length} != corners ${nc}, ignoring`);
          return false;
        }
        for (let c = 0; c < nc; c++) {
          const e = vals[c];
          for (let k = 0; k < width; k++) outArr[c * stride + k] = num(Array.isArray(e) ? e[k] : e);
        }
        return true;
      }
      const vals = def.v;
      for (let c = 0; c < nc; c++) {
        const vi = triangles[Math.floor(c / 3)][c % 3];
        const e = vals[vi] ?? vals[0];
        for (let k = 0; k < width; k++) outArr[c * stride + k] = num(Array.isArray(e) ? e[k] : e);
      }
      return true;
    };
    let hasNormal = expand('normals', 3, nrm, 3) || expand('primvars:normals', 3, nrm, 3);
    const hasUv = expand('primvars:st', 2, uv, 2);
    if (!hasNormal) {
      // flat normals from the triangle plane
      for (let t = 0; t < triangles.length; t++) {
        const [a, b, c] = triangles[t];
        const pa = positions[a] || [0, 0, 0], pb = positions[b] || [0, 0, 0], pc = positions[c] || [0, 0, 0];
        const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        const v2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
        let nx = u[1] * v2[2] - u[2] * v2[1], ny = u[2] * v2[0] - u[0] * v2[2], nz = u[0] * v2[1] - u[1] * v2[0];
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        for (let k = 0; k < 3; k++) { nrm[t * 9 + k * 3] = nx; nrm[t * 9 + k * 3 + 1] = ny; nrm[t * 9 + k * 3 + 2] = nz; }
      }
      hasNormal = true;
    }
    // tangents: uniform (1,0,0,1) default already set; upgrade with uv if simple
    void hasUv;
    // material binding
    let matIdx = 0; // 1-based into materials+... FBX convention: 0 none
    const binding = rels.get(`${p}.material:binding`);
    if (binding && binding.length) {
      for (const mp of binding) {
        // relationship targets may be stored with property suffix stripped
        const base = String(mp).replace(/\.[^.]*$/, '');
        const mi = matIndex.get(base) ?? matIndex.get(String(mp));
        if (mi !== undefined) { matIdx = mi + 1; break; }
      }
      if (!matIdx) warn.push(`unresolved material binding ${binding[0]} on ${p}`);
    }
    const cornerMat = matIdx ? new Int32Array(nc).fill(matIdx) : null;
    // skel weights
    const ji = attr(`${p}.skel:jointIndices`);
    const jw = attr(`${p}.skel:jointWeights`);
    let joints = null, weights = null, maxW = 0, skinRef = null;
    if (ji && jw) {
      const eszI = ji.get('elementSize')?.v | 0 || 1;
      const jv = ji.get('default').v; // flat int[]
      const wv = jw.get('default').v;
      const eszW = jw.get('elementSize')?.v | 0 || (Array.isArray(wv[0]) ? wv[0].length : 1);
      maxW = Math.max(eszI, eszW);
      const flatW = Array.isArray(wv[0]) ? wv.flat() : wv;
      joints = new Float32Array(nc * 4);
      weights = new Float32Array(nc * 4);
      for (let c = 0; c < nc; c++) {
        const vi = triangles[Math.floor(c / 3)][c % 3];
        for (let k = 0; k < 4; k++) {
          const g = vi * eszI + k;
          joints[c * 4 + k] = k < eszI && g < jv.length ? num(jv[g]) : 0;
          const gw = vi * eszW + k;
          weights[c * 4 + k] = k < eszW && gw < flatW.length ? num(flatW[gw]) : 0;
        }
      }
      const rootF = attr(`${p}.skel:rootJoint`);
      const rootPath = rootF ? String(rootF.get('default')?.v || '') : '';
      skinRef = { rootPath, maxW };
    }
    return { name: p.split('/').pop(), path: p, pos, nrm, uv, tan, col, min, max, nc, cornerMat, joints, weights, skin: skinRef };
  }
  const meshList = meshes.filter(Boolean);
  meshList.forEach((m, mi) => {
    const n = nodes[nodeIdx.get(m.path)];
    if (n) n.mesh = mi;
  });

  // ---- skins ----
  const skins = [];
  for (const m of meshList) {
    if (!m.skin) continue;
    const rootPath = m.skin.rootPath;
    // skeleton prim: nearest ancestor of rootPath typed Skeleton
    let skPath = null;
    if (rootPath) for (const [p, rec] of prims) if (rec.typeName === 'Skeleton' && isUnder(rootPath, p)) skPath = p;
    if (!skPath) {
      // no explicit rootJoint: a single Skeleton (or joints-attr prim) wins
      const skels = [...prims.entries()].filter(([, rec]) => rec.typeName === 'Skeleton').map(([p]) => p);
      const jointed = [...prims.keys()].filter((q) => {
        const f = attrs.get(q + '.joints');
        return f && f.get('typeName')?.v === 'token[]' && f.get('default')?.arr;
      });
      const pool = skels.length ? skels : jointed;
      if (pool.length === 1) skPath = pool[0];
    }
    let jointPaths = [];
    if (skPath) {
      const jf = attrDefault(`${skPath}.joints`);
      const rel = jf && Array.isArray(jf.v) ? jf.v : [];
      jointPaths = rel
        .map((tok) => (skPath === '/' ? '/' + tok : skPath + '/' + tok))
        .filter((jp) => prims.has(jp)); // dangling joint tokens must not add phantom nodes
    } else if (rootPath) {
      jointPaths.push(rootPath);
      for (const q of prims.keys()) if (isUnder(q, rootPath) && q !== rootPath && !q.includes('.')) jointPaths.push(q);
    }
    jointPaths = jointPaths.filter((jp) => prims.has(jp));
    if (!jointPaths.length) { warn.push(`mesh ${m.path}: no reachable skeleton joints`); continue; }
    // ensure joint prims are nodes
    const joints = [];
    const ibm = new Float32Array(jointPaths.length * 16);
    const worldMat = (p) => {
      const last = p.lastIndexOf('/');
      const parentPath = last <= 0 ? '/' : p.slice(0, last);
      const pm = parentPath !== '/' && prims.has(parentPath) ? worldMat(parentPath) : matIdent();
      return matMul(primMatrixAt(p, 0), pm);
    };
    // column-major world: local * parent? USD row semantics: world_row = local_row * parent_row -> column world = parent_col * local_col
    const worldCol = (p) => {
      const last = p.lastIndexOf('/');
      const parentPath = last <= 0 ? '/' : p.slice(0, last);
      const pm = parentPath !== '/' && prims.has(parentPath) ? worldCol(parentPath) : matIdent();
      return matMul(pm, primMatrixAt(p, 0));
    };
    void worldMat;
    jointPaths.forEach((jp) => {
      if (joints.length >= MAX_JOINTS_PER_SKIN) return;
      const ni = addNode(jp);
      if (nodes[ni].mesh < 0 && nodes[ni].skin < 0) nodes[ni].bone = true;
      joints.push(ni);
    });
    jointPaths.slice(0, MAX_JOINTS_PER_SKIN).forEach((jp, k) => {
      const inv = matAffineInverse(worldCol(jp));
      for (let i = 0; i < 16; i++) ibm[k * 16 + i] = inv[i];
    });
    // skel:jointIndices index into the skeleton joints list; the glTF skin
    // joints array is built from that same list, so ids map 1:1 up to the cap.
    const cap = Math.min(jointPaths.length, MAX_JOINTS_PER_SKIN);
    if (m.joints) {
      for (let i = 0; i < m.joints.length; i++) {
        const j = m.joints[i] | 0;
        m.joints[i] = j < cap ? j : 0;
      }
    }
    const si = skins.length;
    skins.push({ mesh: meshList.indexOf(m), joints, ibm, maxWeights: m.skin.maxW });
    const n = nodes[nodeIdx.get(m.path)];
    if (n) n.skin = si;
  }

  const textures = textureNames.map((name) => ({ name, content: null }));
  const roots = [];
  for (const n of nodes) {
    if (n.parent < 0 || !nodes[n.parent]) roots.push(n);
  }
  return {
    meshes: meshList, nodes, materials, textures, skins, roots,
    meta: { upAxis: meta.upAxis?.v || 'Y', defaultPrim: meta.defaultPrim?.v || null },
  };
}

// ---------------------------------------------------------------------------
// GLB assembly (mirrors buildFbxGlb conventions).
// ---------------------------------------------------------------------------

function u8bytes(a) { return new Uint8Array(a.buffer, a.byteOffset, a.byteLength); }

export function buildGlb(scene) {
  const { meshes, nodes, materials, textures, skins } = scene;
  const bin = [];
  let binLen = 0;
  const bufferViews = [];
  const accessors = [];
  const images = [];
  const align4 = () => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) { bin.push(new Uint8Array(pad)); binLen += pad; }
  };
  const addView = (bytes, target) => {
    align4();
    const off = binLen;
    bin.push(bytes);
    binLen += bytes.length;
    const bv = { buffer: 0, byteOffset: off, byteLength: bytes.length };
    if (target) bv.target = target;
    bufferViews.push(bv);
    return bufferViews.length - 1;
  };
  const addFloat = (arr, type, count, target, minMax) => {
    const view = addView(u8bytes(arr), target);
    const acc = { bufferView: view, componentType: FLOAT, count, type };
    if (minMax) { acc.min = minMax.min; acc.max = minMax.max; }
    accessors.push(acc);
    return accessors.length - 1;
  };

  const gltfNodes = [];
  for (const n of nodes) {
    const node = {};
    if (n.name) node.name = n.name;
    if (n.translation.some((v) => v !== 0)) node.translation = n.translation;
    if (n.rotation[3] !== 1 || n.rotation[0] || n.rotation[1] || n.rotation[2]) node.rotation = n.rotation;
    if (n.scale.some((v) => v !== 1)) node.scale = n.scale;
    gltfNodes.push(node);
  }
  nodes.forEach((n, i) => {
    if (n.parent >= 0 && nodes[n.parent]) {
      const pn = gltfNodes[n.parent];
      (pn.children || (pn.children = [])).push(i);
    }
  });

  const gltfMaterials = materials.map((m) => {
    const mat = {
      name: m.name || undefined,
      pbrMetallicRoughness: {
        baseColorFactor: m.baseColor,
        metallicFactor: m.metallic,
        roughnessFactor: m.roughness,
      },
    };
    if (m.emissive.some((v) => v !== 0)) mat.emissiveFactor = m.emissive;
    if (m.doubleSided) mat.doubleSided = true;
    if (m.baseColor[3] < 1) mat.alphaMode = 'BLEND';
    return mat;
  });

  textures.forEach((t) => {
    if (!t.content || t.content.length === 0) return;
    let mime = null;
    if (t.content[0] === 0x89 && t.content[1] === 0x50) mime = 'image/png';
    else if (t.content[0] === 0xff && t.content[1] === 0xd8) mime = 'image/jpeg';
    if (!mime) return;
    const view = addView(t.content);
    images.push({ bufferView: view, mimeType: mime, name: t.name || undefined });
  });

  const gltfMeshes = [];
  const skinOfMesh = new Map();
  skins.forEach((sk, si) => { if (!skinOfMesh.has(sk.mesh)) skinOfMesh.set(sk.mesh, si); });
  meshes.forEach((m) => {
    const attributes = {
      POSITION: addFloat(m.pos, 'VEC3', m.nc, ARRAY, { min: m.min, max: m.max }),
      NORMAL: addFloat(m.nrm, 'VEC3', m.nc, ARRAY),
      TEXCOORD_0: addFloat(m.uv, 'VEC2', m.nc, ARRAY),
      TANGENT: addFloat(m.tan, 'VEC4', m.nc, ARRAY),
      COLOR_0: addFloat(m.col, 'VEC4', m.nc, ARRAY),
    };
    const idx = new Uint32Array(m.nc);
    for (let i = 0; i < m.nc; i++) idx[i] = i;
    const idxView = addView(u8bytes(idx), ELEMENT);
    accessors.push({ bufferView: idxView, componentType: UINT, count: m.nc, type: 'SCALAR' });
    const prim = { attributes, indices: accessors.length - 1, mode: 4 };
    const matVal = m.cornerMat ? m.cornerMat[0] : 0;
    if (matVal > 0) prim.material = matVal - 1;
    const si = skinOfMesh.get(meshes.indexOf(m));
    if (si !== undefined && m.joints) {
      const jf = new Float32Array(m.nc * 4);
      const wf = new Float32Array(m.nc * 4);
      for (let i = 0; i < m.nc * 4; i++) {
        jf[i] = Math.max(0, Math.min(63, m.joints[i] | 0));
        wf[i] = Math.max(0, Math.min(1, m.weights[i]));
      }
      attributes.JOINTS_0 = addFloat(jf, 'VEC4', m.nc, ARRAY);
      attributes.WEIGHTS_0 = addFloat(wf, 'VEC4', m.nc, ARRAY);
    }
    gltfMeshes.push({ name: m.name || undefined, primitives: [prim] });
  });

  nodes.forEach((n, i) => {
    if (n.mesh >= 0) gltfNodes[i].mesh = n.mesh;
    if (n.mesh >= 0 && n.skin >= 0) gltfNodes[i].skin = n.skin;
  });
  const gltfSkins = skins.map((sk) => ({
    joints: sk.joints,
    inverseBindMatrices: addFloat(sk.ibm, 'MAT4', sk.joints.length),
  }));

  const gltfAnims = [];
  const samplers = [], channels = [];
  for (let ni = 0; ni < nodes.length; ni++) {
    const n = nodes[ni];
    if (!n.anim) continue;
    const times = new Float32Array(n.anim.times);
    const addSamp = (out, type) => {
      const input = addFloat(times, 'SCALAR', times.length);
      const output = addFloat(out, type, out.length / (type === 'VEC4' ? 4 : 3));
      samplers.push({ input, interpolation: 'LINEAR', output });
      return samplers.length - 1;
    };
    const move = n.anim.translations, rot = n.anim.rotations, scl = n.anim.scales;
    let animT = false, animR = false, animS = false;
    for (let k = 0; k < times.length; k++) {
      if (!animT && Math.abs(move[k * 3] - n.translation[0]) + Math.abs(move[k * 3 + 1] - n.translation[1]) + Math.abs(move[k * 3 + 2] - n.translation[2]) > 1e-9) animT = true;
      if (!animR && (Math.abs(rot[k * 4]) + Math.abs(rot[k * 4 + 1]) + Math.abs(rot[k * 4 + 2]) + Math.abs(Math.abs(rot[k * 4 + 3]) - 1)) > 1e-9) animR = true;
      if (!animS && (Math.abs(scl[k * 3] - 1) + Math.abs(scl[k * 3 + 1] - 1) + Math.abs(scl[k * 3 + 2] - 1)) > 1e-9) animS = true;
    }
    if (animT) channels.push({ sampler: addSamp(new Float32Array(move), 'VEC3'), target: { node: ni, path: 'translation' } });
    if (animR) channels.push({ sampler: addSamp(new Float32Array(rot), 'VEC4'), target: { node: ni, path: 'rotation' } });
    if (animS) channels.push({ sampler: addSamp(new Float32Array(scl), 'VEC3'), target: { node: ni, path: 'scale' } });
  }
  if (channels.length) gltfAnims.push({ name: undefined, samplers, channels });

  align4();
  const rootList = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.parent < 0 || !nodes[n.parent]) rootList.push(i);
  }
  const doc = {
    asset: { version: '2.0', generator: 'Bloodstone usdImport L3' },
    scene: 0,
    scenes: [{ nodes: rootList }],
    nodes: gltfNodes,
    meshes: gltfMeshes,
    materials: gltfMaterials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };
  if (gltfSkins.length > 0) doc.skins = gltfSkins;
  if (gltfAnims.length > 0) doc.animations = gltfAnims;
  if (images.length > 0) doc.images = images;

  const jsonBuf = new TextEncoder().encode(JSON.stringify(doc));
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const jsonChunk = new Uint8Array(jsonBuf.length + jsonPad);
  jsonChunk.set(jsonBuf);
  jsonChunk.fill(0x20, jsonBuf.length);
  const binChunk = new Uint8Array(binLen + ((4 - (binLen % 4)) % 4));
  let bo = 0;
  for (const c of bin) { binChunk.set(c, bo); bo += c.length; }
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonChunk.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonChunk, 20);
  const bh = 20 + jsonChunk.length;
  dv.setUint32(bh, binChunk.length, true);
  dv.setUint32(bh + 4, 0x004e4942, true);
  out.set(binChunk, bh + 8);
  return out;
}

// ---------------------------------------------------------------------------
// Facade.
// ---------------------------------------------------------------------------

export function decodeScene(bytes) {
  const warnings = [];
  let specs;
  const magic = typeof bytes === 'string' ? bytes.slice(0, 8) : String.fromCharCode(...bytes.subarray(0, 8));
  if (magic === 'PXR-USDC') {
    const crate = new CrateFile(bytes);
    specs = layerFromCrate(crate);
  } else {
    const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
    const L = parseUsda(text);
    specs = L.specs;
    for (const w of L.warnings) warnings.push(w);
  }
  const scene = buildScene(specs, warnings);
  scene.warnings = warnings;
  return scene;
}

export function createUsdDecoder() {
  return {
    decodeScene(bytes) { return decodeScene(bytes); },
    buildGlb(scene) { return buildGlb(scene); },
  };
}
