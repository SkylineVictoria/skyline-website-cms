-- AVETMISS-REPORT-READWRITE (owner 2026-12-19, AVETMISS reports showed "cannot execute CREATE TABLE AS in a read-only transaction")
-- rules-register: none (no rule changes: the report is built the same way; only how the API runs it)
-- AVETMISS: no data or NAT logic change. avetmiss_report was STABLE, so the API ran it in a read-only transaction; the NAT builder it
-- calls (avetmiss_nat_build) uses temporary tables since 20261207240000, which a read-only transaction refuses. It is VOLATILE now,
-- like avetmiss_report_submit and avetmiss_full_audit, which call the same builder.
do $$ begin
 if (select provolatile from pg_proc where oid = 'public.avetmiss_report(date,date)'::regprocedure) <> 's' then
  raise exception 'avetmiss_report is no longer STABLE: re-read it first.';
 end if;
end $$;

alter function public.avetmiss_report(date, date) volatile;
