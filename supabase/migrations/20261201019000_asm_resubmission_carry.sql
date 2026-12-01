-- ASM-RESUBMISSION-CARRY (owner 2026-11-30): a resubmission (attempt 2, 3 of a round) carries forward what was Satisfactory and
-- locks it, for the student and the trainer; only what was Not Satisfactory (or never answered / marked) stays open.
--  * When an attempt opens from the previous attempt of the same round (asm_open_attempt, after a Not Yet Satisfactory return or an
--    assessor's reopen), asm_carry_forward copies each question marked Satisfactory there into the new attempt as a carried mark:
--    the same outcome, comment, criterion rows, marker and marking time, plus where it came from (carried_from_attempt_id) and
--    where it was first marked (origin_attempt_id / origin_round_no / origin_marked_by / origin_marked_at). Carried in turn from a
--    carried mark, the origin stays the first one, so Satisfactory in attempt 1 stays locked in attempts 2 and 3. A reset round
--    starts fresh: the previous round's attempts are never a source.
--  * asm_attempt_carry records each carry (source attempt and its number in the round, the questions carried, whether the
--    learner evaluation was carried locked, who / when / how: 'open' or 'backfill', and what was skipped and why).
--  * Locks, in the database: a carried mark cannot be changed or deleted (an unchanged save keeps the original marker and date);
--    the student's answers to a carried question and a carried learner evaluation cannot change (draft_save / submit, any writer);
--    the student's evidence files of a carried question cannot be added or removed; the trainer's checklist ticks of a carried
--    question cannot change. Signatures and declarations are per attempt and signed again (unchanged).
--  * asm_attempt_json gives each result its carried origin and the attempt its carry (questions, evaluation), for both screens.
--  * Existing open / in-marking resubmissions are carried by the separate, idempotent backfill (asm_carry_forward(id, 'backfill')
--    per attempt; it only inserts carried marks where none exists and never changes an answer or a mark).
-- Additive: new columns (null for every existing row), a new table, new functions and triggers; asm_open_attempt and
-- asm_attempt_json are extended. Down: drop the triggers asm_results_carry_lock, asm_attempts_carry_lock,
-- asm_evidence_carry_lock; re-run asm_open_attempt and asm_attempt_json from their previous migration; then (only once no
-- carried row is wanted) drop table asm_attempt_carry and the five asm_results columns.
begin;

alter table public.asm_results
 add column if not exists carried_from_attempt_id uuid,
 add column if not exists origin_attempt_id uuid,
 add column if not exists origin_round_no integer,
 add column if not exists origin_marked_by uuid,
 add column if not exists origin_marked_at timestamptz;
comment on column public.asm_results.carried_from_attempt_id is 'ASM-RESUBMISSION-CARRY: the previous attempt this Satisfactory mark was carried from (locked); null = marked in this attempt.';
comment on column public.asm_results.origin_attempt_id is 'ASM-RESUBMISSION-CARRY: the attempt where this carried mark was first given.';
comment on column public.asm_results.origin_round_no is 'ASM-RESUBMISSION-CARRY: that attempt''s number in its round ("Satisfactory in attempt N").';
comment on column public.asm_results.origin_marked_by is 'ASM-RESUBMISSION-CARRY: who first gave this carried mark.';
comment on column public.asm_results.origin_marked_at is 'ASM-RESUBMISSION-CARRY: when this carried mark was first given.';

create table if not exists public.asm_attempt_carry (
 attempt_id uuid primary key references public.asm_attempts(id) on delete cascade,
 tenant_id uuid references public.tenants(id) on delete restrict,
 source_attempt_id uuid not null,
 source_round_no integer not null,
 -- rule-policy: technical asm-resubmission-carry ASM-RESUBMISSION-CARRY (owner 2026-11-30): implements the approved resubmission rule (Satisfactory carried and locked, Not Satisfactory open, a reset round fresh); no configurable value.
 questions text[] not null default '{}',
 evaluation_locked boolean not null default false,
 -- rule-policy: technical asm-resubmission-carry ASM-RESUBMISSION-CARRY (owner 2026-11-30): what the carry left open and why; no configurable value.
 skipped jsonb not null default '[]'::jsonb,
 via text not null check (via in ('open', 'backfill')),
 carried_by uuid,
 carried_at timestamptz not null default now()
);
comment on table public.asm_attempt_carry is 'ASM-RESUBMISSION-CARRY: what an attempt carried forward (locked) from the previous attempt of its round. Read through asm_attempt_json; written only by asm_carry_forward.';
alter table public.asm_attempt_carry enable row level security;
revoke all on public.asm_attempt_carry from anon, authenticated;

-- a student field's value in a responses object (choices by group, the rest by field id), '' when empty
create or replace function public.asm_carry_value(p_resp jsonb, f jsonb) returns text
language sql immutable set search_path = '' as $$
 select case when f->>'kind' in ('yes_no', 'rating') and coalesce(f->>'group', '') <> ''
  then coalesce(p_resp->'pdfChoice'->>(f->>'group'), '') else coalesce(p_resp->'pdf'->>(f->>'id'), '') end;
$$;

-- the student fields a carry locks: the fields of the carried questions, and the learner evaluation (student fields of no question) when carried
create or replace function public.asm_carry_locked_fields(p_t jsonb, p_questions text[], p_evaluation boolean) returns setof jsonb
language sql immutable set search_path = '' as $$
 select f from jsonb_array_elements(coalesce(p_t->'fields', '[]'::jsonb)) f
 where f->>'role' = 'student' and f->>'kind' not in ('signature', 'date')
   and ((coalesce(f->>'questionKey', '') <> '' and f->>'questionKey' = any(p_questions)) or (coalesce(f->>'questionKey', '') = '' and p_evaluation));
$$;

-- the previous attempt of the same round, decided (returned / final): the carry's source; null in a round's first attempt
create or replace function public.asm_carry_source(p_attempt uuid) returns uuid
language sql stable security definer set search_path = '' as $$
 select s.id from public.asm_attempts t join public.asm_attempts s on s.assignment_id = t.assignment_id and s.student_id = t.student_id
 where t.id = p_attempt and s.attempt_no < t.attempt_no and s.attempt_no > public.asm_round_base(t.assignment_id, t.student_id, t.attempt_no)
   and s.state in ('returned', 'final')
 order by s.attempt_no desc limit 1;
$$;

-- carries the previous attempt's Satisfactory questions (and a completed learner evaluation) into this attempt, locked. Idempotent:
-- an attempt carried once is never carried again; a question already marked in this attempt keeps its mark (skipped, reason 'marked');
-- in a draft, a question whose answer changed since the source keeps its new answer and stays open (skipped, reason 'changed').
-- rule-policy: technical asm-resubmission-carry ASM-RESUBMISSION-CARRY (owner 2026-11-30): implements the approved resubmission rule (Satisfactory carried and locked, Not Satisfactory open, a reset round fresh); no configurable value.
create or replace function public.asm_carry_forward(p_attempt uuid, p_via text default 'open') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.asm_attempts; s public.asm_attempts; v_tpl jsonb; v_round integer; v_qs text[] := '{}'; v_skip jsonb := '[]'::jsonb;
 q text; v_eval boolean := false; n integer := 0;
begin
 if p_via not in ('open', 'backfill') then raise exception 'via must be open or backfill' using errcode = '22023'; end if;
 select * into t from public.asm_attempts where id = p_attempt;
 if t.id is null or t.state = 'void' then return null; end if;
 if exists (select 1 from public.asm_attempt_carry c where c.attempt_id = t.id) then return jsonb_build_object('attemptId', t.id, 'already', true); end if;
 select * into s from public.asm_attempts where id = public.asm_carry_source(t.id);
 if s.id is null then return null; end if;
 select template into v_tpl from public.asm_versions where id = t.version_id;
 if v_tpl is null then return null; end if;
 v_round := public.asm_attempt_round_no(s.id);
 for q in select r.question_id from public.asm_results r
   where r.attempt_id = s.id and r.criterion_id is null and r.outcome = 'S'
     and exists (select 1 from jsonb_array_elements(coalesce(v_tpl->'questions', '[]'::jsonb)) x where x->>'key' = r.question_id)
   order by r.question_id loop
  if exists (select 1 from public.asm_results r where r.attempt_id = t.id and r.question_id = q) then
   v_skip := v_skip || jsonb_build_object('questionId', q, 'reason', 'marked'); continue;
  end if;
  if t.state = 'draft' and exists (select 1 from public.asm_carry_locked_fields(v_tpl, array[q], false) f
     where public.asm_carry_value(t.responses, f) is distinct from public.asm_carry_value(s.responses, f)) then
   v_skip := v_skip || jsonb_build_object('questionId', q, 'reason', 'changed'); continue;
  end if;
  v_qs := v_qs || q;
 end loop;
 -- the learner evaluation: locked when the source has any of it filled in (and, in a draft, it is still the same)
 v_eval := exists (select 1 from public.asm_carry_locked_fields(v_tpl, '{}', true) f where public.asm_carry_value(s.responses, f) <> '');
 if v_eval and t.state = 'draft' and exists (select 1 from public.asm_carry_locked_fields(v_tpl, '{}', true) f
     where public.asm_carry_value(t.responses, f) is distinct from public.asm_carry_value(s.responses, f)) then
  v_eval := false; v_skip := v_skip || jsonb_build_object('part', 'evaluation', 'reason', 'changed');
 end if;
 perform set_config('asm.carrying', 'true', true);
 insert into public.asm_results(attempt_id, question_id, criterion_id, suggested_outcome, suggested_detail, outcome, score, rubric_level_id, feedback, marked_by, marked_at,
   carried_from_attempt_id, origin_attempt_id, origin_round_no, origin_marked_by, origin_marked_at)
 select t.id, r.question_id, r.criterion_id, r.suggested_outcome, r.suggested_detail, r.outcome, r.score, r.rubric_level_id, r.feedback, r.marked_by, r.marked_at,
   s.id, coalesce(r.origin_attempt_id, s.id), coalesce(r.origin_round_no, v_round), coalesce(r.origin_marked_by, r.marked_by), coalesce(r.origin_marked_at, r.marked_at)
 from public.asm_results r where r.attempt_id = s.id and r.question_id = any(v_qs)
 on conflict (attempt_id, question_id, coalesce(criterion_id, '')) do nothing;
 get diagnostics n = row_count;
 insert into public.asm_attempt_carry(attempt_id, tenant_id, source_attempt_id, source_round_no, questions, evaluation_locked, skipped, via, carried_by)
 values (t.id, t.tenant_id, s.id, v_round, v_qs, v_eval, v_skip, p_via, auth.uid());
 perform set_config('asm.carrying', '', true);
 return jsonb_build_object('attemptId', t.id, 'sourceAttemptId', s.id, 'sourceAttemptNo', v_round, 'questions', to_jsonb(v_qs), 'rows', n, 'evaluationLocked', v_eval, 'skipped', v_skip);
end $$;
revoke all on function public.asm_carry_forward(uuid, text) from public, anon, authenticated;

-- what an attempt carried, for the screens: the source, each carried question with its first marker / date / comment, the evaluation
create or replace function public.asm_attempt_carry_json(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('sourceAttemptId', c.source_attempt_id, 'sourceAttemptNo', c.source_round_no, 'evaluationLocked', c.evaluation_locked, 'carriedAt', c.carried_at, 'via', c.via,
  'questions', coalesce((select jsonb_agg(jsonb_build_object('questionId', r.question_id, 'attemptNo', r.origin_round_no, 'markedBy', public.asm_person_name(r.origin_marked_by),
     'markedAt', r.origin_marked_at, 'feedback', r.feedback) order by r.question_id)
   from public.asm_results r where r.attempt_id = c.attempt_id and r.criterion_id is null and r.carried_from_attempt_id is not null), '[]'::jsonb))
 from public.asm_attempt_carry c where c.attempt_id = p_attempt;
$$;

-- a carried mark is locked: no change, no delete (except the test-student hard delete / unlock paths); an unchanged save keeps it as it was
create or replace function public.asm_results_carry_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if tg_op = 'INSERT' then
  if new.carried_from_attempt_id is not null and current_setting('asm.carrying', true) is distinct from 'true' then
   raise exception 'Carried marks are written only when a resubmission opens' using errcode = '42501';
  end if;
  return new;
 end if;
 if tg_op = 'DELETE' then
  if old.carried_from_attempt_id is not null and not public.asm_reset_deleting(old.attempt_id) and current_setting('asm.unlock_results', true) is distinct from 'true' then
   raise exception 'Question % was Satisfactory in attempt % and its mark is locked', old.question_id, old.origin_round_no using errcode = '42501';
  end if;
  return old;
 end if;
 if old.carried_from_attempt_id is not null then
  if new.outcome is distinct from old.outcome or new.feedback is distinct from old.feedback or new.score is distinct from old.score
     or new.rubric_level_id is distinct from old.rubric_level_id or new.carried_from_attempt_id is distinct from old.carried_from_attempt_id then
   raise exception 'Question % was Satisfactory in attempt % and its mark is locked', old.question_id, old.origin_round_no using errcode = '42501';
  end if;
  return old;
 end if;
 if new.carried_from_attempt_id is not null and current_setting('asm.carrying', true) is distinct from 'true' then
  raise exception 'Carried marks are written only when a resubmission opens' using errcode = '42501';
 end if;
 return new;
end $$;
drop trigger if exists asm_results_carry_lock on public.asm_results;
create trigger asm_results_carry_lock before insert or update or delete on public.asm_results for each row execute function public.asm_results_carry_lock();

-- the student's carried answers / evaluation and the trainer's checklist ticks of a carried question cannot change
create or replace function public.asm_attempts_carry_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.asm_attempt_carry; v_tpl jsonb; f jsonb;
begin
 if new.responses is not distinct from old.responses and new.assessor_responses is not distinct from old.assessor_responses then return new; end if;
 select * into c from public.asm_attempt_carry where attempt_id = new.id;
 if c.attempt_id is null then return new; end if;
 select template into v_tpl from public.asm_versions where id = new.version_id;
 if new.responses is distinct from old.responses then
  for f in select * from public.asm_carry_locked_fields(v_tpl, c.questions, c.evaluation_locked) loop
   if public.asm_carry_value(new.responses, f) is distinct from public.asm_carry_value(old.responses, f) then
    if coalesce(f->>'questionKey', '') <> '' then
     raise exception 'Question % was Satisfactory in attempt % and is locked: its answer cannot change.', f->>'questionKey',
       coalesce((select r.origin_round_no from public.asm_results r where r.attempt_id = new.id and r.question_id = f->>'questionKey' and r.criterion_id is null), c.source_round_no) using errcode = '42501';
    end if;
    raise exception 'The learner evaluation was completed in attempt % and is locked.', c.source_round_no using errcode = '42501';
   end if;
  end loop;
 end if;
 if new.assessor_responses is distinct from old.assessor_responses then
  for f in select x from jsonb_array_elements(coalesce(v_tpl->'fields', '[]'::jsonb)) x
    where x->>'role' = 'trainer' and coalesce(x->>'group', '') <> '' and x->>'questionKey' = any(c.questions) loop
   if coalesce(new.assessor_responses->'pdfChoice'->>(f->>'group'), '') is distinct from coalesce(old.assessor_responses->'pdfChoice'->>(f->>'group'), '') then
    raise exception 'Question % was Satisfactory in attempt % and its checklist rows are locked.', f->>'questionKey', c.source_round_no using errcode = '42501';
   end if;
  end loop;
 end if;
 return new;
end $$;
drop trigger if exists asm_attempts_carry_lock on public.asm_attempts;
create trigger asm_attempts_carry_lock before update of responses, assessor_responses on public.asm_attempts for each row execute function public.asm_attempts_carry_lock();

-- the student's evidence files of a carried question stay as they were
create or replace function public.asm_evidence_carry_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_attempt uuid; v_question text; v_assessor boolean;
begin
 if tg_op = 'DELETE' then v_attempt := old.attempt_id; v_question := old.question_id; v_assessor := old.by_assessor;
 else v_attempt := new.attempt_id; v_question := new.question_id; v_assessor := new.by_assessor; end if;
 if not coalesce(v_assessor, false) and not public.asm_reset_deleting(v_attempt)
    and exists (select 1 from public.asm_attempt_carry c where c.attempt_id = v_attempt and v_question = any(c.questions)) then
  raise exception 'Question % was Satisfactory in an earlier attempt and is locked: its files cannot change.', v_question using errcode = '42501';
 end if;
 if tg_op = 'DELETE' then return old; end if;
 return new;
end $$;
drop trigger if exists asm_evidence_carry_lock on public.asm_evidence_files;
create trigger asm_evidence_carry_lock before insert or update or delete on public.asm_evidence_files for each row execute function public.asm_evidence_carry_lock();

-- a resubmission opened from the previous attempt of its round carries forward (a reset round's first attempt has no source)
create or replace function public.asm_open_attempt(p_assignment uuid, p_student uuid, p_attempt_no integer, p_due timestamp with time zone, p_copy_from uuid default null::uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare a public.asm_assignments; v_id uuid; prev public.asm_attempts;
begin
 select * into a from public.asm_assignments where id = p_assignment;
 if p_copy_from is not null then select * into prev from public.asm_attempts where id = p_copy_from; end if;
 insert into public.asm_attempts(assignment_id, version_id, student_id, attempt_no, due_at, responses)
 values (a.id, a.version_id, p_student, p_attempt_no, p_due, coalesce(prev.responses, '{}'::jsonb)) returning id into v_id;
 if prev.id is not null then
  insert into public.asm_evidence_files(attempt_id, question_id, group_index, by_assessor, object_path, file_name, mime, bytes, sha256, uploaded_by)
  select v_id, question_id, group_index, by_assessor, object_path, file_name, mime, bytes, sha256, uploaded_by from public.asm_evidence_files where attempt_id = prev.id and not by_assessor;
  -- ASM-RESUBMISSION-CARRY: Satisfactory questions (and a completed learner evaluation) of the previous attempt of the round, locked
  perform public.asm_carry_forward(v_id, 'open');
 end if;
 return v_id;
end $function$;

revoke all on function public.asm_carry_value(jsonb, jsonb), public.asm_carry_locked_fields(jsonb, text[], boolean), public.asm_carry_source(uuid),
  public.asm_attempt_carry_json(uuid), public.asm_results_carry_lock(), public.asm_attempts_carry_lock(), public.asm_evidence_carry_lock() from public, anon, authenticated;

-- the screens: each result's carried origin, and the attempt's carry
do $mig$
declare d text := pg_get_functiondef('public.asm_attempt_json(uuid,text)'::regprocedure);
 a1 text := '''feedback'', r.feedback, ''markedAt'', r.marked_at) order by r.question_id, r.criterion_id)';
 a2 text := '''markedOn'', t.marked_on, ''rowVersion'', t.row_version,';
 n integer;
begin
 if position('asm_attempt_carry_json' in d) > 0 then return; end if; -- already extended
 n := (length(d) - length(replace(d, a1, ''))) / length(a1);
 if n <> 1 then raise exception 'ASM-RESUBMISSION-CARRY anchor 1 found % times, expected 1', n; end if;
 n := (length(d) - length(replace(d, a2, ''))) / length(a2);
 if n <> 1 then raise exception 'ASM-RESUBMISSION-CARRY anchor 2 found % times, expected 1', n; end if;
 d := replace(d, a1, '''feedback'', r.feedback, ''markedAt'', r.marked_at, ''carried'', case when r.carried_from_attempt_id is null then null else jsonb_build_object(''fromAttemptId'', r.carried_from_attempt_id, ''attemptNo'', r.origin_round_no, ''markedBy'', public.asm_person_name(r.origin_marked_by), ''markedAt'', r.origin_marked_at) end) order by r.question_id, r.criterion_id)');
 d := replace(d, a2, a2 || ' ''carry'', public.asm_attempt_carry_json(t.id),');
 execute d;
end $mig$;

commit;
