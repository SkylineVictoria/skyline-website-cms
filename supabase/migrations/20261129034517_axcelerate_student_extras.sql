-- AXCELERATE-STUDENT-EXTRAS (owner 2026-11-29: "I don't see his picture; bring all data when we sync so we don't miss any detail; if data is
-- missing create new columns while syncing; we can't miss data"). The audit of Brijesh found 14 kinds of aXcelerate data that never reached
-- Skyline (photo, the contact comment, contact notes, overseas address, visa subclass, lead source, division / category, entry and update
-- dates, USI verified ...). Now every Refresh keeps:
--   * public.student_external_profiles: the whole aXcelerate contact record as aXcelerate sent it (every field, whatever its name, so a new
--     aXcelerate field is never lost), the photo's place in the private bucket, and when it was read. Shown on the student page.
--   * public.student_external_notes: the contact's comment and each aXcelerate contact note (GET /contact/notes/:id), one row each.
--   * enrollment_students.nationality: filled from the imported details when it is empty.
-- Kept apart from the AVETMISS source columns on purpose (the AVETMISS fields stay mapped and guarded as they are). Staff read only; the
-- import writes through axcelerate_student_extras (service role). The photo file is in the private bucket axcelerate-documents.
begin;

create table if not exists public.student_external_profiles (
  student_id uuid primary key references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  source text not null default 'axcelerate' check (source in ('axcelerate')),
  source_id text,
  -- rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  profile jsonb not null default '{}'::jsonb,
  photo_path text check (photo_path is null or photo_path like student_id::text || '/%'),
  photo_mime text,
  photo_source text,
  imported_at timestamptz not null default now()
);
alter table public.student_external_profiles enable row level security;
drop policy if exists student_external_profiles_staff_read on public.student_external_profiles;
create policy student_external_profiles_staff_read on public.student_external_profiles for select to authenticated using (public.cms_is_staff());
revoke all on public.student_external_profiles from anon;
grant select on public.student_external_profiles to authenticated;

create table if not exists public.student_external_notes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  source text not null default 'axcelerate' check (source in ('axcelerate')),
  source_key text not null unique,
  note_type text,
  body text not null check (char_length(body) between 1 and 20000),
  author text,
  noted_at timestamptz,
  imported_at timestamptz not null default now()
);
create index if not exists student_external_notes_student on public.student_external_notes(student_id);
alter table public.student_external_notes enable row level security;
drop policy if exists student_external_notes_staff_read on public.student_external_notes;
create policy student_external_notes_staff_read on public.student_external_notes for select to authenticated using (public.cms_is_staff());
revoke all on public.student_external_notes from anon;
grant select on public.student_external_notes to authenticated;

-- p_profile: the contact record (without the enrolment lists); p_photo: {path, mime, source} or null; p_notes: [{key, type, body, author, at}].
create or replace function public.axcelerate_student_extras(p_connection uuid, p_run uuid, p_actor uuid, p_student uuid, p_profile jsonb, p_photo jsonb, p_notes jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n jsonb; v_notes integer := 0; v_body text;
begin
  perform public.axcelerate_importing(p_actor);
  -- rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  if not exists (select 1 from public.enrollment_students where id = p_student) then raise exception 'Student not found' using errcode = 'P0002'; end if;
  if p_photo is not null and coalesce(p_photo->>'path', '') <> '' and split_part(p_photo->>'path', '/', 1) <> p_student::text then
    raise exception 'The photo path does not belong to the student' using errcode = '22023';
  end if;
  insert into public.student_external_profiles(student_id, source_id, profile, photo_path, photo_mime, photo_source, imported_at)
  values (p_student, public.axcelerate_text(p_profile, 'CONTACTID'), coalesce(p_profile, '{}'::jsonb),
          nullif(p_photo->>'path', ''), nullif(p_photo->>'mime', ''), nullif(p_photo->>'source', ''), now())
  on conflict (student_id) do update set source_id = excluded.source_id, profile = excluded.profile,
    photo_path = coalesce(excluded.photo_path, student_external_profiles.photo_path),
    photo_mime = coalesce(excluded.photo_mime, student_external_profiles.photo_mime),
    photo_source = coalesce(excluded.photo_source, student_external_profiles.photo_source), imported_at = now();
  for n in select value from jsonb_array_elements(coalesce(p_notes, '[]'::jsonb)) loop
    v_body := left(btrim(coalesce(n->>'body', '')), 20000);
    if v_body = '' or coalesce(n->>'key', '') = '' then continue; end if;
    insert into public.student_external_notes(student_id, source_key, note_type, body, author, noted_at)
    values (p_student, left(n->>'key', 200), left(nullif(btrim(n->>'type'), ''), 120), v_body, left(nullif(btrim(n->>'author'), ''), 200),
            case when coalesce(n->>'at', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then left(n->>'at', 16)::timestamp at time zone 'Australia/Melbourne' end)
    on conflict (source_key) do update set note_type = excluded.note_type, body = excluded.body, author = excluded.author, noted_at = excluded.noted_at, imported_at = now();
    v_notes := v_notes + 1;
  end loop;
  -- The nationality column from the imported details when it is still empty.
  -- rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
  update public.enrollment_students s set nationality = s.details->>'nationality'
   where s.id = p_student and coalesce(btrim(s.nationality), '') = '' and coalesce(btrim(s.details->>'nationality'), '') <> '';
  return jsonb_build_object('fields', (select count(*) from jsonb_object_keys(coalesce(p_profile, '{}'::jsonb))), 'notes', v_notes,
    'photo', p_photo is not null and coalesce(p_photo->>'path', '') <> '');
end $$;
revoke all on function public.axcelerate_student_extras(uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.axcelerate_student_extras(uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb) to service_role;

-- Existing data: the contact record the last import kept for each linked student, so the page shows it before the next Refresh.
insert into public.student_external_profiles(student_id, source_id, profile, imported_at)
select s.id, l.axcelerate_id, l.raw - 'ENROLMENTS' - 'PROGRAMS', l.last_imported_at
  from public.axcelerate_links l join public.enrollment_students s on s.id::text = l.target_id
 where l.entity = 'student'
on conflict (student_id) do nothing;
  -- rule-policy: technical axcelerate-student-extras 2026-11-29 owner (AXCELERATE-STUDENT-EXTRAS): keep every aXcelerate contact field, photo and notes; fixed, no configurable value.
update public.enrollment_students s set nationality = s.details->>'nationality'
 where coalesce(btrim(s.nationality), '') = '' and coalesce(btrim(s.details->>'nationality'), '') <> ''
   and exists (select 1 from public.axcelerate_links l where l.entity = 'student' and l.target_id = s.id::text);

commit;
