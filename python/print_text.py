#!/usr/bin/env python3
"""Print text on a DYMO LabelWriter 5-series label (LW5 raster protocol).

The raster canvas is always (head_dots wide, feed_dots tall): each row maps to
one print-head raster line along the feed direction. Text is drawn horizontally,
then rotated onto the canvas so the string reads along the label length.

Examples:
    python print_text.py "hello world"
    python print_text.py -l 30 -w 57 -r 0 "hello world"    # landscape
    python print_text.py -r 270 "hello world"              # flip the other way
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from lw550 import (
    LabelWriter5,
    LW5Error,
    PIXELS_PER_MM,
    find_device,
)

FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"


def render_horizontal_text(text: str, font_path: str,
                           font_size: int) -> Image.Image:
    font = ImageFont.truetype(font_path, font_size)
    img = Image.new("L", (8, 8), 255)
    draw = ImageDraw.Draw(img)
    bbox = draw.textbbox((0, 0), text, font=font)
    w = bbox[2] - bbox[0]
    h = bbox[3] - bbox[1]
    img = img.resize((w, h))
    draw = ImageDraw.Draw(img)
    draw.text((-bbox[0], -bbox[1]), text, font=font, fill=0)
    return img


def compose_canvas(
    text_img: Image.Image,
    head_dots: int,
    feed_dots: int,
    media_w: int,
    x_offset: int = 0,
    rotate_cw: int = 90,
    mirror: bool = False,
) -> Image.Image:
    """Place the (possibly rotated) text image inside the media's printable
    rectangle, within a head-width canvas.

    media_w  : media width in head-dots (the label's width across the head)
    x_offset : media's left edge position in head-dots along the head
    """
    if rotate_cw:
        # PIL positive angle is CCW; convert CW degrees to rotation.
        text_img = text_img.rotate(-rotate_cw, expand=True, fillcolor=255)
    if mirror:
        text_img = text_img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)

    max_w = media_w - 2
    max_h = feed_dots - 2
    w, h = text_img.size
    if w > max_w or h > max_h:
        scale = min(max_w / w, max_h / h)
        text_img = text_img.resize(
            (max(1, int(w * scale)), max(1, int(h * scale))))
        w, h = text_img.size

    canvas = Image.new("L", (head_dots, feed_dots), 255)
    ox = x_offset + (media_w - w) // 2
    oy = (feed_dots - h) // 2
    canvas.paste(text_img, (ox, oy))
    return canvas


def bitmap_to_lw5_data(img: Image.Image, head_dots: int) -> tuple[bytes, int]:
    """Encode a PIL image into LW5 print data.

    Returns (print_data, width_lines) where width_lines is the number of
    raster lines along the feed direction (the ESC D 'width' field).
    """
    w, h = img.size
    if w != head_dots:
        raise LW5Error(f"Image width {w} != head dots {head_dots}")
    bytes_per_line = head_dots // 8
    pixels = img.load()
    lines = bytearray()
    for y in range(h):
        line = bytearray(bytes_per_line)
        for x in range(head_dots):
            if pixels[x, y] < 128:
                line[x // 8] |= 1 << (7 - (x % 8))
        lines += line
    return bytes(lines), h


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("text", nargs="+", help="text to print")
    ap.add_argument("-l", "--length-mm", type=float, default=85.0,
                    help="label length in feed direction (mm) "
                         "(30252 = 89)")
    ap.add_argument("-w", "--width-mm", type=float, default=28.0,
                    help="label width across head (mm) (30252 = 28)")
    ap.add_argument("-x", "--x-offset-mm", type=float, default=0.0,
                    help="label left edge position across the head (mm); "
                         "0 = left-most")
    ap.add_argument("-s", "--font-size", type=int, default=None,
                    help="font size in pixels (default auto-fits)")
    ap.add_argument("-r", "--rotate", type=int, default=90,
                    choices=(0, 90, 180, 270),
                    help="rotate output clockwise (default 90)")
    ap.add_argument("-m", "--mirror", action="store_true",
                    help="mirror left-right after rotation")
    ap.add_argument("-n", "--dry-run", action="store_true",
                    help="render only, do not print")
    args = ap.parse_args()

    text = " ".join(args.text)
    feed_dots = int(args.length_mm * PIXELS_PER_MM)

    try:
        dev = find_device()
    except LW5Error as e:
        print(f"ERROR: {e}")
        return 1
    lw = LabelWriter5(dev)
    lw.setup()
    head_dots = lw.head_dots  # always use the installed head geometry

    media_w = int(args.width_mm * PIXELS_PER_MM)
    x_offset = int(args.x_offset_mm * PIXELS_PER_MM)
    text_img = render_horizontal_text(text, FONT_PATH,
                                      args.font_size or head_dots // 7)
    img = compose_canvas(text_img, head_dots, feed_dots, media_w, x_offset,
                         rotate_cw=args.rotate, mirror=args.mirror)
    print_data, width_lines = bitmap_to_lw5_data(img, head_dots)
    print(
        f"Rendering '{text}': {width_lines} feed lines x {head_dots} dots "
        f"(media {media_w} dots at x={x_offset}, rotate={args.rotate} "
        f"mirror={args.mirror})"
    )
    if args.dry_run:
        out = Path.home() / "dymo" / "previews" / "print-text.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        img.save(out)
        print(f"Preview saved to {out}")
        return 0

    lw.print_label(print_data, width_lines)
    print("Printed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())