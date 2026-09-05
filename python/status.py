#!/usr/bin/env python3
"""Query status of the DYMO LabelWriter 5-series via USB."""
import argparse
import sys

from lw550 import LabelWriter5, LW5Error, find_device
from lw550 import SKU_LEN

FIELDS = [
    ("print_status", "Print status"),
    ("job_id", "Job ID"),
    ("label_index", "Label index"),
    ("head_state", "Print head state"),
    ("density", "Print density %"),
    ("bay_status", "Main bay status"),
    ("sku", "SKU"),
    ("error_id", "Error ID"),
    ("label_count", "Labels remaining"),
    ("eps_present", "EPS present"),
    ("head_voltage", "Head voltage"),
]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--sku", action="store_true",
                    help="query NFC SKU (WARNING: ESC U can hang the printer; "
                         "use with care and power-cycle to recover)")
    args = ap.parse_args()

    try:
        dev = find_device()
    except LW5Error as e:
        print(f"ERROR: {e}")
        return 1
    lw = LabelWriter5(dev)
    lw.setup()
    print(f"Device: {lw.product} ({lw.head_dots}-dot head)")

    status = lw.parse_status(lw.get_status(lock=0))
    print("\n-- print engine status --")
    for key, label in FIELDS:
        print(f"{label:20s} {status[key]}")

    lock_txt = LabelWriter5.STATUS_TEXT.get(status["print_status"], "?")
    print(f"{'lock state':20s} {lock_txt}")

    version = lw.get_version()
    if len(version) >= 34:
        hw = version[0:16].rstrip(b"\x00").decode("ascii", "replace")
        fw = version[16:32].rstrip(b"\x00").decode("ascii", "replace")
        pid = version[32:34].hex()
        print("\n-- firmware --")
        print(f"HW: {hw}")
        print(f"FW: {fw}  (PID 0x{pid})")

    if not args.sku:
        print("\n(SKIP ESC U NFC query by default; use --sku to enable.)")
        return 0

    try:
        sku = lw.get_sku()
        if len(sku) == SKU_LEN and struct_unpack_magic(sku):
            info = LabelWriter5.parse_sku(sku)
            print("\n-- media / NFC --")
            for key, label in [
                ("sku", "SKU"),
                ("label_width_mm", "Label width mm"),
                ("label_len_mm", "Label length mm"),
                ("marker_pitch_mm", "Marker pitch mm"),
                ("label_type", "Label type"),
                ("material", "Material"),
                ("total_count", "Count"),
            ]:
                print(f"{label:20s} {info[key]}")
        else:
            print("\nSKU reply did not parse (media may not be genuine NFC).")
    except Exception as e:
        print(f"\nSKU query skipped (ESC U failed): {e}")
        print("NOTE: ESC U can wedge the printer; proceeding without it.)")
    return 0


def struct_unpack_magic(data: bytes) -> bool:
    import struct

    magic, = struct.unpack_from("<H", data, 0)
    return magic == 0xCAB6


if __name__ == "__main__":
    sys.exit(main())