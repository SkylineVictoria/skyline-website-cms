-- INDUCTION-ONLINE (owner 2026-12-08): the student completes the induction from their portal, then becomes Active.
-- Source: SLIT "Induction Form" (4 pages: Induction Instruction, Student Induction Checklist, Student Enrolment Form (International),
-- F12 Photographic / Media Consent). Owner change 2026-12-08: the two photo / media consent boxes are pre-ticked on the signing screen
-- ("Optional: untick if you don't agree. This doesn't affect your enrolment."); each choice is stored as the student left it. In the
-- database a choice the browser does not send is stored as No (never consent by default here).
--   1. public.induction_templates: the induction form as an editable, versioned template (topics with their links, the checklist, enrolment,
--      CCTV and consent wording, the after-induction steps, the letterhead header / footer); induction_template_get / _save (Admin).
--      Version 1 is seeded from the SLIT form. A submission keeps the version and a copy of the content it showed.
--   2. public.application_induction_submissions: one per application: the details shown (read-only snapshot), OSHC (international only,
--      visa condition 8501), the checklist (every topic Yes with the generated initials), the CCTV acknowledgement, the two media choices,
--      the drawn signature (PNG) and its timestamp / Melbourne date, IP and browser, the office-use lines. public.induction_media_consent_log:
--      each withdrawal staff record on written notice (who, when, notice date, note); the current choice is updated, the signed copy is not.
--   3. induction_form(application): what the student's dialog and the staff panel show. induction_submit(...): the student signs once
--      (only the application's own student, logged in; status Awaiting induction); the signed 4-page PDF (built in the browser from these
--      values, the same builder the staff copy uses) is stored on each open Qualification as an immutable document (kind 'induction'), with
--      the optional OSHC card ('oshc') and ID photo ('photo'); the induction is recorded (date = signing date, by = the student) through the
--      same code as Record induction (skyline_private.induction_record), so the Qualification starts on the later of the induction and
--      start dates and the application becomes Active.
--   4. Staff: induction_send_link (email through notification_deliveries: testing mode, activation and the HTML wrap apply as for every
--      email; text from the communication template 'induction_link'), the link in induction_form for Copy link, induction_office_use_save
--      (Updated in SMS / PRISMS by, date: a new stored revision of the PDF), induction_media_consent_withdraw.
--   5. "Something's wrong?": induction_change_request opens a Qualification task 'induction_change' (Needs action board) instead of editing.
--   AVETMISS: nothing here feeds a NAT file (no NAT source table or column changes; the induction date only starts the Qualification as
--   Record induction already did). Recorded in docs/compliance/AVETMISS.md.

-- ---------------------------------------------------------------------------------------------------------------------------- template
create table if not exists public.induction_templates (
  id uuid primary key default gen_random_uuid(),
  version integer not null unique check (version >= 1),
  content jsonb not null,
  header_html text check (header_html is null or char_length(header_html) <= 200000),
  footer_html text check (footer_html is null or char_length(footer_html) <= 200000),
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now()
);
comment on table public.induction_templates is 'INDUCTION-ONLINE: the online induction form, one row per saved version (the highest is current).';
alter table public.induction_templates enable row level security;
revoke all on public.induction_templates from public, anon, authenticated;

-- The template's wording must keep the shape the dialog and the PDF read; null when it does.
create or replace function skyline_private.induction_template_problem(c jsonb) returns text
language plpgsql immutable set search_path to '' as $$
declare k text; t jsonb; keys text[] := '{}';
begin
  if c is null or jsonb_typeof(c) <> 'object' then return 'The form content is missing.'; end if;
  foreach k in array array['instructionTitle', 'checklistTitle', 'checklistConfirm', 'checklistDeclaration', 'enrolmentTitle', 'enrolmentDeclaration',
                           'mediaFormTitle', 'cctvTitle', 'cctvIntro', 'cctvStatement', 'consentTitle', 'consentIntro', 'consentNote', 'consentWithdrawal', 'footerLabel'] loop
    if jsonb_typeof(c->k) is distinct from 'string' or char_length(btrim(c->>k)) = 0 or char_length(c->>k) > 2000 then
      return format('Fill in "%s" (up to 2,000 characters).', k);
    end if;
  end loop;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the induction form keeps 1-40 topics, each with a label, up to 10 sub-points and an optional https link; shape checks only.
  if jsonb_typeof(c->'topics') is distinct from 'array' or jsonb_array_length(c->'topics') not between 1 and 40 then return 'List 1 to 40 checklist topics.'; end if;
  for t in select value from jsonb_array_elements(c->'topics') loop
    if coalesce(t->>'key', '') !~ '^[a-z][a-z0-9_]{0,39}$' then return 'Each topic needs a key (lower-case letters, digits, _).'; end if;
    if t->>'key' = any(keys) then return format('The topic key "%s" is used twice.', t->>'key'); end if;
    keys := keys || (t->>'key');
    if char_length(btrim(coalesce(t->>'label', ''))) not between 1 and 200 then return format('Topic "%s" needs a label (up to 200 characters).', t->>'key'); end if;
    if t ? 'details' and (jsonb_typeof(t->'details') <> 'array' or jsonb_array_length(t->'details') > 10
        or exists (select 1 from jsonb_array_elements(t->'details') d where jsonb_typeof(d) <> 'string' or char_length(d #>> '{}') > 200)) then
      return format('Topic "%s": up to 10 sub-points of up to 200 characters.', t->>'key');
    end if;
    if nullif(btrim(coalesce(t->>'link', '')), '') is not null and (t->>'link' !~ '^https://[^\s<>"]+$' or char_length(t->>'link') > 500) then
      return format('Topic "%s": the link must start with https://.', t->>'key');
    end if;
  end loop;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the media consent has exactly the two choices of the SLIT form (publications, events); their wording is editable.
  if jsonb_typeof(c->'consentChoices') is distinct from 'array' or jsonb_array_length(c->'consentChoices') <> 2
     or (select array_agg(x->>'key' order by x->>'key') from jsonb_array_elements(c->'consentChoices') x) <> array['events', 'publications']
     or exists (select 1 from jsonb_array_elements(c->'consentChoices') x where char_length(btrim(coalesce(x->>'label', ''))) not between 1 and 1000) then
    return 'The media consent keeps its two choices (publications, events), each with its wording.';
  end if;
  if jsonb_typeof(c->'cctvPoints') is distinct from 'array' or jsonb_array_length(c->'cctvPoints') > 12
     or exists (select 1 from jsonb_array_elements(c->'cctvPoints') x where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 1000) then
    return 'The CCTV points are a list of up to 12 lines.';
  end if;
  if jsonb_typeof(c->'importantInfo') is distinct from 'array' or jsonb_array_length(c->'importantInfo') > 12
     or exists (select 1 from jsonb_array_elements(c->'importantInfo') x where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 1000) then
    return 'The important information is a list of up to 12 lines.';
  end if;
  if jsonb_typeof(c->'afterSteps') is distinct from 'array' or jsonb_array_length(c->'afterSteps') > 10
     or exists (select 1 from jsonb_array_elements(c->'afterSteps') x where char_length(btrim(coalesce(x->>'title', ''))) not between 1 and 200
                 or char_length(coalesce(x->>'text', '')) > 1000
                 or (nullif(btrim(coalesce(x->>'link', '')), '') is not null and x->>'link' !~ '^https://[^\s<>"]+$')) then
    return 'Each step after the induction needs a title (up to 200 characters), an optional text and an optional https:// link.';
  end if;
  return null;
end $$;
revoke all on function skyline_private.induction_template_problem(jsonb) from public, anon, authenticated;

create or replace function skyline_private.induction_template_guard() returns trigger language plpgsql set search_path to '' as $$
declare v_problem text := skyline_private.induction_template_problem(new.content);
begin
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  if tg_op = 'UPDATE' then raise exception 'A saved induction form version is never changed: save a new version.' using errcode = '55000'; end if;
  return new;
end $$;
drop trigger if exists induction_templates_guard on public.induction_templates;
create trigger induction_templates_guard before insert or update on public.induction_templates for each row execute function skyline_private.induction_template_guard();
revoke all on function skyline_private.induction_template_guard() from public, anon, authenticated;

insert into public.induction_templates(version, created_by, created_by_name, content) values (1, null, 'System (from the SLIT Induction Form, December 2026)', $json${
  "instructionTitle": "INDUCTION INSTRUCTION",
  "instructionIntro": "Your induction forms were completed and signed online in the student portal: the Student Induction Checklist, the Student Enrolment Form and the Media Consent Form.",
  "afterSteps": [
    {"title": "Log in to Microsoft Outlook and Microsoft Teams", "text": "Install Microsoft Outlook and Microsoft Teams, then log in with the student login details sent to your personal email with the subject \"Student Login\".", "link": null},
    {"title": "Complete the LLN quiz", "text": "The link to the quiz is shared by email. If you cannot find it, please contact the administrator.", "link": null}
  ],
  "importantInfo": [
    "From now onwards, every email regarding the course or related to the student will be sent to the institutional email. So, always check emails regularly.",
    "Training plan and payment plan will be shared via the institutional email after the induction.",
    "Instructions and link to LMS will be provided shortly after induction.",
    "In case of any query, please contact 03 9125 1661 or email us on studentsupport@slit.edu.au"
  ],
  "checklistTitle": "STUDENT INDUCTION CHECKLIST",
  "topics": [
    {"key": "course", "label": "1) Course/module information", "details": ["Introduction of key teaching and support staff", "Module outline and student certificates upon completion", "Students provided with timetables/training plan"], "link": null},
    {"key": "refund", "label": "2) Refund policy", "details": [], "link": null},
    {"key": "deferment", "label": "3) Deferment policy", "details": [], "link": null},
    {"key": "credit_transfer", "label": "4) Credit transfer policy", "details": [], "link": null},
    {"key": "transfer", "label": "5) Transfer policy", "details": [], "link": null},
    {"key": "fees", "label": "6) Fees policy", "details": [], "link": null},
    {"key": "records", "label": "7) Access to records", "details": [], "link": null},
    {"key": "complaints", "label": "8) Complaints policy", "details": [], "link": null},
    {"key": "attendance", "label": "9) Attendance policy", "details": [], "link": null},
    {"key": "reassessment", "label": "10) Reassessment policy", "details": [], "link": null},
    {"key": "ethics", "label": "11) Ethics (SLIT)", "details": [], "link": null},
    {"key": "ohs", "label": "15) Occupational health and safety procedures", "details": [], "link": null},
    {"key": "location", "label": "19) Location of", "details": ["Classrooms", "Kitchen and recreation areas", "Toilets", "Public transport"], "link": null},
    {"key": "support", "label": "20) Student support services", "details": [], "link": null},
    {"key": "visa", "label": "21) Student visa conditions", "details": [], "link": null},
    {"key": "melbourne", "label": "22) Adjusting to life in Melbourne", "details": [], "link": null},
    {"key": "handbook", "label": "23) Student handbook", "details": [], "link": "https://slit.edu.au/wp-content/uploads/2025/02/P07_Student-Handbook-3.pdf"}
  ],
  "checklistConfirm": "I confirm I have received and understood each topic listed above.",
  "checklistDeclaration": "I have attended the induction program at Skyline Institute of Technology. I acknowledge that I have understood the information mentioned above.",
  "enrolmentTitle": "Student Enrolment Form (International)",
  "enrolmentDeclaration": "I declare the information provided by myself, on this form is true and correct.",
  "mediaFormTitle": "F12 Photographic / Media Consent Form",
  "cctvTitle": "ACKNOWLEDGEMENT",
  "cctvIntro": "I acknowledge and understand that:",
  "cctvPoints": [
    "SKYLINE INSTITUTE OF TECHNOLOGY may operate CCTV / video surveillance systems on campus premises for safety, security, incident prevention, and investigation purposes.",
    "Video footage may be recorded, monitored, stored, and reviewed in the event of an incident, complaint, misconduct allegation, safety concern, or official investigation.",
    "Footage may be shared with authorized personnel, regulatory bodies, or law enforcement if required by law or for investigative purposes.",
    "Surveillance is conducted to maintain a secure learning environment and to protect students, staff, and institutional property."
  ],
  "cctvStatement": "I understand that video surveillance is a condition of being present on campus premises. By signing below, I acknowledge that I have been informed of and understand the Institute's use of CCTV surveillance for safety and security purposes.",
  "consentTitle": "CONSENT FORM",
  "consentIntro": "This section is voluntary: you do not need to complete it to submit your induction. You may choose to consent or decline. Your decision will not affect your enrolment, academic standing, or access to services.",
  "consentChoices": [
    {"key": "publications", "label": "Consent to the use of photographs or video footage for use on the SKYLINE INSTITUTE OF TECHNOLOGY website, social media, in newsletters and publications as well as promotional material for the Institute."},
    {"key": "events", "label": "Consent to the use of photographs or video footage being used to promote future events by SKYLINE INSTITUTE OF TECHNOLOGY."}
  ],
  "consentNote": "Optional: untick if you don't agree. This doesn't affect your enrolment.",
  "consentWithdrawal": "I further understand that this consent may be withdrawn by me at any time, upon written notice. I give this consent voluntarily.",
  "footerLabel": "INDUCTION INSTRUCTIONS"
}$json$::jsonb) on conflict (version) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------------- submissions
create table if not exists public.application_induction_submissions (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references public.enrollment_applications(id) on delete cascade,
  student_id uuid references public.enrollment_students(id) on delete cascade,
  tenant_id uuid,
  template_version integer not null,
  content jsonb not null,
  details jsonb not null,
  domestic boolean not null,
  oshc_provider text check (oshc_provider is null or char_length(oshc_provider) between 1 and 120),
  oshc_policy_number text check (oshc_policy_number is null or char_length(oshc_policy_number) between 1 and 60),
  oshc_expiry date,
  topics jsonb not null,
  initials text not null check (char_length(initials) between 1 and 6),
  topics_confirmed boolean not null check (topics_confirmed),
  cctv_acknowledged boolean not null check (cctv_acknowledged),
  media_publications boolean not null default false,
  media_events boolean not null default false,
  media_publications_signed boolean not null default false,
  media_events_signed boolean not null default false,
  signature_png bytea not null check (octet_length(signature_png) between 68 and 307200),
  signed_at timestamptz not null default now(),
  signed_on date not null,
  signer_user uuid not null,
  signer_name text not null,
  signer_ip text,
  signer_user_agent text,
  pdf_sha256 text not null,
  office_sms_by text check (office_sms_by is null or char_length(office_sms_by) between 1 and 120),
  office_sms_on date,
  office_prisms_by text check (office_prisms_by is null or char_length(office_prisms_by) between 1 and 120),
  office_prisms_on date,
  office_updated_by uuid,
  office_updated_by_name text,
  office_updated_at timestamptz,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): OSHC (visa condition 8501) is recorded for international students; domestic students give none.
  check (domestic or (oshc_provider is not null and oshc_policy_number is not null and oshc_expiry is not null))
);
comment on table public.application_induction_submissions is 'INDUCTION-ONLINE: the student''s online induction (one per application): answers, consent choices as left, signature and timestamp. Not a NAT source.';
create index if not exists application_induction_submissions_student_idx on public.application_induction_submissions(student_id);
alter table public.application_induction_submissions enable row level security;
revoke all on public.application_induction_submissions from public, anon, authenticated;

create table if not exists public.induction_media_consent_log (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.application_induction_submissions(id) on delete cascade,
  choice text not null check (choice in ('publications', 'events')),
  consented boolean not null,
  notice_on date not null,
  note text check (note is null or char_length(note) <= 500),
  changed_by uuid,
  changed_by_name text,
  changed_at timestamptz not null default now()
);
comment on table public.induction_media_consent_log is 'INDUCTION-ONLINE: media consent withdrawals staff record on the student''s written notice (append-only).';
create index if not exists induction_media_consent_log_submission_idx on public.induction_media_consent_log(submission_id, changed_at);
alter table public.induction_media_consent_log enable row level security;
revoke all on public.induction_media_consent_log from public, anon, authenticated;

create or replace function skyline_private.induction_log_append_only() returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_op = 'UPDATE' then raise exception 'The media consent log is append-only.' using errcode = '55000'; end if;
  return new;
end $$;
drop trigger if exists induction_media_consent_log_append_only on public.induction_media_consent_log;
create trigger induction_media_consent_log_append_only before update on public.induction_media_consent_log for each row execute function skyline_private.induction_log_append_only();
revoke all on function skyline_private.induction_log_append_only() from public, anon, authenticated;

select public.admin_view_attach('public.induction_templates');
select public.admin_view_attach('public.application_induction_submissions');
select public.admin_view_attach('public.induction_media_consent_log');

-- Qualification documents: the signed induction form and its revisions, the OSHC card and the ID photo; a stored induction copy never changes.
alter table public.intake_enrolment_documents drop constraint if exists intake_enrolment_documents_kind_check;
alter table public.intake_enrolment_documents add constraint intake_enrolment_documents_kind_check
  check (kind in ('coe', 'voe', 'signed_offer', 'application_document', 'evidence', 'certificate', 'other', 'induction', 'oshc', 'photo'));
create or replace function skyline_private.induction_document_immutable() returns trigger language plpgsql set search_path to '' as $$
begin
  if old.kind = 'induction' and (new.content is distinct from old.content or new.sha256 is distinct from old.sha256 or new.kind is distinct from old.kind) then
    raise exception 'A stored induction form never changes: a correction is a new revision.' using errcode = '55000';
  end if;
  return new;
end $$;
drop trigger if exists induction_document_immutable on public.intake_enrolment_documents;
create trigger induction_document_immutable before update on public.intake_enrolment_documents for each row execute function skyline_private.induction_document_immutable();
revoke all on function skyline_private.induction_document_immutable() from public, anon, authenticated;

-- "Something's wrong?" on the induction: a Qualification task for staff.
alter table public.qualification_tasks drop constraint if exists qualification_tasks_kind_check;
alter table public.qualification_tasks add constraint qualification_tasks_kind_check check (kind in ('place_manually', 'prisms_report', 'refund_check', 'resume_check', 'induction_change'));

-- ---------------------------------------------------------------------------------------------------------------------------- helpers
-- Record induction, the shared part (staff's Record induction and the student's online induction): checks the status and the Qualification,
-- stores the induction, starts each Tentative Qualification whose start has come, and moves the application on. Unchanged behaviour.
create or replace function skyline_private.induction_record(p_application uuid, p_inducted_on date, p_note text, p_actor uuid, p_actor_name text, p_actor_role text)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_today date := public.course_intake_today(); r record;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if not exists (select 1 from public.intake_enrolments e where e.application_id = a.id and e.status in ('tentative', 'active') and e.archived_at is null) then
    raise exception 'This application has no Qualification yet: place the student first (the "Place student manually" task, or Re-add to intake on the student page).' using errcode = '22023';
  end if;
  insert into public.application_inductions(application_id, inducted_on, note, recorded_by, recorded_by_name, tenant_id)
  values (a.id, p_inducted_on, nullif(btrim(coalesce(p_note, '')), ''), p_actor, p_actor_name, a.tenant_id)
  on conflict (application_id) do update set inducted_on = excluded.inducted_on, note = excluded.note, recorded_by = excluded.recorded_by,
    recorded_by_name = excluded.recorded_by_name, recorded_at = now();
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (p_actor, coalesce(nullif(p_actor_name, ''), auth.jwt()->>'email', 'Authorized reviewer'), p_actor_role, 'induction_recorded', 'application', a.id::text, a.id,
          jsonb_build_object('inductedOn', p_inducted_on, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  -- start each Tentative Qualification whose start (the later of the induction date and its start date) has come
  for r in select e.id, public.qualification_start_on(e.id) s from public.intake_enrolments e
            where e.application_id = a.id and e.status = 'tentative' and e.archived_at is null loop
    if r.s <= v_today then
      perform set_config('qualification.system', 'on', true);
      perform set_config('qualification.reason', 'Induction recorded', true);
      perform set_config('qualification.effective_on', r.s::text, true);
      update public.intake_enrolments set status = 'active' where id = r.id;
      perform set_config('qualification.effective_on', '', true);
      perform set_config('qualification.reason', '', true);
      perform set_config('qualification.system', '', true);
    end if;
  end loop;
  -- a Qualification already In Progress moves the application to Active now
  perform public.qualification_sync_application(a.id);
  select * into a from public.enrollment_applications where id = a.id;
  return jsonb_build_object('status', a.status, 'label', public.portal_status_label(a.status),
    'qualifications', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'startsOn', public.qualification_start_on(e.id)) order by e.enrolled_on)
                                  from public.intake_enrolments e where e.application_id = a.id and e.archived_at is null), '[]'::jsonb));
end $$;
revoke all on function skyline_private.induction_record(uuid, date, text, uuid, text, text) from public, anon, authenticated;

create or replace function public.application_record_induction(p_application uuid, p_inducted_on date, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_today date := public.course_intake_today();
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then
    raise exception 'Reviewer access required' using errcode = '42501';
  end if;
  -- rule-policy: technical record-induction 2026-12-07 owner (RECORD-INDUCTION): Record induction (date, who, note) starts the Qualification; the date is not in the future; no configurable value.
  if a.status <> 'awaiting_induction' then
    raise exception 'Record induction is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023';
  end if;
  if p_inducted_on is null then raise exception 'Enter the induction date.' using errcode = '22023'; end if;
  if p_inducted_on > v_today then raise exception 'The induction date cannot be in the future.' using errcode = '22023'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '22023'; end if;
  return skyline_private.induction_record(a.id, p_inducted_on, p_note, auth.uid(), public.qualification_actor_name(), 'slit_admin');
end $$;
revoke all on function public.application_record_induction(uuid, date, text) from public, anon;
grant execute on function public.application_record_induction(uuid, date, text) to authenticated;

-- Domestic (no OSHC) = an Australian citizen, a New Zealand citizen or a permanent resident, as Issue CoE / VoE reads it.
create or replace function skyline_private.induction_domestic(p_application uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): domestic = citizen, NZ citizen or permanent resident (the residency Issue CoE / VoE reads); no configurable value.
  select coalesce((select s.residency_status in ('australian_citizen', 'nz_citizen', 'permanent_resident')
                     from public.enrollment_applications a join public.enrollment_students s on s.id = a.student_id where a.id = p_application), false);
$$;
revoke all on function skyline_private.induction_domestic(uuid) from public, anon, authenticated;

-- The details the student checks (read-only): from the application (its final values), the student record and the course.
create or replace function skyline_private.induction_details(p_application uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare a public.enrollment_applications; s public.enrollment_students; v jsonb; v_first text; v_given text; v_last text;
begin
  select * into a from public.enrollment_applications where id = p_application;
  select * into s from public.enrollment_students where id = a.student_id;
  v := coalesce(public.application_data(p_application)->'values', '{}'::jsonb);
  v_first := nullif(btrim(coalesce(v->>'first_name', '')), '');
  v_given := nullif(btrim(concat_ws(' ', v_first, nullif(btrim(coalesce(v->>'middle_name', '')), ''))), '');
  v_last := nullif(btrim(coalesce(v->>'last_name', '')), '');
  return jsonb_build_object(
    'fullName', coalesce(nullif(btrim(concat_ws(' ', v_given, v_last)), ''), s.full_name, a.student_name, ''),
    'givenNames', coalesce(v_given, ''), 'familyName', coalesce(v_last, ''),
    'studentId', coalesce(s.student_number, ''),
    'email', coalesce(nullif(btrim(s.email), ''), nullif(btrim(a.student_email), ''), v->>'email', ''),
    'mobile', coalesce(nullif(btrim(v->>'mobile'), ''), s.phone, ''),
    'course', coalesce((select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code)
                          from public.enrollment_application_courses c where c.application_id = p_application), ''),
    'dob', coalesce(nullif(btrim(v->>'dob'), ''), s.date_of_birth::text, ''),
    'gender', coalesce(nullif(btrim(v->>'gender'), ''), case s.sex_code when 'M' then 'Male' when 'F' then 'Female' when 'X' then 'Other' end, ''),
    'passportNumber', coalesce(nullif(btrim(v->>'passport_number'), ''), s.passport_number, ''),
    'visaNumber', coalesce(nullif(btrim(v->>'visa_grant_number'), ''), ''),
    'visaExpiry', coalesce(nullif(btrim(v->>'visa_stay_until'), ''), nullif(btrim(v->>'visa_expiry'), ''), ''),
    'address', coalesce(nullif(btrim(concat_ws(', ', nullif(btrim(v->>'au_street'), ''), nullif(btrim(v->>'au_line2'), ''),
                 nullif(btrim(concat_ws(' ', nullif(btrim(v->>'au_suburb'), ''), nullif(btrim(v->>'au_state'), ''), nullif(btrim(v->>'au_zip'), ''))), ''))), ''), ''),
    'usi', coalesce(nullif(btrim(v->>'usi_number'), ''), nullif(btrim(v->>'usi'), ''), ''),
    'emergencyName', coalesce(nullif(btrim(v->>'ec_name'), ''), ''),
    'emergencyAddress', coalesce(nullif(btrim(v->>'ec_address'), ''), ''),
    'emergencyPhone', coalesce(nullif(btrim(v->>'ec_phone'), ''), ''),
    'emergencyRelationship', coalesce(nullif(btrim(v->>'ec_relationship'), ''), ''));
end $$;
revoke all on function skyline_private.induction_details(uuid) from public, anon, authenticated;

-- Initials from the name: the first letter of each given name and of the family name ("Anna Maria Smith" -> "AMS"), at most 6.
create or replace function skyline_private.induction_initials(p_name text) returns text
language sql immutable set search_path to '' as $$
  select coalesce(nullif(left(upper(string_agg(left(w, 1), '' order by n)), 6), ''), 'X')
    from regexp_split_to_table(regexp_replace(btrim(coalesce(p_name, '')), '[^[:alpha:][:space:]]', '', 'g'), '\s+') with ordinality as x(w, n) where w <> '';
$$;
revoke all on function skyline_private.induction_initials(text) from public, anon, authenticated;

create or replace function skyline_private.induction_link(p_application uuid) returns text
language sql stable security definer set search_path to '' as $$
  select case when h.host is null then null else 'https://' || h.host || '/agency/applications?induction=' || p_application::text end
    from (select case when a.tenant_id is null then public.main_site_host()
                 else (select min(t.hostname) from public.tenant_domains t where t.tenant_id = a.tenant_id and t.verified_at is not null) end as host
            from public.enrollment_applications a where a.id = p_application) h;
$$;
revoke all on function skyline_private.induction_link(uuid) from public, anon, authenticated;

-- A file the student or staff send as base64: decoded, its type checked from its first bytes. null when p is null.
create or replace function skyline_private.induction_file(p jsonb, p_what text, p_types text[], p_max integer) returns bytea
language plpgsql immutable set search_path to '' as $$
declare b bytea;
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  begin b := decode(coalesce(p->>'content', ''), 'base64'); exception when others then raise exception '% could not be read.', p_what using errcode = '22023'; end;
  if b is null or octet_length(b) = 0 then raise exception '% is empty.', p_what using errcode = '22023'; end if;
  if octet_length(b) > p_max then raise exception '% is too large (up to % MB).', p_what, round(p_max / 1048576.0, 1) using errcode = '22023'; end if;
  if not ((substring(b from 1 for 4) = '\x25504446'::bytea and 'pdf' = any(p_types))
       or (substring(b from 1 for 8) = '\x89504e470d0a1a0a'::bytea and 'png' = any(p_types))
       or (substring(b from 1 for 3) = '\xffd8ff'::bytea and 'jpeg' = any(p_types))) then
    raise exception '% must be a % file.', p_what, array_to_string(array(select upper(x) from unnest(p_types) x), ', ') using errcode = '22023';
  end if;
  return b;
end $$;
revoke all on function skyline_private.induction_file(jsonb, text, text[], integer) from public, anon, authenticated;

create or replace function skyline_private.induction_mime(b bytea) returns text language sql immutable set search_path to '' as $$
  select case when substring(b from 1 for 4) = '\x25504446'::bytea then 'application/pdf'
              when substring(b from 1 for 8) = '\x89504e470d0a1a0a'::bytea then 'image/png' else 'image/jpeg' end;
$$;
revoke all on function skyline_private.induction_mime(bytea) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------- template RPCs
create or replace function public.induction_template_get() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare t public.induction_templates;
begin
  if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
  select * into t from public.induction_templates order by version desc limit 1;
  return jsonb_build_object('version', t.version, 'content', t.content, 'headerHtml', t.header_html, 'footerHtml', t.footer_html,
    'defaultHeaderHtml', public.letter_standard_header(), 'savedBy', t.created_by_name, 'savedAt', t.created_at,
    'canEdit', public.cms_is_admin(), 'used', (select count(*) from public.application_induction_submissions s where s.template_version = t.version));
end $$;
revoke all on function public.induction_template_get() from public, anon;
grant execute on function public.induction_template_get() to authenticated;

create or replace function public.induction_template_save(p_base_version integer, p_content jsonb, p_header_html text default null, p_footer_html text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_current integer; v_problem text;
begin
  if not public.cms_is_admin() then raise exception 'Only an Admin can change the induction form.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('induction_templates'));
  select max(version) into v_current from public.induction_templates;
  if p_base_version is distinct from v_current then
    raise exception 'The induction form was changed by someone else (now version %): reload it and make your change again.', v_current using errcode = '40001';
  end if;
  v_problem := skyline_private.induction_template_problem(p_content);
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  insert into public.induction_templates(version, content, header_html, footer_html, created_by, created_by_name)
  values (v_current + 1, p_content, nullif(btrim(coalesce(p_header_html, '')), ''), nullif(btrim(coalesce(p_footer_html, '')), ''), auth.uid(), public.qualification_actor_name());
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, detail)
  values (auth.uid(), coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Admin'), 'slit_admin', 'induction_template_saved', 'induction_template', (v_current + 1)::text,
          jsonb_build_object('version', v_current + 1, 'from', v_current));
  return public.induction_template_get();
end $$;
revoke all on function public.induction_template_save(integer, jsonb, text, text) from public, anon;
grant execute on function public.induction_template_save(integer, jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------- the form
-- What the student's dialog and the staff panel show. Student: their own application only. Staff: SLIT reviewers with access.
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
    'qualificationReady', v_has_q,
    'domestic', coalesce(sub.domestic, skyline_private.induction_domestic(a.id)),
    'today', public.course_intake_today(),
    'template', jsonb_build_object('version', t.version, 'content', coalesce(sub.content, t.content),
       'headerHtml', coalesce(t.header_html, public.letter_standard_header()), 'footerHtml', t.footer_html),
    'letterValues', v_letter,
    'details', v_details,
    'initials', coalesce(sub.initials, skyline_private.induction_initials(v_details->>'fullName')),
    'oshc', jsonb_build_object('provider', coalesce(sub.oshc_provider, nullif(btrim(v_values->>'oshc_provider'), '')),
       'policyNumber', coalesce(sub.oshc_policy_number, nullif(btrim(v_values->>'oshc_policy_number'), '')),
       'expiry', coalesce(sub.oshc_expiry::text, nullif(btrim(v_values->>'oshc_expiry'), ''))),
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
revoke all on function public.induction_form(uuid) from public, anon;
grant execute on function public.induction_form(uuid) to authenticated;

-- The student's applications with an induction to do or done (the portal home card and the after-induction steps).
create or replace function public.induction_mine() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('applicationId', a.id, 'reference', a.reference, 'status', a.status,
           'course', (select string_agg(btrim(concat_ws(' ', c.course_code, c.course_title)), '; ' order by c.course_code) from public.enrollment_application_courses c where c.application_id = a.id),
           -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): "Complete your induction" shows while the application is Awaiting induction and not yet inducted; no configurable value.
           'todo', a.status = 'awaiting_induction' and s.id is null and i.id is null,
           'done', s.id is not null or i.id is not null, 'signedAt', s.signed_at,
           'afterSteps', case when s.id is not null or i.id is not null then
              coalesce(s.content, (select t.content from public.induction_templates t order by t.version desc limit 1))->'afterSteps' end)
         order by a.created_at desc), '[]'::jsonb)
    from public.enrollment_applications a
    left join public.application_induction_submissions s on s.application_id = a.id
    left join public.application_inductions i on i.application_id = a.id
   where a.student_id is not null and a.student_id = public.portal_student_id()
     -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the portal lists inductions of applications Awaiting induction or later; status keys only.
     and (a.status in ('awaiting_induction', 'active', 'enrolled') or s.id is not null);
$$;
revoke all on function public.induction_mine() from public, anon;
grant execute on function public.induction_mine() to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------- signing
-- p_answers: { oshc: {provider, policyNumber, expiry}, topicsConfirmed: true, cctvAcknowledged: true, media: {publications, events} }
-- p_signature: the drawn signature (PNG, base64); p_pdf / p_oshc_card / p_photo: {name, content(base64)}.
create or replace function public.induction_submit(p_application uuid, p_template_version integer, p_signed_on date, p_answers jsonb,
  p_signature text, p_pdf jsonb, p_oshc_card jsonb default null, p_photo jsonb default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; t public.induction_templates; v_today date := public.course_intake_today(); v_domestic boolean;
        v_details jsonb; v_name text; v_initials text; v_sig bytea; v_pdf bytea; v_card bytea; v_photo bytea; v_sha text; v_provider text; v_policy text;
        v_expiry date; v_pub boolean; v_evt boolean; v_sub uuid; e record; v_result jsonb; v_file text;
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
  if not v_domestic then
    v_provider := nullif(btrim(coalesce(p_answers#>>'{oshc,provider}', '')), '');
    v_policy := nullif(btrim(coalesce(p_answers#>>'{oshc,policyNumber}', '')), '');
    if v_provider is null or char_length(v_provider) > 120 then raise exception 'Enter your health insurance (OSHC) provider.' using errcode = '22023'; end if;
    if v_policy is null or char_length(v_policy) > 60 then raise exception 'Enter your OSHC policy or membership number (up to 60 characters).' using errcode = '22023'; end if;
    begin v_expiry := (p_answers#>>'{oshc,expiry}')::date; exception when others then v_expiry := null; end;
    if v_expiry is null then raise exception 'Enter your OSHC expiry date.' using errcode = '22023'; end if;
    if v_expiry < v_today then raise exception 'Your OSHC has expired: enter the policy that covers you now.' using errcode = '22023'; end if;
  end if;
  -- Media consent: as the student left each box; a choice not sent is No.
  v_pub := coalesce((p_answers#>>'{media,publications}')::boolean, false);
  v_evt := coalesce((p_answers#>>'{media,events}')::boolean, false);
  v_sig := skyline_private.induction_file(jsonb_build_object('content', regexp_replace(coalesce(p_signature, ''), '^data:image/png;base64,', '')), 'Your signature', array['png'], 307200);
  if v_sig is null or octet_length(v_sig) < 68 then raise exception 'Draw your signature.' using errcode = '22023'; end if;
  v_pdf := skyline_private.induction_file(p_pdf, 'The signed form', array['pdf'], 5242880);
  if v_pdf is null then raise exception 'The signed form is missing.' using errcode = '22023'; end if;
  v_card := skyline_private.induction_file(p_oshc_card, 'The OSHC card', array['pdf', 'png', 'jpeg'], 5242880);
  v_photo := skyline_private.induction_file(p_photo, 'The photo', array['png', 'jpeg'], 5242880);
  if v_domestic then v_card := null; end if;
  v_details := skyline_private.induction_details(a.id);
  v_name := coalesce(nullif(v_details->>'fullName', ''), a.student_name, 'Student');
  v_initials := skyline_private.induction_initials(v_name);
  v_sha := encode(sha256(v_pdf), 'hex');
  insert into public.application_induction_submissions(application_id, student_id, tenant_id, template_version, content, details, domestic,
    oshc_provider, oshc_policy_number, oshc_expiry, topics, initials, topics_confirmed, cctv_acknowledged, media_publications, media_events,
    media_publications_signed, media_events_signed, signature_png, signed_on, signer_user, signer_name, signer_ip, signer_user_agent, pdf_sha256)
  values (a.id, a.student_id, a.tenant_id, t.version, t.content, v_details, v_domestic, v_provider, v_policy, v_expiry,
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
      values (e.id, 'oshc', 'Health insurance (OSHC) card', left(coalesce(nullif(btrim(p_oshc_card->>'name'), ''), 'oshc-card'), 200), skyline_private.induction_mime(v_card),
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
revoke all on function public.induction_submit(uuid, integer, date, jsonb, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.induction_submit(uuid, integer, date, jsonb, text, jsonb, jsonb, jsonb) to authenticated;

-- "Something's wrong?": the student's note becomes a Qualification task for staff (one open task per application; later notes are added to it).
create or replace function public.induction_change_request(p_application uuid, p_note text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_note text := btrim(coalesce(p_note, '')); v_task uuid; v_enrolment uuid; v_name text;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not skyline_private.is_application_student(a.id) then raise exception 'Only the student can ask for a change here.' using errcode = '42501'; end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): a change request says what is wrong in 5 to 1,000 characters; no configurable value.
  if char_length(v_note) not between 5 and 1000 then raise exception 'Tell us what is wrong (5 to 1,000 characters).' using errcode = '22023'; end if;
  select x.id into v_enrolment from public.intake_enrolments x where x.application_id = a.id and x.archived_at is null order by x.enrolled_on limit 1;
  v_name := coalesce(nullif(skyline_private.induction_details(a.id)->>'fullName', ''), a.student_name, 'The student');
  select q.id into v_task from public.qualification_tasks q where q.status = 'open' and q.kind = 'induction_change' and q.application_id = a.id limit 1;
  if v_task is null then
    v_task := public.qualification_open_task('induction_change', null, v_enrolment, a.id, a.student_id, 'Induction: details to correct',
      to_char(now() at time zone 'Australia/Melbourne', 'DD Mon YYYY HH24:MI') || ' ' || v_name || ': ' || v_note, public.course_intake_today() + 2);
  else
    update public.qualification_tasks set detail = left(detail || E'\n' || to_char(now() at time zone 'Australia/Melbourne', 'DD Mon YYYY HH24:MI') || ' ' || v_name || ': ' || v_note, 2000)
     where id = v_task;
  end if;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), v_name, 'student', 'induction_change_requested', 'application', a.id::text, a.id, a.tenant_id, jsonb_build_object('task', v_task, 'note', v_note));
  return jsonb_build_object('taskId', v_task);
end $$;
revoke all on function public.induction_change_request(uuid, text) from public, anon;
grant execute on function public.induction_change_request(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------- staff
create or replace function public.induction_send_link(p_application uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; v_addr text; v_valid boolean; v_active boolean; v_link text; tpl public.communication_templates; v_subject text; v_body text;
        v_first text; v_inst text; v_id uuid; v_state text;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the induction link is sent while the application is Awaiting induction and not yet inducted; no configurable value.
  if a.status <> 'awaiting_induction' then raise exception 'The induction link is for an application Awaiting induction (this one is %).', public.portal_status_label(a.status) using errcode = '22023'; end if;
  if exists (select 1 from public.application_inductions i where i.application_id = a.id) then raise exception 'The induction is already recorded.' using errcode = '22023'; end if;
  select lower(btrim(coalesce(nullif(s.email, ''), a.student_email, ''))) into v_addr from (select 1) one left join public.enrollment_students s on s.id = a.student_id;
  v_valid := coalesce(v_addr, '') ~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' and length(v_addr) <= 254;
  if not v_valid then raise exception 'The student has no valid email address to send the link to.' using errcode = '22023'; end if;
  v_active := exists (select 1 from public.notification_activation act where act.revoked_at is null and act.tenant_id is not distinct from a.tenant_id);
  v_link := skyline_private.induction_link(a.id);
  if v_link is null then raise exception 'No web address is set up for this application''s site.' using errcode = '22023'; end if;
  v_first := coalesce(nullif(btrim(public.application_data(a.id)#>>'{values,first_name}'), ''), split_part(coalesce(a.student_name, ''), ' ', 1), 'there');
  v_inst := coalesce((select nullif(btrim(c.legal_name), '') from public.cms_settings c limit 1), 'Skyline Institute of Technology');
  select * into tpl from public.communication_templates c where c.key = 'induction_link' and c.status = 'active';
  v_subject := coalesce(nullif(tpl.subject, ''), 'Complete your induction');
  v_body := coalesce(tpl.body, E'Hi {{first_name}},\n\nWelcome to {{institution}}. Please complete your induction online: log in to your student portal and follow the steps. It takes about 10 minutes.\n\nComplete your induction (sign-in required): {{link}}');
  v_subject := replace(replace(replace(v_subject, '{{first_name}}', v_first), '{{institution}}', v_inst), '{{reference}}', coalesce(a.reference, ''));
  v_body := replace(replace(replace(replace(v_body, '{{first_name}}', v_first), '{{institution}}', v_inst), '{{reference}}', coalesce(a.reference, '')), '{{link}}', v_link);
  if position(v_link in v_body) = 0 then v_body := v_body || E'\n\nComplete your induction (sign-in required): ' || v_link; end if;
  insert into public.notification_deliveries(tenant_id, application_id, recipient_user, recipient_email, event, template_source, subject, body, state, state_reason, created_at)
  values (a.tenant_id, a.id, null, left(v_addr, 254), 'induction_link', case when tpl.id is null then 'default' else 'published' end, left(v_subject, 300), v_body,
          case when v_active then 'pending' else 'suppressed' end, case when not v_active then 'legacy_scope_not_activated' end, clock_timestamp())
  returning id, state into v_id, v_state;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Authorized reviewer'), 'slit_admin', 'induction_link_sent', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('delivery', v_id, 'to', v_addr, 'state', v_state));
  return jsonb_build_object('deliveryId', v_id, 'email', v_addr, 'state', v_state, 'link', v_link);
end $$;
revoke all on function public.induction_send_link(uuid) from public, anon;
grant execute on function public.induction_send_link(uuid) to authenticated;

-- Office use only (Updated in SMS / PRISMS by, date): stored, and stamped into a new stored revision of the PDF (built from the stored answers).
create or replace function public.induction_office_use_save(p_application uuid, p_sms_by text, p_sms_on date, p_prisms_by text, p_prisms_on date, p_pdf jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; sub public.application_induction_submissions; v_today date := public.course_intake_today(); v_pdf bytea; v_sha text; e record;
        v_sms_by text := nullif(btrim(coalesce(p_sms_by, '')), ''); v_prisms_by text := nullif(btrim(coalesce(p_prisms_by, '')), ''); v_rev integer;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into sub from public.application_induction_submissions where application_id = a.id for update;
  if sub.id is null then raise exception 'The student has not signed the induction online yet.' using errcode = '22023'; end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): office use names up to 120 characters, each with its date (on or after the signing date, not in the future); no configurable value.
  if v_sms_by is null and v_prisms_by is null then raise exception 'Fill in "Updated in SMS by" or "Updated in PRISMS by".' using errcode = '22023'; end if;
  if char_length(coalesce(v_sms_by, '')) > 120 or char_length(coalesce(v_prisms_by, '')) > 120 then raise exception 'Keep each name under 120 characters.' using errcode = '22023'; end if;
  if (v_sms_by is null) <> (p_sms_on is null) then raise exception 'Give "Updated in SMS by" and its date together.' using errcode = '22023'; end if;
  if (v_prisms_by is null) <> (p_prisms_on is null) then raise exception 'Give "Updated in PRISMS by" and its date together.' using errcode = '22023'; end if;
  if p_sms_on > v_today or p_prisms_on > v_today then raise exception 'An office-use date cannot be in the future.' using errcode = '22023'; end if;
  if p_sms_on < sub.signed_on or p_prisms_on < sub.signed_on then raise exception 'An office-use date cannot be before the student signed (%).', to_char(sub.signed_on, 'DD Mon YYYY') using errcode = '22023'; end if;
  v_pdf := skyline_private.induction_file(p_pdf, 'The updated form', array['pdf'], 5242880);
  if v_pdf is null then raise exception 'The updated form is missing.' using errcode = '22023'; end if;
  v_sha := encode(sha256(v_pdf), 'hex');
  v_rev := sub.revision + 1;
  update public.application_induction_submissions set office_sms_by = v_sms_by, office_sms_on = p_sms_on, office_prisms_by = v_prisms_by, office_prisms_on = p_prisms_on,
    office_updated_by = auth.uid(), office_updated_by_name = public.qualification_actor_name(), office_updated_at = now(), revision = v_rev
   where id = sub.id;
  for e in select x.id from public.intake_enrolments x where x.application_id = a.id and x.archived_at is null loop
    insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
    values (e.id, 'induction', 'Induction form (office use, revision ' || v_rev || ')',
            'Induction-' || coalesce(nullif(regexp_replace(sub.details->>'studentId', '[^A-Za-z0-9]', '', 'g'), ''), left(a.id::text, 8)) || '-r' || v_rev || '.pdf',
            'application/pdf', octet_length(v_pdf), v_sha, v_pdf, true, auth.uid());
  end loop;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Authorized reviewer'), 'slit_admin', 'induction_office_use', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('smsBy', v_sms_by, 'smsOn', p_sms_on, 'prismsBy', v_prisms_by, 'prismsOn', p_prisms_on, 'revision', v_rev, 'sha256', v_sha,
                             'before', jsonb_build_object('smsBy', sub.office_sms_by, 'smsOn', sub.office_sms_on, 'prismsBy', sub.office_prisms_by, 'prismsOn', sub.office_prisms_on)));
  return jsonb_build_object('revision', v_rev, 'sha256', v_sha);
end $$;
revoke all on function public.induction_office_use_save(uuid, text, date, text, date, jsonb) from public, anon;
grant execute on function public.induction_office_use_save(uuid, text, date, text, date, jsonb) to authenticated;

-- The student withdrew a media consent by written notice: staff record it (the choice becomes No; the signed copy stays as signed).
create or replace function public.induction_media_consent_withdraw(p_application uuid, p_choice text, p_notice_on date, p_note text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare a public.enrollment_applications; sub public.application_induction_submissions; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_on boolean;
begin
  select * into a from public.enrollment_applications where id = p_application;
  if not found or not public.portal_is_slit_admin() or not public.portal_can_access_application(a.id) then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  select * into sub from public.application_induction_submissions where application_id = a.id for update;
  if sub.id is null then raise exception 'The student has not signed the induction online yet.' using errcode = '22023'; end if;
  if p_choice not in ('publications', 'events') then raise exception 'Choose which consent is withdrawn.' using errcode = '22023'; end if;
  v_on := case p_choice when 'publications' then sub.media_publications else sub.media_events end;
  if not v_on then raise exception 'The student does not consent to this one, so there is nothing to withdraw.' using errcode = '22023'; end if;
  -- rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): a withdrawal is recorded on written notice dated on or after the signing date and not in the future; note up to 500 characters.
  if p_notice_on is null or p_notice_on > public.course_intake_today() or p_notice_on < sub.signed_on then
    raise exception 'Enter the date of the student''s written notice (on or after %, not in the future).', to_char(sub.signed_on, 'DD Mon YYYY') using errcode = '22023';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '22023'; end if;
  if p_choice = 'publications' then update public.application_induction_submissions set media_publications = false where id = sub.id;
  else update public.application_induction_submissions set media_events = false where id = sub.id; end if;
  insert into public.induction_media_consent_log(submission_id, choice, consented, notice_on, note, changed_by, changed_by_name)
  values (sub.id, p_choice, false, p_notice_on, v_note, auth.uid(), public.qualification_actor_name());
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(public.qualification_actor_name(), ''), auth.jwt()->>'email', 'Authorized reviewer'), 'slit_admin', 'induction_media_consent_withdrawn', 'application', a.id::text, a.id, a.tenant_id,
          jsonb_build_object('choice', p_choice, 'noticeOn', p_notice_on, 'note', v_note));
  return jsonb_build_object('choice', p_choice, 'consented', false);
end $$;
revoke all on function public.induction_media_consent_withdraw(uuid, text, date, text) from public, anon;
grant execute on function public.induction_media_consent_withdraw(uuid, text, date, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------- email text
insert into public.communication_templates(key, name, category, audience, description, subject, body, channels, is_system) values
  ('induction_link', 'Induction link', 'Admissions', 'Student', 'Staff send the online induction link to a student Awaiting induction.', 'Complete your induction',
   E'Hi {{first_name}},\n\nWelcome to {{institution}}. Please complete your induction online: log in to your student portal and follow the steps. It takes about 10 minutes.\n\nComplete your induction (sign-in required): {{link}}',
   array['email'], true)
on conflict (key) do nothing;
