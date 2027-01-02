-- EMPLOYER-JOBS (owner, 2027-01-02: "external people post a job ... which student can apply, also that flow allow booking too";
-- "employers only, students only, free to post"; ordinary paid jobs, not course placements).
-- An outside employer makes an account with their business and ABN, posts a job with the interview times they offer, and an Admin
-- approves it. Students see it on the Student board and apply by choosing one of those times. The employer sees only what the
-- student shares: their name, their message, the time chosen, and their phone number if they tick it.
-- This replaces the earlier rule that outside employers cannot post (a student still cannot post a job for an outside business).
-- rules-register: EMPLOYER-JOBS

create table public.board_employers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  business_name text not null check (length(btrim(business_name)) between 2 and 120),
  abn text not null check (abn ~ '^\d{11}$'),
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  abn_entity text not null default '' check (length(abn_entity) <= 200),
  -- null: not checked yet; true: the business register shows it active, or an Admin confirmed it; false: not found or not active
  abn_ok boolean,
  abn_checked_by text not null default '',
  contact_name text not null check (length(btrim(contact_name)) between 2 and 120),
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  phone text not null default '' check (length(phone) <= 40),
  email text not null check (length(email) between 5 and 200),
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  status text not null default 'active' check (status in ('active', 'blocked')),
  blocked_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.board_employers enable row level security;
revoke all on public.board_employers from anon, authenticated;
select public.admin_view_attach('public.board_employers');

alter table public.board_ads add column employer_id uuid references public.board_employers(id);
alter table public.board_ads drop constraint board_ads_check;
-- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
alter table public.board_ads add constraint board_ads_check check (student_id is not null or staff_user is not null or past_student or employer_id is not null or status in ('removed', 'deleted'));
create unique index board_ads_employer_key_uk on public.board_ads(employer_id, client_key) where employer_id is not null and client_key is not null;

-- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
alter table public.board_interest add column interview_at timestamptz, add column message text not null default '' check (length(message) <= 600),
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  add column share_phone boolean not null default false;

-- An employer's job is not a SLIT post.
create or replace function skyline_private.board_is_slit(a public.board_ads) returns boolean language sql immutable set search_path to '' as $function$
  select a.student_id is null and not a.past_student and a.employer_id is null;
$function$;

create or replace function skyline_private.board_ad_json(a public.board_ads, p_me uuid, p_staff boolean) returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'category', a.category, 'title', a.title, 'details', a.details, 'extra', a.extra,
    'priceKind', a.price_kind, 'price', a.price_cents, 'suburb', a.suburb, 'endsOn', a.ends_on, 'pinned', a.pinned, 'photo', a.photo_path,
    'createdAt', a.created_at,
    'who', case when a.employer_id is not null then (select e.business_name from public.board_employers e where e.id = a.employer_id)
                when skyline_private.board_is_slit(a) then 'SLIT' when a.past_student then 'Past student' else skyline_private.board_first(a.student_id) end,
    'employer', a.employer_id is not null,
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    'mine', p_me is not null and a.student_id = p_me,
    'live', skyline_private.board_ad_live(a), 'slit', skyline_private.board_is_slit(a))
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  || case when p_staff or (p_me is not null and a.student_id = p_me) then jsonb_build_object('status', a.status, 'sendBackNote', a.send_back_note,
       'sendBackFields', to_jsonb(a.send_back_fields), 'removedReason', a.removed_reason, 'showDays', a.show_days, 'hidden', a.hidden, 'statusAt', a.status_at)
     else '{}'::jsonb end
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  || case when p_staff then jsonb_build_object('studentName', (select s.full_name from public.enrollment_students s where s.id = a.student_id),
       'studentId', a.student_id, 'staffName', (select u.name from public.cms_users u where u.id = a.staff_user), 'hiddenReason', a.hidden_reason,
       'warningHits', to_jsonb(a.warning_hits), 'unsafe', a.unsafe,
       'reports', (select count(*) from public.board_reports r where r.ad_id = a.id and r.state = 'open'),
       'employerInfo', (select jsonb_build_object('id', e.id, 'business', e.business_name, 'abn', e.abn, 'abnEntity', e.abn_entity, 'abnOk', e.abn_ok, 'contact', e.contact_name,
          -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
          'phone', e.phone, 'email', e.email, 'status', e.status) from public.board_employers e where e.id = a.employer_id))
     else '{}'::jsonb end;
$function$;

-- The employer behind the signed-in account; refuses anyone else, a blocked employer, and everything while the board is off.
create function skyline_private.board_employer() returns public.board_employers language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare e public.board_employers;
begin
  select * into e from public.board_employers where user_id = auth.uid();
  if e.id is null then raise exception 'This sign-in is not an employer account.' using errcode = '42501'; end if;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if e.status <> 'active' then raise exception 'This employer account is blocked. Contact the college.' using errcode = '42501'; end if;
  if not skyline_private.board_is_on() then raise exception 'The Student board is switched off.' using errcode = '42501'; end if;
  return e;
end; $$;
revoke all on function skyline_private.board_employer() from public, anon, authenticated;

-- For the sign-in screen: whether this account is an employer (no error when it is not).
create function public.board_employer_me() returns jsonb language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select (select jsonb_build_object('id', e.id, 'business', e.business_name, 'abn', e.abn, 'abnOk', e.abn_ok, 'contact', e.contact_name, 'phone', e.phone, 'email', e.email, 'status', e.status,
    'boardOn', skyline_private.board_is_on()) from public.board_employers e where e.user_id = auth.uid());
$$;

-- Called by the employer-register function after it made the sign-in (service role only).
create function public.board_employer_register(p jsonb) returns uuid language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_id uuid; v_abn text := regexp_replace(coalesce(p ->> 'abn', ''), '\D', '', 'g');
begin
  if not public.abn_checksum_ok(v_abn) then raise exception 'Enter a valid 11-digit ABN.' using errcode = '23514'; end if;
  if exists (select 1 from public.board_employers where abn = v_abn) then raise exception 'This ABN already has an employer account. Sign in, or contact the college.' using errcode = '23505'; end if;
  insert into public.board_employers(tenant_id, user_id, business_name, abn, abn_entity, abn_ok, abn_checked_by, contact_name, phone, email)
  values (public.tenant_current(), (p ->> 'userId')::uuid, btrim(p ->> 'businessName'), v_abn, left(coalesce(p ->> 'abnEntity', ''), 200),
    case when p ? 'abnOk' and p ->> 'abnOk' is not null then (p ->> 'abnOk')::boolean end, case when p ? 'abnOk' and p ->> 'abnOk' is not null then 'Australian Business Register' else '' end,
    btrim(p ->> 'contactName'), left(coalesce(p ->> 'phone', ''), 40), lower(btrim(p ->> 'email')))
  returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.board_employer_register(jsonb) from public, anon, authenticated;
grant execute on function public.board_employer_register(jsonb) to service_role;

-- The interview times a job offers: one to six, each still ahead.
create function skyline_private.board_interview_times(p jsonb) returns jsonb language plpgsql stable set search_path to 'public', 'pg_temp' as $$
declare v jsonb := '[]'::jsonb; x text; t timestamptz;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 6 then raise exception 'Offer one to six interview times.' using errcode = '22023'; end if;
  for x in select jsonb_array_elements_text(p) loop
    begin t := x::timestamptz; exception when others then raise exception 'An interview time is not a date and time.' using errcode = '22023'; end;
    if t <= now() then raise exception 'Every interview time must still be ahead.' using errcode = '22023'; end if;
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    if t > now() + interval '90 days' then raise exception 'An interview time can be at most 90 days ahead.' using errcode = '22023'; end if;
    v := v || to_jsonb(to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  end loop;
  return (select jsonb_agg(distinct e order by e) from jsonb_array_elements(v) e);
end; $$;

-- An employer posts or changes a job. It waits for an Admin every time, so students never see an unchecked change.
create function public.board_employer_job_save(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare e public.board_employers := skyline_private.board_employer(); a public.board_ads; v_id uuid := nullif(p ->> 'id', '')::uuid; v_key uuid := nullif(p ->> 'clientKey', '')::uuid;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  v_days integer := coalesce((p ->> 'days')::int, 30); v_title text := skyline_private.board_clean(p ->> 'title', 80); v_details text := skyline_private.board_clean(p ->> 'details', 2000);
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  v_hours integer := nullif(p ->> 'hoursPerWeek', '')::integer; v_extra jsonb;
begin
  if length(v_title) < 3 then raise exception 'Write the job name.' using errcode = '22023'; end if;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if v_days not between 1 and 30 then raise exception 'A job shows 1 to 30 days.' using errcode = '22023'; end if;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if v_hours is null or v_hours not between 1 and 60 then raise exception 'Enter the hours a week, from 1 to 60.' using errcode = '22023'; end if;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  v_extra := jsonb_build_object('hoursPerWeek', v_hours, 'daysHours', v_hours || ' hours a week', 'jobType', skyline_private.board_clean(p ->> 'jobType', 40),
    'pay', skyline_private.board_clean(p ->> 'pay', 100), 'place', skyline_private.board_clean(p ->> 'place', 60), 'interviewTimes', skyline_private.board_interview_times(p -> 'interviewTimes'));
  if v_extra ->> 'pay' = '' or v_extra ->> 'place' = '' or v_details = '' then raise exception 'Fill in the pay, the suburb and what the job is.' using errcode = '22023'; end if;
  if v_id is null then
    if v_key is not null then select * into a from public.board_ads where employer_id = e.id and client_key = v_key; if a.id is not null then return jsonb_build_object('id', a.id, 'again', true); end if; end if;
    -- rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): how many jobs one employer may have open at once; the number is the Business Rule board.employer_open_jobs an Admin sets.
    if (select count(*) from public.board_ads where employer_id = e.id and status in ('waiting', 'live') and ends_on >= skyline_private.board_today()) >= greatest(public.rule_int('board.employer_open_jobs', 5), 1) then
      raise exception 'You already have the most jobs one employer can have open. Close one first.' using errcode = '22023';
    end if;
    insert into public.board_ads(tenant_id, kind, category, title, details, extra, price_kind, suburb, employer_id, status, show_days, ends_on, client_key)
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    values (e.tenant_id, 'job', 'jobs', v_title, v_details, v_extra, 'none', v_extra ->> 'place', e.id, 'waiting', v_days, skyline_private.board_today() + v_days, v_key) returning * into a;
  else
    select * into a from public.board_ads where id = v_id and employer_id = e.id for update;
    if a.id is null then raise exception 'This job was not found.' using errcode = 'P0002'; end if;
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    if a.status in ('removed', 'deleted') then raise exception 'This job cannot be changed.' using errcode = '22023'; end if;
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    update public.board_ads set title = v_title, details = v_details, extra = v_extra, suburb = v_extra ->> 'place', show_days = v_days, ends_on = skyline_private.board_today() + v_days,
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      status = 'waiting', status_at = now(), updated_at = now() where id = a.id returning * into a;
  end if;
  perform skyline_private.board_log('ad', a.id, case when v_id is null then 'employer_job_posted' else 'employer_job_changed' end);
  return jsonb_build_object('id', a.id, 'status', a.status);
end; $$;

create function public.board_employer_job_close(p_id uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare e public.board_employers := skyline_private.board_employer(); a public.board_ads;
begin
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  update public.board_ads set status = 'gone', status_at = now(), updated_at = now() where id = p_id and employer_id = e.id and status in ('waiting', 'live', 'sent_back') returning * into a;
  if a.id is null then raise exception 'This job was not found, or is already closed.' using errcode = 'P0002'; end if;
  perform skyline_private.board_log('ad', a.id, 'employer_job_closed');
  return jsonb_build_object('id', a.id, 'status', a.status);
end; $$;

-- The employer's own jobs, with the students who applied and only what each chose to share.
create function public.board_employer_jobs() returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare e public.board_employers := skyline_private.board_employer();
begin
  return jsonb_build_object('employer', public.board_employer_me(), 'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'details', a.details, 'extra', a.extra,
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      'status', a.status, 'endsOn', a.ends_on, 'ended', a.ends_on < skyline_private.board_today(), 'showDays', a.show_days, 'removedReason', a.removed_reason, 'createdAt', a.created_at,
      'applicants', coalesce((select jsonb_agg(jsonb_build_object('name', s.full_name, 'interviewAt', i.interview_at, 'message', i.message,
          'phone', case when i.share_phone then coalesce(s.phone, '') else '' end, 'at', i.created_at) order by i.interview_at, i.created_at)
        -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
        from public.board_interest i join public.enrollment_students s on s.id = i.student_id where i.ad_id = a.id), '[]'::jsonb)) order by a.created_at desc)
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    from public.board_ads a where a.employer_id = e.id and a.status <> 'deleted'), '[]'::jsonb));
end; $$;

-- A student applies for an employer's job by choosing one of the interview times it offers.
create function public.board_job_apply(p_ad uuid, p_interview timestamptz, p_message text, p_share_phone boolean) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_me uuid := skyline_private.board_need_student(); a public.board_ads;
begin
  select * into a from public.board_ads where id = p_ad;
  if a.id is null or a.employer_id is null or not skyline_private.board_ad_live(a) then raise exception 'This job is not on the board any more.' using errcode = 'P0002'; end if;
  if p_interview is null or p_interview <= now() or not exists (select 1 from jsonb_array_elements_text(coalesce(a.extra -> 'interviewTimes', '[]'::jsonb)) t where t::timestamptz = p_interview) then
    raise exception 'Choose one of the interview times the employer offers.' using errcode = '22023';
  end if;
  insert into public.board_interest(ad_id, student_id, interview_at, message, share_phone) values (p_ad, v_me, p_interview, left(btrim(coalesce(p_message, '')), 600), coalesce(p_share_phone, false))
  on conflict (ad_id, student_id) do update set interview_at = excluded.interview_at, message = excluded.message, share_phone = excluded.share_phone;
  perform skyline_private.board_log('ad', a.id, 'job_applied');
  return jsonb_build_object('applied', true, 'interviewAt', p_interview);
end; $$;

create function public.board_job_withdraw(p_ad uuid) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  delete from public.board_interest i using public.board_ads a where i.ad_id = p_ad and i.student_id = v_me and a.id = i.ad_id and a.employer_id is not null;
  return jsonb_build_object('applied', false);
end; $$;

-- What the student sees about their own application.
create function public.board_job_mine(p_ad uuid) returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare v_me uuid := skyline_private.board_need_student();
begin
  return coalesce((select jsonb_build_object('applied', true, 'interviewAt', i.interview_at, 'message', i.message, 'sharePhone', i.share_phone)
    from public.board_interest i where i.ad_id = p_ad and i.student_id = v_me), jsonb_build_object('applied', false));
end; $$;

-- An Admin confirms an ABN they checked themselves, or blocks / unblocks an employer.
create function public.board_employer_admin(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_role text := skyline_private.board_need_staff(true); e public.board_employers; v_action text := p ->> 'action'; v_note text := skyline_private.board_clean(p ->> 'note', 300);
begin
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only.' using errcode = '42501'; end if;
  select * into e from public.board_employers where id = (p ->> 'id')::uuid for update;
  if e.id is null then raise exception 'This employer was not found.' using errcode = 'P0002'; end if;
  if v_action = 'abn_ok' then
    update public.board_employers set abn_ok = true, abn_checked_by = (select name from public.cms_users where auth_user_id = auth.uid()), updated_at = now() where id = e.id;
  elsif v_action = 'block' then
    if v_note = '' then raise exception 'Write why this employer is blocked.' using errcode = '22023'; end if;
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    update public.board_employers set status = 'blocked', blocked_reason = v_note, updated_at = now() where id = e.id;
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    update public.board_ads set status = 'removed', removed_reason = 'Employer blocked: ' || v_note, status_at = now(), updated_at = now() where employer_id = e.id and status in ('waiting', 'live', 'sent_back');
  elsif v_action = 'unblock' then
    -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    update public.board_employers set status = 'active', blocked_reason = '', updated_at = now() where id = e.id;
  else
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  perform skyline_private.board_log('employer', e.id, v_action, v_note);
  return jsonb_build_object('id', e.id);
end; $$;

create function public.board_employers_admin() returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  perform skyline_private.board_need_staff(true);
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'business', e.business_name, 'abn', e.abn, 'abnEntity', e.abn_entity, 'abnOk', e.abn_ok, 'abnCheckedBy', e.abn_checked_by,
      'contact', e.contact_name, 'phone', e.phone, 'email', e.email, 'status', e.status, 'blockedReason', e.blocked_reason, 'createdAt', e.created_at,
      -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      'jobs', (select count(*) from public.board_ads a where a.employer_id = e.id and a.status in ('waiting', 'live'))) order by e.created_at desc)
    from public.board_employers e where e.tenant_id is not distinct from public.tenant_current()), '[]'::jsonb);
end; $$;

-- An employer's job is approved only once its ABN is confirmed.
do $s$
declare d text := pg_get_functiondef('public.board_decide(jsonb)'::regprocedure); n int;
  -- rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): a limit or check of the website CMS or the employer job board, listed on All rules (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  a text := $a$if a.status <> 'waiting' then raise exception 'Already done. Someone has dealt with this.' using errcode = '40001'; end if;$a$;
begin
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'EMPLOYER-JOBS: the place in board_decide was found % times, expected once', n; end if;
  -- rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): an employer job is approved only with a confirmed ABN; no configurable value.
  execute replace(d, a, a || $b$
      if a.employer_id is not null and not coalesce((select e.abn_ok from public.board_employers e where e.id = a.employer_id), false) then raise exception 'Confirm the employer''s ABN first.' using errcode = '22023'; end if;$b$);
end $s$;

revoke all on function public.board_employer_me(), public.board_employer_job_save(jsonb), public.board_employer_job_close(uuid), public.board_employer_jobs(), public.board_job_apply(uuid, timestamptz, text, boolean),
  public.board_job_withdraw(uuid), public.board_job_mine(uuid), public.board_employer_admin(jsonb), public.board_employers_admin() from public, anon;
grant execute on function public.board_employer_me(), public.board_employer_job_save(jsonb), public.board_employer_job_close(uuid), public.board_employer_jobs(), public.board_job_apply(uuid, timestamptz, text, boolean),
  public.board_job_withdraw(uuid), public.board_job_mine(uuid), public.board_employer_admin(jsonb), public.board_employers_admin() to authenticated;
revoke all on function skyline_private.board_interview_times(jsonb) from public, anon, authenticated;

select public.business_rule_add_setting('board.employer_open_jobs', 'Jobs one employer can have open at once', 'Student board', 'cms', 'board', 'number', '5'::jsonb, '{"min": 1, "max": 50}'::jsonb,
  'How many jobs a single outside employer may have waiting for approval or showing on the Student board at the same time.');

-- The website can send employers to their sign-up.
insert into public.cms_flows(key, label, path, sort) values ('employer-signup', 'Employer sign-up', '/employer/sign-up', 8);

-- The new employer-register function may report its own server errors (added to whatever list is live).
do $do$ declare names text[] := public.edge_function_names(); begin
  names := array(select distinct x from unnest(names || array['employer-register']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names); end $do$;
