-- MULTI-COURSE MC-1 (owner 2026-12-23, "Yes, start MULTI-COURSE"): one course runs at a time.
-- 1. A course runs while it is In Progress, Deferred or Suspended. A student's course may start (become running) only when no other course
--    of theirs is running and every course before it (by start date) is finished: study Completed AND every instalment and invoice of that
--    course paid, waived or credited to zero (agent commission does not count). A course before it that was Cancelled after it ran lets the
--    later one start only with an RTO Manager's reason (qualification_start_later); one Cancelled before it ever ran does not count.
--    Another intake of the same course (re-add, carry-over) is not "another course".
-- 2. Enforced in the database for every way a course starts (Enrol in batch, re-add, status change, application, scheduling, undo): a
--    trigger refuses the start with one message, e.g. "Certificate IV can't start yet: Certificate III is not finished ($800 still owed)."
-- 3. Finishing an induction starts only the first course; later courses stay Tentative (the induction counts for them). The scheduler
--    (qualification_start_due) skips a course that may not start yet instead of failing.
-- 4. The aXcelerate import never fails on this rule: an In Progress enrolment whose course may not start yet is imported Tentative, with a
--    warning and a "Course waiting" task.
-- No existing row changes: the rule applies only when a course starts from now on.
-- rules-register: MC-1 (fixedRules.ts entries)

-- view-guard: no new table

-- (a) has this Qualification ever run (In Progress / Deferred / Suspended / Completed)?
create or replace function skyline_private.mc_ran(p_enrolment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  select exists (select 1 from public.intake_enrolments e where e.id = p_enrolment and e.status in ('active', 'deferred', 'suspended', 'completed'))
      or exists (select 1 from public.intake_enrolment_status_history h where h.enrolment_id = p_enrolment and h.to_status in ('active', 'deferred', 'suspended', 'completed'));
$$;

-- (b) money still owed for one Qualification, in cents: open invoices of the course (after payments and credits) plus instalments of its
--     payment plan not invoiced yet (waived, cancelled, closed and paid instalments are not owed). Commission is not student money.
-- rule-policy: technical multi-course 2026-12-23 owner (MC-1): "paid" = every instalment and invoice paid, waived or credited to zero; no configurable value.
create or replace function skyline_private.mc_owed_cents(p_enrolment uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  with e as (select * from public.intake_enrolments where id = p_enrolment)
  select coalesce((select sum(v.balance_cents) from public.student_invoices v, e
                    where not v.is_void and v.balance_cents > 0
                      and (v.intake_enrolment_id = e.id
                           -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
                           or (v.intake_enrolment_id is null and v.student_id = e.student_id and v.application_id = e.application_id and v.course_id = e.course_id))), 0)::bigint
       + coalesce((select sum(i.amount_cents) from public.payment_plan_instalments i join public.student_payment_plans p on p.id = i.plan_id
                    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
                    where p.intake_enrolment_id = p_enrolment and p.status in ('active', 'on_hold') and i.kind = 'tuition' and i.invoice_id is null
                      and i.removed_at is null and i.excluded_at is null and i.amount_cents > 0
                      -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
                      and i.stage not in ('cancelled', 'waived', 'closed', 'paid')), 0)::bigint;
$$;

create or replace function skyline_private.mc_course_name(p_course text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(btrim(c.name), '') from public.cms_courses c where c.id = p_course), (select c.code from public.cms_courses c where c.id = p_course), 'This course');
$$;

create or replace function skyline_private.mc_money(p_cents bigint) returns text
language sql immutable set search_path = '' as $$
  select '$' || case when p_cents % 100 = 0 then to_char(p_cents / 100, 'FM999,999,990') else to_char(p_cents / 100.0, 'FM999,999,990.00') end;
$$;

-- (c) may this course start now? {message, kind (running | earlier | withdrawn), previousId, studyDone, owedCents}; message null = it may start.
-- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
create or replace function skyline_private.mc_check(p_student uuid, p_course text, p_self uuid, p_order date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare o public.intake_enrolments; v_owed bigint; v_name text := skyline_private.mc_course_name(p_course); v_prev text; v_parts text[];
begin
  -- another course running now
  select e.* into o from public.intake_enrolments e
   where e.student_id = p_student and e.id is distinct from p_self and e.course_id is distinct from p_course and e.archived_at is null
     and e.status in ('active', 'deferred', 'suspended')
   order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on) limit 1;
  if o.id is null then
    -- the nearest course before this one that is not finished (study and money); Cancelled-after-running courses only when nothing else blocks
    select e.* into o from public.intake_enrolments e
     where e.student_id = p_student and e.id is distinct from p_self and e.course_id is distinct from p_course and e.archived_at is null
       -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
       and (coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on), e.id::text) < (p_order, coalesce(p_self::text, '~'))
       and e.status <> 'withdrawn'
       -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
       and not (e.status = 'completed' and skyline_private.mc_owed_cents(e.id) = 0)
     order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on) desc, e.id desc limit 1;
  end if;
  if o.id is null then
    select e.* into o from public.intake_enrolments e
     where e.student_id = p_student and e.id is distinct from p_self and e.course_id is distinct from p_course and e.archived_at is null
       -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
       and (coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on), e.id::text) < (p_order, coalesce(p_self::text, '~'))
       and e.status = 'withdrawn' and skyline_private.mc_ran(e.id)
     order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on) desc, e.id desc limit 1;
  end if;
  if o.id is null then return jsonb_build_object('message', null); end if;
  v_owed := skyline_private.mc_owed_cents(o.id);
  v_prev := skyline_private.mc_course_name(o.course_id);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  if o.status = 'withdrawn' then
    return jsonb_build_object('kind', 'withdrawn', 'previousId', o.id, 'studyDone', false, 'owedCents', v_owed,
      'message', format('%s can''t start yet: %s was cancelled%s. An RTO Manager can start it with a reason.', v_name, v_prev,
                        case when v_owed > 0 then format(' (%s still owed)', skyline_private.mc_money(v_owed)) else '' end));
  end if;
  v_parts := array_remove(array[
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    case when o.status = 'completed' then 'study done' when o.status = 'tentative' then 'not started yet' else 'still ' || public.qualification_label(o.status) end,
    case when v_owed > 0 then skyline_private.mc_money(v_owed) || ' still owed' end], null);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  return jsonb_build_object('kind', case when o.status in ('active', 'deferred', 'suspended') then 'running' else 'earlier' end,
    'previousId', o.id, 'studyDone', o.status = 'completed', 'owedCents', v_owed,
    'message', format('%s can''t start yet: %s is not finished (%s).', v_name, v_prev, array_to_string(v_parts, ', ')));
end $$;

create or replace function skyline_private.mc_check_enrolment(p_enrolment uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select skyline_private.mc_check(e.student_id, e.course_id, e.id, coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on, public.course_intake_today()))
         || jsonb_build_object('canOverride', false)
    from public.intake_enrolments e where e.id = p_enrolment;
$$;

-- (d) the trigger: every start goes through it (after a1_qualification_status, which settles the new status)
-- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
create or replace function public.qualification_one_at_a_time() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c jsonb; v_override text := nullif(btrim(coalesce(current_setting('qualification.mc_override', true), '')), '');
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  if new.status not in ('active', 'deferred', 'suspended') then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('active', 'deferred', 'suspended') then return new; end if;
  c := skyline_private.mc_check(new.student_id, new.course_id, new.id,
                                coalesce(new.course_start_date, new.planned_start_date, new.enrolled_on, public.course_intake_today()));
  if c ->> 'message' is null then return new; end if;
  if c ->> 'kind' = 'withdrawn' and v_override is not null and coalesce(public.cms_is_rto_manager(), false) then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    new.status_note := left(concat_ws(' ', nullif(btrim(coalesce(new.status_note, '')), ''), 'Started after a cancelled course (RTO Manager): ' || v_override), 2000);
    return new;
  end if;
  raise exception '%', c ->> 'message' using errcode = '23514';
end $$;

-- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
drop trigger if exists a2_one_course_at_a_time on public.intake_enrolments;
create trigger a2_one_course_at_a_time before insert or update of status on public.intake_enrolments
  for each row execute function public.qualification_one_at_a_time();

-- (e) RTO Manager: start a course after a Cancelled one, with a reason (the status reason from the list stays as for any start)
-- rule-policy: technical multi-course 2026-12-23 owner (MC-1): after a cancelled course only an RTO Manager starts the next, with a reason; no configurable value.
create or replace function public.qualification_start_later(p_enrolment uuid, p_reason text, p_override text, p_note text default null, p_effective_on date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c jsonb; r jsonb;
begin
  if not coalesce(public.cms_is_rto_manager(), false) then
    raise exception 'Only an RTO Manager can start a course after a cancelled one.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_override, ''))) < 5 then
    raise exception 'Say why this course starts after the cancelled one.' using errcode = '22023';
  end if;
  c := skyline_private.mc_check_enrolment(p_enrolment);
  if c is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  if c ->> 'kind' is distinct from 'withdrawn' then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    raise exception '%', coalesce(c ->> 'message', 'This course can start the usual way (Change status).') using errcode = '22023';
  end if;
  perform set_config('qualification.mc_override', left(btrim(p_override), 300), true);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  r := public.qualification_set_status(p_enrolment, 'active', p_reason, p_note, p_effective_on);
  perform set_config('qualification.mc_override', '', true);
  return r;
end $$;
revoke all on function public.qualification_start_later(uuid, text, text, text, date) from public, anon;
grant execute on function public.qualification_start_later(uuid, text, text, text, date) to authenticated, service_role;
revoke all on function public.qualification_one_at_a_time() from public, anon, authenticated;
revoke all on function skyline_private.mc_ran(uuid) from public, anon, authenticated;
revoke all on function skyline_private.mc_owed_cents(uuid) from public, anon, authenticated;
revoke all on function skyline_private.mc_course_name(text) from public, anon, authenticated;
revoke all on function skyline_private.mc_money(bigint) from public, anon, authenticated;
revoke all on function skyline_private.mc_check(uuid, text, uuid, date) from public, anon, authenticated;
revoke all on function skyline_private.mc_check_enrolment(uuid) from public, anon, authenticated;

-- (f) "Course waiting" tasks (the aXcelerate import flags a course it kept Tentative)
alter table public.qualification_tasks drop constraint qualification_tasks_kind_check;
-- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
alter table public.qualification_tasks add constraint qualification_tasks_kind_check check (kind = any (array['place_manually', 'prisms_report', 'refund_check',
  'resume_check', 'induction_change', 'induction_placement', 'payment_plan', 'fee_follow_up', 'course_waiting']));

-- (g) patches of existing functions (one-line anchors, each must occur exactly once)
do $patch$
declare v_def text; v_new text;
begin
  -- qualification_start_due: earliest course first; a course that may not start yet is skipped (stays Tentative)
  v_def := pg_get_functiondef('public.qualification_start_due(uuid)'::regprocedure);
  if (select count(*) from regexp_matches(v_def, 'and i\.completed_at is not null\) loop', 'g')) <> 1
     or (select count(*) from regexp_matches(v_def, 'v_from := nullif\(current_setting\(''qualification\.effective_on'', true\), ''''\);', 'g')) <> 1 then
    raise exception 'MC-1: qualification_start_due anchors not found once';
  end if;
  v_new := replace(v_def, 'and i.completed_at is not null) loop',
    'and i.completed_at is not null) order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on), e.id loop');
  v_new := replace(v_new, 'v_from := nullif(current_setting(''qualification.effective_on'', true), '''');',
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    'if skyline_private.mc_check_enrolment(r.id) ->> ''message'' is not null then continue; end if; /* MC-1: a later course waits */ v_from := nullif(current_setting(''qualification.effective_on'', true), '''');');
  execute v_new;

  -- induction_finish: only the first course starts; later ones stay Tentative (the induction counts for them)
  v_def := pg_get_functiondef('skyline_private.induction_finish(uuid, uuid, text, text)'::regprocedure);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  if (select count(*) from regexp_matches(v_def, 'where e\.application_id = a\.id and e\.status = ''tentative'' and e\.archived_at is null loop', 'g')) <> 1
     or (select count(*) from regexp_matches(v_def, 'perform public\.qualification_start_due\(r\.id\);', 'g')) <> 1 then
    raise exception 'MC-1: induction_finish anchors not found once';
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  v_new := replace(v_def, 'where e.application_id = a.id and e.status = ''tentative'' and e.archived_at is null loop',
    'where e.application_id = a.id and e.status = ''tentative'' and e.archived_at is null order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on), e.id loop');
  v_new := replace(v_new, 'perform public.qualification_start_due(r.id);',
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    'if skyline_private.mc_check_enrolment(r.id) ->> ''message'' is not null then continue; end if; /* MC-1: later courses wait */ perform public.qualification_start_due(r.id);');
  execute v_new;

  -- induction_setup: the plans needed now are those of the course(s) that start now (a later course gets its plans before it starts)
  v_def := pg_get_functiondef('skyline_private.induction_setup(uuid)'::regprocedure);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  if (select count(*) from regexp_matches(v_def, 'where e\.application_id = p_application and e\.archived_at is null and e\.status in \(''tentative'', ''active''\)\),', 'g')) <> 1 then
    raise exception 'MC-1: induction_setup anchor not found once';
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
  v_new := replace(v_def, 'where e.application_id = p_application and e.archived_at is null and e.status in (''tentative'', ''active'')),',
    'where e.application_id = p_application and e.archived_at is null and (e.status = ''active'' or (e.status = ''tentative'' and skyline_private.mc_check_enrolment(e.id) ->> ''message'' is null))),');
  execute v_new;

  -- qualification_get: why a Tentative course can't start yet (and whether this RTO Manager may start it with a reason)
  v_def := pg_get_functiondef('public.qualification_get(uuid)'::regprocedure);
  if (select count(*) from regexp_matches(v_def, '''canChange'', public\.qualification_can_change\(\),', 'g')) <> 1 then
    raise exception 'MC-1: qualification_get anchor not found once';
  end if;
  v_new := replace(v_def, '''canChange'', public.qualification_can_change(),',
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    '''startCheck'', case when e.status = ''tentative'' then skyline_private.mc_check_enrolment(e.id) || jsonb_build_object(''canOverride'', skyline_private.mc_check_enrolment(e.id) ->> ''kind'' = ''withdrawn'' and coalesce(public.cms_is_rto_manager(), false)) end, ''canChange'', public.qualification_can_change(),');
  execute v_new;

  -- aXcelerate import: never fails on this rule; an In Progress enrolment that may not start yet stays Tentative, with a warning and a task
  v_def := pg_get_functiondef('public.axcelerate_import_qualification(uuid, uuid, uuid, uuid, jsonb, uuid)'::regprocedure);
  if (select count(*) from regexp_matches(v_def, '-- IMPORT-COE-CAP-EXEMPT \(20261205230000\)', 'g')) <> 1 then
    raise exception 'MC-1: axcelerate_import_qualification anchor not found once';
  end if;
  v_new := replace(v_def, '-- IMPORT-COE-CAP-EXEMPT (20261205230000)',
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-1): one course runs at a time; the later one waits for the one before it; no configurable value.
    'if v_status like ''%progress%'' and v_enrol is not null and exists (select 1 from public.intake_enrolments x where x.id = v_enrol and x.status = ''tentative'') and skyline_private.mc_check_enrolment(v_enrol) ->> ''message'' is not null then /* MC-1 */ v_warn := v_warn || to_jsonb((skyline_private.mc_check_enrolment(v_enrol) ->> ''message'') || '' Imported as Tentative: an Admin starts it when the course before it is finished.''); perform public.qualification_open_task(''course_waiting'', null, v_enrol, (select x.application_id from public.intake_enrolments x where x.id = v_enrol), (select x.student_id from public.intake_enrolments x where x.id = v_enrol), ''Course waiting'', skyline_private.mc_check_enrolment(v_enrol) ->> ''message'', public.course_intake_today()); end if;
  -- IMPORT-COE-CAP-EXEMPT (20261205230000)');
  execute v_new;
end $patch$;

comment on function public.qualification_one_at_a_time() is 'MULTI-COURSE MC-1: a course starts only when no other course of the student runs and the one before it is finished (study and money).';
comment on function public.qualification_start_later(uuid, text, text, text, date) is 'MULTI-COURSE MC-1: an RTO Manager starts a course after a cancelled one, with a reason.';
