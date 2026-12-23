-- MULTI-COURSE MC-6 (owner 2026-12-23): Student page > Qualifications > Add another course.
-- An Admin or RTO Manager adds a later course for an existing student: course, CoE / VoE / Domestic, intake, agency and agent (or
-- Direct) and a note. No application form, no induction, no application fee, no email. Before saving, the summary shows the course it
-- waits for, the dates and any gap, the material fee and when it is due, and who gets commission.
-- Blocks: the same course twice while one is open; an intake that starts before the earlier course ends; an agency without an agreement
-- in force. Warnings: a lower AQF level, the course's entry requirement (staff check it), a passport, visa or USI missing or ending
-- before the course ends.
-- The new course is Tentative and waits for the course before it (MC-1 / MC-4); its material fee waits for the signed offer (MC-3).
-- An Admin or RTO Manager cancels a course added by mistake (Tentative, nothing paid) with a reason; it is archived, its material fee
-- cancelled, the history kept.
-- Its agency uploads its own files on its own course; only that agency, SLIT staff and the student open them.
-- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.

create function pg_temp.mc_patch(p_fn regprocedure, p_old text, p_new text, p_count int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then raise exception 'MC-6 patch of %: anchor found % times, expected %: %', p_fn, n, p_count, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $f$;

-- 1. Courses added by staff (who, when, the note; cancelled by mistake)
create table public.qualification_added_courses (
  enrolment_id uuid primary key references public.intake_enrolments(id),
  student_id uuid not null references public.enrollment_students(id),
  added_by uuid,
  added_by_name text not null,
  note text,
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by_name text,
  cancel_reason text
);
comment on table public.qualification_added_courses is 'MC-6: a later course added by staff (Add another course); not AVETMISS data.';
alter table public.qualification_added_courses enable row level security;
revoke all on public.qualification_added_courses from anon, authenticated;
select public.admin_view_attach('public.qualification_added_courses');

-- 2. Files an agency uploads on its own course
alter table public.intake_enrolment_documents add column uploaded_agency_id uuid references public.agencies(id);
-- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
comment on column public.intake_enrolment_documents.uploaded_agency_id is 'MC-6: the agency that uploaded this file on its own course; only it, SLIT staff and the student open it. Not AVETMISS data.';

-- AQF level of a course (1 Certificate I ... 8 Graduate Diploma), from its program level code, else its level name
create function skyline_private.mc6_aqf_rank(p_course text) returns integer language sql stable security definer set search_path to '' as $$
  select case
    when c.avetmiss_level_code in ('211', '213') then 8 when c.avetmiss_level_code in ('221', '222') then 8
    when c.avetmiss_level_code in ('411', '413') then 6 when c.avetmiss_level_code = '421' then 5
    when c.avetmiss_level_code = '511' then 4 when c.avetmiss_level_code = '514' then 3
    when c.avetmiss_level_code = '521' then 2 when c.avetmiss_level_code = '524' then 1
    when coalesce(c.tga_qualification_level, '') ~* 'graduate diploma|graduate certificate' then 8
    when coalesce(c.tga_qualification_level, '') ~* 'advanced diploma' then 6
    when coalesce(c.tga_qualification_level, '') ~* 'diploma' then 5
    when coalesce(c.tga_qualification_level, '') ~* 'certificate iv' then 4
    when coalesce(c.tga_qualification_level, '') ~* 'certificate iii' then 3
    when coalesce(c.tga_qualification_level, '') ~* 'certificate ii' then 2
    when coalesce(c.tga_qualification_level, '') ~* 'certificate i' then 1 end
  from public.cms_courses c where c.id = public.course_resolve_id(p_course);
$$;

-- money paid for a Qualification (its own payments and invoices)
create function skyline_private.mc6_paid_cents(p_enrolment uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce((select sum(public.payment_net_cents(y)) from public.payments y join public.intake_enrolments e on e.id = p_enrolment
                    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
                    where y.student_id = e.student_id and y.status in ('paid', 'refunded') and skyline_private.mc_payment_course(y.id) = e.id), 0)
       + coalesce((select sum(greatest(coalesce(v.paid_cents, 0), 0)) from public.student_invoices v where v.intake_enrolment_id = p_enrolment and not coalesce(v.is_void, false)), 0);
$$;

-- 3. The drawer's lists: published courses and their live intakes from today, agencies and agents
create function public.qualification_add_course_options(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager adds a course.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'level', c.tga_qualification_level,
        'intakes', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'label', coalesce(nullif(btrim(i.label), ''), nullif(btrim(i.name), ''), to_char(i.start_date, 'DD Mon YYYY')),
            'start', i.start_date, 'end', i.end_date, 'load', lower(coalesce(i.study_load, 'coe'))) order by i.start_date, i.id)
          -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
          from public.course_intakes i where i.course_id = c.id and i.is_active and i.archived_at is null and coalesce(i.status, 'open') not in ('closed', 'draft')
            and (i.ongoing or i.start_date >= public.course_intake_today())), '[]'::jsonb)) order by c.code)
      -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
      from public.cms_courses c where c.status = 'Published'), '[]'::jsonb),
    'agencies', public.qualification_agency_options());
end $$;

-- 4. The summary before saving (and the checks the save repeats)
create function public.qualification_add_course_preview(p_student uuid, p_course text, p_kind text, p_intake uuid, p_agency uuid, p_agent uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.enrollment_students; c public.cms_courses; i public.course_intakes; p record; g public.agencies; v_course text := public.course_resolve_id(p_course);
  v_blocks text[] := '{}'; v_warn text[] := '{}'; v_end date; v_gap int; v_fee bigint; v_rank int; v_max int; v_agreement boolean := false; v_direct boolean;
  v_values jsonb; v_pass date; v_visa date; v_usi text; v_kind text := case lower(coalesce(p_kind, '')) when 'coe' then 'CoE' when 'voe' then 'VoE' when 'domestic' then 'Domestic' end;
  v_agent text; v_code text; v_missing text[];
begin
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager adds a course.' using errcode = '42501'; end if;
  select * into s from public.enrollment_students where id = p_student;
  if s.id is null then raise exception 'Student not found.' using errcode = 'P0002'; end if;
  select * into c from public.cms_courses where id = v_course;
  if c.id is null then raise exception 'Choose the course.' using errcode = '22023'; end if;
  if v_kind is null then raise exception 'Choose CoE, VoE or Domestic.' using errcode = '22023'; end if;
  select * into i from public.course_intakes where id = p_intake and course_id = c.id;
  if i.id is null then raise exception 'Choose the intake.' using errcode = '22023'; end if;
  if lower(coalesce(i.study_load, 'coe')) <> (case when v_kind = 'CoE' then 'coe' else 'voe' end) then
    raise exception 'The intake % is for % students: choose an intake of the same kind.', coalesce(nullif(btrim(i.label), ''), i.start_date::text), upper(coalesce(i.study_load, 'coe')) using errcode = '22023';
  end if;
  v_code := coalesce(c.code, c.id);
  -- AVETMISS: a course is only added for a student whose record has the AVETMISS details (the database refuses the enrolment otherwise)
  v_missing := public.avetmiss_student_missing(s.id);
  if cardinality(coalesce(v_missing, '{}')) > 0 then
    v_blocks := v_blocks || format('The student record is missing AVETMISS details: %s. Complete the student record first.', array_to_string(v_missing, ', '));
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): the same course twice while one is open is refused; no configurable value.
  if exists (select 1 from public.intake_enrolments e where e.student_id = s.id and e.course_id = c.id and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')) then
    v_blocks := v_blocks || format('%s is already open for this student.', v_code);
  end if;
  -- the course it waits for: the student's latest course that is not cancelled, starting before this intake
  select e.id, e.status, e.course_start_date, coalesce(e.course_end_date, e.expected_end_date) end_on, coalesce(x.code, e.course_id) code, x.name into p
    from public.intake_enrolments e left join public.cms_courses x on x.id = e.course_id
   -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
   where e.student_id = s.id and e.archived_at is null and e.status <> 'withdrawn'
   order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on) desc nulls last, e.id desc limit 1;
  if p.id is null then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    v_blocks := v_blocks || 'This student has no course yet: the first course comes from the enrolment form.'::text;
  elsif p.end_on is null then
    v_warn := v_warn || format('%s has no end date yet: check the intake does not overlap it.', p.code);
  elsif i.start_date <= p.end_on then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): an intake that starts before the earlier course ends is refused; no configurable value.
    v_blocks := v_blocks || format('The intake starts on %s, before %s ends (%s).', to_char(i.start_date, 'DD Mon YYYY'), p.code, to_char(p.end_on, 'DD Mon YYYY'));
  else
    v_gap := i.start_date - p.end_on - 1;
  end if;
  -- agency and agent (or Direct)
  if p_agency is not null then select * into g from public.agencies where id = p_agency; end if;
  if p_agency is not null and g.id is null then raise exception 'Agency not found.' using errcode = 'P0002'; end if;
  v_direct := g.id is null or coalesce(g.is_direct, false);
  if p_agent is not null then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    select t.full_name into v_agent from public.agents t where t.id = p_agent and t.business_id = g.id and t.status = 'Active';
    if v_agent is null then raise exception 'Choose an agent of %.', coalesce(g.name, 'the agency') using errcode = '22023'; end if;
  end if;
  v_agreement := v_direct or exists (select 1 from public.acm_agreements a where a.agency_id = g.id and a.start_date is not null
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    and a.start_date <= public.course_intake_today() and public.acm_agreement_status(a) not in ('draft', 'suspended', 'terminated', 'superseded', 'expired'));
  if not v_agreement then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): an agency without an agreement in force cannot get a course; no configurable value.
    v_blocks := v_blocks || format('%s has no signed agreement in force: choose Direct or another agency.', g.name);
  end if;
  -- warnings
  v_rank := skyline_private.mc6_aqf_rank(c.id);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  select max(skyline_private.mc6_aqf_rank(e.course_id)) into v_max from public.intake_enrolments e where e.student_id = s.id and e.archived_at is null and e.status <> 'withdrawn';
  if v_rank is not null and v_max is not null and v_rank < v_max then
    v_warn := v_warn || format('%s is a lower AQF level (%s) than a course the student already has (level %s).', v_code, v_rank, v_max);
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  if nullif(btrim(coalesce(c.entry_requirements, '')), '') is not null then
    v_warn := v_warn || format('Entry requirement of %s: %s Check the student meets it.', v_code, left(btrim(c.entry_requirements), 300));
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  select coalesce(a.data -> 'values', '{}'::jsonb) into v_values from public.enrollment_applications a where a.student_id = s.id order by a.created_at desc limit 1;
  v_values := coalesce(v_values, '{}'::jsonb);
  v_end := coalesce(i.end_date, i.start_date);
  v_usi := coalesce(nullif(btrim(s.details ->> 'usi_number'), ''), nullif(btrim(v_values ->> 'usi_number'), ''));
  if v_usi is null and coalesce(s.details ->> 'usi_exemption', v_values ->> 'usi_exemption', '') not in ('true', 'yes', 'Yes') then
    v_warn := v_warn || 'The student has no USI.'::text;
  end if;
  if v_kind = 'CoE' then
    begin v_pass := left(coalesce(nullif(btrim(s.details ->> 'passport_expiry'), ''), nullif(btrim(v_values ->> 'passport_expiry'), '')), 10)::date; exception when others then v_pass := null; end;
    begin v_visa := left(coalesce(nullif(btrim(s.details ->> 'visa_stay_until'), ''), nullif(btrim(s.details ->> 'visa_expiry'), ''),
                                  nullif(btrim(v_values ->> 'visa_stay_until'), ''), nullif(btrim(v_values ->> 'visa_expiry'), '')), 10)::date; exception when others then v_visa := null; end;
    if v_pass is null then v_warn := v_warn || 'No passport expiry date is recorded.'::text;
    elsif v_pass < v_end then v_warn := v_warn || format('The passport expires on %s, before the course ends (%s).', to_char(v_pass, 'DD Mon YYYY'), to_char(v_end, 'DD Mon YYYY')); end if;
    if v_visa is null then v_warn := v_warn || 'No visa end date is recorded.'::text;
    elsif v_visa < v_end then v_warn := v_warn || format('The visa ends on %s, before the course ends (%s).', to_char(v_visa, 'DD Mon YYYY'), to_char(v_end, 'DD Mon YYYY')); end if;
  end if;
  v_fee := (select coalesce(sum(f.amount_cents), 0) from public.course_fee_items f where f.course_id = c.id and f.item_type = 'material');
  return jsonb_build_object(
    'course', jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'level', c.tga_qualification_level, 'aqf', v_rank),
    'kind', v_kind,
    'intake', jsonb_build_object('id', i.id, 'label', coalesce(nullif(btrim(i.label), ''), nullif(btrim(i.name), ''), to_char(i.start_date, 'DD Mon YYYY')), 'start', i.start_date, 'end', i.end_date),
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    'waitsFor', case when p.id is null then null else jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'status', p.status,
                     'statusLabel', public.qualification_label(p.status), 'start', p.course_start_date, 'end', p.end_on) end,
    'gapDays', v_gap,
    'materialFee', jsonb_build_object('cents', nullif(v_fee, 0), 'missing', v_fee = 0,
       'due', case when v_fee = 0 then 'No material fee is set for this course.'
         -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
         else format('%s, due when %s is completed or when %s starts (%s), whichever is later. It waits for the signed offer: no invoice, pay link, email or reminder until then.',
                     public.payment_money(v_fee), coalesce(p.code, 'the course before'), v_code, to_char(i.start_date, 'DD Mon YYYY')) end),
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    'commission', jsonb_build_object('direct', v_direct, 'agency', case when v_direct then null else g.name end, 'agent', v_agent, 'agreementInForce', v_agreement,
       'text', case when v_direct then 'Direct: no commission.'
                    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
                    when v_agreement then format('%s%s gets commission on this course under its agreement.', g.name, coalesce(' (' || v_agent || ')', ''))
                    else format('%s: no commission (no agreement in force).', g.name) end),
    'blocks', to_jsonb(v_blocks), 'warnings', to_jsonb(v_warn), 'canSave', cardinality(v_blocks) = 0,
    'email', 'No email is sent.');
end $$;

-- 5. Add the course
create function public.qualification_add_course(p_student uuid, p_course text, p_kind text, p_intake uuid, p_agency uuid, p_agent uuid, p_note text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare j jsonb := public.qualification_add_course_preview(p_student, p_course, p_kind, p_intake, p_agency, p_agent); i public.course_intakes; v_id uuid; v_direct boolean;
begin
  if not (j ->> 'canSave')::boolean then raise exception '%', j -> 'blocks' ->> 0 using errcode = '23514'; end if;
  select * into i from public.course_intakes where id = p_intake;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  v_direct := (j -> 'commission' ->> 'direct')::boolean;
  -- the course side's intake group exists before its first student (as placing does), without an application or a batch
  perform set_config('lms.side_group_ensure', 'on', true);
  perform public.course_side_group(i.course_id, lower(coalesce(i.study_load, 'coe')));
  perform set_config('lms.side_group_ensure', '', true);
  perform set_config('qualification.new_status', 'tentative', true);
  perform set_config('qualification.reason', 'Added by staff (Add another course)', true);
  perform set_config('rto.auto_place', 'on', true);
  insert into public.intake_enrolments(intake_id, student_id, enrolment_type, status, enrolled_on, course_start_date, agency_id, agent_id, agency_confirmed, study_reason_code)
  values (i.id, p_student, j ->> 'kind', 'tentative', i.start_date, i.start_date,
          case when v_direct then (select g.id from public.agencies g where g.id = p_agency) else p_agency end, case when v_direct then null else p_agent end, true,
          -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
          (select e.study_reason_code from public.intake_enrolments e where e.id = (j -> 'waitsFor' ->> 'id')::uuid))
  returning id into v_id;
  perform set_config('rto.auto_place', 'off', true);
  perform set_config('qualification.new_status', '', true);
  perform set_config('qualification.reason', '', true);
  insert into public.qualification_added_courses(enrolment_id, student_id, added_by, added_by_name, note, summary)
  values (v_id, p_student, auth.uid(), public.qualification_actor_name(), nullif(btrim(coalesce(p_note, '')), ''), j);
  insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, effective_on, changed_by, changed_by_name)
  values (v_id, 'tentative', 'tentative', 'Added by staff (Add another course)', nullif(btrim(coalesce(p_note, '')), ''), public.course_intake_today(), auth.uid(), public.qualification_actor_name());
  perform skyline_private.mc_later_fee_prepare(v_id);
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  perform public.lms_audit('qualification_course_added', 'intake_enrolment', v_id::text, coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Add another course'), null, j);
  return jsonb_build_object('ok', true, 'enrolmentId', v_id, 'summary', j);
end $$;

-- 6. Cancel a course added by mistake (Tentative, nothing paid)
create function public.qualification_cancel_added(p_enrolment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare e public.intake_enrolments; x public.qualification_added_courses;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): a course added by mistake is cancelled only while Tentative and unpaid, with a reason; no configurable value.
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager cancels a course added by mistake.' using errcode = '42501'; end if;
  select * into x from public.qualification_added_courses where enrolment_id = p_enrolment for update;
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  if x.enrolment_id is null or e.id is null then raise exception 'Only a course added with Add another course is cancelled this way.' using errcode = '22023'; end if;
  if x.cancelled_at is not null or e.archived_at is not null then raise exception 'This course is already cancelled.' using errcode = '22023'; end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  if e.status <> 'tentative' then raise exception 'Only a Tentative course is cancelled this way (it is %).', public.qualification_label(e.status) using errcode = '22023'; end if;
  if skyline_private.mc6_paid_cents(e.id) > 0 then raise exception 'Money was paid for this course: withdraw it and refund instead.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason (at least 5 characters).' using errcode = '22023'; end if;
  update public.qualification_added_courses set cancelled_at = now(), cancelled_by_name = public.qualification_actor_name(), cancel_reason = btrim(p_reason) where enrolment_id = e.id;
  update public.qualification_later_fees set state = 'cancelled', cancelled_at = now(), note = 'Course added by mistake: ' || btrim(p_reason)
   -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
   where enrolment_id = e.id and state in ('waiting_offer', 'scheduled');
  update public.qualification_tasks set status = 'done', closed_at = now(), closed_note = 'Course added by mistake, cancelled.' where enrolment_id = e.id and status = 'open';
  update public.intake_enrolments set archived_at = now() where id = e.id;
  insert into public.intake_enrolment_status_history(enrolment_id, from_status, to_status, reason, note, effective_on, changed_by, changed_by_name)
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  values (e.id, e.status, e.status, 'Cancelled: added by mistake', btrim(p_reason), public.course_intake_today(), auth.uid(), public.qualification_actor_name());
  perform public.lms_audit('qualification_added_cancelled', 'intake_enrolment', e.id::text, btrim(p_reason), null, null);
  return jsonb_build_object('ok', true);
end $$;

create function skyline_private.mc6_added_json(p_enrolment uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('addedByName', x.added_by_name, 'addedAt', x.created_at, 'note', x.note, 'cancelledAt', x.cancelled_at, 'cancelReason', x.cancel_reason,
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    'canCancel', x.cancelled_at is null and e.status = 'tentative' and e.archived_at is null and skyline_private.mc6_paid_cents(e.id) = 0)
    from public.qualification_added_courses x join public.intake_enrolments e on e.id = x.enrolment_id where x.enrolment_id = p_enrolment;
$$;

select pg_temp.mc_patch('public.qualification_get(uuid)',
  '''nextStart'', skyline_private.mc_next_start_json(e.id), /* MC-4 */',
  '''nextStart'', skyline_private.mc_next_start_json(e.id), /* MC-4 */ ''added'', skyline_private.mc6_added_json(e.id), /* MC-6 */');

-- 7. Agency files on its own course
create function public.qualification_agency_document_add(p_enrolment uuid, p_title text, p_file_name text, p_mime text, p_content text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare e public.intake_enrolments; v_bytes bytea; v_id uuid; v_agency uuid := public.portal_agency_id();
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): an agency uploads files only on its own course; no configurable value.
  select * into e from public.intake_enrolments where id = p_enrolment;
  if auth.uid() is null or v_agency is null or public.portal_student_id() is not null or e.id is null or e.archived_at is not null
     or e.agency_id is distinct from v_agency or not public.portal_can_access_qualification(e.id) then
    raise exception 'Only the agency of this course uploads files on it.' using errcode = '42501';
  end if;
  begin v_bytes := decode(p_content, 'base64'); exception when others then raise exception 'The file could not be read.' using errcode = '22023'; end;
  if v_bytes is null or octet_length(v_bytes) = 0 then raise exception 'The file is empty.' using errcode = '22023'; end if;
  if octet_length(v_bytes) > 15 * 1024 * 1024 then raise exception 'The file is larger than 15 MB.' using errcode = '22023'; end if;
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by, uploaded_agency_id)
  values (e.id, 'other', left(coalesce(nullif(btrim(p_title), ''), p_file_name, 'Document'), 200), left(coalesce(p_file_name, 'file'), 255), coalesce(nullif(p_mime, ''), 'application/octet-stream'),
          octet_length(v_bytes), encode(sha256(v_bytes), 'hex'), v_bytes, true, auth.uid(), v_agency)
  returning id into v_id;
  return v_id;
end $$;

-- another agency never opens or sees an agency's file
select pg_temp.mc_patch('public.qualification_document_get(uuid)',
  'or (d.student_visible and public.portal_student_id() is null and public.portal_can_access_qualification(e.id)) /* MC-2 */',
  'or (d.student_visible and public.portal_student_id() is null and public.portal_can_access_qualification(e.id) and (d.uploaded_agency_id is null or d.uploaded_agency_id = public.portal_agency_id())) /* MC-2, MC-6 */');
select pg_temp.mc_patch('public.portal_agency_courses(text,integer,integer)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  'where d.enrolment_id = x.id and d.student_visible and d.copy_state = ''copied'' and d.kind <> ''completion_letter''',
  'where d.enrolment_id = x.id and d.student_visible and d.copy_state = ''copied'' and d.kind <> ''completion_letter'' and (d.uploaded_agency_id is null or d.uploaded_agency_id = public.portal_agency_id()) /* MC-6 */');

revoke all on function public.qualification_add_course_options(uuid), public.qualification_add_course_preview(uuid, text, text, uuid, uuid, uuid),
  public.qualification_add_course(uuid, text, text, uuid, uuid, uuid, text), public.qualification_cancel_added(uuid, text),
  public.qualification_agency_document_add(uuid, text, text, text, text) from public, anon;
grant execute on function public.qualification_add_course_options(uuid), public.qualification_add_course_preview(uuid, text, text, uuid, uuid, uuid),
  public.qualification_add_course(uuid, text, text, uuid, uuid, uuid, text), public.qualification_cancel_added(uuid, text),
  public.qualification_agency_document_add(uuid, text, text, text, text) to authenticated;
revoke all on function skyline_private.mc6_aqf_rank(text), skyline_private.mc6_paid_cents(uuid), skyline_private.mc6_added_json(uuid) from public, anon, authenticated;

-- 8. Record CoE number takes the CoE document and the course's start and end dates on the CoE; every earlier version is kept
create table public.qualification_coe_versions (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.intake_enrolments(id),
  coe_number text not null,
  coe_start date not null,
  coe_end date not null,
  document_id uuid not null references public.intake_enrolment_documents(id),
  reason text not null,
  recorded_by uuid,
  recorded_by_name text not null,
  recorded_at timestamptz not null default now(),
  constraint qualification_coe_versions_dates check (coe_end >= coe_start)
);
comment on table public.qualification_coe_versions is 'MC-6: each CoE recorded for a later course (number, document, dates), oldest first; never overwritten. Not AVETMISS data.';
create index qualification_coe_versions_enrolment on public.qualification_coe_versions(enrolment_id, recorded_at);
alter table public.qualification_coe_versions enable row level security;
revoke all on public.qualification_coe_versions from anon, authenticated;
select public.admin_view_attach('public.qualification_coe_versions');

drop function public.qualification_set_coe(uuid, text, text);
create function public.qualification_set_coe(p_enrolment uuid, p_number text, p_reason text, p_start date, p_end date, p_file_name text, p_mime text, p_content text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
-- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
declare e public.intake_enrolments; v_number text := upper(btrim(coalesce(p_number, ''))); v_code text; v_bytes bytea; v_doc uuid; v_mime text := lower(coalesce(nullif(btrim(p_mime), ''), ''));
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): each later course has its own CoE number, recorded by an Admin; no configurable value.
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager records a CoE number.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  select coalesce(c.code, e.course_id) into v_code from public.cms_courses c where c.id = e.course_id;
  if not skyline_private.mc_is_later(e.id) then
    raise exception '% is not a later course: its CoE comes from the application (Issue CoE / VoE).', coalesce(v_code, e.course_id) using errcode = '22023';
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  if e.status <> 'tentative' then
    raise exception 'The CoE number of % is recorded while it is Tentative (it is %).', coalesce(v_code, e.course_id), e.status using errcode = '22023';
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  if v_number !~ '^[A-Z0-9-]{6,20}$' then raise exception 'A CoE number of 6-20 letters, digits or hyphens is required.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Say where the CoE number comes from (at least 5 characters).' using errcode = '22023'; end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): a later course's CoE is recorded with its document and its start and end dates; earlier versions are kept; no configurable value.
  if p_start is null or p_end is null then raise exception 'Enter the course start and end dates shown on the CoE.' using errcode = '22023'; end if;
  if p_end < p_start then raise exception 'The CoE end date is before its start date.' using errcode = '22023'; end if;
  if v_mime not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Attach the CoE as a PDF, JPG or PNG.' using errcode = '22023'; end if;
  begin v_bytes := decode(coalesce(p_content, ''), 'base64'); exception when others then raise exception 'The CoE file could not be read.' using errcode = '22023'; end;
  if v_bytes is null or octet_length(v_bytes) = 0 then raise exception 'Attach the CoE document.' using errcode = '22023'; end if;
  if octet_length(v_bytes) > 15 * 1024 * 1024 then raise exception 'The CoE file is larger than 15 MB.' using errcode = '22023'; end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  if exists (select 1 from public.intake_enrolments o where o.id <> e.id and o.archived_at is null and upper(btrim(coalesce(o.coe_number, ''))) = v_number) then
    raise exception 'CoE % is already on another Qualification: each course has its own CoE.', v_number using errcode = '23505';
  end if;
  insert into public.intake_enrolment_documents(enrolment_id, kind, title, file_name, mime_type, size_bytes, sha256, content, student_visible, uploaded_by)
  values (e.id, 'coe', left(format('CoE %s (%s to %s)', v_number, to_char(p_start, 'DD Mon YYYY'), to_char(p_end, 'DD Mon YYYY')), 200), left(coalesce(nullif(btrim(p_file_name), ''), 'coe.pdf'), 255),
          v_mime, octet_length(v_bytes), encode(sha256(v_bytes), 'hex'), v_bytes, true, auth.uid())
  returning id into v_doc;
  insert into public.qualification_coe_versions(enrolment_id, coe_number, coe_start, coe_end, document_id, reason, recorded_by, recorded_by_name)
  values (e.id, v_number, p_start, p_end, v_doc, btrim(p_reason), auth.uid(), public.qualification_actor_name());
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
  update public.intake_enrolments set coe_number = v_number where id = e.id; /* the file is the course's own document (coe_document_id is the application's issued CoE) */
  perform public.lms_audit('qualification_coe_recorded', 'intake_enrolment', e.id::text, btrim(p_reason),
    jsonb_build_object('coeNumber', e.coe_number),
    jsonb_build_object('coeNumber', v_number, 'documentId', v_doc, 'start', p_start, 'end', p_end));
  return jsonb_build_object('ok', true, 'coeNumber', v_number, 'documentId', v_doc);
end $$;
revoke all on function public.qualification_set_coe(uuid, text, text, date, date, text, text, text) from public, anon;
grant execute on function public.qualification_set_coe(uuid, text, text, date, date, text, text, text) to authenticated;

create function skyline_private.mc6_coe_json(p_enrolment uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('coeNumber', v.coe_number, 'start', v.coe_start, 'end', v.coe_end, 'documentId', v.document_id,
           'reason', v.reason, 'recordedByName', v.recorded_by_name, 'recordedAt', v.recorded_at) order by v.recorded_at desc, v.id), '[]'::jsonb)
    from public.qualification_coe_versions v where v.enrolment_id = p_enrolment;
$$;
revoke all on function skyline_private.mc6_coe_json(uuid) from public, anon, authenticated;
select pg_temp.mc_patch('public.qualification_get(uuid)',
  '''added'', skyline_private.mc6_added_json(e.id), /* MC-6 */',
  '''added'', skyline_private.mc6_added_json(e.id), ''coeVersions'', skyline_private.mc6_coe_json(e.id), /* MC-6 */');
