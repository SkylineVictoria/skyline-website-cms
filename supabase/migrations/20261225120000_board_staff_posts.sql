-- BOARD-STAFF-POSTS (owner 2026-12-24: "fix admin screens on student board, it looks very dull and empty, allow admin to post the things also").
-- SLIT staff post ordinary ads too (a room, books, a ride, an event, lost and found), shown to students as "SLIT". An Admin's own goes live at
-- once; other staff's waits for an Admin, as jobs do. A student answers one with "I am interested" and SLIT invites them to talk.
-- board_overview answers the new Overview screen in one call. Additive only; no table changes.
-- rules-register: BOARD-STAFF-POSTS
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- An ad or job written by SLIT itself (not by a student who is here or has left).
create or replace function skyline_private.board_is_slit(a public.board_ads) returns boolean
language sql immutable set search_path = '' as $$
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): who wrote the ad; no configurable value.
  select a.student_id is null and not a.past_student;
$$;
revoke all on function skyline_private.board_is_slit(public.board_ads) from public, anon, authenticated;

create or replace function skyline_private.board_ad_json(a public.board_ads, p_me uuid, p_staff boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'category', a.category, 'title', a.title, 'details', a.details, 'extra', a.extra,
    'priceKind', a.price_kind, 'price', a.price_cents, 'suburb', a.suburb, 'endsOn', a.ends_on, 'pinned', a.pinned, 'photo', a.photo_path,
    'createdAt', a.created_at,
    'who', case when skyline_private.board_is_slit(a) then 'SLIT' when a.past_student then 'Past student' else skyline_private.board_first(a.student_id) end,
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    'mine', p_me is not null and a.student_id = p_me,
    'live', skyline_private.board_ad_live(a), 'slit', skyline_private.board_is_slit(a))
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  || case when p_staff or (p_me is not null and a.student_id = p_me) then jsonb_build_object('status', a.status, 'sendBackNote', a.send_back_note,
       'sendBackFields', to_jsonb(a.send_back_fields), 'removedReason', a.removed_reason, 'showDays', a.show_days, 'hidden', a.hidden, 'statusAt', a.status_at)
     else '{}'::jsonb end
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  || case when p_staff then jsonb_build_object('studentName', (select s.full_name from public.enrollment_students s where s.id = a.student_id),
       'studentId', a.student_id, 'staffName', (select u.name from public.cms_users u where u.id = a.staff_user), 'hiddenReason', a.hidden_reason,
       'warningHits', to_jsonb(a.warning_hits), 'unsafe', a.unsafe,
       'reports', (select count(*) from public.board_reports r where r.ad_id = a.id and r.state = 'open'))
     else '{}'::jsonb end;
$$;

-- "I am interested" on a SLIT job or ad (one tap; a second tap takes it back).
create or replace function public.board_interest_toggle(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); a public.board_ads;
begin
  select * into a from public.board_ads where id = p_id;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): only a SLIT job or ad takes interest; a student's ad is messaged; no configurable value.
  if a.id is null or not skyline_private.board_is_slit(a) or not skyline_private.board_ad_live(a) then raise exception 'This is not on the board any more.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.board_interest where ad_id = p_id and student_id = v_me) then
    delete from public.board_interest where ad_id = p_id and student_id = v_me; return jsonb_build_object('interested', false);
  end if;
  insert into public.board_interest(ad_id, student_id) values (p_id, v_me) on conflict do nothing;
  return jsonb_build_object('interested', true);
end $$;

create or replace function public.board_chat_start(p_ad uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); a public.board_ads; c public.board_chats;
begin
  select * into c from public.board_chats where ad_id = p_ad and student_id = v_me;
  if c.id is not null then return jsonb_build_object('id', c.id); end if;
  select * into a from public.board_ads where id = p_ad;
  if a.id is null or not skyline_private.board_ad_live(a) then raise exception 'This ad is not on the board any more.' using errcode = 'P0002'; end if;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): SLIT invites a student to talk, on its jobs and its ads; no configurable value.
  if skyline_private.board_is_slit(a) then raise exception 'For a SLIT job or ad, tap "I am interested". SLIT will invite you to talk.' using errcode = '22023'; end if;
  if a.student_id = v_me then raise exception 'This is your own ad.' using errcode = '22023'; end if;
  if a.student_id is null then raise exception 'This ad has no one to message.' using errcode = '22023'; end if;
  insert into public.board_chats(tenant_id, ad_id, student_id, owner_student, student_read_at) values (public.tenant_current(), a.id, v_me, a.student_id, now())
  on conflict (ad_id, student_id) do nothing returning * into c;
  if c.id is null then select * into c from public.board_chats where ad_id = p_ad and student_id = v_me; end if;
  return jsonb_build_object('id', c.id);
end $$;

create or replace function public.board_ad_photo_check(p_ad uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; a public.board_ads;
begin
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then perform skyline_private.board_need_staff(false); else w.student_id := skyline_private.board_need_student(); end if;
  select * into a from public.board_ads where id = p_ad and tenant_id is not distinct from public.tenant_current();
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if a.id is null or a.status in ('removed', 'deleted') or (w.student_id is not null and a.student_id is distinct from w.student_id)
    or (w.student_id is null and (not skyline_private.board_is_slit(a) or (w.role <> 'admin' and a.staff_user is distinct from skyline_private.board_me_staff()))) then
    raise exception 'You cannot add a photo to this ad.' using errcode = '42501';
  end if;
  return jsonb_build_object('folder', coalesce(a.tenant_id::text, 'main') || '/' || a.id);
end $$;

create or replace function public.board_ad_photo_set(p_ad uuid, p_path text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_folder text := public.board_ad_photo_check(p_ad)->>'folder'; a public.board_ads; w record; v_wait boolean;
begin
  if p_path is not null and (p_path !~ ('^' || v_folder || '/[0-9a-f-]{36}\.(jpg|png|webp)$') or not exists (select 1 from storage.objects o where o.bucket_id = 'board-photos' and o.name = p_path)) then
    raise exception 'The photo was not found. Add it again.' using errcode = '22023';
  end if;
  select * into a from public.board_ads where id = p_ad for update;
  if a.photo_path is not null and a.photo_path is distinct from p_path then insert into public.board_file_queue(path) values (a.photo_path) on conflict do nothing; end if;
  select * into w from skyline_private.board_who();
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): a changed photo is a change, so it waits for an Admin again, unless an Admin changed it; no configurable value.
  v_wait := w.role is distinct from 'admin' and a.status in ('live', 'sent_back');
  update public.board_ads set photo_path = p_path, updated_at = now(),
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    status = case when v_wait then 'waiting' else a.status end,
    status_at = case when v_wait then now() else a.status_at end
  where id = a.id;
  return jsonb_build_object('photo', p_path);
end $$;

-- Everything SLIT posted (jobs and ads) with the interested students. An Admin sees all of it, other staff their own.
create or replace function public.board_jobs_admin() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff();
begin
  return coalesce((select jsonb_agg(skyline_private.board_ad_json(a, null, true) || jsonb_build_object('canEdit', v_role = 'admin' or a.staff_user = v_me,
      -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      'ended', a.ends_on < skyline_private.board_today() or a.status = 'gone',
      'interestedList', coalesce((select jsonb_agg(jsonb_build_object('studentId', i.student_id, 'name', s.full_name, 'at', i.created_at, 'invitedAt', i.invited_at,
          'chatId', (select c.id from public.board_chats c where c.ad_id = a.id and c.student_id = i.student_id),
          'replied', coalesce((select m.sender = 'student' from public.board_messages m join public.board_chats c on c.id = m.chat_id where c.ad_id = a.id and c.student_id = i.student_id
            order by m.created_at desc limit 1), false)) order by i.created_at)
        -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
        from public.board_interest i join public.enrollment_students s on s.id = i.student_id where i.ad_id = a.id), '[]'::jsonb)) order by a.status_at desc)
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    from public.board_ads a where skyline_private.board_is_slit(a) and a.tenant_id is not distinct from public.tenant_current() and a.status <> 'deleted'
      and (v_role = 'admin' or a.staff_user = v_me)), '[]'::jsonb);
end $$;

create or replace function public.board_job_invite(p_ad uuid, p_student uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); a public.board_ads; c public.board_chats;
begin
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select x.* into a from public.board_ads x where x.id = p_ad and skyline_private.board_is_slit(x) and x.tenant_id is not distinct from public.tenant_current();
  if a.id is null or (v_role <> 'admin' and a.staff_user is distinct from v_me) then raise exception 'This was not found.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.board_interest where ad_id = a.id and student_id = p_student) then raise exception 'This student is not interested in it.' using errcode = '22023'; end if;
  if skyline_private.board_student_standing(p_student) <> 'ok' then raise exception 'This student cannot use the board now.' using errcode = '22023'; end if;
  insert into public.board_chats(tenant_id, ad_id, student_id, owner_student, staff_side) values (public.tenant_current(), a.id, p_student, null, true)
  on conflict (ad_id, student_id) do nothing returning * into c;
  if c.id is null then select * into c from public.board_chats where ad_id = a.id and student_id = p_student; end if;
  update public.board_interest set invited_at = coalesce(invited_at, now()) where ad_id = a.id and student_id = p_student;
  perform skyline_private.board_alert(p_student, 'job_invite', 'SLIT invited you to talk about "' || a.title || '"', 'invite:' || c.id, a.id, null, c.id);
  perform skyline_private.board_log('ad', a.id, 'invited_to_talk');
  return jsonb_build_object('chatId', c.id);
end $$;

create or replace function public.board_job_close(p_ad uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); a public.board_ads;
begin
  select x.* into a from public.board_ads x where x.id = p_ad and skyline_private.board_is_slit(x) and x.tenant_id is not distinct from public.tenant_current() for update;
  if a.id is null or (v_role <> 'admin' and a.staff_user is distinct from v_me) then raise exception 'This was not found.' using errcode = 'P0002'; end if;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if a.status = 'gone' then raise exception 'Already done. It is closed.' using errcode = '40001'; end if;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  update public.board_ads set status = 'gone', pinned = false, status_at = now(), updated_at = now() where id = a.id;
  perform skyline_private.board_log('ad', a.id, 'job_closed');
  return jsonb_build_object('ok', true);
end $$;

-- Post or change a SLIT ad (not a job: board_job_save).
create or replace function public.board_staff_ad_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); s public.board_settings := skyline_private.board_cfg(); a public.board_ads;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  v_id uuid := nullif(p->>'id', '')::uuid; v_key uuid := nullif(p->>'clientKey', '')::uuid; v_days integer := coalesce((p->>'days')::int, s.ad_days);
  v_title text := skyline_private.board_clean(p->>'title', 80); v_details text := skyline_private.board_clean(p->>'details', 2000); v_suburb text := skyline_private.board_clean(p->>'suburb', 60);
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  v_pk text := coalesce(p->>'priceKind', 'none'); v_price integer; v_cat text := p->>'category'; v_kind text := coalesce(p->>'kind', 'offer'); v_status text; v_name text; v_hits text[];
begin
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if v_kind not in ('offer', 'need') then raise exception 'Choose "We have it" or "We need it".' using errcode = '22023'; end if;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): a SLIT job has its own form with pay and hours, so an ad cannot be in Jobs; no configurable value.
  if v_cat is null or v_cat not in ('rooms', 'buysell', 'books', 'rides', 'help', 'events', 'lost') or v_cat = any(s.categories_off) then raise exception 'Choose a category.' using errcode = '22023'; end if;
  if length(v_title) < 3 then raise exception 'Write a short title (3 letters or more).' using errcode = '22023'; end if;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if v_pk not in ('amount', 'free', 'ask', 'none') then raise exception 'Choose how the price is shown.' using errcode = '22023'; end if;
  if v_pk = 'amount' then
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    v_price := round(coalesce((p->>'price')::numeric, -1) * 100);
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): the same price limits as a student's ad; no configurable value.
    if v_price not between 0 and 10000000 then raise exception 'Write a price from $0 to $100,000.' using errcode = '22023'; end if;
  end if;
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if v_days not between 1 and s.ad_days then raise exception 'An ad can stay 1 to % days.', s.ad_days using errcode = '22023'; end if;
  v_hits := skyline_private.board_hits(v_title || ' ' || v_details, s.warning_words);
  -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): an Admin's own ad goes live when posted; other staff's waits for an Admin; no configurable value.
  v_status := case when v_role = 'admin' then 'live' else 'waiting' end;
  select name into v_name from public.cms_users where id = v_me;
  if v_id is null then
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    if v_key is not null then select * into a from public.board_ads where staff_user = v_me and client_key = v_key; if a.id is not null then return jsonb_build_object('id', a.id, 'status', a.status, 'again', true); end if; end if;
    insert into public.board_ads(tenant_id, kind, category, title, details, price_kind, price_cents, suburb, staff_user, status, show_days, ends_on, client_key, warning_hits, decided_by, decided_at)
    values (public.tenant_current(), v_kind, v_cat, v_title, v_details, v_pk, v_price, v_suburb, v_me, v_status, v_days, skyline_private.board_today() + v_days, v_key, v_hits,
      -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      case when v_status = 'live' then v_name end, case when v_status = 'live' then now() end)
    on conflict do nothing returning * into a;
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    if a.id is null then select * into a from public.board_ads where staff_user = v_me and client_key = v_key; return jsonb_build_object('id', a.id, 'status', a.status, 'again', true); end if;
  else
    select x.* into a from public.board_ads x where x.id = v_id and x.kind <> 'job' and skyline_private.board_is_slit(x) and x.tenant_id is not distinct from public.tenant_current() for update;
    if a.id is null or (v_role <> 'admin' and a.staff_user is distinct from v_me) then raise exception 'This ad was not found.' using errcode = 'P0002'; end if;
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    if a.status in ('removed', 'deleted') then raise exception 'This ad cannot be changed.' using errcode = '22023'; end if;
    update public.board_ads set kind = v_kind, category = v_cat, title = v_title, details = v_details, price_kind = v_pk, price_cents = v_price, suburb = v_suburb, show_days = v_days,
      -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      ends_on = skyline_private.board_today() + v_days, status = v_status, warning_hits = v_hits, send_back_note = null, send_back_fields = '{}', delete_after = null,
      -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      decided_by = case when v_status = 'live' then v_name end, decided_at = case when v_status = 'live' then now() end, status_at = now(), updated_at = now()
    where id = a.id returning * into a;
  end if;
  perform skyline_private.board_log('ad', a.id, case when v_id is null then 'slit_ad_posted' else 'slit_ad_changed' end);
  return jsonb_build_object('id', a.id, 'status', a.status);
end $$;

-- What the form of a SLIT ad may offer: the longest an ad stays and the categories that are off (the settings themselves are for an Admin).
create or replace function public.board_ad_limits() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.board_settings := skyline_private.board_cfg();
begin
  perform skyline_private.board_need_staff(false);
  return jsonb_build_object('adDays', s.ad_days, 'categoriesOff', to_jsonb(s.categories_off));
end $$;

-- The Overview: what students see on the board now, and what waits for staff. Other staff get what a student sees (first names only).
create or replace function public.board_overview() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); v_t uuid := public.tenant_current(); v_admin boolean := v_role = 'admin'; v_today date := skyline_private.board_today();
begin
  return jsonb_build_object(
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): full names only for an Admin; no configurable value.
    'ads', coalesce((select jsonb_agg(skyline_private.board_ad_json(x, null, v_admin) order by x.pinned desc, x.status_at desc) from (select a.* from public.board_ads a
      where a.tenant_id is not distinct from v_t and skyline_private.board_ad_live(a) order by a.pinned desc, a.status_at desc limit 6) x), '[]'::jsonb),
    'liveAds', (select count(*) from public.board_ads a where a.tenant_id is not distinct from v_t and skyline_private.board_ad_live(a)),
    'news', coalesce((select jsonb_agg(skyline_private.board_news_json(x) order by x.pinned desc, x.starts_at desc) from (select n.* from public.board_news n
      -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      where n.tenant_id is not distinct from v_t and n.status = 'live' and n.starts_at <= now() and n.ends_on >= v_today order by n.pinned desc, n.starts_at desc limit 3) x), '[]'::jsonb),
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    'liveNews', (select count(*) from public.board_news n where n.tenant_id is not distinct from v_t and n.status = 'live' and n.starts_at <= now() and n.ends_on >= v_today),
    'topics', coalesce((select jsonb_agg(skyline_private.board_topic_json(x, null, false) order by x.pinned desc, x.last_activity_at desc) from (select t.* from public.board_topics t
      -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
      where t.tenant_id is not distinct from v_t and t.status = 'live' order by t.pinned desc, t.last_activity_at desc limit 4) x), '[]'::jsonb),
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    'openTopics', (select count(*) from public.board_topics t where t.tenant_id is not distinct from v_t and t.status = 'live'),
    -- students who tapped "I am interested" and were not invited yet, or who answered last in a chat with SLIT
    -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    'waitingForSlit', (select count(*) from public.board_interest i join public.board_ads a on a.id = i.ad_id where a.tenant_id is not distinct from v_t and a.status = 'live' and skyline_private.board_is_slit(a)
      and (v_admin or a.staff_user = v_me) and (i.invited_at is null or (select m.sender from public.board_messages m join public.board_chats c on c.id = m.chat_id
        -- rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
        where c.ad_id = a.id and c.student_id = i.student_id order by m.created_at desc limit 1) = 'student')));
end $$;

do $g$ declare f text; begin
  foreach f in array array['public.board_staff_ad_save(jsonb)', 'public.board_overview()', 'public.board_ad_limits()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f); execute format('grant execute on function %s to authenticated', f); end loop; end $g$;
commit;
