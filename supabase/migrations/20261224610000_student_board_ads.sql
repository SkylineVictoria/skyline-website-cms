-- STUDENT-BOARD part 2 (owner 2026-12-23): ads, saves, SLIT jobs, reports, private chats and alerts.
-- Nothing goes live without an Admin (checked here, not only on the screen). Editing a live ad takes it offline until it is approved again;
-- "Keep longer" alone needs no approval. Two different students reporting an ad hide it until an Admin checks it. Staff read a chat only
-- after a student in it reports it, and every opening is recorded. Additive only.
-- rules-register: STUDENT-BOARD

-- ---------------------------------------------------------------------------------------------------------------------------------
-- What a student may see
-- ---------------------------------------------------------------------------------------------------------------------------------
-- An ad is on the board while it is approved, not hidden, not past its end date (Melbourne), its category is on and its writer may use the board.
create or replace function skyline_private.board_ad_live(a public.board_ads) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an item past its end date disappears at once, before the clean-up runs; no configurable value.
  select a.status = 'live' and not a.hidden and a.ends_on >= skyline_private.board_today()
    and a.tenant_id is not distinct from public.tenant_current()
    and not (a.category = any((skyline_private.board_cfg()).categories_off))
    and (a.student_id is null or skyline_private.board_student_standing(a.student_id) = 'ok');
$$;
revoke all on function skyline_private.board_ad_live(public.board_ads) from public, anon, authenticated;

-- One ad as the screens get it. A student sees another student's first name only; staff see the full name.
create or replace function skyline_private.board_ad_json(a public.board_ads, p_me uuid, p_staff boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'category', a.category, 'title', a.title, 'details', a.details, 'extra', a.extra,
    'priceKind', a.price_kind, 'price', a.price_cents, 'suburb', a.suburb, 'endsOn', a.ends_on, 'pinned', a.pinned, 'photo', a.photo_path,
    'createdAt', a.created_at,
    'who', case when a.kind = 'job' then 'SLIT' when a.past_student then 'Past student' else skyline_private.board_first(a.student_id) end,
    'mine', p_me is not null and a.student_id = p_me,
    'live', skyline_private.board_ad_live(a))
  || case when p_staff or (p_me is not null and a.student_id = p_me) then jsonb_build_object('status', a.status, 'sendBackNote', a.send_back_note,
       'sendBackFields', to_jsonb(a.send_back_fields), 'removedReason', a.removed_reason, 'showDays', a.show_days, 'hidden', a.hidden, 'statusAt', a.status_at)
     else '{}'::jsonb end
  || case when p_staff then jsonb_build_object('studentName', (select s.full_name from public.enrollment_students s where s.id = a.student_id),
       'studentId', a.student_id, 'staffName', (select u.name from public.cms_users u where u.id = a.staff_user), 'hiddenReason', a.hidden_reason,
       'warningHits', to_jsonb(a.warning_hits), 'unsafe', a.unsafe,
       'reports', (select count(*) from public.board_reports r where r.ad_id = a.id and r.state = 'open'))
     else '{}'::jsonb end;
$$;
revoke all on function skyline_private.board_ad_json(public.board_ads, uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Student: the board
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_home(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); v_q text := lower(btrim(coalesce(p->>'q', ''))); v_ads jsonb; v_news jsonb;
begin
  select coalesce(jsonb_agg(skyline_private.board_ad_json(a, v_me, false) order by a.pinned desc,
      case when p->>'sort' = 'price' then coalesce(a.price_cents, case when a.price_kind = 'free' then 0 end) end asc nulls last, a.status_at desc), '[]'::jsonb)
  into v_ads
  from (select * from public.board_ads a where skyline_private.board_ad_live(a)
    and (coalesce(p->>'category', '') = '' or a.category = p->>'category')
    and (coalesce(p->>'kind', '') = '' or a.kind = p->>'kind' or (p->>'kind' = 'offer' and a.kind = 'job'))
    and (v_q = '' or position(v_q in lower(a.title || ' ' || a.details || ' ' || a.suburb)) > 0)
    and (coalesce(p->>'suburb', '') = '' or position(lower(p->>'suburb') in lower(a.suburb)) > 0)
    and (p->>'min' is null or coalesce(a.price_cents, 0) >= (p->>'min')::int)
    and (p->>'max' is null or coalesce(a.price_cents, 0) <= (p->>'max')::int)
    and (not coalesce((p->>'saved')::boolean, false) or exists (select 1 from public.board_saves sv where sv.ad_id = a.id and sv.student_id = v_me))
    order by a.pinned desc, a.status_at desc limit 200) a;
  -- the top unread announcement (pinned first)
  select to_jsonb(x) into v_news from (select n.id, n.kind, n.heading, n.message from public.board_news n
    where skyline_private.board_news_for(n, v_me) and not exists (select 1 from public.board_news_reads r where r.news_id = n.id and r.student_id = v_me)
    order by n.pinned desc, n.starts_at desc limit 1) x;
  return jsonb_build_object('ads', v_ads, 'news', v_news, 'categoriesOff', to_jsonb((skyline_private.board_cfg()).categories_off), 'adDays', (skyline_private.board_cfg()).ad_days,
    'saved', (select coalesce(jsonb_agg(ad_id), '[]'::jsonb) from public.board_saves where student_id = v_me));
end $$;

-- One ad. A student sees a live ad, or their own; staff see any ad of their organisation.
create or replace function public.board_ad(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; a public.board_ads; v_staff boolean;
begin
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then perform skyline_private.board_need_staff(false); v_staff := true; else w.student_id := skyline_private.board_need_student(); v_staff := false; end if;
  select * into a from public.board_ads where id = p_id and tenant_id is not distinct from public.tenant_current();
  if a.id is null or (not v_staff and a.student_id is distinct from w.student_id and not skyline_private.board_ad_live(a)) then
    raise exception 'This ad is not on the board any more.' using errcode = 'P0002';
  end if;
  return skyline_private.board_ad_json(a, w.student_id, v_staff) || jsonb_build_object(
    'saved', exists (select 1 from public.board_saves s where s.ad_id = a.id and s.student_id = w.student_id),
    'interested', exists (select 1 from public.board_interest i where i.ad_id = a.id and i.student_id = w.student_id),
    'chatId', (select c.id from public.board_chats c where c.ad_id = a.id and c.student_id = w.student_id),
    'reported', exists (select 1 from public.board_reports r where r.ad_id = a.id and r.reporter = w.student_id),
    'history', case when w.role = 'admin' then (select coalesce(jsonb_agg(jsonb_build_object('action', h.action, 'note', h.note, 'by', h.actor_name, 'at', h.at) order by h.at desc), '[]'::jsonb)
      from public.board_history h where h.item_id = a.id) end);
end $$;

-- Post or change an ad (student). It always waits for an Admin; a live ad that is changed goes offline until it is approved again.
create or replace function public.board_ad_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); s public.board_settings := skyline_private.board_cfg(); a public.board_ads;
  v_id uuid := nullif(p->>'id', '')::uuid; v_key uuid := nullif(p->>'clientKey', '')::uuid; v_days integer; v_title text; v_details text; v_hits text[]; v_unsafe text[];
  v_price integer; v_pk text := coalesce(p->>'priceKind', 'none'); v_suburb text; v_cat text := p->>'category'; v_kind text := p->>'kind';
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  -- double taps: the same form sent twice is one ad
  if v_id is null and v_key is not null then
    select * into a from public.board_ads where student_id = v_me and client_key = v_key;
    if a.id is not null then return jsonb_build_object('id', a.id, 'status', a.status, 'unsafe', a.unsafe, 'again', true); end if;
  end if;
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the writer ticks that the ad is true and follows SLIT rules; no configurable value.
  if not coalesce((p->>'truth')::boolean, false) then raise exception 'Tick "This is true, and it follows SLIT rules".' using errcode = '22023'; end if;
  if v_kind not in ('offer', 'need') then raise exception 'Choose "I have it" or "I need it".' using errcode = '22023'; end if;
  if v_cat is null or v_cat not in ('rooms', 'buysell', 'books', 'rides', 'jobs', 'help', 'events', 'lost') or v_cat = any(s.categories_off) then raise exception 'Choose a category.' using errcode = '22023'; end if;
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): students share a job only from their own workplace; outside employers cannot post; no configurable value.
  if v_cat = 'jobs' and v_kind = 'offer' and not coalesce((p->'extra'->>'ownWorkplace')::boolean, false) then
    raise exception 'You can only share a job from your own workplace.' using errcode = '22023';
  end if;
  v_title := skyline_private.board_clean(p->>'title', 80);
  if length(v_title) < 3 then raise exception 'Write a short title (3 letters or more).' using errcode = '22023'; end if;
  v_details := skyline_private.board_clean(p->>'details', 2000);
  v_suburb := skyline_private.board_clean(p->>'suburb', 60);
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): the place is a suburb only, never an address; no configurable value.
  if v_suburb ~ '\d' then raise exception 'Write the suburb only, not a street address.' using errcode = '22023'; end if;
  if v_pk not in ('amount', 'free', 'ask', 'none') then raise exception 'Choose how the price is shown.' using errcode = '22023'; end if;
  if v_pk = 'amount' then
    v_price := round(coalesce((p->>'price')::numeric, -1) * 100);
    if v_price not between 0 and 10000000 then raise exception 'Write a price from $0 to $100,000.' using errcode = '22023'; end if;
  end if;
  v_days := coalesce((p->>'days')::int, s.ad_days);
  if v_days not between 1 and s.ad_days then raise exception 'An ad can stay 1 to % days.', s.ad_days using errcode = '22023'; end if;
  v_hits := skyline_private.board_hits(v_title || ' ' || v_details, s.warning_words);
  v_unsafe := skyline_private.board_hits(v_title || ' ' || v_details, s.unsafe_words);
  if v_id is null then
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): open ads each student may have at once (Settings).
    if (select count(*) from public.board_ads where student_id = v_me and status in ('waiting', 'live', 'sent_back') and ends_on >= skyline_private.board_today()) >= s.ads_per_student then
      raise exception 'You already have % open ads. Mark one as gone first.', s.ads_per_student using errcode = '22023';
    end if;
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): at most 5 new ads a day for each student; no configurable value.
    perform skyline_private.board_limit((select count(*) from public.board_ads where student_id = v_me and created_at > now() - interval '1 day'), 5, 'posted');
    insert into public.board_ads(tenant_id, kind, category, title, details, extra, price_kind, price_cents, suburb, student_id, status, show_days, ends_on, warning_hits, unsafe, client_key)
    values (public.tenant_current(), v_kind, v_cat, v_title, v_details, coalesce(p->'extra', '{}'::jsonb), v_pk, v_price, v_suburb, v_me, 'waiting', v_days,
      skyline_private.board_today() + v_days, v_hits, cardinality(v_unsafe) > 0, v_key)
    on conflict do nothing returning * into a;
    if a.id is null then select * into a from public.board_ads where student_id = v_me and client_key = v_key; return jsonb_build_object('id', a.id, 'status', a.status, 'again', true); end if;
  else
    select * into a from public.board_ads where id = v_id and student_id = v_me for update;
    if a.id is null or a.status in ('removed', 'deleted') then raise exception 'This ad cannot be changed.' using errcode = 'P0002'; end if;
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a changed ad (live, sent back or ended) waits for an Admin again; no configurable value.
    update public.board_ads set kind = v_kind, category = v_cat, title = v_title, details = v_details, extra = coalesce(p->'extra', '{}'::jsonb), price_kind = v_pk,
      price_cents = v_price, suburb = v_suburb, status = 'waiting', show_days = v_days,
      ends_on = case when a.ends_on < skyline_private.board_today() or a.status = 'gone' then skyline_private.board_today() + v_days else least(a.ends_on, skyline_private.board_today() + v_days) end,
      send_back_note = null, send_back_fields = '{}', warning_hits = v_hits, unsafe = cardinality(v_unsafe) > 0, status_at = now(), updated_at = now(), delete_after = null
    where id = a.id returning * into a;
  end if;
  if cardinality(v_unsafe) > 0 then perform skyline_private.board_safety_alert('an ad'); end if;
  return jsonb_build_object('id', a.id, 'status', a.status, 'unsafe', cardinality(v_unsafe) > 0);
end $$;

-- The student's own actions on an ad: It's gone, Keep longer, Post it again, Delete.
create or replace function public.board_ad_action(p_id uuid, p_action text, p_days integer default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); s public.board_settings := skyline_private.board_cfg(); a public.board_ads; v_days integer;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into a from public.board_ads where id = p_id and student_id = v_me for update;
  if a.id is null then raise exception 'This ad was not found.' using errcode = 'P0002'; end if;
  if p_action = 'gone' then
    if a.status not in ('live', 'waiting', 'sent_back') then raise exception 'This ad is not open.' using errcode = '22023'; end if;
    update public.board_ads set status = 'gone', status_at = now(), updated_at = now() where id = a.id;
  elsif p_action = 'keep_longer' then
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): "Keep longer" with no other change needs no new approval, up to the longest an ad may stay; no configurable value.
    if a.status not in ('live', 'waiting', 'sent_back') or a.ends_on < skyline_private.board_today() then raise exception 'Only an open ad can stay longer. Post it again instead.' using errcode = '22023'; end if;
    v_days := coalesce(p_days, s.ad_days);
    if v_days not between 1 and s.ad_days then raise exception 'An ad can stay 1 to % days.', s.ad_days using errcode = '22023'; end if;
    update public.board_ads set ends_on = greatest(a.ends_on, skyline_private.board_today() + v_days), updated_at = now() where id = a.id;
  elsif p_action = 'repost' then
    if a.status not in ('gone', 'live', 'waiting') or (a.status in ('live', 'waiting') and a.ends_on >= skyline_private.board_today()) then raise exception 'Only an ended ad can be posted again.' using errcode = '22023'; end if;
    if (select count(*) from public.board_ads where student_id = v_me and id <> a.id and status in ('waiting', 'live', 'sent_back') and ends_on >= skyline_private.board_today()) >= s.ads_per_student then
      raise exception 'You already have % open ads. Mark one as gone first.', s.ads_per_student using errcode = '22023';
    end if;
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an ad posted again waits for an Admin; no configurable value.
    update public.board_ads set status = 'waiting', ends_on = skyline_private.board_today() + least(a.show_days, s.ad_days), status_at = now(), updated_at = now(), delete_after = null where id = a.id;
  elsif p_action = 'delete' then
    perform skyline_private.board_ad_delete(a.id);
    return jsonb_build_object('id', a.id, 'deleted', true);
  else raise exception 'Unknown action.' using errcode = '22023';
  end if;
  return public.board_ad(a.id);
end $$;

-- Deleting an ad takes its photo file, chats, messages, saves, alerts and interested names with it. A reported ad stays for staff only
-- until its delete date (the reports and reported chats with it).
create or replace function skyline_private.board_ad_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.board_ads; s public.board_settings := skyline_private.board_cfg();
begin
  select * into a from public.board_ads where id = p_id;
  if a.id is null then return; end if;
  if exists (select 1 from public.board_reports r where r.ad_id = a.id) or exists (select 1 from public.board_chats c where c.ad_id = a.id and c.reported_at is not null) then
    update public.board_ads set status = 'deleted', status_at = now(), updated_at = now(), delete_after = skyline_private.board_today() + make_interval(months => s.keep_months) where id = a.id;
    delete from public.board_saves where ad_id = a.id;
    delete from public.board_interest where ad_id = a.id;
    delete from public.board_alerts where ad_id = a.id;
    delete from public.board_chats where ad_id = a.id and reported_at is null;
  else
    if a.photo_path is not null then insert into public.board_file_queue(path) values (a.photo_path) on conflict do nothing; end if;
    delete from public.board_ads where id = a.id;
  end if;
end $$;
revoke all on function skyline_private.board_ad_delete(uuid) from public, anon, authenticated;

create or replace function public.board_save_toggle(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); a public.board_ads;
begin
  select * into a from public.board_ads where id = p_id;
  if a.id is null or not skyline_private.board_ad_live(a) then raise exception 'This ad is not on the board any more.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.board_saves where ad_id = p_id and student_id = v_me) then delete from public.board_saves where ad_id = p_id and student_id = v_me; return jsonb_build_object('saved', false); end if;
  insert into public.board_saves(ad_id, student_id) values (p_id, v_me) on conflict do nothing;
  return jsonb_build_object('saved', true);
end $$;

create or replace function public.board_my_ads() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  return coalesce((select jsonb_agg(skyline_private.board_ad_json(a, v_me, false) || jsonb_build_object('ended', a.ends_on < skyline_private.board_today(),
      'chats', (select count(*) from public.board_chats c where c.ad_id = a.id)) order by a.status_at desc)
    from public.board_ads a where a.student_id = v_me and a.status <> 'deleted'), '[]'::jsonb);
end $$;

-- A SLIT job: "I am interested" (one tap; a second tap takes it back).
create or replace function public.board_interest_toggle(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); a public.board_ads;
begin
  select * into a from public.board_ads where id = p_id;
  if a.id is null or a.kind <> 'job' or not skyline_private.board_ad_live(a) then raise exception 'This job is not on the board any more.' using errcode = 'P0002'; end if;
  if exists (select 1 from public.board_interest where ad_id = p_id and student_id = v_me) then
    delete from public.board_interest where ad_id = p_id and student_id = v_me; return jsonb_build_object('interested', false);
  end if;
  insert into public.board_interest(ad_id, student_id) values (p_id, v_me) on conflict do nothing;
  return jsonb_build_object('interested', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_report(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); v_kind text := p->>'kind'; v_id uuid := (p->>'id')::uuid; v_reason text := p->>'reason';
  a public.board_ads; c public.board_chats; t public.board_topics; r public.board_replies; v_new integer;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if v_reason is null or v_reason not in ('scam', 'unsafe', 'rude', 'assessment', 'wrong', 'other') then raise exception 'Choose why you are reporting it.' using errcode = '22023'; end if;
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): at most 10 reports a day for each student; no configurable value.
  perform skyline_private.board_limit((select count(*) from public.board_reports where reporter = v_me and created_at > now() - interval '1 day'), 10, 'reported');
  if v_kind = 'ad' then
    select * into a from public.board_ads where id = v_id;
    if a.id is null or not skyline_private.board_ad_live(a) then raise exception 'This ad is not on the board any more.' using errcode = 'P0002'; end if;
    if a.student_id = v_me then raise exception 'You cannot report your own ad.' using errcode = '22023'; end if;
    insert into public.board_reports(tenant_id, kind, ad_id, reporter, reason, note) values (public.tenant_current(), 'ad', a.id, v_me, v_reason, skyline_private.board_clean(p->>'note', 500))
    on conflict do nothing; get diagnostics v_new = row_count;
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): two different students reporting an ad hide it until an Admin checks it; no configurable value.
    if (select count(distinct reporter) from public.board_reports where ad_id = a.id and state = 'open') >= 2 then
      update public.board_ads set hidden = true, hidden_reason = 'reports', updated_at = now() where id = a.id and not hidden;
    end if;
  elsif v_kind = 'chat' then
    select * into c from public.board_chats where id = v_id and (student_id = v_me or owner_student = v_me);
    if c.id is null then raise exception 'This chat was not found.' using errcode = 'P0002'; end if;
    insert into public.board_reports(tenant_id, kind, chat_id, reporter, reason, note) values (public.tenant_current(), 'chat', c.id, v_me, v_reason, skyline_private.board_clean(p->>'note', 500))
    on conflict do nothing; get diagnostics v_new = row_count;
    update public.board_chats set reported_at = coalesce(reported_at, now()), checked_at = null where id = c.id;
  elsif v_kind = 'topic' then
    select * into t from public.board_topics where id = v_id and tenant_id is not distinct from public.tenant_current() and status in ('live', 'closed');
    if t.id is null then raise exception 'This discussion was not found.' using errcode = 'P0002'; end if;
    insert into public.board_reports(tenant_id, kind, topic_id, reporter, reason, note) values (public.tenant_current(), 'topic', t.id, v_me, v_reason, skyline_private.board_clean(p->>'note', 500))
    on conflict do nothing; get diagnostics v_new = row_count;
  elsif v_kind = 'reply' then
    select r2.* into r from public.board_replies r2 join public.board_topics t2 on t2.id = r2.topic_id where r2.id = v_id and t2.tenant_id is not distinct from public.tenant_current() and r2.status = 'live';
    if r.id is null then raise exception 'This reply was not found.' using errcode = 'P0002'; end if;
    insert into public.board_reports(tenant_id, kind, reply_id, reporter, reason, note) values (public.tenant_current(), 'reply', r.id, v_me, v_reason, skyline_private.board_clean(p->>'note', 500))
    on conflict do nothing; get diagnostics v_new = row_count;
  else raise exception 'Unknown item.' using errcode = '22023';
  end if;
  if v_reason = 'unsafe' and v_new > 0 then perform skyline_private.board_safety_alert('a report'); end if;
  return jsonb_build_object('reported', true, 'unsafe', v_reason = 'unsafe');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Private chats
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function skyline_private.board_chat_json(c public.board_chats, p_me uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', c.id, 'adId', c.ad_id, 'adTitle', a.title, 'category', a.category, 'kind', a.kind,
    'with', case when c.staff_side then 'SLIT' when c.student_id = p_me then skyline_private.board_first(c.owner_student) else skyline_private.board_first(c.student_id) end,
    'side', case when c.student_id = p_me then 'student' else 'owner' end,
    'lastAt', c.last_at, 'unread', c.last_at > coalesce(case when c.student_id = p_me then c.student_read_at else c.owner_read_at end, '-infinity'),
    'blocked', c.blocked_by is not null, 'blockedByMe', c.blocked_by = case when c.student_id = p_me then 'student' else 'owner' end,
    'reported', c.reported_at is not null,
    'last', (select left(m.body, 80) from public.board_messages m where m.chat_id = c.id order by m.created_at desc limit 1))
  from public.board_ads a where a.id = c.ad_id;
$$;
revoke all on function skyline_private.board_chat_json(public.board_chats, uuid) from public, anon, authenticated;

create or replace function public.board_chats() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  return coalesce((select jsonb_agg(skyline_private.board_chat_json(c, v_me) order by c.last_at desc) from public.board_chats c
    join public.board_ads a on a.id = c.ad_id and a.status <> 'deleted'
    where c.student_id = v_me or c.owner_student = v_me), '[]'::jsonb);
end $$;

-- "Message": opens (or makes) the one chat between this student and the ad's writer.
create or replace function public.board_chat_start(p_ad uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); a public.board_ads; c public.board_chats;
begin
  select * into c from public.board_chats where ad_id = p_ad and student_id = v_me;
  if c.id is not null then return jsonb_build_object('id', c.id); end if;
  select * into a from public.board_ads where id = p_ad;
  if a.id is null or not skyline_private.board_ad_live(a) then raise exception 'This ad is not on the board any more.' using errcode = 'P0002'; end if;
  if a.kind = 'job' then raise exception 'For a SLIT job, tap "I am interested". SLIT will invite you to talk.' using errcode = '22023'; end if;
  if a.student_id = v_me then raise exception 'This is your own ad.' using errcode = '22023'; end if;
  if a.student_id is null then raise exception 'This ad has no one to message.' using errcode = '22023'; end if;
  insert into public.board_chats(tenant_id, ad_id, student_id, owner_student, student_read_at) values (public.tenant_current(), a.id, v_me, a.student_id, now())
  on conflict (ad_id, student_id) do nothing returning * into c;
  if c.id is null then select * into c from public.board_chats where ad_id = p_ad and student_id = v_me; end if;
  return jsonb_build_object('id', c.id);
end $$;

-- The messages of one chat. A student reads their own chats; staff read a chat only after a student in it reported it (each opening recorded),
-- or a SLIT job chat they are part of.
create or replace function public.board_chat(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; c public.board_chats; v_side text; a public.board_ads;
begin
  select * into w from skyline_private.board_who();
  select * into c from public.board_chats where id = p_id and tenant_id is not distinct from public.tenant_current();
  if w.role in ('admin', 'staff') then
    perform skyline_private.board_need_staff(false);
    if c.id is null then raise exception 'This chat was not found.' using errcode = 'P0002'; end if;
    select * into a from public.board_ads where id = c.ad_id;
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): staff read a private chat only after a student in it reports it; no configurable value.
    if not c.staff_side and c.reported_at is null then raise exception 'Staff can read a chat only after a student in it reports it.' using errcode = '42501'; end if;
    if c.staff_side and w.role <> 'admin' and a.staff_user is distinct from (select u.id from public.cms_users u where u.auth_user_id = public.staff_mfa_uid()) then
      raise exception 'Only an Admin or the person who posted this job can read it.' using errcode = '42501';
    end if;
    if not c.staff_side and w.role <> 'admin' then raise exception 'Only an Admin can do this.' using errcode = '42501'; end if;
    if not c.staff_side then perform skyline_private.board_log('chat', c.id, 'opened_reported_chat'); end if;
    v_side := 'staff';
  else
    w.student_id := skyline_private.board_need_student();
    if c.id is null or (c.student_id <> w.student_id and c.owner_student is distinct from w.student_id) then raise exception 'This chat was not found.' using errcode = 'P0002'; end if;
    v_side := case when c.student_id = w.student_id then 'student' else 'owner' end;
    if v_side = 'student' then update public.board_chats set student_read_at = now() where id = c.id; else update public.board_chats set owner_read_at = now() where id = c.id; end if;
    update public.board_alerts set read_at = now() where student_id = w.student_id and chat_id = c.id and read_at is null;
  end if;
  return coalesce(skyline_private.board_chat_json(c, w.student_id), '{}'::jsonb) || jsonb_build_object('me', v_side,
    'studentName', case when v_side = 'staff' then (select s.full_name from public.enrollment_students s where s.id = c.student_id) end,
    'ownerName', case when v_side = 'staff' then coalesce((select s.full_name from public.enrollment_students s where s.id = c.owner_student), 'SLIT') end,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'from', m.sender, 'mine', m.sender = v_side, 'body', m.body, 'at', m.created_at) order by m.created_at)
      from public.board_messages m where m.chat_id = c.id), '[]'::jsonb));
end $$;

create or replace function public.board_chat_send(p_id uuid, p_body text, p_key uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; c public.board_chats; a public.board_ads; v_side text; v_body text := skyline_private.board_clean(p_body, 1000); v_to uuid; v_staff text; v_unsafe text[];
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into w from skyline_private.board_who();
  select * into c from public.board_chats where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if c.id is null then raise exception 'This chat was not found.' using errcode = 'P0002'; end if;
  select * into a from public.board_ads where id = c.ad_id;
  if w.role in ('admin', 'staff') then
    perform skyline_private.board_need_staff(false);
    select u.id into v_staff from public.cms_users u where u.auth_user_id = public.staff_mfa_uid();
    if not c.staff_side or (w.role <> 'admin' and a.staff_user is distinct from v_staff) then raise exception 'You cannot write in this chat.' using errcode = '42501'; end if;
    v_side := 'staff'; v_to := c.student_id;
  else
    w.student_id := skyline_private.board_need_student();
    if c.student_id <> w.student_id and c.owner_student is distinct from w.student_id then raise exception 'This chat was not found.' using errcode = 'P0002'; end if;
    v_side := case when c.student_id = w.student_id then 'student' else 'owner' end;
    v_to := case when v_side = 'student' then c.owner_student else c.student_id end;
    if c.blocked_by is not null then raise exception 'You cannot send messages in this chat.' using errcode = '22023'; end if;
    if a.status = 'deleted' then raise exception 'This ad was deleted.' using errcode = '22023'; end if;
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): at most 30 messages in 10 minutes for each student; no configurable value.
    perform skyline_private.board_limit((select count(*) from public.board_messages m join public.board_chats c2 on c2.id = m.chat_id
      where m.created_at > now() - interval '10 minutes' and ((m.sender = 'student' and c2.student_id = w.student_id) or (m.sender = 'owner' and c2.owner_student = w.student_id))), 30, 'sent');
  end if;
  if v_body = '' then raise exception 'Write a message.' using errcode = '22023'; end if;
  if p_key is not null and exists (select 1 from public.board_messages where chat_id = c.id and client_key = p_key) then return jsonb_build_object('sent', true, 'again', true); end if;
  insert into public.board_messages(chat_id, sender, staff_user, body, client_key) values (c.id, v_side, v_staff, v_body, p_key) on conflict do nothing;
  update public.board_chats set last_at = now(),
    student_read_at = case when v_side = 'student' then now() else student_read_at end, owner_read_at = case when v_side = 'owner' then now() else owner_read_at end
  where id = c.id;
  perform skyline_private.board_alert(v_to, 'message', 'New message about "' || a.title || '"', 'message:' || c.id, a.id, null, c.id);
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): safety words in a chat flag it to staff, so an Admin can read it; no configurable value.
  v_unsafe := skyline_private.board_hits(v_body, (skyline_private.board_cfg()).unsafe_words);
  if cardinality(v_unsafe) > 0 and v_side <> 'staff' then
    insert into public.board_reports(tenant_id, kind, chat_id, reporter, reason) values (public.tenant_current(), 'chat', c.id, null, 'safety_words') on conflict do nothing;
    update public.board_chats set reported_at = coalesce(reported_at, now()), checked_at = null where id = c.id;
    perform skyline_private.board_safety_alert('a private chat');
  end if;
  return jsonb_build_object('sent', true, 'unsafe', cardinality(v_unsafe) > 0);
end $$;

create or replace function public.board_chat_block(p_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); c public.board_chats; v_side text;
begin
  select * into c from public.board_chats where id = p_id and (student_id = v_me or owner_student = v_me) for update;
  if c.id is null then raise exception 'This chat was not found.' using errcode = 'P0002'; end if;
  if c.staff_side then raise exception 'A chat with SLIT cannot be blocked. Report it if something is wrong.' using errcode = '22023'; end if;
  v_side := case when c.student_id = v_me then 'student' else 'owner' end;
  if p_on then update public.board_chats set blocked_by = coalesce(blocked_by, v_side) where id = c.id;
  elsif c.blocked_by = v_side then update public.board_chats set blocked_by = null where id = c.id;
  end if;
  return jsonb_build_object('blocked', p_on);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Alerts
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_alerts() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'count', a.count, 'adId', a.ad_id, 'topicId', a.topic_id,
      'chatId', a.chat_id, 'read', a.read_at is not null, 'at', a.updated_at) order by a.updated_at desc)
    from public.board_alerts a where a.student_id = v_me), '[]'::jsonb);
end $$;

create or replace function public.board_alerts_read(p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  update public.board_alerts set read_at = now() where student_id = v_me and read_at is null and (p_id is null or id = p_id);
  return jsonb_build_object('ok', true);
end $$;
