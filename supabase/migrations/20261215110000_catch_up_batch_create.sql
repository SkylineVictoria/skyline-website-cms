-- CATCH-UP-CREATE (owner 2026-12-15: "catchup batch should not allow unit selection nor fix end date and follow same view as other plz"):
-- Create batch › Catch-up batch makes a Catch-up batch of the intake side by hand like the Regular / PreReq ones: only its weekly class times,
-- trainer and room (the tick grid); no unit and no end date (each student's missed unit is added to it later, with its own dates, by
-- "Add a unit" / Assign as before). Named C<n> (Catch-up); marked made_manually; starts deactivated.
-- rule-policy: technical catch-up-create 2026-12-15 owner (CATCH-UP-CREATE): a hand-made Catch-up batch without units; no configurable value.

create or replace function public.catch_up_batch_create(p_group uuid, p_week jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g public.cohort_groups; v_intake uuid; v_code text; v_name text; v_n int; v_tr uuid; v_room uuid; v_id uuid;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if p_week is null or jsonb_typeof(p_week) <> 'array' or jsonb_array_length(p_week) = 0 then
  raise exception 'Pick the class times of the new Catch-up batch.' using errcode = '22023';
 end if;
 if exists (select 1 from jsonb_array_elements(p_week) w where nullif(w->>'trainerId', '') is null or nullif(w->>'roomId', '') is null) then
  raise exception 'Pick a trainer and a room for every class time.' using errcode = '22023';
 end if;
 select (w->>'trainerId')::uuid into v_tr from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 select (w->>'roomId')::uuid into v_room from jsonb_array_elements(p_week) w group by 1 order by count(*) desc, 1 limit 1;
 perform public.batch_pick_check(g.course_id, v_tr, v_room, g.capacity);
 v_intake := public.course_bridge_intake(g.course_id, g.calendar);
 -- rule-policy: technical catch-up-create 2026-12-15 owner (CATCH-UP-CREATE): C<n> (Catch-up) and a free code; no configurable value.
 select count(*) + 1 into v_n from public.intake_batches x where x.group_id = g.id and x.cohort_type = 'catch_up' and x.archived_at is null;
 loop
  v_name := 'C' || v_n || ' (Catch-up)';
  exit when not exists (select 1 from public.intake_batches x where x.group_id = g.id and x.archived_at is null and lower(x.name) = lower(v_name));
  v_n := v_n + 1;
 end loop;
 v_code := 'CU' || v_n;
 while exists (select 1 from public.intake_batches where intake_id = v_intake and lower(code) = lower(v_code)) loop v_code := v_code || 'b'; end loop;
 perform set_config('lms.manual_batch', 'on', true);
 insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id, room_id, default_trainer_id, made_manually)
  values (v_intake, v_code, v_name, g.capacity, g.course_id, 'catch_up', g.calendar, 'planned', auth.uid(), g.id, v_room, v_tr, true)
  returning id into v_id;
 perform public.parallel_week_store(v_id, p_week);
 perform set_config('lms.manual_batch', '', true);
 perform public.batch_set_active(v_id, false);
 perform public.lms_audit('batch_made_manually', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', 'catch_up', 'trainer', v_tr, 'room', v_room));
 return jsonb_build_object('batchId', v_id, 'name', v_name);
end $$;
revoke all on function public.catch_up_batch_create(uuid, jsonb) from public, anon;
grant execute on function public.catch_up_batch_create(uuid, jsonb) to authenticated;
