-- DIGITAL-ID (owner 2026-12-23): a photo ID on the phone for SLIT students, staff and trainers, with a QR anyone can scan to check it.
--   * Who gets one (worked out live on every read, so a status change takes effect at once, without a scheduled job):
--       student: while a Qualification is active (active = after induction); with several, the active one that ends last; valid to = its
--                course end including extensions (qualification_course_end_info); the student record must be Active.
--       staff / trainer: while the staff profile is active; valid to = 31 December next year (Melbourne), so it renews itself.
--       No photo = no ID. An admin can turn an ID off with a reason; only an admin turns it back on.
--   * Staff photo: private bucket id-photos (JPEG / PNG, 10 MB, like the student photo), path staff/<profile>/<file>; the person or an admin.
--     The student photo stays the induction photo (intake_enrolment_documents kind 'photo').
--   * Staff number: hr.staff_profiles.staff_number, automatic (ST0001...), unique, never reused or changed; existing staff get one here.
--   * Screen QR: <ref>.<window>.<mac>, window = 30 seconds, HMAC-SHA256 with a per-ID secret kept in skyline_private (never readable by a
--     browser); accepted in its own window and the next one, so at most 60 seconds.
--   * Printed ID: its own fixed random code p.<code> (only its SHA-256 is stored); a reprint or "report lost" cancels the old one.
--   * The public check (digital_id_check) is for the service role only: the Edge Function digital-id-check calls it (rate limit, no-store,
--     noindex) and answers only valid / not valid, with name, photo and "Current student" / "Staff" / "Trainer" when valid.
--   * Append-only log public.digital_id_events: issued, turned on / off (reason), printed, reported lost, photo added, by whom.
-- No AVETMISS data is written (student number and names are read only).
-- rules-register: DIGITAL-ID

-- ------------------------------------------------------------------------------------------------ 1. staff number
create sequence if not exists hr.staff_number_seq;
alter table hr.staff_profiles add column if not exists staff_number text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'staff_profiles_staff_number_key') then
    alter table hr.staff_profiles add constraint staff_profiles_staff_number_key unique (staff_number);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_profiles_staff_number_format') then
    alter table hr.staff_profiles add constraint staff_profiles_staff_number_format check (staff_number is null or staff_number ~ '^ST[0-9]{4,9}$');
  end if;
end $$;
comment on column hr.staff_profiles.staff_number is 'DIGITAL-ID: automatic staff number (ST0001...), unique, never reused or changed.';

-- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): staff numbers are automatic, unique and never reused or changed; no configurable value.
create or replace function hr.staff_number_assign() returns trigger
language plpgsql security definer set search_path = hr, pg_temp as $$
begin
  if tg_op = 'UPDATE' and old.staff_number is not null and new.staff_number is distinct from old.staff_number then
    raise exception 'A staff number never changes.' using errcode = '42501';
  end if;
  -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
  if new.staff_number is null and new.status in ('active', 'inactive') then
    new.staff_number := 'ST' || lpad(nextval('hr.staff_number_seq')::text, 4, '0');
  elsif tg_op = 'INSERT' and new.staff_number is not null then
    raise exception 'A staff number is given by Skyline.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function hr.staff_number_assign() from public, anon, authenticated;
drop trigger if exists staff_number_assign on hr.staff_profiles;
create trigger staff_number_assign before insert or update of staff_number, status on hr.staff_profiles
  for each row execute function hr.staff_number_assign();

-- Existing staff, oldest first.
do $$ declare r record; begin
  for r in select id from hr.staff_profiles where staff_number is null and status in ('active', 'inactive') order by created_at, id loop
    update hr.staff_profiles set staff_number = 'ST' || lpad(nextval('hr.staff_number_seq')::text, 4, '0') where id = r.id;
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------ 2. tables
create or replace function skyline_private.b64url(b bytea) returns text language sql immutable set search_path to '' as $$
  select rtrim(translate(encode(b, 'base64'), E'+/\n', '-_'), '=');
$$;
revoke all on function skyline_private.b64url(bytea) from public, anon, authenticated;

create table if not exists public.digital_ids (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('student', 'staff')),
  student_id uuid unique references public.enrollment_students(id),
  profile_id uuid unique references hr.staff_profiles(id),
  -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
  public_ref text not null unique default skyline_private.b64url(extensions.gen_random_bytes(18)),
  photo_path text,
  photo_at timestamptz,
  off_at timestamptz,
  off_reason text,
  off_by uuid,
  created_at timestamptz not null default now(),
  constraint digital_ids_holder check ((kind = 'student' and student_id is not null and profile_id is null and photo_path is null)
                                    or (kind = 'staff' and profile_id is not null and student_id is null)),
  constraint digital_ids_off_reason check (off_at is null or length(btrim(coalesce(off_reason, ''))) >= 3)
);
comment on table public.digital_ids is 'DIGITAL-ID: one photo ID per student or staff member. Validity is worked out live (digital_id_state).';

create table if not exists skyline_private.digital_id_keys (
  digital_id uuid primary key references public.digital_ids(id) on delete cascade,
  -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
  secret bytea not null default extensions.gen_random_bytes(32),
  print_hash text unique,
  print_at timestamptz
);
revoke all on table skyline_private.digital_id_keys from public, anon, authenticated;

create table if not exists public.digital_id_events (
  id bigint generated always as identity primary key,
  digital_id uuid not null references public.digital_ids(id),
  action text not null check (action in ('issued', 'turned_off', 'turned_on', 'printed', 'reprinted', 'reported_lost', 'photo_added')),
  reason text,
  actor uuid,
  at timestamptz not null default now()
);
create index if not exists digital_id_events_id_idx on public.digital_id_events(digital_id, at desc);
comment on table public.digital_id_events is 'DIGITAL-ID: append-only history of each ID.';

-- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): the ID history is append-only; no configurable value.
create or replace function skyline_private.digital_id_events_append_only() returns trigger language plpgsql set search_path to '' as $$
begin raise exception 'The ID history cannot be changed or deleted.' using errcode = '42501'; end $$;
drop trigger if exists digital_id_events_append_only on public.digital_id_events;
create trigger digital_id_events_append_only before update or delete on public.digital_id_events
  for each row execute function skyline_private.digital_id_events_append_only();
drop trigger if exists digital_id_events_no_truncate on public.digital_id_events;
create trigger digital_id_events_no_truncate before truncate on public.digital_id_events
  for each statement execute function skyline_private.digital_id_events_append_only();

alter table public.digital_ids enable row level security;
alter table public.digital_id_events enable row level security;
-- Switch view: writes made while an admin views as someone are logged with the real admin.
select public.admin_view_attach('public.digital_ids');
select public.admin_view_attach('public.digital_id_events');
alter table skyline_private.digital_id_keys enable row level security;
revoke all on table public.digital_ids, public.digital_id_events from anon, authenticated;
grant select on table public.digital_ids, public.digital_id_events to authenticated;

create or replace function public.digital_id_my_profile() returns uuid
language sql stable security definer set search_path = hr, pg_temp as $$
  select p.id from hr.staff_profiles p where p.auth_user_id = auth.uid() and auth.uid() is not null;
$$;
revoke all on function public.digital_id_my_profile() from public, anon;
grant execute on function public.digital_id_my_profile() to authenticated, service_role;

drop policy if exists digital_ids_read on public.digital_ids;
create policy digital_ids_read on public.digital_ids for select to authenticated using (
  public.cms_is_admin()
  or (student_id is not null and student_id = public.portal_student_id())
  or (profile_id is not null and profile_id = public.digital_id_my_profile()));
drop policy if exists digital_id_events_read on public.digital_id_events;
create policy digital_id_events_read on public.digital_id_events for select to authenticated using (
  public.cms_is_admin() or exists (select 1 from public.digital_ids d where d.id = digital_id
    and ((d.student_id is not null and d.student_id = public.portal_student_id()) or (d.profile_id is not null and d.profile_id = public.digital_id_my_profile()))));

-- ------------------------------------------------------------------------------------------------ 3. staff photo bucket
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('id-photos', 'id-photos', false, 10485760, array['image/jpeg', 'image/png'])
-- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png'];

-- rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): a staff photo is read and added only by that person or an admin; no configurable value.
drop policy if exists id_photos_insert on storage.objects;
create policy id_photos_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'id-photos' and (storage.foldername(name))[1] = 'staff' and array_length(storage.foldername(name), 1) = 2
  and ((storage.foldername(name))[2] = public.digital_id_my_profile()::text or public.cms_is_admin()));
drop policy if exists id_photos_read on storage.objects;
create policy id_photos_read on storage.objects for select to authenticated using (
  bucket_id = 'id-photos' and (storage.foldername(name))[1] = 'staff'
  and ((storage.foldername(name))[2] = public.digital_id_my_profile()::text or public.cms_is_admin()));

-- ------------------------------------------------------------------------------------------------ 4. state (live)
create or replace function skyline_private.digital_id_today() returns date language sql stable set search_path to '' as $$
  select (now() at time zone 'Australia/Melbourne')::date;
$$;

-- The student's active Qualification that ends last (null when none).
create or replace function skyline_private.digital_id_student_qualification(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r record; v_best jsonb; v_end date;
begin
  for r in select e.id, e.course_id from public.intake_enrolments e
            -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
            where e.student_id = p_student and e.status = 'active' and e.archived_at is null loop
    v_end := nullif(public.qualification_course_end_info(r.id)->>'courseEnd', '')::date;
    if v_best is null or (v_end is not null and (nullif(v_best->>'end', '')::date is null or v_end > (v_best->>'end')::date)) then
      v_best := jsonb_build_object('id', r.id, 'end', v_end,
        'course', coalesce((select nullif(c.name, '') from public.cms_courses c where c.id = r.course_id), 'Course'));
    end if;
  end loop;
  return v_best;
end $$;
revoke all on function skyline_private.digital_id_student_qualification(uuid) from public, anon, authenticated;

-- The latest induction photo of a student (the bytes, or null).
create or replace function skyline_private.digital_id_student_photo(p_student uuid) returns public.intake_enrolment_documents
language sql stable security definer set search_path = public, pg_temp as $$
  select d.* from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
   -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
   where e.student_id = p_student and d.kind = 'photo' and d.content is not null order by d.created_at desc limit 1;
$$;
revoke all on function skyline_private.digital_id_student_photo(uuid) from public, anon, authenticated;

-- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): who holds a valid ID and until when, worked out live; no configurable value.
create or replace function skyline_private.digital_id_state(p_kind text, p_holder uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
-- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
declare d public.digital_ids; s public.enrollment_students; p hr.staff_profiles; q jsonb; v_to date; v_missing jsonb := '[]'::jsonb;
  v_name text; v_line text; v_label text; v_number text; v_photo boolean; v_stop text; v_today date := skyline_private.digital_id_today();
begin
  if p_kind = 'student' then
    select * into d from public.digital_ids where student_id = p_holder;
    select * into s from public.enrollment_students where id = p_holder;
    if s.id is null then return null; end if;
    q := skyline_private.digital_id_student_qualification(s.id);
    v_name := btrim(coalesce(s.full_name, ''));
    v_line := q->>'course'; v_label := 'Current student'; v_number := s.student_number;
    v_to := nullif(q->>'end', '')::date;
    -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
    v_photo := exists (select 1 from public.intake_enrolment_documents x join public.intake_enrolments e on e.id = x.enrolment_id
                        where e.student_id = s.id and x.kind = 'photo' and x.content is not null);
    -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
    if coalesce(s.status, '') <> 'Active' then v_stop := 'Your student record is not active.';
    elsif q is null then v_stop := 'You have no Qualification in progress. Your ID starts after your induction.';
    elsif v_to is null then v_stop := 'Your course end date is missing. Ask Student Services.';
    elsif v_to < v_today then v_stop := 'Your course has ended.';
    end if;
    if not v_photo then
      v_missing := v_missing || jsonb_build_object('key', 'photo', 'text', 'Your photo is missing. It is taken at induction: ask Student Services to take it.');
    end if;
  elsif p_kind = 'staff' then
    select * into d from public.digital_ids where profile_id = p_holder;
    select * into p from hr.staff_profiles where id = p_holder;
    if p.id is null then return null; end if;
    v_name := btrim(concat_ws(' ', p.first_name, p.last_name));
    v_label := case when hr.staff_is_trainer(p.id) then 'Trainer' else 'Staff' end;
    v_line := case when v_label = 'Trainer' then 'Trainer'
                   else coalesce((select nullif(btrim(e.job_title), '') from hr.employment e where e.profile_id = p.id), 'Staff') end;
    v_number := p.staff_number;
    v_to := make_date(extract(year from v_today)::int + 1, 12, 31);
    v_photo := d.photo_path is not null;
    -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
    if p.status <> 'active' then v_stop := 'Your staff profile is not active.'; end if;
    if not v_photo then
      v_missing := v_missing || jsonb_build_object('key', 'photo', 'text', 'Add your photo: tap Take photo below, or ask HR to take it.');
    end if;
  else
    return null;
  end if;
  if d.off_at is not null then v_stop := 'This ID was turned off by SLIT. Ask Student Services or HR.'; end if;
  return jsonb_build_object('id', d.id, 'kind', p_kind, 'holder', p_holder, 'name', v_name, 'line', v_line, 'label', v_label,
    'number', v_number, 'validTo', v_to, 'photo', v_photo, 'missing', v_missing,
    'valid', v_stop is null and v_photo, 'stopped', v_stop, 'off', d.off_at is not null, 'offReason', d.off_reason, 'offAt', d.off_at);
end $$;
revoke all on function skyline_private.digital_id_state(text, uuid) from public, anon, authenticated;

-- The ID row (made on first use, logged once as issued).
create or replace function skyline_private.digital_id_ensure(p_kind text, p_holder uuid, p_actor uuid) returns public.digital_ids
language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.digital_ids;
begin
  select * into d from public.digital_ids where (p_kind = 'student' and student_id = p_holder) or (p_kind = 'staff' and profile_id = p_holder);
  if d.id is null then
    insert into public.digital_ids(kind, student_id, profile_id)
    values (p_kind, case when p_kind = 'student' then p_holder end, case when p_kind = 'staff' then p_holder end)
    on conflict do nothing returning * into d;
    if d.id is null then
      select * into d from public.digital_ids where (p_kind = 'student' and student_id = p_holder) or (p_kind = 'staff' and profile_id = p_holder);
    else
      insert into skyline_private.digital_id_keys(digital_id) values (d.id);
      insert into public.digital_id_events(digital_id, action, actor) values (d.id, 'issued', p_actor);
    end if;
  end if;
  return d;
end $$;
revoke all on function skyline_private.digital_id_ensure(text, uuid, uuid) from public, anon, authenticated;

-- The holder of the signed-in person for a kind (null when none).
create or replace function skyline_private.digital_id_me(p_kind text) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select case p_kind when 'student' then public.portal_student_id() when 'staff' then public.digital_id_my_profile() end;
$$;
revoke all on function skyline_private.digital_id_me(text) from public, anon, authenticated;

-- May the caller act on this ID (its holder, or an admin)?
create or replace function skyline_private.digital_id_may(d public.digital_ids) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public.cms_is_admin(), false)
      or coalesce(d.student_id is not null and d.student_id = public.portal_student_id(), false)
      or coalesce(d.profile_id is not null and d.profile_id = public.digital_id_my_profile(), false);
$$;
revoke all on function skyline_private.digital_id_may(public.digital_ids) from public, anon, authenticated;

create or replace function skyline_private.digital_id_photo(d public.digital_ids) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare x public.intake_enrolment_documents;
begin
  if d.kind = 'student' then
    x := skyline_private.digital_id_student_photo(d.student_id);
    if x.id is null then return null; end if;
    return jsonb_build_object('type', 'data', 'data', 'data:' || coalesce(nullif(x.mime_type, ''), 'image/jpeg') || ';base64,' || replace(encode(x.content, 'base64'), E'\n', ''));
  end if;
  if d.photo_path is null then return null; end if;
  return jsonb_build_object('type', 'storage', 'bucket', 'id-photos', 'path', d.photo_path);
end $$;
revoke all on function skyline_private.digital_id_photo(public.digital_ids) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ 5. holder functions
-- The signed-in person's own ID (kind 'student' from the student portal, 'staff' from the staff portal).
create or replace function public.digital_id_mine(p_kind text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_holder uuid := skyline_private.digital_id_me(p_kind); d public.digital_ids; st jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if v_holder is null then return jsonb_build_object('available', false); end if;
  d := skyline_private.digital_id_ensure(p_kind, v_holder, auth.uid());
  st := skyline_private.digital_id_state(p_kind, v_holder);
  return st || jsonb_build_object('available', true, 'photoSource', skyline_private.digital_id_photo(d),
    'printed', (select k.print_hash is not null from skyline_private.digital_id_keys k where k.digital_id = d.id));
end $$;

-- The screen QR: changes every 30 seconds, accepted for at most 60 (its window and the next).
-- rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the screen QR is signed on the server, changes every 30 seconds and is accepted for at most 60; no configurable value.
create or replace function public.digital_id_qr(p_kind text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_holder uuid := skyline_private.digital_id_me(p_kind); d public.digital_ids; st jsonb; k skyline_private.digital_id_keys;
  v_now numeric := extract(epoch from clock_timestamp()); v_w bigint := floor(v_now / 30)::bigint;
begin
  if auth.uid() is null or v_holder is null then raise exception 'There is no ID for this account.' using errcode = '42501'; end if;
  d := skyline_private.digital_id_ensure(p_kind, v_holder, auth.uid());
  st := skyline_private.digital_id_state(p_kind, v_holder);
  if not (st->>'valid')::boolean then raise exception 'This ID is not valid.' using errcode = '42501'; end if;
  select * into k from skyline_private.digital_id_keys where digital_id = d.id;
  return jsonb_build_object('code', d.public_ref || '.' || v_w || '.' ||
      left(encode(extensions.hmac(convert_to(d.public_ref || ':' || v_w, 'UTF8'), k.secret, 'sha256'), 'hex'), 32),
    'refreshIn', greatest(1, ceil((v_w + 1) * 30 - v_now))::int);
end $$;

-- A printed ID: a new fixed random code (a reprint cancels the old one). Its holder or an admin.
-- rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): a printed ID has its own fixed code; a reprint or a lost report cancels the old one; no configurable value.
create or replace function public.digital_id_print(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.digital_ids; st jsonb; v_code text := skyline_private.b64url(extensions.gen_random_bytes(24)); v_had boolean;
begin
  select * into d from public.digital_ids where id = p_id;
  if d.id is null or not skyline_private.digital_id_may(d) then raise exception 'You can only print your own ID.' using errcode = '42501'; end if;
  st := skyline_private.digital_id_state(d.kind, coalesce(d.student_id, d.profile_id));
  if not (st->>'valid')::boolean then raise exception 'This ID is not valid, so it cannot be printed.' using errcode = '42501'; end if;
  select print_hash is not null into v_had from skyline_private.digital_id_keys where digital_id = d.id;
  update skyline_private.digital_id_keys set print_hash = encode(extensions.digest('p.' || v_code, 'sha256'), 'hex'), print_at = now() where digital_id = d.id;
  insert into public.digital_id_events(digital_id, action, reason, actor)
  values (d.id, case when v_had then 'reprinted' else 'printed' end, case when v_had then 'The earlier printed ID no longer works.' end, auth.uid());
  return st || jsonb_build_object('printCode', 'p.' || v_code, 'photoSource', skyline_private.digital_id_photo(d));
end $$;

create or replace function public.digital_id_report_lost(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.digital_ids;
begin
  select * into d from public.digital_ids where id = p_id;
  if d.id is null or not skyline_private.digital_id_may(d) then raise exception 'You can only report your own ID.' using errcode = '42501'; end if;
  if not exists (select 1 from skyline_private.digital_id_keys where digital_id = d.id and print_hash is not null) then
    return jsonb_build_object('ok', true, 'hadPrinted', false);
  end if;
  update skyline_private.digital_id_keys set print_hash = null, print_at = null where digital_id = d.id;
  insert into public.digital_id_events(digital_id, action, reason, actor) values (d.id, 'reported_lost', 'The printed ID no longer works.', auth.uid());
  return jsonb_build_object('ok', true, 'hadPrinted', true);
end $$;

-- A staff photo already uploaded to id-photos (staff/<profile>/<file>), by the person or an admin.
create or replace function public.digital_id_staff_photo_set(p_profile uuid, p_path text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.digital_ids; o record;
begin
  if auth.uid() is null or not coalesce(public.cms_is_admin() or p_profile = public.digital_id_my_profile(), false) then
    raise exception 'Only the staff member or an admin can add this photo.' using errcode = '42501';
  end if;
  if p_path is null or p_path !~ ('^staff/' || p_profile::text || '/[A-Za-z0-9._-]{1,120}$') then
    raise exception 'The photo address is not valid.' using errcode = '22023';
  end if;
  select name, metadata into o from storage.objects where bucket_id = 'id-photos' and name = p_path;
  if o.name is null then raise exception 'The photo was not uploaded.' using errcode = '22023'; end if;
  -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): a staff photo is a JPEG or PNG of 10 MB at most, like the student photo; no configurable value.
  if coalesce(o.metadata->>'mimetype', '') not in ('image/jpeg', 'image/png') then raise exception 'The photo must be a JPEG or PNG file.' using errcode = '22023'; end if;
  if coalesce((o.metadata->>'size')::bigint, 0) > 10485760 then raise exception 'The photo is too large (up to 10 MB).' using errcode = '22023'; end if;
  d := skyline_private.digital_id_ensure('staff', p_profile, auth.uid());
  update public.digital_ids set photo_path = p_path, photo_at = now() where id = d.id;
  insert into public.digital_id_events(digital_id, action, actor) values (d.id, 'photo_added', auth.uid());
  return skyline_private.digital_id_state('staff', p_profile);
end $$;

-- ------------------------------------------------------------------------------------------------ 6. admin
-- rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): only an admin turns an ID off (with a reason) or back on; no configurable value.
create or replace function public.digital_id_turn(p_id uuid, p_on boolean, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.digital_ids; v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an admin can turn an ID on or off.' using errcode = '42501'; end if;
  select * into d from public.digital_ids where id = p_id for update;
  if d.id is null then raise exception 'ID not found.' using errcode = 'P0002'; end if;
  if p_on then
    if d.off_at is null then return skyline_private.digital_id_state(d.kind, coalesce(d.student_id, d.profile_id)); end if;
    update public.digital_ids set off_at = null, off_reason = null, off_by = null where id = d.id;
    insert into public.digital_id_events(digital_id, action, reason, actor) values (d.id, 'turned_on', v_reason, auth.uid());
  else
    if v_reason is null or length(v_reason) < 3 then raise exception 'Give a reason for turning the ID off.' using errcode = '22023'; end if;
    update public.digital_ids set off_at = now(), off_reason = left(v_reason, 500), off_by = auth.uid() where id = d.id;
    insert into public.digital_id_events(digital_id, action, reason, actor) values (d.id, 'turned_off', left(v_reason, 500), auth.uid());
  end if;
  return skyline_private.digital_id_state(d.kind, coalesce(d.student_id, d.profile_id));
end $$;

-- Everyone who can hold an ID, for the admin Cards page. Filter: all | students | staff | trainers | stopped | photo_missing.
-- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
create or replace function public.digital_id_admin_list(p_search text default null, p_filter text default 'all') returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare v_q text := lower(nullif(btrim(coalesce(p_search, '')), '')); v_rows jsonb := '[]'::jsonb; r record; st jsonb; v_kind text; v_count int := 0;
begin
  -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Admins only.' using errcode = '42501'; end if;
  for r in
    select 'student'::text kind, s.id holder, btrim(coalesce(s.full_name, '')) nm, s.student_number num
      from public.enrollment_students s
     where p_filter in ('all', 'students', 'stopped', 'photo_missing')
       -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
       and exists (select 1 from public.intake_enrolments e where e.student_id = s.id and e.archived_at is null and e.status <> 'tentative')
       and (v_q is null or lower(coalesce(s.full_name, '') || ' ' || coalesce(s.student_number, '')) like '%' || v_q || '%')
    union all
    select 'staff', p.id, concat_ws(' ', p.first_name, p.last_name), p.staff_number
      from hr.staff_profiles p
     where p_filter in ('all', 'staff', 'trainers', 'stopped', 'photo_missing') and p.status in ('active', 'inactive')
       and (v_q is null or lower(concat_ws(' ', p.first_name, p.last_name, p.staff_number, p.email)) like '%' || v_q || '%')
    order by 3
  loop
    st := skyline_private.digital_id_state(r.kind, r.holder);
    continue when st is null;
    continue when p_filter = 'staff' and st->>'label' <> 'Staff';
    continue when p_filter = 'trainers' and st->>'label' <> 'Trainer';
    continue when p_filter = 'stopped' and (st->>'valid')::boolean;
    continue when p_filter = 'photo_missing' and (st->>'photo')::boolean;
    v_count := v_count + 1;
    exit when v_count > 300;
    v_rows := v_rows || st;
  end loop;
  return jsonb_build_object('rows', v_rows, 'more', v_count > 300);
end $$;

-- An admin's view of one person's ID (made on first use), with its history.
create or replace function public.digital_id_admin_open(p_kind text, p_holder uuid) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.digital_ids;
begin
  -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Admins only.' using errcode = '42501'; end if;
  if skyline_private.digital_id_state(p_kind, p_holder) is null then raise exception 'Person not found.' using errcode = 'P0002'; end if;
  d := skyline_private.digital_id_ensure(p_kind, p_holder, auth.uid());
  return skyline_private.digital_id_state(p_kind, p_holder) || jsonb_build_object(
    'photoSource', skyline_private.digital_id_photo(d),
    'printed', (select k.print_hash is not null from skyline_private.digital_id_keys k where k.digital_id = d.id),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'reason', e.reason, 'at', e.at,
        -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
        'by', coalesce((select u.name from public.cms_users u where u.auth_user_id = e.actor limit 1),
                       (select concat_ws(' ', p.first_name, p.last_name) from hr.staff_profiles p where p.auth_user_id = e.actor limit 1),
                       -- rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID validity, codes and checks; no configurable value.
                       (select s.full_name from public.enrollment_students s where s.id = d.student_id and s.id = public.portal_student_id()), 'The holder'))
        order by e.at desc, e.id desc) from public.digital_id_events e where e.digital_id = d.id), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------------------------------------ 7. public check (service role only)
-- rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public check shows only valid / not valid, and when valid only the photo, name and type; no configurable value.
create or replace function public.digital_id_check(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_code text := btrim(coalesce(p_code, '')); v_parts text[]; d public.digital_ids; k skyline_private.digital_id_keys; st jsonb;
  v_w bigint := floor(extract(epoch from clock_timestamp()) / 30)::bigint; v_cw bigint; v_mac text; v_ok boolean := false;
begin
  if length(v_code) between 34 and 40 and v_code ~ '^p\.[A-Za-z0-9_-]{32}$' then
    select * into k from skyline_private.digital_id_keys where print_hash = encode(extensions.digest(v_code, 'sha256'), 'hex');
    if k.digital_id is not null then select * into d from public.digital_ids where id = k.digital_id; v_ok := true; end if;
  elsif length(v_code) <= 80 and v_code ~ '^[A-Za-z0-9_-]{24}\.[0-9]{1,12}\.[0-9a-f]{32}$' then
    v_parts := string_to_array(v_code, '.');
    v_cw := v_parts[2]::bigint;
    if v_cw in (v_w, v_w - 1) then
      select * into d from public.digital_ids where public_ref = v_parts[1];
      if d.id is not null then
        select * into k from skyline_private.digital_id_keys where digital_id = d.id;
        v_mac := left(encode(extensions.hmac(convert_to(d.public_ref || ':' || v_cw, 'UTF8'), k.secret, 'sha256'), 'hex'), 32);
        v_ok := v_mac = v_parts[3];
      end if;
    end if;
  end if;
  if not v_ok or d.id is null then return jsonb_build_object('valid', false); end if;
  st := skyline_private.digital_id_state(d.kind, coalesce(d.student_id, d.profile_id));
  if st is null or not (st->>'valid')::boolean then return jsonb_build_object('valid', false); end if;
  return jsonb_build_object('valid', true, 'name', st->>'name', 'label', st->>'label', 'photo', skyline_private.digital_id_photo(d));
end $$;

-- ------------------------------------------------------------------------------------------------ 8. grants
revoke all on function public.digital_id_mine(text), public.digital_id_qr(text), public.digital_id_print(uuid), public.digital_id_report_lost(uuid),
  public.digital_id_staff_photo_set(uuid, text), public.digital_id_turn(uuid, boolean, text), public.digital_id_admin_list(text, text),
  public.digital_id_admin_open(text, uuid), public.digital_id_check(text) from public, anon, authenticated;
grant execute on function public.digital_id_mine(text), public.digital_id_qr(text), public.digital_id_print(uuid), public.digital_id_report_lost(uuid),
  public.digital_id_staff_photo_set(uuid, text), public.digital_id_turn(uuid, boolean, text), public.digital_id_admin_list(text, text),
  public.digital_id_admin_open(text, uuid) to authenticated, service_role;
grant execute on function public.digital_id_check(text) to service_role;
revoke all on function skyline_private.digital_id_today() from public, anon, authenticated;

-- The new digital-id-check function may report its own server errors (added to whatever list is live).
do $do$
declare names text[] := public.edge_function_names();
begin
  names := array(select distinct x from unnest(names || array['digital-id-check']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
end $do$;
