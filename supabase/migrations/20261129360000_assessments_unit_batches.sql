-- CONTINUOUS-ENROLMENT 6.3 ASSESSMENTS (owner 2026-11-29: "go"; chosen: an assessment is assigned to a unit batch). The first area moved off the
-- intake. Hosted had no assignments and no sign-offs, so nothing is converted; assignments to an intake keep working as before.
--   * asm_assignments.unit_batch_id: the unit batch (intake_batch_units, one unit's delivery) the assessment is assigned to. Trigger
--     a00_asm_unit_batch checks the batch teaches the assessment's unit, fills intake_id with the batch's cohort intake or the course's bridge
--     intake (6.2a, so the existing screens and joins keep working) and, when no dates are given, takes the window from the batch's dates
--     (start 00:00 to end 23:59, institution time). One assignment per version and batch (the per-intake uniqueness now applies to intake
--     assignments only).
--   * Who takes it (asm_assignment_eligible): the students allocated to the batch (batch_allocations active, enrolment active), plus the
--     students staff add, minus those staff exclude. An intake assignment still takes the intake's active students.
--   * Assessors: the batch's trainer (instead of the bridge intake's trainers) plus the named assessors; the batch trainer may sign off a
--     student allocated to a batch of that unit (with the trainer role when required, as for intake trainers).
--   * Sign-off: the outcome row keeps the intake only when the student is enrolled in it, so it reaches the student's unit record
--     (lms_unit_students -> student_units, the AVETMISS 20 / 70 / 30 rules unchanged).
--   * asm_admin: assignment_create takes unitBatchIds (as batchIds for intakes); assignment_list filters by unitBatchId; the JSON carries
--     unitBatchId / unitBatch. asm_unit_batches(assessment): the batches of the assessment's unit for the Assign screen.
--   * Joining or leaving an intake no longer touches unit batch assignments (allocations decide).
begin;

alter table public.asm_assignments add column if not exists unit_batch_id uuid references public.intake_batch_units(id) on delete restrict;
create index if not exists asm_assignments_unit_batch_idx on public.asm_assignments(unit_batch_id) where unit_batch_id is not null;
drop index if exists public.asm_assignments_version_intake_key;
create unique index asm_assignments_version_intake_key on public.asm_assignments(version_id, intake_id) where unit_batch_id is null;
create unique index if not exists asm_assignments_version_unit_batch_key on public.asm_assignments(version_id, unit_batch_id) where unit_batch_id is not null;

create or replace function public.asm_assignments_unit_batch()
returns trigger language plpgsql security definer set search_path = public as $$
declare b public.intake_batch_units; v_unit text; v_intake uuid; v_load text;
begin
  if new.unit_batch_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.unit_batch_id is not distinct from old.unit_batch_id then return new; end if;
  select * into b from public.intake_batch_units where id = new.unit_batch_id;
  if b.id is null or b.status = 'cancelled' then raise exception 'Batch not found or cancelled' using errcode = 'P0002'; end if;
  select a.unit_id into v_unit from public.asm_assessments a where a.id = new.assessment_id;
  if b.unit_id is distinct from v_unit then raise exception 'The batch teaches another unit than the assessment' using errcode = '22023'; end if;
  select ib.intake_id into v_intake from public.intake_batches ib where ib.id = b.batch_id;
  if v_intake is null then
    -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a unit batch assignment carries the course's bridge intake; fixed, no configurable value.
    v_load := case when b.coe_schedule_id is not null and exists (select 1 from public.course_intakes i where i.course_id = b.course_id and i.study_load = 'coe' and i.ongoing and i.archived_at is null) then 'coe' else 'voe' end;
    v_intake := public.course_bridge_intake(b.course_id, v_load);
  end if;
  new.intake_id := v_intake;
  new.intake_unit_id := null;
  if tg_op = 'INSERT' then
    new.window_from_master := new.available_from is null and new.due_at is null;
    new.available_from := coalesce(new.available_from, (b.start_date::timestamp) at time zone public.institution_tz());
    new.due_at := coalesce(new.due_at, ((b.end_date::timestamp) + interval '23 hours 59 minutes') at time zone public.institution_tz());
  end if;
  return new;
end $$;
revoke all on function public.asm_assignments_unit_batch() from public, anon, authenticated;
drop trigger if exists a00_asm_unit_batch on public.asm_assignments;
create trigger a00_asm_unit_batch before insert or update of unit_batch_id on public.asm_assignments for each row execute function public.asm_assignments_unit_batch();

create or replace function public.asm_assignment_eligible(p_assignment uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
 select e.student_id from public.asm_assignments a join public.intake_enrolments e on e.intake_id = a.intake_id and e.status = 'active'
 where a.id = p_assignment and a.status <> 'cancelled' and a.unit_batch_id is null
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = e.student_id and s.excluded)
 union
 select e.student_id from public.asm_assignments a
   join public.batch_allocations ba on ba.batch_id = a.unit_batch_id and ba.allocation_status = 'active'
   join public.intake_enrolments e on e.id = ba.enrolment_id and e.status = 'active'
 where a.id = p_assignment and a.status <> 'cancelled'
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = e.student_id and s.excluded)
 union
 select s.student_id from public.asm_assignments a join public.asm_assignment_students s on s.assignment_id = a.id and s.added_manually and not s.excluded
 where a.id = p_assignment and a.status <> 'cancelled';
$$;

create or replace function public.asm_trainer_on_assignment(p_assignment uuid, p_profile uuid default public.asm_trainer_profile())
returns boolean language sql stable security definer set search_path = public as $$
 select p_profile is not null
  and (auth.uid() is null or p_profile = public.asm_trainer_profile() or public.asm_is_admin())
  and exists (
   select 1 from public.asm_assignments a
   left join public.intake_trainers bt on bt.intake_id = a.intake_id and bt.staff_id = p_profile and a.unit_batch_id is null
   left join public.intake_batch_units ub on ub.id = a.unit_batch_id and ub.trainer_id = p_profile
   left join public.asm_assignment_trainers at on at.assignment_id = a.id and at.staff_id = p_profile
   where a.id = p_assignment and (bt.staff_id is not null or ub.id is not null or at.staff_id is not null)
     and (auth.uid() is null or public.tenant_scope(a.tenant_id)));
$$;

-- The batches of the assessment's unit (Assign screen).
create or replace function public.asm_unit_batches(p_assessment uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.asm_assessments;
begin
  if not public.asm_is_admin() then raise exception 'Not authorised' using errcode = '42501'; end if;
  select * into a from public.asm_assessments where id = p_assessment;
  if a.id is null or not public.tenant_scope(a.tenant_id) then raise exception 'Assessment not found' using errcode = 'P0002'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', ub.id, 'name', coalesce(ub.name, cu.code || ' · ' || to_char(ub.start_date, 'FMDD Mon YYYY')),
      'type', ub.batch_type, 'startDate', ub.start_date, 'endDate', ub.end_date, 'status', ub.status,
      'load', case when ub.coe_schedule_id is not null then 'coe' when ub.voe_schedule_id is not null then 'voe' end,
      'students', (select count(*) from public.batch_allocations ba where ba.batch_id = ub.id and ba.allocation_status = 'active'),
      'trainer', (select btrim(sp.first_name || ' ' || sp.last_name) from hr.staff_profiles sp where sp.id = ub.trainer_id))
      order by ub.start_date, ub.id)
    from public.intake_batch_units ub left join public.cms_course_units cu on cu.id = ub.unit_id
   where ub.unit_id = a.unit_id and ub.status <> 'cancelled'
     and (a.course_id is null or ub.course_id is null or ub.course_id = a.course_id)), '[]'::jsonb);
end $$;
revoke all on function public.asm_unit_batches(uuid) from public, anon;
grant execute on function public.asm_unit_batches(uuid) to authenticated;

-- Anchored patches (each anchor must be found exactly as often as stated, or nothing is applied).
do $$
declare r record; d text; cur text := '';
begin
  for r in select * from (values
    (0, 'public.asm_admin(text,jsonb)', 'on conflict (version_id, intake_id) do nothing returning * into v_a;', 'on conflict (version_id, intake_id) where unit_batch_id is null do nothing returning * into v_a;', 1),
    (1, 'public.asm_admin(text,jsonb)', '  return jsonb_build_object(''ok'', n > 0 or jsonb_array_length(v_errs) = 0, ''created'', n, ''errors'', v_errs);', '  -- CONTINUOUS-ENROLMENT 6.3 assessments: assignments to unit batches (the students allocated to the batch, window = the batch''s dates).
  for v_bid in select ta.v::uuid from jsonb_array_elements_text(coalesce(d->''unitBatchIds'', ''[]'')) as ta(v) loop
   if not exists (select 1 from public.intake_batch_units ub where ub.id = v_bid and ub.unit_id = v_as.unit_id and ub.status <> ''cancelled'') then
    raise exception ''Batch % does not teach this unit'', v_bid using errcode = ''23503'';
   end if;
   insert into public.asm_assignments(assessment_id, version_id, unit_batch_id, available_from, due_at, late_until, reassign_rule, notes, created_by)
   values (v_as.id, v_ver.id, v_bid, public.asm_json_ts(d, ''availableFrom''), v_due, public.asm_json_ts(d, ''lateUntil''), case when d->>''reassignRule'' = ''keep'' then ''keep'' else ''follow_master'' end, coalesce(d->>''notes'', ''''), auth.uid())
   on conflict (version_id, unit_batch_id) where unit_batch_id is not null do nothing returning * into v_a;
   if v_a.id is null then v_errs := v_errs || jsonb_build_object(''unitBatchId'', v_bid, ''code'', ''exists'', ''message'', ''This version is already assigned to the batch.''); continue; end if;
   insert into public.asm_assignment_trainers(assignment_id, staff_id) select v_a.id, ta.v::uuid from jsonb_array_elements_text(coalesce(d->''trainerStaffIds'', ''[]'')) as ta(v) on conflict do nothing;
   perform public.asm_notify_trainers(v_a.id, ''published'', ''Assessment assigned to your batch: '' || v_as.title, ''Due '' || to_char(v_a.due_at at time zone (select public.institution_tz()), ''DD Mon YYYY HH24:MI'') || ''.'');
   perform public.asm_log(v_role, ''assignment_create'', ''assignment'', v_a.id::text, jsonb_build_object(''unitBatchId'', v_bid, ''versionId'', v_ver.id, ''dueAt'', v_a.due_at), v_as.tenant_id);
   n := n + 1;
  end loop;
  return jsonb_build_object(''ok'', n > 0 or jsonb_array_length(v_errs) = 0, ''created'', n, ''errors'', v_errs);', 1),
    (2, 'public.asm_admin(text,jsonb)', '     and (coalesce((d->>''includeCancelled'')::boolean, false) or a.status <> ''cancelled'')), ''[]'');', '     and (public.asm_json_uuid(d, ''unitBatchId'') is null or a.unit_batch_id = public.asm_json_uuid(d, ''unitBatchId''))
     and (coalesce((d->>''includeCancelled'')::boolean, false) or a.status <> ''cancelled'')), ''[]'');', 1),
    (3, 'public.asm_assignments_master_window()', 'if new.intake_id is null then return new; end if;', 'if new.intake_id is null or new.unit_batch_id is not null then return new; end if;', 1),
    (4, 'public.asm_assignment_json(asm_assignments)', '''batchId'', a.intake_id,', '''batchId'', a.intake_id, ''unitBatchId'', a.unit_batch_id, ''unitBatch'', (select jsonb_build_object(''id'', ub.id, ''name'', coalesce(ub.name, cu.code || '' · '' || to_char(ub.start_date, ''FMDD Mon YYYY'')), ''startDate'', ub.start_date, ''endDate'', ub.end_date, ''type'', ub.batch_type) from public.intake_batch_units ub left join public.cms_course_units cu on cu.id = ub.unit_id where ub.id = a.unit_batch_id),', 1),
    (5, 'public.asm_assignment_json(asm_assignments)', '(select bt.staff_id, ''batch'' as source from public.intake_trainers bt where bt.intake_id = a.intake_id', '(select bt.staff_id, ''batch'' as source from public.intake_trainers bt where bt.intake_id = a.intake_id and a.unit_batch_id is null
          union select ub.trainer_id, ''batch'' from public.intake_batch_units ub where ub.id = a.unit_batch_id and ub.trainer_id is not null', 1),
    (6, 'public.asm_student(text,jsonb)', '''batchName'', public.intake_group_name(i.id), ''availableFrom''', '''batchName'', coalesce((select coalesce(ub.name, to_char(ub.start_date, ''FMDD Mon YYYY'') || '' batch'') from public.intake_batch_units ub where ub.id = a.unit_batch_id), public.intake_group_name(i.id)), ''availableFrom''', 1),
    (7, 'public.asm_notify_trainers(uuid,text,text,text,uuid)', '(select bt.staff_id from public.intake_trainers bt where bt.intake_id = a.intake_id', '(select bt.staff_id from public.intake_trainers bt where bt.intake_id = a.intake_id and a.unit_batch_id is null
                                            union select ub.trainer_id from public.intake_batch_units ub where ub.id = a.unit_batch_id and ub.trainer_id is not null', 1),
    (8, 'public.asm_batch_enrolment_change()', 'x.intake_id = old.intake_id and x.status = ''open''', 'x.intake_id = old.intake_id and x.unit_batch_id is null and x.status = ''open''', 1),
    (9, 'public.asm_batch_enrolment_change()', 'x.intake_id = new.intake_id and x.status = ''open''', 'x.intake_id = new.intake_id and x.unit_batch_id is null and x.status = ''open''', 1),
    (10, 'public.asm_record_unit_outcome(jsonb,text)', 'if v_batch is not null and not exists (select 1 from public.intake_enrolments e where e.intake_id = v_batch and e.student_id = v_student) then', 'if v_batch is not null and not exists (select 1 from public.intake_enrolments e where e.intake_id = v_batch and e.student_id = v_student)
    and not exists (select 1 from public.asm_assignments g join public.batch_allocations ba on ba.batch_id = g.unit_batch_id join public.intake_enrolments e2 on e2.id = ba.enrolment_id
                     where g.intake_id = v_batch and e2.student_id = v_student) then', 1),
    (11, 'public.asm_record_unit_outcome(jsonb,text)', '  if not v_allowed then raise exception ''Only a trainer with the trainer role', '  -- (c) the trainer of a unit batch of this unit the student is allocated to (CONTINUOUS-ENROLMENT 6.3)
  if not v_allowed then
   v_allowed := exists (select 1 from public.intake_batch_units ub join public.batch_allocations ba on ba.batch_id = ub.id
                          join public.intake_enrolments e on e.id = ba.enrolment_id
                         where ub.unit_id = v_unit and ub.trainer_id = v_staff and e.student_id = v_student)
     and (public.asm_has_trainer_role(v_staff) or not coalesce((select s.require_trainer_role from public.asm_settings s
           where coalesce(s.tenant_id, ''00000000-0000-0000-0000-000000000000'') = coalesce(v_tenant, ''00000000-0000-0000-0000-000000000000'')), true));
  end if;
  if not v_allowed then raise exception ''Only a trainer with the trainer role', 1),
    (12, 'public.asm_record_unit_outcome(jsonb,text)', 'values (v_student, v_unit, v_assessment, v_batch, v_out,', 'values (v_student, v_unit, v_assessment, case when exists (select 1 from public.intake_enrolments e where e.intake_id = v_batch and e.student_id = v_student) then v_batch end, v_out,', 1)) v(ord, fn, a, b, n) order by fn, ord loop
    if r.fn <> cur then
      if cur <> '' then execute d; end if;
      cur := r.fn; d := pg_get_functiondef(r.fn::regprocedure);
    end if;
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception '%: anchor % not found % time(s)', r.fn, left(r.a, 60), r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $$;

commit;
