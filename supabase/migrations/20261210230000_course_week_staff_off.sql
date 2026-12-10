-- COURSE-WEEK-STAFF-OFF (owner 2026-12-10: "it shows Trainer not on this course on live, update the db, it's wrong"): a trainer or room taken
-- off a course was cleared from the batch's classes and default, but the course's weekly class times (intake_class_times of the course's
-- intakes, read by a Regular batch's week) and a batch's own week (batch_week_times) still named them, so the batch week showed
-- "Trainer not on this course". course_staff_off now clears those too; a repair clears names no longer on their course (empty = the batch's
-- default / its classes' own trainer and room are used).
create or replace function public.course_staff_off(p_course text, p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path to 'public', 'hr', 'pg_temp' as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; v_prev text; b uuid; v_left jsonb; v_name text;
begin
  v_prev := coalesce(current_setting('lms.admin_override', true), '');
  perform set_config('lms.admin_override', 'on', true);
  -- COURSE-WEEK-STAFF-OFF: the course's own weekly class times (its intakes' week, which a Regular batch reads) stop naming them too
  if p_kind = 'trainer' then
    update public.intake_class_times t set trainer_id = null where t.trainer_id = p_id and t.intake_id in (select ci.id from public.course_intakes ci where ci.course_id = p_course);
  else
    update public.intake_class_times t set room_id = null where t.room_id = p_id and t.intake_id in (select ci.id from public.course_intakes ci where ci.course_id = p_course);
  end if;
  for b in select ib.id from public.intake_batches ib where ib.course_id = p_course and ib.archived_at is null and (ib.end_date is null or ib.end_date >= v_today) loop
    if p_kind = 'trainer' then
      update public.intake_batches set default_trainer_id = null where id = b and default_trainer_id = p_id;
      update public.intake_class_times set trainer_id = null where batch_id = b and trainer_id = p_id;
      update public.batch_week_times set trainer_id = null where batch_id = b and trainer_id = p_id;
      update public.class_sessions set trainer_id = null where batch_id = b and trainer_id = p_id and session_date >= v_today and status <> 'cancelled';
    else
      update public.intake_batches set room_id = null where id = b and room_id = p_id;
      update public.intake_class_times set room_id = null where batch_id = b and room_id = p_id;
      update public.batch_week_times set room_id = null where batch_id = b and room_id = p_id;
      update public.class_sessions set room_id = null where batch_id = b and room_id = p_id and session_date >= v_today and status <> 'cancelled';
    end if;
    v_left := public.batch_fill_staff(b, p_kind, p_id);
    if (v_left->>'missing')::int > 0 and public.batch_has_students(b) then
      if p_kind = 'trainer' then select btrim(concat_ws(' ', first_name, last_name)) into v_name from hr.staff_profiles where id = p_id;
      else select name into v_name from public.classrooms where id = p_id; end if;
      raise exception '% can''t come off % yet: no other % of the course is free for the class on % (% class% in all). Add one to the course first.',
        coalesce(nullif(v_name, ''), 'This ' || p_kind), v_left->>'course', p_kind, v_left->>'first', v_left->>'missing', case when (v_left->>'missing')::int = 1 then '' else 'es' end
        using errcode = '23514';
    end if;
  end loop;
  perform set_config('lms.admin_override', v_prev, true);
end $$;
revoke all on function public.course_staff_off(text, text, uuid) from public, anon;

do $repair$ begin
  perform set_config('lms.admin_override', 'on', true);
  update public.intake_class_times t set trainer_id = null from public.course_intakes ci
   where ci.id = t.intake_id and t.trainer_id is not null
     and not exists (select 1 from public.course_trainers ct join hr.staff_profiles p on p.id = ct.staff_id and p.status = 'active'
                      where ct.course_id = ci.course_id and ct.staff_id = t.trainer_id and ct.status = 'confirmed');
  update public.intake_class_times t set room_id = null from public.course_intakes ci
   where ci.id = t.intake_id and t.room_id is not null
     and not exists (select 1 from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active
                      where d.course_id = ci.course_id and d.room_id = t.room_id);
  update public.batch_week_times w set trainer_id = null from public.intake_batches ib
   where ib.id = w.batch_id and w.trainer_id is not null
     and not exists (select 1 from public.course_trainers ct join hr.staff_profiles p on p.id = ct.staff_id and p.status = 'active'
                      where ct.course_id = ib.course_id and ct.staff_id = w.trainer_id and ct.status = 'confirmed');
  update public.batch_week_times w set room_id = null from public.intake_batches ib
   where ib.id = w.batch_id and w.room_id is not null
     and not exists (select 1 from public.course_default_rooms d join public.classrooms r on r.id = d.room_id and r.is_active
                      where d.course_id = ib.course_id and d.room_id = w.room_id);
  perform set_config('lms.admin_override', '', true);
end $repair$;
