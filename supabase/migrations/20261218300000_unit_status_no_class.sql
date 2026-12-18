-- UNIT-STATUS-NO-CLASS (owner 2026-12-18: "Show units in drop down which was there now I don't see at all"): a student enrolled
-- without a class yet (enrolment made at induction, no batch allocation) has no unit row, so the Qualification's unit status
-- drop-down showed "No unit row yet" and saving a status changed nothing. Now:
--  * enrolment_unit_status gives every unit the enrolment's intake when the unit has no row yet (the screen shows the drop-down);
--  * avetmiss_unit_results_save makes the unit row (the enrolment's intake, course and funding source, no class dates) when an
--    Admin / RTO Manager sets a status on a unit of that enrolment that has no row yet, then applies the status with every
--    existing check (activity dates, proof for Credit transfer / RPL, AVETMISS values). A refused save leaves no row behind.
--    Its delivery location is the student's batch room's, else the course's default room's (shown as automatic).
--    A later placement reuses the row (unit_enrolment_ensure); a unit with a result is never placed (PRIOR-UNITS).
--    Students whose units come from aXcelerate are refused with their own message (their rows come from the import).
-- AVETMISS: the row is written through lms_unit_students and its existing triggers (codes, required fields, dates, reported period).
-- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): a status set on a unit without a row makes the row; no configurable value.

do $m$
declare d text; a text; n integer;
begin
 -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
 if md5((select prosrc from pg_proc where oid = 'public.enrolment_unit_status(uuid)'::regprocedure)) not like 'ad7c616f%' then
  raise exception 'enrolment_unit_status changed since this migration was written: re-read it first.';
 end if;
 -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
 d := pg_get_functiondef('public.enrolment_unit_status(uuid)'::regprocedure);
 a := $a$'intakeId', (select r.intake_id from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1),$a$;
 -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'enrolment_unit_status anchor: %', n; end if;
 d := replace(d, a, $b$-- UNIT-STATUS-NO-CLASS (owner 2026-12-18): a unit without a row yet takes the enrolment's intake (the status save makes the row)
      -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
      'intakeId', coalesce((select r.intake_id from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1), e.intake_id),$b$);
 execute d;

 if md5((select prosrc from pg_proc where oid = 'public.avetmiss_unit_results_save(jsonb)'::regprocedure)) not like '2fd12a95%' then
  raise exception 'avetmiss_unit_results_save changed since this migration was written: re-read it first.';
 end if;
 d := pg_get_functiondef('public.avetmiss_unit_results_save(jsonb)'::regprocedure);
 a := 'declare r jsonb; v_n integer := 0;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'avetmiss_unit_results_save declare anchor: %', n; end if;
 -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
 d := replace(d, a, 'declare v_enr public.intake_enrolments; r jsonb; v_n integer := 0;');
 a := $a$  v_changed := r ? 'outcome';$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'avetmiss_unit_results_save anchor: %', n; end if;
 d := replace(d, a, $b$  v_changed := r ? 'outcome';
  -- UNIT-STATUS-NO-CLASS (owner 2026-12-18): a status set on a unit of the enrolment that has no row yet (no class) makes the row first;
  -- the checks below (proof) and the row's triggers (dates, AVETMISS values) then apply as for any row.
  if r ? 'outcome' and nullif(r->>'outcome', '') is not null and nullif(r->>'outcome', '') <> '__auto'
     and not exists (select 1 from public.lms_unit_students l
                      where l.intake_id = (r->>'intakeId')::uuid and l.unit_id = r->>'unitId' and l.student_id = (r->>'studentId')::uuid) then
   v_enr := null;
   select e.* into v_enr from public.intake_enrolments e
    where e.intake_id = (r->>'intakeId')::uuid and e.student_id = (r->>'studentId')::uuid and e.archived_at is null
    order by (e.status in ('cancelled', 'withdrawn', 'completed')), e.enrolled_on desc nulls last limit 1;
   if v_enr.id is not null and v_enr.course_id is not null
      and exists (select 1 from public.cms_course_units cu where cu.id = r->>'unitId' and cu.course_id = v_enr.course_id and cu.archived_at is null)
      and not exists (select 1 from public.lms_unit_students w where w.student_id = v_enr.student_id and w.course_id = v_enr.course_id and w.unit_id = r->>'unitId') then
    if not public.unit_enrolment_from_skyline_allowed(v_enr.student_id) then
     -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
     raise exception 'This student''s units come from aXcelerate: set the status there, or once the unit has been imported.' using errcode = '23514';
    end if;
    insert into public.lms_intake_students(intake_id, student_id) values (v_enr.intake_id, v_enr.student_id) on conflict do nothing;
    -- delivery location (NAT00120): the student's batch room, else the course's default room (a status save may still name its own)
    insert into public.lms_unit_students(intake_id, unit_id, student_id, course_id, funding_source_code, location_id, location_is_auto)
    select v_enr.intake_id, r->>'unitId', v_enr.student_id, v_enr.course_id, v_enr.funding_source_code, x.loc, x.loc is not null
    from (select coalesce(
      (select c.location_id from public.batch_students bs join public.intake_batches b on b.id = bs.batch_id join public.classrooms c on c.id = b.room_id
        -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
        where bs.enrolment_id = v_enr.id and bs.archived_at is null and c.location_id is not null order by bs.assigned_at desc nulls last limit 1),
      (select c.location_id from public.course_default_rooms d join public.classrooms c on c.id = d.room_id
        -- rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): kept as written (guard or unchanged body); no configurable value.
        where d.course_id = v_enr.course_id and c.location_id is not null order by c.name, c.id limit 1)) loc) x;
   end if;
  end if;$b$);
 execute d;
end $m$;
