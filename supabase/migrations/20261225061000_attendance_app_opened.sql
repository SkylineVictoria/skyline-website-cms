-- DESKTOP-LINK-FIX (owner 2026-12-24): the Attendance screen says "App installed, notice not accepted" when it knows. The desktop app's page tells the
-- server that this person opened the app; nothing else is kept (the version and when). Nothing is recorded or linked by it.
create table if not exists hr.att_app_opened (
  profile_id uuid primary key references hr.staff_profiles(id) on delete cascade,
  app_version text not null check (app_version ~ '^[0-9]{1,4}(\.[0-9]{1,4}){1,3}$'),
  opened_at timestamptz not null default now()
);
comment on table hr.att_app_opened is 'DESKTOP-LINK-FIX: the last time a person opened Skyline Desktop while signed in, before accepting the notice.';
alter table hr.att_app_opened enable row level security;
revoke all on hr.att_app_opened from public, anon, authenticated;
select public.admin_view_attach('hr.att_app_opened');

create or replace function public.hr_att_app_opened(p_version text) returns boolean
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid := hr.require_me();
begin
 perform hr.att_real_person();
 insert into hr.att_app_opened(profile_id, app_version) values (v, p_version)
  on conflict (profile_id) do update set app_version = excluded.app_version, opened_at = now();
 return true;
end $fn$;
revoke all on function public.hr_att_app_opened(text) from public, anon;
grant execute on function public.hr_att_app_opened(text) to authenticated;

create or replace function hr.att_who_json(p_profile uuid) returns jsonb
language sql stable security definer set search_path = public, hr, pg_temp as $fn$
 select jsonb_build_object('profileId', p.id, 'name', hr.staff_name(p), 'divisionSet', exists (select 1 from hr.att_people x where x.profile_id = p.id),
  'photo', case when hr.is_admin() then (select i.photo_path from public.digital_ids i where i.kind = 'staff' and i.profile_id = p.id and i.photo_path is not null limit 1) end,
  'waiting', (select count(*) from hr.att_requests q where q.profile_id = p.id and q.status = 'pending'),
  'noticeWaiting', not hr.att_accepted(p.id) and (exists (select 1 from hr.att_app_opened o where o.profile_id = p.id) or exists (select 1 from hr.att_devices d where d.profile_id = p.id and d.cancelled_at is null)))
 from hr.staff_profiles p where p.id = p_profile;
$fn$;
