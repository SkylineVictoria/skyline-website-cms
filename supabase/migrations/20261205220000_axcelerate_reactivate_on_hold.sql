-- AXCELERATE-REACTIVATE-ON-HOLD (owner 2026-12-05: "allow students who are active to be imported"; chosen: reactivate the batch).
-- A student enrolled in aXcelerate whose course side has its batches on hold (BATCH-ON-HOLD, deactivated by staff) is no longer held back:
-- the import turns that side's on-hold Regular and PreReq batches back to Active (batch_set_active: their held classes come back when the
-- rooms and trainers are still free; otherwise the clash is named and nothing changes), then places the student. Catch-up batches stay as
-- they are. Only when the side has no active Regular batch at all; a full active batch is not a reason to reactivate.
-- The pre-import check tries the same reactivation inside its rolled-back transaction: a warning when it works, a 'batch' problem with the
-- clash and its fix when it does not.
begin;

-- batch_set_active: the import may activate (never deactivate) the one batch it names for itself, through axcelerate_side_reactivate.
do $patch$
declare d text := pg_get_functiondef('public.batch_set_active(uuid,boolean)'::regprocedure); a text; n integer;
begin
  a := $a$ if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can activate or deactivate a batch.'$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if d like '%axcelerate.reactivate%' then return; end if; -- already patched
  if n <> 1 then raise exception 'batch_set_active: anchor found % times', n; end if;
  d := replace(d, a, $n$ if not public.batch_admin() and not (p_active and coalesce(current_setting('axcelerate.reactivate', true), '') = p_batch::text) then raise exception 'Only an Admin or RTO Manager can activate or deactivate a batch.'$n$);
  execute d;
end $patch$;

-- The on-hold Regular and PreReq batches of a course side, activated for an imported student. Returns the names activated (empty when the
-- side has an active Regular batch or nothing on hold). Raises batch_set_active's own message (23P01) when a room or trainer is taken.
create or replace function public.axcelerate_side_reactivate(p_course text, p_side text, p_actor uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare b record; v_done text[] := '{}';
begin
  if p_course is null or p_side is null then return v_done; end if;
  if exists (select 1 from public.intake_batches x left join public.cohort_groups g on g.id = x.group_id left join public.course_intakes ci on ci.id = x.intake_id
              where coalesce(x.course_id, ci.course_id, g.course_id) = p_course and lower(coalesce(x.calendar, g.calendar)) = lower(p_side)
                and x.archived_at is null and (g.id is null or g.archived_at is null) and x.cohort_type = 'regular'
                and coalesce(x.is_active, true)) then
    return v_done;
  end if;
  for b in select x.id, x.name from public.intake_batches x left join public.cohort_groups g on g.id = x.group_id left join public.course_intakes ci on ci.id = x.intake_id
              where coalesce(x.course_id, ci.course_id, g.course_id) = p_course and lower(coalesce(x.calendar, g.calendar)) = lower(p_side)
                and x.archived_at is null and (g.id is null or g.archived_at is null)
              and x.cohort_type in ('regular', 'prerequisite') and not coalesce(x.is_active, true)
            order by (x.cohort_type = 'regular') desc, x.start_date nulls last, x.created_at loop
    perform set_config('axcelerate.reactivate', b.id::text, true);
    begin
      perform public.batch_set_active(b.id, true);
    exception when others then
      perform set_config('axcelerate.reactivate', '', true);
      raise exception 'The % batch % is on hold and could not be reactivated: %', upper(p_side), b.name, sqlerrm using errcode = '23P01';
    end;
    perform set_config('axcelerate.reactivate', '', true);
    perform public.lms_audit('batch_activated_by_import', 'cohort', b.id::text, null, null, jsonb_build_object('actor', p_actor, 'reason', 'aXcelerate student import'));
    v_done := v_done || b.name;
  end loop;
  return v_done;
end $$;
revoke all on function public.axcelerate_side_reactivate(text, text, uuid) from public, anon, authenticated;
comment on function public.axcelerate_side_reactivate(text, text, uuid) is 'AXCELERATE-REACTIVATE-ON-HOLD: on-hold Regular / PreReq batches of a course side turned Active for an imported aXcelerate student (none when the side has an active Regular batch).';

-- axcelerate_import_qualification: reactivate the class's side before the student is placed.
do $patch$
declare d text := pg_get_functiondef('public.axcelerate_import_qualification(uuid,uuid,uuid,uuid,jsonb,uuid)'::regprocedure); a text; n integer;
begin
  a := E'    v_on := greatest(coalesce(v_start, i.start_date), i.start_date);\n';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if d like '%axcelerate_side_reactivate%' then return; end if; -- already patched
  if n <> 1 then raise exception 'axcelerate_import_qualification: anchor found % times', n; end if;
  -- rule-policy: technical axcelerate-reactivate-on-hold 2026-12-05 owner (AXCELERATE-REACTIVATE-ON-HOLD): an imported aXcelerate student's side on hold is turned back to Active, all or nothing; fixed, no configurable value.
  d := replace(d, a, E'    -- AXCELERATE-REACTIVATE-ON-HOLD: the class''s side, on hold with no active Regular batch, is turned Active for this student.\n'
    || E'    perform public.axcelerate_side_reactivate(i.course_id, (select lower(coalesce(b.calendar, g.calendar)) from public.intake_batches b left join public.cohort_groups g on g.id = b.group_id\n'
    -- rule-policy: technical axcelerate-reactivate-on-hold 2026-12-05 owner (AXCELERATE-REACTIVATE-ON-HOLD): an imported aXcelerate student's side on hold is turned back to Active, all or nothing; fixed, no configurable value.
    || E'      where b.intake_id = i.id and b.archived_at is null order by b.created_at limit 1), p_actor);\n' || a);
  execute d;
end $patch$;

-- axcelerate_precheck_student: on-hold batches are a warning when they can be reactivated, a problem naming the clash when not.
do $patch$
declare d text := pg_get_functiondef('public.axcelerate_precheck_student(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure); a text; n integer;
begin
  a := E'      if coalesce(v_regular, 0) = 0 then\n';
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if d like '%axcelerate_side_reactivate%' then return; end if; -- already patched
  if n <> 1 then raise exception 'axcelerate_precheck_student: anchor found % times', n; end if;
  d := replace(d, a, $n$      -- AXCELERATE-REACTIVATE-ON-HOLD: the side's batches on hold are reactivated by the import (tried here, rolled back with the check).
      if coalesce(v_regular, 0) = 0 then
        begin
          if cardinality(public.axcelerate_side_reactivate(v_course, v_side, p_actor)) > 0 then
            v_warn := v_warn || to_jsonb(format('%s %s batches are on hold: importing the student turns them back to Active (their classes return) and places the student.', v_course_code, v_sidelabel));
            v_regular := 1;
          end if;
        exception when others then
          if sqlerrm = 'axcelerate_precheck_rollback' then raise; end if;
          v_qp := v_qp || public.axcelerate_precheck_problem('batch', sqlerrm,
            format('Free the rooms or trainers named (or change the %s batch week of %s on Intakes > %s), then check again. The import turns the batches back to Active itself.', v_sidelabel, v_course_code, v_course_code),
            'Open Intakes', '/admin/intakes');
          v_regular := 1;
        end;
      end if;
$n$ || a);
  execute d;
end $patch$;

commit;
