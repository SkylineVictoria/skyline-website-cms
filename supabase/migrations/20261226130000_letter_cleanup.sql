-- LETTER-CLEANUP (owner 2026-12-24): any earlier version of a document can be brought back; old applications print the form of their time.
-- 1. An application without a recorded form version prints the version that was in use when it was started. The signed ones without a record
--    get that version recorded (public.application_form_used, version 0 = signed before submissions were recorded); nothing else of them changes.
-- 2. Restore is refused only when a protected detail is missing (hr.document_restore_reason): the person, what the document is about, and on
--    signed documents the signers, signature fields and payment. Saving in the editor keeps its own rule.
-- 3. A document always keeps its earlier version: when a new one is saved and the one before was never stored, it is stored first. The two
--    letters whose first version was never stored get it back, with the wording, header and footer they were created with.
-- 4. A change of letterhead details only (institute, page number) is a minor version.
-- 5. The scholarship letter on the shared letterhead has no "Student Initial": the student does not sign it.
-- No AVETMISS value is read or written. rules-register: LETTER-CLEANUP
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function skyline_private.application_form_parts(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t hr.sign_templates; v_pin jsonb; v_version integer; v_snap jsonb; v_started timestamptz; u public.application_form_used;
begin
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  select a.data->'form', a.created_at into v_pin, v_started from public.enrollment_applications a where a.id = p_application;
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  select * into t from hr.sign_templates x where x.category = 'application_form' and x.is_default and x.status = 'active' and x.deleted_at is null limit 1;
  if v_pin is not null then
    v_version := (v_pin->>'version')::integer;
    if t.id is distinct from (v_pin->>'template')::uuid then select * into t from hr.sign_templates where id = (v_pin->>'template')::uuid; end if;
  else
    -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
    select * into u from public.application_form_used x where x.application_id = p_application and x.template_version is not null and exists (select 1 from hr.sign_templates y where y.id = x.template_id) order by x.version desc limit 1;
    if found then
      v_version := u.template_version;
      if t.id is distinct from u.template_id then select * into t from hr.sign_templates where id = u.template_id; end if;
    else
      -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): no recorded version = the version in use when the application was started; no configurable value.
      v_version := coalesce((select max(v.version) from hr.sign_template_versions v where v.template_id = t.id and v.created_at <= v_started),
        (select min(v.version) from hr.sign_template_versions v where v.template_id = t.id));
    end if;
  end if;
  if t.id is null then return null; end if;
  if v_version is not null and v_version <> t.version then
    select v.snapshot into v_snap from hr.sign_template_versions v where v.template_id = t.id and v.version = v_version;
  end if;
  return jsonb_build_object('id', t.id, 'version', case when v_snap is null then t.version else v_version end, 'name', t.name, 'title', coalesce(v_snap->>'title', t.title),
    'header_html', case when v_snap is null or t.use_letterhead then t.header_html else v_snap->>'header_html' end,
    'header_later_html', case when v_snap is null or t.use_letterhead then t.header_later_html else v_snap->>'header_later_html' end,
    'body_html', coalesce(v_snap->>'body_html', t.body_html, ''),
    'footer_html', case when v_snap is null or t.use_letterhead then t.footer_html else v_snap->>'footer_html' end);
end $$;
revoke all on function skyline_private.application_form_parts(uuid) from public, anon, authenticated;

insert into public.application_form_used(application_id, version, template_id, template_version, template_name, title, header_html, header_later_html, body_html, footer_html)
select a.id, 0, (p->>'id')::uuid, (p->>'version')::integer, p->>'name', p->>'title', p->>'header_html', p->>'header_later_html', p->>'body_html', p->>'footer_html'
  from public.enrollment_applications a cross join lateral (select skyline_private.application_form_parts(a.id) p) x
 -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
 where a.data->'form' is null and skyline_private.application_is_signed(a.id, a.status) and coalesce(p->>'body_html', '') <> ''
   and not exists (select 1 from public.application_form_used u where u.application_id = a.id)
on conflict do nothing;

/* Why a version without this detail cannot be brought back; '' = it can. */
create or replace function hr.document_restore_reason(p_kind text, p_category text, p_need text) returns text language sql immutable set search_path = '' as $$
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): what an earlier version must have to be brought back; no configurable value.
  select case
    when p_need = 'taking a payment' then 'the payment needs it'
    when p_need like 'a % field for %' then 'it is signed there'
    when p_need like 'signer role %' then case when p_kind = 'pdf' or (p_kind = 'text' and p_category <> 'application_form' and (p_category in ('offer_letter', 'student_offer_letter') or right(p_category, 7) <> '_letter')) then 'it is signed there' else '' end
    when p_need in ('{{application.answers}}', '{{application.declarations}}', '{{application.signatures}}') then 'the student''s answers and signature print there'
    when p_need in ('{{student.full_name}}', '{{letter.student_name}}', '{{completion.student_name}}', '{{employee_full_name}}', '{{agency.name}}', '{{full_name}}') then 'it names the person'
    when p_need in ('{{document_link}}', '{{signing_link}}', '{{login_url}}', '{{rejected_documents}}') then 'the person needs it to go on'
    -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
    when p_category = 'student_offer_letter' and p_need in ('{{#each courses}}', '{{course.code_and_name}}', '{{course.start_date}}', '{{course.end_date}}', '{{fees.total}}', '{{fees.tuition}}', '{{fees.deposit}}') then 'the written agreement must state it'
    when p_category = 'offer_letter' and p_need in ('{{job_title}}', '{{pay_rate}}', '{{start_date}}') then 'the contract must state it'
    -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
    when p_need in ('{{scholarship.amount}}', '{{letter.attendance_percent}}', '{{letter.address}}', '{{letter.break_start}}', '{{letter.break_end}}', '{{letter.request_details}}', '{{letter.units_record}}', '{{completion.completion_date}}', '{{extension.until}}')
      then 'the letter is about it'
    else '' end $$;
revoke all on function hr.document_restore_reason(text, text, text) from public, anon, authenticated;

create or replace function hr.sign_templates_keep_needs() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_missing text[]; v_restore boolean := coalesce(current_setting('skyline.document_restore', true), '') = new.id::text;
begin
  if not (hr.sign_template_in_use(old) and hr.sign_template_in_use(new)) then return new; end if;
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): a new version may leave a detail out unless something needs it; no configurable value.
  select coalesce(array_agg(x.need || ' (' || x.why || ')' order by x.need), '{}') into v_missing from (
    select n as need, case when v_restore then hr.document_restore_reason(new.kind, new.category, n) else hr.document_detail_reason(n) end as why from unnest(hr.sign_template_needs(old)) n
      where not (n = any (hr.sign_template_needs(new)))) x where x.why <> '';
  if cardinality(v_missing) > 0 then
    if v_restore then
      raise exception 'This version cannot be brought back: it has no %. Skyline needs %. Nothing was changed.', array_to_string(v_missing, ', '), case when cardinality(v_missing) = 1 then 'it' else 'them' end using errcode = '23514';
    end if;
    raise exception 'This document is in use: the new version leaves out %. Add % back, or duplicate the document and change the copy.',
      array_to_string(v_missing, ', '), case when cardinality(v_missing) = 1 then 'it' else 'them' end using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function hr.sign_templates_keep_needs() from public, anon, authenticated;

/* A new version never loses the one before it. */
create or replace function hr.sign_templates_keep_version() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.version is distinct from old.version then
    insert into hr.sign_template_versions(template_id, version, snapshot, created_by, created_at)
    select old.id, old.version, to_jsonb(old), old.created_by, coalesce(old.updated_at, old.created_at, now())
     where not exists (select 1 from hr.sign_template_versions v where v.template_id = old.id and v.version = old.version);
  end if;
  return null;
end $$;
revoke all on function hr.sign_templates_keep_version() from public, anon, authenticated;
drop trigger if exists sign_templates_keep_version on hr.sign_templates;
create trigger sign_templates_keep_version after update of version on hr.sign_templates for each row execute function hr.sign_templates_keep_version();

do $$
declare v text; n text;
begin
  v := replace(pg_get_functiondef('public.signing_admin(text,uuid,jsonb)'::regprocedure), chr(13), '');
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  n := replace(v, ' v_out := hr.signing_admin_core(p_action, p_id, p_data);', ' if p_action = ''template_restore'' then
  perform set_config(''skyline.document_restore'', p_id::text, true);
  select * into s from hr.sign_templates where id = p_id;
 end if;
 v_out := hr.signing_admin_core(p_action, p_id, p_data);');
  if n = v then raise exception 'anchor: core'; end if; v := n;
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  n := replace(v, 'payment_timing = coalesce(v_snapshot->>''payment_timing'', ''before_sign'')' || chr(10) || '  where id = p_id returning * into t;', 'payment_timing = coalesce(v_snapshot->>''payment_timing'', ''before_sign'')' || chr(10) || '  where id = p_id returning * into t;
  perform set_config(''skyline.document_restore'', '''', true);
  -- a version with a detail Skyline cannot fill would be archived by the letter guard: say so instead
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  if s.status = ''active'' and t.status <> ''active'' then
   raise exception ''This version cannot be brought back: Skyline cannot fill %. Nothing was changed.'', array_to_string(public.letter_template_unmapped(concat_ws('' '', t.title, t.header_html, t.body_html, t.footer_html)), '', '') using errcode = ''23514'';
  end if;');
  if n = v then raise exception 'anchor: restore'; end if; execute n;

  -- a letterhead detail (institute, page number) never makes a major version
  v := replace(pg_get_functiondef('hr.sign_template_version_label()'::regprocedure), chr(13), '');
  n := replace(v, 'if hr.sign_template_details(new) = hr.sign_template_details(old) then', 'if array(select d from unnest(hr.sign_template_details(new)) d where d !~* ''^[{\[ ]*(institute[.]|page[.]|page number|total pages)'' order by d)
      = array(select d from unnest(hr.sign_template_details(old)) d where d !~* ''^[{\[ ]*(institute[.]|page[.]|page number|total pages)'' order by d) then');
  if n = v then raise exception 'anchor: label'; end if; execute n;

  v := replace(pg_get_functiondef('hr.letterhead_fill(hr.sign_templates)'::regprocedure), chr(13), '');
  n := replace(v, 't.footer_html := replace(replace(h->>''loo_footer'', ''{{document.title}}'', v_title), ''{{document.version}}'', v_ver);', 't.footer_html := replace(replace(h->>''loo_footer'', ''{{document.title}}'', v_title), ''{{document.version}}'', v_ver);
    -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): only a document the student signs has the initials blank; no configurable value.
    if t.category = ''scholarship_letter'' then t.footer_html := regexp_replace(t.footer_html, ''\s*[|·]\s*Student Initial\s*_*'', '''', ''g''); end if;');
  if n = v then raise exception 'anchor: letterhead'; end if; execute n;
end $$;

-- The first version of the two letters that were created without one.
insert into hr.sign_template_versions(template_id, version, snapshot, created_by, created_at)
select t.id, 1, to_jsonb(t) || jsonb_build_object('version', 1, 'version_major', 1, 'version_minor', 0, 'bracket_variables', false, 'updated_at', t.created_at, 'body', w.plain, 'body_html', w.html, 'footer_html', w.footer,
    -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
    'header_html', (select v.snapshot->>'header_html' from hr.sign_template_versions v join hr.sign_templates o on o.id = v.template_id where o.category = 'student_offer_letter' and o.is_default and o.deleted_at is null and v.created_at <= t.created_at order by v.version desc limit 1)),
  t.created_by, t.created_at
from hr.sign_templates t join (values
 ('Agreement extension letter', 'agency_agreement', 'The CEO''s temporary extension of an agency''s Education Agent Agreement while its renewal is completed.',
  '<p>{{letter.date}}</p>'
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  || '<p>{{agency.name}}<br>Attention: {{agency.admin_name}}<br>{{agency.admin_email}}</p>'
  || '<p><strong>Temporary extension of your Education Agent Agreement (version {{agreement.version}})</strong></p>'
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  || '<p>Dear {{agency.admin_name}},</p>'
  || '<p>Your Education Agent Agreement with Skyline Institute of Technology (version {{agreement.version}}, from {{agreement.start_date}}) ends on {{agreement.end_date}}. While its renewal is completed, SLIT extends the agreement on its existing terms until <strong>{{extension.until}}</strong>.</p>'
  || '<p>Reason: {{extension.reason}}</p>'
  || '<p>All other terms of the agreement are unchanged. The extension ends on {{extension.until}} or when the renewed agreement starts, whichever is earlier. Please sign this letter to acknowledge it.</p>'
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  || '<p>Approved by {{extension.approved_by}} (Chief Executive Officer) on {{letter.date}}.</p>'
  || '<p>Yours sincerely,</p><p>Skyline Institute of Technology</p>', '<p>AGREEMENT EXTENSION LETTER · Page {{page.number}} of {{page.total}}</p>'),
 -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
 ('Scholarship letter', 'scholarship_letter', 'Scholarship letter: the student''s scholarship, the new total payable and the revised payment schedule.',
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  '<p>{{scholarship.approved_on}}</p>'
  || '<p>{{student.full_name}}<br>Student number: {{scholarship.student_number}}<br>{{student.email}}</p>'
  || '<p><strong>Scholarship: {{scholarship.name}} ({{scholarship.type}})</strong></p>'
  || '<p>Dear {{student.given_name}},</p>'
  || '<p>We are pleased to confirm that you have been awarded the {{scholarship.name}} of {{scholarship.amount_text}} for {{course.code_and_name}} (CoE: {{scholarship.coe_number}}). It is taken off your tuition fees for this course.</p>'
  || '<p>Tuition before the scholarship: {{scholarship.course_fee}}<br>Scholarship ({{scholarship.name}}): -{{scholarship.amount}}<br><strong>Total tuition payable: {{scholarship.new_total}}</strong></p>'
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  || '<p><strong>Your revised payment schedule</strong></p><p>{{scholarship.schedule}}</p>'
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  || '<p>Instalments you have already paid are not changed. Where an instalment had already been invoiced, a credit note reduces it. You can see your plan, invoices and credit notes in Fees &amp; payments.</p>'
  -- rule-policy: technical letter-cleanup 2026-12-24 owner (LETTER-CLEANUP): bringing back an earlier version, and the form an old application prints; no configurable value.
  || '<p>Approved by {{scholarship.approved_by}} on {{scholarship.approved_on}}.</p>'
  || '<p>Yours sincerely,</p><p>{{institute.name}}</p>', '<p>SCHOLARSHIP LETTER · Version 1.0 · Page {{page.number}} of {{page.total}}</p>')) w(name, category, plain, html, footer) on w.name = t.name and w.category = t.category
where t.version > 1 and t.deleted_at is null and t.created_by = '00000000-0000-0000-0000-000000000000' and not exists (select 1 from hr.sign_template_versions v where v.template_id = t.id and v.version = 1);
notify pgrst, 'reload schema';
commit;
