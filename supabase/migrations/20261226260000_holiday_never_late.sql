-- HR-PORTAL-TIDY (owner 2026-12-25): "Do not mark anyone Late or Not done on a public holiday." A punch in on a confirmed public holiday of the office's
-- state is never late. Only the late mark changes: punches, breaks, hours, leave and pay are calculated as before.
-- rules-register: HR-PORTAL-TIDY
do $mig$
declare v text := pg_get_functiondef('hr.att_day_json(uuid)'::regprocedure); v_old text := 'if v_first is not null and coalesce(d.rules->''workDays'''; v_new text;
begin
 if (length(v) - length(replace(v, v_old, ''))) / length(v_old) <> 1 then raise exception 'hr.att_day_json is not as expected; nothing was changed.'; end if;
 v_new := 'if v_first is not null and not exists (select 1 from hr.public_holidays h join hr.att_divisions v on v.id = d.division_id where h.holiday_date = d.work_date and h.state = v.state and h.status = ''confirmed'' and not h.is_optional)
   and coalesce(d.rules->''workDays''';
 execute replace(v, v_old, v_new);
end $mig$;
