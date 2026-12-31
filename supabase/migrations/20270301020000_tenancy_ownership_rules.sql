-- MULTI-TENANT ownership rules: every RTO-owned row names its RTO, linked rows belong to the same RTO, unique rules hold inside one RTO,
-- and one restrictive policy per table keeps every role that obeys row security inside the RTO of the request.
-- rules-register: MULTI-TENANT

-- 1. Shared logins of agencies; a student's link belongs to the RTO of the student.
insert into tenancy.tables(table_name, kind, owner_column, reason) values ('public.agency_memberships','mixed','tenant_id','Agency logins are shared; the link of a student belongs to the RTO')
on conflict (table_name) do update set kind = excluded.kind, owner_column = excluded.owner_column, reason = excluded.reason;
alter table public.agency_memberships add column if not exists tenant_id uuid;
do $$ begin
  set local session_replication_role = replica;
  update public.agency_memberships m set tenant_id = s.tenant_id from public.enrollment_students s where s.id = m.student_id and m.tenant_id is null;
  set local session_replication_role = origin;
end $$;
alter table public.agency_memberships drop constraint if exists agency_memberships_user_id_key;
alter table public.agency_memberships drop constraint if exists agency_memberships_user_id_agency_id_key;
create unique index if not exists agency_memberships_one_per_rto on public.agency_memberships(user_id, tenant_id) nulls not distinct;

-- 2. The RTO that owns one row, found through its parents when the row itself does not name it. Null for shared tables and missing rows.
create or replace function tenancy.owner_of(p_table text, p_key text, p_value text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare r tenancy.tables; v text; o uuid;
begin
  if p_value is null then return null; end if;
  select * into r from tenancy.tables where table_name = p_table;
  if not found then return null; end if;
  if r.kind in ('owned','mixed') then
    execute format('select %I from %s where %I = %L limit 1', r.owner_column, r.table_name, p_key, p_value) into o;
    return o;
  elsif r.kind = 'child' then
    execute format('select %I::text from %s where %I = %L limit 1', r.parent_column, r.table_name, p_key, p_value) into v;
    return tenancy.owner_of(r.parent_table, r.parent_key, v);
  end if;
  return null;
end $$;
revoke all on function tenancy.owner_of(text, text, text) from public, anon, authenticated;
grant execute on function tenancy.owner_of(text, text, text) to service_role, tenant_definer, tenant_service;

-- 3. First trigger on every RTO table: names the RTO of a new row, keeps it for good, and refuses a link to another RTO's record.
-- Arguments: the owner column ('' for a child), then column / parent table / parent key for each link.
create or replace function tenancy.guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end; c text := tg_argv[0];
  own uuid; t uuid; p uuid; here uuid := tenancy.ctx(); i integer := 1; v text;
begin
  if c <> '' then
    own := (j ->> c)::uuid;
    if tg_op = 'UPDATE' and (o ->> c) is not null and own is distinct from (o ->> c)::uuid then
      raise exception 'A record cannot move to another organisation' using errcode = '42501';
    end if;
  end if;
  t := own;
  while i < tg_nargs loop
    v := j ->> tg_argv[i];
    if v is not null and (tg_op = 'INSERT' or own is null or v is distinct from (o ->> tg_argv[i])) then
      p := tenancy.owner_of(tg_argv[i + 1], tg_argv[i + 2], v);
      if p is not null then
        if t is null then t := p;
        elsif t <> p then raise exception 'That record belongs to another organisation' using errcode = '23503'; end if;
      end if;
    end if;
    i := i + 3;
  end loop;
  if here is not null and t is not null and t <> here then raise exception 'That record belongs to another organisation' using errcode = '42501'; end if;
  if c <> '' and own is null then
    t := coalesce(t, here);
    if t is null then raise exception 'No organisation is chosen for this record' using errcode = '42501'; end if;
    new := jsonb_populate_record(new, jsonb_build_object(c, t));
  end if;
  return new;
end $$;

-- Shared logins: a student's link takes the RTO of the student, an agency's link none. One person is a student or an agency user, never both.
create or replace function tenancy.membership_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.tenant_id := case when new.role = 'student' then coalesce(tenancy.owner_of('public.enrollment_students', 'id', new.student_id::text), new.tenant_id, tenancy.ctx()) end;
  if exists (select 1 from public.agency_memberships m where m.user_id = new.user_id and m.id <> new.id and (m.role = 'student') <> (new.role = 'student')) then
    raise exception 'This email already has another type of login. One email keeps one type of login.' using errcode = '23505';
  end if;
  return new;
end $$;
drop trigger if exists a0000_tenant on public.agency_memberships;
create trigger a0000_tenant before insert or update on public.agency_memberships for each row execute function tenancy.membership_guard();

-- 4. Owner columns are required, linked to the RTO and indexed; the guard is attached with the links the foreign keys describe.
create or replace function tenancy.attach(p_table text) returns void language plpgsql set search_path = '' as $$
declare r tenancy.tables; v_args text := ''; k record; v_rel regclass := p_table::regclass; v_short text := replace(split_part(p_table, '.', 2), '"', '');
begin
  select * into strict r from tenancy.tables where table_name = p_table;
  if r.kind not in ('owned','child') then return; end if;
  for k in
    select a.attname col, n.nspname || '.' || f.relname parent, fa.attname pkey
      from pg_catalog.pg_constraint c join pg_catalog.pg_class f on f.oid = c.confrelid join pg_catalog.pg_namespace n on n.oid = f.relnamespace
      join lateral unnest(c.conkey, c.confkey) with ordinality x(ck, fk, o) on true
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = x.ck join pg_catalog.pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = x.fk
      join tenancy.tables t on t.table_name = n.nspname || '.' || f.relname and t.kind in ('owned','child')
     where c.conrelid = v_rel and c.contype = 'f' and a.attname <> coalesce(r.owner_column, '') and fa.attname <> coalesce(t.owner_column, '') and c.confrelid <> c.conrelid
       and (array_length(c.conkey, 1) = 1 or fa.attname = 'id')
     group by 1, 2, 3 order by 1, 2
  loop v_args := v_args || format(', %L, %L, %L', k.col, k.parent, k.pkey); end loop;
  if r.kind = 'child' and position(quote_literal(r.parent_column) || ', ' || quote_literal(r.parent_table) in v_args) = 0 then
    v_args := v_args || format(', %L, %L, %L', r.parent_column, r.parent_table, r.parent_key);
  end if;
  execute format('drop trigger if exists a0000_tenant on %s', p_table);
  execute format('create trigger a0000_tenant before insert or update on %s for each row execute function tenancy.guard(%L%s)', p_table, coalesce(r.owner_column, ''), v_args);
  if r.kind = 'owned' then
    if not exists (select 1 from pg_catalog.pg_constraint c join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
                    where c.conrelid = v_rel and c.contype = 'f' and c.confrelid = 'public.tenants'::regclass and a.attname = r.owner_column) then
      execute format('alter table %s add constraint %I foreign key (%I) references public.tenants(id)', p_table, left(v_short, 50) || '_rto_fk', r.owner_column);
    end if;
    if not exists (select 1 from pg_catalog.pg_index i join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
                    where i.indrelid = v_rel and a.attname = r.owner_column and i.indpred is null) then
      execute format('create index %I on %s (%I)', left(v_short, 50) || '_rto_idx', p_table, r.owner_column);
    end if;
    execute format('alter table %s alter column %I set not null', p_table, r.owner_column);
  end if;
end $$;
revoke all on function tenancy.attach(text) from public, anon, authenticated, service_role;

-- 5. A unique rule on business values holds inside one RTO. Foreign keys to it are made again with the RTO in them; from a child table
-- (which does not name its RTO) the guard's link check takes over.
create or replace function tenancy.unique_per_rto(p_table text, p_name text) returns void language plpgsql set search_path = '' as $$
declare r tenancy.tables; v_def text; v_con "char"; k record; v_cols text;
begin
  select * into strict r from tenancy.tables where table_name = p_table and kind = 'owned';
  select c.contype, pg_catalog.pg_get_constraintdef(c.oid) into v_con, v_def from pg_catalog.pg_constraint c where c.conrelid = p_table::regclass and c.conname = p_name;
  if v_con is null then
    select pg_catalog.pg_get_indexdef(i.indexrelid) into v_def from pg_catalog.pg_index i join pg_catalog.pg_class x on x.oid = i.indexrelid where i.indrelid = p_table::regclass and x.relname = p_name;
    if v_def is null then raise exception 'No unique rule % on %', p_name, p_table; end if;
    if v_def like '%' || r.owner_column || '%' then return; end if;
    execute format('drop index %I.%I', split_part(p_table, '.', 1), p_name);
    execute regexp_replace(v_def, '(USING \w+ )\(', '\1(' || r.owner_column || ', ');
    return;
  end if;
  if v_def like '%' || r.owner_column || '%' then return; end if;
  create temp table if not exists _fk(tbl text, name text, def text, kind text, col text) on commit drop;
  delete from _fk where true;
  insert into _fk select c.conrelid::regclass::text, c.conname, pg_catalog.pg_get_constraintdef(c.oid), t.kind, t.owner_column
    from pg_catalog.pg_constraint c join pg_catalog.pg_class f on f.oid = c.conrelid join pg_catalog.pg_namespace n on n.oid = f.relnamespace
    join pg_catalog.pg_constraint u on u.conrelid = c.confrelid and u.conname = p_name and u.conindid = c.conindid
    join tenancy.tables t on t.table_name = n.nspname || '.' || f.relname
   where c.contype = 'f' and c.confrelid = p_table::regclass;
  for k in select * from _fk loop execute format('alter table %s drop constraint %I', k.tbl, k.name); end loop;
  execute format('alter table %s drop constraint %I', p_table, p_name);
  execute format('alter table %s add constraint %I %s', p_table, p_name, regexp_replace(v_def, '(PRIMARY KEY|UNIQUE( NULLS NOT DISTINCT)?) \(', '\1 (' || r.owner_column || ', '));
  for k in select * from _fk where kind = 'owned' loop
    v_cols := regexp_replace(regexp_replace(k.def, 'FOREIGN KEY \(', 'FOREIGN KEY (' || k.col || ', '), '(REFERENCES [^(]+)\(', '\1(' || r.owner_column || ', ');
    v_cols := regexp_replace(v_cols, 'ON DELETE SET NULL', 'ON DELETE SET NULL (' || substring(k.def from 'FOREIGN KEY \(([^)]+)\)') || ')');
    execute format('alter table %s add constraint %I %s', k.tbl, k.name, v_cols);
  end loop;
end $$;
revoke all on function tenancy.unique_per_rto(text, text) from public, anon, authenticated, service_role;

do $$ declare x text[]; begin
  for x in select array[t, n] from (values
    ('hr.att_divisions','att_divisions_name'),
    ('hr.att_notices','att_notices_pkey'),
    ('hr.att_settings','att_settings_pkey'),
    ('hr.leave_types','leave_types_code_key'),
    ('hr.locations','locations_name_key'),
    ('hr.optional_holiday_rules','optional_holiday_rules_pkey'),
    ('hr.pay_schedules','pay_schedules_name_key'),
    ('hr.settings','settings_pkey'),
    ('hr.sign_requests','sign_requests_reference_key'),
    ('hr.sign_template_parts','sign_template_parts_name'),
    ('hr.sign_templates','sign_templates_one_application_form_default'),
    ('hr.sign_templates','sign_templates_one_default'),
    ('hr.sign_templates','sign_templates_system_key_idx'),
    ('hr.staff_profiles','staff_profiles_staff_number_key'),
    ('hr.staff_profiles','staff_profiles_email_key'),
    ('hr.staff_profiles','staff_profiles_phone_key'),
    ('hr.staff_role_types','staff_role_types_pkey'),
    ('hr.staff_role_types','staff_role_types_label_key'),
    ('hr.xero_link','xero_link_pkey'),
    ('public.acm_batches','acm_batches_code_key'),
    ('public.acm_outbox','acm_outbox_dedupe_key_key'),
    ('public.acm_reasons','acm_reasons_pkey'),
    ('public.acm_retention_policies','acm_retention_policies_record_type_key'),
    ('public.admin_menu_layout','admin_menu_layout_pkey'),
    ('public.admin_view_accounts','admin_view_accounts_pkey'),
    ('public.agency_invitations','agency_invitations_one_pending_per_email'),
    ('public.agency_onboarding_blank_cache','agency_onboarding_blank_cache_pkey'),
    ('public.application_declaration_texts','application_declaration_texts_pkey'),
    ('public.application_declaration_texts','application_declaration_texts_one_active'),
    ('public.application_status_transitions','application_status_actions_pkey'),
    ('public.application_status_transitions','application_status_transitions_one_primary'),
    ('public.application_statuses','application_statuses_pkey'),
    ('public.application_statuses','application_statuses_sort_key'),
    ('public.asm_attempts','asm_attempts_receipt_no_key'),
    ('public.asm_office_use_settings','asm_office_use_settings_pkey'),
    ('public.axcelerate_class_sides','axcelerate_class_sides_pkey'),
    ('public.booking_hosts','booking_hosts_handle_key'),
    ('public.brand_letterheads','brand_letterheads_one_active'),
    ('public.business_rule_categories','business_rule_category_name'),
    ('public.business_rules','business_rules_scope_key_identifier_key'),
    ('public.certificate_signing_keys','certificate_signing_keys_one_active'),
    ('public.class_reschedule_rules','class_reschedule_rules_course_idx'),
    ('public.cms_certificate_templates','cms_certificate_templates_name'),
    ('public.cms_certificate_templates','cms_certificate_templates_one_default'),
    ('public.cms_flyer_templates','cms_flyer_templates_name'),
    ('public.cms_flyer_templates','cms_flyer_templates_one_default'),
    ('public.comm_teams','comm_teams_name'),
    ('public.comms_testing_mode','comms_testing_mode_pkey'),
    ('public.communication_templates','communication_templates_key_key'),
    ('public.compliance_policies','compliance_policies_slug_key'),
    ('public.compliance_policies','compliance_policies_source'),
    ('public.compliance_rule_events','compliance_rule_events_dedup_key_key'),
    ('public.compliance_settings','compliance_settings_pkey'),
    ('public.document_backup_items','document_backup_items_source_key_version_key'),
    ('public.document_backup_settings','document_backup_settings_pkey'),
    ('public.enrollment_applications','idx_applications_reference'),
    ('public.enrollment_students','enrollment_students_email_unique'),
    ('public.enrollment_students','enrollment_students_phone_unique'),
    ('public.enrollment_students','enrollment_students_student_number_key'),
    ('public.finance_fee_types','finance_fee_types_code_key'),
    ('public.finance_report_runs','finance_report_runs_day_kind_recipient_key'),
    ('public.induction_templates','induction_templates_version_key'),
    ('public.locations','locations_name_key'),
    ('public.locations','locations_avetmiss_location_id_key'),
    ('public.locations','locations_name_no_duplicate'),
    ('public.notification_legacy_event_settings','notification_legacy_event_settings_pkey'),
    ('public.payments','payments_receipt_number_key'),
    ('public.qi_survey_link_key','qi_survey_link_key_pkey'),
    ('public.qualification_status_reasons','qualification_status_reasons_status_label_key'),
    ('public.staff_mfa_settings','staff_mfa_settings_pkey'),
    ('public.status_reasons','status_reasons_label'),
    ('public.status_reasons','status_reasons_one_other'),
    ('public.student_invoices','student_invoices_source_external_id_key'),
    ('public.studio_form_responses','studio_form_responses_reference_key'),
    ('public.support_cases','support_cases_case_no_key'),
    ('public.support_notification_recipients','support_notification_recipients_email_key'),
    ('public.support_tickets','support_tickets_ref_key'),
    ('public.tuition_promo_codes','tuition_promo_codes_code_key'),
    ('public.unit_delivery_settings','unit_delivery_settings_pkey'),
    ('skyline_private.agent_document_start','agent_document_start_pkey'),
    ('skyline_private.document_form_start','document_form_start_pkey'),
    ('hr.staff_profiles','staff_profiles_auth_user_id_key'),
    ('public.cms_permissions','cms_permissions_pkey'),
    ('public.axcelerate_import_choices','axcelerate_import_choices_pkey'),
    ('public.acm_agreements','acm_agreements_agency_id_version_key'),
    ('public.acm_bank_accounts','acm_bank_accounts_agency_id_version_key'),
    ('public.acm_rate_versions','acm_rate_versions_agency_id_version_key'),
    ('public.acm_tax_profiles','acm_tax_profiles_agency_id_version_key'),
    ('public.acm_batches','acm_batches_agency_id_type_name_base_sequence_key'),
    ('public.acm_direct_repayments','acm_direct_repayments_agency_id_bank_reference_key')
  ) v(t, n) loop perform tenancy.unique_per_rto(x[1], x[2]); end loop;
end $$;

-- 6. Attach the guard everywhere.
do $$ declare t text; begin for t in select table_name from tenancy.tables where kind in ('owned','child') order by 1 loop perform tenancy.attach(t); end loop; end $$;
