-- rule-policy: technical weekend-backup-rule 2026-12-15 owner: save one backup choice on each batch and apply it to holiday weeks as the timetable is laid.

-- A booking identifies whether the scheduler used the saved rule or staff added it by hand.
do $usage$
-- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Use the existing backup read function so the screen and calendar share attribution.
declare definition text := pg_get_functiondef('public.batch_backup_hours(uuid)'::regprocedure);
        anchor text := $a$'reason', public.batch_class_tag(c.id, c.session_date)->>'backup'$a$;
begin
 -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Refuse to patch an unexpected SQL definition.
 if strpos(definition, anchor) = 0 then raise exception 'Re-read batch_backup_hours before applying this migration.'; end if;
 execute replace(definition, anchor, $a$
   -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: show actual use of the saved rule from the class audit record.
   'ruleApplied', exists (select 1 from public.lms_audit_log l where l.entity = 'class' and l.entity_id = c.id::text
     and l.action = 'backup_class_added' and l.after->>'rule' = 'true'),
   'reason', public.batch_class_tag(c.id, c.session_date)->>'backup'$a$);
end $usage$;

create function public.batch_backup_settings(p_batch uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, public as $$
 select jsonb_build_object('rule', b.backup_rule, 'weeks', public.batch_backup_hours(p_batch),
   'weeklyClasses', coalesce((select jsonb_agg(jsonb_build_object('weekday', t.weekday, 'start', t.start_time, 'end', t.end_time))
     from public.batch_week_times t where t.batch_id = b.id), '[]'::jsonb))
 from public.intake_batches b where b.id = p_batch;
$$;
revoke all on function public.batch_backup_settings(uuid) from public, anon;
grant execute on function public.batch_backup_settings(uuid) to authenticated;

create function public.batch_backup_rule_save(p_batch uuid, p_rule jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
 b public.intake_batches;
 how text;
 slot jsonb;
 slots jsonb;
 day_no integer;
 starts time;
 ends time;
 next_rule jsonb;
 removed public.class_sessions;
 week_start date;
 old_sync text := coalesce(current_setting('lms.master_sync', true), '');
begin
 -- rule-policy: security weekend-backup-rule 2026-12-15 owner: only batch managers edit a Regular or PreReq batch's recurring backup choice.
 if not public.batch_admin() then
   -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Validate backup settings before applying them.
   raise exception 'Only an Admin or RTO Manager can change the backup rule.' using errcode = '42501';
 end if;
 select * into b from public.intake_batches where id = p_batch and archived_at is null for update;
 -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: recurring backup choices belong to Regular and PreReq batches.
 if not found or b.cohort_type not in ('regular', 'prerequisite') then
   -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Validate backup settings before applying them.
   raise exception 'Choose a Regular or PreReq batch.' using errcode = '22023';
 end if;

 if p_rule is not null then
   how := coalesce(p_rule->>'how', 'day');
   slots := coalesce(p_rule->'slots', '[]'::jsonb);
   if jsonb_typeof(p_rule) <> 'object' or jsonb_typeof(slots) <> 'array' then
     -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Validate backup settings before applying them.
     raise exception 'Choose weekend blocks or extra class hours.' using errcode = '22023';
   end if;
   -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: use the existing backup rule limits for both scheduling modes.
   if how = 'hours' then
     if jsonb_typeof(p_rule->'extra') is distinct from 'number' or (p_rule->>'extra')::numeric not between 0.25 and 4 then
       -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Validate backup settings before applying them.
       raise exception 'Choose between 15 minutes and 4 extra hours per class day.' using errcode = '22023';
     end if;
     next_rule := jsonb_build_object('how', how, 'extra', (p_rule->>'extra')::numeric, 'slots', '[]'::jsonb);
   elsif how = 'day' then
     for slot in select value from jsonb_array_elements(slots) loop
       day_no := (slot->>'weekday')::int;
       starts := (slot->>'start')::time;
       ends := (slot->>'end')::time;
       -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: newly selected recurring blocks are on Saturday or Sunday and fit within the existing slot limit.
       if day_no is null or starts is null or ends is null or ends <= starts or ends - starts > interval '8 hours'
         or (day_no not in (6, 7) and not coalesce(b.backup_rule->'slots' @> jsonb_build_array(slot), false)) then
         -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Validate backup settings before applying them.
         raise exception 'Choose a Saturday or Sunday block of up to 8 hours.' using errcode = '22023';
       end if;
     end loop;
     if jsonb_array_length(slots) > 0 then next_rule := jsonb_build_object('how', how, 'slots', slots); end if;
   else
     -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Validate backup settings before applying them.
     raise exception 'Choose weekend blocks or extra class hours.' using errcode = '22023';
   end if;
 end if;
 if b.backup_rule is not distinct from next_rule then return; end if;

 update public.intake_batches set backup_rule = next_rule where id = b.id;
 perform public.lms_audit('batch_backup_rule_saved', 'intake_batch', b.id::text, null, b.backup_rule, next_rule);

 -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: remember the choice on an inactive or empty batch for the next timetable lay.
 if not b.is_active or not public.batch_has_students(b.id) then return; end if;
 perform set_config('lms.master_sync', 'on', true);
 -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: replace only future unattended bookings generated by the previous rule. Keep staff changes and reported periods.
 for removed in
   delete from public.class_sessions c where c.batch_id = b.id and c.is_manual and c.status = 'scheduled'
     and c.session_date >= public.course_intake_today() and not public.avetmiss_period_locked(c.session_date)
     -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Preserve backups with attendance on that date.
     and not exists (select 1 from public.lms_attendance_register a where a.batch_id = b.id and a.class_date = c.session_date)
     -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: staff-edited generated bookings keep their chosen day, time and resources.
     and exists (select 1 from public.lms_audit_log l where l.entity = 'class' and l.entity_id = c.id::text
       and l.action = 'backup_class_added' and l.after->>'rule' = 'true')
     and not exists (select 1 from public.lms_audit_log l where l.entity = 'class' and l.entity_id = c.id::text
       and l.action in ('class_changed', 'class_restored_after_holiday'))
     and not exists (select 1 from public.class_session_changes l where l.session_id = c.id)
   returning c.*
 loop
   perform public.lms_audit('backup_class_replaced', 'class', removed.id::text, 'Batch backup rule changed', to_jsonb(removed), null);
 end loop;

 -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: apply on save across every remaining holiday week in the laid timetable.
 for week_start in
   select distinct public.week_monday(d)
     from public.intake_batch_units u
     cross join lateral unnest(public.course_backup_holidays(public.batch_course(b.id),
       greatest(u.start_date, public.week_monday(public.course_intake_today())), u.end_date)) d
     -- rule-policy: technical weekend-backup-rule 2026-12-15 owner: Limit immediate application to laid units with an upcoming teaching week.
     where u.batch_id = b.id and u.status <> 'cancelled' and u.end_date >= public.course_intake_today()
     order by 1
 loop
   perform public.batch_reconcile_holiday_week(b.id, week_start);
 end loop;
 perform set_config('lms.master_sync', old_sync, true);
end $$;
revoke all on function public.batch_backup_rule_save(uuid, jsonb) from public, anon;
grant execute on function public.batch_backup_rule_save(uuid, jsonb) to authenticated;
