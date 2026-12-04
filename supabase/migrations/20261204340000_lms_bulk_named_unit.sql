-- AI-BULK-NAMED-UNIT (owner 2026-12-04: "Unit name is clearly written why ai is not picking up ... wherever you find it, it has to go
-- at all places we have course and units, so match both and if match attach"): a ZIP uploaded on one unit whose documents name another
-- unit (e.g. CPCCWHS2001 files uploaded on CPCCCA2002) waited for a person. Now such a document is filed like a bulk upload: into the
-- unit it names in the course it names, else into that unit in every course that has it. Archived units are not targets. Run once for
-- the files waiting for review.
begin;

create or replace function public.lms_bulk_autofile(p_file uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare f public.lms_resource_import_files; j public.lms_resource_imports; c jsonb; settings jsonb;
  target public.cms_course_units; previous public.lms_unit_resources; targets text[]; tid text;
  held boolean; doc_audience text; doc_title text; out_id uuid; filed integer := 0; skipped text[] := '{}';
begin
  select * into f from public.lms_resource_import_files where id = p_file and state = 'review' for update;
  if not found then return 0; end if;
  select * into strict j from public.lms_resource_imports where id = f.import_id;
  c := f.result;
  if c is null or c->'isUnitResource' = 'false'::jsonb or nullif(c->>'unitCode', '') is null and j.unit_hint is null then return 0; end if;
  settings := public.lms_bulk_policy(j.tenant_id);
  -- rule-policy: business lms.bulk_confidence Only a confident reading is filed without a person; confirm_each sends every file to review.
  if coalesce((settings->>'confirm_each')::boolean, false) or coalesce((c->>'confidence')::numeric, 0) < (settings->>'confidence')::numeric then
    return 0;
  end if;
  if j.unit_hint is not null then
    -- Uploaded on a unit: that unit, unless the document names another unit.
    select array_agg(u.id) into targets from public.cms_course_units u
      where u.id = j.unit_hint and (nullif(c->>'unitCode', '') is null or upper(u.code) = upper(c->>'unitCode'));
  end if;
  -- AI-BULK-NAMED-UNIT: bulk, or a unit upload whose document names another unit: the unit it names in the course it names,
  -- else (course not offered or not read) that unit in every course that has it.
  if targets is null and nullif(c->>'unitCode', '') is not null then
    select array_agg(u.id order by co.code) into targets from public.cms_course_units u join public.cms_courses co on co.id = u.course_id
      where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id and u.archived_at is null
        and upper(u.code) = upper(c->>'unitCode') and upper(co.code) = upper(c->>'courseCode');
    if targets is null then
      select array_agg(u.id order by co.code) into targets from public.cms_course_units u join public.cms_courses co on co.id = u.course_id
        where u.tenant_id is not distinct from j.tenant_id and co.tenant_id is not distinct from j.tenant_id and u.archived_at is null
          and upper(u.code) = upper(c->>'unitCode');
    end if;
  end if;
  if targets is null then return 0; end if;
  doc_title := coalesce(nullif(left(btrim(c->>'title'), 240), ''), f.name);
  foreach tid in array targets loop
    select * into strict target from public.cms_course_units where id = tid;
    perform pg_advisory_xact_lock(hashtextextended(target.id, 0));
    if exists (select 1 from public.lms_unit_resources r where r.unit_id = target.id and r.sha256 = f.sha256) then
      skipped := skipped || target.code;
      continue;
    end if;
    held := coalesce(c->>'confidentiality', 'unknown') <> 'student_safe' or c->>'category' = 'assessor';
    -- rule-policy: business lms.bulk_default_audience Restricted material is assessor-only; the rest gets the published default access.
    doc_audience := case when held then 'assessor' else settings->>'default_audience' end;
    -- The same title in the same folder of the unit becomes its new version (the latest one without a successor).
    previous := null;
    select r.* into previous from public.lms_unit_resources r
      where r.unit_id = target.id and r.category = c->>'category' and lower(r.title) = lower(doc_title)
        and not exists (select 1 from public.lms_unit_resources s where s.previous_id = r.id)
      order by r.created_at desc limit 1;
    if previous.id is not null and (previous.security_hold or previous.category = 'assessor') then
      held := true; doc_audience := 'assessor';
    end if;
    insert into public.lms_unit_resources(tenant_id, unit_id, file_id, previous_id, title, category, audience, security_hold, sha256)
      values (j.tenant_id, target.id, f.id, previous.id, doc_title, c->>'category', doc_audience, held, f.sha256) returning id into out_id;
    insert into public.lms_resource_audit(file_id, action, detail) values (f.id, 'auto_file', jsonb_strip_nulls(jsonb_build_object(
      'resource', out_id, 'unit', target.id, 'category', c->>'category', 'audience', doc_audience, 'previous', previous.id)));
    filed := filed + 1;
  end loop;
  if filed > 0 then
    update public.lms_resource_import_files set state = 'imported', reviewed_at = now(), failure = null where id = f.id;
  elsif cardinality(skipped) > 0 then
    update public.lms_resource_import_files set state = 'excluded', reviewed_at = now(),
      failure = 'Already on unit ' || skipped[1] || ' (identical file).' where id = f.id;
    insert into public.lms_resource_audit(file_id, action, detail) values (f.id, 'skip_identical', jsonb_build_object('units', targets));
  end if;
  return filed;
end $$;

revoke all on function public.lms_bulk_autofile(uuid) from public, anon, authenticated;

-- The files already waiting for review are filed now where the AI's reading allows it.
select public.lms_bulk_autofile(f.id) from public.lms_resource_import_files f where f.state = 'review' order by f.created_at;

commit;
