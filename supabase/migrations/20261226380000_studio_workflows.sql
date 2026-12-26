-- STUDIO-WORKFLOWS (owner 2026-12-26: "Existing automation integration"): a Document Studio document can be connected to the workflows
-- that already make student documents: the Letter of Offer and the student letters (enrolment, completion, attendance, holiday, leave,
-- bank / address, transcript, scholarship, other), besides the Application for Enrolment. Connecting does not add a second engine:
-- the approved Studio version is written into that workflow's own default template (a new version of it, through the same save as
-- Documents & Signatures), and the workflow keeps generating, freezing, sending and signing exactly as before. Earlier versions of the
-- workflow's template stay on file and documents already made keep theirs.
-- Additive. Down: restore public.studio_docs from 20261226250000; drop function public.studio_workflow_tokens;
-- restore the studio_connections workflow check.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

alter table public.studio_connections drop constraint if exists studio_connections_workflow_check;
-- rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): the workflows a Studio document can be connected to; no configurable value.
alter table public.studio_connections add constraint studio_connections_workflow_check check (workflow in ('application_form', 'student_offer_letter',
  'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter', 'leave_letter', 'bank_address_letter', 'transcript_letter', 'scholarship_letter', 'other_letter'));

-- The catalogue also gets the fields the student letters use (letter, completion, scholarship), so a letter brought into Studio keeps
-- every field mapped to the record.
-- rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): the catalogue reuses the student letter fields; no configurable value.
insert into public.studio_data_sources (key, grp, label, type, description, sample)
select v.key, case split_part(v.key, '.', 1) when 'completion' then 'Completion' when 'scholarship' then 'Scholarship' when 'institute' then 'Organisation' else 'Letter' end, v.label,
       case v.format when 'money' then 'currency' when 'date' then 'date' when 'list' then 'list' else 'text' end,
       left(coalesce(nullif(v.description, ''), v.label), 300), left(coalesce(v.sample, ''), 300)
  from public.letter_variables v
 where v.key ~ '^(letter|completion|scholarship|institute|charges)\.[a-z][a-z0-9_]*$'
on conflict (key) do nothing;

-- What a workflow can print: the application form's own names, or (letters) the Letter of Offer fields with their other names.
create or replace function public.studio_workflow_tokens(p_workflow text) returns text[]
language sql stable security definer set search_path = '' as $fn$
  select case when p_workflow = 'application_form' then public.studio_application_tokens()
    else (select array_agg(distinct k) from (
            select lower(v.key) as k from public.letter_variables v
            union all select lower(a) from public.letter_variables v, unnest(coalesce(v.aliases, '{}'::text[])) a
            union all select unnest(array['page.number', 'page.total', 'document.version'])) x) end;
$fn$;
revoke all on function public.studio_workflow_tokens(text) from public, anon, authenticated;

-- public.studio_docs learns the other workflows (everything else as before).
do $do$
declare d text; n integer := 0;
  procedure_old text[] := array[
    $q$if coalesce(p_args ->> 'workflow', '') <> 'application_form' then raise exception 'This workflow cannot be connected yet.' using errcode = '23514'; end if;$q$,
    $q$if not v_tok = any(public.studio_application_tokens()) then
          raise exception 'The application form cannot print {{%}}: map that variable to an application form field.', v_tok using errcode = '23514';
        end if;$q$,
    $q$select * into tpl from hr.sign_templates where category = 'application_form' and is_default and status = 'active' and deleted_at is null limit 1 for update;$q$,
    $q$if tpl.id is null then raise exception 'There is no default Application form template to update.' using errcode = 'P0002'; end if;$q$,
    $q$'apply', 'Application form updated',$q$];
  procedure_new text[] := array[
    $q$if not coalesce(p_args ->> 'workflow', '') = any(array['application_form', 'student_offer_letter', 'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter', 'leave_letter', 'bank_address_letter', 'transcript_letter', 'scholarship_letter', 'other_letter']) then raise exception 'This workflow cannot be connected yet.' using errcode = '23514'; end if;$q$,
    $q$if not v_tok = any(public.studio_workflow_tokens(c.workflow)) and not (c.workflow <> 'application_form' and v_tok ~ '^(#each |#if |/each$|/if$|else$|item\.)') then
          raise exception 'This workflow cannot print {{%}}: map that variable to one of the workflow''s own fields (From the record).', v_tok using errcode = '23514';
        end if;$q$,
    $q$select * into tpl from hr.sign_templates where category = c.workflow and is_default and status = 'active' and deleted_at is null limit 1 for update;$q$,
    $q$if tpl.id is null then raise exception 'This workflow has no default template in Documents & Signatures to update: make one the default there first.' using errcode = 'P0002'; end if;$q$,
    $q$'apply', 'Workflow template updated',$q$];
begin
  d := pg_get_functiondef('public.studio_docs(text, jsonb)'::regprocedure);
  if position('studio_workflow_tokens' in d) = 0 then
    for i in 1 .. array_length(procedure_old, 1) loop
      if position(procedure_old[i] in d) = 0 then raise exception 'studio_docs did not have the expected text (part %)', i; end if;
      d := replace(d, procedure_old[i], procedure_new[i]); n := n + 1;
    end loop;
    execute d;
  end if;
end $do$;
-- rules-register: STUDIO-WORKFLOWS (fixedRules.ts)
