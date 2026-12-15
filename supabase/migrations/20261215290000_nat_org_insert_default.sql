-- NAT-ORG-INSERT-DEFAULT (2026-12-15, found by the owner's suite check: phase4_authorization_positive 0/1085 since NAT-ORG-REQUIRED,
-- 20261215080000): cms_settings.avetmiss_org_type_code has the column default 91, so every insert of a settings row (a new tenant's website
-- settings, which carries no AVETMISS details) counted as an AVETMISS save and was refused for a missing TOID. The default alone is no longer
-- counted; an insert with any detail typed in, and every update that changes one, is checked as before (avetmiss_nat suite cases unchanged).
-- No stored row changes.
-- rule-policy: technical nat-org-required 2026-12-15 owner (NAT-ORG-REQUIRED): the column default is not a value typed in; no configurable value.
do $$ begin
 if md5(pg_get_functiondef('public.cms_settings_avetmiss_required()'::regprocedure)) <> 'b8e71f50b086fa09d6c753a07fed6f41' then
  raise exception 'cms_settings_avetmiss_required changed since this migration was written: re-read it first.';
 end if;
end $$;

CREATE OR REPLACE FUNCTION public.cms_settings_avetmiss_required()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_msg text;
begin
  if tg_op = 'UPDATE' and (new.avetmiss_toid, new.avetmiss_legal_name, new.avetmiss_org_type_code, new.avetmiss_address_line1, new.avetmiss_address_line2,
      new.avetmiss_suburb, new.avetmiss_postcode, new.avetmiss_state_code, new.avetmiss_contact_name, new.avetmiss_contact_phone, new.avetmiss_contact_email)
    is not distinct from (old.avetmiss_toid, old.avetmiss_legal_name, old.avetmiss_org_type_code, old.avetmiss_address_line1, old.avetmiss_address_line2,
      old.avetmiss_suburb, old.avetmiss_postcode, old.avetmiss_state_code, old.avetmiss_contact_name, old.avetmiss_contact_phone, old.avetmiss_contact_email) then
    return new;
  end if;
  -- an insert with no AVETMISS details at all (a new tenant's website settings) is not an AVETMISS save.
  -- NAT-ORG-INSERT-DEFAULT: the column default organisation type (91) alone is not a detail typed in
  if tg_op = 'INSERT' and num_nonnulls(new.avetmiss_toid, new.avetmiss_legal_name, nullif(new.avetmiss_org_type_code, '91'), new.avetmiss_address_line1, new.avetmiss_suburb,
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
