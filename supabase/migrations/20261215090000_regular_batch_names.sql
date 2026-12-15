-- REGULAR-NAMES-MANUAL (owner 2026-12-15: "Lets give regular name R1(Regular) for default allow me to create batches manually too all regular
-- batch must follow master calender"):
-- 1. A Regular batch of an intake side is named R1 (Regular), R2 (Regular), ... (the first one R1, each next one the next number); the
--    existing Regular batches with the old default name ("<course> CoE batch", "... – 2") get the new name.
-- 2. regular_batch_create: an Admin / RTO Manager makes a Regular batch by hand, before any student. It follows the master calendar: the
--    intake's first Regular batch starts on a master-calendar unit start (cohort_create), a next one runs beside the first on the same
--    units and dates (parallel_batch_add); only the weekly class times, trainer and room are picked. Such a batch is marked made_manually
--    and holds its trainer and room without a student (batch_holds_resources), so it is not switched off when empty.
-- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): batch names and a hand-made batch; no configurable value.

alter table public.intake_batches add column if not exists made_manually boolean not null default false;
comment on column public.intake_batches.made_manually is 'True when an Admin made the batch by hand (regular_batch_create): it keeps its trainer and room without a student. Not AVETMISS.';

-- the next free Regular batch name of an intake side (p_except: the batch being named)
create or replace function public.regular_batch_name(p_group uuid, p_except uuid default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_n int; v_name text;
begin
 -- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): R<n> (Regular), n = the Regular batches of the side + 1; no configurable value.
 select count(*) + 1 into v_n from public.intake_batches x
  where x.cohort_type = 'regular' and x.archived_at is null and x.id is distinct from p_except
    and (x.group_id = p_group or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = p_group));
 loop
  v_name := 'R' || v_n || ' (Regular)';
  exit when not exists (select 1 from public.intake_batches x where x.archived_at is null and x.id is distinct from p_except and lower(x.name) = lower(v_name)
    and (x.group_id = p_group or x.parallel_of in (select y.id from public.intake_batches y where y.group_id = p_group)));
  v_n := v_n + 1;
 end loop;
 return v_name;
end $$;
revoke all on function public.regular_batch_name(uuid, uuid) from public, anon, authenticated;

-- a hand-made batch holds its trainer and room without a student (also while regular_batch_create makes it)
do $$
declare v_def text; v_old text := $o$  or exists (select 1 from public.intake_enrolments e where e.home_cohort_id = p_batch and e.archived_at is null and e.status in ('active', 'deferred'))$o$;
begin
 v_def := pg_get_functiondef('public.batch_holds_resources(uuid)'::regprocedure);
 if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'batch_holds_resources changed since this migration was written: re-read it first.'; end if;
 execute replace(v_def, v_old, v_old || E'\n'
  || E'  -- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): a batch made by hand keeps its trainer and room; no configurable value.\n'
  || E'  or exists (select 1 from public.intake_batches b where b.id = p_batch and b.made_manually)\n'
  || $n$  or coalesce(current_setting('lms.manual_batch', true), '') = 'on'$n$);
end $$;

-- group_batch_ensure: the new names
do $$
declare v_def text; v_old text; v_new text;
begin
 v_def := pg_get_functiondef('public.group_batch_ensure(uuid,text,uuid,uuid,date)'::regprocedure);
 if md5(v_def) <> 'e8bfc7fd3402cf9c4441d0e9378960f5' then raise exception 'group_batch_ensure changed since this migration was written: re-read it first.'; end if;
 for v_old, v_new in values
  ($o$public.intake_batch_label(v_code, g.calendar, 'regular'), g.capacity, p_trainer, null);$o$, $n$public.regular_batch_name(g.id), g.capacity, p_trainer, null);$n$),
  ($o$name = public.intake_batch_label(v_code, g.calendar, 'regular'),$o$, $n$name = public.regular_batch_name(g.id, v_id),$n$),
  ($o$coalesce(nullif(v_sug->>'name', ''), public.intake_batch_label(v_code, g.calendar, 'regular') || ' – 2')$o$, $n$public.regular_batch_name(g.id)$n$)
 loop
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception 'group_batch_ensure: % not found once.', left(v_old, 60); end if;
  v_def := replace(v_def, v_old, v_new);
 end loop;
 execute v_def;
end $$;

-- while regular_batch_create lays the new batch's classes (one insert per class), the course trainer / location lists are refreshed once at
-- the end instead of after every class (lms.links_defer, set only there)
do $$
declare v_def text; v_old text := $o$  if pg_trigger_depth() > 3 then return null; end if;$o$;
begin
 v_def := pg_get_functiondef('public.course_links_refresh_kick()'::regprocedure);
 if md5(v_def) <> '880dfe8eb823e182c49edb6f70490aec' then raise exception 'course_links_refresh_kick changed since this migration was written: re-read it first.'; end if;
 execute replace(v_def, v_old, v_old || E'\n'
  || E'  -- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): refreshed once after a hand-made batch is laid; no configurable value.\n'
  || $n$  if coalesce(current_setting('lms.links_defer', true), '') = 'on' then return null; end if;$n$);
end $$;

-- a Regular batch made by hand: master-calendar dates, the picked week (each class with its trainer and room)
create or replace function public.regular_batch_create(p_group uuid, p_start date, p_week jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; v_first boolean; v_tr uuid; v_room uuid; v_id uuid; v_today date := (now() at time zone public.institution_tz())::date;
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
 update public.intake_batches set made_manually = true where id = v_id;
 perform set_config('lms.new_batch_week_regular', '', true);
 perform set_config('lms.new_regular_batch', '', true);
 perform set_config('lms.manual_batch', '', true);
 perform public.lms_audit('batch_made_manually', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'start', p_start, 'trainer', v_tr, 'room', v_room));
 return (select jsonb_build_object('batchId', b.id, 'name', b.name, 'start', b.start_date, 'end', b.end_date) from public.intake_batches b where b.id = v_id);
end $$;
revoke all on function public.regular_batch_create(uuid, date, jsonb) from public, anon;
grant execute on function public.regular_batch_create(uuid, date, jsonb) to authenticated;

-- the existing Regular batches with the old default name get R<n> (Regular), oldest first per intake side
-- rule-policy: technical regular-names-manual 2026-12-15 owner (REGULAR-NAMES-MANUAL): only the old default names are changed; no configurable value.
with s as (
 select b.id, row_number() over (partition by coalesce(b.group_id, p.group_id) order by (b.parallel_of is null) desc, b.created_at) n
   from public.intake_batches b left join public.intake_batches p on p.id = b.parallel_of
  where b.cohort_type = 'regular' and b.archived_at is null and coalesce(b.group_id, p.group_id) is not null)
update public.intake_batches b set name = 'R' || s.n || ' (Regular)'
  from s, public.cms_courses c, public.cohort_groups g
 where b.id = s.id and g.id = coalesce(b.group_id, (select p.group_id from public.intake_batches p where p.id = b.parallel_of)) and c.id = g.course_id
   and (b.name = public.intake_batch_label(c.code, g.calendar, 'regular') or b.name like public.intake_batch_label(c.code, g.calendar, 'regular') || ' – %');
