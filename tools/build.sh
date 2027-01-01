#!/bin/sh
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"

BLOOD=${BLOOD:-"$HOME/.blood/bin/blood"}
if [ ! -x "$BLOOD" ] && command -v blood >/dev/null 2>&1; then
    BLOOD=blood
fi

mkdir -p dist

"$BLOOD" check
"$BLOOD" build bloodstone --release --target wasm32-unknown-unknown --emit cdylib -o dist/bloodstone.wasm
"$BLOOD" build bloodstone --release --emit staticlib -o dist/libbloodstone.a --emit-header dist/bloodstone.h

for f in dist/bloodstone.wasm dist/libbloodstone.a dist/bloodstone.h; do
    if [ ! -s "$f" ]; then
        echo "build.sh: missing output $f" >&2
        exit 1
    fi
done

sh native/image_decode/build.sh
sh native/meshopt_decode/build.sh
sh native/basis_decode/build.sh
sh native/draco_decode/build.sh
sh native/draco_decode/build_wasm.sh
sh native/fbx_decode/build.sh
sh native/fbx_decode/build_wasm.sh

echo "build.sh: ok"
