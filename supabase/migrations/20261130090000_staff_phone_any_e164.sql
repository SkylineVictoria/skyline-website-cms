-- PHONE-AU follow-up (owner, 2026-11-30): the staff phone checks in the database accept any E.164 number, not only the nine countries
-- of the old country picker, and show the 4-3-3 example ("0412 345 678", was "041 234 5678").
-- The browser and the Edge Functions check numbers with libphonenumber (supabase/functions/_shared/validation/phone.ts) before they
-- reach these functions; the database keeps the structural backstop: "+", a first digit 1-9, 7 to 15 digits in all (the same rule as
-- the staff_profiles_phone_format / _emergency_phone_format constraints), and for Australia (+61) nine digits not starting with 0.
-- Messages: the Australian one as before with the new example; any other refusal uses the shared module's PHONE_MESSAGE.
-- Every number the shared module accepts is accepted here (lab: staff-lab.mjs wizard, TS accepted is a subset of DB accepted).
-- Only function definitions change: hr.v_phone_problem (onboarding wizard, via hr.v_staff_problem), hr.v_phone_store (drops a trunk 0
-- after +61, as the module does) and the phone check of public.hr_admin_emp_save. No table, view, constraint or trigger changes; no row
-- is read or written (a saved number is not re-checked until it is edited).
-- Rollback (manual): re-run hr.v_phone_problem / hr.v_phone_store from 20261112090000 and public.hr_admin_emp_save as recorded on hosted
-- before this file (20261113240000).
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function hr.v_phone_problem(p_value text, p_missing text) returns text
language plpgsql immutable parallel safe set search_path = pg_catalog, pg_temp as $fn$
declare v text := regexp_replace(coalesce(p_value, ''), '^\s+|\s+$', '', 'g'); d text;
begin
 -- Without its country code the number is missing (the form sends E.164).
 if v = '' or left(v, 1) <> '+' then return p_missing; end if;
 d := regexp_replace(v, '\D', '', 'g');
 if d = '' then return p_missing; end if;
 if v !~ '^\+[0-9 ().-]+$' or d !~ '^[1-9]\d{6,14}$' then
  return 'Enter a valid phone number, e.g. 0412 345 678, or include the country code, e.g. +91 98765 43210.';
 end if;
 -- "+61 0412 345 678": the module drops a trunk 0 after +61, so the database accepts it too (hr.v_phone_store drops it).
 if left(d, 2) = '61' and substr(d, 3) !~ '^0?[1-9]\d{8}$' then
  return 'Enter a 10-digit Australian number starting with 0, e.g. 0412 345 678.';
 end if;
 return '';
end $fn$;

-- The value as it is stored: "+" and the digits, without a trunk 0 after +61 ("+61 0412 345 678" -> "+61412345678").
create or replace function hr.v_phone_store(p_value text) returns text
language sql immutable parallel safe set search_path = pg_catalog, pg_temp as $fn$
 select '+' || regexp_replace(regexp_replace(coalesce(p_value, ''), '\D', '', 'g'), '^610(?=[1-9]\d{8}$)', '61'); $fn$;

CREATE OR REPLACE FUNCTION public.hr_admin_emp_save(p_id uuid, p_person jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr', 'pg_temp'
AS $function$
declare v_admin uuid := hr.require_admin();
 v_first text := btrim(coalesce(p_person->>'firstName', '')); v_last text := btrim(coalesce(p_person->>'lastName', ''));
 v_email text := lower(btrim(coalesce(p_person->>'email', ''))); v_phone text := btrim(coalesce(p_person->>'phone', ''));
 v_problem text; p hr.staff_profiles; v_other hr.staff_profiles;
begin
 v_problem := coalesce(hr.emp_name_problem(v_first, 'first name'), hr.emp_name_problem(v_last, 'last name'));
 if v_problem is null and (v_email = '' or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$') then v_problem := 'Enter a valid email address.'; end if;
 -- Stored as sent, so it must already be E.164 (any country); Australia +61 and nine digits not starting with 0.
 if v_problem is null and v_phone !~ '^\+[1-9]\d{6,14}$' then
  v_problem := 'Enter a valid phone number, e.g. 0412 345 678, or include the country code, e.g. +91 98765 43210.';
 elsif v_problem is null and v_phone ~ '^\+61' and v_phone !~ '^\+61[1-9]\d{8}$' then
  v_problem := 'Enter a 10-digit Australian number starting with 0, e.g. 0412 345 678.'; end if;
 if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
 perform set_config('hr.actor', v_admin::text, true);
 perform set_config('hr.actor_kind', 'admin', true);
 perform pg_advisory_xact_lock(hashtext('hr.emp_save'));
 if p_id is null then
  select * into p from hr.staff_profiles where email = v_email for update;
  -- rule-policy: technical phone-follow-up hr_admin_emp_save body kept as hosted (20261113240000): an active or inactive record is already an employee; only the phone check changed.
  if found and p.status in ('active','inactive') then
   raise exception '% is already an employee (%).', v_email, p.status using errcode = '23505', hint = 'email_taken'; end if;
 else
  select * into p from hr.staff_profiles where id = p_id for update;
  if not found then raise exception 'Employee not found.' using errcode = 'P0002'; end if;
  select * into v_other from hr.staff_profiles where email = v_email and id <> p.id;
  if found then raise exception 'Another staff record already uses %.', v_email using errcode = '23505', hint = 'email_taken'; end if;
  if p.auth_user_id is not null and p.email <> v_email then
   raise exception 'This person already signs in with %, so their email cannot be changed here.', p.email using errcode = '22023'; end if;
 end if;
 select * into v_other from hr.staff_profiles where phone_e164 = v_phone and id is distinct from p.id;
 if found then raise exception 'Another staff record already uses the mobile number %.', v_phone using errcode = '23505'; end if;
 if p.id is null then
  insert into hr.staff_profiles(first_name, last_name, email, phone_e164, status) values (v_first, v_last, v_email, v_phone, 'active') returning * into p;
 else
  -- rule-policy: technical phone-follow-up hr_admin_emp_save body kept as hosted (20261113240000): a new employee is saved active; only the phone check changed.
  update hr.staff_profiles set first_name = v_first, last_name = v_last, email = v_email, phone_e164 = v_phone,
   status = case when p_id is null then 'active' else status end where id = p.id returning * into p;
 end if;
 insert into hr.staff_applications(profile_id) values (p.id) on conflict (profile_id) do nothing;
 insert into hr.employment(profile_id) values (p.id) on conflict (profile_id) do nothing;
 return p.id;
end $function$;
