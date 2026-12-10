-- ENROL-PICK-BATCH (owner, 2026-12-05: "at the time of batch selection give the admin the choice, showing the batch name, its date calendar
-- with 3 upcoming units and its weekly schedule; show all active batches with their 3 upcoming units and times; allow the admin to deactivate
-- a batch if no student is in it, so show all batches with an Active / Disabled drop-down and the student count; a student can be enrolled
-- in only one Regular batch at a time, same with the PreReq batch").
--  * intake_enrol_batches(p_group): every Regular and PreReq batch of the intake side (the first one and its parallel batches), active and
--    disabled, each with its dates, seats (Allowed / Filled = students in it), its next 3 units (code, name, dates) and its weekly schedule
--    (batch_week_get). Staff read.
--  * intake_enrol_student gains p_regular_batch / p_prereq_batch: the batch the admin picked (one of that side's batches, active, with a
--    free seat; refused with the reason otherwise). Not given: unchanged (the first batch with a free seat, PARALLEL-BATCHES).
--    batch_with_seat prefers the picked PreReq batch (lms.join_prereq_batch) so cohort_add_member places the PreReq units there.
--  * Disabled = the existing batch on hold (batch_set_active: refused while students are in it).
--  * batch_students_one_per_kind: a deferred constraint trigger: one active Regular batch and one active PreReq batch per Qualification at a
--    time (whole-batch rows, unit_id null; a single unit placed in another intake's batch, next cycle or catch-up, is not counted) (checked at the end of the transaction, so a move that leaves one batch and joins another passes). Catch-up batches are not limited.
--    Rows already there are not re-checked (hosted had no Qualification in two Regular or two PreReq batches on 2026-12-05).
-- No AVETMISS data changes: batch choice and placement only.
begin;

create or replace function public.intake_enrol_batches(p_group uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.cohort_groups; v_today date := public.course_intake_today(); v_out jsonb := '{}'::jsonb; k text; src uuid;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 foreach k in array array['regular', 'prerequisite'] loop
  select id into src from public.intake_batches where group_id = g.id and cohort_type = k and archived_at is null order by start_date nulls last limit 1;
  v_out := v_out || jsonb_build_object(k, coalesce((select jsonb_agg(z.j order by z.first desc, z.created_at) from (
   select (b.id = src) as first, b.created_at, jsonb_build_object(
     'id', b.id, 'code', b.code, 'name', coalesce(nullif(btrim(b.name), ''), b.code), 'type', b.cohort_type, 'parallel', b.parallel_of is not null,
     'active', coalesce(b.is_active, true), 'start', b.start_date, 'end', b.end_date,
     'room', (select concat_ws(' · ', r.name, lo.name) from public.classrooms r left join public.locations lo on lo.id = r.location_id where r.id = b.room_id),
     'filled', public.batch_filled(b.id), 'allowed', public.batch_allowed(b.id),
     -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the batch's next 3 different units, each at its next run (its own, else its source's); no configurable value.
     'upcoming', coalesce((select jsonb_agg(jsonb_build_object('code', cu.code, 'name', cu.name, 'start', u.start_date, 'end', u.end_date, 'cycle', u.cycle) order by u.start_date, u.sort)
        from (select * from (select distinct on (x.unit_id) x.* from public.intake_batch_units x
               where x.batch_id = case when exists (select 1 from public.intake_batch_units y where y.batch_id = b.id) then b.id else coalesce(b.parallel_of, b.id) end
                 and x.status <> 'cancelled' and x.end_date >= v_today order by x.unit_id, x.start_date) d order by d.start_date, d.sort limit 3) u
        left join public.cms_course_units cu on cu.id = u.unit_id), '[]'::jsonb),
     'week', coalesce(public.batch_week_get(b.id)->'sessions', '[]'::jsonb)) as j
   from public.intake_batches b
   where b.archived_at is null and b.cohort_type = k and src is not null and (b.id = src or b.parallel_of = src)) z), '[]'::jsonb));
 end loop;
 return v_out || jsonb_build_object('groupId', g.id, 'calendar', g.calendar, 'courseId', g.course_id);
end $$;
revoke all on function public.intake_enrol_batches(uuid) from public, anon;
grant execute on function public.intake_enrol_batches(uuid) to authenticated;

-- the PreReq batch the admin picked comes first (cohort_add_member asks batch_with_seat for the intake's PreReq batch)
create or replace function public.batch_with_seat(p_source uuid) returns uuid
language sql stable security definer set search_path = public as $$
 select x.id from public.intake_batches x
 where (x.id = p_source or x.parallel_of = p_source) and x.archived_at is null and coalesce(x.is_active, true)
   and (public.batch_allowed(x.id) is null or public.batch_filled(x.id) < public.batch_allowed(x.id))
 -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the PreReq batch picked in Enrol in batch first; no configurable value.
 order by (x.id::text = coalesce(nullif(current_setting('lms.join_prereq_batch', true), ''), '-')) desc, (x.id = p_source) desc, x.created_at limit 1;
$$;
revoke all on function public.batch_with_seat(uuid) from public, anon, authenticated;

-- intake_enrol_student with the picked batches (body kept; anchors checked once)
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.intake_enrol_student(uuid, uuid, date, date, text)'::regprocedure);
 a := 'p_study_reason text DEFAULT NULL::text)';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student header anchor: %', n; end if;
 d := replace(d, a, 'p_study_reason text DEFAULT NULL::text, p_regular_batch uuid DEFAULT NULL::uuid, p_prereq_batch uuid DEFAULT NULL::uuid)');
 a := '  v_seat := public.batch_with_seat(r.id);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student seat anchor: %', n; end if;
 -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the Regular batch picked by the admin: of this intake, active, with a free seat; no configurable value.
 d := replace(d, a, $r$  if p_regular_batch is not null then
   select x.id into v_seat from public.intake_batches x where x.id = p_regular_batch and (x.id = r.id or x.parallel_of = r.id) and x.archived_at is null;
   if v_seat is null then raise exception 'The chosen Regular batch is not a Regular batch of this intake.' using errcode = '22023'; end if;
   if not coalesce((select x.is_active from public.intake_batches x where x.id = v_seat), true) then
    raise exception 'The chosen Regular batch is disabled: set it Active first, or pick another batch.' using errcode = '22023';
   end if;
   if public.batch_allowed(v_seat) is not null and public.batch_filled(v_seat) >= public.batch_allowed(v_seat) then
    raise exception 'The chosen Regular batch is full (% of % seats taken): pick another batch or give it more seats.', public.batch_filled(v_seat), public.batch_allowed(v_seat) using errcode = '23514';
   end if;
  else
   v_seat := public.batch_with_seat(r.id);
  end if;$r$);
 a := ' perform set_config(''lms.join_regular_from'', coalesce(p_regular_from::text, ''''), true);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student join anchor: %', n; end if;
 -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): the PreReq batch picked by the admin: of this intake, active, with a free seat; no configurable value.
 d := replace(d, a, $r$ if p_prereq_batch is not null then
  if not exists (select 1 from public.intake_batches x join public.intake_batches s on s.group_id = g.id and s.cohort_type = 'prerequisite' and s.archived_at is null
                  where x.id = p_prereq_batch and (x.id = s.id or x.parallel_of = s.id) and x.archived_at is null) then
   raise exception 'The chosen PreReq batch is not a PreReq batch of this intake.' using errcode = '22023';
  end if;
  if not coalesce((select x.is_active from public.intake_batches x where x.id = p_prereq_batch), true) then
   raise exception 'The chosen PreReq batch is disabled: set it Active first, or pick another batch.' using errcode = '22023';
  end if;
  if public.batch_allowed(p_prereq_batch) is not null and public.batch_filled(p_prereq_batch) >= public.batch_allowed(p_prereq_batch) then
   raise exception 'The chosen PreReq batch is full (% of % seats taken): pick another batch or give it more seats.', public.batch_filled(p_prereq_batch), public.batch_allowed(p_prereq_batch) using errcode = '23514';
  end if;
 end if;
 perform set_config('lms.join_prereq_batch', coalesce(p_prereq_batch::text, ''), true);
$r$ || a);
 a := ' perform set_config(''lms.join_prereq_from'', '''', true);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'intake_enrol_student clear anchor: %', n; end if;
 d := replace(d, a, a || E'\n perform set_config(''lms.join_prereq_batch'', '''', true);');
 execute d;
end $p$;
drop function public.intake_enrol_student(uuid, uuid, date, date, text);
revoke all on function public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid) from public, anon;
grant execute on function public.intake_enrol_student(uuid, uuid, date, date, text, uuid, uuid) to authenticated;

-- cohort_add_member: a new home Regular batch closes the student's other whole Regular batch rows (e.g. the intake's default batch the
-- Qualification was put in when it was made), and joining a PreReq batch closes the other whole PreReq batch rows: a move, as v_old already was.
do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.cohort_add_member(uuid, uuid, text, text, text)'::regprocedure);
 a := '  update public.intake_enrolments set home_cohort_id = p_cohort where id = p_enrolment;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member home anchor: %', n; end if;
 -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): one Regular batch at a time: the other whole Regular batch rows are closed as a move; no configurable value.
 d := replace(d, a, $r$  if c.cohort_type = 'regular' then
   update public.batch_students s set archived_at = now(), archive_reason = 'Moved to another home cohort', left_on = current_date
    from public.intake_batches b where b.id = s.batch_id and b.cohort_type = 'regular' and s.enrolment_id = p_enrolment and s.batch_id <> p_cohort
     and s.unit_id is null and s.archived_at is null;
  end if;
$r$ || a);
 a := '   insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, v_prereq, null, ''add_on'', current_date);';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member prereq anchor: %', n; end if;
 -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): one PreReq batch at a time: the other whole PreReq batch rows are closed as a move; no configurable value.
 d := replace(d, a, $r$   update public.batch_students s set archived_at = now(), archive_reason = 'Moved to another PreReq batch', left_on = current_date
    from public.intake_batches b where b.id = s.batch_id and b.cohort_type = 'prerequisite' and s.enrolment_id = p_enrolment and s.batch_id <> v_prereq
     and s.unit_id is null and s.archived_at is null;
$r$ || a);
 execute d;
end $p$;

-- one Regular and one PreReq batch at a time
create or replace function public.batch_students_one_per_kind() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_kind text; v_other text;
begin
 -- a whole-batch membership only (no unit): a single unit placed in another intake's batch (next cycle, catch-up) is not a second batch
 if new.archived_at is not null or new.left_on is not null or new.unit_id is not null then return null; end if;
 select cohort_type into v_kind from public.intake_batches where id = new.batch_id;
 -- rule-policy: technical enrol-pick-batch 2026-12-05 owner (ENROL-PICK-BATCH): one Regular batch and one PreReq batch per Qualification at a time; catch-up not limited; no configurable value.
 if v_kind not in ('regular', 'prerequisite') then return null; end if;
 if not exists (select 1 from public.batch_students s where s.id = new.id and s.archived_at is null and s.left_on is null) then return null; end if;
 select coalesce(b.name, b.code) into v_other from public.batch_students s join public.intake_batches b on b.id = s.batch_id
  where s.enrolment_id = new.enrolment_id and s.batch_id <> new.batch_id and s.unit_id is null and s.archived_at is null and s.left_on is null and b.cohort_type = v_kind limit 1;
 if v_other is not null then
  raise exception 'This student is already in the % batch "%": a student is in one % batch at a time. Move them out of it first.',
   case when v_kind = 'regular' then 'Regular' else 'PreReq' end, v_other, case when v_kind = 'regular' then 'Regular' else 'PreReq' end using errcode = '23505';
 end if;
 return null;
end $$;
revoke all on function public.batch_students_one_per_kind() from public, anon, authenticated;
drop trigger if exists batch_students_one_per_kind on public.batch_students;
create constraint trigger batch_students_one_per_kind after insert or update of batch_id, archived_at, left_on on public.batch_students
 deferrable initially deferred for each row execute function public.batch_students_one_per_kind();

commit;
