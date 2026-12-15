-- INDUCTION-EXPECTED (owner 2026-12-15: "Induction "Not joined yet": store the expected students with the session in the database so it
-- works on any computer and on the classroom screen"): the students ticked in Students › Induction when the session was created are stored
-- with the session (induction_session_expected); induction_session_live returns them with whether each has joined, so every screen showing
-- the session lists who has not joined yet. Nothing else about the session changes (in person only, QR / code, staff confirm at the end).
-- rule-policy: technical induction-expected 2026-12-15 owner (INDUCTION-EXPECTED): the session's expected students; no configurable value.

create table if not exists public.induction_session_expected (
  session_id uuid not null references public.induction_sessions(id) on delete cascade,
  application_id uuid not null references public.enrollment_applications(id) on delete cascade,
  added_at timestamptz not null default now(),
  added_by uuid,
  primary key (session_id, application_id)
);
comment on table public.induction_session_expected is 'INDUCTION-EXPECTED: the students ticked when the induction session was created (Students › Induction). Not AVETMISS.';
create index if not exists induction_session_expected_app_idx on public.induction_session_expected(application_id);
alter table public.induction_session_expected enable row level security;
revoke all on table public.induction_session_expected from public, anon, authenticated;
select public.admin_view_attach('public.induction_session_expected');

do $$
begin
  if md5(pg_get_functiondef('public.induction_session_start(uuid,uuid,timestamptz)'::regprocedure)) <> 'f8e1197763ae6bf323d6160299017821'
     or md5(pg_get_functiondef('public.induction_session_live(uuid)'::regprocedure)) <> '17e1583f8642a8b3775070e3d2f49612' then
    raise exception 'induction_session_start / induction_session_live changed since this migration was written: re-read them first.';
  end if;
end $$;

drop function public.induction_session_start(uuid, uuid, timestamptz);
create function public.induction_session_start(p_location uuid, p_room uuid, p_ends_at timestamptz, p_expected uuid[] default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare l public.locations; r public.classrooms; s public.induction_sessions; v_bad text;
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
  -- INDUCTION-EXPECTED: only students Awaiting induction (not inducted yet) that this staff member can see
  select string_agg(coalesce(a.reference, x::text), ', ') into v_bad
    from unnest(coalesce(p_expected, '{}'::uuid[])) x left join public.enrollment_applications a on a.id = x
   where a.id is null or a.status <> 'awaiting_induction' or not public.portal_can_access_application(a.id)
      or exists (select 1 from public.application_inductions i where i.application_id = a.id);
  if v_bad is not null then raise exception 'Only students Awaiting induction can be ticked for the session (not: %).', v_bad using errcode = '22023'; end if;
  insert into public.induction_sessions(location_id, room_id, campus, room, ends_at, started_by, started_by_name, started_by_staff)
  values (l.id, r.id, l.name, r.name, p_ends_at, auth.uid(), skyline_private.induction_witness()->>'label', public.asm_trainer_profile())
  returning * into s;
  insert into public.induction_session_expected(session_id, application_id, added_by)
  select distinct s.id, x, auth.uid() from unnest(coalesce(p_expected, '{}'::uuid[])) x;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), s.started_by_name, 'slit_admin', 'induction_session_started', 'induction_session', s.id::text,
          jsonb_build_object('campus', s.campus, 'room', s.room, 'endsAt', s.ends_at, 'expected', coalesce(cardinality(p_expected), 0)));
  return skyline_private.induction_session_json(s);
end $$;
revoke all on function public.induction_session_start(uuid, uuid, timestamptz, uuid[]) from public, anon;
grant execute on function public.induction_session_start(uuid, uuid, timestamptz, uuid[]) to authenticated;

create or replace function public.induction_session_live(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.induction_sessions;
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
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
     where x.session_id = s.id), '[]'::jsonb),
    -- INDUCTION-EXPECTED: the students ticked when the session was created, and whether each has joined it
    'expected', coalesce((select jsonb_agg(jsonb_build_object('applicationId', x.application_id, 'reference', a.reference, 'name', a.student_name,
        'studentId', a.student_id, 'joined', exists (select 1 from public.induction_session_students y where y.session_id = s.id and y.application_id = x.application_id))
        order by a.student_name, a.reference)
      from public.induction_session_expected x join public.enrollment_applications a on a.id = x.application_id
     where x.session_id = s.id), '[]'::jsonb));
end $$;
