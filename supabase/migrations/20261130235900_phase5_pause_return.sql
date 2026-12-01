-- LMS-RESTRUCTURE PHASE 5 (owner build prompt 7.5; owner 2026-11-30 "go ahead with phase 5"): pause and return, add-on batches, the cohort Exceptions tab.
-- Built on the cohort containers (20261130235500): at return a missed unit can go into the student's own cohort's Catch-up batch (its own dates and
-- weekly classes, cohort_group_unit_add), join any batch already running that unit, or be arranged later.
-- (1) enrolment_pauses: one row per suspension or deferral (start, expected return, actual return, reason, evidence), written from the
--     Qualification status history, so every existing way of suspending / deferring (Enrolments, Qualifications) records it. Unit results are
--     not changed (no "paused" unit status: student_units feeds AVETMISS); screens show an in-progress unit as Paused while the enrolment is paused.
-- (2) enrolment_catch_ups: the catch-up plan made at return (join a batch running the missed unit, or arrange later). "On catch-up" holds while a
--     planned unit is not competent or recognised, and clears by itself when it is.
-- (3) enrolment_return_plan(enrolment, return date): the wizard's gap check (units missed fully / partly with missed sessions, the next unit of the
--     home cohort) and catch-up suggestions per missed unit (batches running that unit from the return date, seats left, clashes with the home cohort).
-- (4) enrolment_return_complete(...): one transaction: back to In progress on the return date, the pause closed, catch-up places made (an existing
--     batch, a new unit in the home cohort's Catch-up batch, or a
--     scheduling problem opened to arrange later), home cohort places from the rejoin unit on, expected completion recalculated, audit row.
-- (5) Add-on cohorts (prerequisite, catch-up) close by themselves when every placed student has finished their unit.
-- (6) cohort_exceptions(cohort): exempt units (CT / RPL), our students in add-on batches, guests joining one unit here, students needing attention.
-- (7) enrolments_workspace / enrolment_workspace_extra: pause and catch-up fields.

create table public.enrolment_pauses (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
  kind text not null check (kind in ('suspension', 'deferral')),
  start_date date not null,
  expected_return date,
  actual_return date,
  ended_as text check (ended_as is null or ended_as in ('returned', 'withdrawn', 'completed', 'changed')),
  reason text check (reason is null or char_length(reason) <= 200),
  note text check (note is null or char_length(note) <= 2000),
  evidence_document_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (actual_return is null or actual_return >= start_date),
  check ((ended_as is null) = (actual_return is null))
);
create unique index enrolment_pauses_one_open on public.enrolment_pauses(enrolment_id) where actual_return is null;
alter table public.enrolment_pauses enable row level security;
create policy enrolment_pauses_read on public.enrolment_pauses for select to authenticated using (public.batch_admin());
revoke all on public.enrolment_pauses from anon;
grant select on public.enrolment_pauses to authenticated;

create table public.enrolment_catch_ups (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id) on delete cascade,
  pause_id uuid references public.enrolment_pauses(id) on delete set null,
  unit_id text not null,
  plan text not null check (plan in ('join_batch', 'cohort_catch_up', 'arrange_later')),
  batch_id uuid references public.intake_batch_units(id) on delete set null,
  missed_sessions integer not null default 0 check (missed_sessions >= 0),
  missed_fully boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index enrolment_catch_ups_enrolment on public.enrolment_catch_ups(enrolment_id);
alter table public.enrolment_catch_ups enable row level security;
create policy enrolment_catch_ups_read on public.enrolment_catch_ups for select to authenticated using (public.batch_admin());
revoke all on public.enrolment_catch_ups from anon;
grant select on public.enrolment_catch_ups to authenticated;

-- (1) pauses follow the status history
create function public.enrolment_pauses_from_history() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_paused boolean := new.to_status in ('suspended', 'deferred'); v_eff date := coalesce(new.effective_on, public.course_intake_today());
begin
 if new.from_status is not distinct from new.to_status then return null; end if;
 update public.enrolment_pauses set actual_return = greatest(v_eff, start_date),
   ended_as = case when new.to_status = 'active' then 'returned' when new.to_status in ('withdrawn', 'completed') then new.to_status else 'changed' end
  where enrolment_id = new.enrolment_id and actual_return is null;
 if v_paused then
  insert into public.enrolment_pauses(enrolment_id, kind, start_date, expected_return, reason, note, evidence_document_id, created_by)
  select new.enrolment_id, case new.to_status when 'suspended' then 'suspension' else 'deferral' end, v_eff,
    case when e.resume_date >= v_eff then e.resume_date end, left(new.reason, 200), left(new.note, 2000), new.evidence_document_id, new.changed_by
  from public.intake_enrolments e where e.id = new.enrolment_id;
 end if;
 return null;
end $$;
create trigger enrolment_pauses_from_history after insert on public.intake_enrolment_status_history
  for each row execute function public.enrolment_pauses_from_history();

-- backfill: the enrolments on a pause today get their open pause row (start = the history row that paused them, else today)
insert into public.enrolment_pauses(enrolment_id, kind, start_date, expected_return, reason, note)
select e.id, case e.status when 'suspended' then 'suspension' else 'deferral' end, coalesce(h.effective_on, public.course_intake_today()),
  case when e.resume_date >= coalesce(h.effective_on, public.course_intake_today()) then e.resume_date end, left(e.status_reason, 200), left(e.status_note, 2000)
from public.intake_enrolments e
left join lateral (select x.effective_on from public.intake_enrolment_status_history x where x.enrolment_id = e.id and x.to_status = e.status
  order by x.effective_on desc, x.changed_at desc limit 1) h on true
where e.status in ('suspended', 'deferred') and e.archived_at is null;

create function public.enrolment_open_pause(p_enrolment uuid) returns public.enrolment_pauses
language sql stable security definer set search_path = public as $$
 select * from public.enrolment_pauses where enrolment_id = p_enrolment and actual_return is null limit 1;
$$;
revoke all on function public.enrolment_open_pause(uuid) from public, anon;

-- (2) on catch-up while a planned unit is not finished
create function public.enrolment_on_catch_up(p_enrolment uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.enrolment_catch_ups c where c.enrolment_id = p_enrolment
   and not exists (select 1 from public.student_units su where su.enrolment_id = c.enrolment_id and su.unit_id = c.unit_id and su.internal_status in ('completed', 'recognised')));
$$;
revoke all on function public.enrolment_on_catch_up(uuid) from public, anon;
grant execute on function public.enrolment_on_catch_up(uuid) to authenticated;

-- the batch a student sits (or sat) a unit in: latest live allocation, else their home cohort's batch for that unit
create function public.enrolment_unit_batch(p_enrolment uuid, p_unit text, p_since date) returns uuid
language sql stable security definer set search_path = public as $$
 select coalesce(
  (select a.batch_id from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = p_unit
     and (a.allocation_status in ('active', 'suspended', 'completed') or (a.allocation_status in ('released', 'cancelled') and a.released_at::date >= p_since))
   order by a.allocation_status in ('active', 'suspended') desc, a.allocated_at desc limit 1),
  (select b.id from public.intake_batch_units b join public.intake_enrolments e on e.home_cohort_id = b.batch_id
   where e.id = p_enrolment and b.unit_id = p_unit and b.status <> 'cancelled' order by b.start_date limit 1));
$$;
revoke all on function public.enrolment_unit_batch(uuid, text, date) from public, anon;

-- (3) the wizard's gap check and suggestions
create function public.enrolment_return_plan(p_enrolment uuid, p_return date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; p public.enrolment_pauses; v_from date; v_units jsonb; v_next jsonb; v_rejoin jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can plan a return.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if e.status not in ('suspended', 'deferred') then raise exception 'Only a suspended or deferred enrolment can return.' using errcode = '22023'; end if;
 if p_return is null then raise exception 'Set the return date.' using errcode = '22023'; end if;
 p := public.enrolment_open_pause(p_enrolment);
 v_from := coalesce(p.start_date, p_return);
 if p_return < v_from then raise exception 'The return date is before the pause started (%).', to_char(v_from, 'DD Mon YYYY') using errcode = '22023'; end if;
 with u as (
  select cu.id unit_id, cu.code, cu.name, coalesce(cu.sort, 9999) sort, public.enrolment_unit_batch(e.id, cu.id, v_from) batch_id,
    (select su.internal_status from public.student_units su where su.enrolment_id = e.id and su.unit_id = cu.id) status
  from public.cms_course_units cu where cu.course_id = e.course_id and cu.archived_at is null
 ), g as (
  select u.*, b.start_date, b.end_date, (select coalesce(h.name, h.code) from public.intake_batches h where h.id = b.batch_id) cohort,
    (select count(*) from public.class_sessions s where s.unit_batch_id = u.batch_id and s.status <> 'cancelled') total,
    (select count(*) from public.class_sessions s where s.unit_batch_id = u.batch_id and s.status <> 'cancelled' and s.session_date >= v_from and s.session_date < p_return) missed
  from u left join public.intake_batch_units b on b.id = u.batch_id
  where coalesce(u.status, '') not in ('completed', 'recognised')
 )
 select coalesce(jsonb_agg(jsonb_build_object('unitId', g.unit_id, 'code', g.code, 'name', g.name, 'status', coalesce(g.status, 'not_scheduled'),
   'batchId', g.batch_id, 'cohort', g.cohort, 'start', g.start_date, 'end', g.end_date, 'sessions', g.total, 'missed', g.missed,
   'gap', case when g.missed > 0 and g.missed = g.total then 'full' when g.missed > 0 then 'part' else 'none' end,
   'options', case when g.missed > 0 then coalesce((select jsonb_agg(o.j order by o.start_date) from (
      select ob.start_date, jsonb_build_object('batchId', ob.id, 'cohortId', ob.batch_id, 'cohort', coalesce(oc.name, oc.code, ob.name), 'cohortType', oc.cohort_type,
        'start', ob.start_date, 'end', ob.end_date, 'slot', (select t.name from public.timetable_slots t where t.id = oc.slot_id),
        'seatsLeft', coalesce(ob.capacity, oc.capacity) - (select count(*) from public.batch_allocations a where a.batch_id = ob.id and a.allocation_status in ('active', 'suspended')),
        'clashes', (select count(*) from public.class_sessions os join public.class_sessions hs on hs.session_date = os.session_date and hs.start_time < os.end_time and os.start_time < hs.end_time
                      and hs.status <> 'cancelled' and hs.unit_batch_id in (select hb.id from public.intake_batch_units hb where hb.batch_id = e.home_cohort_id and hb.id <> ob.id)
                    where os.unit_batch_id = ob.id and os.status <> 'cancelled' and os.session_date >= p_return)) j
      from public.intake_batch_units ob left join public.intake_batches oc on oc.id = ob.batch_id
      where ob.unit_id = g.unit_id and ob.id is distinct from g.batch_id and ob.status in ('planned', 'open') and ob.end_date >= p_return
      order by ob.start_date limit 6) o), '[]'::jsonb) else '[]'::jsonb end) order by g.sort, g.code), '[]'::jsonb)
 into v_units from g;
 select jsonb_build_object('batchId', b.id, 'unitId', b.unit_id, 'code', cu.code, 'name', cu.name, 'start', b.start_date) into v_next
 from public.intake_batch_units b left join public.cms_course_units cu on cu.id = b.unit_id
 where b.batch_id = e.home_cohort_id and b.status <> 'cancelled' and b.start_date >= p_return
   and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
 order by b.start_date limit 1;
 select coalesce(jsonb_agg(jsonb_build_object('batchId', b.id, 'code', cu.code, 'name', cu.name, 'start', b.start_date, 'end', b.end_date) order by b.start_date), '[]'::jsonb) into v_rejoin
 from public.intake_batch_units b left join public.cms_course_units cu on cu.id = b.unit_id
 where b.batch_id = e.home_cohort_id and b.status <> 'cancelled' and b.end_date >= p_return;
 return jsonb_build_object('enrolmentId', e.id, 'status', e.status, 'returnDate', p_return,
   'pause', case when p.id is null then null else jsonb_build_object('kind', p.kind, 'start', p.start_date, 'expectedReturn', p.expected_return, 'reason', p.reason) end,
   'homeCohortId', e.home_cohort_id, 'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id),
   'catchUpCohort', (select jsonb_build_object('groupId', k.group_id, 'batchId', k.id, 'name', coalesce(k.name, k.code)) from public.intake_batches h
      join public.intake_batches k on k.group_id = h.group_id and k.cohort_type = 'catch_up' and k.archived_at is null where h.id = e.home_cohort_id and h.group_id is not null),
   'units', v_units, 'nextUnit', v_next, 'rejoinOptions', v_rejoin, 'expectedEnd', coalesce(e.expected_end_date, e.course_end_date));
end $$;
revoke all on function public.enrolment_return_plan(uuid, date) from public, anon;
grant execute on function public.enrolment_return_plan(uuid, date) to authenticated;

-- (4) do the return
create function public.enrolment_return_complete(p_enrolment uuid, p_return date, p_plan jsonb, p_rejoin uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.intake_enrolments; p public.enrolment_pauses; x jsonb; v_unit text; v_batch uuid; v_cohort uuid; v_missed integer; v_full boolean; v_group uuid; v_k public.intake_batches;
  rj public.intake_batch_units; ub record; v_alloc public.batch_allocations; v_joined integer := 0; v_later integer := 0; v_rejoined integer := 0; v_end date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can complete a return.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment for update;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 if e.status not in ('suspended', 'deferred') then raise exception 'Only a suspended or deferred enrolment can return.' using errcode = '22023'; end if;
 p := public.enrolment_open_pause(p_enrolment);
 if p_return is null or p_return < coalesce(p.start_date, p_return) then raise exception 'Set a return date on or after the pause started.' using errcode = '22023'; end if;
 if p_rejoin is not null then
  select * into rj from public.intake_batch_units where id = p_rejoin;
  if rj.id is null or rj.batch_id is distinct from e.home_cohort_id then raise exception 'Pick the rejoin unit from the student''s home cohort.' using errcode = '22023'; end if;
 end if;
 perform public.qualification_set_status(p_enrolment, 'active', null, coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Returned'), p_return, null, null);
 perform set_config('rto.carry_over_planning', 'on', true);
 for x in select value from jsonb_array_elements(coalesce(p_plan, '[]'::jsonb)) loop
  v_unit := x->>'unitId'; v_missed := coalesce((x->>'missed')::integer, 0); v_full := coalesce((x->>'full')::boolean, false);
  if v_unit is null or not exists (select 1 from public.cms_course_units where id = v_unit and course_id = e.course_id) then
   raise exception 'A catch-up unit is not a unit of this course.' using errcode = '22023';
  end if;
  if x->>'action' = 'join' then
   v_batch := (x->>'batchId')::uuid;
   select batch_id into v_cohort from public.intake_batch_units where id = v_batch and unit_id = v_unit;
   if not found then raise exception 'The catch-up batch does not run unit %.', v_unit using errcode = '22023'; end if;
   if v_cohort is not null and v_cohort is distinct from e.home_cohort_id and (select course_id from public.intake_batches where id = v_cohort) is not distinct from e.course_id then
    perform public.cohort_add_member(v_cohort, p_enrolment, 'add_on', v_unit, 'Catch-up after return');
    if not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = v_batch and a.allocation_status = 'active') then
     perform public.batch_move_student(p_enrolment, v_batch, 'Catch-up after return', false);
    end if;
   elsif not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = v_batch and a.allocation_status = 'active') then
    perform public.batch_move_student(p_enrolment, v_batch, 'Catch-up after return', false);
   end if;
   insert into public.enrolment_catch_ups(enrolment_id, pause_id, unit_id, plan, batch_id, missed_sessions, missed_fully) values (p_enrolment, p.id, v_unit, 'join_batch', v_batch, v_missed, v_full);
   v_joined := v_joined + 1;
  elsif x->>'action' = 'catchup' then
   -- the unit into the home cohort's Catch-up batch (its own dates and weekly classes), then the student into it
   select h.group_id into v_group from public.intake_batches h where h.id = e.home_cohort_id;
   if v_group is null then raise exception 'The student''s home cohort has no Catch-up batch: join a batch running the unit, or arrange it later.' using errcode = '22023'; end if;
   select * into v_k from public.intake_batches where group_id = v_group and cohort_type = 'catch_up' and archived_at is null;
   select u.id into v_batch from public.intake_batch_units u where u.batch_id = v_k.id and u.unit_id = v_unit and u.status <> 'cancelled';
   if v_batch is null then
    v_batch := (public.cohort_group_unit_add(v_group, 'catch_up', v_unit, (x->>'start')::date, (x->>'end')::date, x->'week')->>'unitBatchId')::uuid;
   end if;
   perform public.cohort_add_member(v_k.id, p_enrolment, 'add_on', v_unit, 'Catch-up after return');
   if not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = v_batch and a.allocation_status = 'active') then
    perform public.batch_move_student(p_enrolment, v_batch, 'Catch-up after return', false);
   end if;
   insert into public.enrolment_catch_ups(enrolment_id, pause_id, unit_id, plan, batch_id, missed_sessions, missed_fully) values (p_enrolment, p.id, v_unit, 'cohort_catch_up', v_batch, v_missed, v_full);
   v_joined := v_joined + 1;
  elsif x->>'action' = 'later' then
   insert into public.enrolment_catch_ups(enrolment_id, pause_id, unit_id, plan, missed_sessions, missed_fully) values (p_enrolment, p.id, v_unit, 'arrange_later', v_missed, v_full);
   insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail)
   values (p_enrolment, v_unit, 'no_catchup_batch', jsonb_build_object('unit', (select code from public.cms_course_units where id = v_unit), 'reason', 'Arrange catch-up after return', 'missed', v_missed));
   v_later := v_later + 1;
  elsif coalesce(x->>'action', '') <> 'none' then
   raise exception 'A catch-up choice must be join, catchup, later or none.' using errcode = '22023';
  end if;
 end loop;
 if rj.id is not null then
  for ub in select b.id from public.intake_batch_units b where b.batch_id = e.home_cohort_id and b.status in ('planned', 'open') and b.start_date >= rj.start_date
    and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id) order by b.start_date loop
   select * into v_alloc from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = ub.id and a.allocation_status in ('active', 'suspended') limit 1;
   if v_alloc.id is null then
    perform public.batch_move_student(p_enrolment, ub.id, 'Rejoined home cohort after return', false); v_rejoined := v_rejoined + 1;
   elsif v_alloc.allocation_status = 'suspended' then
    update public.batch_allocations set allocation_status = 'active', allocation_reason = 'Rejoined home cohort after return' where id = v_alloc.id; v_rejoined := v_rejoined + 1;
   end if;
   v_alloc := null;
  end loop;
 end if;
 select max(b.end_date) into v_end from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
  where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended');
 -- a return only moves the expected completion later (catch-up places end after it), never earlier
 if v_end is not null and v_end > coalesce(e.expected_end_date, e.course_end_date, '-infinity'::date) then update public.intake_enrolments set expected_end_date = v_end where id = p_enrolment; else v_end := null; end if;
 perform public.lms_audit('enrolment_returned', 'enrolment', p_enrolment::text, p_note, jsonb_build_object('pause', to_jsonb(p)),
   jsonb_build_object('returnDate', p_return, 'catchUpJoined', v_joined, 'arrangeLater', v_later, 'rejoin', p_rejoin, 'rejoinPlaces', v_rejoined, 'expectedEnd', v_end));
 return jsonb_build_object('returned', true, 'catchUpJoined', v_joined, 'arrangeLater', v_later, 'rejoinPlaces', v_rejoined, 'expectedEnd', coalesce(v_end, e.expected_end_date));
end $$;
revoke all on function public.enrolment_return_complete(uuid, date, jsonb, uuid, text) from public, anon;
grant execute on function public.enrolment_return_complete(uuid, date, jsonb, uuid, text) to authenticated;

-- (5) add-on cohorts close when everyone placed has finished their unit
create function public.cohort_close_if_finished(p_cohort uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
 update public.intake_batches c set status = 'completed', updated_at = now()
 where c.id = p_cohort and c.cohort_type in ('prerequisite', 'catch_up') and c.status in ('planned', 'running')
   and exists (select 1 from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id where b.batch_id = c.id and a.allocation_status in ('active', 'suspended', 'completed'))
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
     where b.batch_id = c.id and a.allocation_status in ('active', 'suspended')
       and not exists (select 1 from public.student_units su where su.enrolment_id = a.enrolment_id and su.unit_id = a.unit_id and su.internal_status in ('completed', 'recognised')));
 if found then perform public.lms_audit('cohort_auto_closed', 'cohort', p_cohort::text, 'Every student in this add-on batch has finished their unit', null, null); end if;
end $$;
revoke all on function public.cohort_close_if_finished(uuid) from public, anon;

create function public.cohort_close_on_result() returns trigger
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
 if tg_table_name = 'student_units' then
  if new.internal_status not in ('completed', 'recognised') or new.internal_status is not distinct from old.internal_status then return null; end if;
  for v in select distinct b.batch_id from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
    where a.enrolment_id = new.enrolment_id and a.unit_id = new.unit_id and b.batch_id is not null loop
   perform public.cohort_close_if_finished(v);
  end loop;
 else
  if new.allocation_status is not distinct from old.allocation_status then return null; end if;
  select b.batch_id into v from public.intake_batch_units b where b.id = new.batch_id;
  if v is not null then perform public.cohort_close_if_finished(v); end if;
 end if;
 return null;
end $$;
create trigger cohort_close_on_unit_result after update of internal_status on public.student_units for each row execute function public.cohort_close_on_result();
create trigger cohort_close_on_allocation after update of allocation_status on public.batch_allocations for each row execute function public.cohort_close_on_result();

-- (6) the cohort Exceptions tab
create function public.cohort_exceptions(p_cohort uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.intake_batches;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open cohorts.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 return jsonb_build_object(
  'exempt', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'unit', cu.code, 'unitName', cu.name, 'outcome', su.outcome_code) order by s.full_name, cu.code)
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    join public.student_units su on su.enrolment_id = e.id and su.internal_status = 'recognised' join public.cms_course_units cu on cu.id = su.unit_id
    where e.home_cohort_id = c.id and e.archived_at is null), '[]'::jsonb),
  'ourAddOns', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'unit', cu.code, 'batchId', b.id,
      'cohort', coalesce(oc.name, oc.code, b.name), 'cohortType', oc.cohort_type, 'start', b.start_date, 'end', b.end_date,
      'slot', (select t.name from public.timetable_slots t where t.id = oc.slot_id), 'progress', coalesce(su.internal_status, 'scheduled'), 'placement', a.allocation_status) order by s.full_name, b.start_date)
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    join public.batch_allocations a on a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended', 'completed')
    join public.intake_batch_units b on b.id = a.batch_id and b.batch_id is distinct from c.id
    left join public.intake_batches oc on oc.id = b.batch_id left join public.cms_course_units cu on cu.id = a.unit_id
    left join public.student_units su on su.enrolment_id = e.id and su.unit_id = a.unit_id
    where e.home_cohort_id = c.id and e.archived_at is null), '[]'::jsonb),
  'guests', coalesce((select jsonb_agg(jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'role', m.role, 'unit', cu.code, 'joined', m.joined_on,
      'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id),
      'reason', (select a.allocation_reason from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
                 where a.enrolment_id = e.id and b.batch_id = c.id and a.unit_id = m.unit_id order by a.allocated_at desc limit 1)) order by s.full_name)
    from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id join public.enrollment_students s on s.id = e.student_id
    left join public.cms_course_units cu on cu.id = m.unit_id
    where m.batch_id = c.id and m.role in ('add_on', 'guest') and m.archived_at is null), '[]'::jsonb),
  'attention', coalesce((select jsonb_agg(t.j order by t.n) from (
    select s.full_name n, jsonb_build_object('enrolmentId', e.id, 'student', s.full_name, 'status', e.status,
      'tag', case when e.status in ('suspended', 'deferred') then public.qualification_label(e.status) when public.enrolment_on_catch_up(e.id) then 'On catch-up' else 'Scheduling problem' end,
      'canReturn', e.status in ('suspended', 'deferred'), 'expectedReturn', (public.enrolment_open_pause(e.id)).expected_return,
      'problems', (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open')) j
    from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id
    where e.home_cohort_id = c.id and e.archived_at is null
      and (e.status in ('suspended', 'deferred') or public.enrolment_on_catch_up(e.id)
           or exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'))) t), '[]'::jsonb));
end $$;
revoke all on function public.cohort_exceptions(uuid) from public, anon;
grant execute on function public.cohort_exceptions(uuid) to authenticated;

-- (7) Enrolments workspace: pause and catch-up
create or replace function public.enrolments_workspace() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
   'id', e.id, 'status', e.status, 'label', public.qualification_label(e.status), 'type', e.enrolment_type,
   'studentId', s.id, 'studentName', s.full_name, 'studentNumber', s.student_number, 'email', s.email, 'usi', nullif(btrim(s.details->>'usi_number'), ''),
   'courseId', e.course_id, 'courseCode', c.code, 'courseName', c.name,
   'homeCohortId', e.home_cohort_id, 'homeCohort', (select coalesce(h.name, h.code) from public.intake_batches h where h.id = e.home_cohort_id),
   'startDate', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date), 'expectedEnd', coalesce(e.expected_end_date, e.course_end_date),
   'agentId', a.assigned_agent_id, 'agentName', (select g.full_name from public.agents g where g.id = a.assigned_agent_id),
   'applicationId', e.application_id, 'applicationReference', a.reference,
   'openTasks', (select count(*) from public.qualification_tasks t where t.enrolment_id = e.id and t.status = 'open'),
   'problems', (select count(*) from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'),
   'unitsDone', (select count(*) from public.student_units su where su.enrolment_id = e.id and su.internal_status in ('completed', 'recognised')),
   'unitsTotal', (select count(*) from public.cms_course_units u where u.course_id = e.course_id and u.archived_at is null),
   'onCatchUp', public.enrolment_on_catch_up(e.id),
   'pause', (select jsonb_build_object('kind', p.kind, 'start', p.start_date, 'expectedReturn', p.expected_return) from public.enrolment_pauses p where p.enrolment_id = e.id and p.actual_return is null))
   order by s.full_name, e.id)
  from public.intake_enrolments e join public.enrollment_students s on s.id = e.student_id left join public.cms_courses c on c.id = e.course_id
  left join public.enrollment_applications a on a.id = e.application_id
  where e.archived_at is null), '[]'::jsonb);
end $$;

create or replace function public.enrolment_workspace_extra(p_enrolment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e public.intake_enrolments; v_paused boolean;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.' using errcode = '42501'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 v_paused := e.status in ('suspended', 'deferred');
 return jsonb_build_object(
  'units', coalesce((select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name,
     'status', case when v_paused and su.internal_status in ('in_progress', 'scheduled') then 'paused' else coalesce(su.internal_status, 'not_scheduled') end,
     'outcome', su.outcome_code, 'attempts', coalesce(su.attempts_used, 0), 'batchId', bb.id, 'batchStart', bb.start_date, 'batchEnd', bb.end_date, 'batchType', bb.batch_type,
     'cohort', bb.cohort,
     'catchUp', exists (select 1 from public.enrolment_catch_ups cu where cu.enrolment_id = e.id and cu.unit_id = u.id)
       and coalesce(su.internal_status, '') not in ('completed', 'recognised')) order by coalesce(u.sort, 9999), u.code)
   from public.cms_course_units u
   left join public.student_units su on su.enrolment_id = e.id and su.unit_id = u.id
   left join lateral (select b.id, b.start_date, b.end_date, b.batch_type, (select coalesce(h.name, h.code) from public.intake_batches h where h.id = b.batch_id) as cohort
     from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
     where a.enrolment_id = e.id and a.unit_id = u.id and a.allocation_status in ('active', 'suspended', 'completed') order by a.allocated_at desc limit 1) bb on true
   where u.course_id = e.course_id and u.archived_at is null), '[]'::jsonb),
  'cohorts', coalesce((select jsonb_agg(jsonb_build_object('cohortId', m.batch_id, 'name', coalesce(h.name, h.code), 'role', m.role, 'unit', (select code from public.cms_course_units where id = m.unit_id),
     'joined', m.joined_on, 'left', m.left_on, 'current', m.archived_at is null) order by m.archived_at is null desc, m.joined_on desc)
   from public.batch_students m join public.intake_batches h on h.id = m.batch_id where m.enrolment_id = e.id), '[]'::jsonb),
  'homeCohortId', e.home_cohort_id,
  'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'unit', x.detail->>'unit', 'createdAt', x.created_at) order by x.created_at)
   from public.scheduling_exceptions x where x.enrolment_id = e.id and x.status = 'open'), '[]'::jsonb),
  'pauses', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'start', p.start_date, 'expectedReturn', p.expected_return, 'actualReturn', p.actual_return,
     'endedAs', p.ended_as, 'reason', p.reason) order by p.start_date desc) from public.enrolment_pauses p where p.enrolment_id = e.id), '[]'::jsonb),
  'onCatchUp', public.enrolment_on_catch_up(e.id));
end $$;
