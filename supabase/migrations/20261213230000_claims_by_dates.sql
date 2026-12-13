-- CLAIMS-BY-DATES (owner 2026-12-13: "Why it's shared", on the Regular batch's week with AALAP NAYAK / Room 8.1 marked "Shared: AUR30620
-- CoE Prerequisite batch has this trainer Tue 9am-1pm"). batch_week_claims marked a trainer / room as shared whenever another live batch
-- used it at the same weekday and time, without looking at dates: the PreReq run (18 Dec 2026 - 12 Feb 2027) and the Regular batch that
-- starts after it (15 Feb 2027) never meet, yet every box showed "Shared". Another batch now counts only when its dates overlap this batch's
-- dates (its planned / open units, or, for a batch without units yet, from today on, as before).
-- rule-policy: technical claims-by-dates 2026-12-13 owner (CLAIMS-BY-DATES): a batch shares a trainer / room only with batches whose dates overlap; no configurable value.
CREATE OR REPLACE FUNCTION public.batch_week_claims(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_today date := (now() at time zone public.institution_tz())::date; v_lo date; v_hi date;
begin
 if not coalesce(public.batch_admin(), false) then raise exception 'Only an Admin or RTO Manager can plan batches.' using errcode = '42501'; end if;
 -- this batch's dates (its planned / open units); none yet: from today, open-ended
 select min(u.start_date), max(u.end_date) into v_lo, v_hi from public.intake_batch_units u
  where u.batch_id = p_batch and u.status in ('planned', 'open') and u.end_date >= v_today;
 v_lo := greatest(coalesce(v_lo, v_today), v_today);
 return coalesce((select jsonb_agg(distinct jsonb_build_object('kind', c.kind, 'id', c.rid, 'weekday', c.wd, 'start', to_char(c.s, 'HH24:MI'),
     'end', to_char(c.e, 'HH24:MI'), 'batchId', b.id, 'batch', b.name))
  from (
   select 't' kind, t.trainer_id rid, t.batch_id, t.weekday::int wd, t.start_time s, t.end_time e, null::date d from public.batch_week_times t where t.trainer_id is not null
   union all select 'r', t.room_id, t.batch_id, t.weekday::int, t.start_time, t.end_time, null from public.batch_week_times t where t.room_id is not null
   union all select 't', t.trainer_id, t.batch_id, t.weekday::int, t.start_time, t.end_time, null from public.intake_class_times t where t.trainer_id is not null and t.batch_id is not null
   union all select 'r', t.room_id, t.batch_id, t.weekday::int, t.start_time, t.end_time, null from public.intake_class_times t where t.room_id is not null and t.batch_id is not null
   union all select 't', (h.session->>'trainer_id')::uuid, h.batch_id, extract(isodow from h.session_date)::int, (h.session->>'start_time')::time, (h.session->>'end_time')::time, h.session_date
     from public.class_sessions_on_hold h where h.session_date >= v_today and nullif(h.session->>'trainer_id', '') is not null
   union all select 'r', (h.session->>'room_id')::uuid, h.batch_id, extract(isodow from h.session_date)::int, (h.session->>'start_time')::time, (h.session->>'end_time')::time, h.session_date
     from public.class_sessions_on_hold h where h.session_date >= v_today and nullif(h.session->>'room_id', '') is not null
  ) c
  join public.intake_batches b on b.id = c.batch_id and b.id <> p_batch and b.archived_at is null
  where c.e > c.s
    -- a class on hold counts on its own date; a weekly pattern counts when the other batch's units overlap this batch's dates
    and (case when c.d is not null then c.d >= v_lo and (v_hi is null or c.d <= v_hi)
         else (coalesce(b.waiting_students, false) and not exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status in ('planned', 'open')))
           or exists (select 1 from public.intake_batch_units u where u.batch_id = b.id and u.status in ('planned', 'open') and u.end_date >= v_lo
                        and (v_hi is null or u.start_date <= v_hi)) end)), '[]'::jsonb);
end $function$;
