-- COURSE-LIVE-WITHOUT-INTAKE (owner 2026-12-12: "We r not creating any batches now so don't need wizard to stop for creation of batch. we are
-- allowing batch to get created only when we have student"; "Yes also make db change and apply"). A course is Published / made active with
-- its active units alone: the Business Rule "Publishing a course needs an open intake" (lms.course_publish_needs_intake) gets a new
-- published version with the value No (from today, Melbourne), and its fallback in cms_course_ready_problem becomes No too. Staff can still
-- set it back to Yes on Administration › Business Rules. Intakes and batches keep being made when a student is placed (BATCH-AT-FIRST-STUDENT).
-- Additive: one function replaced, one rule version and its audit row per scope that holds the rule; no course or student row is changed.
-- Rollback (manual): publish Yes for lms.course_publish_needs_intake on Business Rules (the fallback only applies when the rule cannot be read).
begin;

create or replace function public.cms_course_ready_problem(p_course text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then 'it has no units yet'
    when public.rule_bool('lms.course_publish_needs_intake', false) and not exists (select 1 from public.course_intakes i where i.course_id = p_course and i.is_active
                       and coalesce(i.status, 'open') not in ('closed', 'draft')
                       and coalesce(i.end_date, i.start_date) >= public.course_intake_today()) then 'it has no open intake yet'
  end;
$$;
revoke all on function public.cms_course_ready_problem(text) from public, anon;
grant execute on function public.cms_course_ready_problem(text) to authenticated;

do $$
declare
  r record; d jsonb; vid uuid; nextv integer;
  today date := (statement_timestamp() at time zone 'Australia/Melbourne')::date;
begin
  for r in select b.id, b.scope_key from public.business_rules b where b.identifier = 'lms.course_publish_needs_intake' loop
    select v.definition into d from public.business_rule_versions v
      where v.rule_id = r.id and v.state = 'published' and v.starts_on <= today and (v.ends_on is null or v.ends_on >= today)
      order by v.starts_on desc, (v.definition->>'priority')::integer desc, v.version desc limit 1;
    if d is null then
      select v.definition into d from public.business_rule_versions v where v.rule_id = r.id order by v.version desc limit 1;
    end if;
    if d is null or d->'value' = 'false'::jsonb then continue; end if;
    select coalesce(max(v.version), 0) + 1 into nextv from public.business_rule_versions v where v.rule_id = r.id;
    d := d || jsonb_build_object('value', false, 'starts_on', today, 'ends_on', '', 'enabled', true,
      'notes', 'Owner 2026-12-12: a course goes live with its units; intakes and batches are made when a student is placed.');
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, published_at)
      values (r.id, nextv, 'published', 'migration', d, today, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, after_data)
      values (r.scope_key, r.id, 'publish', 'Owner 2026-12-12: publishing a course no longer needs an open intake (COURSE-LIVE-WITHOUT-INTAKE).', d);
  end loop;
end $$;

commit;
