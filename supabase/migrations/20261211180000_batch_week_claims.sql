-- SHARED-NOT-FREE (owner 2026-12-11: "batch 1 has the same allocation of Aalap as batch 2 and the calendar allows picking them; it should
-- show as shared, not free, once someone else is using that resource; when clicked show who else is using it; if someone else took it, it
-- must be gone"). A waiting batch's classes are held or soft, so the class clash checks never saw its planned trainer and room. This
-- lists, for a batch's week planner, every trainer / room another live batch has planned at a weekday and time: its saved week
-- (batch_week_times, intake_class_times of that batch) and its held classes from today. The planner shows them as taken by that batch.
-- rule-policy: technical shared-not-free 2026-12-11 owner (SHARED-NOT-FREE): display of other batches' planned resources; no configurable value.
create or replace function public.batch_week_claims(p_batch uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_today date := (now() at time zone public.institution_tz())::date;
begin
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can plan batches.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(distinct jsonb_build_object('kind', c.kind, 'id', c.rid, 'weekday', c.wd, 'start', to_char(c.s, 'HH24:MI'),
     'end', to_char(c.e, 'HH24:MI'), 'batchId', b.id, 'batch', b.name))
  from (
   select 't' kind, t.trainer_id rid, t.batch_id, t.weekday::int wd, t.start_time s, t.end_time e from public.batch_week_times t where t.trainer_id is not null
   union all select 'r', t.room_id, t.batch_id, t.weekday::int, t.start_time, t.end_time from public.batch_week_times t where t.room_id is not null
   union all select 't', t.trainer_id, t.batch_id, t.weekday::int, t.start_time, t.end_time from public.intake_class_times t where t.trainer_id is not null and t.batch_id is not null
   union all select 'r', t.room_id, t.batch_id, t.weekday::int, t.start_time, t.end_time from public.intake_class_times t where t.room_id is not null and t.batch_id is not null
   union all select 't', (h.session->>'trainer_id')::uuid, h.batch_id, extract(isodow from h.session_date)::int, (h.session->>'start_time')::time, (h.session->>'end_time')::time
     from public.class_sessions_on_hold h where h.session_date >= v_today and nullif(h.session->>'trainer_id', '') is not null
   union all select 'r', (h.session->>'room_id')::uuid, h.batch_id, extract(isodow from h.session_date)::int, (h.session->>'start_time')::time, (h.session->>'end_time')::time
     from public.class_sessions_on_hold h where h.session_date >= v_today and nullif(h.session->>'room_id', '') is not null
  ) c
  join public.intake_batches b on b.id = c.batch_id and b.id <> p_batch and b.archived_at is null
  where c.e > c.s
    and (coalesce(b.waiting_students, false) or exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status in ('planned', 'open') and u.end_date >= v_today))), '[]'::jsonb);
end $function$;
revoke all on function public.batch_week_claims(uuid) from public, anon;
grant execute on function public.batch_week_claims(uuid) to authenticated;
