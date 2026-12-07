-- SOFT-HOLD (Dec 2026): a CoE/VoE batch (regular, prerequisite, catch-up) with no students keeps its classes on the calendar
-- as tentative ("soft"): they book no room or trainer, so others can use them. The first student placed confirms the batch:
-- each class takes its room back, or another free room (same location, enough seats); anything still double-booked shows on the
-- dashboard's "Trainer or room double-booked" alert.

alter table public.class_sessions add column if not exists soft boolean not null default false;
comment on column public.class_sessions.soft is 'SOFT-HOLD: tentative class of an empty CoE/VoE batch; books no room or trainer until a student is placed.';
create index if not exists class_sessions_batch_soft_idx on public.class_sessions(batch_id) where soft;

create or replace function public.batch_is_soft(p_batch uuid)
 returns boolean language sql stable security definer set search_path to 'public' as $f$
 select coalesce((select lower(coalesce(b.calendar, '')) in ('coe', 'voe') and b.archived_at is null
   and not exists (select 1 from public.batch_students s where s.batch_id = b.id and s.archived_at is null)
   and not exists (select 1 from public.intake_enrolments e where e.home_cohort_id = b.id and e.archived_at is null
                     and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))
   and not exists (select 1 from public.batch_allocations a join public.intake_batch_units u on u.id = a.batch_id
                    where u.batch_id = b.id and a.allocation_status in ('active', 'suspended'))
  from public.intake_batches b where b.id = p_batch), false);
$f$;

-- New classes: tentative when their batch is empty.
create or replace function public.class_sessions_soft_default()
 returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
 new.soft := public.batch_is_soft(coalesce(new.batch_id, (select u.batch_id from public.intake_batch_units u where u.id = new.unit_batch_id)));
 return new;
end $f$;
drop trigger if exists class_sessions_0_soft on public.class_sessions;
create trigger class_sessions_0_soft before insert or update of batch_id on public.class_sessions
 for each row execute function public.class_sessions_soft_default();

-- Release (no students) or confirm (first student) a batch's future classes.
create or replace function public.batch_soft_sync(p_batch uuid)
 returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare b public.intake_batches; s record; v_room uuid; v_alt uuid; v_cap int; v_trs uuid[]; v_n int := 0; v_swapped int := 0;
 v_room_issue text[] := '{}'; v_tr_issue text[] := '{}'; v_ms text; v_sp text; v_res jsonb;
begin
 if p_batch is null then return null; end if;
 select * into b from public.intake_batches where id = p_batch;
 if b.id is null then return null; end if;
 v_ms := coalesce(current_setting('lms.master_sync', true), ''); v_sp := coalesce(current_setting('lms.soft_promote', true), '');
 perform set_config('lms.master_sync', 'on', true);
 if public.batch_is_soft(p_batch) then
  update public.class_sessions set soft = true where batch_id = p_batch and session_date >= current_date and not soft;
  get diagnostics v_n = row_count;
  if v_n > 0 then perform public.lms_audit('batch_resources_released', 'cohort', p_batch::text, null, null, jsonb_build_object('classes', v_n)); end if;
  v_res := jsonb_build_object('soft', true, 'released', v_n);
 elsif not exists (select 1 from public.class_sessions where batch_id = p_batch and soft) then
  v_res := jsonb_build_object('soft', false, 'confirmed', 0);
 else
  perform set_config('lms.soft_promote', 'on', true);
  for s in select * from public.class_sessions where batch_id = p_batch and soft order by session_date, start_time for update loop
   v_alt := null;
   if s.status <> 'cancelled' and s.session_date >= current_date then
    v_room := coalesce(s.room_id, b.room_id, (select classroom_id from public.course_intakes where id = s.intake_id));
    if v_room is not null and exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
        where x.session_date = s.session_date and x.id <> s.id and x.status <> 'cancelled' and not x.soft and x.batch_id is distinct from p_batch
          and x.start_time < s.end_time and s.start_time < x.end_time
          and x.joined_session_id is distinct from s.id and s.joined_session_id is distinct from x.id
          and coalesce(x.room_id, ci.classroom_id) = v_room) then
     select capacity into v_cap from public.classrooms where id = v_room;
     select r.id into v_alt from public.classrooms r
      where r.is_active and r.id <> v_room
        and r.location_id is not distinct from (select location_id from public.classrooms where id = v_room)
        and (r.capacity is null or r.capacity >= coalesce(b.capacity, v_cap, 0))
        and public.room_open_for(r.id, extract(dow from s.session_date)::int, s.start_time, s.end_time)
        and not exists (select 1 from public.booking_time_off o where o.room_id = r.id and s.session_date between o.start_date and o.end_date)
        and not exists (select 1 from public.class_sessions x left join public.course_intakes ci on ci.id = x.intake_id
          where x.session_date = s.session_date and x.id <> s.id and x.status <> 'cancelled' and not x.soft
            and x.start_time < s.end_time and s.start_time < x.end_time and coalesce(x.room_id, ci.classroom_id) = r.id)
      order by r.capacity nulls last, r.sort nulls last, r.name limit 1;
     if v_alt is null then v_room_issue := v_room_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI'));
     else v_swapped := v_swapped + 1; end if;
    end if;
    v_trs := public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id);
    if cardinality(v_trs) > 0 and exists (select 1 from public.class_sessions x
        where x.session_date = s.session_date and x.id <> s.id and x.status <> 'cancelled' and not x.soft and x.batch_id is distinct from p_batch
          and x.start_time < s.end_time and s.start_time < x.end_time
          and x.joined_session_id is distinct from s.id and s.joined_session_id is distinct from x.id
          and public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id) && v_trs) then
     v_tr_issue := v_tr_issue || (to_char(s.session_date, 'DD Mon YYYY') || ' ' || to_char(s.start_time, 'HH24:MI'));
    end if;
   end if;
   update public.class_sessions set soft = false, room_id = coalesce(v_alt, room_id) where id = s.id;
   v_n := v_n + 1;
  end loop;
  v_res := jsonb_build_object('soft', false, 'confirmed', v_n, 'roomsSwapped', v_swapped,
    'roomStillBusy', to_jsonb(v_room_issue), 'trainerBusy', to_jsonb(v_tr_issue));
  perform public.lms_audit('batch_resources_confirmed', 'cohort', p_batch::text, null, null, v_res);
 end if;
 perform set_config('lms.master_sync', v_ms, true); perform set_config('lms.soft_promote', v_sp, true);
 return v_res;
end $f$;
revoke all on function public.batch_soft_sync(uuid) from public, anon, authenticated;

-- Students arriving / leaving drive it.
create or replace function public.soft_hold_follow_students()
 returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; v uuid;
begin
 for v in select distinct x from unnest(case tg_table_name
     when 'batch_students' then array[(n->>'batch_id')::uuid, (o->>'batch_id')::uuid]
     when 'intake_enrolments' then array[(n->>'home_cohort_id')::uuid, (o->>'home_cohort_id')::uuid]
     else array(select u.batch_id from public.intake_batch_units u where u.id in ((n->>'batch_id')::uuid, (o->>'batch_id')::uuid)) end) x
   where x is not null loop
  perform public.batch_soft_sync(v);
 end loop;
 return null;
end $f$;
drop trigger if exists zz_soft_hold on public.batch_students;
create trigger zz_soft_hold after insert or update or delete on public.batch_students for each row execute function public.soft_hold_follow_students();
drop trigger if exists zz_soft_hold on public.intake_enrolments;
create trigger zz_soft_hold after insert or delete or update of home_cohort_id, status, archived_at on public.intake_enrolments for each row execute function public.soft_hold_follow_students();
drop trigger if exists zz_soft_hold on public.batch_allocations;
create trigger zz_soft_hold after insert or delete or update of allocation_status, batch_id on public.batch_allocations for each row execute function public.soft_hold_follow_students();

-- Room/trainer clash checks ignore tentative classes.
create temp table _soft_patch(ord serial, fn text, old_s text, new_s text) on commit drop;
insert into _soft_patch(fn, old_s, new_s) values
('class_session_clash_ex', 'declare v_batch uuid; v_room uuid; v_tr uuid[]; c record;', 'declare v_batch uuid; v_room uuid; v_tr uuid[]; c record; v_soft boolean;'),
('class_session_clash_ex', '  v_tr := public.session_trainer_ids_b(p_trainer, v_batch, p_unit);', '  v_tr := public.session_trainer_ids_b(p_trainer, v_batch, p_unit);
  v_soft := public.batch_is_soft(v_batch); -- SOFT-HOLD: an empty CoE/VoE batch books no room or trainer'),
('class_session_clash_ex', '              and (p_join is null or x.joined_session_id is distinct from p_join) loop', '              and (p_join is null or x.joined_session_id is distinct from p_join)
              and (x.batch_id is not distinct from v_batch or (not x.soft and not v_soft)) loop'),
('class_sessions_no_clash', '  if new.status = ''cancelled'' then return new; end if;', '  if new.status = ''cancelled'' or coalesce(current_setting(''lms.soft_promote'', true), '''') = ''on'' then return new; end if;'),
('class_sessions_unit_batch_resources', ' if new.unit_batch_id is null or new.status = ''cancelled'' then return new; end if;', ' if new.unit_batch_id is null or new.status = ''cancelled'' or new.soft or coalesce(current_setting(''lms.soft_promote'', true), '''') = ''on'' then return new; end if;'),
('class_sessions_unit_batch_resources', 'x.status <> ''cancelled'' and x.trainer_id = new.trainer_id', 'x.status <> ''cancelled'' and not x.soft and x.trainer_id = new.trainer_id'),
('class_sessions_unit_batch_resources', 'x.status <> ''cancelled'' and x.room_id = new.room_id', 'x.status <> ''cancelled'' and not x.soft and x.room_id = new.room_id'),
('batch_set_active', 'join public.class_sessions o on o.session_date = h.session_date and o.status = ''scheduled''', 'join public.class_sessions o on o.session_date = h.session_date and o.status = ''scheduled'' and not o.soft'),
('batch_set_active', '  where h.batch_id = b.id and h.session_date >= current_date
  order by h.session_date limit 8) c;', '  where h.batch_id = b.id and h.session_date >= current_date and not public.batch_is_soft(b.id)
  order by h.session_date limit 8) c;'),
('class_reschedule_slots', 'and x.joined_session_id is distinct from s.id and coalesce(x.room_id, ci.classroom_id) = r.id));', 'and x.joined_session_id is distinct from s.id and not x.soft and coalesce(x.room_id, ci.classroom_id) = r.id));'),
('class_reschedule_slots', 'and p.id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));', 'and not x.soft and p.id = any(public.session_trainer_ids_b(x.trainer_id, x.batch_id, x.unit_id))));'),
('rto_class_session_clashes', 'and o.status = ''scheduled'' and o.start_time < a.end_time', 'and o.status = ''scheduled'' and not o.soft and not a.soft and o.start_time < a.end_time'),
('catch_up_consolidate', 's.trainer_id = p_trainer and s.session_date = any (v_all) and s.status <> ''cancelled''', 's.trainer_id = p_trainer and s.session_date = any (v_all) and s.status <> ''cancelled'' and not s.soft'),
('catch_up_consolidate', 's.room_id = p_room and s.session_date = any (v_all) and s.status <> ''cancelled''', 's.room_id = p_room and s.session_date = any (v_all) and s.status <> ''cancelled'' and not s.soft'),
('catch_up_place', 's.trainer_id = p_trainer and s.session_date = any (v_dates) and s.status <> ''cancelled''', 's.trainer_id = p_trainer and s.session_date = any (v_dates) and s.status <> ''cancelled'' and not s.soft'),
('catch_up_place', 's.room_id = p_room and s.session_date = any (v_dates) and s.status <> ''cancelled''', 's.room_id = p_room and s.session_date = any (v_dates) and s.status <> ''cancelled'' and not s.soft'),
('catch_up_days_create', 's.trainer_id = q.trainer and s.session_date = q.day and s.status <> ''cancelled''', 's.trainer_id = q.trainer and s.session_date = q.day and s.status <> ''cancelled'' and not s.soft'),
('catch_up_days_create', 's.room_id = q.room and s.session_date = q.day and s.status <> ''cancelled''', 's.room_id = q.room and s.session_date = q.day and s.status <> ''cancelled'' and not s.soft'),
('catch_up_week_create', 's.trainer_id = q.trainer and s.session_date = q.day and s.status <> ''cancelled''', 's.trainer_id = q.trainer and s.session_date = q.day and s.status <> ''cancelled'' and not s.soft'),
('catch_up_week_create', 's.room_id = q.room and s.session_date = q.day and s.status <> ''cancelled''', 's.room_id = q.room and s.session_date = q.day and s.status <> ''cancelled'' and not s.soft'),
('catch_up_unit_edit', 's.trainer_id = q.trainer and s.session_date = q.day and s.status <> ''cancelled''', 's.trainer_id = q.trainer and s.session_date = q.day and s.status <> ''cancelled'' and not s.soft'),
('catch_up_unit_edit', 's.room_id = q.room and s.session_date = q.day and s.status <> ''cancelled''', 's.room_id = q.room and s.session_date = q.day and s.status <> ''cancelled'' and not s.soft'),
('catch_up_slots', 's.trainer_id = sp.id and s.status <> ''cancelled''', 's.trainer_id = sp.id and s.status <> ''cancelled'' and not s.soft'),
('catch_up_slots', 's.room_id = r.id and s.status <> ''cancelled''', 's.room_id = r.id and s.status <> ''cancelled'' and not s.soft'),
('catch_up_preview', 'and x.trainer_id = p.trainer and', 'and not x.soft and x.trainer_id = p.trainer and'),
('catch_up_preview', 'and x.room_id = p.room and', 'and not x.soft and x.room_id = p.room and'),
('cohort_plan', 'c.room_id = s.room_id and c.status <> ''cancelled''', 'c.room_id = s.room_id and c.status <> ''cancelled'' and not c.soft'),
('cohort_plan', 'c.room_id = w.room_id and c.status <> ''cancelled''', 'c.room_id = w.room_id and c.status <> ''cancelled'' and not c.soft'),
('lms_dashboard', 'on b.session_date = a.session_date and b.id > a.id and b.status = ''scheduled''', 'on b.session_date = a.session_date and b.id > a.id and b.status = ''scheduled'' and not b.soft'),
('lms_dashboard', 'where a.status = ''scheduled'' and a.session_date between v_today and v_today + 28) d;', 'where a.status = ''scheduled'' and not a.soft and a.session_date between v_today and v_today + 28) d;'),
('resource_calendar', '''needsReschedule'', coalesce(cs.needs_reschedule, false), ''capacity'', r.capacity)', '''needsReschedule'', coalesce(cs.needs_reschedule, false), ''tentative'', coalesce(cs.soft, false), ''capacity'', r.capacity)');

do $do$
declare f text; d text; p record;
begin
 for f in select distinct fn from _soft_patch loop
  select pg_get_functiondef(pr.oid) into d from pg_proc pr where pr.proname = f and pr.pronamespace = 'public'::regnamespace;
  if d is null then raise exception 'SOFT-HOLD patch: function % not found', f; end if;
  for p in select * from _soft_patch where fn = f order by ord loop
   if position(p.old_s in d) = 0 then raise exception 'SOFT-HOLD patch: text not found in %: %', f, left(p.old_s, 80); end if;
   d := replace(d, p.old_s, p.new_s);
  end loop;
  execute d;
 end loop;
end $do$;

-- Release what empty batches hold today.
do $do$ declare v uuid; begin
 for v in select id from public.intake_batches where archived_at is null and lower(coalesce(calendar, '')) in ('coe', 'voe') loop
  perform public.batch_soft_sync(v);
 end loop;
end $do$;
