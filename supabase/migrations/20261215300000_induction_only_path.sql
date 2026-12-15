-- INDUCTION-ONLY-PATH + INDUCTION-NO-PLACE (owner 2026-12-15, full authority for this release).
-- 1. After Issue CoE / VoE the application is Awaiting induction; the one way on to Active is the student's induction (the induction session's
--    confirmation, or the induction signed on a staff screen with the staff member witnessing), which starts the Qualification and makes the
--    application Active. Record induction is retired (application_record_induction refuses), the workflow's manual Awaiting induction -> Active is
--    turned off and may not be turned on again (check), and application_active_guard refuses a manual move from Awaiting induction to Active /
--    Completed on every path. Existing applications are left as they are.
-- 2. Induction sessions and inductions signed on a staff screen no longer ask for a campus or room (induction is confirmed in person):
--    induction_sessions.location_id / campus become optional and stay empty for new sessions; induction_session_start ignores p_location /
--    p_room (kept, with defaults, so callers sending them still work); the confirmation / absence notes read without a campus.
-- No AVETMISS value changes (the induction date and the Qualification start are set as before).

do $$ begin
  if md5(pg_get_functiondef('public.application_active_guard()'::regprocedure)) <> 'd129676cd1a7271aba4533c85dc61b10'
    or md5(pg_get_functiondef('public.application_record_induction(uuid,date,text)'::regprocedure)) <> '5a034c3cf8d2e4acf9235021aca7f811'
    or md5(pg_get_functiondef('public.induction_session_start(uuid,uuid,timestamptz,uuid[])'::regprocedure)) <> '1aee61407b7ccada1e90cd600470f513'
    or md5(pg_get_functiondef('public.induction_submit(uuid,integer,date,jsonb,text,jsonb,jsonb,jsonb,jsonb,jsonb)'::regprocedure)) <> 'e64e947eecf1e73ac1b1d18e8188a4f9'
    or md5(pg_get_functiondef('public.induction_session_confirm(uuid,uuid,boolean,jsonb)'::regprocedure)) <> '9753de42a4b9037412dc928b0b48159d'
    or md5(pg_get_functiondef('public.induction_session_absent(uuid,uuid,text)'::regprocedure)) <> 'c1eeba3c9b8e503c0dc3c7f83e58df51' then
  raise exception 'An induction function changed since this migration was written: re-read it first.';
 end if;
end $$;

-- 1. the workflow: Awaiting induction never moves to Active / Completed by hand
update public.application_status_transitions set is_active = false
 where from_status = 'awaiting_induction' and to_status in ('active', 'completed', 'enrolled') and is_active;
alter table public.application_status_transitions drop constraint if exists application_status_transitions_awaiting_induction_out;
alter table public.application_status_transitions add constraint application_status_transitions_awaiting_induction_out
  check (not is_active or from_status <> 'awaiting_induction' or to_status is null or to_status not in ('active', 'completed', 'enrolled'));
comment on constraint application_status_transitions_awaiting_induction_out on public.application_status_transitions is
  'INDUCTION-ONLY-PATH (owner 2026-12-15): Awaiting induction moves on to Active only when the student''s induction session is finished; no manual transition.';

CREATE OR REPLACE FUNCTION public.application_active_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  -- INDUCTION-ONLY-PATH (owner 2026-12-15): Awaiting induction moves on to Active / Completed only when the student's induction is finished
  -- (the induction session's confirmation, or the induction signed on a staff screen, starts the Qualification: qualification.sync); never by hand.
  -- rule-policy: technical induction-only-path 2026-12-15 owner (INDUCTION-ONLY-PATH): status keys only, no configurable value.
  if tg_op = 'UPDATE' and old.status = 'awaiting_induction' and new.status in ('active', 'completed')
     and (coalesce(current_setting('application.manual_active', true), '') = 'on' or coalesce(current_setting('qualification.sync', true), '') <> 'on') then
    raise exception 'An application Awaiting induction becomes Active when the student''s induction session is finished (Students › Induction).' using errcode = '22023';
  end if;
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') and coalesce(current_setting('application.manual_active', true), '') <> 'on' then
    if coalesce(current_setting('qualification.sync', true), '') <> 'on' then
      raise exception 'An application becomes Active by itself when its Qualification moves to In Progress (course start date).' using errcode = '22023';
    end if;
    -- rule-policy: technical qualification-gate-active Active needs this application's own Qualification (In Progress, Deferred or Suspended).
    if tg_op = 'INSERT' or not exists (select 1 from public.intake_enrolments e where e.application_id = new.id and e.status in ('active', 'deferred', 'suspended')) then
      raise exception 'This application has no Qualification In Progress: it becomes Active only when its own Qualification starts.' using errcode = '22023';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.application_record_induction(p_application uuid, p_inducted_on date, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; v_today date := public.course_intake_today();
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then
    raise exception 'Reviewer access required' using errcode = '42501';
  end if;
  -- INDUCTION-ONLY-PATH (owner 2026-12-15): Record induction is retired; the student becomes Active when their induction session is finished.
  raise exception 'Record induction is retired: the student becomes Active when their induction session is finished (Students › Induction).' using errcode = '22023';
end $function$;

-- 2. no campus / room
alter table public.induction_sessions alter column location_id drop not null;
alter table public.induction_sessions alter column campus drop not null;
comment on column public.induction_sessions.location_id is 'INDUCTION-NO-PLACE (2026-12-15): not used any more (sessions before then kept their campus).';
comment on column public.induction_sessions.campus is 'INDUCTION-NO-PLACE (2026-12-15): not used any more (sessions before then kept their campus).';

CREATE OR REPLACE FUNCTION public.induction_session_start(p_location uuid DEFAULT NULL::uuid, p_room uuid DEFAULT NULL::uuid, p_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_expected uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.induction_sessions; v_bad text;
begin
  perform skyline_private.induction_staff_check();
  -- INDUCTION-NO-PLACE (owner 2026-12-15): no campus or room (induction is confirmed in person); p_location / p_room are ignored.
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
  values (null, null, null, null, p_ends_at, auth.uid(), skyline_private.induction_witness()->>'label', public.asm_trainer_profile())
  returning * into s;
  insert into public.induction_session_expected(session_id, application_id, added_by)
  select distinct s.id, x, auth.uid() from unnest(coalesce(p_expected, '{}'::uuid[])) x;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), s.started_by_name, 'slit_admin', 'induction_session_started', 'induction_session', s.id::text,
          jsonb_build_object('endsAt', s.ends_at, 'expected', coalesce(cardinality(p_expected), 0)));
  return skyline_private.induction_session_json(s);
end $function$;

CREATE OR REPLACE FUNCTION public.induction_submit(p_application uuid, p_template_version integer, p_signed_on date, p_answers jsonb, p_signature text, p_pdf jsonb, p_oshc_card jsonb DEFAULT NULL::jsonb, p_photo jsonb DEFAULT NULL::jsonb, p_session jsonb DEFAULT NULL::jsonb, p_device jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.enrollment_applications; t public.induction_templates; v_today date := public.course_intake_today(); v_domestic boolean;
        v_details jsonb; v_name text; v_initials text; v_sig bytea; v_pdf bytea; v_card bytea; v_photo bytea; v_sha text; v_provider text; v_policy text;
        v_expiry date; v_member text; v_cover text; v_start date; v_pub boolean; v_evt boolean; v_sub uuid; e record; v_result jsonb; v_file text;
        v_student boolean; v_device boolean := false; x public.induction_session_students; s public.induction_sessions; l public.locations; r public.classrooms;
        v_staff_name text; v_staff_role text; v_method text;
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
    -- INDUCTION-NO-PLACE (owner 2026-12-15): no campus or room is asked (the staff member witnesses in person).
    v_device := true;
    v_staff_name := skyline_private.induction_witness()->>'name'; v_staff_role := skyline_private.induction_witness()->>'role';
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
                             'device', case when v_device then jsonb_build_object('campus', l.name, 'room', r.name, 'witness', v_staff_name, 'witnessRole', v_staff_role) end));
  if v_device then
    -- signed on the staff device, witnessed in person: recorded at once
    v_result := skyline_private.induction_record(a.id, v_today, 'Completed in person' || coalesce(' at ' || l.name || coalesce(', ' || r.name, ''), '') || ', witnessed by ' || v_staff_name || ' (' || v_staff_role || ')'
                  || ', ' || to_char(v_today, 'DD/MM/YYYY') || ' (signed on the staff device)', auth.uid(), v_staff_name, 'staff');
    update public.application_inductions set method = 'device', witness_user = auth.uid(), witness_name = v_staff_name, witness_role = v_staff_role, witnessed_at = now(),
      campus = l.name, room = r.name where application_id = a.id;
    return v_result || jsonb_build_object('submissionId', v_sub, 'sha256', v_sha, 'method', 'device');
  end if;
  update public.induction_session_students set status = 'signed', signed_at = now(), submission_id = v_sub where id = x.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status), 'submissionId', v_sub, 'sha256', v_sha,
    'method', 'session', 'awaitingConfirmation', true);
end $function$;

CREATE OR REPLACE FUNCTION public.induction_session_confirm(p_session uuid, p_application uuid, p_witness boolean, p_pdf jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_role text; a public.enrollment_applications; sub public.application_induction_submissions; x public.induction_session_students; s public.induction_sessions;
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
  v_name := skyline_private.induction_witness()->>'name'; v_role := skyline_private.induction_witness()->>'role';
  v_day := skyline_private.induction_session_day(s);
  v_note := 'Completed in person' || coalesce(' at ' || s.campus || coalesce(', ' || s.room, ''), '') || ', witnessed by ' || v_name || ' (' || v_role || '), ' || to_char(v_day, 'DD/MM/YYYY');
  v_result := skyline_private.induction_record(a.id, v_day, v_note, auth.uid(), v_name, 'staff');
  update public.application_inductions set method = 'session', session_id = s.id, witness_user = auth.uid(), witness_name = v_name, witness_role = v_role, witnessed_at = now(),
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
  values (auth.uid(), v_name || ' (' || v_role || ')', 'slit_admin', 'induction_session_confirmed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('session', s.id, 'campus', s.campus, 'room', s.room, 'inductedOn', v_day, 'sha256', v_sha,
                             'placementPending', coalesce((v_result->>'placementPending')::boolean, false)));
  return v_result || jsonb_build_object('sha256', v_sha);
end $function$;

CREATE OR REPLACE FUNCTION public.induction_session_absent(p_session uuid, p_application uuid, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_name := skyline_private.induction_witness()->>'label';
  v_note := coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Not present at the induction session on ' || to_char(skyline_private.induction_session_day(s), 'DD/MM/YYYY')
            || coalesce(' (' || s.campus || ')', '') || ': attend another session.');
  update public.induction_session_students set status = 'not_present', note = left(v_note, 500), decided_by = auth.uid(), decided_by_name = v_name, decided_at = now()
   where id = x.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'slit_admin', 'induction_session_not_present', 'application', p_application::text, p_application, v_app.tenant_id,
          jsonb_build_object('session', s.id, 'note', v_note));
  return jsonb_build_object('status', 'not_present', 'note', v_note);
end $function$;
