-- DOCUMENT-STUDIO stage 2 (owner 2026-12-25: "finish all plz"): document and email templates in Document Studio, on the stage 1 engine.
-- Additive: no existing template, flow or document is changed (stage 3 connects workflows and moves the existing documents).
--
-- * A template version holds: the letterhead it links (exact version) and any header / footer / logo override (another exact version or
--   "removed"); its blocks in order: a linked component (exact published version), text written in the template, a page break or a
--   repeating section, each optionally shown only when a condition holds; and its own variables.
-- * Variables are local to the template version (no shared variable list): stable id, key, label, description, type, source (a field
--   from the data catalogue, typed in when the document is made, a fixed value, a calculation over other variables, or a system value),
--   required, default, format, checks and what happens when it is missing. The same key can mean different things in two templates.
-- * Every {{key}} the template prints must be one of its variables; a linked component's {{key}}s must be mapped to a variable (by id, so
--   renaming a key keeps the mapping) or have one of the same key. A variable still printed cannot be removed (check-in is refused with
--   where it is used). Conditions and calculations may only use the template's own variables; no code or SQL runs.
-- * public.studio_data_sources: the catalogue of fields a variable can be mapped to (student, course, enrolment, fees, agent, staff,
--   organisation). It names fields that already exist; the records stay where they are.
-- rules-register: DOCUMENT-STUDIO (fixedRules.ts)
-- Down: drop table public.studio_data_sources; restore public.studio_refs and public.studio_content_check from 20261226220000; drop
--       function public.studio_template_check(text, jsonb, uuid), public.studio_tokens(text).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create table if not exists public.studio_data_sources (
  key text primary key check (key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  grp text not null,
  label text not null,
  type text not null check (type in ('text', 'rich_text', 'number', 'currency', 'date', 'datetime', 'boolean', 'image', 'list', 'table')),
  description text not null default '',
  sample text not null default '',
  active boolean not null default true -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
);
comment on table public.studio_data_sources is 'DOCUMENT-STUDIO: the fields a Document Studio variable can be mapped to; the data stays in its own records.';
alter table public.studio_data_sources enable row level security;
revoke all on table public.studio_data_sources from public, anon, authenticated;
grant select on table public.studio_data_sources to authenticated;
grant all on table public.studio_data_sources to service_role;
-- rule-policy: security document-studio 2026-12-25 owner (DOCUMENT-STUDIO): only Admins read the data catalogue; no configurable value.
drop policy if exists studio_data_sources_read on public.studio_data_sources;
create policy studio_data_sources_read on public.studio_data_sources for select to authenticated using (public.cms_is_admin());

insert into public.studio_data_sources (key, grp, label, type, description, sample) values
  ('student.full_name', 'Student', 'Full name', 'text', 'The student''s full name', 'Asha Patel'),
  ('student.first_name', 'Student', 'First name', 'text', 'Given name', 'Asha'),
  ('student.last_name', 'Student', 'Last name', 'text', 'Family name', 'Patel'),
  ('student.id', 'Student', 'Student / application reference', 'text', 'The application reference', 'APP-2026-000123'),
  ('student.email', 'Student', 'Email', 'text', 'Email address', 'asha.patel@example.com'),
  ('student.phone', 'Student', 'Mobile', 'text', 'Mobile number', '+61 412 345 678'),
  ('student.address', 'Student', 'Home address', 'text', 'Address in Australia', '1 Example Street, Melbourne VIC 3000'),
  ('student.overseas_address', 'Student', 'Home country address', 'text', 'Address in the home country', '12 MG Road, Ahmedabad, India'),
  ('student.date_of_birth', 'Student', 'Date of birth', 'date', 'Date of birth', '2001-04-12'),
  ('student.passport_number', 'Student', 'Passport number', 'text', 'Passport number', 'N1234567'),
  ('student.nationality', 'Student', 'Nationality', 'text', 'Nationality', 'India'),
  ('student.usi', 'Student', 'USI', 'text', 'Unique Student Identifier', 'ABCDE12345'),
  ('student.international', 'Student', 'International student', 'boolean', 'Studies on a student visa', 'true'),
  ('enrolment.start_date', 'Enrolment', 'Start date', 'date', 'Course start date', '2027-02-08'),
  ('enrolment.end_date', 'Enrolment', 'End date', 'date', 'Course end date', '2028-02-07'),
  ('enrolment.intake', 'Enrolment', 'Intake', 'text', 'Intake name', 'February 2027'),
  ('enrolment.campus', 'Enrolment', 'Campus', 'text', 'Delivery location', 'Melbourne CBD'),
  ('enrolment.courses', 'Enrolment', 'Courses (one row each)', 'table', 'Each course of the offer: code, name, start, end, tuition', '[{"code":"BSB50120","name":"Diploma of Business","start":"2027-02-08","end":"2028-02-07","tuition":"14000"}]'), -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
  ('course.name', 'Course', 'Course name', 'text', 'The course', 'Diploma of Business'),
  ('course.code', 'Course', 'Course code', 'text', 'National course code', 'BSB50120'),
  ('course.cricos', 'Course', 'CRICOS code', 'text', 'CRICOS course code', '0101234'),
  ('course.duration_weeks', 'Course', 'Duration (weeks)', 'number', 'Length in weeks', '52'),
  ('fees.tuition', 'Fees', 'Tuition fee', 'currency', 'Tuition', '14000'),
  ('fees.enrolment', 'Fees', 'Enrolment fee', 'currency', 'Enrolment fee', '250'),
  ('fees.materials', 'Fees', 'Materials fee', 'currency', 'Materials fee', '500'),
  ('fees.total', 'Fees', 'Total fees', 'currency', 'Total of all fees', '14750'),
  ('fees.payment_plan', 'Fees', 'Payment plan (one row each)', 'table', 'Instalments: due date and amount', '[{"due":"2027-01-15","amount":"3687.50"}]'), -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
  ('fees.has_payment_plan', 'Fees', 'Has a payment plan', 'boolean', 'A payment plan was chosen', 'true'),
  ('scholarship.approved', 'Fees', 'Scholarship approved', 'boolean', 'A scholarship was approved', 'false'),
  ('scholarship.amount', 'Fees', 'Scholarship amount', 'currency', 'Approved scholarship', '2000'),
  ('agent.name', 'Agent', 'Agent name', 'text', 'The agent''s name', 'Ravi Shah'),
  ('agent.agency', 'Agent', 'Agency', 'text', 'Agency name', 'Global Study Partners'),
  ('agent.email', 'Agent', 'Agent email', 'text', 'Agent email', 'ravi@example.com'),
  ('employee.full_name', 'Staff', 'Employee name', 'text', 'Staff member''s full name', 'Sam Lee'),
  ('employee.position', 'Staff', 'Position', 'text', 'Job title', 'Trainer and Assessor'),
  ('employee.start_date', 'Staff', 'Start date', 'date', 'Employment start date', '2027-01-04'),
  ('employee.salary', 'Staff', 'Salary', 'currency', 'Annual salary', '85000'),
  ('organisation.name', 'Organisation', 'Organisation name', 'text', 'Trading name', 'Skyline Institute of Technology'),
  ('organisation.legal_name', 'Organisation', 'Legal name', 'text', 'Legal entity name', 'Skyline Institute of Technology Pty Ltd'),
  ('organisation.abn', 'Organisation', 'ABN', 'text', 'Australian Business Number', '12 345 678 901'),
  ('organisation.rto_code', 'Organisation', 'RTO code', 'text', 'RTO number', '45989'),
  ('organisation.cricos_code', 'Organisation', 'CRICOS provider code', 'text', 'CRICOS provider code', '03898A'),
  ('organisation.address', 'Organisation', 'Address', 'text', 'Head office address', 'Level 1, 123 Collins Street, Melbourne VIC 3000'),
  ('organisation.phone', 'Organisation', 'Phone', 'text', 'Main phone', '+61 3 9000 0000'),
  ('organisation.email', 'Organisation', 'Email', 'text', 'Main email', 'info@example.edu.au'),
  ('organisation.website', 'Organisation', 'Website', 'text', 'Website', 'www.example.edu.au')
on conflict (key) do nothing;

-- The {{key}} tokens of a text (with an optional |modifier).
create or replace function public.studio_tokens(p_html text) returns setof text
language sql immutable set search_path = '' as $fn$
  select distinct lower(btrim(split_part(m[1], '|', 1))) from regexp_matches(coalesce(p_html, ''), '\{\{\s*([^{}]{1,80}?)\s*\}\}', 'g') as m;
$fn$;

-- Links of a version: letterhead slots (letterheads), and for templates the letterhead, overrides and linked blocks; plus "parts".
create or replace function public.studio_refs(p_kind text, p_content jsonb)
returns table (role text, pos integer, item uuid, version uuid)
language sql immutable set search_path = '' as $fn$
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'header', 'footer', 'colours', 'font', 'layout']) as s(role)
   where p_kind = 'letterhead' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select 'letterhead', 0, (p_content #>> '{letterhead,item}')::uuid, (p_content #>> '{letterhead,version}')::uuid
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'letterhead') = 'object'
  union all
  select 'override_' || s.role, 0, (p_content #>> array['overrides', s.role, 'item'])::uuid, (p_content #>> array['overrides', s.role, 'version'])::uuid
    from unnest(array['logo', 'header', 'footer', 'header_later']) as s(role)
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content #> array['overrides', s.role]) = 'object'
     and (p_content #> array['overrides', s.role]) ? 'item'
  union all
  select coalesce(b.value ->> 'role', 'part'), (b.ordinality - 1)::integer, (b.value #>> '{part,item}')::uuid, (b.value #>> '{part,version}')::uuid
    from jsonb_array_elements(case when p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'blocks') = 'array' then p_content -> 'blocks' else '[]'::jsonb end) with ordinality b(value, ordinality)
   where b.value ->> 'type' = 'part'
  union all
  select coalesce(p.value ->> 'role', 'part'), 1000 + (p.ordinality - 1)::integer, (p.value ->> 'item')::uuid, (p.value ->> 'version')::uuid
    from jsonb_array_elements(case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end) with ordinality p(value, ordinality);
$fn$;

-- What a template must hold: valid blocks, local variables, conditions, calculations, and every printed {{key}} accounted for.
-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): what a template and its local variables must hold; no configurable value.
create or replace function public.studio_template_check(p_kind text, p_content jsonb, p_tenant uuid) returns void
language plpgsql stable security definer set search_path = '' as $fn$
declare
  v jsonb; b jsonb; keys text[] := '{}'; ids text[] := '{}'; k text; t text; v_html text; v_child record; v_map jsonb; v_kind text;
  types constant text[] := array['text', 'rich_text', 'number', 'currency', 'date', 'datetime', 'boolean', 'image', 'signature', 'list', 'table', 'repeating', 'calculated'];
  srcs constant text[] := array['record', 'manual', 'fixed', 'calc', 'system', 'form'];
  ops constant text[] := array['set', 'empty', 'eq', 'ne', 'gt', 'lt', 'contains', 'true', 'false'];
  calcs constant text[] := array['add', 'sub', 'mul', 'div', 'round', 'concat', 'date_add_days', 'sum_of', 'count_of']; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
begin
  if jsonb_typeof(p_content -> 'variables') is distinct from 'array' then raise exception 'The template''s variables are missing.' using errcode = '23514'; end if;
  if jsonb_array_length(p_content -> 'variables') > 200 then raise exception 'A template has at most 200 variables.' using errcode = '23514'; end if;
  for v in select value from jsonb_array_elements(p_content -> 'variables') loop
    k := v ->> 'key';
    if coalesce(v ->> 'id', '') !~ '^[A-Za-z0-9_-]{4,40}$' then raise exception 'A variable is missing its id.' using errcode = '23514'; end if;
    if coalesce(k, '') !~ '^[a-z][a-z0-9_]{0,59}$' then raise exception 'Variable key "%" must start with a letter and use only small letters, digits and _.', coalesce(k, '') using errcode = '23514'; end if;
    if k = any(keys) then raise exception 'Two variables have the key "%".', k using errcode = '23514'; end if;
    if (v ->> 'id') = any(ids) then raise exception 'Two variables have the same id.' using errcode = '23514'; end if;
    keys := keys || k; ids := ids || (v ->> 'id');
    if char_length(btrim(coalesce(v ->> 'label', ''))) not between 1 and 80 then raise exception 'Variable "%" needs a label (up to 80 characters).', k using errcode = '23514'; end if;
    if not coalesce(v ->> 'type', '') = any(types) then raise exception 'Variable "%" has an unknown type.', k using errcode = '23514'; end if;
    t := v #>> '{source,kind}';
    if not coalesce(t, '') = any(srcs) then raise exception 'Variable "%" needs a source.', k using errcode = '23514'; end if;
    if t = 'record' and not exists (select 1 from public.studio_data_sources d where d.key = v #>> '{source,field}' and d.active) then
      raise exception 'Variable "%" is mapped to a field that is not in the data catalogue.', k using errcode = '23514';
    end if;
    if t = 'fixed' and v #> '{source,value}' is null then raise exception 'Variable "%" needs its fixed value.', k using errcode = '23514'; end if;
    if t = 'system' and coalesce(v #>> '{source,field}', '') not in ('today', 'now', 'document_number', 'template_version', 'page', 'pages') then
      raise exception 'Variable "%" needs a system value (today, now, document number, template version, page, pages).', k using errcode = '23514';
    end if;
    if coalesce(v ->> 'missing', 'block') not in ('block', 'blank', 'default') then raise exception 'Variable "%": pick what happens when it is missing.', k using errcode = '23514'; end if; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    if (v ->> 'missing') = 'default' and coalesce(v ->> 'default', '') = '' then raise exception 'Variable "%" uses its default when missing: give the default.', k using errcode = '23514'; end if; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    if char_length(coalesce(v ->> 'default', '')) > 2000 or char_length(coalesce(v ->> 'description', '')) > 500 then raise exception 'Variable "%": the default or description is too long.', k using errcode = '23514'; end if; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
  end loop;
  -- calculations: allowed operations only, over this template's variables (by id), never itself, at most 4 deep
  for v in select value from jsonb_array_elements(p_content -> 'variables') where value #>> '{source,kind}' = 'calc' loop
    if exists (select 1 from jsonb_path_query(v #> '{source,expr}', 'strict $.**') e where jsonb_typeof(e) = 'object' and e ? 'op' and not (e ->> 'op') = any(calcs)) or v #> '{source,expr}' is null then
      raise exception 'Variable "%": the calculation uses an operation that is not allowed.', v ->> 'key' using errcode = '23514'; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    end if;
    if exists (select 1 from jsonb_path_query(v #> '{source,expr}', 'strict $.**') e where jsonb_typeof(e) = 'object' and e ? 'var' and (not (e ->> 'var') = any(ids) or (e ->> 'var') = (v ->> 'id'))) then
      raise exception 'Variable "%": the calculation uses a variable that is not in this template (or itself).', v ->> 'key' using errcode = '23514';
    end if;
    if char_length((v #> '{source,expr}')::text) > 4000 then raise exception 'Variable "%": the calculation is too long.', v ->> 'key' using errcode = '23514'; end if;
  end loop;
  -- blocks
  if jsonb_typeof(p_content -> 'blocks') is distinct from 'array' then raise exception 'The template''s content is missing.' using errcode = '23514'; end if;
  if p_kind in ('document_template', 'form_template') and jsonb_array_length(p_content -> 'blocks') = 0 then raise exception 'Add at least one block (a component or text).' using errcode = '23514'; end if;
  if jsonb_array_length(p_content -> 'blocks') > 300 then raise exception 'A template has at most 300 blocks.' using errcode = '23514'; end if;
  for b in select value from jsonb_array_elements(p_content -> 'blocks') loop
    if coalesce(b ->> 'type', '') not in ('part', 'text', 'page_break', 'repeat') then raise exception 'A block has an unknown type.' using errcode = '23514'; end if;
    -- conditions: only this template's variables
    if b ? 'when' and exists (select 1 from jsonb_path_query(b -> 'when', 'strict $.**') e where jsonb_typeof(e) = 'object' and e ? 'var'
                               and (not (e ->> 'var') = any(ids) or not coalesce(e ->> 'op', '') = any(ops))) then
      raise exception 'A condition uses a variable or test that is not allowed.' using errcode = '23514'; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    end if;
    if b ->> 'type' in ('text', 'repeat') then
      v_html := b ->> 'html';
      if char_length(coalesce(v_html, '')) > 200000 then raise exception 'A text block is too long.' using errcode = '23514'; end if;
      for k in select public.studio_tokens(v_html) loop
        if not (k = any(keys) or (b ->> 'type' = 'repeat' and k like 'item.%')) then
          raise exception 'The text prints {{%}} but the template has no variable "%". Add it, or remove it from the text.', k, k using errcode = '23514';
        end if;
      end loop;
      if b ->> 'type' = 'repeat' and not coalesce(b ->> 'over', '') = any(ids) then raise exception 'A repeating section needs a list or table variable to repeat over.' using errcode = '23514'; end if;
    elsif b ->> 'type' = 'part' then
      select i.kind, v2.content, v2.state, i.tenant_id into v_child from public.studio_versions v2 join public.studio_items i on i.id = v2.item_id where v2.id = (b #>> '{part,version}')::uuid;
      if not found or v_child.tenant_id is distinct from p_tenant then raise exception 'A linked component was not found.' using errcode = '23514'; end if;
      if v_child.kind not in ('body', 'policy', 'clause', 'declaration', 'signature_block', 'form_component', 'email_component', 'header', 'footer') then -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
        raise exception 'Only bodies, policies, clauses, declarations, signature blocks and components can be placed in a template.' using errcode = '23514';
      end if;
      -- the component's variable requirements are imported: each {{key}} it prints is mapped to a variable or has one of that key
      v_map := coalesce(b -> 'imports', '{}'::jsonb);
      for k in select public.studio_tokens(v_child.content ->> 'html') loop
        if v_map ? k then
          if not (v_map ->> k) = any(ids) then raise exception 'A component''s {{%}} is mapped to a variable that is not in this template.', k using errcode = '23514'; end if;
        elsif not k = any(keys) then
          raise exception 'A linked component prints {{%}}: add a variable "%" or map it to one of this template''s variables.', k, k using errcode = '23514';
        end if;
      end loop;
    end if;
  end loop;
  if p_kind = 'email_template' then
    if char_length(btrim(coalesce(p_content #>> '{email,subject}', ''))) not between 1 and 300 then raise exception 'Give the email a subject (up to 300 characters).' using errcode = '23514'; end if;
    for k in select public.studio_tokens((p_content #>> '{email,subject}') || ' ' || coalesce(p_content #>> '{email,html}', '')) loop
      if not k = any(keys) then raise exception 'The email prints {{%}} but the template has no variable "%".', k, k using errcode = '23514'; end if;
    end loop;
  end if;
  -- a letterhead and overrides of the right kind
  if jsonb_typeof(p_content -> 'letterhead') = 'object' then
    select i.kind into v_kind from public.studio_items i where i.id = (p_content #>> '{letterhead,item}')::uuid;
    if v_kind is distinct from 'letterhead' then raise exception 'The letterhead must be a letterhead component.' using errcode = '23514'; end if;
  end if;
  for k in select unnest(array['logo', 'header', 'footer', 'header_later']) loop
    if jsonb_typeof(p_content #> array['overrides', k]) = 'object' and (p_content #> array['overrides', k]) ? 'item' then
      select i.kind into v_kind from public.studio_items i where i.id = (p_content #>> array['overrides', k, 'item'])::uuid;
      if v_kind is distinct from (case k when 'header_later' then 'header' else k end) then raise exception 'The % must be a % component.', replace(k, '_', ' '), case k when 'header_later' then 'header' else k end using errcode = '23514'; end if;
    end if;
  end loop;
end $fn$;
revoke all on function public.studio_template_check(text, jsonb, uuid) from public, anon, authenticated;

-- The content check now covers templates (everything else as in stage 1).
do $do$
declare d text; old text := $q$raise exception 'Document, form and email templates come in the next stage of Document Studio.' using errcode = '23514';$q$; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
begin
  d := pg_get_functiondef('public.studio_content_check(text, jsonb, uuid)'::regprocedure);
  if position('studio_template_check' in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_content_check did not have the expected text'; end if;
    d := replace(d, old, $q$if p_kind in ('document_template', 'email_template', 'form_template') then perform public.studio_template_check(p_kind, p_content, p_tenant); else raise exception 'This kind cannot be checked.' using errcode = '23514'; end if;$q$);
    execute d;
  end if;
end $do$;


-- ============================================================================================ stage 3
-- The Application form's own fields in the data catalogue (the names the application form prints; the values come from the application).
alter table public.studio_data_sources add column if not exists workflow text;
insert into public.studio_data_sources (key, grp, label, type, description, sample, workflow) values
  ('application.reference', 'Application form', 'Application reference', 'text', 'The application''s reference number', 'SLIT-2026-0148', 'application_form'),
  ('application.submitted_on', 'Application form', 'Submitted on', 'date', 'The date the application was signed and submitted', '27 November 2026', 'application_form'),
  ('application.answers', 'Application form', 'All answers (sections)', 'rich_text', 'Every answer of the application, section by section, as submitted', '[All answers]', 'application_form'),
  ('application.declarations', 'Application form', 'Declarations agreed', 'rich_text', 'Each declaration ticked, in the wording the student agreed to', '[Declarations]', 'application_form'),
  ('application.signatures', 'Application form', 'Signatures', 'rich_text', 'The student''s drawn signature (and the parent / guardian''s), with names and dates', '[Signatures]', 'application_form'),
  ('course.intake', 'Application form', 'Intake', 'text', 'The intake or start date chosen', 'Feb 2027', 'application_form'),
  ('signed.by', 'Application form', 'Signed by', 'text', 'Who signed the application', 'Asha Patel', 'application_form'),
  ('signed.on', 'Application form', 'Signed on', 'date', 'The date the student signed', '27 November 2026', 'application_form'),
  ('institute.name', 'Application form', 'Institute name', 'text', 'The institute (Website Settings)', 'Skyline Institute of Technology', 'application_form'),
  ('institute.logo', 'Application form', 'Institute logo', 'image', 'The logo from Website Settings', '[Logo]', 'application_form'),
  ('institute.legal_name', 'Application form', 'Institute legal name', 'text', 'The institute''s legal entity name', 'Skyline Institute of Technology Pty Ltd', 'application_form'),
  ('institute.address', 'Application form', 'Institute address', 'text', 'Head office address', 'Level 8, 310 King Street, Melbourne VIC 3000', 'application_form'),
  ('institute.phone', 'Application form', 'Institute phone', 'text', 'Phone number', '03 9125 1661', 'application_form'),
  ('institute.email', 'Application form', 'Institute email', 'text', 'Email address', 'info@example.edu.au', 'application_form'),
  ('institute.website', 'Application form', 'Institute website', 'text', 'Website address', 'example.edu.au', 'application_form'),
  ('institute.rto', 'Application form', 'RTO code', 'text', 'RTO number', '45989', 'application_form'),
  ('institute.cricos', 'Application form', 'CRICOS code', 'text', 'CRICOS provider code', '04114B', 'application_form'),
  ('institute.abn', 'Application form', 'ABN', 'text', 'Australian Business Number', '20 643 760 721', 'application_form'),
  ('institute.contact_line', 'Application form', 'Contact line', 'text', 'Phone, email and website on one line', '03 9125 1661  |  info@example.edu.au', 'application_form'),
  ('institute.registration_line', 'Application form', 'Registration line', 'text', 'RTO and CRICOS codes on one line', 'RTO 45989  |  CRICOS 04114B', 'application_form')
on conflict (key) do nothing;
update public.studio_data_sources set workflow = 'application_form' where key in ('student.full_name', 'student.email', 'student.date_of_birth', 'course.name') and workflow is null;

-- Which Document Studio template a workflow uses: the latest published version (follows each publication) or one pinned version.
create table if not exists public.studio_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  workflow text not null check (workflow in ('application_form')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the workflows a Studio template can be connected to; no configurable value.
  item_id uuid not null references public.studio_items(id),
  policy text not null default 'latest' check (policy in ('latest', 'pinned')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a connection follows the latest published version or one pinned version; no configurable value.
  pinned_version uuid references public.studio_versions(id),
  applied_version uuid references public.studio_versions(id),
  applied_at timestamptz,
  applied_by uuid,
  applied_target jsonb,
  active boolean not null default true, -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
  ended_at timestamptz,
  ended_note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((policy = 'pinned') = (pinned_version is not null)) -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
);
create unique index if not exists studio_connections_one on public.studio_connections (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), workflow) where active;
comment on table public.studio_connections is 'DOCUMENT-STUDIO: the Document Studio template each workflow uses (written by public.studio_docs only).';

-- Every document made from a Studio template: the exact versions, the values, and the stored file (kept for ever).
create table if not exists public.studio_issued (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  item_id uuid not null references public.studio_items(id),
  version_id uuid not null references public.studio_versions(id),
  workflow text,
  subject_kind text not null check (subject_kind in ('application', 'manual')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): an issued document is for an application or typed-in details; no configurable value.
  subject_id uuid,
  subject_label text not null default '' check (char_length(subject_label) <= 200),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): issued document labels are short; no configurable value.
  title text not null check (char_length(btrim(title)) between 1 and 200),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): issued document titles are 1 to 200 characters; no configurable value.
  values jsonb not null default '{}'::jsonb,
  parts jsonb not null default '[]'::jsonb,
  file_path text not null unique,
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_size bigint not null check (file_size > 0),
  mime text not null check (mime in ('application/pdf', 'text/html')),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): an issued document is a PDF, or HTML for an email; no configurable value.
  reissue_of uuid references public.studio_issued(id),
  note text not null default '' check (char_length(note) <= 1000),  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a reissue note is up to 1,000 characters; no configurable value.
  issued_by uuid default auth.uid(),
  issued_at timestamptz not null default clock_timestamp(),
  check (subject_kind <> 'application' or subject_id is not null)
);
create index if not exists studio_issued_item on public.studio_issued (item_id, issued_at desc);
create index if not exists studio_issued_subject on public.studio_issued (subject_id);
comment on table public.studio_issued is 'DOCUMENT-STUDIO: documents issued from Document Studio templates (exact versions, values, stored file); never changed or deleted.';
drop trigger if exists studio_issued_fixed on public.studio_issued;
create trigger studio_issued_fixed before update or delete on public.studio_issued for each row execute function public.studio_append_only();

alter table public.studio_connections enable row level security;
alter table public.studio_issued enable row level security;
revoke all on table public.studio_connections, public.studio_issued from public, anon, authenticated;
grant select on table public.studio_connections, public.studio_issued to authenticated;
grant all on table public.studio_connections, public.studio_issued to service_role;
drop policy if exists studio_connections_read on public.studio_connections;
create policy studio_connections_read on public.studio_connections for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_issued_read on public.studio_issued;
create policy studio_issued_read on public.studio_issued for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));

-- Issued files: private; Admins of the organisation read and add (never replace or remove).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-issued', 'studio-issued', false, 20971520, array['application/pdf', 'text/html'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;  -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): issued files are PDF or HTML up to 20 MB; no configurable value.
drop policy if exists studio_issued_file_read on storage.objects;
create policy studio_issued_file_read on storage.objects for select to authenticated using (bucket_id = 'studio-issued' and public.cms_is_admin()
  and (storage.foldername(objects.name))[1] = coalesce(public.tenant_current()::text, 'default')); -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
drop policy if exists studio_issued_file_add on storage.objects;
create policy studio_issued_file_add on storage.objects for insert to authenticated with check (bucket_id = 'studio-issued' and public.cms_is_admin() -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
  and (storage.foldername(objects.name))[1] = coalesce(public.tenant_current()::text, 'default')); -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.

-- The application form's printed names (the only {{...}} the application form understands).
create or replace function public.studio_application_tokens() returns text[]
language sql immutable set search_path = '' as $fn$
  select array['application.reference', 'application.submitted_on', 'student.full_name', 'student.email', 'student.date_of_birth', 'course.name', 'course.intake',
    'institute.name', 'institute.logo', 'institute.legal_name', 'institute.address', 'institute.phone', 'institute.email', 'institute.website', 'institute.rto',
    'institute.cricos', 'institute.abn', 'institute.contact_line', 'institute.registration_line', 'signed.by', 'signed.on', 'page.number', 'page.total',
    'document.version', 'application.answers', 'application.declarations', 'application.signatures'];
$fn$;

-- The latest published version of an item that is in effect now.
create or replace function public.studio_current_version(p_item uuid) returns uuid
language sql stable set search_path = '' as $fn$
  select v.id from public.studio_versions v where v.item_id = p_item and v.state = 'published' and v.effective_from <= now()
   order by v.major desc, v.minor desc, v.patch desc limit 1;
$fn$;

-- Connections, generation records and record values (Admins only).
-- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): workflow connections and issued documents; no configurable value.
create or replace function public.studio_docs(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid();
  t uuid := public.tenant_current();
  c public.studio_connections;
  it public.studio_items;
  v public.studio_versions;
  tpl hr.sign_templates;
  r public.studio_issued;
  v_id uuid;
  v_tok text;
  v_part text;
  v_out jsonb;
  v_vals jsonb;
  v_set jsonb;
  v_note text := left(btrim(coalesce(p_args ->> 'note', '')), 1000);
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;

  if p_action = 'connect' then
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid and public.tenant_scope(tenant_id);
    if it.id is null or it.kind <> 'document_template' or it.status <> 'active' then raise exception 'Pick an active document template.' using errcode = '23514'; end if; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    if coalesce(p_args ->> 'workflow', '') <> 'application_form' then raise exception 'This workflow cannot be connected yet.' using errcode = '23514'; end if;
    if coalesce(p_args ->> 'policy', 'latest') = 'pinned' then -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
      select * into v from public.studio_versions where id = (p_args ->> 'version')::uuid and item_id = it.id and state = 'published';
      if v.id is null then raise exception 'Pick a published version to pin.' using errcode = '23514'; end if;
    elsif public.studio_current_version(it.id) is null then
      raise exception 'Publish the template first.' using errcode = '23514';
    end if;
    update public.studio_connections set active = false, ended_at = now(), ended_note = 'Replaced by another connection'
     where active and workflow = p_args ->> 'workflow' and coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(t, '00000000-0000-0000-0000-000000000000'::uuid);
    insert into public.studio_connections (tenant_id, workflow, item_id, policy, pinned_version)
    values (t, p_args ->> 'workflow', it.id, case when v.id is null then 'latest' else 'pinned' end, v.id) returning * into c;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail)
    values (it.tenant_id, it.id, v.id, 'connect', v_note, jsonb_build_object('workflow', c.workflow, 'policy', c.policy));
    return to_jsonb(c);
  end if;

  if p_action = 'disconnect' then
    select * into c from public.studio_connections where id = (p_args ->> 'connection')::uuid and active and public.tenant_scope(tenant_id) for update;
    if c.id is null then raise exception 'This connection was not found.' using errcode = 'P0002'; end if;
    if char_length(v_note) < 3 then raise exception 'Say why the connection ends.' using errcode = '23514'; end if;
    update public.studio_connections set active = false, ended_at = now(), ended_note = v_note where id = c.id;
    insert into public.studio_events (tenant_id, item_id, action, note, detail) values (c.tenant_id, c.item_id, 'disconnect', v_note, jsonb_build_object('workflow', c.workflow));
    return jsonb_build_object('ok', true);
  end if;

  -- The connected version, assembled in the browser, goes to the workflow (application form: a new version of the default
  -- Application form template through the same save as Documents & Signatures, so earlier applications keep the version they signed).
  if p_action = 'apply' then
    select * into c from public.studio_connections where id = (p_args ->> 'connection')::uuid and active and public.tenant_scope(tenant_id) for update;
    if c.id is null then raise exception 'This connection was not found.' using errcode = 'P0002'; end if;
    v_id := coalesce(c.pinned_version, public.studio_current_version(c.item_id));
    if v_id is null or v_id <> (p_args ->> 'version')::uuid then raise exception 'Only the version the connection uses can be applied.' using errcode = '23514'; end if;
    select * into v from public.studio_versions where id = v_id;
    foreach v_part in array array['header_html', 'header_later_html', 'body_html', 'footer_html', 'title'] loop
      if char_length(coalesce(p_args ->> v_part, '')) > 400000 then raise exception 'The assembled document is too large.' using errcode = '23514'; end if;
      if v_part <> 'title' and hr.rich_html_problem(p_args ->> v_part) is not null then raise exception '%', hr.rich_html_problem(p_args ->> v_part) using errcode = '23514'; end if;
      for v_tok in select public.studio_tokens(p_args ->> v_part) loop
        if not v_tok = any(public.studio_application_tokens()) then
          raise exception 'The application form cannot print {{%}}: map that variable to an application form field.', v_tok using errcode = '23514';
        end if;
      end loop;
    end loop;
    if coalesce(btrim(p_args ->> 'body_html'), '') = '' then raise exception 'The assembled document has no body.' using errcode = '23514'; end if;
    select * into tpl from hr.sign_templates where category = 'application_form' and is_default and status = 'active' and deleted_at is null limit 1 for update; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    if tpl.id is null then raise exception 'There is no default Application form template to update.' using errcode = 'P0002'; end if; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    update hr.sign_templates set header_later_html = nullif(btrim(coalesce(p_args ->> 'header_later_html', '')), ''), use_letterhead = false where id = tpl.id;
    v_out := public.signing_admin('template_save', tpl.id, jsonb_build_object('name', tpl.name, 'title', coalesce(nullif(btrim(p_args ->> 'title'), ''), tpl.title),
      'category', tpl.category, 'audience', tpl.audience, 'roles', tpl.roles, 'fields', tpl.fields, 'signing_mode', tpl.signing_mode,
      'expiry_days', tpl.expiry_days, 'reminder_days', tpl.reminder_days, 'expected_version', tpl.version,
      'header_html', coalesce(p_args ->> 'header_html', ''), 'footer_html', coalesce(p_args ->> 'footer_html', ''), 'body_html', p_args ->> 'body_html'));
    update public.studio_connections set applied_version = v.id, applied_at = now(), applied_by = me,
      applied_target = jsonb_build_object('template', tpl.id, 'version', (v_out ->> 'version')::integer, 'name', tpl.name) where id = c.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail)
    values (c.tenant_id, c.item_id, v.id, 'apply', 'Application form updated', jsonb_build_object('workflow', c.workflow, 'template', tpl.id, 'template_version', (v_out ->> 'version')::integer,
      'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision)));
    return jsonb_build_object('template', tpl.id, 'template_version', (v_out ->> 'version')::integer);
  end if;

  -- The catalogue values of one application (the rest of a document's values are typed in).
  if p_action = 'record_values' then
    select a.data -> 'values' into v_vals from public.enrollment_applications a where a.id = (p_args ->> 'application')::uuid; -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
    if v_vals is null then raise exception 'This application was not found.' using errcode = 'P0002'; end if;
    select to_jsonb(s) into v_set from public.cms_settings s order by s.id limit 1;
    return jsonb_strip_nulls(jsonb_build_object(
      'student.full_name', nullif(btrim(concat_ws(' ', v_vals ->> 'first_name', v_vals ->> 'middle_name', v_vals ->> 'last_name')), ''),
      'student.first_name', v_vals ->> 'first_name', 'student.last_name', v_vals ->> 'last_name', 'student.email', v_vals ->> 'email',
      'student.phone', v_vals ->> 'phone', 'student.date_of_birth', v_vals ->> 'dob', 'student.passport_number', v_vals ->> 'passport_number',
      'student.nationality', v_vals ->> 'nationality', 'student.usi', v_vals ->> 'usi_number',
      'student.id', (select a.reference from public.enrollment_applications a where a.id = (p_args ->> 'application')::uuid), -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
      'organisation.name', v_set ->> 'name', 'organisation.legal_name', coalesce(v_set ->> 'legal_name', v_set ->> 'name'), 'organisation.abn', v_set ->> 'abn',
      'organisation.rto_code', v_set ->> 'rto', 'organisation.cricos_code', v_set ->> 'cricos', 'organisation.address', v_set ->> 'address',
      'organisation.phone', v_set ->> 'phone', 'organisation.email', v_set ->> 'email', 'organisation.website', v_set ->> 'website'));
  end if;

  -- A generated document is recorded with its exact versions, its values and its stored file.
  if p_action = 'issue' then
    select * into v from public.studio_versions where id = (p_args ->> 'version')::uuid and state = 'published' and public.tenant_scope(tenant_id);
    if v.id is null then raise exception 'Only a published version can be issued.' using errcode = '23514'; end if;
    select * into it from public.studio_items where id = v.item_id;
    if it.kind not in ('document_template', 'form_template', 'email_template') then raise exception 'Only a template can be issued.' using errcode = '23514'; end if;
    if split_part(coalesce(p_args ->> 'file_path', ''), '/', 1) <> coalesce(t::text, 'default') -- rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template checks, workflow connection and issued-document rules (fixed rules DOCUMENT-STUDIO); no configurable value.
       or not exists (select 1 from storage.objects o where o.bucket_id = 'studio-issued' and o.name = p_args ->> 'file_path') then
      raise exception 'The issued file was not found. Please generate it again.' using errcode = '23514';
    end if;
    if jsonb_typeof(p_args -> 'values') is distinct from 'object' then raise exception 'The values are missing.' using errcode = '23514'; end if;
    if (p_args ->> 'reissue_of') is not null and not exists (select 1 from public.studio_issued x where x.id = (p_args ->> 'reissue_of')::uuid and x.item_id = it.id) then
      raise exception 'A reissue replaces a document of the same template.' using errcode = '23514';
    end if;
    insert into public.studio_issued (tenant_id, item_id, version_id, workflow, subject_kind, subject_id, subject_label, title, values, parts, file_path, file_sha256, file_size, mime, reissue_of, note)
    values (it.tenant_id, it.id, v.id, nullif(p_args ->> 'workflow', ''), coalesce(p_args ->> 'subject_kind', 'manual'), (p_args ->> 'subject_id')::uuid,
      left(coalesce(p_args ->> 'subject_label', ''), 200), left(coalesce(nullif(btrim(p_args ->> 'title'), ''), it.name), 200), p_args -> 'values',
      coalesce(p_args -> 'parts', '[]'::jsonb), p_args ->> 'file_path', lower(p_args ->> 'sha256'), (p_args ->> 'size')::bigint, coalesce(p_args ->> 'mime', 'application/pdf'),
      (p_args ->> 'reissue_of')::uuid, v_note) returning * into r;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail)
    values (it.tenant_id, it.id, v.id, case when r.reissue_of is null then 'issue' else 'reissue' end, v_note, jsonb_build_object('issued', r.id, 'subject', r.subject_label));
    return to_jsonb(r);
  end if;

  raise exception 'Unknown Document Studio action.' using errcode = '22023';
end $fn$;
revoke all on function public.studio_docs(text, jsonb) from public, anon;
grant execute on function public.studio_docs(text, jsonb) to authenticated;

commit;
