-- UNIVERSAL-FORMS (owner 2026-12-28, "Build the Universal Form Builder, finish all and then release"): a form made in Document Studio that belongs to
-- no existing workflow. It is a Studio form whose version holds its own questions (the same question set, editor and answer checks as every other
-- form: form_kind 'custom_form'); an Admin publishes one exact published version to the Student, Staff and / or Agent workspace, people there answer
-- it once, and the answers are kept with the version they were given.
--   1. 'custom_form' is a kind of form Studio accepts: only its own questions, no file or signature yet, a condition looks at one of its own questions.
--   2. public.studio_form_live: which version people see, for whom, open or closed. public.studio_form_responses: one answer per person per form.
--   3. public.studio_forms (Admins): publish, close, state, responses with counts. public.my_forms / public.my_form_submit (the signed-in person).
-- Nothing existing changes: no other form, application, request or document is read or written. AVETMISS: none of this is reported data.
-- Down: drop the three functions and the two tables, and put public.studio_form_check, public.studio_template_check and hr.document_form_clean back.
-- rules-register: UNIVERSAL-FORMS (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text, p_tag text) returns void language plpgsql as $s$
declare v text := replace(pg_get_functiondef(p_fn), chr(13), ''); n text;
begin
  if position(p_tag in v) > 0 then return; end if;
  n := replace(v, p_old, p_new);
  if n = v then raise exception 'UNIVERSAL-FORMS anchor not found in %: %', p_fn, p_tag; end if;
  execute n;
end $s$;

/* ------------------------------------------------------------------ the kind of form */
select pg_temp.swap('public.studio_form_check(jsonb)'::regprocedure, $q$and not coalesce(p_content ->> 'form_kind', '') = any (public.studio_question_forms()) then$q$,
  $q$and not coalesce(p_content ->> 'form_kind', '') = any (public.studio_question_forms()) and coalesce(p_content ->> 'form_kind', '') <> 'custom_form' then$q$, $q$<> 'custom_form'$q$);
select pg_temp.swap('public.studio_template_check(text, jsonb, uuid)'::regprocedure, $q$/* QUESTIONS-ONLY */ if coalesce(p_content ->> 'form_kind', '') = any (public.studio_question_forms()) then$q$,
  $q$/* QUESTIONS-ONLY */ if coalesce(p_content ->> 'form_kind', '') = any (public.studio_question_forms()) or p_content ->> 'form_kind' = 'custom_form' then$q$, $q$= 'custom_form'$q$);
-- its questions are all its own; it is not a letter, so a question can be optional or depend on another answer
select pg_temp.swap('hr.document_form_clean(text, jsonb)'::regprocedure, $q$  if p_category = 'staff_registration_form' then$q$,
  $q$  if p_category = 'custom_form' then
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): what a form made in Document Studio can ask (fixed rules UNIVERSAL-FORMS); no configurable value.
    if coalesce(p_form->'removed', '[]') <> '[]' or coalesce(p_form->'changed', '{}') <> '{}' then raise exception 'This form has only its own questions: add, change or remove them directly.' using errcode = '23514'; end if;
    for f in select value from jsonb_array_elements(case when jsonb_typeof(p_form->'added') = 'array' then p_form->'added' else '[]'::jsonb end) loop
      if coalesce(f->>'type', '') in ('file', 'signature') then raise exception '"%" cannot be a file or a signature on this form.', coalesce(f->>'label', '') using errcode = '22023'; end if;
      if nullif(f->'showIf'->>'field', '') is not null and f->'showIf'->>'field' not like 'x\_%' then raise exception '"%" is shown by a question that is not on the form', coalesce(f->>'label', '') using errcode = '22023'; end if;
    end loop;
  end if;
  if p_category = 'staff_registration_form' then$q$, $q$p_category = 'custom_form'$q$);
select pg_temp.swap('hr.document_form_clean(text, jsonb)'::regprocedure, $q$not in ('application_form', 'staff_registration_form') then$q$,
  $q$not in ('application_form', 'staff_registration_form', 'custom_form') then$q$, $q$'staff_registration_form', 'custom_form')$q$);

/* ------------------------------------------------------------------ where a form is published, and the answers */
create table public.studio_form_live (
  item_id uuid primary key references public.studio_items(id),
  tenant_id uuid default public.tenant_current(),
  version_id uuid not null references public.studio_versions(id),
  -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): the workspaces a form can be published to (fixed rules UNIVERSAL-FORMS); no configurable value.
  audiences text[] not null check (cardinality(audiences) between 1 and 3 and audiences <@ array['student', 'staff', 'agent']),
  open boolean not null default true,
  published_by uuid,
  published_at timestamptz not null default now(),
  closed_at timestamptz
);
comment on table public.studio_form_live is 'UNIVERSAL-FORMS: the published version of a Document Studio form people can fill in, and the workspaces it is in';
create table public.studio_form_responses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  item_id uuid not null references public.studio_items(id),
  version_id uuid not null references public.studio_versions(id),
  user_id uuid not null references auth.users(id),
  -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): the workspace an answer came from (fixed rules UNIVERSAL-FORMS); no configurable value.
  audience text not null check (audience in ('student', 'staff', 'agent')),
  person text not null default '' check (char_length(person) <= 200),
  -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): the size of one stored answer set; no configurable value.
  answers jsonb not null check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 400000),
  submitted_at timestamptz not null default now(),
  unique (item_id, user_id)
);
comment on table public.studio_form_responses is 'UNIVERSAL-FORMS: one person''s answers to a Document Studio form, with the exact version they answered';
create index studio_form_responses_item on public.studio_form_responses (item_id, submitted_at desc);
create index studio_form_responses_user on public.studio_form_responses (user_id);
create index studio_form_responses_version on public.studio_form_responses (version_id);
create index studio_form_live_version on public.studio_form_live (version_id);
alter table public.studio_form_live enable row level security;
alter table public.studio_form_responses enable row level security;
revoke all on public.studio_form_live, public.studio_form_responses from public, anon, authenticated;
select public.admin_view_attach('public.studio_form_live');
select public.admin_view_attach('public.studio_form_responses');

/* The workspaces the signed-in person is in. */
create or replace function skyline_private.form_audiences() returns text[] language sql stable security definer set search_path = '' as $$
  -- rule-policy: security universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): who is a student, a staff member or an agent for a published form: the same active records the workspaces open with; no configurable value.
  select array_remove(array[
    case when public.portal_student_id() is not null then 'student' end,
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    case when exists (select 1 from hr.staff_profiles p where p.auth_user_id = auth.uid() and p.status = 'active') then 'staff' end,
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    case when exists (select 1 from public.agency_memberships m where m.user_id = public.portal_profile_id() and m.status = 'Active' and m.role in ('agent', 'agency_admin')) then 'agent' end], null) $$;
revoke all on function skyline_private.form_audiences() from public, anon, authenticated;

/* ------------------------------------------------------------------ Admins: publish, close, read the answers */
-- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create or replace function public.studio_forms(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); it public.studio_items; v public.studio_versions; l public.studio_form_live; a text[]; v_item uuid := nullif(p_args ->> 'item', '')::uuid; v_num text;
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select * into it from public.studio_items where id = v_item and public.tenant_scope(tenant_id);
  if it.id is null then raise exception 'This form was not found.' using errcode = 'P0002'; end if;
  select * into l from public.studio_form_live where item_id = it.id;

  if p_action = 'publish' then
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): only a published version of a form made in Studio reaches people, in the workspaces an Admin picks (fixed rules UNIVERSAL-FORMS); no configurable value.
    if it.kind <> 'form_template' or it.status <> 'active' then raise exception 'Pick an active form.' using errcode = '23514'; end if;
    select * into v from public.studio_versions where id = public.studio_current_version(it.id);
    if v.id is null then raise exception 'Publish the form first: people only get a published version.' using errcode = '23514'; end if;
    if v.content ->> 'form_kind' is distinct from 'custom_form' then raise exception 'This form belongs to a workflow: connect it under Connections.' using errcode = '23514'; end if;
    if jsonb_array_length(coalesce(v.content #> '{form,added}', '[]'::jsonb)) = 0 then raise exception 'Add at least one question first.' using errcode = '23514'; end if;
    select coalesce(array_agg(distinct x order by x), '{}') into a from jsonb_array_elements_text(case when jsonb_typeof(p_args -> 'audiences') = 'array' then p_args -> 'audiences' else '[]'::jsonb end) x;
    if cardinality(a) = 0 or not a <@ array['student', 'staff', 'agent'] then raise exception 'Pick who fills it in: students, staff or agents.' using errcode = '22023'; end if;
    if l.item_id is not null and l.open and l.version_id = v.id and l.audiences = a then return jsonb_build_object('same', true, 'version', v.id); end if;
    insert into public.studio_form_live (item_id, tenant_id, version_id, audiences, open, published_by, published_at, closed_at) values (it.id, it.tenant_id, v.id, a, true, me, now(), null)
    on conflict (item_id) do update set version_id = excluded.version_id, audiences = excluded.audiences, open = true, published_by = me, published_at = now(), closed_at = null;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, v.id, 'apply', 'Published to ' || array_to_string(a, ', '), jsonb_build_object('fill_in', true, 'audiences', a));
    return jsonb_build_object('version', v.id, 'audiences', a);

  elsif p_action = 'close' then
    if l.item_id is null or not l.open then return jsonb_build_object('same', true); end if;
    update public.studio_form_live set open = false, closed_at = now() where item_id = it.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, l.version_id, 'apply', 'Closed: no more answers are taken', jsonb_build_object('fill_in', true, 'closed', true));
    return jsonb_build_object('closed', true);

  elsif p_action = 'responses' then
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select format('%s.%s.%s.%s', major, minor, patch, revision) into v_num from public.studio_versions where id = l.version_id;
    return jsonb_build_object(
      'live', case when l.item_id is null then null else jsonb_build_object('version', l.version_id, 'number', v_num, 'audiences', l.audiences, 'open', l.open, 'published_at', l.published_at, 'closed_at', l.closed_at) end,
      'total', (select count(*) from public.studio_form_responses r where r.item_id = it.id),
      'by_audience', coalesce((select jsonb_object_agg(x.audience, x.n) from (select r.audience, count(*) n from public.studio_form_responses r where r.item_id = it.id group by 1) x), '{}'::jsonb),
      -- every question any answered version asked, newest wording first, with how often each answer was given
      'questions', coalesce((select jsonb_agg(jsonb_build_object('key', q.key, 'label', q.label, 'type', q.type, 'answered', q.answered, 'counts', q.counts) order by q.first_seen, q.pos) from (
          select k.key, k.label, k.type, k.first_seen, k.pos,
            (select count(*) from public.studio_form_responses r where r.item_id = it.id and btrim(coalesce(r.answers ->> k.key, '')) <> '') answered,
            case when k.type in ('yes_no', 'choice') then coalesce((select jsonb_object_agg(c.answer, c.n) from (select r.answers ->> k.key answer, count(*) n from public.studio_form_responses r
              where r.item_id = it.id and btrim(coalesce(r.answers ->> k.key, '')) <> '' group by 1) c), '{}'::jsonb) end counts
          from (select distinct on (f.value ->> 'key') f.value ->> 'key' key, f.value ->> 'label' label, f.value ->> 'type' type, min(sv.created_at) over (partition by f.value ->> 'key') first_seen, f.ordinality pos
                  from public.studio_versions sv, jsonb_array_elements(coalesce(sv.content #> '{form,added}', '[]'::jsonb)) with ordinality f
                 where sv.item_id = it.id and (sv.id = l.version_id or sv.id in (select r.version_id from public.studio_form_responses r where r.item_id = it.id))
                 order by f.value ->> 'key', sv.created_at desc) k) q), '[]'::jsonb),
      -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): the newest answers listed on the screen (the counts are of all); display only.
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'person', r.person, 'audience', r.audience, 'submitted_at', r.submitted_at, 'answers', r.answers,
          'number', (select format('%s.%s.%s.%s', sv.major, sv.minor, sv.patch, sv.revision) from public.studio_versions sv where sv.id = r.version_id)) order by r.submitted_at desc)
        -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        from (select * from public.studio_form_responses x where x.item_id = it.id order by x.submitted_at desc limit 500) r), '[]'::jsonb));
  end if;
  raise exception 'Unknown action' using errcode = '22023';
end $$;
revoke all on function public.studio_forms(text, jsonb) from public, anon;
grant execute on function public.studio_forms(text, jsonb) to authenticated;

/* ------------------------------------------------------------------ the person: the forms waiting for them, and sending one */
create or replace function public.my_forms() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('item', l.item_id, 'title', coalesce(nullif(v.content ->> 'title', ''), i.name), 'description', i.description,
      -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision), 'questions', v.content #> '{form,added}',
      'sent_at', (select r.submitted_at from public.studio_form_responses r where r.item_id = l.item_id and r.user_id = auth.uid())) order by l.published_at desc), '[]'::jsonb)
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    from public.studio_form_live l join public.studio_items i on i.id = l.item_id and i.status = 'active' join public.studio_versions v on v.id = l.version_id
   where auth.uid() is not null and l.open and l.audiences && skyline_private.form_audiences() and l.tenant_id is not distinct from i.tenant_id $$;
create or replace function public.my_form_submit(p_item uuid, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
-- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
declare me uuid := auth.uid(); l public.studio_form_live; v public.studio_versions; mine text[] := skyline_private.form_audiences(); q jsonb; v_kept jsonb := '{}'; v_why text; v_val jsonb; v_name text;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into l from public.studio_form_live where item_id = p_item for share;
  -- rule-policy: security universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form is answered only by the people it was published to, while it is open, once each (fixed rules UNIVERSAL-FORMS); no configurable value.
  if l.item_id is null or not l.open or not (l.audiences && mine) or not exists (select 1 from public.studio_items i where i.id = l.item_id and i.status = 'active') then
    raise exception 'This form is not open for you.' using errcode = '42501'; end if;
  if exists (select 1 from public.studio_form_responses r where r.item_id = p_item and r.user_id = me) then raise exception 'You have already sent this form.' using errcode = '23505'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' then raise exception 'Check your answers.' using errcode = '22023'; end if;
  select * into v from public.studio_versions where id = l.version_id;
  -- every question of the version they were given: one that does not apply is left out, the others are checked by the form's own rules
  for q in select value from jsonb_array_elements(coalesce(v.content #> '{form,added}', '[]'::jsonb)) loop
    if q ? 'showIf' and not public.portal_condition_met(q -> 'showIf', p_answers) then continue; end if;
    v_val := p_answers -> (q ->> 'key');
    if v_val is not null and jsonb_typeof(v_val) <> 'string' then raise exception 'Check your answers.' using errcode = '22023'; end if;
    v_why := skyline_private.form_answer_problem(q, v_val, null, null);
    if v_why <> '' then raise exception '%.', v_why using errcode = '23514'; end if;
    if btrim(coalesce(v_val #>> '{}', '')) <> '' then v_kept := v_kept || jsonb_build_object(q ->> 'key', btrim(v_val #>> '{}')); end if;
  end loop;
  -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  select coalesce(nullif(btrim(p.full_name), ''), nullif(p.email, '')) into v_name from public.portal_profiles p where p.auth_user_id = me limit 1;
  -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  if v_name is null then select nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '') into v_name from hr.staff_profiles s where s.auth_user_id = me limit 1; end if;
  if v_name is null then select u.email into v_name from auth.users u where u.id = me; end if;
  insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers)
  -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  values (l.tenant_id, l.item_id, l.version_id, me, (select x from unnest(l.audiences) x where x = any (mine) order by x limit 1), left(coalesce(v_name, ''), 200), v_kept);
  return jsonb_build_object('sent', true);
end $$;
revoke all on function public.my_forms(), public.my_form_submit(uuid, jsonb) from public, anon;
grant execute on function public.my_forms(), public.my_form_submit(uuid, jsonb) to authenticated;
drop function pg_temp.swap(regprocedure, text, text, text);
notify pgrst, 'reload schema';
