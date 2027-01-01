/* DYMO Studio — label designer, library, print queue and printer dashboard. */
(() => {
  'use strict';

  const {
    PX_PER_MM, FONTS, clamp, uid, mmToPx, leadingDeadzonePx, LEADING_DEADZONE_MM, safeMarginMm, blankDesign,
    designDims, isSafeImageDataUrl, normalizeElement, sanitizeDesign, cloneElement, cloneElements,
    mediaForSku, mediaCatalog, sizesCompatible, fitDesignToSize,
  } = window.DymoModel;
  const Geometry = window.DymoGeometry;
  const Templates = window.DymoTemplates;
  const IO = window.DymoIO;
  const Rulers = window.DymoRulers;
  const View = window.DymoView;
  const { h, fieldComponent, grid, button, fmtTime, fmtNumber, icon } = window.DymoUI;
  const api = window.DymoApi.request;
  const Draft = window.DymoDraft;

  const state = {
    config: {
      presets: [
        { name: 'Address 87 x 27 mm', width_mm: 27, length_mm: 87 },
        { name: 'Address 89 x 28 mm', width_mm: 28, length_mm: 89 },
        { name: 'Multi-purpose 56 x 32 mm', width_mm: 56, length_mm: 32 },
        { name: 'Return address 47 x 12 mm', width_mm: 12, length_mm: 47 },
        { name: 'Shipping 5XL 102 x 152 mm', width_mm: 102, length_mm: 152 },
      ],
      dpi: 300,
      min_width_mm: 5,
      max_width_mm: 105,
      min_length_mm: 10,
      max_length_mm: 200,
    },
    design: blankDesign(),
    labelId: null,
    printerMedia: null,
    mediaLocked: true,
    selectedIds: [],
    clipboard: null,
    snapEnabled: true,
    multiSelect: false,
    pasteCount: 0,
    showRulers: true,
    showMargins: true,
    printPreview: false,
    snapGuides: null,
    marquee: null,
    pendingPlaceType: null,
    labels: [],
    jobs: [],
    printer: null,
    tab: 'design',
    undo: [],
    redo: [],
    before: null,
    activeDrag: null,
    fieldBefore: null,
    imageTarget: null,
    qrCache: new Map(),
    imageCache: new Map(),
    dirty: false,
    savedSnapshot: JSON.stringify(blankDesign()),
    zoom: 'fit',
    serverError: '',
    printerErrorShown: false,
    lastJobsSignature: '',
    lastPrinterSignature: '',
    toastTimer: 0,
    lastActionError: '',
    autosaveTimer: 0,
    autosaveErrorShown: false,
    busy: { save: false, print: false, quick: 0, job: '' },
  };

  const $ = (id) => document.getElementById(id);
  const mobileLayout = window.matchMedia ? window.matchMedia('(max-width: 1024px)') : { matches: false };
  const coarsePointer = window.matchMedia ? window.matchMedia('(pointer: coarse)') : { matches: false };
  const canvas = $('editor-canvas');
  const ctx = canvas.getContext('2d');
  const labelNameInput = $('label-name');
  const activeTouchPoints = new Map();
  let pinchGesture = null;

  function toast(message, kind) {
    const el = $('toast');
    el.textContent = message;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
  }

  // ---- Design model ---------------------------------------------------------

  function snapshotDesign() {
    return JSON.stringify(state.design);
  }

  function trimHistory(stack) {
    while (stack.length > 40) stack.shift();
    let total = 0;
    for (const s of stack) total += s.length;
    while (stack.length > 1 && total > 8_000_000) {
      total -= stack.shift().length;
    }
  }

  function pushUndo(before) {
    if (!before || before === snapshotDesign()) return;
    state.undo.push(before);
    trimHistory(state.undo);
    state.redo = [];
    updateToolbar();
    updateDirtyIndicator();
  }

  function refreshEditor(opts = {}) {
    const { draw = true, inspector = true, layers = true, toolbar = true, dirty = true } = opts;
    if (draw) drawEditor();
    if (inspector) renderInspector();
    if (layers) renderLayers();
    if (toolbar) updateToolbar();
    if (dirty) updateDirtyIndicator();
  }

  function beginFieldEdit() {
    if (state.fieldBefore == null) state.fieldBefore = snapshotDesign();
  }

  function commitFieldEdit() {
    if (state.fieldBefore != null) {
      const before = state.fieldBefore;
      state.fieldBefore = null;
      pushUndo(before);
    }
  }

  function applyDesignReplacement(design) {
    state.qrCache.clear();
    state.imageCache.clear();
    state.design = sanitizeDesign(design);
    state.savedSnapshot = snapshotDesign();
    state.undo = [];
    state.redo = [];
    state.selectedIds = [];
    state.activeDrag = null;
    state.fieldBefore = null;
    state.snapGuides = null;
    state.marquee = null;
    labelNameInput.value = state.design.name;
    syncSizeControls();
    resizeCanvas();
    renderInspector();
    renderLayers();
    updateToolbar();
    updateDirtyIndicator();
    applyZoom();
    updateMediaLockUI();
    populateTemplates();
  }

  function selectedElements() {
    const ids = state.selectedIds;
    if (!ids.length) return [];
    const byId = new Map(state.design.elements.map((el) => [el.id, el]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }

  function isSelected(id) {
    return state.selectedIds.includes(id);
  }

  function setSelectedIds(ids) {
    state.selectedIds = Array.from(new Set(ids.filter(Boolean)));
    scheduleRulerDraw();
  }

  function groupMemberIds(el) {
    if (!el || !el.groupId) return el ? [el.id] : [];
    return state.design.elements.filter((item) => item.groupId === el.groupId).map((item) => item.id);
  }

  function selectionBounds(elements = selectedElements()) {
    return Geometry.unionBounds(elements.filter((el) => el.visible !== false).map((el) => elementAABB(el)));
  }

  // ---- QR and content helpers ----------------------------------------------

  function qrEscape(value) {
    return String(value || '').replace(/([\\;,":])/g, '\\$1');
  }

  function vcardEscape(value) {
    return String(value || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function qrPayload(el) {
    const f = el.fields || {};
    switch (el.qrType || 'text') {
      case 'wifi': {
        const sec = f.security || 'WPA';
        const rawSsid = String(f.ssid || '');
        const needsQuote = /^\s|\s$/.test(rawSsid);
        const ssid = needsQuote
          ? '"' + rawSsid.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
          : qrEscape(rawSsid);
        let out = `WIFI:S:${ssid};T:${sec};`;
        if (sec !== 'nopass' && f.password) out += `P:${qrEscape(f.password)};`;
        if (f.hidden) out += 'H:true;';
        return out + ';';
      }
      case 'contact': {
        const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
        if (f.name) {
          lines.push(`N:;${vcardEscape(f.name)};;;`);
          lines.push(`FN:${vcardEscape(f.name)}`);
        }
        if (f.org) lines.push(`ORG:${vcardEscape(f.org)}`);
        if (f.title) lines.push(`TITLE:${vcardEscape(f.title)}`);
        if (f.phone) lines.push(`TEL;TYPE=CELL:${vcardEscape(f.phone)}`);
        if (f.email) lines.push(`EMAIL:${vcardEscape(f.email)}`);
        lines.push('END:VCARD');
        return lines.join('\n');
      }
      case 'email': {
        const address = encodeURI(String(f.to || '').trim());
        const params = [];
        if (f.subject) params.push('subject=' + encodeURIComponent(f.subject));
        if (f.body) params.push('body=' + encodeURIComponent(f.body));
        return `mailto:${address}${params.length ? '?' + params.join('&') : ''}`;
      }
      default:
        return el.data || '';
    }
  }

  function qrMinSize(el) {
    try {
      const enc = window.QRCodeGen.encode(qrPayload(el), el.ecl || 'M');
      return enc.size + 8;
    } catch {
      return 29;
    }
  }

  function drawQRCode(c, el) {
    const payload = qrPayload(el);
    const ecl = el.ecl || 'M';
    const key = payload + '|' + ecl;
    let entry = state.qrCache.get(key);
    if (!entry) {
      try {
        const res = window.QRCodeGen.encode(payload, ecl);
        entry = { ok: true, ...res };
      } catch (err) {
        entry = { ok: false, error: err && err.message ? err.message : 'QR error' };
      }
      state.qrCache.set(key, entry);
      while (state.qrCache.size > 200) state.qrCache.delete(state.qrCache.keys().next().value);
    }
    c.save();
    const whiteX = Math.round(el.x);
    const whiteY = Math.round(el.y);
    const whiteW = Math.max(1, Math.round(el.w));
    const whiteH = Math.max(1, Math.round(el.h));
    c.fillStyle = '#fff';
    c.fillRect(whiteX, whiteY, whiteW, whiteH);
    if (!entry.ok) {
      c.strokeStyle = '#dc2626';
      c.lineWidth = 4;
      c.strokeRect(el.x + 2, el.y + 2, el.w - 4, el.h - 4);
      c.fillStyle = '#dc2626';
      c.font = '600 16px sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const lines = String(entry.error).split(' ');
      const mid = el.x + el.w / 2;
      const my = el.y + el.h / 2;
      if (entry.error.length > 28) {
        c.fillText(lines.slice(0, 2).join(' '), mid, my - 9);
        c.fillText(lines.slice(2).join(' '), mid, my + 11);
      } else {
        c.fillText(entry.error, mid, my);
      }
      c.restore();
      return;
    }
    const n = entry.size;
    const quiet = 4;
    const total = n + quiet * 2;
    const boxX = Math.round(el.x);
    const boxY = Math.round(el.y);
    const boxW = Math.max(1, Math.round(el.w));
    const boxH = Math.max(1, Math.round(el.h));
    const moduleSize = Math.max(1, Math.floor(Math.min(boxW, boxH) / total));
    const sizePx = moduleSize * total;
    const ox = Math.round(boxX + (boxW - sizePx) / 2) + quiet * moduleSize;
    const oy = Math.round(boxY + (boxH - sizePx) / 2) + quiet * moduleSize;
    c.fillStyle = '#000';
    const mods = entry.modules;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (mods[y][x]) c.fillRect(ox + x * moduleSize, oy + y * moduleSize, moduleSize, moduleSize);
      }
    }
    c.restore();
  }

  function cacheImage(src, img) {
    state.imageCache.set(src, img);
    const referenced = new Set(state.design.elements.filter((el) => el.type === 'image' && el.data).map((el) => el.data));
    const cap = Math.max(24, referenced.size + 4);
    while (state.imageCache.size > cap) {
      const oldest = state.imageCache.keys().next().value;
      if (referenced.has(oldest)) break;
      state.imageCache.delete(oldest);
    }
  }

  function ensureImage(src) {
    if (!src) return null;
    let img = state.imageCache.get(src);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.onload = () => { drawEditor(); };
      img.onerror = () => { drawEditor(); };
      img.src = src;
      cacheImage(src, img);
    }
    return img;
  }

  function waitForImage(src, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      if (!isSafeImageDataUrl(src)) {
        reject(new Error('Image is missing or not an embedded image'));
        return;
      }
      let img = state.imageCache.get(src);
      if (!img) {
        img = new Image();
        img.decoding = 'async';
        img.onload = () => drawEditor();
        img.src = src;
        cacheImage(src, img);
      }
      if (img.complete) {
        if (img.naturalWidth > 0) resolve(img);
        else reject(new Error('Image could not be decoded'));
        return;
      }
      let settled = false;
      const finish = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.removeEventListener('load', onLoad);
        img.removeEventListener('error', onError);
        if (ok) resolve(img); else reject(err || new Error('Image could not be decoded'));
      };
      const onLoad = () => finish(img.naturalWidth > 0);
      const onError = () => finish(false);
      const timer = setTimeout(() => finish(false, new Error('Image load timed out')), timeoutMs);
      img.addEventListener('load', onLoad, { once: true });
      img.addEventListener('error', onError, { once: true });
    });
  }

  async function validateDesignForPrint(design) {
    const deadzone = leadingDeadzonePx();
    for (const el of design.elements) {
      if (el.visible === false) continue;
      if (deadzone > 0) {
        const b = elementAABB(el);
        if (b.x < deadzone - 0.5) {
          const snippet = el.type === 'text'
            ? `"${String(el.text || 'Text').split('\n')[0].slice(0, 24)}"`
            : el.type;
          throw new Error(`${snippet} extends into the ${fmtNumber(deadzone / PX_PER_MM)} mm unprintable leading strip — move or resize it`);
        }
      }
      if (el.type === 'qr') {
        const payload = qrPayload(el);
        try {
          window.QRCodeGen.encode(payload, el.ecl || 'M');
        } catch (err) {
          throw new Error(`QR code cannot encode its message: ${err && err.message ? err.message : 'too long'}. Shorten the text or lower error correction.`);
        }
      } else if (el.type === 'image') {
        if (!el.data) throw new Error(`Image "${el.name || 'Image'}" is missing`);
        try {
          await waitForImage(el.data);
        } catch (err) {
          throw new Error(`Image "${el.name || 'Image'}" failed to load: ${err.message}`);
        }
      } else if (el.type === 'text') {
        const dims = designDims(design);
        const b = elementAABB(el);
        if (b.x < -0.5 || b.y < -0.5 || b.x + b.w > dims.w + 0.5 || b.y + b.h > dims.h + 0.5) {
          const snippet = String(el.text || 'Text').split('\n')[0].slice(0, 24);
          throw new Error(`Text "${snippet}" extends outside the label — enable Wrap width or reduce the font size`);
        }
      }
    }
  }

  function getQrInfo(el) {
    const payload = qrPayload(el);
    try {
      const enc = window.QRCodeGen.encode(payload, el.ecl || 'M');
      const total = enc.size + 8;
      const modulePx = Math.max(1, Math.floor(Math.min(el.w, el.h) / total));
      const moduleMm = (modulePx / PX_PER_MM).toFixed(2);
      let text = `${enc.size}×${enc.size} modules · v${enc.version} ${enc.ecl} · ${modulePx} px/module (${moduleMm} mm)`;
      let bad = false;
      if (modulePx < 4) {
        bad = true;
        text += ' — below 4 px/module (~0.34 mm); increase size or shorten the message for reliable scanning';
      }
      return { payload, text, bad };
    } catch (err) {
      return { payload, text: err && err.message ? err.message : 'QR encoding failed', bad: true };
    }
  }

  // ---- Canvas renderer ------------------------------------------------------

  function fontString(el) {
    return `${el.italic ? 'italic ' : ''}${el.bold ? '700' : '400'} ${el.fontSize}px ${el.fontFamily || 'sans-serif'}`;
  }

  let _metricCtx = null;

  function textMetrics(el) {
    const c = _metricCtx || ctx;
    c.save();
    c.font = fontString(el);
    const rawLines = String(el.text || '').split('\n');
    const wrap = Number(el.wrapWidth) > 0 ? Number(el.wrapWidth) : 0;
    const lines = [];
    for (const raw of rawLines) {
      if (wrap <= 0 || c.measureText(raw).width <= wrap) {
        lines.push(raw);
      } else {
        const words = raw.split(/\s+/);
        let line = '';
        for (const word of words) {
          const candidate = line ? line + ' ' + word : word;
          if (line && c.measureText(candidate).width > wrap) {
            lines.push(line);
            line = word;
          } else {
            line = candidate;
          }
        }
        if (line) lines.push(line);
      }
    }
    let maxW = 1;
    const widths = [];
    for (const line of lines) {
      const w = c.measureText(line).width;
      widths.push(w);
      if (w > maxW) maxW = w;
    }
    c.restore();
    const lineH = Math.max(1, el.fontSize) * 1.18;
    return { lines, widths, w: maxW, h: Math.max(1, lines.length * lineH), lineH };
  }

  function elementBounds(el) {
    if (el.type === 'line') {
      const x = Math.min(el.x1, el.x2);
      const y = Math.min(el.y1, el.y2);
      return { x, y, w: Math.max(1, Math.abs(el.x2 - el.x1)), h: Math.max(1, Math.abs(el.y2 - el.y1)) };
    }
    if (el.type === 'text') {
      const m = textMetrics(el);
      return { x: el.x, y: el.y, w: m.w, h: m.h };
    }
    return { x: el.x, y: el.y, w: Math.max(1, el.w), h: Math.max(1, el.h) };
  }

  function elementAABB(el) {
    const b = elementBounds(el);
    if (!el.rotation) return b;
    const center = Geometry.boundsCenter(b);
    if (el.type === 'line') {
      const p1 = Geometry.rotatePoint(el.x1, el.y1, center.x, center.y, el.rotation);
      const p2 = Geometry.rotatePoint(el.x2, el.y2, center.x, center.y, el.rotation);
      return {
        x: Math.min(p1.x, p2.x), y: Math.min(p1.y, p2.y),
        w: Math.max(1, Math.abs(p2.x - p1.x)), h: Math.max(1, Math.abs(p2.y - p1.y)),
      };
    }
    return Geometry.rotatedBounds(b, el.rotation);
  }

  function rotateContext(c, el) {
    if (!el.rotation) return;
    const b = elementBounds(el);
    const center = Geometry.boundsCenter(b);
    c.translate(center.x, center.y);
    c.rotate(Geometry.degToRad(el.rotation));
    c.translate(-center.x, -center.y);
  }

  function drawImageFit(c, img, el) {
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    if (!nw || !nh) return;
    const fit = el.fit || 'fill';
    if (fit === 'contain') {
      const scale = Math.min(el.w / nw, el.h / nh);
      const w = nw * scale;
      const h = nh * scale;
      c.drawImage(img, el.x + (el.w - w) / 2, el.y + (el.h - h) / 2, w, h);
    } else if (fit === 'cover') {
      const scale = Math.max(el.w / nw, el.h / nh);
      const sw = el.w / scale;
      const sh = el.h / scale;
      c.drawImage(img, (nw - sw) / 2, (nh - sh) / 2, sw, sh, el.x, el.y, el.w, el.h);
    } else {
      c.drawImage(img, el.x, el.y, el.w, el.h);
    }
  }

  function drawElement(c, el) {
    c.save();
    rotateContext(c, el);
    c.strokeStyle = '#111';
    c.fillStyle = '#111';
    c.lineJoin = 'round';
    c.lineCap = 'round';
    if (el.type === 'text') {
      const m = textMetrics(el);
      c.font = fontString(el);
      c.textBaseline = 'top';
      c.textAlign = 'left';
      for (let i = 0; i < m.lines.length; i++) {
        let x = el.x;
        if (el.align === 'center') x += (m.w - m.widths[i]) / 2;
        else if (el.align === 'right') x += (m.w - m.widths[i]);
        c.fillText(m.lines[i], x, el.y + i * m.lineH);
      }
    } else if (el.type === 'rect') {
      const r = Math.min(el.radius || 0, el.w / 2, el.h / 2);
      c.beginPath();
      if (r > 0 && c.roundRect) c.roundRect(el.x, el.y, el.w, el.h, r);
      else c.rect(el.x, el.y, el.w, el.h);
      if (el.fill) c.fill();
      if (el.strokeWidth > 0) { c.lineWidth = el.strokeWidth; c.stroke(); }
    } else if (el.type === 'ellipse') {
      c.beginPath();
      c.ellipse(el.x + el.w / 2, el.y + el.h / 2, Math.max(0.5, el.w / 2), Math.max(0.5, el.h / 2), 0, 0, Math.PI * 2);
      if (el.fill) c.fill();
      if (el.strokeWidth > 0) { c.lineWidth = el.strokeWidth; c.stroke(); }
    } else if (el.type === 'line') {
      c.lineWidth = Math.max(1, el.strokeWidth || 1);
      c.beginPath();
      c.moveTo(el.x1, el.y1);
      c.lineTo(el.x2, el.y2);
      c.stroke();
    } else if (el.type === 'image') {
      const img = ensureImage(el.data);
      if (img && img.complete && img.naturalWidth > 0) {
        drawImageFit(c, img, el);
      } else {
        c.fillStyle = '#f3f4f6';
        c.fillRect(el.x, el.y, el.w, el.h);
        c.strokeStyle = '#cbd5e1';
        c.setLineDash([8, 6]);
        c.lineWidth = 3;
        c.strokeRect(el.x + 1.5, el.y + 1.5, Math.max(1, el.w - 3), Math.max(1, el.h - 3));
        c.setLineDash([]);
        c.fillStyle = '#94a3b8';
        c.font = '600 16px sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(el.data ? 'Loading…' : 'No image', el.x + el.w / 2, el.y + el.h / 2);
      }
    } else if (el.type === 'qr') {
      drawQRCode(c, el);
    }
    c.restore();
  }

  function drawGrid(c, dims) {
    const step = Math.max(40, mmToPx(10));
    c.save();
    c.strokeStyle = 'rgba(79, 70, 229, 0.07)';
    c.lineWidth = 1;
    for (let x = step; x < dims.w; x += step) {
      c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, dims.h); c.stroke();
    }
    for (let y = step; y < dims.h; y += step) {
      c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(dims.w, y + 0.5); c.stroke();
    }
    c.restore();
  }

  function handlePoints(bounds) {
    const { x, y, w, h } = bounds;
    const mx = x + w / 2;
    const my = y + h / 2;
    return [
      ['nw', x, y], ['n', mx, y], ['ne', x + w, y],
      ['e', x + w, my], ['se', x + w, y + h], ['s', mx, y + h],
      ['sw', x, y + h], ['w', x, my],
    ];
  }

  function elementHandlePoints(el) {
    const b = elementBounds(el);
    const center = Geometry.boundsCenter(b);
    const points = el.type === 'line'
      ? [['start', el.x1, el.y1], ['end', el.x2, el.y2]]
      : handlePoints(b);
    return points.map(([name, x, y]) => {
      const p = el.rotation ? Geometry.rotatePoint(x, y, center.x, center.y, el.rotation) : { x, y };
      return [name, p.x, p.y];
    });
  }

  function selectionStyle() {
    return View.selectionMetrics({
      canvasWidth: canvas.width,
      displayWidth: canvas.getBoundingClientRect().width,
      touch: coarsePointer.matches || mobileLayout.matches,
    });
  }

  let drawFrame = 0;
  let rulerFrame = 0;
  function scheduleRulerDraw() {
    if (rulerFrame || pinchGesture || state.printPreview) return;
    rulerFrame = requestAnimationFrame(() => {
      rulerFrame = 0;
      if (!pinchGesture && !state.printPreview) updateRulers();
    });
  }
  function scheduleDraw() {
    if (drawFrame) return;
    drawFrame = requestAnimationFrame(() => {
      drawFrame = 0;
      drawEditor();
    });
  }
  function flushScheduledDraw() {
    if (drawFrame) { cancelAnimationFrame(drawFrame); drawFrame = 0; }
  }

  function drawSelection(c, el, opts = {}) {
    const b = elementBounds(el);
    const handles = opts.handles !== false;
    const ui = opts.style || selectionStyle();
    c.save();
    if (opts.group) c.strokeStyle = '#0f9f6e';
    else c.strokeStyle = el.locked ? '#6b7280' : '#4f46e5';
    c.lineWidth = ui.line;
    c.setLineDash(ui.dash);
    rotateContext(c, el);
    c.strokeRect(b.x - ui.inset, b.y - ui.inset, b.w + ui.inset * 2, b.h + ui.inset * 2);
    c.restore();
    if (!handles) return;
    c.save();
    const size = ui.handle;
    for (const [, hx, hy] of elementHandlePoints(el)) {
      c.fillStyle = '#fff';
      c.fillRect(hx - size / 2, hy - size / 2, size, size);
      c.strokeStyle = el.locked ? '#6b7280' : '#4f46e5';
      c.lineWidth = ui.handleLine;
      c.strokeRect(hx - size / 2, hy - size / 2, size, size);
    }
    c.restore();
  }

  function drawEditor() {
    const dims = designDims(state.design);
    if (canvas.width !== dims.w || canvas.height !== dims.h) {
      canvas.width = dims.w;
      canvas.height = dims.h;
    }
    ctx.clearRect(0, 0, dims.w, dims.h);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, dims.w, dims.h);
    const deadzone = leadingDeadzonePx();
    if (state.printPreview) {
      ctx.save();
      if (deadzone > 0 && deadzone < dims.w) {
        ctx.beginPath();
        ctx.rect(deadzone, 0, dims.w - deadzone, dims.h);
        ctx.clip();
      }
      for (const el of state.design.elements) {
        if (el.visible !== false) drawElement(ctx, el);
      }
      ctx.restore();
      return;
    }
    drawGrid(ctx, dims);
    drawLeadingDeadzone(ctx, dims);
    if (state.showMargins) drawSafeMargins(ctx, dims);
    for (const el of state.design.elements) {
      if (el.visible !== false) drawElement(ctx, el);
    }
    const sel = selectedElements().filter((el) => el.visible !== false);
    const selStyle = sel.length ? selectionStyle() : null;
    for (const el of sel) drawSelection(ctx, el, { handles: sel.length === 1 && !el.locked, style: selStyle });
    if (sel.length > 1) drawGroupSelection(ctx, sel, selStyle);
    if (state.snapGuides) drawSnapGuides(ctx);
    if (state.marquee) drawMarquee(ctx);
    scheduleRulerDraw();
  }

  function drawLeadingDeadzone(c, dims) {
    const deadzone = leadingDeadzonePx();
    if (deadzone <= 0 || deadzone >= dims.w) return;
    c.save();
    c.fillStyle = 'rgba(100, 116, 139, 0.10)';
    c.fillRect(0, 0, deadzone, dims.h);
    c.strokeStyle = 'rgba(71, 85, 105, 0.55)';
    c.lineWidth = 1.5;
    c.setLineDash([5, 4]);
    c.beginPath();
    c.moveTo(deadzone + 0.5, 0);
    c.lineTo(deadzone + 0.5, dims.h);
    c.stroke();
    c.restore();
  }

  function drawSafeMargins(c, dims) {
    const margin = mmToPx(safeMarginMm(state.design));
    if (margin <= 0) return;
    const x0 = margin;
    const y0 = margin;
    const x1 = dims.w - margin;
    const y1 = dims.h - margin;
    c.save();
    c.fillStyle = 'rgba(245, 158, 11, 0.09)';
    c.fillRect(0, 0, dims.w, y0);
    c.fillRect(0, y1, dims.w, y0);
    c.fillRect(0, y0, x0, Math.max(0, y1 - y0));
    c.fillRect(x1, y0, x0, Math.max(0, y1 - y0));
    c.strokeStyle = 'rgba(217, 119, 6, 0.55)';
    c.lineWidth = 1.5;
    c.setLineDash([6, 5]);
    c.strokeRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
    c.restore();
  }

  function drawGroupSelection(c, elements, style) {
    const b = selectionBounds(elements);
    if (!b) return;
    const ui = style || selectionStyle();
    const inset = ui.inset + 2;
    c.save();
    c.strokeStyle = '#0f9f6e';
    c.lineWidth = ui.touch ? ui.line : 2;
    c.setLineDash(ui.touch ? ui.dash : [4, 4]);
    c.strokeRect(b.x - inset, b.y - inset, b.w + inset * 2, b.h + inset * 2);
    c.restore();
  }

  function drawSnapGuides(c) {
    const guides = state.snapGuides;
    if (!guides) return;
    const dims = designDims(state.design);
    c.save();
    c.strokeStyle = '#ec4899';
    c.lineWidth = 1.5;
    c.setLineDash([8, 5]);
    for (const x of guides.x || []) {
      c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, dims.h); c.stroke();
    }
    for (const y of guides.y || []) {
      c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(dims.w, y + 0.5); c.stroke();
    }
    c.restore();
  }

  function drawMarquee(c) {
    const m = state.marquee;
    if (!m) return;
    const x = Math.min(m.x0, m.x1);
    const y = Math.min(m.y0, m.y1);
    const w = Math.abs(m.x1 - m.x0);
    const h = Math.abs(m.y1 - m.y0);
    c.save();
    c.fillStyle = 'rgba(79, 70, 229, 0.10)';
    c.strokeStyle = '#4f46e5';
    c.lineWidth = 1.5;
    c.setLineDash([6, 4]);
    c.fillRect(x, y, w, h);
    c.strokeRect(x, y, w, h);
    c.restore();
  }

  function renderDesignToCanvas(target, design, editor) {
    const dims = designDims(design);
    target.width = dims.w;
    target.height = dims.h;
    const c = target.getContext('2d');
    c.clearRect(0, 0, dims.w, dims.h);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, dims.w, dims.h);
    if (editor) drawGrid(c, dims);
    const prev = _metricCtx;
    _metricCtx = c;
    const deadzone = leadingDeadzonePx();
    c.save();
    if (deadzone > 0 && deadzone < dims.w) {
      c.beginPath();
      c.rect(deadzone, 0, dims.w - deadzone, dims.h);
      c.clip();
    }
    for (const el of design.elements) {
      if (el.visible !== false) drawElement(c, el);
    }
    c.restore();
    _metricCtx = prev;
    if (editor) {
      const sel = selectedElements();
      const selStyle = sel.length ? selectionStyle() : null;
      for (const el of sel) if (el.visible !== false) drawSelection(c, el, { handles: sel.length === 1 && !el.locked, style: selStyle });
    }
  }

  function resizeCanvas() {
    const dims = designDims(state.design);
    canvas.width = dims.w;
    canvas.height = dims.h;
    $('canvas-dims').textContent = `${state.design.length_mm} × ${state.design.width_mm} mm · ${dims.w} × ${dims.h} px`;
    $('size-px-hint').textContent = `${mmToPx(state.design.width_mm)} dots across head × ${mmToPx(state.design.length_mm)} feed lines at 300 DPI`;
    updateSizeInputs();
    applyZoom();
    drawEditor();
  }

  function applyZoom() {
    const scroll = $('canvas-scroll');
    scroll.classList.remove('zoomed');
    const setCanvasWidth = (px) => {
      canvas.style.maxWidth = 'none';
      canvas.style.width = `${Math.max(1, Math.round(px))}px`;
      canvas.style.height = 'auto';
    };
    const cs = getComputedStyle(scroll);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const rulerW = state.showRulers ? 26 : 0;
    const rulerH = state.showRulers ? 22 : 0;
    const availW = Math.max(60, scroll.clientWidth - padX - rulerW);
    const availH = Math.max(60, scroll.clientHeight - padY - rulerH);

    if (state.zoom === 'fit') {
      const scale = Math.min(1, availW / Math.max(1, canvas.width), availH / Math.max(1, canvas.height));
      setCanvasWidth(canvas.width * scale);
      if (!pinchGesture) requestAnimationFrame(updateRulers);
      return;
    }
    const pct = Number(state.zoom) || 100;
    const width = canvas.width * pct / 100;
    const height = canvas.height * pct / 100;
    setCanvasWidth(width);
    if (width > availW + 1 || height > availH + 1) scroll.classList.add('zoomed');
    if (!pinchGesture) requestAnimationFrame(updateRulers);
  }

  function zoomPercent() {
    if (state.zoom === 'fit') {
      const rect = canvas.getBoundingClientRect();
      return clamp(Math.round(rect.width / Math.max(1, canvas.width) * 100), View.MIN_ZOOM, View.MAX_ZOOM);
    }
    return clamp(Number(state.zoom) || 100, View.MIN_ZOOM, View.MAX_ZOOM);
  }

  function ensureZoomOption(pct) {
    const sel = $('zoom-select');
    if (!sel) return;
    const value = String(pct);
    if (['fit', '100', '150', '200'].includes(value)) {
      sel.querySelectorAll('option[data-custom-zoom]').forEach((opt) => opt.remove());
      sel.value = value;
      return;
    }
    let custom = sel.querySelector('option[data-custom-zoom]');
    if (!custom) {
      custom = document.createElement('option');
      custom.dataset.customZoom = 'true';
      sel.appendChild(custom);
    }
    custom.value = value;
    custom.textContent = `${pct}%`;
    sel.value = value;
  }

  function setZoomPercent(pct) {
    const value = clamp(Math.round(Number(pct) || 100), View.MIN_ZOOM, View.MAX_ZOOM);
    state.zoom = String(value);
    ensureZoomOption(value);
    applyZoom();
  }

  function zoomStep(direction) {
    setZoomPercent(View.nextZoom(zoomPercent(), direction));
  }

  function updateRulers() {
    const frame = $('canvas-frame');
    if (!frame) return;
    frame.classList.toggle('no-rulers', !state.showRulers);
    if (!state.showRulers) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.round(rect.width);
    const cssH = Math.round(rect.height);
    if (cssW < 2 || cssH < 2) return;
    let hSpan = null;
    let vSpan = null;
    if (!state.printPreview && !pinchGesture) {
      const selected = selectedElements().filter((el) => el.visible !== false);
      if (selected.length) {
        const b = selectionBounds(selected);
        hSpan = { start: b.x / PX_PER_MM, end: (b.x + b.w) / PX_PER_MM };
        vSpan = { start: b.y / PX_PER_MM, end: (b.y + b.h) / PX_PER_MM };
      }
    }
    Rulers.drawHorizontal($('ruler-h'), Number(state.design.length_mm) || 1, cssW, 22, hSpan);
    Rulers.drawVertical($('ruler-v'), Number(state.design.width_mm) || 1, 26, cssH, vSpan);
  }

  function updateResponsiveCopy() {
    const mobile = mobileLayout.matches;
    $('palette-hint').textContent = mobile
      ? 'Tap an item, then tap label to place it. Image: tap label to pick a photo.'
      : 'Drag onto the label or click to add.';
    $('inspector-empty-text').textContent = mobile
      ? 'Tap an element on the label to edit it, or add one from Add.'
      : 'Select an element to edit it, or drag something from the left.';
    $('canvas-caption').textContent = state.printPreview
      ? 'Clean print preview · guides hidden · exit preview to edit'
      : mobile
        ? '300 DPI print preview · left 6 mm shaded strip is unprintable · tap Edit for properties'
        : '300 DPI print preview · left 6 mm shaded strip is unprintable · drag to move · Shift-drag marquee';
  }

  // ---- Element creation and editing ----------------------------------------

  function updatePlaceHint() {
    const hint = $('place-hint');
    const text = $('place-hint-text');
    if (!hint || !text) return;
    if (!state.pendingPlaceType) {
      hint.classList.add('hidden');
      text.textContent = 'Tap the label to place';
      return;
    }
    const labels = { text: 'text', rect: 'rectangle', ellipse: 'ellipse', line: 'line', image: 'image', qr: 'QR code' };
    text.textContent = `Tap the label to place ${labels[state.pendingPlaceType] || state.pendingPlaceType}`;
    hint.classList.remove('hidden');
  }

  function setPendingPlace(type) {
    state.pendingPlaceType = type || null;
    updatePlaceHint();
  }

  function clearPendingPlace() {
    if (!state.pendingPlaceType) return;
    state.pendingPlaceType = null;
    updatePlaceHint();
  }

  function addElement(type, cx, cy) {
    const d = state.design;
    const dims = designDims(d);
    const before = snapshotDesign();
    const x = cx == null ? dims.w / 2 : cx;
    const y = cy == null ? dims.h / 2 : cy;
    let el;
    if (type === 'text') {
      const fontSize = clamp(Math.round(dims.h * 0.22), 14, 84);
      el = normalizeElement({
        id: uid(), type: 'text', text: 'Text', fontFamily: 'sans-serif',
        fontSize, bold: true, italic: false, align: 'left',
        x: Math.round(x - 50), y: Math.round(y - fontSize / 2),
      });
      const m = textMetrics(el);
      el.x = Math.round(x - m.w / 2);
      el.y = Math.round(y - m.h / 2);
    } else if (type === 'rect' || type === 'ellipse') {
      const w = clamp(Math.round(dims.w * 0.24), 80, 320);
      const h = clamp(Math.round(dims.h * 0.42), 50, 220);
      el = normalizeElement({
        id: uid(), type, w, h,
        x: Math.round(x - w / 2), y: Math.round(y - h / 2),
        strokeWidth: 6, fill: false, radius: type === 'rect' ? 12 : 0,
      });
    } else if (type === 'line') {
      const len = clamp(Math.round(dims.w * 0.28), 100, 500);
      el = normalizeElement({
        id: uid(), type: 'line', x1: Math.round(x - len / 2), y1: Math.round(y),
        x2: Math.round(x + len / 2), y2: Math.round(y), strokeWidth: 6,
      });
    } else if (type === 'qr') {
      const size = clamp(Math.round(dims.h * 0.82), 120, 280);
      el = normalizeElement({
        id: uid(), type: 'qr', w: size, h: size,
        x: Math.round(x - size / 2), y: Math.round(y - size / 2),
        qrType: 'text', data: 'https://example.com', ecl: 'M', fields: {},
      });
    } else if (type === 'image') {
      openImagePicker(null, x, y);
      return;
    } else {
      return;
    }
    d.elements.push(el);
    setSelectedIds([el.id]);
    pushUndo(before);
    refreshEditor();
    return el;
  }

  function selectedUnlockedElements() {
    return selectedElements().filter((el) => !el.locked);
  }

  function deleteSelected() {
    const selected = selectedElements();
    if (!selected.length) return;
    const removable = selected.filter((el) => !el.locked);
    if (!removable.length) { toast('Selected elements are locked', 'error'); return; }
    const before = snapshotDesign();
    const removeIds = new Set(removable.map((el) => el.id));
    state.design.elements = state.design.elements.filter((e) => !removeIds.has(e.id));
    setSelectedIds(state.selectedIds.filter((id) => !removeIds.has(id)));
    pushUndo(before);
    refreshEditor();
    if (removable.length !== selected.length) toast('Locked elements were kept');
  }

  function duplicateSelected() {
    const source = selectedUnlockedElements();
    if (!source.length) { if (selectedElements().length) toast('Selected elements are locked', 'error'); return; }
    const before = snapshotDesign();
    const copies = cloneElements(source, { dx: 16, dy: 16 });
    state.design.elements.push(...copies);
    setSelectedIds(copies.map((el) => el.id));
    pushUndo(before);
    refreshEditor();
  }

  function moveLayer(id, dir) {
    const idx = state.design.elements.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= state.design.elements.length) return;
    const before = snapshotDesign();
    const [el] = state.design.elements.splice(idx, 1);
    state.design.elements.splice(target, 0, el);
    pushUndo(before);
    drawEditor();
    renderLayers();
    updateDirtyIndicator();
  }

  function bringSelectedToEdge(front) {
    const ids = new Set(state.selectedIds);
    if (!ids.size) return;
    const before = snapshotDesign();
    const moving = state.design.elements.filter((el) => ids.has(el.id));
    const rest = state.design.elements.filter((el) => !ids.has(el.id));
    state.design.elements = front ? [...rest, ...moving] : [...moving, ...rest];
    pushUndo(before);
    drawEditor();
    renderLayers();
    updateDirtyIndicator();
  }

  function selectElement(id, opts = {}) {
    const el = state.design.elements.find((e) => e.id === id);
    if (!el) return;
    if (opts.add || opts.toggle) {
      const ids = groupMemberIds(el);
      if (opts.toggle) {
        const allSelected = ids.every((item) => isSelected(item));
        setSelectedIds(allSelected ? state.selectedIds.filter((item) => !ids.includes(item)) : [...state.selectedIds, ...ids]);
      } else {
        setSelectedIds([...state.selectedIds, ...ids]);
      }
    } else if (el.groupId && !opts.single) {
      setSelectedIds(groupMemberIds(el));
    } else {
      setSelectedIds([id]);
    }
    if (opts.render === false) return;
    drawEditor();
    renderInspector();
    renderLayers();
    updateToolbar();
  }

  function selectAll() {
    const ids = state.design.elements.filter((el) => el.visible !== false).map((el) => el.id);
    setSelectedIds(ids);
    drawEditor();
    renderInspector();
    renderLayers();
    updateToolbar();
  }

  function clearSelection() {
    if (!state.selectedIds.length) return;
    setSelectedIds([]);
    drawEditor();
    renderInspector();
    renderLayers();
    updateToolbar();
  }

  function groupSelected() {
    const list = selectedUnlockedElements();
    if (list.length < 2) { toast('Select at least two elements to group'); return; }
    const before = snapshotDesign();
    const gid = uid('g');
    for (const el of list) el.groupId = gid;
    pushUndo(before);
    renderInspector();
    renderLayers();
    drawEditor();
    updateDirtyIndicator();
    toast(`Grouped ${list.length} elements`);
  }

  function ungroupSelected() {
    const list = selectedElements();
    const unlocked = list.filter((el) => !el.locked && el.groupId);
    if (!unlocked.length) { toast(list.some((el) => el.groupId) ? 'Group is locked' : 'Selection is not grouped'); return; }
    const before = snapshotDesign();
    for (const el of unlocked) delete el.groupId;
    pushUndo(before);
    renderInspector();
    renderLayers();
    drawEditor();
    updateDirtyIndicator();
    toast('Ungrouped selection');
  }

  function rotateSelected(deg = 90) {
    const list = selectedUnlockedElements();
    if (!list.length) { if (selectedElements().length) toast('Selected elements are locked', 'error'); return; }
    const before = snapshotDesign();
    if (list.length > 1) {
      const union = selectionBounds(list);
      const pivot = Geometry.boundsCenter(union);
      for (const el of list) {
        if (el.type === 'line') {
          const p1 = Geometry.rotatePoint(el.x1, el.y1, pivot.x, pivot.y, deg);
          const p2 = Geometry.rotatePoint(el.x2, el.y2, pivot.x, pivot.y, deg);
          el.x1 = Math.round(p1.x); el.y1 = Math.round(p1.y);
          el.x2 = Math.round(p2.x); el.y2 = Math.round(p2.y);
        } else {
          const b = elementBounds(el);
          const center = Geometry.boundsCenter(b);
          const next = Geometry.rotatePoint(center.x, center.y, pivot.x, pivot.y, deg);
          el.x = Math.round(el.x + next.x - center.x);
          el.y = Math.round(el.y + next.y - center.y);
          el.rotation = Geometry.normalizeDegrees((Number(el.rotation) || 0) + deg);
        }
      }
    } else {
      const el = list[0];
      if (el.type === 'line') {
        const center = { x: (el.x1 + el.x2) / 2, y: (el.y1 + el.y2) / 2 };
        const p1 = Geometry.rotatePoint(el.x1, el.y1, center.x, center.y, deg);
        const p2 = Geometry.rotatePoint(el.x2, el.y2, center.x, center.y, deg);
        el.x1 = Math.round(p1.x); el.y1 = Math.round(p1.y);
        el.x2 = Math.round(p2.x); el.y2 = Math.round(p2.y);
      } else {
        el.rotation = Geometry.normalizeDegrees((Number(el.rotation) || 0) + deg);
      }
    }
    pushUndo(before);
    refreshEditor({ layers: false });
  }

  function alignSelected(mode) {
    const list = selectedUnlockedElements();
    if (list.length < 2) { toast('Select at least two elements to align'); return; }
    const before = snapshotDesign();
    Geometry.alignElements(list, elementAABB, mode);
    pushUndo(before);
    refreshEditor({ layers: false });
  }

  function nudgeSelected(dx, dy) {
    const list = selectedUnlockedElements();
    if (!list.length) return;
    const before = snapshotDesign();
    for (const el of list) Geometry.shiftElement(el, dx, dy);
    pushUndo(before);
    refreshEditor({ layers: false });
  }

  function toggleLayerVisible(id) {
    const el = state.design.elements.find((e) => e.id === id);
    if (!el) return;
    const before = snapshotDesign();
    el.visible = el.visible === false;
    pushUndo(before);
    refreshEditor();
  }

  function toggleLayerLock(id) {
    const el = state.design.elements.find((e) => e.id === id);
    if (!el) return;
    const before = snapshotDesign();
    el.locked = !el.locked;
    pushUndo(before);
    refreshEditor();
  }

  function copySelected() {
    const list = selectedElements();
    if (!list.length) return;
    state.clipboard = list.map(cloneElement);
    state.pasteCount = 0;
    toast(`Copied ${list.length} element${list.length === 1 ? '' : 's'}`);
  }

  function cutSelected() {
    const list = selectedUnlockedElements();
    if (!list.length) { if (selectedElements().length) toast('Selected elements are locked', 'error'); return; }
    state.clipboard = list.map(cloneElement);
    deleteSelected();
    toast(`Cut ${list.length} element${list.length === 1 ? '' : 's'}`);
  }

  function pasteClipboard() {
    if (!state.clipboard || !state.clipboard.length) { toast('Clipboard is empty'); return; }
    state.pasteCount = (state.pasteCount || 0) + 1;
    const offset = 16 * Math.min(state.pasteCount, 8);
    const before = snapshotDesign();
    const copies = cloneElements(state.clipboard, { dx: offset, dy: offset });
    state.design.elements.push(...copies);
    setSelectedIds(copies.map((el) => el.id));
    pushUndo(before);
    refreshEditor();
    toast(`Pasted ${copies.length} element${copies.length === 1 ? '' : 's'}`);
  }

  function setSelectedHidden(hidden) {
    const list = selectedUnlockedElements();
    if (!list.length) return;
    const before = snapshotDesign();
    for (const el of list) el.visible = !hidden;
    pushUndo(before);
    refreshEditor();
    if (hidden) toast(`Hidden ${list.length} element${list.length === 1 ? '' : 's'} — use Layers to show`);
  }

  function showHiddenLayers() {
    const hidden = state.design.elements.filter((el) => el.visible === false);
    if (!hidden.length) return;
    const before = snapshotDesign();
    for (const el of hidden) el.visible = true;
    pushUndo(before);
    refreshEditor();
    toast(`Shown ${hidden.length} hidden element${hidden.length === 1 ? '' : 's'}`);
  }

  function toggleMultiSelect() {
    state.multiSelect = !state.multiSelect;
    updateToolbar();
    toast(state.multiSelect ? 'Multi-select on — tap elements to add/remove' : 'Multi-select off');
  }

  function setSelectedLocked(locked) {
    const list = selectedElements();
    if (!list.length) return;
    const before = snapshotDesign();
    for (const el of list) el.locked = locked;
    pushUndo(before);
    refreshEditor();
  }

  function contextMenuItem(label, action, opts = {}) {
    return h('button', {
      type: 'button',
      class: 'context-item' + (opts.danger ? ' danger' : ''),
      role: 'menuitem',
      'data-context-action': action,
      disabled: !!opts.disabled,
    }, label);
  }

  function closeContextMenu(focusCanvas = false) {
    const menu = $('context-menu');
    if (!menu) return;
    menu.hidden = true;
    menu.replaceChildren();
    if (focusCanvas) canvas.focus({ preventScroll: true });
  }

  function showContextMenu(clientX, clientY, hit) {
    const menu = $('context-menu');
    if (!menu) return;
    if (!clientX && !clientY) {
      const rect = canvas.getBoundingClientRect();
      clientX = rect.left + rect.width / 2;
      clientY = rect.top + rect.height / 2;
    }
    if (hit && !isSelected(hit.id)) {
      if (hit.groupId) setSelectedIds(groupMemberIds(hit));
      else setSelectedIds([hit.id]);
      drawEditor();
      renderInspector();
      renderLayers();
      updateToolbar();
    }
    const selected = selectedElements();
    const unlocked = selectedUnlockedElements();
    const grouped = selected.some((el) => el.groupId);
    const allLocked = selected.length > 0 && selected.every((el) => el.locked);
    const items = [];
    if (selected.length) {
      items.push(contextMenuItem('Copy', 'copy'));
      items.push(contextMenuItem('Cut', 'cut', { disabled: !unlocked.length }));
      items.push(contextMenuItem('Duplicate', 'duplicate', { disabled: !unlocked.length }));
      items.push(contextMenuItem('Rotate 90°', 'rotate', { disabled: !unlocked.length }));
      if (selected.length > 1) {
        items.push(contextMenuItem('Group', 'group', { disabled: unlocked.length < 2 }));
        items.push(contextMenuItem('Ungroup', 'ungroup', { disabled: !grouped }));
      }
      items.push(contextMenuItem(allLocked ? 'Unlock selection' : 'Lock selection', allLocked ? 'unlock' : 'lock'));
      items.push(contextMenuItem('Hide', 'hide', { disabled: !unlocked.length }));
      items.push(contextMenuItem('Bring to front', 'front'));
      items.push(contextMenuItem('Send to back', 'back'));
      items.push(contextMenuItem('Delete', 'delete', { danger: true, disabled: !unlocked.length }));
    }
    items.push(contextMenuItem('Paste', 'paste', { disabled: !state.clipboard || !state.clipboard.length }));
    items.push(contextMenuItem('Select all', 'select-all', { disabled: !state.design.elements.length }));
    if (state.design.elements.some((el) => el.visible === false)) {
      items.push(contextMenuItem('Show hidden layers', 'show-hidden'));
    }
    if (selected.length) items.push(contextMenuItem('Clear selection', 'clear'));
    menu.replaceChildren(...items);
    menu.hidden = false;
    menu.style.left = '0px';
    menu.style.top = '0px';
    const r = menu.getBoundingClientRect();
    menu.style.left = `${clamp(clientX, 4, Math.max(4, window.innerWidth - r.width - 4))}px`;
    menu.style.top = `${clamp(clientY, 4, Math.max(4, window.innerHeight - r.height - 4))}px`;
    const first = menu.querySelector('.context-item:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
  }

  function runContextAction(action) {
    if (action === 'copy') copySelected();
    else if (action === 'cut') cutSelected();
    else if (action === 'paste') pasteClipboard();
    else if (action === 'duplicate') duplicateSelected();
    else if (action === 'rotate') rotateSelected(90);
    else if (action === 'group') groupSelected();
    else if (action === 'ungroup') ungroupSelected();
    else if (action === 'lock') setSelectedLocked(true);
    else if (action === 'unlock') setSelectedLocked(false);
    else if (action === 'hide') setSelectedHidden(true);
    else if (action === 'front') bringSelectedToEdge(true);
    else if (action === 'back') bringSelectedToEdge(false);
    else if (action === 'delete') deleteSelected();
    else if (action === 'select-all') selectAll();
    else if (action === 'show-hidden') showHiddenLayers();
    else if (action === 'clear') clearSelection();
  }

  function updateDragReadout() {
    const el = $('drag-readout');
    if (!el) return;
    const drag = state.activeDrag;
    if (!drag || (drag.mode !== 'move' && drag.mode !== 'resize')) {
      el.classList.add('hidden');
      return;
    }
    const sel = selectedElements().filter((item) => item.visible !== false && !item.locked);
    if (!sel.length) { el.classList.add('hidden'); return; }
    const b = selectionBounds(sel);
    const x = Math.round(b.x);
    const y = Math.round(b.y);
    const w = Math.round(b.w);
    const h = Math.round(b.h);
    el.textContent = sel.length === 1
      ? `${sel[0].type} · X ${x} Y ${y} · ${w} × ${h} px`
      : `${sel.length} selected · X ${x} Y ${y} · ${w} × ${h} px`;
    el.classList.remove('hidden');
  }

  function hideDragReadout() {
    const el = $('drag-readout');
    if (el) el.classList.add('hidden');
  }

  function setPreviewInert(on) {
    for (const sel of ['.topbar', '.panel-left', '.panel-right', '.toolbar', '.mobile-nav']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (on) el.setAttribute('inert', '');
      else el.removeAttribute('inert');
    }
  }

  function togglePrintPreview() {
    state.printPreview = !state.printPreview;
    if (state.printPreview) {
      setSelectedIds([]);
      clearPendingPlace();
      if (mobileLayout.matches) closeMobilePanels(false);
    }
    const workspace = document.querySelector('.workspace');
    if (workspace) workspace.classList.toggle('preview-mode', state.printPreview);
    const banner = $('preview-banner');
    if (banner) banner.classList.toggle('hidden', !state.printPreview);
    setPreviewInert(state.printPreview);
    hideDragReadout();
    closeContextMenu();
    updateToolbar();
    drawEditor();
    updateRulers();
    if (state.printPreview) {
      const caption = $('canvas-caption');
      if (caption) caption.textContent = 'Clean print preview · guides hidden · exit preview to edit';
      toast('Preview mode on');
    } else {
      updateResponsiveCopy();
    }
  }

  function syncTemplateGallerySelection(id) {
    document.querySelectorAll('.template-card').forEach((card) => {
      const active = card.dataset.templateId === id;
      card.classList.toggle('active', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncPreviewButtons() {
    for (const id of ['btn-toggle-preview', 'm-btn-preview']) {
      const btn = $(id);
      if (btn) { btn.classList.toggle('active', state.printPreview); btn.setAttribute('aria-pressed', String(state.printPreview)); }
    }
  }

  function decorateUiIcons() {
    const textIcons = {
      'btn-undo': 'undo', 'btn-redo': 'redo', 'btn-duplicate': 'duplicate', 'btn-delete': 'trash',
      'btn-group': 'group', 'btn-ungroup': 'ungroup', 'btn-rotate': 'rotate', 'btn-select-multi': 'multi',
      'btn-toggle-snap': 'snap', 'btn-toggle-rulers': 'rulers', 'btn-toggle-margins': 'margins',
      'btn-toggle-preview': 'preview', 'm-btn-select-multi': 'multi', 'm-btn-rotate': 'rotate',
      'm-btn-group': 'group', 'm-btn-ungroup': 'ungroup', 'm-btn-snap': 'snap', 'm-btn-rulers': 'rulers',
      'm-btn-margins': 'margins', 'm-btn-preview': 'preview',
    };
    for (const [id, name] of Object.entries(textIcons)) {
      const btn = $(id);
      if (btn && !btn.querySelector('svg')) {
        const node = icon(name, 15);
        node.classList.add('ui-icon');
        btn.prepend(node);
      }
    }
    for (const id of ['btn-refresh-labels', 'btn-refresh-jobs', 'btn-refresh-printer']) {
      const btn = $(id);
      if (btn && !btn.querySelector('svg')) btn.replaceChildren(icon('refresh', 16));
    }
    const zoomOut = $('btn-zoom-out');
    if (zoomOut) zoomOut.replaceChildren(icon('zoom-out', 16));
    const zoomIn = $('btn-zoom-in');
    if (zoomIn) zoomIn.replaceChildren(icon('zoom-in', 16));
    const emptyIcon = document.querySelector('#inspector-empty .empty-icon');
    if (emptyIcon) emptyIcon.replaceChildren(icon('preview', 22));
  }

  // ---- Canvas pointer interaction ------------------------------------------

  function eventPoint(ev) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.round((ev.clientX - rect.left) * (canvas.width / Math.max(1, rect.width))),
      y: Math.round((ev.clientY - rect.top) * (canvas.height / Math.max(1, rect.height))),
    };
  }

  function hitHandle(sel, x, y) {
    const b = elementBounds(sel);
    const perCss = canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
    const baseTol = (coarsePointer.matches ? 18 : 11) * perCss;
    const minDim = Math.min(Math.max(1, b.w), Math.max(1, b.h));
    const maxTol = (coarsePointer.matches ? 18 : 11) * perCss;
    const tol = Math.min(baseTol, maxTol, Math.max((coarsePointer.matches ? 11 : 9) * perCss, Math.min(minDim * 0.22, 16 * perCss)));
    let best = null;
    let bestDist = Infinity;
    for (const [name, hx, hy] of elementHandlePoints(sel)) {
      const d = Math.hypot(x - hx, y - hy);
      if (d <= tol && d < bestDist) { best = name; bestDist = d; }
    }
    return best;
  }

  function pointInElement(el, x, y) {
    let lx = x;
    let ly = y;
    if (el.rotation) {
      const b = elementBounds(el);
      const center = Geometry.boundsCenter(b);
      const p = Geometry.rotatePoint(x, y, center.x, center.y, -el.rotation);
      lx = p.x;
      ly = p.y;
    }
    if (el.type === 'line') {
      const dx = el.x2 - el.x1;
      const dy = el.y2 - el.y1;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((lx - el.x1) * dx + (ly - el.y1) * dy) / len2 : 0;
      t = clamp(t, 0, 1);
      const px = el.x1 + t * dx;
      const py = el.y1 + t * dy;
      return Math.hypot(lx - px, ly - py) <= Math.max(9, el.strokeWidth);
    }
    const b = elementBounds(el);
    const pad = 4;
    if (lx < b.x - pad || ly < b.y - pad || lx > b.x + b.w + pad || ly > b.y + b.h + pad) return false;
    if (el.type === 'ellipse') {
      const rx = Math.max(1, b.w / 2);
      const ry = Math.max(1, b.h / 2);
      const nx = (lx - (b.x + rx)) / rx;
      const ny = (ly - (b.y + ry)) / ry;
      return nx * nx + ny * ny <= 1.15;
    }
    return true;
  }

  function hitElement(x, y) {
    const els = state.design.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      if (el.visible === false || el.locked) continue;
      if (pointInElement(el, x, y)) return el;
    }
    return null;
  }

  function snapTargets(excludeIds) {
    const dims = designDims(state.design);
    const margin = mmToPx(safeMarginMm(state.design));
    const deadzone = leadingDeadzonePx();
    const xs = [0, dims.w / 2, dims.w];
    const ys = [0, dims.h / 2, dims.h];
    if (deadzone > 0) xs.push(deadzone);
    if (margin > 0) {
      xs.push(margin, dims.w - margin);
      ys.push(margin, dims.h - margin);
    }
    for (const el of state.design.elements) {
      if (excludeIds.has(el.id) || el.visible === false) continue;
      const b = elementAABB(el);
      xs.push(b.x, b.x + b.w / 2, b.x + b.w);
      ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
    return { xs: Array.from(new Set(xs)), ys: Array.from(new Set(ys)) };
  }

  function snapTolerance() {
    return 8 * canvas.width / Math.max(1, canvas.getBoundingClientRect().width);
  }

  function applyMoveDrag(drag, p) {
    let dx = p.x - drag.startX;
    let dy = p.y - drag.startY;
    state.snapGuides = null;
    if (state.snapEnabled && drag.unionBounds) {
      const targets = snapTargets(new Set(drag.moving.map((item) => item.id)));
      const snapped = Geometry.snapDelta(drag.unionBounds, dx, dy, targets.xs, targets.ys, snapTolerance());
      dx = snapped.dx;
      dy = snapped.dy;
      if (snapped.guides.x.length || snapped.guides.y.length) state.snapGuides = snapped.guides;
    }
    if (drag.unionBounds) {
      const dims = designDims(state.design);
      const minVisible = 12;
      const b = drag.unionBounds;
      if (b.x + dx < -b.w + minVisible) dx = -b.w + minVisible - b.x;
      if (b.x + dx > dims.w - minVisible) dx = dims.w - minVisible - b.x;
      if (b.y + dy < -b.h + minVisible) dy = -b.h + minVisible - b.y;
      if (b.y + dy > dims.h - minVisible) dy = dims.h - minVisible - b.y;
    }
    const moveX = Math.round(dx);
    const moveY = Math.round(dy);
    for (const orig of drag.moving) {
      const el = state.design.elements.find((item) => item.id === orig.id);
      if (!el || el.locked) continue;
      if (orig.type === 'line') {
        el.x1 = Math.round(orig.x1 + moveX); el.x2 = Math.round(orig.x2 + moveX);
        el.y1 = Math.round(orig.y1 + moveY); el.y2 = Math.round(orig.y2 + moveY);
      } else {
        el.x = Math.round(orig.x + moveX);
        el.y = Math.round(orig.y + moveY);
      }
    }
  }

  function onPointerDown(ev) {
    if (state.pendingPlaceType && ev.button === 0) {
      if (state.pendingPlaceType === 'image') {
        // File pickers on iOS require a click/touchend activation, handled by the canvas click listener.
        return;
      }
      ev.preventDefault();
      const p = eventPoint(ev);
      const type = state.pendingPlaceType;
      clearPendingPlace();
      addElement(type, p.x, p.y);
      return;
    }
    if (ev.pointerType === 'touch') {
      activeTouchPoints.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      try { canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      if (activeTouchPoints.size === 2) {
        if (state.before) state.design = JSON.parse(state.before);
        state.activeDrag = null;
        state.before = null;
        state.snapGuides = null;
        state.marquee = null;
        canvas.classList.remove('dragging');
        hideDragReadout();
        flushScheduledDraw();
        refreshEditor();
        const pts = Array.from(activeTouchPoints.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const rect = canvas.getBoundingClientRect();
        const designPoint = {
          x: (mid.x - rect.left) * canvas.width / Math.max(1, rect.width),
          y: (mid.y - rect.top) * canvas.height / Math.max(1, rect.height),
        };
        pinchGesture = { startDist: Math.max(1, dist), startZoom: zoomPercent(), designPoint };
        ev.preventDefault();
        return;
      }
      if (pinchGesture) { ev.preventDefault(); return; }
    }
    if (state.activeDrag || ev.button !== 0) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    ev.preventDefault();
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    const p = eventPoint(ev);
    const selected = selectedElements();
    if (selected.length === 1 && !selected[0].locked) {
      const sel = selected[0];
      const handle = hitHandle(sel, p.x, p.y);
      if (handle) {
        const b = elementBounds(sel);
        const center = Geometry.boundsCenter(b);
        const localStart = sel.rotation
          ? Geometry.rotatePoint(p.x, p.y, center.x, center.y, -sel.rotation)
          : p;
        state.before = snapshotDesign();
        state.activeDrag = {
          mode: 'resize', handle, startX: localStart.x, startY: localStart.y, pointerId: ev.pointerId,
          orig: cloneElement(sel), bounds: b, origCenter: center,
        };
        canvas.classList.add('dragging');
        updateDragReadout();
        return;
      }
    }
    const hit = hitElement(p.x, p.y);
    if (hit) {
      if (state.multiSelect || ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        selectElement(hit.id, { toggle: true });
        return;
      }
      if (!isSelected(hit.id)) {
        if (hit.groupId) setSelectedIds(groupMemberIds(hit));
        else setSelectedIds([hit.id]);
        drawEditor();
        renderInspector();
        renderLayers();
        updateToolbar();
      }
      if (hit.locked) return;
      const moving = selectedElements().filter((el) => !el.locked).map(cloneElement);
      state.before = snapshotDesign();
      state.activeDrag = {
        mode: 'move', startX: p.x, startY: p.y, pointerId: ev.pointerId,
        moving, unionBounds: selectionBounds(selectedElements().filter((el) => !el.locked)),
      };
      canvas.classList.add('dragging');
      drawEditor();
      updateDragReadout();
      return;
    }
    if (ev.shiftKey) {
      state.activeDrag = {
        mode: 'marquee', startX: p.x, startY: p.y, pointerId: ev.pointerId,
        baseIds: [...state.selectedIds],
      };
      state.marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      canvas.classList.add('dragging');
      drawEditor();
      return;
    }
    if (state.selectedIds.length) {
      setSelectedIds([]);
      drawEditor();
      renderInspector();
      renderLayers();
      updateToolbar();
    }
    const scroll = $('canvas-scroll');
    if (scroll.scrollWidth > scroll.clientWidth + 1 || scroll.scrollHeight > scroll.clientHeight + 1) {
      state.activeDrag = {
        mode: 'pan', startClientX: ev.clientX, startClientY: ev.clientY, pointerId: ev.pointerId,
        scrollLeft: scroll.scrollLeft, scrollTop: scroll.scrollTop,
      };
      canvas.classList.add('dragging');
    }
  }

  function applyResize(el, drag, p) {
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    const b = drag.bounds;
    const o = drag.orig;
    const h = drag.handle;
    let x = b.x;
    let y = b.y;
    let w = b.w;
    let hh = b.h;
    if (h.includes('w')) { x = b.x + dx; w = b.w - dx; }
    if (h.includes('e')) { w = b.w + dx; }
    if (h.includes('n')) { y = b.y + dy; hh = b.h - dy; }
    if (h.includes('s')) { hh = b.h + dy; }
    const minSize = 10;
    if (w < minSize) { if (h.includes('w')) x -= (minSize - w); w = minSize; }
    if (hh < minSize) { if (h.includes('n')) y -= (minSize - hh); hh = minSize; }
    x = Math.round(x); y = Math.round(y); w = Math.round(w); hh = Math.round(hh);

    if (o.type === 'text') {
      const scale = (h.includes('n') || h.includes('s')) ? hh / Math.max(1, b.h) : w / Math.max(1, b.w);
      el.fontSize = clamp(Math.round(o.fontSize * scale), 8, 400);
      el.x = x;
      el.y = y;
    } else if (o.type === 'line') {
      if (h === 'start') { el.x1 = Math.round(p.x); el.y1 = Math.round(p.y); }
      else if (h === 'end') { el.x2 = Math.round(p.x); el.y2 = Math.round(p.y); }
      else {
        const sx = b.w > 1 ? w / b.w : 1;
        const sy = b.h > 1 ? hh / b.h : 1;
        el.x1 = Math.round(x + (o.x1 - b.x) * sx);
        el.x2 = Math.round(x + (o.x2 - b.x) * sx);
        el.y1 = Math.round(y + (o.y1 - b.y) * sy);
        el.y2 = Math.round(y + (o.y2 - b.y) * sy);
      }
    } else if (o.type === 'qr') {
      const horiz = h.includes('w') || h.includes('e');
      const vert = h.includes('n') || h.includes('s');
      let side = horiz && vert ? Math.max(w, hh) : (horiz ? w : hh);
      side = Math.max(minSize, qrMinSize(o), side);
      el.w = side;
      el.h = side;
      el.x = horiz ? (h.includes('w') ? b.x + b.w - side : b.x) : b.x;
      el.y = vert ? (h.includes('n') ? b.y + b.h - side : b.y) : b.y;
    } else {
      el.x = x;
      el.y = y;
      el.w = w;
      el.h = hh;
    }
    if (o.type !== 'line' && o.rotation) {
      const oldB = b;
      const newB = elementBounds(el);
      const origCenter = Geometry.boundsCenter(oldB);
      const newCenter = Geometry.boundsCenter(newB);
      const oldAnchor = {
        x: h.includes('w') ? oldB.x + oldB.w : oldB.x,
        y: h.includes('n') ? oldB.y + oldB.h : oldB.y,
      };
      const newAnchor = {
        x: h.includes('w') ? newB.x + newB.w : newB.x,
        y: h.includes('n') ? newB.y + newB.h : newB.y,
      };
      const fixed = Geometry.rotatePoint(oldAnchor.x, oldAnchor.y, origCenter.x, origCenter.y, o.rotation);
      const moved = Geometry.rotatePoint(newAnchor.x, newAnchor.y, newCenter.x, newCenter.y, o.rotation);
      el.x = Math.round(el.x + fixed.x - moved.x);
      el.y = Math.round(el.y + fixed.y - moved.y);
    }
  }

  function onPointerMove(ev) {
    if (ev.pointerType === 'touch' && activeTouchPoints.has(ev.pointerId)) {
      activeTouchPoints.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    }
    if (pinchGesture) {
      if (activeTouchPoints.size >= 2) {
        const pts = Array.from(activeTouchPoints.values()).slice(0, 2);
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        setZoomPercent(View.pinchZoom(pinchGesture.startZoom, pinchGesture.startDist, dist));
        const rect = canvas.getBoundingClientRect();
        const clientX = rect.left + pinchGesture.designPoint.x * rect.width / canvas.width;
        const clientY = rect.top + pinchGesture.designPoint.y * rect.height / canvas.height;
        const scroll = $('canvas-scroll');
        scroll.scrollLeft += clientX - mid.x;
        scroll.scrollTop += clientY - mid.y;
      }
      ev.preventDefault();
      return;
    }
    const drag = state.activeDrag;
    if (!drag) {
      const p = eventPoint(ev);
      const selected = selectedElements();
      if (selected.length === 1 && !selected[0].locked) {
        const h = hitHandle(selected[0], p.x, p.y);
        const cursors = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', start: 'crosshair', end: 'crosshair' };
        canvas.style.cursor = h ? cursors[h] : (hitElement(p.x, p.y) ? 'grab' : 'default');
      } else {
        canvas.style.cursor = hitElement(p.x, p.y) ? 'grab' : 'default';
      }
      return;
    }
    if (drag.pointerId != null && ev.pointerId !== drag.pointerId) return;
    if (drag.mode === 'pan') {
      const scroll = $('canvas-scroll');
      scroll.scrollLeft = drag.scrollLeft - (ev.clientX - drag.startClientX);
      scroll.scrollTop = drag.scrollTop - (ev.clientY - drag.startClientY);
      return;
    }
    if (drag.mode === 'marquee') {
      const p = eventPoint(ev);
      state.marquee = { x0: drag.startX, y0: drag.startY, x1: p.x, y1: p.y };
      scheduleDraw();
      return;
    }
    const p = eventPoint(ev);
    if (drag.mode === 'move') {
      applyMoveDrag(drag, p);
      updateDragReadout();
      scheduleDraw();
      return;
    }
    const el = state.design.elements.find((e) => e.id === drag.orig.id);
    if (!el || el.locked) return;
    let localP = p;
    if (drag.orig.rotation) {
      localP = Geometry.rotatePoint(p.x, p.y, drag.origCenter.x, drag.origCenter.y, -drag.orig.rotation);
    }
    applyResize(el, drag, localP);
    updateDragReadout();
    scheduleDraw();
  }

  function onPointerUp(ev) {
    flushScheduledDraw();
    hideDragReadout();
    if (ev.pointerType === 'touch') {
      activeTouchPoints.delete(ev.pointerId);
      if (pinchGesture) {
        if (activeTouchPoints.size < 2) {
          pinchGesture = null;
          canvas.classList.remove('dragging');
          try { canvas.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
          requestAnimationFrame(updateRulers);
          drawEditor();
        }
        return;
      }
    }
    const drag = state.activeDrag;
    if (!drag) return;
    if (drag.pointerId != null && ev.pointerId !== drag.pointerId) return;
    try { canvas.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    state.activeDrag = null;
    state.snapGuides = null;
    canvas.classList.remove('dragging');
    if (drag.mode === 'pan') { canvas.style.cursor = ''; return; }
    if (drag.mode === 'marquee') {
      const m = state.marquee;
      state.marquee = null;
      if (m) {
        const x0 = Math.min(m.x0, m.x1);
        const y0 = Math.min(m.y0, m.y1);
        const x1 = Math.max(m.x0, m.x1);
        const y1 = Math.max(m.y0, m.y1);
        const hits = new Set();
        for (const el of state.design.elements) {
          if (el.visible === false || el.locked) continue;
          const b = elementAABB(el);
          if (b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0) {
            for (const id of groupMemberIds(el)) hits.add(id);
          }
        }
        setSelectedIds([...(drag.baseIds || []), ...hits]);
      }
      drawEditor();
      renderInspector();
      renderLayers();
      updateToolbar();
      return;
    }
    const before = state.before;
    state.before = null;
    pushUndo(before);
    refreshEditor();
  }

  // ---- Inspector -----------------------------------------------------------

  function renderInspector() {
    const panel = $('inspector');
    const empty = $('inspector-empty');
    const selected = selectedElements();
    if (!selected.length) {
      panel.classList.add('hidden');
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');
    panel.classList.remove('hidden');
    if (selected.length > 1) {
      renderMultiInspector(selected);
      return;
    }
    const el = selected[0];
    const title = el.type === 'qr' ? 'QR code' : el.type[0].toUpperCase() + el.type.slice(1);
    const nodes = [
      h('div', { class: 'inspector-title' },
        h('span', {}, title),
        h('span', { class: 'pill' }, el.id.slice(0, 6))),
    ];

    if (el.type === 'text') {
      nodes.push(fieldComponent('Text', 'text', el.text, { type: 'textarea', rows: 3 }));
      nodes.push(grid('field-grid two', [
        fieldComponent('Font', 'fontFamily', el.fontFamily, { type: 'select', options: FONTS }),
        fieldComponent('Size px', 'fontSize', el.fontSize, { min: 8, max: 400, step: 1 }),
      ]));
      nodes.push(grid('field-grid two', [
        fieldComponent('Align', 'align', el.align, { type: 'select', options: [['left', 'Left'], ['center', 'Center'], ['right', 'Right']] }),
        fieldComponent('X', 'x', el.x, { step: 1 }),
      ]));
      nodes.push(grid('field-grid two', [
        fieldComponent('Y', 'y', el.y, { step: 1 }),
        fieldComponent('Wrap width', 'wrapWidth', el.wrapWidth || 0, { min: 0, max: 5000, step: 1 }),
      ]));
      nodes.push(grid('field-grid two', [
        fieldComponent('Bold', 'bold', el.bold, { type: 'checkbox' }),
        fieldComponent('Italic', 'italic', el.italic, { type: 'checkbox' }),
      ]));
    } else if (el.type === 'line') {
      nodes.push(grid('field-grid two', [
        fieldComponent('X1', 'x1', el.x1, { step: 1 }),
        fieldComponent('Y1', 'y1', el.y1, { step: 1 }),
        fieldComponent('X2', 'x2', el.x2, { step: 1 }),
        fieldComponent('Y2', 'y2', el.y2, { step: 1 }),
      ]));
      nodes.push(fieldComponent('Stroke width', 'strokeWidth', el.strokeWidth, { min: 1, max: 80, step: 1 }));
      nodes.push(h('div', { style: { display: 'flex', gap: '6px' } }, [
        button('Horizontal', { class: 'btn btn-subtle full-width', 'data-action': 'line-h' }),
        button('Vertical', { class: 'btn btn-subtle full-width', 'data-action': 'line-v' }),
      ]));
    } else if (el.type === 'qr') {
      const types = [['text', 'Text / URL'], ['wifi', 'Wi-Fi network'], ['contact', 'Contact (vCard)'], ['email', 'Email']];
      nodes.push(fieldComponent('Content type', 'qrType', el.qrType, { type: 'select', options: types }));
      const f = el.fields || {};
      if (el.qrType === 'wifi') {
        nodes.push(fieldComponent('SSID', 'fields.ssid', f.ssid || '', { type: 'text' }));
        nodes.push(fieldComponent('Password', 'fields.password', f.password || '', { type: 'password' }));
        nodes.push(fieldComponent('Security', 'fields.security', f.security || 'WPA', { type: 'select', options: [['WPA', 'WPA/WPA2'], ['WEP', 'WEP'], ['nopass', 'None']] }));
        nodes.push(button('Show password', { class: 'btn btn-subtle full-width', 'data-action': 'toggle-password' }));
        nodes.push(fieldComponent('Hidden network', 'fields.hidden', !!f.hidden, { type: 'checkbox' }));
      } else if (el.qrType === 'contact') {
        nodes.push(fieldComponent('Name', 'fields.name', f.name || '', { type: 'text' }));
        nodes.push(fieldComponent('Organisation', 'fields.org', f.org || '', { type: 'text' }));
        nodes.push(fieldComponent('Job title', 'fields.title', f.title || '', { type: 'text' }));
        nodes.push(fieldComponent('Phone', 'fields.phone', f.phone || '', { type: 'text' }));
        nodes.push(fieldComponent('Email', 'fields.email', f.email || '', { type: 'text' }));
      } else if (el.qrType === 'email') {
        nodes.push(fieldComponent('To', 'fields.to', f.to || '', { type: 'text' }));
        nodes.push(fieldComponent('Subject', 'fields.subject', f.subject || '', { type: 'text' }));
        nodes.push(fieldComponent('Body', 'fields.body', f.body || '', { type: 'textarea', rows: 2 }));
      } else {
        nodes.push(fieldComponent('Text / URL', 'data', el.data, { type: 'textarea', rows: 2 }));
      }
      nodes.push(grid('field-grid two', [
        fieldComponent('Error correction', 'ecl', el.ecl, { type: 'select', options: [['L', 'L (7%)'], ['M', 'M (15%)'], ['Q', 'Q (25%)'], ['H', 'H (30%)']] }),
        fieldComponent('Size px', 'w', el.w, { min: 20, max: 1200, step: 1 }),
      ]));
      nodes.push(grid('field-grid two', [
        fieldComponent('X', 'x', el.x, { step: 1 }),
        fieldComponent('Y', 'y', el.y, { step: 1 }),
      ]));
      const qrInfo = getQrInfo(el);
      nodes.push(h('div', { class: 'field' },
        h('span', {}, 'Encoded payload'),
        h('div', { class: 'glyph-preview qr-payload-preview' }, qrInfo.payload || '(empty)')));
      nodes.push(h('div', { class: 'field' },
        h('span', {}, 'QR capacity / module size'),
        h('div', { class: (qrInfo.bad ? 'glyph-preview glyph-error qr-info-preview' : 'glyph-preview qr-info-preview') }, qrInfo.text)));
    } else if (el.type === 'image') {
      nodes.push(grid('field-grid two', [
        fieldComponent('X', 'x', el.x, { step: 1 }),
        fieldComponent('Y', 'y', el.y, { step: 1 }),
        fieldComponent('Width', 'w', el.w, { min: 4, step: 1 }),
        fieldComponent('Height', 'h', el.h, { min: 4, step: 1 }),
      ]));
      nodes.push(fieldComponent('Fit', 'fit', el.fit || 'fill', { type: 'select', options: [['fill', 'Fill'], ['contain', 'Contain'], ['cover', 'Cover']] }));
      nodes.push(button('Replace image…', { class: 'btn btn-subtle full-width', 'data-action': 'replace-image' }));
    } else {
      nodes.push(grid('field-grid two', [
        fieldComponent('X', 'x', el.x, { step: 1 }),
        fieldComponent('Y', 'y', el.y, { step: 1 }),
        fieldComponent('Width', 'w', el.w, { min: 4, step: 1 }),
        fieldComponent('Height', 'h', el.h, { min: 4, step: 1 }),
      ]));
      nodes.push(fieldComponent('Stroke width', 'strokeWidth', el.strokeWidth, { min: 0, max: 80, step: 1 }));
      if (el.type === 'rect') nodes.push(fieldComponent('Corner radius', 'radius', el.radius || 0, { min: 0, max: 500, step: 1 }));
      nodes.push(fieldComponent('Solid fill', 'fill', !!el.fill, { type: 'checkbox' }));
    }
    if (el.type !== 'line') {
      nodes.push(fieldComponent('Rotation°', 'rotation', el.rotation || 0, { min: -360, max: 360, step: 1 }));
    }
    if (el.locked) nodes.push(h('p', { class: 'hint' }, 'This element is locked. Unlock it in Layers to edit.'));
    panel.replaceChildren(...nodes);
    bindInspector(el);
  }

  function renderMultiInspector(list) {
    const panel = $('inspector');
    const allGrouped = list.every((el) => el.groupId && el.groupId === list[0].groupId);
    const nodes = [
      h('div', { class: 'inspector-title' },
        h('span', {}, `${list.length} elements selected`),
        h('span', { class: 'pill' }, allGrouped ? 'group' : 'multi')),
      grid('inspector-grid two', [
        button('Group', { class: 'btn btn-subtle', 'data-action': 'group' }),
        button('Ungroup', { class: 'btn btn-subtle', 'data-action': 'ungroup', disabled: !list.some((el) => el.groupId) }),
        button('Rotate 90°', { class: 'btn btn-subtle', 'data-action': 'rotate' }),
        button('Duplicate', { class: 'btn btn-subtle', 'data-action': 'duplicate' }),
      ]),
      h('div', { class: 'field' }, h('span', {}, 'Align')),
      grid('inspector-grid three', [
        button('Left', { class: 'btn btn-subtle', 'data-action': 'align-left' }),
        button('Center', { class: 'btn btn-subtle', 'data-action': 'align-center-h' }),
        button('Right', { class: 'btn btn-subtle', 'data-action': 'align-right' }),
        button('Top', { class: 'btn btn-subtle', 'data-action': 'align-top' }),
        button('Middle', { class: 'btn btn-subtle', 'data-action': 'align-middle' }),
        button('Bottom', { class: 'btn btn-subtle', 'data-action': 'align-bottom' }),
      ]),
      grid('inspector-grid two', [
        button('Bring front', { class: 'btn btn-subtle', 'data-action': 'bring-front' }),
        button('Send back', { class: 'btn btn-subtle', 'data-action': 'send-back' }),
        button('Copy', { class: 'btn btn-subtle', 'data-action': 'copy' }),
        button('Paste', { class: 'btn btn-subtle', 'data-action': 'paste' }),
      ]),
      button('Delete selection', { class: 'btn btn-subtle full-width', 'data-action': 'delete' }),
    ];
    panel.replaceChildren(...nodes);
    bindInspectorActions(null);
  }

  function bindInspector(el) {
    const panel = $('inspector');
    panel.querySelectorAll('[data-prop]').forEach((input) => {
      if (el.locked) input.disabled = true;
      const prop = input.dataset.prop;
      const numeric = input.type === 'number' || input.type === 'range';
      const read = () => {
        if (input.type === 'checkbox') return input.checked;
        if (numeric) {
          const n = Number(input.value);
          return Number.isFinite(n) ? n : 0;
        }
        return input.value;
      };
      const updateQrPreview = () => {
        if (el.type !== 'qr') return;
        const info = getQrInfo(el);
        const payloadEl = panel.querySelector('.qr-payload-preview');
        if (payloadEl) payloadEl.textContent = info.payload || '(empty)';
        const infoEl = panel.querySelector('.qr-info-preview');
        if (infoEl) {
          infoEl.textContent = info.text;
          infoEl.classList.toggle('glyph-error', info.bad);
        }
      };
      if (input.type === 'checkbox' || input.tagName === 'SELECT') {
        input.addEventListener('change', () => {
          beginFieldEdit();
          applyProperty(el, prop, read());
          commitFieldEdit();
          drawEditor();
          updateLayerListNames();
          renderLayers();
          updateToolbar();
          updateDirtyIndicator();
          if (prop === 'qrType') {
            renderInspector();
            const next = panel.querySelector('[data-prop="qrType"]');
            if (next) next.focus();
          } else if (el.type === 'qr') {
            updateQrPreview();
          }
        });
      } else {
        input.addEventListener('focus', beginFieldEdit);
        input.addEventListener('input', () => {
          if (state.fieldBefore == null) beginFieldEdit();
          applyProperty(el, prop, read());
          drawEditor();
          updateLayerListNames();
          updateQrPreview();
          updateDirtyIndicator();
        });
        input.addEventListener('change', () => {
          commitFieldEdit();
          renderLayers();
          updateDirtyIndicator();
        });
        input.addEventListener('blur', () => { commitFieldEdit(); });
      }
    });
    bindInspectorActions(el);
  }

  function bindInspectorActions(el) {
    const panel = $('inspector');
    panel.querySelectorAll('[data-action]').forEach((btn) => {
      if (el && el.locked) btn.disabled = true;
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'toggle-password' && el) {
          const input = panel.querySelector('[data-prop="fields.password"]');
          if (input) {
            const reveal = input.type === 'password';
            input.type = reveal ? 'text' : 'password';
            btn.textContent = reveal ? 'Hide password' : 'Show password';
          }
        } else if (action === 'replace-image' && el) {
          openImagePicker(el.id);
        } else if (action === 'line-h' || action === 'line-v') {
          if (!el) return;
          const before = snapshotDesign();
          const b = elementBounds(el);
          const cx = b.x + b.w / 2;
          const cy = b.y + b.h / 2;
          if (action === 'line-h') { el.x1 = b.x; el.x2 = b.x + b.w; el.y1 = cy; el.y2 = cy; }
          else { el.x1 = cx; el.x2 = cx; el.y1 = b.y; el.y2 = b.y + b.h; }
          pushUndo(before);
          drawEditor();
          renderInspector();
        } else if (action === 'group') groupSelected();
        else if (action === 'ungroup') ungroupSelected();
        else if (action === 'rotate') rotateSelected(90);
        else if (action.startsWith('align-')) alignSelected(action.slice(6));
        else if (action === 'bring-front') bringSelectedToEdge(true);
        else if (action === 'send-back') bringSelectedToEdge(false);
        else if (action === 'copy') copySelected();
        else if (action === 'paste') pasteClipboard();
        else if (action === 'duplicate') duplicateSelected();
        else if (action === 'delete') deleteSelected();
      });
    });
  }

  function applyProperty(el, prop, value) {
    if (prop.startsWith('fields.')) {
      const key = prop.slice(7);
      el.fields = el.fields || {};
      el.fields[key] = value;
      return;
    }
    const intProps = ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'fontSize', 'strokeWidth', 'radius', 'wrapWidth', 'rotation'];
    if (intProps.includes(prop)) {
      value = Math.round(Number(value));
      if (!Number.isFinite(value)) value = 0;
    }
    if (prop === 'rotation') {
      el.rotation = Geometry.normalizeDegrees(value);
      return;
    }
    if (prop === 'w' && el.type === 'qr') {
      el.w = clamp(value || 20, qrMinSize(el), 1200);
      el.h = el.w;
      return;
    }
    if (prop === 'fit' && el.type === 'image') value = ['contain', 'cover', 'fill'].includes(value) ? value : 'fill';
    if (prop === 'fontSize') value = clamp(value || 8, 8, 400);
    if (prop === 'strokeWidth') value = clamp(value || 0, 0, 100);
    if (prop === 'radius') value = clamp(value || 0, 0, 500);
    if (prop === 'w' || prop === 'h') value = Math.max(4, value);
    if (prop === 'wrapWidth') value = Math.max(0, value);
    el[prop] = value;
    if (el.type === 'qr') {
      const min = qrMinSize(el);
      if (el.w < min || el.h < min) { el.w = min; el.h = min; }
    }
  }

  function updateLayerListNames() {
    for (const el of selectedElements()) {
      const row = document.querySelector(`.layer-row[data-id="${window.CSS && CSS.escape ? CSS.escape(el.id) : el.id}"] .layer-name`);
      if (row) row.textContent = layerLabel(el);
    }
  }

  function layerLabel(el) {
    if (el.type === 'text') {
      const t = String(el.text || 'Text').split('\n')[0].slice(0, 24);
      return t || 'Text';
    }
    if (el.type === 'qr') return 'QR · ' + (el.qrType || 'text');
    if (el.type === 'image') return el.name || 'Image';
    return el.type[0].toUpperCase() + el.type.slice(1);
  }

  function renderLayers() {
    const list = $('layer-list');
    $('layer-count').textContent = state.design.elements.length ? String(state.design.elements.length) : '';
    if (!state.design.elements.length) {
      list.replaceChildren(h('div', { class: 'empty-state', style: { padding: '14px' } }, h('p', {}, 'No elements yet')));
      return;
    }
    const active = document.activeElement;
    let focusInfo = null;
    if (active instanceof HTMLElement && list.contains(active)) {
      for (const key of ['layerSelect', 'layerVisible', 'layerLock', 'layerMove']) {
        if (active.dataset[key] != null) {
          focusInfo = { key, value: active.dataset[key], dir: active.dataset.dir };
          break;
        }
      }
    }
    const order = state.design.elements.map((e, i) => ({ e, i })).reverse();
    list.replaceChildren(...order.map(({ e, i }) => h('div', {
      class: 'layer-row' + (isSelected(e.id) ? ' active' : '') + (e.visible === false ? ' hidden-layer' : '') + (e.locked ? ' locked-layer' : ''),
      dataset: { id: e.id },
    }, [
      h('button', {
        class: 'layer-name', type: 'button', 'data-layer-select': e.id,
        'aria-current': isSelected(e.id) ? 'true' : null,
      }, layerLabel(e)),
      h('span', { class: 'layer-kind' }, e.groupId ? 'group' : e.type),
      h('span', { class: 'layer-btns' }, [
        h('button', { type: 'button', title: e.visible === false ? 'Show layer' : 'Hide layer', 'aria-label': e.visible === false ? 'Show layer' : 'Hide layer', 'aria-pressed': e.visible === false ? 'false' : 'true', 'data-layer-visible': e.id }, icon(e.visible === false ? 'eye-off' : 'eye', 15)),
        h('button', { type: 'button', title: e.locked ? 'Unlock layer' : 'Lock layer', 'aria-label': e.locked ? 'Unlock layer' : 'Lock layer', 'aria-pressed': e.locked ? 'true' : 'false', 'data-layer-lock': e.id }, icon(e.locked ? 'lock' : 'unlock', 15)),
        h('button', { type: 'button', title: 'Move up', 'aria-label': 'Move layer up', 'data-layer-move': e.id, 'data-dir': '1', disabled: i === state.design.elements.length - 1 }, icon('arrow-up', 15)),
        h('button', { type: 'button', title: 'Move down', 'aria-label': 'Move layer down', 'data-layer-move': e.id, 'data-dir': '-1', disabled: i === 0 }, icon('arrow-down', 15)),
      ]),
    ])));
    if (focusInfo) {
      const attrMap = { layerSelect: 'layer-select', layerVisible: 'layer-visible', layerLock: 'layer-lock', layerMove: 'layer-move' };
      const esc = (value) => window.CSS && CSS.escape ? CSS.escape(value) : value;
      let selector = `[data-${attrMap[focusInfo.key]}="${esc(focusInfo.value)}"]`;
      if (focusInfo.key === 'layerMove' && focusInfo.dir) selector += `[data-dir="${esc(focusInfo.dir)}"]`;
      const next = list.querySelector(selector);
      if (next instanceof HTMLElement) next.focus({ preventScroll: true });
    }
  }

  // ---- Library persistence --------------------------------------------------

  function updateDirtyIndicator() {
    state.dirty = snapshotDesign() !== state.savedSnapshot;
    const chip = $('canvas-dims');
    chip.classList.toggle('dirty', state.dirty);
    chip.title = state.dirty ? 'Unsaved changes' : 'Saved';
    const saveBtn = $('btn-save');
    if (saveBtn) saveBtn.textContent = state.dirty ? 'Save •' : 'Save';
    scheduleAutosave();
  }

  function updateToolbar() {
    $('btn-undo').disabled = state.undo.length === 0;
    $('btn-redo').disabled = state.redo.length === 0;
    const selected = selectedElements();
    const unlocked = selected.filter((el) => !el.locked);
    $('btn-duplicate').disabled = !unlocked.length;
    $('btn-delete').disabled = !unlocked.length;
    $('btn-group').disabled = unlocked.length < 2;
    $('btn-ungroup').disabled = !selected.some((el) => el.groupId && !el.locked);
    $('btn-rotate').disabled = !unlocked.length;
    const multiBtn = $('btn-select-multi');
    if (multiBtn) { multiBtn.classList.toggle('active', state.multiSelect); multiBtn.setAttribute('aria-pressed', String(state.multiSelect)); }
    const snap = $('btn-toggle-snap');
    const rulers = $('btn-toggle-rulers');
    const margins = $('btn-toggle-margins');
    if (snap) { snap.classList.toggle('active', state.snapEnabled); snap.setAttribute('aria-pressed', String(state.snapEnabled)); }
    if (rulers) { rulers.classList.toggle('active', state.showRulers); rulers.setAttribute('aria-pressed', String(state.showRulers)); }
    if (margins) { margins.classList.toggle('active', state.showMargins); margins.setAttribute('aria-pressed', String(state.showMargins)); }
    const pairs = [
      ['m-btn-group', 'btn-group'], ['m-btn-ungroup', 'btn-ungroup'], ['m-btn-rotate', 'btn-rotate'],
    ];
    for (const [mobileId, desktopId] of pairs) {
      const mobile = $(mobileId);
      const desktop = $(desktopId);
      if (mobile && desktop) mobile.disabled = desktop.disabled;
    }
    const mobileMulti = $('m-btn-select-multi');
    if (mobileMulti) { mobileMulti.classList.toggle('active', state.multiSelect); mobileMulti.setAttribute('aria-pressed', String(state.multiSelect)); }
    syncPreviewButtons();
    const toggles = [['m-btn-snap', state.snapEnabled], ['m-btn-rulers', state.showRulers], ['m-btn-margins', state.showMargins]];
    for (const [id, on] of toggles) {
      const btn = $(id);
      if (btn) { btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', String(on)); }
    }
    const nudge = $('mobile-nudge');
    if (nudge) {
      nudge.classList.toggle('hidden', unlocked.length === 0);
      nudge.querySelectorAll('[data-nudge]').forEach((btn) => { btn.disabled = unlocked.length === 0; });
    }
  }

  async function loadLabels() {
    try {
      state.labels = await api('GET', '/api/labels');
      renderLabels();
      return true;
    } catch (err) {
      toast(err.message, 'error');
      renderLabels();
      return false;
    }
  }

  function renderLabels() {
    const list = $('label-list');
    if (!state.labels.length) {
      list.replaceChildren(h('div', { class: 'empty-state', style: { padding: '16px 10px' } }, h('p', {}, 'No saved labels yet.')));
      return;
    }
    list.replaceChildren(...state.labels.map((l) => h('div', {
      class: 'label-row' + (l.id === state.labelId ? ' active' : ''),
      dataset: { labelId: l.id },
    }, [
      h('button', { class: 'label-open', type: 'button', 'data-label-open': l.id }, [
        h('span', { class: 'label-title' }, l.name),
        h('span', { class: 'label-meta' }, `${fmtNumber(l.length_mm)} × ${fmtNumber(l.width_mm)} mm · ${fmtTime(l.updated_ms)}`),
      ]),
      h('span', { class: 'label-actions' }, [
        h('button', { type: 'button', title: 'Print this saved label', 'aria-label': 'Print saved label', 'data-label-print': l.id }, icon('print', 15)),
        h('button', { type: 'button', title: 'Delete saved label', 'aria-label': 'Delete saved label', class: 'danger', 'data-label-delete': l.id }, icon('close', 15)),
      ]),
    ])));
  }

  async function saveLabel() {
    if (state.busy.save) return null;
    state.lastActionError = '';
    state.busy.save = true;
    $('btn-save').disabled = true;
    const name = labelNameInput.value.trim() || 'Untitled Label';
    labelNameInput.value = name;
    state.design.name = name;
    const body = JSON.stringify(state.design);
    let saved = null;
    try {
      try {
        if (state.labelId == null) {
          saved = await api('POST', '/api/labels', body);
          state.labelId = saved.id;
        } else {
          saved = await api('PUT', `/api/labels/${state.labelId}`, body);
        }
      } catch (putErr) {
        if (state.labelId != null && /not found/i.test(putErr.message)) {
          saved = await api('POST', '/api/labels', body);
          state.labelId = saved.id;
          toast('Saved as a new label (the old one no longer exists)', 'success');
        } else {
          throw putErr;
        }
      }
      state.savedSnapshot = body;
      updateDirtyIndicator();
      const refreshed = await loadLabels();
      if (refreshed) toast('Label saved', 'success');
    } catch (err) {
      state.lastActionError = 'Save failed: ' + err.message;
      toast(state.lastActionError, 'error');
      return null;
    } finally {
      state.busy.save = false;
      $('btn-save').disabled = false;
    }
    return saved;
  }

  async function loadLabel(id, options = {}) {
    const skipConfirm = !!(options && options.skipConfirm);
    state.lastActionError = '';
    if (!skipConfirm && state.dirty && !window.confirm('Discard unsaved changes and load this label?')) {
      state.lastActionError = 'Load canceled by user';
      return false;
    }
    try {
      const raw = await api('GET', `/api/labels/${id}`);
      let design = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (state.mediaLocked && state.printerMedia) {
        const source = sanitizeDesign(design);
        if (sizesCompatible(source, state.printerMedia)) {
          design = fitDesignToSize(source, state.printerMedia.width_mm, state.printerMedia.length_mm);
        } else {
          const media = state.printerMedia;
          if (!skipConfirm) {
            const msg = `Loaded label is ${fmtNumber(source.length_mm)} × ${fmtNumber(source.width_mm)} mm, but printer media is ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm. Unlock label size and load it anyway?`;
            if (!window.confirm(msg)) {
              state.lastActionError = 'Load canceled by user';
              return false;
            }
          }
          state.mediaLocked = false;
          updateMediaLockUI();
        }
      }
      state.labelId = id;
      state.undo = [];
      state.redo = [];
      state.dirty = false;
      applyDesignReplacement(design);
      renderLabels();
      toast('Loaded ' + state.design.name);
      return true;
    } catch (err) {
      state.lastActionError = 'Load failed: ' + err.message;
      toast(state.lastActionError, 'error');
      return false;
    }
  }

  function newLabel(force = false) {
    state.lastActionError = '';
    if (!force && state.dirty && !window.confirm('Discard unsaved changes and start a new label?')) {
      state.lastActionError = 'New label canceled by user';
      return false;
    }
    state.labelId = null;
    state.undo = [];
    state.redo = [];
    state.dirty = false;
    applyDesignReplacement(blankDesignForCurrentMedia());
    renderLabels();
    updateDirtyIndicator();
    return true;
  }

  async function deleteLabel(id, options = {}) {
    const skipConfirm = !!(options && options.skipConfirm);
    state.lastActionError = '';
    const meta = state.labels.find((l) => l.id === id);
    if (!meta) { state.lastActionError = `Saved label #${id} was not found`; return false; }
    if (!skipConfirm && !window.confirm(`Delete saved label "${meta.name}"?`)) {
      state.lastActionError = 'Delete canceled by user';
      return false;
    }
    try {
      await api('DELETE', `/api/labels/${id}`);
      if (state.labelId === id) newLabel(true);
      await loadLabels();
      toast('Label deleted');
      return true;
    } catch (err) {
      state.lastActionError = 'Delete failed: ' + err.message;
      toast(state.lastActionError, 'error');
      return false;
    }
  }

  async function quickPrintLabel(id, copiesOpt) {
    if (state.busy.quick === id) return null;
    state.lastActionError = '';
    state.busy.quick = id;
    try {
      const copies = clamp(Number(copiesOpt) || parseInt($('copies').value, 10) || 1, 1, 50);
      const raw = await api('GET', `/api/labels/${id}`);
      const design = sanitizeDesign(typeof raw === 'string' ? JSON.parse(raw) : raw);
      const b64 = await exportPngBase64(design);
      if (state.printer && (!state.printer.connected || !state.printer.responsive)) {
        toast('Printer is offline — job will wait in the queue');
      }
      return await submitPrint(design.name || 'Saved label', id, copies, design, b64);
    } catch (err) {
      state.lastActionError = 'Print failed: ' + err.message;
      toast(state.lastActionError, 'error');
      return null;
    } finally {
      state.busy.quick = 0;
    }
  }

  // ---- Printing -------------------------------------------------------------

  async function exportPngBase64(design) {
    await validateDesignForPrint(design);
    const off = document.createElement('canvas');
    renderDesignToCanvas(off, design, false);
    const url = off.toDataURL('image/png');
    return url.slice(url.indexOf(',') + 1);
  }

  async function submitPrint(name, labelId, copies, design, pngBase64) {
    const job = await api('POST', '/api/jobs', {
      name,
      label_id: labelId || 0,
      copies,
      width_mm: Number(design.width_mm),
      length_mm: Number(design.length_mm),
      png_base64: pngBase64,
    });
    toast(`Job #${job.id} queued`, 'success');
    await refreshJobs();
    await refreshStatus();
    return job;
  }

  async function printCurrent(copiesOpt) {
    if (state.busy.print) return null;
    state.lastActionError = '';
    state.busy.print = true;
    $('btn-print').disabled = true;
    const testBtn = $('btn-print-test');
    if (testBtn) testBtn.disabled = true;
    const copies = clamp(Number(copiesOpt) || parseInt($('copies').value, 10) || 1, 1, 50);
    $('copies').value = String(copies);
    const name = labelNameInput.value.trim() || 'Untitled Label';
    state.design.name = name;
    try {
      const snapshot = JSON.parse(JSON.stringify(state.design));
      snapshot.name = name;
      snapshot.width_mm = Number(snapshot.width_mm);
      snapshot.length_mm = Number(snapshot.length_mm);
      const b64 = await exportPngBase64(snapshot);
      let job;
      try {
        job = await submitPrint(name, state.labelId, copies, snapshot, b64);
      } catch (err) {
        if (state.labelId != null && /does not exist/i.test(err.message)) {
          state.labelId = null;
          job = await submitPrint(name, 0, copies, snapshot, b64);
        } else {
          throw err;
        }
      }
      return job;
    } catch (err) {
      state.lastActionError = 'Print failed: ' + err.message;
      toast(state.lastActionError, 'error');
      return null;
    } finally {
      state.busy.print = false;
      $('btn-print').disabled = false;
      if (testBtn) testBtn.disabled = false;
    }
  }

  // ---- Queue and printer dashboard -----------------------------------------

  async function refreshJobs(showError = false) {
    try {
      state.jobs = await api('GET', '/api/jobs');
    } catch (err) {
      if (showError) toast(err.message, 'error');
      return false;
    }
    const sig = JSON.stringify(state.jobs);
    if (sig !== state.lastJobsSignature) {
      state.lastJobsSignature = sig;
      renderJobs();
    }
    return true;
  }

  function renderJobs() {
    const list = $('job-list');
    const active = state.jobs.filter((j) => j.status === 'queued' || j.status === 'printing').length;
    $('queue-badge').textContent = String(active);
    if (!state.jobs.length) {
      list.replaceChildren(h('div', { class: 'empty-state' },
        h('div', { class: 'empty-icon' }, icon('print', 22)),
        h('p', {}, 'No print jobs yet.')));
      return;
    }
    list.replaceChildren(...state.jobs.map((j) => {
      const st = j.status || 'queued';
      const actions = [];
      if (st === 'queued') actions.push(button('Cancel', { class: 'job-btn', 'data-job-action': 'cancel', 'data-job-id': j.id }));
      if (st === 'failed' || st === 'canceled') actions.push(button('Retry', { class: 'job-btn', 'data-job-action': 'retry', 'data-job-id': j.id }));
      if (st === 'printed' || st === 'failed' || st === 'canceled') actions.push(button('Reprint', { class: 'job-btn', 'data-job-action': 'reprint', 'data-job-id': j.id }));
      if (st !== 'printing') actions.push(button('Delete', { class: 'job-btn danger', 'data-job-action': 'delete', 'data-job-id': j.id }));
      const thumbImg = h('img', { alt: '', loading: 'lazy', src: `/api/jobs/${j.id}/preview.png?t=${j.updated_ms || 0}` });
      const thumbWrap = h('div', { class: 'job-thumb' }, [thumbImg]);
      thumbImg.addEventListener('error', () => { thumbImg.remove(); thumbWrap.textContent = '—'; }, { once: true });
      const totalCopies = Number(j.copies) || 1;
      const done = (st === 'printed' && !Number(j.copies_done)) ? totalCopies : clamp(Number(j.copies_done) || 0, 0, totalCopies);
      const donePct = Math.round((done / Math.max(1, totalCopies)) * 100);
      return h('div', { class: 'job-card' }, [
        thumbWrap,
        h('div', { class: 'job-main' }, [
          h('div', { class: 'job-top' }, [
            h('span', { class: 'job-name' }, `#${j.id} ${j.name || 'Label'}`),
            h('span', { class: 'job-status status-' + st }, st),
          ]),
          h('div', { class: 'job-meta' }, [
            h('span', {}, `${fmtNumber(j.length_mm)} × ${fmtNumber(j.width_mm)} mm`),
            h('span', {}, (j.copies_done > 0 && j.copies_done < j.copies) ? `${j.copies_done}/${j.copies} copies printed` : `${j.copies} ${j.copies === 1 ? 'copy' : 'copies'}`),
            h('span', { dataset: { created: String(j.created_ms || 0) } }, fmtTime(j.created_ms)),
          ]),
          h('div', { class: 'job-progress', role: 'progressbar', 'aria-label': `Job #${j.id} copy progress`, 'aria-valuemin': '0', 'aria-valuemax': String(totalCopies), 'aria-valuenow': String(done), 'aria-valuetext': `${done} of ${totalCopies} copies` },
            h('span', { class: 'job-progress-fill prog-' + st, style: { width: `${donePct}%` } })),
          j.error ? h('div', { class: 'job-error' }, j.error) : null,
          h('div', { class: 'job-actions' }, actions),
        ]),
      ]);
    }));
  }

  async function refreshStatus(showError = false) {
    try {
      state.printer = await api('GET', '/api/printer/status');
      state.serverError = '';
    } catch (err) {
      state.serverError = err.message;
      if (showError) toast(err.message, 'error');
      const pill = $('printer-pill');
      pill.className = 'printer-pill offline';
      $('printer-pill-text').textContent = 'Server unreachable';
      return false;
    }
    syncPrinterMedia();
    const sig = JSON.stringify({ ...state.printer, last_checked_ms: 0 });
    if (sig !== state.lastPrinterSignature) {
      state.lastPrinterSignature = sig;
      renderPrinter();
    }
    return true;
  }

  function printerClass(p) {
    if (!p || !p.connected) return 'offline';
    if (!p.responsive || p.print_status === 4 || p.print_status === 5) return 'standby';
    if (p.print_status === 2 || p.print_status === 3) return 'offline';
    if (p.print_status === 0 || p.print_status === 1) return 'online';
    return 'standby';
  }

  function printerLabel(p) {
    if (!p || !p.connected) return 'Printer offline';
    if (!p.responsive) return 'Not answering';
    switch (p.print_status) {
      case 0: return 'Ready';
      case 1: return 'Printing';
      case 2: return 'Error';
      case 3: return 'Canceled';
      case 4: return 'Waking…';
      case 5: return 'Busy (other host)';
      default: return `Unknown status ${p.print_status}`;
    }
  }

  const ROLL_CAPACITY = {
    '30251': 350, '30252': 350, '30254': 350, '30320': 260, '30340': 350, '99010': 350,
    '30330': 500, '30334': 1000, '30256': 300, '30323': 220, '1744907': 220,
  };

  function renderPrinter() {
    const p = state.printer;
    const pill = $('printer-pill');
    const cls = printerClass(p);
    pill.className = 'printer-pill ' + cls;
    let pillText = printerLabel(p);
    if (p && p.cached) pillText = `Offline · last seen ${fmtTime(p.last_checked_ms)}`;
    $('printer-pill-text').textContent = pillText;
    if (p && p.product) $('brand-subtitle').textContent = p.product;

    const detail = $('printer-detail');
    if (!p) {
      detail.replaceChildren(h('div', { class: 'empty-state' }, h('p', {}, 'Waiting for printer status…')));
      return;
    }
    const statusClass = cls === 'online' ? 'status-printed' : cls === 'standby' ? 'status-printing' : 'status-failed';
    const telemetry = p.responsive || p.cached;
    const stats = [
      ['Product', p.product || '—'],
      ['State', telemetry ? (p.print_status_text || '—') : 'not answering'],
      ['Media SKU', telemetry ? (p.sku || '—') : '—'],
      ['Labels left', telemetry && p.label_count != null ? String(p.label_count) : '—'],
      ['Head', telemetry ? `${p.head_dots || 672} dots` : '—'],
      ['Density', telemetry && p.density != null ? `${p.density}%` : '—'],
      ['Bay status', telemetry && p.bay_status != null ? String(p.bay_status) : '—'],
      ['Head voltage', telemetry && p.head_voltage != null ? String(p.head_voltage) : '—'],
    ];
    const card = h('div', { class: 'printer-card' }, [
      h('div', { class: 'printer-card-head' }, [
        h('div', {}, [
          h('div', { class: 'printer-title' }, p.product || 'DYMO LabelWriter'),
          h('div', { class: 'printer-sub' }, p.last_checked_ms ? `Checked ${fmtTime(p.last_checked_ms)}` : 'No status yet'),
        ]),
        h('span', { class: 'status-large ' + statusClass }, printerLabel(p)),
      ]),
      p.cached ? h('div', { class: 'cached-banner', style: { marginBottom: '9px' } }, `Showing last known printer state${p.error ? ' · ' + p.error : ''}`) : null,
      !p.cached && p.error ? h('div', { class: 'job-error', style: { marginBottom: '9px' } }, p.error) : null,
      telemetry && p.label_count != null && ROLL_CAPACITY[p.sku] ? (() => {
        const capacity = ROLL_CAPACITY[p.sku];
        const pct = Math.max(0, Math.min(100, Math.round((Number(p.label_count) || 0) / capacity * 100)));
        const tone = pct <= 15 ? ' low' : pct <= 40 ? ' medium' : '';
        return h('div', { class: 'roll-gauge' }, [
          h('div', { class: 'roll-gauge-head' }, [
            h('span', {}, 'Roll remaining'),
            h('strong', {}, `${p.label_count} / ${capacity}`),
          ]),
          h('div', { class: 'roll-bar', role: 'progressbar', 'aria-label': 'Labels remaining', 'aria-valuemin': '0', 'aria-valuemax': String(capacity), 'aria-valuenow': String(p.label_count), 'aria-valuetext': `${p.label_count} of ${capacity} labels left` },
            h('span', { class: `roll-fill${tone}`, style: { width: `${pct}%` } })),
        ]);
      })() : null,
      h('div', { class: 'stat-grid' }, stats.map(([k, v]) => h('div', { class: 'stat' }, [
        h('div', { class: 'stat-label' }, k),
        h('div', { class: 'stat-value' }, v),
      ]))),
    ]);
    detail.replaceChildren(
      card,
      h('div', { class: 'printer-note' }, 'The printer queues one job at a time. Jobs print automatically as soon as the printer is ready; failed jobs can be retried from the Queue tab.')
    );
  }

  async function handleJobAction(action, id, options = {}) {
    const skipConfirm = !!(options && options.skipConfirm);
    const busyKey = `${action}:${id}`;
    if (state.busy.job === busyKey) return false;
    state.lastActionError = '';
    state.busy.job = busyKey;
    let result = null;
    try {
      if (action === 'cancel') {
        result = await api('POST', `/api/jobs/${id}/cancel`);
        toast(`Job #${id} canceled`);
      } else if (action === 'retry') {
        result = await api('POST', `/api/jobs/${id}/retry`);
        toast(`Job #${id} queued again`, 'success');
      } else if (action === 'reprint') {
        result = await api('POST', `/api/jobs/${id}/reprint`);
        toast(`Reprint queued as job #${result.id}`, 'success');
      } else if (action === 'delete') {
        if (!skipConfirm && !window.confirm(`Delete job #${id} from history?`)) {
          state.lastActionError = 'Delete canceled by user';
          state.busy.job = '';
          return false;
        }
        await api('DELETE', `/api/jobs/${id}`);
        toast(`Job #${id} deleted`);
      }
      await refreshJobs();
      await refreshStatus();
      return { action, job: result };
    } catch (err) {
      state.lastActionError = err.message;
      toast(err.message, 'error');
      return false;
    } finally {
      state.busy.job = '';
    }
  }

  async function clearFinishedJobs(options = {}) {
    const skipConfirm = !!(options && options.skipConfirm);
    state.lastActionError = '';
    if (!skipConfirm && !window.confirm('Clear all finished/failed/canceled jobs from history?')) {
      state.lastActionError = 'Clear canceled by user';
      return null;
    }
    try {
      const res = await api('DELETE', '/api/jobs');
      toast(`Cleared ${res && res.deleted != null ? res.deleted : 0} finished jobs`);
      await refreshJobs();
      return res || { deleted: 0 };
    } catch (err) {
      state.lastActionError = err.message;
      toast(err.message, 'error');
      return null;
    }
  }

  // ---- Image upload ---------------------------------------------------------

  function openImagePicker(targetId, dropX, dropY) {
    state.imageTarget = { id: targetId || null, x: dropX, y: dropY };
    const input = $('image-input');
    input.value = '';
    input.click();
  }

  function loadImageFromFile(file, targetId, dropX, dropY, successToast) {
    if (!file || !file.type.startsWith('image/')) {
      toast('Please choose an image file', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Downscale large images to keep designs and uploads small.
        const maxDim = 1200;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (w > maxDim || h > maxDim) {
          const s = Math.min(maxDim / w, maxDim / h);
          w = Math.max(1, Math.round(w * s));
          h = Math.max(1, Math.round(h * s));
        }
        const off = document.createElement('canvas');
        off.width = w; off.height = h;
        const c = off.getContext('2d');
        const useJpeg = w * h > 250000;
        if (useJpeg) { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); }
        c.drawImage(img, 0, 0, w, h);
        const data = off.toDataURL(useJpeg ? 'image/jpeg' : 'image/png', 0.86);
        if (targetId) {
          const el = state.design.elements.find((e) => e.id === targetId);
          if (el) {
            const before = snapshotDesign();
            el.data = data;
            el.name = file.name || 'Image';
            const dims = designDims(state.design);
            const boxW = Math.min(el.w, dims.w * 0.6);
            const boxH = Math.min(el.h, dims.h * 0.7);
            const ratio = Math.min(boxW / w, boxH / h, 1);
            el.w = Math.max(20, Math.round(w * ratio));
            el.h = Math.max(20, Math.round(h * ratio));
            pushUndo(before);
            drawEditor();
            renderInspector();
            renderLayers();
            if (successToast) toast(successToast);
          }
          return;
        }
        const dims = designDims(state.design);
        const maxW = dims.w * 0.55;
        const maxH = dims.h * 0.72;
        const ratio = Math.min(maxW / w, maxH / h, 1);
        const ew = Math.max(24, Math.round(w * ratio));
        const eh = Math.max(24, Math.round(h * ratio));
        const cx = dropX == null ? dims.w / 2 : dropX;
        const cy = dropY == null ? dims.h / 2 : dropY;
        const before = snapshotDesign();
        const el = normalizeElement({
          id: uid(), type: 'image', data, name: file.name || 'Image',
          w: ew, h: eh,
          x: Math.round(clamp(cx - ew / 2, 0, Math.max(0, dims.w - ew))),
          y: Math.round(clamp(cy - eh / 2, 0, Math.max(0, dims.h - eh))),
        });
        state.design.elements.push(el);
        setSelectedIds([el.id]);
        pushUndo(before);
        drawEditor();
        renderInspector();
        renderLayers();
        updateToolbar();
        if (successToast) toast(successToast);
      };
      img.onerror = () => toast('Could not read that image', 'error');
      img.src = String(reader.result);
    };
    reader.onerror = () => toast('Could not read that file', 'error');
    reader.readAsDataURL(file);
  }

  // ---- Sizes ----------------------------------------------------------------

  function templateReferenceSize() {
    if (state.mediaLocked && state.printerMedia) {
      return { width_mm: state.printerMedia.width_mm, length_mm: state.printerMedia.length_mm };
    }
    return { width_mm: Number(state.design.width_mm), length_mm: Number(state.design.length_mm) };
  }

  function blankDesignForCurrentMedia(name = 'Untitled Label') {
    const d = blankDesign();
    d.name = name;
    if (state.mediaLocked && state.printerMedia) {
      d.width_mm = state.printerMedia.width_mm;
      d.length_mm = state.printerMedia.length_mm;
    }
    return d;
  }

  function updateMediaLockUI() {
    const row = $('size-lock-row');
    const note = $('size-lock-note');
    const btn = $('btn-toggle-size-lock');
    if (!row || !note || !btn) return;
    const media = state.printerMedia;
    if (!media) {
      row.hidden = true;
      return;
    }
    row.hidden = false;
    const locked = state.mediaLocked;
    note.textContent = `${locked ? 'Locked to printer media' : 'Printer media'}: SKU ${media.sku} · ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm`;
    btn.textContent = locked ? 'Unlock size' : 'Lock to printer';
    btn.removeAttribute('aria-pressed');
    for (const id of ['size-preset', 'label-width', 'label-length', 'btn-apply-size']) {
      const el = $(id);
      if (el) el.disabled = locked;
    }
  }

  function syncPrinterMedia() {
    const previous = state.printerMedia;
    const sku = state.printer && state.printer.sku ? String(state.printer.sku).trim() : '';
    const detected = mediaForSku(sku);
    const media = detected || (sku ? null : previous);
    const changed = !previous && !!media || (previous && media && (previous.sku !== media.sku || Number(previous.width_mm) !== Number(media.width_mm) || Number(previous.length_mm) !== Number(media.length_mm)));
    state.printerMedia = media;
    if (!media) {
      updateMediaLockUI();
      if (previous) populateTemplates();
      return;
    }
    if (!changed) {
      updateMediaLockUI();
      return;
    }
    if (state.mediaLocked) {
      const blankCurrent = state.design.elements.length === 0 && state.labelId == null;
      if (blankCurrent) {
        const name = state.design.name || 'Untitled Label';
        const next = blankDesignForCurrentMedia(name);
        state.design = next;
        state.savedSnapshot = snapshotDesign();
        state.undo = [];
        state.redo = [];
        state.selectedIds = [];
        labelNameInput.value = name;
        syncSizeControls();
        resizeCanvas();
        renderInspector();
        renderLayers();
        updateToolbar();
        updateDirtyIndicator();
      } else if (sizesCompatible(state.design, media)) {
        const wasDirty = state.dirty;
        const before = snapshotDesign();
        state.design = fitDesignToSize(state.design, media.width_mm, media.length_mm);
        if (!wasDirty) state.savedSnapshot = snapshotDesign();
        pushUndo(before);
        resizeCanvas();
        syncSizeControls();
        renderInspector();
        renderLayers();
        updateToolbar();
        updateDirtyIndicator();
        toast(`Fitted label to printer media ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm`);
      } else {
        state.mediaLocked = false;
        toast(`Printer media is ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm; current label is ${fmtNumber(state.design.length_mm)} × ${fmtNumber(state.design.width_mm)} mm — label size unlocked`, 'error');
      }
    }
    updateMediaLockUI();
    populateTemplates();
  }

  function toggleMediaSizeLock(options = {}) {
    const skipConfirm = !!(options && options.skipConfirm);
    if (!state.printerMedia) return false;
    const media = state.printerMedia;
    if (state.mediaLocked) {
      state.mediaLocked = false;
      updateMediaLockUI();
      populateTemplates();
      toast('Label size unlocked');
      return true;
    }
    const changesSize = Math.abs(Number(state.design.width_mm) - Number(media.width_mm)) > 0.01 || Math.abs(Number(state.design.length_mm) - Number(media.length_mm)) > 0.01;
    if (changesSize && !skipConfirm && !window.confirm(`Lock label size to printer media ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm and fit the current design?`)) return false;
    state.mediaLocked = true;
    if (changesSize) {
      const before = snapshotDesign();
      state.design = fitDesignToSize(state.design, media.width_mm, media.length_mm);
      pushUndo(before);
      resizeCanvas();
      syncSizeControls();
      renderInspector();
      renderLayers();
      updateToolbar();
      updateDirtyIndicator();
    }
    updateMediaLockUI();
    populateTemplates();
    toast(`Label size locked to printer media (${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm)`);
    return true;
  }

  function syncSizeControls() {
    updateSizeInputs();
    const d = state.design;
    const presets = state.config.presets || [];
    const idx = presets.findIndex((p) => Number(p.width_mm) === Number(d.width_mm) && Number(p.length_mm) === Number(d.length_mm));
    const sel = $('size-preset');
    if (idx >= 0) sel.value = String(idx);
    else sel.value = '';
    if (idx < 0 && presets.length) {
      // Add a custom option rather than losing selection.
      let custom = sel.querySelector('option[value="custom"]');
      if (!custom) {
        custom = document.createElement('option');
        custom.value = 'custom';
        sel.appendChild(custom);
      }
      custom.textContent = `Custom ${fmtNumber(d.length_mm)} × ${fmtNumber(d.width_mm)} mm`;
      sel.value = 'custom';
    }
  }

  function updateSizeInputs() {
    $('label-width').value = fmtNumber(state.design.width_mm);
    $('label-length').value = fmtNumber(state.design.length_mm);
  }

  function populatePresets() {
    const sel = $('size-preset');
    const presets = state.config.presets || [];
    const options = presets.map((p, i) => h('option', { value: String(i) }, p.name));
    options.push(h('option', { value: 'custom' }, 'Custom…'));
    sel.replaceChildren(...options);
    syncSizeControls();
  }

  function setSize(width, length, silent) {
    if (state.mediaLocked && state.printerMedia) {
      toast(`Label size is locked to printer media (${fmtNumber(state.printerMedia.length_mm)} × ${fmtNumber(state.printerMedia.width_mm)} mm); unlock size to change it`);
      updateSizeInputs();
      return false;
    }
    const cfg = state.config;
    const w = Number(width);
    const l = Number(length);
    if (!Number.isFinite(w) || !Number.isFinite(l) || w < (cfg.min_width_mm || 5) || w > (cfg.max_width_mm || 105) || l < (cfg.min_length_mm || 10) || l > (cfg.max_length_mm || 200)) {
      toast(`Size must be ${cfg.min_width_mm || 5}–${cfg.max_width_mm || 105} mm wide and ${cfg.min_length_mm || 10}–${cfg.max_length_mm || 200} mm long`, 'error');
      updateSizeInputs();
      return false;
    }
    const before = snapshotDesign();
    state.design.width_mm = w;
    state.design.length_mm = l;
    pushUndo(before);
    resizeCanvas();
    syncSizeControls();
    drawEditor();
    updateDirtyIndicator();
    const dims = designDims(state.design);
    let outside = 0;
    for (const el of state.design.elements) {
      if (el.visible === false) continue;
      const b = elementAABB(el);
      if (b.x < -0.5 || b.y < -0.5 || b.x + b.w > dims.w + 0.5 || b.y + b.h > dims.h + 0.5) outside += 1;
    }
    if (!silent) toast(`Label size set to ${fmtNumber(l)} × ${fmtNumber(w)} mm${outside ? ` · ${outside} element(s) extend outside the label` : ''}`);
    updateMediaLockUI();
    populateTemplates();
    return true;
  }

  // ---- Templates, autosave and design files ---------------------------------

  const templatePreviewCache = new Map();

  function templatePreviewDataUrl(id, ref) {
    const key = id === 'calibration' ? `${id}|${fmtNumber(ref.width_mm)}|${fmtNumber(ref.length_mm)}` : id;
    if (templatePreviewCache.has(key)) return templatePreviewCache.get(key);
    const design = id === 'calibration' ? Templates.buildForSize(id, ref) : Templates.build(id);
    if (!design) return '';
    const dims = designDims(design);
    const scale = Math.min(180 / Math.max(1, dims.w), 76 / Math.max(1, dims.h));
    const thumbDesign = fitDesignToSize(design, design.width_mm * scale, design.length_mm * scale);
    const out = document.createElement('canvas');
    renderDesignToCanvas(out, thumbDesign, false);
    const url = out.toDataURL('image/png');
    templatePreviewCache.set(key, url);
    while (templatePreviewCache.size > 80) templatePreviewCache.delete(templatePreviewCache.keys().next().value);
    return url;
  }

  function templateCard(tpl, compatible, selected, ref) {
    const [title, meta] = tpl.name.split(' — ');
    const preview = templatePreviewDataUrl(tpl.id, ref);
    return h('button', {
      type: 'button',
      class: 'template-card' + (selected ? ' active' : '') + (compatible ? '' : ' incompatible'),
      'aria-pressed': selected ? 'true' : 'false',
      'data-template-id': tpl.id,
      title: tpl.name,
    }, [
      h('span', { class: 'template-thumb' }, preview ? h('img', { src: preview, alt: '' }) : null),
      h('span', { class: 'template-name' }, title),
      h('span', { class: 'template-size' }, meta || 'current size'),
    ]);
  }

  function renderTemplateGallery(compatible, incompatible, selectedId, ref) {
    const gallery = $('template-gallery');
    if (!gallery) return;
    const nodes = [];
    for (const tpl of compatible) nodes.push(templateCard(tpl, true, tpl.id === selectedId, ref));
    if (compatible.length && incompatible.length) {
      nodes.push(h('div', { class: 'template-separator', role: 'presentation' }, '---'));
    }
    for (const tpl of incompatible) nodes.push(templateCard(tpl, false, tpl.id === selectedId, ref));
    gallery.replaceChildren(...nodes);
  }

  function populateTemplates() {
    const sel = $('template-select');
    if (!sel) return;
    const current = sel.value;
    const ref = templateReferenceSize();
    const all = Templates.list();
    const compatible = [];
    const incompatible = [];
    for (const tpl of all) {
      if (Templates.isCompatible(tpl.id, ref)) compatible.push(tpl);
      else incompatible.push(tpl);
    }
    const options = [];
    for (const tpl of compatible) options.push(h('option', { value: tpl.id, 'data-compatible': 'true' }, tpl.name));
    if (compatible.length && incompatible.length) {
      options.push(h('option', { value: '__separator', disabled: true, 'data-separator': 'true' }, '---'));
    }
    for (const tpl of incompatible) options.push(h('option', { value: tpl.id, 'data-compatible': 'false' }, tpl.name));
    sel.replaceChildren(...options);
    if (all.some((tpl) => tpl.id === current) && current !== '__separator') sel.value = current;
    else if (compatible.length) sel.value = compatible[0].id;
    else if (all.length) sel.value = all[0].id;
    renderTemplateGallery(compatible, incompatible, sel.value, ref);
  }

  function applyDesignAsUnsaved(design) {
    applyDesignReplacement(design);
    state.labelId = null;
    state.savedSnapshot = '';
    state.dirty = true;
    updateDirtyIndicator();
    scheduleAutosave();
  }

  function applyTemplate(id, options = {}) {
    const skipConfirm = !!(options && options.skipConfirm);
    const reference = templateReferenceSize();
    const compatible = Templates.isCompatible(id, reference);
    const natural = Templates.build(id);
    if (!natural) return false;
    if (!skipConfirm && state.dirty && !window.confirm('Discard unsaved changes and apply this template?')) return false;
    const naturalSizeChanged = Number(natural.width_mm) !== Number(state.design.width_mm) || Number(natural.length_mm) !== Number(state.design.length_mm);
    if (!skipConfirm && !state.dirty && (state.labelId != null || (!compatible && naturalSizeChanged))) {
      const msg = `Apply template "${natural.name}" (${fmtNumber(natural.length_mm)} × ${fmtNumber(natural.width_mm)} mm)? It will be a new unsaved label.`;
      if (!window.confirm(msg)) return false;
    }
    if (!compatible && state.mediaLocked && state.printerMedia) {
      const media = state.printerMedia;
      if (!skipConfirm) {
        const msg = `Template "${natural.name}" needs ${fmtNumber(natural.length_mm)} × ${fmtNumber(natural.width_mm)} mm, but printer media is ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm. Unlock label size and apply it anyway?`;
        if (!window.confirm(msg)) return false;
      }
      state.mediaLocked = false;
      updateMediaLockUI();
    }
    const tpl = compatible ? Templates.buildForSize(id, reference) : natural;
    applyDesignAsUnsaved(tpl);
    toast(`Applied template: ${tpl.name} · ${fmtNumber(tpl.length_mm)} × ${fmtNumber(tpl.width_mm)} mm`);
    return true;
  }

  function scheduleAutosave() {
    if (state.autosaveTimer) clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(flushAutosave, 350);
  }

  function flushAutosave() {
    if (state.autosaveTimer) { clearTimeout(state.autosaveTimer); state.autosaveTimer = 0; }
    try {
      if (!state.dirty) {
        Draft.clear();
        return;
      }
      Draft.save({
        saved_at: Date.now(),
        labelId: state.labelId,
        design: state.design,
        savedSnapshot: state.savedSnapshot,
      });
    } catch (err) {
      if (!state.autosaveErrorShown) {
        state.autosaveErrorShown = true;
        toast('Autosave failed: ' + (err && err.message ? err.message : 'browser storage is full or unavailable'), 'error');
      }
    }
  }

  function clearDraft() {
    if (state.autosaveTimer) { clearTimeout(state.autosaveTimer); state.autosaveTimer = 0; }
    try { Draft.clear(); } catch { /* storage unavailable */ }
  }

  function restoreDraftIfAny() {
    let draft = null;
    try { draft = Draft.load(); } catch { clearDraft(); return false; }
    if (!draft) return false;
    try {
      if (!draft.design || typeof draft.design !== 'object') {
        clearDraft();
        return false;
      }
      state.design = sanitizeDesign(draft.design);
      state.labelId = draft.labelId == null ? null : draft.labelId;
      state.savedSnapshot = typeof draft.savedSnapshot === 'string' ? draft.savedSnapshot : '';
      state.selectedIds = [];
      labelNameInput.value = state.design.name;
      syncSizeControls();
      resizeCanvas();
      renderInspector();
      renderLayers();
      updateToolbar();
      state.dirty = snapshotDesign() !== state.savedSnapshot;
      updateDirtyIndicator();
      return true;
    } catch {
      clearDraft();
      return false;
    }
  }

  function exportDesignJson() {
    const name = IO.safeFilename(state.design.name, 'label');
    IO.downloadText(JSON.stringify(state.design, null, 2), `${name}.label.json`, 'application/json');
    toast('Design JSON exported');
  }

  async function exportDesignPng() {
    const snapshot = cloneElement(state.design);
    try {
      const off = document.createElement('canvas');
      renderDesignToCanvas(off, snapshot, false);
      IO.downloadBlob(IO.dataUrlToBlob(off.toDataURL('image/png')), `${IO.safeFilename(snapshot.name, 'label')}.png`);
      toast('PNG exported');
    } catch (err) {
      toast('Export failed: ' + err.message, 'error');
    }
  }

  async function importDesignFile(file) {
    if (!file) return;
    try {
      const text = await IO.readFileText(file);
      const parsed = JSON.parse(text);
      const raw = parsed && parsed.design && typeof parsed.design === 'object' ? parsed.design : parsed;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.elements)) {
        throw new Error('file is not a DYMO Studio label design');
      }
      if (state.dirty && !window.confirm('Discard unsaved changes and import this label?')) return;
      let design = sanitizeDesign(raw);
      if (state.mediaLocked && state.printerMedia) {
        if (sizesCompatible(design, state.printerMedia)) {
          design = fitDesignToSize(design, state.printerMedia.width_mm, state.printerMedia.length_mm);
        } else {
          const media = state.printerMedia;
          const msg = `Imported label is ${fmtNumber(design.length_mm)} × ${fmtNumber(design.width_mm)} mm, but printer media is ${fmtNumber(media.length_mm)} × ${fmtNumber(media.width_mm)} mm. Unlock label size and import it anyway?`;
          if (!window.confirm(msg)) return;
          state.mediaLocked = false;
          updateMediaLockUI();
        }
      }
      applyDesignAsUnsaved(design);
      toast(`Imported ${design.name}`);
    } catch (err) {
      toast('Import failed: ' + err.message, 'error');
    }
  }

  async function printTestLabel() {
    if (state.busy.print) { toast('Still preparing the previous label'); return null; }
    state.lastActionError = '';
    state.busy.print = true;
    const btn = $('btn-print-test');
    if (btn) btn.disabled = true;
    try {
      const design = Templates.buildCalibration(Number(state.design.width_mm), Number(state.design.length_mm));
      design.name = 'Calibration Test';
      const b64 = await exportPngBase64(design);
      return await submitPrint(design.name, 0, 1, design, b64);
    } catch (err) {
      state.lastActionError = 'Test print failed: ' + err.message;
      toast(state.lastActionError, 'error');
      return null;
    } finally {
      state.busy.print = false;
      if (btn) btn.disabled = false;
    }
  }

  function toggleSnap() {
    state.snapEnabled = !state.snapEnabled;
    updateToolbar();
    toast(state.snapEnabled ? 'Snapping on' : 'Snapping off');
  }

  function toggleRulers() {
    state.showRulers = !state.showRulers;
    updateToolbar();
    applyZoom();
    requestAnimationFrame(updateRulers);
  }

  function toggleMargins() {
    state.showMargins = !state.showMargins;
    drawEditor();
    updateToolbar();
  }

  // ---- Event wiring ---------------------------------------------------------

  function bindEvents() {
    const mobileBackdrop = $('mobile-backdrop');
    const mobileNavButtons = Array.from(document.querySelectorAll('[data-mobile-panel]'));
    const leftPanel = $('panel-left');
    const rightPanel = $('panel-right');
    const mobileBackground = ['.topbar', '.workspace', '.mobile-nav'].map((sel) => document.querySelector(sel)).filter(Boolean);
    const mobileRightTitles = { design: 'Edit label', queue: 'Print queue', printer: 'Printer status' };
    let activeMobilePanel = null;
    let lastMobileTrigger = null;

    function setMobileBackgroundInert(inert) {
      mobileBackground.forEach((el) => {
        if (inert) el.setAttribute('inert', '');
        else el.removeAttribute('inert');
      });
    }

    function resetPanelCollapse(panel) {
      panel.classList.remove('peek');
      const btn = panel.querySelector('[data-mobile-collapse]');
      if (btn) {
        btn.textContent = '⌄';
        btn.setAttribute('aria-expanded', 'true');
        btn.setAttribute('aria-label', 'Collapse panel');
        btn.title = 'Collapse panel';
      }
    }

    function clearMobilePanel(panel) {
      panel.classList.remove('open');
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
      panel.removeAttribute('aria-labelledby');
      resetPanelCollapse(panel);
    }

    function closeMobilePanels(restoreFocus = true) {
      if (!activeMobilePanel) return;
      const focused = document.activeElement;
      [leftPanel, rightPanel].forEach((panel) => {
        if (focused instanceof HTMLElement && panel.contains(focused)) focused.blur();
        clearMobilePanel(panel);
      });
      mobileBackdrop.classList.remove('show');
      setMobileBackgroundInert(false);
      mobileNavButtons.forEach((btn) => btn.setAttribute('aria-expanded', 'false'));
      activeMobilePanel = null;
      const trigger = lastMobileTrigger;
      lastMobileTrigger = null;
      if (restoreFocus && mobileLayout.matches && trigger instanceof HTMLElement) {
        trigger.focus({ preventScroll: true });
      }
    }

    function openMobilePanelByName(name) {
      if (!mobileLayout.matches) return;
      if (activeMobilePanel === name) { closeMobilePanels(); return; }
      if (activeMobilePanel) closeMobilePanels(false);
      const trigger = mobileNavButtons.find((btn) => btn.dataset.mobilePanel === name) || document.activeElement;
      lastMobileTrigger = trigger instanceof HTMLElement ? trigger : null;
      const isLeft = name === 'elements' || name === 'saved';
      const panel = isLeft ? leftPanel : rightPanel;
      clearMobilePanel(leftPanel);
      clearMobilePanel(rightPanel);
      panel.classList.add('open');
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', isLeft ? 'mobile-sheet-title' : 'mobile-right-title');
      mobileBackdrop.classList.add('show');
      setMobileBackgroundInert(true);
      activeMobilePanel = name;
      mobileNavButtons.forEach((btn) => btn.setAttribute('aria-expanded', btn.dataset.mobilePanel === name ? 'true' : 'false'));

      if (isLeft) {
        $('mobile-sheet-title').textContent = name === 'saved' ? 'Saved labels' : 'Elements & labels';
        if (name === 'saved') {
          requestAnimationFrame(() => {
            const section = $('section-saved');
            if (section) {
              const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
              section.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
            }
          });
        } else {
          panel.scrollTop = 0;
        }
      } else {
        const tab = document.querySelector(`.tab[data-tab="${name}"]`);
        if (tab) selectTab(tab);
        $('mobile-right-title').textContent = mobileRightTitles[name] || 'Edit label';
      }
      const focusPanel = () => {
        if (panel.classList.contains('open') && !panel.contains(document.activeElement)) {
          panel.focus({ preventScroll: true });
        }
      };
      focusPanel();
      requestAnimationFrame(focusPanel);
      setTimeout(focusPanel, 60);
    }

    window.addEventListener('keydown', (ev) => {
      if (state.printPreview) {
        if (ev.key === 'Escape') { ev.preventDefault(); togglePrintPreview(); }
        return;
      }
      if (ev.key === 'Escape' && activeMobilePanel) {
        ev.preventDefault();
        closeMobilePanels();
        return;
      }
      if (ev.key === 'Escape' && !$('context-menu').hidden) {
        ev.preventDefault();
        closeContextMenu(true);
        return;
      }
      const t = ev.target;
      if (t && t.closest && t.closest('#context-menu')) return;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        if (typing && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        saveLabel();
        return;
      }
      if (typing) return;
      if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'z') {
        ev.preventDefault(); undo(); return;
      }
      if (mod && (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase() === 'z'))) {
        ev.preventDefault(); redo(); return;
      }
      if (mod && ev.key.toLowerCase() === 'a') {
        ev.preventDefault(); selectAll(); return;
      }
      if (mod && ev.key.toLowerCase() === 'c') {
        ev.preventDefault(); copySelected(); return;
      }
      if (mod && ev.key.toLowerCase() === 'x') {
        ev.preventDefault(); cutSelected(); return;
      }
      if (mod && ev.key.toLowerCase() === 'g') {
        ev.preventDefault();
        if (ev.shiftKey) ungroupSelected(); else groupSelected();
        return;
      }
      if (mod && ev.key.toLowerCase() === 'd') {
        ev.preventDefault(); duplicateSelected(); return;
      }
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        if (state.selectedIds.length) { ev.preventDefault(); deleteSelected(); }
        return;
      }
      if (ev.key === 'Escape') {
        if (state.pendingPlaceType) { clearPendingPlace(); return; }
        clearSelection();
        return;
      }
      if (state.selectedIds.length && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) {
        ev.preventDefault();
        const step = ev.shiftKey ? 10 : 1;
        if (ev.key === 'ArrowLeft') nudgeSelected(-step, 0);
        else if (ev.key === 'ArrowRight') nudgeSelected(step, 0);
        else if (ev.key === 'ArrowUp') nudgeSelected(0, -step);
        else if (ev.key === 'ArrowDown') nudgeSelected(0, step);
      }
    });

    canvas.addEventListener('click', (ev) => {
      if (!state.pendingPlaceType) return;
      const p = eventPoint(ev);
      const type = state.pendingPlaceType;
      clearPendingPlace();
      addElement(type, p.x, p.y);
    });
    canvas.addEventListener('keydown', (ev) => {
      if (!state.pendingPlaceType) return;
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      const dims = designDims(state.design);
      const type = state.pendingPlaceType;
      clearPendingPlace();
      addElement(type, dims.w / 2, dims.h / 2);
    });
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('lostpointercapture', (ev) => {
      const drag = state.activeDrag;
      if (!drag || (drag.pointerId != null && ev.pointerId !== drag.pointerId)) return;
      state.activeDrag = null;
      canvas.classList.remove('dragging');
      canvas.style.cursor = '';
      hideDragReadout();
      flushScheduledDraw();
      if (drag.mode === 'move' || drag.mode === 'resize') {
        const before = state.before;
        state.before = null;
        state.snapGuides = null;
        pushUndo(before);
        refreshEditor();
      } else {
        state.before = null;
        state.snapGuides = null;
        state.marquee = null;
        drawEditor();
      }
    });
    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const p = eventPoint(ev);
      const hit = hitElement(p.x, p.y);
      showContextMenu(ev.clientX, ev.clientY, hit);
    });
    let longPressTimer = 0;
    let longPressStart = null;
    const cancelLongPress = () => {
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = 0; }
      longPressStart = null;
    };
    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType !== 'touch' || !ev.isPrimary) return;
      const p = eventPoint(ev);
      const hit = hitElement(p.x, p.y);
      if (!hit) return;
      longPressStart = { x: ev.clientX, y: ev.clientY };
      longPressTimer = setTimeout(() => {
        longPressTimer = 0;
        state.activeDrag = null;
        state.before = null;
        state.snapGuides = null;
        canvas.classList.remove('dragging');
        canvas.style.cursor = '';
        showContextMenu(longPressStart ? longPressStart.x : ev.clientX, longPressStart ? longPressStart.y : ev.clientY, hit);
      }, 550);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!longPressTimer || !longPressStart) return;
      if (Math.hypot(ev.clientX - longPressStart.x, ev.clientY - longPressStart.y) > 8) cancelLongPress();
    });
    canvas.addEventListener('pointerup', cancelLongPress);
    canvas.addEventListener('pointercancel', cancelLongPress);
    const contextMenu = $('context-menu');
    contextMenu.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-context-action]');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.contextAction;
      closeContextMenu();
      runContextAction(action);
    });
    contextMenu.addEventListener('keydown', (ev) => {
      const items = Array.from(contextMenu.querySelectorAll('.context-item:not(:disabled)'));
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      let next = -1;
      if (ev.key === 'ArrowDown') next = (idx + 1) % items.length;
      else if (ev.key === 'ArrowUp') next = (idx - 1 + items.length) % items.length;
      else if (ev.key === 'Home') next = 0;
      else if (ev.key === 'End') next = items.length - 1;
      else if (ev.key === 'Escape') {
        ev.preventDefault(); ev.stopPropagation(); closeContextMenu(true); return;
      } else if (ev.key === 'Tab') {
        ev.preventDefault(); ev.stopPropagation(); closeContextMenu(true); return;
      }
      if (next >= 0) { ev.preventDefault(); ev.stopPropagation(); items[next].focus(); }
    });
    document.addEventListener('pointerdown', (ev) => {
      if (!contextMenu.hidden && !contextMenu.contains(ev.target)) closeContextMenu();
    });
    window.addEventListener('blur', () => {
      closeContextMenu();
      activeTouchPoints.clear();
      pinchGesture = null;
      hideDragReadout();
      flushScheduledDraw();
    });
    window.addEventListener('resize', closeContextMenu);

    canvas.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; });
    canvas.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const p = eventPoint(ev);
      const files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length) {
        for (const file of files) {
          if (file.type.startsWith('image/')) { loadImageFromFile(file, null, p.x, p.y); break; }
        }
        return;
      }
      const type = ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '';
      if (type) addElement(type, p.x, p.y);
    });

    $('palette').addEventListener('click', (ev) => {
      if (state.printPreview) return;
      const btn = ev.target.closest('[data-add]');
      if (!btn) return;
      const type = btn.dataset.add;
      if (mobileLayout.matches) {
        setPendingPlace(type);
        closeMobilePanels();
        if (ev.detail === 0) canvas.focus({ preventScroll: true });
        return;
      }
      addElement(type);
    });
    $('palette').addEventListener('dragstart', (ev) => {
      const btn = ev.target.closest('[data-add]');
      if (!btn) return;
      ev.dataTransfer.setData('text/plain', btn.dataset.add);
      ev.dataTransfer.effectAllowed = 'copy';
    });

    $('btn-undo').addEventListener('click', undo);
    $('btn-redo').addEventListener('click', redo);
    $('btn-duplicate').addEventListener('click', duplicateSelected);
    $('btn-delete').addEventListener('click', deleteSelected);
    $('btn-group').addEventListener('click', groupSelected);
    $('btn-ungroup').addEventListener('click', ungroupSelected);
    $('btn-rotate').addEventListener('click', () => rotateSelected(90));
    $('btn-select-multi').addEventListener('click', toggleMultiSelect);
    $('btn-toggle-snap').addEventListener('click', toggleSnap);
    $('btn-toggle-rulers').addEventListener('click', toggleRulers);
    $('btn-toggle-margins').addEventListener('click', toggleMargins);
    $('btn-toggle-preview').addEventListener('click', togglePrintPreview);
    $('template-gallery').addEventListener('click', (ev) => {
      const card = ev.target.closest('[data-template-id]');
      if (!card) return;
      const sel = $('template-select');
      if (sel) sel.value = card.dataset.templateId;
      syncTemplateGallerySelection(card.dataset.templateId);
    });
    $('template-select').addEventListener('change', (ev) => syncTemplateGallerySelection(ev.target.value));
    $('m-btn-group').addEventListener('click', groupSelected);
    $('m-btn-ungroup').addEventListener('click', ungroupSelected);
    $('m-btn-rotate').addEventListener('click', () => rotateSelected(90));
    $('m-btn-select-multi').addEventListener('click', toggleMultiSelect);
    $('m-btn-snap').addEventListener('click', toggleSnap);
    $('m-btn-rulers').addEventListener('click', toggleRulers);
    $('m-btn-margins').addEventListener('click', toggleMargins);
    $('m-btn-preview').addEventListener('click', togglePrintPreview);
    $('btn-cancel-place').addEventListener('click', clearPendingPlace);
    $('btn-exit-preview').addEventListener('click', togglePrintPreview);
    $('mobile-nudge').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-nudge]');
      if (!btn) return;
      const step = Number($('nudge-step').value) || 1;
      if (btn.dataset.nudge === 'up') nudgeSelected(0, -step);
      else if (btn.dataset.nudge === 'down') nudgeSelected(0, step);
      else if (btn.dataset.nudge === 'left') nudgeSelected(-step, 0);
      else if (btn.dataset.nudge === 'right') nudgeSelected(step, 0);
    });
    $('btn-apply-template').addEventListener('click', () => {
      const applied = applyTemplate($('template-select').value);
      if (applied && mobileLayout.matches) closeMobilePanels();
    });
    $('btn-toggle-size-lock').addEventListener('click', toggleMediaSizeLock);
    $('btn-export-json').addEventListener('click', exportDesignJson);
    $('btn-export-png').addEventListener('click', exportDesignPng);
    $('btn-import-json').addEventListener('click', () => {
      const input = $('import-input');
      input.value = '';
      input.click();
    });
    $('import-input').addEventListener('change', (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (file) importDesignFile(file);
    });
    $('import-input').addEventListener('cancel', () => { $('import-input').value = ''; });
    $('btn-print-test').addEventListener('click', printTestLabel);
    $('btn-new').addEventListener('click', () => newLabel());
    $('btn-save').addEventListener('click', saveLabel);
    $('btn-print').addEventListener('click', printCurrent);
    $('btn-refresh-labels').addEventListener('click', () => loadLabels().then((ok) => { if (ok) toast('Saved labels refreshed'); }));
    $('btn-refresh-jobs').addEventListener('click', () => refreshJobs(true).then((ok) => { if (ok) toast('Queue refreshed'); }));
    $('btn-refresh-printer').addEventListener('click', () => refreshStatus(true).then((ok) => { if (ok) toast('Printer status refreshed'); }));
    $('btn-apply-size').addEventListener('click', () => setSize($('label-width').value, $('label-length').value));
    for (const id of ['label-width', 'label-length']) {
      $(id).addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); setSize($('label-width').value, $('label-length').value); }
      });
    }
    $('size-preset').addEventListener('change', (ev) => {
      const value = ev.target.value;
      if (value === 'custom') {
        toast('Enter custom width/length below, then click Apply size');
        $('label-width').focus();
        return;
      }
      const p = state.config.presets[Number(value)];
      if (p) {
        $('label-width').value = fmtNumber(p.width_mm);
        $('label-length').value = fmtNumber(p.length_mm);
        setSize(p.width_mm, p.length_mm);
      }
    });
    labelNameInput.addEventListener('focus', beginFieldEdit);
    labelNameInput.addEventListener('input', () => {
      state.design.name = labelNameInput.value;
      state.dirty = true;
      updateDirtyIndicator();
    });
    labelNameInput.addEventListener('change', () => { commitFieldEdit(); });
    labelNameInput.addEventListener('blur', () => { commitFieldEdit(); });

    $('label-list').addEventListener('click', (ev) => {
      const del = ev.target.closest('[data-label-delete]');
      if (del) { deleteLabel(Number(del.dataset.labelDelete)); return; }
      const pr = ev.target.closest('[data-label-print]');
      if (pr) { quickPrintLabel(Number(pr.dataset.labelPrint)); return; }
      const open = ev.target.closest('[data-label-open]');
      if (open) {
        const id = Number(open.dataset.labelOpen);
        loadLabel(id).then((ok) => { if (ok && mobileLayout.matches) closeMobilePanels(); });
        return;
      }
    });

    $('layer-list').addEventListener('click', (ev) => {
      const vis = ev.target.closest('[data-layer-visible]');
      if (vis) { toggleLayerVisible(vis.dataset.layerVisible); return; }
      const lock = ev.target.closest('[data-layer-lock]');
      if (lock) { toggleLayerLock(lock.dataset.layerLock); return; }
      const sel = ev.target.closest('[data-layer-select]');
      if (sel) {
        selectElement(sel.dataset.layerSelect, { toggle: state.multiSelect || ev.shiftKey || ev.ctrlKey || ev.metaKey });
        return;
      }
      const move = ev.target.closest('[data-layer-move]');
      if (move) { moveLayer(move.dataset.layerMove, Number(move.dataset.dir)); return; }
    });

    $('job-list').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-job-action]');
      if (btn) handleJobAction(btn.dataset.jobAction, Number(btn.dataset.jobId));
    });

    $('btn-clear-jobs').addEventListener('click', () => clearFinishedJobs());
    $('zoom-select').addEventListener('change', (ev) => {
      state.zoom = ev.target.value;
      applyZoom();
    });
    $('btn-zoom-out').addEventListener('click', () => zoomStep(-1));
    $('btn-zoom-in').addEventListener('click', () => zoomStep(1));
    $('image-input').addEventListener('change', (ev) => {
      const file = ev.target.files && ev.target.files[0];
      const target = state.imageTarget || { id: null, x: null, y: null };
      state.imageTarget = null;
      if (file) loadImageFromFile(file, target.id, target.x, target.y);
    });
    $('image-input').addEventListener('cancel', () => { state.imageTarget = null; });
    document.addEventListener('paste', (ev) => {
      const t = ev.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      const items = ev.clipboardData && ev.clipboardData.items;
      if (items) {
        for (const item of items) {
          if (item.type && item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              ev.preventDefault();
              loadImageFromFile(file, null, null, null, 'Pasted image centered on label');
              return;
            }
          }
        }
      }
      if (state.clipboard && state.clipboard.length) {
        ev.preventDefault();
        pasteClipboard();
      }
    });
    window.addEventListener('pagehide', flushAutosave);
    window.addEventListener('beforeunload', (ev) => {
      flushAutosave();
      if (state.dirty) { ev.preventDefault(); ev.returnValue = ''; }
    });
    window.addEventListener('dragover', (ev) => { ev.preventDefault(); });
    window.addEventListener('drop', (ev) => {
      if (ev.target !== canvas) {
        ev.preventDefault();
        toast('Drop image files directly onto the label canvas', 'error');
      }
    });

    const selectTab = (tab) => {
      state.tab = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
        t.tabIndex = active ? 0 : -1;
      });
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + state.tab));
      if (state.tab === 'printer') refreshStatus();
      if (state.tab === 'queue') refreshJobs();
      if (mobileLayout.matches && activeMobilePanel && activeMobilePanel !== 'elements' && activeMobilePanel !== 'saved') {
        activeMobilePanel = state.tab;
        mobileNavButtons.forEach((btn) => btn.setAttribute('aria-expanded', btn.dataset.mobilePanel === state.tab ? 'true' : 'false'));
        $('mobile-right-title').textContent = mobileRightTitles[state.tab] || 'Edit label';
        panelRightTitleSync();
      }
    };
    function panelRightTitleSync() {
      rightPanel.setAttribute('aria-labelledby', 'mobile-right-title');
    }
    const tabButtons = Array.from(document.querySelectorAll('.tab'));
    tabButtons.forEach((tab, i) => {
      tab.addEventListener('click', () => selectTab(tab));
      tab.addEventListener('keydown', (ev) => {
        let next = -1;
        if (ev.key === 'ArrowRight') next = (i + 1) % tabButtons.length;
        else if (ev.key === 'ArrowLeft') next = (i - 1 + tabButtons.length) % tabButtons.length;
        else if (ev.key === 'Home') next = 0;
        else if (ev.key === 'End') next = tabButtons.length - 1;
        if (next >= 0) { ev.preventDefault(); tabButtons[next].focus(); selectTab(tabButtons[next]); }
      });
    });
    mobileNavButtons.forEach((btn) => {
      btn.addEventListener('click', () => openMobilePanelByName(btn.dataset.mobilePanel));
    });
    mobileBackdrop.addEventListener('click', () => closeMobilePanels());
    document.querySelectorAll('[data-mobile-close]').forEach((btn) => btn.addEventListener('click', () => closeMobilePanels()));
    document.querySelectorAll('[data-mobile-collapse]').forEach((btn) => btn.addEventListener('click', () => {
      const panel = btn.closest('.panel');
      if (!panel) return;
      const collapsed = !panel.classList.contains('peek');
      panel.classList.toggle('peek', collapsed);
      btn.textContent = collapsed ? '⌃' : '⌄';
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.setAttribute('aria-label', collapsed ? 'Expand panel' : 'Collapse panel');
      btn.title = collapsed ? 'Expand panel' : 'Collapse panel';
    }));
    if (mobileLayout.addEventListener) {
      mobileLayout.addEventListener('change', (ev) => {
        if (!ev.matches) { closeMobilePanels(false); clearPendingPlace(); }
        updateResponsiveCopy();
        applyZoom();
        drawEditor();
      });
    }
    window.addEventListener('resize', () => {
      updateKeyboardInset();
      updateResponsiveCopy();
      applyZoom();
    });
    const visualViewport = window.visualViewport;
    function updateKeyboardInset() {
      const inset = visualViewport
        ? Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop)
        : 0;
      document.documentElement.style.setProperty('--kb-inset', `${Math.round(inset)}px`);
    }
    if (visualViewport) {
      visualViewport.addEventListener('resize', updateKeyboardInset);
      visualViewport.addEventListener('scroll', updateKeyboardInset);
    }
    updateKeyboardInset();

    $('printer-pill').addEventListener('click', () => {
      if (mobileLayout.matches) { openMobilePanelByName('printer'); return; }
      const tab = document.querySelector('.tab[data-tab="printer"]');
      if (tab) selectTab(tab);
    });
  }

  function undo() {
    if (!state.undo.length) return;
    const current = snapshotDesign();
    const prev = state.undo.pop();
    state.redo.push(current);
    trimHistory(state.redo);
    state.design = JSON.parse(prev);
    state.selectedIds = state.selectedIds.filter((id) => state.design.elements.some((e) => e.id === id));
    labelNameInput.value = state.design.name || 'Untitled Label';
    resizeCanvas();
    syncSizeControls();
    renderInspector();
    renderLayers();
    updateToolbar();
    updateDirtyIndicator();
  }

  function redo() {
    if (!state.redo.length) return;
    const current = snapshotDesign();
    const next = state.redo.pop();
    state.undo.push(current);
    trimHistory(state.undo);
    state.design = JSON.parse(next);
    state.selectedIds = state.selectedIds.filter((id) => state.design.elements.some((e) => e.id === id));
    labelNameInput.value = state.design.name || 'Untitled Label';
    resizeCanvas();
    syncSizeControls();
    renderInspector();
    renderLayers();
    updateToolbar();
    updateDirtyIndicator();
  }

  // ---- Agent / WebMCP service boundary -------------------------------------

  function agentSummary() {
    return {
      label_id: state.labelId,
      dirty: state.dirty,
      name: state.design.name,
      width_mm: Number(state.design.width_mm),
      length_mm: Number(state.design.length_mm),
      element_count: state.design.elements.length,
      selected_ids: [...state.selectedIds],
      can_undo: state.undo.length > 0,
      can_redo: state.redo.length > 0,
      media_locked: state.mediaLocked,
      printer_media: state.printerMedia ? {
        sku: state.printerMedia.sku,
        name: state.printerMedia.name,
        width_mm: state.printerMedia.width_mm,
        length_mm: state.printerMedia.length_mm,
      } : null,
      printer: state.printer ? {
        connected: !!state.printer.connected,
        responsive: !!state.printer.responsive,
        sku: state.printer.sku || '',
        status: state.printer.print_status_text || '',
        label_count: state.printer.label_count,
        cached: !!state.printer.cached,
      } : null,
      print_preview: state.printPreview,
      zoom: state.zoom,
      snap_enabled: state.snapEnabled,
      show_rulers: state.showRulers,
      show_margins: state.showMargins,
    };
  }

  function agentDesign(includeImageData = true) {
    const d = cloneElement(state.design);
    if (!includeImageData) {
      for (const el of d.elements) {
        if (el.type === 'image') delete el.data;
      }
    }
    return d;
  }

  function agentElement(id) {
    const el = state.design.elements.find((item) => item.id === id);
    if (!el) throw new Error(`Element "${id}" was not found`);
    return el;
  }

  function resolveAgentIds(ids, allowSelection = true) {
    const list = Array.isArray(ids) ? ids.map(String) : allowSelection ? [...state.selectedIds] : [];
    if (!list.length) throw new Error('No element ids provided and nothing is selected');
    const unique = [...new Set(list)];
    const missing = unique.filter((id) => !state.design.elements.some((el) => el.id === id));
    if (missing.length) throw new Error(`Unknown element id(s): ${missing.join(', ')}`);
    return unique.map(agentElement);
  }

  async function buildAgentElement(input, reservedIds = new Set()) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('element must be an object');
    const type = input.type;
    if (!['text', 'rect', 'ellipse', 'line', 'image', 'qr'].includes(type)) {
      throw new Error('type must be one of text, rect, ellipse, line, image, qr');
    }
    const dims = designDims(state.design);
    const data = cloneElement(input);
    delete data.type;
    if (data.id != null) {
      const requestedId = String(data.id);
      if (reservedIds.has(requestedId) || state.design.elements.some((el) => el.id === requestedId)) {
        throw new Error(`Element id "${data.id}" already exists`);
      }
      data.id = requestedId;
    }
    let el;
    if (type === 'text') {
      if (data.text != null && typeof data.text !== 'string') throw new Error('text must be a string');
      data.text = data.text == null ? 'Text' : data.text;
      data.fontSize = data.fontSize == null ? clamp(Math.round(dims.h * 0.22), 14, 84) : Number(data.fontSize);
      el = normalizeElement({ ...data, id: data.id || uid(), type });
    } else if (type === 'rect' || type === 'ellipse') {
      data.w = data.w == null ? clamp(Math.round(dims.w * 0.24), 80, 320) : Number(data.w);
      data.h = data.h == null ? clamp(Math.round(dims.h * 0.42), 50, 220) : Number(data.h);
      el = normalizeElement({ ...data, id: data.id || uid(), type });
    } else if (type === 'line') {
      const len = clamp(Math.round(dims.w * 0.28), 100, 500);
      const defaultY = dims.h / 2;
      if (data.x1 == null) data.x1 = dims.w / 2 - len / 2;
      if (data.x2 == null) data.x2 = dims.w / 2 + len / 2;
      if (data.y1 == null) data.y1 = defaultY;
      if (data.y2 == null) data.y2 = defaultY;
      el = normalizeElement({ ...data, id: data.id || uid(), type });
    } else if (type === 'qr') {
      const size = data.w == null ? clamp(Math.round(dims.h * 0.82), 120, 280) : Number(data.w);
      data.w = size;
      data.h = size;
      el = normalizeElement({ ...data, id: data.id || uid(), type });
      el.h = el.w;
    } else if (type === 'image') {
      if (!isSafeImageDataUrl(data.data)) throw new Error('image requires data as a PNG/JPEG/WebP/GIF base64 data URL');
      try { await waitForImage(data.data); } catch (err) { throw new Error(`image could not be decoded: ${err.message}`); }
      const img = state.imageCache.get(data.data);
      let w = data.w == null ? null : Number(data.w);
      let h = data.h == null ? null : Number(data.h);
      if (w == null && h == null) {
        const maxW = dims.w * 0.55;
        const maxH = dims.h * 0.72;
        const ratio = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
        w = Math.max(24, Math.round(img.naturalWidth * ratio));
        h = Math.max(24, Math.round(img.naturalHeight * ratio));
      } else if (w == null) {
        w = Math.max(4, Math.round(h * img.naturalWidth / Math.max(1, img.naturalHeight)));
      } else if (h == null) {
        h = Math.max(4, Math.round(w * img.naturalHeight / Math.max(1, img.naturalWidth)));
      }
      data.w = w;
      data.h = h;
      el = normalizeElement({ ...data, id: data.id || uid(), type });
    }
    if (data.x != null) {
      const x = Number(data.x);
      if (!Number.isFinite(x)) throw new Error('x must be a finite number');
      el.x = x;
    }
    if (data.y != null) {
      const y = Number(data.y);
      if (!Number.isFinite(y)) throw new Error('y must be a finite number');
      el.y = y;
    }
    if (el.type !== 'line') {
      const b = elementBounds(el);
      if (data.x == null) el.x = Math.round((dims.w - b.w) / 2);
      if (data.y == null) el.y = Math.round((dims.h - b.h) / 2);
    }
    return el;
  }

  async function createAgentElement(input) {
    const el = await buildAgentElement(input);
    const before = snapshotDesign();
    state.design.elements.push(el);
    setSelectedIds([el.id]);
    pushUndo(before);
    refreshEditor();
    return { id: el.id, element: cloneElement(el), state: agentSummary() };
  }

  async function createAgentElements(inputs) {
    if (!Array.isArray(inputs) || !inputs.length) throw new Error('elements must be a non-empty array');
    if (inputs.length > 500) throw new Error('elements batch cannot exceed 500 items');
    const reserved = new Set();
    const elements = [];
    for (const input of inputs) {
      const el = await buildAgentElement(input, reserved);
      reserved.add(el.id);
      elements.push(el);
    }
    const before = snapshotDesign();
    state.design.elements.push(...elements);
    setSelectedIds(elements.map((el) => el.id));
    pushUndo(before);
    refreshEditor();
    return { ids: elements.map((el) => el.id), elements: elements.map(cloneElement), state: agentSummary() };
  }

  function repeatAgentElements(input) {
    if (!input || typeof input !== 'object') throw new Error('repeat options must be an object');
    const nx = Number(input.nx);
    const ny = Number(input.ny);
    if (!Number.isInteger(nx) || nx < 1 || nx > 200 || !Number.isInteger(ny) || ny < 1 || ny > 200) {
      throw new Error('nx and ny must be integers between 1 and 200');
    }
    const total = nx * ny;
    if (total < 2) throw new Error('nx * ny must be at least 2');
    const list = resolveAgentIds(input.ids, true);
    const locked = list.filter((el) => el.locked);
    if (locked.length) throw new Error(`Locked elements cannot be repeated: ${locked.map((el) => el.id).join(', ')}`);
    if (total > 1000 || total * list.length > 2000) throw new Error('Repeated pattern would create too many elements (max 2000 total)');
    const bounds = list.map((el) => elementAABB(el));
    const maxW = Math.max(...bounds.map((b) => b.w));
    const maxH = Math.max(...bounds.map((b) => b.h));
    const dx = input.dx == null ? maxW + 12 : Number(input.dx);
    const dy = input.dy == null ? maxH + 12 : Number(input.dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('dx and dy must be finite numbers');
    const before = snapshotDesign();
    const copies = [];
    const cellGroups = new Map();
    for (const source of list) {
      for (let stepY = 0; stepY < ny; stepY += 1) {
        for (let stepX = 0; stepX < nx; stepX += 1) {
          if (stepX === 0 && stepY === 0) continue;
          const copy = cloneElements([source], { dx: stepX * dx, dy: stepY * dy, remapGroups: false })[0];
          copy.visible = source.visible !== false;
          if (source.groupId) {
            const key = `${stepX},${stepY}:${source.groupId}`;
            if (!cellGroups.has(key)) cellGroups.set(key, uid('g'));
            copy.groupId = cellGroups.get(key);
          } else if (copy.groupId) {
            delete copy.groupId;
          }
          copies.push(copy);
        }
      }
    }
    state.design.elements.push(...copies);
    setSelectedIds(copies.map((el) => el.id));
    pushUndo(before);
    refreshEditor();
    return { ids: copies.map((el) => el.id), created: copies.length, nx, ny, dx, dy, state: agentSummary() };
  }

  function distributeAgentElements(input) {
    if (!input || typeof input !== 'object') throw new Error('distribute options must be an object');
    const axis = input.axis;
    if (axis !== 'horizontal' && axis !== 'vertical') throw new Error('axis must be horizontal or vertical');
    const requestedGap = input.gap == null ? null : Number(input.gap);
    if (requestedGap != null && (!Number.isFinite(requestedGap) || requestedGap < 0)) throw new Error('gap must be a non-negative number');
    const list = resolveAgentIds(input.ids, true);
    const locked = list.filter((el) => el.locked);
    if (locked.length) throw new Error(`Locked elements cannot be distributed: ${locked.map((el) => el.id).join(', ')}`);
    if (list.length < 2) throw new Error('Distribution needs at least two elements');
    const items = list.map((el) => {
      const b = elementAABB(el);
      return { el, pos: axis === 'horizontal' ? b.x : b.y, size: axis === 'horizontal' ? b.w : b.h, b };
    }).sort((a, b) => a.pos - b.pos
      || (axis === 'horizontal' ? a.b.y - b.b.y : a.b.x - b.b.x)
      || String(a.el.id).localeCompare(String(b.el.id)));
    const spanStart = items[0].pos;
    const spanEnd = Math.max(...items.map((item) => item.pos + item.size));
    const totalSize = items.reduce((sum, item) => sum + item.size, 0);
    const gap = requestedGap != null ? requestedGap : (spanEnd - spanStart - totalSize) / (items.length - 1);
    const dims = designDims(state.design);
    const moves = [];
    let cursor = spanStart;
    for (const item of items) {
      const delta = cursor - item.pos;
      const dx = axis === 'horizontal' ? delta : 0;
      const dy = axis === 'vertical' ? delta : 0;
      const nx = item.b.x + dx;
      const ny = item.b.y + dy;
      if (nx < -0.5 || ny < -0.5 || nx + item.b.w > dims.w + 0.5 || ny + item.b.h > dims.h + 0.5) {
        throw new Error('Distribution with that gap exceeds label bounds');
      }
      moves.push({ el: item.el, dx: Math.round(dx), dy: Math.round(dy) });
      cursor += item.size + gap;
    }
    const before = snapshotDesign();
    for (const move of moves) Geometry.shiftElement(move.el, move.dx, move.dy);
    pushUndo(before);
    refreshEditor();
    return { axis, gap: Math.round(gap * 1000) / 1000, ids: list.map((el) => el.id), state: agentSummary() };
  }

  function updateAgentElement(id, changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('changes must be an object');
    const el = agentElement(String(id));
    const keys = Object.keys(changes);
    if (!keys.length) throw new Error('changes must include at least one property');
    const unlocking = changes.locked === false;
    if (el.locked && !unlocking) throw new Error(`Element "${el.id}" is locked; set locked:false first`);
    const allowed = new Set([
      'x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'text', 'fontFamily', 'fontSize', 'bold',
      'italic', 'align', 'wrapWidth', 'strokeWidth', 'fill', 'radius', 'qrType', 'data', 'fields',
      'ecl', 'rotation', 'visible', 'locked', 'groupId', 'name', 'fit',
    ]);
    const before = snapshotDesign();
    const candidate = cloneElement(el);
    for (const key of keys) {
      if (key === 'id' || key === 'type') throw new Error(`"${key}" cannot be changed; add a new element or replace the design`);
      if (!allowed.has(key)) throw new Error(`Unknown element property "${key}"`);
      const value = changes[key];
      if (key === 'fields') {
        if (candidate.type !== 'qr' || !value || typeof value !== 'object' || Array.isArray(value)) throw new Error('fields must be an object for QR elements');
        candidate.fields = { ...(candidate.fields || {}), ...value };
      } else if (key === 'data' && candidate.type === 'image') {
        if (!isSafeImageDataUrl(value)) throw new Error('image data must be a PNG/JPEG/WebP/GIF base64 data URL');
        candidate.data = value;
      } else if (key === 'fit') {
        if (candidate.type !== 'image') throw new Error('fit is only valid for image elements');
        if (!['contain', 'cover', 'fill'].includes(value)) throw new Error('fit must be contain, cover or fill');
        candidate.fit = value;
      } else if (key === 'groupId' && (value == null || value === '')) {
        delete candidate.groupId;
      } else {
        candidate[key] = value;
      }
    }
    const normalized = normalizeElement(candidate);
    for (const key of Object.keys(candidate)) {
      if (!(key in normalized)) delete candidate[key];
    }
    Object.assign(candidate, normalized);
    if (candidate.type === 'qr') candidate.h = candidate.w;
    for (const key of Object.keys(el)) delete el[key];
    Object.assign(el, candidate);
    pushUndo(before);
    refreshEditor();
    return { id: el.id, element: cloneElement(el), state: agentSummary() };
  }

  function removeAgentElements(ids) {
    const list = resolveAgentIds(ids, false);
    const locked = list.filter((el) => el.locked);
    if (locked.length) throw new Error(`Locked elements cannot be removed: ${locked.map((el) => el.id).join(', ')}`);
    const removeIds = new Set(list.map((el) => el.id));
    const before = snapshotDesign();
    state.design.elements = state.design.elements.filter((el) => !removeIds.has(el.id));
    setSelectedIds(state.selectedIds.filter((id) => !removeIds.has(id)));
    pushUndo(before);
    refreshEditor();
    return { removed_ids: [...removeIds], state: agentSummary() };
  }

  function selectAgentElements(ids) {
    if (Array.isArray(ids) && ids.length === 0) {
      setSelectedIds([]);
      refreshEditor();
      return { selected_ids: [], state: agentSummary() };
    }
    const list = resolveAgentIds(ids, false);
    setSelectedIds(list.map((el) => el.id));
    refreshEditor();
    return { selected_ids: [...state.selectedIds], state: agentSummary() };
  }

  function arrangeAgentElements(input) {
    const action = input && input.action;
    const validActions = ['duplicate', 'rotate-clockwise', 'rotate', 'group', 'ungroup', 'bring-front', 'send-back',
      'align-left', 'align-center-horizontal', 'align-right', 'align-top', 'align-center-vertical', 'align-bottom'];
    if (!validActions.includes(action)) throw new Error('action must be duplicate, align-*, rotate-clockwise, rotate, group, ungroup, bring-front or send-back');
    const list = resolveAgentIds(input && input.ids, true);
    const unlocked = list.filter((el) => !el.locked);
    let degrees = 90;
    let offsetX = 16;
    let offsetY = 16;
    if (action === 'rotate') {
      degrees = Number(input.degrees);
      if (!Number.isFinite(degrees) || degrees === 0) throw new Error('degrees must be a non-zero number for rotate');
    }
    if (action === 'duplicate') {
      if (input.offset_x != null) offsetX = Number(input.offset_x);
      if (input.offset_y != null) offsetY = Number(input.offset_y);
      if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) throw new Error('offset_x and offset_y must be finite numbers');
    }
    if (action === 'duplicate' && !unlocked.length) throw new Error('Selected elements are locked');
    if (action.startsWith('align-') && unlocked.length < 2) throw new Error('Alignment needs at least two unlocked elements');
    if ((action === 'rotate' || action === 'rotate-clockwise') && !unlocked.length) throw new Error('Selected elements are locked');
    if (action === 'group' && unlocked.length < 2) throw new Error('Grouping needs at least two unlocked elements');
    if (action === 'ungroup' && !unlocked.some((el) => el.groupId)) throw new Error('Selection has no unlocked grouped elements');
    const before = snapshotDesign();
    setSelectedIds(list.map((el) => el.id));
    if (action === 'duplicate') {
      const copies = cloneElements(unlocked, { dx: offsetX, dy: offsetY });
      state.design.elements.push(...copies);
      setSelectedIds(copies.map((el) => el.id));
    } else if (action.startsWith('align-')) {
      const mode = action === 'align-center-horizontal' ? 'center-h' : action === 'align-center-vertical' ? 'middle' : action.replace('align-', '');
      Geometry.alignElements(unlocked, elementAABB, mode);
    } else if (action === 'rotate-clockwise' || action === 'rotate') {
      rotateSelected(degrees);
      return { action, selected_ids: [...state.selectedIds], state: agentSummary() };
    } else if (action === 'group') {
      const gid = uid('g');
      for (const el of unlocked) el.groupId = gid;
    } else if (action === 'ungroup') {
      for (const el of unlocked) if (el.groupId) delete el.groupId;
    } else if (action === 'bring-front' || action === 'send-back') {
      const ids = new Set(list.map((el) => el.id));
      const moving = state.design.elements.filter((el) => ids.has(el.id));
      const rest = state.design.elements.filter((el) => !ids.has(el.id));
      state.design.elements = action === 'bring-front' ? [...rest, ...moving] : [...moving, ...rest];
    }
    pushUndo(before);
    refreshEditor();
    return { action, selected_ids: [...state.selectedIds], state: agentSummary() };
  }

  function setAgentLabelProperties(input) {
    if (!input || typeof input !== 'object') throw new Error('properties must be an object');
    const cfg = state.config;
    let name = null;
    let width = null;
    let length = null;
    if (input.name != null) {
      name = String(input.name).trim().slice(0, 200);
      if (!name) throw new Error('name must be a non-empty string');
    }
    if (input.width_mm != null || input.length_mm != null) {
      if (state.mediaLocked && state.printerMedia) throw new Error(`Label size is locked to printer media ${fmtNumber(state.printerMedia.length_mm)} × ${fmtNumber(state.printerMedia.width_mm)} mm; call set_media_lock with locked:false first`);
      width = input.width_mm == null ? Number(state.design.width_mm) : Number(input.width_mm);
      length = input.length_mm == null ? Number(state.design.length_mm) : Number(input.length_mm);
      if (!Number.isFinite(width) || !Number.isFinite(length)
        || width < (cfg.min_width_mm || 5) || width > (cfg.max_width_mm || 105)
        || length < (cfg.min_length_mm || 10) || length > (cfg.max_length_mm || 200)) {
        throw new Error(`Label size must be ${cfg.min_width_mm || 5}–${cfg.max_width_mm || 105} mm wide and ${cfg.min_length_mm || 10}–${cfg.max_length_mm || 200} mm long`);
      }
    }
    const before = snapshotDesign();
    if (name != null) {
      state.design.name = name;
      labelNameInput.value = name;
    }
    if (width != null) {
      state.design.width_mm = width;
      state.design.length_mm = length;
      resizeCanvas();
      syncSizeControls();
    }
    if (snapshotDesign() === before) return { state: agentSummary(), unchanged: true };
    pushUndo(before);
    refreshEditor();
    updateMediaLockUI();
    populateTemplates();
    return { state: agentSummary() };
  }

  function setAgentDesign(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.elements)) throw new Error('design must be an object with an elements array');
    let design = sanitizeDesign(raw);
    if (state.mediaLocked && state.printerMedia) {
      if (!sizesCompatible(design, state.printerMedia)) {
        throw new Error(`Design size ${fmtNumber(design.length_mm)} × ${fmtNumber(design.width_mm)} mm does not fit locked printer media ${fmtNumber(state.printerMedia.length_mm)} × ${fmtNumber(state.printerMedia.width_mm)} mm; call set_media_lock with locked:false first`);
      }
      design = fitDesignToSize(design, state.printerMedia.width_mm, state.printerMedia.length_mm);
    }
    applyDesignReplacement(design);
    state.savedSnapshot = '';
    state.dirty = true;
    updateDirtyIndicator();
    scheduleAutosave();
    updateMediaLockUI();
    populateTemplates();
    return { state: agentSummary(), design: agentDesign(true) };
  }

  function listAgentTemplates() {
    const ref = templateReferenceSize();
    return Templates.list().map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      width_mm: tpl.width_mm == null ? ref.width_mm : tpl.width_mm,
      length_mm: tpl.length_mm == null ? ref.length_mm : tpl.length_mm,
      compatible: Templates.isCompatible(tpl.id, ref),
      selected: $('template-select') && $('template-select').value === tpl.id,
    }));
  }

  async function manageAgentJob(action, id) {
    if (!['cancel', 'retry', 'reprint', 'delete'].includes(action)) throw new Error('action must be cancel, retry, reprint or delete');
    const jobId = Number(id);
    if (!Number.isInteger(jobId) || jobId <= 0) throw new Error('id must be a positive integer');
    const result = await handleJobAction(action, jobId, { skipConfirm: true });
    if (!result) throw new Error(state.lastActionError || `Job #${jobId} ${action} failed or was canceled`);
    if (action === 'delete') return { deleted_id: jobId, action };
    return { action, job: result.job || null };
  }

  function setAgentView(options) {
    if (!options || typeof options !== 'object') throw new Error('view options must be an object');
    let previewChanged = false;
    if ('print_preview' in options) previewChanged = Boolean(options.print_preview) !== state.printPreview;
    if (previewChanged) togglePrintPreview();
    if ('snap_enabled' in options) state.snapEnabled = !!options.snap_enabled;
    if ('show_margins' in options) state.showMargins = !!options.show_margins;
    if ('show_rulers' in options) state.showRulers = !!options.show_rulers;
    if ('zoom' in options) {
      if (options.zoom === 'fit') {
        state.zoom = 'fit';
        ensureZoomOption('fit');
      } else {
        setZoomPercent(Number(options.zoom));
      }
    }
    applyZoom();
    refreshEditor();
    return { state: agentSummary() };
  }

  async function resolveAgentDesign(options = {}) {
    let design;
    if (options.design) {
      if (!options.design || typeof options.design !== 'object' || !Array.isArray(options.design.elements)) {
        throw new Error('design must be an object with an elements array');
      }
      design = sanitizeDesign(options.design);
    } else if (options.label_id != null) {
      const labelId = Number(options.label_id);
      if (!Number.isInteger(labelId) || labelId <= 0) throw new Error('label_id must be a positive integer');
      const raw = await api('GET', `/api/labels/${labelId}`);
      design = sanitizeDesign(typeof raw === 'string' ? JSON.parse(raw) : raw);
    } else {
      design = cloneElement(state.design);
    }
    for (const el of design.elements) {
      if (el.type === 'image' && el.data && el.visible !== false) await waitForImage(el.data);
    }
    return design;
  }

  function scaledCanvasPng(source, maxWidthPx) {
    let out = source;
    if (maxWidthPx != null && source.width > maxWidthPx) {
      out = document.createElement('canvas');
      const scale = maxWidthPx / source.width;
      out.width = maxWidthPx;
      out.height = Math.max(1, Math.round(source.height * scale));
      const c = out.getContext('2d');
      c.imageSmoothingQuality = 'high';
      c.drawImage(source, 0, 0, out.width, out.height);
    }
    return out;
  }

  async function renderAgentPreview(maxWidthPx, options = {}) {
    const design = await resolveAgentDesign(options);
    const off = document.createElement('canvas');
    renderDesignToCanvas(off, design, false);
    const maxW = clamp(Number(maxWidthPx) || 480, 64, 1600);
    const out = scaledCanvasPng(off, maxW);
    return {
      width_px: out.width,
      height_px: out.height,
      mime: 'image/png',
      data_url: out.toDataURL('image/png'),
    };
  }

  async function exportAgentLabel(options = {}) {
    if (!options || typeof options !== 'object') throw new Error('export options must be an object');
    const format = options.format;
    if (format !== 'png' && format !== 'json') throw new Error('format must be png or json');
    const design = await resolveAgentDesign(options);
    const filename = IO.safeFilename(design.name, 'label');
    if (format === 'json') {
      return {
        format: 'json',
        filename: `${filename}.label.json`,
        mime: 'application/json',
        design,
        json: JSON.stringify(design, null, 2),
      };
    }
    await validateDesignForPrint(design);
    const off = document.createElement('canvas');
    renderDesignToCanvas(off, design, false);
    const limit = options.max_width_px == null ? null : clamp(Number(options.max_width_px) || off.width, 64, 4000);
    const out = scaledCanvasPng(off, limit);
    return {
      format: 'png',
      filename: `${filename}.png`,
      mime: 'image/png',
      width_px: out.width,
      height_px: out.height,
      full_width_px: off.width,
      full_height_px: off.height,
      data_url: out.toDataURL('image/png'),
    };
  }

  async function resolveAgentImageData(input, signal = null) {
    if (typeof input.base64 === 'string' && input.base64.trim()) {
      const raw = input.base64.trim();
      const dataUrl = raw.startsWith('data:') ? raw : `data:${input.mime || 'image/png'};base64,${raw.replace(/\s+/g, '')}`;
      if (!isSafeImageDataUrl(dataUrl)) throw new Error('base64 must encode PNG, JPEG, WebP or GIF image data');
      return dataUrl;
    }
    if (typeof input.url === 'string' && input.url.trim()) {
      const raw = input.url.trim();
      if (isSafeImageDataUrl(raw)) return raw;
      let parsed;
      try { parsed = new URL(raw, window.location.href); } catch { throw new Error(`url is invalid: ${raw}`); }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('url must be http(s) or a PNG/JPEG/WebP/GIF base64 data URL');
      }
      const maxBytes = 10 * 1024 * 1024;
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
      const onAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          throw new DOMException('Tool execution aborted', 'AbortError');
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      try {
        let response;
        try { response = await fetch(parsed.href, { signal: controller.signal }); } catch (err) {
          if (timedOut) throw new Error('image URL download timed out after 15s');
          if (signal && signal.aborted) throw new DOMException('Tool execution aborted', 'AbortError');
          throw new Error(`image URL could not be fetched (${err && err.message ? err.message : 'network error'})`);
        }
        if (!response.ok) throw new Error(`image URL returned HTTP ${response.status}`);
        const declared = Number(response.headers.get('content-length') || 0);
        if (Number.isFinite(declared) && declared > maxBytes) throw new Error('image URL exceeds the 10 MB download limit');
        const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!/^image\/(png|jpeg|webp|gif)$/.test(contentType)) {
          throw new Error(`image URL returned unsupported content type "${contentType || 'unknown'}"`);
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > maxBytes) throw new Error('image URL exceeds the 10 MB download limit');
        const reader = new FileReader();
        const blob = new Blob([buffer], { type: contentType });
        const dataUrl = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('could not read downloaded image data'));
          reader.readAsDataURL(blob);
        });
        if (!isSafeImageDataUrl(dataUrl)) throw new Error('downloaded image is not a PNG/JPEG/WebP/GIF data URL');
        return dataUrl;
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      }
    }
    throw new Error('set_image requires url or base64');
  }

  async function setAgentImage(input, requestOptions = {}) {
    if (!input || typeof input !== 'object') throw new Error('image options must be an object');
    const data = await resolveAgentImageData(input, requestOptions && requestOptions.signal);
    let img;
    try { img = await waitForImage(data); } catch (err) { throw new Error(`image could not be decoded: ${err.message}`); }
    const fit = input.fit == null ? null : input.fit;
    if (fit != null && !['contain', 'cover', 'fill'].includes(fit)) throw new Error('fit must be contain, cover or fill');
    const readDim = (key, min) => {
      if (input[key] == null) return null;
      const value = Number(input[key]);
      if (!Number.isFinite(value) || (min != null && value < min)) throw new Error(min != null ? `${key} must be a number >= ${min}` : `${key} must be a finite number`);
      return value;
    };
    const w = readDim('w', 4);
    const h = readDim('h', 4);
    const x = readDim('x', null);
    const y = readDim('y', null);
    if (input.id != null) {
      const el = agentElement(String(input.id));
      if (el.type !== 'image') throw new Error(`Element "${el.id}" is not an image element`);
      if (el.locked) throw new Error(`Element "${el.id}" is locked; set locked:false first`);
      const before = snapshotDesign();
      const candidate = cloneElement(el);
      candidate.data = data;
      if (input.name != null) candidate.name = String(input.name);
      candidate.fit = fit || candidate.fit || 'fill';
      if (w != null) candidate.w = Math.max(4, Math.round(w));
      if (h != null) candidate.h = Math.max(4, Math.round(h));
      if (x != null) candidate.x = x;
      if (y != null) candidate.y = y;
      const normalized = normalizeElement(candidate);
      for (const key of Object.keys(candidate)) delete candidate[key];
      Object.assign(el, normalized);
      pushUndo(before);
      refreshEditor();
      return { id: el.id, element: cloneElement(el), state: agentSummary() };
    }
    const dims = designDims(state.design);
    let boxW = w;
    let boxH = h;
    if (boxW == null && boxH == null) {
      const ratio = Math.min(dims.w * 0.55 / img.naturalWidth, dims.h * 0.72 / img.naturalHeight, 1);
      boxW = Math.max(24, Math.round(img.naturalWidth * ratio));
      boxH = Math.max(24, Math.round(img.naturalHeight * ratio));
    } else if (boxW == null) {
      boxW = Math.max(4, Math.round(boxH * img.naturalWidth / Math.max(1, img.naturalHeight)));
    } else if (boxH == null) {
      boxH = Math.max(4, Math.round(boxW * img.naturalHeight / Math.max(1, img.naturalWidth)));
    }
    const before = snapshotDesign();
    const el = normalizeElement({
      id: uid(),
      type: 'image',
      data,
      name: input.name == null ? 'Image' : String(input.name),
      fit: fit || 'contain',
      w: Math.max(4, Math.round(boxW)),
      h: Math.max(4, Math.round(boxH)),
      x: x == null ? Math.round((dims.w - Math.round(boxW)) / 2) : x,
      y: y == null ? Math.round((dims.h - Math.round(boxH)) / 2) : y,
    });
    if (state.design.elements.some((item) => item.id === el.id)) throw new Error(`Element id "${el.id}" already exists`);
    state.design.elements.push(el);
    setSelectedIds([el.id]);
    pushUndo(before);
    refreshEditor();
    return { id: el.id, element: cloneElement(el), state: agentSummary() };
  }

  async function updateAgentSavedLabel(id, options = {}) {
    const labelId = Number(id);
    if (!Number.isInteger(labelId) || labelId <= 0) throw new Error('id must be a positive integer');
    if (!options || typeof options !== 'object') throw new Error('update options must be an object');
    const hasDesign = options.design != null;
    const hasName = options.name != null;
    if (!hasDesign && !hasName) throw new Error('provide design and/or name');
    let design;
    if (hasDesign) {
      if (!options.design || typeof options.design !== 'object' || !Array.isArray(options.design.elements)) {
        throw new Error('design must be an object with an elements array');
      }
      const designObj = { ...options.design };
      if (!hasName && (!designObj.name || !String(designObj.name).trim())) {
        let meta = state.labels.find((label) => label.id === labelId);
        if (!meta) {
          const existing = await api('GET', `/api/labels/${labelId}`);
          const parsed = typeof existing === 'string' ? JSON.parse(existing) : existing;
          if (parsed && parsed.name) meta = { name: parsed.name };
        }
        if (meta && meta.name) designObj.name = meta.name;
      }
      design = sanitizeDesign(designObj);
    } else {
      const raw = await api('GET', `/api/labels/${labelId}`);
      design = sanitizeDesign(typeof raw === 'string' ? JSON.parse(raw) : raw);
    }
    if (hasName) {
      const name = String(options.name).trim().slice(0, 200);
      if (!name) throw new Error('name must be a non-empty string');
      design.name = name;
    }
    const saved = await api('PUT', `/api/labels/${labelId}`, JSON.stringify(design));
    await loadLabels();
    if (state.labelId === labelId) {
      if (hasDesign && !state.dirty) {
        applyDesignReplacement(design);
      } else {
        if (hasName) {
          state.design.name = design.name;
          labelNameInput.value = design.name;
        }
        if (!state.dirty) state.savedSnapshot = snapshotDesign();
        updateDirtyIndicator();
      }
    }
    return { label: saved, design };
  }

  function listAgentMedia() {
    const deadzone = leadingDeadzonePx();
    const describe = (item) => ({
      ...item,
      width_px: mmToPx(item.width_mm),
      length_px: mmToPx(item.length_mm),
      printable_length_mm: Math.max(0, Number(item.length_mm) - LEADING_DEADZONE_MM),
      printable_length_px: Math.max(0, mmToPx(item.length_mm) - deadzone),
    });
    const cfg = state.config;
    return {
      dpi: cfg.dpi || 300,
      deadzone_mm: LEADING_DEADZONE_MM,
      limits: {
        min_width_mm: cfg.min_width_mm || 5,
        max_width_mm: cfg.max_width_mm || 105,
        min_length_mm: cfg.min_length_mm || 10,
        max_length_mm: cfg.max_length_mm || 200,
      },
      current_media: state.printerMedia ? describe({ ...state.printerMedia }) : null,
      printer_sku: state.printer && state.printer.sku ? String(state.printer.sku) : '',
      presets: (cfg.presets || []).map(describe),
      skus: mediaCatalog().map(describe),
      templates: listAgentTemplates(),
    };
  }

  async function fetchAgentJob(id) {
    const jobId = Number(id);
    if (!Number.isInteger(jobId) || jobId <= 0) throw new Error('id must be a positive integer');
    const job = await api('GET', `/api/jobs/${jobId}`);
    if (Array.isArray(state.jobs)) {
      const index = state.jobs.findIndex((entry) => entry.id === job.id);
      if (index >= 0) state.jobs[index] = job;
      else state.jobs.unshift(job);
      renderJobs();
    }
    return job;
  }

  async function waitForAgentJob(id, options = {}) {
    const jobId = Number(id);
    if (!Number.isInteger(jobId) || jobId <= 0) throw new Error('id must be a positive integer');
    if (!options || typeof options !== 'object') throw new Error('wait options must be an object');
    const timeoutMs = options.timeout_ms == null ? 30000 : Number(options.timeout_ms);
    const intervalMs = options.interval_ms == null ? 500 : Number(options.interval_ms);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new Error('timeout_ms must be between 100 and 120000');
    if (!Number.isFinite(intervalMs) || intervalMs < 100 || intervalMs > 5000) throw new Error('interval_ms must be between 100 and 5000');
    const signal = options.signal || null;
    const checkAbort = () => {
      if (signal && signal.aborted) throw new DOMException('Tool execution aborted', 'AbortError');
    };
    const wait = (ms) => new Promise((resolve, reject) => {
      checkAbort();
      const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        cleanup();
        reject(new DOMException('Tool execution aborted', 'AbortError'));
      };
      const cleanup = () => { if (signal) signal.removeEventListener('abort', onAbort); };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
    const deadline = Date.now() + timeoutMs;
    let job = null;
    let terminal = false;
    while (true) {
      checkAbort();
      job = await fetchAgentJob(jobId);
      checkAbort();
      terminal = ['printed', 'failed', 'canceled'].includes(job.status);
      if (terminal) break;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await wait(Math.min(intervalMs, remaining));
    }
    return { job, terminal, timed_out: !terminal };
  }

  async function getAgentPrinterStatus(options = {}) {
    const refresh = !!(options && options.refresh);
    if (refresh) {
      const ok = await refreshStatus(true);
      if (!ok) throw new Error(state.serverError || 'Printer status refresh failed');
    } else {
      const printer = await api('GET', '/api/printer/status');
      state.printer = printer;
      state.serverError = '';
      syncPrinterMedia();
      renderPrinter();
    }
    state.lastPrinterSignature = JSON.stringify({ ...state.printer, last_checked_ms: 0 });
    return { printer: cloneElement(state.printer), summary: agentSummary(), refreshed: refresh };
  }

  function resolveAgentCopies(copies) {
    if (copies == null) return clamp(parseInt($('copies').value, 10) || 1, 1, 50);
    const value = Number(copies);
    if (!Number.isInteger(value) || value < 1 || value > 50) throw new Error('copies must be an integer between 1 and 50');
    return value;
  }

  const Studio = {
    getState: agentSummary,
    getDesign: (options = {}) => {
      const include = options.include_image_data !== false;
      const design = agentDesign(include);
      return {
        design,
        omitted_image_data: include ? 0 : state.design.elements.filter((el) => el.type === 'image' && el.data).length,
        state: agentSummary(),
      };
    },
    setDesign: (design) => setAgentDesign(design),
    setLabelProperties: (props) => setAgentLabelProperties(props),
    setMediaLock: (locked) => {
      if (typeof locked !== 'boolean') throw new Error('locked must be true or false');
      if (state.mediaLocked !== locked) toggleMediaSizeLock({ skipConfirm: true });
      if (state.mediaLocked !== locked) throw new Error('Media lock change was not applied');
      return { state: agentSummary() };
    },
    listTemplates: () => ({ templates: listAgentTemplates(), state: agentSummary() }),
    applyTemplate: (template_id) => {
      if (!applyTemplate(template_id, { skipConfirm: true })) throw new Error('Template was not applied (unknown template)');
      return { state: agentSummary() };
    },
    addElement: (element) => createAgentElement(element),
    addElements: (elements) => createAgentElements(elements),
    repeatElements: (options) => repeatAgentElements(options),
    distributeElements: (options) => distributeAgentElements(options),
    setImage: (options, requestOptions) => setAgentImage(options, requestOptions || {}),
    updateElement: (id, changes) => updateAgentElement(id, changes),
    removeElements: (ids) => removeAgentElements(ids),
    selectElements: (ids) => selectAgentElements(ids),
    arrangeElements: (options) => arrangeAgentElements(options),
    undo: () => {
      const performed = state.undo.length > 0;
      undo();
      return { performed, can_undo: state.undo.length > 0, can_redo: state.redo.length > 0, state: agentSummary() };
    },
    redo: () => {
      const performed = state.redo.length > 0;
      redo();
      return { performed, can_undo: state.undo.length > 0, can_redo: state.redo.length > 0, state: agentSummary() };
    },
    listSavedLabels: async () => {
      const labels = await api('GET', '/api/labels');
      state.labels = labels;
      renderLabels();
      return { labels };
    },
    getSavedLabel: async (id) => {
      const labelId = Number(id);
      if (!Number.isInteger(labelId) || labelId <= 0) throw new Error('id must be a positive integer');
      const raw = await api('GET', `/api/labels/${labelId}`);
      const design = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return { id: labelId, design: sanitizeDesign(design) };
    },
    updateSavedLabel: (id, options) => updateAgentSavedLabel(id, options),
    renameSavedLabel: (id, name) => updateAgentSavedLabel(id, { name }),
    saveLabel: async () => {
      const saved = await saveLabel();
      if (!saved) throw new Error(state.lastActionError || 'Save failed');
      return { label: saved, state: agentSummary() };
    },
    loadLabel: async (id) => {
      const ok = await loadLabel(Number(id), { skipConfirm: true });
      if (!ok) throw new Error(state.lastActionError || 'Load failed');
      return { state: agentSummary(), design: agentDesign(true) };
    },
    deleteLabel: async (id) => {
      const labelId = Number(id);
      if (!state.labels.some((label) => label.id === labelId)) await loadLabels();
      const ok = await deleteLabel(labelId, { skipConfirm: true });
      if (!ok) throw new Error(state.lastActionError || 'Delete failed');
      return { deleted_id: labelId };
    },
    newLabel: () => {
      const ok = newLabel(true);
      if (!ok) throw new Error(state.lastActionError || 'New label failed');
      return { state: agentSummary() };
    },
    printCurrent: async (copies) => {
      const resolved = resolveAgentCopies(copies);
      const job = await printCurrent(resolved);
      if (!job) throw new Error(state.lastActionError || 'Print failed');
      return { job };
    },
    printSaved: async (id, copies) => {
      const labelId = Number(id);
      if (!Number.isInteger(labelId) || labelId <= 0) throw new Error('id must be a positive integer');
      const resolved = resolveAgentCopies(copies);
      const job = await quickPrintLabel(labelId, resolved);
      if (!job) throw new Error(state.lastActionError || 'Print failed');
      return { job };
    },
    printTest: async () => {
      const job = await printTestLabel();
      if (!job) throw new Error(state.lastActionError || 'Test print failed');
      return { job };
    },
    getPrinterStatus: (options) => getAgentPrinterStatus(options || {}),
    listMedia: () => listAgentMedia(),
    listJobs: async () => {
      const jobs = await api('GET', '/api/jobs');
      state.jobs = jobs;
      renderJobs();
      return { jobs: cloneElement(jobs) };
    },
    getJob: async (id) => ({ job: await fetchAgentJob(id) }),
    waitForJob: (id, options) => waitForAgentJob(id, options || {}),
    manageJob: (action, id) => manageAgentJob(action, id),
    clearFinishedJobs: async () => {
      const res = await clearFinishedJobs({ skipConfirm: true });
      if (!res) throw new Error(state.lastActionError || 'Clear failed');
      return res;
    },
    setView: (options) => setAgentView(options),
    renderPreview: (maxWidthPx, options) => renderAgentPreview(maxWidthPx, options),
    exportLabel: (options) => exportAgentLabel(options || {}),
  };
  window.DymoStudio = Studio;

  async function poll() {
    if (document.hidden) return;
    await refreshJobs();
    if (state.tab === 'printer' || state.tab === 'queue' || !state.printerMedia) await refreshStatus();
  }

  async function init() {
    try {
      const cfg = await api('GET', '/api/config');
      if (cfg && Array.isArray(cfg.presets)) state.config = { ...state.config, ...cfg };
    } catch (err) {
      toast('Could not load server config: ' + err.message, 'error');
    }
    populatePresets();
    decorateUiIcons();
    updateResponsiveCopy();
    bindEvents();
    const restoredDraft = restoreDraftIfAny();
    if (!restoredDraft) applyDesignReplacement(blankDesign());
    populateTemplates();
    updateRulers();
    await Promise.allSettled([loadLabels(), refreshStatus(), refreshJobs()]);
    for (let attempt = 0; attempt < 3 && !state.printerMedia; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await refreshStatus();
    }
    if (window.DymoWebMCP) {
      window.DymoWebMCP.register(Studio).catch((err) => console.warn('WebMCP registration failed:', err));
    }
    poll();
    setInterval(poll, 5000);
    setInterval(() => {
      document.querySelectorAll('[data-created]').forEach((el) => {
        const ms = Number(el.dataset.created) || 0;
        el.textContent = fmtTime(ms);
      });
    }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    toast(restoredDraft ? `Restored unsaved draft: ${state.design.name}` : 'Ready — drag elements onto the label', 'success');
  }

  init();
})();
