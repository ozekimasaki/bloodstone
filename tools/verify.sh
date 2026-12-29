#!/bin/sh
# Bloodstone の総合検証（SPEC 17.6）。最初の失敗で非ゼロ終了する。
set -eu
cd "$(dirname "$0")/.."

export PATH="$HOME/.blood/bin:$PATH"
# debug テストは World (約 3.5MB) の値渡しコピーが積層するため、スタック上限を引き上げる
ulimit -s 65520 2>/dev/null || true
EXPECTED_BLOOD="0.0.22"

step() { printf '\n==================== %s ====================\n' "$1"; }
fail() { echo "verify: failed: $*" >&2; exit 1; }

step "1/10 Blood version"
command -v blood >/dev/null 2>&1 || fail "blood が見つかりません（$HOME/.blood/bin を PATH に追加してください）"
version=$(blood --version 2>&1)
echo "$version"
case "$version" in
    *"$EXPECTED_BLOOD"*) ;;
    *) fail "Blood $EXPECTED_BLOOD が必要です: $version" ;;
esac

step "2/10 build (wasm, staticlib, native)"
./tools/build.sh
./native/build.sh

step "3/10 static checks (engine/)"
hits=$(grep -rnE 'Vec<|HashMap|unsafe' engine/ || true)
if [ -n "$hits" ]; then
    echo "$hits" >&2
    fail "engine/ に禁止された記述（Vec< / HashMap / unsafe）があります"
fi
echo "ok: no Vec<, HashMap, unsafe in engine/"

step "4/10 blood check"
blood check

step "5/10 blood lint"
blood lint

step "6/10 blood test (debug + release)"
blood test
blood test --release

step "7/10 Node ABI / M2 / decoder tests"
node --test tests/abi.test.mjs tests/m2.test.mjs tests/m3.test.mjs tests/m4.test.mjs tests/m4_gltf.test.mjs tests/m5_gltf.test.mjs tests/m5_loaders.test.mjs tests/image_decode.test.mjs

step "8/10 parity (WebGL2 vs Metal)"
python3 tests/parity.py

step "9/10 browser perf + e2e"
node tests/perf.mjs
node tools/e2e.mjs

step "10/10 native verification"
./tools/verify-native.sh

echo
echo "verify: all checks passed"
