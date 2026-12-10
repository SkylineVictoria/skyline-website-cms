-- ASM-ASSIGN-SIMPLE + ASM-AUTO-ASSIGN + ASM-COMPLETED-ELIGIBLE (owner, 2026-12-01: "simplified Assign dialog + auto-assign as proposed";
-- auto-assign "switched on per assessment, off by default"; "completed allocations must stay eligible so signed-off students still see
-- their assessments").
-- (1) Business rule lms.assessment_late_days_after_batch_end (days after the batch's last day that late work is accepted; 7 until SLIT
--     publishes another value). A unit-batch assignment created without "Late until" while late work is allowed gets the batch's last
--     day 23:59 + that many days (late_until_from_rule), instead of being refused.
-- (2) Unit-batch assignments follow their batch: new dates move the window (when it follows the batch), the rule's late-until, the due
--     calendar entry and first-attempt draft due dates (a student's own due date is kept); a cancelled batch cancels its assignments
--     (drafts voided) or, with submitted work, closes them; a batch made live again reopens what it closed.
-- (3) Auto-assign (asm_assessments.auto_assign, off by default, Admin / RTO Manager per assessment): publishing assigns the current
--     version to every batch of the unit that is not cancelled and has no live assignment of the assessment; a new batch of the unit gets it;
--     an auto assignment nobody has started moves to the new version; started ones keep their version. Auto assignments send no student
--     email (trainers are told in-app / email as on a hand assignment, through testing mode).
-- (4) assignment_create, unit batches: the practical sessions and the due calendar entry are now stored (they were dropped).
-- (5) asm_assignment_eligible: a completed allocation (unit signed off) keeps the student eligible.
-- Additive; existing assignments are unchanged until their batch changes.

alter table public.asm_assessments add column if not exists auto_assign boolean not null default false; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
comment on column public.asm_assessments.auto_assign is 'ASM-AUTO-ASSIGN: assign the current version to every batch of the unit automatically (off by default).'; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
alter table public.asm_assignments add column if not exists auto_created boolean not null default false; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
alter table public.asm_assignments add column if not exists late_until_from_rule boolean not null default false; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
alter table public.asm_assignments add column if not exists closed_by_batch boolean not null default false; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.

-- (1) the rule (draft until SLIT publishes; 7 days meanwhile)
do $$
declare registration jsonb; rule_id uuid; version_id uuid; category_id uuid; definition jsonb;
  today date := (statement_timestamp() at time zone 'Australia/Melbourne')::date;
begin
  if exists (select 1 from public.business_rules where identifier = 'lms.assessment_late_days_after_batch_end') then return; end if; -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch end + the rule days
  insert into public.business_rule_categories(scope_key, name) values ('', 'Assessments') on conflict do nothing;
  select c.id into strict category_id from public.business_rule_categories c where c.scope_key = '' and c.name = 'Assessments';
  registration := jsonb_build_object('scope', 'lms/assessments', 'entity', 'asm_assignment', 'value_type', 'number', 'schema_version', 1, 'handler', 'setting', 'min', 0, 'max', 90);
  rule_id := public.business_rule_register('', 'lms.assessment_late_days_after_batch_end', registration); -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch end + the rule days
  definition := jsonb_build_object('identifier', 'lms.assessment_late_days_after_batch_end', 'name', 'Late work accepted for (days after the batch ends)', 'category_id', category_id, -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch end + the rule days
    'scope', 'lms/assessments', 'entity', 'asm_assignment', 'value_type', 'number', 'value', 7, 'description', 'When late submissions are allowed, a batch assignment accepts late work until the batch''s last day plus this many days (23:59).', -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    'options', '[]'::jsonb, 'groups', '[]'::jsonb, 'match', 'all', 'then_action', 'use_value', 'else_action', 'none', 'priority', 0,
    'starts_on', today, 'ends_on', '', 'enabled', true, 'approval_required', false, 'source_url', '', 'notes', 'Owner 2026-12-01 (simplified Assign dialog). SLIT must publish before first use; 7 applies meanwhile.');
  perform public.business_rule_validate(definition, registration);
  insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on) values (rule_id, 1, 'draft', 'migration', definition, today) returning id into version_id;
  perform public.business_rule_index_version(version_id, definition);
  insert into public.business_rule_audit_logs(scope_key, rule_id, action, reason, after_data) values ('', rule_id, 'migration', 'Late-until default for batch assignments (owner 2026-12-01).', definition); -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
end $$;

-- the rule's value through the centralized evaluator (the institution's value, else the shared one; 7 when none is published)
create or replace function public.asm_late_days_after_batch_end() returns integer
language plpgsql stable security definer set search_path = public as $$
declare v jsonb; v_scope text := '';
begin
  begin v_scope := coalesce(public.tenant_current()::text, ''); exception when others then v_scope := ''; end;
  begin v := public.business_rule_evaluate(v_scope, 'lms.assessment_late_days_after_batch_end', '{}'::jsonb); exception when others then v := null; end; -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch end + the rule days
  if (v is null or jsonb_typeof(v) <> 'number') and v_scope <> '' then
    begin v := public.business_rule_evaluate('', 'lms.assessment_late_days_after_batch_end', '{}'::jsonb); exception when others then v := null; end; -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch end + the rule days
  end if;
  -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): 7 days until SLIT publishes a value (registered range 0-90)
  return case when jsonb_typeof(v) = 'number' then greatest(0, least(90, round((v #>> '{}')::numeric)::integer)) else 7 end;
end $$;
revoke all on function public.asm_late_days_after_batch_end() from public, anon;
grant execute on function public.asm_late_days_after_batch_end() to authenticated;

-- the window of a unit batch: its first day 00:00 to its last day 23:59 (institution time)
create or replace function public.asm_batch_window(p_batch uuid, out available_from timestamptz, out due_at timestamptz, out late_until timestamptz)
language sql stable security definer set search_path = public as $$
  select (b.start_date::timestamp) at time zone public.institution_tz(),
         ((b.end_date::timestamp) + interval '23 hours 59 minutes') at time zone public.institution_tz(), -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
         -- rule-policy: business lms.assessment_late_days_after_batch_end ASM-ASSIGN-SIMPLE (owner 2026-12-01): late work until the batch's last day + the rule's days
         (((b.end_date + public.asm_late_days_after_batch_end())::timestamp) + interval '23 hours 59 minutes') at time zone public.institution_tz()
  from public.intake_batch_units b where b.id = p_batch;
$$;
revoke all on function public.asm_batch_window(uuid) from public, anon;
grant execute on function public.asm_batch_window(uuid) to authenticated;

-- late-until from the rule when none was given (runs after a00_asm_unit_batch, before asm_assignments_late_until)
create or replace function public.asm_assignments_late_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.unit_batch_id is not null and new.late_until is null
     -- rule-policy: technical asm-late-setting-read Reads the existing late_submission setting (allow / block, block when none); the owner's rule adds no new value.
     and coalesce(public.asm_effective_settings(new.assessment_id)->>'late_submission', 'block') = 'allow' then
    new.late_until := greatest((select w.late_until from public.asm_batch_window(new.unit_batch_id) w), new.due_at);
    new.late_until_from_rule := true;
  elsif tg_op = 'UPDATE' and new.late_until is distinct from old.late_until and coalesce(current_setting('lms.asm_master_sync', true), '') <> 'on' then
    new.late_until_from_rule := false; -- a hand-set late-until no longer follows the batch
  end if;
  return new;
end $$;
drop trigger if exists a01_asm_late_default on public.asm_assignments; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
create trigger a01_asm_late_default before insert or update of late_until on public.asm_assignments for each row execute function public.asm_assignments_late_default();
revoke all on function public.asm_assignments_late_default() from public, anon, authenticated;

-- (5) completed allocations stay eligible
create or replace function public.asm_assignment_eligible(p_assignment uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select e.student_id from public.asm_assignments a join public.intake_enrolments e on e.intake_id = a.intake_id and e.status = 'active' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
 where a.id = p_assignment and a.status <> 'cancelled' and a.unit_batch_id is null -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = e.student_id and s.excluded)
 union
 -- ASM-COMPLETED-ELIGIBLE (owner 2026-12-01): a completed allocation (the unit signed off) keeps the student's assessments visible
 select e.student_id from public.asm_assignments a
   join public.batch_allocations ba on ba.batch_id = a.unit_batch_id and ba.allocation_status in ('active', 'completed') -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
   join public.intake_enrolments e on e.id = ba.enrolment_id and e.status in ('active', 'completed') -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
 where a.id = p_assignment and a.status <> 'cancelled' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
   and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = a.id and s.student_id = e.student_id and s.excluded)
 union
 select s.student_id from public.asm_assignments a join public.asm_assignment_students s on s.assignment_id = a.id and s.added_manually and not s.excluded
 where a.id = p_assignment and a.status <> 'cancelled'; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
$function$;

-- (3) auto-assign one assessment: move unstarted auto assignments to the current version, then fill the batches without one
create or replace function public.asm_auto_assign(p_assessment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.asm_assessments; v_ver public.asm_versions; n_moved integer := 0; n_new integer := 0; b record; v_new public.asm_assignments;
begin
  select * into a from public.asm_assessments where id = p_assessment;
  if a.id is null or not a.auto_assign or a.archived_at is not null or a.unit_id is null then return jsonb_build_object('created', 0, 'moved', 0); end if;
  select * into v_ver from public.asm_versions where id = a.current_version_id and status = 'published'; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
  if v_ver.id is null then return jsonb_build_object('created', 0, 'moved', 0); end if;
  update public.asm_assignments x set version_id = v_ver.id
   where x.assessment_id = a.id and x.unit_batch_id is not null and x.auto_created and x.status = 'open' and x.version_id <> v_ver.id -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
     and not exists (select 1 from public.asm_attempts t where t.assignment_id = x.id)
     and not exists (select 1 from public.asm_assignments y where y.version_id = v_ver.id and y.unit_batch_id = x.unit_batch_id);
  get diagnostics n_moved = row_count;
  for b in select ub.id from public.intake_batch_units ub
            where ub.unit_id = a.unit_id and ub.status <> 'cancelled' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
              and not exists (select 1 from public.asm_assignments x where x.assessment_id = a.id and x.unit_batch_id = ub.id and x.status <> 'cancelled') -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
            order by ub.start_date loop
    -- no dates: the window follows the batch (a00_asm_unit_batch); explicit nulls so the column defaults do not fill them first
    insert into public.asm_assignments(assessment_id, version_id, unit_batch_id, available_from, due_at, late_until, reassign_rule, notes, auto_created)
    values (a.id, v_ver.id, b.id, null, null, null, 'follow_master', '', true)
    on conflict (version_id, unit_batch_id) where unit_batch_id is not null do nothing returning * into v_new;
    if v_new.id is null then continue; end if;
    insert into public.asm_schedule_events(assignment_id, kind, title, starts_at) values (v_new.id, 'due', a.title || ': due', v_new.due_at); -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    perform public.asm_notify_trainers(v_new.id, 'published', 'Assessment assigned to your batch: ' || a.title, 'Due ' || to_char(v_new.due_at at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '.'); -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    perform public.asm_log('system', 'assignment_auto_create', 'assignment', v_new.id::text, jsonb_build_object('unitBatchId', b.id, 'versionId', v_ver.id, 'dueAt', v_new.due_at), a.tenant_id); -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    n_new := n_new + 1;
  end loop;
  return jsonb_build_object('created', n_new, 'moved', n_moved);
end $$;
revoke all on function public.asm_auto_assign(uuid) from public, anon, authenticated;

-- (2) + (3) unit batches: a new batch gets the auto assessments; dates and status changes reach the batch's assignments
create or replace function public.asm_batch_assignment_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare x public.asm_assignments; w record; v_as uuid;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'cancelled' then -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      for v_as in select id from public.asm_assessments where unit_id = new.unit_id and auto_assign and archived_at is null loop
        perform public.asm_auto_assign(v_as);
      end loop;
    end if;
    return null;
  end if;
  if new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date then
    select * into w from public.asm_batch_window(new.id);
    perform set_config('lms.asm_master_sync', 'on', true);
    for x in select * from public.asm_assignments where unit_batch_id = new.id and status <> 'cancelled' loop -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      update public.asm_assignments set
        available_from = case when window_from_master then w.available_from else available_from end,
        due_at = case when window_from_master then w.due_at else due_at end,
        late_until = case when late_until_from_rule then greatest(w.late_until, case when window_from_master then w.due_at else due_at end) else late_until end
       where id = x.id returning * into x;
      update public.asm_schedule_events set starts_at = x.due_at where assignment_id = x.id and kind = 'due'; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      update public.asm_attempts set due_at = x.due_at where assignment_id = x.id and state = 'draft' and attempt_no = 1 -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
        and not exists (select 1 from public.asm_assignment_students s where s.assignment_id = x.id and s.student_id = asm_attempts.student_id and s.due_at is not null); -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    end loop;
    perform set_config('lms.asm_master_sync', '', true);
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    for x in select * from public.asm_assignments where unit_batch_id = new.id and status = 'open' loop -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      if exists (select 1 from public.asm_attempts t where t.assignment_id = x.id and t.state in ('submitted', 'marking', 'returned', 'final')) then
        update public.asm_assignments set status = 'closed', closed_by_batch = true where id = x.id; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      else
        update public.asm_assignments set status = 'cancelled', closed_by_batch = true where id = x.id; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
        update public.asm_attempts set state = 'void', voided_at = now(), void_reason = 'batch cancelled' where assignment_id = x.id and state = 'draft';
      end if;
      perform public.asm_log('system', 'assignment_batch_cancelled', 'assignment', x.id::text, jsonb_build_object('unitBatchId', new.id), x.tenant_id);
    end loop;
  elsif old.status = 'cancelled' and new.status <> 'cancelled' then -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    update public.asm_assignments set status = 'open', closed_by_batch = false where unit_batch_id = new.id and closed_by_batch; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    for v_as in select id from public.asm_assessments where unit_id = new.unit_id and auto_assign and archived_at is null loop
      perform public.asm_auto_assign(v_as);
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists zz_asm_batch_assignments on public.intake_batch_units;
create trigger zz_asm_batch_assignments after insert or update of start_date, end_date, status on public.intake_batch_units
  for each row execute function public.asm_batch_assignment_sync();
revoke all on function public.asm_batch_assignment_sync() from public, anon, authenticated;

-- asm_admin: (3) publish runs auto-assign, auto_assign_set; (4) the unit-batch loop stores sessions and the due entry
do $mig$
declare d text := replace(pg_get_functiondef('public.asm_admin(text, jsonb)'::regprocedure), E'\r\n', E'\n');
  a1 text := '  update public.asm_assessments set current_version_id = v_ver.id, updated_at = now() where id = v_as.id;';
  a2 text := '   perform public.asm_notify_trainers(v_a.id, ''published'', ''Assessment assigned to your batch: '' || v_as.title,';
  a3 text := ' elsif p_action = ''assignment_cancel'' then';
  n integer;
begin
  if position('ASM-AUTO-ASSIGN' in d) > 0 then return; end if;
  foreach n in array array[(length(d) - length(replace(d, a1, ''))) / length(a1), (length(d) - length(replace(d, a2, ''))) / length(a2), (length(d) - length(replace(d, a3, ''))) / length(a3)] loop
    if n <> 1 then raise exception 'ASM-AUTO-ASSIGN asm_admin anchors: % / % / %', (length(d) - length(replace(d, a1, ''))) / length(a1), (length(d) - length(replace(d, a2, ''))) / length(a2), (length(d) - length(replace(d, a3, ''))) / length(a3); end if;
  end loop;
  d := replace(d, a1, a1 || E'\n  perform public.asm_auto_assign(v_as.id); -- ASM-AUTO-ASSIGN: batches of the unit get the new version');
  d := replace(d, a2, E'   -- ASM-ASSIGN-SIMPLE: the practical sessions and the due calendar entry, as for an intake\n'
    || E'   insert into public.asm_schedule_events(assignment_id, kind, title, starts_at, ends_at, room_id, trainer_staff_id, notes)\n'
    || E'   select v_a.id, coalesce(e->>''kind'', ''practical''), coalesce(public.asm_json_text(e, ''title''), v_as.title), public.asm_json_ts(e, ''startsAt''), public.asm_json_ts(e, ''endsAt''), public.asm_json_uuid(e, ''roomId''), public.asm_json_uuid(e, ''trainerStaffId''), coalesce(e->>''notes'', '''')\n'
    || E'   from jsonb_array_elements(coalesce(d->''events'', ''[]'')) e where public.asm_json_ts(e, ''startsAt'') is not null;\n'
    || E'   insert into public.asm_schedule_events(assignment_id, kind, title, starts_at) values (v_a.id, ''due'', v_as.title || '': due'', v_a.due_at);\n' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    || a2);
  d := replace(d, a3, E' elsif p_action = ''auto_assign_set'' then\n'
    || E'  -- ASM-AUTO-ASSIGN (owner 2026-12-01): per assessment, off by default\n' -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    || E'  v_id := public.asm_json_uuid(d, ''assessmentId'');\n'
    || E'  update public.asm_assessments set auto_assign = coalesce((d->>''enabled'')::boolean, false), updated_at = now() where id = v_id returning * into v_as;\n'
    || E'  if v_as.id is null then raise exception ''Assessment not found'' using errcode = ''P0002''; end if;\n'
    || E'  perform public.asm_log(v_role, ''auto_assign_set'', ''assessment'', v_as.id::text, jsonb_build_object(''enabled'', v_as.auto_assign), v_as.tenant_id);\n'
    || E'  return jsonb_build_object(''ok'', true, ''autoAssign'', v_as.auto_assign) || public.asm_auto_assign(v_as.id);\n'
    || a3);
  execute d;
end $mig$;
