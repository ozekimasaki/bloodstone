#!/bin/sh
# ネイティブビューア dist/bloodstone-view をビルドする。
set -eu
cd "$(dirname "$0")/.."

tools/build.sh
mkdir -p dist

CFLAGS="-fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -I native -I dist"
clang $CFLAGS -c native/renderer.m -o dist/renderer.o
clang $CFLAGS -c native/app.m -o dist/app.o
clang $CFLAGS -c native/main.m -o dist/main.o
clang \
  -framework Foundation -framework AppKit -framework Metal -framework MetalKit \
  -framework QuartzCore -framework ImageIO -framework CoreGraphics \
  dist/main.o dist/app.o dist/renderer.o dist/libbloodstone.a \
  -o dist/bloodstone-view
echo "built dist/bloodstone-view"
