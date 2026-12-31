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

## Existing SQL suites tried on the BRANCH (rolled back), and what did not pass
The suites were written for one RTO on a lab with its own data, so a failure here is not proof of a fault, nor of its absence. Look at each one on the fresh lab.

| Suite | Result | What is known |
|---|---|---|
| acm | SLIT 813 pass, 1 fail; Harbour 809 pass, 5 fail | Harbour: 255, 261 expect the word "SLIT" and 524 the word "Melbourne"; 371 was a real fault (no Head Office on the direct agency), corrected in 20270301260000; 499 fails for both, **not explained** |
| qualification | 242 pass, 5 fail, the same five cases for SLIT and Harbour (26, 228, 230, 231 and one more) | **Not explained**; not compared with the code before this build |
| student_payments | earlier 582 pass, 6 fail for Harbour, then stops in the certificate part; it stops there for SLIT too | It stops because its certificate has a course that does not exist, so no RTO owns it. The 6 failures are **not explained** |
| assessment_management | earlier 176 pass, 1 fail; now stops early for both | It writes rows for a second RTO in the same request, which the guard refuses. The 1 failure is **not explained** |
| hrms_time_leave | earlier 157 pass, 16 fail; now stops early for both | It expects one row where the demo data has more. The 16 failures are **not explained** |
