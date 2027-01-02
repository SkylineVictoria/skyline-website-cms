-- SOCIAL-AUTO-FILL: one draft engine for manual and scheduled library filling. No automatic approval.
begin;
-- rule-policy: business website.social_auto_fill_weeks Default zero keeps the existing manual workflow unchanged.
select public.business_rule_add_setting('website.social_auto_fill_weeks', 'Social automatic draft horizon (weeks)', 'Website', 'social-automation', 'social', 'number', '0'::jsonb, '{"min":0,"max":8}', 'Create drafts for SLIT''s primary organisation from the saved content library at configured posting times. Zero pauses automation. Requires the Social timer; drafts must still be individually approved.');
-- rule-policy: business website.social_auto_fill_weeks Verify the configured horizon registration.
select public.business_rule_register('', 'website.social_auto_fill_weeks', '{"scope":"social-automation","entity":"social","value_type":"number","schema_version":1,"handler":"setting","min":0,"max":8}');

-- Move the existing post save engine behind the original authenticated RPC; system mode is strictly create-only.
-- rule-policy: security social 2027-01-02 owner (SOCIAL-AUTO-FILL): explicit tenant for private library draft creation, no impersonation.
create or replace function skyline_private.social_post_save_core(p jsonb, p_tenant uuid, p_system boolean) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare x public.social_posts; o public.social_posts; v_new boolean := nullif(p->>'id', '') is null; v_plat text[]; begin
  if p_system and not v_new then raise exception 'Automation can make new drafts only.' using errcode = '42501'; end if;
  if not v_new then select * into o from skyline_private.social_post_row((p->>'id')::uuid, (p->>'version')::integer);
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if o.status in ('posting', 'posted') then raise exception 'This post is already out. Make a new one.' using errcode = '22023'; end if; end if;
  x := o; x.kind := coalesce(p->>'kind', o.kind, 'post'); x.title := left(btrim(coalesce(p->>'title', '')), 100); x.body := left(coalesce(p->>'body', ''), 6000); x.big_words := left(btrim(coalesce(p->>'bigWords', '')), 120);
  x.look := coalesce(p->>'look', 'orange'); x.alt := left(btrim(coalesce(p->>'alt', '')), 1000); x.first_comment := left(btrim(coalesce(p->>'firstComment', '')), 1000); x.media_id := nullif(p->>'mediaId', '')::uuid;
  x.lines := coalesce(p->'lines', '[]'); x.course_id := nullif(p->>'courseId', ''); x.link_url := nullif(btrim(coalesce(p->>'linkUrl', '')), ''); x.people := nullif(p->>'people', '');
  x.permission_ids := case when x.people = 'yes' then coalesce(array(select jsonb_array_elements_text(coalesce(p->'permissionIds', '[]'))::uuid), '{}') else '{}' end; x.overrides := coalesce(p->'overrides', '{}');
  v_plat := array(select distinct q from jsonb_array_elements_text(coalesce(p->'platforms', '[]')) q where q in ('facebook', 'instagram', 'threads', 'linkedin', 'tiktok', 'youtube', 'x', 'google') order by q); x.platforms := v_plat;
  if x.link_url is not null and x.link_url !~ '^https://[a-z0-9.-]+\.[a-z]{2,}(/\S*)?$' then raise exception 'A link starts with https://' using errcode = '22023'; end if;
  if x.media_id is not null and not exists (select 1 from public.social_media where id = x.media_id and tenant_id is not distinct from p_tenant) then raise exception 'The picture was not found.' using errcode = '22023'; end if;
  if v_new then
    insert into public.social_posts(tenant_id, kind, title, body, big_words, look, alt, first_comment, media_id, lines, course_id, link_url, people, permission_ids, overrides, platforms, created_by, created_by_name)
    values (p_tenant, x.kind, x.title, x.body, x.big_words, x.look, x.alt, x.first_comment, x.media_id, x.lines, x.course_id, x.link_url, x.people, x.permission_ids, x.overrides, x.platforms, case when p_system then null else auth.uid() end, case when p_system then 'Social automation' else (select name from public.cms_users where auth_user_id = auth.uid()) end) returning * into x;
  elsif x is distinct from o then
    update public.social_posts set kind = x.kind, title = x.title, body = x.body, big_words = x.big_words, look = x.look, alt = x.alt, first_comment = x.first_comment, media_id = x.media_id, lines = x.lines, course_id = x.course_id,
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      link_url = x.link_url, people = x.people, permission_ids = x.permission_ids, overrides = x.overrides, platforms = x.platforms, version = version + 1, status = 'draft', approved_version = null, approved_by = null, approved_at = null, updated_at = now()
      where id = o.id returning * into x;
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    if o.status in ('waiting', 'scheduled') then perform skyline_private.social_log('back_to_draft', x.id::text, '{"why":"edited"}'); end if;
  else return skyline_private.social_post_json(o, true); end if;
  delete from public.social_post_targets where post_id = x.id and platform <> all (x.platforms) and state in ('pending', 'cancelled', 'failed');
  insert into public.social_post_targets(tenant_id, post_id, platform) select x.tenant_id, x.id, q from unnest(x.platforms) q on conflict (post_id, platform) do nothing;
  insert into public.social_post_versions(tenant_id, post_id, version, snapshot, by_name) values (x.tenant_id, x.id, x.version, to_jsonb(x), case when p_system then 'Social automation' else (select name from public.cms_users where auth_user_id = auth.uid()) end);
  return case when p_system then jsonb_build_object('id', x.id) else skyline_private.social_post_json(x, true) end;
end $$;
revoke all on function skyline_private.social_post_save_core(jsonb, uuid, boolean) from public, anon, authenticated, service_role;
create or replace function public.social_post_save(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform skyline_private.social_need('writer');
  return skyline_private.social_post_save_core(p, public.tenant_current(), false);
end $$;

-- Same slot selection, advisory lock, frequency and stop conditions for both entry points.
create or replace function skyline_private.social_fill_core(v_t uuid, p_weeks integer, p_system boolean) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_today date := (now() at time zone 'Australia/Melbourne')::date; r record; l public.social_library; v_at timestamptz; v_id uuid; v_made integer := 0; v_empty jsonb := '{}'; begin
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  if coalesce(p_weeks, 0) not between 1 and 8 then raise exception 'Choose 1 to 8 weeks.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('social_fill' || coalesce(v_t::text, ''), 0));
  if p_system and not exists (select 1 from public.social_slots where tenant_id is not distinct from v_t) then return jsonb_build_object('made', 0, 'empty', '{}'::jsonb); end if;
  if not exists (select 1 from public.social_slots where tenant_id is not distinct from v_t) then raise exception 'Choose your posting times first.' using errcode = '22023'; end if;
  -- rule-policy: technical social SOCIAL: fixed; no configurable value.
  for r in select d::date as on_day, s.at, s.topic_id, t.name from generate_series(v_today, v_today + p_weeks * 7 - 1, interval '1 day') d join public.social_slots s on s.weekday = extract(isodow from d) and s.tenant_id is not distinct from v_t join public.social_topics t on t.id = s.topic_id and t.tenant_id is not distinct from v_t and not t.paused order by d, s.at loop
    v_at := skyline_private.social_when(r.on_day, r.at);
    -- rule-policy: technical social SOCIAL: fixed; no configurable value.
    continue when v_at <= now() or exists (select 1 from public.social_posts x where x.tenant_id is not distinct from v_t and x.slot_at = v_at and x.status <> 'cancelled');
    select k.* into l from public.social_library k where k.topic_id = r.topic_id and k.tenant_id is not distinct from v_t and k.removed_at is null and skyline_private.social_library_stop(k, r.on_day) is null
      -- rule-policy: technical social SOCIAL: fixed; no configurable value.
      order by (select max(x.go_at) from public.social_posts x where x.library_id = k.id and x.status <> 'cancelled') nulls first, k.created_at, k.id limit 1;
    if l.id is null then v_empty := v_empty || jsonb_build_object(r.name, coalesce((v_empty->>r.name)::integer, 0) + 1); continue; end if;
    v_id := (skyline_private.social_post_save_core(l.post - 'id' - 'version', v_t, p_system)->>'id')::uuid; update public.social_posts set library_id = l.id, slot_at = v_at, go_at = v_at where id = v_id; v_made := v_made + 1; end loop;
  if p_system then
    -- rule-policy: technical social 2027-01-02 owner (SOCIAL-AUTO-FILL): audit only actual scheduled draft insertions.
    if v_made > 0 then insert into public.social_audit(tenant_id, action, actor_name, detail) values (v_t, 'auto_filled', 'Social automation', jsonb_build_object('made', v_made, 'weeks', p_weeks)); end if;
  else perform skyline_private.social_log('filled', null, jsonb_build_object('made', v_made, 'weeks', p_weeks)); end if; return jsonb_build_object('made', v_made, 'empty', v_empty); end $$;
revoke all on function skyline_private.social_fill_core(uuid, integer, boolean) from public, anon, authenticated, service_role;
-- rule-policy: security social 2027-01-02 owner (SOCIAL-AUTO-FILL): authenticated original RPC keeps its role.
create or replace function public.social_fill(p_weeks integer default 1) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform skyline_private.social_need('approver');
  return skyline_private.social_fill_core(public.tenant_current(), p_weeks, false);
end $$;

create or replace function skyline_private.social_auto_fill_weeks() returns integer
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb; n numeric;
begin
  -- rule-policy: business website.social_auto_fill_weeks Read the registered horizon.
  v := public.business_rule_evaluate('', 'website.social_auto_fill_weeks', '{}'::jsonb);
  if jsonb_typeof(v) is distinct from 'number' then return 0; end if;
  n := (v #>> '{}')::numeric;
  -- rule-policy: business website.social_auto_fill_weeks Invalid horizon fails closed.
  return case when n between 1 and 8 and n = trunc(n) then n::integer else 0 end;
exception when others then return 0;
end $$;
revoke all on function skyline_private.social_auto_fill_weeks() from public, anon, authenticated, service_role;
create or replace function skyline_private.social_auto_fill_tick() returns text
language plpgsql security definer set search_path = '' as $$
-- rule-policy: business website.social_auto_fill_weeks Read the registered horizon.
declare r record; n integer := skyline_private.social_auto_fill_weeks(); made integer := 0; failures integer := 0;
begin
  -- rule-policy: business website.social_auto_fill_weeks Scheduled draft filling is opt-in, never during communications testing.
  if n = 0 or not skyline_private.social_timer_allowed() or coalesce((select enabled from public.comms_testing_mode limit 1), true) then return 'draft filling paused'; end if;
  -- rule-policy: security social 2027-01-02 owner (SOCIAL-AUTO-FILL): release scope is SLIT primary organisation only; do not enable draft creation for other organisations.
  for r in select tenant_id from public.social_settings where enabled and tenant_id is null loop
    begin
      made := made + (skyline_private.social_fill_core(r.tenant_id, n, true)->>'made')::integer;
    exception when others then
      -- Isolate a draft failure so it cannot undo the existing publishing timer.
      failures := failures + 1;
      raise log 'Social automatic draft fill failed: SQLSTATE %', sqlstate;
    end;
  end loop;
  return 'drafts added: ' || made || ', fill failures: ' || failures;
end $$;
revoke all on function skyline_private.social_auto_fill_tick() from public, anon, authenticated, service_role;
-- rule-policy: business website.social_auto_fill_weeks Extend the one Social task; do not add a duplicate scheduler.
select public.business_rule_patch_function('public.system_tick()'::regprocedure,
  -- rule-policy: business website.social_auto_fill_weeks Existing timer only, guarded by existing rules.
  $o$then public.social_tick()::text else 'paused by Social policy'$o$,
  $n$then public.social_tick()::text || '; ' || skyline_private.social_auto_fill_tick() else 'paused by Social policy'$n$, 1);
-- rule-policy: technical social 2027-01-02 owner (SOCIAL-AUTO-FILL): return the existing rule as status.
select public.business_rule_patch_function('public.social_automation_status()'::regprocedure,
  $o$'imageLimit', skyline_private.social_image_limit()$o$,
  $n$'imageLimit', skyline_private.social_image_limit(), 'autoFillWeeks', skyline_private.social_auto_fill_weeks()$n$, 1);
commit;
