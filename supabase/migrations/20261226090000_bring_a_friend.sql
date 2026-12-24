-- BRING-A-FRIEND (owner 2026-12-24): a student invites a friend; when the friend has started class and paid the first fee, the student gets
-- money off the next invoice. One switch per organisation, off by default: while off every function refuses. The friend page makes a lead
-- with the Social enquiry's own functions (also while Social is off); the credit is a finance credit note after the existing approval role.
-- Nothing here is switched on, and no student gets a credit until an Admin turns it on in Settings.

create table if not exists public.friend_settings (
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), enabled boolean not null default false,
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  amount_cents integer, max_per_year integer, who text not null default 'local', remember_days integer not null default 90,
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  enabled_at timestamptz, updated_by_name text, updated_at timestamptz not null default now(), last_run jsonb not null default '{}'::jsonb,
  constraint friend_settings_amount_ck check (amount_cents between 100 and 500000),
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  constraint friend_settings_year_ck check (max_per_year between 1 and 100),
  constraint friend_settings_who_ck check (who in ('local', 'all')),
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  constraint friend_settings_days_ck check (remember_days between 1 and 365),
  constraint friend_settings_ready_ck check (not enabled or (amount_cents is not null and max_per_year is not null))
);
create unique index if not exists friend_settings_tenant_uk on public.friend_settings(tenant_id) nulls not distinct;
comment on table public.friend_settings is 'BRING-A-FRIEND: the switch and the settings, one row for each organisation.';

-- The written confirmation the RTO Manager signs before overseas friends can count. Never changed after signing.
create table if not exists public.friend_confirmations (
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), file_name text not null, file_type text not null, file bytea not null, sha256 text not null,
  signed_name text not null, signed_by uuid not null, signed_by_name text, signed_at timestamptz not null default now(),
  constraint friend_confirmations_type_ck check (file_type in ('application/pdf', 'image/png', 'image/jpeg')),
  constraint friend_confirmations_size_ck check (octet_length(file) between 100 and 3145728)
);

create table if not exists public.friend_links (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), student_id uuid not null unique references public.enrollment_students(id) on delete cascade,
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  code text not null unique default 'BF' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), created_at timestamptz not null default now(),
  constraint friend_links_code_ck check (code ~ '^BF[0-9A-F]{10}$')
);

-- One row for each friend a student invited, with that friend's one credit. The amount is kept from the day the friend joined.
create table if not exists public.friend_invites (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), inviter_id uuid not null references public.enrollment_students(id) on delete restrict,
  lead_id uuid references public.social_leads(id) on delete set null, first_name text not null, phone_hash text, course_id text references public.cms_courses(id) on delete set null,
  said_local boolean, said_agent boolean, joined_at timestamptz not null default now(),
  friend_student_id uuid references public.enrollment_students(id) on delete set null, application_id uuid references public.enrollment_applications(id) on delete set null,
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  enrolment_id uuid references public.intake_enrolments(id) on delete set null, stage text not null default 'joined', checks jsonb not null default '{}'::jsonb,
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  state text not null default 'waiting', reason text, reason_words text, joined_amount_cents integer not null, amount_cents integer not null,
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  used_cents integer not null default 0, dropped_cents integer not null default 0, counted_year integer, ready_at timestamptz, approved_at timestamptz, decided_by_name text,
  look_reason text, look_at timestamptz, looked_at timestamptz, looked_by_name text, refreshed_at timestamptz, updated_at timestamptz not null default now(),
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  constraint friend_invites_stage_ck check (stage in ('joined', 'applied', 'enrolled', 'started')),
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  constraint friend_invites_state_ck check (state in ('waiting', 'ready', 'finance', 'approved', 'used', 'no_credit', 'cancelled', 'ended')),
  constraint friend_invites_amount_ck check (amount_cents between 100 and 500000 and joined_amount_cents between 100 and 500000),
  constraint friend_invites_used_ck check (used_cents >= 0 and dropped_cents >= 0 and used_cents + dropped_cents <= amount_cents),
  constraint friend_invites_self_ck check (friend_student_id is distinct from inviter_id or state = 'no_credit')
);
comment on table public.friend_invites is 'BRING-A-FRIEND: one row for each invited friend, with the one credit it can give. One friend counts once.';
create unique index if not exists friend_invites_phone_uk on public.friend_invites(inviter_id, phone_hash) where phone_hash is not null;
create unique index if not exists friend_invites_friend_uk on public.friend_invites(friend_student_id) where state <> 'no_credit';
create index if not exists friend_invites_inviter_idx on public.friend_invites(inviter_id, joined_at);
create index if not exists friend_invites_hash_idx on public.friend_invites(phone_hash);
create index if not exists friend_invites_state_idx on public.friend_invites(tenant_id, state, joined_at);

create table if not exists public.friend_credit_uses (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references public.tenants(id), invite_id uuid not null references public.friend_invites(id) on delete restrict,
  credit_note_id uuid not null unique references public.finance_credit_notes(id), invoice_id uuid not null references public.student_invoices(id), enrolment_id uuid references public.intake_enrolments(id),
  amount_cents integer not null, left_cents bigint not null, at timestamptz not null,
  constraint friend_credit_uses_amount_ck check (amount_cents > 0 and left_cents >= 0)
);
comment on table public.friend_credit_uses is 'BRING-A-FRIEND: the credit notes made from a friend credit, and what was left to pay on that invoice then.';
create index if not exists friend_credit_uses_invoice_idx on public.friend_credit_uses(invoice_id);
create index if not exists friend_credit_uses_enrolment_idx on public.friend_credit_uses(enrolment_id);
create index if not exists friend_credit_uses_invite_idx on public.friend_credit_uses(invite_id);

create table if not exists public.friend_history (
  id bigint generated always as identity primary key, tenant_id uuid references public.tenants(id), invite_id uuid references public.friend_invites(id) on delete cascade,
  what text not null, old_cents integer, new_cents integer, words text not null default '', by_name text, at timestamptz not null default now()
);
create index if not exists friend_history_idx on public.friend_history(invite_id, id);

do $t$ declare t text; begin
  foreach t in array array['friend_settings', 'friend_confirmations', 'friend_links', 'friend_invites', 'friend_credit_uses', 'friend_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    perform public.admin_view_attach(format('public.%I', t)::regclass);
  end loop; end $t$;
create or replace function skyline_private.friend_fixed() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin raise exception 'This record cannot be changed.' using errcode = '55000'; end $$;
drop trigger if exists friend_confirmations_fixed on public.friend_confirmations;
create trigger friend_confirmations_fixed before update or delete on public.friend_confirmations for each row execute function skyline_private.friend_fixed();
drop trigger if exists friend_credit_uses_fixed on public.friend_credit_uses;
create trigger friend_credit_uses_fixed before update or delete on public.friend_credit_uses for each row execute function skyline_private.friend_fixed();

-- The database keeps the amounts: the joined amount never changes, and an approved credit never changes.
create or replace function skyline_private.friend_invite_guard() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.joined_amount_cents <> old.joined_amount_cents or new.inviter_id <> old.inviter_id or new.tenant_id is distinct from old.tenant_id then raise exception 'This record cannot be changed.' using errcode = '55000'; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if new.amount_cents <> old.amount_cents and old.state not in ('waiting', 'ready') then raise exception 'An approved credit cannot be changed.' using errcode = '55000'; end if;
  if new.used_cents < old.used_cents then raise exception 'A used credit cannot be taken back.' using errcode = '55000'; end if;
  new.updated_at := now(); return new;
end $$;
drop trigger if exists friend_invite_guard on public.friend_invites;
create trigger friend_invite_guard before update on public.friend_invites for each row execute function skyline_private.friend_invite_guard();

-- ------------------------------------------------------------------ the switch and the person
create or replace function skyline_private.friend_cfg(p_tenant uuid) returns public.friend_settings language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.friend_settings; begin
  select * into s from public.friend_settings where tenant_id is not distinct from p_tenant;
  if s.id is null then insert into public.friend_settings(tenant_id) values (p_tenant) on conflict do nothing; select * into s from public.friend_settings where tenant_id is not distinct from p_tenant; end if;
  return s; end $$;
create or replace function skyline_private.friend_is_on(p_tenant uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.enabled from public.friend_settings s where s.tenant_id is not distinct from p_tenant), false) $$;
create or replace function skyline_private.friend_today() returns date language sql stable security definer set search_path = public, pg_temp as $$ select public.course_intake_today() $$;
create or replace function skyline_private.friend_log(p_tenant uuid, p_invite uuid, p_what text, p_words text default '', p_old integer default null, p_new integer default null) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.friend_history(tenant_id, invite_id, what, words, old_cents, new_cents, by_name)
  values (p_tenant, p_invite, p_what, left(btrim(coalesce(p_words, '')), 1000), p_old, p_new, (select u.name from public.cms_users u where u.auth_user_id = auth.uid())) $$;

-- A current student (an enrolment that is not withdrawn or finished) who is not also staff or an agent.
create or replace function skyline_private.friend_current(p_student uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select exists (select 1 from public.enrollment_students s join public.intake_enrolments e on e.student_id = s.id
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    where s.id = p_student and s.status = 'Active' and s.archived_at is null and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')) $$;
create or replace function skyline_private.friend_insider(p_student uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select exists (select 1 from public.enrollment_students s where s.id = p_student and (
    exists (select 1 from public.cms_users u where lower(btrim(u.email)) = lower(btrim(s.email)) or skyline_private.social_phone(u.mobile) = skyline_private.social_phone(s.phone))
    or exists (select 1 from public.agents a where lower(btrim(a.email)) = lower(btrim(s.email)) or skyline_private.social_phone(a.phone) = skyline_private.social_phone(s.phone))
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    or exists (select 1 from public.agency_memberships m join public.portal_profiles p on p.id = m.user_id where m.status = 'Active' and m.role <> 'student'
      and (lower(btrim(p.email)) = lower(btrim(s.email)) or p.id in (select m2.user_id from public.agency_memberships m2 where m2.student_id = s.id))))) $$;

create or replace function skyline_private.friend_who(out role text, out student_id uuid) returns record language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid; begin
  if not public.tenant_scope(public.tenant_current()) then return; end if;
  if public.cms_is_admin() then role := 'admin'; return; end if;
  if public.cms_is_rto_manager() then role := 'rto'; return; end if;
  if public.cms_is_staff() then return; end if;
  v := public.portal_student_id(); if v is null then return; end if;
  if (select s.tenant_id from public.enrollment_students s where s.id = v) is distinct from public.tenant_current() then return; end if;
  if skyline_private.friend_current(v) and not skyline_private.friend_insider(v) then role := 'student'; student_id := v; end if; end $$;
create or replace function skyline_private.friend_need_student() returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; begin
  if not skyline_private.friend_is_on(public.tenant_current()) then raise exception 'Bring a friend is not open.' using errcode = '42501'; end if;
  select * into w from skyline_private.friend_who(); if w.role is distinct from 'student' then raise exception 'Bring a friend is for current students.' using errcode = '42501'; end if;
  return w.student_id; end $$;
-- p_admin: only an Admin; otherwise an Admin or the RTO Manager. p_settings: also while the switch is off (to be able to turn it on).
-- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
create or replace function skyline_private.friend_need_staff(p_admin boolean, p_settings boolean default false) returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; begin
  select * into w from skyline_private.friend_who();
  if w.role is null or w.role = 'student' then raise exception 'You do not have access to this.' using errcode = '42501'; end if;
  if not p_settings and not skyline_private.friend_is_on(public.tenant_current()) then raise exception 'Bring a friend is switched off.' using errcode = '42501'; end if;
  if p_admin and w.role <> 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
  return w.role; end $$;
create or replace function skyline_private.friend_need_write() returns void language plpgsql security definer set search_path = public, pg_temp as $$
-- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
begin if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if; end $$;

-- "250", "250.50": dollars from $1 to $5,000, or a refusal in plain words.
create or replace function skyline_private.friend_cents(p text) returns integer language plpgsql immutable set search_path = public, pg_temp as $$
declare v text := btrim(coalesce(p, '')); n numeric; begin
  if v ~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then n := v::numeric; end if;
  if n is null or n < 1 or n > 5000 then raise exception 'Write an amount from $1 to $5,000.' using errcode = '22023'; end if;
  return (n * 100)::integer; end $$;

-- ------------------------------------------------------------------ what is true about a friend right now
create or replace function skyline_private.friend_local(p_status text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_status in ('australian_citizen', 'permanent_resident'), false) $$;
-- The first bill of a student is received (paid, not only credited) and every payment on it has cleared.
create or replace function skyline_private.friend_first_fee(p_student uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select v.balance_cents = 0 and v.paid_cents > 0
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      and exists (select 1 from public.payment_allocations a join public.payments p on p.id = a.payment_id where a.invoice_id = v.id and a.amount_cents > 0 and p.status = 'paid')
      and not exists (select 1 from public.payments p where p.id in (select a.payment_id from public.payment_allocations a where a.invoice_id = v.id group by a.payment_id having sum(a.amount_cents) > 0)
        -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        and (p.status <> 'paid' or p.reconciled_at is null))
    from public.student_invoices v where v.student_id = p_student and v.kind is not null and not v.is_void and v.total_cents > v.credited_cents
    order by v.initial_fee desc, v.due_date nulls last, v.invoice_date nulls last, v.created_at limit 1), false) $$;
create or replace function skyline_private.friend_attended(p_student uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select exists (select 1 from public.lms_attendance_marks m join public.lms_attendance_register r on r.id = m.register_id join public.intake_enrolments e on e.id = m.enrolment_id
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    where e.student_id = p_student and r.state = 'final' and m.status in ('present', 'late')) $$;
create or replace function skyline_private.friend_has_agent(p_student uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.agencies g where not coalesce(g.is_direct, false) and g.id in (
    select s.agency_id from public.enrollment_students s where s.id = p_student union select a.agency_id from public.enrollment_applications a where a.student_id = p_student
    union select e.agency_id from public.intake_enrolments e where e.student_id = p_student)) $$;
create or replace function skyline_private.friend_usis(p_student uuid) returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select coalesce(array_agg(distinct u), '{}') from (select upper(btrim(s.details->>'usi_number')) u from public.enrollment_students s where s.id = p_student
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    union select upper(btrim(x.usi)) from public.application_usi x join public.enrollment_applications a on a.id = x.application_id where a.student_id = p_student) q where u ~ '^[A-Z0-9]{10}$' $$;
-- The same person: phone, email, name with date of birth, or USI.
create or replace function skyline_private.friend_same(a public.enrollment_students, b public.enrollment_students) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select a.id = b.id or coalesce(skyline_private.social_phone(a.phone) = skyline_private.social_phone(b.phone), false) or coalesce(nullif(lower(btrim(a.email)), '') = lower(btrim(b.email)), false)
    or coalesce(a.date_of_birth = b.date_of_birth and btrim(a.full_name) <> '' and lower(regexp_replace(btrim(a.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(b.full_name), '\s+', ' ', 'g')), false)
    or skyline_private.friend_usis(a.id) && skyline_private.friend_usis(b.id) $$;
-- Another, older record of the same person.
create or replace function skyline_private.friend_older(f public.enrollment_students, p_before timestamptz) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select exists (select 1 from public.enrollment_students o where o.id <> f.id and o.tenant_id is not distinct from f.tenant_id and o.created_at < p_before
    and (lower(btrim(o.email)) = nullif(lower(btrim(f.email)), '') or public.student_phone_key(o.phone) = public.student_phone_key(f.phone)
      or (o.date_of_birth = f.date_of_birth and btrim(f.full_name) <> '' and lower(regexp_replace(btrim(o.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(f.full_name), '\s+', ' ', 'g')))
      or (cardinality(skyline_private.friend_usis(f.id)) > 0 and (upper(btrim(o.details->>'usi_number')) = any (skyline_private.friend_usis(f.id))
        -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        or exists (select 1 from public.application_usi x join public.enrollment_applications a on a.id = x.application_id where a.student_id = o.id and upper(btrim(x.usi)) = any (skyline_private.friend_usis(f.id))))))) $$;

-- ------------------------------------------------------------------ the state of one friend
create or replace function skyline_private.friend_end(p_id uuid, p_state text, p_reason text, p_words text default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; begin
  select * into i from public.friend_invites where id = p_id for update;
  if i.id is null or i.state in ('used', 'no_credit', 'cancelled', 'ended') then return; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  update public.finance_approvals set status = 'cancelled' where subject_type = 'friend_credit' and subject_id = i.id and status in ('pending', 'waiting');
  -- part of it was already used: that part stays used, only the rest ends
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  update public.friend_invites set state = case when i.used_cents > 0 then 'used' else p_state end, reason = p_reason, reason_words = p_words, dropped_cents = case when i.state = 'approved' then i.amount_cents - i.used_cents else 0 end where id = i.id;
  perform skyline_private.friend_log(i.tenant_id, i.id, p_state, coalesce(p_words, p_reason)); end $$;

-- Uses an approved credit on the student's next unpaid bills: never below $0, the rest waits for the next bill.
create or replace function skyline_private.friend_apply(p_id uuid) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; v public.student_invoices; v_amt bigint; v_note uuid; v_done integer := 0; v_quiet text; begin
  select * into i from public.friend_invites where id = p_id for update;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if i.id is null or i.state <> 'approved' or not skyline_private.friend_is_on(i.tenant_id) then return 0; end if;
  for v in select x.* from public.student_invoices x where x.student_id = i.inviter_id and x.tenant_id is not distinct from i.tenant_id and x.kind is not null and x.source = 'manual' and not x.is_void and x.balance_cents > 0
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      and not x.initial_fee and not exists (select 1 from public.finance_fee_charges f where f.invoice_id = x.id and (f.waiver_pending or f.status <> 'charged')) order by x.due_date nulls last, x.invoice_number, x.id for update loop
    select * into v from public.student_invoices where id = v.id;
    v_amt := least(i.amount_cents - i.used_cents, v.balance_cents, public.finance_credit_note_creditable(v.id));
    continue when v_amt <= 0;
    -- a student with no application on file gets the credit note message in the portal only (the email queue needs an application)
    v_quiet := coalesce(current_setting('skyline.scholarship_quiet', true), '');
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if not exists (select 1 from public.intake_enrolments e where e.id = v.intake_enrolment_id and e.application_id is not null) then perform set_config('skyline.scholarship_quiet', 'on', true); end if;
    v_note := public.finance_credit_auto(v.id, 'reduction', v_amt, 'Bring a friend credit', 'friend_credit', i.id);
    perform set_config('skyline.scholarship_quiet', v_quiet, true);
    insert into public.friend_credit_uses(tenant_id, invite_id, credit_note_id, invoice_id, enrolment_id, amount_cents, left_cents, at)
      select i.tenant_id, i.id, v_note, v.id, v.intake_enrolment_id, v_amt, v.balance_cents - v_amt, a.created_at from public.finance_credit_applications a where a.credit_note_id = v_note;
    update public.friend_invites set used_cents = used_cents + v_amt::integer, state = case when used_cents + v_amt >= amount_cents then 'used' else state end where id = i.id returning * into i;
    perform skyline_private.friend_log(i.tenant_id, i.id, 'used', v.invoice_number, null, v_amt::integer); v_done := v_done + 1;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    begin if v.intake_enrolment_id is not null then perform public.payment_request_refresh(v.intake_enrolment_id); end if; exception when others then raise warning 'friend credit %: pay link not renewed: %', i.id, sqlerrm; end;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    exit when i.state <> 'approved';
  end loop;
  return v_done; end $$;

-- Finds the friend's student record: joined to the first student who invited them; a second row for the same friend never counts.
create or replace function skyline_private.friend_attach(p_id uuid, p_student uuid) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; o public.friend_invites; begin
  select * into i from public.friend_invites where id = p_id for update; if i.id is null or i.friend_student_id is not null then return p_id; end if;
  if p_student = i.inviter_id then perform skyline_private.friend_end(i.id, 'no_credit', 'self'); return i.id; end if;
  select * into o from public.friend_invites x where x.friend_student_id = p_student and x.id <> i.id and x.tenant_id is not distinct from i.tenant_id and x.state <> 'no_credit' for update;
  if o.id is null then
    update public.friend_invites set friend_student_id = p_student where id = i.id; return i.id; end if;
  if o.joined_at <= i.joined_at or o.state not in ('waiting', 'ready') then
    if o.inviter_id = i.inviter_id and i.used_cents = 0 then delete from public.friend_invites where id = i.id; return o.id; end if;
    update public.friend_invites set friend_student_id = p_student, state = 'no_credit', reason = 'other_first' where id = i.id; return i.id; end if;
  -- this one is older: it is the one that counts
  if o.inviter_id = i.inviter_id then delete from public.friend_invites where id = o.id;
  else update public.friend_invites set state = 'no_credit', reason = 'other_first' where id = o.id; end if;
  update public.friend_invites set friend_student_id = p_student where id = i.id; return i.id; end $$;

create or replace function skyline_private.friend_refresh(p_id uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; s public.friend_settings; f public.enrollment_students; me public.enrollment_students; l public.social_leads; v_id uuid; v_app public.enrollment_applications; v_enr public.intake_enrolments;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  v_att boolean := false; v_paid boolean := false; v_agent boolean; v_local boolean; v_known boolean := false; v_lost text; v_stage text; v_year integer := extract(year from skyline_private.friend_today()); begin
  select * into i from public.friend_invites where id = p_id for update; if i.id is null then return; end if;
  s := skyline_private.friend_cfg(i.tenant_id); if not s.enabled then return; end if;
  select * into me from public.enrollment_students where id = i.inviter_id;
  if i.friend_student_id is null and i.lead_id is not null then
    select * into l from public.social_leads where id = i.lead_id;
    select x.id into v_id from public.enrollment_students x where x.tenant_id is not distinct from i.tenant_id and l.phone is not null
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      and (public.student_phone_key(x.phone) = public.student_phone_key(l.phone) or skyline_private.social_phone(x.phone) = l.phone) order by x.created_at limit 1;
    if v_id is not null then v_id := skyline_private.friend_attach(i.id, v_id); select * into i from public.friend_invites where id = v_id for update; if i.id is null then return; end if; end if; end if;
  if i.friend_student_id is not null then
    select * into f from public.enrollment_students where id = i.friend_student_id;
    -- the phone given later in the application can show that an earlier invite already had this friend
    if i.state in ('waiting', 'ready') and f.phone is not null then
      select x.id into v_id from public.friend_invites x where x.id <> i.id and x.friend_student_id is null and x.tenant_id is not distinct from i.tenant_id and x.joined_at < i.joined_at
        -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        and x.phone_hash = skyline_private.social_hash(skyline_private.social_phone(f.phone)) order by x.joined_at limit 1;
      if v_id is not null then
        if (select x.inviter_id from public.friend_invites x where x.id = v_id) = i.inviter_id then delete from public.friend_invites where id = i.id; update public.friend_invites set friend_student_id = f.id where id = v_id and state <> 'no_credit';
        else update public.friend_invites set state = 'no_credit', reason = 'other_first' where id = i.id; update public.friend_invites set friend_student_id = f.id where id = v_id and state <> 'no_credit'; end if;
        perform skyline_private.friend_refresh(v_id); return; end if; end if;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    select * into v_app from public.enrollment_applications a where a.student_id = f.id and a.submitted_at is not null and a.status not in ('draft', 'rejected', 'withdrawn') order by a.submitted_at limit 1;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    select * into v_enr from public.intake_enrolments e where e.student_id = f.id and e.status in ('active', 'deferred', 'suspended', 'completed') order by e.enrolled_on, e.id limit 1;
    v_att := skyline_private.friend_attended(f.id); v_paid := skyline_private.friend_first_fee(f.id);
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    v_lost := case when exists (select 1 from public.payments p where p.student_id = f.id and (p.status = 'refunded' or coalesce(p.amount_refunded_cents, 0) > 0)) then 'refunded'
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      when exists (select 1 from public.intake_enrolments e where e.student_id = f.id) and not exists (select 1 from public.intake_enrolments e where e.student_id = f.id and e.status <> 'withdrawn') then 'left' end;
    v_known := f.created_at < i.joined_at or skyline_private.friend_older(f, i.joined_at);
  end if;
  v_agent := coalesce(i.said_agent, false) or (f.id is not null and skyline_private.friend_has_agent(f.id));
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  v_local := case when f.residency_status is not null then skyline_private.friend_local(f.residency_status) when s.who = 'all' then true end;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  v_stage := case when v_att and v_enr.id is not null then 'started' when v_enr.id is not null then 'enrolled' when v_app.id is not null then 'applied' else 'joined' end;
  update public.friend_invites set stage = v_stage, application_id = v_app.id, enrolment_id = v_enr.id, refreshed_at = now(),
    checks = jsonb_build_object('started', v_att and v_enr.id is not null, 'paid', v_paid, 'noAgent', not v_agent, 'notBefore', not v_known and coalesce(i.reason, '') not in ('known', 'other_first', 'self'), 'local', v_local) where id = i.id returning * into i;
  if i.state in ('waiting', 'ready') then
    if f.id is not null and skyline_private.friend_same(f, me) then perform skyline_private.friend_end(i.id, 'no_credit', 'self'); return; end if;
    if v_known then perform skyline_private.friend_end(i.id, 'no_credit', 'known'); return; end if;
    if v_agent then perform skyline_private.friend_end(i.id, 'no_credit', 'agent'); return; end if;
    if s.who <> 'all' and v_local is false then perform skyline_private.friend_end(i.id, 'no_credit', 'overseas'); return; end if;
    if v_lost is not null then perform skyline_private.friend_end(i.id, 'cancelled', v_lost); return; end if;
    if not skyline_private.friend_current(i.inviter_id) then perform skyline_private.friend_end(i.id, 'ended', 'student_left'); return; end if;
    if skyline_private.friend_insider(i.inviter_id) then perform skyline_private.friend_end(i.id, 'no_credit', 'insider'); return; end if;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if v_stage = 'started' and v_paid and coalesce(v_local, false) then
      if i.state = 'waiting' then
        perform pg_advisory_xact_lock(hashtextextended('friend_year' || i.inviter_id::text, 0));
        -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        if (select count(*) from public.friend_invites x where x.inviter_id = i.inviter_id and x.counted_year = v_year and x.id <> i.id and x.state not in ('no_credit', 'cancelled')) >= s.max_per_year then
          -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
          perform skyline_private.friend_end(i.id, 'no_credit', 'limit'); return; end if;
        update public.friend_invites set state = 'ready', ready_at = now(), counted_year = v_year where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'ready'); end if;
    elsif i.state = 'ready' then update public.friend_invites set state = 'waiting', ready_at = null, counted_year = null where id = i.id; end if;
    return; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if i.state in ('finance', 'approved') then
    if v_lost is not null or not v_paid then
      if i.used_cents > 0 then update public.friend_invites set look_reason = coalesce(v_lost, 'unpaid'), look_at = now() where id = i.id and look_at is null; end if;
      perform skyline_private.friend_end(i.id, 'cancelled', coalesce(v_lost, 'unpaid')); return; end if;
    if not skyline_private.friend_current(i.inviter_id) then perform skyline_private.friend_end(i.id, 'ended', 'student_left'); return; end if;
  elsif i.state = 'used' and i.look_at is null and (v_lost is not null or not v_paid) then
    -- the money was already taken off a bill: an Admin is told, nothing is taken back
    update public.friend_invites set look_reason = coalesce(v_lost, 'unpaid'), look_at = now() where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'look', coalesce(v_lost, 'unpaid'));
  end if; end $$;

-- ------------------------------------------------------------------ the public friend page
create or replace function skyline_private.friend_link(p_code text) returns public.friend_links language sql stable security definer set search_path = public, pg_temp as $$
  select k.* from public.friend_links k where k.code = upper(btrim(coalesce(p_code, ''))) and k.tenant_id is not distinct from public.tenant_current() and skyline_private.friend_is_on(k.tenant_id)
    and skyline_private.friend_current(k.student_id) and not skyline_private.friend_insider(k.student_id) $$;
create or replace function skyline_private.friend_first(p_student uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select coalesce(nullif(split_part(btrim(s.full_name), ' ', 1), ''), 'A student') from public.enrollment_students s where s.id = p_student $$;
create or replace function skyline_private.friend_wording(p_first text) returns text language sql immutable set search_path = public, pg_temp as $$
  select 'SLIT can call or text me. I know ' || p_first || ' may get money off their fees if I join.' $$;
create or replace function public.friend_page(p_code text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare k public.friend_links; v_first text; begin
  k := skyline_private.friend_link(p_code); if k.id is null then return jsonb_build_object('open', false); end if; v_first := skyline_private.friend_first(k.student_id);
  return jsonb_build_object('open', true, 'firstName', v_first, 'wording', skyline_private.friend_wording(v_first), 'courses', skyline_private.social_open_courses(), 'rememberDays', (select s.remember_days from public.friend_settings s where s.tenant_id is not distinct from k.tenant_id)); end $$;

create or replace function skyline_private.friend_add(k public.friend_links, p_first text, p_phone text, p_lead uuid, p_course text, p_local boolean, p_agent boolean, p_reason text, p_joined timestamptz, p_student uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.friend_settings := skyline_private.friend_cfg(k.tenant_id); v uuid; v_why text := p_reason; begin
  if v_why is null and coalesce(p_agent, false) then v_why := 'agent'; end if;
  if v_why is null and p_local is false and s.who <> 'all' then v_why := 'overseas'; end if;
  insert into public.friend_invites(tenant_id, inviter_id, lead_id, first_name, phone_hash, course_id, said_local, said_agent, joined_at, friend_student_id, state, reason, joined_amount_cents, amount_cents)
  values (k.tenant_id, k.student_id, p_lead, left(split_part(btrim(p_first), ' ', 1), 60), skyline_private.social_hash(p_phone), p_course, p_local, p_agent, p_joined, p_student, case when v_why is null then 'waiting' else 'no_credit' end, v_why, s.amount_cents, s.amount_cents) returning id into v;
  perform skyline_private.friend_log(k.tenant_id, v, 'joined', coalesce(v_why, ''), null, s.amount_cents); return v; end $$;

-- The friend page's form (called by the social-enquiry function after the human check). The answer is the same for a new or a known number.
create or replace function public.friend_join(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare k public.friend_links := skyline_private.friend_link(p->>'code'); v_tenant uuid := public.tenant_current(); v_name text := btrim(coalesce(p->>'name', '')); v_phone text := skyline_private.social_phone(p->>'phone'); v_course text := nullif(p->>'courseId', '');
  me public.enrollment_students; v_hash text; v_lead uuid; v_why text; v_stopped boolean; begin
  if k.id is null then raise exception 'This page is not open.' using errcode = 'P0002'; end if;
  if length(v_name) < 2 or length(v_name) > 120 or v_name ~ '[<>]|https?:' then raise exception 'Write your name.' using errcode = '22023'; end if;
  if v_phone is null then raise exception 'Write your mobile number.' using errcode = '22023'; end if;
  if coalesce(p->>'local', '') not in ('true', 'false') then raise exception 'Tell us if you are an Australian citizen or permanent resident.' using errcode = '22023'; end if;
  if coalesce(p->>'agent', '') not in ('true', 'false') then raise exception 'Tell us if you have an agent.' using errcode = '22023'; end if;
  if (p->>'consent') is distinct from 'true' then raise exception 'Tick the box so we may contact you.' using errcode = '22023'; end if;
  if v_course is not null and not skyline_private.social_course_open(v_course) then v_course := null; end if;
  if not public.guest_rate_hit('friend:' || k.id::text, 20, 86400) then raise exception 'This link was used too many times today. Please try again tomorrow.' using errcode = '22023'; end if;
  v_hash := skyline_private.social_hash(v_phone);
  -- one number a few times a day at most; the answer stays the same
  if not public.guest_rate_hit('friend:' || v_hash, 5, 86400) then return jsonb_build_object('ok', true); end if;
  perform pg_advisory_xact_lock(hashtextextended('friend_join' || v_hash, 0));
  select * into me from public.enrollment_students where id = k.student_id;
  v_why := case when skyline_private.social_phone(me.phone) = v_phone then 'self'
    when exists (select 1 from public.friend_invites x where x.tenant_id is not distinct from v_tenant and x.phone_hash = v_hash and x.inviter_id <> k.student_id) then 'other_first'
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    when exists (select 1 from public.enrollment_students x where x.tenant_id is not distinct from v_tenant and (public.student_phone_key(x.phone) = public.student_phone_key(v_phone) or skyline_private.social_phone(x.phone) = v_phone))
      or exists (select 1 from public.social_leads x where x.tenant_id is not distinct from v_tenant and x.erased_at is null and x.phone = v_phone) then 'known' end;
  v_stopped := skyline_private.social_stopped(v_tenant, v_phone, null);
  select x.lead into v_lead from skyline_private.social_lead_put(v_tenant, v_name, v_phone, null, jsonb_build_object('courseId', v_course, 'platform', 'website'), null) x;
  -- somebody who said stop stays stopped: another person could have typed their number here
  if not v_stopped then perform skyline_private.social_consent_given(v_lead, 'form', skyline_private.friend_wording(skyline_private.friend_first(k.student_id))); end if;
  perform skyline_private.social_lead_note(v_lead, 'enquired', 'Bring a friend');
  update public.social_leads set waiting_since = coalesce(waiting_since, now()), last_contact_at = now(), updated_at = now() where id = v_lead;
  if not exists (select 1 from public.friend_invites x where x.inviter_id = k.student_id and x.phone_hash = v_hash) then
    perform skyline_private.friend_add(k, v_name, v_phone, v_lead, v_course, (p->>'local')::boolean, (p->>'agent')::boolean, v_why, now(), null); end if;
  return jsonb_build_object('ok', true); end $$;

-- The code the browser kept from the link, sent as the enrolment form's referral code. It never stops anybody from enrolling.
create or replace function skyline_private.friend_signup(p_student uuid, p_code text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare k public.friend_links := skyline_private.friend_link(p_code); s public.enrollment_students; i public.friend_invites; v_phone text; v_why text; begin
  if k.id is null or p_student is null then return; end if;
  select * into s from public.enrollment_students where id = p_student; if s.id is null or s.tenant_id is distinct from k.tenant_id then return; end if;
  if exists (select 1 from public.friend_invites x where x.friend_student_id = s.id and x.inviter_id = k.student_id) then return; end if;
  v_phone := skyline_private.social_phone(s.phone);
  perform pg_advisory_xact_lock(hashtextextended('friend_join' || coalesce(skyline_private.social_hash(v_phone), s.id::text), 0));
  -- the friend already filled in the page of this student: the same phone, or the same full name
  select x.* into i from public.friend_invites x left join public.social_leads l on l.id = x.lead_id where x.inviter_id = k.student_id and x.friend_student_id is null
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    and (x.phone_hash = skyline_private.social_hash(v_phone) or lower(regexp_replace(btrim(l.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(s.full_name), '\s+', ' ', 'g'))) order by (x.phone_hash = skyline_private.social_hash(v_phone)) desc nulls last, x.joined_at limit 1;
  if i.id is not null then if i.state <> 'no_credit' then perform skyline_private.friend_attach(i.id, s.id); end if; return; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if skyline_private.friend_same(s, (select x from public.enrollment_students x where x.id = k.student_id)) then v_why := 'self';
  elsif exists (select 1 from public.friend_invites x where x.tenant_id is not distinct from k.tenant_id and (x.friend_student_id = s.id or x.phone_hash = skyline_private.social_hash(v_phone))) then v_why := 'other_first';
  elsif s.created_at < now() then v_why := 'known'; end if;
  perform skyline_private.friend_add(k, s.full_name, v_phone, null, null, null, null, v_why, now(), s.id);
exception when others then raise warning 'bring a friend: the code was not kept: %', sqlerrm; end $$;

-- The existing sign-up functions take the friend code in the referral code they already have (an agency's code works as before).
do $p$ declare d text; a text; n text; begin
  d := pg_get_functiondef('public.portal_self_register(text,jsonb)'::regprocedure);
  if d !~ 'friend_signup' then
    a := 'v_details jsonb; v_code text; v_conflict text;'; n := a || ' v_friend text;';
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'portal_self_register changed: connect the friend code by hand (1)'; end if; d := replace(d, a, n);
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    a := ' if p_kind = ''student'' then' || E'\n'; n := a || E'  -- BRING-A-FRIEND: a student''s own invite code is kept for the friend record; the friend enrols directly.\n  if v_ref ~* ''^BF[0-9A-F]{10}$'' and not exists (select 1 from public.agencies where lower(code) = lower(v_ref)) then v_friend := v_ref; v_ref := ''''; end if;\n';
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'portal_self_register changed: connect the friend code by hand (2)'; end if; d := replace(d, a, n);
    a := '  if inv.id is not null then' || E'\n' || '   if inv.student_id is distinct from s.id then'; n := E'  if v_friend is not null then perform skyline_private.friend_signup(s.id, v_friend); end if;\n' || a;
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'portal_self_register changed: connect the friend code by hand (3)'; end if; d := replace(d, a, n);
    execute d; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  d := pg_get_functiondef('public.portal_self_enrol_complete(jsonb)'::regprocedure);
  if d !~ 'friend_signup' then
    a := 'v_details jsonb; v_linked boolean := false;'; n := a || ' v_friend text;';
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'portal_self_enrol_complete changed: connect the friend code by hand (1)'; end if; d := replace(d, a, n);
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    a := ' if v_uid is null then raise exception ''Sign in required'' using errcode = ''42501''; end if;' || E'\n'; n := a || E' if v_ref ~* ''^BF[0-9A-F]{10}$'' and not exists (select 1 from public.agencies where lower(code) = lower(v_ref)) then v_friend := v_ref; v_ref := ''''; end if; -- BRING-A-FRIEND\n';
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'portal_self_enrol_complete changed: connect the friend code by hand (2)'; end if; d := replace(d, a, n);
    a := ' select * into p from public.portal_profiles where auth_user_id = v_uid;' || E'\n'; n := E' if v_friend is not null then perform skyline_private.friend_signup(s.id, v_friend); end if;\n' || a;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'portal_self_enrol_complete changed: connect the friend code by hand (3)'; end if; d := replace(d, a, n);
    execute d; end if; end $p$;

-- ------------------------------------------------------------------ the student's screen
create or replace function public.friend_state() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare w record; v_on boolean := skyline_private.friend_is_on(public.tenant_current()); begin
  select * into w from skyline_private.friend_who();
  if not v_on then return jsonb_build_object('on', false, 'role', case when w.role in ('admin', 'rto') then w.role end, 'canSwitch', coalesce(w.role = 'admin', false)); end if;
  return jsonb_build_object('on', true, 'role', w.role, 'canSwitch', coalesce(w.role = 'admin', false), 'waiting', case when w.role in ('admin', 'rto') then
    (select count(*) from public.friend_invites i where i.tenant_id is not distinct from public.tenant_current() and (i.state = 'ready' or (i.look_at is not null and i.looked_at is null))) end); end $$;

create or replace function public.friend_mine() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.friend_need_student(); v_tenant uuid := public.tenant_current(); s public.friend_settings := skyline_private.friend_cfg(v_tenant); k public.friend_links; r record; v public.student_invoices; begin
  select * into k from public.friend_links where student_id = v_me;
  if k.id is null then insert into public.friend_links(tenant_id, student_id) values (v_tenant, v_me) on conflict (student_id) do nothing; select * into k from public.friend_links where student_id = v_me; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  for r in select id from public.friend_invites where inviter_id = v_me and state in ('waiting', 'ready', 'finance', 'approved') order by joined_at loop perform skyline_private.friend_refresh(r.id); end loop;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select x.* into v from public.student_invoices x where x.student_id = v_me and x.kind is not null and not x.is_void and x.balance_cents > 0 order by x.due_date nulls last, x.invoice_number limit 1;
  return jsonb_build_object('code', k.code, 'firstName', skyline_private.friend_first(v_me), 'amountCents', s.amount_cents, 'friends', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'firstName', i.first_name,
      -- a friend SLIT already knew looks like any new friend, so nobody can find out here who SLIT knows
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      'stage', case when i.reason in ('self', 'known', 'other_first') then 'joined' else i.stage end, 'amountCents', i.amount_cents, 'usedCents', i.used_cents,
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      'credit', case when i.reason in ('self', 'known', 'other_first') or i.state = 'waiting' then 'later' when i.state in ('ready', 'finance') then 'checking' when i.state in ('approved', 'used') then i.state else 'none' end) order by i.joined_at desc) from public.friend_invites i where i.inviter_id = v_me), '[]'),
    'savings', jsonb_build_object('savedCents', (select coalesce(sum(used_cents), 0) from public.friend_invites where inviter_id = v_me),
      'waitingCents', (select coalesce(sum(amount_cents), 0) from public.friend_invites where inviter_id = v_me and state in ('ready', 'finance')),
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      'restCents', (select coalesce(sum(amount_cents - used_cents), 0) from public.friend_invites where inviter_id = v_me and state = 'approved'),
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      'next', case when v.id is not null then jsonb_build_object('number', v.invoice_number, 'dueDate', v.due_date, 'totalCents', v.total_cents, 'toPayCents', v.balance_cents,
        'creditCents', (select coalesce(sum(u.amount_cents), 0) from public.friend_credit_uses u where u.invoice_id = v.id)) end)); end $$;

-- ------------------------------------------------------------------ staff
create or replace function skyline_private.friend_tidy(p_tenant uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; begin
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  for r in select id from public.friend_invites where tenant_id is not distinct from p_tenant and (state in ('waiting', 'ready', 'finance', 'approved') or (state = 'used' and look_at is null)) and coalesce(refreshed_at, '-infinity') < now() - interval '1 minute' order by refreshed_at nulls first limit 200 loop
    perform skyline_private.friend_refresh(r.id); end loop; end $$;
create or replace function skyline_private.friend_row(i public.friend_invites) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', i.id, 'name', coalesce(f.full_name, nullif(l.name, 'Removed'), i.first_name), 'phone', coalesce(l.phone, f.phone), 'mayContact', case when l.id is not null then skyline_private.social_can_contact(l) end, 'leadId', l.id,
    'inviterId', i.inviter_id, 'inviter', s.full_name, 'inviterNumber', s.student_number, 'friendStudentId', i.friend_student_id, 'course', (select c.code || ' ' || c.name from public.cms_courses c where c.id = i.course_id), 'joinedAt', i.joined_at,
    'stage', i.stage, 'state', i.state, 'reason', i.reason, 'reasonWords', i.reason_words, 'checks', i.checks, 'joinedAmountCents', i.joined_amount_cents, 'amountCents', i.amount_cents, 'usedCents', i.used_cents, 'droppedCents', i.dropped_cents,
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    'readyAt', i.ready_at, 'approvedAt', i.approved_at, 'lookReason', case when i.look_at is not null and i.looked_at is null then i.look_reason end, 'lookedBy', i.looked_by_name, 'lookedAt', i.looked_at)
  from public.enrollment_students s left join public.social_leads l on l.id = i.lead_id left join public.enrollment_students f on f.id = i.friend_student_id where s.id = i.inviter_id $$;
create or replace function public.friend_list() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin perform skyline_private.friend_need_staff(false); perform skyline_private.friend_tidy(public.tenant_current());
  return coalesce((select jsonb_agg(skyline_private.friend_row(i) order by i.joined_at desc) from (select * from public.friend_invites x where x.tenant_id is not distinct from public.tenant_current() order by x.joined_at desc limit 1000) i), '[]'); end $$;
create or replace function public.friend_get(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; begin perform skyline_private.friend_need_staff(false);
  perform 1 from public.friend_invites where id = p_id and tenant_id is not distinct from public.tenant_current(); if not found then raise exception 'That friend is not here any more.' using errcode = 'P0002'; end if;
  perform skyline_private.friend_refresh(p_id); select * into i from public.friend_invites where id = p_id; if i.id is null then raise exception 'That friend is not here any more.' using errcode = 'P0002'; end if;
  return skyline_private.friend_row(i) || jsonb_build_object('history', coalesce((select jsonb_agg(jsonb_build_object('what', h.what, 'words', h.words, 'oldCents', h.old_cents, 'newCents', h.new_cents, 'by', h.by_name, 'at', h.at) order by h.id desc) from public.friend_history h where h.invite_id = i.id), '[]'),
    'uses', coalesce((select jsonb_agg(jsonb_build_object('note', n.number, 'invoice', v.invoice_number, 'amountCents', u.amount_cents, 'at', u.at) order by u.at) from public.friend_credit_uses u join public.finance_credit_notes n on n.id = u.credit_note_id join public.student_invoices v on v.id = u.invoice_id where u.invite_id = i.id), '[]'),
    'approvals', public.finance_approval_json('friend_credit', i.id)); end $$;

create or replace function skyline_private.friend_take(p_id uuid) returns public.friend_invites language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; begin
  perform skyline_private.friend_need_staff(true); perform skyline_private.friend_need_write();
  select * into i from public.friend_invites where id = p_id and tenant_id is not distinct from public.tenant_current() for update; if i.id is null then raise exception 'That friend is not here any more.' using errcode = 'P0002'; end if;
  perform skyline_private.friend_refresh(i.id); select * into i from public.friend_invites where id = p_id; if i.id is null then raise exception 'That friend is not here any more.' using errcode = 'P0002'; end if; return i; end $$;
create or replace function public.friend_credit_amount(p_id uuid, p_amount text, p_reason text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; v integer; begin
  i := skyline_private.friend_take(p_id); v := skyline_private.friend_cents(p_amount);
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason.' using errcode = '22023'; end if;
  if i.state not in ('waiting', 'ready') then raise exception 'This credit cannot be changed any more.' using errcode = '22023'; end if;
  if v <> i.amount_cents then update public.friend_invites set amount_cents = v where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'amount', p_reason, i.amount_cents, v); end if;
  return public.friend_get(i.id); end $$;
-- Approve: the Admin says the checks are right, then the finance approver of credit notes decides (the same role as before, never fewer steps).
create or replace function public.friend_credit_decide(p_id uuid, p_decision text, p_reason text default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; v_who text := coalesce((select u.name from public.cms_users u where u.auth_user_id = auth.uid()), 'Admin'); begin
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if p_decision is null or p_decision not in ('approve', 'no') then raise exception 'Choose Approve or No credit.' using errcode = '22023'; end if;
  i := skyline_private.friend_take(p_id);
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if p_decision = 'approve' then
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if i.state in ('finance', 'approved', 'used') then return public.friend_get(i.id); end if;
    if i.state <> 'ready' then raise exception 'This credit is not ready. The friend must start class and pay the first fee.' using errcode = '22023'; end if;
    update public.friend_invites set state = 'finance', decided_by_name = v_who where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'asked', p_reason);
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    perform public.finance_approval_request('friend_credit', i.id, 'approve', public.finance_credit_note_roles('reduction'), format('Bring a friend credit %s for %s: %s started class and paid the first fee', public.payment_money(i.amount_cents),
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      (select s.full_name from public.enrollment_students s where s.id = i.inviter_id), i.first_name), '/admin/friends?tab=credits&open=' || i.id);
  else
    if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason.' using errcode = '22023'; end if;
    if i.state = 'no_credit' then return public.friend_get(i.id); end if;
    if i.state not in ('waiting', 'ready', 'finance') then raise exception 'This credit cannot be changed any more.' using errcode = '22023'; end if;
    update public.friend_invites set decided_by_name = v_who where id = i.id; perform skyline_private.friend_end(i.id, 'no_credit', 'admin', left(btrim(p_reason), 500)); end if;
  return public.friend_get(i.id); end $$;
create or replace function public.finance_decided_friend_credit(p_id uuid, p_action text, p_outcome text, p_next_role text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; v_words text; begin
  select * into i from public.friend_invites where id = p_id for update; if i.id is null or i.state <> 'finance' then return; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select a.comments into v_words from public.finance_approvals a where a.subject_type = 'friend_credit' and a.subject_id = i.id and a.decided_at is not null order by a.decided_at desc limit 1;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if p_outcome = 'approved' then
    if not skyline_private.friend_is_on(i.tenant_id) then raise exception 'Bring a friend is switched off.' using errcode = '42501'; end if;
    perform skyline_private.friend_refresh(i.id); select * into i from public.friend_invites where id = p_id; if i.state <> 'finance' then return; end if;
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    update public.friend_invites set state = 'approved', approved_at = now() where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'approved', '', null, i.amount_cents); perform skyline_private.friend_apply(i.id);
  elsif p_outcome = 'returned' then update public.friend_invites set state = 'ready' where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'returned', v_words);
  elsif p_outcome = 'rejected' then perform skyline_private.friend_end(i.id, 'no_credit', 'finance', left(v_words, 500)); end if; end $$;
create or replace function public.friend_looked(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; begin i := skyline_private.friend_take(p_id);
  if i.look_at is not null and i.looked_at is null then update public.friend_invites set looked_at = now(), looked_by_name = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()) where id = i.id; perform skyline_private.friend_log(i.tenant_id, i.id, 'looked'); end if;
  return public.friend_get(i.id); end $$;
-- "The friend said stop": the same stop as every lead (calls, texts and emails together).
create or replace function public.friend_stop(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.friend_invites; begin i := skyline_private.friend_take(p_id);
  if i.lead_id is null then raise exception 'We have no yes to messages from this friend.' using errcode = '22023'; end if;
  perform skyline_private.social_stop_lead(i.lead_id, 'staff', (select u.name from public.cms_users u where u.auth_user_id = auth.uid())); perform skyline_private.friend_log(i.tenant_id, i.id, 'stopped'); return public.friend_get(i.id); end $$;

create or replace function public.friend_settings_get() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.friend_need_staff(false, true); s public.friend_settings := skyline_private.friend_cfg(public.tenant_current()); begin
  return jsonb_build_object('role', v_role, 'canSign', coalesce(public.cms_is_rto_manager(), false), 'on', s.enabled, 'amountCents', s.amount_cents, 'maxPerYear', s.max_per_year, 'who', s.who, 'rememberDays', s.remember_days, 'updatedBy', s.updated_by_name, 'updatedAt', s.updated_at, 'lastRun', s.last_run,
    'confirmation', (select jsonb_build_object('id', c.id, 'fileName', c.file_name, 'signedName', c.signed_name, 'signedAt', c.signed_at) from public.friend_confirmations c where c.tenant_id is not distinct from s.tenant_id order by c.signed_at desc limit 1)); end $$;
create or replace function public.friend_settings_save(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
-- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
declare s public.friend_settings; v_amount integer; v_max text := btrim(coalesce(p->>'maxPerYear', '')); v_days text := btrim(coalesce(p->>'rememberDays', '')); v_who text := coalesce(p->>'who', 'local'); begin
  perform skyline_private.friend_need_staff(true, true); perform skyline_private.friend_need_write(); s := skyline_private.friend_cfg(public.tenant_current());
  v_amount := skyline_private.friend_cents(p->>'amount');
  if v_max !~ '^[0-9]{1,3}$' or v_max::integer not between 1 and 100 then raise exception 'Write how many friends count each year, from 1 to 100.' using errcode = '22023'; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if v_days !~ '^[0-9]{1,3}$' or v_days::integer not between 1 and 365 then raise exception 'Write how many days a link is remembered, from 1 to 365.' using errcode = '22023'; end if;
  if v_who not in ('local', 'all') then raise exception 'Choose who can be invited.' using errcode = '22023'; end if;
  if v_who = 'all' and not exists (select 1 from public.friend_confirmations c where c.tenant_id is not distinct from s.tenant_id) then raise exception 'Overseas friends stay locked until the RTO Manager uploads and signs the written confirmation.' using errcode = '22023'; end if;
  update public.friend_settings set amount_cents = v_amount, max_per_year = v_max::integer, remember_days = v_days::integer, who = v_who, updated_at = now(), updated_by_name = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()) where id = s.id;
  perform skyline_private.friend_log(s.tenant_id, null, 'settings', format('most each year %s, days %s, who %s', v_max, v_days, v_who), s.amount_cents, v_amount); return public.friend_settings_get(); end $$;
create or replace function public.friend_switch(p_on boolean) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.friend_settings; begin
  perform skyline_private.friend_need_staff(true, true); perform skyline_private.friend_need_write(); s := skyline_private.friend_cfg(public.tenant_current());
  if p_on is null then raise exception 'Choose on or off.' using errcode = '22023'; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if p_on and (s.amount_cents is null or s.max_per_year is null) then raise exception 'Save the amount and how many friends count each year first.' using errcode = '22023'; end if;
  if s.enabled <> p_on then update public.friend_settings set enabled = p_on, enabled_at = now(), updated_at = now() where id = s.id; perform skyline_private.friend_log(s.tenant_id, null, case when p_on then 'switched_on' else 'switched_off' end); end if;
  return public.friend_state(); end $$;
-- Only the RTO Manager: the written confirmation for overseas friends, with their typed name.
create or replace function public.friend_confirm_sign(p_file_name text, p_file_type text, p_file text, p_name text, p_agree boolean) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v bytea; begin
  perform skyline_private.friend_need_staff(false, true); perform skyline_private.friend_need_write();
  if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'Only the RTO Manager can sign this.' using errcode = '42501'; end if;
  if p_agree is distinct from true or length(btrim(coalesce(p_name, ''))) < 3 then raise exception 'Tick the box and type your full name to sign.' using errcode = '22023'; end if;
  begin v := decode(coalesce(p_file, ''), 'base64'); exception when others then v := null; end;
  if v is null or octet_length(v) < 100 then raise exception 'Choose the written confirmation file.' using errcode = '22023'; end if;
  if octet_length(v) > 3145728 then raise exception 'The file is too big. Use one under 3 MB.' using errcode = '22023'; end if;
  if not coalesce((p_file_type = 'application/pdf' and substr(v, 1, 4) = '\x25504446'::bytea) or (p_file_type = 'image/png' and substr(v, 1, 4) = '\x89504e47'::bytea) or (p_file_type = 'image/jpeg' and substr(v, 1, 3) = '\xffd8ff'::bytea), false) then raise exception 'Use a PDF, PNG or JPG file.' using errcode = '22023'; end if;
  insert into public.friend_confirmations(tenant_id, file_name, file_type, file, sha256, signed_name, signed_by, signed_by_name)
  values (public.tenant_current(), left(coalesce(nullif(btrim(p_file_name), ''), 'confirmation'), 200), p_file_type, v, encode(sha256(v), 'hex'), left(btrim(p_name), 120), auth.uid(), (select u.name from public.cms_users u where u.auth_user_id = auth.uid()));
  perform skyline_private.friend_log(public.tenant_current(), null, 'confirmation_signed', p_name); return public.friend_settings_get(); end $$;
create or replace function public.friend_confirm_file(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin perform skyline_private.friend_need_staff(false, true);
  return (select jsonb_build_object('name', c.file_name, 'type', c.file_type, 'file', encode(c.file, 'base64')) from public.friend_confirmations c where c.id = p_id and c.tenant_id is not distinct from public.tenant_current()); end $$;

-- ------------------------------------------------------------------ once a day
create or replace function public.friend_tick() returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.friend_settings; r record; v_bad text[]; v_seen integer; v_used integer; v_old integer; v_all text := ''; begin
  for s in select * from public.friend_settings loop
    v_bad := '{}'; v_seen := 0; v_used := 0; v_old := 0;
    if s.enabled then
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      for r in select id from public.friend_invites where tenant_id is not distinct from s.tenant_id and (state in ('waiting', 'ready', 'finance', 'approved') or (state = 'used' and look_at is null)) order by refreshed_at nulls first loop
        begin perform skyline_private.friend_refresh(r.id); v_used := v_used + skyline_private.friend_apply(r.id); v_seen := v_seen + 1; exception when others then v_bad := v_bad || left(sqlerrm, 120); end; end loop; end if;
    -- a friend who never applied: the invite and the details from the friend page are deleted after 12 months (also while switched off)
    for r in select i.id, i.lead_id, i.reason from public.friend_invites i where i.tenant_id is not distinct from s.tenant_id and i.joined_at < now() - interval '12 months' and i.state in ('waiting', 'no_credit', 'cancelled', 'ended') and i.used_cents = 0
        -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        and not exists (select 1 from public.enrollment_applications a where a.student_id = i.friend_student_id and a.submitted_at is not null) and not exists (select 1 from public.intake_enrolments e where e.student_id = i.friend_student_id)
        -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        and not exists (select 1 from public.finance_approvals a where a.subject_type = 'friend_credit' and a.subject_id = i.id) limit 500 loop
      begin
        delete from public.friend_invites where id = r.id;
        -- the lead goes too, only when the friend page made it and no other invite or later contact still needs it
        if r.lead_id is not null and not exists (select 1 from public.friend_invites x where x.lead_id = r.lead_id) and exists (select 1 from public.social_leads l where l.id = r.lead_id and l.application_id is null and l.campaign_id is null and l.post_id is null and l.last_contact_at < now() - interval '12 months')
          and coalesce(r.reason, '') <> 'known' then perform skyline_private.social_lead_forget(r.lead_id); delete from public.social_leads where id = r.lead_id; end if;
        v_old := v_old + 1;
      exception when others then v_bad := v_bad || left(sqlerrm, 120); end; end loop;
    update public.friend_settings set last_run = jsonb_build_object('at', now(), 'checked', v_seen, 'credits', v_used, 'deleted', v_old, 'failed', to_jsonb(v_bad)) where id = s.id;
    v_all := v_all || format('checked %s, credits used %s, deleted %s, failed %s; ', v_seen, v_used, v_old, cardinality(v_bad));
  end loop; return coalesce(nullif(v_all, ''), 'nothing to do'); end $$;

-- ------------------------------------------------------------------ finance: the credit note, its approval, and an unchanged agent commission
alter table public.finance_credit_notes drop constraint if exists finance_credit_notes_source_type_check;
alter table public.finance_credit_notes add constraint finance_credit_notes_source_type_check check (source_type in ('staff', 'fee_waiver', 'fee_reversal', 'write_off', 'scholarship', 'friend_credit'));
do $c$ declare d text; n text; begin
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  select conname, pg_get_constraintdef(oid) into n, d from pg_constraint where conrelid = 'public.finance_approvals'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'subject_type = ANY';
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if n is null then raise exception 'finance_approvals: the subject list was not found'; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if d !~ 'friend_credit' then execute format('alter table public.finance_approvals drop constraint %I', n); execute format('alter table public.finance_approvals add constraint %I %s', n, replace(d, '''plan_template''::text', '''plan_template''::text, ''friend_credit''::text')); end if; end $c$;

-- A friend credit never lowers an agent's commission: the part of a bill it paid counts together with the money received on that bill
-- afterwards; a bill it paid in full counts with the next money received for the same enrolment. Without a friend credit nothing changes.
create or replace function skyline_private.friend_commission_cents(p_allocation uuid) returns bigint language sql stable security definer set search_path = public, pg_temp as $$
  with a as (select * from public.payment_allocations where id = p_allocation and amount_cents > 0)
  select coalesce(sum(round(u.amount_cents::numeric * least(b.before + b.net, u.left_cents) / u.left_cents) - round(u.amount_cents::numeric * least(b.before, u.left_cents) / u.left_cents)), 0)::bigint
  from a join public.friend_credit_uses u on u.invoice_id = a.invoice_id and u.left_cents > 0 and a.created_at > u.at
  cross join lateral (select public.acm_allocation_net_cents(a.id) as net, coalesce((select sum(public.acm_allocation_net_cents(x.id)) from public.payment_allocations x where x.invoice_id = a.invoice_id and x.amount_cents > 0
    and x.created_at > u.at and (x.created_at, x.id) < (a.created_at, a.id)), 0) as before) b $$;
create or replace function public.acm_allocation_components(p_allocation uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.payment_allocations; v jsonb; v_enr uuid; u record; begin
  select * into a from public.payment_allocations where id = p_allocation and amount_cents > 0; if a.id is null then return '[]'::jsonb; end if;
  select x.intake_enrolment_id into v_enr from public.student_invoices x where x.id = a.invoice_id;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if not exists (select 1 from public.friend_credit_uses x where x.enrolment_id = v_enr) then return coalesce(public.acm_invoice_components(a.invoice_id, public.acm_allocation_net_cents(a.id)), '[]'::jsonb); end if;
  if public.acm_allocation_net_cents(a.id) <= 0 then return '[]'::jsonb; end if;
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  v := coalesce(public.acm_invoice_components(a.invoice_id, public.acm_allocation_net_cents(a.id) + skyline_private.friend_commission_cents(a.id)), '[]'::jsonb);
  -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  for u in select x.* from public.friend_credit_uses x where x.enrolment_id = v_enr and x.left_cents = 0 and x.at < a.created_at and a.id = (select y.id from public.payment_allocations y join public.student_invoices i on i.id = y.invoice_id
      -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      where i.intake_enrolment_id = v_enr and y.amount_cents > 0 and y.created_at > x.at and public.acm_allocation_net_cents(y.id) > 0 order by y.created_at, y.id limit 1) loop
    v := v || coalesce(public.acm_invoice_components(u.invoice_id, u.amount_cents), '[]'::jsonb); end loop;
  return coalesce((select jsonb_agg(jsonb_build_object('component', q.c, 'cents', q.n)) from (select e->>'component' c, sum((e->>'cents')::bigint) n from jsonb_array_elements(v) e group by 1) q where q.n <> 0), '[]'::jsonb); end $$;
do $m$ declare d text := pg_get_functiondef('public.acm_receipt_changed(uuid,uuid,uuid)'::regprocedure); a text := 'comps := public.acm_invoice_components(p_invoice, public.acm_allocation_net_cents(o.id));'; begin
  if d !~ 'acm_allocation_components' then
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'acm_receipt_changed changed: use acm_allocation_components by hand'; end if;
    execute replace(d, a, 'comps := public.acm_allocation_components(o.id);'); end if; end $m$;

-- The existing list of things waiting for a person, and the existing system tick.
-- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
do $w$ declare d text := pg_get_functiondef('public.approvals_waiting(boolean)'::regprocedure); a text := '  if skyline_private.social_is_on() and skyline_private.social_person_role() in (''approver'', ''admin'') then'; begin
  if d !~ 'friend_invites' then
    -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'approvals_waiting changed: add the friend credits by hand'; end if;
    execute replace(d, a, $n$  if public.cms_is_admin() and skyline_private.friend_is_on(public.tenant_current()) then
   -- rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
   select coalesce(jsonb_agg(jsonb_build_object('kind', 'friend', 'id', q.id, 'who', (select s.full_name from public.enrollment_students s where s.id = q.inviter_id), 'what', case when q.state = 'ready' then 'Bring a friend credit ' || public.payment_money(q.amount_cents) else 'Bring a friend: a used credit to look at' end, 'at', coalesce(q.look_at, q.ready_at, q.updated_at), 'mine', false, 'link', '/admin/friends?tab=credits&open=' || q.id)), '[]') into x
    from public.friend_invites q where q.tenant_id is not distinct from public.tenant_current() and (q.state = 'ready' or (q.look_at is not null and q.looked_at is null));
   r := r || x;
  end if;
$n$ || a); end if; end $w$;
do $k$ declare d text := pg_get_functiondef('public.system_tick()'::regprocedure); a text := 'when ''student-board'' then public.board_cleanup_tick()::text'; begin
  if d !~ 'friend_tick' then
    if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'system_tick changed: add bring-a-friend by hand'; end if;
    execute replace(d, a, a || E'\n        when ''bring-a-friend'' then public.friend_tick()::text'); end if; end $k$;
-- just after the payment plans write the new bills (20:05 and 20:10 UTC) and before the daily commission run (20:30 UTC)
insert into public.system_tick_tasks(task, kind, at_time) values ('bring-a-friend', 'daily', '20:20') on conflict (task) do nothing;

do $g$ declare f record; begin
  for f in select p.oid::regprocedure::text s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'skyline_private') and (p.proname like 'friend\_%' or p.proname in ('finance_decided_friend_credit', 'acm_allocation_components')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'skyline_private' or f.proname in ('friend_tick', 'finance_decided_friend_credit') then null;
    elsif f.proname in ('friend_join', 'acm_allocation_components') then execute format('grant execute on function %s to service_role', f.s);
    elsif f.proname = 'friend_page' then execute format('grant execute on function %s to anon, authenticated', f.s);
    else execute format('grant execute on function %s to authenticated', f.s); end if; end loop; end $g$;
