-- STUDENT-BOARD part 4 (owner 2026-12-23): the staff side (To approve, All ads, SLIT jobs, Discussions, Announcements, Students), photos,
-- the daily clean-up on the existing system tick (no new cron job) and the grants.
-- Only an Admin approves, sends back, removes, warns or stops. If two Admins act on one item, the first counts and the second is told
-- "Already done". An Admin's own job or announcement goes live when it is posted; other staff's wait. Additive only.
-- rules-register: STUDENT-BOARD

create or replace function skyline_private.board_me_staff() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select u.id from public.cms_users u where u.auth_user_id = public.staff_mfa_uid();
$$;
revoke all on function skyline_private.board_me_staff() from public, anon, authenticated;

create or replace function skyline_private.board_reports_json(p_kind text, p_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('reason', r.reason, 'note', r.note, 'at', r.created_at) order by r.created_at), '[]'::jsonb)
  from public.board_reports r where r.kind = p_kind and coalesce(r.ad_id, r.chat_id, r.topic_id, r.reply_id) = p_id and r.state = 'open';
$$;
revoke all on function skyline_private.board_reports_json(text, uuid) from public, anon, authenticated;

create or replace function skyline_private.board_news_json(n public.board_news) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', n.id, 'kind', n.kind, 'heading', n.heading, 'message', n.message, 'audience', n.audience, 'courseId', n.course_id,
    'courseName', (select c.name from public.cms_courses c where c.id = n.course_id), 'startsAt', n.starts_at, 'endsOn', n.ends_on, 'pinned', n.pinned,
    'phoneAlert', n.phone_alert, 'status', n.status, 'sendBackNote', n.send_back_note, 'by', (select u.name from public.cms_users u where u.id = n.staff_user),
    'mine', n.staff_user = skyline_private.board_me_staff(),
    'state', case when n.status <> 'live' then n.status when n.starts_at > now() then 'later' when n.ends_on < skyline_private.board_today() then 'ended' else 'showing' end,
    'reads', (select count(*) from public.board_news_reads r where r.news_id = n.id), 'coming', (select count(*) from public.board_news_reads r where r.news_id = n.id and r.coming));
$$;
revoke all on function skyline_private.board_news_json(public.board_news) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- To approve
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_queue() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_t uuid := public.tenant_current();
begin
  perform skyline_private.board_need_staff(true);
  return jsonb_build_object(
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an item whose words suggest a student is not safe comes first; no configurable value.
    'ads', coalesce((select jsonb_agg(skyline_private.board_ad_json(a, null, true) order by a.unsafe desc, a.status_at) from public.board_ads a
      where a.tenant_id is not distinct from v_t and a.status = 'waiting' and a.ends_on >= skyline_private.board_today()), '[]'::jsonb),
    'reportedAds', coalesce((select jsonb_agg(skyline_private.board_ad_json(a, null, true) || jsonb_build_object('reportList', skyline_private.board_reports_json('ad', a.id))
        order by exists (select 1 from public.board_reports r where r.ad_id = a.id and r.reason = 'unsafe') desc, a.updated_at)
      from public.board_ads a where a.tenant_id is not distinct from v_t and exists (select 1 from public.board_reports r where r.ad_id = a.id and r.state = 'open')), '[]'::jsonb),
    'reportedChats', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'adTitle', a.title, 'reportedAt', c.reported_at, 'reportList', skyline_private.board_reports_json('chat', c.id),
        'unsafe', exists (select 1 from public.board_reports r where r.chat_id = c.id and r.state = 'open' and r.reason in ('unsafe', 'safety_words')))
        order by exists (select 1 from public.board_reports r where r.chat_id = c.id and r.state = 'open' and r.reason in ('unsafe', 'safety_words')) desc, c.reported_at)
      from public.board_chats c join public.board_ads a on a.id = c.ad_id
      where c.tenant_id is not distinct from v_t and exists (select 1 from public.board_reports r where r.chat_id = c.id and r.state = 'open')), '[]'::jsonb),
    'news', coalesce((select jsonb_agg(skyline_private.board_news_json(n) order by n.created_at) from public.board_news n
      where n.tenant_id is not distinct from v_t and n.status = 'waiting'), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(skyline_private.board_topic_json(t, null, true) || jsonb_build_object('reportList', skyline_private.board_reports_json('topic', t.id))
        order by t.unsafe desc, t.created_at)
      from public.board_topics t where t.tenant_id is not distinct from v_t and (t.status = 'waiting' or exists (select 1 from public.board_reports r where r.topic_id = t.id and r.state = 'open'))), '[]'::jsonb),
    'replies', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'topicId', t.id, 'question', t.question, 'body', r.body, 'status', r.status, 'at', r.created_at,
        'who', coalesce((select s.full_name from public.enrollment_students s where s.id = r.student_id), 'SLIT'), 'warningHits', to_jsonb(r.warning_hits), 'unsafe', r.unsafe,
        'reportList', skyline_private.board_reports_json('reply', r.id)) order by r.unsafe desc, r.created_at)
      from public.board_replies r join public.board_topics t on t.id = r.topic_id
      where t.tenant_id is not distinct from v_t and (r.status = 'waiting' or exists (select 1 from public.board_reports x where x.reply_id = r.id and x.state = 'open'))), '[]'::jsonb));
end $$;

-- Close the open reports of an item.
create or replace function skyline_private.board_reports_close(p_kind text, p_id uuid, p_outcome text) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  update public.board_reports set state = 'done', outcome = p_outcome, done_by = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()), done_at = now()
  where kind = p_kind and coalesce(ad_id, chat_id, topic_id, reply_id) = p_id and state = 'open';
  get diagnostics n = row_count; return n;
end $$;
revoke all on function skyline_private.board_reports_close(text, uuid, text) from public, anon, authenticated;

-- Approve, Send back, Remove, or Keep (a reported item that is fine). The first Admin counts; a second sees "Already done".
create or replace function public.board_decide(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_kind text := p->>'kind'; v_id uuid := (p->>'id')::uuid; v_action text := p->>'action'; v_note text := skyline_private.board_clean(p->>'note', 500);
  s public.board_settings := skyline_private.board_cfg(); a public.board_ads; n public.board_news; t public.board_topics; r public.board_replies; c public.board_chats; v_n integer;
  v_keep date := skyline_private.board_today() + make_interval(months => s.keep_months); v_fields text[];
begin
  perform skyline_private.board_need_staff(true);
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if v_action not in ('approve', 'send_back', 'remove', 'keep', 'checked') then raise exception 'Unknown action.' using errcode = '22023'; end if;
  if v_action = 'send_back' and v_note = '' then raise exception 'Write what to change.' using errcode = '22023'; end if;
  if v_action = 'remove' and v_note = '' then raise exception 'Choose why it is removed.' using errcode = '22023'; end if;
  v_fields := array(select jsonb_array_elements_text(coalesce(p->'fields', '[]'::jsonb)));
  if v_kind = 'ad' then
    select * into a from public.board_ads where id = v_id and tenant_id is not distinct from public.tenant_current() for update;
    if a.id is null then raise exception 'Already done. Someone has dealt with this.' using errcode = 'P0002'; end if;
    if v_action = 'approve' then
      if a.status <> 'waiting' then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an ad nobody approved before its end date never goes live; no configurable value.
      if a.ends_on < skyline_private.board_today() then raise exception 'This ad has already ended. It cannot go live.' using errcode = '22023'; end if;
      update public.board_ads set status = 'live', decided_by = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()), decided_at = now(), status_at = now(), updated_at = now() where id = a.id;
      perform skyline_private.board_alert(a.student_id, 'approved', 'Your ad "' || a.title || '" is on the board', 'ad:' || a.id, a.id);
    elsif v_action = 'send_back' then
      if a.status not in ('waiting', 'live') then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      if a.kind = 'job' then raise exception 'Edit or close a job instead.' using errcode = '22023'; end if;
      update public.board_ads set status = 'sent_back', send_back_note = v_note, send_back_fields = v_fields, decided_by = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()),
        decided_at = now(), status_at = now(), updated_at = now() where id = a.id;
      perform skyline_private.board_alert(a.student_id, 'sent_back', 'Please fix your ad "' || a.title || '"', 'ad:' || a.id, a.id);
    elsif v_action = 'remove' then
      if a.status in ('removed', 'deleted') then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_ads set status = 'removed', removed_reason = v_note, decided_by = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()), decided_at = now(),
        status_at = now(), updated_at = now(), delete_after = v_keep, pinned = false where id = a.id;
      perform skyline_private.board_reports_close('ad', a.id, 'removed');
      perform skyline_private.board_alert(a.student_id, 'removed', 'Your ad "' || a.title || '" was removed', 'ad:' || a.id, a.id);
    else -- keep: the reports were checked and the ad is fine
      v_n := skyline_private.board_reports_close('ad', a.id, 'kept');
      if v_n = 0 then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_ads set hidden = false, hidden_reason = null, updated_at = now() where id = a.id and hidden_reason = 'reports';
    end if;
    perform skyline_private.board_log('ad', a.id, v_action, v_note);
  elsif v_kind = 'news' then
    select * into n from public.board_news where id = v_id and tenant_id is not distinct from public.tenant_current() for update;
    if n.id is null or (v_action in ('approve', 'send_back') and n.status <> 'waiting') or (v_action = 'remove' and n.status = 'removed') or v_action in ('keep', 'checked') then
      raise exception 'Already done. Someone has dealt with this.' using errcode = '40001';
    end if;
    update public.board_news set status = case v_action when 'approve' then 'live' when 'send_back' then 'sent_back' else 'removed' end,
      send_back_note = case when v_action = 'send_back' then v_note end, decided_by = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()), decided_at = now(),
      delete_after = case when v_action = 'remove' then skyline_private.board_today() + 30 end, updated_at = now() where id = n.id;
    perform skyline_private.board_log('news', n.id, v_action, v_note);
  elsif v_kind = 'topic' then
    select * into t from public.board_topics where id = v_id and tenant_id is not distinct from public.tenant_current() for update;
    if t.id is null then raise exception 'Already done. Someone has dealt with this.' using errcode = 'P0002'; end if;
    if v_action = 'approve' then
      if t.status <> 'waiting' then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_topics set status = 'live', status_at = now(), last_activity_at = now(), decided_by = (select u.name from public.cms_users u where u.auth_user_id = auth.uid()) where id = t.id;
      perform skyline_private.board_alert(t.student_id, 'approved', 'Your question "' || left(t.question, 60) || '" is on Talk', 'topic:' || t.id, null, t.id);
    elsif v_action = 'send_back' then
      if t.status <> 'waiting' then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_topics set status = 'sent_back', send_back_note = v_note, status_at = now() where id = t.id;
      perform skyline_private.board_alert(t.student_id, 'sent_back', 'Please fix your question "' || left(t.question, 60) || '"', 'topic:' || t.id, null, t.id);
    elsif v_action = 'remove' then
      if t.status in ('removed', 'deleted') then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_topics set status = 'removed', removed_reason = v_note, status_at = now(), delete_after = v_keep, pinned = false, guide = false where id = t.id;
      perform skyline_private.board_reports_close('topic', t.id, 'removed');
      perform skyline_private.board_alert(t.student_id, 'removed', 'Your question "' || left(t.question, 60) || '" was removed', 'topic:' || t.id, null, t.id);
    else
      if skyline_private.board_reports_close('topic', t.id, 'kept') = 0 then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
    end if;
    perform skyline_private.board_log('topic', t.id, v_action, v_note);
  elsif v_kind = 'reply' then
    select r2.* into r from public.board_replies r2 join public.board_topics t2 on t2.id = r2.topic_id where r2.id = v_id and t2.tenant_id is not distinct from public.tenant_current() for update of r2;
    if r.id is null then raise exception 'Already done. Someone has dealt with this.' using errcode = 'P0002'; end if;
    if v_action = 'approve' then
      if r.status <> 'waiting' then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_replies set status = 'live', status_at = now() where id = r.id;
      perform skyline_private.board_reply_live(r.id);
    elsif v_action = 'remove' then
      if r.status in ('removed', 'deleted') then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
      update public.board_replies set status = 'removed', status_at = now(), delete_after = v_keep where id = r.id;
      update public.board_topics set correct_reply = null where correct_reply = r.id;
      perform skyline_private.board_reports_close('reply', r.id, 'removed');
    elsif v_action = 'keep' then
      if skyline_private.board_reports_close('reply', r.id, 'kept') = 0 then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
    else raise exception 'A reply is approved, kept or removed.' using errcode = '22023';
    end if;
    perform skyline_private.board_log('reply', r.id, v_action, v_note);
  elsif v_kind = 'chat' then
    select * into c from public.board_chats where id = v_id and tenant_id is not distinct from public.tenant_current() for update;
    if c.id is null or v_action not in ('checked') then raise exception 'A reported chat is marked as checked (warn or stop the student on the Students tab).' using errcode = '22023'; end if;
    if skyline_private.board_reports_close('chat', c.id, 'checked') = 0 then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;
    update public.board_chats set checked_at = now() where id = c.id;
    perform skyline_private.board_log('chat', c.id, 'checked', v_note);
  else raise exception 'Unknown item.' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- All ads
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_ads_admin(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_q text := lower(btrim(coalesce(p->>'q', ''))); v_state text := coalesce(p->>'state', 'live');
begin
  perform skyline_private.board_need_staff(true);
  return coalesce((select jsonb_agg(skyline_private.board_ad_json(a, null, true) order by a.pinned desc, a.status_at desc) from (
    select a.* from public.board_ads a left join public.enrollment_students s on s.id = a.student_id
    where a.tenant_id is not distinct from public.tenant_current()
      and case v_state when 'live' then skyline_private.board_ad_live(a)
        when 'hidden' then a.hidden or a.status in ('removed', 'deleted', 'sent_back')
        when 'ended' then a.ends_on < skyline_private.board_today() or a.status = 'gone'
        when 'waiting' then a.status = 'waiting' else true end
      and (v_q = '' or position(v_q in lower(a.title || ' ' || a.details || ' ' || coalesce(s.full_name, '') || ' ' || coalesce(s.student_number, ''))) > 0)
    order by a.pinned desc, a.status_at desc limit 300) a), '[]'::jsonb);
end $$;

create or replace function public.board_ad_admin_action(p_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.board_ads;
begin
  perform skyline_private.board_need_staff(true);
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into a from public.board_ads where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if a.id is null then raise exception 'This ad was not found.' using errcode = 'P0002'; end if;
  if p_action = 'pin' then
    if a.status <> 'live' then raise exception 'Only a live ad can be pinned.' using errcode = '22023'; end if;
    update public.board_ads set pinned = true where id = a.id;
  elsif p_action = 'unpin' then update public.board_ads set pinned = false where id = a.id;
  elsif p_action = 'hide' then update public.board_ads set hidden = true, hidden_reason = 'staff', updated_at = now() where id = a.id;
  elsif p_action = 'show' then
    if a.status <> 'live' then raise exception 'Only an approved ad can be shown.' using errcode = '22023'; end if;
    update public.board_ads set hidden = false, hidden_reason = null, updated_at = now() where id = a.id;
  else raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform skyline_private.board_log('ad', a.id, p_action);
  return public.board_ad(a.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- SLIT jobs (Careers stays for full SLIT staff jobs)
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_job_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); a public.board_ads; v_id uuid := nullif(p->>'id', '')::uuid;
  v_key uuid := nullif(p->>'clientKey', '')::uuid; v_days integer := coalesce((p->>'days')::int, 30); v_title text := skyline_private.board_clean(p->>'title', 80);
  v_extra jsonb; v_status text;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if length(v_title) < 3 then raise exception 'Write the job name.' using errcode = '22023'; end if;
  if v_days not between 1 and 30 then raise exception 'A job shows 1 to 30 days.' using errcode = '22023'; end if;
  v_extra := jsonb_build_object('daysHours', skyline_private.board_clean(p->>'daysHours', 200), 'pay', skyline_private.board_clean(p->>'pay', 100), 'place', skyline_private.board_clean(p->>'place', 60));
  if v_extra->>'daysHours' = '' or v_extra->>'pay' = '' or v_extra->>'place' = '' or skyline_private.board_clean(p->>'details', 2000) = '' then
    raise exception 'Fill in the days and hours, pay, place and what they will do.' using errcode = '22023';
  end if;
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an Admin's own job goes live when posted; other staff's waits for an Admin; no configurable value.
  v_status := case when v_role = 'admin' then 'live' else 'waiting' end;
  if v_id is null then
    if v_key is not null then select * into a from public.board_ads where staff_user = v_me and client_key = v_key; if a.id is not null then return jsonb_build_object('id', a.id, 'again', true); end if; end if;
    insert into public.board_ads(tenant_id, kind, category, title, details, extra, price_kind, suburb, staff_user, status, show_days, ends_on, client_key, decided_by, decided_at)
    values (public.tenant_current(), 'job', 'jobs', v_title, skyline_private.board_clean(p->>'details', 2000), v_extra, 'none', v_extra->>'place', v_me, v_status, v_days,
      skyline_private.board_today() + v_days, v_key, case when v_status = 'live' then (select name from public.cms_users where id = v_me) end, case when v_status = 'live' then now() end)
    on conflict do nothing returning * into a;
    if a.id is null then select * into a from public.board_ads where staff_user = v_me and client_key = v_key; end if;
  else
    select * into a from public.board_ads where id = v_id and kind = 'job' and tenant_id is not distinct from public.tenant_current() for update;
    if a.id is null or (v_role <> 'admin' and a.staff_user is distinct from v_me) then raise exception 'This job was not found.' using errcode = 'P0002'; end if;
    if a.status in ('removed', 'deleted') then raise exception 'This job cannot be changed.' using errcode = '22023'; end if;
    update public.board_ads set title = v_title, details = skyline_private.board_clean(p->>'details', 2000), extra = v_extra, suburb = v_extra->>'place', show_days = v_days,
      ends_on = skyline_private.board_today() + v_days, status = case when v_role = 'admin' then case when a.status = 'gone' then 'live' else a.status end else 'waiting' end,
      status_at = now(), updated_at = now() where id = a.id returning * into a;
    if v_role = 'admin' and a.status = 'waiting' then update public.board_ads set status = 'live', decided_at = now() where id = a.id returning * into a; end if;
  end if;
  perform skyline_private.board_log('ad', a.id, case when v_id is null then 'job_posted' else 'job_changed' end);
  return jsonb_build_object('id', a.id, 'status', a.status);
end $$;

create or replace function public.board_jobs_admin() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff();
begin
  return coalesce((select jsonb_agg(skyline_private.board_ad_json(a, null, true) || jsonb_build_object('canEdit', v_role = 'admin' or a.staff_user = v_me,
      'ended', a.ends_on < skyline_private.board_today() or a.status = 'gone',
      'interestedList', coalesce((select jsonb_agg(jsonb_build_object('studentId', i.student_id, 'name', s.full_name, 'at', i.created_at, 'invitedAt', i.invited_at,
          'chatId', (select c.id from public.board_chats c where c.ad_id = a.id and c.student_id = i.student_id)) order by i.created_at)
        from public.board_interest i join public.enrollment_students s on s.id = i.student_id where i.ad_id = a.id), '[]'::jsonb)) order by a.status_at desc)
    from public.board_ads a where a.kind = 'job' and a.tenant_id is not distinct from public.tenant_current() and a.status <> 'deleted'
      and (v_role = 'admin' or a.staff_user = v_me)), '[]'::jsonb);
end $$;

-- "Invite to talk": opens a private chat with an interested student and sends them an alert.
create or replace function public.board_job_invite(p_ad uuid, p_student uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); a public.board_ads; c public.board_chats;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into a from public.board_ads where id = p_ad and kind = 'job' and tenant_id is not distinct from public.tenant_current();
  if a.id is null or (v_role <> 'admin' and a.staff_user is distinct from v_me) then raise exception 'This job was not found.' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.board_interest where ad_id = a.id and student_id = p_student) then raise exception 'This student is not interested in the job.' using errcode = '22023'; end if;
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
  select * into a from public.board_ads where id = p_ad and kind = 'job' and tenant_id is not distinct from public.tenant_current() for update;
  if a.id is null or (v_role <> 'admin' and a.staff_user is distinct from v_me) then raise exception 'This job was not found.' using errcode = 'P0002'; end if;
  if a.status = 'gone' then raise exception 'Already done. The job is closed.' using errcode = '40001'; end if;
  update public.board_ads set status = 'gone', pinned = false, status_at = now(), updated_at = now() where id = a.id;
  perform skyline_private.board_log('ad', a.id, 'job_closed');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Discussions (staff)
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_topics_admin(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_q text := lower(btrim(coalesce(p->>'q', ''))); v_state text := coalesce(p->>'state', 'open');
begin
  perform skyline_private.board_need_staff(false);
  return coalesce((select jsonb_agg(skyline_private.board_topic_json(t, null, true) order by t.pinned desc, t.last_activity_at desc) from (
    select * from public.board_topics t where t.tenant_id is not distinct from public.tenant_current()
      and case v_state when 'open' then skyline_private.board_topic_open(t) when 'closed' then t.status = 'closed' or (t.status = 'live' and not skyline_private.board_topic_open(t))
        when 'guide' then t.guide when 'removed' then t.status in ('removed', 'deleted') when 'waiting' then t.status in ('waiting', 'sent_back') else true end
      and (v_q = '' or position(v_q in lower(t.question || ' ' || t.details)) > 0)
    order by t.pinned desc, t.last_activity_at desc limit 300) t), '[]'::jsonb);
end $$;

create or replace function public.board_topic_admin_action(p_id uuid, p_action text, p_reply uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare t public.board_topics;
begin
  perform skyline_private.board_need_staff(true);
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into t from public.board_topics where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if t.id is null or t.status not in ('live', 'closed') then raise exception 'This discussion is not on the board.' using errcode = 'P0002'; end if;
  if p_action = 'pin' then update public.board_topics set pinned = true where id = t.id;
  elsif p_action = 'unpin' then update public.board_topics set pinned = false where id = t.id;
  elsif p_action = 'close' then
    if t.status = 'closed' then raise exception 'Already done. It is closed.' using errcode = '40001'; end if;
    update public.board_topics set status = 'closed', status_at = now(), delete_after = case when guide then null else skyline_private.board_today() + 30 end where id = t.id;
  elsif p_action = 'open' then
    update public.board_topics set status = 'live', status_at = now(), last_activity_at = now(), delete_after = null where id = t.id;
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a discussion kept as a guide never closes or is deleted by the clean-up; no configurable value.
  elsif p_action = 'guide' then update public.board_topics set guide = true, delete_after = null where id = t.id;
  elsif p_action = 'unguide' then update public.board_topics set guide = false, delete_after = case when status = 'closed' then skyline_private.board_today() + 30 end where id = t.id;
  elsif p_action = 'correct' then
    if not exists (select 1 from public.board_replies r where r.id = p_reply and r.topic_id = t.id and r.status = 'live') then raise exception 'Choose a reply of this discussion.' using errcode = '22023'; end if;
    update public.board_topics set correct_reply = case when correct_reply = p_reply then null else p_reply end where id = t.id;
  else raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform skyline_private.board_log('topic', t.id, p_action);
  return public.board_topic(t.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Announcements (staff)
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_courses() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform skyline_private.board_need_staff(false);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', coalesce(nullif(c.code, '') || ' ', '') || c.name) order by c.code, c.name)
    from public.cms_courses c where c.tenant_id is not distinct from public.tenant_current() and c.status <> 'Archived'), '[]'::jsonb);
end $$;

create or replace function public.board_news_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); n public.board_news; v_id uuid := nullif(p->>'id', '')::uuid;
  v_key uuid := nullif(p->>'clientKey', '')::uuid; v_kind text := p->>'kind'; v_aud text := coalesce(p->>'audience', 'all'); v_start timestamptz; v_days integer := coalesce((p->>'days')::int, 14);
  v_heading text := skyline_private.board_clean(p->>'heading', 100); v_msg text := skyline_private.board_clean(p->>'message', 3000); v_status text; v_course text := nullif(p->>'courseId', '');
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if v_kind is null or v_kind not in ('news', 'important', 'event', 'offer') then raise exception 'Choose News, Important, Event or Offer.' using errcode = '22023'; end if;
  -- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): an offer is SLIT's own only; no outside businesses; no configurable value.
  if v_kind = 'offer' and not coalesce((p->>'slitOffer')::boolean, false) then raise exception 'Tick that this offer is from SLIT itself.' using errcode = '22023'; end if;
  if length(v_heading) < 3 then raise exception 'Write a heading.' using errcode = '22023'; end if;
  if v_msg = '' then raise exception 'Write the message.' using errcode = '22023'; end if;
  if v_aud not in ('all', 'course', 'new') then raise exception 'Choose who sees it.' using errcode = '22023'; end if;
  if v_aud = 'course' and not exists (select 1 from public.cms_courses c where c.id = v_course and c.tenant_id is not distinct from public.tenant_current()) then raise exception 'Choose the course.' using errcode = '22023'; end if;
  if v_days not between 1 and 90 then raise exception 'Show it 1 to 90 days.' using errcode = '22023'; end if;
  -- a chosen time is Melbourne time (correct when clocks change)
  if coalesce(p->>'startsAt', '') = '' then v_start := now();
  else begin v_start := (p->>'startsAt')::timestamp at time zone 'Australia/Melbourne'; exception when others then raise exception 'Choose a start date and time.' using errcode = '22023'; end;
  end if;
  if v_start < now() - interval '5 minutes' and v_id is null then raise exception 'Choose a start time that is not in the past.' using errcode = '22023'; end if;
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an Admin's own announcement goes live when posted; other staff's waits for an Admin; no configurable value.
  v_status := case when v_role = 'admin' then 'live' else 'waiting' end;
  if v_id is null then
    if v_key is not null then select * into n from public.board_news where staff_user = v_me and client_key = v_key; if n.id is not null then return jsonb_build_object('id', n.id, 'again', true); end if; end if;
    insert into public.board_news(tenant_id, kind, heading, message, audience, course_id, starts_at, ends_on, pinned, phone_alert, status, staff_user, client_key, decided_by, decided_at)
    values (public.tenant_current(), v_kind, v_heading, v_msg, v_aud, case when v_aud = 'course' then v_course end, v_start, (v_start at time zone 'Australia/Melbourne')::date + v_days,
      coalesce((p->>'pinned')::boolean, false), coalesce((p->>'phoneAlert')::boolean, false), v_status, v_me, v_key,
      case when v_status = 'live' then (select name from public.cms_users where id = v_me) end, case when v_status = 'live' then now() end)
    on conflict do nothing returning * into n;
    if n.id is null then select * into n from public.board_news where staff_user = v_me and client_key = v_key; end if;
  else
    select * into n from public.board_news where id = v_id and tenant_id is not distinct from public.tenant_current() for update;
    if n.id is null or (v_role <> 'admin' and n.staff_user is distinct from v_me) or n.status = 'removed' then raise exception 'This announcement cannot be changed.' using errcode = 'P0002'; end if;
    update public.board_news set kind = v_kind, heading = v_heading, message = v_msg, audience = v_aud, course_id = case when v_aud = 'course' then v_course end, starts_at = v_start,
      ends_on = (v_start at time zone 'Australia/Melbourne')::date + v_days, pinned = coalesce((p->>'pinned')::boolean, false), phone_alert = coalesce((p->>'phoneAlert')::boolean, false),
      status = v_status, send_back_note = null, updated_at = now() where id = n.id returning * into n;
  end if;
  perform skyline_private.board_log('news', n.id, case when v_id is null then 'posted' else 'changed' end);
  return jsonb_build_object('id', n.id, 'status', n.status);
end $$;

create or replace function public.board_news_admin() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff();
begin
  return coalesce((select jsonb_agg(skyline_private.board_news_json(n) order by n.starts_at desc) from public.board_news n
    where n.tenant_id is not distinct from public.tenant_current() and (v_role = 'admin' or n.staff_user = v_me)), '[]'::jsonb);
end $$;

create or replace function public.board_news_take_down(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text := skyline_private.board_need_staff(false); v_me text := skyline_private.board_me_staff(); n public.board_news;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into n from public.board_news where id = p_id and tenant_id is not distinct from public.tenant_current() for update;
  if n.id is null or (v_role <> 'admin' and n.staff_user is distinct from v_me) then raise exception 'This announcement was not found.' using errcode = 'P0002'; end if;
  if n.status = 'removed' then raise exception 'Already done. It was taken down.' using errcode = '40001'; end if;
  update public.board_news set status = 'removed', delete_after = skyline_private.board_today() + 30, pinned = false, updated_at = now() where id = n.id;
  perform skyline_private.board_log('news', n.id, 'taken_down');
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Students (staff): warn, stop or allow again. Stopping closes the board only, never the Skyline login.
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_students_admin(p_q text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_q text := lower(btrim(coalesce(p_q, '')));
begin
  perform skyline_private.board_need_staff(true);
  return coalesce((select jsonb_agg(x order by (x->>'reports')::int desc, x->>'name') from (
    select jsonb_build_object('id', s.id, 'name', s.full_name, 'number', s.student_number, 'state', coalesce(b.state, 'ok'), 'note', coalesce(b.note, ''), 'warnings', coalesce(b.warnings, 0),
      'standing', skyline_private.board_student_standing(s.id),
      'liveAds', (select count(*) from public.board_ads a where a.student_id = s.id and skyline_private.board_ad_live(a)),
      'reports', (select count(*) from public.board_reports r left join public.board_ads a on a.id = r.ad_id left join public.board_topics t on t.id = r.topic_id
        left join public.board_replies y on y.id = r.reply_id left join public.board_chats c on c.id = r.chat_id
        where a.student_id = s.id or t.student_id = s.id or y.student_id = s.id or c.student_id = s.id or c.owner_student = s.id)) x
    from public.enrollment_students s left join public.board_people b on b.student_id = s.id
    where s.tenant_id is not distinct from public.tenant_current()
      and (case when v_q = '' then b.id is not null or exists (select 1 from public.board_ads a where a.student_id = s.id) or exists (select 1 from public.board_topics t where t.student_id = s.id)
        else position(v_q in lower(s.full_name || ' ' || coalesce(s.student_number, ''))) > 0 end)
    limit 200) q), '[]'::jsonb);
end $$;

create or replace function public.board_student_action(p_student uuid, p_action text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_note text := skyline_private.board_clean(p_note, 500); v_by text := (select u.name from public.cms_users u where u.auth_user_id = auth.uid());
begin
  perform skyline_private.board_need_staff(true);
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  if not exists (select 1 from public.enrollment_students s where s.id = p_student and s.tenant_id is not distinct from public.tenant_current()) then raise exception 'This student was not found.' using errcode = 'P0002'; end if;
  if p_action in ('warn', 'stop') and v_note = '' then raise exception 'Write the reason. The student sees a warning''s reason.' using errcode = '22023'; end if;
  if p_action = 'warn' then
    insert into public.board_people(tenant_id, student_id, state, note, warnings, changed_by) values (public.tenant_current(), p_student, 'warned', v_note, 1, v_by)
    on conflict (student_id) do update set state = case when board_people.state = 'stopped' then 'stopped' else 'warned' end, note = excluded.note, warnings = board_people.warnings + 1, changed_by = v_by, changed_at = now();
    perform skyline_private.board_alert(p_student, 'warned', 'A SLIT Admin warned you: ' || v_note, 'warned:' || clock_timestamp()::text);
  elsif p_action = 'stop' then
    insert into public.board_people(tenant_id, student_id, state, note, changed_by) values (public.tenant_current(), p_student, 'stopped', v_note, v_by)
    on conflict (student_id) do update set state = 'stopped', note = excluded.note, changed_by = v_by, changed_at = now();
  elsif p_action = 'allow' then
    update public.board_people set state = 'ok', changed_by = v_by, changed_at = now() where student_id = p_student;
  else raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform skyline_private.board_log('student', p_student, p_action, v_note);
  return jsonb_build_object('ok', true, 'state', coalesce((select state from public.board_people where student_id = p_student), 'ok'));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Photos: private bucket, short links, read only by people who may see the ad. Files are written only by the board-photo function
-- (it checks the type and size and takes out location data), never straight from the browser.
-- ---------------------------------------------------------------------------------------------------------------------------------
-- rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): photos are private, 5 MB at most, JPEG, PNG or WebP; no configurable value.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types) values ('board-photos', 'board-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.board_photo_ok(p_name text) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare w record; a public.board_ads; v_ad uuid;
begin
  if p_name !~ '^[^/]+/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$' then return false; end if;
  v_ad := split_part(p_name, '/', 2)::uuid;
  select * into a from public.board_ads where id = v_ad and photo_path = p_name;
  if a.id is null or not skyline_private.board_is_on() or a.tenant_id is distinct from public.tenant_current() then return false; end if;
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then return true; end if;
  return w.role = 'student' and (a.student_id = w.student_id or skyline_private.board_ad_live(a) or exists (select 1 from public.board_chats c where c.ad_id = a.id and c.student_id = w.student_id));
end $$;
revoke all on function public.board_photo_ok(text) from public, anon;
grant execute on function public.board_photo_ok(text) to authenticated;

drop policy if exists board_photos_read on storage.objects;
create policy board_photos_read on storage.objects for select to authenticated using (bucket_id = 'board-photos' and public.board_photo_ok(name));

-- The board-photo function asks first (with the person's own login): may they put a photo on this ad? Answers the folder.
create or replace function public.board_ad_photo_check(p_ad uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare w record; a public.board_ads;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into w from skyline_private.board_who();
  if w.role in ('admin', 'staff') then perform skyline_private.board_need_staff(false); else w.student_id := skyline_private.board_need_student(); end if;
  select * into a from public.board_ads where id = p_ad and tenant_id is not distinct from public.tenant_current();
  if a.id is null or a.status in ('removed', 'deleted') or (w.student_id is not null and a.student_id is distinct from w.student_id)
    or (w.student_id is null and (a.kind <> 'job' or (w.role <> 'admin' and a.staff_user is distinct from skyline_private.board_me_staff()))) then
    raise exception 'You cannot add a photo to this ad.' using errcode = '42501';
  end if;
  return jsonb_build_object('folder', coalesce(a.tenant_id::text, 'main') || '/' || a.id);
end $$;

-- After the upload: the ad points at its new photo (the old file is queued for deletion). A student's changed photo waits for an Admin again.
create or replace function public.board_ad_photo_set(p_ad uuid, p_path text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_folder text := public.board_ad_photo_check(p_ad)->>'folder'; a public.board_ads;
begin
  if p_path is not null and (p_path !~ ('^' || v_folder || '/[0-9a-f-]{36}\.(jpg|png|webp)$') or not exists (select 1 from storage.objects o where o.bucket_id = 'board-photos' and o.name = p_path)) then
    raise exception 'The photo was not found. Add it again.' using errcode = '22023';
  end if;
  select * into a from public.board_ads where id = p_ad for update;
  if a.photo_path is not null and a.photo_path is distinct from p_path then insert into public.board_file_queue(path) values (a.photo_path) on conflict do nothing; end if;
  -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a changed photo is a change, so a student's ad waits for an Admin again; no configurable value.
  update public.board_ads set photo_path = p_path, updated_at = now(),
    status = case when a.student_id is not null and a.status in ('live', 'sent_back') then 'waiting' else a.status end,
    status_at = case when a.student_id is not null and a.status in ('live', 'sent_back') then now() else a.status_at end
  where id = a.id;
  return jsonb_build_object('photo', p_path);
end $$;

-- The function's clean-up side (service role only): files to delete, and done.
create or replace function public.board_file_queue_take(p_limit integer default 200) returns text[]
language sql security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(path), '{}') from (select path from public.board_file_queue order by queued_at limit greatest(1, least(coalesce(p_limit, 200), 1000))) q;
$$;
create or replace function public.board_file_queue_done(p_paths text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin delete from public.board_file_queue where path = any(coalesce(p_paths, '{}')); get diagnostics n = row_count; return n; end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Daily clean-up (a row of the existing system tick). Runs twice without harm, goes on after a failing step, deletes only board data,
-- and keeps its counts for Settings. Admins are told when a step fails.
-- ---------------------------------------------------------------------------------------------------------------------------------
create or replace function public.board_cleanup_tick() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_today date := skyline_private.board_today(); v_counts jsonb := '{}'::jsonb; v_failed text[] := '{}'; n integer; r record; v_url text; v_key text;
begin
  -- 1. alerts: ending in 3 days, and ended
  begin
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): a student is told 3 days before their ad ends; no configurable value.
    insert into public.board_alerts(tenant_id, student_id, kind, title, ad_id, group_key)
    select a.tenant_id, a.student_id, 'ending', 'Your ad "' || a.title || '" ends in 3 days', a.id, 'ending:' || a.id || ':' || a.ends_on
    from public.board_ads a where a.status = 'live' and a.student_id is not null and a.ends_on between v_today and v_today + 3
    on conflict (student_id, group_key) do nothing;
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('endingAlerts', n);
    insert into public.board_alerts(tenant_id, student_id, kind, title, ad_id, group_key)
    select a.tenant_id, a.student_id, 'ended', 'Your ad "' || a.title || '" has ended', a.id, 'ended:' || a.id || ':' || a.ends_on
    from public.board_ads a where a.status = 'live' and a.student_id is not null and a.ends_on < v_today and a.ends_on >= v_today - 7
    on conflict (student_id, group_key) do nothing;
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('endedAlerts', n);
  exception when others then v_failed := v_failed || ('alerts: ' || sqlerrm); end;

  -- 2. students who left SLIT: their access ends and their board content goes (a guide stays as "Past student"; reported items stay until their date)
  begin
    n := 0;
    for r in select distinct s.id, coalesce(b.keep_months, 6) as keep from public.enrollment_students s left join public.board_settings b on b.tenant_id is not distinct from s.tenant_id
      where skyline_private.board_student_standing(s.id) = 'left' and (exists (select 1 from public.board_ads a where a.student_id = s.id and a.status <> 'deleted')
        or exists (select 1 from public.board_chats c where c.student_id = s.id or c.owner_student = s.id) or exists (select 1 from public.board_topics t where t.student_id = s.id and t.status <> 'deleted')
        or exists (select 1 from public.board_replies y where y.student_id = s.id and y.status <> 'deleted') or exists (select 1 from public.board_interest i where i.student_id = s.id)
        or exists (select 1 from public.board_saves v where v.student_id = s.id) or exists (select 1 from public.board_votes v where v.student_id = s.id)
        or exists (select 1 from public.board_alerts v where v.student_id = s.id) or exists (select 1 from public.board_people p where p.student_id = s.id)) loop
      insert into public.board_file_queue(path) select a.photo_path from public.board_ads a where a.student_id = r.id and a.photo_path is not null
        and not exists (select 1 from public.board_reports x where x.ad_id = a.id) on conflict do nothing;
      update public.board_ads a set status = 'deleted', status_at = now(), delete_after = coalesce(delete_after, v_today + make_interval(months => r.keep))
        where a.student_id = r.id and a.status <> 'deleted' and exists (select 1 from public.board_reports x where x.ad_id = a.id);
      delete from public.board_ads a where a.student_id = r.id and not exists (select 1 from public.board_reports x where x.ad_id = a.id);
      delete from public.board_chats c where (c.student_id = r.id or c.owner_student = r.id) and c.reported_at is null;
      update public.board_topics set student_id = null, past_student = true where student_id = r.id and guide;
      update public.board_replies y set student_id = null, past_student = true where y.student_id = r.id and exists (select 1 from public.board_topics t where t.id = y.topic_id and t.guide);
      update public.board_topics t set status = 'deleted', status_at = now(), delete_after = coalesce(delete_after, v_today + make_interval(months => r.keep))
        where t.student_id = r.id and t.status <> 'deleted' and exists (select 1 from public.board_reports x where x.topic_id = t.id);
      delete from public.board_topics t where t.student_id = r.id and not exists (select 1 from public.board_reports x where x.topic_id = t.id);
      update public.board_replies y set status = 'deleted', status_at = now(), delete_after = coalesce(delete_after, v_today + make_interval(months => r.keep))
        where y.student_id = r.id and y.status <> 'deleted' and exists (select 1 from public.board_reports x where x.reply_id = y.id);
      delete from public.board_replies y where y.student_id = r.id and not exists (select 1 from public.board_reports x where x.reply_id = y.id);
      delete from public.board_interest where student_id = r.id;
      delete from public.board_saves where student_id = r.id;
      delete from public.board_votes where student_id = r.id;
      delete from public.board_alerts where student_id = r.id;
      delete from public.board_news_reads where student_id = r.id;
      delete from public.board_people where student_id = r.id;
      n := n + 1;
    end loop;
    update public.board_replies y set helpful = (select count(*) from public.board_votes v where v.reply_id = y.id) where helpful <> (select count(*) from public.board_votes v where v.reply_id = y.id);
    v_counts := v_counts || jsonb_build_object('studentsLeft', n);
  exception when others then v_failed := v_failed || ('students who left: ' || sqlerrm); end;

  -- 3. ads and jobs
  begin
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): an ad or job is deleted 30 days after it ends; one sent back and not fixed after 14 days; removed ones at their delete date; no configurable value.
    insert into public.board_file_queue(path) select a.photo_path from public.board_ads a left join public.board_settings b on b.tenant_id is not distinct from a.tenant_id
      where a.photo_path is not null and (
        (a.status in ('live', 'waiting', 'gone') and (case when a.status = 'gone' then least(a.ends_on, a.status_at::date) else a.ends_on end) < v_today - 30
          and not exists (select 1 from public.board_reports x where x.ad_id = a.id and x.state = 'open' and x.created_at > now() - make_interval(months => coalesce(b.keep_months, 6))))
        or (a.status = 'sent_back' and a.status_at < now() - interval '14 days')
        or (a.status in ('removed', 'deleted') and a.delete_after <= v_today))
    on conflict do nothing;
    delete from public.board_ads a using (select a2.id from public.board_ads a2 left join public.board_settings b on b.tenant_id is not distinct from a2.tenant_id
      where (a2.status in ('live', 'waiting', 'gone') and (case when a2.status = 'gone' then least(a2.ends_on, a2.status_at::date) else a2.ends_on end) < v_today - 30
          and not exists (select 1 from public.board_reports x where x.ad_id = a2.id and x.state = 'open' and x.created_at > now() - make_interval(months => coalesce(b.keep_months, 6))))
        or (a2.status = 'sent_back' and a2.status_at < now() - interval '14 days')
        or (a2.status in ('removed', 'deleted') and a2.delete_after <= v_today)) d where a.id = d.id;
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('ads', n);
  exception when others then v_failed := v_failed || ('ads: ' || sqlerrm); end;

  -- 4. announcements: deleted 30 days after they end (or after being taken down); sent back and not fixed after 14 days
  begin
    delete from public.board_news where ends_on < v_today - 30 or (status = 'removed' and delete_after <= v_today) or (status = 'sent_back' and updated_at < now() - interval '14 days')
      or (status = 'waiting' and ends_on < v_today);
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('announcements', n);
  exception when others then v_failed := v_failed || ('announcements: ' || sqlerrm); end;

  -- 5. discussions: close after 60 quiet days (unless a guide), delete 30 days later; sent back and not fixed after 14 days; removed ones at their date
  begin
    update public.board_topics set status = 'closed', status_at = now(), delete_after = v_today + 30 where status = 'live' and not guide and last_activity_at < now() - interval '60 days';
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('discussionsClosed', n);
    delete from public.board_topics where (status in ('closed', 'removed', 'deleted') and not guide and delete_after <= v_today)
      or (status = 'sent_back' and status_at < now() - interval '14 days') or (status = 'waiting' and created_at < now() - interval '30 days');
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('discussions', n);
    delete from public.board_replies where (status in ('removed', 'deleted') and delete_after <= v_today) or (status = 'waiting' and created_at < now() - interval '30 days');
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('replies', n);
  exception when others then v_failed := v_failed || ('discussions: ' || sqlerrm); end;

  -- 6. alerts after 30 days; checked reports and unchecked reported chats after the kept months; history of items that are gone
  begin
    -- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): alerts are kept 30 days; no configurable value.
    delete from public.board_alerts where updated_at < now() - interval '30 days';
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('alerts', n);
    delete from public.board_chats c using public.board_settings b where b.tenant_id is not distinct from c.tenant_id and c.reported_at is not null and c.checked_at is null
      and c.reported_at < now() - make_interval(months => b.keep_months);
    delete from public.board_reports rp using public.board_settings b where b.tenant_id is not distinct from rp.tenant_id and rp.created_at < now() - make_interval(months => b.keep_months);
    get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('reports', n);
    delete from public.board_history h using public.board_settings b where b.tenant_id is not distinct from h.tenant_id and h.at < now() - make_interval(months => b.keep_months)
      and not exists (select 1 from public.board_ads x where x.id = h.item_id) and not exists (select 1 from public.board_topics x where x.id = h.item_id)
      and not exists (select 1 from public.board_replies x where x.id = h.item_id) and not exists (select 1 from public.board_news x where x.id = h.item_id)
      and not exists (select 1 from public.board_chats x where x.id = h.item_id) and not exists (select 1 from public.enrollment_students x where x.id = h.item_id);
  exception when others then v_failed := v_failed || ('alerts and reports: ' || sqlerrm); end;

  -- 7. photo files with no ad (or not the ad's photo any more) are queued, then the board-photo function deletes the queued files
  begin
    insert into public.board_file_queue(path) select o.name from storage.objects o where o.bucket_id = 'board-photos' and o.created_at < now() - interval '1 hour'
      and not exists (select 1 from public.board_ads a where a.photo_path = o.name) on conflict do nothing;
    v_counts := v_counts || jsonb_build_object('filesQueued', (select count(*) from public.board_file_queue));
    if exists (select 1 from public.board_file_queue) then
      select regexp_replace(decrypted_secret, '/staff-admin$', '/board-photo') into v_url from vault.decrypted_secrets where name = 'hr_retention_function_url';
      select decrypted_secret into v_key from vault.decrypted_secrets where name = 'hr_retention_service_role_key';
      if v_key is not null and v_url ~ '/board-photo$' then
        perform net.http_post(url => public.function_region_pin(v_url), headers => jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'),
          body => '{"action":"sweep"}'::jsonb, timeout_milliseconds => 60000);
      end if;
    end if;
  exception when others then v_failed := v_failed || ('photo files: ' || sqlerrm); end;

  v_counts := v_counts || jsonb_build_object('at', now(), 'ok', cardinality(v_failed) = 0, 'failed', to_jsonb(v_failed));
  update public.board_settings set last_cleanup = v_counts;
  if cardinality(v_failed) > 0 then
    insert into public.portal_notifications(recipient, event, title, message, read, tenant_id)
    select u.auth_user_id, 'board_cleanup', 'Student board clean-up had a problem', 'These steps failed and will be tried again tomorrow: ' || array_to_string(v_failed, '; '), false, null
    from public.cms_users u where u.status = 'Active' and u.auth_user_id is not null and u.role = 'Admin';
  end if;
  return case when cardinality(v_failed) = 0 then 'ok ' else 'some steps failed ' end || v_counts::text;
end $$;

-- the clean-up joins the existing system tick (one daily row, 03:20 Melbourne in summer time; no new cron job)
do $tick$
declare d text := pg_get_functiondef('public.system_tick()'::regprocedure); anchor text := 'else ''unknown task'' end;';
begin
  if position('student-board' in d) = 0 then
    if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then raise exception 'STUDENT-BOARD: the system tick changed; patch it by hand'; end if;
    execute replace(d, anchor, 'when ''student-board'' then public.board_cleanup_tick()::text' || chr(10) || '        ' || anchor);
  end if;
end $tick$;
-- rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): the clean-up runs daily at 16:20 UTC (03:20 Melbourne summer time); the time is changed in Settings.
insert into public.system_tick_tasks(task, kind, at_time) values ('student-board', 'daily', '16:20') on conflict (task) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Grants: every board function is for signed-in people (each checks who is asking); the clean-up and file queue only for the service role.
-- ---------------------------------------------------------------------------------------------------------------------------------
do $g$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'board\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname in ('board_cleanup_tick', 'board_file_queue_take', 'board_file_queue_done') then execute format('grant execute on function %s to service_role', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $g$;

-- The new board-photo function may report its own server errors (added to whatever list is live).
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['board-photo']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
