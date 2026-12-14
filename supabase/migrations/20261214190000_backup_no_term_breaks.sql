-- BACKUP-NO-BREAKS (owner 2026-12-14: "Yes term break don't need"): term breaks (academic_breaks) are planned time off, so a week they take
-- class days from gets no backup classes; only public holidays that stop classes are made up. A break day is still never used for a backup.
-- 1. prereq_run_backup_add (PreReq) and batch_lay_classes (Regular): the hours a week loses count only off days outside every term break.
-- 2. backup_cycle_weeks also returns each cycle's breakDays; backup_break_days lists a course's break days in a range (the Backup hours step
--    leaves them out of the weeks it shows). Both read-only.
-- rule-policy: technical backup-no-breaks 2026-12-14 owner (BACKUP-NO-BREAKS): term breaks need no backup; no configurable value.

create or replace function public.backup_break_days(p_course text, p_lo date, p_hi date) returns date[]
language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(distinct g::date order by g::date), '{}'::date[])
    from public.academic_breaks b, generate_series(greatest(b.start_date, p_lo), least(b.end_date, p_hi), interval '1 day') g
   where (b.course_id is null or b.course_id = p_course) and b.end_date >= p_lo and b.start_date <= p_hi and auth.uid() is not null
$$;
revoke all on function public.backup_break_days(text, date, date) from public, anon;
grant execute on function public.backup_break_days(text, date, date) to authenticated, service_role;

create or replace function public.backup_cycle_weeks(p_course text, p_calendar text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('cycle', c.cycle, 'from', c.s, 'to', c.e,
           'offDays', to_jsonb(coalesce(public.course_off_days(p_course, c.s, c.e), '{}'::date[])),
           'breakDays', to_jsonb(public.backup_break_days(p_course, c.s, c.e))) order by c.cycle), '[]'::jsonb)
    from (select r.cycle, min(r.start_date) s, max(r.end_date) e from public.master_side_rows(p_course, p_calendar) r
           where r.cycle is not null group by r.cycle
          having max(r.end_date) >= (now() at time zone public.institution_tz())::date) c
   where auth.uid() is not null
$$;

do $$
declare v_def text; v_old text; v_new text;
begin
  v_def := pg_get_functiondef('public.prereq_run_backup_add(uuid,jsonb)'::regprocedure);
  if md5(v_def) <> 'ba813a6d90a23ac709902528fdc14b84' then raise exception 'prereq_run_backup_add changed since this migration was written: re-read it first.'; end if;
  v_old := $o$from unnest(v_off) o(d) where o.d between w and w + 6) h where h.hrs > 0$o$;
  v_new := $n$from unnest(v_off) o(d) where o.d between w and w + 6
          and not exists (select 1 from public.academic_breaks ab where o.d between ab.start_date and ab.end_date and (ab.course_id is null or ab.course_id = v_course))) h where h.hrs > 0 /* BACKUP-NO-BREAKS */$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'prereq_run_backup_add: lost-hours query not found once.'; end if;
  execute replace(v_def, v_old, v_new);

  v_def := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
  if md5(v_def) <> 'f6a72fd8214aed7cab742a72701ef496' then raise exception 'batch_lay_classes changed since this migration was written: re-read it first.'; end if;
  v_old := $o$into r_lost from unnest(v_off) o(d) where o.d between r_w and r_w + 6 and o.d >= v_from;$o$;
  v_new := $n$into r_lost from unnest(v_off) o(d) where o.d between r_w and r_w + 6 and o.d >= v_from
        and not exists (select 1 from public.academic_breaks ab where o.d between ab.start_date and ab.end_date and (ab.course_id is null or ab.course_id = v_course)); -- BACKUP-NO-BREAKS$n$;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'batch_lay_classes: lost-hours query not found once.'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
