-- INITIAL-FEES fix (2026-12-11, found by the offer-signing e2e): an application course may store the course's slug (e.g. SLIT-2026-0080's
-- "msf...-certificate-iii-in-glass-and-glazing"); initial_fee_amounts joined cms_courses by id only, so such an application got no initial-fees
-- invoice at acceptance. It now resolves the course like the letter's values (course_resolve_id); the invoice carries the resolved course id
-- (as the Qualification does, so the invoice joins it at CoE / VoE). Hosted had no slug rows and no acceptance since 20261211240000: nothing to backfill.
begin;
create or replace function public.initial_fee_amounts(p_application uuid)
returns table(course_id text, code text, enrol_cents bigint, enrol_gst bigint, material_cents bigint, material_gst bigint, enrol_label text)
language plpgsql stable security definer set search_path = public as $$
declare ac record; v_scope uuid;
begin
  -- an application course may hold the course's slug (or code): resolved like the letter's values (course_resolve_id)
  for ac in select c.id as course_id, x.intake_id, c.code from public.enrollment_application_courses x join public.cms_courses c on c.id = public.course_resolve_id(x.course_id)
             where x.application_id = p_application order by x.created_at, x.id loop
    v_scope := case when ac.intake_id is not null and exists (select 1 from public.course_fee_items f where f.intake_id = ac.intake_id) then ac.intake_id end;
    select coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type in ('application', 'enrolment')), 0),
           coalesce(sum(public.course_fee_item_total_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           coalesce(sum(public.course_fee_item_gst_cents(f.amount_cents, f.gst_treatment)) filter (where f.item_type = 'material'), 0),
           (array_agg(f.label order by f.sort) filter (where f.item_type in ('application', 'enrolment')))[1]
      into enrol_cents, enrol_gst, material_cents, material_gst, enrol_label
    from public.course_fee_items f where f.course_id = ac.course_id and f.intake_id is not distinct from v_scope;
    if coalesce(enrol_cents, 0) + coalesce(material_cents, 0) <= 0 then
      select round(coalesce(fs.enrolment_fee, 0) * 100)::bigint, round(coalesce(fs.material_fee, 0) * 100)::bigint into enrol_cents, material_cents
      from public.course_fee_setups fs where fs.course_id = ac.course_id and (fs.intake_id is null or fs.intake_id = ac.intake_id) order by fs.intake_id nulls last limit 1;
      enrol_gst := 0; material_gst := 0;
    end if;
    course_id := ac.course_id; code := ac.code; enrol_cents := coalesce(enrol_cents, 0); material_cents := coalesce(material_cents, 0);
    continue when enrol_cents + material_cents <= 0;
    return next;
  end loop;
end $$;
revoke all on function public.initial_fee_amounts(uuid) from public, anon, authenticated;
commit;
