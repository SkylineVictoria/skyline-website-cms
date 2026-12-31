-- MULTI-TENANT (owner 2026-12-31): "today" is the organisation's own day. These functions asked the server for its date, which is London's: in Melbourne it
-- was still yesterday until 11 in the morning (10 in winter), in Perth until 8. A student moved to another batch early in the day was recorded as having
-- left the day before, and lists that start today began with yesterday. Only the way today is worked out changes; no stored row is touched.
create or replace function public.institution_today() returns date language sql stable security definer set search_path to 'public' as $$ select (now() at time zone public.institution_tz())::date $$;
revoke all on function public.institution_today() from public, anon;
grant execute on function public.institution_today() to authenticated, service_role, tenant_definer, tenant_service;

do $m$
declare f text; p record; src text;
begin
 foreach f in array array[
  'hr.att_config', 'hr.leave_balances_json', 'hr.leave_type_json', 'hr.pay_periods_generate',
  'hr.payroll_apply_person', 'hr.staff_doc_summary', 'hr.staff_documents_problem', 'hr.staff_profiles_dob_guard',
  'public.abr_business_cache_put', 'public.acm_report_build', 'public.acm_sharing_withdrawn', 'public.admin_student_update',
  'public.admissions_dob_outside_range', 'public.application_document_carry_plan', 'public.asm_qual_convert', 'public.asm_qual_students_for_unit',
  'public.asm_qual_sync', 'public.avetmiss_answers_missing', 'public.avetmiss_field_errors', 'public.avetmiss_student_missing',
  'public.axcelerate_import_unit_results_apply', 'public.axcelerate_student_values', 'public.batch_allocations_coe_cap', 'public.batch_allocations_guard',
  'public.batch_change_options', 'public.batch_change_student_core', 'public.batch_create', 'public.batch_deactivate',
  'public.batch_filled', 'public.batch_make_with_student', 'public.batch_onfly_create', 'public.batch_resources_set',
  'public.batch_soft_sync', 'public.batch_students_coe_cap', 'public.booking_me', 'public.booking_room_availability',
  'public.booking_slots', 'public.booking_trainer_availability', 'public.catch_up_close_finished', 'public.catch_up_days_create',
  'public.catch_up_need', 'public.catch_up_place', 'public.catch_up_slots', 'public.catch_up_trim_to_hours',
  'public.catch_up_unit_edit', 'public.catch_up_unit_get', 'public.catch_up_unit_plan', 'public.catch_up_week_create',
  'public.class_reschedule_candidates', 'public.class_reschedule_from_here', 'public.class_reschedule_window', 'public.class_sessions_resources_after_insert',
  'public.cohort_change_start', 'public.cohort_create', 'public.cohort_detail', 'public.cohort_group_calendar',
  'public.cohort_group_create', 'public.cohort_group_unit_add', 'public.cohort_remove_member', 'public.cohorts_overview',
  'public.compliance_gov_review', 'public.course_import_setup', 'public.course_location_last_used', 'public.course_locations_refresh',
  'public.course_master_classes', 'public.course_trainer_last_taught', 'public.course_trainers_refresh', 'public.enrolment_full_calendar',
  'public.hr_admin_leave_adjust', 'public.hr_admin_leave_policy_save', 'public.hr_admin_onboarding_pay_save', 'public.hr_admin_schedule_save',
  'public.hr_admin_schedules', 'public.hr_admin_staff_activate_account', 'public.hr_admin_start_date_save', 'public.hr_admin_xero_ready_save',
  'public.hr_att_config_save', 'public.hr_leave_balances', 'public.hr_leave_list', 'public.hr_leave_my',
  'public.hr_my_team', 'public.hr_optional_holiday_list', 'public.hr_public_holidays', 'public.hr_staff_document_apply_extraction',
  'public.hr_svc_document_add', 'public.hr_svc_document_set_expiry', 'public.hr_svc_onboarding_submit', 'public.imported_cohort_for',
  'public.intake_class_times_to_classes', 'public.intake_group_no_clash', 'public.intake_roll_forward', 'public.issue_coe_voe',
  'public.parallel_batch_add', 'public.parallel_week_suggest', 'public.portal_resolve_access', 'public.prereq_batch_create',
  'public.prereq_chain_problem', 'public.prereq_chain_refit', 'public.prereq_class_clash', 'public.prereq_master_rows_auto',
  'public.prereq_units_cleanup', 'public.public_course_facts', 'public.room_bookings', 'public.rto_batch_json',
  'public.rto_batch_place', 'public.rto_class_sessions_generate', 'public.rto_course_flow', 'public.rto_course_json',
  'public.student_details_avetmiss_sync', 'public.trainer_bookings', 'public.trainers_week_hours'
 ] loop
  if not exists (select 1 from pg_proc x join pg_namespace n on n.oid = x.pronamespace where n.nspname || '.' || x.proname = f and x.prosrc ~* '\mcurrent_date\M') then raise exception 'MULTI-TENANT: % is not as expected', f; end if;
  for p in select x.oid, x.prosrc from pg_proc x join pg_namespace n on n.oid = x.pronamespace where n.nspname || '.' || x.proname = f and x.prosrc ~* '\mcurrent_date\M' loop
   src := pg_get_functiondef(p.oid);
   execute replace(src, p.prosrc, regexp_replace(p.prosrc, '\mcurrent_date\M', '(select public.institution_today())', 'gi'));
  end loop;
 end loop;
end $m$;

alter table public.intake_enrolments alter column enrolled_on set default public.institution_today();
alter table public.acm_agency_configs alter column effective_from set default public.institution_today();
alter table public.acm_sharing_authorisations alter column starts_on set default public.institution_today();
alter table public.acm_eligibility alter column effective_from set default public.institution_today();
select tenancy.hand_over();
