#!/usr/bin/env node
/* Headless Chromium/CDP smoke test for the DYMO Studio web UI.
 * Usage: node scripts/ui-smoke.mjs (CHROMIUM=chromium to override browser binary).
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(root, 'web');
const chromium = process.env.CHROMIUM || 'chromium';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const now = Date.now();
let storedLabelName = 'Smoke Label';

function json(res, body, status = 200) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const method = req.method || 'GET';
  const job = { id: 1, name: 'Smoke Label', status: 'printed', copies: 2, copies_done: 2, width_mm: 28, length_mm: 89, created_ms: now - 60000, updated_ms: now };
  const label = { id: 1, name: storedLabelName, width_mm: 28, length_mm: 89, updated_ms: now };
  if (url.pathname === '/api/config') return json(res, { presets: [], dpi: 300 });
  if (url.pathname === '/api/labels') {
    if (method === 'GET') return json(res, []);
    return json(res, label, method === 'POST' ? 201 : 200);
  }
  if (url.pathname === '/api/labels/1') {
    if (method === 'DELETE') { res.writeHead(204); res.end(); return; }
    if (method === 'GET') return json(res, { version: 1, name: storedLabelName, width_mm: 28, length_mm: 89, elements: [] });
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try { const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (parsed && parsed.name) storedLabelName = parsed.name; } catch { /* keep default */ }
      json(res, { ...label, name: storedLabelName });
    });
    return;
  }
  if (url.pathname === '/api/jobs') {
    if (method === 'GET') return json(res, [job]);
    if (method === 'DELETE') return json(res, { deleted: 0 });
    return json(res, job, 202);
  }
  if (/^\/api\/jobs\/\d+$/.test(url.pathname)) {
    if (method === 'DELETE') { res.writeHead(204); res.end(); return; }
    return json(res, job);
  }
  if (url.pathname === '/api/printer/status') {
    return json(res, {
      connected: true, responsive: true, print_status: 0, print_status_text: 'idle / ready',
      product: 'DYMO LabelWriter 550', sku: '30252', label_count: 100, head_dots: 672,
      density: 100, bay_status: 8, head_voltage: 24, last_checked_ms: now, cached: false,
    });
  }
  if (url.pathname.startsWith('/api/')) return json(res, { id: 1, deleted: 0 });
  const rel = url.pathname === '/' ? 'index.html' : url.pathname === '/docs' ? 'api-docs.html' : url.pathname.slice(1);
  const file = path.resolve(webDir, rel);
  if (!file.startsWith(webDir + path.sep) || !fs.existsSync(file)) {
    res.writeHead(404); res.end('not found'); return;
  }
  const data = fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Content-Length': data.length });
  res.end(data);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const debugPort = 9400 + Math.floor(Math.random() * 400);
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dymo-ui-smoke-'));
const browser = spawn(chromium, [
  '--headless=new', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`, `http://127.0.0.1:${port}/`,
], { stdio: 'ignore' });
browser.on('error', (err) => { throw new Error(`could not launch ${chromium}: ${err.message}`); });

let ws;
let messageId = 0;
const pending = new Map();
const errors = [];
const dialogs = [];

async function connect() {
  for (let i = 0; i < 50; i += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Chromium DevTools endpoint did not become ready');
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++messageId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }, 10000);
    pending.set(id, (value) => { clearTimeout(timer); resolve(value); });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.result.exceptionDetails) throw new Error(JSON.stringify(result.result.exceptionDetails));
  return result.result.result.value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  ws = new WebSocket(await connect());
  await new Promise((resolve) => { ws.onopen = resolve; });
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
    if (message.method === 'Page.javascriptDialogOpening') {
      if (message.params.message) dialogs.push(message.params.message);
      send('Page.handleJavaScriptDialog', { accept: true });
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__webmcpTools = new Map(); window.toolManager = { registerTool: async (tool) => { window.__webmcpTools.set(tool.name, tool); }, waitForToolsUntil: () => {} };` });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await sleep(1000);
  for (let i = 0; i < 15; i += 1) {
    if (await evaluate(`!document.querySelector('#size-lock-row').hidden`)) break;
    await sleep(250);
  }
  const desktop = await evaluate(`(() => {
    const q = (s) => document.querySelector(s);
    const opts = [...q('#template-select').options];
    return {
      dims: q('#canvas-dims').textContent,
      lock: q('#size-lock-note').textContent,
      locked: q('#label-width').disabled,
      separator: opts.some((o) => o.dataset.separator),
      compat: opts.filter((o) => o.dataset.compatible === 'true').length,
      incompat: opts.filter((o) => o.dataset.compatible === 'false').length,
    };
  })()`);
  assert(desktop.dims.startsWith('89 × 28 mm'), `expected 89 × 28 mm lock, got ${desktop.dims}`);
  assert(desktop.locked && desktop.compat > 0 && desktop.separator && desktop.incompat > 0, 'template grouping/media lock invalid');
  const mcp = await evaluate(`(async () => {
    await window.DymoWebMCP.ready;
    const names = [...window.__webmcpTools.keys()];
    const add = await window.__webmcpTools.get('add_element').execute({ type: 'text', text: 'Agent', x: 40, y: 40 });
    const changed = await window.__webmcpTools.get('update_element').execute({ id: add.id, changes: { fontSize: 40, rotation: 15 } });
    const removed = await window.__webmcpTools.get('remove_elements').execute({ ids: [add.id] });
    const preview = await window.__webmcpTools.get('get_label_preview').execute({ max_width_px: 128 });
    const openapi = await (await fetch('/openapi.json')).json();
    const docs = await fetch('/docs');
    return {
      count: names.length,
      hasSchema: !!window.__webmcpTools.get('add_element').naturalLanguageProperties.inputSchema,
      annotation: window.__webmcpTools.get('print_label').naturalLanguageProperties.annotations.effectHint,
      changedFont: changed.element.fontSize,
      changedRotation: changed.element.rotation,
      removed: removed.removed_ids.length,
      preview: preview.data_url.startsWith('data:image/png') && preview.width_px === 128,
      openapi: openapi.openapi,
      paths: Object.keys(openapi.paths).length,
      docsOk: docs.ok,
    };
  })()`);
  assert(mcp.count >= 20 && mcp.hasSchema && mcp.annotation === 'consequential', `WebMCP tool surface invalid: ${JSON.stringify(mcp)}`);
  assert(mcp.changedFont === 40 && mcp.changedRotation === 15 && mcp.removed === 1 && mcp.preview, `WebMCP edit flow failed: ${JSON.stringify(mcp)}`);
  assert(mcp.openapi === '3.1.0' && mcp.paths >= 10 && mcp.docsOk, `OpenAPI/docs invalid: ${JSON.stringify(mcp)}`);
  const headless = await evaluate(`(async () => {
    const oldConfirm = window.confirm;
    window.confirm = () => { throw new Error('unexpected window.confirm in WebMCP path'); };
    try {
      const t = window.__webmcpTools;
      const design = { name: 'Headless Agent', width_mm: 28, length_mm: 89, elements: [] };
      await t.get('set_design').execute({ design });
      const batch = await t.get('add_elements').execute({ elements: [
        { type: 'rect', x: 80, y: 30, w: 40, h: 20 },
        { type: 'rect', x: 150, y: 30, w: 40, h: 20 },
      ] });
      const repeated = await t.get('repeat_elements').execute({ ids: [batch.ids[0]], nx: 2, ny: 2, dx: 44, dy: 24 });
      const hiddenBatch = await t.get('add_elements').execute({ elements: [
        { type: 'rect', x: 80, y: 180, w: 20, h: 20, visible: false, groupId: 'grp' },
        { type: 'rect', x: 110, y: 180, w: 20, h: 20, groupId: 'grp' },
      ] });
      const groupedRepeat = await t.get('repeat_elements').execute({ ids: hiddenBatch.ids, nx: 2, ny: 1, dx: 40, dy: 0 });
      const groupedDesign = await t.get('get_design').execute({ include_image_data: false });
      const groupedCopies = groupedDesign.design.elements.filter((el) => groupedRepeat.ids.includes(el.id));
      const distributed = await t.get('distribute_elements').execute({ ids: batch.ids, axis: 'horizontal' });
      const image = await t.get('set_image').execute({
        base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        x: 80, y: 80, w: 30, h: 30, fit: 'contain', name: 'Agent pixel',
      });
      const exported = await t.get('export_label').execute({ format: 'json' });
      const exportedPng = await t.get('export_label').execute({ format: 'png', max_width_px: 256 });
      const media = await t.get('list_media').execute({});
      const job = await t.get('get_job').execute({ id: 1 });
      const waited = await t.get('wait_for_job').execute({ id: 1, timeout_ms: 1000, interval_ms: 100 });
      const printed = await t.get('print_label').execute({ target: 'test' });
      const cleared = await t.get('clear_finished_jobs').execute({});
      const status = await t.get('get_printer_status').execute({ refresh: true });
      const renamed = await t.get('rename_saved_label').execute({ id: 1, name: 'Renamed Smoke' });
      const updatedPreserve = await t.get('update_saved_label').execute({ id: 1, design: { elements: [] } });
      const updated = await t.get('update_saved_label').execute({ id: 1, name: 'Updated Smoke' });
      await t.get('load_label').execute({ id: 1 });
      await t.get('rename_saved_label').execute({ id: 1, name: 'Live Name' });
      const liveState = await t.get('get_editor_state').execute({});
      await t.get('update_saved_label').execute({ id: 1, design: { elements: [{ type: 'rect', x: 80, y: 20, w: 30, h: 20 }] } });
      const syncedState = await t.get('get_editor_state').execute({});
      const ac = new AbortController();
      ac.abort();
      let abortName = '';
      try { await t.get('wait_for_job').execute({ id: 1, timeout_ms: 1000 }, { signal: ac.signal }); } catch (err) { abortName = err && err.name; }
      const reset = await t.get('new_label').execute({});
      return {
        batch: batch.ids.length, repeated: repeated.created, distributed: distributed.axis,
        groupedCopies: groupedCopies.length,
        groupedVisible: groupedCopies.filter((el) => el.visible === false).length,
        groupedShared: groupedCopies.length === 2 && groupedCopies[0].groupId && groupedCopies[0].groupId === groupedCopies[1].groupId && groupedCopies[0].groupId !== 'grp',
        imageFit: image.element.fit, exported: exported.format,
        exportedPng: exportedPng.width_px === 256 && exportedPng.data_url.startsWith('data:image/png'),
        mediaDeadzone: media.deadzone_mm,
        jobStatus: job.job.status, waitedTerminal: waited.terminal, waitedTimedOut: waited.timed_out,
        printed: !!printed.job, cleared: !!cleared, refreshed: status.refreshed,
        renamed: renamed.label.name, preserved: updatedPreserve.label.name, updated: updated.label.name,
        liveName: liveState.name, syncedName: syncedState.name, syncedCount: syncedState.element_count,
        abortName, resetCount: reset.state.element_count,
      };
    } finally {
      window.confirm = oldConfirm;
    }
  })()`);
  assert(headless.batch === 2 && headless.repeated === 3 && headless.distributed === 'horizontal', `batch tools failed: ${JSON.stringify(headless)}`);
  assert(headless.imageFit === 'contain' && headless.exported === 'json' && headless.exportedPng && headless.mediaDeadzone === 6, `media/export tools failed: ${JSON.stringify(headless)}`);
  assert(headless.jobStatus === 'printed' && headless.waitedTerminal && !headless.waitedTimedOut, `job tools failed: ${JSON.stringify(headless)}`);
  assert(headless.printed && headless.cleared && headless.refreshed, `queue/printer tools failed: ${JSON.stringify(headless)}`);
  assert(headless.groupedCopies === 2 && headless.groupedVisible === 1 && headless.groupedShared, `repeat grouping visibility failed: ${JSON.stringify(headless)}`);
  assert(headless.renamed === 'Renamed Smoke' && headless.preserved === 'Renamed Smoke' && headless.updated === 'Updated Smoke', `saved label rename/update failed: ${JSON.stringify(headless)}`);
  assert(headless.liveName === 'Live Name' && headless.syncedName === 'Live Name' && headless.syncedCount === 1, `open label sync failed: ${JSON.stringify(headless)}`);
  assert(headless.abortName === 'AbortError' && headless.resetCount === 0, `abort/reset failed: ${JSON.stringify(headless)}`);
  await evaluate(`window.DymoIO.downloadBlob = () => {}; document.querySelector('[data-template-id="address"]').click();`);
  await sleep(150);
  const gallery = await evaluate(`({ cards: document.querySelectorAll('.template-card').length, thumbs: [...document.querySelectorAll('.template-card img')].filter((i) => i.src.startsWith('data:image')).length, select: document.querySelector('#template-select').value, active: document.querySelector('.template-card.active')?.dataset.templateId })`);
  assert(gallery.cards > 10 && gallery.thumbs === gallery.cards, `template gallery previews invalid: ${JSON.stringify(gallery)}`);
  assert(gallery.select === 'address' && gallery.active === 'address', 'gallery card did not sync hidden template select');
  await evaluate(`document.querySelector('#btn-apply-template').click()`);
  await sleep(450);
  const applied = await evaluate(`({ dims: document.querySelector('#canvas-dims').textContent, layers: document.querySelectorAll('.layer-row').length })`);
  assert(applied.dims.startsWith('89 × 28 mm') && applied.layers === 5, `template fit failed: ${JSON.stringify(applied)}`);
  await evaluate(`document.querySelector('#btn-export-png').click()`);
  await sleep(300);
  assert((await evaluate(`document.querySelector('#toast').textContent`)).includes('exported'), 'PNG export did not succeed');
  await evaluate(`document.querySelector('#btn-toggle-preview').click()`);
  await sleep(200);
  const preview = await evaluate(`({ mode: document.querySelector('.workspace').classList.contains('preview-mode'), banner: !document.querySelector('#preview-banner').classList.contains('hidden'), inert: document.querySelector('.panel-left').hasAttribute('inert'), pointer: getComputedStyle(document.querySelector('#editor-canvas')).pointerEvents })`);
  assert(preview.mode && preview.banner && preview.inert && preview.pointer === 'none', `preview mode invalid: ${JSON.stringify(preview)}`);
  await evaluate(`document.querySelector('#btn-exit-preview').click()`);
  await sleep(200);
  assert(!(await evaluate(`document.querySelector('.workspace').classList.contains('preview-mode')`)), 'preview mode did not exit');
  const dragPoint = await evaluate(`(() => { const r = document.querySelector('#editor-canvas').getBoundingClientRect(); return { x: r.x + r.width * 0.12, y: r.y + r.height * 0.22 }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragPoint.x, y: dragPoint.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragPoint.x + 10, y: dragPoint.y + 5, button: 'left', buttons: 1 });
  await sleep(120);
  assert(!(await evaluate(`document.querySelector('#drag-readout').classList.contains('hidden')`)), 'drag readout did not appear');
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragPoint.x + 10, y: dragPoint.y + 5, button: 'left', clickCount: 1 });
  await sleep(120);
  await evaluate(`document.querySelector('#tab-btn-printer').click()`);
  await sleep(350);
  assert(await evaluate(`!!document.querySelector('.roll-bar')`), 'printer roll gauge missing');
  await evaluate(`document.querySelector('#tab-btn-queue').click()`);
  await sleep(350);
  assert(await evaluate(`!!document.querySelector('.job-progress')`), 'queue progress bar missing');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await sleep(1000);
  for (let i = 0; i < 15; i += 1) {
    if (await evaluate(`!document.querySelector('#size-lock-row').hidden`)) break;
    await sleep(250);
  }
  const layersBeforeMobileAdd = await evaluate(`document.querySelector('#layer-list').children.length`);
  await evaluate(`document.querySelector('[data-mobile-panel="elements"]').click()`);
  await sleep(250);
  await evaluate(`document.querySelector('[data-add="text"]').click()`);
  await sleep(250);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  await sleep(250);
  assert((await evaluate(`document.querySelector('#layer-list').children.length`)) === layersBeforeMobileAdd + 1, 'mobile tap/keyboard placement failed');
  const rect = await evaluate(`(() => { const r = document.querySelector('#editor-canvas').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rect.x - 40, y: rect.y, id: 1 }, { x: rect.x + 40, y: rect.y, id: 2 }] });
  await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: rect.x - 65, y: rect.y, id: 1 }, { x: rect.x + 65, y: rect.y, id: 2 }] });
  await sleep(200);
  assert((await evaluate(`document.querySelector('#zoom-select').value`)) !== 'fit', 'pinch zoom did not change zoom');
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await evaluate(`document.querySelector('[data-mobile-panel="design"]').click()`);
  await sleep(250);
  await evaluate(`document.querySelector('#panel-right [data-mobile-collapse]').click()`);
  await sleep(150);
  assert(await evaluate(`document.querySelector('#panel-right').classList.contains('peek')`), 'sheet collapse failed');
  const docsView = await evaluate(`(async () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:800px;visibility:hidden';
    document.body.appendChild(frame);
    await new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = reject;
      frame.src = '/docs';
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const doc = frame.contentDocument;
    const origin = frame.contentWindow.location.origin;
    const result = {
      endpoints: doc.querySelectorAll('details.endpoint').length,
      schemas: doc.querySelectorAll('.schema-card').length,
      overflow: doc.documentElement.scrollWidth <= frame.contentWindow.innerWidth,
      curl: doc.body.textContent.includes('curl -X GET ' + origin + '/api/config'),
    };
    frame.remove();
    return result;
  })()`);
  assert(docsView.endpoints >= 10 && docsView.schemas >= 8 && docsView.overflow && docsView.curl, `API docs page invalid: ${JSON.stringify(docsView)}`);
  assert(errors.length === 0, `runtime errors: ${errors.join('; ')}`);
  assert(dialogs.length === 0, `unexpected dialogs: ${dialogs.join('; ')}`);
  console.log('ui-smoke ok');
} finally {
  try { ws && ws.close(); } catch { /* ignore */ }
  browser.kill('SIGTERM');
  server.close();
  fs.rmSync(userData, { recursive: true, force: true });
}
