-- SOCIAL-TIMER-BACK (owner, 2027-01-02: asked "Should I turn the posting timer back on?" and answered "Yes, turn it on").
-- The Social task returns to the five-minute system tick. It was one of the twenty tasks taken off on 2026-12-30 (TASKS-REMOVED);
-- the other nineteen stay off. With it, an approved post goes out at its scheduled time, a post waiting past its time goes back to
-- draft, and the enquiry, inbox, review and result follow-ups of Social run again. Nothing posts while testing mode is on or while
-- no account is connected.
-- rules-register: SOCIAL-TIMER-BACK
insert into public.system_tick_tasks(task, kind) values ('social', 'tick') on conflict (task) do update set enabled = true;

do $s$
declare d text := pg_get_functiondef('public.system_tick()'::regprocedure); a text := $a$        when 'regulatory-watch' then public.regulatory_watch_dispatch()::text$a$; n int;
begin
  if position($x$when 'social' then$x$ in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, a, ''))) / length(a);
  if n <> 1 then raise exception 'SOCIAL-TIMER-BACK: the place in system_tick was found % times, expected once', n; end if;
  -- rule-policy: technical social-timer-back 2027-01-02 owner (SOCIAL-TIMER-BACK): the Social task runs on the tick again; no configurable value.
  execute replace(d, a, $b$        when 'social' then public.social_tick()::text -- rule-policy: technical social-timer-back 2027-01-02 owner (SOCIAL-TIMER-BACK): no configurable value
$b$ || a);
end $s$;
