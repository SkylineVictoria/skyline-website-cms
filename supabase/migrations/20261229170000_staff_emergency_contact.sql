-- HR-SCREENS-COMPACT (owner 2026-12-29): the emergency contact on the employee page can be added and changed by an HR admin. Until now only the person gave it, in their onboarding.
-- rules-register: HR-SCREENS-COMPACT
-- rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): a name, a phone number and a relationship together, or none, as the onboarding form asks; the rule is in fixedRules.ts; no configurable value.
create or replace function public.hr_admin_emergency_save(p_profile uuid, p_contact jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare s hr.staff_profiles; e jsonb := '{}'::jsonb; v_name text := hr.v_trim(p_contact->>'name'); v_rel text := hr.v_trim(p_contact->>'relationship'); v_phone text := hr.v_trim(p_contact->>'phone'); v_store text; v_bad text; v_none boolean;
begin
  perform hr.require_admin();
  select * into s from hr.staff_profiles where id = p_profile for update;
  if not found then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  v_none := v_name = '' and v_rel = '' and v_phone = '';
  if not v_none then
    if v_name = '' then e := e || jsonb_build_object('name', 'Enter the emergency contact''s name.');
    elsif char_length(v_name) > 120 or hr.v_has_control(v_name) then e := e || jsonb_build_object('name', 'The emergency contact''s name must be 120 characters or fewer.'); end if;
    v_bad := hr.v_phone_problem(v_phone, 'Enter the emergency contact''s phone number.');
    if v_bad <> '' then e := e || jsonb_build_object('phone', v_bad); else v_store := hr.v_phone_store(v_phone); end if;
    if v_rel = '' then e := e || jsonb_build_object('relationship', 'Enter how they are related.');
    elsif char_length(v_rel) > 60 or hr.v_has_control(v_rel) then e := e || jsonb_build_object('relationship', 'The relationship must be 60 characters or fewer.'); end if;
  end if;
  if e <> '{}'::jsonb then return jsonb_build_object('saved', false, 'errors', e); end if;
  if (s.emergency_name, s.emergency_relationship, coalesce(s.emergency_phone_e164, '')) is distinct from (v_name, v_rel, coalesce(v_store, '')) then
    update hr.staff_profiles set emergency_name = v_name, emergency_relationship = v_rel, emergency_phone_e164 = v_store where id = p_profile;
    perform hr.audit_log(p_profile, case when v_none then 'emergency_contact_removed' else 'emergency_contact_saved' end, '{}'::jsonb);
  end if;
  return jsonb_build_object('saved', true);
end $function$;
revoke all on function public.hr_admin_emergency_save(uuid, jsonb) from public, anon;
grant execute on function public.hr_admin_emergency_save(uuid, jsonb) to authenticated;
