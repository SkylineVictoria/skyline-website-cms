do $do$
declare
  v_def text := pg_get_functiondef('public.avetmiss_full_audit(date, date)'::regprocedure);
  v_marker text := '  -- The NAT files of the period.';
  v_block text := $ins$  -- AVM-COV-001: units in Skyline classes during the period with no unit enrolment, so missing from NAT00120.
  -- Students imported from aXcelerate keep aXcelerate as the source of their unit enrolments (decided 2026-12-04): flagged, not created.
  return query select 'coverage'::text,
    (case when x.axc then 'warning' else 'critical' end)::text,
    'batch_allocations'::text, x.student_id::text, 'unit_id'::text, 'AVM-COV-001'::text,
    (case when x.axc
      then x.n || ' unit(s) in Skyline classes are not in NAT00120: the student was imported from aXcelerate, so report these units from aXcelerate (first: ' || x.first_code || ', starts ' || to_char(x.first_start, 'DD/MM/YYYY') || ').'
      else x.n || ' unit(s) in Skyline classes have no unit enrolment and are not in NAT00120 (first: ' || x.first_code || ', starts ' || to_char(x.first_start, 'DD/MM/YYYY') || ').'
    end)::text
    from (select e.student_id, not public.unit_enrolment_from_skyline_allowed(e.student_id) axc, count(*) n,
                 min(b.start_date) first_start, (array_agg(cu.code order by b.start_date, cu.code))[1] first_code
            from batch_allocations a
            join intake_enrolments e on e.id = a.enrolment_id
            join intake_batch_units b on b.id = a.batch_id
            join cms_course_units cu on cu.id = a.unit_id
           where a.allocation_status in ('active', 'suspended', 'completed') and a.released_at is null
             and e.archived_at is null
             and b.start_date <= p_to and coalesce(b.end_date, p_to) >= p_from
             and not exists (select 1 from lms_unit_students u
                              where u.student_id = e.student_id and u.course_id = e.course_id and u.unit_id = a.unit_id)
           group by 1, 2) x;

$ins$;
begin
  if position(v_marker in v_def) = 0 then raise exception 'marker not found in avetmiss_full_audit'; end if;
  if position('AVM-COV-001' in v_def) > 0 then return; end if;
  execute replace(v_def, v_marker, v_block || v_marker);
end
$do$;
