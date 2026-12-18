-- AGENCY-BRANCHES (owner 2026-12-18, "Consultants belong to a branch"): an agency has one or more branches (name, address from the
-- address search, phone, email, active). Every agency gets a "Head Office" branch made from its business address (existing agencies
-- now, new agencies when they are added); every consultant (public.agents row of an agency) belongs to exactly one branch of their
-- own agency, the Head Office unless another is chosen; an application records the branch of the consultant who created it, so SLIT
-- staff see agency › branch › consultant. The agency's Global Admin (agency_admin) and SLIT admins manage branches and who is in
-- which; everyone else of the agency only reads them (RLS, as for the agency's other records).
-- rule-policy: technical agency-branches 2026-12-18 owner (AGENCY-BRANCHES): branch membership of consultants; no configurable value.

create table if not exists public.agency_branches (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies(id) on delete cascade,
  name text not null constraint agency_branches_name check (char_length(btrim(name)) between 1 and 120),
  street text, suburb text, state text, postcode text, country text,
  address text,
  place_id text, maps_uri text,
  phone text,
  email text constraint agency_branches_email check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  is_head_office boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
comment on table public.agency_branches is 'AGENCY-BRANCHES: the branches of an agency; one Head Office per agency; every consultant belongs to one branch.';
create unique index if not exists agency_branches_head_uq on public.agency_branches(agency_id) where is_head_office;
create unique index if not exists agency_branches_name_uq on public.agency_branches(agency_id, lower(btrim(name)));
alter table public.agency_branches enable row level security;
revoke all on public.agency_branches from public, anon, authenticated;
grant select on public.agency_branches to authenticated;
grant all on public.agency_branches to service_role;
drop policy if exists agency_branches_read on public.agency_branches;
create policy agency_branches_read on public.agency_branches for select to authenticated
  using (public.portal_is_slit_admin() or public.cms_is_staff() or agency_id = public.portal_agency_id());

-- The Head Office of an agency, made from its business address the first time it is asked for.
create or replace function public.agency_branch_head(p_agency uuid)
returns uuid language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare v uuid; a public.agencies;
begin
  if p_agency is null then return null; end if;
  select id into v from public.agency_branches where agency_id = p_agency and is_head_office;
  if v is not null then return v; end if;
  select * into a from public.agencies where id = p_agency;
  if a.id is null then return null; end if;
  insert into public.agency_branches(agency_id, name, street, suburb, state, postcode, country, address, place_id, maps_uri, phone, email, is_head_office)
  values (a.id, 'Head Office',
    nullif(btrim(a.profile->>'office_street_address'), ''), nullif(btrim(a.profile->>'office_suburb'), ''), nullif(btrim(a.profile->>'office_state'), ''),
    nullif(btrim(a.profile->>'office_postcode'), ''), coalesce(nullif(btrim(a.profile->>'office_country'), ''), nullif(btrim(a.country), '')),
    nullif(btrim(a.address), ''), nullif(a.profile#>>'{google_place,placeId}', ''), nullif(a.profile#>>'{google_place,mapsUri}', ''),
    coalesce(nullif(btrim(a.profile->>'business_phone'), ''), nullif(btrim(a.phone), '')),
    case when btrim(coalesce(a.business_email, '')) ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then lower(btrim(a.business_email)) end,
    true)
  on conflict do nothing;
  select id into v from public.agency_branches where agency_id = p_agency and is_head_office;
  return v;
end $$;
revoke all on function public.agency_branch_head(uuid) from public, anon, authenticated;
grant execute on function public.agency_branch_head(uuid) to service_role;

-- every existing agency gets its Head Office; a new agency gets one when it is added
select public.agency_branch_head(id) from public.agencies;
create or replace function public.agencies_head_office() returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ begin perform public.agency_branch_head(new.id); return new; end $$;
revoke all on function public.agencies_head_office() from public, anon, authenticated;
drop trigger if exists agencies_head_office on public.agencies;
create trigger agencies_head_office after insert on public.agencies for each row execute function public.agencies_head_office();

-- a pending invitation can name the branch the new user joins
alter table public.agency_invitations add column if not exists branch_id uuid references public.agency_branches(id) on delete set null;

-- consultants: one branch each, of their own agency
alter table public.agents add column if not exists branch_id uuid references public.agency_branches(id);
create index if not exists agents_branch_idx on public.agents(branch_id);
create or replace function public.agents_branch_guard() returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare b public.agency_branches;
begin
  if new.business_id is null then new.branch_id := null; return new; end if;
  -- moved to another agency: their old branch does not go with them
  if tg_op = 'UPDATE' and new.business_id is distinct from old.business_id and new.branch_id is not distinct from old.branch_id then new.branch_id := null; end if;
  if new.branch_id is null then
    -- the branch chosen on their invitation, else the Head Office
    select i.branch_id into new.branch_id from public.agency_invitations i
     where i.agency_id = new.business_id and lower(btrim(i.email)) = lower(btrim(coalesce(new.email, ''))) and i.branch_id is not null
     order by i.created_at desc limit 1;
    new.branch_id := coalesce(new.branch_id, public.agency_branch_head(new.business_id));
  end if;
  if tg_op = 'INSERT' or new.branch_id is distinct from old.branch_id then
    select * into b from public.agency_branches where id = new.branch_id;
    if b.agency_id is distinct from new.business_id then
      raise exception 'This branch belongs to another agency.' using errcode = '23514', hint = 'branch_agency';
    end if;
    if not b.is_active then raise exception 'Choose an active branch.' using errcode = '23514', hint = 'branch_inactive'; end if;
  end if;
  return new;
end $$;
revoke all on function public.agents_branch_guard() from public, anon, authenticated;
drop trigger if exists agents_branch_guard on public.agents;
create trigger agents_branch_guard before insert or update of branch_id, business_id, email on public.agents for each row execute function public.agents_branch_guard();
update public.agents a set branch_id = public.agency_branch_head(a.business_id) where a.business_id is not null and a.branch_id is null;
-- No check constraint: the guard trigger gives every consultant of an agency a branch on every write; rows loaded with triggers
-- off (data repairs, test fixtures) are given theirs on their next write.

-- applications: the branch of the consultant who created it, kept even if the consultant moves later
alter table public.enrollment_applications add column if not exists branch_id uuid references public.agency_branches(id) on delete set null;
create or replace function public.application_branch_of(p_agency uuid, p_profile uuid) returns uuid language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select a.branch_id from public.agents a where a.profile_id = p_profile and a.business_id = p_agency limit 1 $$;
revoke all on function public.application_branch_of(uuid, uuid) from public, anon, authenticated;
create or replace function public.application_branch_set() returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
begin
  if new.branch_id is null and new.agency_id is not null then
    new.branch_id := coalesce(public.application_branch_of(new.agency_id, new.assigned_agent_id), public.application_branch_of(new.agency_id, new.created_by));
  end if;
  return new;
end $$;
revoke all on function public.application_branch_set() from public, anon, authenticated;
drop trigger if exists application_branch_set on public.enrollment_applications;
create trigger application_branch_set before insert or update of assigned_agent_id, agency_id on public.enrollment_applications
  for each row execute function public.application_branch_set();
-- existing applications: filled once without running the other triggers of the table (a column of record only)
set local session_replication_role = replica;
update public.enrollment_applications e set branch_id = coalesce(public.application_branch_of(e.agency_id, e.assigned_agent_id), public.application_branch_of(e.agency_id, e.created_by))
 where e.branch_id is null and e.agency_id is not null;
set local session_replication_role = origin;

-- who may manage an agency's branches: a SLIT admin, or the agency's own Global Admin
create or replace function public.agency_branch_can_manage(p_agency uuid) returns boolean language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select coalesce(public.portal_is_slit_admin(), false) or coalesce(public.cms_is_admin(), false)
       or (coalesce(public.portal_is_agency_admin(), false) and public.portal_agency_id() = p_agency) $$;
revoke all on function public.agency_branch_can_manage(uuid) from public, anon;
grant execute on function public.agency_branch_can_manage(uuid) to authenticated;

-- add or change a branch
create or replace function public.agency_branch_save(p_branch uuid, p_agency uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare b public.agency_branches; v_agency uuid; v_id uuid; v_active boolean; v_name text := btrim(coalesce(p_data->>'name', ''));
  v_email text := nullif(lower(btrim(coalesce(p_data->>'email', ''))), '');
  t text := 'x';
begin
  if p_branch is not null then
    select * into b from public.agency_branches where id = p_branch;
    if b.id is null then raise exception 'This branch was not found.' using errcode = 'P0002'; end if;
    v_agency := b.agency_id;
  else
    v_agency := coalesce(p_agency, public.portal_agency_id());
  end if;
  if v_agency is null or not public.agency_branch_can_manage(v_agency) then
    raise exception 'Only the agency''s Global Admin or a SLIT admin can manage its branches.' using errcode = '42501';
  end if;
  if v_name = '' then raise exception 'Enter the branch name.' using errcode = '23514', hint = 'branch_name'; end if;
  if v_email is not null and v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address.' using errcode = '23514', hint = 'branch_email'; end if;
  if exists (select 1 from public.agency_branches x where x.agency_id = v_agency and lower(btrim(x.name)) = lower(v_name) and x.id is distinct from p_branch) then
    raise exception 'This agency already has a branch with this name.' using errcode = '23505', hint = 'branch_name';
  end if;
  v_active := coalesce((p_data->>'isActive')::boolean, coalesce(b.is_active, true));
  if b.id is not null and b.is_active and not v_active then
    if b.is_head_office then raise exception 'The Head Office cannot be switched off.' using errcode = '23514', hint = 'branch_head'; end if;
    if exists (select 1 from public.agents a where a.branch_id = b.id and coalesce(a.status, '') not in ('Inactive', 'Declined')) then
      raise exception 'Move this branch''s consultants to another branch first.' using errcode = '23514', hint = 'branch_in_use';
    end if;
  end if;
  if b.id is null then
    insert into public.agency_branches(agency_id, name, street, suburb, state, postcode, country, address, place_id, maps_uri, phone, email, is_active, updated_by)
    values (v_agency, v_name, nullif(btrim(p_data->>'street'), ''), nullif(btrim(p_data->>'suburb'), ''), nullif(btrim(p_data->>'state'), ''),
      nullif(btrim(p_data->>'postcode'), ''), nullif(btrim(p_data->>'country'), ''), nullif(btrim(p_data->>'address'), ''),
      nullif(btrim(p_data->>'placeId'), ''), nullif(btrim(p_data->>'mapsUri'), ''), nullif(btrim(p_data->>'phone'), ''), v_email, v_active, auth.uid())
    returning id into v_id;
  else
    update public.agency_branches set name = v_name, street = nullif(btrim(p_data->>'street'), ''), suburb = nullif(btrim(p_data->>'suburb'), ''),
      state = nullif(btrim(p_data->>'state'), ''), postcode = nullif(btrim(p_data->>'postcode'), ''), country = nullif(btrim(p_data->>'country'), ''),
      address = nullif(btrim(p_data->>'address'), ''), place_id = nullif(btrim(p_data->>'placeId'), ''), maps_uri = nullif(btrim(p_data->>'mapsUri'), ''),
      phone = nullif(btrim(p_data->>'phone'), ''), email = v_email, is_active = v_active, updated_at = now(), updated_by = auth.uid()
    where id = b.id returning id into v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.agency_branch_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.agency_branch_save(uuid, uuid, jsonb) to authenticated;

-- move a consultant to another branch of their agency
create or replace function public.agent_branch_set(p_agent uuid, p_branch uuid)
returns void language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare a public.agents;
begin
  select * into a from public.agents where id = p_agent;
  if a.id is null then raise exception 'This consultant was not found.' using errcode = 'P0002'; end if;
  if not public.agency_branch_can_manage(a.business_id) then
    raise exception 'Only the agency''s Global Admin or a SLIT admin can move a consultant to another branch.' using errcode = '42501';
  end if;
  if p_branch is null then raise exception 'Choose the branch.' using errcode = '23514', hint = 'branch_required'; end if;
  update public.agents set branch_id = p_branch where id = a.id;
end $$;
revoke all on function public.agent_branch_set(uuid, uuid) from public, anon;
grant execute on function public.agent_branch_set(uuid, uuid) to authenticated;

-- an invitation made in a branch (the Edge Function portal-admin-users calls this when the form names one): the same checks as
-- portal_invitation_create, and the branch must be an active branch of the invitation's agency; nothing is kept when it is not
create or replace function public.portal_invitation_create_in_branch(p_actor uuid, p_agency uuid, p_email text, p_name text, p_role text, p_student uuid, p_branch uuid)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare r jsonb; b public.agency_branches;
begin
  r := public.portal_invitation_create(p_actor, p_agency, p_email, p_name, p_role, p_student);
  if p_branch is null then return r; end if;
  select * into b from public.agency_branches where id = p_branch;
  if b.id is null or b.agency_id is distinct from (r->>'agencyId')::uuid then
    raise exception 'This branch belongs to another agency.' using errcode = '23514', hint = 'branch_agency';
  end if;
  if not b.is_active then raise exception 'Choose an active branch.' using errcode = '23514', hint = 'branch_inactive'; end if;
  update public.agency_invitations set branch_id = b.id where id = (r->>'invitationId')::uuid;
  return r || jsonb_build_object('branchId', b.id);
end $$;
revoke all on function public.portal_invitation_create_in_branch(uuid, uuid, text, text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.portal_invitation_create_in_branch(uuid, uuid, text, text, text, uuid, uuid) to service_role;

select public.admin_view_attach('public.agency_branches'::regclass); -- VIEW-AS-GUARD: writes made in Switch view are logged
