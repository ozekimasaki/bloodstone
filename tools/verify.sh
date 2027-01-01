#!/bin/sh
# Bloodstone の総合検証（SPEC 17.6）。最初の失敗で非ゼロ終了する。
set -eu
cd "$(dirname "$0")/.."

export PATH="$HOME/.blood/bin:$PATH"
# debug テストは World (約 29.7MiB) 関連の大きなローカルが積層するため、スタック上限を引き上げる
ulimit -s 65520 2>/dev/null || true
EXPECTED_BLOOD="0.0.22"

step() { printf '\n==================== %s ====================\n' "$1"; }
fail() { echo "verify: failed: $*" >&2; exit 1; }

step "1/11 Blood version"
command -v blood >/dev/null 2>&1 || fail "blood が見つかりません（$HOME/.blood/bin を PATH に追加してください）"
version=$(blood --version 2>&1)
echo "$version"
case "$version" in
    *"$EXPECTED_BLOOD"*) ;;
    *) fail "Blood $EXPECTED_BLOOD が必要です: $version" ;;
esac

step "2/11 build (wasm, staticlib, native)"
./tools/build.sh
./native/build.sh

step "3/11 static checks (engine/)"
hits=$(grep -rnE 'Vec<|HashMap|unsafe' engine/ || true)
if [ -n "$hits" ]; then
    echo "$hits" >&2
    fail "engine/ に禁止された記述（Vec< / HashMap / unsafe）があります"
fi
echo "ok: no Vec<, HashMap, unsafe in engine/"

step "4/11 blood check"
blood check

step "5/11 blood lint"
blood lint

step "6/11 blood test (debug + release)"
blood test
blood test --release

step "7/11 Node ABI / M2 / decoder tests"
node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/m6_meshopt.test.mjs tests/m8_ktx2.test.mjs tests/ktx2_decode.test.mjs tests/m8_draco.test.mjs tests/m8_draco_engine.test.mjs tests/draco_decode.test.mjs tests/image_decode.test.mjs tests/m10_gltf.test.mjs tests/m10b_frame.test.mjs tests/m11_probe.test.mjs tests/m14_ev.test.mjs tests/m16_fbx.test.mjs tests/m16_usd.test.mjs tests/m16_cross.test.mjs tests/m17_cull.test.mjs

step "8/11 parity (WebGL2 vs Metal)"
python3 tests/parity.py

step "9/11 browser perf + e2e"
node tests/perf.mjs
node tools/e2e.mjs

step "10/11 native verification"
./tools/verify-native.sh

echo
step "11/11 portable OpenGL host"
if [ "$(uname -s)" = "Linux" ] && [ -z "${DISPLAY:-}" ]; then
    echo "note: Linux で DISPLAY が無いため verify-gl はスキップ（xvfb-run -a ./tools/verify.sh で実行）"
else
    ./tools/verify-gl.sh
fi

echo "verify: all checks passed"
