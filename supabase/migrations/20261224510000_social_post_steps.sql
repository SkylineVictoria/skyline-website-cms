-- SOCIAL part 2, second file (owner 2026-12-23): saving, approval, the work queue and the timer of the posts.
-- rules-register: SOCIAL

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function skyline_private.social_post_json(x public.social_posts, p_full boolean default false) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', x.id, 'kind', x.kind, 'title', x.title, 'body', x.body, 'bigWords', x.big_words, 'look', x.look, 'alt', x.alt, 'firstComment', x.first_comment, 'lines', x.lines,
    'courseId', x.course_id, 'linkUrl', x.link_url, 'people', x.people, 'permissionIds', to_jsonb(x.permission_ids), 'overrides', x.overrides, 'platforms', to_jsonb(x.platforms), 'status', x.status,
    'goAt', x.go_at, 'day', to_char(x.go_at at time zone 'Australia/Melbourne', 'YYYY-MM-DD'), 'time', to_char(x.go_at at time zone 'Australia/Melbourne', 'HH24:MI'), 'version', x.version, 'note', x.note, 'by', x.created_by_name,
    'media', (select jsonb_build_object('id', m.id, 'path', m.path, 'kind', m.kind, 'width', m.width, 'height', m.height, 'seconds', m.seconds) from public.social_media m where m.id = x.media_id),
    'targets', coalesce((select jsonb_agg(jsonb_build_object('platform', t.platform, 'state', t.state, 'url', t.url, 'error', t.error, 'postedAt', t.posted_at, 'account', a.name, 'clicks', (select count(*) from public.social_link_clicks k where k.target_id = t.id)) order by t.platform)
      from public.social_post_targets t left join public.social_accounts a on a.id = t.account_id where t.post_id = x.id), '[]'::jsonb))
    || case when p_full then jsonb_build_object('problems', to_jsonb(skyline_private.social_problems(x)), 'texts', (select coalesce(jsonb_object_agg(p, skyline_private.social_text(x, p)), '{}'::jsonb) from unnest(x.platforms) p),
      'history', (select coalesce(jsonb_agg(jsonb_build_object('at', h.at, 'by', h.actor_name, 'action', h.action, 'detail', h.detail) order by h.at desc), '[]'::jsonb) from public.social_audit h where h.subject = x.id::text)) else '{}'::jsonb end $$;

create or replace function skyline_private.social_post_row(p_id uuid, p_version integer default null) returns public.social_posts language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.social_posts; begin
  select * into x from public.social_posts where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if x.id is null then raise exception 'This post was not found.' using errcode = 'P0002'; end if;
  if p_version is not null and p_version <> x.version then raise exception 'Someone else changed this post. Open it again to see the newest words.' using errcode = '40001'; end if;
  return x; end $$;

create or replace function public.social_post_get(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare x public.social_posts; begin
  perform skyline_private.social_need('writer');
  select * into x from public.social_posts where id = p_id and tenant_id is not distinct from public.tenant_current();
  if x.id is null then raise exception 'This post was not found.' using errcode = 'P0002'; end if;
  return skyline_private.social_post_json(x, true); end $$;

create or replace function public.social_posts_list(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.social_need('writer');
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  return coalesce((select jsonb_agg(skyline_private.social_post_json(x) order by x.go_at nulls last, x.updated_at desc) from public.social_posts x where x.tenant_id is not distinct from public.tenant_current() and x.status <> 'cancelled'
    and (x.go_at is null or (x.go_at at time zone 'Australia/Melbourne')::date between p_from and p_to)), '[]'::jsonb); end $$;

-- Saves the words. A change to a waiting or approved post makes it a draft again; what is going out or is out cannot be changed.
create or replace function public.social_post_save(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.social_posts; o public.social_posts; v_new boolean := nullif(p->>'id', '') is null; v_plat text[]; begin
  perform skyline_private.social_need('writer');
  if not v_new then select * into o from skyline_private.social_post_row((p->>'id')::uuid, (p->>'version')::integer);
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if o.status in ('posting', 'posted') then raise exception 'This post is already out. Make a new one.' using errcode = '22023'; end if; end if;
  x := o; x.kind := coalesce(p->>'kind', o.kind, 'post'); x.title := left(btrim(coalesce(p->>'title', '')), 100); x.body := left(coalesce(p->>'body', ''), 6000); x.big_words := left(btrim(coalesce(p->>'bigWords', '')), 120);
  x.look := coalesce(p->>'look', 'orange'); x.alt := left(btrim(coalesce(p->>'alt', '')), 1000); x.first_comment := left(btrim(coalesce(p->>'firstComment', '')), 1000); x.media_id := nullif(p->>'mediaId', '')::uuid;
  x.lines := coalesce(p->'lines', '[]'); x.course_id := nullif(p->>'courseId', ''); x.link_url := nullif(btrim(coalesce(p->>'linkUrl', '')), ''); x.people := nullif(p->>'people', '');
  x.permission_ids := case when x.people = 'yes' then coalesce(array(select jsonb_array_elements_text(coalesce(p->'permissionIds', '[]'))::uuid), '{}') else '{}' end; x.overrides := coalesce(p->'overrides', '{}');
  v_plat := array(select distinct q from jsonb_array_elements_text(coalesce(p->'platforms', '[]')) q where q in ('facebook', 'instagram', 'threads', 'linkedin', 'tiktok', 'youtube', 'x', 'google') order by q); x.platforms := v_plat;
  if x.link_url is not null and x.link_url !~ '^https://[a-z0-9.-]+\.[a-z]{2,}(/\S*)?$' then raise exception 'A link starts with https://' using errcode = '22023'; end if;
  if x.media_id is not null and not exists (select 1 from public.social_media where id = x.media_id and tenant_id is not distinct from public.tenant_current()) then raise exception 'The picture was not found.' using errcode = '22023'; end if;
  if v_new then
    insert into public.social_posts(tenant_id, kind, title, body, big_words, look, alt, first_comment, media_id, lines, course_id, link_url, people, permission_ids, overrides, platforms, created_by, created_by_name)
    values (public.tenant_current(), x.kind, x.title, x.body, x.big_words, x.look, x.alt, x.first_comment, x.media_id, x.lines, x.course_id, x.link_url, x.people, x.permission_ids, x.overrides, x.platforms, auth.uid(), (select name from public.cms_users where auth_user_id = auth.uid())) returning * into x;
  elsif x is distinct from o then
    update public.social_posts set kind = x.kind, title = x.title, body = x.body, big_words = x.big_words, look = x.look, alt = x.alt, first_comment = x.first_comment, media_id = x.media_id, lines = x.lines, course_id = x.course_id,
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      link_url = x.link_url, people = x.people, permission_ids = x.permission_ids, overrides = x.overrides, platforms = x.platforms, version = version + 1, status = 'draft', approved_version = null, approved_by = null, approved_at = null, updated_at = now()
      where id = o.id returning * into x;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if o.status in ('waiting', 'scheduled') then perform skyline_private.social_log('back_to_draft', x.id::text, '{"why":"edited"}'); end if;
  else return skyline_private.social_post_json(o, true); end if;
  delete from public.social_post_targets where post_id = x.id and platform <> all (x.platforms) and state in ('pending', 'cancelled', 'failed');
  insert into public.social_post_targets(tenant_id, post_id, platform) select x.tenant_id, x.id, q from unnest(x.platforms) q on conflict (post_id, platform) do nothing;
  insert into public.social_post_versions(tenant_id, post_id, version, snapshot, by_name) values (x.tenant_id, x.id, x.version, to_jsonb(x), (select name from public.cms_users where auth_user_id = auth.uid()));
  return skyline_private.social_post_json(x, true);
end $$;

create or replace function skyline_private.social_must_be_ready(x public.social_posts) returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v text[] := skyline_private.social_problems(x); begin if cardinality(v) > 0 then raise exception '%', array_to_string(v, ' ') using errcode = '22023'; end if; end $$;

create or replace function public.social_post_send(p_id uuid, p_version integer, p_day date, p_time time) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.social_posts; v timestamptz := skyline_private.social_when(p_day, p_time); begin
  perform skyline_private.social_need('writer'); x := skyline_private.social_post_row(p_id, p_version);
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if x.status = 'waiting' and x.go_at = v then return skyline_private.social_post_json(x, true); end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if x.status not in ('draft', 'waiting', 'failed') or exists (select 1 from public.social_post_targets where post_id = x.id and state not in ('pending', 'cancelled')) then raise exception 'This post cannot be sent for approval now.' using errcode = '22023'; end if;
  if v <= now() then raise exception 'Choose a time that is still to come.' using errcode = '22023'; end if;
  perform skyline_private.social_must_be_ready(x);
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_posts set status = 'waiting', go_at = v, note = null, updated_at = now() where id = x.id returning * into x;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  perform skyline_private.social_log('sent_for_approval', x.id::text); return skyline_private.social_post_json(x, true); end $$;

-- Approve and schedule. No day and time = now.
create or replace function public.social_post_schedule(p_id uuid, p_version integer, p_day date default null, p_time time default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.social_posts; v timestamptz; v_now boolean := p_day is null and p_time is null; begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  perform skyline_private.social_need('approver'); x := skyline_private.social_post_row(p_id, p_version);
  v := case when v_now then now() else skyline_private.social_when(p_day, p_time) end;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if x.status in ('posting', 'posted') or (v_now and x.status = 'scheduled' and x.go_at <= now()) then return skyline_private.social_post_json(x, true); end if; -- a second tap changes nothing
  if not v_now and v <= now() then raise exception 'Choose a time that is still to come.' using errcode = '22023'; end if;
  if exists (select 1 from public.social_post_targets where post_id = x.id and state in ('posted', 'posting', 'unknown')) then raise exception 'Part of this post is already out. Use Try again on the place that failed.' using errcode = '22023'; end if;
  perform skyline_private.social_must_be_ready(x);
  update public.social_post_targets t set state = 'pending', error = null, attempts = 0, container = null, lease = null, next_at = null, updated_at = now(),
    account_id = (select a.id from public.social_accounts a where a.platform = t.platform and a.in_use and a.tenant_id is not distinct from x.tenant_id) where t.post_id = x.id;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_posts set status = 'scheduled', go_at = v, note = null, approved_version = version, approved_by = auth.uid(), approved_at = now(), updated_at = now() where id = x.id returning * into x;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  perform skyline_private.social_log('scheduled', x.id::text, jsonb_build_object('at', v, 'version', x.version));
  if v_now then perform skyline_private.social_dispatch(); end if;
  return skyline_private.social_post_json(x, true); end $$;

create or replace function public.social_post_step(p_id uuid, p_step text, p_note text default null, p_day date default null, p_time time default null, p_platform text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.social_posts; v timestamptz; v_role text := skyline_private.social_need('writer'); begin
  x := skyline_private.social_post_row(p_id);
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if x.status = 'scheduled' and exists (select 1 from public.social_post_targets where post_id = x.id and state in ('preparing', 'posting')) then raise exception 'This post is going out right now.' using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if v_role = 'writer' and (p_step not in ('move', 'cancel') or x.status not in ('draft', 'waiting')) then raise exception 'Only an Admin or an Approver can do this.' using errcode = '42501'; end if;
  if p_step = 'back' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if x.status not in ('waiting', 'scheduled') then raise exception 'This post is not waiting for approval.' using errcode = '22023'; end if;
    if btrim(coalesce(p_note, '')) = '' then raise exception 'Write a short note for the writer.' using errcode = '22023'; end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    update public.social_posts set status = 'draft', note = left(btrim(p_note), 500), approved_version = null, approved_by = null, approved_at = null, updated_at = now() where id = x.id returning * into x;
  elsif p_step = 'move' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if x.status not in ('draft', 'waiting', 'scheduled') then raise exception 'This post cannot be moved.' using errcode = '22023'; end if;
    v := skyline_private.social_when(p_day, p_time); if v <= now() then raise exception 'Choose a time that is still to come.' using errcode = '22023'; end if;
    update public.social_posts set go_at = v, updated_at = now() where id = x.id returning * into x;
  elsif p_step = 'cancel' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if x.status in ('posting', 'posted') then raise exception 'This post is already out.' using errcode = '22023'; end if;
    update public.social_post_targets set state = 'cancelled', updated_at = now() where post_id = x.id and state in ('pending', 'failed');
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    update public.social_posts set status = 'cancelled', updated_at = now() where id = x.id returning * into x;
  elsif p_step in ('retry', 'was_posted') then
    -- only a place that failed; after "we could not tell", a person looked at the page first and says what is there
    if p_step = 'was_posted' then update public.social_post_targets set state = 'posted', error = null, posted_at = now(), updated_at = now() where post_id = x.id and platform = p_platform and state = 'unknown';
    else perform skyline_private.social_must_be_ready(x);
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      if x.approved_version is distinct from x.version then raise exception 'This post needs approval again.' using errcode = '22023'; end if;
      update public.social_post_targets set state = 'pending', error = null, attempts = 0, container = null, lease = null, next_at = null, updated_at = now() where post_id = x.id and platform = p_platform and state in ('failed', 'unknown'); end if;
    if not found then raise exception 'There is nothing to try again here.' using errcode = '22023'; end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if p_step = 'retry' then update public.social_posts set status = 'scheduled', go_at = now(), updated_at = now() where id = x.id; end if;
    perform skyline_private.social_rollup(x.id); perform skyline_private.social_dispatch(); select * into x from public.social_posts where id = x.id;
  else raise exception 'Unknown step.' using errcode = '22023'; end if;
  perform skyline_private.social_log(p_step, x.id::text, jsonb_strip_nulls(jsonb_build_object('note', p_note, 'platform', p_platform)));
  return skyline_private.social_post_json(x, true); end $$;

create or replace function skyline_private.social_rollup(p_post uuid) returns void language sql security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_posts x set updated_at = now(), status = (select case when count(*) filter (where state in ('preparing', 'posting')) > 0 then 'posting' when count(*) filter (where state = 'pending') > 0 then case when count(*) filter (where state = 'posted') > 0 then 'posting' else 'scheduled' end
    when count(*) filter (where state in ('failed', 'unknown')) > 0 then 'failed' else 'posted' end from public.social_post_targets t where t.post_id = x.id)
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  where x.id = p_post and x.status in ('scheduled', 'posting', 'failed') $$;

-- Pictures and written permission
create or replace function public.social_media_add(p_path text, p_kind text, p_mime text, p_width integer default null, p_height integer default null, p_seconds numeric default null) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin perform skyline_private.social_need('writer');
  if not public.social_file_ok(p_path) or split_part(p_path, '/', 2) <> 'media' or not exists (select 1 from storage.objects where bucket_id = 'social-media' and name = p_path) then raise exception 'The file was not found. Add it again.' using errcode = '22023'; end if;
  insert into public.social_media(tenant_id, path, kind, mime, width, height, seconds, created_by) values (public.tenant_current(), p_path, p_kind, p_mime, p_width, p_height, p_seconds, auth.uid()) returning id into v; return v; end $$;

create or replace function public.social_permissions_list() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('writer');
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.person_name, 'under18', q.under_18, 'guardian', q.guardian_name, 'givenOn', q.given_on, 'takenBackAt', q.taken_back_at, 'path', q.evidence_path,
    'live', (select count(*) from public.social_posts x where q.id = any (x.permission_ids) and exists (select 1 from public.social_post_targets t where t.post_id = x.id and t.state = 'posted'))) order by q.taken_back_at nulls first, lower(q.person_name)) from public.social_permissions q where q.tenant_id is not distinct from public.tenant_current()), '[]'::jsonb); end $$;

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_permission_save(p_name text, p_given_on date, p_path text, p_under_18 boolean, p_guardian text default null) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin perform skyline_private.social_need('writer');
  if btrim(coalesce(p_name, '')) !~ '\S+\s+\S+' then raise exception 'Write the student''s full name.' using errcode = '22023'; end if;
  if p_given_on is null or p_given_on > (now() at time zone 'Australia/Melbourne')::date then raise exception 'Choose the day the form was signed.' using errcode = '22023'; end if;
  if p_under_18 is null then raise exception 'Say if the student is under 18.' using errcode = '22023'; end if;
  if p_under_18 and length(btrim(coalesce(p_guardian, ''))) < 2 then raise exception 'A student under 18 needs a parent or guardian who signed.' using errcode = '22023'; end if;
  if not coalesce(public.social_file_ok(p_path), false) or split_part(p_path, '/', 2) <> 'permissions' or not exists (select 1 from storage.objects where bucket_id = 'social-media' and name = p_path) then raise exception 'Add the signed form.' using errcode = '22023'; end if;
  insert into public.social_permissions(tenant_id, person_name, under_18, guardian_name, evidence_path, given_on, created_by) values (public.tenant_current(), btrim(p_name), p_under_18, nullif(btrim(coalesce(p_guardian, '')), ''), p_path, p_given_on, auth.uid()) returning id into v;
  perform skyline_private.social_log('permission_saved', v::text); return v; end $$;

-- Permission taken back: waiting posts stop at once, and the ones already out are listed so a person can take them down.
create or replace function public.social_permission_take_back(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_stopped integer; begin perform skyline_private.social_need('writer');
  update public.social_permissions set taken_back_at = coalesce(taken_back_at, now()), taken_back_by = coalesce(taken_back_by, auth.uid()) where id = p_id and tenant_id is not distinct from public.tenant_current();
  if not found then raise exception 'This permission was not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_posts set status = 'draft', note = 'Stopped: a student took back their permission.', approved_version = null, approved_by = null, approved_at = null, updated_at = now() where p_id = any (permission_ids) and status in ('waiting', 'scheduled', 'failed')
    and not exists (select 1 from public.social_post_targets t where t.post_id = social_posts.id and t.state in ('posting', 'posted', 'unknown')); get diagnostics v_stopped = row_count;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_post_targets t set state = 'failed', error = 'Stopped: a student took back their permission.', updated_at = now() from public.social_posts x where x.id = t.post_id and p_id = any (x.permission_ids) and x.status = 'posting' and t.state in ('pending', 'preparing');
  perform skyline_private.social_log('permission_taken_back', p_id::text, jsonb_build_object('stopped', v_stopped));
  return jsonb_build_object('stopped', v_stopped, 'live', coalesce((select jsonb_agg(jsonb_build_object('title', coalesce(nullif(x.title, ''), left(x.body, 60)), 'platform', t.platform, 'url', t.url)) from public.social_posts x join public.social_post_targets t on t.post_id = x.id and t.state in ('posted', 'unknown') where p_id = any (x.permission_ids)), '[]'::jsonb)); end $$;

-- Accounts: read by the team, changed by an Admin. The sign-in itself goes through Integrations; its keys stay in the Vault.
create or replace function public.social_accounts_list() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('writer');
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'platform', a.platform, 'name', a.name, 'inUse', a.in_use, 'state', a.state, 'error', a.last_error, 'checkedAt', a.checked_at) order by a.platform, a.in_use desc, a.name) from public.social_accounts a
    where a.tenant_id is not distinct from public.tenant_current() and a.state <> 'disconnected'), '[]'::jsonb); end $$;
create or replace function public.social_account_use(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.social_accounts; begin perform skyline_private.social_need('admin');
  select * into a from public.social_accounts where id = p_id and tenant_id is not distinct from public.tenant_current() and state <> 'disconnected' for update; if a.id is null then raise exception 'This account was not found.' using errcode = 'P0002'; end if;
  update public.social_accounts set in_use = false where platform = a.platform and tenant_id is not distinct from a.tenant_id and in_use and id <> a.id; update public.social_accounts set in_use = true, updated_at = now() where id = a.id;
  perform skyline_private.social_log('account_chosen', a.name, jsonb_build_object('platform', a.platform)); return public.social_accounts_list(); end $$;
create or replace function public.social_connection_start(p_group text) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; v_name text := case p_group when 'meta' then 'Facebook and Instagram' when 'threads' then 'Threads' when 'linkedin' then 'LinkedIn' when 'tiktok' then 'TikTok' when 'google' then 'YouTube and Google Business' when 'x' then 'X' end; begin
  perform skyline_private.social_need('admin'); if v_name is null then raise exception 'Unknown platform.' using errcode = '22023'; end if;
  insert into public.integration_definitions(id, name, auth_type, availability, description) values ('social_' || p_group, v_name || ' (Social)', 'oauth2', 'available', 'Posts of the Social module.') on conflict (id) do nothing;
  select id into v from public.integration_connections where connector_id = 'social_' || p_group and tenant_id is not distinct from public.tenant_current();
  if v is null then insert into public.integration_connections(tenant_id, connector_id) values (public.tenant_current(), 'social_' || p_group) returning id into v; end if;
  return v; end $$;
create or replace function public.social_connection_ended(p_group text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('admin');
  update public.social_accounts a set state = 'disconnected', in_use = false, updated_at = now() from public.integration_connections c where c.id = a.connection_id and c.connector_id = 'social_' || p_group and a.tenant_id is not distinct from public.tenant_current();
  perform skyline_private.social_log('disconnected', p_group); return public.social_accounts_list(); end $$;

-- Server side only (service role): the accounts found after a sign-in, and the work queue of social-publish.
create or replace function public.social_accounts_found(p_connection uuid, p_accounts jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.integration_connections; r jsonb; begin select * into c from public.integration_connections where id = p_connection and connector_id like 'social\_%'; if c.id is null then raise exception 'Unknown connection'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_accounts set state = 'problem', last_error = 'Not allowed any more. Connect again.', updated_at = now() where connection_id = c.id and state = 'connected' and not exists (select 1 from jsonb_array_elements(p_accounts) q where q->>'id' = external_id and q->>'platform' = platform);
  for r in select * from jsonb_array_elements(p_accounts) loop
    insert into public.social_accounts(tenant_id, platform, connection_id, external_id, name, checked_at) values (c.tenant_id, r->>'platform', c.id, r->>'id', left(r->>'name', 200), now())
    on conflict (tenant_id, platform, external_id) do update set connection_id = excluded.connection_id, name = excluded.name, state = 'connected', last_error = null, checked_at = now(), updated_at = now();
    update public.social_accounts a set in_use = true where a.platform = r->>'platform' and a.external_id = r->>'id' and a.tenant_id is not distinct from c.tenant_id
      and not exists (select 1 from public.social_accounts b where b.platform = a.platform and b.in_use and b.tenant_id is not distinct from a.tenant_id); end loop;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.integration_connections set status = 'connected', last_success_at = now() where id = c.id and status <> 'disabled'; end $$;
create or replace function public.social_account_problem(p_account uuid, p_error text) returns void language sql security definer set search_path = public, pg_temp as $$
  update public.social_accounts set state = 'problem', last_error = left(p_error, 300), checked_at = now(), updated_at = now() where id = p_account $$;

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_work_claim(p_limit integer default 3) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_post_targets; x public.social_posts; v jsonb := '[]'; begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce((select enabled from public.comms_testing_mode limit 1), true) then return v; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for t in select q.* from public.social_post_targets q join public.social_posts p on p.id = q.post_id where p.status in ('scheduled', 'posting') and p.go_at <= now() and q.state in ('pending', 'preparing')
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    and coalesce(q.next_at, now()) <= now() and coalesce(q.lease_until, now()) <= now() order by p.go_at limit least(greatest(p_limit, 1), 10) for update of q skip locked loop
    select * into x from public.social_posts where id = t.post_id;
    continue when not coalesce((select s.enabled from public.social_settings s where s.tenant_id is not distinct from x.tenant_id), false);
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if x.approved_version is distinct from x.version then update public.social_post_targets set state = 'failed', error = 'Not approved, so it did not go out.', updated_at = now() where id = t.id; perform skyline_private.social_rollup(x.id); continue; end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    update public.social_post_targets set state = 'preparing', lease = gen_random_uuid(), lease_until = now() + interval '3 minutes', updated_at = now() where id = t.id returning * into t;
    perform skyline_private.social_rollup(x.id);
    v := v || jsonb_build_object('target', t.id, 'lease', t.lease, 'platform', t.platform, 'attempts', t.attempts, 'container', t.container, 'kind', x.kind, 'title', x.title, 'text', skyline_private.social_text(x, t.platform), 'alt', x.alt, 'firstComment', x.first_comment,
      'link', case when x.link_url is not null then 'https://' || public.main_site_host() || '/go/' || t.code end,
      'media', (select jsonb_build_object('path', m.path, 'kind', m.kind, 'mime', m.mime, 'seconds', m.seconds) from public.social_media m where m.id = x.media_id),
      'account', (select jsonb_build_object('id', a.id, 'externalId', a.external_id, 'connection', a.connection_id, 'connector', c.connector_id, 'version', c.updated_at) from public.social_accounts a join public.integration_connections c on c.id = a.connection_id where a.id = t.account_id and a.state = 'connected'));
  end loop; return v; end $$;

-- The last look before anything leaves: still approved, on, not testing, every check passes. After "true" the post is never sent twice by itself.
create or replace function public.social_work_go(p_target uuid, p_lease uuid, p_container text default null) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_post_targets; x public.social_posts; v text[]; begin
  select * into t from public.social_post_targets where id = p_target and lease = p_lease and state = 'preparing' for update; if t.id is null then return false; end if;
  select * into x from public.social_posts where id = t.post_id for share;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  v := case when x.status not in ('scheduled', 'posting') or x.approved_version is distinct from x.version then array['Not approved, so it did not go out.'] when not coalesce((select enabled from public.social_settings where tenant_id is not distinct from x.tenant_id), false) then array['Social was switched off.']
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    when coalesce((select enabled from public.comms_testing_mode limit 1), true) then array['Testing mode is on. Nothing was sent.'] else skyline_private.social_problems(x) end;
  if cardinality(v) > 0 then update public.social_post_targets set state = 'failed', error = array_to_string(v, ' '), lease = null, lease_until = null, updated_at = now() where id = t.id; perform skyline_private.social_rollup(x.id); return false; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_post_targets set state = 'posting', container = coalesce(p_container, container), lease_until = now() + interval '3 minutes', updated_at = now() where id = t.id; return true; end $$;

create or replace function public.social_work_done(p_target uuid, p_lease uuid, p_result text, p_error text default null, p_external text default null, p_url text default null, p_container text default null, p_wait integer default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_post_targets; v text; begin
  select * into t from public.social_post_targets where id = p_target and lease = p_lease and state in ('preparing', 'posting') for update; if t.id is null then return; end if;
  -- 'later' only while nothing is out: after 5 tries, or an hour of a video being prepared, it has failed
  v := case when p_result = 'posted' then 'posted' when p_result = 'unknown' then 'unknown' when p_result = 'later' and t.state = 'preparing' and t.attempts < case when p_container is null then 4 else 60 end then 'preparing' when p_result = 'later' and t.state = 'posting' then 'unknown' else 'failed' end;
  update public.social_post_targets set state = v, attempts = attempts + 1, container = coalesce(p_container, container), external_id = coalesce(left(p_external, 300), external_id), url = coalesce(left(p_url, 500), url), error = left(p_error, 500), posted_at = case when v = 'posted' then now() end,
    lease = null, lease_until = null, next_at = case when v = 'preparing' then now() + make_interval(secs => least(greatest(coalesce(p_wait, 60), 10), 900)) end, updated_at = now() where id = t.id;
  perform skyline_private.social_rollup(t.post_id);
  insert into public.social_audit(tenant_id, action, subject, detail) values (t.tenant_id, 'result', t.post_id::text, jsonb_strip_nulls(jsonb_build_object('platform', t.platform, 'state', v, 'error', left(p_error, 300)))); end $$;

create or replace function skyline_private.social_dispatch() returns void language plpgsql security definer set search_path = '' as $$
declare v_url text; v_key text; begin
  if not exists (select 1 from cron.job where jobname = 'system-tick' and active) then return; end if;
  select regexp_replace(decrypted_secret, '/staff-admin$', '/social-publish') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key';
  if v_key is null or v_url is null or v_url !~ '/social-publish$' then return; end if;
  perform net.http_post(url => public.function_region_pin(v_url), headers => jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'), body => '{"action":"run"}'::jsonb, timeout_milliseconds => 90000);
exception when others then null; end $$; -- the next tick tries again

-- Every five minutes with the system tick (no job of its own).
create or replace function public.social_tick() returns text language plpgsql security definer set search_path = public, pg_temp as $$
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
declare v_off integer; v_lost integer; v_late integer; v_due boolean; v_testing boolean := coalesce((select enabled from public.comms_testing_mode limit 1), true); r record; begin
  if not exists (select 1 from public.social_settings where enabled) then return 'off'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_posts set status = 'draft', note = 'Not approved in time, so it did not go out.', updated_at = now() where status = 'waiting' and go_at <= now(); get diagnostics v_off = row_count;
  v_lost := 0; for r in update public.social_post_targets set state = 'unknown', lease = null, lease_until = null, error = 'We could not tell if this went out. Look at the page first.', updated_at = now() where state = 'posting' and lease_until < now() returning post_id loop perform skyline_private.social_rollup(r.post_id); v_lost := v_lost + 1; end loop;
  v_late := 0; for r in update public.social_post_targets t set state = 'failed', lease = null, lease_until = null, updated_at = now(), error = case when v_testing then 'Testing mode is on. Nothing was sent.' else 'It could not go out in time. Choose a new time or try again.' end
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    from public.social_posts x where x.id = t.post_id and x.status in ('scheduled', 'posting') and t.state in ('pending', 'preparing') and coalesce(t.lease_until, now()) <= now() and x.go_at <= now() - case when v_testing then interval '0' else interval '6 hours' end returning t.post_id loop
    perform skyline_private.social_rollup(r.post_id); v_late := v_late + 1; end loop;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select exists (select 1 from public.social_post_targets t join public.social_posts x on x.id = t.post_id where x.status in ('scheduled', 'posting') and x.go_at <= now() and t.state in ('pending', 'preparing')) into v_due;
  if v_due then perform skyline_private.social_dispatch(); end if;
  return format('not approved in time %s, unknown %s, late %s, sent to work %s', v_off, v_lost, v_late, v_due); end $$;

-- A tracked link in a post: counts the click (no details of the person) and answers the address.
create or replace function public.social_link_open(p_code text) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_post_targets; v text; begin
  select * into t from public.social_post_targets where code = p_code and state in ('posting', 'posted', 'unknown') and tenant_id is not distinct from public.tenant_current(); if t.id is null or not skyline_private.social_is_on() then return null; end if;
  select link_url into v from public.social_posts where id = t.post_id; insert into public.social_link_clicks(tenant_id, target_id) values (t.tenant_id, t.id); return v; end $$;

do $tick$ declare d text := pg_get_functiondef('public.system_tick()'::regprocedure); a text := $a$when 'later-material-fees' then public.multi_course_daily()::text$a$; begin
  if d !~ 'public\.social_tick\(\)' then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'system_tick changed: add social by hand'; end if;
    execute replace(d, a, a || E'\n        when ''social'' then public.social_tick()::text'); end if;
  insert into public.system_tick_tasks(task, kind) values ('social', 'tick') on conflict (task) do nothing; end $tick$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'social\_%' and n.nspname in ('public', 'skyline_private') and p.proname <> 'social_append_only' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'skyline_private' or f.proname in ('social_tick') then null;
    elsif f.proname in ('social_accounts_found', 'social_account_problem', 'social_work_claim', 'social_work_go', 'social_work_done') then execute format('grant execute on function %s to service_role', f.s);
    else execute format('grant execute on function %s to authenticated', f.s); end if; end loop;
  grant execute on function public.social_link_open(text) to anon; end $g$;

-- The new function may report its own server errors (added to whatever list is live).
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['social-publish']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
