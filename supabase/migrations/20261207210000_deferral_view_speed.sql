-- DEFERRAL-VIEW-SPEED (owner, 2026-12-04: "after selecting Back on, the small window the admin sees (how many days, with units) should come
-- for the student; once the student sends the request the admin gets it on the dashboard to approve or reject; landing on My qualification
-- takes time").
--  * qualification_status_missed_core: the classes / hours a student would miss per unit (the body of qualification_status_missed, without
--    its Admin check); qualification_status_missed keeps the Admin check and calls it; portal_deferral_missed is the student's own
--    (portal_student_id must own the enrolment) for a deferral from / back on.
--  * qualification_deferral_request_json adds studentName, studentId, courseCode and courseName (the dashboard's list of waiting requests).
--  * enrolment_delivery_by_unit: the days and hours delivered to the student per unit in one pass (the same rules as delivery_sessions and
--    class_delivered, with the institution time zone and the delivery start read once); enrolment_unit_status reads it instead of calling
--    delivery_sessions twice for every unit (about 2.3 s for a 34-unit course, the wait on My qualification and the admin's Units tab).
-- Nothing reportable changes; nothing is written.
-- rule-policy: technical deferral-view-speed 2026-12-04 owner (DEFERRAL-VIEW-SPEED): the same results read faster, and the student's own missed-classes view; no configurable value.
begin;

create or replace function public.qualification_status_missed_core(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_until date;
begin
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 if p_effective is null or p_status not in ('deferred', 'suspended', 'withdrawn', 'cancelled') then
  return jsonb_build_object('units', '[]'::jsonb, 'classes', 0, 'hours', 0);
 end if;
 v_until := case when p_status in ('deferred', 'suspended') then p_resume else null end;
 if p_status in ('deferred', 'suspended') and (v_until is null or v_until <= p_effective) then
  return jsonb_build_object('units', '[]'::jsonb, 'classes', 0, 'hours', 0);
 end if;
 return (with s as (
   select a.unit_id, cs.session_date, public.session_hours(cs.start_time, cs.end_time) h
   from public.batch_allocations a join public.class_sessions cs on cs.unit_batch_id = a.batch_id and cs.status <> 'cancelled'
   where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended')
     and not public.student_unit_satisfied(e.student_id, e.course_id, a.unit_id)
     and cs.session_date >= p_effective and (v_until is null or cs.session_date < v_until)
 ), u as (
   select s.unit_id, cu.code, cu.name, count(*) classes, sum(s.h) hours, min(s.session_date) first, max(s.session_date) last,
          coalesce(nullif(cu.slit_hours, 0), nullif(cu.nominal_hours, 0)) unit_hours
   from s join public.cms_course_units cu on cu.id = s.unit_id group by s.unit_id, cu.code, cu.name, cu.slit_hours, cu.nominal_hours
 )
 select jsonb_build_object(
   'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', unit_id, 'code', code, 'name', name, 'classes', classes, 'hours', hours,
       'from', first, 'to', last, 'unitHours', unit_hours) order by first, code) from u), '[]'::jsonb),
   'classes', (select coalesce(sum(classes), 0) from u), 'hours', (select coalesce(sum(hours), 0) from u)));
end $$;
revoke all on function public.qualification_status_missed_core(uuid, text, date, date) from public, anon, authenticated;

create or replace function public.qualification_status_missed(p_enrolment uuid, p_status text, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
 return public.qualification_status_missed_core(p_enrolment, p_status, p_effective, p_resume);
end $$;
revoke all on function public.qualification_status_missed(uuid, text, date, date) from public, anon;
grant execute on function public.qualification_status_missed(uuid, text, date, date) to authenticated;

-- the student's own: the classes a deferral from p_effective to p_resume would miss
create or replace function public.portal_deferral_missed(p_enrolment uuid, p_effective date, p_resume date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
 if v_student is null or not exists (select 1 from public.intake_enrolments e where e.id = p_enrolment and e.student_id = v_student and e.archived_at is null) then
  raise exception 'Qualification not found' using errcode = 'P0002';
 end if;
 return public.qualification_status_missed_core(p_enrolment, 'deferred', p_effective, p_resume);
end $$;
revoke all on function public.portal_deferral_missed(uuid, date, date) from public, anon;
grant execute on function public.portal_deferral_missed(uuid, date, date) to authenticated;

-- the waiting requests name the student and the course
create or replace function public.qualification_deferral_request_json(r public.qualification_deferral_requests) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('id', r.id, 'enrolmentId', r.enrolment_id, 'effectiveOn', r.effective_on, 'resumeDate', r.resume_date, 'reason', r.reason,
   'note', r.note, 'evidenceId', r.evidence_document_id, 'status', r.status, 'requestedAt', r.requested_at, 'decidedAt', r.decided_at,
   'decisionNote', r.decision_note, 'requestedVia', r.requested_via,
   'requestedBy', (select u.name from public.cms_users u where u.auth_user_id = r.requested_by limit 1),
   'decidedBy', (select u.name from public.cms_users u where u.auth_user_id = r.decided_by limit 1),
   'studentId', e.student_id, 'studentName', s.full_name, 'courseCode', c.code, 'courseName', c.name)
 from (select 1) one
 left join public.intake_enrolments e on e.id = r.enrolment_id
 left join public.enrollment_students s on s.id = e.student_id
 left join public.cms_courses c on c.id = e.course_id;
$$;
revoke all on function public.qualification_deferral_request_json(public.qualification_deferral_requests) from public, anon, authenticated;

-- the days and hours delivered to the student per unit (delivery_sessions + class_delivered, set-based)
create or replace function public.enrolment_delivery_by_unit(p_student uuid) returns table(unit_id text, days bigint, hours numeric)
language sql stable security definer set search_path = public as $$
  with z as (select public.institution_tz() tz),
  k as (select (now() at time zone z.tz) local_now, (select (st.active_from at time zone z.tz)::date from public.unit_delivery_settings st) active_from, z.tz from z),
  s as (
   select distinct on (a.unit_id, cs.id) a.unit_id, cs.id, cs.session_date, cs.end_time, cs.needs_reschedule, a.enrolment_id,
     public.session_hours(cs.start_time, cs.end_time) h
   from public.batch_allocations a
   join public.intake_enrolments e on e.id = a.enrolment_id and e.student_id = p_student
   join public.class_sessions cs on cs.unit_batch_id = a.batch_id and cs.status <> 'cancelled'
   cross join k
   where a.allocation_status in ('active', 'suspended', 'completed', 'released')
     and cs.session_date >= coalesce(e.enrolled_on, e.planned_start_date, (a.allocated_at at time zone k.tz)::date)
     and (a.released_at is null or a.allocation_status <> 'released' or cs.session_date <= (a.released_at at time zone k.tz)::date)
   order by a.unit_id, cs.id),
  d as (
   select s.unit_id, s.session_date, s.h,
     (exists (select 1 from public.class_session_delivery x where x.session_id = s.id and x.undone_at is null)
       or s.session_date < (select active_from from k)
       or ((s.session_date + s.end_time) <= (select local_now from k) and not s.needs_reschedule
           and not exists (select 1 from public.class_session_delivery x where x.session_id = s.id)
           and public.class_trainer_off(s.id) is null)) delivered,
     exists (select 1 from public.enrolment_pauses p where p.enrolment_id = s.enrolment_id and s.session_date >= p.start_date
             and s.session_date < coalesce(p.actual_return, 'infinity'::date)) paused
   from s)
  select d.unit_id, count(distinct d.session_date) filter (where d.delivered and not d.paused), coalesce(sum(d.h) filter (where d.delivered and not d.paused), 0)
  from d group by d.unit_id;
$$;
revoke all on function public.enrolment_delivery_by_unit(uuid) from public, anon, authenticated;

create function pg_temp.dv_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical deferral-view-speed Patches the live enrolment_unit_status definition (each anchor must occur once).
 d := pg_get_functiondef('public.enrolment_unit_status(uuid)'::regprocedure);
 -- rule-policy: technical deferral-view-speed enrolment_unit_status gains a local for the per-unit delivery; no configurable value.
 d := pg_temp.dv_patch('enrolment_unit_status', d, 'declare e public.intake_enrolments;', 'declare e public.intake_enrolments; v_del jsonb;');
 -- rule-policy: technical deferral-view-speed The delivered days and hours are read once, right after the enrolment is found.
 d := pg_temp.dv_patch('enrolment_unit_status', d, $a$  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
$a$, $b$  if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
  -- DEFERRAL-VIEW-SPEED: every unit's delivered days and hours in one pass
  -- rule-policy: technical deferral-view-speed one read of every unit s delivered days and hours, no configurable value.
  select coalesce(jsonb_object_agg(x.unit_id, jsonb_build_object('d', x.days, 'h', x.hours)), '{}'::jsonb) into v_del from public.enrolment_delivery_by_unit(e.student_id) x;
$b$);
 -- rule-policy: technical deferral-view-speed enrolment_unit_status reads the delivered days and hours of every unit in one pass.
 d := pg_temp.dv_patch('enrolment_unit_status', d,
   -- rule-policy: technical deferral-view-speed Delivered days / hours per unit read from enrolment_delivery_by_unit (same rules, one pass).
   $a$'deliveredDays', (select count(distinct x.session_date) from public.delivery_sessions(e.student_id, cu.id) x where x.delivered and not x.paused),$a$,
   $b$'deliveredDays', coalesce((v_del->cu.id->>'d')::bigint, 0),$b$);
   -- rule-policy: technical deferral-view-speed Delivered days / hours per unit read from enrolment_delivery_by_unit (same rules, one pass).
 d := pg_temp.dv_patch('enrolment_unit_status', d,
   -- rule-policy: technical deferral-view-speed Delivered days / hours per unit read from enrolment_delivery_by_unit (same rules, one pass).
   $a$'deliveredHours', public.delivery_hours(e.student_id, cu.id),$a$,
   $b$'deliveredHours', coalesce((v_del->cu.id->>'h')::numeric, 0),$b$);
 execute d;
end $patch$;

commit;
