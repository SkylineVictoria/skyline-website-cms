-- CLASS-DELIVERY-AUTOMATIC (owner, 2026-12-03, on Classes delivered: "No need punch in punch out. If the trainer is off completely, the class
-- needs to get rescheduled and the admin needs a popup to reschedule that"). Replaces Punch in (class_done stays for the record but no screen
-- calls it):
--  (1) class_trainer_off(session): why the class's trainer cannot teach it (time off in Bookings on that date, or no longer an active staff
--      member), else null.
--  (2) class_delivered: a class also counts as delivered once it has ended, unless it was cancelled, is waiting for a new time, its trainer
--      is off that day, or an Admin undid its delivery. class_delivery_auto_run (cron every 10 minutes) records each such class in
--      class_session_delivery ("Automatic (class ended)", done at the class's end) and completes the units waiting for those hours
--      (delivery_release), as Punch in did.
--  (3) delivery_unit / trainer_delivery_day / delivery_unit_numbers / delivery_overview: 'trainerOff' per class; 'toMark' now counts the
--      classes waiting to be rescheduled because the trainer is off.
--  (4) classes_trainer_off(): for Admins / RTO Managers, every class not delivered from the rule's start to 62 days ahead whose trainer is off,
--      for the admin's popup (reschedule each one).
-- AVETMISS: no reportable column changes; outcomes still wait for the delivered hours (delivery_short), end dates unchanged.
begin;

-- (1)
create or replace function public.class_trainer_off(p_session uuid) returns text
language sql stable security definer set search_path = public, hr as $$
  select coalesce(
    (select format('%s has time off%s', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'The trainer'),
              coalesce(' (' || nullif(btrim(o.note), '') || ')', ''))
       from unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(id)
       join hr.staff_profiles p on p.id = t.id
       join public.booking_time_off o on s.session_date between o.start_date and o.end_date
        and (o.staff_id = p.id or (o.user_id is not null and o.user_id = public.trainer_booking_user(p.id)))
      limit 1),
    (select format('%s is no longer active', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'The trainer'))
       from unnest(public.session_trainer_ids_b(s.trainer_id, s.batch_id, s.unit_id)) t(id)
       join hr.staff_profiles p on p.id = t.id
      where p.status <> 'active' limit 1))
  from public.class_sessions s where s.id = p_session;
$$;
revoke all on function public.class_trainer_off(uuid) from public, anon;
grant execute on function public.class_trainer_off(uuid) to authenticated;

-- (2)
-- rule-policy: technical class-delivery-automatic 2026-12-03 owner (CLASS-DELIVERY-AUTOMATIC): a class is delivered once it ends unless its trainer is off, it is cancelled or waiting for a new time; no configurable value.
create or replace function public.class_delivered(p_session uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.class_session_delivery d where d.session_id = p_session and d.undone_at is null)
      or p_date < (select (st.active_from at time zone public.institution_tz())::date from public.unit_delivery_settings st)
      or exists (select 1 from public.class_sessions s
                  where s.id = p_session and s.status <> 'cancelled' and not s.needs_reschedule
                    and (s.session_date + s.end_time) <= (now() at time zone public.institution_tz())
                    and not exists (select 1 from public.class_session_delivery d where d.session_id = s.id)
                    and public.class_trainer_off(s.id) is null);
$$;

create or replace function public.class_delivery_auto_run() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s record; st record; v_n integer := 0; v_rel integer := 0;
  v_now timestamp := (now() at time zone public.institution_tz());
  v_from date := (select (active_from at time zone public.institution_tz())::date from public.unit_delivery_settings);
begin
  for s in select x.* from public.class_sessions x
            where x.status <> 'cancelled' and not x.needs_reschedule and x.session_date >= v_from and x.session_date <= v_now::date
              and (x.session_date + x.end_time) <= v_now
              and not exists (select 1 from public.class_session_delivery d where d.session_id = x.id)
              and public.class_trainer_off(x.id) is null
            order by x.session_date, x.start_time loop
    insert into public.class_session_delivery(session_id, hours, done_by, done_name, done_at)
    values (s.id, public.session_hours(s.start_time, s.end_time), null, 'Automatic (class ended)',
            (s.session_date + s.end_time) at time zone public.institution_tz())
    on conflict (session_id) do nothing;
    v_n := v_n + 1;
    for st in select distinct e.student_id from public.batch_allocations a join public.intake_enrolments e on e.id = a.enrolment_id
              where a.batch_id = s.unit_batch_id and a.allocation_status in ('active', 'suspended', 'completed', 'released') loop
      v_rel := v_rel + public.delivery_release(st.student_id, s.unit_id);
    end loop;
  end loop;
  return jsonb_build_object('delivered', v_n, 'completed', v_rel);
end $$;
revoke all on function public.class_delivery_auto_run() from public, anon, authenticated;

do $cron$ begin
  if exists (select 1 from cron.job where jobname = 'class-delivery-auto') then perform cron.unschedule('class-delivery-auto'); end if;
  -- rule-policy: technical class-delivery-automatic 2026-12-03 owner (CLASS-DELIVERY-AUTOMATIC): ended classes recorded every 10 minutes; fixed, no configurable value.
  perform cron.schedule('class-delivery-auto', '*/10 * * * *', 'select public.class_delivery_auto_run()');
end $cron$;

-- (3)
create or replace function public.delivery_unit_numbers(p_unit_batch uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('needed', public.unit_required_hours(u.unit_id),
    'planned', coalesce(sum(public.session_hours(s.start_time, s.end_time)) filter (where s.status <> 'cancelled'), 0),
    'delivered', coalesce(sum(public.session_hours(s.start_time, s.end_time)) filter (where s.status <> 'cancelled' and public.class_delivered(s.id, s.session_date)), 0),
    'classCount', count(s.id) filter (where s.status <> 'cancelled'),
    'done', count(s.id) filter (where s.status <> 'cancelled' and public.class_delivered(s.id, s.session_date)),
    'toMark', count(s.id) filter (where s.status <> 'cancelled' and not public.class_delivered(s.id, s.session_date) and public.class_trainer_off(s.id) is not null))
  from public.intake_batch_units u left join public.class_sessions s on s.unit_batch_id = u.id
  where u.id = p_unit_batch group by u.id, u.unit_id;
$$;

create function pg_temp.da_patch(p_fn text, p_def text, p_from text, p_to text) returns text language plpgsql as $f$
declare k integer := (length(p_def) - length(replace(p_def, p_from, ''))) / length(p_from);
begin
 if k <> 1 then raise exception '% anchor found % times: %', p_fn, k, left(p_from, 90); end if;
 return replace(p_def, p_from, p_to);
end $f$;

do $patch$
declare d text;
begin
 d := pg_get_functiondef('public.delivery_unit(uuid)'::regprocedure);
 d := pg_temp.da_patch('delivery_unit', d, '''started'', (s.session_date + s.start_time) <= v_now,',
   '''trainerOff'', case when s.status <> ''cancelled'' and not public.class_delivered(s.id, s.session_date) then public.class_trainer_off(s.id) end,
        ''ended'', (s.session_date + s.end_time) <= v_now, ''started'', (s.session_date + s.start_time) <= v_now,');
 execute d;

 d := pg_get_functiondef('public.trainer_delivery_day()'::regprocedure);
 d := pg_temp.da_patch('trainer_delivery_day', d, '''done'', d.session_id is not null and d.undone_at is null,',
   '''done'', public.class_delivered(s.id, s.session_date), ''trainerOff'', case when not public.class_delivered(s.id, s.session_date) then public.class_trainer_off(s.id) end,
      ''ended'', (s.session_date + s.end_time) <= v_now,');
 execute d;

 d := pg_get_functiondef('public.delivery_overview()'::regprocedure);
 d := pg_temp.da_patch('delivery_overview', d, 's.session_date between v_from and v_now::date
           and (s.session_date + s.start_time) <= v_now and not exists (select 1 from public.class_session_delivery x where x.session_id = s.id and x.undone_at is null)))',
   's.session_date between v_from and v_now::date + 62
           and not public.class_delivered(s.id, s.session_date) and public.class_trainer_off(s.id) is not null))');
 execute d;
end $patch$;

-- (4)
create or replace function public.classes_trainer_off() returns jsonb
language plpgsql stable security definer set search_path = public, hr as $$
declare v_today date := (now() at time zone public.institution_tz())::date;
  v_from date := (select (active_from at time zone public.institution_tz())::date from public.unit_delivery_settings);
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not public.intake_group_can_manage() then return '[]'::jsonb; end if;
  -- rule-policy: technical class-delivery-automatic 2026-12-03 owner (CLASS-DELIVERY-AUTOMATIC): classes from the rule's start to 62 days ahead; fixed, no configurable value.
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.session_date, 'start', to_char(x.start_time, 'HH24:MI'), 'end', to_char(x.end_time, 'HH24:MI'),
      'unit', cu.code, 'unitName', cu.name, 'batch', coalesce(b.name, b.code), 'why', x.why, 'past', x.session_date < v_today)
      order by x.session_date, x.start_time)
    from (select s.*, public.class_trainer_off(s.id) why from public.class_sessions s
           where s.session_date between v_from and v_today + 62 and s.status <> 'cancelled'
             and not exists (select 1 from public.class_session_delivery d where d.session_id = s.id and d.undone_at is null)) x
    left join public.cms_course_units cu on cu.id = x.unit_id
    left join public.intake_batches b on b.id = x.batch_id
   where x.why is not null), '[]'::jsonb);
end $$;
revoke all on function public.classes_trainer_off() from public, anon;
grant execute on function public.classes_trainer_off() to authenticated;

commit;
