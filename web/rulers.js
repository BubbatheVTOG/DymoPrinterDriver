/* Millimeter ruler canvas renderers. */
(function (root) {
  'use strict';

  function chooseStep(totalMm, spanPx, minLabelPx) {
    const pxPerMm = spanPx / Math.max(0.1, totalMm);
    const steps = [1, 2, 5, 10, 20, 50, 100];
    for (const step of steps) {
      if (step * pxPerMm >= minLabelPx || step === steps[steps.length - 1]) return step;
    }
    return 10;
  }

  function setupCanvas(canvas, cssW, cssH) {
    const dpr = Math.min(3, root.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    canvas.style.width = `${Math.max(1, Math.round(cssW))}px`;
    canvas.style.height = `${Math.max(1, Math.round(cssH))}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function drawHorizontal(canvas, totalMm, cssW, cssH, span) {
    const ctx = setupCanvas(canvas, cssW, cssH);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#eef1f7';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cssH - 0.5);
    ctx.lineTo(cssW, cssH - 0.5);
    ctx.stroke();
    const pxPerMm = cssW / Math.max(0.1, totalMm);
    const major = chooseStep(totalMm, cssW, 38);
    const minor = major >= 10 ? major / 5 : major / 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.fillStyle = '#475569';
    ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let mm = 0; mm <= totalMm + 0.0001; mm += minor) {
      const x = mm * pxPerMm;
      const isMajor = Math.abs(mm / major - Math.round(mm / major)) < 0.001;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, cssH);
      ctx.lineTo(x + 0.5, cssH - (isMajor ? 9 : 5));
      ctx.stroke();
      if (isMajor) ctx.fillText(String(Math.round(mm)), x, 3);
    }
    if (span) {
      const start = Math.max(0, Math.min(totalMm, Number(span.start) || 0));
      const end = Math.max(0, Math.min(totalMm, Number(span.end) || 0));
      const x0 = Math.min(start, end) * pxPerMm;
      const x1 = Math.max(start, end) * pxPerMm;
      ctx.fillStyle = 'rgba(79, 70, 229, 0.22)';
      ctx.fillRect(x0, 0, Math.max(1, x1 - x0), cssH);
      ctx.strokeStyle = '#4f46e5';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x0 + 0.5, cssH); ctx.lineTo(x0 + 0.5, cssH - 12);
      ctx.moveTo(x1 + 0.5, cssH); ctx.lineTo(x1 + 0.5, cssH - 12);
      ctx.stroke();
    }
  }

  function drawVertical(canvas, totalMm, cssW, cssH, span) {
    const ctx = setupCanvas(canvas, cssW, cssH);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#eef1f7';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cssW - 0.5, 0);
    ctx.lineTo(cssW - 0.5, cssH);
    ctx.stroke();
    const pxPerMm = cssH / Math.max(0.1, totalMm);
    const major = chooseStep(totalMm, cssH, 38);
    const minor = major >= 10 ? major / 5 : major / 2;
    ctx.strokeStyle = '#94a3b8';
    ctx.fillStyle = '#475569';
    ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let mm = 0; mm <= totalMm + 0.0001; mm += minor) {
      const y = mm * pxPerMm;
      const isMajor = Math.abs(mm / major - Math.round(mm / major)) < 0.001;
      ctx.beginPath();
      ctx.moveTo(cssW, y + 0.5);
      ctx.lineTo(cssW - (isMajor ? 9 : 5), y + 0.5);
      ctx.stroke();
      if (isMajor) {
        ctx.save();
        ctx.translate(8, y);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(Math.round(mm)), 0, 0);
        ctx.restore();
      }
    }
    if (span) {
      const start = Math.max(0, Math.min(totalMm, Number(span.start) || 0));
      const end = Math.max(0, Math.min(totalMm, Number(span.end) || 0));
      const y0 = Math.min(start, end) * pxPerMm;
      const y1 = Math.max(start, end) * pxPerMm;
      ctx.fillStyle = 'rgba(79, 70, 229, 0.22)';
      ctx.fillRect(0, y0, cssW, Math.max(1, y1 - y0));
      ctx.strokeStyle = '#4f46e5';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cssW, y0 + 0.5); ctx.lineTo(cssW - 12, y0 + 0.5);
      ctx.moveTo(cssW, y1 + 0.5); ctx.lineTo(cssW - 12, y1 + 0.5);
      ctx.stroke();
    }
  }

  root.DymoRulers = { drawHorizontal, drawVertical, chooseStep };
})(typeof window !== 'undefined' ? window : globalThis);
