-- MULTI-TENANT (owner 2026-12-31): every date and time is worked out in the RTO's own time zone (its Settings). It was written as Melbourne in about 150 functions, which stays
-- the first RTO's zone, so nothing changes there. Also: the agency settings of an RTO that has saved none yet, and the zone for the Edge Functions.

create or replace function tenancy.zone() returns text language plpgsql stable security definer set search_path to '' as $$
declare v uuid := tenancy.ctx(); z text;
begin
  if v is not null then select nullif(btrim(s.timezone), '') into z from public.cms_settings s where s.tenant_id = v order by s.id limit 1; end if;
  return coalesce(z, 'Australia/Melbourne');
end $$;
create or replace function tenancy.city() returns text language sql stable set search_path to '' as $$ select replace(regexp_replace(tenancy.zone(), '^.*/', ''), '_', ' ') $$;
grant execute on function tenancy.zone(), tenancy.city() to public;

do $$
declare n integer;
begin
  -- a day in the RTO's zone is no longer the same for everybody; no index uses it
  alter function public.finance_mel_day(timestamp with time zone) stable;
  n := tenancy.rewrite(null, 'at\s+time\s+zone\s+''Australia/Melbourne''', 'at time zone tenancy.zone()');
  if n < 100 then raise exception 'Only % functions were moved to the time zone of the RTO', n; end if;
  n := tenancy.rewrite(array['public.induction_student_move'], 'v_tz text := ''Australia/Melbourne''', 'v_tz text := tenancy.zone()')
     + tenancy.rewrite(array['public.finance_daily_report'], '''Paid \(Melbourne\)''', '''Paid ('' || tenancy.city() || '')''')
     + tenancy.rewrite(array['public.finance_reports_queue'], 'E'' \(Melbourne time\)', ''' ('' || tenancy.city() || E'' time)')
     + tenancy.rewrite(array['public.compliance_calendar_tick'], '''before 7:00 Melbourne''', '''before 7:00 '' || tenancy.city()')
     + tenancy.rewrite(array['public.acm_agency_config'], 'null, clock_timestamp\(\)\)::public\.acm_agency_configs', 'null, clock_timestamp(), tenancy.ctx())::public.acm_agency_configs')
     + tenancy.rewrite(array['public.tenant_open'], '''modulesOff'', to_jsonb\(tenancy\.modules_off\(t\.id\)\),', '''modulesOff'', to_jsonb(tenancy.modules_off(t.id)),
    ''timezone'', (select coalesce(nullif(s.timezone, ''''), ''Australia/Melbourne'') from public.cms_settings s where s.tenant_id = t.id order by s.id limit 1),');
  if n <> 6 then raise exception 'Expected 6 changes, made %', n; end if;
end $$;

-- a small picture saved in the setting itself is shown too (inside an <img>, where nothing in it can run)
create or replace function tenancy.public_picture(p text) returns text language sql immutable set search_path to '' as $$
  select case when p ~ '^(https://|/[^/\\])' and length(p) < 2000 or length(p) < 60000 and p ~ '^data:image/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$' then p else '' end $$;
