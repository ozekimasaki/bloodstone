#!/bin/sh
# ポータブル OpenGL 3.3 ホストをビルドする。
# Linux: X11/GLX（ウィンドウ + オフスクリーン）、macOS: CGL（オフスクリーンのみ。Metal 版とのパリティ確認用）。
set -eu
cd "$(dirname "$0")/../.."

ROOT=$(pwd)
CC=${CC:-clang}
BLOOD=${BLOOD:-"$HOME/.blood/bin/blood"}
if [ ! -x "$BLOOD" ] && command -v blood >/dev/null 2>&1; then
    BLOOD=blood
fi

mkdir -p dist
needs_static=0
if [ ! -s dist/libbloodstone.a ] || [ ! -s dist/bloodstone.h ]; then
    needs_static=1
elif [ -n "$(find engine -name '*.blood' -newer dist/libbloodstone.a 2>/dev/null)" ]; then
    needs_static=1
fi
if [ "$needs_static" = 1 ]; then
    "$BLOOD" build bloodstone --release --emit staticlib -o dist/libbloodstone.a --emit-header dist/bloodstone.h
fi

OBJDIR=dist/globj
mkdir -p "$OBJDIR"
CFLAGS="-O2 -Wall -Wextra -Wno-unused-parameter -I native/gl -I dist"

SRC="native/gl/glfuncs.c native/gl/glio.c native/gl/glrenderer.c native/gl/glhud.c native/gl/glmain.c native/gl/bsapi_static.c native/image_decode/gltf_images.c"
PLATFORM=${BSG_PLATFORM:-x11}
case "$(uname -s)" in
    Linux)
        if [ "$PLATFORM" = wayland ]; then
            SRC="$SRC native/gl/platform_wayland.c"
            CFLAGS="$CFLAGS -I/usr/include/libdecor-0"
            LIBS="-lGL -lwayland-client -lwayland-egl -lEGL -lxkbcommon -ldecor-0 -lm -ldl -lstdc++"
        else
            SRC="$SRC native/gl/platform_x11.c"
            LIBS="-lGL -lX11 -lm -ldl -lstdc++"
        fi
        ;;
    Darwin)
        SRC="$SRC native/gl/platform_cgl.c"
        LIBS="-framework OpenGL -lm -lc++"
        ;;
    *)
        echo "build.sh: 未対応の OS です: $(uname -s)" >&2
        exit 1
        ;;
esac

OBJS=""
for f in $SRC; do
    o="$OBJDIR/$(basename "$f" .c).o"
    $CC $CFLAGS -c "$f" -o "$o"
    OBJS="$OBJS $o"
done
# shellcheck disable=SC2086
OUT=dist/bloodstone-gl
if [ "$PLATFORM" = wayland ]; then
    OUT=dist/bloodstone-gl-wayland
fi
$CC $OBJS dist/image_decode.o dist/meshopt_decode.o dist/meshopt_vertexcodec.o dist/meshopt_indexcodec.o dist/meshopt_vertexfilter.o dist/basis_decode.o dist/basis_transcoder.o dist/basis_zstd.o dist/libdraco_decode.a dist/libbloodstone.a $LIBS -o "$OUT"
echo "built $OUT"
