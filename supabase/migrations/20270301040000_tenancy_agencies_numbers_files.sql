-- MULTI-TENANT: each RTO's own dealings with a shared agency, own number series, own words, and an owner for every stored file.
-- rules-register: MULTI-TENANT

-- 1. What an RTO is called. The words SLIT used to be written into the code; they now come from here.
alter table public.tenants add column if not exists short_name text, add column if not exists number_prefix text, add column if not exists email_domain text,
  add column if not exists website text, add column if not exists is_demo boolean not null default false, add column if not exists trial_label text,
  add column if not exists details jsonb not null default '{}'::jsonb, add column if not exists setup_state text not null default 'ready' check (setup_state in ('new','ready'));
update public.tenants set short_name = 'SLIT', number_prefix = 'SLIT', email_domain = 'slit.edu.au', website = 'https://slit.edu.au' where is_founding and short_name is null;
update public.tenants set short_name = name where short_name is null;
update public.tenants set number_prefix = upper(left(regexp_replace(slug, '[^a-z0-9]', '', 'gi'), 8)) where number_prefix is null;
create unique index if not exists tenants_number_prefix_one on public.tenants(upper(number_prefix));
alter table public.tenants add constraint tenants_number_prefix_form check (number_prefix ~ '^[A-Z][A-Z0-9]{1,9}$') not valid;

create or replace function tenancy.words(p_text text) returns text language plpgsql stable security definer set search_path = '' as $$
declare t public.tenants;
begin
  if p_text is null or p_text !~ 'SLIT|Skyline Institute|slit\.edu\.au' then return p_text; end if;
  select * into t from public.tenants where id = tenancy.ctx();
  if t.id is null or t.is_founding then return p_text; end if;
  p_text := regexp_replace(p_text, '(https?://)?(www\.)?slit\.edu\.au(?=[/?#])', coalesce(nullif(t.website, ''), 'https://' || coalesce(t.email_domain, '')), 'g');
  p_text := replace(p_text, 'https://slit.edu.au', coalesce(nullif(t.website, ''), ''));
  p_text := replace(p_text, 'slit.edu.au', coalesce(nullif(t.email_domain, ''), 'invalid'));
  p_text := regexp_replace(p_text, 'Skyline Institute( of Technology)?', t.name, 'g');
  p_text := regexp_replace(p_text, '\mSLIT(?=-)', t.number_prefix, 'g');
  return regexp_replace(p_text, '\mSLIT\M', t.short_name, 'g');
end $$;

-- 2. Agencies. The business and its logins are shared (agency_businesses, portal_profiles). Each RTO has its own agency record, with its own
-- status, agreement, commission, people and notes, so nothing one RTO writes is seen by another.
create table if not exists public.agency_businesses (
  id uuid primary key default gen_random_uuid(), abn text unique check (abn ~ '^\d{11}$'), created_at timestamptz not null default now()
);
comment on table public.agency_businesses is 'One row per real agency business, shared by the RTOs that work with it. Holds nothing an RTO wrote.';
insert into tenancy.tables(table_name, kind, reason) values ('public.agency_businesses','platform','Links the agency records of several RTOs to one business') on conflict (table_name) do nothing;
alter table public.agencies add column if not exists tenant_id uuid, add column if not exists business_ref uuid references public.agency_businesses(id);
do $$ begin
  set local session_replication_role = replica;
  update public.agencies set tenant_id = (select id from public.tenants where is_founding) where tenant_id is null;
  update public.agency_memberships m set tenant_id = a.tenant_id from public.agencies a where a.id = m.agency_id and m.tenant_id is null;
  update public.agency_memberships set tenant_id = (select id from public.tenants where is_founding) where tenant_id is null;
  set local session_replication_role = origin;
end $$;
insert into tenancy.tables(table_name, kind, owner_column, parent_table, parent_column, parent_key, reason) values
  ('public.agencies','owned','tenant_id',null,null,null,'An RTO''s own record of an agency; the business itself is shared in agency_businesses'),
  ('public.agents','child',null,'public.agencies','business_id','id','The agency record proves the RTO; the login is shared'),
  ('public.agency_branches','child',null,'public.agencies','agency_id','id','The agency record proves the RTO'),
  ('public.agency_memberships','owned','tenant_id',null,null,null,'What a shared login may do at one RTO')
on conflict (table_name) do update set kind = excluded.kind, owner_column = excluded.owner_column, parent_table = excluded.parent_table, parent_column = excluded.parent_column, parent_key = excluded.parent_key, reason = excluded.reason;
alter table public.agents drop constraint if exists agents_profile_id_key;
create unique index if not exists agents_one_per_agency_record on public.agents(profile_id, business_id);

create or replace function tenancy.membership_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.agency_memberships m where m.user_id = new.user_id and m.id <> new.id and (m.role = 'student') <> (new.role = 'student')) then
    raise exception 'This email already has another type of login. One email keeps one type of login.' using errcode = '23505';
  end if;
  return new;
end $$;
select tenancy.attach('public.agencies'), tenancy.attach('public.agents'), tenancy.attach('public.agency_branches'), tenancy.attach('public.agency_memberships');
drop trigger if exists a0001_one_role on public.agency_memberships;
create trigger a0001_one_role before insert or update on public.agency_memberships for each row execute function tenancy.membership_guard();
select tenancy.unique_per_rto('public.agencies','agencies_abn_unique'), tenancy.unique_per_rto('public.agencies','agencies_one_direct'), tenancy.unique_per_rto('public.agencies','idx_agencies_code');

create or replace function tenancy.agency_link() returns trigger language plpgsql security definer set search_path = '' as $$
declare v text := regexp_replace(coalesce(new.registration_number, ''), '\D', '', 'g');
begin
  if tg_op = 'INSERT' then
    insert into public.agency_tenants(agency_id, tenant_id, active) values (new.id, new.tenant_id, true) on conflict (agency_id, tenant_id) do nothing;
  end if;
  if v ~ '^\d{11}$' and (tg_op = 'INSERT' or new.registration_number is distinct from old.registration_number or new.business_ref is null) then
    insert into public.agency_businesses(abn) values (v) on conflict (abn) do nothing;
    select id into new.business_ref from public.agency_businesses where abn = v;
  elsif new.business_ref is null then
    insert into public.agency_businesses default values returning id into new.business_ref;
  end if;
  return new;
end $$;
drop trigger if exists a0001_business on public.agencies;
create trigger a0001_business before insert or update on public.agencies for each row execute function tenancy.agency_link();
do $$ declare a record; v uuid; d text; begin
  set local session_replication_role = replica;
  for a in select id, registration_number from public.agencies where business_ref is null loop
    d := regexp_replace(coalesce(a.registration_number, ''), '\D', '', 'g'); v := null;
    if d ~ '^\d{11}$' then insert into public.agency_businesses(abn) values (d) on conflict (abn) do update set abn = excluded.abn returning id into v;
    else insert into public.agency_businesses default values returning id into v; end if;
    update public.agencies set business_ref = v where id = a.id;
  end loop;
  set local session_replication_role = origin;
end $$;

create or replace view tenancy.my_logins as select m.user_id from public.agency_memberships m where m.tenant_id = (select tenancy.ctx());
create or replace function tenancy.protect(p_table text) returns void language plpgsql set search_path = '' as $$
declare r tenancy.tables; v_if text; v_roles text := 'anon, authenticated, tenant_definer, tenant_service';
begin
  select * into strict r from tenancy.tables where table_name = p_table;
  execute format('alter table %s enable row level security', p_table);
  execute format('drop policy if exists tenant_server on %s', p_table);
  execute format('create policy tenant_server on %s for all to tenant_definer, tenant_service using (true) with check (true)', p_table);
  execute format('drop policy if exists tenant_isolation on %s', p_table);
  if r.kind = 'child' then
    if to_regclass(tenancy.view_name(r.parent_table)) is null then
      execute format('create view %s as select %I as k from %s', tenancy.view_name(r.parent_table), r.parent_key, r.parent_table);
      execute format('grant select on %s to anon, authenticated, service_role, tenant_service', tenancy.view_name(r.parent_table));
      execute format('alter view %s owner to tenant_definer', tenancy.view_name(r.parent_table));
    end if;
    v_if := format('exists (select 1 from %s p where p.k = %s.%I)', tenancy.view_name(r.parent_table), replace(split_part(p_table, '.', 2), '"', ''), r.parent_column);
  elsif r.kind = 'owned' then v_if := format('%I = (select tenancy.ctx())', r.owner_column);
  elsif r.kind = 'mixed' then v_if := format('(%1$I is null or %1$I = (select tenancy.ctx()))', r.owner_column);
  elsif p_table = 'public.cms_users' then
    -- Server work done for somebody (no signed-in person) and the person themselves both need live access; an RTO admin also sees people switched off.
    v_if := 'exists (select 1 from tenancy.my_people p where p.auth_user_id = cms_users.auth_user_id and (p.active or ((select auth.uid()) is not null and cms_users.auth_user_id <> (select auth.uid()))))'
      || ' or (home_tenant_id = (select tenancy.ctx()) and not exists (select 1 from tenancy.my_people p where p.auth_user_id = cms_users.auth_user_id))';
  elsif p_table = 'public.portal_profiles' then
    v_if := 'auth_user_id = (select auth.uid()) or home_tenant_id = (select tenancy.ctx()) or exists (select 1 from tenancy.my_logins l where l.user_id = portal_profiles.id)';
  end if;
  if v_if is not null then
    execute format('create policy tenant_isolation on %s as restrictive for all to %s using (%s) with check (%s)', p_table, v_roles, v_if, v_if);
  end if;
end $$;
select tenancy.protect(t) from unnest(array['public.agencies','public.agents','public.agency_branches','public.agency_memberships','public.cms_users','public.portal_profiles','public.agency_businesses']) t;
drop view if exists tenancy.my_agencies;
drop function if exists tenancy.agency_here(uuid);

-- 3. Numbers: one series per RTO and kind. The row lock makes two people saving at once wait for each other. SLIT goes on from its last number.
create table if not exists tenancy.counters (tenant_id uuid not null references public.tenants(id), name text not null, value bigint not null default 0, primary key (tenant_id, name));
alter table tenancy.counters enable row level security;
create or replace function tenancy.next_number(p_name text) returns bigint language plpgsql security definer set search_path = '' as $$
declare t uuid := tenancy.ctx(); v bigint;
begin
  if t is null then raise exception 'No organisation is chosen for this number' using errcode = '42501'; end if;
  insert into tenancy.counters(tenant_id, name, value) values (t, p_name, 1) on conflict (tenant_id, name) do update set value = tenancy.counters.value + 1 returning value into v;
  return v;
end $$;
revoke all on function tenancy.next_number(text) from public, anon;
grant execute on function tenancy.next_number(text) to authenticated, service_role, tenant_definer, tenant_service;
do $$ declare s record; v bigint; c boolean; begin
  for s in select unnest(array['hr.sign_reference_seq','hr.staff_number_seq','public.asm_receipt_seq','public.course_completion_seq','public.course_completion_test_seq','public.student_number_seq','public.finance_credit_note_seq',
    'public.student_invoice_number_seq','public.finance_refund_seq','public.studio_form_reference_seq','public.payment_receipt_number_seq','public.enrollment_application_ref_seq','public.student_letter_no_seq','public.support_case_no_seq','public.support_ticket_ref_seq']) n loop
    execute format('select last_value, is_called from %s', s.n) into v, c;
    insert into tenancy.counters(tenant_id, name, value) select id, s.n, case when c then v else v - 1 end from public.tenants where is_founding on conflict (tenant_id, name) do nothing;
  end loop;
  perform tenancy.rewrite(null, $q$\mnextval\('((?:hr|public)\.[a-z_]+_seq)'\)$q$, $q$tenancy.next_number('\1')$q$);
end $$;
alter table public.support_cases alter column case_no set default ('SUP-' || lpad(tenancy.next_number('public.support_case_no_seq')::text, 6, '0'));
alter table public.support_tickets alter column ref set default ('TKT-' || lpad(tenancy.next_number('public.support_ticket_ref_seq')::text, 6, '0'));

-- 4. SLIT's name inside the functions becomes the name of the RTO in hand. SLIT reads exactly what it read before.
create or replace function tenancy.brand_literals(p_src text) returns text language plpgsql immutable set search_path = '' as $$
declare tok text; out text := ''; prev text := '';
begin
  for tok in select m[1] from regexp_matches(p_src, '(--[^\n]*|/\*(?:[^*]|\*(?!/))*\*/|\m[eE]''(?:[^''\\]|\\.|'''')*''|''(?:[^'']|'''')*''|[^''/eE-]+|.)', 'g') m loop
    if tok ~ '^[eE]?''' and tok ~ '\mSLIT\M|Skyline Institute|slit\.edu\.au' then
      if prev !~* '\mraise\s+(exception|notice|warning|info|log|debug)\s*$' then tok := 'tenancy.words(' || tok || ')';
      elsif tok !~ '%' then tok := '''%'', tenancy.words(' || tok || ')'; end if;
    end if;
    out := out || tok;
    if tok !~ '^(--|/\*)' then prev := right(prev || tok, 60); end if;
  end loop;
  return out;
end $$;
do $$ declare f record; d text; n text; cut integer; begin
  -- the four messages with a place in them
  perform tenancy.rewrite(array['public.document_form_clean'], $q$raise exception '"%" is answered by SLIT staff', v_label using$q$, $q$raise exception '%', format(tenancy.words('"%s" is answered by SLIT staff'), v_label) using$q$);
  perform tenancy.rewrite(array['public.portal_student_withdraw'], $q$raise exception 'This application can no longer be withdrawn \(%\): once the offer is accepted, contact SLIT admissions', public\.portal_status_label\(a\.status\) using$q$,
    $q$raise exception '%', format(tenancy.words('This application can no longer be withdrawn (%s): once the offer is accepted, contact SLIT admissions'), public.portal_status_label(a.status)) using$q$);
  perform tenancy.rewrite(array['public.staff_mfa_settings_sync'], $q$raise exception '(Two-step sign-in can be required only after at least two SLIT admins have set up an authenticator app \(now: )%\)\.', public\.staff_mfa_admins_ready\(\)$q$,
    $q$raise exception '%', format(tenancy.words('\1%s).'), public.staff_mfa_admins_ready())$q$);
  perform tenancy.rewrite(array['public.application_staff_answers_guard'], $q$raise exception 'Answer "%" under "For SLIT to fill in" on the application first\.', f->>'label' using$q$,
    $q$raise exception '%', format(tenancy.words('Answer "%s" under "For SLIT to fill in" on the application first.'), f->>'label') using$q$);
  for f in select p.oid, p.prosrc from pg_catalog.pg_proc p join pg_catalog.pg_namespace s on s.oid = p.pronamespace
            where s.nspname in ('public','hr','skyline_private','integration_private') and p.prokind = 'f' and p.prosrc ~ '\mSLIT\M|Skyline Institute|slit\.edu\.au'
              and p.prolang in (select oid from pg_catalog.pg_language where lanname in ('sql','plpgsql')) and p.prosrc !~ 'tenancy\.words' and p.proname <> 'cron_health_mail_to' loop -- (a platform address)
    n := tenancy.brand_literals(f.prosrc);
    if n <> f.prosrc then d := pg_catalog.pg_get_functiondef(f.oid); execute replace(d, f.prosrc, n); end if;
  end loop;
end $$;

-- 5. Files. Every stored file has an owner; one without an owner is shown to nobody. Existing files are SLIT's and keep their paths.
create table if not exists tenancy.files (bucket_id text not null, name text not null, tenant_id uuid not null references public.tenants(id), primary key (bucket_id, name));
create index if not exists files_tenant_idx on tenancy.files(tenant_id);
alter table tenancy.files enable row level security;
insert into tenancy.files select o.bucket_id, o.name, t.id from storage.objects o, public.tenants t where t.is_founding and o.bucket_id is not null and o.name is not null on conflict do nothing;
create or replace function tenancy.shared_bucket(p_bucket text) returns boolean language sql immutable set search_path = '' as $$ select p_bucket in ('desktop-app') $$;
create or replace function tenancy.file_owner(p_bucket text, p_name text) returns uuid language sql stable security definer set search_path = '' as $$
  select tenant_id from tenancy.files where bucket_id = p_bucket and name = p_name
$$;
create or replace function tenancy.file_here(p_bucket text, p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select tenancy.shared_bucket(p_bucket) or coalesce((select f.tenant_id = tenancy.ctx() from tenancy.files f where f.bucket_id = p_bucket and f.name = p_name), false)
$$;
-- A new file takes the RTO of the request. A path that names another RTO, or is already another RTO's, is refused.
create or replace function tenancy.file_new(p_bucket text, p_name text) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c uuid := tenancy.ctx(); first text := split_part(p_name, '/', 1);
begin
  if tenancy.shared_bucket(p_bucket) then return true; end if;
  if c is null then return false; end if;
  if exists (select 1 from tenancy.files where bucket_id = p_bucket and name = p_name and tenant_id <> c) then return false; end if;
  if first ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and exists (select 1 from public.tenants where id = first::uuid and id <> c) then return false; end if;
  return true;
end $$;
create or replace function tenancy.file_record() returns trigger language plpgsql security definer set search_path = '' as $$
declare c uuid := tenancy.ctx();
begin
  if tg_op = 'DELETE' then return old; end if; -- the owner of a path is kept, so a deleted path cannot be taken over by another RTO
  if tenancy.shared_bucket(new.bucket_id) or (tg_op = 'UPDATE' and new.bucket_id = old.bucket_id and new.name = old.name) then return new; end if;
  c := coalesce(c, tenancy.file_owner(new.bucket_id, new.name));
  if c is null or tenancy.file_owner(new.bucket_id, new.name) <> c then raise exception 'This file has no organisation' using errcode = '42501'; end if;
  insert into tenancy.files(bucket_id, name, tenant_id) values (new.bucket_id, new.name, c) on conflict do nothing;
  return new;
end $$;
drop trigger if exists tenant_file on storage.objects;
create trigger tenant_file after insert or update on storage.objects for each row execute function tenancy.file_record();
drop policy if exists tenant_isolation_read on storage.objects;
create policy tenant_isolation_read on storage.objects as restrictive for select to anon, authenticated, tenant_definer using (tenancy.file_here(bucket_id, name) or tenancy.file_new(bucket_id, name) and tenancy.file_owner(bucket_id, name) is null and owner_id = (select auth.uid())::text);
create policy tenant_isolation_add on storage.objects as restrictive for insert to anon, authenticated, tenant_definer with check (tenancy.file_new(bucket_id, name));
create policy tenant_isolation_change on storage.objects as restrictive for update to anon, authenticated, tenant_definer using (tenancy.file_here(bucket_id, name)) with check (tenancy.file_new(bucket_id, name));
create policy tenant_isolation_remove on storage.objects as restrictive for delete to anon, authenticated, tenant_definer using (tenancy.file_here(bucket_id, name));

-- 6. What Edge Functions ask before they act (service key only).
create or replace function public.tenant_for_host(p_host text) returns uuid language sql stable security definer set search_path = '' as $$
  select d.tenant_id from public.tenant_domains d join public.tenants t on t.id = d.tenant_id where d.hostname = lower(btrim(p_host)) and d.verified_at is not null and t.status = 'active'
$$;
create or replace function public.tenant_if_active(p_tenant uuid) returns uuid language sql stable security definer set search_path = '' as $$ select id from public.tenants where id = p_tenant and status = 'active' $$;
create or replace function public.tenant_files_allowed(p_tenant uuid, p_bucket text, p_paths text[], p_write boolean default false) returns boolean language plpgsql security definer set search_path = '' as $$
declare p text; o uuid;
begin
  if tenancy.shared_bucket(p_bucket) then return true; end if;
  if not exists (select 1 from public.tenants where id = p_tenant and status = 'active') then return false; end if;
  foreach p in array p_paths loop
    if p = '' or p = '?' then return false; end if;
    if right(p, 1) = '/' then -- a folder listing: every file in it must be this RTO's
      if exists (select 1 from tenancy.files where bucket_id = p_bucket and name like replace(replace(replace(p, '\', '\\'), '%', '\%'), '_', '\_') || '%' and tenant_id <> p_tenant) then return false; end if;
      continue;
    end if;
    o := tenancy.file_owner(p_bucket, p);
    if o is distinct from p_tenant and o is not null then return false; end if;
    if o is null and p_write then insert into tenancy.files(bucket_id, name, tenant_id) values (p_bucket, p, p_tenant) on conflict do nothing; end if;
  end loop;
  return true;
end $$;
create or replace function public.tenants_active() returns setof uuid language sql stable security definer set search_path = '' as $$ select id from public.tenants where status = 'active' order by is_founding desc, created_at $$;
revoke all on function public.tenant_for_host(text), public.tenant_if_active(uuid), public.tenant_files_allowed(uuid, text, text[], boolean), public.tenants_active() from public, anon, authenticated;
grant execute on function public.tenant_for_host(text), public.tenant_if_active(uuid), public.tenant_files_allowed(uuid, text, text[], boolean), public.tenants_active() to service_role;
insert into tenancy.bypass_functions values ('public.tenant_for_host','finds the RTO of a web address'),('public.tenant_if_active','checks that an RTO is active'),
 ('public.tenant_files_allowed','checks the owner of a file for server code'),('public.tenants_active','the list of RTOs for server work') on conflict (function_name) do nothing;
revoke all on tenancy.counters, tenancy.files from anon, authenticated, service_role, tenant_service;
grant all on all tables in schema tenancy to tenant_definer;
select tenancy.hand_over();
notify pgrst, 'reload schema';
