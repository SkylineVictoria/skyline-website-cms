-- COMMS-TESTING-MODE (owner, 2026-12-01: "testing mode switch: when on, no email/SMS leaves for anyone outside an allow-list (staff/test
-- addresses); everything else is logged as suppressed. Admin-controlled, audited". Owner 2026-12-01 (release): OFF on hosted by default, so
-- email keeps flowing; an Admin turns it on (the lab turns it on after replay); the Edge Functions fail OPEN while it is off, CLOSED while on. Allow-list: @slit.edu.au
-- staff, @example.test, @blackhole.postmarkapp.com, plus individual test addresses the owner adds; NOT @student.slit.edu.au).
-- (1) comms_testing_mode: one row, OFF by default (Admin turns it on); allow_domains match the address's domain exactly (so student.slit.edu.au is NOT covered by
--     slit.edu.au), allow_emails / allow_phones are single addresses. comms_testing_mode_audit records every change (who, when, before,
--     after, reason). comms_suppressed logs every message that was held back.
-- (2) comms_address_allowed(channel, address): true when testing mode is off or the address is allowed; comms_send_check(...) also logs a
--     suppression (service role: the Edge Functions call it before Postmark, Microsoft Graph or a Supabase Auth email).
-- (3) Enforced in the database: a new email delivery (notification_deliveries) or text (notification_sms_deliveries: the recipient's login
--     email decides) to a recipient outside the list is stored as suppressed (state_reason testing_mode) and never claimed; comm_channel_post
--     (class-group / hub texts and WhatsApp) returns no request for a phone outside the list. Turning testing mode on (and this migration)
--     also suppresses every pending email or text outside the list.
-- (4) comms_testing_mode_admin(get | save | suppressed): Admin only; save needs a reason; in-app notifications are not affected.

create table if not exists public.comms_testing_mode (
  id boolean primary key default true check (id), -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  enabled boolean not null default false, -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  allow_domains text[] not null default array['slit.edu.au', 'example.test', 'blackhole.postmarkapp.com'], -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  allow_emails text[] not null default '{}', -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  allow_phones text[] not null default '{}', -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.comms_testing_mode is 'COMMS-TESTING-MODE: while enabled, email / SMS leave only for the allow-list; the rest is suppressed and logged.';
insert into public.comms_testing_mode(id, enabled) values (true, false) on conflict (id) do nothing;

create table if not exists public.comms_testing_mode_audit (
  id bigserial primary key,
  changed_at timestamptz not null default now(),
  actor uuid,
  actor_name text,
  reason text,
  before jsonb,
  after jsonb
);
create table if not exists public.comms_suppressed (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  channel text not null check (channel in ('email', 'sms', 'whatsapp')),
  address text,
  source text not null,
  subject text,
  ref_id text
);
create index if not exists comms_suppressed_created_idx on public.comms_suppressed (created_at desc);
alter table public.comms_testing_mode enable row level security;
alter table public.comms_testing_mode_audit enable row level security;
alter table public.comms_suppressed enable row level security;
revoke all on public.comms_testing_mode, public.comms_testing_mode_audit, public.comms_suppressed from public, anon, authenticated;
insert into public.comms_testing_mode_audit(actor_name, reason, before, after)
select 'migration 20261201072000', 'Testing mode OFF by default on release (owner, 2026-12-01: email keeps flowing until an Admin turns it on)', null, to_jsonb(m) - 'id' from public.comms_testing_mode m; -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.

create or replace function public.comms_address_allowed(p_channel text, p_address text) returns boolean
language sql stable security definer set search_path = public as $$
  -- no settings row = testing mode on with an empty list (closed)
  select case
    when coalesce(m.enabled, true) is false then true
    when p_channel = 'email' then coalesce(
      lower(btrim(p_address)) = any (select lower(btrim(x)) from unnest(m.allow_emails) x)
      or split_part(lower(btrim(p_address)), '@', 2) = any (select lower(btrim(x)) from unnest(m.allow_domains) x), false) -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    else coalesce(public.notification_normalize_phone(p_address) = any (select public.notification_normalize_phone(x) from unnest(m.allow_phones) x), false) -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  end
  from (select true) one left join public.comms_testing_mode m on m.id;
$$;
revoke all on function public.comms_address_allowed(text, text) from public, anon;
grant execute on function public.comms_address_allowed(text, text) to authenticated, service_role;

create or replace function public.comms_send_check(p_channel text, p_address text, p_source text, p_subject text default null, p_ref text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  -- {allowed, enabled}: the Edge Functions remember whether testing mode is on (they fail closed only while it is)
  if public.comms_address_allowed(p_channel, p_address) then return jsonb_build_object('allowed', true, 'enabled', coalesce((select m.enabled from public.comms_testing_mode m where m.id), true)); end if; -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  insert into public.comms_suppressed(channel, address, source, subject, ref_id) values (p_channel, left(p_address, 320), left(coalesce(p_source, 'unknown'), 120), left(p_subject, 300), left(p_ref, 120));
  return jsonb_build_object('allowed', false, 'enabled', true);
end $$;
revoke all on function public.comms_send_check(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.comms_send_check(text, text, text, text, text) to service_role;

-- email deliveries: held back at insert
create or replace function public.notification_deliveries_testing_mode() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.state = 'pending' and not public.comms_address_allowed('email', new.recipient_email) then -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    new.state := 'suppressed'; new.state_reason := 'testing_mode';
    insert into public.comms_suppressed(channel, address, source, subject, ref_id) values ('email', left(new.recipient_email, 320), left(new.event, 120), left(new.subject, 300), new.id::text);
  end if;
  return new;
end $$;
drop trigger if exists a00_testing_mode on public.notification_deliveries;
create trigger a00_testing_mode before insert on public.notification_deliveries for each row execute function public.notification_deliveries_testing_mode();

-- texts: the recipient's login email decides (a text has no address until it is claimed)
create or replace function public.notification_sms_deliveries_testing_mode() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  if new.state = 'pending' then
    select u.email into v_email from auth.users u where u.id = new.recipient_user;
    if not public.comms_address_allowed('email', v_email) then -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      new.state := 'suppressed'; new.state_reason := 'testing_mode';
      insert into public.comms_suppressed(channel, address, source, subject, ref_id) values ('sms', left(coalesce(v_email, new.recipient_user::text), 320), left(new.event, 120), left(new.subject, 300), new.id::text);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists a00_testing_mode on public.notification_sms_deliveries;
create trigger a00_testing_mode before insert on public.notification_sms_deliveries for each row execute function public.notification_sms_deliveries_testing_mode();
revoke all on function public.notification_deliveries_testing_mode(), public.notification_sms_deliveries_testing_mode() from public, anon, authenticated;

-- pending email / texts outside the list are suppressed (at this migration and whenever testing mode is turned on or the list changes)
create or replace function public.comms_testing_mode_sweep() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; k integer;
begin
  with s as (
    update public.notification_deliveries d set state = 'suppressed', state_reason = 'testing_mode', updated_at = now()
     where d.state = 'pending' and not public.comms_address_allowed('email', d.recipient_email) -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    returning d.id, d.recipient_email, d.event, d.subject)
  insert into public.comms_suppressed(channel, address, source, subject, ref_id) select 'email', left(recipient_email, 320), left(event, 120), left(subject, 300), id::text from s;
  get diagnostics k = row_count; n := n + k;
  with s as (
    update public.notification_sms_deliveries d set state = 'suppressed', state_reason = 'testing_mode', updated_at = now()
     where d.state = 'pending' and not public.comms_address_allowed('email', (select u.email from auth.users u where u.id = d.recipient_user)) -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    returning d.id, d.recipient_user, d.event, d.subject)
  insert into public.comms_suppressed(channel, address, source, subject, ref_id) select 'sms', recipient_user::text, left(event, 120), left(subject, 300), id::text from s;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke all on function public.comms_testing_mode_sweep() from public, anon, authenticated;
select public.comms_testing_mode_sweep();

-- class-group / hub texts and WhatsApp: held back before the provider call
create or replace function public.comm_channel_post(p_channel text, p_phone text, p_body text, p_ref text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'net'
AS $function$
declare s jsonb := public.comm_channel_secret(p_channel); v_to text := public.notification_normalize_phone(p_phone); v_body text := left(btrim(coalesce(p_body, '')), 1600);
begin
  if s is null then raise exception '% is not connected', case p_channel when 'sms' then 'SMS' else 'WhatsApp' end using errcode = '22023'; end if;
  if v_to is null then raise exception 'This phone number is not a valid mobile number' using errcode = '22023'; end if;
  if v_body = '' then raise exception 'Write a message' using errcode = '22023'; end if;
  -- COMMS-TESTING-MODE: a phone outside the allow-list gets nothing (logged as suppressed)
  if not (public.comms_send_check(case p_channel when 'sms' then 'sms' else 'whatsapp' end, v_to, coalesce(split_part(p_ref, ':', 1), 'comm_channel'), left(v_body, 120), p_ref)->>'allowed')::boolean then -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    return null;
  end if;
  if p_channel = 'sms' then
    return net.http_post(url := 'https://rest.clicksend.com/v3/sms/send',
      body := jsonb_build_object('messages', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('source', 'skyline', 'to', v_to, 'body', v_body, 'from', s->>'from', 'custom_string', left(p_ref, 60))))),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Basic ' || translate(encode(convert_to((s->>'username') || ':' || (s->>'apiKey'), 'UTF8'), 'base64'), E'\n\r', '')),
      timeout_milliseconds := 15000);
  else
    return net.http_post(url := 'https://graph.facebook.com/v21.0/' || (s->>'phoneNumberId') || '/messages',
      body := jsonb_build_object('messaging_product', 'whatsapp', 'recipient_type', 'individual', 'to', substr(v_to, 2), 'type', 'text', 'text', jsonb_build_object('preview_url', false, 'body', v_body)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (s->>'token')),
      timeout_milliseconds := 15000);
  end if;
end;
$function$;

-- the Admin screen (Integrations › Testing mode)
create or replace function public.comms_testing_mode_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
language plpgsql security definer set search_path = public as $$
declare m public.comms_testing_mode; v_before jsonb; v_reason text := nullif(btrim(coalesce(p_data->>'reason', '')), ''); n integer;
  v_clean text[];
begin
  if not public.cms_is_admin() then raise exception 'Only an Admin can change testing mode.' using errcode = '42501'; end if;
  insert into public.comms_testing_mode(id) values (true) on conflict (id) do nothing;
  select * into m from public.comms_testing_mode where id;
  if p_action = 'get' then
    return to_jsonb(m) - 'id' || jsonb_build_object(
      'suppressedTotal', (select count(*) from public.comms_suppressed),
      'suppressedLast7Days', (select count(*) from public.comms_suppressed where created_at > now() - interval '7 days'), -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      'audit', coalesce((select jsonb_agg(to_jsonb(a) order by a.changed_at desc) from (select * from public.comms_testing_mode_audit order by changed_at desc limit 20) a), '[]'::jsonb)); -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  elsif p_action = 'suppressed' then
    return coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc) from (select * from public.comms_suppressed order by created_at desc limit least(greatest(coalesce((p_data->>'limit')::int, 100), 1), 500)) s), '[]'::jsonb); -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
  elsif p_action = 'save' then
    if v_reason is null then raise exception 'Give a reason for the change.' using errcode = '22023'; end if;
    v_before := to_jsonb(m) - 'id';
    if p_data ? 'allowDomains' then -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      select coalesce(array_agg(distinct lower(btrim(x))) filter (where btrim(x) <> ''), '{}') into v_clean from jsonb_array_elements_text(p_data->'allowDomains') x; -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      if exists (select 1 from unnest(v_clean) d where d !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') then raise exception 'A domain is not valid (write it as example.com, without @).' using errcode = '22023'; end if;
      update public.comms_testing_mode set allow_domains = v_clean where id;
    end if;
    if p_data ? 'allowEmails' then -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      select coalesce(array_agg(distinct lower(btrim(x))) filter (where btrim(x) <> ''), '{}') into v_clean from jsonb_array_elements_text(p_data->'allowEmails') x; -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      if exists (select 1 from unnest(v_clean) e where e !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then raise exception 'An email address is not valid.' using errcode = '22023'; end if;
      update public.comms_testing_mode set allow_emails = v_clean where id;
    end if;
    if p_data ? 'allowPhones' then -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      select coalesce(array_agg(distinct public.notification_normalize_phone(x)) filter (where btrim(x) <> ''), '{}') into v_clean from jsonb_array_elements_text(p_data->'allowPhones') x; -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
      if exists (select 1 from unnest(v_clean) p where p is null) then raise exception 'A phone number is not a valid mobile number.' using errcode = '22023'; end if;
      update public.comms_testing_mode set allow_phones = v_clean where id;
    end if;
    if p_data ? 'enabled' then
      if (p_data->>'enabled')::boolean is false and m.enabled and coalesce(p_data->>'confirm', '') <> 'TURN OFF' then
        raise exception 'Type TURN OFF to confirm: email and SMS will then reach every student and contact.' using errcode = '22023';
      end if;
      update public.comms_testing_mode set enabled = (p_data->>'enabled')::boolean where id;
    end if;
    update public.comms_testing_mode set updated_by = auth.uid(), updated_at = now() where id returning * into m;
    insert into public.comms_testing_mode_audit(actor, actor_name, reason, before, after)
    values (auth.uid(), (select name from public.cms_users where auth_user_id = auth.uid() limit 1), v_reason, v_before, to_jsonb(m) - 'id'); -- rule-policy: technical comms-testing-mode COMMS-TESTING-MODE (owner 2026-12-01): email / texts only to the testing-mode allow-list; no configurable value.
    n := case when m.enabled then public.comms_testing_mode_sweep() else 0 end;
    return to_jsonb(m) - 'id' || jsonb_build_object('suppressedNow', n);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;
revoke all on function public.comms_testing_mode_admin(text, jsonb) from public, anon;
grant execute on function public.comms_testing_mode_admin(text, jsonb) to authenticated;

-- the CMS banner (every signed-in staff member sees whether testing mode is on)
create or replace function public.comms_testing_mode_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.cms_is_staff() then jsonb_build_object('enabled', coalesce((select m.enabled from public.comms_testing_mode m where m.id), true)) else null end;
$$;
revoke all on function public.comms_testing_mode_status() from public, anon;
grant execute on function public.comms_testing_mode_status() to authenticated;
