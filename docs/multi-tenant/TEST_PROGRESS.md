# Test progress (31 December 2026 to 1 January 2027)

Resume here after an interruption: do the first step that is not DONE; do not repeat what TEST_REPORT.md already lists as PASS.

| Step | State | Notes |
|---|---|---|
| 0 Prepare | DONE | Restore point outside the repo: `C:\Users\goura\Skyline-Backups\multi-tenant-20261231c` |
| 1 Automatic tests | DONE | one known case: phase2_authorization_red 117, the same on main |
| 2 Browser tests and the 11 journeys | DONE | SLIT, Harbour and Outback in the lab, the whole set once more at the end; every screen of every role on the BRANCH |
| 3 Security between RTOs | DONE | repeated in full after the last migration |
| 4 Speed and simultaneous use | DONE | |
| 5 Desktop app | DONE | not tried: updating from 1.0.6 to a signed 1.1.0 |
| 6 Fix and retest | DONE | every fault that was found is fixed; the last complete run is finished (TEST_REPORT.md) |

How to run each step again: `supabase/tests` on a fresh lab; `npx playwright test` with `E2E_RTO=slit`, `harbour` or `outback` after `scripts/multi-tenant/lab-rto.sql`; `node scripts/multi-tenant/isolation-check.mjs`, `desktop-check.mjs`, `connections-mock.ts`, `check-merge-order.mjs`, `order-test.mjs`.

What is mocked, and what is still between this and real organisations: TEST_REPORT.md ("MOCKED") and CUTOVER_AND_ROLLBACK.md.
