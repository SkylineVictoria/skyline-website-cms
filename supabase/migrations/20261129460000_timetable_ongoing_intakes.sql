-- CONTINUOUS-ENROLMENT 6.4 (owner 2026-11-29, "finish all remaining"): Create timetable offers VoE and CoE for every course that has that
-- master timetable, not only once a student of that study load has enrolled. course_timetable_intakes() makes the missing ongoing intake
-- (course_bridge_intake: same lookup and lock as enrolment and the aXcelerate import) for each course and study load with master units.
-- RTO Managers and Admins only; for other staff it changes nothing. Microsoft 365 groups are still made only with an active member (420000).
begin;

create or replace function public.course_timetable_intakes()
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare r record; n integer := 0;
begin
  if not public.cms_is_staff() then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  if not (public.cms_is_rto_manager() or public.cms_is_admin()) then return 0; end if;
  -- rule-policy: technical continuous-enrolment-6-4 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.4): a study load is offered when the course has its master timetable; fixed, no configurable value.
  for r in
    select c.id as course_id, l.load from public.cms_courses c
    cross join (values ('voe'), ('coe')) l(load)
    where nullif(btrim(c.name), '') is not null
      and case l.load when 'voe' then exists (select 1 from public.course_voe_units v where v.course_id = c.id)
                      else exists (select 1 from public.course_coe_units m where m.course_id = c.id) end
      and not exists (select 1 from public.course_intakes i where i.course_id = c.id and lower(i.study_load) = l.load and i.ongoing and i.archived_at is null)
  loop
    perform public.course_bridge_intake(r.course_id, r.load);
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke all on function public.course_timetable_intakes() from public, anon;
grant execute on function public.course_timetable_intakes() to authenticated;

-- course_bridge_intake copies the name of the course's other ongoing intake; when that one is itself a bridge ("X (VoE)") the new one
-- became "X (VoE) (CoE)". The copied name and label now drop a trailing " (VoE)" / " (CoE)" first.
do $patch$
declare d text; r record;
begin
  d := pg_get_functiondef('public.course_bridge_intake(text, text)'::regprocedure);
  for r in select * from (values
    ($a$coalesce(s.name, (select c.code$a$, $b$coalesce(regexp_replace(s.name, ' \((VoE|CoE)\)$', ''), (select c.code$b$, 1),
    ($a$coalesce(nullif(btrim(s.label), ''), s.name, (select c.code$a$,
     $b$coalesce(nullif(regexp_replace(btrim(s.label), ' \((VoE|CoE)\)$', ''), ''), regexp_replace(s.name, ' \((VoE|CoE)\)$', ''), (select c.code$b$, 1)
  ) v(a, b, n) loop
    if (length(d) - length(replace(d, r.a, ''))) / length(r.a) <> r.n then raise exception 'course_bridge_intake: anchor % not found % time(s)', left(r.a, 60), r.n; end if;
    d := replace(d, r.a, r.b);
  end loop;
  execute d;
end $patch$;

commit;
