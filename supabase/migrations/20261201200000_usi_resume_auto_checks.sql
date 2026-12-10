-- USI-RESUME (owner, 2026-12-01: "If it succeeds, resume the usi-reverify cron and the submit trigger"). The production credential now
-- loads (keystore-skylineusi.xml, credential SkylineUSI) and the Admin smoke Verify on SLIT-2026-0201 answered valid with name and date of
-- birth matching (production), so the pause of 20261201180000 is lifted:
-- (1) the usi-reverify cron job is active again; (2) trigger zz_usi_submit_check is enabled again. No rows change.
select cron.alter_job(j.jobid, active := true) from cron.job j where j.jobname = 'usi-reverify';
alter table public.enrollment_applications enable trigger zz_usi_submit_check;
