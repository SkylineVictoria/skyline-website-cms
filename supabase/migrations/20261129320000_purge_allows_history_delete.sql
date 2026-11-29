-- TESTING delete, Students list: the confirmed student delete (admin_student_delete_all -> admin_student_purge, which sets skyline.purging_student) was
-- refused with HTTP 409 by the history guards of the new model ("a batch allocation / a student break cannot be deleted"). Those two guards now let a
-- delete through only for the student being purged, exactly like the existing allocation guard; every other delete is still refused.
do $$
declare d text;
begin
 d := pg_get_functiondef('public.batch_allocations_guard()'::regprocedure);
 if position('if tg_op = ''DELETE'' then raise exception ''A batch allocation is history and cannot be deleted. Release it instead.'' using errcode = ''23503''; end if;' in d) = 0 then raise exception 'anchor1'; end if;
 d := replace(d, 'if tg_op = ''DELETE'' then raise exception ''A batch allocation is history and cannot be deleted. Release it instead.'' using errcode = ''23503''; end if;',
  'if tg_op = ''DELETE'' then
  if exists (select 1 from public.intake_enrolments en where en.id = old.enrolment_id and en.student_id::text = coalesce(current_setting(''skyline.purging_student'', true), '''')) then return old; end if;
  raise exception ''A batch allocation is history and cannot be deleted. Release it instead.'' using errcode = ''23503'';
 end if;');
 execute d;
 d := pg_get_functiondef('public.student_breaks_guard()'::regprocedure);
 if position('if tg_op = ''DELETE'' then raise exception ''A student break is part of the enrolment history and cannot be deleted. Cancel it instead.'' using errcode = ''23503''; end if;' in d) = 0 then raise exception 'anchor2'; end if;
 d := replace(d, 'if tg_op = ''DELETE'' then raise exception ''A student break is part of the enrolment history and cannot be deleted. Cancel it instead.'' using errcode = ''23503''; end if;',
  'if tg_op = ''DELETE'' then
  if exists (select 1 from public.intake_enrolments en where en.id = old.enrolment_id and en.student_id::text = coalesce(current_setting(''skyline.purging_student'', true), '''')) then return old; end if;
  raise exception ''A student break is part of the enrolment history and cannot be deleted. Cancel it instead.'' using errcode = ''23503'';
 end if;');
 execute d;
end $$;
