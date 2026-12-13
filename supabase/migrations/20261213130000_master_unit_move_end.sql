-- MASTER-UNIT-END (owner, 2026-12-13: "Allow unit start or end date to be changed in view so admin can move them and prereq get fixed with
-- it also"; the view: LMS › Master calendars › Units + PreReq): master_unit_move_check / master_unit_move take an optional new end
-- (p_new_end) for the unit(s) starting on p_start, besides the new start (p_new; the same start = only the end changes).
--   * the end can be later than the unit's hours need (an extension); it cannot be earlier ("<code> needs its hours: it cannot end before
--     <date>"), the same floor master_row_end lays (WEEKLY-HOURS-ONLY);
--   * "later" now moves every later unit, later cycles included (it stopped at the cycle's end, and a rolling plan's next cycle starts right
--     after it, so "later" was always refused), by the extra days (the running shift already takes the longest new end), and the PreReq of
--     every moved start is laid again by the rule (unchanged: the check shows it, the move re-lays the empty runs; runs with students are kept
--     and must still end before their new start); "this" refuses a unit that would still run when the next one starts (unchanged check);
--   * later units: each starts at its old start plus the chosen shift, or right after every moved unit that ended before it began (whichever
--     is later); the running shift used to add a term break again for every unit that now straddled one;
--   * a start that does not move keeps its PreReq, so a PreReq that has begun no longer blocks an end-only change;
--   * every other check (Admin / RTO Manager only, started units, attendance or results, breaks and holidays on the new start) is unchanged.
-- The two functions are patched from their live definitions (position guards), the old signatures dropped, grants as before (authenticated;
-- batch_admin() inside). Nothing reportable changes (AVETMISS register: no impact).
-- rule-policy: technical master-unit-end 2026-12-13 owner (MASTER-UNIT-END): a unit's end can be moved later, never below its hours; no configurable value.

do $do$
declare d text;
begin
  -- the check
  select pg_get_functiondef('public.master_unit_move_check(text,text,date,date,text)'::regprocedure) into d;
  if position(E'p_mode text DEFAULT \'this\'::text)' in d) = 0 then raise exception 'MASTER-UNIT-END: check signature not found'; end if;
  d := replace(d, E'p_mode text DEFAULT \'this\'::text)', E'p_mode text DEFAULT \'this\'::text, p_new_end date DEFAULT NULL::date)');
  if position('v_ne := public.master_row_end(v_side, r.id, v_ns); -- WEEKLY-HOURS-ONLY' in d) = 0 then raise exception 'MASTER-UNIT-END: check end line not found'; end if;
  d := replace(d, 'v_ne := public.master_row_end(v_side, r.id, v_ns); -- WEEKLY-HOURS-ONLY',
    E'v_ne := public.master_row_end(v_side, r.id, v_ns); -- WEEKLY-HOURS-ONLY\n'
    || E'  -- MASTER-UNIT-END: the edited unit ends on the chosen day, never before its hours are covered\n'
    || E'  if p_new_end is not null and r.start_date = p_start then\n'
    || E'   if p_new_end < v_ne then v_probs := v_probs || to_jsonb((r.code || \' needs its hours: it cannot end before \' || to_char(v_ne, \'Dy DD Mon YYYY\') || \'.\')::text);\n'
    || E'   else v_ne := p_new_end; end if;\n'
    || E'  end if;');
  -- "later" moves every later unit, later cycles too (a rolling plan's next cycle starts right after this one, so stopping at the cycle's
  -- end always ran into it)
  if position(E'(coalesce(p_mode, \'this\') = \'later\' and m.cycle = v_cycle and m.start_date > p_start)' in d) = 0 then raise exception 'MASTER-UNIT-END: later rows not found'; end if;
  d := replace(d, E'(coalesce(p_mode, \'this\') = \'later\' and m.cycle = v_cycle and m.start_date > p_start)', E'(coalesce(p_mode, \'this\') = \'later\' and m.start_date > p_start)');
  -- each later unit starts at its old start plus the chosen shift, or right after every moved unit that ended before it began, whichever is
  -- later (week-aligned, out of term breaks). The running shift used to grow by each unit's own growth, so a unit that now straddled a term
  -- break added the whole break to every later unit again (a one-week extension moved a 7-cycle plan's last unit by 15 months).
  if position('v_ns := case when r.start_date = p_start then p_new else public.course_week_start(p_course, r.start_date + v_shift) end;' in d) = 0 then raise exception 'MASTER-UNIT-END: later start not found'; end if;
  d := replace(d, 'v_ns := case when r.start_date = p_start then p_new else public.course_week_start(p_course, r.start_date + v_shift) end;',
    'v_ns := case when r.start_date = p_start then p_new else public.course_week_start(p_course, greatest(r.start_date + (p_new - p_start), '
    || 'coalesce((select max((x->>''newEnd'')::date) + 1 from jsonb_array_elements(v_moved) x where (x->>''oldEnd'')::date < r.start_date), r.start_date + (p_new - p_start)))) end;');
  -- a start that does not move keeps its PreReq as it is, so a run that has begun does not block an end-only change
  if position('elsif v_rs <= v_today then' in d) = 0 then raise exception 'MASTER-UNIT-END: PreReq passed check not found'; end if;
  d := replace(d, 'elsif v_rs <= v_today then', 'elsif v_rs <= v_today and k.n <> k.o then');
  execute d;
  drop function public.master_unit_move_check(text, text, date, date, text);

  -- the move
  select pg_get_functiondef('public.master_unit_move(text,text,date,date,text,boolean)'::regprocedure) into d;
  if position('p_notify boolean DEFAULT false)' in d) = 0 then raise exception 'MASTER-UNIT-END: move signature not found'; end if;
  d := replace(d, 'p_notify boolean DEFAULT false)', 'p_notify boolean DEFAULT false, p_new_end date DEFAULT NULL::date)');
  if position('v := public.master_unit_move_check(p_course, v_side, p_start, p_new, p_mode);' in d) = 0 then raise exception 'MASTER-UNIT-END: move check call not found'; end if;
  d := replace(d, 'v := public.master_unit_move_check(p_course, v_side, p_start, p_new, p_mode);',
    'v := public.master_unit_move_check(p_course, v_side, p_start, p_new, p_mode, p_new_end);');
  execute d;
  drop function public.master_unit_move(text, text, date, date, text, boolean);
end $do$;

revoke all on function public.master_unit_move_check(text, text, date, date, text, date) from public, anon;
revoke all on function public.master_unit_move(text, text, date, date, text, boolean, date) from public, anon;
grant execute on function public.master_unit_move_check(text, text, date, date, text, date) to authenticated, service_role;
grant execute on function public.master_unit_move(text, text, date, date, text, boolean, date) to authenticated, service_role;
