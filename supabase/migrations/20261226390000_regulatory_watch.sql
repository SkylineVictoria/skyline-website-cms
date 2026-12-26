-- REGULATORY-WATCH (owner 2026-12-26: "Regulatory change detection"): once a week the system reads each official page in the
-- Regulatory Register and keeps a fingerprint of its text. When the fingerprint differs from the last one, the source is flagged
-- "the official page has changed" for a person to look at. The system never reads a regulation's meaning and never changes a
-- requirement, a verification, a policy or a document: a person opens the page, then verifies again or adds the new version.
-- Down: delete from system_tick_tasks where task = 'regulatory-watch'; drop function regulatory_watch_dispatch, regulatory_watch;
-- drop table regulatory_checks; alter table regulatory_sources drop the four columns.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

alter table public.regulatory_sources add column if not exists last_checked_at timestamptz;
alter table public.regulatory_sources add column if not exists last_hash text check (last_hash is null or last_hash ~ '^[0-9a-f]{64}$');
alter table public.regulatory_sources add column if not exists page_changed_at timestamptz;
alter table public.regulatory_sources add column if not exists last_read_ok boolean;
comment on column public.regulatory_sources.page_changed_at is 'REGULATORY-WATCH: the official page read differently from the time before (cleared when a person verifies a version or says nothing relevant changed).';

create table if not exists public.regulatory_checks (
  id bigint generated always as identity primary key,
  source_id uuid not null references public.regulatory_sources(id),
  checked_at timestamptz not null default clock_timestamp(),
  ok boolean not null,
  http_status integer not null default 0,
  content_hash text check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  changed boolean not null default false
);
create index if not exists regulatory_checks_source on public.regulatory_checks (source_id, checked_at desc);
comment on table public.regulatory_checks is 'REGULATORY-WATCH: every read of an official page (append only).';
drop trigger if exists regulatory_checks_fixed on public.regulatory_checks;
create trigger regulatory_checks_fixed before update or delete on public.regulatory_checks for each row execute function public.studio_append_only();
revoke all on table public.regulatory_checks from public, anon, authenticated;
grant select on table public.regulatory_checks to authenticated;
grant all on table public.regulatory_checks to service_role;
alter table public.regulatory_checks enable row level security;
drop policy if exists regulatory_checks_read on public.regulatory_checks;
create policy regulatory_checks_read on public.regulatory_checks for select to authenticated using (public.cms_is_admin());
select public.admin_view_attach('public.regulatory_checks');

-- The list to read, and the result of each read. Called by the weekly task (service) or by an Admin pressing "Check the pages now".
create or replace function public.regulatory_watch(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare s public.regulatory_sources; v_service boolean := coalesce(auth.role(), '') = 'service_role'; v_changed boolean := false; v_hash text;
begin
  if not v_service and (auth.uid() is null or not public.cms_is_admin()) then raise exception 'Only an Admin can check the official pages.' using errcode = '42501'; end if;
  if p_action = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'url', x.source_url) order by x.last_checked_at nulls first)
      from public.regulatory_sources x where x.status = 'active' and (v_service or public.tenant_scope(x.tenant_id))), '[]'::jsonb);
  end if;
  select * into s from public.regulatory_sources where id = (p_args ->> 'source')::uuid for update;
  if not found or not (v_service or public.tenant_scope(s.tenant_id)) then raise exception 'The source was not found.' using errcode = 'P0002'; end if;
  if p_action = 'record' then
    v_hash := nullif(p_args ->> 'hash', '');
    -- rule-policy: technical regulatory-watch 2026-12-26 owner (REGULATORY-WATCH): a page that could not be read is never counted as changed; no configurable value.
    if coalesce((p_args ->> 'ok')::boolean, false) and v_hash is not null then
      v_changed := s.last_hash is not null and s.last_hash <> v_hash;
      update public.regulatory_sources set last_checked_at = now(), last_read_ok = true, last_hash = v_hash, page_changed_at = case when v_changed then now() else page_changed_at end where id = s.id;
    else
      update public.regulatory_sources set last_checked_at = now(), last_read_ok = false where id = s.id;
    end if;
    insert into public.regulatory_checks (source_id, ok, http_status, content_hash, changed)
    values (s.id, coalesce((p_args ->> 'ok')::boolean, false) and v_hash is not null, coalesce((p_args ->> 'status')::integer, 0), v_hash, v_changed);
    return jsonb_build_object('changed', v_changed);
  end if;
  -- a person looked at the page and nothing relevant changed
  if p_action = 'seen' then
    if v_service then raise exception 'A person says this, not the system.' using errcode = '42501'; end if;
    update public.regulatory_sources set page_changed_at = null where id = s.id;
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'Unknown action.' using errcode = '22023';
end $fn$;
revoke all on function public.regulatory_watch(text, jsonb) from public, anon;
grant execute on function public.regulatory_watch(text, jsonb) to authenticated, service_role;

-- Verifying a version means a person has looked at the page: the flag is cleared.
create or replace function public.regulatory_verified_seen() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if new.verification = 'verified' and old.verification is distinct from 'verified' then update public.regulatory_sources set page_changed_at = null where id = new.source_id; end if;
  return new;
end $fn$;
drop trigger if exists regulatory_verified_seen on public.regulatory_source_versions;
create trigger regulatory_verified_seen after update of verification on public.regulatory_source_versions for each row execute function public.regulatory_verified_seen();

-- The weekly task: asks the document-signing function to read the pages (same secrets as the other scheduled function calls).
create or replace function public.regulatory_watch_dispatch() returns bigint
language plpgsql security definer set search_path = public, vault, net, pg_temp as $fn$
declare v_key text; v_url text;
begin
  if not exists (select 1 from public.regulatory_sources where status = 'active') then return null; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key' limit 1;
  select regexp_replace(decrypted_secret, '/staff-admin$', '/document-signing') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url' limit 1;
  if nullif(v_key, '') is null or nullif(v_url, '') is null or v_url !~ '^https?://[^/]+/functions/v1/document-signing$' then return null; end if;
  return public.cron_http_post('regulatory-watch', url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := '{"action":"regulatory_check"}'::jsonb, timeout_milliseconds := 120000);
end $fn$;
revoke all on function public.regulatory_watch_dispatch() from public, anon, authenticated;

do $k$ declare d text := replace(pg_get_functiondef('public.system_tick()'::regprocedure), chr(13), ''); a text := 'when ''bring-a-friend'' then public.friend_tick()::text'; begin
  if position('regulatory-watch' in d) = 0 then
    if position(a in d) = 0 then raise exception 'system_tick did not have the expected text'; end if;
    execute replace(d, a, a || E'\n        when ''regulatory-watch'' then public.regulatory_watch_dispatch()::text'); end if; end $k$;
-- rule-policy: technical regulatory-watch 2026-12-26 owner (REGULATORY-WATCH): the official pages are read once a week (turned on or off in system_tick_tasks); no configurable value.
insert into public.system_tick_tasks(task, kind, at_time) values ('regulatory-watch', 'weekly', '17:10') on conflict (task) do nothing;
-- rules-register: REGULATORY-WATCH (fixedRules.ts)
