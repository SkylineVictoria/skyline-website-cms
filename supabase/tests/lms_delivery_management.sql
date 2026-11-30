-- Local-only fixtures for the cohort and unit-batch management commands.
begin;
do $$ begin
  if (select system_identifier from pg_control_system()) = 7692130048193495360
    and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then
    raise exception 'Run this suite against the local lab.';
  end if;
end $$;

select plan(10);

create temp table delivery_results(name text, passed boolean);

do $suite$
declare
  staff_id uuid := gen_random_uuid();
  course_code text := 'zz-delivery-' || left(gen_random_uuid()::text, 8);
  intake uuid;
  cohort uuid;
  inherited uuid;
  override_batch uuid;
  scheduled_class uuid;
  protected_class uuid;
  delivery_date date := public.course_intake_today() + 30;
  preview jsonb;
  rejected boolean;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data, aud, role)
    values (staff_id, course_code || '@example.test', now(), '{}', 'authenticated', 'authenticated');
  insert into public.cms_users(id, name, email, role, status, auth_user_id, must_change_password)
    values (course_code, 'ZZ Delivery manager', course_code || '@example.test', 'Admin', 'Active', staff_id, false);

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.lms_delivery_delete('unit_batch', gen_random_uuid());
    rejected := false;
  exception when insufficient_privilege then rejected := true;
  end;
  insert into delivery_results values ('a non-manager cannot preview deletion', rejected);
  insert into delivery_results values ('anonymous callers cannot execute delivery deletion',
    not has_function_privilege('anon', 'public.lms_delivery_delete(text, uuid, jsonb)', 'EXECUTE'));

  perform set_config('request.jwt.claim.sub', staff_id::text, true);
  insert into public.cms_courses(id, slug, delivery_mode_identifier, predominant_delivery_mode)
    values (course_code, course_code, 'YNN', 'I');
  insert into public.cms_course_units(id, course_id, code, name, slit_hours, field_of_education_code, vet_flag)
    values (course_code || '-one', course_code, 'ZZDM01', 'Delivery test unit one', 20, '080301', true),
           (course_code || '-two', course_code, 'ZZDM02', 'Delivery test unit two', 20, '080301', true);
  insert into public.course_intakes(course_id, start_date) values (course_code, delivery_date) returning id into intake;
  insert into public.intake_batches(intake_id, course_id, code, name, capacity, start_date, end_date)
    values (intake, course_code, 'CTEST', 'Original cohort', 20, delivery_date, delivery_date + 14) returning id into cohort;

  insert into public.intake_batch_units(batch_id, course_id, unit_id, start_date, end_date, capacity)
    values (cohort, course_code, course_code || '-one', delivery_date, delivery_date + 5, 20) returning id into inherited;
  insert into public.intake_batch_units(batch_id, course_id, unit_id, start_date, end_date, capacity)
    values (cohort, course_code, course_code || '-two', delivery_date + 7, delivery_date + 14, 10) returning id into override_batch;
  insert into public.class_sessions(batch_id, unit_batch_id, unit_id, session_date, start_time, end_time, session_type, status)
    values (cohort, inherited, course_code || '-one', delivery_date, '09:00', '11:00', 'theory', 'scheduled') returning id into scheduled_class;

  preview := public.lms_delivery_delete('cohort', cohort);
  insert into delivery_results values ('cohort preview describes both unit batches and the class',
    preview->>'unitBatches' = '2' and preview->>'sessions' = '1' and preview->'blockers' = '[]'::jsonb);
  insert into delivery_results values ('preview leaves the class and both batches in place',
    exists (select 1 from public.class_sessions where id = scheduled_class)
    and (select count(*) from public.intake_batch_units where batch_id = cohort) = 2);

  perform public.cohort_update(cohort, 'Renamed cohort', 24);
  insert into delivery_results values ('cohort edits update inherited seats and retain the unit override',
    (select name = 'Renamed cohort' and capacity = 24 from public.intake_batches where id = cohort)
    and (select capacity = 24 from public.intake_batch_units where id = inherited)
    and (select capacity = 10 from public.intake_batch_units where id = override_batch));

  preview := public.lms_delivery_delete('unit_batch', inherited);
  update public.class_sessions set end_time = '12:00' where id = scheduled_class;
  begin
    perform public.lms_delivery_delete('unit_batch', inherited, preview - 'blockers');
    rejected := false;
  exception when serialization_failure then rejected := true;
  end;
  insert into delivery_results values ('a schedule change requires a fresh preview even when the counts match', rejected);

  preview := public.lms_delivery_delete('unit_batch', inherited);
  perform public.lms_delivery_delete('unit_batch', inherited, preview - 'blockers');
  insert into delivery_results values ('unit-batch deletion keeps its cohort and sibling',
    exists (select 1 from public.intake_batches where id = cohort)
    and exists (select 1 from public.intake_batch_units where id = override_batch)
    and not exists (select 1 from public.intake_batch_units where id = inherited)
    and not exists (select 1 from public.class_sessions where id = scheduled_class));

  preview := public.lms_delivery_delete('cohort', cohort);
  perform public.lms_delivery_delete('cohort', cohort, preview - 'blockers');
  insert into delivery_results values ('unused cohort deletion removes its remaining unit batch and keeps the default group',
    not exists (select 1 from public.intake_batches where id = cohort)
    and not exists (select 1 from public.intake_batch_units where id = override_batch)
    and public.intake_first_batch(intake) is not null);
  insert into delivery_results values ('delivery deletions are recorded in the LMS audit log',
    exists (select 1 from public.lms_audit_log where action = 'delivery_deleted' and entity_id = inherited::text)
    and exists (select 1 from public.lms_audit_log where action = 'delivery_deleted' and entity_id = cohort::text));

  insert into public.intake_batch_units(course_id, unit_id, batch_type, start_date, end_date)
    values (course_code, course_code || '-two', 'catchup', delivery_date + 15, delivery_date + 17) returning id into override_batch;
  insert into public.class_sessions(intake_id, unit_batch_id, unit_id, session_date, start_time, end_time, session_type, status)
    values (intake, override_batch, course_code || '-two', delivery_date + 15, '09:00', '11:00', 'theory', 'scheduled') returning id into protected_class;
  insert into public.class_session_changes(session_id, intake_id, kind) values (protected_class, intake, 'moved');
  preview := public.lms_delivery_delete('unit_batch', override_batch);
  begin
    perform public.lms_delivery_delete('unit_batch', override_batch, preview - 'blockers');
    rejected := false;
  exception when foreign_key_violation then rejected := true;
  end;
  insert into delivery_results values ('class history blocks deletion and is retained',
    rejected and jsonb_array_length(preview->'blockers') > 0
    and exists (select 1 from public.class_session_changes where session_id = protected_class));
end
$suite$;

select ok(passed, name) from delivery_results;
select * from finish();
rollback;
