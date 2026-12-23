-- MULTI-COURSE MC-3 (owner 2026-12-23): fees when a student has several courses.
-- rules-register: MC-3 (fixedRules.ts entries)
--  * Initial fees (paid at the start) cover the FIRST course of an application only: its application / enrolment fee and its material fee.
--  * Each later course gets its material fee prepared once (one row per course in public.qualification_later_fees). It is due when the course
--    before it is completed, or when this course starts, whichever is later.
--  * A later course's material fee waits for the signed (package) offer: while it waits there is no invoice, no pay link, no email and no
--    reminder. Signing (MC-7) moves it to Scheduled; on its due date the daily task makes the invoice (then the normal invoice rules apply).
--  * No $0 invoice: a later course without a material fee gets none, and the screen says the material fee is not set.
--  * Tuition is unchanged (each course's own payment plan).

-- 1. Initial fees: the application's first course only
-- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
create function pg_temp.mc_patch(p_fn regprocedure, p_old text, p_new text, p_count int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then raise exception 'MC-3 patch of %: anchor found % times, expected %: %', p_fn, n, p_count, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $f$;
select pg_temp.mc_patch('public.initial_fee_amounts(uuid)',
  'where x.application_id = p_application order by x.created_at, x.id loop',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
  'where x.application_id = p_application order by (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id limit 1 loop /* MC-3: the first course only (earliest start); later courses get their material fee later */');

-- the first course of an application (the one its initial fees cover), in the same order as initial_fee_amounts
create function skyline_private.mc_first_application_course(p_application uuid) returns text language sql stable security definer set search_path to '' as $$
  select public.course_resolve_id(x.course_id) from public.enrollment_application_courses x
   -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
   where x.application_id = p_application order by (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id limit 1;
$$;

-- the course before this one (the student's nearest earlier course that was not cancelled before it ran), as MC-1 orders courses
create function skyline_private.mc_previous_course(p_enrolment uuid) returns uuid language sql stable security definer set search_path to '' as $$
  select o.id from public.intake_enrolments e join public.intake_enrolments o on o.student_id = e.student_id and o.id <> e.id and o.archived_at is null
   where e.id = p_enrolment and o.course_id is distinct from e.course_id
     and (coalesce(o.course_start_date, o.planned_start_date, o.enrolled_on), o.id::text) < (coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on), e.id::text)
     -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
     and (o.status <> 'withdrawn' or skyline_private.mc_ran(o.id))
   order by coalesce(o.course_start_date, o.planned_start_date, o.enrolled_on) desc, o.id desc limit 1;
$$;

-- the course's material fee (with GST) for this course's intake; null when none is set (no $0 invoice)
create function skyline_private.mc_material_fee(p_enrolment uuid, out amount_cents bigint, out gst_cents bigint) language plpgsql stable security definer set search_path to '' as $$
declare e public.intake_enrolments; v_scope uuid;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  v_scope := case when e.intake_id is not null and exists (select 1 from public.course_fee_items f where f.intake_id = e.intake_id) then e.intake_id end;
  select sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)), sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment))
    into amount_cents, gst_cents from public.course_fee_items_effective(e.course_id, v_scope) f where f.item_type = 'material';
  if coalesce(amount_cents, 0) <= 0 then
    select round(coalesce(fs.material_fee, 0) * 100)::bigint, 0 into amount_cents, gst_cents from public.course_fee_setups fs
     -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
     where fs.course_id = e.course_id and (fs.intake_id is null or fs.intake_id = e.intake_id) order by fs.intake_id nulls last limit 1;
  end if;
  if coalesce(amount_cents, 0) <= 0 then amount_cents := null; gst_cents := null; end if;
end $$;

-- 2. One later material fee per later course
create table public.qualification_later_fees (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null unique references public.intake_enrolments(id) on delete cascade,
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  course_id text not null,
  amount_cents bigint check (amount_cents is null or amount_cents > 0),
  gst_cents bigint check (gst_cents is null or gst_cents >= 0),
  -- waiting_offer: no invoice, link, email or reminder until the signed offer; scheduled: invoiced on its due date; invoiced; cancelled
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
  state text not null default 'waiting_offer' check (state in ('waiting_offer', 'scheduled', 'invoiced', 'cancelled')),
  invoice_id uuid references public.student_invoices(id),
  prepared_at timestamptz not null default now(),
  scheduled_at timestamptz,
  invoiced_at timestamptz,
  cancelled_at timestamptz,
  note text check (note is null or char_length(note) <= 500),
  check ((state = 'invoiced') = (invoice_id is not null))
);
comment on table public.qualification_later_fees is 'MC-3: the material fee of a later course (one row per course); due when the course before it is completed or when this course starts, whichever is later.';
create index qualification_later_fees_student_idx on public.qualification_later_fees(student_id);
alter table public.qualification_later_fees enable row level security;
revoke all on public.qualification_later_fees from anon, authenticated;
grant all on public.qualification_later_fees to service_role;
select public.admin_view_attach('public.qualification_later_fees');

-- prepare the later fee of one course (once; nothing for a first course or a course on its own)
create function skyline_private.mc_later_fee_prepare(p_enrolment uuid) returns boolean language plpgsql security definer set search_path to '' as $$
declare e public.intake_enrolments; f record; v_first text;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
  if e.id is null or e.archived_at is not null or e.status = 'withdrawn' then return false; end if;
  if exists (select 1 from public.qualification_later_fees where enrolment_id = e.id) then return false; end if;
  -- the application's first course is paid through its initial fees
  v_first := case when e.application_id is not null then skyline_private.mc_first_application_course(e.application_id) end;
  if v_first is not null and v_first = e.course_id then return false; end if;
  if e.application_id is not null and exists (select 1 from public.student_invoices v where v.application_id = e.application_id and v.initial_fee and not v.is_void and v.course_id = e.course_id) then return false; end if;
  -- without a course list on its application, a course is a later course only when another course comes before it
  if v_first is null and skyline_private.mc_previous_course(e.id) is null then return false; end if;
  select * into f from skyline_private.mc_material_fee(e.id);
  insert into public.qualification_later_fees(enrolment_id, student_id, course_id, amount_cents, gst_cents)
  values (e.id, e.student_id, e.course_id, f.amount_cents, f.gst_cents) on conflict (enrolment_id) do nothing;
  return found;
end $$;

-- the due date: the later of "the course before it is completed" and "this course starts"; null while the course before it is not completed
create function skyline_private.mc_later_fee_due(p_enrolment uuid) returns date language sql stable security definer set search_path to '' as $$
  select case when p.id is null then coalesce(e.course_start_date, e.planned_start_date)
              -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
              when p.status = 'completed' then greatest(coalesce(p.actual_completion_date, p.course_end_date, p.status_changed_at::date), coalesce(e.course_start_date, e.planned_start_date))
         end
    from public.intake_enrolments e left join public.intake_enrolments p on p.id = skyline_private.mc_previous_course(e.id)
   where e.id = p_enrolment;
$$;

-- a new course: prepare its later fee (the first course of an application is skipped)
create function skyline_private.mc_later_fee_on_insert() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform skyline_private.mc_later_fee_prepare(new.id);
  return null;
end $$;
create trigger z_mc_later_fee after insert on public.intake_enrolments for each row execute function skyline_private.mc_later_fee_on_insert();

-- the initial fees of an application also prepare its later courses (their Qualifications may already exist)
select pg_temp.mc_patch('public.initial_fees_issue(uuid, text)',
  '  if n > 0 then
    perform public.initial_fee_link_token(a.id);',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
  '  perform skyline_private.mc_later_fee_prepare(q.id) from public.intake_enrolments q where q.application_id = a.id and q.archived_at is null; /* MC-3 */
  if n > 0 then
    perform public.initial_fee_link_token(a.id);');

-- the signed (package) offer schedules the later fees of its courses (called by MC-7's signing; staff-free, no client grant)
create function skyline_private.mc_later_fees_schedule(p_enrolments uuid[]) returns integer language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
  update public.qualification_later_fees set state = 'scheduled', scheduled_at = now()
   where enrolment_id = any(p_enrolments) and state = 'waiting_offer';
  get diagnostics n = row_count;
  return n;
end $$;

-- 3. Daily: price fees that had none, cancel fees of cancelled courses, invoice scheduled fees that are due
create function public.qualification_later_fees_tick() returns jsonb language plpgsql security definer set search_path to '' as $$
-- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
declare r record; f record; v_due date; v_inv uuid; v_priced int := 0; v_cancelled int := 0; v_invoiced int := 0; v_code text;
begin
  for r in select l.* from public.qualification_later_fees l where l.state in ('waiting_offer', 'scheduled') for update skip locked loop
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
    if exists (select 1 from public.intake_enrolments e where e.id = r.enrolment_id and (e.archived_at is not null or e.status = 'withdrawn')) then
      update public.qualification_later_fees set state = 'cancelled', cancelled_at = now(), note = 'The course was cancelled before its material fee was due.' where id = r.id;
      v_cancelled := v_cancelled + 1; continue;
    end if;
    if r.amount_cents is null then
      select * into f from skyline_private.mc_material_fee(r.enrolment_id);
      if f.amount_cents is not null then
        update public.qualification_later_fees set amount_cents = f.amount_cents, gst_cents = f.gst_cents where id = r.id;
        -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
        r.amount_cents := f.amount_cents; r.gst_cents := f.gst_cents; v_priced := v_priced + 1;
      end if;
    end if;
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
    continue when r.state <> 'scheduled' or r.amount_cents is null;
    v_due := skyline_private.mc_later_fee_due(r.enrolment_id);
    continue when v_due is null or v_due > public.course_intake_today();
    select c.code into v_code from public.cms_courses c where c.id = r.course_id;
    perform set_config('skyline.payment_plan', 'on', true);
    insert into public.student_invoices(tenant_id, student_id, intake_enrolment_id, course_id, invoice_number, invoice_date, due_date, description, source, kind, application_id, initial_fee)
    select e.tenant_id, e.student_id, e.id, e.course_id, public.student_invoice_next_number(), public.course_intake_today(), v_due,
           left('Material fee · ' || coalesce(v_code, ''), 300), 'manual', 'non_tuition', e.application_id, false
      from public.intake_enrolments e where e.id = r.enrolment_id
    returning id into v_inv;
    insert into public.student_invoice_items(invoice_id, description, fee_type, quantity, unit_cents, total_cents, gst_cents, sort, added_on)
    values (v_inv, 'Material fee', 'materials', 1, r.amount_cents, r.amount_cents, coalesce(r.gst_cents, 0), 1, public.course_intake_today());
    perform set_config('skyline.payment_plan', '', true);
    perform public.student_invoice_recalc(v_inv);
    update public.qualification_later_fees set state = 'invoiced', invoice_id = v_inv, invoiced_at = now() where id = r.id;
    v_invoiced := v_invoiced + 1;
  end loop;
  return jsonb_build_object('priced', v_priced, 'cancelled', v_cancelled, 'invoiced', v_invoiced);
end $$;
revoke all on function public.qualification_later_fees_tick() from public, anon, authenticated;
grant execute on function public.qualification_later_fees_tick() to service_role;
select pg_temp.mc_patch('public.system_tick()',
  '        when ''document-backup'' then public.document_backup_tick()::text',
  '        when ''document-backup'' then public.document_backup_tick()::text
        when ''later-material-fees'' then public.qualification_later_fees_tick()::text');
insert into public.system_tick_tasks(task, kind, at_time) values ('later-material-fees', 'daily', '20:10') on conflict (task) do nothing;

-- 4. The staff record shows the later fee (or that the material fee is not set)
create function skyline_private.mc_later_fee_json(p_enrolment uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('state', l.state, 'amountCents', l.amount_cents, 'missing', l.amount_cents is null,
           -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
           'previousCourse', skyline_private.mc_course_name(p.course_id), 'previousCompleted', p.status = 'completed',
           'dueDate', skyline_private.mc_later_fee_due(l.enrolment_id), 'invoiceId', l.invoice_id,
           'invoiceNumber', (select v.invoice_number from public.student_invoices v where v.id = l.invoice_id), 'note', l.note)
    from public.qualification_later_fees l left join public.intake_enrolments p on p.id = skyline_private.mc_previous_course(l.enrolment_id)
   where l.enrolment_id = p_enrolment;
$$;
select pg_temp.mc_patch('public.qualification_get(uuid)',
  '''agency'', (select jsonb_build_object(',
  '''laterFee'', skyline_private.mc_later_fee_json(e.id), /* MC-3 */ ''agency'', (select jsonb_build_object(');

-- 5. Existing courses: prepare the later fee of any course that already follows another (none expected on hosted today)
-- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
select skyline_private.mc_later_fee_prepare(e.id) from public.intake_enrolments e where e.archived_at is null and e.status <> 'withdrawn';
