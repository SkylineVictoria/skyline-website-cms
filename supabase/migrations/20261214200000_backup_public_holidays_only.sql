-- rule-policy: technical backup-public-holidays-only LMS backup hours replace classes lost to public holidays. The master calendar continues to block term-break dates.
create function public.course_backup_holidays(p_course text, p_from date, p_to date)
returns date[] language sql stable security definer set search_path to 'public' as $$
  select array(
    select d
    from unnest(public.course_off_days(p_course, p_from, p_to)) as off(d)
    where not public.course_break_day(p_course, d)
    order by d
  );
$$;
revoke all on function public.course_backup_holidays(text, date, date) from public, anon, authenticated;

create function pg_temp.backup_holiday_patch(p_definition text, p_old text, p_new text)
returns text language plpgsql as $$
begin
  -- rule-policy: technical backup-public-holidays-only Reject a migration when an expected patch anchor changes.
  if length(p_definition) - length(replace(p_definition, p_old, '')) <> length(p_old) then
    raise exception 'Backup public holidays migration: expected one match for %', p_old;
  end if;
  return replace(p_definition, p_old, p_new);
end $$;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.prereq_run_backup_add(uuid,jsonb)'::regprocedure);
  d := pg_temp.backup_holiday_patch(d,
    'from unnest(v_off) o(d) where o.d between w and w + 6',
    'from unnest(public.course_backup_holidays(v_course, w, w + 6)) o(d)');
  execute d;

  d := pg_get_functiondef('public.batch_lay_classes(uuid,date,boolean)'::regprocedure);
  d := pg_temp.backup_holiday_patch(d,
    'from unnest(v_off) o(d) where o.d between r_w and r_w + 6 and o.d >= v_from',
    'from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from), least(r_w + 6, v_max))) o(d)');
  d := pg_temp.backup_holiday_patch(d, -- rule-policy: technical backup-public-holidays-only Use eligible holiday dates when recording an audit tag.
    'from unnest(v_off) o(d) where o.d between r_w and r_w + 6 and extract(isodow from o.d)::integer = any(r_wd)',
    'from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from), least(r_w + 6, v_max))) o(d) where extract(isodow from o.d)::integer = any(r_wd)');
  execute d;

  -- rule-policy: technical backup-public-holidays-only Placement returns holiday losses separately from all closed dates.
  d := pg_get_functiondef('public.placement_hours_check(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb,jsonb)'::regprocedure);
  -- rule-policy: technical backup-public-holidays-only PreReq trials distinguish eligible holidays from closed dates.
  d := pg_temp.backup_holiday_patch(d,
    $old$'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, v_mon, v_sun), '{}'::date[]))$old$,
    $new$'offDays', to_jsonb(public.course_off_days(g.course_id, v_mon, v_sun)),
            'holidayDays', to_jsonb(public.course_backup_holidays(g.course_id, v_mon, v_sun))$new$);
  -- rule-policy: technical backup-public-holidays-only Regular trials distinguish eligible holidays from closed dates.
  d := pg_temp.backup_holiday_patch(d,
    $old$'offDays', to_jsonb(coalesce(public.course_off_days(g.course_id, to_date(m[3], 'DD Mon YYYY'), to_date(m[4], 'DD Mon YYYY')), '{}'::date[]))$old$,
    $new$'offDays', to_jsonb(public.course_off_days(g.course_id, to_date(m[3], 'DD Mon YYYY'), to_date(m[4], 'DD Mon YYYY'))),
             'holidayDays', to_jsonb(public.course_backup_holidays(g.course_id, to_date(m[3], 'DD Mon YYYY'), to_date(m[4], 'DD Mon YYYY')))$new$);
  execute d;

  -- rule-policy: technical backup-public-holidays-only The PreReq warning lists the same holidays as the backup step.
  d := pg_get_functiondef('public.prereq_run_short_weeks(text,text,date)'::regprocedure);
  d := pg_temp.backup_holiday_patch(d,
    'public.course_off_days(p_course, (select mon from e), (select sun from e))',
    'public.course_backup_holidays(p_course, (select mon from e), (select sun from e))');
  execute d;

  -- rule-policy: technical backup-public-holidays-only Cycles return holiday losses and closed dates for the preview.
  d := pg_get_functiondef('public.backup_cycle_weeks(text,text)'::regprocedure);
  -- rule-policy: technical backup-public-holidays-only The cycle preview uses both date sets to suggest valid slots.
  d := pg_temp.backup_holiday_patch(d,
    $old$'offDays', to_jsonb(coalesce(public.course_off_days(p_course, c.s, c.e), '{}'::date[]))$old$,
    $new$'offDays', to_jsonb(public.course_off_days(p_course, c.s, c.e)),
           'holidayDays', to_jsonb(public.course_backup_holidays(p_course, c.s, c.e))$new$);
  execute d;
end $$;
