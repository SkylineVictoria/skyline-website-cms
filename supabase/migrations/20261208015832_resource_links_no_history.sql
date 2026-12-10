-- RESOURCE-LINKS-NO-HISTORY (owner, 2026-12-08: "Don't need to maintain history"): course trainers and course locations are set by
-- staff only (course page, staff profile, onboarding). No suggestions from class history: the suggested rows go, the nightly refresh
-- and the class_sessions triggers stop. The refresh functions stay unused (no schedule, not granted).
drop trigger if exists zz_course_trainers_ins on public.class_sessions;
drop trigger if exists zz_course_trainers_upd on public.class_sessions;
drop trigger if exists zz_course_locations_ins on public.class_sessions;
drop trigger if exists zz_course_locations_upd on public.class_sessions;
select cron.unschedule(jobid) from cron.job where jobname = 'course-trainers-refresh';
delete from public.course_trainers where status = 'suggested';
delete from public.course_location_links where status = 'suggested';
comment on table public.course_trainers is 'COURSE-TRAINERS: trainers who teach a course (whole course), set by Admin / RTO Manager on the course page, staff profile or onboarding. No history suggestions (RESOURCE-LINKS-NO-HISTORY).';
comment on table public.course_location_links is 'COURSE-LOCATIONS: a course''s theory and practical locations, set by Admin / RTO Manager. No history suggestions (RESOURCE-LINKS-NO-HISTORY).';