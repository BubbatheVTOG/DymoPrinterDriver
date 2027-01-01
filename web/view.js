/* Pure view helpers: zoom stepping/pinch math and touch-scaled selection metrics. */
(function (root) {
  'use strict';

  const ZOOM_LEVELS = [15, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400];
  const MIN_ZOOM = 15;
  const MAX_ZOOM = 400;

  function nextZoom(current, direction) {
    const value = Number(current) || 100;
    if (direction > 0) return ZOOM_LEVELS.find((level) => level > value + 1) ?? MAX_ZOOM;
    return [...ZOOM_LEVELS].reverse().find((level) => level < value - 1) ?? Math.min(value, MIN_ZOOM);
  }

  function pinchZoom(startZoom, startDist, currentDist) {
    const start = Number(startZoom) || 100;
    const base = Math.max(1, Number(startDist) || 1);
    const next = start * (Number(currentDist) || 0) / base;
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(next)));
  }

  function selectionMetrics({ canvasWidth, displayWidth, touch }) {
    const ratio = Number(canvasWidth) / Math.max(1, Number(displayWidth) || 1);
    if (!touch) {
      return { touch: false, ratio, line: 2.2, inset: 3, dash: [7, 5], handle: 11, handleLine: 2.2 };
    }
    return {
      touch: true,
      ratio,
      line: Math.max(1.6, 2.4 * ratio),
      inset: Math.max(3, 6 * ratio),
      dash: [Math.max(14, 7 * ratio), Math.max(9, 5 * ratio)],
      handle: Math.max(16, 16 * ratio),
      handleLine: Math.max(1.6, 2.4 * ratio),
    };
  }

  root.DymoView = { ZOOM_LEVELS, MIN_ZOOM, MAX_ZOOM, nextZoom, pinchZoom, selectionMetrics };
})(typeof window !== 'undefined' ? window : globalThis);
