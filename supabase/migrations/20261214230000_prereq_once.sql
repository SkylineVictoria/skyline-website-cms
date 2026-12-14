-- PREREQ-ONCE (owner FIX-PACK 2026-12-14, part 2: "a student who has done the PreReq never gets it again").
-- 1. student_unit_satisfied: outcome 52 (RPL not granted) no longer counts as done. Done = 20 (office use done), 51 (RPL granted), 60
--    (credit transfer), and 61 (superseded) only when the unit superseding it (cms_course_units.tga_supersedes_code = its code) is Competent.
-- 2. student_prereq_state(student, course, unit): per PreReq unit "done" (label "Done (C / RPL / CT)"), "pending" ("In <batch> – result
--    pending": the student has a PreReq allocation for the unit - active, suspended or completed - with no Not Yet Competent result after it
--    and no Admin override after it) or "needed".
-- 3. Another PreReq for a unit only after NYC (lms_unit_students 30, or the latest signed outcome NYC), or an Admin / RTO Manager override with
--    a reason (prereq_rerun_allow: kept in prereq_rerun_overrides, logged as prereq_rerun_allowed).
-- 4. placement_plan_core: each PreReq unit carries state / label; the PreReq is needed only for units "needed" (a pending unit keeps its run
--    and waits for the result); the Regular start is the first unit start after the pending run; another PreReq start for a pending student is
--    refused. placement_save_core moves only "needed" units into a new run. prereq_on_demand ("moves to the next unit start") makes a run only
--    for "needed" units.
-- rule-policy: technical prereq-once 2026-12-14 owner (PREREQ-ONCE): a PreReq unit is done, pending or needed; a rerun only after NYC or an Admin override with a reason; no configurable value.

create table if not exists public.prereq_rerun_overrides (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete cascade,
  course_id text not null,
  unit_id text not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists prereq_rerun_overrides_student on public.prereq_rerun_overrides(student_id, unit_id);
alter table public.prereq_rerun_overrides enable row level security;
revoke all on public.prereq_rerun_overrides from anon, authenticated;
select public.admin_view_attach('public.prereq_rerun_overrides'::regclass);
comment on table public.prereq_rerun_overrides is 'PREREQ-ONCE: an Admin / RTO Manager allows another PreReq run for a unit the student is already in (reason kept, logged).';

CREATE OR REPLACE FUNCTION public.student_unit_satisfied(p_student uuid, p_course text, p_unit text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 -- rule-policy: technical prereq-on-demand 2026-12-09 owner (PREREQ-ON-DEMAND): Competent counts once office use is done (results signed before office use began count as they are).
 -- PREREQ-ONCE (owner 2026-12-14): 52 (RPL not granted) is not done; 61 (superseded) only when the superseding unit is Competent.
 select exists (select 1 from (
     select z.id, z.outcome, z.created_at from public.asm_unit_outcomes z
      where z.student_id = p_student and z.unit_id = p_unit and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
      order by z.signed_at desc limit 1) x
    where x.outcome = 'C'
      and (exists (select 1 from public.asm_office_use u where u.outcome_id = x.id and u.status = 'done')
           or (not exists (select 1 from public.asm_office_use u where u.outcome_id = x.id)
               and x.created_at < coalesce((select s.active_from from public.asm_office_use_settings s where s.id), 'infinity'::timestamptz))))
  or exists (select 1 from public.lms_unit_students s where s.student_id = p_student and s.course_id = p_course and s.unit_id = p_unit
              and (s.outcome_code in ('51', '60')
                   or (s.outcome_code = '20' and not exists (select 1 from public.asm_office_use u where u.student_id = p_student and u.unit_id = p_unit and u.status = 'awaiting'))
                   or (s.outcome_code = '61' and exists (
                        select 1 from public.cms_course_units cu join public.cms_course_units nu on nu.tga_supersedes_code = cu.code and nu.id <> cu.id
                          join public.lms_unit_students n on n.student_id = p_student and n.unit_id = nu.id and n.outcome_code = '20'
                         where cu.id = p_unit
                           and not exists (select 1 from public.asm_office_use u where u.student_id = p_student and u.unit_id = nu.id and u.status = 'awaiting')))));
$function$;

CREATE OR REPLACE FUNCTION public.student_prereq_state(p_student uuid, p_course text, p_unit text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_code text; a record;
begin
 if public.student_unit_satisfied(p_student, p_course, p_unit) then
  select s.outcome_code into v_code from public.lms_unit_students s
   where s.student_id = p_student and s.course_id = p_course and s.unit_id = p_unit and s.outcome_code in ('20', '51', '60', '61')
   order by s.outcome_recorded_at desc nulls last limit 1;
  return jsonb_build_object('state', 'done', 'outcome', coalesce(v_code, 'C'),
    'label', 'Done (' || case v_code when '51' then 'RPL' when '60' then 'CT' else 'C' end || ')');
 end if;
 -- the latest PreReq allocation for the unit
 select x.id ub, x.end_date, coalesce(b.name, b.code) batch, b.id batch_id, al.allocated_at, al.allocation_status into a
   from public.batch_allocations al join public.intake_enrolments en on en.id = al.enrolment_id
   join public.intake_batch_units x on x.id = al.batch_id join public.intake_batches b on b.id = x.batch_id
  where en.student_id = p_student and en.course_id = p_course and x.unit_id = p_unit and x.batch_type = 'prerequisite'
    and al.allocation_status in ('active', 'suspended', 'completed')
  order by al.allocated_at desc nulls last limit 1;
 if a.ub is not null
    -- Not Yet Competent since: another run is allowed
    and not exists (select 1 from public.lms_unit_students s where s.student_id = p_student and s.course_id = p_course and s.unit_id = p_unit and s.outcome_code = '30')
    and not exists (select 1 from (select z.outcome from public.asm_unit_outcomes z
                                    where z.student_id = p_student and z.unit_id = p_unit and z.signed_at >= a.allocated_at
                                      and not exists (select 1 from public.asm_unit_outcomes w where w.supersedes_id = z.id)
                                    order by z.signed_at desc limit 1) o where o.outcome = 'NYC')
    -- an Admin override since
    and not exists (select 1 from public.prereq_rerun_overrides o where o.student_id = p_student and o.unit_id = p_unit and o.created_at >= a.allocated_at) then
  return jsonb_build_object('state', 'pending', 'label', 'In ' || a.batch || ' – result pending', 'batchId', a.batch_id, 'unitBatchId', a.ub, 'end', a.end_date);
 end if;
 return jsonb_build_object('state', 'needed', 'label', 'Needed');
end $function$;

CREATE OR REPLACE FUNCTION public.prereq_rerun_allow(p_student uuid, p_course text, p_unit text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_was jsonb;
begin
 if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can allow another PreReq run.' using errcode = '42501'; end if;
 if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason for another PreReq run.' using errcode = '23514'; end if;
 v_was := public.student_prereq_state(p_student, p_course, p_unit);
 if v_was->>'state' <> 'pending' then raise exception 'This unit is not waiting for a PreReq result (%).', v_was->>'label' using errcode = '22023'; end if;
 insert into public.prereq_rerun_overrides(student_id, course_id, unit_id, reason) values (p_student, p_course, p_unit, btrim(p_reason)) returning id into v_id;
 perform public.lms_audit('prereq_rerun_allowed', 'student', p_student::text, btrim(p_reason), v_was,
   jsonb_build_object('course', p_course, 'unit', p_unit, 'override', v_id));
 return public.student_prereq_state(p_student, p_course, p_unit);
end $function$;
revoke all on function public.prereq_rerun_allow(uuid, text, text, text) from public, anon;
grant execute on function public.prereq_rerun_allow(uuid, text, text, text) to authenticated;
revoke all on function public.student_prereq_state(uuid, text, text) from public, anon;
grant execute on function public.student_prereq_state(uuid, text, text) to authenticated;

do $$
declare v_def text; v_old text; v_new text; v_n integer;
begin
  -- placement_plan_core
  v_def := pg_get_functiondef('public.placement_plan_core(uuid,uuid,date,date,uuid,uuid)'::regprocedure);
  if md5(v_def) <> '340697aca0fbaaec25620975908db155' then raise exception 'placement_plan_core changed since this migration was written: re-read it first.'; end if;
  for v_old, v_new in values
    ('v_clash boolean := false;', 'v_clash boolean := false; v_pend_end date;'),
    ($o$'done', public.student_unit_satisfied(p_student, v_course, pu.unit_id)) order by$o$,
     $n$'done', public.student_unit_satisfied(p_student, v_course, pu.unit_id), 'state', public.student_prereq_state(p_student, v_course, pu.unit_id)->>'state',
     'label', public.student_prereq_state(p_student, v_course, pu.unit_id)->>'label', 'pendingEnd', public.student_prereq_state(p_student, v_course, pu.unit_id)->>'end') order by$n$),
    ($o$ v_need := exists (select 1 from jsonb_array_elements(v_units) u where not (u->>'done')::boolean);$o$,
     $n$ -- PREREQ-ONCE: only the units still needed; a unit in a run waiting for its result keeps that run
 v_need := exists (select 1 from jsonb_array_elements(v_units) u where u->>'state' = 'needed');
 select max((u->>'pendingEnd')::date) into v_pend_end from jsonb_array_elements(v_units) u where u->>'state' = 'pending';
 if p_prereq_start is not null and not v_need and v_pend_end is not null and p_prereq_start is distinct from (v_cur->>'start')::date then
  raise exception 'This student is already in a PreReq run (result pending): they keep it. Another PreReq run only after Not Yet Competent, or an Admin override with a reason.' using errcode = '23514';
 end if;$n$),
    ($o$  select min(x.target) into v_first from public.prereq_targets(r.id, v_course, v_cal, v_today - 1, 1) x;$o$,
     $n$  select min(x.target) into v_first from public.prereq_targets(r.id, v_course, v_cal, greatest(v_today - 1, coalesce(v_pend_end + v_buffer, v_today - 1)), 1) x; /* PREREQ-ONCE: after the run waiting for its result */$n$),
    ($o$ if v_need then
  v_timeline := v_timeline || jsonb_build_array(jsonb_build_object('kind', 'waiting', 'start', v_end + 1, 'end', v_chosen,$o$,
     $n$ if v_need or v_pend_end is not null then
  v_timeline := v_timeline || jsonb_build_array(jsonb_build_object('kind', 'waiting', 'start', coalesce(v_end, v_pend_end) + 1, 'end', v_chosen,$n$)
  loop
    v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    if v_n <> 1 then raise exception 'placement_plan_core: % found % times (expected once).', left(v_old, 60), v_n; end if;
    v_def := replace(v_def, v_old, v_new);
  end loop;
  execute v_def;

  -- placement_save_core: only the units still needed move into a new run
  v_def := pg_get_functiondef('public.placement_save_core(uuid,uuid,date,date,uuid,uuid,uuid,uuid,uuid,uuid,text,text)'::regprocedure);
  if md5(v_def) <> '02e5c9c1eea449363aa46ac18875a08e' then raise exception 'placement_save_core changed since this migration was written: re-read it first.'; end if;
  v_old := $o$continue when public.student_unit_satisfied(e.student_id, e.course_id, u->>'unitId');$o$;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n <> 1 then raise exception 'placement_save_core: satisfied check found % times.', v_n; end if;
  execute replace(v_def, v_old, $n$continue when public.student_prereq_state(e.student_id, e.course_id, u->>'unitId')->>'state' <> 'needed'; /* PREREQ-ONCE */$n$);

  -- prereq_on_demand: a run only for units still needed
  v_def := pg_get_functiondef('public.prereq_on_demand(uuid,uuid,uuid)'::regprocedure);
  if md5(v_def) <> '23cfe4ee2ccb878ab8ecbaf5850bc0fc' then raise exception 'prereq_on_demand changed since this migration was written: re-read it first.'; end if;
  v_old := $o$where not public.student_unit_satisfied(e.student_id, e.course_id, pu.unit_id)$o$;
  v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_n < 1 then raise exception 'prereq_on_demand: satisfied check not found.'; end if;
  execute replace(v_def, v_old, $n$where public.student_prereq_state(e.student_id, e.course_id, pu.unit_id)->>'state' = 'needed' /* PREREQ-ONCE */$n$);
end $$;
