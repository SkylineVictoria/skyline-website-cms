-- SOCIAL part 10 (owner 2026-12-23): AI writes words only. The database decides who may ask, how often, and what may be sent: names of students and
-- enquirers, emails and phone numbers are taken out first. Every AI text is checked here before anybody sees it. And a link for one trainer to check one car tip.
-- rules-register: SOCIAL

create or replace function skyline_private.social_ai_clean(p text, p_also text default null) returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v text := coalesce(p, ''); r record; v_own text; begin
  v := regexp_replace(v, '[^\s"@<>\\]+@[^\s"@<>\\]+\.[a-z]{2,}', '[email]', 'gi');
  select regexp_replace(coalesce(s.phone, ''), '\D', '', 'g') into v_own from public.cms_settings s where s.tenant_id is not distinct from public.tenant_current() order by s.updated_at desc nulls last limit 1;
  for r in select distinct m[1] w from regexp_matches(v, '(\+?\(?\d[\d ()-]{6,}\d)', 'g') m loop
    if length(regexp_replace(r.w, '\D', '', 'g')) between 8 and 15 and right(regexp_replace(r.w, '\D', '', 'g'), 8) <> right(coalesce(v_own, ''), 8) then v := replace(v, r.w, '[phone]'); end if; end loop;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for r in select distinct btrim(n) w from (select a.student_name n from public.enrollment_applications a union select l.name from public.social_leads l where l.erased_at is null union select q.person_name from public.social_permissions q) x where btrim(n) ~ '\S+\s+\S+' and strpos(lower(v), lower(btrim(n))) > 0
    order by 1 desc loop v := regexp_replace(v, regexp_replace(r.w, '([^[:alnum:] ])', '\\\1', 'g'), '[name]', 'gi'); end loop;
  if length(btrim(coalesce(p_also, ''))) >= 3 then v := regexp_replace(v, regexp_replace(btrim(p_also), '([^[:alnum:] ])', '\\\1', 'g'), '[name]', 'gi'); end if;
  return v; end $$;

-- The facts Ask me may use: our open courses with their real coming start dates.
create or replace function public.social_ask_options() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('writer');
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  return jsonb_build_object('courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'starts', coalesce((select jsonb_agg(d order by d) from (select distinct i.start_date d from public.course_intakes i where i.course_id = c.id and i.is_active and i.archived_at is null and not coalesce(i.ongoing, false) and i.start_date > (now() at time zone 'Australia/Melbourne')::date order by 1 limit 6) q), '[]'::jsonb)) order by c.name)
    from public.cms_courses c where skyline_private.social_course_open(c.id) and skyline_private.social_course_line(c.id) is not null), '[]'::jsonb)); end $$;

-- One use of the AI. Answers only what may be sent. At most 100 a day for one person.
create or replace function public.social_ai_start(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare b public.social_brand; t public.social_inbox_threads; v_uses integer; v jsonb := '{}'; v_said text; begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if p->>'thread' is not null then t := skyline_private.social_thread_mine((p->>'thread')::uuid); else perform skyline_private.social_need('writer'); end if;
  if length(p::text) > 12000 then raise exception 'That is too long.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('social_ai' || auth.uid()::text, 0));
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select count(*) into v_uses from public.social_audit where action = 'ai' and actor = auth.uid() and at > now() - interval '24 hours';
  if v_uses >= 100 then raise exception 'AI has written for you 100 times today. Write it yourself, or try again tomorrow.' using errcode = '54000'; end if;
  perform skyline_private.social_log('ai', t.id::text, jsonb_build_object('for', p->>'action'));
  select * into b from public.social_brand where tenant_id is not distinct from public.tenant_current();
  if t.id is not null then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    select string_agg(case m.way when 'in' then 'Them: ' else 'Us: ' end || m.words, E'\n' order by m.at) into v_said from (select * from public.social_inbox_messages m where m.thread_id = t.id and m.removed_at is null order by m.at desc limit 6) m;
    v := jsonb_build_object('kind', t.kind, 'stars', t.stars, 'visa', (skyline_private.social_thread_json(t, true)->>'visa')::boolean, 'said', skyline_private.social_ai_clean(v_said, t.person_name)); end if;
  return jsonb_build_object('words', skyline_private.social_ai_clean((p->'words')::text)::jsonb, 'brand', jsonb_build_object('voice', coalesce(b.voice, ''), 'tagline', coalesce(b.tagline, ''), 'avoid', to_jsonb(coalesce(b.avoid_words, '{}'))),
    'course', (select jsonb_build_object('name', c.name) from public.cms_courses c where c.id = p->>'courseId' and skyline_private.social_course_open(c.id)), 'talk', v, 'left', 99 - v_uses); end $$;

-- What is wrong with words the AI wrote; empty = nothing. The same rules as for our own posts and replies.
create or replace function public.social_ai_check(p_words text, p_thread uuid default null) returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare w text; b public.social_brand; k text; begin
  perform skyline_private.social_need('writer');
  if skyline_private.social_promise(p_words) then return 'It promised PR, a visa, a job or a result.'; end if;
  if skyline_private.social_visa_words(p_words) and not skyline_private.social_visa_safe(p_words) then return 'It spoke about visas.'; end if;
  select * into b from public.social_brand where tenant_id is not distinct from public.tenant_current();
  foreach w in array coalesce(b.avoid_words, '{}') loop if p_words ~* ('\m' || regexp_replace(w, '([^[:alnum:] ])', '\\\1', 'g') || '\M') then return format('It used "%s", which the brand kit says we never use.', w); end if; end loop;
  if p_thread is not null then select kind into k from public.social_inbox_threads where id = p_thread and tenant_id is not distinct from public.tenant_current(); if k is distinct from 'message' and skyline_private.social_says_student(p_words) then return 'It hinted that this person is a student.'; end if; end if;
  return null; end $$;

-- A link for one trainer to check one car tip. Only a hash of the link is kept; it works for 14 days, once.
create table if not exists public.social_tip_checks (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), post_id uuid not null references public.social_posts(id) on delete cascade,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  version integer not null, words text not null, big_words text not null default '', trainer text not null check (length(btrim(trainer)) between 2 and 80), token_hash text not null unique,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  answer text check (answer in ('right', 'change')), note text, answered_at timestamptz, closed_at timestamptz, expires_at timestamptz not null default now() + interval '14 days', asked_by_name text, created_at timestamptz not null default now(),
  check (answer is distinct from 'change' or btrim(coalesce(note, '')) <> ''));
comment on table public.social_tip_checks is 'SOCIAL: a trainer checked that a car tip is right. The words are kept as they were shown.';
create index if not exists social_tip_checks_post_idx on public.social_tip_checks(post_id);
alter table public.social_tip_checks enable row level security; revoke all on table public.social_tip_checks from public, anon, authenticated;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_tip_checks'::regclass);

create or replace function public.social_tip_state(p_post uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('writer');
  return (select jsonb_build_object('trainer', c.trainer, 'answer', c.answer, 'note', c.note, 'at', coalesce(c.answered_at, c.created_at), 'late', c.answer is null and c.expires_at < now(), 'changed', c.words <> x.body or c.big_words <> x.big_words)
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    from public.social_tip_checks c join public.social_posts x on x.id = c.post_id where c.post_id = p_post and c.closed_at is null and x.tenant_id is not distinct from public.tenant_current() order by c.created_at desc limit 1); end $$;
create or replace function public.social_tip_ask(p_post uuid, p_trainer text) returns text language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare x public.social_posts; v text := encode(gen_random_bytes(18), 'hex'); begin
  perform skyline_private.social_need('writer');
  select * into x from public.social_posts where id = p_post and tenant_id is not distinct from public.tenant_current() for update;
  if x.id is null then raise exception 'This post is not here any more.' using errcode = 'P0002'; end if;
  if length(btrim(coalesce(p_trainer, ''))) not between 2 and 80 then raise exception 'Write the name of the trainer.' using errcode = '22023'; end if;
  if btrim(x.body) = '' then raise exception 'Write the message.' using errcode = '22023'; end if;
  update public.social_tip_checks set closed_at = now() where post_id = x.id and closed_at is null;
  insert into public.social_tip_checks(tenant_id, post_id, version, words, big_words, trainer, token_hash, asked_by_name) values (x.tenant_id, x.id, x.version, x.body, x.big_words, btrim(p_trainer), encode(sha256(v::bytea), 'hex'), skyline_private.social_me());
  perform skyline_private.social_log('tip_asked', x.id::text, jsonb_build_object('trainer', btrim(p_trainer))); return v; end $$;
create or replace function skyline_private.social_tip_row(p_token text) returns public.social_tip_checks language sql stable security definer set search_path = public, pg_temp as $$
  select c from public.social_tip_checks c join public.social_settings s on s.enabled and s.tenant_id is not distinct from c.tenant_id where p_token ~ '^[0-9a-f]{36}$' and c.token_hash = encode(sha256(p_token::bytea), 'hex') and c.closed_at is null and c.expires_at > now() and c.tenant_id is not distinct from public.tenant_current() $$;
create or replace function public.social_tip_open(p_token text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.social_tip_checks := skyline_private.social_tip_row(p_token); begin
  if c.id is null then return null; end if; return jsonb_build_object('trainer', c.trainer, 'words', c.words, 'bigWords', c.big_words, 'answer', c.answer); end $$;
create or replace function public.social_tip_answer(p_token text, p_right boolean, p_note text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.social_tip_checks := skyline_private.social_tip_row(p_token); begin
  if c.id is null then raise exception 'This link does not work any more. Ask for a new one.' using errcode = 'P0002'; end if;
  if p_right is null then raise exception 'Choose an answer.' using errcode = '22023'; end if;
  if not p_right and btrim(coalesce(p_note, '')) = '' then raise exception 'Write what needs to change.' using errcode = '22023'; end if;
  update public.social_tip_checks set answer = case when p_right then 'right' else 'change' end, note = nullif(left(btrim(coalesce(p_note, '')), 1000), ''), answered_at = now() where id = c.id and answer is null;
  if found then insert into public.social_audit(tenant_id, action, subject, detail, actor_name) values (c.tenant_id, 'tip_checked', c.post_id::text, jsonb_build_object('right', p_right), c.trainer); end if; end $$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and (p.proname like 'social\_ai\_%' or p.proname like 'social\_tip\_%' or p.proname = 'social_ask_options') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.s); if f.proname in ('social_tip_open', 'social_tip_answer') then execute format('grant execute on function %s to anon', f.s); end if; end if; end loop; end $g$;
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['social-maker']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
