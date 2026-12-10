-- TRAINER-HOURS-15 (owner 2026-12-01: "make trainers available for 15 hrs and let's fix it"): every active trainer's Bookings availability
-- becomes 7 am - 10 pm (15 hours) on each day they had hours (all eight had Monday to Sunday 9 am - 5 pm), so the PreReq batch auto-fill
-- and the class setup can use the afternoons and evenings. Data only; rooms keep their own hours (9 am - 10 pm).
begin;

update public.booking_availability a set start_time = '07:00', end_time = '22:00'
 where a.staff_id is not null
   and exists (select 1 from hr.staff_profiles p where p.id = a.staff_id and p.status = 'active')
   and (a.start_time, a.end_time) is distinct from ('07:00'::time, '22:00'::time);

commit;
