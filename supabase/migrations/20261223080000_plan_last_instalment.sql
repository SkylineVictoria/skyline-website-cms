-- PLAN-LAST-INSTALMENT (owner 2026-12-22): a student's last tuition instalment is due at least N days (Business Rules
-- finance.plan_last_instalment_days_before_end, default 7) before their course end, in Melbourne dates. Owner's answers (2026-12-22):
--  * Course end, in this order: (a) the new end date on the latest extended CoE / VoE; (b) the course end saved on the student's plan
--    (student_payment_plans.course_end), fixed when a plan of the Qualification is first confirmed: timetable changes, plan edits, new
--    versions or a replacement plan do not move it later; (c) for a first plan with no saved end, the earlier of the projected end
--    (expected_end_date) and the recorded end (course_end_date). Only an extended CoE / VoE moves it later; an Admin or the RTO Manager
--    may correct a wrong end to an earlier date with a logged reason. A timetable end that differs changes nothing: the student shows
--    under Needs attention (an open payment plan task). One shared function for every screen: public.qualification_course_end_info.
--  * The block replaces the end-date approvals of PLAN-QUAL-END (RTO Manager on a draft, CEO on a variation past the end): nobody can
--    confirm a last instalment later than the latest allowed date; every other approval stays as it is (amounts, more instalments,
--    a date moved later within the limit).
--  * Tuition instalments only, extra and split rows included; late fees and one-off charges are not covered. Checked in the database for
--    every way a plan or a date changes (attach / edit: shown, Confirm plan refused; variation, scholarship and deferral variations, and a
--    direct change: refused by the instalment trigger). Existing plans are not changed: a row of a live plan is refused only when it gets a
--    due date past the limit that it did not have before (recording payments keeps working).
--  * Extended CoE / VoE (Admin or RTO Manager): a separate record per Qualification (document, number, new later end date, reason, who,
--    when); the issued CoE / VoE stays locked and untouched and shows as superseded through the extension; the history is kept. No date
--    moves by itself: the screens offer "Change payment dates". Classes and unit dates are not changed.
--  * When the usual dates run past the limit the admin chooses: (a) the same number of instalments spaced evenly up to the limit, or
--    (b) fewer instalments with the amounts shared out; the total never changes, to the cent. The induction draft uses (a) and says so;
--    the admin still confirms it.
-- Tests: supabase/tests/student_payments.sql (PLAN-LAST-INSTALMENT cases).

-- ---------------------------------------------------------------- the setting
select public.business_rule_add_setting('finance.plan_last_instalment_days_before_end',
  'Payment plan: the last instalment is due this many days before the course end', 'Finance & Payments', 'finance', 'payment_plan', 'number',
  to_jsonb(7), jsonb_build_object('min', 0, 'max', 90),
  'A student''s last tuition instalment must be due at least this many days before their course end (the end date on their latest extended CoE / VoE, else the course end saved when their plan was first confirmed, else the Qualification''s end). Melbourne dates. Late fees and one-off charges are not covered.');

-- ---------------------------------------------------------------- extended CoE / VoE and end corrections (append-only history)
create table if not exists public.qualification_end_extensions (
  id uuid primary key default gen_random_uuid(),
  intake_enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  kind text not null check (kind in ('coe', 'voe')),
  document_number text not null check (char_length(btrim(document_number)) between 3 and 40),
  previous_end_date date not null,
  new_end_date date not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  document_id uuid not null references public.intake_enrolment_documents(id) on delete restrict,
  supersedes_document_id uuid references public.enrollment_coe_documents(id) on delete restrict,
  supersedes_extension_id uuid references public.qualification_end_extensions(id) on delete restrict,
  created_by uuid default auth.uid(),
  created_by_name text not null check (char_length(btrim(created_by_name)) between 1 and 200),
  created_at timestamptz not null default clock_timestamp(),
  check (new_end_date > previous_end_date)
);
create index if not exists qualification_end_extensions_enrolment_idx on public.qualification_end_extensions(intake_enrolment_id, created_at desc);
comment on table public.qualification_end_extensions is 'PLAN-LAST-INSTALMENT: extended CoE / VoE per Qualification (new later course end). Append-only; the issued CoE / VoE is never changed.';

create table if not exists public.qualification_end_corrections (
  id uuid primary key default gen_random_uuid(),
  intake_enrolment_id uuid not null references public.intake_enrolments(id) on delete restrict,
  previous_end_date date not null,
  new_end_date date not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  created_by uuid default auth.uid(),
  created_by_name text not null check (char_length(btrim(created_by_name)) between 1 and 200),
  created_at timestamptz not null default clock_timestamp(),
  check (new_end_date < previous_end_date)
);
create index if not exists qualification_end_corrections_enrolment_idx on public.qualification_end_corrections(intake_enrolment_id, created_at desc);
comment on table public.qualification_end_corrections is 'PLAN-LAST-INSTALMENT: a wrong course end corrected to an earlier date (Admin / RTO Manager, with a reason). Append-only.';

create or replace function public.qualification_end_history_guard() returns trigger
 language plpgsql set search_path to 'public', 'pg_temp' as $function$
begin
  raise exception 'The course end history is kept as it is: add a new entry instead.' using errcode = '42501';
end $function$;
drop trigger if exists qualification_end_extensions_guard on public.qualification_end_extensions;
create trigger qualification_end_extensions_guard before update or delete on public.qualification_end_extensions for each row execute function public.qualification_end_history_guard();
drop trigger if exists qualification_end_corrections_guard on public.qualification_end_corrections;
create trigger qualification_end_corrections_guard before update or delete on public.qualification_end_corrections for each row execute function public.qualification_end_history_guard();

alter table public.qualification_end_extensions enable row level security;
alter table public.qualification_end_corrections enable row level security;
revoke all on public.qualification_end_extensions, public.qualification_end_corrections from public, anon, authenticated;
grant select on public.qualification_end_extensions, public.qualification_end_corrections to authenticated;
grant all on public.qualification_end_extensions, public.qualification_end_corrections to service_role;
drop policy if exists qualification_end_extensions_staff_read on public.qualification_end_extensions;
create policy qualification_end_extensions_staff_read on public.qualification_end_extensions for select to authenticated using (coalesce(public.cms_is_staff(), false));
drop policy if exists qualification_end_corrections_staff_read on public.qualification_end_corrections;
create policy qualification_end_corrections_staff_read on public.qualification_end_corrections for select to authenticated using (coalesce(public.cms_is_staff(), false));
select public.admin_view_attach('public.qualification_end_extensions'::regclass);
select public.admin_view_attach('public.qualification_end_corrections'::regclass);

-- ---------------------------------------------------------------- the shared course end
create or replace function public.course_end_day(p_day date) returns text
 language sql immutable set search_path to 'public', 'pg_temp' as $function$ select to_char(p_day, 'FMDD FMMon YYYY') $function$;

-- The course end the payment rules use, where it comes from, and the latest date the last tuition instalment may be due.
create or replace function public.qualification_course_end_info(p_enrolment uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare e public.intake_enrolments; x public.qualification_end_extensions; c public.qualification_end_corrections; v_days integer; v_timetable date; v_saved date;
  v_base date; v_end date; v_source text; v_label text; v_limit date; v_doc public.enrollment_coe_documents;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then return null; end if;
  -- rule-policy: configurable finance.plan_last_instalment_days_before_end PLAN-LAST-INSTALMENT (owner 2026-12-22): days between the last tuition instalment and the course end.
  v_days := greatest(coalesce(public.rule_int('finance.plan_last_instalment_days_before_end', 7), 7), 0);
  v_timetable := least(e.expected_end_date, e.course_end_date);
  select min(p.course_end) into v_saved from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.activated_at is not null and p.course_end is not null;
  -- the latest extension: the one no later extension supersedes
  select * into x from public.qualification_end_extensions y where y.intake_enrolment_id = e.id
     and not exists (select 1 from public.qualification_end_extensions z where z.supersedes_extension_id = y.id) order by y.created_at desc limit 1;
  -- the end without extensions: the saved end (else the timetable's), lowered by every correction
  v_base := least(coalesce(v_saved, v_timetable), (select min(k.new_end_date) from public.qualification_end_corrections k where k.intake_enrolment_id = e.id));
  if x.id is not null then
    v_end := x.new_end_date; v_source := 'extension';
    v_label := format('Extended %s %s (added %s)', upper(x.kind), x.document_number, public.course_end_day((x.created_at at time zone 'Australia/Melbourne')::date));
  elsif v_saved is not null then
    v_end := v_saved; v_source := 'plan'; v_label := 'Course end saved when the payment plan was first confirmed';
  else
    v_end := v_timetable; v_source := 'qualification';
    v_label := case when e.expected_end_date is not null and e.course_end_date is not null and e.expected_end_date <> e.course_end_date
                    then 'Qualification end (the earlier of its projected and recorded end)' else 'Qualification end' end;
  end if;
  -- a correction made after the latest extension (or with none) lowers the end
  select * into c from public.qualification_end_corrections k where k.intake_enrolment_id = e.id and (x.id is null or k.created_at > x.created_at)
   order by k.new_end_date, k.created_at desc limit 1;
  if c.id is not null and (v_end is null or c.new_end_date < v_end) then
    v_end := c.new_end_date; v_source := 'correction';
    v_label := format('Corrected on %s: %s', public.course_end_day((c.created_at at time zone 'Australia/Melbourne')::date), c.reason);
  end if;
  v_limit := v_end - v_days;
  select * into v_doc from public.enrollment_coe_documents d where d.id = coalesce(e.voe_document_id, e.coe_document_id);
  return jsonb_build_object('enrolmentId', e.id, 'courseEnd', v_end, 'source', v_source, 'sourceLabel', v_label, 'days', v_days, 'latestAllowed', v_limit,
    'timetableEnd', v_timetable, 'savedEnd', v_saved, 'baseEnd', v_base, 'timetableDiffers', v_source <> 'qualification' and v_timetable is distinct from v_end,
    'extensionId', x.id, 'extensionKind', x.kind, 'extensionNumber', x.document_number,
    'originalEnd', coalesce((select y.previous_end_date from public.qualification_end_extensions y where y.intake_enrolment_id = e.id and y.supersedes_extension_id is null order by y.created_at limit 1), v_end),
    'currentDocument', case when x.id is not null then jsonb_build_object('kind', x.kind, 'number', x.document_number, 'extension', true, 'documentId', x.document_id)
                            else jsonb_build_object('kind', coalesce(v_doc.kind, lower(e.enrolment_type)), 'number', coalesce(v_doc.document_number, e.voe_number, e.coe_number), 'extension', false) end,
    'superseded', coalesce((select jsonb_agg(z order by z->>'at') from (
        select jsonb_build_object('kind', coalesce(d.kind, lower(e.enrolment_type)), 'number', coalesce(d.document_number, e.voe_number, e.coe_number), 'at', null) z
          from (select 1) one left join public.enrollment_coe_documents d on d.id = coalesce(e.voe_document_id, e.coe_document_id) where x.id is not null
        union all
        select jsonb_build_object('kind', y.kind, 'number', y.document_number, 'at', y.created_at) from public.qualification_end_extensions y
         where y.intake_enrolment_id = e.id and x.id is not null and y.id <> x.id) s), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(h order by h->>'at') from (
        select jsonb_build_object('type', 'extension', 'at', y.created_at, 'by', y.created_by_name, 'kind', y.kind, 'number', y.document_number, 'from', y.previous_end_date,
          'to', y.new_end_date, 'reason', y.reason, 'documentId', y.document_id) h from public.qualification_end_extensions y where y.intake_enrolment_id = e.id
        union all
        select jsonb_build_object('type', 'correction', 'at', k.created_at, 'by', k.created_by_name, 'from', k.previous_end_date, 'to', k.new_end_date, 'reason', k.reason)
          from public.qualification_end_corrections k where k.intake_enrolment_id = e.id) s), '[]'::jsonb));
end $function$;

-- The plan's last live tuition instalment against the limit, with the message that says what to fix.
create or replace function public.payment_plan_last_due_state(p_plan uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare pl public.student_payment_plans; info jsonb; v_last date; v_limit date; v_ok boolean;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return null; end if;
  info := public.qualification_course_end_info(pl.intake_enrolment_id);
  select max(i.due_date) into v_last from public.payment_plan_instalments i
   where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  v_limit := nullif(info->>'latestAllowed', '')::date;
  v_ok := v_limit is null or v_last is null or v_last <= v_limit;
  return coalesce(info, '{}'::jsonb) || jsonb_build_object('planId', pl.id, 'lastDue', v_last, 'ok', v_ok,
    'message', case when not v_ok then public.payment_last_due_message(v_last, info) end,
    'fittedAtInduction', (select a.detail from public.payment_plan_audit a where a.plan_id = pl.id and a.action = 'fitted_to_course_end' order by a.at desc limit 1));
end $function$;

create or replace function public.payment_last_due_message(p_due date, p_info jsonb) returns text
 language sql stable set search_path to 'public', 'pg_temp' as $function$
  select format('The last instalment is %s. It must be on or before %s (course ends %s). Change the dates or add an extended CoE / VoE.',
    public.course_end_day(p_due), public.course_end_day((p_info->>'latestAllowed')::date), public.course_end_day((p_info->>'courseEnd')::date))
$function$;

-- ---------------------------------------------------------------- fitting the dates to the limit (one function for every screen)
-- p_option 'spread': the same number of unpaid instalments, spaced evenly from the first unpaid one up to the limit.
-- p_option 'fewer': unpaid instalments past the limit are dropped and their amounts shared out over the unpaid ones up to the limit
-- (whole cents, the odd cents on the last ones). Paid, part-paid or credited instalments never change. The total stays the same, to the cent.
-- Returns {changed, rows: [{id, amountCents, dueDate, excluded}] in due order (dropped rows excluded), latestAllowed, courseEnd, totalBefore, totalAfter}.
create or replace function public.payment_plan_fit_rows(p_plan uuid, p_option text, p_limit date default null) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare pl public.student_payment_plans; info jsonb; v_limit date; r record; v_rows jsonb := '[]'::jsonb; v_ids uuid[] := '{}'; v_amt bigint[] := '{}'; v_due date[] := '{}';
  v_locked boolean[] := '{}'; n integer := 0; u integer[] := '{}'; k integer; v_first date; v_keep integer[] := '{}'; v_drop bigint := 0; v_share bigint; v_odd integer;
  v_before bigint := 0; v_after bigint := 0; v_excl boolean[] := '{}'; v_needed boolean;
begin
  if p_option not in ('spread', 'fewer') then raise exception 'Choose how to fit the dates: spaced evenly or fewer instalments.' using errcode = '22023'; end if;
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
  info := public.qualification_course_end_info(pl.intake_enrolment_id);
  v_limit := coalesce(p_limit, nullif(info->>'latestAllowed', '')::date);
  for r in select i.id, i.amount_cents, i.due_date, (coalesce(v.paid_cents, 0) > 0 or coalesce(v.credited_cents, 0) > 0 or i.stage = 'paid') locked
             from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
            where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled' order by i.due_date, i.seq loop
    n := n + 1; v_ids := v_ids || r.id; v_amt := v_amt || r.amount_cents; v_due := v_due || r.due_date; v_locked := v_locked || r.locked; v_excl := v_excl || false;
    v_before := v_before + r.amount_cents;
    if not r.locked then u := u || n; end if;
  end loop;
  v_needed := v_limit is not null and exists (select 1 from unnest(u) q where v_due[q] > v_limit);
  if v_needed then
    if p_option = 'spread' then
      v_first := least(v_due[u[1]], v_limit);
      for k in 1 .. cardinality(u) loop
        v_due[u[k]] := case when cardinality(u) = 1 then v_first else v_first + round((k - 1) * (v_limit - v_first)::numeric / (cardinality(u) - 1))::integer end;
      end loop;
    else
      foreach k in array u loop
        if v_due[k] <= v_limit then v_keep := v_keep || k; else v_drop := v_drop + v_amt[k]; v_excl[k] := true; end if;
      end loop;
      if cardinality(v_keep) = 0 then v_keep := array[u[1]]; v_excl[u[1]] := false; v_drop := v_drop - v_amt[u[1]]; v_due[u[1]] := v_limit; end if;
      v_share := v_drop / cardinality(v_keep); v_odd := (v_drop % cardinality(v_keep))::integer;
      for k in 1 .. cardinality(v_keep) loop
        v_amt[v_keep[k]] := v_amt[v_keep[k]] + v_share + case when k > cardinality(v_keep) - v_odd then 1 else 0 end;
      end loop;
    end if;
  end if;
  for k in 1 .. n loop
    v_rows := v_rows || jsonb_build_object('id', v_ids[k], 'amountCents', v_amt[k], 'dueDate', v_due[k], 'excluded', v_excl[k], 'locked', v_locked[k]);
    if not v_excl[k] then v_after := v_after + v_amt[k]; end if;
  end loop;
  if v_after <> v_before then raise exception 'The total would change (% to %): the dates were not fitted.', v_before, v_after using errcode = 'XX000'; end if;
  return jsonb_build_object('changed', v_needed, 'option', p_option, 'rows', v_rows, 'latestAllowed', v_limit, 'courseEnd', info->>'courseEnd', 'totalBeforeCents', v_before, 'totalAfterCents', v_after,
    'instalmentsBefore', n, 'instalmentsAfter', (select count(*) from unnest(v_excl) z where not z));
end $function$;

-- A draft fitted in place (the induction draft uses 'spread'); logged with what it did. Returns true when the dates changed.
create or replace function public.payment_plan_fit_draft(p_plan uuid, p_option text, p_by text) returns boolean
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare pl public.student_payment_plans; f jsonb; x jsonb; v_days integer;
begin
  select * into pl from public.student_payment_plans where id = p_plan for update;
  if pl.id is null or pl.status <> 'draft' then return false; end if;
  f := public.payment_plan_fit_rows(pl.id, p_option);
  if not coalesce((f->>'changed')::boolean, false) then return false; end if;
  v_days := coalesce(pl.issue_days_before, public.rule_int('finance.plan_issue_days_before', 15));
  for x in select * from jsonb_array_elements(f->'rows') loop
    if (x->>'excluded')::boolean then
      delete from public.payment_plan_instalments where id = (x->>'id')::uuid and plan_id = pl.id;
    else
      update public.payment_plan_instalments set amount_cents = (x->>'amountCents')::bigint, due_date = (x->>'dueDate')::date,
        issue_date = (x->>'dueDate')::date - v_days, updated_by_name = p_by, updated_at = now()
       where id = (x->>'id')::uuid and plan_id = pl.id and (amount_cents <> (x->>'amountCents')::bigint or due_date <> (x->>'dueDate')::date);
    end if;
  end loop;
  update public.payment_plan_instalments set issue_date = due_date - v_days where plan_id = pl.id and issue_date > due_date;
  perform public.payment_plan_log(pl.id, null, 'fitted_to_course_end', null, jsonb_build_object('option', p_option, 'by', p_by, 'latestAllowed', f->>'latestAllowed',
    'courseEnd', f->>'courseEnd', 'instalments', f->>'instalmentsAfter', 'totalCents', f->>'totalAfterCents',
    'note', format('The usual dates ran past %s: the instalments are spaced evenly up to it (same number of instalments, same total).', public.course_end_day((f->>'latestAllowed')::date))));
  return true;
end $function$;

-- ---------------------------------------------------------------- the database checks
-- A tuition instalment of a live plan (not a draft) may not get a due date past the limit that it did not have before: an added or
-- restored row, or a date moved later. Unchanged rows of existing plans keep working (payments, invoices, reminders).
create or replace function public.payment_instalment_last_due_guard() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_status text; v_enrolment uuid; info jsonb; v_limit date;
begin
  if new.kind <> 'tuition' or new.removed_at is not null or new.excluded_at is not null or new.stage = 'cancelled' then return null; end if;
  if tg_op = 'UPDATE' and old.kind = 'tuition' and old.removed_at is null and old.excluded_at is null and old.stage <> 'cancelled' and new.due_date <= old.due_date then return null; end if;
  select p.status, p.intake_enrolment_id into v_status, v_enrolment from public.student_payment_plans p where p.id = new.plan_id;
  if v_status is null or v_status in ('draft', 'cancelled', 'completed') then return null; end if;
  info := public.qualification_course_end_info(v_enrolment);
  v_limit := nullif(info->>'latestAllowed', '')::date;
  if v_limit is not null and new.due_date > v_limit then
    raise exception '%', public.payment_last_due_message(new.due_date, info) using errcode = '23514';
  end if;
  return null;
end $function$;
drop trigger if exists zz_instalment_last_due on public.payment_plan_instalments;
create trigger zz_instalment_last_due after insert or update of due_date, kind, removed_at, excluded_at, stage on public.payment_plan_instalments
  for each row execute function public.payment_instalment_last_due_guard();

-- Confirming a draft (draft -> live): every live tuition instalment by the limit; the plan's course end is saved then (fixed from now on).
create or replace function public.payment_plan_confirm_last_due() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare st jsonb;
begin
  st := public.payment_plan_last_due_state(new.id);
  if not coalesce((st->>'ok')::boolean, true) then raise exception '%', st->>'message' using errcode = '23514'; end if;
  new.course_end := coalesce(nullif(st->>'baseEnd', '')::date, new.course_end);
  return new;
end $function$;
drop trigger if exists zz_plan_confirm_last_due on public.student_payment_plans;
create trigger zz_plan_confirm_last_due before update of status on public.student_payment_plans for each row
  when (old.status = 'draft' and new.status in ('awaiting_signature', 'active', 'on_hold')) execute function public.payment_plan_confirm_last_due();

-- Timetable changes never move a confirmed plan's saved course end; when the timetable end differs from the end the plan uses, the student
-- shows under Needs attention (an open payment plan task on the Qualification).
create or replace function public.intake_enrolments_plan_dates() returns trigger
 language plpgsql security definer set search_path to 'public' as $function$
begin
  update public.student_payment_plans p set course_start = new.course_start_date,
      course_end = case when p.activated_at is null then coalesce(new.course_end_date, p.course_end) else p.course_end end
   where p.intake_enrolment_id = new.id and p.status in ('draft', 'active', 'on_hold') and new.course_start_date is not null
     and (p.course_start is distinct from new.course_start_date or (p.activated_at is null and p.course_end is distinct from coalesce(new.course_end_date, p.course_end)));
  return null;
end $function$;

create or replace function public.intake_enrolments_course_end_check() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare pl public.student_payment_plans; info jsonb; st jsonb;
begin
  if least(new.expected_end_date, new.course_end_date) is not distinct from least(old.expected_end_date, old.course_end_date) then return null; end if;
  select * into pl from public.student_payment_plans p where p.intake_enrolment_id = new.id and p.status in ('active', 'on_hold', 'awaiting_signature') order by p.created_at desc limit 1;
  if pl.id is null then return null; end if;
  st := public.payment_plan_last_due_state(pl.id);
  if coalesce((st->>'timetableDiffers')::boolean, false) then
    perform public.qualification_open_task('payment_plan', 'course_end_check', new.id, new.application_id, new.student_id,
      'Check the payment plan against the course end',
      format('The timetable now ends %s; the payment plan uses %s (%s). Nothing was changed. If the course end really moved, change the payment dates or add an extended CoE / VoE.%s',
        public.course_end_day(least(new.expected_end_date, new.course_end_date)), public.course_end_day((st->>'courseEnd')::date), st->>'sourceLabel',
        case when not coalesce((st->>'ok')::boolean, true) then ' ' || (st->>'message') else '' end),
      public.course_intake_today() + 5);
  end if;
  return null;
end $function$;
drop trigger if exists zz_course_end_check on public.intake_enrolments;
create trigger zz_course_end_check after update of expected_end_date, course_end_date on public.intake_enrolments for each row execute function public.intake_enrolments_course_end_check();

-- ---------------------------------------------------------------- staff actions
create or replace function public.qualification_course_end(p_enrolment uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare v_plan uuid;
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Only staff see the course end used for payments.' using errcode = '42501'; end if;
  select p.id into v_plan from public.student_payment_plans p where p.intake_enrolment_id = p_enrolment and p.status <> 'cancelled' order by p.created_at desc limit 1;
  if v_plan is not null then return public.payment_plan_last_due_state(v_plan); end if;
  return public.qualification_course_end_info(p_enrolment) || jsonb_build_object('planId', null, 'lastDue', null, 'ok', true);
end $function$;

create or replace function public.payment_plan_fit_preview(p_plan uuid, p_option text) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if not coalesce(public.finance_staff(), false) then raise exception 'Payments are managed by finance staff.' using errcode = '42501'; end if;
  return public.payment_plan_fit_rows(p_plan, p_option);
end $function$;

-- Add extended CoE / VoE (Admin or RTO Manager): the document (PDF), its number, the new later end date and a reason.
-- rule-policy: technical plan-last-instalment PLAN-LAST-INSTALMENT (owner 2026-12-22): only an extended CoE / VoE moves the course end later; Admin or RTO Manager; fixed rule in fixedRules.ts.
create or replace function public.qualification_end_extend(p_enrolment uuid, p_kind text, p_number text, p_end date, p_reason text, p_file text, p_content text, p_sha256 text)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare e public.intake_enrolments; info jsonb; v bytea; v_doc uuid; v_prev public.qualification_end_extensions; v_id uuid; v_end date; v_name text;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'add an extended CoE / VoE');
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  if p_kind is null or p_kind not in ('coe', 'voe') then raise exception 'Choose CoE or VoE.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_number, ''))) not between 3 and 40 then raise exception 'Enter the document number (3 to 40 characters).' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason for the extension.' using errcode = '22023'; end if;
  if char_length(p_reason) > 1000 then raise exception 'Reason: up to 1,000 characters.' using errcode = '22023'; end if;
  if p_end is null then raise exception 'Enter the new end date.' using errcode = '22023'; end if;
  info := public.qualification_course_end_info(e.id);
  v_end := nullif(info->>'courseEnd', '')::date;
  if v_end is null then raise exception 'The Qualification has no course end yet: set its dates first.' using errcode = '22023'; end if;
  if p_end <= v_end then
    raise exception 'The new end date (%) must be later than the current course end (%).', public.course_end_day(p_end), public.course_end_day(v_end) using errcode = '23514';
  end if;
  begin v := decode(coalesce(p_content, ''), 'base64'); exception when others then raise exception 'Attach the document as a PDF.' using errcode = '22023'; end;
  if v is null or octet_length(v) = 0 then raise exception 'Attach the extended CoE / VoE document.' using errcode = '22023'; end if;
  if octet_length(v) > 3145728 then raise exception 'The document is larger than 3 MB.' using errcode = '22023'; end if;
  if substring(v from 1 for 5) <> '\x255044462d'::bytea then raise exception 'Attach the document as a PDF.' using errcode = '22023'; end if;
  if lower(coalesce(p_sha256, '')) <> encode(sha256(v), 'hex') then raise exception 'The document does not match its SHA-256.' using errcode = '22023'; end if;
  v_name := public.payment_staff_name();
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, source_table, uploaded_by)
  values (e.id, p_kind, left(format('Extended %s %s', upper(p_kind), btrim(p_number)), 200),
          left(regexp_replace(coalesce(nullif(btrim(p_file), ''), 'extended-' || p_kind || '.pdf'), '[^A-Za-z0-9 ._()-]', '_', 'g'), 120),
          'application/pdf', octet_length(v), encode(sha256(v), 'hex'), v, true, 'qualification_end_extensions', auth.uid())
  returning id into v_doc;
  select * into v_prev from public.qualification_end_extensions y where y.intake_enrolment_id = e.id
     and not exists (select 1 from public.qualification_end_extensions z where z.supersedes_extension_id = y.id) order by y.created_at desc limit 1;
  insert into public.qualification_end_extensions(intake_enrolment_id, kind, document_number, previous_end_date, new_end_date, reason, document_id, supersedes_document_id,
    supersedes_extension_id, created_by_name)
  values (e.id, p_kind, btrim(p_number), v_end, p_end, btrim(p_reason), v_doc,
          case when v_prev.id is null then (select d.id from public.enrollment_coe_documents d where d.id = coalesce(e.voe_document_id, e.coe_document_id)) end, v_prev.id, v_name)
  returning id into v_id;
  return public.qualification_course_end(e.id) || jsonb_build_object('addedExtensionId', v_id);
end $function$;

-- Correct a wrong course end to an earlier date (Admin or RTO Manager, with a reason). Plans are not changed by themselves; a plan whose
-- last instalment is now past the limit shows under Needs attention.
-- rule-policy: technical plan-last-instalment PLAN-LAST-INSTALMENT (owner 2026-12-22): a course end is corrected only to an earlier date, with a reason; fixed rule in fixedRules.ts.
create or replace function public.qualification_end_correct(p_enrolment uuid, p_end date, p_reason text) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare e public.intake_enrolments; info jsonb; v_end date; st jsonb; v_plan uuid;
begin
  perform public.finance_require(array['admin', 'rto_manager'], 'correct the course end');
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason for the correction.' using errcode = '22023'; end if;
  if char_length(p_reason) > 1000 then raise exception 'Reason: up to 1,000 characters.' using errcode = '22023'; end if;
  info := public.qualification_course_end_info(e.id);
  v_end := nullif(info->>'courseEnd', '')::date;
  if p_end is null or v_end is null or p_end >= v_end then
    raise exception 'A course end is corrected only to an earlier date (now %): a later end needs an extended CoE / VoE.', coalesce(public.course_end_day(v_end), 'not set') using errcode = '23514';
  end if;
  insert into public.qualification_end_corrections(intake_enrolment_id, previous_end_date, new_end_date, reason, created_by_name)
  values (e.id, v_end, p_end, btrim(p_reason), public.payment_staff_name());
  update public.student_payment_plans set course_end = p_end, updated_at = now()
   where intake_enrolment_id = e.id and status <> 'cancelled' and activated_at is not null and course_end > p_end;
  select p.id into v_plan from public.student_payment_plans p where p.intake_enrolment_id = e.id and p.status in ('active', 'on_hold', 'awaiting_signature') order by p.created_at desc limit 1;
  if v_plan is not null then
    st := public.payment_plan_last_due_state(v_plan);
    if not coalesce((st->>'ok')::boolean, true) then
      perform public.qualification_open_task('payment_plan', 'course_end_check', e.id, e.application_id, e.student_id, 'Check the payment plan against the course end',
        format('The course end was corrected to %s (%s). Nothing was changed on the plan. %s', public.course_end_day(p_end), btrim(p_reason), st->>'message'), public.course_intake_today() + 5);
    end if;
  end if;
  return public.qualification_course_end(e.id);
end $function$;

revoke all on function public.course_end_day(date) from public, anon;
grant execute on function public.course_end_day(date) to authenticated, service_role;
revoke all on function public.qualification_course_end_info(uuid), public.payment_plan_last_due_state(uuid), public.payment_last_due_message(date, jsonb),
  public.payment_plan_fit_rows(uuid, text, date), public.payment_plan_fit_draft(uuid, text, text), public.payment_instalment_last_due_guard(), public.payment_plan_confirm_last_due(),
  public.intake_enrolments_course_end_check(), public.qualification_end_history_guard() from public, anon, authenticated;
grant execute on function public.qualification_course_end_info(uuid), public.payment_plan_last_due_state(uuid), public.payment_last_due_message(date, jsonb),
  public.payment_plan_fit_rows(uuid, text, date), public.payment_plan_fit_draft(uuid, text, text) to service_role;
revoke all on function public.qualification_course_end(uuid), public.payment_plan_fit_preview(uuid, text),
  public.qualification_end_extend(uuid, text, text, date, text, text, text, text), public.qualification_end_correct(uuid, date, text) from public, anon;
grant execute on function public.qualification_course_end(uuid), public.payment_plan_fit_preview(uuid, text),
  public.qualification_end_extend(uuid, text, text, date, text, text, text, text), public.qualification_end_correct(uuid, date, text) to authenticated, service_role;


-- ---------------------------------------------------------------- existing functions (hosted bodies, changed only where marked PLAN-LAST-INSTALMENT)
CREATE OR REPLACE FUNCTION public.payment_plan_checks(p_plan uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl public.student_payment_plans; l jsonb; v_revised bigint; v_rows integer; v_errors jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb; v_pre bigint; v_start date; v_last jsonb;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  l := public.payment_loo_tuition(pl.intake_enrolment_id);
  select coalesce(sum(amount_cents), 0), count(*) into v_revised, v_rows from public.payment_plan_instalments
   where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and stage <> 'cancelled';
  v_errors := v_errors || coalesce(l->'problems', '[]'::jsonb);
  if v_rows = 0 then v_errors := v_errors || to_jsonb('The plan has no instalments.'::text); end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and kind = 'tuition' and amount_cents <= 0) then
    v_errors := v_errors || to_jsonb('Remove the $0 instalments (Remove $0 instalments), or give every instalment a positive amount.'::text);
  end if;
  if exists (select 1 from public.payment_plan_instalments where plan_id = pl.id and removed_at is null and excluded_at is null and issue_date > due_date) then
    v_errors := v_errors || to_jsonb('An invoice date is after its due date.'::text);
  end if;
  if coalesce((l->>'cents')::bigint, 0) > 0 and v_revised <> (l->>'cents')::bigint then
    v_warn := v_warn || to_jsonb(format('The instalments add up to %s; the signed offer''s tuition is %s (difference %s): the CEO approves this plan before it is activated.', public.payment_money(v_revised),
      public.payment_money((l->>'cents')::bigint), public.payment_money(v_revised - (l->>'cents')::bigint)));
  end if;
  if public.payment_plan_library_instalments(pl.id) is not null and v_rows > public.payment_plan_library_instalments(pl.id) then
    v_warn := v_warn || to_jsonb(format('The plan has %s instalments, more than its library plan''s %s: the CEO approves this.', v_rows, public.payment_plan_library_instalments(pl.id)));
  end if;
  v_start := nullif(l->>'courseStart', '')::date;
  if l->>'enrolmentType' = 'CoE' and v_start is not null and v_revised > 0 then
    select coalesce(sum(amount_cents), 0) into v_pre from public.payment_plan_instalments
     where plan_id = pl.id and kind = 'tuition' and removed_at is null and excluded_at is null and due_date < v_start;
    if v_pre * 2 > v_revised then
      if pl.upfront_choice then v_warn := v_warn || to_jsonb('More than 50% of tuition is due before the course starts: the student chose to pay more up front (ESOS).'::text);
      else v_errors := v_errors || to_jsonb('More than 50% of tuition would be due before the course starts: a CoE student may only pay that if they choose to (tick "Student chose to pay more than 50% up front"; ESOS Act 2000 / National Code Standard 7.3).'::text);
      end if;
    end if;
  end if;
  -- PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces PLAN-QUAL-END's approval): the last tuition instalment is due by the latest allowed date;
  -- a draft is not confirmed past it; a live plan shows it (existing plans are not changed).
  v_last := public.payment_plan_last_due_state(pl.id);
  if not coalesce((v_last->>'ok')::boolean, true) then
    if pl.status = 'draft' then v_errors := v_errors || to_jsonb(v_last->>'message'); else v_warn := v_warn || to_jsonb(v_last->>'message'); end if;
  end if;
  return jsonb_build_object('templateTotalCents', pl.template_total_cents, 'looTuitionCents', (l->>'cents')::bigint, 'looSource', l->>'source',
    'revisedTotalCents', v_revised, 'zeroRows', (select count(*) from public.payment_plan_instalments z where z.plan_id = pl.id and z.kind = 'tuition' and z.removed_at is null
      and z.excluded_at is null and z.amount_cents = 0), 'differenceCents', v_revised - coalesce((l->>'cents')::bigint, 0), 'instalments', v_rows, 'libraryInstalments', public.payment_plan_library_instalments(pl.id),
    'errors', v_errors, 'warnings', v_warn || coalesce(l->'warnings', '[]'::jsonb), 'loo', l, 'endApproval', public.payment_plan_end_approval(pl.id, l), 'lastInstalment', v_last);
end $function$;

CREATE OR REPLACE FUNCTION public.payment_plan_end_approval(p_plan uuid, p_loo jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pl public.student_payment_plans; l jsonb; v_end date; v_last date; v_fp text; a public.finance_approvals; v_status text := 'none'; v_sum bigint; v_loo bigint;
  v_past boolean; v_diff boolean; v_roles text[] := '{}'; v_rows integer; v_lib integer; v_more boolean;
begin
  select * into pl from public.student_payment_plans where id = p_plan;
  if pl.id is null then return null; end if;
  l := coalesce(p_loo, public.payment_loo_tuition(pl.intake_enrolment_id));
  v_end := nullif(l->>'courseEnd', '')::date;
  v_loo := nullif((l->>'cents')::bigint, 0);
  select max(i.due_date), coalesce(sum(i.amount_cents), 0), count(*) into v_last, v_sum, v_rows from public.payment_plan_instalments i
   where i.plan_id = pl.id and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  v_fp := public.payment_plan_fingerprint(pl.id);
  select * into a from public.finance_approvals where subject_type = 'plan_activation' and subject_id = pl.id and status <> 'cancelled'
   order by round desc, step desc limit 1;
  if a.id is not null then
    v_status := case when a.status in ('pending', 'waiting', 'approved') and a.action is distinct from 'activate:' || v_fp then 'changed' else a.status end;
  end if;
  -- PLAN-LAST-INSTALMENT (owner 2026-12-22): replaces PLAN-QUAL-END: no approval past the course end any more; the last instalment is held
  -- to the latest allowed date (payment_plan_checks refuses Confirm plan).
  v_past := false;
  -- rule-policy: technical offer-tuition OFFER-TUITION (owner 2026-12-14, answer 1): a draft whose total differs from the signed offer's tuition needs the CEO; no configurable value.
  v_diff := pl.status = 'draft' and v_loo is not null and v_sum > 0 and v_sum <> v_loo;
  -- rule-policy: technical plan-ceo-changes PLAN-CEO-CHANGES (owner 2026-12-18): a draft with more instalments than its library plan needs the CEO; no configurable value.
  v_lib := public.payment_plan_library_instalments(pl.id);
  v_more := pl.status = 'draft' and v_lib is not null and v_rows > v_lib;
  if v_past then v_roles := v_roles || 'rto_manager'::text; end if;
  if v_diff or v_more then v_roles := v_roles || 'ceo'::text; end if;
  return jsonb_build_object('needed', v_past or v_diff or v_more, 'pastEnd', v_past, 'tuitionDiffers', v_diff, 'moreInstalments', v_more, 'libraryInstalments', v_lib, 'instalments', v_rows, 'qualificationEnd', v_end, 'lastDue', v_last,
    'planCents', v_sum, 'offerCents', v_loo, 'roles', to_jsonb(v_roles), 'status', v_status,
    'askedBy', a.requested_by_name, 'askedAt', a.requested_at, 'decidedBy', a.decided_by_name, 'decidedAt', a.decided_at, 'comments', a.comments, 'changeType', (select l.detail->>'type' from public.payment_plan_audit l where l.plan_id = pl.id and l.action = 'activation_requested' order by l.at desc limit 1));
end $function$;

CREATE OR REPLACE FUNCTION public.payment_variation_check_routes(p_plan uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cur record; x jsonb; v_errors jsonb := '[]'::jsonb; v_reasons jsonb := '[]'::jsonb; v_changes jsonb := '[]'::jsonb; v_before bigint := 0; v_after bigint := 0;
  v_max_before date; v_max_after date; v_qend date; v_past_end boolean := false; v_later boolean := false; v_amt bigint; v_due date; v_seen uuid[] := '{}'; v_id uuid; v_roles text[]; v_wr text; v_late_max date; v_info jsonb;
begin
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Send the instalments.' using errcode = '22023'; end if;
  select coalesce(sum(i.amount_cents), 0), max(i.due_date) into v_before, v_max_before from public.payment_plan_instalments i
   where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
  for x in select * from jsonb_array_elements(p_rows) loop
    begin v_amt := (x->>'amountCents')::bigint; v_due := (x->>'dueDate')::date; v_id := nullif(x->>'id', '')::uuid;
    exception when others then v_errors := v_errors || to_jsonb('Each instalment needs an amount and a due date.'::text); continue; end;
    if v_id is not null then
      select i.*, v.paid_cents, v.credited_cents into cur from public.payment_plan_instalments i left join public.student_invoices v on v.id = i.invoice_id
       where i.id = v_id and i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null and i.stage <> 'cancelled';
      if cur.id is null then v_errors := v_errors || to_jsonb('An instalment is not part of this plan any more: reload it.'::text); continue; end if;
      v_seen := v_seen || v_id;
      if coalesce(cur.paid_cents, 0) > 0 or coalesce(cur.credited_cents, 0) > 0 or cur.stage = 'paid' then
        if coalesce((x->>'excluded')::boolean, false) or v_amt <> cur.amount_cents or v_due <> cur.due_date then
          v_errors := v_errors || to_jsonb(format('Instalment due %s has payments or credits: it cannot change (use a credit note).', public.payment_day(cur.due_date)));
        end if;
      end if;
      if coalesce((x->>'excluded')::boolean, false) then
        -- PAYMENT-WAIVE-REASON (owner 2026-12-09): a waived row keeps its own reason next to the variation reason, in the check (approval) and the version.
        v_wr := left(nullif(btrim(coalesce(x->>'excludeReason', '')), ''), 500);
        v_changes := v_changes || (jsonb_build_object('instalmentId', v_id, 'field', 'excluded', 'old', cur.amount_cents, 'new', 0, 'dueDate', cur.due_date)
          || case when v_wr is not null then jsonb_build_object('reason', v_wr) else '{}'::jsonb end);
        if v_wr is not null then
          v_reasons := v_reasons || to_jsonb(format('The instalment due %s (%s) is waived: %s', public.payment_day(cur.due_date), public.payment_money(cur.amount_cents), v_wr));
        end if;
        continue;
      end if;
      if v_due > cur.due_date then
        v_later := true; v_reasons := v_reasons || to_jsonb(format('The instalment due %s moves later, to %s.', public.payment_day(cur.due_date), public.payment_day(v_due)));
      end if;
      if v_amt <> cur.amount_cents then v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'amountCents', 'old', cur.amount_cents, 'new', v_amt); end if;
      if v_due <> cur.due_date then v_changes := v_changes || jsonb_build_object('instalmentId', v_id, 'field', 'dueDate', 'old', cur.due_date, 'new', v_due); end if;
    else
      if coalesce((x->>'excluded')::boolean, false) then continue; end if;
      v_changes := v_changes || jsonb_build_object('field', 'added', 'new', jsonb_build_object('amountCents', v_amt, 'dueDate', v_due));
    end if;
    if v_amt <= 0 then v_errors := v_errors || to_jsonb('Every instalment needs a positive amount (exclude the ones you do not want).'::text); end if;
    v_after := v_after + v_amt;
    v_max_after := greatest(v_max_after, v_due);
    if v_id is null or v_due > cur.due_date then v_late_max := greatest(v_late_max, v_due); end if;
  end loop;
  -- A current instalment left out of the proposal is excluded.
  for cur in select i.* from public.payment_plan_instalments i where i.plan_id = p_plan and i.kind = 'tuition' and i.removed_at is null and i.excluded_at is null
              and i.stage <> 'cancelled' and not (i.id = any (v_seen)) loop
    v_changes := v_changes || jsonb_build_object('instalmentId', cur.id, 'field', 'excluded', 'old', cur.amount_cents, 'new', 0, 'dueDate', cur.due_date);
  end loop;
  if v_max_after > v_max_before then
    v_later := true; v_reasons := v_reasons || to_jsonb(format('The schedule is extended: the last instalment moves from %s to %s.', public.payment_day(v_max_before), public.payment_day(v_max_after)));
  end if;
  if v_after < v_before then v_reasons := v_reasons || to_jsonb(format('The total goes down from %s to %s (CEO approval).', public.payment_money(v_before), public.payment_money(v_after))); end if;
  if v_after > v_before then v_reasons := v_reasons || to_jsonb(format('The total goes up from %s to %s (authorised review).', public.payment_money(v_before), public.payment_money(v_after))); end if;
  if jsonb_array_length(v_changes) = 0 then v_errors := v_errors || to_jsonb('Nothing changed.'::text); end if;
  -- rule-policy: technical payment-charts 2026-12-09 owner (PAYMENT-CHARTS): decisions 6-7: a lower total needs the CEO; a later date, a longer schedule or a higher total the RTO Manager or CEO.
  v_roles := case when v_after < v_before then array['ceo'] when v_after > v_before or v_later then array['rto_or_ceo'] else '{}'::text[] end;
  -- PLAN-LAST-INSTALMENT (owner 2026-12-22, replaces PLAN-QUAL-END's approval): a tuition instalment added, restored or moved later past the
  -- latest allowed date is refused (dates already past it on an existing plan may stay).
  v_info := public.qualification_course_end_info((select p.intake_enrolment_id from public.student_payment_plans p where p.id = p_plan));
  v_qend := nullif(v_info->>'latestAllowed', '')::date;
  if v_qend is not null and v_late_max is not null and v_late_max > v_qend then
    v_errors := v_errors || to_jsonb(public.payment_last_due_message(v_max_after, v_info));
  end if;
  return jsonb_build_object('errors', v_errors, 'free', cardinality(v_roles) = 0, 'roles', to_jsonb(v_roles), 'reasons', v_reasons, 'changes', v_changes,
    'totalBeforeCents', v_before, 'totalAfterCents', v_after, 'reduction', v_after < v_before, 'increase', v_after > v_before, 'later', v_later, 'pastEnd', v_past_end);
end $function$;

CREATE OR REPLACE FUNCTION public.payment_plan_induction_draft(p_enrolment uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e public.intake_enrolments; l jsonb; v_t uuid; v_plan uuid; v_code text; v_side text; v_n integer; v_new boolean := false;
begin
  -- PAYMENT-PLAN-CONFIRM (owner 2026-12-17): induction makes the plan as a draft for an Admin to review and confirm; nothing goes to the student.
  -- rule-policy: technical payment-plan-confirm 2026-12-17 owner (PAYMENT-PLAN-CONFIRM): fixed rule in fixedRules.ts; no configurable value.
  select * into e from public.intake_enrolments where id = p_enrolment;
  v_code := (select code from public.cms_courses where id = e.course_id);
  v_side := public.payment_side_of_intake(e.intake_id);
  l := public.payment_loo_tuition(e.id);
  -- what the plan is made from must be there (accepted Letter of Offer, CoE number); the plan's own amounts are the Admin's review before Confirm plan
  if jsonb_array_length(coalesce(l->'problems', '[]'::jsonb)) > 0 then
    raise exception 'Induction needs the student''s payment plan (%): %. Fix it in the student''s Fees & payments, then record the induction.', v_code, rtrim(l->'problems'->>0, '.')
      using errcode = '23514';
  end if;
  select id into v_plan from public.student_payment_plans where intake_enrolment_id = e.id and status = 'draft';
  if v_plan is null then
    v_t := coalesce(nullif(l->>'planTemplateId', '')::uuid, public.payment_course_library_plan(e.course_id, v_side));
    if v_t is null then
      select count(*) into v_n from public.payment_course_plans(e.course_id, v_side);
      if v_n > 1 then
        raise exception 'Induction needs the student''s payment plan, and % has % active plans for % students in Finance › Plan library: choose one in the student''s Fees & payments (Attach payment plan), then record the induction.',
          v_code, v_n, coalesce(replace(replace(v_side, 'coe', 'CoE'), 'voe', 'VoE'), 'its') using errcode = '23514';
      end if;
      raise exception 'Induction needs the student''s payment plan, and % has no plan% in Finance › Plan library: add one, or make the plan in the student''s Fees & payments.', v_code,
        case when v_side is not null then ' for ' || replace(replace(v_side, 'coe', 'CoE'), 'voe', 'VoE') || ' students' else '' end using errcode = '23514';
    end if;
    v_plan := public.payment_plan_make_draft(e.id, v_t, true);
    update public.student_payment_plans set source = 'induction' where id = v_plan;
    perform public.payment_plan_exclude_zero(v_plan, 'Induction'); -- OFFER-TUITION: $0 rows left by fitting the plan to the offer
    -- PLAN-LAST-INSTALMENT (owner 2026-12-22): usual dates past the latest allowed date are spaced evenly up to it (same number, same total); logged
    perform public.payment_plan_fit_draft(v_plan, 'spread', 'Induction');
    v_new := true;
  else
    v_t := (select template_id from public.student_payment_plans where id = v_plan);
  end if;
  perform public.payment_plan_log(v_plan, null, 'induction_draft', null, jsonb_build_object('templateId', v_t, 'letterId', l->>'letterId', 'newDraft', v_new,
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('amountCents', i.amount_cents, 'dueDate', i.due_date, 'excluded', i.excluded_at is not null) order by i.due_date, i.seq), '[]'::jsonb)
             from public.payment_plan_instalments i where i.plan_id = v_plan and i.kind = 'tuition' and i.removed_at is null)));
  return v_plan;
end $function$;
