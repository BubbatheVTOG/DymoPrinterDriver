# DYMO LabelWriter 550 — Blood driver

A cross-platform driver for the DYMO LabelWriter 550 / 550 Turbo / 5XL
(LW5 raster protocol) written in [Blood](https://github.com/anomalyco/blood),
plus a small demo program that drives it. The protocol is architecture- and
OS-independent; USB access goes through a narrow libusb-1.0 binding.

## Layout

```
.
├── package.blood        # Blood package + libusb FFI link settings
├── protocol.blood       # pure LW5 codecs: status/version/SKU, job frames, raster packing
├── driver.blood         # lock acquisition, status handshake, print job sequencing
├── usb.blood            # Usb service boundary + scripted mock transport for wire tests
├── usb_live.blood       # libusb transport layer (Usb.Live)
├── usb_shim.c           # portable libusb-1.0 C binding
├── demo.blood           # demo CLI: status and print a simple generated label
└── *_tests.blood        # protocol, wiremock-style driver, and demo rendering tests
```

The driver is split into a pure protocol layer, stateful driver operations over
the `Usb` service, and a live libusb transport. Tests replace `Usb` with a
scripted mock that records every write and replays read outcomes, asserting the
exact LW5 frames over the wire.

## Requirements

- Blood `0.0.29` on `PATH`
- Clang 16+
- `libusb-1.0` development headers and library (`libusb-1.0-0-dev` on
  Debian/Ubuntu/Raspberry Pi OS, `libusb` on Arch, `brew install libusb` on macOS)
- A DYMO 5-series printer reachable through libusb (`0922:0028`, `0922:0029`,
  or `0922:002a`), with permissions for the user's `/dev/bus/usb/*` node on Linux

`package.blood` carries per-OS link settings: Linux links `usb-1.0`, macOS
adds Homebrew/`/usr/local` include and library paths, and Windows uses the
`libusb-1.0` import library (experimental, with the WinUSB driver installed).

### Target platforms

| Target | Status | Notes |
|---|---|---|
| Linux x86_64 | supported | default build host |
| Linux arm64 (Raspberry Pi Zero 2 W) | cross-built | requires a 64-bit OS (aarch64); see below |
| macOS arm64/x64 | supported by libusb backend | Homebrew libusb; macOS 15+ output |
| Windows x64 | experimental | libusb WinUSB driver + import library |

Blood has no 32-bit ARM target, so the Pi Zero 2 W must run a **64-bit
Raspberry Pi OS** image. The Pi Zero 2 W CPU is a Cortex-A53 (ARMv8.0-A, no
LSE atomics or dot-product), while Blood's released Linux arm64 toolchain and
default build target use ARMv8.2-A features. The released `blood` compiler
therefore does not run natively on a Pi Zero 2 W. Build the program for the Pi
on a supported x86_64/arm64 host (or under arm64 emulation) with
`BLOOD_CPU=generic`, which emits an ARMv8.0-A-compatible binary:

```sh
# Needs an aarch64 sysroot containing libusb-1.0 headers/library,
# e.g. a 64-bit Raspberry Pi OS rootfs or Debian arm64 sysroot.
BLOOD_CPU=generic blood build --target linux-arm64 -o dymo-demo-arm64
```

If Clang cannot find the cross sysroot, set `BLOOD_CC` to a wrapper named
`clang`/`aarch64-linux-gnu-clang` that passes `--target=aarch64-linux-gnu
--sysroot=<dir>` (see Blood's `docs/targets.md`). Copy `dymo-demo-arm64` to
the Pi; it needs only the runtime `libusb-1.0-0` package and USB permissions.

On the Pi, grant device access with a udev rule such as
`/etc/udev/rules.d/91-dymo.rules`:

```udev
SUBSYSTEM=="usb", ATTR{idVendor}=="0922", MODE="0666"
```

## Build, test, run

```sh
blood check
blood test
blood build -o dymo-demo

./dymo-demo status
./dymo-demo status --sku   # explicit ESC U query; can hang the printer
./dymo-demo print "HELLO"
# or through the Blood runner:
blood run -- status
blood run -- print "HELLO"
```

The demo uses a built-in 5x7 font, rotated 90 degrees clockwise so text reads
along the label length inside the 28 mm media width, and prints a centered
label through the driver. `status` prints the print engine fields and firmware
version.

Media defaults match the DYMO Address Label 30252 (28 mm x 89 mm): 28 mm media
width centered at the left edge of the 57 mm print head, 85 mm feed length.
The 550/550 Turbo have 672-dot heads (84 bytes/line); the 5XL has a 1248-dot
head (156 bytes/line).

## Protocol notes (LW5)

- Job: `ESC s <job id u32LE>` … `ESC n <index u16LE>` `ESC D <bpp=1> <align=2>
  <width u32LE=feed lines> <width u32LE=head dots>` <print data> `ESC G`
  → handshake `ESC A <lock>` read 32 B → `ESC E` + `ESC Q`.
- Print data: raster lines along the feed direction; each line is 84 bytes
  (672 dots, 156 for 5XL), MSB-first, dot 0 = bottom/left of head. Multi-byte
  ints are LE.
- Status reply: 32 bytes; byte 0 0..3 = lock held by us, 5 = another host.
- Media left edge at x=0 maps to the first (most-significant) dot — the label
  occupies head dots 0..330 (28 mm). Content must be placed there.

## Safety and pitfalls

- **Never send `ESC U` (NFC/SKU query) by default.** It can hang the printer's
  USB until a physical power cycle. The driver exposes `get_sku()` and the demo
  only calls it when `status --sku` is passed explicitly.
- The printer drops to **low-power standby after ~30 s** and will not answer a
  status ping; sending an actual print job wakes it. The driver proceeds with
  the job when lock acquisition finds the printer in standby.
- If the USB device node is not user-accessible, add a udev rule granting the
  DYMO VID/PID (for example `MODE="0666"`), or run once as root to create the
  node with permissive mode.
- `blood test` validates the wire behavior without hardware; a real printer is
  only needed for the demo's `status` and `print` commands.
