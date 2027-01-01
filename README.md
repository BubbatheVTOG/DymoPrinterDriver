<p align="center">
  <img src="docs/images/hero-banner.jpg" alt="DYMO LabelWriter label printing workspace illustration" width="100%">
</p>

<h1 align="center">DYMO LabelWriter 550</h1>

<p align="center">
  A cross-platform driver for the DYMO LabelWriter 550 / 550 Turbo / 5XL (LW5 raster protocol)
  written in <a href="https://github.com/anomalyco/blood">Blood</a>, with a local web server,
  SQLite-backed print queue, and a label designer for desktop, phone and tablet.
</p>

<p align="center">
  <img alt="Blood 0.0.29" src="https://img.shields.io/badge/Blood-0.0.29-4f46e5?style=flat-square">
  <img alt="Linux, macOS, Windows" src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-0f172a?style=flat-square">
  <img alt="Raspberry Pi Zero 2 W arm64 cross-build" src="https://img.shields.io/badge/Raspberry%20Pi%20Zero%202%20W-arm64%20cross--build-0f9f6e-0f172a?style=flat-square">
  <img alt="Web UI without a build step" src="https://img.shields.io/badge/web%20UI-no%20build%20step-4f46e5?style=flat-square">
</p>

## Highlights

- **One small stack** — Blood driver, HTTP server, SQLite queue and static browser app. The device needs no Node toolchain.
- **Design labels in the browser** — 300 DPI canvas, text, shapes, lines, images, offline QR codes, layers, inspector, saved labels, print queue and printer dashboard.
- **Powerful editing tools** — multi-select and grouping, rotation, snapping with guides, millimeter rulers, safe-area overlay, layer hide/lock, context menu, clipboard copy/paste, autosave and JSON/PNG export/import.
- **22 starter templates** — address, shipping, Wi-Fi, inventory, pantry, inspection, visitor, moving, warning and more, plus a generated calibration test label.
- **Works on phones and tablets** — responsive touch layout with bottom navigation and slide-up panels, while desktop keeps the three-column workspace.
- **Runs on a Raspberry Pi Zero 2 W** — cross-compiles from x86_64 (or newer arm64) to Linux arm64 with `BLOOD_CPU=generic`; see [Raspberry Pi Zero 2 W](#raspberry-pi-zero-2-w-and-other-targets).
- **Reliable printing** — jobs are persisted, resumed after restart, and retried automatically when the printer comes back; the queue prints at most one copy per 200 ms tick.
- **Built to debug** — structured JSONL I/O logs, typed errors with operation context, and a scripted mock `Usb` transport for deterministic tests.

## Web UI

<p align="center">
  <img src="docs/images/ui-desktop.png" alt="DYMO Studio desktop label designer with canvas, inspector, layers, saved labels and print queue" width="100%">
</p>
<p align="center"><sub>Desktop workspace: label canvas with rulers and safe margins, templates, palette, saved labels, inspector, layers and printer status.</sub></p>

The same app switches to a touch layout at or below 1024 px:

<p align="center">
  <img src="docs/images/ui-mobile.png" alt="DYMO Studio mobile label designer" width="220">
  <img src="docs/images/ui-mobile-edit.png" alt="DYMO Studio mobile inspector sheet" width="220">
  <img src="docs/images/ui-mobile-printer.png" alt="DYMO Studio mobile printer status sheet" width="220">
</p>
<p align="center"><sub>Phone/tablet layout: compact touch editor, collapsible tools/inspector sheet and printer dashboard.</sub></p>

## Template gallery

<p align="center">
  <img src="docs/images/template-gallery.png" alt="Gallery of built-in DYMO Studio label templates including address, shipping, Wi-Fi, inventory, inspection, moving and warning labels" width="100%">
</p>
<p align="center"><sub>A sample of the built-in templates, rendered from the app's actual 300 DPI PNG exports.</sub></p>

## Agent integration

- **WebMCP** — in a WebMCP-capable browser the page registers structured editor tools through
  the current `window.toolManager` shape or the Chrome early-preview
  `document.modelContext` / `navigator.modelContext` shape. A page without native support
  degrades cleanly and still exposes the same API as `window.DymoStudio` and
  `window.DymoWebMCP.invoke`.
  Tools cover the full editor workflow:
  - **Read/inspect:** `get_editor_state` (includes undo/redo availability), `get_design`,
    `get_label_preview` (current, saved label id or arbitrary design), `export_label`
    (print-ready PNG at full resolution or design JSON), `list_templates`, `list_media`
    (presets, SKU media, printable dimensions and template compatibility),
    `list_saved_labels`, `get_saved_label`, `get_printer_status` (optional live refresh),
    `list_jobs`, `get_job`, `wait_for_job`.
  - **Design/edit:** `set_design`, `set_label_properties`, `set_media_lock`, `add_element`,
    `add_elements` (batch with one undo step), `repeat_elements` (nx × ny grid tiling),
    `distribute_elements` (equal spacing or fixed gap), `set_image` (URL/base64 with
    contain/cover/fill), `update_element`, `remove_elements`, `select_elements`,
    `arrange_elements` (duplicate, align, group/ungroup, rotate, bring front/send back),
    `history` (undo/redo), `apply_template`.
  - **Persistence/print/queue:** `save_label`, `update_saved_label`, `rename_saved_label`,
    `load_label`, `delete_label`, `new_label`, `print_label` (current/saved/test),
    `manage_job` (cancel/retry/reprint/delete), `clear_finished_jobs`, `set_view`.
  Each tool has an explicit JSON Schema and read-only, modifies or consequential safety
  annotations. Consequential tools rely on the host's confirmation via those annotations and
  do not open in-page `window.confirm()` dialogs, so headless/batch agents work reliably.
  All tools call the shared `window.DymoStudio` service boundary so agent actions stay
  synchronized with the visible UI, validation, undo history and autosave. The tool surface is
  progressive enhancement: Chromium-based browsers currently gate WebMCP behind an origin
  trial/flag (Chrome 146+ with `#enable-webmcp-testing` for local development);
  `window.DymoStudio` and `window.DymoWebMCP.invoke(name, args)` work in any modern browser.
- **HTTP API / OpenAPI** — while the server is running, open
  `http://localhost:8080/docs` for the self-contained API reference or
  `http://localhost:8080/openapi.json` (also `/api/openapi.json`) for the raw OpenAPI 3.1
  document. The spec documents every label, job, printer and config endpoint with schemas,
  examples, optional bearer auth, and 400/401/403/404/422/500 error responses. Direct HTTP
  agents must provide a matching `png_base64` render for `POST /api/jobs`; the browser/WebMCP
  path provides `get_label_preview` and PNG export without needing a server-side renderer.


## Hardware

<p align="center">
  <img src="docs/images/printer-desk.jpg" alt="DYMO LabelWriter 550 printing labels on a desk" width="760">
</p>
<p align="center"><sub>DYMO LabelWriter 550 on the desk, driven by the Blood server and web queue.</sub></p>

## Architecture

<p align="center">
  <img src="docs/images/architecture.svg" alt="Architecture diagram: browser UI to Blood HTTP server and SQLite queue, then LW5 driver, libusb and DYMO LabelWriter" width="100%">
</p>

The driver is split into a pure protocol layer, stateful driver operations over
the `Usb` service, and a live libusb transport. Tests replace `Usb` with a
scripted mock that records every write and replays read outcomes, asserting the
exact LW5 frames over the wire.

The server uses Blood's `pkg/http`, `pkg/sql.sqlite` (pure-Blood SQLite),
`pkg/image` and the driver. It binds `127.0.0.1:8080` by default and serves the
static web app and JSON API. Set `DYMO_BIND=any` to expose it on the LAN. A
bearer token is optional: when `DYMO_API_TOKEN` is set, `/api/*` calls need
`Authorization: Bearer <token>` (the browser app prompts once and stores the
token locally). State-changing requests with a cross-origin `Origin` header are
rejected with 403, and API responses send `Cache-Control: no-store`.

<details>
<summary><strong>Project layout</strong></summary>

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
│   ├── ui.js              # reusable DOM builders + formatters
│   ├── api.js             # JSON API client + optional auth token
│   ├── draft.js           # local autosave draft persistence
│   ├── model.js           # pure design model + element normalization
│   ├── geometry.js        # rotation, bounds, snapping, alignment helpers
│   ├── templates.js       # 22 starter templates + calibration pattern
│   ├── io.js              # JSON/PNG export and file import helpers
│   ├── rulers.js          # millimeter ruler canvas renderers
│   ├── view.js            # zoom/pinch math and touch selection metrics
│   ├── webmcp.js          # WebMCP agent tools + service adapter
│   ├── openapi.json       # OpenAPI 3.1 spec for the HTTP API
│   ├── api-docs.html      # self-contained API docs page
│   ├── qr.js              # offline QR encoder (byte mode, v1-10, ECC L/M/Q/H)
│   └── *.test.mjs         # QR, model, geometry, template and IO tests
├── docs/images/           # README screenshots, gallery and graphics
├── scripts/               # check.sh + headless ui-smoke.mjs
├── .agents/skills/        # project workflow skills for maintainers/agents
├── demo/                  # small hardware demo CLI (dymo.main)
└── package.lock
```

</details>

## Quick start

### Requirements

- Blood `0.0.29` on `PATH`
- Clang 16+
- `libusb-1.0` headers and library (`libusb-1.0-0-dev` on Debian/Ubuntu/
  Raspberry Pi OS, `libusb` on Arch, `brew install libusb` on macOS)
- A DYMO 5-series printer reachable through libusb (`0922:0028`, `0922:0029`,
  or `0922:002a`), with permissions for its `/dev/bus/usb/*` node on Linux
- A modern browser; no Node/npm build step is needed

### Build and run

```sh
./scripts/check.sh          # Blood check/test + JS syntax + unit tests
./scripts/check.sh --ui     # also run headless Chromium UI smoke
blood build -o dymo-server

./dymo-server
# open http://localhost:8080
```

Or run the checks directly:

```sh
blood check
blood test
for f in web/*.js; do node --check "$f" || exit 1; done
node --test web/*.test.mjs
```

Or directly through the Blood runner:

```sh
blood run dymo.web.main
```

Cross-compile for a Raspberry Pi Zero 2 W (64-bit OS) from x86_64 or newer arm64:

```sh
BLOOD_CPU=generic blood build --target linux-arm64 -o dymo-server-arm64
```

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `DYMO_PORT` | `8080` | HTTP listen port |
| `DYMO_DATA_DIR` | `data` | SQLite database directory (`dymo.db`) |
| `DYMO_WEB_DIR` | `web` | Static web app directory |
| `DYMO_LOG_LEVEL` | `info` | Set to `debug` for USB/printer probe and successful I/O logs |
| `DYMO_BIND` | `127.0.0.1` | Listen interface: `127.0.0.1`/`localhost` (default) or `any`/`0.0.0.0` (LAN) |
| `DYMO_API_TOKEN` | empty | Optional bearer token for `/api/*` when set; not required for LAN binding |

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
  size/alignment/wrap width, shape stroke/fill/radius, rotation, geometry, and
  QR content (Wi-Fi password can be revealed). Zoom controls (Fit/100/150/200,
  custom percentages, pinch and −/+ buttons), clean **Print preview** mode, and
  live ruler/drag readouts. Unsaved
  changes prompt before New/Load/unload; invalid
  QR or images or text extending outside the label block printing with a clear
  message.
- **Editing tools** — multi-select with Shift/Ctrl-click or Shift-drag marquee;
  group/ungroup (`Ctrl+G` / `Ctrl+Shift+G`); align selection; rotate 90° or enter
  an angle; snap moves to label edges, safe margins, center and other elements
  with visible guides; millimeter rulers; safe-area margin overlay; layer
  hide/lock controls; right-click/touch context menu; clipboard copy/cut/paste
  (`Ctrl+C` / `Ctrl+X` / `Ctrl+V`); select all (`Ctrl+A`).
- **Starter templates** — 22 layouts plus the calibration pattern, covering
  mailing (address, return address, mailing, 5XL shipping), home (pantry, use-by,
  garden, gift, moving), office (asset, bin, shelf, binder, inspection, library),
  events (Wi-Fi, visitor, name badge), retail (price), and safety/warning use
  cases. The picker is a thumbnail gallery listing templates compatible with
  the current/printer media first, then `---`, then other sizes; compatible
  templates are fitted to the current label size when applied. See the
  [template gallery](#template-gallery).
- **Design files and drafts** — export/import label JSON, export a 300 DPI PNG,
  and autosave unsaved work to browser storage with recovery after reload.
- **Print calibration** — the Printer tab can queue a generated calibration
  test label using the current label dimensions without replacing the design.
- **QR payload builder** — turns messages into scannable QR content: Text/URL,
  Wi-Fi join string (`WIFI:`), Contact vCard, or Email (`mailto:`). Choose error
  correction L/M/Q/H. Encoding happens offline in `web/qr.js`.
- **Label sizes** — presets plus custom width (across the print head, 5–105 mm;
  56 mm max on the 672-dot 550/550 Turbo, 105 mm on the 1248-dot 5XL) and
  length (10–200 mm) in 0.1 mm steps. Includes a 5XL shipping preset. When the
  printer reports a known media SKU (for example `30252` → 89 × 28 mm address
  labels), the label size locks to that media by default; use **Unlock size** to
  override deliberately. Without printer media the fallback is 87×27 mm
  (1027×318 px at 300 DPI). The browser exports the exact label PNG and the
  server validates its dimensions against the job geometry.
- **Saved labels** — save, reopen, delete, and quick-print saved designs.
- **Print queue** — submit current design with 1–50 copies; monitor queued/
  printing/printed/failed/canceled jobs with previews and per-copy progress bars;
  cancel queued jobs, retry failed/canceled jobs (resuming only unprinted
  copies), reprint completed jobs, delete history entries. Each 200 ms tick
  prints at most one copy so HTTP stays responsive; offline printers leave jobs
  pending and resume automatically when the printer returns, and restart
  recovery resumes interrupted jobs from their persisted `copies_done`.
- **Printer dashboard** — live state, product, head dots, media SKU, labels
  remaining with a roll gauge, print status, density, bay status and head voltage. When the
  printer is offline or asleep, the last known state from SQLite is shown with
  a cached badge.
- **Phone and tablet layout** — at or below 1024 px the editor switches to a
  touch workspace with a bottom navigation bar, collapsible slide-up sheets,
  larger screen-space selection handles, a compact toolbar with secondary tools
  in the Edit sheet, tap-to-place from the palette (tap Image, then tap the
  label to pick from Photos/Files), on-screen nudge controls, two-finger pinch
  zoom plus −/+ buttons, long-press context menu, clipboard image paste on
  keyboard/desktop, larger touch targets and drag-to-pan canvas scrolling.
  Desktop keeps the three-column layout.

## Logging and diagnostics

Structured JSONL logs go to stderr via Blood's `log.Stderr` sink (`std.Log`). Default
level is `info`; `DYMO_LOG_LEVEL=debug` adds USB transfer and printer probe events.

| Target | Events / fields |
|---|---|
| `dymo.server` | `server_started`: port, data_dir, web_dir; `lan_without_auth` warning when LAN binding has no token |
| `dymo.http` | `http_request`: method, path, status, duration_ms |
| `dymo.queue` | `job_queued`, `job_finished`, `job_canceled`, `job_requeued`, `job_reprinted`: job_id, status, copies, width_px, length_px, duration_ms, error |
| `dymo.printer` | `printer_status`: connected, responsive, print_status, duration_ms, error; `print_started`/`print_finished`/`print_failed`: copies, width_px, length_px, duration_ms, error |
| `dymo.usb` | `usb_io`: op, outcome, bytes, timeout_ms, duration_ms, error; `clear_halt` |
| `dymo.db` | `database_error`: op, error; legacy import events with count/error |

Errors are typed and carry context (operation, actual vs expected): driver
`Error.message`, `BackendError` HTTP mapping, geometry/PNG validation messages,
and JSON/base64 parse errors with byte offset. Maintainer workflows live in
`.agents/skills/`: `dymo-labelwriter` (architecture and debugging),
`dymo-ui-qa` (headless Chromium/CDP checks), `dymo-label-design` (template
geometry and QR rules), `dymo-api-docs` (OpenAPI/API/WebMCP contract updates),
and `dymo-pi-deploy` (Raspberry Pi Zero 2 W cross-build and deployment),
alongside root `AGENTS.md`.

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
The LW 550 chassis parks the print head past the leading edge: the first 6 mm
(71 dots) of the feed is unprintable. The editor shades that strip, templates
are fitted inside the printable area, print export/preview clips it, and the
driver drops those raster lines so printed feed coordinates match design
coordinates.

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

## Raspberry Pi Zero 2 W and other targets

| Target | Status | Notes |
|---|---|---|
| Linux x86_64 | supported | default build host |
| Linux arm64 (Raspberry Pi Zero 2 W) | cross-built | requires 64-bit Raspberry Pi OS (aarch64) |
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
