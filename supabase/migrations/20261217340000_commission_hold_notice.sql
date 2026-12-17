-- COMMISSION-HOLD-VISIBLE (owner 2026-12-18): "Commission on hold: decision needed" shows on the student's plan, payments and commission
-- screens as soon as a payment is received for an agent-brought Qualification whose commission is held (Standard 4 check not settled),
-- not only once a payment is reconciled and a commission line exists. Display only: the hold rule itself (acm_regulatory_outcome, rule
-- NC-STD4-ONSHORE-TRANSFER) is unchanged. It reads the outcome the same way the Commissions › enrolment screen does
-- (acm_enrolment_commission), which records the engine's current view when it changes.
-- rules-register: none display only, the commission hold rule is unchanged (owner is checking it with compliance)

create or replace function public.acm_commission_hold(p_student uuid, p_enrolment uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e record; reg jsonb; v_out jsonb := '[]'::jsonb;
begin
  -- finance roles only (the same check as every Commissions screen); other staff see no notice rather than an error
  if not public.acm_is_staff() or (p_student is null and p_enrolment is null) then return v_out; end if;
  for e in
    select ie.id, ie.application_id from public.intake_enrolments ie
     where (p_student is null or ie.student_id = p_student) and (p_enrolment is null or ie.id = p_enrolment)
       and exists (select 1 from public.acm_attributions t join public.agencies a on a.id = t.agency_id
                    where t.application_id = ie.application_id and t.ended_at is null and not coalesce(a.is_direct, false))
       and exists (select 1 from public.payments p
                    -- rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
                    where p.status = 'paid' and (p.application_id = ie.application_id or (p.application_id is null and p.student_id = ie.student_id)))
  loop
    reg := public.acm_regulatory_outcome(e.id);
    if reg->>'result' in ('pending', 'prohibited') then
      -- rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
      v_out := v_out || jsonb_build_object('enrolmentId', e.id, 'result', reg->>'result',
        'reason', (select string_agg(x->>'reason', '; ') from jsonb_array_elements(reg->'assessments') x where x->>'outcome' in ('hold', 'prohibited')));
    end if;
  end loop;
  return v_out;
end $$;

revoke all on function public.acm_commission_hold(uuid, uuid) from public, anon;
grant execute on function public.acm_commission_hold(uuid, uuid) to authenticated, service_role;
-- rule-policy: technical commission-hold-visible 2026-12-18 owner (COMMISSION-HOLD-VISIBLE): display of the existing commission hold; the rule is unchanged.
comment on function public.acm_commission_hold(uuid, uuid) is 'COMMISSION-HOLD-VISIBLE: the student''s agent-brought Qualifications with a payment received whose commission is held or prohibited (finance roles; display only).';
