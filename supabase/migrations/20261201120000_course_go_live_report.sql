-- COURSE-GO-LIVE-REPORT (owner 2026-12-01: "the course onboarding wizard got finished without the course becoming active; it didn't ask for
-- the CoE PreReq and VoE PreReq batch screens"). course_go_live_check only answered true / false and swallowed the publish check's message,
-- so a course could end the wizard inactive with no reason shown (BSB80120: "AVETMISS details missing"; CPC30220 / MSF30422: no CoE batch
-- week, no cohort groups). course_go_live(course) makes the course live when its setup is complete (same rule as course_go_live_check) and
-- otherwise returns the list of what is still missing, in plain words, for the wizard's last screen.
begin;

create or replace function public.course_go_live(p_course text)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp' as $function$
declare
  c public.cms_courses; v_missing text[] := '{}'; v_cal text; v_label text; i public.course_intakes; v_prereq integer; v_saved integer;
begin
  if not public.cms_is_staff() then raise exception 'Sign in to the CMS first.' using errcode = '42501'; end if;
  select * into c from public.cms_courses where id = p_course;
  if not found then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical course-go-live-report 2026-12-01 owner (COURSE-GO-LIVE-REPORT): the same parts course_setup_complete requires, named; fixed, no configurable value.
  if not exists (select 1 from public.cms_course_units u where u.course_id = p_course and u.is_active) then
    v_missing := v_missing || 'Add the units.'::text;
  end if;
  if not exists (select 1 from public.course_coe_timetables m where m.course_id = p_course) then
    v_missing := v_missing || 'Save the Master CoE calendar.'::text;
  end if;
  if not exists (select 1 from public.course_voe_units v where v.course_id = p_course) then
    v_missing := v_missing || 'Save the Master VoE calendar.'::text;
  end if;
  select count(*) into v_prereq from public.course_prereq_units(p_course);
  if v_prereq > 0 then
    select count(*) into v_saved from public.course_prereq_calendars pc where pc.course_id = p_course;
    if v_saved < 2 then
      v_missing := v_missing || format('Save the CoE PreReq and VoE PreReq calendars (%s prerequisite unit%s).', v_prereq, case when v_prereq = 1 then '' else 's' end);
    end if;
  end if;
  foreach v_cal in array array['coe', 'voe'] loop
    v_label := case v_cal when 'coe' then 'CoE' else 'VoE' end;
    select * into i from public.course_intakes where id = public.cohort_week_intake(p_course, v_cal);
    if i.id is null or coalesce(i.status, 'open') in ('closed', 'draft') or coalesce(i.wizard_pending, false) then
      v_missing := v_missing || format('Save the %s batch week (its days, times, rooms and trainers).', v_label);
    elsif not exists (select 1 from public.intake_class_times t where t.intake_id = i.id) then
      v_missing := v_missing || format('The %s batch week has no class times: open the %s batch and save its week.', v_label, v_label);
    end if;
    if not exists (select 1 from public.cohort_groups g where g.course_id = p_course and g.calendar = v_cal and g.archived_at is null) then
      v_missing := v_missing || format('The %s intake and its batches were not created: finish the wizard again, or press Create on Cohort / Intake.', v_label);
    end if;
  end loop;

  if cardinality(v_missing) = 0 and not (c.is_active and c.status = 'Published') then
    if not public.rule_bool('lms.course_auto_go_live', true) then
      v_missing := v_missing || 'Automatic go-live is off (Business Rule lms.course_auto_go_live): publish the course on its Website step.'::text;
    elsif not (public.cms_is_rto_manager() or public.cms_is_admin()) then
      v_missing := v_missing || 'Only an Admin or an RTO Manager can make the course live.'::text;
    else
      begin
        update public.cms_courses set status = 'Published', is_active = true where id = p_course;
      exception when check_violation then
        -- The publish check names what is missing (for example the course's AVETMISS details from training.gov.au).
        v_missing := v_missing || sqlerrm;
      end;
    end if;
  end if;
  return jsonb_build_object('active', exists (select 1 from public.cms_courses where id = p_course and is_active and status = 'Published'),
                            'missing', to_jsonb(v_missing));
end $function$;
revoke all on function public.course_go_live(text) from public, anon;
grant execute on function public.course_go_live(text) to authenticated;

commit;
