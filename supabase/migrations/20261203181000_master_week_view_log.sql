-- MASTER-WEEKLY-TIMETABLE follow-up (VIEW-AS-GUARD, owner 2026-12-01: every table of public logs writes made in Switch view): the two tables
-- of 20261203180000 (course_master_weeks, course_master_day_classes) were created without the Switch view write log; attach it.
select public.admin_view_attach('public.course_master_weeks');
select public.admin_view_attach('public.course_master_day_classes');
