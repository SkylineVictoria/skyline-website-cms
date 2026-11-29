-- PHASE 3b (continuous enrolment): ONE authoritative student-unit record per enrolment and unit. Internal progress (internal_status) is kept apart from the
-- AVETMISS outcome (outcome_code, copied from lms_unit_students, which stays the validated source of the NAT files). Attempts are history: one row per
-- allocation (student_unit_attempts), and every outcome change is appended to student_unit_outcome_history. Additive: lms_unit_students and the NAT
-- build are untouched; student_units is kept current by triggers and backfilled below.
create table public.student_units (
 id uuid primary key default gen_random_uuid(),
 enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
 unit_id text not null references public.cms_course_units(id) on delete restrict,
 internal_status text not null default 'not_scheduled' check (internal_status in ('not_scheduled', 'scheduled', 'in_progress', 'completed', 'not_yet_competent', 'withdrawn', 'recognised')),
 outcome_code text,
 outcome_recorded_at timestamptz,
 attempts_used integer not null default 0 check (attempts_used >= 0),
 tenant_id uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (enrolment_id, unit_id)
);
create table public.student_unit_attempts (
 id uuid primary key default gen_random_uuid(),
 student_unit_id uuid not null references public.student_units(id) on delete restrict,
 attempt_no integer not null check (attempt_no >= 1),
 allocation_id uuid references public.batch_allocations(id) on delete restrict,
 started_on date, ended_on date,
 outcome_code text,
 tenant_id uuid,
 created_at timestamptz not null default now(),
 unique (student_unit_id, attempt_no)
);
create unique index student_unit_attempts_allocation on public.student_unit_attempts (allocation_id) where allocation_id is not null;
create table public.student_unit_outcome_history (
 id uuid primary key default gen_random_uuid(),
 student_unit_id uuid not null references public.student_units(id) on delete restrict,
 outcome_code text, internal_status text not null,
 recorded_at timestamptz not null default now(), recorded_by uuid default auth.uid(),
 tenant_id uuid
);
create index student_unit_outcome_history_su on public.student_unit_outcome_history (student_unit_id, recorded_at);
alter table public.student_units enable row level security;
alter table public.student_unit_attempts enable row level security;
alter table public.student_unit_outcome_history enable row level security;
revoke all on table public.student_units, public.student_unit_attempts, public.student_unit_outcome_history from anon, authenticated;
grant select on table public.student_units, public.student_unit_attempts, public.student_unit_outcome_history to authenticated;
create policy student_units_staff_read on public.student_units for select to authenticated using (coalesce(public.cms_is_staff(), false));
create policy student_unit_attempts_staff_read on public.student_unit_attempts for select to authenticated using (coalesce(public.cms_is_staff(), false));
create policy student_unit_outcome_history_staff_read on public.student_unit_outcome_history for select to authenticated using (coalesce(public.cms_is_staff(), false));

-- Keep one record current from the enrolment, the validated outcome row and the allocations.
create function public.student_unit_sync(p_enrolment uuid, p_unit text) returns uuid
language plpgsql security definer set search_path = public as $$
declare e record; l record; a record; v_status text; v_id uuid; old_outcome text; v_attempts integer;
begin
 select en.student_id, en.course_id, en.tenant_id into e from public.intake_enrolments en where en.id = p_enrolment;
 if not found then return null; end if;
 select s.outcome_code, s.outcome_recorded_at into l from public.lms_unit_students s
  where s.student_id = e.student_id and s.course_id = e.course_id and s.unit_id = p_unit
  order by s.outcome_recorded_at desc nulls last, s.allocated_at desc nulls last limit 1;
 select x.allocation_status, b.start_date into a from public.batch_allocations x join public.intake_batch_units b on b.id = x.batch_id
  where x.enrolment_id = p_enrolment and x.unit_id = p_unit order by x.allocated_at desc limit 1;
 select count(*) into v_attempts from public.batch_allocations x where x.enrolment_id = p_enrolment and x.unit_id = p_unit;
 v_status := case l.outcome_code
   when '20' then 'completed' when '30' then 'not_yet_competent' when '70' then 'not_yet_competent'
   when '40' then 'withdrawn' when '41' then 'withdrawn' when '51' then 'recognised' when '52' then 'recognised' when '60' then 'recognised' when '61' then 'recognised'
   else case when a.allocation_status = 'active' and a.start_date <= public.course_intake_today() then 'in_progress'
             when a.allocation_status = 'active' then 'scheduled' else 'not_scheduled' end end;
 select outcome_code into old_outcome from public.student_units where enrolment_id = p_enrolment and unit_id = p_unit;
 insert into public.student_units(enrolment_id, unit_id, internal_status, outcome_code, outcome_recorded_at, attempts_used, tenant_id)
  values (p_enrolment, p_unit, v_status, l.outcome_code, l.outcome_recorded_at, v_attempts, e.tenant_id)
  on conflict (enrolment_id, unit_id) do update set internal_status = excluded.internal_status, outcome_code = excluded.outcome_code,
   outcome_recorded_at = excluded.outcome_recorded_at, attempts_used = excluded.attempts_used, updated_at = now()
  returning id into v_id;
 if l.outcome_code is not null and l.outcome_code is distinct from old_outcome then
  insert into public.student_unit_outcome_history(student_unit_id, outcome_code, internal_status, tenant_id) values (v_id, l.outcome_code, v_status, e.tenant_id);
 end if;
 return v_id;
end $$;
revoke all on function public.student_unit_sync(uuid, text) from public, anon, authenticated;

create function public.student_unit_on_outcome_row() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
 for r in select en.id from public.intake_enrolments en where en.student_id = new.student_id and en.course_id = new.course_id loop
  perform public.student_unit_sync(r.id, new.unit_id);
 end loop;
 return null;
end $$;
create trigger y_student_unit_sync after insert or update of outcome_code, outcome_recorded_at on public.lms_unit_students for each row execute function public.student_unit_on_outcome_row();
revoke all on function public.student_unit_on_outcome_row() from public, anon, authenticated;

create function public.student_unit_on_allocation() returns trigger language plpgsql security definer set search_path = public as $$
declare v_su uuid; v_start date; v_end date; v_out text;
begin
 v_su := public.student_unit_sync(new.enrolment_id, new.unit_id);
 select b.start_date, b.end_date into v_start, v_end from public.intake_batch_units b where b.id = new.batch_id;
 select outcome_code into v_out from public.student_units where id = v_su;
 insert into public.student_unit_attempts(student_unit_id, attempt_no, allocation_id, started_on, ended_on, outcome_code, tenant_id)
  values (v_su, (select coalesce(max(attempt_no), 0) + 1 from public.student_unit_attempts where student_unit_id = v_su), new.id, v_start,
   case when new.allocation_status in ('completed', 'released', 'cancelled') then v_end end, case when new.allocation_status = 'completed' then v_out end, new.tenant_id)
  on conflict (allocation_id) where allocation_id is not null do update set
   ended_on = case when new.allocation_status in ('completed', 'released', 'cancelled') then v_end else student_unit_attempts.ended_on end,
   outcome_code = case when new.allocation_status = 'completed' then v_out else student_unit_attempts.outcome_code end;
 return null;
end $$;
create trigger y_student_unit_attempt after insert or update of allocation_status on public.batch_allocations for each row execute function public.student_unit_on_allocation();
revoke all on function public.student_unit_on_allocation() from public, anon, authenticated;

-- Backfill: one record for every existing outcome row, and an attempt for every existing allocation.
select public.student_unit_sync(en.id, l.unit_id) from public.lms_unit_students l join public.intake_enrolments en on en.student_id = l.student_id and en.course_id = l.course_id;
update public.batch_allocations set allocation_status = allocation_status;

create function public.student_unit_reconcile() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 return jsonb_build_object('outcomeRows', (select count(*) from public.lms_unit_students), 'studentUnits', (select count(*) from public.student_units),
  'allocations', (select count(*) from public.batch_allocations), 'attempts', (select count(*) from public.student_unit_attempts),
  'outcomeMismatch', (select count(*) from public.student_units su join public.intake_enrolments en on en.id = su.enrolment_id
     join public.lms_unit_students l on l.student_id = en.student_id and l.course_id = en.course_id and l.unit_id = su.unit_id
     where su.outcome_code is distinct from l.outcome_code));
end $$;
revoke all on function public.student_unit_reconcile() from public, anon;
grant execute on function public.student_unit_reconcile() to authenticated;
