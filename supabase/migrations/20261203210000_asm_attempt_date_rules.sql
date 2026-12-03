-- ASM-ATTEMPT-DATE-RULES (owner, 2026-12-03): the attempt dates printed on the workbook.
-- (1) Attempt 1 (the first counted attempt of a round): the student does not pick a date. Its attempt date is the student's unit end date
--     (asm_due_for: the end date of the unit in their Qualification, or the end date an Admin set / extended for them), or the submission
--     day when they submit before it (owner decision 2026-12-03: "earlier of the two dates"), never before the previous marking date
--     (a round after a Reset). The real submission time stays in submitted_at, the declaration and the audit log; it is never overwritten.
-- (2) The trainer's marking date: on or after the attempt date, not after today, fixed once released (unchanged, asm_attempts_dates).
-- (3) Attempts 2 and 3: the student picks the attempt date at submission: on or after the previous attempt's marking date, not after the
--     submission day. The signature prints that date.
-- (4) Office use edits dates again (replaces ASM-OFFICE-IN-PERSON (3) "office use changes no dates"): every attempt's attempt and marking
--     date, each changed attempt with its own reason, logged old -> new (asm_office_use_changes + audit), the same order rules, the
--     office-use date on or after the final marking date after the edits. A later correction of a done result (asm_attempt_dates_correct)
--     makes the stored office-use copy out of date: asm_office_use_pdf answers copyDue until a new copy (next revision) is stored; the old
--     copies stay.
-- (5) Server-enforced: asm_attempts_dates sets / checks attempt_on at submission and refuses any other change of it outside office use /
--     corrections; asm_attempt_date_order keeps the chain order at commit.
begin;

-- the position of an attempt among the counted (not void) attempts of its round: 1, 2, 3
create or replace function public.asm_attempt_counted_no(p_assignment uuid, p_student uuid, p_attempt_no integer) returns integer
language sql stable security definer set search_path = public as $$
 select count(*)::integer from public.asm_attempts t
  where t.assignment_id = p_assignment and t.student_id = p_student and t.state <> 'void' -- rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): voided attempts do not count; no configurable value.
    and t.attempt_no > public.asm_round_base(p_assignment, p_student, p_attempt_no) and t.attempt_no <= p_attempt_no;
$$;
revoke all on function public.asm_attempt_counted_no(uuid, uuid, integer) from public, anon, authenticated;

-- the marking date of the latest earlier (not void) attempt: the earliest date the next attempt may carry
create or replace function public.asm_attempt_prev_marked(p_assignment uuid, p_student uuid, p_attempt_no integer) returns date
language sql stable security definer set search_path = public as $$
 select coalesce(p.marked_on, (p.returned_at at time zone public.institution_tz())::date) from public.asm_attempts p
  where p.assignment_id = p_assignment and p.student_id = p_student and p.attempt_no < p_attempt_no and p.state <> 'void' -- rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): the previous counted attempt; no configurable value.
    and (p.marked_on is not null or p.returned_at is not null)
  order by p.attempt_no desc limit 1;
$$;
revoke all on function public.asm_attempt_prev_marked(uuid, uuid, integer) from public, anon, authenticated;

-- what the student's submit page shows / asks: attempt 1 = the date it will carry; attempt 2+ = the range the student picks from
create or replace function public.asm_attempt_date_rule(p_attempt uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.asm_attempts; v_tz text := public.institution_tz(); v_today date; v_no integer; v_prev date; v_due date;
begin
  select * into t from public.asm_attempts where id = p_attempt;
  if t.id is null then return null; end if;
  if t.submitted_at is not null then return jsonb_build_object('kind', 'set', 'date', public.asm_attempt_day(t.attempt_on, t.submitted_at)); end if;
  v_today := (now() at time zone v_tz)::date;
  v_no := public.asm_attempt_counted_no(t.assignment_id, t.student_id, t.attempt_no);
  v_prev := public.asm_attempt_prev_marked(t.assignment_id, t.student_id, t.attempt_no);
  if v_no <= 1 then
    v_due := (coalesce(public.asm_due_for(t.assignment_id, t.student_id), t.due_at) at time zone v_tz)::date;
    return jsonb_build_object('kind', 'unit_end', 'attemptNo', 1, 'unitEnd', v_due, 'previousMarkedOn', v_prev,
      'date', greatest(least(coalesce(v_due, v_today), v_today), v_prev));
  end if;
  return jsonb_build_object('kind', 'student', 'attemptNo', v_no, 'min', v_prev, 'max', v_today, 'previousMarkedOn', v_prev);
end $$;
revoke all on function public.asm_attempt_date_rule(uuid) from public, anon;
grant execute on function public.asm_attempt_date_rule(uuid) to authenticated;

-- (1) (3) (5): the dates trigger, with the attempt date set / checked at submission
create or replace function public.asm_attempts_dates() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_tz text := public.institution_tz(); v_a public.asm_assignments; v_end timestamptz; v_prev date; v_day date; v_mark date; v_sub date; v_no integer; v_due date;
begin
 -- the attempt date is set at submission (below); afterwards only office use / an Admin's correction (asm.office_use) changes it
 if new.attempt_on is distinct from old.attempt_on and not (new.submitted_at is not null and old.submitted_at is null)
    and coalesce(current_setting('asm.office_use', true), '') <> 'on' then
  raise exception 'The attempt date is set when the attempt is submitted; an Admin corrects it at office use, with a reason' using errcode = '42501';
 end if;
 -- 3. the result date: the release day when the trainer chose none; fixed once the result is released
 if new.state in ('returned', 'final') and old.state in ('submitted', 'marking') and new.marked_on is null then
  new.marked_on := (now() at time zone v_tz)::date;
 end if;
 if new.marked_on is distinct from old.marked_on then
  if old.state in ('returned', 'final') and new.state <> 'void' and coalesce(current_setting('asm.office_use', true), '') <> 'on' then
   raise exception 'A released result keeps its marking date' using errcode = '42501';
  end if;
  if new.marked_on is not null then
   if new.submitted_at is null then raise exception 'The marking date is set once the attempt is submitted' using errcode = '23514'; end if;
   v_day := public.asm_attempt_day(new.attempt_on, new.submitted_at);
   if new.marked_on < v_day then
    raise exception 'The marking date cannot be before the student''s attempt date (%)', to_char(v_day, 'DD/MM/YYYY') using errcode = '23514';
   end if;
   if new.marked_on > (now() at time zone v_tz)::date then
    raise exception 'The marking date cannot be after today' using errcode = '23514';
   end if;
  end if;
 end if;
 -- 1 and 4: the submission
 if new.submitted_at is not null and new.submitted_at is distinct from old.submitted_at then
  select * into v_a from public.asm_assignments where id = new.assignment_id;
  if public.asm_available_for(new.assignment_id, new.student_id) is not null and new.submitted_at < public.asm_available_for(new.assignment_id, new.student_id) then
   raise exception 'This assessment opens on %', to_char(public.asm_available_for(new.assignment_id, new.student_id) at time zone v_tz, 'DD/MM/YYYY HH24:MI') using errcode = '23514';
  end if;
  v_end := coalesce(new.due_at, public.asm_due_for(new.assignment_id, new.student_id));
  v_end := greatest(v_end, public.asm_late_until_for(new.assignment_id, new.student_id));
  if v_end is not null and new.submitted_at > v_end then
   raise exception 'The submission window closed on %', to_char(v_end at time zone v_tz, 'DD/MM/YYYY HH24:MI') using errcode = '23514';
  end if;
  v_sub := (new.submitted_at at time zone v_tz)::date;
  v_prev := public.asm_attempt_prev_marked(new.assignment_id, new.student_id, new.attempt_no);
  if new.attempt_no > 1 and v_prev is not null and v_sub < v_prev then
   raise exception 'A resubmission is made on or after the day the previous attempt was marked (%)', to_char(v_prev, 'DD/MM/YYYY') using errcode = '23514';
  end if;
  -- ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): the attempt date
  if old.submitted_at is null then
   v_no := public.asm_attempt_counted_no(new.assignment_id, new.student_id, new.attempt_no);
   if v_no <= 1 then
    -- attempt 1: the unit end date (after any extension), or the submission day when earlier; never before the previous marking
    v_due := (coalesce(public.asm_due_for(new.assignment_id, new.student_id), new.due_at) at time zone v_tz)::date;
    new.attempt_on := greatest(least(coalesce(v_due, v_sub), v_sub), v_prev); -- greatest ignores a null v_prev
   else
    -- attempts 2 and 3: the student's date, on or after the previous marking date, not after the submission day
    if new.attempt_on is null then raise exception 'Pick your attempt date' using errcode = '23514'; end if;
    if v_prev is not null and new.attempt_on < v_prev then
     raise exception 'The attempt date cannot be before the previous attempt''s marking date (%)', to_char(v_prev, 'DD/MM/YYYY') using errcode = '23514';
    end if;
    if new.attempt_on > v_sub then
     raise exception 'The attempt date cannot be after the day you submit (%)', to_char(v_sub, 'DD/MM/YYYY') using errcode = '23514';
    end if;
   end if;
  end if;
 end if;
 -- 5. the acknowledgement
 if new.acknowledged_at is not null and new.acknowledged_at is distinct from old.acknowledged_at then
  v_mark := coalesce(new.marked_on, (new.returned_at at time zone v_tz)::date);
  if v_mark is not null and (new.acknowledged_at at time zone v_tz)::date < v_mark then
   raise exception 'The acknowledgement cannot be dated before the marking date (%)', to_char(v_mark, 'DD/MM/YYYY') using errcode = '23514';
  end if;
 end if;
 return new;
end $$;

-- in-place patches of asm_student (each anchor exactly once; skipped when already applied)
create function pg_temp.patch_once(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $f$
declare d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n'); n integer;
begin
  if position(p_to in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> 1 then raise exception 'ASM-ATTEMPT-DATE-RULES anchor in %: found % times: %', p_fn, n, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- the submit page learns the attempt date rule
select pg_temp.patch_once('public.asm_student(text,jsonb)'::regprocedure,
  $a$'resets', public.asm_resets_json(v_id, v_student, false));$a$,
  $b$'resets', public.asm_resets_json(v_id, v_student, false), 'attemptDate', public.asm_attempt_date_rule(v_att.id)); -- ASM-ATTEMPT-DATE-RULES$b$);
-- attempts 2 and 3 need the student's date (the trigger checks it; attempt 1 ignores it)
select pg_temp.patch_once('public.asm_student(text,jsonb)'::regprocedure,
  $a$v_hash := encode(sha256(convert_to(v_att.responses::text, 'UTF8')), 'hex');$a$,
  $b$if public.asm_attempt_counted_no(v_att.assignment_id, v_att.student_id, v_att.attempt_no) > 1 and public.asm_json_date(d, 'attemptOn') is null then -- ASM-ATTEMPT-DATE-RULES
   return jsonb_build_object('ok', false, 'errors', jsonb_build_array(jsonb_build_object('code', 'attempt_date', 'message', 'Pick your attempt date.')));
  end if;
  v_hash := encode(sha256(convert_to(v_att.responses::text, 'UTF8')), 'hex');$b$);
select pg_temp.patch_once('public.asm_student(text,jsonb)'::regprocedure,
  $a$update public.asm_attempts set state = 'submitted', submitted_at = v_now,$a$,
  $b$update public.asm_attempts set state = 'submitted', submitted_at = v_now, attempt_on = public.asm_json_date(d, 'attemptOn'),$b$);
select pg_temp.patch_once('public.asm_student(text,jsonb)'::regprocedure,
  $a$return jsonb_build_object('ok', true, 'receiptNo', v_receipt, 'submittedAt', v_now, 'responsesSha256', v_hash);$a$,
  $b$return jsonb_build_object('ok', true, 'receiptNo', v_receipt, 'submittedAt', v_now, 'responsesSha256', v_hash, 'attemptOn', (select attempt_on from public.asm_attempts where id = v_id));$b$);

-- (4) office use edits the dates again: each changed attempt with its reason; the office-use date checked after the edits
create or replace function public.asm_office_use_confirm(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u public.asm_office_use; x jsonb; v_initials text := upper(btrim(coalesce(p_data->>'initials', ''))); v_sig text := coalesce(p_data->>'signature', '');
  v_date date := public.asm_json_date(p_data, 'officeDate'); v_name text; n integer := 0; v_code text; v_title text; v_att public.asm_attempts;
  v_reason text; v_final date; v_new_on date; v_new_mark date;
begin
  if not public.asm_is_admin() then raise exception 'Only an Admin or an RTO Manager completes office use.' using errcode = '42501'; end if;
  select * into u from public.asm_office_use where id = public.asm_json_uuid(p_data, 'officeUseId') and public.tenant_scope(tenant_id) for update;
  if u.id is null then raise exception 'Office use not found' using errcode = 'P0002'; end if;
  if u.status <> 'awaiting' then raise exception 'Office use is already done for this result, or a later result replaced it.' using errcode = '22023'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): office use is done once; no configurable value.
  if v_initials !~ '^[A-Z]{1,5}$' then raise exception 'Enter your initials (1 to 5 letters).' using errcode = '23514'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): initials are 1 to 5 letters; no configurable value.
  if v_sig !~ '^data:image/png;base64,' or length(v_sig) < 200 then raise exception 'Sign in the signature box.' using errcode = '23514'; end if; -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): a drawn or saved signature is required; no configurable value.
  if v_date is null then raise exception 'Enter the office-use date.' using errcode = '23514'; end if;
  -- ASM-OFFICE-IN-PERSON (owner 2026-12-02)
  if coalesce(p_data->>'inPersonConfirmed', '') <> 'true' then raise exception 'Confirm that the student was shown their result and advised of their appeal rights in person.' using errcode = '23514'; end if; -- rule-policy: technical asm-office-in-person ASM-OFFICE-IN-PERSON (owner 2026-12-02): the in-person confirmation is required; no configurable value.
  if v_date > (now() at time zone public.institution_tz())::date then raise exception 'The office-use date cannot be after today.' using errcode = '23514'; end if;
  select name into v_name from public.cms_users where auth_user_id = auth.uid() limit 1;
  -- ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): every attempt's dates can be edited here; each changed attempt needs its reason
  for x in select * from jsonb_array_elements(coalesce(p_data->'dates', '[]'::jsonb)) loop
    select t.* into v_att from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
     where t.id = public.asm_json_uuid(x, 'attemptId') and t.student_id = u.student_id and a.assessment_id = u.assessment_id;
    if v_att.id is null then raise exception 'That attempt does not belong to this result.' using errcode = '22023'; end if;
    v_new_on := public.asm_json_date(x, 'attemptOn'); v_new_mark := public.asm_json_date(x, 'markedOn');
    if (v_new_on is not null and v_new_on is distinct from public.asm_attempt_day(v_att.attempt_on, v_att.submitted_at))
       or (v_new_mark is not null and v_new_mark is distinct from v_att.marked_on) then
      v_reason := btrim(coalesce(x->>'reason', ''));
      if char_length(v_reason) < 3 then raise exception 'Say why attempt %''s dates change.', v_att.attempt_no using errcode = '23514'; end if; -- rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): every date edit needs a reason; no configurable value.
      n := n + public.asm_office_set_dates(v_att.id, v_new_on, v_new_mark, 'office_use', v_reason, u.id);
    end if;
  end loop;
  -- ASM-OFFICE-IN-PERSON: the office-use date is on or after the final marking date (after the edits above)
  select max(t.marked_on) into v_final from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids) where o.id = u.outcome_id;
  if v_date < v_final then
    raise exception 'The office-use date cannot be before the final marking date (%).', to_char(v_final, 'DD/MM/YYYY') using errcode = '23514'; end if;
  -- UNIT-COMPLETION-EXCEPTIONS: the unit row / start date / location when missing, and the exception (deferred, suspended, dates added)
  perform public.unit_completion_prepare(u.id, p_data->'activity', p_data->>'note', v_name);
  update public.asm_office_use set status = 'done', done_at = now(), done_by = auth.uid(), done_name = coalesce(v_name, 'Administrator'), initials = v_initials, -- rule-policy: technical asm-office-use ASM-OFFICE-USE / VIEW-AS-GUARD (owner 2026-12-01): office use and the Switch view guard; no configurable value.
    signature_png = v_sig, office_date = v_date, note = nullif(btrim(coalesce(p_data->>'note', '')), ''),
    in_person_confirmed = true, in_person_confirmed_by = auth.uid(), in_person_confirmed_at = now(),
    in_person_statement = 'I confirm the student was shown their result and advised of their appeal rights in person.' where id = u.id;
  v_code := public.asm_outcome_apply(u.outcome_id, true);
  update public.unit_completion_exceptions set avetmiss_result = v_code where office_use_id = u.id;
  perform public.asm_log('admin', 'office_use_confirm', 'office_use', u.id::text,
    jsonb_build_object('studentId', u.student_id, 'unitId', u.unit_id, 'initials', v_initials, 'officeDate', v_date, 'datesChanged', n, 'avetmiss', v_code,
      'dates', coalesce((select jsonb_agg(jsonb_build_object('attemptId', c.attempt_id, 'field', c.field, 'old', c.old_value, 'new', c.new_value, 'reason', c.reason) order by c.id)
                         from public.asm_office_use_changes c where c.office_use_id = u.id and c.kind = 'office_use'), '[]'::jsonb), -- rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): the audit carries each date edit old -> new; no configurable value.
      'inPersonConfirmed', true, 'inPersonStatement', 'I confirm the student was shown their result and advised of their appeal rights in person.'), u.tenant_id);
  select title into v_title from public.asm_assessments where id = u.assessment_id;
  perform public.asm_result_notice((select t.id from public.asm_unit_outcomes o join public.asm_attempts t on t.id = any(o.evidence_attempt_ids) where o.id = u.outcome_id and t.state = 'final' order by t.attempt_no desc limit 1), 'admin'); -- ASM-RESULT-NOTICE -- rule-policy: technical asm-result-notice ASM-RESULT-NOTICE (owner 2026-12-02): the final attempt gets the result notice; no configurable value.
  return jsonb_build_object('ok', true, 'avetmiss', v_code, 'datesChanged', n);
end $$;
revoke all on function public.asm_office_use_confirm(jsonb) from public, anon;
grant execute on function public.asm_office_use_confirm(jsonb) to authenticated;

-- (4) a correction after the office-use copy was stored: the copy is due again until the next revision is stored
create or replace function public.asm_office_copy_due(p_student uuid, p_assessment uuid, p_final_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
 select (select jsonb_build_object('reason', c.reason, 'at', c.changed_at, 'by', c.changed_name)
           from public.asm_office_use_changes c join public.asm_attempts t on t.id = c.attempt_id join public.asm_assignments a on a.id = t.assignment_id
          where t.student_id = p_student and a.assessment_id = p_assessment and c.kind = 'correction' -- rule-policy: technical asm-attempt-date-rules ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): a later correction makes a new official copy due; no configurable value.
            and c.changed_at > (select max(o.created_at) from public.asm_attempt_outputs_all o where o.attempt_id = p_final_attempt and o.kind = 'office_use')
          order by c.changed_at desc limit 1);
$$;
revoke all on function public.asm_office_copy_due(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.asm_office_use_pdf(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
 select jsonb_build_object('initials', u.initials, 'doneName', u.done_name, 'officeDate', u.office_date, 'doneAt', u.done_at, 'signaturePng', u.signature_png, 'outcome', u.outcome,
          'attempts', public.asm_office_use_attempts(u.student_id, u.assessment_id),
          'copyDue', public.asm_office_copy_due(u.student_id, u.assessment_id, p_attempt)) -- ASM-ATTEMPT-DATE-RULES: dates corrected after the stored copy
   from public.asm_attempts t join public.asm_assignments a on a.id = t.assignment_id
   join public.asm_office_use u on u.student_id = t.student_id and u.assessment_id = a.assessment_id and u.status = 'done' -- rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): only a done office use is printed; no configurable value.
  where t.id = p_attempt order by u.done_at desc limit 1;
$$;

comment on column public.asm_attempts.attempt_on is 'ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): the official attempt date, set at submission (attempt 1: the unit end date, or the submission day when earlier; attempts 2 and 3: the student''s date, on or after the previous marking date); changed only at office use / by an Admin''s correction with a reason. Empty on attempts submitted before 2026-12-03 = the submission day.';

commit;
