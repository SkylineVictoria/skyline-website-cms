-- ANON-FUNCTION-CLOSE-23 (owner 2026-12-22: "Close the 24 internal functions. Prove no public page, signing link, payment page, survey,
-- sign-up or webhook reaches them. Then release, and remove them from the approved list."): 23 database functions (course_prereq_options stays open: the application form reads PreReq choices signed out, continuous_enrolment 240) that read tables
-- with the owner's rights and no caller check are closed to signed-out and signed-in callers; service_role keeps them.
-- Proof (hosted, 2026-12-22): none is called by the frontend, an Edge Function, a script or a webhook (word search); every one of the 60
-- calling functions runs with the owner's rights and is owned by postgres (so it keeps working); no table rule, view, default, check
-- or index uses them. None returns personal data (course facts, yes / no answers, intake group titles, email branding).
-- Tests: supabase/tests/phase2_authorization_red.sql (approved list without them; signed-in check).
-- rules-register: ANON-FUNCTION-BLOCK
begin;

-- rule-policy: security anon-function-block 2026-12-22 owner (ANON-FUNCTION-BLOCK): internal database functions cannot be called directly without the right access.
revoke all on function public.batch_is_soft(uuid) from public, anon, authenticated;
revoke all on function public.class_session_soft_x(uuid, uuid, text, date) from public, anon, authenticated;
revoke all on function public.course_break_day(text, date) from public, anon, authenticated;
revoke all on function public.course_fee_gst_cents(text, uuid) from public, anon, authenticated;
revoke all on function public.course_fee_total_cents(text, uuid) from public, anon, authenticated;
revoke all on function public.course_join_options_intake(text) from public, anon, authenticated;
revoke all on function public.course_master_locked(text) from public, anon, authenticated;
revoke all on function public.course_master_plan_end(text) from public, anon, authenticated;
revoke all on function public.course_master_starts(uuid) from public, anon, authenticated;
revoke all on function public.course_prereq_source_needed(text) from public, anon, authenticated;
revoke all on function public.course_prereq_source_ready(text) from public, anon, authenticated;
revoke all on function public.course_prereq_voe_available(text) from public, anon, authenticated;
revoke all on function public.course_prereq_voe_source(text) from public, anon, authenticated;
revoke all on function public.course_scope_ended(text) from public, anon, authenticated;
revoke all on function public.course_scope_message(text) from public, anon, authenticated;
revoke all on function public.email_brand(uuid) from public, anon, authenticated;
revoke all on function public.intake_group_can_send(uuid) from public, anon, authenticated;
revoke all on function public.intake_group_nickname(uuid) from public, anon, authenticated;
revoke all on function public.intake_group_title(uuid) from public, anon, authenticated;
revoke all on function public.intake_is_soft(uuid) from public, anon, authenticated;
revoke all on function public.room_free_x(uuid, date, time without time zone, time without time zone) from public, anon, authenticated;
revoke all on function public.tenant_role_permission(uuid, text, text) from public, anon, authenticated;
revoke all on function public.unit_block_has_students(uuid) from public, anon, authenticated;

grant execute on function public.batch_is_soft(uuid) to service_role;
grant execute on function public.class_session_soft_x(uuid, uuid, text, date) to service_role;
grant execute on function public.course_break_day(text, date) to service_role;
grant execute on function public.course_fee_gst_cents(text, uuid) to service_role;
grant execute on function public.course_fee_total_cents(text, uuid) to service_role;
grant execute on function public.course_join_options_intake(text) to service_role;
grant execute on function public.course_master_locked(text) to service_role;
grant execute on function public.course_master_plan_end(text) to service_role;
grant execute on function public.course_master_starts(uuid) to service_role;
grant execute on function public.course_prereq_source_needed(text) to service_role;
grant execute on function public.course_prereq_source_ready(text) to service_role;
grant execute on function public.course_prereq_voe_available(text) to service_role;
grant execute on function public.course_prereq_voe_source(text) to service_role;
grant execute on function public.course_scope_ended(text) to service_role;
grant execute on function public.course_scope_message(text) to service_role;
grant execute on function public.email_brand(uuid) to service_role;
grant execute on function public.intake_group_can_send(uuid) to service_role;
grant execute on function public.intake_group_nickname(uuid) to service_role;
grant execute on function public.intake_group_title(uuid) to service_role;
grant execute on function public.intake_is_soft(uuid) to service_role;
grant execute on function public.room_free_x(uuid, date, time without time zone, time without time zone) to service_role;
grant execute on function public.tenant_role_permission(uuid, text, text) to service_role;
grant execute on function public.unit_block_has_students(uuid) to service_role;

commit;
