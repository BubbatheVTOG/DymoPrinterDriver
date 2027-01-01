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
    return M.fitToPrintableArea({ version: 1, name, width_mm: widthMm, length_mm: lengthMm, elements });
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
      qr('t-qr', 1390, 120, 360, 'https://example.com/track/5821'),
      text('t-scan', 'SCAN TO TRACK', 1390, 506, 28),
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
      rect('t-border', 24, 24, 613, 329, { strokeWidth: 7, radius: 18 }),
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

  function buildInventory() {
    return finish('Bin Label', 28, 89, [
      rect('t-border', 24, 24, 1003, 282, { strokeWidth: 5, radius: 14 }),
      text('t-bin', 'BIN A-12', 44, 36, 66),
      text('t-desc', 'Network cables · Cat6', 46, 138, 34, { bold: false }),
      text('t-detail', 'Qty 24 · IT closet', 46, 196, 28, { bold: false }),
      line('t-rule', 46, 248, 650, 248, 3),
      text('t-hint', 'Scan to inventory', 46, 266, 22, { bold: false }),
      qr('t-qr', 760, 58, 214, 'https://example.com/inventory/A-12'),
    ]);
  }

  function buildFolder() {
    return finish('Shelf Label', 32, 56, [
      rect('t-border', 24, 24, 613, 329, { strokeWidth: 5, radius: 12 }),
      text('t-category', 'FINANCE', 44, 44, 42),
      line('t-rule', 44, 104, 620, 104, 3),
      text('t-title', '2027 Budget', 44, 124, fitFont('2027 Budget', 380, 62)),
      text('t-owner', 'Owner: Alex · Updated Jan', 46, 224, 26, { bold: false }),
      qr('t-qr', 450, 160, 180, 'https://example.com/files/finance-2027'),
    ]);
  }

  function buildMailing() {
    return finish('Mailing Label', 28, 89, [
      text('t-from', 'FROM: Alex Morgan · 48 Harbor Lane, Portland, OR 97205', 44, 26, fitFont('FROM: Alex Morgan · 48 Harbor Lane, Portland, OR 97205', 700, 22, 8, false), { bold: false }),
      line('t-rule', 44, 68, 760, 68, 2),
      text('t-shipto', 'SHIP TO', 44, 88, 34),
      text('t-name', 'Jordan Lee', 44, 132, 58),
      text('t-line1', '1200 Market Street', 44, 208, 40, { bold: false }),
      text('t-line2', 'San Francisco, CA 94103', 44, 258, 36, { bold: false }),
      qr('t-qr', 780, 92, 214, 'https://example.com/track/5821'),
    ]);
  }

  function buildPantry() {
    return finish('Pantry Jar', 28, 89, [
      text('t-item', 'Basmati Rice', 48, 44, 72),
      text('t-opened', 'Opened: Jan 2027', 50, 142, 30, { bold: false }),
      text('t-use', 'Use within 6 months', 50, 190, 28, { bold: false }),
      line('t-rule', 50, 246, 720, 246, 3),
      text('t-hint', 'Scan for recipe', 50, 264, 24, { bold: false }),
      qr('t-qr', 770, 68, 206, 'https://example.com/recipes/basmati'),
    ]);
  }

  function buildUseBy() {
    return finish('Use-By Label', 12, 47, [
      text('t-item', 'Chili · 4 servings', 26, 20, 26),
      line('t-rule', 26, 58, 529, 58, 2),
      text('t-made', 'Made: ____', 26, 70, 20, { bold: false }),
      text('t-use', 'Use by: ____', 280, 70, 20, { bold: false }),
      text('t-note', 'Keep refrigerated', 26, 100, 16, { bold: false }),
    ]);
  }

  function buildDevice() {
    return finish('Charger Label', 12, 47, [
      text('t-device', 'USB-C 65W', 26, 20, 28),
      text('t-owner', 'Desk charger · Alex', 28, 60, 20, { bold: false }),
      line('t-rule', 28, 90, 420, 90, 2),
      text('t-location', 'Port 2 · Top drawer', 28, 98, 16, { bold: false }),
    ]);
  }

  function buildVisitor() {
    return finish('Visitor Badge', 28, 89, [
      text('t-role', 'VISITOR', 48, 28, 34),
      line('t-rule', 48, 76, 720, 76, 3),
      text('t-name', 'Jordan Lee', 48, 94, 76),
      text('t-event', 'DYMO Studio · Jan 2027', 50, 196, 30, { bold: false }),
      text('t-host', 'Host: Alex Morgan', 50, 246, 26, { bold: false }),
      qr('t-qr', 780, 64, 214, '', {
        qrType: 'contact',
        fields: { name: 'Jordan Lee', org: 'DYMO Studio', title: 'Visitor' },
      }),
    ]);
  }

  function buildInspection() {
    return finish('Inspection Sticker', 32, 56, [
      rect('t-border', 24, 24, 613, 329, { strokeWidth: 6, radius: 14 }),
      text('t-title', 'INSPECTED', 44, 40, 38),
      text('t-id', 'EQ-0142', 44, 92, 60),
      line('t-rule', 44, 172, 430, 172, 3),
      text('t-last', 'Last: 01 Jan 2027', 44, 186, 24, { bold: false }),
      text('t-next', 'Next: 01 Jul 2027', 44, 220, 24, { bold: false }),
      text('t-by', 'By: Alex Morgan', 44, 254, 24, { bold: false }),
      text('t-pass', 'Passed', 44, 300, 34),
      qr('t-qr', 450, 110, 180, 'https://example.com/inspection/EQ-0142'),
    ]);
  }

  function buildMoving() {
    return finish('Moving Box Label', 102, 152, [
      rect('t-border', 36, 36, 1723, 1132, { strokeWidth: 6, radius: 16 }),
      text('t-room', 'KITCHEN', 88, 74, 96),
      text('t-box', 'Box 3 of 8', 88, 200, 54),
      line('t-rule1', 88, 282, 1300, 282, 4),
      text('t-heading', 'Contents', 88, 312, 48),
      text('t-line1', 'Plates · mugs', 88, 374, 42, { bold: false }),
      text('t-line2', 'Glasses · serving bowls', 88, 438, 42, { bold: false }),
      text('t-line3', 'Cutlery · tea towels', 88, 502, 42, { bold: false }),
      line('t-rule2', 88, 590, 1300, 590, 3),
      text('t-fragile', 'FRAGILE · THIS WAY UP', 88, 624, 46),
      text('t-first', 'Unpack first', 88, 704, 38, { bold: false }),
      text('t-contact', 'Alex Morgan · 503-555-0100', 88, 1010, 32, { bold: false }),
      qr('t-qr', 1390, 120, 360, 'https://example.com/move/kitchen-3'),
      text('t-scan', 'SCAN FOR INVENTORY', 1390, 510, fitFont('SCAN FOR INVENTORY', 340, 30)),
    ]);
  }

  function buildPlant() {
    return finish('Garden Tag', 32, 56, [
      text('t-name', 'BASIL', 44, 44, 72),
      text('t-latin', 'Ocimum basilicum', 46, 150, 28, { bold: false, italic: true }),
      line('t-rule', 46, 202, 400, 202, 3),
      text('t-water', 'Water: 2× / week', 46, 216, 28, { bold: false }),
      text('t-planted', 'Planted: Jan 2027', 46, 258, 26, { bold: false }),
      text('t-sun', 'Full sun', 46, 300, 28),
      qr('t-qr', 450, 110, 180, 'https://example.com/plants/basil'),
    ]);
  }

  function buildBinder() {
    return finish('Binder Spine', 18, 200, [
      text('t-title', '2027 TAX RECORDS', 48, 22, 52),
      text('t-volume', 'Volume 1 · Jan–Jun', 50, 90, 28, { bold: false }),
      line('t-rule', 50, 142, 2100, 142, 3),
      text('t-owner', 'Alex Morgan', 50, 156, 22, { bold: false }),
      qr('t-qr', 2166, 32, 148, 'https://example.com/tax'),
    ]);
  }

  function buildPriceTag() {
    return finish('Price Tag', 32, 56, [
      rect('t-border', 24, 24, 613, 329, { strokeWidth: 4, radius: 12 }),
      text('t-product', 'HAND SOAP', 44, 42, 38),
      text('t-price', '$6.99', 44, 94, 108),
      text('t-sku', 'SKU 8842-01', 46, 244, 28, { bold: false }),
      qr('t-qr', 450, 100, 180, 'https://example.com/p/8842-01'),
    ]);
  }

  function buildGiftTag() {
    return finish('Gift Tag', 12, 47, [
      text('t-to', 'TO:', 28, 22, 22),
      line('t-line1', 105, 50, 525, 50, 2),
      text('t-from', 'FROM:', 28, 66, 22),
      line('t-line2', 126, 94, 525, 94, 2),
    ]);
  }

  function buildLibrary() {
    return finish('Library Label', 32, 56, [
      rect('t-border', 24, 24, 613, 329, { strokeWidth: 4, radius: 12 }),
      text('t-call', '813.54', 44, 40, 64),
      text('t-author', 'MOR', 44, 126, 54),
      line('t-rule', 44, 210, 430, 210, 3),
      text('t-title', 'The Midnight Library', 44, 224, 28, { bold: false }),
      qr('t-qr', 450, 120, 180, 'item:813.54-MOR'),
    ]);
  }

  function buildSafety() {
    return finish('Warning Label', 28, 89, [
      rect('t-border', 24, 24, 1003, 282, { strokeWidth: 8, radius: 12 }),
      text('t-title', 'WARNING', 48, 40, 66),
      text('t-detail', 'High voltage · disconnect before service', 48, 134, fitFont('High voltage · disconnect before service', 712, 34)),
      text('t-note', 'Authorized personnel only', 48, 190, 28, { bold: false }),
      line('t-rule', 48, 242, 760, 242, 3),
      text('t-asset', 'Asset: PANEL-B', 48, 260, 24, { bold: false }),
      qr('t-qr', 790, 68, 194, 'https://example.com/panel/B'),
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
    const dead = Math.min(w / 3, M.leadingDeadzonePx());
    const padX = Math.max(pad, dead + 8);
    const els = [];
    els.push(rect('c-border', padX, pad, w - padX * 2, h - pad * 2, { strokeWidth: compact ? 2 : 4, radius: 0 }));

    const title = compact ? 'CALIBRATION' : 'DYMO 550 CALIBRATION';
    const innerW = w - padX * 2 - 32;
    const titleSize = fitFont(title, innerW, M.clamp(Math.round(h * 0.11), 10, 64), 6, true);
    const titleY = pad + Math.round(h * 0.04);
    els.push(text('c-title', title, padX + 14, titleY, titleSize));

    const spec = compact ? `${lengthMm}×${widthMm}mm` : `${lengthMm} × ${widthMm} mm · 300 DPI`;
    const specSize = fitFont(spec, innerW, M.clamp(Math.round(h * 0.055), 8, 32), 6, false);
    const specY = titleY + Math.round(titleSize * 1.2) + 2;
    els.push(text('c-spec', spec, padX + 14, specY, specSize, { bold: false }));

    // Edge ticks at 10 mm intervals for visual dimension checks.
    for (let mm = 10; mm < lengthMm; mm += 10) {
      const x = M.mmToPx(mm);
      if (x < padX + 30 || x > w - padX - 8) continue;
      els.push(line(`c-tx-${mm}`, x, h - pad - 12, x, h - pad - 2, 2));
    }
    for (let mm = 10; mm < widthMm; mm += 10) {
      const y = M.mmToPx(mm);
      if (y < pad + 28 || y > h - pad - 8) continue;
      els.push(line(`c-ty-${mm}`, padX + 2, y, padX + 12, y, 2));
    }

    if (!compact) {
      const barW = M.clamp(Math.round(w * 0.045), 16, 88);
      const barH = M.clamp(Math.round(h * 0.15), 12, 110);
      const barY = Math.round(h * 0.62);
      for (let i = 0; i < 5; i += 1) {
        els.push(rect(`c-bar-${i}`, padX + 16 + i * barW * 1.45, barY, barW, barH, { strokeWidth: 0, fill: true }));
      }
      const maxQr = Math.min(h - pad * 2 - 24, Math.round(w * 0.24));
      const qrSize = Math.min(maxQr, Math.max(Math.round(h * 0.55), 172));
      if (qrSize >= 172) {
        const qrX = w - qrSize - padX - 12;
        const qrY = Math.round((h - qrSize) / 2);
        els.push(qr('c-qr', qrX, qrY, qrSize, 'https://github.com/BubbatheVTOG/DymoPrinterDriver'));
      }
    } else {
      const count = 3;
      const barW = Math.max(6, Math.round((w - padX * 2 - 28) / (count * 1.4 + 1)));
      const barH = Math.max(5, Math.round(h * 0.14));
      const y = h - pad - barH - 4;
      for (let i = 0; i < count; i += 1) {
        els.push(rect(`c-bar-${i}`, padX + 14 + i * barW * 1.4, y, barW, barH, { strokeWidth: 0, fill: true }));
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
    { id: 'inventory', name: 'Bin label — 89 × 28 mm', build: buildInventory },
    { id: 'folder', name: 'Shelf label — 56 × 32 mm', build: buildFolder },
    { id: 'mailing', name: 'Mailing label — 89 × 28 mm', build: buildMailing },
    { id: 'pantry', name: 'Pantry jar — 89 × 28 mm', build: buildPantry },
    { id: 'useby', name: 'Use-by label — 47 × 12 mm', build: buildUseBy },
    { id: 'device', name: 'Charger label — 47 × 12 mm', build: buildDevice },
    { id: 'visitor', name: 'Visitor badge — 89 × 28 mm', build: buildVisitor },
    { id: 'inspection', name: 'Inspection sticker — 56 × 32 mm', build: buildInspection },
    { id: 'moving', name: 'Moving box — 5XL 152 × 102 mm', build: buildMoving },
    { id: 'plant', name: 'Garden tag — 56 × 32 mm', build: buildPlant },
    { id: 'binder', name: 'Binder spine — 200 × 18 mm', build: buildBinder },
    { id: 'price', name: 'Price tag — 56 × 32 mm', build: buildPriceTag },
    { id: 'gift', name: 'Gift tag — 47 × 12 mm', build: buildGiftTag },
    { id: 'library', name: 'Library label — 56 × 32 mm', build: buildLibrary },
    { id: 'safety', name: 'Warning label — 89 × 28 mm', build: buildSafety },
    { id: 'calibration', name: 'Calibration test — current size', build: (dims) => buildCalibration(dims && dims.width_mm, dims && dims.length_mm) },
  ];

  function buildForSize(id, dims) {
    if (id === 'calibration') {
      return buildCalibration(dims && dims.width_mm ? dims.width_mm : 27, dims && dims.length_mm ? dims.length_mm : 87);
    }
    const natural = root.DymoTemplates.build(id);
    if (!natural) return null;
    if (!dims || !dims.width_mm || !dims.length_mm) return natural;
    if (!M.sizesCompatible(natural, dims)) return natural;
    return M.fitDesignToSize(natural, Number(dims.width_mm), Number(dims.length_mm));
  }

  const naturalCache = new Map();
  function cloneDesign(design) {
    return JSON.parse(JSON.stringify(design));
  }
  function naturalFor(item) {
    if (!naturalCache.has(item.id)) naturalCache.set(item.id, item.build());
    return naturalCache.get(item.id);
  }

  root.DymoTemplates = {
    list: () => LIST.map((item) => {
      if (item.id === 'calibration') return { id: item.id, name: item.name };
      const natural = naturalFor(item);
      return { id: item.id, name: item.name, width_mm: natural.width_mm, length_mm: natural.length_mm };
    }),
    build(id, dims) {
      const item = LIST.find((t) => t.id === id);
      if (!item) return null;
      if (id === 'calibration') {
        return buildCalibration(dims && dims.width_mm ? dims.width_mm : 27, dims && dims.length_mm ? dims.length_mm : 87);
      }
      return cloneDesign(naturalFor(item));
    },
    buildForSize,
    isCompatible(id, dims) {
      if (id === 'calibration') return true;
      const item = LIST.find((t) => t.id === id);
      if (!item || !dims) return false;
      return M.sizesCompatible(naturalFor(item), dims);
    },
    buildCalibration,
  };
})(typeof window !== 'undefined' ? window : globalThis);
