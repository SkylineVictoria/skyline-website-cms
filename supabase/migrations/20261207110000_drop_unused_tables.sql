-- DROP-UNUSED-TABLES (owner 2026-12-07: "Yes" to "delete the unused tables and the 15 November backup schema").
-- Checked on hosted the same day, before dropping:
--   public.abr_sync_runs (0 rows), public.enrollment_application_requests (0 rows): no foreign key, view or function uses them.
--   public.student_applications (1 row: an empty draft shell from 2026-10-14, id 7084fadb-5ca5-4386-bd51-1da2e7c59603, never
--     submitted, no answers): no foreign key, view or function uses it.
--   schema slit_reset_backup_20261115 (24 tables copied at the 15 Nov reset: course setup, intakes, fees, 1 test assessment "Tsy";
--     no enrolments, attendance or student data): nothing outside the schema depends on it.
-- Kept (still in use, so not unused after all): public.student_profiles (identity e-mail functions, enrollment_students foreign key)
-- and public.student_documents (student_breaks foreign key, lab script).
-- Plain drops (no cascade on the public tables): the migration fails if anything still depends on them.
begin;
drop table if exists public.abr_sync_runs;
drop table if exists public.enrollment_application_requests;
drop table if exists public.student_applications;
drop schema if exists slit_reset_backup_20261115 cascade;
commit;
