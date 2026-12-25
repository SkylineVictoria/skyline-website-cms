-- NO-QUESTION-IN-APP (owner 2026-12-25): the desktop app is on SLIT's own computers and staff sign the recording notice on paper, so the app no longer asks
-- anyone to confirm it. It links and records from the punch in, as soon as a staff member is signed in. Nobody is marked as having accepted.
--   hr.att_settings.ask_notice   Settings › Attendance, "Ask staff to confirm in the desktop app" (off); on = as before, each person confirms every new notice
-- The words of the notice follow the setting (a new version). The red dot and the word Recording in the tray stay.
-- rules-register: NO-QUESTION-IN-APP
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- rule-policy: technical no-question-in-app 2026-12-25 owner (NO-QUESTION-IN-APP): an Admin sets it in Settings › Attendance; the rule is on All rules.
alter table hr.att_settings add column ask_notice boolean not null default false;

create function pg_temp.patch(f regprocedure, a text, b text) returns void language plpgsql as $fn$
declare d text := pg_get_functiondef(f); n integer := (length(d) - length(replace(d, a, ''))) / length(a);
begin
 if n <> 1 then raise exception 'NO-QUESTION-IN-APP: % found % times in %', a, n, f; end if;
 execute replace(d, a, b);
end $fn$;

-- May this person's computer record? Not asked in the app: yes. Asked: only after they confirmed the current notice.
create or replace function hr.att_accepted(p_profile uuid) returns boolean
language sql stable security definer set search_path = hr, pg_temp as $fn$
 select not (select s.ask_notice from hr.att_settings s where s.id)
  or exists (select 1 from hr.att_notice_acceptances a where a.profile_id = p_profile and a.version = (select max(version) from hr.att_notices));
$fn$;

select pg_temp.patch('public.hr_att_me()', $a$'date', n.created_at, 'acceptedAt',$a$, $b$'date', n.created_at, 'ask', s.ask_notice, 'acceptedAt',$b$);
-- rule-policy: technical no-question-in-app 2026-12-25 owner (NO-QUESTION-IN-APP): whether the app asks staff to confirm is a switch in Settings › Attendance.
select pg_temp.patch('public.hr_att_config_save(text,jsonb)', $a$start_minutes = coalesce((p->>'start_minutes')::integer, start_minutes),$a$,
 $b$start_minutes = coalesce((p->>'start_minutes')::integer, start_minutes), ask_notice = coalesce((p->>'ask_notice')::boolean, ask_notice),$b$);

select pg_temp.patch('hr.att_notice_sync()', $a$'words', 3$a$, $b$'words', 4, 'ask', s.ask_notice$b$);
select pg_temp.patch('hr.att_notice_sync()', $a$jsonb_build_object('title', 'Your choice', 'text', 'If you do not accept, the app records nothing and you can still punch in and out on the website.')$a$,
 $b$case when s.ask_notice then jsonb_build_object('title', 'Your choice', 'text', 'If you do not accept, the app records nothing and you can still punch in and out on the website.')
   else jsonb_build_object('title', 'No question in the app', 'text', 'The app does not ask you again. It records from your punch in on any computer where you are signed in to the Skyline app. Questions: ask HR.') end$b$);
-- REMOVE-RECORDING-SIGN: the desktop app (1.0.3) no longer shows a red dot or the word Recording in the tray, so the notice no longer says it does.
select pg_temp.patch('hr.att_notice_sync()', $a$ Recording stops on every break and when you punch out. A red dot and the word Recording show in the tray while it runs.$a$,
 $b$ Recording stops on every break and when you punch out.$b$);
select hr.att_notice_sync();
commit;
