-- SHAREPOINT-BACKUP-SPACE (owner 2026-12-22, before real documents are approved): the backup site's space.
-- - Space used / limit of the SharePoint site (read from Microsoft Graph at the start of every run), monthly growth and video size on Settings › Backups.
-- - Admins are emailed when the site passes 70% and 90% (once per level) and when it is full.
-- - When the next file would not fit (100 MB kept free), the run stops: the file stays waiting, nothing is deleted, no old copy is removed;
--   while full, the backup only re-checks once an hour.
-- - The result of the retention check (a sample file deleted with Skyline's own app access must still be recoverable) is kept for the page.
-- rules-register: SHAREPOINT-BACKUP-SPACE
begin;

alter table public.document_backup_settings
  add column if not exists space_total_bytes bigint,
  add column if not exists space_used_bytes bigint,
  add column if not exists space_checked_at timestamptz,
  -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
  add column if not exists space_alert_level integer not null default 0,
  add column if not exists full_since timestamptz,
  add column if not exists retention_check jsonb;

-- Video files (reported separately: they fill the site fastest).
create or replace function public.document_backup_is_video(p_extension text) returns boolean language sql immutable set search_path = '' as $$
  select lower(coalesce(p_extension, '')) in ('mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'wmv', 'mpg', 'mpeg', '3gp')
$$;

-- The site's space, saved by the function at the start of each run (and when it stops because the site is full).
-- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
create or replace function public.document_backup_space_save(p_total bigint, p_used bigint, p_full boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.document_backup_settings set space_total_bytes = p_total, space_used_bytes = p_used, space_checked_at = now(),
    -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): a full site stops the backup; nothing is deleted to make room.
    full_since = case when p_full then coalesce(full_since, now()) else null end
   where id = 1;
end $$;
revoke all on function public.document_backup_space_save(bigint, bigint, boolean) from public, anon, authenticated;
grant execute on function public.document_backup_space_save(bigint, bigint, boolean) to service_role;

create or replace function public.document_backup_retention_save(p_result jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.document_backup_settings set retention_check = p_result || jsonb_build_object('at', now()) where id = 1;
$$;
revoke all on function public.document_backup_retention_save(jsonb) from public, anon, authenticated;
grant execute on function public.document_backup_retention_save(jsonb) to service_role;

-- 'release': a claimed file that does not fit goes back to waiting (not a failed attempt).
create or replace function public.document_backup_record(p_item uuid, p_result jsonb) returns void
language plpgsql security definer set search_path = '' as $$
-- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
declare v_status text := p_result ->> 'status';
begin
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if v_status = 'progress' then
    update public.document_backup_items set upload_url = p_result ->> 'uploadUrl', upload_offset = coalesce((p_result ->> 'uploadOffset')::bigint, 0), claimed_at = now() where id = p_item;
  -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): a file that does not fit waits; it is not counted as a failure.
  elsif v_status = 'release' then
    update public.document_backup_items set status = 'pending', attempts = greatest(attempts - 1, 0), claimed_at = null where id = p_item and status = 'copying';
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  elsif v_status = 'copied' then
    update public.document_backup_items i set status = 'copied', copied_at = now(), verified_at = now(), last_error = null, upload_url = null, upload_offset = 0,
      sha256 = p_result ->> 'sha256', size = (p_result ->> 'size')::bigint, drive_item_id = p_result ->> 'driveItemId'
     where i.id = p_item and (i.sha256 is null or i.sha256 = p_result ->> 'sha256');
    if not found then
      -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      update public.document_backup_items set status = 'failed', last_error = 'The copy''s SHA-256 differs from the original.', next_try_at = now() + interval '1 hour' where id = p_item;
    end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  elsif v_status = 'gone' then
    update public.document_backup_items set status = 'failed', attempts = 5, last_error = 'The original was changed or deleted before it was copied (a newer version has its own item).', source_deleted_at = coalesce(source_deleted_at, now()) where id = p_item;
  else
    -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    update public.document_backup_items set status = 'failed', last_error = left(coalesce(p_result ->> 'error', 'Copy failed.'), 300),
      next_try_at = now() + make_interval(mins => 15 * power(2, least(attempts, 5))::int) where id = p_item;
  end if;
end $$;
revoke all on function public.document_backup_record(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.document_backup_record(uuid, jsonb) to service_role;

-- Space alerts, in the tick (patched in place: before the run is started, after the daily alert), and the hourly re-check while full.
create or replace function public.document_backup_space_alert() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.document_backup_settings; v_pct numeric; v_level int; v_to text; v_subject text; v_body text;
begin
  select * into s from public.document_backup_settings where id = 1;
  if not s.enabled or coalesce(s.space_total_bytes, 0) <= 0 then return jsonb_build_object('space', 'unknown'); end if;
  v_pct := round(100.0 * s.space_used_bytes / s.space_total_bytes, 1);
  -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): admins are emailed at 70% and 90% full, and when the site is full.
  v_level := case when s.full_since is not null then 100 when v_pct >= 90 then 90 when v_pct >= 70 then 70 else 0 end;
  if v_level < s.space_alert_level then
    -- below the level again (the limit was raised): the next crossing alerts again
    update public.document_backup_settings set space_alert_level = v_level where id = 1;
    return jsonb_build_object('percent', v_pct, 'level', v_level);
  end if;
  if v_level = 0 or v_level = s.space_alert_level then return jsonb_build_object('percent', v_pct, 'level', v_level); end if;
  -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
  select string_agg(distinct c.email, ',') into v_to from public.cms_users c where c.status = 'Active' and c.role = 'Admin' and c.email is not null;
  v_subject := case when v_level = 100 then 'Document backup stopped: the SharePoint site is full' else 'Document backup site is ' || v_level || '% full' end;
  v_body := 'The SharePoint backup site uses ' || round(s.space_used_bytes / 1073741824.0, 1) || ' GB of ' || round(s.space_total_bytes / 1073741824.0, 1) || ' GB (' || v_pct || '%).'
    -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
    || case when v_level = 100 then E'\n\nNo more files are copied until there is room. Nothing was deleted and no backup copy is removed. Ask SLIT''s Microsoft 365 admin to raise the site''s storage limit; the backup carries on by itself within the hour.'
       else E'\n\nPlan more space with SLIT''s Microsoft 365 admin before the site is full: when it is full the backup stops (no old copy is ever deleted to make room).' end
    || E'\n\nSettings › Backups shows the space used and the monthly growth.\n\nThis is an automated message from the Skyline CMS.';
  if v_to is not null then
    insert into public.notification_deliveries(recipient_email, event, template_source, subject, body)
    -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
    select btrim(e), 'ops_document_backup', 'default', v_subject, v_body from unnest(string_to_array(v_to, ',')) e;
  end if;
  update public.document_backup_settings set space_alert_level = v_level where id = 1;
  return jsonb_build_object('percent', v_pct, 'level', v_level, 'alerted', v_to is not null);
end $$;
revoke all on function public.document_backup_space_alert() from public, anon, authenticated;

do $$
declare d text := replace(pg_get_functiondef('public.document_backup_tick()'::regprocedure), chr(13), '');
  a1 text := '  v_due := case' || chr(10) || '    when s.run_requested_at is not null then ''manual''';
  -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
  a2 text := 'when exists (select 1 from public.document_backup_items where status = ''pending''';
begin
  if position('document_backup_space_alert' in d) = 0 then
    if (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 or (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 then
      raise exception 'SHAREPOINT-BACKUP-SPACE: tick anchors not found once';
    end if;
    d := replace(d, a1, '  perform public.document_backup_space_alert();' || chr(10) || a1);
    -- while the site is full: re-check at most once an hour (each run reads the space first)
    d := replace(d, a2, 'when (s.full_since is null or not exists (select 1 from public.document_backup_runs r where r.started_at > now() - interval ''1 hour''))' || chr(10)
      -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
      || '      and exists (select 1 from public.document_backup_items where status = ''pending''');
    execute d;
  end if;
end $$;

-- The page: space, monthly growth, video, the retention check.
do $$
declare d text := replace(pg_get_functiondef('public.document_backup_overview()'::regprocedure), chr(13), '');
  -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
  a text := '    ''lastOk'', (select max(finished_at) from public.document_backup_runs where status = ''ok''),';
begin
  if position('''space''' in d) = 0 then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'SHAREPOINT-BACKUP-SPACE: overview anchor not found once'; end if;
    execute replace(d, a, a || chr(10)
      || '    ''space'', jsonb_build_object(''total'', s.space_total_bytes, ''used'', s.space_used_bytes, ''checkedAt'', s.space_checked_at, ''fullSince'', s.full_since,' || chr(10)
      || '      ''percent'', case when coalesce(s.space_total_bytes, 0) > 0 then round(100.0 * s.space_used_bytes / s.space_total_bytes, 1) end),' || chr(10)
      || '    ''growth'', coalesce((select jsonb_agg(jsonb_build_object(''month'', m.month, ''files'', m.files, ''bytes'', m.bytes, ''videoBytes'', m.video_bytes) order by m.month)' || chr(10)
      || '      from (select to_char(date_trunc(''month'', copied_at at time zone ''Australia/Melbourne''), ''YYYY-MM'') as month, count(*) files, coalesce(sum(size), 0) bytes,' || chr(10)
      || '        coalesce(sum(size) filter (where public.document_backup_is_video(extension)), 0) video_bytes from public.document_backup_items' || chr(10)
      -- rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
      || '        where status = ''copied'' and copied_at > now() - interval ''12 months'' group by 1) m), ''[]''::jsonb),' || chr(10)
      || '    ''video'', (select jsonb_build_object(''files'', count(*), ''bytes'', coalesce(sum(size), 0)) from public.document_backup_items where status = ''copied'' and public.document_backup_is_video(extension)),' || chr(10)
      || '    ''videoWaiting'', (select jsonb_build_object(''files'', count(*), ''bytes'', coalesce(sum(size), 0)) from public.document_backup_items where status in (''pending'', ''copying'') and public.document_backup_is_video(extension)),' || chr(10)
      || '    ''retentionCheck'', s.retention_check,');
  end if;
end $$;

commit;
