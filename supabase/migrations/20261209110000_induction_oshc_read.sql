-- INDUCTION-OSHC (owner 2026-12-09: "Health insurance (OSHC) with AI scanning, exactly like the passport"): the online induction's
-- OSHC step reads the uploaded certificate with the document reader (document-classify, purpose induction-oshc) and the student
-- reviews provider, policy / membership number, member name, cover type, start and end date. This records the three new values,
-- requires the certificate for international students (domestic: none, as before), and gives the dialog the course end date for its
-- "Your OSHC must cover your whole visa period" warning (a warning only). The OSHC certificate and the ID photo may be up to 10 MB
-- (the application document limit the upload card shows). Not a NAT source (no AVETMISS impact).
alter table public.application_induction_submissions
  add column if not exists oshc_member_name text check (oshc_member_name is null or char_length(oshc_member_name) between 1 and 120),
  -- rule-policy: technical induction-oshc 2026-12-09 owner (INDUCTION-OSHC): the cover types the application form offers.
  add column if not exists oshc_cover_type text check (oshc_cover_type is null or oshc_cover_type in ('Single', 'Couple', 'Family', 'Single Parent Family')),
  add column if not exists oshc_cover_start date check (oshc_cover_start is null or oshc_expiry is null or oshc_cover_start <= oshc_expiry);
comment on column public.application_induction_submissions.oshc_member_name is 'INDUCTION-OSHC: the member named on the OSHC certificate (read by AI, reviewed by the student).';

CREATE OR REPLACE FUNCTION public.induction_form(p_application uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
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
    'inducted', case when v_ind.id is null then null else jsonb_build_object('on', v_ind.inducted_on, 'by', v_ind.recorded_by_name, 'at', v_ind.recorded_at, 'online', sub.id is not null) end,
    'link', case when v_staff then skyline_private.induction_link(a.id) end,
    'linkSent', case when v_staff then (select jsonb_build_object('at', max(d.created_at), 'count', count(*)) from public.notification_deliveries d
                                          where d.application_id = a.id and d.event = 'induction_link') end,
    'changeRequests', case when v_staff or v_student then coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'detail', q.detail, 'status', q.status, 'at', q.created_at,
                                  'closedNote', q.closed_note, 'closedAt', q.closed_at) order by q.created_at desc)
                                  from public.qualification_tasks q where q.application_id = a.id and q.kind = 'induction_change'), '[]'::jsonb) end,
    'submission', case when sub.id is null then null else jsonb_build_object(
       'id', sub.id, 'signedAt', sub.signed_at, 'signedOn', sub.signed_on, 'signerName', sub.signer_name, 'templateVersion', sub.template_version,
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

CREATE OR REPLACE FUNCTION public.induction_submit(p_application uuid, p_template_version integer, p_signed_on date, p_answers jsonb, p_signature text, p_pdf jsonb, p_oshc_card jsonb DEFAULT NULL::jsonb, p_photo jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare a public.enrollment_applications; t public.induction_templates; v_today date := public.course_intake_today(); v_domestic boolean;
        v_details jsonb; v_name text; v_initials text; v_sig bytea; v_pdf bytea; v_card bytea; v_photo bytea; v_sha text; v_provider text; v_policy text;
        v_expiry date; v_member text; v_cover text; v_start date; v_pub boolean; v_evt boolean; v_sub uuid; e record; v_result jsonb; v_file text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if not found or not skyline_private.is_application_student(a.id) then
    raise exception 'Only the student can sign their own induction, logged in to their portal.' using errcode = '42501';
  end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the student signs while the application is Awaiting induction and not yet inducted; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Your induction is not open (your application is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if exists (select 1 from public.application_induction_submissions s where s.application_id = a.id)
     or exists (select 1 from public.application_inductions i where i.application_id = a.id) then
    raise exception 'Your induction is already complete.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments x where x.application_id = a.id and x.status in ('tentative', 'active') and x.archived_at is null) then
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
  insert into public.application_induction_submissions(application_id, student_id, tenant_id, template_version, content, details, domestic,
    oshc_provider, oshc_policy_number, oshc_expiry, oshc_member_name, oshc_cover_type, oshc_cover_start, topics, initials, topics_confirmed, cctv_acknowledged, media_publications, media_events,
    media_publications_signed, media_events_signed, signature_png, signed_on, signer_user, signer_name, signer_ip, signer_user_agent, pdf_sha256)
  values (a.id, a.student_id, a.tenant_id, t.version, t.content, v_details, v_domestic, v_provider, v_policy, v_expiry, v_member, v_cover, v_start,
    (select jsonb_agg(jsonb_build_object('key', x->>'key', 'label', x->>'label', 'answer', 'yes', 'initials', v_initials) order by n)
       from jsonb_array_elements(t.content->'topics') with ordinality as y(x, n)),
    v_initials, true, true, v_pub, v_evt, v_pub, v_evt, v_sig, v_today, auth.uid(), v_name,
    nullif(skyline_private.request_ip(), ''), nullif(skyline_private.request_user_agent(), ''), v_sha)
  returning id into v_sub;
  v_file := 'Induction-' || coalesce(nullif(regexp_replace(v_details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-' || to_char(v_today, 'YYYYMMDD');
  for e in select x.id from public.intake_enrolments x where x.application_id = a.id and x.status in ('tentative', 'active') and x.archived_at is null loop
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
  values (auth.uid(), v_name, 'student', 'induction_signed', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('templateVersion', t.version, 'signedOn', v_today, 'sha256', v_sha, 'mediaPublications', v_pub, 'mediaEvents', v_evt,
                             'oshcCard', v_card is not null, 'photo', v_photo is not null));
  v_result := skyline_private.induction_record(a.id, v_today, 'Online induction signed by the student', auth.uid(), v_name, 'student');
  return v_result || jsonb_build_object('submissionId', v_sub, 'sha256', v_sha);
end $$;
