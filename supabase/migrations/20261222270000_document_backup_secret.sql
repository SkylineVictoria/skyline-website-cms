-- SHAREPOINT-BACKUP-SECRET (owner 2026-12-22: "Backup secret: it expires in 12 months. Show the expiry date on the Backups page,
-- and email SLIT admins 30 and 7 days before it."): the date the "Skyline Backup" app's client secret expires is kept with the backup
-- settings (entered by an admin on Settings › Backups, with a reason, like the other backup settings); the tick emails the active
-- Admins once when 30 days or fewer are left and once more at 7 days or fewer; a new date starts the reminders again.
-- rules-register: SHAREPOINT-BACKUP-SECRET
begin;

alter table public.document_backup_settings
  -- rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app's secret expiry date; admins are emailed 30 and 7 days before it.
  add column if not exists secret_expires_on date,
  add column if not exists secret_alert_level integer not null default 0 check (secret_alert_level in (0, 30, 7));

create or replace function public.document_backup_configure(p_changes jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.document_backup_settings; v_name text; v_date date; v_today date := (now() at time zone 'Australia/Melbourne')::date;
begin
  if not public.cms_is_admin() then raise exception 'Only a SLIT admin can change the backup.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason for the change (at least 5 characters).' using errcode = '22023'; end if;
  -- rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  select c.name into v_name from public.cms_users c where c.auth_user_id = auth.uid() limit 1;
  select * into s from public.document_backup_settings where id = 1 for update;
  if p_changes ? 'siteUrl' then
    if nullif(btrim(p_changes ->> 'siteUrl'), '') is not null and (p_changes ->> 'siteUrl') !~ '^https://[a-z0-9-]+\.sharepoint\.com/sites/[A-Za-z0-9_-]+/?$' then
      raise exception 'Give the site address as https://<tenant>.sharepoint.com/sites/<site>.' using errcode = '22023';
    end if;
    s.site_url := nullif(btrim(p_changes ->> 'siteUrl'), ''); s.site_id := null; s.drive_id := null;
  end if;
  if p_changes ? 'locationConfirmed' then
    s.location_confirmed := coalesce((p_changes ->> 'locationConfirmed')::boolean, false);
    s.location_note := case when s.location_confirmed then left(btrim(p_reason), 300) end;
    s.location_confirmed_by := case when s.location_confirmed then v_name end;
    s.location_confirmed_at := case when s.location_confirmed then now() end;
  end if;
  if p_changes ? 'mode' then
    if p_changes ->> 'mode' not in ('samples', 'all') then raise exception 'Unknown mode.' using errcode = '22023'; end if;
    if p_changes ->> 'mode' = 'all' and not s.location_confirmed then
      raise exception 'Confirm first that the Microsoft 365 data location is Australia.' using errcode = '23514';
    end if;
    s.mode := p_changes ->> 'mode';
  end if;
  if p_changes ? 'enabled' then
    if (p_changes ->> 'enabled')::boolean and s.site_url is null then raise exception 'Give the SharePoint site address first.' using errcode = '22023'; end if;
    s.enabled := coalesce((p_changes ->> 'enabled')::boolean, false);
  end if;
  if p_changes ? 'secretExpiresOn' then
    v_date := nullif(btrim(p_changes ->> 'secretExpiresOn'), '')::date;
    -- rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app's secret expiry date; admins are emailed 30 and 7 days before it.
    if v_date is not null and (v_date < v_today or v_date > v_today + 731) then
      raise exception 'Give the date the backup app''s secret expires: today or later, at most 2 years ahead.' using errcode = '22023';
    end if;
    s.secret_expires_on := v_date; s.secret_alert_level := 0;
  end if;
  if s.mode = 'all' and not s.location_confirmed then s.mode := 'samples'; end if;
  update public.document_backup_settings set enabled = s.enabled, mode = s.mode, site_url = s.site_url, site_id = s.site_id, drive_id = s.drive_id,
    location_confirmed = s.location_confirmed, location_note = s.location_note, location_confirmed_by = s.location_confirmed_by, location_confirmed_at = s.location_confirmed_at,
    secret_expires_on = s.secret_expires_on, secret_alert_level = s.secret_alert_level,
    updated_by = v_name, updated_at = now() where id = 1;
  perform public.lms_audit('document_backup_configure', 'document_backup_settings', '1', btrim(p_reason), null, p_changes);
end $$;
grant execute on function public.document_backup_configure(jsonb, text) to authenticated;

create or replace function public.document_backup_secret_alert() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.document_backup_settings; v_days int; v_level int; v_to text; v_body text;
begin
  select * into s from public.document_backup_settings where id = 1;
  if s.secret_expires_on is null then return jsonb_build_object('secret', 'unknown'); end if;
  v_days := s.secret_expires_on - (now() at time zone 'Australia/Melbourne')::date;
  -- rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app's secret expiry date; admins are emailed 30 and 7 days before it.
  v_level := case when v_days <= 7 then 7 when v_days <= 30 then 30 else 0 end;
  if v_level = 0 then
    if s.secret_alert_level <> 0 then update public.document_backup_settings set secret_alert_level = 0 where id = 1; end if;
    return jsonb_build_object('daysLeft', v_days, 'level', 0);
  end if;
  -- already sent for this level (or the later one)
  if s.secret_alert_level <> 0 and s.secret_alert_level <= v_level then return jsonb_build_object('daysLeft', v_days, 'level', s.secret_alert_level); end if;
  select string_agg(distinct c.email, ',') into v_to from public.cms_users c where c.status = 'Active' and c.role = 'Admin' and c.email is not null;
  v_body := case when v_days < 0 then 'The client secret of the "Skyline Backup" app expired on ' else 'The client secret of the "Skyline Backup" app expires on ' end
    || to_char(s.secret_expires_on, 'DD Mon YYYY') || case when v_days >= 0 then ' (' || v_days || ' day' || case when v_days = 1 then '' else 's' end || ' left)' else '' end || '.'
    -- rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app's secret expiry date; admins are emailed 30 and 7 days before it.
    || E'\n\nWhen it expires the document backup stops. Ask SLIT''s Microsoft 365 admin to add a new client secret to the "Skyline Backup" app'
    || E' (Microsoft Entra admin center › App registrations › Skyline Backup › Certificates & secrets), then enter it yourself in Supabase'
    || E' (Edge Functions › Secrets › EF_SHAREPOINT_BACKUP_CLIENT_SECRET) and update the expiry date on Settings › Backups.'
    || E'\n\nThis is an automated message from the Skyline CMS.';
  if v_to is not null then
    insert into public.notification_deliveries(recipient_email, event, template_source, subject, body)
    -- rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app's secret expiry date; admins are emailed 30 and 7 days before it.
    select btrim(e), 'ops_document_backup', 'default',
      case when v_days < 0 then 'Backup app secret has expired' else 'Backup app secret expires in ' || v_days || ' day' || case when v_days = 1 then '' else 's' end end,
      v_body from unnest(string_to_array(v_to, ',')) e;
  end if;
  update public.document_backup_settings set secret_alert_level = v_level where id = 1;
  return jsonb_build_object('daysLeft', v_days, 'level', v_level, 'alerted', v_to is not null);
end $$;
revoke all on function public.document_backup_secret_alert() from public, anon, authenticated;

-- In the tick (every 5 minutes), before the "off" return: the secret matters even while the backup is switched off.
do $$
declare d text := replace(pg_get_functiondef('public.document_backup_tick()'::regprocedure), chr(13), '');
  a text := '  if not s.enabled then return jsonb_build_object(''off'', true); end if;';
begin
  if position('document_backup_secret_alert' in d) = 0 then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'SHAREPOINT-BACKUP-SECRET: tick anchor not found once'; end if;
    execute replace(d, a, '  perform public.document_backup_secret_alert();' || chr(10) || a);
  end if;
end $$;

-- The page: the expiry date and the days left.
do $$
declare d text := replace(pg_get_functiondef('public.document_backup_overview()'::regprocedure), chr(13), '');
  a text := '    ''retentionCheck'', s.retention_check,';
begin
  if position('''secret''' in d) = 0 then
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'SHAREPOINT-BACKUP-SECRET: overview anchor not found once'; end if;
    execute replace(d, a, a || chr(10)
      || '    ''secret'', jsonb_build_object(''expiresOn'', s.secret_expires_on, ''daysLeft'', s.secret_expires_on - (now() at time zone ''Australia/Melbourne'')::date),');
  end if;
end $$;

commit;
