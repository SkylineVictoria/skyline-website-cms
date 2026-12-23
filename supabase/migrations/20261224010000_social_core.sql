-- SOCIAL part 1 (owner 2026-12-23: "Build the Social module"): the on / off switch, who may use it, the brand kit and the history.
-- Off by default: while it is off every Social function refuses and no screen shows it. An Admin does everything; an Approver does all except
-- connecting accounts; a Writer writes and sends for approval; nobody else has access. Every table is closed to the browser (RLS on, no
-- grants): the screens read and write only through the functions below, which check the role here. Additive only.
-- rules-register: SOCIAL

create table if not exists public.social_settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): the module is off until an Admin turns it on; no configurable value.
  enabled boolean not null default false,
  enabled_by uuid,
  enabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.social_settings is 'SOCIAL: the module''s on / off switch, one row per organisation.';
create unique index if not exists social_settings_tenant_uk on public.social_settings(tenant_id) nulls not distinct;

create table if not exists public.social_members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  user_id text not null references public.cms_users(id) on delete cascade,
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): the two team roles besides Admin; no configurable value.
  role text not null check (role in ('approver', 'writer')),
  added_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.social_members is 'SOCIAL: staff who may use Social (an Admin always may).';
create unique index if not exists social_members_user_uk on public.social_members(tenant_id, user_id) nulls not distinct;

create table if not exists public.social_brand (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id),
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  tagline text not null default '' check (length(tagline) <= 120),
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  voice text not null default '' check (length(voice) <= 600),
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  hashtags text[] not null default '{}' check (cardinality(hashtags) <= 15),
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  avoid_words text[] not null default '{}' check (cardinality(avoid_words) <= 60),
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): the four looks of a poster; no configurable value.
  look text not null default 'orange' check (look in ('orange', 'charcoal', 'white', 'teal')),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.social_brand is 'SOCIAL: tagline, voice, hashtags and usual look. The logo, name, RTO and CRICOS always come from Website Settings.';
create unique index if not exists social_brand_tenant_uk on public.social_brand(tenant_id) nulls not distinct;

create table if not exists public.social_audit (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id),
  action text not null,
  subject text,
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  detail jsonb not null default '{}'::jsonb,
  actor uuid,
  actor_name text,
  at timestamptz not null default now()
);
comment on table public.social_audit is 'SOCIAL: who did what, when. Never changed or deleted.';
create index if not exists social_audit_idx on public.social_audit(tenant_id, at desc);

do $t$
declare t text;
begin
  foreach t in array array['social_settings', 'social_members', 'social_brand', 'social_audit'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    perform public.admin_view_attach(format('public.%I', t)::regclass);
  end loop;
end $t$;

create or replace function skyline_private.social_append_only() returns trigger language plpgsql set search_path to '' as $$
begin raise exception 'The Social history cannot be changed or deleted.' using errcode = '42501'; end $$;
drop trigger if exists social_audit_append_only on public.social_audit;
create trigger social_audit_append_only before update or delete on public.social_audit for each row execute function skyline_private.social_append_only();

create or replace function skyline_private.social_is_on() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.enabled from public.social_settings s where s.tenant_id is not distinct from public.tenant_current()), false);
$$;
revoke all on function skyline_private.social_is_on() from public, anon, authenticated;

-- The signed-in person's part in Social: admin, approver, writer, or nothing. Does not look at the switch.
create or replace function skyline_private.social_person_role() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): an Admin does everything, others only through the team list, in their own organisation; no configurable value.
  select case when not public.tenant_scope(public.tenant_current()) then null
    when public.cms_is_admin() then 'admin'
    when public.cms_is_staff() then (select m.role from public.social_members m join public.cms_users u on u.id = m.user_id
      where u.auth_user_id = public.staff_mfa_uid() and m.tenant_id is not distinct from public.tenant_current()) end;
$$;
revoke all on function skyline_private.social_person_role() from public, anon, authenticated;

-- Every Social function starts here: refuses while the module is off, then for anyone below the role it needs. Answers the role.
create or replace function skyline_private.social_need(p_least text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v text := skyline_private.social_person_role();
begin
  if v is null then raise exception 'You do not have access to Social. Ask an Admin to add you to the team.' using errcode = '42501'; end if;
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): nothing works while the module is off; no configurable value.
  if not skyline_private.social_is_on() then raise exception 'Social is switched off.' using errcode = '42501'; end if;
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): who may do what; no configurable value.
  if array_position(array['writer', 'approver', 'admin'], v) < array_position(array['writer', 'approver', 'admin'], p_least) then
    raise exception '%', case p_least when 'admin' then 'Only an Admin can do this.' else 'Only an Admin or an Approver can do this.' end using errcode = '42501';
  end if;
  return v;
end $$;
revoke all on function skyline_private.social_need(text) from public, anon, authenticated;

-- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
create or replace function skyline_private.social_log(p_action text, p_subject text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.social_audit(tenant_id, action, subject, detail, actor, actor_name)
  values (public.tenant_current(), p_action, p_subject, coalesce(p_detail, '{}'::jsonb), auth.uid(), (select u.name from public.cms_users u where u.auth_user_id = auth.uid()));
$$;
revoke all on function skyline_private.social_log(text, text, jsonb) from public, anon, authenticated;

-- What the menu and the page ask first. Anyone without a part in Social gets nothing but "no".
create or replace function public.social_state() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.social_person_role(); v_on boolean := skyline_private.social_is_on();
begin
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): only an Admin learns that the module exists while it is off; no configurable value.
  return jsonb_build_object('on', v_on and v_role is not null, 'role', case when v_on or v_role = 'admin' then v_role end, 'canSwitch', coalesce(v_role = 'admin', false));
end $$;

create or replace function public.social_switch(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): only an Admin turns the module on or off; no configurable value.
  if skyline_private.social_person_role() is distinct from 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  if p_on is null then raise exception 'Choose on or off.' using errcode = '22023'; end if;
  if skyline_private.social_is_on() is distinct from p_on then
    insert into public.social_settings(tenant_id, enabled, enabled_by, enabled_at) values (public.tenant_current(), p_on, auth.uid(), now())
    on conflict (tenant_id) do update set enabled = excluded.enabled, enabled_by = excluded.enabled_by, enabled_at = excluded.enabled_at, updated_at = now();
    perform skyline_private.social_log(case when p_on then 'switched_on' else 'switched_off' end, 'Social');
  end if;
  return public.social_state();
end $$;

create or replace function public.social_team() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.social_need('admin');
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email,
      'role', case when u.role = 'Admin' then 'admin' else m.role end, 'fixed', u.role = 'Admin') order by (u.role = 'Admin') desc, m.role nulls last, lower(u.name))
    from public.cms_users u left join public.social_members m on m.user_id = u.id and m.tenant_id is not distinct from public.tenant_current()
    -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
    where u.status = 'Active'), '[]'::jsonb);
end $$;

create or replace function public.social_team_save(p_user text, p_role text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u public.cms_users; v_old text;
begin
  perform skyline_private.social_need('admin');
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  select * into u from public.cms_users where id = p_user and status = 'Active';
  if u.id is null then raise exception 'This staff account is not active.' using errcode = 'P0002'; end if;
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): an Admin always has every part, so none is stored; no configurable value.
  if u.role = 'Admin' then raise exception 'An Admin can already do everything in Social.' using errcode = '22023'; end if;
  if p_role is not null and p_role not in ('approver', 'writer') then raise exception 'Choose Approver or Writer.' using errcode = '22023'; end if;
  select m.role into v_old from public.social_members m where m.user_id = u.id and m.tenant_id is not distinct from public.tenant_current();
  if v_old is not distinct from p_role then return public.social_team(); end if;
  if p_role is null then delete from public.social_members where user_id = u.id and tenant_id is not distinct from public.tenant_current();
  else
    insert into public.social_members(tenant_id, user_id, role, added_by) values (public.tenant_current(), u.id, p_role, auth.uid())
    on conflict (tenant_id, user_id) do update set role = excluded.role, updated_at = now();
  end if;
  perform skyline_private.social_log('team_changed', u.name, jsonb_build_object('from', v_old, 'to', p_role));
  return public.social_team();
end $$;

create or replace function public.social_brand_get() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare b public.social_brand; s public.cms_settings;
begin
  perform skyline_private.social_need('writer');
  select * into b from public.social_brand where tenant_id is not distinct from public.tenant_current();
  select * into s from public.cms_settings where tenant_id is not distinct from public.tenant_current() order by updated_at desc nulls last limit 1;
  return jsonb_build_object('tagline', coalesce(b.tagline, ''), 'voice', coalesce(b.voice, ''), 'hashtags', to_jsonb(coalesce(b.hashtags, '{}')),
    'avoidWords', to_jsonb(coalesce(b.avoid_words, '{}')), 'look', coalesce(b.look, 'orange'),
    'name', coalesce(s.name, ''), 'logo', coalesce(s.logo, ''), 'rto', coalesce(s.rto, ''), 'cricos', coalesce(s.cricos, ''), 'website', coalesce(s.website, ''), 'phone', coalesce(s.phone, ''));
end $$;

create or replace function skyline_private.social_words(p jsonb, p_max integer, p_each integer) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(w order by n), '{}') from (
    select distinct on (lower(x.w)) x.w, x.n from (select left(btrim(e.v), p_each) as w, e.n from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) with ordinality e(v, n)) x
    where x.w <> '' order by lower(x.w), x.n) d where n <= p_max;
$$;
revoke all on function skyline_private.social_words(jsonb, integer, integer) from public, anon, authenticated;

create or replace function public.social_brand_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tags text[]; v_look text := coalesce(p->>'look', 'orange');
begin
  -- rule-policy: security social 2026-12-23 owner (SOCIAL): the brand kit is kept by an Admin or an Approver; no configurable value.
  perform skyline_private.social_need('approver');
  if v_look not in ('orange', 'charcoal', 'white', 'teal') then raise exception 'Choose one of the four looks.' using errcode = '22023'; end if;
  if length(coalesce(p->>'tagline', '')) > 120 then raise exception 'The tagline can have up to 120 letters.' using errcode = '22023'; end if;
  if length(coalesce(p->>'voice', '')) > 600 then raise exception 'How we sound can have up to 600 letters.' using errcode = '22023'; end if;
  -- rule-policy: technical social 2026-12-23 owner (SOCIAL): how a hashtag is written and how many are kept; no configurable value.
  v_tags := skyline_private.social_words((select jsonb_agg('#' || regexp_replace(t, '[^[:alnum:]_]', '', 'g')) from jsonb_array_elements_text(coalesce(p->'hashtags', '[]'::jsonb)) t
    where regexp_replace(t, '[^[:alnum:]_]', '', 'g') <> ''), 15, 60);
  insert into public.social_brand(tenant_id, tagline, voice, hashtags, avoid_words, look, updated_by)
  values (public.tenant_current(), btrim(coalesce(p->>'tagline', '')), btrim(coalesce(p->>'voice', '')), v_tags, skyline_private.social_words(p->'avoidWords', 60, 60), v_look, auth.uid())
  on conflict (tenant_id) do update set tagline = excluded.tagline, voice = excluded.voice, hashtags = excluded.hashtags, avoid_words = excluded.avoid_words, look = excluded.look,
    updated_by = excluded.updated_by, updated_at = now();
  perform skyline_private.social_log('brand_saved', 'Brand kit');
  return public.social_brand_get();
end $$;

do $g$
declare f text;
begin
  foreach f in array array['social_state()', 'social_switch(boolean)', 'social_team()', 'social_team_save(text, text)', 'social_brand_get()', 'social_brand_save(jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;
