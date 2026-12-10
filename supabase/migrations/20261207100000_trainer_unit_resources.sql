-- TRAINER-UNIT-RESOURCES (owner 2026-12-07: "allow trainer to add all files in the appropriate folder for units so students can read them;
-- same like admin, trainer should be able to upload resources and assessments").
-- 1. public.unit_trainer_can(unit): the signed-in person is an active trainer (HR profile with the trainer role) who teaches the unit:
--    a class session, a batch unit or an intake unit names them as its trainer. public.unit_trainer_any(): they teach at least one unit.
-- 2. Unit files (unit_contents + storage bucket unit-content): such a trainer reads, adds, renames, moves between folders, shows / hides
--    and deletes the files of the units they teach (new permissive policies next to the Admin / RTO Manager ones; every trigger still
--    applies: file under its unit, size limit, Assessor Resources and Assessments never shown to students, audit log).
-- 3. unit_learning_file_limit (the upload gate of the unit-content-upload Edge Function and of the file trigger) also lets such a trainer
--    upload to that unit. lms_bulk_admin answers 'policy' (the published upload formats and sizes) to such a trainer; every other AI Bulk
--    Upload action stays Admin / RTO Manager. lms_bulk_can_read also lets the unit's trainer read every AI-filed file of the unit.
-- 4. trainer_my_units(): the units the signed-in trainer teaches, with their course and file count (Staff workspace › My units).
-- 5. lms_unit_resource_delete(id) (owner 2026-12-07: "inside resources and assessments allow to delete"): an Admin / RTO Manager or the
--    unit's trainer deletes an AI-filed resource (any folder, Assessments included) from the unit; a file that is the workbook of an
--    assessment is refused until it is unlinked. Logged in lms_audit_log with the row as it was; the uploaded file itself stays in the
--    import record (lms-bulk-resources), never shown again. Plain unit files are deleted as before (policies in 2).
-- The assessment builder (asm_admin) is unchanged: Admin / RTO Manager. No AVETMISS impact (learning files only). No Edge Function change.
begin;

create or replace function public.unit_trainer_can(p_unit text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_unit is not null and exists (
    select 1 from hr.staff_profiles p
     -- rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): only an active trainer of the unit; no configurable value.
     where p.auth_user_id = auth.uid() and p.status = 'active' and public.asm_has_trainer_role(p.id)
       and (exists (select 1 from public.class_sessions s where s.trainer_id = p.id and s.unit_id = p_unit)
         or exists (select 1 from public.intake_batch_units b where b.trainer_id = p.id and b.unit_id = p_unit)
         or exists (select 1 from public.intake_units i where i.trainer_id = p.id and i.unit_id = p_unit)));
$$;
create or replace function public.unit_trainer_any() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from hr.staff_profiles p
     -- rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): only an active trainer of a unit; no configurable value.
     where p.auth_user_id = auth.uid() and p.status = 'active' and public.asm_has_trainer_role(p.id)
       and (exists (select 1 from public.class_sessions s where s.trainer_id = p.id and s.unit_id is not null)
         or exists (select 1 from public.intake_batch_units b where b.trainer_id = p.id)
         or exists (select 1 from public.intake_units i where i.trainer_id = p.id)));
$$;
revoke all on function public.unit_trainer_can(text) from public, anon;
revoke all on function public.unit_trainer_any() from public, anon;
grant execute on function public.unit_trainer_can(text) to authenticated;
grant execute on function public.unit_trainer_any() to authenticated;

-- (2) unit files of the units the trainer teaches
drop policy if exists unit_contents_trainer_read on public.unit_contents;
create policy unit_contents_trainer_read on public.unit_contents for select to authenticated using (public.unit_trainer_can(unit_id));
drop policy if exists unit_contents_trainer_insert on public.unit_contents;
create policy unit_contents_trainer_insert on public.unit_contents for insert to authenticated with check (public.unit_trainer_can(unit_id));
drop policy if exists unit_contents_trainer_update on public.unit_contents;
create policy unit_contents_trainer_update on public.unit_contents for update to authenticated using (public.unit_trainer_can(unit_id)) with check (public.unit_trainer_can(unit_id));
drop policy if exists unit_contents_trainer_delete on public.unit_contents;
create policy unit_contents_trainer_delete on public.unit_contents for delete to authenticated using (public.unit_trainer_can(unit_id));
drop policy if exists unit_content_files_trainer_read on storage.objects;
create policy unit_content_files_trainer_read on storage.objects for select to authenticated
  using (bucket_id = 'unit-content' and public.unit_trainer_can(split_part(name, '/', 1)));
drop policy if exists unit_content_files_trainer_delete on storage.objects;
create policy unit_content_files_trainer_delete on storage.objects for delete to authenticated
  using (bucket_id = 'unit-content' and public.unit_trainer_can(split_part(name, '/', 1)));

-- (3) upload gate and the published upload settings (anchor patches, each anchor exactly once)
do $p$
declare d text; n int;
  a1 text := 'if auth.uid() is null or not coalesce(public.unit_content_can_edit(),false) then';
  a2 text := 'if not public.lms_bulk_can_manage(tenant) then';
  a3 text := '    public.lms_bulk_can_manage(p_tenant)
    or (p_published';
begin
  d := pg_get_functiondef('public.unit_learning_file_limit(text,text)'::regprocedure);
  if position('unit_trainer_can' in d) = 0 then
    n := (length(d) - length(replace(d, a1, ''))) / length(a1);
    if n <> 1 then raise exception 'TRAINER-UNIT-RESOURCES anchor 1 found % times', n; end if;
    execute replace(d, a1, 'if auth.uid() is null or not (coalesce(public.unit_content_can_edit(),false) or coalesce(public.unit_trainer_can(p_unit_id),false)) then');
  end if;
  d := pg_get_functiondef('public.lms_bulk_admin(text,jsonb)'::regprocedure);
  if position('unit_trainer_any' in d) = 0 then
    n := (length(d) - length(replace(d, a2, ''))) / length(a2);
    if n <> 1 then raise exception 'TRAINER-UNIT-RESOURCES anchor 2 found % times', n; end if;
    execute replace(d, a2, 'if not public.lms_bulk_can_manage(tenant) and not (p_action = ''policy'' and public.unit_trainer_any()) then');
  end if;
  -- the unit's trainer reads every AI-filed file of the unit (list and download), as an Admin / RTO Manager does
  d := pg_get_functiondef('public.lms_bulk_can_read(uuid,text,text,timestamptz)'::regprocedure);
  if position('unit_trainer_can' in d) = 0 then
    n := (length(d) - length(replace(d, a3, ''))) / length(a3);
    if n <> 1 then raise exception 'TRAINER-UNIT-RESOURCES anchor 3 found % times', n; end if;
    -- rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): the unit's trainer reads its AI-filed files; no configurable value.
    execute replace(d, a3, '    public.lms_bulk_can_manage(p_tenant) or public.unit_trainer_can(p_unit)
    or (p_published');
  end if;
end $p$;

-- (4) the trainer's units
create or replace function public.trainer_my_units() returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v_profile uuid;
begin
  select p.id into v_profile from hr.staff_profiles p where p.auth_user_id = auth.uid() and p.status = 'active' limit 1;
  -- rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): a trainer lists only the units they teach; no configurable value.
  if v_profile is null or not public.asm_has_trainer_role(v_profile) then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('unitId', u.id, 'unitCode', u.code, 'unitName', u.name,
      'courseId', c.id, 'courseCode', c.code, 'courseName', c.name,
      'files', (select count(*) from public.unit_contents uc where uc.unit_id = u.id and uc.kind = 'file')) order by c.code, u.sort, u.code)
    from public.cms_course_units u join public.cms_courses c on c.id = u.course_id
   where u.archived_at is null and u.id in (
      select s.unit_id from public.class_sessions s where s.trainer_id = v_profile
      union select b.unit_id from public.intake_batch_units b where b.trainer_id = v_profile
      union select i.unit_id from public.intake_units i where i.trainer_id = v_profile)), '[]'::jsonb);
end $fn$;
revoke all on function public.trainer_my_units() from public, anon;
grant execute on function public.trainer_my_units() to authenticated;

-- (5) delete an AI-filed resource
create or replace function public.lms_unit_resource_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare r public.lms_unit_resources;
begin
  select * into r from public.lms_unit_resources where id = p_id for update;
  if not found then raise exception 'The file was not found.' using errcode = 'P0002'; end if;
  -- rule-policy: security trainer-unit-resources 2026-12-07 owner (TRAINER-UNIT-RESOURCES): Admin / RTO Manager or the unit's trainer; no configurable value.
  if not (coalesce(public.lms_bulk_can_manage(r.tenant_id), false) or public.unit_trainer_can(r.unit_id)) then
    raise exception 'Only an Admin, RTO Manager or the unit''s trainer can delete this file.' using errcode = '42501';
  end if;
  if r.assessment_id is not null then
    raise exception 'This file is the workbook of an assessment. An Admin or RTO Manager unlinks it first.' using errcode = '23514';
  end if;
  update public.lms_unit_resources set previous_id = null where previous_id = r.id;
  insert into public.lms_audit_log(actor, action, entity, entity_id, before, after, tenant_id)
    values (auth.uid(), 'resource_delete', 'lms_unit_resources', r.id::text, to_jsonb(r), null, r.tenant_id);
  delete from public.lms_unit_resources where id = r.id;
  return jsonb_build_object('deleted', r.id);
end $fn$;
revoke all on function public.lms_unit_resource_delete(uuid) from public, anon;
grant execute on function public.lms_unit_resource_delete(uuid) to authenticated;

commit;
