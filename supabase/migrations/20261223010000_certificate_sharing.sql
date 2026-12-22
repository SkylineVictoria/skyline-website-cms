-- CERT-SHARE (owner 2026-12-22: "yes, build all seven secure sharing features now and proper screens too"): a student shares the real official
-- PDF of one or more of their certificates by a private link, with a PIN, an expiry date, an email from Skyline and a Stop sharing button;
-- anyone can check a PDF they were given against the stored official copies (CERT-CHECK-FILE).
-- 1. public.certificate_shares / certificate_share_items: reached only through the functions below (no table rights). The PIN is stored
--    hashed; every 5th wrong PIN pauses the link for 15 minutes and the 20th stops it.
-- 2. certificate_share_create / _mine (the student), _stop (the student, an Admin or an RTO Manager), _staff_list and certificate_issued_list (staff),
--    _open (the Edge Function certificate-share only: it reads the private bucket).
-- 3. certificate_check_file: SHA-256 of a PDF -> the certificate it is an official copy of; unknown = null.
-- 4. The email goes through the normal queue (notification_deliveries), so testing mode and the branded design apply.
-- AVETMISS impact: none (no NAT column). Not an AVETMISS record.
-- rules-register: CERT-SHARE
begin;

create table if not exists public.certificate_shares (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.enrollment_students(id) on delete restrict,
  -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): 32 random bytes; readable only by the student through certificate_share_mine; no configurable value.
  token text not null unique default translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_'),
  pin_hash text,
  pin_misses integer not null default 0,
  pin_locked_until timestamptz,
  recipient_name text,
  recipient_email text,
  email_delivery_id uuid references public.notification_deliveries(id) on delete set null,
  expires_at timestamptz not null,
  stopped_at timestamptz,
  stopped_by uuid,
  stop_note text,
  open_count integer not null default 0,
  last_opened_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists certificate_shares_student on public.certificate_shares (student_id, created_at desc);
create table if not exists public.certificate_share_items (
  share_id uuid not null references public.certificate_shares(id) on delete cascade,
  completion_id uuid not null references public.course_completions(id) on delete restrict,
  position integer not null,
  primary key (share_id, completion_id)
);
create index if not exists certificate_share_items_completion on public.certificate_share_items (completion_id);
alter table public.certificate_shares enable row level security;
alter table public.certificate_share_items enable row level security;
revoke all on public.certificate_shares, public.certificate_share_items from public, anon, authenticated;
grant select, insert, update on public.certificate_shares, public.certificate_share_items to service_role;
select public.admin_view_attach('public.certificate_shares'::regclass), public.admin_view_attach('public.certificate_share_items'::regclass);

alter table public.notification_deliveries drop constraint if exists notification_deliveries_subject_ref;
-- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the certificate share email needs no application or ticket; the other cases are unchanged; no configurable value.
alter table public.notification_deliveries add constraint notification_deliveries_subject_ref check (
  application_id is not null or support_ticket_id is not null or booking_id is not null or assessment_event_id is not null or event like 'support_ticket%'
  or hub_message_id is not null or event like 'ops\_%' or event like 'intake\_group%' or event like 'finance\_%' or event = 'certificate_share') not valid;

-- The longest time a link may work is SLIT's to change.
select public.business_rule_add_setting('lms.certificate_share_max_days', 'Longest time a shared certificate link works (days)', 'Academic & Attendance', -- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the setting lms.certificate_share_max_days, default 90 days
  'lms/completion', 'completion', 'number', '90'::jsonb, '{"min":7,"max":365}'::jsonb,
  'When a student shares their certificate, they choose how long the link works, up to this many days. The link then stops by itself.');

-- One share as the student or staff see it. Never the PIN; the link only when asked for (the student).
create or replace function public.certificate_share_json(s public.certificate_shares, p_link boolean) returns jsonb
 language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  select jsonb_build_object('id', s.id, 'createdAt', s.created_at, 'expiresAt', s.expires_at, 'stoppedAt', s.stopped_at, 'stopNote', s.stop_note,
    -- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): a link is stopped, expired or active; no configurable value.
    'state', case when s.stopped_at is not null then 'stopped' when s.expires_at <= now() then 'expired' else 'active' end,
    'hasPin', s.pin_hash is not null, 'recipientName', s.recipient_name, 'recipientEmail', s.recipient_email,
    'emailState', (select d.state from public.notification_deliveries d where d.id = s.email_delivery_id),
    'emailReason', (select d.state_reason from public.notification_deliveries d where d.id = s.email_delivery_id),
    'openCount', s.open_count, 'lastOpenedAt', s.last_opened_at,
    'link', case when p_link then public.support_site_origin() || '/shared#t=' || s.token end,
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'certificateNo', c.certificate_no, 'courseCode', c.course_code,
        'courseName', c.course_name, 'revoked', c.revoked_at is not null) order by i.position), '[]'::jsonb)
      from public.certificate_share_items i join public.course_completions c on c.id = i.completion_id where i.share_id = s.id));
$function$;
revoke all on function public.certificate_share_json(public.certificate_shares, boolean) from public, anon, authenticated;

create or replace function public.certificate_share_create(p_completions uuid[], p_days integer, p_pin text default null, p_email text default null, p_name text default null)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_student uuid := public.portal_student_id(); v_ids uuid[]; s public.certificate_shares; v_max integer; v_who text; v_list text; v_mail uuid;
  v_email text := lower(nullif(btrim(coalesce(p_email, '')), '')); v_name text := nullif(btrim(coalesce(p_name, '')), ''); v_pin text := nullif(btrim(coalesce(p_pin, '')), '');
begin
  if v_student is null then raise exception 'Only the student can share their certificates.' using errcode = '42501'; end if;
  -- one at a time per student, so the daily limit below cannot be passed by pressing twice
  perform pg_advisory_xact_lock(hashtextextended('certificate_share:' || v_student::text, 0));
  v_ids := array(select x from (select x, min(o) o from unnest(coalesce(p_completions, '{}')) with ordinality u(x, o) where x is not null group by x) d order by o);
  -- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): 1 to 10 documents in one link; no configurable value.
  if cardinality(v_ids) not between 1 and 10 then raise exception 'Choose between 1 and 10 documents to share.' using errcode = '23514'; end if;
  -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): only the student's own documents that are not revoked; no configurable value.
  if exists (select 1 from unnest(v_ids) x where not exists (select 1 from public.course_completions c where c.id = x and c.student_id = v_student and c.revoked_at is null)) then
    raise exception 'You can share only your own certificates that are still valid.' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(v_ids) x where not exists (select 1 from public.course_completion_files f where f.completion_id = x)) then
    raise exception 'The official PDF of a chosen document is not stored yet. Ask the college to store it, then share again.' using errcode = '23514';
  end if;
  v_max := public.rule_int('lms.certificate_share_max_days', 90); -- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the setting lms.certificate_share_max_days, default 90 days
  if p_days is null or p_days < 1 or p_days > v_max then raise exception 'Choose how long the link works: 1 to % days.', v_max using errcode = '23514'; end if;
  -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): a PIN is 6 digits; no configurable value.
  if v_pin is not null and v_pin !~ '^[0-9]{6}$' then raise exception 'The PIN must be 6 numbers.' using errcode = '23514'; end if;
  -- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): a plain email address, and a name without web addresses; no configurable value.
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;.]+$') then raise exception 'Check the email address.' using errcode = '23514'; end if;
  if v_name is not null and v_name !~ '^[[:alnum:] ''&(),-]{1,80}$' then raise exception 'The name can have letters, numbers and spaces only (80 at most).' using errcode = '23514'; end if;
  -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): at most 20 new links a day for one student, so the emails cannot be used for spam; no configurable value.
  if (select count(*) from public.certificate_shares where student_id = v_student and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'You have made 20 links today. Try again tomorrow.' using errcode = '23514';
  end if;
  insert into public.certificate_shares (student_id, pin_hash, recipient_name, recipient_email, expires_at)
  values (v_student, case when v_pin is not null then extensions.crypt(v_pin, extensions.gen_salt('bf', 8)) end, v_name, v_email, now() + make_interval(days => p_days)) returning * into s;
  insert into public.certificate_share_items (share_id, completion_id, position) select s.id, x, o from unnest(v_ids) with ordinality u(x, o);
  if v_email is not null then
    select c.student_name into v_who from public.course_completions c where c.id = v_ids[1];
    select string_agg('- ' || case when c.kind = 'certificate' then 'Certificate' else 'Statement of Attainment' end || ' ' || c.course_code || ' ' || c.course_name, E'\n' order by u.o) into v_list
      from unnest(v_ids) with ordinality u(x, o) join public.course_completions c on c.id = u.x;
    insert into public.notification_deliveries (recipient_email, event, template_source, subject, body)
    values (v_email, 'certificate_share', 'default', left(v_who || ' shared ' || case when cardinality(v_ids) = 1 then 'a certificate' else 'certificates' end || ' with you', 200),
      'Hello' || coalesce(' ' || v_name, '') || E',\n\n' || v_who || ' has shared official documents from Skyline Institute of Technology with you.' || E'\n\nDocuments:\n' || v_list
      || E'\n\nOpen the documents: ' || public.support_site_origin() || '/shared#t=' || s.token
      || E'\n\nThe link works until ' || to_char(s.expires_at at time zone 'Australia/Melbourne', 'FMDD FMMonth YYYY') || '.'
      || case when v_pin is not null then ' You need a 6-number PIN to open it: ' || v_who || ' will give you the PIN separately.' else '' end) returning id into v_mail;
    update public.certificate_shares set email_delivery_id = v_mail where id = s.id returning * into s;
  end if;
  return public.certificate_share_json(s, true);
end;
$function$;
revoke all on function public.certificate_share_create(uuid[], integer, text, text, text) from public, anon;
grant execute on function public.certificate_share_create(uuid[], integer, text, text, text) to authenticated;

-- The student's own certificates (revoked ones too, shown as revoked), whether each can be shared, and their links.
create or replace function public.certificate_share_mine() returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare v_student uuid := public.portal_student_id();
begin
  if v_student is null then raise exception 'Only a student has shared certificates.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'maxDays', public.rule_int('lms.certificate_share_max_days', 90), -- rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the setting lms.certificate_share_max_days, default 90 days
    'certificates', (select coalesce(jsonb_agg(public.course_completion_json(c) || jsonb_build_object(
        'hasOfficialCopy', exists (select 1 from public.course_completion_files f where f.completion_id = c.id)) order by c.issued_at desc), '[]'::jsonb)
      from public.course_completions c where c.student_id = v_student),
    'shares', (select coalesce(jsonb_agg(public.certificate_share_json(s, true) order by s.created_at desc), '[]'::jsonb) from public.certificate_shares s where s.student_id = v_student));
end;
$function$;
revoke all on function public.certificate_share_mine() from public, anon;
grant execute on function public.certificate_share_mine() to authenticated;

create or replace function public.certificate_share_stop(p_id uuid) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare s public.certificate_shares; v_own boolean;
begin
  select * into s from public.certificate_shares where id = p_id for update;
  v_own := coalesce(s.student_id = public.portal_student_id(), false);
  -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): the student stops their own link; an Admin or RTO Manager can stop any; no configurable value.
  if s.id is null or not (v_own or public.certificate_copy_writer()) then raise exception 'You cannot stop this link.' using errcode = '42501'; end if;
  if s.stopped_at is null then
    update public.certificate_shares set stopped_at = now(), stopped_by = auth.uid(), stop_note = case when v_own then 'Stopped by the student' else 'Stopped by the college' end
      where id = p_id returning * into s;
    update public.notification_deliveries set state = 'suppressed', state_reason = 'sharing stopped', updated_at = now() where id = s.email_delivery_id and state = 'pending';
  end if;
  return public.certificate_share_json(s, v_own);
end;
$function$;
revoke all on function public.certificate_share_stop(uuid) from public, anon;
grant execute on function public.certificate_share_stop(uuid) to authenticated;

-- Staff: every link, without the link itself or the PIN.
create or replace function public.certificate_share_staff_list() returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('canStop', public.certificate_copy_writer(), 'shares', (select coalesce(jsonb_agg(public.certificate_share_json(s, false)
      || jsonb_build_object('studentId', s.student_id, 'studentName', (select e.full_name from public.enrollment_students e where e.id = s.student_id)) order by s.created_at desc), '[]'::jsonb)
    from public.certificate_shares s));
end;
$function$;
revoke all on function public.certificate_share_staff_list() from public, anon;
grant execute on function public.certificate_share_staff_list() to authenticated;

-- Staff: every issued certificate and statement, its stored copies and how many links are open on it.
create or replace function public.certificate_issued_list() returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg((public.course_completion_json(c) - 'units') || jsonb_build_object('unitCount', jsonb_array_length(c.units),
      'copies', (select count(*) from public.course_completion_files f where f.completion_id = c.id),
      'activeShares', (select count(*) from public.certificate_share_items i join public.certificate_shares s on s.id = i.share_id
        where i.completion_id = c.id and s.stopped_at is null and s.expires_at > now())) order by c.issued_at desc), '[]'::jsonb)
    from public.course_completions c);
end;
$function$;
revoke all on function public.certificate_issued_list() from public, anon;
grant execute on function public.certificate_issued_list() to authenticated;

-- The Edge Function certificate-share opens a link: the PIN is checked here. An unknown, stopped or expired link gives the same answer.
create or replace function public.certificate_share_open(p_token text, p_pin text default null, p_count boolean default true) returns jsonb
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare s public.certificate_shares;
begin
  select * into s from public.certificate_shares where token = p_token for update;
  -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): a stopped, expired or unknown link opens nothing; no configurable value.
  if s.id is null or s.stopped_at is not null or s.expires_at <= now() then return jsonb_build_object('status', 'gone'); end if;
  if s.pin_hash is not null then
    if s.pin_locked_until > now() then return jsonb_build_object('status', 'locked'); end if;
    if nullif(btrim(coalesce(p_pin, '')), '') is null then return jsonb_build_object('status', 'pin'); end if;
    if extensions.crypt(btrim(p_pin), s.pin_hash) <> s.pin_hash then
      -- rule-policy: security cert-share 2026-12-22 owner (CERT-SHARE): every 5th wrong PIN pauses the link 15 minutes; the 20th stops it; no configurable value.
      update public.certificate_shares set pin_misses = pin_misses + 1,
        pin_locked_until = case when (pin_misses + 1) % 5 = 0 then now() + interval '15 minutes' else pin_locked_until end,
        stopped_at = case when pin_misses + 1 >= 20 then now() end, stop_note = case when pin_misses + 1 >= 20 then 'Stopped: too many wrong PINs' end
        where id = s.id returning * into s;
      return jsonb_build_object('status', case when s.stopped_at is not null then 'gone' when s.pin_locked_until > now() then 'locked' else 'bad_pin' end);
    end if;
  end if;
  if p_count then update public.certificate_shares set open_count = open_count + 1, last_opened_at = now() where id = s.id; end if;
  return jsonb_build_object('status', 'ok', 'expiresAt', s.expires_at,
    'documents', (select coalesce(jsonb_agg(jsonb_build_object('kind', c.kind, 'certificateNo', c.certificate_no, 'holder', c.student_name, 'courseCode', c.course_code,
        'courseName', c.course_name, 'issuedAt', c.issued_at, 'verifyCode', c.verify_code, 'revoked', c.revoked_at is not null,
        -- a revoked document is listed as revoked and its file is not given
        'path', case when c.revoked_at is null then (select f.path from public.course_completion_files f where f.completion_id = c.id order by f.created_at desc limit 1) end)
        order by i.position), '[]'::jsonb)
      from public.certificate_share_items i join public.course_completions c on c.id = i.completion_id where i.share_id = s.id));
end;
$function$;
revoke all on function public.certificate_share_open(text, text, boolean) from public, anon, authenticated;
grant execute on function public.certificate_share_open(text, text, boolean) to service_role;

-- CERT-CHECK-FILE: is this PDF, byte for byte, one of SLIT's official copies? The browser sends only its SHA-256, never the file.
create or replace function public.certificate_check_file(p_sha256 text) returns jsonb
 language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  -- rule-policy: security cert-check-file 2026-12-22 owner (CERT-CHECK-FILE): the same facts as the public code check, plus whether it is the latest copy; no configurable value.
  select public.certificate_verify(p_code := c.verify_code) || jsonb_build_object(
      'latestCopy', not exists (select 1 from public.course_completion_files n where n.completion_id = f.completion_id and n.created_at > f.created_at))
    from public.course_completion_files f join public.course_completions c on c.id = f.completion_id
   where f.sha256 = lower(btrim(p_sha256)) limit 1;
$function$;
revoke all on function public.certificate_check_file(text) from public;
grant execute on function public.certificate_check_file(text) to anon, authenticated, service_role;

-- The Edge Function allowlist (browser error reports, daily health check) gains certificate-share.
do $do$
declare names text[] := public.edge_function_names();
begin
  if not ('certificate-share' = any(names)) then
    names := array(select x from unnest(names || array['certificate-share']) x order by x);
    execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
  end if;
end $do$;

commit;
