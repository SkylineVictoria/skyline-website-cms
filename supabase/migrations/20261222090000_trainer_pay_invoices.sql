-- TRAINER-PAY-INVOICES (owner 2026-12-22): "Add view inside trainor to show how many hours he worked how many billable and how many
-- nonbillable show. allow me to attach each invoice against pay period and read invoice if billable hrs match make it green".
-- Per pay period of the trainer's pay schedule: delivered class hours, billable / non-billable (the TRAINER-BILLABLE-SPLIT weekly
-- running total, worked out over whole weeks and counted on the class date), and the invoice attached for that period with the
-- hours read from it (or typed by staff). Green when the invoice's hours equal the billable hours.
-- Files go to the staff-signed-documents bucket under {profile}/invoices/ (admins can upload and read there); a new invoice for a
-- period replaces the current one, the old row and file are kept.

create table if not exists hr.trainer_invoices (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  period_id uuid references hr.pay_periods(id) on delete set null,
  period_start date not null,
  period_end date not null,
  storage_path text not null,
  filename text not null,
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  file_size bigint not null default 0,
  invoice_number text,
  invoice_hours numeric(8,2),
  invoice_amount numeric(12,2),
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  hours_source text not null default 'none',
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  is_current boolean not null default true,
  uploaded_by uuid,
  uploaded_by_name text,
  uploaded_at timestamptz not null default now(),
  hours_changed_by_name text,
  hours_changed_at timestamptz,
  constraint trainer_invoices_period_order check (period_end >= period_start),
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  constraint trainer_invoices_hours_source check (hours_source in ('read', 'typed', 'none')),
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  constraint trainer_invoices_hours_range check (invoice_hours is null or (invoice_hours >= 0 and invoice_hours <= 2000)),
  constraint trainer_invoices_path check (storage_path like profile_id::text || '/invoices/%')
);
create unique index if not exists trainer_invoices_one_current on hr.trainer_invoices(profile_id, period_start) where is_current;
create index if not exists trainer_invoices_profile on hr.trainer_invoices(profile_id, period_start desc);
alter table hr.trainer_invoices enable row level security;
revoke all on hr.trainer_invoices from public, anon, authenticated;
select public.admin_view_attach('hr.trainer_invoices'); -- the Switch view write log, as every public / hr table

-- Delivered hours of one trainer between two dates, split billable / non-billable over the whole weeks around them.
-- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): the weekly billable split, counted on each class date inside the period; no configurable value.
create or replace function hr.trainer_period_hours(p_profile uuid, p_from date, p_to date)
 returns table(hours numeric, billable numeric, non_billable numeric, classes integer)
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  select coalesce(sum(s.hours), 0), coalesce(sum(s.billable_hours), 0), coalesce(sum(s.non_billable_hours), 0), count(*)::int
    from public.trainer_class_split(array[p_profile], date_trunc('week', p_from)::date, date_trunc('week', p_to)::date + 6, 'delivered') s
   where s.session_date between p_from and p_to;
$function$;
revoke all on function hr.trainer_period_hours(uuid, date, date) from public, anon, authenticated;
grant execute on function hr.trainer_period_hours(uuid, date, date) to service_role;

create or replace function hr.trainer_invoice_json(i hr.trainer_invoices) returns jsonb
 language sql stable set search_path to 'public', 'hr' as $function$
  select jsonb_build_object('id', i.id, 'path', i.storage_path, 'filename', i.filename, 'size', i.file_size, 'number', i.invoice_number,
    'hours', i.invoice_hours, 'amount', i.invoice_amount, 'hoursSource', i.hours_source, 'uploadedAt', i.uploaded_at,
    'uploadedBy', i.uploaded_by_name, 'hoursChangedBy', i.hours_changed_by_name, 'hoursChangedAt', i.hours_changed_at);
$function$;
revoke all on function hr.trainer_invoice_json(hr.trainer_invoices) from public, anon, authenticated;

-- The schedules to choose from, with the hours list.
create or replace function hr.pay_schedule_choices() returns jsonb
 language sql stable security definer set search_path to 'public', 'hr' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'frequency', s.frequency) order by s.frequency, s.name), '[]'::jsonb)
    from hr.pay_schedules s where s.is_active;
$function$;
revoke all on function hr.pay_schedule_choices() from public, anon, authenticated;

-- The trainer's pay periods (their pay schedule; monthly by calendar month when none is set) up to the current one, newest first.
-- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
create or replace function public.hr_trainer_pay_periods(p_profile uuid, p_count integer default 12)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
-- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_sched hr.pay_schedules; v_rows jsonb; v_n int := least(greatest(coalesce(p_count, 12), 1), 36);
begin
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): who sees trainer hours (Admin, RTO Manager, HR, their manager), as Hours delivered; no configurable value.
  if not hr.trainer_hours_viewer(p_profile) then raise exception 'You cannot see this trainer''s hours.' using errcode = '42501'; end if;
  select s.* into v_sched from hr.employee_pay ep join hr.pay_schedules s on s.id = ep.pay_schedule_id where ep.profile_id = p_profile;
  with per as (
    select p.id, p.start_date, p.end_date, p.pay_date from hr.pay_periods p
     where v_sched.id is not null and p.schedule_id = v_sched.id and p.start_date <= v_today
     order by p.start_date desc limit v_n),
  cal as (
    -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): no pay schedule set = calendar months; no configurable value.
    select null::uuid id, m::date start_date, (m + interval '1 month - 1 day')::date end_date, null::date pay_date
      from generate_series(date_trunc('month', v_today) - make_interval(months => v_n - 1), date_trunc('month', v_today), interval '1 month') m
     where v_sched.id is null),
  allp as (select * from per union all select * from cal)
  select coalesce(jsonb_agg(jsonb_build_object(
      'periodId', a.id, 'start', a.start_date, 'end', a.end_date, 'payDate', a.pay_date, 'current', v_today between a.start_date and a.end_date,
      'hours', h.hours, 'billable', h.billable, 'nonBillable', h.non_billable, 'classes', h.classes,
      'invoice', (select hr.trainer_invoice_json(i) from hr.trainer_invoices i where i.profile_id = p_profile and i.period_start = a.start_date and i.is_current),
      'older', (select count(*) from hr.trainer_invoices i where i.profile_id = p_profile and i.period_start = a.start_date and not i.is_current),
      -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): green when the invoice's hours equal the billable hours (to the cent of an hour); no configurable value.
      'match', (select case when i.id is null then 'no_invoice' when i.invoice_hours is null then 'no_hours'
                            when abs(i.invoice_hours - h.billable) < 0.01 then 'match' else 'mismatch' end
                  from (select 1) x left join hr.trainer_invoices i on i.profile_id = p_profile and i.period_start = a.start_date and i.is_current))
      order by a.start_date desc), '[]'::jsonb)
    into v_rows
    from allp a cross join lateral hr.trainer_period_hours(p_profile, a.start_date, a.end_date) h;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  return jsonb_build_object('schedule', case when v_sched.id is null then null else jsonb_build_object('id', v_sched.id, 'name', v_sched.name, 'frequency', v_sched.frequency) end,
    'canAttach', hr.trainer_week_signer() or hr.is_admin(), 'hasPayDetails', exists (select 1 from hr.employee_pay where profile_id = p_profile),
    'schedules', hr.pay_schedule_choices(), 'periods', v_rows);
end;
$function$;
revoke all on function public.hr_trainer_pay_periods(uuid, integer) from public, anon;
grant execute on function public.hr_trainer_pay_periods(uuid, integer) to authenticated, service_role;

-- Attach an invoice to a pay period (the file is already in staff-signed-documents/{profile}/invoices/). Replaces the current one.
create or replace function public.hr_trainer_invoice_attach(p_profile uuid, p_start date, p_end date, p_path text, p_filename text, p_size bigint,
  p_hours numeric, p_hours_source text, p_number text default null, p_amount numeric default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_period uuid; v_row hr.trainer_invoices; v_old hr.trainer_invoices;
begin
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): only an Admin or RTO Manager attaches trainer invoices; no configurable value.
  if not (hr.trainer_week_signer() or hr.is_admin()) then raise exception 'Only an Admin or RTO Manager can attach trainer invoices.' using errcode = '42501'; end if;
  if not exists (select 1 from hr.staff_profiles where id = p_profile) then raise exception 'This staff member was not found.' using errcode = 'P0002'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Choose a pay period.' using errcode = '22023'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): an invoice is for a period that has started; no configurable value.
  if p_start > v_today then raise exception 'An invoice can only be attached to a pay period that has started.' using errcode = '22023'; end if;
  if coalesce(p_path, '') not like p_profile::text || '/invoices/%' then raise exception 'The invoice file is not in this person''s folder.' using errcode = '22023'; end if;
  if coalesce(btrim(p_filename), '') = '' then raise exception 'The invoice file has no name.' using errcode = '22023'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if p_hours is not null and (p_hours < 0 or p_hours > 2000) then raise exception 'Hours on the invoice must be between 0 and 2000.' using errcode = '23514'; end if;
  select id into v_period from hr.pay_periods p join hr.employee_pay ep on ep.pay_schedule_id = p.schedule_id
   where ep.profile_id = p_profile and p.start_date = p_start and p.end_date = p_end;
  select * into v_old from hr.trainer_invoices where profile_id = p_profile and period_start = p_start and is_current;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): a new invoice replaces the current one for the period; the old one is kept; no configurable value.
  update hr.trainer_invoices set is_current = false where profile_id = p_profile and period_start = p_start and is_current;
  insert into hr.trainer_invoices(profile_id, period_id, period_start, period_end, storage_path, filename, file_size, invoice_number, invoice_hours,
                                  invoice_amount, hours_source, uploaded_by, uploaded_by_name)
  values (p_profile, v_period, p_start, p_end, p_path, btrim(p_filename), coalesce(p_size, 0), nullif(btrim(coalesce(p_number, '')), ''), round(p_hours, 2),
          -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
          p_amount, case when p_hours is null then 'none' when p_hours_source = 'read' then 'read' else 'typed' end, auth.uid(), public.qualification_actor_name())
  returning * into v_row;
  perform public.lms_audit(case when v_old.id is null then 'trainer_invoice_attached' else 'trainer_invoice_replaced' end, 'staff', p_profile::text, null,
    case when v_old.id is null then null else to_jsonb(v_old) end, to_jsonb(v_row));
  return hr.trainer_invoice_json(v_row);
end;
$function$;
revoke all on function public.hr_trainer_invoice_attach(uuid, date, date, text, text, bigint, numeric, text, text, numeric) from public, anon;
grant execute on function public.hr_trainer_invoice_attach(uuid, date, date, text, text, bigint, numeric, text, text, numeric) to authenticated, service_role;

-- Correct the hours on an invoice (the reading was wrong or found none).
create or replace function public.hr_trainer_invoice_hours_set(p_invoice uuid, p_hours numeric)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_old hr.trainer_invoices; v_row hr.trainer_invoices;
begin
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): only an Admin or RTO Manager changes invoice hours; logged; no configurable value.
  if not (hr.trainer_week_signer() or hr.is_admin()) then raise exception 'Only an Admin or RTO Manager can change invoice hours.' using errcode = '42501'; end if;
  select * into v_old from hr.trainer_invoices where id = p_invoice and is_current;
  if v_old.id is null then raise exception 'This invoice was not found or was replaced.' using errcode = 'P0002'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if p_hours is null or p_hours < 0 or p_hours > 2000 then raise exception 'Hours on the invoice must be between 0 and 2000.' using errcode = '23514'; end if;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  update hr.trainer_invoices set invoice_hours = round(p_hours, 2), hours_source = 'typed', hours_changed_by_name = public.qualification_actor_name(), hours_changed_at = now()
   where id = p_invoice returning * into v_row;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  perform public.lms_audit('trainer_invoice_hours', 'staff', v_row.profile_id::text, null, jsonb_build_object('period', v_row.period_start, 'hours', v_old.invoice_hours), jsonb_build_object('period', v_row.period_start, 'hours', v_row.invoice_hours));
  return hr.trainer_invoice_json(v_row);
end;
$function$;
revoke all on function public.hr_trainer_invoice_hours_set(uuid, numeric) from public, anon;
grant execute on function public.hr_trainer_invoice_hours_set(uuid, numeric) to authenticated, service_role;

-- STAFF-OTHER-MANY (owner 2026-12-22: "masood upload other documents as well like resume matrix and other stuff allow to be shown"):
-- the upload code lets a person keep several Other documents (hr.staff_doc_allows_many), but the old unique index still allowed
-- one current Other document, so uploading several at once kept one and refused the rest. The index now leaves Other out, as Academic.
-- rule-policy: technical staff-other-many 2026-12-22 owner (STAFF-OTHER-MANY): several Other documents may be current; one per type for the rest; no configurable value.
drop index if exists hr.staff_documents_one_current;
create unique index staff_documents_one_current on hr.staff_documents(application_id, category) where is_current and category not in ('Academic', 'Other');

-- STAFF-DOC-RENAME (owner 2026-12-22: "allow to rename so may be we can use somewhere"): staff give a document a name of their own
-- (e.g. "Trainer matrix", "Resume"); the file and its type do not change. Empty name = shown by its type again.
alter table hr.staff_documents add column if not exists title text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'staff_documents_title_len') then
    alter table hr.staff_documents add constraint staff_documents_title_len check (title is null or char_length(title) between 1 and 120);
  end if;
end $c$;

create or replace function hr.staff_doc_json(d hr.staff_documents)
 returns jsonb language sql stable set search_path to 'pg_catalog', 'pg_temp' as $function$
 select jsonb_build_object('id', d.id, 'category', d.category, 'filename', d.filename, 'mimeType', d.mime_type, 'fileSize', d.file_size,
  'storagePath', d.storage_path, 'extractionStatus', d.extraction_status, 'extracted', d.extracted, 'extractionError', d.extraction_error,
  'createdAt', d.created_at, 'expiryDate', d.expiry_date, 'status', d.status, 'reviewNote', d.review_note, 'reviewedAt', d.reviewed_at, 'title', d.title);
$function$;

create or replace function public.hr_admin_staff_doc_rename(p_doc uuid, p_title text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_old hr.staff_documents; v_row hr.staff_documents; v_title text := nullif(btrim(coalesce(p_title, '')), '');
begin
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical staff-doc-rename 2026-12-22 owner (STAFF-DOC-RENAME): an Admin names a staff document; logged; no configurable value.
  if not hr.is_admin() then raise exception 'Only an Admin can rename staff documents.' using errcode = '42501'; end if;
  if char_length(coalesce(v_title, '')) > 120 then raise exception 'A document name is at most 120 characters.' using errcode = '23514'; end if;
  select * into v_old from hr.staff_documents where id = p_doc;
  if v_old.id is null then raise exception 'Document not found.' using errcode = 'P0002'; end if;
  update hr.staff_documents set title = v_title where id = p_doc returning * into v_row;
  perform public.lms_audit('staff_document_renamed', 'staff', v_row.profile_id::text, null, jsonb_build_object('document', p_doc, 'title', v_old.title),
    jsonb_build_object('document', p_doc, 'title', v_row.title));
  return hr.staff_doc_json(v_row);
end;
$function$;
revoke all on function public.hr_admin_staff_doc_rename(uuid, text) from public, anon;
grant execute on function public.hr_admin_staff_doc_rename(uuid, text) to authenticated, service_role;

-- TRAINER-PAY-SCHEDULE (owner 2026-12-22: "Allow selection of fortnight monthly payment based on what was offered and create separate
-- entries for each pay period"): the trainer's pay schedule comes from the pay details given with the offer; an Admin or RTO Manager
-- can switch it between the active schedules (fortnightly / monthly). Hours and invoices are then listed per period of that schedule.
create or replace function public.hr_trainer_pay_schedule_set(p_profile uuid, p_schedule uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
declare v_old uuid; v_s hr.pay_schedules;
begin
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical trainer-pay-schedule 2026-12-22 owner (TRAINER-PAY-SCHEDULE): only an Admin or RTO Manager changes a trainer's pay schedule; logged; no configurable value.
  if not (hr.trainer_week_signer() or hr.is_admin()) then raise exception 'Only an Admin or RTO Manager can change the pay schedule.' using errcode = '42501'; end if;
  select * into v_s from hr.pay_schedules where id = p_schedule and is_active;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  if v_s.id is null then raise exception 'Choose an active pay schedule.' using errcode = '22023'; end if;
  -- rule-policy: technical trainer-pay-schedule 2026-12-22 owner (TRAINER-PAY-SCHEDULE): the pay details from the offer come first; no configurable value.
  if not exists (select 1 from hr.employee_pay where profile_id = p_profile) then
    raise exception 'Add the pay details first (Offer and pay), then choose the pay schedule.' using errcode = '22023';
  end if;
  select pay_schedule_id into v_old from hr.employee_pay where profile_id = p_profile for update;
  update hr.employee_pay set pay_schedule_id = p_schedule, updated_at = now(), updated_by = auth.uid() where profile_id = p_profile;
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  perform hr.pay_periods_generate(p_schedule, (now() at time zone 'Australia/Melbourne')::date + 60);
  -- rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): part of the rule recorded in fixedRules.ts; no configurable value.
  perform public.lms_audit('trainer_pay_schedule', 'staff', p_profile::text, null, jsonb_build_object('schedule', v_old), jsonb_build_object('schedule', p_schedule, 'name', v_s.name));
  return jsonb_build_object('id', v_s.id, 'name', v_s.name, 'frequency', v_s.frequency);
end;
$function$;
revoke all on function public.hr_trainer_pay_schedule_set(uuid, uuid) from public, anon;
grant execute on function public.hr_trainer_pay_schedule_set(uuid, uuid) to authenticated, service_role;


-- EMPLOYEE-PAY-HOURS (owner 2026-12-22: "We need to transfer employee hrs same way ... for employee also who r not [trainers]";
-- "With punch in punch out daily allow half day leave also"; "No employee don't send invoice"): an employee's hours per pay period
-- of their schedule, from their daily punches, leave (half days included) and public holidays, with the timesheet approval; no invoices.
-- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
create or replace function public.hr_employee_pay_periods(p_profile uuid, p_count integer default 6)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr', 'pg_temp' as $function$
-- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_sched hr.pay_schedules; v_n int := least(greatest(coalesce(p_count, 6), 1), 26); v_me uuid := hr.me_profile();
begin
  -- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): HR (Admin) or the person's manager sees their hours, as Timesheets; no configurable value.
  if not (hr.is_admin() or hr.manages(p_profile)) then raise exception 'Only HR or their manager can see these hours.' using errcode = '42501'; end if;
  select s.* into v_sched from hr.employee_pay ep join hr.pay_schedules s on s.id = ep.pay_schedule_id where ep.profile_id = p_profile;
  return jsonb_build_object(
    -- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
    'schedule', case when v_sched.id is null then null else jsonb_build_object('id', v_sched.id, 'name', v_sched.name, 'frequency', v_sched.frequency) end,
    'hasPayDetails', exists (select 1 from hr.employee_pay where profile_id = p_profile),
    'canAttach', hr.trainer_week_signer() or hr.is_admin(),
    -- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): no one approves their own timesheet, as Timesheets; no configurable value.
    'canDecide', (hr.is_admin() or hr.manages(p_profile)) and p_profile is distinct from v_me,
    'timezone', hr.tz(), 'schedules', hr.pay_schedule_choices(),
    'periods', coalesce((select jsonb_agg(hr.period_json(p) || jsonb_build_object('current', v_today between p.start_date and p.end_date, 'summary', hr.period_summary(p.id, p_profile))
                            order by p.start_date desc)
                           from (select * from hr.pay_periods where v_sched.id is not null and schedule_id = v_sched.id and start_date <= v_today
                                  -- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
                                  order by start_date desc limit v_n) p), '[]'::jsonb));
end;
$function$;
revoke all on function public.hr_employee_pay_periods(uuid, integer) from public, anon;
grant execute on function public.hr_employee_pay_periods(uuid, integer) to authenticated, service_role;

-- STAFF-ROLE-WORDING (owner 2026-12-22: "check their onboarding docs too fix that flow also and views also"): the onboarding link
-- says whether the person is a trainer, so the trainer-only asks (USI transcript, TAE, trainer matrix, "Trainer workspace") are shown
-- to trainers only. Same as the hosted definition (20261125001517 / 20261220010000) plus 'isTrainer'.
CREATE OR REPLACE FUNCTION hr.staff_applicant_view(i hr.staff_invites)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'hr', 'pg_temp'
AS $function$
declare p hr.staff_profiles;
begin
 select * into p from hr.staff_profiles where id = i.profile_id;
 return jsonb_build_object(
  'profile', to_jsonb(p) - 'auth_user_id' - 'id' - 'status_changed_at' - 'created_at' - 'updated_at',
  'status', p.status, 'mode', i.purpose, 'readOnly', i.used_at is not null or p.status not in ('invited', 'offer_sent', 'offer_signed'),
  'expiresAt', i.expires_at,
  'documents', coalesce((select jsonb_agg(hr.staff_doc_json(d) order by d.category, d.created_at) from hr.staff_documents d where d.profile_id = p.id and d.is_current), '[]'::jsonb),
  'requiredCategories', to_jsonb(hr.staff_required_categories(p.is_australian_citizen, p.id)),
  'summary', hr.staff_doc_summary(p.id), 'bank', hr.bank_view(p.id, false),
  -- rule-policy: technical staff-role-wording 2026-12-22 owner (STAFF-ROLE-WORDING): trainer-only wording shown to trainers; display only.
  'isTrainer', hr.staff_is_trainer(p.id),
  'employment', (select jsonb_build_object('jobTitle', e.job_title, 'workLocation', e.work_location, 'employmentType', e.employment_type, 'joiningDate', e.joining_date,
    -- rule-policy: technical employee-pay-hours 2026-12-22 owner (EMPLOYEE-PAY-HOURS): part of the rule recorded in fixedRules.ts; no configurable value.
    'payType', (select s.frequency from hr.employee_pay ep join hr.pay_schedules s on s.id = ep.pay_schedule_id where ep.profile_id = e.profile_id))
    from hr.employment e where e.profile_id = p.id));
end $function$;
