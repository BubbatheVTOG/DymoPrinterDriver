# DYMO LabelWriter 550 — Blood driver, web server and label designer

A cross-platform driver for the DYMO LabelWriter 550 / 550 Turbo / 5XL (LW5
raster protocol) written in [Blood](https://github.com/anomalyco/blood), plus a
local web server and browser app for designing labels, printing them, and
monitoring the printer and print queue.

## Layout

```
.
├── package.blood          # Blood manifest: deps, grants, libusb FFI links
├── driver/                # reusable driver
│   ├── protocol.blood     # LW5 codecs: status/version/SKU, job frames, raster packing
│   ├── driver.blood       # lock acquisition, status handshake, print sequencing
│   ├── usb.blood          # Usb service boundary + scripted mock transport
│   ├── usb_live.blood     # libusb transport layer (Usb.Live)
│   ├── usb_shim.c         # narrow portable libusb-1.0 C binding
│   └── media.blood        # label geometry (mm -> dots), PNG -> LW5 raster conversion
├── server/
│   ├── printer.blood      # Printer service: live driver adapter + mock
│   ├── backend.blood      # SQLite labels/jobs/printer state, queue, legacy JSON import
│   ├── web.blood          # HTTP API + static file serving (pkg/http)
│   ├── main.blood         # server entry point (dymo.web.main)
│   └── *_tests.blood      # persistence, queue, API tests
├── web/                   # browser label designer (no build step)
│   ├── index.html, style.css, app.js
│   └── qr.js              # offline QR encoder (byte mode, v1-10, ECC L/M/Q/H)
├── demo/                  # small hardware demo CLI (dymo.main)
└── package.lock
```

The driver is split into a pure protocol layer, stateful driver operations over
the `Usb` service, and a live libusb transport. Tests replace `Usb` with a
scripted mock that records every write and replays read outcomes, asserting the
exact LW5 frames over the wire.

The server uses Blood's `pkg/http`, `pkg/sql.sqlite` (pure-Blood SQLite),
`pkg/image` and the driver. It binds `127.0.0.1:8080` by default and serves the
static web app and JSON API. Exposing it on the LAN requires both
`DYMO_BIND=any` and a non-empty `DYMO_API_TOKEN`; API calls then need
`Authorization: Bearer <token>` (the browser app prompts once and stores the
token locally). State-changing requests with a cross-origin `Origin` header are
rejected with 403, and API responses send `Cache-Control: no-store`.

## Requirements

- Blood `0.0.29` on `PATH`
- Clang 16+
- `libusb-1.0` headers and library (`libusb-1.0-0-dev` on Debian/Ubuntu/
  Raspberry Pi OS, `libusb` on Arch, `brew install libusb` on macOS)
- A DYMO 5-series printer reachable through libusb (`0922:0028`, `0922:0029`,
  or `0922:002a`), with permissions for its `/dev/bus/usb/*` node on Linux
- A modern browser; no Node/npm build step is needed

## Build and run

```sh
blood check
blood test
node --test web/qr.test.mjs
blood build -o dymo-server

./dymo-server
# open http://localhost:8080
```

Or directly through the Blood runner:

```sh
blood run dymo.web.main
```

Environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `DYMO_PORT` | `8080` | HTTP listen port |
| `DYMO_DATA_DIR` | `data` | SQLite database directory (`dymo.db`) |
| `DYMO_WEB_DIR` | `web` | Static web app directory |
| `DYMO_LOG_LEVEL` | `info` | Set to `debug` for USB/printer probe and successful I/O logs |
| `DYMO_BIND` | `127.0.0.1` | Listen interface: `127.0.0.1`/`localhost` (default) or `any`/`0.0.0.0` (LAN, requires token) |
| `DYMO_API_TOKEN` | empty | Bearer token required for `/api/*` when set; mandatory when binding non-loopback |

### Driver demo CLI

```sh
blood run dymo.main -- status
blood run dymo.main -- status --sku   # explicit ESC U query; can hang the printer
blood run dymo.main -- print "HELLO"
```

## Web app

- **Label designer** — 300 DPI canvas in the natural label orientation. Drag
  elements from the palette (or click to add): text, rectangle, ellipse, line,
  image, QR code. Move by dragging; resize with 8 handles (line elements have
  endpoint handles); duplicate, delete, reorder layers, undo/redo (`Ctrl+Z`,
  `Ctrl+Shift+Z`/`Ctrl+Y`), arrow-key nudge, `Ctrl+D` duplicate, `Ctrl+S` save.
  Drop image files directly onto the canvas. Properties panel edits text/font/
  size/alignment/wrap width, shape stroke/fill/radius, geometry, and QR content
  (Wi-Fi password can be revealed). Zoom selector (Fit/100/150/200%) with
  scrollable canvas. Unsaved changes prompt before New/Load/unload; invalid QR
  or images or text extending outside the label block printing with a clear
  message.
- **QR payload builder** — turns messages into scannable QR content: Text/URL,
  Wi-Fi join string (`WIFI:`), Contact vCard, or Email (`mailto:`). Choose error
  correction L/M/Q/H. Encoding happens offline in `web/qr.js`.
- **Label sizes** — presets plus custom width (across the print head, 5–105 mm;
  56 mm max on the 672-dot 550/550 Turbo, 105 mm on the 1248-dot 5XL) and
  length (10–200 mm) in 0.1 mm steps. Includes a 5XL shipping preset. Default is the 87×27 mm label
  (1027×318 px at 300 DPI). The browser exports the exact label PNG and the
  server validates its dimensions against the job geometry.
- **Saved labels** — save, reopen, delete, and quick-print saved designs.
- **Print queue** — submit current design with 1–50 copies; monitor queued/
  printing/printed/failed/canceled jobs with previews and per-copy progress;
  cancel queued jobs, retry failed/canceled jobs (resuming only unprinted
  copies), reprint completed jobs, delete history entries. Each 200 ms tick
  prints at most one copy so HTTP stays responsive; offline printers leave jobs
  pending and resume automatically when the printer returns, and restart
  recovery resumes interrupted jobs from their persisted `copies_done`.
- **Printer dashboard** — live state, product, head dots, media SKU, labels
  remaining, print status, density, bay status and head voltage. When the
  printer is offline or asleep, the last known state from SQLite is shown with
  a cached badge.

## Logging and diagnostics

Structured JSONL logs go to stderr via Blood's `log.Stderr` sink (`std.Log`). Default
level is `info`; `DYMO_LOG_LEVEL=debug` adds USB transfer and printer probe events.

| Target | Events / fields |
|---|---|
| `dymo.server` | `server_started`: port, data_dir, web_dir |
| `dymo.http` | `http_request`: method, path, status, duration_ms |
| `dymo.queue` | `job_queued`, `job_finished`, `job_canceled`, `job_requeued`, `job_reprinted`: job_id, status, copies, width_px, length_px, duration_ms, error |
| `dymo.printer` | `printer_status`: connected, responsive, print_status, duration_ms, error; `print_started`/`print_finished`/`print_failed`: copies, width_px, length_px, duration_ms, error |
| `dymo.usb` | `usb_io`: op, outcome, bytes, timeout_ms, duration_ms, error; `clear_halt` |
| `dymo.db` | `database_error`: op, error; legacy import events with count/error |

Errors are typed and carry context (operation, actual vs expected): driver
`Error.message`, `BackendError` HTTP mapping, geometry/PNG validation messages,
and JSON/base64 parse errors with byte offset. The repo includes a project skill at
`.agents/skills/dymo-labelwriter/SKILL.md` and root `AGENTS.md` for maintainers.

## Persistence

SQLite (`sql.sqlite`) stores state in `data/dymo.db`:

- `labels` — name, dimensions, raw design JSON, updated timestamp.
- `jobs` — requests, status/error, timestamps, geometry, `copies_done` progress,
  PNG blob for preview and reprint. Finished history is pruned to the newest
  200 terminal jobs; `DELETE /api/jobs` clears finished history explicitly.
- `printer_state` — latest printer status snapshot, updated whenever a status
  query or print job runs.
- `settings` — migration bookkeeping.

Existing JSON-file state from earlier builds (`data/labels.json`,
`data/labels/*.json`, `data/jobs.json`, `data/jobs/*.png`) is imported once
into SQLite on first startup and is never deleted.

## HTTP API

| Method & path | Purpose |
|---|---|
| `GET /api/config` | presets and size limits |
| `GET /api/printer/status` | live printer status (cached fallback) |
| `GET /api/labels` | saved label metadata, newest first |
| `POST /api/labels` | create label from design JSON |
| `GET/PUT/DELETE /api/labels/{id}` | load / update / delete design |
| `GET /api/jobs` | job history, newest first |
| `POST /api/jobs` | queue a PNG print job (`png_base64`, geometry, copies) |
| `DELETE /api/jobs` | clear finished/failed/canceled job history |
| `GET/DELETE /api/jobs/{id}` | inspect / remove job |
| `GET /api/jobs/{id}/preview.png` | job PNG |
| `POST /api/jobs/{id}/cancel` | cancel a queued job |
| `POST /api/jobs/{id}/retry` | requeue failed/canceled job |
| `POST /api/jobs/{id}/reprint` | queue a new copy of any job |

The server processes at most one queued job per tick (200 ms) synchronously,
which matches the single physical printer. Full API errors use JSON
`{"code":"error","message":"..."}`.

## Label geometry and protocol

Default media is the 87 × 27 mm printable area of an address label: 27 mm
across the 57 mm print head (318 dots at 300 DPI) and 87 mm along the feed
(1027 dots). Media width is placed at head dot 0; the design canvas is
`length_px × width_px`, rotated 90° clockwise into the printer's raster layout.

- Job: `ESC s <job id u32LE>` … `ESC n <index u16LE>` `ESC D <bpp=1> <align=2>
  <width u32LE=feed lines> <width u32LE=head dots>` <print data> `ESC G`
  → handshake `ESC A <lock>` read 32 B → `ESC E` + `ESC Q`.
- Print data: 84 bytes per line for 672-dot heads (156 for 5XL), MSB-first,
  dot 0 = left edge of head; dark = grayscale below 128 (transparent composites
  white). Multi-byte ints are LE.
- Status reply: 32 bytes; byte 0 0..3 = lock held by us, 5 = another host.

## Safety and pitfalls

- **Never send `ESC U` (NFC/SKU query) by default.** It can hang the printer's
  USB until a physical power cycle. The driver exposes `get_sku()`; only the
  demo's explicit `status --sku` calls it.
- The printer enters low-power standby; sending a print job wakes it. The
  driver proceeds with the job when lock acquisition finds it asleep.
- On Linux grant USB access with `/etc/udev/rules.d/91-dymo.rules`:
  `SUBSYSTEM=="usb", ATTR{idVendor}=="0922", MODE="0666"` then reload/replug.
- If the printer is off/deep standby it may disappear from USB entirely; wake
  it with its power button before starting.

## Target platforms and Raspberry Pi Zero 2 W

| Target | Status | Notes |
|---|---|---|
| Linux x86_64 | supported | default build host |
| Linux arm64 (Pi Zero 2 W) | cross-built | requires 64-bit Raspberry Pi OS (aarch64) |
| macOS arm64/x64 | libusb backend supported | Homebrew libusb; macOS 15+ |
| Windows x64 | experimental | libusb WinUSB driver + import lib |

Blood has no 32-bit ARM target, so a Pi Zero 2 W must run a **64-bit** OS. Its
Cortex-A53 is ARMv8.0-A (no LSE atomics/dot-product), while Blood's released
arm64 toolchain/default target uses ARMv8.2-A. Build on x86_64/newer arm64 with:

```sh
BLOOD_CPU=generic blood build --target linux-arm64 -o dymo-server-arm64
```

Use an aarch64 sysroot containing glibc and `libusb-1.0` (or build inside a
64-bit Raspberry Pi OS chroot/QEMU). If Clang cannot find the sysroot, set
`BLOOD_CC` to a `clang` wrapper passing `--target=aarch64-linux-gnu
--sysroot=<dir>` (see Blood `docs/targets.md`). Copy `dymo-server-arm64` and the
`web/` directory to the Pi; install `libusb-1.0-0`, create `data/` or set
`DYMO_DATA_DIR`, and run the server. `BLOOD_CPU=generic` also applies to native
builds on older CPUs (`blood build -o dymo-server`).

The web frontend is plain HTML/CSS/JS so the Pi needs no Node toolchain. Blood's
`pkg/ui.web` browser host was evaluated but is a vector/text-only Wasm scene
without image upload or network bridges; the label canvas needs freeform text,
images and QR plus HTTP APIs, so the browser app is hand-written while the
server and driver use Blood packages.
