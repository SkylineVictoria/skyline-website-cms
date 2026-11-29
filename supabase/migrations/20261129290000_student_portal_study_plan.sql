-- PHASE 4c (continuous enrolment): the student's own study plan for the portal. Every function reads portal_student_id() (the signed-in student); a student
-- sees only their own enrolments, never another student's. A student can request and cancel their own break; staff approve it (never automatic).
create function public.portal_my_learning() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null then return '[]'::jsonb; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'enrolmentId', en.id, 'courseCode', c.code, 'courseName', c.name, 'status', en.status, 'type', en.enrolment_type,
   'plannedStart', en.planned_start_date, 'originalEnd', en.original_end_date, 'expectedEnd', en.expected_end_date,
   'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', cu.id, 'code', cu.code, 'name', cu.name, 'status', coalesce(su.internal_status, 'not_scheduled'), 'attempts', coalesce(su.attempts_used, 0),
      'batchStart', bb.start_date, 'batchEnd', bb.end_date, 'batchType', bb.batch_type,
      'isPrerequisite', exists (select 1 from public.unit_prerequisite_links l where l.prerequisite_unit_id = cu.id)) order by coalesce(bb.start_date, '9999-12-31'::date), cu.code)
     from public.cms_course_units cu
     left join public.student_units su on su.enrolment_id = en.id and su.unit_id = cu.id
     left join lateral (select b.start_date, b.end_date, b.batch_type from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
       where a.enrolment_id = en.id and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended') order by a.allocated_at desc limit 1) bb on true
     where cu.course_id = en.course_id), '[]'::jsonb),
   'upcoming', coalesce((select jsonb_agg(x order by x->>'date', x->>'start') from (
      select jsonb_build_object('date', s.session_date, 'start', s.start_time, 'end', s.end_time, 'unit', u.code, 'unitName', u.name, 'room', cr.name, 'batchType', b.batch_type) x
      from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id join public.cms_course_units u on u.id = a.unit_id
      join public.class_sessions s on (s.unit_batch_id = b.id or (b.batch_id is not null and s.batch_id = b.batch_id and s.unit_id = b.unit_id)) and s.status <> 'cancelled'
      left join public.classrooms cr on cr.id = s.room_id
      where a.enrolment_id = en.id and a.allocation_status in ('active', 'suspended') and s.session_date >= public.course_intake_today()
      order by s.session_date, s.start_time limit 8) q), '[]'::jsonb),
   'breaks', coalesce((select jsonb_agg(jsonb_build_object('id', sb.id, 'status', sb.approval_status, 'start', coalesce(sb.approved_start_date, sb.requested_start_date),
      'end', coalesce(sb.approved_end_date, sb.requested_end_date), 'returned', sb.actual_return_date) order by sb.created_at desc)
     from public.student_breaks sb where sb.enrolment_id = en.id and sb.approval_status in ('requested', 'approved', 'rejected', 'returned')), '[]'::jsonb))
   order by coalesce(en.course_start_date, en.enrolled_on) desc)
  from public.intake_enrolments en join public.cms_courses c on c.id = en.course_id
  where en.student_id = v_student and en.archived_at is null and en.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')), '[]'::jsonb);
end $$;
revoke all on function public.portal_my_learning() from public, anon;
grant execute on function public.portal_my_learning() to authenticated;

-- The student's personal calendar (the sessions of every batch they are allocated to).
create function public.portal_my_calendar(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null or not exists (select 1 from public.intake_enrolments where id = p_enrolment and student_id = v_student) then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('date', x.session_date, 'start', x.start_time, 'end', x.end_time, 'unit', u.code, 'room', cr.name, 'batchType', b.batch_type) order by x.session_date, x.start_time)
  from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id join public.cms_course_units u on u.id = a.unit_id
  join public.class_sessions x on (x.unit_batch_id = b.id or (b.batch_id is not null and x.batch_id = b.batch_id and x.unit_id = b.unit_id)) and x.status <> 'cancelled'
  left join public.classrooms cr on cr.id = x.room_id
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended')), '[]'::jsonb);
end $$;
revoke all on function public.portal_my_calendar(uuid) from public, anon;
grant execute on function public.portal_my_calendar(uuid) to authenticated;

create function public.portal_break_request(p_enrolment uuid, p_start date, p_end date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); e public.intake_enrolments; v public.student_breaks;
begin
 select * into e from public.intake_enrolments where id = p_enrolment and student_id = v_student;
 if v_student is null or not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if e.status not in ('tentative', 'active') then raise exception 'A break can be requested only for a current enrolment.' using errcode = '22023'; end if;
 if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose a start date and an end date after it.' using errcode = '22023'; end if;
 if p_start < public.course_intake_today() then raise exception 'A break cannot start in the past.' using errcode = '22023'; end if;
 if coalesce(char_length(btrim(p_reason)), 0) < 3 then raise exception 'Tell us the reason for the break.' using errcode = '22023'; end if;
 insert into public.student_breaks(enrolment_id, requested_start_date, requested_end_date, reason, compliance_review)
  values (p_enrolment, p_start, p_end, btrim(p_reason), case when e.enrolment_type in ('CoE', 'VoE') then 'required' else 'not_required' end) returning * into v;
 return jsonb_build_object('id', v.id, 'status', v.approval_status);
end $$;
revoke all on function public.portal_break_request(uuid, date, date, text) from public, anon;
grant execute on function public.portal_break_request(uuid, date, date, text) to authenticated;

create function public.portal_break_cancel(p_break uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 update public.student_breaks sb set approval_status = 'cancelled' from public.intake_enrolments en
  where sb.id = p_break and en.id = sb.enrolment_id and en.student_id = v_student and sb.approval_status = 'requested';
 if v_student is null or not found then raise exception 'Only your own requested break can be cancelled.' using errcode = '22023'; end if;
 return jsonb_build_object('id', p_break, 'status', 'cancelled');
end $$;
revoke all on function public.portal_break_cancel(uuid) from public, anon;
grant execute on function public.portal_break_cancel(uuid) to authenticated;
