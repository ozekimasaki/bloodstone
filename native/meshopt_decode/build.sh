#!/bin/sh
# EXT_meshopt_compression decoder: native objects + standalone wasm32 module.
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
SRC="native/meshopt_decode/decode.cpp native/meshopt_decode/vertexcodec.cpp native/meshopt_decode/indexcodec.cpp native/meshopt_decode/vertexfilter.cpp"
$CXX -O2 -fno-exceptions -fno-rtti -I native/meshopt_decode -c native/meshopt_decode/decode.cpp -o dist/meshopt_decode.o
$CXX -O2 -fno-exceptions -fno-rtti -I native/meshopt_decode -c native/meshopt_decode/vertexcodec.cpp -o dist/meshopt_vertexcodec.o
$CXX -O2 -fno-exceptions -fno-rtti -I native/meshopt_decode -c native/meshopt_decode/indexcodec.cpp -o dist/meshopt_indexcodec.o
$CXX -O2 -fno-exceptions -fno-rtti -I native/meshopt_decode -c native/meshopt_decode/vertexfilter.cpp -o dist/meshopt_vertexfilter.o
$CXX --target=wasm32 -O2 -nostdlib -fno-builtin -fno-exceptions -fno-rtti \
    -I native/meshopt_decode/wasm_include -I native/meshopt_decode \
    -Wl,--no-entry \
    -Wl,--export=bsm_decode_vertices \
    -Wl,--export=bsm_decode_indices \
    -Wl,--export=bs_alloc \
    -Wl,--export=bs_reset \
    -Wl,--export-memory \
    -Wl,--initial-memory=67108864 \
    -Wl,--max-memory=134217728 \
    -Wl,--stack-first \
    -z stack-size=65536 \
    -o dist/meshopt_decode.wasm \
    $SRC native/meshopt_decode/decode_wasm.cpp
size=$(wc -c < dist/meshopt_decode.wasm | tr -d ' ')
if [ "$size" -ge 1048576 ]; then
    echo "build.sh: dist/meshopt_decode.wasm too large ($size bytes)" >&2
    exit 1
fi
node -e '
const fs = require("fs");
const bytes = fs.readFileSync("dist/meshopt_decode.wasm");
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) { console.error("unexpected wasm imports:", JSON.stringify(imports)); process.exit(1); }
const names = WebAssembly.Module.exports(mod).map((e) => e.name);
for (const req of ["bsm_decode_vertices", "bsm_decode_indices", "bs_alloc", "bs_reset", "memory"]) {
  if (!names.includes(req)) { console.error("missing wasm export:", req); process.exit(1); }
}
console.log("meshopt wasm size=" + bytes.length + " exports=" + names.join(","));
'
echo "built dist/meshopt_decode.o dist/meshopt_decode.wasm"
