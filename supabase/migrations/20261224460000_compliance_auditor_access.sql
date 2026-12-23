-- COMPLIANCE-MODULE section 7 (owner 2026-12-23): Compliance › Auditor access.
-- An Admin or RTO Manager gives an outside auditor read-only access through a private link: the auditor's name, email and organisation,
-- an end date (at most compliance.auditor_max_days days ahead, a registered rule, 60 by default), what they see (a self-assurance pack,
-- policies, registers, the validation plan, student files picked one by one), whether picked student files can be downloaded, and a
-- note. Creating it emails the link to the auditor (one email, through the queue, testing mode respected) and shows it once to copy.
-- The auditor's page (/audit/<link>) needs no login and changes nothing. On first open on a device a 6-digit code is emailed to the
-- auditor and must be typed in (10 minutes, a new code at most once a minute, 5 wrong tries end the code). Every page and file opened
-- is logged and shown to staff in the link's drawer. "Stop now" ends the link at once; it also ends after its end date; an ended link
-- shows "This access has ended" with SLIT's contact details.
-- Privacy: the auditor never sees date of birth, passport, visa, USI or bank details, except inside the files of a student who was picked;
-- complaints and appeals show their kind, dates and outcome only (never the summary or the student); student wellbeing is never shown.
-- The link and the code are stored only as SHA-256 hashes. The public side is reached only through the compliance-auditor Edge Function
-- (service role): the database functions below are not callable by anon or authenticated users.
-- Nothing is deleted. AVETMISS impact: none (no NAT table or column).
-- rules-register: COMPLIANCE-MODULE

do $$ begin
  -- rule-policy: business compliance-auditor-days 2026-12-23 owner (COMPLIANCE-MODULE): the longest an auditor link can stay open (owner: at most 60 days).
  perform public.business_rule_add_setting('compliance.auditor_max_days', 'Longest auditor access (days)', 'Other', 'global', 'compliance', 'number',
    '60'::jsonb, '{"min": 1, "max": 60}'::jsonb,
    'An auditor''s read-only link ends at most this many days after it is created (default and most 60).');
end $$;

-- ------------------------------------------------------------------------------------------------ tables
create table if not exists public.compliance_auditor_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  email text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  organisation text not null check (char_length(btrim(organisation)) between 2 and 160),
  ends_on date not null,
  -- rule-policy: technical compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): what an auditor can be shown; never student wellbeing; no configurable value.
  parts text[] not null check (cardinality(parts) between 1 and 5 and parts <@ array['pack', 'policies', 'registers', 'validation', 'students']),
  pack_id uuid references public.compliance_packs(id),
  students uuid[] not null default '{}' check (cardinality(students) <= 50),
  student_downloads boolean not null default false,
  note text check (note is null or char_length(note) <= 1000),
  status text not null default 'active' check (status in ('active', 'stopped')),
  stopped_at timestamptz, stopped_by uuid, stopped_by_name text,
  code_hash text check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),
  code_expires_at timestamptz, code_sent_at timestamptz, code_tries int not null default 0,
  created_by uuid default auth.uid(), created_by_name text,
  created_at timestamptz not null default now(),
  constraint compliance_auditor_links_pack check (('pack' = any(parts)) = (pack_id is not null)),
  constraint compliance_auditor_links_students check (('students' = any(parts)) = (cardinality(students) > 0)),
  constraint compliance_auditor_links_stop check ((status = 'stopped') = (stopped_at is not null))
);
comment on table public.compliance_auditor_links is 'COMPLIANCE-MODULE section 7: read-only auditor links (hash of the link, who, until when, what they see). Never deleted.';

create table if not exists public.compliance_auditor_sessions (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.compliance_auditor_links(id),
  session_hash text not null unique check (session_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.compliance_auditor_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  link_id uuid not null references public.compliance_auditor_links(id),
  at timestamptz not null default now(),
  action text not null check (action in ('created', 'emailed', 'code_sent', 'code_wrong', 'verified', 'opened', 'file', 'stopped', 'after_end')),
  what text check (what is null or char_length(what) <= 300),
  by_name text
);
create index if not exists compliance_auditor_events_link on public.compliance_auditor_events(link_id, at desc);
comment on table public.compliance_auditor_events is 'COMPLIANCE-MODULE section 7: everything an auditor link did (emails, codes, every page and file opened, stop). Never changed or deleted.';

alter table public.compliance_auditor_links enable row level security;
alter table public.compliance_auditor_sessions enable row level security;
alter table public.compliance_auditor_events enable row level security;
revoke all on table public.compliance_auditor_links, public.compliance_auditor_sessions, public.compliance_auditor_events from public, anon, authenticated;
grant select (id, tenant_id, name, email, organisation, ends_on, parts, pack_id, students, student_downloads, note, status, stopped_at, stopped_by_name, created_by_name, created_at)
  on public.compliance_auditor_links to authenticated;
grant select on public.compliance_auditor_events to authenticated;
drop policy if exists compliance_auditor_links_read on public.compliance_auditor_links;
create policy compliance_auditor_links_read on public.compliance_auditor_links for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
drop policy if exists compliance_auditor_events_read on public.compliance_auditor_events;
create policy compliance_auditor_events_read on public.compliance_auditor_events for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));

-- rule-policy: technical compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): auditor links and their log are kept; the log never changes; no configurable value.
create or replace function skyline_private.compliance_auditor_keep() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Auditor links and their log are kept.' using errcode = '42501'; end if;
  raise exception 'The auditor log cannot be changed.' using errcode = '42501';
end $$;
drop trigger if exists compliance_auditor_links_keep on public.compliance_auditor_links;
create trigger compliance_auditor_links_keep before delete on public.compliance_auditor_links for each row execute function skyline_private.compliance_auditor_keep();
drop trigger if exists compliance_auditor_events_keep on public.compliance_auditor_events;
create trigger compliance_auditor_events_keep before update or delete on public.compliance_auditor_events for each row execute function skyline_private.compliance_auditor_keep();
select public.admin_view_attach('public.compliance_auditor_links');
select public.admin_view_attach('public.compliance_auditor_events');
select public.admin_view_attach('public.compliance_auditor_sessions');

create or replace function skyline_private.compliance_auditor_log(p_link uuid, p_action text, p_what text default null) returns void
language sql security definer set search_path = public as $$
  insert into public.compliance_auditor_events(tenant_id, link_id, action, what, by_name)
  select l.tenant_id, l.id, p_action, left(p_what, 300),
    case when auth.uid() is null then l.name else coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline') end
  from public.compliance_auditor_links l where l.id = p_link;
$$;
revoke all on function skyline_private.compliance_auditor_log(uuid, text, text) from public, anon, authenticated;

create or replace function skyline_private.compliance_auditor_state(l public.compliance_auditor_links) returns text
language sql stable as $$
  select case when l.status = 'stopped' then 'stopped' when l.ends_on < (now() at time zone 'Australia/Melbourne')::date then 'ended' else 'active' end;
$$;

-- ------------------------------------------------------------------------------------------------ staff side
create or replace function public.compliance_auditor_create(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
declare
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_max int := skyline_private.compliance_num('compliance.auditor_max_days', 60);
  v_parts text[]; v_students uuid[]; v_ends date; v_token text; v_id uuid; v_pack uuid; v_link text; v_mail uuid; v_by text;
begin
  perform skyline_private.compliance_register_guard();
  select coalesce(array_agg(distinct x), '{}') into v_parts from jsonb_array_elements_text(coalesce(p->'parts', '[]'::jsonb)) x;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_students from jsonb_array_elements_text(coalesce(p->'students', '[]'::jsonb)) x;
  v_ends := (p->>'endsOn')::date; v_pack := nullif(p->>'packId', '')::uuid;
  if char_length(btrim(coalesce(p->>'name', ''))) < 2 then raise exception 'Write the auditor''s name.' using errcode = '22023'; end if;
  if coalesce(p->>'email', '') !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Write the auditor''s email address.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p->>'organisation', ''))) < 2 then raise exception 'Write the auditor''s organisation.' using errcode = '22023'; end if;
  -- rule-policy: business compliance-auditor-days 2026-12-23 owner (COMPLIANCE-MODULE): an auditor link ends after today and at most compliance.auditor_max_days days ahead.
  if v_ends is null or v_ends < v_today or v_ends > v_today + v_max then raise exception 'The access ends between today and % (at most % days).', to_char(v_today + v_max, 'FMDD Mon YYYY'), v_max using errcode = '22023'; end if;
  if cardinality(v_parts) = 0 or not v_parts <@ array['pack', 'policies', 'registers', 'validation', 'students'] then raise exception 'Choose what the auditor sees.' using errcode = '22023'; end if;
  if ('pack' = any(v_parts)) and not exists (select 1 from public.compliance_packs k where k.id = v_pack and k.state in ('ready', 'approved') and public.tenant_scope(k.tenant_id)) then
    raise exception 'Choose a pack that is ready or approved.' using errcode = '22023';
  end if;
  if ('students' = any(v_parts)) and cardinality(v_students) = 0 then raise exception 'Pick the students whose files the auditor sees.' using errcode = '22023'; end if;
  if cardinality(v_students) > 50 then raise exception 'Pick at most 50 students.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_students) s where not exists (select 1 from public.enrollment_students e where e.id = s and public.tenant_scope(e.tenant_id))) then
    raise exception 'A picked student was not found.' using errcode = '22023';
  end if;
  v_token := rtrim(translate(encode(gen_random_bytes(24), 'base64'), '+/', '-_'), '=');
  v_by := coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline');
  insert into public.compliance_auditor_links(token_hash, name, email, organisation, ends_on, parts, pack_id, students, student_downloads, note, created_by_name)
  values (encode(digest(v_token, 'sha256'), 'hex'), btrim(p->>'name'), lower(btrim(p->>'email')), btrim(p->>'organisation'), v_ends, v_parts,
    case when 'pack' = any(v_parts) then v_pack end, case when 'students' = any(v_parts) then v_students else '{}' end,
    'students' = any(v_parts) and coalesce((p->>'studentDownloads')::boolean, false), nullif(btrim(coalesce(p->>'note', '')), ''), v_by)
  returning id into v_id;
  perform skyline_private.compliance_auditor_log(v_id, 'created', array_to_string(v_parts, ', '));
  v_link := public.support_site_origin() || '/audit/' || v_token;
  -- One email: the link (testing mode holds it in the queue like every other email).
  insert into public.notification_deliveries(recipient_email, event, template_source, subject, body)
  values (lower(btrim(p->>'email')), 'ops_compliance_auditor_link', 'default', left('Read-only access to SLIT''s compliance records', 200),
    format(E'Hello %s,\n\nSLIT has given you read-only access to its compliance records until %s.\n\nOpen: %s\n\nThe first time you open it on a device we email you a 6-digit code to confirm it is you. Nothing can be changed through this link, and every page and file you open is recorded.\n\nThis is an automated message from Skyline.',
      btrim(p->>'name'), to_char(v_ends, 'FMDD Mon YYYY'), v_link))
  returning id into v_mail;
  perform skyline_private.compliance_auditor_log(v_id, 'emailed', 'Link emailed to the auditor');
  return jsonb_build_object('id', v_id, 'link', v_link);
end $$;

create or replace function public.compliance_auditor_stop(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare l public.compliance_auditor_links;
begin
  perform skyline_private.compliance_register_guard();
  select * into l from public.compliance_auditor_links where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if skyline_private.compliance_auditor_state(l) <> 'active' then raise exception 'This access has already ended.' using errcode = '22023'; end if;
  update public.compliance_auditor_links set status = 'stopped', stopped_at = now(), stopped_by = auth.uid(),
    stopped_by_name = coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline'),
    code_hash = null, code_expires_at = null where id = p_id;
  perform skyline_private.compliance_auditor_log(p_id, 'stopped', 'Stopped by staff');
end $$;

create or replace function public.compliance_auditor_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Admins, RTO Managers and the CEO see auditor access.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'email', l.email, 'organisation', l.organisation, 'endsOn', l.ends_on, 'parts', l.parts,
      'packId', l.pack_id, 'students', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'number', e.student_number) order by e.full_name), '[]'::jsonb)
        from public.enrollment_students e where e.id = any(l.students)),
      'studentDownloads', l.student_downloads, 'note', l.note, 'state', skyline_private.compliance_auditor_state(l), 'stoppedAt', l.stopped_at, 'stoppedBy', l.stopped_by_name,
      'createdBy', l.created_by_name, 'createdAt', l.created_at,
      'opens', (select count(*) from public.compliance_auditor_events v where v.link_id = l.id and v.action in ('opened', 'file')),
      'lastOpened', (select max(v.at) from public.compliance_auditor_events v where v.link_id = l.id and v.action in ('opened', 'file'))) order by l.created_at desc)
    from public.compliance_auditor_links l where public.tenant_scope(l.tenant_id)), '[]'::jsonb);
end $$;

-- ------------------------------------------------------------------------------------------------ the auditor's side (service role)
create or replace function skyline_private.compliance_auditor_contact() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('name', coalesce(s.name, 'SLIT'), 'logo', s.logo, 'phone', s.phone, 'email', s.email) from public.cms_settings s limit 1),
    jsonb_build_object('name', 'SLIT'));
$$;
revoke all on function skyline_private.compliance_auditor_contact() from public, anon, authenticated;

-- One entry for the compliance-auditor Edge Function: open | code | verify | view | file. The link and session arrive already hashed.
create or replace function public.compliance_auditor_public(p_action text, p_token_hash text, p_session_hash text default null, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
declare
  l public.compliance_auditor_links; v_state text; v_ok boolean := false; v_code text; v_part text := p->>'part'; v_id text := p->>'id';
  v_contact jsonb := skyline_private.compliance_auditor_contact(); v_meta jsonb; v jsonb; r record;
begin
  select * into l from public.compliance_auditor_links where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('state', 'ended', 'contact', v_contact); end if;
  v_state := skyline_private.compliance_auditor_state(l);
  if v_state <> 'active' then
    if p_action <> 'open' then perform skyline_private.compliance_auditor_log(l.id, 'after_end', 'Tried to open after the access ended'); end if;
    return jsonb_build_object('state', 'ended', 'contact', v_contact);
  end if;
  if p_session_hash is not null then
    update public.compliance_auditor_sessions set last_seen_at = now() where link_id = l.id and session_hash = p_session_hash;
    v_ok := found;
  end if;
  v_meta := jsonb_build_object('state', 'ok', 'name', l.name, 'organisation', l.organisation, 'endsOn', l.ends_on, 'parts', l.parts,
    'studentDownloads', l.student_downloads, 'contact', v_contact);

  if p_action = 'open' then
    if v_ok then return v_meta; end if;
    return jsonb_build_object('state', 'code', 'name', l.name, 'endsOn', l.ends_on, 'contact', v_contact,
      'emailHint', left(l.email, 1) || '***@' || split_part(l.email, '@', 2), 'codeSent', coalesce(l.code_expires_at > now(), false));
  elsif p_action = 'code' then
    -- rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): a 6-digit code by email, valid 10 minutes, a new one at most once a minute, 5 wrong tries end it; no configurable value.
    if l.code_sent_at > now() - interval '60 seconds' then raise exception 'A new code can be sent once a minute.' using errcode = '22023'; end if;
    v_code := lpad(((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
    update public.compliance_auditor_links set code_hash = encode(digest(l.id::text || ':' || v_code, 'sha256'), 'hex'), code_expires_at = now() + interval '10 minutes',
      code_sent_at = now(), code_tries = 0 where id = l.id;
    insert into public.notification_deliveries(recipient_email, event, template_source, subject, body)
    values (l.email, 'ops_compliance_auditor_code', 'default', 'Your SLIT access code',
      format(E'Hello %s,\n\nYour code is %s. It works for 10 minutes.\n\nIf you did not try to open SLIT''s compliance records, you can ignore this email.\n\nThis is an automated message from Skyline.', l.name, v_code));
    perform skyline_private.compliance_auditor_log(l.id, 'code_sent', 'Code emailed');
    return jsonb_build_object('state', 'code', 'codeSent', true);
  elsif p_action = 'verify' then
    if l.code_hash is null or l.code_expires_at < now() then raise exception 'This code has expired. Send a new code.' using errcode = '22023'; end if;
    if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' then raise exception 'Something went wrong. Try again.' using errcode = '22023'; end if;
    if encode(digest(l.id::text || ':' || coalesce(p->>'code', ''), 'sha256'), 'hex') <> l.code_hash then
      update public.compliance_auditor_links set code_tries = code_tries + 1,
        code_hash = case when code_tries + 1 >= 5 then null else code_hash end, code_expires_at = case when code_tries + 1 >= 5 then null else code_expires_at end where id = l.id;
      perform skyline_private.compliance_auditor_log(l.id, 'code_wrong', 'A wrong code was typed');
      return jsonb_build_object('state', 'code', 'error', case when l.code_tries + 1 >= 5 then 'Too many wrong tries. Send a new code.' else 'That code is not right.' end);
    end if;
    update public.compliance_auditor_links set code_hash = null, code_expires_at = null, code_tries = 0 where id = l.id;
    insert into public.compliance_auditor_sessions(link_id, session_hash) values (l.id, p_session_hash);
    perform skyline_private.compliance_auditor_log(l.id, 'verified', 'Code confirmed on a device');
    return v_meta;
  end if;

  if not v_ok then return jsonb_build_object('state', 'code', 'name', l.name, 'endsOn', l.ends_on, 'contact', v_contact,
    'emailHint', left(l.email, 1) || '***@' || split_part(l.email, '@', 2), 'codeSent', false); end if;

  if p_action = 'view' then
    if v_part not in ('overview', 'pack', 'policies', 'registers', 'validation', 'students', 'student') or (v_part not in ('overview', 'student') and not v_part = any(l.parts))
       or (v_part = 'student' and not 'students' = any(l.parts)) then
      raise exception 'This part is not shared with you.' using errcode = '42501';
    end if;
    if v_part = 'overview' then v := v_meta;
    elsif v_part = 'pack' then
      v := (select jsonb_build_object('id', k.id, 'from', k.period_from, 'to', k.period_to, 'state', k.state, 'builtAt', k.built_at, 'approvedOn', k.approved_on, 'approver', k.approver_name,
          'areas', k.areas, 'scoreOk', k.score_ok, 'scoreTotal', k.score_total, 'file', coalesce(k.approved_path, k.file_path) is not null) from public.compliance_packs k where k.id = l.pack_id);
    elsif v_part = 'policies' then
      v := coalesce((select jsonb_agg(jsonb_build_object('id', cp.id, 'title', cp.title, 'area', cp.area, 'version', cv.version_no, 'approvedOn', cv.approved_on, 'approver', cv.approver_name,
          'nextReview', (cv.approved_on + make_interval(months => cp.review_months))::date, 'summary', cv.change_summary, 'file', cv.file_path is not null) order by cp.title)
        from public.compliance_policies cp join public.compliance_policy_versions cv on cv.policy_id = cp.id and cv.state = 'current' where cp.retired_at is null and public.tenant_scope(cp.tenant_id)), '[]'::jsonb);
    elsif v_part = 'registers' then
      v := jsonb_build_object(
        'risks', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'likelihood', g.likelihood, 'consequence', g.consequence, 'affects', g.affects, 'controls', g.controls,
            'owner', g.owner_name, 'raisedOn', g.raised_on, 'reviewDue', g.review_due_on, 'lastReviewed', g.last_reviewed_on, 'status', g.status, 'closedOn', g.closed_on) order by g.raised_on desc)
          from public.governance_items g where g.kind = 'risk' and public.tenant_scope(g.tenant_id)), '[]'::jsonb),
        'improvements', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'title', g.title, 'source', g.source, 'action', g.action, 'owner', g.owner_name, 'raisedOn', g.raised_on,
            'due', g.due_on, 'status', g.status, 'closedOn', g.closed_on, 'result', g.result, 'checkAnswer', g.check_answer, 'checkOn', g.check_answered_on) order by g.raised_on desc)
          from public.governance_items g where g.kind = 'improvement' and public.tenant_scope(g.tenant_id)), '[]'::jsonb),
        'conflicts', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'person', g.person_name, 'nothingToDeclare', g.nothing_to_declare, 'title', g.title, 'action', g.action,
            'raisedOn', g.raised_on, 'status', g.status) order by g.raised_on desc)
          from public.governance_items g where g.kind = 'conflict_of_interest' and public.tenant_scope(g.tenant_id)), '[]'::jsonb),
        -- rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): complaints and appeals show kind, dates and outcome only, never the summary or the student; no configurable value.
        'cases', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'openedOn', c.opened_on, 'dueOn', c.due_on, 'status', c.status, 'decidedOn', c.decided_on,
            'outcome', c.outcome, 'externalReferral', c.external_referral) order by c.opened_on desc)
          from public.compliance_cases c where c.kind in ('complaint', 'appeal') and public.tenant_scope(c.tenant_id)), '[]'::jsonb),
        'thirdParties', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'name', coalesce(a.name, t.name), 'services', t.services, 'monitor', t.monitor_name,
            'agreementFrom', coalesce(a.agreement_commencement_date, t.agreement_from), 'agreementTo', coalesce(a.agreement_expiry_date, t.agreement_to),
            'lastReview', t.last_review_on, 'nextReview', t.next_review_on, 'status', t.status) order by coalesce(a.name, t.name))
          from public.compliance_third_parties t left join public.agencies a on a.id = t.agency_id where public.tenant_scope(t.tenant_id)), '[]'::jsonb));
    elsif v_part = 'validation' then
      v := coalesce((select jsonb_agg(jsonb_build_object('code', vr.code, 'name', vr.name, 'risk', vr.risk, 'last', vr.last, 'due', vr.due, 'plannedOn', vr.planned_on,
          'validations', coalesce((select jsonb_agg(jsonb_build_object('on', a.validated_on, 'reason', a.reason, 'components', a.components, 'sample', a.sample_size,
              'validators', a.validators, 'outcome', a.outcome, 'changes', a.changes) order by a.validated_on desc) from public.assessment_validations a where a.course_id = vr.course_id), '[]'::jsonb)) order by vr.code)
        from skyline_private.compliance_validation_rows() vr), '[]'::jsonb);
    elsif v_part = 'students' then
      -- rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): picked students show name, number and courses only; date of birth, passport, visa, USI and bank details only inside their own files; no configurable value.
      v := coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.full_name, 'number', e.student_number,
          'courses', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'status', ie.status, 'start', coalesce(ie.actual_start_date, ie.course_start_date), 'end', coalesce(ie.actual_completion_date, ie.course_end_date)) order by ie.enrolled_on)
            from public.intake_enrolments ie left join public.cms_courses c on c.id = ie.course_id where ie.student_id = e.id), '[]'::jsonb)) order by e.full_name)
        from public.enrollment_students e where e.id = any(l.students)), '[]'::jsonb);
    else
      if v_id is null or not (v_id::uuid = any(l.students)) then raise exception 'This student is not shared with you.' using errcode = '42501'; end if;
      v := (select jsonb_build_object('id', e.id, 'name', e.full_name, 'number', e.student_number,
          'courses', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'status', ie.status, 'start', coalesce(ie.actual_start_date, ie.course_start_date), 'end', coalesce(ie.actual_completion_date, ie.course_end_date)) order by ie.enrolled_on)
            from public.intake_enrolments ie left join public.cms_courses c on c.id = ie.course_id where ie.student_id = e.id), '[]'::jsonb),
          'files', coalesce((select jsonb_agg(f order by f->>'added' desc) from (
              select jsonb_build_object('source', 'app', 'id', d.id, 'name', d.filename, 'kind', d.category, 'added', d.created_at) f
                from public.enrollment_application_documents d left join public.enrollment_applications a on a.id = d.application_id
                where coalesce(d.student_id, a.student_id) = e.id and d.is_current and d.storage_path is not null
              union all select jsonb_build_object('source', 'ext', 'id', x.id, 'name', coalesce(x.title, x.file_name), 'kind', x.document_type, 'added', x.imported_at)
                from public.student_external_documents x where x.student_id = e.id and x.storage_path is not null
              union all select jsonb_build_object('source', 'enr', 'id', d.id, 'name', coalesce(d.title, d.file_name), 'kind', d.kind, 'added', d.created_at)
                from public.intake_enrolment_documents d join public.intake_enrolments ie on ie.id = d.enrolment_id where ie.student_id = e.id and d.source_path is not null) q), '[]'::jsonb))
        from public.enrollment_students e where e.id = v_id::uuid);
    end if;
    perform skyline_private.compliance_auditor_log(l.id, 'opened',
      case v_part when 'overview' then 'Overview' when 'pack' then 'Self-assurance pack' when 'policies' then 'Policies' when 'registers' then 'Registers'
        when 'validation' then 'Validation plan' when 'students' then 'Student files'
        else 'Student: ' || coalesce((select e.full_name || coalesce(' (' || e.student_number || ')', '') from public.enrollment_students e where e.id = v_id::uuid), '') end);
    return jsonb_build_object('part', v_part, 'data', v);
  elsif p_action = 'file' then
    select null::text as bucket, null::text as path, null::text as name, false as download, null::text as what into r;
    if p->>'kind' = 'pack' and 'pack' = any(l.parts) then
      select 'compliance-packs' as bucket, coalesce(k.approved_path, k.file_path) as path, 'SLIT self-assurance pack.pdf' as name, true as download, 'Self-assurance pack (PDF)' as what into r
        from public.compliance_packs k where k.id = l.pack_id;
    elsif p->>'kind' = 'policy' and 'policies' = any(l.parts) then
      select 'compliance-policies' as bucket, cv.file_path as path, coalesce(cv.file_name, cp.title) as name, true as download, 'Policy: ' || cp.title || ' v' || cv.version_no as what into r
        from public.compliance_policies cp join public.compliance_policy_versions cv on cv.policy_id = cp.id and cv.state = 'current' where cp.id = v_id::uuid and cp.retired_at is null;
    elsif p->>'kind' = 'doc' and 'students' = any(l.parts) then
      if p->>'source' = 'app' then
        select d.bucket_name as bucket, d.storage_path as path, d.filename as name, l.student_downloads as download, 'Student file: ' || d.filename || ' (' || e.full_name || ')' as what into r
          from public.enrollment_application_documents d left join public.enrollment_applications a on a.id = d.application_id
          join public.enrollment_students e on e.id = coalesce(d.student_id, a.student_id) where d.id = v_id::uuid and e.id = any(l.students) and d.is_current;
      elsif p->>'source' = 'ext' then
        select x.bucket_name as bucket, x.storage_path as path, coalesce(x.file_name, x.title) as name, l.student_downloads as download, 'Student file: ' || coalesce(x.title, x.file_name) || ' (' || e.full_name || ')' as what into r
          from public.student_external_documents x join public.enrollment_students e on e.id = x.student_id where x.id = v_id::uuid and x.student_id = any(l.students);
      elsif p->>'source' = 'enr' then
        select d.source_bucket as bucket, d.source_path as path, coalesce(d.file_name, d.title) as name, l.student_downloads as download, 'Student file: ' || coalesce(d.title, d.file_name) || ' (' || e.full_name || ')' as what into r
          from public.intake_enrolment_documents d join public.intake_enrolments ie on ie.id = d.enrolment_id join public.enrollment_students e on e.id = ie.student_id
          where d.id = v_id::uuid and ie.student_id = any(l.students);
      end if;
    end if;
    if r.path is null or r.bucket is null then raise exception 'This file is not shared with you.' using errcode = '42501'; end if;
    perform skyline_private.compliance_auditor_log(l.id, 'file', r.what);
    return jsonb_build_object('bucket', r.bucket, 'path', r.path, 'name', r.name, 'download', r.download);
  end if;
  raise exception 'Unknown action.' using errcode = '22023';
end $$;

revoke all on function public.compliance_auditor_public(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.compliance_auditor_public(text, text, text, jsonb) to service_role;
do $$ declare f text; begin
  foreach f in array array['public.compliance_auditor_create(jsonb)', 'public.compliance_auditor_stop(uuid)', 'public.compliance_auditor_list()'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- The new compliance-auditor function may report its own server errors (added to whatever list is live).
do $do$
declare names text[] := public.edge_function_names();
begin
  names := array(select distinct x from unnest(names || array['compliance-auditor']) x order by x);
  execute format('create or replace function public.edge_function_names() returns text[] language sql immutable as $f$ select %L::text[] $f$', names);
end $do$;
