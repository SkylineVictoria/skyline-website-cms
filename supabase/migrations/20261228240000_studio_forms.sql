-- STUDIO-FORMS (owner 2026-12-28, "Integrate Studio with Existing Frontend Forms and PDF Forms"): a Document Studio form also holds the
-- questions of the online form, and publishing it gives the live form its questions and its PDF wording as ONE new version.
--   Nothing new is invented: the questions are the same FormDelta as hr.sign_templates.form, checked by hr.document_form_clean (which keeps
--   the protected questions), applied by public.studio_docs('apply') through the same save as Documents & Signatures, and pinned to each
--   application by skyline_private.application_form_pin as before.
--   1. hr.sign_templates.studio_version: the exact Document Studio version a live version came from (kept in every stored version; cleared
--      by itself when the content is changed any other way, so it never names a version the content did not come from).
--   2. A Studio form's questions are checked when it is saved, with the reasons a protected question stays.
--   3. connect: a form template too, and only where its questions fit. apply: questions and wording in one update; the same version again,
--      or a version that changes nothing, makes no new live version. apply_failed: the real error is kept on the connection.
--   4. While a live form is connected, its content is changed from Document Studio only (trigger; the screens only follow it).
--   5. application_form_info also names the Studio version, its parts and the moves between versions; application_form_policies gives the
--      policies of the application's own version, so the online form shows the same text as its PDF.
-- An application, a signature or a stored PDF is never changed here. AVETMISS: no reported value or its check changes.
-- Later migrations that change a connected document must first run: select set_config('skyline.studio_apply', '<template id>', true).
-- Down: drop trigger a_a_studio_managed on hr.sign_templates; drop the two new functions, the column and the two studio_connections columns;
--   recreate studio_template_check, studio_docs and application_form_info from the migrations before this one.
-- rules-register: STUDIO-FORMS (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

alter table hr.sign_templates add column studio_version uuid references public.studio_versions(id);
comment on column hr.sign_templates.studio_version is 'STUDIO-FORMS: the Document Studio version this version was published from (null = made in Documents & Signatures)';
create index sign_templates_studio_version on hr.sign_templates (studio_version) where studio_version is not null;
alter table public.studio_connections add column last_error text, add column last_error_at timestamptz;
comment on column public.studio_connections.last_error is 'STUDIO-FORMS: why the last attempt to put a version in use failed (null = none since the last success)';

/* ------------------------------------------------------------------ a connected live form is changed from Document Studio only */
create or replace function hr.sign_templates_studio_managed() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text; v_form text;
  v_changed boolean := (new.title, new.body, new.body_html, new.header_html, new.header_later_html, new.footer_html) is distinct from (old.title, old.body, old.body_html, old.header_html, old.header_later_html, old.footer_html);
begin
  if current_setting('skyline.studio_apply', true) = old.id::text then  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio and keeps its protected questions (fixed rules STUDIO-FORMS); no configurable value.
    -- the questions join the update that makes the new version, so the form and the PDF are one version
    if new.version is distinct from old.version then
      v_form := current_setting('skyline.studio_form', true);
      if coalesce(v_form, '') <> '' then new.form := nullif(v_form::jsonb, 'null'::jsonb); end if;
      new.studio_version := nullif(current_setting('skyline.studio_version', true), '')::uuid;
    end if;
    return new;
  end if;
  new.studio_version := old.studio_version;
  if v_changed or new.form is distinct from old.form or new.status is distinct from old.status or new.deleted_at is distinct from old.deleted_at or new.is_default is distinct from old.is_default
     or new.category is distinct from old.category or new.use_letterhead is distinct from old.use_letterhead then
    select i.name into v_name from public.studio_connections c join public.studio_items i on i.id = c.item_id
     where c.active and c.applied_version is not null and c.applied_target ->> 'template' = old.id::text limit 1;  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio and keeps its protected questions (fixed rules STUDIO-FORMS); no configurable value.
    if found then
      raise exception '"%" is managed in Document Studio (%). Change it there, or end its connection under Connected automations first.', old.name, v_name using errcode = '23514', hint = 'studio_managed';
    end if;
    if v_changed or new.form is distinct from old.form then new.studio_version := null; end if;
  end if;
  return new;
end $$;
revoke all on function hr.sign_templates_studio_managed() from public, anon, authenticated;
-- before the other triggers (they run by name): the version label and the letter questions see the new questions
create trigger a_a_studio_managed before update on hr.sign_templates for each row execute function hr.sign_templates_studio_managed();

/* ------------------------------------------------------------------ helpers */
/* The live document a workflow uses: its default, or its only active one. */
create or replace function public.studio_workflow_target(p_workflow text) returns uuid language sql stable security definer set search_path = '' as $$
  select t.id from hr.sign_templates t where t.category = p_workflow and t.status = 'active' and t.deleted_at is null  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio and keeps its protected questions (fixed rules STUDIO-FORMS); no configurable value.
     and (t.is_default or (select count(*) from hr.sign_templates x where x.category = p_workflow and x.status = 'active' and x.deleted_at is null) = 1)  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio and keeps its protected questions (fixed rules STUDIO-FORMS); no configurable value.
   order by t.is_default desc limit 1 $$;
revoke all on function public.studio_workflow_target(text) from public, anon, authenticated;

/* The questions of a Studio form are checked by the live form's own rules; the reason is raised in plain words. */
create or replace function public.studio_form_check(p_content jsonb) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not p_content ? 'form' then return; end if;
  if jsonb_typeof(p_content -> 'form') is distinct from 'object' then raise exception 'The questions of the form are not valid.' using errcode = '23514'; end if;
  if coalesce(p_content ->> 'form_kind', '') not in ('application_form', 'student_offer_letter', 'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter', 'leave_letter', 'bank_address_letter', 'transcript_letter', 'other_letter', 'offer_letter') then  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio and keeps its protected questions (fixed rules STUDIO-FORMS); no configurable value.
    raise exception 'Say which form these questions belong to: bring in the current form first.' using errcode = '23514';
  end if;
  perform hr.document_form_clean(p_content ->> 'form_kind', p_content -> 'form');
end $$;
revoke all on function public.studio_form_check(jsonb) from public, anon, authenticated;

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text, p_tag text) returns void language plpgsql as $s$
declare v text := replace(pg_get_functiondef(p_fn), chr(13), ''); n text;
begin
  if position(p_tag in v) > 0 then return; end if;
  n := replace(v, p_old, p_new);
  if n = v then raise exception 'STUDIO-FORMS anchor not found in %: %', p_fn, p_tag; end if;
  execute n;
end $s$;

select pg_temp.swap('public.studio_template_check(text, jsonb, uuid)'::regprocedure, $q$  if p_kind = 'email_template' then$q$,
  $q$  perform public.studio_form_check(p_content); /* STUDIO-FORMS */
  if p_kind = 'email_template' then$q$, 'STUDIO-FORMS');

/* ------------------------------------------------------------------ connecting */
-- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure, $q$it.kind <> 'document_template' or it.status$q$, $q$it.kind not in ('document_template', 'form_template') or it.status$q$, $q$it.kind not in ('document_template', 'form_template') or$q$);
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure, $q$    update public.studio_connections set active = false, ended_at = now(), ended_note = 'Replaced by another connection'$q$,
  $q$    /* FORM-FITS */ if exists (select 1 from public.studio_versions fv where fv.id = coalesce(v.id, public.studio_current_version(it.id)) and fv.content ? 'form' and fv.content ->> 'form_kind' <> p_args ->> 'workflow') then
      raise exception 'The questions of this form belong to another kind of form, so it cannot be used here.' using errcode = '23514';
    end if;
    update public.studio_connections set active = false, ended_at = now(), ended_note = 'Replaced by another connection'$q$, 'FORM-FITS');

/* ------------------------------------------------------------------ putting a version in use */
select pg_temp.swap('public.studio_docs(text, jsonb)'::regprocedure, $q$        if not v_tok = any(public.studio_workflow_tokens(c.workflow)) and not ($q$,
  $q$        /* FORM-TOKENS */ continue when c.workflow <> 'application_form' and v_tok like 'x\_%' and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v.content #> '{form,added}') = 'array' then v.content #> '{form,added}' else '[]'::jsonb end) q where q ->> 'key' = v_tok);
        if not v_tok = any(public.studio_workflow_tokens(c.workflow)) and not ($q$, 'FORM-TOKENS');
do $do$
declare v text := replace(pg_get_functiondef('public.studio_docs(text, jsonb)'::regprocedure), chr(13), ''); a integer; z integer;
  v_from constant text := '    select * into tpl from hr.sign_templates where category = c.workflow'; v_to constant text := '    update public.studio_connections set applied_version = v.id, applied_at = now(), applied_by = me,';
begin
  if position('FORM-APPLY' in v) > 0 then return; end if;
  a := position(v_from in v); z := position(v_to in v);
  if a = 0 or z = 0 or z < a then raise exception 'STUDIO-FORMS anchor not found: apply'; end if;
  v := left(v, a - 1) || $q$    /* FORM-APPLY */ select * into tpl from hr.sign_templates where id = public.studio_workflow_target(c.workflow) for update;
    -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
    if tpl.id is null then raise exception 'This workflow has no default template in Documents & Signatures to update: make one the default there first.' using errcode = 'P0002'; end if;
    -- the same version again (a second click, a retry): what is live stays as it is
    if c.applied_version = v.id and c.applied_target ->> 'template' = tpl.id::text and c.applied_target ->> 'version' = tpl.version::text then
      update public.studio_connections set last_error = null, last_error_at = null where id = c.id and last_error is not null;
      return jsonb_build_object('template', tpl.id, 'template_version', tpl.version, 'already', true);
    end if;
    v_vals := case when v.content ? 'form' then coalesce(hr.document_form_clean(hr.document_form_kind(tpl.system_key, tpl.category), v.content -> 'form'), 'null'::jsonb) end;
    -- nothing the live form shows or asks is different: it keeps its version
    if (coalesce(nullif(btrim(p_args ->> 'title'), ''), tpl.title), nullif(btrim(coalesce(p_args ->> 'header_html', '')), ''), nullif(btrim(coalesce(p_args ->> 'header_later_html', '')), ''), p_args ->> 'body_html', nullif(btrim(coalesce(p_args ->> 'footer_html', '')), ''), false)
         is not distinct from (tpl.title, tpl.header_html, tpl.header_later_html, tpl.body_html, tpl.footer_html, tpl.use_letterhead)
       and (v_vals is null or v_vals is not distinct from coalesce(tpl.form, 'null'::jsonb)) and tpl.studio_version is not null then
      update public.studio_connections set applied_version = v.id, applied_at = now(), applied_by = me, last_error = null, last_error_at = null,
        applied_target = jsonb_build_object('template', tpl.id, 'version', tpl.version, 'name', tpl.name) where id = c.id;
      insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (c.tenant_id, c.item_id, v.id, 'apply', 'Nothing changes in the workflow', jsonb_build_object('workflow', c.workflow, 'template', tpl.id, 'template_version', tpl.version, 'same', true));
      return jsonb_build_object('template', tpl.id, 'template_version', tpl.version, 'same', true);
    end if;
    perform set_config('skyline.studio_apply', tpl.id::text, true), set_config('skyline.studio_version', v.id::text, true), set_config('skyline.studio_form', coalesce(v_vals::text, ''), true);
    update hr.sign_templates set header_later_html = nullif(btrim(coalesce(p_args ->> 'header_later_html', '')), ''), use_letterhead = false where id = tpl.id;
    v_out := public.signing_admin('template_save', tpl.id, jsonb_build_object('name', tpl.name, 'title', coalesce(nullif(btrim(p_args ->> 'title'), ''), tpl.title),
      'category', tpl.category, 'audience', tpl.audience, 'roles', tpl.roles, 'fields', tpl.fields, 'signing_mode', tpl.signing_mode,
      'expiry_days', tpl.expiry_days, 'reminder_days', tpl.reminder_days, 'expected_version', tpl.version,
      'header_html', coalesce(p_args ->> 'header_html', ''), 'footer_html', coalesce(p_args ->> 'footer_html', ''), 'body_html', p_args ->> 'body_html'));
    perform set_config('skyline.studio_apply', '', true), set_config('skyline.studio_version', '', true), set_config('skyline.studio_form', '', true);
    if v_vals is not null and exists (select 1 from hr.sign_templates x where x.id = tpl.id and coalesce(x.form, 'null'::jsonb) is distinct from v_vals) then
      raise exception 'A question does not stand in the wording, or the wording asks one the form does not have. Nothing was changed.' using errcode = '23514';
    end if;
$q$ || replace(substr(v, z), 'applied_version = v.id, applied_at = now(), applied_by = me,', 'applied_version = v.id, applied_at = now(), applied_by = me, last_error = null, last_error_at = null,');
  v := replace(v, $q$  -- The catalogue values of one application$q$, $q$  -- the real reason a version could not be put in use, kept until it works; the live form stays as it was
  if p_action = 'apply_failed' then
    select * into c from public.studio_connections where id = (p_args ->> 'connection')::uuid and active and public.tenant_scope(tenant_id) for update;
    if c.id is null then raise exception 'This connection was not found.' using errcode = 'P0002'; end if;
    update public.studio_connections set last_error = left(coalesce(nullif(v_note, ''), 'It did not work.'), 1000), last_error_at = now() where id = c.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail)
    values (c.tenant_id, c.item_id, (select x.id from public.studio_versions x where x.id = (p_args ->> 'version')::uuid and x.item_id = c.item_id), 'apply_failed', v_note, jsonb_build_object('workflow', c.workflow));
    return jsonb_build_object('ok', true);
  end if;

  -- The catalogue values of one application$q$);
  if position('apply_failed' in v) = 0 then raise exception 'STUDIO-FORMS anchor not found: apply_failed'; end if;
  execute v;
end $do$;
drop function pg_temp.swap(regprocedure, text, text, text);

/* ------------------------------------------------------------------ what an application was made with */
/* The Studio version behind the live version an application is pinned to (null = made outside Document Studio, or not recorded). */
create or replace function skyline_private.application_studio_version(p_application uuid) returns uuid language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
  select coalesce((select (s.snapshot ->> 'studio_version')::uuid from hr.sign_template_versions s where s.template_id = (a.data #>> '{form,template}')::uuid and s.version = (a.data #>> '{form,version}')::integer limit 1),
    (select t.studio_version from hr.sign_templates t where t.id = (a.data #>> '{form,template}')::uuid and t.version = (a.data #>> '{form,version}')::integer),
    -- a version put in use before this migration: the log names the live version it made
    -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
    (select e.version_id from public.studio_events e where e.action = 'apply' and e.detail ->> 'template' = a.data #>> '{form,template}' and e.detail ->> 'template_version' = a.data #>> '{form,version}' order by e.at limit 1))
    from public.enrollment_applications a where a.id = p_application $$;
revoke all on function skyline_private.application_studio_version(uuid) from public, anon, authenticated;

do $do$
declare v text := replace(pg_get_functiondef('public.application_form_info(uuid)'::regprocedure), chr(13), ''); n text;
begin
  n := replace(v, $q$'next', t.form)$q$, $q$'next', t.form)
    -- STUDIO-FORMS: for an Admin, the exact Document Studio version, what it is made of, who published it, and the moves between versions
    || case when public.cms_is_admin() then jsonb_build_object('runtime', (a.data -> 'form') - 'fields',
      'studio', (select jsonb_build_object('item', i.id, 'name', i.name, 'version', v.id, 'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision),
          -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
          'published_at', v.created_at, 'published_by', (select u.name from public.cms_users u where u.auth_user_id = coalesce(v.reviewed_by, v.created_by) limit 1),
          'applied_at', (select min(e.at) from public.studio_events e where e.version_id = v.id and e.action = 'apply'),
          -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
          'parts', (select coalesce(jsonb_agg(p order by p ->> 'role'), '[]') from jsonb_array_elements(public.studio_graph(v.id)) p where p ->> 'kind' in ('policy', 'clause', 'declaration', 'letterhead', 'header', 'footer')))
        from public.studio_versions v join public.studio_items i on i.id = v.item_id where v.id = skyline_private.application_studio_version(a.id)),
      'moves', (select coalesce(jsonb_agg(jsonb_build_object('at', l.created_at, 'by', l.actor_name, 'from', l.detail ->> 'from', 'to', l.detail ->> 'to') order by l.created_at), '[]') from public.portal_audit_log l where l.application_id = a.id and l.action = 'form_version_moved'))
      else '{}'::jsonb end$q$);
  if n = v then raise exception 'STUDIO-FORMS anchor not found: application_form_info'; end if;
  execute n;
end $do$;

/* The policies of the form version an application was started with, word for word as its PDF prints them. */
create or replace function public.application_form_policies(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p record; k text; v_html text; v_out jsonb := '[]'; v_org jsonb;
begin
  if auth.uid() is null or not (public.portal_is_slit_admin() or public.portal_can_access_application(p_application)) then raise exception 'You cannot see this application' using errcode = '42501'; end if;
  for p in select x.name, x.number, v.content ->> 'html' as html
      from (select distinct e ->> 'version' as version, e ->> 'name' as name, e ->> 'number' as number from jsonb_array_elements(public.studio_graph(skyline_private.application_studio_version(p_application))) e
             -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
             where e ->> 'kind' = 'policy' and e ->> 'role' !~ 'relies on') x join public.studio_versions v on v.id = x.version::uuid order by x.name loop
    v_html := p.html; v_org := coalesce(v_org, public.studio_organisation_values());
    for k in select public.studio_tokens(p.html) loop
      v_html := regexp_replace(v_html, '\{\{\s*' || replace(k, '.', '\.') || '\s*(\|[^{}]*)?\}\}', replace(case when k in ('document.version', 'document_version', 'policy_version', 'version_number') then p.number  -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio and keeps its protected questions (fixed rules STUDIO-FORMS); no configurable value.
        else coalesce(v_org ->> k, '') end, '\', '\\'), 'gi');
    end loop;
    v_out := v_out || jsonb_build_object('name', p.name, 'number', p.number, 'html', v_html);
  end loop;
  return v_out;
end $$;
revoke all on function public.application_form_policies(uuid) from public, anon;
grant execute on function public.application_form_policies(uuid) to authenticated;
notify pgrst, 'reload schema';
