-- ASM-VOID-RESET-REASONS (owner 2026-12-02): the attempt limit keeps its count (voided attempts and attempts before a Reset do not count),
-- but (1) only an Admin or an RTO Manager voids or resets (an assessor no longer voids), (2) both need a reason (for example technical
-- fault, re-enrolment, appeal upheld) kept on the attempt (void: void_reason / voided_at / voided_by; reset: the reset that covers it),
-- (3) the student's full history, voided and pre-reset attempts included, stays visible to staff (Students list, attempt drawer) and in
-- the audit log; it is not printed on any PDF (owner 2026-12-02).
begin;

-- ---------------------------------------------------------------- (1) who voided
alter table public.asm_attempts add column if not exists voided_by uuid;
comment on column public.asm_attempts.voided_by is 'ASM-VOID-RESET-REASONS: the Admin / RTO Manager who voided the attempt (with void_reason and voided_at).'; -- rule-policy: technical asm-void-reset-reasons ASM-VOID-RESET-REASONS (owner 2026-12-02): who voided, kept on the attempt; no configurable value.

-- ---------------------------------------------------------------- (2) the reset that covers an attempt, and the full history
create or replace function public.asm_attempt_reset_info(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select (select jsonb_build_object('mode', r.mode, 'reason', r.reason, 'at', r.reset_at, 'afterAttemptNo', r.after_attempt_no,
            'by', (select btrim(coalesce(u.name, '')) from public.cms_users u where u.auth_user_id = r.reset_by limit 1))
          from public.asm_attempt_resets r where r.assignment_id = t.assignment_id and r.student_id = t.student_id and r.after_attempt_no >= t.attempt_no
          order by r.after_attempt_no limit 1)
  from public.asm_attempts t where t.id = p_attempt;
$$;
revoke all on function public.asm_attempt_reset_info(uuid) from public, anon, authenticated;

-- every attempt of the student on the assessment that was submitted or voided, oldest first: counted or not, and why not
create or replace function public.asm_attempt_full_history(p_student uuid, p_assessment uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'absoluteAttemptNo', t.attempt_no, 'attemptNo', public.asm_attempt_round_no(t.id), 'round', public.asm_attempt_round(t.id),
      'state', t.state, 'outcome', t.outcome, 'submittedAt', t.submitted_at, 'markedOn', t.marked_on,
      'markedBy', (select btrim(p.first_name || ' ' || p.last_name) from hr.staff_profiles p where p.auth_user_id = t.marked_by limit 1),
      'voidedAt', t.voided_at, 'voidReason', t.void_reason, 'voidedBy', (select btrim(coalesce(u.name, '')) from public.cms_users u where u.auth_user_id = t.voided_by limit 1),
      'reset', public.asm_attempt_reset_info(t.id),
      'counted', t.state <> 'void' and t.attempt_no > public.asm_round_start(t.assignment_id, t.student_id)) order by t.attempt_no), '[]'::jsonb)
  from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
  where t.student_id = p_student and a.assessment_id = p_assessment and (t.submitted_at is not null or t.state = 'void'); -- rule-policy: technical asm-void-reset-reasons ASM-VOID-RESET-REASONS (owner 2026-12-02): the full history is every submitted or voided attempt; no configurable value.
$$;
revoke all on function public.asm_attempt_full_history(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- (3) in-place patches (anchors checked: each must occur once)
create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n integer;
begin
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception '%: anchor found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- only an Admin / RTO Manager voids, always with a reason, recorded with who
select pg_temp.patch_once('public.asm_admin(text, jsonb)'::regprocedure,
  $a$update public.asm_attempts set state = 'void', voided_at = now(), void_reason = coalesce(public.asm_json_text(d, 'reason'), 'voided by administrator') where id = v_id and state <> 'void' returning * into v_att;$a$,
  $b$if char_length(btrim(coalesce(d->>'reason', ''))) < 3 then raise exception 'Give a reason for voiding (for example technical fault, re-enrolment, appeal upheld).' using errcode = '23514'; end if; -- ASM-VOID-RESET-REASONS
  update public.asm_attempts set state = 'void', voided_at = now(), void_reason = btrim(d->>'reason'), voided_by = auth.uid() where id = v_id and state <> 'void' returning * into v_att;$b$);
select pg_temp.patch_once('public.asm_trainer(text, jsonb)'::regprocedure,
  $a$if not public.asm_can_assess_attempt(v_id) then raise exception 'Only an assessor of this assignment or an administrator can void an attempt' using errcode = '42501'; end if;$a$,
  $b$if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager can void an attempt.' using errcode = '42501'; end if; -- ASM-VOID-RESET-REASONS
  if char_length(btrim(coalesce(d->>'reason', ''))) < 3 then raise exception 'Give a reason for voiding (for example technical fault, re-enrolment, appeal upheld).' using errcode = '23514'; end if;$b$);
select pg_temp.patch_once('public.asm_trainer(text, jsonb)'::regprocedure,
  $a$update public.asm_attempts set state = 'void', voided_at = now(), void_reason = coalesce(public.asm_json_text(d, 'reason'), 'voided by assessor') where id = v_id and state <> 'void' returning * into v_att;$a$,
  $b$update public.asm_attempts set state = 'void', voided_at = now(), void_reason = btrim(d->>'reason'), voided_by = auth.uid() where id = v_id and state <> 'void' returning * into v_att;$b$);

-- staff see the reasons on each attempt (the assessment's Students list and the attempt drawer); the student does not
select pg_temp.patch_once('public.asm_admin(text, jsonb)'::regprocedure,
  $a$'removed', public.asm_attempt_hidden(t.id), 'state', t.state,$a$,
  $b$'removed', public.asm_attempt_hidden(t.id), 'voidReason', t.void_reason, 'voidedAt', t.voided_at, 'reset', public.asm_attempt_reset_info(t.id), 'counted', t.state <> 'void' and t.attempt_no > public.asm_round_start(t.assignment_id, t.student_id), 'state', t.state,$b$);
select pg_temp.patch_once('public.asm_attempt_json(uuid, text)'::regprocedure,
  $a$'round', public.asm_attempt_round(t.id), 'state', t.state,$a$,
  $b$'round', public.asm_attempt_round(t.id), 'state', t.state, 'voidReason', case when p_role <> 'student' then t.void_reason end, 'voidedAt', case when p_role <> 'student' then t.voided_at end, 'reset', case when p_role <> 'student' then public.asm_attempt_reset_info(t.id) end,$b$);


commit;
