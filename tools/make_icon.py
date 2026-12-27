#!/usr/bin/env python3
"""バスケ スコアシート - 3x3用 アイコン生成。

既存スコアシート（U12青・一般緑）のバインダー風アイコンにそろえ、
色はオレンジ、シートは3x3様式（Team A/B・Running score）にする。
出力: play-assets/icon-512.png、各密度 mipmap、adaptive foreground。
"""
import math
import pathlib
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
RES = ROOT / "app/src/main/res"
SIZE = 1024


def font(size, bold=True):
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold
        else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" if bold
        else "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for c in candidates:
        if pathlib.Path(c).exists():
            return ImageFont.truetype(c, size)
    return ImageFont.load_default()


def vertical_gradient(size, top, bottom):
    img = Image.new("RGB", (size, size), top)
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / size
        d.line([(0, y), (size, y)], fill=tuple(
            int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return img


def draw_ball(img, cx, cy, r):
    """3x3公式ボール（黄色と青のパネル、グラデーション＋粒＋継ぎ目で質感）"""
    ball = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    px = ball.load()
    for y in range(r * 2):
        for x in range(r * 2):
            dx, dy = x - r, y - r
            d2 = dx * dx + dy * dy
            if d2 > r * r:
                continue
            # 左上からの光
            light = max(0.0, 1.0 - math.sqrt((dx + r * 0.45) ** 2 + (dy + r * 0.5) ** 2) / (r * 1.9))
            edge = math.sqrt(d2) / r
            # 3x3公式ボール：黄色地に左右の青パネル（曲線境界）
            nx, ny = dx / r, dy / r
            boundary = 0.52 + 0.18 * ny * ny
            if abs(nx) > boundary:
                base = (18, 62, 160)      # 青パネル
            elif abs(ny) > 0.78 and abs(nx) < 0.34:
                base = (18, 62, 160)      # 上下中央の青パネル
            else:
                base = (245, 183, 18)     # 黄色パネル
            shade = 0.55 + 0.65 * light - 0.25 * edge * edge
            px[x, y] = tuple(min(255, int(c * shade)) for c in base) + (255,)
    d = ImageDraw.Draw(ball)
    rng = random.Random(42)
    for _ in range(1500):
        a = rng.uniform(0, math.tau)
        rr = r * math.sqrt(rng.uniform(0, 1)) * 0.98
        x, y = r + rr * math.cos(a), r + rr * math.sin(a)
        d.ellipse([x - 1.4, y - 1.4, x + 1.4, y + 1.4], fill=(70, 50, 10, 55))
    seam = (25, 25, 35, 255)
    w = max(5, r // 28)
    d.ellipse([2, 2, r * 2 - 2, r * 2 - 2], outline=seam, width=w)
    d.line([(0, r), (r * 2, r)], fill=seam, width=w)
    d.line([(r, 0), (r, r * 2)], fill=seam, width=w)
    # 左右の曲線（バスケットボールの継ぎ目）
    d.arc([-r * 0.55, r * 0.08, r * 0.75, r * 1.92], start=-78, end=78, fill=seam, width=w)
    d.arc([r * 1.25, r * 0.08, r * 2.55, r * 1.92], start=102, end=258, fill=seam, width=w)
    # 円の外にはみ出した継ぎ目を消す
    mask = Image.new("L", (r * 2, r * 2), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, r * 2, r * 2], fill=255)
    ball.putalpha(mask)
    img.alpha_composite(ball, (cx - r, cy - r))


def draw_icon(size=SIZE, with_background=True):
    if with_background:
        img = vertical_gradient(size, (245, 124, 0), (191, 54, 12)).convert("RGBA")
    else:
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    s = size / SIZE
    d = ImageDraw.Draw(img)

    def R(v):
        return v * s

    # クリップボード（バインダー）本体：濃いオレンジ枠
    board = [R(190), R(110), R(700), R(900)]
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [board[0] + R(14), board[1] + R(20), board[2] + R(14), board[3] + R(20)],
        radius=R(46), fill=(0, 0, 0, 110))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(R(16))))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(board, radius=R(46), fill=(160, 45, 8, 255))
    d.rounded_rectangle([board[0] + R(8), board[1] + R(8), board[2] - R(8), board[3] - R(8)],
                        radius=R(40), outline=(255, 170, 90, 255), width=max(2, int(R(5))))

    # シート（3x3様式の縮小）
    sheet = [R(232), R(178), R(658), R(858)]
    d.rectangle(sheet, fill=(255, 255, 255, 255))
    ink = (30, 30, 30, 255)
    pen = (18, 58, 143, 255)
    d.text(((sheet[0] + sheet[2]) / 2, R(196)), "3X3 SCORESHEET",
           font=font(int(R(30))), fill=ink, anchor="ma")
    # ヘッダー枠
    d.rectangle([R(248), R(240), R(642), R(306)], outline=ink, width=max(2, int(R(4))))
    for i, y in enumerate([262, 284]):
        d.line([(R(248), R(y)), (R(642), R(y))], fill=ink, width=max(1, int(R(2))))
    # 左：Team A / Team B、右：Running score
    d.rectangle([R(248), R(318), R(445), R(560)], outline=ink, width=max(2, int(R(4))))
    d.rectangle([R(248), R(560), R(445), R(790)], outline=ink, width=max(2, int(R(4))))
    d.rectangle([R(455), R(318), R(642), R(790)], outline=ink, width=max(2, int(R(4))))
    d.text((R(258), R(328)), "Team A", font=font(int(R(24))), fill=ink)
    d.text((R(258), R(570)), "Team B", font=font(int(R(24))), fill=ink)
    d.text((R(548), R(328)), "Running", font=font(int(R(22))), fill=ink, anchor="ma")
    # チームファウル枠（1-6 / 7-9 / 10+ の並び）
    for top in (372, 614):
        for i in range(6):
            x = R(300 + i * 23)
            d.rectangle([x, R(top), x + R(20), R(top + 20)], outline=ink, width=max(1, int(R(2))))
            if i < 4:
                d.line([(x + R(3), R(top + 17)), (x + R(17), R(top + 3))], fill=pen,
                       width=max(2, int(R(4))))
        for i in range(3):
            x = R(334 + i * 23)
            d.rectangle([x, R(top + 26), x + R(20), R(top + 46)], outline=ink,
                        width=max(1, int(R(2))))
        x = R(357)
        d.rectangle([x, R(top + 52), x + R(20), R(top + 72)], outline=ink,
                    width=max(1, int(R(2))))
        # 選手行
        for i in range(5):
            y = R(top + 88 + i * 26)
            d.line([(R(258), y), (R(435), y)], fill=(150, 150, 150, 255),
                   width=max(1, int(R(2))))
    # ランニングスコアの格子と記入（斜線・丸）
    for i in range(13):
        y = R(366 + i * 32)
        d.line([(R(465), y), (R(632), y)], fill=(120, 120, 120, 255),
               width=max(1, int(R(2))))
    for x in (505, 548, 590):
        d.line([(R(x), R(366)), (R(x), R(750))], fill=(120, 120, 120, 255),
               width=max(1, int(R(2))))
    for i, n in enumerate(range(1, 10)):
        y = R(366 + i * 32)
        d.text((R(526), y + R(4)), str(n), font=font(int(R(21)), bold=False),
               fill=ink, anchor="ma")
        d.text((R(569), y + R(4)), str(n), font=font(int(R(21)), bold=False),
               fill=ink, anchor="ma")
        if i < 6:
            d.line([(R(508), y + R(28)), (R(545), y + R(4))], fill=pen,
                   width=max(2, int(R(5))))
        if i in (1, 4):
            d.ellipse([R(552), y + R(3), R(586), y + R(29)], outline=pen,
                      width=max(2, int(R(5))))

    # クリップ（上部）
    d.rounded_rectangle([R(330), R(72), R(560), R(150)], radius=R(34),
                        fill=(120, 120, 128, 255))
    d.rounded_rectangle([R(330), R(72), R(560), R(118)], radius=R(34),
                        fill=(196, 198, 205, 255))
    d.rounded_rectangle([R(366), R(96), R(524), R(150)], radius=R(20),
                        fill=(90, 90, 98, 255))

    # ボール（右下）
    draw_ball(img, int(R(720)), int(R(730)), int(R(215)))
    return img


def main():
    icon = draw_icon()
    play = ROOT / "play-assets"
    play.mkdir(parents=True, exist_ok=True)
    icon.resize((512, 512), Image.LANCZOS).save(play / "icon-512.png")
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for name, px in densities.items():
        out = RES / f"mipmap-{name}"
        out.mkdir(parents=True, exist_ok=True)
        resized = icon.resize((px, px), Image.LANCZOS)
        resized.save(out / "ic_launcher.png")
        # 丸型は円形マスク
        mask = Image.new("L", (px, px), 0)
        ImageDraw.Draw(mask).ellipse([0, 0, px, px], fill=255)
        round_icon = resized.copy()
        round_icon.putalpha(mask)
        round_icon.save(out / "ic_launcher_round.png")
    # adaptive icon 前景（432px、背景は色リソース）
    fg = draw_icon(432, with_background=False)
    (RES / "drawable-nodpi").mkdir(parents=True, exist_ok=True)
    fg.save(RES / "drawable-nodpi/ic_launcher_foreground.png")
    print("icon written")


if __name__ == "__main__":
    main()
