-- PAYMENT-CHARTS 1/5 (owner 2026-12-09: "implement the client's payment charts in full"; SLIT CRM charts 01-05F of 9 Dec 2026, owner
-- decisions of 9 Dec win where they differ). Roles and approvals shared by every chart.
-- Roles (real permissions): Admin = cms_users.role 'Admin'; RTO Manager = cms_users.rto_manager (the existing flag); CEO =
-- cms_permissions 'finance.ceo'; Accountant = cms_permissions 'finance.accountant' (both on an Admin login, granted on Users). Switch view
-- never approves or pays (finance_role is false there).
-- finance_approvals: one row per approval step of a subject (a library plan, a variation, a credit note, a refund, a write-off, a fee type,
-- a waiver, ...), in rounds (a returned request is resubmitted as a new round). A step is decided by its role (rto_manager, ceo, or
-- rto_or_ceo); the decision keeps the approver's name, the role acted as, the time and the comments. finance.no_self_approval (OFF while
-- testing) stops a requester approving their own request. Approvers are emailed a CRM review link (finance.approval_emails).
-- AVETMISS impact: none (fees are not NAT data).
begin;

do $$ begin
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): registers the approval settings; SLIT changes them on Business Rules.
  perform public.business_rule_add_setting('finance.no_self_approval', 'Finance approvals: a requester cannot approve their own request', 'Finance & Payments', 'finance', 'approvals', 'boolean',
    'false'::jsonb, '{}'::jsonb, 'Yes: the person who asked for an approval (library plan, variation, credit note, refund, write-off, waiver) cannot approve it. Off while one account holds every role for testing.');
  perform public.business_rule_add_setting('finance.approval_emails', 'Finance approvals: email the approvers', 'Finance & Payments', 'finance', 'approvals', 'boolean',
    'true'::jsonb, '{}'::jsonb, 'Yes: each pending approval step is emailed to the people who hold its role, with a link to review it in the CMS.');
  perform public.business_rule_add_setting('finance.internal_closures', 'Payment deadlines: internal closure days', 'Finance & Payments', 'finance', 'payment_plan', 'json',
    '[]'::jsonb, '{}'::jsonb, 'Days SLIT is closed (a list of dates, YYYY-MM-DD). Like weekends and Victorian public holidays, they are not working days when payment warning deadlines are counted.');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 1. Roles
-- Money in messages: a negative amount reads -$100.00 (not $-100.00).
create or replace function public.payment_money(p_cents bigint) returns text
language sql immutable as $$ select case when coalesce(p_cents, 0) < 0 then '-' else '' end || '$' || to_char(abs(coalesce(p_cents, 0)) / 100.0, 'FM999,999,990.00') $$;

-- CEO and Accountant are permissions of an Admin login (cms_permissions), next to the existing aXcelerate import permission.
alter table public.cms_permissions drop constraint if exists cms_permissions_permission_check;
alter table public.cms_permissions add constraint cms_permissions_permission_check check (permission in ('axcelerate.import', 'finance.ceo', 'finance.accountant'));
-- Finance emails to staff (approvals, alerts, the daily reports) belong to no application: their events start with finance_.
alter table public.notification_deliveries drop constraint if exists notification_deliveries_subject_ref;
alter table public.notification_deliveries add constraint notification_deliveries_subject_ref check (application_id is not null or support_ticket_id is not null
  or booking_id is not null or assessment_event_id is not null or event like 'support_ticket%' or hub_message_id is not null or event like 'ops\_%'
  or event like 'intake\_group%' or event like 'finance\_%') not valid;

/** Does the signed-in staff member hold a finance role? Never in Switch view (owner 2026-12-09: "Switch view can't approve or pay"). */
create or replace function public.finance_role(p_role text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or public.admin_view_current() is not null then return false; end if;
  return case p_role
    when 'admin' then coalesce(public.cms_is_admin(), false)
    when 'rto_manager' then coalesce(public.cms_is_rto_manager(), false)
    when 'ceo' then coalesce(public.cms_has_permission('finance.ceo'), false)
    when 'accountant' then coalesce(public.cms_has_permission('finance.accountant'), false)
    when 'rto_or_ceo' then coalesce(public.cms_is_rto_manager(), false) or coalesce(public.cms_has_permission('finance.ceo'), false)
    else false end;
end $$;

/** Any finance role (reads of the finance screens). Admins, RTO Managers, CEO and Accountant. */
create or replace function public.finance_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
$$;

/** Raises 42501 unless the caller holds one of the roles (Switch view never does). */
create or replace function public.finance_require(p_roles text[], p_what text) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view cannot %. Go back to your own account.', p_what using errcode = '42501'; end if;
  foreach r in array p_roles loop
    if public.finance_role(r) then return r; end if;
  end loop;
  raise exception 'Only the % can %.', array_to_string(array(select public.finance_role_label(x) from unnest(p_roles) x), ' or '), p_what using errcode = '42501';
end $$;

/** Working days for payment deadlines: Monday to Friday, not a Victorian public holiday (hr.public_holidays, synced) and not an internal
 *  closure (finance.internal_closures, a list of YYYY-MM-DD dates). */
create or replace function public.finance_working_day(p_day date) returns boolean
language sql stable security definer set search_path = public, hr as $$
  select extract(isodow from p_day) < 6 and not public.rto_holiday_on(p_day)
     and not (to_char(p_day, 'YYYY-MM-DD') in (select jsonb_array_elements_text(coalesce(public.rule_json('finance.internal_closures', '[]'::jsonb), '[]'::jsonb))));
$$;

create or replace function public.payment_add_working_days(p_day date, p_n integer) returns date
language plpgsql stable security definer set search_path = public, hr as $$
declare d date := p_day; n integer := 0;
begin
  while n < greatest(p_n, 0) loop
    d := d + 1;
    if public.finance_working_day(d) then n := n + 1; end if;
  end loop;
  return d;
end $$;

/** Working days after p_from up to and including p_to (0 when p_to is not later). */
create or replace function public.finance_working_days_between(p_from date, p_to date) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from generate_series(p_from + 1, p_to, interval '1 day') g where p_to > p_from and public.finance_working_day(g::date);
$$;

create or replace function public.finance_my_roles() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('admin', public.finance_role('admin'), 'rtoManager', public.finance_role('rto_manager'), 'ceo', public.finance_role('ceo'),
    'accountant', public.finance_role('accountant'), 'switchView', public.admin_view_current() is not null,
    'noSelfApproval', public.rule_bool('finance.no_self_approval', false));
$$;

create or replace function public.finance_role_label(p_role text) returns text
language sql immutable as $$
  select case p_role when 'admin' then 'Admin' when 'rto_manager' then 'RTO Manager' when 'ceo' then 'CEO' when 'accountant' then 'Accountant'
    when 'rto_or_ceo' then 'RTO Manager or CEO' else p_role end;
$$;

/** The emails of the active staff who hold a role (for approval and finance notices). */
create or replace function public.finance_role_emails(p_role text) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct lower(btrim(u.email))) filter (where coalesce(btrim(u.email), '') <> ''), '{}')
  from public.cms_users u
  where u.status = 'Active' and u.auth_user_id is not null and (
    (p_role = 'admin' and u.role = 'Admin')
    or (p_role in ('rto_manager', 'rto_or_ceo') and u.rto_manager)
    or (p_role in ('ceo', 'rto_or_ceo', 'accountant') and u.role = 'Admin' and exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id
          and p.permission = case when p_role = 'accountant' then 'finance.accountant' else 'finance.ceo' end)));
$$;

/** Queues a staff email to every holder of a role (one per address). */
create or replace function public.finance_notify_role(p_role text, p_event text, p_subject text, p_body text) returns integer
language plpgsql security definer set search_path = public as $$
declare v_to text; n integer := 0;
begin
  foreach v_to in array public.finance_role_emails(p_role) loop
    insert into public.notification_deliveries(recipient_email, event, template_source, subject, body, html_body, signing)
    values (v_to, left(p_event, 120), 'default', left(p_subject, 250), p_body, public.email_html_wrap(null, left(p_subject, 250), p_body), false);
    n := n + 1;
  end loop;
  return n;
end $$;

/** Users › Finance roles (Admins): CEO and Accountant on an Admin login. The RTO Manager flag keeps its own toggle. */
create or replace function public.finance_role_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); u public.cms_users; v_perm text;
begin
  if not public.finance_role('admin') then raise exception 'Admins only.' using errcode = '42501'; end if;
  if p_action = 'get' then
    select * into u from public.cms_users where id = d->>'userId';
    if u.id is null then raise exception 'User not found.' using errcode = 'P0002'; end if;
    return jsonb_build_object('userId', u.id, 'isAdmin', u.role = 'Admin', 'hasLogin', u.auth_user_id is not null, 'rtoManager', u.rto_manager,
      'ceo', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission = 'finance.ceo'),
      'accountant', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission = 'finance.accountant'));
  elsif p_action = 'set' then
    select * into u from public.cms_users where id = d->>'userId' for update;
    if u.id is null then raise exception 'User not found.' using errcode = 'P0002'; end if;
    v_perm := case d->>'role' when 'ceo' then 'finance.ceo' when 'accountant' then 'finance.accountant' end;
    if v_perm is null then raise exception 'Choose CEO or Accountant.' using errcode = '22023'; end if;
    if u.auth_user_id is null then raise exception 'This user has no login yet: send the sign-in link first.' using errcode = '22023'; end if;
    -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): finance roles sit on an Admin login (cms_has_permission requires Admin).
    if u.role <> 'Admin' and coalesce((d->>'value')::boolean, false) then raise exception 'CEO and Accountant are given to Admin users.' using errcode = '22023'; end if;
    if coalesce((d->>'value')::boolean, false) then
      insert into public.cms_permissions(user_id, permission, granted_by) values (u.auth_user_id, v_perm, auth.uid()) on conflict do nothing;
    else
      delete from public.cms_permissions where user_id = u.auth_user_id and permission = v_perm;
    end if;
    return public.finance_role_admin('get', jsonb_build_object('userId', u.id));
  end if;
  raise exception 'Unknown action %', p_action using errcode = '22023';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- 2. Approvals
create table if not exists public.finance_approvals (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('plan_template', 'plan_variation', 'credit_note', 'refund', 'write_off', 'write_off_reversal',
    'debt_release', 'external_referral', 'fee_type', 'fee_charge', 'fee_waiver', 'fee_reversal', 'credit_transfer')),
  subject_id uuid not null,
  action text not null default 'approve' check (char_length(action) between 1 and 40),
  round integer not null default 1,
  step smallint not null check (step between 1 and 5),
  role text not null check (role in ('rto_manager', 'ceo', 'rto_or_ceo')),
  status text not null check (status in ('waiting', 'pending', 'approved', 'rejected', 'returned', 'cancelled')),
  summary text check (summary is null or char_length(summary) <= 2000),
  link text check (link is null or char_length(link) <= 500),
  requested_by uuid,
  requested_by_name text,
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_by_name text,
  decided_role text,
  comments text check (comments is null or char_length(comments) <= 2000),
  decided_at timestamptz,
  unique (subject_type, subject_id, round, step)
);
create index if not exists finance_approvals_pending_idx on public.finance_approvals(status, role) where status = 'pending';
create index if not exists finance_approvals_subject_idx on public.finance_approvals(subject_type, subject_id);
alter table public.finance_approvals enable row level security;
revoke all on public.finance_approvals from anon, authenticated;
grant select on public.finance_approvals to authenticated;
drop policy if exists finance_approvals_staff_read on public.finance_approvals;
create policy finance_approvals_staff_read on public.finance_approvals for select to authenticated using (public.finance_staff());
select public.admin_view_attach('public.finance_approvals');

/** Starts an approval round for a subject: earlier open steps are cancelled; the first step is pending, the rest wait. Emails step 1. */
create or replace function public.finance_approval_request(p_type text, p_id uuid, p_action text, p_roles text[], p_summary text, p_link text) returns integer
language plpgsql security definer set search_path = public as $$
declare v_round integer; k integer;
begin
  if p_roles is null or cardinality(p_roles) = 0 then raise exception 'An approval needs at least one approver role.' using errcode = '22023'; end if;
  update public.finance_approvals set status = 'cancelled' where subject_type = p_type and subject_id = p_id and status in ('pending', 'waiting');
  select coalesce(max(round), 0) + 1 into v_round from public.finance_approvals where subject_type = p_type and subject_id = p_id;
  for k in 1..cardinality(p_roles) loop
    insert into public.finance_approvals(subject_type, subject_id, action, round, step, role, status, summary, link, requested_by, requested_by_name)
    values (p_type, p_id, p_action, v_round, k, p_roles[k], case when k = 1 then 'pending' else 'waiting' end, left(p_summary, 2000), left(p_link, 500),
            auth.uid(), public.payment_staff_name());
  end loop;
  perform public.finance_approval_email(p_type, p_id, v_round, 1);
  return v_round;
end $$;

create or replace function public.finance_approval_email(p_type text, p_id uuid, p_round integer, p_step integer) returns void
language plpgsql security definer set search_path = public as $$
declare a public.finance_approvals; v_body text;
begin
  if not public.rule_bool('finance.approval_emails', true) then return; end if;
  select * into a from public.finance_approvals where subject_type = p_type and subject_id = p_id and round = p_round and step = p_step;
  if a.id is null then return; end if;
  v_body := format(E'An approval is waiting for the %s.\n\n%s\n\nRequested by %s on %s.\n\nReview it in the CRM: %s',
    public.finance_role_label(a.role), coalesce(a.summary, ''), coalesce(a.requested_by_name, 'Staff'),
    to_char(a.requested_at at time zone 'Australia/Melbourne', 'DD/MM/YYYY HH24:MI'),
    public.support_site_origin() || coalesce(a.link, '/admin/finance/payments?view=approvals'));
  perform public.finance_notify_role(a.role, 'finance_approval_' || p_type, 'Approval needed: ' || left(coalesce(a.summary, p_type), 180), v_body);
end $$;

/** The current state of a subject's approvals (latest round first), for the pages. */
create or replace function public.finance_approval_json(p_type text, p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'round', a.round, 'step', a.step, 'action', a.action, 'role', a.role, 'roleLabel', public.finance_role_label(a.role),
      'status', a.status, 'summary', a.summary, 'requestedBy', a.requested_by_name, 'requestedAt', a.requested_at, 'decidedBy', a.decided_by_name,
      'decidedRole', public.finance_role_label(a.decided_role), 'comments', a.comments, 'decidedAt', a.decided_at) order by a.round desc, a.step), '[]'::jsonb)
  from public.finance_approvals a where a.subject_type = p_type and a.subject_id = p_id;
$$;

/** Dispatcher: a subject reacts to its approval decisions in public.finance_decided_<subject type>(id, action, outcome, next role), where
 *  outcome is step_approved (next step pending), approved (all steps), rejected or returned. Types without a handler just keep the record. */
create or replace function public.finance_subject_decided(p_type text, p_id uuid, p_action text, p_outcome text, p_next_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_type !~ '^[a-z_]+$' then raise exception 'Unknown approval subject %', p_type using errcode = '22023'; end if;
  if to_regprocedure(format('public.finance_decided_%s(uuid,text,text,text)', p_type)) is not null then
    execute format('select public.finance_decided_%s($1, $2, $3, $4)', p_type) using p_id, p_action, p_outcome, p_next_role;
  end if;
end $$;

/**
 * Decides a pending approval step: approve, reject or return (comments required to reject or return). The caller must hold the step's
 * role (the role acted as is stored); finance.no_self_approval stops the requester deciding; Switch view never decides.
 */
create or replace function public.finance_approval_decide(p_approval uuid, p_decision text, p_comments text default null, p_role text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.finance_approvals; v_role text; v_next public.finance_approvals; v_comments text := nullif(btrim(coalesce(p_comments, '')), '');
begin
  if public.admin_view_current() is not null then raise exception 'Switch view cannot approve. Go back to your own account.' using errcode = '42501'; end if;
  select * into a from public.finance_approvals where id = p_approval for update;
  if a.id is null then raise exception 'Approval not found.' using errcode = 'P0002'; end if;
  if a.status <> 'pending' then raise exception 'This approval is already %.', a.status using errcode = '22023'; end if;
  if coalesce(p_decision, '') not in ('approve', 'reject', 'return') then raise exception 'Choose approve, reject or return.' using errcode = '22023'; end if;
  if p_decision <> 'approve' and v_comments is null then raise exception 'Enter a comment for the person who asked.' using errcode = '22023'; end if;
  -- The role acted as: the one asked for when it fits the step, else the step's own (an RTO Manager or CEO step takes either).
  v_role := case when a.role = 'rto_or_ceo' then case when p_role in ('rto_manager', 'ceo') and public.finance_role(p_role) then p_role
                                                     when public.finance_role('ceo') then 'ceo' when public.finance_role('rto_manager') then 'rto_manager' end
                 when public.finance_role(a.role) then a.role end;
  if v_role is null then raise exception 'This approval needs the %.', public.finance_role_label(a.role) using errcode = '42501'; end if;
  if public.rule_bool('finance.no_self_approval', false) and a.requested_by = auth.uid() then
    raise exception 'You asked for this approval: another % decides it.', public.finance_role_label(a.role) using errcode = '42501';
  end if;
  update public.finance_approvals set status = case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'returned' end,
    decided_by = auth.uid(), decided_by_name = public.payment_staff_name(), decided_role = v_role, comments = left(v_comments, 2000), decided_at = now()
  where id = a.id;
  if p_decision = 'approve' then
    select * into v_next from public.finance_approvals where subject_type = a.subject_type and subject_id = a.subject_id and round = a.round and step = a.step + 1;
    if v_next.id is not null then
      update public.finance_approvals set status = 'pending' where id = v_next.id;
      perform public.finance_subject_decided(a.subject_type, a.subject_id, a.action, 'step_approved', v_next.role);
      perform public.finance_approval_email(a.subject_type, a.subject_id, a.round, a.step + 1);
    else
      perform public.finance_subject_decided(a.subject_type, a.subject_id, a.action, 'approved', null);
    end if;
  else
    update public.finance_approvals set status = 'cancelled' where subject_type = a.subject_type and subject_id = a.subject_id and round = a.round and status = 'waiting';
    perform public.finance_subject_decided(a.subject_type, a.subject_id, a.action, case p_decision when 'reject' then 'rejected' else 'returned' end, null);
  end if;
  return jsonb_build_object('id', a.id, 'subjectType', a.subject_type, 'subjectId', a.subject_id, 'decision', p_decision, 'role', v_role);
end $$;

/** Pending steps the signed-in person may decide (Finance › Payments › Approvals), plus what they asked for themselves. */
create or replace function public.finance_approval_queue(p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.finance_staff() then raise exception 'Finance staff only.' using errcode = '42501'; end if;
  return jsonb_build_object('roles', public.finance_my_roles(),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'subjectType', a.subject_type, 'subjectId', a.subject_id, 'action', a.action, 'step', a.step,
        'role', a.role, 'roleLabel', public.finance_role_label(a.role), 'summary', a.summary, 'link', a.link, 'requestedBy', a.requested_by_name, 'requestedAt', a.requested_at,
        'mine', a.requested_by = auth.uid(), 'canDecide', public.finance_role(a.role) and not (public.rule_bool('finance.no_self_approval', false) and a.requested_by = auth.uid()))
        order by a.requested_at)
      from public.finance_approvals a where a.status = 'pending'), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(x order by x->>'decidedAt' desc) from (select jsonb_build_object('id', a.id, 'subjectType', a.subject_type, 'subjectId', a.subject_id,
        'action', a.action, 'status', a.status, 'summary', a.summary, 'link', a.link, 'decidedBy', a.decided_by_name, 'decidedRole', public.finance_role_label(a.decided_role),
        'comments', a.comments, 'decidedAt', a.decided_at) x
      from public.finance_approvals a where a.status in ('approved', 'rejected', 'returned') order by a.decided_at desc limit 50) y), '[]'::jsonb));
end $$;

revoke all on function public.finance_require(text[], text), public.finance_working_day(date), public.finance_working_days_between(date, date) from public, anon;
grant execute on function public.finance_require(text[], text), public.finance_working_day(date), public.finance_working_days_between(date, date) to authenticated;
revoke all on function public.finance_role(text), public.finance_staff(), public.finance_my_roles(), public.finance_role_emails(text), public.finance_notify_role(text, text, text, text),
  public.finance_approval_request(text, uuid, text, text[], text, text), public.finance_approval_email(text, uuid, integer, integer), public.finance_approval_json(text, uuid),
  public.finance_subject_decided(text, uuid, text, text, text), public.finance_role_admin(text, jsonb), public.finance_approval_decide(uuid, text, text, text),
  public.finance_approval_queue(jsonb) from public, anon;
revoke all on function public.finance_role_emails(text), public.finance_notify_role(text, text, text, text), public.finance_approval_request(text, uuid, text, text[], text, text),
  public.finance_approval_email(text, uuid, integer, integer), public.finance_subject_decided(text, uuid, text, text, text) from authenticated;
grant execute on function public.finance_role(text), public.finance_staff(), public.finance_my_roles(), public.finance_approval_json(text, uuid), public.finance_role_admin(text, jsonb),
  public.finance_approval_decide(uuid, text, text, text), public.finance_approval_queue(jsonb) to authenticated;

commit;
