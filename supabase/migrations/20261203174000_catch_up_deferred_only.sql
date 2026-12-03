-- CATCH-UP-DEFERRED-ONLY (owner, 2026-12-03: "catch-up batches are allowed only for a student who was deferred; the student can't resume
-- the normal batch in the middle of a unit (they rejoin at the next unit's start, Return wizard) and finish the missed hours in a
-- catch-up batch; a catch-up batch is separate for each student and carries the student's name; when its hours are delivered and the
-- assessment is over it goes inactive and the unit is finished"; chose "Deferred only", "Hours + final result", "Keep, rename to rule").
--  * catch_up_eligible(enrolment, unit): null when the student has a deferral (enrolment_pauses kind deferral) and missed classes of that
--    unit during a pause (catch_up_need missed); else the reason. catch_up_assign (used by catch_up_week_create, catch_up_place,
--    catch_up_consolidate) refuses an ineligible unit, so every per-student catch-up path checks it.
--  * A catch-up batch is made only for one student: catch_up_batch_create, catch_up_batch_unit_add and cohort_add_member (into a catch-up
--    batch) are refused unless called from a per-student path (catch_up_week_create, catch_up_place, catch_up_consolidate,
--    enrolment_return_complete set rto.catch_up_for). The + Batch "Catch-up" and "Add a unit" screens no longer make them.
--  * catch_up_batch_finished(batch): every unit's catch-up hours delivered (delivery_unit) and every student's result final (an outcome
--    other than 70 / 85 / 90); catch_up_finished_ids() lists them; catch_up_close_finished() makes a finished one inactive and releases its
--    later classes that were not held (cancelled, reason "Catch-up finished").
--  * The existing catch-up batches with one student and no rule name are renamed Student_Catchup_Units (classes and members kept).

create or replace function public.catch_up_eligible(p_enrolment uuid, p_unit text)
returns text language plpgsql stable security definer set search_path = public as $f$
declare v_code text := (select code from public.cms_course_units where id = p_unit);
begin
 -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): only a deferred student's missed units; no configurable value.
 if not exists (select 1 from public.enrolment_pauses p where p.enrolment_id = p_enrolment and p.kind = 'deferral') then
  return 'A catch-up batch is only for a deferred student: this student has not been deferred.';
 end if;
 -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
 if coalesce((public.catch_up_need(p_enrolment, p_unit)->>'missed')::boolean, false) is not true then
  return format('%s was not missed during the deferral: the student takes it in the Regular batch.', coalesce(v_code, 'This unit'));
 end if;
 return null;
end $f$;
revoke all on function public.catch_up_eligible(uuid, text) from public, anon;
grant execute on function public.catch_up_eligible(uuid, text) to authenticated;

create or replace function public.catch_up_batch_finished(p_batch uuid)
returns boolean language sql stable security definer set search_path = public as $f$
 -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): finished = hours delivered and every result final (not 70 / 85 / 90); no configurable value.
 select exists (select 1 from public.intake_batches k where k.id = p_batch and k.cohort_type = 'catch_up')
   and exists (select 1 from public.intake_batch_units u where u.batch_id = p_batch and u.status <> 'cancelled')
   and not exists (
    -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
    select 1 from public.intake_batch_units u where u.batch_id = p_batch and u.status <> 'cancelled' and (
      -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
      coalesce((public.delivery_unit(u.id)->>'delivered')::numeric, 0) < coalesce(public.catch_up_unit_hours_needed(u.id), 0)
      -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
      or exists (select 1 from public.batch_students m join public.intake_enrolments e on e.id = m.enrolment_id
                  where m.batch_id = p_batch and m.unit_id = u.unit_id and m.archived_at is null
                    and not exists (select 1 from public.lms_unit_students x where x.student_id = e.student_id and x.unit_id = u.unit_id
                                     and x.outcome_code is not null and x.outcome_code not in ('70', '85', '90')))));
$f$;
revoke all on function public.catch_up_batch_finished(uuid) from public, anon;
grant execute on function public.catch_up_batch_finished(uuid) to authenticated;

create or replace function public.catch_up_finished_ids()
returns jsonb language plpgsql stable security definer set search_path = public as $f$
begin
 if not public.batch_admin() then return '[]'::jsonb; end if;
 return coalesce((select jsonb_agg(k.id) from public.intake_batches k where k.cohort_type = 'catch_up' and k.archived_at is null and public.catch_up_batch_finished(k.id)), '[]'::jsonb);
end $f$;
revoke all on function public.catch_up_finished_ids() from public, anon;
grant execute on function public.catch_up_finished_ids() to authenticated;

create or replace function public.catch_up_close_finished()
returns jsonb language plpgsql security definer set search_path = public as $f$
declare k record; v_n integer := 0; v_c integer := 0; v_x integer;
begin
 if not public.batch_admin() then return jsonb_build_object('closed', 0, 'released', 0); end if;
 for k in select b.id from public.intake_batches b where b.cohort_type = 'catch_up' and b.archived_at is null and coalesce(b.is_active, true)
            and public.catch_up_batch_finished(b.id) for update loop
  with gone as (
   -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
   update public.class_sessions s set status = 'cancelled', needs_reschedule = false, reschedule_reason = 'Catch-up finished', updated_at = now(), updated_by = auth.uid()
    -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
    where s.batch_id = k.id and s.status = 'scheduled' and s.session_date > current_date
      and not exists (select 1 from public.class_session_delivery d where d.session_id = s.id)
      -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
      and not exists (select 1 from public.lms_attendance_register r where r.unit_batch_id = s.unit_batch_id and r.class_date = s.session_date)
   returning 1)
  select count(*) into v_x from gone;
  update public.intake_batches set is_active = false, updated_at = now() where id = k.id;
  perform public.lms_audit('catch_up_finished', 'cohort', k.id::text, null, null, jsonb_build_object('released', v_x));
  v_n := v_n + 1; v_c := v_c + v_x;
 end loop;
 return jsonb_build_object('closed', v_n, 'released', v_c);
end $f$;
revoke all on function public.catch_up_close_finished() from public, anon;
grant execute on function public.catch_up_close_finished() to authenticated;

do $p$
declare d text; a text; n integer; f text;
begin
 -- the per-student paths say so (rto.catch_up_for) right at their start
 foreach f in array array['public.catch_up_week_create(uuid,uuid,text[],date,jsonb)', 'public.catch_up_place(uuid,uuid,text,date,integer,time,time,uuid,uuid,boolean)',
   'public.catch_up_consolidate(uuid,uuid,text[],date,integer,time,time,uuid,uuid)', 'public.enrolment_return_complete(uuid,date,jsonb,uuid,text)'] loop
  d := pg_get_functiondef(f::regprocedure);
  if position(E'\nbegin\n' in d) = 0 then raise exception '% has no begin line', f; end if;
  d := regexp_replace(d, E'\nbegin\n', E'\nbegin\n perform set_config(''rto.catch_up_for'', ''on'', true); -- CATCH-UP-DEFERRED-ONLY: a per-student catch-up path\n');
  execute d;
 end loop;

 -- catch_up_assign: only a deferred student's missed unit
 d := pg_get_functiondef('public.catch_up_assign(uuid,uuid,text,date,date,jsonb)'::regprocedure);
 a := $a$ if public.student_unit_satisfied(e.student_id, e.course_id, p_unit) then raise exception '% is already competent or recognised for this student.', v_code using errcode = '22023'; end if;$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_assign anchor: %', n; end if;
 d := replace(d, a, a || $r$
 -- CATCH-UP-DEFERRED-ONLY: a catch-up is only for a unit a deferred student missed
 -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
 if public.catch_up_eligible(e.id, p_unit) is not null then raise exception '%', public.catch_up_eligible(e.id, p_unit) using errcode = '23514'; end if;$r$);
 execute d;

 -- catch_up_batch_create / catch_up_batch_unit_add / cohort_add_member (catch-up): only from a per-student path
 d := pg_get_functiondef('public.catch_up_batch_create(uuid,text)'::regprocedure);
 a := ' p_name := public.batch_unique_name(p_name); -- UNIQUE-BATCH-NAMES';
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_batch_create anchor: %', n; end if;
 d := replace(d, a, $r$ if coalesce(current_setting('rto.catch_up_for', true), '') <> 'on' then -- CATCH-UP-DEFERRED-ONLY
  raise exception 'A catch-up batch is made for one deferred student: open the student and use Change… on a missed unit, or Start return.' using errcode = '23514';
 end if;
$r$ || a);
 execute d;

 d := pg_get_functiondef('public.catch_up_batch_unit_add(uuid,text,date,date,jsonb)'::regprocedure);
 a := $a$ perform set_config('rto.catch_up_check', 'on', true);$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'catch_up_batch_unit_add anchor: %', n; end if;
 d := replace(d, a, $r$ if coalesce(current_setting('rto.catch_up_for', true), '') <> 'on' then -- CATCH-UP-DEFERRED-ONLY
  raise exception 'A catch-up batch belongs to one deferred student: its units come from the student''s missed units (Change… on the student, or Start return).' using errcode = '23514';
 end if;
$r$ || a);
 execute d;

 d := pg_get_functiondef('public.cohort_add_member(uuid,uuid,text,text,text)'::regprocedure);
 a := $a$ if not found then raise exception 'Cohort not found.' using errcode = 'P0002'; end if;$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'cohort_add_member anchor: %', n; end if;
 d := replace(d, a, a || $r$
 if c.cohort_type = 'catch_up' and coalesce(current_setting('rto.catch_up_for', true), '') <> 'on' then -- CATCH-UP-DEFERRED-ONLY
  raise exception 'A catch-up batch belongs to one deferred student: make the student''s own catch-up batch (Change… on a missed unit, or Start return).' using errcode = '23514';
 end if;$r$);
 execute d;
end $p$;

-- the existing catch-up batches with one student get the rule name Student_Catchup_Units (classes and members kept)
do $p$
declare k record; v_name text;
begin
 for k in select b.id, min(s.full_name) student, string_agg(distinct cu.code, '+') codes
            from public.intake_batches b
            join public.batch_students m on m.batch_id = b.id and m.archived_at is null
            join public.intake_enrolments e on e.id = m.enrolment_id
            join public.enrollment_students s on s.id = e.student_id
            left join public.cms_course_units cu on cu.id = m.unit_id
           where b.cohort_type = 'catch_up' and b.archived_at is null and coalesce(b.name, '') not like '%\_Catchup\_%'
           -- rule-policy: technical catch-up-deferred-only 2026-12-03 owner (CATCH-UP-DEFERRED-ONLY): owner-chosen catch-up rules (deferred only, one student, finished = hours + final result); no configurable value.
           group by b.id having count(distinct m.enrolment_id) = 1 loop
  v_name := public.batch_unique_name(left(coalesce(k.student, 'student') || '_Catchup_' || coalesce(k.codes, 'units'), 120), k.id);
  update public.intake_batches set name = v_name, updated_at = now() where id = k.id;
 end loop;
end $p$;
