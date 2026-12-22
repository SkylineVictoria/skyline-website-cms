-- STAFF-BANK-FROM-DOCUMENT (owner 2026-12-22, "invoice has bank detail still its not taking read document properly if it find something
-- need to get", then "invoice has bank detail so cant u read from there"): the staff link reads bank details from documents.
--  * A bank document (stored as Void Cheque: invoice, statement, void cheque, bank letter) is read for the payee's bank account.
--  * While the person has no bank details and no bank document, every Other file is read for a bank account too (an invoice filed as
--    Other); when one is found the document is filed as their bank details (Void Cheque), so "Bank statement or bank details" is done.
--  The staff-onboarding function reads the file and calls hr_staff_document_apply_bank, which stores the details encrypted through
--  hr.bank_store (the form's rule and Vault key) while the person is still on their link and has none; extracted only says Found.
--  Documents already uploaded by people on their link who still need bank details are read again when their link is next opened.
-- rules-register: STAFF-BANK-FROM-DOCUMENT, STAFF-LIST-DOC-COUNT, STAFF-EMAIL-FAILED-PERSON
begin;
-- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): still on their link (invited, offer sent or signed) and no bank details held; no configurable value.
create or replace function hr.staff_doc_needs_bank(p_profile uuid, p_application uuid) returns boolean
 language sql stable security definer set search_path to 'hr', 'public', 'pg_temp' as $fn$
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value.
  select p_application is not null
     and exists (select 1 from hr.staff_profiles p where p.id = p_profile and p.status in ('invited', 'offer_sent', 'offer_signed'))
     and not exists (select 1 from hr.employee_bank b where b.profile_id = p_profile);
$fn$;
revoke all on function hr.staff_doc_needs_bank(uuid, uuid) from public, anon, authenticated;

create or replace function hr.staff_other_not_read() returns trigger
 language plpgsql security definer set search_path to 'hr', 'public', 'pg_temp' as $function$
begin
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): an Other file is read for a trainer matrix (trainers) or a bank account (no bank details yet); no configurable value.
  if new.category = 'Other' then
    new.extraction_status := case when hr.staff_is_trainer(new.profile_id) or hr.staff_doc_needs_bank(new.profile_id, new.application_id) then 'pending' else 'unavailable' end;
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): the types staff-onboarding reads (reader.ts staffDocumentIsRead); no configurable value.
  elsif new.category not in ('Passport', 'Visa', 'English', 'Driving Licence', 'Academic', 'Void Cheque') and new.extraction_status = 'pending' then
    new.extraction_status := 'unavailable';
  end if;
  return new;
end $function$;
revoke all on function hr.staff_other_not_read() from public, anon, authenticated;

create or replace function public.hr_staff_document_needs_bank(p_doc uuid) returns boolean
 language sql stable security definer set search_path = public, hr, pg_temp as $fn$
  select coalesce((select hr.staff_doc_needs_bank(d.profile_id, d.application_id) from hr.staff_documents d where d.id = p_doc and d.is_current), false);
$fn$;
revoke all on function public.hr_staff_document_needs_bank(uuid) from public, anon, authenticated;
grant execute on function public.hr_staff_document_needs_bank(uuid) to service_role;

create or replace function public.hr_staff_document_apply_bank(p_doc uuid, p_bank jsonb) returns text
 language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare d hr.staff_documents; p hr.staff_profiles;
begin
  select * into d from hr.staff_documents where id = p_doc and is_current for update;
  if not found then return 'gone'; end if;
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): only while on their link, never over details already entered; no configurable value.
  select * into p from hr.staff_profiles where id = d.profile_id;
  if not found or p.status not in ('invited', 'offer_sent', 'offer_signed') then return 'kept'; end if;
  if exists (select 1 from hr.employee_bank b where b.profile_id = d.profile_id) then return 'kept'; end if;
  if jsonb_typeof(p_bank) is distinct from 'object' or hr.v_bank_problem(p_bank->>'accountName', p_bank->>'bsb', p_bank->>'accountNumber') <> '' then return 'invalid'; end if;
  perform set_config('hr.actor', '', true);
  perform set_config('hr.actor_kind', 'applicant', true);
  perform hr.bank_store(d.profile_id, p_bank, null);
  -- An Other file with the bank account becomes the person's bank document (one current per application).
  if d.category = 'Other' and not exists (select 1 from hr.staff_documents x where x.application_id = d.application_id and x.category = 'Void Cheque' and x.is_current) then
    update hr.staff_documents set category = 'Void Cheque' where id = d.id;
  end if;
  return 'stored';
end $fn$;
revoke all on function public.hr_staff_document_apply_bank(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.hr_staff_document_apply_bank(uuid, jsonb) to service_role;

-- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): documents of people still needing bank details are read again; no configurable value.
update hr.staff_documents d set extraction_status = 'pending', extraction_error = null
 where d.is_current and d.category in ('Void Cheque', 'Other')
   and d.extraction_status in ('unavailable', 'done', 'no_fields', 'failed')
   and not (coalesce(d.extracted, '{}'::jsonb) ? 'bank_details')
   -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): a bank document or Other file of someone on their link with no bank details; no configurable value.
   and hr.staff_doc_needs_bank(d.profile_id, d.application_id);

-- STAFF-LIST-DOC-COUNT (owner 2026-12-22, "wrong doc count"): the summary also gives every current file (the list showed only the
-- required types uploaded, 4/4 for someone with 16 files).
create or replace function hr.staff_doc_summary(p_profile uuid) returns jsonb
 language sql stable security definer set search_path to 'hr', 'public', 'pg_temp' as $function$
 with p as (select id, is_australian_citizen from hr.staff_profiles where id = p_profile),
 req as (select unnest(hr.staff_required_categories(p.is_australian_citizen, p.id)) as category from p),
 per as (
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value.
  select r.category, count(d.id) as files, count(d.id) filter (where d.status = 'approved') as approved,
   -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value.
   count(d.id) filter (where d.status = 'rejected') as rejected
  from req r left join hr.staff_documents d on d.profile_id = p_profile and d.category = r.category and d.is_current
  group by r.category)
 select jsonb_build_object(
  'required', (select count(*) from per),
  'uploaded', (select count(*) from per where files > 0),
  'files', (select count(*) from hr.staff_documents d where d.profile_id = p_profile and d.is_current),
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value.
  'approved', (select count(*) from per where files > 0 and approved = files),
  -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value.
  'rejected', (select count(*) from hr.staff_documents d where d.profile_id = p_profile and d.is_current and d.status = 'rejected'),
  'expiringSoon', exists (select 1 from hr.staff_documents d where d.profile_id = p_profile and d.is_current and d.expiry_date is not null
     -- rule-policy: technical staff-bank-from-document 2026-12-22 owner (STAFF-BANK-FROM-DOCUMENT): display / design data; no configurable value.
     and d.expiry_date <= current_date + public.rule_int('hrms.document_expiring_soon_days', 30)),
  'nextExpiry', (select min(d.expiry_date) from hr.staff_documents d where d.profile_id = p_profile and d.is_current and d.expiry_date is not null));
$function$;
revoke all on function hr.staff_doc_summary(uuid) from public, anon, authenticated;
grant execute on function hr.staff_doc_summary(uuid) to service_role;

-- STAFF-EMAIL-FAILED-PERSON (owner 2026-12-22, "fix it plz" on an Email failed badge): the badge is about emails to the person; a failed
-- admin notification (here: the mail provider in testing mode) stays in Emails and history and no longer marks the employee.
create or replace function hr.staff_email_failed(p_profile uuid) returns boolean
 language sql stable security definer set search_path to 'hr', 'pg_temp' as $function$
 -- rule-policy: technical staff-email-failed-person 2026-12-22 owner (STAFF-EMAIL-FAILED-PERSON): only emails to the person mark the badge; no configurable value.
 select exists (select 1 from hr.staff_emails e where e.profile_id = p_profile and e.audience = 'applicant' and e.state = 'failed'
  and not exists (select 1 from hr.staff_emails l where l.profile_id = e.profile_id and l.kind = e.kind and l.state = 'sent' and l.id > e.id));
$function$;
revoke all on function hr.staff_email_failed(uuid) from public, anon, authenticated;
commit;
