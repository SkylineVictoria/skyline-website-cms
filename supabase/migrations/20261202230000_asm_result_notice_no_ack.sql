-- ASM-RESULT-NOTICE (owner, 2026-12-02): "remove the student's 'Acknowledge your result' step entirely. The student already signs the
-- declaration when submitting, so after marking nothing comes back to the student to sign. ... Instead of the acknowledgement, the student
-- gets a portal notice (and email, respecting testing mode) with their result, the trainer's feedback and their appeal rights, and the
-- date it was sent is logged on the attempt as the evidence they were informed."
--
-- Flow: submit + declaration (signed once) -> trainer marks.
--   Not Yet Satisfactory with an attempt left: returned for resubmission; the result notice (event reassessment) goes at once.
--   Satisfactory, or Not Yet Satisfactory on the last attempt: final; the student is told the office is checking it; the result notice
--   (event outcome) goes when an Admin completes office use (ASM-OFFICE-USE decision G: no result before office use).
-- (1) asm_attempts.result_notified_at: when the result notice was sent (the evidence the student was informed).
-- (2) asm_result_notice(attempt, role, next attempt, due): the notice (result, overall and task feedback, appeal rights) through asm_notify
--     (portal row + email; comms holds and testing mode apply in delivery as for every assessment notice), stamps result_notified_at, audits.
-- (3) asm_trainer mark_return and asm_office_use_confirm send it; the mark-time "Satisfactory" notice of a final result becomes "marked, the
--     office is checking it" (the result itself is withheld until office use).
-- (4) no new acknowledgements: asm_sign refuses student_acknowledgement and asm_student refuses result_acknowledge. Existing
--     acknowledgement signatures and acknowledged copies are kept and still shown.
-- (5) asm_pdf_attempt returns resultNotifiedAt per attempt.
-- Anchors are single lines (no line ends inside), so hosted CRLF / LF bodies and the lab's LF copies match the same way.
begin;

-- ---------------------------------------------------------------- (1)
alter table public.asm_attempts add column if not exists result_notified_at timestamptz;
comment on column public.asm_attempts.result_notified_at is 'ASM-RESULT-NOTICE: when the student was sent the result notice (result, feedback, appeal rights); the evidence they were informed. Replaces the result acknowledgement.';

-- ---------------------------------------------------------------- (2)
create or replace function public.asm_result_notice(p_attempt uuid, p_role text, p_next uuid default null, p_due timestamptz default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.asm_attempts; v_title text; v_result text; v_body text; v_tasks text; v_id uuid; v_returned boolean;
begin
  select * into t from public.asm_attempts where id = p_attempt;
  if t.id is null or t.state not in ('returned', 'final') or t.outcome is null then return null; end if;
  select x.title into v_title from public.asm_assignments a join public.asm_assessments x on x.id = a.assessment_id where a.id = t.assignment_id;
  v_returned := t.state = 'returned';
  v_result := case when t.outcome = 'S' then 'Satisfactory' else 'Not Yet Satisfactory' end;
  select string_agg('Task ' || r.task_id || ': ' || case r.outcome when 'S' then 'Satisfactory' when 'NYS' then 'Not Yet Satisfactory' else 'not marked' end
                    || coalesce(' - ' || nullif(btrim(r.feedback), ''), ''), E'\n' order by r.task_id)
    into v_tasks from public.asm_task_results r where r.attempt_id = t.id;
  v_body := coalesce(v_title, 'Your assessment') || ', attempt ' || t.attempt_no || ': ' || v_result || '.'
    || case when v_returned then ' This attempt was returned for resubmission; it is not your final result for the unit.'
              || case when p_due is not null then ' Attempt ' || (t.attempt_no + 1) || ' is open until ' || to_char(p_due at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '.' else '' end
            else '' end
    || coalesce(E'\n\nYour trainer''s feedback:\n' || nullif(btrim(t.overall_feedback), ''), '')
    || coalesce(E'\n\n' || v_tasks, '')
    -- rule-policy: technical asm-result-notice ASM-RESULT-NOTICE (owner 2026-12-02): the result notice names the appeal right; wording only, no configurable value.
    || E'\n\nYour appeal rights: if you disagree with this result you can appeal it. Talk to your trainer first, or contact the office to lodge an appeal under the Complaints and Appeals policy.';
  -- The notice is about this attempt (it opens its result and feedback; a returned one links on to the next attempt from there).
  v_id := public.asm_notify_student(t.student_id, case when v_returned then 'reassessment' else 'outcome' end,
    case when v_returned then 'Resubmission needed: ' else 'Your result: ' end || coalesce(v_title, 'assessment') || ' (' || v_result || ')',
    v_body, t.id, t.assignment_id, t.tenant_id);
  -- Only a notice the student was actually sent is evidence: a notice held for review (comms hold / testing mode) is stamped when it
  -- is released (comms_hold_admin, below); a discarded one never is.
  if v_id is not null then update public.asm_attempts set result_notified_at = now() where id = t.id and result_notified_at is null; end if;
  perform public.asm_log(p_role, 'result_notice', 'attempt', t.id::text, jsonb_build_object('outcome', t.outcome, 'state', t.state, 'notificationId', v_id), t.tenant_id);
  return v_id;
end $$;
revoke all on function public.asm_result_notice(uuid, text, uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------- (2b) withheld until office use
-- Found in the lab e2e (2026-12-02): the unit outcome recorded from marking covers the unit, so its office-use row has no
-- assessment_id; asm_office_pending matched on assessment_id only and never saw it, so the student saw the final result before
-- office use (ASM-OFFICE-USE decision G). An office-use row also counts when the attempt is one of its outcome's evidence attempts.
create or replace function public.asm_office_pending(p_attempt uuid) returns boolean
language sql stable security definer set search_path = public as $$
 select exists (select 1 from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
                  join public.asm_office_use u on u.student_id = t.student_id and u.status = 'awaiting' -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the result waits for office use; no configurable value.
                  left join public.asm_unit_outcomes o on o.id = u.outcome_id
                 where t.id = p_attempt and (u.assessment_id = a.assessment_id or t.id = any(o.evidence_attempt_ids)));
$$;

-- ---------------------------------------------------------------- (3) - (5) in-place patches
create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception '%: anchor found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- mark_return: a final result is announced as being checked (the result notice follows office use); a returned one gets the result notice
select pg_temp.patch_once('public.asm_trainer(text,jsonb)'::regprocedure,
  $a$perform public.asm_notify_student(v_att.student_id, 'marked', 'Assessment marked: Satisfactory', v_as.title || ' has been marked Satisfactory. Open My Assessments to read the feedback.', v_id, v_a.id, v_att.tenant_id);$a$,
  $b$perform public.asm_notify_student(v_att.student_id, 'marked', 'Assessment marked: ' || v_as.title, v_as.title || ' has been marked. The office is checking it; you will get your result, your trainer''s feedback and your appeal rights once that is done.', v_id, v_a.id, v_att.tenant_id); -- ASM-RESULT-NOTICE$b$);
select pg_temp.patch_once('public.asm_trainer(text,jsonb)'::regprocedure,
  $a$perform public.asm_notify_student(v_att.student_id, 'reassessment', 'Reassessment required: ' || v_as.title, 'Attempt ' || v_att.attempt_no || ' was Not Yet Satisfactory. Attempt ' || (v_att.attempt_no + 1) || ' is open until ' || to_char(v_due at time zone (select public.institution_tz()), 'DD Mon YYYY HH24:MI') || '.', v_next, v_a.id, v_att.tenant_id);$a$,
  $b$perform public.asm_result_notice(v_id, 'trainer', v_next, v_due); -- ASM-RESULT-NOTICE: result, feedback and appeal rights; logged on the returned attempt$b$);
select pg_temp.patch_once('public.asm_trainer(text,jsonb)'::regprocedure,
  $a$perform public.asm_notify_student(v_att.student_id, 'marked', 'Assessment marked: Not Yet Satisfactory', v_as.title || ' was marked Not Yet Satisfactory and no further attempt is available. Contact your trainer.', v_id, v_a.id, v_att.tenant_id);$a$,
  $b$perform public.asm_notify_student(v_att.student_id, 'marked', 'Assessment marked: ' || v_as.title, v_as.title || ' has been marked and no further attempt is available. The office is checking it; you will get your result, your trainer''s feedback and your appeal rights once that is done.', v_id, v_a.id, v_att.tenant_id); -- ASM-RESULT-NOTICE$b$);

-- office use done: the result notice for the result's final attempt (its evidence attempt with the highest number)
select pg_temp.patch_once('public.asm_office_use_confirm(jsonb)'::regprocedure,
  $a$perform public.asm_notify_student(u.student_id, 'outcome', 'Your result is final: ' || coalesce(v_title, 'assessment'), 'Open My Assessments to see it.', null, null, u.tenant_id);$a$,
  $b$perform public.asm_result_notice((select t.id from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids) where o.id = u.outcome_id and t.state = 'final' order by t.attempt_no desc limit 1), 'admin'); -- ASM-RESULT-NOTICE$b$);

-- no new acknowledgements
select pg_temp.patch_once('public.asm_sign(uuid,text,text,text,text)'::regprocedure,
  $a$if p_kind = 'student_acknowledgement' and t.state not in ('returned', 'final') then raise exception 'There are no results to acknowledge yet' using errcode = '22023'; end if;$a$,
  $b$if p_kind = 'student_acknowledgement' then raise exception 'Results are no longer acknowledged: the student is sent their result, feedback and appeal rights instead.' using errcode = '22023'; end if; -- ASM-RESULT-NOTICE$b$);
select pg_temp.patch_once('public.asm_student(text,jsonb)'::regprocedure,
  $a$if v_att.id is null then raise exception 'There is no returned result to acknowledge' using errcode = 'P0002'; end if;$a$,
  $b$raise exception 'Results are no longer acknowledged: you are sent your result, feedback and appeal rights instead.' using errcode = '22023'; -- ASM-RESULT-NOTICE$b$);

-- ASM-OUTCOME-ASSESSMENT (lab e2e 2026-12-02): the marking page records the unit outcome without an assessmentId, so the outcome and its
-- office-use row had no assessment; office use then listed no attempts, printed no office-use page and stored no office-use copy. The
-- assessment is taken from the evidence attempts when none is given. Outcome rows are append-only and stay as written; their office-use
-- rows (which office use, the PDF and the queue read) get the assessment from the outcome's evidence attempts (additive repair).
select pg_temp.patch_once('public.asm_record_unit_outcome(jsonb,text)'::regprocedure,
  $a$ insert into public.asm_unit_outcomes(student_id, unit_id, assessment_id, intake_id, outcome, evidence_attempt_ids,$a$,
  $b$ if v_assessment is null and cardinality(coalesce(v_ids, '{}')) > 0 then -- ASM-OUTCOME-ASSESSMENT
  select a.assessment_id into v_assessment from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
   join public.asm_assessments x on x.id = a.assessment_id and x.unit_id = v_unit where t.id = any(v_ids) and t.student_id = v_student order by t.attempt_no desc limit 1;
 end if;
 insert into public.asm_unit_outcomes(student_id, unit_id, assessment_id, intake_id, outcome, evidence_attempt_ids,$b$);
update public.asm_office_use u set assessment_id = x.assessment_id
  from (select u2.id, (select a.assessment_id from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids)
          join public.asm_assignments a on a.id = t.assignment_id join public.asm_assessments s on s.id = a.assessment_id and s.unit_id = o.unit_id
         where o.id = u2.outcome_id and t.student_id = o.student_id order by t.attempt_no desc limit 1) as assessment_id
        from public.asm_office_use u2 where u2.assessment_id is null) x
 where u.id = x.id and x.assessment_id is not null;

-- a held result notice released by an admin: that is when the student was informed
select pg_temp.patch_once('public.comms_hold_admin(text,jsonb)'::regprocedure,
  $a$values (h.tenant_id, h.recipient_auth_user, h.recipient_role, h.event, h.title, h.body, h.attempt_id, h.assignment_id) returning id into v_nid;$a$,
  $b$values (h.tenant_id, h.recipient_auth_user, h.recipient_role, h.event, h.title, h.body, h.attempt_id, h.assignment_id) returning id into v_nid;
        -- ASM-RESULT-NOTICE: a released result notice (returned / final attempt) is the evidence the student was informed
        if h.event in ('reassessment', 'outcome') and h.attempt_id is not null then
          update public.asm_attempts set result_notified_at = now() where id = h.attempt_id and state in ('returned', 'final') and result_notified_at is null;
        end if;$b$);

-- QUAL-ATTEMPTS (owner 2026-12-02: the Qualification record showed 1 attempt for 3): the student's progress gives each assessment's
-- submitted attempts (every state but draft and void, all rounds), shown in the record's Attempts column.
select pg_temp.patch_once('public.asm_student_progress(uuid)'::regprocedure,
  $a$'latest', (select jsonb_build_object('id', t.id, 'attemptNo', t.attempt_no, 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at) from public.asm_attempts t$a$,
  $b$'attempts', (select count(*)::integer from public.asm_attempts t2 where t2.assignment_id = a.id and t2.student_id = p_student and t2.state not in ('draft', 'void')), -- QUAL-ATTEMPTS
       'latest', (select jsonb_build_object('id', t.id, 'attemptNo', t.attempt_no, 'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at) from public.asm_attempts t$b$);

-- the attempt bundle says when the result notice was sent
select pg_temp.patch_once('public.asm_pdf_attempt(uuid)'::regprocedure,
  $a$'acknowledgement', (select public.asm_signature_json(x) from public.asm_attempt_signatures x where x.attempt_id = a.id and x.kind = 'student_acknowledgement'),$a$,
  $b$'acknowledgement', (select public.asm_signature_json(x) from public.asm_attempt_signatures x where x.attempt_id = a.id and x.kind = 'student_acknowledgement'), 'resultNotifiedAt', a.result_notified_at,$b$);

-- ---------------------------------------------------------------- (6) results released before this change (ASM-ACK-CATCH-UP)
-- Results marked before 2026-12-02 waited for the student's acknowledgement; nothing on the server waited for it (office use, the
-- unit outcome and the next attempt never did), but those students were never sent the result notice. asm_result_notice_catch_up
-- lists every such attempt (returned or final, with an outcome, not acknowledged, no notice sent, not void, not removed by a Reset)
-- and what happens to it:
--   notice_now                 returned, and no later attempt submitted: the "resubmission needed" notice (with the open attempt's due date);
--                              final, and office use done (or not needed): the result notice
--   notice_after_office_use    final, office use still waiting: asm_office_use_confirm sends the notice when an Admin completes it
--   superseded                 returned, but a later attempt was already submitted: that attempt's own result is notified; nothing sent
-- p_send = false only lists; p_send = true also sends the notice_now ones (testing-mode holds apply). Run by the release (postgres) only.
create or replace function public.asm_result_notice_catch_up(p_send boolean default false) returns jsonb -- rule-policy: technical asm-ack-catch-up ASM-ACK-CATCH-UP (owner 2026-12-02): results released before the result notice move on (notice now / after office use / superseded); no configurable value.
language plpgsql security definer set search_path = public as $$
declare r record; v_out jsonb := '[]'::jsonb; v_next public.asm_attempts; v_sent uuid; v_action text;
begin
  for r in
    select t.id, t.state, t.outcome, t.attempt_no, t.student_id, t.assignment_id, t.marked_on, t.finalised_at, t.returned_at,
           s.full_name as student, x.title as assessment, u.code as unit_code
      from public.asm_attempts t
      join public.asm_assignments a on a.id = t.assignment_id
      join public.asm_assessments x on x.id = a.assessment_id
      left join public.cms_course_units u on u.id = x.unit_id
      left join public.enrollment_students s on s.id = t.student_id
     where t.state in ('returned', 'final') and t.outcome is not null and t.acknowledged_at is null and t.result_notified_at is null
       and not exists (select 1 from public.asm_attempt_signatures g where g.attempt_id = t.id and g.kind = 'student_acknowledgement')
       and not public.asm_attempt_hidden(t.id)
     order by t.assignment_id, t.student_id, t.attempt_no
  loop
    if r.state = 'returned' and exists (select 1 from public.asm_attempts l where l.assignment_id = r.assignment_id and l.student_id = r.student_id
                                          and l.attempt_no > r.attempt_no and l.submitted_at is not null and l.state <> 'void') then v_action := 'superseded';
    elsif r.state = 'final' and public.asm_office_pending(r.id) then v_action := 'notice_after_office_use';
    else v_action := 'notice_now';
    end if;
    v_sent := null;
    if p_send and v_action = 'notice_now' then
      select * into v_next from public.asm_attempts l where l.assignment_id = r.assignment_id and l.student_id = r.student_id and l.attempt_no > r.attempt_no and l.state = 'draft' order by l.attempt_no limit 1; -- rule-policy: technical asm-ack-catch-up ASM-ACK-CATCH-UP (owner 2026-12-02): results released before the result notice move on (notice now / after office use / superseded); no configurable value.
      v_sent := public.asm_result_notice(r.id, 'admin', v_next.id, v_next.due_at); -- rule-policy: technical asm-ack-catch-up ASM-ACK-CATCH-UP (owner 2026-12-02): results released before the result notice move on (notice now / after office use / superseded); no configurable value.
    end if;
    v_out := v_out || jsonb_build_object('attemptId', r.id, 'student', r.student, 'studentId', r.student_id, 'assessment', r.assessment, 'unit', r.unit_code,
      'attemptNo', r.attempt_no, 'state', r.state, 'outcome', r.outcome, 'markedOn', r.marked_on, 'action', v_action, 'notificationId', v_sent);
  end loop;
  if p_send then
    perform public.asm_log('admin', 'result_notice_catch_up', 'system', 'asm', jsonb_build_object('attempts', jsonb_array_length(v_out),
      'sent', (select count(*) from jsonb_array_elements(v_out) e where e->>'notificationId' is not null)), null);
  end if;
  return v_out;
end $$;
revoke all on function public.asm_result_notice_catch_up(boolean) from public, anon, authenticated;

commit;
