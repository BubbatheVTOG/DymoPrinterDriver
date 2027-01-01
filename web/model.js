/* Pure label design model helpers shared by the editor, templates and import/export. */
(function (root) {
  'use strict';

  const PX_PER_MM = 300 / 25.4;
  const SAFE_MARGIN_MM = 2;
  const LEADING_DEADZONE_MM = 6;
  const FONTS = [
    ['sans-serif', 'Sans'],
    ['"DejaVu Sans", Arial, sans-serif', 'DejaVu Sans'],
    ['Georgia, serif', 'Serif'],
    ['"DejaVu Sans Mono", monospace', 'Mono'],
  ];

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function uid(prefix = 'e') {
    return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
  }

  function mmToPx(mm) {
    return Math.floor(Number(mm) * PX_PER_MM);
  }

  function leadingDeadzonePx() {
    return Math.round(LEADING_DEADZONE_MM * PX_PER_MM);
  }

  function safeMarginMm(design) {
    const minDim = Math.min(Number(design && design.width_mm) || 0, Number(design && design.length_mm) || 0);
    return minDim > 0 ? Math.min(SAFE_MARGIN_MM, minDim * 0.15) : SAFE_MARGIN_MM;
  }

  function blankDesign() {
    return { version: 1, name: 'Untitled Label', width_mm: 27, length_mm: 87, elements: [] };
  }

  function designDims(d) {
    return { w: Math.max(1, mmToPx(d.length_mm)), h: Math.max(1, mmToPx(d.width_mm)) };
  }

  function isSafeImageDataUrl(src) {
    return typeof src === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src);
  }

  function normalizeElement(el) {
    const e = el && typeof el === 'object' ? { ...el } : {};
    e.id = e.id == null || e.id === '' ? uid() : String(e.id);
    const allowed = ['text', 'rect', 'ellipse', 'line', 'image', 'qr'];
    if (typeof e.type !== 'string' || !allowed.includes(e.type)) e.type = 'rect';
    if (e.type === 'text') {
      e.text = typeof e.text === 'string' ? e.text : 'Text';
      e.fontFamily = e.fontFamily || 'sans-serif';
      e.fontSize = Number(e.fontSize) || 56;
      e.bold = e.bold !== false;
      e.italic = !!e.italic;
      e.align = e.align || 'left';
      e.wrapWidth = Number.isFinite(Number(e.wrapWidth)) ? Math.max(0, Number(e.wrapWidth)) : 0;
      e.x = Number(e.x) || 0;
      e.y = Number(e.y) || 0;
    } else if (e.type === 'line') {
      e.x1 = Number(e.x1) || 0; e.y1 = Number(e.y1) || 0;
      e.x2 = Number(e.x2) || 120; e.y2 = Number(e.y2) || 0;
      e.strokeWidth = Number(e.strokeWidth) || 6;
    } else if (e.type === 'qr') {
      e.x = Number(e.x) || 0; e.y = Number(e.y) || 0;
      e.w = Number(e.w) || 200; e.h = e.w;
      e.qrType = e.qrType || 'text';
      e.data = typeof e.data === 'string' ? e.data : 'https://example.com';
      e.fields = e.fields && typeof e.fields === 'object' ? { ...e.fields } : {};
      e.ecl = e.ecl || 'M';
    } else if (e.type === 'image') {
      e.x = Number(e.x) || 0; e.y = Number(e.y) || 0;
      e.w = Number(e.w) || 180; e.h = Number(e.h) || 120;
      e.data = typeof e.data === 'string' && isSafeImageDataUrl(e.data) ? e.data : '';
      e.name = typeof e.name === 'string' && e.name ? e.name : 'Image';
      e.fit = ['contain', 'cover', 'fill'].includes(e.fit) ? e.fit : 'fill';
    } else {
      e.x = Number(e.x) || 0; e.y = Number(e.y) || 0;
      e.w = Number(e.w) || 160; e.h = Number(e.h) || 90;
      e.strokeWidth = Number.isFinite(Number(e.strokeWidth)) ? Number(e.strokeWidth) : 6;
      e.fill = !!e.fill;
      if (e.type === 'rect') e.radius = Number(e.radius) || 0;
    }
    e.rotation = Number.isFinite(Number(e.rotation)) ? Number(e.rotation) : 0;
    if (e.type === 'line') e.rotation = 0;
    e.visible = e.visible !== false;
    e.locked = !!e.locked;
    if (e.groupId == null || e.groupId === '') delete e.groupId;
    else e.groupId = String(e.groupId);
    return e;
  }

  function sanitizeDesign(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const out = blankDesign();
    out.name = typeof d.name === 'string' && d.name.trim() ? d.name : 'Untitled Label';
    out.width_mm = Number.isFinite(Number(d.width_mm)) ? clamp(Number(d.width_mm), 5, 105) : 27;
    out.length_mm = Number.isFinite(Number(d.length_mm)) ? clamp(Number(d.length_mm), 10, 200) : 87;
    out.elements = Array.isArray(d.elements) ? d.elements.filter(Boolean).map(normalizeElement) : [];
    return out;
  }

  const SKU_MEDIA = {
    '30251': { name: 'Address 89 × 28 mm', width_mm: 28, length_mm: 89 },
    '30252': { name: 'Address 89 × 28 mm', width_mm: 28, length_mm: 89 },
    '30254': { name: 'Address 89 × 28 mm', width_mm: 28, length_mm: 89 },
    '30320': { name: 'Address 89 × 28 mm', width_mm: 28, length_mm: 89 },
    '30340': { name: 'Address 89 × 28 mm', width_mm: 28, length_mm: 89 },
    '99010': { name: 'Address 89 × 28 mm', width_mm: 28, length_mm: 89 },
  };

  function mediaForSku(sku) {
    const key = String(sku || '').trim();
    const media = SKU_MEDIA[key];
    return media ? { sku: key, ...media } : null;
  }

  function mediaCatalog() {
    return Object.entries(SKU_MEDIA).map(([sku, media]) => ({ sku, ...media }));
  }

  function sizesCompatible(a, b) {
    if (!a || !b) return false;
    const near = (x, y) => Math.abs(Number(x) - Number(y)) <= Math.max(3, Math.max(Number(x), Number(y)) * 0.1);
    return near(a.width_mm, b.width_mm) && near(a.length_mm, b.length_mm);
  }

  function scaleElements(elements, scale, offX, offY) {
    const scaled = (v) => v * scale;
    return elements.map((orig) => {
      const el = cloneElement(orig);
      if (el.type === 'line') {
        el.x1 = Math.round(scaled(el.x1) + offX);
        el.x2 = Math.round(scaled(el.x2) + offX);
        el.y1 = Math.round(scaled(el.y1) + offY);
        el.y2 = Math.round(scaled(el.y2) + offY);
        el.strokeWidth = Math.max(1, Math.round(scaled(el.strokeWidth || 1)));
      } else {
        el.x = Math.round(scaled(el.x) + offX);
        el.y = Math.round(scaled(el.y) + offY);
        if (el.type === 'text') {
          el.fontSize = Math.max(4, Math.round(scaled(el.fontSize)));
          if (el.wrapWidth) el.wrapWidth = Math.round(scaled(el.wrapWidth));
        } else {
          el.w = Math.max(1, Math.round(scaled(el.w)));
          el.h = Math.max(1, Math.round(scaled(el.h)));
          if (el.strokeWidth != null) el.strokeWidth = Math.max(0, Math.round(scaled(el.strokeWidth)));
          if (el.radius) el.radius = Math.max(0, Math.round(scaled(el.radius)));
        }
      }
      return normalizeElement(el);
    });
  }

  function fitDesignToSize(raw, widthMm, lengthMm) {
    const source = sanitizeDesign(raw);
    const width = Number(widthMm);
    const length = Number(lengthMm);
    if (!Number.isFinite(width) || !Number.isFinite(length)) return source;
    const target = blankDesign();
    target.name = source.name;
    target.width_mm = width;
    target.length_mm = length;
    const srcDims = designDims(source);
    const tgtDims = designDims(target);
    const scale = Math.min(tgtDims.w / Math.max(1, srcDims.w), tgtDims.h / Math.max(1, srcDims.h));
    const offX = (tgtDims.w - srcDims.w * scale) / 2;
    const offY = (tgtDims.h - srcDims.h * scale) / 2;
    target.elements = scaleElements(source.elements, scale, offX, offY);
    return sanitizeDesign(target);
  }

  function elementHorizontalSpan(el) {
    if (el.type === 'line') {
      return { left: Math.min(el.x1, el.x2), right: Math.max(el.x1, el.x2) };
    }
    if (el.type === 'text') {
      const lines = String(el.text || '').split('\n');
      const chars = Math.max(1, ...lines.map((line) => line.length));
      const width = chars * el.fontSize * (el.bold ? 0.65 : 0.60);
      return { left: el.x, right: el.x + width };
    }
    return { left: el.x, right: el.x + el.w };
  }

  function fitToPrintableArea(raw) {
    const design = sanitizeDesign(raw);
    const dims = designDims(design);
    const deadzone = leadingDeadzonePx();
    if (deadzone <= 0 || deadzone >= dims.w || !design.elements.length) return design;
    let left = Infinity;
    let right = -Infinity;
    for (const el of design.elements) {
      const span = elementHorizontalSpan(el);
      left = Math.min(left, span.left);
      right = Math.max(right, span.right);
    }
    const delta = deadzone - left;
    const span = Math.max(1, right - left);
    if (right + delta <= dims.w + 0.5) {
      const shifted = cloneElement(design);
      shifted.elements = design.elements.map((orig) => {
        const el = cloneElement(orig);
        if (el.type === 'line') {
          el.x1 = Math.round(el.x1 + delta);
          el.x2 = Math.round(el.x2 + delta);
        } else {
          el.x = Math.round(el.x + delta);
        }
        return normalizeElement(el);
      });
      return sanitizeDesign(shifted);
    }
    const scale = Math.max(0.01, (dims.w - deadzone) / span);
    const offX = deadzone - left * scale;
    const offY = (dims.h - dims.h * scale) / 2;
    const target = cloneElement(design);
    target.elements = scaleElements(design.elements, scale, offX, offY);
    return sanitizeDesign(target);
  }

  function cloneElement(el) {
    return JSON.parse(JSON.stringify(el));
  }

  function cloneElements(elements, opts = {}) {
    const dx = Number(opts.dx) || 0;
    const dy = Number(opts.dy) || 0;
    const newIds = opts.newIds !== false;
    const remapGroups = opts.remapGroups !== false;
    const groupMap = new Map();
    return elements.map((source) => {
      const copy = cloneElement(source);
      if (newIds) copy.id = uid();
      if (dx || dy) {
        if (copy.type === 'line') {
          copy.x1 = Math.round(copy.x1 + dx); copy.x2 = Math.round(copy.x2 + dx);
          copy.y1 = Math.round(copy.y1 + dy); copy.y2 = Math.round(copy.y2 + dy);
        } else {
          copy.x = Math.round(copy.x + dx);
          copy.y = Math.round(copy.y + dy);
        }
      }
      if (remapGroups && copy.groupId) {
        if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, uid('g'));
        copy.groupId = groupMap.get(copy.groupId);
      }
      copy.locked = false;
      copy.visible = true;
      return copy;
    });
  }

  root.DymoModel = {
    PX_PER_MM,
    SAFE_MARGIN_MM,
    LEADING_DEADZONE_MM,
    FONTS,
    clamp,
    uid,
    mmToPx,
    leadingDeadzonePx,
    safeMarginMm,
    blankDesign,
    designDims,
    isSafeImageDataUrl,
    normalizeElement,
    sanitizeDesign,
    cloneElement,
    cloneElements,
    mediaForSku,
    mediaCatalog,
    sizesCompatible,
    fitDesignToSize,
    fitToPrintableArea,
  };
})(typeof window !== 'undefined' ? window : globalThis);
