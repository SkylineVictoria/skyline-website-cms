-- PASSWORD-SIX (owner 2026-12-09: "password should be minimum 6 characters; enforce this rule on admin, student and staff, not different
-- everywhere"): the two Business Rules for the shortest password, auth.password_min_students_agents (students, agents, admins, portal
-- accounts) and auth.password_min_staff (staff set-password link), may go down to 6 and are published at 6. The pages and the Edge
-- Functions (staff-onboarding, portal-self-register, document-signing) read the same rules with 6 as their floor. No table or function
-- changes; a new published version per rule with an audit row, as the Manage Rules screen writes it. Rollback (manual): publish 10 / 12
-- again and set registration min back to 10 / 12.
set local lock_timeout='5s';
set local statement_timeout='60s';

do $$
declare r public.business_rules; cur public.business_rule_versions; d jsonb; vid uuid; nextv int; k text;
begin
  foreach k in array array['auth.password_min_students_agents', 'auth.password_min_staff'] loop
    select * into r from public.business_rules where scope_key = '' and identifier = k;
    if not found then raise exception 'PASSWORD-SIX: rule % is missing', k; end if;
    update public.business_rules set registration = jsonb_set(registration, '{min}', '6'::jsonb) where id = r.id returning * into r;
    select * into cur from public.business_rule_versions where rule_id = r.id and state = 'published' order by starts_on desc, version desc limit 1;
    if not found then raise exception 'PASSWORD-SIX: rule % has no published version', k; end if;
    if cur.definition->'value' = '6'::jsonb then continue; end if;
    d := cur.definition || jsonb_build_object('value', 6, 'starts_on', to_char(current_date, 'YYYY-MM-DD'), 'ends_on', '');
    perform public.business_rule_validate(d, r.registration);
    select coalesce(max(version), 0) + 1 into nextv from public.business_rule_versions where rule_id = r.id;
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'draft';
    update public.business_rule_versions set state = 'superseded' where rule_id = r.id and state = 'published' and starts_on = current_date;
    insert into public.business_rule_versions(rule_id, version, state, origin, definition, starts_on, ends_on, published_at)
      values (r.id, nextv, 'published', 'administrator', d, current_date, null, clock_timestamp()) returning id into vid;
    perform public.business_rule_index_version(vid, d);
    insert into public.business_rule_audit_logs(scope_key, rule_id, action, actor, reason, before_data, after_data)
      values ('', r.id, 'publish', null, 'Owner 2026-12-09: the shortest password is 6 characters for every account', cur.definition, d);
  end loop;
  if public.rule_int('auth.password_min_students_agents', -1) <> 6 or public.rule_int('auth.password_min_staff', -1) <> 6 then
    raise exception 'PASSWORD-SIX: the password rules do not read back at 6';
  end if;
end $$;
