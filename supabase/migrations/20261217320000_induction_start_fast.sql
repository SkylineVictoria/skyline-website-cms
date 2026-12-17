-- INDUCTION-START-FAST (owner 2026-12-18: induction_submit for SLIT-2026-0291 ended "canceling statement due to statement timeout").
-- Recording an induction starts the Qualification (qualification_start_due: Tentative -> In Progress), and the status change places the
-- student in their batches. That placement ran the slow way (every PreReq run laid, every batch re-checked per class: about 95 s, over the
-- 60 s limit of a signed-in request), while Add to batch already runs it the fast way (student_place, PREREQ-RUNS-LATER 2026-12-16).
-- qualification_start_due (copied from hosted, 20261217280000) now does what student_place does: the PreReq runs are queued for the
-- system tick (prereq-runs-later), the batch re-checks and the course trainer / location lists run once at the end. Same steps, same
-- checks, same result (rolled-back hosted probe on SLIT-2026-0291: 3.8 s + 1.2 s, application Completed, Qualification In Progress).
-- rules-register: none speed only, same steps and checks (INDUCTION-NO-INPROGRESS unchanged)

CREATE OR REPLACE FUNCTION public.qualification_start_due(p_enrolment uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; n integer := 0; v_from date; v_outer boolean; v_batch uuid; v_course text; v_courses text[] := '{}';
begin
  -- INDUCTION-NO-INPROGRESS (owner 2026-12-17): Tentative until the induction is recorded, then In Progress at once whatever its start date
  -- (no daily start); the official start date stays the course start (qualification_start_on); the batch is required.
  -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
  -- INDUCTION-START-FAST: placement the fast way, as student_place (unless a caller already deferred them)
  v_outer := coalesce(current_setting('lms.soft_sync_defer', true), '') = 'on';
  if not v_outer then
    perform set_config('lms.prereq_sync_later', 'on', true); -- kept to the end of the transaction, so a sync at commit is queued too
    perform set_config('lms.links_defer', 'on', true);
    perform set_config('lms.soft_sync_defer', 'on', true); perform set_config('lms.soft_sync_ids', '', true);
  end if;
  for r in select e.id, e.course_id, public.qualification_start_on(e.id) s from public.intake_enrolments e
          -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
            where e.status = 'tentative' and e.archived_at is null and (p_enrolment is null or e.id = p_enrolment)
              and e.application_id is not null
              and exists (select 1 from public.application_inductions i where i.application_id = e.application_id) loop
    v_from := nullif(current_setting('qualification.effective_on', true), '');
    perform set_config('qualification.system', 'on', true);
    perform set_config('qualification.reason', 'Induction completed', true);
    perform set_config('qualification.effective_on', coalesce(r.s, public.course_intake_today())::text, true);
    -- rule-policy: technical induction-no-inprogress 2026-12-17 owner (INDUCTION-NO-INPROGRESS): fixed rule in fixedRules.ts; no configurable value.
    update public.intake_enrolments set status = 'active' where id = r.id;
    if not exists (select 1 from public.batch_students bs where bs.enrolment_id = r.id and bs.archived_at is null) then
      raise exception 'no batch could be given to the student in its intake (add a batch to the intake, or place the student)' using errcode = '23514';
    end if;
    perform set_config('qualification.effective_on', coalesce(v_from::text, ''), true);
    perform set_config('qualification.reason', '', true);
    perform set_config('qualification.system', '', true);
    if r.course_id is not null and not (r.course_id = any(v_courses)) then v_courses := v_courses || r.course_id; end if;
    n := n + 1;
  end loop;
  if not v_outer then
    perform set_config('lms.soft_sync_defer', '', true);
    for v_batch in select distinct x::uuid from unnest(string_to_array(current_setting('lms.soft_sync_ids', true), ',')) x where x <> '' loop
      perform public.batch_soft_sync(v_batch);
    end loop;
    perform set_config('lms.soft_sync_ids', '', true);
    perform set_config('lms.links_defer', '', true);
    foreach v_course in array v_courses loop
      perform public.course_trainers_refresh(v_course);
      perform public.course_locations_refresh(v_course);
    end loop;
  end if;
  return n;
end $function$;
