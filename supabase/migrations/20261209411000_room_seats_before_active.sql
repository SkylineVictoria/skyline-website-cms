-- ROOM-SEATS (owner 2026-12-09: "Before activating room u must assign seats to room plz"): a room is made active (new active room, or an
-- inactive room switched on) only with its number of seats (1 or more); an active room cannot lose its seats. Rooms already active without
-- seats are not re-checked (no past rows rewritten); they show "Add seats" on the rooms screens. The aXcelerate import may still create
-- its placeholder room (axcelerate.importing = on): staff add the seats afterwards.
create or replace function public.classrooms_seats_before_active()
 returns trigger language plpgsql set search_path to 'public' as $f$
begin
 if new.capacity is not null and new.capacity < 1 and (tg_op = 'INSERT' or new.capacity is distinct from old.capacity or (new.is_active and not old.is_active)) then
  raise exception 'Seats must be 1 or more.' using errcode = '23514';
 end if;
 if new.is_active and new.capacity is null
    and (tg_op = 'INSERT' or not old.is_active or old.capacity is not null)
    and coalesce(current_setting('axcelerate.importing', true), '') <> 'on' then
  raise exception 'Enter the number of seats for % before making it active.', coalesce(nullif(btrim(new.name), ''), 'this room') using errcode = '23514';
 end if;
 return new;
end $f$;
comment on function public.classrooms_seats_before_active() is 'ROOM-SEATS: an active room needs its seats (1 or more); checked when a room becomes active or its seats change.';
drop trigger if exists zz_classrooms_seats_before_active on public.classrooms;
create trigger zz_classrooms_seats_before_active before insert or update of is_active, capacity on public.classrooms
 for each row execute function public.classrooms_seats_before_active();
