-- ASM-EXTENSION-LATER + ASM-EXTENSION-REMIND + ASM-ADD-STUDENT + ASM-NO-ASSESSOR (owner, 2026-12-01: "a student's due date = the later
-- of their extension and the assignment's due date, and the batch sync moves their draft dates forward too"; "an extension resets the
-- once-only rule for due-soon / overdue for that student, so they're reminded for the new date"; "an Add a student control on the
-- assignment drawer, for a single student not in the batch / intake (Admin / RTO Manager only)"; "a warning in the Assign dialog when
-- an assignment would have no assessor").
-- (1) asm_due_for: the later of the student's own date (an extension) and the assignment's due date, so a batch that moves later never
--     leaves an extended student due earlier than the class.
-- (2) asm_batch_assignment_sync: first-attempt drafts take asm_due_for (the later date) for every student when the batch's dates move.
-- (3) asm_assignment_students.due_changed_at, set when a student's own date changes; the change clears that student's due-soon / overdue
--     once-only records (asm_notify_once) and asm_due_sweep counts only reminders sent after it, so the student is reminded for the new date.
-- (4) A student added by hand (added_manually) is told "New assessment" like an intake student (held for review while assessment_* is held).
--     asm_assignment_student_candidates(assignment, query): Admin / RTO Manager; active students not already taking the assignment.
-- (5) asm_intake_trainer_counts(intakes): Admin / RTO Manager; trainers per intake, for the Assign dialog's no-assessor warning.
-- Additive; existing rows keep their values (due_changed_at stays empty until a student's date changes).

alter table public.asm_assignment_students add column if not exists due_changed_at timestamptz;
comment on column public.asm_assignment_students.due_changed_at is 'ASM-EXTENSION-REMIND: when this student''s own due date last changed; reminders sent before it do not count.'; -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): records when the date changed; no configurable value.

-- (1) the later of the extension and the assignment's due date
create or replace function public.asm_due_for(p_assignment uuid, p_student uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
 select greatest((select s.due_at from public.asm_assignment_students s where s.assignment_id = p_assignment and s.student_id = p_student), a.due_at)
 from public.asm_assignments a where a.id = p_assignment;
$$;

-- (3) + (4) a student's own date or a hand-added student
create or replace function public.asm_assignment_students_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record; a public.asm_assignments; v_title text;
begin
  if tg_op = 'INSERT' or new.due_at is distinct from old.due_at then -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): a new or changed student date; no configurable value.
    if new.due_at is not null or tg_op = 'UPDATE' then -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): a new or changed student date; no configurable value.
      new.due_changed_at := now();
      select * into c from public.asm_student_contact(new.student_id);
      -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): a new date reopens the student's due-soon / overdue reminders; no configurable value.
      delete from public.asm_notify_once o where o.assignment_id = new.assignment_id and o.event in ('due_soon', 'overdue')
         and o.recipient_key in (coalesce(nullif(lower(btrim(c.email)), ''), '-'), 'user:' || coalesce(c.auth_user::text, '-'));
    end if;
  end if;
  if new.added_manually and not new.excluded and (tg_op = 'INSERT' or not old.added_manually or old.excluded) then
    select * into a from public.asm_assignments where id = new.assignment_id;
    select title into v_title from public.asm_assessments where id = a.assessment_id;
    -- rule-policy: technical asm-add-student ASM-ADD-STUDENT (owner 2026-12-01): a hand-added student is told like an intake student; no configurable value.
    perform public.asm_notify_student(new.student_id, 'published', 'New assessment: ' || v_title,
      'Due ' || to_char(greatest(new.due_at, a.due_at) at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '. Open My Assessments to start.', null, a.id, a.tenant_id);
  end if;
  return new;
end $$;
revoke all on function public.asm_assignment_students_changed() from public, anon, authenticated;
drop trigger if exists a10_asm_assignment_students_changed on public.asm_assignment_students;
create trigger a10_asm_assignment_students_changed before insert or update of due_at, added_manually, excluded on public.asm_assignment_students
  for each row execute function public.asm_assignment_students_changed();

-- (2) the batch moves: first-attempt drafts take the student's later date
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
      -- ASM-EXTENSION-LATER: every first-attempt draft takes the student's date (the later of their extension and the new due date)
      update public.asm_attempts t set due_at = public.asm_due_for(x.id, t.student_id) where t.assignment_id = x.id and t.state = 'draft' and t.attempt_no = 1 -- rule-policy: technical asm-extension-later ASM-EXTENSION-LATER (owner 2026-12-01): the later of the extension and the assignment's date; no configurable value.
        and t.due_at is distinct from public.asm_due_for(x.id, t.student_id);
    end loop;
    perform set_config('lms.asm_master_sync', '', true);
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
    for x in select * from public.asm_assignments where unit_batch_id = new.id and status = 'open' loop -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      if exists (select 1 from public.asm_attempts t where t.assignment_id = x.id and t.state in ('submitted', 'marking', 'returned', 'final')) then -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
        update public.asm_assignments set status = 'closed', closed_by_batch = true where id = x.id; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
      else
        update public.asm_assignments set status = 'cancelled', closed_by_batch = true where id = x.id; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
        update public.asm_attempts set state = 'void', voided_at = now(), void_reason = 'batch cancelled' where assignment_id = x.id and state = 'draft'; -- rule-policy: technical asm-auto-assign ASM-AUTO-ASSIGN / ASM-ASSIGN-SIMPLE (owner 2026-12-01): assignments follow their batch; auto-assign per assessment; no configurable value.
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

-- (3) the daily sweep counts only reminders sent after the student's date last changed
create or replace function public.asm_due_sweep() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0; v_days integer; -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): the existing sweep, unchanged apart from the date check; no configurable value.
begin
 perform public.business_rule_cron_daily_sync('assessment.due_sweep_schedule', 'asm-due-sweep', '21:00 UTC'); -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): the existing sweep schedule rule, unchanged; no configurable value.
 perform public.asm_settings_rules_sync();
 for r in select a.id as assignment_id, a.tenant_id, s.title, e as student_id, public.asm_due_for(a.id, e) as due_at, c.auth_user,
     coalesce((select x.due_changed_at from public.asm_assignment_students x where x.assignment_id = a.id and x.student_id = e), '-infinity'::timestamptz) as changed_at -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): only reminders after the student's new date count; no configurable value.
   from public.asm_assignments a join public.asm_assessments s on s.id = a.assessment_id cross join lateral public.asm_assignment_eligible(a.id) e
   cross join lateral public.asm_student_contact(e) c
   where a.status = 'open' and not exists (select 1 from public.asm_attempts t where t.assignment_id = a.id and t.student_id = e and not t.state = any(public.asm_reminder_ignored_states())) loop -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): unchanged sweep; only reminders after the student's new date count; no configurable value.
  v_days := coalesce((public.asm_effective_settings((select assessment_id from public.asm_assignments where id = r.assignment_id))->>'due_soon_days')::integer, public.rule_int('assessment.due_soon_days', 3));
  if r.due_at < now() and (not public.rule_bool('assessment.due_sweep_duplicate_notifications', true) or not exists (select 1 from public.asm_notifications x where x.assignment_id = r.assignment_id and x.recipient_auth_user = r.auth_user and x.event = 'overdue' and x.created_at >= r.changed_at)) then -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): unchanged sweep; only reminders after the student's new date count; no configurable value.
   perform public.asm_notify_student(r.student_id, 'overdue', 'Overdue: ' || r.title, 'The due date ' || to_char(r.due_at at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || ' has passed. Submit as soon as you can or contact your trainer.', null, r.assignment_id, r.tenant_id); -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): unchanged sweep; only reminders after the student's new date count; no configurable value.
   n := n + 1;
  elsif r.due_at >= now() and r.due_at < now() + make_interval(days => v_days) and (not public.rule_bool('assessment.due_sweep_duplicate_notifications', true) or not exists (select 1 from public.asm_notifications x where x.assignment_id = r.assignment_id and x.recipient_auth_user = r.auth_user and x.event = 'due_soon' and x.created_at >= r.changed_at)) then -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): unchanged sweep; only reminders after the student's new date count; no configurable value.
   perform public.asm_notify_student(r.student_id, 'due_soon', 'Due soon: ' || r.title, 'Due ' || to_char(r.due_at at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '.', null, r.assignment_id, r.tenant_id); -- rule-policy: technical asm-extension-remind ASM-EXTENSION-REMIND (owner 2026-12-01): unchanged sweep; only reminders after the student's new date count; no configurable value.
   n := n + 1;
  end if;
 end loop;
 return n;
end $$;

-- (4) students an Admin / RTO Manager can add to one assignment by hand
create or replace function public.asm_assignment_student_candidates(p_assignment uuid, p_query text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(btrim(coalesce(p_query, '')));
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can add a student.' using errcode = '42501'; end if;
  if not exists (select 1 from public.asm_assignments a where a.id = p_assignment and public.tenant_scope(a.tenant_id)) then raise exception 'Assignment not found' using errcode = 'P0002'; end if;
  if char_length(q) < 2 then return '[]'::jsonb; end if; -- rule-policy: technical asm-add-student ASM-ADD-STUDENT (owner 2026-12-01): search starts at two characters; no configurable value.
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'email', x.email, 'courses', x.courses) order by x.full_name)
    from (select s.id, s.full_name, s.email,
            (select string_agg(distinct c.code, ', ') from public.intake_enrolments e join public.cms_courses c on c.id = e.course_id where e.student_id = s.id and e.status = 'active') as courses -- rule-policy: technical asm-add-student ASM-ADD-STUDENT (owner 2026-12-01): shows the student's active courses; no configurable value.
          from public.enrollment_students s
          where s.status = 'Active' and public.tenant_scope(s.tenant_id) -- rule-policy: technical asm-add-student ASM-ADD-STUDENT (owner 2026-12-01): only active students, as assignment_student_set requires; no configurable value.
            and (lower(s.full_name) like '%' || q || '%' or lower(coalesce(s.email, '')) like '%' || q || '%')
            and s.id not in (select public.asm_assignment_eligible(p_assignment))
          order by s.full_name limit 20) x), '[]'::jsonb); -- rule-policy: technical asm-add-student ASM-ADD-STUDENT (owner 2026-12-01): at most twenty matches shown; no configurable value.
end $$;
revoke all on function public.asm_assignment_student_candidates(uuid, text) from public, anon;
grant execute on function public.asm_assignment_student_candidates(uuid, text) to authenticated;

-- (5) trainers per intake (the Assign dialog warns when an intake has none)
create or replace function public.asm_intake_trainer_counts(p_intakes uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can manage assessments.' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(i.id, (select count(*) from public.intake_trainers t where t.intake_id = i.id))
    from public.course_intakes i join public.cms_courses c on c.id = i.course_id where i.id = any(p_intakes) and public.tenant_scope(c.tenant_id)), '{}'::jsonb);
end $$;
revoke all on function public.asm_intake_trainer_counts(uuid[]) from public, anon;
grant execute on function public.asm_intake_trainer_counts(uuid[]) to authenticated;
