-- NEW-BATCH-BARE (owner 2026-12-17, on New batch: "allow to create batch with name and Seat only dont block resources nor allowing student
-- allocation from here"). Not AVETMISS (no reportable column added or changed). rules-register: NEW-BATCH-BARE
-- batch_make_bare makes a PreReq / Regular batch with its name and seats only: switched off, no class times, no trainer or room, no student,
-- no classes. It follows the course and side's first batch of its kind (parallel_of), like every next batch. It is switched on by moving a
-- student into it from its Status drop-down (BATCH-STATUS-DROPDOWN): Move sets its class times, trainer and room and lays its classes then.
-- The first batch of a side is still made with its first student (Place student). No student record or anything reportable is changed.
-- rule-policy: technical new-batch-bare 2026-12-17 owner (NEW-BATCH-BARE): a new batch is a name and seats; no configurable value.

CREATE OR REPLACE FUNCTION public.batch_make_bare(p_kind text, p_group uuid, p_name text, p_seats integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g public.cohort_groups; m public.intake_batches; v_id uuid; v_code text; v_name text; v_n integer; v_pre text;
begin
 -- NEW-BATCH-BARE: name and seats only; nothing booked, nobody placed
 -- rule-policy: technical new-batch-bare 2026-12-17 owner (NEW-BATCH-BARE): a new batch is a name and seats; no configurable value.
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can make a batch.' using errcode = '42501'; end if;
 if p_kind not in ('prerequisite', 'regular') then raise exception 'Pick PreReq or Regular.' using errcode = '22023'; end if;
 select * into g from public.cohort_groups where id = p_group and archived_at is null;
 if g.id is null then raise exception 'Intake not found.' using errcode = 'P0002'; end if;
 if p_seats is not null and (p_seats < 1 or p_seats > 1000) then raise exception 'Seats are a whole number from 1 to 1000.' using errcode = '22023'; end if;
 select * into m from public.intake_batches x where x.group_id = g.id and x.cohort_type = p_kind and x.archived_at is null order by x.start_date nulls last, x.created_at limit 1;
 if m.id is null then
  raise exception 'Place the first % student first: the first % batch is made with them.', case when lower(g.calendar) = 'voe' then 'VoE' else 'CoE' end,
   case when p_kind = 'regular' then 'Regular' else 'PreReq' end using errcode = '23514';
 end if;
 v_pre := case when p_kind = 'regular' then 'R' else 'P' end;
 v_n := (select count(*) from public.intake_batches x where x.intake_id = m.intake_id and x.cohort_type = p_kind) + 1;
 v_code := v_pre || v_n;
 while exists (select 1 from public.intake_batches x where x.intake_id = m.intake_id and lower(x.code) = lower(v_code)) loop v_n := v_n + 1; v_code := v_pre || v_n; end loop;
 v_name := coalesce(nullif(btrim(coalesce(p_name, '')), ''), v_code || case when p_kind = 'regular' then ' (Regular)' else ' (PreReq)' end);
 if exists (select 1 from public.intake_batches x where x.archived_at is null and x.course_id = m.course_id and lower(x.name) = lower(v_name)) then
  raise exception 'A batch of this course is already called %: give it another name.', v_name using errcode = '23505';
 end if;
 insert into public.intake_batches(intake_id, code, name, capacity, course_id, cohort_type, calendar, status, updated_by, group_id, parallel_of, made_manually, is_active, held_at)
  values (m.intake_id, v_code, left(v_name, 120), coalesce(p_seats, g.capacity, m.capacity), m.course_id, p_kind, m.calendar, 'planned', auth.uid(), null, m.id, true, false, now())
  returning id into v_id;
 perform public.lms_audit('batch_made_manually', 'cohort', v_id::text, null, null, jsonb_build_object('group', g.id, 'type', p_kind, 'bare', true, 'seats', p_seats));
 return jsonb_build_object('batchId', v_id, 'name', left(v_name, 120));
end $function$;
REVOKE ALL ON FUNCTION public.batch_make_bare(text,uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.batch_make_bare(text,uuid,text,integer) TO authenticated, service_role;
