-- TRAINER-TAE-FROM-DOCUMENTS (owner 2026-12-21: "read from doc"). The TAE a trainer needs is met by the TAE read from their documents
-- (hr.staff_tae_code over hr.staff_doc_codes: TAE40122, a TAE diploma or graduate qualification, TAE40116 with TAELLN411, or TAE40110
-- with TAELLN411 and TAEASS502). A separate "TAE certificate" document is asked for only while no such TAE has been read; the upload
-- screen has no TAE slot, so a TAE certificate filed with the academic records now counts.
-- rule-policy: technical trainer-tae-from-documents 2026-12-21 owner: the TAE requirement is met by the TAE read from the documents; no configurable value.
-- rules-register: TRAINER-TAE-REQUIRED
begin;
create or replace function hr.staff_required_categories(p_citizen boolean, p_profile uuid) returns text[]
language sql stable security definer set search_path = hr, public, pg_temp as $function$
  select hr.staff_required_categories(p_citizen)
      || case when hr.staff_is_trainer(p_profile) and not ('TAE' = any (hr.staff_required_categories(p_citizen)))
                   and hr.staff_tae_code(hr.staff_doc_codes(p_profile)) is null
              then array['TAE'] else '{}'::text[] end;
$function$;
revoke all on function hr.staff_required_categories(boolean, uuid) from public, anon, authenticated;
commit;
