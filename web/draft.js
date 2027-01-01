/* Local draft persistence for unsaved editor work. */
(function (root) {
  'use strict';

  const KEY = 'dymoStudioDraftV1';

  function save(draft) {
    if (!root.localStorage) throw new Error('browser storage is unavailable');
    root.localStorage.setItem(KEY, JSON.stringify(draft));
  }

  function load() {
    if (!root.localStorage) return null;
    const raw = root.localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  }

  function clear() {
    if (!root.localStorage) return;
    root.localStorage.removeItem(KEY);
  }

  root.DymoDraft = { KEY, save, load, clear };
})(typeof window !== 'undefined' ? window : globalThis);
