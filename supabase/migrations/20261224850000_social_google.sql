-- SOCIAL parts 11 and 12 (owner 2026-12-23): Google reviews in the Inbox (stars, words, one public answer that can be changed or taken away), "Ask for a
-- review" once for every student who finishes a course, all in the same words and with nothing in return (Google's rule), and what the other
-- platforms can take. Reviews are read by social-inbox; nothing is written on Google unless a person presses the button.
-- rules-register: SOCIAL

alter table public.social_accounts add column if not exists link text, add column if not exists reviews_at timestamptz, add column if not exists stars numeric(2, 1), add column if not exists reviews integer;
comment on column public.social_accounts.link is 'SOCIAL: where a customer writes a review (Google).';
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
alter table public.social_settings add column if not exists ask_reviews boolean not null default false, add column if not exists ask_reviews_since timestamptz;
create table if not exists public.social_review_asks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), student_id uuid not null unique references public.enrollment_students(id) on delete cascade,
  completion_id uuid references public.course_completions(id) on delete set null, delivery_id uuid references public.notification_deliveries(id) on delete set null,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  outcome text not null check (outcome in ('sent', 'no_email', 'stopped')), contact_hash text, stop_code text not null unique default replace(gen_random_uuid()::text, '-', ''), stopped_at timestamptz, asked_at timestamptz not null default now());
comment on table public.social_review_asks is 'SOCIAL: a finished student was asked for a Google review. One row for each student, so it happens once.';
alter table public.social_review_asks enable row level security; revoke all on table public.social_review_asks from public, anon, authenticated;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_review_asks'::regclass);

-- Reviews: due every 30 minutes for a connected Google Business account.
create or replace function skyline_private.social_reviews_due(a public.social_accounts) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select a.platform = 'google' and a.in_use and a.state = 'connected' and coalesce(a.reviews_at, '-infinity') < now() - interval '29 minutes' and exists (select 1 from public.social_settings s where s.enabled and s.tenant_id is not distinct from a.tenant_id) $$;
create or replace function public.social_reviews_claim() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  with q as (select a.id from public.social_accounts a where skyline_private.social_reviews_due(a) limit 10 for update skip locked), u as (update public.social_accounts a set reviews_at = now() from q where a.id = q.id returning a.id)
  select jsonb_agg(skyline_private.social_account_json(u.id)) into v from u; return coalesce(v, '[]'::jsonb); end $$;

-- What Google has now. Safe to repeat. A review that was deleted here does not come back; one that is gone from Google shows as deleted.
create or replace function public.social_reviews_save(p_account uuid, p jsonb) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.social_accounts; e jsonb; t public.social_inbox_threads; m public.social_inbox_messages; r jsonb; w text; v_stars integer; v_at timestamptz; v_reply text; n integer := 0; begin
  select * into a from public.social_accounts where id = p_account and platform = 'google'; if a.id is null then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('social_inbox' || a.id::text, 0));
  update public.social_accounts set stars = nullif(p->>'average', '')::numeric, reviews = nullif(p->>'total', '')::integer where id = a.id;
  for e in select * from jsonb_array_elements(p->'rows') loop
    v_at := least((e->>'at')::timestamptz, now()); v_stars := (e->>'stars')::integer; w := left(coalesce(nullif(btrim(e->>'words'), ''), '(No words, only stars)'), 8000); r := e->'reply'; v_reply := (e->>'id') || '/reply';
    -- words and names are kept 12 months, so an older review is not taken in
    continue when v_at < now() - interval '12 months' or exists (select 1 from public.social_inbox_threads h where h.account_id = a.id and h.kind = 'review' and h.external_id = 'removed-' || md5(e->>'id'));
    select * into t from public.social_inbox_threads where account_id = a.id and kind = 'review' and external_id = e->>'id';
    if t.id is null then
      insert into public.social_inbox_threads(tenant_id, account_id, platform, kind, external_id, person_name, stars, last_words, last_in_at, last_at, waiting_since) values (a.tenant_id, a.id, 'google', 'review', e->>'id', left(coalesce(e->>'name', ''), 200), v_stars, left(w, 300), v_at, v_at, v_at) returning * into t;
      insert into public.social_inbox_messages(tenant_id, account_id, thread_id, way, external_id, person_name, words, at) values (a.tenant_id, a.id, t.id, 'in', e->>'id', t.person_name, w, v_at); n := n + 1;
    else
      select * into m from public.social_inbox_messages where thread_id = t.id and way = 'in' and external_id = e->>'id';
      if m.words is distinct from w or t.stars is distinct from v_stars or m.removed_at is not null then
        update public.social_inbox_messages set words = w, at = v_at, removed_at = null where id = m.id;
        update public.social_inbox_threads set stars = v_stars, last_words = left(w, 300), last_in_at = v_at, last_at = greatest(last_at, v_at), waiting_since = case when v_at > coalesce(answered_at, '-infinity') then coalesce(waiting_since, v_at) else waiting_since end, updated_at = now() where id = t.id returning * into t; n := n + 1; end if; end if;
    select * into m from public.social_inbox_messages where account_id = a.id and external_id = v_reply;
    if r is not null and jsonb_typeof(r) = 'object' then
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      if m.id is null then select * into m from public.social_inbox_messages q where q.thread_id = t.id and q.way = 'out' and q.external_id is null and q.state = 'unknown' and q.words = btrim(r->>'words') order by q.at desc limit 1; end if;
      if m.id is null then insert into public.social_inbox_messages(tenant_id, account_id, thread_id, way, external_id, words, state, at) values (a.tenant_id, a.id, t.id, 'out', v_reply, left(btrim(r->>'words'), 8000), 'sent', least((r->>'at')::timestamptz, now())) returning * into m; end if;
      update public.social_inbox_messages set external_id = v_reply, words = left(btrim(r->>'words'), 8000), removed_at = null, state = case when r->>'state' = 'REJECTED' then 'failed' else 'sent' end,
        error = case r->>'state' when 'REJECTED' then 'Google did not accept this reply. Write it another way.' when 'PENDING' then 'Google is checking this reply. It shows soon.' end where id = m.id and state not in ('queued', 'sending');
      update public.social_inbox_threads set answered_at = greatest(answered_at, (r->>'at')::timestamptz), last_at = greatest(last_at, least((r->>'at')::timestamptz, now())),
        waiting_since = case when r->>'state' = 'REJECTED' then coalesce(waiting_since, now()) when (r->>'at')::timestamptz >= last_in_at then null else waiting_since end where id = t.id;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    elsif m.id is not null and m.state = 'sent' and m.at < now() - interval '10 minutes' then
      update public.social_inbox_messages set removed_at = now(), external_id = null where id = m.id; update public.social_inbox_threads set answered_at = null, waiting_since = coalesce(waiting_since, now()), updated_at = now() where id = t.id; end if;
  end loop;
  if (p->>'complete')::boolean then
    for t in select * from public.social_inbox_threads h where h.account_id = a.id and h.kind = 'review' and h.erased_at is null and h.last_words <> '(Deleted)' and not exists (select 1 from jsonb_array_elements(p->'rows') q where q->>'id' = h.external_id) loop
      update public.social_inbox_messages set words = '', removed_at = now() where thread_id = t.id; update public.social_inbox_threads set last_words = '(Deleted)', stars = null, waiting_since = null, updated_at = now() where id = t.id; end loop; end if;
  return n; end $$;

-- Taking our own answer away: checked here, done by social-inbox, then written down.
create or replace function public.social_review_unreply(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_inbox_threads := skyline_private.social_thread_mine(p_id); begin
  if t.kind <> 'review' or not exists (select 1 from public.social_inbox_messages m where m.thread_id = t.id and m.external_id = t.external_id || '/reply') then raise exception 'There is no reply to delete.' using errcode = '22023'; end if;
  if skyline_private.social_account_json(t.account_id) is null then raise exception 'This account is not connected.' using errcode = '42501'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce((select enabled from public.comms_testing_mode limit 1), true) then raise exception 'Testing mode is on. Nothing was sent.' using errcode = '22023'; end if;
  perform skyline_private.social_log('reply_deleted', t.id::text); return true; end $$;
create or replace function public.social_review_place(p_id uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('review', t.external_id, 'account', skyline_private.social_account_json(t.account_id)) from public.social_inbox_threads t where t.id = p_id and t.kind = 'review' $$;
create or replace function public.social_review_unreplied(p_id uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.social_inbox_messages m set removed_at = now(), external_id = null from public.social_inbox_threads t where t.id = p_id and m.thread_id = t.id and m.external_id = t.external_id || '/reply';
  update public.social_inbox_threads set answered_at = null, waiting_since = now(), updated_at = now() where id = p_id and kind = 'review'; end $$;

-- Ask for a review: off until an Admin turns it on. The day after a Certificate or Statement is issued, once for each student, good result or bad.
create or replace function public.social_review_asking() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('approver');
  return (select jsonb_build_object('on', coalesce(s.ask_reviews, false), 'link', a.link, 'stars', a.stars, 'reviews', a.reviews, 'connected', a.id is not null, 'testing', coalesce((select enabled from public.comms_testing_mode limit 1), true),
    'asked', (select count(*) from public.social_review_asks k where k.tenant_id is not distinct from public.tenant_current() and k.outcome = 'sent'), 'text', skyline_private.social_review_text('Sam', 'the course', '{link}', '{stop}'))
    from (select 1) one left join public.social_settings s on s.tenant_id is not distinct from public.tenant_current() left join public.social_accounts a on a.platform = 'google' and a.in_use and a.state = 'connected' and a.tenant_id is not distinct from public.tenant_current()); end $$;
create or replace function skyline_private.social_review_text(p_first text, p_course text, p_link text, p_stop text) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select format(E'Hi %s,\n\nYou have finished %s with %s. How was it for you?\n\nPlease tell others in a Google review, good or bad. It is your choice, and it changes nothing for you:\n%s\n\nWe send this once. If you do not want emails like this: %s\n\nKind regards,\n%s', p_first, p_course, n, p_link, p_stop, n)
    from (select coalesce((select nullif(btrim(g.name), '') from public.cms_settings g where g.tenant_id is not distinct from public.tenant_current() order by g.updated_at desc nulls last limit 1), 'Skyline Institute of Technology') n) x $$;
create or replace function public.social_review_asking_set(p_on boolean) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('admin');
  if p_on and not exists (select 1 from public.social_accounts a where a.platform = 'google' and a.in_use and a.state = 'connected' and a.link ~ '^https://' and a.tenant_id is not distinct from public.tenant_current()) then raise exception 'Connect Google Business first.' using errcode = '22023'; end if;
  update public.social_settings set ask_reviews = coalesce(p_on, false), ask_reviews_since = case when p_on then now() end, updated_at = now() where tenant_id is not distinct from public.tenant_current() and ask_reviews is distinct from coalesce(p_on, false);
  if found then perform skyline_private.social_log(case when p_on then 'review_asking_on' else 'review_asking_off' end, ''); end if; return public.social_review_asking(); end $$;
create or replace function skyline_private.social_reviews_tick() returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_ask uuid; v_code text; v_mail uuid; v_url text; v_key text; v_email text; v_hash text; n integer := 0; begin
  -- testing mode sends nothing and uses nobody up
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if not coalesce((select enabled from public.comms_testing_mode limit 1), true) then
    for r in select distinct on (c.student_id) c.id, c.student_id, c.course_name, a.link, a.tenant_id, s.email, coalesce(nullif(btrim(s.details->>'given_name'), ''), nullif(split_part(btrim(coalesce(s.full_name, '')), ' ', 1), ''), 'there') first_name
      from public.course_completions c join public.enrollment_students s on s.id = c.student_id join public.cms_courses o on o.id = c.course_id join public.social_settings q on q.enabled and q.ask_reviews and q.tenant_id is not distinct from o.tenant_id
      join public.social_accounts a on a.platform = 'google' and a.in_use and a.state = 'connected' and a.link ~ '^https://' and a.tenant_id is not distinct from q.tenant_id
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      where c.revoked_at is null and not c.is_test and c.issued_at >= q.ask_reviews_since and c.issued_at between now() - interval '14 days' and now() - interval '1 day' and not exists (select 1 from public.social_review_asks k where k.student_id = c.student_id)
      order by c.student_id, c.issued_at limit 100 loop
      v_email := lower(nullif(btrim(coalesce(r.email, '')), '')); v_hash := case when v_email is not null then skyline_private.social_hash(v_email) end;
      insert into public.social_review_asks(tenant_id, student_id, completion_id, contact_hash, outcome) values (r.tenant_id, r.student_id, r.id, v_hash, case when v_email is null or v_email !~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' then 'no_email'
        when exists (select 1 from public.social_stops x where x.contact_hash = v_hash and x.tenant_id is not distinct from r.tenant_id) then 'stopped' else 'sent' end) on conflict (student_id) do nothing returning id, stop_code into v_ask, v_code;
      continue when not found or not exists (select 1 from public.social_review_asks k where k.id = v_ask and k.outcome = 'sent');
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      insert into public.notification_deliveries(recipient_email, event, template_source, subject, body) values (v_email, 'ops_social_review', 'default', 'How was your course?', skyline_private.social_review_text(r.first_name, r.course_name, r.link, public.support_site_origin() || '/stop/' || v_code)) returning id into v_mail;
      update public.social_review_asks set delivery_id = v_mail where id = v_ask; n := n + 1; end loop; end if;
  if exists (select 1 from public.social_accounts a where skyline_private.social_reviews_due(a)) and exists (select 1 from cron.job where jobname = 'system-tick' and active) then
    begin
      select regexp_replace(decrypted_secret, '/staff-admin$', '/social-inbox') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url';
      select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key';
      if v_key is not null and v_url ~ '/social-inbox$' then perform net.http_post(url => public.function_region_pin(v_url), headers => jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'), body => '{"action":"reviews"}'::jsonb, timeout_milliseconds => 90000); end if;
    exception when others then null; end; end if;
  return format('asked for a review %s', n); end $$;

-- Small additions to what is there. Each stops the migration if the text it changes is not there once.
do $p$ declare r record; d text; begin
  for r in select * from (values
    ('public.social_tick()', 'skyline_private.social_reviews_tick', 'v_leads := skyline_private.social_leads_tick() || '', '' || skyline_private.social_inbox_tick();', 'v_leads := skyline_private.social_leads_tick() || '', '' || skyline_private.social_inbox_tick() || '', '' || skyline_private.social_reviews_tick();'),
    ('skyline_private.social_inbox_no(public.social_inbox_threads)', 'This review was deleted', 'when t.kind = ''review'' then ''Google Business is not connected yet.''', 'when t.kind = ''review'' and t.stars is null then ''This review was deleted.'''),
    ('skyline_private.social_thread_forget(uuid)', 'md5(external_id)', 'external_id = ''removed-'' || id', 'external_id = ''removed-'' || case when kind = ''review'' then md5(external_id) else id::text end'),
    ('public.social_stop(text)', 'social_review_asks', 'return true;', 'insert into public.social_stops(tenant_id, contact_hash) select k.tenant_id, k.contact_hash from public.social_review_asks k where k.stop_code = p_code and p_code ~ ''^[0-9a-f]{32}$'' and k.contact_hash is not null on conflict do nothing; update public.social_review_asks set stopped_at = coalesce(stopped_at, now()) where stop_code = p_code and p_code ~ ''^[0-9a-f]{32}$''; return true;'),
    ('public.social_accounts_found(uuid,jsonb)', 'link', 'update public.social_accounts a set in_use = true', 'update public.social_accounts a set link = coalesce(r->>''link'', a.link) where a.platform = r->>''platform'' and a.external_id = r->>''id'' and a.tenant_id is not distinct from c.tenant_id; update public.social_accounts a set in_use = true'),
    ('skyline_private.social_problems(public.social_posts)', 'not a video', 'if p in (''tiktok'', ''youtube'') and', 'if p = ''google'' and m.kind = ''video'' then v := v || ''Google Business takes a picture, not a video.''::text; end if; if p in (''tiktok'', ''youtube'') and')) x(f, done, a, b) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if position(r.done in d) = 0 then
      if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '% changed: add part 11 by hand', r.f; end if;
      execute replace(d, r.a, r.b); end if; end loop; end $p$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and p.proname like 'social\_review%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'skyline_private' then null;
    elsif f.proname in ('social_review_unreply', 'social_review_asking', 'social_review_asking_set') then execute format('grant execute on function %s to authenticated', f.s);
    else execute format('grant execute on function %s to service_role', f.s); end if; end loop; end $g$;
