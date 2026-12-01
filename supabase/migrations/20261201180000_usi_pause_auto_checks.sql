-- USI-PAUSE (owner, 2026-12-01: "If it fails with an auth/credential error, pause the usi-reverify cron and the submit trigger straight
-- away"). The first production Verify (Admin smoke test) failed while loading the credential (error internal, before any MAS-ST call),
-- so no automatic USI call may run until the owner fixes the production secrets and asks to resume:
-- (1) the usi-reverify cron job is set inactive (kept, not unscheduled; resume with cron.alter_job(<jobid>, active := true));
-- (2) trigger zz_usi_submit_check is disabled (kept; resume with alter table ... enable trigger zz_usi_submit_check).
-- Manual Verify by an Admin / RTO Manager is unchanged. No rows change.
select cron.alter_job(j.jobid, active := false) from cron.job j where j.jobname = 'usi-reverify';
alter table public.enrollment_applications disable trigger zz_usi_submit_check;
