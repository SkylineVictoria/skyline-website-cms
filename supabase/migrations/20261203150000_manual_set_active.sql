-- MANUAL-SET-ACTIVE (owner, 2026-12-03: "let Assign batch accept Active status and allow the admin to select Active"; asked whether to keep
-- the rule "an application becomes Active by itself when its Qualification moves to In Progress", chose "Override the rule").
--  * The status rules' existing staff move "Set to Active" (set_active, Admin role; all were turned off on 2026-11-27, no recorded owner
--    decision) is turned on from the open statuses (Draft to Enrolled). Rejected and Withdrawn stay off. Manage Rules can turn it off again.
--  * application_active_guard lets that one move through: change_application_status flags it (application.manual_active) while it sets
--    the status; every other way into Active (imports, scripts, other moves) is still refused unless the Qualification sync sets it.
-- No student data is changed by this migration.
-- rule-policy: technical manual-set-active 2026-12-03 owner (MANUAL-SET-ACTIVE): status rule rows, kept and changed in Manage Rules; no configurable value here.
update public.application_status_transitions set is_active = true
-- rule-policy: technical manual-set-active 2026-12-03 owner (MANUAL-SET-ACTIVE): the open statuses an Admin can set Active by hand; no configurable value here.
 where action_key = 'set_active' and to_status = 'active' and actor = 'staff' and not is_automatic
   and from_status in ('draft', 'submitted', 'under_review', 'action_required', 'offer_issued', 'offer_accepted', 'coe_issued', 'enrolled');

do $p$
declare d text; a text; n integer;
begin
 d := pg_get_functiondef('public.application_active_guard()'::regprocedure);
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 a := $a$if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then$a$;
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'application_active_guard anchor: %', n; end if;
 -- rule-policy: technical manual-set-active 2026-12-03 owner (MANUAL-SET-ACTIVE): an Admin's Set to Active move passes the guard; no configurable value.
 d := replace(d, a, $r$if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') and coalesce(current_setting('application.manual_active', true), '') <> 'on' then$r$);
 execute d;

 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 d := pg_get_functiondef('public.change_application_status(uuid,text,jsonb)'::regprocedure);
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 a := ' perform public.portal_set_application_status(a.id, t.to_status,';
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'change_application_status anchor 1: %', n; end if;
 -- rule-policy: technical manual-set-active 2026-12-03 owner (MANUAL-SET-ACTIVE): the Set to Active move is flagged for the guard; no configurable value.
 d := replace(d, a, $r$ perform set_config('application.manual_active', case when t.action_key = 'set_active' and t.to_status = 'active' then 'on' else '' end, true);
$r$ || a);
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 a := $a$ perform set_config('portal.status_notify', '', true);$a$;
 -- rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE / MANUAL-SET-ACTIVE): owner-chosen reschedule and Set to Active rules; no configurable value.
 n := (length(d) - length(replace(d, a, ''))) / length(a); if n <> 1 then raise exception 'change_application_status anchor 2: %', n; end if;
 d := replace(d, a, a || $r$
 perform set_config('application.manual_active', '', true);$r$);
 execute d;
end $p$;
