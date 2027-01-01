# DymoPrinterDriver agent guide

Before changing code here, read `.agents/skills/dymo-labelwriter/SKILL.md` — it maps
module boundaries, LW5/label geometry invariants, SQLite schema/migrations, logging
fields, error conventions, hardware debugging, and cross-build/test commands.

Quick commands: `./scripts/check.sh`, `./scripts/check.sh --ui`,
`blood check`, `blood test`, `blood lint`, `blood build -o dymo-server`,
`blood run dymo.web.main`, `blood run dymo.main -- status|print`,
`for f in web/*.js; do node --check "$f" || exit 1; done`.

Rules of thumb:
- Keep `driver/` independent of `server/`; protocol/media/driver/transport stay reusable.
- Never send `ESC U` (SKU) by default; it can hang the printer until power cycle.
- Any DB/schema change must preserve previous designs/jobs and include a migration test.
- Log I/O through `std.Log` with the documented targets/fields; errors need actionable
  context (operation + actual vs expected), not generic strings.
- Frontend uses reusable DOM builders (`h`, `fieldComponent`, `button`, `grid`); no `innerHTML`.
