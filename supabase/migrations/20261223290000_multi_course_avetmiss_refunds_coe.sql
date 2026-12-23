-- MULTI-COURSE MC-5 (owner 2026-12-23): AVETMISS, refunds and CoE per Qualification when a student has several courses.
-- 1. A later course that has not started is not reported to NCVER: its unit rows are left out of the NAT training activity until an Admin
--    starts it (Start next course). A course that never started and is cancelled is never reported.
-- 2. Refunds per Qualification: for a student with several courses, each Qualification counts only the money paid for it (its own
--    invoices, plan payments and material fee; the application's initial payment belongs to the first course). A later course that has
--    not started refunds everything paid for it (the completed induction does not count against it; the application fee stays with the
--    first course). A course that has started keeps the existing rules (no refund after the induction unless the CEO approves an exception).
-- 3. CoE per Qualification: the application's CoE goes on its first course only; each later course gets its own CoE number, recorded on
--    the Tentative Qualification by an Admin or RTO Manager (one CoE number per Qualification, never shared by two of them).
-- Students with one course (every student today) are unchanged: all three rules apply only to a student with a later course.
-- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.

create function pg_temp.mc_patch(p_fn regprocedure, p_old text, p_new text, p_count int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then raise exception 'MC-5 patch of %: anchor found % times, expected %: %', p_fn, n, p_count, left(p_old, 80); end if;
  execute replace(d, p_old, p_new);
end $f$;

-- has this Qualification ever run (now In Progress / Suspended / Completed, or one of those in its history)?
create function skyline_private.mc_started(p_enrolment uuid) returns boolean language sql stable security definer set search_path to '' as $$
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  select exists (select 1 from public.intake_enrolments e where e.id = p_enrolment and e.status in ('active', 'suspended', 'completed'))
      or exists (select 1 from public.intake_enrolment_status_history h where h.enrolment_id = p_enrolment and h.to_status in ('active', 'suspended', 'completed'));
$$;

-- a later course that has not run yet
create function skyline_private.mc_later_not_started(p_enrolment uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select p_enrolment is not null and skyline_private.mc_is_later(p_enrolment) and not skyline_private.mc_started(p_enrolment);
$$;

-- does the student have several courses (a later course, whatever its state)?
create function skyline_private.mc_student_has_later(p_student uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.qualification_later_fees f where f.student_id = p_student);
$$;

-- the Qualification a payment belongs to: its own Qualification, else its invoice's, else the first course of its application
create function skyline_private.mc_payment_course(p_payment uuid) returns uuid language sql stable security definer set search_path to '' as $$
  select coalesce(y.intake_enrolment_id,
                  (select i.intake_enrolment_id from public.student_invoices i where i.id = y.invoice_id),
                  (select e.id from public.intake_enrolments e where e.application_id = y.application_id and e.archived_at is null
                     and not skyline_private.mc_is_later(e.id)
                   order by coalesce(e.course_start_date, e.planned_start_date, e.enrolled_on), e.id limit 1))
    from public.payments y where y.id = p_payment;
$$;

-- 1. AVETMISS: a later course that has not started is not training activity
select pg_temp.mc_patch('public.avetmiss_nat_build(date,date)',
  '     and not public.avetmiss_nat_is_test(u.student_id, u.qualification_id);',
  '     and not public.avetmiss_nat_is_test(u.student_id, u.qualification_id)' || chr(10) ||
  '     -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): a later course that has not started is not reported; no configurable value.' || chr(10) ||
  '     and not skyline_private.mc_later_not_started(u.qualification_id);');

-- 2. Refunds per Qualification
alter table public.finance_refunds drop constraint finance_refunds_stage_check;
alter table public.finance_refunds add constraint finance_refunds_stage_check
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  check (stage is null or stage = any (array['before_induction', 'after_induction', 'before_course_start']));

select pg_temp.mc_patch('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)',
  'x public.finance_refund_exceptions;',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  'x public.finance_refund_exceptions; v_mc boolean := false; v_later boolean := false; /* MC-5 */');
select pg_temp.mc_patch('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)',
  '  select coalesce(sum(public.payment_net_cents(y)), 0),',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  '  v_mc := p_enrolment is not null and e.id is not null and skyline_private.mc_student_has_later(e.student_id); /* MC-5: money per Qualification */' || chr(10) ||
  '  v_later := v_mc and skyline_private.mc_later_not_started(e.id);' || chr(10) ||
  '  select coalesce(sum(public.payment_net_cents(y)), 0),');
select pg_temp.mc_patch('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  '     and ((v_app is not null and y.application_id = v_app) or (e.id is not null and y.intake_enrolment_id = e.id))',
  '     and ((v_app is not null and y.application_id = v_app) or (e.id is not null and y.intake_enrolment_id = e.id) or (v_mc and y.student_id = e.student_id))' || chr(10) ||
  '     and (not v_mc or skyline_private.mc_payment_course(y.id) = e.id)');
select pg_temp.mc_patch('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  '     and ((v_app is not null and f.application_id = v_app) or (e.id is not null and f.enrolment_id = e.id));',
  '     and ((v_app is not null and f.application_id = v_app) or (e.id is not null and f.enrolment_id = e.id))' || chr(10) ||
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  '     and (not v_mc or f.enrolment_id = e.id);');
select pg_temp.mc_patch('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)',
  '  if v_inducted is null then',
  '  if v_later then' || chr(10) ||
  '    -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): a later course that has not started refunds everything paid for it; no configurable value.' || chr(10) ||
  '    v_stage := ''before_course_start''; v_kept := 0;' || chr(10) ||
  '    v_rule := ''This course has not started: everything paid for it is refunded (the application fee stays with the first course).'';' || chr(10) ||
  '  elsif v_inducted is null then');
select pg_temp.mc_patch('public.finance_refund_breakdown(uuid,uuid,uuid,uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  'case when v_stage = ''before_induction'' then',
  'case when v_stage in (''before_induction'', ''before_course_start'') then');

-- the student's refund request and the refund form treat a later course that has not started like a refund before the induction
select pg_temp.mc_patch('public.portal_refund_options()',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  '''canRequest'', b->>''stage'' = ''before_induction'' and not s.pending',
  '''canRequest'', b->>''stage'' in (''before_induction'', ''before_course_start'') and not s.pending');
select pg_temp.mc_patch('public.portal_refund_request(uuid,uuid)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  'if b->>''stage'' <> ''before_induction'' then',
  'if b->>''stage'' not in (''before_induction'', ''before_course_start'') then');
select pg_temp.mc_patch('public.finance_refund_form_open(uuid,uuid,uuid,text)',
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  'if b->>''stage'' is distinct from ''before_induction'' then return null; end if;',
  'if coalesce(b->>''stage'', '''') not in (''before_induction'', ''before_course_start'') then return null; end if;');

-- 3. CoE per Qualification: the application's CoE goes on its first course only
select pg_temp.mc_patch('public.qualification_create_from_application(uuid)',
  'coe_number = case when v_doc.kind = ''coe'' then nullif(btrim(v_doc.document_number), '''') end,',
  'coe_number = case when v_doc.kind = ''coe'' and public.course_resolve_id(c.course_id) is not distinct from coalesce(skyline_private.mc_first_application_course(a.id), public.course_resolve_id(c.course_id)) /* MC-5: CoE per Qualification */ then nullif(btrim(v_doc.document_number), '''') end,');

-- a later course of the application is known as soon as its Qualification is linked to the application (not only when the initial fees are issued)
select pg_temp.mc_patch('public.qualification_create_from_application(uuid)',
  '      perform public.qualification_copy_documents(v_enrol);',
  '      perform public.qualification_copy_documents(v_enrol);' || chr(10) || '      perform skyline_private.mc_later_fee_prepare(v_enrol); /* MC-5 */');

-- an Admin / RTO Manager records the CoE number of a later course while it is Tentative
create function public.qualification_set_coe(p_enrolment uuid, p_number text, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare e public.intake_enrolments; v_number text := upper(btrim(coalesce(p_number, ''))); v_code text;
begin
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): each later course has its own CoE number, recorded by an Admin; no configurable value.
  if not public.qualification_can_change() then raise exception 'Only an Admin or RTO Manager records a CoE number.' using errcode = '42501'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  if e.id is null then raise exception 'Qualification not found.' using errcode = 'P0002'; end if;
  select coalesce(c.code, e.course_id) into v_code from public.cms_courses c where c.id = e.course_id;
  if not skyline_private.mc_is_later(e.id) then
    raise exception '% is not a later course: its CoE comes from the application (Issue CoE / VoE).', coalesce(v_code, e.course_id) using errcode = '22023';
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  if e.status <> 'tentative' then
    raise exception 'The CoE number of % is recorded while it is Tentative (it is %).', coalesce(v_code, e.course_id), e.status using errcode = '22023';
  end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  if v_number !~ '^[A-Z0-9-]{6,20}$' then raise exception 'A CoE number of 6-20 letters, digits or hyphens is required.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Say where the CoE number comes from (at least 5 characters).' using errcode = '22023'; end if;
  if v_number is not distinct from upper(btrim(coalesce(e.coe_number, ''))) then raise exception 'The CoE number is unchanged.' using errcode = '22023'; end if;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  if exists (select 1 from public.intake_enrolments o where o.id <> e.id and o.archived_at is null and upper(btrim(coalesce(o.coe_number, ''))) = v_number) then
    raise exception 'CoE % is already on another Qualification: each course has its own CoE.', v_number using errcode = '23505';
  end if;
  update public.intake_enrolments set coe_number = v_number where id = e.id;
  -- rule-policy: technical multi-course 2026-12-23 owner (MC-5): AVETMISS, refunds and CoE per Qualification; no configurable value.
  perform public.lms_audit('qualification_coe_recorded', 'intake_enrolment', e.id::text, btrim(p_reason),
    jsonb_build_object('coeNumber', e.coe_number), jsonb_build_object('coeNumber', v_number));
  return jsonb_build_object('ok', true, 'coeNumber', v_number);
end $$;
revoke all on function public.qualification_set_coe(uuid, text, text) from public, anon;
grant execute on function public.qualification_set_coe(uuid, text, text) to authenticated;

revoke all on function skyline_private.mc_started(uuid), skyline_private.mc_later_not_started(uuid), skyline_private.mc_student_has_later(uuid),
  skyline_private.mc_payment_course(uuid) from public, anon, authenticated;
