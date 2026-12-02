-- ENROLMENT-UNIT-STATUS-EDIT (owner 2026-12-02: "not read only: a status column with a drop-down of every possible status, editable by an
-- admin"): enrolment_unit_status also returns the unit row's intake, so the Qualification / Enrolment screen saves the chosen status
-- through avetmiss_unit_results_save (Admin / RTO Manager; the unit row's AVETMISS triggers check the code, dates and evidence).
begin;

create function pg_temp.us_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical enrolment-unit-status 2026-12-02 owner (ENROLMENT-UNIT-STATUS-EDIT): the unit row's intake for the status drop-down; no configurable value.
 d := pg_get_functiondef('public.enrolment_unit_status(uuid)'::regprocedure);
 d := pg_temp.us_patch('enrolment_unit_status', d,
   '''unitRow'', exists (select 1 from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id)))',
   '''unitRow'', exists (select 1 from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id),
      ''intakeId'', (select r.intake_id from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1)))');
 execute d;
end $patch$;

commit;
