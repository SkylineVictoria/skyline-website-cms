-- INDUCTION-SESSIONS-PAGE (owner 2026-12-21: "showing too much records will cause a lot of load"): the induction sessions are read a page at a
-- time instead of the newest 100 at once (older sessions fell off the list and could not be searched).
--   * induction_sessions_page(scope, search, from, to, after, limit): LMS › Inductions. scope 'current' = today and later (Melbourne date,
--     all of them, earliest first, at most 200); scope 'past' = before today, newest first, 25 at a time (keyset: the last row's start and
--     id), with the number of past sessions that match. Search (name, the automatic name, who created it, the date as DD/MM/YYYY) and the date
--     range run in the database, so any session can be found. The Expected / Attended / Did not join counts only for the rows returned.
--   * induction_overview (Students › Induction): the running and scheduled sessions plus the 10 latest past ones (was the newest 100, each
--     with its confirmed students); the counts added by INDUCTION-MOVE are left out there (that screen does not show them).
--   * index induction_sessions(starts_at desc, id desc) for the pages.
-- No AVETMISS data. Display and loading only.
-- rules-register: none display only (paging of a list; no rule changes)
-- rule-policy: technical induction-sessions-page 2026-12-21 owner (INDUCTION-SESSIONS-PAGE): page size and list order only; no configurable value.

create index if not exists induction_sessions_starts_idx on public.induction_sessions(starts_at desc, id desc);

-- the name a session shows: the stored one, else "21 Dec · Morning induction" (as src/lib/inductionSession.ts autoSessionName)
create or replace function skyline_private.induction_session_label(s public.induction_sessions) returns text
language sql stable set search_path = '' as $$
  select coalesce(nullif(btrim(s.name), ''),
    to_char(s.starts_at at time zone 'Australia/Melbourne', 'FMDD Mon') || ' · '
    || case when extract(hour from s.starts_at at time zone 'Australia/Melbourne') < 12 then 'Morning'
            when extract(hour from s.starts_at at time zone 'Australia/Melbourne') < 17 then 'Afternoon' else 'Evening' end || ' induction')
$$;
revoke all on function skyline_private.induction_session_label(public.induction_sessions) from public, anon, authenticated;

create or replace function skyline_private.induction_session_match(s public.induction_sessions, p_scope text, p_today date, p_q text, p_from date, p_to date)
returns boolean language sql stable security definer set search_path = public as $$
  select (case when p_scope = 'current' then skyline_private.induction_session_day(s) >= p_today else skyline_private.induction_session_day(s) < p_today end)
     and (p_from is null or skyline_private.induction_session_day(s) >= p_from)
     and (p_to is null or skyline_private.induction_session_day(s) <= p_to)
     and (p_q is null or position(p_q in lower(skyline_private.induction_session_label(s) || ' ' || coalesce(s.started_by_name, '') || ' '
                                               || to_char(skyline_private.induction_session_day(s), 'DD/MM/YYYY'))) > 0)
$$;
revoke all on function skyline_private.induction_session_match(public.induction_sessions, text, date, text, date, date) from public, anon, authenticated;

create or replace function public.induction_sessions_page(p_scope text, p_q text default null, p_from date default null, p_to date default null,
  p_after jsonb default null, p_limit integer default 25) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.course_intake_today(); v_q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 200); v_after_at timestamptz := (p_after->>'startsAt')::timestamptz; v_after_id uuid := (p_after->>'id')::uuid;
  v_rows jsonb; v_total integer;
begin
  if not skyline_private.induction_reviewer() then raise exception 'Reviewer access required' using errcode = '42501'; end if;
  if coalesce(p_scope, '') not in ('current', 'past') then raise exception 'Choose current or past sessions.' using errcode = '22023'; end if;
  if p_scope = 'past' then
    select count(*) into v_total from public.induction_sessions s where skyline_private.induction_session_match(s, p_scope, v_today, v_q, p_from, p_to);
    select coalesce(jsonb_agg(skyline_private.induction_session_json(x) || skyline_private.induction_session_counts(x) order by x.starts_at desc, x.id desc), '[]'::jsonb) into v_rows
      from (select * from public.induction_sessions s
             where skyline_private.induction_session_match(s, p_scope, v_today, v_q, p_from, p_to)
               and (v_after_at is null or (s.starts_at, s.id) < (v_after_at, v_after_id))
             order by s.starts_at desc, s.id desc limit v_limit + 1) x;
  else
    select coalesce(jsonb_agg(skyline_private.induction_session_json(x) || skyline_private.induction_session_counts(x) order by x.starts_at, x.id), '[]'::jsonb) into v_rows
      from (select * from public.induction_sessions s
             where skyline_private.induction_session_match(s, p_scope, v_today, v_q, p_from, p_to)
             order by s.starts_at, s.id limit v_limit + 1) x;
  end if;
  return jsonb_build_object('sessions', case when jsonb_array_length(v_rows) > v_limit then v_rows - v_limit else v_rows end,
    'more', jsonb_array_length(v_rows) > v_limit, 'total', v_total, 'today', v_today);
end $$;
revoke all on function public.induction_sessions_page(text, text, date, date, jsonb, integer) from public, anon;
grant execute on function public.induction_sessions_page(text, text, date, date, jsonb, integer) to authenticated;

-- Students › Induction: the running and scheduled sessions plus the 10 latest past ones; no counts there
do $patch$
declare d text := replace(pg_get_functiondef('public.induction_overview()'::regprocedure), chr(13), '');
  a1 text := 'skyline_private.induction_session_json(s) || skyline_private.induction_session_counts(s) || jsonb_build_object(';
  b1 text := 'skyline_private.induction_session_json(s) || jsonb_build_object(';
  a2 text := 'from (select * from public.induction_sessions order by starts_at desc limit 100) s)';
  b2 text := 'from (select * from public.induction_sessions where ended_at is null and now() < ends_at'
          || ' union all (select * from public.induction_sessions where not (ended_at is null and now() < ends_at) order by starts_at desc limit 10)) s)';
begin
  if (length(d) - length(replace(d, a1, ''))) / length(a1) <> 1 then raise exception 'INDUCTION-SESSIONS-PAGE: overview anchor 1 not found once'; end if;
  if (length(d) - length(replace(d, a2, ''))) / length(a2) <> 1 then raise exception 'INDUCTION-SESSIONS-PAGE: overview anchor 2 not found once'; end if;
  execute replace(replace(d, a1, b1), a2, b2);
end $patch$;
