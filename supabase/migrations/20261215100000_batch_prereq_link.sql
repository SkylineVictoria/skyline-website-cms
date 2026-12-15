-- REGULAR-WITH-PREREQ (owner 2026-12-15: "create new batch must give option for prereq batch too. while creating regular batch if it has
-- prereq it must ask to to select existing prereq batch or create with it"):
-- 1. prereq_batch_create: an Admin / RTO Manager makes a PreReq batch by hand, before any student: its weekly class times, trainer and room
--    (batch_week_set); its classes come with each student's PreReq run, as for every PreReq batch. Marked made_manually (holds its trainer
--    and room without a student).
-- 2. A Regular batch names its PreReq batch (intake_batches.prereq_batch_id). regular_batch_create on a side whose course has PreReq units
--    needs one: an existing PreReq batch of the same intake side, or a new one made with it (the PreReq week given).
-- 3. (owner 2026-12-15: "allow create batch this must allow to select Regular batch or Prereq batch or Catchup batch default status of each
--    batch is deactivated. for REgular batch we must assign prereq batch if it has prereq and for prereq we msut assign regular batch so
--    student dont find any problem"): a batch made by hand starts deactivated (batch_set_active false: its classes wait, its trainer and room
--    are free until it is activated); prereq_batch_create needs the Regular batch it feeds: an existing one of the side (its prereq_batch_id is
--    set to the new PreReq batch) or a new one made with it.
-- 4. PreReq batches are named P1 (PreReq), P2 (PreReq), ... (as R1 (Regular)); the existing ones with the old default name are renamed.
-- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a Regular batch's PreReq batch; no configurable value.

alter table public.intake_batches add column if not exists prereq_batch_id uuid references public.intake_batches(id) on delete set null;
comment on column public.intake_batches.prereq_batch_id is 'Regular batch: the PreReq batch its students do first (regular_batch_create). Not AVETMISS.';

create or replace function public.prereq_batch_name(p_group uuid, p_except uuid default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_n int; v_name text;
begin
 -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): P<n> (PreReq), n = the PreReq batches of the side + 1; no configurable value.
 select count(*) + 1 into v_n from public.intake_batches x
  where x.cohort_type = 'prerequisite' and x.archived_at is null and x.id is distinct from p_except
    and (x.group_id = p_group or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = p_group));
 loop
  v_name := 'P' || v_n || ' (PreReq)';
  exit when not exists (select 1 from public.intake_batches x where x.archived_at is null and x.id is distinct from p_except and lower(x.name) = lower(v_name)
    and (x.group_id = p_group or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = p_group)));
  v_n := v_n + 1;
 end loop;
 return v_name;
end $$;
revoke all on function public.prereq_batch_name(uuid, uuid) from public, anon, authenticated;

-- group_batch_ensure: a PreReq batch made with its first student gets the new name too
do $$
declare v_def text; v_old text := $o$public.intake_batch_label(v_code, g.calendar, 'prerequisite'), g.capacity$o$;
begin
 v_def := pg_get_functiondef('public.group_batch_ensure(uuid,text,uuid,uuid,date)'::regprocedure);
 if md5(v_def) <> '654c6bffce682a8671d1367de14aaf91' then raise exception 'group_batch_ensure changed since this migration was written: re-read it first.'; end if;
 if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'group_batch_ensure: PreReq name not found once.'; end if;
 execute replace(v_def, v_old, $n$public.prereq_batch_name(g.id), g.capacity$n$);
end $$;

-- a PreReq batch made by hand (inside: no admin check, the callers check)
create or replace function public.prereq_batch_make(p_group uuid, p_week jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; v_intake uuid; v_code text; v_tr uuid; v_room uuid; v_id uuid; v_main uuid;
begin
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.course_prereq_units(g.course_id)) then raise exception 'This course has no PreReq units.' using errcode = '22023'; end if;
 if p_week is null or jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then
  raise exception 'Pick the class times of the new PreReq batch.' using errcode = '22023';
 end if;
 if exists (select 1 from jsonb_array_elements(p_week) w where nullif(w->>'trainerId', '') is null or nullif(w->>'roomId', '') is null) then
  raise exception 'Pick a trainer and a room for every PreReq class time.' using errcode = '22023';
 end if;
 select (w->>'trainerId')::uuid into v_tr from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 select (w->>'roomId')::uuid into v_room from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 perform public.batch_pick_check(g.course_id, v_tr, v_room, g.capacity);
 v_intake := public.course_bridge_intake(g.course_id, g.calendar);
 v_code := 'P' || ((select count(*) from public.intake_batches where intake_id = v_intake and cohort_type = 'prerequisite') + 1);
 -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a free batch code, as group_batch_ensure; no configurable value.
 while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
 -- the side's first PreReq batch is its main one (one per intake side); a next one runs beside it (parallel_of)
 select x.id into v_main from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'prerequisite' and x.archived_at is null limit 1;
 perform set_config('lms.manual_batch', 'on', true);
 insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id, parallel_of, room_id, default_trainer_id, made_manually)
  values (v_intake, v_code, public.prereq_batch_name(g.id), g.capacity, g.course_id, 'prerequisite', g.calendar, 'planned', auth.uid(),
          case when v_main is null then g.id end, v_main, v_room, v_tr, true)
  returning id into v_id;
 perform public.batch_week_set(v_id, p_week);
 perform set_config('lms.manual_batch', '', true);
 -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a hand-made batch starts deactivated; no configurable value.
 perform public.batch_set_active(v_id, false);
 perform public.lms_audit('batch_made_manually', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', 'prerequisite', 'trainer', v_tr, 'room', v_room));
 return v_id;
end $$;
revoke all on function public.prereq_batch_make(uuid, jsonb) from public, anon, authenticated;

create or replace function public.prereq_batch_create(p_group uuid, p_week jsonb, p_regular_batch uuid default null, p_regular_week jsonb default null, p_regular_start date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_reg uuid; r jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a PreReq batch feeds a Regular batch: an existing one or one made with it; no configurable value.
 if p_regular_batch is not null then
  select x.id into v_reg from public.intake_batches x
   where x.id = p_regular_batch and x.cohort_type = 'regular' and x.archived_at is null
     and (x.group_id = p_group or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = p_group));
  if v_reg is null then raise exception 'Pick a Regular batch of this intake.' using errcode = '22023'; end if;
 elsif p_regular_week is null then
  raise exception 'Pick the Regular batch this PreReq batch feeds, or make a new one with it.' using errcode = '22023';
 end if;
 v_id := public.prereq_batch_make(p_group, p_week);
 if v_reg is not null then
  update public.intake_batches set prereq_batch_id = v_id where id = v_reg;
 else
  r := public.regular_batch_create(p_group, p_regular_start, p_regular_week, v_id, null);
  v_reg := (r->>'batchId')::uuid;
 end if;
 return (select jsonb_build_object('batchId', b.id, 'name', b.name, 'regularId', v_reg, 'regularName', (select x.name from public.intake_batches x where x.id = v_reg))
   from public.intake_batches b where b.id = v_id);
end $$;
revoke all on function public.prereq_batch_create(uuid, jsonb, uuid, jsonb, date) from public, anon;
grant execute on function public.prereq_batch_create(uuid, jsonb, uuid, jsonb, date) to authenticated;

-- regular_batch_create: with the PreReq batch its students do first (an existing one, or one made with it)
do $$
declare v_def text;
  v_a text := $o$public.regular_batch_create(p_group uuid, p_start date, p_week jsonb)$o$;
  v_b text := $o$ v_first := not exists$o$;
  v_c text := $o$ update public.intake_batches set made_manually = true where id = v_id;$o$;
begin
 v_def := pg_get_functiondef('public.regular_batch_create(uuid,date,jsonb)'::regprocedure);
 if (length(v_def) - length(replace(v_def, v_a, ''))) / length(v_a) <> 1 or (length(v_def) - length(replace(v_def, v_b, ''))) / length(v_b) <> 1
    or (length(v_def) - length(replace(v_def, v_c, ''))) / length(v_c) <> 1 then raise exception 'regular_batch_create changed: re-read it first.'; end if;
 v_def := replace(v_def, v_a, $n$public.regular_batch_create(p_group uuid, p_start date, p_week jsonb, p_prereq_batch uuid default null, p_prereq_week jsonb default null)$n$);
 v_def := replace(v_def, 'declare g public.cohort_groups;', 'declare v_pre uuid; g public.cohort_groups;');
 v_def := replace(v_def, v_b, $n$ -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a course with PreReq units: the Regular batch names its PreReq batch; no configurable value.
 if exists (select 1 from public.course_prereq_units(g.course_id)) then
  if p_prereq_batch is not null then
   select x.id into v_pre from public.intake_batches x
    where x.id = p_prereq_batch and x.cohort_type = 'prerequisite' and x.archived_at is null
      and (x.group_id = g.id or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = g.id));
   if v_pre is null then raise exception 'Pick a PreReq batch of this intake.' using errcode = '22023'; end if;
  elsif p_prereq_week is not null then
   v_pre := public.prereq_batch_make(g.id, p_prereq_week);
  else
   raise exception 'This course has PreReq units: pick its PreReq batch, or make a new one with it.' using errcode = '22023';
  end if;
 end if;
$n$ || v_b);
 v_def := replace(v_def, v_c, $n$ update public.intake_batches set made_manually = true, prereq_batch_id = v_pre where id = v_id;
 perform public.batch_set_active(v_id, false); -- REGULAR-WITH-PREREQ: a hand-made batch starts deactivated$n$);
 drop function public.regular_batch_create(uuid, date, jsonb);
 execute v_def;
end $$;
revoke all on function public.regular_batch_create(uuid, date, jsonb, uuid, jsonb) from public, anon;
grant execute on function public.regular_batch_create(uuid, date, jsonb, uuid, jsonb) to authenticated;

-- the existing PreReq batches with the old default name get P<n> (PreReq), oldest first per intake side
-- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): only the old default names are changed; no configurable value.
with s as (
 select b.id, row_number() over (partition by coalesce(b.group_id, p.group_id) order by (b.parallel_of is null) desc, b.created_at) n
   from public.intake_batches b left join public.intake_batches p on p.id = b.parallel_of
  where b.cohort_type = 'prerequisite' and b.archived_at is null and coalesce(b.group_id, p.group_id) is not null)
update public.intake_batches b set name = 'P' || s.n || ' (PreReq)'
  from s, public.cms_courses c, public.cohort_groups g
 where b.id = s.id and g.id = coalesce(b.group_id, (select p.group_id from public.intake_batches p where p.id = b.parallel_of)) and c.id = g.course_id
   and (b.name = public.intake_batch_label(c.code, g.calendar, 'prerequisite') or b.name like public.intake_batch_label(c.code, g.calendar, 'prerequisite') || ' – %');

-- (owner 2026-12-15: "Allow me to delete batches"): cohort_delete (remove an empty batch) also refuses a PreReq batch that a Regular batch
-- still names as its PreReq batch, so no Regular batch is left without one.
do $$
declare v_def text; v_old text := $o$ -- Nobody is in it and no attendance was taken$o$;
begin
 v_def := pg_get_functiondef('public.cohort_delete(uuid)'::regprocedure);
 if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'cohort_delete changed since this migration was written: re-read it first.'; end if;
 execute replace(v_def, v_old, $n$ -- rule-policy: technical regular-with-prereq 2026-12-15 owner (REGULAR-WITH-PREREQ): a PreReq batch named by a Regular batch is kept; no configurable value.
 if exists (select 1 from public.intake_batches r where r.prereq_batch_id = b.id and r.archived_at is null) then
  raise exception '% uses this PreReq batch: remove it first.', (select string_agg(r.name, ', ' order by r.name) from public.intake_batches r where r.prereq_batch_id = b.id and r.archived_at is null)
   using errcode = '23503';
 end if;
$n$ || v_old);
end $$;
