/* WebMCP agent tools for DYMO Studio. Supports both window.toolManager
 * (new WebMCP shape) and document/navigator.modelContext (Chrome early preview). */
(function (root) {
  'use strict';

  const TEMPLATE_IDS = root.DymoTemplates ? root.DymoTemplates.list().map((tpl) => tpl.id) : [];
  const ELEMENT_TYPES = ['text', 'rect', 'ellipse', 'line', 'image', 'qr'];
  const ELEMENT_PROPS = {
    type: { type: 'string', enum: ELEMENT_TYPES, description: 'Element type.' },
    id: { type: 'string', description: 'Optional unique element id; generated when omitted.' },
    x: { type: 'number', description: 'Left position on canvas in pixels; omitted centers horizontally.' },
    y: { type: 'number', description: 'Top position on canvas in pixels; omitted centers vertically.' },
    w: { type: 'number', description: 'Width in pixels (shapes, image, QR).' },
    h: { type: 'number', description: 'Height in pixels (shapes, image).' },
    x1: { type: 'number', description: 'Line start X in pixels.' },
    y1: { type: 'number', description: 'Line start Y in pixels.' },
    x2: { type: 'number', description: 'Line end X in pixels.' },
    y2: { type: 'number', description: 'Line end Y in pixels.' },
    text: { type: 'string', description: 'Text content for text elements.' },
    fontFamily: { type: 'string', enum: (root.DymoModel ? root.DymoModel.FONTS.map((entry) => entry[0]) : []), description: 'Font family; defaults to sans-serif.' },
    fontSize: { type: 'number', description: 'Font size in pixels (8–400).' },
    bold: { type: 'boolean', description: 'Bold text.' },
    italic: { type: 'boolean', description: 'Italic text.' },
    align: { type: 'string', enum: ['left', 'center', 'right'], description: 'Horizontal text alignment.' },
    wrapWidth: { type: 'number', description: 'Wrap text at this pixel width; 0 means no wrap.' },
    strokeWidth: { type: 'number', description: 'Stroke width in pixels.' },
    fill: { type: 'boolean', description: 'Solid black fill for shapes.' },
    radius: { type: 'number', description: 'Rounded corner radius for rectangles.' },
    qrType: { type: 'string', enum: ['text', 'wifi', 'contact', 'email'], description: 'QR payload mode.' },
    data: { type: 'string', description: 'QR text/URL or image base64 data URL.' },
    fields: { type: 'object', additionalProperties: true, description: 'QR structured fields: wifi uses ssid/security/password/hidden; contact uses name/org/title/phone/email; email uses to/subject/body.' },
    ecl: { type: 'string', enum: ['L', 'M', 'Q', 'H'], description: 'QR error correction level.' },
    rotation: { type: 'number', description: 'Rotation in degrees around element center.' },
    visible: { type: 'boolean', description: 'False hides the element from rendering and printing.' },
    locked: { type: 'boolean', description: 'True prevents editing until unlocked.' },
    groupId: { type: 'string', description: 'Shared group id; omit or empty to ungroup.' },
    name: { type: 'string', description: 'Display name for image elements.' },
    fit: { type: 'string', enum: ['contain', 'cover', 'fill'], description: 'Image fit inside its element box; fill stretches, contain letterboxes, cover crops.' },
  };
  const ELEMENT_SCHEMA = {
    type: 'object',
    properties: ELEMENT_PROPS,
    required: ['type'],
    additionalProperties: false,
  };
  const CHANGE_PROPS = { ...ELEMENT_PROPS };
  delete CHANGE_PROPS.type;
  delete CHANGE_PROPS.id;
  const DESIGN_SCHEMA = {
    type: 'object',
    properties: {
      version: { type: 'integer', description: 'Design format version; use 1.' },
      name: { type: 'string', description: 'Label name.' },
      width_mm: { type: 'number', description: 'Width across print head in mm.' },
      length_mm: { type: 'number', description: 'Length along feed in mm.' },
      elements: { type: 'array', items: ELEMENT_SCHEMA, description: 'Label elements in paint order.' },
    },
    required: ['elements'],
    additionalProperties: false,
  };
  const OUTPUT_SCHEMA = { type: 'object', description: 'JSON result from DYMO Studio; fields are described by the tool description.', additionalProperties: true };
  const ID_SCHEMA = { type: 'string', description: 'Element id from get_design or get_editor_state.' };
  const IDS_SCHEMA = { type: 'array', items: { type: 'string' }, description: 'Element ids; omit where allowed to use current selection.' };
  const NO_PARAMS = { type: 'object', properties: {}, additionalProperties: false };
  const LABEL_ID = { type: 'integer', minimum: 1, description: 'Saved label id from list_saved_labels.' };
  const COPIES = { type: 'integer', minimum: 1, maximum: 50, description: 'Number of copies (1–50).' };

  const TOOLS = [
    {
      name: 'get_editor_state', title: 'Get editor state', effect: 'none',
      description: 'Return the current label metadata, selection, undo/redo availability, media lock, printer summary and view state. Use before editing to inspect context.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.getState(),
    },
    {
      name: 'get_design', title: 'Get label design', effect: 'none',
      description: 'Return the full current label design JSON and editor state. Use this to inspect or modify elements precisely; includes image data by default.',
      inputSchema: {
        type: 'object',
        properties: { include_image_data: { type: 'boolean', description: 'Include full image data URLs; defaults true. Set false to omit large image payloads.' } },
        additionalProperties: false,
      },
      execute: (args, studio) => studio.getDesign(args || {}),
    },
    {
      name: 'get_label_preview', title: 'Get label preview', effect: 'none',
      description: 'Render a label without editor guides and return a PNG data URL preview. Defaults to the current label; pass label_id or design to preview without loading it into the editor.',
      inputSchema: {
        type: 'object',
        properties: {
          max_width_px: { type: 'integer', minimum: 64, maximum: 1600, description: 'Maximum preview width in pixels (default 480).' },
          label_id: { type: 'integer', minimum: 1, description: 'Saved label id to preview without changing the editor.' },
          design: DESIGN_SCHEMA,
        },
        additionalProperties: false,
      },
      execute: (args, studio) => studio.renderPreview(args && args.max_width_px, { label_id: args && args.label_id, design: args && args.design }),
    },
    {
      name: 'export_label', title: 'Export label artifact', effect: 'none',
      description: 'Export the current label, a saved label id or an arbitrary design as print-ready JSON or PNG bytes (PNG validates the print design and gives the full print-resolution label unless max_width_px downscales it).',
      inputSchema: {
        type: 'object',
        properties: {
          format: { type: 'string', enum: ['png', 'json'], description: 'Artifact format.' },
          label_id: { type: 'integer', minimum: 1, description: 'Saved label id to export without changing the editor.' },
          design: DESIGN_SCHEMA,
          max_width_px: { type: 'integer', minimum: 64, maximum: 4000, description: 'Optional maximum PNG width; defaults to the full print resolution.' },
        },
        required: ['format'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.exportLabel(args || {}),
    },
    {
      name: 'list_templates', title: 'List templates', effect: 'none',
      description: 'List starter label templates with dimensions and whether each fits the current or printer-locked media size.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.listTemplates(),
    },
    {
      name: 'apply_template', title: 'Apply template', effect: 'consequential',
      description: 'Replace the current design with a starter template. Compatible templates are fitted to the current/printer media size. Host confirms this consequential operation.',
      inputSchema: {
        type: 'object',
        properties: { template_id: { type: 'string', enum: TEMPLATE_IDS, description: 'Template id from list_templates.' } },
        required: ['template_id'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.applyTemplate(args && args.template_id),
    },
    {
      name: 'set_design', title: 'Set full design', effect: 'consequential',
      description: 'Replace the current design with complete label design JSON. Use get_design to learn the shape and set_media_lock when changing size.',
      inputSchema: { type: 'object', properties: { design: DESIGN_SCHEMA }, required: ['design'], additionalProperties: false },
      execute: (args, studio) => studio.setDesign(args && args.design),
    },
    {
      name: 'set_label_properties', title: 'Set label properties', effect: 'modifies',
      description: 'Update the label name and/or dimensions in millimetres. Size changes are rejected while media is locked to the printer.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'New label name (non-empty, max 200 chars).' },
          width_mm: { type: 'number', description: 'New width across print head in mm.' },
          length_mm: { type: 'number', description: 'New length along feed in mm.' },
        },
        additionalProperties: false,
      },
      execute: (args, studio) => studio.setLabelProperties(args || {}),
    },
    {
      name: 'set_media_lock', title: 'Set printer media lock', effect: 'modifies',
      description: 'Lock or unlock the label size against the printer-reported media size. Locking fits the current design to that media.',
      inputSchema: {
        type: 'object',
        properties: { locked: { type: 'boolean', description: 'True locks to printer media; false allows custom size changes.' } },
        required: ['locked'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.setMediaLock(!!(args && args.locked)),
    },
    {
      name: 'add_element', title: 'Add element', effect: 'modifies',
      description: 'Add a text, shape, line, image or QR element to the label and select it. Coordinates are canvas pixels; omitted x/y center the element.',
      inputSchema: ELEMENT_SCHEMA,
      execute: (args, studio) => studio.addElement(args || {}),
    },
    {
      name: 'add_elements', title: 'Add elements batch', effect: 'modifies',
      description: 'Add multiple text, shape, line, image or QR elements in one call with a single undo step and select the created elements. Coordinates omitted on each element center it.',
      inputSchema: {
        type: 'object',
        properties: { elements: { type: 'array', minItems: 1, maxItems: 500, items: ELEMENT_SCHEMA, description: 'Elements to add in paint order.' } },
        required: ['elements'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.addElements(args && args.elements),
    },
    {
      name: 'repeat_elements', title: 'Repeat elements in a grid', effect: 'modifies',
      description: 'Tile the given/selected elements into an nx by ny grid (the originals are the 0,0 cell) with dx/dy pixel spacing. Defaults dx/dy to element bounds plus 12 px; one undo step.',
      inputSchema: {
        type: 'object',
        properties: {
          ids: IDS_SCHEMA,
          nx: { type: 'integer', minimum: 1, maximum: 200, description: 'Columns including the original element.' },
          ny: { type: 'integer', minimum: 1, maximum: 200, description: 'Rows including the original element.' },
          dx: { type: 'number', description: 'Horizontal cell spacing in pixels; defaults to widest selected bounds + 12.' },
          dy: { type: 'number', description: 'Vertical cell spacing in pixels; defaults to tallest selected bounds + 12.' },
        },
        required: ['nx', 'ny'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.repeatElements(args || {}),
    },
    {
      name: 'distribute_elements', title: 'Distribute elements', effect: 'modifies',
      description: 'Evenly distribute two or more elements along an axis between their outer bounds, or pack them in current order with a fixed gap when gap is provided. One undo step.',
      inputSchema: {
        type: 'object',
        properties: {
          ids: IDS_SCHEMA,
          axis: { type: 'string', enum: ['horizontal', 'vertical'], description: 'Distribution axis.' },
          gap: { type: 'number', minimum: 0, description: 'Fixed gap in pixels; omit to preserve outer bounds and equalize gaps.' },
        },
        required: ['axis'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.distributeElements(args || {}),
    },
    {
      name: 'set_image', title: 'Set image from source', effect: 'modifies',
      description: 'Create a new image element or replace an existing image element by id from an http(s) URL or base64 bytes, without using the file picker. fit controls how the source fills w/h; defaults contain for new images.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Existing image element id to replace; omit to create a new image.' },
          url: { type: 'string', description: 'http(s) image URL or PNG/JPEG/WebP/GIF base64 data URL.' },
          base64: { type: 'string', description: 'Base64 image bytes (raw or data URL).' },
          mime: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], description: 'MIME type for raw base64 (default image/png).' },
          fit: { type: 'string', enum: ['contain', 'cover', 'fill'], description: 'How to fit the source inside the element box.' },
          x: { type: 'number', description: 'Left position in pixels; omitted centers horizontally.' },
          y: { type: 'number', description: 'Top position in pixels; omitted centers vertically.' },
          w: { type: 'number', description: 'Element width in pixels; omitted preserves aspect ratio/default size.' },
          h: { type: 'number', description: 'Element height in pixels; omitted preserves aspect ratio/default size.' },
          name: { type: 'string', description: 'Optional display name.' },
        },
        anyOf: [{ required: ['url'] }, { required: ['base64'] }],
        additionalProperties: false,
      },
      execute: (args, studio, options = {}) => studio.setImage(args || {}, { signal: options && options.signal }),
    },
    {
      name: 'update_element', title: 'Update element', effect: 'modifies',
      description: 'Update one element by id with a partial property object. Unlock locked elements by passing locked:false first.',
      inputSchema: {
        type: 'object',
        properties: { id: ID_SCHEMA, changes: { type: 'object', properties: CHANGE_PROPS, additionalProperties: false, description: 'Properties to change.' } },
        required: ['id', 'changes'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.updateElement(args && args.id, args && args.changes),
    },
    {
      name: 'remove_elements', title: 'Remove elements', effect: 'modifies',
      description: 'Remove one or more unlocked elements by id. Locked elements are rejected with a descriptive error.',
      inputSchema: { type: 'object', properties: { ids: IDS_SCHEMA }, required: ['ids'], additionalProperties: false },
      execute: (args, studio) => studio.removeElements(args && args.ids),
    },
    {
      name: 'select_elements', title: 'Select elements', effect: 'modifies',
      description: 'Set the editor selection to the given element ids so the visible UI highlights them.',
      inputSchema: { type: 'object', properties: { ids: IDS_SCHEMA }, required: ['ids'], additionalProperties: false },
      execute: (args, studio) => studio.selectElements(args && args.ids),
    },
    {
      name: 'arrange_elements', title: 'Arrange elements', effect: 'modifies',
      description: 'Align, rotate, group/ungroup, duplicate or reorder elements. Uses given ids or the current selection when ids is omitted.',
      inputSchema: {
        type: 'object',
        properties: {
          ids: IDS_SCHEMA,
          action: { type: 'string', enum: ['duplicate', 'align-left', 'align-center-horizontal', 'align-right', 'align-top', 'align-center-vertical', 'align-bottom', 'rotate-clockwise', 'rotate', 'group', 'ungroup', 'bring-front', 'send-back'], description: 'Arrangement operation.' },
          degrees: { type: 'number', description: 'Rotation angle for action rotate; positive is clockwise.' },
          offset_x: { type: 'number', description: 'Duplicate horizontal offset in pixels (default 16).' },
          offset_y: { type: 'number', description: 'Duplicate vertical offset in pixels (default 16).' },
        },
        required: ['action'],
        allOf: [{
          if: { properties: { action: { const: 'rotate' } }, required: ['action'] },
          then: { required: ['degrees'] },
        }],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.arrangeElements(args || {}),
    },
    {
      name: 'history', title: 'Undo or redo', effect: 'modifies',
      description: 'Apply one undo or redo step to the label design and report whether undo/redo remain available.',
      inputSchema: {
        type: 'object',
        properties: { action: { type: 'string', enum: ['undo', 'redo'], description: 'History operation.' } },
        required: ['action'],
        additionalProperties: false,
      },
      execute: (args, studio) => {
        const action = args && args.action;
        if (action !== 'undo' && action !== 'redo') throw new Error('action must be undo or redo');
        return action === 'redo' ? studio.redo() : studio.undo();
      },
    },
    {
      name: 'list_saved_labels', title: 'List saved labels', effect: 'none',
      description: 'Return saved label metadata from the server.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.listSavedLabels(),
    },
    {
      name: 'get_saved_label', title: 'Get saved label', effect: 'none',
      description: 'Return a saved label design by id without changing the current editor design.',
      inputSchema: { type: 'object', properties: { id: LABEL_ID }, required: ['id'], additionalProperties: false },
      execute: (args, studio) => studio.getSavedLabel(args && args.id),
    },
    {
      name: 'save_label', title: 'Save label', effect: 'modifies',
      description: 'Save the current design to the server library, creating a new label or updating the current one.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.saveLabel(),
    },
    {
      name: 'update_saved_label', title: 'Update saved label', effect: 'modifies',
      description: 'Update a saved label by id without loading it into the editor. Supply a full design, a new name, or both; the server library is refreshed.',
      inputSchema: {
        type: 'object',
        properties: {
          id: LABEL_ID,
          design: DESIGN_SCHEMA,
          name: { type: 'string', description: 'New label name (non-empty, max 200 chars).' },
        },
        required: ['id'],
        anyOf: [{ required: ['design'] }, { required: ['name'] }],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.updateSavedLabel(args && args.id, { design: args && args.design, name: args && args.name }),
    },
    {
      name: 'rename_saved_label', title: 'Rename saved label', effect: 'modifies',
      description: 'Rename a saved label by id without loading it into the editor.',
      inputSchema: {
        type: 'object',
        properties: { id: LABEL_ID, name: { type: 'string', description: 'New label name (non-empty, max 200 chars).' } },
        required: ['id', 'name'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.renameSavedLabel(args && args.id, args && args.name),
    },
    {
      name: 'load_label', title: 'Load saved label', effect: 'consequential',
      description: 'Load a saved label into the editor, fitting it to printer media when compatible or unlocking media when necessary. Host confirms this consequential operation.',
      inputSchema: { type: 'object', properties: { id: LABEL_ID }, required: ['id'], additionalProperties: false },
      execute: (args, studio) => studio.loadLabel(args && args.id),
    },
    {
      name: 'delete_label', title: 'Delete saved label', effect: 'consequential',
      description: 'Delete a saved label from the server library. Host confirms this consequential operation.',
      inputSchema: { type: 'object', properties: { id: LABEL_ID }, required: ['id'], additionalProperties: false },
      execute: (args, studio) => studio.deleteLabel(args && args.id),
    },
    {
      name: 'new_label', title: 'New label', effect: 'consequential',
      description: 'Start a new blank label using the current printer/label media size, discarding unsaved work. Host confirms this consequential operation.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.newLabel(),
    },
    {
      name: 'print_label', title: 'Print label', effect: 'consequential',
      description: 'Queue the current label, a saved label (requires id) or a calibration test pattern for printing. Host confirms this consequential operation.',
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string', enum: ['current', 'saved', 'test'], description: 'What to print.' },
          id: { type: 'integer', minimum: 1, description: 'Saved label id; required when target is saved.' },
          copies: COPIES,
        },
        required: ['target'],
        allOf: [{
          if: { properties: { target: { const: 'saved' } }, required: ['target'] },
          then: { required: ['id'] },
        }],
        additionalProperties: false,
      },
      execute: (args, studio) => {
        const target = args && args.target;
        if (!['current', 'saved', 'test'].includes(target)) throw new Error('target must be current, saved or test');
        if (args.copies != null) {
          const copies = Number(args.copies);
          if (!Number.isInteger(copies) || copies < 1 || copies > 50) throw new Error('copies must be an integer between 1 and 50');
        }
        if (target === 'saved') {
          const id = Number(args.id);
          if (!Number.isInteger(id) || id <= 0) throw new Error('id must be a positive integer when target is saved');
          return studio.printSaved(id, args.copies);
        }
        if (target === 'test') return studio.printTest();
        return studio.printCurrent(args && args.copies);
      },
    },
    {
      name: 'get_printer_status', title: 'Get printer status', effect: 'none',
      description: 'Query live printer status and return connection, product, media SKU, label count and print state.',
      inputSchema: {
        type: 'object',
        properties: { refresh: { type: 'boolean', description: 'Force a fresh live probe and UI status refresh; defaults false (the endpoint still probes when available).' } },
        additionalProperties: false,
      },
      execute: (args, studio) => studio.getPrinterStatus(args || {}),
    },
    {
      name: 'list_media', title: 'List media catalogue', effect: 'none',
      description: 'List supported label sizes, SKU media mappings, printable dimensions (excluding the 6 mm leading dead zone), current printer media and compatible templates.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.listMedia(),
    },
    {
      name: 'list_jobs', title: 'List print jobs', effect: 'none',
      description: 'Return print queue and job history records, newest first.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.listJobs(),
    },
    {
      name: 'get_job', title: 'Get print job', effect: 'none',
      description: 'Return one print job record by id and refresh its entry in the visible queue.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'integer', minimum: 1, description: 'Job id from list_jobs or a submit response.' } },
        required: ['id'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.getJob(args && args.id),
    },
    {
      name: 'wait_for_job', title: 'Wait for print job', effect: 'none',
      description: 'Poll a print job until it reaches printed, failed or canceled, or until timeout_ms elapses. Returns the job, terminal flag and timed_out flag.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'integer', minimum: 1, description: 'Job id to wait for.' },
          timeout_ms: { type: 'integer', minimum: 100, maximum: 120000, description: 'Maximum wait in ms (default 30000).' },
          interval_ms: { type: 'integer', minimum: 100, maximum: 5000, description: 'Poll interval in ms (default 500).' },
        },
        required: ['id'],
        additionalProperties: false,
      },
      execute: (args, studio, options = {}) => studio.waitForJob(args && args.id, { timeout_ms: args && args.timeout_ms, interval_ms: args && args.interval_ms, signal: options && options.signal }),
    },
    {
      name: 'manage_job', title: 'Manage print job', effect: 'consequential',
      description: 'Cancel a queued job, retry a failed/canceled job, reprint a past job or delete a history entry. Host confirms this consequential operation.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['cancel', 'retry', 'reprint', 'delete'], description: 'Job operation.' },
          id: { type: 'integer', minimum: 1, description: 'Job id from list_jobs.' },
        },
        required: ['action', 'id'],
        additionalProperties: false,
      },
      execute: (args, studio) => studio.manageJob(args && args.action, args && args.id),
    },
    {
      name: 'clear_finished_jobs', title: 'Clear finished jobs', effect: 'consequential',
      description: 'Delete finished, failed and canceled jobs from print history. Host confirms this consequential operation.',
      inputSchema: NO_PARAMS,
      execute: (_args, studio) => studio.clearFinishedJobs(),
    },
    {
      name: 'set_view', title: 'Set view options', effect: 'modifies',
      description: 'Control editor view state: zoom, snapping, rulers, safe margins or clean print preview. Does not change the design.',
      inputSchema: {
        type: 'object',
        properties: {
          zoom: { oneOf: [{ type: 'string', const: 'fit' }, { type: 'number', minimum: 15, maximum: 400 }], description: 'Fit or zoom percentage.' },
          snap_enabled: { type: 'boolean', description: 'Enable snapping guides.' },
          show_rulers: { type: 'boolean', description: 'Show millimeter rulers.' },
          show_margins: { type: 'boolean', description: 'Show safe-margin overlay.' },
          print_preview: { type: 'boolean', description: 'Enable clean print preview mode.' },
        },
        additionalProperties: false,
      },
      execute: (args, studio) => studio.setView(args || {}),
    },
  ];

  const invokers = new Map(TOOLS.map((tool, index) => [tool.name, { tool, index }]));
  function resolveApis() {
    if (root.toolManager && typeof root.toolManager.registerTool === 'function') return { mode: 'new', api: root.toolManager };
    const docApi = root.document && root.document.modelContext;
    if (docApi && typeof docApi.registerTool === 'function') return { mode: 'old', api: docApi };
    if (root.navigator && root.navigator.modelContext && typeof root.navigator.modelContext.registerTool === 'function') return { mode: 'old', api: root.navigator.modelContext };
    return null;
  }

  function formatTool(tool, mode) {
    if (mode === 'new') {
      const effect = tool.effect || 'none';
      return {
        name: tool.name,
        naturalLanguageProperties: {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          outputSchema: OUTPUT_SCHEMA,
          annotations: {
            effectHint: effect,
            outputTrustHint: 'trusted',
            audienceHint: 'user',
          },
        },
        async execute(input, options = {}) {
          const args = input && typeof input === 'object' ? input : {};
          if (options && options.signal && options.signal.aborted) throw new DOMException('Tool execution aborted', 'AbortError');
          return tool.execute(args, studioRef, options);
        },
      };
    }
    const effect = tool.effect || 'none';
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: OUTPUT_SCHEMA,
      annotations: {
        readOnlyHint: effect === 'none',
        consequentialHint: effect === 'consequential',
        untrustedContentHint: false,
        debugging: false,
      },
      async execute(input, options = {}) {
        const args = input && typeof input === 'object' ? input : {};
        if (options && options.signal && options.signal.aborted) throw new DOMException('Tool execution aborted', 'AbortError');
        return tool.execute(args, studioRef, options);
      },
    };
  }

  let studioRef = null;
  let registrationController = null;
  let resolveReady;
  let rejectReady;
  const readyPromise = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  readyPromise.catch(() => {});

  async function registerTools(studio) {
    studioRef = studio;
    if (registrationController) registrationController.abort();
    registrationController = new AbortController();
    const resolved = resolveApis();
    if (!resolved) {
      console.info('WebMCP API is not available in this browser; tools remain available via window.DymoStudio and window.DymoWebMCP.invoke');
      const result = { mode: 'none', count: TOOLS.length };
      resolveReady(result);
      return Promise.resolve(result);
    }
    const { mode, api } = resolved;
    const signal = registrationController.signal;
    const jobs = TOOLS.map((tool) => {
      const payload = formatTool(tool, mode);
      if (mode === 'new') {
        payload.signal = signal;
        return api.registerTool(payload);
      }
      return api.registerTool(payload, { signal });
    });
    const registered = Promise.all(jobs).then(() => {
      const result = { mode, count: TOOLS.length };
      resolveReady(result);
      return result;
    }).catch((err) => {
      registrationController.abort();
      rejectReady(err);
      throw err;
    });
    if (typeof api.waitForToolsUntil === 'function') api.waitForToolsUntil(registered);
    return registered;
  }

  async function invoke(name, args = {}) {
    if (!studioRef) throw new Error('DYMO Studio is not ready');
    const entry = invokers.get(name);
    if (!entry) throw new Error(`Unknown DYMO Studio tool: ${name}`);
    return entry.tool.execute(args || {}, studioRef, {});
  }

  root.DymoWebMCP = {
    register: registerTools,
    invoke,
    list: () => TOOLS.map(({ name, title, description, inputSchema, effect }) => ({ name, title, description, inputSchema, effect })),
    get ready() { return readyPromise; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
