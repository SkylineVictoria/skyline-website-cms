-- MULTI-TENANT (owner 2026-12-31): the platform area. Creating, changing, suspending and looking at a training organisation, its web
-- addresses and its switched-on parts. Only a platform administrator (public.platform_admins) may use any of it, checked in every function;
-- each step is written in public.tenant_access_audit. A CMS Admin of an organisation is never a platform administrator by that.
-- rules-register: MULTI-TENANT

-- ---------- parts of Skyline that can be switched off for one organisation ----------
create table tenancy.modules (key text primary key, sort smallint not null, name text not null, about text not null, rpc text not null, except_rpc text[] not null default '{}');
comment on table tenancy.modules is 'Parts of Skyline that can be switched off for one organisation. rpc: the database functions of the part; except_rpc: the ones other screens need too.';
insert into tenancy.modules(key, sort, name, about, rpc, except_rpc) values
  ('agencies', 1, 'Agencies', 'Agencies, consultants, agreements, commissions and the agency portal.', '^(acm|agency|agent|agents|agencies|admin_agenc[a-z]*|admin_agent|admin_business|admin_consultant)_', array['acm_admin_agencies', 'acm_admin_queues', 'acm_admin_registers', 'acm_agreement_period', 'acm_commission_hold', 'acm_disposal_decide', 'acm_enrolment_commission', 'acm_instalment_commission_set', 'acm_onboarding_cancel', 'acm_portal_me', 'acm_prior_study_save', 'acm_reassignment_decide', 'acm_reassignment_request', 'acm_regulatory_decide', 'acm_regulatory_rule_add', 'acm_regulatory_rule_retire', 'acm_regulatory_rule_verify', 'acm_retention_hold', 'acm_retention_save', 'acm_sharing_record', 'acm_sharing_withdraw', 'acm_sla_start', 'acm_sla_update', 'acm_std7_decide', 'acm_submission_save', 'admin_agency_directory', 'admin_agent_activate', 'admin_agent_deactivate', 'admin_agent_delete', 'admin_agent_delete_preview', 'admin_agent_directory', 'admin_agent_overview', 'admin_business_agents', 'admin_business_create', 'admin_business_delete_check', 'admin_business_detail', 'admin_business_document_add', 'admin_business_document_remove', 'admin_business_document_status', 'admin_business_documents', 'admin_business_list', 'admin_business_set_status', 'agency_admin_marn_set', 'agency_branch_save', 'agency_onboarding_approve_references', 'agency_onboarding_attachment_file', 'agency_onboarding_attachments_list', 'agency_onboarding_file', 'agency_onboarding_list', 'agency_onboarding_prepare', 'agency_onboarding_review_get', 'agency_onboarding_revision_file', 'agency_onboarding_templates', 'agency_people_set', 'agent_branch_admin_set', 'agent_branch_set', 'omara_agents_for_agency', 'omara_link_agents', 'omara_unlink_agent', 'portal_agency_courses', 'portal_agency_onboarding']::text[]),
  ('finance', 2, 'Finance', 'Payments, invoices, payment plans, refunds and scholarships.', '^(finance|payment|payments|portal_refund|portal_payment)_', array['finance_approval_decide', 'finance_approval_get', 'finance_approval_queue', 'finance_assessment_admin', 'finance_credit_note_admin', 'finance_debt_admin', 'finance_fee_admin', 'finance_hold_admin', 'finance_invoice_payment', 'finance_invoice_save', 'finance_invoices_list', 'finance_my_roles', 'finance_payment_save', 'finance_payment_students', 'finance_payments_list_v2', 'finance_payments_options', 'finance_plan_instalments', 'finance_refund_admin', 'finance_refund_exception_raise', 'finance_refund_status', 'finance_report_admin', 'finance_role_admin', 'finance_student_balances', 'finance_student_fees_list', 'finance_student_search', 'initial_fees_admin', 'initial_fees_get', 'payment_library_admin', 'payment_plan_change_cancel', 'payment_plan_changes_ceo', 'payment_plan_fit_preview', 'payment_plan_remove_zero', 'payment_plan_send', 'payment_receipt_document', 'payment_scholarship_admin', 'portal_payment_notice_read', 'portal_payment_notices']::text[]),
  ('hr', 3, 'Staff leave, timesheets and pay', 'Job applicants, leave, timesheets, pay periods and payroll. Staff and trainers themselves stay.', '^(hr_[a-z_]*(leave|timesheet|payroll|candidate|pay_period|xero)[a-z_]*|xero_[a-z_]*)$', array[]::text[]),
  ('attendance', 4, 'Staff attendance and computers', 'Clocking on and off, the Skyline Desktop app and activity on work computers.', '^hr_att_', array['hr_att_config_get']::text[]),
  ('compliance', 5, 'Compliance', 'Registers, policies, calendar, audits and evidence packs.', '^(compliance|governance|qi)_', array['compliance_coe_oshc_get', 'compliance_coe_oshc_save', 'compliance_policy_links', 'compliance_policy_public', 'compliance_rule_ask', 'compliance_rule_check', 'compliance_rule_decide', 'compliance_rule_detail', 'compliance_rule_events_list', 'compliance_rule_override', 'compliance_rule_requests_waiting', 'compliance_rules_list', 'compliance_setting_set', 'compliance_student_pick', 'compliance_student_support_admin', 'compliance_visa_change_save', 'compliance_visa_change_tasks', 'business_rules_admin', 'compliance_rule_ask']::text[]),
  ('communication', 6, 'Communication hub', 'Conversations with students and staff in one place.', '^comm_', array['comm_channel_post', 'comm_channel_secret', 'comm_channel_test', 'comm_channel_test_result', 'comm_channels_status']::text[]),
  ('support', 7, 'Support tickets', 'Questions and problems from students, staff and agents.', '^support_', array[]::text[]),
  ('social', 8, 'Social', 'Social media posts, inbox, leads and campaigns.', '^social_', array['social_state']::text[]),
  ('board', 9, 'Student board', 'Student community, jobs, notices and Bring a friend.', '^(board|friend)_', array['board_state', 'friend_state']::text[]),
  ('career', 10, 'Career builder', 'Resumes, cover letters and career help for students.', '^career_', array['career_ai_choice_set']::text[]),
  ('digital_id', 11, 'Digital ID cards', 'Photo ID cards for students and staff.', '^digital_id_', array[]::text[]),
  ('bookings', 12, 'Bookings', 'Appointments with staff.', '^booking_', array[]::text[]),
  ('assistant', 13, 'Website assistant', 'The chat assistant on the website.', '^(public|tenant)_assistant_', array[]::text[]),
  ('website', 14, 'Website', 'The public website pages. When off, the address opens the sign-in page.', '^$', array[]::text[]);
create table public.tenant_modules (
  tenant_id uuid not null references public.tenants(id), module text not null references tenancy.modules(key), enabled boolean not null default true,
  changed_at timestamptz not null default now(), changed_by uuid, primary key (tenant_id, module));
comment on table public.tenant_modules is 'Parts switched on or off for an organisation. No row = on.';
alter table public.tenant_modules enable row level security;
revoke all on public.tenant_modules from anon, authenticated;
insert into tenancy.tables(table_name, kind, reason) values ('public.tenant_modules', 'platform', 'Set by the platform administrator, read through functions only') on conflict do nothing;
create policy tenant_server on public.tenant_modules for all to tenant_definer, tenant_service using (true) with check (true);
select public.admin_view_attach('public.tenant_modules');

create function tenancy.modules_off(p_tenant uuid) returns text[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(m.module order by m.module), '{}') from public.tenant_modules m where m.tenant_id = p_tenant and not m.enabled $$;
create function tenancy.module_blocks(p_function text) returns text language sql stable security definer set search_path to '' as $$
  select m.name from public.tenant_modules x join tenancy.modules m on m.key = x.module
   where x.tenant_id = tenancy.ctx() and not x.enabled and p_function ~ m.rpc and not (p_function = any(m.except_rpc)) limit 1 $$;
revoke all on function tenancy.modules_off(uuid), tenancy.module_blocks(text) from public;
grant execute on function tenancy.modules_off(uuid) to tenant_definer, service_role, tenant_service;
grant execute on function tenancy.module_blocks(text) to anon, authenticated;

-- A switched-off part is refused before its function runs, whatever the screen shows.
create or replace function tenancy.pre_request() returns void language plpgsql set search_path to '' as $$
declare h text := nullif(coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb) ->> 'x-skyline-tenant', '');
  p text := coalesce(current_setting('request.path', true), ''); m text;
begin
  if h is null then
    if p like '/rpc/%' and current_user::text in ('anon', 'authenticated') then
      m := tenancy.module_blocks(substr(p, 6));
      if m is not null then raise exception '% is switched off for your organisation.', m using errcode = '42501'; end if;
    end if;
    return;
  end if;
  if current_user::text <> 'service_role' then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform set_config('app.tenant_id', h::uuid::text, true);
  if tenancy.ctx() is null then raise exception 'This organisation is not active' using errcode = '42501'; end if;
  perform set_config('role', 'tenant_service', true);
end $$;

-- Errors people saw are kept with the organisation they were at (platform list only).
alter table public.edge_function_errors add column if not exists tenant_id uuid references public.tenants(id);
alter table public.edge_function_errors alter column tenant_id set default tenancy.ctx();
create index if not exists edge_function_errors_tenant_idx on public.edge_function_errors(tenant_id, last_at desc);

-- ---------- helpers ----------
create function tenancy.platform_only() returns uuid language plpgsql stable security definer set search_path to '' as $$
begin
  if not public.tenant_is_platform_admin() then raise exception 'Only a platform administrator can do this.' using errcode = '42501'; end if;
  return auth.uid();
end $$;
create function tenancy.platform_note(p_tenant uuid, p_action text, p_details jsonb default '{}') returns void language sql security definer set search_path to '' as $$
  insert into public.tenant_access_audit(tenant_id, actor, action, details) values (p_tenant, auth.uid(), p_action, coalesce(p_details, '{}')) $$;
-- Platform work on one organisation's own rows runs as that organisation (also a new or suspended one), then goes back.
create function tenancy.work_in(p_tenant uuid) returns void language sql set search_path to '' as $$
  select set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.tenant_setup', case when p_tenant is null then '' else 'on' end, true) $$;
revoke all on function tenancy.platform_only(), tenancy.platform_note(uuid, text, jsonb), tenancy.work_in(uuid) from public;

-- Values of an organisation as entered; every problem at once, each under its field.
create function tenancy.platform_problems(p jsonb, p_new boolean) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare e jsonb := '{}'; v text; id_in uuid := nullif(p->>'id', '')::uuid;
begin
  if p_new or p ? 'name' then if length(btrim(coalesce(p->>'name', ''))) not between 2 and 200 then e := e || '{"name":"Enter the organisation''s name."}'; end if; end if;
  if p_new or p ? 'shortName' then if length(btrim(coalesce(p->>'shortName', ''))) not between 2 and 30 then e := e || '{"shortName":"Enter a short name (2 to 30 characters)."}'; end if; end if;
  if p_new then
    v := upper(btrim(coalesce(p->>'prefix', '')));
    if v !~ '^[A-Z][A-Z0-9]{1,9}$' then e := e || '{"prefix":"Use 2 to 10 letters or digits, starting with a letter."}';
    elsif exists (select 1 from public.tenants t where upper(t.number_prefix) = v and t.id is distinct from id_in) then e := e || '{"prefix":"Another organisation uses these letters."}'; end if;
    v := lower(btrim(coalesce(p->>'host', '')));
    if v !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$' or length(v) > 253 then e := e || '{"host":"Enter a web address such as portal.example.edu.au, without https://."}';
    elsif exists (select 1 from public.tenant_domains d where d.hostname = v and d.tenant_id is distinct from id_in) then e := e || '{"host":"Another organisation uses this web address."}'; end if;
    if btrim(coalesce(p->>'hostEvidence', '')) = '' then e := e || '{"hostEvidence":"Say how you checked that the organisation owns this address."}'; end if;
  end if;
  v := regexp_replace(coalesce(p->>'abn', ''), '\s', '', 'g');
  if (p_new or p ? 'abn') and v <> '' and not public.abn_checksum_ok(v) then e := e || '{"abn":"This ABN is not valid."}'; end if;
  if (p_new or p ? 'rto') and btrim(coalesce(p->>'rto', '')) !~ '^[0-9]{3,10}$' then e := e || '{"rto":"Enter the RTO code (digits)."}'; end if;
  if p ? 'cricos' and btrim(p->>'cricos') <> '' and upper(btrim(p->>'cricos')) !~ '^[0-9]{5}[A-Z]$' then e := e || '{"cricos":"A CRICOS provider code is five digits and a letter."}'; end if;
  if (p_new or p ? 'state') and coalesce(p->>'state', '') not in ('VIC','NSW','QLD','SA','WA','TAS','NT','ACT') then e := e || '{"state":"Choose the state."}'; end if;
  if (p_new or p ? 'timezone') and not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p->>'timezone' and z.name like 'Australia/%') then e := e || '{"timezone":"Choose the time zone."}'; end if;
  if (p_new or p ? 'email') and coalesce(p->>'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then e := e || '{"email":"Enter a valid email address."}'; end if;
  if p ? 'primary' and coalesce(p->>'primary', '') !~* '^#[0-9a-f]{6}$' then e := e || '{"primary":"Choose a colour."}'; end if;
  if p ? 'accent' and coalesce(p->>'accent', '') !~* '^#[0-9a-f]{6}$' then e := e || '{"accent":"Choose a colour."}'; end if;
  if length(coalesce(p->>'trialLabel', '')) > 40 then e := e || '{"trialLabel":"Use 40 characters at most."}'; end if;
  return e;
end $$;
revoke all on function tenancy.platform_problems(jsonb, boolean) from public;

create function tenancy.details_of(p jsonb) returns jsonb language sql immutable set search_path to '' as $$
  select coalesce(jsonb_object_agg(k.kept, btrim(p->>k.asked)), '{}') from (values ('legal_name','legalName'),('abn','abn'),('rto_code','rto'),('cricos_code','cricos'),('phone','phone'),('email','email'),
    ('address','address'),('suburb','suburb'),('postcode','postcode'),('state','state'),('timezone','timezone'),('primary_color','primary'),('accent_color','accent'),('logo','logo'),('contact_name','contactName')) k(kept, asked) where p ? k.asked $$;
revoke all on function tenancy.details_of(jsonb) from public;

-- ---------- what the screens call ----------
create function public.platform_me() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('admin', public.tenant_is_platform_admin(), 'modules', case when public.tenant_is_platform_admin() then
    (select jsonb_agg(jsonb_build_object('key', m.key, 'name', m.name, 'about', m.about) order by m.sort) from tenancy.modules m) end) $$;

create function public.platform_rto_check(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin perform tenancy.platform_only(); return tenancy.platform_problems(p, true); end $$;

-- One transaction: everything of the new organisation or nothing. The same id asked again answers what is there.
create function public.platform_rto_create(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v uuid := (p->>'id')::uuid; e jsonb; h text := lower(btrim(p->>'host')); k text;
begin
  perform tenancy.platform_only();
  if v is null then raise exception 'An id is needed' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('platform_rto_create', 0));
  if exists (select 1 from public.tenants t where t.id = v) then return jsonb_build_object('ok', true, 'id', v, 'host', tenancy.main_host(v), 'already', true); end if;
  e := tenancy.platform_problems(p, true);
  if e <> '{}' then return jsonb_build_object('ok', false, 'errors', e); end if;
  insert into public.tenants(id, slug, name, status, short_name, number_prefix, email_domain, website, is_demo, trial_label, details, setup_state)
    values (v, left(btrim(regexp_replace(lower(p->>'prefix') || '-' || left(v::text, 8), '[^a-z0-9]+', '-', 'g'), '-'), 60), btrim(p->>'name'), 'inactive', btrim(p->>'shortName'), upper(btrim(p->>'prefix')),
      nullif(lower(btrim(coalesce(p->>'emailDomain', split_part(p->>'email', '@', 2)))), ''), nullif(btrim(coalesce(p->>'website', '')), ''), coalesce((p->>'demo')::boolean, false), nullif(btrim(coalesce(p->>'trialLabel', '')), ''),
      jsonb_build_object('legal_name', btrim(p->>'name')) || tenancy.details_of(p) || jsonb_build_object('abn', regexp_replace(coalesce(p->>'abn', ''), '\s', '', 'g'), 'cricos_code', upper(btrim(coalesce(p->>'cricos', '')))), 'new');
  perform tenancy.work_in(v);
  perform tenancy.provision(v);
  perform tenancy.work_in(null);
  for k in select m.key from tenancy.modules m where p ? 'modulesOff' and p->'modulesOff' ? m.key loop
    insert into public.tenant_modules(tenant_id, module, enabled, changed_by) values (v, k, false, auth.uid());
  end loop;
  insert into public.tenant_domains(hostname, tenant_id, verified_at, verification_evidence, is_primary) values (h, v, now(), left(btrim(p->>'hostEvidence'), 500), true);
  update public.tenants set status = 'active' where id = v;
  perform tenancy.platform_note(v, 'create', jsonb_build_object('name', btrim(p->>'name'), 'host', h, 'modulesOff', coalesce(p->'modulesOff', '[]')));
  return jsonb_build_object('ok', true, 'id', v, 'host', h);
end $$;

create function public.platform_rto_save(p_tenant uuid, p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare e jsonb; t public.tenants; d jsonb;
begin
  perform tenancy.platform_only();
  p := p - 'id' - 'prefix' - 'host';
  e := tenancy.platform_problems(p, false);
  if e <> '{}' then return jsonb_build_object('ok', false, 'errors', e); end if;
  select * into t from public.tenants where id = p_tenant for update;
  if not found then raise exception 'Organisation not found' using errcode = 'P0002'; end if;
  d := tenancy.details_of(p); if d ? 'abn' then d := d || jsonb_build_object('abn', regexp_replace(d->>'abn', '\s', '', 'g')); end if;
  update public.tenants set name = coalesce(btrim(p->>'name'), name), short_name = coalesce(btrim(p->>'shortName'), short_name), website = case when p ? 'website' then nullif(btrim(p->>'website'), '') else website end,
    email_domain = case when p ? 'emailDomain' then nullif(lower(btrim(p->>'emailDomain')), '') else email_domain end,
    trial_label = case when p ? 'trialLabel' then nullif(btrim(p->>'trialLabel'), '') else trial_label end, details = details || d where id = p_tenant;
  -- The organisation's own settings follow (its Admin may change them later on its Settings page).
  perform tenancy.work_in(p_tenant);
  update public.cms_settings s set name = coalesce(btrim(p->>'name'), s.name), short_name = coalesce(btrim(p->>'shortName'), s.short_name), legal_name = coalesce(d->>'legal_name', s.legal_name), abn = coalesce(d->>'abn', s.abn),
    rto = coalesce(d->>'rto_code', s.rto), avetmiss_toid = coalesce(d->>'rto_code', s.avetmiss_toid), cricos = coalesce(d->>'cricos_code', s.cricos), phone = coalesce(d->>'phone', s.phone), email = coalesce(d->>'email', s.email),
    address = coalesce(d->>'address', s.address), timezone = coalesce(d->>'timezone', s.timezone), primary_color = coalesce(d->>'primary_color', s.primary_color), accent_color = coalesce(d->>'accent_color', s.accent_color),
    logo = coalesce(d->>'logo', s.logo), website = case when p ? 'website' then nullif(btrim(p->>'website'), '') else s.website end where s.tenant_id = p_tenant;
  perform tenancy.work_in(null);
  perform tenancy.platform_note(p_tenant, 'details', jsonb_build_object('changed', (select coalesce(jsonb_agg(k), '[]') from jsonb_object_keys(p) k)));
  return jsonb_build_object('ok', true);
end $$;

create function public.platform_rto_module(p_tenant uuid, p_module text, p_on boolean) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform tenancy.platform_only();
  if not exists (select 1 from tenancy.modules m where m.key = p_module) or p_on is null then raise exception 'Unknown part' using errcode = '22023'; end if;
  insert into public.tenant_modules(tenant_id, module, enabled, changed_by) values (p_tenant, p_module, p_on, auth.uid())
    on conflict (tenant_id, module) do update set enabled = excluded.enabled, changed_at = now(), changed_by = excluded.changed_by;
  perform tenancy.platform_note(p_tenant, case when p_on then 'module_on' else 'module_off' end, jsonb_build_object('module', p_module));
end $$;

create function public.platform_domain(p_tenant uuid, p_action text, p_host text, p_note text default '') returns void language plpgsql security definer set search_path to '' as $$
declare h text := lower(btrim(coalesce(p_host, ''))); d public.tenant_domains;
begin
  perform tenancy.platform_only();
  select * into d from public.tenant_domains where hostname = h for update;
  if p_action = 'add' then
    if h !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]*[a-z][a-z0-9-]*$' then raise exception 'Enter a web address such as portal.example.edu.au, without https://.' using errcode = '22023'; end if;
    if btrim(coalesce(p_note, '')) = '' then raise exception 'Say how you checked that the organisation owns this address.' using errcode = '22023'; end if;
    if d.hostname is not null and d.tenant_id <> p_tenant then raise exception 'Another organisation uses this web address.' using errcode = '23505'; end if;
    insert into public.tenant_domains(hostname, tenant_id, verified_at, verification_evidence, is_primary)
      values (h, p_tenant, now(), left(btrim(p_note), 500), not exists (select 1 from public.tenant_domains x where x.tenant_id = p_tenant and x.is_primary))
      on conflict (hostname) do update set verified_at = now(), verification_evidence = excluded.verification_evidence;
  else
    if d.hostname is null or d.tenant_id <> p_tenant then raise exception 'That address does not belong to this organisation.' using errcode = 'P0002'; end if;
    if p_action = 'primary' then
      if d.verified_at is null then raise exception 'Check the address first.' using errcode = '22023'; end if;
      update public.tenant_domains set is_primary = false where tenant_id = p_tenant and is_primary;
      update public.tenant_domains set is_primary = true where hostname = h;
    elsif p_action = 'remove' then
      if d.is_primary then raise exception 'Make another address the main one first.' using errcode = '22023'; end if;
      delete from public.tenant_domains where hostname = h;
    else raise exception 'Unknown action' using errcode = '22023'; end if;
  end if;
  perform tenancy.platform_note(p_tenant, 'domain_' || p_action, jsonb_build_object('host', h, 'note', left(btrim(coalesce(p_note, '')), 300)));
end $$;

create function tenancy.usage_of(p_tenant uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'staff', (select count(*) from public.tenant_memberships m where m.tenant_id = p_tenant and m.active),
    'students', (select count(*) from public.enrollment_students s where s.tenant_id = p_tenant),
    'applications', (select count(*) from public.enrollment_applications a where a.tenant_id = p_tenant),
    'files', (select count(*) from tenancy.files f where f.tenant_id = p_tenant),
    'emails30', (select count(*) from public.notification_deliveries n where n.tenant_id = p_tenant and n.created_at > now() - interval '30 days'),
    'errors7', (select coalesce(sum(x.repeats), 0) from public.edge_function_errors x where x.tenant_id = p_tenant and x.last_at > now() - interval '7 days')) $$;
revoke all on function tenancy.usage_of(uuid) from public;

create function public.platform_rtos() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform tenancy.platform_only();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'short', t.short_name, 'prefix', t.number_prefix, 'status', t.status, 'founding', t.is_founding, 'demo', t.is_demo, 'trialLabel', t.trial_label,
      'host', tenancy.main_host(t.id), 'rto', s.rto, 'state', coalesce(t.details->>'state', s.avetmiss_state_code), 'logo', tenancy.public_picture(s.logo), 'primary', s.primary_color, 'createdAt', t.created_at,
      'admins', (select count(*) from public.tenant_memberships m where m.tenant_id = t.id and m.role = 'tenant_admin' and m.active), 'usage', tenancy.usage_of(t.id)) order by t.is_founding desc, t.name), '[]')
    from public.tenants t left join lateral (select * from public.cms_settings c where c.tenant_id = t.id order by c.id limit 1) s on true);
end $$;

create function public.platform_rto_get(p_tenant uuid) returns jsonb language plpgsql security definer set search_path to '' as $$
declare t public.tenants; s public.cms_settings;
begin
  perform tenancy.platform_only();
  select * into t from public.tenants where id = p_tenant; if not found then raise exception 'Organisation not found' using errcode = 'P0002'; end if;
  select * into s from public.cms_settings where tenant_id = p_tenant order by id limit 1;
  if not exists (select 1 from public.tenant_access_audit a where a.tenant_id = p_tenant and a.actor = auth.uid() and a.action = 'platform_view' and a.created_at > now() - interval '1 hour') then
    perform tenancy.platform_note(p_tenant, 'platform_view');
  end if;
  return jsonb_build_object('id', t.id, 'status', t.status, 'founding', t.is_founding, 'demo', t.is_demo, 'createdAt', t.created_at, 'prefix', t.number_prefix,
    'values', jsonb_build_object('name', t.name, 'shortName', t.short_name, 'legalName', coalesce(s.legal_name, ''), 'abn', coalesce(s.abn, ''), 'rto', coalesce(s.rto, ''), 'cricos', coalesce(s.cricos, ''),
      'phone', coalesce(s.phone, ''), 'email', coalesce(s.email, ''), 'address', coalesce(s.address, ''), 'state', coalesce(t.details->>'state', case when t.is_founding then 'VIC' else '' end), 'timezone', coalesce(s.timezone, 'Australia/Melbourne'),
      'website', coalesce(t.website, ''), 'emailDomain', coalesce(t.email_domain, ''), 'primary', coalesce(s.primary_color, '#1f4e79'), 'accent', coalesce(s.accent_color, '#5b6b7b'), 'logo', coalesce(s.logo, ''), 'trialLabel', coalesce(t.trial_label, '')),
    'domains', (select coalesce(jsonb_agg(jsonb_build_object('host', d.hostname, 'main', d.is_primary, 'verifiedAt', d.verified_at, 'evidence', d.verification_evidence) order by d.is_primary desc, d.hostname), '[]') from public.tenant_domains d where d.tenant_id = p_tenant),
    'admins', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.auth_user_id, 'name', coalesce(c.name, ''), 'email', u.email, 'active', m.active and coalesce(c.status, 'Active') = 'Active', 'lastSignIn', u.last_sign_in_at) order by u.email), '[]')
      from public.tenant_memberships m join auth.users u on u.id = m.auth_user_id left join public.cms_users c on c.auth_user_id = m.auth_user_id where m.tenant_id = p_tenant and m.role = 'tenant_admin'),
    'modulesOff', to_jsonb(tenancy.modules_off(p_tenant)),
    'usage', tenancy.usage_of(p_tenant),
    'connections', (select coalesce(jsonb_agg(jsonb_build_object('connector', i.connector_id, 'status', i.status) order by i.connector_id), '[]') from public.integration_connections i where i.tenant_id = p_tenant),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('at', x.last_at, 'function', x.function_name, 'status', x.status, 'error', x.error, 'times', x.repeats) order by x.last_at desc), '[]')
      from (select * from public.edge_function_errors e where e.tenant_id = p_tenant order by e.last_at desc limit 30) x),
    'audit', (select coalesce(jsonb_agg(jsonb_build_object('at', a.created_at, 'action', a.action, 'actor', (select u.email from auth.users u where u.id = a.actor), 'details', a.details) order by a.id desc), '[]')
      from (select * from public.tenant_access_audit z where z.tenant_id = p_tenant order by z.id desc limit 100) a));
end $$;

create function public.platform_admins_list() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform tenancy.platform_only();
  return (select coalesce(jsonb_agg(jsonb_build_object('userId', a.auth_user_id, 'email', u.email, 'active', a.active, 'since', a.created_at, 'you', a.auth_user_id = auth.uid()) order by u.email), '[]') from public.platform_admins a join auth.users u on u.id = a.auth_user_id);
end $$;
create function public.platform_admin_set(p_email text, p_active boolean) returns void language plpgsql security definer set search_path to '' as $$
declare u uuid;
begin
  perform tenancy.platform_only();
  select id into u from auth.users where lower(email) = lower(btrim(p_email)) and email_confirmed_at is not null;
  if u is null then raise exception 'Nobody signs in to Skyline with this email.' using errcode = '22023'; end if;
  if u = auth.uid() and not p_active then raise exception 'You cannot remove yourself.' using errcode = '22023'; end if;
  insert into public.platform_admins(auth_user_id, active) values (u, p_active) on conflict (auth_user_id) do update set active = excluded.active;
  perform tenancy.platform_note(null, case when p_active then 'platform_admin_on' else 'platform_admin_off' end, jsonb_build_object('email', lower(btrim(p_email))));
end $$;
do $$ declare f text; begin
  foreach f in array array['platform_me()','platform_rto_check(jsonb)','platform_rto_create(jsonb)','platform_rto_save(uuid,jsonb)','platform_rto_module(uuid,text,boolean)','platform_domain(uuid,text,text,text)','platform_rtos()','platform_rto_get(uuid)','platform_admins_list()','platform_admin_set(text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
    insert into tenancy.bypass_functions(function_name, reason) values ('public.' || split_part(f, '(', 1), 'Platform administrator only: works across organisations, checked first in the function') on conflict do nothing;
  end loop; end $$;

-- ---------- a person who already signs in at another organisation ----------
-- One email keeps one role at every organisation: the invitation adds this organisation to the login they have.
create function public.staff_join_here(p_email text, p_role text) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v uuid := tenancy.ctx(); u public.cms_users;
begin
  if v is null then raise exception 'No organisation' using errcode = '42501'; end if;
  select c.* into u from public.cms_users c where lower(c.email) = lower(btrim(p_email)) and c.auth_user_id is not null and c.status = 'Active' limit 1;
  if u.id is null or not exists (select 1 from public.tenant_memberships m where m.auth_user_id = u.auth_user_id and m.tenant_id <> v) then return jsonb_build_object('found', false); end if;
  if u.role <> p_role then return jsonb_build_object('found', true, 'error', format('This person already signs in to Skyline as %s. One email keeps one role everywhere, so add them as %s.', case u.role when 'Admin' then 'an Admin' else 'an Editor' end, case u.role when 'Admin' then 'an Admin' else 'an Editor' end)); end if;
  insert into public.tenant_memberships(tenant_id, auth_user_id, role, active) values (v, u.auth_user_id, case u.role when 'Admin' then 'tenant_admin' when 'Editor' then 'editor' else 'viewer' end, true)
    on conflict (tenant_id, auth_user_id) do update set active = true, role = excluded.role;
  perform tenancy.platform_note(v, 'member_joined', jsonb_build_object('email', u.email, 'role', u.role));
  return jsonb_build_object('found', true, 'id', u.id, 'authUserId', u.auth_user_id);
end $$;
revoke all on function public.staff_join_here(text, text) from public, anon, authenticated;
grant execute on function public.staff_join_here(text, text) to service_role, tenant_service;
insert into tenancy.bypass_functions(function_name, reason) values ('public.staff_join_here', 'Server only: adds the organisation in hand to a login that exists at another one') on conflict do nothing;

-- the page and every Edge Function learn which parts are off
CREATE OR REPLACE FUNCTION public.rto_profile()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
-- The one thing the website asks first. The RTO comes from the page's own address; a switched-off RTO answers only that, an unknown address nothing.
declare t public.tenants; s public.cms_settings; v_footer integer; v uuid := tenancy.ctx();
begin
  if v is null then
    if exists (select 1 from public.tenant_domains d join public.tenants x on x.id = d.tenant_id where d.hostname = tenancy.request_host() and d.verified_at is not null and x.status <> 'active') then
      return jsonb_build_object('inactive', true);
    end if;
    return null;
  end if;
  select * into t from public.tenants where id = v;
  select * into s from public.cms_settings where tenant_id = v order by id limit 1;
  select f.id into v_footer from public.cms_footer f where f.tenant_id = v order by f.id limit 1;
  return jsonb_build_object('id', t.id, 'founding', t.is_founding, 'name', t.name, 'short', t.short_name, 'prefix', t.number_prefix, 'emailDomain', t.email_domain, 'website', t.website,
    'mainHost', tenancy.main_host(t.id), 'legalName', coalesce(s.legal_name, ''), 'rto', coalesce(s.rto, ''), 'cricos', coalesce(s.cricos, ''), 'abn', coalesce(s.abn, ''), 'phone', coalesce(s.phone, ''),
    'email', coalesce(s.email, ''), 'admissionsEmail', coalesce(s.admissions_email, ''), 'address', coalesce(s.address, ''), 'state', coalesce(t.details->>'state', case when t.is_founding then 'VIC' end),
    'timezone', coalesce(nullif(s.timezone, ''), 'Australia/Melbourne'), 'logo', tenancy.public_picture(s.logo), 'favicon', tenancy.public_picture(s.favicon),
    'primary', s.primary_color, 'accent', s.accent_color, 'modulesOff', to_jsonb(tenancy.modules_off(v)), 'settingsId', s.id, 'footerId', v_footer);
end $function$;
CREATE OR REPLACE FUNCTION public.tenant_open(p_kind text, p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.tenants; v uuid;
begin
  if coalesce(p_value, '') = '' and p_kind <> 'founding' then return null; end if;
  begin
    case p_kind
      when 'id' then v := p_value::uuid;
      when 'host' then select d.tenant_id into v from public.tenant_domains d where d.hostname = lower(btrim(p_value)) and d.verified_at is not null;
      when 'device' then select s.tenant_id into v from hr.att_devices d join hr.staff_profiles s on s.id = d.profile_id where d.token_hash = p_value;
      when 'connection' then select c.tenant_id into v from public.integration_connections c where c.id = p_value::uuid;
      when 'founding' then select x.id into v from public.tenants x where x.is_founding;
      else return null; end case;
  exception when invalid_text_representation then return null; end;
  select * into t from public.tenants where id = v;
  if t.id is null then return null; end if;
  if t.status <> 'active' then return jsonb_build_object('id', t.id, 'inactive', true, 'hosts', '[]'::jsonb, 'env', '{}'::jsonb); end if;
  return jsonb_build_object('id', t.id, 'founding', t.is_founding, 'name', t.name, 'short', t.short_name, 'prefix', t.number_prefix, 'emailDomain', t.email_domain, 'website', t.website, 'mainHost', tenancy.main_host(t.id), 'modulesOff', to_jsonb(tenancy.modules_off(t.id)),
    'hosts', (select coalesce(jsonb_agg(d.hostname), '[]'::jsonb) from public.tenant_domains d where d.tenant_id = t.id and d.verified_at is not null),
    'env', case when t.is_founding then '{}'::jsonb else (select coalesce(jsonb_object_agg(s.name, x.decrypted_secret), '{}'::jsonb) from integration_private.rto_settings s join vault.decrypted_secrets x on x.id = s.vault_id where s.tenant_id = t.id) end);
end $function$;
