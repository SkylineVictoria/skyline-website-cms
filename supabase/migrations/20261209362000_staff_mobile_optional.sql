-- STAFF-MOBILE-OPTIONAL (owner 2026-12-09: "mobile is not needed since we are not adding anything with the phone"): Add employee
-- (Add as Active now) saves without a mobile. public.hr_admin_emp_save as recorded on hosted, with three changes only: a blank phone
-- is not checked, a new record stores NULL (hr.staff_profiles.phone_e164 is nullable; staff_profiles_phone_format allows NULL; the
-- unique index allows many NULLs), and an edit with a blank phone keeps the saved number. A number that is entered is checked as before.
-- No table, constraint or row changes. Rollback (manual): re-run hr_admin_emp_save from the hosted definition before this version.
set local lock_timeout='5s';
set local statement_timeout='60s';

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

 -- STAFF-MOBILE-OPTIONAL (owner 2026-12-09): blank = no mobile (a new record keeps none, an edit keeps the saved one).
 -- Stored as sent, so it must already be E.164 (any country); Australia +61 and nine digits not starting with 0.

 if v_problem is null and v_phone <> '' and v_phone !~ '^\+[1-9]\d{6,14}$' then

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

 select * into v_other from hr.staff_profiles where v_phone <> '' and phone_e164 = v_phone and id is distinct from p.id;

 if found then raise exception 'Another staff record already uses the mobile number %.', v_phone using errcode = '23505'; end if;

 if p.id is null then

  insert into hr.staff_profiles(first_name, last_name, email, phone_e164, status) values (v_first, v_last, v_email, nullif(v_phone, ''), 'active') returning * into p;

 else

  -- rule-policy: technical phone-follow-up hr_admin_emp_save body kept as hosted (20261113240000): a new employee is saved active; only the phone check changed.

  update hr.staff_profiles set first_name = v_first, last_name = v_last, email = v_email, phone_e164 = coalesce(nullif(v_phone, ''), p.phone_e164),

   status = case when p_id is null then 'active' else status end where id = p.id returning * into p;

 end if;

 insert into hr.staff_applications(profile_id) values (p.id) on conflict (profile_id) do nothing;

 insert into hr.employment(profile_id) values (p.id) on conflict (profile_id) do nothing;

 return p.id;

end $function$;

revoke all on function public.hr_admin_emp_save(uuid, jsonb) from public, anon;
grant execute on function public.hr_admin_emp_save(uuid, jsonb) to authenticated;
