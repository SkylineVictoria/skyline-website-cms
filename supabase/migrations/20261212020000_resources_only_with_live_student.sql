-- RESOURCES-ONLY-WITH-LIVE-STUDENT (owner decisions 2026-12-12). Builds on BATCH-AT-FIRST-STUDENT (20261211270000) and NO-SHARING-LEFT (20261212010000).
-- A room or trainer is never booked unless it belongs to a batch with at least one In Progress (active) or Deferred student
-- (public.batch_holds_resources, the single test). No exception for any path: screens, jobs, the aXcelerate import, chat tools.
--  a) a future class / weekly time / unit run / preference without a batch, and course master weeks, intake units and PreReq classes,
--     hold no room or trainer; the class generators write none without such a batch.
--  b) the intake's own room (course_intakes.classroom_id) and trainers (intake_trainers) book nothing: busy checks count only a
--     class's own room and trainer, and intake_default_batch copies neither onto a batch.
--  c) the import has no bypass: an imported batch without such a student keeps no room or trainer on its future classes (reported).
--  d) a deleted allocation releases the batch like an ended one.
--  e) a release that fails stops the change (no more batch_off_when_empty_failed rows).
--  f) an archived batch holds nothing: refused, cleared when archived, skipped by the busy checks.
--  g) a saved preference (batch_resource_prefs) is kept only with such a student in the same change.
--  Rule 4: a student whose Qualification leaves In Progress / Deferred (or is archived) leaves their batches in that same change
--     (places and allocations ended, history kept in the audit log); the batch left without such a student turns off and releases.
-- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): busy means a live student's batch; no configurable value.

-- 1. The one guard, on every table that can hold a room or trainer (deferred: checked at commit, so a batch booked with its
--    first student in one change passes).
create or replace function public.batch_resources_need_student()
 returns trigger language plpgsql security definer set search_path = public as $function$
declare j jsonb; v_batch uuid; v_res boolean; v_live boolean := true; v_today date := public.course_intake_today();
begin
 execute format('select to_jsonb(t) from public.%I t where t.id = $1', tg_table_name) into j using new.id;
 if j is null then return null; end if;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 v_res := coalesce(j->>'room_id', j->>'classroom_id', j->>'trainer_id', j->>'default_trainer_id') is not null;
 if not v_res then return null; end if;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): only coming, not cancelled rows book anything; past rows are history.
 v_live := case tg_table_name
   when 'class_sessions' then j->>'status' <> 'cancelled' and (j->>'session_date')::date >= v_today
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   when 'intake_batch_units' then coalesce(j->>'status', '') <> 'cancelled' and coalesce((j->>'end_date')::date, v_today) >= v_today
   when 'batch_resource_prefs' then coalesce((j->>'to_date')::date, v_today) >= v_today
   when 'intake_units' then j->>'archived_at' is null and coalesce((j->>'end_date')::date, v_today) >= v_today
   else true end;
 if not coalesce(v_live, false) then return null; end if;
 v_batch := case when tg_table_name = 'intake_batches' then new.id
                 when tg_table_name in ('class_sessions', 'intake_class_times', 'batch_week_times', 'intake_batch_units', 'batch_resource_prefs') then (j->>'batch_id')::uuid end;
 if v_batch is null then
  raise exception 'A room or trainer is booked only through a batch with an In Progress or Deferred student; this % has no batch.', replace(tg_table_name, '_', ' ')
   using errcode = '23514', detail = tg_table_name || ' ' || new.id::text;
 end if;
 if exists (select 1 from public.intake_batches b where b.id = v_batch and b.archived_at is not null) then
  raise exception 'This batch is archived, so it holds no room or trainer.' using errcode = '23514', detail = tg_table_name || ' ' || new.id::text;
 end if;
 if not public.batch_holds_resources(v_batch) then
  raise exception 'This batch has no student, so it holds no room or trainer. Assign its first In Progress or Deferred student and pick them in the same step.'
   using errcode = '23514', detail = tg_table_name || ' ' || new.id::text;
 end if;
 return null;
end $function$;

drop trigger if exists intake_batches_resources_need_student on public.intake_batches;
create constraint trigger intake_batches_resources_need_student after insert or update of room_id, default_trainer_id, archived_at on public.intake_batches
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists intake_batch_units_need_student on public.intake_batch_units;
create constraint trigger intake_batch_units_need_student after insert or update of classroom_id, trainer_id, batch_id, status, end_date on public.intake_batch_units
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists batch_resource_prefs_need_student on public.batch_resource_prefs;
create constraint trigger batch_resource_prefs_need_student after insert or update of room_id, trainer_id, batch_id, to_date on public.batch_resource_prefs
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists prereq_classes_need_student on public.prereq_classes;
create constraint trigger prereq_classes_need_student after insert or update of room_id, trainer_id on public.prereq_classes
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists prereq_class_times_need_student on public.prereq_class_times;
create constraint trigger prereq_class_times_need_student after insert or update of room_id on public.prereq_class_times
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists course_master_weeks_need_student on public.course_master_weeks;
create constraint trigger course_master_weeks_need_student after insert or update of room_id, trainer_id on public.course_master_weeks
 deferrable initially deferred for each row execute function public.batch_resources_need_student();
drop trigger if exists intake_units_need_student on public.intake_units;
create constraint trigger intake_units_need_student after insert or update of trainer_id, end_date, archived_at on public.intake_units
 deferrable initially deferred for each row execute function public.batch_resources_need_student();

-- 2. Release clears every coming row of the batch (unit runs included); preferences stay as history and book nothing alone.
create or replace function public.batch_release_resources(p_batch uuid)
 returns integer language plpgsql security definer set search_path = public as $function$
-- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): the system's own change, as the cleanup below; no configurable value.
declare n integer := 0; k integer; v_today date := public.course_intake_today();
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_ovr text := coalesce(current_setting('lms.admin_override', true), '');
begin
 perform set_config('lms.master_sync', 'on', true); perform set_config('lms.admin_override', 'on', true);
 update public.class_sessions s set room_id = null, trainer_id = null
  -- rule-policy: technical student-holds-resources 2026-12-11 owner (STUDENT-HOLDS-RESOURCES): the future classes of the batch; no configurable value.
  where s.batch_id = p_batch and s.session_date >= v_today and s.status <> 'cancelled' and (s.room_id is not null or s.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 update public.intake_class_times t set room_id = null, trainer_id = null where t.batch_id = p_batch and (t.room_id is not null or t.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 update public.batch_week_times t set room_id = null, trainer_id = null where t.batch_id = p_batch and (t.room_id is not null or t.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): coming unit runs; no configurable value.
 update public.intake_batch_units u set classroom_id = null, trainer_id = null
  where u.batch_id = p_batch and coalesce(u.end_date, v_today) >= v_today and (u.classroom_id is not null or u.trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 update public.intake_batches b set room_id = null, default_trainer_id = null where b.id = p_batch and (b.room_id is not null or b.default_trainer_id is not null);
 get diagnostics k = row_count; n := n + k;
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.admin_override', v_ovr, true);
 if n > 0 then
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('resources_released_no_student', 'cohort', p_batch::text,
   jsonb_build_object('why', 'RESOURCES-ONLY-WITH-LIVE-STUDENT', 'rows', n));
 end if;
 return n;
end $function$;

-- 3. A batch without an In Progress / Deferred student releases and turns off; a failure stops the change (rule 4, gap e).
create or replace function public.batch_off_when_empty(p_batch uuid)
 returns void language plpgsql security definer set search_path = public as $function$
declare b public.intake_batches; v_n integer := 0;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
begin
 if p_batch is null then return; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null or public.batch_holds_resources(b.id) then return; end if;
 begin
  perform public.batch_release_resources(b.id);
  if b.archived_at is not null or not coalesce(b.is_active, true) then return; end if;
  perform set_config('lms.master_sync', 'on', true); -- the system's own change (REGULAR-MASTER-ONLY)
  perform set_config('lms.bulk_classes', 'on', true);  -- no go-live check per class (GO-LIVE-ONCE)
  with movable as (
   select s.* from public.class_sessions s
   -- rule-policy: technical batch-off-when-empty 2026-12-11 owner (BATCH-OFF-WHEN-EMPTY): a batch whose last student is gone is deactivated; no configurable value.
   where s.batch_id = b.id and s.session_date >= public.course_intake_today()
     and not exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id and a.class_date = s.session_date)
     and not exists (select 1 from public.class_session_changes c where c.session_id = s.id)
  ), held as (
   insert into public.class_sessions_on_hold(session_id, batch_id, session_date, session, held_by)
   select m.id, b.id, m.session_date, to_jsonb(m), auth.uid() from movable m
   on conflict (session_id) do nothing
   returning session_id
  )
  select count(*) into v_n from held;
  delete from public.class_sessions s using public.class_sessions_on_hold h where h.session_id = s.id and h.batch_id = b.id;
  update public.intake_batches set is_active = false, held_at = now() where id = b.id;
  perform set_config('lms.master_sync', v_sync, true);
  perform set_config('lms.bulk_classes', v_bulk, true);
  -- the system's own audit row (the change can come from a student's own step or a job, so not through lms_audit's staff check)
  insert into public.lms_audit_log(action, entity, entity_id, after) values ('batch_deactivated', 'cohort', b.id::text, jsonb_build_object('held', v_n, 'why', 'no In Progress or Deferred student'));
 exception when others then
  raise exception 'Batch % could not let its room and trainer go, so this change is not saved: %', coalesce(b.name, b.code, b.id::text), sqlerrm
   using errcode = '23514';
 end;
end $function$;

-- 4. Every way a student's last link to a batch can end (gap d): allocations ended or deleted, places archived / deleted / moved,
--    home batch changed, Qualification status or archive.
create or replace function public.batch_allocations_off_when_empty()
 returns trigger language plpgsql security definer set search_path = public as $function$
begin
 -- rule-policy: technical batch-off-when-empty 2026-12-11 owner (BATCH-OFF-WHEN-EMPTY): a batch whose last student is gone is deactivated; no configurable value.
 if tg_op = 'DELETE' or (old.allocation_status in ('active', 'suspended') and new.allocation_status not in ('active', 'suspended')) or new.batch_id is distinct from old.batch_id then
  perform public.batch_off_when_empty((select u.batch_id from public.intake_batch_units u where u.id = old.batch_id));
 end if;
 return null;
end $function$;
drop trigger if exists batch_allocations_off_when_empty on public.batch_allocations;
create constraint trigger batch_allocations_off_when_empty after update of allocation_status, batch_id or delete on public.batch_allocations
 deferrable initially deferred for each row execute function public.batch_allocations_off_when_empty();

drop trigger if exists intake_enrolments_off_when_empty on public.intake_enrolments;
create constraint trigger intake_enrolments_off_when_empty after delete or update of home_cohort_id, status, archived_at on public.intake_enrolments
 deferrable initially deferred for each row execute function public.intake_enrolments_off_when_empty();

-- Rule 4: leaving In Progress / Deferred takes the student out of their batches in the same change.
create or replace function public.live_student_leaves_batches()
 returns trigger language plpgsql security definer set search_path = public as $function$
declare v_batches uuid[]; v_b uuid; v_reason text;
begin
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): only In Progress or Deferred students stay in a batch; no configurable value.
 if new.status in ('active', 'deferred') and new.archived_at is null then return null; end if;
 select array_agg(distinct x) into v_batches from (
   select new.home_cohort_id x
   union all select s.batch_id from public.batch_students s where s.enrolment_id = new.id and s.archived_at is null
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): open allocations; no configurable value.
   union all select u.batch_id from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
              where a.enrolment_id = new.id and a.allocation_status in ('active', 'suspended')) y where x is not null;
 if v_batches is null then return null; end if;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 v_reason := 'Left the batch: Qualification ' || case when new.archived_at is not null then 'archived' else public.qualification_label(new.status) end;
 perform public.qualification_release_places(new.id, v_reason);
 if new.home_cohort_id is not null then
  insert into public.lms_audit_log(action, entity, entity_id, before, after, reason)
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  values ('home_batch_left', 'enrolment', new.id::text, jsonb_build_object('homeBatch', new.home_cohort_id), jsonb_build_object('status', new.status), v_reason);
  update public.intake_enrolments set home_cohort_id = null where id = new.id;
 end if;
 foreach v_b in array v_batches loop
  perform public.batch_off_when_empty(v_b);
 end loop;
 return null;
end $function$;
drop trigger if exists zz_live_student_leaves_batches on public.intake_enrolments;
create trigger zz_live_student_leaves_batches after update of status, archived_at on public.intake_enrolments
 for each row when (old.status is distinct from new.status or old.archived_at is distinct from new.archived_at)
 execute function public.live_student_leaves_batches();

-- 5. Archiving a batch lets everything go (gap f).
create or replace function public.intake_batches_archive_release()
 returns trigger language plpgsql security definer set search_path = public as $function$
begin
 perform public.batch_release_resources(new.id);
 return null;
end $function$;
drop trigger if exists intake_batches_archive_release on public.intake_batches;
create trigger intake_batches_archive_release after update of archived_at on public.intake_batches
 for each row when (old.archived_at is null and new.archived_at is not null) execute function public.intake_batches_archive_release();

-- 6. Busy checks count only a batch class's own trainer, never the batch default, the intake's trainers or an archived batch's class.
create or replace function public.session_trainer_ids_b(p_trainer uuid, p_batch uuid, p_unit text)
 returns uuid[] language sql stable security definer set search_path = public as $function$
  select case when p_trainer is null or exists (select 1 from public.intake_batches b where b.id = p_batch and b.archived_at is not null)
              then '{}'::uuid[] else array[p_trainer] end;
$function$;

-- 7. Rewritten functions (own room only; generators and the import write none without a live student; intake_default_batch copies nothing).
-- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
CREATE OR REPLACE FUNCTION public.batch_resources_set(p_batch uuid, p_room uuid, p_trainer uuid, p_scope text DEFAULT 'batch'::text, p_from date DEFAULT NULL::date, p_session uuid DEFAULT NULL::uuid, p_swap boolean DEFAULT false, p_reason text DEFAULT NULL::text, p_override boolean DEFAULT false, p_notify boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare b public.intake_batches; s record; v_x record; v_reason text; v_old uuid; v_n integer := 0; v_swaps jsonb := '[]'::jsonb; v_ids uuid[] := '{}';
 v_clash text[] := '{}'; v_clash_ids uuid[] := '{}'; v_why text; v_ov boolean := coalesce(p_override, false); v_r text := nullif(btrim(coalesce(p_reason, '')), '');
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can change rooms and trainers.' using errcode = '42501'; end if;
 if p_room is null and p_trainer is null then raise exception 'Choose a room or a trainer.' using errcode = '22023'; end if;
 if coalesce(p_scope, 'batch') not in ('class', 'from', 'batch') then raise exception 'Choose one class, from a date, or the whole batch.' using errcode = '22023'; end if;
 if v_ov and v_r is null then raise exception 'Give the reason for the override.' using errcode = '22023'; end if;
 perform set_config('lms.room_override', case when v_ov then 'on' else '' end, true); -- ROOM-SEATS-COURSES
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if p_scope = 'class' and exists (select 1 from public.class_sessions x where x.id = p_session and x.soft) then
  raise exception 'This class has no students: use Book now to hold a room and trainer for it.' using errcode = '23514';
 end if;
 for s in select * from public.batch_resources_targets(p_batch, coalesce(p_scope, 'batch'), p_from, p_session) loop
  if public.avetmiss_period_locked(s.session_date) then
   raise exception 'The class on % is inside a reported AVETMISS period and can''t be changed.', to_char(s.session_date, 'DD Mon YYYY') using errcode = '23514';
  end if;
  if p_room is not null and s.room_id is distinct from p_room then
   v_x := null;
   select x.id, x.room_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      and x.room_id = p_room limit 1;
   if v_x.id is not null and coalesce(p_swap, false) and s.room_id is not null then
    v_old := s.room_id;
    update public.class_sessions set room_id = null where id = s.id;
    v_reason := public.room_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null and not v_ov then raise exception 'Cannot swap on %: the other class cannot take this room (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    perform set_config('lms.admin_override', case when v_reason is not null then 'on' else '' end, true);
    update public.class_sessions set room_id = v_old, resources_manual = true where id = v_x.id;
    perform set_config('lms.admin_override', '', true);
    if v_reason is not null then v_clash := v_clash || ('Swap ' || to_char(s.session_date, 'DD Mon') || ': ' || v_reason); v_clash_ids := v_clash_ids || v_x.id; end if;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'room', v_old);
   end if;
   v_why := public.room_busy_reason(p_room, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    if not v_ov then
     raise exception 'The room is not free on % (%).%', to_char(s.session_date, 'DD Mon YYYY'), v_why,
       case when v_x.id is not null and s.room_id is not null then ' Tick Swap to exchange rooms with that class, or Override.' else ' Tick Override to book it anyway.' end using errcode = '23514';
    end if;
    v_clash := v_clash || ('Room ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id;
   end if;
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   perform set_config('lms.admin_override', case when v_why is not null then 'on' else '' end, true);
   update public.class_sessions set room_id = p_room, resources_manual = true where id = s.id;
   perform set_config('lms.admin_override', '', true);
  end if;
  if p_trainer is not null and s.trainer_id is distinct from p_trainer then
   v_x := null;
   select x.id, x.trainer_id, x.session_date, x.start_time, x.end_time into v_x from public.class_sessions x
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    where x.id <> s.id and x.session_date = s.session_date and x.status <> 'cancelled' and not x.soft and x.start_time < s.end_time and s.start_time < x.end_time
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      and p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) limit 1;
   if v_x.id is not null and coalesce(p_swap, false) and s.trainer_id is not null and v_x.trainer_id is not distinct from p_trainer then
    v_old := (select trainer_id from public.class_sessions where id = s.id);
    update public.class_sessions set trainer_id = null where id = s.id;
    v_reason := public.trainer_busy_reason(v_old, v_x.session_date, v_x.start_time, v_x.end_time, v_x.id);
    if v_reason is not null and not v_ov then raise exception 'Cannot swap on %: the other class cannot take this trainer (%).', to_char(s.session_date, 'DD Mon YYYY'), v_reason using errcode = '23514'; end if;
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    perform set_config('lms.admin_override', case when v_reason is not null then 'on' else '' end, true);
    update public.class_sessions set trainer_id = v_old, resources_manual = true where id = v_x.id;
    perform set_config('lms.admin_override', '', true);
    if v_reason is not null then v_clash := v_clash || ('Swap ' || to_char(s.session_date, 'DD Mon') || ': ' || v_reason); v_clash_ids := v_clash_ids || v_x.id; end if;
    v_swaps := v_swaps || jsonb_build_object('session', v_x.id, 'trainer', v_old);
   end if;
   v_why := public.trainer_busy_reason(p_trainer, s.session_date, s.start_time, s.end_time, s.id);
   if v_why is not null then
    if not v_ov then
     raise exception 'The trainer is not free on % (%).%', to_char(s.session_date, 'DD Mon YYYY'), v_why,
       case when v_x.id is not null and s.trainer_id is not null then ' Tick Swap to exchange trainers with that class, or Override.' else ' Tick Override to book them anyway.' end using errcode = '23514';
    end if;
    v_clash := v_clash || ('Trainer ' || to_char(s.session_date, 'DD Mon') || ': ' || v_why); v_clash_ids := v_clash_ids || s.id;
   end if;
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   perform set_config('lms.admin_override', case when v_why is not null then 'on' else '' end, true);
   update public.class_sessions set trainer_id = p_trainer, resources_manual = true where id = s.id;
   perform set_config('lms.admin_override', '', true);
  end if;
  v_ids := v_ids || s.id; v_n := v_n + 1;
 end loop;
 if v_n = 0 then raise exception 'No future class with students to change: use Book now for classes with no students yet.' using errcode = '23514'; end if;
 update public.intake_batches ib set
   -- BATCH-DEFAULT-FROM-COURSE: only a room / trainer still on the course (active) becomes the batch's own
   room_id = coalesce((select x.room_id from public.class_sessions x
      join public.course_default_rooms d on d.course_id = ib.course_id and d.room_id = x.room_id join public.classrooms r on r.id = x.room_id and r.is_active
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      where x.batch_id = p_batch and not x.soft and x.status <> 'cancelled' and x.session_date >= current_date group by x.room_id order by count(*) desc limit 1),
     -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
     case when exists (select 1 from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active where d.course_id = ib.course_id and d.room_id = ib.room_id) then ib.room_id end),
   default_trainer_id = coalesce((select x.trainer_id from public.class_sessions x
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      join public.course_trainers t on t.course_id = ib.course_id and t.staff_id = x.trainer_id and t.status = 'confirmed' join hr.staff_profiles sp on sp.id = x.trainer_id and sp.status = 'active'
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      where x.batch_id = p_batch and not x.soft and x.status <> 'cancelled' and x.session_date >= current_date group by x.trainer_id order by count(*) desc limit 1),
     -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
     case when exists (select 1 from public.course_trainers t join hr.staff_profiles sp on sp.id = t.staff_id and sp.status = 'active' where t.course_id = ib.course_id and t.staff_id = ib.default_trainer_id and t.status = 'confirmed') then ib.default_trainer_id end)
  where ib.id = p_batch;
 if v_ov and p_room is not null and not public.course_room_ok((select coalesce(b2.course_id, bi2.course_id) from public.intake_batches b2 left join public.course_intakes bi2 on bi2.id = b2.intake_id where b2.id = p_batch), p_room) then -- ROOM-SEATS-COURSES
  v_clash := v_clash || (coalesce((select name from public.classrooms where id = p_room), 'The room') || ' is not a room of this course');
 end if;
 if cardinality(v_clash) > 0 then
  insert into public.batch_overrides(batch_id, session_ids, kind, clashes, reason)
   values (p_batch, v_clash_ids, case when p_room is not null and p_trainer is null then 'room' when p_room is null then 'trainer' else 'class' end, v_clash[1:50], v_r);
 end if;
 perform public.lms_audit('batch_resources_set', 'cohort', p_batch::text, v_r, null,
   jsonb_build_object('scope', coalesce(p_scope, 'batch'), 'from', p_from, 'session', p_session, 'room', p_room, 'trainer', p_trainer, 'classes', v_n, 'swaps', v_swaps,
     'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:50]), 'notify', coalesce(p_notify, false)));
 perform set_config('lms.room_override', '', true); -- ROOM-SEATS-COURSES: the override covers this save only
 return jsonb_build_object('classes', v_n, 'sessionIds', to_jsonb(v_ids), 'swaps', v_swaps, 'override', cardinality(v_clash) > 0, 'clashes', to_jsonb(v_clash[1:20]));
end $function$
;

-- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
CREATE OR REPLACE FUNCTION public.class_reschedule_candidates(p_session uuid, p_reason text, p_limit integer DEFAULT 5)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.class_sessions; ci public.course_intakes; v_rules jsonb; v_reason jsonb; st jsonb; w record;
  v_out jsonb := '[]'::jsonb; v_tried jsonb := '[]'::jsonb; v_found int; v_why text; v_p text;
  v_len interval; v_room uuid; v_t time; v_d date; v_size int; v_days int[]; v_earliest time; v_latest time;
  r record; v_n int; v_per int; v_list jsonb; v_ok boolean;
begin
  select * into s from public.class_sessions where id = p_session;
  if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
  select * into ci from public.course_intakes where id = s.intake_id;
  v_rules := public.class_reschedule_rules_for(ci.course_id);
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  select x into v_reason from jsonb_array_elements(v_rules->'reasons') x where x->>'key' = p_reason limit 1;
  if v_reason is null then raise exception 'Choose a reason.' using errcode = '22023'; end if;
  v_len := s.end_time - s.start_time;
  v_room := s.room_id;
  v_size := public.class_reschedule_group_size(s.intake_id);
  select * into w from public.class_reschedule_window(p_session);

  for st in select x from jsonb_array_elements(v_reason->'steps') x loop
    continue when not coalesce((st->>'on')::boolean, true);
    v_found := 0; v_why := null;
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    v_earliest := coalesce(nullif(st->>'earliest', '')::time, (public.rule_json('lms.reschedule_new_day_hours', '{"earliest":"08:00","latest":"21:00"}'::jsonb)->>'earliest')::time, '08:00');
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    v_latest := coalesce(nullif(st->>'latest', '')::time, (public.rule_json('lms.reschedule_new_day_hours', '{"earliest":"08:00","latest":"21:00"}'::jsonb)->>'latest')::time, '21:00');

    if st->>'type' = 'other_trainer' then
      if s.session_date < current_date + 1 then v_why := 'The class time has passed.';
      else
        for r in select p.id, btrim(p.first_name || ' ' || p.last_name) as name from hr.staff_profiles p
                  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                  where p.status = 'active' and not (p.id = any(array_remove(array[s.trainer_id], null)))
                    and (not coalesce((st->>'onlyCourseTrainers')::boolean, true) or p.id in (
                      select t.staff_id from public.intake_trainers t join public.course_intakes c2 on c2.id = t.intake_id where c2.course_id = ci.course_id
                      union select u.trainer_id from public.intake_units u where u.unit_id = s.unit_id and u.trainer_id is not null))
                  order by 2 loop
          exit when v_found >= p_limit;
          v_p := public.class_reschedule_problem(s.id, s.session_date, s.start_time, s.end_time, s.room_id, r.id);
          if v_p is null then
            v_found := v_found + 1;
            v_out := v_out || jsonb_build_object('step', 'other_trainer', 'date', s.session_date, 'start', s.start_time, 'end', s.end_time,
              'roomId', s.room_id, 'trainerId', r.id, 'trainerName', r.name);
          else v_why := coalesce(v_why, v_p); end if;
        end loop;
        if v_found = 0 then v_why := coalesce('No other trainer free: ' || v_why, 'No other trainer for this course.'); end if;
      end if;

    elsif st->>'type' = 'other_room' then
      if s.session_date < current_date + 1 then v_why := 'The class time has passed.';
      else
        for r in select c.id, c.name, c.capacity from public.classrooms c
                  where c.is_active and c.id is distinct from v_room
                    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                    and (coalesce(st->>'minSeats', 'group') <> 'group' or c.capacity is null or c.capacity >= v_size)
                  order by c.capacity nulls last, c.name loop
          exit when v_found >= p_limit;
          v_p := public.class_reschedule_problem(s.id, s.session_date, s.start_time, s.end_time, r.id, s.trainer_id);
          if v_p is null then
            v_found := v_found + 1;
            v_out := v_out || jsonb_build_object('step', 'other_room', 'date', s.session_date, 'start', s.start_time, 'end', s.end_time,
              'roomId', r.id, 'trainerId', s.trainer_id);
          else v_why := coalesce(v_why, v_p); end if;
        end loop;
        if v_found = 0 then v_why := coalesce('No other room free: ' || v_why, 'No other room with enough seats.'); end if;
      end if;

    elsif st->>'type' = 'same_day_other_time' then
      if s.session_date < current_date + 1 then v_why := 'The class day has passed.';
      else
        -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
        for v_t in select g::time from generate_series(s.session_date + v_earliest, s.session_date + (v_latest - v_len), make_interval(mins => public.rule_int('lms.reschedule_search_time_increment', 30))) g
                    where not (g::time < s.end_time and s.start_time < g::time + v_len)
                    order by abs(extract(epoch from (g::time - s.start_time))) loop
          exit when v_found >= p_limit;
          v_p := public.class_reschedule_problem(s.id, s.session_date, v_t, v_t + v_len, s.room_id, s.trainer_id);
          if v_p is null then
            v_found := v_found + 1;
            v_out := v_out || jsonb_build_object('step', 'same_day_other_time', 'date', s.session_date, 'start', v_t, 'end', v_t + v_len,
              'roomId', s.room_id, 'trainerId', s.trainer_id);
          else v_why := coalesce(v_why, v_p); end if;
        end loop;
        if v_found = 0 then v_why := coalesce('No free time that day: ' || v_why, 'No free time that day.'); end if;
      end if;

    elsif st->>'type' = 'another_day' then
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      v_days := coalesce((select array_agg(d::int) from jsonb_array_elements_text(st->'days') d), (select array_agg(x::int) from jsonb_array_elements_text(public.lms_reschedule_weekdays()) x));
      for v_d in select g::date from generate_series(w.from_date,
                    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                    least(w.to_date, s.session_date + coalesce((st->>'withinDays')::int, public.rule_int('lms.reschedule_new_day_search_days', 14))), interval '1 day') g
                  where g::date <> s.session_date and extract(dow from g)::int = any(v_days)
                  order by (g::date < s.session_date), abs(g::date - s.session_date) loop
        exit when v_found >= p_limit;
        v_ok := false;
        for v_t in select s.start_time union all
                   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                   select g::time from generate_series(v_d + v_earliest, v_d + (v_latest - v_len), make_interval(mins => public.rule_int('lms.reschedule_search_time_increment', 30))) g where g::time <> s.start_time loop
          v_p := public.class_reschedule_problem(s.id, v_d, v_t, v_t + v_len, s.room_id, s.trainer_id);
          if v_p is null then
            v_found := v_found + 1; v_ok := true;
            v_out := v_out || jsonb_build_object('step', 'another_day', 'date', v_d, 'start', v_t, 'end', v_t + v_len,
              'roomId', s.room_id, 'trainerId', s.trainer_id);
            exit;
          else v_why := coalesce(v_why, v_p); end if;
        end loop;
      end loop;
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      if v_found = 0 then v_why := coalesce('No free day: ' || v_why, 'No allowed day before the unit ends.'); end if;

    elsif st->>'type' = 'join_other_intake' then
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      if v_size > coalesce((st->>'maxExtraSeats')::int, public.rule_int('lms.reschedule_join_extra_seats', 6)) then v_why := format('This group has %s students, more than the %s extra seats allowed.', v_size, coalesce((st->>'maxExtraSeats')::int, public.rule_int('lms.reschedule_join_extra_seats', 6)));
      else
        for r in select x.*, public.intake_group_name(x.intake_id) as group_name,
                        coalesce(x.room_id, c2.classroom_id) as join_room,
                        coalesce(x.trainer_id, (public.session_trainer_ids(null, x.intake_id, x.unit_id))[1]) as join_trainer,
                        -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                        coalesce((select capacity from public.classrooms where id = coalesce(x.room_id, c2.classroom_id)), c2.capacity) as seats,
                        public.class_reschedule_group_size(x.intake_id)
                          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                          + coalesce((select sum(public.class_reschedule_group_size(j.intake_id)) from public.class_sessions j where j.joined_session_id = x.id), 0) as taken
                   from public.class_sessions x join public.course_intakes c2 on c2.id = x.intake_id
                  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                  where x.unit_id = s.unit_id and x.intake_id <> s.intake_id and x.status = 'scheduled' and x.joined_session_id is null
                    and x.session_date between w.from_date and w.to_date
                  order by x.session_date, x.start_time loop
          exit when v_found >= p_limit;
          if r.seats is not null and r.seats - r.taken < v_size then v_why := coalesce(v_why, 'Not enough free seats in the other classes.'); continue; end if;
          v_p := public.class_reschedule_problem(s.id, r.session_date, r.start_time, r.end_time, r.join_room, r.join_trainer, r.id);
          if v_p is null then
            v_found := v_found + 1;
            v_out := v_out || jsonb_build_object('step', 'join_other_intake', 'date', r.session_date, 'start', r.start_time, 'end', r.end_time,
              'roomId', r.join_room, 'trainerId', r.join_trainer, 'joinSessionId', r.id, 'joinGroup', r.group_name,
              'freeSeats', case when r.seats is null then null else r.seats - r.taken end);
          else v_why := coalesce(v_why, v_p); end if;
        end loop;
        if v_found = 0 then v_why := coalesce('No other intake class fits: ' || v_why, 'No other intake has a class of this unit before it ends.'); end if;
      end if;

    elsif st->>'type' = 'spread' then
      v_list := '[]'::jsonb; v_n := 0;
      for r in select x.* from public.class_sessions x
                -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                where x.intake_id = s.intake_id and x.unit_id = s.unit_id and x.id <> s.id and x.status = 'scheduled'
                  and x.joined_session_id is null and x.session_date between w.from_date and w.to_date
                -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                order by x.session_date, x.start_time limit coalesce((st->>'maxClasses')::int, (public.rule_json('lms.reschedule_spread_limits', '{"addAt":"end","classes":4,"extraMinutes":60}'::jsonb)->>'classes')::int, 4) loop
        v_n := v_n + 1;
        v_list := v_list || jsonb_build_object('id', r.id, 'date', r.session_date, 'start', r.start_time, 'end', r.end_time,
          'roomId', r.room_id, 'trainerId', r.trainer_id);
      end loop;
      if v_n = 0 then v_why := 'No later classes of this unit to add time to.';
      else
        -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
        v_per := (ceil(extract(epoch from v_len) / 60 / v_n / greatest(public.rule_int('lms.reschedule_spread_step_minutes', 15), 1)) * greatest(public.rule_int('lms.reschedule_spread_step_minutes', 15), 1))::int;
        -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
        if v_per > coalesce((st->>'maxExtraMinutes')::int, (public.rule_json('lms.reschedule_spread_limits', '{"addAt":"end","classes":4,"extraMinutes":60}'::jsonb)->>'extraMinutes')::int, 60) then
          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
          v_why := format('It would add %s minutes to each of %s classes, more than the %s allowed.', v_per, v_n, coalesce((st->>'maxExtraMinutes')::int, (public.rule_json('lms.reschedule_spread_limits', '{"addAt":"end","classes":4,"extraMinutes":60}'::jsonb)->>'extraMinutes')::int, 60));
        else
          v_ok := true; v_why := null;
          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
          v_list := (select jsonb_agg(e || case when coalesce(st->>'addAt', public.rule_json('lms.reschedule_spread_limits', '{"addAt":"end","classes":4,"extraMinutes":60}'::jsonb)->>'addAt', 'end') = 'start'
                       -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                       then jsonb_build_object('newStart', ((e->>'start')::time - make_interval(mins => v_per)), 'newEnd', e->>'end')
                       -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                       else jsonb_build_object('newStart', e->>'start', 'newEnd', ((e->>'end')::time + make_interval(mins => v_per))) end)
                     from jsonb_array_elements(v_list) e);
          for r in select e from jsonb_array_elements(v_list) e loop
            -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
            v_p := public.class_reschedule_problem((r.e->>'id')::uuid, (r.e->>'date')::date, (r.e->>'newStart')::time, (r.e->>'newEnd')::time,
              nullif(r.e->>'roomId', '')::uuid, nullif(r.e->>'trainerId', '')::uuid);
            -- the later classes are inside the window already; only time clashes matter for them
            if v_p is not null and v_p not like 'The new date must%' then v_ok := false; v_why := v_p; exit; end if;
          end loop;
          if v_ok then
            v_found := 1;
            -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
            v_out := v_out || jsonb_build_object('step', 'spread', 'minutesEach', v_per, 'classes', v_list,
              'date', v_list->0->>'date', 'start', v_list->0->>'newStart', 'end', v_list->0->>'newEnd');
          end if;
        end if;
      end if;

    elsif st->>'type' = 'online' then
      if s.session_date < current_date + 1 then v_why := 'The class time has passed.';
      elsif not coalesce((st->>'international')::boolean, false) and exists (
          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
          select 1 from public.intake_group_members m join public.enrollment_students es on es.id = m.person_id
           where m.intake_id = s.intake_id and m.person_kind = 'student' and m.active
             and nullif(btrim(es.nationality), '') is not null and es.nationality !~* '^austral') then
        v_why := 'The group has international students, who must be taught face to face.';
      else
        v_p := public.class_reschedule_problem(s.id, s.session_date, s.start_time, s.end_time, null, s.trainer_id);
        if v_p is null or v_p like 'The room%' then
          v_found := 1;
          v_out := v_out || jsonb_build_object('step', 'online', 'date', s.session_date, 'start', s.start_time, 'end', s.end_time,
            'roomId', null, 'trainerId', s.trainer_id);
        else v_why := v_p; end if;
      end if;
    end if;

    v_tried := v_tried || jsonb_build_object('step', st->>'type', 'found', v_found, 'why', case when v_found = 0 then v_why end);
  end loop;

  -- names for the screen
  v_out := coalesce((select jsonb_agg(c || jsonb_build_object(
      'roomName', (select name from public.classrooms where id = coalesce(nullif(c->>'roomId', '')::uuid, case when c->>'step' = 'online' then null else v_room end)),
      'trainerName', coalesce(c->>'trainerName', (select string_agg(btrim(p.first_name || ' ' || p.last_name), ', ')
          from hr.staff_profiles p where p.id = any(public.session_trainer_ids(nullif(c->>'trainerId', '')::uuid, s.intake_id, s.unit_id))))))
    from jsonb_array_elements(v_out) c), '[]'::jsonb);
  return jsonb_build_object('candidates', v_out, 'tried', v_tried, 'mode', v_rules #>> '{general,mode}', 'groupSize', v_size);
end $function$
;

CREATE OR REPLACE FUNCTION public.class_reschedule_slots(p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare
  s public.class_sessions; w record; v_len interval; d date; t time; e time; v_dow int; v_group int;
  v_rooms jsonb; v_trs jsonb; v_out jsonb := '[]'::jsonb; v_course text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.class_sessions where id = p_session;
  if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  if not (public.intake_group_can_manage() or public.class_reschedule_can(s.id)) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  v_course := coalesce((select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = s.batch_id),
    (select ci.course_id from public.course_intakes ci where ci.id = s.intake_id)); -- ROOM-SEATS-COURSES
  v_len := s.end_time - s.start_time;
  select * into w from public.class_reschedule_window(p_session);
  v_group := public.class_reschedule_group_size(s.intake_id);
  if v_len <= interval '0' or w.from_date is null or w.to_date is null or w.to_date < w.from_date then
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    return jsonb_build_object('from', w.from_date, 'to', w.to_date, 'minutes', 0, 'slots', '[]'::jsonb);
  end if;
  for d in select g::date from generate_series(w.from_date, least(w.to_date, w.from_date + 61), interval '1 day') g loop
    continue when not public.rto_is_teaching_day(d);
    v_dow := extract(dow from d)::int;
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    for t in select time '07:00' + make_interval(mins => 30 * k) from generate_series(0, 29) k loop
      exit when t + v_len > time '22:00' or t + v_len <= t;
      e := t + v_len;
      -- the intake already has a class then
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      continue when exists (select 1 from public.class_sessions x where x.session_date = d and x.id <> s.id and x.status <> 'cancelled'
        and x.intake_id = s.intake_id and x.start_time < e and t < x.end_time and x.joined_session_id is distinct from s.id);
      v_rooms := (select jsonb_agg(r.id order by r.name) from public.classrooms r
        where r.is_active and public.course_room_ok(v_course, r.id) and public.room_open_for(r.id, v_dow, t, e)
          and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and d between o.start_date and o.end_date)
          and (r.capacity is null or r.capacity >= v_group)
          and not exists (select 1 from public.class_sessions x join public.course_intakes ci on ci.id = x.intake_id
                           -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                           where x.session_date = d and x.id <> s.id and x.status <> 'cancelled' and x.start_time < e and t < x.end_time
                             and x.joined_session_id is distinct from s.id and not x.soft and x.room_id = r.id));
      continue when v_rooms is null;
      v_trs := (select jsonb_agg(p.id order by p.first_name, p.last_name) from hr.staff_profiles p
        -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
        where p.status = 'active' and public.trainer_open_for(p.id, v_dow, t, e)
          and not exists (select 1 from public.booking_time_off o where d between o.start_date and o.end_date
                           and (o.staff_id = p.id or (o.user_id is not null and o.user_id = public.trainer_booking_user(p.id))))
          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
          and not exists (select 1 from public.class_sessions x where x.session_date = d and x.id <> s.id and x.status <> 'cancelled'
                           and x.start_time < e and t < x.end_time and x.joined_session_id is distinct from s.id
                           and not x.soft and p.id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));
      continue when v_trs is null;
      -- the save's own check, for the first room and trainer
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      continue when public.class_reschedule_problem(s.id, d, t, e, (v_rooms->>0)::uuid, (v_trs->>0)::uuid) is not null;
      v_out := v_out || jsonb_build_object('date', d, 'start', to_char(t, 'HH24:MI'), 'end', to_char(e, 'HH24:MI'), 'rooms', v_rooms, 'trainers', v_trs);
    end loop;
  end loop;
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  return jsonb_build_object('from', w.from_date, 'to', w.to_date, 'minutes', extract(epoch from v_len)::int / 60, 'slots', v_out);
end $function$
;

CREATE OR REPLACE FUNCTION public.class_session_clash_ex(p_id uuid, p_intake uuid, p_unit text, p_room uuid, p_trainer uuid, p_date date, p_start time without time zone, p_end time without time zone, p_join uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_batch uuid; v_room uuid; v_tr uuid[]; c record; v_soft boolean;
begin
  v_batch := coalesce(nullif(current_setting('lms.batch_id', true), '')::uuid, (select x.batch_id from public.class_sessions x where x.id = p_id), public.intake_first_batch(p_intake)); v_room := coalesce(p_room, (select b.room_id from public.intake_batches b where b.id = v_batch), (select classroom_id from public.course_intakes where id = p_intake));
  v_tr := public.session_trainer_ids_b(p_trainer, v_batch, p_unit);
  v_soft := public.class_session_soft_x(v_batch, (select x.unit_batch_id from public.class_sessions x where x.id = p_id), p_unit, p_date);
  for c in select x.*, x.room_id as room, ci.course_id, public.intake_group_name(ci.id) as group_name
             from public.class_sessions x join public.course_intakes ci on ci.id = x.intake_id
            -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
            where x.session_date = p_date and x.id is distinct from p_id and x.status <> 'cancelled'
              and x.start_time < p_end and p_start < x.end_time
              and x.id is distinct from p_join
              and x.joined_session_id is distinct from p_id
              and (p_join is null or x.joined_session_id is distinct from p_join)
              and (x.batch_id is not distinct from v_batch or (not x.soft and not v_soft)) loop
    if c.batch_id = v_batch then return format('This batch already has a class on %s from %s to %s.', to_char(p_date, 'DD Mon YYYY'), to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'));
    elsif v_room is not null and c.room = v_room then
      return format('The room is already used on %s from %s to %s by %s (%s).', to_char(p_date, 'DD Mon YYYY'), to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'),
        c.group_name, (select code from public.cms_courses where id = c.course_id));
    elsif cardinality(v_tr) > 0 and public.session_trainer_ids_b(c.trainer_id, c.batch_id, c.unit_id) && v_tr then
      return format('The trainer already teaches on %s from %s to %s: %s (%s).', to_char(p_date, 'DD Mon YYYY'), to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'),
        c.group_name, (select code from public.cms_courses where id = c.course_id));
    end if;
  end loop;
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.course_room_candidates_x(p_course text, p_session_type text, p_date date, p_start time without time zone, p_end time without time zone, p_seats integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 with u as (select case when p_session_type = 'practical' then 'practical' else 'theory' end use_for),
 t as (
  select l.id location_id, l.name location_name,
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   case when k.status = 'confirmed' and k.is_main then 1 when k.status = 'confirmed' then 2 when k.status = 'suggested' then 3 else 4 end tier
  from public.locations l cross join u
  left join public.course_location_links k on k.location_id = l.id and k.course_id = p_course and k.use_for = u.use_for
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  where l.is_active and coalesce(k.status, '') <> 'removed'
    and (k.status is not null or l.kind = u.use_for
         -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
         or exists (select 1 from public.course_default_rooms d join public.classrooms dr on dr.id = d.room_id where d.course_id = p_course and dr.location_id = l.id)) -- COURSE-ROOMS-MANY
 )
 select coalesce(jsonb_agg(jsonb_build_object('roomId', r.id, 'name', r.name, 'locationId', t.location_id, 'locationName', t.location_name, 'tier', x.tier)
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   order by x.tier, r.capacity nulls last, r.sort nulls last, r.name), '[]'::jsonb)
 from t join public.classrooms r on r.location_id = t.location_id
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 cross join lateral (select case when exists (select 1 from public.course_default_rooms d where d.course_id = p_course and d.room_id = r.id) then 0 else t.tier end tier) x -- COURSE-ROOMS-MANY: the course's rooms first
 where r.is_active
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   and (p_course is null or exists (select 1 from public.course_default_rooms d3 where d3.course_id = p_course and d3.room_id = r.id and d3.status = 'confirmed')) -- ROOM-SEATS-COURSES
   and (p_seats is null or r.capacity is null or r.capacity >= p_seats)
   and public.room_open_for(r.id, extract(dow from p_date)::int, p_start, p_end)
   and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and p_date between o.start_date and o.end_date)
   and not exists (select 1 from public.class_sessions x2 left join public.course_intakes ci on ci.id = x2.intake_id
     -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
     where x2.session_date = p_date and x2.status <> 'cancelled' and not x2.soft
       and x2.start_time < p_end and p_start < x2.end_time and x2.room_id = r.id);
$function$
;

CREATE OR REPLACE FUNCTION public.prereq_class_clash(p_class uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pc public.prereq_classes; t record; g record;
begin
  select * into pc from public.prereq_classes where id = p_class;
  if pc.id is null then return null; end if;
  for t in select x.*, coalesce(x.room_id, pc.room_id) as room from public.prereq_class_times x where x.class_id = pc.id loop
    for g in select ct.*, ct.room_id as room, ci.id as gid, ci.course_id
               from public.intake_class_times ct join public.course_intakes ci on ci.id = ct.intake_id
              where ct.weekday = t.weekday and ct.start_time < t.end_time and t.start_time < ct.end_time
                -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                and coalesce(ci.end_date, ci.start_date) >= current_date and coalesce(ci.status, 'open') <> 'closed' loop
      if t.room is not null and g.room = t.room then
        return format('The Prerequisite class room is already used on %s %s-%s by %s (%s).', to_char(date '2024-01-01' + (t.weekday - 1), 'FMDay'),
          to_char(g.start_time, 'HH24:MI'), to_char(g.end_time, 'HH24:MI'), public.intake_group_name(g.gid), (select code from public.cms_courses where id = g.course_id));
      end if;
      if pc.trainer_id is not null and (g.trainer_id = pc.trainer_id or (g.trainer_id is null and (
            pc.trainer_id in (select staff_id from public.intake_trainers where intake_id = g.gid)
            or pc.trainer_id in (select trainer_id from public.intake_units where intake_id = g.gid and trainer_id is not null)))) then
        return format('The Prerequisite class trainer already teaches on %s %s-%s: %s (%s).', to_char(date '2024-01-01' + (t.weekday - 1), 'FMDay'),
          to_char(g.start_time, 'HH24:MI'), to_char(g.end_time, 'HH24:MI'), public.intake_group_name(g.gid), (select code from public.cms_courses where id = g.course_id));
      end if;
    end loop;
    if exists (select 1 from public.prereq_class_times o join public.prereq_classes op on op.id = o.class_id
                where op.id <> pc.id and o.weekday = t.weekday and o.start_time < t.end_time and t.start_time < o.end_time
                  and ((t.room is not null and coalesce(o.room_id, op.room_id) = t.room) or (pc.trainer_id is not null and op.trainer_id = pc.trainer_id))) then
      return 'Another course''s Prerequisite class uses the same room or trainer at that time.';
    end if;
  end loop;
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.resource_availability(p_kind text, p_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_name text; v_cap int; v_open jsonb;
begin
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 if not coalesce(public.admin_calendar_can(), false) then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if p_kind not in ('room', 'trainer') then raise exception 'Choose room or trainer' using errcode = '22023'; end if;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 if p_id is null or p_from is null or p_to is null or p_to < p_from or p_to - p_from > 93 then raise exception 'Choose up to 93 days' using errcode = '22023'; end if;
 if p_kind = 'room' then
  select r.name, r.capacity into v_name, v_cap from public.classrooms r where r.id = p_id;
  select coalesce(jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time), '[]')
   into v_open from public.booking_availability a where a.room_id = p_id;
 else
  select btrim(concat_ws(' ', p.first_name, p.last_name)) into v_name from hr.staff_profiles p where p.id = p_id;
  select coalesce(jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time), '[]')
   into v_open from public.booking_availability a where a.staff_id = p_id or (a.user_id is not null and a.user_id = public.trainer_booking_user(p_id));
 end if;
 if v_name is null then raise exception 'Not found' using errcode = 'P0002'; end if;
 return jsonb_build_object('kind', p_kind, 'id', p_id, 'name', v_name, 'capacity', v_cap,
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  'openHours', v_open, -- empty = open any time
  'days', coalesce((
   with cls as (
    select x.id, x.session_date d, x.start_time st, x.end_time et, x.soft, x.batch_id, b.name batch_name,
     case when b.cohort_type = 'prerequisite' then 'prereq' when b.cohort_type = 'catch_up' then 'catch_up'
          when lower(coalesce(b.calendar, '')) = 'voe' then 'voe' else 'coe' end kind,
     (select count(distinct z.e) from (select s.enrolment_id e from public.batch_students s where s.batch_id = x.batch_id and s.archived_at is null
        union select e.id from public.intake_enrolments e where e.home_cohort_id = x.batch_id and e.archived_at is null
          and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed')) z) students,
     x.room_id room_id, x.trainer_id
    from public.class_sessions x
    left join public.course_intakes ci on ci.id = x.intake_id
    left join public.intake_batches b on b.id = x.batch_id
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    where x.session_date between p_from and p_to and x.status <> 'cancelled'
      and case when p_kind = 'room' then x.room_id = p_id
               else p_id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) end
   ), ord as (
    select c.*, max(et) over (partition by d order by st, et rows between unbounded preceding and 1 preceding) prev_end from cls c
   ), isl as (
    select o.*, sum(case when prev_end is null or st >= prev_end then 1 else 0 end) over (partition by d order by st, et) blk from ord o
   ), blocks as (
    select d, blk, min(st) st, max(et) et, bool_and(soft) all_soft,
     jsonb_agg(jsonb_build_object('id', id, 'start', to_char(st, 'HH24:MI'), 'end', to_char(et, 'HH24:MI'), 'batchId', batch_id, 'batchName', batch_name,
       'kind', kind, 'students', students, 'tentative', soft, 'roomId', room_id, 'trainerId', trainer_id) order by soft, st) classes
    from isl group by d, blk
   ), days as (
    select d, jsonb_agg(jsonb_build_object('start', to_char(st, 'HH24:MI'), 'end', to_char(et, 'HH24:MI'),
      'state', case when all_soft then 'shared' else 'booked' end, 'classes', classes) order by st) blocks
    from blocks group by d
   )
   select jsonb_agg(jsonb_build_object('date', g::date,
     'timeOff', (select coalesce(nullif(t.note, ''), 'Time off') from public.booking_time_off t where g::date between t.start_date and t.end_date
                  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                  and case when p_kind = 'room' then t.room_id = p_id else (t.staff_id = p_id or (t.user_id is not null and t.user_id = public.trainer_booking_user(p_id))) end limit 1),
     'blocks', coalesce(dy.blocks, '[]'::jsonb)) order by g)
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   from generate_series(p_from, p_to, interval '1 day') g left join days dy on dy.d = g::date), '[]'::jsonb));
end $function$
;

CREATE OR REPLACE FUNCTION public.resource_slot_check_x(p_room uuid, p_trainer uuid, p_dates date[], p_start time without time zone, p_end time without time zone, p_ignore uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_clash date[]; v_soft boolean;
begin
 select coalesce(array_agg(d order by d), '{}') into v_clash from unnest(coalesce(p_dates, '{}')) d
  where (p_room is not null and (not public.room_open_for(p_room, extract(dow from d)::int, p_start, p_end)
          or exists (select 1 from public.booking_time_off o where o.room_id = p_room and d between o.start_date and o.end_date)
          or exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
                      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                      where x.session_date = d and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
                        and x.room_id = p_room and (p_ignore is null or x.batch_id is null or not x.batch_id = any (p_ignore)))))
     or (p_trainer is not null and p_ignore is null and not public.trainer_free_x(p_trainer, d, p_start, p_end))
     or (p_trainer is not null and p_ignore is not null and (
          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
          not exists (select 1 from hr.staff_profiles p where p.id = p_trainer and p.status = 'active')
          or not public.trainer_open_for(p_trainer, extract(dow from d)::int, p_start, p_end)
          or exists (select 1 from public.booking_time_off o where d between o.start_date and o.end_date
                      and (o.staff_id = p_trainer or (o.room_id is null and o.user_id is not null and o.user_id = public.trainer_booking_user(p_trainer))))
          -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
          or exists (select 1 from public.class_sessions x where x.session_date = d and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
                      and p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id)) and (x.batch_id is null or not x.batch_id = any (p_ignore)))));
 v_soft := exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   where x.session_date = any (coalesce(p_dates, '{}')) and x.status <> 'cancelled' and x.soft and x.start_time < p_end and p_start < x.end_time
     and (p_ignore is null or x.batch_id is null or not x.batch_id = any (p_ignore))
     and (x.room_id = p_room or p_trainer = any (public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 return jsonb_build_object('status', case when cardinality(v_clash) > 0 then 'clash' when v_soft then 'shared' else 'free' end,
   'clashDates', to_jsonb(v_clash[1:5]), 'clashCount', cardinality(v_clash));
end $function$
;

CREATE OR REPLACE FUNCTION public.room_busy_reason(p_room uuid, p_date date, p_start time without time zone, p_end time without time zone, p_except uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select case
  when not exists (select 1 from public.classrooms r where r.id = p_room and r.is_active) then 'Not an active room'
  when not public.room_open_for(p_room, extract(dow from p_date)::int, p_start, p_end) then 'Closed at this time'
  when exists (select 1 from public.booking_time_off o where o.room_id = p_room and p_date between o.start_date and o.end_date) then 'Unavailable on ' || to_char(p_date, 'DD Mon')
  else (select 'Booked: ' || coalesce(b.name, b.code, 'another class') || ', ' || to_char(x.session_date, 'DD Mon') || ' ' || to_char(x.start_time, 'HH24:MI')
          from public.class_sessions x left join public.intake_batches b on b.id = x.batch_id
         -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
         where x.session_date = p_date and x.status <> 'cancelled' and not x.soft and x.start_time < p_end and p_start < x.end_time
           and not exists (select 1 from public.intake_batches ab where ab.id = x.batch_id and ab.archived_at is not null)
           -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
           and x.room_id = p_room and x.id is distinct from p_except limit 1) end;
$function$
;

CREATE OR REPLACE FUNCTION public.room_free_x(p_room uuid, p_date date, p_start time without time zone, p_end time without time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select exists (select 1 from public.classrooms r where r.id = p_room and r.is_active)
   and public.room_open_for(p_room, extract(dow from p_date)::int, p_start, p_end)
   and not exists (select 1 from public.booking_time_off o where o.room_id = p_room and p_date between o.start_date and o.end_date)
   and not exists (select 1 from public.class_sessions x
                    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
                    where x.session_date = p_date and x.status <> 'cancelled' and not x.soft
                      and x.start_time < p_end and p_start < x.end_time
           and not exists (select 1 from public.intake_batches ab where ab.id = x.batch_id and ab.archived_at is not null) and x.room_id = p_room);
$function$
;

CREATE OR REPLACE FUNCTION public.rto_batch_clone(p_src uuid, p_intake uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.course_intakes; si public.course_intakes; ti public.course_intakes; v_new uuid; v_room uuid; v_src_room uuid; v_loc uuid; v_seats integer;
begin
 -- An intake is the class group: p_src is the source intake, p_intake the intake that gets the same group settings.
 select * into s from public.course_intakes where id = p_src;
 if s.id is null or not public.intake_has_group(s.id) then return null; end if;
 si := s;
 select * into ti from public.course_intakes where id = coalesce(p_intake, s.id);
 if ti.id is null then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('rto_batch_clone:' || ti.id::text, 0));
 -- the target intake already has its group (or is the source itself): never a second group
 if ti.id = si.id or public.intake_has_group(ti.id) then
  raise exception 'An intake is one class group: it already has its room, trainer and class times.' using errcode = '23505';
 end if;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 v_src_room := coalesce(s.classroom_id, (select x.room_id from public.intake_class_times x where x.intake_id = s.id and x.room_id is not null order by x.sort limit 1));
 select r.location_id into v_loc from public.classrooms r where r.id = v_src_room;
 v_seats := public.rto_batch_seats(s.id);
 select r.id into v_room from public.classrooms r
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 where r.is_active and coalesce(r.capacity, 0) > 0 and r.id is distinct from v_src_room
  and (v_loc is null or r.location_id is not distinct from v_loc)
  and not exists(
   select 1 from public.intake_class_times o
    join public.course_intakes oi on oi.id = o.intake_id
    join public.intake_class_times mine on mine.intake_id = s.id and mine.weekday = o.weekday and mine.start_time < o.end_time and o.start_time < mine.end_time
   where o.room_id = r.id and oi.id <> ti.id
    and oi.start_date <= coalesce(ti.end_date, 'infinity'::date) and coalesce(oi.end_date, 'infinity'::date) >= ti.start_date)
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 order by (r.capacity >= v_seats) desc, r.capacity desc, r.name limit 1;

 update public.course_intakes set classroom_id = v_room, class_days = s.class_days, start_time = s.start_time, end_time = s.end_time,
  capacity = s.capacity, updated_at = now()
 where id = ti.id;
 v_new := ti.id;
 insert into public.intake_trainers(intake_id, staff_id) select v_new, t.staff_id from public.intake_trainers t where t.intake_id = s.id on conflict do nothing;
 update public.intake_units nu set trainer_id = ou.trainer_id
 from public.intake_units ou
 where ou.intake_id = s.id and ou.trainer_id is not null and nu.intake_id = ti.id and nu.unit_id = ou.unit_id and nu.trainer_id is null;
 insert into public.intake_class_times(intake_id, weekday, slot, start_time, end_time, session_type, room_id, sort)
 select v_new, x.weekday, x.slot, x.start_time, x.end_time, x.session_type, v_room, x.sort from public.intake_class_times x where x.intake_id = s.id;
 perform public.rto_batch_sync_legacy(v_new);
 if exists(select 1 from public.intake_class_times where intake_id = v_new) and (coalesce(public.cms_is_rto_manager(), false) or public.rto_auto_placing()) then
  begin
   perform set_config('rto.course', ti.course_id, true);
   perform public.rto_class_sessions_generate(v_new);
  exception when others then
   raise warning 'rto_batch_clone: classes for the intake not generated: %', sqlerrm;
  end;
 end if;
 return v_new;
end $function$
;

CREATE OR REPLACE FUNCTION public.rto_busy_windows_from(p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_from date; v_to date; r jsonb;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 v_from := p_start; v_to := p_start + 1461;
 with x as (
  select s.id, s.session_date, s.start_time, s.end_time, s.room_id as room, array_remove(array[s.trainer_id], null) as trainers,
   public.intake_group_name(ci.id) as intake, (select code from public.cms_courses where id = ci.course_id) as course
  from public.class_sessions s join public.course_intakes ci on ci.id = s.intake_id
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  where s.status <> 'cancelled' and s.session_date between v_from and v_to),
 t as (select tr as id, extract(isodow from session_date)::int as weekday, start_time, end_time, min(session_date) as day, min(intake) as intake, min(course) as course
  from x cross join lateral unnest(x.trainers) as tr group by tr, extract(isodow from session_date), start_time, end_time),
 rm as (select room as id, extract(isodow from session_date)::int as weekday, start_time, end_time, min(session_date) as day, min(intake) as intake, min(course) as course
  from x where room is not null group by room, extract(isodow from session_date), start_time, end_time)
 select jsonb_build_object(
  'trainers', coalesce((select jsonb_object_agg(g.id::text, g.w) from (select id, jsonb_agg(jsonb_build_object('weekday', weekday, 'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'), 'day', day, 'intake', intake, 'course', course)) as w from t group by id) g), '{}'::jsonb),
  'rooms', coalesce((select jsonb_object_agg(g.id::text, g.w) from (select id, jsonb_agg(jsonb_build_object('weekday', weekday, 'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'), 'day', day, 'intake', intake, 'course', course)) as w from rm group by id) g), '{}'::jsonb))
 into r;
 return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.rto_intake_busy_windows(p_intake uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare i public.course_intakes; v_from date; v_to date; r jsonb;
begin
 if not coalesce(public.cms_is_staff(), false) then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 select * into i from public.course_intakes where id = p_intake;
 if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
 v_from := i.start_date; v_to := coalesce(i.end_date, i.start_date + 1461);
 with x as (
  select s.id, s.session_date, s.start_time, s.end_time, s.room_id as room, array_remove(array[s.trainer_id], null) as trainers,
   public.intake_group_name(ci.id) as intake, (select code from public.cms_courses where id = ci.course_id) as course
  from public.class_sessions s join public.course_intakes ci on ci.id = s.intake_id
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  where s.intake_id <> p_intake and s.status <> 'cancelled' and s.session_date between v_from and v_to),
 t as (select tr as id, extract(isodow from session_date)::int as weekday, start_time, end_time, min(session_date) as day, min(intake) as intake, min(course) as course
  from x cross join lateral unnest(x.trainers) as tr group by tr, extract(isodow from session_date), start_time, end_time),
 rm as (select room as id, extract(isodow from session_date)::int as weekday, start_time, end_time, min(session_date) as day, min(intake) as intake, min(course) as course
  from x where room is not null group by room, extract(isodow from session_date), start_time, end_time)
 select jsonb_build_object(
  'trainers', coalesce((select jsonb_object_agg(g.id::text, g.w) from (select id, jsonb_agg(jsonb_build_object('weekday', weekday, 'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'), 'day', day, 'intake', intake, 'course', course)) as w from t group by id) g), '{}'::jsonb),
  'rooms', coalesce((select jsonb_object_agg(g.id::text, g.w) from (select id, jsonb_agg(jsonb_build_object('weekday', weekday, 'start', to_char(start_time, 'HH24:MI'), 'end', to_char(end_time, 'HH24:MI'), 'day', day, 'intake', intake, 'course', course)) as w from rm group by id) g), '{}'::jsonb))
 into r;
 return r;
end $function$
;

CREATE OR REPLACE FUNCTION public.course_master_classes(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_st time; v_used numeric; v_intake public.course_intakes; v_from date; v_day date; v_left numeric; v_len numeric; v_created integer := 0; v_kept integer; v_end date; v_bstart date;
 v_short jsonb := '[]'::jsonb; u record; s record; v_was text := coalesce(current_setting('rto.course', true), '');
begin
 if not (coalesce(public.cms_is_rto_manager(), false) or public.rto_auto_placing()) then
  raise exception 'Only an RTO Manager can generate class sessions.' using errcode = '42501';
 end if;
 -- p_batch is the intake id (an intake is its class group)
 select i.* into v_intake from public.course_intakes i where i.id = p_batch;
 if not found then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if coalesce(current_setting('lms.gen_batch', true), '') = ''
    and (select count(*) from public.intake_batches gb where gb.intake_id = p_batch and gb.archived_at is null
          and exists (select 1 from public.intake_class_times gt where gt.batch_id = gb.id)) > 1 - coalesce(v_intake.ongoing, false)::integer then
  declare gb record; v_one jsonb; v_all jsonb := '{}'::jsonb; v_n integer := 0;
  begin
   for gb in select b.id, b.code from public.intake_batches b where b.intake_id = p_batch and b.archived_at is null
              and exists (select 1 from public.intake_class_times t where t.batch_id = b.id) order by b.sort, b.code loop
    perform set_config('lms.gen_batch', gb.id::text, true);
    begin
     v_one := public.course_master_classes(p_batch);
    exception when others then
     perform set_config('lms.gen_batch', '', true);
     raise;
    end;
    v_all := v_all || jsonb_build_object(gb.code, v_one);
    v_n := v_n + coalesce((v_one->>'created')::integer, 0);
   end loop;
   perform set_config('lms.gen_batch', '', true);
   return jsonb_build_object('created', v_n, 'batches', v_all,
     'short', coalesce((select jsonb_agg(x.value) from jsonb_each(v_all) e cross join lateral jsonb_array_elements(coalesce(e.value->'short', '[]'::jsonb)) x), '[]'::jsonb),
     'clashes', public.rto_class_session_clashes(p_batch),
     'endDate', (select max(cs.session_date) from public.class_sessions cs where cs.intake_id = p_batch));
  end;
 end if;

 if not exists (select 1 from public.intake_class_times where intake_id = p_batch and public.lms_gen_batch_ok(batch_id)) then
  raise exception 'Set the intake''s weekly class times first.' using errcode = '22023';
 end if;
 perform set_config('rto.course', v_intake.course_id, true);
 v_bstart := coalesce((select gb2.start_date from public.intake_batches gb2 where gb2.id::text = nullif(current_setting('lms.gen_batch', true), '')
    and exists (select 1 from public.intake_batch_units x where x.batch_id = gb2.id)), v_intake.start_date);
 v_from := case when exists (select 1 from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id)) then greatest(v_bstart, current_date) else v_bstart end;
 -- every planned class from today on is laid out again (the master may have moved earlier or later); past and hand-changed ones stay
 delete from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id) and not is_manual and session_date >= least(v_from, current_date);
 select count(*) into v_kept from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id);

 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 for u in select iu.unit_id, cu.code, iu.start_date, iu.end_date, coalesce(cu.slit_hours, cu.nominal_hours, iu.hours, 0)::numeric as hours,
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   (select m.hours_week from public.intake_units x2 join public.course_coe_units m on m.id = x2.master_unit_id
     -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
     where x2.intake_id = v_intake.id and x2.unit_id = iu.unit_id and x2.master_kind = 'coe' and m.block is not null limit 1) as hours_week
  from (select bu.unit_id, bu.start_date, bu.end_date, bu.sort, null::integer as hours from public.intake_batch_units bu
         where bu.batch_id::text = nullif(current_setting('lms.gen_batch', true), '')
        union all
        select x.unit_id, x.start_date, x.end_date, x.sort, x.hours from public.intake_units x where x.intake_id = v_intake.id
         and not exists (select 1 from public.intake_batch_units y where y.batch_id::text = nullif(current_setting('lms.gen_batch', true), ''))) iu
  join public.cms_course_units cu on cu.id = iu.unit_id order by iu.sort, iu.start_date loop
  -- hours already taught or fixed by hand come off the unit
  select u.hours - coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0) into v_left
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.unit_id = u.unit_id and c.status = 'scheduled';
  v_day := greatest(u.start_date, v_from);
  while v_left > 0 and v_day <= u.end_date loop
   if public.rto_is_teaching_day(v_day) then
    for s in select * from public.intake_class_times where intake_id = p_batch and public.lms_gen_batch_ok(batch_id) and weekday = extract(isodow from v_day)::integer order by start_time loop
     exit when v_left <= 0;
     v_st := null;
     if u.hours_week is null then
      continue when exists (select 1 from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.session_date = v_day and c.start_time = s.start_time);
     else
      -- MASTER-BLOCKS: a unit sharing a block starts where another unit's class in this slot ends, and stops at its hours a week
      select coalesce(max(c.end_time), s.start_time) into v_st from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id)
        and c.session_date = v_day and c.start_time >= s.start_time and c.start_time < s.end_time;
      continue when v_st >= s.end_time;
      select coalesce(sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0), 0) into v_used from public.class_sessions c
       -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
       where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.unit_id = u.unit_id and c.status = 'scheduled'
         and c.session_date >= date_trunc('week', v_day)::date and c.session_date < date_trunc('week', v_day)::date + 7;
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      exit when v_used >= u.hours_week - 0.01;
     end if;
     v_len := extract(epoch from (s.end_time - coalesce(v_st, s.start_time))) / 3600.0;
     if v_st is not null then v_len := least(v_len, u.hours_week - v_used, v_left); end if;
     insert into public.class_sessions(batch_id, intake_id, session_date, start_time, end_time, session_type, room_id, unit_id) values (s.batch_id, p_batch, v_day, coalesce(v_st, s.start_time), coalesce(v_st + make_interval(secs => round(v_len * 3600)::integer), s.end_time), s.session_type, case when s.batch_id is not null and public.batch_holds_resources(s.batch_id) then s.room_id end, u.unit_id);
     v_left := v_left - v_len; v_created := v_created + 1;
    end loop;
   end if;
   v_day := v_day + 1;
  end loop;
  -- a unit whose hours did not fit in what is left of its dates (holidays, or it has already begun)
  if v_left > 0.01 and u.end_date >= v_from then
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   v_short := v_short || jsonb_build_object('code', u.code, 'hoursShort', round(v_left, 1));
  end if;
 end loop;
 perform set_config('rto.course', v_was, true);
 select max(session_date) into v_end from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id);
 return jsonb_build_object('created', v_created, 'kept', v_kept, 'from', v_from, 'endDate', v_end, 'short', v_short,
  'clashes', public.rto_class_session_clashes(p_batch));
end $function$
;

CREATE OR REPLACE FUNCTION public.rto_class_sessions_generate(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare
 v_intake public.course_intakes; v_from date; v_day date; v_end date; v_fallback text;
 v_units text[] := '{}'; v_th numeric[] := '{}'; v_pr numeric[] := '{}'; v_as numeric[] := '{}';
 v_types text[]; v_left numeric; v_i int; v_pick int; v_len numeric; v_created int := 0; v_kept int; v_guard int := 0;
 u record; s record; k record;
begin
 if not (public.cms_is_rto_manager() or public.rto_auto_placing()) then raise exception 'Only an RTO Manager can generate class sessions.' using errcode = '42501'; end if;
 select i.* into v_intake from public.course_intakes i where i.id = p_batch;
 if not found then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if coalesce(current_setting('lms.gen_batch', true), '') = ''
    and (select count(*) from public.intake_batches gb where gb.intake_id = p_batch and gb.archived_at is null
          and exists (select 1 from public.intake_class_times gt where gt.batch_id = gb.id)) > 1 then
  declare gb record; v_one jsonb; v_all jsonb := '{}'::jsonb; v_n integer := 0;
  begin
   for gb in select b.id, b.code from public.intake_batches b where b.intake_id = p_batch and b.archived_at is null
              and exists (select 1 from public.intake_class_times t where t.batch_id = b.id) order by b.sort, b.code loop
    perform set_config('lms.gen_batch', gb.id::text, true);
    begin
     v_one := public.rto_class_sessions_generate(p_batch);
    exception when others then
     perform set_config('lms.gen_batch', '', true);
     raise;
    end;
    v_all := v_all || jsonb_build_object(gb.code, v_one);
    v_n := v_n + coalesce((v_one->>'created')::integer, 0);
   end loop;
   perform set_config('lms.gen_batch', '', true);
   return jsonb_build_object('created', v_n, 'batches', v_all,
     'short', coalesce((select jsonb_agg(x.value) from jsonb_each(v_all) e cross join lateral jsonb_array_elements(coalesce(e.value->'short', '[]'::jsonb)) x), '[]'::jsonb),
     'clashes', public.rto_class_session_clashes(p_batch),
     'endDate', (select max(cs.session_date) from public.class_sessions cs where cs.intake_id = p_batch));
  end;
 end if;

 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 if exists (select 1 from public.course_coe_timetables t where t.course_id = v_intake.course_id) then return public.course_master_classes(p_batch); end if; -- MASTER-STAGE2
 -- Term breaks of this course (and breaks for all courses) apply: rto_is_teaching_day reads rto.course.
 perform set_config('rto.course', v_intake.course_id, true);
 select array_agg(distinct session_type) into v_types from public.intake_class_times where intake_id = p_batch and public.lms_gen_batch_ok(batch_id);
 if v_types is null then raise exception 'Set the intake''s weekly class times first.' using errcode = '22023'; end if;
 v_fallback := case when 'theory' = any(v_types) then 'theory' when 'practical' = any(v_types) then 'practical' else 'assessment' end;

 -- Units in teaching order: the intake's unit schedule, else the course's active units. Hours: the accepted SLIT split,
 -- else 40 / 40 / 20 of the nominal hours (the same suggestion the Units page makes).
 for u in
  with ordered as (
   select cu.id, cu.code, cu.slit_hours, cu.theory_hours, cu.practical_hours, cu.assessment_hours, cu.nominal_hours, iu.sort as o
    from public.intake_units iu join public.cms_course_units cu on cu.id = iu.unit_id where iu.intake_id = v_intake.id
   union all
   select cu.id, cu.code, cu.slit_hours, cu.theory_hours, cu.practical_hours, cu.assessment_hours, cu.nominal_hours, cu.sort
    from public.cms_course_units cu
    where cu.course_id = v_intake.course_id and cu.is_active
     and not exists(select 1 from public.intake_units iu where iu.intake_id = v_intake.id))
  select id, coalesce(slit_hours, nominal_hours, 0) as total,
   coalesce(theory_hours, round(coalesce(nominal_hours, 0) * public.lms_hours_share('theoryPercent'))) as th,
   coalesce(practical_hours, round(coalesce(nominal_hours, 0) * public.lms_hours_share('practicalPercent'))) as pr,
   coalesce(assessment_hours, coalesce(nominal_hours, 0) - round(coalesce(nominal_hours, 0) * public.lms_hours_share('theoryPercent')) - round(coalesce(nominal_hours, 0) * public.lms_hours_share('practicalPercent'))) as asm
  from ordered order by o, code
 loop
  continue when u.total <= 0;
  v_units := v_units || u.id::text; v_th := v_th || u.th::numeric; v_pr := v_pr || u.pr::numeric; v_as := v_as || u.asm::numeric;
 end loop;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 if cardinality(v_units) = 0 then raise exception 'This intake has no units with hours. Set unit hours first.' using errcode = '22023'; end if;
 for v_i in 1..cardinality(v_units) loop
  if not 'practical' = any(v_types) then
   if v_fallback = 'theory' then v_th[v_i] := v_th[v_i] + v_pr[v_i]; else v_as[v_i] := v_as[v_i] + v_pr[v_i]; end if;
   v_pr[v_i] := 0;
  end if;
  if not 'assessment' = any(v_types) then
   if v_fallback = 'theory' then v_th[v_i] := v_th[v_i] + v_as[v_i]; else v_pr[v_i] := v_pr[v_i] + v_as[v_i]; end if;
   v_as[v_i] := 0;
  end if;
  if not 'theory' = any(v_types) then
   if v_fallback = 'practical' then v_pr[v_i] := v_pr[v_i] + v_th[v_i]; else v_as[v_i] := v_as[v_i] + v_th[v_i]; end if;
   v_th[v_i] := 0;
  end if;
 end loop;

 v_from := case when exists(select 1 from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id))
  then greatest(v_intake.start_date, current_date) else v_intake.start_date end;
 delete from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id) and not is_manual and session_date >= v_from;
 -- hours already taught or fixed by hand come off each unit
 for k in select unit_id, session_type, sum(extract(epoch from end_time - start_time) / 3600) as h
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id) and status = 'scheduled' and unit_id is not null group by 1, 2 loop
  v_i := array_position(v_units, k.unit_id);
  continue when v_i is null;
  if k.session_type = 'theory' then v_th[v_i] := v_th[v_i] - k.h;
  elsif k.session_type = 'practical' then v_pr[v_i] := v_pr[v_i] - k.h;
  else v_as[v_i] := v_as[v_i] - k.h; end if;
 end loop;
 select count(*) into v_kept from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id);

 v_day := v_from;
 loop
  v_left := 0;
  for v_i in 1..cardinality(v_units) loop
   v_left := v_left + greatest(v_th[v_i], 0) + greatest(v_pr[v_i], 0) + greatest(v_as[v_i], 0);
  end loop;
  exit when v_left <= 0;
  v_guard := v_guard + 1;
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  if v_guard > 1500 then raise exception 'These weekly class times cannot fit the unit hours within four years.' using errcode = '22023'; end if;
  if public.rto_is_teaching_day(v_day) then
   for s in select * from public.intake_class_times where intake_id = p_batch and public.lms_gen_batch_ok(batch_id) and weekday = extract(isodow from v_day)::int order by start_time loop
    continue when exists(select 1 from public.class_sessions c where c.intake_id = p_batch and public.lms_gen_batch_ok(c.batch_id) and c.session_date = v_day and c.start_time = s.start_time);
    v_pick := null;
    for v_i in 1..cardinality(v_units) loop
     if (s.session_type = 'theory' and v_th[v_i] > 0) or (s.session_type = 'practical' and v_pr[v_i] > 0)
      or (s.session_type = 'assessment' and v_as[v_i] > 0) then v_pick := v_i; exit; end if;
    end loop;
    continue when v_pick is null;
    v_len := extract(epoch from s.end_time - s.start_time) / 3600;
    if s.session_type = 'theory' then v_th[v_pick] := v_th[v_pick] - v_len;
    elsif s.session_type = 'practical' then v_pr[v_pick] := v_pr[v_pick] - v_len;
    else v_as[v_pick] := v_as[v_pick] - v_len; end if;
    insert into public.class_sessions(batch_id, intake_id, session_date, start_time, end_time, session_type, room_id, unit_id) values (s.batch_id, p_batch, v_day, s.start_time, s.end_time, s.session_type, case when s.batch_id is not null and public.batch_holds_resources(s.batch_id) then s.room_id end, v_units[v_pick])
     on conflict (batch_id, session_date, start_time) do nothing;
    v_created := v_created + 1;
   end loop;
  end if;
  v_day := v_day + 1;
 end loop;
 select max(session_date) into v_end from public.class_sessions where intake_id = p_batch and public.lms_gen_batch_ok(batch_id);
 return jsonb_build_object('created', v_created, 'kept', v_kept, 'from', v_from, 'endDate', v_end,
  'clashes', public.rto_class_session_clashes(p_batch));
end $function$
;

CREATE OR REPLACE FUNCTION public.intake_default_batch(p_intake uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v uuid; i public.course_intakes;
begin
  v := public.intake_first_batch(p_intake);
  if v is not null then return v; end if;
  select * into i from public.course_intakes where id = p_intake;
  if i.id is null then raise exception 'Intake not found' using errcode = 'P0002'; end if;
  insert into public.intake_batches (intake_id, code, name, room_id, capacity, default_trainer_id, sort)
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  values (i.id, 'B1', 'Batch 1', null, i.capacity, null, 1) -- RESOURCES-ONLY-WITH-LIVE-STUDENT: the intake's room / trainers are never copied onto a batch
  on conflict (intake_id, (lower(code))) do nothing;
  return coalesce(public.intake_first_batch(p_intake),
                  (select b.id from public.intake_batches b where b.intake_id = p_intake and lower(b.code) = 'b1'));
end $function$
;

CREATE OR REPLACE FUNCTION public.axcelerate_import_class(p_connection uuid, p_run uuid, p_actor uuid, p_rec jsonb, p_course text, p_units jsonb, p_trainer uuid, p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare  v_rel integer := 0;
 v_ax text := public.axcelerate_text(p_rec, 'INSTANCEID', 'ID');
  v_name text := left(coalesce(public.axcelerate_text(p_rec, 'NAME'), 'aXcelerate class ' || v_ax), 160);
  v_start date := public.axcelerate_date(p_rec->>'STARTDATE'); v_end date := public.axcelerate_date(p_rec->>'FINISHDATE');
  -- rule-policy: technical axcelerate-import-class 2026-12-05 owner (IMPORT-CALENDARS-2Y): the class's seats as aXcelerate lists them; carried over unchanged, no configurable value.
  v_cap int := nullif(regexp_replace(coalesce(p_rec->>'MAXPARTICIPANTS', ''), '[^0-9]', '', 'g'), '')::int;
  v_load text; v_campus text; l public.axcelerate_links; v_id uuid; v_ongoing uuid; v_batch uuid; u jsonb; v_bu uuid; n_units int := 0;
  v_warn jsonb := '[]'::jsonb; v_w text; v_was text := coalesce(current_setting('rto.auto_place', true), ''); v_action text := 'updated';
  v_ustart date; v_uend date; v_old uuid; v_mb uuid; v_mc integer;
begin
  if v_ax is null then raise exception 'The class has no aXcelerate instance ID' using errcode = '22023'; end if;
  if p_course is null then raise exception 'The class % has no course', v_name using errcode = '22023'; end if;
  perform public.axcelerate_importing(p_actor);
  if public.axcelerate_is_skipped(p_connection, 'class', v_ax) then return public.axcelerate_outcome('skipped', null); end if;
  -- AXCELERATE-SIDE-FROM-STUDENT: while a student is imported, the side built and offered is the student's own (their visa); the class
  -- name is never read.
  if exists (select 1 from public.axcelerate_run_students rs where rs.run_id = p_run) then
   -- rule-policy: regulatory axcelerate-side-from-student 2026-12-06 owner (AXCELERATE-SIDE-FROM-STUDENT): the student's visa decides CoE / VoE (Student Visa = CoE); fixed, no configurable value.
   perform set_config('axcelerate.class_side', coalesce(public.axcelerate_run_calendar(p_run), 'coe'), true);
   delete from public.course_calendar_sides_off o where o.course_id = p_course and o.calendar = current_setting('axcelerate.class_side', true);
  end if;
  -- IMPORT-WAITS-FOR-SETUP: nothing is made for a course whose setup is not finished
  if not coalesce(public.course_setup_complete(p_course), false) then
   -- IMPORT-CALENDARS-BEFORE-SETUP (owner 2026-12-05): a course whose master calendars the admin asked for (Import centre > Master
   -- calendars, or Yes to a new course's setup) gets them from this class's unit dates first: the setup needs them, so they cannot wait
   -- for it. The builder makes only a calendar the course has not got (never overwrites one).
   if public.axcelerate_course_setup_allowed(p_course) then
     v_w := public.axcelerate_course_calendars(p_connection, p_run, p_actor, p_course, v_ax, p_units);
   end if;
   if not coalesce(public.course_setup_complete(p_course), false) then
     return public.axcelerate_outcome('skipped', null, jsonb_build_object('reason',
       coalesce('The course setup is not finished: ' || nullif(array_to_string(public.course_setup_gaps(p_course), ' '), '') || ' Its students wait for the setup, then join its intake.',
                'The course setup is not finished: its students wait for the setup, then join its intake.'),
       'calendars', jsonb_build_object('coe', exists (select 1 from public.course_coe_units x where x.course_id = p_course),
                                       'voe', exists (select 1 from public.course_voe_units x where x.course_id = p_course)),
       'warnings', coalesce(to_jsonb(v_w), '[]'::jsonb)));
   end if;
  end if;
  select min(public.axcelerate_date(x->>'start')), max(public.axcelerate_date(x->>'end')) into v_ustart, v_uend
    from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) x;
  v_start := coalesce(v_start, v_ustart);
  if v_start is null then raise exception 'The class % has no start date', v_name using errcode = '22023'; end if;
  v_end := greatest(coalesce(v_end, v_uend, v_start), v_start, coalesce(v_uend, v_start));
  select case when coalesce(nullif(btrim(cricos), ''), cricos_course_code) is not null then 'coe' else 'voe' end
    into v_load from public.cms_courses where id = p_course;
  v_load := coalesce(v_load, 'voe');
  -- AXCELERATE-SIDE-FROM-STUDENT: the class name is not read; the student's side (below) wins, else the course's own default.
  v_load := coalesce((select x[1] from (select public.axcelerate_course_calendars_chosen(p_course) x) y where cardinality(x) = 1), public.axcelerate_run_calendar(p_run), v_load); -- AXCELERATE-STUDENT-CALENDAR: the student's CoE / VoE
  select left(name, 200) into v_campus from public.locations where id = p_location;
  perform set_config('rto.auto_place', 'on', true);

  select id into v_ongoing from public.course_intakes where course_id = p_course and lower(study_load) = v_load and ongoing and archived_at is null;
  l := public.axcelerate_link_find(p_connection, 'class', v_ax);
  if l.id is not null then
    select id into v_id from public.course_intakes where id = l.target_id::uuid and course_id = p_course;
    if v_id is null then delete from public.axcelerate_links where id = l.id; l := null; end if;
  end if;
  if v_id is not null and v_ongoing is null then
    -- The intake imported earlier for this class becomes the course's ongoing intake (same records, no end date).
    -- rule-policy: technical axcelerate-import-class 2026-12-05 owner (IMPORT-CALENDARS-2Y): the imported class becomes the ongoing intake; carried over unchanged, no configurable value.
    update public.course_intakes set ongoing = true, end_date = null, capacity = null, status = 'open', study_load = v_load,
           name = public.course_intake_ongoing_name(p_course), label = left(coalesce(public.course_intake_ongoing_name(p_course), label), 80),
           start_date = least(start_date, v_start), campus = coalesce(v_campus, campus), updated_at = now(), updated_by = p_actor
     where id = v_id;
    v_ongoing := v_id;
  elsif v_id is not null and v_id <> v_ongoing then
    v_warn := v_warn || to_jsonb(format('The class was imported earlier as its own intake (%s); its batch is now in the course''s ongoing intake. Move its students on the Intakes page.',
      (select coalesce(name, label) from public.course_intakes where id = v_id)));
  end if;
  if v_ongoing is null then
    v_ongoing := public.course_ongoing_intake(p_course, v_load, v_start, p_actor);
    v_action := 'created';
  end if;
  v_id := v_ongoing;
  update public.course_intakes set campus = coalesce(campus, v_campus), start_date = least(start_date, v_start), updated_at = now()
   where id = v_id and (campus is null or start_date > v_start);
  -- The intakes Skyline made for later repetitions of this course (one intake each) become batches of the ongoing intake.
  for v_old in select ci.id from public.course_intakes ci where ci.course_id = p_course and lower(ci.study_load) = v_load and not ci.ongoing
                 and ci.auto_created and ci.archived_at is null order by ci.start_date loop
    select max(master_cycle) into v_mc from public.intake_units where intake_id = v_old;
    v_mb := public.rto_intake_merge(v_old, v_id, p_actor);
    if v_mb is not null then
      if v_mc is not null then
        perform public.axcelerate_link_save(p_connection, p_run, 'batch', 'cycle:' || p_course || ':' || v_load || ':' || v_mc, 'public.intake_batches', v_mb::text,
          jsonb_build_object('mergedIntake', v_old, 'cycle', v_mc));
      end if;
      v_warn := v_warn || to_jsonb(format('The intake Skyline made for a later repetition was merged into the ongoing intake as batch %s.',
        (select code from public.intake_batches where id = v_mb)));
    end if;
  end loop;

  v_batch := public.axcelerate_batch_ensure(p_connection, p_run, p_actor, v_id, v_ax, v_name, v_start, v_end, v_cap, p_trainer);
  for u in select * from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) loop
    v_bu := public.axcelerate_batch_unit(v_batch, u->>'unitId', coalesce(public.axcelerate_date(u->>'start'), v_start),
      greatest(coalesce(public.axcelerate_date(u->>'end'), v_end), coalesce(public.axcelerate_date(u->>'start'), v_start)),
      coalesce(nullif(u->>'order', '')::int, 0) + n_units + 1, p_trainer);
    if v_bu is not null then
      perform public.axcelerate_link_save(p_connection, p_run, 'class_unit', v_ax || ':' || (u->>'unitId'), 'public.intake_batch_units', v_bu::text, u);
      n_units := n_units + 1;
    end if;
  end loop;
  -- The class's own dates stay on the batch (its units may start before or end after the class dates aXcelerate lists).
  update public.intake_batches set start_date = least(start_date, v_start), end_date = greatest(end_date, v_end) where id = v_batch;
  update public.course_intakes set start_date = (select min(start_date) from public.intake_batches where intake_id = v_id and archived_at is null)
   where id = v_id and start_date > (select min(start_date) from public.intake_batches where intake_id = v_id and archived_at is null);
  if p_trainer is not null then
    insert into public.intake_trainers(intake_id, staff_id, batch_id) values (v_id, p_trainer, v_batch) on conflict do nothing;
  end if;
  perform public.axcelerate_link_save(p_connection, p_run, 'class', v_ax, 'public.course_intakes', v_id::text, p_rec);
  v_w := public.axcelerate_unit_hours(p_course);
  if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  -- The course's CoE and VoE calendars from the class's unit dates (10 cycles; the intake's own units follow the current cycle).
  v_w := public.axcelerate_course_calendars(p_connection, p_run, p_actor, p_course, v_ax, p_units);
  if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  v_w := public.axcelerate_batch_timetable(v_batch, p_trainer, p_actor);
  if v_w is not null then v_warn := v_warn || to_jsonb(v_w); end if;
  -- RESOURCES-ONLY-WITH-LIVE-STUDENT (owner 2026-12-12): the imported batch keeps a room / trainer on its future classes only with an
  -- In Progress or Deferred student; otherwise they are saved without one (past classes stay as imported) and reported.
  if not public.batch_holds_resources(v_batch) then
    v_rel := public.batch_release_resources(v_batch);
    if v_rel > 0 then
      v_warn := v_warn || to_jsonb(format('Batch %s has no In Progress or Deferred student yet, so its future classes were saved without a room or trainer (%s rows). They are given when a student is placed.',
        (select code from public.intake_batches where id = v_batch), v_rel));
    end if;
  end if;
  perform set_config('rto.auto_place', v_was, true);
  return public.axcelerate_outcome(v_action, v_id::text,
    jsonb_build_object('units', n_units, 'resourcesReleased', coalesce(v_rel, 0), 'batch', v_batch, 'batchCode', (select code from public.intake_batches where id = v_batch), 'warnings', v_warn));
end $function$
;

-- Rule 4 also for planning: the scheduling engine plans only In Progress students into unit runs (was Tentative too).
CREATE OR REPLACE FUNCTION public.scheduling_run_internal(p_enrolment uuid, p_trigger text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
 e record; v_today date := public.course_intake_today(); v_floor date; v_pass integer := 0; v_changed boolean := true;
 u record; v_done boolean; v_blocked boolean; v_earliest date; v_foundation boolean; cand record; v_ok boolean; v_why text; v_kind text;
 v_alloc jsonb := '[]'::jsonb; v_exc jsonb := '[]'::jsonb; v_end date; v_open integer; v_prereq_first boolean; v_midjoin boolean; v_clash_blocks boolean;
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 v_pend date; v_missed boolean; v_cap integer := public.rule_int('lms.max_weekly_study_hours', 40); v_seen_full boolean; v_seen_clash boolean; v_any boolean;
begin
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 perform pg_advisory_xact_lock(hashtextextended('scheduling:' || p_enrolment::text, 0));
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 if not public.rule_bool('lms.continuous_enrolment_enabled', true) then return jsonb_build_object('skipped', 'continuous enrolment is off'); end if;
 select * into e from public.intake_enrolments where id = p_enrolment;
 -- RESOURCES-ONLY-WITH-LIVE-STUDENT (owner 2026-12-12): only an In Progress student is planned into unit runs (a Tentative one is placed after induction).
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 if not found or e.status <> 'active' then return jsonb_build_object('skipped', 'enrolment is not active'); end if; if e.home_cohort_id is not null then return jsonb_build_object('skipped', 'the student follows a home cohort'); end if;
 v_prereq_first := public.rule_bool('lms.prerequisite_first_commencement', true);
 if v_prereq_first then perform public.prereq_on_demand_for(p_enrolment); end if; -- PREREQ-ON-DEMAND
 -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
 v_midjoin := public.rule_bool('lms.mid_unit_join_allowed', false);
 v_clash_blocks := public.rule_bool('lms.student_clash_blocks_allocation', true);
 v_floor := greatest(v_today, coalesce(e.planned_start_date, v_today));

 if v_prereq_first then
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
  update public.batch_allocations a set allocation_status = 'released', released_at = now(), allocation_reason = 'Released: a prerequisite is not satisfied'
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   where a.enrolment_id = p_enrolment and a.allocation_status = 'active'
    and exists (select 1 from public.intake_batch_units b where b.id = a.batch_id and b.start_date > v_today)
    and exists (select 1 from public.unit_prerequisite_links l where l.unit_id = a.unit_id
      and not public.student_unit_satisfied(e.student_id, e.course_id, l.prerequisite_unit_id)
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      and not exists (select 1 from public.batch_allocations pa where pa.enrolment_id = p_enrolment and pa.unit_id = l.prerequisite_unit_id and pa.allocation_status in ('active', 'suspended')));
 end if;
 while v_changed and v_pass < 30 loop
  v_changed := false; v_pass := v_pass + 1;
  for u in select cu.id, cu.code from public.cms_course_units cu where cu.course_id = e.course_id order by cu.code loop
   v_done := public.student_unit_satisfied(e.student_id, e.course_id, u.id);
   if v_done then continue; end if;
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   if exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = u.id and a.allocation_status in ('active', 'suspended')) then continue; end if;

   -- prerequisites: every one must be satisfied, or be allocated to a batch that ends before this unit starts
   v_blocked := false; v_earliest := v_floor;
   if v_prereq_first then
    for cand in select l.prerequisite_unit_id as pid from public.unit_prerequisite_links l where l.unit_id = u.id loop
     if public.student_unit_satisfied(e.student_id, e.course_id, cand.pid) then continue; end if;
     select max(b.end_date) into v_pend from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
      -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
      where a.enrolment_id = p_enrolment and a.unit_id = cand.pid and a.allocation_status in ('active', 'suspended');
     if v_pend is null then v_blocked := true; else v_earliest := greatest(v_earliest, v_pend + 1); end if;
    end loop;
   end if;
   if v_blocked then continue; end if;

   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   v_foundation := exists (select 1 from public.unit_prerequisite_links l where l.prerequisite_unit_id = u.id and l.requirement_type = 'foundation');
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
   v_any := false; v_missed := exists (select 1 from public.lms_unit_students s where s.student_id = e.student_id and s.unit_id = u.id and s.outcome_code is not null and s.outcome_code in ('30', '40', '41', '70')) or exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = u.id and a.allocation_status = 'released'); v_seen_full := false; v_seen_clash := false; v_ok := false;
   for cand in
    select b.id, b.batch_type, b.start_date, b.end_date from public.intake_batch_units b
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    where b.unit_id = u.id and b.course_id = e.course_id and b.status in ('planned', 'open')
     and ((v_midjoin and b.end_date >= v_earliest) or b.start_date >= v_earliest)
     -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
     and not exists (select 1 from public.student_breaks sb where sb.enrolment_id = p_enrolment and sb.approval_status = 'approved'
       and daterange(sb.approved_start_date, coalesce(sb.actual_return_date, sb.approved_end_date), '[]') && daterange(b.start_date, b.end_date, '[]'))
    order by case when v_foundation then (case b.batch_type when 'prerequisite' then 0 when 'regular' then 1 else 2 end)
                  else (case b.batch_type when 'regular' then 0 when 'catchup' then 1 else 2 end) end, b.start_date, b.created_at
   loop
    v_any := true;
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    if v_clash_blocks and public.batch_allocation_clash(p_enrolment, cand.id) then v_seen_clash := true; continue; end if; if public.student_week_hours_exceed(p_enrolment, cand.id, v_cap) then v_seen_clash := true; continue; end if;
    begin
     insert into public.batch_allocations(enrolment_id, unit_id, batch_id, allocation_reason)
      values (p_enrolment, u.id, cand.id, 'Scheduling engine (' || p_trigger || ')');
     v_ok := true; v_changed := true;
     v_alloc := v_alloc || jsonb_build_object('unit', u.code, 'batch', cand.id, 'type', cand.batch_type, 'start', cand.start_date, 'end', cand.end_date);
     exit;
    exception when sqlstate '23514' then v_seen_full := true;
              when sqlstate '23P01' then v_seen_clash := true;
    end;
   end loop;

   if v_ok then
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    update public.scheduling_exceptions x set status = 'resolved', resolved_at = now(), resolved_by = coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid), resolution_note = 'Resolved by the scheduling engine: allocated to a batch.'
     -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
     where x.enrolment_id = p_enrolment and x.unit_id = u.id and x.status = 'open' and x.kind in ('no_prerequisite_batch', 'no_regular_batch', 'no_catchup_batch', 'capacity_full', 'student_conflict');
   else
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    v_kind := case when v_seen_clash and not v_seen_full then 'student_conflict' when v_seen_full then 'capacity_full'
                   when v_missed then 'no_catchup_batch' when v_foundation then 'no_prerequisite_batch' else 'no_regular_batch' end;
    -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): carried over unchanged from the function's earlier version, or the one rule above; no configurable value.
    if not exists (select 1 from public.scheduling_exceptions x where x.enrolment_id = p_enrolment and x.unit_id = u.id and x.kind = v_kind and x.status = 'open') then
     insert into public.scheduling_exceptions(enrolment_id, unit_id, kind, detail, tenant_id)
      values (p_enrolment, u.id, v_kind, jsonb_build_object('trigger', p_trigger, 'unit', u.code, 'earliest', v_earliest, 'batchesConsidered', v_any, 'missedBefore', v_missed, 'needsApproval', public.rule_bool('lms.catchup_new_batch_needs_approval', true)), e.tenant_id);
     v_exc := v_exc || jsonb_build_object('unit', u.code, 'kind', v_kind);
    end if;
   end if;
  end loop;
 end loop;

 -- projected completion: only when every unit is satisfied or allocated; the original date is kept
 if public.rule_bool('lms.completion_date_recalculate', true) then
  select count(*) into v_open from public.cms_course_units cu where cu.course_id = e.course_id
   and not public.student_unit_satisfied(e.student_id, e.course_id, cu.id)
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): allocated units, carried over unchanged; no configurable value.
   and not exists (select 1 from public.batch_allocations a where a.enrolment_id = p_enrolment and a.unit_id = cu.id and a.allocation_status in ('active', 'suspended', 'completed'));
  select max(b.end_date) into v_end from public.batch_allocations a join public.intake_batch_units b on b.id = a.batch_id
   -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): open allocations, carried over unchanged; no configurable value.
   where a.enrolment_id = p_enrolment and a.allocation_status in ('active', 'suspended');
  if v_open = 0 and v_end is not null and (e.expected_end_date is distinct from v_end or e.original_end_date is null) then
   update public.intake_enrolments set expected_end_date = v_end, original_end_date = coalesce(original_end_date, v_end) where id = p_enrolment;
  end if;
 end if;
 return jsonb_build_object('allocated', v_alloc, 'exceptions', v_exc, 'projectedEnd', v_end, 'unitsWithoutPathway', v_open);
end $function$
;

-- 8. Existing rows that break the rule now (a, b, f): coming classes / times / unit runs without a batch with a live student let their
--    room and trainer go; past classes stay as they are (history).
do $fix$
declare v_today date := public.course_intake_today(); r record;
begin
 perform set_config('lms.master_sync', 'on', true); perform set_config('lms.admin_override', 'on', true);
 for r in select b.id from public.intake_batches b where b.archived_at is not null or not public.batch_holds_resources(b.id) loop
  perform public.batch_release_resources(r.id);
 end loop;
 update public.class_sessions set room_id = null, trainer_id = null
  -- rule-policy: technical resources-only-with-live-student 2026-12-12 owner (RESOURCES-ONLY-WITH-LIVE-STUDENT): coming, not cancelled classes without a batch let their room and trainer go; no configurable value.
  where batch_id is null and session_date >= v_today and status <> 'cancelled' and (room_id is not null or trainer_id is not null);
 update public.intake_class_times set room_id = null, trainer_id = null where batch_id is null and (room_id is not null or trainer_id is not null);
 update public.intake_units set trainer_id = null where trainer_id is not null and archived_at is null and coalesce(end_date, v_today) >= v_today;
 update public.course_master_weeks set room_id = null, trainer_id = null where room_id is not null or trainer_id is not null;
 update public.prereq_classes set room_id = null, trainer_id = null where room_id is not null or trainer_id is not null;
 update public.prereq_class_times set room_id = null where room_id is not null;
 perform set_config('lms.master_sync', '', true); perform set_config('lms.admin_override', '', true);
end $fix$;
