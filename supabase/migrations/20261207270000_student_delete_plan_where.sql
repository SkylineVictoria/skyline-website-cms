-- STUDENT-DELETE-PLAN-WHERE (owner 2026-12-07, follow-up to 20261207260000): through the API the Delete confirmation failed ("We could not read
-- this student's applications."): PostgREST's safe-update guard refuses "DELETE requires a WHERE clause" for the bare delete that empties
-- admin_student_delete_plan's scratch table (psql, the lab and the hosted probe do not load that guard). Same function, "where true".

create or replace function public.admin_student_delete_plan(p_student uuid) returns table(table_name text, row_count bigint)
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare fk record; v_on text; v_new bigint; v_total bigint; v_round int := 0;
begin
  create temp table if not exists pg_temp._student_delete_plan(tbl regclass not null, rid tid not null, primary key (tbl, rid)) on commit drop;
  delete from pg_temp._student_delete_plan where true;  -- the API refuses a DELETE without WHERE (safe-update guard)
  -- rule-policy: technical student-delete-registration 2026-12-07 owner (STUDENT-DELETE-REGISTRATION): the delete confirmation lists what the purge deletes; no configurable value.
  insert into pg_temp._student_delete_plan select 'public.enrollment_students'::regclass, s.ctid from public.enrollment_students s where s.id = p_student;
  insert into pg_temp._student_delete_plan select 'public.enrollment_applications'::regclass, a.ctid from public.enrollment_applications a where a.student_id = p_student
    on conflict do nothing;
  loop
    v_round := v_round + 1;
    v_total := 0;
    for fk in
      select c.conrelid::regclass as child, c.confrelid::regclass as parent, c.conkey, c.confkey, c.conrelid, c.confrelid,
             (select not attnotnull from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) as nullable
        from pg_constraint c
       where c.contype = 'f' and c.confdeltype not in ('n', 'd') and c.conrelid <> c.confrelid
         and c.confrelid in (select distinct p.tbl from pg_temp._student_delete_plan p)
    loop
      -- kept by the purge (its link is cleared): an audit / log / history table with a nullable link
      if fk.child::text ~ '(audit|_log$|_logs$|history)' and fk.nullable then continue; end if;
      select string_agg(format('ch.%I = pa.%I', ca.attname, pa.attname), ' and ')
        into v_on
        from unnest(fk.conkey, fk.confkey) k(ck, pk)
        join pg_attribute ca on ca.attrelid = fk.conrelid and ca.attnum = k.ck
        join pg_attribute pa on pa.attrelid = fk.confrelid and pa.attnum = k.pk;
      execute format('insert into pg_temp._student_delete_plan select %L::regclass, ch.ctid from %s ch join %s pa on %s
                      where pa.ctid = any(array(select p.rid from pg_temp._student_delete_plan p where p.tbl = %L::regclass)) on conflict do nothing',
                     fk.child, fk.child, fk.parent, v_on, fk.parent);
      get diagnostics v_new = row_count;
      v_total := v_total + v_new;
    end loop;
    exit when v_total = 0 or v_round >= 12;
  end loop;
  -- rule-policy: technical student-delete-registration 2026-12-07 owner (STUDENT-DELETE-REGISTRATION): the delete confirmation lists what the purge deletes; no configurable value.
  return query select replace(p.tbl::text, 'public.', ''), count(*) from pg_temp._student_delete_plan p
                where p.tbl <> 'public.enrollment_students'::regclass group by p.tbl order by 1;
end $$;
revoke all on function public.admin_student_delete_plan(uuid) from public, anon, authenticated;
