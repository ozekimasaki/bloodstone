#!/bin/sh
# Docker で Windows 成果物（bloodstone-gl-win.exe と bloodstone.dll）をクロスビルドする。
# Windows 実機がない環境でのビルド検証用。実行には Docker と bs-verify イメージ、
# bs-xwin ボリューム（xwin で splat した MSVC/CRT ライブラリ）が必要。
#   使い方の詳細は SPEC のビルド節か native/gl/build_windows.ps1 を参照。
set -eu
cd "$(dirname "$0")/.."

IMAGE=${BS_IMAGE:-bs-verify}
XWIN_VOL=${BS_XWIN_VOL:-bs-xwin}

if [ ! -d dist ]; then
    mkdir -p dist
fi

docker run --rm -v "$PWD":/src -v "$XWIN_VOL":/xwin "$IMAGE" sh -eu -c '
cd /src
CXXW=x86_64-w64-mingw32-g++
CCW=x86_64-w64-mingw32-gcc
mkdir -p dist/winobjs
rm -f dist/winobjs/*.o

CS="native/gl/glmain.c native/gl/glrenderer.c native/gl/glhud.c native/gl/glfuncs.c native/gl/glio.c native/gl/bsapi_dll.c native/gl/platform_win32.c native/image_decode/gltf_images.c native/image_decode/decode.c native/basis_decode/zstddeclib.c"
for f in $CS; do
    $CCW -O2 -Wall -Wextra -Wno-unused-parameter -DBASISD_SUPPORT_KTX2_ZSTD=1 -I native/gl -I native/basis_decode -c "$f" -o "dist/winobjs/$(basename "$f" .c).o"
done

CXXS="native/meshopt_decode/decode.cpp native/meshopt_decode/vertexcodec.cpp native/meshopt_decode/indexcodec.cpp native/meshopt_decode/vertexfilter.cpp native/basis_decode/basisu_transcoder.cpp native/basis_decode/decode.cpp native/draco_decode/decode.cpp native/draco_decode/file_utils_stub.cpp"
for f in $CXXS; do
    $CXXW -O2 -std=c++17 -fno-exceptions -fno-rtti -I native/meshopt_decode -I native/basis_decode -I native/draco_decode -c "$f" -o "dist/winobjs/$(echo "$f" | sed "s|native/||; s|/|_|g; s|\.cpp$|.o|")"
done
for f in $(find native/draco_decode/draco -name "*.cc"); do
    $CXXW -O2 -std=c++17 -fno-exceptions -fno-rtti -I native/draco_decode -c "$f" -o "dist/winobjs/drn_$(echo "$f" | sed "s|native/draco_decode/draco/||; s|/|_|g; s|\.cc$|.o|")"
done

$CXXW -mconsole dist/winobjs/*.o -lopengl32 -luser32 -lgdi32 -lkernel32 -static -o dist/bloodstone-gl-win.exe

blood pkg fetch >/dev/null 2>&1
export LIB="/xwin/splat/crt/lib/x86_64;/xwin/splat/sdk/lib/ucrt/x86_64;/xwin/splat/sdk/lib/um/x86_64"
blood build bloodstone --release --target windows-x64 --emit cdylib -o dist/bloodstone.dll
file dist/bloodstone-gl-win.exe dist/bloodstone.dll
'
echo "built dist/bloodstone-gl-win.exe and dist/bloodstone.dll"
