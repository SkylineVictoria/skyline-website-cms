-- UNITS-PREREQ-TAB (owner 2026-12-12: "Units + PreReq" tab in the LMS master calendars). Read side and the one write behind the tab:
--   * master_units_prereq(course, side, cycle): each Regular unit start of the side (and cycle), its PreReq run by the PREREQ-EXACT-HOURS rule
--     (prereq_run_plan), the runs already made in PreReq batches (with their students and hours), term breaks, public holidays and the
--     checks shown per row (unit start on a holiday or in a break, no room, too late for new students, run across a break, extra hours);
--   * prereq_run_detail(course, side, unit start): the run's classes by day, its weekly times, room and trainer, the days skipped and why,
--     and its students;
--   * master_unit_move_check / master_unit_move(course, side, unit start, new start, mode, notify): Admin / RTO Manager only (batch_admin).
--     Only a Regular unit start moves; the PreReq is never edited by hand: it is laid again by the rule. "this" moves the unit (its start
--     group), "later" also every later unit of the cycle by the same weeks, laid as master_week_relay lays them (Monday to Sunday weeks,
--     term-break weeks skipped, teaching days kept). Blocked: not a Monday, a term break or public holiday, before the previous unit ends,
--     running into the next unit, no room for the PreReq (or its first class has passed), a unit that has started or has attendance or
--     results, a kept PreReq run (with students) that would end on or after the new start. The master rows change; planned batch units and
--     their classes follow through master_follow_apply (unchanged); empty PreReq runs for the moved starts are laid again (prereq_run_ensure);
--     runs with students are kept as they are. One lms_audit row 'master_unit_moved' (before / after); emails to the affected students are
--     queued (notification_deliveries, the branded email_html_wrap) only when asked. Nothing reportable changes: no enrolment, outcome or
--     NAT field is written (AVETMISS register: no impact).
-- rule-policy: technical units-prereq-tab 2026-12-12 owner (UNITS-PREREQ-TAB): the Units + PreReq view and the master unit move; no configurable value.

-- ------------------------------------------------------------------ helpers
create or replace function public.master_side_rows(p_course text, p_side text)
 returns table(id uuid, cycle integer, unit_id text, code text, name text, sort integer, start_date date, end_date date)
 language sql stable security definer set search_path to 'public' as $function$
 select m.id, m.cycle, m.unit_id, u.code, u.name, m.sort, m.start_date, m.end_date from public.course_coe_units m join public.cms_course_units u on u.id = m.unit_id
  where lower(p_side) = 'coe' and m.course_id = p_course and m.start_date is not null and m.end_date is not null
 union all
 select m.id, m.cycle, m.unit_id, u.code, u.name, m.sort, m.start_date, m.end_date from public.course_voe_units m join public.cms_course_units u on u.id = m.unit_id
  where lower(p_side) = 'voe' and m.course_id = p_course and m.start_date is not null and m.end_date is not null;
$function$;

-- the PreReq runs already made in this course's PreReq batches of the side, each with the Regular unit start it serves
create or replace function public.prereq_made_runs(p_course text, p_side text)
 returns table(batch_id uuid, cycle integer, target date, start_date date, end_date date, hours numeric, class_days integer, students integer, used boolean, room_id uuid, trainer_id uuid)
 language sql stable security definer set search_path to 'public' as $function$
 select x.batch_id, x.cycle, public.prereq_run_target(p_course, p_side, x.e), x.s, x.e,
        coalesce((select sum(extract(epoch from (cs.end_time - cs.start_time)) / 3600.0) from public.class_sessions cs join public.intake_batch_units u on u.id = cs.unit_batch_id
                   where u.batch_id = x.batch_id and u.cycle is not distinct from x.cycle and u.status <> 'cancelled' and cs.status <> 'cancelled'), 0),
        coalesce((select count(distinct cs.session_date) from public.class_sessions cs join public.intake_batch_units u on u.id = cs.unit_batch_id
                   where u.batch_id = x.batch_id and u.cycle is not distinct from x.cycle and u.status <> 'cancelled' and cs.status <> 'cancelled'), 0)::int,
        coalesce((select count(distinct a.enrolment_id) from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                   where u.batch_id = x.batch_id and u.cycle is not distinct from x.cycle and u.status <> 'cancelled' and a.allocation_status <> 'released'), 0)::int,
        public.prereq_run_used(x.batch_id, x.cycle), x.room_id, x.trainer_id
   from (select u.batch_id, u.cycle, min(u.start_date) s, max(u.end_date) e, min(b.room_id::text)::uuid room_id, min(b.default_trainer_id::text)::uuid trainer_id
           from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id and b.archived_at is null and b.cohort_type = 'prerequisite'
           join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of))
          where u.status <> 'cancelled' and g.course_id = p_course and lower(g.calendar) = lower(p_side)
          group by u.batch_id, u.cycle) x;
$function$;

-- ------------------------------------------------------------------ the tab
create or replace function public.master_units_prereq(p_course text, p_side text, p_cycle integer default null) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare v_today date := public.course_intake_today(); v_side text := lower(p_side); v_rows jsonb := '[]'::jsonb; g record; r record;
 v_run jsonb; v_s date; v_e date; v_mon date; v_h numeric; v_need numeric; v_days integer; v_units jsonb; v_made jsonb; v_probs jsonb; v_hol record; v_brk text;
 v_from date; v_to date; v_has boolean; v_holmax date; v_free integer; v_freenote text; v_sess jsonb; v_made_all jsonb;
begin
 if not (coalesce(public.cms_is_staff(), false) or public.batch_admin()) then raise exception 'Only staff can open the master calendars.' using errcode = '42501'; end if;
 if v_side not in ('coe', 'voe') then raise exception 'Unknown calendar' using errcode = '22023'; end if;
 select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into v_made_all from public.prereq_made_runs(p_course, v_side) x;
 v_has := exists (select 1 from public.course_prereq_units(p_course)) and exists (select 1 from public.course_prereq_calendars c where c.course_id = p_course and c.calendar = v_side);
 select max(holiday_date) into v_holmax from hr.public_holidays where status = 'confirmed';
 for g in select m.start_date, min(m.cycle) cycle, max(m.end_date) end_date,
                 jsonb_agg(jsonb_build_object('id', m.id, 'unitId', m.unit_id, 'code', m.code, 'name', m.name, 'start', m.start_date, 'end', m.end_date) order by m.sort, m.code) units
            from public.master_side_rows(p_course, v_side) m
           where p_cycle is null or m.cycle = p_cycle
           group by m.start_date order by m.start_date loop
  v_probs := '[]'::jsonb; v_run := null; v_made := '[]'::jsonb; v_free := null; v_freenote := null; v_need := null; v_units := null;
  select h.name, h.status into v_hol from hr.public_holidays h where h.holiday_date = g.start_date and h.status in ('confirmed', 'review') order by (h.status = 'confirmed') desc limit 1;
  if v_hol.name is not null then
   v_probs := v_probs || jsonb_build_object('kind', 'startHoliday', 'level', case when v_hol.status = 'confirmed' then 'red' else 'amber' end,
     'text', 'Starts on ' || v_hol.name || case when v_hol.status = 'confirmed' then '' else ' (to be confirmed)' end);
  end if;
  select b.label into v_brk from public.academic_breaks b where g.start_date between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course) limit 1;
  if v_brk is not null then v_probs := v_probs || jsonb_build_object('kind', 'startBreak', 'level', 'red', 'text', 'Starts in the ' || v_brk); end if;
  if v_has then
   -- the rule once per row (prereq_run_sessions); the units are read from its classes
   select jsonb_agg(to_jsonb(x) order by x.seq) into v_sess from public.prereq_run_sessions(p_course, v_side, g.start_date) x;
   select min((x->>'session_date')::date), max((x->>'session_date')::date), sum((x->>'hours')::numeric), count(distinct x->>'session_date')
     into v_s, v_e, v_h, v_days from jsonb_array_elements(coalesce(v_sess, '[]'::jsonb)) x;
   if v_s is null then
    v_probs := v_probs || jsonb_build_object('kind', 'noRoom', 'level', 'red', 'text', 'No room for the PreReq');
   else
    select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'unitId', p.unit_id, 'hours', p.hours, 'start', p.s, 'end', p.e, 'days', p.days) order by p.q), '[]'::jsonb), sum(p.hours)
      into v_units, v_need
      from (select x->>'unit_id' unit_id, min(x->>'code') code, min((x->>'unit_hours')::numeric) hours, min((x->>'session_date')::date) s, max((x->>'session_date')::date) e,
                   count(distinct x->>'session_date') days, min((x->>'seq')::int) q
              from jsonb_array_elements(v_sess) x group by x->>'unit_id') p;
    v_mon := v_s - (extract(isodow from v_s)::int - 1);
    v_run := jsonb_build_object('start', v_s, 'end', v_e, 'monday', v_mon, 'hours', v_h, 'need', v_need, 'classDays', v_days, 'units', v_units);
    v_free := g.start_date - v_e - 1;
    if exists (select 1 from public.academic_breaks b where b.start_date < g.start_date and b.end_date > v_e and (b.course_id is null or b.course_id = p_course)) then v_freenote := 'term break'; end if;
    if v_s <= v_today and g.start_date > v_today then
     v_probs := v_probs || jsonb_build_object('kind', 'tooLate', 'level', 'amber', 'text', 'Too late for new students (PreReq began ' || to_char(v_s, 'Dy DD Mon') || ')');
    end if;
    select b.label into v_brk from public.academic_breaks b where b.start_date > v_s and b.start_date <= v_e and (b.course_id is null or b.course_id = p_course) limit 1;
    if v_brk is not null then v_probs := v_probs || jsonb_build_object('kind', 'acrossBreak', 'level', 'amber', 'text', 'PreReq runs across the ' || v_brk); end if;
   end if;
   for r in select * from jsonb_to_recordset(v_made_all) as x(batch_id uuid, cycle integer, target date, start_date date, end_date date, hours numeric, class_days integer, students integer, used boolean)
             where x.target = g.start_date order by x.start_date loop
    v_made := v_made || jsonb_build_object('batchId', r.batch_id, 'cycle', r.cycle, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'classDays', r.class_days, 'students', r.students, 'used', r.used);
    if v_need is not null and r.hours > v_need then
     v_probs := v_probs || jsonb_build_object('kind', 'extraHours', 'level', case when r.used then 'amber' else 'red' end,
       'text', round(r.hours - v_need, 1) || ' h extra in a made run (' || round(r.hours, 1) || ' h for ' || round(v_need, 1) || ' h)');
    end if;
   end loop;
  end if;
  v_rows := v_rows || jsonb_build_object('start', g.start_date, 'end', g.end_date, 'cycle', g.cycle, 'units', g.units, 'started', g.start_date <= v_today,
    'run', v_run, 'made', v_made, 'students', (select coalesce(sum((m->>'students')::int), 0) from jsonb_array_elements(v_made) m),
    'freeDays', v_free, 'freeNote', v_freenote, 'problems', v_probs);
 end loop;
 select min(least((x->>'start')::date, coalesce((x->'run'->>'start')::date, (x->>'start')::date))) - 7, max((x->>'end')::date) + 7 into v_from, v_to from jsonb_array_elements(v_rows) x;
 return jsonb_build_object('side', v_side, 'today', v_today, 'hasPrereq', v_has, 'holidaysUntil', v_holmax, 'canMove', public.batch_admin(),
  'cycles', (select coalesce(jsonb_agg(jsonb_build_object('cycle', c.cycle, 'start', c.s, 'end', c.e) order by c.cycle), '[]'::jsonb)
               from (select m.cycle, min(m.start_date) s, max(m.end_date) e from public.master_side_rows(p_course, v_side) m group by m.cycle) c),
  'breaks', (select coalesce(jsonb_agg(jsonb_build_object('label', b.label, 'start', b.start_date, 'end', b.end_date, 'predicted', b.source = 'predicted') order by b.start_date), '[]'::jsonb)
               from public.academic_breaks b where (b.course_id is null or b.course_id = p_course) and b.end_date >= v_from and b.start_date <= v_to),
  'predictedBreaks', exists (select 1 from public.academic_breaks b where (b.course_id is null or b.course_id = p_course) and b.source = 'predicted' and b.end_date >= v_from and b.start_date <= v_to),
  'holidays', (select coalesce(jsonb_agg(jsonb_build_object('date', h.holiday_date, 'name', h.name, 'status', h.status) order by h.holiday_date), '[]'::jsonb)
               from hr.public_holidays h where h.status in ('confirmed', 'review') and h.holiday_date between v_from and v_to),
  'rows', v_rows);
end $function$;

-- ------------------------------------------------------------------ one run in the drawer
create or replace function public.prereq_run_detail(p_course text, p_side text, p_start date) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare v_side text := lower(p_side); v_s date; v_e date; v_week jsonb; v_days jsonb; v_skipped jsonb; v_made record; v_room text; v_trainer text; v_students jsonb := '[]'::jsonb;
begin
 if not (coalesce(public.cms_is_staff(), false) or public.batch_admin()) then raise exception 'Only staff can open the master calendars.' using errcode = '42501'; end if;
 select week into v_week from public.course_prereq_calendars where course_id = p_course and calendar = v_side;
 select coalesce(jsonb_agg(jsonb_build_object('date', x.session_date, 'start', x.start_time, 'end', x.end_time, 'hours', x.hours, 'code', x.code) order by x.seq), '[]'::jsonb),
        min(x.session_date), max(x.session_date)
   into v_days, v_s, v_e from public.prereq_run_sessions(p_course, v_side, p_start) x;
 -- the weekdays of the PreReq week, from the run's Monday to the day before the unit start, that have no class: why
 select coalesce(jsonb_agg(jsonb_build_object('date', d::date,
          'why', coalesce((select h.name from hr.public_holidays h where h.holiday_date = d::date and h.status = 'confirmed' limit 1),
                          (select b.label from public.academic_breaks b where d::date between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course) limit 1),
                          case when d::date > v_e then 'after the hours are done' end)) order by d), '[]'::jsonb)
   into v_skipped
   from generate_series(v_s - (extract(isodow from v_s)::int - 1), p_start - 1, interval '1 day') d
  where v_s is not null
    and exists (select 1 from jsonb_array_elements(coalesce(v_week, '[]'::jsonb)) w where (w->>'weekday') ~ '^[1-7]$' and (w->>'weekday')::int = extract(isodow from d)::int)
    and not exists (select 1 from jsonb_array_elements(v_days) x where (x->>'date')::date = d::date);
 select * into v_made from public.prereq_made_runs(p_course, v_side) x where x.target = p_start order by x.used desc, x.start_date limit 1;
 if v_made.batch_id is not null then
  select name into v_room from public.classrooms where id = v_made.room_id;
  select btrim(first_name || ' ' || last_name) into v_trainer from hr.staff_profiles where id = v_made.trainer_id;
  select coalesce(jsonb_agg(distinct jsonb_build_object('enrolmentId', e.id, 'name', coalesce(s.full_name, 'Student'))), '[]'::jsonb) into v_students
    from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
    join public.intake_enrolments e on e.id = a.enrolment_id left join public.enrollment_students s on s.id = e.student_id
   where u.batch_id = v_made.batch_id and u.cycle is not distinct from v_made.cycle and u.status <> 'cancelled' and a.allocation_status <> 'released';
 else
  select string_agg(distinct c.name, ', ') into v_room from jsonb_array_elements(coalesce(v_week, '[]'::jsonb)) w join public.classrooms c on c.id::text = w->>'roomId';
  select string_agg(distinct btrim(p.first_name || ' ' || p.last_name), ', ') into v_trainer from jsonb_array_elements(coalesce(v_week, '[]'::jsonb)) w join hr.staff_profiles p on p.id::text = w->>'trainerId';
 end if;
 return jsonb_build_object('side', v_side, 'unitStart', p_start, 'start', v_s, 'end', v_e, 'week', coalesce(v_week, '[]'::jsonb),
   'units', (select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'unitId', p.unit_id, 'hours', p.hours, 'start', p.start_date, 'end', p.end_date, 'days', p.class_days) order by p.start_date), '[]'::jsonb)
               from public.prereq_run_plan(p_course, v_side, p_start) p),
   'classes', v_days, 'skipped', v_skipped, 'room', v_room, 'trainer', v_trainer,
   'made', case when v_made.batch_id is null then null else jsonb_build_object('batchId', v_made.batch_id, 'start', v_made.start_date, 'end', v_made.end_date, 'hours', v_made.hours, 'students', v_made.students, 'used', v_made.used) end,
   'students', v_students);
end $function$;

-- ------------------------------------------------------------------ moving a Regular unit start
create or replace function public.master_unit_move_check(p_course text, p_side text, p_start date, p_new date, p_mode text default 'this') returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'hr' as $function$
declare v_side text := lower(p_side); v_today date := public.course_intake_today(); v_cycle integer; v_shift integer; v_old date; v_ns date; v_days integer; v_ne date;
 v_grp_shift integer; r record; v_moved jsonb := '[]'::jsonb; v_groups jsonb := '[]'::jsonb; v_probs jsonb := '[]'::jsonb; v_changes jsonb := '[]'::jsonb;
 v_prev record; v_next record; v_maxnew date; v_maxold date; v_hol text; v_brk text; v_has boolean; v_rs date; v_re date; v_os date; v_oe date; k record;
 v_ids uuid[] := '{}'; v_students integer := 0; v_first_new date; v_first_end date;
begin
 if v_side not in ('coe', 'voe') then raise exception 'Unknown calendar' using errcode = '22023'; end if;
 if coalesce(p_mode, 'this') not in ('this', 'later') then raise exception 'Unknown move' using errcode = '22023'; end if;
 select min(m.cycle) into v_cycle from public.master_side_rows(p_course, v_side) m where m.start_date = p_start;
 if v_cycle is null then raise exception 'No unit starts on % in this calendar.', to_char(p_start, 'Dy DD Mon YYYY') using errcode = 'P0002'; end if;
 if p_new is null then raise exception 'Pick the new start.' using errcode = '22023'; end if;
 v_has := exists (select 1 from public.course_prereq_units(p_course)) and exists (select 1 from public.course_prereq_calendars c where c.course_id = p_course and c.calendar = v_side);
 -- the new layout, as master_week_relay lays it: each start group moves by the running shift, out of term-break weeks, keeping its teaching days
 v_shift := p_new - p_start; v_old := null;
 for r in select m.* from public.master_side_rows(p_course, v_side) m
           where m.start_date = p_start or (coalesce(p_mode, 'this') = 'later' and m.cycle = v_cycle and m.start_date > p_start)
           order by m.start_date, m.sort, m.code loop
  if r.start_date is distinct from v_old then
   if v_old is not null then v_shift := v_grp_shift; end if;
   v_old := r.start_date;
   v_ns := case when r.start_date = p_start then p_new else public.course_week_start(p_course, r.start_date + v_shift) end;
   v_grp_shift := v_shift;
   v_groups := v_groups || jsonb_build_object('old', r.start_date, 'new', v_ns);
  end if;
  select count(*) into v_days from generate_series(r.start_date, r.end_date, interval '1 day') x where not public.course_break_day(p_course, x::date);
  v_ne := public.course_week_end(p_course, v_ns, greatest(v_days, 1));
  v_grp_shift := greatest(v_grp_shift, v_ne - r.end_date);
  v_ids := v_ids || r.id;
  v_moved := v_moved || jsonb_build_object('id', r.id, 'unitId', r.unit_id, 'code', r.code, 'cycle', r.cycle, 'oldStart', r.start_date, 'oldEnd', r.end_date, 'newStart', v_ns, 'newEnd', v_ne);
  if v_ns <> r.start_date or v_ne <> r.end_date then
   v_changes := v_changes || jsonb_build_object('what', r.code, 'from', to_char(r.start_date, 'Dy DD Mon YYYY') || ' – ' || to_char(r.end_date, 'Dy DD Mon YYYY'),
     'to', to_char(v_ns, 'Dy DD Mon YYYY') || ' – ' || to_char(v_ne, 'Dy DD Mon YYYY'));
  end if;
 end loop;
 select max((m->>'newEnd')::date), max((m->>'oldEnd')::date) into v_maxnew, v_maxold from jsonb_array_elements(v_moved) m;
 -- the checks (plain words, as shown in the panel)
 if extract(isodow from p_new) <> 1 then v_probs := v_probs || to_jsonb('A unit starts on a Monday. Pick a Monday.'::text); end if;
 if p_start <= v_today then v_probs := v_probs || to_jsonb('This unit has started; a started unit never moves.'::text);
 elsif p_new <= v_today then v_probs := v_probs || to_jsonb(('The new start must be after today (' || to_char(v_today, 'Dy DD Mon YYYY') || ').')::text); end if;
 select h.name into v_hol from hr.public_holidays h where h.holiday_date = p_new and h.status = 'confirmed' limit 1;
 if v_hol is not null then v_probs := v_probs || to_jsonb((to_char(p_new, 'Dy DD Mon YYYY') || ' is ' || v_hol || '. Pick another Monday.')::text); end if;
 select b.label into v_brk from public.academic_breaks b where p_new between b.start_date and b.end_date and (b.course_id is null or b.course_id = p_course) limit 1;
 if v_brk is not null then v_probs := v_probs || to_jsonb((to_char(p_new, 'Dy DD Mon YYYY') || ' is in the ' || v_brk || '. Pick another Monday.')::text); end if;
 -- a unit with attendance or results never moves
 if exists (select 1 from public.intake_batch_units u join public.lms_attendance_register a on a.unit_batch_id = u.id
             where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids)) and u.status <> 'cancelled')
    or exists (select 1 from public.intake_batch_units u join public.batch_allocations a on a.batch_id = u.id
               join public.student_units su on su.enrolment_id = a.enrolment_id and su.unit_id = u.unit_id
             where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids)) and u.status <> 'cancelled' and su.outcome_code is not null) then
  v_probs := v_probs || to_jsonb('A unit being moved already has attendance or results; it can''t move.'::text);
 end if;
 -- the unit before and the unit after (units that do not move)
 select m.code, m.end_date into v_prev from public.master_side_rows(p_course, v_side) m
  where m.start_date < p_start and not (m.id = any(v_ids)) order by m.start_date desc, m.end_date desc limit 1;
 if v_prev.end_date is not null and p_new <= v_prev.end_date and p_new < p_start then
  v_probs := v_probs || to_jsonb(('It would start before ' || v_prev.code || ' ends (' || to_char(v_prev.end_date, 'Dy DD Mon YYYY') || '). Pick a later Monday.')::text);
 end if;
 select m.code, m.start_date into v_next from public.master_side_rows(p_course, v_side) m
  where m.start_date > p_start and not (m.id = any(v_ids)) order by m.start_date, m.sort limit 1;
 if v_next.start_date is not null and v_maxnew >= v_next.start_date and v_maxnew > v_maxold then
  v_probs := v_probs || to_jsonb(('It would still run when ' || v_next.code || ' starts (' || to_char(v_next.start_date, 'Dy DD Mon YYYY') || ')'
    || case when coalesce(p_mode, 'this') = 'this' then '. Choose "Move this unit and every later unit", or pick an earlier Monday.' else '. Pick an earlier Monday.' end)::text);
 end if;
 -- the PreReq of each moved start, laid by the rule
 if v_has then
  for k in select (g->>'old')::date o, (g->>'new')::date n from jsonb_array_elements(v_groups) g loop
   select min(x.start_date), max(x.end_date) into v_rs, v_re from public.prereq_run_plan(p_course, v_side, k.n) x;
   select min(x.start_date), max(x.end_date) into v_os, v_oe from public.prereq_run_plan(p_course, v_side, k.o) x;
   if v_rs is null then
    v_probs := v_probs || to_jsonb(('There is no room for the PreReq before ' || to_char(k.n, 'Dy DD Mon YYYY') || '.')::text);
   elsif v_rs <= v_today then
    v_probs := v_probs || to_jsonb(('The PreReq for ' || to_char(k.n, 'Dy DD Mon YYYY') || ' would have to start on ' || to_char(v_rs, 'Dy DD Mon YYYY') || ', which has passed.')::text);
   end if;
   if v_rs is distinct from v_os or v_re is distinct from v_oe then
    v_changes := v_changes || jsonb_build_object('what', 'PreReq before ' || to_char(k.o, 'DD Mon'),
      'from', coalesce(to_char(v_os, 'Dy DD Mon') || ' – ' || to_char(v_oe, 'Dy DD Mon YYYY'), 'none'),
      'to', coalesce(to_char(v_rs, 'Dy DD Mon') || ' – ' || to_char(v_re, 'Dy DD Mon YYYY'), 'no room'));
   end if;
   if k.o = p_start then v_first_new := v_rs; v_first_end := v_re; end if;
   -- a run with students is kept as it is: it must still end before the new start
   for r in select * from public.prereq_made_runs(p_course, v_side) x where x.target = k.o and x.used loop
    if r.end_date >= k.n then
     v_probs := v_probs || to_jsonb((r.students || ' student(s) are in the PreReq ending ' || to_char(r.end_date, 'Dy DD Mon YYYY') || ', which is kept as it is: it would not end before the new start.')::text);
    end if;
   end loop;
  end loop;
 end if;
 select count(distinct a.enrolment_id) into v_students from public.intake_batch_units u join public.batch_allocations a on a.batch_id = u.id
  where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids)) and u.status <> 'cancelled' and a.allocation_status in ('active', 'suspended');
 return jsonb_build_object('ok', jsonb_array_length(v_probs) = 0, 'problems', v_probs, 'changes', v_changes, 'units', v_moved, 'groups', v_groups,
   'students', v_students, 'prereqStart', v_first_new, 'prereqEnd', v_first_end, 'cycle', v_cycle, 'mode', coalesce(p_mode, 'this'));
end $function$;

create or replace function public.master_unit_move(p_course text, p_side text, p_start date, p_new date, p_mode text default 'this', p_notify boolean default false) returns jsonb
 language plpgsql security definer set search_path to 'public', 'hr' as $function$
declare v_side text := lower(p_side); v jsonb; m jsonb; g jsonb; r record; v_runs jsonb := '[]'::jsonb; v_res jsonb; v_sent integer := 0; s record; v_subject text; v_body text;
 v_ids uuid[] := '{}'; v_course text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change master calendar dates.' using errcode = '42501'; end if;
 v := public.master_unit_move_check(p_course, v_side, p_start, p_new, p_mode);
 if not (v->>'ok')::boolean then raise exception '%', v->'problems'->>0 using errcode = '23514'; end if;
 if jsonb_array_length(v->'changes') = 0 then return v || jsonb_build_object('moved', 0); end if;
 -- the empty PreReq runs serving a moved start, found before the master changes (their target is read from the old dates)
 for r in select x.*, (gg->>'new')::date new_target from jsonb_array_elements(v->'groups') gg
            join public.prereq_made_runs(p_course, v_side) x on x.target = (gg->>'old')::date and not x.used loop
  v_runs := v_runs || jsonb_build_object('batchId', r.batch_id, 'cycle', r.cycle, 'old', jsonb_build_object('start', r.start_date, 'end', r.end_date), 'newTarget', r.new_target);
 end loop;
 for m in select value from jsonb_array_elements(v->'units') loop
  v_ids := v_ids || (m->>'id')::uuid;
  execute format('update public.%I set start_date = $2, end_date = $3 where id = $1 and (start_date, end_date) is distinct from ($2, $3)', 'course_' || v_side || '_units')
    using (m->>'id')::uuid, (m->>'newStart')::date, (m->>'newEnd')::date;
 end loop;
 -- the empty runs, laid again by the rule for the new start
 for g in select value from jsonb_array_elements(v_runs) loop
  perform public.prereq_run_set_aside((g->>'batchId')::uuid, (g->>'cycle')::int);
  v_res := public.prereq_run_ensure((g->>'batchId')::uuid, (g->>'newTarget')::date);
  v_runs := v_runs || jsonb_build_object('batchId', g->>'batchId', 'new', v_res);
 end loop;
 perform public.lms_audit('master_unit_moved', 'course', p_course, coalesce(p_mode, 'this'),
   jsonb_build_object('side', v_side, 'start', p_start, 'units', (select jsonb_agg(jsonb_build_object('id', u->'id', 'code', u->'code', 'start', u->'oldStart', 'end', u->'oldEnd')) from jsonb_array_elements(v->'units') u)),
   jsonb_build_object('side', v_side, 'start', p_new, 'units', (select jsonb_agg(jsonb_build_object('id', u->'id', 'code', u->'code', 'start', u->'newStart', 'end', u->'newEnd')) from jsonb_array_elements(v->'units') u),
     'prereqRuns', v_runs, 'notify', coalesce(p_notify, false)));
 if coalesce(p_notify, false) then
  select code into v_course from public.cms_courses where id = p_course;
  for s in select distinct on (e.id) e.id enrolment_id, e.tenant_id, ct.email, ct.name
             from public.intake_batch_units u join public.batch_allocations a on a.batch_id = u.id and a.allocation_status in ('active', 'suspended')
             join public.intake_enrolments e on e.id = a.enrolment_id and e.archived_at is null
             cross join lateral public.intake_group_contact('student', e.student_id) ct
            where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids)) and u.status <> 'cancelled' and ct.email is not null loop
   v_subject := left('New class dates: ' || coalesce(v_course, 'your course'), 250);
   v_body := 'Hi ' || coalesce(split_part(s.name, ' ', 1), 'there') || E',\n\nThe dates of your classes have changed:\n'
     || (select string_agg('• ' || (u->>'code') || ': ' || to_char((u->>'newStart')::date, 'Dy DD Mon YYYY') || ' – ' || to_char((u->>'newEnd')::date, 'Dy DD Mon YYYY')
                 || ' (was ' || to_char((u->>'oldStart')::date, 'DD Mon') || ' – ' || to_char((u->>'oldEnd')::date, 'DD Mon YYYY') || ')', E'\n')
           from jsonb_array_elements(v->'units') u where (u->>'newStart') <> (u->>'oldStart') or (u->>'newEnd') <> (u->>'oldEnd'))
     || E'\n\nYour timetable in the Student Portal shows the new dates. Contact us if they do not suit you.';
   insert into public.notification_deliveries(tenant_id, recipient_email, event, template_source, subject, body, html_body, signing)
   values (s.tenant_id, s.email, 'master_unit_moved', 'default', v_subject, v_body, public.email_html_wrap(s.tenant_id, v_subject, v_body), false);
   v_sent := v_sent + 1;
  end loop;
 end if;
 return v || jsonb_build_object('moved', jsonb_array_length(v->'units'), 'prereqRuns', v_runs, 'emails', v_sent);
end $function$;

revoke all on function public.master_side_rows(text, text), public.prereq_made_runs(text, text), public.master_units_prereq(text, text, integer),
  public.prereq_run_detail(text, text, date), public.master_unit_move_check(text, text, date, date, text), public.master_unit_move(text, text, date, date, text, boolean) from public, anon;
grant execute on function public.master_units_prereq(text, text, integer), public.prereq_run_detail(text, text, date),
  public.master_unit_move_check(text, text, date, date, text), public.master_unit_move(text, text, date, date, text, boolean) to authenticated, service_role;
grant execute on function public.master_side_rows(text, text), public.prereq_made_runs(text, text) to service_role;
