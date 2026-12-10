-- PRACTICE-QUESTION-BANK (owner, 2026-12-04: "In side my learning try to store questions with units and answers too so this questions can
-- be used again and again and ai is called only when db doesn't have questions but don't call ai always"):
--  * lms_practice_bank: every practice question the AI writes is kept once per unit (with its answer, explanation, topic, difficulty, the
--    assessment it practises for, and the learning material version it came from), shared by all students of the unit.
--  * a question saved for a student (lms_practice_questions) is filed into the bank by trigger lms_practice_bank_file (bank_id links them);
--    the questions already saved are filed once here.
--  * lms_practice_draw: before asking the AI, student_practice gives the student up to 6 bank questions they have not had yet (same unit,
--    difficulty, assessment and topic, learning material still current). The AI is called only when no such question is left; a bank draw
--    is not an AI request and does not count towards the daily limit (lms_practice_requests.from_bank).
-- Students never read the bank (it holds the answers); they get their own copy, as before. Nothing reportable changes.
-- rule-policy: technical practice-question-bank 2026-12-04 owner (PRACTICE-QUESTION-BANK): practice questions reused from the bank before any AI call; no configurable value.

begin;

create table public.lms_practice_bank (
 id uuid primary key default gen_random_uuid(),
 unit_id text not null references public.cms_course_units(id) on delete cascade,
 assessment_id uuid references public.asm_assessments(id) on delete cascade,
 -- rule-policy: technical practice-question-bank 2026-12-04 owner (PRACTICE-QUESTION-BANK): practice questions reused from the bank before any AI call; no configurable value.
 difficulty text not null check (difficulty in ('easy', 'medium', 'advanced')),
 topic text not null,
 prompt text not null,
 prompt_key text not null,
 choices jsonb not null,
 correct smallint not null,
 explanation text not null,
 evidence text not null,
 source_key text not null,
 source_version text not null,
 created_at timestamptz not null default now(),
 retired_at timestamptz
);
comment on table public.lms_practice_bank is 'PRACTICE-QUESTION-BANK: practice questions kept per unit and reused for every student before the AI is asked for new ones.';
create unique index lms_practice_bank_one on public.lms_practice_bank
 (unit_id, coalesce(assessment_id, '00000000-0000-0000-0000-000000000000'::uuid), difficulty, source_key, source_version, prompt_key);
create index lms_practice_bank_draw on public.lms_practice_bank (unit_id, difficulty, source_key, source_version) where retired_at is null;
alter table public.lms_practice_bank enable row level security;
revoke all on public.lms_practice_bank from public, anon, authenticated;
select public.admin_view_attach('public.lms_practice_bank');

alter table public.lms_practice_questions add column bank_id uuid references public.lms_practice_bank(id) on delete set null;
create index lms_practice_questions_bank on public.lms_practice_questions (bank_id);
-- rule-policy: technical practice-question-bank 2026-12-04 owner (PRACTICE-QUESTION-BANK): practice questions reused from the bank before any AI call; no configurable value.
alter table public.lms_practice_requests add column from_bank boolean not null default false;

-- the bank row for a question of request p_request (found or added)
create or replace function public.lms_practice_bank_put(p_request uuid, p_prompt text, p_prompt_key text, p_choices jsonb, p_correct smallint,
  p_explanation text, p_topic text, p_evidence text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.lms_practice_requests; v_assessment uuid; v_id uuid;
begin
 select * into r from public.lms_practice_requests where id = p_request;
 if r.id is null then return null; end if;
 if r.assignment_id is not null then select a.assessment_id into v_assessment from public.asm_assignments a where a.id = r.assignment_id; end if;
 select b.id into v_id from public.lms_practice_bank b
  where b.unit_id = r.unit_id and b.assessment_id is not distinct from v_assessment and b.difficulty = r.difficulty
    and b.source_key = r.source_key and b.source_version = r.source_version and b.prompt_key = p_prompt_key;
 if v_id is null then
  insert into public.lms_practice_bank(unit_id, assessment_id, difficulty, topic, prompt, prompt_key, choices, correct, explanation, evidence, source_key, source_version)
   values (r.unit_id, v_assessment, r.difficulty, p_topic, p_prompt, p_prompt_key, p_choices, p_correct, p_explanation, p_evidence, r.source_key, r.source_version)
   on conflict do nothing returning id into v_id;
  if v_id is null then
   select b.id into v_id from public.lms_practice_bank b
    where b.unit_id = r.unit_id and b.assessment_id is not distinct from v_assessment and b.difficulty = r.difficulty
      and b.source_key = r.source_key and b.source_version = r.source_version and b.prompt_key = p_prompt_key;
  end if;
 end if;
 return v_id;
end $$;
revoke all on function public.lms_practice_bank_put(uuid, text, text, jsonb, smallint, text, text, text) from public, anon, authenticated;

-- a question the AI wrote for a student goes into the bank as well
create or replace function public.lms_practice_bank_file() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.bank_id is null then
  new.bank_id := public.lms_practice_bank_put(new.request_id, new.prompt, new.prompt_key, new.choices, new.correct, new.explanation, new.topic, new.evidence);
 end if;
 return new;
end $$;
create trigger lms_practice_bank_file before insert on public.lms_practice_questions for each row execute function public.lms_practice_bank_file();

-- the questions already written are filed once (oldest first: one bank row per unit, difficulty, assessment, material and question)
update public.lms_practice_questions q
 set bank_id = public.lms_practice_bank_put(q.request_id, q.prompt, q.prompt_key, q.choices, q.correct, q.explanation, q.topic, q.evidence)
 where q.id in (select x.id from public.lms_practice_questions x order by x.created_at, x.id);

-- up to 6 bank questions the student has not had yet, copied to the student (one finished "from bank" request per learning material)
create or replace function public.lms_practice_draw(p_student uuid, p_unit text, p_assignment uuid, p_difficulty text, p_focus text) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_assessment uuid; b record; v_requests jsonb := '{}'::jsonb; v_req uuid; v_added integer; v_n integer := 0;
begin
 if p_student is null or p_unit is null then return 0; end if;
 if p_assignment is not null then select a.assessment_id into v_assessment from public.asm_assignments a where a.id = p_assignment; end if;
 for b in
  select x.* from public.lms_practice_bank x
   join public.lms_practice_sources(p_unit) s on s.key = x.source_key and s.version = x.source_version
  -- rule-policy: technical practice-question-bank 2026-12-04 owner (PRACTICE-QUESTION-BANK): practice questions reused from the bank before any AI call; no configurable value.
  where x.unit_id = p_unit and x.difficulty = p_difficulty and x.assessment_id is not distinct from v_assessment and x.retired_at is null
    and (p_focus is null or x.topic = p_focus)
    -- rule-policy: technical practice-question-bank 2026-12-04 owner (PRACTICE-QUESTION-BANK): practice questions reused from the bank before any AI call; no configurable value.
    and not exists (select 1 from public.lms_practice_questions q where q.student_id = p_student and q.unit_id = p_unit and (q.bank_id = x.id or q.prompt_key = x.prompt_key))
  order by random() limit 6
 loop
  v_req := (v_requests ->> (b.source_key || '|' || b.source_version))::uuid;
  if v_req is null then
   insert into public.lms_practice_requests(student_id, unit_id, assignment_id, difficulty, focus, source_key, source_version, finished_at, from_bank)
    values (p_student, p_unit, p_assignment, p_difficulty, p_focus, b.source_key, b.source_version, now(), true) returning id into v_req;
   v_requests := v_requests || jsonb_build_object(b.source_key || '|' || b.source_version, v_req);
  end if;
  insert into public.lms_practice_questions(request_id, student_id, unit_id, prompt, prompt_key, choices, correct, explanation, topic, evidence, bank_id)
   values (v_req, p_student, p_unit, b.prompt, b.prompt_key, b.choices, b.correct, b.explanation, b.topic, b.evidence, b.id)
   on conflict (student_id, unit_id, prompt_key) do nothing;
  get diagnostics v_added = row_count;
  v_n := v_n + v_added;
 end loop;
 return v_n;
end $$;
revoke all on function public.lms_practice_draw(uuid, text, uuid, text, text) from public, anon, authenticated;

-- student_practice: the bank before the AI; a bank draw does not count towards the daily AI limit
do $patch$
declare d text := pg_get_functiondef('public.student_practice(text,jsonb)'::regprocedure); n integer;
  a1 text := '  select s.* into source from public.lms_practice_sources(target) s';
  a2 text := '(select count(*) from public.lms_practice_requests r where r.student_id=student and r.created_at>=day_start)';
  sel text := '  select q.* into question from public.lms_practice_questions q join public.lms_practice_requests r on r.id=q.request_id';
  i integer; j integer; serve text;
begin
 if position('lms_practice_draw' in d) > 0 then return; end if;
 n := (length(d) - length(replace(d, a1, ''))) / length(a1); if n <> 1 then raise exception 'student_practice anchor a1: %', n; end if;
 n := (length(d) - length(replace(d, a2, ''))) / length(a2); if n <> 1 then raise exception 'student_practice anchor a2: %', n; end if;
 n := (length(d) - length(replace(d, sel, ''))) / length(sel); if n <> 1 then raise exception 'student_practice anchor sel: %', n; end if;
 -- the existing "serve the next unanswered question" block, run again after a bank draw
 i := position(sel in d); j := position('  end if;' in substr(d, i)) + i - 1 + length('  end if;');
 serve := substr(d, i, j - i);
 d := replace(d, a1, '  -- PRACTICE-QUESTION-BANK: questions from the bank first; the AI only when the student has had every one' || E'\n'
   || '  if public.lms_practice_draw(student,target,assignment,wanted_difficulty,wanted_focus) > 0 then' || E'\n'
   || serve || E'\n' || '  end if;' || E'\n' || a1);
 d := replace(d, a2, '(select count(*) from public.lms_practice_requests r where r.student_id=student and r.created_at>=day_start and not r.from_bank)');
 execute d;
end $patch$;

commit;
