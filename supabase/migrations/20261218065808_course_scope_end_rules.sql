-- SCOPE-END (18 Dec 2026): a qualification whose RTO scope has ended is hidden from the website and the enrolment form,
-- takes no new enrolments and gets no new intakes. Students already holding a Qualification on the course carry on.
alter table public.cms_courses
  add column if not exists tga_scope_end_date date,
  add column if not exists tga_on_scope boolean,
  add column if not exists tga_scope_status text,
  add column if not exists tga_scope_checked_at timestamptz;
comment on column public.cms_courses.tga_scope_end_date is 'Training.gov.au: the RTO''s scope of registration for this qualification ends on this date (last day on scope).';
comment on column public.cms_courses.tga_on_scope is 'Training.gov.au: false when the qualification is no longer current on the RTO''s scope (superseded, deleted, expired) at the last check.';

-- the rule itself: not on scope, or the end date has passed (institution time zone); unknown = on scope
create or replace function public.course_scope_lapsed(p_end date, p_on boolean)
returns boolean language sql stable set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select coalesce(p_on, true) = false or (p_end is not null and p_end < public.course_intake_today()) $$;

create or replace function public.course_scope_ended(p_course text)
returns boolean language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select coalesce((select public.course_scope_lapsed(c.tga_scope_end_date, c.tga_on_scope) from public.cms_courses c
                        where c.id = coalesce(public.course_resolve_id(p_course), p_course)), false) $$;

-- a student who already holds a Qualification on the course is a continuing student, not a new enrolment
create or replace function public.course_scope_continuing(p_course text, p_student uuid)
returns boolean language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select p_student is not null and exists (select 1 from public.intake_enrolments e
        where e.student_id = p_student and e.course_id = coalesce(public.course_resolve_id(p_course), p_course) and e.archived_at is null) $$;

create or replace function public.course_scope_message(p_course text)
returns text language sql stable security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$ select 'This qualification is no longer on the RTO''s scope of registration'
        || coalesce(' (scope ended ' || to_char(c.tga_scope_end_date, 'DD Mon YYYY') || ')', '')
        || ', so it cannot take new enrolments or intakes.'
      from public.cms_courses c where c.id = coalesce(public.course_resolve_id(p_course), p_course) $$;

-- written by the tga-course-import Edge Function (service role) each time it reads the RTO's scope
create or replace function public.course_scope_record(p_tenant uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare n integer;
begin
  update public.cms_courses c
     set tga_scope_end_date = case when x."endDate" ~ '^\d{4}-\d{2}-\d{2}' then left(x."endDate", 10)::date end,
         tga_on_scope = coalesce(x.current, true), tga_scope_status = nullif(btrim(x.status), ''), tga_scope_checked_at = now()
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x(code text, "endDate" text, status text, current boolean)
   where upper(btrim(c.code)) = upper(btrim(x.code)) and c.tenant_id is not distinct from p_tenant;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.course_scope_record(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.course_scope_record(uuid, jsonb) to service_role;

-- no new intakes once scope has ended, and none starting after the scope end date
create or replace function public.course_intakes_scope_guard()
returns trigger language plpgsql security definer set search_path to 'pg_catalog', 'public', 'pg_temp'
as $$
declare v_end date; v_on boolean;
begin
  if new.course_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.course_id is not distinct from old.course_id and new.start_date is not distinct from old.start_date then return new; end if;
  select c.tga_scope_end_date, c.tga_on_scope into v_end, v_on from public.cms_courses c where c.id = new.course_id;
  if public.course_scope_lapsed(v_end, v_on) then
    raise exception '%', public.course_scope_message(new.course_id) using errcode = 'P0001', hint = 'scope_ended';
  end if;
  if v_end is not null and new.start_date is not null and new.start_date > v_end then
    raise exception 'This intake would start on %, after the qualification''s scope ends on %. Choose an earlier start date.',
      to_char(new.start_date, 'DD Mon YYYY'), to_char(v_end, 'DD Mon YYYY') using errcode = 'P0001', hint = 'scope_ended';
  end if;
  return new;
end $$;
drop trigger if exists course_intakes_scope_guard on public.course_intakes;
create trigger course_intakes_scope_guard before insert or update of start_date, course_id on public.course_intakes
  for each row execute function public.course_intakes_scope_guard();

-- website (anon) and portal users: a scope-ended course is not readable; staff still see it
drop policy if exists cms_courses_read on public.cms_courses;
create policy cms_courses_read on public.cms_courses for select to public
  using (((status = 'Published') and not public.course_scope_lapsed(tga_scope_end_date, tga_on_scope)) or cms_is_staff());

CREATE OR REPLACE FUNCTION public.course_intakes_open(p_course text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare v_cid text := public.course_resolve_id(p_course); v_start date; v_new uuid; v_was text; v_list jsonb;
begin
  if v_cid is not null and public.course_scope_ended(v_cid) then return '[]'::jsonb; end if;
  if v_cid is not null and public.rule_bool('lms.auto_intake_create', true) and not exists (select 1 from public.course_intake_offered(v_cid))
     and exists (select 1 from public.cms_courses c where c.id = v_cid and (c.status = 'Published' or coalesce(public.cms_is_staff(), false))) then
    begin
      perform pg_advisory_xact_lock(hashtextextended('course_intake_auto_month:' || v_cid, 0));
      if not exists (select 1 from public.course_intake_offered(v_cid)) then
        v_was := coalesce(current_setting('rto.course', true), '');
        perform set_config('rto.course', v_cid, true);
        v_start := public.rto_next_working_day((date_trunc('month', public.course_intake_today()::timestamp) + make_interval(months => public.rule_int('lms.auto_intake_months_ahead', 1)))::date);
        perform set_config('rto.course', v_was, true);
        if false and not exists (select 1 from public.course_intakes where course_id = v_cid and start_date = v_start) then
          insert into public.course_intakes(course_id, start_date, status, auto_created) values (v_cid, v_start, 'open', true) returning id into v_new;
          perform public.intake_generate_schedule(v_new, v_start);
        end if;
      end if;
    exception when others then
      raise warning 'course_intakes_open: no intake made for %: %', v_cid, sqlerrm;
    end;
  end if;
  select coalesce(jsonb_agg(public.course_intake_json(i) || jsonb_build_object('fallback', false,
      'running', i.start_date <= public.course_intake_today()) order by i.start_date), '[]'::jsonb) into v_list
  from public.course_intakes i where i.id in (select public.course_intake_offered(v_cid));
  if jsonb_array_length(v_list) > 0 then return v_list; end if;
  if v_cid is not null and not exists (select 1 from public.course_intakes i where i.course_id = v_cid) then
    return public.course_intake_fallback(v_cid);
  end if;
  return '[]'::jsonb;
end $function$;

CREATE OR REPLACE FUNCTION public.portal_course_options()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code,
   'title', c.name || public.course_variant_suffix(c.name, c.variant_label), 'variant', coalesce(btrim(c.variant_label), ''),
   'enrolment', jsonb_build_object('coe', public.course_enrolment_open(c.id, 'coe'), 'voe', public.course_enrolment_open(c.id, 'voe')),
   'available', public.course_enrolment_open(c.id, null),
   'unavailableReason', case when public.course_enrolment_open(c.id, null) then null else 'Not taking new enrolments right now' end)
   order by c.name, c.variant_label), '[]')
 from public.cms_courses c
 where nullif(btrim(c.name), '') is not null
  and not public.course_scope_lapsed(c.tga_scope_end_date, c.tga_on_scope)
  -- who may see it: per-tenant access, or single-tenant mode (no tenants set up yet)
  and (
   (c.tenant_id = public.tenant_current()
     and (public.tenant_has_role(c.tenant_id, array['tenant_admin', 'staff']) or public.tenant_agency_access(c.tenant_id, public.portal_agency_id())))
   or (c.tenant_id is null and not exists (select 1 from public.tenants)
     and (public.cms_is_staff() or public.portal_agency_id() is not null))
  )
  -- what is offered: published on the website, or has an open intake in LMS
  and (c.status = 'Published' or not public.rule_bool('admissions.applications_require_published_course', true)) and (public.course_has_open_intake(c.id) or cardinality(public.course_master_open_sides(c.id)) > 0);
$function$;

CREATE OR REPLACE FUNCTION public.public_course_facts(p_slug text, p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select jsonb_build_object(
  'showFees', c.show_fees, 'feeNote', c.fee_note, 'variant', c.variant_label,
  'totalCents', case when c.show_fees then public.course_fee_total_cents(c.id) end,
  'gstCents', case when c.show_fees then public.course_fee_gst_cents(c.id) end,
  'items', case when c.show_fees then (select coalesce(jsonb_agg(jsonb_build_object('type', f.item_type, 'label', f.label, 'amountCents', f.amount_cents,
       'includedInTotal', f.included_in_total, 'refundable', f.refundable, 'gstTreatment', f.gst_treatment) order by public.course_fee_type_rank(f.item_type), f.sort), '[]'::jsonb)
     from public.course_fee_items f where f.course_id = c.id and f.intake_id is null and f.item_type <> 'oshc') end,
  'intakes', coalesce((select jsonb_agg(jsonb_build_object('name', public.intake_auto_name(i.course_id, i.start_date, i.end_date), 'startDate', i.start_date, 'endDate', i.end_date) order by i.start_date)
     from public.course_intakes i where i.course_id = c.id and i.status = 'open' and i.start_date >= current_date), '[]'::jsonb))
 from public.cms_courses c
 where c.slug = p_slug and c.status = 'Published' and c.is_active and not public.course_scope_lapsed(c.tga_scope_end_date, c.tga_on_scope) and c.tenant_id is not distinct from p_tenant
 limit 1;
$function$;

CREATE OR REPLACE FUNCTION public.cms_public_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare result jsonb:='{}'; rows jsonb; tab text; clause text;
begin
 if public.tenant_request_domain() is not null then perform public.tenant_website_context(); end if;
 foreach tab in array array['cms_settings','cms_social_links','cms_navigation_items','cms_footer','cms_courses',
 'cms_course_sections','cms_course_units','cms_course_attachments','cms_pages','cms_documents','cms_forms','cms_form_fields','cms_seo'] loop
  clause:=case when tab = 'cms_courses' then ' where status=''Published'' and not public.course_scope_lapsed(tga_scope_end_date, tga_on_scope)' when tab in ('cms_courses','cms_pages','cms_documents','cms_forms') then ' where status=''Published''' else '' end;
  execute format('select coalesce(jsonb_agg(to_jsonb(r)),''[]''::jsonb) from public.%I r%s',tab,clause) into rows;
  result:=result||jsonb_build_object(tab,rows);
 end loop;
 return result;
end; $function$;

CREATE OR REPLACE FUNCTION public.course_enrolment_guard(p_course text, p_calendar text, p_student uuid, p_application uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_course text := coalesce(public.course_resolve_id(p_course), p_course); p public.course_enrolment_pauses; v_ov text; v_key text;
begin
  if public.course_scope_ended(v_course) and not public.course_scope_continuing(v_course, p_student) then
    raise exception '%', public.course_scope_message(v_course) using errcode = 'P0001', hint = 'scope_ended',
      detail = jsonb_build_object('courseId', v_course, 'action', p_action)::text;
  end if;
  p := public.course_enrolment_pause_of(v_course, p_calendar);
  if p.id is null then return; end if;
  -- a student with a Qualification on the course is not new
  if p_student is not null and exists (select 1 from public.intake_enrolments e where e.student_id = p_student and e.course_id = v_course and e.archived_at is null) then return; end if;
  -- an application submitted before the pause carries on
  if p_application is not null and exists (select 1 from public.enrollment_applications a where a.id = p_application and a.submitted_at < p.paused_at) then return; end if;
  if p_application is null and p_student is not null and exists (select 1 from public.enrollment_applications a join public.enrollment_application_courses k on k.application_id = a.id
       where a.student_id = p_student and k.course_id = v_course and a.submitted_at < p.paused_at) then return; end if;
  v_ov := nullif(btrim(coalesce(current_setting('lms.enrolment_override', true), '')), '');
  if v_ov is not null then
    if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can enrol anyway while enrolments are paused.' using errcode = '42501'; end if;
    v_key := concat_ws(':', v_course, p.calendar, p_student, p_application);
    if position(v_key in coalesce(current_setting('lms.enrolment_override_logged', true), '')) = 0 then
      perform public.lms_audit('enrolment_pause_override', 'course', v_course, v_ov, null,
        jsonb_build_object('action', p_action, 'calendar', p.calendar, 'studentId', p_student, 'applicationId', p_application, 'pauseReason', p.reason));
      perform set_config('lms.enrolment_override_logged', coalesce(current_setting('lms.enrolment_override_logged', true), '') || '|' || v_key, true);
    end if;
    return;
  end if;
  raise exception '%', 'Not taking new enrolments right now (' || case p.calendar when 'voe' then 'VoE' else 'CoE' end || ')' || coalesce(': ' || p.reason, '') || '.'
    using errcode = 'P0001', hint = 'enrolment_paused',
      detail = jsonb_build_object('courseId', v_course, 'calendar', p.calendar, 'reason', p.reason, 'reopenOn', p.reopen_on, 'pausedAt', p.paused_at, 'action', p_action)::text;
end $function$;

CREATE OR REPLACE FUNCTION public.application_course_closed(p_application uuid, p_course text, p_values jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare c public.cms_courses; v_side text; p public.course_enrolment_pauses;
begin
  if p_course is null then return 'This course is no longer offered, so this application cannot be signed. Contact SLIT Admissions.'; end if;
  select * into c from public.cms_courses x where x.id = p_course;
  if not found then return 'This course is no longer offered, so this application cannot be signed. Contact SLIT Admissions.'; end if;
  if not c.is_active then
    return 'This course has been withdrawn and is not taking enrolments, so this application cannot be signed. Contact SLIT Admissions.';
  end if;
  if public.course_scope_ended(p_course) and not public.course_scope_continuing(p_course, (select a.student_id from public.enrollment_applications a where a.id = p_application)) then
    return public.course_scope_message(p_course) || ' Contact SLIT Admissions.';
  end if;
  v_side := coalesce((select lower(i.study_load) from public.enrollment_application_courses k join public.course_intakes i on i.id = k.intake_id
                       where k.application_id = p_application and k.course_id = p_course limit 1),
                     case when coalesce(p_values->>'preferred_intake', '') ilike 'VoE%' then 'voe' when coalesce(p_values->>'preferred_intake', '') ilike 'CoE%' then 'coe' end);
  p := public.course_enrolment_pause_of(p_course, v_side);
  if p.id is null then return null; end if;
  -- as course_enrolment_guard: a student with a Qualification on the course, an application submitted before the pause, an Admin's override
  if exists (select 1 from public.enrollment_applications a join public.intake_enrolments e on e.student_id = a.student_id and e.course_id = p_course and e.archived_at is null
              where a.id = p_application)
     or exists (select 1 from public.enrollment_applications a where a.id = p_application and a.submitted_at < p.paused_at)
     or (nullif(btrim(coalesce(current_setting('lms.enrolment_override', true), '')), '') is not null and coalesce(public.cms_is_admin(), false)) then
    return null;
  end if;
  return 'Not taking new enrolments right now (' || case p.calendar when 'voe' then 'VoE' else 'CoE' end || ')'
    || coalesce(': ' || nullif(rtrim(btrim(p.reason), '.'), ''), '') || '. This application can be signed once enrolments open again. Contact SLIT Admissions.';
end $function$;