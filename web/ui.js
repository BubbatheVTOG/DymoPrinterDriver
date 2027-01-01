/* Reusable DOM builders and display formatters. */
(function (root) {
  'use strict';

  function appendChildren(node, children) {
    for (const child of children) {
      if (child == null || child === false) continue;
      if (Array.isArray(child)) appendChildren(node, child);
      else if (child instanceof Node) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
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

  const ICONS = {
    undo: [['path', { d: 'M9 14 4 9l5-5' }], ['path', { d: 'M4 9h10a6 6 0 0 1 6 6v1' }]],
    redo: [['path', { d: 'm15 14 5-5-5-5' }], ['path', { d: 'M20 9H10a6 6 0 0 0-6 6v1' }]],
    duplicate: [['rect', { x: 8, y: 8, width: 11, height: 11, rx: 2 }], ['path', { d: 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1' }]],
    trash: [['path', { d: 'M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6' }]],
    group: [['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }], ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1 }], ['path', { d: 'M10 14H3v7M14 10V3h7' }]],
    ungroup: [['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }], ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1 }], ['path', { d: 'M12 5h8M16 2l3 3-3 3M12 19H4M8 16l-3 3 3 3' }]],
    rotate: [['path', { d: 'M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7' }]],
    multi: [['rect', { x: 3, y: 3, width: 8, height: 8, rx: 1 }], ['rect', { x: 13, y: 13, width: 8, height: 8, rx: 1 }], ['path', { d: 'M12 7h6M15 4l3 3-3 3' }]],
    snap: [['path', { d: 'M4 4h16v16H4zM12 4v16M4 12h16' }]],
    rulers: [['path', { d: 'M3 3h18v8H3z' }], ['path', { d: 'M3 3h8v18H3z' }], ['path', { d: 'M7 7v2M11 7v2M15 7v2M7 11h2M11 11h2M7 15h2M7 17h2' }]],
    margins: [['rect', { x: 3, y: 3, width: 18, height: 18, rx: 2 }], ['rect', { x: 7, y: 7, width: 10, height: 10, rx: 1, 'stroke-dasharray': '2 2' }]],
    preview: [['path', { d: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
    eye: [['path', { d: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
    'eye-off': [['path', { d: 'M3 3l18 18M10.6 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-2.4 3.3M6.5 6.7A17 17 0 0 0 2 12s4 7 10 7c1.4 0 2.6-.3 3.7-.8' }], ['path', { d: 'M9.9 9.9a3 3 0 0 0 4.2 4.2' }]],
    lock: [['rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }], ['path', { d: 'M8 11V8a4 4 0 0 1 8 0v3M12 15v2' }]],
    unlock: [['rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }], ['path', { d: 'M8 11V8a4 4 0 0 1 7.4-2M12 15v2' }]],
    'arrow-up': [['path', { d: 'M12 19V5M6 11l6-6 6 6' }]],
    'arrow-down': [['path', { d: 'M12 5v14M6 13l6 6 6-6' }]],
    print: [['path', { d: 'M6 9V3h12v6M6 18h12v3H6z' }], ['rect', { x: 3, y: 9, width: 18, height: 9, rx: 2 }]],
    close: [['path', { d: 'M6 6l12 12M18 6 6 18' }]],
    save: [['path', { d: 'M5 3h12l3 3v15H4V4a1 1 0 0 1 1-1Z' }], ['path', { d: 'M8 3v6h8V3M8 15h8v4H8z' }]],
    new: [['path', { d: 'M12 5v14M5 12h14' }]],
    refresh: [['path', { d: 'M20 11a8 8 0 1 0-.7 4M20 4v7h-7' }]],
    'zoom-in': [['circle', { cx: 10.5, cy: 10.5, r: 6.5 }], ['path', { d: 'm16 16 5 5M8 10.5h5M10.5 8v5' }]],
    'zoom-out': [['circle', { cx: 10.5, cy: 10.5, r: 6.5 }], ['path', { d: 'm16 16 5 5M8 10.5h5' }]],
    'chevron-down': [['path', { d: 'm6 9 6 6 6-6' }]],
    'chevron-up': [['path', { d: 'm6 15 6-6 6 6' }]],
  };

  function icon(name, size = 16) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of ICONS[name] || ICONS.close) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
      svg.appendChild(node);
    }
    return svg;
  }

  function fmtTime(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    const diff = Math.max(0, Date.now() - d.getTime());
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function fmtNumber(n) {
    const x = Number(n);
    return Number.isInteger(x) ? String(x) : x.toFixed(1);
  }

  root.DymoUI = { h, appendChildren, fieldComponent, grid, button, fmtTime, fmtNumber, icon };
})(typeof window !== 'undefined' ? window : globalThis);
