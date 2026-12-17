-- MOVE-LIST-INACTIVE (owner 2026-12-17): the Move list shows inactive batches too; moving a student in switches the batch on.
-- SUSPEND-RELEASES (owner 2026-12-17): only In Progress and Deferred students stay in a batch; Suspended releases places, units, room and trainer;
-- a student back from Suspended is placed again by an Admin.
insert into backup.function_defs(name, reason, def)
select p.oid::regprocedure::text, 'before MOVE-LIST-INACTIVE / SUSPEND-RELEASES 2026-12-17', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('batch_change_options', 'qualification_cancel_release', 'batch_off_when_empty', 'batch_has_students', 'intake_enrolments_batch_sync');

do $mig$
declare d text; d0 text;
begin
 d := pg_get_functiondef('public.batch_change_options(uuid)'::regprocedure); d0 := d;
 d := replace(d, $a$  where x.id <> b.id and x.archived_at is null and coalesce(x.is_active, true) and (x.held_at is null or coalesce(x.waiting_students, false))$a$,
  $b$  -- rule-policy: technical move-list-inactive 2026-12-17 owner (MOVE-LIST-INACTIVE): inactive batches are listed; the move switches them on; no configurable value.
  where x.id <> b.id and x.archived_at is null$b$);
 if d = d0 then raise exception 'batch_change_options: filter not found'; end if;
 d0 := d;
 d := replace(d, $a$    and exists (select 1 from public.intake_batch_units u where u.batch_id = x.id and u.end_date >= current_date)), '[]'::jsonb);$a$,
  $b$    and (not (coalesce(x.is_active, true) and (x.held_at is null or coalesce(x.waiting_students, false)))
         or exists (select 1 from public.intake_batch_units u where u.batch_id = x.id and u.end_date >= current_date))), '[]'::jsonb);$b$);
 if d = d0 then raise exception 'batch_change_options: units filter not found'; end if;
 d0 := d;
 d := replace(d, $a$    'waiting', coalesce(x.waiting_students, false), 'staffReady', public.batch_staff_ready(x.id),$a$,
  $b$    'waiting', coalesce(x.waiting_students, false), 'staffReady', public.batch_staff_ready(x.id),
    -- MOVE-LIST-INACTIVE: an inactive batch is switched on by the move; with no trainer and room on its class times, the Move step asks for them (p_week)
    'active', coalesce(x.is_active, true) and (x.held_at is null or coalesce(x.waiting_students, false)),
    'needsClassTimes', not (coalesce(x.is_active, true) and (x.held_at is null or coalesce(x.waiting_students, false))) and not public.batch_staff_ready(x.id),$b$);
 if d = d0 then raise exception 'batch_change_options: fields not found'; end if;
 d0 := d;
 d := replace(d, $a$   order by x.created_at)$a$, $b$   order by (coalesce(x.is_active, true) and (x.held_at is null or coalesce(x.waiting_students, false))) desc, x.created_at)$b$);
 if d = d0 then raise exception 'batch_change_options: order not found'; end if;
 execute d;

 d := pg_get_functiondef('public.batch_off_when_empty(uuid)'::regprocedure); d0 := d;
 d := replace(d, $a$e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'suspended', 'completed'))$a$,
  $b$e.home_cohort_id = b.id and e.status in ('tentative', 'active', 'deferred', 'completed')) -- SUSPEND-RELEASES: a Suspended student keeps no batch on$b$);
 if d = d0 then raise exception 'batch_off_when_empty: home check not found'; end if;
 execute d;

 d := pg_get_functiondef('public.batch_has_students(uuid)'::regprocedure); d0 := d;
 d := replace(d, $a$e.status in ('tentative', 'active', 'deferred', 'suspended'));$a$,
  $b$e.status in ('tentative', 'active', 'deferred')); -- SUSPEND-RELEASES (owner 2026-12-17): a Suspended student holds no batch$b$);
 if d = d0 then raise exception 'batch_has_students: status list not found'; end if;
 execute d;

 d := pg_get_functiondef('public.intake_enrolments_batch_sync()'::regprocedure); d0 := d;
 d := replace(d, $a$  if new.status = 'active' and new.intake_id is not null$a$,
  $b$  -- rule-policy: technical suspend-releases 2026-12-17 owner (SUSPEND-RELEASES): a student back from Suspended was released from every batch; an Admin places them again (no automatic placement); no configurable value.
  if tg_op = 'UPDATE' and old.status = 'suspended' and new.status = 'active' then return null; end if;
  if new.status = 'active' and new.intake_id is not null$b$);
 if d = d0 then raise exception 'intake_enrolments_batch_sync: active branch not found'; end if;
 execute d;
end $mig$;

create or replace function public.qualification_cancel_release()
 returns trigger language plpgsql security definer set search_path to 'public'
as $f$
begin
  -- rule-policy: technical qualification-cancel-release 2026-12-05 owner (QUALIFICATION-CANCEL-RELEASE): a Cancelled Qualification holds no batch place; no configurable value.
  if new.status = 'withdrawn' and old.status is distinct from 'withdrawn' then
    perform public.qualification_release_places(new.id, 'Released: Qualification Cancelled' || coalesce(' (' || nullif(btrim(new.status_reason), '') || ')', ''));
  -- rule-policy: technical suspend-releases 2026-12-17 owner (SUSPEND-RELEASES): only In Progress and Deferred stay in a batch; a Suspended student's places, units, room and trainer are released; no configurable value.
  elsif new.status = 'suspended' and old.status is distinct from 'suspended' then
    perform public.qualification_release_places(new.id, 'Released: Qualification Suspended' || coalesce(' (' || nullif(btrim(new.status_reason), '') || ')', ''));
  end if;
  return null;
end $f$;