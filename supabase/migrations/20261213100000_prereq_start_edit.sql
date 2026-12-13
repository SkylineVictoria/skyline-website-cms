-- PREREQ-START-EDIT (owner 2026-12-13: "allow prereq date to be changed from here by allowing edit date and show day off and vacation days,
-- make it proper view so it's properly shown to admin and he can change"). An Admin / RTO Manager may set the day a PreReq run starts for
-- one Regular unit start (CoE or VoE); the run is then laid forwards from that day by the same rule (the PreReq week, its exact hours,
-- term breaks and public holidays skipped). Without a chosen day the run stays automatic (PREREQ-RIGHT-BEFORE).
--   * prereq_run_starts(course, calendar, unit start): the chosen start, the reason, who / when. Staff read; written only by
--     prereq_run_start_set. A row whose unit start no longer exists in the master calendar is removed (trigger on the master units).
--   * prereq_run_sessions reads it (and a day being tried through lms.prereq_start_try, for prereq_run_start_check only).
--   * prereq_run_start_check(course, side, unit start, day): the run from that day, the automatic run, the checks and a day-by-day
--     calendar (class days with hours and unit, weekends, weekdays without a PreReq class, public holidays, term breaks).
--     Blocked: not after today; not a PreReq class day; a public holiday or a term-break day; ending on or after the unit start (less
--     lms.prereq_buffer_days); ending before the previous unit start (it would serve that one); the run for this start has begun;
--     students are already in a PreReq run made for this start (kept as it is).
--   * prereq_run_start_set(course, side, unit start, day or null = automatic, reason): Admin / RTO Manager only (batch_admin), reason
--     required, the same checks; empty PreReq runs made for this start are laid again (prereq_run_set_aside + prereq_run_ensure); one
--     lms_audit row 'prereq_run_start_set' (before / after).
-- Nothing reportable changes: no enrolment, outcome or NAT field is written (AVETMISS register: no impact; the run's batch unit dates are
-- the ones prereq_run_ensure already lays).
-- rule-policy: technical prereq-start-edit 2026-12-13 owner (PREREQ-START-EDIT): the chosen PreReq start per unit start; no configurable value.

create table public.prereq_run_starts (
  course_id text not null references public.cms_courses(id) on delete cascade,
  calendar text not null check (calendar in ('coe', 'voe')),
  unit_start date not null,
  run_start date not null check (run_start < unit_start),
  reason text not null check (length(btrim(reason)) >= 3),
  set_by uuid,
  set_at timestamptz not null default now(),
  primary key (course_id, calendar, unit_start)
);
comment on table public.prereq_run_starts is 'PREREQ-START-EDIT: the day an Admin chose for the PreReq run before a Regular unit start (else the run is automatic).';
alter table public.prereq_run_starts enable row level security;
create policy prereq_run_starts_staff_read on public.prereq_run_starts for select to authenticated using (coalesce(public.cms_is_staff(), false));
revoke all on public.prereq_run_starts from anon;
revoke insert, update, delete on public.prereq_run_starts from authenticated;
select public.admin_view_attach('public.prereq_run_starts');

-- a chosen start goes when its unit start leaves the master calendar (moved or removed)
create or replace function public.prereq_run_starts_follow() returns trigger
 language plpgsql security definer set search_path to 'public' as $function$
declare v_side text := case when tg_table_name = 'course_coe_units' then 'coe' else 'voe' end;
begin
 if tg_op = 'UPDATE' and new.start_date = old.start_date and new.course_id = old.course_id then return null; end if;
 delete from public.prereq_run_starts s where s.course_id = old.course_id and s.calendar = v_side and s.unit_start = old.start_date
   and not exists (select 1 from public.master_side_rows(old.course_id, v_side) m where m.start_date = old.start_date);
 return null;
end $function$;
create trigger prereq_run_starts_follow after update or delete on public.course_coe_units for each row execute function public.prereq_run_starts_follow();
create trigger prereq_run_starts_follow after update or delete on public.course_voe_units for each row execute function public.prereq_run_starts_follow();
revoke all on function public.prereq_run_starts_follow() from public, anon, authenticated;

-- ------------------------------------------------------------------ the rule reads the chosen start
create or replace function public.prereq_run_sessions(p_course text, p_calendar text, p_before date, p_from date default null)
 returns table(seq integer, session_date date, start_time time, end_time time, hours numeric, session_type text, sort integer, unit_id text, code text, unit_hours numeric)
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
#variable_conflict use_column
declare v_plan jsonb; v_week jsonb; v_units jsonb; v_need numeric := 0; d date; v_last date; v_acc numeric; v_first date; v_mon date; k integer;
 w record; u integer := 0; v_unit_acc numeric := 0; v_cum numeric := 0; v_n integer := 0; v_total numeric; v_h numeric;
 v_dayp numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_dayh numeric[] := array[0, 0, 0, 0, 0, 0, 0]::numeric[]; v_off date[]; v_lo date; v_hi date; v_anchor date;
 v_batch uuid := nullif(current_setting('lms.prereq_week_batch', true), '')::uuid; v_own boolean := false; v_in numeric := 0;
 v_try text := coalesce(current_setting('lms.prereq_start_try', true), ''); v_set date; v_auto boolean := false;
begin
 if p_before is null and p_from is null then return; end if;
 -- WEEKLY-HOURS-ONLY: the plan (the run's dates) from the PreReq hours a week; the classes from the PreReq batch's own week when laying it
 v_plan := public.prereq_week_json(p_course, p_calendar, null);
 if v_plan is null then return; end if;
 if v_batch is not null and exists (select 1 from public.batch_week_times t where t.batch_id = v_batch) then
  v_week := public.prereq_week_json(p_course, p_calendar, v_batch); v_own := true;
 else
  v_week := v_plan;
 end if;
 for w in select (x->>'weekday')::int wd, extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
            from jsonb_array_elements(v_plan) x where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time loop
  v_dayp[w.wd] := v_dayp[w.wd] + w.h;
 end loop;
 for w in select (x->>'weekday')::int wd, extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
            from jsonb_array_elements(v_week) x where (x->>'weekday') ~ '^[1-7]$' and (x->>'end')::time > (x->>'start')::time loop
  v_dayh[w.wd] := v_dayh[w.wd] + w.h;
 end loop;
 select sum(x) into v_total from unnest(v_dayp) x;
 if coalesce(v_total, 0) <= 0 or coalesce((select sum(x) from unnest(v_dayh) x), 0) <= 0 then return; end if;
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): a unit's hours are its SLIT hours, else nominal hours (a unit with neither counts its weeks of the PreReq hours a week); no configurable value.
 select coalesce(jsonb_agg(jsonb_build_object('sort', p.sort, 'unitId', p.unit_id, 'code', cu.code,
          'hours', greatest(coalesce(cu.slit_hours, cu.nominal_hours, p.weeks * v_total), 0.5))
          order by array_position((select pc.unit_order from public.course_prereq_calendars pc where pc.course_id = p_course and pc.calendar = lower(p_calendar)), p.unit_id), p.sort nulls last, p.code), '[]'::jsonb)
   into v_units from public.course_prereq_units(p_course) p join public.cms_course_units cu on cu.id = p.unit_id;
 if jsonb_array_length(v_units) = 0 then return; end if;
 select sum((x->>'hours')::numeric) into v_need from jsonb_array_elements(v_units) x;
 -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the window (about four years each way) only bounds the read; no configurable value.
 v_anchor := coalesce(p_from, p_before); v_lo := v_anchor - 1500; v_hi := v_anchor + 1500;
 v_off := public.course_off_days(p_course, v_lo, v_hi);
 if p_from is not null then
  v_mon := public.week_monday_on_or_after(p_from);
 else
  -- backwards from the last allowed day on the plan's week: the run starts on the earliest class day needed (PREREQ-RIGHT-BEFORE: no Monday
  -- snap, so the run ends on the last teaching day before the unit start)
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): the gap before the unit start is the rule lms.prereq_buffer_days; no configurable value here.
  v_last := p_before - 1 - greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
  -- PREREQ-START-EDIT: the start an Admin chose for this unit start (prereq_run_starts), or the one being tried by prereq_run_start_check
  -- ('<unit start>=<date>' or '<unit start>=auto' in lms.prereq_start_try, for that unit start only)
  if v_try like p_before::text || '=%' then
   v_auto := split_part(v_try, '=', 2) = 'auto';
   if not v_auto then v_set := nullif(split_part(v_try, '=', 2), '')::date; end if;
  end if;
  if v_set is null and not v_auto then
   select s.run_start into v_set from public.prereq_run_starts s where s.course_id = p_course and s.calendar = lower(p_calendar) and s.unit_start = p_before;
  end if;
  if v_set is not null then
   v_mon := v_set;
  else
   d := v_last; v_acc := 0; k := 0;
   while v_acc < v_need and d >= v_lo loop
    if v_dayp[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then v_acc := v_acc + v_dayp[extract(isodow from d)::int]; v_first := d; end if;
    d := d - 1;
   end loop;
   if v_acc < v_need then return; end if;
   -- rule-policy: technical prereq-right-before 2026-12-13 owner (PREREQ-RIGHT-BEFORE): the run starts on its first needed class day; no configurable value.
   v_mon := v_first;
  end if;
 end if;
 -- forwards from the Monday: each class of the week in order until the hours are reached (the last class trimmed to the hours); units back
 -- to back, a unit's extra time counted towards the next one
 d := v_mon;
 while v_cum < v_need - 0.0001 and d <= v_hi loop
  if v_dayh[extract(isodow from d)::int] > 0 and not (d = any(v_off)) then
   for w in select (x->>'start')::time s, (x->>'end')::time e, coalesce(nullif(x->>'type', ''), 'theory') t,
                   extract(epoch from ((x->>'end')::time - (x->>'start')::time)) / 3600.0 h
              from jsonb_array_elements(v_week) x
             where (x->>'weekday') ~ '^[1-7]$' and (x->>'weekday')::int = extract(isodow from d)::int and (x->>'end')::time > (x->>'start')::time
             order by (x->>'start')::time loop
    exit when v_cum >= v_need - 0.0001;
    v_h := least(w.h, v_need - v_cum);
    v_n := v_n + 1; v_cum := v_cum + v_h; v_unit_acc := v_unit_acc + v_h;
    seq := v_n; session_date := d; start_time := w.s; end_time := (w.s + make_interval(mins => round(v_h * 60)::integer))::time; hours := v_h; session_type := w.t;
    sort := (v_units->u->>'sort')::int; unit_id := v_units->u->>'unitId'; code := v_units->u->>'code'; unit_hours := (v_units->u->>'hours')::numeric;
    return next;
    if v_last is null or d <= v_last then v_in := v_in + v_h; end if;
    while v_unit_acc >= (v_units->u->>'hours')::numeric - 0.0001 and u < jsonb_array_length(v_units) - 1 loop
     v_unit_acc := v_unit_acc - (v_units->u->>'hours')::numeric; u := u + 1;
    end loop;
   end loop;
  end if;
  d := d + 1;
 end loop;
 -- the batch's own week must reach the hours before the unit start, like the plan
 if v_own and p_before is not null and v_in < v_need - 0.0001 then
  raise exception 'The PreReq batch''s class times do not fit its % hours before % (% hours short): change the batch''s week.',
   trim_scale(v_need), to_char(p_before, 'Dy DD Mon YYYY'), trim_scale(round(v_need - v_in, 1)) using errcode = '23514';
 end if;
end $function$;

-- ------------------------------------------------------------------ the check and the calendar
create or replace function public.prereq_run_start_check(p_course text, p_side text, p_unit_start date, p_new date) returns jsonb
 language plpgsql volatile security definer set search_path to 'public', 'hr' as $function$
declare v_side text := lower(p_side); v_today date := public.course_intake_today(); v_buf integer; v_last date; v_prev date; v_probs jsonb := '[]'::jsonb;
 v_auto jsonb; v_run jsonb; v_sess jsonb; v_cur public.prereq_run_starts; v_plan jsonb; v_wd integer[]; v_hol text; v_brk text; v_from date; v_to date; v_days jsonb; r record;
begin
 if not (coalesce(public.cms_is_staff(), false) or public.batch_admin()) then raise exception 'Only staff can open the master calendars.' using errcode = '42501'; end if;
 if v_side not in ('coe', 'voe') then raise exception 'Unknown calendar' using errcode = '22023'; end if;
 if not exists (select 1 from public.master_side_rows(p_course, v_side) m where m.start_date = p_unit_start) then
  raise exception 'No unit starts on % in this calendar.', to_char(p_unit_start, 'Dy DD Mon YYYY') using errcode = 'P0002';
 end if;
 v_buf := greatest(0, coalesce(public.rule_num('lms.prereq_buffer_days', 0), 0))::int;
 v_last := p_unit_start - 1 - v_buf;
 select max(m.start_date) into v_prev from public.master_side_rows(p_course, v_side) m where m.start_date < p_unit_start;
 select * into v_cur from public.prereq_run_starts s where s.course_id = p_course and s.calendar = v_side and s.unit_start = p_unit_start;
 v_plan := public.prereq_week_json(p_course, v_side, null);
 select coalesce(array_agg(distinct (x->>'weekday')::int), '{}') into v_wd from jsonb_array_elements(coalesce(v_plan, '[]'::jsonb)) x where (x->>'weekday') ~ '^[1-7]$';
 -- the automatic run (no chosen day)
 perform set_config('lms.prereq_start_try', p_unit_start::text || '=auto', true);
 select jsonb_build_object('start', min(x.session_date), 'end', max(x.session_date), 'hours', sum(x.hours), 'classDays', count(distinct x.session_date))
   into v_auto from public.prereq_run_sessions(p_course, v_side, p_unit_start, null) x;
 -- the run from the day tried (else the automatic one)
 perform set_config('lms.prereq_start_try', p_unit_start::text || '=' || coalesce(p_new::text, 'auto'), true);
 select coalesce(jsonb_agg(jsonb_build_object('date', x.session_date, 'start', x.start_time, 'end', x.end_time, 'hours', x.hours, 'code', x.code) order by x.seq), '[]'::jsonb)
   into v_sess from public.prereq_run_sessions(p_course, v_side, p_unit_start, null) x;
 perform set_config('lms.prereq_start_try', '', true);
 select jsonb_build_object('start', min((x->>'date')::date), 'end', max((x->>'date')::date), 'hours', coalesce(sum((x->>'hours')::numeric), 0), 'classDays', count(distinct x->>'date'))
   into v_run from jsonb_array_elements(v_sess) x;
 -- the checks (plain words, as shown in the drawer)
 if p_new is not null then
  select h.name into v_hol from hr.public_holidays h where h.holiday_date = p_new and h.status = 'confirmed' limit 1;
  select b.label into v_brk from public.academic_breaks b where p_new between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course) limit 1;
  if p_new <= v_today then v_probs := v_probs || to_jsonb(('Pick a day after today (' || to_char(v_today, 'Dy DD Mon YYYY') || ').')::text); end if;
  if not (extract(isodow from p_new)::int = any(v_wd)) then
   v_probs := v_probs || to_jsonb((to_char(p_new, 'Dy DD Mon') || ' has no PreReq class: pick a class day.')::text);
  elsif v_hol is not null then
   v_probs := v_probs || to_jsonb((to_char(p_new, 'Dy DD Mon') || ' is ' || v_hol || ' (public holiday): pick another day.')::text);
  elsif v_brk is not null then
   v_probs := v_probs || to_jsonb((to_char(p_new, 'Dy DD Mon') || ' is in the ' || v_brk || ': pick another day.')::text);
  end if;
 end if;
 if v_run->>'start' is null then
  v_probs := v_probs || to_jsonb('No room for the PreReq from this day.'::text);
 else
  if (v_run->>'end')::date > v_last then
   v_probs := v_probs || to_jsonb(('The PreReq would end on ' || to_char((v_run->>'end')::date, 'Dy DD Mon YYYY') || ', not before the unit start (' || to_char(p_unit_start, 'Dy DD Mon YYYY')
     || '): start it on ' || coalesce(to_char((v_auto->>'start')::date, 'Dy DD Mon YYYY'), 'an earlier day') || ' or earlier.')::text);
  end if;
  if v_prev is not null and (v_run->>'end')::date < v_prev then
   v_probs := v_probs || to_jsonb(('The PreReq would end before the previous unit start (' || to_char(v_prev, 'Dy DD Mon YYYY') || '), so it would serve that start: pick a later day.')::text);
  end if;
 end if;
 if p_new is distinct from v_cur.run_start then
  if coalesce((v_auto->>'start')::date, p_unit_start) <= v_today or coalesce(v_cur.run_start, p_unit_start) <= v_today then
   v_probs := v_probs || to_jsonb('The PreReq for this unit start has begun: its dates are kept.'::text);
  end if;
  for r in select * from public.prereq_made_runs(p_course, v_side) x where x.target = p_unit_start and x.used loop
   v_probs := v_probs || to_jsonb((r.students || ' student(s) are in the PreReq made for this start (' || to_char(r.start_date, 'Dy DD Mon') || ' – ' || to_char(r.end_date, 'Dy DD Mon YYYY') || '): it is kept as it is.')::text);
  end loop;
 end if;
 -- the calendar: from the earliest of the runs (and the day tried) to the unit start's week
 v_from := least(coalesce((v_run->>'start')::date, p_unit_start), coalesce((v_auto->>'start')::date, p_unit_start), coalesce(p_new, p_unit_start), coalesce(v_prev, p_unit_start)) ;
 v_from := v_from - (extract(isodow from v_from)::int - 1);
 v_to := p_unit_start + (7 - extract(isodow from p_unit_start)::int);
 if v_to - v_from > 400 then v_from := v_to - 400; v_from := v_from - (extract(isodow from v_from)::int - 1); end if;
 select coalesce(jsonb_agg(jsonb_build_object('date', d::date,
          'classDay', extract(isodow from d)::int = any(v_wd),
          'hours', (select sum((x->>'hours')::numeric) from jsonb_array_elements(v_sess) x where (x->>'date')::date = d::date),
          'codes', (select string_agg(distinct x->>'code', ', ') from jsonb_array_elements(v_sess) x where (x->>'date')::date = d::date),
          'auto', d::date between coalesce((v_auto->>'start')::date, p_unit_start) and coalesce((v_auto->>'end')::date, p_unit_start - 1),
          'holiday', (select h.name from hr.public_holidays h where h.holiday_date = d::date and h.status = 'confirmed' limit 1),
          'break', (select b.label from public.academic_breaks b where d::date between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course) limit 1),
          'unitStart', d::date = p_unit_start, 'prevStart', d::date = v_prev, 'past', d::date <= v_today) order by d), '[]'::jsonb)
   into v_days from generate_series(v_from, v_to, interval '1 day') d;
 return jsonb_build_object('ok', jsonb_array_length(v_probs) = 0, 'problems', v_probs, 'side', v_side, 'unitStart', p_unit_start, 'previousStart', v_prev,
   'lastDay', v_last, 'today', v_today, 'tried', p_new, 'run', v_run, 'sessions', v_sess, 'auto', v_auto,
   'chosen', case when v_cur.course_id is null then null else jsonb_build_object('start', v_cur.run_start, 'reason', v_cur.reason, 'at', v_cur.set_at,
     'by', (select coalesce(u.name, u.email) from public.cms_users u where u.auth_user_id = v_cur.set_by limit 1)) end,
   'canChange', public.batch_admin(), 'days', v_days);
end $function$;

-- ------------------------------------------------------------------ the change
create or replace function public.prereq_run_start_set(p_course text, p_side text, p_unit_start date, p_new date, p_reason text) returns jsonb
 language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare v_side text := lower(p_side); v jsonb; v_cur public.prereq_run_starts; v_new date; r record; v_runs jsonb := '[]'::jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change PreReq dates.' using errcode = '42501'; end if;
 if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason for the change.' using errcode = '23514'; end if;
 select * into v_cur from public.prereq_run_starts s where s.course_id = p_course and s.calendar = v_side and s.unit_start = p_unit_start;
 v := public.prereq_run_start_check(p_course, v_side, p_unit_start, p_new);
 -- the automatic day itself is "automatic"
 v_new := case when p_new = (v->'auto'->>'start')::date then null else p_new end;
 if v_new is not distinct from v_cur.run_start then return v || jsonb_build_object('saved', false); end if;
 if not (v->>'ok')::boolean then raise exception '%', v->'problems'->>0 using errcode = '23514'; end if;
 if v_new is null then
  delete from public.prereq_run_starts s where s.course_id = p_course and s.calendar = v_side and s.unit_start = p_unit_start;
 else
  insert into public.prereq_run_starts(course_id, calendar, unit_start, run_start, reason, set_by, set_at)
  values (p_course, v_side, p_unit_start, v_new, btrim(p_reason), auth.uid(), now())
  on conflict (course_id, calendar, unit_start) do update set run_start = excluded.run_start, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at;
 end if;
 -- the empty runs made for this start, laid again from the new day
 for r in select x.* from public.prereq_made_runs(p_course, v_side) x where x.target = p_unit_start and not x.used loop
  perform public.prereq_run_set_aside(r.batch_id, r.cycle);
  v_runs := v_runs || jsonb_build_object('batchId', r.batch_id, 'old', jsonb_build_object('start', r.start_date, 'end', r.end_date), 'new', public.prereq_run_ensure(r.batch_id, p_unit_start));
 end loop;
 perform public.lms_audit('prereq_run_start_set', 'course', p_course, btrim(p_reason),
   jsonb_build_object('side', v_side, 'unitStart', p_unit_start, 'chosen', v_cur.run_start),
   jsonb_build_object('side', v_side, 'unitStart', p_unit_start, 'chosen', v_new, 'run', v->'run', 'remade', v_runs));
 return v || jsonb_build_object('saved', true, 'chosenStart', v_new, 'remade', v_runs);
end $function$;

revoke all on function public.prereq_run_start_check(text, text, date, date), public.prereq_run_start_set(text, text, date, date, text) from public, anon;
grant execute on function public.prereq_run_start_check(text, text, date, date), public.prereq_run_start_set(text, text, date, date, text) to authenticated, service_role;
