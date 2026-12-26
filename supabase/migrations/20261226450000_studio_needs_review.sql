-- STUDIO-NEEDS-REVIEW (owner 2026-12-26: "Flag relying policies as needs review instead of auto update" ... "Yes go"):
-- wording that relies on other wording is no longer updated automatically. When a policy, clause, declaration or reusable section
-- that others rely on gets a new approved version:
--   * parts printed as they are (logo, header, footer, letterhead, a policy linked into a document as a section) still update in the
--     same approval, as before;
--   * an item that RELIES ON the changed one (link role relies_on) is not touched: it "needs review" until a person reads it and
--     either confirms it is still correct (studio_rel 'confirm': a new version on the second digit, with who and when), or edits it.
-- "Needs review" is not stored: it is true while the version in use relies on (follows) a version that is not the newest approved.
-- Functions patched in place. Down: restore studio_plan and studio_rel from 20261226430000.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $do$
declare d text;
begin
  -- 1. the update plan leaves relying items out (and does not travel up through them), and lists them under "review"
  d := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace where ns.nspname = 'public' and p.proname = 'studio_plan'));
  if position('STUDIO-NEEDS-REVIEW' in d) = 0 then
    if position($q$where l.child_item_id = p_root and l.mode <> 'pin' and pi.status = 'active'$q$ in d) = 0
       or position($q$where l.child_item_id = any(frontier) and l.mode <> 'pin' and pi.status = 'active'$q$ in d) = 0
       or position($q$return jsonb_build_object('items', out, 'pinned', pinned);$q$ in d) = 0 then raise exception 'studio_plan did not have the expected text'; end if;
    -- rule-policy: technical studio-needs-review 2026-12-26 owner (STUDIO-NEEDS-REVIEW): wording that relies on changed wording is reviewed by a person, not updated automatically (fixed rule STUDIO-NEEDS-REVIEW); no configurable value.
    d := replace(d, $q$where l.child_item_id = p_root and l.mode <> 'pin' and pi.status = 'active'$q$, $q$where l.child_item_id = p_root and l.mode <> 'pin' and l.role <> 'relies_on' /* STUDIO-NEEDS-REVIEW */ and pi.status = 'active'$q$);
    d := replace(d, $q$where l.child_item_id = any(frontier) and l.mode <> 'pin' and pi.status = 'active'$q$, $q$where l.child_item_id = any(frontier) and l.mode <> 'pin' and l.role <> 'relies_on' and pi.status = 'active'$q$);
    d := replace(d, $q$return jsonb_build_object('items', out, 'pinned', pinned);$q$, $q$return jsonb_build_object('items', out, 'pinned', pinned, 'review', coalesce((
      select jsonb_agg(distinct jsonb_build_object('item', pi.id, 'name', pi.name, 'kind', pi.kind))
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
       where l.role = 'relies_on' and l.mode <> 'pin' and pi.status = 'active' and pv.id = public.studio_latest_published(pv.item_id) and pi.tenant_id is not distinct from p_tenant
         and (l.child_item_id = p_root or depths ? l.child_item_id::text)), '[]'::jsonb));$q$);
    execute d;
  end if;

  d := pg_get_functiondef('public.studio_rel(text, jsonb)'::regprocedure);
  if position('STUDIO-NEEDS-REVIEW' in d) = 0 then
    if position($q$continue when v_mode = 'pin';$q$ in d) = 0
       or position($q$where l.mode <> 'pin' and pi.status = 'active' and ci.status = 'active' and public.tenant_scope(pi.tenant_id)$q$ in d) = 0
       or position($q$  if p_action in ('relations', 'set_scope', 'impact', 'prepare', 'set_default') and p_args ? 'item' then$q$ in d) = 0 then raise exception 'studio_rel did not have the expected text'; end if;
    -- 2. a grouped approval never moves a "relies on" link
    d := replace(d, $q$continue when v_mode = 'pin';$q$, $q$continue when v_mode = 'pin' or x.role = 'relies_on'; /* STUDIO-NEEDS-REVIEW */$q$);
    -- 3. "updates waiting" no longer counts relying items (they are reviewed, not updated)
    d := replace(d, $q$where l.mode <> 'pin' and pi.status = 'active' and ci.status = 'active' and public.tenant_scope(pi.tenant_id)$q$, $q$where l.mode <> 'pin' and l.role <> 'relies_on' and pi.status = 'active' and ci.status = 'active' and public.tenant_scope(pi.tenant_id)$q$);
    -- 4. the list of items that need review, and the confirmation
    d := replace(d, $q$  if p_action in ('relations', 'set_scope', 'impact', 'prepare', 'set_default') and p_args ? 'item' then$q$, $q$  if p_action = 'reviews' then
    return coalesce((select jsonb_agg(jsonb_build_object('item', q.id, 'name', q.name, 'kind', q.kind, 'because', q.because) order by q.name) from (
      select pi.id, pi.name, pi.kind, jsonb_agg(jsonb_build_object('item', ci.id, 'name', ci.name, 'kind', ci.kind,
               'on', (select format('%s.%s.%s.%s', ov.major, ov.minor, ov.patch, ov.revision) from public.studio_versions ov where ov.id = l.child_version_id),
               'now', (select format('%s.%s.%s.%s', lv.major, lv.minor, lv.patch, lv.revision) from public.studio_versions lv where lv.id = public.studio_latest_published(ci.id))) order by ci.name) as because
        from public.studio_links l join public.studio_versions pv on pv.id = l.parent_version_id join public.studio_items pi on pi.id = pv.item_id
        join public.studio_items ci on ci.id = l.child_item_id
       where l.role = 'relies_on' and l.mode <> 'pin' and pi.status = 'active' and public.tenant_scope(pi.tenant_id)
         and pv.id = public.studio_latest_published(pi.id) and l.child_version_id is distinct from public.studio_latest_published(ci.id)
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
      raise exception 'It has a draft or a version waiting for approval: finish or reject that first.' using errcode = '23514';
    end if;
    v_content := cur.content; v_changed := false; v_scope := '';
    for x in select f.*, ci.name as child_name from public.studio_refs(it.kind, cur.content) f join public.studio_items ci on ci.id = f.item where f.role = 'relies_on' loop
      v_path := public.studio_ref_path(it.kind, x.role, x.pos);
      continue when coalesce(cur.content #>> (v_path || 'mode'::text), 'follow') = 'pin';
      v_new := public.studio_latest_published(x.item);
      if v_new is not null and v_new <> x.version then
        v_content := jsonb_set(v_content, v_path || 'version'::text, to_jsonb(v_new));
        v_scope := v_scope || case when v_scope = '' then '' else ', ' end || x.child_name || ' ' || (select format('%s.%s.%s.%s', lv.major, lv.minor, lv.patch, lv.revision) from public.studio_versions lv where lv.id = v_new);
        v_changed := true;
      end if;
    end loop;
    if not v_changed then raise exception 'Nothing to review: everything it relies on is already the newest version.' using errcode = '23514'; end if;
    perform public.studio_content_check(it.kind, v_content, it.tenant_id);
    select * into n from public.studio_next_number(it.id, 'minor', false);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, n.o_revision, 'draft', v_content,
            left(format('Reviewed against %s: still correct%s', v_scope, case when v_note <> '' then ' (' || v_note || ')' else '' end), 2000), 'minor', cur.id) returning * into dv;
    update public.studio_versions set state = 'in_review' where id = dv.id;
    update public.studio_versions set state = 'approved', review_note = v_note, reviewed_by = me, reviewed_at = now() where id = dv.id;
    select * into n from public.studio_next_number(it.id, 'minor', true);
    insert into public.studio_versions (item_id, tenant_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by)
    values (it.id, it.tenant_id, n.o_major, n.o_minor, n.o_patch, 0, 'published', v_content, dv.change_note, 'minor', dv.id, now(), v_note, me, now(), me) returning * into nv;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, nv.id, 'review_confirmed', v_note,
      jsonb_build_object('against', v_scope, 'from', format('%s.%s.%s.%s', cur.major, cur.minor, cur.patch, cur.revision)));
    return jsonb_build_object('ok', true, 'version', nv.id, 'number', format('%s.%s.%s.%s', nv.major, nv.minor, nv.patch, nv.revision));
  end if;

  if p_action in ('relations', 'set_scope', 'impact', 'prepare', 'set_default') and p_args ? 'item' then$q$);
    execute d;
  end if;
end $do$;
-- rules-register: STUDIO-NEEDS-REVIEW (fixedRules.ts)
