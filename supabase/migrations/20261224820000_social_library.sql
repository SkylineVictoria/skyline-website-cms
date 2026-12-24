-- SOCIAL part 8 (owner 2026-12-23): the Library. Posts kept by topic, used once or again until they stop, a weekly grid of posting times, and
-- "Fill the planner", which puts drafts at the coming times. Every draft still needs its own approval. The same post comes back after 14 days at the earliest.
-- rules-register: SOCIAL

create table if not exists public.social_topics (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  name text not null check (length(btrim(name)) between 1 and 60),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  paused boolean not null default false,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.social_topics is 'SOCIAL: the topic cards of the Library.';
create unique index if not exists social_topics_name_uk on public.social_topics(tenant_id, lower(btrim(name))) nulls not distinct;

create table if not exists public.social_library (
  id uuid primary key,
  tenant_id uuid references public.tenants(id),
  topic_id uuid not null references public.social_topics(id),
  post jsonb not null,
  media_id uuid references public.social_media(id),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  reuse text not null default 'again' check (reuse in ('again', 'once')),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  stop text not null default 'never' check (stop in ('never', 'date', 'times')),
  stop_on date,
  stop_times integer check (stop_times between 1 and 100),
  created_by uuid,
  created_by_name text,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((stop <> 'date' or stop_on is not null) and (stop <> 'times' or stop_times is not null))
);
comment on table public.social_library is 'SOCIAL: a post kept for use. How often it was used is counted from the posts made from it, never stored.';
create index if not exists social_library_topic_idx on public.social_library(topic_id) where removed_at is null;

create table if not exists public.social_slots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  topic_id uuid not null references public.social_topics(id),
  weekday integer not null check (weekday between 1 and 7),
  at time not null check (at between '07:00' and '21:00'),
  created_at timestamptz not null default now()
);
comment on table public.social_slots is 'SOCIAL: the weekly posting times, Melbourne time. 1 = Monday.';
create unique index if not exists social_slots_uk on public.social_slots(tenant_id, weekday, at) nulls not distinct;

alter table public.social_posts add column if not exists library_id uuid references public.social_library(id) on delete set null;
alter table public.social_posts add column if not exists slot_at timestamptz;
comment on column public.social_posts.slot_at is 'SOCIAL: the posting time this draft was made for; it keeps that time taken when the draft is moved.';
create index if not exists social_posts_library_idx on public.social_posts(library_id) where library_id is not null;

do $t$ declare t text; begin
  foreach t in array array['social_topics', 'social_library', 'social_slots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t); end loop; end $t$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_topics'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_library'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_slots'::regclass);

-- Why a kept post is not used on this day; empty = it can be used.
create or replace function skyline_private.social_library_stop(l public.social_library, p_day date) returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_words text := concat_ws(E'\n', l.post->>'title', l.post->>'body', l.post->>'bigWords', l.post->>'alt', l.post->>'firstComment'); n integer; v_last timestamptz; v_ids uuid[]; begin
  if btrim(coalesce(l.post->>'body', '')) = '' then return 'Write the message.'; end if;
  if v_words ~ '\[[^\]]*\]' then return 'Fill in the [gap].'; end if;
  if skyline_private.social_promise(v_words) then return 'Take out the promise about PR, a visa, a job or a result.'; end if;
  if l.media_id is not null and btrim(coalesce(l.post->>'alt', '')) = '' then return 'Describe the picture.'; end if;
  if nullif(l.post->>'courseId', '') is not null and (not skyline_private.social_course_open(l.post->>'courseId') or skyline_private.social_course_line(l.post->>'courseId') is null) then return 'Its course cannot be promoted now.'; end if;
  if l.post->>'people' = 'yes' then
    v_ids := array(select jsonb_array_elements_text(coalesce(l.post->'permissionIds', '[]'))::uuid); select count(*) into n from public.social_permissions r where r.id = any (v_ids) and r.taken_back_at is null and r.tenant_id is not distinct from l.tenant_id;
    if n = 0 or n <> cardinality(v_ids) then return 'It needs the written permission of the student.'; end if; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select count(*), max(x.go_at) into n, v_last from public.social_posts x where x.library_id = l.id and x.status <> 'cancelled';
  if l.reuse = 'once' and n > 0 then return 'Used once.'; end if;
  if l.stop = 'times' and n >= l.stop_times then return format('Used %s times.', n); end if;
  if l.stop = 'date' and p_day > l.stop_on then return 'Its last day has passed.'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if v_last is not null and p_day < (v_last at time zone 'Australia/Melbourne')::date + 14 then return 'Used in the last 14 days.'; end if;
  return null; end $$;

create or replace function skyline_private.social_topic_mine(p_id uuid) returns public.social_topics language plpgsql stable security definer set search_path = public, pg_temp as $$
declare t public.social_topics; begin select * into t from public.social_topics where id = p_id and tenant_id is not distinct from public.tenant_current();
  if t.id is null then raise exception 'Choose a topic.' using errcode = '22023'; end if; return t; end $$;

create or replace function public.social_library_get() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t uuid := public.tenant_current(); v_day date := (now() at time zone 'Australia/Melbourne')::date; begin
  perform skyline_private.social_need('writer');
  if not exists (select 1 from public.social_topics where tenant_id is not distinct from v_t) then
    insert into public.social_topics(tenant_id, name, sort) select v_t, n, i from unnest(array['Courses', 'Student stories', 'Workshop tips', 'Life in Melbourne', case when v_t is null then 'SLIT news' else 'Our news' end]) with ordinality u(n, i) on conflict do nothing; end if;
  return jsonb_build_object('topics', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'paused', t.paused, 'posts', (select count(*) from public.social_library l where l.topic_id = t.id and l.removed_at is null)) order by t.sort, t.created_at) from public.social_topics t where t.tenant_id is not distinct from v_t),
    'slots', coalesce((select jsonb_agg(jsonb_build_object('weekday', s.weekday, 'at', to_char(s.at, 'HH24:MI'), 'topicId', s.topic_id) order by s.weekday, s.at) from public.social_slots s where s.tenant_id is not distinct from v_t), '[]'::jsonb),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'topicId', l.topic_id, 'post', l.post, 'reuse', l.reuse, 'stop', l.stop, 'stopOn', l.stop_on, 'stopTimes', l.stop_times, 'by', l.created_by_name, 'why', skyline_private.social_library_stop(l, v_day),
        -- rule-policy: technical social SOCIAL: fixed; no configurable value.
        'used', (select count(*) from public.social_posts x where x.library_id = l.id and x.status <> 'cancelled'),
        'media', (select jsonb_build_object('id', m.id, 'path', m.path, 'kind', m.kind, 'width', m.width, 'height', m.height, 'seconds', m.seconds) from public.social_media m where m.id = l.media_id)) order by l.created_at desc, l.id)
      from public.social_library l where l.removed_at is null and l.tenant_id is not distinct from v_t), '[]'::jsonb)); end $$;

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_topic_save(p_id uuid, p_name text, p_paused boolean default false) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; v_name text := btrim(coalesce(p_name, '')); begin
  perform skyline_private.social_need('approver');
  if length(v_name) not between 1 and 60 then raise exception 'Give the topic a name, up to 60 letters.' using errcode = '22023'; end if;
  if exists (select 1 from public.social_topics where tenant_id is not distinct from public.tenant_current() and lower(btrim(name)) = lower(v_name) and id is distinct from p_id) then raise exception 'There is already a topic with this name.' using errcode = '22023'; end if;
  if p_id is null then insert into public.social_topics(tenant_id, name, sort) values (public.tenant_current(), v_name, 100) returning id into v;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  else v := (skyline_private.social_topic_mine(p_id)).id; update public.social_topics set name = v_name, paused = coalesce(p_paused, false), updated_at = now() where id = v; end if;
  perform skyline_private.social_log('topic', v::text, jsonb_build_object('name', v_name, 'paused', p_paused)); return v; end $$;

-- Saves one kept post. The id comes from the screen, so a second tap changes nothing.
create or replace function public.social_library_save(p jsonb) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
declare v_id uuid := (p->>'id')::uuid; q jsonb := coalesce(p->'post', '{}'); v_post jsonb; v_media uuid := nullif(p->'post'->>'mediaId', '')::uuid; v_topic uuid := (skyline_private.social_topic_mine((p->>'topicId')::uuid)).id; v_link text := nullif(btrim(coalesce(q->>'linkUrl', '')), ''); begin
  perform skyline_private.social_need('writer');
  if v_id is null then raise exception 'Try again.' using errcode = '22023'; end if;
  if btrim(coalesce(q->>'body', '')) = '' then raise exception 'Write the message.' using errcode = '22023'; end if;
  if v_link is not null and v_link !~ '^https://[a-z0-9.-]+\.[a-z]{2,}(/\S*)?$' then raise exception 'A link starts with https://' using errcode = '22023'; end if;
  if coalesce(q->>'look', 'orange') not in ('orange', 'charcoal', 'white', 'teal') then raise exception 'Choose a colour.' using errcode = '22023'; end if;
  if v_media is not null and not exists (select 1 from public.social_media where id = v_media and tenant_id is not distinct from public.tenant_current()) then raise exception 'The picture was not found.' using errcode = '22023'; end if;
  if p->>'stop' = 'date' and (p->>'stopOn') is null then raise exception 'Choose the last day.' using errcode = '22023'; end if;
  if p->>'stop' = 'times' and coalesce((p->>'stopTimes')::integer, 0) not between 1 and 100 then raise exception 'Choose 1 to 100 times.' using errcode = '22023'; end if;
  v_post := jsonb_build_object('kind', 'post', 'title', left(btrim(coalesce(q->>'title', '')), 100), 'body', left(q->>'body', 6000), 'bigWords', left(btrim(coalesce(q->>'bigWords', '')), 120), 'look', coalesce(q->>'look', 'orange'), 'alt', left(btrim(coalesce(q->>'alt', '')), 1000),
    'mediaId', v_media, 'lines', coalesce(q->'lines', '[]'), 'courseId', nullif(q->>'courseId', ''), 'linkUrl', v_link, 'people', case when q->>'people' in ('none', 'yes') then q->>'people' end,
    'permissionIds', to_jsonb(array(select jsonb_array_elements_text(coalesce(q->'permissionIds', '[]'))::uuid)), 'platforms', coalesce(q->'platforms', '[]'));
  insert into public.social_library(id, tenant_id, topic_id, post, media_id, reuse, stop, stop_on, stop_times, created_by, created_by_name)
  values (v_id, public.tenant_current(), v_topic, v_post, v_media, coalesce(p->>'reuse', 'again'), coalesce(p->>'stop', 'never'), case when p->>'stop' = 'date' then (p->>'stopOn')::date end, case when p->>'stop' = 'times' then (p->>'stopTimes')::integer end, auth.uid(), skyline_private.social_me())
  on conflict (id) do update set topic_id = excluded.topic_id, post = excluded.post, media_id = excluded.media_id, reuse = excluded.reuse, stop = excluded.stop, stop_on = excluded.stop_on, stop_times = excluded.stop_times, updated_at = now()
    where social_library.tenant_id is not distinct from excluded.tenant_id and social_library.removed_at is null and (social_library.post, social_library.topic_id, social_library.reuse, social_library.stop, social_library.stop_on, social_library.stop_times) is distinct from (excluded.post, excluded.topic_id, excluded.reuse, excluded.stop, excluded.stop_on, excluded.stop_times);
  if not exists (select 1 from public.social_library where id = v_id and removed_at is null and tenant_id is not distinct from public.tenant_current()) then raise exception 'This post is not in the Library any more.' using errcode = 'P0002'; end if;
  perform skyline_private.social_log('library_saved', v_id::text); return v_id; end $$;

create or replace function public.social_library_remove(p_id uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('writer');
  update public.social_library set removed_at = now(), updated_at = now() where id = p_id and removed_at is null and tenant_id is not distinct from public.tenant_current();
  if found then perform skyline_private.social_log('library_removed', p_id::text); end if; end $$;

create or replace function public.social_slot_set(p_weekday integer, p_at time, p_topic uuid default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('approver');
  if p_weekday not between 1 and 7 or p_at not between '07:00' and '21:00' then raise exception 'Choose a time from 7 am to 9 pm.' using errcode = '22023'; end if;
  if p_topic is null then delete from public.social_slots where tenant_id is not distinct from public.tenant_current() and weekday = p_weekday and at = p_at;
  else insert into public.social_slots(tenant_id, topic_id, weekday, at) values (public.tenant_current(), (skyline_private.social_topic_mine(p_topic)).id, p_weekday, p_at) on conflict (tenant_id, weekday, at) do update set topic_id = excluded.topic_id; end if;
  perform skyline_private.social_log('slot', p_weekday || ' ' || p_at, jsonb_build_object('topic', p_topic)); end $$;

-- Puts a draft at every coming posting time that has none yet: the post of that topic that was used longest ago. Pressing it twice adds nothing.
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_fill(p_weeks integer default 1) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t uuid := public.tenant_current(); v_today date := (now() at time zone 'Australia/Melbourne')::date; r record; l public.social_library; v_at timestamptz; v_id uuid; v_made integer := 0; v_empty jsonb := '{}'; begin
  perform skyline_private.social_need('approver');
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce(p_weeks, 0) not between 1 and 8 then raise exception 'Choose 1 to 8 weeks.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('social_fill' || coalesce(v_t::text, ''), 0));
  if not exists (select 1 from public.social_slots where tenant_id is not distinct from v_t) then raise exception 'Choose your posting times first.' using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for r in select d::date as on_day, s.at, s.topic_id, t.name from generate_series(v_today, v_today + p_weeks * 7 - 1, interval '1 day') d join public.social_slots s on s.weekday = extract(isodow from d) and s.tenant_id is not distinct from v_t join public.social_topics t on t.id = s.topic_id and not t.paused order by d, s.at loop
    v_at := skyline_private.social_when(r.on_day, r.at);
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    continue when v_at <= now() or exists (select 1 from public.social_posts x where x.tenant_id is not distinct from v_t and x.slot_at = v_at and x.status <> 'cancelled');
    select k.* into l from public.social_library k where k.topic_id = r.topic_id and k.removed_at is null and skyline_private.social_library_stop(k, r.on_day) is null
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      order by (select max(x.go_at) from public.social_posts x where x.library_id = k.id and x.status <> 'cancelled') nulls first, k.created_at, k.id limit 1;
    if l.id is null then v_empty := v_empty || jsonb_build_object(r.name, coalesce((v_empty->>r.name)::integer, 0) + 1); continue; end if;
    v_id := (public.social_post_save(l.post)->>'id')::uuid; update public.social_posts set library_id = l.id, slot_at = v_at, go_at = v_at where id = v_id; v_made := v_made + 1; end loop;
  perform skyline_private.social_log('filled', null, jsonb_build_object('made', v_made, 'weeks', p_weeks)); return jsonb_build_object('made', v_made, 'empty', v_empty); end $$;

-- Our own published pages and courses, to make posts from. Only their own title and summary are used.
create or replace function public.social_our_pages() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('writer');
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.name, 'link', 'https://' || public.main_site_host() || '/courses/' || c.slug, 'courseId', c.id) order by c.name) from public.cms_courses c
    where skyline_private.social_course_open(c.id) and skyline_private.social_course_line(c.id) is not null), '[]'::jsonb) || coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'words', g.seo_description, 'link', 'https://' || public.main_site_host() || g.slug) order by g.title) from public.cms_pages g
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    where g.tenant_id is not distinct from public.tenant_current() and g.status = 'Published' and g.slug ~ '^/[a-z0-9-]+$' and g.slug <> '/404' and length(coalesce(g.seo_description, '')) >= 30), '[]'::jsonb); end $$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and (p.proname like 'social\_library%' or p.proname like 'social\_topic%' or p.proname in ('social_slot_set', 'social_fill', 'social_our_pages')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.s); end if; end loop; end $g$;
