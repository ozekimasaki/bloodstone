#!/bin/sh
# Draco mesh decoder: freestanding wasm32 module (stub libc/STL).
set -u
cd "$(dirname "$0")/../.."
export PATH="$HOME/.local/bin:$PATH"
CXX=${CXX:-clang++}
if ! command -v wasm-ld >/dev/null 2>&1; then echo "wasm-ld not found" >&2; exit 1; fi
mkdir -p dist/draco_wasm_obj
WFLAGS="--target=wasm32 -O2 -nostdlib -fno-builtin -fno-exceptions -fno-rtti -fno-strict-aliasing -std=c++17 -I native/draco_decode/wasm_include -I native/draco_decode"
fail=0
for f in $(find native/draco_decode/draco -name "*.cc" -not -path "*/io/*"); do
    o="dist/draco_wasm_obj/$(echo "$f" | sed 's|native/draco_decode/draco/||; s|/|_|g; s|\.cc$|.o|')"
    $CXX $WFLAGS -c "$f" -o "$o" || { echo "FAILFILE $f"; fail=1; }
done
$CXX $WFLAGS -c native/draco_decode/decode.cpp -o dist/draco_wasm_obj/decode_export.o || fail=1
$CXX $WFLAGS -c native/draco_decode/file_utils_stub.cpp -o dist/draco_wasm_obj/file_utils_stub.o || fail=1
$CXX $WFLAGS -c native/draco_decode/decode_wasm.cpp -o dist/draco_wasm_obj/decode_wasm.o || fail=1
if [ "$fail" -ne 0 ]; then echo "compile errors present"; exit 1; fi
$CXX $WFLAGS \
    -Wl,--no-entry \
    -Wl,--export=bsd_decode_mesh \
    -Wl,--export=bs_alloc \
    -Wl,--export=bs_reset \
    -Wl,--export-memory \
    -Wl,--initial-memory=67108864 \
    -Wl,--max-memory=268435456 \
    -Wl,--stack-first \
    -z stack-size=262144 \
    -o dist/draco_decode.wasm \
    dist/draco_wasm_obj/*.o
size=$(wc -c < dist/draco_decode.wasm | tr -d ' ')
echo "draco wasm size=$size"
node -e '
const fs = require("fs");
const bytes = fs.readFileSync("dist/draco_decode.wasm");
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) { console.error("unexpected wasm imports:", JSON.stringify(imports)); process.exit(1); }
const names = WebAssembly.Module.exports(mod).map((e) => e.name);
for (const req of ["bsd_decode_mesh", "bs_alloc", "bs_reset", "memory"]) {
  if (!names.includes(req)) { console.error("missing wasm export:", req); process.exit(1); }
}
console.log("draco wasm exports=" + names.join(","));
'