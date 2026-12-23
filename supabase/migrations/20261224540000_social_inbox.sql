-- SOCIAL part 6 (owner 2026-12-23): the Inbox. Comments and private messages come in through the signed webhook; a person writes every reply.
-- One press sends one reply: without a clear answer it is marked "we could not tell" and never sent again by itself. A private message can be
-- answered for 24 hours (Meta's rule). A visa question must be pointed to Home Affairs or a registered migration agent. A public reply never
-- says that someone is a student. Words and names go 12 months after the last contact. Reviews use the same tables (Google comes in part 11).
-- rules-register: SOCIAL

create table if not exists public.social_inbox_threads (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), account_id uuid not null references public.social_accounts(id), platform text not null, kind text not null,
  external_id text not null, post_external_id text, post_id uuid references public.social_posts(id) on delete set null, person_id text, person_name text not null default '', stars integer,
  last_words text not null default '', last_in_at timestamptz, last_at timestamptz not null default now(), waiting_since timestamptz, answered_at timestamptz, stopped_at timestamptz, erased_at timestamptz,
  lead_id uuid references public.social_leads(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint social_inbox_threads_kind_ck check (kind in ('comment', 'message', 'review')), constraint social_inbox_threads_stars_ck check (stars between 1 and 5), unique (account_id, kind, external_id)
);
comment on table public.social_inbox_threads is 'SOCIAL: one conversation: a comment with its answers, a private chat with one person, or a review.';
create index if not exists social_inbox_threads_idx on public.social_inbox_threads(tenant_id, kind, last_at desc);
create table if not exists public.social_inbox_messages (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), account_id uuid not null references public.social_accounts(id), thread_id uuid not null references public.social_inbox_threads(id) on delete cascade,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  way text not null, external_id text, person_name text not null default '', words text not null default '', state text not null default 'received', error text, lease_until timestamptz,
  by_name text, hidden_at timestamptz, removed_at timestamptz, at timestamptz not null default now(), created_at timestamptz not null default now(),
  constraint social_inbox_messages_way_ck check (way in ('in', 'out')), constraint social_inbox_messages_state_ck check (state in ('received', 'queued', 'sending', 'sent', 'failed', 'unknown')), unique (account_id, external_id)
);
comment on table public.social_inbox_messages is 'SOCIAL: the words of a conversation. The id of a reply is the key of one press of Reply, so it goes out once.';
create index if not exists social_inbox_messages_idx on public.social_inbox_messages(thread_id, at);
do $t$ declare t text; begin
  foreach t in array array['social_inbox_threads', 'social_inbox_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop; end $t$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_inbox_threads'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_inbox_messages'::regclass);

create or replace function skyline_private.social_visa_words(p text) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p, '') ~* '\m(visas?|pr|permanent residen\w*|migrat\w*|immigration|subclass|home affairs|work rights?)\M' $$;
create or replace function skyline_private.social_visa_safe(p text) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p, '') ~* '(home ?affairs|registered migration agent)' $$;
-- Words in a public reply that would tell everyone this person studies or studied with us.
create or replace function skyline_private.social_says_student(p text) returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p, '') ~* '(\myou\M|\myou''re\M|\myou’re\M)[^.!?]{0,25}\m(a|our|former|past|current)\M[^.!?]{0,15}\mstudent' or coalesce(p, '') ~* '\mas (a|our|one of our) [^.!?]{0,20}student'
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    or coalesce(p, '') ~* '\myour (enrol\w*|class\w*|trainer\w*|assessment\w*|certificate\w*|student (id|number|record)\w*|attendance|results?|time (with us|here|at)|studies|graduation)\M'
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    or coalesce(p, '') ~* '\m(when|while|since) you (stud\w*|enrol\w*|were (with|at)|finish\w*|graduat\w*|join\w*)\M' or coalesce(p, '') ~* '\m(for|of) (studying|learning|training) with us\M' or coalesce(p, '') ~* '\myou (studied|enrolled|graduated)\M' $$;
create or replace function skyline_private.social_account_json(p_account uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', a.id, 'externalId', a.external_id, 'connection', a.connection_id, 'connector', c.connector_id, 'version', c.updated_at) from public.social_accounts a join public.integration_connections c on c.id = a.connection_id where a.id = p_account and a.state = 'connected' $$;

-- Why this conversation cannot be answered now, in plain words. Null = it can.
create or replace function skyline_private.social_inbox_no(t public.social_inbox_threads) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when t.erased_at is not null then 'These details were removed.' when t.stopped_at is not null then 'This person asked us to stop. Do not write to them.'
    when not exists (select 1 from public.social_accounts a where a.id = t.account_id and a.state = 'connected') then 'This account is not connected.'
    when t.kind = 'review' then 'Google Business is not connected yet.'
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    when t.kind = 'message' and coalesce(t.last_in_at, '-infinity') < now() - interval '24 hours' then 'More than 24 hours have passed. You can reply when they write again.'
    when t.kind = 'comment' and exists (select 1 from public.social_inbox_messages m where m.thread_id = t.id and m.external_id = t.external_id and m.removed_at is not null) then 'This comment was deleted.' end $$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function skyline_private.social_thread_json(t public.social_inbox_threads, p_full boolean default false) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb; x public.social_posts; v_asked text; begin
  v := jsonb_build_object('id', t.id, 'kind', t.kind, 'platform', t.platform, 'name', t.person_name, 'words', t.last_words, 'waitingSince', t.waiting_since, 'lastAt', t.last_at, 'stars', t.stars, 'leadId', t.lead_id, 'stopped', t.stopped_at is not null,
    'hidden', exists (select 1 from public.social_inbox_messages m where m.thread_id = t.id and m.external_id = t.external_id and m.hidden_at is not null));
  if not p_full then return v; end if;
  select * into x from public.social_posts where id = t.post_id;
  select string_agg(m.words, ' ') into v_asked from public.social_inbox_messages m where m.thread_id = t.id and m.way = 'in' and m.at >= coalesce((select max(o.at) from public.social_inbox_messages o where o.thread_id = t.id and o.way = 'out' and o.state = 'sent'), '-infinity');
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  return v || jsonb_build_object('no', skyline_private.social_inbox_no(t), 'visa', skyline_private.social_visa_words(v_asked), 'replyUntil', case when t.kind = 'message' then t.last_in_at + interval '24 hours' end,
    'testing', coalesce((select enabled from public.comms_testing_mode limit 1), true),
    'post', case when t.kind = 'comment' then jsonb_build_object('title', nullif(x.title, ''), 'words', left(x.body, 300), 'path', (select m.path from public.social_media m where m.id = x.media_id and m.kind = 'image'),
      'url', coalesce((select g.url from public.social_post_targets g where g.post_id = x.id and g.platform = t.platform), case when t.platform = 'facebook' and t.post_external_id ~ '^[0-9_]+$' then 'https://www.facebook.com/' || t.post_external_id end)) end,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'way', m.way, 'name', m.person_name, 'words', m.words, 'by', m.by_name, 'at', m.at, 'state', m.state, 'error', m.error, 'hidden', m.hidden_at is not null, 'removed', m.removed_at is not null) order by m.at, (m.external_id = t.external_id) is true desc, m.created_at) from public.social_inbox_messages m where m.thread_id = t.id), '[]')); end $$;
create or replace function skyline_private.social_thread_mine(p_id uuid) returns public.social_inbox_threads language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_inbox_threads; begin
  perform skyline_private.social_need('approver');
  select * into t from public.social_inbox_threads where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if t.id is null or t.erased_at is not null then raise exception 'This conversation is not here any more.' using errcode = 'P0002'; end if; return t; end $$;

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_inbox_list(p_kind text, p_show text default 'waiting') returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.social_need('approver');
  return jsonb_build_object('waiting', (select jsonb_object_agg(k, (select count(*) from public.social_inbox_threads t where t.tenant_id is not distinct from public.tenant_current() and t.kind = k and t.waiting_since is not null and t.erased_at is null)) from unnest(array['comment', 'message', 'review']) k),
    'rows', coalesce((select jsonb_agg(skyline_private.social_thread_json(q) order by q.waiting_since nulls last, q.last_at desc) from (select * from public.social_inbox_threads t where t.tenant_id is not distinct from public.tenant_current() and t.kind = p_kind and t.erased_at is null
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      and case p_show when 'waiting' then t.waiting_since is not null when 'answered' then t.waiting_since is null else true end order by t.waiting_since nulls last, t.last_at desc limit 200) q), '[]')); end $$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_inbox_get(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ begin return skyline_private.social_thread_json(skyline_private.social_thread_mine(p_id), true); end $$;

-- One press of Reply. The key is the id of the reply: the same key again changes nothing and sends nothing.
create or replace function public.social_inbox_reply(p_id uuid, p_key uuid, p_words text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_inbox_threads := skyline_private.social_thread_mine(p_id); w text := btrim(coalesce(p_words, '')); v_no text := skyline_private.social_inbox_no(t); begin
  if p_key is null then raise exception 'Try again.' using errcode = '22023'; end if;
  if exists (select 1 from public.social_inbox_messages where id = p_key) then return jsonb_build_object('message', p_key, 'again', true); end if;
  if v_no is not null then raise exception '%', v_no using errcode = '42501'; end if;
  if w = '' then raise exception 'Write the reply.' using errcode = '22023'; end if;
  if (t.kind = 'message' and octet_length(w) > 1000) or length(w) > 2000 then raise exception 'The reply is too long.' using errcode = '22023'; end if;
  if w ~ '\[[^\]]*\]' then raise exception 'Fill in every [gap] first.' using errcode = '22023'; end if;
  if skyline_private.social_promise(w) then raise exception 'Take out the promise about PR, a visa, a job or a result.' using errcode = '22023'; end if;
  if (skyline_private.social_thread_json(t, true)->>'visa')::boolean and not skyline_private.social_visa_safe(w) then raise exception 'This is a visa question. Send them to Home Affairs or a registered migration agent.' using errcode = '22023'; end if;
  if t.kind <> 'message' and skyline_private.social_says_student(w) then raise exception 'Everyone can read this reply. Do not say or hint that this person is a student.' using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce((select enabled from public.comms_testing_mode limit 1), true) then raise exception 'Testing mode is on. Nothing was sent.' using errcode = '22023'; end if;
  if exists (select 1 from public.social_inbox_messages m where m.thread_id = t.id and m.state in ('queued', 'sending')) then raise exception 'A reply is going out now. Wait a moment.' using errcode = '22023'; end if;
  insert into public.social_inbox_messages(id, tenant_id, account_id, thread_id, way, words, state, by_name, lease_until) values (p_key, t.tenant_id, t.account_id, t.id, 'out', w, 'queued', skyline_private.social_me(), now() + interval '3 minutes');
  perform skyline_private.social_log('replied', t.id::text, jsonb_build_object('platform', t.platform, 'kind', t.kind));
  return jsonb_build_object('message', p_key, 'again', false); end $$;
-- Hide is checked here; the platform is told by social-inbox. Answers the comment it is about.
create or replace function public.social_inbox_hide(p_message uuid, p_on boolean) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.social_inbox_messages; t public.social_inbox_threads; begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  perform skyline_private.social_need('approver'); select * into m from public.social_inbox_messages where id = p_message; t := skyline_private.social_thread_mine(m.thread_id);
  if t.kind <> 'comment' or m.way <> 'in' or m.removed_at is not null then raise exception 'Only a comment can be hidden.' using errcode = '22023'; end if;
  if skyline_private.social_account_json(t.account_id) is null then raise exception 'This account is not connected.' using errcode = '42501'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce((select enabled from public.comms_testing_mode limit 1), true) then raise exception 'Testing mode is on. Nothing was sent.' using errcode = '22023'; end if;
  perform skyline_private.social_log(case when p_on then 'comment_hidden' else 'comment_shown' end, m.id::text); return true; end $$;

-- Removes the name and words we keep of one conversation. The row stays for the counts.
create or replace function skyline_private.social_thread_forget(p_id uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.social_inbox_messages set words = '', person_name = '', external_id = null where thread_id = p_id;
  update public.social_inbox_threads set person_name = '', person_id = null, last_words = '', external_id = 'removed-' || id, waiting_since = null, erased_at = now(), updated_at = now() where id = p_id and erased_at is null; end $$;
create or replace function public.social_inbox_step(p_id uuid, p_step text, p_lead uuid default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_inbox_threads := skyline_private.social_thread_mine(p_id); l public.social_leads; begin
  if p_step = 'done' then update public.social_inbox_threads set waiting_since = null, answered_at = now(), updated_at = now() where id = t.id returning * into t;
  elsif p_step = 'lead' then
    l := skyline_private.social_lead_mine(p_lead);
    update public.social_inbox_threads set lead_id = l.id, updated_at = now() where id = t.id returning * into t;
    perform skyline_private.social_lead_note(l.id, 'inbox', initcap(t.platform), skyline_private.social_me());
  elsif p_step = 'forget' then perform skyline_private.social_thread_forget(t.id); perform skyline_private.social_log('conversation_removed', t.id::text); return 'null';
  else raise exception 'Unknown step.' using errcode = '22023'; end if;
  return skyline_private.social_thread_json(t, true); end $$;

-- What the signed webhook brought. Safe to repeat: the same comment or message is saved once. Answers whose name is still to be looked up.
create or replace function public.social_inbox_receive(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare e jsonb; a public.social_accounts; t public.social_inbox_threads; m public.social_inbox_messages; v_at timestamptz; w text; v_own boolean; v_top text; n integer := 0; v_names jsonb := '[]'; v_stop boolean; v_what text; begin
  for e in select * from jsonb_array_elements(p) loop
    for a in select x.* from public.social_accounts x where x.platform = e->>'platform' and x.external_id = e->>'account' and x.in_use and x.state <> 'disconnected' and exists (select 1 from public.social_settings s where s.enabled and s.tenant_id is not distinct from x.tenant_id) loop
      perform pg_advisory_xact_lock(hashtextextended('social_inbox' || a.id::text, 0));
      v_at := least(coalesce((e->>'at')::timestamptz, now()), now()); w := left(btrim(coalesce(e->>'words', '')), 8000); v_own := coalesce((e->>'own')::boolean, false); v_what := e->>'what';
      select * into m from public.social_inbox_messages where account_id = a.id and external_id = e->>'id';
      if v_what = 'remove' then
        if m.id is null then continue; end if;
        update public.social_inbox_messages set words = '', removed_at = now() where id = m.id;
        update public.social_inbox_threads h set last_words = '(Deleted)', waiting_since = case when exists (select 1 from public.social_inbox_messages q where q.thread_id = h.id and q.way = 'in' and q.removed_at is null and q.at > coalesce(h.answered_at, '-infinity')) then waiting_since end, updated_at = now() where h.id = m.thread_id; n := n + 1; continue; end if;
      if v_what in ('hide', 'unhide') then update public.social_inbox_messages set hidden_at = case when v_what = 'hide' then coalesce(hidden_at, now()) end where id = m.id; continue; end if;
      if m.id is not null then
        if v_what = 'edit' and w <> m.words then update public.social_inbox_messages set words = w where id = m.id; update public.social_inbox_threads set last_words = left(w, 300) where id = m.thread_id and last_words = left(m.words, 300); n := n + 1; end if; continue; end if;
      -- the conversation: a private chat by the person, a comment by its first comment
      t := null; v_top := case when e->>'kind' = 'message' then e->>'personId' else coalesce(nullif(e->>'parent', ''), e->>'id') end;
      select * into t from public.social_inbox_threads where account_id = a.id and kind = e->>'kind' and external_id = v_top;
      if t.id is null and e->>'kind' = 'comment' then select h.* into t from public.social_inbox_threads h join public.social_inbox_messages q on q.thread_id = h.id where q.account_id = a.id and q.external_id = v_top; end if;
      if t.id is null then
        continue when v_own or v_top is null;
        insert into public.social_inbox_threads(tenant_id, account_id, platform, kind, external_id, post_external_id, post_id, person_id) values (a.tenant_id, a.id, a.platform, e->>'kind', v_top, e->>'post',
          -- rule-policy: technical social SOCIAL: fixed; no configurable value.
          (select g.post_id from public.social_post_targets g where g.platform = a.platform and g.external_id = e->>'post' and g.tenant_id is not distinct from a.tenant_id limit 1), e->>'personId') returning * into t; end if;
      if v_own then
        -- our own reply coming back: it joins the row we already have, else it was written in the app itself
        -- rule-policy: technical social SOCIAL: fixed; no configurable value.
        update public.social_inbox_messages set external_id = e->>'id', state = 'sent', error = null, lease_until = null where id = (select q.id from public.social_inbox_messages q where q.thread_id = t.id and q.way = 'out' and q.external_id is null and q.state in ('queued', 'sending', 'unknown') and q.words = w order by q.at limit 1);
        if not found then insert into public.social_inbox_messages(tenant_id, account_id, thread_id, way, external_id, words, state, at) values (a.tenant_id, a.id, t.id, 'out', e->>'id', w, 'sent', v_at); end if;
        update public.social_inbox_threads set waiting_since = case when v_at >= coalesce(last_in_at, '-infinity') then null else waiting_since end, answered_at = greatest(answered_at, v_at), last_at = greatest(last_at, v_at), updated_at = now() where id = t.id;
      else
        v_stop := t.kind = 'message' and w ~* '^\W*(stop|unsubscribe|opt ?out)\W*$';
        insert into public.social_inbox_messages(tenant_id, account_id, thread_id, way, external_id, person_name, words, at) values (a.tenant_id, a.id, t.id, 'in', e->>'id', left(coalesce(e->>'personName', ''), 200), w, v_at);
        update public.social_inbox_threads set person_name = coalesce(nullif(person_name, ''), left(coalesce(e->>'personName', ''), 200)), last_words = left(w, 300), last_in_at = greatest(last_in_at, v_at), last_at = greatest(last_at, v_at),
          waiting_since = case when v_stop then null when v_at <= coalesce(answered_at, '-infinity') then waiting_since else coalesce(waiting_since, v_at) end, stopped_at = case when v_stop then now() end, updated_at = now() where id = t.id returning * into t;
        update public.social_leads set last_contact_at = greatest(last_contact_at, v_at) where id = t.lead_id and erased_at is null;
        if v_stop and t.lead_id is not null then perform skyline_private.social_stop_lead(t.lead_id, 'reply'); end if;
        if t.kind = 'message' and t.person_name = '' and jsonb_array_length(v_names) < 20 and not v_names @> jsonb_build_array(jsonb_build_object('thread', t.id)) then v_names := v_names || jsonb_build_object('thread', t.id, 'platform', t.platform, 'person', t.external_id, 'account', skyline_private.social_account_json(a.id)); end if;
      end if; n := n + 1;
    end loop; end loop;
  return jsonb_build_object('saved', n, 'names', v_names); end $$;
create or replace function public.social_inbox_named(p_thread uuid, p_name text) returns void language sql security definer set search_path = public, pg_temp as $$
  update public.social_inbox_threads set person_name = left(btrim(p_name), 200) where id = p_thread and person_name = '' and erased_at is null $$;

-- The sender takes one queued reply, once. Then it says how it went.
create or replace function public.social_inbox_claim(p_message uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.social_inbox_messages; t public.social_inbox_threads; v_no text; begin
  select * into m from public.social_inbox_messages where id = p_message and state = 'queued' for update skip locked; if m.id is null then return null; end if;
  select * into t from public.social_inbox_threads where id = m.thread_id;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  v_no := case when not coalesce((select s.enabled from public.social_settings s where s.tenant_id is not distinct from t.tenant_id), false) then 'Social was switched off.' when coalesce((select enabled from public.comms_testing_mode limit 1), true) then 'Testing mode is on. Nothing was sent.' else skyline_private.social_inbox_no(t) end;
  if v_no is not null then update public.social_inbox_messages set state = 'failed', error = v_no, lease_until = null where id = m.id; return null; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  update public.social_inbox_messages set state = 'sending', lease_until = now() + interval '3 minutes' where id = m.id;
  return jsonb_build_object('id', m.id, 'kind', t.kind, 'platform', t.platform, 'to', t.external_id, 'words', m.words, 'account', skyline_private.social_account_json(t.account_id)); end $$;
create or replace function public.social_inbox_sent(p_message uuid, p_result text, p_external text default null, p_error text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare m public.social_inbox_messages; begin
  select * into m from public.social_inbox_messages where id = p_message and state in ('sending', 'unknown') for update; if m.id is null then return; end if;
  -- the platform told us about this reply before its own answer came back: keep one row
  if p_external is not null then delete from public.social_inbox_messages where account_id = m.account_id and external_id = p_external and id <> m.id and way = 'out'; end if;
  update public.social_inbox_messages set state = case p_result when 'sent' then 'sent' when 'failed' then 'failed' else 'unknown' end, external_id = coalesce(p_external, external_id), error = left(p_error, 300), lease_until = null, at = case when p_result = 'sent' then now() else at end where id = m.id;
  if p_result = 'sent' then update public.social_inbox_threads set waiting_since = case when coalesce(last_in_at, '-infinity') > m.at then waiting_since end, answered_at = now(), last_at = now(), updated_at = now() where id = m.thread_id; end if; end $$;
create or replace function public.social_inbox_place(p_message uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('platform', t.platform, 'to', m.external_id, 'account', skyline_private.social_account_json(m.account_id)) from public.social_inbox_messages m join public.social_inbox_threads t on t.id = m.thread_id where m.id = p_message $$;
create or replace function public.social_inbox_hidden(p_message uuid, p_on boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.social_inbox_messages set hidden_at = case when p_on then now() end where id = p_message;
  if p_on then update public.social_inbox_threads t set waiting_since = null, answered_at = now(), updated_at = now() from public.social_inbox_messages m where m.id = p_message and t.id = m.thread_id and t.external_id = m.external_id; end if; end $$;
-- The pages of a sign-in that should tell us about new comments and messages.
create or replace function public.social_inbox_pages(p_connection uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(skyline_private.social_account_json(a.id)), '[]') from public.social_accounts a where a.connection_id = p_connection and a.platform = 'facebook' and a.in_use and a.state = 'connected' $$;
create or replace function public.social_any_on() returns boolean language sql stable security definer set search_path = public, pg_temp as $$ select exists (select 1 from public.social_settings where enabled) $$;

create or replace function skyline_private.social_inbox_tick() returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_lost integer; v_old integer := 0; r record; begin
  update public.social_inbox_messages set state = case state when 'queued' then 'failed' else 'unknown' end, lease_until = null, error = case state when 'queued' then 'It did not go out. Try again.' else 'We could not tell if this went out. Look at the page first.' end where state in ('queued', 'sending') and lease_until < now(); get diagnostics v_lost = row_count;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for r in select id from public.social_inbox_threads where erased_at is null and last_at < now() - interval '12 months' limit 500 loop perform skyline_private.social_thread_forget(r.id); v_old := v_old + 1; end loop;
  return format('replies without an answer %s, conversations removed %s', v_lost, v_old); end $$;

-- Three small additions to what is there: the timer, a stop and a deletion reach the Inbox too.
do $p$ declare r record; d text; begin
  for r in select * from (values
    ('public.social_tick()', 'v_leads := skyline_private.social_leads_tick();', 'v_leads := skyline_private.social_leads_tick() || '', '' || skyline_private.social_inbox_tick();'),
    ('skyline_private.social_stop_lead(uuid, text, text)', 'update public.social_leads set may_contact = false,', 'update public.social_inbox_threads set stopped_at = now(), waiting_since = null where lead_id = l.id and kind = ''message''; update public.social_leads set may_contact = false,'),
    ('skyline_private.social_lead_forget(uuid)', 'update public.social_lead_history set words = '''' where lead_id = l.id;', 'perform skyline_private.social_thread_forget(t.id) from public.social_inbox_threads t where t.lead_id = l.id; update public.social_lead_history set words = '''' where lead_id = l.id;')) x(f, a, b) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if d !~ 'social_inbox|social_thread_forget' then
      if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '% changed: add the Inbox by hand', r.f; end if;
      execute replace(d, r.a, r.b); end if; end loop; end $p$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and (p.proname like 'social\_inbox\_%' or p.proname like 'social\_thread\_%' or p.proname in ('social_visa_words', 'social_visa_safe', 'social_says_student', 'social_account_json', 'social_any_on')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'skyline_private' then null;
    elsif f.proname in ('social_inbox_list', 'social_inbox_get', 'social_inbox_reply', 'social_inbox_hide', 'social_inbox_step') then execute format('grant execute on function %s to authenticated', f.s);
    else execute format('grant execute on function %s to service_role', f.s); end if; end loop; end $g$;
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['social-inbox', 'social-webhook']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
