-- SOCIAL part 7 (owner 2026-12-23): Campaigns. A few questions make a plan; its posts land in the Planner as drafts and each one still needs an
-- approval. Pause holds the posts that wait, Stop cancels them. "Bring back old enquiries" gives the follow-up person ten calls a working day, only
-- to people who said yes to contact. The audience comes from a fixed list: never nationality, race, religion or visa status. Ads come later.
-- rules-register: SOCIAL

alter table public.social_posts add column if not exists campaign_id uuid references public.social_campaigns(id) on delete set null;
alter table public.social_leads add column if not exists again_campaign_id uuid references public.social_campaigns(id) on delete set null;
comment on column public.social_leads.again_campaign_id is 'SOCIAL: the latest campaign that brought this person back; campaign_id keeps the first one.';
create index if not exists social_posts_campaign_idx on public.social_posts(campaign_id) where campaign_id is not null;
create index if not exists social_leads_campaign_idx on public.social_leads(campaign_id) where campaign_id is not null;

-- Old enquiries that may be contacted again: they said yes, nobody has spoken with them for 30 days, and they are not enrolling.
create or replace function skyline_private.social_old_leads(p_course text) returns setof public.social_leads language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select l.* from public.social_leads l where l.tenant_id is not distinct from public.tenant_current() and l.erased_at is null and l.stage in ('new', 'called', 'interested', 'lost') and l.last_contact_at < now() - interval '30 days'
    and (l.course_id is null or l.course_id = p_course) and skyline_private.social_can_contact(l) order by l.last_contact_at desc, l.id $$;
create or replace function public.social_campaign_people(p_course text) returns integer language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform skyline_private.social_need('approver'); return (select count(*) from skyline_private.social_old_leads(p_course)); end $$;

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function skyline_private.social_campaign_json(c public.social_campaigns, p_full boolean default false) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select jsonb_build_object('id', c.id, 'kind', c.kind, 'name', c.name, 'status', c.status, 'startsOn', c.starts_on, 'endsOn', c.ends_on, 'course', (select x.code || ' ' || x.name from public.cms_courses x where x.id = c.course_id),
    'owner', (select u.name from public.cms_users u where u.id = c.owner_id), 'by', c.created_by_name, 'link', 'https://' || public.main_site_host() || '/enquire/' || c.code,
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    'posts', (select count(*) from public.social_posts x where x.campaign_id = c.id and x.status <> 'cancelled'), 'sent', (select count(*) from public.social_posts x where x.campaign_id = c.id and x.status = 'posted'),
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    'toApprove', (select count(*) from public.social_posts x where x.campaign_id = c.id and x.status in ('draft', 'waiting')),
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    'leads', (select count(*) from public.social_leads l where c.id in (l.campaign_id, l.again_campaign_id)), 'enrolled', (select count(*) from public.social_leads l where c.id in (l.campaign_id, l.again_campaign_id) and l.stage = 'enrolled'),
    'clicks', (select count(*) from public.social_link_clicks k join public.social_post_targets t on t.id = k.target_id join public.social_posts x on x.id = t.post_id where x.campaign_id = c.id))
    || case when p_full then jsonb_build_object('answers', c.answers, 'plan', coalesce((select jsonb_agg(skyline_private.social_post_json(x) order by x.go_at nulls last, x.created_at) from public.social_posts x where x.campaign_id = c.id), '[]'::jsonb)) else '{}'::jsonb end $$;
create or replace function skyline_private.social_campaign_mine(p_id uuid) returns public.social_campaigns language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.social_campaigns; begin
  perform skyline_private.social_need('approver');
  select * into c from public.social_campaigns where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if c.id is null then raise exception 'This campaign is not here any more.' using errcode = 'P0002'; end if; return c; end $$;
create or replace function public.social_campaigns_list() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.social_need('approver');
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  return coalesce((select jsonb_agg(skyline_private.social_campaign_json(c) order by (c.status = 'stopped'), c.created_at desc) from public.social_campaigns c where c.tenant_id is not distinct from public.tenant_current()), '[]'); end $$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_campaign_get(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ begin return skyline_private.social_campaign_json(skyline_private.social_campaign_mine(p_id), true); end $$;

-- Makes the campaign and all its drafts at once. The id comes from the screen: a second tap answers the same campaign and makes nothing new.
create or replace function public.social_campaign_make(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.social_campaigns; a jsonb := coalesce(p->'answers', '{}'); v_kind text := p->>'kind'; v_course text := nullif(p->>'courseId', ''); v_from date := (p->>'startsOn')::date; v_to date := (p->>'endsOn')::date; v_owner text := nullif(p->>'ownerId', '');
  v_today date := (now() at time zone 'Australia/Melbourne')::date; q jsonb; v_id uuid; v_at timestamptz; v_who text := skyline_private.social_me(); v_people integer; begin
  perform skyline_private.social_need('approver');
  if (p->>'id') is null then raise exception 'Try again.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('social_campaign' || (p->>'id'), 0));
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if exists (select 1 from public.social_campaigns where id = (p->>'id')::uuid) then return skyline_private.social_campaign_json(skyline_private.social_campaign_mine((p->>'id')::uuid), true); end if;
  if coalesce(v_kind, '') not in ('intake', 'open_day', 'bring_back', 'next_course', 'stories', 'news') then raise exception 'Choose what the campaign is for.' using errcode = '22023'; end if;
  if v_kind in ('intake', 'bring_back', 'next_course', 'stories') and v_course is null then raise exception 'Choose the course.' using errcode = '22023'; end if;
  if v_course is not null and not skyline_private.social_course_open(v_course) then raise exception 'This course cannot be promoted now. It must be published, on our scope and not paused.' using errcode = '22023'; end if;
  if v_course is not null and skyline_private.social_course_line(v_course) is null then raise exception 'This course has no CRICOS code yet, so it cannot be promoted.' using errcode = '22023'; end if;
  if v_kind = 'intake' and not exists (select 1 from jsonb_array_elements(coalesce(to_jsonb(public.course_join_options(v_course)), '[]')) i where not coalesce((i->>'fallback')::boolean, false) and coalesce(i->>'joinDate', i->>'startDate') = a->>'startDate' and (a->>'startDate')::date >= v_today) then
    raise exception 'Choose a real start date of this course.' using errcode = '22023'; end if;
  if nullif(a->>'audience', '') is not null and a->>'audience' not in ('anyone', 'school', 'career', 'trade') then raise exception 'Choose who it is for from the list.' using errcode = '22023'; end if;
  if v_kind = 'open_day' and ((a->>'date') is null or (a->>'date')::date < v_today or btrim(coalesce(a->>'place', '')) = '') then raise exception 'Say when and where the open day is.' using errcode = '22023'; end if;
  if v_kind = 'stories' and not exists (select 1 from public.social_permissions r where r.id::text in (select jsonb_array_elements_text(coalesce(a->'permissionIds', '[]'))) and r.taken_back_at is null and r.tenant_id is not distinct from public.tenant_current()) then
    raise exception 'Choose the written permission of the student first.' using errcode = '22023'; end if;
  if v_from is null or v_to is null or v_from < v_today or v_to < v_from or v_to > v_from + 120 then raise exception 'Choose a start day from today, and an end within four months.' using errcode = '22023'; end if;
  if not exists (select 1 from jsonb_array_elements(public.social_lead_options()->'staff') s where s->>'id' = v_owner) then raise exception 'Choose who follows up.' using errcode = '22023'; end if;
  if jsonb_array_length(coalesce(p->'posts', '[]')) not between 1 and 60 then raise exception 'A campaign has 1 to 60 posts.' using errcode = '22023'; end if;
  insert into public.social_campaigns(id, tenant_id, kind, name, course_id, answers, starts_on, ends_on, owner_id, created_by, created_by_name)
  values ((p->>'id')::uuid, public.tenant_current(), v_kind, coalesce(nullif(left(btrim(coalesce(p->>'name', '')), 120), ''), 'Campaign'), v_course, a, v_from, v_to, v_owner, auth.uid(), v_who) returning * into c;
  for q in select * from jsonb_array_elements(p->'posts') loop
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if (q->>'day')::date not between v_from and v_to then raise exception 'A post is outside the days of the campaign.' using errcode = '22023'; end if;
    v_at := skyline_private.social_when((q->>'day')::date, (q->>'time')::time);
    if v_at <= now() then raise exception 'Choose a time that is still to come.' using errcode = '22023'; end if;
    v_id := (public.social_post_save((q - 'id' - 'version' - 'courseId' - 'linkUrl') || jsonb_build_object('courseId', v_course, 'linkUrl', case when (q->>'enquire')::boolean then 'https://' || public.main_site_host() || '/enquire/' || c.code end))->>'id')::uuid;
    update public.social_posts set campaign_id = c.id, go_at = v_at where id = v_id; end loop;
  if v_kind = 'bring_back' then
    -- ten calls a working day, from the first day, for as long as the campaign runs
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    with days as (select d::date d, row_number() over (order by d) n from generate_series(v_from, v_to, interval '1 day') d where extract(isodow from d) < 6),
      who as (select l.id, row_number() over () n from skyline_private.social_old_leads(v_course) l),
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      put as (update public.social_leads l set again_campaign_id = c.id, owner_id = c.owner_id, call_on = days.d, stage = case when l.stage = 'lost' then 'new' else l.stage end, lost_reason = null, updated_at = now()
        -- rule-policy: technical social SOCIAL: fixed; no configurable value.
        from who join days on days.n = (who.n - 1) / 10 + 1 where l.id = who.id returning l.id)
    select count(skyline_private.social_lead_note(put.id, 'brought_back', c.name, v_who)) into v_people from put; end if;
  perform skyline_private.social_log('campaign_made', c.id::text, jsonb_build_object('kind', v_kind, 'posts', jsonb_array_length(p->'posts'), 'calls', coalesce(v_people, 0)));
  return skyline_private.social_campaign_json(c, true); end $$;

create or replace function public.social_campaign_step(p_id uuid, p_step text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
declare c public.social_campaigns := skyline_private.social_campaign_mine(p_id); v_new text := case p_step when 'pause' then 'paused' when 'resume' then 'active' when 'stop' then 'stopped' end; begin
  if v_new is null then raise exception 'Unknown step.' using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if c.status = v_new then return skyline_private.social_campaign_json(c, true); end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if c.status = 'stopped' then raise exception 'This campaign was stopped. Make a new one.' using errcode = '22023'; end if;
  update public.social_campaigns set status = v_new, updated_at = now() where id = c.id returning * into c;
  if v_new = 'stopped' then
    -- a post that is going out right now, or is partly out, is left alone
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    with x as (update public.social_posts p set status = 'cancelled', updated_at = now() where p.campaign_id = c.id and p.status in ('draft', 'waiting', 'scheduled', 'failed')
      and not exists (select 1 from public.social_post_targets t where t.post_id = p.id and t.state in ('preparing', 'posting', 'posted', 'unknown')) returning p.id)
    update public.social_post_targets t set state = 'cancelled', updated_at = now() from x where t.post_id = x.id; end if;
  perform skyline_private.social_log('campaign_' || p_step, c.id::text); return skyline_private.social_campaign_json(c, true); end $$;

-- A post of a paused or stopped campaign does not go out.
create or replace function skyline_private.social_held(p_campaign uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select case c.status when 'paused' then 'The campaign is paused.' when 'stopped' then 'The campaign was stopped.' end from public.social_campaigns c where c.id = p_campaign $$;
do $p$ declare r record; d text; begin
  for r in select * from (values
    ('skyline_private.social_post_json(public.social_posts, boolean)', '''note'', x.note,', '''note'', x.note, ''campaign'', (select g.name from public.social_campaigns g where g.id = x.campaign_id),'),
    ('skyline_private.social_problems(public.social_posts)', 'if btrim(x.body) = '''' then', 'if skyline_private.social_held(x.campaign_id) is not null then v := v || skyline_private.social_held(x.campaign_id); end if; if btrim(x.body) = '''' then'),
    ('public.social_work_claim(integer)', 'p.go_at <= now() and q.state in', 'p.go_at <= now() and skyline_private.social_held(p.campaign_id) is null and q.state in'),
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    ('public.social_tick()', 'v_lost := 0;', 'update public.social_posts x set status = ''draft'', note = ''The campaign was paused, so it did not go out.'', approved_version = null, approved_by = null, approved_at = null, updated_at = now() where x.status = ''scheduled'' and x.go_at <= now() and skyline_private.social_held(x.campaign_id) is not null and not exists (select 1 from public.social_post_targets t where t.post_id = x.id and t.state in (''preparing'', ''posting'', ''posted'', ''unknown'')); v_lost := 0;'),
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    ('skyline_private.social_lead_put(uuid, text, text, text, jsonb, text)', 'course_id = coalesce(v_course, x.course_id), stage', 'course_id = coalesce(v_course, x.course_id), again_campaign_id = coalesce(c.id, x.again_campaign_id), stage'),
    ('public.social_inbox_step(uuid, text, uuid)', 'perform skyline_private.social_lead_note(l.id, ''inbox''', 'update public.social_leads b set post_id = coalesce(b.post_id, x.id), campaign_id = coalesce(b.campaign_id, x.campaign_id) from public.social_posts x where b.id = l.id and x.id = t.post_id; perform skyline_private.social_lead_note(l.id, ''inbox''')) x(f, a, b) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if d !~ 'campaign_id' or (r.f ~ 'lead_put' and d !~ 'again_campaign_id') then
      if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception '% changed: add Campaigns by hand', r.f; end if;
      execute replace(d, r.a, r.b); end if; end loop; end $p$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and (p.proname like 'social\_campaign%' or p.proname in ('social_old_leads', 'social_held')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'public' then execute format('grant execute on function %s to authenticated', f.s); end if; end loop; end $g$;
