import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('./model.js');
require('./geometry.js');
require('./templates.js');
require('./io.js');
require('./rulers.js');
require('./qr.js');
require('./view.js');

const M = globalThis.DymoModel;
const G = globalThis.DymoGeometry;
const T = globalThis.DymoTemplates;

test('model sanitizes elements and preserves editor metadata', () => {
  const design = M.sanitizeDesign({
    name: 'Test',
    width_mm: 32,
    length_mm: 56,
    elements: [
      { id: 'a', type: 'text', text: 'Hello', rotation: 405, visible: false, locked: true, groupId: 'g1' },
      { id: 'b', type: 'rect', x: 10, y: 20, w: 30, h: 40 },
    ],
  });
  assert.equal(design.name, 'Test');
  assert.equal(design.elements.length, 2);
  assert.equal(design.elements[0].rotation, 405);
  assert.equal(design.elements[0].visible, false);
  assert.equal(design.elements[0].locked, true);
  assert.equal(design.elements[0].groupId, 'g1');
  assert.equal(design.elements[1].visible, true);
  assert.equal(design.elements[1].locked, false);
});

test('model cloneElements remaps ids and groups while offsetting geometry', () => {
  const source = [
    { id: 'a', type: 'rect', x: 10, y: 20, w: 30, h: 40, groupId: 'g1', locked: true },
    { id: 'b', type: 'line', x1: 1, y1: 2, x2: 3, y2: 4, groupId: 'g1', locked: true },
  ].map(M.normalizeElement);
  const copies = M.cloneElements(source, { dx: 5, dy: 6 });
  assert.notEqual(copies[0].id, source[0].id);
  assert.notEqual(copies[1].id, source[1].id);
  assert.equal(copies[0].groupId, copies[1].groupId);
  assert.notEqual(copies[0].groupId, source[0].groupId);
  assert.equal(copies[0].x, 15);
  assert.equal(copies[1].x1, 6);
  assert.equal(copies[0].locked, false);
});

test('printer media mapping, compatibility and fit-to-size centering', () => {
  const media = M.mediaForSku('30252');
  assert.equal(media.width_mm, 28);
  assert.equal(media.length_mm, 89);
  assert.equal(M.mediaForSku('unknown'), null);
  assert.equal(M.sizesCompatible({ width_mm: 27, length_mm: 87 }, media), true);
  assert.equal(M.sizesCompatible({ width_mm: 12, length_mm: 47 }, media), false);
  const source = M.sanitizeDesign({
    name: 'Centered', width_mm: 27, length_mm: 87,
    elements: [{ id: 'r', type: 'rect', x: 388, y: 109, w: 250, h: 100, strokeWidth: 0, fill: true }],
  });
  const fitted = M.fitDesignToSize(source, 28, 89);
  assert.equal(fitted.width_mm, 28);
  assert.equal(fitted.length_mm, 89);
  const targetDims = M.designDims(fitted);
  const el = fitted.elements[0];
  assert.ok(Math.abs((el.x + el.w / 2) - targetDims.w / 2) <= 1);
  assert.ok(Math.abs((el.y + el.h / 2) - targetDims.h / 2) <= 1);
  const address = T.buildForSize('address', { width_mm: 28, length_mm: 89 });
  assert.equal(address.width_mm, 28);
  assert.equal(address.length_mm, 89);
  assert.equal(address.elements.length, 5);
});


test('leading dead zone matches driver geometry and templates stay out of it', () => {
  assert.equal(M.LEADING_DEADZONE_MM, 6);
  assert.equal(M.leadingDeadzonePx(), 71);
  for (const tpl of T.list()) {
    const design = T.build(tpl.id, { width_mm: 27, length_mm: 87 });
    for (const el of design.elements) {
      const left = el.type === 'line' ? Math.min(el.x1, el.x2) : el.x;
      assert.ok(left >= 71, `${tpl.id}/${el.id} starts inside the unprintable leading strip`);
    }
  }
});

test('geometry handles rotation, AABB, snapping and alignment', () => {
  const p = G.rotatePoint(10, 0, 0, 0, 90);
  assert.ok(Math.abs(p.x) < 1e-6 && Math.abs(p.y - 10) < 1e-6);
  const b = G.rotatedBounds({ x: 0, y: 0, w: 20, h: 10 }, 90);
  assert.ok(Math.abs(b.w - 10) < 1e-6 && Math.abs(b.h - 20) < 1e-6);
  const snap = G.snapDelta({ x: 0, y: 0, w: 20, h: 10 }, 4, 98, [0, 100], [0, 100], 8);
  assert.equal(snap.dx, 0);
  assert.equal(snap.dy, 100);
  assert.deepEqual(snap.guides.x, [0]);
  assert.deepEqual(snap.guides.y, [100]);
  const els = [
    { type: 'rect', x: 10, y: 10, w: 20, h: 10 },
    { type: 'rect', x: 50, y: 40, w: 10, h: 10 },
  ];
  assert.equal(G.alignElements(els, (el) => ({ x: el.x, y: el.y, w: el.w, h: el.h }), 'left'), true);
  assert.equal(els[0].x, 10);
  assert.equal(els[1].x, 10);
});

test('templates build usable designs and calibration pattern', () => {
  const list = T.list();
  assert.ok(list.length >= 7);
  for (const tpl of list) {
    const design = T.build(tpl.id, { width_mm: 27, length_mm: 87 });
    assert.ok(design.elements.length > 0, `${tpl.id} should have elements`);
  }
  const cal = T.buildCalibration(56, 32);
  assert.ok(cal.elements.length > 5);
  assert.equal(cal.width_mm, 56);
  assert.equal(cal.length_mm, 32);
  const compact = T.buildCalibration(12, 47);
  assert.ok(compact.elements.length > 0);
});

test('template layouts stay in bounds, avoid QR collisions and keep QR density', () => {
  for (const tpl of T.list()) {
    if (tpl.id === 'calibration') continue;
    const design = T.build(tpl.id, { width_mm: 27, length_mm: 87 });
    const dims = M.designDims(design);
    const match = /(\d+(?:\.\d+)?) × (\d+(?:\.\d+)?) mm$/.exec(tpl.name);
    assert.ok(match, `${tpl.id} name should include length × width`);
    assert.equal(Number(match[1]), design.length_mm, `${tpl.id} length mismatch`);
    assert.equal(Number(match[2]), design.width_mm, `${tpl.id} width mismatch`);
    const ids = new Set();
    for (const el of design.elements) {
      assert.ok(!ids.has(el.id), `${tpl.id} duplicate element id ${el.id}`);
      ids.add(el.id);
      if (el.type === 'line') {
        for (const v of [el.x1, el.x2]) assert.ok(v >= 0 && v <= dims.w, `${tpl.id}/${el.id} line x out of bounds`);
        for (const v of [el.y1, el.y2]) assert.ok(v >= 0 && v <= dims.h, `${tpl.id}/${el.id} line y out of bounds`);
      } else if (el.type === 'text') {
        const width = String(el.text).length * el.fontSize * (el.bold ? 0.65 : 0.60);
        const height = el.fontSize * 1.18;
        assert.ok(el.x >= 0 && el.y >= 0, `${tpl.id}/${el.id} starts outside label`);
        assert.ok(el.x + width <= dims.w + 1, `${tpl.id}/${el.id} text exceeds label width`);
        assert.ok(el.y + height <= dims.h + 1, `${tpl.id}/${el.id} text exceeds label height`);
        for (const qr of design.elements.filter((item) => item.type === 'qr')) {
          const overlapsV = el.y < qr.y + qr.h && el.y + height > qr.y;
          if (overlapsV) {
            assert.ok(el.x + width <= qr.x - 8, `${tpl.id}/${el.id} overlaps QR ${qr.id}`);
          }
        }
      } else if (el.type === 'qr') {
        assert.ok(el.x >= 0 && el.y >= 0 && el.x + el.w <= dims.w + 1 && el.y + el.h <= dims.h + 1, `${tpl.id}/${el.id} QR out of bounds`);
        if ((el.qrType || 'text') === 'text') {
          const enc = globalThis.QRCodeGen.encode(el.data || '', el.ecl || 'M');
          const modulePx = Math.floor(Math.min(el.w, el.h) / (enc.size + 8));
          assert.ok(modulePx >= 4, `${tpl.id}/${el.id} QR module density ${modulePx}px < 4px`);
        }
      } else {
        assert.ok(el.x >= 0 && el.y >= 0 && el.x + el.w <= dims.w + 1 && el.y + el.h <= dims.h + 1, `${tpl.id}/${el.id} shape out of bounds`);
      }
    }
  }
});

test('view helpers step/pinch zoom and scale touch selection metrics', () => {
  const V = globalThis.DymoView;
  assert.equal(V.nextZoom(34, 1), 50);
  assert.equal(V.nextZoom(100, -1), 75);
  assert.equal(V.nextZoom(400, 1), 400);
  assert.equal(V.nextZoom(17, -1), 15);
  assert.equal(V.pinchZoom(100, 100, 150), 150);
  assert.equal(V.pinchZoom(100, 100, 9999), 400);
  const touch = V.selectionMetrics({ canvasWidth: 1051, displayWidth: 336, touch: true });
  assert.ok(touch.handle / touch.ratio >= 16);
  assert.ok(touch.line > 2.2);
  const desktop = V.selectionMetrics({ canvasWidth: 1051, displayWidth: 600, touch: false });
  assert.equal(desktop.handle, 11);
});

test('IO helpers sanitize filenames and decode data URLs', async () => {
  const IO = globalThis.DymoIO;
  assert.equal(IO.safeFilename('  My: Label / 1  ', 'fallback'), 'My- Label - 1');
  assert.equal(IO.safeFilename('', 'fallback'), 'fallback');
  const blob = IO.dataUrlToBlob('data:text/plain;base64,aGVsbG8=');
  assert.equal(await blob.text(), 'hello');
});
