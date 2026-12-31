-- MULTI-TENANT phase 6 (owner 2026-12-31): one desktop app for every organisation. The computer learns the name of its organisation from the employee it is linked to, and a computer
-- that moves to another organisation ends its link here first, only while the person is punched out. Version 1.0.6 sends neither and keeps every answer it knows.
-- rules-register: MULTI-TENANT
do $$
begin
  if tenancy.rewrite(array['public.hr_att_agent'], 'if p_action = ''sync'' then', 'if p_action = ''leave'' then
  if hr.att_status(d.profile_id)->>''state'' <> ''out'' then return jsonb_build_object(''refused'', ''punched_in'', ''message'', ''Punch out first.''); end if;
  update hr.att_devices set cancelled_at = now(), recording = false, cancel_reason = ''The organisation was changed on this computer.'' where id = d.id;
  return jsonb_build_object(''ok'', true);
 end if;
 if p_action = ''sync'' then') <> 1
   or tenancy.rewrite(array['public.hr_att_agent'], 'v_status \|\| jsonb_build_object\(''sinceAge'',', 'v_status || jsonb_build_object(''organisation'', (select jsonb_build_object(''name'', t.name) from hr.staff_profiles q join public.tenants t on t.id = q.tenant_id where q.id = d.profile_id), ''sinceAge'',') <> 1 then
    raise exception 'hr_att_agent was not found as expected';
  end if;
end $$;
