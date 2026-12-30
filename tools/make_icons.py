"""Render the extension icons with Pillow (supersampled for crisp small sizes)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


SIZE = 1024


def lerp(a: tuple[int, int, int], b: tuple[int, int, int], t: np.ndarray) -> np.ndarray:
    return np.stack(
        [a[channel] + (b[channel] - a[channel]) * t for channel in range(3)],
        axis=-1,
    ).astype(np.uint8)


def build_icon() -> Image.Image:
    # Diagonal brand gradient: deep teal -> sky blue.
    ys, xs = np.mgrid[0:SIZE, 0:SIZE]
    t = (xs + ys) / (2.0 * (SIZE - 1))
    t = np.clip(t, 0.0, 1.0)
    t = t * t * (3.0 - 2.0 * t)
    rgb = lerp((8, 100, 94), (2, 132, 199), t)
    gradient = Image.fromarray(rgb).convert("RGBA")

    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (16, 16, SIZE - 16, SIZE - 16), radius=228, fill=255
    )
    icon = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    icon.paste(gradient, (0, 0), mask)
    draw = ImageDraw.Draw(icon)

    # Soft window shadow.
    shadow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (196, 214, 844, 846), radius=142, fill=(4, 36, 54, 92)
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(26))
    icon = Image.alpha_composite(icon, shadow)
    draw = ImageDraw.Draw(icon)

    # Browser window.
    draw.rounded_rectangle((180, 180, 844, 814), radius=148, fill=(255, 255, 255, 255))
    draw.rounded_rectangle((180, 180, 844, 332), radius=148, fill=(236, 253, 250, 255))
    draw.rectangle((180, 256, 844, 332), fill=(236, 253, 250, 255))

    # Window chrome dots.
    teal = (15, 118, 110, 255)
    for cx, alpha in ((276, 255), (380, 168), (470, 102)):
        draw.ellipse((cx - 32, 258 - 32, cx + 32, 258 + 32), fill=(15, 118, 110, alpha))
    draw.line((592, 258, 742, 258), fill=(15, 118, 110, 110), width=30)

    # Protected window check badge.
    draw.ellipse((300, 384, 724, 808), fill=(13, 148, 136, 255))
    draw.ellipse((318, 402, 706, 790), fill=(15, 118, 110, 255))
    draw.line(
        [(410, 602), (504, 696), (646, 520)],
        fill=(255, 255, 255, 255),
        width=74,
        joint="curve",
    )
    for point in ((410, 602), (504, 696), (646, 520)):
        r = 37
        draw.ellipse((point[0] - r, point[1] - r, point[0] + r, point[1] + r), fill=(255, 255, 255, 255))

    return icon


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    out_dir = root / "icons"
    out_dir.mkdir(parents=True, exist_ok=True)

    icon = build_icon()
    for size in (16, 32, 48, 128):
        resized = icon.resize((size, size), Image.Resampling.LANCZOS)
        resized.save(out_dir / f"icon{size}.png")
        print(f"Wrote {out_dir / f'icon{size}.png'}")


if __name__ == "__main__":
    main()
