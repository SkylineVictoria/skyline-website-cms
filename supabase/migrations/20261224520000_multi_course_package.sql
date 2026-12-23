-- MULTI-COURSE MC-7 (owner 2026-12-23): several courses in the enrolment form, and the package offer letter.
-- * The form keeps one course exactly as today; "Add another course to this application" adds a second or third, each with its own
--   intake, in study order (by AQF level, reorderable until the letter is sent). The order is stored (enrollment_application_courses.sort_order,
--   set only when an application has more than one course; applications already started or sent keep theirs).
-- * Blocks (form and offer letter): an intake missing, the same course twice, more than three courses, a course whose intake starts before the
--   course before it ends. Before the letter is sent also: a later course without a material fee, a CoE course without its CRICOS code, a course
--   without a tuition fee. Warning: a later course at a lower AQF level.
-- * One letter, one signature: one course row and one fee box per course; the application fee and the initial deposit belong to the first
--   course only; each later course's material fee is due when the course before it is completed or when it starts, whichever is later.
-- * After signing: one Qualification per course in study order (the first follows today's process, later ones Tentative and waiting);
--   each later course's material fee is "Scheduled" (MC-3 invoices it when due). One CoE per course (MC-5 / MC-6).
-- * The student leaves the package before a later course starts: that course is withdrawn, its scheduled fee cancelled at once, and the
--   MC-5 refund rule applies (a later course not started refunds everything paid for it).
-- * The student portal says in plain words which course is running and which is waiting.
-- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.

create function pg_temp.mc_patch(p_fn regprocedure, p_old text, p_new text, p_count int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then raise exception 'MC-7 patch of %: anchor found % times, expected %: %', p_fn, n, p_count, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $f$;

-- 1. The study order of a package application's courses
alter table public.enrollment_application_courses add column sort_order integer;
-- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
alter table public.enrollment_application_courses add constraint enrollment_application_courses_sort_order check (sort_order is null or sort_order between 1 and 30);
comment on column public.enrollment_application_courses.sort_order is 'MC-7: the study order of a package application (1 = first course); null for an application with one course. Not AVETMISS data.';

select pg_temp.mc_patch('public.portal_save_draft_v2(uuid,bigint,jsonb)',
  'insert into public.enrollment_application_courses(application_id,course_id,course_code,course_title,variant,intake_id)',
  'insert into public.enrollment_application_courses(application_id,course_id,course_code,course_title,variant,intake_id,sort_order)', 2);
select pg_temp.mc_patch('public.portal_save_draft_v2(uuid,bigint,jsonb)',
  'coalesce(c->>''variant'',''''),v_intake_id);',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  'coalesce(c->>''variant'',''''),v_intake_id,case when jsonb_array_length(p_patch->''courses'') > 1 then (select o::int from jsonb_array_elements(p_patch->''courses'') with ordinality z(v, o) where z.v->>''courseId'' = c->>''courseId'' and coalesce(z.v->>''variant'', '''') = coalesce(c->>''variant'', '''') limit 1) end); /* MC-7 */', 2);

-- 2. A course's initial and tuition fees, as initial_fee_amounts and the letter read them (cents; null when not set)
create function skyline_private.mc7_course_fees(p_course text, p_intake uuid, out enrol_cents bigint, out material_cents bigint, out tuition_cents bigint)
returns record language plpgsql stable security definer set search_path to '' as $$
declare v_course text := public.course_resolve_id(p_course); v_scope uuid;
begin
  v_scope := case when p_intake is not null and exists (select 1 from public.course_fee_items f where f.intake_id = p_intake) then p_intake end;
  select sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')),
         sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'),
         sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'tuition')
    into enrol_cents, material_cents, tuition_cents
    from public.course_fee_items_effective(v_course, v_scope) f;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if coalesce(enrol_cents, 0) + coalesce(material_cents, 0) + coalesce(tuition_cents, 0) <= 0 then
    select round(fs.enrolment_fee * 100)::bigint, round(fs.material_fee * 100)::bigint, round(fs.tuition_fee * 100)::bigint into enrol_cents, material_cents, tuition_cents
      -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
      from public.course_fee_setups fs where fs.course_id = v_course and (fs.intake_id is null or fs.intake_id = p_intake) order by fs.intake_id nulls last limit 1;
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if coalesce(enrol_cents, 0) <= 0 then enrol_cents := null; end if;
  if coalesce(material_cents, 0) <= 0 then material_cents := null; end if;
  if coalesce(tuition_cents, 0) <= 0 then tuition_cents := null; end if;
end $$;

-- 3. The package check: the courses in study order with their intakes, gaps, fees now and later, blocks and warnings
create function skyline_private.mc7_package(p_items jsonb, p_issue boolean) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare it record; c public.cms_courses; i public.course_intakes; f record; v_rank int; v_prev record; v_courses jsonb := '[]'; v_blocks text[] := '{}'; v_warn text[] := '{}';
  v_seen text[] := '{}'; v_gap int; v_now bigint := 0; v_later jsonb := '[]'; v_code text; n int := 0; v_total bigint := 0; v_total_ok boolean := true;
begin
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' then raise exception 'Invalid courses' using errcode = '22023'; end if;
  select null::text as code, null::date as end_on, null::int as rank into v_prev;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if jsonb_array_length(p_items) > 3 then v_blocks := v_blocks || 'An application holds at most three courses.'::text; end if;
  for it in select z.v, z.o from jsonb_array_elements(p_items) with ordinality z(v, o) order by z.o loop
    n := n + 1;
    select * into c from public.cms_courses where id = public.course_resolve_id(it.v ->> 'courseId');
    if c.id is null then raise exception 'Choose the course.' using errcode = '22023'; end if;
    v_code := coalesce(c.code, c.id);
    i := null;
    if nullif(it.v ->> 'intakeId', '') is not null then select * into i from public.course_intakes where id = (it.v ->> 'intakeId')::uuid and course_id = c.id; end if;
    if c.id = any(v_seen) then v_blocks := v_blocks || format('%s is on the application twice.', v_code); end if;
    v_seen := v_seen || c.id;
    if i.id is null then v_blocks := v_blocks || format('Choose the intake of %s.', v_code); end if;
    v_rank := skyline_private.mc6_aqf_rank(c.id);
    select * into f from skyline_private.mc7_course_fees(c.id, i.id);
    v_gap := null;
    if n > 1 and v_prev.code is not null and i.id is not null then
      if v_prev.end_on is null then
        v_blocks := v_blocks || format('The intake of %s has no end date: choose one with dates.', v_prev.code);
      elsif i.start_date <= v_prev.end_on then
        -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
        v_blocks := v_blocks || format('The intake of %s starts on %s, before %s ends (%s): choose a later intake or change the order.', v_code, to_char(i.start_date, 'DD Mon YYYY'), v_prev.code, to_char(v_prev.end_on, 'DD Mon YYYY'));
      else v_gap := i.start_date - v_prev.end_on - 1; end if;
      if v_rank is not null and v_prev.rank is not null and v_rank < v_prev.rank then
        v_warn := v_warn || format('%s is a lower AQF level than %s before it.', v_code, v_prev.code);
      end if;
    end if;
    if p_issue then
      if n > 1 and f.material_cents is null then v_blocks := v_blocks || format('Set the material fee of %s (Course setup › Fees) before sending the package letter.', v_code); end if;
      if f.tuition_cents is null then v_blocks := v_blocks || format('Set the tuition fee of %s (Course setup › Fees) before sending the package letter.', v_code); end if;
      if i.id is not null and lower(coalesce(i.study_load, 'coe')) = 'coe' and nullif(btrim(coalesce(c.cricos, '')), '') is null then
        v_blocks := v_blocks || format('Add the CRICOS code of %s before sending the package letter.', v_code);
      end if;
    end if;
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
    if n = 1 then v_now := coalesce(f.enrol_cents, 0) + coalesce(f.material_cents, 0);
    else v_later := v_later || jsonb_build_array(jsonb_build_object('code', v_code, 'name', c.name, 'materialCents', f.material_cents,
           'due', format('Due when %s is completed or when %s starts, whichever is later.', v_prev.code, v_code))); end if;
    if f.tuition_cents is null then v_total_ok := false; end if;
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
    v_total := v_total + coalesce(f.tuition_cents, 0) + coalesce(f.material_cents, 0) + case when n = 1 then coalesce(f.enrol_cents, 0) else 0 end;
    v_courses := v_courses || jsonb_build_array(jsonb_build_object('order', n, 'courseId', c.id, 'code', c.code, 'name', c.name, 'level', c.tga_qualification_level, 'aqf', v_rank,
      'intake', case when i.id is null then null else jsonb_build_object('id', i.id, 'label', public.course_intake_display(i), 'start', i.start_date, 'end', i.end_date) end,
      -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
      'gapDays', v_gap, 'enrolCents', case when n = 1 then f.enrol_cents end, 'materialCents', f.material_cents, 'tuitionCents', f.tuition_cents,
      'payNow', n = 1, 'firstOnly', case when n > 1 then 'The application fee and the initial deposit are paid with the first course.' end));
    v_prev := null;
    select v_code as code, coalesce(i.end_date, null) as end_on, v_rank as rank into v_prev;
  end loop;
  return jsonb_build_object('courses', v_courses, 'blocks', to_jsonb(v_blocks), 'warnings', to_jsonb(v_warn), 'canSave', cardinality(v_blocks) = 0,
    'payNowCents', v_now, 'payNow', 'Pay now (after signing): the application fee and the material fee of the first course only.',
    'later', v_later, 'totalCents', case when v_total_ok then v_total end);
end $$;

-- the form's check (agents, students and staff; course and fee data only)
create function public.application_package_check(p_items jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  return skyline_private.mc7_package(p_items, false);
end $$;

-- the courses of an application in study order (sort_order, else as saved)
create function skyline_private.mc7_application_items(p_application uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('courseId', x.course_id, 'intakeId', x.intake_id) order by x.sort_order, (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id), '[]'::jsonb)
    from public.enrollment_application_courses x where x.application_id = p_application;
$$;

-- 4. The offer letter: courses in study order; later courses without the application fee and deposit, with their material fee's due line
create function skyline_private.mc7_letter_later(p_one jsonb, p_prev jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
-- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
declare v jsonb := p_one; v_enrol numeric; v_mat numeric; v_total numeric; v_prev text := coalesce(nullif(p_prev ->> '_title', ''), p_prev -> 'course.name' ->> 'value', 'the course before it');
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  v_enrol := case when coalesce(v -> 'fees.enrolment' ->> 'raw', '') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v -> 'fees.enrolment' ->> 'raw')::numeric else 0 end;
  v_mat := case when coalesce(v -> 'fees.material' ->> 'raw', '') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v -> 'fees.material' ->> 'raw')::numeric end;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if v ? 'fees.enrolment' then v := v || jsonb_build_object('fees.enrolment', jsonb_build_object('value', 'Not charged (paid with the first course)', 'raw', '',
    'source', 'Package offer: the application fee is paid with the first course', 'missing', false)); end if;
  if v ? 'fees.application' then v := v || jsonb_build_object('fees.application', jsonb_build_object('value', 'Not charged (paid with the first course)', 'raw', '',
    'source', 'Package offer: the application fee is paid with the first course', 'missing', false)); end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if v ? 'fees.deposit' then v := v || jsonb_build_object('fees.deposit', jsonb_build_object('value', '', 'raw', '',
    'source', 'Package offer: the initial deposit is the first course''s only', 'missing', false)); end if;
  if v_mat is not null and v ? 'fees.material' then
    v := v || jsonb_build_object('fees.material', (v -> 'fees.material') || jsonb_build_object('value',
      public.letter_format_money(v_mat) || ', due when ' || v_prev || ' is completed or when this course starts, whichever is later'));
  end if;
  if coalesce(v ->> '_total', '') ~ '^-?[0-9]+(\.[0-9]+)?$' then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
    v_total := (v ->> '_total')::numeric - v_enrol;
    v := v || jsonb_build_object('_total', v_total);
    if coalesce(v -> 'fees.total' ->> 'raw', '') ~ '^-?[0-9]+(\.[0-9]+)?$' then
      -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
      v := v || jsonb_build_object('fees.total', (v -> 'fees.total') || jsonb_build_object('raw', ((v -> 'fees.total' ->> 'raw')::numeric - v_enrol)::text,
        'value', public.letter_format_money((v -> 'fees.total' ->> 'raw')::numeric - v_enrol)));
    end if;
  end if;
  return v;
end $$;

select pg_temp.mc_patch('public.application_letter_values(uuid)',
  'for ac in select * from public.enrollment_application_courses x where x.application_id = a.id order by x.created_at, x.id loop
  v_one := public.application_letter_course(ac, fmt, st, v_intake_text);',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  'for ac in select * from public.enrollment_application_courses x where x.application_id = a.id order by x.sort_order, (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id loop /* MC-7: study order (as the initial fees) */
  v_one := public.application_letter_course(ac, fmt, st, v_intake_text);
  if jsonb_array_length(v_courses) > 0 then v_one := skyline_private.mc7_letter_later(v_one, v_courses -> -1); end if; /* MC-7: a later course of a package */');

-- the package is checked before its letter is sent
select pg_temp.mc_patch('public.portal_offer_letter_issue_template(uuid,uuid,integer,text,text,jsonb,text,text,text,jsonb)',
  ' select * into t from hr.sign_templates where id = p_template and category = ''student_offer_letter'' and deleted_at is null;',
  ' perform skyline_private.mc7_issue_check(a.id); /* MC-7 */
 select * into t from hr.sign_templates where id = p_template and category = ''student_offer_letter'' and deleted_at is null;');

-- 5. After signing: Qualifications in study order; a later course's material fee is Scheduled when its package offer is signed
select pg_temp.mc_patch('public.qualification_create_from_application(uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  'for c in select x.* from public.enrollment_application_courses x where x.application_id = a.id order by x.created_at loop',
  'for c in select x.* from public.enrollment_application_courses x where x.application_id = a.id order by x.sort_order, (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id loop /* MC-7: study order (as the initial fees) */');
select pg_temp.mc_patch('skyline_private.mc_later_fee_prepare(uuid)',
  'on conflict (enrolment_id) do nothing;',
  'on conflict (enrolment_id) do nothing;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if found and e.application_id is not null and exists (select 1 from public.enrollment_offer_letters o where o.application_id = e.application_id and o.accepted_at is not null) then
    perform skyline_private.mc_later_fees_schedule(array[e.id]); /* MC-7: the signed package offer */
    return true;
  end if;');
-- Issuing the CoE places each course before it is linked to its application, so its fee row may already wait for the offer: the signed
-- package offer schedules it then too.
select pg_temp.mc_patch('skyline_private.mc_later_fee_prepare(uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  'if exists (select 1 from public.qualification_later_fees where enrolment_id = e.id) then return false; end if;',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  'if e.application_id is not null and exists (select 1 from public.qualification_later_fees where enrolment_id = e.id and state = ''waiting_offer'')
     and exists (select 1 from public.enrollment_offer_letters o where o.application_id = e.application_id and o.accepted_at is not null) then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
    return skyline_private.mc_later_fees_schedule(array[e.id]) > 0; /* MC-7: the signed package offer (fee row made before the link) */
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-3): fees with several courses (first course at the start, later material fees when due); no configurable value.
  if exists (select 1 from public.qualification_later_fees where enrolment_id = e.id) then return false; end if;');

-- 6. The student leaves the package before a later course starts
-- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
create function public.qualification_leave_package(p_enrolment uuid, p_reason text, p_note text default null, p_preview boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
-- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
declare e public.intake_enrolments; x record; v_done text[] := '{}';
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if not public.qualification_can_change() then raise exception 'Only an Admin or an RTO Manager can change a Qualification.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
  for x in select q.id, coalesce(c.code, q.course_id) code from public.intake_enrolments q left join public.cms_courses c on c.id = q.course_id
            -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
            where q.student_id = e.student_id and q.id <> e.id and q.archived_at is null and q.status = 'tentative'
              and skyline_private.mc_later_not_started(q.id)
              and coalesce(q.course_start_date, q.planned_start_date, q.enrolled_on) > coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on)
            order by coalesce(q.course_start_date, q.planned_start_date, q.enrolled_on) loop
    if p_preview then v_done := v_done || x.code; continue; end if;
    perform public.qualification_set_status(x.id, 'withdrawn', p_reason, coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Left the package before this course started'));
    update public.qualification_later_fees set state = 'cancelled', cancelled_at = now(), note = 'The student left the package before this course started'
     -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
     where enrolment_id = x.id and state in ('waiting_offer', 'scheduled');
    v_done := v_done || x.code;
  end loop;
  if cardinality(v_done) > 0 and not p_preview then
    -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
    perform public.lms_audit('qualification_left_package', 'intake_enrolment', e.id::text, p_reason, null, jsonb_build_object('cancelled', to_jsonb(v_done)));
  end if;
  return jsonb_build_object('ok', true, 'cancelled', to_jsonb(v_done));
end $$;

-- a later course withdrawn before it started: its fee is cancelled at once (not on the next daily run)
create function skyline_private.mc7_withdrawn_fee() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if new.status = 'withdrawn' and old.status is distinct from 'withdrawn' and not skyline_private.mc_ran(new.id) then
    update public.qualification_later_fees set state = 'cancelled', cancelled_at = now(), note = coalesce(note, 'The course was withdrawn before it started')
     -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
     where enrolment_id = new.id and state in ('waiting_offer', 'scheduled');
  end if;
  return null;
end $$;
create trigger z_mc7_withdrawn_fee after update of status on public.intake_enrolments for each row execute function skyline_private.mc7_withdrawn_fee();

-- a later course withdrawn before it started stays a later course (its fee cancelled): the refund rule for a later course not started applies,
-- and it is never reported to NCVER (MC-5). A course added by mistake and cancelled is archived instead.
create or replace function skyline_private.mc_is_later(p_enrolment uuid) returns boolean language sql stable security definer set search_path to '' as $$
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  select exists (select 1 from public.qualification_later_fees l join public.intake_enrolments e on e.id = l.enrolment_id where l.enrolment_id = p_enrolment
                  and (l.state <> 'cancelled' or (e.status = 'withdrawn' and e.archived_at is null)));
$$;

-- 7. The student portal: each course in plain words (running, waiting, finished)
create function skyline_private.mc7_plain(p_enrolment uuid) returns text language plpgsql stable security definer set search_path to '' as $$
declare e public.intake_enrolments; v_name text; p record;
begin
  select * into e from public.intake_enrolments where id = p_enrolment;
  if e.id is null then return null; end if;
  select coalesce(c.name, e.course_id) into v_name from public.cms_courses c where c.id = e.course_id;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if e.status = 'tentative' and skyline_private.mc_previous_course(e.id) is not null then
    select coalesce(c.name, o.course_id) name, o.status into p from public.intake_enrolments o left join public.cms_courses c on c.id = o.course_id where o.id = skyline_private.mc_previous_course(e.id);
    return format('Waiting: starts after %s is finished.%s', p.name, coalesce(' Planned intake: ' || to_char(coalesce(e.course_start_date, e.planned_start_date), 'DD Mon YYYY') || '.', ''));
  end if;
  return case e.status
    when 'active' then 'Running now' || coalesce(', until ' || to_char(coalesce(e.course_end_date, e.expected_end_date), 'DD Mon YYYY'), '') || '.'
    when 'tentative' then 'Starting soon' || coalesce(': ' || to_char(coalesce(e.course_start_date, e.planned_start_date), 'DD Mon YYYY'), '') || '.'
    when 'deferred' then 'On a break' || coalesce(' until ' || to_char(e.resume_date, 'DD Mon YYYY'), '') || '.'
    when 'suspended' then 'On hold' || coalesce(' until ' || to_char(e.resume_date, 'DD Mon YYYY'), '') || '.'
    when 'completed' then 'Finished.'
    when 'withdrawn' then 'Cancelled.'
    else public.qualification_label(e.status) end;
end $$;
select pg_temp.mc_patch('public.portal_my_qualifications()',
  '''courseCode'', c.code, ''courseName'', c.name,',
  '''courseCode'', c.code, ''courseName'', c.name, ''plain'', skyline_private.mc7_plain(e.id), /* MC-7 */');

-- the check the offer letter runs (defined after the functions it uses)
create function skyline_private.mc7_issue_check(p_application uuid) returns void language plpgsql stable security definer set search_path to '' as $$
declare j jsonb;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if (select count(*) from public.enrollment_application_courses where application_id = p_application) < 2 then return; end if;
  j := skyline_private.mc7_package(skyline_private.mc7_application_items(p_application), true);
  if not (j ->> 'canSave')::boolean then raise exception '%', j -> 'blocks' ->> 0 using errcode = '23514'; end if;
end $$;

-- 8. A signed package offer: its courses, their order and intakes no longer change from the form (a new letter or a signed change instead).
--    One course: unchanged (as before MC-7).
create function skyline_private.mc7_signed_lock(p_application uuid, p_courses jsonb) returns void language plpgsql stable security definer set search_path to '' as $$
declare v_before jsonb; v_now jsonb;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if not exists (select 1 from public.enrollment_offer_letters o where o.application_id = p_application and o.accepted_at is not null) then return; end if;
  select coalesce(jsonb_agg(jsonb_build_array(x.course_id, coalesce(x.intake_id::text, ''), coalesce(x.variant, ''))
           order by x.sort_order, (select ci.start_date from public.course_intakes ci where ci.id = x.intake_id) nulls last, x.created_at, x.course_id, x.id), '[]'::jsonb)
    into v_before from public.enrollment_application_courses x where x.application_id = p_application;
  select coalesce(jsonb_agg(jsonb_build_array(z.v ->> 'courseId', coalesce(z.v ->> 'intakeId', ''), coalesce(z.v ->> 'variant', '')) order by z.o), '[]'::jsonb)
    into v_now from jsonb_array_elements(case when jsonb_typeof(p_courses) = 'array' then p_courses else '[]'::jsonb end) with ordinality z(v, o);
  if jsonb_array_length(v_before) < 2 and jsonb_array_length(v_now) < 2 then return; end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-7): package applications and offer letter (study order, blocks, first-course fees, scheduled later fees, leaving the package); no configurable value.
  if v_now is distinct from v_before then
    raise exception 'The student signed the offer letter for these courses: a change needs a new letter or a signed change.' using errcode = '23514';
  end if;
end $$;
select pg_temp.mc_patch('public.portal_save_draft_v2(uuid,bigint,jsonb)',
  ' -- WIZARD-FIRST: the email typed in the wizard becomes the blank student''s email first (see portal_blank_student_fill).',
  ' if p_patch ? ''courses'' then perform skyline_private.mc7_signed_lock(a.id, p_patch -> ''courses''); end if; /* MC-7 */
 -- WIZARD-FIRST: the email typed in the wizard becomes the blank student''s email first (see portal_blank_student_fill).');

revoke all on function public.application_package_check(jsonb), public.qualification_leave_package(uuid, text, text, boolean) from public, anon;
grant execute on function public.application_package_check(jsonb), public.qualification_leave_package(uuid, text, text, boolean) to authenticated;
revoke all on function skyline_private.mc7_course_fees(text, uuid), skyline_private.mc7_package(jsonb, boolean), skyline_private.mc7_application_items(uuid),
  skyline_private.mc7_letter_later(jsonb, jsonb), skyline_private.mc7_withdrawn_fee(), skyline_private.mc7_plain(uuid), skyline_private.mc7_issue_check(uuid), skyline_private.mc7_signed_lock(uuid, jsonb) from public, anon, authenticated;
