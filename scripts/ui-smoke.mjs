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

function json(res, body, status = 200) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/config') return json(res, { presets: [], dpi: 300 });
  if (url.pathname === '/api/labels') return json(res, []);
  if (url.pathname === '/api/jobs') return json(res, [{ id: 1, name: 'Smoke Label', status: 'printed', copies: 2, copies_done: 2, width_mm: 28, length_mm: 89, created_ms: now - 60000, updated_ms: now }]);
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
