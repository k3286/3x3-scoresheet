#!/usr/bin/env python3
"""スマホ用ストア画像を Play の縦横比 2:1 以内（1080x1920）に枠付き加工する。

screenshots/ の縦長フルページ画像を、アプリのテーマ色（オレンジ）の
背景キャンバス中央に、縦横比を保って収める。
"""
from PIL import Image, ImageDraw, ImageFilter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CANVAS_W, CANVAS_H = 1080, 1920  # 9:16（2:1以内）
MARGIN = 56

JOBS = [
    ("screenshots/phone360-record.png", "play-assets/phone-01-record.png"),
    ("screenshots/phone360-sheet.png", "play-assets/phone-02-sheet.png"),
    ("screenshots/phone360-info.png", "play-assets/phone-03-info.png"),
    ("screenshots/phone360-settings.png", "play-assets/phone-04-settings.png"),
]


def background():
    # フィーチャーグラフィックに合わせたオレンジの縦グラデーション
    top, bottom = (245, 124, 0), (216, 67, 0)
    img = Image.new("RGB", (CANVAS_W, CANVAS_H))
    draw = ImageDraw.Draw(img)
    for y in range(CANVAS_H):
        t = y / (CANVAS_H - 1)
        draw.line(
            [(0, y), (CANVAS_W, y)],
            fill=tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)),
        )
    return img


def frame(src_path, dst_path):
    shot = Image.open(src_path).convert("RGB")
    scale = min((CANVAS_W - MARGIN * 2) / shot.width,
                (CANVAS_H - MARGIN * 2) / shot.height)
    size = (round(shot.width * scale), round(shot.height * scale))
    shot = shot.resize(size, Image.LANCZOS)
    x = (CANVAS_W - size[0]) // 2
    y = (CANVAS_H - size[1]) // 2

    canvas = background()
    # 影
    shadow = Image.new("RGBA", (CANVAS_W, CANVAS_H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [x, y + 14, x + size[0], y + size[1] + 14], radius=28, fill=(0, 0, 0, 110))
    canvas.paste(Image.alpha_composite(
        canvas.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(18))).convert("RGB"),
        (0, 0))
    canvas.paste(shot, (x, y))
    ImageDraw.Draw(canvas).rounded_rectangle(
        [x - 3, y - 3, x + size[0] + 2, y + size[1] + 2],
        radius=30, outline=(255, 255, 255), width=6)
    canvas.save(dst_path)
    print(dst_path, canvas.size, "shot", size)


if __name__ == "__main__":
    for src, dst in JOBS:
        frame(ROOT / src, ROOT / dst)
