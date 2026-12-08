-- COURSE-TRAINERS (Dec 2026, step 1 of resource links): a course has many trainers and a trainer teaches many courses (the whole course).
-- Filled from aXcelerate + Skyline class history (status 'suggested'); Admin / RTO Manager confirm or remove; onboarding asks which
-- courses a new trainer teaches (confirmed). The history refresh never changes a confirmed or removed status.

create table if not exists public.course_trainers (
  course_id      text not null references public.cms_courses(id) on delete cascade,
  staff_id       uuid not null references hr.staff_profiles(id) on delete cascade,
  status         text not null default 'suggested' check (status in ('suggested', 'confirmed', 'removed')),
  is_main        boolean not null default false,
  classes_taught integer not null default 0,
  last_taught    date,
  source         text not null check (source in ('axcelerate', 'skyline', 'manual', 'onboarding')),
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  primary key (course_id, staff_id)
);
comment on table public.course_trainers is 'COURSE-TRAINERS: trainers who teach a course (whole course). suggested = from class history, confirmed / removed = by an Admin or RTO Manager (never changed by the history refresh).';
create unique index if not exists course_trainers_one_main on public.course_trainers(course_id) where is_main;
create index if not exists course_trainers_staff on public.course_trainers(staff_id);
alter table public.course_trainers enable row level security;
drop policy if exists course_trainers_read on public.course_trainers;
create policy course_trainers_read on public.course_trainers for select to authenticated
  using (coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false));

create or replace function public.course_trainers_can()
 returns boolean language sql stable security definer set search_path to 'public' as $f$
 select coalesce(public.cms_is_admin(), false) or coalesce(public.cms_is_rto_manager(), false);
$f$;

-- History: every class's trainer(s) per course (aXcelerate imports + Skyline), plus trainers attached to batches.
create or replace function public.course_trainers_refresh(p_course text default null)
 returns integer language plpgsql security definer set search_path to 'public', 'hr' as $f$
declare v_n integer;
begin
 with s as (
  select coalesce(b.course_id, ci.course_id) course_id, c.id, c.session_date, c.trainer_id, c.batch_id, c.unit_id
  from public.class_sessions c
  left join public.intake_batches b on b.id = c.batch_id
  left join public.course_intakes ci on ci.id = c.intake_id
  where c.status <> 'cancelled' and not c.soft and (p_course is null or coalesce(b.course_id, ci.course_id) = p_course)
 ), h as (
  select s.course_id, t.staff_id, count(*)::int n, max(s.session_date) filter (where s.session_date <= current_date) last_taught,
   bool_or(exists (select 1 from public.axcelerate_links l where l.entity = 'class_day' and l.target_id = s.id::text)) ax
  from s cross join lateral unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(staff_id)
  where s.course_id is not null and t.staff_id is not null
  group by 1, 2
 ), bt as (
  select distinct coalesce(b.course_id, ci.course_id) course_id, x.staff_id
  from (select t.staff_id, t.batch_id, t.intake_id from public.intake_trainers t
        union select b.default_trainer_id, b.id, b.intake_id from public.intake_batches b where b.default_trainer_id is not null and b.archived_at is null) x
  left join public.intake_batches b on b.id = x.batch_id
  left join public.course_intakes ci on ci.id = coalesce(b.intake_id, x.intake_id)
  where x.staff_id is not null and coalesce(b.course_id, ci.course_id) is not null and (p_course is null or coalesce(b.course_id, ci.course_id) = p_course)
 ), allp as (
  select coalesce(h.course_id, bt.course_id) course_id, coalesce(h.staff_id, bt.staff_id) staff_id, coalesce(h.n, 0) n, h.last_taught, coalesce(h.ax, false) ax
  from h full join bt on bt.course_id = h.course_id and bt.staff_id = h.staff_id
 )
 insert into public.course_trainers(course_id, staff_id, status, classes_taught, last_taught, source)
 select a.course_id, a.staff_id, 'suggested', a.n, a.last_taught, case when a.ax then 'axcelerate' else 'skyline' end
 from allp a
 where exists (select 1 from public.cms_courses c where c.id = a.course_id) and exists (select 1 from hr.staff_profiles p where p.id = a.staff_id)
 on conflict (course_id, staff_id) do update set classes_taught = excluded.classes_taught, last_taught = excluded.last_taught
  where (course_trainers.classes_taught, course_trainers.last_taught) is distinct from (excluded.classes_taught, excluded.last_taught);
 get diagnostics v_n = row_count;
 return v_n;
end $f$;
revoke all on function public.course_trainers_refresh(text) from public, anon, authenticated;

-- New trainer on a class (aXcelerate import or by hand): add the pair as suggested at once.
create or replace function public.course_trainers_from_classes()
 returns trigger language plpgsql security definer set search_path to 'public', 'hr' as $f$
begin
 insert into public.course_trainers(course_id, staff_id, status, source)
 select distinct coalesce(b.course_id, ci.course_id), t.staff_id, 'suggested', 'skyline'
 from new_rows n
 left join public.intake_batches b on b.id = n.batch_id
 left join public.course_intakes ci on ci.id = n.intake_id
 cross join lateral unnest(public.session_trainer_ids_b(n.trainer_id, n.batch_id, n.unit_id)) t(staff_id)
 where n.status <> 'cancelled' and coalesce(b.course_id, ci.course_id) is not null and t.staff_id is not null
   and exists (select 1 from public.cms_courses c where c.id = coalesce(b.course_id, ci.course_id))
   and exists (select 1 from hr.staff_profiles p where p.id = t.staff_id)
 on conflict (course_id, staff_id) do nothing;
 return null;
end $f$;
drop trigger if exists zz_course_trainers_ins on public.class_sessions;
create trigger zz_course_trainers_ins after insert on public.class_sessions referencing new table as new_rows
 for each statement execute function public.course_trainers_from_classes();
drop trigger if exists zz_course_trainers_upd on public.class_sessions;
create trigger zz_course_trainers_upd after update on public.class_sessions referencing new table as new_rows
 for each statement execute function public.course_trainers_from_classes();

-- Course side: list + set.
create or replace function public.course_trainers_list(p_course text)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return jsonb_build_object('courseId', p_course,
  'trainers', coalesce((select jsonb_agg(jsonb_build_object('staffId', t.staff_id,
     'name', btrim(concat_ws(' ', p.first_name, p.last_name)), 'email', p.email, 'staffStatus', p.status,
     'status', t.status, 'isMain', t.is_main, 'classesTaught', t.classes_taught, 'lastTaught', t.last_taught, 'source', t.source)
    order by (t.status = 'removed'), t.is_main desc, (t.status = 'confirmed') desc, t.classes_taught desc, p.first_name)
   from public.course_trainers t join hr.staff_profiles p on p.id = t.staff_id where t.course_id = p_course), '[]'::jsonb));
end $f$;

-- p_status: confirmed | removed (null keeps it); p_main: true / false (null keeps it). A trainer not listed yet is added (source manual).
create or replace function public.course_trainers_set(p_course text, p_staff uuid, p_status text default 'confirmed', p_main boolean default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if p_status is not null and p_status not in ('confirmed', 'removed') then raise exception 'Confirm or remove the trainer.' using errcode = '22023'; end if;
 if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found.' using errcode = 'P0002'; end if;
 if not exists (select 1 from hr.staff_profiles where id = p_staff) then raise exception 'Trainer not found.' using errcode = 'P0002'; end if;
 if p_main then update public.course_trainers set is_main = false where course_id = p_course and staff_id <> p_staff and is_main; end if;
 insert into public.course_trainers(course_id, staff_id, status, is_main, source, updated_by)
 values (p_course, p_staff, coalesce(p_status, 'confirmed'), coalesce(p_main, false) and coalesce(p_status, 'confirmed') <> 'removed', 'manual', auth.uid())
 on conflict (course_id, staff_id) do update set
  status = coalesce(p_status, course_trainers.status),
  is_main = case when coalesce(p_status, course_trainers.status) = 'removed' then false else coalesce(p_main, course_trainers.is_main) end,
  updated_at = now(), updated_by = auth.uid();
 perform public.lms_audit('course_trainer_set', 'course', p_course, null, null, jsonb_build_object('staff', p_staff, 'status', p_status, 'main', p_main));
 return public.course_trainers_list(p_course);
end $f$;

-- Courses waiting for review (suggested trainers).
create or replace function public.course_trainers_review()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.title,
    'confirmed', count(*) filter (where t.status = 'confirmed'), 'suggested', count(*) filter (where t.status = 'suggested'))
   order by count(*) filter (where t.status = 'suggested') desc, c.code)
  from public.cms_courses c left join public.course_trainers t on t.course_id = c.id group by c.id, c.code, c.title), '[]'::jsonb);
end $f$;

-- Trainer side: list + set (onboarding and staff profile).
create or replace function public.staff_courses_get(p_staff uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.title,
    'status', t.status, 'isMain', t.is_main, 'classesTaught', t.classes_taught, 'lastTaught', t.last_taught, 'source', t.source)
   order by (t.status = 'removed'), (t.status = 'confirmed') desc, t.classes_taught desc, c.code)
  from public.course_trainers t join public.cms_courses c on c.id = t.course_id where t.staff_id = p_staff), '[]'::jsonb);
end $f$;

-- The courses the trainer teaches: listed ones -> confirmed, others he was linked to -> removed.
create or replace function public.staff_courses_set(p_staff uuid, p_courses text[], p_source text default 'manual')
 returns jsonb language plpgsql security definer set search_path to 'public', 'hr' as $f$
declare v_bad text;
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 if not exists (select 1 from hr.staff_profiles where id = p_staff) then raise exception 'Trainer not found.' using errcode = 'P0002'; end if;
 select string_agg(x, ', ') into v_bad from unnest(coalesce(p_courses, '{}')) x where not exists (select 1 from public.cms_courses c where c.id = x);
 if v_bad is not null then raise exception 'Unknown course(s): %', v_bad using errcode = '22023'; end if;
 insert into public.course_trainers(course_id, staff_id, status, source, updated_by)
 select distinct x, p_staff, 'confirmed', case when p_source = 'onboarding' then 'onboarding' else 'manual' end, auth.uid() from unnest(coalesce(p_courses, '{}')) x
 on conflict (course_id, staff_id) do update set status = 'confirmed', updated_at = now(), updated_by = auth.uid()
  where course_trainers.status <> 'confirmed';
 update public.course_trainers set status = 'removed', is_main = false, updated_at = now(), updated_by = auth.uid()
  where staff_id = p_staff and status <> 'removed' and not (course_id = any (coalesce(p_courses, '{}')));
 perform public.lms_audit('staff_courses_set', 'staff', p_staff::text, null, null, jsonb_build_object('courses', to_jsonb(coalesce(p_courses, '{}'))));
 return public.staff_courses_get(p_staff);
end $f$;

revoke all on function public.course_trainers_list(text), public.course_trainers_set(text, uuid, text, boolean), public.course_trainers_review(),
  public.staff_courses_get(uuid), public.staff_courses_set(uuid, text[], text) from public, anon;
grant execute on function public.course_trainers_list(text), public.course_trainers_set(text, uuid, text, boolean), public.course_trainers_review(),
  public.staff_courses_get(uuid), public.staff_courses_set(uuid, text[], text) to authenticated;

-- Onboarding (Employment and pay step): optional courseIds [] saves the courses the new trainer teaches.
do $do$
declare d text;
begin
 select pg_get_functiondef('public.hr_admin_onboarding_pay_save'::regproc) into d;
 if position('courseIds' in d) = 0 then
  if position(' perform public.hr_admin_staff_employment_save(p.id,' in d) = 0 then raise exception 'COURSE-TRAINERS patch: anchor not found'; end if;
  d := replace(d, ' perform public.hr_admin_staff_employment_save(p.id,',
   ' if jsonb_typeof(p_details->''courseIds'') = ''array'' then -- COURSE-TRAINERS: the courses this trainer teaches
  perform public.staff_courses_set(p.id, array(select jsonb_array_elements_text(p_details->''courseIds'')), ''onboarding'');
 end if;
 perform public.hr_admin_staff_employment_save(p.id,');
  execute d;
 end if;
end $do$;

-- Onboarding read: the courses saved so far.
do $do$
declare d text;
begin
 select pg_get_functiondef('public.hr_admin_onboarding'::regproc) into d;
 if position('''courses''' in d) = 0 then
  d := replace(d, '  ''timeline'', hr.onboarding_timeline(p.id));', '  ''timeline'', hr.onboarding_timeline(p.id),
  ''courses'', public.staff_courses_get(p.id));');
  if position('''courses''' in d) = 0 then raise exception 'COURSE-TRAINERS patch: onboarding anchor not found'; end if;
  execute d;
 end if;
end $do$;

-- Fill now, and refresh counts every night (after the aXcelerate calendar job).
select public.course_trainers_refresh(null);
select cron.schedule('course-trainers-refresh', '58 14 * * *', $c$select public.course_trainers_refresh(null)$c$);
