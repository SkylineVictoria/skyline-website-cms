-- DYNAMIC-DOCUMENTS (owner 2026-12-24): a new version of a document can add, remove or change fields; the form, the flow and the PDF follow it.
-- The form is kept on the document itself as what differs from Skyline's own form (hr.sign_templates.form, null = Skyline's form as it is),
-- so every saved version, restore and version label carries the form and the PDF together. An application keeps the version it was started
-- with in data.form. Release 2: the shared engine and the enrolment form.
-- form = {"removed": [names], "changed": {name: {"label"?, "help"?, "required"?}}, "added": [{"key","label","type","choices"?,"required","help"?,"step","by","showIf"?,"link"?}]}
-- rules-register: DYNAMIC-DOCUMENTS

alter table hr.sign_templates add column form jsonb, add column form_note jsonb;
comment on column hr.sign_templates.form is 'DYNAMIC-DOCUMENTS: fields added to, removed from or changed on Skyline''s own form (null = as it is)';
comment on column hr.sign_templates.form_note is 'DYNAMIC-DOCUMENTS: how this version came about: the file, its SHA-256 and the confirmed changes';

/* When this went live: an application started before it prints the version of that moment. */
create table skyline_private.document_form_start (one boolean primary key default true check (one), at timestamptz not null);
insert into skyline_private.document_form_start(at) values (clock_timestamp());
revoke all on skyline_private.document_form_start from public, anon, authenticated;
alter table skyline_private.document_form_start enable row level security;
select public.admin_view_attach('skyline_private.document_form_start');

/* ------------------------------------------------------------------ what may change */
/* Why a question of Skyline's own form stays ('' = it may be removed or made optional). */
create or replace function hr.document_field_reason(p_category text, p_name text) returns text language sql immutable set search_path = '' as $$
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): the fields a form keeps because something needs them; no configurable value.
  select case
    when p_category <> 'application_form' then 'Skyline fills or needs it'
    when p_name in ('place_of_birth', 'visa_grant_number', 'ec_relationship', 'rpl', 'credit_upload', 'oshc_docs', 'oshc_start_date', 'hear_about') then ''
    when p_name in ('title', 'first_name', 'middle_name', 'last_name') then 'the student record, the USI and certificates need the name'
    when p_name in ('dob', 'gender') then 'the USI, government reporting (AVETMISS) and the under 18 check need it'
    when p_name in ('email', 'confirm_email', 'mobile') then 'the student is contacted and signs in with it'
    when p_name in ('ec_name', 'ec_phone', 'ec_in_au') then 'SLIT must be able to contact someone in an emergency'
    when p_name like 'passport\_%' or p_name in ('citizenship', 'nationality', 'birth_country') then 'the CoE, the USI and government reporting need it'
    when p_name like 'visa\_%' or p_name = 'holds_visa' then 'the visa check, CoE and VoE need it'
    when p_name like 'usi%' or p_name = 'has_usi' then 'the USI is checked and reported'
    when p_name like 'au\_%' or p_name like 'ov\_%' or p_name = 'address_type' then 'letters and government reporting (AVETMISS) need the address'
    when p_name like 'english\_%' then 'the entry requirement check needs it'
    when p_name in ('language_home', 'language_other', 'language_code', 'atsi', 'disability', 'employment', 'school_level', 'year_completed', 'secondary_enrolled', 'prior_ed', 'study_reason')
      or p_name like 'academic\_%' or p_name like 'prior\_%' then 'government reporting (AVETMISS) needs it'
    when p_name in ('courses_of_interest', 'preferred_intake') then 'the offer, the fees and the class placement need it'
    when p_name like 'oshc\_%' then 'overseas students must have health cover (CoE)'
    when p_name in ('via_agent') or p_name like 'agent\_%' then 'the agent''s commission needs it'
    when p_name like 'declaration%' or p_name in ('digital_signature', 'checklist') then 'the application is signed with it'
    else 'Skyline does not have this question' end $$;

/* Why a detail a document fills in stays ('' = a new version may leave it out). */
create or replace function hr.document_detail_reason(p_need text) returns text language sql immutable set search_path = '' as $$
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): the details a document in use keeps because something needs them; no configurable value.
  select case
    -- the institute's own letterhead details and the page numbers come from the letterhead, not from the person
    when lower(p_need) ~ '^[{\[ ]*(institute|page)[.]' then ''
    when p_need like 'signer role %' or p_need like 'a % field for %' then 'it is signed there'
    when p_need = 'taking a payment' then 'the payment needs it'
    when lower(p_need) ~ '(signature|declaration|sign_|signed|initial)' then 'it is signed there'
    when lower(p_need) ~ '(fee|amount|price|deposit|discount|gst|total|payment|instal|commission|salary|pay|rate|hour|bank|bsb|abn|refund|scholarship)' then 'payment needs it'
    when lower(p_need) ~ '(answers|course|qualification|unit|intake|start|commence|end_date|finish|duration|coe|voe|study)' then 'the course, intake, CoE or VoE needs it'
    when lower(p_need) ~ '(passport|visa|usi|birth|dob)' then 'it identifies the person'
    when lower(p_need) ~ '(name|email|phone|mobile|address|contact|reference|link|url|code)' then 'the person is named or contacted with it'
    else '' end $$;

/* The facts of a form: a change to one of them is a major version (labels and help are wording, minor). */
create or replace function hr.document_form_facts(p_form jsonb) returns setof text language sql immutable set search_path = '' as $$
  select 'form added ' || concat_ws('|', f->>'key', f->>'type', coalesce(f->>'required', 'false'), f->>'by', f->>'step', f->>'link', f->'choices', f->'showIf')
    from jsonb_array_elements(case when jsonb_typeof(p_form->'added') = 'array' then p_form->'added' else '[]'::jsonb end) f
  union all
  select 'form removed ' || r from jsonb_array_elements_text(case when jsonb_typeof(p_form->'removed') = 'array' then p_form->'removed' else '[]'::jsonb end) r
  union all
  select 'form required ' || c.key || ' ' || (c.value->>'required')
    from jsonb_each(case when jsonb_typeof(p_form->'changed') = 'object' then p_form->'changed' else '{}'::jsonb end) c where c.value ? 'required' $$;

/* A form as sent by the screen is checked and trimmed; the reason it cannot be saved is raised in plain words. */
create or replace function hr.document_form_clean(p_category text, p_form jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare f jsonb; c record; v_removed jsonb := '[]'; v_changed jsonb := '{}'; v_added jsonb := '[]'; v_keys text[] := '{}'; v_one jsonb; v_why text; v_name text; v_label text; v_choices jsonb;
begin
  if p_form is null or jsonb_typeof(p_form) = 'null' then return null; end if;
  if jsonb_typeof(p_form) <> 'object' or octet_length(p_form::text) > 200000 then raise exception 'The form is not valid' using errcode = '22023'; end if;
  for v_name in select distinct x from jsonb_array_elements_text(coalesce(p_form->'removed', '[]')) x order by 1 loop
    v_why := hr.document_field_reason(p_category, v_name);
    if v_why <> '' then
      raise exception '"%" cannot be removed: %.', coalesce(nullif(p_form->'names'->>v_name, ''), replace(v_name, '_', ' ')), v_why using errcode = '23514', hint = 'protected_field';
    end if;
    v_removed := v_removed || to_jsonb(v_name);
  end loop;
  for c in select key, value from jsonb_each(coalesce(p_form->'changed', '{}')) order by key loop
    if v_removed ? c.key then continue; end if;
    v_one := '{}';
    if nullif(btrim(c.value->>'label'), '') is not null then v_one := v_one || jsonb_build_object('label', left(btrim(c.value->>'label'), 200)); end if;
    if c.value ? 'help' then v_one := v_one || jsonb_build_object('help', left(btrim(coalesce(c.value->>'help', '')), 500)); end if;
    if jsonb_typeof(c.value->'required') = 'boolean' then
      v_why := hr.document_field_reason(p_category, c.key);
      if not (c.value->>'required')::boolean and v_why <> '' then
        raise exception '"%" cannot be made optional: %.', coalesce(nullif(p_form->'names'->>c.key, ''), replace(c.key, '_', ' ')), v_why using errcode = '23514', hint = 'protected_field';
      end if;
      -- a question Skyline leaves optional is only made required where the form can ask for it (a new question can always be added)
      if (c.value->>'required')::boolean and p_category = 'application_form' and c.key not in ('place_of_birth', 'ec_relationship', 'oshc_start_date')
        and not exists (select 1 from jsonb_array_elements(public.portal_required_schema()) s, jsonb_array_elements(s->'fields') q where q->>'name' = c.key) then
        raise exception '"%" cannot be made required. Add a new question instead.', coalesce(nullif(p_form->'names'->>c.key, ''), replace(c.key, '_', ' ')) using errcode = '22023';
      end if;
      v_one := v_one || jsonb_build_object('required', (c.value->>'required')::boolean);
    end if;
    if v_one <> '{}' then v_changed := v_changed || jsonb_build_object(c.key, v_one); end if;
  end loop;
  if jsonb_typeof(coalesce(p_form->'added', '[]')) <> 'array' or jsonb_array_length(coalesce(p_form->'added', '[]')) > 100 then raise exception 'A form can have up to 100 added fields' using errcode = '22023'; end if;
  for f in select value from jsonb_array_elements(coalesce(p_form->'added', '[]')) loop
    v_label := left(btrim(coalesce(f->>'label', '')), 200);
    if v_label = '' then raise exception 'Give every new field a label' using errcode = '22023'; end if;
    if coalesce(f->>'key', '') !~ '^x_[a-z]([a-z_]{0,48}[a-z])?$' or f->>'key' like '%\_\_%' or f->>'key' = any (v_keys) then raise exception '"%" needs its own name', v_label using errcode = '22023'; end if;
    if coalesce(f->>'type', '') not in ('text', 'long_text', 'number', 'date', 'yes_no', 'choice', 'file', 'signature') then raise exception 'Choose the type of "%"', v_label using errcode = '22023'; end if;
    if coalesce(f->>'by', '') not in ('student', 'agent', 'staff') then raise exception 'Choose who fills in "%"', v_label using errcode = '22023'; end if;
    if nullif(btrim(coalesce(f->>'step', '')), '') is null then raise exception 'Choose the step of "%"', v_label using errcode = '22023'; end if;
    v_choices := null;
    if f->>'type' = 'choice' then
      select jsonb_agg(distinct_x order by n) into v_choices from (select left(btrim(x), 200) distinct_x, min(o) n from jsonb_array_elements_text(case when jsonb_typeof(f->'choices') = 'array' then f->'choices' else '[]'::jsonb end) with ordinality z(x, o) where btrim(x) <> '' group by 1) q;
      if coalesce(jsonb_array_length(v_choices), 0) < 2 then raise exception '"%" needs at least two choices', v_label using errcode = '22023'; end if;
    end if;
    -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): what a new field may be linked to; money, reporting, signing and approvals are never offered.
    if coalesce(f->>'link', '') not in ('', 'preferred_name', 'alternative_email', 'phone', 'ec_email') then
      raise exception '"%" can only be stored and printed, or linked to a student contact detail', v_label using errcode = '22023';
    end if;
    if f->>'link' <> '' and p_category <> 'application_form' then raise exception '"%" can only be stored and printed here', v_label using errcode = '22023'; end if;
    v_one := jsonb_strip_nulls(jsonb_build_object('key', f->>'key', 'label', v_label, 'type', f->>'type', 'choices', v_choices, 'required', coalesce((f->>'required')::boolean, false),
      'help', nullif(left(btrim(coalesce(f->>'help', '')), 500), ''), 'step', left(btrim(f->>'step'), 80), 'by', f->>'by', 'link', nullif(f->>'link', '')));
    if nullif(f->'showIf'->>'field', '') is not null then
      if jsonb_typeof(f->'showIf'->'equals') is distinct from 'array' or jsonb_array_length(f->'showIf'->'equals') = 0 then raise exception 'Choose the answer that shows "%"', v_label using errcode = '22023'; end if;
      if f->'showIf'->>'field' = f->>'key' or v_removed ? (f->'showIf'->>'field') then raise exception '"%" is shown by a question that is not on the form', v_label using errcode = '22023'; end if;
      if f->'showIf'->>'field' like 'x\_%' and not exists (select 1 from jsonb_array_elements(p_form->'added') o where o->>'key' = f->'showIf'->>'field') then
        raise exception '"%" is shown by a question that is not on the form', v_label using errcode = '22023';
      end if;
      v_one := v_one || jsonb_build_object('showIf', jsonb_build_object('field', f->'showIf'->>'field', 'equals', f->'showIf'->'equals'));
    end if;
    v_keys := v_keys || (f->>'key'); v_added := v_added || jsonb_build_array(v_one);
  end loop;
  if v_removed = '[]' and v_changed = '{}' and v_added = '[]' then return null; end if;
  return jsonb_build_object('removed', v_removed, 'changed', v_changed, 'added', v_added);
end $$;

/* ------------------------------------------------------------------ versions, restore, keeping what is needed */
do $$
declare v text; n text;
begin
  -- the version label: a changed field is a major version
  v := replace(pg_get_functiondef('hr.sign_template_details(hr.sign_templates)'::regprocedure), chr(13), '');
  n := replace(v, 'regexp_matches(src.s, ''\[([A-Z][A-Za-z0-9 ]{1,40})\]'', ''g'') m' || chr(10), 'regexp_matches(src.s, ''\[([A-Z][A-Za-z0-9 ]{1,40})\]'', ''g'') m' || chr(10) || '    union' || chr(10) || '    select hr.document_form_facts(t.form)' || chr(10));
  if n = v then raise exception 'anchor: sign_template_details'; end if; execute n;
  -- restore and copy carry the form (written before the label is worked out)
  v := replace(pg_get_functiondef('hr.signing_admin_core(text,uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'source_pages = coalesce((v_snapshot->>''source_pages'')::integer, source_pages),' || chr(10) || '    version = version + 1, updated_at = now() where id = p_id returning * into t;',
    'source_pages = coalesce((v_snapshot->>''source_pages'')::integer, source_pages),' || chr(10)
    || '    form = hr.document_form_clean(coalesce(v_snapshot->>''category'', category), v_snapshot->''form''), form_note = jsonb_build_object(''restoredFrom'', (p_data->>''version'')::integer),' || chr(10)
    || '    version = version + 1, updated_at = now() where id = p_id returning * into t;');
  if n = v then raise exception 'anchor: template_restore'; end if; execute n;
  v := replace(pg_get_functiondef('public.signing_admin(text,uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'payment_description = s.payment_description, payment_timing = s.payment_timing', 'payment_description = s.payment_description, payment_timing = s.payment_timing, form = s.form');
  if n = v then raise exception 'anchor: template_duplicate'; end if; v := n;
  -- two people editing: the second is told, nothing is overwritten
  n := replace(v, ' if p_action = ''template_save'' then' || chr(10) || '  v_kind :=', ' if p_action in (''template_save'', ''template_restore'') and nullif(p_data->>''expected_version'', '''') is not null then' || chr(10)
    || '  perform hr.document_version_check(p_id, (p_data->>''expected_version'')::integer);' || chr(10) || ' end if;' || chr(10) || ' if p_action = ''template_save'' then' || chr(10) || '  v_kind :=');
  if n = v then raise exception 'anchor: template_save'; end if; execute n;
end $$;

create or replace function hr.document_version_check(p_id uuid, p_expected integer) returns void language plpgsql security definer set search_path = '' as $$
declare t hr.sign_templates; v_who text;
begin
  select * into t from hr.sign_templates where id = p_id and deleted_at is null for update;
  if not found or t.version = p_expected then return; end if;
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_who from hr.sign_template_versions v left join public.cms_users u on u.auth_user_id = v.created_by where v.template_id = p_id and v.version = t.version;
  raise exception 'Version %.% was saved%, while you were working. Nothing was overwritten and your changes are still here.', t.version_major, t.version_minor, coalesce(' by ' || v_who, '')
    using errcode = '40001', hint = 'document_changed', detail = t.version::text;
end $$;
revoke all on function hr.document_version_check(uuid, integer) from public, anon, authenticated;

create or replace function hr.sign_templates_keep_needs() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_missing text[];
begin
  if not (hr.sign_template_in_use(old) and hr.sign_template_in_use(new)) then return new; end if;
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): a new version may leave a detail out unless something needs it; no configurable value.
  select coalesce(array_agg(x || ' (' || hr.document_detail_reason(x) || ')' order by x), '{}') into v_missing from unnest(hr.sign_template_needs(old)) x
    where not (x = any (hr.sign_template_needs(new))) and hr.document_detail_reason(x) <> '';
  if cardinality(v_missing) > 0 then
    raise exception 'This document is in use: the new version leaves out %. Add % back, or duplicate the document and change the copy.',
      array_to_string(v_missing, ', '), case when cardinality(v_missing) = 1 then 'it' else 'them' end using errcode = '23514';
  end if;
  return new;
end $$;

/* The note describes one version only. */
create or replace function hr.sign_templates_form_note() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.version is distinct from old.version and new.form_note is not distinct from old.form_note then new.form_note := null; end if;
  return new;
end $$;
create trigger a_sign_templates_form_note before update on hr.sign_templates for each row execute function hr.sign_templates_form_note();

/* ------------------------------------------------------------------ the screen: read, save */
create or replace function public.document_form_state(p_id uuid, p_names text[] default '{}') returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t hr.sign_templates; v_admin uuid := hr.require_admin();
begin
  select * into t from hr.sign_templates where id = p_id and deleted_at is null;
  if not found then raise exception 'Document not found' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', t.id, 'name', t.name, 'category', t.category, 'version', t.version, 'label', t.version_major || '.' || t.version_minor, 'form', t.form, 'note', t.form_note,
    'inUse', hr.sign_template_in_use(t), 'isDefault', coalesce(t.is_default, false),
    'reasons', coalesce((select jsonb_object_agg(n, hr.document_field_reason(t.category, n)) from unnest(p_names) n where n is not null), '{}'),
    'started', case when t.category = 'application_form' then (select count(*) from public.enrollment_applications a where a.status in ('draft', 'awaiting_student_signature')) end);
end $$;

create or replace function public.document_form_save(p_id uuid, p_version integer, p_form jsonb, p_note jsonb default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t hr.sign_templates; v_form jsonb; v_admin uuid := hr.require_admin();
begin
  perform hr.document_version_check(p_id, p_version);
  select * into t from hr.sign_templates where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Document not found' using errcode = 'P0002'; end if;
  if t.status <> 'active' then raise exception 'This document is archived. Restore it first.' using errcode = '22023'; end if;
  v_form := hr.document_form_clean(t.category, p_form);
  if v_form is not distinct from t.form then return jsonb_build_object('unchanged', true, 'version', t.version, 'label', t.version_major || '.' || t.version_minor); end if;
  if octet_length(coalesce(p_note, '{}')::text) > 100000 then raise exception 'The list of changes is too long' using errcode = '22023'; end if;
  update hr.sign_templates set form = v_form, form_note = jsonb_strip_nulls(jsonb_build_object('file', p_note->'file', 'sha256', p_note->'sha256', 'path', p_note->'path', 'changes', p_note->'changes', 'at', to_jsonb(clock_timestamp()))),
    version = version + 1, updated_at = now() where id = p_id returning * into t;
  insert into hr.sign_template_versions(template_id, version, snapshot, created_by) values (t.id, t.version, to_jsonb(t), v_admin);
  return jsonb_build_object('unchanged', false, 'version', t.version, 'label', t.version_major || '.' || t.version_minor);
end $$;

/* ------------------------------------------------------------------ an application keeps the version it started with */
create or replace function skyline_private.application_form_pin() returns trigger language plpgsql security definer set search_path = '' as $$
declare t hr.sign_templates;
begin
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): a started application keeps the form version it was started with; no configurable value.
  if tg_op = 'INSERT' then
    select * into t from hr.sign_templates x where x.category = 'application_form' and x.is_default and x.status = 'active' and x.deleted_at is null limit 1;
    new.data := coalesce(new.data, '{}') - 'form' - 'staffAnswers';
    if t.id is not null then
      new.data := new.data || jsonb_build_object('form', jsonb_build_object('template', t.id, 'version', t.version, 'label', t.version_major || '.' || t.version_minor, 'fields', t.form));
    end if;
  elsif new.data is not null and current_setting('skyline.form_change', true) is distinct from new.id::text then
    if (new.data->'form') is distinct from (old.data->'form') then
      new.data := case when old.data ? 'form' then new.data || jsonb_build_object('form', old.data->'form') else new.data - 'form' end;
    end if;
    if (new.data->'staffAnswers') is distinct from (old.data->'staffAnswers') then
      new.data := case when old.data ? 'staffAnswers' then new.data || jsonb_build_object('staffAnswers', old.data->'staffAnswers') else new.data - 'staffAnswers' end;
    end if;
  end if;
  return new;
end $$;
revoke all on function skyline_private.application_form_pin() from public, anon, authenticated;
create trigger a_application_form_pin before insert or update of data on public.enrollment_applications for each row execute function skyline_private.application_form_pin();

/* The printed form of an application: its own version's wording, the institute's present letterhead. */
create or replace function skyline_private.application_form_parts(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t hr.sign_templates; v_pin jsonb; v_version integer; v_snap jsonb;
begin
  select a.data->'form' into v_pin from public.enrollment_applications a where a.id = p_application;
  select * into t from hr.sign_templates x where x.category = 'application_form' and x.is_default and x.status = 'active' and x.deleted_at is null limit 1;
  if v_pin is not null then
    v_version := (v_pin->>'version')::integer;
    if t.id is distinct from (v_pin->>'template')::uuid then select * into t from hr.sign_templates where id = (v_pin->>'template')::uuid; end if;
  else
    select max(v.version) into v_version from hr.sign_template_versions v where v.template_id = t.id and v.created_at <= (select s.at from skyline_private.document_form_start s);
  end if;
  if t.id is null then return null; end if;
  if v_version is not null and v_version <> t.version then
    select v.snapshot into v_snap from hr.sign_template_versions v where v.template_id = t.id and v.version = v_version;
  end if;
  return jsonb_build_object('id', t.id, 'version', case when v_snap is null then t.version else v_version end, 'name', t.name, 'title', coalesce(v_snap->>'title', t.title), 'header_html', t.header_html,
    'header_later_html', t.header_later_html, 'body_html', coalesce(v_snap->>'body_html', t.body_html, ''), 'footer_html', t.footer_html);
end $$;
revoke all on function skyline_private.application_form_parts(uuid) from public, anon, authenticated;

create or replace function skyline_private.application_form_record() returns trigger language plpgsql security definer set search_path = '' as $$
declare p jsonb := skyline_private.application_form_parts(new.application_id);
begin
  -- rule-policy: technical application-form-record The Application form version the application was started with prints that submission, always.
  if coalesce(p->>'body_html', '') = '' then return null; end if;
  insert into public.application_form_used(application_id, version, template_id, template_version, template_name, title, header_html, header_later_html, body_html, footer_html)
  values (new.application_id, new.version, (p->>'id')::uuid, (p->>'version')::integer, p->>'name', p->>'title', p->>'header_html', p->>'header_later_html', p->>'body_html', p->>'footer_html')
  on conflict do nothing;
  return null;
end $$;

create or replace function public.application_form_default(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.enrollment_applications; p jsonb;
begin
  if auth.uid() is null or not (public.portal_is_slit_admin() or public.portal_can_access_application(p_application)) then
    raise exception 'You cannot see this application' using errcode = '42501';
  end if;
  select * into a from public.enrollment_applications where id = p_application;
  p := skyline_private.application_form_parts(p_application);
  if p is null then return null; end if;
  return p || jsonb_build_object('institute', skyline_private.application_form_institute(a.tenant_id));
end $$;

/* ------------------------------------------------------------------ the answers */
do $$
declare v text; n text;
begin
  -- answers to added fields belong to the application (never copied to the shared student record)
  v := replace(pg_get_functiondef('public.application_field(text)'::regprocedure), chr(13), '');
  n := replace(v, '''offer\_%'', ''fee\_%''', '''x\_%'', ''offer\_%'', ''fee\_%''');
  if n = v then n := replace(v, '''oshc\_%'',', '''oshc\_%'', ''x\_%'','); end if;
  if n = v then raise exception 'anchor: application_field'; end if; execute n;
end $$;

/* Why the answer to an added field is not accepted ('' = fine). */
create or replace function skyline_private.form_answer_problem(p_field jsonb, p_value jsonb, p_doc text, p_application uuid) returns text language plpgsql stable security definer set search_path = '' as $$
declare v text := btrim(coalesce(p_value #>> '{}', '')); v_label text := p_field->>'label';
begin
  if v = '' then return case when coalesce((p_field->>'required')::boolean, false) then format('Answer "%s"', v_label) else '' end; end if;
  case p_field->>'type'
    when 'text' then if length(v) > 500 then return format('"%s" is too long (up to 500 characters)', v_label); end if;
    when 'long_text' then if length(v) > 4000 then return format('"%s" is too long (up to 4000 characters)', v_label); end if;
    when 'number' then if v !~ '^-?[0-9]{1,15}([.][0-9]{1,6})?$' then return format('"%s" must be a number', v_label); end if;
    when 'date' then begin if v !~ '^\d{4}-\d{2}-\d{2}$' then return format('"%s" must be a date', v_label); end if; perform v::date; exception when others then return format('"%s" must be a date', v_label); end;
    when 'yes_no' then if v not in ('Yes', 'No') then return format('Choose Yes or No for "%s"', v_label); end if;
    when 'choice' then if not (coalesce(p_field->'choices', '[]') ? v) then return format('Choose one of the answers for "%s"', v_label); end if;
    when 'signature' then if v !~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' or length(v) > 200000 then return format('Sign "%s" again', v_label); end if;
    when 'file' then
      if p_application is not null and not exists (select 1 from public.enrollment_application_documents d where d.id::text = p_doc and d.is_current and d.id in (select public.application_document_ids(p_application))) then
        return format('Upload the file for "%s"', v_label);
      end if;
    else return format('"%s" is not valid', v_label);
  end case;
  return '';
end $$;
revoke all on function skyline_private.form_answer_problem(jsonb, jsonb, text, uuid) from public, anon, authenticated;

/* The required questions of an application: Skyline's own, less what its form version removed or made optional, plus what it added. */
create or replace function skyline_private.application_required_schema(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_form jsonb; v_base jsonb := public.portal_required_schema(); v_out jsonb;
begin
  select a.data->'form'->'fields' into v_form from public.enrollment_applications a where a.id = p_application;
  if v_form is null or jsonb_typeof(v_form) <> 'object' then return v_base; end if;
  select coalesce(jsonb_agg(s.value || jsonb_build_object('fields', (select coalesce(jsonb_agg(f.value order by f.ord), '[]') from jsonb_array_elements(s.value->'fields') with ordinality f(value, ord)
      where not (coalesce(v_form->'removed', '[]') ? (f.value->>'name')) and coalesce(v_form->'changed'->(f.value->>'name')->>'required', 'true') <> 'false')) order by s.ord), '[]')
    into v_out from jsonb_array_elements(v_base) with ordinality s(value, ord);
  -- Skyline's optional questions this version made required
  v_out := v_out || jsonb_build_array(jsonb_build_object('fields', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name', c.key, 'type', 'text', 'showIf', case when c.key = 'oshc_start_date' then '{"field": "oshc_require", "equals": ["Yes"]}'::jsonb end))) from jsonb_each(coalesce(v_form->'changed', '{}')) c
    where c.value->>'required' = 'true' and not exists (select 1 from jsonb_array_elements(v_base) s, jsonb_array_elements(s->'fields') f where f->>'name' = c.key)), '[]')));
  -- the added ones the student or agent fills (their values are checked by application_form_problem)
  v_out := v_out || jsonb_build_array(jsonb_build_object('fields', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name', f->>'key', 'type', 'text', 'showIf', f->'showIf', 'by', f->>'by')))
    from jsonb_array_elements(coalesce(v_form->'added', '[]')) f where (f->>'required')::boolean and f->>'by' <> 'staff'), '[]')));
  return v_out;
end $$;
revoke all on function skyline_private.application_required_schema(uuid) from public, anon, authenticated;

create or replace function skyline_private.application_form_problem(p_application uuid, p_values jsonb) returns text language plpgsql stable security definer set search_path = '' as $$
declare f jsonb; v_why text; v_form jsonb;
begin
  select a.data->'form'->'fields' into v_form from public.enrollment_applications a where a.id = p_application;
  if v_form is null or jsonb_typeof(v_form) <> 'object' then return ''; end if;
  for f in select value from jsonb_array_elements(coalesce(v_form->'added', '[]')) loop
    if f->>'by' = 'staff' or (f ? 'showIf' and not public.portal_condition_met(f->'showIf', p_values)) then continue; end if;
    v_why := skyline_private.form_answer_problem(f, p_values->(f->>'key'), p_values->>((f->>'key') || '__doc'), p_application);
    if v_why <> '' then return v_why || ': ' || (f->>'key'); end if;
  end loop;
  return '';
end $$;
revoke all on function skyline_private.application_form_problem(uuid, jsonb) from public, anon, authenticated;

do $$
declare v text; n text;
begin
  v := replace(pg_get_functiondef('public.portal_validate_submission(uuid)'::regprocedure), chr(13), '');
  n := replace(v, 'jsonb_array_elements(public.portal_required_schema())', 'jsonb_array_elements(skyline_private.application_required_schema(a.id))');
  if n = v then raise exception 'anchor: validate schema'; end if; v := n;
  n := replace(v, ' v_problem := public.application_intake_problem(a.id);', ' v_problem := nullif(skyline_private.application_form_problem(a.id, vals), '''');' || chr(10)
    || ' if v_problem is not null then raise exception ''%'', v_problem using errcode=''22023''; end if;' || chr(10) || ' v_problem := public.application_intake_problem(a.id);');
  if n = v then raise exception 'anchor: validate values'; end if; execute n;
  v := replace(pg_get_functiondef('public.application_completion(uuid)'::regprocedure), chr(13), '');
  n := replace(v, 'jsonb_array_elements(public.portal_required_schema())', 'jsonb_array_elements(skyline_private.application_required_schema(p_application))');
  if n = v then raise exception 'anchor: completion'; end if; execute n;
  v := replace(pg_get_functiondef('skyline_private.wizard_application_progress(uuid)'::regprocedure), chr(13), '');
  n := replace(v, 'jsonb_array_elements(public.portal_required_schema())', 'jsonb_array_elements(skyline_private.application_required_schema(p_application))');
  if n = v then raise exception 'anchor: progress'; end if; v := n;
  -- a question only the student answers never holds the agent back from sending it
  n := replace(v, 'elsif not (field->>''type'' = ''terms''', 'elsif not (coalesce(field->>''by'', '''') = ''student'' or field->>''type'' = ''terms''');
  if n = v then raise exception 'anchor: progress agent'; end if; execute n;
  -- on an application an agent sent, the agent's own questions stay as the agent answered them
  v := replace(pg_get_functiondef('public.portal_save_draft_v2(uuid,bigint,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, '  foreach k in array skyline_private.handoff_view_only_fields() loop',
    '  for k in select f->>''key'' from jsonb_array_elements(case when jsonb_typeof(a.data->''form''->''fields''->''added'') = ''array'' then a.data->''form''->''fields''->''added'' else ''[]''::jsonb end) f where f->>''by'' = ''agent'' loop' || chr(10)
    || '   if p_patch->''values'' ? k and coalesce(p_patch->''values''->>k, '''') is distinct from coalesce(a.data->''values''->>k, '''') then' || chr(10)
    || '    raise exception ''Your agent answered this question. Use Request a change to ask for a change'' using errcode=''42501'';' || chr(10) || '   end if;' || chr(10) || '  end loop;' || chr(10)
    || '  foreach k in array skyline_private.handoff_view_only_fields() loop');
  if n = v then raise exception 'anchor: save draft'; end if; execute n;
end $$;

/* A field linked to a contact detail fills it on the student record when the application is submitted, only where it is still blank. */
create or replace function skyline_private.application_form_links() returns trigger language plpgsql security definer set search_path = '' as $$
declare f jsonb; v jsonb := '{}'; v_value text;
begin
  if new.student_id is null or jsonb_typeof(new.data->'form'->'fields'->'added') is distinct from 'array' then return null; end if;
  for f in select value from jsonb_array_elements(new.data->'form'->'fields'->'added') loop
    v_value := nullif(btrim(coalesce(new.data->'values'->>(f->>'key'), '')), '');
    if f ? 'link' and v_value is not null and f->>'type' = 'text' then v := v || jsonb_build_object(f->>'link', v_value); end if;
  end loop;
  if v <> '{}' then
    update public.enrollment_students s set details = v || coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(s.details, '{}')) e where not (v ? e.key and coalesce(btrim(e.value #>> '{}'), '') = '')), '{}') where s.id = new.student_id;
  end if;
  return null;
end $$;
revoke all on function skyline_private.application_form_links() from public, anon, authenticated;
create trigger zz_application_form_links after update of status on public.enrollment_applications for each row
  when (new.status = 'submitted' and old.status is distinct from new.status) execute function skyline_private.application_form_links();

/* ------------------------------------------------------------------ SLIT's own answers, and moving to the current version */
create or replace function public.application_staff_answers_save(p_application uuid, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.enrollment_applications; f jsonb; v jsonb; v_why text; v_values jsonb;
begin
  if auth.uid() is null or not public.portal_is_slit_admin() then raise exception 'Only SLIT staff can answer these' using errcode = '42501'; end if;
  select * into a from public.enrollment_applications where id = p_application for update;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;
  v := coalesce(a.data->'staffAnswers', '{}'); v_values := public.application_values(a.id);
  for f in select value from jsonb_array_elements(coalesce(a.data->'form'->'fields'->'added', '[]')) where value->>'by' = 'staff' loop
    if not (p_answers ? (f->>'key')) then continue; end if;
    v_why := skyline_private.form_answer_problem(f || '{"required": false}', p_answers->(f->>'key'), p_answers->>((f->>'key') || '__doc'), a.id);
    if v_why <> '' then raise exception '%', v_why using errcode = '22023'; end if;
    v := v || jsonb_build_object(f->>'key', coalesce(p_answers->(f->>'key'), 'null'));
    if p_answers ? ((f->>'key') || '__doc') then v := v || jsonb_build_object((f->>'key') || '__doc', p_answers->((f->>'key') || '__doc')); end if;
  end loop;
  if v is distinct from coalesce(a.data->'staffAnswers', '{}') then
    perform set_config('skyline.form_change', a.id::text, true);
    update public.enrollment_applications set data = data || jsonb_build_object('staffAnswers', v), updated_at = clock_timestamp() where id = a.id;
    perform set_config('skyline.form_change', '', true);
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
    values (auth.uid(), skyline_private.handoff_actor_name(), 'slit_admin', 'staff_answers_saved', 'application', a.id::text, a.id, jsonb_build_object('fields', (select jsonb_agg(k) from jsonb_object_keys(p_answers) k)));
  end if;
  return v;
end $$;

/* A required question for SLIT is answered before the application is approved or offered. */
create or replace function skyline_private.application_staff_answers_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare f jsonb; v_values jsonb;
begin
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): SLIT's own required questions come before the approval or offer; no configurable value.
  if jsonb_typeof(new.data->'form'->'fields'->'added') is distinct from 'array' then return new; end if;
  v_values := public.application_values(new.id) || coalesce(new.data->'staffAnswers', '{}');
  for f in select value from jsonb_array_elements(new.data->'form'->'fields'->'added') where value->>'by' = 'staff' and (value->>'required')::boolean loop
    if f ? 'showIf' and not public.portal_condition_met(f->'showIf', v_values) then continue; end if;
    if nullif(btrim(coalesce(new.data->'staffAnswers'->>(f->>'key'), '')), '') is null then
      raise exception 'Answer "%" under "For SLIT to fill in" on the application first.', f->>'label' using errcode = '23514';
    end if;
  end loop;
  return new;
end $$;
revoke all on function skyline_private.application_staff_answers_guard() from public, anon, authenticated;
create trigger b_application_staff_answers_guard before update of status on public.enrollment_applications for each row
  when (new.status in ('approved', 'offer_issued', 'offer_sent') and old.status is distinct from new.status and old.status not in ('approved', 'offer_issued', 'offer_sent', 'offer_accepted'))
  execute function skyline_private.application_staff_answers_guard();

create or replace function public.application_form_info(p_application uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.enrollment_applications; t hr.sign_templates; v_unsigned boolean;
begin
  if auth.uid() is null or not (public.portal_is_slit_admin() or public.portal_can_access_application(p_application)) then raise exception 'You cannot see this application' using errcode = '42501'; end if;
  select * into a from public.enrollment_applications where id = p_application;
  select * into t from hr.sign_templates x where x.category = 'application_form' and x.is_default and x.status = 'active' and x.deleted_at is null limit 1;
  v_unsigned := a.status in ('draft', 'awaiting_student_signature') and not skyline_private.application_is_signed(a.id, a.status)
    and not exists (select 1 from public.application_signatures g where g.application_id = a.id);
  return jsonb_build_object('own', coalesce(a.data->'form'->>'label', 'before versions'), 'current', t.version_major || '.' || t.version_minor,
    'behind', t.id is not null and (coalesce(a.data->'form'->>'template', '') <> t.id::text or coalesce(a.data->'form'->>'version', '') <> t.version::text),
    'unsigned', v_unsigned, 'canMove', v_unsigned and public.cms_is_admin(), 'next', t.form);
end $$;

create or replace function public.application_form_move(p_application uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.enrollment_applications; t hr.sign_templates; v_admin uuid := hr.require_admin(); v_from text;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if not found or not public.portal_can_access_application(p_application) and not public.portal_is_slit_admin() then raise exception 'Application not found' using errcode = 'P0002'; end if;
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): only an application nobody signed moves to a new form version; no configurable value.
  if a.status not in ('draft', 'awaiting_student_signature') or skyline_private.application_is_signed(a.id, a.status) or exists (select 1 from public.application_signatures g where g.application_id = a.id) then
    raise exception 'This application is signed or submitted, so it stays on its own version.' using errcode = '23514';
  end if;
  select * into t from hr.sign_templates x where x.category = 'application_form' and x.is_default and x.status = 'active' and x.deleted_at is null limit 1;
  if not found then raise exception 'No Application form is in use' using errcode = 'P0002'; end if;
  v_from := coalesce(a.data->'form'->>'label', 'before versions');
  perform set_config('skyline.form_change', a.id::text, true);
  update public.enrollment_applications set data = data || jsonb_build_object('form', jsonb_build_object('template', t.id, 'version', t.version, 'label', t.version_major || '.' || t.version_minor, 'fields', t.form)),
    updated_at = clock_timestamp() where id = a.id;
  perform set_config('skyline.form_change', '', true);
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, application_id, detail)
  values (v_admin, skyline_private.handoff_actor_name(), 'slit_admin', 'form_version_moved', 'application', a.id::text, a.id, jsonb_build_object('from', v_from, 'to', t.version_major || '.' || t.version_minor));
  return public.application_form_info(a.id);
end $$;

revoke all on function public.document_form_state(uuid, text[]), public.document_form_save(uuid, integer, jsonb, jsonb), public.application_staff_answers_save(uuid, jsonb),
  public.application_form_info(uuid), public.application_form_move(uuid) from public, anon;
grant execute on function public.document_form_state(uuid, text[]), public.document_form_save(uuid, integer, jsonb, jsonb), public.application_staff_answers_save(uuid, jsonb),
  public.application_form_info(uuid), public.application_form_move(uuid) to authenticated;
notify pgrst, 'reload schema';

/* The document a form version was made from is kept with it: a PDF or a Word file. */
update storage.buckets set allowed_mime_types = array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'] where id = 'signing-documents';
