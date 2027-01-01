---
name: dymo-labelwriter
description: Maintain, extend, test or debug the DYMO LabelWriter 550 Blood driver, web server, SQLite queue, label designer or Raspberry Pi cross-build in this repository. Use when editing driver/ or server/ Blood code, web/ frontend files, label geometry, LW5 wire framing, print jobs, USB/libusb behavior, or diagnosing printer/server failures.
---

# DYMO LabelWriter project skill

Read this before changing driver, server, persistence, protocol, or frontend behavior.
Keep the separation of concerns below; do not collapse layers to save lines.

## Architecture boundaries

| Layer | Files | Owns | Must not |
|---|---|---|---|
| Protocol | `driver/protocol.blood` | LW5 constants, frames, status/version/SKU decode, raster packing, `Error.message` | touch USB, DB, HTTP |
| Transport service | `driver/usb.blood`, `driver/usb_live.blood`, `driver/usb_shim.c` | `Usb` service, live libusb layer, scripted mock, `dymo.usb` logs | know label geometry or queues |
| Driver ops | `driver/driver.blood` | lock acquisition, standby retries, handshake, job sequencing | touch files/HTTP/DB |
| Media/raster | `driver/media.blood` | mm↔dots, PNG→LW5 raster (rotate 90° CW), dark threshold | depend on server code |
| Printer adapter | `server/printer.blood` | `Printer` service: live driver + mock, status view, print attempts, `dymo.printer` logs | touch DB/HTTP |
| Persistence/queue | `server/backend.blood` | SQLite schema, labels/jobs/printer_state, queue tick, legacy import, `dymo.db`/`dymo.queue` logs | own HTTP route IDs or UI |
| HTTP/API | `server/web.blood`, `server/observe.blood` | routes, JSON responses, static files, request logs | issue raw libusb calls |
| Entry point | `server/main.blood` | env/config, log sink, provide stack, startup errors | contain business logic |
| Frontend | `web/` | reusable DOM components, canvas renderer, QR encoder, queue/status UI | add npm/CDN dependencies |
| Demo | `demo/demo.blood` | small hardware smoke CLI (`blood run dymo.main -- status\|print`) | grow into the app |

## Commands

```sh
blood check
blood test            # all Blood tests
blood lint
blood build -o dymo-server
blood run dymo.web.main
DYMO_LOG_LEVEL=debug blood run dymo.web.main   # USB/printer debug events
blood run dymo.main -- status
for f in web/*.js; do node --check "$f" || exit 1; done
```

Env: `DYMO_PORT=8080`, `DYMO_DATA_DIR=data`, `DYMO_WEB_DIR=web`. Tests use `TempDir` and `sql.sqlite.Open`/`Memory`; never rely on the live `data/` directory.

## Invariants to preserve

- **LW5 wire format:** `ESC` frames; job head = `ESC s <job u32LE>`, `ESC i`, `ESC C <density>`, `ESC n <index u16LE>`, `ESC D 1 2 <width_lines u32LE> <head_dots u32LE> <data>`, `ESC G`; await `ESC A 0` + 32-byte status; footer `ESC E` (optional tear) + `ESC Q`. Status is 32 bytes (offsets in protocol tests), version 34, SKU 63 (magic 0xCAB6). Raster lines are `head_dots/8` bytes (84 for 672, 156 for 1248), MSB-first, dark = grayscale < 128, transparent composited on white. `ESC U` (SKU) is dangerous and off by default.
- **Label geometry:** `width_mm` is across the print head, 5–105 mm (56 mm / 672 dots max for 550/550 Turbo, 105 mm / 1248 dots for 5XL); `length_mm` is along feed, 10–200 mm. Dot size `floor(mm * (300/25.4))`; Blood `dymo.mm_to_px` and JS `mmToPx` must agree. Design PNG is `length_px × width_px` landscape; raster rotates 90° CW: feed line = design x, head dot = `media_w - 1 - design y`, media left edge at head dot 0. The chassis leading 6 mm (71 dots) is unprintable: JS/Blood `LEADING_DEADZONE_MM` must agree, `raster_from_png` drops those leading columns before emitting (so printed feed position matches physical label coordinates), the editor shades the strip, and templates are fitted inside the printable area. Server validates PNG dimensions against requested geometry; jobs persist geometry + PNG blob so reprints keep the original size.
- **Design JSON:** `{ version, name, width_mm, length_mm, elements }`. Elements: `text`, `rect`, `ellipse`, `line`, `image` (data URL), `qr` (`qrType` text/wifi/contact/email + fields/data + ecl). Server stores raw JSON as TEXT but extracts `name`, `width_mm`, `length_mm` for metadata. Old designs lack dimensions → default 27×87.
- **SQLite:** `data/dymo.db` tables `settings`, `labels`, `jobs`, `printer_state`. `labels` holds raw design TEXT; `jobs` holds PNG BLOB; `printer_state` is the last-known snapshot shown as cached when offline. Legacy JSON files (`labels.json`/`labels/*.json`, `jobs.json`/`jobs/*.png`) import once when `settings.legacy_json_imported` is absent. Schema changes must preserve existing rows and add a migration test.
- **Concurrency/queue:** one tick per 200 ms prints at most one copy synchronously; finished job history is pruned to the newest 200 terminal rows and `DELETE /api/jobs` clears finished history; exactly one printer handle at a time. Queue statuses: `queued`, `printing`, `printed`, `failed`, `canceled`; `copies_done` records durable per-copy progress. Offline `NoDevice`/`OpenFailed` keeps the job pending and retries; startup resets stale `printing` rows to `queued`; retry resumes remaining copies. Submit validates copies 1–50 and PNG geometry; cancel only queued; retry only failed/canceled; reprint copies PNG to a new queued job with `copies_done = 0`.
- **Exposure/auth:** default bind is loopback (`127.0.0.1`). `DYMO_BIND=any` exposes the LAN without requiring a token; when `DYMO_API_TOKEN` is set, all `/api/*` calls require `Authorization: Bearer <token>`. Mutating calls reject mismatched `Origin`, and API responses set `Cache-Control: no-store`. Never log the token. The browser prompts once and stores an optional token in `localStorage`.
- **Errors:** use typed errors with actionable messages: operation + actual vs expected (see `dymo.Error.message`, `BackendError`, `geometry_px`, `validate_label_png`). HTTP maps NotFound→404, BadRequest→422, Io→500; invalid JSON/base64/PNG gets 422 with reason. Never swallow a failure without a log or explicit fallback; migration failures log Warn and continue.
- **Logging:** structured via `std.Log` + `log.Stderr` (JSON lines, UTC RFC3339, fixed fields). Targets/fields: `dymo.server` (server_started: port/data_dir/web_dir), `dymo.http` (http_request: method/path/status/duration_ms), `dymo.queue` (job_queued/job_finished/...: job_id/status/copies/width_px/length_px/duration_ms/error), `dymo.printer` (printer_status, print_started/finished/failed), `dymo.usb` (usb_io: op/outcome/bytes/timeout_ms/duration_ms/error), `dymo.db` (database_error: op/error; legacy imports). Log once where failure is handled; never log bodies, secrets, or large payloads.

## Changing safely

- **Add/change LW5 opcode:** update `driver/protocol.blood` constant/encoder + `driver/protocol_tests.blood` byte assertions; add driver op + mock wire test in `driver/driver_tests.blood`; ensure `Error.message` names malformed/timeout cases.
- **Add API endpoint:** add helper + route ID in `server/web.blood` (update `method_name` only for HTTP methods), service op + SQLite layer in `server/backend.blood`, model with `@derive(std.Json)`; add loopback test in `server/web_tests.blood` using `Printer.Mock` + temp SQLite. Update README API table.
- **Add label element type:** extend JS `normalizeElement`, `drawElement`, `renderInspector`, `elementBounds`/hit/resize, layer label, and print export; no `innerHTML` — use `h()`/`fieldComponent()`/`button()`/`grid()` reusable DOM builders. Server treats JSON opaquely; if geometry/validation changes, update server + tests.
- **Add label preset/size:** update `MediaConfig` in `server/web.blood` and frontend default config fallback; respect `max_width_mm`/`max_length_mm` (105 mm for 5XL media) and `mmToPx` parity; test server rejection on out-of-range sizes.
- **Add schema column/table:** add `CREATE TABLE IF NOT EXISTS`/compatible ALTER path in `init_schema`, persist/read in `Backend.Live`, add legacy/import test, and update `README.md` persistence section.
- **UI test commands:** `for f in web/*.js; do node --check "$f" || exit 1; done` and `node --test web/*.test.mjs` (QR matrix reference vectors plus model/geometry/template/IO tests); headless Chromium/CDP for interaction checks.
- **Add log event:** use `server/observe.blood` helpers with fixed target/fields; keep `log_usb_event` in `driver/observe.blood`; document new target/fields here and in README. Use `std.Log.Null` in tests that don't assert logs.

## Debugging runbook

1. Reproduce without hardware: `blood test` (wiremock `Usb.Mock`, `Printer.Mock`, `TempDir` SQLite). Start server with `DYMO_DATA_DIR=$(mktemp -d) DYMO_LOG_LEVEL=debug`.
2. Hardware: `lsusb | grep 0922` should show `0922:0028/0029/002a`; `ls -l /dev/bus/usb/...` and udev rule `SUBSYSTEM=="usb", ATTR{idVendor}=="0922", MODE="0666"`. If absent, wake the printer with its power button (bright light) and check a data cable/port; standby disconnects USB.
3. Kernel bus evidence: `udevadm monitor --kernel --subsystem-match=usb` or `sudo dmesg -w` while replugging; no events = cable/port/printer hardware, not software.
4. Server logs (`DYMO_LOG_LEVEL=debug`): `dymo.http` request status, `dymo.queue` job transitions, `dymo.printer` probes/prints, `dymo.usb` raw transfer outcomes, `dymo.db` SQL errors. A `Timeout` read is normal during standby polling; `Disconnected`/`Stall`/`Io` show USB problems.
5. Print test: `blood run dymo.main -- status` then `-- print HELLO`; browser test via `curl`/Chromium, job/submit/preview APIs. Remember `ESC U` (`status --sku`) can hang USB until power cycle.

## Inspecting the UI with an agent

Two complementary approaches:

1. **Live visual/UI-drive skill:** load the installed `terminal-browser` skill (`~/.agents/skills/terminal-browser/SKILL.md`). It opens a real browser in a split terminal pane and exposes `terminal-browser action` commands to snapshot, click, fill, eval, and screenshot the running app at `http://127.0.0.1:8090` — best when a human wants to watch the agent drive the UI. Use a throwaway `DYMO_DATA_DIR` and avoid clicking Print unless real hardware output is intended.
2. **Headless Chromium + CDP (repeatable, no npm):** start `chromium --headless=new --no-sandbox --remote-debugging-port=9222 --user-data-dir=$(mktemp -d) http://127.0.0.1:8090/`, attach to `/json` with Node's built-in WebSocket, and `Runtime.evaluate` DOM assertions/click/input/`Page.captureScreenshot`; inject the API token with `Page.addScriptToEvaluateOnNewDocument` (`localStorage.setItem('dymoApiToken', ...)`) before navigation when auth is enabled. Capture `Runtime.exceptionThrown` and assert no console errors; test QR field types, payload preview, focus retention, dirty prompts, and sheet flow. Use `Emulation.setDeviceMetricsOverride` for responsive checks.

Static companion checks: `for f in web/*.js; do node --check "$f" || exit 1; done`, `curl -H "Authorization: Bearer $TOKEN" ...` for API edge cases, decode QR export with a scanner (`zbarimg`) when available.

## Testing expectations

- Protocol byte tests, mock wire tests, backend/SQLite tests (including legacy import), HTTP loopback tests, and media raster tests must stay green (`blood test`).
- Frontend: `for f in web/*.js; do node --check "$f" || exit 1; done`; exercise via headless Chromium/API when changing UI; verify no JS exceptions.
- Cross-build: `BLOOD_CPU=generic blood build --target linux-arm64 -o /tmp/dymo-server-arm64` with an aarch64 glibc+libusb sysroot; Pi Zero 2 W needs 64-bit OS and `BLOOD_CPU=generic`.
- Cleanup: remove temporary test data, binaries and probes before finishing; never commit `data/`, binaries, or credentials.

## Related skills

- `dymo-ui-qa` — headless Chromium/CDP UI checks and screenshot workflow.
- `dymo-label-design` — template/layout geometry, safe-margin and QR-density rules.
- `dymo-pi-deploy` — Raspberry Pi Zero 2 W cross-build/deploy/runbook.

## Agent interfaces

- `web/webmcp.js` registers structured browser-agent tools via `window.toolManager` (new shape) or `document/navigator.modelContext` (Chrome early preview). All tools call the shared `window.DymoStudio` service boundary so the visible UI stays in sync. Tools cover read/export (`get_editor_state`, `get_design`, `export_label`, `get_label_preview`, `list_media`, `get_job`, `wait_for_job`), editing (`add_element`, `add_elements`, `repeat_elements`, `distribute_elements`, `set_image`, `update_element`, `arrange_elements`, `history`), saved labels (`update_saved_label`, `rename_saved_label`), and print/queue actions.
- `web/openapi.json` is the HTTP API contract; `/docs` serves the self-contained API docs page. Add new API routes to both the spec/docs and `server/web_tests.blood`. See the `dymo-api-docs` skill for the full update checklist.
- Consequential tools use WebMCP annotations (`effectHint: consequential` / `consequentialHint`) and **never** open in-page `window.confirm()` dialogs; the host confirms from annotations. UI handlers keep their own confirmations, while `Studio`/`DymoWebMCP` paths pass `skipConfirm` or use direct service helpers. Read-only tools use `readOnlyHint` / `effectHint: none`.
