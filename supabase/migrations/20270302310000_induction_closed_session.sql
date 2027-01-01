-- MULTI-TENANT (1 January 2027): an induction session closed before it began takes no more students. It is no longer offered when a student is
-- added to or moved to a session, and a move into it is refused. Until now the student was put in it and stayed "Not in a session".
-- rules-register: MULTI-TENANT
CREATE OR REPLACE FUNCTION public.induction_move_options(p_application uuid, p_day date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                from public.induction_sessions s where skyline_private.induction_session_day(s) = p_day and not (s.ended_at is not null and s.starts_at > now())), '[]'::jsonb) end);
end $function$;

CREATE OR REPLACE FUNCTION public.induction_student_move(p_application uuid, p_from uuid, p_to uuid, p_day date, p_start time without time zone, p_end time without time zone, p_reason text, p_early_ok boolean DEFAULT false, p_pdf jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; i public.application_inductions; sub public.application_induction_submissions; f public.induction_sessions; t public.induction_sessions;
  x public.induction_session_students; v_reason text := left(btrim(coalesce(p_reason, '')), 1000); v_tz text := tenancy.zone();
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
    -- // rule-policy: business multi-tenant 2027-01-01 owner (MULTI-TENANT): a session closed before it began is over for everybody.
    if t.ended_at is not null and t.starts_at > now() then
      raise exception 'This induction session was closed before it started. Choose another session, or a new one.' using errcode = '22023'; end if;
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
end $function$;

select tenancy.hand_over();
