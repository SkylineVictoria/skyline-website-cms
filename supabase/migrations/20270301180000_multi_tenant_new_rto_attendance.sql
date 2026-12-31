-- MULTI-TENANT phase 6: the first attendance rule of a new organisation said "allow" for a punch away from the office, a word the rules do not know. It is "block" now, as the
-- first organisation has it; until the office is on the map nobody can punch by location anyway, and an Admin can change it in Settings, Attendance.
-- rules-register: none corrects a starting value, no rule changes
do $$
begin
  if tenancy.rewrite(array['tenancy.provision'], '''outside'', ''allow''', '''outside'', ''block''') <> 1 then raise exception 'The starting values were not found as expected'; end if;
  -- a rule is never changed: the corrected one is added after it, from the same day
  insert into hr.att_rules(scope, scope_id, starts_on, rules, tenant_id)
    select r.scope, r.scope_id, r.starts_on, jsonb_set(r.rules, '{outside}', '"block"'), r.tenant_id from hr.att_rules r
     where r.rules->>'outside' = 'allow' and not exists (select 1 from hr.att_rules n where n.scope = r.scope and n.scope_id is not distinct from r.scope_id and n.id > r.id);
end $$;
