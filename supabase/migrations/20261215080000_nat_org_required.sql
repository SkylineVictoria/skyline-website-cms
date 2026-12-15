-- NAT-ORG-REQUIRED (owner 2026-12-15: "Let's finish next", picked the NAT00010 contact name finding): the training organisation details
-- NCVER's NAT00010 needs are required when they are saved, in the database (AVETMISS rule: required fields enforced at entry, never fixed
-- up at reporting time). A save that changes any AVETMISS organisation field must leave the identifier, legal name, organisation type,
-- address line 1, suburb, postcode, state and contact name filled; the same fields avetmiss_nat_problems requires. Saves that leave
-- them untouched (ABN, business details, website settings) are not checked, and rows already stored are never re-checked.

create or replace function public.cms_settings_avetmiss_required()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog', 'public'
as $function$
declare v_msg text;
begin
  if tg_op = 'UPDATE' and (new.avetmiss_toid, new.avetmiss_legal_name, new.avetmiss_org_type_code, new.avetmiss_address_line1, new.avetmiss_address_line2,
      new.avetmiss_suburb, new.avetmiss_postcode, new.avetmiss_state_code, new.avetmiss_contact_name, new.avetmiss_contact_phone, new.avetmiss_contact_email)
    is not distinct from (old.avetmiss_toid, old.avetmiss_legal_name, old.avetmiss_org_type_code, old.avetmiss_address_line1, old.avetmiss_address_line2,
      old.avetmiss_suburb, old.avetmiss_postcode, old.avetmiss_state_code, old.avetmiss_contact_name, old.avetmiss_contact_phone, old.avetmiss_contact_email) then
    return new;
  end if;
  -- an insert with no AVETMISS details at all (a new tenant's website settings) is not an AVETMISS save.
  if tg_op = 'INSERT' and num_nonnulls(new.avetmiss_toid, new.avetmiss_legal_name, new.avetmiss_org_type_code, new.avetmiss_address_line1, new.avetmiss_suburb,
      new.avetmiss_postcode, new.avetmiss_state_code, new.avetmiss_contact_name, new.avetmiss_contact_phone, new.avetmiss_contact_email) = 0 then
    return new;
  end if;
  -- rule-policy: technical nat-org-required 2026-12-15 owner (NAT-ORG-REQUIRED): the NAT00010 required fields, as avetmiss_nat_problems checks them; no configurable value.
  v_msg := case
    when nullif(btrim(coalesce(new.avetmiss_toid, '')), '') is null then 'Enter the training organisation identifier (TOID): NCVER needs it in NAT00010.'
    when nullif(btrim(coalesce(new.avetmiss_legal_name, '')), '') is null then 'Enter the training organisation legal name: NCVER needs it in NAT00010.'
    when nullif(btrim(coalesce(new.avetmiss_org_type_code, '')), '') is null then 'Choose the organisation type: NCVER needs it in NAT00010.'
    when nullif(btrim(coalesce(new.avetmiss_address_line1, '')), '') is null then 'Enter the first address line: NCVER needs it in NAT00010.'
    when nullif(btrim(coalesce(new.avetmiss_suburb, '')), '') is null then 'Enter the suburb: NCVER needs it in NAT00010.'
    -- rule-policy: technical nat-org-required 2026-12-15 owner (NAT-ORG-REQUIRED): an Australian postcode has 4 digits; no configurable value.
    when coalesce(new.avetmiss_postcode, '') !~ '^[0-9]{4}$' then 'Enter the 4-digit postcode: NCVER needs it in NAT00010.'
    when nullif(btrim(coalesce(new.avetmiss_state_code, '')), '') is null then 'Choose the state: NCVER needs it in NAT00010.'
    when nullif(btrim(coalesce(new.avetmiss_contact_name, '')), '') is null then 'Enter the contact name (the person NCVER contacts about this RTO''s data): NCVER needs it in NAT00010.'
  end;
  if v_msg is not null then raise exception '%', v_msg using errcode = '23514'; end if;
  return new;
end $function$;
revoke all on function public.cms_settings_avetmiss_required() from public, anon, authenticated;

drop trigger if exists cms_settings_avetmiss_required on public.cms_settings;
create trigger cms_settings_avetmiss_required before insert or update on public.cms_settings
 for each row execute function public.cms_settings_avetmiss_required();
