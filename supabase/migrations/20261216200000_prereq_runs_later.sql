-- PREREQ-RUNS-LATER (owner 2026-12-16: "it must have loader run for wait time and no error plz"; Add to batch for SLIT-2026-0290 with a new
-- Regular and a new PreReq batch failed with "That didn't work just now"). A rolled-back probe of the same save hit the 60 s limit: a PreReq
-- batch made in the save laid its run before EVERY future master unit start (prereq_master_sync, 224 runs) and the course's trainer / room
-- lists were refreshed for every class laid. Now the save lays only the student's own PreReq run; the side's other runs are queued and laid by
-- the next system tick (every 5 minutes, task prereq-runs-later); the course lists and each batch's room / trainer re-check run once at the
-- end of the save.
-- What a student or admin sees does not change: the student's own run and Regular classes are saved at once; the other (empty) runs follow.

do $$ begin
  if md5(pg_get_functiondef('public.student_place(uuid,date,uuid,uuid,uuid,text,jsonb)'::regprocedure)) <> '346b9ed72c296ecadcd42991562bc9ce'
     or md5(pg_get_functiondef('public.prereq_master_sync(text,text)'::regprocedure)) <> 'd310861e16a11232ef39b18bb9d91665'
     or md5(pg_get_functiondef('public.system_tick()'::regprocedure)) <> '140811467e8176a5df94d6998426cc45'
     or md5(pg_get_functiondef('public.class_sessions_resources_after_insert()'::regprocedure)) <> '6bcc1d576843e5f14941fa0b50ecefe1'
     or md5(pg_get_functiondef('public.soft_hold_follow_students()'::regprocedure)) <> '9773889efcbb5e9c4f47b0fa55539611' then
    raise exception 'PREREQ-RUNS-LATER: student_place, prereq_master_sync or system_tick changed since this migration was written; re-read them first.';
  end if;
end $$;

-- 1. the queue of course sides whose PreReq runs are laid by the system tick
create table public.prereq_side_sync_queue (
  course_id text not null,
  side text not null,
  queued_at timestamptz not null default now(),
  primary key (course_id, side)
);
comment on table public.prereq_side_sync_queue is 'Not AVETMISS. PREREQ-RUNS-LATER: course sides whose PreReq runs (one before every master unit start) are laid by the system tick, not in the save that made the PreReq batch.';
alter table public.prereq_side_sync_queue enable row level security;
revoke all on table public.prereq_side_sync_queue from public, anon, authenticated;

-- 2. prereq_master_sync queues the side while lms.prereq_sync_later is on (set by student_place); otherwise it lays the runs as before
alter function public.prereq_master_sync(text, text) rename to prereq_master_sync_core;

create function public.prereq_master_sync(p_course text, p_side text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
 -- rule-policy: technical prereq-runs-later 2026-12-16 owner (PREREQ-RUNS-LATER): inside a placement the side's other runs are laid by the next system tick; no configurable value.
 if coalesce(current_setting('lms.prereq_sync_later', true), '') = 'on' then
  insert into public.prereq_side_sync_queue(course_id, side) values (p_course, lower(p_side))
   on conflict (course_id, side) do update set queued_at = now();
  return jsonb_build_object('course', p_course, 'side', lower(p_side), 'queued', true);
 end if;
 return public.prereq_master_sync_core(p_course, p_side);
end $function$;
revoke all on function public.prereq_master_sync(text, text) from public, anon, authenticated;
grant execute on function public.prereq_master_sync(text, text) to service_role;

-- 3. the system tick lays the queued sides
create function public.prereq_sync_queue_run()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare q record; v_done integer := 0;
begin
 for q in select * from public.prereq_side_sync_queue order by queued_at loop
  delete from public.prereq_side_sync_queue where course_id = q.course_id and side = q.side;
  perform public.prereq_master_sync_core(q.course_id, q.side);
  v_done := v_done + 1;
 end loop;
 return jsonb_build_object('sides', v_done);
end $function$;
revoke all on function public.prereq_sync_queue_run() from public, anon, authenticated;
grant execute on function public.prereq_sync_queue_run() to service_role;

do $$ declare d text := pg_get_functiondef('public.system_tick()'::regprocedure); begin
  if position('when ''hr-holiday-sync''' in d) = 0 then raise exception 'PREREQ-RUNS-LATER: system_tick has no hr-holiday-sync branch.'; end if;
  execute replace(d, 'when ''hr-holiday-sync''', 'when ''prereq-runs-later'' then public.prereq_sync_queue_run()::text
        when ''hr-holiday-sync''');
end $$;
insert into public.system_tick_tasks(task, kind, enabled) values ('prereq-runs-later', 'tick', true) on conflict (task) do nothing;

-- 4. inside a placement the "holds no room / trainer" re-check of a batch is collected and run once per batch at the end (it ran once per
--    insert statement, 131 times in the probe)
create or replace function public.class_sessions_resources_after_insert()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v uuid;
begin
 -- OFF-BATCH-KEEPS-ROOMS: an empty batch's held classes come back as they were (a room / trainer let go stays empty: staff set it on the batch)
 if coalesce(current_setting('lms.restore_held', true), '') = 'on' then return null; end if;
 -- rule-policy: technical off-batch-keeps-rooms 2026-12-15 owner (OFF-BATCH-KEEPS-ROOMS): off batch keeps its classes; faster restore and move; no configurable value.
 for v in select distinct r.batch_id from new_rows r where not r.soft and r.status <> 'cancelled' and r.session_date >= current_date
            and (r.room_id is null or r.trainer_id is null) and r.batch_id is not null loop
  -- rule-policy: technical prereq-runs-later 2026-12-16 owner (PREREQ-RUNS-LATER): inside a placement the batch is re-checked once at the end; no configurable value.
  if coalesce(current_setting('lms.soft_sync_defer', true), '') = 'on' then
   if position(v::text in coalesce(current_setting('lms.soft_sync_ids', true), '')) = 0 then
    perform set_config('lms.soft_sync_ids', coalesce(nullif(current_setting('lms.soft_sync_ids', true), ''), '') || v::text || ',', true);
   end if;
  else
   perform public.batch_soft_sync(v);
  end if;
 end loop;
 return null;
end $function$;

create or replace function public.soft_hold_follow_students()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; v uuid;
begin
 for v in select distinct x from unnest(case tg_table_name
     when 'batch_students' then array[(n->>'batch_id')::uuid, (o->>'batch_id')::uuid]
     when 'lms_unit_students' then array[(n->>'batch_id')::uuid, (o->>'batch_id')::uuid]
     when 'intake_enrolments' then array[(n->>'home_cohort_id')::uuid, (o->>'home_cohort_id')::uuid]
     else array(select u.batch_id from public.intake_batch_units u where u.id in ((n->>'batch_id')::uuid, (o->>'batch_id')::uuid)) end) x
   where x is not null loop
  -- rule-policy: technical prereq-runs-later 2026-12-16 owner (PREREQ-RUNS-LATER): inside a placement the batch is re-checked once at the end; no configurable value.
  if coalesce(current_setting('lms.soft_sync_defer', true), '') = 'on' then
   if position(v::text in coalesce(current_setting('lms.soft_sync_ids', true), '')) = 0 then
    perform set_config('lms.soft_sync_ids', coalesce(nullif(current_setting('lms.soft_sync_ids', true), ''), '') || v::text || ',', true);
   end if;
  else
   perform public.batch_soft_sync(v);
  end if;
 end loop;
 return null;
end $function$;

-- 5. student_place: the same save, with the side's other runs queued and the course lists refreshed once at the end
alter function public.student_place(uuid, date, uuid, uuid, uuid, text, jsonb) rename to student_place_core;
revoke all on function public.student_place_core(uuid, date, uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.student_place_core(uuid, date, uuid, uuid, uuid, text, jsonb) to service_role;

create function public.student_place(p_enrolment uuid, p_start date, p_regular_batch uuid default null, p_room uuid default null,
  p_trainer uuid default null, p_reason text default null, p_options jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare r jsonb; v_course text; v_batch uuid;
begin
 perform set_config('lms.prereq_sync_later', 'on', true); -- kept to the end of the transaction, so a sync at commit is queued too
 perform set_config('lms.links_defer', 'on', true);
 perform set_config('lms.soft_sync_defer', 'on', true); perform set_config('lms.soft_sync_ids', '', true);
 r := public.student_place_core(p_enrolment, p_start, p_regular_batch, p_room, p_trainer, p_reason, p_options);
 perform set_config('lms.soft_sync_defer', '', true);
 for v_batch in select distinct x::uuid from unnest(string_to_array(current_setting('lms.soft_sync_ids', true), ',')) x where x <> '' loop
  perform public.batch_soft_sync(v_batch);
 end loop;
 perform set_config('lms.soft_sync_ids', '', true);
 perform set_config('lms.links_defer', '', true);
 select e.course_id into v_course from public.intake_enrolments e where e.id = nullif(r->>'enrolmentId', '')::uuid;
 if v_course is not null then
  perform public.course_trainers_refresh(v_course);
  perform public.course_locations_refresh(v_course);
 end if;
 return r;
end $function$;
revoke all on function public.student_place(uuid, date, uuid, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.student_place(uuid, date, uuid, uuid, uuid, text, jsonb) to authenticated, service_role;
