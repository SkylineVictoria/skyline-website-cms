# Moving SLIT's live system to the multi-tenant version

A plan for later. **MAIN was not moved.** The database part was rehearsed on 2 January 2027 on a private copy of MAIN with its real records, deleted afterwards: the result is in "The rehearsal" below. Do it out of hours with one person in charge, and allow for a short time in which the live site shows no data: the new database answers only when it knows the organisation, and pages opened before the change do not say it. MAIN on 2 January 2027: 1,401 migrations up to 20261231050000, 198 MB, no organisation row, 5 agencies, one timer.

## What is still between us and real organisations
The whole system was tested on made-up data (TEST_REPORT.md). These things are left. None can be done by testing more.

| # | What | Who | Why it blocks |
|---|---|---|---|
| 1 | DONE 2 January 2027: rehearsed on a copy of MAIN with real records, timed, copy deleted. Repeat it only when main or MAIN's records have changed a lot before the day | a session | See "The rehearsal" |
| 2 | A full backup of MAIN **with the files**, and the restore of it. The rehearsal proved that the database can be rebuilt from MAIN and put back after the move; the stored files and Supabase's own backup were not part of it | owner's go, then a session | Without a proven restore there is no way back |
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
| 17 | **The next database size (2 GB) for MAIN**, then the admin screens timed once more | owner (a small monthly cost) | With 1 GB the moved system runs out of memory when many screens are opened; the copy restarted by itself twice |

## Before the day
1. Merge the latest `main` into `feature/multi-tenant-saas`. Rebuild every function body its new migrations changed: look for "was not found as expected" in a replay.
2. **Required, just before any merge:** `node scripts/multi-tenant/check-merge-order.mjs`. It reads the latest `main` and fails when two different migrations share a number or a migration of this branch is older than main's latest. When it fails, give this branch's migrations new numbers; never main's. Do not merge while it fails.
3. Then `node scripts/multi-tenant/order-test.mjs <lab database container> <empty copy>`: main's state with rows that have no owner, then every migration of this branch. Every line must say PASS.
4. Run every check again if main moved. One known case stays: phase2_authorization_red 117, the same on main.
5. Rehearse on a copy of MAIN (a new Supabase branch **with** data, deleted afterwards): apply the 66 migrations, note the time each takes, run the checks below. (Done on 2 January 2027; an empty project filled through a read-only connection was used instead of a branch, so that nothing ran on MAIN.)
6. Decide every address that opens SLIT. The migrations register slit.edu.au, www.slit.edu.au and skyline-website-cms.vercel.app. Staff who work on `localhost` against MAIN, or on a preview address, need that address registered as well.

- When records are loaded into an empty database, load the code lists first, then courses, students, enrolments and locations: those tables check their codes as they are written.
- The web address of every new organisation is added in two places by hand: the hosting project (domains) and the allowed redirect addresses of the login service.

## On the day, in this order
1. **Stop writes.** Tell staff. Switch the timer off: `select cron.alter_job(jobid, active := false) from cron.job where jobname = 'system-tick';` Before this day MAIN has the larger database size (row 17).
2. **Back up MAIN.** Full database backup (roles, schema, data) and all storage files; write down the row counts and the last migration. Restore the backup into an empty project and compare the counts before going on.
3. **Prove the target**: project `xcpydisstlvtvcsqnjob`, system identifier `7692130048193495360`.
4. **Migrations** 20270301010000 to 20270302390000 (66), in order, each in its own transaction with its history row. Send several small ones per connection: one call per migration took 314 s in the rehearsal, the same work in bundles 100 s. Set `statement_timeout = 0` and `lock_timeout = '20s'` in each. 010000 makes the SLIT organisation, registers its addresses and fills the owner of every existing row **before** 020000 and 030000 make the rules strict. It stops by itself when a count does not add up; `tenancy.backfill_log` holds the counts per table.
   Straight after them run `analyze;`. Without fresh statistics the ownership rules read far more rows than they need.
5. **Extra addresses** (localhost, previews): insert them into `tenant_domains` with `verified_at` and a note of the evidence.
6. **First platform administrator**: `insert into public.platform_admins(auth_user_id, active) values ('<that person's sign-in id>', true);`
7. **Checks on the database**: every row of `tenancy.backfill_log` has 0 left without an owner; `select sum(without_owner_after) from tenancy.backfill_log` is 0; every table in `public` and `hr` is in `tenancy.tables` with row security on (the queries are in scripts/multi-tenant/isolation.sql; the script itself refuses any project but the BRANCH); the counts equal those of step 2; the next student, invoice, receipt and staff number is the one that was due.
8. **Edge Functions**: deploy all 64 from the clean, pushed `main`. Record them in docs/EDGE_FUNCTION_VERSIONS.md.
9. **Frontend**: push; wait until Vercel says READY. Ask staff to close old tabs.
10. **Check by hand**: website, chatbot, enquiry form, sign-in as Admin, trainer, agent and student, one old application with its files, one signed document opens unchanged, one payment list, HR and attendance, the desktop app 1.0.6 punches in and out. Approve one test agency and make one student letter: both use a background call.
11. **Timer on again**, then watch the error list for an hour.
12. **Later migrations** of anyone must be numbered after 20270302390000 from this day on.
13. **Desktop app 1.1.0** some days later. An installation that updates keeps its link and opens SLIT without asking.
14. Update CLAUDE.md (its "One database, one RTO" facts, the function count, and that MAIN is now multi-tenant).

A second organisation is made only after some quiet days: from then on the backfill can no longer be undone.

## The rehearsal (2 January 2027, real records, copy deleted)
A temporary empty project of the same size as MAIN was filled with everything of one moment of MAIN: 738 tables, 117,515 rows, 95 counters, all equal by checksum. Nothing could leave the copy: no timer, no keys, no Edge Functions, outgoing calls replaced by a stub, no sign-up, no stored files. MAIN was only read. The last run went from start to finish without help.

| Part | Time |
|---|---|
| Empty project: structure | 56 s |
| Load all records from MAIN and prove them equal | 215 s |
| The 66 migrations, `analyze` and the checks | 100 s (the database worked 43 s; longest: own_day 11 s, isolation 9 s) |
| Compare every table, total, document and number with before | 18 s |
| What 23 accounts see, 9,936 answers, with all figures of before | 340 s before, 66 s after |
| The way back: old structure and old records in place again (three runs) | 51 to 86 s |

**How long the site is unavailable.** From the first migration until the new website is up: the migrations about 2 minutes, the 64 Edge Functions about 6 minutes (45 took 251 s on the BRANCH), the website about 1 to 2 minutes: **about 10 minutes**. The backup before it (records about 3 minutes; 442 files, 325 MB, not timed) and the checks by hand after it come on top. Only the migrations and the way back were timed on real records.

**Nothing was lost.** 737 tables: no row gone, no original value changed. 103 tables only had their empty owner filled (16,955 rows); 28,143 rows got an owner in all, none is without one. New rows: 1 organisation, 3 addresses, 6 memberships, 5 agency links. 739 of 741 totals, counts, document checksums and next numbers are equal; the other two are NAT00085 and NAT00100: the same lines in another order (the build gives no order, on main too). All 442 file references are unchanged.

**Access.** No account sees less. Admins and RTO Managers see the website assistant's own texts (137 parts, 114 sources) that main hid by mistake, Admins also its use. The list of CMS users comes with the start data for Admins only. A made-up second organisation saw 0 of 29,501 rows of SLIT, SLIT 0 of its 1,515.

**What failed on real records, and its correction**
- Main released its new website (theme, sections, wording, articles, events) on the day of the rehearsal, written for one organisation: after the move every website, SLIT's too, would have opened without theme, sections and course fees. Corrected by 20270302390000 and rehearsed again from a fresh copy: a visitor gets exactly the same website and fees as before, and another organisation starts with its own. Lesson: read every new migration of main for `tenant_id is null` and for new tables before the day; the merge check looks only at numbers.
- Searches for migration agents made before the business is on the list have no agency. They were shown to nobody and new ones were refused. Corrected by 20270302380000; the isolation check now looks for every table where this could happen.
- `tenancy.backfill_founding_undo()` no longer works after the later migrations. It is not used any more (see "Undo").

**Lessons**
- A new Supabase project can have the same system identifier as another one. It proves MAIN, but not a new project: prove that one by its ref, its own password and a marker written into it.
- MAIN differs from its own migration files: 102 function bodies (10 of them in more than a comment or spacing), 3 functions only on MAIN, 3 only in the files, 7 own-row rules. The migrations of the move cope with it: the moved MAIN has the same structure as the BRANCH. A restore must take the structure from MAIN, not from the files. One of the missing functions (`agency_offices_get`) makes the office part of a business show an error on the live site today; the move adds it.
- Load the code lists (`avetmiss_codes`) before everything else.
- **Not enough memory on the present database size (1 GB).** Opening all 101 screens one after another made the moved copy read from swap all the time (427,000 pages, main 120,000 or fewer) and restart by itself in two of five runs (in the last one it stayed up with all 1,024 MB of swap in use); main never did, but already used 810 of 1,024 MB of swap. Cause: for the same 22 calls one connection keeps 28.6 MB after the move and 22.3 MB before (every stored plan now carries the ownership rules), and the API keeps up to 20 connections. In the first two minutes, while there was memory, both versions were equally fast (about 0.3 to 0.4 s per request). The rules are not to be weakened for this: MAIN needs the next database size (2 GB) **before** the move, then the screens are timed again. The larger size itself was not tried.
- After hours of heavy work a small database is also slowed down by the provider. Do no other heavy work on the day.
- Dropping everything at once exceeds the lock limit: in parts, with commits between them.

### The way back (timed)
1. Empty the schemas public, hr, skyline_private, integration_private, lms_allocation_private, backup, tenancy and supabase_migrations, in parts.
2. **Also undo what is not in any table:** `alter role authenticator reset pgrst.db_pre_request;` then `drop owned by` and `drop role` for tenant_definer and tenant_service. Without the first one the API keeps calling a function that is gone and the whole site stays down.
3. Structure from the backup, then the records with triggers off (code lists first), the counters and the migration history.
4. `notify pgrst, 'reload config'; notify pgrst, 'reload schema';`
5. Compare counts and checksums with those taken before the move. In the rehearsal all 737 tables and 741 figures were equal again.

Supabase's own daily backup brings back the roles as well, but only to the time of that night, and was not tried. Point-in-time restore is not switched on for MAIN.

### Screens with real records (one person, same machine size, development computer)
| | main | moved |
|---|---|---|
| Middle of 101 admin screens | 3.1 to 3.2 s | 3.4 to 3.6 s (three runs) |
| Requests, time in the database | 8,754 in 355 s | 13,671 (with the address check of every call) in 592 s |

Slowest in the last run, main in brackets: compliance 11.5 s (10.7), one step of a course 10.6 (3.0), staff leave 9.8 (3.3), staff Xero export 8.9 (3.8), staff templates 7.4 (3.5), intakes 7.3 (4.0), candidates 7.2 (3.0), one batch 7.1 (4.0), employees 6.8 (4.7), one qualification 6.7 (4.3). Which ones are slow changes from run to run (a course step took 3.1 s in the run before). The 14 public pages and a course page took 2 to 3.5 s. The long ones were waiting for memory, see below. Screens that need an Edge Function were opened without it.

## Undo
| Where it went wrong | What to do |
|---|---|
| During the migrations | The failing one undoes itself. Restore the backup of step 2, or go to the next row if only one organisation exists. |
| After the migrations, before a second organisation exists | Put the old database back (see "The way back"), deploy the old functions from the tag of the last release, promote the previous Vercel deployment. **Do not use `tenancy.backfill_founding_undo()`**: after the later migrations it stops with an error and changes nothing, because the owner is part of several keys by then. |
| Only functions or frontend | Deploy the old functions, promote the previous Vercel deployment. The old frontend shows no data on the new database, so this is only for the minutes until the database is restored. |
| After a second organisation has real records | No going back. Correct forward with new migrations. |

New records written between the backup and an undo are lost with a restore: that is why writes stop first.
