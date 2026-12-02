-- UNIT-STATUS-CODES (owner 2026-12-02: "these are the unit statuses from AVETMISS (aXcelerate's Competency Status list), put them in Unit
-- status"; chose "add 0 and 42 as not-reported"). The outcome list gains:
--   61 Superseded subject (NCVER outcome identifier); 90 Not yet available (deprecated: inactive, shown only where a unit already has it);
--   0  Not reported for AVETMISS and 42 Withdrawn - informal (aXcelerate statuses, not NCVER codes): a unit with either is NOT reported,
--      so avetmiss_nat_build leaves it out of NAT00120 (no NAT validation failure), and the unit row asks for no activity details
--      (as 85 Not yet started).
-- The list is ordered as aXcelerate shows it.
begin;

insert into public.avetmiss_codes(code_set, code, label, sort, is_active) values
  ('outcome', '0', 'Not reported for AVETMISS', 0, true),
  ('outcome', '42', 'Withdrawn - informal', 5, true),
  ('outcome', '61', 'Superseded subject', 9, true),
  ('outcome', '90', 'Not yet available', 99, false)
on conflict do nothing;
-- rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): the outcome list in aXcelerate's order; no configurable value.
update public.avetmiss_codes set sort = x.s from (values ('20', 1), ('30', 2), ('40', 3), ('41', 4), ('51', 6), ('52', 7), ('60', 8), ('70', 10), ('81', 11), ('82', 12), ('85', 13)) x(c, s)
 where code_set = 'outcome' and code = x.c;

create function pg_temp.uc_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): units with a not-reported status (0, 42) stay out of the NAT files; no configurable value.
 d := pg_get_functiondef('public.avetmiss_nat_build(date,date)'::regprocedure);
 d := pg_temp.uc_patch('avetmiss_nat_build', d, E'     and coalesce(u.actual_end_date, u.assigned_end_date, p_to) >= p_from;\n',
   E'     and coalesce(u.actual_end_date, u.assigned_end_date, p_to) >= p_from\n     and coalesce(u.outcome_code, '''') not in (''0'', ''42''); -- UNIT-STATUS-CODES: not reported\n');
 execute d;

 -- rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): a not-reported status needs no activity details (as 85); no configurable value.
 d := pg_get_functiondef('public.lms_unit_students_avetmiss()'::regprocedure);
 d := pg_temp.uc_patch('lms_unit_students_avetmiss', d, 'if new.outcome_code is not null and new.outcome_code <> ''85''',
   'if new.outcome_code is not null and new.outcome_code not in (''85'', ''0'', ''42'')');
 execute d;
end $patch$;

commit;
