# DYMO LabelWriter 550 — label printing from WSL

Print labels from WSL to a DYMO LabelWriter 550 connected via USB on Windows.

## Architecture

- Hardware: Windows USB port → shared with WSL2 via **usbipd-win** (USB/IP)
- The 550 series speaks the **LW5 raster protocol** (a clean break from the
  classic 45x protocols). Neither dymoprint nor Labelle supports it, so this
  repo ships its own minimal driver.
- Media: **DYMO Address Label 30252 — 28 mm × 89 mm**, ALR/NFC die-cut roll,
  loaded at the far left of the 57 mm print head.

## Layout

```
~/dymo/
├── venv/                  Python virtualenv (pyusb + pillow)
├── python/
│   ├── lw550.py           LW5 protocol driver (USB transport, jobs, status)
│   ├── print_text.py      render + print text on a label   <-- main tool
│   ├── status.py          query engine state / media / firmware
│   └── calibrate.py       calibration bands (diagnostic only)
├── scripts/
│   └── print.sh           convenience wrapper -> print_text.py
├── previews/              -n/--dry-run renders (for eyeballing)
└── docs/                  LW550 technical reference (PDF + text)
```

## Quickstart

```bash
~/dymo/scripts/print.sh "hello world"
~/dymo/scripts/print.sh -s 48 "smaller text"
~/dymo/scripts/print.sh -n "dry run preview"        # renders a PNG only
~/dymo/python/venv/bin/python ~/dymo/python/status.py
```

`print_text.py` options: `-l` label length mm (default 85), `-w` media width mm
(default 28), `-x` label left edge across head in mm (default 0), `-r` rotate
(0/90/180/270, default 90 = portrait down the label), `-m` mirror, `-s` font
size, `-n` dry run.

## Known pitfalls (learned the hard way)

- **Never send `ESC U` (NFC/SKU query).** It hangs the printer's USB and needs
  a physical power cycle to recover. `status.py` skips it by default and only
  runs it with an explicit `--sku` flag.
- The printer drops to **low-power standby after ~30 s** and will not answer a
  status ping; sending an actual print job wakes it. `print_label()` proceeds
  to the job anyway, which is why prints still succeed cold.
- After a physical power cycle the USB device un-attaches; re-attach with:
  `usbipd attach --wsl --busid 1-3` (admin PowerShell, UAC prompt).
  The `attach` persists across reboots but not across device power-off.
- udev rule `/etc/udev/rules.d/91-dymo-28.rules` grants non-root access
  (MODE="0666"). After a fresh attach the /dev node may need
  `sudo chmod 666 /dev/bus/usb/001/002`.

## Protocol notes (LW5)

- Job: `ESC s <job id u32LE>` … `ESC n <index u16LE>` `ESC D <bpp=1> <align=2>
  <width u32LE=feed lines> <height u32LE=head dots=672>` <print data> `ESC G`
  → handshake `ESC A <lock>` read 32 B → `ESC E` + `ESC Q`.
- Print data: raster lines along the feed direction; each line = 84 bytes
  (672 dots), MSB-first, dot 0 = bottom/left of head. Multi-byte ints are LE.
- Status reply: 32 bytes; byte 0 0..3 = lock held by us, 5 = another host.
- Media left edge at x=0 maps to the first (most-significant) dot — the label
  occupies head dots 0..330 (28 mm). Content must be placed there.