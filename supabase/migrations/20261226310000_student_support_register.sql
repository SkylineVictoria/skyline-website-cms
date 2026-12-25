-- STUDENT-SUPPORT-REGISTER (owner 2026-12-25): a student asks for support in their portal (Academic, Financial Plan or both), or staff raise it or mark any communication
-- as Student Support; staff confirm it into a case of the Student Support Register (Compliance > Registers); the case holds the support provided, the follow-up, the outcome,
-- the linked communications, the files and the full history, and is exported as audit evidence. Additions only: no existing row is changed, moved or deleted.
-- rules-register: STUDENT-SUPPORT-REGISTER
-- Who may open it: the same people as the wellbeing register (an Admin who is not the CEO, or a person with the Student Support permission). Never an agency or a consultant.

-- 1. the type of communication
alter table public.support_tickets drop constraint support_tickets_category_check;
alter table public.support_tickets add constraint support_tickets_category_check check (category in ('enrolment_documents', 'fees_payments', 'course_training', 'other', 'commissions', 'student_support'));
alter table public.support_tickets add column support_areas text[];
alter table public.support_tickets add constraint support_tickets_support_areas_check
  check ((category = 'student_support') = (support_areas is not null) and (support_areas is null or (support_areas <@ array['academic', 'financial'] and cardinality(support_areas) between 1 and 2)));

create or replace function public.support_category_label(p text) returns text language sql immutable set search_path = '' as $$
  select case p when 'enrolment_documents' then 'Enrolment & documents' when 'fees_payments' then 'Fees & payments'
    when 'course_training' then 'Course & training' when 'other' then 'Other' when 'student_support' then 'Student Support' else coalesce(p, '') end
$$;

-- 2. the register
create sequence public.support_case_no_seq;
create table public.support_cases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current() references public.tenants(id) on delete restrict,
  case_no text not null unique default 'SUP-' || lpad(nextval('public.support_case_no_seq')::text, 6, '0'),
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  enrolment_id uuid references public.intake_enrolments(id) on delete restrict,
  areas text[] not null check (areas <@ array['academic', 'financial'] and cardinality(areas) between 1 and 2),
  raised_how text not null check (raised_how in ('portal', 'email', 'phone', 'message', 'in_person', 'staff')),
  raised_on date not null,
  need text not null check (char_length(btrim(need)) between 3 and 4000),
  assigned_to uuid,
  assigned_name text check (char_length(assigned_name) <= 200),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'new' check (status in ('new', 'in_progress', 'closed')),
  follow_up_on date,
  outcome text check (char_length(outcome) <= 4000),
  outcome_shared boolean not null default false,
  closed_on date,
  closed_by uuid,
  closed_by_name text,
  payment_plan_id uuid references public.student_payment_plans(id) on delete restrict,
  wellbeing_id uuid references public.compliance_wellbeing(id) on delete restrict,
  compliance_case_id uuid references public.compliance_cases(id) on delete restrict,
  client_key uuid unique,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz,
  constraint support_cases_follow_up check (follow_up_on is null or follow_up_on >= raised_on),
  constraint support_cases_plan check (payment_plan_id is null or 'financial' = any (areas)),
  constraint support_cases_closed check ((status = 'closed') = (closed_on is not null) and (status <> 'closed' or (closed_on >= raised_on and char_length(btrim(coalesce(outcome, ''))) >= 3)))
);
create index support_cases_student on public.support_cases(student_id);
create index support_cases_open on public.support_cases(status, follow_up_on);

-- support provided and internal notes: dated, never changed; a correction is a new row that takes the place of the earlier one
create table public.support_case_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete restrict,
  case_id uuid not null references public.support_cases(id) on delete restrict,
  kind text not null check (kind in ('support', 'note')),
  entry_on date not null,
  body text not null check (char_length(btrim(body)) between 3 and 4000),
  shared boolean not null default false,
  attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array'),
  replaces uuid unique references public.support_case_entries(id) on delete restrict,
  correction_reason text check (char_length(correction_reason) <= 1000),
  client_key uuid unique,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  constraint support_case_entries_note check (kind = 'support' or not shared),
  constraint support_case_entries_correction check ((replaces is null) = (correction_reason is null))
);
create index support_case_entries_case on public.support_case_entries(case_id, entry_on);

-- the communications of a case: a portal request, or a message, email, SMS or notice of the student (its words are kept as they were when it was linked)
create table public.support_case_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete restrict,
  case_id uuid not null references public.support_cases(id) on delete restrict,
  source text not null check (source in ('ticket', 'hub', 'email', 'sms', 'notice')),
  source_id uuid not null,
  subject text not null default '' check (char_length(subject) <= 300),
  body text check (char_length(body) <= 20000),
  direction text not null default 'in' check (direction in ('in', 'out')),
  sender text check (char_length(sender) <= 200),
  happened_at timestamptz not null,
  linked_by uuid default auth.uid(),
  linked_by_name text,
  linked_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_name text,
  removed_reason text check (char_length(removed_reason) <= 1000),
  constraint support_case_links_removed check ((removed_at is null) = (removed_reason is null))
);
create unique index support_case_links_once on public.support_case_links(source, source_id) where removed_at is null;
create index support_case_links_case on public.support_case_links(case_id);

create table public.support_case_history (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.tenants(id) on delete restrict,
  case_id uuid not null references public.support_cases(id) on delete restrict,
  action text not null check (char_length(action) between 1 and 200),
  changes jsonb not null default '{}'::jsonb check (jsonb_typeof(changes) = 'object'),
  reason text check (char_length(reason) <= 1000),
  by_user uuid default auth.uid(),
  by_name text,
  at timestamptz not null default clock_timestamp()
);
create index support_case_history_case on public.support_case_history(case_id, at);

create table public.support_case_exports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current() references public.tenants(id) on delete restrict,
  kind text not null check (kind in ('excel', 'pdf', 'case_pdf')),
  case_id uuid references public.support_cases(id) on delete restrict,
  filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  case_count integer not null check (case_count >= 0),
  by_user uuid default auth.uid(),
  by_name text,
  at timestamptz not null default clock_timestamp(),
  constraint support_case_exports_case check ((kind = 'case_pdf') = (case_id is not null))
);

-- 3. who may use it
create or replace function public.support_case_can() returns boolean language sql stable security definer set search_path = 'public' as $$ select auth.uid() is not null and coalesce(public.compliance_wellbeing_can(), false) $$;
create or replace function skyline_private.support_case_guard() returns void language plpgsql stable security definer set search_path = 'public' as $fn$
begin if not public.support_case_can() then raise exception 'Only Student Support and Admins can use the Student Support Register.' using errcode = '42501'; end if; end $fn$;
-- a change: never while an Admin looks at somebody else's screens (Switch view)
create or replace function skyline_private.support_case_write() returns void language plpgsql stable security definer set search_path = 'public' as $fn$
begin perform skyline_private.support_case_guard(); if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if; end $fn$;
create or replace function skyline_private.support_actor() returns text language sql stable security definer set search_path = 'public' as $$
  select coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline') $$;
create or replace function skyline_private.support_today() returns date language sql stable as $$ select (now() at time zone 'Australia/Melbourne')::date $$;
revoke all on function public.support_case_can(), skyline_private.support_case_guard(), skyline_private.support_case_write(), skyline_private.support_actor(), skyline_private.support_today() from public, anon;
grant execute on function public.support_case_can() to authenticated;

do $$ declare t text; begin
  foreach t in array array['support_cases', 'support_case_entries', 'support_case_links', 'support_case_history', 'support_case_exports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.support_case_can() and public.tenant_scope(tenant_id))', t || '_read', t);
  end loop;
end $$;
select public.admin_view_attach('public.support_cases');
select public.admin_view_attach('public.support_case_entries');
select public.admin_view_attach('public.support_case_links');
select public.admin_view_attach('public.support_case_history');
select public.admin_view_attach('public.support_case_exports');
revoke all on sequence public.support_case_no_seq from public, anon, authenticated;

-- 4. nothing is deleted, nothing written is changed
create or replace function skyline_private.support_case_keep() returns trigger language plpgsql set search_path = 'public' as $fn$
begin
  if tg_op = 'DELETE' then raise exception 'Student Support records are kept. Close the case or add a correction instead.' using errcode = '42501'; end if;
  -- a communication may be taken off once, with its reason; nothing else of it changes
  if tg_table_name = 'support_case_links' and to_jsonb(old)->>'removed_at' is null and to_jsonb(new)->>'removed_at' is not null
    and (to_jsonb(new) - 'removed_at' - 'removed_by_name' - 'removed_reason') = (to_jsonb(old) - 'removed_at' - 'removed_by_name' - 'removed_reason') then return new; end if;
  raise exception 'What was written stays as it is. Add a correction instead.' using errcode = '42501';
end $fn$;
create trigger support_cases_keep before delete on public.support_cases for each row execute function skyline_private.support_case_keep();
create trigger support_case_entries_keep before update or delete on public.support_case_entries for each row execute function skyline_private.support_case_keep();
create trigger support_case_links_keep before update or delete on public.support_case_links for each row execute function skyline_private.support_case_keep();
create trigger support_case_history_keep before update or delete on public.support_case_history for each row execute function skyline_private.support_case_keep();
create trigger support_case_exports_keep before update or delete on public.support_case_exports for each row execute function skyline_private.support_case_keep();

-- every change with its old and new value, who, when and why
create or replace function skyline_private.support_case_log() returns trigger language plpgsql security definer set search_path = 'public' as $fn$
declare o jsonb; n jsonb := to_jsonb(new); v_changes jsonb := '{}'; v_action text; v_case uuid; v_reason text := nullif(current_setting('skyline.support_reason', true), ''); k text;
begin
  if tg_table_name = 'support_cases' then
    v_case := new.id;
    if tg_op = 'INSERT' then v_action := 'Case created';
    else
      o := to_jsonb(old);
      for k in select key from jsonb_object_keys(n) key where key not in ('updated_at', 'updated_by', 'assigned_to', 'closed_by', 'closed_by_name', 'client_key') loop
        if o->k is distinct from n->k then v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('old', o->k, 'new', n->k)); end if;
      end loop;
      if v_changes = '{}' then return null; end if;
      v_action := case when old.status <> 'closed' and new.status = 'closed' then 'Closed' when old.status = 'closed' and new.status <> 'closed' then 'Reopened'
        when v_changes ? 'assigned_name' and (select count(*) from jsonb_object_keys(v_changes)) = 1 then 'Assigned' else 'Changed' end;
    end if;
  elsif tg_table_name = 'support_case_entries' then
    v_case := new.case_id; v_reason := new.correction_reason;
    v_action := case new.kind when 'support' then 'Support provided' else 'Internal note' end || case when new.replaces is null then ' added' else ' corrected' end;
    if new.replaces is not null then
      select jsonb_build_object('body', jsonb_build_object('old', e.body, 'new', new.body), 'entry_on', jsonb_build_object('old', e.entry_on, 'new', new.entry_on), 'shared', jsonb_build_object('old', e.shared, 'new', new.shared))
        into v_changes from public.support_case_entries e where e.id = new.replaces;
      select coalesce(jsonb_object_agg(x.key, x.value), '{}') into v_changes from jsonb_each(v_changes) x where x.value->'old' is distinct from x.value->'new';
    end if;
  else
    v_case := new.case_id; v_reason := new.removed_reason;
    v_action := case when tg_op = 'INSERT' then 'Communication linked' else 'Communication taken off' end;
    v_changes := jsonb_build_object('subject', jsonb_build_object('old', null, 'new', new.subject));
  end if;
  insert into public.support_case_history(tenant_id, case_id, action, changes, reason, by_name) values (new.tenant_id, v_case, v_action, v_changes, v_reason, skyline_private.support_actor());
  return null;
end $fn$;
create trigger support_cases_history after insert or update on public.support_cases for each row execute function skyline_private.support_case_log();
create trigger support_case_entries_history after insert on public.support_case_entries for each row execute function skyline_private.support_case_log();
create trigger support_case_links_history after insert or update on public.support_case_links for each row execute function skyline_private.support_case_log();

-- 5. one case, as the register shows it. "Follow-up due" is worked out when it is read: nothing runs on a timer.
create or replace function skyline_private.support_case_row(c public.support_cases) returns jsonb language sql stable security definer set search_path = 'public' as $$
  select jsonb_build_object('id', c.id, 'caseNo', c.case_no, 'studentId', c.student_id, 'student', coalesce(nullif(btrim(s.full_name), ''), 'Student'), 'studentNumber', s.student_number, 'studentEmail', s.email,
    'enrolmentId', c.enrolment_id, 'courseId', e.course_id, 'courseCode', co.code, 'course', co.name, 'qualificationStatus', case when e.id is not null then public.qualification_label(e.status) end, 'qualificationStart', coalesce(e.course_start_date, e.planned_start_date),
    'areas', c.areas, 'raisedHow', c.raised_how, 'raisedOn', c.raised_on, 'need', c.need, 'assignedTo', c.assigned_to, 'assignedName', c.assigned_name, 'priority', c.priority,
    'status', case when c.status <> 'closed' and c.follow_up_on <= skyline_private.support_today() then 'follow_up_due' else c.status end,
    'followUpOn', c.follow_up_on, 'outcome', c.outcome, 'outcomeShared', c.outcome_shared, 'closedOn', c.closed_on, 'closedBy', c.closed_by_name, 'paymentPlanId', c.payment_plan_id, 'paymentPlan', p.plan_name, 'paymentPlanStatus', p.status,
    'wellbeingId', c.wellbeing_id, 'complianceCaseId', c.compliance_case_id, 'createdBy', c.created_by_name, 'createdAt', c.created_at,
    'lastSupport', (select jsonb_build_object('on', x.entry_on, 'body', x.body) from public.support_case_entries x where x.case_id = c.id and x.kind = 'support' and not exists (select 1 from public.support_case_entries y where y.replaces = x.id) order by x.entry_on desc, x.created_at desc limit 1),
    'supportCount', (select count(*) from public.support_case_entries x where x.case_id = c.id and x.kind = 'support' and not exists (select 1 from public.support_case_entries y where y.replaces = x.id)),
    'linkCount', (select count(*) from public.support_case_links l where l.case_id = c.id and l.removed_at is null),
    'newMessage', exists (select 1 from public.support_case_links l join public.support_tickets t on l.source = 'ticket' and t.id = l.source_id where l.case_id = c.id and l.removed_at is null and (t.staff_read_at is null or t.last_requester_activity_at > t.staff_read_at)))
  from public.enrollment_students s left join public.intake_enrolments e on e.id = c.enrolment_id left join public.cms_courses co on co.id = e.course_id left join public.student_payment_plans p on p.id = c.payment_plan_id where s.id = c.student_id $$;

/* The filters of the register; the list on the screen and every export use the same ones. */
create or replace function skyline_private.support_case_find(p jsonb) returns setof public.support_cases language sql stable security definer set search_path = 'public' as $$
  select c.* from public.support_cases c join public.enrollment_students s on s.id = c.student_id left join public.intake_enrolments e on e.id = c.enrolment_id
  where public.tenant_scope(c.tenant_id)
    and (nullif(p->>'from', '') is null or c.raised_on >= (p->>'from')::date) and (nullif(p->>'to', '') is null or c.raised_on <= (p->>'to')::date)
    and (nullif(p->>'student', '') is null or c.student_id = (p->>'student')::uuid) and (nullif(p->>'course', '') is null or e.course_id = p->>'course')
    and (nullif(p->>'area', '') is null or p->>'area' = any (c.areas)) and (nullif(p->>'staff', '') is null or (p->>'staff' = 'none' and c.assigned_to is null) or c.assigned_to::text = p->>'staff')
    and (nullif(p->>'status', '') is null or case p->>'status' when 'open' then c.status <> 'closed' when 'follow_up_due' then c.status <> 'closed' and c.follow_up_on <= skyline_private.support_today()
      when 'closed' then c.status = 'closed' else c.status = p->>'status' and (c.follow_up_on is null or c.follow_up_on > skyline_private.support_today()) end)
    and (nullif(btrim(p->>'q'), '') is null or concat_ws(' ', c.case_no, s.full_name, s.student_number, c.need) ilike '%' || replace(replace(btrim(p->>'q'), '%', ''), '_', '') || '%') $$;

create or replace function public.support_cases_list(p_filters jsonb default '{}'::jsonb) returns jsonb language plpgsql stable security definer set search_path = 'public' as $fn$
begin
  perform skyline_private.support_case_guard();
  return jsonb_build_object('today', skyline_private.support_today(),
    'cases', coalesce((select jsonb_agg(skyline_private.support_case_row(c) order by c.raised_on desc, c.case_no desc) from skyline_private.support_case_find(coalesce(p_filters, '{}')) c), '[]'::jsonb),
    'waiting', (select count(*) from public.support_tickets t where t.category = 'student_support' and public.tenant_scope(t.tenant_id) and not exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = t.id and l.removed_at is null)));
end $fn$;

/* The people a case can be given to: those who may open the register. */
create or replace function public.support_case_staff() returns jsonb language plpgsql stable security definer set search_path = 'public' as $fn$
begin
  perform skyline_private.support_case_guard();
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.auth_user_id, 'name', coalesce(nullif(btrim(u.name), ''), u.email), 'email', u.email) order by lower(coalesce(nullif(btrim(u.name), ''), u.email)))
    from public.cms_users u where u.status = 'Active' and u.auth_user_id is not null and skyline_private.support_case_person(u.auth_user_id)), '[]'::jsonb);
end $fn$;
create or replace function skyline_private.support_case_person(p_user uuid) returns boolean language sql stable security definer set search_path = 'public' as $$
  select exists (select 1 from public.cms_users u where u.auth_user_id = p_user and u.status = 'Active' and (
    exists (select 1 from public.cms_permissions p where p.user_id = p_user and p.permission = 'compliance.student_support')
    or (u.role = 'Admin' and not exists (select 1 from public.cms_permissions p where p.user_id = p_user and p.permission = 'finance.ceo')))) $$;

/* What the forms offer for one student: open cases first, their Qualifications, payment plans, wellbeing records and complaints or appeals. */
create or replace function public.support_case_options(p_student uuid) returns jsonb language plpgsql stable security definer set search_path = 'public' as $fn$
declare s public.enrollment_students;
begin
  perform skyline_private.support_case_guard();
  select * into s from public.enrollment_students where id = p_student and public.tenant_scope(tenant_id);
  if not found then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', s.id, 'student', coalesce(nullif(btrim(s.full_name), ''), 'Student'), 'studentNumber', s.student_number,
    'openCases', coalesce((select jsonb_agg(skyline_private.support_case_row(c) order by c.raised_on desc) from public.support_cases c where c.student_id = s.id and c.status <> 'closed' and public.tenant_scope(c.tenant_id)), '[]'::jsonb),
    'enrolments', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'course', co.name, 'courseCode', co.code, 'status', public.qualification_label(e.status), 'start', coalesce(e.course_start_date, e.planned_start_date), 'current', e.status in ('active', 'tentative')) order by (e.status in ('active', 'tentative')) desc, e.enrolled_on desc nulls last)
      from public.intake_enrolments e left join public.cms_courses co on co.id = e.course_id where e.student_id = s.id and e.archived_at is null), '[]'::jsonb),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.plan_name, 'status', p.status, 'enrolmentId', p.intake_enrolment_id) order by (p.status = 'cancelled'), p.created_at desc) from public.student_payment_plans p where p.student_id = s.id), '[]'::jsonb),
    'wellbeing', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'on', w.occurred_on, 'kind', w.kind, 'status', w.status) order by w.occurred_on desc) from public.compliance_wellbeing w where w.student_id = s.id and public.tenant_scope(w.tenant_id)), '[]'::jsonb),
    'complaints', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'on', x.opened_on, 'kind', x.kind, 'status', x.status, 'summary', left(x.summary, 120)) order by x.opened_on desc) from public.compliance_cases x where x.student_id = s.id and x.kind in ('complaint', 'appeal') and public.tenant_scope(x.tenant_id)), '[]'::jsonb));
end $fn$;

/* Requests that wait for staff: sent by a student as Student Support and not in a case yet. */
create or replace function public.support_case_queue() returns jsonb language plpgsql stable security definer set search_path = 'public' as $fn$
begin
  perform skyline_private.support_case_guard();
  return coalesce((select jsonb_agg(jsonb_build_object('ticketId', t.id, 'ref', t.ref, 'studentId', t.student_id, 'student', coalesce(nullif(btrim(s.full_name), ''), t.requester_name), 'studentNumber', s.student_number, 'studentEmail', s.email, 'areas', t.support_areas,
      'subject', t.subject, 'at', t.created_at, 'openCases', (select count(*) from public.support_cases c where c.student_id = t.student_id and c.status <> 'closed'),
      'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'by', m.author_name, 'fromStaff', m.from_staff, 'internal', m.internal, 'body', m.body, 'attachments', m.attachments, 'at', m.created_at) order by m.created_at) from public.support_ticket_messages m where m.ticket_id = t.id and m.kind = 'message')) order by t.created_at)
    from public.support_tickets t left join public.enrollment_students s on s.id = t.student_id
    where t.category = 'student_support' and public.tenant_scope(t.tenant_id) and not exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = t.id and l.removed_at is null)), '[]'::jsonb);
end $fn$;

create or replace function public.support_case_detail(p_id uuid) returns jsonb language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases; w public.compliance_wellbeing; x public.compliance_cases;
begin
  perform skyline_private.support_case_guard();
  select * into c from public.support_cases where id = p_id and public.tenant_scope(tenant_id);
  if not found then raise exception 'Case not found.' using errcode = 'P0002'; end if;
  update public.support_tickets t set staff_read_at = now() from public.support_case_links l where l.case_id = c.id and l.source = 'ticket' and l.removed_at is null and t.id = l.source_id and (t.staff_read_at is null or t.last_requester_activity_at > t.staff_read_at);
  select * into w from public.compliance_wellbeing where id = c.wellbeing_id; select * into x from public.compliance_cases where id = c.compliance_case_id;
  return skyline_private.support_case_full(c) || jsonb_build_object('today', skyline_private.support_today(),
    'wellbeing', case when w.id is not null then jsonb_build_object('id', w.id, 'on', w.occurred_on, 'kind', w.kind, 'status', w.status) end,
    'complaint', case when x.id is not null then jsonb_build_object('id', x.id, 'on', x.opened_on, 'kind', x.kind, 'status', x.status, 'summary', left(x.summary, 120)) end);
end $fn$;

/* The case with everything in it: entries (corrected ones too), communications, history. */
create or replace function skyline_private.support_case_full(c public.support_cases) returns jsonb language sql stable security definer set search_path = 'public' as $$
  select skyline_private.support_case_row(c) || jsonb_build_object(
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'on', e.entry_on, 'body', e.body, 'shared', e.shared, 'attachments', e.attachments, 'by', e.created_by_name, 'at', e.created_at, 'replaces', e.replaces, 'reason', e.correction_reason,
        'replaced', exists (select 1 from public.support_case_entries y where y.replaces = e.id)) order by e.entry_on, e.created_at) from public.support_case_entries e where e.case_id = c.id), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'source', l.source, 'sourceId', l.source_id, 'subject', l.subject, 'body', l.body, 'direction', l.direction, 'sender', l.sender, 'at', l.happened_at, 'linkedBy', l.linked_by_name, 'linkedAt', l.linked_at,
        'removedAt', l.removed_at, 'removedBy', l.removed_by_name, 'removedReason', l.removed_reason, 'ref', t.ref, 'ticketStatus', t.status, 'own', t.category = 'student_support',
        'messages', case when l.source = 'ticket' and l.removed_at is null then (select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'by', m.author_name, 'fromStaff', m.from_staff, 'internal', m.internal, 'body', m.body, 'attachments', m.attachments, 'at', m.created_at) order by m.created_at) from public.support_ticket_messages m where m.ticket_id = l.source_id) end)
        order by l.happened_at) from public.support_case_links l left join public.support_tickets t on l.source = 'ticket' and t.id = l.source_id where l.case_id = c.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'changes', h.changes, 'reason', h.reason, 'by', h.by_name, 'at', h.at) order by h.at, h.id) from public.support_case_history h where h.case_id = c.id), '[]'::jsonb)) $$;

-- 6. raising, linking and changing
/* A communication as it is now: the student it belongs to, its words, who sent it and when. */
create or replace function skyline_private.support_source(p_source text, p_id uuid) returns table (student_id uuid, tenant_id uuid, subject text, body text, direction text, sender text, at timestamptz) language sql stable security definer set search_path = 'public' as $$
  select t.student_id, t.tenant_id, t.subject, (select m.body from public.support_ticket_messages m where m.ticket_id = t.id and m.kind = 'message' and not m.internal order by m.created_at limit 1), 'in', t.requester_name, t.created_at from public.support_tickets t where p_source = 'ticket' and t.id = p_id
  union all select c.person_ref, null, case m.channel when 'note' then 'Note' when 'sms' then 'SMS' when 'whatsapp' then 'WhatsApp' when 'portal' then 'Portal message' else coalesce(nullif(m.subject, ''), 'Email') end, m.body, m.direction, coalesce(nullif(m.sent_by_name, ''), case m.direction when 'in' then c.display_name else 'Staff' end), m.created_at
    from public.comm_messages m join public.comm_conversations c on c.id = m.conversation_id where p_source = 'hub' and m.id = p_id and c.person_kind = 'student'
  union all select x.student_id, d.tenant_id, d.subject, case when d.event ~* '(invite|invitation|sign_in|signin|login|password|otp|magic|verif|reset|token)' then null else left(regexp_replace(d.body, 'https?://[^[:space:]<>"'')]+', '[link removed]', 'gi'), 20000) end, 'out', 'System', d.created_at
    from public.notification_deliveries d cross join lateral (select coalesce((select a.student_id from public.enrollment_applications a where a.id = d.application_id), (select m.student_id from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where p.auth_user_id = d.recipient_user and m.role = 'student' limit 1)) as student_id) x where p_source = 'email' and d.id = p_id
  union all select m.student_id, null, coalesce(nullif(x.subject, ''), 'SMS'), null, 'out', 'System', x.created_at from public.notification_sms_deliveries x join public.portal_profiles p on p.auth_user_id = x.recipient_user join public.agency_memberships m on m.user_id = p.id and m.role = 'student' where p_source = 'sms' and x.id = p_id
  union all select m.student_id, n.tenant_id, coalesce(nullif(n.title, ''), 'Notice'), n.message, 'out', 'System', n.created_at from public.portal_notifications n join public.portal_profiles p on p.auth_user_id = n.recipient join public.agency_memberships m on m.user_id = p.id and m.role = 'student' where p_source = 'notice' and n.id = p_id
  limit 1 $$;

create or replace function skyline_private.support_link(c public.support_cases, p_source text, p_id uuid) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare s record; t public.support_tickets; v_other text;
begin
  if p_source not in ('ticket', 'hub', 'email', 'sms', 'notice') then raise exception 'Choose a communication.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('support_link'), hashtext(p_id::text));
  select * into s from skyline_private.support_source(p_source, p_id);
  if s.at is null or s.student_id is null then raise exception 'That communication was not found.' using errcode = 'P0002'; end if;
  if s.student_id <> c.student_id then raise exception 'That communication belongs to another student.' using errcode = '22023'; end if;
  if s.tenant_id is not null and s.tenant_id is distinct from c.tenant_id then raise exception 'That communication belongs to another organisation.' using errcode = '42501'; end if;
  select x.case_no into v_other from public.support_case_links l join public.support_cases x on x.id = l.case_id where l.source = p_source and l.source_id = p_id and l.removed_at is null;
  if v_other = c.case_no then return; end if; -- a second click
  if v_other is not null then raise exception 'That communication is already in case %.', v_other using errcode = '22023'; end if;
  insert into public.support_case_links(tenant_id, case_id, source, source_id, subject, body, direction, sender, happened_at, linked_by_name)
    values (c.tenant_id, c.id, p_source, p_id, left(coalesce(s.subject, ''), 300), left(s.body, 20000), s.direction, left(s.sender, 200), s.at, skyline_private.support_actor());
  if p_source <> 'ticket' then return; end if;
  -- the request is now Student Support: its type says so (a fee request keeps its own type, because the Finance team works from it)
  select * into t from public.support_tickets where id = p_id for update;
  if t.category <> 'student_support' and t.requester_role = 'student' and t.topic is null then
    update public.support_tickets set category = 'student_support', support_areas = c.areas, updated_at = now() where id = t.id;
    insert into public.support_ticket_messages(ticket_id, kind, author_user, author_name, from_staff, internal, body) values (t.id, 'event', auth.uid(), skyline_private.support_actor(), true, true, 'Type changed from ' || public.support_category_label(t.category) || ' to Student Support.');
  end if;
  if t.requester_role = 'student' and t.status = 'open' then update public.support_tickets set status = 'in_progress', staff_read_at = now(), updated_at = now() where id = t.id; end if;
  insert into public.support_ticket_messages(ticket_id, kind, author_user, author_name, from_staff, internal, body) values (t.id, 'event', auth.uid(), skyline_private.support_actor(), true, true, 'Added to Student Support case ' || c.case_no || '.');
end $fn$;

/* The fields of a case, checked. */
create or replace function skyline_private.support_case_fields(c public.support_cases, p jsonb) returns public.support_cases language plpgsql stable security definer set search_path = 'public' as $fn$
begin
  c.areas := array(select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p->'areas') = 'array' then p->'areas' else '[]' end) x order by x);
  if not (c.areas <@ array['academic', 'financial']) or cardinality(c.areas) = 0 then raise exception 'Choose Academic, Financial Plan or both.' using errcode = '22023'; end if;
  c.need := btrim(coalesce(p->>'need', '')); if char_length(c.need) < 3 then raise exception 'Write what support is needed.' using errcode = '22023'; end if;
  c.raised_on := coalesce(nullif(p->>'raisedOn', '')::date, c.raised_on, skyline_private.support_today()); if c.raised_on > skyline_private.support_today() then raise exception 'The date raised cannot be after today.' using errcode = '22023'; end if;
  c.priority := coalesce(nullif(p->>'priority', ''), c.priority, 'normal'); if c.priority not in ('low', 'normal', 'high', 'urgent') then raise exception 'Choose a priority.' using errcode = '22023'; end if;
  c.follow_up_on := nullif(p->>'followUpOn', '')::date; if c.follow_up_on < c.raised_on then raise exception 'The follow-up date cannot be before the date raised.' using errcode = '22023'; end if;
  c.enrolment_id := nullif(p->>'enrolmentId', '')::uuid;
  if c.enrolment_id is not null and not exists (select 1 from public.intake_enrolments e where e.id = c.enrolment_id and e.student_id = c.student_id) then raise exception 'Choose one of this student''s Qualifications.' using errcode = '22023'; end if;
  c.payment_plan_id := case when 'financial' = any (c.areas) then nullif(p->>'paymentPlanId', '')::uuid end; -- a link only: the plan itself is never changed from here
  if c.payment_plan_id is not null and not exists (select 1 from public.student_payment_plans x where x.id = c.payment_plan_id and x.student_id = c.student_id) then raise exception 'Choose one of this student''s payment plans.' using errcode = '22023'; end if;
  c.wellbeing_id := nullif(p->>'wellbeingId', '')::uuid;
  if c.wellbeing_id is not null and not exists (select 1 from public.compliance_wellbeing x where x.id = c.wellbeing_id and x.student_id = c.student_id) then raise exception 'Choose a wellbeing record of this student.' using errcode = '22023'; end if;
  c.compliance_case_id := nullif(p->>'complianceCaseId', '')::uuid;
  if c.compliance_case_id is not null and not exists (select 1 from public.compliance_cases x where x.id = c.compliance_case_id and x.student_id = c.student_id and x.kind in ('complaint', 'appeal')) then raise exception 'Choose a complaint or appeal of this student.' using errcode = '22023'; end if;
  if nullif(p->>'assignedTo', '')::uuid is distinct from c.assigned_to then
    c.assigned_to := nullif(p->>'assignedTo', '')::uuid; c.assigned_name := null;
    if c.assigned_to is not null then
      if not skyline_private.support_case_person(c.assigned_to) then raise exception 'That person cannot open the Student Support Register.' using errcode = '22023'; end if;
      select left(coalesce(nullif(btrim(u.name), ''), u.email), 200) into c.assigned_name from public.cms_users u where u.auth_user_id = c.assigned_to limit 1;
    end if;
  end if;
  return c;
end $fn$;

/* A new case, from a request or another communication (source + sourceId) or raised by staff. With an open case it has to be said that a new one is wanted. */
create or replace function public.support_case_create(p jsonb) returns jsonb language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases; s public.enrollment_students; v_key uuid := nullif(p->>'key', '')::uuid; v_open text; v_from record; v_source text := nullif(p->>'source', '');
begin
  perform skyline_private.support_case_write();
  select * into s from public.enrollment_students where id = nullif(p->>'studentId', '')::uuid and public.tenant_scope(tenant_id);
  if not found then raise exception 'Choose a student.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('support_case'), hashtext(s.id::text));
  if v_key is not null then select * into c from public.support_cases where client_key = v_key; if found then return jsonb_build_object('id', c.id, 'caseNo', c.case_no); end if; end if; -- a second click
  if v_source is not null then
    select * into v_from from skyline_private.support_source(v_source, (p->>'sourceId')::uuid);
    if v_from.student_id is distinct from s.id then raise exception 'That communication belongs to another student.' using errcode = '22023'; end if;
  end if;
  select string_agg(case_no, ', ' order by case_no) into v_open from public.support_cases where student_id = s.id and status <> 'closed' and public.tenant_scope(tenant_id);
  if v_open is not null and not coalesce((p->>'separate')::boolean, false) then raise exception 'This student already has an open case (%). Add to it, or say that this is a separate need.', v_open using errcode = '22023'; end if;
  c.student_id := s.id; c.tenant_id := s.tenant_id; c := skyline_private.support_case_fields(c, p);
  c.raised_how := coalesce(nullif(p->>'raisedHow', ''), 'staff'); if c.raised_how not in ('portal', 'email', 'phone', 'message', 'in_person', 'staff') then raise exception 'Choose how it was raised.' using errcode = '22023'; end if;
  insert into public.support_cases(tenant_id, student_id, enrolment_id, areas, raised_how, raised_on, need, assigned_to, assigned_name, priority, follow_up_on, payment_plan_id, wellbeing_id, compliance_case_id, client_key, created_by_name)
    values (c.tenant_id, c.student_id, c.enrolment_id, c.areas, c.raised_how, c.raised_on, c.need, c.assigned_to, c.assigned_name, c.priority, c.follow_up_on, c.payment_plan_id, c.wellbeing_id, c.compliance_case_id, v_key, skyline_private.support_actor()) returning * into c;
  if v_source is not null then perform skyline_private.support_link(c, v_source, (p->>'sourceId')::uuid); end if;
  return jsonb_build_object('id', c.id, 'caseNo', c.case_no);
end $fn$;

create or replace function skyline_private.support_case_open(p_id uuid) returns public.support_cases language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases;
begin
  perform skyline_private.support_case_write();
  select * into c from public.support_cases where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Case not found.' using errcode = 'P0002'; end if;
  if c.status = 'closed' then raise exception 'This case is closed. Reopen it first.' using errcode = '22023'; end if;
  return c;
end $fn$;

create or replace function public.support_case_link(p_case uuid, p_source text, p_source_id uuid) returns void language plpgsql security definer set search_path = 'public' as $fn$
begin perform skyline_private.support_link(skyline_private.support_case_open(p_case), p_source, p_source_id); end $fn$;

create or replace function public.support_case_unlink(p_link uuid, p_reason text) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare l public.support_case_links;
begin
  perform skyline_private.support_case_write();
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason of at least 5 characters.' using errcode = '22023'; end if;
  select * into l from public.support_case_links where id = p_link and removed_at is null and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'That communication is not in the case.' using errcode = 'P0002'; end if;
  perform skyline_private.support_case_open(l.case_id);
  update public.support_case_links set removed_at = now(), removed_by_name = skyline_private.support_actor(), removed_reason = left(btrim(p_reason), 1000) where id = l.id;
end $fn$;

/* A request that is not Student Support after all: staff give it the right type and it goes on as a normal request. */
create or replace function public.support_case_not_support(p_ticket uuid, p_category text) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare t public.support_tickets;
begin
  perform skyline_private.support_case_write();
  select * into t from public.support_tickets where id = p_ticket and category = 'student_support' and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  if p_category not in ('enrolment_documents', 'fees_payments', 'course_training', 'other') then raise exception 'Choose the type of communication.' using errcode = '22023'; end if;
  if exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = t.id and l.removed_at is null) then raise exception 'This request is already in a case.' using errcode = '22023'; end if;
  update public.support_tickets set category = p_category, support_areas = null, updated_at = now() where id = t.id;
  insert into public.support_ticket_messages(ticket_id, kind, author_user, author_name, from_staff, internal, body) values (t.id, 'event', auth.uid(), skyline_private.support_actor(), true, true, 'Type changed from Student Support to ' || public.support_category_label(p_category) || '.');
end $fn$;

create or replace function public.support_case_change(p_id uuid, p jsonb, p_reason text default null) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases := skyline_private.support_case_open(p_id); o public.support_cases := c;
begin
  c := skyline_private.support_case_fields(c, p);
  -- a correction of what was written down needs a reason; giving the case to somebody, its priority and its follow-up do not
  if (c.need, c.areas, c.raised_on, c.enrolment_id) is distinct from (o.need, o.areas, o.raised_on, o.enrolment_id) and char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason of at least 5 characters for the correction.' using errcode = '22023'; end if;
  perform set_config('skyline.support_reason', left(btrim(coalesce(p_reason, '')), 1000), true);
  update public.support_cases set areas = c.areas, need = c.need, raised_on = c.raised_on, priority = c.priority, follow_up_on = c.follow_up_on, enrolment_id = c.enrolment_id, payment_plan_id = c.payment_plan_id, wellbeing_id = c.wellbeing_id, compliance_case_id = c.compliance_case_id,
    assigned_to = c.assigned_to, assigned_name = c.assigned_name, status = case when p->>'status' = 'in_progress' then 'in_progress' else status end, updated_by = auth.uid(), updated_at = now() where id = c.id;
  perform set_config('skyline.support_reason', '', true);
end $fn$;

-- 7. telling the student: a notice in their portal, and one email through the Communication Hub when staff tick it. The words of the case are not in the email.
create or replace function skyline_private.support_tell(c public.support_cases, p_title text, p_email boolean) returns boolean language plpgsql security definer set search_path = 'public' as $fn$
declare s public.enrollment_students; v_user uuid; v_conv uuid; v_id uuid; v_mail text; v_body text; v_delivery uuid;
begin
  select * into s from public.enrollment_students where id = c.student_id;
  select p.auth_user_id into v_user from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where m.student_id = s.id and m.role = 'student' and m.status = 'Active' and p.auth_user_id is not null limit 1;
  if v_user is not null then insert into public.portal_notifications(recipient, reference, event, title, message, tenant_id) values (v_user, c.case_no, 'student_support', p_title, 'Open Student Support in your portal to read it.', c.tenant_id); end if;
  v_mail := nullif(lower(btrim(coalesce(s.email, ''))), '');
  if not coalesce(p_email, false) then return false; end if;
  if v_mail is null or v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'This student has no email address.' using errcode = '22023'; end if;
  select id into v_conv from public.comm_conversations where person_kind = 'student' and person_ref = s.id;
  if v_conv is null then insert into public.comm_conversations(person_kind, person_ref, display_name, email, phone) values ('student', s.id, left(coalesce(nullif(btrim(s.full_name), ''), 'Student'), 200), v_mail, left(nullif(btrim(coalesce(s.phone, '')), ''), 32)) returning id into v_conv; end if;
  v_body := 'Hello ' || coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'there') || E',\n\n' || p_title || ' (case ' || c.case_no || E').\n\nSign in to your student portal and open Support tickets to read it: ' || public.support_site_origin() || E'/agency/tickets\n\nSkyline Institute of Technology';
  insert into public.comm_messages(conversation_id, direction, channel, subject, body, template_key, to_address, status, sent_by, sent_by_name)
    values (v_conv, 'out', 'email', p_title, v_body, 'student_support', v_mail, 'queued', auth.uid(), skyline_private.support_actor()) returning id into v_id;
  insert into public.notification_deliveries(tenant_id, recipient_email, event, template_source, subject, body, hub_message_id) values (null, v_mail, 'hub_message', 'default', p_title, v_body, v_id) returning id into v_delivery;
  update public.comm_messages set email_delivery_id = v_delivery where id = v_id;
  update public.comm_conversations set last_message_at = now(), updated_at = now() where id = v_conv;
  return true;
end $fn$;

/* Support provided (dated, can be shared with the student) or an internal note (never shared). A correction takes the place of the earlier entry, which stays in the history. */
create or replace function public.support_case_entry(p jsonb) returns uuid language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases; e public.support_case_entries; o public.support_case_entries; v_key uuid := nullif(p->>'key', '')::uuid; v_files jsonb; v_mine jsonb;
begin
  c := skyline_private.support_case_open((p->>'caseId')::uuid);
  if v_key is not null then select * into e from public.support_case_entries where client_key = v_key; if found then return e.id; end if; end if; -- a second click
  if nullif(p->>'replaces', '') is not null then
    select * into o from public.support_case_entries where id = (p->>'replaces')::uuid and case_id = c.id;
    if not found then raise exception 'Entry not found.' using errcode = 'P0002'; end if;
    if exists (select 1 from public.support_case_entries where replaces = o.id) then raise exception 'That entry was already corrected. Open the case again.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p->>'reason', ''))) < 5 then raise exception 'Give a reason of at least 5 characters for the correction.' using errcode = '22023'; end if;
  end if;
  e.kind := coalesce(o.kind, p->>'kind'); if e.kind is null or e.kind not in ('support', 'note') then raise exception 'Choose support provided or an internal note.' using errcode = '22023'; end if;
  e.body := btrim(coalesce(p->>'body', '')); if char_length(e.body) < 3 then raise exception 'Write what was done.' using errcode = '22023'; end if;
  e.entry_on := coalesce(nullif(p->>'on', '')::date, skyline_private.support_today()); if e.entry_on > skyline_private.support_today() then raise exception 'The date cannot be after today.' using errcode = '22023'; end if;
  e.shared := e.kind = 'support' and coalesce((p->>'shared')::boolean, false);
  -- files of the earlier entry stay with the correction; new ones must be the person's own uploads
  select coalesce(jsonb_agg(x) filter (where coalesce(o.attachments, '[]') @> jsonb_build_array(jsonb_build_object('path', x->>'path'))), '[]'), coalesce(jsonb_agg(x) filter (where not coalesce(o.attachments, '[]') @> jsonb_build_array(jsonb_build_object('path', x->>'path'))), '[]') into v_mine, v_files
    from jsonb_array_elements(case when jsonb_typeof(p->'attachments') = 'array' then p->'attachments' else '[]' end) x;
  insert into public.support_case_entries(tenant_id, case_id, kind, entry_on, body, shared, attachments, replaces, correction_reason, client_key, created_by_name)
    values (c.tenant_id, c.id, e.kind, e.entry_on, e.body, e.shared, v_mine || public.support_clean_attachments(v_files), o.id, case when o.id is not null then left(btrim(p->>'reason'), 1000) end, v_key, skyline_private.support_actor()) returning * into e;
  if e.kind = 'support' and c.status = 'new' then update public.support_cases set status = 'in_progress', updated_by = auth.uid(), updated_at = now() where id = c.id; end if;
  if e.shared then perform skyline_private.support_tell(c, 'There is an update on your Student Support case', (p->>'email')::boolean); end if;
  return e.id;
end $fn$;

create or replace function public.support_case_close(p_id uuid, p_outcome text, p_shared boolean default false, p_email boolean default false) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases := skyline_private.support_case_open(p_id); r record;
begin
  if char_length(btrim(coalesce(p_outcome, ''))) < 3 then raise exception 'Write the outcome before closing the case.' using errcode = '22023'; end if;
  if not exists (select 1 from public.support_case_entries e where e.case_id = c.id and e.kind = 'support') then raise exception 'Add the support provided before closing the case.' using errcode = '22023'; end if;
  update public.support_cases set status = 'closed', closed_on = skyline_private.support_today(), closed_by = auth.uid(), closed_by_name = skyline_private.support_actor(), outcome = btrim(p_outcome), outcome_shared = coalesce(p_shared, false), updated_by = auth.uid(), updated_at = now() where id = c.id;
  -- the student's own requests in it are done too; no email of their own
  for r in select t.id from public.support_case_links l join public.support_tickets t on l.source = 'ticket' and t.id = l.source_id where l.case_id = c.id and l.removed_at is null and t.category = 'student_support' and t.status not in ('resolved', 'closed') loop
    update public.support_tickets set status = 'resolved', resolved_at = now(), updated_at = now() where id = r.id;
    insert into public.support_ticket_messages(ticket_id, kind, author_user, author_name, from_staff, body) values (r.id, 'event', auth.uid(), skyline_private.support_actor(), true, 'This request is finished.');
  end loop;
  if coalesce(p_shared, false) then perform skyline_private.support_tell(c, 'The outcome of your Student Support case is ready', p_email); end if;
end $fn$;

create or replace function public.support_case_reopen(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases;
begin
  perform skyline_private.support_case_write();
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason of at least 5 characters.' using errcode = '22023'; end if;
  select * into c from public.support_cases where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Case not found.' using errcode = 'P0002'; end if;
  if c.status <> 'closed' then raise exception 'This case is open.' using errcode = '22023'; end if;
  perform set_config('skyline.support_reason', left(btrim(p_reason), 1000), true);
  -- the earlier outcome and closing date stay in the history
  update public.support_cases set status = 'in_progress', closed_on = null, closed_by = null, closed_by_name = null, outcome_shared = false, follow_up_on = null, updated_by = auth.uid(), updated_at = now() where id = c.id;
  perform set_config('skyline.support_reason', '', true);
end $fn$;

/* An answer to the student in their own request; the ticket sends its one email to the student. */
create or replace function public.support_case_reply(p_case uuid, p_ticket uuid, p_body text, p_attachments jsonb default '[]'::jsonb) returns void language plpgsql security definer set search_path = 'public' as $fn$
declare c public.support_cases := skyline_private.support_case_open(p_case); t public.support_tickets;
begin
  if char_length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'Write a reply.' using errcode = '22023'; end if;
  select * into t from public.support_tickets x where x.id = p_ticket and exists (select 1 from public.support_case_links l where l.case_id = c.id and l.source = 'ticket' and l.source_id = x.id and l.removed_at is null) for update;
  if not found then raise exception 'That request is not in this case.' using errcode = 'P0002'; end if;
  if t.status = 'closed' then raise exception 'That request is closed.' using errcode = '22023'; end if;
  if exists (select 1 from public.support_ticket_messages m where m.ticket_id = t.id and m.author_user = auth.uid() and m.body = btrim(p_body) and m.created_at > now() - interval '30 seconds') then return; end if; -- a second click
  insert into public.support_ticket_messages(ticket_id, author_user, author_name, from_staff, internal, body, attachments) values (t.id, auth.uid(), skyline_private.support_actor(), true, false, btrim(p_body), public.support_clean_attachments(p_attachments));
  update public.support_tickets set status = case when status in ('open', 'in_progress') then 'waiting' else status end, last_message_at = now(), last_staff_activity_at = now(), staff_read_at = now(), updated_at = now() where id = t.id returning * into t;
  perform public.support_notify_requester(t, 'Reply on ' || t.ref, t.subject);
end $fn$;

/* Every export is written down before its rows are given out. */
create or replace function public.support_case_export(p_kind text, p_filters jsonb default '{}'::jsonb, p_case uuid default null) returns jsonb language plpgsql security definer set search_path = 'public' as $fn$
declare v_rows jsonb; v_id uuid; v_at timestamptz; c public.support_cases;
begin
  perform skyline_private.support_case_guard();
  if p_kind is null or p_kind not in ('excel', 'pdf', 'case_pdf') then raise exception 'Choose an export.' using errcode = '22023'; end if;
  if p_kind = 'case_pdf' then
    select * into c from public.support_cases where id = p_case and public.tenant_scope(tenant_id); if not found then raise exception 'Case not found.' using errcode = 'P0002'; end if;
    insert into public.support_case_history(tenant_id, case_id, action, by_name) values (c.tenant_id, c.id, 'Exported as a PDF', skyline_private.support_actor());
    v_rows := jsonb_build_array(skyline_private.support_case_full(c));
  else
    select coalesce(jsonb_agg(skyline_private.support_case_full(x) order by x.raised_on, x.case_no), '[]') into v_rows from skyline_private.support_case_find(coalesce(p_filters, '{}')) x;
  end if;
  insert into public.support_case_exports(kind, case_id, filters, case_count, by_name) values (p_kind, case when p_kind = 'case_pdf' then p_case end, coalesce(p_filters, '{}'), jsonb_array_length(v_rows), skyline_private.support_actor()) returning id, at into v_id, v_at;
  return jsonb_build_object('exportId', v_id, 'at', v_at, 'by', skyline_private.support_actor(), 'cases', v_rows);
end $fn$;

-- 8. the student's side
create or replace function public.student_support_request(p_areas text[], p_subject text, p_body text, p_attachments jsonb default '[]'::jsonb) returns jsonb language plpgsql security definer set search_path = 'public' as $fn$
declare v_areas text[] := array(select distinct x from unnest(p_areas) x order by x); t public.support_tickets; r jsonb;
begin
  if public.portal_student_id() is null then raise exception 'Student Support requests are made by the student.' using errcode = '42501'; end if;
  if cardinality(v_areas) = 0 or not (v_areas <@ array['academic', 'financial']) then raise exception 'Choose Academic, Financial Plan or both.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('support_create:' || auth.uid()::text));
  select x.* into t from public.support_tickets x join public.support_ticket_messages m on m.ticket_id = x.id and m.body = btrim(p_body) where x.requester_user = auth.uid() and x.category = 'student_support' and x.subject = btrim(p_subject) and x.created_at > now() - interval '1 minute' limit 1;
  if found then return jsonb_build_object('id', t.id, 'ref', t.ref); end if; -- a second click
  perform set_config('skyline.student_support', array_to_string(v_areas, ','), true);
  r := public.support_ticket_create('student_support', p_subject, p_body, 'normal', coalesce(p_attachments, '[]'::jsonb), null);
  perform set_config('skyline.student_support', '', true);
  return r;
end $fn$;
create or replace function skyline_private.support_ticket_areas() returns trigger language plpgsql set search_path = 'public' as $fn$
begin
  if new.category = 'student_support' and new.support_areas is null then new.support_areas := string_to_array(nullif(current_setting('skyline.student_support', true), ''), ','); end if;
  return new;
end $fn$;
create trigger support_ticket_areas before insert on public.support_tickets for each row execute function skyline_private.support_ticket_areas();

/* What the student sees of their cases: a simple status, the entries and the outcome staff chose to share. Never the notes, the priority, who works on it or that there is a case they were not told about. */
create or replace function public.my_support_cases() returns jsonb language sql stable security definer set search_path = 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'caseNo', c.case_no, 'areas', c.areas, 'raisedOn', c.raised_on, 'status', case c.status when 'new' then 'received' when 'closed' then 'closed' else 'in_progress' end,
      'outcome', case when c.outcome_shared and c.status = 'closed' then c.outcome end, 'closedOn', c.closed_on,
      'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'on', e.entry_on, 'body', e.body, 'attachments', e.attachments) order by e.entry_on desc, e.created_at desc) from public.support_case_entries e where e.case_id = c.id and e.shared and not exists (select 1 from public.support_case_entries y where y.replaces = e.id)), '[]'::jsonb),
      'tickets', coalesce((select jsonb_agg(l.source_id) from public.support_case_links l join public.support_tickets t on t.id = l.source_id where l.case_id = c.id and l.source = 'ticket' and l.removed_at is null and t.requester_user = auth.uid()), '[]'::jsonb)) order by c.raised_on desc, c.case_no desc), '[]'::jsonb)
  from public.support_cases c where c.student_id = public.portal_student_id() and (
    exists (select 1 from public.support_case_links l join public.support_tickets t on t.id = l.source_id where l.case_id = c.id and l.source = 'ticket' and l.removed_at is null and t.requester_user = auth.uid())
    or (c.outcome_shared and c.status = 'closed')
    or exists (select 1 from public.support_case_entries e where e.case_id = c.id and e.shared and not exists (select 1 from public.support_case_entries y where y.replaces = e.id))) $$;

/* A file of a case: the people of the register, or the student for an entry that is shared with them. */
create or replace function public.support_case_file_readable(p_name text) returns boolean language sql stable security definer set search_path = 'public' as $$
  select auth.uid() is not null and (
    exists (select 1 from public.support_case_entries e join public.support_cases c on c.id = e.case_id where e.attachments @> jsonb_build_array(jsonb_build_object('path', p_name))
      and ((public.support_case_can() and public.tenant_scope(c.tenant_id)) or (e.shared and c.student_id = public.portal_student_id() and not exists (select 1 from public.support_case_entries y where y.replaces = e.id))))
    or (public.support_case_can() and exists (select 1 from public.support_ticket_messages m join public.support_tickets t on t.id = m.ticket_id where m.attachments @> jsonb_build_array(jsonb_build_object('path', p_name)) and public.tenant_scope(t.tenant_id)
      and (t.category = 'student_support' or exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = t.id and l.removed_at is null))))) $$;

/* Whether this person may use the register, and the case a communication is in already (for "Add to Student Support" beside a message). */
create or replace function public.support_case_of(p_source text, p_id uuid) returns jsonb language sql stable security definer set search_path = 'public' as $$
  select jsonb_build_object('can', public.support_case_can(), 'case', case when public.support_case_can() then
    (select jsonb_build_object('id', c.id, 'caseNo', c.case_no) from public.support_case_links l join public.support_cases c on c.id = l.case_id where l.source = p_source and l.source_id = p_id and l.removed_at is null and public.tenant_scope(c.tenant_id)) end) $$;

do $$ declare f text; begin
  foreach f in array array['support_case_of(text,uuid)', 'support_cases_list(jsonb)', 'support_case_staff()', 'support_case_options(uuid)', 'support_case_queue()', 'support_case_detail(uuid)', 'support_case_create(jsonb)', 'support_case_link(uuid,text,uuid)', 'support_case_unlink(uuid,text)', 'support_case_not_support(uuid,text)',
    'support_case_change(uuid,jsonb,text)', 'support_case_entry(jsonb)', 'support_case_close(uuid,text,boolean,boolean)', 'support_case_reopen(uuid,text)', 'support_case_reply(uuid,uuid,text,jsonb)', 'support_case_export(text,jsonb,uuid)', 'student_support_request(text[],text,text,jsonb)', 'my_support_cases()', 'support_case_file_readable(text)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'skyline_private' and p.proname ~ '^support_' loop execute format('revoke all on function %s from public, anon, authenticated', f); end loop;
end $$;

-- 9. the functions that exist already, changed in place
create function pg_temp.support_patch(f regprocedure, a text, b text) returns void language plpgsql as $fn$
declare d text := replace(pg_get_functiondef(f), E'\r', ''); n integer := (length(d) - length(replace(d, a, ''))) / length(a);
begin
  if n <> 1 then raise exception 'STUDENT-SUPPORT-REGISTER: % found % times in %', a, n, f; end if;
  execute replace(d, a, b);
end $fn$;
-- the type can only come from the student's own form
select pg_temp.support_patch('public.support_ticket_create(text,text,text,text,jsonb,uuid)', $a$if p_category not in ('enrolment_documents','fees_payments','course_training','other') or not public.support_category_allowed(p_category) then$a$,
  $b$if not (p_category = 'student_support' and v_role = 'student' and coalesce(current_setting('skyline.student_support', true), '') <> '') and (p_category not in ('enrolment_documents','fees_payments','course_training','other') or not public.support_category_allowed(p_category)) then$b$);
-- a Student Support request is read by the student who sent it and by the people of the register; an agency or consultant does not see it, nor a request that is in a case
select pg_temp.support_patch('public.support_can_view(support_tickets)', $a$ if public.support_is_handler() then return$a$,
  $b$ if p_ticket.category = 'student_support' and p_ticket.requester_user <> auth.uid() and not (public.support_is_handler() and public.support_case_can()) then return false; end if;
 if public.support_is_handler() then return$b$);
select pg_temp.support_patch('public.support_can_view(support_tickets)', $a$ if p_ticket.category = 'commissions' then return$a$,
  $b$ if exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = p_ticket.id and l.removed_at is null) then return false; end if;
 if p_ticket.category = 'commissions' then return$b$);
select pg_temp.support_patch('public.support_ticket_row(support_tickets,boolean)', $a$'category', t.category,$a$, $b$'category', t.category, 'supportAreas', t.support_areas,$b$);
select pg_temp.support_patch('public.support_attachment_readable(text)', $a$public.support_can_view(t) and (not m.internal or public.support_is_handler())));$a$, $b$public.support_can_view(t) and (not m.internal or public.support_is_handler()))
  or public.support_case_file_readable(p_name));$b$);
-- one email for one action: the student hears about an answer; the words of a Student Support request go to nobody else
select pg_temp.support_patch('public.support_ticket_email_after_message()', $a$  if not found then return new; end if;
$a$, $b$  if not found then return new; end if;
  if t.category = 'student_support' and (new.internal or not coalesce(new.from_staff, false)) then return new; end if;
$b$);
select pg_temp.support_patch('public.support_ticket_email_after_message()', $a$      union all select v_actor_email, v_actor_is_staff
      union all select nr.email, true from public.support_notification_recipients nr$a$, $b$      union all select v_actor_email, v_actor_is_staff where t.category <> 'student_support'
      union all select nr.email, true from public.support_notification_recipients nr where t.category <> 'student_support'$b$);
-- the card on Compliance > Registers
select pg_temp.support_patch('public.compliance_register_summary()', $a$'wellbeingAllowed', true, 'wellbeingOnly', true);$a$, $b$'wellbeingAllowed', true, 'wellbeingOnly', true, 'support', skyline_private.support_case_counts(v_today, v_soon));$b$);
select pg_temp.support_patch('public.compliance_register_summary()', $a$    'wellbeingAllowed', public.compliance_wellbeing_can());$a$, $b$    'support', case when public.support_case_can() then skyline_private.support_case_counts(v_today, v_soon) end,
    'wellbeingAllowed', public.compliance_wellbeing_can());$b$);
create or replace function skyline_private.support_case_counts(p_today date, p_soon integer) returns jsonb language sql stable security definer set search_path = 'public' as $$
  select jsonb_build_object('open', count(*), 'dueSoon', count(*) filter (where follow_up_on > p_today and follow_up_on <= p_today + p_soon), 'overdue', count(*) filter (where follow_up_on <= p_today),
    'waiting', (select count(*) from public.support_tickets t where t.category = 'student_support' and public.tenant_scope(t.tenant_id) and not exists (select 1 from public.support_case_links l where l.source = 'ticket' and l.source_id = t.id and l.removed_at is null)))
  from public.support_cases where status <> 'closed' and public.tenant_scope(tenant_id) $$;
revoke all on function skyline_private.support_case_counts(date, integer) from public, anon, authenticated;
notify pgrst, 'reload schema';
