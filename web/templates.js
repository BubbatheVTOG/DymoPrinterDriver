/* Starter label templates and the printer calibration pattern. */
(function (root) {
  'use strict';

  const M = root.DymoModel;
  function text(id, value, x, y, fontSize, opts = {}) {
    return {
      id, type: 'text', text: value, x: Math.round(x), y: Math.round(y),
      fontFamily: opts.fontFamily || 'sans-serif', fontSize: Math.round(fontSize),
      bold: opts.bold !== false, italic: !!opts.italic,
      align: opts.align || 'left', wrapWidth: opts.wrapWidth || 0,
    };
  }

  function rect(id, x, y, w, h, opts = {}) {
    return {
      id, type: 'rect', x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h),
      strokeWidth: opts.strokeWidth == null ? 6 : opts.strokeWidth,
      fill: !!opts.fill, radius: opts.radius || 0,
    };
  }

  function line(id, x1, y1, x2, y2, strokeWidth = 4) {
    return {
      id, type: 'line', x1: Math.round(x1), y1: Math.round(y1),
      x2: Math.round(x2), y2: Math.round(y2), strokeWidth,
    };
  }

  function qr(id, x, y, size, data, opts = {}) {
    return {
      id, type: 'qr', x: Math.round(x), y: Math.round(y), w: Math.round(size), h: Math.round(size),
      qrType: opts.qrType || 'text', data: opts.data || data || '', fields: opts.fields || {}, ecl: opts.ecl || 'M',
    };
  }

  function finish(name, widthMm, lengthMm, elements) {
    return M.sanitizeDesign({ version: 1, name, width_mm: widthMm, length_mm: lengthMm, elements });
  }

  function buildAddress() {
    return finish('Address Label', 27, 87, [
      text('t-name', 'Alex Morgan', 64, 34, 68),
      text('t-line1', '48 Harbor Lane', 66, 128, 38, { bold: false }),
      text('t-line2', 'Portland, OR 97205', 66, 176, 34, { bold: false }),
      line('t-rule', 66, 230, 760, 230, 3),
      text('t-foot', 'DYMO Studio · 300 DPI', 66, 250, 22, { bold: false }),
    ]);
  }

  function buildReturn() {
    return finish('Return Address', 12, 47, [
      text('t-name', 'Alex Morgan', 30, 16, 30),
      text('t-addr', '48 Harbor Lane · Portland, OR 97205', 30, 58, 21, { bold: false }),
      line('t-rule', 30, 98, 525, 98, 2),
      text('t-foot', 'DYMO Studio', 30, 110, 16, { bold: false }),
    ]);
  }

  function buildShipping() {
    return finish('Shipping Label 5XL', 102, 152, [
      rect('t-border', 36, 36, 1723, 1132, { strokeWidth: 6, radius: 16 }),
      text('t-shipto', 'SHIP TO', 88, 72, 74),
      line('t-rule1', 88, 180, 1300, 180, 4),
      text('t-name', 'Alex Morgan', 88, 224, 80),
      text('t-line1', '48 Harbor Lane', 88, 352, 58, { bold: false }),
      text('t-line2', 'Portland, OR 97205', 88, 444, 52, { bold: false }),
      text('t-order', 'Order #5821 · 2 of 3', 88, 600, 42, { bold: false }),
      line('t-rule2', 88, 700, 1300, 700, 3),
      text('t-fragile', 'FRAGILE · KEEP DRY', 88, 740, 46),
      text('t-track', 'Tracking 9400 1000 0000 0000 00', 88, 840, 32, { bold: false }),
      qr('t-qr', 1400, 120, 360, 'https://example.com/track/5821'),
      text('t-scan', 'SCAN TO TRACK', 1400, 506, 28),
    ]);
  }

  function buildWifi() {
    return finish('Guest Wi-Fi Label', 28, 89, [
      text('t-title', 'Guest Wi-Fi', 56, 38, 64),
      line('t-rule', 58, 126, 705, 126, 3),
      text('t-network', 'Network  Studio-Guest', 58, 156, 30, { bold: false }),
      text('t-password', 'Password  labeltime', 58, 206, 30, { bold: false }),
      text('t-hint', 'Scan to join', 58, 268, 24, { bold: false }),
      qr('t-qr', 760, 48, 238, '', {
        qrType: 'wifi',
        fields: { ssid: 'Studio-Guest', password: 'labeltime', security: 'WPA' },
      }),
    ]);
  }

  function buildAsset() {
    return finish('Asset Tag', 32, 56, [
      rect('t-border', 16, 16, 629, 346, { strokeWidth: 7, radius: 18 }),
      text('t-label', 'ASSET TAG', 46, 44, 38),
      text('t-id', 'LT-0042', 46, 126, 86),
      text('t-owner', 'IT Department', 46, 254, 28, { bold: false }),
      qr('t-qr', 448, 90, 170, 'https://example.com/assets/LT-0042'),
      text('t-scan', 'SCAN', 494, 280, 24),
    ]);
  }

  function buildCable() {
    return finish('Cable Label', 12, 89, [
      text('t-name', 'CABLE A-07', 36, 20, 48),
      text('t-detail', 'Patch panel 12 · Rack 3', 38, 82, 26, { bold: false }),
      qr('t-qr', 904, 13, 116, 'cable:A-07'),
    ]);
  }

  function buildNameBadge() {
    return finish('Name Badge', 32, 89, [
      text('t-name', 'Alex Morgan', 56, 64, 88),
      text('t-role', 'Engineering · DYMO Studio', 58, 190, 38, { bold: false }),
      line('t-rule', 58, 258, 650, 258, 3),
      text('t-email', 'hello@example.com', 58, 286, 28, { bold: false }),
      qr('t-qr', 770, 76, 220, '', {
        qrType: 'contact',
        fields: { name: 'Alex Morgan', org: 'DYMO Studio', title: 'Engineer', email: 'hello@example.com' },
      }),
    ]);
  }

  function fitFont(value, maxWidth, desired, min = 9, bold = true) {
    const chars = Math.max(1, String(value).length);
    const factor = bold ? 0.63 : 0.58;
    const maxByWidth = Math.floor(maxWidth / (chars * factor));
    return Math.max(min, Math.min(desired, maxByWidth));
  }

  function buildCalibration(widthMm = 27, lengthMm = 87) {
    const design = M.blankDesign();
    design.name = 'Calibration Test';
    design.width_mm = widthMm;
    design.length_mm = lengthMm;
    const dims = M.designDims(design);
    const w = dims.w;
    const h = dims.h;
    const compact = Math.min(Number(widthMm) || 27, Number(lengthMm) || 87) <= 14 || w < 400;
    const pad = Math.max(8, Math.round(Math.min(w, h) * 0.06));
    const els = [];
    els.push(rect('c-border', pad, pad, w - pad * 2, h - pad * 2, { strokeWidth: compact ? 2 : 4, radius: 0 }));

    const title = compact ? 'CALIBRATION' : 'DYMO 550 CALIBRATION';
    const titleSize = fitFont(title, w - pad * 2 - 32, M.clamp(Math.round(h * 0.11), 10, 64), 6, true);
    const titleY = pad + Math.round(h * 0.04);
    els.push(text('c-title', title, pad + 14, titleY, titleSize));

    const spec = compact ? `${lengthMm}×${widthMm}mm` : `${lengthMm} × ${widthMm} mm · 300 DPI`;
    const specSize = fitFont(spec, w - pad * 2 - 32, M.clamp(Math.round(h * 0.055), 8, 32), 6, false);
    const specY = titleY + Math.round(titleSize * 1.2) + 2;
    els.push(text('c-spec', spec, pad + 14, specY, specSize, { bold: false }));

    // Edge ticks at 10 mm intervals for visual dimension checks.
    for (let mm = 10; mm < lengthMm; mm += 10) {
      const x = M.mmToPx(mm);
      if (x < pad + 30 || x > w - pad - 8) continue;
      els.push(line(`c-tx-${mm}`, x, h - pad - 12, x, h - pad - 2, 2));
    }
    for (let mm = 10; mm < widthMm; mm += 10) {
      const y = M.mmToPx(mm);
      if (y < pad + 28 || y > h - pad - 8) continue;
      els.push(line(`c-ty-${mm}`, pad + 2, y, pad + 12, y, 2));
    }

    if (!compact) {
      const barW = M.clamp(Math.round(w * 0.045), 16, 88);
      const barH = M.clamp(Math.round(h * 0.15), 12, 110);
      const barY = Math.round(h * 0.62);
      for (let i = 0; i < 5; i += 1) {
        els.push(rect(`c-bar-${i}`, pad + 16 + i * barW * 1.45, barY, barW, barH, { strokeWidth: 0, fill: true }));
      }
      const maxQr = Math.min(h - pad * 2 - 24, Math.round(w * 0.24));
      const qrSize = Math.min(maxQr, Math.max(Math.round(h * 0.55), 172));
      if (qrSize >= 172) {
        const qrX = w - qrSize - pad - 12;
        const qrY = Math.round((h - qrSize) / 2);
        els.push(qr('c-qr', qrX, qrY, qrSize, 'https://github.com/BubbatheVTOG/DymoPrinterDriver'));
      }
    } else {
      const count = 3;
      const barW = Math.max(6, Math.round((w - pad * 2 - 28) / (count * 1.4 + 1)));
      const barH = Math.max(5, Math.round(h * 0.14));
      const y = h - pad - barH - 4;
      for (let i = 0; i < count; i += 1) {
        els.push(rect(`c-bar-${i}`, pad + 14 + i * barW * 1.4, y, barW, barH, { strokeWidth: 0, fill: true }));
      }
    }
    design.elements = els;
    return M.sanitizeDesign(design);
  }

  const LIST = [
    { id: 'address', name: 'Address — 87 × 27 mm', build: buildAddress },
    { id: 'return', name: 'Return address — 47 × 12 mm', build: buildReturn },
    { id: 'shipping', name: 'Shipping — 5XL 152 × 102 mm', build: buildShipping },
    { id: 'wifi', name: 'Guest Wi-Fi — 89 × 28 mm', build: buildWifi },
    { id: 'asset', name: 'Asset tag — 56 × 32 mm', build: buildAsset },
    { id: 'cable', name: 'Cable label — 89 × 12 mm', build: buildCable },
    { id: 'namebadge', name: 'Name badge — 89 × 32 mm', build: buildNameBadge },
    { id: 'calibration', name: 'Calibration test — current size', build: (dims) => buildCalibration(dims && dims.width_mm, dims && dims.length_mm) },
  ];

  root.DymoTemplates = {
    list: () => LIST.map(({ id, name }) => ({ id, name })),
    build(id, dims) {
      const item = LIST.find((t) => t.id === id);
      if (!item) return null;
      if (id === 'calibration') {
        return buildCalibration(dims && dims.width_mm ? dims.width_mm : 27, dims && dims.length_mm ? dims.length_mm : 87);
      }
      return item.build();
    },
    buildCalibration,
  };
})(typeof window !== 'undefined' ? window : globalThis);
