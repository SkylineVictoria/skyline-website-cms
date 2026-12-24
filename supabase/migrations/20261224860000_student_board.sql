-- STUDENT-BOARD part 1 (owner 2026-12-23: "Build the Student board in Skyline"): a private notice board for current SLIT students and staff.
-- Off by default: while it is off nobody sees it and every function refuses. It cannot be turned on until the safety contacts are filled in.
-- Board Admins are the users who are Admin; other staff write and their work waits for an Admin. Students under 18, students who left,
-- agents and other organisations have no access. Every table is closed to the browser (row security on, no grants): the screens read and
-- write only through the functions below. Additive only: no existing table, function or row is changed.
-- rules-register: STUDENT-BOARD
-- view-guard: every table

create table if not exists public.board_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the board is off until an Admin turns it on; no configurable value.
  enabled boolean not null default false,
  enabled_by uuid,
  enabled_at timestamptz,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the safety contacts; required before the board is turned on.
  safety_person text not null default '' check (length(safety_person) <= 120),
  safety_phone text not null default '' check (length(safety_phone) <= 40),
  after_hours text not null default '' check (length(after_hours) <= 200),
  categories_off text[] not null default '{}',
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): how long an ad may stay (1 to 30 days).
  ad_days integer not null default 30 check (ad_days between 1 and 30),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): open ads each student may have at once.
  ads_per_student integer not null default 5 check (ads_per_student between 1 and 20),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): "Every reply waits" for an Admin.
  every_reply_waits boolean not null default false,
  warning_words text[] not null default array['do your assignment', 'do my assignment', 'do your assessment', 'do my assessment', 'write your assignment',
    'write my assignment', 'assessment for you', 'pay before', 'pay first', 'deposit before', 'send money', 'bank transfer first', 'gift card', 'western union', 'crypto'],
  unsafe_words text[] not null default array['kill myself', 'suicide', 'end my life', 'want to die', 'self harm', 'hurt myself', 'not safe at home',
    'being hit', 'being abused', 'threatened me', 'scared to go home'],
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): removed and reported items are kept this many months.
  keep_months integer not null default 6 check (keep_months between 1 and 24),
  last_cleanup jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.board_settings is 'STUDENT-BOARD: the switch, safety contacts and settings, one row per organisation.';
create unique index if not exists board_settings_tenant_uk on public.board_settings(tenant_id) nulls not distinct;

-- Board standing of a student: warned or stopped (stopping closes the board only, never the Skyline login).
create table if not exists public.board_people (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the three board standings; no configurable value.
  state text not null default 'ok' check (state in ('ok', 'warned', 'stopped')),
  note text not null default '' check (length(note) <= 500),
  warnings integer not null default 0,
  changed_by text,
  changed_at timestamptz not null default now()
);
comment on table public.board_people is 'STUDENT-BOARD: warned and stopped students.';
create unique index if not exists board_people_student_uk on public.board_people(student_id);

create table if not exists public.board_ads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): "I have it", "I need it" or a SLIT job; no configurable value.
  kind text not null check (kind in ('offer', 'need', 'job')),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the eight categories; no configurable value.
  category text not null check (category in ('rooms', 'buysell', 'books', 'rides', 'jobs', 'help', 'events', 'lost')),
  title text not null check (length(btrim(title)) between 3 and 80),
  details text not null default '' check (length(details) <= 2000),
  extra jsonb not null default '{}'::jsonb,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): how the price is shown; no configurable value.
  price_kind text not null default 'none' check (price_kind in ('amount', 'free', 'ask', 'none')),
  price_cents integer check (price_cents is null or price_cents between 0 and 10000000),
  suburb text not null default '' check (length(suburb) <= 60),
  photo_path text,
  student_id uuid references public.enrollment_students(id) on delete cascade,
  staff_user text references public.cms_users(id) on delete set null,
  past_student boolean not null default false,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the steps of an ad; nothing is live without an Admin; no configurable value.
  status text not null default 'waiting' check (status in ('waiting', 'live', 'sent_back', 'removed', 'gone', 'deleted')),
  show_days integer not null default 30 check (show_days between 1 and 30),
  ends_on date not null,
  pinned boolean not null default false,
  hidden boolean not null default false,
  hidden_reason text,
  send_back_note text,
  send_back_fields text[] not null default '{}',
  removed_reason text,
  warning_hits text[] not null default '{}',
  unsafe boolean not null default false,
  decided_by text,
  decided_at timestamptz,
  status_at timestamptz not null default now(),
  delete_after date,
  client_key uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (student_id is not null or staff_user is not null or past_student or status in ('removed', 'deleted'))
);
comment on table public.board_ads is 'STUDENT-BOARD: ads and SLIT jobs. Plain text only; a student''s first name is shown, nothing else about them.';
create unique index if not exists board_ads_key_uk on public.board_ads(coalesce(student_id::text, staff_user), client_key) where client_key is not null;
create index if not exists board_ads_feed_idx on public.board_ads(tenant_id, status, ends_on);
create index if not exists board_ads_student_idx on public.board_ads(student_id);

create table if not exists public.board_saves (
  ad_id uuid not null references public.board_ads(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (ad_id, student_id)
);
comment on table public.board_saves is 'STUDENT-BOARD: ads a student saved.';

create table if not exists public.board_interest (
  ad_id uuid not null references public.board_ads(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  created_at timestamptz not null default now(),
  invited_at timestamptz,
  primary key (ad_id, student_id)
);
comment on table public.board_interest is 'STUDENT-BOARD: students interested in a SLIT job.';

create table if not exists public.board_chats (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  ad_id uuid not null references public.board_ads(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  owner_student uuid references public.enrollment_students(id) on delete cascade,
  staff_side boolean not null default false,
  last_at timestamptz not null default now(),
  student_read_at timestamptz,
  owner_read_at timestamptz,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): who blocked the chat; no configurable value.
  blocked_by text check (blocked_by in ('student', 'owner')),
  reported_at timestamptz,
  checked_at timestamptz,
  delete_after date,
  created_at timestamptz not null default now(),
  check (owner_student is not null or staff_side)
);
comment on table public.board_chats is 'STUDENT-BOARD: private chats about one ad. Staff read one only after a student in it reports it.';
create unique index if not exists board_chats_pair_uk on public.board_chats(ad_id, student_id);

create table if not exists public.board_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.board_chats(id) on delete cascade,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): fixed module rule; no configurable value.
  sender text not null check (sender in ('student', 'owner', 'staff')),
  staff_user text references public.cms_users(id) on delete set null,
  body text not null check (length(btrim(body)) between 1 and 1000),
  client_key uuid,
  created_at timestamptz not null default now()
);
comment on table public.board_messages is 'STUDENT-BOARD: chat messages (plain text).';
create unique index if not exists board_messages_key_uk on public.board_messages(chat_id, client_key) where client_key is not null;
create index if not exists board_messages_chat_idx on public.board_messages(chat_id, created_at);

create table if not exists public.board_news (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): News, Important, Event, or one of SLIT's own offers; no configurable value.
  kind text not null check (kind in ('news', 'important', 'event', 'offer')),
  heading text not null check (length(btrim(heading)) between 3 and 100),
  message text not null check (length(btrim(message)) between 1 and 3000),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): who sees it: everyone, one course, or new students; no configurable value.
  audience text not null default 'all' check (audience in ('all', 'course', 'new')),
  course_id text,
  starts_at timestamptz not null default now(),
  ends_on date not null,
  pinned boolean not null default false,
  phone_alert boolean not null default false,
  status text not null default 'waiting' check (status in ('waiting', 'live', 'sent_back', 'removed')),
  send_back_note text,
  staff_user text references public.cms_users(id) on delete set null,
  decided_by text,
  decided_at timestamptz,
  delete_after date,
  client_key uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (audience <> 'course' or course_id is not null)
);
comment on table public.board_news is 'STUDENT-BOARD: announcements to students (SLIT only).';
create unique index if not exists board_news_key_uk on public.board_news(staff_user, client_key) where client_key is not null;

create table if not exists public.board_news_reads (
  news_id uuid not null references public.board_news(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  read_at timestamptz not null default now(),
  coming boolean,
  primary key (news_id, student_id)
);
comment on table public.board_news_reads is 'STUDENT-BOARD: who read an announcement, and who is coming to an event.';

create table if not exists public.board_topics (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the seven discussion topics; no configurable value.
  topic text not null check (topic in ('study', 'melbourne', 'work', 'transport', 'food', 'new', 'fun')),
  question text not null check (length(btrim(question)) between 5 and 150),
  details text not null default '' check (length(details) <= 2000),
  student_id uuid references public.enrollment_students(id) on delete cascade,
  staff_user text references public.cms_users(id) on delete set null,
  past_student boolean not null default false,
  hide_name boolean not null default false,
  status text not null default 'waiting' check (status in ('waiting', 'live', 'sent_back', 'removed', 'closed', 'deleted')),
  send_back_note text,
  removed_reason text,
  pinned boolean not null default false,
  guide boolean not null default false,
  correct_reply uuid,
  warning_hits text[] not null default '{}',
  unsafe boolean not null default false,
  last_activity_at timestamptz not null default now(),
  status_at timestamptz not null default now(),
  decided_by text,
  delete_after date,
  client_key uuid,
  created_at timestamptz not null default now()
);
comment on table public.board_topics is 'STUDENT-BOARD: discussions. A hidden name never leaves the server for other students.';
create unique index if not exists board_topics_key_uk on public.board_topics(coalesce(student_id::text, staff_user), client_key) where client_key is not null;

create table if not exists public.board_replies (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.board_topics(id) on delete cascade,
  student_id uuid references public.enrollment_students(id) on delete cascade,
  staff_user text references public.cms_users(id) on delete set null,
  past_student boolean not null default false,
  body text not null check (length(btrim(body)) between 1 and 2000),
  status text not null default 'live' check (status in ('live', 'waiting', 'removed', 'deleted')),
  warning_hits text[] not null default '{}',
  unsafe boolean not null default false,
  helpful integer not null default 0,
  client_key uuid,
  status_at timestamptz not null default now(),
  delete_after date,
  created_at timestamptz not null default now()
);
comment on table public.board_replies is 'STUDENT-BOARD: replies to a discussion.';
create unique index if not exists board_replies_key_uk on public.board_replies(topic_id, coalesce(student_id::text, staff_user), client_key) where client_key is not null;
create index if not exists board_replies_topic_idx on public.board_replies(topic_id);
do $fk$ begin
  if not exists (select 1 from pg_constraint where conname = 'board_topics_correct_reply_fk') then
    alter table public.board_topics add constraint board_topics_correct_reply_fk foreign key (correct_reply) references public.board_replies(id) on delete set null;
  end if;
end $fk$;

create table if not exists public.board_votes (
  reply_id uuid not null references public.board_replies(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (reply_id, student_id)
);
comment on table public.board_votes is 'STUDENT-BOARD: "Helpful" votes, one per student per reply.';

create table if not exists public.board_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): what can be reported; no configurable value.
  kind text not null check (kind in ('ad', 'chat', 'topic', 'reply')),
  ad_id uuid references public.board_ads(id) on delete cascade,
  chat_id uuid references public.board_chats(id) on delete cascade,
  topic_id uuid references public.board_topics(id) on delete cascade,
  reply_id uuid references public.board_replies(id) on delete cascade,
  reporter uuid references public.enrollment_students(id) on delete set null,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the reasons a student can choose; no configurable value.
  reason text not null check (reason in ('scam', 'unsafe', 'rude', 'assessment', 'wrong', 'other', 'safety_words')),
  note text not null default '' check (length(note) <= 500),
  state text not null default 'open' check (state in ('open', 'done')),
  outcome text,
  done_by text,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  check (num_nonnulls(ad_id, chat_id, topic_id, reply_id) = 1)
);
comment on table public.board_reports is 'STUDENT-BOARD: reports from students (and the safety-word check).';
create unique index if not exists board_reports_once_uk on public.board_reports(kind, coalesce(ad_id, chat_id, topic_id, reply_id), reporter) nulls not distinct;

create table if not exists public.board_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the kinds of alert a student gets; no configurable value.
  kind text not null check (kind in ('approved', 'sent_back', 'removed', 'message', 'ending', 'ended', 'replies', 'job_invite', 'warned')),
  title text not null,
  ad_id uuid references public.board_ads(id) on delete cascade,
  topic_id uuid references public.board_topics(id) on delete cascade,
  chat_id uuid references public.board_chats(id) on delete cascade,
  group_key text not null,
  count integer not null default 1,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.board_alerts is 'STUDENT-BOARD: alerts inside Skyline. Many replies to one question are one alert.';
create unique index if not exists board_alerts_group_uk on public.board_alerts(student_id, group_key);

create table if not exists public.board_history (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id),
  item_kind text not null,
  item_id uuid,
  action text not null,
  note text not null default '',
  actor uuid,
  actor_name text,
  at timestamptz not null default now()
);
comment on table public.board_history is 'STUDENT-BOARD: who approved, sent back, removed, warned, stopped or opened a reported chat, and when.';
create index if not exists board_history_item_idx on public.board_history(item_id, at desc);

-- photo files waiting to be taken out of storage (the Storage API removes them; rows alone would leave the file behind)
create table if not exists public.board_file_queue (
  path text primary key,
  queued_at timestamptz not null default now()
);
comment on table public.board_file_queue is 'STUDENT-BOARD: photo files to delete from storage.';

select public.admin_view_attach('public.board_settings');
select public.admin_view_attach('public.board_people');
select public.admin_view_attach('public.board_ads');
select public.admin_view_attach('public.board_saves');
select public.admin_view_attach('public.board_interest');
select public.admin_view_attach('public.board_chats');
select public.admin_view_attach('public.board_messages');
select public.admin_view_attach('public.board_news');
select public.admin_view_attach('public.board_news_reads');
select public.admin_view_attach('public.board_topics');
select public.admin_view_attach('public.board_replies');
select public.admin_view_attach('public.board_votes');
select public.admin_view_attach('public.board_reports');
select public.admin_view_attach('public.board_alerts');
select public.admin_view_attach('public.board_history');
select public.admin_view_attach('public.board_file_queue');

do $t$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'board\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $t$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Who is asking
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function skyline_private.board_today() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Australia/Melbourne')::date;
$$;
revoke all on function skyline_private.board_today() from public, anon, authenticated;

-- The organisation's settings row (made with the defaults the first time).
create or replace function skyline_private.board_cfg() returns public.board_settings
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.board_settings;
begin
  select * into s from public.board_settings where tenant_id is not distinct from public.tenant_current();
  if s.id is null then
    insert into public.board_settings(tenant_id) values (public.tenant_current()) on conflict (tenant_id) do nothing;
    select * into s from public.board_settings where tenant_id is not distinct from public.tenant_current();
  end if;
  return s;
end $$;
revoke all on function skyline_private.board_cfg() from public, anon, authenticated;

create or replace function skyline_private.board_is_on() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.enabled from public.board_settings s where s.tenant_id is not distinct from public.tenant_current()), false);
$$;
revoke all on function skyline_private.board_is_on() from public, anon, authenticated;

-- A student may use the board while they are a current SLIT student, 18 or over, and not stopped.
create or replace function skyline_private.board_student_standing(p_student uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): only current SLIT students (an enrolment that is not withdrawn or finished); no configurable value.
    when s.id is null or s.status <> 'Active' or s.archived_at is not null or not exists (select 1 from public.intake_enrolments e where e.student_id = s.id
      and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')) then 'left'
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): students under 18 (or with no date of birth) have no access until the owner decides; no configurable value.
    when s.date_of_birth is null or s.date_of_birth > skyline_private.board_today() - interval '18 years' then 'under18'
    when exists (select 1 from public.board_people b where b.student_id = s.id and b.state = 'stopped') then 'stopped'
    else 'ok' end
  from (select 1) one left join public.enrollment_students s on s.id = p_student;
$$;
revoke all on function skyline_private.board_student_standing(uuid) from public, anon, authenticated;

-- The signed-in person: role admin / staff / student, the student's id, and why a student has no access.
create or replace function skyline_private.board_who(out role text, out student_id uuid, out reason text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_s uuid; s public.enrollment_students;
begin
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): each organisation is fully separate; no configurable value.
  if not public.tenant_scope(public.tenant_current()) then reason := 'none'; return; end if;
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): board Admins are the users who are Admin; other staff only write; no configurable value.
  if public.cms_is_admin() then role := 'admin'; return; end if;
  if public.cms_is_staff() then role := 'staff'; return; end if;
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): agents and anyone without a student login have no access; no configurable value.
  v_s := public.portal_student_id();
  if v_s is null then reason := 'none'; return; end if;
  select * into s from public.enrollment_students where id = v_s;
  if s.tenant_id is distinct from public.tenant_current() then reason := 'none'; return; end if;
  reason := skyline_private.board_student_standing(v_s);
  if reason = 'ok' then role := 'student'; student_id := v_s; reason := null; end if;
end $$;
revoke all on function skyline_private.board_who() from public, anon, authenticated;

-- Every student function starts here.
create or replace function skyline_private.board_need_student() returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record;
begin
  select * into w from skyline_private.board_who();
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): nothing works while the board is off; no configurable value.
  if not skyline_private.board_is_on() then raise exception 'The Student board is switched off.' using errcode = '42501'; end if;
  if w.role is distinct from 'student' then
    raise exception '%', case w.reason when 'under18' then 'The Student board is for students 18 and over.'
      when 'stopped' then 'You cannot use the Student board now. Ask Student Support.'
      when 'left' then 'The Student board is for current SLIT students.' else 'You do not have access to the Student board.' end using errcode = '42501';
  end if;
  return w.student_id;
end $$;
revoke all on function skyline_private.board_need_student() from public, anon, authenticated;

-- Every staff function starts here; answers 'admin' or 'staff'.
create or replace function skyline_private.board_need_staff(p_admin boolean) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record;
begin
  select * into w from skyline_private.board_who();
  if w.role is null or w.role = 'student' then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  if not skyline_private.board_is_on() then raise exception 'The Student board is switched off.' using errcode = '42501'; end if;
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): only an Admin approves, removes, warns or stops; no configurable value.
  if p_admin and w.role <> 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  return w.role;
end $$;
revoke all on function skyline_private.board_need_staff(boolean) from public, anon, authenticated;

create or replace function skyline_private.board_log(p_kind text, p_item uuid, p_action text, p_note text default '') returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.board_history(tenant_id, item_kind, item_id, action, note, actor, actor_name)
  values (public.tenant_current(), p_kind, p_item, p_action, coalesce(p_note, ''), auth.uid(), (select u.name from public.cms_users u where u.auth_user_id = auth.uid()));
$$;
revoke all on function skyline_private.board_log(text, uuid, text, text) from public, anon, authenticated;

-- A student's first name (all another student ever sees of them).
create or replace function skyline_private.board_first(p_student uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'Student') from public.enrollment_students s where s.id = p_student;
$$;
revoke all on function skyline_private.board_first(uuid) from public, anon, authenticated;

-- Words from a list found in a text (case ignored).
create or replace function skyline_private.board_hits(p_text text, p_words text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct w order by w), '{}') from unnest(coalesce(p_words, '{}')) w
  where btrim(w) <> '' and position(lower(btrim(w)) in lower(coalesce(p_text, ''))) > 0;
$$;
revoke all on function skyline_private.board_hits(text, text[]) from public, anon, authenticated;

-- Plain text only: control characters are taken out and spaces trimmed (the screens never run what students write).
create or replace function skyline_private.board_clean(p_text text, p_max integer) returns text
language sql immutable set search_path = '' as $$
  select left(btrim(regexp_replace(coalesce(p_text, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), p_max);
$$;
revoke all on function skyline_private.board_clean(text, integer) from public, anon, authenticated;

-- Staff alert inside Skyline to every board Admin (no phone alerts exist in Skyline).
create or replace function skyline_private.board_alert_admins(p_event text, p_title text, p_message text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.portal_notifications(recipient, event, title, message, read, tenant_id)
  select u.auth_user_id, p_event, p_title, p_message, false, public.tenant_current() from public.cms_users u
  where u.status = 'Active' and u.auth_user_id is not null and u.role = 'Admin';
$$;
revoke all on function skyline_private.board_alert_admins(text, text, text) from public, anon, authenticated;

-- Words that suggest a student is not safe: every board Admin is told at once, with the safety contacts.
create or replace function skyline_private.board_safety_alert(p_where text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.board_settings := skyline_private.board_cfg();
begin
  perform skyline_private.board_alert_admins('board_safety', 'Student board: a student may not be safe',
    'Words in ' || p_where || ' suggest a student may not be safe. Open Student board › To approve (it is first). Safety contact: '
    || coalesce(nullif(s.safety_person, ''), 'not set') || coalesce(' ' || nullif(s.safety_phone, ''), '') || '. Nights and weekends: '
    || coalesce(nullif(s.after_hours, ''), 'not set') || '. This check cannot catch everything.');
end $$;
revoke all on function skyline_private.board_safety_alert(text) from public, anon, authenticated;

create or replace function skyline_private.board_alert(p_student uuid, p_kind text, p_title text, p_group text, p_ad uuid default null, p_topic uuid default null, p_chat uuid default null) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.board_alerts(tenant_id, student_id, kind, title, ad_id, topic_id, chat_id, group_key, updated_at)
  select public.tenant_current(), p_student, p_kind, p_title, p_ad, p_topic, p_chat, p_group, clock_timestamp() where p_student is not null
  on conflict (student_id, group_key) do update set count = case when board_alerts.read_at is null and board_alerts.kind = excluded.kind then board_alerts.count + 1 else 1 end,
    kind = excluded.kind, title = excluded.title, read_at = null, updated_at = clock_timestamp();
$$;
revoke all on function skyline_private.board_alert(uuid, text, text, text, uuid, uuid, uuid) from public, anon, authenticated;

-- How many a student did in the last while (limits on posting, messages and reports).
create or replace function skyline_private.board_limit(p_count bigint, p_max integer, p_what text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_count >= p_max then raise exception 'You have % a lot in a short time. Please wait a while and try again.', p_what using errcode = '54000'; end if;
end $$;
revoke all on function skyline_private.board_limit(bigint, integer, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Switch and settings
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_state() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; v_on boolean := skyline_private.board_is_on(); s public.board_settings; v_unread jsonb := '{}'::jsonb;
begin
  select * into w from skyline_private.board_who();
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): while off, only an Admin learns that the board exists; no configurable value.
  if not v_on then
    return jsonb_build_object('on', false, 'role', case when w.role = 'admin' then 'admin' end, 'canSwitch', w.role = 'admin', 'reason', case when w.role = 'admin' then null else 'off' end);
  end if;
  if w.role = 'student' then
    v_unread := jsonb_build_object(
      'messages', (select count(*) from public.board_chats c where (c.student_id = w.student_id and c.last_at > coalesce(c.student_read_at, '-infinity'))
        or (c.owner_student = w.student_id and c.last_at > coalesce(c.owner_read_at, '-infinity'))),
      'alerts', (select count(*) from public.board_alerts a where a.student_id = w.student_id and a.read_at is null),
      'news', (select count(*) from public.board_news n where skyline_private.board_news_for(n, w.student_id) and not exists (select 1 from public.board_news_reads r where r.news_id = n.id and r.student_id = w.student_id)));
  elsif w.role = 'admin' then
    s := skyline_private.board_cfg();
    v_unread := jsonb_build_object('toApprove', (select count(*) from public.board_ads a where a.tenant_id is not distinct from public.tenant_current() and a.status = 'waiting' and a.ends_on >= skyline_private.board_today())
      + (select count(*) from public.board_reports r where r.tenant_id is not distinct from public.tenant_current() and r.state = 'open')
      + (select count(*) from public.board_news n where n.tenant_id is not distinct from public.tenant_current() and n.status = 'waiting')
      + (select count(*) from public.board_topics t where t.tenant_id is not distinct from public.tenant_current() and t.status = 'waiting')
      + (select count(*) from public.board_replies r join public.board_topics t on t.id = r.topic_id where t.tenant_id is not distinct from public.tenant_current() and r.status = 'waiting'));
  end if;
  return jsonb_build_object('on', w.role is not null, 'role', w.role, 'canSwitch', w.role = 'admin', 'reason', case when w.role is null then w.reason end, 'unread', v_unread);
end $$;

create or replace function public.board_switch(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; s public.board_settings;
begin
  select * into w from skyline_private.board_who();
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): only an Admin turns the board on or off; no configurable value.
  if w.role is distinct from 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  if p_on is null then raise exception 'Choose on or off.' using errcode = '22023'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  s := skyline_private.board_cfg();
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): the board cannot be turned on until the safety contacts are filled in; no configurable value.
  if p_on and (btrim(s.safety_person) = '' or btrim(s.safety_phone) = '' or btrim(s.after_hours) = '') then
    raise exception 'Fill in the safety contacts first (named person, their phone, and the night and weekend contact).' using errcode = '22023';
  end if;
  if s.enabled is distinct from p_on then
    update public.board_settings set enabled = p_on, enabled_by = auth.uid(), enabled_at = now(), updated_at = now() where id = s.id;
    perform skyline_private.board_log('board', null, case when p_on then 'switched_on' else 'switched_off' end);
  end if;
  return public.board_state() || jsonb_build_object('enabled', p_on);
end $$;

create or replace function skyline_private.board_settings_json(s public.board_settings) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('enabled', s.enabled, 'safetyPerson', s.safety_person, 'safetyPhone', s.safety_phone, 'afterHours', s.after_hours,
    'categoriesOff', to_jsonb(s.categories_off), 'adDays', s.ad_days, 'adsPerStudent', s.ads_per_student, 'everyReplyWaits', s.every_reply_waits,
    'warningWords', to_jsonb(s.warning_words), 'unsafeWords', to_jsonb(s.unsafe_words), 'keepMonths', s.keep_months,
    -- the system tick keeps UTC; the screen shows Melbourne time
    'cleanupAt', (select to_char(((current_date + t.at_time) at time zone 'UTC' at time zone 'Australia/Melbourne')::time, 'HH24:MI') from public.system_tick_tasks t where t.task = 'student-board'),
    'lastCleanup', s.last_cleanup || coalesce((select jsonb_build_object('at', t.last_run_at, 'ok', t.last_ok, 'result', t.last_result) from public.system_tick_tasks t where t.task = 'student-board'), '{}'::jsonb),
    'phoneAlerts', false);
$$;
revoke all on function skyline_private.board_settings_json(public.board_settings) from public, anon, authenticated;

-- The Settings card: an Admin reads and saves them even while the board is off (so the contacts can be filled in first).
create or replace function public.board_settings_get() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record;
begin
  select * into w from skyline_private.board_who();
  if w.role is distinct from 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  return skyline_private.board_settings_json(skyline_private.board_cfg());
end $$;

create or replace function skyline_private.board_words(p jsonb, p_max integer) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(w order by n), '{}') from (
    select distinct on (lower(x.w)) x.w, x.n from (select left(btrim(e.v), 60) as w, e.n from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) with ordinality e(v, n)) x
    where x.w <> '' order by lower(x.w), x.n) d where n <= p_max;
$$;
revoke all on function skyline_private.board_words(jsonb, integer) from public, anon, authenticated;

create or replace function public.board_settings_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; s public.board_settings; v_at time;
begin
  select * into w from skyline_private.board_who();
  if w.role is distinct from 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  s := skyline_private.board_cfg();
  if p ? 'adDays' and coalesce((p->>'adDays')::int, 0) not between 1 and 30 then raise exception 'An ad can stay 1 to 30 days.' using errcode = '22023'; end if;
  if p ? 'adsPerStudent' and coalesce((p->>'adsPerStudent')::int, 0) not between 1 and 20 then raise exception 'Choose 1 to 20 ads for each student.' using errcode = '22023'; end if;
  if p ? 'keepMonths' and coalesce((p->>'keepMonths')::int, 0) not between 1 and 24 then raise exception 'Keep removed and reported items 1 to 24 months.' using errcode = '22023'; end if;
  if p ? 'categoriesOff' and exists (select 1 from jsonb_array_elements_text(p->'categoriesOff') c where c not in ('rooms', 'buysell', 'books', 'rides', 'jobs', 'help', 'events', 'lost')) then
    raise exception 'Unknown category.' using errcode = '22023'; end if;
  if (p ? 'categoriesOff') and jsonb_array_length(p->'categoriesOff') >= 8 then raise exception 'Keep at least one category on.' using errcode = '22023'; end if;
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): the safety contacts cannot be emptied while the board is on; no configurable value.
  if s.enabled and ((p ? 'safetyPerson' and btrim(p->>'safetyPerson') = '') or (p ? 'safetyPhone' and btrim(p->>'safetyPhone') = '') or (p ? 'afterHours' and btrim(p->>'afterHours') = '')) then
    raise exception 'The safety contacts cannot be empty while the board is on.' using errcode = '22023';
  end if;
  update public.board_settings set
    safety_person = case when p ? 'safetyPerson' then skyline_private.board_clean(p->>'safetyPerson', 120) else safety_person end,
    safety_phone = case when p ? 'safetyPhone' then skyline_private.board_clean(p->>'safetyPhone', 40) else safety_phone end,
    after_hours = case when p ? 'afterHours' then skyline_private.board_clean(p->>'afterHours', 200) else after_hours end,
    categories_off = case when p ? 'categoriesOff' then array(select distinct jsonb_array_elements_text(p->'categoriesOff')) else categories_off end,
    ad_days = coalesce((p->>'adDays')::int, ad_days), ads_per_student = coalesce((p->>'adsPerStudent')::int, ads_per_student),
    every_reply_waits = coalesce((p->>'everyReplyWaits')::boolean, every_reply_waits),
    warning_words = case when p ? 'warningWords' then skyline_private.board_words(p->'warningWords', 200) else warning_words end,
    unsafe_words = case when p ? 'unsafeWords' then skyline_private.board_words(p->'unsafeWords', 200) else unsafe_words end,
    keep_months = coalesce((p->>'keepMonths')::int, keep_months), updated_at = now()
  where id = s.id;
  if p ? 'cleanupAt' then
    begin v_at := (p->>'cleanupAt')::time; exception when others then raise exception 'Choose a clean-up time like 03:20.' using errcode = '22023'; end;
    -- the screen shows Melbourne time; the system tick keeps UTC
    update public.system_tick_tasks set at_time = ((current_date + v_at) at time zone 'Australia/Melbourne' at time zone 'UTC')::time, updated_at = now() where task = 'student-board';
  end if;
  perform skyline_private.board_log('board', null, 'settings_saved');
  return public.board_settings_get();
end $$;
