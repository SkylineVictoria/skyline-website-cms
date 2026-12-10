-- DEFERRAL-RETURN-AT-UNIT-START (owner, 2026-12-04: "Back on must be the start date of the next unit: a student can't come back in the
-- middle of a unit"). A deferral request (staff or the student) can only come back on a day one of the student's own units starts after the
-- deferral begins: the start date of a unit batch they have an active place in, for a unit not yet competent or recognised.
--  * deferral_return_options(enrolment, from): those days, each with the units starting then (internal).
--  * qualification_deferral_return_options (staff) / portal_deferral_return_options (the student, own enrolment): the list for the popups.
--  * qualification_deferral_request_core refuses any other return date.
-- Nothing is written by these functions; nothing reportable changes.

create or replace function public.deferral_return_options(p_enrolment uuid, p_from date) returns jsonb
language sql stable security definer set search_path = public as $$
 -- rule-policy: technical deferral-return-at-unit-start 2026-12-04 owner (DEFERRAL-RETURN-AT-UNIT-START): a deferred student comes back on the day one of their units starts; no configurable value.
 select coalesce(jsonb_agg(t.x order by t.d), '[]'::jsonb) from (
   select ub.start_date d, jsonb_build_object('date', ub.start_date,
     'units', jsonb_agg(jsonb_build_object('code', cu.code, 'name', cu.name, 'batchType', ub.batch_type) order by cu.code)) x
   from public.batch_allocations a
   join public.intake_batch_units ub on ub.id = a.batch_id
   join public.intake_enrolments e on e.id = a.enrolment_id
   left join public.cms_course_units cu on cu.id = ub.unit_id
   where a.enrolment_id = p_enrolment and a.allocation_status = 'active' and coalesce(ub.status, '') <> 'cancelled'
     and p_from is not null and ub.start_date > p_from
     and not public.student_unit_satisfied(e.student_id, e.course_id, ub.unit_id)
   group by ub.start_date) t;
$$;
revoke all on function public.deferral_return_options(uuid, date) from public, anon, authenticated;

create or replace function public.qualification_deferral_return_options(p_enrolment uuid, p_from date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not public.cms_is_staff() then raise exception 'Staff only' using errcode = '42501'; end if;
 return public.deferral_return_options(p_enrolment, p_from);
end $$;
revoke all on function public.qualification_deferral_return_options(uuid, date) from public, anon;
grant execute on function public.qualification_deferral_return_options(uuid, date) to authenticated;

create or replace function public.portal_deferral_return_options(p_enrolment uuid, p_from date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
 if not exists (select 1 from public.intake_enrolments e where e.id = p_enrolment and e.student_id = public.portal_student_id() and e.archived_at is null) then
  raise exception 'Qualification not found' using errcode = 'P0002';
 end if;
 return public.deferral_return_options(p_enrolment, p_from);
end $$;
revoke all on function public.portal_deferral_return_options(uuid, date) from public, anon;
grant execute on function public.portal_deferral_return_options(uuid, date) to authenticated;

do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.qualification_deferral_request_core(uuid,date,date,text,text,uuid,text)'::regprocedure);
 a := $a$ insert into public.qualification_deferral_requests(enrolment_id, effective_on, resume_date, reason, note, evidence_document_id, requested_via)$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'deferral request anchor: %', n; end if;
 d := replace(d, a, $r$ -- DEFERRAL-RETURN-AT-UNIT-START: back on the day one of the student's units starts
 if not exists (select 1 from jsonb_array_elements(public.deferral_return_options(e.id, p_effective)) o where (o->>'date')::date = p_resume) then
  raise exception 'Choose a "Back on" date when one of the units starts: a student comes back at the start of a unit, not in the middle of one.' using errcode = '22023';
 end if;
$r$ || a);
 execute d;
end $p$;
