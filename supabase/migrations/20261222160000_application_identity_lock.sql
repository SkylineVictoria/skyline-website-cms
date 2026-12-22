-- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): once a student has a signed or submitted application, or a Qualification (for example
-- imported from aXcelerate), their identity details (title, first / middle / last name, gender, date of birth, city and country of birth,
-- nationality, citizenship) are changed only by SLIT staff. Students, agents and agency admins:
--   * a changed value they type (application or profile) is refused: "This detail can only be corrected by SLIT staff. Please contact student support.";
--   * the same value with other capitals / spaces, the same date or country written another way, a blank or a left-out value: the record keeps its value;
--   * a blank record value is filled once (saved and logged);
--   * a scanned document that differs: the save goes on, the record keeps its value, the field review shows the conflict and SLIT staff get a flag.
-- An application SLIT sent back (Action required after it was signed or submitted) stays correctable by whoever can edit it today.
-- The USI Registry name update is a system change. Every identity change on the student record is logged once in student_profile_changes
-- (old, new, who, role, when, application). No signed application and no Qualification: works as before.
-- AVETMISS: no NAT column added or changed; NAT00080 identity answers keep their existing checks. rules-register: APPLICATION-IDENTITY-LOCK

-- 1. Change log: the system role and the application a change came from.
alter table public.student_profile_changes drop constraint if exists student_profile_changes_changed_as_check;
-- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who made a logged change; no configurable value.
alter table public.student_profile_changes add constraint student_profile_changes_changed_as_check check (changed_as in ('staff', 'agent', 'agency_admin', 'student', 'system'));
alter table public.student_profile_changes add column if not exists application_id uuid references public.enrollment_applications(id) on delete set null deferrable initially deferred;
comment on column public.student_profile_changes.application_id is 'APPLICATION-IDENTITY-LOCK: the application the change was saved from (null: the profile, the induction form or a system update).';

-- 2. Flags for SLIT staff: a scanned document that differs from the locked record.
create table if not exists public.student_identity_flags (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  application_id uuid references public.enrollment_applications(id) on delete set null deferrable initially deferred,
  document_id uuid,
  field text not null,
  record_value text,
  document_value text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid
);
create index if not exists student_identity_flags_student on public.student_identity_flags(student_id, created_at desc);
alter table public.student_identity_flags enable row level security;
drop policy if exists student_identity_flags_staff_read on public.student_identity_flags;
-- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): only SLIT staff see identity flags; no configurable value.
create policy student_identity_flags_staff_read on public.student_identity_flags for select to authenticated using (public.cms_is_staff() or public.portal_is_slit_admin());
revoke all on public.student_identity_flags from anon, authenticated;
grant select on public.student_identity_flags to authenticated;
-- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
do $$ begin perform public.admin_view_attach('public.student_identity_flags'::regclass); end $$;

-- 3. The identity details and how two values are compared.
create or replace function public.student_identity_keys() returns text[] language sql immutable parallel safe set search_path = '' as $$
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): the identity details only SLIT staff change once locked; no configurable value.
  select array['title', 'first_name', 'middle_name', 'last_name', 'gender', 'dob', 'birth_city', 'place_of_birth', 'birth_country', 'nationality', 'citizenship']
$$;

create or replace function public.identity_norm(p_key text, p_value text) returns text language sql stable set search_path = '' as $$
  -- Capitals and extra spaces do not count; a date is compared as a date and a country (or sex) code as its name.
  select case
    when nullif(btrim(coalesce(p_value, '')), '') is null then null
    when p_key = 'dob' then coalesce(public.student_safe_date(btrim(p_value))::text, lower(btrim(p_value)))
    when p_key in ('birth_country', 'nationality', 'citizenship') then coalesce(
      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
      (select lower(c.label) from public.avetmiss_codes c where c.code_set = 'country' and c.code = btrim(p_value) limit 1),
      lower(regexp_replace(regexp_replace(btrim(p_value), '\s+-\s+\d+$', ''), '\s+', ' ', 'g')))
    when p_key = 'gender' then coalesce(
      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
      (select lower(c.label) from public.avetmiss_codes c where c.code_set = 'sex' and c.code = upper(btrim(p_value)) limit 1),
      lower(regexp_replace(btrim(p_value), '\s+', ' ', 'g')))
    else lower(regexp_replace(btrim(p_value), '\s+', ' ', 'g'))
  end
$$;

-- 4. Locked: a real signature or submission on any of the student's applications, or a Qualification.
create or replace function public.student_identity_locked(p_student uuid) returns boolean language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): signed / submitted application or a Qualification locks identity; no configurable value.
  select p_student is not null and (
    exists (select 1 from public.enrollment_applications a where a.student_id = p_student
            and (a.submitted_at is not null or exists (select 1 from public.application_signatures g where g.application_id = a.id)))
    -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
    or exists (select 1 from public.intake_enrolments e where e.student_id = p_student))
$$;
revoke all on function public.student_identity_locked(uuid) from public, anon, authenticated;

-- Who is saving: SLIT staff, the student, their agent, an agency admin, or the system (no login, or a system update such as the USI Registry name).
create or replace function public.identity_actor(p_student uuid) returns text language plpgsql stable security definer set search_path = '' as $$
declare s record;
begin
  if coalesce(current_setting('skyline.identity_as', true), '') = 'system' or auth.uid() is null then return 'system'; end if;
  if public.cms_is_staff() or public.portal_is_slit_admin() then return 'staff'; end if;
  if p_student = public.portal_student_id() then return 'student'; end if;
  select agent_id, agency_id into s from public.enrollment_students where id = p_student;
  if exists (select 1 from public.agents g where g.id = s.agent_id and g.profile_id = public.portal_profile_id()) then return 'agent'; end if;
  if public.portal_is_agency_admin() then return 'agency_admin'; end if;
  return 'agent';
end $$;
revoke all on function public.identity_actor(uuid) from public, anon, authenticated;

-- 5. The guard on the student record: every path that changes identity details goes through it (applications, the profile, documents,
--    imports). It refuses or keeps values for a locked student and logs each identity change once.
create or replace function public.student_identity_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  k text; o text; n text; no text; nn text; v_as text; v_locked boolean; v_app uuid; v_doc boolean;
begin
  if new.full_name is not distinct from old.full_name and new.date_of_birth is not distinct from old.date_of_birth
     and not exists (select 1 from unnest(public.student_identity_keys()) x(key) where (old.details ->> x.key) is distinct from (new.details ->> x.key)) then
    return new;  -- no identity detail changes
  end if;
  v_as := public.identity_actor(new.id);
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): students, agents and agency admins are locked once the student has a signed application or a Qualification, except on an application SLIT sent back; no configurable value.
  v_doc := coalesce(current_setting('skyline.identity_source', true), '') = 'document';
  -- a scanned document (read by the system) is held to the lock too: it never overwrites a locked detail
  v_locked := (v_as in ('student', 'agent', 'agency_admin') or v_doc) and coalesce(current_setting('skyline.identity_open', true), '') <> 'on'
    and public.student_identity_locked(new.id);
  v_app := nullif(current_setting('skyline.identity_app', true), '')::uuid;
  foreach k in array public.student_identity_keys() loop
    o := old.details ->> k; n := new.details ->> k;
    if o is not distinct from n then continue; end if;
    no := public.identity_norm(k, o); nn := public.identity_norm(k, n);
    if v_locked and no is not null and (nn is null or nn = no or v_doc) then
      -- left out, blank, the same value written another way, or a scanned document: the record keeps its value
      new.details := jsonb_set(new.details, array[k], old.details -> k, true);
      if v_doc and nn is not null and nn <> no then
        insert into public.student_identity_flags(student_id, application_id, document_id, field, record_value, document_value)
        values (new.id, v_app, nullif(current_setting('skyline.identity_doc', true), '')::uuid, k, o, n);
        perform set_config('skyline.identity_kept', concat_ws(',', nullif(current_setting('skyline.identity_kept', true), ''), k), true);
      end if;
      continue;
    end if;
    if v_locked and no is not null then
      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): a changed identity value typed by a student, agent or agency admin is refused; no configurable value.
      raise exception 'This detail can only be corrected by SLIT staff. Please contact student support.' using errcode = '42501', detail = k;
    end if;
    if nn is not distinct from no and v_locked then continue; end if;
    -- a real change (or a blank record filled once): logged once, with who and the application
    if not exists (select 1 from public.student_profile_changes c where c.student_id = new.id and c.field = k and c.changed_at = now()
                   and c.new_value is not distinct from n) then
      insert into public.student_profile_changes(student_id, field, old_value, new_value, changed_by, changed_as, application_id)
      values (new.id, k, o, n, auth.uid(), v_as, v_app);
    end if;
  end loop;
  if v_locked then
    -- the name, date of birth and nationality columns follow the details: unchanged details keep the record's columns as they are
    if (new.details ->> 'first_name') is not distinct from (old.details ->> 'first_name') and (new.details ->> 'last_name') is not distinct from (old.details ->> 'last_name') then new.full_name := old.full_name; end if;
    if (new.details ->> 'dob') is not distinct from (old.details ->> 'dob') then new.date_of_birth := old.date_of_birth; end if;
    if (new.details ->> 'nationality') is not distinct from (old.details ->> 'nationality') then new.nationality := old.nationality; end if;
  end if;
  return new;
end $$;
revoke all on function public.student_identity_guard() from public, anon, authenticated;
drop trigger if exists aa_student_identity_guard on public.enrollment_students;
create trigger aa_student_identity_guard before update on public.enrollment_students for each row execute function public.student_identity_guard();

-- 6. Applications: the application being saved and whether SLIT sent it back travel with the save to the guard.
CREATE OR REPLACE FUNCTION public.application_route_student_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare sv jsonb; quals jsonb; v_open boolean;
begin
 if new.student_id is null or new.data is null then return new; end if;
 sv := public.student_values(new.data -> 'values');
 quals := case when jsonb_typeof(new.data -> 'academicQualifications') = 'array' then new.data -> 'academicQualifications' end;
 if sv = '{}'::jsonb and quals is null then return new; end if;
 -- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): an application SLIT sent back (Action required after it was signed or submitted) stays correctable.
 -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): an application SLIT sent back stays correctable; no configurable value.
 v_open := new.status = 'action_required' and (new.submitted_at is not null or exists (select 1 from public.application_signatures g where g.application_id = new.id));
 perform set_config('skyline.identity_app', new.id::text, true);
 perform set_config('skyline.identity_open', case when v_open then 'on' else '' end, true);
 perform public.student_apply_details(new.student_id, sv, quals);
 perform set_config('skyline.identity_app', '', true);
 perform set_config('skyline.identity_open', '', true);
 new.data := new.data - 'academicQualifications';
 if new.data ? 'values' then new.data := jsonb_set(new.data, '{values}', public.application_only_values(new.data -> 'values'), true); end if;
 return new;
end $function$;

-- 7. In-place patches of two live functions (each anchor must be found exactly once).
create or replace function pg_temp.ail_patch(d text, a text, b text) returns text language plpgsql as $$
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'APPLICATION-IDENTITY-LOCK: anchor not found exactly once: %', left(a, 80); end if;
  return replace(d, a, b);
end $$;

-- Scanned documents: the save goes on; a locked detail keeps the record's value, the field review shows the conflict and staff get a flag.
do $doc$
declare d text;
begin
  d := pg_get_functiondef('public.portal_apply_document_candidates(uuid,jsonb,jsonb)'::regprocedure);
  if position('APPLICATION-IDENTITY-LOCK' in d) > 0 then return; end if;  -- already patched
  d := pg_temp.ail_patch(d, E'  if not found then return jsonb_build_object(''stale'', true); end if;\n',
    E'  if not found then return jsonb_build_object(''stale'', true); end if;\n'
    || E'  -- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): a document that differs from a locked identity detail keeps the record''s value (flagged for staff).\n'
    || E'  perform set_config(''skyline.identity_source'', ''document'', true); perform set_config(''skyline.identity_doc'', p_document_id::text, true); perform set_config(''skyline.identity_kept'', '''', true);\n');
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
  d := pg_temp.ail_patch(d, E'  update public.enrollment_applications set data = v_data, updated_at = now() where id = v_document.application_id;\n  return v_result;\n',
    -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
    E'  update public.enrollment_applications set data = v_data, updated_at = now() where id = v_document.application_id;\n'
    || E'  -- APPLICATION-IDENTITY-LOCK: the details the record kept are shown as a conflict (the document says one thing, the record another).\n'
    -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
    || E'  update public.enrollment_document_field_reviews r set state = ''conflict'', final_value = r.existing_value\n'
    || E'   where r.document_id = p_document_id and r.application_id = v_document.application_id and r.state = ''auto_applied'' and r.created_at >= now()\n'
    || E'     and r.field_identifier = any (string_to_array(nullif(current_setting(''skyline.identity_kept'', true), ''''), '',''));\n'
    || E'  v_result := v_result || coalesce((select jsonb_object_agg(x.key, ''conflict'') from unnest(string_to_array(nullif(current_setting(''skyline.identity_kept'', true), ''''), '','')) x(key)), ''{}''::jsonb);\n'
    || E'  perform set_config(''skyline.identity_source'', '''', true); perform set_config(''skyline.identity_doc'', '''', true); perform set_config(''skyline.identity_kept'', '''', true);\n'
    || E'  return v_result;\n');
  execute d;
end $doc$;

-- The name from a USI Registry result is a system update (allowed and logged as system).
do $usi$
declare d text;
begin
  d := pg_get_functiondef('public.usi_name_match_apply(uuid,boolean)'::regprocedure);
  if position('APPLICATION-IDENTITY-LOCK' in d) > 0 then return; end if;  -- already patched
  d := pg_temp.ail_patch(d, E' if v_drafts_only and a.student_id is not null then\n',
    E' -- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): the name from a USI Registry result is a system update (logged as system).\n'
    || E' perform set_config(''skyline.identity_as'', ''system'', true);\n if v_drafts_only and a.student_id is not null then\n');
  d := pg_temp.ail_patch(d, E' update public.application_usi set name_match = m || case when p_undo\n',
    E' perform set_config(''skyline.identity_as'', '''', true);\n update public.application_usi set name_match = m || case when p_undo\n');
  execute d;
end $usi$;

-- 8. The profile: agents and agency admins locked the same way (hosted body of student_profile_save + the block before the AVETMISS check).
CREATE OR REPLACE FUNCTION public.student_profile_save(p_student uuid, p_values jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details and which; fixed, no configurable value.
declare s public.enrollment_students; v_as text; k text; v jsonb; v_clean jsonb := '{}'::jsonb; v_errors jsonb; v_old jsonb; n integer := 0;
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): the student's own details only; the application's answers stay read-only.
  v_keys text[] := array['title', 'first_name', 'middle_name', 'last_name', 'preferred_name', 'gender', 'dob', 'birth_city', 'birth_country',
    'nationality', 'citizenship', 'alternative_email', 'mobile', 'phone', 'address_type', 'au_building', 'au_unit', 'au_street', 'au_suburb',
    'au_state', 'au_zip', 'ec_name', 'ec_relationship', 'ec_phone', 'ec_email'];
  -- rule-policy: technical student-profile-lock 2026-12-22 owner (STUDENT-PROFILE-LOCK): identity details a student may not change themselves; fixed, no configurable value.
  v_locked text[] := array['title', 'first_name', 'middle_name', 'last_name', 'gender', 'dob', 'birth_city', 'birth_country', 'nationality', 'citizenship'];
begin
  -- rule-policy: technical student-profile-edit 2026-11-29 owner (STUDENT-PROFILE-EDIT): who may edit the student's own details and which; fixed, no configurable value.
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select * into s from public.enrollment_students where id = p_student;
  if not found then raise exception 'Student not found' using errcode = 'P0002'; end if;
  v_as := case
    when public.cms_is_staff() or public.portal_is_slit_admin() then 'staff'
    when p_student = public.portal_student_id() then 'student'
    when exists (select 1 from public.agents g where g.id = s.agent_id and g.profile_id = public.portal_profile_id()) then 'agent'
    when s.agency_id = public.portal_agency_id() and public.portal_is_agency_admin() then 'agency_admin' end;
  if v_as is null then raise exception 'You cannot change this student''s details' using errcode = '42501'; end if;
  if jsonb_typeof(p_values) is distinct from 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  -- STUDENT-PROFILE-LOCK (owner 2026-12-22): from their own login a student changes only their Australian address, mobile, phone,
  -- alternative email, preferred name and emergency contact. A save that includes any identity detail is refused whole (nothing is
  -- saved); SLIT staff correct those (logged below). Agents and agency admins are unchanged.
  -- rule-policy: technical student-profile-lock 2026-12-22 owner (STUDENT-PROFILE-LOCK): identity details a student may not change themselves; fixed, no configurable value.
  if v_as = 'student' and exists (select 1 from jsonb_object_keys(p_values) as j(field) where j.field = any (v_locked)) then
    raise exception 'This detail can only be corrected by SLIT staff. Please contact student support.' using errcode = '42501';
  end if;
  for k, v in select * from jsonb_each(p_values) loop
    if not (k = any (v_keys)) then raise exception 'The answer "%" is not part of the student''s own details', k using errcode = '22023'; end if;
    if jsonb_typeof(v) not in ('string', 'null') or char_length(coalesce(v #>> '{}', '')) > 200 then
      raise exception 'The answer "%" is too long or not text', k using errcode = '22023';
    end if;
    v_clean := v_clean || jsonb_build_object(k, btrim(coalesce(v #>> '{}', '')));
  end loop;
  if v_clean ? 'first_name' and v_clean->>'first_name' = '' and coalesce(v_clean->>'last_name', s.details->>'last_name', '') = '' then
    raise exception 'Enter the student''s name' using errcode = '23514';
  end if;
  if coalesce(v_clean->>'dob', '') <> '' and public.student_safe_date(v_clean->>'dob') is null then
    raise exception 'Enter the date of birth as a date' using errcode = '23514';
  end if;
  -- APPLICATION-IDENTITY-LOCK (owner 2026-12-22): once the student has a signed application or a Qualification, an agent or agency admin
  -- cannot change their identity details either: a changed value is refused; blank or the same value written another way keeps the record;
  -- a blank record value is filled once.
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): agents and agency admins are locked once the student has a signed application or a Qualification; no configurable value.
  if v_as in ('agent', 'agency_admin') and public.student_identity_locked(p_student) then
    for k in select jsonb_object_keys(v_clean) loop
      if k = any (v_locked) then
        if public.identity_norm(k, v_clean->>k) is null or public.identity_norm(k, v_clean->>k) is not distinct from public.identity_norm(k, s.details->>k) then
          v_clean := v_clean - k;
        elsif public.identity_norm(k, s.details->>k) is not null then
          raise exception 'This detail can only be corrected by SLIT staff. Please contact student support.' using errcode = '42501';
        end if;
      end if;
    end loop;
  end if;
  v_errors := public.avetmiss_field_errors(v_clean);
  if v_errors <> '{}'::jsonb then
    raise exception '%', (select string_agg(value #>> '{}', ' ') from jsonb_each(v_errors)) using errcode = '23514', detail = v_errors::text;
  end if;
  v_old := coalesce(s.details, '{}'::jsonb);
  for k in select jsonb_object_keys(v_clean) loop
    if coalesce(v_old->>k, '') is distinct from v_clean->>k then
      insert into public.student_profile_changes(student_id, field, old_value, new_value, changed_by, changed_as)
      values (p_student, k, v_old->>k, v_clean->>k, auth.uid(), v_as);
      n := n + 1;
    end if;
  end loop;
  if n > 0 then perform public.student_apply_details(p_student, v_clean, null); end if;
  return jsonb_build_object('changed', n);
end $function$;
revoke all on function public.student_profile_save(uuid, jsonb) from public, anon;
grant execute on function public.student_profile_save(uuid, jsonb) to authenticated;

-- 9. What the screens need: is this student's identity locked for the person looking (and on this application)?
create or replace function public.identity_lock_state(p_student uuid, p_application uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_as text; a record; v_open boolean := false;
begin
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_application is not null then
    select id, student_id, status, submitted_at into a from public.enrollment_applications where id = p_application;
    -- only a yes / no is returned: SLIT staff, the student themselves, their agent, or anyone who can open the application may ask
    if not found or not (public.cms_is_staff() or public.portal_is_slit_admin() or (a.student_id is not null and a.student_id = public.portal_student_id())
       -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
       or exists (select 1 from public.enrollment_students s join public.agents g on g.id = s.agent_id where s.id = a.student_id and g.profile_id = public.portal_profile_id())
       or public.portal_can_access_application(a.id)) then
      raise exception 'You cannot open this application' using errcode = '42501';
    end if;
    p_student := coalesce(a.student_id, p_student);
    -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
    v_open := a.status = 'action_required' and (a.submitted_at is not null or exists (select 1 from public.application_signatures g where g.application_id = a.id));
  end if;
  if p_student is null then return jsonb_build_object('locked', false, 'fields', to_jsonb(public.student_identity_keys())); end if;
  v_as := public.identity_actor(p_student);
  if p_application is null and v_as not in ('staff', 'student')
     -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): who may change a student's identity details once locked; fixed, no configurable value.
     and not exists (select 1 from public.enrollment_students s where s.id = p_student and (s.agency_id = public.portal_agency_id()
       or exists (select 1 from public.agents g where g.id = s.agent_id and g.profile_id = public.portal_profile_id()))) then
    raise exception 'You cannot open this student' using errcode = '42501';
  end if;
  return jsonb_build_object('locked', v_as in ('student', 'agent', 'agency_admin') and not v_open and public.student_identity_locked(p_student),
    'fields', to_jsonb(public.student_identity_keys()));
end $$;
revoke all on function public.identity_lock_state(uuid, uuid) from public, anon;
grant execute on function public.identity_lock_state(uuid, uuid) to authenticated;

-- 10. The student's change history for SLIT staff: every identity / profile change (profile, induction form, applications, system) and the document flags.
create or replace function public.student_change_log(p_student uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): only SLIT staff read a student's change history; no configurable value.
  if not (public.cms_is_staff() or public.portal_is_slit_admin()) then raise exception 'Only SLIT staff can see the change history' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x order by x->>'at' desc) from (
    select jsonb_build_object('kind', 'change', 'at', c.changed_at, 'field', c.field, 'old', c.old_value, 'new', c.new_value, 'role', c.changed_as,
      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): the change history SLIT staff see; fixed, no configurable value.
      'who', coalesce((select u.name from public.cms_users u where u.auth_user_id = c.changed_by limit 1),
                      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): the change history SLIT staff see; fixed, no configurable value.
                      (select p.full_name from public.portal_profiles p where p.auth_user_id = c.changed_by limit 1),
                      case when c.changed_as = 'system' then 'System' end, 'Unknown'),
      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): the change history SLIT staff see; fixed, no configurable value.
      'applicationId', c.application_id, 'application', (select a.reference from public.enrollment_applications a where a.id = c.application_id)) x
    from public.student_profile_changes c where c.student_id = p_student
    union all
    select jsonb_build_object('kind', 'flag', 'at', f.created_at, 'field', f.field, 'old', f.record_value, 'new', f.document_value, 'role', 'system', 'who', 'Scanned document',
      -- rule-policy: technical application-identity-lock 2026-12-22 owner (APPLICATION-IDENTITY-LOCK): the change history SLIT staff see; fixed, no configurable value.
      'applicationId', f.application_id, 'application', (select a.reference from public.enrollment_applications a where a.id = f.application_id), 'resolved', f.resolved_at is not null)
    from public.student_identity_flags f where f.student_id = p_student) y), '[]'::jsonb);
end $$;
revoke all on function public.student_change_log(uuid) from public, anon;
grant execute on function public.student_change_log(uuid) to authenticated;
