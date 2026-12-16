-- BATCH-CLASS-TAG-ORDER (2026-12-16): continuous_enrolment case 40 ("moved back to its date: no movedFrom") failed in 2 of 3 runs.
-- Cause: the test moves a class a day and back in one transaction, so both lms_audit_log rows carry the same "at" (now()), and
-- batch_class_tag picked the earliest change with "order by at limit 1": either row, at random. The tie is now broken by the log's own
-- order (source table, then id), so movedFrom is always the class's first date. Read-only function; no data changes.
do $g$ begin
  if md5(pg_get_functiondef('public.batch_class_tag(uuid,date)'::regprocedure)) <> 'db77f880afa123cea57ee7b8fa088d93' then
    raise exception 'migration guard: public.batch_class_tag(uuid,date) changed since this migration was written';
  end if;
end $g$;

CREATE OR REPLACE FUNCTION public.batch_class_tag(p_session uuid, p_date date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- rule-policy: technical batch-class-tags 2026-12-13 owner (BATCH-CLASS-TAGS): tags from the change logs; no configurable value.
  -- BATCH-CLASS-TAG-ORDER (2026-12-16): two changes of one class written in the same transaction share their time (now()); the log's own
  -- order (id) breaks the tie, so "moved from" is always the class's first date.
  with ch as (
    select l.at, l.id, 1 src, nullif(l.before->>'date', '')::date od, nullif(l.after->>'date', '')::date nd,
           (l.before->>'room') is distinct from (l.after->>'room') rm, (l.before->>'trainer') is distinct from (l.after->>'trainer') tr
      from public.lms_audit_log l
     where l.entity = 'class' and l.entity_id = p_session::text and l.action = 'class_changed'
    union all
    select c.at, c.id, 2, nullif(c.old->>'date', '')::date, nullif(c.new->>'date', '')::date,
           c.kind = 'room' or (c.new ? 'roomId' and (c.old->>'roomId') is distinct from (c.new->>'roomId')),
           c.kind = 'trainer' or (c.new ? 'trainerId' and (c.old->>'trainerId') is distinct from (c.new->>'trainerId'))
      from public.class_session_changes c
     where c.session_id = p_session and c.kind in ('moved', 'trainer', 'room')
  )
  select jsonb_build_object(
    'movedFrom', nullif((select x.od from ch x where x.od is not null and x.nd is not null and x.od <> x.nd order by x.at, x.src, x.id limit 1), p_date),
    'swapped', case when bool_or(rm) and bool_or(tr) then 'both' when bool_or(rm) then 'room' when bool_or(tr) then 'trainer' end,
    -- PREREQ-BACKUP-HOURS: a backup class given at placement, with the holidays / breaks it makes up for ('' when none was found)
    'backup', (select coalesce(l.after->>'lost', '') from public.lms_audit_log l
                where l.entity = 'class' and l.entity_id = p_session::text and l.action = 'backup_class_added' order by l.at desc limit 1))
    from ch;
$function$;
