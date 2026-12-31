-- MULTI-TENANT: placing a student in batches took about twice as long as before the ownership rules. Every lookup asks which RTO is
-- in hand, and every business rule was worked out twice (the RTO's own, then the shared one). The answers stay exactly the same:
--   1. a rule the RTO has no version of its own for goes straight to the shared one;
--   2. the day a rule is read for is worked out once per lookup instead of twice;
--   3. a call from a website address works out its RTO once, when the call starts, instead of at every lookup. An address that is not
--      known, or an RTO that is switched off, still gives no RTO, and every lookup still checks that the RTO is active.
-- rules-register: none speed only; no rule changes
do $speed$
declare d text; n text; begin
  d := pg_get_functiondef('public.rule_value(text,jsonb)'::regprocedure);
  n := replace(d, $a$begin v := public.business_rule_evaluate(v_scope, p_id, '{}'::jsonb); exception when others then v := null; end;$a$,
    $b$if v_scope = '' or exists (select 1 from public.business_rules r where r.scope_key = v_scope and r.identifier = p_id) then
    begin v := public.business_rule_evaluate(v_scope, p_id, '{}'::jsonb); exception when others then v := null; end;
  end if;$b$);
  if n = d then raise exception 'rule_value: the line to change was not found'; end if;
  execute n;

  d := pg_get_functiondef('public.institution_tz_raw()'::regprocedure);
  n := replace(replace(d, 'declare v text;', 'declare v text; v_day date := (statement_timestamp() at time zone tenancy.zone())::date;'),
    'v2.starts_on <= (statement_timestamp() at time zone tenancy.zone())::date', 'v2.starts_on <= v_day');
  n := replace(n, 'v2.ends_on >= (statement_timestamp() at time zone tenancy.zone())::date', 'v2.ends_on >= v_day');
  if (length(n) - length(replace(n, 'tenancy.zone()', ''))) / length('tenancy.zone()') <> 1 or n !~ 'starts_on <= v_day' or n !~ 'ends_on >= v_day' then raise exception 'institution_tz_raw: the lines to change were not found'; end if;
  execute n;
end $speed$;

create or replace function tenancy.pre_request() returns void language plpgsql set search_path to '' as $fn$
declare h text := nullif(coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb) ->> 'x-skyline-tenant', '');
  p text := coalesce(current_setting('request.path', true), ''); m text; t uuid;
begin
  if h is null then
    if p like '/rpc/%' and current_user::text in ('anon', 'authenticated') then
      m := tenancy.module_blocks(substr(p, 6));
      if m is not null then raise exception '% is switched off for your organisation.', m using errcode = '42501'; end if;
    end if;
    -- the RTO of the verified web address, worked out once for this call (never from the caller's own word: tenancy.ctx() decides)
    if tenancy.request_host() is not null and coalesce(current_setting('app.tenant_id', true), '') = '' then
      t := tenancy.ctx();
      if t is not null then perform set_config('app.tenant_id', t::text, true); end if;
    end if;
    return;
  end if;
  if current_user::text <> 'service_role' then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform set_config('app.tenant_id', h::uuid::text, true);
  if tenancy.ctx() is null then raise exception 'This organisation is not active' using errcode = '42501'; end if;
  perform set_config('role', 'tenant_service', true);
end $fn$;

--   4. "is this RTO active" is read once per transaction, and read again as soon as any RTO's record changes in it (also with the
--      triggers off), so switching an RTO off is seen at once in the same transaction and by every later one.
create or replace function tenancy.ctx() returns uuid language plpgsql stable security definer set search_path to '' as $fn$
declare v text := current_setting('app.tenant_id', true); h text; t uuid; n integer; u uuid;
begin
  if coalesce(v, '') <> '' then
    if v = current_setting('tenancy.active_rto', true) then return v::uuid; end if;
    select id into t from public.tenants where id = v::uuid and (status = 'active' or current_setting('app.tenant_setup', true) = 'on');
    if t is not null and coalesce(current_setting('app.tenant_setup', true), '') <> 'on' then perform set_config('tenancy.active_rto', t::text, true); end if;
    return t;
  end if;
  h := tenancy.request_host();
  if h is not null then
    select d.tenant_id into t from public.tenant_domains d join public.tenants x on x.id = d.tenant_id
     where d.hostname = h and d.verified_at is not null and x.status = 'active';
    return t;
  end if;
  if coalesce(current_setting('request.headers', true), '') <> '' then return null; end if;
  u := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
  if u is null then return null; end if;
  select count(*), min(m.tenant_id::text)::uuid into n, t from public.tenant_memberships m join public.tenants x on x.id = m.tenant_id
   where m.auth_user_id = u and m.active and x.status = 'active';
  return case when n = 1 then t end;
end $fn$;

create or replace function tenancy.rto_changed() returns trigger language plpgsql set search_path to '' as $fn$
begin perform set_config('tenancy.active_rto', '', true); return null; end $fn$;
revoke all on function tenancy.rto_changed() from public;
drop trigger if exists a0000_rto_changed on public.tenants;
create trigger a0000_rto_changed after insert or update or delete on public.tenants for each statement execute function tenancy.rto_changed();
alter table public.tenants enable always trigger a0000_rto_changed;

--   5. the owner of the records other records point at most (students, staff, applications, courses, units, rooms, batches) is found by
--      a lookup that keeps its plan; every other table is looked up as before. The lookups are written from the register of tables.
do $owners$
declare b text := ''; r record; q text; begin
  for r in select t.*, x.key_type from tenancy.tables t join lateral (select format_type(a.atttypid, a.atttypmod) key_type from pg_attribute a where a.attrelid = t.table_name::regclass and a.attname = 'id') x on true
    where t.table_name in ('public.enrollment_students', 'hr.staff_profiles', 'public.enrollment_applications', 'public.intake_enrolments', 'public.cms_courses', 'public.cms_course_units', 'public.course_intakes',
      'public.classrooms', 'public.locations', 'public.intake_batches', 'public.intake_batch_units', 'public.cohort_groups') and t.kind in ('owned', 'mixed', 'child') order by t.table_name loop
    if r.kind = 'child' then
      q := format('select x.%I::text into v from %s x where x.id = p_value::%s; return tenancy.owner_of(%L, %L, v);', r.parent_column, r.table_name, r.key_type, r.parent_table, r.parent_key);
    else q := format('select x.%I into o from %s x where x.id = p_value::%s; return o;', r.owner_column, r.table_name, r.key_type); end if;
    b := b || format(E'    when %L then %s\n', r.table_name, q);
  end loop;
  if b = '' then raise exception 'No table was found in the register'; end if;
  execute format($f$create or replace function tenancy.owner_of(p_table text, p_key text, p_value text) returns uuid language plpgsql stable security definer set search_path to '' as $fn$
declare r tenancy.tables; v text; o uuid;
begin
  if p_value is null then return null; end if;
  if p_key = 'id' then case p_table
%s    else null; end case; end if;
  select * into r from tenancy.tables where table_name = p_table;
  if not found then return null; end if;
  if r.kind in ('owned','mixed') then
    execute format('select %%I from %%s where %%I = %%L limit 1', r.owner_column, r.table_name, p_key, p_value) into o;
    return o;
  elsif r.kind = 'child' then
    execute format('select %%I::text from %%s where %%I = %%L limit 1', r.parent_column, r.table_name, p_key, p_value) into v;
    return tenancy.owner_of(r.parent_table, r.parent_key, v);
  end if;
  return null;
end $fn$;$f$, b);
end $owners$;
