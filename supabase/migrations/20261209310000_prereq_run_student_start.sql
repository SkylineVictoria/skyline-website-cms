-- Student start, batch logs (owner 2026-12-09, after 20261209300000). ZZ run of INDUCTION-OSHC: ZZ Offer Test signed the induction, the
-- induction and its PDF were stored, but the Qualification did not start (task "Induction done: placement needs attention": "Sign in to
-- the CMS first."). The start runs in the student's session (skyline_private.induction_record sets qualification.system = on) and its
-- batch steps (PreReq run made on demand: prereq_run_ensure; rooms / trainers released: batch_soft_sync; and others) log through
-- lms_audit, which refused every caller who is not CMS staff. 20261209020000 fixed one such log row by writing it directly; the batch
-- steps added since brought the refusal back.
-- lms_audit now also writes the row inside that system chain (qualification.system = on, set only by database functions with set_config;
-- the API cannot set it). A non-staff caller who calls lms_audit directly is still refused. Nothing else changes.
create or replace function public.lms_audit(p_action text, p_entity text, p_entity_id text, p_reason text default null, p_before jsonb default null, p_after jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) and auth.uid() is not null
    and coalesce(current_setting('qualification.system', true), '') <> 'on' then
   raise exception 'Sign in to the CMS first.' using errcode = '42501';
 end if;
 insert into public.lms_audit_log(action, entity, entity_id, reason, before, after) values (p_action, p_entity, p_entity_id, nullif(btrim(coalesce(p_reason, '')), ''), p_before, p_after);
end $$;
revoke all on function public.lms_audit(text, text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.lms_audit(text, text, text, text, jsonb, jsonb) to authenticated;
