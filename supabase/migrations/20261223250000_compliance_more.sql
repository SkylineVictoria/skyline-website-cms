-- COMPLIANCE-MODULE section 8 (owner 2026-12-23): Compliance › More (?tab=more): five simple registers (list + drawers).
--   Training and assessment strategies: one per course and version (cohort, delivery mode, duration, resources, trainers, assessment,
--     industry input linked to engagement records); the CEO approves it with a signature; an approved strategy is kept as it is (a change is
--     a new version).
--   Industry engagement: date, organisation and person, how, what they said, what SLIT changed, the courses it applies to, a file.
--   Marketing review: date, what was checked (website page, ad, agent material, social post), found OK or to fix, the day the fix was done.
--   Workforce plan: per course and year: students expected, trainers needed, trainers available, the gap (needed minus available), action.
--   Governance meetings: date, attendees, decisions, minutes file, and actions (owner, due) that join the compliance calendar until done.
-- Admins and RTO Managers keep the registers, the CEO reads (and approves strategies), nobody else; Switch view is read-only. Every change
-- is in the register history (compliance_register_events, register 'more'); nothing is deleted. Files go to the private bucket
-- compliance-more (<record id>/<file>), PDF / Word / image, 20 MB, read by Compliance readers, added by Admins / RTO Managers; never
-- replaced or deleted (a new file replaces the link). No email, no cron. AVETMISS impact: none (no NAT table or column).
-- rules-register: COMPLIANCE-MODULE

-- ------------------------------------------------------------------------------------------------ tables
create table if not exists public.compliance_more_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): the five registers under More; no configurable value.
  kind text not null check (kind in ('tas', 'engagement', 'marketing', 'workforce', 'meeting')),
  on_date date,
  plan_year int check (plan_year is null or plan_year between 2020 and 2100),
  course_id text references public.cms_courses(id) on delete restrict,
  course_version text check (course_version is null or char_length(btrim(course_version)) between 1 and 40),
  course_ids text[] not null default '{}',
  -- strategy
  cohort text check (cohort is null or char_length(cohort) <= 2000),
  -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): delivery modes of a strategy; no configurable value.
  delivery_mode text check (delivery_mode is null or delivery_mode in ('classroom', 'online', 'blended', 'workplace')),
  duration text check (duration is null or char_length(duration) <= 500),
  resources text check (resources is null or char_length(resources) <= 4000),
  trainers text check (trainers is null or char_length(trainers) <= 2000),
  assessment text check (assessment is null or char_length(assessment) <= 4000),
  engagement_ids uuid[] not null default '{}',
  state text check (state is null or state in ('draft', 'approved')),
  approved_by uuid, approver_name text, approved_at timestamptz, approved_on date, signature_png text,
  -- engagement
  organisation text check (organisation is null or char_length(organisation) <= 200),
  person text check (person is null or char_length(person) <= 200),
  -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): ways an engagement happened; no configurable value.
  how text check (how is null or how in ('meeting', 'visit', 'phone', 'email', 'survey', 'event', 'other')),
  what_said text check (what_said is null or char_length(what_said) <= 4000),
  what_changed text check (what_changed is null or char_length(what_changed) <= 4000),
  -- marketing
  -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): what a marketing review checks; no configurable value.
  item_kind text check (item_kind is null or item_kind in ('website', 'ad', 'agent', 'social')),
  item text check (item is null or char_length(item) <= 500),
  result text check (result is null or result in ('ok', 'fix')),
  fix_note text check (fix_note is null or char_length(fix_note) <= 2000),
  fixed_on date,
  -- workforce
  students_expected int check (students_expected is null or students_expected between 0 and 100000),
  trainers_needed int check (trainers_needed is null or trainers_needed between 0 and 1000),
  trainers_available int check (trainers_available is null or trainers_available between 0 and 1000),
  gap int generated always as (greatest(coalesce(trainers_needed, 0) - coalesce(trainers_available, 0), 0)) stored,
  action text check (action is null or char_length(action) <= 2000),
  -- meeting
  attendees text check (attendees is null or char_length(attendees) <= 2000),
  decisions text check (decisions is null or char_length(decisions) <= 6000),
  -- any
  file_path text, file_name text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz,
  -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): what each register needs before it is saved; no configurable value.
  constraint compliance_more_tas check (kind <> 'tas' or (course_id is not null and course_version is not null and delivery_mode is not null and state is not null)),
  constraint compliance_more_engagement check (kind <> 'engagement' or (on_date is not null and organisation is not null and how is not null and what_said is not null)),
  constraint compliance_more_marketing check (kind <> 'marketing' or (on_date is not null and item_kind is not null and item is not null and result is not null
    and (result = 'ok' or fix_note is not null) and (fixed_on is null or (result = 'fix' and fixed_on >= on_date)))),
  constraint compliance_more_workforce check (kind <> 'workforce' or (plan_year is not null and course_id is not null and students_expected is not null
    and trainers_needed is not null and trainers_available is not null)),
  constraint compliance_more_meeting check (kind <> 'meeting' or (on_date is not null and attendees is not null)),
  constraint compliance_more_approved check ((state = 'approved') = (approved_on is not null))
);
-- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): one strategy per course and version; one workforce plan per course and year; no configurable value.
create unique index if not exists compliance_more_tas_one on public.compliance_more_records(course_id, lower(btrim(course_version))) where kind = 'tas';
create unique index if not exists compliance_more_workforce_one on public.compliance_more_records(course_id, plan_year) where kind = 'workforce';
create index if not exists compliance_more_kind on public.compliance_more_records(kind, on_date desc);
comment on table public.compliance_more_records is 'COMPLIANCE-MODULE section 8: strategies, industry engagement, marketing reviews, workforce plans and governance meetings. Never deleted.';

create table if not exists public.compliance_meeting_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  meeting_id uuid not null references public.compliance_more_records(id),
  action text not null check (char_length(btrim(action)) between 3 and 1000),
  owner_name text not null check (char_length(btrim(owner_name)) between 2 and 120),
  due_on date not null,
  done_on date, done_by_name text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index if not exists compliance_meeting_actions_meeting on public.compliance_meeting_actions(meeting_id);
comment on table public.compliance_meeting_actions is 'COMPLIANCE-MODULE section 8: actions from governance meetings; open ones show in the compliance calendar. Never deleted.';

alter table public.compliance_more_records enable row level security;
alter table public.compliance_meeting_actions enable row level security;
revoke all on table public.compliance_more_records, public.compliance_meeting_actions from public, anon, authenticated;
grant select on table public.compliance_more_records, public.compliance_meeting_actions to authenticated;
drop policy if exists compliance_more_records_read on public.compliance_more_records;
create policy compliance_more_records_read on public.compliance_more_records for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));
drop policy if exists compliance_meeting_actions_read on public.compliance_meeting_actions;
create policy compliance_meeting_actions_read on public.compliance_meeting_actions for select to authenticated using (public.compliance_can_read() and public.tenant_scope(tenant_id));

drop trigger if exists compliance_more_records_keep on public.compliance_more_records;
create trigger compliance_more_records_keep before delete on public.compliance_more_records for each row execute function skyline_private.compliance_register_keep();
drop trigger if exists compliance_meeting_actions_keep on public.compliance_meeting_actions;
create trigger compliance_meeting_actions_keep before delete on public.compliance_meeting_actions for each row execute function skyline_private.compliance_register_keep();
select public.admin_view_attach('public.compliance_more_records');
select public.admin_view_attach('public.compliance_meeting_actions');

-- ------------------------------------------------------------------------------------------------ history
alter table public.compliance_register_events drop constraint if exists compliance_register_events_register_check;
alter table public.compliance_register_events add constraint compliance_register_events_register_check
  check (register in ('governance', 'case', 'wellbeing', 'third_party', 'validation', 'more'));

create or replace function skyline_private.compliance_more_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_action text; v_fields text[]; o jsonb; n jsonb := to_jsonb(new); v_rec uuid;
begin
  if tg_table_name = 'compliance_meeting_actions' then
    v_rec := new.meeting_id;
    v_action := case when tg_op = 'INSERT' then 'Action added' when new.done_on is not null and old.done_on is null then 'Action done' else 'Action changed' end;
    v_fields := array[left(new.action, 50)];
  else
    v_rec := new.id;
    if tg_op = 'INSERT' then v_action := 'Added';
    else
      o := to_jsonb(old);
      select array_agg(k order by k) into v_fields from jsonb_object_keys(n) k
       where k not in ('updated_at', 'updated_by', 'signature_png', 'approved_by', 'approved_at', 'approver_name', 'gap') and o->k is distinct from n->k;
      if v_fields is null then return new; end if;
      v_action := case when new.state = 'approved' and old.state is distinct from 'approved' then 'Approved'
        when new.fixed_on is not null and old.fixed_on is null then 'Fix done'
        when new.file_path is distinct from old.file_path then 'File added' else 'Changed' end;
    end if;
  end if;
  insert into public.compliance_register_events(tenant_id, register, record_id, action, fields, by_user, by_name)
  values (new.tenant_id, 'more', v_rec, v_action, v_fields, auth.uid(),
    coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline'));
  return new;
end $$;
revoke all on function skyline_private.compliance_more_log() from public, anon, authenticated;
drop trigger if exists compliance_more_records_history on public.compliance_more_records;
create trigger compliance_more_records_history after insert or update on public.compliance_more_records for each row execute function skyline_private.compliance_more_log();
drop trigger if exists compliance_meeting_actions_history on public.compliance_meeting_actions;
create trigger compliance_meeting_actions_history after insert or update on public.compliance_meeting_actions for each row execute function skyline_private.compliance_more_log();

-- ------------------------------------------------------------------------------------------------ saving
create or replace function public.compliance_more_save(p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_kind text := p->>'kind'; v_id uuid := nullif(p->>'id', '')::uuid; cur public.compliance_more_records; v_new uuid;
  v_today date := (now() at time zone 'Australia/Melbourne')::date;
  v_courses text[]; v_eng uuid[]; nr public.compliance_more_records;
begin
  perform skyline_private.compliance_register_guard();
  if v_id is not null then
    select * into cur from public.compliance_more_records where id = v_id and public.tenant_scope(tenant_id) for update;
    if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
    v_kind := cur.kind;
    -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): an approved strategy is kept as it is; a change is a new version; no configurable value.
    if cur.kind = 'tas' and cur.state = 'approved' then raise exception 'An approved strategy is kept as it is. Add a new version to change it.' using errcode = '22023'; end if;
  end if;
  if v_kind is null or v_kind not in ('tas', 'engagement', 'marketing', 'workforce', 'meeting') then raise exception 'Unknown register.' using errcode = '22023'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_courses from jsonb_array_elements_text(coalesce(p->'courseIds', '[]'::jsonb)) x;
  select coalesce(array_agg(distinct x::uuid), '{}') into v_eng from jsonb_array_elements_text(coalesce(p->'engagementIds', '[]'::jsonb)) x;
  if coalesce(nullif(p->>'courseId', ''), '') <> '' and not exists (select 1 from public.cms_courses c where c.id = p->>'courseId') then raise exception 'Choose the course.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_courses) c where not exists (select 1 from public.cms_courses x where x.id = c)) then raise exception 'A course was not found.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_eng) e where not exists (select 1 from public.compliance_more_records r where r.id = e and r.kind = 'engagement' and public.tenant_scope(r.tenant_id))) then
    raise exception 'A linked engagement record was not found.' using errcode = '22023';
  end if;

  if v_kind = 'tas' then
    if coalesce(p->>'courseId', '') = '' then raise exception 'Choose the course.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p->>'version', ''))) = 0 then raise exception 'Write the course version.' using errcode = '22023'; end if;
    if coalesce(p->>'deliveryMode', '') not in ('classroom', 'online', 'blended', 'workplace') then raise exception 'Choose the delivery mode.' using errcode = '22023'; end if;
    if exists (select 1 from public.compliance_more_records r where r.kind = 'tas' and r.course_id = p->>'courseId' and lower(btrim(r.course_version)) = lower(btrim(p->>'version'))
               and r.id is distinct from v_id and public.tenant_scope(r.tenant_id)) then
      raise exception 'This course version already has a strategy.' using errcode = '22023';
    end if;
  elsif v_kind = 'engagement' then
    if (p->>'onDate') is null or (p->>'onDate')::date > v_today then raise exception 'Choose the date (not in the future).' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p->>'organisation', ''))) < 2 then raise exception 'Write the organisation.' using errcode = '22023'; end if;
    if coalesce(p->>'how', '') not in ('meeting', 'visit', 'phone', 'email', 'survey', 'event', 'other') then raise exception 'Choose how it happened.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p->>'whatSaid', ''))) < 3 then raise exception 'Write what they said.' using errcode = '22023'; end if;
  elsif v_kind = 'marketing' then
    if (p->>'onDate') is null or (p->>'onDate')::date > v_today then raise exception 'Choose the date (not in the future).' using errcode = '22023'; end if;
    if coalesce(p->>'itemKind', '') not in ('website', 'ad', 'agent', 'social') then raise exception 'Choose what was checked.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p->>'item', ''))) < 3 then raise exception 'Write which page, ad, material or post.' using errcode = '22023'; end if;
    if coalesce(p->>'result', '') not in ('ok', 'fix') then raise exception 'Choose OK or To fix.' using errcode = '22023'; end if;
    -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): a marketing item to fix says what to fix; its fix day is on or after the review and not in the future; no configurable value.
    if p->>'result' = 'fix' and char_length(btrim(coalesce(p->>'fixNote', ''))) < 3 then raise exception 'Write what needs fixing.' using errcode = '22023'; end if;
    if nullif(p->>'fixedOn', '') is not null and (p->>'result' <> 'fix' or (p->>'fixedOn')::date < (p->>'onDate')::date or (p->>'fixedOn')::date > v_today) then
      raise exception 'The fix day is on or after the review day and not in the future.' using errcode = '22023';
    end if;
  elsif v_kind = 'workforce' then
    if coalesce(p->>'courseId', '') = '' then raise exception 'Choose the course.' using errcode = '22023'; end if;
    if (p->>'year') is null or (p->>'year')::int not between extract(year from v_today)::int and extract(year from v_today)::int + 5 then
      raise exception 'Choose a year from this year to five years ahead.' using errcode = '22023';
    end if;
    if (p->>'studentsExpected') is null or (p->>'trainersNeeded') is null or (p->>'trainersAvailable') is null then raise exception 'Fill in students expected, trainers needed and trainers available.' using errcode = '22023'; end if;
    -- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): a workforce gap needs an action; no configurable value.
    if (p->>'trainersNeeded')::int > (p->>'trainersAvailable')::int and char_length(btrim(coalesce(p->>'action', ''))) < 3 then raise exception 'Write the action for the gap.' using errcode = '22023'; end if;
    if exists (select 1 from public.compliance_more_records r where r.kind = 'workforce' and r.course_id = p->>'courseId' and r.plan_year = (p->>'year')::int
               and r.id is distinct from v_id and public.tenant_scope(r.tenant_id)) then
      raise exception 'This course already has a plan for that year.' using errcode = '22023';
    end if;
  else
    if (p->>'onDate') is null then raise exception 'Choose the meeting date.' using errcode = '22023'; end if;
    if char_length(btrim(coalesce(p->>'attendees', ''))) < 2 then raise exception 'Write who attended.' using errcode = '22023'; end if;
  end if;

  nr.kind := v_kind; nr.state := case when v_kind = 'tas' then 'draft' end;
  nr.on_date := case when v_kind in ('engagement', 'marketing', 'meeting') then (p->>'onDate')::date end;
  nr.plan_year := case when v_kind = 'workforce' then (p->>'year')::int end;
  nr.course_id := case when v_kind in ('tas', 'workforce') then p->>'courseId' end;
  nr.course_version := case when v_kind = 'tas' then btrim(p->>'version') end;
  nr.course_ids := case when v_kind = 'engagement' then v_courses else '{}' end;
  nr.cohort := case when v_kind = 'tas' then nullif(btrim(coalesce(p->>'cohort', '')), '') end;
  nr.delivery_mode := case when v_kind = 'tas' then p->>'deliveryMode' end;
  nr.duration := case when v_kind = 'tas' then nullif(btrim(coalesce(p->>'duration', '')), '') end;
  nr.resources := case when v_kind = 'tas' then nullif(btrim(coalesce(p->>'resources', '')), '') end;
  nr.trainers := case when v_kind = 'tas' then nullif(btrim(coalesce(p->>'trainers', '')), '') end;
  nr.assessment := case when v_kind = 'tas' then nullif(btrim(coalesce(p->>'assessment', '')), '') end;
  nr.engagement_ids := case when v_kind = 'tas' then v_eng else '{}' end;
  nr.organisation := case when v_kind = 'engagement' then btrim(p->>'organisation') end;
  nr.person := case when v_kind = 'engagement' then nullif(btrim(coalesce(p->>'person', '')), '') end;
  nr.how := case when v_kind = 'engagement' then p->>'how' end;
  nr.what_said := case when v_kind = 'engagement' then btrim(p->>'whatSaid') end;
  nr.what_changed := case when v_kind = 'engagement' then nullif(btrim(coalesce(p->>'whatChanged', '')), '') end;
  nr.item_kind := case when v_kind = 'marketing' then p->>'itemKind' end;
  nr.item := case when v_kind = 'marketing' then btrim(p->>'item') end;
  nr.result := case when v_kind = 'marketing' then p->>'result' end;
  nr.fix_note := case when v_kind = 'marketing' and p->>'result' = 'fix' then btrim(p->>'fixNote') end;
  nr.fixed_on := case when v_kind = 'marketing' and p->>'result' = 'fix' then nullif(p->>'fixedOn', '')::date end;
  nr.students_expected := case when v_kind = 'workforce' then (p->>'studentsExpected')::int end;
  nr.trainers_needed := case when v_kind = 'workforce' then (p->>'trainersNeeded')::int end;
  nr.trainers_available := case when v_kind = 'workforce' then (p->>'trainersAvailable')::int end;
  nr.action := case when v_kind = 'workforce' then nullif(btrim(coalesce(p->>'action', '')), '') end;
  nr.attendees := case when v_kind = 'meeting' then btrim(p->>'attendees') end;
  nr.decisions := case when v_kind = 'meeting' then nullif(btrim(coalesce(p->>'decisions', '')), '') end;
  if v_id is null then
    insert into public.compliance_more_records(kind, state, on_date, plan_year, course_id, course_version, course_ids, cohort, delivery_mode, duration, resources, trainers, assessment, engagement_ids, organisation, person, how, what_said, what_changed, item_kind, item, result, fix_note, fixed_on, students_expected, trainers_needed, trainers_available, action, attendees, decisions)
    values (nr.kind, nr.state, nr.on_date, nr.plan_year, nr.course_id, nr.course_version, nr.course_ids, nr.cohort, nr.delivery_mode, nr.duration, nr.resources, nr.trainers, nr.assessment, nr.engagement_ids, nr.organisation, nr.person, nr.how, nr.what_said, nr.what_changed, nr.item_kind, nr.item, nr.result, nr.fix_note, nr.fixed_on, nr.students_expected, nr.trainers_needed, nr.trainers_available, nr.action, nr.attendees, nr.decisions) returning id into v_new;
  else
    update public.compliance_more_records set on_date = nr.on_date, plan_year = nr.plan_year, course_id = nr.course_id, course_version = nr.course_version, course_ids = nr.course_ids, cohort = nr.cohort, delivery_mode = nr.delivery_mode, duration = nr.duration, resources = nr.resources, trainers = nr.trainers, assessment = nr.assessment, engagement_ids = nr.engagement_ids, organisation = nr.organisation, person = nr.person, how = nr.how, what_said = nr.what_said, what_changed = nr.what_changed, item_kind = nr.item_kind, item = nr.item, result = nr.result, fix_note = nr.fix_note, fixed_on = nr.fixed_on, students_expected = nr.students_expected, trainers_needed = nr.trainers_needed, trainers_available = nr.trainers_available, action = nr.action, attendees = nr.attendees, decisions = nr.decisions, updated_by = auth.uid(), updated_at = now() where id = v_id;
    v_new := v_id;
  end if;
  return v_new;
end $$;

-- A file: uploaded to compliance-more/<id>/..., then attached here (a new file replaces the link; files are kept).
create or replace function public.compliance_more_file(p_id uuid, p_path text, p_name text) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare r public.compliance_more_records;
begin
  perform skyline_private.compliance_register_guard();
  select * into r from public.compliance_more_records where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if r.kind = 'tas' and r.state = 'approved' then raise exception 'An approved strategy is kept as it is. Add a new version to change it.' using errcode = '22023'; end if;
  if p_path not like p_id::text || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'compliance-more' and o.name = p_path) then
    raise exception 'Upload the file first.' using errcode = '22023';
  end if;
  update public.compliance_more_records set file_path = p_path, file_name = left(p_name, 200), updated_by = auth.uid(), updated_at = now() where id = p_id;
end $$;

-- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): only the CEO approves a strategy, with a signature, and not in Switch view; no configurable value.
create or replace function public.compliance_tas_approve(p_id uuid, p_signature text default null) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare r public.compliance_more_records; v_png text;
begin
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  if not public.compliance_is_ceo() then raise exception 'Only the CEO approves a training and assessment strategy.' using errcode = '42501'; end if;
  select * into r from public.compliance_more_records where id = p_id and kind = 'tas' and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if r.state = 'approved' then raise exception 'This strategy is already approved.' using errcode = '22023'; end if;
  if r.cohort is null or r.duration is null or r.resources is null or r.trainers is null or r.assessment is null then
    raise exception 'Fill in the cohort, duration, resources, trainers and assessment before approval.' using errcode = '22023';
  end if;
  v_png := coalesce(nullif(p_signature, ''), (select signature_png from public.asm_saved_signatures where user_id = auth.uid()));
  if v_png is null then raise exception 'Sign to approve: draw your signature or save one in My signature.' using errcode = '22023'; end if;
  update public.compliance_more_records set state = 'approved', approved_by = auth.uid(), approved_at = now(), approved_on = (now() at time zone 'Australia/Melbourne')::date,
    approver_name = coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'CEO'),
    signature_png = v_png, updated_by = auth.uid(), updated_at = now() where id = p_id;
end $$;

create or replace function public.compliance_meeting_action_add(p_meeting uuid, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v uuid;
begin
  perform skyline_private.compliance_register_guard();
  if not exists (select 1 from public.compliance_more_records where id = p_meeting and kind = 'meeting' and public.tenant_scope(tenant_id)) then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if char_length(btrim(coalesce(p->>'action', ''))) < 3 then raise exception 'Write the action.' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p->>'owner', ''))) < 2 then raise exception 'Write who owns the action.' using errcode = '22023'; end if;
  if (p->>'dueOn') is null then raise exception 'Choose the due date.' using errcode = '22023'; end if;
  insert into public.compliance_meeting_actions(tenant_id, meeting_id, action, owner_name, due_on)
  select m.tenant_id, m.id, btrim(p->>'action'), btrim(p->>'owner'), (p->>'dueOn')::date from public.compliance_more_records m where m.id = p_meeting
  returning id into v;
  return v;
end $$;

create or replace function public.compliance_meeting_action_done(p_id uuid, p_on date) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare a public.compliance_meeting_actions;
begin
  perform skyline_private.compliance_register_guard();
  select * into a from public.compliance_meeting_actions where id = p_id and public.tenant_scope(tenant_id) for update;
  if not found then raise exception 'Not found.' using errcode = 'P0002'; end if;
  if a.done_on is not null then raise exception 'This action is already done.' using errcode = '22023'; end if;
  if p_on is null or p_on > (now() at time zone 'Australia/Melbourne')::date then raise exception 'The done day cannot be in the future.' using errcode = '22023'; end if;
  update public.compliance_meeting_actions set done_on = p_on,
    done_by_name = coalesce((select coalesce(nullif(btrim(u.name), ''), u.email) from public.cms_users u where u.auth_user_id = auth.uid() limit 1), 'Skyline') where id = p_id;
end $$;

-- How many people deliver a course now (a hint for "trainers available" in the workforce plan).
create or replace function public.compliance_more_course_trainers(p_course text) returns int
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.compliance_can_read() then raise exception 'Only Compliance staff can see this.' using errcode = '42501'; end if;
  return (select count(distinct d.staff_id)::int from skyline_private.compliance_course_deliverers(p_course) d where d.staff_id is not null);
end $$;

do $$ declare f text; begin
  foreach f in array array['public.compliance_more_save(jsonb)', 'public.compliance_more_file(uuid, text, text)', 'public.compliance_tas_approve(uuid, text)',
    'public.compliance_meeting_action_add(uuid, jsonb)', 'public.compliance_meeting_action_done(uuid, date)', 'public.compliance_more_course_trainers(text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------ calendar: open meeting actions
-- rule-policy: technical compliance-more 2026-12-23 owner (COMPLIANCE-MODULE): an open governance meeting action shows in the compliance calendar on its due date until it is done; no configurable value.
create or replace function skyline_private.compliance_calendar_extra(p_today date)
returns table(key text, on_date date, title text, source text, area text, owner_user uuid, owner_name text, done boolean, link text, detail text)
language sql stable security definer set search_path = public, pg_temp as $$
  select 'meeting-action:' || a.id, a.due_on, 'Meeting action: ' || left(a.action, 80), 'meeting_action', 'qa4', null::uuid, a.owner_name, a.done_on is not null,
    '/admin/compliance?tab=more&more=meetings&open=meeting:' || a.meeting_id, 'From the meeting of ' || to_char(m.on_date, 'FMDD Mon YYYY')
  from public.compliance_meeting_actions a join public.compliance_more_records m on m.id = a.meeting_id
  where public.tenant_scope(a.tenant_id);
$$;
revoke all on function skyline_private.compliance_calendar_extra(date) from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------ files
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-more', 'compliance-more', false, 20971520, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 20971520, allowed_mime_types = array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg'];
drop policy if exists compliance_more_file_read on storage.objects;
create policy compliance_more_file_read on storage.objects for select to authenticated using (bucket_id = 'compliance-more' and public.compliance_can_read());
drop policy if exists compliance_more_file_insert on storage.objects;
create policy compliance_more_file_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'compliance-more' and public.compliance_can_edit() and public.admin_view_current() is null
  and exists (select 1 from public.compliance_more_records r where r.id::text = split_part(objects.name, '/', 1) and public.tenant_scope(r.tenant_id)
              and not (r.kind = 'tas' and r.state = 'approved')));
