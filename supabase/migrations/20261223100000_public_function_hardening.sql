-- PUBLIC-FUNCTION-HARDENING (owner 2026-12-22, PRISMS-SECURITY message 3 item 4: "The 6 weaker functions, approved as proposed"):
-- six functions that answer without signing in are tightened. Each keeps working for the people it is for.
--  1. certificate_verify: the holder's name and the qualification only with the 12-character verification code; a certificate number
--     (with the family name) answers only valid or revoked.
--  2. booking_create: a guest (not signed in) books only through the booking-guest function, which runs the human check; the booking
--     then waits for the guest to confirm it from the email (30 minutes, the time stays held); the host hears of it only once confirmed.
--  3. booking_manage (and cancel / move by link): the emailed link stops working when the booking is cancelled, or 30 days after the meeting.
--  4. portal_invitation_link_confirm: an accepted invitation's link answers "already used" without the email address; only the
--     portal-invite-activate function may call it.
--  5. qi_survey_get / qi_survey_submit: survey links are kept only as a fingerprint; a link works until the survey closes (30 June of the
--     year after the reporting year, the ASQA Quality Indicator due date); links already sent keep working until then.
--  6. edge_function_error_report: a signed-out reporter is counted by the address Cloudflare saw (cf-connecting-ip), which the caller cannot set.
-- Tests: supabase/tests/phase2_authorization_red.sql (PUBLIC-FUNCTION-HARDENING cases).
-- rules-register: PUBLIC-FUNCTION-HARDENING

-- 1. certificate_verify -------------------------------------------------------------------------------------------------------------
create or replace function public.certificate_verify(p_code text default null, p_number text default null, p_family_name text default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $function$
declare r public.course_completions; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_rto text; v_name text; v_by_number boolean := false;
begin
  if length(v_code) = 12 then
    select * into r from public.course_completions where replace(verify_code, '-', '') = v_code;
  elsif nullif(btrim(coalesce(p_number, '')), '') is not null and length(btrim(coalesce(p_family_name, ''))) >= 2 then
    -- rule-policy: technical public-function-hardening 2026-12-22 owner (CERT-VERIFY, PUBLIC-FUNCTION-HARDENING): a lookup by number also needs the family name and answers only valid or revoked.
    select * into r from public.course_completions where upper(certificate_no) = upper(btrim(p_number))
      and upper(regexp_replace(student_name, '^.*\s', '')) = upper(btrim(p_family_name)) order by issued_at desc limit 1;
    v_by_number := true;
  else
    return null;
  end if;
  if not found then return null; end if;
  select nullif(btrim(rto), ''), nullif(btrim(name), '') into v_rto, v_name from public.cms_settings order by id limit 1;
  if v_by_number then
    -- rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): by number: valid or revoked, the number and the issuer only.
    return jsonb_build_object('status', case when r.revoked_at is null then 'valid' else 'revoked' end, 'limited', true,
      'kind', r.kind, 'certificateNo', r.certificate_no, 'revokedAt', r.revoked_at, 'issuer', coalesce(v_name, 'Skyline Institute of Technology'), 'rto', v_rto);
  end if;
  return jsonb_build_object(
    -- rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): what the public check shows with the code (status, holder, qualification, dates, unit count, issuer); no configurable value.
    'status', case when r.revoked_at is null then 'valid' else 'revoked' end,
    'kind', r.kind, 'certificateNo', r.certificate_no, 'verifyCode', r.verify_code, 'holder', r.student_name,
    'courseCode', r.course_code, 'courseName', r.course_name, 'issuedAt', r.issued_at,
    'unitCount', jsonb_array_length(r.units), 'revokedAt', r.revoked_at,
    'issuer', coalesce(v_name, 'Skyline Institute of Technology'), 'rto', v_rto);
end;
$function$;

-- 2 + 3. bookings ---------------------------------------------------------------------------------------------------------------------
alter table public.bookings drop constraint if exists bookings_status_check;
-- rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a guest's booking is 'pending' until confirmed from the email.
alter table public.bookings add constraint bookings_status_check check (status in ('pending', 'confirmed', 'cancelled'));
alter table public.bookings add column if not exists confirm_by timestamptz;
comment on column public.bookings.confirm_by is 'PUBLIC-FUNCTION-HARDENING: a guest booking (status pending) holds its time until then; confirmed from the emailed link.';

-- The emailed link (token) finds a booking only while it is live: not cancelled, not an unconfirmed booking past its time, and until
-- 30 days after the meeting. A signed-in host / booker (p_id) is unchanged.
create or replace function public.booking_find(p_token text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare b public.bookings; v_uid uuid := auth.uid(); v_email text;
begin
 if coalesce(p_token, '') <> '' then
  select * into b from public.bookings where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  -- rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a booking link stops working on cancellation, when an unconfirmed booking lapses, and 30 days after the meeting.
  if found and b.status <> 'cancelled' and not (b.status = 'pending' and b.confirm_by < now()) and b.ends_at > now() - interval '30 days' then
   return jsonb_build_object('id', b.id, 'side', 'booker'); end if;
  return null;
 end if;
 if p_id is null or v_uid is null then return null; end if;
 select * into b from public.bookings where id = p_id;
 if not found then return null; end if;
 if b.host_user = v_uid then return jsonb_build_object('id', b.id, 'side', 'host'); end if;
 v_email := public.booking_identity(v_uid)->>'email';
 if b.booker_user = v_uid or (v_email is not null and lower(b.booker_email) = v_email) then return jsonb_build_object('id', b.id, 'side', 'booker'); end if;
 return null;
end $function$;

create or replace function public.booking_manage(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $function$
declare f jsonb := public.booking_find(p_token, null); b public.bookings;
begin
 if f is null then raise exception 'This booking link is no longer valid. Links stop working when a booking is cancelled or 30 days after the meeting.' using errcode = 'P0002'; end if;
 select * into b from public.bookings where id = (f->>'id')::uuid;
 return public.booking_row(b, 'booker');
end $function$;

-- A pending booking whose confirmation time has not passed keeps its time.
create or replace function public.booking_free_slots(t booking_types, h booking_hosts, p_from date, p_to date, p_ignore uuid default null::uuid)
returns setof timestamp with time zone language sql stable security definer set search_path = public, hr as $function$
 select distinct x.s
 from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
 join public.booking_availability a on a.user_id = h.user_id and a.weekday = extract(dow from d)::int
 cross join lateral generate_series(d::date + a.start_time, d::date + a.end_time - make_interval(mins => t.duration_min),
  make_interval(mins => least(t.duration_min, public.rule_int('booking.slot_interval_minutes', 30)))) local_ts
 cross join lateral (select local_ts at time zone h.timezone as s) x
 where x.s >= now() + make_interval(hours => t.min_notice_hours)
  and d::date <= (now() at time zone h.timezone)::date + t.max_days_ahead
  and not exists (select 1 from public.booking_time_off o where o.user_id = h.user_id and d::date between o.start_date and o.end_date)
  and not exists (select 1 from hr.staff_profiles sp where sp.auth_user_id = h.user_id and (
       exists (select 1 from hr.public_holidays ph where ph.holiday_date = d::date and ph.status = 'confirmed' and not ph.is_optional)
    or exists (select 1 from hr.leave_requests lr where lr.profile_id = sp.id and lr.status = 'approved' and d::date between lr.start_date and lr.end_date)))
  and not exists (select 1 from public.bookings b where b.host_user = h.user_id and (b.status = 'confirmed' or (b.status = 'pending' and b.confirm_by > now()))
       and b.id is distinct from p_ignore
       and b.starts_at < x.s + make_interval(mins => t.duration_min + t.buffer_min) and b.ends_at > x.s - make_interval(mins => t.buffer_min))
 order by 1;
$function$;

-- Guests come through the booking-guest function (service role, after the human check): their booking waits for the emailed confirmation.
create or replace function public.booking_create(p_handle text, p_type text, p_start timestamp with time zone, p_name text default null::text, p_email text default null::text, p_phone text default ''::text, p_note text default ''::text, p_timezone text default null::text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare v_uid uuid := auth.uid(); h public.booking_hosts; t public.booking_types; b public.bookings; v_id jsonb; v_day date;
 v_name text := btrim(coalesce(p_name, '')); v_email text := lower(btrim(coalesce(p_email, ''))); v_phone text := btrim(coalesce(p_phone, '')); v_note text := btrim(coalesce(p_note, ''));
 v_tz text; v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_guest boolean := v_uid is null;
begin
 -- rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a guest books only through the human check (booking-guest function).
 if v_guest and coalesce(auth.role(), '') <> 'service_role' then raise exception 'Complete the check that you are not a robot, then book.' using errcode = '42501'; end if;
 select * into h from public.booking_hosts where handle = lower(btrim(coalesce(p_handle, ''))) and is_enabled;
 if not found then raise exception 'This booking page is not available.' using errcode = 'P0002'; end if;
 select * into t from public.booking_types where user_id = h.user_id and slug = lower(btrim(coalesce(p_type, ''))) and is_active;
 if not found then raise exception 'This meeting type is not available.' using errcode = 'P0002'; end if;
 if v_uid = h.user_id then raise exception 'This is your own booking page.' using errcode = '22023'; end if;
 if t.requires_login and v_uid is null then raise exception 'Sign in to book this meeting.' using errcode = '42501'; end if;
 if v_uid is not null then
  v_id := public.booking_identity(v_uid);
  if v_id is null then raise exception 'Confirm your email first.' using errcode = '42501'; end if;
  v_email := v_id->>'email';
  if v_name = '' then v_name := v_id->>'name'; end if;
 end if;
 if v_name ~ '[[:cntrl:]]' or char_length(v_name) not between 2 and 100 then raise exception 'Enter your name (2 to 100 characters).' using errcode = '22023'; end if;
 if char_length(v_email) > 254 or v_email !~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' then raise exception 'Enter a valid email address.' using errcode = '22023'; end if;
 if v_phone ~ '[[:cntrl:]]' or char_length(v_phone) > 40 then raise exception 'Enter a valid phone number.' using errcode = '22023'; end if;
 if char_length(v_note) > 1000 then raise exception 'Keep the note under 1000 characters.' using errcode = '22023'; end if;
 if p_start is null then raise exception 'Choose a time.' using errcode = '22023'; end if;
 v_tz := coalesce((select name from pg_timezone_names where name = p_timezone), h.timezone);
 -- One booking at a time per host: the slot check and the insert cannot interleave.
 perform pg_advisory_xact_lock(hashtextextended('booking:' || h.user_id::text, 0));
 if (select count(*) from public.bookings x where x.host_user = h.user_id and lower(x.booker_email) = v_email and x.starts_at > now()
     and (x.status = 'confirmed' or (x.status = 'pending' and x.confirm_by > now()))) >= public.rule_int('booking.upcoming_per_host_cap', 3) then
  raise exception 'You already have % upcoming bookings with %. Cancel one to book another.', public.rule_int('booking.upcoming_per_host_cap', 3), h.display_name using errcode = '23514'; end if;
 if v_uid is null and (select count(*) from public.bookings x where x.host_user = h.user_id and x.booker_user is null and x.created_at > now() - interval '1 hour') >= public.rule_int('booking.guest_bookings_per_hour', 20) then
  raise exception 'This page is busy. Please try again later.' using errcode = '23514'; end if;
 v_day := (p_start at time zone h.timezone)::date;
 if not exists (select 1 from public.booking_free_slots(t, h, v_day, v_day) s where s = p_start) then
  raise exception 'That time was just taken or is no longer offered. Please choose another.' using errcode = '23514', hint = 'slot_taken'; end if;
 insert into public.bookings(type_id, host_user, starts_at, ends_at, booker_user, booker_name, booker_email, booker_phone, booker_timezone, note, type_name, location_text, token_hash, status, confirm_by)
 values (t.id, h.user_id, p_start, p_start + make_interval(mins => t.duration_min), v_uid, v_name, v_email, v_phone, v_tz, v_note, t.name, public.booking_location_text(t),
  encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
  -- rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a guest confirms from the email within 30 minutes; the time is held meanwhile.
  case when v_guest then 'pending' else 'confirmed' end, case when v_guest then now() + interval '30 minutes' end) returning * into b;
 if v_guest then
  -- Only the guest hears of it now: the email carries the link that confirms it (the link is never returned here).
  perform public.booking_notify(b, 'pending', v_token);
  return public.booking_row(b, 'booker') || jsonb_build_object('confirmBy', b.confirm_by);
 end if;
 perform public.booking_notify(b, 'created', v_token);
 return public.booking_row(b, 'booker') || jsonb_build_object('token', v_token);
end $function$;

-- The guest confirms from the emailed link: the booking becomes confirmed and both sides get the usual emails.
create or replace function public.booking_confirm(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare b public.bookings;
begin
 if coalesce(p_token, '') = '' then raise exception 'This booking link is not valid.' using errcode = 'P0002'; end if;
 select * into b from public.bookings where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') for update;
 if not found then raise exception 'This booking link is not valid.' using errcode = 'P0002'; end if;
 if b.status = 'confirmed' then return public.booking_row(b, 'booker'); end if;
 if b.status = 'cancelled' then raise exception 'This booking was cancelled. Make a new booking instead.' using errcode = '23514'; end if;
 if b.confirm_by < now() then raise exception 'This booking was not confirmed in time, so the time was released. Please book again.' using errcode = '23514'; end if;
 update public.bookings set status = 'confirmed', confirm_by = null, updated_at = now() where id = b.id returning * into b;
 perform public.booking_notify(b, 'created', p_token);
 return public.booking_row(b, 'booker');
end $function$;
revoke all on function public.booking_confirm(text) from public;
grant execute on function public.booking_confirm(text) to anon, authenticated, service_role;

-- The confirmation request a guest gets (event 'pending'); the other events are as before.
create or replace function public.booking_notify(b bookings, p_event text, p_token text default null::text)
returns void language plpgsql security definer set search_path = public as $function$
declare h public.booking_hosts; v_origin text := public.support_site_origin(); v_booker_when text; v_host_when text; v_what text; v_manage text; v_details text;
begin
 select * into h from public.booking_hosts where user_id = b.host_user;
 v_booker_when := public.booking_when(b.starts_at, b.booker_timezone);
 v_host_when := public.booking_when(b.starts_at, h.timezone);
 v_what := b.type_name || ' with ' || h.display_name;
 v_manage := case when p_token is not null then E'\n\nChange or cancel this booking: ' || v_origin || '/booking#t=' || p_token else '' end;
 v_details := E'\nWhere: ' || b.location_text || case when b.note <> '' then E'\nNote: ' || b.note else '' end;
 if p_event = 'pending' then
  perform public.booking_mail(b.id, b.booker_email, 'booking_confirm', 'Please confirm: ' || v_what,
   'Hello ' || b.booker_name || E',\n\nPlease confirm your booking within 30 minutes; the time is held for you until then.\n\nWhat: ' || v_what || E'\nWhen: ' || v_booker_when || v_details
   || E'\n\nConfirm your booking: ' || v_origin || '/booking#t=' || p_token || E'\n\nIf you did not ask for this booking, ignore this email and the time is released.');
  return;
 end if;
 -- Reminders of an earlier time or a cancelled meeting never go out.
 update public.notification_deliveries set state = 'suppressed', state_reason = 'booking changed', updated_at = now()
  where booking_id = b.id and event = 'booking_reminder' and state = 'pending';
 if p_event = 'cancelled' then
  perform public.booking_mail(b.id, b.booker_email, 'booking_cancelled', 'Cancelled: ' || v_what,
   'Hello ' || b.booker_name || E',\n\nYour booking was cancelled' || case when b.cancelled_by = 'host' then ' by ' || h.display_name else '' end || E'.\n\nWhat: ' || v_what || E'\nWhen: ' || v_booker_when
   || case when coalesce(b.cancel_reason, '') <> '' then E'\nReason: ' || b.cancel_reason else '' end || E'\n\nBook another time: ' || v_origin || '/book/' || h.handle);
  -- An unconfirmed guest booking cancelled by the guest: the host never heard of it.
  if b.confirm_by is not null then return; end if;
  perform public.booking_mail(b.id, h.email, 'booking_cancelled', 'Cancelled: ' || b.type_name || ' with ' || b.booker_name,
   'Hello ' || h.display_name || E',\n\nThis booking was cancelled' || case when b.cancelled_by = 'booker' then ' by ' || b.booker_name else '' end || E'.\n\nWhat: ' || b.type_name || E'\nWho: ' || b.booker_name || ' (' || b.booker_email || E')\nWhen: ' || v_host_when
   || case when coalesce(b.cancel_reason, '') <> '' then E'\nReason: ' || b.cancel_reason else '' end || E'\n\nView your bookings: ' || v_origin || '/bookings');
  return;
 end if;
 perform public.booking_mail(b.id, b.booker_email, 'booking_' || p_event, case when p_event = 'created' then 'Confirmed: ' else 'New time: ' end || v_what,
  'Hello ' || b.booker_name || E',\n\n' || case when p_event = 'created' then 'Your booking is confirmed.' else 'Your booking has a new time.' end
  || E'\n\nWhat: ' || v_what || E'\nWhen: ' || v_booker_when || v_details || coalesce(v_manage, ''));
 perform public.booking_mail(b.id, h.email, 'booking_' || p_event, case when p_event = 'created' then 'New booking: ' else 'New time: ' end || b.type_name || ' with ' || b.booker_name,
  'Hello ' || h.display_name || E',\n\n' || b.booker_name || case when p_event = 'created' then ' booked a time with you.' else '''s booking has a new time.' end
  || E'\n\nWhat: ' || b.type_name || E'\nWho: ' || b.booker_name || ' (' || b.booker_email || ')' || case when b.booker_phone <> '' then ', ' || b.booker_phone else '' end
  || E'\nWhen: ' || v_host_when || v_details || E'\n\nView your bookings: ' || v_origin || '/bookings');
 if b.starts_at > now() + make_interval(hours => greatest(1, public.rule_int('booking.reminder_hours', 24)) + 1) then
  perform public.booking_mail(b.id, b.booker_email, 'booking_reminder', 'Reminder: ' || v_what,
   'Hello ' || b.booker_name || E',\n\nA reminder of your booking ' || public.booking_reminder_when() || E'.\n\nWhat: ' || v_what || E'\nWhen: ' || v_booker_when || v_details, b.starts_at - make_interval(hours => greatest(1, public.rule_int('booking.reminder_hours', 24))));
  perform public.booking_mail(b.id, h.email, 'booking_reminder', 'Reminder: ' || b.type_name || ' with ' || b.booker_name,
   'Hello ' || h.display_name || E',\n\nA reminder of your booking ' || public.booking_reminder_when() || E'.\n\nWhat: ' || b.type_name || E'\nWho: ' || b.booker_name || ' (' || b.booker_email || E')\nWhen: ' || v_host_when || v_details,
   b.starts_at - make_interval(hours => greatest(1, public.rule_int('booking.reminder_hours', 24))));
 end if;
end $function$;

-- The host's and booker's lists leave out a guest booking that is not confirmed yet.
CREATE OR REPLACE FUNCTION public.booking_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'hr'
AS $function$
declare v_uid uuid := auth.uid(); v_id jsonb; h public.booking_hosts;
begin
 if v_uid is null then raise exception 'Sign in to use bookings.' using errcode = '42501'; end if;
 v_id := public.booking_identity(v_uid);
 if v_id is null then raise exception 'Confirm your email first.' using errcode = '42501'; end if;
 select * into h from public.booking_hosts where user_id = v_uid;
 return jsonb_build_object('identity', v_id, 'origin', public.support_site_origin(), 'newType', public.booking_new_type_defaults(), 'initialHours', public.booking_initial_hours(),
  'host', case when h.user_id is null then null else jsonb_build_object('handle', h.handle, 'displayName', h.display_name, 'headline', h.headline, 'timezone', h.timezone,
   'enabled', h.is_enabled, 'listed', h.is_listed) end,
  'availability', coalesce((select jsonb_agg(jsonb_build_object('weekday', a.weekday, 'start', to_char(a.start_time, 'HH24:MI'), 'end', to_char(a.end_time, 'HH24:MI')) order by a.weekday, a.start_time)
   from public.booking_availability a where a.user_id = v_uid), '[]'::jsonb),
  'timeOff', coalesce((select jsonb_agg(jsonb_build_object('start', o.start_date, 'end', o.end_date, 'note', o.note) order by o.start_date)
   from public.booking_time_off o where o.user_id = v_uid and o.end_date >= current_date - 1), '[]'::jsonb),
  'types', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'slug', t.slug, 'name', t.name, 'description', t.description, 'duration', t.duration_min,
    'locationKind', t.location_kind, 'locationDetail', t.location_detail, 'locationId', t.location_id, 'buffer', t.buffer_min, 'minNoticeHours', t.min_notice_hours,
    'maxDaysAhead', t.max_days_ahead, 'requiresLogin', t.requires_login, 'active', t.is_active) order by t.created_at)
   from public.booking_types t where t.user_id = v_uid), '[]'::jsonb),
  'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'address', l.address) order by l.name) from hr.locations l where l.is_active), '[]'::jsonb),
  'bookings', coalesce((select jsonb_agg(x.row order by x.at) from (
    select public.booking_row(b, 'host') as row, b.starts_at as at from public.bookings b where b.host_user = v_uid and b.status <> 'pending' and b.starts_at > now() - make_interval(days => public.rule_int('booking.history_days', 30))
    union all
    select public.booking_row(b, 'booker'), b.starts_at from public.bookings b
     where b.status <> 'pending' and b.host_user <> v_uid and (b.booker_user = v_uid or lower(b.booker_email) = v_id->>'email') and b.starts_at > now() - make_interval(days => public.rule_int('booking.history_days', 30))) x), '[]'::jsonb));
end $function$;

-- 4. portal_invitation_link_confirm ---------------------------------------------------------------------------------------------------
create or replace function public.portal_invitation_link_confirm(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $function$
declare inv public.agency_invitations; v_hash text;
begin
 if p_token is null or p_token !~ '^[A-Za-z0-9_-]{40,100}$' then raise exception 'This invitation link is not valid or has expired.' using errcode = '22023'; end if;
 v_hash := encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex');
 select * into inv from public.agency_invitations where link_token_hash = v_hash for update;
 if not found or inv.status not in ('pending', 'accepted') or (inv.status = 'pending' and inv.expires_at < now()) then
  raise exception 'This invitation link is not valid or has expired.' using errcode = '22023';
 end if;
 -- rule-policy: technical public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a used invitation link answers "already used" and no longer shows the email address.
 if inv.status = 'accepted' then return jsonb_build_object('ok', true, 'email', '', 'alreadyAccepted', true); end if;
 if inv.link_confirmed_at is null then
  update public.agency_invitations set link_confirmed_at = now() where id = inv.id;
 end if;
 return jsonb_build_object('ok', true, 'email', inv.email, 'alreadyAccepted', false);
end $function$;
-- Only the portal-invite-activate function (service role) opens an invitation link.
revoke all on function public.portal_invitation_link_confirm(text) from public, anon, authenticated;
grant execute on function public.portal_invitation_link_confirm(text) to service_role;

-- 5. Quality Indicator survey links -------------------------------------------------------------------------------------------------
-- A key nobody can read: a link is the HMAC of the invitation id, so the table holds only fingerprints and Annual reporting can copy
-- the links again (qi_survey_links). Links sent before today keep their old fingerprint (legacy_token_hash) until the survey closes.
create table if not exists public.qi_survey_link_key (id boolean primary key default true check (id), secret bytea not null default extensions.gen_random_bytes(32));
insert into public.qi_survey_link_key (id) values (true) on conflict (id) do nothing;
alter table public.qi_survey_link_key enable row level security;
revoke all on table public.qi_survey_link_key from public, anon, authenticated;
select public.admin_view_attach('public.qi_survey_link_key');

create or replace function public.qi_survey_link_token(p_id uuid)
returns text language sql stable security definer set search_path = public, extensions as $function$
 select encode(extensions.hmac(convert_to(p_id::text, 'UTF8'), (select secret from public.qi_survey_link_key where id), 'sha256'), 'hex');
$function$;
revoke all on function public.qi_survey_link_token(uuid) from public, anon, authenticated;
grant execute on function public.qi_survey_link_token(uuid) to service_role;

alter table public.qi_survey_invites add column if not exists token_hash text;
alter table public.qi_survey_invites add column if not exists legacy_token_hash text;
comment on column public.qi_survey_invites.token_hash is 'PUBLIC-FUNCTION-HARDENING: sha256 of the survey link (the HMAC of the id); the link itself is not stored.';
comment on column public.qi_survey_invites.legacy_token_hash is 'PUBLIC-FUNCTION-HARDENING: sha256 of a link sent before 2026-12-22; it works until the survey closes.';
alter table public.qi_survey_invites alter column token drop not null, alter column token drop default;
update public.qi_survey_invites set legacy_token_hash = encode(extensions.digest(convert_to(token, 'UTF8'), 'sha256'), 'hex'), token = null where token is not null;
update public.qi_survey_invites set token_hash = encode(extensions.digest(convert_to(public.qi_survey_link_token(id), 'UTF8'), 'sha256'), 'hex') where token_hash is null;
create unique index if not exists qi_survey_invites_token_hash on public.qi_survey_invites (token_hash);
create unique index if not exists qi_survey_invites_legacy_token_hash on public.qi_survey_invites (legacy_token_hash) where legacy_token_hash is not null;

create or replace function public.qi_survey_invites_link() returns trigger language plpgsql security definer set search_path = public, extensions as $function$
begin
 new.token := null;
 new.token_hash := encode(extensions.digest(convert_to(public.qi_survey_link_token(new.id), 'UTF8'), 'sha256'), 'hex');
 return new;
end $function$;
drop trigger if exists qi_survey_invites_link on public.qi_survey_invites;
create trigger qi_survey_invites_link before insert or update of id, token, token_hash on public.qi_survey_invites for each row execute function public.qi_survey_invites_link();

-- The day a survey closes: 30 June of the year after the reporting year (Melbourne).
create or replace function public.qi_survey_closes(p_year integer)
returns date language sql immutable as $function$
 -- rule-policy: regulatory public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): survey links work until the Quality Indicator due date, 30 June of the next year (https://www.asqa.gov.au/rtos/quality-indicators).
 select make_date(p_year + 1, 6, 30);
$function$;

revoke all on function public.qi_survey_closes(integer) from public, anon, authenticated;
grant execute on function public.qi_survey_closes(integer) to service_role;

create or replace function public.qi_survey_find(p_token text)
returns public.qi_survey_invites language sql stable security definer set search_path = public, extensions as $function$
 select i.* from public.qi_survey_invites i, lateral (select encode(extensions.digest(convert_to(coalesce(p_token, ''), 'UTF8'), 'sha256'), 'hex') as h) x
  where char_length(coalesce(p_token, '')) between 30 and 128 and (i.token_hash = x.h or i.legacy_token_hash = x.h) limit 1;
$function$;
revoke all on function public.qi_survey_find(text) from public, anon, authenticated;
grant execute on function public.qi_survey_find(text) to service_role;

create or replace function public.qi_survey_get(p_token text)
returns jsonb language sql stable security definer set search_path = public as $function$
  select jsonb_build_object('kind', i.kind, 'year', i.report_year, 'answered', i.answered_at is not null,
    'closed', (now() at time zone 'Australia/Melbourne')::date > public.qi_survey_closes(i.report_year), 'closes', public.qi_survey_closes(i.report_year),
    'provider', (select coalesce(nullif(btrim(s.legal_name), ''), s.name) from public.cms_settings s limit 1))
    from public.qi_survey_find(p_token) i where i.id is not null;
$function$;

create or replace function public.qi_survey_submit(p_token text, p_answers jsonb)
returns void language plpgsql security definer set search_path = public as $function$
declare v public.qi_survey_invites; k text; x jsonb;
begin
  v := public.qi_survey_find(p_token);
  if v.id is null then raise exception 'This survey link is not valid.' using errcode = 'P0002'; end if;
  select * into v from public.qi_survey_invites where id = v.id for update;
  if v.answered_at is not null then raise exception 'This survey has already been answered. Thank you.' using errcode = '23505'; end if;
  if (now() at time zone 'Australia/Melbourne')::date > public.qi_survey_closes(v.report_year) then raise exception 'This survey has closed. Thank you.' using errcode = '23514'; end if;
  if jsonb_typeof(p_answers) <> 'object' then raise exception 'The answers are not valid.' using errcode = '22023'; end if;
  for k, x in select * from jsonb_each(p_answers) loop
    -- rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): ratings 1 (strongly disagree) to 4 (strongly agree), comments up to 1000 characters; no configurable value.
    if k ~ '^q[0-9]{1,2}$' and not (jsonb_typeof(x) = 'number' and (x::text)::int between 1 and 4) then raise exception 'Each rating is 1 to 4.' using errcode = '22023'; end if;
    if k in ('best', 'improve') and (jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 1000) then raise exception 'Comments are at most 1000 characters.' using errcode = '22023'; end if;
    if k !~ '^q[0-9]{1,2}$' and k not in ('best', 'improve') then raise exception 'Unknown answer %.', k using errcode = '22023'; end if;
  end loop;
  update public.qi_survey_invites set answers = p_answers, answered_at = now() where id = v.id;
end $function$;

-- Annual reporting › QI: the links of a year's unanswered invitations, for an Admin to copy (the same links every time).
create or replace function public.qi_survey_links(p_year integer, p_kind text)
returns jsonb language plpgsql stable security definer set search_path = public as $function$
begin
 if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an Admin can copy survey links.' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'employerName', i.employer_name, 'token', public.qi_survey_link_token(i.id)) order by i.created_at)
   from public.qi_survey_invites i where i.report_year = p_year and i.kind = p_kind and i.answered_at is null and public.tenant_scope(i.tenant_id)), '[]'::jsonb);
end $function$;
revoke all on function public.qi_survey_links(integer, text) from public, anon;
grant execute on function public.qi_survey_links(integer, text) to authenticated, service_role;

-- 6. edge_function_error_report ---------------------------------------------------------------------------------------------------------
create or replace function public.edge_function_error_report(p_function text, p_status integer, p_error text default ''::text)
returns void language plpgsql security definer set search_path = pg_catalog, public, extensions as $function$
declare v_uid uuid := auth.uid(); v_reporter text; v_ip text; v_staff boolean := false; v_id bigint; v_error text; v_headers jsonb;
begin
 -- Anything not plausible is dropped without an answer (nothing to learn by probing).
 if p_function is null or not (p_function = any(public.edge_function_names())) or p_status is null or p_status not between 500 and 599 then return; end if;
 v_error := public.edge_function_error_clean(p_error);
 if v_uid is not null then
  v_reporter := 'user:' || v_uid::text;
  begin v_staff := coalesce(public.cms_is_staff(), false); exception when others then v_staff := false; end;
 else
  begin
   v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
   -- rule-policy: security public-function-hardening 2026-12-22 owner (PUBLIC-FUNCTION-HARDENING): a signed-out reporter is the address Cloudflare saw, else the last proxy hop; never the caller's own first entry.
   v_ip := coalesce(nullif(btrim(v_headers->>'cf-connecting-ip'), ''),
     nullif(btrim((select x from unnest(string_to_array(coalesce(v_headers->>'x-forwarded-for', ''), ',')) with ordinality u(x, n) order by n desc limit 1)), ''));
  exception when others then v_ip := null; end;
  v_reporter := 'ip:' || left(encode(extensions.hmac(convert_to(coalesce(v_ip, 'unknown'), 'UTF8'), (select salt from public.edge_function_error_salt), 'sha256'), 'hex'), 40);
 end if;
 -- The same reporter, function and status within a minute: one row, counted.
 update public.edge_function_errors set repeats = least(repeats + 1, 1000), last_at = now(), error = case when v_error <> '' then v_error else error end
 where id = (select e.id from public.edge_function_errors e where e.reporter = v_reporter and e.function_name = p_function and e.status = p_status
   and e.last_at > now() - interval '60 seconds' order by e.last_at desc limit 1)
 returning id into v_id;
 if v_id is not null then return; end if;
 -- At most 30 rows an hour from one reporter, and 300 a day for one function (a flood cannot fill the table).
 if (select count(*) from public.edge_function_errors e where e.reporter = v_reporter and e.last_at > now() - interval '1 hour') >= coalesce((public.rule_json('ops.error_report_limits', '{}'::jsonb)->>'perReporterPerHour')::integer, 30) then return; end if;
 if (select count(*) from public.edge_function_errors e where e.function_name = p_function and e.first_at > now() - interval '1 day') >= coalesce((public.rule_json('ops.error_report_limits', '{}'::jsonb)->>'perFunctionPerDay')::integer, 300) then return; end if;
 insert into public.edge_function_errors(function_name, status, error, reporter, signed_in, staff) values (p_function, p_status, v_error, v_reporter, v_uid is not null, v_staff);
end $function$;

-- The new booking-guest function may report its own server errors (added to whatever list is live).
do $do$
declare names text[] := public.edge_function_names();
begin
  names := array(select distinct x from unnest(names || array['booking-guest']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
end $do$;
