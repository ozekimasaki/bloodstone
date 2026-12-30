#!/bin/sh
# KTX2/Basis Universal transcoder: native objects + standalone wasm32 module (RGBA8 output).
set -eu
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
CXX=${CXX:-clang++}
export PATH="$HOME/.local/bin:$PATH"
if ! command -v wasm-ld >/dev/null 2>&1; then
    echo "build.sh: wasm-ld not found" >&2
    exit 1
fi
mkdir -p dist
DEFS="-DBASISU_SUPPORT_ENCODER=0 -DBASISD_SUPPORT_KTX2_ZSTD=1 -DBASISU_NO_ITERATOR_DEBUG_LEVEL=1"
# Native objects (host STL).
$CXX -O2 -std=c++17 -fno-exceptions -fno-rtti -fno-strict-aliasing $DEFS \
    -I native/basis_decode -c native/basis_decode/basisu_transcoder.cpp -o dist/basis_transcoder.o
$CXX -O2 -std=c++17 -fno-exceptions -fno-rtti -fno-strict-aliasing $DEFS \
    -I native/basis_decode -c native/basis_decode/decode.cpp -o dist/basis_decode.o
${CC:-clang} -O2 -fno-builtin -DBASISD_SUPPORT_KTX2_ZSTD=1 -I native/basis_decode -I native/zstd -x c -c native/basis_decode/zstddeclib.c -o dist/basis_zstd.o
# Freestanding wasm32 module (stub libc/STL).
${CC:-clang} --target=wasm32 -O2 -nostdlib -fno-builtin -fno-strict-aliasing -std=c11 \
    -DBASISD_SUPPORT_KTX2_ZSTD=1 -I native/basis_decode/wasm_include -I native/basis_decode -I native/zstd \
    -x c -c native/basis_decode/zstddeclib.c -o dist/basis_zstd_wasm.o
$CXX --target=wasm32 -O2 -nostdlib -fno-builtin -fno-exceptions -fno-rtti -fno-strict-aliasing -std=c++17 \
    $DEFS \
    -I native/basis_decode/wasm_include -I native/basis_decode -I native/zstd \
    -Wl,--no-entry \
    -Wl,--export=bsk_transcode_rgba8 \
    -Wl,--export=bsk_level_count \
    -Wl,--export=bsk_last_error \
    -Wl,--export=bs_alloc \
    -Wl,--export=bs_reset \
    -Wl,--export-memory \
    -Wl,--initial-memory=67108864 \
    -Wl,--max-memory=268435456 \
    -Wl,--stack-first \
    -z stack-size=262144 \
    -o dist/basis_decode.wasm \
    native/basis_decode/basisu_transcoder.cpp native/basis_decode/decode.cpp native/basis_decode/decode_wasm.cpp dist/basis_zstd_wasm.o
size=$(wc -c < dist/basis_decode.wasm | tr -d ' ')
if [ "$size" -ge 2097152 ]; then
    echo "build.sh: dist/basis_decode.wasm too large ($size bytes)" >&2
    exit 1
fi
node -e '
const fs = require("fs");
const bytes = fs.readFileSync("dist/basis_decode.wasm");
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) { console.error("unexpected wasm imports:", JSON.stringify(imports)); process.exit(1); }
const names = WebAssembly.Module.exports(mod).map((e) => e.name);
for (const req of ["bsk_transcode_rgba8", "bsk_level_count", "bsk_last_error", "bs_alloc", "bs_reset", "memory"]) {
  if (!names.includes(req)) { console.error("missing wasm export:", req); process.exit(1); }
}
console.log("basis wasm size=" + bytes.length + " exports=" + names.join(","));
'
echo "built dist/basis_decode.o dist/basis_decode.wasm"