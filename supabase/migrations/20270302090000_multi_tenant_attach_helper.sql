-- MULTI-TENANT: public.admin_view_attach (every migration with a new table calls it) puts a trigger on a table. Since the handover it ran as the
-- organisations' role, which owns no table, so calling it again for an existing table failed. It runs as the owner of the tables again and only
-- the system may call it; it reads and returns no record.
-- rules-register: none a helper of the migrations; no rule changes
insert into tenancy.bypass_functions(function_name, reason) values ('public.admin_view_attach', 'puts a trigger on a table during a migration; reads no record; callable by the system only') on conflict (function_name) do nothing;
alter function public.admin_view_attach(regclass) owner to postgres;
revoke all on function public.admin_view_attach(regclass) from public, anon, authenticated, service_role;
