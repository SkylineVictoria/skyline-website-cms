-- PREREQ-FIXED-DAYS (owner 2026-12-13; replaces PREREQ-MONDAY-FIRST, 20261213170000): a PreReq run ends on the last teaching day before its
-- Regular unit start (less lms.prereq_buffer_days) and starts on whatever day is needed to reach its hours, mid-week if need be. Daily class
-- hours never change (the PreReq hours a week / 5: CoE 4 h, VoE 8 h; no day is lengthened for a holiday). Counted backwards on teaching days
-- (weekends, term breaks and confirmed public holidays skipped: course_off_days); when the hours don't divide into whole days (VoE 60 h =
-- 7.5 days) the FIRST day is the part day, so the run finishes with a full last day. Units run back to back.
-- One rule both ways: prereq_run_sessions backwards (p_before: the master calendar, prereq_run_plan) and forwards (p_from: placement, a new
-- PreReq batch, prereq_run_ensure_from_core via prereq_run_plan_from) give the same run. The forward path no longer snaps to the Monday on or
-- after the day (that moved Fri 18 Dec 2026 to Mon 21 Dec, the break, and ran the run into the 15 Feb unit start), and the backward path no
-- longer moves its start to a Monday (PREREQ-MONDAY-FIRST). An Admin-set start (prereq_run_starts, PREREQ-START-EDIT) is kept and laid
-- forwards from that day with the same daily hours; the PreReq batch's own week must still reach the hours before the unit start.
-- Runs with students or attendance are never re-laid (hosted had no PreReq batch when this was applied). No enrolment, outcome or NAT
-- field is written (AVETMISS: no impact).
-- rule-policy: technical prereq-fixed-days 2026-12-13 owner (PREREQ-FIXED-DAYS): fixed daily hours, part day first, the run right before the unit start both ways; no configurable value.
do $do$
declare d text;
 procedure_patch text[][] := array[
  -- 1. backwards: the run starts on its first needed day (no Monday)
  array['   v_mon := v_first - (extract(isodow from v_first)::integer - 1); -- PREREQ-MONDAY-FIRST: the Monday of the first needed day''s week',
        '   v_mon := v_first; -- PREREQ-FIXED-DAYS: the first needed day (mid-week if need be)'],
  -- 2. forwards: from the day given (no Monday snap)
  array['v_mon := public.week_monday_on_or_after(p_from);',
        'v_mon := p_from; -- PREREQ-FIXED-DAYS: from the day given, like the backwards run'],
  -- 3. the part day: the hours that don't make a whole day go on the first class day
  array['declare v_plan jsonb;', 'declare v_part numeric; v_cap numeric; v_plan jsonb;'],
  array[E' d := v_mon;\n while v_cum < v_need - 0.0001 and d <= v_hi loop',
        E' -- PREREQ-FIXED-DAYS: a day is the hours a week / 5; the hours left over from whole days are the first class day''s (the part day)\n'
     || E' v_part := v_need - floor(v_need / (v_total / 5.0)) * (v_total / 5.0);\n'
     || E' v_cap := case when v_part > 0.0001 then v_part end;\n'
     || E' d := v_mon;\n while v_cum < v_need - 0.0001 and d <= v_hi loop'],
  array['    v_h := least(w.h, v_need - v_cum);',
        E'    v_h := least(w.h, v_need - v_cum, coalesce(v_cap, w.h));\n    exit when v_h <= 0.0001;'],
  array['    v_n := v_n + 1; v_cum := v_cum + v_h; v_unit_acc := v_unit_acc + v_h;',
        '    v_n := v_n + 1; v_cum := v_cum + v_h; v_unit_acc := v_unit_acc + v_h; v_cap := v_cap - v_h;'],
  array[E'   end loop;\n  end if;\n  d := d + 1;',
        E'   end loop;\n   v_cap := null; -- only the first class day is the part day\n  end if;\n  d := d + 1;']];
 i integer;
begin
 d := pg_get_functiondef('public.prereq_run_sessions(text, text, date, date)'::regprocedure);
 for i in 1 .. array_length(procedure_patch, 1) loop
  if (length(d) - length(replace(d, procedure_patch[i][1], ''))) / length(procedure_patch[i][1]) <> 1 then
   raise exception 'PREREQ-FIXED-DAYS: prereq_run_sessions is not the expected version (patch %)', i;
  end if;
  d := replace(d, procedure_patch[i][1], procedure_patch[i][2]);
 end loop;
 execute d;
end
$do$;
