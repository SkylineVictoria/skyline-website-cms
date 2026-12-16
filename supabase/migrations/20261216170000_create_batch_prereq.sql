-- CREATE-BATCH-PREREQ (owner, 2026-12-16): create batch in both directions on a course with PreReq units (one PreReq batch per
-- course and side). A new Regular batch follows the side's PreReq batch, or a new PreReq batch made in the same step
-- (regular_batch_create refuses one without it). A new PreReq batch is refused when the side has one ("P1 already exists
-- for CoE: open it", detail = its id); otherwise it is linked to every Regular batch of the side or made with a new one
-- (prereq_batch_create, p_link_all). prereq_batch_problem now also refuses an unlinked Regular batch when the side has no
-- PreReq batch yet, so no path ends with a Regular batch lacking it. prereq_side_info feeds the form. Not AVETMISS.
do $g$ begin
 if (select md5(prosrc) from pg_proc where oid = 'public.regular_batch_create(uuid,date,jsonb,uuid,jsonb)'::regprocedure) <> '7c08305755552b009259b7c204783e80'
    or (select md5(prosrc) from pg_proc where oid = 'public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date)'::regprocedure) <> '03dbb457ecd13ebc375131c38c825b14'
    or (select md5(prosrc) from pg_proc where oid = 'public.prereq_batch_problem(uuid)'::regprocedure) <> 'e9fffa2174de89a509b0dd199b32480c' then
  raise exception 'create-batch-prereq: a function this migration replaces changed since this migration was written';
 end if;
end $g$;

CREATE OR REPLACE FUNCTION public.regular_batch_create(p_group uuid, p_start date, p_week jsonb, p_prereq_batch uuid DEFAULT NULL::uuid, p_prereq_week jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_pre uuid; g public.cohort_groups; v_first boolean; v_tr uuid; v_room uuid; v_id uuid; v_today date := (now() at time zone public.institution_tz())::date;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if p_week is null or jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then
  raise exception 'Pick the class times of the new Regular batch.' using errcode = '22023';
 end if;
 if exists (select 1 from jsonb_array_elements(p_week) w where nullif(w->>'trainerId', '') is null or nullif(w->>'roomId', '') is null) then
  raise exception 'Pick a trainer and a room for every class time.' using errcode = '22023';
 end if;
 -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a course with PreReq units: the Regular batch names its PreReq batch; no configurable value.
 if exists (select 1 from public.course_prereq_units(g.course_id)) then
  -- CREATE-BATCH-PREREQ (owner 2026-12-16): the side's PreReq batch when it has one (shown "Follows P1"), else a new one made in this step
  v_pre := public.prereq_side_batch(g.course_id, g.calendar);
  if v_pre is not null then
   if p_prereq_batch is not null and p_prereq_batch is distinct from v_pre then
    raise exception 'This Regular batch follows %, the PreReq batch of its course and side.', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_pre) using errcode = '22023';
   end if;
  elsif p_prereq_week is not null then
   v_pre := public.prereq_batch_make(g.id, p_prereq_week);
  else
   -- rule-policy: technical create-batch-prereq 2026-12-16 owner (CREATE-BATCH-PREREQ): a course with PreReq units never has a Regular batch without its side's PreReq batch; no configurable value.
   raise exception 'This course has PreReq units and no % PreReq batch yet: add the class times, trainer and room of its new PreReq batch.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
  end if;
 end if;
 v_first := not exists (select 1 from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'regular' and x.archived_at is null);
 -- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): every Regular batch follows the master calendar: the first starts on a master unit start, the next ones run beside it; no configurable value.
 if v_first and (p_start is null or p_start < v_today or not exists (
     select 1 from public.course_coe_units c where lower(g.calendar) = 'coe' and c.course_id = g.course_id and c.start_date = p_start
     union all select 1 from public.course_voe_units v where lower(g.calendar) = 'voe' and v.course_id = g.course_id and v.start_date = p_start)) then
  raise exception 'Pick a start date from the master % calendar (a unit start, not in the past).', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
 end if;
 select (w->>'trainerId')::uuid into v_tr from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 select (w->>'roomId')::uuid into v_room from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 perform set_config('lms.manual_batch', 'on', true);
 perform set_config('lms.new_regular_batch', 'on', true);
 perform set_config('lms.new_batch_week_regular', p_week::text, true);
 perform set_config('lms.links_defer', 'on', true);
 v_id := public.group_batch_ensure(g.id, 'regular', v_tr, v_room, p_start);
 perform set_config('lms.links_defer', '', true);
 perform public.course_trainers_refresh(g.course_id);
 perform public.course_locations_refresh(g.course_id);
 update public.intake_batches set made_manually = true, prereq_batch_id = v_pre where id = v_id;
 perform public.batch_set_active(v_id, false); -- REGULAR-WITH-PREREQ: a hand-made batch starts deactivated
 perform set_config('lms.new_batch_week_regular', '', true);
 perform set_config('lms.new_regular_batch', '', true);
 perform set_config('lms.manual_batch', '', true);
 perform public.lms_audit('batch_made_manually', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'start', p_start, 'trainer', v_tr, 'room', v_room));
 return (select jsonb_build_object('batchId', b.id, 'name', b.name, 'start', b.start_date, 'end', b.end_date) from public.intake_batches b where b.id = v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_batch_problem(p_batch uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; v_course text; s record; p public.intake_batches; v_side uuid;
begin
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null or b.archived_at is not null or b.cohort_type not in ('regular', 'prerequisite') then return null; end if;
 v_course := coalesce(b.course_id, (select ci.course_id from public.course_intakes ci where ci.id = b.intake_id));
 if not exists (select 1 from public.course_prereq_units(v_course)) then return null; end if;
 select * into s from public.prereq_batch_side(b.id);
 if b.cohort_type = 'prerequisite' then
  if not exists (select 1 from public.intake_batches r where r.prereq_batch_id = b.id and r.archived_at is null and r.cohort_type = 'regular') then
   return format('%s is not followed by a Regular batch: a PreReq batch is never on its own, so pick the Regular batch it feeds (or make one with it).', coalesce(b.name, b.code));
  end if;
  return null;
 end if;
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a Regular batch follows its course and side's PreReq batch; no configurable value.
 v_side := public.prereq_side_batch(s.course_id, s.side);
 if b.prereq_batch_id is not null then
  select * into p from public.intake_batches where id = b.prereq_batch_id;
  if p.id is null or p.archived_at is not null or p.cohort_type <> 'prerequisite' or p.id is distinct from v_side then
   return format('%s must follow %s, the PreReq batch of its course and side (%s).', coalesce(b.name, b.code),
     coalesce((select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side), 'the PreReq batch'), upper(coalesce(s.side, '')));
  end if;
  return null;
 end if;
 if v_side is not null then
  return format('%s has no PreReq batch: this course has PreReq units, so it follows %s.', coalesce(b.name, b.code), (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side));
 end if;
 -- CREATE-BATCH-PREREQ (owner 2026-12-16): no PreReq batch on the side yet is no exception (a VoE side, a course's first Regular batch)
 -- a batch with no course + side (an old intake batch without its group and calendar) has no side PreReq batch to follow
 if s.course_id is null or s.side is null then return null; end if;
 -- rule-policy: technical create-batch-prereq 2026-12-16 owner (CREATE-BATCH-PREREQ): a course with PreReq units never has a Regular batch without its side's PreReq batch; no configurable value.
 return format('%s has no PreReq batch: this course has PreReq units, so its %s PreReq batch is made with it (its class times, trainer and room).', coalesce(b.name, b.code), case when s.side = 'voe' then 'VoE' else 'CoE' end);
end $function$;

drop function public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date);
CREATE OR REPLACE FUNCTION public.prereq_batch_create(p_group uuid, p_week jsonb, p_regular_batch uuid DEFAULT NULL::uuid, p_regular_week jsonb DEFAULT NULL::jsonb, p_regular_start date DEFAULT NULL::date, p_link_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; v_id uuid; v_reg uuid; v_side uuid; r jsonb; v_n integer;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.course_prereq_units(g.course_id)) then raise exception 'This course has no PreReq units.' using errcode = '22023'; end if;
 -- CREATE-BATCH-PREREQ (owner 2026-12-16): one PreReq batch per course and side
 v_side := public.prereq_side_batch(g.course_id, g.calendar);
 if v_side is not null then
  raise exception '% already exists for %: open it.', (select coalesce(x.name, x.code) from public.intake_batches x where x.id = v_side),
    case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '23505', detail = v_side::text;
 end if;
 -- rule-policy: technical create-batch-prereq 2026-12-16 owner (CREATE-BATCH-PREREQ): a PreReq batch is linked to every Regular batch of its side, or made with a new one; no configurable value.
 if p_regular_week is null and not (p_link_all or p_regular_batch is not null) then
  raise exception 'Link it to the Regular batches of this side, or create a new Regular batch with it.' using errcode = '22023';
 end if;
 if p_regular_week is null and not exists (select 1 from public.intake_batches x cross join lateral public.prereq_batch_side(x.id) s
     where x.cohort_type = 'regular' and x.archived_at is null and s.course_id = g.course_id and s.side = lower(g.calendar)) then
  raise exception 'There is no % Regular batch to link yet: create a new Regular batch with it.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end using errcode = '22023';
 end if;
 v_id := public.prereq_batch_make(p_group, p_week);
 if p_regular_week is not null then
  r := public.regular_batch_create(p_group, p_regular_start, p_regular_week, v_id, null);
  v_reg := (r->>'batchId')::uuid;
 end if;
 -- every live Regular batch of the side follows it
 update public.intake_batches x set prereq_batch_id = v_id
  where x.cohort_type = 'regular' and x.archived_at is null and x.prereq_batch_id is distinct from v_id
    and (select s.course_id from public.prereq_batch_side(x.id) s) = g.course_id and (select s.side from public.prereq_batch_side(x.id) s) = lower(g.calendar);
 get diagnostics v_n = row_count;
 perform public.lms_audit('prereq_batch_linked', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'linked', v_n, 'newRegular', v_reg));
 return (select jsonb_build_object('batchId', b.id, 'name', b.name, 'regularId', v_reg, 'regularName', (select x.name from public.intake_batches x where x.id = v_reg),
   'linked', (select count(*) from public.intake_batches x where x.prereq_batch_id = b.id and x.archived_at is null and x.cohort_type = 'regular'))
   from public.intake_batches b where b.id = v_id);
end $function$;

revoke all on function public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date,boolean) from public, anon;
grant execute on function public.prereq_batch_create(uuid,jsonb,uuid,jsonb,date,boolean) to authenticated, service_role;

create or replace function public.prereq_side_info(p_group uuid) returns jsonb
 language sql stable security definer set search_path = public as $$
 -- CREATE-BATCH-PREREQ: what the create-batch form shows for an intake side (its PreReq batch, its Regular batches)
 select jsonb_build_object(
   'hasPrereqUnits', exists (select 1 from public.course_prereq_units(g.course_id)),
   'side', lower(g.calendar),
   'prereqBatch', (select jsonb_build_object('id', b.id, 'name', coalesce(b.name, b.code), 'code', b.code) from public.intake_batches b where b.id = public.prereq_side_batch(g.course_id, g.calendar)),
   'regularBatches', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', coalesce(x.name, x.code), 'code', x.code) order by x.start_date, x.code)
      from public.intake_batches x cross join lateral public.prereq_batch_side(x.id) s
      where x.cohort_type = 'regular' and x.archived_at is null and s.course_id = g.course_id and s.side = lower(g.calendar)), '[]'::jsonb))
 from public.cohort_groups g where g.id = p_group and public.batch_admin();
$$;
comment on function public.prereq_side_info(uuid) is 'CREATE-BATCH-PREREQ: the PreReq batch and Regular batches of an intake''s course and side, for the create-batch form. Not AVETMISS.';
revoke all on function public.prereq_side_info(uuid) from public, anon;
grant execute on function public.prereq_side_info(uuid) to authenticated, service_role;

-- prereq_side_ensure (the after-insert trigger zy_prereq_side_mark and the placement paths) makes the side's PreReq batch even
-- when the side has no PreReq calendar yet (its classes come with each student's PreReq run), so a placement that makes a
-- course's first Regular batch never leaves it without its PreReq batch. Text edit of the 20261215310000 body, md5-guarded.
do $e$
declare d text; n int;
begin
 if (select md5(prosrc) from pg_proc where oid = 'public.prereq_side_ensure(uuid,boolean)'::regprocedure) <> '4394e7cee8744721b0dcd4edc78cc943' then
  raise exception 'create-batch-prereq: prereq_side_ensure changed since this migration was written';
 end if;
 d := pg_get_functiondef('public.prereq_side_ensure(uuid,boolean)'::regprocedure);
 n := (length(d) - length(replace(d, 'if public.prereq_week_json(g.course_id, lower(g.calendar), null) is null then return null; end if;', ''))) / length('if public.prereq_week_json(g.course_id, lower(g.calendar), null) is null then return null; end if;');
 if n <> 1 then raise exception 'create-batch-prereq: prereq_side_ensure edit point found % times', n; end if;
 d := replace(d, '  -- a side without a PreReq calendar has nothing to lay its runs from' || chr(10), '');
 d := replace(d, 'if public.prereq_week_json(g.course_id, lower(g.calendar), null) is null then return null; end if;',
   '-- a side without a PreReq calendar still gets its PreReq batch (CREATE-BATCH-PREREQ); its runs come once the calendar has units');
 -- the new PreReq batch and its Regular batch's link in one statement, so no check ever sees the PreReq batch on its own;
 -- it takes the Regular batch's room and trainer only for a placement (a batch with no student holds none) and is
 -- made by hand when its Regular batch was (a hand-made batch may wait for its first student)
 n := (length(d) - length(replace(d, '  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type,', ''))) / length('  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type,');
 if n <> 1 or position('          g.id, r.room_id, r.default_trainer_id, false)' || chr(10) || '  returning id into v_pre;' in d) = 0 then
  raise exception 'create-batch-prereq: prereq_side_ensure insert not found once';
 end if;
 d := replace(d, '  insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type,', '  with p as (insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type,');
 d := replace(d, 'group_id, room_id, default_trainer_id, is_active)' || chr(10) || '  values (v_intake,', 'group_id, room_id, default_trainer_id, is_active, made_manually)' || chr(10) || '  values (v_intake,');
 d := replace(d, '          g.id, r.room_id, r.default_trainer_id, false)' || chr(10) || '  returning id into v_pre;',
   '          g.id, case when p_activate then r.room_id end, case when p_activate then r.default_trainer_id end, false, coalesce(r.made_manually, false))' || chr(10) || '  returning id), u as (update public.intake_batches x set prereq_batch_id = (select p.id from p) where x.id = r.id and x.prereq_batch_id is null returning x.id)' || chr(10) || '  select p.id into v_pre from p;');
 execute d;
end $e$;

-- prereq_chain_guard: a live Regular batch with no PreReq batch (for example its course gained PreReq units after it was made)
-- gets its side's PreReq batch at commit through prereq_side_ensure before it is checked; prereq_batch_problem still refuses
-- whatever is left. Text edit of the current body, md5-guarded.
do $c$
declare d text; k text := 'if not exists (select 1 from public.intake_batches x where x.id = new.id) then return null; end if;';
begin
 if (select md5(prosrc) from pg_proc where oid = 'public.prereq_chain_guard()'::regprocedure) <> '6694e0856b0d79a0f05ba6063c693c34' then
  raise exception 'create-batch-prereq: prereq_chain_guard changed since this migration was written';
 end if;
 d := pg_get_functiondef('public.prereq_chain_guard()'::regprocedure);
 if (length(d) - length(replace(d, k, ''))) / length(k) <> 1 then raise exception 'create-batch-prereq: prereq_chain_guard edit point not found once'; end if;
 d := replace(d, k, k || chr(10) || '  -- CREATE-BATCH-PREREQ: a Regular batch never stays without its side''s PreReq batch' || chr(10)
   || '  if exists (select 1 from public.intake_batches x where x.id = new.id and x.cohort_type = ''regular'' and x.archived_at is null and x.prereq_batch_id is null) then perform public.prereq_side_ensure(new.id, false); end if;');
 execute d;
end $c$;
