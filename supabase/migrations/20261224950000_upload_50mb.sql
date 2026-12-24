-- UPLOAD-50MB (owner 2026-12-24: "Don't put limit 25 mb plz make it 100 mb"; owner chose 50 MB now, the most the hosted project's
-- storage accepts per file today, 100 MB later once that project setting is raised): a unit's resources (Add files or ZIP, AI Bulk Upload)
-- take files and ZIPs up to 50 MiB. The Business Rule lms.bulk_max_mib may go up to 50 and is published at 50 (a new version with an audit
-- row, as Manage Rules writes it), and lms.unit_upload_max_bytes likewise at 52428800 bytes; the review's size check (lms_bulk_admin) and the installed fallback (lms_bulk_policy) use 50 as the
-- ceiling; the two storage buckets (unit-content, lms-bulk-resources) accept 50 MiB. The Edge Functions unit-content-upload and
-- lms-bulk-worker use the same 50 ceiling. Storage access policies are unchanged. Rollback (manual): publish 25, registration max 25,
-- least(25, ...) and the buckets back to 26214400.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int;
begin
  -- rule-policy: business lms.bulk_max_mib The upload size rules are published at 50 MiB and checked after publishing.
  select * into r from public.business_rules where scope_key = '' and identifier = 'lms.bulk_max_mib';
  if not found then raise exception 'UPLOAD-50MB: rule lms.bulk_max_mib is missing'; end if;
  update public.business_rules set registration = jsonb_set(registration, '{max}', '50'::jsonb) where id = r.id returning * into r;
  -- rule-policy: business lms.bulk_max_mib The upload size rules are published at 50 MiB and checked after publishing.
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then raise exception 'UPLOAD-50MB: rule lms.bulk_max_mib has no published version'; end if;
  if cur.definition->'value' <> '50'::jsonb then
    d := cur.definition || jsonb_build_object('value', 50, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-24: unit resources up to 50 MB per file and per ZIP', cur.definition, d);
  end if;
  -- The learning file limit (lms.unit_upload_max_bytes, bytes) follows the bucket: maximum and published value 50 MiB.
  -- rule-policy: business lms.bulk_max_mib The upload size rules are published at 50 MiB and checked after publishing.
  select * into r from public.business_rules where scope_key = '' and identifier = 'lms.unit_upload_max_bytes';
  if not found then raise exception 'UPLOAD-50MB: rule lms.unit_upload_max_bytes is missing'; end if;
  -- rule-policy: business lms.bulk_max_mib The upload size rules are published at 50 MiB and checked after publishing.
  update public.business_rules set registration = jsonb_set(registration, '{maximum}', '52428800'::jsonb) where id = r.id returning * into r;
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  -- rule-policy: business lms.bulk_max_mib The upload size rules are published at 50 MiB and checked after publishing.
  if not found then raise exception 'UPLOAD-50MB: rule lms.unit_upload_max_bytes has no published version'; end if;
  if cur.definition->'value' <> '52428800'::jsonb then
    d := cur.definition || jsonb_build_object('value', 52428800, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-24: unit learning files up to 50 MB', cur.definition, d);
  end if;
  -- rule-policy: business lms.bulk_max_mib The upload size rules are published at 50 MiB and checked after publishing.
  if public.business_rule_evaluate('', 'lms.bulk_max_mib', '{}') <> '50'::jsonb
     or public.business_rule_evaluate('', 'lms.unit_upload_max_bytes', '{}') <> '52428800'::jsonb then
    raise exception 'UPLOAD-50MB: the upload size rules do not read back at 50 MiB';
  end if;
end $$;

-- The two buckets accept 50 MiB per object (Edge Functions and the review store files here; access policies unchanged).
-- rule-policy: technical upload-50mb 2026-12-24 owner (UPLOAD-50MB): storage takes what the size rule allows; no new value.
update storage.buckets set file_size_limit = 52428800 where id in ('unit-content', 'lms-bulk-resources');

-- The review's size check and the installed fallback: the ceiling 25 becomes 50 (each anchor exactly once; re-running changes nothing).
do $p$
declare d text; n int;
  -- rule-policy: business lms.bulk_max_mib The old 25 MiB ceiling, found once in each function and replaced by 50.
  a1 constant text := 'least(25,floor((settings->>''max_mib'')::numeric)::integer) * 1048576';
  a2 constant text := '{"max_mib":25,';
begin
  -- rule-policy: business lms.bulk_max_mib Each file in the review is within the published size, 50 MiB at most.
  d := pg_get_functiondef('public.lms_bulk_admin(text,jsonb)'::regprocedure);
  if position('least(50,floor' in d) = 0 then
    n := (length(d) - length(replace(d, a1, ''))) / length(a1);
    if n <> 1 then raise exception 'UPLOAD-50MB anchor 1 found % times', n; end if;
    -- rule-policy: business lms.bulk_max_mib Each file is within the published size (50 MiB at most).
    execute replace(replace(d, a1, replace(a1, 'least(25,', 'least(50,')), '(25 MiB at most)', '(50 MiB at most)');
  end if;
  -- rule-policy: business lms.bulk_max_mib The installed upload size is 50 MiB once this has run (re-running changes nothing).
  d := pg_get_functiondef('public.lms_bulk_policy(uuid)'::regprocedure);
  if position('{"max_mib":50,' in d) = 0 then
    n := (length(d) - length(replace(d, a2, ''))) / length(a2);
    if n <> 1 then raise exception 'UPLOAD-50MB anchor 2 found % times', n; end if;
    -- rule-policy: business lms.bulk_max_mib Installed upload size, used only while the setting has no published value.
    execute replace(d, a2, '{"max_mib":50,');
  end if;
end $p$;
