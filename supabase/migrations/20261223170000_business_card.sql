-- BUSINESS-CARD (owner 2026-12-23: "yes build business card"; spec DIGITAL-CARDS section 4): a staff business card with a QR that SLIT staff
-- share with clients. Active employees have one by default, trainers only when an admin turns it on, never students. Each person chooses
-- what shows (photo, office phone, work email, WhatsApp, booking link, personal mobile; personal mobile off by default) and hidden values are
-- never sent to the public page (business_card_public, service role only, called by the digital-id-check function with { card }).
-- The link and QR stay the same when details change; a card of someone who left shows "no longer active" with SLIT's main contact only.
-- rules-register: BUSINESS-CARD

create table if not exists public.business_cards (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  -- rule-policy: security business-card 2026-12-23 owner (BUSINESS-CARD): the card link is random and never changes; no configurable value.
  slug text not null unique default skyline_private.b64url(extensions.gen_random_bytes(12)),
  show_photo boolean not null default true,
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  show_office boolean not null default true,
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  show_email boolean not null default true,
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  show_whatsapp boolean not null default true,
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  show_booking boolean not null default true,
  -- rule-policy: security business-card 2026-12-23 owner (BUSINESS-CARD): the personal mobile is hidden unless the person turns it on; no configurable value.
  show_mobile boolean not null default false,
  office_phone text check (office_phone is null or office_phone ~ '^\+?[0-9][0-9 ()-]{5,19}$'),
  whatsapp text check (whatsapp is null or whatsapp ~ '^\+?[0-9][0-9 ()-]{5,19}$'),
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  admin_state text check (admin_state is null or admin_state in ('on', 'off')),
  admin_reason text,
  admin_by uuid,
  admin_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.business_cards is 'BUSINESS-CARD: a staff member''s shareable business card (what shows, admin on / off).';
alter table public.business_cards enable row level security;
revoke all on table public.business_cards from public, anon, authenticated;
grant select on table public.business_cards to authenticated;
drop policy if exists business_cards_read on public.business_cards;
create policy business_cards_read on public.business_cards for select to authenticated
  using (public.cms_is_admin() or profile_id = public.digital_id_my_profile());

create table if not exists public.business_card_events (
  id bigint generated always as identity primary key,
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  action text not null check (action in ('created', 'updated', 'turned_on', 'turned_off', 'reset')),
  reason text,
  actor uuid,
  at timestamptz not null default now()
);
create index if not exists business_card_events_idx on public.business_card_events(profile_id, at desc);
alter table public.business_card_events enable row level security;
revoke all on table public.business_card_events from public, anon, authenticated;
grant select on table public.business_card_events to authenticated;
drop policy if exists business_card_events_read on public.business_card_events;
create policy business_card_events_read on public.business_card_events for select to authenticated using (public.cms_is_admin());
-- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): the card history is append-only; no configurable value.
create or replace function skyline_private.business_card_events_append_only() returns trigger language plpgsql set search_path to '' as $$
begin raise exception 'The card history cannot be changed or deleted.' using errcode = '42501'; end $$;
drop trigger if exists business_card_events_append_only on public.business_card_events;
create trigger business_card_events_append_only before update or delete on public.business_card_events
  for each row execute function skyline_private.business_card_events_append_only();

-- The card row of a staff member (made on first use).
create or replace function skyline_private.business_card_ensure(p_profile uuid, p_actor uuid) returns public.business_cards
language plpgsql security definer set search_path = public, pg_temp as $$
declare c public.business_cards;
begin
  select * into c from public.business_cards where profile_id = p_profile;
  if c.profile_id is null then
    insert into public.business_cards(profile_id) values (p_profile) on conflict (profile_id) do nothing;
    select * into c from public.business_cards where profile_id = p_profile;
    insert into public.business_card_events(profile_id, action, actor) values (p_profile, 'created', p_actor);
  end if;
  return c;
end $$;
revoke all on function skyline_private.business_card_ensure(uuid, uuid) from public, anon, authenticated;

-- SLIT's main contact from Website Settings (never hardcoded).
create or replace function skyline_private.business_card_institution() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('name', coalesce(nullif(s.name, ''), 'SLIT'), 'phone', coalesce(s.phone, ''), 'email', coalesce(s.email, ''),
    'address', coalesce(s.address, ''), 'website', coalesce(s.website, ''), 'rto', coalesce(s.rto, ''), 'cricos', coalesce(s.cricos, ''))
  from (select 1) one left join lateral (select * from public.cms_settings x order by x.updated_at desc nulls last limit 1) s on true;
$$;
revoke all on function skyline_private.business_card_institution() from public, anon, authenticated;

-- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): who has a business card and what it shows, worked out live; no configurable value.
create or replace function skyline_private.business_card_state(p_profile uuid, p_public boolean) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare p hr.staff_profiles; c public.business_cards; v_trainer boolean; v_title text; v_on boolean; v_why text; v_inst jsonb := skyline_private.business_card_institution();
  v_photo text; v_handle text; v_office text; out jsonb;
begin
  select * into p from hr.staff_profiles where id = p_profile;
  if p.id is null then return null; end if;
  select * into c from public.business_cards where profile_id = p.id;
  v_trainer := hr.staff_is_trainer(p.id);
  v_title := coalesce((select nullif(btrim(e.job_title), '') from hr.employment e where e.profile_id = p.id), case when v_trainer then 'Trainer' else 'Staff' end);
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): active employees by default, trainers only when an admin turns it on; no configurable value.
  if p.status <> 'active' then v_why := 'Your staff profile is not active.';
  elsif c.admin_state = 'off' then v_why := 'An admin turned this card off' || coalesce(': ' || c.admin_reason, '') || '.';
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  elsif v_trainer and coalesce(c.admin_state, '') <> 'on' then v_why := 'Trainers get a business card when an admin turns it on.';
  end if;
  v_on := v_why is null;
  select d.photo_path into v_photo from public.digital_ids d where d.profile_id = p.id;
  select h.handle into v_handle from public.booking_hosts h where h.user_id = p.auth_user_id and h.is_enabled and p.auth_user_id is not null;
  v_office := coalesce(nullif(c.office_phone, ''), nullif(v_inst->>'phone', ''));
  if p_public then
    -- rule-policy: security business-card 2026-12-23 owner (BUSINESS-CARD): the public card shows only what the person turned on; hidden values are never sent; no configurable value.
    if not v_on or c.profile_id is null then
      return jsonb_build_object('active', false, 'institution', v_inst);
    end if;
    out := jsonb_build_object('active', true, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'title', v_title, 'institution', v_inst);
    if c.show_photo and v_photo is not null then out := out || jsonb_build_object('photoPath', v_photo); end if;
    if c.show_office and v_office is not null then out := out || jsonb_build_object('office', v_office); end if;
    if c.show_email and nullif(p.email, '') is not null then out := out || jsonb_build_object('email', p.email); end if;
    if c.show_whatsapp and nullif(c.whatsapp, '') is not null then out := out || jsonb_build_object('whatsapp', c.whatsapp); end if;
    if c.show_mobile and nullif(p.phone_e164, '') is not null then out := out || jsonb_build_object('mobile', p.phone_e164); end if;
    if c.show_booking and v_handle is not null then out := out || jsonb_build_object('booking', v_handle); end if;
    return out;
  end if;
  return jsonb_build_object('profile', p.id, 'on', v_on, 'why', v_why, 'trainer', v_trainer, 'adminState', c.admin_state, 'adminReason', c.admin_reason,
    'slug', c.slug, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'title', v_title, 'institution', v_inst,
    'values', jsonb_build_object('photo', v_photo is not null, 'office', v_office, 'officeOwn', c.office_phone, 'email', nullif(p.email, ''),
      'whatsapp', c.whatsapp, 'mobile', nullif(p.phone_e164, ''), 'booking', v_handle),
    'show', jsonb_build_object('photo', coalesce(c.show_photo, true), 'office', coalesce(c.show_office, true), 'email', coalesce(c.show_email, true),
      'whatsapp', coalesce(c.show_whatsapp, true), 'booking', coalesce(c.show_booking, true), 'mobile', coalesce(c.show_mobile, false)),
    'photoSource', case when v_photo is not null then jsonb_build_object('type', 'storage', 'bucket', 'id-photos', 'path', v_photo) end);
end $$;
revoke all on function skyline_private.business_card_state(uuid, boolean) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ the person's own card
create or replace function public.business_card_mine() returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_profile uuid := public.digital_id_my_profile();
begin
  if v_profile is null then return null; end if;
  perform skyline_private.business_card_ensure(v_profile, auth.uid());
  return skyline_private.business_card_state(v_profile, false);
end $$;

-- rule-policy: security business-card 2026-12-23 owner (BUSINESS-CARD): only the person chooses what their card shows, never in Switch view; no configurable value.
create or replace function public.business_card_save(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_profile uuid := public.digital_id_my_profile(); v_office text; v_wa text;
begin
  if v_profile is null then raise exception 'You need a staff profile to have a business card.' using errcode = '42501'; end if;
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  perform skyline_private.business_card_ensure(v_profile, auth.uid());
  v_office := nullif(btrim(coalesce(p->>'officePhone', '')), '');
  v_wa := nullif(btrim(coalesce(p->>'whatsapp', '')), '');
  if v_office is not null and v_office !~ '^\+?[0-9][0-9 ()-]{5,19}$' then raise exception 'The office phone is not a phone number.' using errcode = '23514'; end if;
  if v_wa is not null and v_wa !~ '^\+?[0-9][0-9 ()-]{5,19}$' then raise exception 'The WhatsApp number is not a phone number.' using errcode = '23514'; end if;
  update public.business_cards set
    show_photo = coalesce((p->'show'->>'photo')::boolean, show_photo), show_office = coalesce((p->'show'->>'office')::boolean, show_office),
    show_email = coalesce((p->'show'->>'email')::boolean, show_email), show_whatsapp = coalesce((p->'show'->>'whatsapp')::boolean, show_whatsapp),
    show_booking = coalesce((p->'show'->>'booking')::boolean, show_booking), show_mobile = coalesce((p->'show'->>'mobile')::boolean, show_mobile),
    office_phone = case when p ? 'officePhone' then v_office else office_phone end, whatsapp = case when p ? 'whatsapp' then v_wa else whatsapp end,
    updated_at = now()
  where profile_id = v_profile;
  insert into public.business_card_events(profile_id, action, actor) values (v_profile, 'updated', auth.uid());
  return skyline_private.business_card_state(v_profile, false);
end $$;

-- ------------------------------------------------------------------------------------------------ admin
-- rule-policy: security business-card 2026-12-23 owner (BUSINESS-CARD): only an admin turns a business card on or off (off needs a reason); no configurable value.
create or replace function public.business_card_admin_set(p_profile uuid, p_state text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an admin can turn a business card on or off.' using errcode = '42501'; end if;
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  if p_state not in ('on', 'off', 'default') then raise exception 'Choose on, off or the standard setting.' using errcode = '22023'; end if;
  if p_state = 'off' and (v_reason is null or length(v_reason) < 3) then raise exception 'Give a reason for turning the card off.' using errcode = '22023'; end if;
  if not exists (select 1 from hr.staff_profiles where id = p_profile) then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  perform skyline_private.business_card_ensure(p_profile, auth.uid());
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  update public.business_cards set admin_state = nullif(p_state, 'default'), admin_reason = case when p_state = 'off' then left(v_reason, 500) end,
    admin_by = auth.uid(), admin_at = now(), updated_at = now() where profile_id = p_profile;
  insert into public.business_card_events(profile_id, action, reason, actor)
  values (p_profile, case p_state when 'on' then 'turned_on' when 'off' then 'turned_off' else 'reset' end, left(v_reason, 500), auth.uid());
  return skyline_private.business_card_state(p_profile, false);
end $$;

create or replace function public.business_card_admin_get(p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an admin can open this card.' using errcode = '42501'; end if;
  return skyline_private.business_card_state(p_profile, false) || jsonb_build_object('history', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'reason', e.reason, 'at', e.at,
    'by', coalesce((select btrim(concat_ws(' ', sp.first_name, sp.last_name)) from hr.staff_profiles sp where sp.auth_user_id = e.actor), 'Admin')) order by e.at, e.id)
    from public.business_card_events e where e.profile_id = p_profile), '[]'::jsonb));
end $$;

-- Each staff member's card on / off, for the ID cards list.
create or replace function public.business_card_admin_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an admin can see the cards list.' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(p.id, (skyline_private.business_card_state(p.id, false))->'on') from hr.staff_profiles p), '{}'::jsonb);
end $$;

-- ------------------------------------------------------------------------------------------------ public (through digital-id-check)
create or replace function public.business_card_public(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c public.business_cards;
begin
  if p_slug is null or p_slug !~ '^[A-Za-z0-9_-]{10,40}$' then return jsonb_build_object('active', false, 'institution', skyline_private.business_card_institution()); end if;
  select * into c from public.business_cards where slug = p_slug;
  if c.profile_id is null then return jsonb_build_object('active', false, 'institution', skyline_private.business_card_institution()); end if;
  return skyline_private.business_card_state(c.profile_id, true);
end $$;

revoke all on function public.business_card_mine(), public.business_card_save(jsonb), public.business_card_admin_set(uuid, text, text),
  public.business_card_admin_get(uuid), public.business_card_admin_list(), public.business_card_public(text) from public, anon, authenticated;
grant execute on function public.business_card_mine(), public.business_card_save(jsonb), public.business_card_admin_set(uuid, text, text),
  public.business_card_admin_get(uuid), public.business_card_admin_list() to authenticated, service_role;
grant execute on function public.business_card_public(text) to service_role;
