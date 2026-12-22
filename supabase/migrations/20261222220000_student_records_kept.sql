-- STUDENT-RECORDS-KEPT + PERSONS-IN-CONTROL (owner 2026-12-22, "recheck all compliance ... implement all compliance setting and problems
-- so i dont get in problem"; compliance audit item 1 and 13).
-- 1. A real student (not TEST) who has a CoE, an issued certificate / statement or a final unit result is never deleted: ESOS Act s21
--    keeps student records for at least 2 years after the person stops being an accepted student, and the Compliance Requirements
--    (Standards for RTOs 2025) keep certification records for 30 years. Every student delete path checks it: admin_student_purge,
--    hard_delete_run (student) and a before-delete trigger on enrollment_students for anything else. TEST students (is_test, set by an
--    Admin / RTO Manager with a reason) and students without such records are deleted as before.
-- 2. public.persons_in_control: the people in control of SLIT (Fit and Proper Person Requirements) with the date of each one's
--    declaration, so the yearly ADC declaration is backed by a record. Admins only.
-- AVETMISS impact: none (no NAT column; deletion of reported students is refused, never rewritten).
-- Lab replay / suites: NOT RUN in the session that wrote it (no Docker); rolled-back hosted probe before apply.
-- rules-register: STUDENT-RECORDS-KEPT, PERSONS-IN-CONTROL
begin;

-- ------------------------------------------------------------------------------------------------- 1. records kept
create or replace function public.student_records_kept(p_student uuid) returns text
language sql stable security definer set search_path = public as $fn$
  select nullif(concat_ws(', ',
    -- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): display / record format; no configurable value.
    case when exists (select 1 from public.intake_enrolments e where e.student_id = p_student and nullif(btrim(coalesce(e.coe_number, '')), '') is not null) then 'a CoE' end,
    case when exists (select 1 from public.intake_enrolments e where e.student_id = p_student and e.award_issued_date is not null)
      -- rule-policy: regulatory student-records-kept 2026-12-22 owner (STUDENT-RECORDS-KEPT): issued certification documents (Compliance Requirements, 30 years); no configurable value.
      or exists (select 1 from public.intake_enrolment_documents d join public.intake_enrolments e on e.id = d.enrolment_id where e.student_id = p_student and d.kind in ('certificate', 'statement'))
      then 'an issued certificate or statement' end,
    -- rule-policy: regulatory student-records-kept 2026-12-22 owner (STUDENT-RECORDS-KEPT): a final unit result (not 70 continuing, 0 / 42 not reported); no configurable value.
    case when exists (select 1 from public.lms_unit_students u where u.student_id = p_student and coalesce(u.outcome_code, '') not in ('', '0', '42', '70')) then 'final unit results' end
  ), '');
$fn$;
revoke all on function public.student_records_kept(uuid) from public, anon;
grant execute on function public.student_records_kept(uuid) to authenticated;

create or replace function public.student_records_kept_guard(p_student uuid) returns void
language plpgsql stable security definer set search_path = public as $fn$
declare v_test boolean; v_why text;
begin
  -- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): display / record format; no configurable value.
  select coalesce(s.is_test, false) into v_test from public.enrollment_students s where s.id = p_student;
  if v_test is null or v_test then return; end if;
  v_why := public.student_records_kept(p_student);
  if v_why is not null then
    -- rule-policy: regulatory student-records-kept 2026-12-22 owner (STUDENT-RECORDS-KEPT): ESOS s21 (2 years after the student stops) and certification records (30 years); no configurable value.
    raise exception 'This student cannot be deleted: they have %. Student records must be kept (at least 2 years after they stop studying; certificate records 30 years). If this is test data, mark the student TEST first.', v_why using errcode = '23514';
  end if;
end $fn$;
revoke all on function public.student_records_kept_guard(uuid) from public, anon, authenticated;

create or replace function public.enrollment_students_records_kept() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin perform public.student_records_kept_guard(old.id); return old; end $fn$;
drop trigger if exists enrollment_students_records_kept on public.enrollment_students;
create trigger enrollment_students_records_kept before delete on public.enrollment_students
  for each row execute function public.enrollment_students_records_kept();

-- admin_student_purge and hard_delete_run check first (anchor patches, exactly one occurrence each).
do $rk$
declare d text; a text; n integer;
begin
  -- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): display / record format; no configurable value.
  d := pg_get_functiondef('public.admin_student_purge(uuid,text)'::regprocedure);
  if position('student_records_kept_guard' in d) = 0 then
    a := 'if not found then raise exception ''Student not found'' using errcode = ''P0002''; end if;';
    n := (length(d) - length(replace(d, a, ''))) / length(a);
    if n <> 1 then raise exception 'STUDENT-RECORDS-KEPT purge anchor found % times, expected 1', n; end if;
    execute replace(d, a, a || E'\n  perform public.student_records_kept_guard(s.id);');
  end if;
  d := pg_get_functiondef('public.hard_delete_run(text,text,text,boolean)'::regprocedure);
  if position('student_records_kept_guard' in d) = 0 then
    a := 'if v_rid is null then raise exception ''Not found.'' using errcode = ''P0002''; end if;';
    n := (length(d) - length(replace(d, a, ''))) / length(a);
    if n <> 1 then raise exception 'STUDENT-RECORDS-KEPT hard delete anchor found % times, expected 1', n; end if;
    execute replace(d, a, a || E'\n if p_kind = ''student'' then perform public.student_records_kept_guard(p_root::uuid); end if;');
  end if;
end $rk$;

-- ------------------------------------------------------------------------------------------------- 2. persons in control
create table if not exists public.persons_in_control (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete restrict,
  -- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): a person's name, 2 to 120 characters; no configurable value.
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  -- rule-policy: regulatory persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): who is a person in control (NVR Act s4, Fit and Proper Person Requirements); no configurable value.
  role text not null check (role in ('CEO', 'Director', 'Owner / shareholder with control', 'RTO Manager / high managerial agent', 'Other person in control')),
  declared_on date,
  -- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): display / record format; no configurable value.
  active boolean not null default true,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.persons_in_control is 'People in control of the RTO with the date of their Fit and Proper Person declaration (backs the yearly ADC).';
alter table public.persons_in_control enable row level security;
drop policy if exists persons_in_control_admin on public.persons_in_control;
create policy persons_in_control_admin on public.persons_in_control for all
  using (public.cms_is_admin() and public.tenant_scope(tenant_id))
  with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
revoke all on table public.persons_in_control from anon;
grant select, insert, update on table public.persons_in_control to authenticated;

create or replace function public.persons_in_control_touch() returns trigger
 language plpgsql set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then new.tenant_id := coalesce(new.tenant_id, public.tenant_current()); end if;
  -- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): a declaration is dated, never in the future (Melbourne); no configurable value.
  if new.declared_on is not null and new.declared_on > (now() at time zone 'Australia/Melbourne')::date then
    raise exception 'The declaration date cannot be in the future.' using errcode = '23514';
  end if;
  new.updated_at := now(); new.updated_by := auth.uid(); return new;
end $fn$;
drop trigger if exists persons_in_control_touch on public.persons_in_control;
create trigger persons_in_control_touch before insert or update on public.persons_in_control
  for each row execute function public.persons_in_control_touch();
-- rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): Switch view write log on the new table; no configurable value.
do $$ begin perform public.admin_view_attach('public.persons_in_control'::regclass); end $$;
commit;
