#!/usr/bin/env python3
"""Draw the Matinee launcher art into ../res.

  banner  res/drawable-xhdpi/banner.png          320x180  (Android TV home row)
  icon    res/mipmap-*/ic_launcher.png            48..192  (legacy launcher icon, rounded square)
  icon    res/mipmap-*/ic_launcher_fg.png         108..432 (adaptive-icon foreground, Android 8+)

The mark: an Art Deco proscenium arch (a rectangle with a round top, one ivory stroke) with a curtain-red play
triangle on its stage, on the app's velvet background. The banner adds the "Matinee" wordmark in Tenor Sans and a
"CLASSIC FILMS · CLASSIC TV" line in Jost, the app's own fonts. Drawn at 4x and scaled down for clean edges.

Run:  python3 tv/android/art/make_art.py
"""
import io
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "..", "res")
FONTS = os.path.join(HERE, "..", "..", "www", "assets", "fonts")

VELVET = (0x1A, 0x0F, 0x12, 255)
IVORY = (0xEF, 0xE2, 0xCC, 255)
RED = (0xD9, 0x43, 0x3B, 255)
DUSK = (0xA8, 0x93, 0x9A, 255)
SS = 4


def font(name, size_px, weight=None):
    from fontTools.ttLib import TTFont

    tt = TTFont(os.path.join(FONTS, name))
    tt.flavor = None
    buf = io.BytesIO()
    tt.save(buf)
    buf.seek(0)
    f = ImageFont.truetype(buf, size_px)
    if weight is not None:
        try:
            f.set_variation_by_axes([weight])
        except Exception:
            pass
    return f


def arch(draw, cx, top, w, h, stroke, color):
    """Rectangle with a semicircular top, outlined (Deco proscenium)."""
    r = w / 2
    left, right, bottom = cx - r, cx + r, top + h
    # outer and inner shapes, drawn as a filled outer minus a filled inner
    def shape(d, inset, fill):
        x0, x1 = left + inset, right - inset
        rr = r - inset
        d.pieslice([x0, top + inset, x1, top + inset + 2 * rr], 180, 360, fill=fill)
        d.rectangle([x0, top + inset + rr, x1, bottom - inset], fill=fill)
    shape(draw, 0, color)
    return shape


def mark(size, bg):
    """The square mark at `size` px (drawn at SS x)."""
    S = size * SS
    img = Image.new("RGBA", (S, S), bg)
    d = ImageDraw.Draw(img)
    w, h = S * 0.56, S * 0.66
    top = (S - h) / 2
    cx = S / 2
    stroke = S * 0.075
    shape = arch(d, cx, top, w, h, stroke, IVORY)
    shape(d, stroke, bg if bg[3] else (0, 0, 0, 0))
    # stage line
    d.rectangle([cx - w / 2 - S * 0.06, top + h - stroke * 0.2, cx + w / 2 + S * 0.06, top + h + stroke * 0.8], fill=IVORY)
    # play triangle on the stage
    th = S * 0.24
    tx = cx - th * 0.36
    ty = top + h - stroke - th * 0.18 - th
    d.polygon([(tx, ty), (tx, ty + th), (tx + th * 0.88, ty + th / 2)], fill=RED)
    return img


def save(img, path, size):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.resize(size, Image.LANCZOS).save(path)


def main():
    dens = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    for name, k in dens.items():
        n = int(48 * k)
        m = mark(n, VELVET)
        rounded = Image.new("RGBA", m.size, (0, 0, 0, 0))
        mask = Image.new("L", m.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, m.size[0] - 1, m.size[1] - 1], radius=m.size[0] * 0.2, fill=255)
        rounded.paste(m, (0, 0), mask)
        save(rounded, os.path.join(RES, f"mipmap-{name}", "ic_launcher.png"), (n, n))
        fg_n = int(108 * k)
        fg = Image.new("RGBA", (fg_n * SS, fg_n * SS), (0, 0, 0, 0))
        inner = mark(int(fg_n * 0.62), (0, 0, 0, 0))
        off = (fg.size[0] - inner.size[0]) // 2
        fg.alpha_composite(inner, (off, off))
        save(fg, os.path.join(RES, f"mipmap-{name}", "ic_launcher_fg.png"), (fg_n, fg_n))

    # Banner 320x180
    W, H = 320 * SS, 180 * SS
    b = Image.new("RGBA", (W, H), VELVET)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    for i in range(H):  # a soft red glow from the bottom, like stage light on a curtain
        a = max(0, (i - H * 0.45) / (H * 0.55))
        g.line([(0, i), (W, i)], fill=(0xD9, 0x43, 0x3B, int(46 * a)))
    b.alpha_composite(glow)
    d = ImageDraw.Draw(b)
    m = mark(92, (0, 0, 0, 0))
    b.alpha_composite(m, (int(16 * SS), int((H - m.size[1]) / 2)))
    title = font("tenor-sans-latin.woff2", 40 * SS)
    sub = font("jost-latin.woff2", 10 * SS, 500)
    tx = 112 * SS
    d.text((tx, 62 * SS), "Matinee", font=title, fill=IVORY)
    d.text((tx + 2 * SS, 112 * SS), "CLASSIC FILMS  ·  CLASSIC TV", font=sub, fill=DUSK)
    save(b, os.path.join(RES, "drawable-xhdpi", "banner.png"), (320, 180))
    print("art written to", os.path.normpath(RES))


if __name__ == "__main__":
    main()
