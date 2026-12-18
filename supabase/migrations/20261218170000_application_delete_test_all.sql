-- APPLICATION-DELETE-TEST-ALL (owner 2026-12-18: "Full delete, test only"): a SLIT Admin can delete a test application that other
-- records keep (CoE registration, payments, invoices, enrolment, induction, initial fees): the records linked to it are removed with
-- it. Everyone else still gets a plain refusal and withdraws the application instead. An Active application is never deleted.
-- Only the rows that depend on the application are removed (followed through every foreign key, child to grandchild); the student,
-- course, agency and anything another student or application owns are never touched: the delete stops if it would reach them.
-- The rows go deepest first by their keys; the guards of the tables touched are switched off for that delete only and on again.
-- Uploaded files of the linked records (payment evidence, CoE copies) stay in storage.
-- rules-register: APPLICATION-DELETE-TEST-ALL
-- Down: re-run portal_delete_draft_prepare / portal_delete_draft_application from 20261128000517 and drop application_purge_linked.

/** The rows that depend on one application, followed through every foreign key (children, their children...). p_dry_run: count only.
 *  Refuses when the rows reach a student, another application or more than 50,000 rows: that is not one test application.
 *  The rows are deleted deepest first by their keys (the links are checked as usual); a row still held by another is retried after
 *  the rest, and if none can go any more the whole delete is undone. */
create or replace function public.application_purge_linked(p_application uuid, p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $function$
declare d integer := 0; n integer; k integer; total integer := 1; c record; r record; v_cond text; v_key text; v_counts jsonb;
        v_left integer; v_progress boolean; v_err text; v_pk text[]; v_where text; v_trg jsonb := '[]'; tr record; v_lock text;
begin
  drop table if exists pg_temp.app_purge_rows;
  create temp table app_purge_rows(rel regclass not null, rid tid not null, depth integer not null, k jsonb, primary key (rel, rid)) on commit drop;
  insert into pg_temp.app_purge_rows select 'public.enrollment_applications'::regclass, ctid, 0, jsonb_build_object('id', id) from public.enrollment_applications where id = p_application;
  if not found then raise exception 'Application not found.' using errcode = 'P0002'; end if;
  loop
    n := 0;
    for c in select f.conrelid, f.confrelid, f.conkey, f.confkey from pg_constraint f join pg_class cl on cl.oid = f.conrelid
             where f.contype = 'f' and cl.relkind = 'r' and f.confrelid in (select distinct p.rel from pg_temp.app_purge_rows p where p.depth = d) loop
      select string_agg(format('ch.%I = pa.%I', ca.attname, pa.attname), ' and ') into v_cond
        from unnest(c.conkey, c.confkey) as u(ck, pk)
        join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = u.ck
        join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = u.pk;
      -- the child's primary key (null for a table without one: then its row address is used)
      select 'jsonb_build_object(' || string_agg(format('%L, ch.%I', a.attname, a.attname), ', ' order by a.attnum) || ')' into v_key
        from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = c.conrelid and i.indisprimary;
      execute format('insert into pg_temp.app_purge_rows(rel, rid, depth, k) select %s::oid::regclass, ch.ctid, %s, %s from %s ch join %s pa on %s '
                     'where pa.ctid = any(array(select p.rid from pg_temp.app_purge_rows p where p.rel = %s::oid::regclass and p.depth = %s)) on conflict do nothing',
                     c.conrelid::oid, d + 1, coalesce(v_key, 'null::jsonb'), c.conrelid::regclass, c.confrelid::regclass, v_cond, c.confrelid::oid, d);
      get diagnostics k = row_count; n := n + k;
    end loop;
    exit when n = 0;
    total := total + n; d := d + 1;
    -- rule-policy: security application-delete-test-all the delete stops when it would reach a student, another application or too many rows
    if total > 50000 or d > 40 then
      raise exception 'This application is linked to too many records (% so far) to be a single test application; nothing was deleted.', total using errcode = '55000';
    end if;
  end loop;
  if exists (select 1 from pg_temp.app_purge_rows where depth > 0 and rel in ('public.enrollment_applications'::regclass, 'public.enrollment_students'::regclass)) then
    raise exception 'This application is linked to another application or to the student record itself; nothing was deleted.' using errcode = '55000';
  end if;
  select coalesce(jsonb_object_agg(t, m), '{}'::jsonb) into v_counts
    from (select p.rel::text t, count(*) m from pg_temp.app_purge_rows p where p.depth > 0 group by p.rel) x;
  if not p_dry_run then
    -- The records going away carry their own guards (history that is never edited, signing chains, locked batches): only for this
    -- delete, and only on the tables it touches, those triggers are switched off, and switched on again before it ends (an error
    -- undoes the whole delete, switches included). A table busy with other work for more than 5 seconds stops the delete.
    v_lock := current_setting('lock_timeout');
    perform set_config('lock_timeout', '5s', true);
    for tr in select tg.tgrelid::regclass rel, tg.tgname from pg_trigger tg
             where not tg.tgisinternal and tg.tgenabled = 'O' and tg.tgrelid in (select distinct p.rel from pg_temp.app_purge_rows p where p.depth > 0) loop
      begin
        execute format('alter table %s disable trigger %I', tr.rel, tr.tgname);
      exception when lock_not_available or object_in_use then
        raise exception 'Records linked to this application are busy right now; try again in a minute. Nothing was deleted.' using errcode = '55000';
      end;
      v_trg := v_trg || jsonb_build_object('rel', tr.rel::text, 'tg', tr.tgname);
    end loop;
    loop
      v_left := 0; v_progress := false;
      for r in select p.rel, max(p.depth) md from pg_temp.app_purge_rows p where p.depth > 0 group by p.rel order by max(p.depth) desc, p.rel::text loop
        select array_agg(a.attname::text order by a.attnum) into v_pk
          from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = r.rel and i.indisprimary;
        v_where := case when v_pk is null then 'x.ctid = any(array(select p.rid from pg_temp.app_purge_rows p where p.rel = $1))'
          else format('(%s) in (select %s from pg_temp.app_purge_rows p where p.rel = $1)',
                 (select string_agg(format('x.%I', col), ', ') from unnest(v_pk) col),
                 (select string_agg(format('(p.k->>%L)::%s', col, format_type(a.atttypid, a.atttypmod)), ', ')
                    from unnest(v_pk) col join pg_attribute a on a.attrelid = r.rel and a.attname = col)) end;
        begin
          execute format('delete from %s x where %s', r.rel, v_where) using r.rel;
          delete from pg_temp.app_purge_rows p where p.rel = r.rel;
          v_progress := true;
        exception when foreign_key_violation or restrict_violation then
          v_left := v_left + 1; v_err := sqlerrm;
        end;
      end loop;
      exit when v_left = 0;
      if not v_progress then
        raise exception 'The linked records could not all be deleted (%); nothing was deleted.', v_err using errcode = '55000';
      end if;
    end loop;
    for tr in select x->>'rel' rel, x->>'tg' tg from jsonb_array_elements(v_trg) x loop
      execute format('alter table %s enable trigger %I', tr.rel, tr.tg);
    end loop;
    perform set_config('lock_timeout', v_lock, true);
  end if;
  drop table if exists pg_temp.app_purge_rows;
  return v_counts;
end $function$;
revoke all on function public.application_purge_linked(uuid, boolean) from public, anon, authenticated;

/** For the Delete window: whether a delete would also remove linked records, and how many of each (SLIT Admin only; read only). */
create or replace function public.application_delete_linked_preview(p_application uuid) returns jsonb
language plpgsql security definer set search_path = public as $function$
declare v_blocked boolean := false; v_counts jsonb := '{}'::jsonb;
begin
  if not (public.portal_is_slit_admin() or coalesce(public.cms_is_admin(), false)) then return jsonb_build_object('blocked', null); end if;
  begin
    perform set_config('portal.draft_command', p_application::text, true);
    perform set_config('portal.application_delete', p_application::text, true);
    delete from public.guest_link_sends where application_id = p_application;
    delete from public.notification_provider_events where delivery_id in (select id from public.notification_deliveries where application_id = p_application);
    delete from public.notification_delivery_attempts where delivery_id in (select id from public.notification_deliveries where application_id = p_application);
    delete from public.notification_deliveries where application_id = p_application;
    delete from public.admission_event_outbox where application_id = p_application;
    update public.portal_audit_log set application_id = null where application_id = p_application;
    delete from public.admission_submission_receipts where application_id = p_application;
    delete from public.enrollment_applications where id = p_application;
    raise exception 'probe' using errcode = 'P0D01';
  exception
    when sqlstate 'P0D01' then v_blocked := false;
    when foreign_key_violation or restrict_violation then v_blocked := true;
  end;
  perform set_config('portal.draft_command', '', true);
  perform set_config('portal.application_delete', '', true);
  if v_blocked then v_counts := public.application_purge_linked(p_application, true); end if;
  return jsonb_build_object('blocked', v_blocked, 'linked', v_counts);
end $function$;
revoke all on function public.application_delete_linked_preview(uuid) from public, anon;
grant execute on function public.application_delete_linked_preview(uuid) to authenticated;

create or replace function public.portal_delete_draft_prepare(p_application uuid) returns jsonb
language plpgsql security definer set search_path = public as $function$
declare a public.enrollment_applications; v_docs jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if auth.uid() is null or not found or not public.portal_can_access_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if public.rule_text('admissions.application_delete_only_unsubmitted', 'Delete an unsubmitted draft only') = 'No deletion: keep every application' then
    raise exception 'Applications cannot be deleted: every application is kept as a record.' using errcode = '55000'; end if;
  -- APPLICATION-DELETE-ANY (owner 2026-11-27): every application except an Active one may be deleted, by anyone who can open it
  -- (the student, their agent, the business admin agent, SLIT admins); a draft also needs edit rights as before.
  if a.status = 'active' then
    raise exception 'An Active application cannot be deleted.' using errcode = '55000'; end if;
  if a.status = 'draft' and not public.portal_can_edit_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  -- The delete is tried first and undone, so a record that keeps the application (offer letter, payment, registration, enrolment...)
  -- refuses here, before the function removes any file.
  -- The probe runs the same steps as portal_delete_draft_application, in the same order (the notification rows point at the
  -- outbox, the outbox at the submission receipt), then is undone.
  begin
    -- The course rows change only through the draft command and the admin change log only during this application's delete.
    perform set_config('portal.draft_command', a.id::text, true);
    perform set_config('portal.application_delete', a.id::text, true);
    delete from public.guest_link_sends where application_id = a.id;
    delete from public.notification_provider_events where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
    delete from public.notification_delivery_attempts where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
    delete from public.notification_deliveries where application_id = a.id;
    delete from public.admission_event_outbox where application_id = a.id;
    update public.portal_audit_log set application_id = null where application_id = a.id;
    delete from public.admission_submission_receipts where application_id = a.id;
    begin
      delete from public.enrollment_applications where id = a.id;
    exception when foreign_key_violation or restrict_violation then
      -- APPLICATION-DELETE-TEST-ALL: a SLIT Admin's delete also removes the linked records (tried here and undone)
      if not (public.portal_is_slit_admin() or coalesce(public.cms_is_admin(), false)) then
        raise exception 'This application has records linked to it (CoE, payments, invoices, enrolment or induction), so it cannot be deleted. Withdraw it instead; only a SLIT Admin can delete a test application with everything linked to it.' using errcode = '55000';
      end if;
      perform public.application_purge_linked(a.id, false);
      delete from public.enrollment_applications where id = a.id;
    end;
    raise exception 'probe' using errcode = 'P0D01';
  exception
    when sqlstate 'P0D01' then null;
    when sqlstate '55000' then raise;
    when foreign_key_violation or restrict_violation then
      raise exception 'This application is still used by other records, so it cannot be deleted (%). Withdraw it instead.', sqlerrm using errcode = '55000';
    when others then
      raise exception 'This application cannot be deleted: %', sqlerrm using errcode = '55000';
  end;
  update public.guest_document_links set revoked_at = now() where application_id = a.id and revoked_at is null;
  update public.enrollment_document_extraction_jobs set state = 'cancelled', lease_token = null, lease_expires_at = null, updated_at = now()
    where application_id = a.id and state in ('queued', 'processing');
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket_name, 'path', storage_path, 'filename', filename)), '[]'::jsonb) into v_docs from public.enrollment_application_documents where id in (select public.application_delete_document_ids(a.id));
  return jsonb_build_object('reference', coalesce(nullif(a.reference, ''), left(a.id::text, 8)), 'documents', v_docs, 'count', jsonb_array_length(v_docs));
end; $function$;

create or replace function public.portal_delete_draft_application(p_application uuid, p_expected_documents integer) returns jsonb
language plpgsql security definer set search_path = public as $function$
declare a public.enrollment_applications; v_count integer; v_ref text; v_name text; v_role text; v_linked jsonb;
begin
  select * into a from public.enrollment_applications where id = p_application for update;
  if auth.uid() is null or not found or not public.portal_can_access_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  if public.rule_text('admissions.application_delete_only_unsubmitted', 'Delete an unsubmitted draft only') = 'No deletion: keep every application' then
    raise exception 'Applications cannot be deleted: every application is kept as a record.' using errcode = '55000'; end if;
  -- APPLICATION-DELETE-ANY (owner 2026-11-27): every application except an Active one may be deleted, by anyone who can open it
  -- (the student, their agent, the business admin agent, SLIT admins); a draft also needs edit rights as before.
  if a.status = 'active' then
    raise exception 'An Active application cannot be deleted.' using errcode = '55000'; end if;
  if a.status = 'draft' and not public.portal_can_edit_application(p_application) then raise exception 'Not authorized' using errcode = '42501'; end if;
  select count(*) into v_count from public.enrollment_application_documents where id in (select public.application_delete_document_ids(a.id));
  if v_count is distinct from p_expected_documents then raise exception 'Documents changed while deleting; try again' using errcode = 'PT409'; end if;
  v_ref := coalesce(nullif(a.reference, ''), left(a.id::text, 8));
  -- Link emails (sent, pending or suppressed) and their provider records, then the outbox rows that point at the application.
  delete from public.guest_link_sends where application_id = a.id;
  delete from public.notification_provider_events where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
  delete from public.notification_delivery_attempts where delivery_id in (select id from public.notification_deliveries where application_id = a.id);
  delete from public.notification_deliveries where application_id = a.id;
  delete from public.admission_event_outbox where application_id = a.id;
  -- Earlier audit entries about this application stay as history; only their link to the (now deleted) row is cut.
  update public.portal_audit_log set application_id = null where application_id = a.id;
  select coalesce(nullif(btrim(full_name), ''), 'User') into v_name from public.portal_profiles where auth_user_id = auth.uid();
  v_role := case when public.portal_is_slit_admin() then 'slit_admin' when public.portal_is_agency_admin() then 'agency_admin' when public.portal_student_id() is not null then 'student' else 'agent' end;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, agency_id, application_id, detail, tenant_id)
  values (auth.uid(), coalesce(v_name, 'User'), v_role, case when a.status = 'draft' then 'draft_deleted' else 'application_deleted' end, 'application', v_ref, a.agency_id, null, jsonb_build_object('reference', v_ref, 'documents', v_count, 'status', a.status), a.tenant_id);
  -- Documents, field reviews (suggestions), extraction jobs, guest links and consents, notifications, messages, requests, versions and history cascade.
  delete from public.admission_submission_receipts where application_id = a.id;
  perform set_config('portal.draft_command', a.id::text, true);
  perform set_config('portal.application_delete', a.id::text, true);
  begin
    delete from public.enrollment_applications where id = a.id;
  exception when foreign_key_violation or restrict_violation then
    -- APPLICATION-DELETE-TEST-ALL (owner 2026-12-18): a SLIT Admin deletes a test application with everything linked to it
    -- rule-policy: security application-delete-test-all only a SLIT Admin deletes an application that other records keep
    if not (public.portal_is_slit_admin() or coalesce(public.cms_is_admin(), false)) then
      raise exception 'This application has records linked to it (CoE, payments, invoices, enrolment or induction), so it cannot be deleted. Withdraw it instead; only a SLIT Admin can delete a test application with everything linked to it.' using errcode = '55000';
    end if;
    v_linked := public.application_purge_linked(a.id, false);
    delete from public.enrollment_applications where id = a.id;
    insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, agency_id, application_id, detail, tenant_id)
    values (auth.uid(), coalesce(v_name, 'User'), v_role, 'application_linked_deleted', 'application', v_ref, a.agency_id, null, jsonb_build_object('reference', v_ref, 'linked', v_linked), a.tenant_id);
  end;
  perform set_config('portal.draft_command', '', true);
  perform set_config('portal.application_delete', '', true);
  return jsonb_build_object('reference', v_ref, 'documents', v_count, 'linked', coalesce(v_linked, '{}'::jsonb));
end; $function$;
revoke all on function public.portal_delete_draft_prepare(uuid) from public, anon;
revoke all on function public.portal_delete_draft_application(uuid, integer) from public, anon;
grant execute on function public.portal_delete_draft_prepare(uuid) to authenticated;
grant execute on function public.portal_delete_draft_application(uuid, integer) to authenticated;
