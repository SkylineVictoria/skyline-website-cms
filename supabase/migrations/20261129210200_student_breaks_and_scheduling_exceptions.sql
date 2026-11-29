-- PHASE 2a-3 (continuous enrolment): student breaks and scheduling exceptions. A break belongs to the enrolment (the student keeps the same
-- enrolment through any number of breaks); it is requested, then approved or rejected by an RTO Manager, never approved automatically, and on
-- return the actual date is recorded. This phase only RECORDS breaks: suspending allocations, recalculating the timetable and the compliance
-- changes follow with the scheduling engine (phase 2c). A scheduling exception is the record that no pathway was found for a student unit.
-- History is never deleted (no DELETE, rows are closed instead). Tables have RLS on; access is through the RPCs below.
create table public.student_breaks (
 id uuid primary key default gen_random_uuid(),
 enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
 requested_start_date date not null,
 requested_end_date date not null,
 approved_start_date date,
 approved_end_date date,
 actual_return_date date,
 reason text not null check (char_length(btrim(reason)) between 1 and 2000),
 approval_status text not null default 'requested' check (approval_status in ('requested', 'approved', 'rejected', 'cancelled', 'returned')),
 decision_note text check (decision_note is null or char_length(decision_note) <= 2000),
 approved_by uuid,
 approved_at timestamptz,
 supporting_document_id uuid references public.student_documents(id) on delete set null,
 compliance_review text not null default 'not_required' check (compliance_review in ('not_required', 'required', 'done')),
 tenant_id uuid,
 created_by uuid default auth.uid(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint student_breaks_requested_dates check (requested_end_date >= requested_start_date),
 constraint student_breaks_approved_dates check (approved_end_date is null or approved_start_date is null or approved_end_date >= approved_start_date),
 constraint student_breaks_approved_complete check (approval_status not in ('approved', 'returned') or (approved_start_date is not null and approved_end_date is not null and approved_by is not null and approved_at is not null)),
 constraint student_breaks_returned_complete check (approval_status <> 'returned' or actual_return_date is not null)
);
create index student_breaks_enrolment_idx on public.student_breaks (enrolment_id, approval_status);
alter table public.student_breaks enable row level security;
revoke all on table public.student_breaks from anon, authenticated;
grant select on table public.student_breaks to authenticated;
create policy student_breaks_staff_read on public.student_breaks for select to authenticated using (coalesce(public.cms_is_staff(), false));

create function public.student_breaks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if tg_op = 'DELETE' then raise exception 'A student break is part of the enrolment history and cannot be deleted. Cancel it instead.' using errcode = '23503'; end if;
 select e.tenant_id into new.tenant_id from public.intake_enrolments e where e.id = new.enrolment_id;
 new.updated_at := now();
 if new.approval_status in ('approved', 'returned') and exists (
   select 1 from public.student_breaks b where b.enrolment_id = new.enrolment_id and b.id is distinct from new.id and b.approval_status in ('approved', 'returned')
    and daterange(b.approved_start_date, b.approved_end_date, '[]') && daterange(new.approved_start_date, new.approved_end_date, '[]')) then
  raise exception 'This enrolment already has an approved break in those dates.' using errcode = '23P01';
 end if;
 return new;
end $$;
create trigger student_breaks_guard before insert or update on public.student_breaks for each row execute function public.student_breaks_guard();
create trigger student_breaks_no_delete before delete on public.student_breaks for each row execute function public.student_breaks_guard();
revoke all on function public.student_breaks_guard() from public, anon, authenticated;

create table public.scheduling_exceptions (
 id uuid primary key default gen_random_uuid(),
 enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
 unit_id text references public.cms_course_units(id) on delete restrict,
 kind text not null check (kind in ('no_prerequisite_batch', 'no_regular_batch', 'no_catchup_batch', 'capacity_full', 'trainer_conflict', 'student_conflict', 'break_review', 'calendar_extended', 'other')),
 detail jsonb not null default '{}'::jsonb,
 status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
 tenant_id uuid,
 created_at timestamptz not null default now(),
 resolved_by uuid,
 resolved_at timestamptz,
 resolution_note text check (resolution_note is null or char_length(resolution_note) <= 2000),
 constraint scheduling_exceptions_resolved_complete check (status = 'open' or (resolved_by is not null and resolved_at is not null))
);
create index scheduling_exceptions_open_idx on public.scheduling_exceptions (status, created_at);
create index scheduling_exceptions_enrolment_idx on public.scheduling_exceptions (enrolment_id);
alter table public.scheduling_exceptions enable row level security;
revoke all on table public.scheduling_exceptions from anon, authenticated;
grant select on table public.scheduling_exceptions to authenticated;
create policy scheduling_exceptions_staff_read on public.scheduling_exceptions for select to authenticated using (coalesce(public.cms_is_staff(), false));
create function public.scheduling_exceptions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if tg_op = 'DELETE' then raise exception 'A scheduling exception is kept as history. Resolve it instead.' using errcode = '23503'; end if;
 select e.tenant_id into new.tenant_id from public.intake_enrolments e where e.id = new.enrolment_id;
 return new;
end $$;
create trigger scheduling_exceptions_guard before insert or update on public.scheduling_exceptions for each row execute function public.scheduling_exceptions_guard();
create trigger scheduling_exceptions_no_delete before delete on public.scheduling_exceptions for each row execute function public.scheduling_exceptions_guard();
revoke all on function public.scheduling_exceptions_guard() from public, anon, authenticated;

-- RPCs (staff only for now; the student portal request comes with the portal screens).
create function public.student_break_request(p_enrolment uuid, p_start date, p_end date, p_reason text, p_document uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.student_breaks; v_type text;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select enrolment_type into v_type from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 insert into public.student_breaks(enrolment_id, requested_start_date, requested_end_date, reason, supporting_document_id, compliance_review)
  values (p_enrolment, p_start, p_end, p_reason, p_document, case when v_type in ('CoE', 'VoE') then 'required' else 'not_required' end) returning * into v;
 return to_jsonb(v);
end $$;
create function public.student_break_decide(p_id uuid, p_decision text, p_start date default null, p_end date default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.student_breaks;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can decide a student break.' using errcode = '42501'; end if;
 if p_decision not in ('approved', 'rejected') then raise exception 'The decision must be approved or rejected.' using errcode = '22023'; end if;
 select * into v from public.student_breaks where id = p_id for update;
 if not found then raise exception 'Break not found.' using errcode = 'P0002'; end if;
 if v.approval_status <> 'requested' then raise exception 'This break has already been decided.' using errcode = '22023'; end if;
 update public.student_breaks set approval_status = p_decision, decision_note = p_note,
   approved_start_date = case when p_decision = 'approved' then coalesce(p_start, requested_start_date) end,
   approved_end_date = case when p_decision = 'approved' then coalesce(p_end, requested_end_date) end,
   approved_by = auth.uid(), approved_at = now() where id = p_id returning * into v;
 return to_jsonb(v);
end $$;
create function public.student_break_return(p_id uuid, p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.student_breaks;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can record a return from a break.' using errcode = '42501'; end if;
 update public.student_breaks set approval_status = 'returned', actual_return_date = p_date where id = p_id and approval_status = 'approved' returning * into v;
 if not found then raise exception 'Only an approved break can be closed with a return date.' using errcode = '22023'; end if;
 return to_jsonb(v);
end $$;
create function public.student_break_cancel(p_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.student_breaks;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can cancel a student break.' using errcode = '42501'; end if;
 update public.student_breaks set approval_status = 'cancelled', decision_note = coalesce(p_note, decision_note) where id = p_id and approval_status in ('requested', 'approved') returning * into v;
 if not found then raise exception 'Only a requested or approved break can be cancelled.' using errcode = '22023'; end if;
 return to_jsonb(v);
end $$;
create function public.scheduling_exception_resolve(p_id uuid, p_status text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v public.scheduling_exceptions;
begin
 if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only an RTO Manager can resolve a scheduling exception.' using errcode = '42501'; end if;
 if p_status not in ('resolved', 'dismissed') then raise exception 'The status must be resolved or dismissed.' using errcode = '22023'; end if;
 update public.scheduling_exceptions set status = p_status, resolution_note = p_note, resolved_by = auth.uid(), resolved_at = now() where id = p_id and status = 'open' returning * into v;
 if not found then raise exception 'Only an open exception can be resolved.' using errcode = '22023'; end if;
 return to_jsonb(v);
end $$;
revoke all on function public.student_break_request(uuid, date, date, text, uuid), public.student_break_decide(uuid, text, date, date, text), public.student_break_return(uuid, date),
 public.student_break_cancel(uuid, text), public.scheduling_exception_resolve(uuid, text, text) from public, anon;
grant execute on function public.student_break_request(uuid, date, date, text, uuid), public.student_break_decide(uuid, text, date, date, text), public.student_break_return(uuid, date),
 public.student_break_cancel(uuid, text), public.scheduling_exception_resolve(uuid, text, text) to authenticated;
