-- Rehearse a temporary fail-closed disable, then restore the captured definition.
-- Never drop the RPC or data. Transaction rolls back all rehearsal changes.
begin;
-- Hosted guard: test suites run on a local stack only (set skyline.allow_hosted = on in the session to override; see scripts/lab/hosted-guard.mjs).
do $hosted_guard$ begin if (select system_identifier from pg_control_system()) = 7692130048193495360 and coalesce(current_setting('skyline.allow_hosted', true), '') <> 'on' then raise exception 'Refusing to run a test suite on the hosted project (xcpydisstlvtvcsqnjob); set skyline.allow_hosted = on to override.'; end if; end $hosted_guard$;
-- One database, many RTOs: this suite's made-up records, staff and files belong to SLIT, also those written with the triggers off; pg_temp.rto('<id>') names another RTO for the lines after it, pg_temp.rto('') none (each row then follows its parent), pg_temp.rto() goes back to SLIT. All of it is rolled back.
do $one_rto$ declare r record; begin perform set_config('zz.slit', (select id::text from public.tenants where is_founding), true); perform set_config('app.tenant_id', current_setting('zz.slit'), true); for r in select tgrelid::regclass c, tgname from pg_trigger where tgfoid in ('tenancy.guard'::regproc, 'tenancy.person_link'::regproc, 'tenancy.person_member'::regproc, 'tenancy.agency_link'::regproc) loop execute format('alter table %s enable always trigger %I', r.c, r.tgname); end loop; end $one_rto$;
create function pg_temp.rto(p text default null) returns void language sql as $rto$ select set_config('app.tenant_id', coalesce(p, current_setting('zz.slit')), true); $rto$;
create function pg_temp.rto_files() returns void language sql as $rto$ insert into tenancy.files(bucket_id, name, tenant_id) select o.bucket_id, o.name, current_setting('app.tenant_id')::uuid from storage.objects o where not tenancy.shared_bucket(o.bucket_id) on conflict do nothing; $rto$;
select plan(3);
create temporary table identity_restore as select pg_get_functiondef('public.portal_identity()'::regprocedure) as definition;
create or replace function public.portal_identity() returns jsonb language sql stable security definer set search_path=public
as $$ select jsonb_build_object('is_slit_admin',false,'profile_id',null,'agency_id',null,'role',null) $$;
set local role authenticated;
select is(public.portal_identity()->>'role',null,'compensation fails closed');
reset role;
do $$ begin execute (select definition from identity_restore); end $$;
select is(pg_get_functiondef('public.portal_identity()'::regprocedure),(select definition from identity_restore),'original RPC restored exactly');
select ok(has_function_privilege('authenticated','public.portal_identity()','execute'),'compensation preserves authenticated callable contract');
select * from finish();
rollback;
