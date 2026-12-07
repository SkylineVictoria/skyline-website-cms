-- STUDENT-DELETE-REGISTRATION (owner 2026-12-07: "deleting a student fails"; everything on live is test data).
-- Students list › Delete (admin_student_delete_all -> admin_student_purge -> admin_purge_rows) failed for a student whose CoE was issued:
-- Issue CoE now records the registration with evidence and history (COE-RECORDS-REGISTRATION, 20261207220000), and those rows are
-- append-only through portal_registration_guard (55000 "Registration history and evidence are append-only"). admin_purge_rows falls back
-- to a triggers-off delete only for 42501 / 23514, so the whole delete was refused and the dialog showed its generic message.
-- (1) portal_registration_guard lets a DELETE through only while a student is being purged (skyline.purging_student, set by
--     admin_student_purge, which requires an SLIT administrator). Nobody else can delete these rows: no role has a delete grant on them,
--     and every update, and every delete outside the purge, is still refused.
-- (2) admin_student_links (the Delete confirmation's list) follows the same foreign keys as the purge, to any depth, and counts each row
--     once: it now lists the unit enrolments and results, registration evidence and history, inductions etc. reached through the
--     applications and Qualifications, and a Qualification linked to both the student and the application is no longer counted twice.
--     Kept rows (audit / log / history tables whose link is nullable: the purge only clears the link) are not listed.
-- AVETMISS: deletes only; nothing reportable is written. Audit rows (portal_audit_log, lms_audit_log, hard_delete_log) stay.

create or replace function public.portal_registration_guard() returns trigger language plpgsql set search_path = public as $$
begin
  -- rule-policy: technical student-delete-registration 2026-12-07 owner (STUDENT-DELETE-REGISTRATION): registration rows go only with the whole student (admin purge); no configurable value.
  if tg_op = 'DELETE' and coalesce(current_setting('skyline.purging_student', true), '') <> '' then
    return old;
  end if;
  raise exception 'Registration history and evidence are append-only' using errcode = '55000';
end;
$$;

-- The rows the purge of a student deletes, per table (each row once). Mirrors admin_purge_rows: follows every foreign key except
-- ON DELETE SET NULL / SET DEFAULT, skips a self-reference and a nullable link from an audit / log / history table (kept, link cleared).
create or replace function public.admin_student_delete_plan(p_student uuid) returns table(table_name text, row_count bigint)
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare fk record; v_on text; v_new bigint; v_total bigint; v_round int := 0;
begin
  create temp table if not exists pg_temp._student_delete_plan(tbl regclass not null, rid tid not null, primary key (tbl, rid)) on commit drop;
  delete from pg_temp._student_delete_plan;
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

create or replace function public.admin_student_links(p_student uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_apps int; v_out jsonb;
begin
  perform public.admin_business_require();
  -- rule-policy: technical student-delete-registration 2026-12-07 owner (STUDENT-DELETE-REGISTRATION): the delete confirmation lists what the purge deletes; no configurable value.
  if not exists (select 1 from public.enrollment_students where id = p_student) then
    raise exception 'Student not found' using errcode = 'P0002';
  end if;
  select count(*) into v_apps from public.enrollment_applications where student_id = p_student;
  select coalesce(jsonb_agg(jsonb_build_object('table', d.table_name, 'count', d.row_count) order by d.table_name), '[]'::jsonb)
    into v_out from public.admin_student_delete_plan(p_student) d;
  return jsonb_build_object('applications', v_apps, 'links', v_out);
end $$;
