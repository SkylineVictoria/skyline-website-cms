-- STATEMENT-UNITS (owner 2026-12-22: "yes, build it"): a Statement of Attainment lists the achieved units SLIT chooses (one, some or all), and
-- a new statement no longer needs the earlier one revoked. A certificate is unchanged: every unit, and one current certificate per enrolment.
--   * course_completion_issue gains p_units (unit codes; left out = every achieved unit, as before). A unit that is not achieved, or not in
--     the enrolment, is refused. Two current statements with exactly the same units are refused (a double click, a mistake).
--   * The "one current document" index now covers certificates only.
-- AVETMISS impact: none. NAT00130 reads certificates only (kind = 'certificate'); unit outcomes (NAT00120) are not touched.
-- Fees owed, waiting classes and the USI are checked for every statement as before.
-- rules-register: STATEMENT-UNITS
begin;

drop index if exists public.course_completions_one_current;
-- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): one current certificate per enrolment; statements may be several; no configurable value.
create unique index course_completions_one_current on public.course_completions (enrolment_id) where revoked_at is null and kind = 'certificate';
create index if not exists course_completions_enrolment on public.course_completions (enrolment_id);

drop function public.course_completion_issue(uuid, text);
create function public.course_completion_issue(p_enrolment uuid, p_kind text, p_units text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare e public.intake_enrolments; s public.enrollment_students; c public.cms_courses; v_course text; v_units jsonb; v_total int; v_c int;
  v_name text; v_bad text; v_same text; r public.course_completions;
begin
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): part of the rule recorded in fixedRules.ts; no configurable value.
  if not coalesce(public.cms_is_rto_manager(), false) then raise exception 'RTO Manager permission required' using errcode = '42501'; end if;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): the two documents, unchanged; no configurable value.
  if p_kind is null or p_kind not in ('certificate', 'statement') then raise exception 'Unknown document' using errcode = '22023'; end if;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): a certificate is for the whole qualification; no configurable value.
  if p_kind = 'certificate' and p_units is not null then raise exception 'A certificate always lists every unit' using errcode = '22023'; end if;
  select * into e from public.intake_enrolments where id = p_enrolment for update;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): part of the rule recorded in fixedRules.ts; no configurable value.
  if not found then raise exception 'Enrolment not found' using errcode = 'P0002'; end if;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): unchanged checks of the enrolment; no configurable value.
  if e.status = 'withdrawn' then raise exception 'This student has withdrawn from the course' using errcode = '22023'; end if;
  if p_kind = 'certificate' and exists (select 1 from public.course_completions where enrolment_id = e.id and kind = 'certificate' and revoked_at is null) then
    raise exception 'Already issued. Revoke the current one first to issue again.' using errcode = '23505';
  end if;
  select * into s from public.enrollment_students where id = e.student_id;
  v_course := coalesce(e.course_id, (select ci.course_id from public.course_intakes ci where ci.id = e.intake_id));
  select * into c from public.cms_courses where id = v_course;
  v_units := public.course_completion_units(e.id);
  v_total := jsonb_array_length(v_units);
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): achieved = Competent, RPL granted or credit transfer, unchanged; no configurable value.
  select count(*) into v_c from jsonb_array_elements(v_units) u where u->>'outcome' = 'C';
  if v_total = 0 then raise exception 'This enrolment has no units' using errcode = '22023'; end if;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): a certificate needs every unit, a statement at least one, unchanged; no configurable value.
  if p_kind = 'certificate' and v_c < v_total then
    raise exception 'A certificate needs every unit marked Competent (% of % so far)', v_c, v_total using errcode = '22023';
  end if;
  if p_kind = 'statement' then
    -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): only achieved units, chosen by SLIT, at least one; no configurable value.
    if v_c = 0 then raise exception 'A statement of attainment needs at least one Competent unit' using errcode = '22023'; end if;
    if p_units is not null and cardinality(p_units) = 0 then raise exception 'Choose at least one unit for the statement' using errcode = '22023'; end if;
    select string_agg(distinct coalesce(x, '(blank)'), ', ') into v_bad from unnest(p_units) x
     where not exists (select 1 from jsonb_array_elements(v_units) u where u->>'code' = x and u->>'outcome' = 'C');
    if v_bad is not null then raise exception 'Only achieved units can go on a statement. Not achieved: %', v_bad using errcode = '22023'; end if;
    -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): the chosen units in the course's order; no configurable value.
    select jsonb_agg(u.v order by u.o) into v_units from jsonb_array_elements(v_units) with ordinality u(v, o)
     where u.v->>'outcome' = 'C' and (p_units is null or u.v->>'code' = any (p_units));
    -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): no second current statement with the same units; no configurable value.
    select x.certificate_no into v_same from public.course_completions x
     where x.enrolment_id = e.id and x.kind = 'statement' and x.revoked_at is null
       and (select array_agg(distinct u->>'code' order by u->>'code') from jsonb_array_elements(x.units) u)
         -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): part of the rule recorded in fixedRules.ts; no configurable value.
         = (select array_agg(distinct u->>'code' order by u->>'code') from jsonb_array_elements(v_units) u) limit 1;
    if v_same is not null then raise exception 'Statement % already lists exactly these units.', v_same using errcode = '23505'; end if;
  end if;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): part of the rule recorded in fixedRules.ts; no configurable value.
  select name into v_name from public.cms_users where auth_user_id = auth.uid() limit 1;
  insert into public.course_completions(enrolment_id, student_id, intake_id, course_id, kind, certificate_no, student_name, course_code, course_name, units, issued_by_name)
  values (e.id, e.student_id, e.intake_id, v_course, p_kind,
    public.course_completion_number(p_kind),
    s.full_name, coalesce(c.code, ''), coalesce(c.name, ''), v_units, coalesce(v_name, ''))
  returning * into r;
  -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): a certificate completes the qualification, unchanged; no configurable value.
  if p_kind = 'certificate' then
    perform set_config('qualification.reason', 'Certificate issued', true);
    -- rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): part of the rule recorded in fixedRules.ts; no configurable value.
    update public.intake_enrolments set status = 'completed' where id = e.id;
    perform set_config('qualification.reason', '', true);
  end if;
  return public.course_completion_json(r);
end;
$fn$;
revoke all on function public.course_completion_issue(uuid, text, text[]) from public, anon;
grant execute on function public.course_completion_issue(uuid, text, text[]) to authenticated, service_role;

commit;
