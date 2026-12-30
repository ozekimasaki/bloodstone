#!/bin/sh
# ネイティブビューア dist/bloodstone-view をビルドする。
set -eu
cd "$(dirname "$0")/.."

tools/build.sh
mkdir -p dist

CFLAGS="-fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -I native -I native/gl -I dist"
clang $CFLAGS -c native/renderer.m -o dist/renderer.o
clang $CFLAGS -c native/app.m -o dist/app.o
clang $CFLAGS -c native/main.m -o dist/main.o
clang -O2 -Wall -Wextra -Wno-unused-parameter -I native/gl -I dist -c native/gl/bsapi_static.c -o dist/bsapi_static.o
clang -O2 -Wall -Wextra -Wno-unused-parameter -I native/gl -I dist -c native/image_decode/gltf_images.c -o dist/gltf_images.o
clang \
  -framework Foundation -framework AppKit -framework Metal -framework MetalKit \
  -framework QuartzCore -framework ImageIO -framework CoreGraphics \
  dist/main.o dist/app.o dist/renderer.o dist/bsapi_static.o dist/gltf_images.o dist/image_decode.o dist/meshopt_decode.o dist/meshopt_vertexcodec.o dist/meshopt_indexcodec.o dist/meshopt_vertexfilter.o dist/basis_decode.o dist/basis_transcoder.o dist/basis_zstd.o dist/libdraco_decode.a dist/libbloodstone.a \
  -lc++ \
  -o dist/bloodstone-view
echo "built dist/bloodstone-view"
