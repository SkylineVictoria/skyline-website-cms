-- COMPLIANCE-MODULE section 4 (owner 2026-12-23): Compliance › Self-assurance pack.
-- An Admin or RTO Manager builds a pack for a period: the Edge Function compliance-pack reads the pack's facts (this file's
-- compliance_pack_source: SLIT's details from Website Settings, the checks' last reviews, the score history, registers summary,
-- validation dates, policy list, open gaps), adds the checks exactly as Compliance › Overview shows them, keeps that snapshot on the
-- pack, makes the PDF, signs it with SLIT's document key and stores it in the private bucket compliance-packs under its SHA-256 name.
-- States: building -> ready (download) -> approved (the CEO signs: the same snapshot is made again with the CEO's signature on the
-- sign-off page, signed and stored as a NEW file; the ready copy is kept). failed keeps the reason and can be tried again.
-- Every pack is kept (never deleted, never overwritten) and every step is logged (compliance_pack_events).
-- A pack never holds date of birth, passport, visa, USI, bank details or student names: registers appear as counts, and
-- complaints / appeals / CRICOS cases only as counts by kind.
-- rules-register: COMPLIANCE-MODULE

create table if not exists public.compliance_packs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  period_from date not null,
  period_to date not null,
  -- rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): a pack covers up to three years, not ending in the future; no configurable value.
  constraint compliance_packs_period check (period_to >= period_from and period_to - period_from <= 1100),
  areas text[] not null,
  -- rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): the parts a pack can hold; no configurable value.
  constraint compliance_packs_areas check (cardinality(areas) between 1 and 9 and areas <@ array['qa1', 'qa2', 'qa3', 'qa4', 'cricos', 'req', 'registers', 'validation', 'policies']),
  include_closed boolean not null default false,
  cover_notes text check (cover_notes is null or char_length(cover_notes) <= 2000),
  state text not null default 'building' check (state in ('building', 'ready', 'approved', 'failed')),
  failure text check (failure is null or char_length(failure) <= 300),
  attempts int not null default 1,
  started_at timestamptz not null default now(),
  built_by uuid, built_by_name text,
  built_at timestamptz,
  score_ok int, score_total int,
  snapshot jsonb,
  contents jsonb,
  file_path text, sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'), bytes int, key_id uuid,
  approved_by uuid, approver_name text, approved_at timestamptz, approved_on date,
  approved_path text, approved_sha256 text check (approved_sha256 is null or approved_sha256 ~ '^[0-9a-f]{64}$'), approved_bytes int,
  created_at timestamptz not null default now()
);
create index if not exists compliance_packs_when on public.compliance_packs(created_at desc);
comment on table public.compliance_packs is 'COMPLIANCE-MODULE: self-assurance packs (period, parts, state, the snapshot they were made from, their signed PDF files). Never deleted.';

create table if not exists public.compliance_pack_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  pack_id uuid not null references public.compliance_packs(id),
  action text not null check (action in ('requested', 'built', 'failed', 'retried', 'approved', 'downloaded')),
  note text check (note is null or char_length(note) <= 500),
  by_user uuid, by_name text,
  at timestamptz not null default now()
);
create index if not exists compliance_pack_events_pack on public.compliance_pack_events(pack_id, at);
comment on table public.compliance_pack_events is 'COMPLIANCE-MODULE: every step of a self-assurance pack (who, when). Never changed or deleted.';

do $$ declare t text; begin
  foreach t in array array['compliance_packs', 'compliance_pack_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id))', t || '_read', t);
  end loop;
end $$;

-- rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): a pack moves only forward (building -> ready -> approved, or failed -> building again); a stored file, its name and the snapshot never change; nothing is deleted; no configurable value.
create or replace function skyline_private.compliance_pack_keep() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A self-assurance pack is kept: it cannot be deleted.' using errcode = '42501'; end if;
  if tg_table_name = 'compliance_pack_events' then raise exception 'The pack history cannot be changed.' using errcode = '42501'; end if;
  if (new.period_from, new.period_to, new.areas, new.include_closed, new.cover_notes, new.built_by, new.created_at)
     is distinct from (old.period_from, old.period_to, old.areas, old.include_closed, old.cover_notes, old.built_by, old.created_at)
     or (old.file_path is not null and (new.file_path, new.sha256, new.snapshot) is distinct from (old.file_path, old.sha256, old.snapshot))
     or (old.approved_path is not null and (new.approved_path, new.approved_sha256, new.approved_by) is distinct from (old.approved_path, old.approved_sha256, old.approved_by))
     or not ((old.state, new.state) in (('building', 'building'), ('building', 'ready'), ('building', 'failed'), ('failed', 'building'), ('ready', 'approved'), ('ready', 'ready'), ('approved', 'approved'), ('failed', 'failed'))) then
    raise exception 'A self-assurance pack cannot be changed this way.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists compliance_packs_keep on public.compliance_packs;
create trigger compliance_packs_keep before update or delete on public.compliance_packs for each row execute function skyline_private.compliance_pack_keep();
drop trigger if exists compliance_pack_events_keep on public.compliance_pack_events;
create trigger compliance_pack_events_keep before update or delete on public.compliance_pack_events for each row execute function skyline_private.compliance_pack_keep();

create or replace function skyline_private.compliance_pack_log(p_pack uuid, p_action text, p_note text default null, p_user uuid default null, p_name text default null) returns void
language sql volatile security definer set search_path = public as $$
  insert into public.compliance_pack_events(tenant_id, pack_id, action, note, by_user, by_name)
  select p.tenant_id, p_pack, p_action, left(p_note, 500), coalesce(p_user, auth.uid()),
    coalesce(p_name, (select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = coalesce(p_user, auth.uid()) limit 1), 'Skyline')
  from public.compliance_packs p where p.id = p_pack;
$$;
revoke all on function skyline_private.compliance_pack_log(uuid, text, text, uuid, text) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ build requests (signed-in staff)
-- rule-policy: security compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): only an Admin or RTO Manager builds a pack, never in Switch view; no configurable value.
create or replace function public.compliance_pack_request(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_from date; v_to date; v_areas text[]; v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if not public.compliance_can_edit() then raise exception 'Only an Admin or RTO Manager can build a self-assurance pack.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  begin v_from := (p->>'from')::date; v_to := (p->>'to')::date; exception when others then raise exception 'Choose the period''s first and last day.' using errcode = '22023'; end;
  if v_from is null or v_to is null or v_to < v_from then raise exception 'Choose the period''s first and last day.' using errcode = '22023'; end if;
  if v_to > v_today then raise exception 'The period cannot end after today.' using errcode = '22023'; end if;
  if v_to - v_from > 1100 then raise exception 'A pack covers at most three years.' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_areas from jsonb_array_elements_text(coalesce(p->'areas', '[]'::jsonb)) x;
  if cardinality(v_areas) = 0 then raise exception 'Choose at least one part to include.' using errcode = '22023'; end if;
  if not v_areas <@ array['qa1', 'qa2', 'qa3', 'qa4', 'cricos', 'req', 'registers', 'validation', 'policies'] then raise exception 'Unknown part of a pack.' using errcode = '22023'; end if;
  if exists (select 1 from public.compliance_packs k where k.state = 'building' and k.started_at > now() - interval '10 minutes' and public.tenant_scope(k.tenant_id)) then
    raise exception 'Another pack is being built. Try again in a minute.' using errcode = '22023';
  end if;
  insert into public.compliance_packs(period_from, period_to, areas, include_closed, cover_notes, built_by, built_by_name)
  values (v_from, v_to, v_areas, coalesce((p->>'includeClosed')::boolean, false), nullif(btrim(left(coalesce(p->>'notes', ''), 2000)), ''), auth.uid(),
    (select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1))
  returning id into v_id;
  perform skyline_private.compliance_pack_log(v_id, 'requested');
  return v_id;
end $$;

-- A failed pack, or one stuck building for 10 minutes, can be tried again.
create or replace function public.compliance_pack_retry(p_pack uuid) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare k public.compliance_packs;
begin
  if not public.compliance_can_edit() then raise exception 'Only an Admin or RTO Manager can build a self-assurance pack.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  select * into k from public.compliance_packs where id = p_pack and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Pack not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): a failed pack, or one still building after 10 minutes, can be tried again; no configurable value.
  if not (k.state = 'failed' or (k.state = 'building' and k.started_at < now() - interval '10 minutes')) then raise exception 'Only a pack that failed can be tried again.' using errcode = '22023'; end if;
  update public.compliance_packs set state = 'building', failure = null, attempts = attempts + 1, started_at = now() where id = p_pack;
  perform skyline_private.compliance_pack_log(p_pack, 'retried');
end $$;

-- ------------------------------------------------------------------------------------------------ the facts (Edge Function, service role)
create or replace function public.compliance_pack_source(p_pack uuid) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare k public.compliance_packs; s record; v_today date := (now() at time zone 'Australia/Melbourne')::date; v jsonb;
begin
  select * into k from public.compliance_packs where id = p_pack;
  if not found then raise exception 'Pack not found.' using errcode = 'P0002'; end if;
  select coalesce(nullif(btrim(g.legal_name), ''), g.name) as legal, g.name, g.rto, g.cricos, g.abn, g.logo, g.website into s from public.cms_settings g order by g.id limit 1;
  v := jsonb_build_object(
    'pack', jsonb_build_object('id', k.id, 'from', k.period_from, 'to', k.period_to, 'areas', to_jsonb(k.areas), 'includeClosed', k.include_closed, 'notes', k.cover_notes,
      'builtBy', k.built_by_name, 'builtOn', v_today),
    'provider', jsonb_build_object('name', coalesce(s.legal, 'Skyline Institute of Technology'), 'tradingName', s.name, 'rto', s.rto, 'cricos', s.cricos, 'abn', s.abn, 'logo', s.logo, 'website', s.website),
    'reviews', coalesce((select jsonb_object_agg(r.check_id, jsonb_build_object('on', (r.at at time zone 'Australia/Melbourne')::date, 'by', r.reviewer_name))
      from (select distinct on (check_id) check_id, at, reviewer_name from public.compliance_check_reviews where public.tenant_scope(tenant_id) and (at at time zone 'Australia/Melbourne')::date <= k.period_to order by check_id, at desc) r), '{}'::jsonb),
    -- rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): the score history covers the 12 months up to the period's end; no configurable value.
    'scores', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'ok', d.ok_count, 'total', d.total) order by d.day)
      from public.compliance_daily_scores d where public.tenant_scope(d.tenant_id) and d.day between k.period_to - 365 and k.period_to), '[]'::jsonb),
    -- A case is named by its kind only (its summary can name a student).
    'gaps', coalesce((select jsonb_agg(jsonb_build_object('title', case when b.source = 'case' then split_part(b.title, ':', 1) else b.title end, 'date', b.on_date, 'owner', b.owner_name, 'source', b.source, 'area', b.area) order by b.on_date)
      from skyline_private.compliance_calendar_build(v_today, k.period_from, v_today) b where b.state = 'overdue'), '[]'::jsonb));
  if 'registers' = any(k.areas) then
    v := v || jsonb_build_object('registers', jsonb_build_object(
      'governance', coalesce((select jsonb_agg(jsonb_build_object('kind', x.kind, 'open', x.open, 'raised', x.raised, 'closed', x.closed, 'overdue', x.overdue) order by x.kind) from (
        select g.kind, count(*) filter (where g.status = 'open') as open, count(*) filter (where g.raised_on between k.period_from and k.period_to) as raised,
          count(*) filter (where g.closed_on between k.period_from and k.period_to) as closed,
          count(*) filter (where g.status = 'open' and coalesce(case g.kind when 'risk' then g.review_due_on else g.due_on end, 'infinity') < v_today) as overdue
        from public.governance_items g where public.tenant_scope(g.tenant_id) group by g.kind) x), '[]'::jsonb),
      'openItems', coalesce((select jsonb_agg(jsonb_build_object('kind', g.kind, 'title', g.title, 'owner', g.owner_name, 'due', case g.kind when 'risk' then g.review_due_on else g.due_on end, 'status', g.status,
          'rating', case when g.kind = 'risk' then g.likelihood * g.consequence end) order by g.kind, g.title)
        from (select * from public.governance_items g where public.tenant_scope(g.tenant_id) and g.kind in ('risk', 'improvement')
              and (g.status = 'open' or (k.include_closed and g.closed_on between k.period_from and k.period_to)) order by g.raised_on desc limit 80) g), '[]'::jsonb),
      -- Cases: counts by kind only (their summaries can name students).
      'cases', coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'opened', c.opened, 'open', c.open, 'overdue', c.overdue, 'decided', c.decided) order by c.kind) from (
        select kind, count(*) filter (where opened_on between k.period_from and k.period_to) as opened, count(*) filter (where status = 'open') as open,
          count(*) filter (where status = 'open' and due_on < v_today) as overdue, count(*) filter (where decided_on between k.period_from and k.period_to) as decided
        from public.compliance_cases where public.tenant_scope(tenant_id) group by kind) c), '[]'::jsonb)));
  end if;
  if 'validation' = any(k.areas) then
    v := v || jsonb_build_object('validation', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'last', lv.last, 'due', (lv.last + interval '5 years')::date,
        'inPeriod', lv.n, 'state', case when lv.last is null or (lv.last + interval '5 years')::date < v_today then 'overdue' else 'ok' end) order by c.code)
      from public.cms_courses c
      left join lateral (select max(a.validated_on) as last, count(*) filter (where a.validated_on between k.period_from and k.period_to) as n from public.assessment_validations a where a.course_id = c.id) lv on true
      where c.archived_at is null and public.tenant_scope(c.tenant_id)), '[]'::jsonb));
  end if;
  if 'policies' = any(k.areas) then
    v := v || jsonb_build_object('policies', coalesce((select jsonb_agg(jsonb_build_object('title', p.title, 'area', p.area, 'retired', p.retired_at is not null,
        'current', (select jsonb_build_object('no', cv.version_no, 'approvedOn', cv.approved_on, 'by', cv.approver_name, 'nextReview', (cv.approved_on + make_interval(months => p.review_months))::date)
                    from public.compliance_policy_versions cv where cv.policy_id = p.id and cv.state = 'current'),
        'versions', (select jsonb_agg(jsonb_build_object('no', pv.version_no, 'state', pv.state, 'approvedOn', pv.approved_on) order by pv.version_no) from public.compliance_policy_versions pv where pv.policy_id = p.id))
      order by p.title)
      from public.compliance_policies p where public.tenant_scope(p.tenant_id) and (p.retired_at is null or k.include_closed)), '[]'::jsonb));
  end if;
  return v;
end $$;
revoke all on function public.compliance_pack_source(uuid) from public, anon, authenticated;
grant execute on function public.compliance_pack_source(uuid) to service_role;

-- rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): a stored pack file is named by its SHA-256 under the pack; no configurable value.
create or replace function public.compliance_pack_store(p_actor uuid, p_pack uuid, p_snapshot jsonb, p_contents jsonb, p_sha256 text, p_bytes int, p_key uuid, p_ok int, p_total int) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare k public.compliance_packs; v_path text;
begin
  select * into k from public.compliance_packs where id = p_pack for update;
  if not found then raise exception 'Pack not found.' using errcode = 'P0002'; end if;
  if k.state <> 'building' then raise exception 'This pack is not being built.' using errcode = '22023'; end if;
  v_path := p_pack || '/' || p_sha256 || '.pdf';
  if not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-packs' and o.name = v_path) then raise exception 'The pack file is not stored.' using errcode = '22023'; end if;
  update public.compliance_packs set state = 'ready', built_at = now(), snapshot = p_snapshot, contents = p_contents, file_path = v_path, sha256 = p_sha256, bytes = p_bytes, key_id = p_key,
    score_ok = p_ok, score_total = p_total where id = p_pack;
  perform skyline_private.compliance_pack_log(p_pack, 'built', 'SHA-256 ' || p_sha256, p_actor);
  return v_path;
end $$;

create or replace function public.compliance_pack_fail(p_actor uuid, p_pack uuid, p_reason text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update public.compliance_packs set state = 'failed', failure = left(coalesce(nullif(btrim(p_reason), ''), 'The pack could not be made.'), 300) where id = p_pack and state = 'building';
  if found then perform skyline_private.compliance_pack_log(p_pack, 'failed', p_reason, p_actor); end if;
end $$;

-- The CEO's approval: the caller's own sign-in is checked here (the Edge Function calls it with the caller's token) and the snapshot returned.
-- rule-policy: security compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): only the CEO approves a ready pack, with their signature, never in Switch view; no configurable value.
create or replace function public.compliance_pack_approve_check(p_pack uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare k public.compliance_packs;
begin
  if not public.compliance_is_ceo() then raise exception 'Only the CEO can approve a self-assurance pack.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  select * into k from public.compliance_packs where id = p_pack and public.tenant_scope(tenant_id);
  if not found then raise exception 'Pack not found.' using errcode = 'P0002'; end if;
  if k.state <> 'ready' then raise exception 'Only a ready pack can be approved.' using errcode = '22023'; end if;
  return jsonb_build_object('snapshot', k.snapshot, 'name', (select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1),
    'on', (now() at time zone 'Australia/Melbourne')::date);
end $$;

create or replace function public.compliance_pack_approved_store(p_actor uuid, p_pack uuid, p_name text, p_on date, p_sha256 text, p_bytes int) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare k public.compliance_packs; v_path text;
begin
  select * into k from public.compliance_packs where id = p_pack for update;
  if not found then raise exception 'Pack not found.' using errcode = 'P0002'; end if;
  if k.state <> 'ready' then raise exception 'Only a ready pack can be approved.' using errcode = '22023'; end if;
  v_path := p_pack || '/' || p_sha256 || '.pdf';
  if not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-packs' and o.name = v_path) then raise exception 'The approved file is not stored.' using errcode = '22023'; end if;
  update public.compliance_packs set state = 'approved', approved_by = p_actor, approver_name = p_name, approved_at = now(), approved_on = p_on,
    approved_path = v_path, approved_sha256 = p_sha256, approved_bytes = p_bytes where id = p_pack;
  perform skyline_private.compliance_pack_log(p_pack, 'approved', 'SHA-256 ' || p_sha256, p_actor, p_name);
  return v_path;
end $$;

-- A download is logged (Compliance readers).
create or replace function public.compliance_pack_downloaded(p_pack uuid, p_which text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can download packs.' using errcode = '42501'; end if;
  if not exists (select 1 from public.compliance_packs where id = p_pack and public.tenant_scope(tenant_id)) then raise exception 'Pack not found.' using errcode = 'P0002'; end if;
  perform skyline_private.compliance_pack_log(p_pack, 'downloaded', case when p_which = 'approved' then 'Approved copy' else 'Ready copy' end);
end $$;

revoke all on function public.compliance_pack_request(jsonb), public.compliance_pack_retry(uuid), public.compliance_pack_approve_check(uuid), public.compliance_pack_downloaded(uuid, text),
  public.compliance_pack_store(uuid, uuid, jsonb, jsonb, text, int, uuid, int, int), public.compliance_pack_fail(uuid, uuid, text),
  public.compliance_pack_approved_store(uuid, uuid, text, date, text, int) from public, anon, authenticated;
grant execute on function public.compliance_pack_request(jsonb), public.compliance_pack_retry(uuid), public.compliance_pack_approve_check(uuid), public.compliance_pack_downloaded(uuid, text) to authenticated, service_role;
grant execute on function public.compliance_pack_store(uuid, uuid, jsonb, jsonb, text, int, uuid, int, int), public.compliance_pack_fail(uuid, uuid, text),
  public.compliance_pack_approved_store(uuid, uuid, text, date, text, int) to service_role;

-- ------------------------------------------------------------------------------------------------ files
-- rule-policy: security compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): pack files are private PDFs, stored only by the server, read by Compliance staff; never replaced or deleted; no configurable value.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-packs', 'compliance-packs', false, 26214400, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 26214400, allowed_mime_types = array['application/pdf'];
drop policy if exists compliance_packs_staff_read on storage.objects;
create policy compliance_packs_staff_read on storage.objects for select to authenticated using (bucket_id = 'compliance-packs' and public.compliance_can_read());

select public.admin_view_attach('public.compliance_packs');
select public.admin_view_attach('public.compliance_pack_events');

-- The new compliance-pack function may report its own server errors (added to whatever list is live).
do $do$
declare names text[] := public.edge_function_names();
begin
  names := array(select distinct x from unnest(names || array['compliance-pack']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
end $do$;
