-- FORM-POLICIES-READ (owner 2026-12-29, "Finish all"; specification "Complete Universal Form Builder, Policy Management and Workflow Integration",
-- section 7 and test scenario 10): the person filling in a form reads the policies it links, and the answer records that.
--   1. public.my_forms gives each open form's linked policies: the exact published version, word for word, with the policy's own details filled in
--      (its name and version, its dates from the version record, the organisation's details, its next review from the Compliance register).
--   2. A form that links policies is sent only with the tick that they were read; the answer keeps each policy's name and version, and when.
--   3. One function works out a policy's next review; the Compliance register's screen reads it there too (it was worked out inline).
-- A form without policies asks for no tick. No existing answer, form, policy or register row changes. AVETMISS: none of this is reported data.
-- Down: put public.my_forms, public.my_form_submit, public.studio_forms, public.compliance_policy_studio and skyline_private.application_form_policies
-- back from the migrations before; drop skyline_private.version_policies, policy_token_value, policy_next_review and the two columns.
-- rules-register: FORM-POLICIES-READ (fixedRules.ts)
set local lock_timeout = '5s';
set local statement_timeout = '120s';

create function pg_temp.swap(p_fn regprocedure, p_old text, p_new text, p_tag text) returns void language plpgsql as $s$
declare v text := replace(pg_get_functiondef(p_fn), chr(13), ''); n text;
begin
  if position(p_tag in v) > 0 then return; end if;
  n := replace(v, p_old, p_new);
  if n = v then raise exception 'FORM-POLICIES-READ anchor not found in %: %', p_fn, p_tag; end if;
  execute n;
end $s$;

/* When a policy's next review falls: the register's review cycle, counted from the approved wording (the file's approval day, or the day Studio's
   version came into use). One place for it: the register's own screen reads it here too. Null when the policy is not in the register. */
create or replace function skyline_private.policy_next_review(p_item uuid) returns date language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical policy-link 2026-12-29 owner (POLICY-LINK): the next review counts the register's review cycle from the approved wording (fixed rules POLICY-LINK); the cycle itself is the register's own setting.
  select case when c.studio_authority = 'file' or public.studio_current_version(c.studio_item_id) is null
      then (select (cv.approved_on + make_interval(months => c.review_months))::date from public.compliance_policy_versions cv where cv.policy_id = c.id and cv.state = 'current' limit 1)
      else (select ((coalesce(v.effective_from, v.created_at) at time zone 'Australia/Melbourne')::date + make_interval(months => c.review_months))::date from public.studio_versions v where v.id = public.studio_current_version(c.studio_item_id)) end
    from public.compliance_policies c where c.studio_item_id = p_item $$;
do $s$
-- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
declare v text := replace(pg_get_functiondef('public.compliance_policy_studio(text, jsonb)'::regprocedure), chr(13), ''); n text;
begin
  -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
  if position('policy_next_review' in v) = 0 then
    -- from "'next_review', case when ..." to its closing "end))": the worked-out date is now read from the one function
    -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
    n := regexp_replace(v, $q$'next_review', case when c\.studio_authority = 'file'.*?end\)\)$q$, $q$'next_review', skyline_private.policy_next_review(c.studio_item_id)))$q$);
    -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
    if n = v or position('make_interval' in n) > 0 then raise exception 'FORM-POLICIES-READ anchor not found: compliance_policy_studio'; end if;
    execute n;
  end if;
end $s$;
/* What one {{detail}} of a policy version says when the policy is shown inside a form: its name and version, its dates from the version record, the
   organisation's details, and its next review from the Compliance register. Null: nothing can fill it. The same sources Studio uses to print a policy. */
create or replace function skyline_private.policy_token_value(p_version uuid, p_key text) returns text language sql stable security definer set search_path = '' as $$
  -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the details a policy prints inside a form, and where each comes from (fixed rules FORM-POLICIES-READ); no configurable value.
  select nullif(btrim(case
    when n.k in ('document_version', 'policy_version', 'version_number') then format('%s.%s.%s.%s', v.major, v.minor, v.patch, v.revision)
    -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
    when n.k ~ '^(policy|document)_?(title|name)$' then i.name
    when n.k = 'effective_date' then to_char(v.effective_from at time zone 'Australia/Melbourne', 'FMDD Mon YYYY')
    -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
    when n.k in ('approval_date', 'approved_on', 'last_review_date') then to_char(coalesce(v.reviewed_at, v.effective_from) at time zone 'Australia/Melbourne', 'FMDD Mon YYYY')
    -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
    when n.k = 'next_review_date' then to_char(skyline_private.policy_next_review(i.id), 'FMDD Mon YYYY')
    when n.k ~ '^(college|rto)_name$' then public.studio_organisation_values() ->> 'organisation.name'
    -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
    else (select o.value from jsonb_each_text(public.studio_organisation_values()) o where o.key = p_key or regexp_replace(lower(o.key), '[^a-z0-9]+', '_', 'g') = n.k order by (o.key = p_key) desc limit 1) end), '')  -- an empty detail fills nothing
    from public.studio_versions v join public.studio_items i on i.id = v.item_id, lateral (select regexp_replace(lower(p_key), '[^a-z0-9]+', '_', 'g') k) n where v.id = p_version $$;
/* The policies of any Studio version, word for word (the application form's function, now taking the version and filling every detail it can). */
create or replace function skyline_private.version_policies(p_version uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p record; k text; v_html text; v_out jsonb := '[]';
begin
  for p in select x.version, x.name, x.number, v.content ->> 'html' as html
      from (select distinct e ->> 'version' as version, e ->> 'name' as name, e ->> 'number' as number from jsonb_array_elements(public.studio_graph(p_version)) e
             -- rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio (fixed rules STUDIO-FORMS); no configurable value.
             where e ->> 'kind' = 'policy' and e ->> 'role' !~ 'relies on') x join public.studio_versions v on v.id = x.version::uuid order by x.name loop
    v_html := p.html;
    for k in select public.studio_tokens(p.html) loop
      -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
      v_html := regexp_replace(v_html, '\{\{\s*' || replace(k, '.', '\.') || '\s*(\|[^{}]*)?\}\}', replace(coalesce(skyline_private.policy_token_value(p.version::uuid, k), ''), '\', '\\'), 'gi');
    end loop;
    v_out := v_out || jsonb_build_object('name', p.name, 'number', p.number, 'html', v_html);
  end loop;
  return v_out;
end $$;
create or replace function skyline_private.application_form_policies(p_application uuid) returns jsonb language sql stable security definer set search_path = '' as
  $$ select skyline_private.version_policies(skyline_private.application_studio_version(p_application)) $$;
revoke all on function skyline_private.policy_next_review(uuid), skyline_private.policy_token_value(uuid, text), skyline_private.version_policies(uuid) from public, anon, authenticated;
-- rule-policy: technical form-policies-read 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
alter table public.studio_form_responses add column policies jsonb not null default '[]' check (jsonb_typeof(policies) = 'array'), add column policies_read_at timestamptz;

select pg_temp.swap('public.my_forms()'::regprocedure, $q$'repeatable', l.repeatable,$q$, $q$'policies', skyline_private.version_policies(l.version_id), 'repeatable', l.repeatable,$q$, 'version_policies');
do $s$
declare v text := replace(pg_get_functiondef('public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid)'::regprocedure), chr(13), ''); n text;
begin
  -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
  n := replace(v, 'p_key uuid DEFAULT NULL::uuid)', 'p_key uuid DEFAULT NULL::uuid, p_read boolean DEFAULT false)');
  n := replace(n, $q$v_ref text; v_act text; v_rec jsonb;$q$, $q$v_ref text; v_act text; v_rec jsonb; v_pol jsonb;$q$);
  -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
  n := replace(n, $q$  v_aud := (select x from unnest(l.audiences) x where x = any (mine) order by x limit 1);$q$,
    $q$  -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): a form with policies is sent only with the tick that they were read; the answer keeps which versions (fixed rules FORM-POLICIES-READ); no configurable value.
  select coalesce(jsonb_agg(jsonb_build_object('name', x ->> 'name', 'number', x ->> 'number')), '[]'::jsonb) into v_pol from jsonb_array_elements(skyline_private.version_policies(l.version_id)) x;
  if jsonb_array_length(v_pol) > 0 and not coalesce(p_read, false) then raise exception 'Tick that you have read the policies of this form.' using errcode = '23514'; end if;
  -- rule-policy: technical universal-forms 2026-12-29 owner (FORM-POLICIES-READ): the policies of a form are read before it is sent (fixed rules FORM-POLICIES-READ); no configurable value.
  v_aud := (select x from unnest(l.audiences) x where x = any (mine) order by x limit 1);$q$);
  n := replace(n, $q$answers = v_kept, files = v_files, version_id = l.version_id, updated_at = now(), changes = r.changes + 1 where$q$,
    $q$answers = v_kept, files = v_files, version_id = l.version_id, updated_at = now(), changes = r.changes + 1, policies = v_pol, policies_read_at = case when jsonb_array_length(v_pol) > 0 then now() end where$q$);
  n := replace(n, $q$insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers, submit_key) values (l.tenant_id, l.item_id, l.version_id, null, v_aud, '', v_kept, p_key);$q$,
    $q$insert into public.studio_form_responses (tenant_id, item_id, version_id, user_id, audience, person, answers, submit_key, policies, policies_read_at) values (l.tenant_id, l.item_id, l.version_id, null, v_aud, '', v_kept, p_key, v_pol, case when jsonb_array_length(v_pol) > 0 then now() end);$q$);
  n := replace(n, $q$person, answers, files, reference, action, record, submit_key)
    values (l.tenant_id, l.item_id, l.version_id, me, v_aud, left(coalesce(v_name, ''), 200), v_kept, v_files, v_ref, v_act, v_rec, p_key);$q$,
    $q$person, answers, files, reference, action, record, submit_key, policies, policies_read_at)
    values (l.tenant_id, l.item_id, l.version_id, me, v_aud, left(coalesce(v_name, ''), 200), v_kept, v_files, v_ref, v_act, v_rec, p_key, v_pol, case when jsonb_array_length(v_pol) > 0 then now() end);$q$);
  if (length(n) - length(replace(n, 'v_pol', ''))) / 5 < 9 or position('p_read boolean' in n) = 0 then raise exception 'FORM-POLICIES-READ anchor not found: my_form_submit'; end if;
  drop function public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid);
  execute n;
end $s$;
revoke all on function public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid, boolean) from public, anon;
grant execute on function public.my_form_submit(uuid, jsonb, jsonb, uuid, uuid, boolean) to authenticated;
select pg_temp.swap('public.studio_forms(text, jsonb)'::regprocedure, $q$'reference', r.reference, 'action', r.action,$q$, $q$'reference', r.reference, 'policies', r.policies, 'action', r.action,$q$, $q$'policies', r.policies$q$);
drop function pg_temp.swap(regprocedure, text, text, text);
notify pgrst, 'reload schema';
