-- SOCIAL part 2 (owner 2026-12-23): accounts, pictures, written permission, posts and their results per platform. A post goes out only
-- when an Admin or Approver scheduled exactly this version, its time has come, the module is on, testing mode is off and every check still
-- passes. Each platform is tried on its own; once a send has started without an answer it is never sent again by itself.
-- rules-register: SOCIAL

create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id),
  platform text not null, connection_id uuid not null references public.integration_connections(id),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  external_id text not null, name text not null, in_use boolean not null default false,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  state text not null default 'connected', last_error text, checked_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint social_accounts_platform_ck check (platform in ('facebook', 'instagram', 'threads', 'linkedin', 'tiktok', 'youtube', 'x', 'google')),
  constraint social_accounts_state_ck check (state in ('connected', 'problem', 'disconnected'))
);
create unique index if not exists social_accounts_ext_uk on public.social_accounts(tenant_id, platform, external_id) nulls not distinct;
create unique index if not exists social_accounts_use_uk on public.social_accounts(tenant_id, platform) nulls not distinct where in_use;

create table if not exists public.social_media (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), path text not null unique, kind text not null, mime text not null,
  width integer, height integer, seconds numeric, created_by uuid, created_at timestamptz not null default now(),
  constraint social_media_kind_ck check (kind in ('image', 'video'))
);

create table if not exists public.social_permissions (
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), person_name text not null, under_18 boolean not null default false,
  guardian_name text, evidence_path text not null, given_on date not null, taken_back_at timestamptz, taken_back_by uuid, created_by uuid, created_at timestamptz not null default now(),
  constraint social_permissions_guardian_ck check (not under_18 or length(btrim(coalesce(guardian_name, ''))) > 1)
);
comment on table public.social_permissions is 'SOCIAL: a person''s written permission to be shown or named, with the signed form.';

create table if not exists public.social_posts (
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), kind text not null default 'post', title text not null default '',
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  body text not null default '', big_words text not null default '', look text not null default 'orange', alt text not null default '', first_comment text not null default '',
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  media_id uuid references public.social_media(id), lines jsonb not null default '[]', course_id text references public.cms_courses(id) on delete set null, link_url text,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  people text, permission_ids uuid[] not null default '{}', overrides jsonb not null default '{}', platforms text[] not null default '{}',
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  status text not null default 'draft', go_at timestamptz, version integer not null default 1, approved_version integer, approved_by uuid, approved_at timestamptz,
  note text, created_by uuid, created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint social_posts_kind_ck check (kind in ('post', 'short')), constraint social_posts_people_ck check (people in ('none', 'yes')),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  constraint social_posts_status_ck check (status in ('draft', 'waiting', 'scheduled', 'posting', 'posted', 'failed', 'cancelled'))
);
create index if not exists social_posts_time_idx on public.social_posts(tenant_id, go_at);

create table if not exists public.social_post_versions (
  id bigint generated always as identity primary key, tenant_id uuid references public.tenants(id), post_id uuid not null references public.social_posts(id) on delete cascade,
  version integer not null, snapshot jsonb not null, by_name text, at timestamptz not null default now(), unique (post_id, version)
);

create table if not exists public.social_post_targets (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), post_id uuid not null references public.social_posts(id) on delete cascade,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  platform text not null, account_id uuid references public.social_accounts(id), code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  state text not null default 'pending', lease uuid, lease_until timestamptz, next_at timestamptz, container text, attempts integer not null default 0,
  external_id text, url text, error text, posted_at timestamptz, updated_at timestamptz not null default now(), unique (post_id, platform),
  -- pending > preparing (nothing is out yet, safe to try again) > posting (sent, waiting for the answer) > posted / failed / unknown
  constraint social_post_targets_state_ck check (state in ('pending', 'preparing', 'posting', 'posted', 'failed', 'unknown', 'cancelled'))
);
create index if not exists social_post_targets_work_idx on public.social_post_targets(state, next_at) where state in ('pending', 'preparing', 'posting');

create table if not exists public.social_link_clicks (
  id bigint generated always as identity primary key, tenant_id uuid references public.tenants(id), target_id uuid not null references public.social_post_targets(id) on delete cascade, at timestamptz not null default now()
);

do $t$ declare t text; begin
  foreach t in array array['social_accounts', 'social_media', 'social_permissions', 'social_posts', 'social_post_versions', 'social_post_targets', 'social_link_clicks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop; end $t$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_accounts'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_media'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_permissions'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_posts'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_post_versions'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_post_targets'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_link_clicks'::regclass);

-- Pictures and videos: a private bucket (platforms get a short signed address at posting time). The team adds and reads, nobody replaces.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('social-media', 'social-media', false, 104857600, array['image/jpeg', 'image/png', 'video/mp4', 'application/pdf']) on conflict (id) do nothing;
create or replace function public.social_file_ok(p_name text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(skyline_private.social_is_on() and skyline_private.social_person_role() is not null
    and split_part(p_name, '/', 1) = coalesce(public.tenant_current()::text, 'main') and p_name ~ '^[a-z0-9-]+/(media|permissions)/[0-9a-f-]{36}\.(jpg|png|mp4|pdf)$', false) $$;
revoke all on function public.social_file_ok(text) from public, anon; grant execute on function public.social_file_ok(text) to authenticated;
drop policy if exists social_media_insert on storage.objects;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create policy social_media_insert on storage.objects for insert to authenticated with check (bucket_id = 'social-media' and public.social_file_ok(name));
drop policy if exists social_media_read on storage.objects;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create policy social_media_read on storage.objects for select to authenticated using (bucket_id = 'social-media' and public.social_file_ok(name));

-- Melbourne day and time to a moment. A time the clocks skip is refused, so nothing goes out an hour off.
create or replace function skyline_private.social_when(p_day date, p_time time) returns timestamptz language plpgsql stable set search_path = '' as $$
declare v timestamptz := (p_day + p_time) at time zone 'Australia/Melbourne'; begin
  if p_day is null or p_time is null then raise exception 'Choose a day and a time.' using errcode = '22023'; end if;
  if v at time zone 'Australia/Melbourne' <> p_day + p_time then raise exception 'That time does not exist on this day because the clocks change. Choose another time.' using errcode = '22023'; end if;
  return v; end $$;

create or replace function skyline_private.social_promise(p text) returns boolean language sql immutable set search_path = '' as $$
  select p ~* '(\m(guarantee\w*|promise\w*|assured?|definitely|certain to)\M|100 ?%)[^.!?]{0,60}\m(pr|permanent residen\w*|visas?|jobs?|employment|pass|results?|competen\w*|migrat\w*|placement)\M'
    or p ~* '\m(pr|permanent residen\w*|visas?|jobs?|employment|pass|results?|placement)\M[^.!?]{0,30}\m(guarantee\w*|assured|promised)\M'
    or p ~* '\m(get|gets|getting|win|secure|pathway to|path to|lead\w* to|way to|easy|quick|fast)\M[^.!?]{0,25}\m(pr|permanent residen\w*|visas?|migration)\M'
    or p ~* '\m(you will|you''ll|we will|we''ll)\M[^.!?]{0,20}\m(get|find|land|pass)\M[^.!?]{0,25}\m(jobs?|visas?|pr|course|exam)\M' $$;

create or replace function skyline_private.social_course_line(p_course text) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select s.name || ' | RTO ' || s.rto || ' | CRICOS Provider ' || s.cricos || ' | ' || c.code || ' ' || c.name || ' (CRICOS ' || coalesce(nullif(btrim(c.cricos_course_code), ''), nullif(btrim(c.cricos), '')) || ')'
  from public.cms_courses c, (select * from public.cms_settings where tenant_id is not distinct from public.tenant_current() order by updated_at desc nulls last limit 1) s
  where c.id = p_course and nullif(btrim(s.name), '') is not null and nullif(btrim(s.rto), '') is not null and nullif(btrim(s.cricos), '') is not null $$;

-- The exact words that go to one platform.
create or replace function skyline_private.social_text(x public.social_posts, p_platform text) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select concat_ws(E'\n\n', nullif(btrim(coalesce(nullif(x.overrides->>p_platform, ''), x.body)), ''),
    case when nullif(x.link_url, '') is not null then 'https://' || public.main_site_host() || '/go/' || coalesce((select t.code from public.social_post_targets t where t.post_id = x.id and t.platform = p_platform), repeat('0', 10)) end,
    case when x.course_id is not null then skyline_private.social_course_line(x.course_id) end) $$;

-- Everything that stops a post, in plain words. Empty = it may go out. Read when it is sent for approval, scheduled, and again just before posting.
create or replace function skyline_private.social_problems(x public.social_posts) returns text[] language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v text[] := '{}'; p text; t text; m public.social_media; c public.cms_courses; b public.social_brand; w text; n integer; v_all text := concat_ws(E'\n', x.title, x.body, x.big_words, x.first_comment, x.alt, x.overrides::text, x.lines::text);
  lim jsonb := '{"facebook":5000,"instagram":2200,"threads":500,"linkedin":3000,"tiktok":2200,"youtube":5000,"x":280,"google":1500}';
begin
  select * into m from public.social_media where id = x.media_id;
  select * into b from public.social_brand where tenant_id is not distinct from x.tenant_id;
  if btrim(x.body) = '' then v := v || 'Write the message.'::text; end if;
  if cardinality(x.platforms) = 0 then v := v || 'Choose at least one place.'::text; end if;
  if (concat_ws(E'\n', x.title, x.body, x.big_words, x.first_comment, x.alt) || coalesce((select string_agg(value, ' ') from jsonb_each_text(x.overrides)), '') || coalesce((select string_agg(l->>'text', ' ') from jsonb_array_elements(x.lines) l), '')) ~ '\[[^\]]*\]' then v := v || 'Fill in every [gap] first.'::text; end if;
  if skyline_private.social_promise(v_all) then v := v || 'Take out the promise about PR, a visa, a job or a result.'::text; end if;
  foreach w in array coalesce(b.avoid_words, '{}') loop
    if v_all ~* ('\m' || regexp_replace(w, '([^[:alnum:] ])', '\\\1', 'g') || '\M') then v := v || format('Take out "%s": the brand kit says we never use it.', w); end if; end loop;
  if m.id is not null and btrim(x.alt) = '' then v := v || 'Describe the picture for people who cannot see it.'::text; end if;
  if x.kind = 'short' and coalesce(m.kind, '') <> 'video' then v := v || 'Make or upload the video.'::text; end if;
  if x.kind = 'short' and m.kind = 'video' and (m.seconds is null or m.seconds < 3 or m.seconds > 90) then v := v || 'A Short is 3 to 90 seconds long.'::text; end if;
  if x.kind = 'short' and m.kind = 'video' and (m.width is null or m.height is null or m.height <= m.width) then v := v || 'A Short is a tall video. Film with the phone upright.'::text; end if;
  foreach p in array x.platforms loop
    t := skyline_private.social_text(x, p);
    if length(t) > (lim->>p)::integer then v := v || format('Too long for %s: %s of %s letters.', initcap(p), length(t), lim->>p); end if;
    if p = 'instagram' and m.id is null then v := v || 'Instagram needs a picture or a video.'::text; end if;
    if p in ('tiktok', 'youtube') and coalesce(m.kind, '') <> 'video' then v := v || format('%s needs a video.', case p when 'tiktok' then 'TikTok' else 'YouTube' end); end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if p = 'instagram' and (select count(*) from regexp_matches(t, '#\w', 'g')) > 30 then v := v || 'Instagram allows 30 hashtags.'::text; end if;
    if not exists (select 1 from public.social_accounts a where a.platform = p and a.in_use and a.state = 'connected' and a.tenant_id is not distinct from x.tenant_id) then
      v := v || format('%s is not connected.', case p when 'google' then 'Google Business' when 'tiktok' then 'TikTok' when 'youtube' then 'YouTube' when 'linkedin' then 'LinkedIn' else initcap(p) end); end if;
  end loop;
  if x.course_id is not null then
    select * into c from public.cms_courses where id = x.course_id;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if c.id is null or c.status <> 'Published' or not coalesce(c.is_active, false) or c.archived_at is not null then v := v || 'This course is not published.'::text;
    elsif not coalesce(c.tga_on_scope, false) then v := v || 'This course is not on our scope.'::text;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    elsif (public.course_enrolment_pause_of(c.id, null)).id is not null then v := v || 'Enrolment in this course is paused.'::text;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    elsif not exists (select 1 from public.course_intakes i where i.course_id = c.id and i.is_active and i.archived_at is null and (i.ongoing or i.start_date >= (now() at time zone 'Australia/Melbourne')::date)) then v := v || 'This course has no coming intake.'::text; end if;
    if skyline_private.social_course_line(x.course_id) is null then v := v || 'A course post needs our name, RTO, CRICOS and the course''s CRICOS code. One is missing.'::text; end if;
  end if;
  if x.people is null then v := v || 'Say if the post shows or names a student.'::text;
  elsif x.people = 'yes' then
    select count(*) into n from public.social_permissions q where q.id = any (x.permission_ids) and q.taken_back_at is null and q.tenant_id is not distinct from x.tenant_id;
    if n = 0 or n <> cardinality(x.permission_ids) then v := v || 'Choose the written permission of every student shown or named.'::text; end if; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for w in select distinct btrim(a.student_name) from public.enrollment_applications a where a.student_name ~ '\S+\s+\S+' and strpos(lower(v_all), lower(btrim(a.student_name))) > 0
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    and not exists (select 1 from public.social_permissions q where q.id = any (x.permission_ids) and q.taken_back_at is null and lower(btrim(q.person_name)) = lower(btrim(a.student_name))) limit 3 loop
    v := v || format('%s is a student: choose their written permission.', w); end loop;
  return v;
end $$;

-- Nobody calls the inner functions; only social_file_ok is for the signed-in team.
revoke all on function skyline_private.social_when(date, time), skyline_private.social_promise(text), skyline_private.social_course_line(text),
  skyline_private.social_text(public.social_posts, text), skyline_private.social_problems(public.social_posts) from public, anon, authenticated;
