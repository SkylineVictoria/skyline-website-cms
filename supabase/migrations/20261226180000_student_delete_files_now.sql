-- STUDENT-DELETE-FILES-NOW (owner 2026-12-25: "cant u delete those files when file is deleted"; "no jobs"; "deleted student delete all
-- things attach with it"). Deleting a student (admin_student_purge, only where the student-records guard allows it) now removes every
-- file attached to everything deleted with them, at once, without a scheduled job:
-- * admin_purge_queue_files: while a student is purged, admin_purge_rows queues the files of each row it deletes: the whole folder of
--   each application in enrollment-documents (current, replaced and kept files), the folder of each signing request, assessment
--   evidence and outputs, certificates, ID photos, aXcelerate photos, unit outcome evidence and prior-result evidence.
-- * storage_cleanup_queue_kick: a row added to storage_cleanup_queue starts portal-application-delete (action cleanup_queue) at once,
--   which removes the queued files (a path a live application document still uses is skipped) and marks the rows done. The call
--   never fails or slows the delete; a queue row that could not be removed is retried by the next row added (no polling job).
-- Removing or replacing one document of a student who stays is unchanged (KEEP-REPLACED-FILES: the file is kept).
-- Down: re-run admin_purge_rows from 20261207260000; drop trigger storage_cleanup_queue_kick on public.storage_cleanup_queue;
--       drop function public.storage_cleanup_kick(), public.storage_cleanup_dispatch(), public.admin_purge_queue_files(regclass, name, text[], text).
begin;

create or replace function public.admin_purge_queue_files(p_table regclass, p_col name, p_vals text[], p_type text) returns void
language plpgsql security definer set search_path = public as $fn$
declare m record; v_reason text := 'student deleted: ' || coalesce(current_setting('skyline.purging_student', true), '');
begin
  -- rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): where each kind of record keeps its file; no configurable value.
  for m in select * from (values
      ('public.enrollment_applications', 'enrollment-documents', $$id::text || '/'$$),
      ('public.enrollment_application_documents', 'enrollment-documents', 'storage_path'),
      ('hr.sign_requests', 'signing-documents', $$id::text || '/'$$),
      ('public.asm_evidence_files', 'assessment-evidence', 'object_path'),
      ('public.asm_attempt_outputs', 'assessment-output', 'path'),
      ('public.course_completion_files', 'certificates', 'path'),
      ('public.digital_ids', 'id-photos', 'photo_path'),
      ('public.student_external_profiles', 'axcelerate-documents', 'photo_path'),
      ('public.lms_unit_students', 'unit-content', 'outcome_evidence_path'),
      ('public.prior_unit_results', 'unit-content', 'evidence_path')) as t(tbl, bucket, expr)
    where to_regclass(t.tbl) = p_table
  loop
    execute format('insert into public.storage_cleanup_queue(bucket_name, storage_path, reason, requested_by) '
      || 'select %L, p, $2, auth.uid() from (select (%s)::text as p from %s where %I = any($1::%s[])) x where coalesce(p, '''') not in ('''', ''/'')',
      m.bucket, m.expr, p_table, p_col, p_type) using p_vals, v_reason;
  end loop;
end $fn$;
revoke all on function public.admin_purge_queue_files(regclass, name, text[], text) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_purge_rows(p_table regclass, p_col name, p_vals text[], p_depth integer DEFAULT 0)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  fk record; v_type text; v_refvals text[]; v_nullable boolean; v_keep boolean;
begin
  if p_vals is null or cardinality(p_vals) = 0 then return; end if;
  if p_depth > 10 then raise exception 'Delete stopped: the records are linked too deeply (%).', p_table using errcode = '54001'; end if;
  select format_type(a.atttypid, a.atttypmod) into v_type from pg_attribute a where a.attrelid = p_table and a.attname = p_col;
  for fk in
    select c.conrelid::regclass as child, c.confdeltype,
           (select attname from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) as child_col,
           (select attname from pg_attribute where attrelid = c.confrelid and attnum = c.confkey[1]) as ref_col,
           (select not attnotnull from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) as nullable
      from pg_constraint c
     where c.contype = 'f' and c.confrelid = p_table and cardinality(c.conkey) = 1
  loop
    if fk.confdeltype in ('n', 'd') then continue; end if;
    execute format('select array_agg(distinct %I::text) from %s where %I = any($1::%s[])', fk.ref_col, p_table, p_col, v_type)
       into v_refvals using p_vals;
    if v_refvals is null then continue; end if;
    v_nullable := fk.nullable;
    v_keep := fk.child::text ~ '(audit|_log$|_logs$|history)';
    if fk.child = p_table then
      if v_nullable then
        execute format('update %s set %I = null where %I::text = any($1)', fk.child, fk.child_col, fk.child_col) using v_refvals;
      end if;
    elsif v_keep and v_nullable then
      execute format('update %s set %I = null where %I::text = any($1)', fk.child, fk.child_col, fk.child_col) using v_refvals;
    else
      perform public.admin_purge_rows(fk.child, fk.child_col, v_refvals, p_depth + 1);
    end if;
  end loop;
  -- STUDENT-DELETE-FILES-NOW: while a student is deleted, the files of every row deleted with them are queued for removal.
  if coalesce(current_setting('skyline.purging_student', true), '') <> '' then
    perform public.admin_purge_queue_files(p_table, p_col, p_vals, v_type);
  end if;
  begin
    execute format('delete from %s where %I = any($1::%s[])', p_table, p_col, v_type) using p_vals;
  exception when insufficient_privilege or check_violation then
    -- An append-only history table (e.g. hr.sign_events) refuses deletes through its trigger: delete with triggers off,
    -- after clearing the SET NULL links that replica mode would skip.
    for fk in
      select c.conrelid::regclass as child,
             (select attname from pg_attribute where attrelid = c.conrelid and attnum = c.conkey[1]) as child_col,
             (select attname from pg_attribute where attrelid = c.confrelid and attnum = c.confkey[1]) as ref_col
        from pg_constraint c
       where c.contype = 'f' and c.confrelid = p_table and cardinality(c.conkey) = 1 and c.confdeltype = 'n'
    loop
      execute format('select array_agg(distinct %I::text) from %s where %I = any($1::%s[])', fk.ref_col, p_table, p_col, v_type)
         into v_refvals using p_vals;
      if v_refvals is not null then
        execute format('update %s set %I = null where %I::text = any($1)', fk.child, fk.child_col, fk.child_col) using v_refvals;
      end if;
    end loop;
    set local session_replication_role = replica;
    execute format('delete from %s where %I = any($1::%s[])', p_table, p_col, v_type) using p_vals;
    set local session_replication_role = origin;
  end;
end $function$;
revoke all on function public.admin_purge_rows(regclass, name, text[], integer) from public, anon, authenticated;

-- The worker start: portal-application-delete removes what is queued. Same key and off switch as the other on-write starts.
create or replace function public.storage_cleanup_dispatch() returns bigint
language plpgsql security definer set search_path = public, vault, net as $fn$
declare v_key text;
begin
  if not exists (select 1 from public.storage_cleanup_queue where done_at is null) then return null; end if;
  -- One start per transaction: a student delete queues files in many statements, and the call is sent once it commits.
  if coalesce(current_setting('skyline.storage_cleanup_started', true), '') = 'on' then return null; end if;
  perform set_config('skyline.storage_cleanup_started', 'on', true);
  -- rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): the worker key's Vault name is shared with the other on-write starts; no configurable value.
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'notification_service_role_key' limit 1;
  if nullif(v_key, '') is null then return null; end if;
  return public.cron_http_post('storage-cleanup',
    url := 'https://xcpydisstlvtvcsqnjob.supabase.co/functions/v1/portal-application-delete',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := '{"action":"cleanup_queue"}'::jsonb, timeout_milliseconds := 55000);
end $fn$;
revoke all on function public.storage_cleanup_dispatch() from public, anon, authenticated;

create or replace function public.storage_cleanup_kick() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $fn$
begin
  -- rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): nothing starts while the system is switched off; no configurable value.
  if not exists (select 1 from cron.job where jobname = 'system-tick' and active) then return null; end if;
  begin
    perform public.storage_cleanup_dispatch();
  exception when others then null;
  end;
  return null;
end $fn$;
revoke all on function public.storage_cleanup_kick() from public, anon, authenticated;

drop trigger if exists storage_cleanup_queue_kick on public.storage_cleanup_queue;
create trigger storage_cleanup_queue_kick after insert on public.storage_cleanup_queue
  for each statement execute function public.storage_cleanup_kick();

commit;
