# Tests not run in this build

| Test | Command |
|---|---|
| Full lab replay of all migrations | `node scripts/lab/server.mjs --p04-complete` |
| All SQL suites | every file in `supabase/tests` on that lab. They were written for one RTO: set `app.tenant_id` to SLIT's id at their start (PGOPTIONS `-c app.tenant_id=<id>`), or give their fixtures an organisation |
| Suites that stopped early when run as a second RTO, because of their fixtures | `staff_attendance`, `social`, `studio_relations`, `student_board`, `compliance_rules` |
| Full browser set | `node scripts/lab/staff-lab.mjs e2e` (needs an address registered for port 3011) |
| Whole offline set | every `npm run test:*` except `*:integration`, `*:local-acceptance` and `test:e2e` |
| Many people taking numbers at once | not written; use pgbench on `tenancy.next_number` |
| Storage rules | `supabase/tests/phase2_storage_policy.sql`, and a signed-in file read by an admin, a student and an agent |
| Load | not written |
| Real providers | Stripe Connect, Microsoft approval, Postmark, ClickSend, USI, Azure, Xero with a second organisation's own accounts (MANUAL_STEPS.md) |
| Desktop app update | 1.0.6 to a signed 1.1.0 with the update key on a spare computer |

Repeatable checks of this build: `node scripts/multi-tenant/isolation-check.mjs`, `node scripts/multi-tenant/desktop-check.mjs`, `deno run --no-lock -A scripts/multi-tenant/connections-mock.ts`.
