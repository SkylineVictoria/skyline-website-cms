# Moving SLIT's live system to the multi-tenant version

A plan for later. **Nothing here was run.** Do it out of hours with one person in charge, and allow for a short time in which the live site shows no data: the new database answers only when it knows the organisation, and pages opened before the change do not say it. MAIN on 1 January 2027: 1,400 migrations up to 20261231040000, 198 MB, no organisation row, 5 agencies, one timer.

## What is still between us and real organisations
The whole system was tested on made-up data (TEST_REPORT.md). These things are left. None can be done by testing more.

| # | What | Who | Why it blocks |
|---|---|---|---|
| 1 | Rehearse on a copy of MAIN with real records, timed, then delete the copy | owner's go, then a session | The migrations have only met made-up rows. Real rows can be refused by a rule nobody thought of |
| 2 | Make a full backup of MAIN and restore it once into an empty project | owner's go, then a session | Without a proven restore there is no way back |
| 3 | Merge the branch into `main`, and the move itself in the order below | owner | Until then MAIN is the old single-organisation system |
| 4 | The first platform administrator, and every address SLIT is opened at | owner | An address that is not registered is refused |
| 5 | Each organisation's own accounts: Stripe, Postmark, SMS, USI, Microsoft 365, document reading, address search, Xero (MANUAL_STEPS.md 1 to 3) | owner and each organisation | Nothing was ever sent, charged or looked up for real in the new version; each service needs one real try per organisation |
| 6 | Web address and login redirect of each organisation (MANUAL_STEPS.md 4 and 5) | owner | The organisation cannot open its site or sign in |
| 7 | Background calls: the vault secrets of the live project checked after the move | a session | Agency approval, letters and the holiday update are sent from the background |
| 8 | Each organisation's own wording: privacy notice, refund policy, offer letter, agency forms, contracts, certificate signatory and logo | each organisation | A new organisation starts with the standard wording; a person of that organisation must approve it |
| 9 | Desktop app 1.1.0 signed with the update key, and one computer updated from 1.0.6 | owner | The update itself was never tried; 1.0.6 keeps working for SLIT until then |
| 10 | Backups and a watch on errors on the live project; the 15-minute backup task is switched off and its list is behind | owner decides, a session does it | Real records need a backup that runs by itself |
| 11 | The token of the "Deploy Edge Functions" job (refused since 27 November 2026) | owner | Functions can be deployed only from one computer until it is renewed |
| 12 | A try with many people on the live project | a session | 20 at once was tried in the lab only |
| 13 | The robot check (Turnstile) and the map key of the public forms must allow every new web address | owner | Otherwise the staff application form, the enquiry form and guest bookings refuse visitors of that address |
| 14 | Legal wording between the company that runs Skyline and each organisation: who holds the data, how long, what happens when it leaves | owner with a lawyer | One database now holds the personal records of several companies. This is not something the software can decide |
| 15 | Clear the made-up records of MAIN, or decide to keep them | owner | They would be counted in reports and AVETMISS files of SLIT |
| 16 | Case 117: the default workflow lists 27 steps fewer than the catalogue, on main too | owner decides which is right | Not a fault for a user; the check stays red until then |

## Before the day
1. Merge the latest `main` into `feature/multi-tenant-saas`. Rebuild every function body its new migrations changed: look for "was not found as expected" in a replay.
2. **Required, just before any merge:** `node scripts/multi-tenant/check-merge-order.mjs`. It reads the latest `main` and fails when two different migrations share a number or a migration of this branch is older than main's latest. When it fails, give this branch's migrations new numbers; never main's. Do not merge while it fails.
3. Then `node scripts/multi-tenant/order-test.mjs <lab database container> <empty copy>`: main's state with rows that have no owner, then every migration of this branch. Every line must say PASS.
4. Run every check again if main moved. One known case stays: phase2_authorization_red 117, the same on main.
5. Rehearse on a copy of MAIN (a new Supabase branch **with** data, deleted afterwards): apply the 63 migrations, note the time each takes, run the checks below.
6. Decide every address that opens SLIT. The migrations register slit.edu.au, www.slit.edu.au and skyline-website-cms.vercel.app. Staff who work on `localhost` against MAIN, or on a preview address, need that address registered as well.

- When records are loaded into an empty database, load the code lists first, then courses, students, enrolments and locations: those tables check their codes as they are written.
- The web address of every new organisation is added in two places by hand: the hosting project (domains) and the allowed redirect addresses of the login service.

## On the day, in this order
1. **Stop writes.** Tell staff. Switch the timer off: `select cron.alter_job(jobid, active := false) from cron.job where jobname = 'system-tick';`
2. **Back up MAIN.** Full database backup (roles, schema, data) and all storage files; write down the row counts and the last migration. Restore the backup into an empty project and compare the counts before going on.
3. **Prove the target**: project `xcpydisstlvtvcsqnjob`, system identifier `7692130048193495360`.
4. **Migrations** 20270301010000 to 20270302360000 (63), in order, each in its own transaction with its history row. 010000 makes the SLIT organisation, registers its addresses and fills the owner of every existing row **before** 020000 and 030000 make the rules strict. It stops by itself when a count does not add up; `tenancy.backfill_log` holds the counts per table.
   Straight after them run `analyze;`. Without fresh statistics the ownership rules read far more rows than they need.
5. **Extra addresses** (localhost, previews): insert them into `tenant_domains` with `verified_at` and a note of the evidence.
6. **First platform administrator**: `insert into public.platform_admins(auth_user_id, active) values ('<that person's sign-in id>', true);`
7. **Checks on the database**: every row of `tenancy.backfill_log` has 0 left without an owner; `select sum(without_owner_after) from tenancy.backfill_log` is 0; every table in `public` and `hr` is in `tenancy.tables` with row security on (the queries are in scripts/multi-tenant/isolation.sql; the script itself refuses any project but the BRANCH); the counts equal those of step 2; the next student, invoice, receipt and staff number is the one that was due.
8. **Edge Functions**: deploy all 64 from the clean, pushed `main`. Record them in docs/EDGE_FUNCTION_VERSIONS.md.
9. **Frontend**: push; wait until Vercel says READY. Ask staff to close old tabs.
10. **Check by hand**: website, chatbot, enquiry form, sign-in as Admin, trainer, agent and student, one old application with its files, one signed document opens unchanged, one payment list, HR and attendance, the desktop app 1.0.6 punches in and out. Approve one test agency and make one student letter: both use a background call.
11. **Timer on again**, then watch the error list for an hour.
12. **Later migrations** of anyone must be numbered after 20270302360000 from this day on.
13. **Desktop app 1.1.0** some days later. An installation that updates keeps its link and opens SLIT without asking.
14. Update CLAUDE.md (its "One database, one RTO" facts, the function count, and that MAIN is now multi-tenant).

A second organisation is made only after some quiet days: from then on the backfill can no longer be undone.

## Undo
| Where it went wrong | What to do |
|---|---|
| During the migrations | The failing one undoes itself. Restore the backup of step 2, or go to the next row if only one organisation exists. |
| After the migrations, before a second organisation exists | Best: restore the backup, deploy the old functions from the tag of the last release, promote the previous Vercel deployment. `tenancy.backfill_founding_undo()` empties the owners again, but does not remove the stricter rules, so it is not a way back by itself. |
| Only functions or frontend | Deploy the old functions, promote the previous Vercel deployment. The old frontend shows no data on the new database, so this is only for the minutes until the database is restored. |
| After a second organisation has real records | No going back. Correct forward with new migrations. |

New records written between the backup and an undo are lost with a restore: that is why writes stop first.
