-- AVETMISS-REPORTS (owner 2026-12-06: "create AVETMISS reports in our SLIT which are needed now we have all data"; "implement it in report").
-- 1. NAT00130 (program completed) also lists every Qualification completed in the period (intake_enrolments.status 'completed',
--    actual_completion_date in the period) that has no certificate issued by the end of the period: issued flag 'Y' when the award
--    issued date is on or before the period end, else 'N'. Before this, only issued certificates were listed, so the three Qualifications
--    imported as Completed from aXcelerate were missing. Certificates keep their existing rows (issued 'Y'). Anchor patch, exactly one
--    occurrence; nothing is written to any table. Down: re-run avetmiss_nat_build from 20261127060517.
-- 2. public.avetmiss_report(from, to): the AVETMISS reports page (LMS › Reports › AVETMISS reports). Admin / RTO Manager only (the same
--    gate as avetmiss_units_report); read-only; builds the NAT files with avetmiss_nat_build, checks them with avetmiss_nat_problems and
--    adds, for each problem, the student it belongs to so the page opens that record. At most 366 days.
-- AVETMISS impact: NAT00130 rows added from existing Qualification data; no new column, code or guard (register AVM-CMP-01, AVM-RPT-01).
begin;

do $mig$
declare d text := pg_get_functiondef('public.avetmiss_nat_build(date,date)'::regprocedure);
 a text := 'cc.issued_at::date between p_from and p_to), ''[]''));';
 n integer;
begin
 if position('avetmiss-reports-nat00130' in d) > 0 then return; end if; -- already applied
 n := (length(d) - length(replace(d, a, ''))) / length(a);
 if n <> 1 then raise exception 'AVETMISS-REPORTS anchor found % times, expected 1', n; end if;
 execute replace(d, a, 'cc.issued_at::date between p_from and p_to), ''[]'')
    -- avetmiss-reports-nat00130: Qualifications completed in the period without a certificate issued by its end.
    || coalesce((select jsonb_agg(jsonb_build_object(
      ''toid'', v_toid, ''program_id'', c.code, ''client_id'', s.student_number,
      ''year'', extract(year from e.actual_completion_date)::int,
      ''issued'', case when e.award_issued_date is not null and e.award_issued_date <= p_to then ''Y'' else ''N'' end))
    from intake_enrolments e join enrollment_students s on s.id = e.student_id join cms_courses c on c.id = e.course_id
    -- rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): NAT00130 lists completed Qualifications; fixed, no configurable value.
   where e.status = ''completed'' and e.actual_completion_date between p_from and p_to
     and not exists (select 1 from course_completions cc2 where cc2.enrolment_id = e.id and cc2.revoked_at is null
                       and cc2.kind = ''certificate'' and cc2.issued_at::date <= p_to)), ''[]''));');
end $mig$;

create or replace function public.avetmiss_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare v_nat jsonb; v_problems jsonb; v_counts jsonb;
begin
  if not (coalesce(public.asm_is_admin(), false) or coalesce(public.batch_admin(), false)) then
    raise exception 'Only an Admin or RTO Manager sees the AVETMISS reports.' using errcode = '42501';
  end if;
  -- rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): one collection period of at most a year; fixed, no configurable value.
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Choose a period of up to one year.' using errcode = '22023';
  end if;
  v_nat := public.avetmiss_nat_build(p_from, p_to);
  with clients as (
    select c->>'client_id' client_id, c->>'key' student_id, c->>'name' name
      from jsonb_array_elements(coalesce(v_nat->'NAT00080', '[]')) c)
  select coalesce(jsonb_agg(jsonb_build_object('nat', p.nat, 'key', p.record_key, 'problem', p.problem,
           'studentId', cl.student_id, 'studentName', cl.name) order by p.nat, p.record_key), '[]')
    into v_problems
    from public.avetmiss_nat_problems(v_nat) p
    left join clients cl on p.nat in ('NAT00080', 'NAT00085', 'NAT00090', 'NAT00100', 'NAT00120', 'NAT00130')
                        and cl.client_id = split_part(p.record_key, ' / ', 1);
  select coalesce(jsonb_object_agg(k, jsonb_array_length(v)), '{}') into v_counts
    from jsonb_each(v_nat) e(k, v) where jsonb_typeof(v) = 'array';
  return jsonb_build_object('from', p_from, 'to', p_to, 'release', '8.0', 'builtAt', now(),
    'counts', v_counts, 'problems', v_problems, 'files', v_nat);
end $fn$;
revoke all on function public.avetmiss_report(date, date) from public, anon;
grant execute on function public.avetmiss_report(date, date) to authenticated;

commit;
