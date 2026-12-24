-- DYNAMIC-DOCUMENTS release 4 (owner 2026-12-24): written documents (offer letters, student letters, staff offers, contracts and other
-- letters) on the shared engine. A value Skyline does not have becomes a question to staff: it stands in the wording as {{x_key}}, its label
-- and type are the document's form, and the letter is not made or sent until staff answer it, so nothing prints empty. Values Skyline fills
-- (course, dates, fees) are untouched. A letter made by Skyline without staff (scholarship, agreement extension) takes no questions.
-- rules-register: DYNAMIC-DOCUMENTS

/* Whether a document can ask staff a question before it is made. */
create or replace function hr.letter_takes_questions(p_kind text, p_category text, p_system_key text) returns boolean language sql immutable set search_path = '' as $$
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): letters made without staff ask nothing; no configurable value.
  select p_kind = 'text' and p_category not in ('application_form', 'scholarship_letter') and coalesce(p_system_key, '') <> 'acm_agreement_extension_letter' $$;

/* What the answers to a letter's questions print, and what is still to answer. A wrong answer is refused in plain words. */
create or replace function hr.letter_answers(p_form jsonb, p_answers jsonb) returns jsonb language plpgsql stable set search_path = '' as $$
declare f jsonb; v text; v_why text; v_values jsonb := '{}'; v_missing jsonb := '[]'; v_labels jsonb := '[]';
begin
  for f in select value from jsonb_array_elements(case when jsonb_typeof(p_form->'added') = 'array' then p_form->'added' else '[]'::jsonb end) loop
    v := btrim(coalesce(p_answers->>(f->>'key'), ''));
    if v = '' then v_missing := v_missing || (f->'key'); v_labels := v_labels || (f->'label'); continue; end if;
    v_why := skyline_private.form_answer_problem(f, to_jsonb(v), null, null);
    if v_why <> '' then raise exception '%.', v_why using errcode = '22023'; end if;
    if f->>'type' = 'date' then v := to_char(v::date, 'DD/MM/YYYY'); end if;
    v_values := v_values || jsonb_build_object(f->>'key', jsonb_build_object('value', v, 'raw', btrim(p_answers->>(f->>'key')), 'source', 'Answered by staff', 'missing', false));
  end loop;
  return jsonb_build_object('values', v_values, 'missing', v_missing, 'labels', v_labels);
end $$;

/* The questions as variables of a letter, beside Skyline's own (the letter builder reads one list). */
create or replace function hr.letter_question_registry(p_form jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', f->>'key', 'group', 'Application', 'label', f->>'label', 'description', 'Staff answer it before the letter is made.', 'sourceKind', 'question', 'source', 'Question to staff',
      'format', case when f->>'type' = 'long_text' then 'multiline' else 'text' end, 'inputType', 'text', 'required', true, 'editableSource', false, 'aliases', '[]'::jsonb, 'sample', f->>'label')), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(p_form->'added') = 'array' then p_form->'added' else '[]'::jsonb end) f $$;
revoke all on function hr.letter_takes_questions(text, text, text), hr.letter_answers(jsonb, jsonb), hr.letter_question_registry(jsonb) from public, anon, authenticated;

/* The wording and the questions are one: a {{x_...}} in the wording always has its question, a question always stands in the wording. */
create or replace function hr.letter_questions_sync() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_keys text[]; v_added jsonb;
begin
  if new.category = 'application_form' or hr.document_form_kind(new.system_key, new.category) like 'agent\_%' then return new; end if;
  select coalesce(array_agg(k order by n), '{}') into v_keys
    from unnest(public.letter_template_keys(concat_ws(' ', new.title, new.subject, new.header_html, new.header_later_html, coalesce(new.body_html, new.body), new.footer_html))) with ordinality u(k, n) where k like 'x\_%';
  if cardinality(v_keys) = 0 and new.form is null then return new; end if;
  if cardinality(v_keys) > 0 and not hr.letter_takes_questions(new.kind, new.category, new.system_key) then
    raise exception 'This document is made by Skyline without staff, so nobody can answer a question. Take % out of the wording, or use a detail Skyline has.', '{{' || v_keys[1] || '}}' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(v_keys) k where k !~ '^x_[a-z]([a-z_]{0,48}[a-z])?$' or k like '%\_\_%') then
    raise exception 'A question in the wording is written {{x_name}} with small letters only.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(coalesce(old_one.f, jsonb_build_object('key', k, 'label', upper(substr(replace(substr(k, 3), '_', ' '), 1, 1)) || substr(replace(substr(k, 3), '_', ' '), 2), 'type', 'text', 'required', true, 'step', 'after 1', 'by', 'staff'))
      order by old_one.o nulls last, u.n), '[]') into v_added
    from unnest(v_keys) with ordinality u(k, n)
    left join lateral (select x.f, x.o from jsonb_array_elements(case when jsonb_typeof(new.form->'added') = 'array' then new.form->'added' else '[]'::jsonb end) with ordinality x(f, o) where x.f->>'key' = u.k limit 1) old_one on true;
  new.form := case when v_added = '[]' then null else jsonb_build_object('removed', '[]'::jsonb, 'changed', '{}'::jsonb, 'added', v_added) end;
  return new;
end $$;
-- after a_sign_templates_form_note, before the version label (triggers run by name)
create trigger b_letter_questions_sync before insert or update on hr.sign_templates for each row execute function hr.letter_questions_sync();

do $$
declare v text; n text;
begin
  -- a question of the document itself may always be taken out
  v := replace(pg_get_functiondef('hr.document_detail_reason(text)'::regprocedure), chr(13), '');
  n := replace(v, 'when p_need like ''signer role %''', 'when lower(p_need) like ''{{x\_%'' then ''''' || chr(10) || '    when p_need like ''signer role %''');
  if n = v then raise exception 'anchor: detail reason'; end if; execute n;

  -- what a document fills is read from the wording that prints: a plain copy kept beside it may be older and name details no longer printed
  v := replace(pg_get_functiondef('hr.sign_template_needs(hr.sign_templates)'::regprocedure), chr(13), '');
  n := replace(v, 't.body, t.body_html,', 'case when btrim(coalesce(t.body_html, '''')) = '''' then t.body end, t.body_html,');
  if n = v then raise exception 'anchor: needs'; end if; execute n;
  v := replace(pg_get_functiondef('hr.sign_template_details(hr.sign_templates)'::regprocedure), chr(13), '');
  n := replace(v, 't.body, t.body_html,', 'case when btrim(coalesce(t.body_html, '''')) = '''' then t.body end, t.body_html,');
  if n = v then raise exception 'anchor: details'; end if; execute n;

  -- the details a letter fills are part of its wording: the Edit screen changes them, the question list does not
  v := replace(pg_get_functiondef('hr.document_field_reason(text,text)'::regprocedure), chr(13), '');
  n := replace(v, 'when p_category <> ''application_form'' then ''Skyline fills or needs it''', 'when p_category <> ''application_form'' then coalesce(nullif(hr.document_detail_reason(p_name), ''''), ''it is part of the wording, change it in Edit'')');
  if n = v then raise exception 'anchor: field reason'; end if; execute n;

  v := replace(pg_get_functiondef('hr.document_form_clean(text,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'v_choices := null;' || chr(10) || '    if f->>''type'' = ''choice''',
    'if p_category not like ''agent\_%'' and p_category <> ''application_form'' then' || chr(10)
    || '      if f->>''by'' <> ''staff'' then raise exception ''"%" is answered by SLIT staff'', v_label using errcode = ''22023''; end if;' || chr(10)
    || '      if f->>''type'' in (''file'', ''signature'') then raise exception ''"%": a letter prints text, not a file or a signature'', v_label using errcode = ''22023''; end if;' || chr(10)
    || '      f := (f || ''{"required": true}'') - ''showIf'';' || chr(10) || '    end if;' || chr(10) || '    v_choices := null;' || chr(10) || '    if f->>''type'' = ''choice''');
  if n = v then raise exception 'anchor: clean letters'; end if; execute n;

  -- a staff letter may carry questions (an email may not: nobody is asked when it goes out)
  v := replace(pg_get_functiondef('hr.template_problem(text,text,text)'::regprocedure), chr(13), '');
  n := replace(v, 'if v_key <> all(v_allowed) then', 'if v_key <> all(v_allowed) and not (p_type = ''offer_letter'' and v_key ~ ''^x_[a-z_]+$'') then');
  if n = v then raise exception 'anchor: staff letter'; end if; execute n;

  -- a letter's questions stand in its wording: the screen gets both together
  v := replace(pg_get_functiondef('public.document_form_state(uuid,text[])'::regprocedure), chr(13), '');
  n := replace(v, '''form'', t.form,', '''form'', t.form, ''html'', case when hr.letter_takes_questions(t.kind, t.category, t.system_key) then coalesce(nullif(btrim(t.body_html), ''''), t.body) end,');
  if n = v then raise exception 'anchor: form state'; end if; execute n;

  -- a letter's {{x_...}} is its own question, not a variable that is not mapped
  v := replace(pg_get_functiondef('public.letter_template_unmapped(text)'::regprocedure), chr(13), '');
  n := replace(v, 'and (not exists (select 1 from public.letter_variables v where v.key = lower(btrim(split_part(f.raw, ''|'', 1))))',
    'and (not (lower(btrim(split_part(f.raw, ''|'', 1))) ~ ''^x_[a-z_]+$'' or exists (select 1 from public.letter_variables v where v.key = lower(btrim(split_part(f.raw, ''|'', 1)))))');
  if n = v then raise exception 'anchor: unmapped'; end if; execute n;

  v := replace(pg_get_functiondef('public.letter_templates()'::regprocedure), chr(13), '');
  n := replace(v, '''headerLaterHtml'', t.header_later_html,', '''headerLaterHtml'', t.header_later_html, ''form'', t.form,');
  if n = v then raise exception 'anchor: letter templates'; end if; execute n;

  /* the student offer letter */
  v := replace(pg_get_functiondef('public.portal_offer_letter_issue_template(uuid,uuid,integer,text,text,jsonb,text,text,text,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, ' v_typed text[] := ''{}''; v_ovr jsonb;', ' v_typed text[] := ''{}''; v_ans jsonb; v_ovr jsonb;');
  if n = v then raise exception 'anchor: offer declare'; end if; v := n;
  n := replace(v, 'if coalesce(m->>''key'', '''') ~ ''^course\.orientation(#[0-9]+)?$'' then continue; end if;', 'if coalesce(m->>''key'', '''') ~ ''^course\.orientation(#[0-9]+)?$'' or m->>''key'' like ''x\_%'' then continue; end if;');
  if n = v then raise exception 'anchor: offer typed'; end if; v := n;
  n := replace(v, ' foreach k in array v_keys loop' || chr(10),
    ' v_ans := hr.letter_answers(t.form, (select jsonb_object_agg(x->>''key'', coalesce(nullif(btrim(x->>''raw''), ''''), x->>''value'')) from jsonb_array_elements(coalesce(p_manual, ''[]''::jsonb)) x where x->>''key'' like ''x\_%''));' || chr(10)
    || ' foreach k in array v_keys loop' || chr(10)
    || '  if k like ''x\_%'' then' || chr(10)
    || '   select x->>''label'' into v_name from jsonb_array_elements(t.form->''added'') x where x->>''key'' = k;' || chr(10)
    || '   if v_ans->''values'' ? k then' || chr(10)
    || '    v_used := v_used || jsonb_build_object(k, v_ans->''values''->k->>''value'');' || chr(10)
    || '    v_manual := v_manual || jsonb_build_array(jsonb_build_object(''key'', k, ''label'', v_name, ''value'', v_ans->''values''->k->>''value'', ''raw'', v_ans->''values''->k->>''raw'', ''mode'', ''letter'', ''question'', true, ''by'', auth.uid(), ''at'', now()));' || chr(10)
    || '   else v_missing := v_missing || coalesce(v_name, k); end if;' || chr(10)
    || '   continue;' || chr(10) || '  end if;' || chr(10));
  if n = v then raise exception 'anchor: offer keys'; end if; execute n;

  /* staff offers */
  v := replace(pg_get_functiondef('public.hr_admin_offer_letter_context(uuid)'::regprocedure), chr(13), '');
  n := replace(v, '''isDefault'', t.is_default)', '''isDefault'', t.is_default, ''form'', t.form)');
  if n = v then raise exception 'anchor: staff offer'; end if; execute n;

  /* the completion letter made by staff */
  v := replace(pg_get_functiondef('public.completion_letter_data(uuid,jsonb)'::regprocedure), chr(13), '');
  n := replace(v, 'v_fill jsonb := coalesce(p_fill, ''{}''::jsonb);', 'v_fill jsonb := coalesce(p_fill, ''{}''::jsonb); v_ans jsonb;');
  if n = v then raise exception 'anchor: completion declare'; end if; v := n;
  n := replace(v, '  return jsonb_build_object(''id'', c.id, ''missing'', to_jsonb(v_missing),',
    '  v_ans := hr.letter_answers(t.form, v_fill); v := v || (v_ans->''values'');' || chr(10)
    || '  return jsonb_build_object(''id'', c.id, ''missing'', to_jsonb(v_missing) || (v_ans->''missing''), ''form'', t.form,');
  if n = v then raise exception 'anchor: completion return'; end if; v := n;
  n := replace(v, 'from public.letter_variables lv), ''[]''::jsonb),', 'from public.letter_variables lv), ''[]''::jsonb) || hr.letter_question_registry(t.form),');
  if n = v then raise exception 'anchor: completion registry'; end if; execute n;
end $$;

/* ------------------------------------------------------------------ the letters students ask for */
alter table public.student_letter_requests add column answers jsonb, add column answers_by uuid, add column answers_at timestamptz;
comment on column public.student_letter_requests.answers is 'DYNAMIC-DOCUMENTS: what staff answered to the questions of the letter''s document ({"x_key": "answer"}); printed in the letter.';

/* The questions of the document a letter type is made from now (null = none). */
create or replace function skyline_private.student_letter_form(p_type text) returns jsonb language sql stable security definer set search_path = '' as $$
  select t.form from hr.sign_templates t where t.category = skyline_private.student_letter_category(p_type) and t.deleted_at is null and t.status = 'active' and t.kind = 'text'
   order by t.is_default desc, t.updated_at desc nulls last limit 1 $$;
revoke all on function skyline_private.student_letter_form(text) from public, anon, authenticated;

do $$
declare v text; n text;
begin
  -- a letter that asks staff a question waits for staff
  v := replace(pg_get_functiondef('skyline_private.student_letter_needs_approval(text)'::regprocedure), chr(13), '');
  n := replace(replace(v, ' IMMUTABLE', ' STABLE'), 'select p_type in (''attendance'', ''completion'', ''other'', ''leave'');', 'select p_type in (''attendance'', ''completion'', ''other'', ''leave'') or skyline_private.student_letter_form(p_type) is not null;');
  if n = v or n !~ 'student_letter_form' or n !~ ' STABLE' then raise exception 'anchor: needs approval'; end if; execute n;

  v := replace(pg_get_functiondef('public.student_letter_decide(uuid,boolean,text,text)'::regprocedure), chr(13), '');
  n := replace(v, 'raise exception ''Write the letter text first.'' using errcode = ''23514''; end if;', 'raise exception ''Write the letter text first.'' using errcode = ''23514''; end if;' || chr(10)
    || '    if jsonb_array_length(hr.letter_answers(skyline_private.student_letter_form(r.type), r.answers)->''missing'') > 0 then' || chr(10)
    || '      raise exception ''Answer the letter''''s questions first.'' using errcode = ''23514''; end if;');
  if n = v then raise exception 'anchor: decide'; end if; execute n;

  v := replace(pg_get_functiondef('public.student_letter_data(uuid)'::regprocedure), chr(13), '');
  n := replace(v, 'v_addr text;' || chr(10) || 'begin', 'v_addr text; v_ans jsonb;' || chr(10) || 'begin');
  if n = v then raise exception 'anchor: data declare'; end if; v := n;
  n := replace(v, '  return jsonb_build_object(''id'', r.id, ''missing'', to_jsonb(v_missing),',
    '  v_ans := hr.letter_answers(t.form, r.answers); v := v || (v_ans->''values'');' || chr(10)
    || '  return jsonb_build_object(''id'', r.id, ''missing'', to_jsonb(v_missing) || (v_ans->''missing''),');
  if n = v then raise exception 'anchor: data return'; end if; v := n;
  n := replace(v, 'from public.letter_variables lv), ''[]''::jsonb),', 'from public.letter_variables lv), ''[]''::jsonb) || hr.letter_question_registry(t.form),');
  if n = v then raise exception 'anchor: data registry'; end if; execute n;

  v := replace(pg_get_functiondef('public.student_letter_staff_open(uuid)'::regprocedure), chr(13), '');
  n := replace(v, 'return skyline_private.student_letter_row(r, true);', 'return skyline_private.student_letter_row(r, true) || jsonb_build_object(''answers'', coalesce(r.answers, ''{}''),' || chr(10)
    || '    ''form'', case when r.status in (''requested'', ''approved'') then skyline_private.student_letter_form(r.type) end);');
  if n = v then raise exception 'anchor: staff open'; end if; execute n;

  v := replace(pg_get_functiondef('public.student_letter_staff_choices(uuid)'::regprocedure), chr(13), '');
  n := replace(v, 'jsonb_agg(c || jsonb_build_object(''why'',', 'jsonb_agg(c || jsonb_build_object(''form'', skyline_private.student_letter_form(c->>''type''), ''why'',');
  if n = v then raise exception 'anchor: staff choices'; end if; execute n;
end $$;

/* Staff answer the questions of a letter that is not made yet. */
create or replace function public.student_letter_answers_save(p_request uuid, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.student_letter_requests; v_form jsonb; v jsonb;
begin
  -- rule-policy: security dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): SLIT staff answer a letter's questions, never in Switch view; no configurable value.
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff access required.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into r from public.student_letter_requests where id = p_request for update;
  if r.id is null then raise exception 'That request no longer exists.' using errcode = 'P0002'; end if;
  if r.type = 'completion' and not coalesce(public.certificate_copy_writer(), false) then raise exception 'Only an Admin or an RTO Manager can make a completion letter.' using errcode = '42501'; end if;
  -- rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): a letter already made keeps its answers; no configurable value.
  if r.status not in ('requested', 'approved') then raise exception 'This letter was already made or closed.' using errcode = '23514'; end if;
  v_form := skyline_private.student_letter_form(r.type);
  v := hr.letter_answers(v_form, p_answers);
  update public.student_letter_requests set answers = coalesce((select jsonb_object_agg(e.key, e.value->'raw') from jsonb_each(v->'values') e), '{}'), answers_by = auth.uid(), answers_at = now() where id = r.id;
  return jsonb_build_object('missing', v->'labels');
end $$;
revoke all on function public.student_letter_answers_save(uuid, jsonb) from public, anon;
grant execute on function public.student_letter_answers_save(uuid, jsonb) to authenticated;

/* ------------------------------------------------------------------ publishing: the questions and the wording they stand in, together */
drop function public.document_form_save(uuid, integer, jsonb, jsonb);
create or replace function public.document_form_save(p_id uuid, p_version integer, p_form jsonb, p_note jsonb default null, p_body jsonb default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare t hr.sign_templates; v_form jsonb; v_kind text; v_admin uuid := hr.require_admin();
begin
  perform hr.document_version_check(p_id, p_version);
  select * into t from hr.sign_templates where id = p_id and deleted_at is null for update;
  if not found then raise exception 'Document not found' using errcode = 'P0002'; end if;
  if t.status <> 'active' then raise exception 'This document is archived. Restore it first.' using errcode = '22023'; end if;
  v_kind := hr.document_form_kind(t.system_key, t.category);
  if v_kind <> 'application_form' and v_kind not like 'agent\_%' and not hr.letter_takes_questions(t.kind, t.category, t.system_key) then
    raise exception 'This document has no questions to change.' using errcode = '22023';
  end if;
  v_form := hr.document_form_clean(v_kind, p_form);
  if v_form is not distinct from t.form then return jsonb_build_object('unchanged', true, 'version', t.version, 'label', t.version_major || '.' || t.version_minor); end if;
  if octet_length(coalesce(p_note, '{}')::text) > 100000 then raise exception 'The list of changes is too long' using errcode = '22023'; end if;
  if v_kind = 'application_form' or v_kind like 'agent\_%' then p_body := null;
  elsif nullif(btrim(p_body->>'html'), '') is null then raise exception 'The wording is missing' using errcode = '22023'; end if;
  update hr.sign_templates set form = v_form, form_note = jsonb_strip_nulls(jsonb_build_object('file', p_note->'file', 'sha256', p_note->'sha256', 'path', p_note->'path', 'changes', p_note->'changes', 'at', to_jsonb(clock_timestamp()))),
    body_html = coalesce(p_body->>'html', body_html), body = coalesce(nullif(btrim(p_body->>'text'), ''), body),
    version = version + 1, updated_at = now() where id = p_id returning * into t;
  if p_body is not null and coalesce(jsonb_array_length(t.form->'added'), 0) <> coalesce(jsonb_array_length(v_form->'added'), 0) then
    raise exception 'A question does not stand in the wording. Try again.' using errcode = '22023';
  end if;
  insert into hr.sign_template_versions(template_id, version, snapshot, created_by) values (t.id, t.version, to_jsonb(t), v_admin);
  return jsonb_build_object('unchanged', false, 'version', t.version, 'label', t.version_major || '.' || t.version_minor);
end $$;
revoke all on function public.document_form_save(uuid, integer, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.document_form_save(uuid, integer, jsonb, jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';
