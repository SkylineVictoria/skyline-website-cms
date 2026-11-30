-- ASM-MARKING-CONSISTENCY (owner 2026-11-30, decisions A and B): the overall result of an attempt follows its marks, both ways.
--  * Each Evidence Outcome row of a marking checklist (trainer Yes / No, checklist = 'evidence', or a 'performance' row that names
--    no question) is "required" (Required for Competent) or "record" (recorded only). The template field's outcomeRole says which
--    (an admin sets it per row on the PDF template tab); without it the row's wording decides (asm_checklist_role): plagiarism /
--    collusion / cheating, covering all the questions, all the templates and the report, the role-play, length / depth / format =
--    required; the timeframe, AI tools cross-checked and verbal-questioning authenticity rows = record. The same rule is in
--    src/lib/assessment/pdfTemplate/output.ts (checklistRole).
--  * asm_marking_outcome(template, attempt): Not Yet Satisfactory as soon as a question is marked Not Satisfactory or a required row
--    is No (with the reasons); Satisfactory once every question is marked Satisfactory and every ticked row is answered with every
--    required row Yes; otherwise not decided yet (null).
--  * asm_trainer mark_return refuses a decision that contradicts it (ok false, code outcome_mismatch, the reason), both ways: a
--    trainer who needs to fail an attempt whose questions are all Satisfactory answers the relevant required row No.
-- No table or stored row changes. Down: re-run asm_trainer from 20261130230000 (drop the outcome_mismatch block), drop function
-- public.asm_marking_outcome(jsonb, uuid), public.asm_checklist_role(jsonb).
begin;

create or replace function public.asm_checklist_role(f jsonb) returns text
language sql immutable set search_path = public as $$
 -- rule-policy: technical asm-checklist-role ASM-MARKING-CONSISTENCY (owner 2026-11-30 decision A): the row's own role, else its wording; mirrors output.ts checklistRole.
 select coalesce(nullif(f->>'outcomeRole', ''),
   case when coalesce(f->>'label', '') ~* '(plagiari|collusion|cheating|covering all|all the questions|all the templates|written report|role-?play|length|depth|sufficient|format)'
        then 'required' else 'record' end);
$$;

create or replace function public.asm_marking_outcome(p_t jsonb, p_attempt uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_choice jsonb; q jsonb; f jsonb; v_name text; v_out text; v_reasons text[] := '{}'; v_open boolean := false; v_seen text[] := '{}'; v_no text;
begin
 select coalesce(assessor_responses->'pdfChoice', '{}'::jsonb) into v_choice from public.asm_attempts where id = p_attempt;
 for q in select * from jsonb_array_elements(coalesce(p_t->'questions', '[]'::jsonb)) loop
  select r.outcome into v_out from public.asm_results r where r.attempt_id = p_attempt and r.question_id = q->>'key' and r.criterion_id is null;
  if v_out is null then v_open := true; continue; end if;
  if v_out = 'NYS' then
   v_name := coalesce(nullif(q->>'display', ''), q->>'seq');
   if jsonb_typeof(q->'task') = 'number' and (select count(*) from jsonb_array_elements(p_t->'questions') o where coalesce(nullif(o->>'display', ''), o->>'seq') = v_name) > 1 then
    v_name := format('Task %s · %s', q->>'task', v_name);
   end if;
   v_reasons := v_reasons || (v_name || ' is Not Satisfactory');
  end if;
 end loop;
 for f in select x from jsonb_array_elements(coalesce(p_t->'fields', '[]'::jsonb)) x order by (x->>'page')::numeric, (x->>'y')::numeric loop
  if f->>'role' <> 'trainer' or f->>'kind' <> 'yes_no' or coalesce(f->>'group', '') = '' or (f->>'group') = any(v_seen) then continue; end if;
  if not coalesce(f->>'checklist' = 'evidence' or (f->>'checklist' = 'performance' and coalesce(f->>'questionKey', '') = ''), false) then continue; end if;
  v_seen := v_seen || (f->>'group');
  v_no := v_choice->>(f->>'group');
  if coalesce(v_no, '') = '' then v_open := true; continue; end if;
  -- a row's No is the option of its group's field whose option is not "yes"
  -- rule-policy: technical asm-marking-consistency ASM-MARKING-CONSISTENCY (owner 2026-11-30, decisions A-B): the overall result and the checklist rows follow the marks; no configurable value.
  if lower(v_no) <> 'yes' and public.asm_checklist_role(f) = 'required' then
   v_reasons := v_reasons || format('Page %s: "%s" is No', (f->>'page')::numeric::integer, f->>'label');
  end if;
 end loop;
 if array_length(v_reasons, 1) > 0 then
  return jsonb_build_object('outcome', 'NYS', 'reasons', to_jsonb(v_reasons),
   'message', 'The result is Not Yet Satisfactory: ' || array_to_string(v_reasons, '; ') || '.');
 end if;
 if v_open then return jsonb_build_object('outcome', null, 'reasons', '[]'::jsonb, 'message', null); end if;
 return jsonb_build_object('outcome', 'S', 'reasons', '[]'::jsonb,
  'message', 'Every question is Satisfactory and every required checklist row is Yes, so the result is Satisfactory. To fail it, answer the relevant required checklist row No.');
end $$;
revoke all on function public.asm_checklist_role(jsonb), public.asm_marking_outcome(jsonb, uuid) from public, anon;
grant execute on function public.asm_checklist_role(jsonb), public.asm_marking_outcome(jsonb, uuid) to authenticated;

-- mark_return: the decision must agree with the marks (single-line anchor, exact count)
do $mig$
declare d text := pg_get_functiondef('public.asm_trainer(text,jsonb)'::regprocedure);
 a text := '  -- every assessable task needs a recorded outcome before the decision';
 n integer;
begin
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'ASM-MARKING-CONSISTENCY anchor found % times, expected 1', n; end if;
 execute replace(d, a, '  -- ASM-MARKING-CONSISTENCY: the overall result follows the question marks and the required checklist rows, both ways
  if (public.asm_marking_outcome(v_ver.template, v_id)->>''outcome'') is not null and (public.asm_marking_outcome(v_ver.template, v_id)->>''outcome'') <> v_out then
   return jsonb_build_object(''ok'', false, ''errors'', jsonb_build_array(jsonb_build_object(''code'', ''outcome_mismatch'', ''message'', public.asm_marking_outcome(v_ver.template, v_id)->>''message'')));
  end if;
' || a);
end $mig$;

commit;
