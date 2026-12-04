-- UNIT-UPLOADS (owner, 2026-12-04: "Upload ZIP package ... shows 'Publish the LMS bulk upload settings in Business Rules & Policies
-- (missing max_mib)'. Find the default the code expects, publish it, and enforce the limit per file and per ZIP on the server").
--  1. The thirteen LMS bulk upload settings registered by 20261123030147 as drafts ("SLIT must publish before first use") are published at
--     the values they were registered with (= what the code expects: lms.bulk_max_mib 25, max_files 400, the formats, labels ...). Only an
--     untouched migration draft is published; a rule that already has a published or later version is left alone.
--  2. Assessor Resources are never shown to students: a unit file whose title carries the Assessor Resources label ("Assessor Resources:
--     ...", or the label set in lms.bulk_assessor_label) can't be written with visible_to_students = true. Past rows are not rewritten;
--     only new writes of the title or the flag are checked.
--  3. My learning (owner, 2026-12-04: "'Started 17 Nov 2025' should be his own start, not the intake's"): student_my_learning also returns
--     startDate, the student's own Qualification start (actual start, else the course start, else the planned start, else the intake's).
--     Everything else is unchanged. Nothing reportable changes.
-- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): publishes registered values unchanged; no new value.
begin;

do $$
declare r record; d jsonb;
begin
  for r in
    select b.id as rule_id, b.registration, v.id as version_id, v.definition
    from public.business_rules b join public.business_rule_versions v on v.rule_id = b.id
    where b.scope_key = '' and b.identifier like 'lms.bulk\_%' escape '\'
      -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): only the untouched migration draft (version 1) is published.
      and v.version = 1 and v.state = 'draft' and v.origin = 'migration'
      and not exists (select 1 from public.business_rule_versions w where w.rule_id = b.id and w.id <> v.id)
    for update of v
  loop
    d := r.definition || jsonb_build_object('enabled', true,
      'notes', 'Published at the registered value (UNIT-UPLOADS, 2026-12-04): the unit uploader and AI Bulk Upload use it.');
    perform public.business_rule_validate(d, r.registration);
    update public.business_rule_versions set state = 'published', definition = d, published_at = clock_timestamp() where id = r.version_id;
    delete from public.business_rule_conditions where version_id = r.version_id;
    delete from public.business_rule_actions where version_id = r.version_id;
    perform public.business_rule_index_version(r.version_id, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, before_data, after_data)
      values ('', r.rule_id, 'publish', 'Published at the registered value for the unit uploader (owner request 2026-12-04).', r.definition, d);
  end loop;
end $$;

create or replace function public.unit_contents_assessor_hidden() returns trigger
language plpgsql security definer set search_path = '' as $$
declare label text;
begin
  if not new.visible_to_students then return new; end if;
  if tg_op = 'UPDATE' and old.title is not distinct from new.title and old.visible_to_students then return new; end if;
  label := coalesce(public.business_rule_evaluate('', 'lms.bulk_assessor_label', '{}') #>> '{}', '');
  if lower(new.title) like 'assessor resources:%' or (label <> '' and lower(new.title) like lower(label) || ':%') then
    raise exception 'Assessor Resources are never shown to students.' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.unit_contents_assessor_hidden() from public, anon, authenticated;
drop trigger if exists unit_contents_assessor_hidden on public.unit_contents;
create trigger unit_contents_assessor_hidden before insert or update of title, visible_to_students on public.unit_contents
  for each row execute function public.unit_contents_assessor_hidden();

create or replace function public.student_my_learning() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id();
begin
  -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): unchanged from 20261204270000 except startDate; no configurable value.
  if v_student is null then raise exception 'Student access required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'enrolmentId', e.id, 'status', e.status, 'batchName', public.intake_group_name(ci.id), 'courseName', coalesce(nullif(c.name, ''), c.code),
        'courseCode', c.code, 'intakeStart', ci.start_date, 'intakeEnd', ci.end_date,
        'startDate', coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date, ci.start_date),
        'attendance', (
          -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): unchanged from 20261204270000; no configurable value.
          select jsonb_build_object('classes', count(*), 'present', count(*) filter (where m.status = 'present'),
            'late', count(*) filter (where m.status = 'late'), 'absent', count(*) filter (where m.status = 'absent'),
            -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): unchanged from 20261204270000; no configurable value.
            'excused', count(*) filter (where m.status = 'excused'))
          from public.lms_attendance_marks m join public.lms_attendance_register r on r.id = m.register_id and r.state = 'final'
          where m.enrolment_id = e.id),
        'units', coalesce((
          select jsonb_agg(jsonb_build_object('unitId', u.id, 'code', u.code, 'name', u.name, 'startDate', x.start_date, 'endDate', x.end_date,
            'items', coalesce((
              select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'title', t.title, 'body', t.body, 'url', t.url,
                'path', t.storage_path, 'fileName', t.file_name, 'mimeType', t.mime_type, 'sizeBytes', t.size_bytes) order by t.sort, t.created_at)
              from public.unit_contents t where t.unit_id = u.id and t.visible_to_students), '[]'::jsonb))
            order by x.sort nulls last, x.start_date nulls last, u.sort)
          from (
            select iu.unit_id, iu.start_date, iu.end_date, iu.sort
            from public.intake_units iu where iu.intake_id = ci.id
            union all
            select su.unit_id, a.started_on, a.ended_on, null
            from public.student_units su
            left join lateral (select t.started_on, t.ended_on from public.student_unit_attempts t
              -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): unchanged from 20261204270000; no configurable value.
              where t.student_unit_id = su.id order by t.attempt_no desc limit 1) a on true
            -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): withdrawn units left out, unchanged; no configurable value.
            where su.enrolment_id = e.id and su.internal_status <> 'withdrawn'
              and not exists (select 1 from public.intake_units i2 where i2.intake_id = ci.id and i2.unit_id = su.unit_id)
          ) x join public.cms_course_units u on u.id = x.unit_id), '[]'::jsonb))
        order by ci.start_date desc)
      from public.intake_enrolments e
      join public.course_intakes ci on ci.id = e.intake_id
      join public.cms_courses c on c.id = ci.course_id
      -- rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): enrolment statuses unchanged; no configurable value.
      where e.student_id = v_student and e.status in ('active', 'deferred', 'suspended', 'completed')), '[]'::jsonb));
end;
$$;

-- 4. The new Edge Function unit-content-upload joins the Edge Function allowlist (browser error reports and the daily health check).
do $do$
declare names text[] := public.edge_function_names();
begin
  if not ('unit-content-upload' = any(names)) then
    names := array(select x from unnest(names || array['unit-content-upload']) x order by x);
    execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
  end if;
end $do$;

commit;
