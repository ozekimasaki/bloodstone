#!/bin/sh
# FBX decoder: freestanding wasm32 module (Phase L1 geometry + L2 materials/
# skins/animation/nodes).
# ufbx built UFBX_NO_LIBC + UFBX_NO_STDIO: no libc headers; malloc/string hooks
# in decode_wasm.c, deterministic math in bsf_math.c (shared with native).
# -ffp-contract=off on BOTH builds guarantees bit-identical double math.
set -u
cd "$(dirname "$0")/../.."
export PATH="$HOME/.local/bin:$PATH"
CC=${CC:-clang}
if ! command -v wasm-ld >/dev/null 2>&1; then echo "wasm-ld not found" >&2; exit 1; fi
mkdir -p dist/fbx_wasm_obj
WFLAGS="--target=wasm32 -O2 -nostdlib -fno-builtin -ffp-contract=off -std=c99 -Wall -Wno-unused-function \
    -DUFBX_NO_LIBC -DUFBX_NO_STDIO -DUFBX_NO_SSE -DUFBX_NO_ASSERT \
    -I native/fbx_decode"
fail=0
for f in ufbx.c bsf_math.c bsf_decode.c decode_wasm.c; do
    $CC $WFLAGS -c "native/fbx_decode/$f" -o "dist/fbx_wasm_obj/${f%.c}.o" || { echo "FAILFILE $f"; fail=1; }
done
if [ "$fail" -ne 0 ]; then echo "compile errors present"; exit 1; fi
$CC $WFLAGS \
    -Wl,--no-entry \
    -Wl,--export=bsf_open \
    -Wl,--export=bsf_close \
    -Wl,--export=bsf_mesh_count \
    -Wl,--export=bsf_mesh_info \
    -Wl,--export=bsf_mesh_data \
    -Wl,--export=bsf_material_count \
    -Wl,--export=bsf_material_info \
    -Wl,--export=bsf_material_name \
    -Wl,--export=bsf_material_texture \
    -Wl,--export=bsf_texture_count \
    -Wl,--export=bsf_texture_info \
    -Wl,--export=bsf_texture_name \
    -Wl,--export=bsf_texture_content \
    -Wl,--export=bsf_anim_stack_count \
    -Wl,--export=bsf_anim_layer_count \
    -Wl,--export=bsf_anim_info \
    -Wl,--export=bsf_anim_prop_count \
    -Wl,--export=bsf_anim_prop_info \
    -Wl,--export=bsf_anim_curve_count \
    -Wl,--export=bsf_anim_curve \
    -Wl,--export=bsf_skin_count \
    -Wl,--export=bsf_skin_info \
    -Wl,--export=bsf_skin_cluster_info \
    -Wl,--export=bsf_skin_cluster_matrix \
    -Wl,--export=bsf_node_count \
    -Wl,--export=bsf_node_info \
    -Wl,--export=bsf_node_name \
    -Wl,--export=bsf_mesh_corner_mat \
    -Wl,--export=bsf_mesh_weights \
    -Wl,--export=bs_alloc \
    -Wl,--export=bs_reset \
    -Wl,--export-memory \
    -Wl,--initial-memory=67108864 \
    -Wl,--max-memory=268435456 \
    -Wl,--stack-first \
    -z stack-size=262144 \
    -o dist/fbx_decode.wasm \
    dist/fbx_wasm_obj/*.o || exit 1
size=$(wc -c < dist/fbx_decode.wasm | tr -d ' ')
echo "fbx wasm size=$size"
if [ "$size" -ge 2097152 ]; then
    echo "WARNING: exceeds 2MiB gate precedent (basis_decode)" >&2
fi
node -e '
const fs = require("fs");
const bytes = fs.readFileSync("dist/fbx_decode.wasm");
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length !== 0) { console.error("unexpected wasm imports:", JSON.stringify(imports)); process.exit(1); }
const names = WebAssembly.Module.exports(mod).map((e) => e.name);
for (const req of ["bsf_open", "bsf_mesh_count", "bsf_mesh_data", "bsf_material_info", "bsf_skin_cluster_matrix", "bsf_anim_curve", "bsf_node_info", "bsf_mesh_weights", "bs_alloc", "bs_reset", "memory"]) {
  if (!names.includes(req)) { console.error("missing wasm export:", req); process.exit(1); }
}
console.log("fbx wasm exports=" + names.join(","));
'