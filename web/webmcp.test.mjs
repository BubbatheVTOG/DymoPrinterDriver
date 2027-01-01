import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./webmcp.js', import.meta.url), 'utf8');

function fakeStudio() {
  return {
    getState: () => ({ name: 'Test', width_mm: 28, length_mm: 89 }),
    getDesign: () => ({ design: { elements: [] }, state: {} }),
    renderPreview: async () => ({ data_url: 'data:image/png;base64,AA==' }),
    listTemplates: () => ({ templates: [] }),
    printCurrent: async () => ({ job: { id: 7 } }),
    printTest: async () => ({ job: { id: 8 } }),
    printSaved: async (id) => ({ job: { id, reprinted: true } }),
    addElements: async (elements) => ({ ids: elements.map((_, i) => 'e' + i), elements, state: {} }),
    repeatElements: async (opts) => ({ ids: ['c1'], created: opts.nx * opts.ny - 1, state: {} }),
    distributeElements: async (opts) => ({ axis: opts.axis, ids: ['e0'], state: {} }),
    setImage: async (opts) => ({ id: 'img1', element: { type: 'image', fit: opts.fit, data: opts.base64 }, state: {} }),
    updateSavedLabel: async (id, opts) => ({ label: { id, name: opts.name || 'Updated' }, design: { elements: [] } }),
    renameSavedLabel: async (id, name) => ({ label: { id, name }, design: { elements: [] } }),
    listMedia: () => ({ presets: [{ name: 'A' }], skus: [] }),
    getJob: async (id) => ({ job: { id, status: 'printed' } }),
    waitForJob: async (id, _opts) => ({ job: { id, status: 'printed' }, terminal: true, timed_out: false }),
    exportLabel: async (opts) => ({ format: opts.format, filename: 'label.' + opts.format }),
    getPrinterStatus: async (opts) => ({ printer: { connected: true }, refreshed: !!(opts && opts.refresh) }),
    listJobs: async () => ({ jobs: [] }),
  };
}

function loadWebMcp(extraGlobals) {
  const context = {
    console,
    DOMException,
    AbortController,
    Promise,
    Map,
    Set,
    URL,
    setTimeout,
    clearTimeout,
    DymoTemplates: { list: () => [{ id: 'address', name: 'Address' }] },
    DymoModel: { FONTS: [['sans-serif', 'Sans']] },
    ...extraGlobals,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return context;
}

test('WebMCP new-shape adapter registers descriptors and executes tools', async () => {
  const registered = new Map();
  const context = loadWebMcp({
    toolManager: {
      registerTool: async (tool) => { registered.set(tool.name, tool); },
      waitForToolsUntil: () => {},
    },
  });
  const result = await context.DymoWebMCP.register(fakeStudio());
  assert.equal(result.mode, 'new');
  assert.ok(registered.size >= 20);
  const stateTool = registered.get('get_editor_state');
  assert.equal(stateTool.naturalLanguageProperties.annotations.effectHint, 'none');
  assert.equal(stateTool.naturalLanguageProperties.inputSchema.type, 'object');
  assert.ok(stateTool.signal);
  const out = await stateTool.execute({});
  assert.equal(out.width_mm, 28);
  const printTool = registered.get('print_label');
  assert.equal(printTool.naturalLanguageProperties.annotations.effectHint, 'consequential');
  await assert.rejects(() => printTool.execute({ target: 'saved' }), /id must be a positive integer/);
  for (const tool of registered.values()) {
    assert.ok(tool.name.length <= 30, tool.name);
    assert.ok(tool.naturalLanguageProperties.description.length <= 500, tool.name);
    assert.equal(tool.naturalLanguageProperties.inputSchema.type, 'object', tool.name);
  }
});

test('WebMCP generative and workflow tools validate schemas and execute', async () => {
  const registered = new Map();
  const context = loadWebMcp({
    toolManager: {
      registerTool: async (tool) => { registered.set(tool.name, tool); },
      waitForToolsUntil: () => {},
    },
    fetch: async () => ({ ok: true, status: 200 }),
    FileReader: class {},
    URL,
  });
  await context.DymoWebMCP.register(fakeStudio());
  for (const name of ['add_elements', 'repeat_elements', 'distribute_elements', 'set_image',
    'update_saved_label', 'rename_saved_label', 'list_media', 'export_label', 'get_job',
    'wait_for_job']) {
    assert.ok(registered.has(name), `missing tool ${name}`);
  }
  for (const tool of registered.values()) {
    assert.ok(tool.name.length <= 30, tool.name);
    assert.ok(tool.naturalLanguageProperties.description.length <= 500, tool.name);
    assert.equal(tool.naturalLanguageProperties.inputSchema.type, 'object', tool.name);
  }
  const add = await registered.get('add_elements').execute({ elements: [{ type: 'rect' }, { type: 'text' }] });
  assert.equal(add.ids.length, 2);
  const repeat = await registered.get('repeat_elements').execute({ ids: ['e0'], nx: 3, ny: 2, dx: 20, dy: 20 });
  assert.equal(repeat.created, 5);
  const dist = await registered.get('distribute_elements').execute({ ids: ['e0', 'e1'], axis: 'horizontal' });
  assert.equal(dist.axis, 'horizontal');
  const image = await registered.get('set_image').execute({ base64: 'data:image/png;base64,AA==', fit: 'contain' });
  assert.equal(image.element.fit, 'contain');
  const exported = await registered.get('export_label').execute({ format: 'json' });
  assert.equal(exported.format, 'json');
  const job = await registered.get('get_job').execute({ id: 3 });
  assert.equal(job.job.id, 3);
  const waited = await registered.get('wait_for_job').execute({ id: 3 });
  assert.equal(waited.terminal, true);
  const status = await registered.get('get_printer_status').execute({ refresh: true });
  assert.equal(status.refreshed, true);
  const renamed = await registered.get('rename_saved_label').execute({ id: 2, name: 'New Name' });
  assert.equal(renamed.label.name, 'New Name');
  assert.ok(registered.get('list_media').naturalLanguageProperties.annotations.effectHint === 'none');
  assert.equal(registered.get('set_image').naturalLanguageProperties.annotations.effectHint, 'modifies');
  assert.equal(registered.get('update_saved_label').naturalLanguageProperties.annotations.effectHint, 'modifies');
});

test('WebMCP old-shape adapter registers old annotations and supports navigator api', async () => {
  const registered = new Map();
  const context = loadWebMcp({
    navigator: {
      modelContext: {
        registerTool: async (tool, options) => { registered.set(tool.name, { tool, options }); },
        waitForToolsUntil: () => {},
      },
    },
  });
  await context.DymoWebMCP.register(fakeStudio());
  assert.ok(registered.size >= 20);
  const entry = registered.get('get_editor_state');
  assert.equal(entry.tool.description.length > 0, true);
  assert.equal(entry.tool.annotations.readOnlyHint, true);
  assert.equal(entry.tool.annotations.consequentialHint, false);
  assert.ok(entry.options.signal);
  const printTool = registered.get('print_label');
  assert.equal(printTool.tool.annotations.consequentialHint, true);
  assert.equal(printTool.tool.annotations.readOnlyHint, false);
  const out = await printTool.tool.execute({ target: 'current', copies: 2 });
  assert.equal(out.job.id, 7);
});
