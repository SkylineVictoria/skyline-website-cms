-- ANON-FUNCTION-BLOCK (owner 2026-12-22: "Block a function without waiting for me only if no public page, signing link, payment page,
-- survey, sign-up or webhook uses it, and prove that with tests. Release it separately."): eleven database functions that anyone
-- could call through the API without signing in (and any signed-in user) are closed to direct calls. None is called by a page,
-- a link page, a payment page, a survey, the application sign-up, an Edge Function or a webhook: each is used only inside other
-- functions that run with the database owner's rights (all owned by postgres), which keep working; service_role keeps access.
-- Proof: supabase/tests/phase2_authorization_red.sql (signed-out and signed-in callers refused) and the suites that run the
-- calling flows (application_student_signs, student_payments, continuous_enrolment) unchanged.
-- rules-register: ANON-FUNCTION-BLOCK
begin;

-- rule-policy: security anon-function-block 2026-12-22 owner (ANON-FUNCTION-BLOCK): internal database functions cannot be called directly without the right access.
revoke all on function public.intake_group_contact(text, uuid) from public, anon, authenticated;
revoke all on function public.payment_scholarship_json(uuid, boolean) from public, anon, authenticated;
revoke all on function public.payment_scholarship_rows(uuid, bigint, text, uuid[]) from public, anon, authenticated;
revoke all on function public.payment_scholarship_total(uuid) from public, anon, authenticated;
revoke all on function public.payment_scholarship_credited(uuid) from public, anon, authenticated;
revoke all on function public.intake_group_row(public.intake_groups) from public, anon, authenticated;
revoke all on function public.intake_group_ensure(uuid) from public, anon, authenticated;
revoke all on function public.support_mail_send() from public, anon, authenticated;
revoke all on function public.session_trainers_json(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.course_scope_continuing(text, uuid) from public, anon, authenticated;
revoke all on function public.portal_next_application_reference() from public, anon, authenticated;
-- the application reference counter (SLIT-YYYY-NNNN) is used only by portal_next_application_reference
revoke all on sequence public.enrollment_application_ref_seq from public, anon, authenticated;

grant execute on function public.intake_group_contact(text, uuid) to service_role;
grant execute on function public.payment_scholarship_json(uuid, boolean) to service_role;
grant execute on function public.payment_scholarship_rows(uuid, bigint, text, uuid[]) to service_role;
grant execute on function public.payment_scholarship_total(uuid) to service_role;
grant execute on function public.payment_scholarship_credited(uuid) to service_role;
grant execute on function public.intake_group_row(public.intake_groups) to service_role;
grant execute on function public.intake_group_ensure(uuid) to service_role;
grant execute on function public.support_mail_send() to service_role;
grant execute on function public.session_trainers_json(uuid, uuid, text) to service_role;
grant execute on function public.course_scope_continuing(text, uuid) to service_role;
grant execute on function public.portal_next_application_reference() to service_role;
grant usage, select on sequence public.enrollment_application_ref_seq to service_role;

commit;
