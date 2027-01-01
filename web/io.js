/* Small browser file download/upload helpers for design import and export. */
(function (root) {
  'use strict';

  function safeFilename(name, fallback = 'label') {
    const cleaned = String(name || '')
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, ' ')
      .slice(0, 80)
      .trim();
    return cleaned || fallback;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadText(text, filename, mime = 'application/json') {
    downloadBlob(new Blob([text], { type: mime }), filename);
  }

  function dataUrlToBlob(dataUrl) {
    const text = String(dataUrl || '');
    const comma = text.indexOf(',');
    if (comma < 0) throw new Error('invalid data URL: missing comma separator');
    const head = text.slice(0, comma);
    const body = text.slice(comma + 1);
    const mime = /^data:([^;]+)/.exec(head);
    if (!mime) throw new Error('invalid data URL: missing media type');
    let binary;
    try {
      binary = atob(body);
    } catch {
      throw new Error('invalid data URL: malformed base64 payload');
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime[1] });
  }

  function readFileText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read file'));
      reader.readAsText(file);
    });
  }

  root.DymoIO = { safeFilename, downloadBlob, downloadText, dataUrlToBlob, readFileText };
})(typeof window !== 'undefined' ? window : globalThis);
