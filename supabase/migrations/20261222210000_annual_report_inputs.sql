-- ANNUAL-REPORTING-INPUTS (owner 2026-12-22, "how do u enter input which is missing for all item show me what to do properly"): what
-- Skyline cannot work out for the yearly regulator reports is typed on Reports > Annual reporting and kept here, one row per report and
-- reporting year: the CEO's ADC confirmations, the Quality Indicator survey counts and findings, the ASQA / Department invoice details
-- (ARC, CARC), agents' non-monetary benefits, and when and with what reference each report was lodged. Admins only.
-- rules-register: ANNUAL-REPORTING-INPUTS
begin;
create table if not exists public.annual_report_inputs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete restrict,
  -- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): the reporting year (calendar year of the data); no configurable value.
  report_year integer not null check (report_year between 2000 and 2100),
  -- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): the seven reports of the annual reporting sheet; no configurable value.
  report text not null check (report in ('avetmiss', 'adc', 'tps', 'qi', 'agents', 'arc', 'carc')),
  -- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): typed answers, an object of at most 20 kB; no configurable value.
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 20000),
  lodged_on date,
  -- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): the lodgement reference, at most 200 characters; no configurable value.
  reference text check (reference is null or char_length(reference) <= 200),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.annual_report_inputs is 'Annual reporting: what an admin typed for a yearly regulator report (ADC confirmations, QI survey results, ARC / CARC invoices, agent benefits) and when it was lodged.';
create unique index if not exists annual_report_inputs_one on public.annual_report_inputs (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), report_year, report);

alter table public.annual_report_inputs enable row level security;
drop policy if exists annual_report_inputs_admin on public.annual_report_inputs;
create policy annual_report_inputs_admin on public.annual_report_inputs for all
  using (public.cms_is_admin() and public.tenant_scope(tenant_id))
  with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
revoke all on table public.annual_report_inputs from anon;
grant select, insert, update on table public.annual_report_inputs to authenticated;

create or replace function public.annual_report_inputs_touch() returns trigger
 language plpgsql set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then new.tenant_id := coalesce(new.tenant_id, public.tenant_current()); end if;
  -- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): lodged from 1 January of the reporting year to today (Melbourne); no configurable value.
  if new.lodged_on is not null and (new.lodged_on < make_date(new.report_year, 1, 1) or new.lodged_on > (now() at time zone 'Australia/Melbourne')::date) then
    raise exception 'Pick a lodged date from 1 January % to today.', new.report_year using errcode = '23514';
  end if;
  -- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): a reference is letters, digits, space - / # . only; no configurable value.
  if new.reference is not null and new.reference !~ '^[A-Za-z0-9][A-Za-z0-9 /#.-]{0,199}$' then
    raise exception 'Use letters, digits, spaces and - / # . only in the reference.' using errcode = '23514';
  end if;
  if new.reference is not null and new.lodged_on is null then
    raise exception 'Pick the date it was lodged.' using errcode = '23514';
  end if;
  new.updated_at := now(); new.updated_by := auth.uid(); return new;
end $fn$;
drop trigger if exists annual_report_inputs_touch on public.annual_report_inputs;
create trigger annual_report_inputs_touch before insert or update on public.annual_report_inputs
  for each row execute function public.annual_report_inputs_touch();
-- Switch view write log (VIEW-AS-GUARD).
-- rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): Switch view write log on the new table; no configurable value.
do $$ begin perform public.admin_view_attach('public.annual_report_inputs'::regclass); end $$;
commit;
