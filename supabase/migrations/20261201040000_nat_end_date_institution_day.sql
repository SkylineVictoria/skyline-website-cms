-- NAT-END-DATE-DAY (owner 2026-12-01): the NAT check "final outcome NN needs its actual end date (not in the future)" compares the actual end
-- date with the institution's day (public.course_intake_today(): today in general.time_zone, Melbourne), not the server's UTC date.
--  * Cause: the check used current_date (UTC on the server). A trainer's sign-off between 00:00 and about 11:00 Melbourne time is dated
--    the Melbourne day (asm_outcome_to_avetmiss), which is still "tomorrow" in UTC, so a correct result was reported as a problem until
--    the UTC date caught up (seen on ZZ Test Student 1, CPCCPD2012, signed 01 Dec 04:40 Melbourne).
--  * Only that comparison changes. The outcome-85 check and avetmiss_nat_build's 85 / 70 choice still use current_date (same day
--    rule, not part of this fix).
-- Function replaced in place (anchor patch, exactly one occurrence). Down: re-run avetmiss_nat_problems from 20261127060517.
begin;

do $mig$
declare d text := pg_get_functiondef('public.avetmiss_nat_problems(jsonb)'::regprocedure);
 a text := '(r->>''actual_end'')::date > current_date)';
 n integer;
begin
 if position('(r->>''actual_end'')::date > public.course_intake_today()' in d) > 0 then return; end if; -- already applied
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'NAT-END-DATE-DAY anchor found % times, expected 1', n; end if;
 execute replace(d, a, '(r->>''actual_end'')::date > public.course_intake_today())');
end $mig$;

commit;
