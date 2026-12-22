-- INDUCTION-INTERACTIVE (owner 2026-12-22): "Enable camera functionality within the Induction Form ... preview, retake and confirmation
-- options before saving the photograph to the student profile"; "Make relevant induction checklist items interactive ... clickable links ...
-- expandable sections"; "Allow students to review and update their residential address, mobile number, email address, emergency contact name
-- and emergency contact number directly within the Induction Form. All remaining pre-populated information ... must remain read-only ...
-- Record changes in the audit trail and synchronise updated information with the student profile."
--  1. induction_contact_get / induction_contact_save: only those contact details (with the contact's relationship, which belongs to the named
--     person), by the student or by staff on their device, while the induction is open and not signed; written to the student record, each
--     change in student_profile_changes and one portal_audit_log entry. The sign-in email of the portal account does not change.
--  2. induction_photo_save / student_id_photo: the confirmed photo is stored on the student's Qualification documents (kind photo, earlier
--     photos kept) and shown on the student profile.
--  3. The checklist topics carry information, published documents (Website > Documents) and links; a new form version holds them.
--     When the topics acknowledged are sent with the signature, every topic must be among them.
-- Bodies of replaced functions are the hosted ones (pg_get_functiondef), patched.
-- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): fixed rules in fixedRules.ts; no configurable value.
begin;

/* ------------------------------------------------------------------ who may change the form's details now */
create function skyline_private.induction_edit_as(p_application uuid) returns text
language plpgsql security definer set search_path to 'public' as $function$
declare a public.enrollment_applications; v_as text;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or a.student_id is null then raise exception 'Application not found' using errcode = 'P0002'; end if;
  if public.admin_view_current() is not null then
    raise exception 'Switch view is read-only here. Go Back to admin, or let the student make the change.' using errcode = '42501';
  end if;
  if skyline_private.is_application_student(a.id) then v_as := 'student';
  else
    perform skyline_private.induction_staff_check();
    if not public.portal_can_access_application(a.id) then raise exception 'Application not found' using errcode = 'P0002'; end if;
    v_as := 'staff';
  end if;
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): changes only while the induction is open and not signed; no configurable value.
  if a.status <> 'awaiting_induction' or exists (select 1 from public.application_induction_submissions s where s.application_id = a.id)
     or exists (select 1 from public.application_inductions i where i.application_id = a.id) then
    raise exception 'This induction is signed or not open, so it cannot be changed here. Please contact student support.' using errcode = '22023';
  end if;
  return v_as;
end $function$;

/* ------------------------------------------------------------------ 1. contact details */
create function skyline_private.induction_contact(p_application uuid) returns jsonb
language sql stable security definer set search_path to '' as $function$
  select jsonb_build_object(
    'street', coalesce(btrim(x.v->>'au_street'), ''), 'line2', coalesce(btrim(x.v->>'au_line2'), ''), 'suburb', coalesce(btrim(x.v->>'au_suburb'), ''),
    'state', coalesce(btrim(x.v->>'au_state'), ''), 'postcode', coalesce(btrim(x.v->>'au_zip'), ''),
    'mobile', coalesce(nullif(btrim(x.v->>'mobile'), ''), s.phone, ''),
    'email', coalesce(nullif(btrim(s.email), ''), nullif(btrim(a.student_email), ''), x.v->>'email', ''),
    'emergencyName', coalesce(btrim(x.v->>'ec_name'), ''), 'emergencyPhone', coalesce(btrim(x.v->>'ec_phone'), ''),
    'emergencyRelationship', coalesce(btrim(x.v->>'ec_relationship'), ''))
  from public.enrollment_applications a
  left join public.enrollment_students s on s.id = a.student_id
  cross join lateral (select coalesce(public.application_data(a.id)->'values', '{}'::jsonb) as v) x
  where a.id = p_application
$function$;

create function public.induction_contact_get(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not skyline_private.is_application_student(p_application)
     and not (skyline_private.induction_reviewer() and public.portal_can_access_application(p_application)) then
    raise exception 'Only the student can open their induction.' using errcode = '42501';
  end if;
  return skyline_private.induction_contact(p_application);
end $function$;

create function public.induction_contact_save(p_application uuid, p_values jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare a public.enrollment_applications; s public.enrollment_students; v_as text; v_now jsonb; k text; v jsonb; n text; o text; v_errors jsonb;
        v_set jsonb := '{}'::jsonb; d jsonb; v_log jsonb := '{}'::jsonb; v_name text;
        v_keys jsonb := '{"street":"au_street","line2":"au_line2","suburb":"au_suburb","state":"au_state","postcode":"au_zip","mobile":"mobile","email":"email",
                          "emergencyName":"ec_name","emergencyPhone":"ec_phone","emergencyRelationship":"ec_relationship"}'::jsonb;
begin
  v_as := skyline_private.induction_edit_as(p_application);
  if jsonb_typeof(p_values) is distinct from 'object' then raise exception 'Nothing to save' using errcode = '22023'; end if;
  select * into a from public.enrollment_applications where id = p_application;
  select * into s from public.enrollment_students where id = a.student_id for update;
  v_now := skyline_private.induction_contact(a.id);
  for k, v in select * from jsonb_each(p_values) loop
    -- the restricted details (name, date of birth, passport, visa, USI, Student ID ...) are never taken here
    if not v_keys ? k then raise exception 'That detail can only be corrected by SLIT staff. Please contact student support.' using errcode = '42501'; end if;
    if jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > 254 or (v #>> '{}') ~ '[[:cntrl:]]' then
      raise exception 'One of the answers is too long or not text.' using errcode = '22023';
    end if;
    n := btrim(v #>> '{}');
    if k = 'email' then n := lower(n); elsif k = 'state' then n := upper(n); end if;
    if n is distinct from coalesce(v_now->>k, '') then v_set := v_set || jsonb_build_object(k, n); end if;
  end loop;
  if v_set = '{}'::jsonb then return v_now || jsonb_build_object('changed', 0); end if;

  if v_set ?| array['street', 'line2', 'suburb', 'state', 'postcode'] then
    if coalesce(v_set->>'street', v_now->>'street') = '' or coalesce(v_set->>'suburb', v_now->>'suburb') = ''
       or coalesce(v_set->>'state', v_now->>'state') = '' or coalesce(v_set->>'postcode', v_now->>'postcode') = '' then
      raise exception 'Enter the street, suburb, state and postcode of the address in Australia.' using errcode = '23514';
    end if;
  end if;
  if v_set ? 'email' and not skyline_private.student_application_email_valid(v_set->>'email') then raise exception 'Enter a valid email address.' using errcode = '23514'; end if;
  if v_set ? 'mobile' and v_set->>'mobile' !~ '^\+[1-9][0-9]{6,14}$' then raise exception 'Enter a valid mobile number.' using errcode = '23514'; end if;
  if v_set ? 'emergencyPhone' and v_set->>'emergencyPhone' !~ '^\+[1-9][0-9]{6,14}$' then raise exception 'Enter a valid emergency contact number.' using errcode = '23514'; end if;
  if v_set ? 'emergencyName' and char_length(v_set->>'emergencyName') not between 1 and 120 then raise exception 'Enter the emergency contact''s name.' using errcode = '23514'; end if;
  if v_set ? 'emergencyRelationship' and char_length(v_set->>'emergencyRelationship') not between 1 and 60 then raise exception 'Enter how the emergency contact is related to the student.' using errcode = '23514'; end if;

  d := '{}'::jsonb;
  for k in select jsonb_object_keys(v_set) loop d := d || jsonb_build_object(v_keys->>k, v_set->>k); end loop;
  if d ? 'email' then d := d || jsonb_build_object('confirm_email', d->>'email'); end if;
  if v_set ?| array['street', 'line2', 'suburb', 'state', 'postcode'] then
    -- the address is the whole address now: it is in Australia, and an earlier building / unit does not belong to it
    d := d || '{"address_type":"Australian Address"}'::jsonb
      || case when coalesce(s.details->>'au_building', '') <> '' then '{"au_building":""}'::jsonb else '{}'::jsonb end
      || case when coalesce(s.details->>'au_unit', '') <> '' then '{"au_unit":""}'::jsonb else '{}'::jsonb end;
  end if;
  if v_set ? 'emergencyName' and v_set ? 'emergencyPhone' then
    -- another person: the earlier contact's own email and address do not belong to them (the old values stay in the change log)
    for k in select x from unnest(array['ec_email', 'ec_address', 'ec_street', 'ec_line2', 'ec_suburb', 'ec_state', 'ec_zip', 'ec_country', 'ec_in_au']) x
              where coalesce(s.details->>x, '') <> '' loop d := d || jsonb_build_object(k, ''); end loop;
  end if;
  -- AVETMISS: the address answers are checked as everywhere else (state and postcode)
  v_errors := public.avetmiss_field_errors(d);
  if v_errors <> '{}'::jsonb then
    raise exception '%', (select string_agg(value #>> '{}', ' ') from jsonb_each(v_errors)) using errcode = '23514', detail = v_errors::text;
  end if;

  begin
    -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): the student record follows; no configurable value.
    update public.enrollment_students x set details = coalesce(x.details, '{}'::jsonb) || d,
      email = coalesce(d->>'email', x.email), phone = coalesce(d->>'mobile', x.phone) where x.id = s.id;
  exception when unique_violation then
    if sqlerrm like 'This email%' or sqlerrm like '%email%' then
      raise exception 'This email is already in use. Please use a different email address.' using errcode = '23505', hint = 'email_taken';
    end if;
    raise exception 'This mobile number is already used by another student. Please use a different number.' using errcode = '23505';
  end;

  for k in select jsonb_object_keys(d) loop
    -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): every change is kept, old and new value; no configurable value.
    o := case k when 'email' then coalesce(s.email, s.details->>k) when 'mobile' then v_now->>'mobile' else s.details->>k end;
    if k <> 'confirm_email' and coalesce(o, '') is distinct from d->>k then
      insert into public.student_profile_changes(student_id, field, old_value, new_value, changed_by, changed_as)
      values (s.id, k, o, d->>k, auth.uid(), v_as);
      v_log := v_log || jsonb_build_object(k, jsonb_build_object('from', coalesce(o, ''), 'to', d->>k));
    end if;
  end loop;
  v_name := case when v_as = 'staff' then skyline_private.induction_witness()->>'name' else coalesce(nullif(s.full_name, ''), a.student_name, 'Student') end;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, case when v_as = 'staff' then 'slit_admin' else 'student' end, 'induction_contact_updated', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('student', s.id, 'changes', v_log));
  return skyline_private.induction_contact(a.id) || jsonb_build_object('changed', (select count(*) from jsonb_object_keys(v_log)));
end $function$;

/* ------------------------------------------------------------------ 2. the student ID photo */
create function public.student_id_photo(p_student uuid default null, p_application uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_student uuid := p_student; r record;
begin
  if v_student is null then select a.student_id into v_student from public.enrollment_applications a where a.id = p_application; end if;
  if v_student is null then return null; end if;
  -- the student's own photo, or any student's for SLIT staff (agents do not see it)
  if v_student is distinct from public.portal_student_id() and not (public.cms_is_staff() or public.portal_is_slit_admin()) then return null; end if;
  select d.id, d.mime_type, d.content, d.created_at into r
    from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id
    join public.enrollment_applications a on a.id = e.application_id
   where a.student_id = v_student and d.kind = 'photo' and d.content is not null and (p_application is null or a.id = p_application)
     and (public.cms_is_staff() or public.portal_is_slit_admin() or d.student_visible)
   order by d.created_at desc limit 1;
  if r.id is null then return null; end if;
  return jsonb_build_object('id', r.id, 'at', r.created_at, 'image', 'data:' || r.mime_type || ';base64,' || replace(encode(r.content, 'base64'), E'\n', ''));
end $function$;

create function public.induction_photo_save(p_application uuid, p_photo jsonb, p_source text) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
-- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): the photo is stored as a document of the Qualification; no configurable value.
declare a public.enrollment_applications; v_as text; b bytea; v_sha text; v_name text; v_file text; e record; n integer := 0;
begin
  v_as := skyline_private.induction_edit_as(p_application);
  if p_source is null or p_source not in ('camera', 'upload') then raise exception 'Take the photo again.' using errcode = '22023'; end if;
  b := skyline_private.induction_file(p_photo, 'The photo', array['png', 'jpeg'], 10485760);
  if b is null then raise exception 'Take the photo again.' using errcode = '22023'; end if;
  select * into a from public.enrollment_applications where id = p_application;
  v_sha := encode(sha256(b), 'hex');
  v_file := 'student-id-photo-' || to_char(now() at time zone 'Australia/Melbourne', 'YYYYMMDD-HH24MISS') || case when skyline_private.induction_mime(b) = 'image/png' then '.png' else '.jpg' end;
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): the open Qualifications of the application, as when signing; no configurable value.
  for e in select y.id from public.intake_enrolments y where y.application_id = a.id and y.status in ('tentative', 'active') and y.archived_at is null loop
    n := n + 1;
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'photo', 'Photo for the student ID card', v_file, skyline_private.induction_mime(b), octet_length(b), v_sha, b, true, auth.uid());
  end loop;
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): a photo needs a Qualification to be kept on; no configurable value.
  if n = 0 then raise exception 'Your enrolment is still being set up, so the photo cannot be saved yet. Please contact student support.' using errcode = '22023'; end if;
  v_name := case when v_as = 'staff' then skyline_private.induction_witness()->>'name' else coalesce(nullif(a.student_name, ''), 'Student') end;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, case when v_as = 'staff' then 'slit_admin' else 'student' end, 'induction_photo_saved', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('student', a.student_id, 'sha256', v_sha, 'source', p_source, 'bytes', octet_length(b)));
  return public.student_id_photo(null, a.id);
end $function$;

revoke all on function skyline_private.induction_edit_as(uuid), skyline_private.induction_contact(uuid) from public, anon, authenticated;
revoke all on function public.induction_contact_get(uuid), public.induction_contact_save(uuid, jsonb), public.student_id_photo(uuid, uuid), public.induction_photo_save(uuid, jsonb, text) from public, anon;
grant execute on function public.induction_contact_get(uuid), public.induction_contact_save(uuid, jsonb), public.student_id_photo(uuid, uuid), public.induction_photo_save(uuid, jsonb, text) to authenticated, service_role;

/* ------------------------------------------------------------------ 3. the checklist */
do $$
declare def text; p record;
begin
  for p in select * from (values
    ('public.induction_submit(uuid,integer,date,jsonb,text,jsonb,jsonb,jsonb,jsonb,jsonb)',
     $o$  if coalesce((p_answers->>'cctvAcknowledged')::boolean, false) is not true then$o$,
     $n$  -- INDUCTION-INTERACTIVE (owner 2026-12-22): each topic is acknowledged on its own; when the list is sent, every topic must be on it.
  if p_answers ? 'topics' and exists (select 1 from jsonb_array_elements(t.content->'topics') y where not coalesce((p_answers->'topics') ? (y->>'key'), false)) then
    raise exception 'Read and acknowledge every checklist topic to continue.' using errcode = '22023';
  end if;
  if coalesce((p_answers->>'cctvAcknowledged')::boolean, false) is not true then$n$),
    ('public.induction_submit(uuid,integer,date,jsonb,text,jsonb,jsonb,jsonb,jsonb,jsonb)',
     $o$'photo', v_photo is not null, 'method'$o$,
     $n$
             -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): display in the audit entry only; no configurable value.
             'photo', v_photo is not null or exists (select 1 from public.intake_enrolment_documents ph join public.intake_enrolments pe on pe.id = ph.enrolment_id
                                          where pe.application_id = a.id and ph.kind = 'photo'), 'method'$n$),
    ('skyline_private.induction_template_problem(jsonb)',
     $o$      return format('Topic "%s": the link must start with https://.', t->>'key');
    end if;$o$,
     $n$      return format('Topic "%s": the link must start with https://.', t->>'key');
    end if;
    -- INDUCTION-INTERACTIVE (owner 2026-12-22): the information shown when a topic is opened, the published documents and other links
    if char_length(coalesce(t->>'info', '')) > 4000 then return format('Topic "%s": the information is up to 4,000 characters.', t->>'key'); end if;
    if t ? 'documents' and (jsonb_typeof(t->'documents') <> 'array' or jsonb_array_length(t->'documents') > 8
        or exists (select 1 from jsonb_array_elements(t->'documents') d where jsonb_typeof(d) <> 'string' or char_length(d #>> '{}') > 200)) then
      return format('Topic "%s": choose up to 8 documents.', t->>'key');
    end if;
    if t ? 'links' and (jsonb_typeof(t->'links') <> 'array' or jsonb_array_length(t->'links') > 8
        or exists (select 1 from jsonb_array_elements(t->'links') d where char_length(btrim(coalesce(d->>'label', ''))) not between 1 and 200
                    or coalesce(d->>'url', '') !~ '^https://[^\s<>"]+$' or char_length(d->>'url') > 500)) then
      return format('Topic "%s": each extra link needs a name and an address that starts with https://.', t->>'key');
    end if;$n$)
  ) as x(fn, old, new) loop
    def := pg_get_functiondef(p.fn::regprocedure);
    if (length(def) - length(replace(def, p.old, ''))) / length(p.old) <> 1 then raise exception '%: patch point not found once.', p.fn; end if;
    execute replace(def, p.old, p.new);
  end loop;
end $$;

-- A new version of the form: the same topics and wording, with the information, documents and links of each topic (Admins edit them on the
-- induction form template). Signed inductions keep the version they were signed on.
insert into public.induction_templates(version, content, header_html, footer_html, created_by, created_by_name)
select t.version + 1,
  jsonb_set(t.content, '{topics}', (select jsonb_agg(y || coalesce(m.j->(y->>'key'), '{}'::jsonb) order by n) from jsonb_array_elements(t.content->'topics') with ordinality as z(y, n))),
  t.header_html, t.footer_html, null, 'System'
from (select * from public.induction_templates order by version desc limit 1) t
cross join (select jsonb_object_agg(k, v) as j from (values
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('course', $t${"info": "Your course information covers who teaches you, how each unit runs, how you are assessed and what you receive when you finish.\n\nBefore you confirm, check that you know:\n• your course name and your start and finish dates\n• the days, times and room for your classes\n• how to read your timetable and training plan\n• who to ask if something in them looks wrong", "documents": ["doc-forms-12"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('refund', $t${"info": "The refund policy explains when fees can be refunded, how to apply and how long a decision takes.\n\nBefore you confirm, check that you know:\n• the refund conditions in the written agreement you signed (your Letter of Offer)\n• that a refund request is made in writing on the refund form\n• that you can appeal a refund decision", "documents": ["doc-policies-3", "doc-forms-6"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('deferment', $t${"info": "Deferring means postponing your studies or taking an approved break. A suspension or cancellation can also be started by the college.\n\nBefore you confirm, check that you know:\n• to ask before you stop attending, using the form\n• that approval depends on your circumstances and evidence\n• that a deferment, suspension or cancellation can affect your CoE and your student visa", "documents": ["doc-policies-13", "doc-forms-9", "doc-forms-7"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('credit_transfer', $t${"info": "Credit transfer recognises units you have already completed elsewhere. Recognition of prior learning (RPL) looks at skills you already have.\n\nBefore you confirm, check that you know:\n• to apply with evidence, such as a statement of attainment or transcript\n• that credit can shorten your course, which can change your CoE", "documents": ["doc-policies-8", "doc-forms-3"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('transfer', $t${"info": "The transfer policy covers moving to or from another education provider.\n\nBefore you confirm, check that you know:\n• that overseas students usually need a release to change provider in the first six months of their principal course\n• to ask in writing, and to talk to staff before you accept another offer\n• that a refused request can be appealed", "documents": ["doc-policies-12", "doc-forms-11"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('fees', $t${"info": "The fees policy explains what you pay, when it is due and what happens if a payment is late.\n\nBefore you confirm, check that you know:\n• the fees and payment terms in your Letter of Offer\n• where to see your payment plan and invoices in the student portal\n• to contact the college before a due date if you cannot pay on time", "documents": ["doc-policies-3"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('records', $t${"info": "You can ask to see the records the college keeps about you, and ask for a mistake to be corrected.\n\nBefore you confirm, check that you know:\n• how to request documents such as a letter, transcript or statement\n• to tell the college when your address, phone or email changes", "documents": ["doc-forms-13", "doc-forms-10"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('complaints', $t${"info": "You can raise a complaint, or appeal a decision, if you are unhappy with something at the college.\n\nBefore you confirm, check that you know:\n• that you can talk to staff first, or go straight to a formal complaint\n• how to lodge a complaint or appeal with the form\n• that you may bring a support person, and can ask staff about external review", "documents": ["doc-policies-9", "doc-forms-8"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('attendance', $t${"info": "You are expected to attend your classes and keep up with your course.\n\nBefore you confirm, check that you know:\n• how attendance and course progress are recorded\n• to tell the college when you are sick or will be away, with evidence\n• that poor progress or attendance can lead to a warning and may affect your visa", "documents": ["doc-policies-11", "doc-forms-7"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('reassessment', $t${"info": "The reassessment policy explains what happens when an assessment is marked Not Yet Satisfactory.\n\nBefore you confirm, check that you know:\n• that you receive feedback and can resubmit\n• that the number of attempts is limited\n• that you can appeal an assessment result", "documents": ["doc-policies-7"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('ethics', $t${"info": "Everyone at the college is expected to act honestly and treat others with respect.\n\nBefore you confirm, check that you know:\n• that the work you submit must be your own, with sources acknowledged\n• that plagiarism and cheating have consequences\n• that bullying, harassment and discrimination are not accepted, and how to report them", "documents": ["doc-policies-6", "doc-policies-1", "doc-policies-4"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('ohs', $t${"info": "Everyone shares responsibility for a safe campus.\n\nBefore you confirm, check that you know:\n• where the emergency exits and the assembly point are\n• who the first aid officer is\n• to report hazards, injuries and incidents to staff straight away\n• to call 000 for police, fire or ambulance in an emergency", "documents": ["doc-policies-5", "doc-policies-2"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('location', $t${"info": "Staff will show you around the campus today.\n\nBefore you confirm, check that you have seen the places listed here and know how you will travel to class.", "documents": ["doc-forms-12"], "links": [{"label": "Public Transport Victoria", "url": "https://www.ptv.vic.gov.au"}]}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('support', $t${"info": "Support is available with study, wellbeing, English, and settling in.\n\nBefore you confirm, check that you know:\n• how to contact student support\n• to ask early if you are finding study or life in Australia difficult", "documents": ["doc-policies-10"], "links": []}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('visa', $t${"info": "If you hold a student visa, you must meet its conditions for as long as you hold it. If you do not hold a student visa, confirm that you have read this topic.\n\nStudent visa conditions usually include:\n• staying enrolled and making satisfactory course progress and attendance\n• keeping health insurance (OSHC) for your whole stay\n• limits on the hours you can work while your course is in session\n• telling your education provider your address, and any change to it, within 7 days\n\nYour own conditions are on your visa grant notice. Check them with the Department of Home Affairs.", "documents": ["doc-policies-11", "doc-forms-15"], "links": [{"label": "Department of Home Affairs", "url": "https://immi.homeaffairs.gov.au"}]}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('melbourne', $t${"info": "Moving to a new city takes time.\n\nBefore you confirm, check that you know where to find help with housing, transport, banking, health care and work, and that student support can point you to local services.", "documents": [], "links": [{"label": "Study Melbourne", "url": "https://www.studymelbourne.vic.gov.au"}]}$t$::jsonb),
  -- rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): information text of a checklist topic, edited on the form template; no configurable value.
  ('handbook', $t${"info": "The student handbook brings the rules, services and contacts together in one place. Open it now, and keep the link so you can come back to it.", "documents": [], "links": []}$t$::jsonb)
) as z(k, v)) m;

commit;
