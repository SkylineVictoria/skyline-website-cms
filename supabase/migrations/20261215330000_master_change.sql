-- MASTER-CHANGE (owner 2026-12-16, item 10): a master date change moves every future class of every Regular batch
-- following the master and its PreReq runs, for every student in those batches; past classes never change.
-- * master_unit_move_check: a PreReq run with students now moves with its start (refused only when it has started and
--   would still run at the new start); a unit inside a reported AVETMISS period (avetmiss_report_locks submitted / locked)
--   is refused with the period; the room / trainer clashes the move would make are listed and block the save.
-- * master_unit_move: the PreReq runs are brought in step by prereq_master_sync (students of a moved run go to the run
--   before their unit), then student_timeline_sync for every student of the moved batches and the side's PreReq batch
--   (course start / end; the letter, payment plan and assessments follow those dates).
-- * course_coe_units / course_voe_units: a date change touching a reported AVETMISS period is refused (23514) on every path.
-- rule-policy: technical master-change 2026-12-16 owner (MASTER-CHANGE): past classes and reported periods never change; no configurable value.

create or replace function public.master_rows_reported_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_lock record;
begin
 if (new.start_date, new.end_date) is not distinct from (old.start_date, old.end_date) then return new; end if;
 select l.period_from, l.period_to into v_lock from public.avetmiss_report_locks l
  where l.status in ('submitted', 'locked')
    and l.period_from <= greatest(old.end_date, new.end_date, old.start_date, new.start_date)
    and l.period_to >= least(old.start_date, new.start_date)
  order by l.period_from limit 1;
 if v_lock.period_from is not null then
  raise exception 'This unit falls in the reported AVETMISS period % – %. Dates inside a reported period never change.',
    to_char(v_lock.period_from, 'DD Mon YYYY'), to_char(v_lock.period_to, 'DD Mon YYYY') using errcode = '23514';
 end if;
 return new;
end $function$;
revoke all on function public.master_rows_reported_guard() from public, anon, authenticated;
drop trigger if exists a0_master_rows_reported on public.course_coe_units;
create trigger a0_master_rows_reported before update of start_date, end_date on public.course_coe_units for each row execute function public.master_rows_reported_guard();
drop trigger if exists a0_master_rows_reported on public.course_voe_units;
create trigger a0_master_rows_reported before update of start_date, end_date on public.course_voe_units for each row execute function public.master_rows_reported_guard();

CREATE OR REPLACE FUNCTION public.master_unit_move_check(p_course text, p_side text, p_start date, p_new date, p_mode text DEFAULT 'this'::text, p_new_end date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_side text := lower(p_side); v_today date := public.course_intake_today(); v_cycle integer; v_shift integer; v_old date; v_ns date; v_days integer; v_ne date;
 v_grp_shift integer; r record; v_moved jsonb := '[]'::jsonb; v_groups jsonb := '[]'::jsonb; v_probs jsonb := '[]'::jsonb; v_changes jsonb := '[]'::jsonb;
 v_prev record; v_next record; v_maxnew date; v_maxold date; v_hol text; v_brk text; v_has boolean; v_rs date; v_re date; v_os date; v_oe date; k record;
 v_ids uuid[] := '{}'; v_students integer := 0; v_first_new date; v_first_end date;
 v_pre uuid; v_clash jsonb := '[]'; v_lock record; v_ubs uuid[] := '{}';
begin
 if v_side not in ('coe', 'voe') then raise exception 'Unknown calendar' using errcode = '22023'; end if;
 if coalesce(p_mode, 'this') not in ('this', 'later') then raise exception 'Unknown move' using errcode = '22023'; end if;
 select min(m.cycle) into v_cycle from public.master_side_rows(p_course, v_side) m where m.start_date = p_start;
 if v_cycle is null then raise exception 'No unit starts on % in this calendar.', to_char(p_start, 'Dy DD Mon YYYY') using errcode = 'P0002'; end if;
 if p_new is null then raise exception 'Pick the new start.' using errcode = '22023'; end if;
 v_pre := public.prereq_side_batch(p_course, v_side);
 v_has := v_pre is not null and exists (select 1 from public.course_prereq_units(p_course)) and exists (select 1 from public.course_prereq_calendars c where c.course_id = p_course and c.calendar = v_side);
 -- the new layout, as master_week_relay lays it: each start group moves by the running shift, out of term-break weeks, keeping its teaching days
 v_shift := p_new - p_start; v_old := null;
 for r in select m.* from public.master_side_rows(p_course, v_side) m
           where m.start_date = p_start or (coalesce(p_mode, 'this') = 'later' and m.start_date > p_start)
           order by m.start_date, m.sort, m.code loop
  if r.start_date is distinct from v_old then
   if v_old is not null then v_shift := v_grp_shift; end if;
   v_old := r.start_date;
   v_ns := case when r.start_date = p_start then p_new else public.course_week_start(p_course, greatest(r.start_date + (p_new - p_start), coalesce((select max((x->>'newEnd')::date) + 1 from jsonb_array_elements(v_moved) x where (x->>'oldEnd')::date < r.start_date), r.start_date + (p_new - p_start)))) end;
   v_grp_shift := v_shift;
   v_groups := v_groups || jsonb_build_object('old', r.start_date, 'new', v_ns);
  end if;
  v_ne := public.master_row_end(v_side, r.id, v_ns); -- WEEKLY-HOURS-ONLY
  -- MASTER-UNIT-END: the edited unit ends on the chosen day, never before its hours are covered
  if p_new_end is not null and r.start_date = p_start then
   if p_new_end < v_ne then v_probs := v_probs || to_jsonb((r.code || ' needs its hours: it cannot end before ' || to_char(v_ne, 'Dy DD Mon YYYY') || '.')::text);
   else v_ne := p_new_end; end if;
  end if;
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
   elsif v_rs <= v_today and k.n <> k.o then
    v_probs := v_probs || to_jsonb(('The PreReq for ' || to_char(k.n, 'Dy DD Mon YYYY') || ' would have to start on ' || to_char(v_rs, 'Dy DD Mon YYYY') || ', which has passed.')::text);
   end if;
   if v_rs is distinct from v_os or v_re is distinct from v_oe then
    v_changes := v_changes || jsonb_build_object('what', 'PreReq before ' || to_char(k.o, 'DD Mon'),
      'from', coalesce(to_char(v_os, 'Dy DD Mon') || ' – ' || to_char(v_oe, 'Dy DD Mon YYYY'), 'none'),
      'to', coalesce(to_char(v_rs, 'Dy DD Mon') || ' – ' || to_char(v_re, 'Dy DD Mon YYYY'), 'no room'));
   end if;
   if k.o = p_start then v_first_new := v_rs; v_first_end := v_re; end if;
   -- MASTER-CHANGE: a run with students moves with the start (prereq_master_sync); only a run that has started stays as it is
   for r in select * from public.prereq_master_runs(v_pre) x where x.before = k.o and x.students > 0 loop
    if r.start_date <= v_today then
     if r.end_date >= k.n then
      v_probs := v_probs || to_jsonb((r.students || ' student(s) are in the PreReq that started on ' || to_char(r.start_date, 'Dy DD Mon YYYY') || '; it ends '
        || to_char(r.end_date, 'Dy DD Mon YYYY') || ', after the new start. A class that has started never moves: pick a Monday after it ends.')::text);
     end if;
    elsif k.n <> k.o then
     v_changes := v_changes || jsonb_build_object('what', 'PreReq students before ' || to_char(k.o, 'DD Mon'), 'from', r.students || ' student(s) in ' || to_char(r.start_date, 'Dy DD Mon') || ' – ' || to_char(r.end_date, 'Dy DD Mon YYYY'),
       'to', 'the PreReq before ' || to_char(k.n, 'Dy DD Mon YYYY'));
    end if;
   end loop;
  end loop;
 end if;

 -- MASTER-CHANGE: nothing inside a reported AVETMISS period changes
 for r in select m from jsonb_array_elements(v_moved) m where (m->>'newStart') <> (m->>'oldStart') or (m->>'newEnd') <> (m->>'oldEnd') loop
  select l.period_from, l.period_to into v_lock from public.avetmiss_report_locks l
   where l.status in ('submitted', 'locked') and l.period_from <= greatest((r.m->>'oldEnd')::date, (r.m->>'newEnd')::date)
     and l.period_to >= least((r.m->>'oldStart')::date, (r.m->>'newStart')::date) order by l.period_from limit 1;
  if v_lock.period_from is not null then
   v_probs := v_probs || to_jsonb(((r.m->>'code') || ' falls in the reported AVETMISS period ' || to_char(v_lock.period_from, 'DD Mon YYYY') || ' – ' || to_char(v_lock.period_to, 'DD Mon YYYY')
     || '. Dates inside a reported period never change.')::text);
  end if;
 end loop;
 -- MASTER-CHANGE: the room and trainer clashes the move would make (future classes of every batch following this master, moved by their unit's shift)
 select coalesce(array_agg(u.id), '{}') into v_ubs from public.intake_batch_units u
  where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids)) and u.status <> 'cancelled' and u.start_date > v_today;
 for r in select distinct on (s.id) s.id, s.session_date + ((mv->>'newStart')::date - (mv->>'oldStart')::date) d, s.start_time, s.end_time,
                 b.code bcode, coalesce(o_b.code, 'another batch') ocode, case when o.room_id = s.room_id then 'room ' || coalesce(cr.name, 'booked') else 'trainer' end what
            from public.class_sessions s
            join public.intake_batch_units u on u.id = s.unit_batch_id
            join public.intake_batches b on b.id = u.batch_id
            join jsonb_array_elements(v_moved) mv on (mv->>'id')::uuid in (u.coe_schedule_id, u.voe_schedule_id)
            join public.class_sessions o on o.session_date = s.session_date + ((mv->>'newStart')::date - (mv->>'oldStart')::date)
                 and o.start_time < s.end_time and s.start_time < o.end_time and o.status <> 'cancelled' and not coalesce(o.soft, false)
                 and ((o.room_id = s.room_id) or (o.trainer_id = s.trainer_id))
                 and (o.unit_batch_id is null or not (o.unit_batch_id = any(v_ubs)))
            left join public.intake_batches o_b on o_b.id = o.batch_id
            left join public.classrooms cr on cr.id = s.room_id
           where s.unit_batch_id = any(v_ubs) and s.session_date > v_today and s.status <> 'cancelled' and not coalesce(s.soft, false)
             and (mv->>'newStart') <> (mv->>'oldStart')
           order by s.id limit 50 loop
  v_clash := v_clash || jsonb_build_object('date', r.d, 'start', r.start_time, 'end', r.end_time, 'batch', r.bcode, 'other', r.ocode, 'what', r.what);
  v_probs := v_probs || to_jsonb((r.bcode || ' on ' || to_char(r.d, 'Dy DD Mon YYYY') || ' ' || to_char(r.start_time, 'HH24:MI') || '–' || to_char(r.end_time, 'HH24:MI')
    || ': the ' || r.what || ' is taken by ' || r.ocode || '. Free it, then save the move.')::text);
 end loop;
 select count(distinct a.enrolment_id) into v_students from public.intake_batch_units u join public.batch_allocations a on a.batch_id = u.id
  where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids)) and u.status <> 'cancelled' and a.allocation_status in ('active', 'suspended');
 return jsonb_build_object('ok', jsonb_array_length(v_probs) = 0, 'problems', v_probs, 'changes', v_changes, 'units', v_moved, 'groups', v_groups,
   'students', v_students, 'prereqStart', v_first_new, 'prereqEnd', v_first_end, 'cycle', v_cycle, 'mode', coalesce(p_mode, 'this'), 'clashes', v_clash);
end $function$;

CREATE OR REPLACE FUNCTION public.master_unit_move(p_course text, p_side text, p_start date, p_new date, p_mode text DEFAULT 'this'::text, p_notify boolean DEFAULT false, p_new_end date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_side text := lower(p_side); v jsonb; m jsonb; g jsonb; r record; v_runs jsonb := '[]'::jsonb; v_res jsonb; v_sent integer := 0; s record; v_subject text; v_body text;
 v_ids uuid[] := '{}'; v_course text; v_batches uuid[] := '{}'; v_sync jsonb; v_synced integer := 0; e record;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change master calendar dates.' using errcode = '42501'; end if;
 v := public.master_unit_move_check(p_course, v_side, p_start, p_new, p_mode, p_new_end);
 if not (v->>'ok')::boolean then raise exception '%', v->'problems'->>0 using errcode = '23514'; end if;
 if jsonb_array_length(v->'changes') = 0 then return v || jsonb_build_object('moved', 0); end if;
 for m in select value from jsonb_array_elements(v->'units') loop
  v_ids := v_ids || (m->>'id')::uuid;
  execute format('update public.%I set start_date = $2, end_date = $3 where id = $1 and (start_date, end_date) is distinct from ($2, $3)', 'course_' || v_side || '_units')
    using (m->>'id')::uuid, (m->>'newStart')::date, (m->>'newEnd')::date;
 end loop;
 -- MASTER-CHANGE: the PreReq runs follow the new starts now (students of a moved run go to the run before their unit), then every student's timeline
 -- the Regular units and their classes move first (master_follow_apply), then the PreReq runs
 set constraints master_follow_apply immediate;
 set constraints master_follow_apply deferred;
 set constraints zy_prereq_side_sync immediate;
 set constraints zy_prereq_side_sync deferred;
 v_sync := public.prereq_master_sync(p_course, v_side);
 v_runs := coalesce(v_sync, '{}'::jsonb);
 select coalesce(array_agg(distinct u.batch_id), '{}') into v_batches from public.intake_batch_units u where (u.coe_schedule_id = any(v_ids) or u.voe_schedule_id = any(v_ids));
 v_batches := v_batches || public.prereq_side_batch(p_course, v_side);
 for e in select distinct a.enrolment_id from public.intake_batch_units u join public.batch_allocations a on a.batch_id = u.id and a.allocation_status in ('active', 'suspended')
            join public.intake_enrolments x on x.id = a.enrolment_id and x.archived_at is null
           where u.batch_id = any(v_batches) loop
  perform public.student_timeline_sync(e.enrolment_id);
  v_synced := v_synced + 1;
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
 return v || jsonb_build_object('moved', jsonb_array_length(v->'units'), 'prereqRuns', v_runs, 'emails', v_sent, 'timelines', v_synced);
end $function$;

revoke all on function public.master_unit_move_check(text, text, date, date, text, date) from public, anon;
revoke all on function public.master_unit_move(text, text, date, date, text, boolean, date) from public, anon;
grant execute on function public.master_unit_move_check(text, text, date, date, text, date) to authenticated, service_role;
grant execute on function public.master_unit_move(text, text, date, date, text, boolean, date) to authenticated, service_role;
