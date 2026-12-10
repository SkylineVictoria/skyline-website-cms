-- INTAKE-GROUP-WELCOME-ONCE (owner, 2026-12-01: "an invite must be sent only once per student per group, no matter how many times
-- aXcelerate re-imports or re-places them (dedupe on student email + group, record the send, skip if already sent)").
-- Cause (hosted, read-only 2026-12-01): one student mailbox got the same "Welcome to BSB80120 · Dec 2025" 23 times. 14 sends followed a
-- purge (admin_student_purge) and re-import: a new student record, a new intake enrolment, intake_enrolments_group_sync invited the "new"
-- member. The rest followed later updates of the same enrolment: intake_group_invite marks a member invited (whatsapp_invited_at) only
-- when the group has a WhatsApp link, and no active group has one, so every update re-invited.
-- (1) intake_group_welcome_sent: one row per group (the title the student sees, "BSB80120 · Dec 2025"), channel and address (email
--     lower-case, phone digits); the first send is recorded, a later automatic welcome to the same address is skipped (delivery status
--     already_invited). Backfilled from every welcome already queued or sent.
-- (2) intake_group_invite leaves out members whose address already has the group's welcome (unless an admin forces it: a new WhatsApp
--     link, the Invite button); intake_group_queue records each welcome and, as the last guard, skips an automatic one already sent.
-- Additive; no row is deleted. Admin-forced sends still go and are recorded.

create table if not exists public.intake_group_welcome_sent (
  group_key text not null,
  channel text not null check (channel in ('email', 'sms')),
  address_norm text not null,
  intake_id uuid,
  person_kind text,
  person_id uuid,
  message_id uuid,
  first_sent_at timestamptz not null default now(),
  last_forced_at timestamptz,
  primary key (group_key, channel, address_norm)
);
comment on table public.intake_group_welcome_sent is 'INTAKE-GROUP-WELCOME-ONCE: the class-group welcome sent once per group (title), channel and address.';
alter table public.intake_group_welcome_sent enable row level security;
revoke all on public.intake_group_welcome_sent from public, anon, authenticated;

-- the group's identity as the student sees it (survives an intake or student being deleted and made again)
create or replace function public.intake_group_welcome_key(p_intake uuid) returns text
language sql stable security definer set search_path = public as $$
  select lower(btrim(public.intake_group_title(p_intake)));
$$;
create or replace function public.intake_group_address_norm(p_channel text, p_address text) returns text
language sql immutable as $$
  select case when p_channel = 'email' then nullif(lower(btrim(p_address)), '')
              else nullif(regexp_replace(coalesce(p_address, ''), '[^0-9]', '', 'g'), '') end;
$$;
revoke all on function public.intake_group_welcome_key(uuid) from public, anon, authenticated;

alter table public.intake_group_deliveries drop constraint if exists intake_group_deliveries_status_check;
alter table public.intake_group_deliveries add constraint intake_group_deliveries_status_check
  check (status = any (array['queued', 'skipped', 'not_connected', 'already_invited'])); -- rule-policy: technical intake-group-welcome-once INTAKE-GROUP-WELCOME-ONCE (owner 2026-12-01): the class-group welcome once per group and address; no configurable value.

-- backfill: every welcome already queued or sent (email from the delivery log, by its subject; texts from the group deliveries)
insert into public.intake_group_welcome_sent(group_key, channel, address_norm, first_sent_at)
select lower(btrim(regexp_replace(nd.subject, '^Welcome to ', ''))), 'email', public.intake_group_address_norm('email', nd.recipient_email), min(nd.created_at)
  from public.notification_deliveries nd
 where nd.event = 'intake_group_invite' and public.intake_group_address_norm('email', nd.recipient_email) is not null
 group by 1, 3
on conflict do nothing;
insert into public.intake_group_welcome_sent(group_key, channel, address_norm, intake_id, person_kind, person_id, message_id, first_sent_at)
select distinct on (public.intake_group_welcome_key(m.intake_id), public.intake_group_address_norm('sms', d.to_address))
       public.intake_group_welcome_key(m.intake_id), 'sms', public.intake_group_address_norm('sms', d.to_address), m.intake_id, d.person_kind, d.person_id, m.id, m.created_at
  from public.intake_group_deliveries d join public.intake_group_messages m on m.id = d.message_id
 where m.kind = 'invite' and d.channel = 'sms' and d.status = 'queued' and public.intake_group_address_norm('sms', d.to_address) is not null -- rule-policy: technical intake-group-welcome-once INTAKE-GROUP-WELCOME-ONCE (owner 2026-12-01): the class-group welcome once per group and address; no configurable value.
   and public.intake_group_welcome_key(m.intake_id) is not null
 order by 1, 3, m.created_at
on conflict do nothing;

create or replace function public.intake_group_invite(p_intake uuid, p_people jsonb DEFAULT NULL::jsonb, p_force boolean DEFAULT false) -- rule-policy: technical intake-group-welcome-once INTAKE-GROUP-WELCOME-ONCE (owner 2026-12-01): the class-group welcome once per group and address; no configurable value.
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.intake_groups; v_people jsonb; v_body text; v_key text;
begin
  select * into g from public.intake_groups where intake_id = p_intake;
  if g.intake_id is null or g.status <> 'active' or (not g.welcome_enabled and not p_force) then return 0; end if; -- rule-policy: technical intake-group-welcome-once INTAKE-GROUP-WELCOME-ONCE (owner 2026-12-01): the class-group welcome once per group and address; no configurable value.
  v_key := public.intake_group_welcome_key(p_intake);
  -- INTAKE-GROUP-WELCOME-ONCE: an automatic welcome leaves out everyone whose email already had this group's welcome
  select jsonb_agg(jsonb_build_object('kind', m.person_kind, 'id', m.person_id)) into v_people
    from public.intake_group_members m
   where m.intake_id = p_intake and m.active and not m.whatsapp_joined
     and (p_force or m.whatsapp_invited_at is null)
     and (p_force or not exists (select 1 from public.intake_group_welcome_sent w, public.intake_group_contact(m.person_kind, m.person_id) ct
                                  where w.group_key = v_key and w.channel = 'email' and w.address_norm = public.intake_group_address_norm('email', ct.email)))
     and (p_people is null or exists (select 1 from jsonb_array_elements(p_people) x where x->>'kind' = m.person_kind and (x->>'id')::uuid = m.person_id));
  if v_people is null then return 0; end if;
  v_body := 'Welcome to ' || public.intake_group_title(p_intake) || ' at SLIT.'
    || case when g.m365_address is not null then E'\n\nYour class email group: ' || g.m365_address || ' (everyone in the class gets what is sent there).' else '' end
    || case when g.whatsapp_invite_link is not null then E'\n\nJoin the class WhatsApp group: ' || g.whatsapp_invite_link else '' end;
  perform set_config('intake_group.forced_invite', case when p_force then 'on' else '' end, true);
  perform public.intake_group_queue(p_intake, 'invite', array['email', 'sms'], 'Welcome to ' || public.intake_group_title(p_intake), v_body, v_people, 'SLIT');
  perform set_config('intake_group.forced_invite', '', true);
  if g.whatsapp_invite_link is not null then
    update public.intake_group_members m set whatsapp_invited_at = now()
     where m.intake_id = p_intake and exists (select 1 from jsonb_array_elements(v_people) x where x->>'kind' = m.person_kind and (x->>'id')::uuid = m.person_id);
  end if;
  return jsonb_array_length(v_people);
end $function$;

create or replace function public.intake_group_queue(p_intake uuid, p_kind text, p_channels text[], p_subject text, p_body text, p_people jsonb DEFAULT NULL::jsonb, p_sender_name text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.intake_groups; v_msg uuid; m record; ct record; v_del uuid; v_req bigint; v_sms_ok boolean;
  v_key text; v_forced boolean := coalesce(current_setting('intake_group.forced_invite', true), '') = 'on'; v_new boolean;
begin
  select * into g from public.intake_groups where intake_id = p_intake;
  if g.intake_id is null then raise exception 'Group not found.' using errcode = 'P0002'; end if;
  v_sms_ok := (public.comm_channel_secret('sms') is not null);
  if p_kind = 'invite' then v_key := public.intake_group_welcome_key(p_intake); end if;
  insert into public.intake_group_messages(intake_id, kind, channels, subject, body, sender_name)
    values (p_intake, p_kind, p_channels, p_subject, p_body,
            coalesce(p_sender_name, (select name from public.cms_users where auth_user_id = auth.uid()), 'SLIT'))
    returning id into v_msg;
  for m in select * from public.intake_group_members gm where gm.intake_id = p_intake and gm.active
             and (p_people is null or exists (select 1 from jsonb_array_elements(p_people) x
                   where x->>'kind' = gm.person_kind and (x->>'id')::uuid = gm.person_id)) loop
    select * into ct from public.intake_group_contact(m.person_kind, m.person_id);
    if 'email' = any(p_channels) then
      if ct.email is null then
        insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, status) values (v_msg, m.person_kind, m.person_id, 'email', 'skipped');
      else
        v_new := true;
        if v_key is not null then
          -- INTAKE-GROUP-WELCOME-ONCE: record the welcome; an automatic one to an address that already had it is skipped
          insert into public.intake_group_welcome_sent(group_key, channel, address_norm, intake_id, person_kind, person_id, message_id)
          values (v_key, 'email', public.intake_group_address_norm('email', ct.email), p_intake, m.person_kind, m.person_id, v_msg)
          on conflict (group_key, channel, address_norm) do update set last_forced_at = now() where v_forced;
          v_new := found;
        end if;
        if not v_new then
          insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, to_address, status) values (v_msg, m.person_kind, m.person_id, 'email', ct.email, 'already_invited');
        else
          insert into public.notification_deliveries(tenant_id, recipient_email, event, template_source, subject, body)
            values (null, ct.email, 'intake_group_' || p_kind, 'default', coalesce(nullif(btrim(p_subject), ''), public.intake_group_title(p_intake)), p_body) -- rule-policy: technical intake-group-welcome-once INTAKE-GROUP-WELCOME-ONCE (owner 2026-12-01): the class-group welcome once per group and address; no configurable value.
            returning id into v_del;
          insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, to_address, email_delivery_id)
            values (v_msg, m.person_kind, m.person_id, 'email', ct.email, v_del);
        end if;
      end if;
    end if;
    if 'sms' = any(p_channels) then
      if ct.phone is null or m.sms_opt_out or not g.sms_enabled then
        insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, to_address, status)
          values (v_msg, m.person_kind, m.person_id, 'sms', ct.phone, 'skipped');
      elsif not v_sms_ok then
        insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, to_address, status)
          values (v_msg, m.person_kind, m.person_id, 'sms', ct.phone, 'not_connected');
      else
        v_new := true;
        if v_key is not null and public.intake_group_address_norm('sms', ct.phone) is not null then
          insert into public.intake_group_welcome_sent(group_key, channel, address_norm, intake_id, person_kind, person_id, message_id)
          values (v_key, 'sms', public.intake_group_address_norm('sms', ct.phone), p_intake, m.person_kind, m.person_id, v_msg)
          on conflict (group_key, channel, address_norm) do update set last_forced_at = now() where v_forced;
          v_new := found;
        end if;
        if not v_new then
          insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, to_address, status)
            values (v_msg, m.person_kind, m.person_id, 'sms', ct.phone, 'already_invited');
        else
          v_req := public.comm_channel_post('sms', ct.phone, left(p_body, 1600), 'intake_group:' || v_msg);
          insert into public.intake_group_deliveries(message_id, person_kind, person_id, channel, to_address, provider_request_id)
            values (v_msg, m.person_kind, m.person_id, 'sms', ct.phone, v_req);
        end if;
      end if;
    end if;
  end loop;
  return v_msg;
end $function$;
