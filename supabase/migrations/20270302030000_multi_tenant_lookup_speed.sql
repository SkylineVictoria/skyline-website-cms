-- MULTI-TENANT: the lookups the timetable asks thousands of times keep their plan.
-- With the ownership rules on every table, planning a lookup costs more than running it, and a function written in plain SQL is
-- planned again on every call. These answer one value each; the query, owner, rights and ownership rules stay exactly the same, only
-- the wrapper changes to one that keeps its plan. A name that is both a column and an input still means the column, as before.
-- rules-register: none speed only; no rule changes
do $speed$
declare f regprocedure; p record; d text; v_body text; v_new text;
begin
  foreach f in array (select array_agg(x.oid::regprocedure) from pg_proc x join pg_language l on l.oid = x.prolang
      where x.pronamespace = 'public'::regnamespace and l.lanname = 'sql' and x.proname in ('intake_first_batch', 'trainer_week_hours', 'batch_bare_source', 'trainer_busy_reason', 'trainer_open_for',
        'room_busy_reason', 'room_open_for', 'course_prereq_units', 'rto_unit_requires', 'avetmiss_batch_location', 'course_weekly_hours', 'student_unit_satisfied', 'enrolment_unit_batch'))
  loop
    select x.*, l.lanname into p from pg_proc x join pg_language l on l.oid = x.prolang where x.oid = f;
    if p.lanname <> 'sql' or p.proretset or p.prokind <> 'f' or p.provolatile = 'v' or p.prosqlbody is not null then raise notice 'left as it is: %', f; continue; end if;
    v_body := regexp_replace(p.prosrc, ';\s*$', '');
    v_new := E'\n#variable_conflict use_column\nbegin\n  return (select * from (' || v_body || E'\n  ) answer limit 1);\nend;\n';
    d := pg_get_functiondef(f);
    if position(p.prosrc in d) = 0 then raise exception 'The text of % was not found', f; end if;
    d := replace(d, p.prosrc, v_new); d := replace(d, E'\n LANGUAGE sql\n', E'\n LANGUAGE plpgsql\n');
    if d !~ '\n LANGUAGE plpgsql\n' then raise exception 'The language of % was not changed', f; end if;
    execute d;
  end loop;
end $speed$;

-- the most asked of all: it stops at the first answer (the class's trainer, the batch's own, the batch's list, the unit's) instead of preparing all four every time
create or replace function public.session_trainer_ids_b(p_trainer uuid, p_batch uuid, p_unit text) returns uuid[] language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_ids uuid[]; v_trainer uuid; v_intake uuid;
begin
  if p_trainer is not null then return array[p_trainer]; end if;
  select b.default_trainer_id, b.intake_id into v_trainer, v_intake from public.intake_batches b where b.id = p_batch;
  if v_trainer is not null then return array[v_trainer]; end if;
  select array_agg(t.staff_id) into v_ids from public.intake_trainers t where t.batch_id = p_batch;
  if v_ids is not null then return v_ids; end if;
  select iu.trainer_id into v_trainer from public.intake_units iu where iu.intake_id = v_intake and iu.unit_id = p_unit and iu.trainer_id is not null limit 1;
  if v_trainer is not null and public.intake_first_batch(v_intake) = p_batch then return array[v_trainer]; end if;
  return '{}'::uuid[];
end $fn$;

-- the timer's work goes through the RTOs one by one and then gives back the RTO in hand, instead of leaving none
select tenancy.rewrite(array['public.system_tick'], '\mdeclare\M', E'declare v_rto_was text := coalesce(current_setting(''app.tenant_id'', true), '''');', 'i');
select tenancy.rewrite(array['public.system_tick'], 'perform tenancy\.set_ctx\(null\);', 'perform set_config(''app.tenant_id'', v_rto_was, true);', '');
