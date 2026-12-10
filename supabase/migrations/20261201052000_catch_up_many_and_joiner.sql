-- CATCH-UP-MANY + MID-JOINER (owner, 2026-12-01: "allow me to create catch-up batches as many as I want in an intake; where no prerequisite is
-- allowed hide it so no one gets confused; a student joining a rolling intake in the middle first finishes the prerequisite units in the
-- Prerequisite batch, then comes into the Regular batch and finishes it there; once it finishes, the missing units are taken in the next cycle;
-- show a proper progress bar").
-- (1) An intake keeps one Regular and one Prerequisite batch, and any number of Catch-up batches (the unique index now leaves Catch-up out).
--     catch_up_batch_create(group, name): a new Catch-up batch in the intake.
--     catch_up_batch_unit_add(batch, unit, start, end, week): a unit with its dates and weekly classes in that Catch-up batch.
--     cohort_group_unit_add puts a Catch-up unit in the batch catch_up_batch_unit_add names, else the newest Catch-up batch; catch_up_assign uses
--     the Catch-up batch that already runs the unit, else the newest one.
-- (2) cohort_add_member, a student joining an intake's Regular batch as home (an intake / cohort group): the prerequisite units not finished go
--     to the intake's Prerequisite batch; the Regular units starting after those end (or from today) go to the Regular batch; every other unit
--     not finished (already run, or running before the prerequisites end) is placed in the next cycle: the first Regular (or Prerequisite) batch
--     of another intake of the course and calendar that starts it after the student's last unit here; when none is planned yet a scheduling
--     problem says so with the master calendar's next start. Other joins work as before.
-- (3) cohort_groups_overview lists every Catch-up batch of an intake (catchUps); enrolment_full_calendar labels a place in another intake's
--     Regular batch "Next cycle".

-- (1)
drop index public.intake_batches_group_type;
create unique index intake_batches_group_type on public.intake_batches(group_id, cohort_type)
  where group_id is not null and archived_at is null and cohort_type <> 'catch_up';

create function public.catch_up_batch_create(p_group uuid, p_name text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; r public.intake_batches; v_code text; v_id uuid; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 select * into r from public.intake_batches where group_id = g.id and cohort_type = 'regular' and archived_at is null;
 if r.id is null then raise exception 'This intake has no Regular batch.' using errcode = 'P0002'; end if;
 v_n := (select count(*) from public.intake_batches where group_id = g.id and cohort_type = 'catch_up') + 1;
 v_code := 'K' || v_n;
 while exists (select 1 from public.intake_batches where intake_id = r.intake_id and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
 insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id)
 values (r.intake_id, v_code, left(coalesce(nullif(btrim(p_name), ''), coalesce(g.name, r.name) || ' · Catch-up ' || v_n), 120), r.capacity, g.course_id, 'catch_up',
   g.calendar, 'planned', auth.uid(), g.id)
 returning id into v_id;
 perform public.lms_audit('catch_up_batch_created', 'cohort_group', g.id::text, null, null, jsonb_build_object('batch', v_id, 'code', v_code));
 return jsonb_build_object('batchId', v_id, 'code', v_code, 'name', (select name from public.intake_batches where id = v_id));
end $$;
revoke all on function public.catch_up_batch_create(uuid, text) from public, anon;
grant execute on function public.catch_up_batch_create(uuid, text) to authenticated;

do $$
declare d text; a text;
begin
  -- cohort_group_unit_add: the Catch-up batch named for this call, else the newest one
  d := pg_get_functiondef('public.cohort_group_unit_add(uuid, text, text, date, date, jsonb)'::regprocedure);
  a := 'select * into b from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null for update;';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cohort_group_unit_add: batch anchor not found once'; end if;
  d := replace(d, a, 'select * into b from public.intake_batches where group_id = g.id and cohort_type = p_type and archived_at is null'
    || ' and (p_type <> ''catch_up'' or nullif(current_setting(''rto.catch_up_batch'', true), '''') is null or id::text = current_setting(''rto.catch_up_batch'', true))'
    || ' order by created_at desc limit 1 for update; -- CATCH-UP-MANY');
  execute d;

  -- catch_up_assign: the Catch-up batch that already runs the unit, else the newest one
  d := pg_get_functiondef('public.catch_up_assign(uuid, uuid, text, date, date, jsonb)'::regprocedure);
  a := 'select * into k from public.intake_batches where group_id = g.id and cohort_type = ''catch_up'' and archived_at is null for update;';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'catch_up_assign: batch anchor not found once'; end if;
  d := replace(d, a, 'select * into k from public.intake_batches kb where kb.group_id = g.id and kb.cohort_type = ''catch_up'' and kb.archived_at is null'
    || ' order by exists (select 1 from public.intake_batch_units u where u.batch_id = kb.id and u.unit_id = p_unit and u.status <> ''cancelled'') desc, kb.created_at desc limit 1 for update; -- CATCH-UP-MANY');
  execute d;

  -- (3) the overview lists every Catch-up batch of an intake
  d := pg_get_functiondef('public.cohort_groups_overview()'::regprocedure);
  a := '''batches'', coalesce((select jsonb_object_agg(b.cohort_type, b.id) from public.intake_batches b where b.group_id = g.id and b.archived_at is null), ''{}''::jsonb),';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cohort_groups_overview: batches anchor not found once'; end if;
  d := replace(d, a, a || E'\n   ''catchUps'', coalesce((select jsonb_agg(b.id order by b.created_at) from public.intake_batches b where b.group_id = g.id and b.cohort_type = ''catch_up'' and b.archived_at is null), ''[]''::jsonb),');
  execute d;

  -- (3) a place in another intake's Regular batch is the next cycle
  d := pg_get_functiondef('public.enrolment_full_calendar(uuid)'::regprocedure);
  a := 'case when x.group_id = g.id then ''Regular'' else ''Other batch'' end';
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'enrolment_full_calendar: label anchor not found once'; end if;
  d := replace(d, a, 'case when x.group_id = g.id then ''Regular'' else ''Next cycle'' end');
  execute d;
end $$;

create function public.catch_up_batch_unit_add(p_batch uuid, p_unit text, p_start date, p_end date, p_week jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.intake_batches;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohorts.' using errcode = '42501'; end if;
 select * into k from public.intake_batches where id = p_batch and cohort_type = 'catch_up' and archived_at is null and group_id is not null;
 if k.id is null then raise exception 'Catch-up batch not found.' using errcode = 'P0002'; end if;
 perform set_config('rto.catch_up_batch', k.id::text, true);
 return public.cohort_group_unit_add(k.group_id, 'catch_up', p_unit, p_start, p_end, p_week);
end $$;
revoke all on function public.catch_up_batch_unit_add(uuid, text, date, date, jsonb) from public, anon;
grant execute on function public.catch_up_batch_unit_add(uuid, text, date, date, jsonb) to authenticated;

-- (2)
create or replace function public.cohort_add_member(p_cohort uuid, p_enrolment uuid, p_role text default 'home', p_unit text default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.intake_batches; e public.intake_enrolments; ub record; v_n integer := 0; v_old uuid; v_note text;
  v_prereq uuid; v_pre_end date; v_from date; v_last date; v_next uuid; v_np integer := 0; v_nr integer := 0; v_nc integer := 0; v_nf integer := 0; v_master date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change cohort members.' using errcode = '42501'; end if;
 select * into c from public.intake_batches where id = p_cohort;
 if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 if not found then raise exception 'Enrolment not found.' using errcode = 'P0002'; end if;
 -- A cohort made by the course setup (no course of its own) belongs to its intake's course.
 if e.course_id is distinct from coalesce(c.course_id, (select ci.course_id from public.course_intakes ci where ci.id = c.intake_id)) then raise exception 'Only students enrolled in this course can join this cohort.' using errcode = '23514'; end if;
 -- A home cohort follows the CoE or VoE master calendar: it must be the one the student studies on (owner, 2026-11-30).
 if p_role = 'home' and c.cohort_type = 'regular' and lower(coalesce(c.calendar, (select ci.study_load from public.course_intakes ci where ci.id = c.intake_id), 'coe'))
    is distinct from lower(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) then
  raise exception 'This student studies on the % calendar: choose a % cohort as the home cohort.',
   upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')), upper(coalesce((select ci.study_load from public.course_intakes ci where ci.id = e.intake_id), 'coe')) using errcode = '23514';
 end if;
 if p_role not in ('home', 'add_on', 'guest') then raise exception 'The role must be home, add-on or guest.' using errcode = '22023'; end if;
 if p_role <> 'home' and p_unit is null then raise exception 'Choose the one unit an add-on or guest student joins.' using errcode = '22023'; end if;
 perform set_config('rto.carry_over_planning', 'on', true);
 v_note := nullif(btrim(coalesce(p_reason, '')), '');
 if p_role = 'home' then
  v_old := e.home_cohort_id;
  if v_old = p_cohort then raise exception 'This is already the student''s home cohort.' using errcode = '22023'; end if;
  if v_old is not null then
   update public.batch_students set archived_at = now(), archive_reason = 'Moved to another home cohort', left_on = current_date where enrolment_id = p_enrolment and batch_id = v_old and archived_at is null;
  end if;
  update public.intake_enrolments set home_cohort_id = p_cohort where id = p_enrolment;
 end if;
 insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, p_cohort, case when p_role = 'home' then null else p_unit end, p_role, current_date);

 if p_role = 'home' and c.cohort_type = 'regular' and c.group_id is not null then
  -- MID-JOINER: prerequisite units first, in the intake's Prerequisite batch
  select id into v_prereq from public.intake_batches where group_id = c.group_id and cohort_type = 'prerequisite' and archived_at is null;
  for ub in select b.id, b.unit_id, b.end_date from public.intake_batch_units b
     where b.batch_id = v_prereq and b.status in ('planned', 'open') and b.end_date >= current_date
       and b.unit_id in (select pu.unit_id from public.course_prereq_units(e.course_id) pu)
       and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
       and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = b.unit_id and a.allocation_status in ('active', 'suspended'))
     order by b.start_date loop
   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, 'Joins the intake: prerequisite unit first'), false);
   v_pre_end := greatest(coalesce(v_pre_end, ub.end_date), ub.end_date); v_np := v_np + 1;
  end loop;
  if v_np > 0 and not exists (select 1 from public.batch_students m where m.enrolment_id = p_enrolment and m.batch_id = v_prereq and m.archived_at is null) then
   insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on) values (p_enrolment, v_prereq, null, 'add_on', current_date);
  end if;
  -- then the Regular units that start after the prerequisites (or from today)
  v_from := greatest(current_date, coalesce(v_pre_end + 1, current_date));
  for ub in select b.id, b.unit_id, b.end_date from public.intake_batch_units b
     where b.batch_id = p_cohort and b.status in ('planned', 'open') and b.start_date >= v_from
       and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
       and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = b.unit_id and a.allocation_status in ('active', 'suspended'))
     order by b.start_date loop
   perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, 'Home cohort'), false);
   v_nr := v_nr + 1;
  end loop;
  -- then every other unit not finished, in the next cycle: after the student's last unit here
  select greatest(max(b.end_date), coalesce(v_pre_end, current_date), current_date) into v_last
    from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
   where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended');
  v_last := coalesce(v_last, current_date);
  for ub in select cu.id unit_id, cu.code from public.cms_course_units cu
     where cu.course_id = e.course_id and cu.archived_at is null and cu.is_active
       and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
       and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended'))
     order by coalesce(cu.sort, 9999), cu.code loop
   select b.id into v_next from public.intake_batch_units b join public.intake_batches k on k.id = b.batch_id
    where b.unit_id = ub.unit_id and k.group_id is not null and k.group_id <> c.group_id and k.archived_at is null
      and k.cohort_type in ('regular', 'prerequisite') and lower(coalesce(k.calendar, 'coe')) = lower(coalesce(c.calendar, 'coe'))
      and (k.course_id = e.course_id or k.course_id is null) and b.status in ('planned', 'open') and b.start_date > v_last
    order by b.start_date limit 1;
   if v_next is not null then
    perform public.batch_move_student(p_enrolment, v_next, coalesce(v_note, 'Next cycle: the intake had already run this unit'), false);
    if not exists (select 1 from public.batch_students m where m.enrolment_id = p_enrolment and m.batch_id = (select batch_id from public.intake_batch_units where id = v_next) and m.unit_id = ub.unit_id and m.archived_at is null) then
     insert into public.batch_students(enrolment_id, batch_id, unit_id, role, joined_on)
     values (p_enrolment, (select batch_id from public.intake_batch_units where id = v_next), ub.unit_id, 'add_on', current_date);
    end if;
    v_nc := v_nc + 1;
   else
    select min(m.start_date) into v_master from (
      select start_date from public.course_coe_units where lower(coalesce(c.calendar, 'coe')) = 'coe' and course_id = e.course_id and unit_id = ub.unit_id
      union all select start_date from public.course_voe_units where lower(coalesce(c.calendar, 'coe')) = 'voe' and course_id = e.course_id and unit_id = ub.unit_id) m
     where m.start_date > v_last;
    if not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = p_enrolment and x.unit_id = ub.unit_id and x.status = 'open') then
     insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail)
     values (p_enrolment, ub.unit_id, 'no_regular_batch', jsonb_build_object('unit', ub.code, 'reason', 'Next cycle: no later intake runs this unit yet',
       'after', v_last, 'nextMasterStart', v_master));
    end if;
    v_nf := v_nf + 1;
   end if;
  end loop;
  v_n := v_np + v_nr + v_nc;
  perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role,
    'prerequisite', v_np, 'regular', v_nr, 'nextCycle', v_nc, 'waiting', v_nf));
  return jsonb_build_object('places', v_n, 'movedFrom', v_old, 'prerequisite', v_np, 'regular', v_nr, 'nextCycle', v_nc, 'waiting', v_nf);
 end if;

 for ub in select b.id from public.intake_batch_units b where b.batch_id = p_cohort and b.status in ('planned', 'open') and b.end_date >= current_date
   and (p_role = 'home' or b.unit_id = p_unit)
   and not public.student_unit_satisfied(e.student_id, e.course_id, b.unit_id)
   and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
   order by b.start_date loop
  perform public.batch_move_student(p_enrolment, ub.id, coalesce(v_note, case p_role when 'home' then 'Home cohort' else 'Joins one unit of this cohort' end), false);
  v_n := v_n + 1;
 end loop;
 perform public.lms_audit('cohort_member_added', 'cohort', p_cohort::text, p_reason, null, jsonb_build_object('enrolment', p_enrolment, 'role', p_role, 'unit', p_unit, 'places', v_n));
 return jsonb_build_object('places', v_n, 'movedFrom', v_old);
end $$;
