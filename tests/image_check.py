#!/usr/bin/env python3
"""スクリーンショット PNG の寸法・アルファ・内容を検査する（SPEC 15.4 / 17.4）。

usage: image_check.py --width W --height H [--nonblank] file.png [file2.png ...]

- PNG であること
- 寸法が W×H であること
- RGBA で、全画素のアルファが 255 であること
- --nonblank のとき、単色でないこと
"""

import os
import shutil
import subprocess
import sys


def ensure_pillow():
    try:
        import PIL  # noqa: F401
        return
    except ImportError:
        pass
    me = os.path.realpath(sys.executable)
    candidates = ["/usr/bin/python3", shutil.which("python3.13"), shutil.which("python3.12"),
                  shutil.which("python3.11"), shutil.which("python3.10"), shutil.which("python3.9")]
    for cand in candidates:
        if not cand or not os.path.exists(cand) or os.path.realpath(cand) == me:
            continue
        probe = subprocess.run([cand, "-c", "import PIL"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if probe.returncode == 0:
            os.execv(cand, [cand, os.path.abspath(__file__), *sys.argv[1:]])
    sys.exit("Pillow を読み込める Python が見つかりません（Pillow をインストールしてください）。")


ensure_pillow()
from PIL import Image  # noqa: E402


def parse_args(argv):
    width = None
    height = None
    nonblank = False
    files = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--width", "--height"):
            if i + 1 >= len(argv):
                sys.exit(f"image_check: {a} に値がありません")
            try:
                v = int(argv[i + 1])
            except ValueError:
                sys.exit(f"image_check: {a} の値が不正です: {argv[i + 1]}")
            if v <= 0:
                sys.exit(f"image_check: {a} は正の整数です")
            if a == "--width":
                width = v
            else:
                height = v
            i += 2
        elif a == "--nonblank":
            nonblank = True
            i += 1
        elif a.startswith("--"):
            sys.exit(f"image_check: 不明な引数です: {a}")
        else:
            files.append(a)
            i += 1
    if width is None or height is None:
        sys.exit("usage: image_check.py --width W --height H [--nonblank] file.png [...]")
    if not files:
        sys.exit("image_check: 検査する PNG を指定してください")
    return width, height, nonblank, files


def check(path, width, height, nonblank):
    if not os.path.isfile(path):
        return f"failed: file not found: {path}"
    try:
        im = Image.open(path)
        im.load()
    except Exception as exc:  # noqa: BLE001
        return f"failed: not a readable image ({path}): {exc}"
    if im.format != "PNG":
        return f"failed: format is {im.format}, expected PNG: {path}"
    if im.size != (width, height):
        return f"failed: size is {im.size[0]}x{im.size[1]}, expected {width}x{height}: {path}"
    if im.mode != "RGBA":
        return f"failed: mode is {im.mode}, expected RGBA: {path}"
    lo, hi = im.getextrema()[3]
    if lo != 255 or hi != 255:
        return f"failed: alpha range is {lo}..{hi}, expected 255: {path}"
    if nonblank:
        rgb = im.convert("RGB")
        if all(a == b for a, b in rgb.getextrema()):
            return f"failed: image is a single flat color: {path}"
    return f"ok  {path}  {width}x{height} RGBA alpha=255"


def main():
    width, height, nonblank, files = parse_args(sys.argv[1:])
    failed = False
    for path in files:
        line = check(path, width, height, nonblank)
        print(line)
        if line.startswith("failed"):
            failed = True
    if failed:
        print("image_check: failed")
        return 1
    print("image_check: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
