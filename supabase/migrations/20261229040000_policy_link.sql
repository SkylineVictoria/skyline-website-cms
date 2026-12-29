-- POLICY-LINK (owner 2026-12-29, specification "Complete Universal Form Builder, Policy Management and Workflow Integration", sections 13, 14, 22):
-- a policy in the Compliance register points to its policy in Document Studio, so there is ONE wording and ONE version history (Studio's), while
-- the register keeps what it is for: owner, review cycle, approval record, standards, website.
--   1. compliance_policies.studio_item_id: the Studio policy this register entry is about. A person links them; nothing is matched or merged by name.
--      The same Studio policy cannot be linked twice. Linking changes neither the Studio policy nor any uploaded file, approval or version.
--   2. Where the register already holds an approved file AND Studio holds a published version, that is a conflict: it is shown, and a person records
--      which one is the approved wording (studio_authority), with a reason. Nothing is overwritten and both stay on file.
--   3. public.compliance_policy_studio(action, args): link, unlink, authority, and state (for the Compliance and the Studio tables).
-- No existing row changes: the new columns start empty. AVETMISS: none of this is reported data.
-- Down: drop public.compliance_policy_studio, the four columns and their index; put the events check back.
-- rules-register: POLICY-LINK (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.compliance_policies add column studio_item_id uuid references public.studio_items(id), add column studio_linked_at timestamptz, add column studio_linked_by uuid,
  -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): which record holds the approved wording where both have one: Document Studio or the uploaded file (fixed rules POLICY-LINK); no configurable value.
  add column studio_authority text check (studio_authority in ('studio', 'file'));
create unique index compliance_policies_studio_item on public.compliance_policies (studio_item_id) where studio_item_id is not null;
alter table public.compliance_policy_events drop constraint compliance_policy_events_action_check;
-- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
alter table public.compliance_policy_events add constraint compliance_policy_events_action_check check (action = any (array['created', 'details', 'file', 'sent', 'returned', 'approved', 'superseded', 'review_started', 'retired', 'seeded',
  'studio_linked', 'studio_unlinked', 'studio_authority']));

-- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
create or replace function public.compliance_policy_studio(p_action text, p jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r public.compliance_policies; it public.studio_items; other text; v_file boolean; v_pub uuid; v_auth text; v_note text := left(btrim(coalesce(p ->> 'note', '')), 2000);
  -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  v_name text := (select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1);
begin
  if p_action = 'state' then
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
    if me is null or not (public.compliance_can_read() or public.cms_is_admin()) then raise exception 'You cannot see the policy register.' using errcode = '42501'; end if;
    return jsonb_build_object(
      -- by register entry: its Studio policy, the version in use there, and whether two approved wordings exist
      'by_policy', coalesce((select jsonb_object_agg(c.id, jsonb_build_object('item', i.id, 'name', i.name, 'status', i.status,
          -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
          'number', (select format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision) from public.studio_versions v where v.id = public.studio_current_version(i.id)),
          'published_at', (select coalesce(v.effective_from, v.created_at) from public.studio_versions v where v.id = public.studio_current_version(i.id)),
          'authority', c.studio_authority,
          -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
          'conflict', c.studio_authority is null and public.studio_current_version(i.id) is not null and exists (select 1 from public.compliance_policy_versions cv where cv.policy_id = c.id and cv.state = 'current')))
        from public.compliance_policies c join public.studio_items i on i.id = c.studio_item_id where public.tenant_scope(c.tenant_id)), '{}'::jsonb),
      -- by Studio policy: what the register knows about it
      'by_item', coalesce((select jsonb_object_agg(c.studio_item_id, jsonb_build_object('policy', c.id, 'title', c.title, 'slug', c.slug, 'area', c.area, 'owner', c.owner_name, 'review_months', c.review_months, 'standards', c.standards,
          'on_website', c.website_url is not null, 'retired', c.retired_at is not null,
          -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
          'approved_on', (select cv.approved_on from public.compliance_policy_versions cv where cv.policy_id = c.id and cv.state = 'current' limit 1),
          -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
          'approver', (select cv.approver_name from public.compliance_policy_versions cv where cv.policy_id = c.id and cv.state = 'current' limit 1),
          -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): the next review counts the register's review cycle from the approved wording: the file's approval day, or the day Studio's version came into use (fixed rules POLICY-LINK); the cycle itself is the register's own setting.
          'next_review', case when c.studio_authority = 'file' or public.studio_current_version(c.studio_item_id) is null
            then (select (cv.approved_on + make_interval(months => c.review_months))::date from public.compliance_policy_versions cv where cv.policy_id = c.id and cv.state = 'current' limit 1)
            else (select ((coalesce(v.effective_from, v.created_at) at time zone 'Australia/Melbourne')::date + make_interval(months => c.review_months))::date from public.studio_versions v where v.id = public.studio_current_version(c.studio_item_id)) end))
        from public.compliance_policies c where c.studio_item_id is not null and public.tenant_scope(c.tenant_id)), '{}'::jsonb),
      -- the Studio policies not linked yet, to pick from (a person picks; a name is only how they are listed)
      'free', coalesce((select jsonb_agg(jsonb_build_object('item', i.id, 'name', i.name) order by i.name) from public.studio_items i
        -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
        where i.kind = 'policy' and i.status = 'active' and public.tenant_scope(i.tenant_id) and not exists (select 1 from public.compliance_policies c where c.studio_item_id = i.id)), '[]'::jsonb));
  end if;

  perform skyline_private.compliance_edit_guard();
  -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  select * into r from public.compliance_policies where id = nullif(p ->> 'policy', '')::uuid and public.tenant_scope(tenant_id) for update;
  -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
  if r.id is null then raise exception 'This policy is not in the register.' using errcode = 'P0002'; end if;

  if p_action = 'link' then
    select * into it from public.studio_items where id = nullif(p ->> 'item', '')::uuid and public.tenant_scope(tenant_id);
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): a register entry is linked by a person to one active Studio policy, and a Studio policy to one entry (fixed rules POLICY-LINK); no configurable value.
    if it.id is null or it.kind <> 'policy' or it.status <> 'active' then raise exception 'Pick an active policy from Document Studio.' using errcode = '23514'; end if;
    if r.studio_item_id = it.id then return jsonb_build_object('same', true); end if;
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
    if r.studio_item_id is not null then raise exception 'This policy is already linked. Unlink it first, with the reason.' using errcode = '23514'; end if;
    select c.title into other from public.compliance_policies c where c.studio_item_id = it.id;
    if other is not null then raise exception '"%" in Document Studio is already the wording of "%".', it.name, other using errcode = '23505'; end if;
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
    v_file := exists (select 1 from public.compliance_policy_versions cv where cv.policy_id = r.id and cv.state = 'current');
    v_pub := public.studio_current_version(it.id);
    -- two approved wordings: nobody is chosen for; one alone is the wording
    v_auth := case when v_file and v_pub is not null then null when v_pub is not null then 'studio' when v_file then 'file' end;
    update public.compliance_policies set studio_item_id = it.id, studio_linked_at = now(), studio_linked_by = me, studio_authority = v_auth, updated_at = now() where id = r.id;
    insert into public.compliance_policy_events (tenant_id, policy_id, action, note, by_user, by_name) values (r.tenant_id, r.id, 'studio_linked', 'Linked to "' || it.name || '" in Document Studio', me, v_name);
    return jsonb_build_object('linked', true, 'conflict', v_file and v_pub is not null, 'authority', v_auth);

  elsif p_action = 'unlink' then
    if r.studio_item_id is null then return jsonb_build_object('same', true); end if;
    if char_length(v_note) < 3 then raise exception 'Say why it is unlinked.' using errcode = '23514'; end if;
    update public.compliance_policies set studio_item_id = null, studio_linked_at = null, studio_linked_by = null, studio_authority = null, updated_at = now() where id = r.id;
    insert into public.compliance_policy_events (tenant_id, policy_id, action, note, by_user, by_name) values (r.tenant_id, r.id, 'studio_unlinked', v_note, me, v_name);
    return jsonb_build_object('unlinked', true);

  elsif p_action = 'authority' then
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): where two approved wordings exist, a person records which one is the approved wording, with the reason; neither is changed (fixed rules POLICY-LINK); no configurable value.
    if r.studio_item_id is null then raise exception 'Link it to its Document Studio policy first.' using errcode = '23514'; end if;
    if coalesce(p ->> 'authority', '') not in ('studio', 'file') then raise exception 'Choose which one is the approved wording.' using errcode = '22023'; end if;
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
    if p ->> 'authority' = 'studio' and public.studio_current_version(r.studio_item_id) is null then raise exception 'The Document Studio policy has no published version yet.' using errcode = '23514'; end if;
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
    if p ->> 'authority' = 'file' and not exists (select 1 from public.compliance_policy_versions cv where cv.policy_id = r.id and cv.state = 'current') then raise exception 'There is no approved file for this policy.' using errcode = '23514'; end if;
    if char_length(v_note) < 3 then raise exception 'Say why: it is kept with the decision.' using errcode = '23514'; end if;
    if r.studio_authority is not distinct from p ->> 'authority' then return jsonb_build_object('same', true); end if;
    update public.compliance_policies set studio_authority = p ->> 'authority', updated_at = now() where id = r.id;
    insert into public.compliance_policy_events (tenant_id, policy_id, action, note, by_user, by_name)
    -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): one wording and one version history for a policy, Document Studio's (fixed rules POLICY-LINK); no configurable value.
    values (r.tenant_id, r.id, 'studio_authority', case p ->> 'authority' when 'studio' then 'The approved wording is the Document Studio version. ' else 'The approved wording is the uploaded file. ' end || v_note, me, v_name);
    return jsonb_build_object('authority', p ->> 'authority');
  end if;
  raise exception 'Unknown action' using errcode = '22023';
end $$;
revoke all on function public.compliance_policy_studio(text, jsonb) from public, anon;
grant execute on function public.compliance_policy_studio(text, jsonb) to authenticated;
notify pgrst, 'reload schema';
