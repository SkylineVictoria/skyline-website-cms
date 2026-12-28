-- STUDIO-FUNCTION-HARDENING (owner 2026-12-28): five Document Studio helper functions could be called without signing in (they were
-- created without a revoke; phase2_authorization_red case 502). Every caller is a security definer function owned by postgres
-- (studio_docs, studio_rel, studio_issue_pack, studio_content_check, studio_template_check, studio_category_tokens,
-- studio_workflow_tokens and the trigger function studio_version_links), so it runs them as postgres; no policy, view, Edge Function or
-- screen calls them. No role therefore needs a grant of its own, and none is given. Only who may call them changes.
-- Down: grant execute on the five functions below to public, anon, authenticated, service_role.
-- rules-register: none only closes direct calls to five internal helper functions; what staff can do in Document Studio is the same
set local lock_timeout = '5s';
revoke all on function public.studio_application_tokens() from public, anon, authenticated, service_role;
revoke all on function public.studio_current_version(uuid) from public, anon, authenticated, service_role;
revoke all on function public.studio_ref_path(text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.studio_refs(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.studio_tokens(text) from public, anon, authenticated, service_role;
