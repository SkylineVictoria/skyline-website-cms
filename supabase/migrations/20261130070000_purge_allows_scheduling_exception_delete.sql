-- STUDENT-DELETE (2026-11-30, owner: Delete HIMANI PATEL refused 'We could not delete this student.'): the confirmed student delete
-- (admin_student_delete_all -> admin_student_purge, which sets skyline.purging_student) was refused by the scheduling exception guard
-- ("A scheduling exception is kept as history. Resolve it instead."). Like the batch allocation and student break guards
-- (20261129320000), it now lets a delete through only for the student being purged; every other delete is still refused.
do $$
declare d text;
 a text := 'if tg_op = ''DELETE'' then raise exception ''A scheduling exception is kept as history. Resolve it instead.'' using errcode = ''23503''; end if;';
begin
 d := pg_get_functiondef('public.scheduling_exceptions_guard()'::regprocedure);
 if position(a in d) = 0 then raise exception 'anchor: scheduling_exceptions_guard'; end if;
 d := replace(d, a,
  'if tg_op = ''DELETE'' then
  if exists (select 1 from public.intake_enrolments en where en.id = old.enrolment_id and en.student_id::text = coalesce(current_setting(''skyline.purging_student'', true), '''')) then return old; end if;
  raise exception ''A scheduling exception is kept as history. Resolve it instead.'' using errcode = ''23503'';
 end if;');
 execute d;
end $$;
