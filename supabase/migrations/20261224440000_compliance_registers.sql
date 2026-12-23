-- COMPLIANCE-MODULE section 5 (owner 2026-12-23): Compliance › Registers.
-- Existing registers keep their tables and database rules (governance_items: risks, improvements, conflicts of interest;
-- compliance_cases: complaints and appeals); this file adds what the Registers tab needs:
--   * writes through checked functions: an Admin or RTO Manager changes a register, the CEO reads, Switch view never changes anything
--     (the older Admin access of other screens stays as it was); RTO Managers and the CEO can now read these registers;
--   * improvements: closing one sets a "did it work?" check 30 days later (calendar + email to the person who closed it); the answer
--     Yes closes the check, No opens a follow-up improvement linked to the first; an improvement can say what it came from (a resolved
--     complaint, a high risk, an audit finding or a failed check), always added by staff;
--   * Student wellbeing (new): only Student Support (a permission an Admin grants on Users) and Admins see it; no medical detail beyond
--     what is needed; a critical incident links to its case; the list says when the student is under 18 (never the date of birth);
--   * Third parties (new): who does what for SLIT, the agreement file and dates, who monitors it, last and next review; an agent is the
--     existing agency record (its name and agreement dates are read from it, never copied);
--   * a history of every register record (who did what, when; field names only, never values), never changed or deleted;
--   * card counts (open, due soon, overdue) and two new calendar sources (the "did it work?" check, third-party reviews); register rows
--     in the calendar now open their drawer in Compliance › Registers.
-- rules-register: COMPLIANCE-MODULE

-- ------------------------------------------------------------------------------------------------ Student Support permission
alter table public.cms_permissions drop constraint if exists cms_permissions_permission_check;
alter table public.cms_permissions add constraint cms_permissions_permission_check
  check (permission in ('axcelerate.import', 'finance.ceo', 'finance.accountant', 'compliance.student_support'));

create or replace function public.compliance_is_student_support() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cms_permissions p join public.cms_users u on u.auth_user_id = p.user_id and u.status = 'Active'
                 where p.user_id = auth.uid() and p.permission = 'compliance.student_support');
$$;
-- rule-policy: security compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): only Student Support and Admins see student wellbeing records (the CEO reads the other registers, not this one); no configurable value.
create or replace function public.compliance_wellbeing_can() returns boolean
language sql stable security definer set search_path = public as $$
  select (coalesce(public.cms_is_admin(), false) and not public.compliance_is_ceo()) or public.compliance_is_student_support();
$$;

-- Users › edit: an Admin gives or takes the Student Support permission (any staff login).
create or replace function public.compliance_student_support_admin(p_action text, p_user text, p_value boolean default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare u public.cms_users;
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change this.' using errcode = '42501'; end if;
  select * into u from public.cms_users where id = p_user;
  if u.id is null then raise exception 'User not found.' using errcode = 'P0002'; end if;
  if p_action = 'set' then
    if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
    if u.auth_user_id is null then raise exception 'This user has no login yet: send the sign-in link first.' using errcode = '22023'; end if;
    if coalesce(p_value, false) then
      insert into public.cms_permissions(user_id, permission, granted_by) values (u.auth_user_id, 'compliance.student_support', auth.uid()) on conflict do nothing;
    else
      delete from public.cms_permissions where user_id = u.auth_user_id and permission = 'compliance.student_support';
    end if;
  elsif p_action <> 'get' then raise exception 'Unknown action.' using errcode = '22023';
  end if;
  return jsonb_build_object('userId', u.id, 'hasLogin', u.auth_user_id is not null,
    'studentSupport', exists (select 1 from public.cms_permissions p where p.user_id = u.auth_user_id and p.permission = 'compliance.student_support'));
end $$;

-- ------------------------------------------------------------------------------------------------ history (all registers)
create table if not exists public.compliance_register_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  register text not null check (register in ('governance', 'case', 'wellbeing', 'third_party')),
  record_id uuid not null,
  action text not null check (char_length(action) between 2 and 60),
  fields text[],
  by_user uuid, by_name text,
  at timestamptz not null default now()
);
create index if not exists compliance_register_events_record on public.compliance_register_events(record_id, at);
comment on table public.compliance_register_events is 'COMPLIANCE-MODULE: history of every register record (who did what and which fields changed, never their values). Never changed or deleted.';
alter table public.compliance_register_events enable row level security;
revoke all on table public.compliance_register_events from public, anon, authenticated;
grant select on table public.compliance_register_events to authenticated;
drop policy if exists compliance_register_events_read on public.compliance_register_events;
create policy compliance_register_events_read on public.compliance_register_events for select to authenticated
  using (public.tenant_scope(tenant_id) and case when register = 'wellbeing' then public.compliance_wellbeing_can() else public.compliance_can_read() end);

-- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): register records and their history are never deleted; the history never changes; no configurable value.
create or replace function skyline_private.compliance_register_keep() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Register records are kept: close or end them instead.' using errcode = '42501'; end if;
  raise exception 'The register history cannot be changed.' using errcode = '42501';
end $$;
drop trigger if exists compliance_register_events_keep on public.compliance_register_events;
create trigger compliance_register_events_keep before update or delete on public.compliance_register_events for each row execute function skyline_private.compliance_register_keep();

create or replace function skyline_private.compliance_register_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_reg text := tg_argv[0]; v_action text; v_fields text[]; o jsonb; n jsonb;
begin
  n := to_jsonb(new);
  if tg_op = 'INSERT' then
    v_action := case when v_reg = 'governance' and new.kind = 'improvement' and (n->>'follow_up_of') is not null then 'Follow-up added' else 'Added' end;
  else
    o := to_jsonb(old);
    select array_agg(k order by k) into v_fields from jsonb_object_keys(n) k
     where k not in ('updated_at', 'updated_by', 'created_at', 'created_by') and o->k is distinct from n->k;
    if v_fields is null then return new; end if;
    v_action := case
      when (o->>'status') is distinct from (n->>'status') and n->>'status' in ('closed', 'ended') then 'Closed'
      when (o->>'outcome') is distinct from (n->>'outcome') and v_reg = 'case' then 'Decision recorded'
      when (o->>'check_answer') is distinct from (n->>'check_answer') then case n->>'check_answer' when 'yes' then 'Check: it worked' else 'Check: it did not work' end
      when (o->>'last_reviewed_on') is distinct from (n->>'last_reviewed_on') then 'Reviewed'
      else 'Changed' end;
  end if;
  insert into public.compliance_register_events(tenant_id, register, record_id, action, fields, by_user, by_name)
  values (new.tenant_id, v_reg, new.id, v_action, v_fields, auth.uid(),
    coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline'));
  return new;
end $$;
revoke all on function skyline_private.compliance_register_log() from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ existing registers: reading + improvements
do $$ declare t text; begin
  foreach t in array array['governance_items', 'compliance_cases'] loop
    execute format('drop policy if exists %I on public.%I', t || '_compliance_read', t);
  end loop;
end $$;
create policy governance_items_compliance_read on public.governance_items for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
create policy compliance_cases_compliance_read on public.compliance_cases for select to authenticated
  using (public.compliance_can_read() and public.tenant_scope(tenant_id) and kind in ('complaint', 'appeal'));

alter table public.governance_items add column if not exists closed_by uuid;
alter table public.governance_items add column if not exists follow_up_of uuid references public.governance_items(id);
alter table public.governance_items add column if not exists from_kind text;
alter table public.governance_items add column if not exists from_ref text;
alter table public.governance_items add column if not exists check_due_on date;
alter table public.governance_items add column if not exists check_answer text;
alter table public.governance_items add column if not exists check_answered_on date;
alter table public.governance_items add column if not exists check_note text;
alter table public.governance_items add column if not exists check_by uuid;
alter table public.governance_items drop constraint if exists governance_items_from_kind_check;
alter table public.governance_items add constraint governance_items_from_kind_check check (from_kind is null or (kind = 'improvement' and from_kind in ('complaint', 'risk', 'audit', 'check', 'improvement')));
alter table public.governance_items drop constraint if exists governance_items_check_answer_check;
alter table public.governance_items add constraint governance_items_check_answer_check check (check_answer is null or (check_answer in ('yes', 'no') and check_answered_on is not null));
alter table public.governance_items drop constraint if exists governance_items_check_note_len;
alter table public.governance_items add constraint governance_items_check_note_len check (check_note is null or char_length(check_note) <= 4000);

-- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): closing an improvement sets its "did it work?" check 30 days later; no configurable value.
create or replace function skyline_private.governance_improvement_close() returns trigger language plpgsql set search_path = public as $$
begin
  if new.kind = 'improvement' and new.status = 'closed' and old.status is distinct from 'closed' then
    new.closed_by := coalesce(new.closed_by, auth.uid());
    new.check_due_on := coalesce(new.closed_on, (now() at time zone 'Australia/Melbourne')::date) + 30;
  end if;
  return new;
end $$;
drop trigger if exists governance_items_improvement_close on public.governance_items;
create trigger governance_items_improvement_close before update on public.governance_items for each row execute function skyline_private.governance_improvement_close();
drop trigger if exists governance_items_keep on public.governance_items;
create trigger governance_items_keep before delete on public.governance_items for each row execute function skyline_private.compliance_register_keep();
drop trigger if exists governance_items_history on public.governance_items;
create trigger governance_items_history after insert or update on public.governance_items for each row execute function skyline_private.compliance_register_log('governance');
drop trigger if exists compliance_cases_history on public.compliance_cases;
create trigger compliance_cases_history after insert or update on public.compliance_cases for each row when (new.kind in ('complaint', 'appeal')) execute function skyline_private.compliance_register_log('case');

create or replace function skyline_private.compliance_register_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  -- rule-policy: security compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): only an Admin or RTO Manager changes a register, never in Switch view; no configurable value.
  if not public.compliance_can_edit() then raise exception 'Only an Admin or RTO Manager can change the registers.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
end $$;
revoke all on function skyline_private.compliance_register_guard() from public, anon, authenticated;

-- Add a risk, an improvement or a declaration (the register's own trigger checks the fields each needs).
create or replace function public.compliance_gov_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_kind text := p->>'kind';
begin
  perform skyline_private.compliance_register_guard();
  if v_kind not in ('risk', 'improvement', 'conflict_of_interest') then raise exception 'Choose a register.' using errcode = '22023'; end if;
  if (p->>'followUpOf') is not null then raise exception 'A follow-up comes from the "did it work?" check.' using errcode = '22023'; end if;
  insert into public.governance_items(kind, title, details, raised_on, owner_name, likelihood, consequence, affects, controls, review_due_on,
    person_name, nothing_to_declare, source, due_on, action, from_kind, from_ref)
  values (v_kind, btrim(p->>'title'), nullif(btrim(coalesce(p->>'details', '')), ''), coalesce((p->>'raisedOn')::date, (now() at time zone 'Australia/Melbourne')::date),
    nullif(btrim(coalesce(p->>'ownerName', '')), ''),
    case when v_kind = 'risk' then (p->>'likelihood')::smallint end, case when v_kind = 'risk' then (p->>'consequence')::smallint end,
    case when v_kind = 'risk' then p->>'affects' end, case when v_kind = 'risk' then nullif(btrim(coalesce(p->>'controls', '')), '') end,
    case when v_kind = 'risk' then (p->>'reviewDueOn')::date end,
    case when v_kind = 'conflict_of_interest' then nullif(btrim(coalesce(p->>'personName', '')), '') end,
    v_kind = 'conflict_of_interest' and coalesce((p->>'nothingToDeclare')::boolean, false),
    case when v_kind = 'improvement' then p->>'source' end, case when v_kind = 'improvement' then (p->>'dueOn')::date end,
    nullif(btrim(coalesce(p->>'action', '')), ''),
    case when v_kind = 'improvement' then nullif(p->>'fromKind', '') end, case when v_kind = 'improvement' then left(nullif(p->>'fromRef', ''), 120) end)
  returning id into v_id;
  return v_id;
end $$;

-- Review a risk: rating, controls, next review.
create or replace function public.compliance_gov_review(p_id uuid, p jsonb) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare g public.governance_items;
begin
  perform skyline_private.compliance_register_guard();
  select * into g from public.governance_items where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if g.kind <> 'risk' or g.status <> 'open' then raise exception 'Only an open risk is reviewed.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): a review sets a next review after the review day, with the controls written down; no configurable value.
  if (p->>'nextReview')::date is null or (p->>'nextReview')::date <= coalesce((p->>'on')::date, current_date) then raise exception 'The next review is after the review day.' using errcode = '22023'; end if;
  update public.governance_items set last_reviewed_on = coalesce((p->>'on')::date, (now() at time zone 'Australia/Melbourne')::date), review_due_on = (p->>'nextReview')::date,
    likelihood = coalesce((p->>'likelihood')::smallint, likelihood), consequence = coalesce((p->>'consequence')::smallint, consequence),
    controls = coalesce(nullif(btrim(coalesce(p->>'controls', '')), ''), controls), updated_by = auth.uid(), updated_at = now() where id = p_id;
end $$;

-- Close a risk, a declaration or an improvement (an improvement needs its result).
create or replace function public.compliance_gov_close(p_id uuid, p_on date, p_result text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare g public.governance_items;
begin
  perform skyline_private.compliance_register_guard();
  select * into g from public.governance_items where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if g.status <> 'open' then raise exception 'This item is already closed.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): a closed improvement says what changed (at least 10 characters); no configurable value.
  if g.kind = 'improvement' and char_length(btrim(coalesce(p_result, ''))) < 10 then raise exception 'Write what changed (at least 10 characters).' using errcode = '22023'; end if;
  if p_on is null or p_on < g.raised_on or p_on > (now() at time zone 'Australia/Melbourne')::date then raise exception 'The closing day is between the day it was raised and today.' using errcode = '22023'; end if;
  update public.governance_items set status = 'closed', closed_on = p_on, closed_by = auth.uid(), result = nullif(btrim(coalesce(p_result, '')), ''), updated_by = auth.uid(), updated_at = now() where id = p_id;
end $$;

-- "Did it work?": Yes closes the check; No opens a follow-up improvement linked to the first (its id is returned).
-- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the check is answered once, from its day on; No needs what still needs doing and opens a follow-up due in 30 days; no configurable value.
create or replace function public.compliance_improvement_check(p_id uuid, p_worked boolean, p_note text) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare g public.governance_items; v_today date := (now() at time zone 'Australia/Melbourne')::date; v_new uuid;
begin
  perform skyline_private.compliance_register_guard();
  select * into g from public.governance_items where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if g.kind <> 'improvement' or g.status <> 'closed' or g.check_due_on is null then raise exception 'The check comes 30 days after an improvement is closed.' using errcode = '22023'; end if;
  if g.check_answer is not null then raise exception 'This check is already answered.' using errcode = '22023'; end if;
  if g.check_due_on > v_today then raise exception 'The check opens on %.', to_char(g.check_due_on, 'FMDD Mon YYYY') using errcode = '22023'; end if;
  if p_worked is null then raise exception 'Answer Yes or No.' using errcode = '22023'; end if;
  if not p_worked and char_length(btrim(coalesce(p_note, ''))) < 10 then raise exception 'Write what still needs doing (at least 10 characters).' using errcode = '22023'; end if;
  update public.governance_items set check_answer = case when p_worked then 'yes' else 'no' end, check_answered_on = v_today, check_note = nullif(btrim(coalesce(p_note, '')), ''),
    check_by = auth.uid(), updated_by = auth.uid(), updated_at = now() where id = p_id;
  if not p_worked then
    insert into public.governance_items(kind, title, details, raised_on, owner_name, source, due_on, action, follow_up_of, from_kind, from_ref)
    values ('improvement', left('Follow-up: ' || g.title, 200), 'The first improvement did not work.', v_today, g.owner_name, coalesce(g.source, 'monitoring'), v_today + 30,
      btrim(p_note), g.id, 'improvement', g.id::text)
    returning id into v_new;
  end if;
  return v_new;
end $$;

-- Complaints and appeals: record one (the database sets its due date) and its decision.
create or replace function public.compliance_case_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  perform skyline_private.compliance_register_guard();
  if p->>'kind' not in ('complaint', 'appeal') then raise exception 'Choose complaint or appeal.' using errcode = '22023'; end if;
  insert into public.compliance_cases(kind, student_id, summary, opened_on)
  values (p->>'kind', nullif(p->>'studentId', '')::uuid, btrim(p->>'summary'), coalesce((p->>'openedOn')::date, (now() at time zone 'Australia/Melbourne')::date))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.compliance_case_decide(p_id uuid, p jsonb) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.compliance_cases;
begin
  perform skyline_private.compliance_register_guard();
  select * into c from public.compliance_cases where id = p_id and public.tenant_scope(tenant_id) and kind in ('complaint', 'appeal') for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if c.status <> 'open' then raise exception 'This case is already decided.' using errcode = '22023'; end if;
  update public.compliance_cases set outcome = p->>'outcome', decided_on = (p->>'decidedOn')::date, outcome_note = nullif(btrim(coalesce(p->>'note', '')), ''),
    external_referral = coalesce((p->>'external')::boolean, false) where id = p_id;
end $$;

-- ------------------------------------------------------------------------------------------------ Student wellbeing (new)
create table if not exists public.compliance_wellbeing (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  occurred_on date not null,
  -- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the kinds of wellbeing record; no configurable value.
  kind text not null check (kind in ('study_support', 'personal', 'welfare', 'referral', 'critical_incident')),
  action text not null check (char_length(btrim(action)) between 3 and 4000),
  referred_to text check (referred_to is null or char_length(referred_to) <= 300),
  follow_up_on date,
  case_id uuid references public.compliance_cases(id),
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_on date, outcome text check (outcome is null or char_length(outcome) <= 4000),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_by uuid, updated_at timestamptz,
  constraint compliance_wellbeing_follow_up check (follow_up_on is null or follow_up_on >= occurred_on),
  constraint compliance_wellbeing_closed check ((status = 'open' and closed_on is null) or (status = 'closed' and closed_on >= occurred_on and char_length(btrim(coalesce(outcome, ''))) >= 3)),
  constraint compliance_wellbeing_incident check (case_id is null or kind = 'critical_incident')
);
create index if not exists compliance_wellbeing_student on public.compliance_wellbeing(student_id);
comment on table public.compliance_wellbeing is 'COMPLIANCE-MODULE: student wellbeing register (study support, personal, welfare, referral, critical incident link). Student Support and Admins only; no medical detail beyond what is needed. Never deleted.';
alter table public.compliance_wellbeing enable row level security;
revoke all on table public.compliance_wellbeing from public, anon, authenticated;
grant select on table public.compliance_wellbeing to authenticated;
drop policy if exists compliance_wellbeing_read on public.compliance_wellbeing;
create policy compliance_wellbeing_read on public.compliance_wellbeing for select to authenticated using (public.compliance_wellbeing_can() and public.tenant_scope(tenant_id));
drop trigger if exists compliance_wellbeing_keep on public.compliance_wellbeing;
create trigger compliance_wellbeing_keep before delete on public.compliance_wellbeing for each row execute function skyline_private.compliance_register_keep();
drop trigger if exists compliance_wellbeing_history on public.compliance_wellbeing;
create trigger compliance_wellbeing_history after insert or update on public.compliance_wellbeing for each row execute function skyline_private.compliance_register_log('wellbeing');

create or replace function skyline_private.compliance_wellbeing_guard() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.compliance_wellbeing_can() then raise exception 'Only Student Support and Admins can see student wellbeing records.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
end $$;
revoke all on function skyline_private.compliance_wellbeing_guard() from public, anon, authenticated;

-- Add or change an open record.
create or replace function public.compliance_wellbeing_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; w public.compliance_wellbeing; v_case uuid := nullif(p->>'caseId', '')::uuid;
begin
  perform skyline_private.compliance_wellbeing_guard();
  -- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): a wellbeing record happened by today; a critical incident link is to a critical incident case of the same student; no configurable value.
  if (p->>'occurredOn')::date > (now() at time zone 'Australia/Melbourne')::date then raise exception 'The date cannot be after today.' using errcode = '22023'; end if;
  if v_case is not null and not exists (select 1 from public.compliance_cases c where c.id = v_case and c.kind = 'critical_incident' and (c.student_id is null or c.student_id = (p->>'studentId')::uuid)) then
    raise exception 'Link a critical incident of this student.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.compliance_wellbeing(student_id, occurred_on, kind, action, referred_to, follow_up_on, case_id)
    values ((p->>'studentId')::uuid, (p->>'occurredOn')::date, p->>'kind', btrim(p->>'action'), nullif(btrim(coalesce(p->>'referredTo', '')), ''), nullif(p->>'followUpOn', '')::date, v_case)
    returning id into v_id;
  else
    select * into w from public.compliance_wellbeing where id = v_id and public.tenant_scope(tenant_id) for update;
    if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
    if w.status <> 'open' then raise exception 'A closed record is kept as it is.' using errcode = '22023'; end if;
    update public.compliance_wellbeing set occurred_on = (p->>'occurredOn')::date, kind = p->>'kind', action = btrim(p->>'action'),
      referred_to = nullif(btrim(coalesce(p->>'referredTo', '')), ''), follow_up_on = nullif(p->>'followUpOn', '')::date, case_id = v_case,
      updated_by = auth.uid(), updated_at = now() where id = v_id;
  end if;
  return v_id;
end $$;

create or replace function public.compliance_wellbeing_close(p_id uuid, p_on date, p_outcome text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.compliance_wellbeing_guard();
  if p_on > (now() at time zone 'Australia/Melbourne')::date then raise exception 'The closing day cannot be after today.' using errcode = '22023'; end if;
  update public.compliance_wellbeing set status = 'closed', closed_on = p_on, outcome = btrim(coalesce(p_outcome, '')), updated_by = auth.uid(), updated_at = now()
   where id = p_id and status = 'open' and public.tenant_scope(tenant_id);
  if not found then raise exception 'Only an open record is closed.' using errcode = '22023'; end if;
end $$;

-- The list: the student's name and whether they are under 18 today (never the date of birth), the linked incident's state.
create or replace function public.compliance_wellbeing_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_wellbeing_can() then raise exception 'Only Student Support and Admins can see student wellbeing records.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'studentId', w.student_id, 'student', coalesce(nullif(btrim(s.full_name), ''), 'Student'), 'studentNumber', s.student_number,
      'under18', s.date_of_birth is not null and s.date_of_birth > (now() at time zone 'Australia/Melbourne')::date - interval '18 years',
      'occurredOn', w.occurred_on, 'kind', w.kind, 'action', w.action, 'referredTo', w.referred_to, 'followUpOn', w.follow_up_on, 'caseId', w.case_id,
      'caseStatus', c.status, 'status', w.status, 'closedOn', w.closed_on, 'outcome', w.outcome, 'createdAt', w.created_at) order by w.occurred_on desc, w.created_at desc)
    from public.compliance_wellbeing w join public.enrollment_students s on s.id = w.student_id left join public.compliance_cases c on c.id = w.case_id
    where public.tenant_scope(w.tenant_id)), '[]'::jsonb);
end $$;

-- ------------------------------------------------------------------------------------------------ Third parties (new)
create table if not exists public.compliance_third_parties (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the kinds of third party; an agent is the existing agency record; no configurable value.
  kind text not null check (kind in ('delivery_partner', 'agent', 'marketing', 'other')),
  agency_id uuid references public.agencies(id),
  name text check (name is null or char_length(btrim(name)) between 2 and 200),
  abn text check (abn is null or abn ~ '^[0-9]{11}$'),
  agreement_path text, agreement_name text check (agreement_name is null or char_length(agreement_name) <= 200),
  agreement_from date, agreement_to date,
  services text not null check (char_length(btrim(services)) between 3 and 4000),
  monitor_name text not null check (char_length(btrim(monitor_name)) between 2 and 120),
  last_review_on date, next_review_on date not null,
  status text not null default 'active' check (status in ('active', 'ended')),
  ended_on date, ended_reason text check (ended_reason is null or char_length(ended_reason) <= 2000),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_by uuid, updated_at timestamptz,
  constraint compliance_third_parties_agent check ((kind = 'agent') = (agency_id is not null)),
  constraint compliance_third_parties_name check (kind = 'agent' or name is not null),
  -- An agent's name and agreement dates live on the agency record (no second copy).
  constraint compliance_third_parties_no_copy check (kind <> 'agent' or (name is null and agreement_from is null and agreement_to is null)),
  constraint compliance_third_parties_dates check (agreement_to is null or agreement_from is null or agreement_to >= agreement_from),
  constraint compliance_third_parties_ended check ((status = 'active' and ended_on is null) or (status = 'ended' and ended_on is not null)),
  constraint compliance_third_parties_file check (agreement_path is null or agreement_path like id::text || '/%')
);
create unique index if not exists compliance_third_parties_agency on public.compliance_third_parties(agency_id) where agency_id is not null and status = 'active';
comment on table public.compliance_third_parties is 'COMPLIANCE-MODULE: third parties working for SLIT (delivery partners, agents, marketing, other), their agreement and reviews. An agent is its agency record. Never deleted.';
alter table public.compliance_third_parties enable row level security;
revoke all on table public.compliance_third_parties from public, anon, authenticated;
grant select on table public.compliance_third_parties to authenticated;
drop policy if exists compliance_third_parties_read on public.compliance_third_parties;
create policy compliance_third_parties_read on public.compliance_third_parties for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
drop trigger if exists compliance_third_parties_keep on public.compliance_third_parties;
create trigger compliance_third_parties_keep before delete on public.compliance_third_parties for each row execute function skyline_private.compliance_register_keep();
drop trigger if exists compliance_third_parties_history on public.compliance_third_parties;
create trigger compliance_third_parties_history after insert or update on public.compliance_third_parties for each row execute function skyline_private.compliance_register_log('third_party');

create or replace function public.compliance_third_party_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; t public.compliance_third_parties; v_agent boolean := p->>'kind' = 'agent';
begin
  perform skyline_private.compliance_register_guard();
  if v_agent and not exists (select 1 from public.agencies a where a.id = nullif(p->>'agencyId', '')::uuid) then raise exception 'Choose the agent from the agency records.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): the next review is on or after the last one; no configurable value.
  if nullif(p->>'lastReviewOn', '')::date is not null and (p->>'nextReviewOn')::date < (p->>'lastReviewOn')::date then raise exception 'The next review is on or after the last review.' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.compliance_third_parties(kind, agency_id, name, abn, agreement_from, agreement_to, services, monitor_name, last_review_on, next_review_on)
    values (p->>'kind', case when v_agent then (p->>'agencyId')::uuid end, case when not v_agent then nullif(btrim(coalesce(p->>'name', '')), '') end,
      nullif(regexp_replace(coalesce(p->>'abn', ''), '\s', '', 'g'), ''), case when not v_agent then nullif(p->>'agreementFrom', '')::date end,
      case when not v_agent then nullif(p->>'agreementTo', '')::date end, btrim(coalesce(p->>'services', '')), btrim(coalesce(p->>'monitorName', '')),
      nullif(p->>'lastReviewOn', '')::date, (p->>'nextReviewOn')::date)
    returning id into v_id;
  else
    select * into t from public.compliance_third_parties where id = v_id and public.tenant_scope(tenant_id) for update;
    if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
    if t.status <> 'active' then raise exception 'An ended arrangement is kept as it is.' using errcode = '22023'; end if;
    if t.kind <> p->>'kind' then raise exception 'The kind of a third party does not change: end it and add a new one.' using errcode = '22023'; end if;
    update public.compliance_third_parties set name = case when not v_agent then nullif(btrim(coalesce(p->>'name', '')), '') end,
      abn = nullif(regexp_replace(coalesce(p->>'abn', ''), '\s', '', 'g'), ''),
      agreement_from = case when not v_agent then nullif(p->>'agreementFrom', '')::date end, agreement_to = case when not v_agent then nullif(p->>'agreementTo', '')::date end,
      services = btrim(coalesce(p->>'services', '')), monitor_name = btrim(coalesce(p->>'monitorName', '')),
      last_review_on = nullif(p->>'lastReviewOn', '')::date, next_review_on = (p->>'nextReviewOn')::date, updated_by = auth.uid(), updated_at = now()
     where id = v_id;
  end if;
  return v_id;
end $$;

-- The agreement file: uploaded to compliance-third-parties/<id>/..., then attached here (a new file replaces the link; files are kept).
create or replace function public.compliance_third_party_file(p_id uuid, p_path text, p_name text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.compliance_register_guard();
  if p_path not like p_id::text || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-third-parties' and o.name = p_path) then
    raise exception 'Upload the agreement first.' using errcode = '22023';
  end if;
  update public.compliance_third_parties set agreement_path = p_path, agreement_name = left(p_name, 200), updated_by = auth.uid(), updated_at = now()
   where id = p_id and status = 'active' and kind <> 'agent' and public.tenant_scope(tenant_id);
  if not found then raise exception 'An agent''s agreement is on its agency record.' using errcode = '22023'; end if;
end $$;

create or replace function public.compliance_third_party_end(p_id uuid, p_on date, p_reason text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.compliance_register_guard();
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why the arrangement ended.' using errcode = '22023'; end if;
  update public.compliance_third_parties set status = 'ended', ended_on = coalesce(p_on, (now() at time zone 'Australia/Melbourne')::date), ended_reason = btrim(p_reason),
    updated_by = auth.uid(), updated_at = now() where id = p_id and status = 'active' and public.tenant_scope(tenant_id);
  if not found then raise exception 'Only an active arrangement is ended.' using errcode = '22023'; end if;
end $$;

create or replace function public.compliance_third_party_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can see third parties.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'agencyId', t.agency_id, 'name', coalesce(a.name, t.name), 'abn', t.abn,
      'agreementPath', t.agreement_path, 'agreementName', t.agreement_name,
      'agreementFrom', coalesce(a.agreement_commencement_date, t.agreement_from), 'agreementTo', coalesce(a.agreement_expiry_date, t.agreement_to),
      'agreementStatus', a.agreement_status, 'services', t.services, 'monitorName', t.monitor_name, 'lastReviewOn', t.last_review_on, 'nextReviewOn', t.next_review_on,
      'status', t.status, 'endedOn', t.ended_on, 'endedReason', t.ended_reason) order by t.status, coalesce(a.name, t.name))
    from public.compliance_third_parties t left join public.agencies a on a.id = t.agency_id where public.tenant_scope(t.tenant_id)), '[]'::jsonb);
end $$;

-- rule-policy: security compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): agreement files are private PDF or Word files, added by an Admin or RTO Manager to a third party's own folder, read by Compliance staff, never replaced or deleted; no configurable value.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-third-parties', 'compliance-third-parties', false, 10485760, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
drop policy if exists compliance_third_parties_file_read on storage.objects;
create policy compliance_third_parties_file_read on storage.objects for select to authenticated using (bucket_id = 'compliance-third-parties' and public.compliance_can_read());
drop policy if exists compliance_third_parties_file_insert on storage.objects;
create policy compliance_third_parties_file_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'compliance-third-parties' and public.compliance_can_edit() and public.admin_view_current() is null
  and exists (select 1 from public.compliance_third_parties t where t.id::text = split_part(objects.name, '/', 1) and t.status = 'active' and t.kind <> 'agent' and public.tenant_scope(t.tenant_id)));

-- ------------------------------------------------------------------------------------------------ card counts
-- rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): each register card counts open, due soon (the due-soon days) and overdue records; wellbeing only for those who see it; no configurable value.
create or replace function public.compliance_register_summary() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_soon int := (skyline_private.compliance_setting('compliance.due_soon_days') #>> '{}')::int;
  y int := extract(year from (now() at time zone 'Australia/Melbourne'))::int; v_missing int;
begin
  if not (public.compliance_can_read() or public.compliance_wellbeing_can()) then raise exception 'Only Compliance staff can see the registers.' using errcode = '42501'; end if;
  if not public.compliance_can_read() then
    -- Student Support without Compliance access: only the wellbeing card.
    return jsonb_build_object('wellbeing', (select jsonb_build_object('open', count(*), 'dueSoon', count(*) filter (where follow_up_on between v_today and v_today + v_soon), 'overdue', count(*) filter (where follow_up_on < v_today))
              from public.compliance_wellbeing where status = 'open' and public.tenant_scope(tenant_id)), 'wellbeingAllowed', true, 'wellbeingOnly', true);
  end if;
  select count(*) into v_missing from public.persons_in_control pc where pc.active and public.tenant_scope(pc.tenant_id)
    and coalesce(pc.declared_on, date '1900-01-01') < make_date(y, 1, 1)
    and not exists (select 1 from public.governance_items g where g.kind = 'conflict_of_interest' and public.tenant_scope(g.tenant_id) and lower(btrim(g.person_name)) = lower(btrim(pc.full_name)) and g.raised_on >= make_date(y, 1, 1));
  return jsonb_build_object(
    'risks', (select jsonb_build_object('open', count(*), 'dueSoon', count(*) filter (where review_due_on between v_today and v_today + v_soon), 'overdue', count(*) filter (where review_due_on < v_today))
              from public.governance_items where kind = 'risk' and status = 'open' and public.tenant_scope(tenant_id)),
    'improvements', (select jsonb_build_object('open', count(*) filter (where status = 'open'),
                'dueSoon', count(*) filter (where (status = 'open' and due_on between v_today and v_today + v_soon) or (status = 'closed' and check_answer is null and check_due_on between v_today and v_today + v_soon)),
                'overdue', count(*) filter (where (status = 'open' and due_on < v_today) or (status = 'closed' and check_answer is null and check_due_on < v_today)))
              from public.governance_items where kind = 'improvement' and public.tenant_scope(tenant_id)),
    'complaints', (select jsonb_build_object('open', count(*), 'dueSoon', count(*) filter (where due_on between v_today and v_today + v_soon), 'overdue', count(*) filter (where due_on < v_today))
              from public.compliance_cases where kind in ('complaint', 'appeal') and status = 'open' and public.tenant_scope(tenant_id)),
    'conflicts', jsonb_build_object('open', (select count(*) from public.governance_items where kind = 'conflict_of_interest' and status = 'open' and not nothing_to_declare and public.tenant_scope(tenant_id)),
                'dueSoon', case when v_today <= make_date(y, 1, 31) then v_missing else 0 end, 'overdue', case when v_today > make_date(y, 1, 31) then v_missing else 0 end),
    'wellbeing', case when public.compliance_wellbeing_can() then (select jsonb_build_object('open', count(*), 'dueSoon', count(*) filter (where follow_up_on between v_today and v_today + v_soon), 'overdue', count(*) filter (where follow_up_on < v_today))
              from public.compliance_wellbeing where status = 'open' and public.tenant_scope(tenant_id)) end,
    'thirdParties', (select jsonb_build_object('open', count(*), 'dueSoon', count(*) filter (where next_review_on between v_today and v_today + v_soon), 'overdue', count(*) filter (where next_review_on < v_today))
              from public.compliance_third_parties where status = 'active' and public.tenant_scope(tenant_id)),
    'wellbeingAllowed', public.compliance_wellbeing_can());
end $$;

-- Student picker of the complaint and wellbeing drawers: name and student number only (never date of birth, USI, visa or contact details).
create or replace function public.compliance_student_pick(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare t text := btrim(regexp_replace(coalesce(p_q, ''), '[%_,()\\]', '', 'g'));
begin
  if not (public.compliance_can_edit() or public.compliance_wellbeing_can()) then raise exception 'Only Compliance staff and Student Support can look up students here.' using errcode = '42501'; end if;
  if char_length(t) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', coalesce(nullif(btrim(s.full_name), ''), 'Student'), 'number', s.student_number) order by s.full_name)
    from (select * from public.enrollment_students s where public.tenant_scope(s.tenant_id) and (s.full_name ilike '%' || t || '%' or s.student_number ilike '%' || t || '%') order by s.full_name limit 8) s), '[]'::jsonb);
end $$;
-- The critical incidents of one student, for the wellbeing link (the incident itself stays in its own register).
create or replace function public.compliance_wellbeing_incidents(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_wellbeing_can() then raise exception 'Only Student Support and Admins can see student wellbeing records.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'openedOn', c.opened_on, 'status', c.status, 'summary', left(c.summary, 80)) order by c.opened_on desc)
    from public.compliance_cases c where c.kind = 'critical_incident' and c.student_id = p_student and public.tenant_scope(c.tenant_id)), '[]'::jsonb);
end $$;
revoke all on function public.compliance_wellbeing_incidents(uuid) from public, anon;
grant execute on function public.compliance_wellbeing_incidents(uuid) to authenticated, service_role;
revoke all on function public.compliance_student_pick(text) from public, anon;
grant execute on function public.compliance_student_pick(text) to authenticated, service_role;

revoke all on function public.compliance_gov_save(jsonb), public.compliance_gov_review(uuid, jsonb), public.compliance_gov_close(uuid, date, text),
  public.compliance_improvement_check(uuid, boolean, text), public.compliance_case_save(jsonb), public.compliance_case_decide(uuid, jsonb),
  public.compliance_wellbeing_save(jsonb), public.compliance_wellbeing_close(uuid, date, text), public.compliance_wellbeing_list(),
  public.compliance_third_party_save(jsonb), public.compliance_third_party_file(uuid, text, text), public.compliance_third_party_end(uuid, date, text),
  public.compliance_third_party_list(), public.compliance_register_summary(), public.compliance_student_support_admin(text, text, boolean),
  public.compliance_is_student_support(), public.compliance_wellbeing_can() from public, anon;
grant execute on function public.compliance_gov_save(jsonb), public.compliance_gov_review(uuid, jsonb), public.compliance_gov_close(uuid, date, text),
  public.compliance_improvement_check(uuid, boolean, text), public.compliance_case_save(jsonb), public.compliance_case_decide(uuid, jsonb),
  public.compliance_wellbeing_save(jsonb), public.compliance_wellbeing_close(uuid, date, text), public.compliance_wellbeing_list(),
  public.compliance_third_party_save(jsonb), public.compliance_third_party_file(uuid, text, text), public.compliance_third_party_end(uuid, date, text),
  public.compliance_third_party_list(), public.compliance_register_summary(), public.compliance_student_support_admin(text, text, boolean),
  public.compliance_is_student_support(), public.compliance_wellbeing_can() to authenticated, service_role;

-- compliance_access(): Student Support is told to every Compliance screen.
do $do$
declare d text := pg_get_functiondef('public.compliance_access()'::regprocedure);
begin
  if position('studentSupport' in d) = 0 then
    d := replace(d, '''dueSoonDays'',', '''studentSupport'', public.compliance_wellbeing_can(), ''dueSoonDays'',');
    if position('studentSupport' in d) = 0 then raise exception 'compliance_access() could not be extended'; end if;
    execute d;
  end if;
end $do$;

select public.admin_view_attach('public.compliance_wellbeing');
select public.admin_view_attach('public.compliance_third_parties');
select public.admin_view_attach('public.compliance_register_events');
