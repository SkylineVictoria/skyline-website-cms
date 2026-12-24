-- DYNAMIC-DOCUMENTS release 3 (owner 2026-12-24): the agent application form, the agent agreement and the referee check form on the shared
-- engine. A question a version adds is a field of the signing request itself (key x_...), printed on a page of its own after the document's
-- pages, so an application already sent keeps its version, its questions and its PDF. A business onboarding remembers the versions it was
-- sent with (agency_onboarding.documents); a correction, the referee checks and the approval use those.
-- rules-register: DYNAMIC-DOCUMENTS

/* Which form a document is: the three onboarding documents by their key, every other one by its category. */
create or replace function hr.document_form_kind(p_system_key text, p_category text) returns text language sql immutable set search_path = '' as $$
  select case when p_system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form') then p_system_key else p_category end $$;

/* Why a question of an agent document stays ('' = it may be removed or switched between required and optional). */
create or replace function hr.agent_field_reason(p_kind text, p_name text) returns text language sql immutable set search_path = '' as $$
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): the fields a form keeps because something needs them; no configurable value.
  select case
    when p_kind = 'agent_agreement' then 'the agreement is made with it'
    when p_kind = 'agent_referee_check_form' then case when p_name in ('referee_address', 'referee_contact_person_2', 'referee_fax') then '' else 'the referee check needs it' end
    when p_name in ('contact_title', 'agent_website', 'agent_fax', 'office_province', 'agent_year_founded', 'agent_years_as_education_agent', 'org_chart_attached', 'business_profile_attached', 'students_recruited_per_year',
      'popular_courses', 'slit_promotion_plan', 'slit_recruitment_target', 'staff_count', 'services_provided', 'eatc_details', 'associations', 'number_of_offices', 'other_countries_recruited',
      'australian_institutions_represented', 'works_with_sub_agents', 'sub_agent_names') then ''
    when p_name in ('agent_agency_name', 'agent_legal_entity', 'agent_trading_name', 'agent_registration_number', 'agent_gst_registered', 'agent_abn') then 'the agreement, the register check and commission need it'
    when p_name like 'contact\_%' then 'the agency is contacted and signs in with it'
    when p_name like 'office\_%' then 'the agency''s address is on its record and letters'
    when p_name like 'ref1\_%' or p_name like 'ref2\_%' then 'the referee checks are sent to it'
    when p_name like 'litigation\_%' then 'SLIT checks it before approving an agent'
    when p_name = 'eatc_completed' then 'Settings & Policies asks for this answer'
    when p_name like 'declarant\_%' or p_name like 'agent\_sign%' then 'the application is signed with it'
    else 'Skyline does not have this question' end $$;

do $$
declare v text; n text;
begin
  v := replace(pg_get_functiondef('hr.document_field_reason(text,text)'::regprocedure), chr(13), '');
  n := replace(v, 'when p_category <> ''application_form'' then', 'when p_category in (''agent_application_form'', ''agent_agreement'', ''agent_referee_check_form'') then hr.agent_field_reason(p_category, p_name)' || chr(10) || '    when p_category <> ''application_form'' then');
  if n = v then raise exception 'anchor: field reason'; end if; execute n;

  v := replace(pg_get_functiondef('hr.document_form_clean(text,jsonb)'::regprocedure), chr(13), '');
  -- an optional question of an agent document is made required where it may be removed
  n := replace(v, 'v_one := v_one || jsonb_build_object(''required'', (c.value->>''required'')::boolean);',
    'if (c.value->>''required'')::boolean and p_category like ''agent\_%'' and v_why <> '''' then' || chr(10)
    || '        raise exception ''"%" cannot be made required. Add a new question instead.'', coalesce(nullif(p_form->''names''->>c.key, ''''), replace(c.key, ''_'', '' '')) using errcode = ''22023'';' || chr(10)
    || '      end if;' || chr(10) || '      v_one := v_one || jsonb_build_object(''required'', (c.value->>''required'')::boolean);');
  if n = v then raise exception 'anchor: clean required'; end if; v := n;
  n := replace(v, 'v_choices := null;' || chr(10) || '    if f->>''type'' = ''choice''',
    'if p_category like ''agent\_%'' and (f->>''by'' = ''student'' or (p_category = ''agent_referee_check_form'' and f->>''by'' <> ''agent'')) then raise exception ''Choose who fills in "%"'', v_label using errcode = ''22023''; end if;' || chr(10)
    || '    if p_category like ''agent\_%'' and f->>''type'' = ''file'' and (f->>''by'' = ''staff'' or p_category <> ''agent_application_form'') then raise exception ''"%": a file can only be asked from the agency, on the application form'', v_label using errcode = ''22023''; end if;' || chr(10)
    || '    v_choices := null;' || chr(10) || '    if f->>''type'' = ''choice''');
  if n = v then raise exception 'anchor: clean who'; end if; v := n;
  -- where the printed words of a renamed or removed question are on the document's own pages (found by the screen, checked here)
  n := replace(v, 'return jsonb_build_object(''removed'', v_removed, ''changed'', v_changed, ''added'', v_added);',
    'return jsonb_build_object(''removed'', v_removed, ''changed'', v_changed, ''added'', v_added)' || chr(10) || '    || case when p_category like ''agent\_%'' then hr.document_form_spots(p_form->''printed'', v_removed, v_changed) else ''{}'' end;');
  if n = v then raise exception 'anchor: clean spots'; end if; execute n;

  v := replace(pg_get_functiondef('hr.signing_admin_core(text,uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'hr.document_form_clean(coalesce(v_snapshot->>''category'', category), v_snapshot->''form'')', 'hr.document_form_clean(hr.document_form_kind(system_key, coalesce(v_snapshot->>''category'', category)), v_snapshot->''form'')');
  if n = v then raise exception 'anchor: restore kind'; end if; v := n;
  -- a signing request keeps the questions its document version added, and their longer answers
  n := replace(v, 'case when v->>''type'' = ''text'' then nullif(left(coalesce(v->>''value'', ''''), 500), '''') end', 'case when v->>''type'' = ''text'' then nullif(left(coalesce(v->>''value'', ''''), case when v->>''key'' like ''x\_%'' then 1000 else 500 end), '''') end');
  if n = v then raise exception 'anchor: create value'; end if; v := n;
  n := replace(v, '  perform hr.sign_event(p_id, ''created'', null, v_admin, jsonb_build_object(''original_hash'', r.original_hash, ''recipients'', v_n));',
    '  if jsonb_typeof(p_data->''form'') = ''object'' then update hr.sign_requests set form = p_data->''form'' where id = p_id returning * into r; end if;' || chr(10)
    || '  perform hr.sign_event(p_id, ''created'', null, v_admin, jsonb_build_object(''original_hash'', r.original_hash, ''recipients'', v_n));');
  if n = v then raise exception 'anchor: create form'; end if; execute n;

  v := replace(pg_get_functiondef('public.document_form_state(uuid,text[])'::regprocedure), chr(13), '');
  n := replace(v, 'hr.document_field_reason(t.category, n)', 'hr.document_field_reason(hr.document_form_kind(t.system_key, t.category), n)');
  if n = v then raise exception 'anchor: state kind'; end if; v := n;
  n := replace(v, 'where a.status in (''draft'', ''awaiting_student_signature'')) end);', 'where a.status in (''draft'', ''awaiting_student_signature''))' || chr(10)
    || '      when t.system_key in (''agent_application_form'', ''agent_agreement'', ''agent_referee_check_form'') then (select count(*) from public.agency_onboarding o where o.stage in (''application_sent'', ''correction_requested'', ''agreement_sent'')) end);');
  if n = v then raise exception 'anchor: state started'; end if; execute n;

  v := replace(pg_get_functiondef('public.document_form_save(uuid,integer,jsonb,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'hr.document_form_clean(t.category, p_form)', 'hr.document_form_clean(hr.document_form_kind(t.system_key, t.category), p_form)');
  if n = v then raise exception 'anchor: save kind'; end if; execute n;
end $$;

create or replace function hr.document_form_spots(p_printed jsonb, p_removed jsonb, p_changed jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare s jsonb; v jsonb := '[]';
begin
  if coalesce(p_printed->>'source', '') !~ '^[a-f0-9]{64}$' or jsonb_typeof(p_printed->'spots') is distinct from 'array' then return '{}'; end if;
  for s in select value from jsonb_array_elements(p_printed->'spots') limit 200 loop
    if not (p_removed ? (s->>'name') or coalesce(p_changed->(s->>'name')->>'label', '') <> '') then continue; end if;
    if (s->>'page')::integer not between 1 and 200 or (s->>'x')::numeric not between 0 and 1 or (s->>'y')::numeric not between 0 and 1 or (s->>'w')::numeric not between 0.001 and 1 or (s->>'h')::numeric not between 0.001 and 0.2
      or coalesce(s->>'color', '') !~ '^#[0-9a-f]{6}$' then raise exception 'The form is not valid' using errcode = '22023'; end if;
    v := v || jsonb_build_array(jsonb_build_object('name', s->>'name', 'page', (s->>'page')::integer, 'x', (s->>'x')::numeric, 'y', (s->>'y')::numeric, 'w', (s->>'w')::numeric, 'h', (s->>'h')::numeric, 'color', s->>'color'));
  end loop;
  return case when v = '[]' then '{}' else jsonb_build_object('printed', jsonb_build_object('source', p_printed->>'source', 'spots', v)) end;
end $$;

/* ------------------------------------------------------------------ the signing request */
alter table hr.sign_requests add column form jsonb;
comment on column hr.sign_requests.form is 'DYNAMIC-DOCUMENTS: the questions its document version added or renamed (null = none): {"added": [...], "labels": {key: label}, "help": {key: text}}';
alter table hr.sign_fields drop constraint sign_fields_value_check;
alter table hr.sign_fields add constraint sign_fields_value_check check (value is null or length(value) <= case when key like 'x\_%' then 1000 else 500 end);

/* Why the signer's answers to the added questions are not accepted ('' = fine). */
create or replace function hr.sign_added_problem(p_request uuid, p_recipient uuid, p_values jsonb) returns text language plpgsql stable security definer set search_path = '' as $$
declare r hr.sign_requests; f record; q jsonb; v jsonb := '{}'; v_why text;
begin
  select * into r from hr.sign_requests where id = p_request;
  if jsonb_typeof(r.form->'added') is distinct from 'array' then return ''; end if;
  v := coalesce(r.field_values, '{}');
  for f in select k.id, k.key, k.type, k.value from hr.sign_fields k where k.request_id = p_request and k.recipient_id = p_recipient and k.key is not null loop
    if position(':' in f.key) > 0 then
      if p_values->>f.id::text = 'true' then v := v || jsonb_build_object(split_part(f.key, ':', 1), initcap(split_part(f.key, ':', 2))); end if;
    elsif f.type = 'text' then v := v || jsonb_build_object(regexp_replace(f.key, '_(form|referee)$', ''), btrim(coalesce(p_values->>f.id::text, '')));
    end if;
  end loop;
  for q in select value from jsonb_array_elements(r.form->'added') loop
    if q->>'by' = 'staff' or q->>'type' = 'signature' or not exists (select 1 from hr.sign_fields k where k.request_id = p_request and k.recipient_id = p_recipient and k.key = q->>'key') then continue; end if;
    if q ? 'showIf' and not public.portal_condition_met(q->'showIf', v) then continue; end if;
    if q->>'type' = 'file' then
      if btrim(coalesce(v->>(q->>'key'), '')) = '' and not (q->>'required')::boolean then continue; end if;
      if not exists (select 1 from public.agency_onboarding_attachments a where a.request_id = p_request and a.kind = q->>'key') then return format('Upload the file for "%s"', q->>'label'); end if;
      continue;
    end if;
    if q->>'type' = 'text' and length(btrim(coalesce(v->>(q->>'key'), ''))) > 150 then return format('"%s" is too long (up to 150 characters)', q->>'label'); end if;
    v_why := skyline_private.form_answer_problem(q, v->(q->>'key'), null, null);
    if v_why <> '' then return v_why; end if;
  end loop;
  return '';
end $$;
revoke all on function hr.sign_added_problem(uuid, uuid, jsonb) from public, anon, authenticated;

do $$
declare v text; n text;
begin
  v := replace(pg_get_functiondef('public.signing_service(text,text,uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, '(length(coalesce(v_values->>f.id::text, '''')) > 500 or', '(length(coalesce(v_values->>f.id::text, '''')) > case when f.key like ''x\_%'' then 1000 else 500 end or');
  if n = v then raise exception 'anchor: sign length'; end if; v := n;
  n := replace(v, '  v_complete := not exists (select 1 from hr.sign_recipients k where k.request_id = r.id and k.id <> c.id and k.required',
    '  if hr.sign_added_problem(r.id, c.id, v_values) <> '''' then raise exception ''%'', hr.sign_added_problem(r.id, c.id, v_values) using errcode = ''22023''; end if;' || chr(10)
    || '  v_complete := not exists (select 1 from hr.sign_recipients k where k.request_id = r.id and k.id <> c.id and k.required');
  if n = v then raise exception 'anchor: sign added'; end if; v := n;
  n := replace(v, '''require_code'', r.require_code, ''onboarding'', public.agency_onboarding_request_plan(r.id),', '''require_code'', r.require_code, ''form'', r.form, ''onboarding'', public.agency_onboarding_request_plan(r.id),');
  if n = v then raise exception 'anchor: open form'; end if; execute n;
end $$;

/* ------------------------------------------------------------------ the business onboarding */
alter table public.agency_onboarding add column documents jsonb;
comment on column public.agency_onboarding.documents is 'DYNAMIC-DOCUMENTS: the versions of the application form, agreement and referee form it was sent with: {system_key: version}';

create or replace function skyline_private.agency_onboarding_documents() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): an onboarding keeps the document versions it was sent with; no configurable value.
  if new.documents is null and new.stage in ('application_sent', 'agreement_sent') and (tg_op = 'INSERT' or old.stage is distinct from new.stage) then
    new.documents := (select jsonb_object_agg(t.system_key, t.version) from hr.sign_templates t where t.system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form') and t.deleted_at is null);
  end if;
  return new;
end $$;
revoke all on function skyline_private.agency_onboarding_documents() from public, anon, authenticated;
create trigger a_agency_onboarding_documents before insert or update of stage on public.agency_onboarding for each row execute function skyline_private.agency_onboarding_documents();

/* The three documents as an onboarding was sent with them (one sent before this: the versions of the day this went live). */
create table skyline_private.agent_document_start (one boolean primary key default true check (one), at timestamptz not null);
insert into skyline_private.agent_document_start(at) values (clock_timestamp());
revoke all on skyline_private.agent_document_start from public, anon, authenticated;
alter table skyline_private.agent_document_start enable row level security;
select public.admin_view_attach('skyline_private.agent_document_start');

create or replace function skyline_private.agency_onboarding_documents_of(p_onboarding uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.agency_onboarding; t hr.sign_templates; s jsonb; v integer; v_out jsonb := '[]';
begin
  select * into o from public.agency_onboarding where id = p_onboarding;
  for t in select * from hr.sign_templates x where x.system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form') and x.deleted_at is null order by x.system_key loop
    s := null;
    v := coalesce((o.documents->>t.system_key)::integer, case when o.id is not null and o.stage <> 'draft' then
      (select max(k.version) from hr.sign_template_versions k where k.template_id = t.id and k.created_at <= (select g.at from skyline_private.agent_document_start g)) end, t.version);
    if v <> t.version then select k.snapshot into s from hr.sign_template_versions k where k.template_id = t.id and k.version = v; end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', t.id, 'systemKey', t.system_key, 'name', t.name, 'title', coalesce(s->>'title', t.title), 'status', t.status, 'sourcePath', coalesce(s->>'source_path', t.source_path),
      'sourceHash', coalesce(s->>'source_hash', t.source_hash), 'sourcePages', coalesce((s->>'source_pages')::integer, t.source_pages), 'fields', coalesce(s->'fields', t.fields), 'expiryDays', t.expiry_days, 'reminderDays', t.reminder_days,
      'version', case when s is null then t.version else v end, 'form', case when s is null then t.form else nullif(s->'form', 'null') end));
  end loop;
  return v_out;
end $$;
revoke all on function skyline_private.agency_onboarding_documents_of(uuid) from public, anon, authenticated;

create or replace function public.agency_onboarding_templates_of(p_onboarding uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform hr.require_admin();
  return skyline_private.agency_onboarding_documents_of(p_onboarding);
end $$;
revoke all on function public.agency_onboarding_templates_of(uuid) from public, anon;
grant execute on function public.agency_onboarding_templates_of(uuid) to authenticated;

do $$
declare v text; n text; k text;
begin
  v := replace(pg_get_functiondef('public.agency_onboarding_templates()'::regprocedure), chr(13), '');
  n := replace(v, '''version'', t.version)', '''version'', t.version, ''form'', t.form)');
  if n = v then raise exception 'anchor: templates'; end if; execute n;
  -- the referee check goes out on the version the onboarding was sent with
  v := replace(pg_get_functiondef('public.agency_onboarding_followup(uuid)'::regprocedure), chr(13), '');
  n := regexp_replace(v, '''template'', \(select jsonb_build_object\(''id'', t\.id.*?limit 1\),', '''template'', (select x from jsonb_array_elements(skyline_private.agency_onboarding_documents_of(o.id)) x where x->>''systemKey'' = ''agent_referee_check_form'' and x->>''status'' = ''active''),');
  if n = v then raise exception 'anchor: followup template'; end if; execute n;
  -- the review shows the added questions of the version that was signed
  v := replace(pg_get_functiondef('public.agency_onboarding_review_get(uuid)'::regprocedure), chr(13), '');
  n := replace(v, '''combined'', o.combined, ''terms''', '''form'', (select r.form from hr.sign_requests r where r.id = o.application_request_id), ''combined'', o.combined, ''terms''');
  if n = v then raise exception 'anchor: review form'; end if; execute n;
  -- longer answers to added questions
  v := replace(pg_get_functiondef('public.agency_onboarding_review_save(uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, '''[[:cntrl:]]'', '' '', ''g'')), 500);', '''[[:cntrl:]]'', '' '', ''g'')), case when e.key like ''x\_%'' then 1000 else 500 end);');
  if n = v then raise exception 'anchor: review save'; end if; v := n;
  n := replace(v, '  v_old := coalesce(v_answers->>e.key, '''');', '  if e.key like ''x\_%'' then' || chr(10)
    || '   v_name := (select skyline_private.form_answer_problem(q || ''{"required": false}'', to_jsonb(v_new), null, null) from hr.sign_requests r, jsonb_array_elements(r.form->''added'') q where r.id = o.application_request_id and q->>''key'' = e.key and q->>''type'' <> ''file'');' || chr(10)
    || '   if coalesce(v_name, '''') <> '''' then raise exception ''%'', v_name using errcode = ''22023''; end if;' || chr(10) || '  end if;' || chr(10) || '  v_old := coalesce(v_answers->>e.key, '''');');
  if n = v then raise exception 'anchor: review save check'; end if; execute n;
  v := replace(pg_get_functiondef('public.agency_onboarding_presend_save(uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'public.agency_onboarding_clean(e.value, 500)', 'public.agency_onboarding_clean(e.value, case when e.key like ''x\_%'' then 1000 else 500 end)');
  if n = v then raise exception 'anchor: presend save'; end if; execute n;
  -- a file an added question asks for
  v := replace(pg_get_functiondef('public.agency_onboarding_attachment_save(uuid,uuid,text,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'if p_kind not in (''org_chart'', ''business_profile'') then', 'if p_kind not in (''org_chart'', ''business_profile'') and not exists (select 1 from hr.sign_requests r, jsonb_array_elements(case when jsonb_typeof(r.form->''added'') = ''array'' then r.form->''added'' else ''[]''::jsonb end) q where r.id = p_request and q->>''key'' = p_kind and q->>''type'' = ''file'') then');
  if n = v then raise exception 'anchor: attachment'; end if; execute n;
end $$;
alter table public.agency_onboarding_attachments drop constraint agency_onboarding_attachments_kind_check;
alter table public.agency_onboarding_attachments add constraint agency_onboarding_attachments_kind_check check (kind in ('org_chart', 'business_profile') or kind ~ '^x_[a-z][a-z_]{0,49}$');

/* ------------------------------------------------------------------ an application nobody signed yet moves to the current versions */
create or replace function public.agency_onboarding_move_get(p_onboarding uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.agency_onboarding; r hr.sign_requests; g public.agents; a public.agencies; v_now jsonb; v_draft jsonb; v_label text; v_current text;
begin
  perform hr.require_admin();
  select * into o from public.agency_onboarding where id = p_onboarding;
  if not found or o.kind <> 'business' then raise exception 'Onboarding record not found' using errcode = 'P0002'; end if;
  select * into r from hr.sign_requests where id = o.application_request_id;
  select * into g from public.agents where id = o.agent_id; select * into a from public.agencies where id = o.agency_id;
  select jsonb_object_agg(t.system_key, t.version), string_agg(t.name || ' ' || t.version_major || '.' || t.version_minor, ', ' order by t.system_key) into v_now, v_current
    from hr.sign_templates t where t.system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form') and t.deleted_at is null;
  select string_agg(t.name || ' ' || coalesce(v.snapshot->>'version_major', t.version_major::text) || '.' || coalesce(v.snapshot->>'version_minor', t.version_minor::text), ', ' order by t.system_key) into v_label
    from jsonb_array_elements(skyline_private.agency_onboarding_documents_of(o.id)) d join hr.sign_templates t on t.id = (d->>'id')::uuid
    left join hr.sign_template_versions v on v.template_id = t.id and v.version = (d->>'version')::integer;
  select d.draft into v_draft from public.agency_onboarding_drafts d where d.request_id = o.application_request_id;
  return jsonb_build_object('id', o.id, 'stage', o.stage, 'combined', o.combined, 'own', v_label, 'current', v_current,
    'behind', (select bool_or((d->>'version') is distinct from (v_now->>(d->>'systemKey'))) from jsonb_array_elements(skyline_private.agency_onboarding_documents_of(o.id)) d),
    'canMove', o.stage = 'application_sent' and coalesce(o.combined, false) and coalesce(r.state in ('sent', 'viewed', 'email_failed'), false),
    'agency', jsonb_build_object('id', a.id, 'name', a.name, 'abn', a.registration_number), 'contact', jsonb_build_object('id', g.id, 'name', g.full_name, 'email', g.email),
    'values', coalesce(o.sent_values, '{}'), 'draft', v_draft, 'message', o.message, 'requestId', r.id,
    'terms', jsonb_build_object('commencementDate', o.commencement_date, 'expiryDate', o.expiry_date, 'version', o.agreement_version, 'territory', o.territory, 'commissionPercent', o.commission_percent, 'commissionGst', o.commission_gst, 'commissionOn', coalesce(o.commission_on, 'tuition')),
    'slitSignatory', public.agency_onboarding_slit_signatory(o.id), 'slitWitness', case when o.slit_witness_png is null then null else jsonb_build_object('name', o.slit_witness_name, 'png', o.slit_witness_png) end);
end $$;

create or replace function public.agency_onboarding_move(p_onboarding uuid, p_request uuid, p_data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.agency_onboarding; r hr.sign_requests; r0 hr.sign_requests; c hr.sign_recipients; v jsonb;
begin
  perform hr.require_admin();
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): only an application nobody signed moves to a new version; no configurable value.
  select * into o from public.agency_onboarding where id = p_onboarding for update;
  select * into r0 from hr.sign_requests where id = o.application_request_id for update;
  if o.id is null or o.stage <> 'application_sent' or r0.state not in ('sent', 'viewed', 'email_failed') or exists (select 1 from hr.sign_recipients k where k.request_id = r0.id and k.state = 'signed') then
    raise exception 'This application is signed or closed, so it stays on its own version.' using errcode = '23514';
  end if;
  v := public.agency_onboarding_move_get(o.id);
  if not (v->>'behind')::boolean then raise exception 'This application is already on the current version.' using errcode = '22023'; end if;
  select * into r from hr.sign_requests where id = p_request for update;
  if not found or r.state <> 'draft' or r.subject_type is distinct from 'agent' or r.subject_id is distinct from o.agent_id or r.agency_onboarding_id is not null then
    raise exception 'The signing request does not match this business''s point of contact' using errcode = '22023'; end if;
  select * into c from hr.sign_recipients where request_id = r.id order by signing_order limit 1;
  update public.agency_onboarding set application_request_id = r.id, form_pages = greatest((p_data->>'form_pages')::integer, 1), sent_values = coalesce(p_data->'values', sent_values),
    witness_box = case when jsonb_typeof(p_data->'witness_box') = 'object' then p_data->'witness_box' end,
    documents = (select jsonb_object_agg(t.system_key, t.version) from hr.sign_templates t where t.system_key in ('agent_application_form', 'agent_agreement', 'agent_referee_check_form') and t.deleted_at is null) where id = o.id;
  update hr.sign_requests set agency_onboarding_id = o.id where id = r.id;
  -- what the agency had already filled in and uploaded goes with it: only the missing answers are asked
  insert into public.agency_onboarding_drafts(request_id, recipient_id, draft, saved_at) select r.id, c.id, d.draft, d.saved_at from public.agency_onboarding_drafts d where d.request_id = r0.id on conflict (request_id) do nothing;
  insert into public.agency_onboarding_attachments(request_id, kind, file_name, content_type, size_bytes, sha256, content, uploaded_at)
    select r.id, x.kind, x.file_name, x.content_type, x.size_bytes, x.sha256, x.content, x.uploaded_at from public.agency_onboarding_attachments x where x.request_id = r0.id on conflict (request_id, kind) do nothing;
  update hr.sign_requests set state = 'void', token_hash = null, closed_reason = 'Moved to the current version of the document' where id = r0.id;
  perform hr.sign_stop(r0.id, true);
  perform hr.sign_event(r0.id, 'voided', null, auth.uid(), jsonb_build_object('reason', 'Moved to the current version of the document', 'request', r.reference));
  perform public.agency_onboarding_log(o.id, 'version_moved', jsonb_build_object('from', v->>'own', 'to', v->>'current', 'request', r.reference));
  return jsonb_build_object('id', o.id, 'requestId', r.id, 'reference', r.reference, 'from', v->>'own', 'to', v->>'current');
end $$;
-- the referee's own request carries its added questions too
do $$
declare v text; n text;
begin
  v := replace(pg_get_functiondef('public.agency_onboarding_referee_request_create(uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'require_code, field_values)', 'require_code, field_values, form)');
  if n = v then raise exception 'anchor: referee form column'; end if; v := n;
  n := replace(v, 'coalesce(p_data->''values'', ''{}''::jsonb))', 'coalesce(p_data->''values'', ''{}''::jsonb), case when jsonb_typeof(p_data->''form'') = ''object'' then p_data->''form'' end)');
  if n = v then raise exception 'anchor: referee form value'; end if;
  execute n;
end $$;
revoke all on function public.agency_onboarding_move_get(uuid), public.agency_onboarding_move(uuid, uuid, jsonb) from public, anon;
grant execute on function public.agency_onboarding_move_get(uuid), public.agency_onboarding_move(uuid, uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
