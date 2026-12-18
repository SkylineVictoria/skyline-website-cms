-- PLACES-ACTIVE-DEFERRED (owner 2026-12-18: "make sure student is assigned to batch only with active and deferred status").
-- Batch membership (batch_students, home batch) was already held to Active / Deferred (STUDENT-HOLDS-RESOURCES, 2026-12-11). The gaps:
-- 1. the scheduling engine placed a Tentative Qualification's units on insert ("Scheduling engine (enrolment confirmed)"): it now runs
--    only for an Active Qualification (a Tentative student is placed by Place student, which makes the Qualification Active);
-- 2. a unit place (batch_allocations active / suspended) had no status check at the end of the save: a constraint trigger, checked at
--    commit, refuses a place held by a Qualification that is not Active or Deferred (aXcelerate imports excepted, as for membership);
-- 3. a Qualification leaving Active / Deferred for any other status (Completed, Tentative) releases its batch places, as Cancelled and
--    Suspended already did (qualification_release_places, logged);
-- 4. repair: places held now by a Qualification that is not Active or Deferred are released (logged), nothing deleted.

-- 1. the scheduling engine: Active only
create or replace function public.scheduling_on_enrolment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
 -- rule-policy: technical places-active-deferred 2026-12-18 owner (PLACES-ACTIVE-DEFERRED): only an Active or Deferred student holds a batch place; the engine places Active students only; no configurable value.
 if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from new.status) then perform public.scheduling_run_safe(new.id, 'enrolment confirmed'); end if;
 return null;
end $$;

-- 2. a unit place needs an Active or Deferred Qualification, checked at the end of the save
create or replace function public.batch_allocation_needs_live_student()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_status text; v_alloc text;
begin
 if coalesce(current_setting('axcelerate.importing', true), '') = 'on' then return null; end if;
 select a.allocation_status into v_alloc from public.batch_allocations a where a.id = new.id;
 if v_alloc is null or v_alloc not in ('active', 'suspended') then return null; end if;
 select e.status into v_status from public.intake_enrolments e where e.id = new.enrolment_id;
 -- rule-policy: technical places-active-deferred 2026-12-18 owner (PLACES-ACTIVE-DEFERRED): only an Active or Deferred student holds a batch place; no configurable value.
 if v_status in ('active', 'deferred') then return null; end if;
 raise exception 'Only an Active or Deferred student can be put in a batch (this student is %).', public.qualification_label(v_status)
  using errcode = '23514';
end $$;
revoke all on function public.batch_allocation_needs_live_student() from public, anon, authenticated;

drop trigger if exists batch_allocations_need_live_student on public.batch_allocations;
create constraint trigger batch_allocations_need_live_student
 after insert or update of allocation_status, enrolment_id on public.batch_allocations
 deferrable initially deferred for each row execute function public.batch_allocation_needs_live_student();

-- 3. leaving Active / Deferred releases the places
create or replace function public.qualification_cancel_release()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- rule-policy: technical qualification-cancel-release 2026-12-05 owner (QUALIFICATION-CANCEL-RELEASE): a Cancelled Qualification holds no batch place; no configurable value.
  if new.status = 'withdrawn' and old.status is distinct from 'withdrawn' then
    perform public.qualification_release_places(new.id, 'Released: Qualification Cancelled' || coalesce(' (' || nullif(btrim(new.status_reason), '') || ')', ''));
  -- rule-policy: technical suspend-releases 2026-12-17 owner (SUSPEND-RELEASES): only In Progress and Deferred stay in a batch; a Suspended student's places, units, room and trainer are released; no configurable value.
  elsif new.status = 'suspended' and old.status is distinct from 'suspended' then
    perform public.qualification_release_places(new.id, 'Released: Qualification Suspended' || coalesce(' (' || nullif(btrim(new.status_reason), '') || ')', ''));
  -- rule-policy: technical places-active-deferred 2026-12-18 owner (PLACES-ACTIVE-DEFERRED): only an Active or Deferred student holds a batch place; any other status releases them; no configurable value.
  elsif new.status not in ('active', 'deferred') and old.status in ('active', 'deferred') then
    perform public.qualification_release_places(new.id, 'Released: Qualification ' || public.qualification_label(new.status) || coalesce(' (' || nullif(btrim(new.status_reason), '') || ')', ''));
  end if;
  return null;
end $$;

-- 4. repair: places held now by a Qualification that is not Active or Deferred
do $repair$
declare r record; n integer := 0;
begin
 for r in select e.id, e.status from public.intake_enrolments e
           where e.status not in ('active', 'deferred')
             and (exists (select 1 from public.batch_allocations a where a.enrolment_id = e.id and a.allocation_status in ('active', 'suspended'))
                  or exists (select 1 from public.batch_students s where s.enrolment_id = e.id and s.archived_at is null)) loop
  perform public.qualification_release_places(r.id, 'Released: only an Active or Deferred student holds a batch place (this one is ' || public.qualification_label(r.status) || ')');
  n := n + 1;
 end loop;
 raise notice 'PLACES-ACTIVE-DEFERRED: released the places of % Qualification(s)', n;
end $repair$;
