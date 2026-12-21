-- INDUCTION-MOVE (owner 2026-12-21): changing one student's induction date moves that student to a session on the new date; the session's
-- own date never changes for one student.
--   * induction_move_options(application, day): the student's sessions, their induction state, the dates the induction should not be before
--     (submitted, offer signed, CoE / VoE issued) and the sessions on the chosen Melbourne date.
--   * induction_student_move(...): moves the student (expected list, their scan / sign row, the signed form's session, the recorded induction)
--     into the chosen session, or into a new one made for that date and time ("1 Jan · Morning induction", created by the Admin; already
--     Finished and marked backdated when the time is past, Scheduled when it is ahead). A completed induction stays completed (Attended in the
--     new session) and its induction date (and the form's signing date when the student signed in that session) become the new date: a new
--     stored copy of the form is kept (earlier copies stay) and each date change is logged. A student who had not completed it stays
--     "Expected, did not join". Status, payment plans and emails are not touched (the plan's due dates do not come from the induction date;
--     refunds read the induction date when they are worked out). A date before the application, the offer signing or the CoE / VoE is a
--     warning the Admin may save past with the reason (logged); a completed induction is never moved to a future date.
--   * induction_session_delete(session): only an empty session (no student at all), by an Admin; logged.
--   * induction_session_update: a session's own date and time only before it starts and while no student has completed it.
--   * induction_session_live / induction_overview: every student of a session (expected, joined, attended), with counts Expected / Attended /
--     Did not join (the drawer said "Students (0)" while an expected student was listed).
-- No AVETMISS data (the induction date is not reported). No email, no cron.
-- rules-register: INDUCTION-MOVE (fixedRules.ts)
-- rule-policy: system induction-move 2026-12-21 owner (INDUCTION-MOVE): only an Admin moves a student's induction, with a reason; a completed induction never moves to a future date; earlier than the application dates is a logged warning; only an empty session is deleted; a session's own time only before it starts.

alter table public.induction_sessions add column if not exists backdated boolean not null default false;
comment on column public.induction_sessions.backdated is 'INDUCTION-MOVE: made by an Admin for a past date when a student''s induction date was corrected (already finished).';

-- -------------------------------------------------------------------------------------------------- 1. who is in a session
create or replace function skyline_private.induction_session_members(p_session uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select application_id from public.induction_session_expected where session_id = p_session
  union select application_id from public.induction_session_students where session_id = p_session
  union select application_id from public.application_inductions where session_id = p_session
$$;
revoke all on function skyline_private.induction_session_members(uuid) from public, anon, authenticated;

-- attended / scanned / signed / not_present / did_not_join / expected
create or replace function skyline_private.induction_member_state(s public.induction_sessions, p_application uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.application_inductions i where i.application_id = p_application and i.session_id = s.id)
      or exists (select 1 from public.induction_session_students y where y.session_id = s.id and y.application_id = p_application and y.status = 'confirmed') then 'attended'
    when exists (select 1 from public.induction_session_students y where y.session_id = s.id and y.application_id = p_application)
      then (select y.status from public.induction_session_students y where y.session_id = s.id and y.application_id = p_application)
    when s.ended_at is not null or now() >= s.ends_at then 'did_not_join'
    else 'expected' end
$$;
revoke all on function skyline_private.induction_member_state(public.induction_sessions, uuid) from public, anon, authenticated;

create or replace function skyline_private.induction_session_counts(s public.induction_sessions) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('expectedCount', count(*), 'attended', count(*) filter (where st = 'attended'),
    'didNotJoin', count(*) filter (where st in ('did_not_join', 'not_present')))
    from (select skyline_private.induction_member_state(s, m) st from skyline_private.induction_session_members(s.id) m) x
$$;
revoke all on function skyline_private.induction_session_counts(public.induction_sessions) from public, anon, authenticated;

create or replace function skyline_private.induction_session_json(s induction_sessions)
 returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select jsonb_build_object('id', s.id, 'campus', s.campus, 'room', s.room, 'locationId', s.location_id, 'roomId', s.room_id,
    'name', s.name, 'startsAt', s.starts_at, 'endsAt', s.ends_at, 'startedBy', s.started_by_name, 'endedAt', s.ended_at, 'endedBy', s.ended_by_name,
    'open', skyline_private.induction_session_is_open(s),
    'planned', s.ended_at is null and now() < s.starts_at,
    'closedAutomatically', s.ended_at is null and now() >= s.ends_at,
    'day', skyline_private.induction_session_day(s),
    'backdated', s.backdated);
$function$;

-- -------------------------------------------------------------------------------------------------- 2. the session drawer and the list
create or replace function public.induction_session_live(p_session uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare s public.induction_sessions;
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session;
  if s.id is null then raise exception 'Session not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('session', skyline_private.induction_session_json(s) || skyline_private.induction_session_counts(s), 'canEdit', public.portal_is_slit_admin(),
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
     where x.session_id = s.id), '[]'::jsonb),
    -- INDUCTION-MOVE: everyone in the session, with the state the drawer shows
    'members', coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'name', a.student_name,
        'studentId', a.student_id, 'studentNumber', st.student_number, 'state', skyline_private.induction_member_state(s, a.id),
        'signed', sub.id is not null, 'note', (select y.note from public.induction_session_students y where y.session_id = s.id and y.application_id = a.id),
        'inductedOn', i.inducted_on,
        'documentId', (select d.id from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
                        where e.application_id = a.id and d.kind = 'induction' and d.content is not null order by d.created_at desc limit 1))
        order by a.student_name, a.reference)
      from skyline_private.induction_session_members(s.id) m(id) join public.enrollment_applications a on a.id = m.id
      left join public.enrollment_students st on st.id = a.student_id
      left join public.application_induction_submissions sub on sub.application_id = a.id
      left join public.application_inductions i on i.application_id = a.id), '[]'::jsonb));
end $function$;

-- the list: the counts per session (the rest as before)
do $patch$
declare d text := pg_get_functiondef('public.induction_overview()'::regprocedure);
  v_from text := '''sessions'', coalesce((select jsonb_agg(skyline_private.induction_session_json(s) || jsonb_build_object(';
  v_to text := '''sessions'', coalesce((select jsonb_agg(skyline_private.induction_session_json(s) || skyline_private.induction_session_counts(s) || jsonb_build_object(';
begin
  d := replace(d, chr(13), '');
  if (length(d) - length(replace(d, v_from, ''))) / length(v_from) <> 1 then raise exception 'INDUCTION-MOVE: induction_overview anchor not found once'; end if;
  execute replace(d, v_from, v_to);
end $patch$;

-- -------------------------------------------------------------------------------------------------- 3. the session's own time
create or replace function public.induction_session_update(p_session uuid, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_reason text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare s public.induction_sessions; v_reason text := left(btrim(coalesce(p_reason, '')), 1000); v_name text := public.qualification_actor_name();
begin
  if not public.portal_is_slit_admin() then raise exception 'Only an Admin can change an induction session.' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session for update;
  if s.id is null then raise exception 'Session not found.' using errcode = 'P0002'; end if;
  if p_starts_at is null or p_ends_at is null then raise exception 'Choose the date, the start and the end time.' using errcode = '22023'; end if;
  if v_reason = '' then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  -- INDUCTION-MOVE (owner 2026-12-21): a session's own date and time change only before it starts and while no student has completed it;
  -- one student's date is changed with Change date (the student moves, the session stays).
  if s.ended_at is not null or s.starts_at <= now() then
    raise exception 'This session has already started: its date and time stay. To correct one student''s induction date, use Change date on that student.' using errcode = '22023'; end if;
  if exists (select 1 from skyline_private.induction_session_members(s.id) m where skyline_private.induction_member_state(s, m) = 'attended') then
    raise exception 'A student has completed this session: its date and time stay. Use Change date on a student instead.' using errcode = '22023'; end if;
  if p_ends_at <= p_starts_at then raise exception 'The end time must be after the start time.' using errcode = '22023'; end if;
  if p_ends_at > p_starts_at + interval '12 hours' then raise exception 'A session lasts at most 12 hours.' using errcode = '22023'; end if;
  if p_starts_at <= now() then
    raise exception 'A session that has not run cannot be moved to a time that has already started: pick a later start, or start it from the Induction drawer.' using errcode = '22023'; end if;
  if s.starts_at = p_starts_at and s.ends_at = p_ends_at then raise exception 'The session already has this date and time.' using errcode = '22023'; end if;
  update public.induction_sessions set starts_at = p_starts_at, ends_at = p_ends_at where id = s.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(v_name, ''), auth.jwt()->>'email', 'Admin'), 'slit_admin', 'induction_session_edit', 'induction_session', s.id::text, s.tenant_id,
          jsonb_build_object('oldStartsAt', s.starts_at, 'oldEndsAt', s.ends_at, 'newStartsAt', p_starts_at, 'newEndsAt', p_ends_at, 'reason', v_reason));
  return skyline_private.induction_session_json((select x from public.induction_sessions x where x.id = s.id));
end $function$;

-- -------------------------------------------------------------------------------------------------- 4. delete an empty session
create or replace function public.induction_session_delete(p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.induction_sessions; v_name text := public.qualification_actor_name();
begin
  if public.admin_view_current() is not null or not public.portal_is_slit_admin() then raise exception 'Only an Admin can delete an induction session.' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session for update;
  if s.id is null then raise exception 'Session not found.' using errcode = 'P0002'; end if;
  if exists (select 1 from skyline_private.induction_session_members(s.id))
     or exists (select 1 from public.application_induction_submissions x where x.session_id = s.id) then
    raise exception 'Only a session with no students can be deleted.' using errcode = '22023'; end if;
  if skyline_private.induction_session_is_open(s) then raise exception 'The session is running: end it first.' using errcode = '22023'; end if;
  delete from public.induction_session_attempts where session_id = s.id;
  delete from public.induction_sessions where id = s.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(v_name, ''), auth.jwt()->>'email', 'Admin'), 'slit_admin', 'induction_session_deleted', 'induction_session', s.id::text, s.tenant_id,
          jsonb_build_object('name', s.name, 'startsAt', s.starts_at, 'endsAt', s.ends_at, 'createdBy', s.started_by_name, 'backdated', s.backdated));
  return jsonb_build_object('deleted', s.id);
end $$;

-- -------------------------------------------------------------------------------------------------- 5. move one student
create or replace function public.induction_move_options(p_application uuid, p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.enrollment_applications; i public.application_inductions; sub public.application_induction_submissions; st jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if a.id is null or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then
    raise exception 'Only an Admin can change a student''s induction date.' using errcode = '42501'; end if;
  select * into i from public.application_inductions where application_id = a.id;
  select * into sub from public.application_induction_submissions where application_id = a.id;
  st := skyline_private.application_date_state(a.id);
  return jsonb_build_object('applicationId', a.id, 'name', a.student_name, 'reference', a.reference, 'status', a.status,
    'today', public.course_intake_today(), 'inducted', i.id is not null, 'inductedOn', i.inducted_on, 'signed', sub.id is not null,
    'signedOn', sub.signed_on, 'signedSession', sub.session_id, 'inductedSession', i.session_id,
    'floors', jsonb_build_object('submitted', st->>'submitted', 'offerSigned', st->>'offer_signed', 'coeIssued', st->>'coe_issued'),
    'sessions', coalesce((select jsonb_agg(skyline_private.induction_session_json(s) || skyline_private.induction_session_counts(s)
                           || jsonb_build_object('state', skyline_private.induction_member_state(s, a.id)) order by s.starts_at desc)
                          from public.induction_sessions s where s.id in (
                            select session_id from public.induction_session_expected where application_id = a.id
                            union select session_id from public.induction_session_students where application_id = a.id
                            union select session_id from public.application_inductions where application_id = a.id and session_id is not null)), '[]'::jsonb),
    'day', p_day,
    'onDay', case when p_day is null then '[]'::jsonb else coalesce((select jsonb_agg(skyline_private.induction_session_json(s) || skyline_private.induction_session_counts(s) order by s.starts_at)
                from public.induction_sessions s where skyline_private.induction_session_day(s) = p_day), '[]'::jsonb) end);
end $$;

create or replace function public.induction_student_move(p_application uuid, p_from uuid, p_to uuid, p_day date, p_start time, p_end time,
  p_reason text, p_early_ok boolean default false, p_pdf jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.enrollment_applications; i public.application_inductions; sub public.application_induction_submissions; f public.induction_sessions; t public.induction_sessions;
  x public.induction_session_students; v_reason text := left(btrim(coalesce(p_reason, '')), 1000); v_tz text := 'Australia/Melbourne';
  v_name text := coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Admin'); v_label text; v_start timestamptz; v_end timestamptz;
  v_day date; v_today date := public.course_intake_today(); v_created boolean := false; st jsonb; v_early jsonb := '[]'::jsonb; v_msg text;
  v_ind_change boolean := false; v_sign_change boolean := false; v_pdf bytea; v_sha text; v_rev integer; e record; v_h integer;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view: change induction dates from your own login. Go Back to admin first.' using errcode = '42501'; end if;
  select * into a from public.enrollment_applications where id = p_application for update;
  if a.id is null or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then
    raise exception 'Only an Admin can change a student''s induction date.' using errcode = '42501'; end if;
  if v_reason = '' then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  select * into i from public.application_inductions where application_id = a.id for update;
  select * into sub from public.application_induction_submissions where application_id = a.id for update;
  v_label := coalesce(skyline_private.induction_witness()->>'label', v_name || ' (Admin)');

  -- the session the student leaves
  if p_from is not null then
    select * into f from public.induction_sessions where id = p_from for update;
    if f.id is null or not exists (select 1 from skyline_private.induction_session_members(f.id) m where m = a.id) then
      raise exception 'The student is not in that session.' using errcode = '22023'; end if;
    select * into x from public.induction_session_students where session_id = f.id and application_id = a.id for update;
    if skyline_private.induction_session_is_open(f) and x.id is not null and x.status in ('scanned', 'signed') then
      raise exception 'The student is taking part in the running session: confirm them or mark them not present first.' using errcode = '22023'; end if;
  elsif exists (select 1 from public.induction_session_expected where application_id = a.id)
     or exists (select 1 from public.induction_session_students where application_id = a.id) then
    raise exception 'Choose the session the student moves from.' using errcode = '22023';
  end if;

  -- the session the student moves to: a chosen one, or a new one for the date and times
  if p_to is not null then
    select * into t from public.induction_sessions where id = p_to for update;
    if t.id is null then raise exception 'Session not found.' using errcode = 'P0002'; end if;
    if t.id = f.id then raise exception 'The student is already in this session.' using errcode = '22023'; end if;
    if exists (select 1 from public.induction_session_students where session_id = t.id and application_id = a.id) then
      raise exception 'The student already took part in that session.' using errcode = '22023'; end if;
  else
    if p_day is null or p_start is null or p_end is null then raise exception 'Choose the date, the start and the end time.' using errcode = '22023'; end if;
    v_start := (p_day + p_start) at time zone v_tz; v_end := (p_day + p_end) at time zone v_tz;
    if v_end <= v_start then raise exception 'The end time must be after the start time.' using errcode = '22023'; end if;
    if v_end > v_start + interval '12 hours' then raise exception 'A session lasts at most 12 hours.' using errcode = '22023'; end if;
    if v_start > now() + interval '60 days' then raise exception 'A session starts within the next 60 days.' using errcode = '22023'; end if;
  end if;
  v_day := coalesce(skyline_private.induction_session_day(t), p_day);

  -- a completed induction stays in the past; a form signed in the session too
  if i.id is not null and (v_day > v_today or coalesce(t.starts_at, v_start) > now()) then
    raise exception 'The student has completed the induction: it can only move to a date and time that has passed.' using errcode = '22023'; end if;
  v_sign_change := sub.id is not null and p_from is not null and sub.session_id = p_from and sub.signed_on is distinct from v_day;
  if v_sign_change and v_day > v_today then
    raise exception 'The student signed the induction form in this session: it can only move to today or an earlier date.' using errcode = '22023'; end if;
  v_ind_change := i.id is not null and i.inducted_on is distinct from v_day;

  -- earlier than the application's own dates: a warning the Admin saves past with the reason
  st := skyline_private.application_date_state(a.id);
  select coalesce(jsonb_agg(jsonb_build_object('what', w, 'date', d) order by o), '[]'::jsonb) into v_early
    from (values (1, 'the application was submitted', (st->>'submitted')::date), (2, 'the offer letter was signed', (st->>'offer_signed')::date),
                 (3, 'the CoE / VoE was issued', (st->>'coe_issued')::date)) q(o, w, d) where d is not null and v_day < d;
  if jsonb_array_length(v_early) > 0 and not coalesce(p_early_ok, false) then
    select string_agg(e2->>'what' || ' (' || to_char((e2->>'date')::date, 'DD/MM/YYYY') || ')', ', ') into v_msg from jsonb_array_elements(v_early) e2;
    raise exception 'The induction date % is before %. Correct the application dates first, or save anyway with the reason.', to_char(v_day, 'DD/MM/YYYY'), v_msg using errcode = '22023';
  end if;

  -- the new copy of the signed form when a date on it changes
  if sub.id is not null and (v_ind_change or v_sign_change) then
    v_pdf := skyline_private.induction_file(p_pdf, 'The updated form', array['pdf'], 5242880);
    if v_pdf is null then raise exception 'The updated form is missing.' using errcode = '22023'; end if;
    v_sha := encode(sha256(v_pdf), 'hex'); v_rev := sub.revision + 1;
  end if;

  if t.id is null then
    v_h := extract(hour from p_start)::integer;
    insert into public.induction_sessions(location_id, room_id, campus, room, starts_at, ends_at, name, started_by, started_by_name, started_by_staff,
                                          ended_at, ended_by, ended_by_name, backdated)
    values (null, null, null, null, v_start, v_end,
            to_char(p_day, 'FMDD Mon') || ' · ' || case when v_h < 12 then 'Morning' when v_h < 17 then 'Afternoon' else 'Evening' end || ' induction',
            auth.uid(), v_label, public.asm_trainer_profile(),
            case when v_end <= now() then v_end end, case when v_end <= now() then auth.uid() end, case when v_end <= now() then v_label end, v_end <= now())
    returning * into t;
    v_created := true;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
    values (auth.uid(), v_label, 'slit_admin', 'induction_session_started', 'induction_session', t.id::text,
            jsonb_build_object('startsAt', t.starts_at, 'endsAt', t.ends_at, 'name', t.name, 'backdated', t.backdated, 'forMove', a.id));
  end if;

  -- move the student's rows
  if f.id is not null then
    delete from public.induction_session_expected where session_id = f.id and application_id = a.id;
    update public.induction_session_students set session_id = t.id where session_id = f.id and application_id = a.id;
    update public.application_induction_submissions set session_id = t.id where id = sub.id and session_id = f.id;
  end if;
  insert into public.induction_session_expected(session_id, application_id, added_by) values (t.id, a.id, auth.uid()) on conflict (session_id, application_id) do nothing;
  if i.id is not null then
    update public.application_inductions set session_id = case when p_from is null or session_id is not distinct from p_from or session_id is null then t.id else session_id end,
      inducted_on = v_day,
      note = case when v_ind_change and note ~ '\d{2}/\d{2}/\d{4}$' then regexp_replace(note, '\d{2}/\d{2}/\d{4}$', to_char(v_day, 'DD/MM/YYYY')) else note end
     where id = i.id;
  end if;
  if sub.id is not null and (v_ind_change or v_sign_change) then
    update public.application_induction_submissions set signed_on = case when v_sign_change then v_day else signed_on end, revision = v_rev where id = sub.id;
    for e in select y.id from public.intake_enrolments y where y.application_id = a.id and y.archived_at is null loop
      insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
      values (e.id, 'induction', 'Induction form (induction date ' || to_char(v_day, 'DD Mon YYYY') || ', revision ' || v_rev || ')',
              'Induction-' || coalesce(nullif(regexp_replace(sub.details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-r' || v_rev || '.pdf',
              'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
    end loop;
  end if;
  if v_ind_change then
    insert into public.induction_date_changes(application_id, field, old_value, new_value, reason, revision, changed_by, changed_by_name)
    values (a.id, 'inducted_on', i.inducted_on, v_day, v_reason, v_rev, auth.uid(), v_name);
  end if;
  if v_sign_change then
    insert into public.induction_date_changes(application_id, field, old_value, new_value, reason, revision, changed_by, changed_by_name)
    values (a.id, 'signed_on', sub.signed_on, v_day, v_reason, v_rev, auth.uid(), v_name);
  end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'slit_admin', 'induction_student_moved', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('from', case when f.id is null then null else jsonb_build_object('id', f.id, 'name', f.name, 'day', skyline_private.induction_session_day(f), 'startsAt', f.starts_at, 'endsAt', f.ends_at) end,
                             'to', jsonb_build_object('id', t.id, 'name', t.name, 'day', v_day, 'startsAt', t.starts_at, 'endsAt', t.ends_at),
                             'created', v_created, 'backdated', t.backdated, 'reason', v_reason, 'beforeDates', v_early, 'savedAnyway', jsonb_array_length(v_early) > 0,
                             'inductedOn', case when v_ind_change then jsonb_build_object('old', i.inducted_on, 'new', v_day) end,
                             'signedOn', case when v_sign_change then jsonb_build_object('old', sub.signed_on, 'new', v_day) end, 'revision', v_rev, 'sha256', v_sha));
  return jsonb_build_object('session', skyline_private.induction_session_json(t), 'created', v_created,
    'fromEmpty', f.id is not null and not exists (select 1 from skyline_private.induction_session_members(f.id)), 'revision', v_rev);
end $$;

revoke all on function public.induction_session_delete(uuid) from public, anon;
revoke all on function public.induction_move_options(uuid, date) from public, anon;
revoke all on function public.induction_student_move(uuid, uuid, uuid, date, time, time, text, boolean, jsonb) from public, anon;
grant execute on function public.induction_session_delete(uuid) to authenticated;
grant execute on function public.induction_move_options(uuid, date) to authenticated;
grant execute on function public.induction_student_move(uuid, uuid, uuid, date, time, time, text, boolean, jsonb) to authenticated;
