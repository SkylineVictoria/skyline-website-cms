-- OFFICE-QR (owner 2026-12-24): "slit create one qr and all scan when they r in office; by scanning they r already punched in". Each division has one QR
-- code to print and put on the wall. A person scans it with their own phone (signed in as themselves) and is punched in, through the same punch as every
-- other surface (hr.att_punch_do), so it also fills the pay hours (ONE-PUNCH).
--   The code says which office, never who: the person is the signed-in account. The location check stays, so a photo of the code does not work from home;
--   a phone that gives no usable location is punched in and the manager checks it. A second scan never punches out.
--   hr.att_office_codes   the codes; one in use for each division, an old one is kept as stopped
-- rules-register: OFFICE-QR
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table hr.att_office_codes (
 id uuid primary key default gen_random_uuid(),
 division_id uuid not null references hr.att_divisions(id) on delete restrict,
 -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
 code text not null unique default replace(gen_random_uuid()::text, '-', '') check (code ~ '^[0-9a-f]{32}$'),
 created_at timestamptz not null default now(),
 created_by uuid,
 stopped_at timestamptz,
 stopped_by uuid
);
create unique index att_office_codes_one on hr.att_office_codes(division_id) where stopped_at is null;
comment on table hr.att_office_codes is 'OFFICE-QR: the QR code on the wall of each office. It names the office, never a person.';
alter table hr.att_office_codes enable row level security;
select public.admin_view_attach('hr.att_office_codes');
revoke all on hr.att_office_codes from public, anon, authenticated;

-- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): 'qr' = the office QR code was scanned; no configurable value.
alter table hr.att_events drop constraint att_events_source_check;
alter table hr.att_events add constraint att_events_source_check check (source in ('web', 'phone', 'desktop', 'correction', 'qr'));

-- An Admin opens the code of one office (made the first time), or makes a new one, which stops the old poster at once.
-- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
create function public.hr_att_office_code(p_division uuid, p_new boolean default false) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare d hr.att_divisions; c hr.att_office_codes;
begin
 perform hr.require_admin(); perform hr.att_real_person();
 select * into d from hr.att_divisions x where x.id = p_division for update;
 if d.id is null then raise exception 'Division not found.' using errcode = 'P0002'; end if;
 if not d.is_active then raise exception 'This division is not active.' using errcode = '22023'; end if;
 if p_new then update hr.att_office_codes set stopped_at = now(), stopped_by = auth.uid() where division_id = d.id and stopped_at is null; end if;
 select * into c from hr.att_office_codes x where x.division_id = d.id and x.stopped_at is null;
 if c.id is null then
  insert into hr.att_office_codes(division_id, created_by) values (d.id, auth.uid()) returning * into c;
  perform hr.att_note('office_qr', null, jsonb_build_object('name', d.name));
 end if;
 return jsonb_build_object('division', d.name, 'address', d.address, 'madeAt', c.created_at, 'link', 'https://' || public.main_site_host() || '/punch/' || c.code);
end $fn$;

-- One scan. scan = in (punched in now) / already (nothing changed) / just_out (asks first) ; refused + message as for every punch.
create function public.hr_att_scan(p_code text, p_lat double precision default null, p_lng double precision default null, p_accuracy double precision default null,
  -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
  p_client uuid default null, p_again boolean default false) returns jsonb
language plpgsql security definer set search_path = public, hr, pg_temp as $fn$
declare v uuid; v_office text; st record; r jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
 perform hr.att_real_person();
 v := hr.me_profile();
 -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
 if v is null or not exists (select 1 from hr.staff_profiles p where p.id = v and p.status = 'active') then
  return jsonb_build_object('refused', 'staff', 'message', 'This code is for staff. Your account has no active staff record. Ask HR.'); end if;
 select d.name into v_office from hr.att_office_codes c join hr.att_divisions d on d.id = c.division_id and d.is_active where c.code = p_code and c.stopped_at is null;
 if v_office is null then return jsonb_build_object('refused', 'code', 'message', 'This QR code is not used any more. Scan the one on the wall at the office.'); end if;
 -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
 if not (select s.attendance_on from hr.att_settings s where s.id) then return jsonb_build_object('refused', 'off', 'message', 'Attendance is not switched on.'); end if;
 select * into st from hr.att_state(v);
 if st.state <> 'out' then
  -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
  return hr.att_status(v) || jsonb_build_object('office', v_office, 'scan', case when p_client is not null and exists (select 1 from hr.att_events e where e.profile_id = v and e.client_id = p_client) then 'in' else 'already' end); end if;
 -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): scanned again within 5 minutes of a punch out is most likely a mistake, so it asks; no configurable value.
 if not coalesce(p_again, false) and st.since > now() - interval '5 minutes' then return hr.att_status(v) || jsonb_build_object('office', v_office, 'scan', 'just_out'); end if;
 r := hr.att_punch_do(v, 'in', null, 'qr', p_lat, p_lng, p_accuracy, p_client, 0, null, null);
 -- the phone gave no usable location: it counts now and the manager checks it, without asking the person for a reason
 if r->>'refused' = 'location' then r := hr.att_punch_do(v, 'in', null, 'qr', p_lat, p_lng, p_accuracy, p_client, 0, 'Scanned the office QR code of ' || v_office || '. The phone gave no usable location.', null); end if;
 -- rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): fixed; the rule is on All rules, no configurable value.
 if r->>'refused' = 'state' then return hr.att_status(v) || jsonb_build_object('office', v_office, 'scan', 'already'); end if;
 return r || jsonb_build_object('office', v_office) || case when r ? 'refused' then '{}'::jsonb else jsonb_build_object('scan', 'in') end;
end $fn$;

revoke all on function public.hr_att_office_code(uuid, boolean), public.hr_att_scan(text, double precision, double precision, double precision, uuid, boolean) from public, anon, authenticated;
grant execute on function public.hr_att_office_code(uuid, boolean), public.hr_att_scan(text, double precision, double precision, double precision, uuid, boolean) to authenticated;
commit;
