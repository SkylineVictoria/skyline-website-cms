-- BATCH-CHANGE-STUDENT (owner, 2026-12-06: "allow admin to change his regular, prereq and catch-up batch in case the student wants custom
-- timing, anytime"). An Admin / RTO Manager moves one student from a batch to another batch of the same kind (Regular -> Regular,
-- PreReq -> PreReq, Catch-up -> Catch-up) of the same course and calendar (CoE / VoE), with a reason. Every unit of the old batch the
-- student still has (not ended) moves to the same unit in the new batch (the same cycle first); finished units and results stay where
-- they are. The new batch's seats, the CoE 20 h week and the one-Regular / one-PreReq rule are checked by the existing triggers.

create or replace function public.batch_change_options(p_batch uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare b public.intake_batches; v_course text; v_cal text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a student''s batch.' using errcode = '42501'; end if;
 select * into b from public.intake_batches where id = p_batch;
 if not found then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 v_cal := lower(coalesce(b.calendar, (select ci.study_load from public.course_intakes ci where ci.id = b.intake_id), 'coe'));
 return coalesce((select jsonb_agg(jsonb_build_object(
    'id', x.id, 'name', coalesce(x.name, x.code), 'type', x.cohort_type, 'ownCalendar', coalesce(x.own_calendar, false),
    'filled', public.batch_filled(x.id), 'allowed', public.batch_allowed(x.id),
    'start', (select min(u.start_date) from public.intake_batch_units u where u.batch_id = x.id and u.end_date >= current_date),
    'end', (select max(u.end_date) from public.intake_batch_units u where u.batch_id = x.id),
    'week', (select string_agg(w.line, ' · ' order by w.weekday) from (
       select t.weekday, (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[t.weekday] || ' ' || to_char(min(t.start_time), 'HH24:MI') || '–' || to_char(max(t.end_time), 'HH24:MI') line
         from public.intake_class_times t where t.batch_id = x.id group by t.weekday) w))
   order by x.created_at)
  from public.intake_batches x
  where x.id <> b.id and x.archived_at is null and coalesce(x.is_active, true) and x.held_at is null
    and x.cohort_type = b.cohort_type
    and coalesce(x.course_id, (select ci.course_id from public.course_intakes ci where ci.id = x.intake_id)) = v_course
    and lower(coalesce(x.calendar, (select ci.study_load from public.course_intakes ci where ci.id = x.intake_id), 'coe')) = v_cal
    and exists (select 1 from public.intake_batch_units u where u.batch_id = x.id and u.end_date >= current_date)), '[]'::jsonb);
end $function$;

create or replace function public.batch_change_student(p_enrolment uuid, p_from uuid, p_to uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare f public.intake_batches; t public.intake_batches; e public.intake_enrolments; v_note text; a record; v_target uuid;
  v_missing text; v_moved integer := 0; m record; v_home boolean := false; v_kind text;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change a student''s batch.' using errcode = '42501'; end if;
 v_note := nullif(btrim(coalesce(p_reason, '')), '');
 if v_note is null then raise exception 'Give a reason for the change of batch.' using errcode = '22023'; end if;
 select * into f from public.intake_batches where id = p_from;
 select * into t from public.intake_batches where id = p_to;
 if f.id is null or t.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if f.id = t.id then raise exception 'The student is already in this batch.' using errcode = '22023'; end if;
 if t.archived_at is not null or not coalesce(t.is_active, true) or t.held_at is not null then
  raise exception '% is not active: activate it first.', coalesce(t.name, t.code) using errcode = '23514';
 end if;
 if t.cohort_type is distinct from f.cohort_type then
  raise exception 'A student moves to a batch of the same kind (% to %).', initcap(replace(f.cohort_type, '_', '-')), initcap(replace(f.cohort_type, '_', '-')) using errcode = '23514';
 end if;
 if coalesce(t.course_id, (select ci.course_id from public.course_intakes ci where ci.id = t.intake_id))
    is distinct from coalesce(f.course_id, (select ci.course_id from public.course_intakes ci where ci.id = f.intake_id))
  or lower(coalesce(t.calendar, (select ci.study_load from public.course_intakes ci where ci.id = t.intake_id), 'coe'))
    is distinct from lower(coalesce(f.calendar, (select ci.study_load from public.course_intakes ci where ci.id = f.intake_id), 'coe')) then
  raise exception 'The new batch must be of the same course and calendar (CoE / VoE).' using errcode = '23514';
 end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_from and s.archived_at is null) then
  raise exception 'The student is not in %.', coalesce(f.name, f.code) using errcode = 'P0002';
 end if;
 -- every unit still to come must run in the new batch
 select string_agg(distinct cu.code, ', ') into v_missing
   from public.batch_allocations x join public.intake_batch_units u on u.id = x.batch_id
   left join public.cms_course_units cu on cu.id = u.unit_id
  where x.enrolment_id = p_enrolment and x.allocation_status in ('active', 'suspended') and u.batch_id = p_from and u.end_date >= current_date
    and not exists (select 1 from public.intake_batch_units n where n.batch_id = p_to and n.unit_id = u.unit_id and n.end_date >= current_date and n.status in ('planned', 'open'));
 if v_missing is not null then
  raise exception '% does not run % ahead: choose another batch.', coalesce(t.name, t.code), v_missing using errcode = '23514';
 end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 -- the memberships move first (one Regular / PreReq batch at a time), then the units
 for m in select * from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_from and s.archived_at is null loop
  update public.batch_students set archived_at = now(), archive_reason = 'Moved to ' || coalesce(t.name, t.code) || ': ' || v_note, left_on = current_date where id = m.id;
  if m.role = 'home' then v_home := true; end if;
 end loop;
 for m in select distinct on (coalesce(s.unit_id, '')) s.unit_id, s.role from public.batch_students s
     where s.enrolment_id = p_enrolment and s.batch_id = p_from and s.archived_at = now()
     order by coalesce(s.unit_id, ''), s.archived_at desc loop
  if not exists (select 1 from public.batch_students s where s.enrolment_id = p_enrolment and s.batch_id = p_to and coalesce(s.unit_id, '') = coalesce(m.unit_id, '') and s.archived_at is null) then
   insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_to, m.unit_id, m.role, current_date);
  end if;
 end loop;
 if v_home then update public.intake_enrolments set home_cohort_id = p_to where id = p_enrolment and home_cohort_id = p_from; end if;
 for a in select x.id, u.unit_id, u.cycle from public.batch_allocations x join public.intake_batch_units u on u.id = x.batch_id
    where x.enrolment_id = p_enrolment and x.allocation_status in ('active', 'suspended') and u.batch_id = p_from and u.end_date >= current_date loop
  select n.id into v_target from public.intake_batch_units n where n.batch_id = p_to and n.unit_id = a.unit_id and n.end_date >= current_date and n.status in ('planned', 'open')
   order by (coalesce(n.cycle, 1) = coalesce(a.cycle, 1)) desc, n.start_date limit 1;
  perform public.batch_move_student(p_enrolment, v_target, 'Batch changed: ' || v_note, false);
  v_moved := v_moved + 1;
 end loop;
 v_kind := f.cohort_type;
 perform public.lms_audit('batch_student_changed', 'cohort', p_to::text, v_note, null,
   jsonb_build_object('enrolment', p_enrolment, 'from', p_from, 'to', p_to, 'kind', v_kind, 'units', v_moved));
 return jsonb_build_object('from', coalesce(f.name, f.code), 'to', coalesce(t.name, t.code), 'units', v_moved);
end $function$;

revoke all on function public.batch_change_options(uuid) from public, anon;
revoke all on function public.batch_change_student(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.batch_change_options(uuid) to authenticated;
grant execute on function public.batch_change_student(uuid, uuid, uuid, text) to authenticated;
