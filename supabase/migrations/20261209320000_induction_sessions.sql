-- INDUCTION-SESSIONS (owner 2026-12-09: "Students in Awaiting induction can complete their induction only during an induction session a
-- staff member has started on campus. Staff do one action per session, not per student.")
-- 1. induction_sessions (campus, room, start / end, started / ended by), induction_session_students (scans, signing, confirmation), and
--    induction_session_attempts (every scan or code try; wrong / expired ones are rate limited: 10 per student per 15 minutes).
-- 2. The session screen shows a QR (a token that changes every 30 seconds; the previous one is accepted for 30 seconds more) and a short
--    code. A valid scan / code gives that student a signing pass for that session; the pass is checked again when they sign, and only
--    while the session is open (it closes when staff end it or at its end time).
-- 3. induction_submit: the student signs only with a valid pass; signing no longer records the induction. Staff confirm attendance at the
--    end of the session ("Confirm all present", one tick per student, on by default for everyone who signed): the induction is recorded
--    (witness = that staff member, method = session, session, campus / room, time) and the Qualification starts as before (PreReq-first
--    placement; "Induction done: placement needs attention" when it cannot). A student left unticked stays signed but unconfirmed, with a
--    note, and must attend another session (they scan there and are confirmed there). Signed students not confirmed when a session
--    closes by itself are listed on the Inductions page and in the next session's review.
-- 4. "Start induction on this device" (a student without a phone): the dialog on the staff screen; the student signs, the staff member
--    ticks that they witnessed it in person, and the induction is recorded at once (method = device).
-- 5. Staff (CMS admin access to applications) see the Inductions page; starting, ending and confirming need an active staff profile.
-- None of this feeds an AVETMISS NAT file (the induction date only decides when the Qualification starts, as before).

-- ------------------------------------------------------------------------------------------------------------------------- 1. tables
create table public.induction_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  location_id uuid not null references public.locations(id) on delete restrict,
  room_id uuid references public.classrooms(id) on delete set null,
  campus text not null check (char_length(campus) between 1 and 200),
  room text check (room is null or char_length(room) <= 200),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  started_by uuid not null,
  started_by_name text not null,
  started_by_staff uuid,
  ended_at timestamptz,
  ended_by uuid,
  ended_by_name text,
  secret bytea not null default extensions.gen_random_bytes(32),
  created_at timestamptz not null default now(),
  constraint induction_sessions_times check (ends_at > starts_at and ends_at <= starts_at + interval '12 hours')
);
comment on table public.induction_sessions is 'INDUCTION-SESSIONS: an in-person induction session a staff member started on campus (QR on the classroom screen).';
create index induction_sessions_open_idx on public.induction_sessions(ends_at) where ended_at is null;
alter table public.induction_sessions enable row level security;
revoke all on table public.induction_sessions from public, anon, authenticated;

create table public.induction_session_students (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.induction_sessions(id) on delete restrict,
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  student_user uuid not null,
  pass_hash text not null,
  first_scan_at timestamptz not null default now(),
  last_scan_at timestamptz not null default now(),
  scans integer not null default 1,
  signed_at timestamptz,
  submission_id uuid references public.application_induction_submissions(id) on delete set null,
  status text not null default 'scanned' check (status in ('scanned', 'signed', 'confirmed', 'not_present')),
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  note text check (note is null or char_length(note) <= 500),
  unique (session_id, application_id)
);
comment on table public.induction_session_students is 'INDUCTION-SESSIONS: a student who scanned the session QR / code, signed in it, and was confirmed present (or not) by staff.';
create index induction_session_students_app_idx on public.induction_session_students(application_id);
alter table public.induction_session_students enable row level security;
revoke all on table public.induction_session_students from public, anon, authenticated;

create table public.induction_session_attempts (
  id bigint generated always as identity primary key,
  user_id uuid,
  session_id uuid,
  ok boolean not null,
  reason text,
  ip text,
  at timestamptz not null default now()
);
comment on table public.induction_session_attempts is 'INDUCTION-SESSIONS: every scan / code try of a student (rate limit: 10 wrong or expired per student per 15 minutes).';
create index induction_session_attempts_user_idx on public.induction_session_attempts(user_id, at desc);
alter table public.induction_session_attempts enable row level security;
revoke all on table public.induction_session_attempts from public, anon, authenticated;

select public.admin_view_attach('public.induction_sessions');
select public.admin_view_attach('public.induction_session_students');
select public.admin_view_attach('public.induction_session_attempts');

alter table public.application_inductions
  add column if not exists method text check (method is null or method in ('record', 'online', 'session', 'device')),
  add column if not exists session_id uuid references public.induction_sessions(id) on delete set null,
  add column if not exists witness_user uuid,
  add column if not exists witness_name text check (witness_name is null or char_length(witness_name) <= 200),
  add column if not exists witnessed_at timestamptz,
  add column if not exists campus text check (campus is null or char_length(campus) <= 200),
  add column if not exists room text check (room is null or char_length(room) <= 200);
comment on column public.application_inductions.method is 'INDUCTION-SESSIONS: record (Record induction), online (signed online before sessions), session (confirmed at an induction session), device (signed on a staff device, witnessed).';

alter table public.application_induction_submissions
  add column if not exists session_id uuid references public.induction_sessions(id) on delete set null,
  add column if not exists method text check (method is null or method in ('online', 'session', 'device')),
  add column if not exists device_staff uuid,
  add column if not exists device_staff_name text;
comment on column public.application_induction_submissions.session_id is 'INDUCTION-SESSIONS: the session in which the student signed (method session).';

-- ------------------------------------------------------------------------------------------------------------------------ 2. helpers
-- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): the QR token changes every 30 seconds and the previous one is accepted for 30 seconds more; the short code (6 letters / digits, no look-alikes) changes with it; no configurable value.
create or replace function skyline_private.induction_session_token(p_session uuid, p_secret bytea, p_window bigint) returns text
language sql immutable set search_path to '' as $$
  select left(encode(extensions.hmac(convert_to(p_session::text || ':t:' || p_window, 'UTF8'), p_secret, 'sha256'), 'hex'), 24);
$$;
create or replace function skyline_private.induction_session_code(p_session uuid, p_secret bytea, p_window bigint) returns text
language sql immutable set search_path to '' as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(h, i) % 32) + 1, 1), '' order by i)
    from (select extensions.hmac(convert_to(p_session::text || ':c:' || p_window, 'UTF8'), p_secret, 'sha256') h) x, generate_series(0, 5) i;
$$;
create or replace function skyline_private.induction_window() returns bigint
language sql stable set search_path to '' as $$ select floor(extract(epoch from now()) / 30)::bigint; $$;
create or replace function skyline_private.induction_session_is_open(s public.induction_sessions) returns boolean
language sql stable set search_path to '' as $$ select s.id is not null and s.ended_at is null and now() < s.ends_at; $$;
revoke all on function skyline_private.induction_session_token(uuid, bytea, bigint) from public, anon, authenticated;
revoke all on function skyline_private.induction_session_code(uuid, bytea, bigint) from public, anon, authenticated;
revoke all on function skyline_private.induction_window() from public, anon, authenticated;
revoke all on function skyline_private.induction_session_is_open(public.induction_sessions) from public, anon, authenticated;

-- Staff who run sessions: CMS admin access (as for every application screen) and an active HR staff profile.
-- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): starting, ending and confirming a session need an active staff profile; no configurable value.
create or replace function skyline_private.induction_staff_check() returns void
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  if public.asm_trainer_profile() is null then
    raise exception 'You need an active staff profile to run induction sessions. Ask HR to add one.' using errcode = '42501';
  end if;
end $$;
revoke all on function skyline_private.induction_staff_check() from public, anon, authenticated;

-- The session's local date (Melbourne): the induction date of students confirmed in it.
create or replace function skyline_private.induction_session_day(s public.induction_sessions) returns date
language sql stable set search_path to '' as $$ select (s.starts_at at time zone 'Australia/Melbourne')::date; $$;
revoke all on function skyline_private.induction_session_day(public.induction_sessions) from public, anon, authenticated;

create or replace function skyline_private.induction_session_json(s public.induction_sessions) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('id', s.id, 'campus', s.campus, 'room', s.room, 'locationId', s.location_id, 'roomId', s.room_id,
    'startsAt', s.starts_at, 'endsAt', s.ends_at, 'startedBy', s.started_by_name, 'endedAt', s.ended_at, 'endedBy', s.ended_by_name,
    'open', skyline_private.induction_session_is_open(s),
    'closedAutomatically', s.ended_at is null and now() >= s.ends_at,
    'day', skyline_private.induction_session_day(s));
$$;
revoke all on function skyline_private.induction_session_json(public.induction_sessions) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------------- 3. staff actions
create or replace function public.induction_session_start(p_location uuid, p_room uuid, p_ends_at timestamptz) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare l public.locations; r public.classrooms; s public.induction_sessions;
begin
  perform skyline_private.induction_staff_check();
  select * into l from public.locations where id = p_location and is_active;
  if l.id is null then raise exception 'Choose the campus.' using errcode = '22023'; end if;
  if p_room is not null then
    select * into r from public.classrooms where id = p_room and is_active;
    if r.id is null or r.location_id is distinct from l.id then raise exception 'Choose a room on this campus.' using errcode = '22023'; end if;
  end if;
  -- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): a session ends after it starts and lasts at most 12 hours (default 2 hours on the screen); no configurable value.
  if p_ends_at is null or p_ends_at <= now() + interval '5 minutes' then raise exception 'Choose an end time at least 5 minutes from now.' using errcode = '22023'; end if;
  if p_ends_at > now() + interval '12 hours' then raise exception 'A session lasts at most 12 hours.' using errcode = '22023'; end if;
  insert into public.induction_sessions(location_id, room_id, campus, room, ends_at, started_by, started_by_name, started_by_staff)
  values (l.id, r.id, l.name, r.name, p_ends_at, auth.uid(), coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff'), public.asm_trainer_profile())
  returning * into s;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), s.started_by_name, 'slit_admin', 'induction_session_started', 'induction_session', s.id::text,
          jsonb_build_object('campus', s.campus, 'room', s.room, 'endsAt', s.ends_at));
  return skyline_private.induction_session_json(s);
end $$;

-- The QR token and short code to show now (the screen asks again every few seconds).
create or replace function public.induction_session_token(p_session uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.induction_sessions; w bigint := skyline_private.induction_window();
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if not skyline_private.induction_session_is_open(s) then
    return jsonb_build_object('open', false, 'session', skyline_private.induction_session_json(s));
  end if;
  return jsonb_build_object('open', true, 'session', skyline_private.induction_session_json(s),
    'token', skyline_private.induction_session_token(s.id, s.secret, w), 'code', skyline_private.induction_session_code(s.id, s.secret, w),
    'secondsLeft', greatest(1, ((w + 1) * 30 - extract(epoch from now()))::integer));
end $$;

-- Who scanned, who is signing, who signed (the screen asks every 5 seconds).
create or replace function public.induction_session_live(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.induction_sessions;
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('session', skyline_private.induction_session_json(s),
    'students', coalesce((select jsonb_agg(jsonb_build_object('applicationId', x.application_id, 'reference', a.reference, 'name', a.student_name,
        'studentId', a.student_id, 'status', x.status, 'scannedAt', x.first_scan_at, 'lastScanAt', x.last_scan_at,
        'signedAt', coalesce(x.signed_at, sub.signed_at), 'signed', sub.id is not null, 'note', x.note,
        'inducted', exists (select 1 from public.application_inductions i where i.application_id = x.application_id))
        order by x.first_scan_at)
      from public.induction_session_students x join public.enrollment_applications a on a.id = x.application_id
      left join public.application_induction_submissions sub on sub.application_id = x.application_id
     where x.session_id = s.id), '[]'::jsonb));
end $$;

-- Students to confirm: everyone who scanned this session and has signed (here or earlier), and signed students not confirmed
-- in a session that closed by itself (they show in the next session's review). Never a student marked not present elsewhere
-- unless they scanned this session.
create or replace function skyline_private.induction_to_confirm(p_session uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(r order by r->>'signedAt'), '[]'::jsonb) from (
    select jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'name', a.student_name, 'studentId', a.student_id,
      'signedAt', sub.signed_at, 'signedSessionId', sub.session_id, 'origin', case when x.id is not null then 'this' else 'earlier' end,
      'campus', coalesce(ss.campus, cs.campus), 'room', coalesce(ss.room, cs.room), 'sessionDay', coalesce(skyline_private.induction_session_day(ss), skyline_private.induction_session_day(cs)),
      'confirmSessionId', coalesce(x.session_id, sub.session_id)) r
      from public.application_induction_submissions sub
      join public.enrollment_applications a on a.id = sub.application_id
      left join public.induction_session_students x on x.application_id = a.id and x.session_id = p_session
      left join public.induction_sessions ss on ss.id = x.session_id
      left join public.induction_sessions cs on cs.id = sub.session_id
     where a.status = 'awaiting_induction'
       and not exists (select 1 from public.application_inductions i where i.application_id = a.id)
       and (x.id is not null and x.status in ('scanned', 'signed')
            or (p_session is null or x.id is null) and sub.session_id is not null and cs.id is not null and not skyline_private.induction_session_is_open(cs)
               and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = sub.session_id and y.status = 'not_present'))
  ) q;
$$;
revoke all on function skyline_private.induction_to_confirm(uuid) from public, anon, authenticated;

create or replace function public.induction_session_end(p_session uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare s public.induction_sessions;
begin
  perform skyline_private.induction_staff_check();
  select * into s from public.induction_sessions where id = p_session for update;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  if s.ended_at is null then
    update public.induction_sessions set ended_at = least(now(), ends_at), ended_by = auth.uid(),
      ended_by_name = coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff')
     where id = s.id returning * into s;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
    values (auth.uid(), s.ended_by_name, 'slit_admin', 'induction_session_ended', 'induction_session', s.id::text,
            jsonb_build_object('campus', s.campus, 'room', s.room, 'endedAt', s.ended_at));
  end if;
  return jsonb_build_object('session', skyline_private.induction_session_json(s), 'review', skyline_private.induction_to_confirm(s.id));
end $$;

create or replace function public.induction_session_review(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return skyline_private.induction_to_confirm(p_session);
end $$;

-- Confirm one student present (the screen's "Confirm all present" calls it for each ticked student, with the office-use copy of the form).
-- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): staff confirm the student attended in person (witness tick); the induction is recorded with the witness, the session, campus / room and time, and the Qualification starts as for Record induction; no configurable value.
create or replace function public.induction_session_confirm(p_session uuid, p_application uuid, p_witness boolean, p_pdf jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; sub public.application_induction_submissions; x public.induction_session_students; s public.induction_sessions;
        v_name text; v_pdf bytea; v_sha text; v_result jsonb; v_day date; e record; v_note text;
begin
  perform skyline_private.induction_staff_check();
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
  if coalesce(p_witness, false) is not true then
    raise exception 'Tick that the student attended the induction in person to confirm it.' using errcode = '22023';
  end if;
  if exists (select 1 from public.application_inductions i where i.application_id = a.id) then
    raise exception 'This induction is already recorded.' using errcode = '22023';
  end if;
  select * into sub from public.application_induction_submissions where application_id = a.id;
  if sub.id is null then raise exception 'The student has not signed the induction yet.' using errcode = '22023'; end if;
  select * into x from public.induction_session_students where session_id = p_session and application_id = a.id for update;
  if x.id is not null and x.status in ('scanned', 'signed') then
    select * into s from public.induction_sessions where id = x.session_id;
  elsif sub.session_id is not null then
    -- signed in a session that closed before staff confirmed it (listed on the Inductions page / in the next session's review)
    select * into s from public.induction_sessions where id = sub.session_id;
    if skyline_private.induction_session_is_open(s) and s.id is distinct from p_session then
      raise exception 'The student''s session is still open: confirm them from that session.' using errcode = '22023';
    end if;
    if exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = s.id and y.status = 'not_present') then
      raise exception 'This student was marked not present: they confirm their attendance at another session.' using errcode = '22023';
    end if;
    select * into x from public.induction_session_students where session_id = s.id and application_id = a.id for update;
  else
    raise exception 'This student did not sign during an induction session.' using errcode = '22023';
  end if;
  v_pdf := skyline_private.induction_file(p_pdf, 'The completed form', array['pdf'], 5242880);
  if v_pdf is null then raise exception 'The completed form is missing.' using errcode = '22023'; end if;
  v_sha := encode(sha256(v_pdf), 'hex');
  v_name := coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff');
  v_day := skyline_private.induction_session_day(s);
  v_note := 'Completed in person at ' || s.campus || coalesce(', ' || s.room, '') || ', witnessed by ' || v_name || ', ' || to_char(v_day, 'DD/MM/YYYY');
  v_result := skyline_private.induction_record(a.id, v_day, v_note, auth.uid(), v_name, 'staff');
  update public.application_inductions set method = 'session', session_id = s.id, witness_user = auth.uid(), witness_name = v_name, witnessed_at = now(),
    campus = s.campus, room = s.room where application_id = a.id;
  if x.id is not null then
    update public.induction_session_students set status = 'confirmed', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now() where id = x.id;
  end if;
  for e in select y.id from public.intake_enrolments y where y.application_id = a.id and y.archived_at is null loop
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'induction', 'Induction form (completed in person, ' || to_char(v_day, 'DD Mon YYYY') || ')',
            'Induction-' || coalesce(nullif(regexp_replace(sub.details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-in-person.pdf',
            'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
  end loop;
  -- the in-person copy is a new revision of the stored form (office use counts on from it)
  update public.application_induction_submissions set revision = revision + 1 where id = sub.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'slit_admin', 'induction_session_confirmed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('session', s.id, 'campus', s.campus, 'room', s.room, 'inductedOn', v_day, 'sha256', v_sha,
                             'placementPending', coalesce((v_result->>'placementPending')::boolean, false)));
  return v_result || jsonb_build_object('sha256', v_sha);
end $$;

-- Not present: the student stays signed but unconfirmed, with a note; they attend another session.
create or replace function public.induction_session_absent(p_session uuid, p_application uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare x public.induction_session_students; s public.induction_sessions; v_name text; v_note text; v_app public.enrollment_applications;
begin
  perform skyline_private.induction_staff_check();
  select * into v_app from public.enrollment_applications where id = p_application;
  if v_app.id is null or not public.portal_can_access_application(v_app.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
  select * into x from public.induction_session_students where session_id = p_session and application_id = p_application for update;
  if x.id is null then
    -- a student signed in an earlier session that closed by itself: the note goes on that session's row
    select y.* into x from public.induction_session_students y join public.application_induction_submissions sub on sub.session_id = y.session_id and sub.application_id = y.application_id
     where y.application_id = p_application for update of y;
  end if;
  if x.id is null then raise exception 'This student did not scan in at this session.' using errcode = '22023'; end if;
  if x.status = 'confirmed' then raise exception 'This student is already confirmed.' using errcode = '22023'; end if;
  select * into s from public.induction_sessions where id = x.session_id;
  v_name := coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff');
  v_note := coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Not present at the induction session on ' || to_char(skyline_private.induction_session_day(s), 'DD/MM/YYYY')
            || ' (' || s.campus || '): attend another session.');
  update public.induction_session_students set status = 'not_present', note = left(v_note, 500), decided_by = auth.uid(), decided_by_name = v_name, decided_at = now()
   where id = x.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'slit_admin', 'induction_session_not_present', 'application', p_application::text, p_application, v_app.tenant_id,
          jsonb_build_object('session', s.id, 'note', v_note));
  return jsonb_build_object('status', 'not_present', 'note', v_note);
end $$;

-- The Inductions page: students Awaiting induction, signed but not confirmed, and the sessions.
create or replace function public.induction_overview() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'canRun', public.asm_trainer_profile() is not null,
    'awaiting', coalesce((select jsonb_agg(r order by r->>'startDate' nulls last, r->>'name') from (
      select jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'name', a.student_name, 'studentId', a.student_id,
        'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
        'intakeId', q.intake_id, 'startDate', q.start_date,
        'daysToStart', case when q.start_date is not null then q.start_date - public.course_intake_today() end,
        'coeVoe', (select string_agg(distinct upper(d.kind) || coalesce(' ' || nullif(d.document_number, ''), ''), ', ')
                     from public.enrollment_coe_documents d where d.application_id = a.id and d.superseded_at is null and d.kind in ('coe', 'voe')),
        'domestic', skyline_private.induction_domestic(a.id),
        'oshc', case when skyline_private.induction_domestic(a.id) then null
                     when sub.id is not null then jsonb_build_object('state', 'uploaded', 'expiry', sub.oshc_expiry, 'provider', sub.oshc_provider)
                     when nullif(btrim(coalesce(public.application_data(a.id)#>>'{values,oshc_expiry}', '')), '') is not null
                       then jsonb_build_object('state', 'on application', 'expiry', public.application_data(a.id)#>>'{values,oshc_expiry}')
                     else jsonb_build_object('state', 'missing') end,
        'state', case when sub.id is null then 'awaiting'
                      when exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present')
                        and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.status in ('scanned', 'signed')
                                          and y.decided_at is null and y.last_scan_at > (select max(z.decided_at) from public.induction_session_students z where z.application_id = a.id and z.status = 'not_present'))
                        then 'not_present'
                      else 'signed' end,
        'signedAt', sub.signed_at,
        'note', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present' order by y.decided_at desc limit 1),
        'canConfirm', sub.session_id is not null and exists (select 1 from public.induction_sessions cs where cs.id = sub.session_id and not skyline_private.induction_session_is_open(cs))
                      and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = sub.session_id and y.status = 'not_present')) r
        from public.enrollment_applications a
        left join public.application_induction_submissions sub on sub.application_id = a.id
        left join lateral (select e.intake_id, coalesce(e.course_start_date, ci.start_date) start_date from public.intake_enrolments e
                             left join public.course_intakes ci on ci.id = e.intake_id
                            where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null
                            order by coalesce(e.course_start_date, ci.start_date) nulls last limit 1) q on true
       where a.status = 'awaiting_induction' and public.portal_can_access_application(a.id)
         and not exists (select 1 from public.application_inductions i where i.application_id = a.id)) x(r)), '[]'::jsonb),
    'sessions', coalesce((select jsonb_agg(skyline_private.induction_session_json(s) || jsonb_build_object(
        'students', (select count(*) from public.induction_session_students y where y.session_id = s.id),
        'confirmed', coalesce((select jsonb_agg(jsonb_build_object('applicationId', y.application_id, 'name', a.student_name, 'reference', a.reference,
                       'studentId', a.student_id, 'confirmedAt', y.decided_at, 'confirmedBy', y.decided_by_name,
                       'documentId', (select d.id from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
                                        where e.application_id = y.application_id and d.kind = 'induction' and d.content is not null order by d.created_at desc limit 1))
                       order by a.student_name)
                     from public.induction_session_students y join public.enrollment_applications a on a.id = y.application_id
                    where y.session_id = s.id and y.status = 'confirmed'), '[]'::jsonb),
        'notPresent', (select count(*) from public.induction_session_students y where y.session_id = s.id and y.status = 'not_present'))
        order by s.starts_at desc)
      from (select * from public.induction_sessions order by starts_at desc limit 100) s), '[]'::jsonb));
end $$;

-- An induction document for the drawer (staff).
create or replace function public.induction_document(p_document uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare d public.intake_enrolment_documents; v_app uuid;
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select doc.* into d from public.intake_enrolment_documents doc where doc.id = p_document and doc.kind in ('induction', 'oshc', 'photo');
  select e.application_id into v_app from public.intake_enrolments e where e.id = d.enrolment_id;
  if d.id is null or v_app is null or not public.portal_can_access_application(v_app) then raise exception 'Document not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', d.id, 'title', d.title, 'fileName', d.file_name, 'mimeType', d.mime_type, 'applicationId', v_app,
    'content', replace(encode(d.content, 'base64'), E'\n', ''));
end $$;

-- The status line on the application / student drawers.
create or replace function public.induction_status(p_application uuid default null, p_student uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not coalesce(public.portal_is_slit_admin(), false) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
      'state', case when i.id is not null then 'inducted' when sub.id is not null then 'signed' when a.status = 'awaiting_induction' then 'awaiting' end,
      'inductedOn', i.inducted_on, 'by', coalesce(i.witness_name, i.recorded_by_name), 'campus', i.campus, 'room', i.room, 'method', i.method,
      'signedAt', sub.signed_at,
      'canDevice', a.status = 'awaiting_induction' and sub.id is null and i.id is null and public.asm_trainer_profile() is not null
                   and exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null),
      'canConfirm', a.status = 'awaiting_induction' and sub.id is not null and i.id is null and sub.session_id is not null and public.asm_trainer_profile() is not null
                   and exists (select 1 from public.induction_sessions cs where cs.id = sub.session_id and not skyline_private.induction_session_is_open(cs))
                   and not exists (select 1 from public.induction_session_students y where y.application_id = a.id and y.session_id = sub.session_id and y.status = 'not_present'),
      'note', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present' order by y.decided_at desc limit 1))
      order by a.created_at desc)
    from public.enrollment_applications a
    left join public.application_inductions i on i.application_id = a.id
    left join public.application_induction_submissions sub on sub.application_id = a.id
   where (a.id = p_application or (p_application is null and a.student_id = p_student))
     and public.portal_can_access_application(a.id)
     and (i.id is not null or sub.id is not null or a.status = 'awaiting_induction')), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------- 4. student scans in
-- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): wrong or expired session tokens / codes are limited to 10 per student per 15 minutes, then the student waits; every try is logged; no configurable value.
create or replace function public.induction_session_join(p_session uuid default null, p_token text default null, p_code text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid(); w bigint := skyline_private.induction_window(); s public.induction_sessions; a public.enrollment_applications;
        v_fail integer; v_next timestamptz; v_pass text; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
        v_ip text := nullif(skyline_private.request_ip(), ''); sub public.application_induction_submissions; v_reason text;
begin
  if v_uid is null then raise exception 'Sign in to your student portal first.' using errcode = '42501'; end if;
  if coalesce(public.cms_is_staff(), false) then
    return jsonb_build_object('ok', false, 'error', 'This QR code is for students: sign in with the student''s own portal login.');
  end if;
  select count(*), min(at) + interval '15 minutes' into v_fail, v_next from public.induction_session_attempts
   where user_id = v_uid and not ok and at > now() - interval '15 minutes';
  if v_fail >= 10 then
    insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, p_session, false, 'rate_limited', v_ip);
    return jsonb_build_object('ok', false, 'rateLimited', true, 'retryAfter', v_next,
      'error', 'Too many wrong or expired codes. Wait ' || greatest(1, ceil(extract(epoch from (v_next - now())) / 60))::integer || ' minutes, then scan the QR code again.');
  end if;
  if p_session is not null and nullif(btrim(coalesce(p_token, '')), '') is not null then
    select * into s from public.induction_sessions x where x.id = p_session and skyline_private.induction_session_is_open(x)
       and p_token in (skyline_private.induction_session_token(x.id, x.secret, w), skyline_private.induction_session_token(x.id, x.secret, w - 1));
  elsif char_length(v_code) = 6 then
    select * into s from public.induction_sessions x where skyline_private.induction_session_is_open(x)
       and v_code in (skyline_private.induction_session_code(x.id, x.secret, w), skyline_private.induction_session_code(x.id, x.secret, w - 1))
     order by x.starts_at desc limit 1;
  end if;
  if s.id is null then
    v_reason := case when p_session is not null and exists (select 1 from public.induction_sessions x where x.id = p_session and not skyline_private.induction_session_is_open(x))
                     then 'session_closed' else 'wrong_or_expired' end;
    insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, p_session, false, v_reason, v_ip);
    insert into public.portal_audit_log(actor, actor_role, action, target_type, target_id, detail)
    values (v_uid, 'student', 'induction_session_refused', 'induction_session', coalesce(p_session::text, 'code'), jsonb_build_object('reason', v_reason, 'failures', v_fail + 1));
    return jsonb_build_object('ok', false, 'error', case when v_reason = 'session_closed' then 'This induction session has ended. Ask staff on campus for the next session.'
      else 'This code has expired or is not valid. Scan the QR code on the screen again (or type the code under it).' end);
  end if;
  -- the student's own application Awaiting induction (not yet inducted)
  select x.* into a from public.enrollment_applications x
   where x.student_id is not null and x.student_id = public.portal_student_id() and x.status = 'awaiting_induction'
     and not exists (select 1 from public.application_inductions i where i.application_id = x.id)
   order by x.created_at limit 1;
  if a.id is null then
    insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, s.id, false, 'not_awaiting', v_ip);
    return jsonb_build_object('ok', false, 'error', 'You have no induction waiting: your application is not Awaiting induction.');
  end if;
  v_pass := encode(extensions.gen_random_bytes(18), 'hex');
  select * into sub from public.application_induction_submissions where application_id = a.id;
  insert into public.induction_session_students(session_id, application_id, student_user, pass_hash, status, submission_id, signed_at)
  values (s.id, a.id, v_uid, encode(sha256(convert_to(v_pass, 'UTF8')), 'hex'), case when sub.id is null then 'scanned' else 'signed' end, sub.id, sub.signed_at)
  on conflict (session_id, application_id) do update set pass_hash = excluded.pass_hash, last_scan_at = now(), scans = induction_session_students.scans + 1,
    student_user = excluded.student_user,
    status = case when induction_session_students.status in ('confirmed', 'not_present') then induction_session_students.status else excluded.status end,
    submission_id = coalesce(induction_session_students.submission_id, excluded.submission_id);
  insert into public.induction_session_attempts(user_id, session_id, ok, reason, ip) values (v_uid, s.id, true, null, v_ip);
  insert into public.portal_audit_log(actor, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (v_uid, 'student', 'induction_session_scan', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('session', s.id, 'campus', s.campus, 'room', s.room, 'byCode', p_session is null, 'alreadySigned', sub.id is not null));
  return jsonb_build_object('ok', true, 'applicationId', a.id, 'sessionId', s.id, 'pass', v_pass, 'campus', s.campus, 'room', s.room, 'endsAt', s.ends_at,
    'alreadySigned', sub.id is not null);
end $$;

-- ------------------------------------------------------------------------------------------------------------------ 5. signing
drop function if exists public.induction_submit(uuid, integer, date, jsonb, text, jsonb, jsonb, jsonb);
-- p_session: {sessionId, pass} from induction_session_join (the student, on their phone during a session);
-- p_device: {witness: true, locationId, roomId} (staff: the student signs on the staff screen, witnessed in person).
create or replace function public.induction_submit(p_application uuid, p_template_version integer, p_signed_on date, p_answers jsonb,
  p_signature text, p_pdf jsonb, p_oshc_card jsonb default null, p_photo jsonb default null, p_session jsonb default null, p_device jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; t public.induction_templates; v_today date := public.course_intake_today(); v_domestic boolean;
        v_details jsonb; v_name text; v_initials text; v_sig bytea; v_pdf bytea; v_card bytea; v_photo bytea; v_sha text; v_provider text; v_policy text;
        v_expiry date; v_member text; v_cover text; v_start date; v_pub boolean; v_evt boolean; v_sub uuid; e record; v_result jsonb; v_file text;
        v_student boolean; v_device boolean := false; x public.induction_session_students; s public.induction_sessions; l public.locations; r public.classrooms;
        v_staff_name text; v_method text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  v_student := skyline_private.is_application_student(a.id);
  -- rule-policy: technical induction-sessions 2026-12-09 owner (INDUCTION-SESSIONS): the student signs on their own login during an open induction session (a valid session pass), or on a staff device with that staff member witnessing in person; staff never sign the student part on a session pass; no configurable value.
  if not v_student then
    if p_device is null or coalesce((p_device->>'witness')::boolean, false) is not true then
      raise exception 'Only the student can sign their own induction, logged in to their portal.' using errcode = '42501';
    end if;
    perform skyline_private.induction_staff_check();
    if not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
    select * into l from public.locations where id = nullif(p_device->>'locationId', '')::uuid and is_active;
    if l.id is null then raise exception 'Choose the campus where the student is signing.' using errcode = '22023'; end if;
    if nullif(p_device->>'roomId', '') is not null then
      select * into r from public.classrooms where id = (p_device->>'roomId')::uuid and is_active;
      if r.id is null or r.location_id is distinct from l.id then raise exception 'Choose a room on this campus.' using errcode = '22023'; end if;
    end if;
    v_device := true;
    v_staff_name := coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Staff');
  else
    if p_device is not null then raise exception 'Only staff can witness an induction on their device.' using errcode = '42501'; end if;
    select y.* into x from public.induction_session_students y
     where y.application_id = a.id and y.session_id = nullif(p_session->>'sessionId', '')::uuid
       and y.pass_hash = encode(sha256(convert_to(coalesce(p_session->>'pass', ''), 'UTF8')), 'hex') and y.student_user = auth.uid()
     for update;
    if x.id is not null then select * into s from public.induction_sessions where id = x.session_id; end if;
    if x.id is null or not skyline_private.induction_session_is_open(s) then
      raise exception 'Inductions are completed on campus. Scan the QR code on the screen during your induction session.' using errcode = '42501';
    end if;
  end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the student signs while the application is Awaiting induction and not yet inducted; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Your induction is not open (your application is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if exists (select 1 from public.application_inductions i where i.application_id = a.id) then
    raise exception 'Your induction is already complete.' using errcode = '22023';
  end if;
  if exists (select 1 from public.application_induction_submissions s2 where s2.application_id = a.id) then
    raise exception 'Your induction is already signed. Please wait while staff confirm your attendance.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments y where y.application_id = a.id and y.status in ('tentative', 'active') and y.archived_at is null) then
    raise exception 'Your enrolment is still being set up, so the induction cannot be signed yet. Please contact student support.' using errcode = '22023';
  end if;
  select * into t from public.induction_templates order by version desc limit 1;
  if p_template_version is distinct from t.version then
    raise exception 'The induction form was updated while you had it open: close it, open it again and sign.' using errcode = '40001';
  end if;
  if p_signed_on is distinct from v_today then
    raise exception 'The date changed while you had the form open: close it, open it again and sign.' using errcode = '22023';
  end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): one tick confirms every topic, and the CCTV acknowledgement is required (a condition of being on campus).
  if coalesce((p_answers->>'topicsConfirmed')::boolean, false) is not true then
    raise exception 'Tick "%" to continue.', t.content->>'checklistConfirm' using errcode = '22023';
  end if;
  if coalesce((p_answers->>'cctvAcknowledged')::boolean, false) is not true then
    raise exception 'Acknowledge the CCTV notice to continue: it is a condition of being on campus.' using errcode = '22023';
  end if;
  v_domestic := skyline_private.induction_domestic(a.id);
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): health insurance (OSHC, visa condition 8501) is required for international students only; expiry not in the past.
  -- rule-policy: technical induction-oshc 2026-12-09 owner (INDUCTION-OSHC): international students upload the OSHC certificate (read by AI, values reviewed) and give the member named on it; the cover type is one the form offers; the cover starts on or before it ends.
  if not v_domestic then
    v_provider := nullif(btrim(coalesce(p_answers#>>'{oshc,provider}', '')), '');
    v_policy := nullif(btrim(coalesce(p_answers#>>'{oshc,policyNumber}', '')), '');
    if v_provider is null or char_length(v_provider) > 120 then raise exception 'Enter your health insurance (OSHC) provider.' using errcode = '22023'; end if;
    if v_policy is null or char_length(v_policy) > 60 then raise exception 'Enter your OSHC policy or membership number (up to 60 characters).' using errcode = '22023'; end if;
    begin v_expiry := (p_answers#>>'{oshc,expiry}')::date; exception when others then v_expiry := null; end;
    if v_expiry is null then raise exception 'Enter your OSHC expiry date.' using errcode = '22023'; end if;
    if v_expiry < v_today then raise exception 'Your OSHC has expired: enter the policy that covers you now.' using errcode = '22023'; end if;
    v_member := nullif(btrim(coalesce(p_answers#>>'{oshc,memberName}', '')), '');
    if v_member is null or char_length(v_member) > 120 then raise exception 'Enter the member name on your OSHC certificate.' using errcode = '22023'; end if;
    v_cover := nullif(btrim(coalesce(p_answers#>>'{oshc,coverType}', '')), '');
    if v_cover is not null and v_cover not in ('Single', 'Couple', 'Family', 'Single Parent Family') then raise exception 'Choose your OSHC cover type: Single, Couple, Family or Single Parent Family.' using errcode = '22023'; end if;
    begin v_start := nullif(p_answers#>>'{oshc,start}', '')::date; exception when others then raise exception 'Enter your OSHC start date as a date.' using errcode = '22023'; end;
    if v_start is not null and v_start > v_expiry then raise exception 'Your OSHC start date is after its end date.' using errcode = '22023'; end if;
  end if;
  -- Media consent: as the student left each box; a choice not sent is No.
  v_pub := coalesce((p_answers#>>'{media,publications}')::boolean, false);
  v_evt := coalesce((p_answers#>>'{media,events}')::boolean, false);
  v_sig := skyline_private.induction_file(jsonb_build_object('content', regexp_replace(coalesce(p_signature, ''), '^data:image/png;base64,', '')), 'Your signature', array['png'], 307200);
  if v_sig is null or octet_length(v_sig) < 68 then raise exception 'Draw your signature.' using errcode = '22023'; end if;
  v_pdf := skyline_private.induction_file(p_pdf, 'The signed form', array['pdf'], 5242880);
  if v_pdf is null then raise exception 'The signed form is missing.' using errcode = '22023'; end if;
  v_card := skyline_private.induction_file(p_oshc_card, 'The OSHC certificate', array['pdf', 'png', 'jpeg'], 10485760);
  v_photo := skyline_private.induction_file(p_photo, 'The photo', array['png', 'jpeg'], 10485760);
  if v_domestic then v_card := null;
  elsif v_card is null then raise exception 'Upload your OSHC certificate or card.' using errcode = '22023'; end if;
  v_details := skyline_private.induction_details(a.id);
  v_name := coalesce(nullif(v_details->>'fullName', ''), a.student_name, 'Student');
  v_initials := skyline_private.induction_initials(v_name);
  v_sha := encode(sha256(v_pdf), 'hex');
  v_method := case when v_device then 'device' else 'session' end;
  insert into public.application_induction_submissions(application_id, student_id, tenant_id, template_version, content, details, domestic,
    oshc_provider, oshc_policy_number, oshc_expiry, oshc_member_name, oshc_cover_type, oshc_cover_start, topics, initials, topics_confirmed, cctv_acknowledged, media_publications, media_events,
    media_publications_signed, media_events_signed, signature_png, signed_on, signer_user, signer_name, signer_ip, signer_user_agent, pdf_sha256,
    session_id, method, device_staff, device_staff_name)
  values (a.id, a.student_id, a.tenant_id, t.version, t.content, v_details, v_domestic, v_provider, v_policy, v_expiry, v_member, v_cover, v_start,
    (select jsonb_agg(jsonb_build_object('key', y->>'key', 'label', y->>'label', 'answer', 'yes', 'initials', v_initials) order by n)
       from jsonb_array_elements(t.content->'topics') with ordinality as z(y, n)),
    v_initials, true, true, v_pub, v_evt, v_pub, v_evt, v_sig, v_today, auth.uid(), v_name,
    nullif(skyline_private.request_ip(), ''), nullif(skyline_private.request_user_agent(), ''), v_sha,
    s.id, v_method, case when v_device then auth.uid() end, v_staff_name)
  returning id into v_sub;
  v_file := 'Induction-' || coalesce(nullif(regexp_replace(v_details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-' || to_char(v_today, 'YYYYMMDD');
  for e in select y.id from public.intake_enrolments y where y.application_id = a.id and y.status in ('tentative', 'active') and y.archived_at is null loop
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'induction', 'Induction form (signed ' || to_char(v_today, 'DD Mon YYYY') || ')', v_file || '.pdf', 'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
    if v_card is not null then
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
      values (e.id, 'oshc', 'Health insurance (OSHC) certificate', left(coalesce(nullif(btrim(p_oshc_card->>'name'), ''), 'oshc-card'), 200), skyline_private.induction_mime(v_card),
              octet_length(v_card), encode(sha256(v_card), 'hex'), v_card, true, auth.uid());
    end if;
    if v_photo is not null then
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
      values (e.id, 'photo', 'Photo for the student ID card', left(coalesce(nullif(btrim(p_photo->>'name'), ''), 'photo'), 200), skyline_private.induction_mime(v_photo),
              octet_length(v_photo), encode(sha256(v_photo), 'hex'), v_photo, true, auth.uid());
    end if;
  end loop;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), case when v_device then v_staff_name else v_name end, case when v_device then 'slit_admin' else 'student' end, 'induction_signed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('templateVersion', t.version, 'signedOn', v_today, 'sha256', v_sha, 'mediaPublications', v_pub, 'mediaEvents', v_evt,
                             'oshcCard', v_card is not null, 'photo', v_photo is not null, 'method', v_method, 'session', s.id,
                             'device', case when v_device then jsonb_build_object('campus', l.name, 'room', r.name, 'witness', v_staff_name) end));
  if v_device then
    -- signed on the staff device, witnessed in person: recorded at once
    v_result := skyline_private.induction_record(a.id, v_today, 'Completed in person at ' || l.name || coalesce(', ' || r.name, '') || ', witnessed by ' || v_staff_name
                  || ', ' || to_char(v_today, 'DD/MM/YYYY') || ' (signed on the staff device)', auth.uid(), v_staff_name, 'staff');
    update public.application_inductions set method = 'device', witness_user = auth.uid(), witness_name = v_staff_name, witnessed_at = now(),
      campus = l.name, room = r.name where application_id = a.id;
    return v_result || jsonb_build_object('submissionId', v_sub, 'sha256', v_sha, 'method', 'device');
  end if;
  update public.induction_session_students set status = 'signed', signed_at = now(), submission_id = v_sub where id = x.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status), 'submissionId', v_sub, 'sha256', v_sha,
    'method', 'session', 'awaitingConfirmation', true);
end $$;
revoke all on function public.induction_submit(uuid, integer, date, jsonb, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.induction_submit(uuid, integer, date, jsonb, text, jsonb, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ----------------------------------------------------------------------------------------------------- 6. what the screens read
-- induction_mine: the student's card state (campus / waiting for staff / complete).
create or replace function public.induction_mine() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
           'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
           -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): "Complete your induction" shows while the application is Awaiting induction and not yet inducted; no configurable value.
           'todo', a.status = 'awaiting_induction' and s.id is null and i.id is null,
           -- INDUCTION-SESSIONS: signed in a session, waiting for staff to confirm attendance
           'waiting', a.status = 'awaiting_induction' and s.id is not null and i.id is null,
           'notPresent', (select y.note from public.induction_session_students y where y.application_id = a.id and y.status = 'not_present'
                            and i.id is null order by y.decided_at desc limit 1),
           'done', i.id is not null, 'signedAt', s.signed_at, 'inductedOn', i.inducted_on,
           'afterSteps', case when i.id is not null then
              coalesce(s.content, (select t.content from public.induction_templates t order by t.version desc limit 1))->'afterSteps' end)
         order by a.created_at desc), '[]'::jsonb)
    from public.enrollment_applications a
    left join public.application_induction_submissions s on s.application_id = a.id
    left join public.application_inductions i on i.application_id = a.id
   where a.student_id is not null and a.student_id = public.portal_student_id()
     -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the portal lists inductions of applications Awaiting induction or later; status keys only.
     and (a.status in ('awaiting_induction', 'active', 'enrolled') or s.id is not null);
$$;

-- induction_form: canDevice (staff may open the dialog on their screen), pending (signed, not confirmed), and how it was inducted.
create or replace function public.induction_form(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_student boolean; v_staff boolean; t public.induction_templates; sub public.application_induction_submissions;
        v_details jsonb; v_letter jsonb; v_values jsonb; v_has_q boolean; v_ind public.application_inductions;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  v_student := skyline_private.is_application_student(a.id);
  v_staff := not v_student and public.portal_is_slit_admin() and public.portal_can_access_application(a.id);
  if not v_student and not v_staff then raise exception 'Only the student can open their induction.' using errcode = '42501'; end if;
  select * into sub from public.application_induction_submissions where application_id = a.id;
  select * into v_ind from public.application_inductions where application_id = a.id;
  if sub.id is not null then select * into t from public.induction_templates where version = sub.template_version;
  else select * into t from public.induction_templates order by version desc limit 1; end if;
  v_details := coalesce(sub.details, skyline_private.induction_details(a.id));
  v_values := coalesce(public.application_data(a.id)->'values', '{}'::jsonb);
  v_letter := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(public.application_letter_values(a.id)->'values', '{}'::jsonb)) e
                         where e.key like 'institute.%'), '{}'::jsonb);
  v_has_q := exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null);
  return jsonb_build_object(
    'applicationId', a.id, 'reference', a.reference, 'status', a.status, 'statusLabel', public.portal_status_label(a.status),
    'viewer', case when v_student then 'student' else 'staff' end,
    -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the student signs while the application is Awaiting induction and not yet inducted; no configurable value.
    'canSign', v_student and a.status = 'awaiting_induction' and sub.id is null and v_ind.id is null and v_has_q,
    -- INDUCTION-SESSIONS: staff with an active staff profile may open the dialog on their own screen for the student (witnessed in person)
    'canDevice', v_staff and a.status = 'awaiting_induction' and sub.id is null and v_ind.id is null and v_has_q and public.asm_trainer_profile() is not null,
    'pending', sub.id is not null and v_ind.id is null,
    'qualificationReady', v_has_q,
    -- INDUCTION-PLACEMENT: inducted, but the Qualification could not start yet (staff task open); the reason only for staff
    'placementPending', a.status = 'awaiting_induction' and v_ind.id is not null
       and exists (select 1 from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_placement' and q.status = 'open'),
    'placementProblem', case when v_staff then (select q.detail from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_placement'
       and q.status = 'open' and a.status = 'awaiting_induction' order by q.created_at desc limit 1) end,
    'domestic', coalesce(sub.domestic, skyline_private.induction_domestic(a.id)),
    'today', public.course_intake_today(),
    'template', jsonb_build_object('version', t.version, 'content', coalesce(sub.content, t.content),
       'headerHtml', coalesce(t.header_html, public.letter_standard_header()), 'footerHtml', t.footer_html),
    'letterValues', v_letter,
    'details', v_details,
    'initials', coalesce(sub.initials, skyline_private.induction_initials(v_details->>'fullName')),
    'oshc', jsonb_build_object('provider', coalesce(sub.oshc_provider, nullif(btrim(v_values->>'oshc_provider'), '')),
       'policyNumber', coalesce(sub.oshc_policy_number, nullif(btrim(v_values->>'oshc_policy_number'), '')),
       'expiry', coalesce(sub.oshc_expiry::text, nullif(btrim(v_values->>'oshc_expiry'), '')),
       'memberName', sub.oshc_member_name, 'coverType', sub.oshc_cover_type, 'start', sub.oshc_cover_start),
    -- INDUCTION-OSHC: the latest course end of the student's Qualification, for the "must cover your whole visa period" warning.
    'courseEnd', (select max(e.course_end_date) from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null),
    'inducted', case when v_ind.id is null then null else jsonb_build_object('on', v_ind.inducted_on, 'by', v_ind.recorded_by_name, 'at', v_ind.recorded_at, 'online', sub.id is not null,
       'method', v_ind.method, 'witness', v_ind.witness_name, 'witnessedAt', v_ind.witnessed_at, 'campus', v_ind.campus, 'room', v_ind.room) end,
    'session', case when sub.session_id is null then null else (select skyline_private.induction_session_json(s) from public.induction_sessions s where s.id = sub.session_id) end,
    'link', case when v_staff then skyline_private.induction_link(a.id) end,
    'linkSent', case when v_staff then (select jsonb_build_object('at', max(d.created_at), 'count', count(*)) from public.notification_deliveries d
                                          where d.application_id = a.id and d.event = 'induction_link') end,
    'changeRequests', case when v_staff or v_student then coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'detail', q.detail, 'status', q.status, 'at', q.created_at,
                                  'closedNote', q.closed_note, 'closedAt', q.closed_at) order by q.created_at desc)
                                  from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_change'), '[]'::jsonb) end,
    'submission', case when sub.id is null then null else jsonb_build_object(
       'id', sub.id, 'signedAt', sub.signed_at, 'signedOn', sub.signed_on, 'signerName', sub.signer_name, 'templateVersion', sub.template_version,
       'method', sub.method, 'sessionId', sub.session_id, 'deviceStaff', sub.device_staff_name,
       'topics', sub.topics, 'topicsConfirmed', sub.topics_confirmed, 'cctvAcknowledged', sub.cctv_acknowledged,
       'media', jsonb_build_object('publications', sub.media_publications, 'events', sub.media_events,
                                   'publicationsSigned', sub.media_publications_signed, 'eventsSigned', sub.media_events_signed),
       'mediaLog', coalesce((select jsonb_agg(jsonb_build_object('choice', l.choice, 'consented', l.consented, 'noticeOn', l.notice_on, 'note', l.note,
                               'by', l.changed_by_name, 'at', l.changed_at) order by l.changed_at) from public.induction_media_consent_log l where l.submission_id = sub.id), '[]'::jsonb),
       'signature', 'data:image/png;base64,' || replace(encode(sub.signature_png, 'base64'), E'\n', ''),
       'office', jsonb_build_object('smsBy', sub.office_sms_by, 'smsOn', sub.office_sms_on, 'prismsBy', sub.office_prisms_by, 'prismsOn', sub.office_prisms_on,
                                    'updatedBy', sub.office_updated_by_name, 'updatedAt', sub.office_updated_at),
       'revision', sub.revision,
       'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'fileName', d.file_name, 'createdAt', d.created_at, 'sha256', d.sha256)
                                order by d.created_at desc)
                              from (select distinct on (coalesce(d.sha256, d.id::text)) d.* from public.intake_enrolment_documents d
                                     join public.intake_enrolments e on e.id = d.enrolment_id
                                    where e.application_id = a.id and d.kind in ('induction', 'oshc', 'photo') and d.content is not null
                                      and (v_staff or d.student_visible)
                                    order by coalesce(d.sha256, d.id::text), d.created_at) d), '[]'::jsonb)) end);
end $$;

-- ------------------------------------------------------------------------------------------------------------------------ 7. grants
revoke all on function public.induction_session_start(uuid, uuid, timestamptz) from public, anon;
revoke all on function public.induction_session_token(uuid) from public, anon;
revoke all on function public.induction_session_live(uuid) from public, anon;
revoke all on function public.induction_session_end(uuid) from public, anon;
revoke all on function public.induction_session_review(uuid) from public, anon;
revoke all on function public.induction_session_confirm(uuid, uuid, boolean, jsonb) from public, anon;
revoke all on function public.induction_session_absent(uuid, uuid, text) from public, anon;
revoke all on function public.induction_overview() from public, anon;
revoke all on function public.induction_document(uuid) from public, anon;
revoke all on function public.induction_status(uuid, uuid) from public, anon;
revoke all on function public.induction_session_join(uuid, text, text) from public, anon;
grant execute on function public.induction_session_start(uuid, uuid, timestamptz) to authenticated;
grant execute on function public.induction_session_token(uuid) to authenticated;
grant execute on function public.induction_session_live(uuid) to authenticated;
grant execute on function public.induction_session_end(uuid) to authenticated;
grant execute on function public.induction_session_review(uuid) to authenticated;
grant execute on function public.induction_session_confirm(uuid, uuid, boolean, jsonb) to authenticated;
grant execute on function public.induction_session_absent(uuid, uuid, text) to authenticated;
grant execute on function public.induction_overview() to authenticated;
grant execute on function public.induction_document(uuid) to authenticated;
grant execute on function public.induction_status(uuid, uuid) to authenticated;
grant execute on function public.induction_session_join(uuid, text, text) to authenticated;

-- ------------------------------------------------------------------------------------------------------------------------- 8. menu
insert into public.admin_menu_items(id, parent_id, label, route, icon_key, sort_order, is_enabled, open_in_new_tab, permission_key)
values ('agency_inductions', 'agencies', 'Inductions', '/admin/inductions', 'students', 31, true, false, 'cms.admin')
on conflict (id) do nothing;
