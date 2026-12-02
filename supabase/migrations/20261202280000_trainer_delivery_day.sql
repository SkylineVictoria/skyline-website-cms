-- TRAINER-DELIVERY-DAY (owner 2026-12-02: "add this view also for the trainer, daily"): the trainer's own classes, today and the last 14 days
-- (from the delivered-hours rule's start), each with Punch in (class_done) or when it was delivered. Read only; class_done does the marking.
begin;

create or replace function public.trainer_delivery_day() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_me uuid := public.asm_trainer_profile(); v_now timestamp := (now() at time zone public.institution_tz());
  v_from date := greatest((select (active_from at time zone public.institution_tz())::date from public.unit_delivery_settings), (now() at time zone public.institution_tz())::date - 14);
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if v_me is null then return jsonb_build_object('trainer', false, 'classes', '[]'::jsonb); end if;
  -- rule-policy: technical class-delivery 2026-12-02 owner (TRAINER-DELIVERY-DAY): the trainer's classes of today and the last 14 days; fixed, no configurable value.
  return jsonb_build_object('trainer', true, 'today', v_now::date, 'classes', coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'date', s.session_date, 'start', to_char(s.start_time, 'HH24:MI'), 'end', to_char(s.end_time, 'HH24:MI'),
      'hours', public.session_hours(s.start_time, s.end_time), 'unit', cu.code, 'unitName', cu.name,
      'batch', coalesce(b.name, b.code), 'room', r.name,
      'done', d.session_id is not null and d.undone_at is null, 'doneAt', case when d.undone_at is null then d.done_at end,
      'canMark', (s.session_date + s.start_time) <= v_now and (d.session_id is null or d.undone_at is not null))
      order by s.session_date desc, s.start_time)
    from public.class_sessions s
    join public.cms_course_units cu on cu.id = s.unit_id
    left join public.intake_batches b on b.id = s.batch_id
    left join public.classrooms r on r.id = s.room_id
    left join public.class_session_delivery d on d.session_id = s.id
    where s.session_date between v_from and v_now::date and s.status <> 'cancelled'
      and v_me = any(public.session_trainer_ids(s.trainer_id, s.intake_id, s.unit_id))), '[]'::jsonb));
end $$;
revoke all on function public.trainer_delivery_day() from public, anon;
grant execute on function public.trainer_delivery_day() to authenticated;

commit;
