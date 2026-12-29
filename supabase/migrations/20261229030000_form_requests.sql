-- FORM-REQUESTS (owner 2026-12-29, "Finish all remaining and then release"; specification "Complete Universal Form Builder, Policy Management and
-- Workflow Integration", functionalities 6, 7 and 8, the part that needs no decision from the owner):
--   1. A fill-in form can SEND A REQUEST into an existing SLIT workflow: leave of absence, a student letter, a deferral. The form calls the very
--      function the student screens call (portal_absence_request, student_letter_request, portal_deferral_request), so that workflow's own rules
--      decide, it makes the one record, and the form's answer only points to it. Its status is read from that record, never kept twice.
--      The list of actions is fixed here: no SQL or code is ever typed into the form builder.
--   2. Submissions: a form can be sent more than once (repeatable), has an opening and a closing time, every answer gets a reference number,
--      a draft is saved and resumed, and a retry or double click with the same key is answered once.
--   3. Answers to a form that sends no request get a simple processing status (received, in progress, completed, declined) with a note.
--   4. public.my_requests(): what the signed-in person has sent, with its reference and status.
-- Forms already published keep working as they are: every new choice starts off. AVETMISS: none of this is reported data; the three workflows
-- keep their own checks unchanged (not one line of them is edited here).
-- Down: put public.studio_forms, public.my_forms and public.my_form_submit back from 20261229020000; drop the added columns, public.studio_form_drafts,
-- public.my_requests, public.my_form_draft_save, public.studio_form_actions and the skyline_private.form_action_* / form_response_status functions.
-- rules-register: UNIVERSAL-FORMS (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
alter table public.studio_form_live add column repeatable boolean not null default false, add column opens_at timestamptz, add column closes_at timestamptz,
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form sent more than once has answers that are not changed and are never anonymous; it closes after it opens (fixed rules UNIVERSAL-FORMS); no configurable value.
  add constraint studio_form_live_repeat check (not (repeatable and (allow_changes or anonymous))),
  add constraint studio_form_live_window check (opens_at is null or closes_at is null or closes_at > opens_at);
create sequence public.studio_form_reference_seq;
revoke all on sequence public.studio_form_reference_seq from public, anon, authenticated;
alter table public.studio_form_responses drop constraint studio_form_responses_item_id_user_id_key,
  add column reference text unique,
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): where an answer that sends no request stands (fixed rules UNIVERSAL-FORMS); no configurable value.
  add column status text not null default 'received' check (status in ('received', 'in_progress', 'completed', 'declined')),
  add column outcome text check (outcome is null or char_length(outcome) <= 2000), add column status_at timestamptz, add column assigned_to uuid,
  add column action text, add column record jsonb, add column submit_key uuid unique;
create index studio_form_responses_person on public.studio_form_responses (user_id, submitted_at desc);
create table public.studio_form_drafts (
  item_id uuid not null references public.studio_items(id),
  user_id uuid not null references auth.users(id),
  version_id uuid not null references public.studio_versions(id),
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the size of one saved draft; no configurable value.
  answers jsonb not null default '{}' check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 400000),
  files jsonb not null default '{}' check (jsonb_typeof(files) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (item_id, user_id)
);
comment on table public.studio_form_drafts is 'FORM-REQUESTS: a fill-in form a person has started and not sent yet';
create index studio_form_drafts_user on public.studio_form_drafts (user_id);
create index studio_form_drafts_version on public.studio_form_drafts (version_id);
alter table public.studio_form_drafts enable row level security;
revoke all on public.studio_form_drafts from public, anon, authenticated;
select public.admin_view_attach('public.studio_form_drafts');

/* ------------------------------------------------------------------ the requests a form can send (a fixed list) */
create or replace function public.studio_form_actions() returns jsonb language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the existing workflows a fill-in form can send a request into, and the questions each needs (fixed rules UNIVERSAL-FORMS); the choices come from each workflow's own lists.
  select jsonb_build_array(
    jsonb_build_object('key', 'leave_request', 'label', 'Leave of absence request', 'department', 'Student services', 'detail', 'Makes the leave request that is approved under Timetable › Leave. The same days cannot be asked for twice.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_leave_from', 'label', 'First day of leave', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_leave_to', 'label', 'Last day of leave', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_leave_reason', 'label', 'Reason', 'type', 'choice', 'required', true, 'choices', to_jsonb(public.student_absence_reasons())),
        jsonb_build_object('key', 'x_leave_note', 'label', 'Anything to add', 'type', 'long_text', 'required', false))),
    jsonb_build_object('key', 'letter_request', 'label', 'Letter request', 'department', 'Student services', 'detail', 'Makes the letter request handled under Letter requests. One open request for each kind of letter.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_letter_type', 'label', 'Which letter', 'type', 'choice', 'required', true,
          'choices', (select jsonb_agg(skyline_private.student_letter_label(t) order by n) from unnest(array['enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'transcript', 'leave', 'other']) with ordinality x(t, n))),
        jsonb_build_object('key', 'x_letter_details', 'label', 'What the letter should say, or the dates', 'type', 'long_text', 'required', false))),
    jsonb_build_object('key', 'deferral_request', 'label', 'Deferral request', 'department', 'Student services', 'detail', 'Makes the deferral request that is approved on the Qualification. The student must have one Qualification.',
      'questions', jsonb_build_array(
        jsonb_build_object('key', 'x_defer_from', 'label', 'Deferral starts on', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_defer_resume', 'label', 'Return to study on', 'type', 'date', 'required', true),
        jsonb_build_object('key', 'x_defer_reason', 'label', 'Reason', 'type', 'choice', 'required', true,
          -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
          'choices', (select coalesce(jsonb_agg(r.label order by r.sort), '[]'::jsonb) from public.qualification_status_reasons r where r.status = 'deferred' and r.is_active)),
        jsonb_build_object('key', 'x_defer_note', 'label', 'Anything to add', 'type', 'long_text', 'required', false)))) $$;
revoke all on function public.studio_form_actions() from public, anon;
grant execute on function public.studio_form_actions() to authenticated;
/* What stops a form from sending its request ('' = nothing): each question the workflow needs is there, of the right kind, with choices the workflow knows. */
create or replace function skyline_private.form_action_problem(p_action text, p_added jsonb) returns text language plpgsql stable security definer set search_path = '' as $$
declare a jsonb; n jsonb; q jsonb;
begin
  select x into a from jsonb_array_elements(public.studio_form_actions()) x where x ->> 'key' = p_action;
  if a is null then return 'This form sends a request SLIT does not have.'; end if;
  for n in select value from jsonb_array_elements(a -> 'questions') loop
    select x into q from jsonb_array_elements(coalesce(p_added, '[]'::jsonb)) x where x ->> 'key' = n ->> 'key';
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if q is null then if (n ->> 'required')::boolean then return format('The %s needs the question "%s". Add it again from Questions.', lower(a ->> 'label'), n ->> 'label'); end if; continue; end if;
    if q ->> 'type' <> n ->> 'type' then return format('"%s" must stay a %s question: the %s needs it.', q ->> 'label', replace(n ->> 'type', '_', ' '), lower(a ->> 'label')); end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if (n ->> 'required')::boolean and not coalesce((q ->> 'required')::boolean, false) then return format('"%s" must be required: the %s needs it.', q ->> 'label', lower(a ->> 'label')); end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if q ? 'showIf' and (n ->> 'required')::boolean then return format('"%s" cannot depend on another answer: the %s always needs it.', q ->> 'label', lower(a ->> 'label')); end if;
    if n ->> 'type' = 'choice' and exists (select 1 from jsonb_array_elements_text(coalesce(q -> 'choices', '[]'::jsonb)) c where not (n -> 'choices') ? c) then
      return format('"%s" offers a choice the %s does not know. Its choices are: %s.', q ->> 'label', lower(a ->> 'label'), (select string_agg(c, ', ') from jsonb_array_elements_text(n -> 'choices') c)); end if;
  end loop;
  return '';
end $$;
/* Sends the request, as the signed-in person, through the workflow's own function. Its rules decide; its error is the person's answer. */
create or replace function skyline_private.form_action_run(p_action text, a jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_enr uuid; v_n integer; v_type text;
begin
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a request sent from a form goes through the existing workflow's own function and makes its one record there (fixed rules UNIVERSAL-FORMS); no configurable value.
  if p_action = 'leave_request' then
    r := public.portal_absence_request((a ->> 'x_leave_from')::date, (a ->> 'x_leave_to')::date, a ->> 'x_leave_reason', a ->> 'x_leave_note');
    return jsonb_build_object('kind', 'leave', 'id', r ->> 'id');
  elsif p_action = 'letter_request' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select t into v_type from unnest(array['enrolment', 'attendance', 'completion', 'holiday', 'bank_address', 'transcript', 'leave', 'other']) t where skyline_private.student_letter_label(t) = a ->> 'x_letter_type';
    r := public.student_letter_request(v_type, a ->> 'x_letter_details');
    return jsonb_build_object('kind', 'letter', 'id', r ->> 'id');
  elsif p_action = 'deferral_request' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select count(*), (array_agg(e.id))[1] into v_n, v_enr from public.intake_enrolments e where e.student_id = public.portal_student_id() and e.archived_at is null;
    if v_n = 0 then raise exception 'You need a Qualification with SLIT to ask for a deferral.' using errcode = '23514'; end if;
    if v_n > 1 then raise exception 'You have more than one Qualification: ask for the deferral on My Qualification, where you choose which one.' using errcode = '23514'; end if;
    r := public.portal_deferral_request(v_enr, (a ->> 'x_defer_from')::date, (a ->> 'x_defer_resume')::date, a ->> 'x_defer_reason', a ->> 'x_defer_note');
    return jsonb_build_object('kind', 'deferral', 'id', r ->> 'id');
  end if;
  raise exception 'This form sends a request SLIT does not have.' using errcode = '23514';
end $$;
/* Where an answer stands, in plain words: from the workflow's own record when the form sent a request, else the answer's own status. */
create or replace function skyline_private.form_response_status(r public.studio_form_responses) returns jsonb language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the status of a request is the status of its record in the workflow that handles it, in the words that workflow uses; display only.
  select coalesce(
    case r.record ->> 'kind'
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      when 'leave' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'pending' then 'Waiting for approval' when 'approved' then 'Approved' when 'rejected' then 'Not approved' else 'Cancelled' end, 'outcome', x.decision_note)
        from public.student_absence_requests x where x.id::text = r.record ->> 'id')
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      when 'letter' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'requested' then 'Waiting for approval' when 'approved' then 'Being prepared' when 'ready' then 'Ready' when 'refused' then 'Refused' else 'Cancelled' end,
        'outcome', coalesce(x.refused_reason, x.cancelled_reason)) from public.student_letter_requests x where x.id::text = r.record ->> 'id')
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      when 'deferral' then (select jsonb_build_object('status', x.status, 'label', case x.status when 'pending' then 'Waiting for approval' when 'approved' then 'Approved' else 'Not approved' end, 'outcome', x.decision_note)
        from public.qualification_deferral_requests x where x.id::text = r.record ->> 'id') end,
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    jsonb_build_object('status', r.status, 'label', case r.status when 'received' then 'Received' when 'in_progress' then 'In progress' when 'completed' then 'Completed' else 'Declined' end, 'outcome', r.outcome)) $$;
revoke all on function skyline_private.form_action_problem(text, jsonb), skyline_private.form_action_run(text, jsonb), skyline_private.form_response_status(public.studio_form_responses) from public, anon, authenticated;

/* ------------------------------------------------------------------ Admins */
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create or replace function public.studio_forms(p_action text, p_args jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); it public.studio_items; v public.studio_versions; l public.studio_form_live; a text[]; v_item uuid := nullif(p_args ->> 'item', '')::uuid; v_num text;
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  v_changes boolean := coalesce((p_args ->> 'allow_changes')::boolean, false); v_anon boolean := coalesce((p_args ->> 'anonymous')::boolean, false); v_repeat boolean := coalesce((p_args ->> 'repeatable')::boolean, false);
  v_opens timestamptz := nullif(p_args ->> 'opens_at', '')::timestamptz; v_closes timestamptz := nullif(p_args ->> 'closes_at', '')::timestamptz; v_n integer; v_told integer; v_act text; v_why text; rs public.studio_form_responses;
begin
  if me is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  select * into it from public.studio_items where id = v_item and public.tenant_scope(tenant_id);
  if it.id is null then raise exception 'This form was not found.' using errcode = 'P0002'; end if;
  select * into l from public.studio_form_live where item_id = it.id;

  if p_action = 'publish' then
    -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): only a published version of a form made in Studio reaches people, in the workspaces an Admin picks (fixed rules UNIVERSAL-FORMS); no configurable value.
    if it.kind <> 'form_template' or it.status <> 'active' then raise exception 'Pick an active form.' using errcode = '23514'; end if;
    select * into v from public.studio_versions where id = public.studio_current_version(it.id);
    if v.id is null then raise exception 'Publish the form first: people only get a published version.' using errcode = '23514'; end if;
    if v.content ->> 'form_kind' is distinct from 'custom_form' then raise exception 'This form belongs to a workflow: connect it under Connections.' using errcode = '23514'; end if;
    if jsonb_array_length(coalesce(v.content #> '{form,added}', '[]'::jsonb)) = 0 then raise exception 'Add at least one question first.' using errcode = '23514'; end if;
    select coalesce(array_agg(distinct x order by x), '{}') into a from jsonb_array_elements_text(case when jsonb_typeof(p_args -> 'audiences') = 'array' then p_args -> 'audiences' else '[]'::jsonb end) x;
    if cardinality(a) = 0 or not a <@ array['student', 'staff', 'agent'] then raise exception 'Pick who fills it in: students, staff or agents.' using errcode = '22023'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): anonymous answers: never with a file or a signature, never changed afterwards, and not switched once answers are in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if v_anon and v_changes then raise exception 'An anonymous answer cannot be changed afterwards: pick one of the two.' using errcode = '23514'; end if;
    if v_anon and exists (select 1 from jsonb_array_elements(v.content #> '{form,added}') q where q ->> 'type' in ('file', 'signature')) then
      raise exception 'A form that asks for a file or a signature cannot be anonymous.' using errcode = '23514'; end if;
    if l.item_id is not null and l.anonymous is distinct from v_anon and exists (select 1 from public.studio_form_responses r where r.item_id = it.id) then
      raise exception 'Answers are already in: whether they are anonymous cannot change now.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form sent more than once: its answers are not changed afterwards and are not anonymous (fixed rules UNIVERSAL-FORMS); no configurable value.
    if v_repeat and (v_changes or v_anon) then raise exception 'A form that can be sent more than once keeps each answer as sent, with who sent it.' using errcode = '23514'; end if;
    if v_opens is not null and v_closes is not null and v_closes <= v_opens then raise exception 'The form closes after it opens.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form that sends a request is for students, names who sent it, and keeps the answer as sent (fixed rules UNIVERSAL-FORMS); no configurable value.
    v_act := nullif(v.content ->> 'action', '');
    if v_act is not null then
      v_why := skyline_private.form_action_problem(v_act, v.content #> '{form,added}');
      if v_why <> '' then raise exception '%', v_why using errcode = '23514'; end if;
      if a <> array['student'] then raise exception 'This form sends a student request: publish it to students only.' using errcode = '23514'; end if;
      if v_anon or v_changes then raise exception 'A form that sends a request names who sent it and keeps the answer as sent.' using errcode = '23514'; end if;
    end if;
    if l.item_id is not null and l.open and l.version_id = v.id and l.audiences = a and l.allow_changes = v_changes and l.anonymous = v_anon and l.repeatable = v_repeat
       and l.opens_at is not distinct from v_opens and l.closes_at is not distinct from v_closes then return jsonb_build_object('same', true, 'version', v.id); end if;
    insert into public.studio_form_live (item_id, tenant_id, version_id, audiences, open, published_by, published_at, closed_at, allow_changes, anonymous, repeatable, opens_at, closes_at)
    values (it.id, it.tenant_id, v.id, a, true, me, now(), null, v_changes, v_anon, v_repeat, v_opens, v_closes)
    on conflict (item_id) do update set version_id = excluded.version_id, audiences = excluded.audiences, open = true, published_by = me, published_at = now(), closed_at = null,
      allow_changes = excluded.allow_changes, anonymous = excluded.anonymous, repeatable = excluded.repeatable, opens_at = excluded.opens_at, closes_at = excluded.closes_at;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, v.id, 'apply', 'Published to ' || array_to_string(a, ', '),
      jsonb_build_object('fill_in', true, 'audiences', a, 'allow_changes', v_changes, 'anonymous', v_anon, 'repeatable', v_repeat, 'opens_at', v_opens, 'closes_at', v_closes, 'sends', v_act));
    return jsonb_build_object('version', v.id, 'audiences', a);

  elsif p_action = 'close' then
    if l.item_id is null or not l.open then return jsonb_build_object('same', true); end if;
    update public.studio_form_live set open = false, closed_at = now() where item_id = it.id;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, l.version_id, 'apply', 'Closed: no more answers are taken', jsonb_build_object('fill_in', true, 'closed', true));
    return jsonb_build_object('closed', true);

  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  elsif p_action = 'remind' then
    if l.item_id is null or not l.open then raise exception 'The form is not in a workspace.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a reminder at most once a day, as a notice in the portal and a line in the workspace, never an email or SMS (fixed rules UNIVERSAL-FORMS); no configurable value.
    if l.reminded_at > now() - interval '24 hours' then raise exception 'A reminder was sent less than a day ago.' using errcode = '23514'; end if;
    select count(*) into v_n from skyline_private.form_people(l.audiences) p where not exists (select 1 from public.studio_form_answered d where d.item_id = it.id and d.user_id = p.user_id);
    if v_n = 0 then raise exception 'Everyone has answered.' using errcode = '23514'; end if;
    update public.studio_form_live set reminded_at = now(), reminded_by = me where item_id = it.id;
    select coalesce(nullif(sv.content ->> 'title', ''), it.name) into v_num from public.studio_versions sv where sv.id = l.version_id;
    with told as (insert into public.portal_notifications (recipient, reference, event, title, message, tenant_id)
      select p.user_id, left(v_num, 100), 'form_reminder', 'A form is waiting for you', 'Please fill in "' || v_num || '". It is at the top of your workspace.', l.tenant_id
        from skyline_private.form_people(l.audiences) p where p.audience in ('student', 'agent') and not exists (select 1 from public.studio_form_answered d where d.item_id = it.id and d.user_id = p.user_id)
      returning 1) select count(*) into v_told from told;
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, l.version_id, 'apply', 'Reminder to ' || v_n || ' who have not answered', jsonb_build_object('fill_in', true, 'reminded', v_n, 'notices', v_told));
    return jsonb_build_object('reminded', v_n, 'notices', v_told);

  elsif p_action = 'process' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): an answer that sent a request is processed in the workflow that holds its record, never here (fixed rules UNIVERSAL-FORMS); no configurable value.
    select * into rs from public.studio_form_responses where id = nullif(p_args ->> 'response', '')::uuid and item_id = it.id for update;
    if rs.id is null then raise exception 'This answer was not found.' using errcode = 'P0002'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if rs.action is not null then raise exception 'This request is handled by its own workflow: its status comes from there.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if coalesce(p_args ->> 'status', '') not in ('received', 'in_progress', 'completed', 'declined') then raise exception 'Choose where it stands.' using errcode = '22023'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if p_args ->> 'status' = 'declined' and char_length(btrim(coalesce(p_args ->> 'outcome', ''))) < 3 then raise exception 'Say why it is declined: the person sees it.' using errcode = '23514'; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    update public.studio_form_responses set status = p_args ->> 'status', outcome = nullif(left(btrim(coalesce(p_args ->> 'outcome', '')), 2000), ''), status_at = now(), assigned_to = me where id = rs.id;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    insert into public.studio_events (tenant_id, item_id, version_id, action, note, detail) values (it.tenant_id, it.id, rs.version_id, 'apply', 'Answer ' || coalesce(rs.reference, '') || ': ' || replace(p_args ->> 'status', '_', ' '),
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      jsonb_build_object('fill_in', true, 'response', rs.id, 'status', p_args ->> 'status'));
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    return jsonb_build_object('status', p_args ->> 'status');

  elsif p_action = 'responses' then
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select format('%s.%s.%s.%s', major, minor, patch, revision) into v_num from public.studio_versions where id = l.version_id;
    return jsonb_build_object(
      'live', case when l.item_id is null then null else jsonb_build_object('version', l.version_id, 'number', v_num, 'audiences', l.audiences, 'open', l.open, 'published_at', l.published_at, 'closed_at', l.closed_at,
        'allow_changes', l.allow_changes, 'anonymous', l.anonymous, 'reminded_at', l.reminded_at, 'repeatable', l.repeatable, 'opens_at', l.opens_at, 'closes_at', l.closes_at,
        'sends', (select sv.content ->> 'action' from public.studio_versions sv where sv.id = l.version_id)) end,
      'total', (select count(*) from public.studio_form_responses r where r.item_id = it.id),
      'by_audience', coalesce((select jsonb_object_agg(x.audience, x.n) from (select r.audience, count(*) n from public.studio_form_responses r where r.item_id = it.id group by 1) x), '{}'::jsonb),
      -- who it reaches now and has not answered, per workspace
      'waiting', case when l.item_id is null or not l.open then '{}'::jsonb else coalesce((select jsonb_object_agg(x.audience, x.n) from (select p.audience, count(*) n from skyline_private.form_people(l.audiences) p
        where not exists (select 1 from public.studio_form_answered d where d.item_id = it.id and d.user_id = p.user_id) group by 1) x), '{}'::jsonb) end,
      -- every question any answered version asked, newest wording first, with how often each answer was given
      'questions', coalesce((select jsonb_agg(jsonb_build_object('key', q.key, 'label', q.label, 'type', q.type, 'answered', q.answered, 'counts', q.counts) order by q.first_seen, q.pos) from (
          select k.key, k.label, k.type, k.first_seen, k.pos,
            (select count(*) from public.studio_form_responses r where r.item_id = it.id and btrim(coalesce(r.answers ->> k.key, '')) <> '') answered,
            case when k.type in ('yes_no', 'choice') then coalesce((select jsonb_object_agg(c.answer, c.n) from (select r.answers ->> k.key answer, count(*) n from public.studio_form_responses r
              where r.item_id = it.id and btrim(coalesce(r.answers ->> k.key, '')) <> '' group by 1) c), '{}'::jsonb) end counts
          from (select distinct on (f.value ->> 'key') f.value ->> 'key' key, f.value ->> 'label' label, f.value ->> 'type' type, min(sv.created_at) over (partition by f.value ->> 'key') first_seen, f.ordinality pos
                  from public.studio_versions sv, jsonb_array_elements(coalesce(sv.content #> '{form,added}', '[]'::jsonb)) with ordinality f
                 where sv.item_id = it.id and (sv.id = l.version_id or sv.id in (select r.version_id from public.studio_form_responses r where r.item_id = it.id))
                 order by f.value ->> 'key', sv.created_at desc) k) q), '[]'::jsonb),
      -- rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): the newest answers listed on the screen (the counts are of all); display only.
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'person', r.person, 'audience', r.audience, 'submitted_at', r.submitted_at, 'answers', r.answers, 'files', r.files, 'changes', r.changes, 'updated_at', r.updated_at,
          'reference', r.reference, 'action', r.action, 'state', skyline_private.form_response_status(r),
          -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
          'number', (select format('%s.%s.%s.%s', sv.major, sv.minor, sv.patch, sv.revision) from public.studio_versions sv where sv.id = r.version_id)) order by r.submitted_at desc)
        -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        from (select * from public.studio_form_responses x where x.item_id = it.id order by x.submitted_at desc limit 500) r), '[]'::jsonb));
  end if;
  raise exception 'Unknown action' using errcode = '22023';
end $$;

/* ------------------------------------------------------------------ the person */
/* Whether the form takes answers at this moment. */
create or replace function skyline_private.form_open_now(l public.studio_form_live) returns boolean language sql stable set search_path = '' as $$
  select l.open and (l.opens_at is null or l.opens_at <= now()) and (l.closes_at is null or l.closes_at > now()) $$;
revoke all on function skyline_private.form_open_now(public.studio_form_live) from public, anon, authenticated;
create or replace function public.my_forms() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('item', l.item_id, 'title', coalesce(nullif(v.content ->> 'title', ''), i.name), 'description', i.description,
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'number', format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision), 'version', l.version_id, 'questions', v.content #> '{form,added}',
      'sent_at', d.answered_at, 'allow_changes', l.allow_changes, 'anonymous', l.anonymous, 'reminded', l.reminded_at is not null and d.user_id is null,
      'repeatable', l.repeatable, 'closes_at', l.closes_at, 'sends', (select x ->> 'label' from jsonb_array_elements(public.studio_form_actions()) x where x ->> 'key' = v.content ->> 'action'),
      -- a draft they started; one started on an earlier version is given back with a flag, so they check it against the questions as they are now
      'draft', (select jsonb_build_object('answers', f.answers, 'files', f.files, 'saved_at', f.updated_at, 'earlier_version', f.version_id <> l.version_id) from public.studio_form_drafts f where f.item_id = l.item_id and f.user_id = auth.uid()),
      -- their own answer, to change it where that is allowed
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'answers', case when l.allow_changes then (select r.answers from public.studio_form_responses r where r.item_id = l.item_id and r.user_id = auth.uid() order by r.submitted_at desc limit 1) end,
      -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
      'files', case when l.allow_changes then (select r.files from public.studio_form_responses r where r.item_id = l.item_id and r.user_id = auth.uid() order by r.submitted_at desc limit 1) end) order by l.published_at desc), '[]'::jsonb)
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    from public.studio_form_live l join public.studio_items i on i.id = l.item_id and i.status = 'active' join public.studio_versions v on v.id = l.version_id
    left join public.studio_form_answered d on d.item_id = l.item_id and d.user_id = auth.uid()
   where auth.uid() is not null and skyline_private.form_open_now(l) and l.audiences && skyline_private.form_audiences() and l.tenant_id is not distinct from i.tenant_id $$;
/* What the signed-in person has sent: reference, when, and where it stands (an anonymous answer is not theirs to list). */
create or replace function public.my_requests() returns jsonb language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a person sees only what they sent themselves, the newest 100 (fixed rules UNIVERSAL-FORMS); no configurable value.
  select coalesce(jsonb_agg(jsonb_build_object('reference', r.reference, 'item', r.item_id, 'title', coalesce(nullif(v.content ->> 'title', ''), i.name), 'submitted_at', r.submitted_at,
      'sends', (select x ->> 'label' from jsonb_array_elements(public.studio_form_actions()) x where x ->> 'key' = r.action), 'state', skyline_private.form_response_status(r)) order by r.submitted_at desc), '[]'::jsonb)
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    from (select * from public.studio_form_responses x where x.user_id = auth.uid() order by x.submitted_at desc limit 100) r
    join public.studio_items i on i.id = r.item_id join public.studio_versions v on v.id = r.version_id
   where auth.uid() is not null $$;
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create or replace function public.my_form_draft_save(p_item uuid, p_version uuid, p_answers jsonb, p_files jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); l public.studio_form_live;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into l from public.studio_form_live where item_id = p_item;
  if l.item_id is null or not skyline_private.form_open_now(l) or not (l.audiences && skyline_private.form_audiences()) then raise exception 'This form is not open for you.' using errcode = '42501'; end if;
  if p_version is distinct from l.version_id then raise exception 'This form has changed since you opened it. Open it again to see the questions as they are now.' using errcode = '40001', hint = 'form_changed'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or jsonb_typeof(coalesce(p_files, '{}'::jsonb)) is distinct from 'object' then raise exception 'Check your answers.' using errcode = '22023'; end if;
  -- a draft keeps only answers to the questions of the form, as typed; they are checked when the form is sent
  insert into public.studio_form_drafts (item_id, user_id, version_id, answers, files, updated_at)
  values (p_item, me, l.version_id, (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p_answers) e where jsonb_typeof(e.value) = 'string'
      and exists (select 1 from public.studio_versions sv, jsonb_array_elements(sv.content #> '{form,added}') q where sv.id = l.version_id and q ->> 'key' = e.key)), coalesce(p_files, '{}'::jsonb), now())
  on conflict (item_id, user_id) do update set version_id = excluded.version_id, answers = excluded.answers, files = excluded.files, updated_at = now();
  return jsonb_build_object('saved', true);
end $$;
drop function public.my_form_submit(uuid, jsonb, jsonb, uuid);
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
create or replace function public.my_form_submit(p_item uuid, p_answers jsonb, p_files jsonb default '{}'::jsonb, p_version uuid default null, p_key uuid default null) returns jsonb language plpgsql security definer set search_path = '' as $$
-- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
declare me uuid := auth.uid(); l public.studio_form_live; v public.studio_versions; mine text[] := skyline_private.form_audiences(); q jsonb; v_kept jsonb := '{}'; v_files jsonb := '{}'; v_why text; v_val jsonb; v_name text; v_path text;
  v_done boolean; v_aud text; v_ref text; v_act text; v_rec jsonb;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into l from public.studio_form_live where item_id = p_item for share;
  -- rule-policy: security universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form is answered only by the people it was published to, while it is open, once each (fixed rules UNIVERSAL-FORMS); no configurable value.
  if l.item_id is null or not skyline_private.form_open_now(l) or not (l.audiences && mine) or not exists (select 1 from public.studio_items i where i.id = l.item_id and i.status = 'active') then
    raise exception 'This form is not open for you.' using errcode = '42501'; end if;
  -- one at a time per person and form: two sends at once cannot both count
  perform pg_advisory_xact_lock(hashtextextended('studio_form:' || p_item::text || ':' || me::text, 0));
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): the same send arriving twice (a retry, a double click) is answered once (fixed rules UNIVERSAL-FORMS); no configurable value.
  if p_key is not null then
    select r.reference into v_ref from public.studio_form_responses r where r.submit_key = p_key and r.item_id = p_item;
    if found then return jsonb_build_object('sent', true, 'again', true, 'reference', v_ref); end if;
  end if;
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): an answer belongs to the exact version the person opened (fixed rules UNIVERSAL-FORMS); no configurable value.
  if p_version is distinct from l.version_id then raise exception 'This form has changed since you opened it. Open it again to see the questions as they are now.' using errcode = '40001', hint = 'form_changed'; end if;
  v_done := exists (select 1 from public.studio_form_answered d where d.item_id = p_item and d.user_id = me);
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): an answer is changed only where the Admin allowed it, and a form is sent again only where the Admin allowed that (fixed rules UNIVERSAL-FORMS); no configurable value.
  if v_done and not l.allow_changes and not l.repeatable then raise exception 'You have already sent this form.' using errcode = '23505'; end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or jsonb_typeof(coalesce(p_files, '{}'::jsonb)) is distinct from 'object' then raise exception 'Check your answers.' using errcode = '22023'; end if;
  select * into v from public.studio_versions where id = l.version_id;
  -- every question of the version they were given: one that does not apply is left out, the others are checked by the form's own rules
  for q in select value from jsonb_array_elements(coalesce(v.content #> '{form,added}', '[]'::jsonb)) loop
    if q ? 'showIf' and not public.portal_condition_met(q -> 'showIf', p_answers) then continue; end if;
    v_val := p_answers -> (q ->> 'key');
    if v_val is not null and jsonb_typeof(v_val) <> 'string' then raise exception 'Check your answers.' using errcode = '22023'; end if;
    v_why := skyline_private.form_answer_problem(q, v_val, null, null);
    if v_why <> '' then raise exception '%.', v_why using errcode = '23514'; end if;
    if btrim(coalesce(v_val #>> '{}', '')) = '' then continue; end if;
    if q ->> 'type' = 'file' then
      -- the file itself: in this person's own folder for this question, and really there
      v_path := p_files ->> (q ->> 'key');
      if v_path is null or v_path not like p_item::text || '/' || me::text || '/' || (q ->> 'key') || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'form-uploads' and o.name = v_path) then
        raise exception 'Upload the file for "%".', q ->> 'label' using errcode = '23514'; end if;
      v_files := v_files || jsonb_build_object(q ->> 'key', v_path);
    end if;
    v_kept := v_kept || jsonb_build_object(q ->> 'key', btrim(v_val #>> '{}'));
  end loop;
  -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  v_aud := (select x from unnest(l.audiences) x where x = any (mine) order by x limit 1);
  if l.anonymous then
    insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers, submit_key) values (l.tenant_id, l.item_id, l.version_id, null, v_aud, '', v_kept, p_key);
  elsif v_done and l.allow_changes then
    update public.studio_form_responses r set history = r.history || jsonb_build_object('answers', r.answers, 'files', r.files, 'version', r.version_id, 'until', now()),
      answers = v_kept, files = v_files, version_id = l.version_id, updated_at = now(), changes = r.changes + 1 where r.item_id = p_item and r.user_id = me returning r.reference into v_ref;
    delete from public.studio_form_drafts f where f.item_id = p_item and f.user_id = me;
    return jsonb_build_object('sent', true, 'changed', true, 'reference', v_ref);
  else
    -- the request first: if the workflow refuses it, nothing is kept and its reason is the answer
    v_act := nullif(v.content ->> 'action', '');
    if v_act is not null then v_rec := skyline_private.form_action_run(v_act, v_kept); end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    select coalesce(nullif(btrim(p.full_name), ''), nullif(p.email, '')) into v_name from public.portal_profiles p where p.auth_user_id = me limit 1;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    if v_name is null then select nullif(btrim(concat_ws(' ', s.first_name, s.last_name)), '') into v_name from hr.staff_profiles s where s.auth_user_id = me limit 1; end if;
    if v_name is null then select u.email into v_name from auth.users u where u.id = me; end if;
    -- rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): every named answer gets its own reference, F, the year and a running number (fixed rules UNIVERSAL-FORMS); display only.
    v_ref := 'F' || to_char(now() at time zone 'Australia/Melbourne', 'YY') || '-' || lpad(nextval('public.studio_form_reference_seq')::text, 6, '0');
    insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers, files, reference, action, record, submit_key)
    values (l.tenant_id, l.item_id, l.version_id, me, v_aud, left(coalesce(v_name, ''), 200), v_kept, v_files, v_ref, v_act, v_rec, p_key);
  end if;
  insert into public.studio_form_answered (item_id, user_id) values (p_item, me) on conflict do nothing;
  delete from public.studio_form_drafts f where f.item_id = p_item and f.user_id = me;
  return jsonb_build_object('sent', true, 'reference', v_ref);
end $$;
/* For the Forms table in Studio: where each fill-in form is published and how many answers it has (Admins). */
create or replace function public.studio_forms_live() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can use Document Studio.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_object_agg(l.item_id, jsonb_build_object('audiences', l.audiences, 'open', skyline_private.form_open_now(l), 'repeatable', l.repeatable, 'anonymous', l.anonymous, 'version', l.version_id,
      'sends', (select x ->> 'label' from public.studio_versions sv, jsonb_array_elements(public.studio_form_actions()) x where sv.id = l.version_id and x ->> 'key' = sv.content ->> 'action'),
      'answers', (select count(*) from public.studio_form_responses r where r.item_id = l.item_id))), '{}'::jsonb)
    from public.studio_form_live l join public.studio_items i on i.id = l.item_id and public.tenant_scope(i.tenant_id));
end $$;
revoke all on function public.studio_forms_live() from public, anon;
grant execute on function public.studio_forms_live() to authenticated;
revoke all on function public.my_forms(), public.my_requests(), public.my_form_draft_save(uuid, uuid, jsonb, jsonb), public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid) from public, anon;
grant execute on function public.my_forms(), public.my_requests(), public.my_form_draft_save(uuid, uuid, jsonb, jsonb), public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid) to authenticated;
revoke all on function public.studio_forms(text, jsonb) from public, anon;
grant execute on function public.studio_forms(text, jsonb) to authenticated;
notify pgrst, 'reload schema';
