-- SOCIAL part 9 (owner 2026-12-23): Results. Posts, leads, called, enrolled, leads of each platform, best posts, active times and reply time are counted
-- from our own records. Likes, comments, shares and views are read from the platform once a day by social-insights, for 90 days after a post.
-- rules-register: SOCIAL

alter table public.social_post_targets add column if not exists likes integer, add column if not exists comments integer, add column if not exists shares integer, add column if not exists views bigint, add column if not exists numbers_at timestamptz;
comment on column public.social_post_targets.numbers_at is 'SOCIAL: when the platform was last asked for the numbers of this post.';

-- Which posts to ask about. Taking one stamps it, so it is asked once a day also when the platform does not answer.
create or replace function skyline_private.social_insights_due(t public.social_post_targets) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select t.state = 'posted' and t.external_id is not null and t.platform in ('facebook', 'instagram') and t.posted_at > now() - interval '90 days' and coalesce(t.numbers_at, '-infinity') < now() - interval '23 hours'
    and exists (select 1 from public.social_accounts a where a.id = t.account_id and a.in_use and a.state = 'connected') and exists (select 1 from public.social_settings s where s.enabled and s.tenant_id is not distinct from t.tenant_id) $$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_insights_claim(p_limit integer default 40) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; begin
  with q as (select t.id from public.social_post_targets t where skyline_private.social_insights_due(t) order by t.numbers_at nulls first, t.posted_at desc limit least(greatest(p_limit, 1), 100) for update skip locked),
    u as (update public.social_post_targets t set numbers_at = now() from q where t.id = q.id returning t.*)
  select jsonb_agg(jsonb_build_object('target', u.id, 'platform', u.platform, 'id', u.external_id, 'account', skyline_private.social_account_json(u.account_id))) into v from u;
  return coalesce(v, '[]'::jsonb); end $$;
create or replace function public.social_insights_save(p_target uuid, p_likes integer, p_comments integer, p_shares integer, p_views bigint) returns void language sql security definer set search_path = public, pg_temp as $$
  update public.social_post_targets set likes = coalesce(p_likes, likes), comments = coalesce(p_comments, comments), shares = coalesce(p_shares, shares), views = coalesce(p_views, views) where id = p_target $$;

create or replace function skyline_private.social_insights_tick() returns void language plpgsql security definer set search_path = '' as $$
declare v_url text; v_key text; begin
  if not exists (select 1 from public.social_post_targets t where skyline_private.social_insights_due(t)) or not exists (select 1 from cron.job where jobname = 'system-tick' and active) then return; end if;
  select regexp_replace(decrypted_secret, '/staff-admin$', '/social-insights') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key';
  if v_key is null or v_url is null or v_url !~ '/social-insights$' then return; end if;
  perform net.http_post(url => public.function_region_pin(v_url), headers => jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'), body => '{"action":"run"}'::jsonb, timeout_milliseconds => 90000);
exception when others then null; end $$;
do $p$ declare d text := pg_get_functiondef('public.social_tick()'::regprocedure); a text := 'if v_due then perform skyline_private.social_dispatch(); end if;'; begin
  if d !~ 'social_insights_tick' then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'social_tick changed: add Results by hand'; end if;
    execute replace(d, a, a || ' perform skyline_private.social_insights_tick();'); end if; end $p$;

-- Everything on the Results screen, for this month or the last three months (Melbourne days). Called and enrolled are of the leads that came in this time.
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_results(p_period text default 'month') returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_t uuid := public.tenant_current(); v_today date := (now() at time zone 'Australia/Melbourne')::date; v_from date; a timestamptz; begin
  perform skyline_private.social_need('approver');
  v_from := case p_period when 'month' then date_trunc('month', v_today)::date when 'quarter' then (v_today - interval '3 months')::date end;
  if v_from is null then raise exception 'Choose this month or the last 3 months.' using errcode = '22023'; end if; a := v_from::timestamp at time zone 'Australia/Melbourne';
  return (with t as (select q.*, x.title, x.body from public.social_post_targets q join public.social_posts x on x.id = q.post_id where q.tenant_id is not distinct from v_t and q.state = 'posted' and q.posted_at >= a),
    l as (select * from public.social_leads where tenant_id is not distinct from v_t and created_at >= a),
    k as (select c.at, q.platform, q.post_id from public.social_link_clicks c join public.social_post_targets q on q.id = c.target_id where c.tenant_id is not distinct from v_t and c.at >= a),
    m as (select i.* from public.social_inbox_messages i where i.tenant_id is not distinct from v_t),
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    r as (select extract(epoch from o.at - (select min(i.at) from m i where i.thread_id = o.thread_id and i.way = 'in' and i.at <= o.at and i.at > coalesce((select max(b.at) from m b where b.thread_id = o.thread_id and b.way = 'out' and b.state in ('sent', 'received') and b.at < o.at), '-infinity'))) / 60 mins
      from m o where o.way = 'out' and o.state in ('sent', 'received') and o.at >= a),
    e as (select at from k union all select at from m where way = 'in' and at >= a union all select created_at from l where platform not in ('phone', 'visit', 'event', 'other')),
    p as (select platform from t union select platform from k union select platform from l),
    b as (select t.post_id, min(t.title) title, min(t.body) body, min(t.posted_at) at, array_agg(distinct t.platform order by t.platform) places, sum(t.likes) likes, sum(t.comments) comments, sum(t.shares) shares, sum(t.views) views,
        (select count(*) from l where l.post_id = t.post_id) leads, (select count(*) from k where k.post_id = t.post_id) clicks from t group by t.post_id)
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    select jsonb_build_object('from', v_from, 'to', v_today, 'posts', (select count(distinct post_id) from t), 'leads', (select count(*) from l), 'called', (select count(*) from l where called_at is not null), 'enrolled', (select count(*) from l where stage = 'enrolled'), 'clicks', (select count(*) from k),
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      'platforms', coalesce((select jsonb_agg(jsonb_build_object('platform', p.platform, 'posts', (select count(*) from t where t.platform = p.platform), 'clicks', (select count(*) from k where k.platform = p.platform), 'leads', (select count(*) from l where l.platform = p.platform), 'enrolled', (select count(*) from l where l.platform = p.platform and l.stage = 'enrolled'))
        order by (select count(*) from l where l.platform = p.platform) desc, p.platform) from p), '[]'::jsonb),
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      'best', coalesce((select jsonb_agg(to_jsonb(z)) from (select post_id id, coalesce(nullif(title, ''), left(body, 60)) title, at, places, leads, clicks, likes, comments, shares, views from b order by leads desc, clicks desc, coalesce(likes, 0) + coalesce(comments, 0) + coalesce(shares, 0) desc, at desc limit 5) z), '[]'::jsonb),
      'times', coalesce((select jsonb_agg(jsonb_build_object('weekday', w, 'hour', h, 'n', n)) from (select extract(isodow from at at time zone 'Australia/Melbourne')::int w, (extract(hour from at at time zone 'Australia/Melbourne')::int / 3) * 3 h, count(*) n from e group by 1, 2) z), '[]'::jsonb),
      'replies', (select count(*) from r where mins is not null), 'replyMinutes', (select round(percentile_cont(0.5) within group (order by mins)) from r where mins is not null),
      'reviews', (select count(*) from public.social_inbox_threads h where h.tenant_id is not distinct from v_t and h.kind = 'review' and h.stars is not null and h.created_at >= a), 'stars', (select round(avg(h.stars)::numeric, 1) from public.social_inbox_threads h where h.tenant_id is not distinct from v_t and h.kind = 'review' and h.stars is not null and h.created_at >= a))); end $$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and (p.proname like 'social\_insights%' or p.proname = 'social_results') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.proname = 'social_results' then execute format('grant execute on function %s to authenticated', f.s); elsif f.nspname = 'public' then execute format('grant execute on function %s to service_role', f.s); end if; end loop; end $g$;
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['social-insights']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
