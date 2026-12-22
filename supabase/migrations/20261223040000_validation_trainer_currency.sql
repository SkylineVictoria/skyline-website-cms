-- VALIDATION-AND-CURRENCY (owner 2026-12-23: "Find more compliance gaps and implement them"): two obligations of the Outcome Standards for
-- NVR Registered Training Organisations 2025 (F2025L00354, https://www.legislation.gov.au/F2025L00354/asmade/text) that Skyline had no
-- place to record.
-- 1. Standard 1.5: every training product on scope is validated at least once every five years (more often on risk, change or feedback),
--    by people who collectively hold industry skills, current industry practice and a validation credential; the outcome is not decided
--    only by someone who designed or delivered the training (1.5(2)(f)); a Training and Education qualification's first cohort is validated
--    by an independent person (1.5(2)(d)); outcomes inform changes (1.5(2)(g)).
--    public.assessment_validations: one row per validation (course, date, why, components and sample, validators, outcome, changes).
-- 2. Standards 3.2(2)(c) and 3.3(2)(a)(ii): trainers keep current skills in training and assessment (professional development) and an
--    understanding of current industry practice. public.trainer_development: one row per activity (person, kind, date, hours, what).
--    The Compliance check flags an active trainer without both kinds within hrms.trainer_currency_months (a SLIT setting, default 12).
-- Records are kept: no delete policy on either table (corrections by edit).
-- AVETMISS impact: none (no NAT table or column).
-- rules-register: VALIDATION-AND-CURRENCY
begin;

-- 1. Assessment validations
create table if not exists public.assessment_validations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  course_id text not null references public.cms_courses(id) on delete restrict,
  validated_on date not null,
  -- rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): why the validation was done (Standard 1.5(2)(b)-(d), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  reason text not null default 'scheduled' check (reason in ('scheduled', 'risk', 'product_change', 'feedback', 'first_cohort')),
  components text not null check (char_length(btrim(components)) between 3 and 2000),
  sample_size integer not null check (sample_size between 1 and 1000),
  validators text not null check (char_length(btrim(validators)) between 3 and 2000),
  independent_of_delivery boolean not null default false,
  independent_validator boolean not null default false,
  outcome text not null check (char_length(btrim(outcome)) between 10 and 4000),
  changes text check (changes is null or char_length(changes) <= 4000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.assessment_validations is 'Assessment validation register (Outcome Standards 2025, Standard 1.5; VALIDATION-AND-CURRENCY).';
create index if not exists assessment_validations_course on public.assessment_validations (course_id, validated_on desc);

create or replace function public.assessment_validations_check() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  if new.validated_on > (now() at time zone 'Australia/Melbourne')::date then
    raise exception 'The validation date cannot be in the future.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): the outcome is not decided only by someone who designed or delivered the training (Standard 1.5(2)(f), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  if not new.independent_of_delivery then
    raise exception 'The outcome cannot rest only on people who designed or delivered this training: include a validator who did neither, then tick the box.' using errcode = '23514';
  end if;
  -- rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): a first-cohort validation is done by an independent person (Standard 1.5(2)(d), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  if new.reason = 'first_cohort' and not new.independent_validator then
    raise exception 'A first-cohort validation needs an independent validator (not employed or contracted by SLIT, with no interest in it).' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then new.created_by := old.created_by; new.created_at := old.created_at; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $fn$;
revoke all on function public.assessment_validations_check() from public, anon, authenticated;
drop trigger if exists assessment_validations_check on public.assessment_validations;
create trigger assessment_validations_check before insert or update on public.assessment_validations for each row execute function public.assessment_validations_check();

alter table public.assessment_validations enable row level security;
-- rule-policy: technical validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): admins keep the register; records are not deleted; no configurable value.
create policy assessment_validations_read on public.assessment_validations for select to authenticated using (public.cms_is_staff() and public.tenant_scope(tenant_id));
create policy assessment_validations_insert on public.assessment_validations for insert to authenticated with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
create policy assessment_validations_update on public.assessment_validations for update to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id)) with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
revoke all on public.assessment_validations from anon;
revoke delete, truncate, references, trigger on public.assessment_validations from authenticated;
grant select, insert, update on public.assessment_validations to authenticated;
select public.admin_view_attach('public.assessment_validations');

-- 2. Trainer development (professional development and industry currency)
create table if not exists public.trainer_development (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references hr.staff_profiles(id) on delete restrict,
  -- rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): training-and-assessment development or industry currency (Standards 3.2(2)(c), 3.3(2)(a)(ii), https://www.legislation.gov.au/F2025L00354/asmade/text); no configurable value.
  kind text not null check (kind in ('vet_pd', 'industry_currency')),
  activity_on date not null,
  hours numeric(5,1) not null check (hours > 0 and hours <= 200),
  title text not null check (char_length(btrim(title)) between 3 and 200),
  details text check (details is null or char_length(details) <= 2000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now()
);
comment on table public.trainer_development is 'Trainer professional development and industry currency log (Outcome Standards 2025, Standards 3.2 and 3.3; VALIDATION-AND-CURRENCY).';
create index if not exists trainer_development_profile on public.trainer_development (profile_id, kind, activity_on desc);

create or replace function public.trainer_development_check() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  if new.activity_on > (now() at time zone 'Australia/Melbourne')::date then
    raise exception 'The activity date cannot be in the future.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then new.created_by := old.created_by; new.created_at := old.created_at; end if;
  new.updated_at := now(); new.updated_by := auth.uid();
  return new;
end $fn$;
revoke all on function public.trainer_development_check() from public, anon, authenticated;
drop trigger if exists trainer_development_check on public.trainer_development;
create trigger trainer_development_check before insert or update on public.trainer_development for each row execute function public.trainer_development_check();

alter table public.trainer_development enable row level security;
-- rule-policy: technical validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): admins keep the log; records are not deleted; no configurable value.
create policy trainer_development_read on public.trainer_development for select to authenticated using (public.cms_is_staff());
create policy trainer_development_insert on public.trainer_development for insert to authenticated with check (public.cms_is_admin());
create policy trainer_development_update on public.trainer_development for update to authenticated using (public.cms_is_admin()) with check (public.cms_is_admin());
revoke all on public.trainer_development from anon;
revoke delete, truncate, references, trigger on public.trainer_development from authenticated;
grant select, insert, update on public.trainer_development to authenticated;
select public.admin_view_attach('public.trainer_development');

-- Active trainers for the Compliance check (hr is not exposed to the browser).
create or replace function public.trainer_currency_status() returns table (profile_id uuid, full_name text, last_vet_pd date, last_industry date)
language sql stable security definer set search_path = public, hr as $fn$
  select p.id, btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
         (select max(d.activity_on) from public.trainer_development d where d.profile_id = p.id and d.kind = 'vet_pd'),
         (select max(d.activity_on) from public.trainer_development d where d.profile_id = p.id and d.kind = 'industry_currency')
    from hr.staff_profiles p
   where public.cms_is_staff() and p.status = 'active' and hr.staff_is_trainer(p.id)
   order by 2;
$fn$;
revoke all on function public.trainer_currency_status() from public, anon;
grant execute on function public.trainer_currency_status() to authenticated;

select public.business_rule_add_setting('hrms.trainer_currency_months', -- rule-policy: technical validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): registers the setting hrms.trainer_currency_months.
  'How recent trainer development must be (months)', 'HRMS', 'staff', 'employee', 'number', '12'::jsonb, '{"min":6,"max":36}'::jsonb,
  'Each active trainer needs both a training-and-assessment development activity and an industry-currency activity within this many months, or the Compliance check flags them (Outcome Standards 2025, Standards 3.2 and 3.3 require them to keep current; the Standards set no period).',
  '[]'::jsonb, false);
commit;
