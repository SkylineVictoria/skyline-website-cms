-- PLAN-NO-APPROVAL (owner 2026-12-14: "dont put approval flow in creating course plz", on Finance › Plan library):
-- a library payment plan is active as soon as it is submitted ("Save and activate"); no RTO Manager / CEO approval step and no
-- approval email. Submitting still re-reads the course tuition and is refused while the schedule has an error; a new version replaces the
-- active one at once (the replaced version becomes inactive; student plans keep their own copy). Plans already waiting for approval are
-- activated and their open approvals cancelled.
-- rule-policy: technical plan-no-approval 2026-12-14 owner (PLAN-NO-APPROVAL): a submitted library plan is active at once; no configurable value.

do $$ begin
  if md5(pg_get_functiondef('public.payment_library_admin(text,jsonb)'::regprocedure)) <> 'f3a227e4b1369ededf1166ff0c3c5c4a'
     and to_regprocedure('public.payment_library_admin_rows(text, jsonb)') is null then
    raise exception 'payment_library_admin changed since this migration was written: re-read it first.';
  end if;
  if md5(pg_get_functiondef('public.finance_decided_plan_template(uuid,text,text,text)'::regprocedure)) <> 'df3447b33e7d0e43731b458b3031ea2f' then
    raise exception 'finance_decided_plan_template changed since this migration was written: re-read it first.';
  end if;
  if to_regprocedure('public.payment_library_admin_rows(text, jsonb)') is null then
    alter function public.payment_library_admin(text, jsonb) rename to payment_library_admin_rows;
  end if;
end $$;
revoke all on function public.payment_library_admin_rows(text, jsonb) from public, anon, authenticated;

/** Activates a library plan now (the outcome an approval used to give): the active version of its lineage is replaced. */
create or replace function public.payment_template_activate(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.finance_approvals set status = 'cancelled' where subject_type = 'plan_template' and subject_id = p_id and status in ('pending', 'waiting');
  perform public.finance_decided_plan_template(p_id, 'approve', 'approved', null);
end $$;
revoke all on function public.payment_template_activate(uuid) from public, anon, authenticated;

/** Finance › Plan library: as payment_library_admin_rows, except submit activates the plan at once (PLAN-NO-APPROVAL). */
create or replace function public.payment_library_admin(p_action text, p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb := coalesce(p_data, '{}'::jsonb); t public.payment_plan_templates; v_prev jsonb;
begin
  if p_action = 'submit' then
    perform public.finance_require(array['admin'], 'activate library plans');
    select * into t from public.payment_plan_templates where id = nullif(d->>'id', '')::uuid for update;
    if t.id is null then raise exception 'Plan not found.' using errcode = 'P0002'; end if;
    if t.status not in ('draft', 'returned', 'pending_rto', 'pending_ceo') then raise exception 'This plan is already %.', replace(t.status, '_', ' ') using errcode = '22023'; end if;
    update public.payment_plan_templates set fee_cents = public.payment_course_tuition_cents(t.course_id) where id = t.id returning * into t;
    v_prev := public.payment_template_preview(public.payment_template_def(t));
    if jsonb_array_length(v_prev->'errors') > 0 then raise exception '%', v_prev->'errors'->>0 using errcode = '22023'; end if;
    update public.payment_plan_templates set submitted_at = now(), submitted_by_name = public.payment_staff_name(), updated_at = now() where id = t.id;
    perform public.payment_template_activate(t.id);
    return public.payment_template_json(t.id, true);
  end if;
  return public.payment_library_admin_rows(p_action, d);
end $$;
revoke all on function public.payment_library_admin(text, jsonb) from public, anon;
grant execute on function public.payment_library_admin(text, jsonb) to authenticated;

-- Plans already waiting for approval are activated now.
do $$ declare r record; begin
  for r in select id from public.payment_plan_templates where status in ('pending_rto', 'pending_ceo') order by version loop
    perform public.payment_template_activate(r.id);
  end loop;
end $$;
