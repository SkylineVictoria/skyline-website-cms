-- STUDIO-COMPLIANCE (owner 2026-12-26: "AI-Generated, Compliance-Aware Document Drafts"): the Regulatory Register and the compliance
-- matrix of Document Studio.
--   * regulatory_sources / _versions: each official source with its versions (compilation, dates) and whether a person has verified it.
--   * regulatory_requirements: one requirement of a source (exact reference), mandatory or guidance, with when it applies.
--   * regulatory_policy_links: Regulation -> SLIT policy or clause (Document Studio items).
--   * studio_compliance_rows: per document, the reviewer's decision on each applicable requirement, with the exact source and policy
--     versions it was decided against. A decision goes stale when the source or the policy gets a new version.
--   * A document, form or email cannot be published while an applicable mandatory requirement has no current decision
--     (Business rule studio.compliance_review_required). Each published version keeps its matrix (studio_compliance_snapshots).
-- Nothing here is filled in by AI: sources start as "verification required" and requirements are entered and verified by people.
-- Down: drop trigger studio_compliance_gate; drop function studio_compliance, studio_compliance_matrix; drop the six tables;
-- alter table studio_items drop column compliance_context.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create table if not exists public.regulatory_sources (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): what a regulatory source holds; no configurable value.
  title text not null check (char_length(btrim(title)) between 3 and 300),
  identifier text not null default '' check (char_length(identifier) <= 120),
  kind text not null default 'act' check (kind in ('act', 'legislative_instrument', 'standard', 'guidance', 'other')),
  jurisdiction text not null default 'Commonwealth' check (char_length(jurisdiction) <= 80),
  source_url text not null check (source_url ~* '^https://[a-z0-9.-]+\.(gov\.au|edu\.au)(/|$)'),
  status text not null default 'active' check (status in ('active', 'retired')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
comment on table public.regulatory_sources is 'STUDIO-COMPLIANCE: the official regulatory sources (government and regulator sites only), entered and verified by people.';
create table if not exists public.regulatory_source_versions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.regulatory_sources(id),
  version_label text not null check (char_length(btrim(version_label)) between 1 and 120),
  version_url text not null default '' check (version_url = '' or version_url ~* '^https://[a-z0-9.-]+\.(gov\.au|edu\.au)(/|$)'),
  effective_from date,
  superseded_on date,
  -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): a source version is verified by a person, or marked as needing verification; no configurable value.
  verification text not null default 'verification_required' check (verification in ('verified', 'verification_required', 'failed')),
  verified_by uuid, verified_at timestamptz, verify_note text not null default '' check (char_length(verify_note) <= 1000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default clock_timestamp(),
  check (superseded_on is null or effective_from is null or superseded_on >= effective_from),
  check ((verification = 'verified') = (verified_by is not null))
);
create index if not exists regulatory_source_versions_source on public.regulatory_source_versions (source_id, effective_from desc nulls last);
create table if not exists public.regulatory_requirements (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.regulatory_sources(id),
  source_version_id uuid not null references public.regulatory_source_versions(id),
  clause_ref text not null check (char_length(btrim(clause_ref)) between 1 and 120),
  title text not null check (char_length(btrim(title)) between 3 and 300),
  summary text not null default '' check (char_length(summary) <= 4000),
  -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): a requirement is a mandatory obligation or non-binding guidance; no configurable value.
  obligation text not null default 'mandatory' check (obligation in ('mandatory', 'guidance')),
  -- when it applies: {"doc_types": [...], "student_type": "international" | "domestic", "cricos": true, "under_18": true, "department": "..."}; a key left out = any
  applicability jsonb not null default '{}'::jsonb check (jsonb_typeof(applicability) = 'object'),
  status text not null default 'active' check (status in ('active', 'retired')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists regulatory_requirements_source on public.regulatory_requirements (source_id, status);
create table if not exists public.regulatory_policy_links (
  requirement_id uuid not null references public.regulatory_requirements(id),
  item_id uuid not null references public.studio_items(id),
  note text not null default '' check (char_length(note) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (requirement_id, item_id)
);
comment on table public.regulatory_policy_links is 'STUDIO-COMPLIANCE: which approved policy or clause (Document Studio item) answers a requirement.';

alter table public.studio_items add column if not exists compliance_context jsonb not null default '{}'::jsonb check (jsonb_typeof(compliance_context) = 'object');
comment on column public.studio_items.compliance_context is 'STUDIO-COMPLIANCE: who the document is for (student_type, cricos, under_18): picks the requirements that apply.';

create table if not exists public.studio_compliance_rows (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  item_id uuid not null references public.studio_items(id),
  requirement_id uuid not null references public.regulatory_requirements(id),
  -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the statuses of a compliance decision; no configurable value.
  status text not null check (status in ('verified', 'requires_review', 'missing', 'conflicting', 'not_applicable', 'source_verification_required')),
  section text not null default '' check (char_length(section) <= 300),
  decision text not null default '' check (char_length(decision) <= 2000),
  outstanding text not null default '' check (char_length(outstanding) <= 1000),
  -- what it was decided against
  source_version_id uuid not null references public.regulatory_source_versions(id),
  policy_item uuid references public.studio_items(id),
  policy_version uuid references public.studio_versions(id),
  decided_by uuid not null default auth.uid(),
  decided_at timestamptz not null default clock_timestamp(),
  -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): "not applicable" needs its reason; no configurable value.
  check (status <> 'not_applicable' or char_length(btrim(decision)) >= 3)
);
create index if not exists studio_compliance_rows_item on public.studio_compliance_rows (item_id, requirement_id, decided_at desc);
comment on table public.studio_compliance_rows is 'STUDIO-COMPLIANCE: every reviewer decision on a requirement for a document (append only; the newest per requirement counts).';
drop trigger if exists studio_compliance_rows_fixed on public.studio_compliance_rows;
create trigger studio_compliance_rows_fixed before update or delete on public.studio_compliance_rows for each row execute function public.studio_append_only();
create table if not exists public.studio_compliance_snapshots (
  version_id uuid primary key references public.studio_versions(id),
  item_id uuid not null references public.studio_items(id),
  matrix jsonb not null,
  taken_at timestamptz not null default clock_timestamp()
);
comment on table public.studio_compliance_snapshots is 'STUDIO-COMPLIANCE: the compliance matrix as it stood when a document version was published (kept for ever).';
drop trigger if exists studio_compliance_snapshots_fixed on public.studio_compliance_snapshots;
create trigger studio_compliance_snapshots_fixed before update or delete on public.studio_compliance_snapshots for each row execute function public.studio_append_only();

revoke all on table public.regulatory_sources, public.regulatory_source_versions, public.regulatory_requirements, public.regulatory_policy_links, public.studio_compliance_rows, public.studio_compliance_snapshots from public, anon, authenticated;
grant select on table public.regulatory_sources, public.regulatory_source_versions, public.regulatory_requirements, public.regulatory_policy_links, public.studio_compliance_rows, public.studio_compliance_snapshots to authenticated;
grant all on table public.regulatory_sources, public.regulatory_source_versions, public.regulatory_requirements, public.regulatory_policy_links, public.studio_compliance_rows, public.studio_compliance_snapshots to service_role;
alter table public.regulatory_sources enable row level security;
alter table public.regulatory_source_versions enable row level security;
alter table public.regulatory_requirements enable row level security;
alter table public.regulatory_policy_links enable row level security;
alter table public.studio_compliance_rows enable row level security;
alter table public.studio_compliance_snapshots enable row level security;
drop policy if exists regulatory_sources_read on public.regulatory_sources;
create policy regulatory_sources_read on public.regulatory_sources for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists regulatory_source_versions_read on public.regulatory_source_versions;
create policy regulatory_source_versions_read on public.regulatory_source_versions for select to authenticated using (public.cms_is_admin());
drop policy if exists regulatory_requirements_read on public.regulatory_requirements;
create policy regulatory_requirements_read on public.regulatory_requirements for select to authenticated using (public.cms_is_admin());
drop policy if exists regulatory_policy_links_read on public.regulatory_policy_links;
create policy regulatory_policy_links_read on public.regulatory_policy_links for select to authenticated using (public.cms_is_admin());
drop policy if exists studio_compliance_rows_read on public.studio_compliance_rows;
create policy studio_compliance_rows_read on public.studio_compliance_rows for select to authenticated using (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists studio_compliance_snapshots_read on public.studio_compliance_snapshots;
create policy studio_compliance_snapshots_read on public.studio_compliance_snapshots for select to authenticated using (public.cms_is_admin());
select public.admin_view_attach('public.regulatory_sources');
select public.admin_view_attach('public.regulatory_source_versions');
select public.admin_view_attach('public.regulatory_requirements');
select public.admin_view_attach('public.regulatory_policy_links');
select public.admin_view_attach('public.studio_compliance_rows');
select public.admin_view_attach('public.studio_compliance_snapshots');

do $$
begin
  -- rule-policy: business studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): whether a document needs its compliance review before it is published.
  perform public.business_rule_add_setting('studio.compliance_review_required', 'A document needs its compliance review before it is published', 'Documents & Signatures', 'documents/studio', 'studio', 'boolean',
    'true'::jsonb, '{}'::jsonb,
    'When on, a document, form or email in Document Studio cannot be published while a mandatory regulatory requirement that applies to it has no current decision by a reviewer (Verified, or Not applicable with a reason). A decision stops being current when the regulation or the linked policy gets a new version.');
end $$;

-- The compliance matrix of a document: every active requirement that applies to it, with the newest decision and whether it is current.
create or replace function public.studio_compliance_matrix(p_item uuid) returns jsonb
language sql stable security definer set search_path = '' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object(
      'requirement', q.id, 'title', q.title, 'clause_ref', q.clause_ref, 'summary', q.summary, 'obligation', q.obligation,
      'source', s.id, 'source_title', s.title, 'source_url', coalesce(nullif(sv.version_url, ''), s.source_url),
      'source_version', sv.id, 'source_version_label', sv.version_label, 'source_verification', sv.verification, 'effective_from', sv.effective_from,
      'reason', m.reason,
      'policies', coalesce((select jsonb_agg(jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind, 'version', public.studio_latest_published(pi.id),
          'number', (select format('%s.%s.%s.%s', pv.major, pv.minor, pv.patch, pv.revision) from public.studio_versions pv where pv.id = public.studio_latest_published(pi.id))) order by pi.name)
        from public.regulatory_policy_links pl join public.studio_items pi on pi.id = pl.item_id and pi.status = 'active' where pl.requirement_id = q.id), '[]'::jsonb),
      'row', case when r.id is null then null else jsonb_build_object('status', r.status, 'section', r.section, 'decision', r.decision, 'outstanding', r.outstanding,
        'decided_by', r.decided_by, 'decided_at', r.decided_at, 'policy_item', r.policy_item, 'policy_version', r.policy_version) end,
      -- the status that counts now
      'status', case
        when sv.verification <> 'verified' then 'source_verification_required'
        when r.id is null then 'missing'
        when r.source_version_id <> q.source_version_id then 'requires_review'
        when r.policy_item is not null and r.policy_version is distinct from public.studio_latest_published(r.policy_item) then 'requires_review'
        else r.status end,
      'stale', r.id is not null and (r.source_version_id <> q.source_version_id or (r.policy_item is not null and r.policy_version is distinct from public.studio_latest_published(r.policy_item)))
    ) order by s.title, q.clause_ref), '[]'::jsonb)
  from public.studio_items i
  join public.regulatory_requirements q on q.status = 'active'
  join public.regulatory_sources s on s.id = q.source_id and s.status = 'active' and s.tenant_id is not distinct from i.tenant_id
  join public.regulatory_source_versions sv on sv.id = q.source_version_id
  cross join lateral (
    -- it applies when every condition it names matches the document; a condition the document does not answer cannot be ruled out
    select case
      when q.applicability ? 'doc_types' and not (q.applicability -> 'doc_types') ? i.doc_type then null
      when q.applicability ? 'department' and i.department <> '' and q.applicability ->> 'department' <> i.department then null
      when exists (select 1 from jsonb_each(q.applicability - 'doc_types' - 'department') a where i.compliance_context ? a.key and i.compliance_context -> a.key <> a.value) then null
      else concat_ws('; ',
        case when q.applicability ? 'doc_types' then 'document type ' || i.doc_type end,
        (select string_agg(case when i.compliance_context ? a.key then replace(a.key, '_', ' ') || ' = ' || trim(both '"' from a.value::text) else replace(a.key, '_', ' ') || ' not answered for this document, so it cannot be ruled out' end, '; ')
           from jsonb_each(q.applicability - 'doc_types' - 'department') a),
        case when q.applicability = '{}'::jsonb then 'applies to every document' end) end as reason) m
  left join lateral (select * from public.studio_compliance_rows x where x.item_id = i.id and x.requirement_id = q.id order by x.decided_at desc limit 1) r on true
  where i.id = p_item and m.reason is not null;
$fn$;
revoke all on function public.studio_compliance_matrix(uuid) from public, anon, authenticated;

-- Publishing a document keeps its matrix, and is refused while an applicable mandatory requirement is unresolved.
create or replace function public.studio_compliance_gate() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare v_kind text; m jsonb; v_open integer; v_first text;
begin
  if new.state <> 'published' then return new; end if;
  select kind into v_kind from public.studio_items where id = new.item_id;
  if v_kind not in ('document_template', 'form_template', 'email_template') then return new; end if;
  m := public.studio_compliance_matrix(new.item_id);
  if jsonb_array_length(m) = 0 then return new; end if;
  select count(*), min(e ->> 'title') into v_open, v_first from jsonb_array_elements(m) e
   where e ->> 'obligation' = 'mandatory' and e ->> 'status' not in ('verified', 'not_applicable');
  if v_open > 0 and public.rule_bool('studio.compliance_review_required', true) then
    raise exception 'The compliance review is not finished: % mandatory requirement(s) still need a decision (first: %). Open the document''s Compliance tab.', v_open, v_first using errcode = '23514';
  end if;
  insert into public.studio_compliance_snapshots (version_id, item_id, matrix) values (new.id, new.item_id, m);
  return new;
end $fn$;
drop trigger if exists studio_compliance_gate on public.studio_versions;
create trigger studio_compliance_gate after insert on public.studio_versions for each row execute function public.studio_compliance_gate();

-- The register and the reviews (Admins).
create or replace function public.studio_compliance(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $fn$
declare
  me uuid := auth.uid(); t uuid := public.tenant_current();
  s public.regulatory_sources; sv public.regulatory_source_versions; q public.regulatory_requirements; it public.studio_items;
  v_id uuid; e jsonb; v_status text;
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;

  if p_action = 'source_save' then
    if p_args ? 'id' then
      update public.regulatory_sources set title = btrim(p_args ->> 'title'), identifier = coalesce(p_args ->> 'identifier', ''), kind = coalesce(p_args ->> 'kind', kind),
        jurisdiction = coalesce(nullif(btrim(p_args ->> 'jurisdiction'), ''), jurisdiction), source_url = btrim(p_args ->> 'source_url'), status = coalesce(p_args ->> 'status', status)
       where id = (p_args ->> 'id')::uuid and public.tenant_scope(tenant_id) returning id into v_id;
      if v_id is null then raise exception 'The source was not found.' using errcode = 'P0002'; end if;
    else
      insert into public.regulatory_sources (tenant_id, title, identifier, kind, jurisdiction, source_url)
      values (t, btrim(coalesce(p_args ->> 'title', '')), coalesce(p_args ->> 'identifier', ''), coalesce(p_args ->> 'kind', 'act'), coalesce(nullif(btrim(p_args ->> 'jurisdiction'), ''), 'Commonwealth'), btrim(coalesce(p_args ->> 'source_url', '')))
      returning id into v_id;
    end if;
    return jsonb_build_object('id', v_id);
  end if;

  if p_action in ('version_add', 'version_verify') then
    select * into s from public.regulatory_sources where id = (p_args ->> 'source')::uuid;
    if not found or not public.tenant_scope(s.tenant_id) then raise exception 'The source was not found.' using errcode = 'P0002'; end if;
  end if;
  -- a new version of a source (an amendment or a new compilation); with move = true the source's requirements move to it and their
  -- decisions go stale, so every affected document is flagged for review
  if p_action = 'version_add' then
    insert into public.regulatory_source_versions (source_id, version_label, version_url, effective_from, superseded_on)
    values (s.id, btrim(coalesce(p_args ->> 'label', '')), coalesce(p_args ->> 'url', ''), nullif(p_args ->> 'effective_from', '')::date, nullif(p_args ->> 'superseded_on', '')::date) returning * into sv;
    if coalesce((p_args ->> 'move')::boolean, false) then
      update public.regulatory_source_versions set superseded_on = coalesce(superseded_on, sv.effective_from, (now() at time zone 'Australia/Melbourne')::date)
       where source_id = s.id and id <> sv.id and superseded_on is null and (effective_from is null or sv.effective_from is null or effective_from <= sv.effective_from);
      update public.regulatory_requirements set source_version_id = sv.id where source_id = s.id and status = 'active';
    end if;
    return jsonb_build_object('id', sv.id);
  end if;
  -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): a person verifies a source version against the official page and says what was checked; no configurable value.
  if p_action = 'version_verify' then
    v_status := coalesce(p_args ->> 'verification', 'verified');
    if v_status = 'verified' and char_length(btrim(coalesce(p_args ->> 'note', ''))) < 3 then raise exception 'Say what you checked on the official page.' using errcode = '23514'; end if;
    update public.regulatory_source_versions set verification = v_status, verified_by = case when v_status = 'verified' then me end, verified_at = case when v_status = 'verified' then now() end,
      verify_note = left(btrim(coalesce(p_args ->> 'note', '')), 1000) where id = (p_args ->> 'version')::uuid and source_id = s.id;
    if not found then raise exception 'The version was not found.' using errcode = 'P0002'; end if;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'requirement_save' then
    select * into sv from public.regulatory_source_versions where id = (p_args ->> 'source_version')::uuid;
    if not found then raise exception 'Pick the version of the source the requirement comes from.' using errcode = '23514'; end if;
    select * into s from public.regulatory_sources where id = sv.source_id;
    if not public.tenant_scope(s.tenant_id) then raise exception 'The source was not found.' using errcode = 'P0002'; end if;
    if p_args ? 'id' then
      update public.regulatory_requirements set source_version_id = sv.id, clause_ref = btrim(p_args ->> 'clause_ref'), title = btrim(p_args ->> 'title'), summary = coalesce(p_args ->> 'summary', ''),
        obligation = coalesce(p_args ->> 'obligation', obligation), applicability = coalesce(p_args -> 'applicability', applicability), status = coalesce(p_args ->> 'status', status)
       where id = (p_args ->> 'id')::uuid and source_id = s.id returning id into v_id;
      if v_id is null then raise exception 'The requirement was not found.' using errcode = 'P0002'; end if;
    else
      insert into public.regulatory_requirements (source_id, source_version_id, clause_ref, title, summary, obligation, applicability)
      values (s.id, sv.id, btrim(coalesce(p_args ->> 'clause_ref', '')), btrim(coalesce(p_args ->> 'title', '')), coalesce(p_args ->> 'summary', ''), coalesce(p_args ->> 'obligation', 'mandatory'), coalesce(p_args -> 'applicability', '{}'::jsonb))
      returning id into v_id;
    end if;
    return jsonb_build_object('id', v_id);
  end if;

  if p_action in ('link', 'unlink') then
    select * into q from public.regulatory_requirements where id = (p_args ->> 'requirement')::uuid;
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
    if q.id is null or it.id is null or not public.tenant_scope(it.tenant_id) then raise exception 'The requirement or the policy was not found.' using errcode = 'P0002'; end if;
    -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): a requirement is answered by a policy, clause or declaration; no configurable value.
    if it.kind not in ('policy', 'clause', 'declaration', 'body') then raise exception 'Link a policy, a clause or a declaration.' using errcode = '23514'; end if;
    if p_action = 'link' then
      insert into public.regulatory_policy_links (requirement_id, item_id, note) values (q.id, it.id, left(coalesce(p_args ->> 'note', ''), 500)) on conflict do nothing;
    else delete from public.regulatory_policy_links where requirement_id = q.id and item_id = it.id; end if;
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('matrix', 'context', 'decide') then
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
    if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The document was not found.' using errcode = 'P0002'; end if;
  end if;
  if p_action = 'context' then
    update public.studio_items set compliance_context = coalesce(p_args -> 'context', '{}'::jsonb) where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, detail) values (it.tenant_id, it.id, 'compliance_context', coalesce(p_args -> 'context', '{}'::jsonb));
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'matrix' then
    return jsonb_build_object('rows', public.studio_compliance_matrix(it.id), 'context', it.compliance_context, 'doc_type', it.doc_type,
      'required', public.rule_bool('studio.compliance_review_required', true));
  end if;
  -- a reviewer's decision on one requirement, kept with the exact source and policy versions it was made against
  if p_action = 'decide' then
    select e2 into e from jsonb_array_elements(public.studio_compliance_matrix(it.id)) e2 where e2 ->> 'requirement' = p_args ->> 'requirement';
    if e is null then raise exception 'This requirement does not apply to the document.' using errcode = '23514'; end if;
    v_status := p_args ->> 'status';
    -- rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): nothing is marked Verified against a source nobody has verified; no configurable value.
    if v_status = 'verified' and e ->> 'source_verification' <> 'verified' then
      raise exception 'The source has not been verified yet: verify it in the Regulatory Register first.' using errcode = '23514';
    end if;
    if p_args ? 'policy' and not exists (select 1 from jsonb_array_elements(e -> 'policies') p where p ->> 'item' = p_args ->> 'policy') then
      raise exception 'Pick one of the policies linked to this requirement.' using errcode = '23514';
    end if;
    insert into public.studio_compliance_rows (tenant_id, item_id, requirement_id, status, section, decision, outstanding, source_version_id, policy_item, policy_version)
    values (it.tenant_id, it.id, (p_args ->> 'requirement')::uuid, v_status, left(coalesce(p_args ->> 'section', ''), 300), left(coalesce(p_args ->> 'decision', ''), 2000), left(coalesce(p_args ->> 'outstanding', ''), 1000),
            (e ->> 'source_version')::uuid, nullif(p_args ->> 'policy', '')::uuid, public.studio_latest_published(nullif(p_args ->> 'policy', '')::uuid));
    insert into public.studio_events (tenant_id, item_id, action, note, detail) values (it.tenant_id, it.id, 'compliance_decision', left(coalesce(p_args ->> 'decision', ''), 2000),
      jsonb_build_object('requirement', p_args ->> 'requirement', 'status', v_status));
    return jsonb_build_object('ok', true);
  end if;

  -- where an AI draft came from: kept in the item's history (what was asked, what Logi could not cover, what it flagged)
  if p_action = 'ai_draft_log' then
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
    if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The document was not found.' using errcode = 'P0002'; end if;
    insert into public.studio_events (tenant_id, item_id, action, note, detail) values (it.tenant_id, it.id, 'ai_draft', left(coalesce(p_args ->> 'purpose', ''), 2000),
      jsonb_build_object('sections', p_args -> 'sections', 'missing', p_args -> 'missing', 'flags', p_args -> 'flags', 'uncovered', p_args -> 'uncovered', 'questions', p_args -> 'questions'));
    return jsonb_build_object('ok', true);
  end if;

  -- documents whose review is open (for Home): unresolved mandatory requirements
  if p_action = 'attention' then
    return coalesce((select jsonb_agg(jsonb_build_object('item', x.id, 'name', x.name, 'kind', x.kind, 'open', x.n) order by x.n desc, x.name) from (
      select i.id, i.name, i.kind, (select count(*) from jsonb_array_elements(public.studio_compliance_matrix(i.id)) mm where mm ->> 'obligation' = 'mandatory' and mm ->> 'status' not in ('verified', 'not_applicable')) as n
        from public.studio_items i where i.status = 'active' and i.kind in ('document_template', 'form_template', 'email_template') and public.tenant_scope(i.tenant_id)) x where x.n > 0), '[]'::jsonb);
  end if;

  raise exception 'Unknown action.' using errcode = '22023';
end $fn$;
revoke all on function public.studio_compliance(text, jsonb) from public, anon;
grant execute on function public.studio_compliance(text, jsonb) to authenticated, service_role;
