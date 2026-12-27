#!/usr/bin/env python3
"""バスケ スコアシート - 3x3用 アイコン生成。

既存スコアシート（U12青・一般緑）のバインダー風アイコンにそろえ、
色はオレンジ、シートは3x3様式（Team A/B・Running score）にする。
出力: play-assets/icon-512.png、各密度 mipmap、adaptive foreground。
"""
import math
import random
import pathlib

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
    """3x3公式ボール参考：黄色地＋青の太い帯パネル＋オレンジ継ぎ目。質感はグラデーションと陰影のみ（白い点々なし）。
    ボール上に「3x3」の文字のみ（メーカー・団体ロゴは入れない）。"""
    ball = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    px = ball.load()
    for y in range(r * 2):
        for x in range(r * 2):
            dx, dy = x - r, y - r
            d2 = dx * dx + dy * dy
            if d2 > r * r:
                continue
            light = max(0.0, 1.0 - math.sqrt((dx + r * 0.45) ** 2 + (dy + r * 0.5) ** 2) / (r * 1.9))
            edge = math.sqrt(d2) / r
            nx, ny = dx / r, dy / r
            # 公式ボールの青い帯：左右で太く、上下中央にも回り込む曲線パネル
            boundary = 0.46 + 0.22 * ny * ny
            if abs(nx) > boundary or (abs(ny) > 0.80 and abs(nx) < 0.30):
                base = (16, 58, 150)       # 青パネル
            else:
                base = (248, 186, 20)      # 黄色パネル
            shade = 0.52 + 0.72 * light - 0.30 * edge * edge
            px[x, y] = tuple(min(255, int(c * shade)) for c in base) + (255,)
    d = ImageDraw.Draw(ball)
    # 革の粒感：白い点々は使わず、同系色の濃淡だけで表現
    grain = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    gd2 = ImageDraw.Draw(grain)
    rng = random.Random(42)
    for _ in range(2600):
        a = rng.uniform(0, math.tau)
        rr = r * math.sqrt(rng.uniform(0, 1)) * 0.985
        x, y = r + rr * math.cos(a), r + rr * math.sin(a)
        nx, ny = (x - r) / r, (y - r) / r
        boundary = 0.46 + 0.22 * ny * ny
        blue = abs(nx) > boundary or (abs(ny) > 0.80 and abs(nx) < 0.30)
        dot = max(1.2, r * rng.uniform(0.010, 0.020))
        if rng.random() < 0.55:  # 凹み＝同系色の濃い影
            fill = (6, 26, 78, 34) if blue else (150, 96, 0, 30)
        else:                    # 凸み＝同系色の明るい面（白にはしない）
            fill = (52, 104, 196, 28) if blue else (255, 206, 64, 26)
        gd2.ellipse([x - dot, y - dot * 0.8, x + dot, y + dot * 0.8], fill=fill)
    ball.alpha_composite(grain.filter(ImageFilter.GaussianBlur(max(1, r // 90))))
    # 左上の柔らかい光沢（グラデーション）
    gloss = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    for i in range(24, 0, -1):
        t = i / 24
        gd.ellipse([r * (0.52 - 0.34 * t), r * (0.42 - 0.30 * t),
                    r * (0.52 + 0.34 * t), r * (0.42 + 0.30 * t)],
                   fill=(255, 236, 180, int(7 * (1 - t) + 2)))
    ball.alpha_composite(gloss.filter(ImageFilter.GaussianBlur(max(2, r // 18))))
    d = ImageDraw.Draw(ball)
    # 継ぎ目はオレンジ（公式ボールどおり）。溝の影と縁の光で立体感を出す
    seam = (232, 92, 4, 255)
    w = max(4, r // 30)
    def seams(draw, fill, width, dx=0, dy=0):
        draw.line([(dx, r + dy), (r * 2 + dx, r + dy)], fill=fill, width=width)
        draw.line([(r + dx, dy), (r + dx, r * 2 + dy)], fill=fill, width=width)
        draw.arc([-r * 0.55 + dx, r * 0.08 + dy, r * 0.75 + dx, r * 1.92 + dy],
                 start=-78, end=78, fill=fill, width=width)
        draw.arc([r * 1.25 + dx, r * 0.08 + dy, r * 2.55 + dx, r * 1.92 + dy],
                 start=102, end=258, fill=fill, width=width)
    seams(d, (120, 44, 0, 160), w + max(2, w // 2), dy=max(1, w // 3))  # 溝の影
    seams(d, seam, w)
    seams(d, (255, 166, 88, 150), max(2, w // 3), dy=-max(1, w // 3))   # 縁の光
    d.ellipse([2, 2, r * 2 - 2, r * 2 - 2], outline=(30, 30, 40, 255), width=w)
    # 「3x3」の文字（公式ボールの表記位置＝右下寄り、少し傾ける）
    label = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    ld = ImageDraw.Draw(label)
    ld.text((r * 1.02, r * 1.30), "3x3", font=font(int(r * 0.50)),
            fill=(18, 18, 22, 255), anchor="mm")
    label = label.rotate(8, resample=Image.BICUBIC, center=(r * 1.02, r * 1.30))
    ball.alpha_composite(label)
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
    # チームファウル枠（1-6 / 7-9 / 10+ の並び）とタイムアウト枠
    for top in (372, 614):
        d.rectangle([R(262), R(top), R(288), R(top + 26)], outline=ink,
                    width=max(1, int(R(2))))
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
    docs_img = ROOT / "docs/images"
    docs_img.mkdir(parents=True, exist_ok=True)
    icon.resize((512, 512), Image.LANCZOS).save(docs_img / "icon-512.png")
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
