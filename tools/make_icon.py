#!/usr/bin/env python3
"""バスケ スコアシート - 3x3用 アイコン生成。

河野さん承認済みアイコン画像（2026-12-29、シート幅・ボール大きさと位置を既存に合わせた版）を原画として、
play-assets/icon-512.png、docs/images/icon-512.png、各密度 mipmap、
adaptive foreground（432px、安全域に収まるよう縮小配置）を生成する。
"""
import pathlib

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
RES = ROOT / "app/src/main/res"
SOURCE = (ROOT / "play-assets"
          / "media-generation-3x3-2-2-2-3x3-3x3-3x3-0-0a35d0e2-343d-4192-9741-aa489b9c45ea.webp")
DENSITIES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def main():
    icon = Image.open(SOURCE).convert("RGB")
    if icon.size[0] != icon.size[1]:
        raise SystemExit(f"source icon is not square: {icon.size}")
    icon512 = icon.resize((512, 512), Image.LANCZOS)
    (ROOT / "play-assets").mkdir(parents=True, exist_ok=True)
    icon512.save(ROOT / "play-assets/icon-512.png")
    docs_img = ROOT / "docs/images"
    docs_img.mkdir(parents=True, exist_ok=True)
    icon512.save(docs_img / "icon-512.png")
    for name, px in DENSITIES.items():
        out = RES / f"mipmap-{name}"
        out.mkdir(parents=True, exist_ok=True)
        resized = icon.resize((px, px), Image.LANCZOS).convert("RGBA")
        resized.save(out / "ic_launcher.png")
        mask = Image.new("L", (px, px), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, px, px], fill=255)
        round_icon = resized.copy()
        round_icon.putalpha(mask)
        round_icon.save(out / "ic_launcher_round.png")
    # adaptive icon 前景: 432px キャンバスの安全域（中央 288px）に原画を配置。
    # 背景は @color/ic_launcher_background（原画のオレンジに合わせた色）。
    fg = Image.new("RGBA", (432, 432), (0, 0, 0, 0))
    inner = icon.resize((288, 288), Image.LANCZOS).convert("RGBA")
    fg.alpha_composite(inner, (72, 72))
    (RES / "drawable-nodpi").mkdir(parents=True, exist_ok=True)
    fg.save(RES / "drawable-nodpi/ic_launcher_foreground.png")
    print("icon written")


if __name__ == "__main__":
    main()
