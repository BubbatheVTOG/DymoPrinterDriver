---
name: dymo-ui-qa
description: Verify DYMO Studio web UI changes with headless Chromium/CDP, a mock API, touch/mobile emulation, template/export checks and screenshot capture. Use when changing web/ editor behavior, mobile sheets, canvas interaction, templates, autosave, import/export, or before committing frontend work.
---

# DYMO Studio UI QA

Use this workflow when changing `web/` (editor, canvas interactions, templates,
mobile shell, autosave, import/export, queue or printer panels).

## Fast checks first

```sh
./scripts/check.sh
./scripts/check.sh --ui   # headless Chromium smoke (uses scripts/ui-smoke.mjs)
```

Or directly:

```sh
for f in web/*.js; do node --check "$f" || exit 1; done
node --test web/*.test.mjs
node scripts/ui-smoke.mjs
```

`node --check web/*.js` only checks the first file; always loop.

If `server/` or `driver/` changed, also run:

```sh
blood check
blood test
```

## Headless Chromium + CDP

The repo has no npm requirement. Use Node's built-in `WebSocket` and Chromium's
DevTools Protocol:

```sh
CHROME_DATA=$(mktemp -d)
chromium --headless=new --no-sandbox --disable-gpu \
  --remote-debugging-port=9333 --user-data-dir="$CHROME_DATA" \
  http://127.0.0.1:8099/ &
# connect to http://127.0.0.1:9333/json, pick the page target, open WebSocket
```

Useful CDP calls:

- `Runtime.enable` + collect `Runtime.exceptionThrown` / `Runtime.consoleAPICalled`
  — assert the error list is empty.
- `Page.enable` + auto-accept or dismiss `Page.javascriptDialogOpening` so dirty
  discard confirmations don't hang the run.
- `Emulation.setDeviceMetricsOverride` for desktop (`1440×900`, `1280×850`) and
  mobile (`390×844`); enable touch with `Emulation.setTouchEmulationEnabled`.
- `Input.dispatchMouseEvent` / `Input.dispatchTouchEvent` for drags, right-click
  context menus and long-press.
- `Page.captureScreenshot` into `docs/images/` when README screenshots need a
  refresh.

Prefer a throwaway mock server on port `8099` that serves `web/` and stubs
`/api/config`, `/api/labels`, `/api/jobs`, `/api/printer/status` and `POST
/api/jobs`. Use the real server (`:8090`) only when the test does not mutate
saved labels/jobs or print. Never send a real Print unless the user asked.

## Required flow checks

Desktop and mobile:

- No horizontal document overflow (`scrollWidth <= innerWidth`); canvas fits the
  scroll area with rulers; mobile sheets remain scrollable and focus/inert state
  returns correctly on close.
- Templates: apply each picker entry and run **Export PNG**; assert no toast
  error. `web/editor.test.mjs` also checks bounds, QR collisions and QR density.
- Autosave: edit design or label name, wait >350 ms, reload, assert draft restored
  and dirty indicator visible (`Save •` on mobile).
- Selection: Shift/Ctrl-click, Shift-drag marquee, Multi toggle on mobile,
  group/ungroup, rotate 90°, align, duplicate/delete, arrow nudge, mobile
  nudge pad, tap-to-place palette flow, pinch/zoom buttons and large touch
  selection handles.
- Snapping/rulers/safe area: toggles update `aria-pressed`; move a selected item
  near an edge/other element and confirm it snaps and guides draw.
- Layers: hide/show and lock/unlock; keyboard focus on the toggled button survives
  re-render; hidden elements do not export/print.
- Context menu: right-click, keyboard (`Shift+F10`/menu key), touch long-press;
  arrow keys roving focus; Delete while menu focused must not delete elements;
  Escape closes and returns focus to canvas.
- Export/import: JSON export/import round-trip through the hidden file input using
  a `File`/`DataTransfer` in the page; PNG export shows success toast.
- Print test: click `#btn-print-test` against the **mock** and assert a POST to
  `/api/jobs` with name `Calibration Test`, without replacing the current design.

## Pitfalls

- Browser localStorage drafts persist across reloads in the same profile; use a
  fresh `--user-data-dir` or clear `dymoStudioDraftV1` between runs.
- Confirm dialogs block CDP evaluation until handled.
- Mobile topbar + wrapped toolbar are tall; canvas still must fit or scroll
  correctly at `390×844`.
- Check both default fonts and Linux/DejaVu metrics when validating templates;
  text width depends on the actual `sans-serif` resolution.
- Clean up temp mock servers, Chromium profiles and scripts before finishing.

## Related

- `dymo-label-design` — template layout rules and QR density checks.
- `dymo-labelwriter` — repo architecture, server/driver invariants and commands.
