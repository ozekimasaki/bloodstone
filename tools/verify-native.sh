#!/bin/sh
# ネイティブビューアの自動検証（SPEC 17.4）。
# オフスクリーン描画、画像検査、終了コード、決定性、ウィンドウ付き起動を確認する。
set -eu
cd "$(dirname "$0")/.."

ROOT=$(pwd)
VIEWER="$ROOT/dist/bloodstone-view"
OUT="$ROOT/tests/fixtures/out"
INVALID="$ROOT/tests/fixtures/invalid"
TMP="${TMPDIR:-/tmp}/bloodstone-verify-native.$$"
mkdir -p "$OUT" "$TMP"

cleanup() {
    if [ -f "$TMP/pid" ]; then
        kill -TERM "$(cat "$TMP/pid")" 2>/dev/null || true
    fi
    if [ -f "$TMP/caf.pid" ]; then
        kill "$(cat "$TMP/caf.pid")" 2>/dev/null || true
    fi
    rm -rf "$TMP"
}
trap cleanup EXIT

step() { printf '\n-- %s --\n' "$1"; }

step "binary"
[ -x "$VIEWER" ] || { echo "verify-native: dist/bloodstone-view がありません。先に ./native/build.sh を実行してください。" >&2; exit 1; }
echo "ok  $VIEWER"

expect_exit() {
    want=$1
    shift
    set +e
    "$@" >"$TMP/out.log" 2>"$TMP/err.log"
    got=$?
    set -e
    if [ "$got" -ne "$want" ]; then
        echo "verify-native: 終了コードが $got でした（期待値 $want）: $*" >&2
        cat "$TMP/err.log" >&2
        exit 1
    fi
    echo "ok  exit $want  $*"
}

step "offscreen 4 views at 800x600"
for view in lit albedo normal shadow; do
    "$VIEWER" --offscreen "$OUT/verify-native-$view.png" --width 800 --height 600 --steps 180 --view "$view"
done
python3 tests/image_check.py --width 800 --height 600 --nonblank \
    "$OUT/verify-native-lit.png" \
    "$OUT/verify-native-albedo.png" \
    "$OUT/verify-native-normal.png" \
    "$OUT/verify-native-shadow.png"

step "meshopt compressed glTF import"
"$VIEWER" --offscreen "$TMP/meshopt.png" --gltf "$ROOT/tests/fixtures/meshopt/sample.glb" --width 400 --height 300
echo "ok  meshopt glb imported"

step "invalid arguments exit 2"
expect_exit 2 "$VIEWER" --bogus
expect_exit 2 "$VIEWER" --view nope
expect_exit 2 "$VIEWER" --width abc
expect_exit 2 "$VIEWER" --scene
expect_exit 2 "$VIEWER" --steps -1

step "missing or invalid scene / glTF exit 7"
expect_exit 7 "$VIEWER" --offscreen "$TMP/a.png" --scene "$TMP/missing.bscene"
expect_exit 7 "$VIEWER" --offscreen "$TMP/a.png" --scene "$INVALID/invalid.bscene"
expect_exit 7 "$VIEWER" --offscreen "$TMP/a.png" --gltf "$TMP/missing.glb"
expect_exit 7 "$VIEWER" --offscreen "$TMP/a.png" --gltf "$INVALID/invalid.glb"

step "deterministic offscreen render"
"$VIEWER" --offscreen "$TMP/det-a.png" --steps 180
"$VIEWER" --offscreen "$TMP/det-b.png" --steps 180
if ! cmp -s "$TMP/det-a.png" "$TMP/det-b.png"; then
    echo "verify-native: 同じシーンの PNG がバイト一致しません" >&2
    exit 1
fi
echo "ok  two renders are byte-identical ($(wc -c < "$TMP/det-a.png" | tr -d ' ') bytes)"

step "windowed launch"
BUNDLE="$TMP/Bloodstone.app"
mkdir -p "$BUNDLE/Contents/MacOS" "$BUNDLE/Contents/shaders/msl"
cp "$VIEWER" "$BUNDLE/Contents/MacOS/bloodstone-view"
cp shaders/msl/shaders.metal "$BUNDLE/Contents/shaders/msl/shaders.metal"
cp native/Info.plist "$BUNDLE/Contents/Info.plist"
BUNDLE_REAL="$(cd "$BUNDLE" && pwd -P)"
LOG="$TMP/window.log"
# ディスプレイがスリープしていると MTKView の表示リンクが止まり、
# フレームも計測行も出ない。計測の間だけディスプレイを起こしておく。
if command -v caffeinate >/dev/null 2>&1; then
    ( caffeinate -d -t 30 >/dev/null 2>&1 & echo $! > "$TMP/caf.pid" )
    caffeinate -u -t 1
fi
open -n --stdout "$LOG" --stderr "$TMP/window.err" "$BUNDLE"
pid=""
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40; do
    pid=$(pgrep -f "$BUNDLE_REAL/Contents/MacOS/bloodstone-view" | head -1 || true)
    [ -n "$pid" ] && break
    sleep 0.1
done
if [ -z "$pid" ]; then
    echo "verify-native: ウィンドウ付き起動でプロセスが立ち上がりませんでした" >&2
    cat "$TMP/window.err" >&2 || true
    exit 1
fi
echo "$pid" > "$TMP/pid"
echo "ok  windowed viewer is running (pid $pid)"
perf=""
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40; do
    perf=$(grep '^perf:' "$LOG" 2>/dev/null || true)
    [ -n "$perf" ] && break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
done
detail=""
if [ -n "$perf" ]; then
    echo "$perf"
    detail=$(grep '^perf-detail:' "$LOG" 2>/dev/null || true)
    [ -n "$detail" ] && echo "$detail"
else
    echo "note: 300 フレームの計測行は出ていません（ディスプレイがスリープしたままだと表示リンクが止まるため）"
fi
kill -TERM "$pid" 2>/dev/null || true
sleep 0.2
if kill -0 "$pid" 2>/dev/null; then
    kill -KILL "$pid" 2>/dev/null || true
fi
rm -f "$TMP/pid"
if [ -f "$TMP/caf.pid" ]; then
    kill "$(cat "$TMP/caf.pid")" 2>/dev/null || true
    rm -f "$TMP/caf.pid"
fi

echo
echo "verify-native: ok"
