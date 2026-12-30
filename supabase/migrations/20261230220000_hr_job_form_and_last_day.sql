-- HR-JOB-FORM-TIDY (owner 2026-12-30): one list of departments and job titles on the Job form, and a last working day when somebody leaves.
-- 1. The departments of HR settings (hr.att_departments) are the only list. hr.employment.department_id points to it and hr.employment.department keeps its name for
--    letters. The truth for a day is hr.att_people, which attendance reads: saving a Job form writes a row from today, and a change made in attendance comes back.
--    A Job form needs a department (hr_admin_staff_employment_save, also used by the offer details). Nothing else is refused without one.
-- 2. A division points to a work location, so choosing a department can fill it in.
-- 3. Job titles: one spelling (capitals and spaces) for the same title.
-- 4. Making somebody inactive needs their last working day, today or later (Melbourne). Today: at once, as before. Later: hr.staff_leaving waits, and the system tick
--    makes them inactive after that day with the same function, so the class, course and admin access steps happen then. No leave or hours are added after that day.
-- 5. Somebody who left stays in the pay periods up to their last day, so their last hours can still be approved. "Final pay is done in Xero" for the period of the last day.
-- Existing records: nothing is changed. Rollback (manual): put back the former bodies of the patched functions, drop the new functions, columns, table and tick task.
set local lock_timeout='5s';
set local statement_timeout='60s';

create function pg_temp.job_patch(p_fn regprocedure, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_fn), chr(13), ''); i integer; n integer;
begin
  for i in 1 .. array_length(p_pairs, 1) loop
    n := (length(d) - length(replace(d, p_pairs[i][1], ''))) / length(p_pairs[i][1]);
    if n <> 1 then raise exception 'HR-JOB-FORM-TIDY: anchor % of % found % times', i, p_fn, n; end if;
    d := replace(d, p_pairs[i][1], p_pairs[i][2]);
  end loop;
  execute d;
end $$;

-- ---------------------------------------------------------------- departments: one list, no doubles
create function hr.tidy_name(p text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$ select btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')) $$;
create function hr.name_key(p text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $$ select lower(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'))) $$;
drop index hr.att_departments_name;
create unique index att_departments_name on hr.att_departments (division_id, hr.name_key(name));

alter table hr.att_divisions add column location_id uuid references hr.locations(id) on delete set null;
comment on column hr.att_divisions.location_id is 'The work location (HR > Locations) filled in on a Job form when a department of this division is chosen.';
alter table hr.employment add column department_id uuid references hr.att_departments(id) on delete restrict;
comment on column hr.employment.department_id is 'The department of today, following hr.att_people (what attendance uses). employment.department keeps its name for letters and lists.';
create index employment_department on hr.employment(department_id);

/* The department on the employment record follows what attendance has for today. People who were never placed in attendance keep what they have. */
create function hr.department_follow(p_profile uuid) returns void language plpgsql security definer set search_path = hr, pg_temp as $$
declare x record; v_today date := hr.local_date(now()); v_name text;
begin
  if not exists (select 1 from hr.att_people a where a.profile_id = p_profile and a.starts_on <= v_today) then return; end if;
  select * into x from hr.att_person_on(p_profile, v_today);
  v_name := coalesce((select d.name from hr.att_departments d where d.id = x.department_id), '');
  update hr.employment e set department_id = x.department_id, department = v_name
   where e.profile_id = p_profile and (e.department_id is distinct from x.department_id or e.department is distinct from v_name);
end $$;

create function hr.att_people_follow() returns trigger language plpgsql security definer set search_path = hr, pg_temp as $$
begin perform hr.department_follow(new.profile_id); return null; end $$;
create trigger att_people_follow after insert on hr.att_people for each row execute function hr.att_people_follow();

create function hr.att_department_name() returns trigger language plpgsql security definer set search_path = hr, pg_temp as $$
begin
  if tg_when = 'BEFORE' then new.name := hr.tidy_name(new.name); return new; end if;
  update hr.employment e set department = new.name where e.department_id = new.id and e.department is distinct from new.name;
  return null;
end $$;
create trigger att_department_tidy before insert or update of name on hr.att_departments for each row execute function hr.att_department_name();
create trigger att_department_renamed after update of name on hr.att_departments for each row when (old.name is distinct from new.name) execute function hr.att_department_name();

/* The chosen department of a Job form: by id, or by its exact name (capitals and spaces do not matter). */
create function hr.department_resolve(p_profile uuid, p_id text, p_name text) returns hr.att_departments language plpgsql stable security definer set search_path = hr, pg_temp as $$
declare d hr.att_departments; n integer;
begin
  -- rule-policy: system hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): a Job form needs a department of HR settings
  if btrim(coalesce(p_id, '')) <> '' then
    select * into d from hr.att_departments x where x.id::text = lower(btrim(p_id));
    if d.id is null or (not (d.is_active and exists (select 1 from hr.att_divisions v where v.id = d.division_id and v.is_active)) and not exists (select 1 from hr.employment e where e.profile_id = p_profile and e.department_id = d.id)) then
      raise exception 'Choose an active department from the list.' using errcode = '22023'; end if;
    return d;
  end if;
  if hr.name_key(p_name) = '' then raise exception 'Choose their department.' using errcode = '22023'; end if;
  select count(*) into n from hr.att_departments x join hr.att_divisions v on v.id = x.division_id and v.is_active where x.is_active and hr.name_key(x.name) = hr.name_key(p_name);
  if n <> 1 then raise exception 'Choose the department from the list.' using errcode = '22023'; end if;
  select x.* into d from hr.att_departments x join hr.att_divisions v on v.id = x.division_id and v.is_active where x.is_active and hr.name_key(x.name) = hr.name_key(p_name);
  return d;
end $$;

/* Put somebody in a department from today. Past days, the other places they may punch in and their own rules stay. */
create function hr.department_set(p_profile uuid, p_department uuid) returns void language plpgsql security definer set search_path = hr, pg_temp as $$
declare d hr.att_departments; x record; v_today date;
begin
  select * into d from hr.att_departments where id = p_department;
  v_today := (now() at time zone hr.att_tz(d.division_id))::date;
  select * into x from hr.att_person_on(p_profile, v_today);
  if x.department_id is distinct from d.id or x.division_id is distinct from d.division_id then
    insert into hr.att_people(profile_id, starts_on, division_id, department_id, allowed, anywhere, created_by)
      values (p_profile, v_today, d.division_id, d.id, array_remove(x.allowed, d.division_id), x.anywhere, auth.uid());
    perform hr.att_note('person', p_profile, jsonb_build_object('startsOn', v_today, 'from', to_jsonb(x), 'to', (select to_jsonb(a) from hr.att_person_on(p_profile, v_today) a)));
  end if;
  perform hr.department_follow(p_profile);
end $$;

/* Add a department from a Job form. The same name in the same division is the department that is there. */
create function public.hr_admin_department_add(p_name text, p_division uuid default null) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare v_name text := hr.tidy_name(p_name); v_div hr.att_divisions; d hr.att_departments; n integer;
begin
  perform hr.require_admin(); perform hr.att_real_person();
  -- rule-policy: system hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): only HR Admins add a department; the same name is not added twice
  if char_length(v_name) not between 2 and 80 then raise exception 'Enter a department name, 2 to 80 characters.' using errcode = '22023'; end if;
  select count(*) into n from hr.att_divisions where is_active;
  if p_division is null and n > 1 then raise exception 'Choose which division it belongs to.' using errcode = '22023', hint = 'division'; end if;
  select * into v_div from hr.att_divisions where is_active and (p_division is null or id = p_division);
  if v_div.id is null then raise exception 'Choose an active division.' using errcode = '22023', hint = 'division'; end if;
  perform pg_advisory_xact_lock(hashtext('hr.att_departments'));
  select * into d from hr.att_departments x where x.division_id = v_div.id and hr.name_key(x.name) = hr.name_key(v_name);
  if d.id is null then
    insert into hr.att_departments(division_id, name) values (v_div.id, v_name) returning * into d;
    perform hr.att_note('department', null, jsonb_build_object('name', d.name, 'from', null, 'to', to_jsonb(d) - 'id' - 'created_at' - 'updated_at'));
  elsif not d.is_active then
    update hr.att_departments set is_active = true, updated_at = now() where id = d.id returning * into d;
    perform hr.att_note('department', null, jsonb_build_object('name', d.name, 'from', jsonb_build_object('is_active', false), 'to', jsonb_build_object('is_active', true)));
  end if;
  return jsonb_build_object('id', d.id, 'name', d.name, 'choices', public.hr_admin_job_choices());
end $$;

/* What a Job form can choose from: departments with their division and its work location, and the job titles in use. */
create function public.hr_admin_job_choices() returns jsonb language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
begin
  perform hr.require_admin();
  return jsonb_build_object(
    'departments', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'divisionId', v.id, 'division', v.name, 'active', d.is_active and v.is_active,
        'locationId', (select l.id from hr.locations l where l.id = v.location_id and l.is_active)) order by lower(d.name), lower(v.name)) from hr.att_departments d join hr.att_divisions v on v.id = d.division_id), '[]'::jsonb),
    'divisions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name) order by lower(v.name)) from hr.att_divisions v where v.is_active), '[]'::jsonb),
    'titles', coalesce((select jsonb_agg(q.title order by lower(q.title)) from (select (array_agg(hr.tidy_name(e.job_title) order by c desc, e.job_title))[1] title
        from (select job_title, count(*) c from hr.employment group by job_title) e where hr.name_key(e.job_title) <> '' group by hr.name_key(e.job_title)) q), '[]'::jsonb));
end $$;

/* A title that somebody else has already is written the way it is in use. Their own title stays as it is until it is changed. */
create function hr.job_title_clean(p_title text, p_profile uuid) returns text language sql stable security definer set search_path = hr, pg_temp as $$
  select case when exists (select 1 from hr.employment e where e.profile_id = p_profile and e.job_title = btrim(coalesce(p_title, ''))) then btrim(coalesce(p_title, ''))
    else coalesce((select hr.tidy_name(e.job_title) from hr.employment e where hr.name_key(e.job_title) = hr.name_key(p_title) and hr.name_key(p_title) <> '' and e.profile_id is distinct from p_profile
      group by 1 order by count(*) desc, 1 limit 1), hr.tidy_name(p_title)) end $$;

select pg_temp.job_patch('public.hr_admin_staff_employment_save(uuid,jsonb)', array[
  ['v_department text := left(btrim(coalesce(p_employment->>''department'', '''')), 120);', 'v_department hr.att_departments;'],
  [' l := hr.location_resolve(', ' v_title := hr.job_title_clean(v_title, p.id);
 v_department := hr.department_resolve(p.id, p_employment->>''departmentId'', p_employment->>''department''); -- HR-JOB-FORM-TIDY
 l := hr.location_resolve('],
  ['  if not exists (select 1 from hr.employment e join hr.staff_profiles m on m.id = e.profile_id where e.profile_id = v_manager', '  insert into hr.employment(profile_id) select m.id from hr.staff_profiles m where m.id = v_manager and m.status = ''active'' on conflict (profile_id) do nothing; -- every active employee can be chosen
  if not exists (select 1 from hr.employment e join hr.staff_profiles m on m.id = e.profile_id where e.profile_id = v_manager'],
  ['hr.employment(profile_id, department, job_title,', 'hr.employment(profile_id, job_title,'],
  ['values (p.id, v_department, v_title,', 'values (p.id, v_title,'],
  ['do update set department = excluded.department, job_title', 'do update set job_title'],
  [' return public.hr_admin_staff_detail(p.id);', ' perform hr.department_set(p.id, v_department.id);
 return public.hr_admin_staff_detail(p.id);']]);
select pg_temp.job_patch('public.hr_admin_onboarding_pay_save(uuid,jsonb)', array[[
  '''department'', coalesce(p_details->>''department'', ''''),', '''department'', coalesce(p_details->>''department'', ''''), ''departmentId'', coalesce(p_details->>''departmentId'', ''''),']]);
select pg_temp.job_patch('hr.payroll_apply_person(uuid,jsonb)', array[[
  'v_title := btrim(coalesce(p->>''jobTitle'', ''''));', 'v_title := hr.job_title_clean(p->>''jobTitle'', p_profile);']]);
-- the department text of a job ad is free text: it is used when it is a department, else shown on the Job form as a hint
select pg_temp.job_patch('public.hr_admin_candidate_hire(uuid,text)', array[[
  'work_location = excluded.work_location, joining_date = null;', 'work_location = excluded.work_location, joining_date = null, department_id = null;
 perform hr.department_set(p.id, d.id) from hr.att_departments d join hr.att_divisions v on v.id = d.division_id and v.is_active where d.is_active and hr.name_key(d.name) = hr.name_key(j.department)
  and not exists (select 1 from hr.att_departments o join hr.att_divisions w on w.id = o.division_id and w.is_active where o.is_active and o.id <> d.id and hr.name_key(o.name) = hr.name_key(j.department));']]);
select pg_temp.job_patch('hr.employment_json(uuid)', array[[
  '''department'', e.department,', '''department'', e.department, ''departmentId'', e.department_id, ''managerEmail'', (select m.email from hr.staff_profiles m where m.id = e.manager_id),']]);
select pg_temp.job_patch('hr.att_config()', array[[
  '''state'', d.state, ''active'', d.is_active, ''today''', '''state'', d.state, ''locationId'', d.location_id, ''active'', d.is_active, ''today''']]);
select pg_temp.job_patch('public.hr_att_config_save(text,jsonb)', array[
  [E' elsif p_action = ''division'' then\n', E' elsif p_action = ''division'' then\n  if hr.att_uuid(p->>''locationId'') is not null and not exists (select 1 from hr.locations l where l.id = hr.att_uuid(p->>''locationId'') and (l.is_active or exists (select 1 from hr.att_divisions x where x.id = v_id and x.location_id = l.id))) then raise exception ''Choose an active work location.'' using errcode = ''22023''; end if;\n'],
  ['hr.att_divisions(name, address, state) values', 'hr.att_divisions(location_id, name, address, state) values'],
  ['(btrim(coalesce(p->>''name'', '''')), btrim(coalesce(p->>''address'', '''')), coalesce(nullif(p->>''state'', ''''), ''VIC''))', '(hr.att_uuid(p->>''locationId''), btrim(coalesce(p->>''name'', '''')), btrim(coalesce(p->>''address'', '''')), coalesce(nullif(p->>''state'', ''''), ''VIC''))'],
  ['update hr.att_divisions set name', 'update hr.att_divisions set location_id = case when p ? ''locationId'' then hr.att_uuid(p->>''locationId'') else location_id end, name']]);

-- ---------------------------------------------------------------- the last working day
create table hr.staff_leaving (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references hr.staff_profiles(id) on delete cascade,
  last_day date not null,
  remove_access boolean,
  note text not null default '' check (char_length(note) <= 500),
  set_by uuid, set_at timestamptz not null default now(),
  done_at timestamptz,
  ended_at timestamptz,
  problem text not null default ''
);
comment on table hr.staff_leaving is 'The last working day of somebody who leaves. done_at = made inactive; ended_at = kept active, or active again later; problem = why the change could not be made after the last day.';
create unique index staff_leaving_one on hr.staff_leaving(profile_id) where ended_at is null;
alter table hr.staff_leaving enable row level security;
revoke all on hr.staff_leaving from public, anon, authenticated, service_role;
select public.admin_view_attach('hr.staff_leaving');

create function hr.last_day(p_profile uuid) returns date language sql stable security definer set search_path = hr, pg_temp as $$
  select l.last_day from hr.staff_leaving l where l.profile_id = p_profile and l.ended_at is null $$;
create function hr.leaving_json(p_profile uuid) returns jsonb language sql stable security definer set search_path = hr, pg_temp as $$
  select jsonb_build_object('lastDay', l.last_day, 'removeAccess', l.remove_access, 'note', l.note, 'problem', l.problem, 'done', l.done_at is not null) from hr.staff_leaving l where l.profile_id = p_profile and l.ended_at is null $$;

/* Inactive closes the wait; active again (or hired again) ends the last working day. */
create function hr.staff_leaving_follow() returns trigger language plpgsql security definer set search_path = hr, pg_temp as $$
begin
  if new.status = 'inactive' then update hr.staff_leaving set done_at = coalesce(done_at, now()), problem = '' where profile_id = new.id and ended_at is null;
  elsif old.status = 'inactive' or new.status <> 'active' then update hr.staff_leaving set ended_at = now() where profile_id = new.id and ended_at is null; end if;
  return null;
end $$;
create trigger zy_staff_leaving_follow after update of status on hr.staff_profiles for each row when (old.status is distinct from new.status) execute function hr.staff_leaving_follow();

/* The change itself, now or after the last day: admin access as chosen, then inactive (which takes them off courses and upcoming classes). */
create function hr.staff_leave_now(p_leaving uuid) returns void language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare l hr.staff_leaving; r record; v_note text;
begin
  select * into l from hr.staff_leaving where id = p_leaving for update;
  select * into r from hr.people_rows() x where x.staff_id = l.profile_id;
  v_note := coalesce(nullif(l.note, ''), 'Deactivated') || '. Last working day ' || to_char(l.last_day, 'FMDD Mon YYYY');
  if r.cms_status = 'Active' and l.remove_access then
    -- rule-policy: system hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): the last Admin stays, also when the change is made by the system overnight
    if r.cms_role = 'Admin' and not exists (select 1 from public.cms_users c where c.id <> r.cms_id and c.role = 'Admin' and c.status = 'Active' and c.auth_user_id is not null) then
      raise exception 'This is the last Admin. Give another person Admin access first.' using errcode = '23514', hint = 'last_admin'; end if;
    perform set_config('people.reason', left(v_note || case when auth.uid() is null then coalesce(', set by ' || (select c.name from public.cms_users c where c.auth_user_id = l.set_by limit 1), '') else '' end, 500), true);
    update public.cms_users set status = 'Inactive' where id = r.cms_id;
    perform set_config('people.reason', '', true);
  end if;
  perform hr.staff_move(l.profile_id, 'inactive', v_note, l.set_by, false);
end $$;

drop function public.hr_admin_staff_deactivate(uuid, text, boolean);
create function public.hr_admin_staff_deactivate(p_id uuid, p_note text default null, p_remove_access boolean default null, p_last_day date default null) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare v_admin uuid := hr.require_admin(); p hr.staff_profiles; r record; v_today date := hr.local_date(now()); v_start date; v_old hr.staff_leaving; v_id uuid;
begin
  select * into p from hr.staff_profiles where id = p_id for update;
  if not found then raise exception 'Staff application not found.' using errcode = 'P0002'; end if;
  if p.status <> 'active' then raise exception 'Only an active person can be deactivated.' using errcode = '23514'; end if;
  select * into r from hr.people_rows() x where x.staff_id = p.id;
  if p.auth_user_id = v_admin or r.auth_user_id = v_admin then raise exception 'You cannot deactivate yourself.' using errcode = '42501'; end if;
  -- rule-policy: system hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): the last working day is asked, and it is today or later (Melbourne)
  if p_last_day is null then raise exception 'Choose their last working day.' using errcode = '22023'; end if;
  if p_last_day < v_today then raise exception 'The last working day must be today or later.' using errcode = '22023'; end if;
  select e.joining_date into v_start from hr.employment e where e.profile_id = p.id;
  if p_last_day < v_start then raise exception 'They start on %. Choose that day or a later one.', to_char(v_start, 'FMDD Mon YYYY') using errcode = '22023'; end if;
  if r.cms_status = 'Active' and p_remove_access is null then
    raise exception '% also has % access to the admin site. Choose whether to remove it too.', r.name, r.cms_role using errcode = '23514', hint = 'also_admin'; end if;
  select * into v_old from hr.staff_leaving where profile_id = p.id and ended_at is null;
  if v_old.id is null then
    insert into hr.staff_leaving(profile_id, last_day, remove_access, note, set_by) values (p.id, p_last_day, p_remove_access, left(btrim(coalesce(p_note, '')), 500), v_admin) returning id into v_id;
  else
    update hr.staff_leaving set last_day = p_last_day, remove_access = p_remove_access, note = left(btrim(coalesce(p_note, '')), 500), set_by = v_admin, set_at = now(), problem = '' where id = v_old.id returning id into v_id;
  end if;
  perform hr.audit_log(p.id, 'last_day_set', jsonb_strip_nulls(jsonb_build_object('from', v_old.last_day, 'to', p_last_day)));
  -- today: at once, as before. A later day waits for the system tick (staff_last_day_tick)
  if p_last_day = v_today then perform hr.staff_leave_now(v_id); end if;
  return public.hr_admin_staff_detail(p.id);
end $$;

create function public.hr_admin_staff_keep_active(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare l hr.staff_leaving;
begin
  perform hr.require_admin();
  perform 1 from hr.staff_profiles where id = p_id for update;
  update hr.staff_leaving set ended_at = now() where profile_id = p_id and ended_at is null and done_at is null returning * into l;
  if l.id is null then raise exception 'No last working day is set for them, or they are inactive already.' using errcode = '22023'; end if;
  perform hr.audit_log(p_id, 'last_day_cancelled', jsonb_build_object('from', l.last_day));
  return public.hr_admin_staff_detail(p_id);
end $$;

/* What an Admin sees before saving: the classes after the last day, whether a course is left without a trainer, and leave and hours that still wait. */
create function public.hr_admin_staff_leaving_preview(p_id uuid, p_last_day date) returns jsonb language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare v_today date := hr.local_date(now()); v_day date := greatest(coalesce(p_last_day, v_today), v_today); v_from date; v_classes integer; v_first date;
begin
  perform hr.require_admin();
  -- made inactive today: today's classes go to somebody else too, as they always did
  v_from := case when v_day = v_today then v_today else v_day + 1 end;
  select count(*), min(x.session_date) into v_classes, v_first from public.class_sessions x left join public.intake_batches b on b.id = x.batch_id
    where x.session_date >= v_from and x.status <> 'cancelled' and coalesce(x.trainer_id, b.default_trainer_id) = p_id;
  return jsonb_build_object('today', v_today, 'classes', v_classes, 'firstClass', v_first, 'onlyTrainerOf', public.trainer_last_for(p_id),
    'leave', coalesce((select jsonb_agg(q.j order by q.d) from (
      select r.start_date d, jsonb_build_object('type', t.name, 'from', r.start_date, 'to', r.end_date, 'status', r.status, 'after', r.end_date > v_day) j from hr.leave_requests r join hr.leave_types t on t.id = r.leave_type_id
        where r.profile_id = p_id and (r.status = 'pending' or (r.status = 'approved' and r.end_date > v_day))
      union all select h.holiday_date, jsonb_build_object('type', h.name, 'from', h.holiday_date, 'to', h.holiday_date, 'status', o.status, 'after', h.holiday_date > v_day) from hr.optional_holiday_requests o join hr.public_holidays h on h.id = o.holiday_id
        where o.profile_id = p_id and (o.status = 'pending' or (o.status = 'approved' and h.holiday_date > v_day))) q), '[]'::jsonb),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('from', p.start_date, 'to', p.end_date) order by p.start_date) from hr.employee_pay ep join hr.pay_periods p on p.schedule_id = ep.pay_schedule_id
      where ep.profile_id = p_id and p.status <> 'exported' and p.start_date <= v_day and not exists (select 1 from hr.timesheet_approvals a where a.period_id = p.id and a.profile_id = p_id)
        and exists (select 1 from hr.time_events e where e.profile_id = p_id and e.at >= p.start_date::timestamp at time zone hr.tz() and e.at < (p.end_date + 1)::timestamp at time zone hr.tz())), '[]'::jsonb),
    'requests', (select count(*) from hr.att_requests q where q.profile_id = p_id and q.status = 'pending'));
end $$;

/* After the last day: everybody whose day is over becomes inactive. Whoever cannot (a course without another trainer, the last Admin) stays active with the reason shown, and is tried again. */
create function hr.staff_last_day_due(p_now timestamptz default now()) returns integer language plpgsql security definer set search_path = public, hr, pg_temp as $$
declare r record; n integer := 0; v_problem text;
begin
  for r in select l.id, l.profile_id, l.problem from hr.staff_leaving l join hr.staff_profiles p on p.id = l.profile_id and p.status = 'active'
      where l.ended_at is null and l.done_at is null and l.last_day < hr.local_date(p_now) order by l.last_day, l.id for update of l skip locked loop
    begin
      perform hr.staff_leave_now(r.id); n := n + 1;
    exception when others then
      v_problem := left(sqlerrm, 500);
      if v_problem is distinct from r.problem then update hr.staff_leaving set problem = v_problem where id = r.id; perform hr.audit_log(r.profile_id, 'last_day_blocked', jsonb_build_object('reason', v_problem)); end if;
    end;
  end loop;
  -- a department chosen in attendance for a later day reaches the employment record on that day
  perform hr.department_follow(q.profile_id) from (select distinct a.profile_id from hr.att_people a where a.starts_on = hr.local_date(p_now)) q;
  return n;
end $$;
create function public.staff_last_day_tick() returns integer language sql security definer set search_path = hr, pg_temp as $$ select hr.staff_last_day_due() $$;

insert into public.system_tick_tasks(task, kind, enabled) values ('staff-last-day', 'tick', true);
select pg_temp.job_patch('public.system_tick()', array[[
  '        when ''regulatory-watch'' then', '        when ''staff-last-day'' then public.staff_last_day_tick()::text -- rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): no configurable value
        when ''regulatory-watch'' then']]);

-- ---------------------------------------------------------------- no leave and no hours after the last day
create function hr.after_last_day() returns trigger language plpgsql security definer set search_path = hr, pg_temp as $$
declare v_last date := hr.last_day(new.profile_id); v_day date;
begin
  if v_last is null then return new; end if;
  -- rule-policy: system hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): nothing is added after the last working day; a shift that began on it can still be finished
  if tg_table_name = 'leave_requests' then
    if new.status not in ('pending', 'approved') or (tg_op = 'UPDATE' and new.end_date <= old.end_date and (new.status = old.status or new.status <> 'approved')) then return new; end if;
    v_day := new.end_date;
  elsif tg_table_name = 'optional_holiday_requests' then
    if new.status not in ('pending', 'approved') or (tg_op = 'UPDATE' and new.status = old.status) then return new; end if;
    select h.holiday_date into v_day from hr.public_holidays h where h.id = new.holiday_id;
  else
    if new.kind <> 'punch_in' then return new; end if;
    v_day := hr.local_date(new.at);
  end if;
  if v_day > v_last then raise exception 'The last working day is %. No % after it.', to_char(v_last, 'FMDD Mon YYYY'), case when tg_table_name = 'time_events' then 'hours are added' else 'leave can be taken' end using errcode = '22023'; end if;
  return new;
end $$;
create trigger after_last_day before insert or update of start_date, end_date, status on hr.leave_requests for each row execute function hr.after_last_day();
create trigger after_last_day before insert or update of status on hr.optional_holiday_requests for each row execute function hr.after_last_day();
create trigger after_last_day before insert on hr.time_events for each row execute function hr.after_last_day();

select pg_temp.job_patch('hr.period_expected_days(uuid,uuid)', array[[
  'coalesce(e.joining_date, p.start_date)), p.end_date, interval', 'coalesce(e.joining_date, p.start_date)), least(p.end_date, coalesce(hr.last_day(p_profile), p.end_date)), interval']]);
select pg_temp.job_patch('hr.period_holidays(uuid,uuid)', array[
  [E'e.joining_date <= h.holiday_date))\n union all', E'e.joining_date <= h.holiday_date)) and h.holiday_date <= coalesce(hr.last_day(p_profile), h.holiday_date)\n union all'],
  [E'e.joining_date <= h.holiday_date))\n order by', E'e.joining_date <= h.holiday_date)) and h.holiday_date <= coalesce(hr.last_day(p_profile), h.holiday_date)\n order by']]);
select pg_temp.job_patch('hr.accrue_period(uuid,uuid)', array[[
  'and e.joining_date > p.start_date)', 'and e.joining_date > p.start_date) or hr.last_day(p_profile) < p.end_date']]);

-- ---------------------------------------------------------------- pay periods: up to the last day
create or replace function hr.period_employees(p_period uuid) returns setof uuid language sql stable security definer set search_path = hr, pg_temp as $$
 -- somebody with a last working day is in the periods up to that day, also after they became inactive, so their last hours can be approved
 select ep.profile_id from hr.employee_pay ep join hr.pay_periods p on p.schedule_id = ep.pay_schedule_id join hr.staff_profiles sp on sp.id = ep.profile_id
  left join hr.staff_leaving l on l.profile_id = sp.id and l.ended_at is null
 where p.id = p_period and case when l.id is null then sp.status = 'active' else sp.status in ('active', 'inactive') and l.last_day >= p.start_date end;
$$;
create or replace function hr.xero_period_people(p_period uuid) returns setof uuid language sql stable security definer set search_path = hr, pg_temp as $$
  select e.id from hr.period_employees(p_period) e(id) where e.id in (select hr.xero_people())
    or (hr.last_day(e.id) is not null and not exists (select 1 from hr.employment m where m.profile_id = e.id and m.employment_type = 'contract') and not exists (select 1 from hr.employee_payroll q where q.profile_id = e.id and not q.in_xero)) $$;
select pg_temp.job_patch('hr.xero_hours_json(uuid,uuid)', array[
  ['sp.id in (select hr.xero_people()) in_xero', 'sp.id in (select hr.xero_period_people(p.id)) in_xero, case when hr.last_day(sp.id) between p.start_date and p.end_date then hr.last_day(sp.id) end last_day'],
  ['    -- where it is put right:', '    -- rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): somebody who left stops nothing in the period of their last day, payroll does the final pay in Xero
    if v_state = ''blocked'' and r.last_day is not null then v_state := ''none''; end if;
    -- where it is put right:'],
  ['''hoursState'', st->>''state'',', '''lastDay'', r.last_day, ''hoursState'', st->>''state'',']]);

-- ---------------------------------------------------------------- the lists
select pg_temp.job_patch('hr.emp_json(hr.staff_profiles)', array[[
  '''hasLogin'', p.auth_user_id is not null,', '''hasLogin'', p.auth_user_id is not null, ''leaving'', hr.leaving_json(p.id),']]);
select pg_temp.job_patch('public.hr_admin_staff_list(text,text,integer,integer,text[])', array[[
  '''employmentType'', e.employment_type,', '''employmentType'', e.employment_type, ''leaving'', hr.leaving_json(p.id),']]);
select pg_temp.job_patch('public.people_list()', array[[
  '''staffStage'', r.staff_stage,', '''staffStage'', r.staff_stage, ''leaving'', hr.leaving_json(r.staff_id),']]);

revoke all on function hr.tidy_name(text), hr.name_key(text), hr.department_follow(uuid), hr.att_people_follow(), hr.att_department_name(), hr.department_resolve(uuid, text, text), hr.department_set(uuid, uuid), hr.job_title_clean(text, uuid), hr.last_day(uuid),
  hr.leaving_json(uuid), hr.staff_leaving_follow(), hr.staff_leave_now(uuid), hr.staff_last_day_due(timestamptz), hr.after_last_day(), public.staff_last_day_tick() from public, anon, authenticated, service_role;
revoke all on function public.hr_admin_department_add(text, uuid), public.hr_admin_job_choices(), public.hr_admin_staff_deactivate(uuid, text, boolean, date), public.hr_admin_staff_keep_active(uuid), public.hr_admin_staff_leaving_preview(uuid, date) from public, anon, service_role;
grant execute on function public.hr_admin_department_add(text, uuid), public.hr_admin_job_choices(), public.hr_admin_staff_deactivate(uuid, text, boolean, date), public.hr_admin_staff_keep_active(uuid), public.hr_admin_staff_leaving_preview(uuid, date) to authenticated;
