-- GOVERNANCE-REGISTERS (owner 2026-12-23: "Find more compliance gaps and implement them"): three duties of Quality Area 4 of the Outcome
-- Standards for NVR Registered Training Organisations 2025 (F2025L00354, https://www.legislation.gov.au/F2025L00354/asmade/text) that
-- Skyline had no register for. public.governance_items holds one row per item, by kind:
--   risk                  Standard 4.3(2)(a): a risk to students, staff or SLIT, rated likelihood x consequence (1-5 each), with its
--                         controls, an owner and a review date; reviewing moves the review date on.
--   conflict_of_interest  Standard 4.3(2)(c): a person's declaration (a real or apparent conflict, or "nothing to declare") and how it is
--                         managed; a declared conflict needs its management written down.
--   improvement           Standard 4.4: an improvement from monitoring or feedback (students, staff, industry, regulators, employers,
--                         validation, complaints, audits), its action and a due date; it is closed only with the result written down.
-- Items are kept: no delete for signed-in users (close instead).
-- AVETMISS impact: none (no NAT table or column).
-- rules-register: GOVERNANCE-REGISTERS
begin;

create table if not exists public.governance_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): the three Quality Area 4 registers (Standards 4.3(2)(a), 4.3(2)(c), 4.4, https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  kind text not null check (kind in ('risk', 'conflict_of_interest', 'improvement')),
  title text not null check (char_length(btrim(title)) between 3 and 200),
  details text check (details is null or char_length(details) <= 4000),
  raised_on date not null,
  owner_name text check (owner_name is null or char_length(btrim(owner_name)) between 2 and 120),
  -- risk
  likelihood smallint check (likelihood is null or likelihood between 1 and 5),
  consequence smallint check (consequence is null or consequence between 1 and 5),
  -- rule-policy: technical governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): who or what the risk affects; no configurable value.
  affects text check (affects is null or affects in ('students', 'staff', 'organisation')),
  controls text check (controls is null or char_length(controls) <= 4000),
  review_due_on date,
  last_reviewed_on date,
  -- conflict of interest
  person_name text check (person_name is null or char_length(btrim(person_name)) between 2 and 120),
  nothing_to_declare boolean not null default false,
  -- improvement
  -- rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): where the improvement came from (Standard 4.4(2)(c), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  source text check (source is null or source in ('students', 'staff', 'industry', 'employers', 'regulator', 'validation', 'complaint', 'audit', 'monitoring', 'other')),
  due_on date,
  -- shared
  action text check (action is null or char_length(action) <= 4000),
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_on date,
  result text check (result is null or char_length(result) <= 4000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.governance_items is 'Risk, conflict of interest and continuous improvement registers (Outcome Standards 2025, Standards 4.3 and 4.4; GOVERNANCE-REGISTERS).';
create index if not exists governance_items_kind on public.governance_items (kind, status, raised_on desc);

create or replace function public.governance_items_check() returns trigger
language plpgsql security definer set search_path = public as $fn$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if tg_op = 'UPDATE' then new.kind := old.kind; new.created_by := old.created_by; new.created_at := old.created_at; end if;
  if new.raised_on > v_today or (new.closed_on is not null and (new.closed_on > v_today or new.closed_on < new.raised_on))
     or (new.last_reviewed_on is not null and (new.last_reviewed_on > v_today or new.last_reviewed_on < new.raised_on)) then
    raise exception 'Dates cannot be in the future, and nothing can be reviewed or closed before it was raised.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): a risk is rated, has its controls and owner, and a review date (Standard 4.3(2)(a), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  if new.kind = 'risk' and (new.likelihood is null or new.consequence is null or new.affects is null or new.owner_name is null
     or char_length(btrim(coalesce(new.controls, ''))) < 3 or (new.status = 'open' and new.review_due_on is null)) then
    raise exception 'A risk needs who it affects, a likelihood and consequence (1-5), its controls, an owner and a review date.' using errcode = '23514';
  end if;
  if new.kind = 'risk' and new.review_due_on is not null and new.review_due_on < coalesce(new.last_reviewed_on, new.raised_on) then
    raise exception 'The next review must be after the last review.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): a declared conflict of interest is written down with how it is managed (Standard 4.3(2)(c), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  if new.kind = 'conflict_of_interest' and (new.person_name is null or (not new.nothing_to_declare and char_length(btrim(coalesce(new.action, ''))) < 10)) then
    raise exception 'A declaration needs the person, and a declared conflict needs how SLIT manages it.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): an improvement records where it came from, the action and a due date, and is closed only with its result (Standard 4.4, https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  if new.kind = 'improvement' and (new.source is null or char_length(btrim(coalesce(new.action, ''))) < 3 or new.due_on is null or new.due_on < new.raised_on) then
    raise exception 'An improvement needs where it came from, the action to take and a due date (not before it was raised).' using errcode = '23514';
  end if;
  if new.status = 'closed' and (new.closed_on is null or (new.kind = 'improvement' and char_length(btrim(coalesce(new.result, ''))) < 10)) then
    raise exception 'Closing needs the date, and an improvement needs its result written down.' using errcode = '23514';
  end if;
  if new.status = 'open' then new.closed_on := null; end if;
  if (new.kind <> 'risk' and (new.likelihood is not null or new.consequence is not null or new.review_due_on is not null))
     or (new.kind <> 'conflict_of_interest' and (new.person_name is not null or new.nothing_to_declare))
     or (new.kind <> 'improvement' and (new.source is not null or new.due_on is not null)) then
    raise exception 'That field does not belong to this kind of item.' using errcode = '23514';
  end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $fn$;
revoke all on function public.governance_items_check() from public, anon, authenticated;
drop trigger if exists governance_items_check on public.governance_items;
create trigger governance_items_check before insert or update on public.governance_items for each row execute function public.governance_items_check();

alter table public.governance_items enable row level security;
-- rule-policy: technical governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): admins keep the registers; items are closed, not deleted; no configurable value.
create policy governance_items_read on public.governance_items for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
create policy governance_items_insert on public.governance_items for insert to authenticated with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
create policy governance_items_update on public.governance_items for update to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id)) with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
revoke all on public.governance_items from anon;
revoke delete, truncate, references, trigger on public.governance_items from authenticated;
grant select, insert, update on public.governance_items to authenticated;
select public.admin_view_attach('public.governance_items');
commit;
