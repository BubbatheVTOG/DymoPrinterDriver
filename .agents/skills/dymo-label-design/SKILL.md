---
name: dymo-label-design
description: Design and validate LabelWriter label templates and layout changes: label geometry, safe margins, real text measurement, QR module density and overlap checks. Use when adding or editing web/templates.js, label layout, calibration patterns or print previews.
---

# DYMO label design

Apply these rules when editing `web/templates.js`, label presets or layout math.

## Geometry

- `width_mm` is across the print head; `length_mm` is along the feed.
- Design canvas is `length_px × width_px`; `mmToPx(mm) = floor(mm * 300 / 25.4)`.
- Bounds: width 5–105 mm (56 mm for 672-dot 550/550 Turbo, 105 mm for 5XL),
  length 10–200 mm. `web/model.js`, `server/web.blood` and Blood media math must
  agree.
- Safe margin in `web/model.js` is 2 mm capped at 15% of the short edge
  (`mmToPx(safeMarginMm(design))`). Templates should keep critical ink inside
  it; borders outside the safe band visibly intersect the editor overlay.
- 12 mm labels have ~21 px safe inset vertically; keep compact content around
  y 20–120 px. 56×32 labels use ~23 px; 89×28 use ~23 px.

## Text layout

- Canvas text bounds height is `1.18 × fontSize` per line; multi-line support
  uses `wrapWidth` (0 = single line).
- Do not rely only on a character-count estimate (`fitFont`) — actual browser
  `sans-serif` metrics differ (DejaVu is wider than Arial). Use `fitFont` as a
  guard for long lines and verify with real `measureText`/export.
- Drawing order matters: `drawQRCode` paints an opaque white rectangle over its
  box **after** earlier text. Any text box overlapping a QR rectangle can be
  clipped. Keep `textRightEdge <= qr.x - 8` (ideally ≥24 px) whenever vertical
  ranges overlap.
- Keep long text lines inside label bounds; `validateDesignForPrint` rejects
  off-label text at export/print time.
- Thermal output is black/white only; no color distinction.

## QR rules

- Offline encoder: byte mode, versions 1–10, ECC L/M/Q/H (`web/qr.js`).
- Total modules = `enc.size + 8` quiet modules. Module print size:
  `floor(min(w,h) / (enc.size + 8))`.
- Require **≥ 4 px/module** (~0.34 mm) for scanning; prefer 5–6 px headroom.
  Longer payloads can bump QR versions and silently drop density.
- Keep QR boxes clear of rules, borders and text; white backing covers what is
  under it. Moving/5XL QR boxes must stay inside border inner edges.

## Template authoring checklist

1. Choose a supported preset/custom size within limits; the picker name suffix
   must be `L × W mm` (length first). Compatible templates should fit onto a
   printer-locked media size via `DymoModel.fitDesignToSize` (centered, uniform
   scale) rather than changing the printer label size.
2. Use shared helpers in `web/templates.js`: `text`, `rect`, `line`, `qr`,
   `finish`; unique `t-*` ids; call `fitFont` for long single-line strings.
3. Keep borders at safe inset (e.g. 56×32 border `24,24,613,329`; 89×28 border
   `24,24,1003,282`) unless deliberately full-bleed.
4. Check text fit and QR density with `web/editor.test.mjs`; add/adjust
   assertions when adding templates.
5. Export every template through the browser before committing:
   `node --test web/*.test.mjs`, then use `dymo-ui-qa` headless loop to apply
   each picker option and click **Export PNG** (must toast success, no error).
6. Calibration pattern: compact branch for labels whose short edge is ≤14 mm or
   canvas width <400 px; no QR on compact labels; title uses shorter
   `CALIBRATION` and `fitFont` minimum 6 px.

## Related

- `dymo-ui-qa` — browser/headless verification and export loop.
- `dymo-labelwriter` — full repo architecture, protocol and commands.
