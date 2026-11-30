-- MISSED-HOURS (owner, 2026-12-01: "still not a clear view of how much a student has missed once deferred; we need a proper view to allocate to
-- the catch-up batch, including the hours that were missed").
-- (1) enrolment_missed(enrolment): every suspension / deferral of the enrolment (open first), and per unit not finished: the unit's hours,
--     the classes and hours of the student's batch for it, and the classes and hours that fall in a pause (from its start to the actual return,
--     else the expected return, else today for an open pause); the totals. Read-only.
-- (2) enrolment_return_plan also returns per unit the class hours, the missed hours and the unit's hours (the return wizard shows them and sizes
--     a catch-up from them).

create function public.session_hours(p_start time, p_end time) returns numeric
language sql immutable as $$ select round(greatest(extract(epoch from (p_end - p_start)) / 3600.0, 0)::numeric, 2) $$;

-- (1)
create function public.enrolment_missed(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_first date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if e.id is null then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 select min(start_date) into v_first from public.enrolment_pauses where enrolment_id = e.id;
 return (with p as (
   select id, kind, start_date, expected_return, actual_return, reason,
          coalesce(actual_return, expected_return, greatest(current_date, start_date)) as upto
   from public.enrolment_pauses where enrolment_id = e.id
 ), u as (
   select cu.id unit_id, cu.code, cu.name, coalesce(cu.sort, 9999) sort,
          coalesce(nullif(cu.slit_hours, 0), nullif(cu.nominal_hours, 0)) unit_hours,
          public.enrolment_unit_batch(e.id, cu.id, coalesce(v_first, current_date)) ub
   from public.cms_course_units cu
   where cu.course_id = e.course_id and cu.archived_at is null and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
 ), s as (
   select u.unit_id, cs.session_date, public.session_hours(cs.start_time, cs.end_time) h,
          exists (select 1 from p where cs.session_date >= p.start_date and cs.session_date < p.upto) in_pause
   from u join public.class_sessions cs on cs.unit_batch_id = u.ub and cs.status <> 'cancelled'
 ), r as (
   select u.*, b.start_date, b.end_date, (select coalesce(h.name, h.code) from public.intake_batches h where h.id = b.batch_id) batch,
     (select count(*) from s where s.unit_id = u.unit_id) classes, (select coalesce(sum(h), 0) from s where s.unit_id = u.unit_id) hours,
     (select count(*) from s where s.unit_id = u.unit_id and s.in_pause) missed_classes,
     (select coalesce(sum(h), 0) from s where s.unit_id = u.unit_id and s.in_pause) missed_hours,
     (select min(session_date) from s where s.unit_id = u.unit_id and s.in_pause) missed_from,
     (select max(session_date) from s where s.unit_id = u.unit_id and s.in_pause) missed_to
   from u left join public.intake_batch_units b on b.id = u.ub
 )
 select jsonb_build_object(
   'pauses', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'start', p.start_date, 'expectedReturn', p.expected_return,
       'actualReturn', p.actual_return, 'until', p.upto, 'open', p.actual_return is null, 'reason', p.reason) order by (p.actual_return is null) desc, p.start_date desc) from p), '[]'::jsonb),
   'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', r.unit_id, 'code', r.code, 'name', r.name, 'unitHours', r.unit_hours,
       'batch', r.batch, 'start', r.start_date, 'end', r.end_date, 'classes', r.classes, 'hours', r.hours,
       'missedClasses', r.missed_classes, 'missedHours', r.missed_hours, 'missedFrom', r.missed_from, 'missedTo', r.missed_to,
       'gap', case when r.missed_classes > 0 and r.missed_classes = r.classes then 'full' when r.missed_classes > 0 then 'part' else 'none' end)
       order by r.start_date nulls last, r.sort, r.code) from r), '[]'::jsonb),
   'missedClasses', (select coalesce(sum(missed_classes), 0) from r),
   'missedHours', (select coalesce(sum(missed_hours), 0) from r),
   'unitsMissed', (select count(*) from r where missed_classes > 0)));
end $$;
revoke all on function public.enrolment_missed(uuid) from public, anon;
grant execute on function public.enrolment_missed(uuid) to authenticated;

-- (2)
do $$
declare d text; a text;
begin
  d := pg_get_functiondef('public.enrolment_return_plan(uuid, date)'::regprocedure);
  a := E's.session_date >= v_from and s.session_date < p_return) missed\n';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'enrolment_return_plan: missed anchor not found once'; end if;
  d := replace(d, a, E's.session_date >= v_from and s.session_date < p_return) missed,\n'
    || E'    (select coalesce(sum(public.session_hours(s.start_time, s.end_time)), 0) from public.class_sessions s where s.unit_batch_id = u.batch_id and s.status <> ''cancelled'') total_hours,\n'
    || E'    (select coalesce(sum(public.session_hours(s.start_time, s.end_time)), 0) from public.class_sessions s where s.unit_batch_id = u.batch_id and s.status <> ''cancelled'' and s.session_date >= v_from and s.session_date < p_return) missed_hours,\n'
    || E'    (select coalesce(nullif(c.slit_hours, 0), nullif(c.nominal_hours, 0)) from public.cms_course_units c where c.id = u.unit_id) unit_hours\n');
  a := '''sessions'', g.total, ''missed'', g.missed,';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'enrolment_return_plan: json anchor not found once'; end if;
  d := replace(d, a, a || ' ''hours'', g.total_hours, ''missedHours'', g.missed_hours, ''unitHours'', g.unit_hours,');
  execute d;
end $$;
