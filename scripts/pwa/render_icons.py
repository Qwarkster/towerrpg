#!/usr/bin/env python3
"""Rasterises the Package A tower emblem into the PWA icon set under public/icons/.

The tower geometry is the Package A 24x24 "tower" icon path
(agents/frontend/artifacts/towerrpg-visuals/scripts/art.py:32) and the palette is
the Package A art-direction board. Pure Pillow, no browser required; the PNGs are
committed so the normal build does not regenerate them.

Usage: python3 scripts/pwa/render_icons.py
"""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "public" / "icons"

# Package A 24x24 tower icon path, decomposed into polylines (all straight segments).
TOWER_STROKES = [
    [(5, 21), (5, 7), (8, 5), (10, 7), (12, 4), (14, 7), (16, 5), (19, 7), (19, 21)],
    [(9, 21), (9, 17), (15, 17), (15, 21)],
    [(9, 11), (15, 11)],
    [(9, 14), (15, 14)],
    [(3, 21), (21, 21)],
]
TEAL_STROKE = [(12, 8.4), (12, 9.6)]

# Package A art-direction palette
STONE_TOP = (27, 31, 59)
STONE_MID = (20, 25, 54)
STONE_BOTTOM = (11, 14, 34)
AMBER = (255, 179, 71)
GOLD_HI = (255, 210, 122)
GOLD = (245, 208, 97)
GOLD_LO = (229, 138, 31)
TEAL = (45, 212, 191)
TRIM = (201, 162, 39)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def blend(c1, c2, t: float):
    return tuple(int(round(lerp(c1[i], c2[i], t))) for i in range(3))


def vertical_gradient(size: int, stops) -> Image.Image:
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        for i in range(len(stops) - 1):
            t0, c0 = stops[i]
            t1, c1 = stops[i + 1]
            if t0 <= t <= t1:
                c = blend(c0, c1, (t - t0) / max(1e-6, t1 - t0))
                break
        else:
            c = stops[-1][1]
        for x in range(size):
            px[x, y] = c
    return img


def radial_glow(size: int, cx: float, cy: float, radius: float, color, alpha: float) -> Image.Image:
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = layer.load()
    r = radius * size
    cx_px, cy_px = cx * size, cy * size
    for y in range(size):
        for x in range(size):
            d = math.hypot(x - cx_px, y - cy_px)
            if d < r:
                a = int(255 * alpha * (1 - d / r) ** 2)
                if a > 0:
                    px[x, y] = (*color, a)
    return layer


def draw_icon(size: int, maskable: bool) -> Image.Image:
    scale_factor = 4
    S = size * scale_factor
    base = vertical_gradient(S, [(0.0, STONE_TOP), (0.55, STONE_MID), (1.0, STONE_BOTTOM)]).convert("RGBA")
    base = Image.alpha_composite(base, radial_glow(S, 0.5, 0.43, 0.62, AMBER, 0.34))
    base = Image.alpha_composite(base, radial_glow(S, 0.5, 0.86, 0.56, TEAL, 0.24))

    draw = ImageDraw.Draw(base)
    ring_r = 0.368 if maskable else 0.3672
    ring_w = max(1, round(S * 0.0098))
    draw.ellipse(
        [S / 2 - ring_r * S, S / 2 - ring_r * S, S / 2 + ring_r * S, S / 2 + ring_r * S],
        outline=(*TRIM, 110),
        width=ring_w,
    )
    draw.ellipse(
        [S / 2 - 0.3438 * S, S / 2 - 0.3438 * S, S / 2 + 0.3438 * S, S / 2 + 0.3438 * S],
        outline=(*TEAL, 42),
        width=max(1, round(S * 0.0039)),
    )

    # warm gate glow behind the doorway
    base = Image.alpha_composite(base, radial_glow(S, 0.5, 0.57, 0.13, AMBER, 0.16))
    draw = ImageDraw.Draw(base)

    tower_scale = (10.4 if maskable else 11.2) * S / 512.0
    ox, oy = S / 2, (258.0 if not maskable else 256.0) * S / 512.0

    def pt(u: float, v: float):
        return (ox + (u - 12.0) * tower_scale, oy + (v - 11.5) * tower_scale)

    stroke_w = max(2, round(1.85 * tower_scale))
    # gold-to-amber vertical stroke colour is approximated per segment.
    y_min = pt(12, 2.5)[1]
    y_max = pt(12, 21)[1]
    for poly in TOWER_STROKES:
        for (u0, v0), (u1, v1) in zip(poly, poly[1:]):
            x0, y0 = pt(u0, v0)
            x1, y1 = pt(u1, v1)
            t = ((y0 + y1) / 2 - y_min) / max(1.0, y_max - y_min)
            if t < 0.5:
                color = blend(GOLD_HI, GOLD, t / 0.5)
            else:
                color = blend(GOLD, GOLD_LO, (t - 0.5) / 0.5)
            draw.line([x0, y0, x1, y1], fill=(*color, 255), width=stroke_w, joint="curve")
            # round caps/joins to match the Package A stroke style
            r = stroke_w / 2
            for cx, cy in ((x0, y0), (x1, y1)):
                draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(*color, 255))
    for (u0, v0), (u1, v1) in zip(TEAL_STROKE, TEAL_STROKE[1:]):
        x0, y0 = pt(u0, v0)
        x1, y1 = pt(u1, v1)
        w = max(2, round(1.6 * tower_scale))
        draw.line([x0, y0, x1, y1], fill=(*TEAL, 255), width=w)
        r = w / 2
        for cx, cy in ((x0, y0), (x1, y1)):
            draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(*TEAL, 255))

    # subtle amber bloom
    glow = base.filter(ImageFilter.GaussianBlur(radius=S * 0.012))
    base = Image.blend(base, glow, 0.18)
    return base.resize((size, size), Image.LANCZOS).convert("RGB")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    outputs = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-192.png", 192, True),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon.png", 180, False),
    ]
    for name, size, maskable in outputs:
        img = draw_icon(size, maskable).quantize(colors=96, method=Image.Quantize.MEDIANCUT)
        path = OUT / name
        img.save(path, format="PNG", optimize=True)
        print(f"wrote {path.relative_to(ROOT)} ({size}x{size}{' maskable' if maskable else ''}, {path.stat().st_size} B)")


if __name__ == "__main__":
    main()
