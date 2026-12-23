-- SOCIAL part 5 (owner 2026-12-23): leads and the public enquiry page. One phone or email makes one lead. No consent means no call, text or
-- email; Stop means stop on every channel, and it is remembered (as a hash) after the details are removed. Details are removed 12 months
-- after the last contact. "Enrolled" is only ever filled from the student's own application. A lead of ours is a direct student: no agency, no commission.
-- rules-register: SOCIAL

create table if not exists public.social_campaigns (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), kind text not null, name text not null,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  course_id text references public.cms_courses(id) on delete set null, answers jsonb not null default '{}',
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 8), status text not null default 'active', starts_on date, ends_on date,
  owner_id text references public.cms_users(id) on delete set null, created_by uuid, created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint social_campaigns_kind_ck check (kind in ('intake', 'open_day', 'bring_back', 'next_course', 'stories', 'news')),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  constraint social_campaigns_status_ck check (status in ('active', 'paused', 'stopped'))
);
create table if not exists public.social_leads (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), name text not null, phone text, email text,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  over_18 boolean not null default true, guardian_name text, course_id text references public.cms_courses(id) on delete set null,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  campaign_id uuid references public.social_campaigns(id) on delete set null, post_id uuid references public.social_posts(id) on delete set null, platform text not null default 'website',
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  stage text not null default 'new', lost_reason text, owner_id text references public.cms_users(id) on delete set null, call_on date,
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  may_contact boolean not null default false, stop_code text not null unique default replace(gen_random_uuid()::text, '-', ''),
  conversation_id uuid references public.comm_conversations(id) on delete set null, application_id uuid references public.enrollment_applications(id) on delete set null,
  waiting_since timestamptz, last_contact_at timestamptz not null default now(), called_at timestamptz, enrolled_at timestamptz, erased_at timestamptz,
  created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint social_leads_reach_ck check (erased_at is not null or phone is not null or email is not null),
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  constraint social_leads_stage_ck check (stage in ('new', 'called', 'interested', 'enrolling', 'enrolled', 'lost')),
  constraint social_leads_place_ck check (platform in ('facebook', 'instagram', 'threads', 'linkedin', 'tiktok', 'youtube', 'x', 'google', 'website', 'phone', 'visit', 'event', 'other'))
);
comment on table public.social_leads is 'SOCIAL: people who asked about a course. Details are removed 12 months after the last contact; the row stays for the counts.';
create unique index if not exists social_leads_phone_uk on public.social_leads(tenant_id, phone) nulls not distinct where phone is not null;
create unique index if not exists social_leads_email_uk on public.social_leads(tenant_id, email) nulls not distinct where email is not null;
create index if not exists social_leads_stage_idx on public.social_leads(tenant_id, stage, created_at);

create table if not exists public.social_lead_history (
  id bigint generated always as identity primary key, tenant_id uuid references public.tenants(id), lead_id uuid not null references public.social_leads(id) on delete cascade,
  what text not null, words text not null default '', by_name text, at timestamptz not null default now()
);
create index if not exists social_lead_history_idx on public.social_lead_history(lead_id, id);
create table if not exists public.social_consents (
  id bigint generated always as identity primary key, tenant_id uuid references public.tenants(id), lead_id uuid not null references public.social_leads(id) on delete cascade,
  kind text not null, how text not null, wording text not null default '', by_name text, at timestamptz not null default now(),
  constraint social_consents_kind_ck check (kind in ('given', 'stopped'))
);
create table if not exists public.social_stops (
  id bigint generated always as identity primary key, tenant_id uuid references public.tenants(id), contact_hash text not null, at timestamptz not null default now()
);
comment on table public.social_stops is 'SOCIAL: phones and emails that said stop, kept only as a hash so a stop is still kept after the details are removed.';
create unique index if not exists social_stops_uk on public.social_stops(tenant_id, contact_hash) nulls not distinct;
create table if not exists public.social_lead_sends (
  id uuid primary key, tenant_id uuid references public.tenants(id), lead_id uuid not null references public.social_leads(id) on delete cascade, message_id uuid references public.comm_messages(id) on delete set null, at timestamptz not null default now()
);
comment on table public.social_lead_sends is 'SOCIAL: one row per press of Send, so a double tap or a retry never sends twice.';
do $t$ declare t text; begin
  foreach t in array array['social_campaigns', 'social_leads', 'social_lead_history', 'social_consents', 'social_stops', 'social_lead_sends'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop; end $t$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_campaigns'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_leads'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_lead_history'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_consents'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_stops'::regclass);
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
select public.admin_view_attach('public.social_lead_sends'::regclass);

-- Small helpers
create or replace function skyline_private.social_phone(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select coalesce(public.notification_normalize_phone(p), case when regexp_replace(coalesce(p, ''), '[ ().-]', '', 'g') ~ '^0[2378][0-9]{8}$' then '+61' || substr(regexp_replace(p, '[ ().-]', '', 'g'), 2) end) $$;
create or replace function skyline_private.social_email(p text) returns text language sql immutable set search_path = '' as $$
  select case when lower(btrim(coalesce(p, ''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(btrim(p)) <= 254 then lower(btrim(p)) end $$;
create or replace function skyline_private.social_hash(p text) returns text language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
create or replace function skyline_private.social_stopped(p_tenant uuid, p_phone text, p_email text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.social_stops s where s.tenant_id is not distinct from p_tenant and s.contact_hash in (skyline_private.social_hash(p_phone), skyline_private.social_hash(p_email))) $$;
create or replace function skyline_private.social_can_contact(l public.social_leads) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select l.erased_at is null and l.may_contact and not skyline_private.social_stopped(l.tenant_id, l.phone, l.email) $$;
create or replace function skyline_private.social_me() returns text language sql stable security definer set search_path = public, pg_temp as $$ select u.name from public.cms_users u where u.auth_user_id = auth.uid() $$;
create or replace function skyline_private.social_lead_note(p_lead uuid, p_what text, p_words text default '', p_by text default null) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.social_lead_history(tenant_id, lead_id, what, words, by_name) select tenant_id, id, p_what, left(btrim(coalesce(p_words, '')), 2000), p_by from public.social_leads where id = p_lead $$;
-- A course we may talk about: published, in scope, not paused.
create or replace function skyline_private.social_course_open(p_course text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select exists (select 1 from public.cms_courses c where c.id = p_course and c.status = 'Published' and coalesce(c.is_active, false) and c.archived_at is null and coalesce(c.tga_on_scope, false) and (public.course_enrolment_pause_of(c.id, null)).id is null) $$;
create or replace function skyline_private.social_open_courses() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.code || ' ' || c.name) order by c.name), '[]') from public.cms_courses c where skyline_private.social_course_open(c.id) $$;
-- The student record of the same person, if there is one.
create or replace function skyline_private.social_student(l public.social_leads) returns public.enrollment_students language sql stable security definer set search_path = public, pg_temp as $$
  select s.* from public.enrollment_students s where (l.email is not null and lower(btrim(s.email)) = l.email) or (l.phone is not null and skyline_private.social_phone(s.phone) = l.phone)
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  order by (lower(btrim(s.email)) = l.email) desc nulls last limit 1 $$;

create or replace function skyline_private.social_stop_lead(p_lead uuid, p_how text, p_by text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; begin
  select * into l from public.social_leads where id = p_lead for update; if l.id is null or l.erased_at is not null then return; end if;
  insert into public.social_stops(tenant_id, contact_hash) select l.tenant_id, skyline_private.social_hash(c) from unnest(array[l.phone, l.email]) c where c is not null on conflict do nothing;
  if l.may_contact then
    insert into public.social_consents(tenant_id, lead_id, kind, how, by_name) values (l.tenant_id, l.id, 'stopped', p_how, p_by);
    perform skyline_private.social_lead_note(l.id, 'stopped', '', p_by); end if;
  update public.social_leads set may_contact = false, waiting_since = null, updated_at = now() where id = l.id; end $$;
create or replace function skyline_private.social_consent_given(p_lead uuid, p_how text, p_wording text, p_by text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; begin
  update public.social_leads set may_contact = true, updated_at = now() where id = p_lead returning * into l;
  -- the person themself said yes again, so an earlier stop of the same phone or email ends
  delete from public.social_stops s where s.tenant_id is not distinct from l.tenant_id and s.contact_hash in (skyline_private.social_hash(l.phone), skyline_private.social_hash(l.email));
  insert into public.social_consents(tenant_id, lead_id, kind, how, wording, by_name) values (l.tenant_id, l.id, 'given', p_how, left(coalesce(p_wording, ''), 500), p_by); end $$;

-- Finds the lead of this phone or email, or makes it. Never two for one person.
create or replace function skyline_private.social_lead_put(p_tenant uuid, p_name text, p_phone text, p_email text, p jsonb, p_by text) returns table(lead uuid, fresh boolean) language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; v_course text := nullif(p->>'courseId', ''); c public.social_campaigns; begin
  perform pg_advisory_xact_lock(hashtextextended('social_lead' || coalesce(p_tenant::text, ''), 0));
  if v_course is not null and not exists (select 1 from public.cms_courses where id = v_course) then v_course := null; end if;
  select * into c from public.social_campaigns where id = nullif(p->>'campaignId', '')::uuid and tenant_id is not distinct from p_tenant;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select * into l from public.social_leads x where x.tenant_id is not distinct from p_tenant and x.erased_at is null and (x.phone = p_phone or x.email = p_email) order by (x.phone = p_phone) desc nulls last limit 1 for update;
  if l.id is not null then
    update public.social_leads x set phone = coalesce(x.phone, p_phone),
      email = coalesce(x.email, case when not exists (select 1 from public.social_leads o where o.tenant_id is not distinct from p_tenant and o.email = p_email and o.id <> x.id) then p_email end),
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      course_id = coalesce(v_course, x.course_id), stage = case when x.stage = 'lost' then 'new' else x.stage end, lost_reason = null, updated_at = now() where x.id = l.id;
    return query select l.id, false; return; end if;
  insert into public.social_leads(tenant_id, name, phone, email, over_18, guardian_name, course_id, campaign_id, post_id, platform, owner_id, created_by_name)
  values (p_tenant, left(p_name, 120), p_phone, p_email, coalesce((p->>'over18')::boolean, true), nullif(left(btrim(coalesce(p->>'guardian', '')), 120), ''), coalesce(v_course, c.course_id), c.id, nullif(p->>'postId', '')::uuid,
    coalesce(nullif(p->>'platform', ''), 'website'), coalesce(nullif(p->>'ownerId', ''), c.owner_id), p_by) returning * into l;
  return query select l.id, true; end $$;

-- One message through the Communication Hub's own tables and senders. Testing mode is checked first and nothing is sent while it is on.
create or replace function skyline_private.social_message(p_lead uuid, p_channel text, p_subject text, p_body text, p_by text) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; v_conv uuid; v_id uuid; v_to text; v_body text; v_stop text; v_delivery uuid; v_us text; begin
  select * into l from public.social_leads where id = p_lead for update;
  if not skyline_private.social_can_contact(l) then raise exception 'This person has not said yes to messages, or asked us to stop.' using errcode = '42501'; end if;
  v_to := case p_channel when 'email' then l.email when 'sms' then l.phone end; if v_to is null then raise exception '%', case p_channel when 'email' then 'This person has no email.' else 'This person has no phone number.' end using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if not public.comms_address_allowed(p_channel, v_to) then raise exception 'Testing mode is on. Nothing was sent.' using errcode = '22023'; end if;
  if p_channel = 'sms' and public.comm_channel_secret('sms') is null then raise exception 'Text messages are not connected. An Admin connects ClickSend in Integrations.' using errcode = '22023'; end if;
  select coalesce(nullif(btrim(s.name), ''), 'Skyline Institute') into v_us from public.cms_settings s where s.tenant_id is not distinct from l.tenant_id order by updated_at desc nulls last limit 1;
  v_stop := 'https://' || public.main_site_host() || '/stop/' || l.stop_code;
  v_body := btrim(p_body) || case p_channel when 'email' then E'\n\n' || coalesce(v_us, 'Skyline Institute') || E'\nNo more messages from us: ' || v_stop else E'\nStop: ' || v_stop end;
  v_conv := l.conversation_id;
  if v_conv is null then insert into public.comm_conversations(person_kind, display_name, email, phone) values ('other', l.name, l.email, l.phone) returning id into v_conv;
  else update public.comm_conversations set display_name = l.name, email = l.email, phone = l.phone, updated_at = now() where id = v_conv; end if;
  insert into public.comm_messages(conversation_id, direction, channel, subject, body, to_address, status, sent_by, sent_by_name)
  values (v_conv, 'out', p_channel, case when p_channel = 'email' then left(btrim(p_subject), 200) else '' end, v_body, v_to, 'queued', auth.uid(), coalesce(p_by, 'Skyline')) returning id into v_id;
  if p_channel = 'email' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    insert into public.notification_deliveries(tenant_id, recipient_email, event, template_source, subject, body, hub_message_id) values (null, v_to, 'hub_message', 'default', left(btrim(p_subject), 200), v_body, v_id) returning id into v_delivery;
    update public.comm_messages set email_delivery_id = v_delivery where id = v_id;
  else update public.comm_messages set provider_request_id = public.comm_channel_post('sms', v_to, v_body, v_id::text) where id = v_id; end if;
  update public.comm_conversations set last_message_at = now() where id = v_conv;
  update public.social_leads set conversation_id = v_conv, last_contact_at = now(), updated_at = now() where id = l.id;
  return v_id; end $$;

-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function skyline_private.social_lead_json(l public.social_leads, p_full boolean default false) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb; s public.enrollment_students := skyline_private.social_student(l); a public.agencies; begin
  select * into a from public.agencies where id = s.agency_id;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  v := jsonb_build_object('id', l.id, 'name', l.name, 'courseId', l.course_id, 'course', (select c.code || ' ' || c.name from public.cms_courses c where c.id = l.course_id), 'platform', l.platform, 'stage', l.stage, 'lostReason', l.lost_reason,
    'waitingSince', l.waiting_since, 'callOn', l.call_on, 'createdAt', l.created_at, 'ownerId', l.owner_id, 'owner', (select u.name from public.cms_users u where u.id = l.owner_id), 'campaign', (select k.name from public.social_campaigns k where k.id = l.campaign_id),
    'canContact', skyline_private.social_can_contact(l), 'stopped', skyline_private.social_stopped(l.tenant_id, l.phone, l.email), 'agency', case when a.id is not null and not a.is_direct then a.name end, 'studentId', s.id);
  if not p_full then return v; end if;
  return v || jsonb_build_object('phone', l.phone, 'email', l.email, 'over18', l.over_18, 'guardian', l.guardian_name, 'lastContactAt', l.last_contact_at, 'removeOn', ((l.last_contact_at + interval '12 months') at time zone 'Australia/Melbourne')::date,
    'consents', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'how', k.how, 'wording', k.wording, 'by', k.by_name, 'at', k.at) order by k.id desc) from public.social_consents k where k.lead_id = l.id), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('what', h.what, 'words', h.words, 'by', h.by_name, 'at', h.at) order by h.id desc) from public.social_lead_history h where h.lead_id = l.id), '[]'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'way', m.direction, 'channel', m.channel, 'subject', m.subject, 'body', m.body, 'by', m.sent_by_name, 'at', m.created_at,
        'state', case when m.direction = 'in' then 'received' when m.channel = 'email' then coalesce((select d.state from public.notification_deliveries d where d.id = m.email_delivery_id), 'pending')
          -- rule-policy: technical social SOCIAL: fixed; no configurable value.
          when m.provider_request_id is null then 'failed' else coalesce(public.comm_provider_result(m.channel, m.provider_request_id)->>'status', 'pending') end) order by m.created_at) from public.comm_messages m where m.conversation_id = l.conversation_id), '[]')); end $$;

-- Every lead function: an Admin or an Approver, in their own organisation. A Writer does not see people's details.
create or replace function skyline_private.social_lead_mine(p_id uuid) returns public.social_leads language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; begin
  perform skyline_private.social_need('approver');
  select * into l from public.social_leads where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if l.id is null or l.erased_at is not null then raise exception 'This lead is not here any more.' using errcode = 'P0002'; end if; return l; end $$;

create or replace function public.social_lead_options() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.social_need('approver');
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  return jsonb_build_object('courses', skyline_private.social_open_courses(), 'page', 'https://' || public.main_site_host() || '/enquire', 'directAgency', (select id from public.agencies where is_direct limit 1),
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) order by lower(u.name)) from public.cms_users u where u.status = 'Active' and (u.role = 'Admin' or exists (select 1 from public.social_members m where m.user_id = u.id and m.role = 'approver' and m.tenant_id is not distinct from public.tenant_current()))), '[]'),
    'testing', coalesce((select enabled from public.comms_testing_mode limit 1), true)); end $$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_leads_list(p_closed boolean default false) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.social_need('approver');
  -- Enrolled people stay on the board for three months.
  return coalesce((select jsonb_agg(skyline_private.social_lead_json(l) || jsonb_build_object('find', lower(concat_ws(' ', l.name, l.phone, '0' || substr(l.phone, 4), l.email))) order by l.waiting_since nulls last, l.created_at desc) from public.social_leads l
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    where l.tenant_id is not distinct from public.tenant_current() and l.erased_at is null and (l.stage = 'lost') = p_closed and (l.stage <> 'enrolled' or l.enrolled_at > now() - interval '3 months')), '[]'); end $$;
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
create or replace function public.social_lead_get(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$ begin return skyline_private.social_lead_json(skyline_private.social_lead_mine(p_id), true); end $$;

create or replace function public.social_lead_save(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; o public.social_leads; v_name text := btrim(coalesce(p->>'name', '')); v_phone text := skyline_private.social_phone(p->>'phone'); v_email text := skyline_private.social_email(p->>'email'); v_who text := skyline_private.social_me(); v_fresh boolean; v_id uuid; v_changed text; begin
  perform skyline_private.social_need('approver');
  if length(v_name) < 2 then raise exception 'Write the name.' using errcode = '22023'; end if;
  if btrim(coalesce(p->>'phone', '')) <> '' and v_phone is null then raise exception 'Write the phone number with its country code, for example +61 400 000 000.' using errcode = '22023'; end if;
  if btrim(coalesce(p->>'email', '')) <> '' and v_email is null then raise exception 'Check the email address.' using errcode = '22023'; end if;
  if v_phone is null and v_email is null then raise exception 'Write a phone number or an email.' using errcode = '22023'; end if;
  if not coalesce((p->>'over18')::boolean, true) and length(btrim(coalesce(p->>'guardian', ''))) < 2 then raise exception 'Write the name of the parent or guardian. Use their phone or email.' using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if nullif(p->>'ownerId', '') is not null and not exists (select 1 from jsonb_array_elements(public.social_lead_options()->'staff') s where s->>'id' = p->>'ownerId') then raise exception 'Choose an Admin or an Approver.' using errcode = '22023'; end if;
  if nullif(p->>'id', '') is null then
    select x.lead, x.fresh into v_id, v_fresh from skyline_private.social_lead_put(public.tenant_current(), v_name, v_phone, v_email, p, v_who) x;
    perform skyline_private.social_lead_note(v_id, case when v_fresh then 'added' else 'asked_again' end, coalesce(p->>'note', ''), v_who);
    if coalesce((p->>'consent')::boolean, false) then
      if btrim(coalesce(p->>'consentHow', '')) = '' then raise exception 'Say how they said yes.' using errcode = '22023'; end if;
      perform skyline_private.social_consent_given(v_id, 'staff', p->>'consentHow', v_who); end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    update public.social_leads set waiting_since = case when may_contact and stage = 'new' then coalesce(waiting_since, now()) else waiting_since end, last_contact_at = now() where id = v_id;
    perform skyline_private.social_log('lead_added', v_id::text);
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    return skyline_private.social_lead_json(skyline_private.social_lead_mine(v_id), true) || jsonb_build_object('joined', not v_fresh); end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  l := skyline_private.social_lead_mine((p->>'id')::uuid);
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select * into o from public.social_leads x where x.tenant_id is not distinct from l.tenant_id and x.id <> l.id and (x.phone = v_phone or x.email = v_email) limit 1;
  if o.id is not null then raise exception 'Another lead has this phone or email: %.', o.name using errcode = '23505'; end if;
  v_changed := concat_ws(', ', case when l.name <> v_name then 'name' end, case when l.phone is distinct from v_phone then 'phone' end, case when l.email is distinct from v_email then 'email' end, case when l.course_id is distinct from nullif(p->>'courseId', '') then 'course' end, case when l.owner_id is distinct from nullif(p->>'ownerId', '') then 'staff member' end);
  -- a stop goes with the person to their new phone or email
  if skyline_private.social_stopped(l.tenant_id, l.phone, l.email) then insert into public.social_stops(tenant_id, contact_hash) select l.tenant_id, skyline_private.social_hash(c) from unnest(array[v_phone, v_email]) c where c is not null on conflict do nothing; end if;
  update public.social_leads set name = left(v_name, 120), phone = v_phone, email = v_email, over_18 = coalesce((p->>'over18')::boolean, true), guardian_name = nullif(left(btrim(coalesce(p->>'guardian', '')), 120), ''),
    course_id = nullif(p->>'courseId', ''), owner_id = nullif(p->>'ownerId', ''), updated_at = now() where id = l.id returning * into l;
  if v_changed <> '' then perform skyline_private.social_lead_note(l.id, 'corrected', v_changed, v_who); end if;
  return skyline_private.social_lead_json(l, true); end $$;

create or replace function public.social_lead_step(p_id uuid, p_step text, p_words text default '', p_day date default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
declare l public.social_leads := skyline_private.social_lead_mine(p_id); v_who text := skyline_private.social_me(); w text := btrim(coalesce(p_words, '')); v_today date := (now() at time zone 'Australia/Melbourne')::date; begin
  if p_step in ('no_answer', 'left_message', 'talked', 'interested', 'call_back', 'wrong_number') then
    if not skyline_private.social_can_contact(l) then raise exception 'This person has not said yes to calls, or asked us to stop.' using errcode = '42501'; end if;
    if p_step = 'call_back' and (p_day is null or p_day < v_today) then raise exception 'Choose the day to call back.' using errcode = '22023'; end if;
    update public.social_leads set called_at = coalesce(called_at, now()), last_contact_at = now(), waiting_since = null, call_on = case p_step when 'call_back' then p_day when 'no_answer' then v_today + 1 end,
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      stage = case when p_step = 'interested' and stage in ('new', 'called') then 'interested' when stage = 'new' then 'called' else stage end, updated_at = now() where id = l.id;
  elsif p_step = 'note' then if w = '' then raise exception 'Write the note.' using errcode = '22023'; end if;
  elsif p_step = 'move' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if w not in ('new', 'called', 'interested', 'enrolling') then raise exception 'Enrolled fills by itself when the student is enrolled.' using errcode = '22023'; end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if l.stage = 'enrolled' then raise exception 'This person is enrolled.' using errcode = '22023'; end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if l.stage = w then return skyline_private.social_lead_json(l, true); end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    update public.social_leads set stage = w, lost_reason = null, waiting_since = case when w = 'new' then waiting_since end, updated_at = now() where id = l.id;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  elsif p_step = 'enrol' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if l.stage not in ('enrolling', 'enrolled') then update public.social_leads set stage = 'enrolling', waiting_since = null, updated_at = now() where id = l.id; else return skyline_private.social_lead_json(l, true); end if;
  elsif p_step = 'lost' then
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if w = '' then raise exception 'Say why.' using errcode = '22023'; end if; if l.stage = 'enrolled' then raise exception 'This person is enrolled.' using errcode = '22023'; end if;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    update public.social_leads set stage = 'lost', lost_reason = left(w, 200), waiting_since = null, call_on = null, updated_at = now() where id = l.id;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  elsif p_step = 'stop' then perform skyline_private.social_stop_lead(l.id, 'staff', v_who); return skyline_private.social_lead_json(skyline_private.social_lead_mine(p_id), true);
  elsif p_step = 'consent' then if w = '' then raise exception 'Say how they said yes.' using errcode = '22023'; end if; perform skyline_private.social_consent_given(l.id, 'staff', w, v_who);
  else raise exception 'Unknown step.' using errcode = '22023'; end if;
  perform skyline_private.social_lead_note(l.id, p_step, case when p_step = 'call_back' then concat_ws(' ', to_char(p_day, 'DD Mon YYYY'), w) else w end, v_who);
  return skyline_private.social_lead_json(skyline_private.social_lead_mine(p_id), true); end $$;

create or replace function public.social_lead_send(p_id uuid, p_key uuid, p_channel text, p_subject text, p_body text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads := skyline_private.social_lead_mine(p_id); v_id uuid; begin
  if p_key is null or p_channel not in ('email', 'sms') then raise exception 'Choose Text or Email.' using errcode = '22023'; end if;
  insert into public.social_lead_sends(id, tenant_id, lead_id) values (p_key, l.tenant_id, l.id) on conflict do nothing; if not found then return skyline_private.social_lead_json(l, true); end if;
  if btrim(coalesce(p_body, '')) = '' then raise exception 'Write the message.' using errcode = '22023'; end if;
  if length(p_body) > (case p_channel when 'sms' then 450 else 3500 end) then raise exception 'The message is too long.' using errcode = '22023'; end if;
  if p_channel = 'email' and btrim(coalesce(p_subject, '')) = '' then raise exception 'Write the subject.' using errcode = '22023'; end if;
  if concat(p_subject, ' ', p_body) ~ '\[[^\]]*\]' then raise exception 'Fill in every [gap] first.' using errcode = '22023'; end if;
  if skyline_private.social_promise(concat(p_subject, '. ', p_body)) then raise exception 'Take out the promise about PR, a visa, a job or a result.' using errcode = '22023'; end if;
  v_id := skyline_private.social_message(l.id, p_channel, p_subject, p_body, skyline_private.social_me());
  update public.social_lead_sends set message_id = v_id where id = p_key;
  update public.social_leads set waiting_since = null where id = l.id;
  perform skyline_private.social_lead_note(l.id, case p_channel when 'sms' then 'text_sent' else 'email_sent' end, '', skyline_private.social_me());
  return skyline_private.social_lead_json(skyline_private.social_lead_mine(p_id), true); end $$;

-- Removes a person's details everywhere Social keeps them. The row, its dates and its stage stay for the counts. A student record is never touched.
create or replace function skyline_private.social_lead_forget(p_lead uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads; begin
  update public.social_leads set waiting_since = null where id = p_lead and erased_at is null returning * into l; if l.id is null then return; end if;
  if l.conversation_id is not null then
    update public.notification_deliveries set recipient_email = 'removed@example.invalid', subject = '(removed)', body = '(removed)', html_body = null where hub_message_id in (select id from public.comm_messages where conversation_id = l.conversation_id) and state <> 'pending';
    update public.comm_messages set subject = '', body = '(removed)', to_address = null where conversation_id = l.conversation_id;
    update public.comm_conversations set display_name = 'Removed', email = null, phone = null where id = l.conversation_id; end if;
  update public.social_lead_history set words = '' where lead_id = l.id;
  update public.social_leads set name = 'Removed', phone = null, email = null, guardian_name = null, lost_reason = null, conversation_id = null, may_contact = false, call_on = null, erased_at = now(), updated_at = now() where id = l.id; end $$;
create or replace function public.social_lead_erase(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare l public.social_leads := skyline_private.social_lead_mine(p_id); begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if l.stage = 'enrolling' then raise exception 'This person is enrolling now. Mark them Not interested first.' using errcode = '22023'; end if;
  perform skyline_private.social_lead_forget(l.id); perform skyline_private.social_log('lead_details_removed', l.id::text); return true; end $$;

-- The public side. Nothing here says whether a phone or email is known.
create or replace function public.social_enquiry_page(p_code text default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
-- rule-policy: technical social SOCIAL: fixed; no configurable value.
declare c public.social_campaigns; v_name text := coalesce((select nullif(btrim(s.name), '') from public.cms_settings s where s.tenant_id is not distinct from public.tenant_current() order by s.updated_at desc nulls last limit 1), 'Skyline Institute of Technology'); begin
  if not skyline_private.social_is_on() then return jsonb_build_object('open', false, 'name', v_name); end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce(p_code, '') <> '' then select * into c from public.social_campaigns where code = p_code and tenant_id is not distinct from public.tenant_current(); if c.id is null or c.status = 'stopped' then return jsonb_build_object('open', false, 'name', v_name); end if; end if;
  return jsonb_build_object('open', true, 'name', v_name, 'title', coalesce(nullif(c.answers->>'title', ''), case when c.kind = 'open_day' then c.name end, (select x.name from public.cms_courses x where x.id = c.course_id), 'Ask us about a course'), 'courseId', c.course_id, 'courses', skyline_private.social_open_courses()); end $$;

create or replace function public.social_enquiry_save(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_tenant uuid := public.tenant_current(); c public.social_campaigns; t public.social_post_targets; v_name text := btrim(coalesce(p->>'name', '')); v_phone text := skyline_private.social_phone(p->>'phone'); v_email text := skyline_private.social_email(p->>'email');
  v_id uuid; v_fresh boolean; v_child boolean := (p->>'over18') = 'false'; v_course text := nullif(p->>'courseId', ''); begin
  if not skyline_private.social_is_on() then raise exception 'This page is closed.' using errcode = 'P0002'; end if;
  if length(v_name) < 2 or length(v_name) > 120 or v_name ~ '[<>]|https?:' then raise exception 'Write your name.' using errcode = '22023'; end if;
  if btrim(coalesce(p->>'phone', '')) <> '' and v_phone is null then raise exception 'Write your phone number with its country code, for example +61 400 000 000.' using errcode = '22023'; end if;
  if btrim(coalesce(p->>'email', '')) <> '' and v_email is null then raise exception 'Check your email address.' using errcode = '22023'; end if;
  if v_phone is null and v_email is null then raise exception 'Write your phone number or your email.' using errcode = '22023'; end if;
  if coalesce(p->>'over18', '') not in ('true', 'false') then raise exception 'Tell us if you are 18 or over.' using errcode = '22023'; end if;
  if v_child and length(btrim(coalesce(p->>'guardian', ''))) < 2 then raise exception 'Write your parent''s or guardian''s name, and their phone or email.' using errcode = '22023'; end if;
  if (p->>'consent') is distinct from 'true' then raise exception 'Tick the box so we may contact you.' using errcode = '22023'; end if;
  if v_course is not null and not skyline_private.social_course_open(v_course) then v_course := null; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  select * into c from public.social_campaigns where code = nullif(p->>'code', '') and tenant_id is not distinct from v_tenant and status <> 'stopped';
  select * into t from public.social_post_targets where code = nullif(p->>'from', '') and tenant_id is not distinct from v_tenant;
  if (select count(*) from public.social_consents k join public.social_leads l on l.id = k.lead_id where l.tenant_id is not distinct from v_tenant and (l.phone = v_phone or l.email = v_email) and k.how = 'form' and k.at > now() - interval '1 day') >= 5 then return jsonb_build_object('ok', true); end if;
  select x.lead, x.fresh into v_id, v_fresh from skyline_private.social_lead_put(v_tenant, v_name, v_phone, v_email,
    jsonb_build_object('courseId', v_course, 'campaignId', c.id, 'postId', t.post_id, 'platform', coalesce(t.platform, 'website'), 'over18', not v_child, 'guardian', p->>'guardian'), null) x;
  perform skyline_private.social_consent_given(v_id, 'form', p->>'wording');
  perform skyline_private.social_lead_note(v_id, case when v_fresh then 'enquired' else 'asked_again' end, c.name);
  update public.social_leads set waiting_since = coalesce(waiting_since, now()), last_contact_at = now(), updated_at = now() where id = v_id;
  -- the thank you email: only when there is an email, once a day at most, and never the reason an enquiry fails
  if v_email is not null and not exists (select 1 from public.social_lead_history h where h.lead_id = v_id and h.what = 'thanked' and h.at > now() - interval '1 day') then
    begin
      perform skyline_private.social_message(v_id, 'email', 'Thank you for asking us', 'Hello ' || v_name || E',\n\nThank you for asking about ' || coalesce((select x.name from public.cms_courses x where x.id = coalesce(v_course, c.course_id)), 'our courses') || E'. A person from our team will contact you soon.', null);
      perform skyline_private.social_lead_note(v_id, 'thanked');
    exception when others then null; end; end if;
  return jsonb_build_object('ok', true); end $$;

create or replace function public.social_stop(p_code text) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v uuid; begin select id into v from public.social_leads where stop_code = p_code and p_code ~ '^[0-9a-f]{32}$'; if v is not null then perform skyline_private.social_stop_lead(v, 'link'); end if; return true; end $$;

-- A tapped link that leads to our own enquiry page says which post it came from.
create or replace function public.social_link_open(p_code text) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.social_post_targets; v text; begin
  select * into t from public.social_post_targets where code = p_code and state in ('posting', 'posted', 'unknown') and tenant_id is not distinct from public.tenant_current(); if t.id is null or not skyline_private.social_is_on() then return null; end if;
  select link_url into v from public.social_posts where id = t.post_id; insert into public.social_link_clicks(tenant_id, target_id) values (t.tenant_id, t.id);
  return case when v ~ ('^https://' || replace(public.main_site_host(), '.', '\.') || '/enquire(/[0-9a-f]+)?$') then v || '?from=' || t.code else v end; end $$;

-- Every five minutes: replies and stops that came in, people who enrolled, and details older than 12 months.
create or replace function skyline_private.social_leads_tick() returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_stop integer := 0; v_in integer; v_en integer := 0; v_old integer := 0; begin
  for r in select distinct l.id from public.social_leads l join public.comm_messages m on m.conversation_id = l.conversation_id and m.direction = 'in' where l.may_contact and m.body ~* '^\W*(stop|unsubscribe|opt ?out)\M'
    and m.created_at > (select max(k.at) from public.social_consents k where k.lead_id = l.id and k.kind = 'given') loop perform skyline_private.social_stop_lead(r.id, 'reply'); v_stop := v_stop + 1; end loop;
  update public.social_leads l set waiting_since = case when skyline_private.social_can_contact(l) then coalesce(l.waiting_since, x.at) end, last_contact_at = x.at, updated_at = now()
    from (select m.conversation_id, max(m.created_at) at from public.comm_messages m where m.direction = 'in' group by 1) x where x.conversation_id = l.conversation_id and x.at > l.last_contact_at; get diagnostics v_in = row_count;
  for r in select l.id, l.stage, a.id app, a.status from public.social_leads l cross join lateral skyline_private.social_student(l) s
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      cross join lateral (select e.id, e.status from public.enrollment_applications e where e.student_id = s.id and e.created_at >= l.created_at and e.status not in ('rejected', 'withdrawn') order by (e.status in ('enrolled', 'active', 'completed')) desc, e.created_at desc limit 1) a
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      where l.erased_at is null and l.stage <> 'enrolled' and s.id is not null loop
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if r.status in ('enrolled', 'active', 'completed') then
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      update public.social_leads set stage = 'enrolled', enrolled_at = now(), application_id = r.app, waiting_since = null, call_on = null, lost_reason = null, updated_at = now() where id = r.id; perform skyline_private.social_lead_note(r.id, 'enrolled'); v_en := v_en + 1;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    elsif r.stage <> 'enrolling' then
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      update public.social_leads set stage = 'enrolling', application_id = r.app, waiting_since = null, lost_reason = null, updated_at = now() where id = r.id; perform skyline_private.social_lead_note(r.id, 'enrol'); end if; end loop;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for r in select id from public.social_leads where erased_at is null and last_contact_at < now() - interval '12 months' limit 200 loop perform skyline_private.social_lead_forget(r.id); v_old := v_old + 1; end loop;
  return format('stops %s, replies %s, enrolled %s, details removed %s', v_stop, v_in, v_en, v_old); end $$;
do $tick$ declare d text := pg_get_functiondef('public.social_tick()'::regprocedure); a text := 'if v_due then perform skyline_private.social_dispatch(); end if;'; begin
  if d !~ 'social_leads_tick' then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'social_tick changed: add the leads by hand'; end if;
    d := replace(d, a, a || E'\n  begin v_leads := skyline_private.social_leads_tick(); exception when others then v_leads := ''leads: '' || sqlerrm; end;');
    d := replace(d, 'v_due boolean;', 'v_due boolean; v_leads text;'); d := replace(d, 'sent to work %s'', v_off, v_lost, v_late, v_due)', 'sent to work %s, %s'', v_off, v_lost, v_late, v_due, v_leads)');
    execute d; end if; end $tick$;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and p.proname in ('social_phone', 'social_email', 'social_hash', 'social_stopped', 'social_can_contact', 'social_me', 'social_lead_note', 'social_course_open', 'social_open_courses', 'social_student',
    'social_stop_lead', 'social_consent_given', 'social_lead_put', 'social_message', 'social_lead_json', 'social_lead_mine', 'social_lead_forget', 'social_leads_tick', 'social_lead_options', 'social_leads_list', 'social_lead_get', 'social_lead_save', 'social_lead_step', 'social_lead_send', 'social_lead_erase', 'social_enquiry_page', 'social_enquiry_save', 'social_stop', 'social_link_open', 'social_tick') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'skyline_private' or f.proname = 'social_tick' then null;
    elsif f.proname = 'social_enquiry_save' then execute format('grant execute on function %s to service_role', f.s);
    elsif f.proname in ('social_enquiry_page', 'social_stop', 'social_link_open') then execute format('grant execute on function %s to anon, authenticated', f.s);
    else execute format('grant execute on function %s to authenticated', f.s); end if; end loop; end $g$;
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['social-enquiry']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
