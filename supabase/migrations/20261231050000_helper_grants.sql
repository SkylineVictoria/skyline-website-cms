-- HELPER-GRANTS: tidy grants of functions that only other database functions use; "My team" lists pay periods for Admins and staff.
-- rules-register: none grants of internal functions, changes no rule
do $m$
declare s text; src text := pg_get_functiondef('public.hr_my_team()'::regprocedure); a text := 'order by s.name)';
begin
 foreach s in array array[
   'acm_payment_readiness(uuid)', 'agency_awaiting_agreement(uuid)', 'agency_business_holds_invites(uuid)', 'agency_gate_reason(agencies)',
   'agency_is_operational(uuid)', 'agency_onboarding_label(uuid)', 'application_cancelled_qualification(uuid)', 'application_student_active(uuid)',
   'asm_attempt_date_rule(uuid)', 'asm_batch_window(uuid)', 'asm_effective_settings(uuid)', 'asm_late_allowed(uuid)', 'asm_late_grace_days(uuid)',
   'asm_late_until_for(uuid,uuid)', 'asm_master_window(uuid,uuid)', 'asm_office_pending(uuid)', 'avetmiss_nat_is_test(uuid,uuid)',
   'backup_lost_names(uuid)', 'batch_bare_source(uuid)', 'batch_course(uuid)', 'batch_fill_staff(uuid,text,uuid)', 'batch_has_students(uuid)',
   'batch_holds_resources(uuid)', 'batch_new_week(uuid)', 'batch_side(uuid)', 'batch_staff_ready(uuid)', 'batch_week_check(uuid,jsonb)',
   'batch_week_hold_reason(text,uuid,integer,time without time zone,time without time zone,uuid)', 'catch_up_batch_finished(uuid)',
   'catch_up_eligible(uuid,text)', 'catch_up_unit_hours_needed(uuid)', 'class_delivered(uuid,date)',
   'class_session_clash(uuid,uuid,text,uuid,uuid,date,time without time zone,time without time zone)', 'class_session_trainer_ids(uuid,text)',
   'class_trainer_off(uuid)', 'coe_student_week_hours(uuid,date)', 'coe_week_cap_pairs(uuid[])', 'cohort_close_if_finished(uuid)',
   'cohort_week_days(text,text,date,date)', 'cohort_week_intake(text,text)', 'course_has_students(text)', 'course_import_setup(text,text)',
   'course_offer_end(uuid,date)', 'course_staff_off(text,text,uuid)', 'course_trainer_ok(text,uuid)', 'delivery_hours(uuid,text)',
   'delivery_last_day(uuid,text)', 'delivery_sessions(uuid,text)', 'delivery_short(uuid,text)', 'delivery_unit_numbers(uuid)',
   'enrolment_calendar(uuid)', 'enrolment_class_slots(uuid)', 'enrolment_on_catch_up(uuid)', 'enrolment_open_pause(uuid)',
   'enrolment_paused_on(uuid,date)', 'enrolment_unit_batch(uuid,text,date)', 'finance_approval_json(text,uuid)', 'finance_credit_cents(uuid)',
   'finance_credit_note_creditable(uuid)', 'finance_credit_note_json(uuid)', 'finance_fee_charge_json(uuid)', 'finance_payment_unallocated(payments)',
   'finance_reserved_cents(uuid)', 'hr_trainer_needs_courses(uuid)', 'imported_cohort_for(text,text)', 'imported_place(uuid)',
   'imported_place_safe(uuid)', 'inherit_sign_batch_unit(uuid,date)', 'payment_enrolment_paused(uuid)', 'payment_loo_tuition(uuid)',
   'payment_plan_checks(uuid)', 'payment_plan_library_instalments(uuid)', 'payment_scholarship_shown_total(uuid)',
   'payment_template_json(uuid,boolean)', 'payment_variation_check(uuid,jsonb)', 'prereq_class_clash(uuid)', 'prereq_class_sessions(date,date,text)',
   'prereq_made_runs(text,text)', 'prereq_master_runs(uuid)', 'prereq_run_used(uuid,integer)', 'prereq_week_json(text,text,uuid)',
   'qualification_root_enrolment(uuid)', 'qualification_start_on(uuid)', 'qualification_waits_induction(uuid)', 'room_last_for(uuid)',
   'rto_class_session_clashes(uuid)', 'rto_prereq_ready(uuid,text[],text[])', 'session_trainer_ids(uuid,uuid,text)',
   'student_prereq_state(uuid,text,text)', 'student_records_kept(uuid)', 'student_set_test(uuid,boolean,text)', 'student_study_calendar(uuid,text)',
   'trainer_last_for(uuid)', 'unit_batch_has_students(uuid)', 'unit_completion_needs(uuid)'] loop
  if to_regprocedure(s) is null then raise exception 'HELPER-GRANTS: % is not here', s; end if;
  execute format('revoke all on function %s from public, anon, authenticated', s);
 end loop;
 if (length(src) - length(replace(src, a, ''))) / length(a) <> 1 then raise exception 'HELPER-GRANTS: hr_my_team is not as expected'; end if;
 execute replace(src, a, a || ' filter (where v_admin or v_me is not null)');
end $m$;
