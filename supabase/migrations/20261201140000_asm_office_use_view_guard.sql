-- ASM-OFFICE-USE + VIEW-AS-GUARD (owner, 2026-12-01).
-- Office use: "after a trainer marks a unit Competent (or signs it off), an Admin must complete an office use step before the unit counts as
-- finished: reviews and can edit the attempt and marking dates, enters initials / signature and the office-use date, confirms; record who,
-- when and every date changed (old -> new); status until then 'awaiting office use'; unit outcome / AVETMISS final only after office use;
-- an admin queue". Decisions: D the AVETMISS end date = the final marking date; E prerequisites, qualification completion and certificates
-- wait for office use, the batch allocation still completes at sign-off; F a final Not Yet Competent (30) also needs office use; G the
-- student sees "Result being finalised" until office use is done; H the Units tab "Edit dates" stays for corrections (Admin / RTO Manager,
-- reason, audited) and keeps the date order. Date rules (database, admins too): attempt 1 date = the submission date or a date the admin
-- enters; marking n >= attempt n; attempt n+1 >= marking n; otherwise admin dates are open.
-- Switch view: "block signing, marking, assessor sign-off, unit outcomes and office use while an admin is in Switch view (clear message);
-- record the real admin on any write made in Switch view".
--
-- (1) admin_view_current(): the open Switch view of this request (the signed-in person's session that began within 5 minutes after an
--     admin's switch to them, admin_view_events); cached per transaction and session.
-- (2) admin_view_block: refuses signatures, marking, sign-off, unit outcomes and office use in Switch view (42501, a clear message).
-- (3) admin_view_writes + admin_view_write_log: every row written in Switch view (all tables of public and hr) records the real admin.
-- (4) asm_attempts.attempt_on (the official attempt date; the submission day when empty); the date order checked at commit for the whole
--     chain of a student's attempts (asm_attempt_date_order); asm_attempts_dates compares the marking date with that attempt date and lets
--     office use / corrections move a released marking date (asm.office_use).
-- (5) asm_office_use (+ asm_office_use_changes): a final result (20 or 30) signed after this release waits for office use; the batch
--     allocation completes at sign-off; asm_outcome_apply writes the AVETMISS outcome only when office use is done, with the final marking
--     date as the end date. Earlier results are not touched (asm_office_use_settings.active_from).
-- (6) asm_office_use_confirm, asm_attempt_dates_correct, asm_office_use_queue, asm_office_use_get, asm_office_use_for_enrolment
--     (Admin / RTO Manager); the student's attempt shows no result until office use (finalising).
-- (7) unit_result_dates_fix keeps the order: the start is not after the first attempt date, the end not before the last marking date.

-- ---------------------------------------------------------------- (1) - (3) Switch view
create table if not exists public.admin_view_writes (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  event_id uuid,
  admin_auth_user uuid,
  admin_name text,
  target_auth_user uuid,
  target_name text,
  session_id uuid,
  table_name text not null,
  op text not null,
  row_id text
);
create index if not exists admin_view_writes_event_idx on public.admin_view_writes (event_id, at);
alter table public.admin_view_writes enable row level security;
revoke all on public.admin_view_writes from public, anon, authenticated;
comment on table public.admin_view_writes is 'VIEW-AS-GUARD: every row written while an admin was in Switch view, with the real admin.'; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.

create or replace function public.admin_view_current() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sid text := nullif(coalesce(auth.jwt()->>'session_id', ''), ''); v_cache text := coalesce(current_setting('skyline.view_switch', true), ''); r jsonb;
begin
  if auth.uid() is null or v_sid is null then return null; end if;
  if v_cache like v_sid || '|%' then
    v_cache := substr(v_cache, length(v_sid) + 2);
    return case when v_cache = 'none' then null else v_cache::jsonb end;
  end if;
  select jsonb_build_object('eventId', v.id, 'adminAuthUser', v.admin_auth_user, 'adminName', v.admin_name, 'targetAuthUser', v.target_auth_user, 'targetName', v.target_name, 'sessionId', s.id)
    into r
    from public.admin_view_events v join auth.sessions s on s.id = v_sid::uuid and s.user_id = auth.uid()
   where v.target_auth_user = auth.uid() and s.created_at between v.created_at and v.created_at + interval '5 minutes' -- rule-policy: technical view-as-guard VIEW-AS-GUARD (owner 2026-12-01): the Switch view session begins right after the admin's switch; no configurable value.
   order by v.created_at desc limit 1;
  perform set_config('skyline.view_switch', v_sid || '|' || coalesce(r::text, 'none'), true);
  return r;
end $$;
revoke all on function public.admin_view_current() from public, anon;
grant execute on function public.admin_view_current() to authenticated;

create or replace function public.admin_view_block() returns trigger
language plpgsql security definer set search_path = public as $$
declare v jsonb := public.admin_view_current(); c text; blocked boolean := false; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
begin
  if v is null then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_argv[0] = 'all' or tg_op = 'DELETE' then
    blocked := tg_argv[0] = 'all';
  elsif tg_op = 'UPDATE' then
    foreach c in array string_to_array(tg_argv[0], ',') loop
      if (to_jsonb(new)->c) is distinct from (to_jsonb(old)->c) then blocked := true; end if;
    end loop;
  end if;
  if blocked then
    raise exception 'Switch view: you are signed in as % (opened by %). Signing, marking, assessor sign-off, unit results and office use are blocked in Switch view. Go Back to admin; the person signs or marks themselves.',
      coalesce(v->>'targetName', 'another person'), coalesce(v->>'adminName', 'an administrator') using errcode = '42501'; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.admin_view_block() from public, anon, authenticated;

create or replace function public.admin_view_write_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.uid() is null then return null; end if;
  v := public.admin_view_current();
  if v is null then return null; end if;
  insert into public.admin_view_writes(event_id, admin_auth_user, admin_name, target_auth_user, target_name, session_id, table_name, op, row_id)
  values ((v->>'eventId')::uuid, (v->>'adminAuthUser')::uuid, v->>'adminName', (v->>'targetAuthUser')::uuid, v->>'targetName', (v->>'sessionId')::uuid, -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
          tg_table_schema || '.' || tg_table_name, tg_op, case when tg_op = 'DELETE' then to_jsonb(old)->>'id' else to_jsonb(new)->>'id' end);
  return null;
end $$;
revoke all on function public.admin_view_write_log() from public, anon, authenticated;

-- signatures, marking, sign-off, unit results and office use: refused in Switch view
do $g$
declare r record;
begin
  for r in select * from (values
      ('public.asm_pdf_signatures', 'all'), ('public.asm_attempt_signatures', 'all'), ('public.asm_saved_signatures', 'all'),
      ('public.application_signatures', 'all'), ('public.enrollment_application_consents', 'all'),
      ('public.asm_unit_outcomes', 'all'), ('public.asm_results', 'all'), ('public.asm_task_results', 'all'), ('public.asm_feedback', 'all'), ('public.asm_reassessments', 'all'),
      ('public.asm_attempts', 'state,outcome,marked_on,marked_by,assessor_responses,overall_feedback,returned_at,finalised_at,acknowledged_at,attempt_on'),
      ('public.cms_users', 'signature_png'), ('public.enrollment_offer_letters', 'signed_at'),
      ('public.agency_onboarding', 'signed_at,application_signed_at,slit_signature,signature_event'),
      ('hr.sign_recipients', 'signed_at,signature_image,signature_hash,signature_kind'), ('hr.sign_requests', 'signed_at'), ('hr.staff_offers', 'signed_at')
    ) as x(t, mode) loop
    execute format('drop trigger if exists a00_admin_view_block on %s', r.t); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
    execute format('create trigger a00_admin_view_block before insert or update or delete on %s for each row execute function public.admin_view_block(%L)', r.t, r.mode);
  end loop;
end $g$;

-- ---------------------------------------------------------------- (4) attempt dates
alter table public.asm_attempts add column if not exists attempt_on date;
comment on column public.asm_attempts.attempt_on is 'ASM-OFFICE-USE: the official attempt date set by an admin (office use / correction); empty = the submission day.';

create or replace function public.asm_json_date(p jsonb, p_key text) returns date
language plpgsql immutable set search_path = public as $$
begin
  return nullif(btrim(coalesce(p->>p_key, '')), '')::date;
exception when others then
  raise exception 'Enter a valid date (%).', p_key using errcode = '22007';
end $$;
revoke all on function public.asm_json_date(jsonb, text) from public, anon, authenticated;

create or replace function public.asm_attempt_day(p_attempt_on date, p_submitted timestamptz) returns date
language sql stable set search_path = public as $$
 select coalesce(p_attempt_on, (p_submitted at time zone public.institution_tz())::date);
$$;
revoke all on function public.asm_attempt_day(date, timestamptz) from public, anon;
grant execute on function public.asm_attempt_day(date, timestamptz) to authenticated;

-- the whole chain of a student's attempts on one assignment, in attempt order: marking n >= attempt n; attempt n+1 >= marking n
create or replace function public.asm_attempt_date_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare t record; v_prev_mark date; v_prev_no integer; v_day date;
begin
  for t in select a.attempt_no, public.asm_attempt_day(a.attempt_on, a.submitted_at) as day, a.marked_on from public.asm_attempts a
            where a.assignment_id = new.assignment_id and a.student_id = new.student_id and a.state <> 'void' and (a.submitted_at is not null or a.attempt_on is not null) -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the attempt / marking date order; no configurable value.
            order by a.attempt_no loop
    v_day := t.day;
    if v_prev_mark is not null and v_day is not null and v_day < v_prev_mark then
      raise exception 'Attempt % is dated % but attempt % was marked on %: an attempt cannot be dated before the previous marking.', t.attempt_no, to_char(v_day, 'DD/MM/YYYY'), v_prev_no, to_char(v_prev_mark, 'DD/MM/YYYY') using errcode = '23514';
    end if;
    if t.marked_on is not null and v_day is not null and t.marked_on < v_day then
      raise exception 'Attempt % was marked on % but is dated %: the marking cannot be before the attempt.', t.attempt_no, to_char(t.marked_on, 'DD/MM/YYYY'), to_char(v_day, 'DD/MM/YYYY') using errcode = '23514';
    end if;
    if t.marked_on is not null then v_prev_mark := t.marked_on; v_prev_no := t.attempt_no; end if;
  end loop;
  return null;
end $$;
revoke all on function public.asm_attempt_date_order() from public, anon, authenticated;
drop trigger if exists zz_asm_attempt_date_order on public.asm_attempts;
create constraint trigger zz_asm_attempt_date_order after insert or update of attempt_on, marked_on, submitted_at, state on public.asm_attempts
  deferrable initially deferred for each row execute function public.asm_attempt_date_order();

-- in-place patches (anchors checked: each must occur exactly as often as expected; skipped when already applied)
create function pg_temp.asm_patch(p_fn regprocedure, p_from text, p_to text, p_count integer) returns void language plpgsql as $f$
declare d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n'); n integer;
begin
  if position(p_to in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> p_count then raise exception 'ASM-OFFICE-USE anchor in %: found % (expected %): %', p_fn, n, p_count, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;
select pg_temp.asm_patch('public.asm_attempts_dates()', 'v_day := (new.submitted_at at time zone v_tz)::date;', 'v_day := public.asm_attempt_day(new.attempt_on, new.submitted_at);', 1);
select pg_temp.asm_patch('public.asm_attempts_dates()', 'if old.state in (''returned'', ''final'') and new.state <> ''void'' then', 'if old.state in (''returned'', ''final'') and new.state <> ''void'' and coalesce(current_setting(''asm.office_use'', true), '''') <> ''on'' then', 1);

-- ---------------------------------------------------------------- (5) office use
create table if not exists public.asm_office_use_settings (
  id boolean primary key default true check (id), -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  active_from timestamptz not null default now()
);
insert into public.asm_office_use_settings(id) values (true) on conflict (id) do nothing;
alter table public.asm_office_use_settings enable row level security;
revoke all on public.asm_office_use_settings from public, anon, authenticated;
comment on table public.asm_office_use_settings is 'ASM-OFFICE-USE: results signed from active_from on wait for office use (earlier ones are not touched).';

create table if not exists public.asm_office_use (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  tenant_id uuid,
  outcome_id uuid not null unique references public.asm_unit_outcomes(id),
  student_id uuid not null references public.enrollment_students(id),
  unit_id text not null,
  assessment_id uuid,
  intake_id uuid,
  outcome text not null,
  code text not null,
  status text not null default 'awaiting' check (status in ('awaiting', 'done', 'superseded')), -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): awaiting until an admin completes office use; no configurable value.
  done_at timestamptz,
  done_by uuid,
  done_name text,
  initials text,
  signature_png text,
  office_date date,
  note text
);
create index if not exists asm_office_use_status_idx on public.asm_office_use (status, created_at desc);
create index if not exists asm_office_use_student_idx on public.asm_office_use (student_id, unit_id);
alter table public.asm_office_use enable row level security;
revoke all on public.asm_office_use from public, anon, authenticated;
comment on table public.asm_office_use is 'ASM-OFFICE-USE: a final unit result waiting for (or completed by) the admin office-use step.';

create table if not exists public.asm_office_use_changes (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default now(),
  office_use_id uuid references public.asm_office_use(id),
  attempt_id uuid not null references public.asm_attempts(id),
  field text not null check (field in ('attempt_on', 'marked_on')), -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the two dates an admin can set; no configurable value.
  old_value date,
  new_value date,
  kind text not null check (kind in ('office_use', 'correction')), -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): office use or a later correction; no configurable value.
  reason text,
  changed_by uuid,
  changed_name text
);
create index if not exists asm_office_use_changes_attempt_idx on public.asm_office_use_changes (attempt_id, changed_at);
alter table public.asm_office_use_changes enable row level security;
revoke all on public.asm_office_use_changes from public, anon, authenticated;

do $g$ begin
  execute 'drop trigger if exists a00_admin_view_block on public.asm_office_use'; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  execute 'create trigger a00_admin_view_block before insert or update or delete on public.asm_office_use for each row execute function public.admin_view_block(''all'')';
  execute 'drop trigger if exists a00_admin_view_block on public.asm_office_use_changes'; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  execute 'create trigger a00_admin_view_block before insert or update or delete on public.asm_office_use_changes for each row execute function public.admin_view_block(''all'')';
end $g$;

create or replace function public.asm_office_pending(p_attempt uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
                  join public.asm_office_use u on u.student_id = t.student_id and u.assessment_id = a.assessment_id and u.status = 'awaiting' -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the result waits for office use; no configurable value.
                 where t.id = p_attempt);
$$;
revoke all on function public.asm_office_pending(uuid) from public, anon;
grant execute on function public.asm_office_pending(uuid) to authenticated;

-- the AVETMISS outcome of a unit result: final results (20, 30) wait for office use; then the end date is the final marking date
create or replace function public.asm_outcome_apply(p_outcome uuid, p_log boolean default true) returns text -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
language plpgsql security definer set search_path = public as $$
declare
  o public.asm_unit_outcomes; v_day date;
  v_assignment uuid; v_used integer := 0; v_max integer; v_code text; v_matches integer;
  v_from timestamptz; u public.asm_office_use;
begin
  select * into o from public.asm_unit_outcomes where id = p_outcome;
  if o.id is null then return 'no_outcome'; end if;
  v_day := (o.signed_at at time zone public.institution_tz())::date;
  if o.outcome = 'C' then
    v_code := '20';
  elsif o.outcome = 'NYC' then
    select t.assignment_id into v_assignment
      from asm_attempts t join asm_assignments a on a.id = t.assignment_id
     where a.assessment_id = o.assessment_id and t.student_id = o.student_id
     order by t.attempt_no desc, t.created_at desc limit 1;
    select count(*) into v_used
      from asm_attempts t join asm_assignments a on a.id = t.assignment_id
     where a.assessment_id = o.assessment_id and t.student_id = o.student_id
       and t.voided_at is null and t.submitted_at is not null and t.attempt_no > public.asm_round_start(t.assignment_id, t.student_id);
    v_max := case when v_assignment is not null then asm_max_attempts(v_assignment) end;
    v_code := case when v_max is null or v_used >= v_max then '30' else '70' end;
  else
    return 'not_reportable';
  end if;
  -- ASM-OFFICE-USE (owner 2026-12-01, decisions D, E, F): a final result waits for the admin's office use
  if v_code in ('20', '30') then -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): final results (20, 30) wait for office use; no configurable value.
    select active_from into v_from from public.asm_office_use_settings where id;
    if v_from is not null and o.created_at >= v_from then
      select * into u from public.asm_office_use where outcome_id = o.id;
      if u.id is null or u.status <> 'done' then -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
        if u.id is null then
          update public.asm_office_use set status = 'superseded' where student_id = o.student_id and unit_id = o.unit_id and status = 'awaiting'; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): a later result replaces the waiting one; no configurable value.
          insert into public.asm_office_use(tenant_id, outcome_id, student_id, unit_id, assessment_id, intake_id, outcome, code)
          values (o.tenant_id, o.id, o.student_id, o.unit_id, o.assessment_id, o.intake_id, o.outcome, v_code);
          -- E: the batch allocation completes at sign-off (the class is over); the unit is not finished until office use
          update public.batch_allocations a set allocation_status = 'completed' from public.intake_enrolments e -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01 decision E): the allocation completes at sign-off; no configurable value.
           where e.id = a.enrolment_id and e.student_id = o.student_id and a.unit_id = o.unit_id and a.allocation_status in ('active', 'suspended'); -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01 decision E): the allocation completes at sign-off; no configurable value.
        end if;
        return 'awaiting_office_use';
      end if;
      -- D: the end date is the final marking date
      v_day := coalesce((select max(t.marked_on) from public.asm_attempts t where t.id = any(o.evidence_attempt_ids) and t.state <> 'void'),
                        (select max(t.marked_on) from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
                          where a.assessment_id = o.assessment_id and t.student_id = o.student_id and t.state <> 'void'), v_day); -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01 decision D): the end date is the final marking date; no configurable value.
    end if;
  end if;
  select count(*) into v_matches from lms_unit_students u2
   where u2.student_id = o.student_id and u2.unit_id = o.unit_id
     and (o.intake_id is null or u2.intake_id = o.intake_id);
  if v_matches <> 1 then
    if p_log then
      insert into avetmiss_outcome_reconcile (outcome_id, student_id, unit_id, intake_id, reason, matches)
      values (o.id, o.student_id, o.unit_id, o.intake_id,
              case when v_matches = 0 then 'no_unit_enrolment' else 'ambiguous_unit_enrolment' end, v_matches); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
    end if;
    return case when v_matches = 0 then 'no_unit_enrolment' else 'ambiguous_unit_enrolment' end; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  end if;
  update lms_unit_students u2
     set outcome_code = v_code, outcome_recorded_at = now(), outcome_recorded_by = o.signed_by,
         actual_end_date = case when v_code = '70' then null else v_day end,
         actual_start_date = coalesce(u2.actual_start_date, least(u2.assigned_start_date, v_day))
   where u2.student_id = o.student_id and u2.unit_id = o.unit_id
     and (o.intake_id is null or u2.intake_id = o.intake_id)
     and coalesce(u2.outcome_code, '') not in ('40', '41', '51', '52', '60', '61'); -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): staff-set outcomes are never overwritten, as before; no configurable value.
  return v_code;
end $$;

-- the attempts of one office use, with their dates
create or replace function public.asm_office_use_attempts(p_student uuid, p_assessment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'attemptNo', t.attempt_no, 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at,
   'attemptOn', public.asm_attempt_day(t.attempt_on, t.submitted_at), 'attemptOnSet', t.attempt_on is not null, 'markedOn', t.marked_on,
   'markedBy', (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.auth_user_id = t.marked_by limit 1), -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
   'changes', coalesce((select jsonb_agg(jsonb_build_object('field', c.field, 'old', c.old_value, 'new', c.new_value, 'kind', c.kind, 'reason', c.reason, 'by', c.changed_name, 'at', c.changed_at) order by c.changed_at)
                        from public.asm_office_use_changes c where c.attempt_id = t.id), '[]'::jsonb)) order by t.attempt_no), '[]'::jsonb)
 from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
 where t.student_id = p_student and a.assessment_id = p_assessment and t.state <> 'void' and t.submitted_at is not null; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): submitted attempts only; no configurable value.
$$;
revoke all on function public.asm_office_use_attempts(uuid, uuid) from public, anon, authenticated;

create or replace function public.asm_office_use_row(u public.asm_office_use) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('id', u.id, 'status', u.status, 'outcome', u.outcome, 'code', u.code, 'createdAt', u.created_at,
   'student', (select jsonb_build_object('id', s.id, 'name', s.full_name, 'email', s.email) from public.enrollment_students s where s.id = u.student_id), -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
   'unit', (select jsonb_build_object('id', cu.id, 'code', cu.code, 'name', cu.name, 'courseId', cu.course_id) from public.cms_course_units cu where cu.id = u.unit_id),
   'assessment', (select jsonb_build_object('id', x.id, 'title', x.title) from public.asm_assessments x where x.id = u.assessment_id),
   'intake', (select public.intake_group_name(u.intake_id)),
   'trainer', (select o.signed_name from public.asm_unit_outcomes o where o.id = u.outcome_id),
   'signedAt', (select o.signed_at from public.asm_unit_outcomes o where o.id = u.outcome_id),
   'doneAt', u.done_at, 'doneName', u.done_name, 'initials', u.initials, 'officeDate', u.office_date, 'note', u.note);
$$;
revoke all on function public.asm_office_use_row(public.asm_office_use) from public, anon, authenticated;

-- (6) the admin queue
create or replace function public.asm_office_use_queue(p_filters jsonb default '{}'::jsonb) returns jsonb -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
language plpgsql stable security definer set search_path = public as $$
declare f jsonb := coalesce(p_filters, '{}'::jsonb); q text := lower(btrim(coalesce(f->>'q', '')));
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager sees the office-use queue.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'awaiting', (select count(*) from public.asm_office_use u where u.status = 'awaiting' and public.tenant_scope(u.tenant_id)), -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the count of waiting results; no configurable value.
    'rows', coalesce((select jsonb_agg(public.asm_office_use_row(u) order by u.created_at desc) from (
      select u.* from public.asm_office_use u
       where public.tenant_scope(u.tenant_id)
         and u.status = coalesce(nullif(f->>'status', ''), 'awaiting') -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the queue shows waiting results by default; no configurable value.
         and (nullif(f->>'courseId', '') is null or exists (select 1 from public.cms_course_units cu where cu.id = u.unit_id and cu.course_id = f->>'courseId'))
         and (nullif(f->>'unitId', '') is null or u.unit_id = f->>'unitId')
         and (nullif(f->>'intakeId', '') is null or u.intake_id = (f->>'intakeId')::uuid)
         and (nullif(f->>'trainer', '') is null or exists (select 1 from public.asm_unit_outcomes o where o.id = u.outcome_id and o.signed_name ilike '%' || (f->>'trainer') || '%'))
         and (nullif(f->>'from', '') is null or u.created_at >= (f->>'from')::date)
         and (nullif(f->>'to', '') is null or u.created_at < (f->>'to')::date + 1)
         and (q = '' or exists (select 1 from public.enrollment_students s where s.id = u.student_id and (lower(s.full_name) like '%' || q || '%' or lower(coalesce(s.email, '')) like '%' || q || '%'))) -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
       order by u.created_at desc limit 500) u), '[]'::jsonb)); -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): at most 500 rows per view; no configurable value.
end $$;
revoke all on function public.asm_office_use_queue(jsonb) from public, anon;
grant execute on function public.asm_office_use_queue(jsonb) to authenticated;

create or replace function public.asm_office_use_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u public.asm_office_use;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager completes office use.' using errcode = '42501'; end if;
  select * into u from public.asm_office_use where id = p_id and public.tenant_scope(tenant_id);
  if u.id is null then raise exception 'Office use not found' using errcode = 'P0002'; end if;
  return public.asm_office_use_row(u) || jsonb_build_object('attempts', public.asm_office_use_attempts(u.student_id, u.assessment_id));
end $$;
revoke all on function public.asm_office_use_get(uuid) from public, anon;
grant execute on function public.asm_office_use_get(uuid) to authenticated;

-- the Units tab and the assignment drawer: the latest office use per unit / per student and assessment
create or replace function public.asm_office_use_for_enrolment(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments;
begin
  if not (public.asm_is_admin() or public.batch_admin()) then raise exception 'Only staff can see office use.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(x.unit_id, public.asm_office_use_row(x)) from (
    select distinct on (u.unit_id) u.* from public.asm_office_use u where u.student_id = e.student_id and u.status <> 'superseded' -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the current office use of each unit; no configurable value.
     order by u.unit_id, u.created_at desc) x), '{}'::jsonb);
end $$;
revoke all on function public.asm_office_use_for_enrolment(uuid) from public, anon;
grant execute on function public.asm_office_use_for_enrolment(uuid) to authenticated;

create or replace function public.asm_office_use_json(p_assignment uuid, p_student uuid) returns jsonb
language sql stable security definer set search_path = public as $$
 select public.asm_office_use_row(u) from public.asm_office_use u join public.asm_assignments a on a.assessment_id = u.assessment_id
  where a.id = p_assignment and u.student_id = p_student and u.status <> 'superseded' order by u.created_at desc limit 1; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the current office use of the student; no configurable value.
$$;
revoke all on function public.asm_office_use_json(uuid, uuid) from public, anon, authenticated;

-- one attempt's dates: office use or a later correction (the date order is checked when the transaction ends)
create or replace function public.asm_office_set_dates(p_attempt uuid, p_attempt_on date, p_marked_on date, p_kind text, p_reason text, p_office_use uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare t public.asm_attempts; v_old date; n integer := 0; v_name text;
begin
  select * into t from public.asm_attempts where id = p_attempt for update;
  if t.id is null or t.state = 'void' or t.submitted_at is null then raise exception 'Attempt not found' using errcode = 'P0002'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): only submitted attempts have dates to set; no configurable value.
  select name into v_name from public.cms_users where auth_user_id = auth.uid() limit 1;
  v_old := public.asm_attempt_day(t.attempt_on, t.submitted_at);
  perform set_config('asm.office_use', 'on', true);
  if p_attempt_on is not null and p_attempt_on is distinct from v_old then
    insert into public.asm_office_use_changes(office_use_id, attempt_id, field, old_value, new_value, kind, reason, changed_by, changed_name)
    values (p_office_use, t.id, 'attempt_on', v_old, p_attempt_on, p_kind, p_reason, auth.uid(), v_name);
    n := n + 1;
  end if;
  if p_marked_on is not null and p_marked_on is distinct from t.marked_on then
    insert into public.asm_office_use_changes(office_use_id, attempt_id, field, old_value, new_value, kind, reason, changed_by, changed_name)
    values (p_office_use, t.id, 'marked_on', t.marked_on, p_marked_on, p_kind, p_reason, auth.uid(), v_name);
    n := n + 1;
  end if;
  if n > 0 then
    update public.asm_attempts set attempt_on = case when p_attempt_on is not null and p_attempt_on is distinct from v_old then p_attempt_on else attempt_on end,
      marked_on = coalesce(p_marked_on, marked_on) where id = t.id;
  end if;
  perform set_config('asm.office_use', '', true);
  return n;
end $$;
revoke all on function public.asm_office_set_dates(uuid, date, date, text, text, uuid) from public, anon, authenticated;

create or replace function public.asm_office_use_confirm(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.asm_office_use; x jsonb; v_initials text := upper(btrim(coalesce(p_data->>'initials', ''))); v_sig text := coalesce(p_data->>'signature', '');
  v_date date := public.asm_json_date(p_data, 'officeDate'); v_name text; n integer := 0; v_code text; v_title text; v_att public.asm_attempts;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager completes office use.' using errcode = '42501'; end if;
  select * into u from public.asm_office_use where id = public.asm_json_uuid(p_data, 'officeUseId') and public.tenant_scope(tenant_id) for update;
  if u.id is null then raise exception 'Office use not found' using errcode = 'P0002'; end if;
  if u.status <> 'awaiting' then raise exception 'Office use is already done for this result, or a later result replaced it.' using errcode = '22023'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): office use is done once; no configurable value.
  if v_initials !~ '^[A-Z]{1,5}$' then raise exception 'Enter your initials (1 to 5 letters).' using errcode = '23514'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): initials are 1 to 5 letters; no configurable value.
  if v_sig !~ '^data:image/png;base64,' or length(v_sig) < 200 then raise exception 'Sign in the signature box.' using errcode = '23514'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): a drawn or saved signature is required; no configurable value.
  if v_date is null then raise exception 'Enter the office-use date.' using errcode = '23514'; end if;
  select name into v_name from public.cms_users where auth_user_id = auth.uid() limit 1;
  for x in select * from jsonb_array_elements(coalesce(p_data->'dates', '[]'::jsonb)) loop
    select t.* into v_att from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
     where t.id = public.asm_json_uuid(x, 'attemptId') and t.student_id = u.student_id and a.assessment_id = u.assessment_id;
    if v_att.id is null then raise exception 'That attempt does not belong to this result.' using errcode = '22023'; end if;
    n := n + public.asm_office_set_dates(v_att.id, public.asm_json_date(x, 'attemptOn'), public.asm_json_date(x, 'markedOn'), 'office_use', nullif(btrim(coalesce(p_data->>'note', '')), ''), u.id);
  end loop;
  update public.asm_office_use set status = 'done', done_at = now(), done_by = auth.uid(), done_name = coalesce(v_name, 'Administrator'), initials = v_initials, -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
    signature_png = v_sig, office_date = v_date, note = nullif(btrim(coalesce(p_data->>'note', '')), '') where id = u.id;
  v_code := public.asm_outcome_apply(u.outcome_id, true);
  perform public.asm_log('admin', 'office_use_confirm', 'office_use', u.id::text,
    jsonb_build_object('studentId', u.student_id, 'unitId', u.unit_id, 'initials', v_initials, 'officeDate', v_date, 'datesChanged', n, 'avetmiss', v_code), u.tenant_id);
  select title into v_title from public.asm_assessments where id = u.assessment_id;
  perform public.asm_notify_student(u.student_id, 'outcome', 'Your result is final: ' || coalesce(v_title, 'assessment'), 'Open My Assessments to see it.', null, null, u.tenant_id);
  return jsonb_build_object('ok', true, 'avetmiss', v_code, 'datesChanged', n);
end $$;
revoke all on function public.asm_office_use_confirm(jsonb) from public, anon;
grant execute on function public.asm_office_use_confirm(jsonb) to authenticated;

-- H: a later correction of an attempt's dates (reason, audited); a finished unit's AVETMISS end date follows the final marking date
create or replace function public.asm_attempt_dates_correct(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.asm_attempts; v_reason text := btrim(coalesce(p_data->>'reason', '')); n integer; u public.asm_office_use; v_assessment uuid;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager corrects attempt dates.' using errcode = '42501'; end if;
  if char_length(v_reason) < 3 then raise exception 'Say why the dates are corrected.' using errcode = '23514'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01 decision H): a correction needs a reason; no configurable value.
  select * into t from public.asm_attempts where id = public.asm_json_uuid(p_data, 'attemptId') and public.tenant_scope(tenant_id);
  if t.id is null then raise exception 'Attempt not found' using errcode = 'P0002'; end if;
  select a.assessment_id into v_assessment from public.asm_assignments a where a.id = t.assignment_id;
  select * into u from public.asm_office_use where student_id = t.student_id and assessment_id = v_assessment and status <> 'superseded' order by created_at desc limit 1; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01 decision H): the current office use; no configurable value.
  n := public.asm_office_set_dates(t.id, public.asm_json_date(p_data, 'attemptOn'), public.asm_json_date(p_data, 'markedOn'), 'correction', v_reason, u.id);
  perform public.asm_log('admin', 'attempt_dates_correct', 'attempt', t.id::text, jsonb_build_object('changes', n, 'reason', v_reason), t.tenant_id);
  if u.status = 'done' then perform public.asm_outcome_apply(u.outcome_id, true); end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  return jsonb_build_object('ok', true, 'changes', n);
end $$;
revoke all on function public.asm_attempt_dates_correct(jsonb) from public, anon;
grant execute on function public.asm_attempt_dates_correct(jsonb) to authenticated;

-- G: the student sees no result until office use (finalising)
select pg_temp.asm_patch('public.asm_student(text, jsonb)', '''outcome'', case when t.state in (''returned'', ''final'') then t.outcome end,',
  '''outcome'', case when t.state = ''returned'' or (t.state = ''final'' and not public.asm_office_pending(t.id)) then t.outcome end, ''finalising'', t.state = ''final'' and public.asm_office_pending(t.id),', 1);
select pg_temp.asm_patch('public.asm_attempt_json(uuid, text)', 'v_show := p_role <> ''student'' or t.state in (''returned'', ''final'');',
  'v_show := p_role <> ''student'' or t.state = ''returned'' or (t.state = ''final'' and not public.asm_office_pending(t.id));', 1);
-- the assignment drawer shows each student's office use
select pg_temp.asm_patch('public.asm_admin(text, jsonb)', '''override'', coalesce(x.dates_override, false), ''overrideReason'', x.override_reason,',
  '''override'', coalesce(x.dates_override, false), ''overrideReason'', x.override_reason, ''officeUse'', public.asm_office_use_json(v_id, s.id),', 1);
-- (7) H: the Units tab Edit dates keeps the attempt / marking order
select pg_temp.asm_patch('public.unit_result_dates_fix(uuid, text, date, date, text)', 'if v_reason is null or length(v_reason) < 3 then raise exception ''Say why the dates are corrected.'' using errcode = ''22023''; end if;',
  'if v_reason is null or length(v_reason) < 3 then raise exception ''Say why the dates are corrected.'' using errcode = ''22023''; end if;
 -- ASM-OFFICE-USE (owner 2026-12-01 decision H): the unit''s start is not after its first attempt and its end not before its last marking
 if p_end < (select max(t.marked_on) from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id join public.asm_assessments s on s.id = a.assessment_id
              where t.student_id = e.student_id and s.unit_id = p_unit and t.state <> ''void'') then
  raise exception ''The end date cannot be before the last marking date (%).'', to_char((select max(t.marked_on) from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id join public.asm_assessments s on s.id = a.assessment_id
              where t.student_id = e.student_id and s.unit_id = p_unit and t.state <> ''void''), ''DD Mon YYYY'') using errcode = ''23514'';
 end if;
 if p_start is not null and p_start > (select min(public.asm_attempt_day(t.attempt_on, t.submitted_at)) from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id join public.asm_assessments s on s.id = a.assessment_id
              where t.student_id = e.student_id and s.unit_id = p_unit and t.state <> ''void'' and t.submitted_at is not null) then
  raise exception ''The start date cannot be after the first attempt date.'' using errcode = ''23514'';
 end if;', 1);

-- E: a result awaiting office use is not a result yet for prerequisites, completion, certificates and the Units tab
create or replace function public.rto_unit_outcome(p_student uuid, p_unit text) returns table(outcome text, signed_on date)
language sql stable security definer set search_path = public as $$
 select x.outcome, (x.signed_at at time zone (select public.institution_tz()))::date from (
   select z.* from public.asm_unit_outcomes z
    where z.student_id = p_student and z.unit_id = p_unit and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
    order by z.signed_at desc limit 1) x
 where not exists (select 1 from public.asm_office_use u where u.outcome_id = x.id and u.status <> 'done'); -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01 decision E): a result counts after office use; no configurable value.
$$;
select pg_temp.asm_patch('public.course_completion_units(uuid)', 'where z.student_id = e.student_id and z.unit_id = u.id and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)',
  'where z.student_id = e.student_id and z.unit_id = u.id and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id) and not exists (select 1 from public.asm_office_use ou where ou.outcome_id = z.id and ou.status <> ''done'')', 1); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
select pg_temp.asm_patch('public.qualification_units(uuid)', 'where z.student_id = e.student_id and z.unit_id = u.id and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)',
  'where z.student_id = e.student_id and z.unit_id = u.id and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id) and not exists (select 1 from public.asm_office_use ou where ou.outcome_id = z.id and ou.status <> ''done'')', 1); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
select pg_temp.asm_patch('public.admin_today()', 'and not exists (select 1 from public.asm_unit_outcomes z where z.supersedes_id = o.id) order by o.signed_at desc limit 1), '''') <> ''C'')', -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  'and not exists (select 1 from public.asm_unit_outcomes z where z.supersedes_id = o.id) and not exists (select 1 from public.asm_office_use ou where ou.outcome_id = o.id and ou.status <> ''done'') order by o.signed_at desc limit 1), '''') <> ''C'')', 1); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
-- the office-use copy of the final PDF (owner 2026-12-01): the stamped workbook with an Office use page (dates, admin, initials, signature,
-- office date); stored by an Admin once office use is done; results without office use (all earlier ones) keep their PDFs as they are
create or replace function public.asm_office_use_pdf(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('initials', u.initials, 'doneName', u.done_name, 'officeDate', u.office_date, 'doneAt', u.done_at, 'signaturePng', u.signature_png, 'outcome', u.outcome,
          'attempts', public.asm_office_use_attempts(u.student_id, u.assessment_id))
   from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
   join public.asm_office_use u on u.student_id = t.student_id and u.assessment_id = a.assessment_id and u.status = 'done' -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): only a done office use is printed; no configurable value.
  where t.id = p_attempt order by u.done_at desc limit 1;
$$;
revoke all on function public.asm_office_use_pdf(uuid) from public, anon, authenticated;
alter table public.asm_attempt_outputs drop constraint if exists asm_attempt_outputs_kind_check;
alter table public.asm_attempt_outputs add constraint asm_attempt_outputs_kind_check check (kind = any (array['final', 'acknowledged', 'office_use'])); -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the stored copies of a final attempt; no configurable value.
select pg_temp.asm_patch('public.asm_pdf_output_record(uuid, text, text, text)', 'if p_kind is null or p_kind not in (''final'', ''acknowledged'') then',
  'if p_kind is null or p_kind not in (''final'', ''acknowledged'', ''office_use'') then', 1);
select pg_temp.asm_patch('public.asm_pdf_output_record(uuid, text, text, text)', ' if p_kind = ''acknowledged'' then',
  ' if p_kind = ''office_use'' and not (public.asm_is_admin() and public.asm_office_use_pdf(p_attempt) is not null) then raise exception ''The office-use copy is stored by an Admin once office use is done'' using errcode = ''42501''; end if;
 if p_kind = ''acknowledged'' then', 1);
select pg_temp.asm_patch('public.asm_pdf_output_record(uuid, text, text, text)', 'case when p_kind = ''final'' then ''final_pdf_store'' else ''acknowledged_pdf_store'' end',
  'case p_kind when ''final'' then ''final_pdf_store'' when ''office_use'' then ''office_use_pdf_store'' else ''acknowledged_pdf_store'' end', 1);
-- the output bucket accepts the office-use copy from an Admin once office use is done
select pg_temp.asm_patch('public.asm_output_storage_allowed(text, boolean)', '(final|acknowledged)-', '(final|acknowledged|office_use)-', 1);
select pg_temp.asm_patch('public.asm_output_storage_allowed(text, boolean)', 'when split_part(p_name, ''/'', 2) like ''final-%'' then', -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  'when split_part(p_name, ''/'', 2) like ''office_use-%'' then t.state = ''final'' and public.asm_is_admin() and public.asm_office_use_pdf(t.id) is not null
            when split_part(p_name, ''/'', 2) like ''final-%'' then', 1);
select pg_temp.asm_patch('public.asm_pdf_attempt(uuid)', '''template'', v.template,', '''template'', v.template, ''officeUse'', public.asm_office_use_pdf(t.id),', 1);
select pg_temp.asm_patch('public.asm_pdf_attempt(uuid)', 'order by (o.kind = ''acknowledged'') desc limit 1', 'order by case o.kind when ''acknowledged'' then 0 when ''office_use'' then 1 else 2 end limit 1', 1); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
select pg_temp.asm_patch('public.asm_attempt_json(uuid, text)', '''markedOn'',', '''attemptOn'', t.attempt_on, ''markedOn'',', 1);
-- the logging trigger for one table; a later migration that creates a table in public or hr calls it (checked by scripts/check-avetmiss.mjs
-- and supabase/tests/avetmiss_no_junk.sql)
create or replace function public.admin_view_attach(p_table regclass) returns void
language plpgsql security definer set search_path = public as $$
begin
  execute format('drop trigger if exists zzz_admin_view_write on %s', p_table); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
  execute format('create trigger zzz_admin_view_write after insert or update or delete on %s for each row execute function public.admin_view_write_log()', p_table);
end $$;
revoke all on function public.admin_view_attach(regclass) from public, anon, authenticated;

-- view-guard: every table
-- every write in Switch view records the real admin (all tables of public and hr; written last so it sees the tables above)
do $w$
declare r record; n integer := 0; skipped text := '';
begin
  for r in select c.oid::regclass::text as t from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname in ('public', 'hr') and c.relkind in ('r', 'p') and not c.relispartition
              and c.relname not in ('admin_view_writes', 'admin_view_events') loop
    begin
      perform public.admin_view_attach(r.t::regclass); -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
      n := n + 1;
    exception when others then skipped := skipped || r.t || ' ';
    end;
  end loop;
  raise notice 'VIEW-AS-GUARD: write log on % tables; skipped: %', n, coalesce(nullif(skipped, ''), 'none');
end $w$;
