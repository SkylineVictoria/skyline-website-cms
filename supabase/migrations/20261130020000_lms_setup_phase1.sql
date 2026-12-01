-- LMS-RESTRUCTURE PHASE 1 (owner build prompt 2026-11-30, section 7.1): Setup data. Additive; nothing renamed or dropped.
-- (1) Course master: default number of sessions per unit (unit order = sort, core/elective = unit_type, prerequisites = unit_prerequisite_links).
-- (2) Master timetable: weekly time slots (days, times, campus, room). The CoE / VoE unit calendars stay as the "Course calendar".
-- (3) Holidays: a break may apply to every course (course empty) and to one campus (location) or all.
-- (4) lms_audit_log: append-only record of overrides and setup changes (no update, no delete, written only through lms_audit()).
-- (5) compliance_settings: every compliance timeframe / threshold / retention period, editable in Setup, seeded with the owner's defaults marked "verify".
-- Needs public.batch_admin() (20261130010000).

-- (1)
alter table public.cms_course_units add column if not exists default_sessions integer
 check (default_sessions is null or default_sessions between 1 and 500);

-- (4) first, so later sections can write to it
create table public.lms_audit_log (
 id bigint generated always as identity primary key,
 at timestamptz not null default now(),
 actor uuid default auth.uid(),
 action text not null check (char_length(action) between 1 and 80),
 entity text not null check (char_length(entity) between 1 and 80),
 entity_id text,
 reason text check (reason is null or char_length(reason) <= 2000),
 before jsonb, after jsonb, tenant_id uuid
);
create index lms_audit_log_entity_idx on public.lms_audit_log (entity, entity_id, at desc);
create function public.lms_audit_log_append_only() returns trigger language plpgsql as $$
begin raise exception 'The audit log is append-only: entries cannot be changed or deleted.' using errcode = '42501'; end $$;
create trigger lms_audit_log_append_only before update or delete on public.lms_audit_log for each row execute function public.lms_audit_log_append_only();
alter table public.lms_audit_log enable row level security;
revoke all on table public.lms_audit_log from anon, authenticated;
grant select on table public.lms_audit_log to authenticated;
create policy lms_audit_log_admin_read on public.lms_audit_log for select to authenticated using (public.batch_admin());

create function public.lms_audit(p_action text, p_entity text, p_entity_id text, p_reason text default null, p_before jsonb default null, p_after jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
begin
 if not coalesce(public.cms_is_staff(), false) and auth.uid() is not null then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
 insert into public.lms_audit_log(action, entity, entity_id, reason, before, after) values (p_action, p_entity, p_entity_id, nullif(btrim(coalesce(p_reason, '')), ''), p_before, p_after);
end $$;
revoke all on function public.lms_audit(text, text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.lms_audit(text, text, text, text, jsonb, jsonb) to authenticated;

-- (2)
create table public.timetable_slots (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(btrim(name)) between 1 and 80),
 days_of_week smallint[] not null check (cardinality(days_of_week) between 1 and 7 and days_of_week <@ array[1,2,3,4,5,6,7]::smallint[]),
 start_time time not null,
 end_time time not null,
 location_id uuid references public.locations(id) on delete restrict,
 room_id uuid references public.classrooms(id) on delete set null,
 is_active boolean not null default true,
 tenant_id uuid,
 updated_by uuid default auth.uid(),
 updated_at timestamptz not null default now(),
 constraint timetable_slots_times check (end_time > start_time)
);
alter table public.timetable_slots enable row level security;
revoke all on table public.timetable_slots from anon, authenticated;
grant select, insert, update, delete on table public.timetable_slots to authenticated;
create policy timetable_slots_staff_read on public.timetable_slots for select to authenticated using (coalesce(public.cms_is_staff(), false));
create policy timetable_slots_admin_insert on public.timetable_slots for insert to authenticated with check (public.batch_admin());
create policy timetable_slots_admin_update on public.timetable_slots for update to authenticated using (public.batch_admin()) with check (public.batch_admin());
create policy timetable_slots_admin_delete on public.timetable_slots for delete to authenticated using (public.batch_admin());
create function public.timetable_slots_audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
 if tg_op = 'DELETE' then
  insert into public.lms_audit_log(action, entity, entity_id, before) values ('slot_deleted', 'timetable_slot', old.id::text, to_jsonb(old)); return old;
 end if;
 new.updated_at := now(); new.updated_by := auth.uid();
 insert into public.lms_audit_log(action, entity, entity_id, before, after)
  values (case tg_op when 'INSERT' then 'slot_created' else 'slot_changed' end, 'timetable_slot', new.id::text, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
 return new;
end $$;
create trigger timetable_slots_audit before insert or update or delete on public.timetable_slots for each row execute function public.timetable_slots_audit();
revoke all on function public.timetable_slots_audit() from public, anon, authenticated;

-- (3)
alter table public.academic_breaks alter column course_id drop not null;
alter table public.academic_breaks add column if not exists location_id uuid references public.locations(id) on delete restrict;
comment on column public.academic_breaks.course_id is 'Empty = the break applies to every course.';
comment on column public.academic_breaks.location_id is 'Empty = every campus.';

-- (5)
create table public.compliance_settings (
 key text primary key check (key ~ '^[a-z0-9_.]+$'),
 label text not null,
 area text not null,
 value_type text not null check (value_type in ('integer', 'number', 'boolean', 'text')),
 value jsonb not null,
 unit text,
 help text,
 needs_verification boolean not null default true,
 verified_by uuid, verified_at timestamptz,
 updated_by uuid default auth.uid(),
 updated_at timestamptz not null default now()
);
alter table public.compliance_settings enable row level security;
revoke all on table public.compliance_settings from anon, authenticated;
grant select on table public.compliance_settings to authenticated;
create policy compliance_settings_staff_read on public.compliance_settings for select to authenticated using (coalesce(public.cms_is_staff(), false));

insert into public.compliance_settings(key, label, area, value_type, value, unit, help) values
 ('cricos.prisms_report_days', 'Report a deferral, suspension or cancellation in PRISMS within', 'CRICOS', 'integer', '14', 'days after the decision', 'Owner default 14 days. Verify: some providers apply 31 days for students over 18.'),
 ('cricos.prisms_report_days_over_18', 'PRISMS reporting time for students aged 18 or over', 'CRICOS', 'integer', '31', 'days after the decision', 'Only if your obligations allow a longer period for adult students. Verify before use.'),
 ('cricos.appeal_window_working_days', 'Appeal window after a provider-initiated suspension or cancellation notice', 'CRICOS', 'integer', '20', 'working days', 'The status is held until the window closes or an appeal is resolved.'),
 ('cricos.attendance_warning_percent', 'Attendance warning for visa students', 'CRICOS', 'number', '85', '% of scheduled contact hours', 'Crossing it creates an intervention task.'),
 ('cricos.attendance_at_risk_percent', 'Attendance at risk for visa students', 'CRICOS', 'number', '80', '% of scheduled contact hours', 'Crossing it creates an intervention task.'),
 ('cricos.progress_nyc_percent', 'Unsatisfactory course progress', 'CRICOS', 'number', '50', '% of units NYC in a study period', 'Flags the student and creates an intervention task.'),
 ('records.assessment_retention_years', 'Keep assessment evidence for at least', 'Records', 'integer', '2', 'years after the student completes the training product', 'Deletion is blocked before this date.'),
 ('records.qualification_retention', 'Keep issued qualification records', 'Records', 'text', '"permanent"', null, 'Certificates and statements of attainment issued.'),
 ('avetmiss.release', 'AVETMISS release used for the NAT export', 'AVETMISS', 'text', '"8.1"', null, 'Release 8.1 applies to training activity from 1 January 2027; release 8.0 to activity up to 31 December 2026.');

create function public.compliance_setting_set(p_key text, p_value jsonb, p_verified boolean default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.compliance_settings; v public.compliance_settings;
begin
 if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can change compliance settings.' using errcode = '42501'; end if;
 select * into o from public.compliance_settings where key = p_key for update;
 if not found then raise exception 'Setting not found.' using errcode = 'P0002'; end if;
 if p_value is null
    or (o.value_type = 'integer' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric <> trunc((p_value #>> '{}')::numeric) or (p_value #>> '{}')::numeric < 0))
    or (o.value_type = 'number' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0))
    or (o.value_type = 'boolean' and jsonb_typeof(p_value) <> 'boolean')
    or (o.value_type = 'text' and (jsonb_typeof(p_value) <> 'string' or char_length(p_value #>> '{}') not between 1 and 200)) then
  raise exception 'That value is not valid for this setting.' using errcode = '22023';
 end if;
 update public.compliance_settings set value = p_value, updated_by = auth.uid(), updated_at = now(),
   needs_verification = case when p_verified is null then needs_verification else not p_verified end,
   verified_by = case when p_verified then auth.uid() else verified_by end, verified_at = case when p_verified then now() else verified_at end
  where key = p_key returning * into v;
 insert into public.lms_audit_log(action, entity, entity_id, before, after) values ('compliance_setting_changed', 'compliance_setting', p_key, to_jsonb(o), to_jsonb(v));
 return to_jsonb(v);
end $$;
revoke all on function public.compliance_setting_set(text, jsonb, boolean) from public, anon;
grant execute on function public.compliance_setting_set(text, jsonb, boolean) to authenticated;

-- Read helpers for later phases (a missing or wrong-typed setting falls back to the given default).
create function public.compliance_int(p_key text, p_default integer) returns integer language sql stable security definer set search_path = public as $$
 select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric::integer end from public.compliance_settings where key = p_key), p_default);
$$;
create function public.compliance_num(p_key text, p_default numeric) returns numeric language sql stable security definer set search_path = public as $$
 select coalesce((select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric end from public.compliance_settings where key = p_key), p_default);
$$;
create function public.compliance_text(p_key text, p_default text) returns text language sql stable security definer set search_path = public as $$
 select coalesce((select value #>> '{}' from public.compliance_settings where key = p_key), p_default);
$$;
grant execute on function public.compliance_int(text, integer), public.compliance_num(text, numeric), public.compliance_text(text, text) to authenticated;
revoke all on function public.compliance_int(text, integer), public.compliance_num(text, numeric), public.compliance_text(text, text) from anon;

-- Holidays are Setup: Admins edit them as well as RTO Managers.
create policy academic_breaks_admin_write on public.academic_breaks for all to authenticated
 using (coalesce(public.cms_is_admin(), false)) with check (coalesce(public.cms_is_admin(), false));
