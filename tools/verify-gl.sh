#!/bin/sh
# ポータブル OpenGL 3.3 ホストの自動検証（SPEC 17.7）。
# Linux: オフスクリーン 4 表示・画像検査・終了コード・決定性・X11 ウィンドウ付き計測行。
# macOS: CGL のオフスクリーン部分のみ（ウィンドウ付きは Metal 版の verify-native.sh が担当）。
set -eu
cd "$(dirname "$0")/.."

ROOT=$(pwd)
GL="$ROOT/dist/bloodstone-gl"
OUT="$ROOT/tests/fixtures/out"
INVALID="$ROOT/tests/fixtures/invalid"
TMP="${TMPDIR:-/tmp}/bloodstone-verify-gl.$$"
mkdir -p "$OUT" "$TMP"

cleanup() {
    if [ -f "$TMP/pid" ]; then
        kill -TERM "$(cat "$TMP/pid")" 2>/dev/null || true
    fi
    rm -rf "$TMP"
}
trap cleanup EXIT

step() { printf '\n-- %s --\n' "$1"; }

step "binary"
[ -x "$GL" ] || { echo "verify-gl: dist/bloodstone-gl がありません。先に ./native/gl/build.sh を実行してください。" >&2; exit 1; }
echo "ok  $GL"

if [ "$(uname -s)" = "Linux" ] && [ -z "${DISPLAY:-}" ]; then
    echo "verify-gl: Linux では X11 ディスプレイが必要です（オフスクリーンも含む）。xvfb-run -a ./tools/verify-gl.sh で実行してください。" >&2
    exit 1
fi

expect_exit() {
    want=$1
    shift
    set +e
    "$@" >"$TMP/out.log" 2>"$TMP/err.log"
    got=$?
    set -e
    if [ "$got" -ne "$want" ]; then
        echo "verify-gl: 終了コードが $got でした（期待値 $want）: $*" >&2
        cat "$TMP/err.log" >&2
        exit 1
    fi
    echo "ok  exit $want  $*"
}

step "offscreen 4 views at 800x600"
for view in lit albedo normal shadow; do
    "$GL" --offscreen "$OUT/verify-gl-$view.png" --width 800 --height 600 --steps 180 --view "$view"
done
python3 tests/image_check.py --width 800 --height 600 --nonblank \
    "$OUT/verify-gl-lit.png" \
    "$OUT/verify-gl-albedo.png" \
    "$OUT/verify-gl-normal.png" \
    "$OUT/verify-gl-shadow.png"

step "meshopt compressed glTF import"
"$GL" --offscreen "$TMP/meshopt.png" --gltf "$ROOT/tests/fixtures/meshopt/sample.glb" --width 400 --height 300
echo "ok  meshopt glb imported"

step "draco compressed glTF import"
"$GL" --offscreen "$TMP/draco.png" --gltf "$ROOT/tests/fixtures/draco/small.glb" --width 400 --height 300
python3 "$ROOT/tests/image_check.py" --width 400 --height 300 --nonblank "$TMP/draco.png"
echo "ok  draco glb imported and rendered"

step "invalid arguments exit 2"
expect_exit 2 "$GL" --bogus
expect_exit 2 "$GL" --view nope
expect_exit 2 "$GL" --width abc
expect_exit 2 "$GL" --scene
expect_exit 2 "$GL" --steps -1

step "missing or invalid scene / glTF exit 7"
expect_exit 7 "$GL" --offscreen "$TMP/a.png" --scene "$TMP/missing.bscene"
expect_exit 7 "$GL" --offscreen "$TMP/a.png" --scene "$INVALID/invalid.bscene"
expect_exit 7 "$GL" --offscreen "$TMP/a.png" --gltf "$TMP/missing.glb"
expect_exit 7 "$GL" --offscreen "$TMP/a.png" --gltf "$INVALID/invalid.glb"

step "deterministic offscreen render"
"$GL" --offscreen "$TMP/det-a.png" --steps 180
"$GL" --offscreen "$TMP/det-b.png" --steps 180
if ! cmp -s "$TMP/det-a.png" "$TMP/det-b.png"; then
    echo "verify-gl: 同じシーンの PNG がバイト一致しません" >&2
    exit 1
fi
echo "ok  two renders are byte-identical ($(wc -c < "$TMP/det-a.png" | tr -d ' ') bytes)"

if [ "$(uname -s)" != "Linux" ]; then
    echo
    echo "verify-gl: オフスクリーン検証のみ完了しました（ウィンドウ付き検証は Linux 用です）"
    exit 0
fi

step "windowed launch (X11)"
LOG="$TMP/window.log"
# ソフトウェアラスタライザ（llvmpipe など）では 800x600 の 300 フレームに数分かかるため、
# ウィンドウ付き検証は小さめの 320x240 で起動する。
"$GL" --width 320 --height 240 >"$LOG" 2>"$TMP/window.err" &
pid=$!
echo "$pid" > "$TMP/pid"
perf=""
for _ in $(seq 1 1200); do
    perf=$(grep '^perf:' "$LOG" 2>/dev/null || true)
    [ -n "$perf" ] && break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.25
done
if [ -z "$perf" ]; then
    echo "verify-gl: ウィンドウ付き起動で 300 フレームの計測行が出ませんでした" >&2
    cat "$TMP/window.err" >&2 || true
    rm -f "$TMP/pid"
    kill -TERM "$pid" 2>/dev/null || true
    exit 1
fi
echo "$perf"
kill -TERM "$pid" 2>/dev/null || true
rm -f "$TMP/pid"
if [ -s "$TMP/window.err" ]; then
    echo "stderr:"
    cat "$TMP/window.err"
fi

echo
echo "verify-gl: ok"
