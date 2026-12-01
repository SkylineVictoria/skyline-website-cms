-- ASM-NOTIFY-HOLD + ASM-NOTIFY-ONCE (owner, 2026-12-01: "Hold every assessment_* email AND its in-app notification on hosted by default,
-- independent of testing mode. Released items create the in-app notification at release time. Held list editable on Integrations ›
-- Testing mode, with 'Held for review' (Release / Discard, audited with who and why). 'Assessment available' and due-soon/overdue send at
-- most once per assignment per student email address (not per login or student id), backfilled from what's already sent.").
-- (1) comms_testing_mode.hold_events: event patterns held for review ('*' = any characters); default {assessment_*}. Independent of
--     testing mode (enabled on / off does not matter).
-- (2) asm_notify (the one path of every assessment notification): a held event is stored in asm_held_notifications (no in-app row, no
--     email, no text); reassigned ("Assessment available"), due_soon and overdue go at most once per assignment and email address
--     (asm_notify_once; the login when there is no email), backfilled from the notifications already sent.
-- (3) comms_hold_admin(get | save_events | release | discard): Admin only; a reason is required; each decision records who, when and why.
--     Release creates the in-app notification then (and queues its email, which testing mode still checks); Discard sends nothing.
-- Additive; the senders and every other email are unchanged.

alter table public.comms_testing_mode add column if not exists hold_events text[] not null default array['assessment_*']; -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
comment on column public.comms_testing_mode.hold_events is 'ASM-NOTIFY-HOLD: event patterns held for review (* = any characters), independent of testing mode.';

create table if not exists public.asm_held_notifications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  tenant_id uuid,
  recipient_auth_user uuid not null,
  recipient_role text not null,
  event text not null,
  title text not null,
  body text not null default '',
  email text,
  attempt_id uuid,
  assignment_id uuid,
  status text not null default 'held' check (status in ('held', 'released', 'discarded')), -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  reason text,
  notification_id uuid,
  delivery_id uuid
);
create index if not exists asm_held_notifications_status_idx on public.asm_held_notifications (status, created_at desc);
comment on table public.asm_held_notifications is 'ASM-NOTIFY-HOLD: assessment notifications held for review (Release / Discard with who and why).';

create table if not exists public.asm_notify_once (
  assignment_id uuid not null,
  event text not null,
  recipient_key text not null,
  first_at timestamptz not null default now(),
  primary key (assignment_id, event, recipient_key)
);
comment on table public.asm_notify_once is 'ASM-NOTIFY-ONCE: reassigned / due_soon / overdue at most once per assignment and email address (the login without one).'; -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
alter table public.asm_held_notifications enable row level security;
alter table public.asm_notify_once enable row level security;
revoke all on public.asm_held_notifications, public.asm_notify_once from public, anon, authenticated;

-- backfill: what was already sent counts as sent once
insert into public.asm_notify_once(assignment_id, event, recipient_key, first_at)
select n.assignment_id, n.event, coalesce(nullif(lower(btrim(d.recipient_email)), ''), 'user:' || n.recipient_auth_user::text), min(n.created_at)
  from public.asm_notifications n left join public.notification_deliveries d on d.assessment_event_id = n.id
 where n.event in ('reassigned', 'due_soon', 'overdue') and n.assignment_id is not null and n.recipient_role = 'student' -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
 group by 1, 2, 3
on conflict do nothing;

-- whether an event is held for review
create or replace function public.comms_event_held(p_event text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.comms_testing_mode m, unnest(m.hold_events) h
                  where m.id and p_event like replace(replace(replace(h, '\', '\\'), '_', '\_'), '*', '%'));
$$;
revoke all on function public.comms_event_held(text) from public, anon, authenticated;

create or replace function public.asm_notify(p_user uuid, p_role text, p_event text, p_title text, p_body text, p_email text,
                                             p_attempt uuid default null, p_assignment uuid default null, p_tenant uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_key text;
begin
 if p_user is null then return null; end if;
 -- ASM-NOTIFY-ONCE: "Assessment available", due soon and overdue at most once per assignment and email address (the login without one)
 if p_event in ('reassigned', 'due_soon', 'overdue') and p_assignment is not null then -- rule-policy: technical asm-notify-once ASM-NOTIFY-ONCE (owner 2026-12-01): at most once per assignment and email address; no configurable value.
  v_key := coalesce(nullif(lower(btrim(p_email)), ''), 'user:' || p_user::text);
  insert into public.asm_notify_once(assignment_id, event, recipient_key) values (p_assignment, p_event, v_key) on conflict do nothing;
  if not found then return null; end if;
 end if;
 -- ASM-NOTIFY-HOLD: a held event waits for review (no in-app row, no email); Release creates both then
 if public.comms_event_held('assessment_' || p_event) then
  insert into public.asm_held_notifications(tenant_id, recipient_auth_user, recipient_role, event, title, body, email, attempt_id, assignment_id)
  values (p_tenant, p_user, p_role, p_event, left(p_title, 200), left(coalesce(p_body, ''), 4000), nullif(btrim(p_email), ''), p_attempt, p_assignment);
  return null;
 end if;
 insert into public.asm_notifications(tenant_id, recipient_auth_user, recipient_role, event, title, body, attempt_id, assignment_id)
 values (p_tenant, p_user, p_role, p_event, left(p_title, 200), left(coalesce(p_body, ''), 4000), p_attempt, p_assignment) returning id into v_id;
 if p_email is not null and p_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
  insert into public.notification_deliveries(tenant_id, recipient_user, recipient_email, event, template_source, subject, body, assessment_event_id, next_attempt_at)
  values (p_tenant, p_user, p_email, 'assessment_' || p_event, 'default', left(p_title, 200), coalesce(p_body, ''), v_id, now()); -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
 end if;
 return v_id;
end $$;
revoke all on function public.asm_notify(uuid, text, text, text, text, text, uuid, uuid, uuid) from public, anon, authenticated;

-- the Admin screen (Integrations › Testing mode › Held for review)
create or replace function public.comms_hold_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
language plpgsql security definer set search_path = public as $$
declare v_reason text := nullif(btrim(coalesce(p_data->>'reason', '')), ''); v_name text; h public.asm_held_notifications; v_nid uuid; v_did uuid;
  n integer := 0; v_before text[]; v_after text[];
begin
  if not public.cms_is_admin() then raise exception 'Only an Admin can review held notifications.' using errcode = '42501'; end if;
  insert into public.comms_testing_mode(id) values (true) on conflict (id) do nothing;
  select name into v_name from public.cms_users where auth_user_id = auth.uid() limit 1; -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
  if p_action = 'get' then
    return jsonb_build_object(
      'holdEvents', (select to_jsonb(hold_events) from public.comms_testing_mode where id),
      'counts', coalesce((select jsonb_object_agg(status, c) from (select status, count(*) c from public.asm_held_notifications group by 1) x), '{}'::jsonb), -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
      'held', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'createdAt', x.created_at, 'event', x.event, 'role', x.recipient_role, 'email', x.email,
                 'title', x.title, 'body', x.body, 'assessment', (select s.title from public.asm_assignments a join public.asm_assessments s on s.id = a.assessment_id where a.id = x.assignment_id))
               order by x.created_at desc)
          from (select * from public.asm_held_notifications where status = 'held' order by created_at desc limit least(greatest(coalesce((p_data->>'limit')::int, 200), 1), 1000)) x), '[]'::jsonb), -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
      'decided', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'event', x.event, 'email', x.email, 'title', x.title, 'status', x.status, 'by', x.decided_by_name, 'at', x.decided_at, 'reason', x.reason) order by x.decided_at desc)
          from (select * from public.asm_held_notifications where status <> 'held' order by decided_at desc limit 50) x), '[]'::jsonb)); -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
  end if;
  -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD (owner 2026-12-01): every change and decision needs a reason (who and why are recorded); no configurable value.
  if v_reason is null or length(v_reason) < 3 then raise exception 'Give a reason (at least 3 characters).' using errcode = '22023'; end if;
  if p_action = 'save_events' then
    select hold_events into v_before from public.comms_testing_mode where id;
    select coalesce(array_agg(distinct btrim(x)) filter (where btrim(x) <> ''), '{}') into v_after from jsonb_array_elements_text(coalesce(p_data->'holdEvents', '[]'::jsonb)) x;
    if exists (select 1 from unnest(v_after) e where e !~ '^[a-z0-9_*]{1,80}$') then raise exception 'An event pattern may use letters, digits, _ and * only.' using errcode = '22023'; end if;
    update public.comms_testing_mode set hold_events = v_after, updated_by = auth.uid(), updated_at = now() where id;
    insert into public.comms_testing_mode_audit(actor, actor_name, reason, before, after)
    values (auth.uid(), v_name, v_reason, jsonb_build_object('hold_events', v_before), jsonb_build_object('hold_events', v_after));
    return jsonb_build_object('ok', true, 'holdEvents', to_jsonb(v_after));
  elsif p_action in ('release', 'discard') then
    for h in select * from public.asm_held_notifications
              where id in (select x::uuid from jsonb_array_elements_text(coalesce(p_data->'ids', '[]'::jsonb)) x) and status = 'held' for update loop -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
      v_nid := null; v_did := null;
      if p_action = 'release' then
        insert into public.asm_notifications(tenant_id, recipient_auth_user, recipient_role, event, title, body, attempt_id, assignment_id)
        values (h.tenant_id, h.recipient_auth_user, h.recipient_role, h.event, h.title, h.body, h.attempt_id, h.assignment_id) returning id into v_nid;
        if h.email is not null and h.email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
          insert into public.notification_deliveries(tenant_id, recipient_user, recipient_email, event, template_source, subject, body, assessment_event_id, next_attempt_at)
          values (h.tenant_id, h.recipient_auth_user, h.email, 'assessment_' || h.event, 'default', h.title, h.body, v_nid, now()) returning id into v_did; -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
        end if;
      end if;
      update public.asm_held_notifications set status = case p_action when 'release' then 'released' else 'discarded' end, -- rule-policy: technical asm-notify-hold ASM-NOTIFY-HOLD / ASM-NOTIFY-ONCE (owner 2026-12-01): assessment notifications held for review, once per assignment and address; no configurable value.
        decided_by = auth.uid(), decided_by_name = v_name, decided_at = now(), reason = v_reason, notification_id = v_nid, delivery_id = v_did
       where id = h.id;
      n := n + 1;
    end loop;
    return jsonb_build_object('ok', true, case p_action when 'release' then 'released' else 'discarded' end, n);
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;
revoke all on function public.comms_hold_admin(text, jsonb) from public, anon;
grant execute on function public.comms_hold_admin(text, jsonb) to authenticated;
