-- INDUCTION-SIGN-NOT-JOINED (owner 2026-12-17): a student added to a running induction session needs no QR or code.
-- induction_submit (copied from hosted, student branch changed): without a valid session pass, a student on a running session's list
-- (or already in a running session) is joined to it in the same transaction as the signature; otherwise the real reason is given
-- ("Your induction session has ended. Ask staff to add you to a new one." / "You're not on a running induction session ...").
-- The portal joins them when the induction is opened (induction_session_join with no code, INDUCTION-AUTO-JOIN, unchanged).
-- rules-register: INDUCTION-SIGN-NOT-JOINED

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
    -- INDUCTION-SIGN-NOT-JOINED (owner 2026-12-17): a student on a running session's list (or already in a running session) needs no QR,
    -- code or pass: without a valid pass they are joined to that session here, in the same transaction as the signature.
    -- rule-policy: technical induction-sign-not-joined 2026-12-17 owner (INDUCTION-SIGN-NOT-JOINED): fixed rule in fixedRules.ts; no configurable value.
    if x.id is null or not skyline_private.induction_session_is_open(s) then
      x := null; s := null;
      select y.* into s from public.induction_sessions y
       where skyline_private.induction_session_is_open(y)
         and (exists (select 1 from public.induction_session_expected q where q.session_id = y.id and q.application_id = a.id)
              or exists (select 1 from public.induction_session_students z where z.session_id = y.id and z.application_id = a.id and z.status in ('scanned', 'signed')))
       order by y.starts_at desc limit 1;
      if s.id is null then
        if exists (select 1 from public.induction_sessions y
                    where not skyline_private.induction_session_is_open(y) and y.starts_at > now() - interval '7 days'
                      and (exists (select 1 from public.induction_session_expected q where q.session_id = y.id and q.application_id = a.id)
                           or exists (select 1 from public.induction_session_students z where z.session_id = y.id and z.application_id = a.id))) then
          raise exception 'Your induction session has ended. Ask staff to add you to a new one.' using errcode = '42501';
        end if;
        raise exception 'You''re not on a running induction session. Your induction opens when staff start your session at college.' using errcode = '42501';
      end if;
      insert into public.induction_session_students(session_id, application_id, student_user, pass_hash, status)
      values (s.id, a.id, auth.uid(), encode(sha256(convert_to(encode(extensions.gen_random_bytes(18), 'hex'), 'UTF8')), 'hex'), 'scanned')
      on conflict (session_id, application_id) do update set last_scan_at = now(), scans = induction_session_students.scans + 1, student_user = excluded.student_user
      returning * into x;
      insert into public.portal_audit_log(actor, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
      values (auth.uid(), 'student', 'induction_session_scan', 'application', a.id::text, a.id, a.tenant_id,
              jsonb_build_object('session', s.id, 'campus', s.campus, 'room', s.room, 'auto', true, 'atSignature', true));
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
    raise exception 'Your induction is already signed.' using errcode = '22023';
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
  -- INDUCTION-SIGN-COMPLETES (owner 2026-12-17: "make the student active as soon as his induction signed no need for admin to confirm"):
  -- signing during an open induction session (on the student's own login, with the session pass) records the induction at once, as staff
  -- confirmation did: the Enrollment Form is Completed and the Qualification starts (In Progress) when its start date has come. The session
  -- (run in person by the staff member who started it) is the witness; nobody confirms afterwards.
  -- rule-policy: technical induction-sign-completes 2026-12-17 owner (INDUCTION-SIGN-COMPLETES): fixed rule in fixedRules.ts; no configurable value.
  update public.induction_session_students set status = 'confirmed', signed_at = now(), submission_id = v_sub,
         decided_by = s.started_by, decided_by_name = s.started_by_name, decided_at = now() where id = x.id;
  -- the session lead is the witness (started_by_name reads "Name (Role)")
  v_staff_name := coalesce(nullif(regexp_replace(s.started_by_name, '\s*\([^()]*\)$', ''), ''), s.started_by_name);
  v_staff_role := coalesce(substring(s.started_by_name from '\(([^()]*)\)$'), 'Session lead');
  v_result := skyline_private.induction_record(a.id, v_today,
    'Signed during the induction session' || coalesce(' "' || nullif(btrim(s.name), '') || '"', '') || coalesce(' at ' || s.campus || coalesce(', ' || s.room, ''), '')
      || ', witnessed by ' || s.started_by_name || ', ' || to_char(v_today, 'DD/MM/YYYY'),
    auth.uid(), v_name, 'student');
  update public.application_inductions set method = 'session', session_id = s.id, witness_user = s.started_by, witness_name = v_staff_name,
         witness_role = v_staff_role, witnessed_at = now(), campus = s.campus, room = s.room where application_id = a.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'student', 'induction_session_confirmed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('session', s.id, 'inductedOn', v_today, 'sha256', v_sha, 'automatic', true, 'sessionLead', s.started_by_name,
                             'placementPending', coalesce((v_result->>'placementPending')::boolean, false)));
  return v_result || jsonb_build_object('submissionId', v_sub, 'sha256', v_sha, 'method', 'session', 'awaitingConfirmation', false);
end $function$;
