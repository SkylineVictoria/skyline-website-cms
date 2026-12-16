-- CLASS-CHECKS-ONCE (owner 2026-12-16: "Don't create job plz but make it faster plz"). Not AVETMISS (no reportable column added or changed).
-- Create batch took 26 s inside regular_batch_create and 118 s at commit (the PreReq runs sync), so the gateway timed out.
-- Measured on hosted (rolled-back probes): the statement triggers class_sessions_coe_cap (CoE 20 h week check) and
-- class_sessions_avetmiss_location_ins ran once per class insert (480 times for a Regular batch: 18 s + 6 s), and every PreReq run
-- (224 per batch, to 2036) paid them per unit plus a batch date update and a course trainers / locations refresh.
-- Now, while classes are laid (batch_lay_classes, a PreReq run, a side's runs sync), those two triggers note the new classes and
-- class_checks_later_end runs the same check and the same location update once over all of them, inside the same transaction
-- (inserts only add hours, so one check at the end refuses exactly what a check per insert refused; the same 23514 message).
-- A PreReq run's classes go in with one insert; inside a side sync the batch dates and course trainers / locations are set once.
-- No job and no queue: everything still happens in the save itself.

-- rule-policy: technical class-checks-once 2026-12-16 owner (CLASS-CHECKS-ONCE): checks run once after the classes are laid, same rules; no configurable value.
create or replace function public.class_checks_later_begin()
 returns text language plpgsql security definer set search_path to 'public'
as $function$
declare v text := coalesce(current_setting('lms.class_checks_later', true), '');
begin
 if v <> 'on' then
  create temp table if not exists lms_later_classes (id uuid not null, intake_id uuid, unit_id text, coe boolean not null) on commit drop;
  perform set_config('lms.class_checks_later', 'on', true);
 end if;
 return v;
end $function$;

create or replace function public.class_checks_later_end(p_was text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare v_ids uuid[]; v_problem text;
begin
 if coalesce(p_was, '') = 'on' then return; end if; -- an outer laying checks at its end
 perform set_config('lms.class_checks_later', coalesce(p_was, ''), true);
 if to_regclass('pg_temp.lms_later_classes') is null then return; end if;
 select array_agg(distinct l.id) into v_ids from pg_temp.lms_later_classes l where l.coe;
 if v_ids is not null then
  v_problem := public.coe_week_cap_problem(public.coe_week_cap_pairs(v_ids));
  if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 end if;
 update public.lms_unit_students u
    set location_id = coalesce(public.avetmiss_batch_location(u.intake_id, u.student_id, u.unit_id), u.location_id), location_is_auto = true
   from (select distinct l.intake_id, l.unit_id from pg_temp.lms_later_classes l where not l.coe) c
  where u.intake_id = c.intake_id and u.unit_id = c.unit_id and (u.location_id is null or u.location_is_auto);
 delete from pg_temp.lms_later_classes;
end $function$;

revoke all on function public.class_checks_later_begin() from public, anon, authenticated;
revoke all on function public.class_checks_later_end(text) from public, anon, authenticated;
comment on function public.class_checks_later_begin() is 'CLASS-CHECKS-ONCE: classes laid from here are checked once at class_checks_later_end. Not AVETMISS.';
comment on function public.class_checks_later_end(text) is 'CLASS-CHECKS-ONCE: the CoE week check and AVETMISS locations of the classes laid, once. Not AVETMISS.';

CREATE OR REPLACE FUNCTION public.class_sessions_coe_cap()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_ids uuid[]; v_problem text;
begin
 -- OFF-BATCH-KEEPS-ROOMS: an empty batch's own held classes going back (batch_set_active) add no student hours; students placed later are checked
 if coalesce(current_setting('lms.restore_held', true), '') = 'on' then return null; end if;
 -- CLASS-CHECKS-ONCE: classes being laid are noted and checked once when the laying ends (class_checks_later_end)
 if tg_op = 'INSERT' and coalesce(current_setting('lms.class_checks_later', true), '') = 'on' then
  insert into pg_temp.lms_later_classes(id, intake_id, unit_id, coe) select n.id, n.intake_id, n.unit_id, true from new_rows n;
  return null;
 end if;
 if tg_op = 'UPDATE' then
  select array_agg(n.id) into v_ids from new_rows n join old_rows o on o.id = n.id
   where (n.session_date, n.start_time, n.end_time, n.batch_id, n.unit_id, n.unit_batch_id, n.status) is distinct from
         (o.session_date, o.start_time, o.end_time, o.batch_id, o.unit_id, o.unit_batch_id, o.status);
 else
  select array_agg(n.id) into v_ids from new_rows n;
 end if;
 if v_ids is null then return null; end if;
 v_problem := public.coe_week_cap_problem(public.coe_week_cap_pairs(v_ids));
 if v_problem is not null then raise exception '%', v_problem using errcode = '23514'; end if;
 return null;
end $function$;

CREATE OR REPLACE FUNCTION public.class_sessions_avetmiss_location_ins()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- CLASS-CHECKS-ONCE: classes being laid get their AVETMISS locations once when the laying ends (class_checks_later_end)
  if coalesce(current_setting('lms.class_checks_later', true), '') = 'on' then
    insert into pg_temp.lms_later_classes(id, intake_id, unit_id, coe)
     select n.id, n.intake_id, n.unit_id, false from new_rows n where n.intake_id is not null and n.unit_id is not null;
    return null;
  end if;
  update lms_unit_students u
     set location_id = coalesce(avetmiss_batch_location(u.intake_id, u.student_id, u.unit_id), u.location_id), location_is_auto = true
    from (select distinct intake_id, unit_id from new_rows where intake_id is not null and unit_id is not null) c
   where u.intake_id = c.intake_id and u.unit_id = c.unit_id and (u.location_id is null or u.location_is_auto);
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.batch_lay_classes(p_batch uuid, p_from date DEFAULT NULL::date, p_strict boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare b public.intake_batches; v_course text; v_from date; v_strict boolean; v_prereq boolean; v_wk numeric;
 v_sync text := coalesce(current_setting('lms.master_sync', true), ''); v_bulk text := coalesce(current_setting('lms.bulk_classes', true), '');
 v_ub uuid[]; v_unit text[]; v_code text[]; v_s date[]; v_e date[]; v_left numeric[]; v_rate numeric[]; v_free boolean[]; v_cyc integer[];
 v_used numeric[]; v_cap numeric[]; n integer; i integer; v_pick integer; v_best numeric; v_ratio numeric; v_max date;
 v_off date[]; d date; w record; v_take numeric; v_total integer := 0; v_short text; v_room uuid; v_trainer uuid; v_days integer; v_mon date; v_bare boolean; v_later text;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null then raise exception 'Batch not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from public.batch_week_times t where t.batch_id = b.id) then return 0; end if;
 v_course := public.batch_course(b.id);
 -- ROLL-FORWARD-EMPTY-SOURCE: a source batch with no student, kept only for its copies, gets its classes without room or trainer
 v_bare := public.batch_bare_source(b.id);
 v_prereq := b.cohort_type = 'prerequisite';
 v_wk := coalesce(public.course_weekly_hours(v_course, public.batch_side(b.id)),
   (select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t where t.batch_id = b.id));
 v_strict := coalesce(p_strict, coalesce(current_setting('lms.lay_lenient', true), '') <> 'on');
 v_from := coalesce(p_from, public.course_intake_today() + 1);
 perform set_config('lms.master_sync', 'on', true);
 perform set_config('lms.bulk_classes', 'on', true);
 v_later := public.class_checks_later_begin(); -- CLASS-CHECKS-ONCE: the CoE week check and AVETMISS locations run once, at the end
 -- the planned classes from v_from go (hand-changed, cancelled and attended ones stay)
 delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= v_from and c.status = 'scheduled' and not coalesce(c.is_manual, false)
   and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date);
 -- PREREQ-BACKUP-RULE (Regular): the future backups made by the batch's backup choice go too; they are made again below
 if not v_prereq then
  delete from public.class_sessions c where c.batch_id = b.id and c.session_date >= v_from and c.status = 'scheduled' and c.is_manual
    and not exists (select 1 from public.lms_attendance_register a where a.unit_batch_id = c.unit_batch_id and a.class_date = c.session_date)
    and exists (select 1 from public.lms_audit_log l where l.action = 'backup_class_added' and l.entity = 'class' and l.entity_id = c.id::text and l.after->>'rule' = 'true');
 end if;
 -- BACKUP-CLASSES: backup classes given at placement (lms.backup_classes) are added as one-off classes of their unit first, so they count
 insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual)
  select (x->>'date')::date, (x->>'start')::time, (x->>'end')::time, 'theory', u.unit_id, 'scheduled', nullif(x->>'roomId', '')::uuid,
         nullif(x->>'trainerId', '')::uuid, b.id, u.id, b.intake_id, true
    from jsonb_array_elements(coalesce(nullif(current_setting('lms.backup_classes', true), ''), '[]')::jsonb) x
    join public.intake_batch_units u on u.batch_id = b.id and u.status <> 'cancelled'
    join public.cms_course_units cu on cu.id = u.unit_id and cu.code = x->>'code'
   where (x->>'date')::date between u.start_date and u.end_date and (x->>'date')::date >= v_from
     and not exists (select 1 from public.class_sessions o where o.unit_batch_id = u.id and o.session_date = (x->>'date')::date and o.start_time = (x->>'start')::time);
 -- the units still to run, with the hours each still needs (its hours less the classes it keeps)
 -- rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): a unit's hours are its SLIT hours, else nominal hours; its rate is its master hours a week (CoE hours_week, VoE lane rate), else the side's; no configurable value.
 select array_agg(z.id order by z.ord), array_agg(z.unit_id order by z.ord), array_agg(z.code order by z.ord),
        array_agg(z.s order by z.ord), array_agg(z.e order by z.ord), array_agg(z.left_h order by z.ord), array_agg(z.rate order by z.ord),
        array_agg(z.free order by z.ord), array_agg(z.cyc order by z.ord)
   into v_ub, v_unit, v_code, v_s, v_e, v_left, v_rate, v_free, v_cyc
   from (select u.id, u.unit_id, cu.code,
                u.start_date s,
                u.end_date e,
                greatest(coalesce(cu.slit_hours, cu.nominal_hours, 0) - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0)
                  from public.class_sessions c where c.unit_batch_id = u.id and c.status <> 'cancelled'), 0), 0) left_h,
                coalesce(cu.slit_hours, cu.nominal_hours) is null free,
                coalesce((select m.hours_week from public.course_coe_units m where m.id = u.coe_schedule_id),
                         (select max(r) from public.course_voe_units m, unnest(m.rates) r where m.id = u.voe_schedule_id and r > 0), v_wk) rate,
                coalesce(u.cycle, -1) cyc,
                row_number() over (order by u.start_date, u.sort, cu.code) ord
           from public.intake_batch_units u join public.cms_course_units cu on cu.id = u.unit_id
          where u.batch_id = b.id and u.status <> 'cancelled' and u.end_date >= v_from) z;
 n := coalesce(array_length(v_ub, 1), 0);
 if n = 0 then
  perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);
  perform public.class_checks_later_end(v_later);
  return 0;
 end if;
 select max(x) into v_max from unnest(v_e) x;
 v_off := public.course_off_days(v_course, v_from, v_max);
 v_used := array_fill(0::numeric, array[n]); v_cap := array_fill(0::numeric, array[n]);
 d := v_from;
 while d <= v_max loop
  -- each unit's share of this week (its rate on the week's teaching weekdays inside its dates), counted afresh each Monday
  if d = v_from or extract(isodow from d) = 1 then
   v_mon := d - (extract(isodow from d)::integer - 1);
   for i in 1 .. n loop
    select count(*) into v_days from generate_series(greatest(v_mon, v_s[i]), least(v_mon + 4, v_e[i]), interval '1 day') g where not (g::date = any(v_off));
    v_cap[i] := coalesce(v_rate[i], v_wk) * v_days / 5.0; v_used[i] := 0;
   end loop;
  end if;
  if not (d = any(v_off)) then
   for w in select t.start_time, t.end_time, t.session_type, t.room_id, t.trainer_id, extract(epoch from (t.end_time - t.start_time)) / 3600.0 h
              from public.batch_week_times t where t.batch_id = b.id and t.weekday = extract(isodow from d)::integer order by t.start_time loop
    -- a class kept at that time (hand-changed, cancelled with Can't run, attended) keeps its place
    continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = d and o.start_time < w.end_time and w.start_time < o.end_time);
    v_pick := null; v_best := null;
    for i in 1 .. n loop
     continue when d < v_s[i] or d > v_e[i] or (v_left[i] <= 0.0001 and not v_free[i]);
     if v_prereq and v_wk <= public.course_weekly_hours(v_course, 'coe') then v_pick := i; exit; end if; -- a PreReq run: units back to back, in order
     -- units running together share the week by their rates; one under its share goes first, else the one with most hours left
     v_ratio := case when v_cap[i] > 0 and v_used[i] < v_cap[i] then v_used[i] / v_cap[i] else 1 + 1.0 / (1 + v_left[i]) end;
     if v_best is null or v_ratio < v_best then v_best := v_ratio; v_pick := i; end if;
    end loop;
    continue when v_pick is null;
    v_take := case when v_free[v_pick] then w.h else least(w.h, v_left[v_pick]) end;
    continue when v_take <= 0.0001;
    v_room := case when v_bare then null else coalesce(w.room_id, public.batch_pick('room', b.room_id)) end; -- DAY-STAFF
    v_trainer := case when v_bare then null else coalesce(w.trainer_id, public.batch_pick('trainer', b.default_trainer_id)) end; -- DAY-STAFF
    insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
     values (d, w.start_time, (w.start_time + make_interval(mins => round(v_take * 60)::integer))::time, coalesce(w.session_type, 'theory'), v_unit[v_pick], 'scheduled',
       v_room, v_trainer, b.id, v_ub[v_pick], b.intake_id);
    v_total := v_total + 1;
    v_left[v_pick] := v_left[v_pick] - v_take; v_used[v_pick] := v_used[v_pick] + v_take;
   end loop;
  end if;
  d := d + 1;
 end loop;
 -- PREREQ-BACKUP-RULE (Regular): each week's lost class hours of a unit left short are made up from the batch's backup slots
 declare r_set text := nullif(current_setting('lms.backup_rule_reg', true), ''); r_rule jsonb; r_x jsonb; r_d date; r_s time; r_e time; r_h numeric; r_w date;
   r_lost numeric; r_ucap numeric; r_budget jsonb := '{}'::jsonb; r_id uuid; r_names text; r_wd integer[];
 begin
  if not v_prereq then
   if r_set is not null then
    r_rule := r_set::jsonb;
    update public.intake_batches set backup_rule = case when not public.backup_rule_on(r_rule) then null else r_rule end where id = b.id;
   else
    r_rule := b.backup_rule;
   end if;
  end if;
  if public.backup_rule_on(r_rule) then
   r_wd := array(select distinct t.weekday from public.batch_week_times t where t.batch_id = b.id);
   for i in 1 .. n loop
    continue when v_free[i] or v_left[i] <= 0.01;
    r_w := greatest(v_s[i], v_from); r_w := r_w - (extract(isodow from r_w)::integer - 1);
    while r_w <= v_e[i] and v_left[i] > 0.01 loop
     if not (r_budget ? r_w::text) then
      -- the class hours this week loses: off days on the batch's class weekdays (from the lay's first day)
      select coalesce(sum((select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t
                             where t.batch_id = b.id and t.weekday = extract(isodow from o.d)::integer)), 0)
        into r_lost from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from), least(r_w + 6, v_max))) o(d);
      -- less the one-off classes this week already holds (backups kept from an earlier lay)
      r_lost := r_lost - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c
                  where c.batch_id = b.id and c.is_manual and c.status <> 'cancelled' and c.session_date between greatest(r_w, v_from) and r_w + 6), 0);
      r_budget := r_budget || jsonb_build_object(r_w::text, r_lost);
     end if;
     r_lost := (r_budget->>r_w::text)::numeric;
     -- UNIT-WEEK-HOURS: this unit's own share of the hours its week loses (its master hours a week / the batch's), less its backups that week
     r_ucap := coalesce((select sum((select sum(extract(epoch from (t.end_time - t.start_time)) / 3600.0) from public.batch_week_times t
                                       where t.batch_id = b.id and t.weekday = extract(isodow from o.d)::integer))
                           from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from, v_s[i]), least(r_w + 6, v_max, v_e[i]))) o(d)), 0)
               * least(1, coalesce(coalesce(v_rate[i], v_wk) / nullif(v_wk, 0), 1))
               - coalesce((select sum(extract(epoch from (c.end_time - c.start_time)) / 3600.0) from public.class_sessions c
                            where c.unit_batch_id = v_ub[i] and c.is_manual and c.status <> 'cancelled' and c.session_date between greatest(r_w, v_from) and r_w + 6), 0);
     for r_x in select y from jsonb_array_elements(public.backup_week_slots(r_rule, b.id, r_w)) y loop
      exit when r_lost <= 0.01 or v_left[i] <= 0.01 or r_ucap <= 0.01;
      r_d := r_w + ((r_x->>'weekday')::integer - 1); r_s := (r_x->>'start')::time; r_e := (r_x->>'end')::time;

      -- rule-policy: technical continuous-backups 2026-12-14 owner: cap a saved slot by the unit's own losses for both backup modes.
      r_e := r_s + least(r_e - r_s, make_interval(secs => least(r_lost, v_left[i], r_ucap) * 3600));
      continue when r_d < v_from or r_d < v_s[i] or r_d > v_e[i] or r_d = any(v_off);
      continue when exists (select 1 from public.class_sessions o where o.batch_id = b.id and o.session_date = r_d and o.status <> 'cancelled' and o.start_time < r_e and o.end_time > r_s);
      r_h := extract(epoch from (r_e - r_s)) / 3600.0;
      -- CLASS-CHECKS-ONCE: a backup slot is checked at once, so a refused slot is skipped (next slot tried) as before
      perform set_config('lms.class_checks_later', '', true);
      begin
       insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id, is_manual)
        values (r_d, r_s, r_e, 'theory', v_unit[i], 'scheduled', case when v_bare then null else coalesce(nullif(r_x->>'roomId', '')::uuid, public.batch_pick('room', b.room_id)) end,
                case when v_bare then null else coalesce(nullif(r_x->>'trainerId', '')::uuid, public.batch_pick('trainer', b.default_trainer_id)) end, b.id, v_ub[i], b.intake_id, true) -- BACKUP-EXTRA-STAFF
        returning id into r_id;
      exception when others then perform set_config('lms.class_checks_later', 'on', true); continue; -- a clash: the next slot is tried
      end;
      perform set_config('lms.class_checks_later', 'on', true);
      select string_agg(distinct coalesce((select ph.name from hr.public_holidays ph where ph.holiday_date = o.d and ph.status = 'confirmed' limit 1),
               (select ab.label from public.academic_breaks ab where o.d between ab.start_date and ab.end_date and (ab.course_id is null or ab.course_id = v_course) limit 1)), ', ')
        into r_names from unnest(public.course_backup_holidays(v_course, greatest(r_w, v_from), least(r_w + 6, v_max))) o(d) where extract(isodow from o.d)::integer = any(r_wd);
      perform public.lms_audit('backup_class_added', 'class', r_id::text, 'Backup hours (the batch''s backup slots)', null,
        jsonb_build_object('code', v_code[i], 'date', r_d, 'start', r_s, 'end', r_e, 'unitBatch', v_ub[i], 'lost', coalesce(r_names, ''), 'rule', true, 'extra', coalesce((r_x->>'extra')::boolean, false)));
      v_left[i] := v_left[i] - r_h; r_lost := r_lost - r_h; r_ucap := r_ucap - r_h; v_total := v_total + 1;
     end loop;
     r_budget := jsonb_set(r_budget, array[r_w::text], to_jsonb(r_lost));
     r_w := r_w + 7;
    end loop;
   end loop;
  end if;
 end;
 update public.intake_batch_units x set sessions = (select count(*) from public.class_sessions c where c.unit_batch_id = x.id and c.status <> 'cancelled')
  where x.id = any(v_ub);
 perform set_config('lms.master_sync', v_sync, true); perform set_config('lms.bulk_classes', v_bulk, true);

 -- rule-policy: technical continuous-backups 2026-12-14 owner: apply the saved rule after reconstruction and audit shortages per week.
 if v_prereq then
   v_total := v_total + public.batch_prereq_backups_from(b.id, v_from);
   select array_agg(greatest(0, coalesce(cu.slit_hours, cu.nominal_hours, 0) - coalesce(s.hours, 0)) order by q.ord)
     into v_left from unnest(v_ub) with ordinality q(id, ord)
     join public.intake_batch_units u on u.id = q.id join public.cms_course_units cu on cu.id = u.unit_id
     left join lateral (select sum(extract(epoch from (c.end_time - c.start_time)) / 3600) hours
       -- rule-policy: technical continuous-backups 2026-12-14 owner: Use the existing batch schedule, attendance checks and saved backup rule within the affected week.
       from public.class_sessions c where c.unit_batch_id = q.id and c.status <> 'cancelled') s on true;
 else
   perform public.batch_backup_week_audit(b.id, v_from, v_max);
 end if;
 -- a unit that does not get its hours inside its dates
 select string_agg(format('%s is %s hours short (%s – %s)', v_code[q.j], trim_scale(round(v_left[q.j], 1)), to_char(v_s[q.j], 'DD Mon YYYY'), to_char(v_e[q.j], 'DD Mon YYYY')), '; ')
   into v_short from generate_series(1, n) q(j) where not v_free[q.j] and v_left[q.j] > 0.01;
 if v_short is not null then
  if v_strict then
   raise exception 'The batch''s class times do not give every unit its hours inside its dates: %. Add class times or move the unit in the master calendar.', v_short
    using errcode = '23514';
  end if;
  perform public.lms_audit('batch_hours_short', 'intake_batch', b.id::text, v_short, null, jsonb_build_object('from', v_from));
 end if;
 perform public.class_checks_later_end(v_later);
 return v_total;
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_run_ensure_core(p_batch uuid, p_before date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b public.intake_batches; g public.cohort_groups; c public.course_prereq_calendars; r record; w jsonb; v_ub uuid; v_cycle integer; v_units jsonb := '[]'::jsonb;
 v_made integer := 0; v_reused integer := 0; v_k integer; v_n integer; v_start date; v_end date; v_new jsonb := '{}'::jsonb; v_later text; v_prev date;
begin
 select * into b from public.intake_batches where id = p_batch and archived_at is null;
 if b.id is null or b.cohort_type <> 'prerequisite' then raise exception 'Prerequisite batch not found.' using errcode = 'P0002'; end if;
 select * into g from public.cohort_groups where id = coalesce(b.group_id, (select x.group_id from public.intake_batches x where x.id = b.parallel_of));
 if g.id is null then return null; end if;
 select * into c from public.course_prereq_calendars where course_id = g.course_id and calendar = lower(g.calendar);
 if c.course_id is null then return null; end if;
 select min(x.start_date), max(x.end_date) into v_start, v_end from public.prereq_run_plan(g.course_id, g.calendar, p_before) x;
 if v_start is null then return null; end if;
 -- CLASS-CHECKS-ONCE: only a run ending on or after the master start before p_before (and before p_before) can serve p_before
 -- (prereq_run_target is the first master start after a run's end), so the others are not worked out
 select max(z.s) into v_prev from (select m.start_date s from public.course_coe_units m where lower(g.calendar) = 'coe' and m.course_id = g.course_id and m.start_date < p_before
   union all select m.start_date from public.course_voe_units m where lower(g.calendar) = 'voe' and m.course_id = g.course_id and m.start_date < p_before) z;
 -- PREREQ-EXACT-HOURS: an empty run for this unit start laid on other dates (the old rounding) is set aside first
 perform public.prereq_run_set_aside(b.id, x.cycle) from (select u.cycle from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled' group by u.cycle
   having case when max(u.end_date) < p_before and (v_prev is null or max(u.end_date) >= v_prev)
               then public.prereq_run_target(g.course_id, g.calendar, max(u.end_date)) = p_before else false end
      and (min(u.start_date) <> v_start or max(u.end_date) <> v_end)) x;
 for r in select * from public.prereq_run_plan(g.course_id, g.calendar, p_before) x order by x.start_date loop
  select x.id into v_ub from public.intake_batch_units x where x.batch_id = b.id and x.unit_id = r.unit_id and x.status <> 'cancelled'
     and x.start_date = r.start_date and x.end_date = r.end_date
     and coalesce(current_setting('lms.prereq_run_parallel', true), '') <> 'on' -- PREREQ-MASTER-RUNS: a parallel run is laid anew
   order by x.created_at limit 1;
  if v_ub is not null then
   v_reused := v_reused + 1;
  else
   if v_cycle is null then v_cycle := coalesce((select max(x.cycle) from public.intake_batch_units x where x.batch_id = b.id), 0) + 1; end if;
   insert into public.intake_batch_units(batch_id, unit_id, batch_type, course_id, start_date, end_date, capacity, trainer_id, classroom_id, name, sort, cycle)
    values (b.id, r.unit_id, 'prerequisite', g.course_id, r.start_date, r.end_date, b.capacity, null, null,
     left(coalesce(b.name, b.code) || ' · ' || coalesce(r.code, '') || ' · before ' || to_char(p_before, 'DD Mon YYYY'), 120),
     (select coalesce(max(x.sort), 0) + 1 from public.intake_batch_units x where x.batch_id = b.id), v_cycle)
    returning id into v_ub;
   v_new := v_new || jsonb_build_object(r.unit_id::text, v_ub); -- CLASS-CHECKS-ONCE: the run's classes go in below, in one insert
   v_made := v_made + 1;
  end if;
  v_units := v_units || jsonb_build_object('id', v_ub, 'unitId', r.unit_id, 'code', r.code, 'start', r.start_date, 'end', r.end_date, 'hours', r.hours, 'days', r.class_days);
 end loop;
 if v_new <> '{}'::jsonb then
  v_later := public.class_checks_later_begin();
  -- rule-policy: technical prereq-exact-hours 2026-12-12 owner (PREREQ-EXACT-HOURS): only the rule's classes (the hours, no rest of the week); no configurable value.
  insert into public.class_sessions(session_date, start_time, end_time, session_type, unit_id, status, room_id, trainer_id, batch_id, unit_batch_id, intake_id)
   select x.session_date, x.start_time, x.end_time, x.session_type, x.unit_id, 'scheduled', null, null, b.id, (v_new->>x.unit_id::text)::uuid, b.intake_id
     from public.prereq_run_sessions(g.course_id, g.calendar, p_before, null) x where v_new ? x.unit_id::text;
  update public.intake_batch_units u set sessions = least((select count(*) from public.class_sessions cs where cs.unit_batch_id = u.id), 1000)
   where u.id in (select (v.value #>> '{}')::uuid from jsonb_each(v_new) v);
  perform public.class_checks_later_end(v_later);
 end if;
 -- PREREQ-BACKUP-HOURS: the backup classes given at placement (lms.backup_classes) for this run's units, so their hours count
 -- CLASS-CHECKS-ONCE: backup classes are checked at once (a refused slot is skipped there, next slot tried)
 v_later := coalesce(current_setting('lms.class_checks_later', true), ''); perform set_config('lms.class_checks_later', '', true);
 perform public.prereq_run_backup_add(b.id, v_units);
 perform set_config('lms.class_checks_later', v_later, true);
 -- CLASS-CHECKS-ONCE: inside a side sync the batch dates are set once, after all its runs (prereq_batch_runs_sync)
 if v_made > 0 and coalesce(current_setting('lms.prereq_dates_later', true), '') <> 'on' then
  update public.intake_batches x set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = b.id and u.status <> 'cancelled')
   where x.id = b.id;
 end if;
 if v_made > 0 then
  perform public.lms_audit('prereq_run_made', 'cohort', b.id::text, null, null, jsonb_build_object('before', p_before, 'start', v_start, 'end', v_end, 'units', v_units));
 end if;
 return jsonb_build_object('batchId', b.id, 'before', p_before, 'start', v_start, 'end', v_end, 'made', v_made, 'reused', v_reused, 'units', v_units);
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_batch_runs_sync(p_course text, p_side text, p_pre uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_pre uuid; v_cal text; x record; a record; v_s date; v_e date; v_run jsonb; v_to date; v_ub uuid; v_have text[];
  v_made integer := 0; v_moved integer := 0; v_aside integer := 0; v_today date := (now() at time zone public.institution_tz())::date;
  v_flag text := coalesce(current_setting('lms.prereq_release', true), ''); v_targets date[]; v_memo text;
  v_bkc text := coalesce(current_setting('lms.backup_classes', true), ''); v_bkr text := coalesce(current_setting('lms.backup_rule_pre', true), '');
  v_later text; v_dl text; v_ld text;
begin
 v_pre := p_pre; -- REGULAR-PICKS-PREREQ: one PreReq batch of the side
 if v_pre is null or not exists (select 1 from public.course_prereq_units(p_course)) then return null; end if;
 select g.calendar into v_cal from public.intake_batches b join public.cohort_groups g on g.id = coalesce(b.group_id, (select y.group_id from public.intake_batches y where y.id = b.parallel_of)) where b.id = v_pre;
 perform set_config('lms.prereq_release', 'on', true);
 v_memo := coalesce(current_setting('lms.prereq_units_memo', true), '');
 perform set_config('lms.pu_' || md5(p_course), '', true); perform set_config('lms.prereq_units_memo', 'on', true); -- worked out once in this sync
 -- the runs are laid as the batch's own (a placement's backup classes go into its run when the student is placed, not here)
 perform set_config('lms.backup_classes', '', true); perform set_config('lms.backup_rule_pre', '', true);
 -- rule-policy: technical prereq-master-runs 2026-12-16 owner (PREREQ-MASTER-RUNS): a PreReq run before every master unit start; no configurable value.
 select coalesce(array_agg(distinct m.start_date order by m.start_date), '{}') into v_targets from public.master_side_rows(p_course, lower(p_side)) m where m.start_date > v_today;
 select coalesce(array_agg(z.before || '/' || z.start_date), '{}') into v_have from public.prereq_master_runs(v_pre) z where z.before is not null;
 -- CLASS-CHECKS-ONCE (owner 2026-12-16 "make it faster"): the new runs are laid with their checks, batch dates and course trainers / locations done once
 -- rule-policy: technical class-checks-once 2026-12-16 owner (CLASS-CHECKS-ONCE): checks run once after the runs are laid, same rules; no configurable value.
 v_later := public.class_checks_later_begin();
 v_dl := coalesce(current_setting('lms.prereq_dates_later', true), ''); v_ld := coalesce(current_setting('lms.links_defer', true), '');
 perform set_config('lms.prereq_dates_later', 'on', true); perform set_config('lms.links_defer', 'on', true);
 foreach v_to in array v_targets loop
  select min(y.start_date) into v_s from public.prereq_run_plan(p_course, v_cal, v_to) y;
  continue when v_s is null or v_s < v_today or (v_to || '/' || v_s) = any (v_have);
  v_run := public.prereq_run_ensure(v_pre, v_to);
  v_made := v_made + coalesce((v_run->>'made')::int, 0);
 end loop;
 perform set_config('lms.prereq_dates_later', v_dl, true); perform set_config('lms.links_defer', v_ld, true);
 if v_made > 0 then
  update public.intake_batches ib set
    start_date = (select min(u.start_date) from public.intake_batch_units u where u.batch_id = v_pre and u.status <> 'cancelled'),
    end_date = (select max(u.end_date) from public.intake_batch_units u where u.batch_id = v_pre and u.status <> 'cancelled')
   where ib.id = v_pre;
  if v_ld <> 'on' then
   begin perform public.course_trainers_refresh(p_course); perform public.course_locations_refresh(p_course); exception when others then null; end;
  end if;
 end if;
 perform public.class_checks_later_end(v_later);
 for x in select * from public.prereq_master_runs(v_pre) z where z.start_date > v_today loop
  select min(y.start_date), max(y.end_date) into v_s, v_e from public.prereq_run_plan(p_course, v_cal, x.before) y;
  continue when x.before is not null and v_s = x.start_date and v_e = x.end_date and x.before = any (v_targets);
  if x.students > 0 then
   select min(z) into v_to from unnest(v_targets) z where z > x.end_date;
   v_to := coalesce(v_to, (select max(z) from unnest(v_targets) z));
   continue when v_to is null;
   v_run := public.prereq_run_for_student(v_pre, v_to);
   continue when v_run is null or (v_run->>'cycle')::int is not distinct from x.cycle;
   for a in select al.enrolment_id, al.unit_id from public.batch_allocations al
             where al.batch_id in (select (j->>'id')::uuid from jsonb_array_elements(x.units) j) and al.allocation_status in ('active', 'suspended') loop
    select (j->>'id')::uuid into v_ub from jsonb_array_elements(v_run->'units') j where j->>'unitId' = a.unit_id limit 1;
    continue when v_ub is null;
    perform public.batch_move_student(a.enrolment_id, v_ub, 'PreReq run moved with the master unit start', true);
    v_moved := v_moved + 1;
   end loop;
  end if;
  v_aside := v_aside + public.prereq_run_set_aside(v_pre, x.cycle);
 end loop;
 perform public.batch_soft_sync(v_pre); -- empty runs hold nothing; a run with students keeps its room and trainer
 perform set_config('lms.backup_classes', v_bkc, true); perform set_config('lms.backup_rule_pre', v_bkr, true);
 perform set_config('lms.prereq_release', v_flag, true);
 perform set_config('lms.prereq_units_memo', v_memo, true); perform set_config('lms.pu_' || md5(p_course), '', true);
 return jsonb_build_object('course', p_course, 'side', lower(p_side), 'prereqBatch', v_pre, 'runsMade', v_made, 'moved', v_moved, 'setAside', v_aside);
end $function$;
