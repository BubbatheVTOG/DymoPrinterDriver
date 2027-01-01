---
name: dymo-api-docs
description: Maintain the DYMO LabelWriter HTTP API contract and docs: update web/openapi.json, web/api-docs.html, WebMCP tools and server route tests whenever API routes, request/response models, auth or errors change. Use when adding/changing an HTTP endpoint, schema, status code, auth rule or agent/API documentation.
---

# DYMO API docs

The OpenAPI 3.1 document is hand-authored at `web/openapi.json`. The server serves
it at `/openapi.json`, `/api/openapi.json`, and renders a self-contained reference
from it at `/docs` (`web/api-docs.html`).

## Source of truth and layers

| Layer | File | Role |
|---|---|---|
| Actual routes/handlers | `server/web.blood` | `RouterBuilder` IDs, `dispatch` match, static assets, auth/Origin checks |
| Request/response models | `server/web.blood`, `server/backend.blood`, `server/printer.blood` | `@derive(std.Json)` structs and HTTP status mapping |
| API contract docs | `web/openapi.json` | OpenAPI 3.1 paths, schemas, examples, auth, errors |
| Rendered reference | `web/api-docs.html` | Fetches `/openapi.json`; DOM-built endpoint + schema tables and curl examples |
| Agent browser tools | `web/webmcp.js` + `window.DymoStudio` in `web/app.js` | WebMCP tool schemas and shared UI/agent service boundary |
| Regression coverage | `server/web_tests.blood`, `web/webmcp.test.mjs`, `scripts/ui-smoke.mjs` | Route/static tests, adapter tests, docs page rendering checks |

Blood `pkg/http` can generate OpenAPI from `EndpointContract` / `ApiContract`
(`http.ApiContract.openapi`, `http.openapi(routes)`), and `@derive(http.Api)` can
generate contracts from annotated handlers. This server currently uses manual
`RouterBuilder` route IDs and explicit dispatch, so keep the static spec in sync
by hand unless you are deliberately migrating the whole route table to Blood
API contracts.

## Updating the spec when an API route changes

1. **Change the server first** — update route registration + `dispatch` in
   `server/web.blood`, status codes/error messages in handlers and models in
   `server/backend.blood` / `server/printer.blood`.
2. **Update `web/openapi.json`**:
   - path + HTTP method under `paths`; unique `operationId`; tag from
     `System` / `Labels` / `Jobs` / `Printer`.
   - summary/description; path/query parameters; requestBody `$ref`/example;
     every response status actually returned (`200/201/202/204/400/401/403/404/422/500`).
   - add/update component schema under `components.schemas` if fields or
     required lists changed. Keep `additionalProperties: false` only where the
     client/agent truly must reject extras.
   - optional bearer auth is global (`security: [{bearerAuth: []}, {}]`);
     endpoints inherit 401/403 via shared response refs.
   - `servers[0].url` is `/` (current origin); do not hard-code localhost:8080
     for agent clients.
3. **Update `/docs` rendering if structure changed** — `web/api-docs.html`
   renders endpoint groups, parameters, bodies, responses, schemas and curl
   examples from the spec. Keep it dependency-free and use DOM builders /
   `textContent`, never `innerHTML`. Only add special-case code when the
   generic renderer cannot express a new OpenAPI feature.
4. **Update server tests** — `server/web_tests.blood` writes test copies of new
   static assets and asserts serving; update the static asset list when adding
   files and assert `/api/openapi.json` / `/docs` behavior.
5. **Update smoke/unit coverage** — run `scripts/ui-smoke.mjs`; it checks
   OpenAPI parse (`openapi === '3.1.0'`), docs rendering (`.endpoint`,
   `.schema-card`, curl examples), and WebMCP tool calls. Add assertions when a
   new endpoint or tool is important.
6. **Update README** — `/docs` links must be full local URLs on GitHub
   (`http://localhost:8080/docs`, `http://localhost:8080/openapi.json`), not
   root-relative links; keep the Agent integration section current.

## Adding an agent/WebMCP tool

If the new API capability should be usable from a browser agent:

1. Add a method to the shared `Studio` service in `web/app.js` that reuses the
   existing UI function/validation and refreshes visible state; never duplicate
   business logic in the tool layer.
2. Add the tool descriptor in `web/webmcp.js` with:
   - clear verb name (<=30 chars), concise description (<=500 chars);
   - complete `inputSchema` with typed properties/descriptions/enums; conditional
     requirements via `allOf`/`if`/`then`;
   - explicit effect: `none` (read-only, no state mutation), `modifies`, or
     `consequential` (printing, deletion, replacement, purchases). Consequential
     tools rely on host confirmation via WebMCP annotations; do **not** call
     `window.confirm()` inside agent-facing `Studio` methods (it breaks headless
     hosts). Keep dialogs only in UI handlers and pass a `skipConfirm` option
     when UI helpers are reused by the agent service.
   - resolve/validate inputs before mutating state; propagate actionable errors.
3. Add tests in `web/webmcp.test.mjs` (descriptor/annotation shape) and
   `scripts/ui-smoke.mjs` if the tool touches UI state; include a headless
   invocation when changing consequential tools.
4. Update `/docs` only if the HTTP API changed; WebMCP is browser-only and does
   not add HTTP routes.

## Conventions and pitfalls

- Status responses match `BackendError`: `404` NotFound, `422` BadRequest,
  `500` Io; malformed path id is `400`; auth is `401`; cross-origin mutating
  requests are `403`; error JSON is `{"code":"error","message":"..."}`.
- Design JSON: `{version,name,width_mm,length_mm,elements}`; element types
  `text/rect/ellipse/line/image/qr`; `width_mm` across head, `length_mm` along
  feed; image `data` is a base64 data URL; QR uses `qrType` + `fields`/`data` +
  `ecl`.
- `POST /api/jobs` needs a pre-rendered PNG (`width=length_px`,
  `height=width_px`). The HTTP server does not render designs to PNG; browser
  WebMCP `get_label_preview` or an external renderer provides that. Keep this
  caveat in the spec/docs rather than implying a render endpoint exists.
- Keep `web/openapi.json` valid JSON and OpenAPI 3.1; ensure every path in
  `server/web.blood` appears in the spec and vice versa, and every schema ref
  resolves.
- Do not expose the optional API token in examples/source; use
  `$DYMO_API_TOKEN` in curl examples.

## Validation

```sh
node -e "JSON.parse(require('fs').readFileSync('web/openapi.json','utf8'))"
for f in web/*.js; do node --check "$f" || exit 1; done
node --test web/*.test.mjs
./scripts/check.sh --ui
```

For a live server:

```sh
curl -s http://localhost:8080/openapi.json
curl -s http://localhost:8080/api/openapi.json
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/docs
```
