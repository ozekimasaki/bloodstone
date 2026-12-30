#!/bin/sh
# Draco mesh decoder: native objects + static archive + selfcheck.
set -eu
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
CXX=${CXX:-clang++}
mkdir -p dist/draco_obj
for f in $(find native/draco_decode/draco -name "*.cc"); do
    o="dist/draco_obj/$(echo "$f" | sed 's|native/draco_decode/draco/||; s|/|_|g; s|\.cc$|.o|')"
    $CXX -O2 -std=c++17 -fno-exceptions -fno-rtti -I native/draco_decode -c "$f" -o "$o"
done
$CXX -O2 -std=c++17 -fno-exceptions -fno-rtti -I native/draco_decode -c native/draco_decode/decode.cpp -o dist/draco_obj/decode_export.o
$CXX -O2 -std=c++17 -fno-exceptions -fno-rtti -I native/draco_decode -c native/draco_decode/file_utils_stub.cpp -o dist/draco_obj/file_utils_stub.o
ar rcs dist/libdraco_decode.a dist/draco_obj/*.o
# Native selfcheck: decode the bunny fixture and verify counts.
$CXX -O2 -std=c++17 -I native/draco_decode native/draco_decode/selfcheck.cpp dist/draco_obj/*.o -o dist/draco_selfcheck
./dist/draco_selfcheck tests/fixtures/draco/bunny_gltf.drc
echo "built dist/draco_obj dist/libdraco_decode.a dist/draco_selfcheck"