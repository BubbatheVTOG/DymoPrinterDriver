#!/usr/bin/env python3
"""Calibration: print solid black blocks at known feed positions.

3 full-width black bands (thin) at y=1/3, 1/2, 2/3 down the feed length.
Lets us determine whether dots fire and where content lands on the label.
"""
import sys
from pathlib import Path

from PIL import Image

from lw550 import LabelWriter5, LW5Error, PIXELS_PER_MM, find_device
from print_text import bitmap_to_lw5_data


def build_cal_image(head_dots: int, feed_dots: int) -> Image.Image:
    img = Image.new("L", (head_dots, feed_dots), 255)
    band = 8
    for y in (feed_dots // 3, feed_dots // 2, 2 * feed_dots // 3):
        for yy in range(y, min(y + band, feed_dots)):
            for x in range(head_dots):
                img.putpixel((x, yy), 0)
    return img


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] in ("-n", "--dry-run"):
        dry = True
    else:
        dry = False

    try:
        dev = find_device()
    except LW5Error as e:
        print(f"ERROR: {e}")
        return 1
    lw = LabelWriter5(dev)
    lw.setup()
    head_dots = lw.head_dots
    feed_dots = int(30 * PIXELS_PER_MM)

    img = build_cal_image(head_dots, feed_dots)
    data, lines = bitmap_to_lw5_data(img, head_dots)
    print(f"Cal image: {lines} feed lines x {head_dots} dots, "
          f"{sum(1 for b in data if b):} non-zero bytes")
    if dry:
        (Path.home() / "dymo" / "previews").mkdir(parents=True, exist_ok=True)
        img.save(str(Path.home() / "dymo" / "previews" / "cal.png"))
        print("Preview saved to ~/dymo/previews/cal.png")
        return 0

    lw.print_label(data, lines)
    print("Calibration printed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())