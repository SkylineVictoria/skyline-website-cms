-- STUDENT-LETTERS-MORE (owner 2026-12-23: "allow student to request these letters also and make system print it": Letter of Confirmation,
-- Completion Letter, Transcript of Competency Record, Leave / Suspension Letter, Other):
--   * The enrolment letter is shown as "Letter of Confirmation (enrolment)" (same letter, same template).
--   * New: "Transcript of Competency Record" (type transcript): made at once from the Qualification's results: every unit achieved
--     (Competent, recognition of prior learning, credit transfer) with its code and name, and "n of m units".
--   * New: "Leave / suspension letter" (type leave): the student says the dates and the reason; staff check it and write what the letter
--     confirms when they approve (like an "Other" letter).
--   * Both get a default template (Templates › Students & Admissions; staff may change them) signed like the other student letters.
--   * The completion letter is signed too (LETTER-SIGNATURE).
--   * No AVETMISS data changes (results are only read).
-- rules-register: STUDENT-LETTERS-MORE
begin;

alter table hr.sign_templates drop constraint if exists sign_templates_category_check;
-- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): one template category per letter type; every other category is unchanged; no configurable value.
alter table hr.sign_templates add constraint sign_templates_category_check check (category = any (array['enrolment_agreement', 'consent_form', 'fee_agreement',
  'employment_contract', 'offer_letter', 'hr_declaration', 'agency_agreement', 'commission_agreement', 'other', 'offer_email', 'document_request', 'document_reupload',
  'welcome_login', 'rejection', 'student_offer_letter', 'individual_agent_agreement', 'application_form', 'scholarship_letter', 'completion_letter',
  'enrolment_letter', 'attendance_letter', 'holiday_letter', 'bank_address_letter', 'other_letter', 'transcript_letter', 'leave_letter']));

alter table public.student_letter_requests drop constraint if exists student_letter_type;
-- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters a student can ask for; no configurable value.
alter table public.student_letter_requests add constraint student_letter_type check (type in ('enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'other', 'transcript', 'leave'));
-- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): a leave letter request says the dates and the reason; no configurable value.
alter table public.student_letter_requests add constraint student_letter_leave_details check (type <> 'leave' or char_length(btrim(coalesce(details, ''))) >= 5) not valid;

create or replace function skyline_private.student_letter_label(p_type text) returns text language sql immutable as $$
  -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the names of the letters; no configurable value.
  select case p_type when 'enrolment' then 'Letter of Confirmation (enrolment)' when 'attendance' then 'Attendance letter' when 'completion' then 'Completion letter'
    when 'holiday' then 'Holiday / term break letter' when 'bank_address' then 'Bank or address letter' when 'transcript' then 'Transcript of Competency Record'
    when 'leave' then 'Leave / suspension letter' when 'other' then 'Other letter' end;
$$;
-- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): attendance, completion, leave and other letters need staff approval; the others are made at once; no configurable value.
create or replace function skyline_private.student_letter_needs_approval(p_type text) returns boolean language sql immutable as $$
  select p_type in ('attendance', 'completion', 'other', 'leave');
$$;
revoke all on function skyline_private.student_letter_label(text), skyline_private.student_letter_needs_approval(text) from public, anon, authenticated;

-- Patches to the live definitions (each anchor must be found).
create or replace function pg_temp.letters_patch(p_fn text, p_old text, p_new text) returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn::regprocedure); v_new text;
begin
  v_new := replace(v_def, p_old, p_new);
  if v_new = v_def then raise exception '%: anchor not found: %', p_fn, left(p_old, 80); end if;
  execute v_new;
end $$;

-- the choices: the two new letters, in the order of the form; a leave letter only while enrolled; a transcript once a unit is achieved
select pg_temp.letters_patch('skyline_private.student_letter_choices(uuid)',
  $a$array['enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'other']$a$,
  $b$array['enrolment', 'completion', 'transcript', 'leave', 'attendance', 'holiday', 'bank_address', 'other']$b$);
select pg_temp.letters_patch('skyline_private.student_letter_choices(uuid)',
  -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
  $a$elsif t in ('enrolment', 'holiday', 'attendance') and e.status not in ('active', 'suspended', 'deferred') then v_ok := false; v_why := 'Only while you are enrolled.';$a$,
  -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
  $b$elsif t in ('enrolment', 'holiday', 'attendance', 'leave') and e.status not in ('active', 'suspended', 'deferred') then v_ok := false; v_why := 'Only while you are enrolled.';
    -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
    elsif t = 'transcript' and not exists (select 1 from public.student_units su where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised')
        and su.outcome_code in ('20', '51', '60')) then v_ok := false; v_why := 'Available once you have achieved a unit.';$b$);

-- the student's request: a leave letter says the dates and the reason
select pg_temp.letters_patch('public.student_letter_request(text, text)',
  $a$if p_type = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say what the letter should say.' using errcode = '23514'; end if$a$,
  $b$if p_type = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say what the letter should say.' using errcode = '23514'; end if;
  if p_type = 'leave' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say the dates of your leave and the reason.' using errcode = '23514'; end if$b$);

-- staff approve a leave letter with the text it confirms (like an "Other" letter); staff making one write it too
select pg_temp.letters_patch('public.student_letter_decide(uuid, boolean, text, text)',
  $a$if r.type = 'other' and char_length(btrim(coalesce(p_text, ''))) < 5$a$, $b$if r.type in ('other', 'leave') and char_length(btrim(coalesce(p_text, ''))) < 5$b$);
select pg_temp.letters_patch('public.student_letter_decide(uuid, boolean, text, text)',
  $a$staff_text = case when r.type = 'other' then$a$, $b$staff_text = case when r.type in ('other', 'leave') then$b$);
select pg_temp.letters_patch('public.student_letter_staff_new(uuid, text, text, text)',
  $a$if p_type = 'other' and char_length(btrim(coalesce(p_text, ''))) < 5$a$, $b$if p_type in ('other', 'leave') and char_length(btrim(coalesce(p_text, ''))) < 5$b$);
select pg_temp.letters_patch('public.student_letter_staff_new(uuid, text, text, text)',
  $a$case when p_type = 'other' then left(btrim(p_text), 4000) end$a$, $b$case when p_type in ('other', 'leave') then left(btrim(p_text), 4000) end$b$);

-- the letter's values: what each new letter needs, and the transcript's units
select pg_temp.letters_patch('public.student_letter_data(uuid)',
  $a$when 'other' then array['letter.request_details'] else array[]::text[] end;$a$,
  $b$when 'other' then array['letter.request_details'] when 'leave' then array['letter.request_details']
                   when 'transcript' then array['letter.units_record', 'letter.units_summary'] else array[]::text[] end;$b$);
select pg_temp.letters_patch('public.student_letter_data(uuid)',
  $a$'Certificate design')) y(key, val, src) loop$a$,
  $b$'Certificate design'),
    -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): a transcript lists every unit achieved (competent, recognition of prior learning, credit transfer); no configurable value.
    ('letter.units_record', case when r.type = 'transcript' then (select string_agg(format('%s %s: %s', u.code, u.name,
        case su.outcome_code when '51' then 'Recognition of prior learning' when '60' then 'Credit transfer' else 'Competent' end), E'\n' order by u.code)
       from public.student_units su join public.cms_course_units u on u.id = su.unit_id
      -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
      where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised') and su.outcome_code in ('20', '51', '60')) end, 'Results'),
    ('letter.units_summary', case when r.type = 'transcript' then format('%s of %s units',
        -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
        (select count(*) from public.student_units su where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised') and su.outcome_code in ('20', '51', '60')),
        (select count(*) from public.cms_course_units u where u.course_id = e.course_id)) end, 'Results')) y(key, val, src) loop$b$);

insert into public.letter_variables (key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort)
values
  ('letter.units_record', 'Student letter', 'Units achieved', 'Each unit achieved in the Qualification, one per line (code, name, result)', 'computed', '', 'Results', 'multiline', 'text', true, false, '{}',
    -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
    'CPCCWHS2001 Apply WHS requirements: Competent', 9121),
  ('letter.units_summary', 'Student letter', 'Units achieved (count)', 'Units achieved of the units in the course', 'computed', '', 'Results', 'text', 'text', true, false, '{}', '12 of 30 units', 9122)
on conflict (key) do nothing;

-- the default templates of the two new letters, with the header and footer of the enrolment letter (staff change them in Templates)
do $tpl$
declare v_admin uuid; src hr.sign_templates; t hr.sign_templates; x record;
  p text := '<p style="margin-bottom:11pt"><span style="font-size:10pt">'; q text := '</span></p>'; v_sign text;
begin
  -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the new letters copy the enrolment letter's header and footer; no configurable value.
  select * into src from hr.sign_templates where category = 'enrolment_letter' and deleted_at is null and status = 'active' order by is_default desc, updated_at desc nulls last limit 1;
  v_admin := coalesce(src.created_by, (select c.auth_user_id from public.cms_users c where c.role = 'Admin' and c.status = 'Active' and c.auth_user_id is not null order by c.created_at limit 1));
  if v_admin is null then raise notice 'No admin: the new letter templates were not installed'; return; end if;
  v_sign := '<p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p>'
    || '<p style="margin-bottom:0pt">{{letter.signatory_signature|h36}}</p><p style="margin-bottom:0pt"><span style="font-size:10pt"><strong>{{letter.signatory_name}}</strong></span></p>'
    || p || '{{letter.signatory_title}}<br>Skyline Institute of Technology (SLIT)' || q;
  -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): default wording of each new letter; staff change it in Templates; no configurable value.
  for x in select * from (values
    ('transcript_letter', 'SLIT Transcript of Competency Record', 'TRANSCRIPT OF COMPETENCY RECORD',
      p || 'This record confirms the units of competency achieved by {{letter.student_name}} (Student ID {{letter.student_id}}) in {{letter.course_code}} {{letter.course_name}} at Skyline Institute of Technology, as at {{letter.date}}: {{letter.units_summary}}.' || q
      || p || '{{letter.units_record}}' || q
      || p || 'This record is not a Statement of Attainment or a Testamur. Units are listed with their result: Competent, Recognition of prior learning or Credit transfer.' || q),
    ('leave_letter', 'SLIT Leave / Suspension Letter', 'LEAVE / SUSPENSION OF STUDIES',
      -- rule-policy: technical student-letters-more 2026-12-23 owner (STUDENT-LETTERS-MORE): the letters students ask for, their wording and display; no configurable value.
      p || 'This letter confirms that {{letter.student_name}} (Student ID {{letter.student_id}}), enrolled in {{letter.course_code}} {{letter.course_name}} at Skyline Institute of Technology:' || q
      || p || '{{letter.request_details}}' || q
      || p || 'CRICOS course code: {{letter.cricos_code}}' || q)) y(cat, name, title, body) loop
    if exists (select 1 from hr.sign_templates s where s.category = x.cat and s.deleted_at is null) then continue; end if;
    insert into hr.sign_templates(name, title, body, body_html, created_by, kind, audience, category, status, version, is_default, use_letterhead, header_html, header_later_html, footer_html)
    values (x.name, x.title, x.title,
      '<p style="text-align:center;margin-bottom:12pt"><strong><u><span style="font-size:12pt">' || x.title || '</span></u></strong></p>'
        || p || 'Date: {{letter.date}}<br>Letter no. {{letter.number}}' || q || p || '<strong>To Whom It May Concern,</strong>' || q || x.body || v_sign,
      v_admin, 'text', 'student', x.cat, 'active', 1, true, true, coalesce(src.header_html, public.letter_standard_header()), src.header_later_html, src.footer_html)
    returning * into t;
    insert into hr.sign_template_versions(template_id, version, snapshot, created_by) select t.id, 1, to_jsonb(z), v_admin from hr.sign_templates z where z.id = t.id;
  end loop;
end $tpl$;

-- LETTER-SIGNATURE for the completion letter too (owner 2026-12-23: "i still dont see sign on all letters"): its own field
-- completion.signatory_signature (both sources that fill completion letters) and the default template's blank line under "Yours sincerely,".
insert into public.letter_variables (key, grp, label, description, source_kind, source_ref, source_label, format, input_type, required, editable_source, aliases, sample, sort)
-- rule-policy: technical letters-calm 2026-12-23 owner (LETTERS-CALM): the student letters list, its states and display; no configurable value.
values ('completion.signatory_signature', 'Completion', 'Signatory signature', 'The signature picture from the default certificate design (|h36 for 36 pt high)', 'record',
  'cms_certificate_templates.signature_image', 'Certificate design', 'image', 'text', false, false, '{}', '', 9220)
on conflict (key) do nothing;
select pg_temp.letters_patch('public.completion_letter_data(uuid, jsonb)',
  $a$('completion.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''), 'Certificate design')) x(key, val, src) loop$a$,
  $b$('completion.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''), 'Certificate design'),
    ('completion.signatory_signature', case when ct.signature_image ~ '^(data:image/(png|jpeg);base64,|https://)' then ct.signature_image end, 'Certificate design')) x(key, val, src) loop$b$);
select pg_temp.letters_patch('public.student_letter_data(uuid)',
  $a$('completion.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), ''))) y(key, val) loop$a$,
  $b$('completion.signatory_title', coalesce(nullif(btrim(ct.signer_title), ''), '')),
      ('completion.signatory_signature', case when ct.signature_image ~ '^(data:image/(png|jpeg);base64,|https://)' then ct.signature_image end)) y(key, val) loop$b$);
update hr.sign_templates
   set body_html = replace(body_html,
     '<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>',
     '<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p><p style="margin-bottom:0pt">{{completion.signatory_signature|h36}}</p>'),
       updated_at = now()
 where deleted_at is null and category = 'completion_letter' and body_html not like '%completion.signatory_signature%'
   and position('<p style="margin-bottom:0pt"><span style="font-size:10pt">Yours sincerely,</span></p><p style="margin-bottom:0pt"><span style="font-size:10pt">&nbsp;</span></p>' in body_html) > 0;

commit;
