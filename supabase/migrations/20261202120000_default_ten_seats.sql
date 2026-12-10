-- DEFAULT-SEATS (owner, 2026-12-02: "let the user set the seat count; 10 seats by default; once it hits 10 a new Regular batch can be made").
-- A batch's Allowed seats: its own seat count, else its room's capacity, else 10. Placement (batch_with_seat) and Allowed / Filled follow it.
-- Today the fullest Regular / PreReq batch has 1 student, so nobody is over the default. No data is changed.
create or replace function public.batch_allowed(p_batch uuid) returns integer
language sql stable security definer set search_path = public as $$
 select coalesce(b.capacity, (select r.capacity from public.classrooms r where r.id = b.room_id), 10) from public.intake_batches b where b.id = p_batch;
$$;
revoke all on function public.batch_allowed(uuid) from public, anon, authenticated;
