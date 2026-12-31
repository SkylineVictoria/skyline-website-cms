# Progress (Mode B build)

State on 31 December 2026. "Done" means built, applied to the BRANCH and given the short checks of this build; the long test runs are in TESTS_TO_RUN_LATER.md.

| Phase | State |
| --- | --- |
| 0 Start and inventory | Done |
| 1 Database foundation | Done |
| 2 Sign-in, storage, Edge Functions | Done (all 64 functions deployed to the BRANCH) |
| 3 Modules a to i | Done; not every action of every module was tried in the browser |
| 4 Platform area and onboarding | Done |
| 5 Integrations | Built, tested with mocks only. Real accounts: MANUAL_STEPS.md |
| 6 Windows desktop app 1.1.0 | Done, test build only; not signed, not published |
| 7 Demo RTOs | Done (Harbour, Outback) |
| 8 Finish | Done |

- **Next step:** the unexplained suite cases in TESTS_TO_RUN_LATER.md, the owner's steps in MANUAL_STEPS.md, the rest of the tests, then CUTOVER_AND_ROLLBACK.md.
- **Blocked:** nothing.
- **Last migration on the BRANCH:** 20270301260000 (26 in this build, 20270301010000 onwards).
- **Functions deployed:** all 64 from 1a4b75ed, attendance-agent again from ecca9ada.
- **Website repository:** started at 9ccc647c; last commit: `git log` of feature/multi-tenant-saas. **Desktop repository:** 7926265 on feature/multi-tenant-saas; its main is untouched (aad1880).
- **Restore point of the BRANCH:** taken before the first migration, kept outside the repository.

## Functions that needed no tenant change
omara-abr-enrich and omara-ingest are switched off and answer 410. Every other function names its organisation through `_shared/tenant.ts`.

## Checks
| Check | Last result |
| --- | --- |
| Backfill proof (rolled back, synthetic rows) | Pass: 346 tables, a second run changes nothing, undo and repeat give the same count |
| Isolation check | 16 pass, 0 fail |
| Desktop, server side (`desktop-check.mjs`) | 18 pass: 1.0.6 requests, punches, activity, picture; a computer of one RTO refused at another |
| Desktop, app | cargo test 24 pass, 1 ignored; test build driven through choosing, changing and updating |
| Integrations with mocks | 17 of 17 |
| Browser, demo RTOs | website, platform area, wizard, suspend, switcher, course set-up to publish, intakes, enrolment form, offer letter sent and accepted, plan library, employee, policy, portals; Outback's 65 admin screens open |
| Browser, SLIT | website, sign-in and the main admin screens open; no record was made there |
| Existing SQL suites as SLIT and Harbour | Partly: some cases fail and several are not explained yet, see the end of TESTS_TO_RUN_LATER.md |
| Not tried in the browser | issuing a CoE, placing a student in a batch, a student's own payment plan |
