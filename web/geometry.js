/* Pure geometry helpers for rotation, combined bounds, snapping and alignment. */
(function (root) {
  'use strict';

  function degToRad(deg) {
    return (Number(deg) || 0) * Math.PI / 180;
  }

  function normalizeDegrees(deg) {
    let out = (Number(deg) || 0) % 360;
    if (out > 180) out -= 360;
    if (out <= -180) out += 360;
    return Math.round(out * 1000) / 1000;
  }

  function rotatePoint(x, y, cx, cy, deg) {
    if (!deg) return { x, y };
    const rad = degToRad(deg);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = x - cx;
    const dy = y - cy;
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  }

  function boundsCenter(b) {
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }

  function rotatedCorners(b, deg) {
    const center = boundsCenter(b);
    const pts = [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ];
    return pts.map(([x, y]) => rotatePoint(x, y, center.x, center.y, deg));
  }

  function rotatedBounds(b, deg) {
    if (!deg) return { x: b.x, y: b.y, w: b.w, h: b.h };
    const pts = rotatedCorners(b, deg);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  function unionBounds(list) {
    const items = list.filter(Boolean);
    if (!items.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of items) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  function snapDelta(bounds, dx, dy, targetsX, targetsY, threshold) {
    const movingX = [bounds.x + dx, bounds.x + bounds.w / 2 + dx, bounds.x + bounds.w + dx];
    const movingY = [bounds.y + dy, bounds.y + bounds.h / 2 + dy, bounds.y + bounds.h + dy];
    let bestX = null;
    let bestY = null;
    for (const edge of movingX) {
      for (const target of targetsX) {
        const delta = target - edge;
        if (Math.abs(delta) <= threshold && (!bestX || Math.abs(delta) < Math.abs(bestX.delta))) {
          bestX = { delta, target };
        }
      }
    }
    for (const edge of movingY) {
      for (const target of targetsY) {
        const delta = target - edge;
        if (Math.abs(delta) <= threshold && (!bestY || Math.abs(delta) < Math.abs(bestY.delta))) {
          bestY = { delta, target };
        }
      }
    }
    return {
      dx: dx + (bestX ? bestX.delta : 0),
      dy: dy + (bestY ? bestY.delta : 0),
      guides: {
        x: bestX ? [bestX.target] : [],
        y: bestY ? [bestY.target] : [],
      },
    };
  }

  function alignElements(elements, boundsFn, mode) {
    const items = elements.map((el) => ({ el, b: boundsFn(el) }));
    if (items.length < 2) return false;
    const total = unionBounds(items.map((item) => item.b));
    if (!total) return false;
    for (const { el, b } of items) {
      if (mode === 'left') shiftElement(el, total.x - b.x, 0);
      else if (mode === 'center-h') shiftElement(el, (total.x + total.w / 2) - (b.x + b.w / 2), 0);
      else if (mode === 'right') shiftElement(el, (total.x + total.w) - (b.x + b.w), 0);
      else if (mode === 'top') shiftElement(el, 0, total.y - b.y);
      else if (mode === 'middle') shiftElement(el, 0, (total.y + total.h / 2) - (b.y + b.h / 2));
      else if (mode === 'bottom') shiftElement(el, 0, (total.y + total.h) - (b.y + b.h));
      else return false;
    }
    return true;
  }

  function shiftElement(el, dx, dy) {
    if (!dx && !dy) return;
    if (el.type === 'line') {
      el.x1 = Math.round(el.x1 + dx); el.x2 = Math.round(el.x2 + dx);
      el.y1 = Math.round(el.y1 + dy); el.y2 = Math.round(el.y2 + dy);
    } else {
      el.x = Math.round(el.x + dx);
      el.y = Math.round(el.y + dy);
    }
  }

  root.DymoGeometry = {
    degToRad,
    normalizeDegrees,
    rotatePoint,
    boundsCenter,
    rotatedCorners,
    rotatedBounds,
    unionBounds,
    snapDelta,
    alignElements,
    shiftElement,
  };
})(typeof window !== 'undefined' ? window : globalThis);
