-- LMS-RESTRUCTURE phase 1 follow-up: the compliance read helpers and the audit trigger function kept the default PUBLIC execute grant, so anonymous
-- callers could run them. Only signed-in users may read settings; the trigger function is never called directly.
revoke all on function public.compliance_int(text, integer), public.compliance_num(text, numeric), public.compliance_text(text, text) from public;
grant execute on function public.compliance_int(text, integer), public.compliance_num(text, numeric), public.compliance_text(text, text) to authenticated;
revoke all on function public.lms_audit_log_append_only() from public, anon, authenticated;
