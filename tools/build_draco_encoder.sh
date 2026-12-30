#!/bin/sh
# Build a native Draco encoder tool (dev utility for test fixtures).
# Requires the full Draco source tree (DRACO_SRC, default /tmp/draco_src).
set -eu
cd "$(dirname "$0")/.."
ROOT=$(pwd)
DRACO_SRC=${DRACO_SRC:-/tmp/draco_src}
CXX=${CXX:-clang++}
if [ ! -d "$DRACO_SRC/src/draco" ]; then echo "Draco source not found: $DRACO_SRC" >&2; exit 1; fi
INC="$ROOT/dist/draco_enc_inc"
mkdir -p "$INC/draco" "$ROOT/dist/draco_enc_obj"
cp "$ROOT/native/draco_decode/draco/draco_features.h" "$INC/draco/draco_features.h"
for f in $(find "$DRACO_SRC/src/draco" -name "*.cc" -not -name "*test*.cc" -not -name "mesh_utils.cc" -not -name "mesh_splitter.cc" -not -path "*/io/*" -not -path "*/scene/*" -not -path "*/tools/*" -not -path "*/pmc/*" -not -path "*/javascript/*"); do
    o="$ROOT/dist/draco_enc_obj/$(echo "$f" | sed "s|$DRACO_SRC/src/draco/||; s|/|_|g; s|\.cc$|.o|")"
    $CXX -O2 -std=c++17 -fno-exceptions -frtti -I "$INC" -I "$DRACO_SRC/src" -c "$f" -o "$o"
done
$CXX -O2 -std=c++17 -I "$INC" -I "$DRACO_SRC/src" -c "$ROOT/tools/draco_encode.cpp" -o "$ROOT/dist/draco_enc_obj/draco_encode.o"
$CXX -O2 -std=c++17 -I "$INC" -I "$DRACO_SRC/src" -c "$ROOT/native/draco_decode/file_utils_stub.cpp" -o "$ROOT/dist/draco_enc_obj/file_utils_stub.o"
$CXX -O2 -std=c++17 "$ROOT/dist/draco_enc_obj/"*.o -o "$ROOT/dist/draco_encode"
echo "built dist/draco_encode"