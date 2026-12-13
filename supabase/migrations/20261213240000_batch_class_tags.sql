-- BATCH-CLASS-TAGS (owner, 2026-12-13: the approved batch reschedule screen, "Moved from Thu 18" / "Room swapped" tags on a class).
-- batch_drawer's classes gain movedFrom (the date the class had before it was first moved, null when it is back on it or never moved)
-- and swapped ('room', 'trainer' or 'both' when a change gave the class another room / trainer). Read from the logs the moves already
-- write: lms_audit_log 'class_changed' (batch drawer edits) and class_session_changes (class reschedule, one time / from here on).
-- Read-only; nothing is written. No AVETMISS impact (no NAT source column).

create or replace function public.batch_class_tag(p_session uuid, p_date date)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  -- rule-policy: technical batch-class-tags 2026-12-13 owner (BATCH-CLASS-TAGS): tags from the change logs; no configurable value.
  with ch as (
    select l.at, nullif(l.before->>'date', '')::date od, nullif(l.after->>'date', '')::date nd,
           (l.before->>'room') is distinct from (l.after->>'room') rm, (l.before->>'trainer') is distinct from (l.after->>'trainer') tr
      from public.lms_audit_log l
     where l.entity = 'class' and l.entity_id = p_session::text and l.action = 'class_changed'
    union all
    select c.at, nullif(c.old->>'date', '')::date, nullif(c.new->>'date', '')::date,
           c.kind = 'room' or (c.new ? 'roomId' and (c.old->>'roomId') is distinct from (c.new->>'roomId')),
           c.kind = 'trainer' or (c.new ? 'trainerId' and (c.old->>'trainerId') is distinct from (c.new->>'trainerId'))
      from public.class_session_changes c
     where c.session_id = p_session and c.kind in ('moved', 'trainer', 'room')
  )
  select jsonb_build_object(
    'movedFrom', (select x.od from ch x where x.od is not null and x.nd is not null and x.od <> x.nd and x.od <> p_date order by x.at limit 1),
    'swapped', case when bool_or(rm) and bool_or(tr) then 'both' when bool_or(rm) then 'room' when bool_or(tr) then 'trainer' end)
    from ch;
$$;
revoke all on function public.batch_class_tag(uuid, date) from public, anon, authenticated;

do $patch$
declare d text; a text := $a$'past', s.session_date < v_today,$a$;
begin
 d := pg_get_functiondef('public.batch_drawer(uuid)'::regprocedure);
 if position(a in d) = 0 then raise exception 'batch_drawer: anchor not found'; end if;
 d := replace(d, a, a || $b$ 'tag', public.batch_class_tag(s.id, s.session_date),$b$);
 execute d;
end $patch$;
