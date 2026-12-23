-- BUSINESS-CARD-ADMIN-EDIT (owner 2026-12-23: "allow me to edit", on the ID cards drawer's business card; then "allow me to add booking
-- timing also with link plz and also text boxes allow me to change also"): the card's name, job title and email (card only; blank = from the
-- staff record, which is never changed here), what shows, office phone, WhatsApp and a booking link (blank = the Skyline booking page), edited
-- by the person (business_card_save) or by an admin (business_card_admin_save). The card shows the person's weekly booking hours (Bookings
-- availability, edited from the card editor through the existing booking functions). Logged as 'updated' in business_card_events.
-- rules-register: BUSINESS-CARD-ADMIN-EDIT
begin;

-- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): card-only name, 2 to 80 characters; no configurable value.
alter table public.business_cards add column if not exists card_name text check (card_name is null or char_length(btrim(card_name)) between 2 and 80);
-- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): card-only job title, 2 to 80 characters; no configurable value.
alter table public.business_cards add column if not exists card_title text check (card_title is null or char_length(btrim(card_title)) between 2 and 80);
-- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): card-only email, a valid address; no configurable value.
alter table public.business_cards add column if not exists card_email text check (card_email is null or card_email ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$');
-- rule-policy: security business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): a booking link is an https address up to 300 characters; no configurable value.
alter table public.business_cards add column if not exists card_booking_url text check (card_booking_url is null or (card_booking_url ~* '^https://[^\s<>"]+$' and char_length(card_booking_url) <= 300));

-- The card values a save takes (shared by the person's own save and the admin save); raises 23514 with the field's message.
create or replace function skyline_private.business_card_apply(p_profile uuid, p jsonb) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_office text; v_wa text; v_name text; v_title text; v_email text; v_url text;
begin
  v_office := nullif(btrim(coalesce(p->>'officePhone', '')), '');
  v_wa := nullif(btrim(coalesce(p->>'whatsapp', '')), '');
  v_name := nullif(btrim(coalesce(p->>'name', '')), '');
  v_title := nullif(btrim(coalesce(p->>'title', '')), '');
  v_email := nullif(lower(btrim(coalesce(p->>'email', ''))), '');
  v_url := nullif(btrim(coalesce(p->>'bookingUrl', '')), '');
  if v_office is not null and v_office !~ '^\+?[0-9][0-9 ()-]{5,19}$' then raise exception 'The office phone is not a phone number.' using errcode = '23514'; end if;
  if v_wa is not null and v_wa !~ '^\+?[0-9][0-9 ()-]{5,19}$' then raise exception 'The WhatsApp number is not a phone number.' using errcode = '23514'; end if;
  -- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): name and title 2 to 80 characters, a valid email, an https booking link; no configurable value.
  if v_name is not null and char_length(v_name) not between 2 and 80 then raise exception 'The name must be 2 to 80 characters.' using errcode = '23514'; end if;
  -- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): name and title 2 to 80 characters, a valid email, an https booking link; no configurable value.
  if v_title is not null and char_length(v_title) not between 2 and 80 then raise exception 'The job title must be 2 to 80 characters.' using errcode = '23514'; end if;
  if v_email is not null and v_email !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then raise exception 'The email is not an email address.' using errcode = '23514'; end if;
  -- rule-policy: security business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): name and title 2 to 80 characters, a valid email, an https booking link; no configurable value.
  if v_url is not null and (v_url !~* '^https://[^\s<>"]+$' or char_length(v_url) > 300) then raise exception 'The booking link must start with https://.' using errcode = '23514'; end if;
  update public.business_cards set
    show_photo = coalesce((p->'show'->>'photo')::boolean, show_photo), show_office = coalesce((p->'show'->>'office')::boolean, show_office),
    show_email = coalesce((p->'show'->>'email')::boolean, show_email), show_whatsapp = coalesce((p->'show'->>'whatsapp')::boolean, show_whatsapp),
    show_booking = coalesce((p->'show'->>'booking')::boolean, show_booking), show_mobile = coalesce((p->'show'->>'mobile')::boolean, show_mobile),
    office_phone = case when p ? 'officePhone' then v_office else office_phone end, whatsapp = case when p ? 'whatsapp' then v_wa else whatsapp end,
    card_name = case when p ? 'name' then v_name else card_name end, card_title = case when p ? 'title' then v_title else card_title end,
    card_email = case when p ? 'email' then v_email else card_email end, card_booking_url = case when p ? 'bookingUrl' then v_url else card_booking_url end,
    updated_at = now()
  where profile_id = p_profile;
end $$;
revoke all on function skyline_private.business_card_apply(uuid, jsonb) from public, anon, authenticated;

create or replace function skyline_private.business_card_state(p_profile uuid, p_public boolean) returns jsonb
language plpgsql stable security definer set search_path = public, hr, pg_temp as $$
declare p hr.staff_profiles; c public.business_cards; v_trainer boolean; v_title text; v_on boolean; v_why text; v_inst jsonb := skyline_private.business_card_institution();
  v_photo text; v_handle text; v_office text; out jsonb; v_name text; v_email text; v_hours jsonb;
begin
  select * into p from hr.staff_profiles where id = p_profile;
  if p.id is null then return null; end if;
  select * into c from public.business_cards where profile_id = p.id;
  v_trainer := hr.staff_is_trainer(p.id);
  v_title := coalesce(nullif(btrim(c.card_title), ''), (select nullif(btrim(e.job_title), '') from hr.employment e where e.profile_id = p.id), case when v_trainer then 'Trainer' else 'Staff' end);
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): active employees by default, trainers only when an admin turns it on; no configurable value.
  if p.status <> 'active' then v_why := 'Your staff profile is not active.';
  elsif c.admin_state = 'off' then v_why := 'An admin turned this card off' || coalesce(': ' || c.admin_reason, '') || '.';
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  elsif v_trainer and coalesce(c.admin_state, '') <> 'on' then v_why := 'Trainers get a business card when an admin turns it on.';
  end if;
  v_on := v_why is null;
  select d.photo_path into v_photo from public.digital_ids d where d.profile_id = p.id;
  select h.handle into v_handle from public.booking_hosts h where h.user_id = p.auth_user_id and h.is_enabled and p.auth_user_id is not null;
  v_office := coalesce(nullif(c.office_phone, ''), nullif(v_inst->>'phone', ''));
  v_name := coalesce(nullif(btrim(c.card_name), ''), btrim(concat_ws(' ', p.first_name, p.last_name)));
  v_email := coalesce(nullif(btrim(c.card_email), ''), nullif(p.email, ''));
  -- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
  v_hours := coalesce((select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'start', to_char(h.start_time, 'HH24:MI'), 'end', to_char(h.end_time, 'HH24:MI'))
      order by case when h.weekday = 0 then 7 else h.weekday end, h.start_time)
    from (select distinct a.weekday, a.start_time, a.end_time from public.booking_availability a
           where a.staff_id = p.id or (p.auth_user_id is not null and a.user_id = p.auth_user_id)) h), '[]'::jsonb);
  if p_public then
    -- rule-policy: security business-card 2026-12-23 owner (BUSINESS-CARD): the public card shows only what the person turned on; hidden values are never sent; no configurable value.
    if not v_on or c.profile_id is null then
      return jsonb_build_object('active', false, 'institution', v_inst);
    end if;
    out := jsonb_build_object('active', true, 'name', v_name, 'title', v_title, 'institution', v_inst);
    if c.show_photo and v_photo is not null then out := out || jsonb_build_object('photoPath', v_photo); end if;
    if c.show_office and v_office is not null then out := out || jsonb_build_object('office', v_office); end if;
    if c.show_email and v_email is not null then out := out || jsonb_build_object('email', v_email); end if;
    if c.show_whatsapp and nullif(c.whatsapp, '') is not null then out := out || jsonb_build_object('whatsapp', c.whatsapp); end if;
    if c.show_mobile and nullif(p.phone_e164, '') is not null then out := out || jsonb_build_object('mobile', p.phone_e164); end if;
    -- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
    if c.show_booking and nullif(c.card_booking_url, '') is not null then out := out || jsonb_build_object('bookingUrl', c.card_booking_url, 'bookingHours', v_hours);
    -- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
    elsif c.show_booking and v_handle is not null then out := out || jsonb_build_object('booking', v_handle, 'bookingHours', v_hours); end if;
    return out;
  end if;
  return jsonb_build_object('profile', p.id, 'on', v_on, 'why', v_why, 'trainer', v_trainer, 'adminState', c.admin_state, 'adminReason', c.admin_reason,
    'slug', c.slug, 'name', v_name, 'title', v_title, 'institution', v_inst,
    'values', jsonb_build_object('photo', v_photo is not null, 'office', v_office, 'officeOwn', c.office_phone, 'email', v_email, 'cardName', c.card_name, 'cardTitle', c.card_title, 'cardEmail', c.card_email,
      'staffName', btrim(concat_ws(' ', p.first_name, p.last_name)), 'staffEmail', nullif(p.email, ''),
      'whatsapp', c.whatsapp, 'mobile', nullif(p.phone_e164, ''), 'booking', v_handle,
      'bookingUrl', c.card_booking_url, 'bookingHours', v_hours),
    'show', jsonb_build_object('photo', coalesce(c.show_photo, true), 'office', coalesce(c.show_office, true), 'email', coalesce(c.show_email, true),
      'whatsapp', coalesce(c.show_whatsapp, true), 'booking', coalesce(c.show_booking, true), 'mobile', coalesce(c.show_mobile, false)),
    'photoSource', case when v_photo is not null then jsonb_build_object('type', 'storage', 'bucket', 'id-photos', 'path', v_photo) end);
end $$;
revoke all on function skyline_private.business_card_state(uuid, boolean) from public, anon, authenticated;

-- rule-policy: security business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): only an admin edits another person's card; Switch view is read-only; no configurable value.
create or replace function public.business_card_admin_save(p_profile uuid, p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(public.cms_is_admin(), false) then raise exception 'Only an admin can edit this card.' using errcode = '42501'; end if;
  -- rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  if not exists (select 1 from hr.staff_profiles where id = p_profile) then raise exception 'Staff member not found.' using errcode = 'P0002'; end if;
  perform skyline_private.business_card_ensure(p_profile, auth.uid());
  perform skyline_private.business_card_apply(p_profile, p);
  insert into public.business_card_events(profile_id, action, reason, actor) values (p_profile, 'updated', 'Edited by an admin', auth.uid());
  return public.business_card_admin_get(p_profile);
end $$;
revoke all on function public.business_card_admin_save(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.business_card_admin_save(uuid, jsonb) to authenticated, service_role;

-- The person's own save: the same values (name, title, email and booking link included).
create or replace function public.business_card_save(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_profile uuid := public.digital_id_my_profile();
begin
  if v_profile is null then raise exception 'You need a staff profile to have a business card.' using errcode = '42501'; end if;
  -- rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  perform skyline_private.business_card_ensure(v_profile, auth.uid());
  perform skyline_private.business_card_apply(v_profile, p);
  insert into public.business_card_events(profile_id, action, actor) values (v_profile, 'updated', auth.uid());
  return skyline_private.business_card_state(v_profile, false);
end $$;
revoke all on function public.business_card_save(jsonb) from public, anon, authenticated;
grant execute on function public.business_card_save(jsonb) to authenticated, service_role;

commit;
