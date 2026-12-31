-- MULTI-TENANT: tidy grants. These helpers are used only by other database functions, never by a screen or an edge function, so nobody calls them
-- directly any more; the functions that use them work as before. The pay periods on "My team" are listed only for people who work here.
-- rules-register: none internal helpers only, nothing a person can do changes
do $m$
declare s text; src text := pg_get_functiondef('public.hr_my_team()'::regprocedure); a text := 'from hr.pay_schedules s where s.is_active)';
begin
 foreach s in array array[
   'acm_audience_ok(text,uuid,uuid)', 'acm_payment_readiness(uuid)', 'admissions_dob_outside_range(date)',
   'admissions_guest_categories(text,text[])', 'admissions_offer_accepted_states()', 'agency_business_holds_invites(uuid)',
   'agent_agreement_schedule(uuid)', 'agent_agreement_template()', 'agents_commission_check(numeric)', 'asm_attempts_range()',
   'asm_batch_window(uuid)', 'asm_effective_settings(uuid)', 'asm_late_grace_days(uuid)', 'asm_master_window(uuid,uuid)',
   'asm_reminder_ignored_states()', 'avetmiss_nat_is_test(uuid,uuid)', 'backup_class_given(text,date,time without time zone)',
   'backup_lost_names(uuid)', 'batch_bare_source(uuid)', 'batch_fill_staff(uuid,text,uuid)', 'batch_has_students(uuid)', 'batch_new_week(uuid)',
   'batch_week_check(uuid,jsonb)', 'batch_week_hold_reason(text,uuid,integer,time without time zone,time without time zone,uuid)',
   'catch_up_batch_finished(uuid)', 'catch_up_eligible(uuid,text)', 'catch_up_unit_hours_needed(uuid)',
   'class_session_clash(uuid,uuid,text,uuid,uuid,date,time without time zone,time without time zone)', 'class_session_trainer_ids(uuid,text)',
   'coe_week_cap_pairs(uuid[])', 'cohort_close_if_finished(uuid)', 'cohort_week_days(text,text,date,date)', 'course_has_students(text)',
   'course_import_setup(text,text)', 'course_master_block_problems(text,jsonb)', 'course_master_layout_blocks(text,date,jsonb)',
   'course_master_open_sides(text)', 'course_offer_end(uuid,date)', 'course_staff_off(text,text,uuid)', 'course_trainer_ok(text,uuid)',
   'delivery_last_day(uuid,text)', 'delivery_sessions(uuid,text)', 'delivery_unit_numbers(uuid)', 'enrolment_calendar(uuid)',
   'enrolment_class_slots(uuid)', 'enrolment_on_catch_up(uuid)', 'enrolment_open_pause(uuid)', 'enrolment_paused_on(uuid,date)',
   'finance_credit_note_creditable(uuid)', 'finance_credit_note_json(uuid)', 'finance_fee_charge_json(uuid)',
   'finance_offer_discount_problem(numeric)', 'finance_payment_unallocated(payments)', 'finance_working_day(date)',
   'hr.employment_type_allowed(text,boolean)', 'hr.employment_type_message(boolean)', 'hr.employment_types_allowed(boolean)',
   'hr.pay_frequencies_allowed()', 'hr.pay_frequency_message()', 'hr.staff_reapply_open(uuid)', 'hr_trainer_needs_courses(uuid)',
   'imported_cohort_for(text,text)', 'imported_place(uuid)', 'imported_place_safe(uuid)', 'inherit_sign_batch_unit(uuid,date)',
   'lms_day_part_time(text,boolean)', 'master_hours_rule_on(text)', 'payment_course_end(text,date)', 'payment_loo_tuition(uuid)',
   'payment_plan_library_instalments(uuid)', 'payment_plan_request_activation(uuid,text,text,text)', 'portal_admin_branch()',
   'prereq_class_clash(uuid)', 'prereq_class_sessions(date,date,text)', 'prereq_made_runs(text,text)', 'prereq_master_rows_auto_json(text,text)',
   'prereq_run_target(text,text,date)', 'prereq_run_used(uuid,integer)', 'prereq_week_json(text,text,uuid)',
   'qualification_return_request_json(qualification_return_requests)', 'qualification_root_enrolment(uuid)', 'qualification_start_on(uuid)',
   'rto_class_session_clashes(uuid)', 'rto_holiday_on(date)', 'rto_prereq_ready(uuid,text[],text[])', 'rto_unit_requires_all(text)',
   'session_trainer_ids(uuid,uuid,text)', 'student_prereq_state(uuid,text,text)', 'student_records_kept(uuid)',
   'student_set_test(uuid,boolean,text)', 'student_study_calendar(uuid,text)', 'support_category_allowed(text)', 'support_priority_default_key()',
   'tenancy.own_mail_pattern()', 'unit_completion_needs(uuid)', 'unit_content_unit_exists(text)', 'unit_required_hours(text)'] loop
  if to_regprocedure(s) is null then raise exception 'MULTI-TENANT: % is not here', s; end if;
  execute format('revoke all on function %s from public, anon, authenticated', s);
 end loop;
 if (length(src) - length(replace(src, a, ''))) / length(a) <> 1 then raise exception 'MULTI-TENANT: the pay periods were not found once in hr_my_team'; end if;
 execute replace(src, a, 'from hr.pay_schedules s where s.is_active and (v_admin or v_me is not null))');
end $m$;
select tenancy.hand_over();
