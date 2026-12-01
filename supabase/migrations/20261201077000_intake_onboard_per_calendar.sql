-- INTAKE-ONBOARD-PER-CALENDAR (owner, 2026-12-01: the setup wizard's finish showed "canceling statement due to statement timeout": the intakes
-- were not created). Creating both intakes in one request (CoE 4.8 s on CPC30326, VoE more, with their classes 18 months ahead) runs past the
-- 8-second limit of a signed-in request. intake_onboard now takes the calendar to create (CoE or VoE; both when none is given), so the wizard
-- creates them one request each. Nothing else changes.

do $p$
declare d text;
  a1 text := 'FUNCTION public.intake_onboard(p_course text)';
  a2 text := $a$ foreach cal in array array['coe', 'voe'] loop$a$;
begin
 d := pg_get_functiondef('public.intake_onboard(text)'::regprocedure);
 if (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 then raise exception 'intake_onboard: signature anchor not found once'; end if;
 if (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 then raise exception 'intake_onboard: loop anchor not found once'; end if;
 d := replace(d, a1, 'FUNCTION public.intake_onboard(p_course text, p_calendar text DEFAULT NULL::text)');
 d := replace(d, a2, $b$ foreach cal in array case when lower(coalesce(p_calendar, '')) in ('coe', 'voe') then array[lower(p_calendar)] else array['coe', 'voe'] end loop$b$);
 drop function public.intake_onboard(text);
 execute d;
end $p$;
revoke all on function public.intake_onboard(text, text) from public, anon;
grant execute on function public.intake_onboard(text, text) to authenticated;

-- GO-LIVE-ONCE: course_go_live_after_classes (a statement trigger on class_sessions) checked course_setup_complete after every insert of
-- classes; creating an intake inserts classes unit by unit, so the check (which reads every unit's prerequisites) ran hundreds of times and
-- the request timed out. While intake_onboard and a PreReq calendar save make classes (setting lms.bulk_classes), the trigger skips; the
-- check runs once at their end (course_go_live_check). Classes made any other way are checked as before.
create or replace function public.course_go_live_check(p_course text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
 begin
  update public.cms_courses c set status = 'Published', is_active = true
   where c.id = p_course and (c.status is distinct from 'Published' or not c.is_active)
     and public.course_setup_complete(c.id) and public.rule_bool('lms.course_auto_go_live', true);
 exception when check_violation then
  null; -- the course stays as it is (its publish check lists what is missing on the course page)
 end;
 return exists (select 1 from public.cms_courses where id = p_course and is_active);
end $$;
revoke all on function public.course_go_live_check(text) from public, anon, authenticated;

do $p$
declare d text;
  a text := E'begin\n  begin\n    update public.cms_courses c set status = ''Published'', is_active = true';
begin
 d := pg_get_functiondef('public.course_go_live_after_classes()'::regprocedure);
 if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'course_go_live_after_classes: anchor not found once'; end if;
 d := replace(d, a, E'begin\n  if coalesce(current_setting(''lms.bulk_classes'', true), '''') = ''on'' then return null; end if; -- GO-LIVE-ONCE\n  begin\n    update public.cms_courses c set status = ''Published'', is_active = true');
 execute d;
end $p$;

do $p$
declare d text;
  a1 text := $a$ if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can create intakes.' using errcode = '42501'; end if;$a$;
  a2 text := $a$ return jsonb_build_object('created', v_out, 'skipped', v_skip);$a$;
begin
 d := pg_get_functiondef('public.intake_onboard(text, text)'::regprocedure);
 if (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 then raise exception 'intake_onboard: start anchor not found once'; end if;
 if (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 then raise exception 'intake_onboard: end anchor not found once'; end if;
 d := replace(d, a1, a1 || E'\n perform set_config(''lms.bulk_classes'', ''on'', true); -- GO-LIVE-ONCE');
 d := replace(d, a2, E' perform set_config(''lms.bulk_classes'', ''off'', true);\n perform public.course_go_live_check(p_course);\n' || a2);
 execute d;
end $p$;

do $p$
declare d text;
  a text := $a$ if v_pb is not null then v_fill := public.prereq_batch_fill(v_pb, null); end if;$a$;
begin
 d := pg_get_functiondef('public.prereq_calendar(text, jsonb)'::regprocedure);
 if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'prereq_calendar: fill anchor not found once'; end if;
 d := replace(d, a, $b$ perform set_config('lms.bulk_classes', 'on', true); -- GO-LIVE-ONCE
 if v_pb is not null then v_fill := public.prereq_batch_fill(v_pb, null); end if;
 perform set_config('lms.bulk_classes', 'off', true);
 perform public.course_go_live_check(v_course);$b$);
 execute d;
end $p$;
