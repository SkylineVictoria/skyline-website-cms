-- STUDENT-SERVICES 1: REQUEST A LETTER (owner 2026-12-23)
-- rules-register: STUDENT-LETTERS
-- A student asks for a letter in the student portal: enrolment, attendance, completion, holiday / term break, bank or address, other.
--  * Built from staff-managed templates (Templates, one per type) on SLIT's letterhead with the letter variables, by the same student-letter builder
--    as the scholarship and completion letters; signed and stored by certificate-sign (service role).
--  * Enrolment, holiday / term break and bank or address letters fill from Skyline and are made at once when every value is there; attendance,
--    completion and other letters wait for staff approval. A completion letter only once the course is completed (an issued, valid Certificate).
--  * Each letter has a number (SL-<year>-00001) and a QR to a public check page: valid / not valid, letter type, date issued, student name. Nothing else.
--  * Staff can cancel a letter (then it checks Not valid). Every request has a status and a history; open ones are in staff Needs attention.
--  * One email when a letter is ready, one when a request is refused (testing mode holds them as every email). No AVETMISS data change.

-- ================================================================================== 1. one attendance calculation (shared, never a second formula)
-- The student's attendance as the student portal shows it, for any student, so a letter quotes the same numbers.
do $patch$
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
declare v_def text := pg_get_functiondef('public.student_my_attendance()'::regprocedure); v_new text;
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  v_new := replace(v_def, 'FUNCTION public.student_my_attendance()', 'FUNCTION skyline_private.student_attendance(p_student uuid)');
  v_new := replace(v_new, 'v_student uuid := public.portal_student_id();', 'v_student uuid := p_student;');
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if v_new = v_def or v_new !~ 'p_student uuid\)' or v_new !~ 'v_student uuid := p_student;' then raise exception 'student_my_attendance: anchors not found'; end if;
  execute v_new;
end $patch$;
revoke all on function skyline_private.student_attendance(uuid) from public, anon, authenticated;

create or replace function public.student_my_attendance() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if v_student is null then raise exception 'Student access required.' using errcode = '42501'; end if;
  return skyline_private.student_attendance(v_student);
end $$;
revoke all on function public.student_my_attendance() from public, anon;
grant execute on function public.student_my_attendance() to authenticated;

-- ================================================================================== 2. templates, document kind, variables
alter table hr.sign_templates drop constraint if exists sign_templates_category_check;
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): one template category per letter type; every other category is unchanged; no configurable value.
alter table hr.sign_templates add constraint sign_templates_category_check check (category = any (array['enrolment_agreement', 'consent_form', 'fee_agreement',
  'employment_contract', 'offer_letter', 'hr_declaration', 'agency_agreement', 'commission_agreement', 'other', 'offer_email', 'document_request', 'document_reupload',
  'welcome_login', 'rejection', 'student_offer_letter', 'individual_agent_agreement', 'application_form', 'scholarship_letter', 'completion_letter',
  'enrolment_letter', 'attendance_letter', 'holiday_letter', 'bank_address_letter', 'other_letter']));

alter table public.intake_enrolment_documents drop constraint if exists intake_enrolment_documents_kind_check;
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): a requested letter is a Qualification document; every other kind is unchanged; no configurable value.
alter table public.intake_enrolment_documents add constraint intake_enrolment_documents_kind_check check (kind = any (array['coe', 'voe', 'signed_offer',
  'application_document', 'evidence', 'certificate', 'other', 'induction', 'oshc', 'photo', 'scholarship', 'payment_plan', 'training_plan', 'completion_letter', 'student_letter']));

alter table public.letter_variables drop constraint if exists letter_variables_grp_check;
alter table public.letter_variables add constraint letter_variables_grp_check check (grp = any (array['Student', 'Course', 'Fees', 'Agent / Agency', 'Application',
  'Institute', 'Page', 'Scholarship', 'Completion', 'Student letter']));
insert into public.letter_variables (key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort)
values
  ('letter.number', 'Student letter', 'Letter number', 'Given when the letter is made', 'computed', '', 'Letter', 'text', 'text', true, false, '{}', 'SL-2026-00001', 9101),
  ('letter.date', 'Student letter', 'Letter date', 'The day the letter is made', 'computed', '', 'Today', 'date', 'date', true, false, '{}', '23/12/2026', 9102),
  ('letter.student_name', 'Student letter', 'Student name', 'From the student record', 'record', 'enrollment_students.full_name', 'Student record', 'name', 'text', true, false, '{}', 'ZZ Sample Student', 9103),
  ('letter.student_id', 'Student letter', 'Student ID', 'From the student record', 'record', 'enrollment_students.student_number', 'Student record', 'text', 'text', true, false, '{}', 'SK00000001', 9104),
  ('letter.course_code', 'Student letter', 'Course code', 'From the Qualification', 'course', 'cms_courses.code', 'Course', 'text', 'text', true, false, '{}', 'AUR30620', 9105),
  ('letter.course_name', 'Student letter', 'Course name', 'From the Qualification', 'course', 'cms_courses.name', 'Course', 'text', 'text', true, false, '{}', 'Certificate III in Light Vehicle Mechanical Technology', 9106),
  ('letter.cricos_code', 'Student letter', 'CRICOS course code', 'From the course', 'course', 'cms_courses.cricos', 'Course', 'text', 'text', false, false, '{}', '012345A', 9107),
  ('letter.course_start_date', 'Student letter', 'Course start date', 'From the Qualification', 'record', 'intake_enrolments', 'Qualification', 'date', 'date', true, false, '{}', '01/02/2026', 9108),
  ('letter.course_end_date', 'Student letter', 'Course end date', 'From the Qualification, with any extension', 'record', 'intake_enrolments', 'Qualification', 'date', 'date', true, false, '{}', '30/06/2027', 9109),
  ('letter.study_status', 'Student letter', 'Study status', 'From the Qualification', 'record', 'intake_enrolments.status', 'Qualification', 'text', 'text', true, false, '{}', 'currently enrolled', 9110),
  ('letter.address', 'Student letter', 'Student address', 'From the student record', 'record', 'enrollment_students', 'Student record', 'text', 'text', true, false, '{}', '1 Sample St, Melbourne VIC 3000', 9111),
  ('letter.break_name', 'Student letter', 'Next break', 'The next college break (Timetable breaks)', 'record', 'academic_breaks.label', 'College breaks', 'text', 'text', true, false, '{}', 'Summer break', 9112),
  ('letter.break_start', 'Student letter', 'Break start date', 'The next college break', 'record', 'academic_breaks.start_date', 'College breaks', 'date', 'date', true, false, '{}', '21/12/2026', 9113),
  ('letter.break_end', 'Student letter', 'Break end date', 'The next college break', 'record', 'academic_breaks.end_date', 'College breaks', 'date', 'date', true, false, '{}', '17/01/2027', 9114),
  ('letter.attendance_percent', 'Student letter', 'Attendance', 'Classes attended, as in My attendance', 'computed', '', 'Attendance', 'text', 'text', true, false, '{}', '92%', 9115),
  ('letter.attendance_classes', 'Student letter', 'Classes counted', 'Classes attended of classes counted', 'computed', '', 'Attendance', 'text', 'text', true, false, '{}', '46 of 50', 9116),
  ('letter.request_details', 'Student letter', 'Letter text', 'What staff wrote for an "other" letter', 'record', 'student_letter_requests.staff_text', 'Staff', 'text', 'text', true, false, '{}', 'This letter confirms ...', 9117),
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  ('letter.signatory_name', 'Student letter', 'Signatory name', 'From the default certificate design', 'record', 'cms_certificate_templates.signer_name', 'Certificate design', 'name', 'text', true, false, '{}', 'Sample Signatory', 9118),
  ('letter.signatory_title', 'Student letter', 'Signatory title', 'From the default certificate design', 'record', 'cms_certificate_templates.signer_title', 'Certificate design', 'text', 'text', false, false, '{}', 'CEO', 9119)
on conflict (key) do nothing;

-- A letter email names no application or ticket: its event says what it is about (as certificate emails do).
alter table public.notification_deliveries drop constraint if exists notification_deliveries_subject_ref;
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter emails are allowed without an application; every other rule is unchanged; no configurable value.
alter table public.notification_deliveries add constraint notification_deliveries_subject_ref check (application_id is not null or support_ticket_id is not null
  or booking_id is not null or assessment_event_id is not null or event like 'support_ticket%' or hub_message_id is not null or event like 'ops\_%'
  or event like 'intake\_group%' or event like 'finance\_%' or event = 'certificate_share' or event = 'certificate_issued' or event like 'student\_letter\_%') not valid;

-- ================================================================================== 3. requests and their history
create sequence if not exists public.student_letter_no_seq;
create table if not exists public.student_letter_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  enrolment_id uuid references public.intake_enrolments(id) on delete restrict,
  completion_id uuid references public.course_completions(id) on delete restrict,
  type text not null,
  details text,
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  status text not null default 'requested',
  staff_text text,
  letter_no text unique,
  check_code text unique,
  document_id uuid references public.intake_enrolment_documents(id) on delete restrict,
  refused_reason text,
  cancelled_reason text,
  created_at timestamptz not null default now(),
  decided_at timestamptz, decided_by uuid,
  ready_at timestamptz,
  cancelled_at timestamptz, cancelled_by uuid,
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): the letter types and the steps of a request; no configurable value.
  constraint student_letter_type check (type in ('enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'other')),
  constraint student_letter_status check (status in ('requested', 'approved', 'ready', 'refused', 'cancelled')),
  constraint student_letter_details check (details is null or char_length(details) <= 1000),
  constraint student_letter_other_details check (type <> 'other' or char_length(btrim(coalesce(details, ''))) >= 5),
  constraint student_letter_staff_text check (staff_text is null or char_length(staff_text) <= 4000),
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  constraint student_letter_ready check (status <> 'ready' or (document_id is not null and letter_no is not null and check_code is not null)),
  constraint student_letter_refused check (status <> 'refused' or char_length(btrim(coalesce(refused_reason, ''))) >= 3),
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  constraint student_letter_cancelled check (status <> 'cancelled' or char_length(btrim(coalesce(cancelled_reason, ''))) >= 3)
);
create index if not exists student_letter_requests_student on public.student_letter_requests(student_id, created_at desc);
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
create index if not exists student_letter_requests_open on public.student_letter_requests(status) where status in ('requested', 'approved');

create table if not exists public.student_letter_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.student_letter_requests(id) on delete restrict,
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  action text not null check (action in ('requested', 'approved', 'refused', 'made', 'cancelled', 'emailed')),
  note text check (note is null or char_length(note) <= 1000),
  actor uuid,
  at timestamptz not null default clock_timestamp()
);
create index if not exists student_letter_events_request on public.student_letter_events(request_id, at);

-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): a request's history is append-only; no configurable value.
create or replace function skyline_private.student_letter_events_locked() returns trigger language plpgsql as $$
begin raise exception 'The letter history cannot be changed.' using errcode = '42501'; end $$;
drop trigger if exists student_letter_events_locked on public.student_letter_events;
create trigger student_letter_events_locked before update or delete on public.student_letter_events for each row execute function skyline_private.student_letter_events_locked();
drop trigger if exists student_letter_events_no_truncate on public.student_letter_events;
create trigger student_letter_events_no_truncate before truncate on public.student_letter_events for each statement execute function skyline_private.student_letter_events_locked();

alter table public.student_letter_requests enable row level security;
alter table public.student_letter_events enable row level security;
revoke all on public.student_letter_requests, public.student_letter_events from anon, authenticated;
grant select on public.student_letter_requests, public.student_letter_events to authenticated;
-- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): a student reads only their own requests; staff read all; agents none; no configurable value.
drop policy if exists student_letter_requests_read on public.student_letter_requests;
create policy student_letter_requests_read on public.student_letter_requests for select to authenticated
  using (coalesce(public.cms_is_staff(), false) or student_id = public.portal_student_id());
drop policy if exists student_letter_events_read on public.student_letter_events;
create policy student_letter_events_read on public.student_letter_events for select to authenticated
  using (exists (select 1 from public.student_letter_requests r where r.id = request_id and (coalesce(public.cms_is_staff(), false) or r.student_id = public.portal_student_id())));
select public.admin_view_attach('public.student_letter_requests');
select public.admin_view_attach('public.student_letter_events');

-- ================================================================================== 4. helpers
create or replace function skyline_private.student_letter_label(p_type text) returns text language sql immutable as $$
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  select case p_type when 'enrolment' then 'Enrolment letter' when 'attendance' then 'Attendance letter' when 'completion' then 'Completion letter'
    when 'holiday' then 'Holiday / term break letter' when 'bank_address' then 'Bank or address letter' when 'other' then 'Other letter' end;
$$;
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): attendance, completion and other letters need staff approval; the others are made at once; no configurable value.
create or replace function skyline_private.student_letter_needs_approval(p_type text) returns boolean language sql immutable as $$
  select p_type in ('attendance', 'completion', 'other');
$$;
create or replace function skyline_private.student_letter_category(p_type text) returns text language sql immutable as $$
  select case p_type when 'completion' then 'completion_letter' when 'bank_address' then 'bank_address_letter' else p_type || '_letter' end;
$$;
revoke all on function skyline_private.student_letter_label(text), skyline_private.student_letter_needs_approval(text), skyline_private.student_letter_category(text) from public, anon, authenticated;

create or replace function skyline_private.student_letter_event(p_request uuid, p_action text, p_note text, p_actor uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.student_letter_events(request_id, action, note, actor) values (p_request, p_action, nullif(btrim(coalesce(p_note, '')), ''), p_actor);
$$;
revoke all on function skyline_private.student_letter_event(uuid, text, text, uuid) from public, anon, authenticated;

-- The student's Qualification for a letter: the active one ending last; else the latest one (completed, deferred, suspended) that is not archived.
create or replace function skyline_private.student_letter_enrolment(p_student uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select e.id from public.intake_enrolments e
   -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
   where e.student_id = p_student and e.archived_at is null and e.status <> 'tentative'
   order by e.status = 'active' desc, nullif(public.qualification_course_end_info(e.id)->>'courseEnd', '')::date desc nulls last, e.id
   limit 1;
$$;
revoke all on function skyline_private.student_letter_enrolment(uuid) from public, anon, authenticated;

-- The latest valid Certificate (the course is completed).
create or replace function skyline_private.student_letter_certificate(p_student uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  select c.id from public.course_completions c where c.student_id = p_student and c.kind = 'certificate' and c.revoked_at is null order by c.issued_at desc limit 1;
$$;
revoke all on function skyline_private.student_letter_certificate(uuid) from public, anon, authenticated;

-- What a student can ask for now, with the reason when not.
create or replace function skyline_private.student_letter_choices(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_enr uuid := skyline_private.student_letter_enrolment(p_student); e public.intake_enrolments; v_cert uuid := skyline_private.student_letter_certificate(p_student);
  t text; v jsonb := '[]'::jsonb; v_ok boolean; v_why text;
begin
  select * into e from public.intake_enrolments where id = v_enr;
  foreach t in array array['enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'other'] loop
    v_ok := true; v_why := null;
    if e.id is null then v_ok := false; v_why := 'You need a Qualification with SLIT first.';
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): a completion letter only once the course is completed (an issued, valid Certificate); no configurable value.
    elsif t = 'completion' and v_cert is null then v_ok := false; v_why := 'Available once your course is completed and your Certificate is issued.';
    elsif t in ('enrolment', 'holiday', 'attendance') and e.status not in ('active', 'suspended', 'deferred') then v_ok := false; v_why := 'Only while you are enrolled.';
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    elsif not exists (select 1 from hr.sign_templates s where s.category = skyline_private.student_letter_category(t) and s.status = 'active' and s.deleted_at is null and s.kind = 'text') then
      v_ok := false; v_why := 'Not offered yet. Ask Student Services.';
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): one open request per letter type at a time; no configurable value.
    elsif exists (select 1 from public.student_letter_requests r where r.student_id = p_student and r.type = t and r.status in ('requested', 'approved')) then
      v_ok := false; v_why := 'You already asked for this letter. See its progress below.';
    end if;
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    v := v || jsonb_build_object('type', t, 'label', skyline_private.student_letter_label(t), 'needsApproval', skyline_private.student_letter_needs_approval(t),
      'available', v_ok, 'why', v_why);
  end loop;
  return v;
end $$;
revoke all on function skyline_private.student_letter_choices(uuid) from public, anon, authenticated;

-- A request as the student and staff see it.
create or replace function skyline_private.student_letter_row(r public.student_letter_requests, p_history boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', r.id, 'type', r.type, 'label', skyline_private.student_letter_label(r.type), 'details', r.details, 'status', r.status,
    'needsApproval', skyline_private.student_letter_needs_approval(r.type), 'letterNo', r.letter_no, 'createdAt', r.created_at, 'readyAt', r.ready_at,
    'refusedReason', r.refused_reason, 'cancelledReason', r.cancelled_reason, 'cancelledAt', r.cancelled_at, 'hasFile', r.document_id is not null,
    'studentId', r.student_id, 'staffText', r.staff_text,
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    'studentName', (select s.full_name from public.enrollment_students s where s.id = r.student_id),
    'studentNumber', (select s.student_number from public.enrollment_students s where s.id = r.student_id))
  || case when p_history then jsonb_build_object('history', coalesce((select jsonb_agg(jsonb_build_object('action', ev.action, 'note', ev.note, 'at', ev.at,
        'by', case when ev.actor is null or ev.action = 'emailed' then 'Skyline' when exists (select 1 from public.portal_profiles p where p.auth_user_id = ev.actor) then 'Student'
                   -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
                   else coalesce((select c.name from public.cms_users c where c.auth_user_id = ev.actor limit 1), 'SLIT staff') end) order by ev.at, ev.id)
      from public.student_letter_events ev where ev.request_id = r.id), '[]'::jsonb)) else '{}'::jsonb end;
$$;
revoke all on function skyline_private.student_letter_row(public.student_letter_requests, boolean) from public, anon, authenticated;

-- One email to the student (testing mode holds it, as every email).
create or replace function skyline_private.student_letter_email(p_request uuid, p_kind text, p_actor uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.student_letter_requests; s public.enrollment_students; v_email text; v_first text; v_subject text; v_body text; v_label text;
begin
  select * into r from public.student_letter_requests where id = p_request;
  select * into s from public.enrollment_students where id = r.student_id;
  v_email := nullif(btrim(coalesce(s.email, '')), '');
  if v_email is null then return; end if;
  v_label := skyline_private.student_letter_label(r.type);
  v_first := coalesce(nullif(btrim(s.details->>'given_name'), ''), nullif(split_part(btrim(coalesce(s.full_name, '')), ' ', 1), ''), 'there');
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): one email when a letter is ready and one when a request is refused; never the letter itself; no configurable value.
  if p_kind = 'ready' then
    v_subject := format('Your %s is ready', lower(v_label));
    v_body := format(E'Hi %s,\n\nYour %s is ready. Open Letters in the student portal to download it: %s\n\nKind regards,\nSkyline Institute of Technology', v_first, lower(v_label), public.support_site_origin() || '/agency/letters');
  else
    v_subject := format('About your %s request', lower(v_label));
    v_body := format(E'Hi %s,\n\nWe could not make your %s. Open Letters in the student portal to see why: %s\n\nKind regards,\nSkyline Institute of Technology', v_first, lower(v_label), public.support_site_origin() || '/agency/letters');
  end if;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  insert into public.notification_deliveries (recipient_email, event, template_source, subject, body) values (v_email, 'student_letter_' || p_kind, 'default', left(v_subject, 200), v_body);
  perform skyline_private.student_letter_event(p_request, 'emailed', case p_kind when 'ready' then 'Letter ready' else 'Request refused' end, p_actor);
end $$;
revoke all on function skyline_private.student_letter_email(uuid, text, uuid) from public, anon, authenticated;

-- ================================================================================== 5. the student's side
create or replace function public.student_letters_mine() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id();
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if v_student is null then raise exception 'Student access required.' using errcode = '42501'; end if;
  return jsonb_build_object('choices', skyline_private.student_letter_choices(v_student),
    'requests', coalesce((select jsonb_agg(skyline_private.student_letter_row(r, true) - 'staffText' - 'studentId' order by r.created_at desc)
      from public.student_letter_requests r where r.student_id = v_student), '[]'::jsonb));
end $$;
revoke all on function public.student_letters_mine() from public, anon;
grant execute on function public.student_letters_mine() to authenticated;

create or replace function public.student_letter_request(p_type text, p_details text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_student uuid := public.portal_student_id(); v_choice jsonb; r public.student_letter_requests;
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if v_student is null then raise exception 'Student access required.' using errcode = '42501'; end if;
  -- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): Switch view is read-only for requests; no configurable value.
  if (public.admin_view_current() is not null) then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select c into v_choice from jsonb_array_elements(skyline_private.student_letter_choices(v_student)) c where c->>'type' = p_type;
  if v_choice is null then raise exception 'Choose a letter type.' using errcode = '22023'; end if;
  if not (v_choice->>'available')::boolean then raise exception '%', v_choice->>'why' using errcode = '23514'; end if;
  if p_type = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say what the letter should say.' using errcode = '23514'; end if;
  insert into public.student_letter_requests(student_id, enrolment_id, completion_id, type, details, status)
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  values (v_student, skyline_private.student_letter_enrolment(v_student), case when p_type = 'completion' then skyline_private.student_letter_certificate(v_student) end,
    p_type, nullif(left(btrim(coalesce(p_details, '')), 1000), ''), case when skyline_private.student_letter_needs_approval(p_type) then 'requested' else 'approved' end)
  returning * into r;
  perform skyline_private.student_letter_event(r.id, 'requested', r.details, auth.uid());
  return skyline_private.student_letter_row(r, true) - 'staffText' - 'studentId';
end $$;
revoke all on function public.student_letter_request(text, text) from public, anon;
grant execute on function public.student_letter_request(text, text) to authenticated;

-- ================================================================================== 6. staff
-- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
create or replace function public.student_letters_staff(p_filter text default 'open', p_search text default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(x.j order by x.open desc, x.created_at desc) from (
    select skyline_private.student_letter_row(r, false) j, r.status in ('requested', 'approved') open, r.created_at
      from public.student_letter_requests r join public.enrollment_students s on s.id = r.student_id
     -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
     where (coalesce(p_filter, 'open') = 'all' or (p_filter = 'open' and r.status in ('requested', 'approved')) or r.status = p_filter)
       and (v_q is null or s.full_name ilike '%' || v_q || '%' or s.student_number ilike '%' || v_q || '%' or r.letter_no ilike '%' || v_q || '%')
     -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
     order by r.created_at desc limit 300) x), '[]'::jsonb);
end $$;
revoke all on function public.student_letters_staff(text, text) from public, anon;
grant execute on function public.student_letters_staff(text, text) to authenticated;

create or replace function public.student_letter_staff_open(p_request uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.student_letter_requests;
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  select * into r from public.student_letter_requests where id = p_request;
  if r.id is null then raise exception 'That request no longer exists.' using errcode = 'P0002'; end if;
  return skyline_private.student_letter_row(r, true);
end $$;
revoke all on function public.student_letter_staff_open(uuid) from public, anon;
grant execute on function public.student_letter_staff_open(uuid) to authenticated;

-- Students with an open request (staff Needs attention).
create or replace function public.student_letters_waiting() returns uuid[]
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(public.cms_is_staff(), false) then return '{}'; end if;
  return coalesce((select array_agg(distinct r.student_id) from public.student_letter_requests r where r.status in ('requested', 'approved')), '{}');
end $$;
revoke all on function public.student_letters_waiting() from public, anon;
grant execute on function public.student_letters_waiting() to authenticated;

-- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): staff approve or refuse; a completion letter only an Admin or an RTO Manager; a refusal needs a reason; no configurable value.
create or replace function public.student_letter_decide(p_request uuid, p_approve boolean, p_reason text default null, p_text text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.student_letter_requests;
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  select * into r from public.student_letter_requests where id = p_request for update;
  if r.id is null then raise exception 'That request no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if r.type = 'completion' and not coalesce(public.certificate_copy_writer(), false) then raise exception 'Only an Admin or an RTO Manager can approve a completion letter.' using errcode = '42501'; end if;
  if r.status <> 'requested' and not (r.status = 'approved' and not p_approve) then raise exception 'This request was already answered.' using errcode = '23514'; end if;
  if p_approve then
    if r.type = 'other' and char_length(btrim(coalesce(p_text, ''))) < 5 then raise exception 'Write the letter text first.' using errcode = '23514'; end if;
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    update public.student_letter_requests set status = 'approved', decided_at = now(), decided_by = auth.uid(),
      staff_text = case when r.type = 'other' then left(btrim(p_text), 4000) else staff_text end where id = r.id returning * into r;
    perform skyline_private.student_letter_event(r.id, 'approved', null, auth.uid());
  else
    if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why the letter cannot be made.' using errcode = '23514'; end if;
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    update public.student_letter_requests set status = 'refused', refused_reason = left(btrim(p_reason), 1000), decided_at = now(), decided_by = auth.uid() where id = r.id returning * into r;
    perform skyline_private.student_letter_event(r.id, 'refused', r.refused_reason, auth.uid());
    perform skyline_private.student_letter_email(r.id, 'refused', auth.uid());
  end if;
  return skyline_private.student_letter_row(r, true);
end $$;
revoke all on function public.student_letter_decide(uuid, boolean, text, text) from public, anon;
grant execute on function public.student_letter_decide(uuid, boolean, text, text) to authenticated;

-- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): staff cancel a letter with a reason; it then checks Not valid; no configurable value.
create or replace function public.student_letter_cancel(p_request uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.student_letter_requests;
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why the letter is cancelled.' using errcode = '23514'; end if;
  select * into r from public.student_letter_requests where id = p_request for update;
  if r.id is null then raise exception 'That request no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if r.status in ('cancelled', 'refused') then raise exception 'This request is already closed.' using errcode = '23514'; end if;
  update public.student_letter_requests set status = 'cancelled', cancelled_reason = left(btrim(p_reason), 1000), cancelled_at = now(), cancelled_by = auth.uid() where id = r.id returning * into r;
  perform skyline_private.student_letter_event(r.id, 'cancelled', r.cancelled_reason, auth.uid());
  return skyline_private.student_letter_row(r, true);
end $$;
revoke all on function public.student_letter_cancel(uuid, text) from public, anon;
grant execute on function public.student_letter_cancel(uuid, text) to authenticated;

-- ================================================================================== 7. making the letter (read by certificate-sign with the caller's sign-in)
create or replace function public.student_letter_data(p_request uuid) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare r public.student_letter_requests; s public.enrollment_students; e public.intake_enrolments; k public.cms_courses; c public.course_completions;
  t hr.sign_templates; st public.cms_settings; ct public.cms_certificate_templates; b public.academic_breaks; v jsonb := '{}'::jsonb; v_missing text[] := '{}';
  v_att jsonb; v_counted int; v_attended int; v_end date; x record; v_need text[]; v_tz text := public.institution_tz(); v_addr text;
begin
  select * into r from public.student_letter_requests where id = p_request for update;
  if r.id is null then raise exception 'That request no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): the student makes only their own approved letter; staff make any approved letter; no configurable value.
  if not (coalesce(public.cms_is_staff(), false) or (r.student_id = public.portal_student_id() and not (public.admin_view_current() is not null))) then
    raise exception 'That request no longer exists.' using errcode = 'P0002';
  end if;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if r.status <> 'approved' then raise exception 'This letter cannot be made now.' using errcode = '23514'; end if;
  select * into s from public.enrollment_students where id = r.student_id;
  select * into e from public.intake_enrolments where id = r.enrolment_id;
  select * into k from public.cms_courses where id = e.course_id;
  select * into ct from public.cms_certificate_templates where is_default limit 1;
  select * into st from public.cms_settings g where g.tenant_id is not distinct from s.tenant_id order by g.id limit 1;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if st.id is null then select * into st from public.cms_settings g order by g.id limit 1; end if;
  select * into t from hr.sign_templates where category = skyline_private.student_letter_category(r.type) and deleted_at is null and status = 'active' and kind = 'text'
   order by is_default desc, updated_at desc nulls last limit 1;
  if t.id is null then raise exception 'There is no active template for this letter: add one in Templates.' using errcode = '22023'; end if;

  if r.letter_no is null then
    update public.student_letter_requests set letter_no = format('SL-%s-%s', to_char(now() at time zone v_tz, 'YYYY'), lpad(nextval('public.student_letter_no_seq')::text, 5, '0')),
      check_code = skyline_private.b64url(extensions.gen_random_bytes(18)) where id = r.id returning * into r;
  end if;
  v_end := nullif(public.qualification_course_end_info(e.id)->>'courseEnd', '')::date;
  v_addr := nullif(btrim(concat_ws(', ', nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(s.address_flat, '')), ''), nullif(btrim(coalesce(s.address_street_number, '')), ''), nullif(btrim(coalesce(s.address_street_name, '')), ''))), ''),
    nullif(btrim(concat_ws(' ', nullif(btrim(coalesce(s.details->>'au_suburb', '')), ''), nullif(upper(btrim(coalesce(s.details->>'au_state', ''))), ''), nullif(btrim(coalesce(s.details->>'au_zip', '')), ''))), ''))), '');
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  select * into b from public.academic_breaks ab where ab.end_date >= (now() at time zone v_tz)::date order by ab.start_date limit 1;
  if r.type = 'attendance' then
    v_att := skyline_private.student_attendance(r.student_id);
    v_attended := coalesce((v_att->'counts'->>'present')::int, 0) + coalesce((v_att->'counts'->>'late')::int, 0);
    v_counted := coalesce((v_att->'counts'->>'classes')::int, 0) - coalesce((v_att->'counts'->>'excused')::int, 0);
  end if;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): the values each letter type needs; a missing value stops the letter and is named; no configurable value.
  v_need := array['letter.number', 'letter.date', 'letter.student_name', 'letter.student_id', 'letter.course_code', 'letter.course_name', 'letter.signatory_name']
    || case r.type when 'enrolment' then array['letter.course_start_date', 'letter.course_end_date', 'letter.study_status']
                   when 'holiday' then array['letter.break_name', 'letter.break_start', 'letter.break_end', 'letter.course_end_date']
                   when 'bank_address' then array['letter.address', 'letter.course_start_date', 'letter.course_end_date']
                   -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
                   when 'attendance' then array['letter.attendance_percent', 'letter.attendance_classes']
                   when 'other' then array['letter.request_details'] else array[]::text[] end;
  for x in select * from (values
    ('letter.number', r.letter_no, 'Letter'),
    ('letter.date', to_char(now() at time zone v_tz, 'DD/MM/YYYY'), 'Today'),
    ('letter.student_name', nullif(btrim(s.full_name), ''), 'Student record'),
    ('letter.student_id', nullif(btrim(s.student_number), ''), 'Student record'),
    ('letter.course_code', nullif(btrim(k.code), ''), 'Course'),
    ('letter.course_name', nullif(btrim(k.name), ''), 'Course'),
    ('letter.cricos_code', coalesce(nullif(btrim(k.cricos), ''), 'Not applicable'), 'Course'),
    ('letter.course_start_date', to_char(coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'DD/MM/YYYY'), 'Qualification'),
    ('letter.course_end_date', to_char(v_end, 'DD/MM/YYYY'), 'Qualification'),
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    ('letter.study_status', case e.status when 'active' then 'currently enrolled' when 'suspended' then 'enrolled, with studies suspended'
       when 'deferred' then 'enrolled, with studies deferred' when 'completed' then 'enrolled and has completed the course' end, 'Qualification'),
    ('letter.address', v_addr, 'Student record'),
    ('letter.break_name', nullif(btrim(b.label), ''), 'College breaks'),
    ('letter.break_start', to_char(b.start_date, 'DD/MM/YYYY'), 'College breaks'),
    ('letter.break_end', to_char(b.end_date, 'DD/MM/YYYY'), 'College breaks'),
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    ('letter.attendance_percent', case when v_counted > 0 then round(v_attended * 100.0 / v_counted)::text || '%' end, 'Attendance'),
    ('letter.attendance_classes', case when v_counted > 0 then format('%s of %s', v_attended, v_counted) end, 'Attendance'),
    ('letter.request_details', nullif(btrim(coalesce(r.staff_text, '')), ''), 'Staff'),
    ('letter.signatory_name', nullif(btrim(ct.signer_name), ''), 'Certificate design'),
    ('letter.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''), 'Certificate design')) y(key, val, src) loop
    if x.val is not null then v := v || jsonb_build_object(x.key, jsonb_build_object('value', x.val, 'raw', x.val, 'source', x.src, 'missing', false));
    elsif x.key = any (v_need) then v_missing := v_missing || x.key; end if;
  end loop;
  if r.type = 'completion' then
    select * into c from public.course_completions where id = r.completion_id;
    if c.id is null or c.revoked_at is not null or c.kind <> 'certificate' then raise exception 'A completion letter needs an issued Certificate that is not revoked.' using errcode = '23514'; end if;
    for x in select * from (values
      ('completion.student_name', nullif(btrim(c.student_name), '')), ('completion.student_id', nullif(btrim(s.student_number), '')),
      ('completion.course_code', nullif(btrim(c.course_code), '')), ('completion.course_name', nullif(btrim(c.course_name), '')),
      ('completion.cricos_code', coalesce(nullif(btrim(k.cricos), ''), 'Not applicable')),
      ('completion.course_start_date', to_char(coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'DD/MM/YYYY')),
      ('completion.completion_date', to_char((select max(nullif(u->>'date', '')::date) from jsonb_array_elements(c.units) u), 'DD/MM/YYYY')),
      ('completion.certificate_number', c.certificate_no), ('completion.certificate_issue_date', to_char(c.issued_at at time zone v_tz, 'DD/MM/YYYY')),
      ('completion.letter_date', to_char(now() at time zone v_tz, 'DD/MM/YYYY')),
      ('completion.signatory_name', nullif(btrim(ct.signer_name), '')), ('completion.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''))) y(key, val) loop
      if x.val is not null then v := v || jsonb_build_object(x.key, jsonb_build_object('value', x.val, 'raw', x.val, 'source', 'Certificate', 'missing', false));
      elsif x.key <> 'completion.cricos_code' then v_missing := v_missing || x.key; end if;
    end loop;
  end if;
  v := v || coalesce((select jsonb_object_agg(lv.key, jsonb_build_object('value', public.letter_institute_value(lv.source_ref, btrim(to_jsonb(st) ->> lv.source_ref)), 'raw', btrim(to_jsonb(st) ->> lv.source_ref),
      'source', 'Website settings', 'missing', false))
    from public.letter_variables lv where lv.source_kind = 'institute' and lv.key like 'institute.%' and nullif(btrim(to_jsonb(st) ->> lv.source_ref), '') is not null), '{}'::jsonb);
  return jsonb_build_object('id', r.id, 'missing', to_jsonb(v_missing), 'letterNo', r.letter_no, 'checkCode', r.check_code, 'checkUrl', public.support_site_origin() || '/check-letter/' || r.check_code, 'isTest', coalesce(s.is_test, false),
    'template', jsonb_build_object('id', t.id, 'title', t.title, 'headerHtml', t.header_html, 'headerLaterHtml', t.header_later_html, 'bodyHtml', t.body_html, 'footerHtml', t.footer_html),
    'registry', coalesce((select jsonb_agg(jsonb_build_object('key', lv.key, 'group', lv.grp, 'label', lv.label, 'description', lv.description, 'sourceKind', lv.source_kind, 'source', lv.source_label,
        'format', lv.format, 'inputType', lv.input_type, 'required', lv.required, 'editableSource', lv.editable_source, 'aliases', to_jsonb(lv.aliases), 'sample', lv.sample) order by lv.sort)
      from public.letter_variables lv), '[]'::jsonb),
    'values', v,
    'fileName', left(regexp_replace(format('%s - %s - %s.pdf', skyline_private.student_letter_label(r.type), coalesce(s.student_number, s.full_name), r.letter_no), '[^A-Za-z0-9 ._()-]', '_', 'g'), 200));
end $$;
revoke all on function public.student_letter_data(uuid) from public, anon;
grant execute on function public.student_letter_data(uuid) to authenticated;

-- Stored by certificate-sign (service role) after it checked the caller with student_letter_data and signed the PDF.
create or replace function public.student_letter_store(p_actor uuid, p_request uuid, p_content text, p_sha256 text, p_key uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.student_letter_requests; v bytea; v_doc uuid;
begin
  if p_actor is null then raise exception 'Who makes the letter is missing.' using errcode = '23514'; end if;
  if not exists (select 1 from public.certificate_signing_keys k where k.id = p_key and k.kind = 'document' and k.retired_at is null) then
    raise exception 'The letter must be digitally signed.' using errcode = '23514';
  end if;
  select * into r from public.student_letter_requests where id = p_request for update;
  if r.id is null then raise exception 'That request no longer exists.' using errcode = 'P0002'; end if;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if r.status <> 'approved' or r.letter_no is null then raise exception 'This letter cannot be made now.' using errcode = '23514'; end if;
  begin v := decode(p_content, 'base64'); exception when others then raise exception 'The letter could not be read.' using errcode = '22023'; end;
  if v is null or octet_length(v) < 100 or substring(v from 1 for 5) <> '%PDF-'::bytea then raise exception 'The letter is not a PDF.' using errcode = '22023'; end if;
  if lower(coalesce(p_sha256, '')) <> encode(sha256(v), 'hex') then raise exception 'The letter does not match its SHA-256.' using errcode = '22023'; end if;
  -- Opened from Letters (student_letter_get), not the general document list.
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, source_table, source_id, uploaded_by)
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  values (r.enrolment_id, 'student_letter', left(skyline_private.student_letter_label(r.type) || ': ' || r.letter_no, 200),
    left(regexp_replace(format('%s - %s.pdf', skyline_private.student_letter_label(r.type), r.letter_no), '[^A-Za-z0-9 ._()-]', '_', 'g'), 200),
    'application/pdf', octet_length(v), encode(sha256(v), 'hex'), v, false, 'student_letter_requests', r.id, p_actor)
  returning id into v_doc;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  update public.student_letter_requests set status = 'ready', document_id = v_doc, ready_at = now() where id = r.id returning * into r;
  perform skyline_private.student_letter_event(r.id, 'made', r.letter_no, p_actor);
  perform skyline_private.student_letter_email(r.id, 'ready', p_actor);
  return jsonb_build_object('stored', true, 'letterNo', r.letter_no, 'documentId', v_doc);
end $$;
revoke all on function public.student_letter_store(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.student_letter_store(uuid, uuid, text, text, uuid) to service_role;

-- Opening a letter: its own student while it is not cancelled, or staff.
create or replace function public.student_letter_get(p_request uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.student_letter_requests; d public.intake_enrolment_documents;
begin
  select * into r from public.student_letter_requests where id = p_request;
  -- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): a student opens only their own letter, and not once it is cancelled; staff open any; no configurable value.
  if r.id is null or r.document_id is null or not coalesce(public.cms_is_staff() or (r.student_id = public.portal_student_id() and r.status = 'ready'), false) then
    raise exception 'Letter not found' using errcode = 'P0002';
  end if;
  select * into d from public.intake_enrolment_documents where id = r.document_id;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  return jsonb_build_object('fileName', coalesce(d.file_name, d.title), 'content', encode(d.content, 'base64'), 'cancelled', r.status = 'cancelled');
end $$;
revoke all on function public.student_letter_get(uuid) from public, anon;
grant execute on function public.student_letter_get(uuid) to authenticated;

-- ================================================================================== 8. public check (no sign-in)
-- rule-policy: security student-letters 2026-12-23 owner (STUDENT-LETTERS): the public letter check shows only valid / not valid, letter type, date issued and student name; no configurable value.
create or replace function public.student_letter_check(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_code text := btrim(coalesce(p_code, '')); r public.student_letter_requests;
begin
  if v_code !~ '^[A-Za-z0-9_-]{24}$' then return jsonb_build_object('valid', false); end if;
  select * into r from public.student_letter_requests where check_code = v_code;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  if r.id is null or r.status <> 'ready' then return jsonb_build_object('valid', false); end if;
  return jsonb_build_object('valid', true, 'type', skyline_private.student_letter_label(r.type),
    'issued', to_char(r.ready_at at time zone public.institution_tz(), 'YYYY-MM-DD'),
    -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
    'name', (select s.full_name from public.enrollment_students s where s.id = r.student_id));
end $$;
revoke all on function public.student_letter_check(text) from public;
grant execute on function public.student_letter_check(text) to anon, authenticated;

-- ================================================================================== 9. default templates (staff edit them in Templates)
do $tpl$
declare v_admin uuid; v_header text; v_header_later text; v_footer text; t hr.sign_templates; x record;
  p text := '<p style="margin-bottom:11pt"><span style="font-size:10pt">'; q text := '</span></p>'; v_sign text;
begin
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
  select c.auth_user_id into v_admin from public.cms_users c where c.role = 'Admin' and c.status = 'Active' and c.auth_user_id is not null order by c.created_at, c.id limit 1;
  if v_admin is null then select created_by into v_admin from hr.sign_templates where deleted_at is null order by created_at limit 1; end if;
  if v_admin is null then raise notice 'No admin: the student letter templates were not installed'; return; end if;
  select nullif(o.header_html, ''), nullif(o.header_later_html, ''), nullif(o.footer_html, '') into v_header, v_header_later, v_footer from hr.sign_templates o
   -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): letter request steps, words and display; no configurable value.
   where o.category = 'completion_letter' and o.status = 'active' and o.deleted_at is null order by o.is_default desc, o.updated_at desc nulls last limit 1;
  v_sign := '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p>'
    || '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt"><strong>{{letter.signatory_name}}</strong></span></p>'
    || p || '{{letter.signatory_title}}<br>Skyline Institute of Technology (SLIT)' || q;
  -- rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): default wording of each letter; staff change it in Templates; no configurable value.
  for x in select * from (values
    ('enrolment_letter', 'SLIT Enrolment Letter', 'ENROLMENT LETTER',
      'This letter confirms that {{letter.student_name}} (Student ID {{letter.student_id}}) is {{letter.study_status}} in {{letter.course_code}} {{letter.course_name}} at Skyline Institute of Technology. The course started on {{letter.course_start_date}} and is due to end on {{letter.course_end_date}}.'),
    ('attendance_letter', 'SLIT Attendance Letter', 'ATTENDANCE LETTER',
      'This letter confirms that {{letter.student_name}} (Student ID {{letter.student_id}}), enrolled in {{letter.course_code}} {{letter.course_name}}, has attended {{letter.attendance_classes}} scheduled classes ({{letter.attendance_percent}}) to the date of this letter.'),
    ('holiday_letter', 'SLIT Holiday / Term Break Letter', 'HOLIDAY / TERM BREAK LETTER',
      'This letter confirms that {{letter.student_name}} (Student ID {{letter.student_id}}) is enrolled in {{letter.course_code}} {{letter.course_name}} at Skyline Institute of Technology. The college''s {{letter.break_name}} runs from {{letter.break_start}} to {{letter.break_end}}; classes resume after it. The course is due to end on {{letter.course_end_date}}.'),
    ('bank_address_letter', 'SLIT Bank / Address Letter', 'CONFIRMATION OF ENROLMENT AND ADDRESS',
      'This letter confirms that {{letter.student_name}} (Student ID {{letter.student_id}}) is enrolled in {{letter.course_code}} {{letter.course_name}} at Skyline Institute of Technology from {{letter.course_start_date}} to {{letter.course_end_date}}. The residential address in our records is {{letter.address}}.'),
    ('other_letter', 'SLIT Student Letter', 'TO WHOM IT MAY CONCERN',
      '{{letter.request_details}}')) y(cat, name, title, body) loop
    if exists (select 1 from hr.sign_templates s where s.category = x.cat and s.deleted_at is null) then continue; end if;
    insert into hr.sign_templates(name, title, body, body_html, created_by, kind, audience, category, status, version, is_default, use_letterhead, header_html, header_later_html, footer_html)
    values (x.name, x.title, x.title,
      '<p style="text-align:center;margin-bottom:12pt"><strong><u><span style="font-size:12pt">' || x.title || '</span></u></strong></p>'
        || p || 'Date: {{letter.date}}<br>Letter no. {{letter.number}}' || q || p || '<strong>To Whom It May Concern,</strong>' || q || p || x.body || q
        || p || 'CRICOS course code: {{letter.cricos_code}}' || q || v_sign,
      v_admin, 'text', 'student', x.cat, 'active', 1, true, true, coalesce(v_header, public.letter_standard_header()), v_header_later, v_footer)
    returning * into t;
    insert into hr.sign_template_versions(template_id, version, snapshot, created_by) select t.id, 1, to_jsonb(z), v_admin from hr.sign_templates z where z.id = t.id;
  end loop;
end $tpl$;
