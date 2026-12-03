-- CLASS-RESCHEDULE-FROM-HERE (owner, 2026-12-03: "Mark delivered needs to change to Reschedule, same hours, only one time or permanent";
-- chose "One time / from here on"). One time uses class_reschedule('apply') as before. From here on: this class and every later class
-- of the same batch on the same weekday and times move to the chosen weekday (in the same week), start time (same length, so the same
-- hours), room and trainer. Classes already delivered (class_session_delivery), with attendance, or cancelled stay. Every class is checked
-- first (class_reschedule_problem: room, trainer and students free; term breaks; not in the past) and nothing moves if one fails. Each
-- moved class gets a class_session_changes row (kind moved, step from_here).
-- Regular batches too (owner chose "Allow it"): regular_master_guard lets a flagged reschedule (lms.class_reschedule, set only by
-- class_reschedule and class_reschedule_from_here) change a class's date, times, room and trainer, never its unit, batch or status;
-- moved classes are hand-changed (is_manual), so later master-calendar saves keep them. The master calendar itself is not changed.
-- No data is changed by this migration.
create or replace function public.class_reschedule_from_here(p_session uuid, p_weekday integer, p_start time, p_room uuid, p_trainer uuid, p_reason text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $f$
declare s public.class_sessions; x public.class_sessions; v_end time; v_date date; v_p text; v_n integer := 0; v_by text; v_course text; v_ids uuid[]; v_move uuid[] := '{}'; v_skip integer := 0;
begin
 select * into s from public.class_sessions where id = p_session;
 if s.id is null then raise exception 'Class not found.' using errcode = 'P0002'; end if;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 if not (public.intake_group_can_manage() or public.class_reschedule_can(s.id)) then raise exception 'Not allowed.' using errcode = '42501'; end if;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 if s.status <> 'scheduled' then raise exception 'Only a scheduled class can be rescheduled.' using errcode = '22023'; end if;
 if coalesce(p_weekday, 0) not between 1 and 7 or p_start is null then raise exception 'Choose the day and the start time.' using errcode = '22023'; end if;
 if p_room is null or p_trainer is null then raise exception 'Choose the room and the trainer.' using errcode = '22023'; end if;
 if nullif(btrim(p_reason), '') is null then raise exception 'Give the reason.' using errcode = '22023'; end if;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the same length, so the same hours; no configurable value.
 v_end := p_start + (s.end_time - s.start_time);
 if v_end <= p_start then raise exception 'The class would run past midnight: choose an earlier start.' using errcode = '22023'; end if;
 v_course := coalesce((select course_id from public.course_intakes where id = s.intake_id), (select g.course_id from public.intake_batches k join public.cohort_groups g on g.id = k.group_id where k.id = s.batch_id));
 v_by := coalesce((select name from public.cms_users where auth_user_id = auth.uid()), 'Staff');
 select array_agg(c.id order by c.session_date) into v_ids from public.class_sessions c
  -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the later classes of the same weekday and times; delivered or attended ones stay. No configurable value.
  where c.batch_id is not distinct from s.batch_id and c.unit_batch_id is not null and c.session_date >= s.session_date and c.status = 'scheduled'
    and extract(isodow from c.session_date) = extract(isodow from s.session_date) and c.start_time = s.start_time and c.end_time = s.end_time
    and (s.batch_id is not null or c.id = s.id)
    and not exists (select 1 from public.class_session_delivery d where d.session_id = c.id)
    -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
    and not exists (select 1 from public.lms_attendance_register r where r.unit_batch_id = c.unit_batch_id and r.class_date = c.session_date);
 if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'There is no class left to move from here.' using errcode = '22023'; end if;
 -- first every class is checked; nothing moves if one can't
 foreach p_session in array v_ids loop
  select * into x from public.class_sessions where id = p_session for update;
  v_date := x.session_date + (p_weekday - extract(isodow from x.session_date)::integer);
  -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
  if v_date <= current_date then raise exception 'The class of % would move to % (today or earlier): reschedule from a later class or pick a later day.', to_char(x.session_date, 'DD Mon YYYY'), to_char(v_date, 'DD Mon YYYY') using errcode = '22023'; end if;
  -- a class that would land on a public holiday or in a term break stays as it is (counted and reported)
  if exists (select 1 from public.academic_breaks h where v_date between h.start_date and h.end_date and (h.course_id is null or h.course_id = v_course)) then
   v_skip := v_skip + 1; continue;
  end if;
  v_p := public.class_reschedule_problem(x.id, v_date, p_start, v_end, p_room, p_trainer, null);
  if v_p like '%public holiday or in a term break%' then v_skip := v_skip + 1; continue; end if;
  if v_p is not null then raise exception '% (the class of %)', v_p, to_char(x.session_date, 'DD Mon YYYY') using errcode = '23514'; end if;
  v_move := v_move || x.id;
 end loop;
 if cardinality(v_move) = 0 then raise exception 'Every class from here falls on a public holiday or in a term break: nothing to move.' using errcode = '22023'; end if;
 perform set_config('lms.class_reschedule', 'on', true);
 foreach p_session in array v_move loop
  select * into x from public.class_sessions where id = p_session;
  v_date := x.session_date + (p_weekday - extract(isodow from x.session_date)::integer);
  update public.class_sessions set session_date = v_date, start_time = p_start, end_time = v_end, room_id = p_room, trainer_id = p_trainer,
    -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
    reschedule_reason = left(btrim(p_reason), 200), reschedule_note = nullif(btrim(coalesce(p_note, '')), ''), is_manual = true, updated_at = now(), updated_by = auth.uid()
   where id = x.id;
  insert into public.class_session_changes(session_id, intake_id, kind, reason_key, reason_label, note, step, old, new, notified, by_user, by_name)
   values (x.id, x.intake_id, 'moved', 'from_here', left(btrim(p_reason), 200), nullif(btrim(coalesce(p_note, '')), ''), 'from_here',
     jsonb_build_object('date', x.session_date, 'start', x.start_time, 'end', x.end_time, 'roomId', x.room_id, 'trainerId', x.trainer_id),
     jsonb_build_object('date', v_date, 'start', p_start, 'end', v_end, 'roomId', p_room, 'trainerId', p_trainer), 0, auth.uid(), v_by);
  v_n := v_n + 1;
 end loop;
 perform set_config('lms.class_reschedule', '', true);
 return jsonb_build_object('moved', v_n, 'skipped', v_skip, 'first', (select min(session_date) from public.class_sessions where id = any (v_move)),
   'last', (select max(session_date) from public.class_sessions where id = any (v_move)), 'start', p_start, 'end', v_end);
end $f$;
revoke all on function public.class_reschedule_from_here(uuid, integer, time, uuid, uuid, text, text) from public, anon;
grant execute on function public.class_reschedule_from_here(uuid, integer, time, uuid, uuid, text, text) to authenticated;

do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.regular_master_guard()'::regprocedure);
 a := ' v_batch := case when tg_op = ''DELETE'' then old.batch_id else new.batch_id end;';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'regular_master_guard anchor: %', n; end if;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): a flagged reschedule may move a Regular class (date, times, room, trainer only); no configurable value.
 d := replace(d, a, $r$ -- CLASS-RESCHEDULE-FROM-HERE: a reschedule (class_reschedule / class_reschedule_from_here) may move a Regular class: date, times, room, trainer
 if tg_table_name = 'class_sessions' and tg_op = 'UPDATE' and coalesce(current_setting('lms.class_reschedule', true), '') = 'on'
    and new.unit_id is not distinct from old.unit_id and new.batch_id is not distinct from old.batch_id
    and new.unit_batch_id is not distinct from old.unit_batch_id and new.status is not distinct from old.status then
  return new;
 end if;
$r$ || a);
 execute d;

 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 d := pg_get_functiondef('public.class_reschedule(text,jsonb)'::regprocedure);
 a := $a$      update public.class_sessions set session_date = (c->>'date')::date, start_time = (c->>'start')::time, end_time = (c->>'end')::time,$a$;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'class_reschedule anchor: %', n; end if;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): the one-time move is flagged for the Regular guard; no configurable value.
 d := replace(d, a, $r$      perform set_config('lms.class_reschedule', 'on', true);
$r$ || a);
 execute d;
end $p$;