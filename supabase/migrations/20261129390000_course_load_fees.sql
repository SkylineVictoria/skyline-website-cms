-- CONTINUOUS-ENROLMENT 6.3 FEES (owner 2026-11-29: "go"; chosen: a course price plus an optional CoE / VoE price; BSB80120 keeps both,
-- $14,000 course price and $15,000 for VoE students). Fees already follow the student's study load: the VoE / CoE price is the fee lines
-- of the course's bridge intake of that load (6.2a), and offer letters and totals take the application's intake, which is that bridge.
-- Only the place to edit them was the Intakes screen being retired. Nothing is converted.
--   * course_load_fees(course): for each bridge intake of the course (ongoing, open, CoE / VoE) its study load, intake id, whether it has
--     its own price and its fee lines (rto_fee_items_json), for the course's Fees step. Saving stays rto_admin('intake_fees_save') (RTO
--     Managers; an empty list goes back to the course price).
begin;

create or replace function public.course_load_fees(p_course text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'CMS staff access required' using errcode = '42501'; end if;
  -- rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): the CoE / VoE price is the bridge intake's fee lines; fixed, no configurable value.
  return coalesce((select jsonb_agg(jsonb_build_object('load', i.study_load, 'intakeId', i.id, 'name', coalesce(nullif(btrim(i.name), ''), i.study_load),
      'hasOwnPrice', exists (select 1 from public.course_fee_items f where f.course_id = p_course and f.intake_id = i.id),
      'items', public.rto_fee_items_json(p_course, i.id)) order by i.study_load desc, i.created_at)
    from public.course_intakes i
   where i.course_id = p_course and i.ongoing and i.is_active and i.archived_at is null and coalesce(i.status, 'open') = 'open'
     and i.study_load in ('coe', 'voe')), '[]'::jsonb);
end $$;
revoke all on function public.course_load_fees(text) from public, anon;
grant execute on function public.course_load_fees(text) to authenticated;

commit;
