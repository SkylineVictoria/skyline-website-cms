-- UNIVERSAL-FORMS-MORE (owner 2026-12-29, "Finish the remaining limits and then release"): what the first version of the fill-in forms left out.
--   1. A fill-in form can ask for a file or a signature. Files go to the private bucket form-uploads, under <form>/<person>/<question>/, added only by
--      a person the open form was published to and read only by that person and Admins; nobody changes or deletes one.
--   2. An Admin can let people change their answer while the form is open: the earlier answer is kept in the answer's history.
--   3. Answers can be anonymous: the answer is stored without the person; that they answered is kept apart, so each still answers once.
--   4. A reminder: people who have not answered get a notice in the student and agent portals and a reminder line in every workspace. No email, no SMS.
--   5. The Responses data says how many have not answered yet, per workspace.
--   6. An answer is bound to the exact version the person opened: if the form was published again meanwhile, the answer is refused and the
--      person opens the form again, so no answer is ever read against other questions than the ones shown.
-- Nothing existing changes for a form already published: both new choices start off. AVETMISS: none of this is reported data.
-- Down: drop the policies and the bucket (empty), public.studio_form_answered and the added columns; put public.studio_forms, public.my_forms,
-- public.my_form_submit(uuid, jsonb) and hr.document_form_clean back from 20261228260000.
-- rules-register: UNIVERSAL-FORMS (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $s$
declare v text := replace(pg_get_functiondef('hr.document_form_clean(text, jsonb)'::regprocedure), chr(13), ''); n text;
begin
  if position('UF-MORE' in v) = 0 then
    n := replace(v, $q$      if coalesce(f->>'type', '') in ('file', 'signature') then raise exception '"%" cannot be a file or a signature on this form.', coalesce(f->>'label', '') using errcode = '22023'; end if;$q$,
      $q$      -- UF-MORE: a fill-in form can ask for a file or a signature$q$);
    if n = v then raise exception 'UNIVERSAL-FORMS-MORE anchor not found: document_form_clean'; end if;
    execute n;
  end if;
end $s$;

/* ------------------------------------------------------------------ the two choices, the reminder, the history of an answer */
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
alter table public.studio_form_live add column allow_changes boolean not null default false, add column anonymous boolean not null default false,
  add column reminded_at timestamptz, add column reminded_by uuid,
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): an anonymous answer cannot be found again, so it cannot be changed (fixed rules UNIVERSAL-FORMS); no configurable value.
  add constraint studio_form_live_modes check (not (allow_changes and anonymous));
alter table public.studio_form_responses alter column user_id drop not null,
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  add column files jsonb not null default '{}' check (jsonb_typeof(files) = 'object'),
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  add column updated_at timestamptz, add column changes integer not null default 0,
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the size of the kept earlier answers; no configurable value.
  add column history jsonb not null default '[]' check (jsonb_typeof(history) = 'array' and octet_length(history::text) <= 4000000);
create table public.studio_form_answered (
  item_id uuid not null references public.studio_items(id),
  user_id uuid not null references auth.users(id),
  answered_at timestamptz not null default now(),
  primary key (item_id, user_id)
);
comment on table public.studio_form_answered is 'UNIVERSAL-FORMS: who has answered a fill-in form (kept apart from the answer, so an anonymous answer names nobody)';
create index studio_form_answered_user on public.studio_form_answered (user_id);
insert into public.studio_form_answered (item_id, user_id, answered_at) select item_id, user_id, submitted_at from public.studio_form_responses where user_id is not null on conflict do nothing;
alter table public.studio_form_answered enable row level security;
revoke all on public.studio_form_answered from public, anon, authenticated;
select public.admin_view_attach('public.studio_form_answered');

/* Everyone a form published to these workspaces reaches: the same active records the workspaces open with. */
create or replace function skyline_private.form_people(p_audiences text[]) returns table (user_id uuid, audience text) language sql stable security definer set search_path = '' as $$
  -- rule-policy: security universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): who a published form reaches: active students, staff and agents with a login; no configurable value.
  select distinct on (x.u) x.u, x.a from (
    select p.auth_user_id u, 'student' a from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id and p.status = 'Active'
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      join public.enrollment_students s on s.id = m.student_id and s.status = 'Active' where m.status = 'Active' and m.role = 'student' and 'student' = any (p_audiences)
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    union all select sp.auth_user_id, 'staff' from hr.staff_profiles sp where sp.status = 'active' and 'staff' = any (p_audiences)
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    union all select p.auth_user_id, 'agent' from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id and p.status = 'Active'
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      where m.status = 'Active' and m.role in ('agent', 'agency_admin') and 'agent' = any (p_audiences)) x
   where x.u is not null order by x.u, x.a $$;
revoke all on function skyline_private.form_people(text[]) from public, anon, authenticated;

/* ------------------------------------------------------------------ files */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a file given on a fill-in form: PDF, JPG or PNG up to 10 MB, as on the other forms; no configurable value.
values ('form-uploads', 'form-uploads', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
/* <form>/<person>/<question>/<file>: the person's own folder, of an open form published to them that asks for this file (never an anonymous one). */
create or replace function public.studio_form_upload_ok(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  -- rule-policy: security universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): who may add a file to a fill-in form (fixed rules UNIVERSAL-FORMS); no configurable value.
  select auth.uid() is not null and array_length(storage.foldername(p_name), 1) = 3 and (storage.foldername(p_name))[2] = auth.uid()::text
    and exists (select 1 from public.studio_form_live l join public.studio_versions v on v.id = l.version_id
      where l.item_id::text = (storage.foldername(p_name))[1] and l.open and not l.anonymous and l.audiences && skyline_private.form_audiences()
        and exists (select 1 from jsonb_array_elements(coalesce(v.content #> '{form,added}', '[]'::jsonb)) q where q ->> 'type' = 'file' and q ->> 'key' = (storage.foldername(p_name))[3])) $$;
revoke all on function public.studio_form_upload_ok(text) from public, anon;
grant execute on function public.studio_form_upload_ok(text) to authenticated;
drop policy if exists form_uploads_add on storage.objects;
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create policy form_uploads_add on storage.objects for insert to authenticated with check (bucket_id = 'form-uploads' and public.studio_form_upload_ok(objects.name));
drop policy if exists form_uploads_read on storage.objects;
-- rule-policy: security universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a file given on a fill-in form is read by the person who gave it and by Admins (fixed rules UNIVERSAL-FORMS); no configurable value.
create policy form_uploads_read on storage.objects for select to authenticated using (bucket_id = 'form-uploads' and ((storage.foldername(objects.name))[2] = auth.uid()::text or public.cms_is_admin()));

/* ------------------------------------------------------------------ Admins */
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create or replace function public.studio_forms(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); it public.studio_items; v public.studio_versions; l public.studio_form_live; a text[]; v_item uuid := nullif(p_args ->> 'item', '')::uuid; v_num text;
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  v_changes boolean := coalesce((p_args ->> 'allow_changes')::boolean, false); v_anon boolean := coalesce((p_args ->> 'anonymous')::boolean, false); v_n integer; v_told integer;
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
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): anonymous answers: never with a file or a signature, never changed afterwards, and not switched once answers are in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if v_anon and v_changes then raise exception 'An anonymous answer cannot be changed afterwards: pick one of the two.' using errcode = '23514'; end if;
    if v_anon and exists (select 1 from jsonb_array_elements(v.content #> '{form,added}') q where q ->> 'type' in ('file', 'signature')) then
      raise exception 'A form that asks for a file or a signature cannot be anonymous.' using errcode = '23514'; end if;
    if l.item_id is not null and l.anonymous is distinct from v_anon and exists (select 1 from public.studio_form_responses r where r.item_id = it.id) then
      raise exception 'Answers are already in: whether they are anonymous cannot change now.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if l.item_id is not null and l.open and l.version_id = v.id and l.audiences = a and l.allow_changes = v_changes and l.anonymous = v_anon then return jsonb_build_object('same', true, 'version', v.id); end if;
    insert into public.studio_form_live (item_id, tenant_id, version_id, audiences, open, published_by, published_at, closed_at, allow_changes, anonymous)
    values (it.id, it.tenant_id, v.id, a, true, me, now(), null, v_changes, v_anon)
    on conflict (item_id) do update set version_id = excluded.version_id, audiences = excluded.audiences, open = true, published_by = me, published_at = now(), closed_at = null,
      allow_changes = excluded.allow_changes, anonymous = excluded.anonymous;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, v.id, 'apply', 'Published to ' || array_to_string(a, ', '),
      jsonb_build_object('fill_in', true, 'audiences', a, 'allow_changes', v_changes, 'anonymous', v_anon));
    return jsonb_build_object('version', v.id, 'audiences', a);

  elsif p_action = 'close' then
    if l.item_id is null or not l.open then return jsonb_build_object('same', true); end if;
    update public.studio_form_live set open = false, closed_at = now() where item_id = it.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, l.version_id, 'apply', 'Closed: no more answers are taken', jsonb_build_object('fill_in', true, 'closed', true));
    return jsonb_build_object('closed', true);

  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  elsif p_action = 'remind' then
    if l.item_id is null or not l.open then raise exception 'The form is not in a workspace.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a reminder at most once a day, as a notice in the portal and a line in the workspace, never an email or SMS (fixed rules UNIVERSAL-FORMS); no configurable value.
    if l.reminded_at > now() - interval '24 hours' then raise exception 'A reminder was sent less than a day ago.' using errcode = '23514'; end if;
    select count(*) into v_n from skyline_private.form_people(l.audiences) p where not exists (select 1 from public.studio_form_answered d where d.item_id = it.id and d.user_id = p.user_id);
    if v_n = 0 then raise exception 'Everyone has answered.' using errcode = '23514'; end if;
    update public.studio_form_live set reminded_at = now(), reminded_by = me where item_id = it.id;
    select coalesce(nullif(sv.content ->> 'title', ''), it.name) into v_num from public.studio_versions sv where sv.id = l.version_id;
    with told as (insert into public.portal_notifications (recipient, reference, event, title, message, tenant_id)
      select p.user_id, left(v_num, 100), 'form_reminder', 'A form is waiting for you', 'Please fill in "' || v_num || '". It is at the top of your workspace.', l.tenant_id
        from skyline_private.form_people(l.audiences) p where p.audience in ('student', 'agent') and not exists (select 1 from public.studio_form_answered d where d.item_id = it.id and d.user_id = p.user_id)
      returning 1) select count(*) into v_told from told;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, l.version_id, 'apply', 'Reminder to ' || v_n || ' who have not answered', jsonb_build_object('fill_in', true, 'reminded', v_n, 'notices', v_told));
    return jsonb_build_object('reminded', v_n, 'notices', v_told);

  elsif p_action = 'responses' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select format('%s.%s.%s.%s', major, minor, patch, revision) into v_num from public.studio_versions where id = l.version_id;
    return jsonb_build_object(
      'live', case when l.item_id is null then null else jsonb_build_object('version', l.version_id, 'number', v_num, 'audiences', l.audiences, 'open', l.open, 'published_at', l.published_at, 'closed_at', l.closed_at,
        'allow_changes', l.allow_changes, 'anonymous', l.anonymous, 'reminded_at', l.reminded_at) end,
      'total', (select count(*) from public.studio_form_responses r where r.item_id = it.id),
      'by_audience', coalesce((select jsonb_object_agg(x.audience, x.n) from (select r.audience, count(*) n from public.studio_form_responses r where r.item_id = it.id group by 1) x), '{}'::jsonb),
      -- who it reaches now and has not answered, per workspace
      'waiting', case when l.item_id is null or not l.open then '{}'::jsonb else coalesce((select jsonb_object_agg(x.audience, x.n) from (select p.audience, count(*) n from skyline_private.form_people(l.audiences) p
        where not exists (select 1 from public.studio_form_answered d where d.item_id = it.id and d.user_id = p.user_id) group by 1) x), '{}'::jsonb) end,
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
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'person', r.person, 'audience', r.audience, 'submitted_at', r.submitted_at, 'answers', r.answers, 'files', r.files, 'changes', r.changes, 'updated_at', r.updated_at,
          'number', (select format('%s.%s.%s.%s', sv.major, sv.minor, sv.patch, sv.revision) from public.studio_versions sv where sv.id = r.version_id)) order by r.submitted_at desc)
        -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        from (select * from public.studio_form_responses x where x.item_id = it.id order by x.submitted_at desc limit 500) r), '[]'::jsonb));
  end if;
  raise exception 'Unknown action' using errcode = '22023';
end $$;

/* ------------------------------------------------------------------ the person */
create or replace function public.my_forms() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('item', l.item_id, 'title', coalesce(nullif(v.content ->> 'title', ''), i.name), 'description', i.description,
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision), 'version', l.version_id, 'questions', v.content #> '{form,added}',
      'sent_at', d.answered_at, 'allow_changes', l.allow_changes, 'anonymous', l.anonymous, 'reminded', l.reminded_at is not null and d.user_id is null,
      -- their own answer, to change it where that is allowed
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'answers', case when l.allow_changes then (select r.answers from public.studio_form_responses r where r.item_id = l.item_id and r.user_id = auth.uid()) end,
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'files', case when l.allow_changes then (select r.files from public.studio_form_responses r where r.item_id = l.item_id and r.user_id = auth.uid()) end) order by l.published_at desc), '[]'::jsonb)
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    from public.studio_form_live l join public.studio_items i on i.id = l.item_id and i.status = 'active' join public.studio_versions v on v.id = l.version_id
    left join public.studio_form_answered d on d.item_id = l.item_id and d.user_id = auth.uid()
   where auth.uid() is not null and l.open and l.audiences && skyline_private.form_audiences() and l.tenant_id is not distinct from i.tenant_id $$;
drop function public.my_form_submit(uuid, jsonb);
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create or replace function public.my_form_submit(p_item uuid, p_answers jsonb, p_files jsonb default '{}'::jsonb, p_version uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
declare me uuid := auth.uid(); l public.studio_form_live; v public.studio_versions; mine text[] := skyline_private.form_audiences(); q jsonb; v_kept jsonb := '{}'; v_files jsonb := '{}'; v_why text; v_val jsonb; v_name text; v_path text;
  v_done boolean; v_aud text;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into l from public.studio_form_live where item_id = p_item for share;
  -- rule-policy: security universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form is answered only by the people it was published to, while it is open, once each (fixed rules UNIVERSAL-FORMS); no configurable value.
  if l.item_id is null or not l.open or not (l.audiences && mine) or not exists (select 1 from public.studio_items i where i.id = l.item_id and i.status = 'active') then
    raise exception 'This form is not open for you.' using errcode = '42501'; end if;
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): an answer belongs to the exact version the person opened (fixed rules UNIVERSAL-FORMS); no configurable value.
  if p_version is distinct from l.version_id then raise exception 'This form has changed since you opened it. Open it again to see the questions as they are now.' using errcode = '40001', hint = 'form_changed'; end if;
  -- one at a time per person and form: two sends at once cannot both count
  perform pg_advisory_xact_lock(hashtextextended('studio_form:' || p_item::text || ':' || me::text, 0));
  v_done := exists (select 1 from public.studio_form_answered d where d.item_id = p_item and d.user_id = me);
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): an answer is changed only where the Admin allowed it, while the form is open (fixed rules UNIVERSAL-FORMS); no configurable value.
  if v_done and not l.allow_changes then raise exception 'You have already sent this form.' using errcode = '23505'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or jsonb_typeof(coalesce(p_files, '{}'::jsonb)) is distinct from 'object' then raise exception 'Check your answers.' using errcode = '22023'; end if;
  select * into v from public.studio_versions where id = l.version_id;
  -- every question of the version they were given: one that does not apply is left out, the others are checked by the form's own rules
  for q in select value from jsonb_array_elements(coalesce(v.content #> '{form,added}', '[]'::jsonb)) loop
    if q ? 'showIf' and not public.portal_condition_met(q -> 'showIf', p_answers) then continue; end if;
    v_val := p_answers -> (q ->> 'key');
    if v_val is not null and jsonb_typeof(v_val) <> 'string' then raise exception 'Check your answers.' using errcode = '22023'; end if;
    v_why := skyline_private.form_answer_problem(q, v_val, null, null);
    if v_why <> '' then raise exception '%.', v_why using errcode = '23514'; end if;
    if btrim(coalesce(v_val #>> '{}', '')) = '' then continue; end if;
    if q ->> 'type' = 'file' then
      -- the file itself: in this person's own folder for this question, and really there
      v_path := p_files ->> (q ->> 'key');
      if v_path is null or v_path not like p_item::text || '/' || me::text || '/' || (q ->> 'key') || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'form-uploads' and o.name = v_path) then
        raise exception 'Upload the file for "%".', q ->> 'label' using errcode = '23514'; end if;
      v_files := v_files || jsonb_build_object(q ->> 'key', v_path);
    end if;
    v_kept := v_kept || jsonb_build_object(q ->> 'key', btrim(v_val #>> '{}'));
  end loop;
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  v_aud := (select x from unnest(l.audiences) x where x = any (mine) order by x limit 1);
  if l.anonymous then
    insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers) values (l.tenant_id, l.item_id, l.version_id, null, v_aud, '', v_kept);
  elsif v_done then
    update public.studio_form_responses r set history = r.history || jsonb_build_object('answers', r.answers, 'files', r.files, 'version', r.version_id, 'until', now()),
      answers = v_kept, files = v_files, version_id = l.version_id, updated_at = now(), changes = r.changes + 1 where r.item_id = p_item and r.user_id = me;
    return jsonb_build_object('sent', true, 'changed', true);
  else
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select coalesce(nullif(btrim(p.full_name), ''), nullif(p.email, '')) into v_name from public.portal_profiles p where p.auth_user_id = me limit 1;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if v_name is null then select nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '') into v_name from hr.staff_profiles s where s.auth_user_id = me limit 1; end if;
    if v_name is null then select u.email into v_name from auth.users u where u.id = me; end if;
    insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers, files) values (l.tenant_id, l.item_id, l.version_id, me, v_aud, left(coalesce(v_name, ''), 200), v_kept, v_files);
  end if;
  insert into public.studio_form_answered (item_id, user_id) values (p_item, me);
  return jsonb_build_object('sent', true);
end $$;
revoke all on function public.my_forms(), public.my_form_submit(uuid, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.my_forms(), public.my_form_submit(uuid, jsonb, jsonb, uuid) to authenticated;
revoke all on function public.studio_forms(text, jsonb) from public, anon;
grant execute on function public.studio_forms(text, jsonb) to authenticated;
notify pgrst, 'reload schema';
