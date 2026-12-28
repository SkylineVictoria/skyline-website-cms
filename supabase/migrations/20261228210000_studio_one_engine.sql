-- STUDIO-ONE-ENGINE (owner 2026-12-28, Document Studio relationship and versioning fix, phases 1 and 2): one change engine for every
-- replacement and every new version, in the database only.
--   1. A component reached both directly and through another moves its second digit (direct beats indirect), once per change.
--   2. A new default is one approved change: everything that inherits it, and for the kinds with one in use (logo, header, footer,
--      letterhead, brand kit) everything that still follows another one, moves together or not at all. Pins, overrides chosen for a
--      document and department / document type defaults stay. (Before: the browser published each item by itself, first digit.)
--   3. A letterhead-only change of a policy (4th digit) does not touch the documents that print its wording.
--   4. A version that starts later is not used before its start; a retired version (1000+) is never the one in use of an active item.
--   5. Policies: a clause is compared by what it is, not by how many there are; nothing changed = no version; drafts are numbered
--      0.1.0.n, apart from the published numbers; bringing a policy back resumes the version it had.
--   6. A policy takes the approved letterhead of its document type, department or organisation, and cannot be published without one.
--   7. 'preview' answers with the numbers approval will give; the same functions number the versions.
-- No version, link, issued or signed document is changed by this migration.
-- Down: recreate studio_plan (three arguments), studio_rel, studio, studio_policy_number, studio_next_number, studio_final_version,
-- studio_latest_published and studio_current_version from 20261228150000 and earlier; drop the functions made here and
-- studio_change_set_items.direct; put back studio_versions_item_id_major_minor_patch_revision_key when no draft shares a published number.
-- rules-register: STUDIO-ONE-ENGINE (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- ===== versions in use =====
create or replace function public.studio_latest_published(p_item uuid) returns uuid
language sql stable security definer set search_path = '' as $fn$
  select v.id from public.studio_versions v join public.studio_items i on i.id = v.item_id
   where v.item_id = p_item and v.state = 'published' and (v.major < 1000 or i.status <> 'active')  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
   order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
$fn$;
create or replace function public.studio_current_version(p_item uuid) returns uuid
language sql stable set search_path = '' as $fn$
  select v.id from public.studio_versions v join public.studio_items i on i.id = v.item_id
   where v.item_id = p_item and v.state = 'published' and v.effective_from <= now() and (v.major < 1000 or i.status <> 'active')  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
   order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
$fn$;

-- a link is up to date when it holds the version in use, or a version of the same policy that differs only in its letterhead digit
create or replace function public.studio_link_fresh(p_version uuid, p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $fn$
  select c.id is null or c.id = p_version or exists (
      select 1 from public.studio_versions o where o.id = p_version and o.item_id = p_item and c.kind = 'policy'  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
         and (o.major, o.minor, o.patch) = (c.major, c.minor, c.patch))
    from (select 1) one left join public.studio_versions c on c.id = public.studio_current_version(p_item);
$fn$;
revoke all on function public.studio_link_fresh(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.studio_tree_lock(p_tenant uuid) returns void
language sql volatile security definer set search_path = '' as $fn$
  select pg_advisory_xact_lock(hashtextextended('studio-tree:' || coalesce(p_tenant::text, ''), 0));
$fn$;
revoke all on function public.studio_tree_lock(uuid) from public, anon, authenticated, service_role;

-- the item now registered as a default at exactly one level and scope
create or replace function public.studio_default_at(p_tenant uuid, p_default jsonb) returns uuid
language sql stable security definer set search_path = '' as $fn$
  select d.item_id from public.studio_defaults d where d.tenant_id is not distinct from p_tenant
     and d.level = p_default ->> 'level' and d.scope = p_default ->> 'scope' and d.slot = p_default ->> 'slot';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
$fn$;
revoke all on function public.studio_default_at(uuid, jsonb) from public, anon, authenticated, service_role;

-- ONE-LOGO in the database: a new organisation default of these kinds also takes the links that follow another one of the kind.
-- Never a pin, never an override chosen for one document.
create or replace function public.studio_takes_over(p_kind text, p_role text, p_default jsonb) returns boolean
language sql immutable set search_path = '' as $fn$
  select p_default ->> 'level' = 'organisation' and p_default ->> 'slot' = p_kind  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
     and p_kind in ('logo', 'header', 'footer', 'letterhead', 'brand_kit') and p_role not like 'override\_%' and p_role <> 'relies_on';
$fn$;
revoke all on function public.studio_takes_over(text, text, jsonb) from public, anon, authenticated, service_role;

-- ===== policies: clauses compared by identity =====
-- One row per clause: a heading, a numbered or bulleted statement, or a paragraph that starts with a clause number. head = its own
-- words without the number (renumbering the clauses after an insertion is not a change of those clauses); full = with the text under it.
create or replace function public.studio_clauses(p_html text) returns table (pos bigint, head text, body text)
language sql immutable set search_path = '' as $fn$
  with marked as (
    select regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p_html, ''),
             '<li(\s[^>]*)?>\s*<p(\s[^>]*)?>', E'\x03H', 'gi'), '<(h[1-6]|li)(\s[^>]*)?>', E'\x03H', 'gi'), '<p(\s[^>]*)?>', E'\x03P', 'gi'), '<[^>]*>', ' ', 'g') as t
  ), units as (
    select u.ord, left(u.x, 1) as k, btrim(regexp_replace(replace(replace(substr(u.x, 2), '&nbsp;', ' '), '&amp;', '&'), '\s+', ' ', 'g')) as txt
      from marked m, unnest(string_to_array(E'P' || m.t, E'\x03')) with ordinality u(x, ord)
  ), typed as (
    select ord, txt, (k = 'H' and txt <> '') or (k = 'P' and txt ~ '^(\d+(\.\d+)*[.)]|\d+(\.\d+)+|\(?[A-Za-z0-9]{1,3}\))\s+\S') as clause from units
  ), grouped as (
    select ord, txt, clause, sum(clause::integer) over (order by ord) as g from typed
  )
  select g, min(lower(regexp_replace(txt, '^(\d+(\.\d+)*[.)]?|\(?[A-Za-z0-9]{1,3}\))\s+', ''))) filter (where clause),
         coalesce(string_agg(lower(txt), ' ' order by ord) filter (where not clause), '')
    from grouped where g > 0 group by g;
$fn$;
revoke all on function public.studio_clauses(text) from public, anon, authenticated, service_role;

-- how much two texts share, 0 to 1 (words compared by their first five letters, so "refund" and "refunds" are the same word)
create or replace function public.studio_alike(p_a text, p_b text) returns numeric
language sql immutable set search_path = '' as $fn$
  with a as (select distinct left(w, 5) as w from regexp_split_to_table(lower(coalesce(p_a, '')), '[^[:alnum:]]+') w where w <> ''),
       b as (select distinct left(w, 5) as w from regexp_split_to_table(lower(coalesce(p_b, '')), '[^[:alnum:]]+') w where w <> '')
  select case when (select count(*) from a) + (select count(*) from b) = 0 then 0
              else 2.0 * (select count(*) from a join b using (w)) / ((select count(*) from a) + (select count(*) from b)) end;
$fn$;
revoke all on function public.studio_alike(text, text) from public, anon, authenticated, service_role;

-- true when a clause was added, removed or replaced by another one; false when clauses were only reworded, renumbered or moved
create or replace function public.studio_clauses_changed(p_old text, p_new text) returns boolean
language plpgsql immutable set search_path = '' as $fn$
declare o record; b record; used bigint[] := '{}'; n_old integer; n_new integer; left_old bigint[] := '{}';
begin
  select count(*) into n_old from public.studio_clauses(p_old);
  select count(*) into n_new from public.studio_clauses(p_new);
  if n_old <> n_new then return true; end if;
  for o in select * from public.studio_clauses(p_old) c order by c.pos loop
    select c.pos into b from public.studio_clauses(p_new) c where c.head = o.head and not c.pos = any(used) order by (c.body = o.body) desc, c.pos limit 1;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if found then used := used || b.pos; else left_old := left_old || o.pos; end if;
  end loop;
  -- the clauses left over: each is the closest one of the new text when they share at least half of their words, else another clause
  for o in select * from public.studio_clauses(p_old) c where c.pos = any(left_old) order by c.pos loop
    select c.pos, greatest(public.studio_alike(c.head, o.head), case when o.body <> '' then public.studio_alike(c.body, o.body) else 0 end) as score into b
      from public.studio_clauses(p_new) c where not c.pos = any(used) order by 2 desc, c.pos limit 1;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if not found or b.score < 0.5 then return true; end if;
    used := used || b.pos;
  end loop;
  return false;
end $fn$;
revoke all on function public.studio_clauses_changed(text, text) from public, anon, authenticated, service_role;

-- which digit of a policy's version moves between two contents (the first that applies): 1 a new document was uploaded, 2 a clause was
-- added, removed or replaced, 3 its wording or something it uses changed, 4 only its letterhead changed, 0 nothing changed
create or replace function public.studio_policy_change(p_old jsonb, p_new jsonb) returns integer
language sql stable security definer set search_path = '' as $fn$
  with c as (
    select regexp_replace(coalesce(p_old ->> 'html', ''), '\s+', ' ', 'g') as old_html, regexp_replace(coalesce(p_new ->> 'html', ''), '\s+', ' ', 'g') as new_html,
           public.studio_policy_parts(p_old, false) as old_parts, public.studio_policy_parts(p_new, false) as new_parts
  ), own as (  -- shared clauses printed inside the policy
    select coalesce(array_agg(x.item order by x.item) filter (where x.side = 'old'), '{}') as was, coalesce(array_agg(x.item order by x.item) filter (where x.side = 'new'), '{}') as now
      from (select 'old' as side, e ->> 'item' as item, e ->> 'role' as role from c, jsonb_array_elements(c.old_parts) e
            union all select 'new', e ->> 'item', e ->> 'role' from c, jsonb_array_elements(c.new_parts) e) x
      join public.studio_items i on i.id = x.item::uuid and i.kind = 'clause' where x.role <> 'relies_on'
  )
  select case
      when p_new -> 'source' is not null and p_new -> 'source' is distinct from p_old -> 'source' then 1
      when own.was <> own.now or (c.old_html <> c.new_html and public.studio_clauses_changed(c.old_html, c.new_html)) then 2
      when c.old_html <> c.new_html or c.old_parts <> c.new_parts or (p_old - 'html' - 'parts' - 'source') is distinct from (p_new - 'html' - 'parts' - 'source') then 3
      when public.studio_policy_parts(p_old, true) <> public.studio_policy_parts(p_new, true) then 4  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      else 0 end
    from c, own;
$fn$;
revoke all on function public.studio_policy_change(jsonb, jsonb) from public, anon, authenticated, service_role;
drop function if exists public.studio_clause_count(text);

-- ===== policies: the approved letterhead =====
-- the content with the letterhead a policy sits on: "use the default" takes the default of its document type, department or
-- organisation (that precedence), "follow" the newest version in use of the chosen one, "pin" stays. Nothing approved = unchanged.
create or replace function public.studio_with_letterhead(p_item uuid, p_content jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare it public.studio_items; v_parts jsonb; v_at integer; v_mode text; v_target uuid; v_version uuid;
begin
  select * into it from public.studio_items where id = p_item;
  if it.kind is distinct from 'policy' or jsonb_typeof(p_content) is distinct from 'object' then return p_content; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  v_parts := case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end;
  select (x.ord - 1)::integer into v_at from jsonb_array_elements(v_parts) with ordinality x(e, ord) where x.e ->> 'role' = 'letterhead' limit 1;
  v_mode := case when v_at is null then 'inherit' else coalesce(v_parts -> v_at ->> 'mode', 'follow') end;
  if v_mode = 'pin' then return p_content; end if;
  v_target := case when v_mode = 'inherit' then public.studio_default_item('letterhead', it.department, it.doc_type, it.tenant_id) end;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if v_target is null and v_at is not null then v_target := (v_parts -> v_at ->> 'item')::uuid; end if;
  v_version := public.studio_current_version(v_target);
  if v_version is null then return p_content; end if;
  if v_at is null then
    return p_content || jsonb_build_object('parts', v_parts || jsonb_build_object('role', 'letterhead', 'item', v_target, 'version', v_version, 'mode', 'inherit'));
  end if;
  return p_content || jsonb_build_object('parts', jsonb_set(v_parts, array[v_at::text], (v_parts -> v_at) || jsonb_build_object('item', v_target, 'version', v_version)));
end $fn$;
revoke all on function public.studio_with_letterhead(uuid, jsonb) from public, anon, authenticated, service_role;

create or replace function public.studio_policy_letterhead() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if new.major >= 1000 or not exists (select 1 from public.studio_items i where i.id = new.item_id and i.kind = 'policy') then return new; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  new.content := public.studio_with_letterhead(new.item_id, new.content);
  if new.state = 'published' and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(new.content -> 'parts') = 'array' then new.content -> 'parts' else '[]'::jsonb end) e where e ->> 'role' = 'letterhead') then
    raise exception '"%" has no letterhead. Approve a letterhead and make it the default (Brand, Letterheads), then publish the policy.', (select i.name from public.studio_items i where i.id = new.item_id) using errcode = '23514';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;
  return new;
end $fn$;
revoke all on function public.studio_policy_letterhead() from public, anon, authenticated, service_role;
drop trigger if exists studio_policy_letterhead on public.studio_versions;
-- (fires before studio_policy_number: triggers of one event run in the order of their names)
create trigger studio_policy_letterhead before insert on public.studio_versions for each row execute function public.studio_policy_letterhead();

-- ===== numbering =====
create or replace function public.studio_policy_number() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare prev record; d integer;
begin
  if new.state <> 'published' or new.major >= 1000 or not exists (select 1 from public.studio_items i where i.id = new.item_id and i.kind = 'policy') then return new; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  perform pg_advisory_xact_lock(hashtextextended('studio:' || new.item_id::text, 0));
  select v.major, v.minor, v.patch, v.revision, v.content into prev from public.studio_versions v
   where v.item_id = new.item_id and v.state = 'published' and v.major < 1000
   order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
  if not found then new.major := 1; new.minor := 0; new.patch := 0; new.revision := 0; return new; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  d := public.studio_policy_change(prev.content, new.content);
  if d = 0 then raise exception 'Nothing changed since version %.%.%.%: there is nothing to publish.', prev.major, prev.minor, prev.patch, prev.revision using errcode = '23514'; end if;
  select x.a, x.b, x.c, x.e into new.major, new.minor, new.patch, new.revision from public.studio_policy_next(prev.major, prev.minor, prev.patch, prev.revision, d) x(a, b, c, e);
  return new;
end $fn$;
revoke all on function public.studio_policy_number() from public, anon, authenticated, service_role;

-- the number after one of a policy's numbers when digit 1 to 4 moves (the digits after it start again)
create or replace function public.studio_policy_next(p_major integer, p_minor integer, p_patch integer, p_revision integer, p_digit integer,
  out o_major integer, out o_minor integer, out o_patch integer, out o_revision integer)
language sql immutable set search_path = '' as $fn$
  select p_major + (p_digit = 1)::integer, case when p_digit < 2 then 0 else p_minor + (p_digit = 2)::integer end,  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
         case when p_digit < 3 then 0 else p_patch + (p_digit = 3)::integer end, case when p_digit < 4 then 0 else p_revision + 1 end;
$fn$;
revoke all on function public.studio_policy_next(integer, integer, integer, integer, integer) from public, anon, authenticated, service_role;

-- every other kind: nothing changed = no new published version (a retired item's final copy and its return are not edits)
create or replace function public.studio_version_same() returns trigger
language plpgsql security definer set search_path = '' as $fn$
declare prev record;
begin
  if new.major >= 1000 or new.kind = 'policy' or exists (select 1 from public.studio_versions b where b.id = new.based_on and b.major >= 1000) then return new; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  select v.major, v.minor, v.patch, v.revision, v.content into prev from public.studio_versions v
   where v.item_id = new.item_id and v.state = 'published' and v.major < 1000 order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
  if found and prev.content = new.content then
    raise exception 'Nothing changed since version %.%.%.%: there is nothing to publish.', prev.major, prev.minor, prev.patch, prev.revision using errcode = '23514';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;
  return new;
end $fn$;
revoke all on function public.studio_version_same() from public, anon, authenticated, service_role;
drop trigger if exists studio_version_same on public.studio_versions;
create trigger studio_version_same before insert on public.studio_versions for each row when (new.state = 'published') execute function public.studio_version_same();

-- drafts keep their own numbers: a draft never takes a number a published version has or will get
alter table public.studio_versions drop constraint if exists studio_versions_item_id_major_minor_patch_revision_key;
drop index if exists public.studio_versions_draft_number;
create unique index studio_versions_draft_number on public.studio_versions (item_id, major, minor, patch, revision) where state <> 'published';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.

create or replace function public.studio_next_number(p_item uuid, p_class text, p_publish boolean, out o_major integer, out o_minor integer, out o_patch integer, out o_revision integer)
language plpgsql security definer set search_path = '' as $fn$
declare b record; k record;
begin
  select i.tenant_id, i.kind into k from public.studio_items i where i.id = p_item;
  -- one number at a time per kind, then per item
  perform pg_advisory_xact_lock(hashtextextended('studio-kind:' || coalesce(k.tenant_id::text, '') || ':' || k.kind, 0));
  perform pg_advisory_xact_lock(hashtextextended('studio:' || p_item::text, 0));
  select v.major, v.minor, v.patch into b from public.studio_versions v where v.item_id = p_item and v.state = 'published' and v.major < 1000  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
   order by v.major desc, v.minor desc, v.patch desc limit 1;
  if not p_publish and (not found or k.kind = 'policy') then o_major := 0; o_minor := 1; o_patch := 0;
  elsif not found or p_class = 'major' then o_major := public.studio_free_major(k.tenant_id, k.kind); o_minor := 0; o_patch := 0;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  elsif p_class = 'patch' then o_major := b.major; o_minor := b.minor; o_patch := b.patch + 1;
  else o_major := b.major; o_minor := b.minor + 1; o_patch := 0;
  end if;
  if p_publish then o_revision := 0;
  else
    select coalesce(max(v.revision), 0) + 1 into o_revision from public.studio_versions v
     where v.item_id = p_item and v.major = o_major and v.minor = o_minor and v.patch = o_patch and v.state <> 'published';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;
end $fn$;
revoke all on function public.studio_next_number(uuid, text, boolean) from public, anon, authenticated, service_role;

-- retire: the content in use gets one final number from 1000. Bring back: the next free ordinary number of its kind; a policy numbers
-- itself, nothing in it changed, so it resumes the version it had. An open compliance review keeps the number as it is.
create or replace function public.studio_final_version(p_item uuid, p_retired boolean, p_note text, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
declare it public.studio_items; lv public.studio_versions;
begin
  select * into it from public.studio_items where id = p_item;
  if not p_retired and it.kind = 'policy' then return; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if p_retired then
    select * into lv from public.studio_versions v where v.item_id = p_item and v.state = 'published' and v.major < 1000
     order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;
    if lv.id is null or exists (select 1 from public.studio_versions f where f.item_id = p_item and f.state = 'published' and f.major >= 1000 and f.based_on = lv.id) then return; end if;
  else
    select * into lv from public.studio_versions v where v.item_id = p_item and v.state = 'published' order by v.created_at desc, v.major desc limit 1;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if lv.id is null or lv.major < 1000 then return; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('studio-kind:' || coalesce(it.tenant_id::text, '') || ':' || it.kind, 0));
  begin
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
    values (it.id, it.tenant_id, public.studio_free_major(it.tenant_id, it.kind, p_retired), 0, 0, 0, 'published', lv.content,
            left(case when p_retired then 'Retired' else 'Brought back' end || case when coalesce(p_note, '') <> '' then ': ' || p_note else '' end, 2000),
            'major', lv.id, now(), coalesce(p_note, ''), p_actor, now(), p_actor);
  exception when check_violation then null;
  end;
end $fn$;
revoke all on function public.studio_final_version(uuid, boolean, text, uuid) from public, anon, authenticated, service_role;

-- ===== the plan of a change =====
alter table public.studio_change_set_items add column if not exists direct boolean;
update public.studio_change_set_items set direct = depth <= 1 where direct is null;
alter table public.studio_change_set_items alter column direct set default true;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
alter table public.studio_change_set_items alter column direct set not null;
comment on column public.studio_change_set_items.direct is 'STUDIO-ONE-ENGINE: the item uses the changed component itself (second digit), whatever other way it is also reached; depth is the order of the change.';

-- why an item cannot take a new version now; null = it can
create or replace function public.studio_blocked(p_item uuid) returns text
language plpgsql stable security definer set search_path = '' as $fn$
declare it public.studio_items; cur public.studio_versions; v_open integer;
begin
  select * into it from public.studio_items where id = p_item;
  select * into cur from public.studio_versions where id = public.studio_latest_published(p_item);
  if it.checked_out_by is not null then return 'It is checked out: check it in or release it first.'; end if;
  if exists (select 1 from public.studio_versions x where x.item_id = it.id and x.state in ('draft', 'in_review') and x.created_at > cur.created_at
               and not exists (select 1 from public.studio_versions p where p.based_on = x.id)) then
    return 'It has a draft or a version waiting for approval: finish or reject that first.';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;
  if cur.effective_from > now() then
    return format('Its version %s.%s.%s.%s starts on %s: make this change after that date.', cur.major, cur.minor, cur.patch, cur.revision, to_char(cur.effective_from at time zone 'Australia/Melbourne', 'FMDD FMMonth YYYY'));  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;
  if it.kind = 'policy' and not exists (select 1 from public.studio_links l where l.parent_version_id = cur.id and l.role = 'letterhead')
     and public.studio_default_item('letterhead', it.department, it.doc_type, it.tenant_id) is null then
    return 'It has no letterhead: approve a letterhead and make it the default first.';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;
  if it.kind in ('document_template', 'form_template', 'email_template') and public.rule_bool('studio.compliance_review_required', true) then
    select count(*) into v_open from jsonb_array_elements(public.studio_compliance_matrix(it.id)) e where e ->> 'obligation' = 'mandatory' and e ->> 'status' not in ('verified', 'not_applicable');  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if v_open > 0 then return 'Its compliance review is not finished: open its Compliance tab first.'; end if;
  end if;
  return null;
end $fn$;
revoke all on function public.studio_blocked(uuid) from public, anon, authenticated, service_role;

-- p_default null: what follows a component to its version in use. p_default {level, scope, slot}: what a new default moves.
-- p_next: as if the component already had its next version (for the preview before approval).
drop function if exists public.studio_plan(uuid, jsonb, uuid);
create or replace function public.studio_plan(p_root uuid, p_default jsonb, p_tenant uuid, p_next boolean default false) returns jsonb  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
language plpgsql stable security definer set search_path = '' as $fn$
declare
  frontier uuid[]; prints uuid[]; next_all uuid[]; next_prints uuid[]; depths jsonb := '{}'::jsonb; firsts uuid[]; content_hit uuid[] := '{}'; d integer := 0; k text;
  out jsonb := '[]'::jsonb; pinned jsonb; it public.studio_items; cur public.studio_versions; v_slot text := p_default ->> 'slot'; n record; v_digit integer;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
begin
  -- the links that move: every link of a version in use, never a pin, never "relies on" (a person reviews that wording)
  with uses as (
    select pi.id as item, pi.kind, pi.department, pi.doc_type, l.role, l.mode, l.child_item_id, l.child_version_id, ci.kind as child_kind
      from public.studio_items pi join public.studio_versions pv on pv.item_id = pi.id and pv.state = 'published' join public.studio_links l on l.parent_version_id = pv.id
      join public.studio_items ci on ci.id = l.child_item_id
     where pi.status = 'active' and pi.tenant_id is not distinct from p_tenant and l.mode <> 'pin' and l.role <> 'relies_on'  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
       and ((p_default is null and l.child_item_id = p_root) or (p_default is not null and ci.kind = v_slot))
       and pv.id = public.studio_latest_published(pi.id)
  ), moved as (
    select u.* from uses u where case
      when p_default is null then p_next or not public.studio_link_fresh(u.child_version_id, p_root)
      when u.child_item_id = p_root then not public.studio_link_fresh(u.child_version_id, p_root)
      else (u.mode = 'inherit' or public.studio_takes_over(u.child_kind, u.role, p_default)) and case p_default ->> 'level'  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
             when 'document_type' then u.doc_type = p_default ->> 'scope'
             when 'department' then u.department = p_default ->> 'scope' and not exists (select 1 from public.studio_defaults x where x.tenant_id is not distinct from p_tenant and x.slot = v_slot and x.level = 'document_type' and x.scope = u.doc_type and u.doc_type <> '')
             else not exists (select 1 from public.studio_defaults x where x.tenant_id is not distinct from p_tenant and x.slot = v_slot  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
                               and ((x.level = 'document_type' and x.scope = u.doc_type and u.doc_type <> '') or (x.level = 'department' and x.scope = u.department and u.department <> ''))) end end
  )
  -- prints: the items whose own printed content changes. A policy reached only through the letterhead it sits on is not one of them:
  -- what uses its wording stays as it is.
  select coalesce(array_agg(distinct m.item), '{}'), coalesce(array_agg(distinct m.item) filter (where not (m.kind = 'policy' and m.role = 'letterhead')), '{}') into frontier, prints from moved m;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  firsts := frontier;
  while coalesce(array_length(frontier, 1), 0) > 0 loop
    d := d + 1;
    if d > 12 then raise exception 'These components use each other in a circle, or more than 12 deep: nothing was changed.' using errcode = '23514'; end if;
    select depths || coalesce(jsonb_object_agg(f::text, d), '{}'::jsonb) into depths from unnest(frontier) f;
    content_hit := content_hit || prints;
    select coalesce(array_agg(distinct pi.id), '{}'), coalesce(array_agg(distinct pi.id) filter (where not (pi.kind = 'policy' and l.role = 'letterhead')), '{}') into next_all, next_prints  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
     where l.child_item_id = any(frontier) and l.child_item_id = any(content_hit) and l.mode <> 'pin' and l.role <> 'relies_on' and pi.status = 'active'
       and pi.id <> p_root and pi.tenant_id is not distinct from p_tenant and pv.id = public.studio_latest_published(pi.id);
    frontier := next_all; prints := next_prints;
  end loop;
  for k, d in select e.key, e.value::integer from jsonb_each_text(depths) e order by e.value::integer, e.key loop
    select * into it from public.studio_items where id = k::uuid;
    select * into cur from public.studio_versions where id = public.studio_latest_published(it.id);
    v_digit := case when it.kind = 'policy' then case when it.id = any(content_hit) then 3 else 4 end when it.id = any(firsts) then 2 else 3 end;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    select x.o_major, x.o_minor, x.o_patch, x.o_revision into n from public.studio_policy_next(cur.major, cur.minor, cur.patch, cur.revision, v_digit) x;
    out := out || jsonb_build_object('item', it.id, 'name', it.name, 'kind', it.kind, 'depth', d, 'direct', it.id = any(firsts), 'digit', v_digit, 'from', cur.id,
      'from_number', format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision), 'to_number', format('%s.%s.%s.%s', n.o_major, n.o_minor, n.o_patch, n.o_revision),
      'reason', case when it.kind = 'policy' and v_digit = 4 then 'Its letterhead changes' when it.id = any(firsts) then 'It uses this directly' else 'Something it uses changes' end,  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      'blocked', public.studio_blocked(it.id),
      'automations', coalesce((select jsonb_agg(c.workflow) from public.studio_connections c where c.item_id = it.id and c.active and c.policy = 'latest'), '[]'::jsonb));
  end loop;
  -- pinned exceptions: links that stay on their version
  select coalesce(jsonb_agg(distinct jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind)), '[]'::jsonb) into pinned
    from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
   where l.mode = 'pin' and l.role <> 'relies_on' and pi.status = 'active' and pv.id = public.studio_latest_published(pv.item_id) and pi.tenant_id is not distinct from p_tenant  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
     and (l.child_item_id = p_root or l.child_item_id = any(content_hit)) and not depths ? pi.id::text;
  return jsonb_build_object('items', out, 'pinned', pinned, 'review', coalesce((
      select jsonb_agg(distinct jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind))
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
       where l.role = 'relies_on' and l.mode <> 'pin' and pi.status = 'active' and pv.id = public.studio_latest_published(pv.item_id) and pi.tenant_id is not distinct from p_tenant  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
         and (l.child_item_id = p_root or l.child_item_id = any(content_hit))), '[]'::jsonb));
end $fn$;
revoke all on function public.studio_plan(uuid, jsonb, uuid, boolean) from public, anon, authenticated, service_role;

-- what publishing a content would do, before it is approved
create or replace function public.studio_preview(p_item uuid, p_content jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare it public.studio_items; cur public.studio_versions; v_new jsonb; v_digit integer; v_number text; n record; v_plan jsonb;
begin
  select * into it from public.studio_items where id = p_item;
  select * into cur from public.studio_versions v where v.item_id = p_item and v.state = 'published' and v.major < 1000 order by v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  v_new := public.studio_with_letterhead(p_item, p_content);
  if cur.id is null then
    v_digit := 1; v_number := case when it.kind = 'policy' then 1 else public.studio_free_major(it.tenant_id, it.kind) end || '.0.0.0';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  elsif it.kind = 'policy' then
    v_digit := public.studio_policy_change(cur.content, v_new);
    if v_digit > 0 then select x.o_major, x.o_minor, x.o_patch, x.o_revision into n from public.studio_policy_next(cur.major, cur.minor, cur.patch, cur.revision, v_digit) x;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      v_number := format('%s.%s.%s.%s', n.o_major, n.o_minor, n.o_patch, n.o_revision); end if;
  else
    v_digit := case when cur.content = v_new then 0 else 1 end;
    if v_digit > 0 then v_number := public.studio_free_major(it.tenant_id, it.kind) || '.0.0.0'; end if;
  end if;
  v_plan := case when cur.id is null or v_digit = 0 or (it.kind = 'policy' and v_digit = 4) then jsonb_build_object('items', '[]'::jsonb, 'pinned', '[]'::jsonb, 'review', '[]'::jsonb)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
                 else public.studio_plan(p_item, null, it.tenant_id, true) end;
  return jsonb_build_object('changed', v_digit > 0, 'digit', v_digit, 'from_number', case when cur.id is not null then format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision) end,
    'number', v_number, 'reason', case when cur.id is null then 'Its first published version' when v_digit = 0 then 'Nothing changed' when it.kind <> 'policy' then 'Its own change'  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      when v_digit = 1 then 'A new document was uploaded' when v_digit = 2 then 'A clause was added, removed or replaced' when v_digit = 3 then 'Its wording or something it uses changed' else 'Only its letterhead changed' end,
    'letterhead', case when it.kind = 'policy' then (select jsonb_build_object('item', i.id, 'name', i.name, 'version', v.id, 'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision), 'mode', coalesce(e ->> 'mode', 'follow'))
        from jsonb_array_elements(case when jsonb_typeof(v_new -> 'parts') = 'array' then v_new -> 'parts' else '[]'::jsonb end) e join public.studio_items i on i.id = (e ->> 'item')::uuid join public.studio_versions v on v.id = (e ->> 'version')::uuid
       where e ->> 'role' = 'letterhead' limit 1) end, 'plan', v_plan);  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
end $fn$;
revoke all on function public.studio_preview(uuid, jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.studio_rel(p_action text, p_args jsonb DEFAULT '{}'::jsonb)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := auth.uid();
  t uuid := public.tenant_current();
  it public.studio_items; root public.studio_items; cs public.studio_change_sets;
  cur public.studio_versions; nv public.studio_versions; dv public.studio_versions;
  v_plan jsonb; v_default jsonb; r record; x record; n record;
  v_content jsonb; v_path text[]; v_mode text; v_target uuid; v_new uuid; v_changed boolean;
  v_note text := left(btrim(coalesce(p_args ->> 'note', '')), 2000);
  v_class text := coalesce(nullif(p_args ->> 'class', ''), 'patch');
  v_level text; v_scope text; v_slot text; v_made jsonb := '[]'::jsonb; v_follow jsonb := '[]'::jsonb;
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;

  -- one change of the relationship tree at a time per organisation: a repeated or simultaneous request waits, then sees what the first did
  if p_action in ('prepare', 'set_default', 'approve', 'cancel', 'unset_default', 'confirm') then perform public.studio_tree_lock(t); end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.

  if p_action = 'defaults' then
    return coalesce((select jsonb_agg(jsonb_build_object('level', d.level, 'scope', d.scope, 'slot', d.slot, 'item', d.item_id, 'name', i.name,
        'version', public.studio_current_version(i.id), 'set_at', d.set_at) order by d.slot, d.level, d.scope)
      from public.studio_defaults d join public.studio_items i on i.id = d.item_id where public.tenant_scope(d.tenant_id)), '[]'::jsonb);  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;

  -- components with a newer approved version than the one their users have
  if p_action = 'attention' then
    return coalesce((select jsonb_agg(jsonb_build_object('item', q.id, 'name', q.name, 'kind', q.kind, 'updates', q.n) order by q.n desc, q.name) from (
      select ci.id, ci.name, ci.kind, count(distinct pv.item_id) as n
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
        join public.studio_items ci on ci.id = l.child_item_id
       where l.mode <> 'pin' and l.role <> 'relies_on' and pi.status = 'active' and ci.status = 'active' and public.tenant_scope(pi.tenant_id)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
         and pv.id = public.studio_latest_published(pi.id) and not public.studio_link_fresh(l.child_version_id, ci.id)
       group by ci.id, ci.name, ci.kind) q), '[]'::jsonb);
  end if;

  if p_action = 'reviews' then
    return coalesce((select jsonb_agg(jsonb_build_object('item', q.id, 'name', q.name, 'kind', q.kind, 'because', q.because) order by q.name) from (
      select pi.id, pi.name, pi.kind, jsonb_agg(jsonb_build_object('item', ci.id, 'name', ci.name, 'kind', ci.kind,
               'on', (select format('%s.%s.%s.%s', ov.major, ov.minor, ov.patch, ov.revision) from public.studio_versions ov where ov.id = l.child_version_id),  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
               'now', (select format('%s.%s.%s.%s', lv.major, lv.minor, lv.patch, lv.revision) from public.studio_versions lv where lv.id = public.studio_current_version(ci.id))) order by ci.name) as because
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
        join public.studio_items ci on ci.id = l.child_item_id
       where l.role = 'relies_on' and l.mode <> 'pin' and pi.status = 'active' and public.tenant_scope(pi.tenant_id)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
         and pv.id = public.studio_latest_published(pi.id) and not public.studio_link_fresh(l.child_version_id, ci.id)
       group by pi.id, pi.name, pi.kind) q), '[]'::jsonb);
  end if;

  -- "Still correct": a person has read the item against what it relies on. Its links move to the newest versions and it gets a new
  -- version on the second digit, recorded with who and when. Its own wording is unchanged.
  if p_action = 'confirm' then
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid for update;
    if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The item was not found.' using errcode = 'P0002'; end if;
    select * into cur from public.studio_versions where id = public.studio_latest_published(it.id);
    if cur.id is null then raise exception 'Nothing to review: it has no published version.' using errcode = '23514'; end if;
    -- rule-policy: technical studio-needs-review 2026-12-26 owner (STUDIO-NEEDS-REVIEW): a review is confirmed only when nothing else is in progress on the item; no configurable value.
    if it.checked_out_by is not null then raise exception 'It is checked out: check it in or release it first.' using errcode = '55P03'; end if;
    if exists (select 1 from public.studio_versions q where q.item_id = it.id and q.state in ('draft', 'in_review') and q.created_at > cur.created_at
                 and not exists (select 1 from public.studio_versions p where p.based_on = q.id)) then
      raise exception 'It has a draft or a version waiting for approval: finish or reject that first.' using errcode = '23514';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    end if;
    v_content := cur.content; v_changed := false; v_scope := '';
    for x in select f.*, ci.name as child_name from public.studio_refs(it.kind, cur.content) f join public.studio_items ci on ci.id = f.item where f.role = 'relies_on' loop
      v_path := public.studio_ref_path(it.kind, x.role, x.pos);
      continue when coalesce(cur.content #>> (v_path || 'mode'::text), 'follow') = 'pin';
      v_new := public.studio_current_version(x.item);
      if v_new is not null and not public.studio_link_fresh(x.version, x.item) then
        v_content := jsonb_set(v_content, v_path || 'version'::text, to_jsonb(v_new));
        v_scope := v_scope || case when v_scope = '' then '' else ', ' end || x.child_name || ' ' || (select format('%s.%s.%s.%s', lv.major, lv.minor, lv.patch, lv.revision) from public.studio_versions lv where lv.id = v_new);  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
        v_changed := true;
      end if;
    end loop;
    if not v_changed then raise exception 'Nothing to review: everything it relies on is already the newest version.' using errcode = '23514'; end if;
    perform public.studio_content_check(it.kind, v_content, it.tenant_id);
    select * into n from public.studio_next_number(it.id, 'minor', false);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, n.o_revision, 'draft', v_content,
            left(format('Reviewed against %s: still correct%s', v_scope, case when v_note <> '' then ' (' || v_note || ')' else '' end), 2000), 'minor', cur.id) returning * into dv;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    update public.studio_versions set state = 'in_review' where id = dv.id;
    update public.studio_versions set state = 'approved', review_note = v_note, reviewed_by = me, reviewed_at = now() where id = dv.id;
    select * into n from public.studio_next_number(it.id, 'minor', true);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, 0, 'published', v_content, dv.change_note, 'minor', dv.id, now(), v_note, me, now(), me) returning * into nv;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, nv.id, 'review_confirmed', v_note,
      jsonb_build_object('against', v_scope, 'from', format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision)));
    return jsonb_build_object('ok', true, 'version', nv.id, 'number', format('%s.%s.%s.%s', nv.major, nv.minor, nv.patch, nv.revision));
  end if;

  if p_action in ('relations', 'set_scope', 'impact', 'preview', 'prepare', 'set_default') and p_args ? 'item' then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    select * into it from public.studio_items where id = (p_args ->> 'item')::uuid;
    if not found or not public.tenant_scope(it.tenant_id) then raise exception 'The component was not found.' using errcode = 'P0002'; end if;
  end if;

  if p_action = 'set_scope' then
    update public.studio_items set department = left(btrim(coalesce(p_args ->> 'department', department)), 80), doc_type = left(btrim(coalesce(p_args ->> 'doc_type', doc_type)), 80) where id = it.id;
    insert into public.studio_events (tenant_id, item_id, action, detail) values (it.tenant_id, it.id, 'set_scope', jsonb_build_object('department', p_args ->> 'department', 'doc_type', p_args ->> 'doc_type'));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'relations' then
    select * into cur from public.studio_versions where id = coalesce(public.studio_latest_published(it.id),
      (select v.id from public.studio_versions v where v.item_id = it.id order by v.created_at desc limit 1));  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    return jsonb_build_object(
      'uses', coalesce((select jsonb_agg(jsonb_build_object('role', l.role, 'mode', l.mode, 'item', ci.id, 'name', ci.name, 'kind', ci.kind,
          'number', format('%s.%s.%s.%s', cv.major, cv.minor, cv.patch, cv.revision),
          'latest', (select format('%s.%s.%s.%s', lv.major, lv.minor, lv.patch, lv.revision) from public.studio_versions lv where lv.id = public.studio_current_version(ci.id)),  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
          'update', l.mode <> 'pin' and not public.studio_link_fresh(l.child_version_id, ci.id), 'version', l.child_version_id,
          'default_item', case when l.mode = 'inherit' then public.studio_default_item(ci.kind, it.department, it.doc_type, it.tenant_id) end) order by l.position, l.role)
        from public.studio_links l join public.studio_items ci on ci.id = l.child_item_id join public.studio_versions cv on cv.id = l.child_version_id
       where l.parent_version_id = cur.id), '[]'::jsonb),
      'used_by', coalesce((select jsonb_agg(distinct jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind, 'mode', l.mode, 'role', l.role, 'version', pv.id,
          'uses', (select format('%s.%s.%s.%s', uv.major, uv.minor, uv.patch, uv.revision) from public.studio_versions uv where uv.id = l.child_version_id),  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
          'number', format('%s.%s.%s.%s', pv.major, pv.minor, pv.patch, pv.revision), 'current', public.studio_link_fresh(l.child_version_id, it.id)))
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
       where l.child_item_id = it.id and pi.status = 'active' and pv.id = public.studio_latest_published(pi.id)), '[]'::jsonb),  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      'default_for', coalesce((select jsonb_agg(jsonb_build_object('level', d.level, 'scope', d.scope)) from public.studio_defaults d where d.item_id = it.id), '[]'::jsonb),
      'automations', coalesce((select jsonb_agg(jsonb_build_object('workflow', c.workflow, 'policy', c.policy)) from public.studio_connections c where c.item_id = it.id and c.active), '[]'::jsonb),
      'department', it.department, 'doc_type', it.doc_type,
      'impact', public.studio_plan(it.id, null, it.tenant_id));
  end if;

  -- a change of default: {level, scope, item}; the slot is the item's kind
  if p_action in ('impact', 'prepare', 'set_default') and p_args ? 'level' then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    v_level := p_args ->> 'level'; v_scope := left(btrim(coalesce(p_args ->> 'scope', '')), 80); v_slot := it.kind;
    if v_level not in ('organisation', 'department', 'document_type') then raise exception 'Pick where the default applies.' using errcode = '23514'; end if;
    if (v_level = 'organisation') <> (v_scope = '') then raise exception 'Name the department or the document type.' using errcode = '23514'; end if;
    -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): only an active, published component can be a default; no configurable value.
    if it.status <> 'active' then raise exception 'A retired component cannot be the default: bring it back first.' using errcode = '23514'; end if;
    if public.studio_latest_published(it.id) is null then raise exception 'Publish it first: only a published component can be the default.' using errcode = '23514'; end if;
    if public.studio_current_version(it.id) is null then raise exception 'Its approved version has not started yet: make it the default from its start date.' using errcode = '23514'; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    v_default := jsonb_build_object('level', v_level, 'scope', v_scope, 'slot', v_slot, 'item', it.id);
  end if;

  if p_action = 'impact' then return public.studio_plan(it.id, v_default, it.tenant_id); end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.

  -- STUDIO-ONE-ENGINE: what approving this content would do: its own next number and why, and every component that would follow it.
  -- The same functions number the versions when they are published, so the preview is what happens.
  if p_action = 'preview' then
    v_content := coalesce(p_args -> 'content', it.working_content,
      (select v.content from public.studio_versions v where v.item_id = it.id order by v.created_at desc, v.major desc, v.minor desc, v.patch desc, v.revision desc limit 1));  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    return public.studio_preview(it.id, v_content);
  end if;

  if p_action = 'unset_default' then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    v_level := p_args ->> 'level'; v_scope := coalesce(p_args ->> 'scope', '');
    for r in delete from public.studio_defaults d where public.tenant_scope(d.tenant_id) and d.level = v_level and d.scope = v_scope and d.slot = p_args ->> 'slot' returning * loop
      insert into public.studio_default_log (tenant_id, level, scope, slot, item_id) values (r.tenant_id, r.level, r.scope, r.slot, null);
      insert into public.studio_events (tenant_id, item_id, action, detail) values (r.tenant_id, r.item_id, 'unset_default', jsonb_build_object('level', r.level, 'scope', r.scope));
    end loop;
    return jsonb_build_object('ok', true);
  end if;

  if p_action in ('prepare', 'set_default') then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    -- finishing what follows the item in use (a screen does this by itself) never makes it the default again when someone has changed it since
    if p_action = 'set_default' and p_args ->> 'keep' = 'true' and public.studio_default_at(it.tenant_id, v_default) is distinct from it.id then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      return jsonb_build_object('ok', true, 'unchanged', true);
    end if;
    v_plan := public.studio_plan(it.id, v_default, it.tenant_id);
    if v_default is not null and jsonb_array_length(v_plan -> 'items') = 0 and exists (select 1 from public.studio_defaults d  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
         where d.tenant_id is not distinct from it.tenant_id and d.level = v_level and d.scope = v_scope and d.slot = v_slot and d.item_id = it.id) then
      return jsonb_build_object('ok', true, 'unchanged', true, 'plan', v_plan);
    end if;
    if v_default is null and jsonb_array_length(v_plan -> 'items') = 0 then raise exception 'Nothing follows this component, or everything is already up to date.' using errcode = '23514'; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    update public.studio_change_sets set state = 'cancelled', closed_by = me, closed_at = now()
     where state = 'open' and root_item = it.id and tenant_id is not distinct from it.tenant_id and (new_default - 'was') is not distinct from v_default;
    insert into public.studio_change_sets (tenant_id, root_item, root_version, new_default, note)
    values (it.tenant_id, it.id, public.studio_current_version(it.id), v_default || jsonb_build_object('was', public.studio_default_at(it.tenant_id, v_default)), v_note) returning * into cs;
    insert into public.studio_change_set_items (set_id, item_id, from_version, depth, direct)
    select cs.id, (e ->> 'item')::uuid, (e ->> 'from')::uuid, (e ->> 'depth')::integer, (e ->> 'direct')::boolean from jsonb_array_elements(v_plan -> 'items') e;
    -- a default nothing inherits yet is simply set
    if not (p_action = 'set_default' and jsonb_array_length(v_plan -> 'items') = 0) then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      return jsonb_build_object('set', cs.id, 'plan', v_plan);
    end if;
    p_args := jsonb_build_object('set', cs.id);
    p_action := 'approve';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  end if;

  if p_action in ('approve', 'cancel') then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    select * into cs from public.studio_change_sets where id = (p_args ->> 'set')::uuid for update;
    if not found or not public.tenant_scope(cs.tenant_id) then raise exception 'The change was not found.' using errcode = 'P0002'; end if;
    -- approving a change again returns what the first approval made; nothing is made twice
    if cs.state = 'published' and p_action = 'approve' then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      return jsonb_build_object('ok', true, 'set', cs.id, 'already', true, 'follow', '[]'::jsonb, 'made', coalesce((
        select jsonb_agg(jsonb_build_object('item', i.id, 'name', i.name, 'version', v.id, 'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision)) order by ci.depth, i.name)
          from public.studio_change_set_items ci join public.studio_items i on i.id = ci.item_id join public.studio_versions v on v.id = ci.to_version where ci.set_id = cs.id), '[]'::jsonb));
    end if;
    if cs.state <> 'open' then raise exception 'This change is already %.', cs.state using errcode = '23514'; end if;
    if p_action = 'cancel' then
      update public.studio_change_sets set state = 'cancelled', closed_by = me, closed_at = now() where id = cs.id;
      return jsonb_build_object('ok', true);
    end if;
    select * into root from public.studio_items where id = cs.root_item;
    if exists (select 1 from public.studio_change_set_items where set_id = cs.id) and not public.rule_bool('studio.change_set_batch_approval', true) then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      raise exception 'Approving connected documents together is switched off (Business rules): update and approve each document by itself.' using errcode = '23514';
    end if;
    -- rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): a change is approved only as it was reviewed; if anything moved since, it is prepared again; no configurable value.
    if cs.root_version is distinct from public.studio_current_version(root.id) then raise exception 'The component changed since this was prepared: prepare the change again.' using errcode = '23514'; end if;
    if v_class not in ('major', 'minor', 'patch') then raise exception 'Pick major, minor or patch.' using errcode = '23514'; end if;
    -- the plan is made again: an item that started using the component since the change was prepared must not be left behind
    if exists (select 1 from jsonb_array_elements(public.studio_plan(root.id, cs.new_default, cs.tenant_id) -> 'items') e  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
                where not exists (select 1 from public.studio_change_set_items ci where ci.set_id = cs.id and ci.item_id = (e ->> 'item')::uuid)) then
      raise exception 'Another item uses it since this was prepared: prepare the change again.' using errcode = '23514';
    end if;
    -- every item of the change is locked first, in one order, so two changes never wait for each other
    perform 1 from public.studio_items i where i.id in (select ci.item_id from public.studio_change_set_items ci where ci.set_id = cs.id) order by i.id for update;
    -- approved as it was reviewed: another default set since then is not undone
    if cs.new_default ? 'was' and public.studio_default_at(cs.tenant_id, cs.new_default) is distinct from root.id  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
       and public.studio_default_at(cs.tenant_id, cs.new_default)::text is distinct from cs.new_default ->> 'was' then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      raise exception 'Someone else changed the one in use since this was prepared: prepare the change again.' using errcode = '23514';
    end if;
    if cs.new_default is not null and public.studio_default_at(cs.tenant_id, cs.new_default) is distinct from root.id then
      insert into public.studio_defaults (tenant_id, level, scope, slot, item_id, set_by)
      values (cs.tenant_id, cs.new_default ->> 'level', cs.new_default ->> 'scope', cs.new_default ->> 'slot', root.id, me)  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), level, scope, slot) do update set item_id = excluded.item_id, set_by = me, set_at = clock_timestamp();
      insert into public.studio_default_log (tenant_id, level, scope, slot, item_id, change_set) values (cs.tenant_id, cs.new_default ->> 'level', cs.new_default ->> 'scope', cs.new_default ->> 'slot', root.id, cs.id);
      insert into public.studio_events (tenant_id, item_id, action, detail) values (cs.tenant_id, root.id, 'make_default', cs.new_default - 'item' - 'was');
    end if;
    -- every item, nearest first: its links move to the versions now in use; one new published version each. Any failure undoes it all.
    for r in select ci.*, i.kind, i.name, i.tenant_id as i_tenant, i.department, i.doc_type, i.checked_out_by from public.studio_change_set_items ci join public.studio_items i on i.id = ci.item_id where ci.set_id = cs.id order by ci.depth, ci.item_id loop
      select * into cur from public.studio_versions where id = public.studio_latest_published(r.item_id);
      if cur.id is distinct from r.from_version then raise exception '"%" changed since this was prepared: prepare the change again.', r.name using errcode = '23514'; end if;
      if r.checked_out_by is not null then raise exception '"%" is checked out: check it in or release it first. Nothing was changed.', r.name using errcode = '55P03'; end if;
      if exists (select 1 from public.studio_versions q where q.item_id = r.item_id and q.state in ('draft', 'in_review') and q.created_at > cur.created_at
                   and not exists (select 1 from public.studio_versions p where p.based_on = q.id)) then
        raise exception '"%" has a draft or a version waiting for approval: finish or reject that first. Nothing was changed.', r.name using errcode = '23514';  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      end if;
      v_content := cur.content; v_changed := false;
      for x in select f.*, ci.kind as child_kind from public.studio_refs(r.kind, cur.content) f join public.studio_items ci on ci.id = f.item loop
        v_path := public.studio_ref_path(r.kind, x.role, x.pos);
        v_mode := coalesce(cur.content #>> (v_path || 'mode'::text), 'follow');
        continue when v_mode = 'pin' or x.role = 'relies_on'; /* STUDIO-NEEDS-REVIEW */
        v_target := x.item;
        if cs.new_default is not null and v_mode = 'follow' and public.studio_takes_over(x.child_kind, x.role, cs.new_default) then v_mode := 'inherit'; end if;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
        if v_mode = 'inherit' then v_target := coalesce(public.studio_default_item(x.child_kind, r.department, r.doc_type, r.i_tenant), x.item); end if;
        v_new := public.studio_current_version(v_target);
        if v_new is not null and (v_target <> x.item or v_new <> x.version) then
          v_content := jsonb_set(jsonb_set(jsonb_set(v_content, v_path || 'item'::text, to_jsonb(v_target)), v_path || 'version'::text, to_jsonb(v_new)), v_path || 'mode'::text, to_jsonb(v_mode));
          v_changed := v_changed or not public.studio_link_fresh(x.version, v_target);
        end if;
      end loop;
      -- rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): a letterhead part that came from its brand kit follows the kit; a part chosen by hand stays; no configurable value.
      if r.kind = 'letterhead' and jsonb_typeof(v_content -> 'brand_kit') = 'object' and (cur.content #>> '{brand_kit,version}') is distinct from (v_content #>> '{brand_kit,version}') then
        declare kit_old jsonb; kit_new jsonb; s text;
        begin
          select content into kit_old from public.studio_versions where id = (cur.content #>> '{brand_kit,version}')::uuid;
          select content into kit_new from public.studio_versions where id = (v_content #>> '{brand_kit,version}')::uuid;
          foreach s in array array['logo', 'colours', 'font', 'header', 'footer'] loop
            if (cur.content -> s ->> 'item') is not distinct from (kit_old -> s ->> 'item') then
              if kit_new ? s then v_content := jsonb_set(v_content, array[s], jsonb_build_object('item', kit_new -> s -> 'item', 'version', to_jsonb(public.studio_current_version((kit_new -> s ->> 'item')::uuid)), 'mode', 'follow'));
              else v_content := v_content - s; end if;
            end if;
          end loop;
        end;
      end if;
      continue when not v_changed;
      perform public.studio_content_check(r.kind, v_content, r.i_tenant);
      select * into n from public.studio_next_number(r.item_id, case when r.direct then 'minor' else 'patch' end, false) /* STUDIO-LEVEL-VERSIONS */;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on)
      values (r.item_id, r.i_tenant, n.o_major, n.o_minor, n.o_patch, n.o_revision, 'draft', v_content,
              left(format('Because %s changed to %s (%s)%s', root.name,
          coalesce((select format('%s.%s.%s.%s', rv.major, rv.minor, rv.patch, rv.revision) from public.studio_versions rv where rv.id = public.studio_current_version(root.id)), 'its new version'),  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
          case when r.direct then 'used directly' else r.depth || ' levels down' end,
          case when v_note <> '' then ': ' || v_note else '' end), 2000), case when r.direct then 'minor' else 'patch' end, cur.id) returning * into dv;
      update public.studio_versions set state = 'in_review' where id = dv.id;
      update public.studio_versions set state = 'approved', review_note = v_note, reviewed_by = me, reviewed_at = now() where id = dv.id;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      select * into n from public.studio_next_number(r.item_id, case when r.direct then 'minor' else 'patch' end, true);
      insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
      values (r.item_id, r.i_tenant, n.o_major, n.o_minor, n.o_patch, 0, 'published', v_content, dv.change_note, dv.release_class, dv.id, now(), v_note, me, now(), me) returning * into nv;
      update public.studio_change_set_items set to_version = nv.id where set_id = cs.id and item_id = r.item_id;
      insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (r.i_tenant, r.item_id, nv.id, 'publish', v_note,
        jsonb_build_object('change_set', cs.id, 'root', root.id, 'from', format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision)));
      v_made := v_made || jsonb_build_object('item', r.item_id, 'name', r.name, 'version', nv.id, 'number', format('%s.%s.%s.%s', nv.major, nv.minor, nv.patch, nv.revision));  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      if exists (select 1 from public.studio_connections c where c.item_id = r.item_id and c.active and c.policy = 'latest') then v_follow := v_follow || to_jsonb(r.item_id); end if;
    end loop;
    update public.studio_change_sets set state = 'published', closed_by = me, closed_at = now() where id = cs.id;
    return jsonb_build_object('ok', true, 'set', cs.id, 'made', v_made, 'follow', v_follow);
  end if;

  raise exception 'Unknown action.' using errcode = '22023';
end $function$;

-- ===== public.studio: check in without a change, one tree change at a time, retire by the version in use =====
do $do$
declare d text; r record;
begin
  d := pg_get_functiondef('public.studio(text, jsonb)'::regprocedure);
  if position('STUDIO-ONE-ENGINE' in d) = 0 then
    for r in select * from (values
      ($q$  -- every other action works on one item (or one version of it)$q$,
       $q$  if p_action in ('approve', 'retire', 'reactivate', 'delete') then perform public.studio_tree_lock(t); end if; /* STUDIO-ONE-ENGINE */  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  -- every other action works on one item (or one version of it)$q$),
      ($q$    v_content := coalesce(p_args -> 'content', it.working_content);$q$,
       $q$    v_content := public.studio_with_letterhead(it.id, coalesce(p_args -> 'content', it.working_content));
    select * into v from public.studio_versions x where x.item_id = it.id order by x.created_at desc, x.major desc, x.minor desc, x.patch desc, x.revision desc limit 1;  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if v.content = v_content and v.state = 'published' then
      raise exception 'Nothing changed since version %.%.%.%: there is nothing to save.', v.major, v.minor, v.patch, v.revision using errcode = '23514';
    end if;
    if v.content = v_content and v.state = 'draft' then  -- the same draft again: it is kept, not repeated
      update public.studio_items set checked_out_by = null, checked_out_at = null, working_from = null, working_content = null where id = it.id;
      return jsonb_build_object('version', v.id, 'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision), 'unchanged', true);
    end if;$q$),
      ($q$                 and not exists (select 1 from public.studio_versions nv where nv.item_id = pv.item_id and nv.state = 'published'$q$,
       $q$                 and pv.id = public.studio_latest_published(pv.item_id) and not exists (select 1 from public.studio_versions nv where nv.item_id = pv.item_id and nv.state = 'published' and nv.major < 1000$q$)
      ) x(a, b) loop
      if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> 1 then raise exception 'studio did not have the expected text: %', left(r.a, 80); end if;
      d := replace(d, r.a, r.b);
    end loop;
    execute d;
  end if;
end $do$;

-- a compliance decision made against a policy stays good when only the policy's letterhead changed
do $do$
declare d text; r record;
begin
  d := pg_get_functiondef('public.studio_compliance_matrix(uuid)'::regprocedure);
  if position('studio_link_fresh' in d) = 0 then
    if (length(d) - length(replace(d, 'r.policy_version is distinct from public.studio_latest_published(r.policy_item)', ''))) / length('r.policy_version is distinct from public.studio_latest_published(r.policy_item)') <> 2 then  -- rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): relationships, numbering and letterheads of Document Studio (fixed rules STUDIO-ONE-ENGINE); no configurable value.
      raise exception 'studio_compliance_matrix did not have the expected text';
    end if;
    execute replace(d, 'r.policy_version is distinct from public.studio_latest_published(r.policy_item)', 'not coalesce(public.studio_link_fresh(r.policy_version, r.policy_item), false)');
  end if;
end $do$;
