#!/bin/sh
# Shared PNG/JPEG -> RGBA8 decoder: native object + standalone wasm32 module.
set -eu
cd "$(dirname "$0")/../.."

ROOT=$(pwd)
CC=${CC:-clang}

export PATH="$HOME/.local/bin:$PATH"
if ! command -v wasm-ld >/dev/null 2>&1; then
    echo "build.sh: wasm-ld not found (expected at $HOME/.local/bin/wasm-ld or in PATH)" >&2
    exit 1
fi

mkdir -p dist

# Native host object (libc/libm provided by the host link).
$CC -O2 -c native/image_decode/decode.c -o dist/image_decode.o

# Freestanding wasm32 module with no imports.
$CC --target=wasm32 -O2 -nostdlib -fno-builtin -Wno-unused-function \
    -I native/image_decode/wasm_include \
    -Wl,--no-entry \
    -Wl,--export=bs_decode_image \
    -Wl,--export=bs_alloc \
    -Wl,--export=bs_reset \
    -Wl,--export-memory \
    -Wl,--initial-memory=67108864 \
    -Wl,--max-memory=134217728 \
    -Wl,--stack-first \
    -z stack-size=65536 \
    -o dist/image_decode.wasm \
    native/image_decode/decode.c native/image_decode/decode_wasm.c

size=$(wc -c < dist/image_decode.wasm | tr -d ' ')
if [ "$size" -ge 512000 ]; then
    echo "build.sh: dist/image_decode.wasm too large ($size bytes)" >&2
    exit 1
fi

node -e '
const fs = require("fs");
const bytes = fs.readFileSync("dist/image_decode.wasm");
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) {
  console.error("unexpected wasm imports:", JSON.stringify(imports));
  process.exit(1);
}
const names = WebAssembly.Module.exports(mod).map((e) => e.name);
for (const req of ["bs_decode_image", "bs_alloc", "bs_reset", "memory"]) {
  if (!names.includes(req)) {
    console.error("missing wasm export:", req);
    process.exit(1);
  }
}
console.log("wasm size=" + bytes.length + " exports=" + names.join(","));
'

# Native self-check against Pillow when a Python with Pillow is available.
$CC -O2 native/image_decode/selfcheck.c dist/image_decode.o -o dist/image_decode_selfcheck

native_out=$(./dist/image_decode_selfcheck tests/fixtures/images/sample.png)
echo "native sample.png: $native_out"

big_out=$(./dist/image_decode_selfcheck tests/fixtures/images/too_big.png)
echo "native too_big.png: $big_out"
case "$big_out" in
    rc=-3*) ;;
    *) echo "build.sh: too_big.png was not rejected with -3" >&2; exit 1 ;;
esac

PY=""
for cand in python3 /usr/bin/python3 python3.13 python3.12 python3.11 python3.10 python3.9; do
    if command -v "$cand" >/dev/null 2>&1 && "$cand" -c "import PIL" >/dev/null 2>&1; then
        PY="$cand"
        break
    fi
done
if [ -n "$PY" ]; then
    expected=$("$PY" -c '
from PIL import Image
im = Image.open("tests/fixtures/images/sample.png").convert("RGBA")
data = im.tobytes()
h = 2166136261
for b in data:
    h = ((h ^ b) * 16777619) & 0xffffffff
print("rc=0 w=%d h=%d fnv=%08x" % (im.width, im.height, h))
')
    echo "pillow sample.png: $expected"
    if [ "$native_out" != "$expected" ]; then
        echo "build.sh: native decode of sample.png does not match Pillow" >&2
        exit 1
    fi
else
    echo "build.sh: skipped Pillow comparison (no Python with Pillow found)"
fi

echo "built dist/image_decode.o dist/image_decode.wasm"
