-- CONTINUOUS-ENROLMENT 6.2a (owner 2026-11-29: option A "bridge intake", nothing removed). Enrolments still need an intake (95 functions join
-- on it) until stage 6.3 moves each area off it; until then every course has one ongoing "bridge" intake per study load and nobody has to
-- pick one:
--   * course_bridge_intake(course, load): the course's ongoing intake of that study load (VoE / CoE); made when there is none (ongoing,
--     auto-created, open, the name (with "(CoE)" / "(VoE)", names are unique per course), campus and classroom of the course's other ongoing intake, starting on the master timetable's first day).
--   * trigger a00_enrolment_bridge: an enrolment saved without an intake gets the bridge of its course (CoE for a CoE enrolment of a
--     course on the CRICOS register that has a CoE master timetable, otherwise VoE).
--   * Existing data: a CRICOS course with a CoE master timetable and no CoE intake gets its CoE bridge, so CoE start dates are offered on
--     the application (course_join_options, 6.1). Today that is MSF30422.
begin;

create or replace function public.course_bridge_intake(p_course text, p_load text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; s public.course_intakes; v_start date; v_was text := coalesce(current_setting('rto.auto_place', true), '');
begin
  -- rule-policy: technical continuous-enrolment-6-2 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.2a): one ongoing bridge intake per course and study load; fixed, no configurable value.
  if p_load not in ('coe', 'voe') then raise exception 'Study load must be coe or voe' using errcode = '22023'; end if;
  if not exists (select 1 from public.cms_courses where id = p_course) then raise exception 'Course not found' using errcode = 'P0002'; end if;
  select i.id into v from public.course_intakes i
   where i.course_id = p_course and i.study_load = p_load and i.ongoing and i.is_active and i.archived_at is null and coalesce(i.status, 'open') = 'open'
   order by i.created_at, i.id limit 1;
  if v is not null then return v; end if;
  select * into s from public.course_intakes i where i.course_id = p_course and i.ongoing and i.archived_at is null order by i.created_at, i.id limit 1;
  v_start := case p_load when 'coe' then (select min(c.start_date) from public.course_coe_units c where c.course_id = p_course)
                         else (select min(x.start_date) from public.course_voe_units x where x.course_id = p_course) end;
  perform set_config('rto.auto_place', 'on', true);
  insert into public.course_intakes (course_id, start_date, name, label, campus, classroom_id, capacity, study_load, ongoing, auto_created, status, is_active)
  values (p_course, coalesce(v_start, s.start_date, public.course_intake_today()),
          coalesce(s.name, (select c.code from public.cms_courses c where c.id = p_course)) || case p_load when 'coe' then ' (CoE)' else ' (VoE)' end,
          coalesce(nullif(btrim(s.label), ''), s.name, (select c.code from public.cms_courses c where c.id = p_course)) || case p_load when 'coe' then ' (CoE)' else ' (VoE)' end, s.campus, s.classroom_id, s.capacity, p_load, true, true, 'open', true)
  returning id into v;
  perform set_config('rto.auto_place', v_was, true);
  return v;
end $$;
revoke all on function public.course_bridge_intake(text, text) from public, anon, authenticated;

create or replace function public.intake_enrolments_bridge()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.intake_id is null and new.course_id is not null then
    new.intake_id := public.course_bridge_intake(new.course_id,
      case when new.enrolment_type = 'CoE'
            and exists (select 1 from public.cms_courses c where c.id = new.course_id
                          and coalesce(nullif(btrim(c.cricos), ''), nullif(btrim(c.cricos_course_code), '')) is not null)
            and exists (select 1 from public.course_coe_units u where u.course_id = new.course_id)
           then 'coe' else 'voe' end);
  end if;
  return new;
end $$;
revoke all on function public.intake_enrolments_bridge() from public, anon, authenticated;
drop trigger if exists a00_enrolment_bridge on public.intake_enrolments;
create trigger a00_enrolment_bridge before insert on public.intake_enrolments for each row execute function public.intake_enrolments_bridge();

-- Existing data: the CoE bridge of each CRICOS course with a CoE master timetable.
do $$
declare r record;
begin
  for r in select c.id from public.cms_courses c
            where coalesce(nullif(btrim(c.cricos), ''), nullif(btrim(c.cricos_course_code), '')) is not null
              and exists (select 1 from public.course_coe_units u where u.course_id = c.id) loop
    perform public.course_bridge_intake(r.id, 'coe');
  end loop;
end $$;

commit;
