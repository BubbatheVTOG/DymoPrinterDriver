/* JSON API client with optional bearer token and friendly network errors. */
(function (root) {
  'use strict';

  async function request(method, path, body, retried = false) {
    const init = { method, headers: {} };
    const token = root.localStorage ? root.localStorage.getItem('dymoApiToken') || '' : '';
    if (token) init.headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    init.signal = controller.signal;
    let resp;
    let text = '';
    try {
      resp = await fetch(path, init);
      text = await resp.text();
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('Request timed out after 10s');
      throw new Error('Server unreachable');
    } finally {
      clearTimeout(timer);
    }
    if (resp.status === 401 && !retried) {
      const entered = root.prompt('This server requires an access token (DYMO_API_TOKEN):');
      if (entered && entered.trim()) {
        root.localStorage.setItem('dymoApiToken', entered.trim());
        return request(method, path, body, true);
      }
      throw new Error('Access token required');
    }
    if (!resp.ok) {
      let message = resp.statusText || 'Request failed';
      if (text) {
        try {
          const data = JSON.parse(text);
          if (data && data.message) message = data.message;
        } catch { /* non-JSON error body */ }
      }
      throw new Error(message);
    }
    if (resp.status === 204) return null;
    if (!text) return null;
    try { return JSON.parse(text); } catch { return text; }
  }

  root.DymoApi = { request };
})(typeof window !== 'undefined' ? window : globalThis);
