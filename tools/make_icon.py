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


def _upper_band_center(nx):
    """写真を重ねて測った上部青帯の中心線（ボール半径=1の正規化座標）。
    実測中心: nx=-0.5で-0.56、-0.3で-0.76、-0.1で-0.88、0.1で-0.94。
    右上へ抜けていく弧で、右側では上縁に接する。"""
    return -0.918 - 0.348 * nx + 0.723 * nx * nx


def _upper_band_half(nx):
    slope = -0.348 + 1.446 * nx
    return 0.072 * math.sqrt(1 + slope * slope)


def _upper_band_top(nx):
    return _upper_band_center(nx) - _upper_band_half(nx)


def _upper_band_bottom(nx):
    return _upper_band_center(nx) + _upper_band_half(nx)


def _lower_band_center(nx):
    """写真実測の下部青帯の中心線。nx=-0.9で0.21、-0.5で0.40、
    0で0.50、0.6で0.45（左で上がり中央で最も下がる弧）。"""
    return 0.508 + 0.067 * nx - 0.283 * nx * nx


def _lower_band_half(nx):
    slope = 0.067 - 0.566 * nx
    return 0.082 * math.sqrt(1 + slope * slope)


def _lower_band_top(nx):
    return _lower_band_center(nx) - _lower_band_half(nx)


def _lower_band_bottom(nx):
    return _lower_band_center(nx) + _lower_band_half(nx)


def _left_panel_edge(ny):
    """写真の左青パネルの右縁。中央で最も右へ張る曲線。"""
    # 実測の右縁: ny=-0.2で-0.65、0で-0.67、0.2で-0.60
    return -0.67 + 0.10 * ny + 0.55 * ny * ny


def is_blue_panel(nx, ny):
    """公式ボール写真（正面）の青パネル。
    青帯は2本（上部を斜めに横切る帯と下部を横切る帯）で、
    左側では大きな青パネルでつながり、下部帯の下の左端にも青が残る。"""
    upper = abs(ny - _upper_band_center(nx)) < _upper_band_half(nx)
    lower = abs(ny - _lower_band_center(nx)) < _lower_band_half(nx)
    left = (nx < _left_panel_edge(ny)
            and _upper_band_bottom(nx) < ny < _lower_band_top(nx))
    left_bottom = nx < -0.80 + 0.10 * ny and _lower_band_bottom(nx) < ny < 0.82
    return upper or left or lower or left_bottom


def draw_ball(img, cx, cy, r):
    """3x3公式ボール写真参考：黄色地＋青帯パネル＋オレンジ継ぎ目。
    光は上やや左から、影は下縁。粒感は同系色の細かい濃淡のみ（白い点々なし）。
    ボール上の文字は「3x3」のみ（メーカー・団体ロゴは入れない）。"""
    ball = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    px = ball.load()
    # 光源方向（上・やや左・手前）
    lx, ly, lz = -0.30, -0.55, 0.78
    for y in range(r * 2):
        for x in range(r * 2):
            dx, dy = x - r, y - r
            d2 = dx * dx + dy * dy
            if d2 > r * r:
                continue
            nx, ny = dx / r, dy / r
            nz = math.sqrt(max(0.0, 1.0 - nx * nx - ny * ny))
            diffuse = max(0.0, nx * lx + ny * ly + nz * lz)
            if is_blue_panel(nx, ny):
                base = (8, 54, 150)        # 写真の鮮やかな青
            elif ny > _lower_band_bottom(nx):
                base = (234, 138, 0)       # 下部は橙寄りの黄色
            else:
                base = (248, 178, 10)       # 写真の明るい山吹色
            shade = 0.78 + 0.36 * diffuse - 0.14 * (1.0 - nz) ** 2
            px[x, y] = tuple(min(255, int(c * shade)) for c in base) + (255,)
    # 革の細かい粒感：白は使わず、同系色の濃淡を密に
    grain = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    gd2 = ImageDraw.Draw(grain)
    rng = random.Random(42)
    for _ in range(26000):
        a = rng.uniform(0, math.tau)
        rr = r * math.sqrt(rng.uniform(0, 1)) * 0.99
        x, y = r + rr * math.cos(a), r + rr * math.sin(a)
        nx, ny = (x - r) / r, (y - r) / r
        blue = is_blue_panel(nx, ny)
        dot = max(0.6, r * rng.uniform(0.0035, 0.0075))
        if rng.random() < 0.55:
            fill = (0, 30, 96, 34) if blue else (176, 108, 0, 30)
        else:
            fill = (70, 130, 220, 26) if blue else (255, 214, 80, 24)
        gd2.ellipse([x - dot, y - dot * 0.85, x + dot, y + dot * 0.85], fill=fill)
    ball.alpha_composite(grain.filter(ImageFilter.GaussianBlur(0.6)))
    d = ImageDraw.Draw(ball)

    def pt(nx, ny):
        return (r + nx * r, r + ny * r)

    def curve(points_fn, lo, hi, steps=60):
        return [pt(t, points_fn(t)) for t in
                (lo + (hi - lo) * i / steps for i in range(steps + 1))]

    # オレンジ継ぎ目：溝の影→本体→縁の光の順に重ねて立体感を出す
    seam_paths = [
        curve(_upper_band_top, -0.98, 0.98),          # 上部青帯の上縁
        curve(_upper_band_bottom, -0.98, 0.98),       # 上部青帯の下縁
        curve(_lower_band_top, -0.98, 0.98),          # 下部青帯の上縁
        curve(_lower_band_bottom, -0.98, 0.98),       # 下部青帯の下縁
        [pt(_left_panel_edge(t), t) for t in
         (-0.18 + 0.48 * i / 40 for i in range(41))],  # 左パネルの右縁
        curve(lambda nx: -0.10 - 0.04 * nx + 0.02 * nx * nx, -0.98, 0.98),  # 中央の横継ぎ目
        curve(lambda nx: _lower_band_top(nx) - 0.10, -0.98, 0.98),  # 下部帯の上の継ぎ目
        curve(lambda nx: 0.80 - 0.06 * nx - 0.22 * nx * nx, -0.80, 0.92),  # 下部パネルの弧
    ]
    w = max(3, r // 42)
    for path in seam_paths:
        d.line([(x, y + w * 0.45) for x, y in path], fill=(120, 52, 0, 160),
               width=w, joint="curve")
    for path in seam_paths:
        d.line(path, fill=(232, 96, 0, 255), width=w, joint="curve")
    for path in seam_paths:
        d.line([(x, y - w * 0.45) for x, y in path], fill=(255, 150, 60, 110),
               width=max(2, w // 2), joint="curve")
    # 輪郭（写真の暗い縁）
    d.ellipse([2, 2, r * 2 - 2, r * 2 - 2], outline=(70, 48, 24, 255), width=max(2, r // 64))
    # 「3x3」の文字（写真の表記位置＝右下、少し傾ける）
    label = Image.new("RGBA", (r * 2, r * 2), (0, 0, 0, 0))
    ld = ImageDraw.Draw(label)
    ld.text((r * 1.50, r * 1.26), "3x3", font=font(int(r * 0.30)),
            fill=(16, 16, 20, 255), anchor="mm")
    label = label.rotate(13, resample=Image.BICUBIC, center=(r * 1.50, r * 1.26))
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
