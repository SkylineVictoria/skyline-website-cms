-- STUDENT-BOARD part 3 (owner 2026-12-23): announcements (News) and discussions (Talk).
-- An announcement reaches only the students it is for (everyone, one course, or new students), from its Melbourne start time to its end date.
-- New discussions wait for an Admin; a safe reply shows at once, a reply with a warning word waits (or every reply waits, in Settings).
-- A hidden name never leaves the server for other students. Additive only.
-- rules-register: STUDENT-BOARD

-- Is this announcement for this student, now?
create or replace function skyline_private.board_news_for(n public.board_news, p_student uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select n.status = 'live' and n.starts_at <= now() and n.ends_on >= skyline_private.board_today()
    and n.tenant_id is not distinct from public.tenant_current()
    and case n.audience
      when 'all' then true
      when 'course' then exists (select 1 from public.intake_enrolments e where e.student_id = p_student and e.course_id = n.course_id and e.archived_at is null
        and e.status in ('tentative', 'active', 'deferred', 'suspended'))
      -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a new student is one whose course started in the last 60 days or starts later; no configurable value.
      when 'new' then (select min(coalesce(e.actual_start_date, e.course_start_date, e.planned_start_date)) from public.intake_enrolments e where e.student_id = p_student
        and e.archived_at is null and e.status in ('tentative', 'active', 'deferred', 'suspended')) >= skyline_private.board_today() - 60
      else false end;
$$;
revoke all on function skyline_private.board_news_for(public.board_news, uuid) from public, anon, authenticated;

create or replace function public.board_news() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'heading', n.heading, 'message', n.message, 'startsAt', n.starts_at, 'endsOn', n.ends_on,
      'pinned', n.pinned, 'read', r.news_id is not null, 'coming', r.coming) order by n.pinned desc, n.starts_at desc)
    from public.board_news n left join public.board_news_reads r on r.news_id = n.id and r.student_id = v_me
    where skyline_private.board_news_for(n, v_me)), '[]'::jsonb);
end $$;

-- "I have read it", or "I am coming" / "Not coming" for an event.
create or replace function public.board_news_mark(p_id uuid, p_what text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); n public.board_news;
begin
  select * into n from public.board_news where id = p_id;
  if n.id is null or not skyline_private.board_news_for(n, v_me) then raise exception 'This announcement is not shown any more.' using errcode = 'P0002'; end if;
  if p_what not in ('read', 'coming', 'not_coming') then raise exception 'Unknown answer.' using errcode = '22023'; end if;
  if p_what <> 'read' and n.kind <> 'event' then raise exception 'Only an event asks who is coming.' using errcode = '22023'; end if;
  insert into public.board_news_reads(news_id, student_id, coming) values (n.id, v_me, case p_what when 'coming' then true when 'not_coming' then false end)
  on conflict (news_id, student_id) do update set coming = coalesce(excluded.coming, board_news_reads.coming);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Discussions
-- ---------------------------------------------------------------------------------------------------------------------------------
-- A discussion is open for students while it is approved; after 60 quiet days it closes (still readable) unless it is kept as a guide.
create or replace function skyline_private.board_topic_open(t public.board_topics) returns boolean
language sql stable set search_path = '' as $$
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a discussion closes after 60 quiet days unless it is kept as a guide; no configurable value.
  select t.status = 'live' and (t.guide or t.last_activity_at > now() - interval '60 days');
$$;
revoke all on function skyline_private.board_topic_open(public.board_topics) from public, anon, authenticated;

create or replace function skyline_private.board_topic_seen(t public.board_topics) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select t.status in ('live', 'closed') and t.tenant_id is not distinct from public.tenant_current()
    and (t.student_id is null or skyline_private.board_student_standing(t.student_id) in ('ok', 'stopped'));
$$;
revoke all on function skyline_private.board_topic_seen(public.board_topics) from public, anon, authenticated;

-- Who wrote it, as this reader may see it. A hidden name reaches staff only; another student sees "Name hidden".
create or replace function skyline_private.board_topic_author(t public.board_topics, p_me uuid, p_staff boolean) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when t.staff_user is not null then 'SLIT' when t.past_student then 'Past student'
    when p_staff then (select s.full_name from public.enrollment_students s where s.id = t.student_id) || case when t.hide_name then ' (name hidden from students)' else '' end
    when t.student_id = p_me then 'You'
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): a hidden name never reaches other students; no configurable value.
    when t.hide_name then 'Name hidden'
    else skyline_private.board_first(t.student_id) end;
$$;
revoke all on function skyline_private.board_topic_author(public.board_topics, uuid, boolean) from public, anon, authenticated;

create or replace function skyline_private.board_topic_json(t public.board_topics, p_me uuid, p_staff boolean) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', t.id, 'topic', t.topic, 'question', t.question, 'details', t.details, 'who', skyline_private.board_topic_author(t, p_me, p_staff),
    'mine', p_me is not null and t.student_id = p_me, 'open', skyline_private.board_topic_open(t), 'pinned', t.pinned, 'guide', t.guide, 'hideName', case when p_staff or t.student_id = p_me then t.hide_name end,
    'createdAt', t.created_at, 'lastAt', t.last_activity_at,
    'replies', (select count(*) from public.board_replies r where r.topic_id = t.id and r.status = 'live'),
    'answered', t.correct_reply is not null)
  || case when p_staff or (p_me is not null and t.student_id = p_me) then jsonb_build_object('status', t.status, 'sendBackNote', t.send_back_note, 'removedReason', t.removed_reason) else '{}'::jsonb end
  || case when p_staff then jsonb_build_object('warningHits', to_jsonb(t.warning_hits), 'unsafe', t.unsafe,
       'reports', (select count(*) from public.board_reports r where r.topic_id = t.id and r.state = 'open')) else '{}'::jsonb end;
$$;
revoke all on function skyline_private.board_topic_json(public.board_topics, uuid, boolean) from public, anon, authenticated;

create or replace function public.board_topics(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); v_q text := lower(btrim(coalesce(p->>'q', '')));
begin
  return coalesce((select jsonb_agg(skyline_private.board_topic_json(t, v_me, false) order by t.pinned desc, t.last_activity_at desc) from (
    select * from public.board_topics t where (skyline_private.board_topic_seen(t) or (t.student_id = v_me and t.status in ('waiting', 'sent_back', 'removed')))
      and (coalesce(p->>'topic', '') = '' or t.topic = p->>'topic')
      and (v_q = '' or position(v_q in lower(t.question || ' ' || t.details)) > 0)
      and (not coalesce((p->>'mine')::boolean, false) or t.student_id = v_me or exists (select 1 from public.board_replies r where r.topic_id = t.id and r.student_id = v_me and r.status <> 'deleted'))
    order by t.pinned desc, t.last_activity_at desc limit 200) t), '[]'::jsonb);
end $$;

-- One discussion with its replies: the correct answer first, then the most helpful, then the oldest.
create or replace function public.board_topic(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; t public.board_topics; v_staff boolean;
begin
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then perform skyline_private.board_need_staff(false); v_staff := true; else w.student_id := skyline_private.board_need_student(); v_staff := false; end if;
  select * into t from public.board_topics where id = p_id and tenant_id is not distinct from public.tenant_current();
  if t.id is null or (not v_staff and not skyline_private.board_topic_seen(t) and t.student_id is distinct from w.student_id) or (not v_staff and t.status = 'deleted') then
    raise exception 'This discussion is not on the board any more.' using errcode = 'P0002';
  end if;
  if not v_staff then update public.board_alerts set read_at = now() where student_id = w.student_id and topic_id = t.id and read_at is null; end if;
  return skyline_private.board_topic_json(t, w.student_id, v_staff) || jsonb_build_object('replyList', coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'body', r.body, 'at', r.created_at, 'helpful', r.helpful, 'correct', r.id = t.correct_reply, 'status', case when v_staff or r.student_id = w.student_id then r.status end,
      'voted', exists (select 1 from public.board_votes v where v.reply_id = r.id and v.student_id = w.student_id),
      'mine', w.student_id is not null and r.student_id = w.student_id, 'slit', r.staff_user is not null,
      'who', case when r.staff_user is not null then 'SLIT' when r.past_student then 'Past student'
        when v_staff then (select s.full_name from public.enrollment_students s where s.id = r.student_id)
        -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): the asker's own replies in a hidden-name discussion show "The student who asked"; no configurable value.
        when r.student_id = t.student_id and t.hide_name then 'The student who asked'
        when r.student_id = w.student_id then 'You'
        else skyline_private.board_first(r.student_id) end)
      || case when v_staff then jsonb_build_object('warningHits', to_jsonb(r.warning_hits), 'unsafe', r.unsafe) else '{}'::jsonb end
      order by (r.id = t.correct_reply) desc, r.helpful desc, r.created_at)
    from public.board_replies r where r.topic_id = t.id and (r.status = 'live' or v_staff and r.status in ('waiting', 'removed') or (r.student_id = w.student_id and r.status = 'waiting'))), '[]'::jsonb),
    'history', case when w.role = 'admin' then (select coalesce(jsonb_agg(jsonb_build_object('action', h.action, 'note', h.note, 'by', h.actor_name, 'at', h.at) order by h.at desc), '[]'::jsonb)
      from public.board_history h where h.item_id = t.id) end);
end $$;

-- Start a discussion (student or staff), or fix one that was sent back. A student's always waits for an Admin; an Admin's goes live at once.
create or replace function public.board_topic_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; s public.board_settings := skyline_private.board_cfg(); t public.board_topics; v_id uuid := nullif(p->>'id', '')::uuid; v_key uuid := nullif(p->>'clientKey', '')::uuid;
  v_q text := skyline_private.board_clean(p->>'question', 150); v_d text := skyline_private.board_clean(p->>'details', 2000); v_hits text[]; v_unsafe text[]; v_staff text; v_status text;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then perform skyline_private.board_need_staff(false); select u.id into v_staff from public.cms_users u where u.auth_user_id = public.staff_mfa_uid();
  else w.student_id := skyline_private.board_need_student(); end if;
  if coalesce(p->>'topic', '') not in ('study', 'melbourne', 'work', 'transport', 'food', 'new', 'fun') then raise exception 'Choose a topic.' using errcode = '22023'; end if;
  if length(v_q) < 5 then raise exception 'Write your question (5 letters or more).' using errcode = '22023'; end if;
  v_hits := skyline_private.board_hits(v_q || ' ' || v_d, s.warning_words);
  v_unsafe := skyline_private.board_hits(v_q || ' ' || v_d, s.unsafe_words);
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a new discussion waits for an Admin, except an Admin's own; no configurable value.
  v_status := case when w.role = 'admin' then 'live' else 'waiting' end;
  if v_id is null then
    if v_key is not null then
      select * into t from public.board_topics where coalesce(student_id::text, staff_user) = coalesce(w.student_id::text, v_staff) and client_key = v_key;
      if t.id is not null then return jsonb_build_object('id', t.id, 'status', t.status, 'again', true); end if;
    end if;
    if w.student_id is not null then
      -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): at most 5 new discussions a day for each student; no configurable value.
      perform skyline_private.board_limit((select count(*) from public.board_topics where student_id = w.student_id and created_at > now() - interval '1 day'), 5, 'asked');
    end if;
    insert into public.board_topics(tenant_id, topic, question, details, student_id, staff_user, hide_name, status, warning_hits, unsafe, client_key, decided_by)
    values (public.tenant_current(), p->>'topic', v_q, v_d, w.student_id, v_staff, w.student_id is not null and coalesce((p->>'hideName')::boolean, false), v_status, v_hits,
      cardinality(v_unsafe) > 0, v_key, case when v_status = 'live' then v_staff end)
    on conflict do nothing returning * into t;
    if t.id is null then select * into t from public.board_topics where coalesce(student_id::text, staff_user) = coalesce(w.student_id::text, v_staff) and client_key = v_key; end if;
  else
    select * into t from public.board_topics where id = v_id and (student_id = w.student_id or (v_staff is not null and staff_user = v_staff)) for update;
    if t.id is null or t.status <> 'sent_back' then raise exception 'Only a discussion that was sent back can be changed.' using errcode = '22023'; end if;
    update public.board_topics set topic = p->>'topic', question = v_q, details = v_d, hide_name = w.student_id is not null and coalesce((p->>'hideName')::boolean, false),
      status = v_status, send_back_note = null, warning_hits = v_hits, unsafe = cardinality(v_unsafe) > 0, status_at = now(), last_activity_at = now(), delete_after = null
    where id = t.id returning * into t;
  end if;
  if cardinality(v_unsafe) > 0 then perform skyline_private.board_safety_alert('a discussion'); end if;
  return jsonb_build_object('id', t.id, 'status', t.status, 'unsafe', cardinality(v_unsafe) > 0);
end $$;

-- Reply. A safe reply shows at once; one with a warning word waits for an Admin (or every reply waits, if Settings say so). Staff reply as SLIT.
create or replace function public.board_reply_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; s public.board_settings := skyline_private.board_cfg(); t public.board_topics; r public.board_replies; v_key uuid := nullif(p->>'clientKey', '')::uuid;
  v_body text := skyline_private.board_clean(p->>'body', 2000); v_hits text[]; v_unsafe text[]; v_staff text; v_status text;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then perform skyline_private.board_need_staff(false); select u.id into v_staff from public.cms_users u where u.auth_user_id = public.staff_mfa_uid();
  else w.student_id := skyline_private.board_need_student(); end if;
  select * into t from public.board_topics where id = (p->>'topicId')::uuid and tenant_id is not distinct from public.tenant_current() for update;
  if t.id is null or not skyline_private.board_topic_seen(t) then raise exception 'This discussion is not on the board any more.' using errcode = 'P0002'; end if;
  if not skyline_private.board_topic_open(t) then raise exception 'This discussion is closed.' using errcode = '22023'; end if;
  if v_body = '' then raise exception 'Write a reply.' using errcode = '22023'; end if;
  if v_key is not null then
    select * into r from public.board_replies where topic_id = t.id and coalesce(student_id::text, staff_user) = coalesce(w.student_id::text, v_staff) and client_key = v_key;
    if r.id is not null then return jsonb_build_object('id', r.id, 'status', r.status, 'again', true); end if;
  end if;
  if w.student_id is not null then
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): at most 20 replies an hour for each student; no configurable value.
    perform skyline_private.board_limit((select count(*) from public.board_replies where student_id = w.student_id and created_at > now() - interval '1 hour'), 20, 'replied');
  end if;
  v_hits := skyline_private.board_hits(v_body, s.warning_words);
  v_unsafe := skyline_private.board_hits(v_body, s.unsafe_words);
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a reply with a warning word waits for an Admin; "Every reply waits" (Settings) holds them all.
  v_status := case when w.role = 'admin' then 'live' when w.role = 'staff' then 'live'
    when s.every_reply_waits or cardinality(v_hits) > 0 or cardinality(v_unsafe) > 0 then 'waiting' else 'live' end;
  insert into public.board_replies(topic_id, student_id, staff_user, body, status, warning_hits, unsafe, client_key)
  values (t.id, w.student_id, v_staff, v_body, v_status, v_hits, cardinality(v_unsafe) > 0, v_key) on conflict do nothing returning * into r;
  if r.id is null then
    select * into r from public.board_replies where topic_id = t.id and coalesce(student_id::text, staff_user) = coalesce(w.student_id::text, v_staff) and client_key = v_key;
    return jsonb_build_object('id', r.id, 'status', r.status, 'again', true);
  end if;
  if v_status = 'live' then perform skyline_private.board_reply_live(r.id); end if;
  if cardinality(v_unsafe) > 0 then perform skyline_private.board_safety_alert('a reply'); end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'unsafe', cardinality(v_unsafe) > 0);
end $$;

-- A reply shows: the discussion is active again and its asker gets one alert for all new replies (counted while unread).
create or replace function skyline_private.board_reply_live(p_reply uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.board_replies; t public.board_topics;
begin
  select * into r from public.board_replies where id = p_reply;
  select * into t from public.board_topics where id = r.topic_id;
  update public.board_topics set last_activity_at = now() where id = t.id;
  if t.student_id is not null and r.student_id is distinct from t.student_id then
    perform skyline_private.board_alert(t.student_id, 'replies', 'New replies to "' || left(t.question, 60) || '"', 'replies:' || t.id, null, t.id, null);
  end if;
end $$;
revoke all on function skyline_private.board_reply_live(uuid) from public, anon, authenticated;

-- "Helpful": one per student per reply; a second tap takes it back.
create or replace function public.board_vote(p_reply uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); r public.board_replies; t public.board_topics; v_on boolean;
begin
  select * into r from public.board_replies where id = p_reply and status = 'live' for update;
  select * into t from public.board_topics where id = r.topic_id;
  if r.id is null or not skyline_private.board_topic_seen(t) then raise exception 'This reply was not found.' using errcode = 'P0002'; end if;
  if r.student_id = v_me then raise exception 'You cannot mark your own reply as helpful.' using errcode = '22023'; end if;
  if exists (select 1 from public.board_votes where reply_id = r.id and student_id = v_me) then
    delete from public.board_votes where reply_id = r.id and student_id = v_me; v_on := false;
  else
    insert into public.board_votes(reply_id, student_id) values (r.id, v_me) on conflict do nothing; v_on := true;
  end if;
  update public.board_replies set helpful = (select count(*) from public.board_votes where reply_id = r.id) where id = r.id;
  return jsonb_build_object('voted', v_on, 'helpful', (select helpful from public.board_replies where id = r.id));
end $$;

-- A student deletes their own question or reply (nobody else's). A reported one stays for staff only until its delete date.
create or replace function public.board_delete_mine(p_kind text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := skyline_private.board_need_student(); s public.board_settings := skyline_private.board_cfg(); t public.board_topics; r public.board_replies;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if p_kind = 'topic' then
    select * into t from public.board_topics where id = p_id and student_id = v_me and status <> 'deleted' for update;
    -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): a student can delete only their own question or reply; no configurable value.
    if t.id is null then raise exception 'You can delete only your own question.' using errcode = '42501'; end if;
    if exists (select 1 from public.board_reports where topic_id = t.id) or exists (select 1 from public.board_reports b join public.board_replies x on x.id = b.reply_id where x.topic_id = t.id) then
      update public.board_topics set status = 'deleted', status_at = now(), delete_after = skyline_private.board_today() + make_interval(months => s.keep_months) where id = t.id;
      delete from public.board_alerts where topic_id = t.id;
    else delete from public.board_topics where id = t.id;
    end if;
  elsif p_kind = 'reply' then
    select * into r from public.board_replies where id = p_id and student_id = v_me and status <> 'deleted' for update;
    if r.id is null then raise exception 'You can delete only your own reply.' using errcode = '42501'; end if;
    if exists (select 1 from public.board_reports where reply_id = r.id) then
      update public.board_replies set status = 'deleted', status_at = now(), delete_after = skyline_private.board_today() + make_interval(months => s.keep_months) where id = r.id;
      delete from public.board_votes where reply_id = r.id;
      update public.board_replies set helpful = 0 where id = r.id;
    else delete from public.board_replies where id = r.id;
    end if;
  else raise exception 'Unknown item.' using errcode = '22023';
  end if;
  return jsonb_build_object('deleted', true);
end $$;
