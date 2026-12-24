-- TEMPLATE-HISTORY (owner 2026-12-24: "lets finish whole versioning" / "push and finish remaining"): certificate designs,
-- course flyer designs and message templates keep every version. Each save that changes something is stored as the next
-- version, and a deleted template's last version is kept, so it can be brought back. The history can never be changed or
-- removed. Only an Admin reads it or brings a version back (saved again as a new version; nothing is overwritten).
-- rules-register: TEMPLATE-HISTORY

create table public.template_history (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('certificate', 'flyer', 'message')),
  template_id uuid not null,
  version integer not null check (version > 0),
  action text not null check (action in ('saved', 'deleted', 'brought back')),
  name text,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  saved_at timestamptz not null default now(),
  saved_by uuid default auth.uid(),
  unique (kind, template_id, version)
);
comment on table public.template_history is 'TEMPLATE-HISTORY: every saved version of certificate, flyer and message templates (append-only).';
create index template_history_kind_idx on public.template_history (kind, template_id, version desc);
alter table public.template_history enable row level security;
revoke all on public.template_history from anon, authenticated;
select public.admin_view_attach('public.template_history');

-- Append-only: no edits or deletes, by anyone.
create or replace function skyline_private.template_history_keep() returns trigger
language plpgsql set search_path = pg_catalog, public as $f$
begin
  raise exception 'Template history cannot be changed or removed.' using errcode = '23514';
end $f$;
create trigger template_history_keep before update or delete on public.template_history
  for each row execute function skyline_private.template_history_keep();

-- Records a version: after a save that changed something (the updated time alone does not count), and before a delete.
create or replace function skyline_private.template_history_record() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $f$
declare v_kind text := tg_argv[0]; v_row jsonb; v_last jsonb; v_next integer; v_action text;
begin
  v_row := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  select h.snapshot, h.version + 1 into v_last, v_next from public.template_history h
   where h.kind = v_kind and h.template_id = (v_row->>'id')::uuid order by h.version desc limit 1; -- rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
  v_action := case when tg_op = 'DELETE' then 'deleted' when current_setting('skyline.template_history_action', true) = 'brought back' then 'brought back' else 'saved' end;
  if tg_op <> 'DELETE' and v_last is not null and (v_last - 'updated_at') = (v_row - 'updated_at') then
    return null; -- nothing but the time changed
  end if;
  insert into public.template_history (kind, template_id, version, action, name, snapshot)
  values (v_kind, (v_row->>'id')::uuid, coalesce(v_next, 1), v_action, v_row->>'name', v_row);
  return case when tg_op = 'DELETE' then old else null end;
end $f$;
revoke all on function skyline_private.template_history_record() from public, anon, authenticated;
revoke all on function skyline_private.template_history_keep() from public, anon, authenticated;

create trigger template_history_saved after insert or update on public.cms_certificate_templates for each row execute function skyline_private.template_history_record('certificate');
create trigger template_history_deleted before delete on public.cms_certificate_templates for each row execute function skyline_private.template_history_record('certificate');
create trigger template_history_saved after insert or update on public.cms_flyer_templates for each row execute function skyline_private.template_history_record('flyer');
create trigger template_history_deleted before delete on public.cms_flyer_templates for each row execute function skyline_private.template_history_record('flyer');
create trigger template_history_saved after insert or update on public.communication_templates for each row execute function skyline_private.template_history_record('message');
create trigger template_history_deleted before delete on public.communication_templates for each row execute function skyline_private.template_history_record('message');

-- The templates as they are today are version 1 (nothing earlier was kept).
insert into public.template_history (kind, template_id, version, action, name, snapshot, saved_at, saved_by)
select 'certificate', id, 1, 'saved', name, to_jsonb(t), coalesce(updated_at, created_at, now()), null::uuid from public.cms_certificate_templates t
union all select 'flyer', id, 1, 'saved', name, to_jsonb(t), coalesce(updated_at, created_at, now()), null::uuid from public.cms_flyer_templates t
union all select 'message', id, 1, 'saved', name, to_jsonb(t), coalesce(updated_at, created_at, now()), null::uuid from public.communication_templates t;

create or replace function skyline_private.template_history_table(p_kind text) returns regclass
language sql immutable set search_path = pg_catalog, public as $f$
  select case p_kind when 'certificate' then 'public.cms_certificate_templates'::regclass when 'flyer' then 'public.cms_flyer_templates'::regclass
    when 'message' then 'public.communication_templates'::regclass end
$f$;
revoke all on function skyline_private.template_history_table(text) from public, anon, authenticated;

-- Every version of one template, newest first (Admins).
create or replace function public.template_history_list(p_kind text, p_template_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $f$
begin
  if not public.cms_is_admin() then raise exception 'Only an administrator can see earlier versions.' using errcode = '42501'; end if; -- rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'version', h.version, 'action', h.action, 'name', h.name, 'savedAt', h.saved_at,
      'savedBy', (select coalesce(nullif(u.name, ''), u.email) from public.cms_users u where u.auth_user_id = h.saved_by limit 1), 'snapshot', h.snapshot) order by h.version desc) -- rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
    from public.template_history h where h.kind = p_kind and h.template_id = p_template_id), '[]'::jsonb);
end $f$;

-- Deleted templates of a kind (their last version), newest first (Admins).
create or replace function public.template_history_deleted(p_kind text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $f$
declare v_present uuid[];
begin
  if not public.cms_is_admin() then raise exception 'Only an administrator can see deleted templates.' using errcode = '42501'; end if; -- rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
  if skyline_private.template_history_table(p_kind) is null then raise exception 'Unknown template kind.' using errcode = '22023'; end if;
  execute format('select coalesce(array_agg(id), ''{}'') from %s', skyline_private.template_history_table(p_kind)) into v_present;
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'templateId', h.template_id, 'version', h.version, 'name', h.name, 'deletedAt', h.saved_at) order by h.saved_at desc)
    from public.template_history h
   where h.kind = p_kind and h.action = 'deleted' and not (h.template_id = any (v_present))
     and h.version = (select max(x.version) from public.template_history x where x.kind = h.kind and x.template_id = h.template_id)), '[]'::jsonb);
end $f$;

-- Brings a version back: the template takes that version's content again (a deleted one is made again), recorded as a new
-- version. Its id, creation details, built-in mark and default choice stay as they are (a brought-back deleted one is not the default).
create or replace function public.template_history_restore(p_history_id bigint)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $f$
declare h public.template_history; v_table regclass; v_cols text; v_exists boolean;
begin
  if not public.cms_is_admin() then raise exception 'Only an administrator can bring back a version.' using errcode = '42501'; end if; -- rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
  select * into h from public.template_history where id = p_history_id;
  if not found then raise exception 'Version not found.' using errcode = 'P0002'; end if;
  v_table := skyline_private.template_history_table(h.kind);
  perform set_config('skyline.template_history_action', 'brought back', true);
  execute format('select exists(select 1 from %s where id = $1)', v_table) into v_exists using h.template_id;
  if v_exists then
    select string_agg(format('%I', a.attname), ', ' order by a.attnum) into v_cols
      from pg_attribute a where a.attrelid = v_table and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
       and a.attname not in ('id', 'created_by', 'created_at', 'updated_at', 'built_in', 'is_default', 'is_system', 'key', 'updated_by');
    execute format('update %1$s set (%2$s) = (select %2$s from jsonb_populate_record(null::%1$s, $1)) where id = $2', v_table, v_cols) using h.snapshot, h.template_id;
  else
    select string_agg(format('%I', a.attname), ', ' order by a.attnum) into v_cols
      from pg_attribute a where a.attrelid = v_table and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and a.attname not in ('updated_at');
    execute format('insert into %1$s (%2$s) select %2$s from jsonb_populate_record(null::%1$s, $1)', v_table, v_cols)
      using h.snapshot || jsonb_build_object('is_default', false) || case when h.snapshot ? 'built_in' then jsonb_build_object('built_in', false) else '{}' end; -- rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
  end if;
  perform set_config('skyline.template_history_action', '', true);
  return jsonb_build_object('kind', h.kind, 'templateId', h.template_id, 'version', h.version);
end $f$;

revoke all on function public.template_history_list(text, uuid), public.template_history_deleted(text), public.template_history_restore(bigint) from public, anon, authenticated;
grant execute on function public.template_history_list(text, uuid), public.template_history_deleted(text), public.template_history_restore(bigint) to authenticated;
