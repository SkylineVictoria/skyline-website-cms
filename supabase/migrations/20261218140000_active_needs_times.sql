-- ACTIVE-NEEDS-TIMES (owner 2026-12-18: "wihtout class time how it got activated"): a Regular or PreReq batch is switched on only with its
-- class times. P2 (PreReq, AUR30620) was switched on by Place student while it had no class times (INACTIVE-IS-BARE had cleared them), and
-- its classes were laid at 09:00 with no trainer and no room. Checked when the step is saved (deferred): Move student and Status > Active
-- send the times with the move, so a batch switched on there has them by then; Place student, prereq_side_ensure, cohort_add_member or a
-- plain Activate on a batch without times is refused and nothing is saved. aXcelerate's own reactivation (axcelerate.reactivate) is exempt:
-- it restores imported batches with their own classes.
-- rule-policy: technical active-needs-times 2026-12-18 owner (ACTIVE-NEEDS-TIMES): a batch switched on must have its class times; no configurable value.

-- notes, at the moment of switching on, the batch aXcelerate's import switches on for itself (its marker is cleared before the step ends)
create or replace function public.intake_batches_active_mark() returns trigger
 language plpgsql security definer set search_path to 'public' as $function$
begin
 if coalesce(current_setting('axcelerate.reactivate', true), '') = new.id::text then
  perform set_config('lms.active_times_exempt', coalesce(current_setting('lms.active_times_exempt', true), '') || new.id::text || ',', true);
 end if;
 return null;
end $function$;

create or replace function public.intake_batches_active_needs_times() returns trigger
 language plpgsql security definer set search_path to 'public' as $function$
declare b public.intake_batches;
begin
 select * into b from public.intake_batches where id = new.id;
 if b.id is null or b.archived_at is not null or not coalesce(b.is_active, true)
    or lower(coalesce(b.cohort_type, '')) not in ('regular', 'prerequisite') then return null; end if;
 if exists (select 1 from public.batch_week_times w where w.batch_id = b.id) then return null; end if;
 if position(b.id::text || ',' in coalesce(current_setting('lms.active_times_exempt', true), '')) > 0 then return null; end if;
 raise exception '% has no class times, so it cannot be switched on. Set its days, times, trainer and room by moving a student in (Status › Active asks for them), or pick a batch that has class times. Nothing was saved.',
  coalesce(b.name, b.code) using errcode = '23514';
end $function$;

revoke all on function public.intake_batches_active_mark() from public, anon, authenticated;
revoke all on function public.intake_batches_active_needs_times() from public, anon, authenticated;

drop trigger if exists zzw_active_times_mark on public.intake_batches;
create trigger zzw_active_times_mark after update of is_active on public.intake_batches
 for each row when (new.is_active is true and old.is_active is false) execute function public.intake_batches_active_mark();

drop trigger if exists zzw_active_needs_times on public.intake_batches;
create constraint trigger zzw_active_needs_times after update of is_active on public.intake_batches
 deferrable initially deferred
 for each row when (new.is_active is true and old.is_active is false) execute function public.intake_batches_active_needs_times();
