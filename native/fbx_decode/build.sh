#!/bin/sh
# FBX decoder: native staticlib + selfcheck (Phase L1 geometry).
# ufbx uses the SAME deterministic soft-libm (bsf_math.c) as the wasm build,
# via UFBX_EXTERNAL_MATH, with -ffp-contract=off on both for bit-identity.
set -eu
cd "$(dirname "$0")/../.."
CC=${CC:-clang}
mkdir -p dist/fbx_obj
CFLAGS="-O2 -std=c99 -Wall -ffp-contract=off -I native/fbx_decode"
# Native ufbx: libc malloc/string, external deterministic math.
$CC $CFLAGS -DUFBX_EXTERNAL_MATH -c native/fbx_decode/ufbx.c -o dist/fbx_obj/ufbx.o
$CC $CFLAGS -c native/fbx_decode/bsf_math.c -o dist/fbx_obj/bsf_math.o
$CC $CFLAGS -c native/fbx_decode/bsf_decode.c -o dist/fbx_obj/bsf_decode.o
ar rcs dist/libfbx_decode.a dist/fbx_obj/ufbx.o dist/fbx_obj/bsf_math.o dist/fbx_obj/bsf_decode.o
# Native selfcheck: decode a fixture and verify counts (+ optional parity dump).
$CC -O2 -std=c99 -ffp-contract=off -I native/fbx_decode \
    native/fbx_decode/selfcheck.c dist/fbx_obj/*.o -o dist/fbx_selfcheck
if [ -f tests/fixtures/fbx/tri_quad.fbx ]; then
    ./dist/fbx_selfcheck tests/fixtures/fbx/tri_quad.fbx
fi
echo "built dist/fbx_obj dist/libfbx_decode.a dist/fbx_selfcheck"