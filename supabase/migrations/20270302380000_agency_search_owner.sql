-- MULTI-TENANT (rehearsal on real records, 2027-01-02): a search for migration agents can be made before the business is on the list, so it has no
-- agency. The table took its organisation from the agency only: such a search was refused, and earlier ones were shown to nobody. Each search now
-- carries its own organisation: that of its agency, else the one it was made in (rows from before the move: the founding one).
-- rules-register: none whose row it is; the rule "each RTO sees only its own records" is already registered
alter table public.omara_discovery_runs add column if not exists tenant_id uuid;
comment on column public.omara_discovery_runs.tenant_id is 'The organisation that made the search (MULTI-TENANT); never from the browser.';
do $$ begin
  set local session_replication_role = replica;
  update public.omara_discovery_runs r set tenant_id = tenancy.owner_of('public.agencies', 'id', r.agency_id::text) where r.tenant_id is null and r.agency_id is not null;
  set local session_replication_role = origin;
end $$;
select tenancy.make_owned('public.omara_discovery_runs', 'The searches an RTO made, also before the business is on its list');
