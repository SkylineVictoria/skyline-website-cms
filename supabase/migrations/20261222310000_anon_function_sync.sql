-- ANON-FUNCTION-GUARD (owner 2026-12-22): the repo matches hosted for three functions that hosted already closed to signed-out callers
-- (hosted: postgres, authenticated and service_role may run them; anon and public may not), so a fresh replay of the migrations gives the
-- same list as hosted and the guard in supabase/tests/phase2_authorization_red.sql holds there too. On hosted this changes nothing.
-- rules-register: ANON-FUNCTION-BLOCK
begin;

-- rule-policy: security anon-function-block 2026-12-22 owner (ANON-FUNCTION-BLOCK): internal database functions cannot be called directly without the right access.
revoke all on function public.hr_staff_document_add(text, text, text, text, integer, date, uuid) from public, anon;
revoke all on function public.intake_group_name(uuid) from public, anon;
revoke all on function public.intake_has_group(uuid) from public, anon;
grant execute on function public.hr_staff_document_add(text, text, text, text, integer, date, uuid) to authenticated, service_role;
grant execute on function public.intake_group_name(uuid) to authenticated, service_role;
grant execute on function public.intake_has_group(uuid) to authenticated, service_role;

commit;
