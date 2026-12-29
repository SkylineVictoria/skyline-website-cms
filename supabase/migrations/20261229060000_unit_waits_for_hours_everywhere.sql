-- UNIT-WAITS-FOR-HOURS (owner task SQL-SUITES-GREEN-3, 2026-12-29)
-- Real bug found by assessment_management once its fixture ran to the end. CLASS-DELIVERY (owner 2026-12-02: "a unit is completed only when
-- SLIT has taught the subject for the required days and the assessment is done"): a Competent result with office use done waits
-- (unit_delivery_waits) until the unit's RTO hours are delivered. Only the AVETMISS outcome waited. ALL-UNITS-COMPLETES (2026-12-18) and the
-- certificate list read the trainer's result itself, so a student whose last unit still waited for hours was marked Completed, could be
-- given the certificate, and left the batch the missing classes would have come from; NAT00130 would report the program as finished while
-- NAT00120 still reported the unit as continuing.
-- Fix: while a result waits for hours the unit is not finished, wherever that is asked (public.student_unit_satisfied,
-- public.course_completion_units, public.qualification_units). When the hours are delivered the result is applied as before and everything
-- follows by itself; the unit's date is then its AVETMISS end date (the later of the marking date and the last delivered class).
-- No data is changed. rules-register: CLASS-DELIVERY
do $patch$
declare
  v_def text; r record; v_n integer;
begin
  for r in select * from (values
    ('public.student_unit_satisfied(uuid,text,text)', 1, 'where x.outcome = ''C''',
     -- rule-policy: technical sql-suites-green-3 2026-12-29 owner (SQL-SUITES-GREEN-3): a result that waits for class hours is not finished (fixed rule CLASS-DELIVERY, 2026-12-02); no configurable value.
     'where x.outcome = ''C'' and not exists (select 1 from public.unit_delivery_waits w where w.outcome_id = x.id and w.released_at is null) /* UNIT-WAITS-FOR-HOURS */'),
    ('public.course_completion_units(uuid)', 1, 'left join lateral (select z.outcome, z.signed_at from public.asm_unit_outcomes z',
     'left join lateral (select z.id, z.outcome, z.signed_at from public.asm_unit_outcomes z'),
    -- rule-policy: technical sql-suites-green-3 2026-12-29 owner (SQL-SUITES-GREEN-3): a result that waits for class hours is not finished (fixed rule CLASS-DELIVERY, 2026-12-02); no configurable value.
    ('public.course_completion_units(uuid)', 2, 'where ou.outcome_id = z.id and ou.status <> ''done'')',
     'where ou.outcome_id = z.id and ou.status <> ''done'') and not exists (select 1 from public.unit_delivery_waits w where w.outcome_id = z.id and w.released_at is null) /* UNIT-WAITS-FOR-HOURS */'),
    ('public.course_completion_units(uuid)', 3, '''date'', coalesce(',
     '''date'', coalesce(case when exists (select 1 from public.unit_delivery_waits w where w.outcome_id = o.id) then (select max(x3.actual_end_date) from public.lms_unit_students x3 where x3.student_id = e.student_id and x3.unit_id = un.unit_id) end, '),
    ('public.qualification_units(uuid)', 1, 'left join lateral (select z.outcome, z.signed_at from public.asm_unit_outcomes z',
     'left join lateral (select z.id, z.outcome, z.signed_at from public.asm_unit_outcomes z'),
    ('public.qualification_units(uuid)', 2, '(o.outcome is not null or (',
     -- rule-policy: technical sql-suites-green-3 2026-12-29 owner (SQL-SUITES-GREEN-3): a result that waits for class hours is not finished (fixed rule CLASS-DELIVERY, 2026-12-02); no configurable value.
     '((o.outcome is not null and not exists (select 1 from public.unit_delivery_waits w where w.outcome_id = o.id and w.released_at is null) /* UNIT-WAITS-FOR-HOURS */) or (')
   ) x(fn, step, old, new) order by fn, step loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    if strpos(v_def, r.new) > 0 then continue; end if;
    v_n := (length(v_def) - length(replace(v_def, r.old, ''))) / length(r.old);
    -- rule-policy: technical sql-suites-green-3 2026-12-29 owner (SQL-SUITES-GREEN-3): a result that waits for class hours is not finished (fixed rule CLASS-DELIVERY, 2026-12-02); no configurable value.
    if v_n <> 1 then raise exception 'UNIT-WAITS-FOR-HOURS: % is not the version this change was written for (step %, % matches).', r.fn, r.step, v_n; end if;
    execute replace(v_def, r.old, r.new);
  end loop;
end
$patch$;
