-- ASSIGN-DUPLICATE (owner, 2026-12-02: Assign batch failed with 'duplicate key value violates unique constraint "batch_students_live_key"').
-- Enrolling a student into an intake whose record is also the course's booked week (AUR30620 CoE today) already lists the student in that
-- batch (batch_students, role home) before cohort_add_member adds them; its insert then hit the live-row key. cohort_add_member now keeps the
-- existing live row (with the role it is given) instead of inserting a second. Nothing else changes; no data is touched.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.cohort_add_member(uuid,uuid,text,text,text)'::regprocedure);
 a := E' insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_cohort, case when p_role = ''home'' then null else p_unit end, p_role, current_date);';
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'cohort_add_member anchor: %', n; end if;
 d := replace(d, a, $r$ -- ASSIGN-DUPLICATE: a live row of this student in this batch (and unit) is kept, with this role
 update public.batch_students set role = p_role
  where enrolment_id = p_enrolment and batch_id = p_cohort and coalesce(unit_id, '') = coalesce(case when p_role = 'home' then null else p_unit end, '') and archived_at is null;
 if not found then
  insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_cohort, case when p_role = 'home' then null else p_unit end, p_role, current_date);
 end if;$r$);
 execute d;
end $p$;
