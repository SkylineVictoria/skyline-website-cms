-- STUDIO-POLICY-VERSIONS (owner 2026-12-28: "inside policies each policy can have its own main version ... if letterhead changes it
-- changes 4th digit. If clause gets added or removed second digit changes, if form or other policy depend on it changes 3rd digit,
-- if new policy doc gets uploaded for same first digit changes"; a wording change inside a clause is not the 2nd digit):
--   1. Each policy numbers its own versions (they no longer share one counter with the other policies); a policy starts at 1.0.0.0.
--   2. A published policy version is numbered by the database from what changed since the policy's last published version:
--        1st digit: a new policy document was uploaded for it (content.source changed);
--        2nd digit: a clause was added or removed (the number of headings and numbered or bulleted statements changed);
--        3rd digit: its wording changed otherwise, or a form or another policy it uses changed (any linked part but the letterhead);
--        4th digit: only the letterhead it sits on changed.
--      A higher digit resets the ones after it. Drafts and versions waiting for approval keep their own numbering (not published).
--   3. "Latest" and "in use" order published versions by all four digits.
--   4. The three existing policies are renumbered once, each from 1 (their minor, patch and draft digits are kept).
-- Logos, headers, footers, letterheads, brand kits and every other kind keep STUDIO-UNIQUE-VERSIONS (unique per kind).
-- Down: drop trigger studio_policy_number and function studio_policy_number(); drop index studio_versions_policy_number;
-- recreate studio_versions_number_per_kind without the kind filter (from 20261228120000); restore studio_latest_published and
-- studio_current_version without the revision order; restore studio_versions_check to ((state = 'published') = (revision = 0))
-- once no published policy ends in a letterhead digit (the renumbering is not undone).
-- rules-register: STUDIO-POLICY-VERSIONS (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- the number of clauses in a policy's text: headings plus numbered or bulleted statements
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): what counts as a clause for the 2nd digit; no configurable value.
create or replace function public.studio_clause_count(p_html text) returns integer
language sql immutable set search_path = '' as $fn$
  select coalesce((select count(*) from regexp_matches(coalesce(p_html, ''), '<(h[1-6]|li)[\s>/]', 'gi')), 0)::integer;
$fn$;
revoke all on function public.studio_clause_count(text) from public, anon, authenticated, service_role;

-- the linked parts of a version: role and item of each, letterhead apart
create or replace function public.studio_policy_parts(p_content jsonb, p_letterhead boolean) returns jsonb
language sql immutable set search_path = '' as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('role', x ->> 'role', 'item', x ->> 'item', 'version', x ->> 'version', 'mode', x ->> 'mode') order by x ->> 'role', x ->> 'item'), '[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end) x
   where ((x ->> 'role') = 'letterhead') = p_letterhead;
$fn$;
revoke all on function public.studio_policy_parts(jsonb, boolean) from public, anon, authenticated, service_role;

-- 2. a published policy version takes its number from what changed
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): which digit of a policy's version moves for which change; no configurable value.
create or replace function public.studio_policy_number() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare prev record;
begin
  -- the kind from the item (this trigger may fire before studio_version_kind fills new.kind)
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
  if new.state <> 'published' or new.major >= 1000 or not exists (select 1 from public.studio_items i where i.id = new.item_id and i.kind = 'policy') then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('studio:' || new.item_id::text, 0));
  select v.major, v.minor, v.patch, v.revision, v.content into prev from public.studio_versions v
   where v.item_id = new.item_id and v.state = 'published' and v.major < 1000
   order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
  if not found then
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
    new.major := 1; new.minor := 0; new.patch := 0; new.revision := 0;
  elsif new.content -> 'source' is not null and new.content -> 'source' is distinct from prev.content -> 'source' then
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
    new.major := prev.major + 1; new.minor := 0; new.patch := 0; new.revision := 0;
  elsif public.studio_clause_count(new.content ->> 'html') <> public.studio_clause_count(prev.content ->> 'html') then
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
    new.major := prev.major; new.minor := prev.minor + 1; new.patch := 0; new.revision := 0;
  elsif (new.content ->> 'html') is distinct from (prev.content ->> 'html')
        or public.studio_policy_parts(new.content, false) is distinct from public.studio_policy_parts(prev.content, false)
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
        or public.studio_policy_parts(new.content, true) = public.studio_policy_parts(prev.content, true) then
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
    new.major := prev.major; new.minor := prev.minor; new.patch := prev.patch + 1; new.revision := 0;
  else
    -- only the letterhead it sits on changed
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
    new.major := prev.major; new.minor := prev.minor; new.patch := prev.patch; new.revision := prev.revision + 1;
  end if;
  return new;
end $fn$;
revoke all on function public.studio_policy_number() from public, anon, authenticated, service_role;
drop trigger if exists studio_policy_number on public.studio_versions;
create trigger studio_policy_number before insert on public.studio_versions for each row
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
  when (new.state = 'published') execute function public.studio_policy_number();

-- 1. policies leave the per-kind counter: each policy's own numbers are unique
-- A published policy may end in a letterhead digit (1.1.0.1); every other published version still ends in .0, drafts never do.
alter table public.studio_versions drop constraint if exists studio_versions_check;
alter table public.studio_versions add constraint studio_versions_check
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
  check (((state = 'published') = (revision = 0)) or (state = 'published' and kind = 'policy'));
drop index if exists public.studio_versions_number_per_kind;
create unique index studio_versions_number_per_kind on public.studio_versions (tenant_id, kind, major, minor, patch) nulls not distinct
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
  where state = 'published' and kind <> 'policy';
drop index if exists public.studio_versions_policy_number;
create unique index studio_versions_policy_number on public.studio_versions (item_id, major, minor, patch, revision)
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
  where state = 'published' and kind = 'policy';

-- 3. latest and in use by all four digits
create or replace function public.studio_latest_published(p_item uuid) returns uuid
language sql stable security definer set search_path = '' as $fn$
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): policy numbering, its index and latest-version order; no configurable value.
  select v.id from public.studio_versions v where v.item_id = p_item and v.state = 'published' order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
$fn$;
create or replace function public.studio_current_version(p_item uuid) returns uuid
language sql stable set search_path = '' as $fn$
  select v.id from public.studio_versions v where v.item_id = p_item and v.state = 'published' and v.effective_from <= now()
   order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
$fn$;

-- 4. renumber the existing policies once, each from 1 (versions are otherwise never changed, so the guard is off for this step only)
alter table public.studio_versions disable trigger studio_version_guard;
create temp table studio_policy_renumber as
  select m.item_id, m.major as old_major, (row_number() over (partition by m.item_id order by m.major))::integer as new_major
    from (select distinct v.item_id, v.major from public.studio_versions v
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): one-time renumbering of the existing policies; no configurable value.
           where v.kind = 'policy' and v.state = 'published' and v.major between 1 and 999) m;
update public.studio_versions v set major = 100000 + r.new_major
  from studio_policy_renumber r where r.item_id = v.item_id and r.old_major = v.major;
-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): one-time renumbering of the existing policies; no configurable value.
update public.studio_versions set major = major - 100000 where kind = 'policy' and major >= 100000;
alter table public.studio_versions enable trigger studio_version_guard;
drop table studio_policy_renumber;

-- rule-policy: technical studio-policy-versions 2026-12-28 owner (STUDIO-POLICY-VERSIONS): one-time renumbering of the existing policies; no configurable value.
comment on function public.studio_policy_number() is 'STUDIO-POLICY-VERSIONS: a published policy version is numbered from what changed: upload 1st, clause added or removed 2nd, wording or a part it uses 3rd, letterhead only 4th.';
