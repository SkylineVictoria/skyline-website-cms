-- MULTI-TENANT: the links between compliance values and policies (compliance_setting_policies, added on main on 2026-12-31) name their RTO before
-- the ownership rules run. Without this the next migration stops: the table points at the key of compliance_settings, which becomes a key per RTO.
-- A link belongs to the RTO of its policy. Safe to run again.
-- rules-register: none whose row it is; the rule "each RTO sees only its own records" is already registered
insert into tenancy.tables(table_name, kind, owner_column, reason) values ('public.compliance_setting_policies', 'owned', 'tenant_id', 'Belongs to one RTO: that of the policy')
on conflict (table_name) do nothing;
alter table public.compliance_setting_policies add column if not exists tenant_id uuid;
do $$ declare b bigint; n bigint; s bigint; a bigint; l bigint; begin
  select count(*), count(*) filter (where tenant_id is null) into b, n from public.compliance_setting_policies;
  set local session_replication_role = replica;
  update public.compliance_setting_policies x set tenant_id = p.tenant_id from public.compliance_policies p where p.id = x.policy_id and x.tenant_id is null;
  get diagnostics s = row_count;
  set local session_replication_role = origin;
  select count(*), count(*) filter (where tenant_id is null) into a, l from public.compliance_setting_policies;
  if a <> b or l <> 0 then raise exception 'Backfill of public.compliance_setting_policies does not add up: % rows before, % after, % without an owner', b, a, l; end if;
  insert into tenancy.backfill_log(table_name, rows_before, without_owner_before, rows_set, rows_after, without_owner_after) values ('public.compliance_setting_policies', b, n, s, a, l);
end $$;
