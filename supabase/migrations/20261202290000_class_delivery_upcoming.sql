-- CLASS-DELIVERY-UPCOMING (owner 2026-12-02, on the Classes delivered screen: "allow admin or trainer to finish a class with Delivered, not
-- Upcoming"): an upcoming class can be marked delivered too (until now only once it had started). class_done no longer refuses a class that
-- has not started; delivery_unit / trainer_delivery_day offer it (canMark for every class not delivered; 'started' tells Punch in from Mark
-- delivered); the trainer's daily list also shows the next 7 days. AVETMISS: a unit's end date never goes past today (an outcome's end date
-- is the later of the final marking date and the last delivered class, capped at today).
begin;

create function pg_temp.cu_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 -- rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): an upcoming class can be marked delivered; fixed, no configurable value.
 d := pg_get_functiondef('public.class_done(uuid)'::regprocedure);
 d := pg_temp.cu_patch('class_done', d, E'  if (s.session_date + s.start_time) > v_now then raise exception ''This class has not started yet.'' using errcode = ''22023''; end if;\n', '');
 execute d;

 d := pg_get_functiondef('public.delivery_unit(uuid)'::regprocedure);
 d := pg_temp.cu_patch('delivery_unit', d, '''canMark'', s.status <> ''cancelled'' and (s.session_date + s.start_time) <= v_now and not public.class_delivered',
   '''canMark'', s.status <> ''cancelled'' and not public.class_delivered');
 execute d;

 d := pg_get_functiondef('public.trainer_delivery_day()'::regprocedure);
 d := pg_temp.cu_patch('trainer_delivery_day', d, '''canMark'', (s.session_date + s.start_time) <= v_now and (d.session_id is null or d.undone_at is not null))',
   '''canMark'', (d.session_id is null or d.undone_at is not null), ''started'', (s.session_date + s.start_time) <= v_now)');
 -- rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): the trainer's list also shows the next 7 days; fixed, no configurable value.
 d := pg_temp.cu_patch('trainer_delivery_day', d, 'where s.session_date between v_from and v_now::date and s.status',
   'where s.session_date between v_from and v_now::date + 7 and s.status');
 d := pg_temp.cu_patch('trainer_delivery_day', d, 'order by s.session_date desc, s.start_time)', 'order by s.session_date, s.start_time)');
 execute d;

 -- rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): an AVETMISS end date is never after today; fixed, no configurable value.
 d := pg_get_functiondef('public.asm_outcome_apply(uuid,boolean)'::regprocedure);
 d := pg_temp.cu_patch('asm_outcome_apply', d, '    v_day := greatest(v_day, coalesce(public.delivery_last_day(o.student_id, o.unit_id), v_day));',
   '    v_day := greatest(v_day, least(coalesce(public.delivery_last_day(o.student_id, o.unit_id), v_day), public.course_intake_today()));');
 execute d;
end $patch$;

commit;
