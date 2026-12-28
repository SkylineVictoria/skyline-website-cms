-- STUDIO-FORMS-REST (owner 2026-12-28, "fix the remaining limits and then release"): the forms that were still managed outside Document Studio.
--   1. The agent application form, the agent agreement, the referee check form and the staff registration form are Studio forms too. Their pages
--      are an uploaded PDF (agents) or an online form without a PDF (staff), so a Studio version of them holds the questions only; publishing puts
--      the questions in use as one new version of the live document through the same clean, version and lock as every other form.
--   2. The staff registration form gets its record in hr.sign_templates (the version and pin source every other form uses), its answers table and
--      the checks: a person keeps the version they started with; a required question must be answered before they can submit.
--   3. A parent / guardian who confirmed the emailed code gets the policies of the application's own form version, as the student does.
--   4. "Agency agreement letter" never picks an agent form as the document it prints.
-- No answer, signature, request already sent or stored PDF is changed. AVETMISS: no reported value or its check changes (staff answers are never reported).
-- Down: put back the functions from the migrations before this one, drop hr.staff_form_answers, delete the staff_registration_form template.
-- rules-register: STUDIO-FORMS-REST (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text, p_tag text) returns void language plpgsql as $s$
declare v text := replace(pg_get_functiondef(p_fn), chr(13), ''); n text;
begin
  if position(p_tag in v) > 0 then return; end if;
  n := replace(v, p_old, p_new);
  if n = v then raise exception 'STUDIO-FORMS-REST anchor not found in %: %', p_fn, p_tag; end if;
  execute n;
end $s$;

/* ------------------------------------------------------------------ the forms whose Studio version is questions only */
create or replace function public.studio_question_forms() returns text[] language sql immutable set search_path = '' as $$
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  select array['agent_application_form', 'agent_agreement', 'agent_referee_check_form', 'staff_registration_form'] $$;
revoke all on function public.studio_question_forms() from public, anon;
grant execute on function public.studio_question_forms() to authenticated;

create or replace function hr.document_form_kind(p_system_key text, p_category text) returns text language sql immutable set search_path = '' as $$
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the kind of a form (fixed rules STUDIO-FORMS-REST); no configurable value.
  select case when p_system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form', 'staff_registration_form') then p_system_key else p_category end $$;
create or replace function hr.letter_takes_questions(p_kind text, p_category text, p_system_key text) returns boolean language sql immutable set search_path = '' as $$
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): letters made without staff ask nothing; no configurable value.
  select p_kind = 'text' and p_category not in ('application_form', 'scholarship_letter') and coalesce(p_system_key, '') not in ('acm_agreement_extension_letter', 'staff_registration_form') $$;
select pg_temp.swap('hr.document_field_reason(text, text)'::regprocedure, $q$    when p_category <> 'application_form' then$q$,
  $q$    when p_category = 'staff_registration_form' then 'payroll, the right to work check and the employee record need it'
    when p_category <> 'application_form' then$q$, 'staff_registration_form');
-- questions a letter prints come from its wording; the staff form has no wording, so its questions stay as Studio gives them
select pg_temp.swap('hr.letter_questions_sync()'::regprocedure, $q$if new.category = 'application_form' or hr.document_form_kind(new.system_key, new.category) like 'agent\_%' then return new; end if;$q$,
  $q$if new.category = 'application_form' or hr.document_form_kind(new.system_key, new.category) like 'agent\_%' or hr.document_form_kind(new.system_key, new.category) = 'staff_registration_form' then return new; end if;$q$, 'staff_registration_form');
-- the staff form: Skyline's own questions keep their words; an added question is typed or picked by the new staff member
select pg_temp.swap('hr.document_form_clean(text, jsonb)'::regprocedure, $q$  for v_name in select distinct x from jsonb_array_elements_text(coalesce(p_form->'removed', '[]'))$q$,
  $q$  if p_category = 'staff_registration_form' then
    -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): what the staff registration form can ask (fixed rules STUDIO-FORMS-REST); no configurable value.
    if coalesce(p_form->'changed', '{}') <> '{}' then raise exception 'The questions Skyline asks on the staff registration form keep their wording. Add a new question instead.' using errcode = '23514', hint = 'protected_field'; end if;
    for f in select value from jsonb_array_elements(case when jsonb_typeof(p_form->'added') = 'array' then p_form->'added' else '[]'::jsonb end) loop
      if coalesce(f->>'type', '') in ('file', 'signature') then raise exception '"%" cannot be a file or a signature: documents are uploaded on the Documents step.', coalesce(f->>'label', '') using errcode = '22023'; end if;
      if coalesce(f->>'by', '') <> 'staff' then raise exception '"%" is answered by the new staff member', coalesce(f->>'label', '') using errcode = '22023'; end if;
      if coalesce(f->>'step', '') not in ('prefill', 'personal', 'tax') then raise exception 'Choose the step of "%"', coalesce(f->>'label', '') using errcode = '22023'; end if;
    end loop;
  end if;
  for v_name in select distinct x from jsonb_array_elements_text(coalesce(p_form->'removed', '[]'))$q$, 'staff_registration_form');
-- it is an online form, not a letter: a question can be optional or depend on another answer
select pg_temp.swap('hr.document_form_clean(text, jsonb)'::regprocedure, $q$if p_category not like 'agent\_%' and p_category <> 'application_form' then$q$,
  $q$if p_category not like 'agent\_%' and p_category not in ('application_form', 'staff_registration_form') then$q$, $q$not in ('application_form', 'staff_registration_form')$q$);
select pg_temp.swap('public.document_form_save(uuid, integer, jsonb, jsonb, jsonb)'::regprocedure, $q$v_kind <> 'application_form' and v_kind not like 'agent\_%' and$q$,
  $q$v_kind <> 'application_form' and v_kind <> 'staff_registration_form' and v_kind not like 'agent\_%' and$q$, $q$v_kind <> 'staff_registration_form' and$q$);
select pg_temp.swap('public.document_form_save(uuid, integer, jsonb, jsonb, jsonb)'::regprocedure, $q$if v_kind = 'application_form' or v_kind like 'agent\_%' then p_body := null;$q$,
  $q$if v_kind in ('application_form', 'staff_registration_form') or v_kind like 'agent\_%' then p_body := null;$q$, $q$v_kind in ('application_form', 'staff_registration_form')$q$);

/* ------------------------------------------------------------------ Document Studio: check, connect, put in use */
create or replace function public.studio_workflow_target(p_workflow text) returns uuid language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the live document a workflow uses (fixed rules STUDIO-FORMS-REST); no configurable value.
  with live as (select t.id, coalesce(t.is_default, false) d from hr.sign_templates t where t.status = 'active' and t.deleted_at is null
      and case when p_workflow = any (public.studio_question_forms()) then t.system_key = p_workflow
        else t.category = p_workflow and not coalesce(t.system_key, '') = any (public.studio_question_forms()) end)
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  select id from live where d or (select count(*) from live) = 1 order by d desc limit 1 $$;

-- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio (fixed rules STUDIO-FORMS-REST); no configurable value.
select pg_temp.swap('public.studio_form_check(jsonb)'::regprocedure, $q$'other_letter', 'offer_letter') then$q$,
  $q$'other_letter', 'offer_letter') and not coalesce(p_content ->> 'form_kind', '') = any (public.studio_question_forms()) then$q$, 'studio_question_forms');
-- a form of questions only has no wording of its own, so none can be lost without anyone noticing
select pg_temp.swap('public.studio_template_check(text, jsonb, uuid)'::regprocedure, $q$  if p_kind in ('document_template', 'form_template') and jsonb_array_length(p_content -> 'blocks') = 0 then$q$,
  $q$  /* QUESTIONS-ONLY */ if coalesce(p_content ->> 'form_kind', '') = any (public.studio_question_forms()) then
    if not p_content ? 'form' then raise exception 'The questions of the form are missing: bring in the current form first.' using errcode = '23514'; end if;
    if jsonb_array_length(p_content -> 'blocks') > 0 then raise exception 'This form keeps its own pages: only its questions are managed here.' using errcode = '23514'; end if;
  elsif p_kind in ('document_template', 'form_template') and jsonb_array_length(p_content -> 'blocks') = 0 then$q$, 'QUESTIONS-ONLY');

alter table public.studio_connections drop constraint if exists studio_connections_workflow_check;
-- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
alter table public.studio_connections add constraint studio_connections_workflow_check check (workflow in ('application_form', 'student_offer_letter', 'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter',
  'leave_letter', 'bank_address_letter', 'transcript_letter', 'scholarship_letter', 'other_letter', 'offer_letter', 'agency_agreement',
  'agent_application_form', 'agent_agreement', 'agent_referee_check_form', 'staff_registration_form'));
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure, $q$'offer_letter', 'agency_agreement']) then raise exception 'This workflow cannot be connected yet.'$q$,
  $q$'offer_letter', 'agency_agreement'] || public.studio_question_forms()) then raise exception 'This workflow cannot be connected yet.'$q$, '|| public.studio_question_forms()');
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure, $q$    update public.studio_connections set active = false, ended_at = now(), ended_note = 'Replaced by another connection'$q$,
  $q$    /* QUESTIONS-FIT */ if p_args ->> 'workflow' = any (public.studio_question_forms())
        and coalesce((select fv.content ->> 'form_kind' from public.studio_versions fv where fv.id = coalesce(v.id, public.studio_current_version(it.id))), '') <> p_args ->> 'workflow' then
      raise exception 'Pick the form with its questions: bring in the current form first.' using errcode = '23514';
    end if;
    update public.studio_connections set active = false, ended_at = now(), ended_note = 'Replaced by another connection'$q$, 'QUESTIONS-FIT');
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure, $q$    foreach v_part in array array['header_html', 'header_later_html', 'body_html', 'footer_html', 'title'] loop$q$,
  $q$    /* QUESTIONS-APPLY */ if c.workflow = any (public.studio_question_forms()) then
      if v.content ->> 'form_kind' is distinct from c.workflow or not v.content ? 'form' then raise exception 'The questions of this form belong to another kind of form, so it cannot be used here.' using errcode = '23514'; end if;
      select * into tpl from hr.sign_templates where id = public.studio_workflow_target(c.workflow) for update;
      if tpl.id is null then raise exception 'This form is not set up yet, so there is nothing to put the questions on.' using errcode = 'P0002'; end if;
      if c.applied_version = v.id and c.applied_target ->> 'template' = tpl.id::text and tpl.studio_version = v.id then
        update public.studio_connections set last_error = null, last_error_at = null where id = c.id and last_error is not null;
        return jsonb_build_object('template', tpl.id, 'template_version', tpl.version, 'already', true);
      end if;
      -- where the words of a renamed or removed question stand on the uploaded pages is found by the screen and checked by the live form's own rules
      v_vals := coalesce(hr.document_form_clean(c.workflow, (v.content -> 'form') || case when jsonb_typeof(p_args -> 'printed') = 'object' then jsonb_build_object('printed', p_args -> 'printed') else '{}'::jsonb end), 'null'::jsonb);
      if tpl.studio_version is null or v_vals is distinct from coalesce(tpl.form, 'null'::jsonb) then
        perform set_config('skyline.studio_apply', tpl.id::text, true), set_config('skyline.studio_version', v.id::text, true), set_config('skyline.studio_form', v_vals::text, true);
        update hr.sign_templates set version = version + 1, updated_at = now() where id = tpl.id returning * into tpl;
        perform set_config('skyline.studio_apply', '', true), set_config('skyline.studio_version', '', true), set_config('skyline.studio_form', '', true);
        insert into hr.sign_template_versions (template_id, version, snapshot, created_by) values (tpl.id, tpl.version, to_jsonb(tpl), me);
        v_out := '{}'::jsonb;
      else v_out := '{"same": true}'::jsonb; end if;
      update public.studio_connections set applied_version = v.id, applied_at = now(), applied_by = me, last_error = null, last_error_at = null,
        applied_target = jsonb_build_object('template', tpl.id, 'version', tpl.version, 'name', tpl.name) where id = c.id;
      insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail)
      values (c.tenant_id, c.item_id, v.id, 'apply', case when v_out ? 'same' then 'Nothing changes in the workflow' else '' end, jsonb_build_object('workflow', c.workflow, 'template', tpl.id, 'template_version', tpl.version) || v_out);
      return jsonb_build_object('template', tpl.id, 'template_version', tpl.version) || v_out;
    end if;
    foreach v_part in array array['header_html', 'header_later_html', 'body_html', 'footer_html', 'title'] loop$q$, 'QUESTIONS-APPLY');

/* ------------------------------------------------------------------ the staff registration form */
insert into hr.sign_templates (name, title, body, kind, audience, category, status, system_key, created_by)
select 'Staff registration form', 'Staff registration form', 'The form a new staff member fills in online. It has no PDF: the answers are kept on the employee record.', 'text', 'employee', 'other', 'active', 'staff_registration_form', '00000000-0000-0000-0000-000000000000'
where not exists (select 1 from hr.sign_templates where system_key = 'staff_registration_form' and deleted_at is null);

create table hr.staff_form_answers (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  template_id uuid not null references hr.sign_templates(id),
  version integer not null,
  form jsonb,
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  answers jsonb not null default '{}' check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 400000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table hr.staff_form_answers is 'STUDIO-FORMS-REST: the version of the staff registration form a person started with, and their answers to the questions SLIT added';
create index staff_form_answers_template on hr.staff_form_answers (template_id);
alter table hr.staff_form_answers enable row level security;
revoke all on hr.staff_form_answers from public, anon, authenticated;
select public.admin_view_attach('hr.staff_form_answers');

/* The answers a question's condition looks at: the added ones, and Skyline's own Yes / No and choice questions as the screen words them. */
create or replace function hr.staff_form_values(p hr.staff_profiles, p_answers jsonb) returns jsonb language sql stable set search_path = '' as $$
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the words the wizard shows for these answers (fixed rules STUDIO-FORMS-REST); no configurable value.
  select coalesce(p_answers, '{}'::jsonb) || jsonb_build_object('is_australian_citizen', case p.is_australian_citizen when true then 'Yes' when false then 'No' else '' end,
    'tax_residency', case p.tax_residency when 'resident' then 'Australian resident for tax purposes' when 'foreign' then 'Foreign resident' else '' end,
    'tax_free_threshold', initcap(coalesce(p.tax_free_threshold, '')), 'study_loan', initcap(coalesce(p.study_loan, ''))) $$;
/* The first added question that is not answered properly ('' = none). */
create or replace function hr.staff_form_problem(p hr.staff_profiles) returns text language plpgsql stable security definer set search_path = '' as $$
declare r hr.staff_form_answers; q jsonb; v jsonb; v_why text;
begin
  select * into r from hr.staff_form_answers where profile_id = p.id;
  if r.profile_id is null or jsonb_typeof(r.form -> 'added') is distinct from 'array' then return ''; end if;
  v := hr.staff_form_values(p, r.answers);
  for q in select value from jsonb_array_elements(r.form -> 'added') loop
    if q ? 'showIf' and not public.portal_condition_met(q -> 'showIf', v) then continue; end if;
    v_why := skyline_private.form_answer_problem(q, r.answers -> (q ->> 'key'), null, null);
    if v_why <> '' then return v_why || '.'; end if;
  end loop;
  return '';
end $$;
/* What the wizard and the employee page show of it. */
create or replace function hr.staff_form_json(p_profile uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  select jsonb_build_object('version', r.version, 'label', coalesce((select (s.snapshot ->> 'version_major') || '.' || (s.snapshot ->> 'version_minor') from hr.sign_template_versions s where s.template_id = r.template_id and s.version = r.version limit 1),
      -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
      (select t.version_major || '.' || t.version_minor from hr.sign_templates t where t.id = r.template_id and t.version = r.version)),
    'added', coalesce(r.form -> 'added', '[]'::jsonb), 'answers', r.answers) from hr.staff_form_answers r where r.profile_id = p_profile $$;
revoke all on function hr.staff_form_values(hr.staff_profiles, jsonb), hr.staff_form_problem(hr.staff_profiles), hr.staff_form_json(uuid) from public, anon, authenticated;

-- a person keeps the version they started with: taken when their documents link is first opened
create or replace function public.hr_svc_onboarding_open(p_token_hash text) returns jsonb language plpgsql security definer set search_path = 'public', 'hr', 'pg_temp' as $$
declare i hr.staff_invites;
begin
  i := hr.invite_resolve(p_token_hash, array['documents', 'reupload']);
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): a person keeps the version of the form they started with (fixed rules STUDIO-FORMS-REST); no configurable value.
  if i.purpose = 'documents' and i.used_at is null then
    insert into hr.staff_form_answers (profile_id, template_id, version, form)
    -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
    select i.profile_id, t.id, t.version, t.form from hr.sign_templates t where t.system_key = 'staff_registration_form' and t.status = 'active' and t.deleted_at is null limit 1
    on conflict (profile_id) do nothing;
  end if;
  return hr.staff_applicant_view(i);
end $$;
select pg_temp.swap('hr.staff_applicant_view(hr.staff_invites)'::regprocedure, $q$'isTrainer', hr.staff_is_trainer(p.id),$q$,
  $q$'isTrainer', hr.staff_is_trainer(p.id), 'form', case when i.purpose = 'documents' then hr.staff_form_json(p.id) end,$q$, 'staff_form_json');

create or replace function public.hr_svc_onboarding_answers_save(p_token_hash text, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare i hr.staff_invites; r hr.staff_form_answers; k record; q jsonb; v_why text; v jsonb;
begin
  i := hr.invite_for_write(p_token_hash, array['documents']);
  select * into r from hr.staff_form_answers where profile_id = i.profile_id for update;
  if r.profile_id is null or jsonb_typeof(p_answers) is distinct from 'object' or p_answers = '{}' then raise exception 'Nothing to save.' using errcode = '22023'; end if;
  v := r.answers;
  for k in select key, value from jsonb_each(p_answers) loop
    select x into q from jsonb_array_elements(case when jsonb_typeof(r.form -> 'added') = 'array' then r.form -> 'added' else '[]'::jsonb end) x where x ->> 'key' = k.key;
    if q is null or jsonb_typeof(k.value) <> 'string' then raise exception 'This question is not on your form.' using errcode = '22023'; end if;
    -- a question left empty may be saved; it is asked again on Submit
    -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
    v_why := skyline_private.form_answer_problem(q || '{"required": false}', k.value, null, null);
    if v_why <> '' then raise exception '%.', v_why using errcode = '22023'; end if;
    v := v || jsonb_build_object(k.key, btrim(k.value #>> '{}'));
  end loop;
  update hr.staff_form_answers set answers = v, updated_at = now() where profile_id = i.profile_id;
  return hr.staff_applicant_view(i);
end $$;
revoke all on function public.hr_svc_onboarding_answers_save(text, jsonb) from public, anon, authenticated;
grant execute on function public.hr_svc_onboarding_answers_save(text, jsonb) to service_role;

select pg_temp.swap('public.hr_svc_onboarding_submit(text)'::regprocedure, $q$  if v_problem is not null then raise exception '%', v_problem->>'message' using errcode = '23514'; end if;$q$,
  $q$  if v_problem is not null then raise exception '%', v_problem->>'message' using errcode = '23514'; end if;
  -- rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the questions SLIT added are answered before submitting (fixed rules STUDIO-FORMS-REST); no configurable value.
  if hr.staff_form_problem(p) <> '' then raise exception '%', hr.staff_form_problem(p) using errcode = '23514'; end if;$q$, 'staff_form_problem');
select pg_temp.swap('public.hr_admin_staff_detail(uuid)'::regprocedure, $q$'hasAccount', p.auth_user_id is not null,$q$,
  $q$'hasAccount', p.auth_user_id is not null, 'registrationForm', hr.staff_form_json(p.id),$q$, 'registrationForm');
select pg_temp.swap('hr.staff_anonymise(uuid)'::regprocedure, $q$ delete from hr.employee_bank where profile_id = p_profile;$q$,
  $q$ delete from hr.employee_bank where profile_id = p_profile;
 update hr.staff_form_answers set answers = '{}'::jsonb where profile_id = p_profile;$q$, 'staff_form_answers');

/* ------------------------------------------------------------------ the parent / guardian reads the same policies as the student */
do $do$
declare v text := replace(pg_get_functiondef('public.application_form_policies(uuid)'::regprocedure), chr(13), ''); n text;
begin
  n := regexp_replace(v, $r$\n  if auth\.uid\(\) is null or not \([^\n]*You cannot see this application[^\n]*$r$, '');
  if n = v then raise exception 'STUDIO-FORMS-REST anchor not found: application_form_policies'; end if;
  execute replace(n, 'FUNCTION public.application_form_policies(p_application uuid)', 'FUNCTION skyline_private.application_form_policies(p_application uuid)');
end $do$;
revoke all on function skyline_private.application_form_policies(uuid) from public, anon, authenticated;
create or replace function public.application_form_policies(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (public.portal_is_slit_admin() or public.portal_can_access_application(p_application)) then raise exception 'You cannot see this application' using errcode = '42501'; end if;
  return skyline_private.application_form_policies(p_application);
end $$;
select pg_temp.swap('public.portal_guardian_open(text)'::regprocedure, $q$'declarations', public.portal_application_declarations())$q$,
  $q$'declarations', public.portal_application_declarations(),
    -- only after the emailed code is confirmed
    'policies', case when g.verified_until > clock_timestamp() then skyline_private.application_form_policies(a.id) else '[]'::jsonb end)$q$, 'application_form_policies');
drop function pg_temp.swap(regprocedure, text, text, text);
notify pgrst, 'reload schema';
