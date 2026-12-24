-- UPLOAD-DIRECT (owner 2026-12-24: "Allow to upload big size" -> 500 MB per file, "Yes, add videos"): a unit's files (LMS › Units ›
-- Resources › Add files or ZIP) go from the browser straight to storage through unit-content-upload's prepare / finish steps, so a file
-- never passes through the function's memory. This migration lets the database and storage hold them:
--  * unit_contents.size_bytes may be up to 500 MiB (was 25 MiB; every existing row fits);
--  * bucket unit-content accepts 500 MiB per object and the video types video/mp4 and video/webm (access policies unchanged);
--  * every bucket that has no size of its own is set to 50 MiB, the project-wide size it has today, so raising the project's storage
--    setting to 500 MiB changes nothing for it (certificates, cms-media, student-documents, enrollment-documents and the like);
--  * the rule lms.unit_upload_max_bytes ("LMS learning file upload limit") may go up to 500 MiB and is published at 500 MiB.
-- AI Bulk Upload keeps its own 50 MiB (lms.bulk_max_mib, bucket lms-bulk-resources): bigger files are filed by hand.
-- The project's storage file size setting is raised to 500 MiB alongside (Supabase project settings, not SQL).
-- Rollback (manual): the check back to 26214400 (only while no row is bigger), the bucket back to 52428800 without the video types,
-- the rule back to 52428800.
set local lock_timeout='5s';
set local statement_timeout='60s';

-- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the largest unit file the table holds follows the storage limit; no new value.
alter table public.unit_contents drop constraint unit_contents_size_bytes_check;
alter table public.unit_contents add constraint unit_contents_size_bytes_check check (size_bytes is null or (size_bytes >= 1 and size_bytes <= 524288000));

-- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): storage takes what the unit file rule allows, videos included; no new value.
update storage.buckets set file_size_limit = 524288000,
  allowed_mime_types = (select array_agg(distinct t) from unnest(coalesce(allowed_mime_types, '{}') || array['video/mp4', 'video/webm']) t)
  where id = 'unit-content';

-- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): buckets without a size keep today's project-wide 50 MiB; no new value.
update storage.buckets set file_size_limit = 52428800 where file_size_limit is null;

do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int;
begin
  -- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the learning file limit is published at 500 MiB and read back.
  select * into r from public.business_rules where scope_key = '' and identifier = 'lms.unit_upload_max_bytes';
  if not found then raise exception 'UPLOAD-DIRECT: rule lms.unit_upload_max_bytes is missing'; end if;
  -- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the learning file limit may be set up to 500 MiB.
  update public.business_rules set registration = jsonb_set(registration, '{maximum}', '524288000'::jsonb) where id = r.id returning * into r;
  -- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the learning file limit is published at 500 MiB and read back.
  select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
  if not found then raise exception 'UPLOAD-DIRECT: rule lms.unit_upload_max_bytes has no published version'; end if;
  if cur.definition->'value' <> '524288000'::jsonb then
    d := cur.definition || jsonb_build_object('value', 524288000, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    -- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the learning file limit is published at 500 MiB and read back.
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    -- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the learning file limit is published at 500 MiB and read back.
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-24: unit files up to 500 MB, videos included', cur.definition, d);
  end if;
  -- rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): the learning file limit is published at 500 MiB and read back.
  if public.business_rule_evaluate('', 'lms.unit_upload_max_bytes', '{}') <> '524288000'::jsonb then
    raise exception 'UPLOAD-DIRECT: the learning file limit does not read back at 500 MiB';
  end if;
end $$;
