-- STUDIO-FINISH (owner 2026-12-26: "Build all six and push"): three parts of the Document Studio programme.
--   1. Staff offer letters and agency agreements can be connected to a Studio document, like the student letters: the approved version
--      is written into that workflow's own template (its default, or its only active one). It may print the fields that workflow's
--      document prints today or printed in an earlier version; those fields join the catalogue.
--   2. A letterhead can take its parts from a brand kit: when the kit gets a new approved version, the letterhead's parts that came
--      from the kit move with it in the same reviewed change.
--   3. public.documents_register_detail: for any document in the register, the template version it was made from, its file
--      fingerprints, and (when that template version came from Document Studio) the exact version of every part.
-- Additive. Down: restore studio_refs / studio_content_check / studio_rel / studio_docs / studio_workflow_tokens from the earlier
-- migrations; drop function documents_register_detail; restore the studio_connections workflow check.
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- ------------------------------------------------------------------ 1. staff and agency workflows
alter table public.studio_connections drop constraint if exists studio_connections_workflow_check;
-- rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): the workflows a Studio document can be connected to, now with staff offers and agency agreements; no configurable value.
alter table public.studio_connections add constraint studio_connections_workflow_check check (workflow in ('application_form', 'student_offer_letter',
  'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter', 'leave_letter', 'bank_address_letter', 'transcript_letter', 'scholarship_letter', 'other_letter',
  'offer_letter', 'agency_agreement'));

-- The fields a staff or agency document prints today, or printed in an earlier version.
create or replace function public.studio_category_tokens(p_category text) returns text[]
language sql stable security definer set search_path = '' as $fn$
  select coalesce(array_agg(distinct k), '{}'::text[]) from (
    select public.studio_tokens(concat_ws(' ', t.header_html, t.header_later_html, coalesce(t.body_html, t.body), t.footer_html)) as k
      from hr.sign_templates t where t.category = p_category and t.deleted_at is null
    union all
    select public.studio_tokens(concat_ws(' ', v.snapshot ->> 'header_html', v.snapshot ->> 'header_later_html', coalesce(v.snapshot ->> 'body_html', v.snapshot ->> 'body'), v.snapshot ->> 'footer_html'))
      from hr.sign_template_versions v join hr.sign_templates t on t.id = v.template_id where t.category = p_category) x;
$fn$;
revoke all on function public.studio_category_tokens(text) from public, anon, authenticated;

create or replace function public.studio_workflow_tokens(p_workflow text) returns text[]
language sql stable security definer set search_path = '' as $fn$
  select case when p_workflow = 'application_form' then public.studio_application_tokens()
    when p_workflow in ('offer_letter', 'agency_agreement') then public.studio_category_tokens(p_workflow) || array['page.number', 'page.total', 'document.version']
    else (select array_agg(distinct k) from (
            select lower(v.key) as k from public.letter_variables v
            union all select lower(a) from public.letter_variables v, unnest(coalesce(v.aliases, '{}'::text[])) a
            union all select unnest(array['page.number', 'page.total', 'document.version'])) x) end;
$fn$;

-- Their fields join the catalogue: a staff offer's one-word fields as staffoffer.<field>; an agency agreement's as they are.
-- rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): the catalogue takes the fields the staff offer and agency agreement documents print; no configurable value.
insert into public.studio_data_sources (key, grp, label, type, description, sample)
select 'staffoffer.' || k, 'Staff offer', initcap(replace(k, '_', ' ')), case when k ~ '(date|today)$' then 'date' else 'text' end, 'Filled by the staff offer when it is made', ''
  from unnest(public.studio_category_tokens('offer_letter')) k where k ~ '^[a-z][a-z0-9_]*$'
on conflict (key) do nothing;
insert into public.studio_data_sources (key, grp, label, type, description, sample)
select k, 'Agency agreement', initcap(replace(replace(k, '.', ': '), '_', ' ')), case when k ~ 'date$' then 'date' else 'text' end, 'Filled by the agency agreement when it is made', ''
  from unnest(public.studio_category_tokens('agency_agreement') || public.studio_category_tokens('offer_letter')) k where k ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'
on conflict (key) do nothing;

do $do$
declare d text;
  o1 text := $q$array['application_form', 'student_offer_letter', 'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter', 'leave_letter', 'bank_address_letter', 'transcript_letter', 'scholarship_letter', 'other_letter']$q$;
  n1 text := $q$array['application_form', 'student_offer_letter', 'enrolment_letter', 'completion_letter', 'attendance_letter', 'holiday_letter', 'leave_letter', 'bank_address_letter', 'transcript_letter', 'scholarship_letter', 'other_letter', 'offer_letter', 'agency_agreement']$q$;
  o2 text := $q$select * into tpl from hr.sign_templates where category = c.workflow and is_default and status = 'active' and deleted_at is null limit 1 for update;$q$;
  -- rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): a workflow's document is its default template, or its only active one; no configurable value.
  n2 text := $q$select * into tpl from hr.sign_templates where category = c.workflow and status = 'active' and deleted_at is null
      and (is_default or (select count(*) from hr.sign_templates x where x.category = c.workflow and x.status = 'active' and x.deleted_at is null) = 1)
      order by is_default desc limit 1 for update;$q$;
begin
  d := pg_get_functiondef('public.studio_docs(text, jsonb)'::regprocedure);
  if position('''agency_agreement''' in d) = 0 then
    if position(o1 in d) = 0 or position(o2 in d) = 0 then raise exception 'studio_docs did not have the expected text'; end if;
    execute replace(replace(d, o1, n1), o2, n2);
  end if;
end $do$;

-- ------------------------------------------------------------------ 2. a letterhead takes its parts from a brand kit
create or replace function public.studio_refs(p_kind text, p_content jsonb)
returns table (role text, pos integer, item uuid, version uuid)
language sql immutable set search_path = '' as $fn$
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'header', 'footer', 'colours', 'font', 'layout', 'brand_kit']) as s(role)
   where p_kind = 'letterhead' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select s.role, 0, (p_content -> s.role ->> 'item')::uuid, (p_content -> s.role ->> 'version')::uuid
    from unnest(array['logo', 'colours', 'font', 'header', 'footer', 'letterhead', 'language']) as s(role)
   where p_kind = 'brand_kit' and jsonb_typeof(p_content -> s.role) = 'object'
  union all
  select 'letterhead', 0, (p_content #>> '{letterhead,item}')::uuid, (p_content #>> '{letterhead,version}')::uuid
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'letterhead') = 'object'
  union all
  select 'override_' || s.role, 0, (p_content #>> array['overrides', s.role, 'item'])::uuid, (p_content #>> array['overrides', s.role, 'version'])::uuid
    from unnest(array['logo', 'header', 'footer', 'header_later']) as s(role)
   where p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content #> array['overrides', s.role]) = 'object'
     and (p_content #> array['overrides', s.role]) ? 'item'
  union all
  select coalesce(b.value ->> 'role', 'part'), (b.ordinality - 1)::integer, (b.value #>> '{part,item}')::uuid, (b.value #>> '{part,version}')::uuid
    from jsonb_array_elements(case when p_kind in ('document_template', 'email_template', 'form_template') and jsonb_typeof(p_content -> 'blocks') = 'array' then p_content -> 'blocks' else '[]'::jsonb end) with ordinality b(value, ordinality)
   where b.value ->> 'type' = 'part'
  union all
  select coalesce(p.value ->> 'role', 'part'), 1000 + (p.ordinality - 1)::integer, (p.value ->> 'item')::uuid, (p.value ->> 'version')::uuid
    from jsonb_array_elements(case when jsonb_typeof(p_content -> 'parts') = 'array' then p_content -> 'parts' else '[]'::jsonb end) with ordinality p(value, ordinality);
$fn$;

do $do$
declare d text; old text := $q$v_kind := case r.role when 'logo' then 'logo'$q$;
begin
  d := pg_get_functiondef('public.studio_content_check(text, jsonb, uuid)'::regprocedure);
  if position($q$when 'brand_kit' then 'brand_kit'$q$ in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_content_check did not have the expected text'; end if;
    execute replace(d, old, $q$v_kind := case r.role when 'brand_kit' then 'brand_kit' when 'logo' then 'logo'$q$);
  end if;
end $do$;

-- In a reviewed change, a letterhead's parts that came from its brand kit move to the kit's new parts.
do $do$
declare d text; old text := $q$      continue when not v_changed;$q$;
begin
  d := pg_get_functiondef('public.studio_rel(text, jsonb)'::regprocedure);
  if position('kit_old' in d) = 0 then
    if position(old in d) = 0 then raise exception 'studio_rel did not have the expected text'; end if;
    d := replace(d, old, $q$      -- rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): a letterhead part that came from its brand kit follows the kit; a part chosen by hand stays; no configurable value.
      if r.kind = 'letterhead' and jsonb_typeof(v_content -> 'brand_kit') = 'object' and (cur.content #>> '{brand_kit,version}') is distinct from (v_content #>> '{brand_kit,version}') then
        declare kit_old jsonb; kit_new jsonb; s text;
        begin
          select content into kit_old from public.studio_versions where id = (cur.content #>> '{brand_kit,version}')::uuid;
          select content into kit_new from public.studio_versions where id = (v_content #>> '{brand_kit,version}')::uuid;
          foreach s in array array['logo', 'colours', 'font', 'header', 'footer'] loop
            if (cur.content -> s ->> 'item') is not distinct from (kit_old -> s ->> 'item') then
              if kit_new ? s then v_content := jsonb_set(v_content, array[s], jsonb_build_object('item', kit_new -> s -> 'item', 'version', to_jsonb(public.studio_latest_published((kit_new -> s ->> 'item')::uuid)), 'mode', 'follow'));
              else v_content := v_content - s; end if;
            end if;
          end loop;
        end;
      end if;
$q$ || old);
    execute d;
  end if;
end $do$;

-- ------------------------------------------------------------------ 3. version details of any document in the register
create or replace function public.documents_register_detail(p_source text, p_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $fn$
declare v_tpl uuid; v_tver integer; v_out jsonb; v_studio uuid; v_item public.studio_items; v_ver public.studio_versions;
begin
  if auth.uid() is null or not public.cms_is_admin() then raise exception 'Only an Admin can see the Documents register.' using errcode = '42501'; end if;
  if p_source = 'signing' then
    select r.template_id, r.template_version, jsonb_build_object('title', r.title, 'for', r.recipient_name, 'issued_at', coalesce(r.sent_at, r.created_at), 'signed_at', r.signed_at, 'signer', r.signer_name,
        'original_fingerprint', r.original_hash, 'signed_fingerprint', r.signed_hash, 'certificate_fingerprint', r.certificate_hash, 'reference', r.reference)
      into v_tpl, v_tver, v_out from hr.sign_requests r where r.id::text = p_id and public.tenant_scope(r.tenant_id);
  elsif p_source = 'offer' then
    select o.template_id, o.template_version, jsonb_build_object('title', 'Letter of Offer', 'for', o.recipient_name, 'issued_at', o.issued_at, 'signed_at', o.signed_at, 'accepted_at', o.accepted_at,
        'original_fingerprint', o.sha256, 'signed_fingerprint', o.signed_sha256, 'certificate_fingerprint', o.certificate_sha256, 'template_name', o.template_name)
      into v_tpl, v_tver, v_out from public.enrollment_offer_letters o where o.id::text = p_id and public.tenant_scope(o.tenant_id);
  elsif p_source = 'coe' then
    select jsonb_build_object('title', case when lower(c.kind) = 'voe' then 'Verification of Enrolment' else 'Confirmation of Enrolment' end, 'issued_at', coalesce(c.issued_at, c.uploaded_at),
        'original_fingerprint', c.sha256, 'reference', c.document_number, 'superseded_at', c.superseded_at) into v_out from public.enrollment_coe_documents c where c.id::text = p_id and public.tenant_scope(c.tenant_id);
  elsif p_source = 'staff_offer' then
    select jsonb_build_object('title', 'Staff offer', 'for', btrim(concat_ws(' ', p.first_name, p.last_name)), 'issued_at', coalesce(s.sent_at, s.uploaded_at), 'signed_at', s.signed_at, 'signer', s.signer_name,
        'original_fingerprint', s.sha256, 'signed_fingerprint', s.signed_sha256) into v_out from hr.staff_offers s join hr.staff_profiles p on p.id = s.profile_id where s.id::text = p_id;
  elsif p_source = 'studio' then
    select i.version_id, jsonb_build_object('title', i.title, 'for', i.subject_label, 'issued_at', i.issued_at, 'original_fingerprint', i.file_sha256, 'parts', i.parts)
      into v_studio, v_out from public.studio_issued i where i.id::text = p_id and public.tenant_scope(i.tenant_id);
  end if;
  if v_out is null then raise exception 'This document was not found.' using errcode = 'P0002'; end if;
  if v_tpl is not null then
    v_out := v_out || jsonb_build_object('template', (select jsonb_build_object('name', t.name, 'version', v_tver, 'current_version', t.version) from hr.sign_templates t where t.id = v_tpl));
    -- the Studio version that was written into that template version, when there is one
    select e.version_id into v_studio from public.studio_events e where e.action = 'apply' and e.detail ->> 'template' = v_tpl::text and (e.detail ->> 'template_version')::integer = v_tver order by e.at desc limit 1;
  end if;
  if v_studio is not null then
    select * into v_ver from public.studio_versions where id = v_studio;
    select * into v_item from public.studio_items where id = v_ver.item_id;
    v_out := v_out || jsonb_build_object('studio', jsonb_build_object('item', v_item.id, 'name', v_item.name, 'number', format('%s.%s.%s.%s', v_ver.major, v_ver.minor, v_ver.patch, v_ver.revision),
      'parts', coalesce((select jsonb_agg(jsonb_build_object('role', l.role, 'name', ci.name, 'kind', ci.kind, 'mode', l.mode, 'number', format('%s.%s.%s.%s', cv.major, cv.minor, cv.patch, cv.revision)) order by l.position, l.role)
          from public.studio_links l join public.studio_items ci on ci.id = l.child_item_id join public.studio_versions cv on cv.id = l.child_version_id where l.parent_version_id = v_ver.id), '[]'::jsonb),
      'compliance', coalesce((select jsonb_agg(jsonb_build_object('title', m ->> 'title', 'source', m ->> 'source_title', 'reference', m ->> 'clause_ref', 'source_version', m ->> 'source_version_label', 'status', m ->> 'status'))
          from public.studio_compliance_snapshots s, jsonb_array_elements(s.matrix) m where s.version_id = v_ver.id), '[]'::jsonb)));
  end if;
  return v_out;
end $fn$;
revoke all on function public.documents_register_detail(text, text) from public, anon;
grant execute on function public.documents_register_detail(text, text) to authenticated, service_role;
-- rules-register: STUDIO-FINISH (fixedRules.ts)
