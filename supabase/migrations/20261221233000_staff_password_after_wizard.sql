-- STAFF-PASSWORD-AFTER-WIZARD (owner 2026-12-21: "asked password once after finishing wizard ... don't ask when the trainer clicks
-- on the link"). The offer email's sign-in link (/staff/welcome#t=, purpose account) no longer opens with "choose a password":
-- it opens the offer letter and the document wizard straight away, and the password is chosen on the wizard's last screen
-- (account_setup with the same, still unused account link), just before the offer is signed.
--   public.hr_svc_account_start(account hash, offer hash, documents hash): resolves the unused account link (it is NOT used up)
--     and makes, for the same person, an offer link (to read / accept the letter) and, while the details and documents are still
--     to come, a documents link (the wizard). The account link stays valid: only other offer / documents links are superseded
--     (hr.invite_create would supersede the account link as well, so the documents link is inserted here).
--     Answers {purpose: documents | reupload | sign | done, offer: bool, firstName, email}; sign / done = nothing left for the wizard,
--     the page asks for the password as before.
--   hr.staff_invites_one_live: one live link per person and kind, the kinds now offer / account / documents (documents, reupload,
--     sign): before, account and documents shared one slot, so the wizard link would have used up the sign-in link.
--   hr.staff_documents_problem (STAFF-DOCS-NO-APPROVAL, owner 2026-12-21: "don't wait for admin to approve docs, just store them"):
--     activation (and everything that asks this function) needs every required document uploaded, current, unexpired and NOT
--     rejected; a document still Pending no longer blocks. An admin can still reject one, which blocks again. Otherwise the LIVE
--     definition.
-- Rollback: drop function public.hr_svc_account_start(text, text, text); re-create staff_invites_one_live on
-- (profile_id, (purpose = 'offer')) with the same WHERE, after superseding a live account link that sits beside a documents link.
begin;

create unique index staff_invites_one_live_kind on hr.staff_invites
  (profile_id, (case when purpose in ('offer', 'account') then purpose else 'documents' end))
  where revoked_at is null and superseded_at is null and used_at is null;
drop index hr.staff_invites_one_live;
alter index hr.staff_invites_one_live_kind rename to staff_invites_one_live;

create or replace function public.hr_svc_account_start(p_token_hash text, p_offer_hash text, p_docs_hash text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp'
as $function$
declare i hr.staff_invites; p hr.staff_profiles; v_offer boolean; v_purpose text;
begin
 if p_offer_hash is null or p_offer_hash !~ '^[0-9a-f]{64}$' or p_docs_hash is null or p_docs_hash !~ '^[0-9a-f]{64}$' then
  raise exception 'Invalid link hash.' using errcode = '22023'; end if;
 i := hr.invite_resolve(p_token_hash, array['account']);
 select * into p from hr.staff_profiles where id = i.profile_id for update;
 if i.used_at is not null or p.auth_user_id is null or p.status not in ('offer_sent', 'offer_signed') then
  raise exception 'This link is not valid any more. Ask us for a new one.' using errcode = '28000'; end if;
 v_offer := exists (select 1 from hr.staff_offers o where o.profile_id = p.id and o.sent_at is not null and o.withdrawn_at is null);
 if v_offer then
  perform hr.invite_create(p.id, 'offer', p_offer_hash, p.auth_user_id);
  -- A signed offer stays read-only through its new link (as hr_svc_staff_session).
  if p.status = 'offer_signed' then update hr.staff_invites set used_at = now() where token_hash = p_offer_hash; end if;
 end if;
 -- The documents rule of hr_svc_staff_documents_link (20261125001517).
 if not exists (select 1 from hr.staff_applications a where a.profile_id = p.id and a.submitted_at is not null) then v_purpose := 'documents';
 elsif exists (select 1 from hr.staff_documents d where d.profile_id = p.id and d.is_current and d.status = 'rejected') then v_purpose := 'reupload';
 elsif p.status = 'offer_sent' then v_purpose := 'sign';
 else v_purpose := 'done'; end if;
 if v_purpose in ('documents', 'reupload') then
  update hr.staff_invites set superseded_at = now()
   where profile_id = p.id and purpose in ('documents', 'reupload') and revoked_at is null and superseded_at is null and used_at is null;
  insert into hr.staff_invites(profile_id, purpose, token_hash, created_by, expires_at)
   values (p.id, v_purpose, p_docs_hash, p.auth_user_id, now() + make_interval(days => public.rule_int('hrms.staff_document_link_days', 14)));
 end if;
 return jsonb_build_object('purpose', v_purpose, 'offer', v_offer, 'firstName', p.first_name, 'email', p.email);
end $function$;
revoke all on function public.hr_svc_account_start(text, text, text) from public, anon, authenticated;
grant execute on function public.hr_svc_account_start(text, text, text) to service_role;

-- rule-policy: technical staff-docs-no-approval 2026-12-21 owner: required documents count once uploaded and not rejected; no configurable value.
create or replace function hr.staff_documents_problem(p_profile uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare p hr.staff_profiles; c text;
begin
 select * into p from hr.staff_profiles where id = p_profile;
 foreach c in array hr.staff_required_categories(p.is_australian_citizen, p.id) loop
  if not exists (select 1 from hr.staff_documents d where d.profile_id = p.id and d.category = c and d.is_current)
   or exists (select 1 from hr.staff_documents d where d.profile_id = p.id and d.category = c and d.is_current and d.status = 'rejected') then
   return format('Every required document must be uploaded and not rejected (%s).', hr.staff_doc_label(c)); end if;
  if exists (select 1 from hr.staff_documents d where d.profile_id = p.id and d.category = c and d.is_current and d.expiry_date < current_date) then
   return format('The %s has expired.', hr.staff_doc_label(c)); end if;
 end loop;
 return null;
end $function$;

commit;
