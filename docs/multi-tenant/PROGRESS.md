# Progress (Mode B build)

State on 1 January 2027. "Done" means built, applied to the BRANCH and given the short checks of this build; the results of every test are in TEST_REPORT.md.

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

- **Second round (31 December 2026): done.** Migrations renumbered, main (6d8fc202) merged in, the compliance values made per RTO, every suite run and explained, the three missing journeys tried. Main brought in again on 2 January 2027 (97880bcd, migration 20261231050000).
- **Full test (31 December 2026 and 1 January 2027): done.** TEST_REPORT.md holds every result and every fault.
- **Rehearsal on real records (2 January 2027): done.** The move, the proof that nothing is lost and the way back are in CUTOVER_AND_ROLLBACK.md, "The rehearsal". One condition is open: a larger database size for MAIN.
- **Next step:** the table "What is still between us and real organisations" in CUTOVER_AND_ROLLBACK.md: the owner's steps in MANUAL_STEPS.md, the rehearsal on a copy of MAIN (CUTOVER_AND_ROLLBACK.md, "Before the day").
- **Blocked:** nothing.
- **Last migration on the BRANCH:** 20270302370000 (64 in this build, 20270301010000 onwards; 20270302050000 to 20270302370000 are the fixes of the full test). The first 26 were 20261231010000 to 20261231260000 before the renumbering; main's own 20261231010000 to 20261231050000 are applied under main's numbers.
- **Functions deployed:** all 64 from 1a4b75ed, and again, each from its own pushed commit, where the full test changed one.
- **Website repository:** started at 9ccc647c; last commit: `git log` of feature/multi-tenant-saas. **Desktop repository:** 7926265 on feature/multi-tenant-saas; its main is untouched (aad1880).
- **Restore point of the BRANCH:** taken before the first migration, kept outside the repository.

## Functions that needed no tenant change
omara-abr-enrich and omara-ingest are switched off and answer 410. Every other function names its organisation through `_shared/tenant.ts`.

## Checks
| Check | Last result |
| --- | --- |
| Backfill proof (rolled back, synthetic rows) | Pass: 346 tables, a second run changes nothing, undo and repeat give the same count |
| Isolation check | 23 pass, 0 fail |
| Desktop, server side (`desktop-check.mjs`) | 18 pass: 1.0.6 requests, punches, activity, picture; a computer of one RTO refused at another |
| Desktop, app | cargo test 24 pass, 1 ignored; test build driven through choosing, changing and updating |
| Integrations with mocks | 17 of 17 |
| Browser, demo RTOs | website, platform area, wizard, suspend, switcher, course set-up to publish, intakes, enrolment form, offer letter sent and accepted, plan library, employee, policy, portals; Outback's 65 admin screens open |
| Browser, SLIT | website, sign-in, the main admin screens; the three journeys below |
| Order of the migrations (`order-test.mjs`: main's state, 4,843 made-up rows without an owner, then all 63) | Pass: none skipped, no row lost, every row SLIT's, every organisation table with owner, row security, rule and guard |
| Numbers (`check-merge-order.mjs`) | Pass against main 97880bcd |
| SQL suites on fresh labs, main's code and this code | 33 of 34 pass entirely; case 117 of phase2_authorization_red fails on main too and waits for the owner |
| Journey 1, issue a CoE | SLIT and Harbour: pass (with a made-up PDF; the mailbox step was skipped) |
| Journey 2, PreReq and Regular batches | SLIT and Harbour: pass, after two faults were put right (tick boxes out of reach in a drawer inside a drawer; placing took twice as long as before) |
| Journey 3, payment plan attached, changed, approved, seen by admin and student | SLIT and Harbour: pass |
| One RTO in the other's screens during the journeys | Nothing found: students, applications, batches, invoices, payments, staff, plan library; a direct address answers "not found"; a student cannot sign in at the other RTO |
| Compliance values | One value changed at Harbour stayed 30 days at SLIT; a looser value than the law is refused |
