# Test report

One line per test. PASS means the result itself was checked, not that a page opened. MOCKED means an outside service was replaced by a stand-in.
Check again: docs/multi-tenant/TEST_PROGRESS.md says how each step is run. The list of everything in the app is TEST_CHECKLIST.md.

Totals: 9 tests: 9 passed, 0 failed, 0 blocked, 0 not run; 0 of them mocked.

## Automatic tests
| RTO | Role | Test | Result | Evidence |
|---|---|---|---|---|
| all | - | Fresh lab: every migration replayed | PASS | 1,432 migrations, no error |
| all | - | Migration numbers against main (check-merge-order) | PASS | Migration order: OK |
| all | - | Type-check | PASS | exit 0 |
| all | - | Lint | PASS | exit 0 |
| all | - | Build | PASS | exit 0, 49 s |
| all | - | Offline test scripts (22) | PASS | every script exit 0 |
| all | - | deno check of every edge function | PASS | 64 of 64 |
| all | - | AVETMISS gate | PASS | 31 migration files checked |
| all | - | Business rules gate | PASS | 25 rule identifiers |
