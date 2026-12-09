-- COURSE-TRAINERS-ONLY (owner 2026-12-09: "when a trainer is getting active we must select his courses and attach that trainer as an
-- available resource in that course, and don't allow any other trainer for that course, CoE or VoE or catch-up"; owner's choices: link the
-- trainers already on upcoming classes; block saving an active trainer without courses).
--   A. Every trainer already on an upcoming class, an active batch, a weekly timetable or a unit run is linked (confirmed) to that course.
--   B. public.course_trainer_ok / course_trainer_guard_x: only a confirmed course trainer may be put on the course's classes, batches,
--      weekly timetables and unit runs (class_sessions, intake_batches.default_trainer_id, intake_class_times, batch_week_times,
--      intake_batch_units); the database refuses anyone else (23514) whatever screen or function writes it. An aXcelerate import links
--      the trainer it brings instead (the class really ran with them).
--   C. Automatic assignment (batch_soft_sync, course_trainer_candidates_x) and the pickers (batch_resources_options,
--      placement_resource_options) offer confirmed course trainers only.
--   D. A Trainer needs at least one linked course to be activated (hr_admin_staff_activate_account with role Trainer), reactivated
--      (hr_admin_staff_activate) or saved by an Admin (hr_admin_emp_save; p_person.courseIds saves the courses in the same save).
-- rule-policy: technical course-trainers-only 2026-12-09 owner (COURSE-TRAINERS-ONLY): only a course's confirmed trainers teach it; no configurable value.
-- Rollback: drop the triggers / functions of section B, re-run hr_admin_staff_activate_account / hr_admin_staff_activate and batch_soft_sync, course_trainer_candidates_x, batch_resources_options,
-- placement_resource_options and hr_admin_emp_save from their previous migrations (the links of section A stay; remove them on the course page).
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create function pg_temp.ct_patch(p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare n integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if n <> 1 then raise exception 'COURSE-TRAINERS-ONLY anchor found % times: %', n, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

-- ---------------------------------------------------------------- A. Link the trainers already in use
with used as (
 select coalesce(b.course_id, bi.course_id, ci.course_id) course_id, c.trainer_id staff_id
   from public.class_sessions c
   left join public.intake_batches b on b.id = c.batch_id
   left join public.course_intakes bi on bi.id = b.intake_id
   left join public.course_intakes ci on ci.id = c.intake_id
  where c.trainer_id is not null and c.session_date >= current_date and c.status <> 'cancelled'
 union select coalesce(b.course_id, bi.course_id), b.default_trainer_id
   from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id
  where b.default_trainer_id is not null and b.archived_at is null
 union select coalesce(b.course_id, bi.course_id, ci.course_id), t.trainer_id
   from public.intake_class_times t
   left join public.intake_batches b on b.id = t.batch_id
   left join public.course_intakes bi on bi.id = b.intake_id
   left join public.course_intakes ci on ci.id = t.intake_id
  where t.trainer_id is not null
 union select coalesce(b.course_id, bi.course_id), w.trainer_id
   from public.batch_week_times w join public.intake_batches b on b.id = w.batch_id left join public.course_intakes bi on bi.id = b.intake_id
  where w.trainer_id is not null
 union select coalesce(b.course_id, bi.course_id), u.trainer_id
   from public.intake_batch_units u join public.intake_batches b on b.id = u.batch_id left join public.course_intakes bi on bi.id = b.intake_id
  where u.trainer_id is not null and u.end_date >= current_date
)
insert into public.course_trainers(course_id, staff_id, status, source)
select distinct u.course_id, u.staff_id, 'confirmed', 'manual' from used u
 where u.course_id is not null and exists (select 1 from public.cms_courses c where c.id = u.course_id)
   and exists (select 1 from hr.staff_profiles p where p.id = u.staff_id)
on conflict (course_id, staff_id) do update set status = 'confirmed', updated_at = now() where course_trainers.status <> 'confirmed';

-- ---------------------------------------------------------------- B. Only the course's trainers
create or replace function public.course_trainer_ok(p_course text, p_staff uuid)
 returns boolean language sql stable security definer set search_path to 'public' as $f$
 select p_staff is null or p_course is null
  or exists (select 1 from public.course_trainers t where t.course_id = p_course and t.staff_id = p_staff and t.status = 'confirmed');
$f$;
comment on function public.course_trainer_ok(text, uuid) is 'COURSE-TRAINERS-ONLY: true when the staff member is a confirmed trainer of the course (or either is unknown).';

create or replace function public.course_trainer_guard_x(p_course text, p_staff uuid)
 returns void language plpgsql security definer set search_path to 'public', 'hr' as $f$
declare v_name text; v_code text;
begin
 if public.course_trainer_ok(p_course, p_staff) then return; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) or not exists (select 1 from hr.staff_profiles where id = p_staff) then return; end if;
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then
  -- The imported class ran with this trainer: link them to the course.
  insert into public.course_trainers(course_id, staff_id, status, source) values (p_course, p_staff, 'confirmed', 'axcelerate')
  on conflict (course_id, staff_id) do update set status = 'confirmed', updated_at = now();
  return;
 end if;
 select btrim(concat_ws(' ', first_name, last_name)) into v_name from hr.staff_profiles where id = p_staff;
 select coalesce(nullif(btrim(code), ''), nullif(btrim(name), ''), id) into v_code from public.cms_courses where id = p_course;
 raise exception '% is not a trainer of %. Add the course to the trainer (Staff › their profile › Courses) or the trainer to the course (Courses › Trainers) first.',
   coalesce(nullif(v_name, ''), 'This trainer'), coalesce(v_code, 'this course') using errcode = '23514';
end $f$;
revoke all on function public.course_trainer_guard_x(text, uuid) from public, anon, authenticated;
revoke all on function public.course_trainer_ok(text, uuid) from public, anon;
grant execute on function public.course_trainer_ok(text, uuid) to authenticated;

create or replace function public.class_sessions_course_trainer_only()
 returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
 if new.trainer_id is not null and (tg_op = 'INSERT' or new.trainer_id is distinct from old.trainer_id) then
  perform public.course_trainer_guard_x(coalesce(
    (select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = new.batch_id),
    (select ci.course_id from public.course_intakes ci where ci.id = new.intake_id)), new.trainer_id);
 end if;
 return new;
end $f$;
-- zzz: after the BEFORE triggers that fill or strip the trainer (batch defaults, week times, soft strip).
drop trigger if exists zzz_course_trainer_only on public.class_sessions;
create trigger zzz_course_trainer_only before insert or update of trainer_id, batch_id on public.class_sessions
 for each row execute function public.class_sessions_course_trainer_only();

create or replace function public.intake_batches_course_trainer_only()
 returns trigger language plpgsql security definer set search_path to 'public' as $f$
begin
 if new.default_trainer_id is not null and (tg_op = 'INSERT' or new.default_trainer_id is distinct from old.default_trainer_id) then
  perform public.course_trainer_guard_x(coalesce(new.course_id, (select ci.course_id from public.course_intakes ci where ci.id = new.intake_id)), new.default_trainer_id);
 end if;
 return new;
end $f$;
drop trigger if exists zzz_course_trainer_only on public.intake_batches;
create trigger zzz_course_trainer_only before insert or update of default_trainer_id on public.intake_batches
 for each row execute function public.intake_batches_course_trainer_only();

create or replace function public.batch_rows_course_trainer_only()
 returns trigger language plpgsql security definer set search_path to 'public' as $f$
declare v_batch uuid; v_intake uuid;
begin
 if new.trainer_id is null or (tg_op = 'UPDATE' and new.trainer_id is not distinct from old.trainer_id) then return new; end if;
 v_batch := (to_jsonb(new)->>'batch_id')::uuid;
 v_intake := (to_jsonb(new)->>'intake_id')::uuid;
 perform public.course_trainer_guard_x(coalesce(
   (select coalesce(b.course_id, bi.course_id) from public.intake_batches b left join public.course_intakes bi on bi.id = b.intake_id where b.id = v_batch),
   (select ci.course_id from public.course_intakes ci where ci.id = v_intake)), new.trainer_id);
 return new;
end $f$;
drop trigger if exists zzz_course_trainer_only on public.intake_class_times;
create trigger zzz_course_trainer_only before insert or update of trainer_id on public.intake_class_times
 for each row execute function public.batch_rows_course_trainer_only();
drop trigger if exists zzz_course_trainer_only on public.batch_week_times;
create trigger zzz_course_trainer_only before insert or update of trainer_id on public.batch_week_times
 for each row execute function public.batch_rows_course_trainer_only();
drop trigger if exists zzz_course_trainer_only on public.intake_batch_units;
create trigger zzz_course_trainer_only before insert or update of trainer_id on public.intake_batch_units
 for each row execute function public.batch_rows_course_trainer_only();

-- ---------------------------------------------------------------- C. Automatic assignment and pickers: confirmed course trainers only
create or replace function public.course_trainer_candidates_x(p_course text, p_date date, p_start time, p_end time, p_exclude uuid default null)
 returns jsonb language sql stable security definer set search_path to 'public', 'hr' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('staffId', c.staff_id, 'name', c.name, 'tier', c.tier, 'weekHours', c.wh, 'maxHours', c.mx)
   order by c.tier, c.wh, c.name), '[]'::jsonb)
 from (select t.staff_id, btrim(concat_ws(' ', p.first_name, p.last_name)) name,
    case when t.is_main then 1 else 2 end tier,
    public.trainer_week_hours(t.staff_id, p_date) wh,
    coalesce((select w.max_hours_week from public.trainer_workload w where w.staff_id = t.staff_id), 38) mx
   from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id
   where t.course_id = p_course and t.status = 'confirmed' and t.staff_id is distinct from p_exclude
     and public.trainer_free_x(t.staff_id, p_date, p_start, p_end)) c;
$f$;
revoke all on function public.course_trainer_candidates_x(text, date, time, time, uuid) from public, anon, authenticated;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.batch_soft_sync(uuid)'::regprocedure);
 d := pg_temp.ct_patch(d, '  -- Choose the trainer free for the most of these classes (ties: the earlier candidate).',
   '  v_trs := array(select x from unnest(coalesce(v_trs, ''{}'')) with ordinality u(x, k) where public.course_trainer_ok(v_course, x) order by k); -- COURSE-TRAINERS-ONLY
  -- Choose the trainer free for the most of these classes (ties: the earlier candidate).');
 d := pg_temp.ct_patch(d, 'if v_pref_tr is not null and public.trainer_free_x(v_pref_tr,',
   'if v_pref_tr is not null and public.course_trainer_ok(v_course, v_pref_tr) and public.trainer_free_x(v_pref_tr,');
 execute d;

 d := pg_get_functiondef('public.batch_resources_options(uuid,text,date,uuid)'::regprocedure);
 d := pg_temp.ct_patch(d, 'ct.course_id = v_course and ct.status <> ''removed''),', 'ct.course_id = v_course and ct.status = ''confirmed''),');
 d := pg_temp.ct_patch(d, 'on ct.staff_id = p.id and ct.course_id = v_course and ct.status <> ''removed''', 'on ct.staff_id = p.id and ct.course_id = v_course and ct.status = ''confirmed''');
 d := pg_temp.ct_patch(d, 'where p.status = ''active'' and (ct.staff_id is not null or exists (select 1 from brs_t t where t.trainer_id = p.id)
             or exists (select 1 from public.class_sessions x join public.intake_batches b2 on b2.id = x.batch_id where b2.course_id = v_course and x.trainer_id = p.id)))',
   'where p.status = ''active'' and ct.staff_id is not null)');
 execute d;

 d := pg_get_functiondef('public.placement_resource_options(text,jsonb,integer)'::regprocedure);
 d := pg_temp.ct_patch(d, 'on ct.staff_id = p.id and ct.course_id = p_course and ct.status <> ''removed''', 'on ct.staff_id = p.id and ct.course_id = p_course and ct.status = ''confirmed''');
 d := pg_temp.ct_patch(d, 'where p.status = ''active'' and (ct.staff_id is not null or p.id = v_cur_tr)) z;', 'where p.status = ''active'' and ct.staff_id is not null) z;');
 d := pg_temp.ct_patch(d, 'and ((r->>''courseTrainer'')::boolean or (r->>''current'')::boolean)', 'and (r->>''courseTrainer'')::boolean');
 d := pg_temp.ct_patch(d, 'ct.course_id = p_course and ct.status <> ''removed''),', 'ct.course_id = p_course and ct.status = ''confirmed''),');
 execute d;
end $patch$;

-- ---------------------------------------------------------------- D. An active trainer has courses
create or replace function public.hr_trainer_needs_courses(p_staff uuid)
 returns boolean language sql stable security definer set search_path to 'public', 'hr' as $f$
 select exists (select 1 from hr.staff_profiles p where p.id = p_staff and p.status = 'active')
  and exists (select 1 from hr.staff_roles r where r.profile_id = p_staff and r.role = 'trainer' and r.revoked_at is null)
  and not exists (select 1 from public.course_trainers t where t.staff_id = p_staff and t.status = 'confirmed');
$f$;
revoke all on function public.hr_trainer_needs_courses(uuid) from public, anon;
grant execute on function public.hr_trainer_needs_courses(uuid) to authenticated;

-- Activation (Activate account, Reactivate): a Trainer needs at least one course linked before.
do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.hr_admin_staff_activate_account(uuid,text,date,uuid,boolean)'::regprocedure);
 d := pg_temp.ct_patch(d, ' if p_role = ''admin'' and p_confirm_admin is not true then',
   ' if p_role = ''trainer'' and not exists (select 1 from public.course_trainers t where t.staff_id = p_id and t.status = ''confirmed'') then -- COURSE-TRAINERS-ONLY
  raise exception ''Pick the courses this trainer teaches before activating them. A trainer teaches only the courses they are linked to.'' using errcode = ''23514'';
 end if;
 if p_role = ''admin'' and p_confirm_admin is not true then');
 execute d;
 d := pg_get_functiondef('public.hr_admin_staff_activate(uuid,text)'::regprocedure);
 d := pg_temp.ct_patch(d, ' select role into v_role from hr.staff_roles where profile_id = p.id and revoked_at is null;',
   ' select role into v_role from hr.staff_roles where profile_id = p.id and revoked_at is null;
 if v_role = ''trainer'' and not exists (select 1 from public.course_trainers t where t.staff_id = p.id and t.status = ''confirmed'') then -- COURSE-TRAINERS-ONLY
  raise exception ''Pick the courses this trainer teaches before reactivating them (their profile › Courses).'' using errcode = ''23514'';
 end if;');
 execute d;
end $patch$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.hr_admin_emp_save(uuid,jsonb)'::regprocedure);
 d := pg_temp.ct_patch(d, ' insert into hr.employment(profile_id) values (p.id) on conflict (profile_id) do nothing;',
   ' -- COURSE-TRAINERS-ONLY (owner 2026-12-09): the courses the trainer teaches are saved with the profile; an active trainer needs at least one.
 if jsonb_typeof(p_person->''courseIds'') = ''array'' then
  perform public.staff_courses_set(p.id, array(select jsonb_array_elements_text(p_person->''courseIds'')), case when p_id is null then ''onboarding'' else ''manual'' end);
 end if;
 if public.hr_trainer_needs_courses(p.id) then
  raise exception ''Pick the courses this trainer teaches before saving (Courses). A trainer teaches only the courses they are linked to.'' using errcode = ''23514'';
 end if;

 insert into hr.employment(profile_id) values (p.id) on conflict (profile_id) do nothing;');
 execute d;
end $patch$;
