/* DYMO Studio — label designer, library, print queue and printer dashboard. */
(() => {
  'use strict';

  const PX_PER_MM = 300 / 25.4;
  const FONTS = [
    ['sans-serif', 'Sans'],
    ['"DejaVu Sans", Arial, sans-serif', 'DejaVu Sans'],
    ['Georgia, serif', 'Serif'],
    ['"DejaVu Sans Mono", monospace', 'Mono'],
  ];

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
    selectedId: null,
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
    busy: { save: false, print: false, quick: 0, job: '' },
  };

  const $ = (id) => document.getElementById(id);
  const mobileLayout = window.matchMedia ? window.matchMedia('(max-width: 1024px)') : { matches: false };
  const coarsePointer = window.matchMedia ? window.matchMedia('(pointer: coarse)') : { matches: false };
  const canvas = $('editor-canvas');
  const ctx = canvas.getContext('2d');
  const labelNameInput = $('label-name');

  function uid() {
    return 'e' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
  }

  function blankDesign() {
    return { version: 1, name: 'Untitled Label', width_mm: 27, length_mm: 87, elements: [] };
  }

  function mmToPx(mm) {
    return Math.floor(Number(mm) * PX_PER_MM);
  }

  function designDims(d) {
    return { w: Math.max(1, mmToPx(d.length_mm)), h: Math.max(1, mmToPx(d.width_mm)) };
  }

  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value == null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'dataset') Object.assign(node.dataset, value);
        else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
        else if (key === 'text') node.textContent = value;
        else if (key === 'checked' || key === 'disabled' || key === 'selected') node[key] = !!value;
        else if (key === 'value') node.value = value;
        else node.setAttribute(key, String(value));
      }
    }
    appendChildren(node, children);
    return node;
  }

  function appendChildren(node, children) {
    for (const child of children) {
      if (child == null || child === false) continue;
      if (Array.isArray(child)) appendChildren(node, child);
      else if (child instanceof Node) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
  }

  function fieldComponent(label, prop, value, opts = {}) {
    const type = opts.type || 'number';
    const attrs = { 'data-prop': prop };
    if (opts.min != null) attrs.min = opts.min;
    if (opts.max != null) attrs.max = opts.max;
    if (opts.step != null) attrs.step = opts.step;
    if (type === 'textarea') {
      const control = h('textarea', { ...attrs, rows: opts.rows || 3 });
      control.value = value == null ? '' : String(value);
      return h('label', { class: 'field field-wide' }, h('span', {}, label), control);
    }
    if (type === 'select') {
      const control = h('select', attrs);
      for (const [v, l] of opts.options) control.appendChild(h('option', { value: v }, l));
      control.value = String(value);
      return h('label', { class: 'field' }, h('span', {}, label), control);
    }
    if (type === 'checkbox') {
      return h('label', { class: 'field field-inline' },
        h('input', { ...attrs, type: 'checkbox', checked: !!value }),
        h('span', {}, label));
    }
    const control = h('input', { ...attrs, type });
    control.value = value == null ? '' : String(value);
    return h('label', { class: 'field' }, h('span', {}, label), control);
  }

  function grid(className, children) {
    return h('div', { class: className }, children);
  }

  function button(text, attrs = {}) {
    return h('button', { type: 'button', ...attrs }, text);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function fmtTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    const now = Date.now();
    const diff = Math.max(0, now - d.getTime());
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  async function api(method, path, body, retried = false) {
    const init = { method, headers: {} };
    const token = window.localStorage.getItem('dymoApiToken') || '';
    if (token) init.headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    init.signal = controller.signal;
    let resp;
    let text = '';
    try {
      resp = await fetch(path, init);
      text = await resp.text();
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('Request timed out after 10s');
      throw new Error('Server unreachable');
    } finally {
      clearTimeout(timer);
    }
    if (resp.status === 401 && !retried) {
      const entered = window.prompt('This server requires an access token (DYMO_API_TOKEN):');
      if (entered && entered.trim()) {
        window.localStorage.setItem('dymoApiToken', entered.trim());
        return api(method, path, body, true);
      }
      throw new Error('Access token required');
    }
    if (!resp.ok) {
      let message = resp.statusText || 'Request failed';
      if (text) {
        try {
          const data = JSON.parse(text);
          if (data && data.message) message = data.message;
        } catch { /* ignore */ }
      }
      throw new Error(message);
    }
    if (resp.status === 204) return null;
    if (!text) return null;
    try { return JSON.parse(text); } catch { return text; }
  }

  function toast(message, kind) {
    const el = $('toast');
    el.textContent = message;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
  }

  // ---- Design model ---------------------------------------------------------

  function sanitizeDesign(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const out = blankDesign();
    out.name = typeof d.name === 'string' && d.name.trim() ? d.name : 'Untitled Label';
    const w = Number(d.width_mm);
    const l = Number(d.length_mm);
    out.width_mm = Number.isFinite(w) ? clamp(w, 5, 56) : 27;
    out.length_mm = Number.isFinite(l) ? clamp(l, 10, 200) : 87;
    out.elements = Array.isArray(d.elements) ? d.elements.filter(Boolean).map(normalizeElement) : [];
    return out;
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
    } else {
      e.x = Number(e.x) || 0; e.y = Number(e.y) || 0;
      e.w = Number(e.w) || 160; e.h = Number(e.h) || 90;
      e.strokeWidth = Number.isFinite(Number(e.strokeWidth)) ? Number(e.strokeWidth) : 6;
      e.fill = !!e.fill;
      if (e.type === 'rect') e.radius = Number(e.radius) || 0;
    }
    return e;
  }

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
    state.design = sanitizeDesign(design);
    state.savedSnapshot = snapshotDesign();
    state.selectedId = null;
    state.activeDrag = null;
    state.fieldBefore = null;
    labelNameInput.value = state.design.name;
    syncSizeControls();
    resizeCanvas();
    renderInspector();
    renderLayers();
    updateToolbar();
    updateDirtyIndicator();
    applyZoom();
  }

  function selectedElement() {
    return state.design.elements.find((e) => e.id === state.selectedId) || null;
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

  function isSafeImageDataUrl(src) {
    return typeof src === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src);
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

  function ensureImage(src) {
    if (!src) return null;
    let img = state.imageCache.get(src);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      img.onload = () => { drawEditor(); };
      img.onerror = () => { drawEditor(); };
      img.src = src;
      state.imageCache.set(src, img);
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
        state.imageCache.set(src, img);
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
    for (const el of design.elements) {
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
        const b = elementBounds(el);
        if (b.x < 0 || b.y < 0 || b.x + b.w > dims.w + 0.5 || b.y + b.h > dims.h + 0.5) {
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

  function drawElement(c, el) {
    c.save();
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
        c.drawImage(img, el.x, el.y, el.w, el.h);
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

  function drawSelection(c, el) {
    const b = elementBounds(el);
    c.save();
    c.strokeStyle = '#4f46e5';
    c.lineWidth = 2.2;
    c.setLineDash([7, 5]);
    c.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
    c.setLineDash([]);
    const size = 11;
    const points = el.type === 'line'
      ? [['start', el.x1, el.y1], ['end', el.x2, el.y2]]
      : handlePoints(b);
    for (const [, hx, hy] of points) {
      c.fillStyle = '#fff';
      c.fillRect(hx - size / 2, hy - size / 2, size, size);
      c.strokeStyle = '#4f46e5';
      c.lineWidth = 2.2;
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
    drawGrid(ctx, dims);
    for (const el of state.design.elements) drawElement(ctx, el);
    const sel = selectedElement();
    if (sel) drawSelection(ctx, sel);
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
    for (const el of design.elements) drawElement(c, el);
    _metricCtx = prev;
    if (editor) {
      const sel = design.elements.find((e) => e.id === state.selectedId);
      if (sel) drawSelection(c, sel);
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
    const availW = Math.max(60, scroll.clientWidth - padX);
    const availH = Math.max(60, scroll.clientHeight - padY);

    if (state.zoom === 'fit') {
      const scale = Math.min(1, availW / Math.max(1, canvas.width), availH / Math.max(1, canvas.height));
      setCanvasWidth(canvas.width * scale);
      return;
    }
    const pct = Number(state.zoom) || 100;
    const width = canvas.width * pct / 100;
    const height = canvas.height * pct / 100;
    setCanvasWidth(width);
    if (width > availW + 1 || height > availH + 1) scroll.classList.add('zoomed');
  }

  function updateResponsiveCopy() {
    const mobile = mobileLayout.matches;
    $('palette-hint').textContent = mobile ? 'Tap an item to add it to the label.' : 'Drag onto the label or click to add.';
    $('inspector-empty-text').textContent = mobile
      ? 'Tap an element on the label to edit it, or add one from Add.'
      : 'Select an element to edit it, or drag something from the left.';
    $('canvas-caption').textContent = mobile
      ? '300 DPI print preview · drag empty space to pan · use Zoom to scale'
      : '300 DPI print preview · drag elements to move · corner handles to resize';
  }

  // ---- Element creation and editing ----------------------------------------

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
    state.selectedId = el.id;
    pushUndo(before);
    drawEditor();
    renderInspector();
    renderLayers();
    updateDirtyIndicator();
  }

  function deleteSelected() {
    if (!state.selectedId) return;
    const before = snapshotDesign();
    state.design.elements = state.design.elements.filter((e) => e.id !== state.selectedId);
    state.selectedId = null;
    pushUndo(before);
    drawEditor();
    renderInspector();
    renderLayers();
  }

  function duplicateSelected() {
    const el = selectedElement();
    if (!el) return;
    const before = snapshotDesign();
    const copy = JSON.parse(JSON.stringify(el));
    copy.id = uid();
    if (copy.type === 'line') { copy.x1 += 16; copy.x2 += 16; copy.y1 += 16; copy.y2 += 16; }
    else { copy.x += 16; copy.y += 16; }
    state.design.elements.push(copy);
    state.selectedId = copy.id;
    pushUndo(before);
    drawEditor();
    renderInspector();
    renderLayers();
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
  }

  function selectElement(id) {
    state.selectedId = id;
    drawEditor();
    renderInspector();
    renderLayers();
    updateToolbar();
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
    const tol = Math.min(baseTol, Math.max(8 * perCss, minDim * 0.22));
    const points = sel.type === 'line'
      ? [['start', sel.x1, sel.y1], ['end', sel.x2, sel.y2]]
      : handlePoints(b);
    let best = null;
    let bestDist = Infinity;
    for (const [name, hx, hy] of points) {
      const d = Math.hypot(x - hx, y - hy);
      if (d <= tol && d < bestDist) { best = name; bestDist = d; }
    }
    return best;
  }

  function pointInElement(el, x, y) {
    if (el.type === 'line') {
      const dx = el.x2 - el.x1;
      const dy = el.y2 - el.y1;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((x - el.x1) * dx + (y - el.y1) * dy) / len2 : 0;
      t = clamp(t, 0, 1);
      const px = el.x1 + t * dx;
      const py = el.y1 + t * dy;
      return Math.hypot(x - px, y - py) <= Math.max(9, el.strokeWidth);
    }
    const b = elementBounds(el);
    const pad = 4;
    if (x < b.x - pad || y < b.y - pad || x > b.x + b.w + pad || y > b.y + b.h + pad) return false;
    if (el.type === 'ellipse') {
      const rx = Math.max(1, b.w / 2);
      const ry = Math.max(1, b.h / 2);
      const nx = (x - (b.x + rx)) / rx;
      const ny = (y - (b.y + ry)) / ry;
      return nx * nx + ny * ny <= 1.15;
    }
    return true;
  }

  function hitElement(x, y) {
    const els = state.design.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      if (pointInElement(els[i], x, y)) return els[i];
    }
    return null;
  }

  function clampBounds(x, y, w, h) {
    const dims = designDims(state.design);
    const minVisible = 12;
    return {
      x: clamp(x, -w + minVisible, dims.w - minVisible),
      y: clamp(y, -h + minVisible, dims.h - minVisible),
      w, h,
    };
  }

  function onPointerDown(ev) {
    if (state.activeDrag || ev.button !== 0) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    ev.preventDefault();
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    const p = eventPoint(ev);
    const sel = selectedElement();
    if (sel) {
      const handle = hitHandle(sel, p.x, p.y);
      if (handle) {
        state.before = snapshotDesign();
        state.activeDrag = {
          mode: 'resize', handle, startX: p.x, startY: p.y, pointerId: ev.pointerId,
          orig: JSON.parse(JSON.stringify(sel)), bounds: elementBounds(sel),
        };
        canvas.classList.add('dragging');
        return;
      }
    }
    const hit = hitElement(p.x, p.y);
    if (hit) {
      if (state.selectedId !== hit.id) {
        state.selectedId = hit.id;
        renderInspector();
        renderLayers();
        updateToolbar();
      }
      state.before = snapshotDesign();
      state.activeDrag = {
        mode: 'move', startX: p.x, startY: p.y, pointerId: ev.pointerId,
        orig: JSON.parse(JSON.stringify(hit)),
      };
      canvas.classList.add('dragging');
      drawEditor();
    } else {
      if (state.selectedId) {
        state.selectedId = null;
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
  }

  function onPointerMove(ev) {
    const drag = state.activeDrag;
    if (!drag) {
      const sel = selectedElement();
      if (sel) {
        const p = eventPoint(ev);
        const h = hitHandle(sel, p.x, p.y);
        const cursors = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', start: 'crosshair', end: 'crosshair' };
        canvas.style.cursor = h ? cursors[h] : (hitElement(p.x, p.y) ? 'grab' : 'default');
      } else {
        const p = eventPoint(ev);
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
    const p = eventPoint(ev);
    const el = state.design.elements.find((e) => e.id === drag.orig.id);
    if (!el) return;
    if (drag.mode === 'move') {
      const dx = p.x - drag.startX;
      const dy = p.y - drag.startY;
      if (el.type === 'line') {
        const b = elementBounds(drag.orig);
        const pos = clampBounds(b.x + dx, b.y + dy, b.w, b.h);
        const mdx = Math.round(pos.x - b.x);
        const mdy = Math.round(pos.y - b.y);
        el.x1 = Math.round(drag.orig.x1 + mdx); el.x2 = Math.round(drag.orig.x2 + mdx);
        el.y1 = Math.round(drag.orig.y1 + mdy); el.y2 = Math.round(drag.orig.y2 + mdy);
      } else {
        const b = elementBounds(drag.orig);
        const pos = clampBounds(drag.orig.x + dx, drag.orig.y + dy, b.w, b.h);
        el.x = Math.round(pos.x);
        el.y = Math.round(pos.y);
      }
    } else {
      applyResize(el, drag, p);
    }
    drawEditor();
  }

  function onPointerUp(ev) {
    const drag = state.activeDrag;
    if (!drag) return;
    if (drag.pointerId != null && ev.pointerId !== drag.pointerId) return;
    try { canvas.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    state.activeDrag = null;
    canvas.classList.remove('dragging');
    if (drag.mode === 'pan') { canvas.style.cursor = ''; return; }
    const before = state.before;
    state.before = null;
    pushUndo(before);
    drawEditor();
    renderInspector();
    renderLayers();
    updateDirtyIndicator();
  }

  // ---- Inspector -----------------------------------------------------------

  function renderInspector() {
    const el = selectedElement();
    const panel = $('inspector');
    const empty = $('inspector-empty');
    if (!el) {
      panel.classList.add('hidden');
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');
    panel.classList.remove('hidden');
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
        h('div', { style: { display: 'flex', gap: '14px', alignItems: 'center', paddingTop: '16px' } }, [
          fieldComponent('Bold', 'bold', el.bold, { type: 'checkbox' }),
          fieldComponent('Italic', 'italic', el.italic, { type: 'checkbox' }),
        ]),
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
    panel.replaceChildren(...nodes);
    bindInspector(el);
  }

  function bindInspector(el) {
    const panel = $('inspector');
    panel.querySelectorAll('[data-prop]').forEach((input) => {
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
        });
        input.addEventListener('change', () => {
          commitFieldEdit();
          renderLayers();
          updateDirtyIndicator();
        });
        input.addEventListener('blur', () => { commitFieldEdit(); });
      }
    });
    panel.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'toggle-password') {
          const input = panel.querySelector('[data-prop="fields.password"]');
          if (input) {
            const reveal = input.type === 'password';
            input.type = reveal ? 'text' : 'password';
            btn.textContent = reveal ? 'Hide password' : 'Show password';
          }
        } else if (action === 'replace-image') {
          openImagePicker(el.id);
        } else if (action === 'line-h' || action === 'line-v') {
          const before = snapshotDesign();
          const b = elementBounds(el);
          const cx = b.x + b.w / 2;
          const cy = b.y + b.h / 2;
          if (action === 'line-h') { el.x1 = b.x; el.x2 = b.x + b.w; el.y1 = cy; el.y2 = cy; }
          else { el.x1 = cx; el.x2 = cx; el.y1 = b.y; el.y2 = b.y + b.h; }
          pushUndo(before);
          drawEditor();
          renderInspector();
        }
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
    const intProps = ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'fontSize', 'strokeWidth', 'radius', 'wrapWidth'];
    if (intProps.includes(prop)) {
      value = Math.round(Number(value));
      if (!Number.isFinite(value)) value = 0;
    }
    if (prop === 'w' && el.type === 'qr') {
      el.w = clamp(value || 20, qrMinSize(el), 1200);
      el.h = el.w;
      return;
    }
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
    const el = selectedElement();
    if (!el) return;
    const row = document.querySelector(`.layer-row[data-id="${window.CSS && CSS.escape ? CSS.escape(el.id) : el.id}"] .layer-name`);
    if (row) row.textContent = layerLabel(el);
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
    const order = state.design.elements.map((e, i) => ({ e, i })).reverse();
    list.replaceChildren(...order.map(({ e, i }) => h('div', {
      class: 'layer-row' + (e.id === state.selectedId ? ' active' : ''),
      dataset: { id: e.id },
    }, [
      h('button', { class: 'layer-name', type: 'button', 'data-layer-select': e.id }, layerLabel(e)),
      h('span', { class: 'layer-kind' }, e.type),
      h('span', { class: 'layer-btns' }, [
        button('↑', { title: 'Move up', 'aria-label': 'Move layer up', 'data-layer-move': e.id, 'data-dir': '1', disabled: i === state.design.elements.length - 1 }),
        button('↓', { title: 'Move down', 'aria-label': 'Move layer down', 'data-layer-move': e.id, 'data-dir': '-1', disabled: i === 0 }),
      ]),
    ])));
  }

  // ---- Library persistence --------------------------------------------------

  function updateDirtyIndicator() {
    state.dirty = snapshotDesign() !== state.savedSnapshot;
    const chip = $('canvas-dims');
    chip.classList.toggle('dirty', state.dirty);
    chip.title = state.dirty ? 'Unsaved changes' : 'Saved';
  }

  function updateToolbar() {
    $('btn-undo').disabled = state.undo.length === 0;
    $('btn-redo').disabled = state.redo.length === 0;
    $('btn-duplicate').disabled = !state.selectedId;
    $('btn-delete').disabled = !state.selectedId;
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
        button('🖨', { title: 'Print this saved label', 'aria-label': 'Print saved label', 'data-label-print': l.id }),
        button('✕', { title: 'Delete saved label', 'aria-label': 'Delete saved label', class: 'danger', 'data-label-delete': l.id }),
      ]),
    ])));
  }

  function fmtNumber(n) {
    const x = Number(n);
    return Number.isInteger(x) ? String(x) : x.toFixed(1);
  }

  async function saveLabel() {
    if (state.busy.save) return;
    state.busy.save = true;
    $('btn-save').disabled = true;
    const name = labelNameInput.value.trim() || 'Untitled Label';
    labelNameInput.value = name;
    state.design.name = name;
    const body = JSON.stringify(state.design);
    try {
      let meta;
      try {
        if (state.labelId == null) {
          meta = await api('POST', '/api/labels', body);
          state.labelId = meta.id;
        } else {
          meta = await api('PUT', `/api/labels/${state.labelId}`, body);
        }
      } catch (putErr) {
        if (state.labelId != null && /not found/i.test(putErr.message)) {
          meta = await api('POST', '/api/labels', body);
          state.labelId = meta.id;
          toast('Saved as a new label (the old one no longer exists)', 'success');
        } else {
          throw putErr;
        }
      }
      state.savedSnapshot = snapshotDesign();
      updateDirtyIndicator();
      const refreshed = await loadLabels();
      if (refreshed) toast('Label saved', 'success');
    } catch (err) {
      toast('Save failed: ' + err.message, 'error');
    } finally {
      state.busy.save = false;
      $('btn-save').disabled = false;
    }
  }

  async function loadLabel(id) {
    if (state.dirty && !window.confirm('Discard unsaved changes and load this label?')) return false;
    try {
      const raw = await api('GET', `/api/labels/${id}`);
      const design = typeof raw === 'string' ? JSON.parse(raw) : raw;
      state.labelId = id;
      state.undo = [];
      state.redo = [];
      state.dirty = false;
      applyDesignReplacement(design);
      renderLabels();
      toast('Loaded ' + state.design.name);
      return true;
    } catch (err) {
      toast('Load failed: ' + err.message, 'error');
      return false;
    }
  }

  function newLabel(force = false) {
    if (!force && state.dirty && !window.confirm('Discard unsaved changes and start a new label?')) return;
    state.labelId = null;
    state.undo = [];
    state.redo = [];
    state.dirty = false;
    applyDesignReplacement(blankDesign());
    renderLabels();
    updateDirtyIndicator();
  }

  async function deleteLabel(id) {
    const meta = state.labels.find((l) => l.id === id);
    if (!meta) return;
    if (!window.confirm(`Delete saved label "${meta.name}"?`)) return;
    try {
      await api('DELETE', `/api/labels/${id}`);
      if (state.labelId === id) newLabel(true);
      await loadLabels();
      toast('Label deleted');
    } catch (err) {
      toast('Delete failed: ' + err.message, 'error');
    }
  }

  async function quickPrintLabel(id) {
    if (state.busy.quick === id) return;
    state.busy.quick = id;
    try {
      const copies = clamp(parseInt($('copies').value, 10) || 1, 1, 50);
      const raw = await api('GET', `/api/labels/${id}`);
      const design = sanitizeDesign(typeof raw === 'string' ? JSON.parse(raw) : raw);
      const b64 = await exportPngBase64(design);
      if (state.printer && (!state.printer.connected || !state.printer.responsive)) {
        toast('Printer is offline — job will wait in the queue');
      }
      await submitPrint(design.name || 'Saved label', id, copies, design, b64);
    } catch (err) {
      toast('Print failed: ' + err.message, 'error');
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

  async function printCurrent() {
    if (state.busy.print) return;
    state.busy.print = true;
    $('btn-print').disabled = true;
    const copies = clamp(parseInt($('copies').value, 10) || 1, 1, 50);
    $('copies').value = String(copies);
    const name = labelNameInput.value.trim() || 'Untitled Label';
    state.design.name = name;
    try {
      const snapshot = JSON.parse(JSON.stringify(state.design));
      snapshot.name = name;
      snapshot.width_mm = Number(snapshot.width_mm);
      snapshot.length_mm = Number(snapshot.length_mm);
      const b64 = await exportPngBase64(snapshot);
      await submitPrint(name, state.labelId, copies, snapshot, b64);
    } catch (err) {
      toast('Print failed: ' + err.message, 'error');
    } finally {
      state.busy.print = false;
      $('btn-print').disabled = false;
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
        h('div', { class: 'empty-icon' }, '🖨'),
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

  async function handleJobAction(action, id) {
    const busyKey = `${action}:${id}`;
    if (state.busy.job === busyKey) return;
    state.busy.job = busyKey;
    try {
      if (action === 'cancel') {
        await api('POST', `/api/jobs/${id}/cancel`);
        toast(`Job #${id} canceled`);
      } else if (action === 'retry') {
        await api('POST', `/api/jobs/${id}/retry`);
        toast(`Job #${id} queued again`, 'success');
      } else if (action === 'reprint') {
        const job = await api('POST', `/api/jobs/${id}/reprint`);
        toast(`Reprint queued as job #${job.id}`, 'success');
      } else if (action === 'delete') {
        if (!window.confirm(`Delete job #${id} from history?`)) { state.busy.job = ''; return; }
        await api('DELETE', `/api/jobs/${id}`);
        toast(`Job #${id} deleted`);
      }
      await refreshJobs();
      await refreshStatus();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.busy.job = '';
    }
  }

  // ---- Image upload ---------------------------------------------------------

  function openImagePicker(targetId, dropX, dropY) {
    state.imageTarget = { id: targetId || null, x: dropX, y: dropY };
    const input = $('image-input');
    input.value = '';
    input.click();
  }

  function loadImageFromFile(file, targetId, dropX, dropY) {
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
        state.selectedId = el.id;
        pushUndo(before);
        drawEditor();
        renderInspector();
        renderLayers();
      };
      img.onerror = () => toast('Could not read that image', 'error');
      img.src = String(reader.result);
    };
    reader.onerror = () => toast('Could not read that file', 'error');
    reader.readAsDataURL(file);
  }

  // ---- Sizes ----------------------------------------------------------------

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
    const cfg = state.config;
    const w = Number(width);
    const l = Number(length);
    if (!Number.isFinite(w) || !Number.isFinite(l) || w < (cfg.min_width_mm || 5) || w > (cfg.max_width_mm || 56) || l < (cfg.min_length_mm || 10) || l > (cfg.max_length_mm || 200)) {
      toast(`Size must be ${cfg.min_width_mm || 5}–${cfg.max_width_mm || 56} mm wide and ${cfg.min_length_mm || 10}–${cfg.max_length_mm || 200} mm long`, 'error');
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
      const b = elementBounds(el);
      if (b.x < 0 || b.y < 0 || b.x + b.w > dims.w + 0.5 || b.y + b.h > dims.h + 0.5) outside += 1;
    }
    if (!silent) toast(`Label size set to ${fmtNumber(l)} × ${fmtNumber(w)} mm${outside ? ` · ${outside} element(s) extend outside the label` : ''}`);
    return true;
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

    function clearMobilePanel(panel) {
      panel.classList.remove('open');
      panel.removeAttribute('role');
      panel.removeAttribute('aria-modal');
      panel.removeAttribute('aria-labelledby');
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
      if (ev.key === 'Escape' && activeMobilePanel) {
        ev.preventDefault();
        closeMobilePanels();
        return;
      }
      const t = ev.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        if (typing && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        saveLabel();
        return;
      }
      if (typing) return;
      if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === 'z') {
        ev.preventDefault(); undo(); return;
      }
      if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase() === 'z'))) {
        ev.preventDefault(); redo(); return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'd') {
        ev.preventDefault(); duplicateSelected(); return;
      }
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        if (state.selectedId) { ev.preventDefault(); deleteSelected(); }
        return;
      }
      if (ev.key === 'Escape') {
        if (state.selectedId) { state.selectedId = null; drawEditor(); renderInspector(); renderLayers(); }
        return;
      }
      if (state.selectedId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) {
        ev.preventDefault();
        const el = selectedElement();
        if (!el) return;
        const step = ev.shiftKey ? 10 : 1;
        const before = snapshotDesign();
        if (el.type === 'line') {
          if (ev.key === 'ArrowLeft') { el.x1 -= step; el.x2 -= step; }
          if (ev.key === 'ArrowRight') { el.x1 += step; el.x2 += step; }
          if (ev.key === 'ArrowUp') { el.y1 -= step; el.y2 -= step; }
          if (ev.key === 'ArrowDown') { el.y1 += step; el.y2 += step; }
        } else {
          if (ev.key === 'ArrowLeft') el.x -= step;
          if (ev.key === 'ArrowRight') el.x += step;
          if (ev.key === 'ArrowUp') el.y -= step;
          if (ev.key === 'ArrowDown') el.y += step;
        }
        pushUndo(before);
        drawEditor();
        renderInspector();
      }
    });

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('lostpointercapture', (ev) => {
      const drag = state.activeDrag;
      if (!drag || (drag.pointerId != null && ev.pointerId !== drag.pointerId)) return;
      state.activeDrag = null;
      state.before = null;
      canvas.classList.remove('dragging');
      canvas.style.cursor = '';
    });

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
      const btn = ev.target.closest('[data-add]');
      if (!btn) return;
      addElement(btn.dataset.add);
      if (mobileLayout.matches) closeMobilePanels();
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
    $('btn-new').addEventListener('click', newLabel);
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
      const sel = ev.target.closest('[data-layer-select]');
      if (sel) { selectElement(sel.dataset.layerSelect); return; }
      const move = ev.target.closest('[data-layer-move]');
      if (move) { moveLayer(move.dataset.layerMove, Number(move.dataset.dir)); return; }
    });

    $('job-list').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-job-action]');
      if (btn) handleJobAction(btn.dataset.jobAction, Number(btn.dataset.jobId));
    });

    $('btn-clear-jobs').addEventListener('click', async () => {
      if (!window.confirm('Clear all finished/failed/canceled jobs from history?')) return;
      try {
        const res = await api('DELETE', '/api/jobs');
        toast(`Cleared ${res && res.deleted != null ? res.deleted : 0} finished jobs`);
        await refreshJobs();
      } catch (err) { toast(err.message, 'error'); }
    });
    $('zoom-select').addEventListener('change', (ev) => {
      state.zoom = ev.target.value;
      applyZoom();
    });
    $('image-input').addEventListener('change', (ev) => {
      const file = ev.target.files && ev.target.files[0];
      const target = state.imageTarget || { id: null, x: null, y: null };
      state.imageTarget = null;
      if (file) loadImageFromFile(file, target.id, target.x, target.y);
    });
    $('image-input').addEventListener('cancel', () => { state.imageTarget = null; });
    window.addEventListener('beforeunload', (ev) => {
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
    if (mobileLayout.addEventListener) {
      mobileLayout.addEventListener('change', (ev) => {
        if (!ev.matches) closeMobilePanels(false);
        updateResponsiveCopy();
        applyZoom();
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
    if (state.selectedId && !state.design.elements.some((e) => e.id === state.selectedId)) state.selectedId = null;
    labelNameInput.value = state.design.name || 'Untitled Label';
    resizeCanvas();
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
    if (state.selectedId && !state.design.elements.some((e) => e.id === state.selectedId)) state.selectedId = null;
    labelNameInput.value = state.design.name || 'Untitled Label';
    resizeCanvas();
    renderInspector();
    renderLayers();
    updateToolbar();
    updateDirtyIndicator();
  }

  async function poll() {
    if (document.hidden) return;
    await refreshJobs();
    if (state.tab === 'printer' || state.tab === 'queue') await refreshStatus();
  }

  async function init() {
    try {
      const cfg = await api('GET', '/api/config');
      if (cfg && Array.isArray(cfg.presets)) state.config = { ...state.config, ...cfg };
    } catch (err) {
      toast('Could not load server config: ' + err.message, 'error');
    }
    populatePresets();
    updateResponsiveCopy();
    bindEvents();
    applyDesignReplacement(blankDesign());
    await Promise.allSettled([loadLabels(), refreshStatus(), refreshJobs()]);
    poll();
    setInterval(poll, 5000);
    setInterval(() => {
      document.querySelectorAll('[data-created]').forEach((el) => {
        const ms = Number(el.dataset.created) || 0;
        el.textContent = fmtTime(ms);
      });
    }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    toast('Ready — drag elements onto the label', 'success');
  }

  init();
})();
