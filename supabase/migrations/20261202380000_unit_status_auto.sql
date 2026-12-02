-- UNIT-STATUS-AUTO (owner 2026-12-02: "how can the unit status be auto managed"; the proposal approved with "go": cancelled before the unit
-- started = N.R. (0); the automation never overwrites a status an Admin set by hand until "Back to automatic").
--  (1) lms_unit_students.outcome_manual: true once an Admin / RTO Manager sets the status by hand (avetmiss_unit_results_save); the
--      automation leaves such a unit alone. unit_status_back_to_auto(intake, unit, student) hands it back (Admin / RTO Manager).
--  (2) unit_status_target(row): the status a unit should have now:
--        enrolment Cancelled (stored 'withdrawn'): W (40) if a class of the unit was delivered to the student (start = first delivered class,
--          end = the cancellation date), else N.R. (0, not reported);
--        deferred / suspended: CA (70) if a class was delivered, else NYS (85);
--        otherwise: CA (70) once a class was delivered or the unit's start date has passed, NYS (85) while it is ahead.
--      Results (20, 30, 41, 42, 51, 52, 60, 61, 81, 82, 0, 40) are never rewritten; only an empty status, 70 or 85 moves.
--  (3) unit_status_auto_apply(student[, unit]): applies the targets; a row the AVETMISS checks refuse (e.g. no delivery location) is
--      skipped, never blocking the action that triggered it. Runs when a class is marked delivered (class_session_delivery), when an
--      enrolment's status changes, and nightly (cron unit-status-auto, 01:17 Melbourne summer time) for date-only changes.
--  (4) unit_status_changes: every status change (auto, manual, back_to_auto, or another path) with who and when.
--  (5) enrolment_unit_status carries 'manual' (the Status column shows Auto / Manual and "Back to automatic").
begin;

alter table public.lms_unit_students add column if not exists outcome_manual boolean not null default false;
comment on column public.lms_unit_students.outcome_manual is 'UNIT-STATUS-AUTO: the status was set by hand by an Admin / RTO Manager; the automatic rules leave it alone.';

create table if not exists public.unit_status_changes (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,
  unit_id text not null,
  intake_id uuid,
  from_code text,
  to_code text,
  -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): where a status change came from; fixed, no configurable value.
  source text not null check (source in ('auto', 'manual', 'back_to_auto', 'other')),
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists unit_status_changes_student_idx on public.unit_status_changes(student_id, unit_id, changed_at desc);
comment on table public.unit_status_changes is 'UNIT-STATUS-AUTO: every unit status change: from, to, source (auto / manual / back_to_auto / other), who, when.';
alter table public.unit_status_changes enable row level security;
create policy unit_status_changes_staff_read on public.unit_status_changes for select to authenticated using (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false));
revoke all on public.unit_status_changes from anon;
select public.admin_view_attach('public.unit_status_changes');

-- (4) the change log
create or replace function public.unit_status_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.outcome_code is distinct from old.outcome_code then
    insert into public.unit_status_changes(student_id, unit_id, intake_id, from_code, to_code, source, changed_by)
    values (new.student_id, new.unit_id, new.intake_id, old.outcome_code, new.outcome_code,
      -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): the source of the change; fixed, no configurable value.
      coalesce(nullif(current_setting('unit_status.source', true), ''), 'other'), auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists zz_unit_status_log on public.lms_unit_students;
create trigger zz_unit_status_log after update of outcome_code on public.lms_unit_students for each row execute function public.unit_status_log();

-- (2) the status a unit should have now (null: leave it)
create or replace function public.unit_status_target(p_student uuid, p_unit text, p_intake uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r public.lms_unit_students; e public.intake_enrolments; v_today date := public.course_intake_today(); v_first date; v_start date; v_end date;
begin
  select * into r from public.lms_unit_students where student_id = p_student and unit_id = p_unit and intake_id = p_intake;
  if r.student_id is null or r.outcome_manual then return null; end if;
  -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): only an empty status, 70 or 85 moves; results are never rewritten.
  if coalesce(r.outcome_code, '') not in ('', '70', '85') then return null; end if;
  select * into e from public.intake_enrolments x where x.student_id = p_student and x.course_id = r.course_id and x.archived_at is null
   order by (x.intake_id = r.intake_id) desc nulls last, x.status_changed_at desc nulls last limit 1;
  if e.id is null then return null; end if;
  select min(x.session_date) into v_first from public.delivery_sessions(p_student, p_unit) x where x.delivered and not x.paused;
  v_start := coalesce(r.actual_start_date, v_first, r.assigned_start_date);
  if e.status = 'withdrawn' then
    if v_first is null then return jsonb_build_object('code', '0'); end if;
    v_end := greatest(least(coalesce(e.withdrawn_on, v_today), v_today), v_start);
    return jsonb_build_object('code', '40', 'start', v_start, 'end', v_end);
  elsif e.status = 'completed' then
    return null;
  elsif e.status in ('deferred', 'suspended') then
    return jsonb_build_object('code', case when v_first is not null then '70' else '85' end, 'start', case when v_first is not null then v_start end);
  end if;
  if v_first is not null or coalesce(r.actual_start_date, r.assigned_start_date) <= v_today then
    return jsonb_build_object('code', '70', 'start', v_start);
  end if;
  return jsonb_build_object('code', '85');
end $$;

-- (3) apply the targets of a student's units (all, or one); refused rows are skipped
create or replace function public.unit_status_auto_apply(p_student uuid, p_unit text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; t jsonb; v_changed integer := 0; v_skipped integer := 0; v_prev text := current_setting('unit_status.source', true);
begin
  if current_setting('unit_status.running', true) = 'on' then return jsonb_build_object('changed', 0, 'skipped', 0); end if; -- no re-entry
  perform set_config('unit_status.running', 'on', true);
  perform set_config('unit_status.source', 'auto', true);
  for r in select x.student_id, x.unit_id, x.intake_id, x.outcome_code from public.lms_unit_students x
            where x.student_id = p_student and (p_unit is null or x.unit_id = p_unit) and not x.outcome_manual
              and coalesce(x.outcome_code, '') in ('', '70', '85') loop
    t := public.unit_status_target(r.student_id, r.unit_id, r.intake_id);
    continue when t is null or (t->>'code') is not distinct from r.outcome_code;
    begin
      update public.lms_unit_students x set outcome_code = t->>'code',
          actual_start_date = case when t ? 'start' and t->>'start' is not null then coalesce(x.actual_start_date, (t->>'start')::date) else x.actual_start_date end,
          actual_end_date = case when t->>'code' = '40' then (t->>'end')::date when t->>'code' in ('70', '85', '0') then null else x.actual_end_date end,
          outcome_recorded_at = now()
       where x.student_id = r.student_id and x.unit_id = r.unit_id and x.intake_id = r.intake_id;
      v_changed := v_changed + 1;
    exception when others then
      v_skipped := v_skipped + 1; -- an AVETMISS check refused it (e.g. no delivery location): left as it was, shown on the AVETMISS units report
    end;
  end loop;
  perform set_config('unit_status.source', coalesce(v_prev, ''), true);
  perform set_config('unit_status.running', 'off', true);
  return jsonb_build_object('changed', v_changed, 'skipped', v_skipped);
end $$;
revoke all on function public.unit_status_target(uuid, text, uuid), public.unit_status_auto_apply(uuid, text) from public, anon, authenticated;

-- when a class is marked delivered (or undone)
create or replace function public.unit_status_on_delivery() returns trigger
language plpgsql security definer set search_path = public as $$
declare s public.class_sessions; st record;
begin
  select * into s from public.class_sessions where id = new.session_id;
  for st in select distinct e.student_id from public.batch_allocations a join public.intake_enrolments e on e.id = a.enrolment_id
            where a.batch_id = s.unit_batch_id and a.allocation_status in ('active', 'suspended', 'completed', 'released') loop
    perform public.unit_status_auto_apply(st.student_id, s.unit_id);
  end loop;
  return new;
end $$;
drop trigger if exists zz_unit_status_on_delivery on public.class_session_delivery;
create trigger zz_unit_status_on_delivery after insert or update on public.class_session_delivery for each row execute function public.unit_status_on_delivery();

-- when an enrolment's status changes
create or replace function public.unit_status_on_enrolment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then perform public.unit_status_auto_apply(new.student_id, null); end if;
  return new;
end $$;
drop trigger if exists zz_unit_status_on_enrolment on public.intake_enrolments;
create trigger zz_unit_status_on_enrolment after update of status on public.intake_enrolments for each row execute function public.unit_status_on_enrolment();

-- nightly: date-only changes (a unit whose start date has passed)
create or replace function public.unit_status_auto_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare st record; v jsonb; v_changed integer := 0; v_skipped integer := 0;
begin
  for st in select distinct x.student_id from public.lms_unit_students x where not x.outcome_manual and coalesce(x.outcome_code, '') in ('', '70', '85') loop
    v := public.unit_status_auto_apply(st.student_id, null);
    v_changed := v_changed + (v->>'changed')::int; v_skipped := v_skipped + (v->>'skipped')::int;
  end loop;
  return jsonb_build_object('changed', v_changed, 'skipped', v_skipped);
end $$;
revoke all on function public.unit_status_auto_run() from public, anon, authenticated;
do $cron$ begin
  if exists (select 1 from cron.job where jobname = 'unit-status-auto') then perform cron.unschedule('unit-status-auto'); end if;
  -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): nightly catch-up after Melbourne midnight; fixed, no configurable value.
  perform cron.schedule('unit-status-auto', '17 14 * * *', 'select public.unit_status_auto_run()');
end $cron$;

create function pg_temp.ua_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- (1) a status chosen by hand is Manual
 -- rule-policy: technical unit-status-auto 2026-12-02 owner (UNIT-STATUS-AUTO): a hand-set status is Manual; fixed, no configurable value.
 d := pg_get_functiondef('public.avetmiss_unit_results_save(jsonb)'::regprocedure);
 d := pg_temp.ua_patch('avetmiss_unit_results_save', d, E'   outcome_code = case when r ? ''outcome'' then nullif(r->>''outcome'', '''') else l.outcome_code end,\n',
   E'   outcome_code = case when r ? ''outcome'' then nullif(r->>''outcome'', '''') else l.outcome_code end,\n   outcome_manual = case when r ? ''outcome'' then true else l.outcome_manual end,\n');
 d := pg_temp.ua_patch('avetmiss_unit_results_save', d, E' for r in select * from jsonb_array_elements(p_rows) loop\n',
   E' perform set_config(''unit_status.source'', ''manual'', true);\n for r in select * from jsonb_array_elements(p_rows) loop\n');
 execute d;

 -- (5) the Status column knows Auto / Manual
 d := pg_get_functiondef('public.enrolment_unit_status(uuid)'::regprocedure);
 d := pg_temp.ua_patch('enrolment_unit_status', d, '''intakeId'', (select r.intake_id from public.lms_unit_students r',
   '''manual'', coalesce((select r.outcome_manual from public.lms_unit_students r where r.student_id = e.student_id and r.unit_id = cu.id order by r.allocated_at desc nulls last limit 1), false),
      ''intakeId'', (select r.intake_id from public.lms_unit_students r');
 execute d;
end $patch$;

-- (1) Back to automatic
create or replace function public.unit_status_back_to_auto(p_intake uuid, p_unit text, p_student uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.lms_unit_students; o uuid; v text; a jsonb;
begin
  if not (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false)) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
  select * into r from public.lms_unit_students where intake_id = p_intake and unit_id = p_unit and student_id = p_student for update;
  if r.student_id is null then raise exception 'Unit row not found.' using errcode = 'P0002'; end if;
  perform set_config('unit_status.source', 'back_to_auto', true);
  update public.lms_unit_students set outcome_manual = false, outcome_code = null, actual_end_date = null, outcome_recorded_at = now()
   where intake_id = p_intake and unit_id = p_unit and student_id = p_student;
  -- the assessment result, if there is one, decides first (as at sign-off / office use), then the automatic rules
  select x.id into o from public.asm_unit_outcomes x where x.student_id = p_student and x.unit_id = p_unit order by x.signed_at desc nulls last limit 1;
  if o is not null then v := public.asm_outcome_apply(o, true); end if;
  a := public.unit_status_auto_apply(p_student, p_unit);
  return jsonb_build_object('result', v, 'auto', a, 'status', (select outcome_code from public.lms_unit_students where intake_id = p_intake and unit_id = p_unit and student_id = p_student));
end $$;
revoke all on function public.unit_status_back_to_auto(uuid, text, uuid) from public, anon;
grant execute on function public.unit_status_back_to_auto(uuid, text, uuid) to authenticated;

commit;
