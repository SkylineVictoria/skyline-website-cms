-- PORTAL-MY-QUALIFICATION (owner, 2026-12-04: "Qualification should be like admin with all tabs"): the student's Qualification tab is the
-- admin's enrolment view (header, Units / Details / Fees, progress, units by batch or by date), read-only and the student's own data only.
--  * portal_my_enrolment(enrolment): for the signed-in student's own enrolment only; returns the header (qualification_row_json without
--    tasks), the units with their results, the full calendar, each unit's status / assessment / days delivered and the hours missed in a
--    break. Internal data is left out: status reason and internal note, tasks, history, cohort exceptions, aXcelerate units waiting for a
--    decision, and the reasons of breaks.
--  * portal_reads_enrolment(enrolment): true only inside portal_my_enrolment (transaction setting rto.portal_enrolment) and only for the
--    student's own enrolment. The four read functions it uses (enrolment_workspace_extra, enrolment_full_calendar, enrolment_unit_status,
--    enrolment_missed) accept it next to their Admin check, so a student calling them directly is still refused.
-- Nothing is written; nothing reportable changes.

create or replace function public.portal_reads_enrolment(p_enrolment uuid) returns boolean
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical portal-my-qualification 2026-12-04 owner (PORTAL-MY-QUALIFICATION): a student reads only their own enrolment, only through portal_my_enrolment; no configurable value.
 select coalesce(current_setting('rto.portal_enrolment', true), '') = p_enrolment::text
   and exists (select 1 from public.intake_enrolments e where e.id = p_enrolment and e.student_id = public.portal_student_id() and e.archived_at is null);
$$;
revoke all on function public.portal_reads_enrolment(uuid) from public, anon, authenticated;

do $p$
declare d text; a text; n integer; f text;
begin
 foreach f in array array['enrolment_workspace_extra', 'enrolment_full_calendar', 'enrolment_missed'] loop
  d := pg_get_functiondef(format('public.%s(uuid)', f)::regprocedure);
  a := $a$if not public.batch_admin() then raise exception 'Only an Admin or RTO Manager can open Enrolments.'$a$;
  n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception '% guard anchor: %', f, n; end if;
  d := replace(d, a, $r$if not (public.batch_admin() or public.portal_reads_enrolment(p_enrolment)) then raise exception 'Only an Admin or RTO Manager can open Enrolments.'$r$);
  execute d;
 end loop;
 d := pg_get_functiondef('public.enrolment_unit_status(uuid)'::regprocedure);
 a := $a$if not (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false)) then$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'enrolment_unit_status guard anchor: %', n; end if;
 d := replace(d, a, $r$if not (coalesce(public.batch_admin(), false) or coalesce(public.asm_is_admin(), false) or public.portal_reads_enrolment(p_enrolment)) then$r$);
 execute d;
end $p$;

create or replace function public.portal_my_enrolment(p_enrolment uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.portal_student_id(); e public.intake_enrolments; x jsonb; c jsonb; s jsonb; m jsonb;
begin
 select * into e from public.intake_enrolments where id = p_enrolment and student_id = v_student and archived_at is null;
 if v_student is null or e.id is null then raise exception 'Qualification not found' using errcode = 'P0002'; end if;
 perform set_config('rto.portal_enrolment', e.id::text, true);
 x := public.enrolment_workspace_extra(e.id);
 c := public.enrolment_full_calendar(e.id);
 s := public.enrolment_unit_status(e.id);
 m := public.enrolment_missed(e.id);
 perform set_config('rto.portal_enrolment', '', true);
 return jsonb_build_object(
  'q', (public.qualification_row_json(e) - 'openTasks') || jsonb_build_object('expectedEnd', e.expected_end_date,
     'units', (select coalesce(jsonb_agg(jsonb_build_object('unitId', u.unit_id, 'code', u.code, 'name', u.name, 'startDate', u.start_date, 'endDate', u.end_date,
                'assessment', u.assessment, 'assessmentOn', u.assessment_on, 'avetmissOutcome', u.avetmiss_outcome, 'hasResult', u.has_result)), '[]'::jsonb)
               from public.qualification_units(e.id) u)),
  'extra', jsonb_build_object('units', coalesce(x->'units', '[]'::jsonb), 'onCatchUp', coalesce(x->'onCatchUp', 'false'::jsonb),
     'pauses', (select coalesce(jsonb_agg(p - 'reason' - 'note'), '[]'::jsonb) from jsonb_array_elements(coalesce(x->'pauses', '[]'::jsonb)) p)),
  'cal', c,
  'unitStatus', s,
  'missed', case when m is null then null else m || jsonb_build_object('pauses',
     (select coalesce(jsonb_agg(p - 'reason' - 'note'), '[]'::jsonb) from jsonb_array_elements(coalesce(m->'pauses', '[]'::jsonb)) p)) end);
end $$;
revoke all on function public.portal_my_enrolment(uuid) from public, anon;
grant execute on function public.portal_my_enrolment(uuid) to authenticated;
