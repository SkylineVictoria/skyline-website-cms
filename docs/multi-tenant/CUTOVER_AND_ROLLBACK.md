# Moving SLIT's live system to the multi-tenant version

A plan for later. **Nothing here was run.** Do it out of hours with one person in charge, and allow for a short time in which the live site shows no data: the new database answers only when it knows the organisation, and pages opened before the change do not say it. MAIN on 31 December 2026: 1,396 migrations up to 20261230230000, 198 MB, no organisation row, 5 agencies, one timer.

## Before the day
1. Merge the latest `main` into `feature/multi-tenant-saas`. A migration added to `main` meanwhile must sort before 20261231010000 or be tested after it. Rebuild every function body the new migrations changed: look for "was not found as expected" in a replay.
2. Run TESTS_TO_RUN_LATER.md on a fresh lab and explain every failure listed at its end. Do not go on before that.
3. Rehearse on a copy of MAIN (a new Supabase branch **with** data, deleted afterwards): apply the 26 migrations, note the time each takes, run the checks below.
4. Decide every address that opens SLIT. The migrations register slit.edu.au, www.slit.edu.au and skyline-website-cms.vercel.app. Staff who work on `localhost` against MAIN, or on a preview address, need that address registered as well.

## On the day, in this order
1. **Stop writes.** Tell staff. Switch the timer off: `select cron.alter_job(jobid, active := false) from cron.job where jobname = 'system-tick';`
2. **Back up MAIN.** Full database backup (roles, schema, data) and all storage files; write down the row counts and the last migration. Restore the backup into an empty project and compare the counts before going on.
3. **Prove the target**: project `xcpydisstlvtvcsqnjob`, system identifier `7692130048193495360`.
4. **Migrations** 20261231010000 to 20261231260000, in order, each in its own transaction with its history row. 010000 makes the SLIT organisation, registers its addresses and fills the owner of every existing row **before** 020000 and 030000 make the rules strict. It stops by itself when a count does not add up; `tenancy.backfill_log` holds the counts per table.
5. **Extra addresses** (localhost, previews): insert them into `tenant_domains` with `verified_at` and a note of the evidence.
6. **First platform administrator**: `insert into public.platform_admins(auth_user_id, active) values ('<that person's sign-in id>', true);`
7. **Checks on the database**: every row of `tenancy.backfill_log` has 0 left without an owner; `select sum(without_owner_after) from tenancy.backfill_log` is 0; every table in `public` and `hr` is in `tenancy.tables` with row security on (the queries are in scripts/multi-tenant/isolation.sql; the script itself refuses any project but the BRANCH); the counts equal those of step 2; the next student, invoice, receipt and staff number is the one that was due.
8. **Edge Functions**: deploy all 64 from the clean, pushed `main`. Record them in docs/EDGE_FUNCTION_VERSIONS.md.
9. **Frontend**: push; wait until Vercel says READY. Ask staff to close old tabs.
10. **Check by hand**: website, sign-in as Admin, trainer, agent and student, one old application with its files, one signed document opens unchanged, one payment list, HR and attendance, the desktop app 1.0.6 punches in and out.
11. **Timer on again**, then watch the error list for an hour.
12. **Desktop app 1.1.0** some days later. An installation that updates keeps its link and opens SLIT without asking.
13. Update CLAUDE.md (its "One database, one RTO" facts, the function count, and that MAIN is now multi-tenant).

A second organisation is made only after some quiet days: from then on the backfill can no longer be undone.

## Undo
| Where it went wrong | What to do |
|---|---|
| During the migrations | The failing one undoes itself. Restore the backup of step 2, or go to the next row if only one organisation exists. |
| After the migrations, before a second organisation exists | Best: restore the backup, deploy the old functions from the tag of the last release, promote the previous Vercel deployment. `tenancy.backfill_founding_undo()` empties the owners again, but does not remove the stricter rules, so it is not a way back by itself. |
| Only functions or frontend | Deploy the old functions, promote the previous Vercel deployment. The old frontend shows no data on the new database, so this is only for the minutes until the database is restored. |
| After a second organisation has real records | No going back. Correct forward with new migrations. |

New records written between the backup and an undo are lost with a restore: that is why writes stop first.
