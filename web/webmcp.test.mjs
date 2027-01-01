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
