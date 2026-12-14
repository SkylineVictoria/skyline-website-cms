-- BACKUP-CYCLES (owner 2026-12-14, on the Backup hours step: "put proper explanation what's meaning of it. also show example in bottom for
-- upcoming problem weeks based on cycles and show cycle numbers in drop down"): a read-only list of the course's master calendar cycles
-- (still to finish) with the days in each that have no class (public holidays that stop classes, term breaks), so the step can show what
-- the backup choice gives every holiday week of every upcoming cycle. Writes nothing.
-- rule-policy: technical backup-cycles 2026-12-14 owner (BACKUP-CYCLES): the master calendar's cycles and course_off_days as they are; no configurable value.

create or replace function public.backup_cycle_weeks(p_course text, p_calendar text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('cycle', c.cycle, 'from', c.s, 'to', c.e,
           'offDays', to_jsonb(coalesce(public.course_off_days(p_course, c.s, c.e), '{}'::date[]))) order by c.cycle), '[]'::jsonb)
    from (select r.cycle, min(r.start_date) s, max(r.end_date) e from public.master_side_rows(p_course, p_calendar) r
           where r.cycle is not null group by r.cycle
          having max(r.end_date) >= (now() at time zone public.institution_tz())::date) c
   where auth.uid() is not null
$$;
revoke all on function public.backup_cycle_weeks(text, text) from public, anon;
grant execute on function public.backup_cycle_weeks(text, text) to authenticated, service_role;
