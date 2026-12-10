-- UNIT-BATCH-OPTIONS (owner, 2026-12-01: "no view for missing things for deferred or other status; also give a button to move to a batch for that").
-- enrolment_unit_batch_options(enrolment, unit, from): every batch that still runs the unit from that date (default: the end of an open pause, else
-- today): its intake / cohort, type (Regular, Prerequisite, Catch-up), dates, the classes and hours it still has from the date, seats left, the
-- student's classes it clashes with, whether it is in the student's own intake and whether the student is in it now. Read-only; the screen moves
-- the student with batch_move_student.

create function public.enrolment_unit_batch_options(p_enrolment uuid, p_unit text, p_from date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_from date; v_home uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can place students.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.cms_course_units where id = p_unit and course_id = e.course_id) then
  raise exception 'The unit is not in the student''s course.' using errcode = '22023';
 end if;
 v_from := coalesce(p_from, (select greatest(current_date, coalesce(p.expected_return, current_date)) from public.enrolment_pauses p
                             where p.enrolment_id = e.id and p.actual_return is null limit 1), current_date);
 select h.group_id into v_home from public.intake_batches h where h.id = e.home_cohort_id;
 return jsonb_build_object('from', v_from, 'options', coalesce((select jsonb_agg(o.j order by o.own desc, o.start_date) from (
   select ub.start_date, (b.group_id is not distinct from v_home and v_home is not null) own,
     jsonb_build_object('unitBatchId', ub.id, 'batch', coalesce(b.name, b.code), 'type', b.cohort_type,
       'intake', (select g.name from public.cohort_groups g where g.id = b.group_id), 'ownIntake', b.group_id is not distinct from v_home and v_home is not null,
       'start', ub.start_date, 'end', ub.end_date,
       'classes', (select count(*) from public.class_sessions s where s.unit_batch_id = ub.id and s.status <> 'cancelled' and s.session_date >= v_from),
       'hours', (select coalesce(sum(public.session_hours(s.start_time, s.end_time)), 0) from public.class_sessions s where s.unit_batch_id = ub.id and s.status <> 'cancelled' and s.session_date >= v_from),
       'seatsLeft', coalesce(ub.capacity, b.capacity) - (select count(*) from public.batch_allocations a where a.batch_id = ub.id and a.allocation_status in ('active', 'suspended')),
       'current', exists (select 1 from public.batch_allocations a where a.batch_id = ub.id and a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended')),
       'clashes', (select count(*) from public.class_sessions os join public.class_sessions hs on hs.session_date = os.session_date
                     and hs.start_time < os.end_time and os.start_time < hs.end_time and hs.status <> 'cancelled'
                     and hs.unit_batch_id in (select a.batch_id from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status = 'active' and a.unit_id <> p_unit)
                   where os.unit_batch_id = ub.id and os.status <> 'cancelled' and os.session_date >= v_from)) j
   from public.intake_batch_units ub join public.intake_batches b on b.id = ub.batch_id
   where ub.unit_id = p_unit and ub.status in ('planned', 'open') and ub.end_date >= v_from and b.archived_at is null
   order by ub.start_date limit 20) o), '[]'::jsonb));
end $$;
revoke all on function public.enrolment_unit_batch_options(uuid, text, date) from public, anon;
grant execute on function public.enrolment_unit_batch_options(uuid, text, date) to authenticated;
