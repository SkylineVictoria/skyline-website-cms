-- MULTI-TENANT (owner, 2026-12-31): the ownership helpers a signed-out visitor never needs are no longer theirs to run.
-- rules-register: none who may run six internal helpers; no rule of the system changes.
-- Kept for visitors, because the public website runs them on its own requests: ctx, pre_request, request_host, module_blocks (every request finds its
-- RTO from the web address), file_here, file_new, file_owner (the rules on public pictures and files), words (the RTO's own name in wording) and zone
-- (the RTO's own day). None of them returns a record or a person.
do $m$
declare f regprocedure;
begin
  foreach f in array array['tenancy.here(uuid)', 'tenancy.holiday_shown(uuid)', 'tenancy.may_edit_shared()', 'tenancy.new_owner()', 'tenancy.official_on()', 'tenancy.own_folders()']::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role, tenant_definer, tenant_service', f);
  end loop;
end $m$;
