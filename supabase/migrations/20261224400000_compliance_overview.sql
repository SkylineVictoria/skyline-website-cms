-- COMPLIANCE-MODULE section 1 (owner 2026-12-23: "go ahead build section 1"): the Compliance menu item's Overview.
-- Two records behind it, never deleted. Admins and RTO Managers use Compliance; the CEO reads it (owner 2026-12-23: "yes follow spec"):
--   compliance_check_reviews  "Mark reviewed" on a compliance check, with a note (who, when): append-only.
--   compliance_daily_scores   one row per Melbourne day: how many checks were OK out of how many, and each check's state that day.
--                             Saved by the first admin who opens Compliance that day (the check runs from the records in the browser);
--                             later opens the same day bring that day's row up to date. Past days never change.
-- rules-register: COMPLIANCE-MODULE

-- ------------------------------------------------------------------------------------------------ who may use Compliance
-- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): Admins and RTO Managers do everything in Compliance; the CEO reads everything (and approves policies); students, agents and other staff see nothing; no configurable value.
create or replace function public.compliance_is_ceo() returns boolean language sql stable security definer set search_path = public as $$
  select public.staff_mfa_uid() is not null and exists (select 1 from public.cms_users u join public.cms_permissions p on p.user_id = u.auth_user_id and p.permission = 'finance.ceo'
    -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): stored value check or step; no configurable value.
    where u.auth_user_id = public.staff_mfa_uid() and u.status = 'Active' and not u.must_change_password);
$$;
create or replace function public.compliance_can_edit() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.cms_is_rto_manager(), false) or (coalesce(public.cms_is_admin(), false) and not public.compliance_is_ceo());
$$;
create or replace function public.compliance_can_read() returns boolean language sql stable security definer set search_path = public as $$
  select public.compliance_can_edit() or public.compliance_is_ceo();
$$;
create or replace function public.compliance_access() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('read', public.compliance_can_read(), 'edit', public.compliance_can_edit(), 'ceo', public.compliance_is_ceo(),
    'approve', coalesce(public.cms_is_admin(), false) or public.compliance_is_ceo(), 'switchView', public.admin_view_current() is not null);
$$;
revoke all on function public.compliance_is_ceo(), public.compliance_can_edit(), public.compliance_can_read(), public.compliance_access() from public, anon;
grant execute on function public.compliance_is_ceo(), public.compliance_can_edit(), public.compliance_can_read(), public.compliance_access() to authenticated, service_role;

create table if not exists public.compliance_check_reviews (
  id bigint generated always as identity primary key,
  tenant_id uuid default public.tenant_current(),
  check_id text not null check (check_id ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a review needs a note of at least 3 characters; no configurable value.
  note text not null check (char_length(btrim(note)) between 3 and 1000),
  state text check (state is null or state in ('ok', 'fix', 'watch', 'todo')),
  reviewed_by uuid,
  reviewer_name text,
  at timestamptz not null default now()
);
create index if not exists compliance_check_reviews_idx on public.compliance_check_reviews(check_id, at desc);
comment on table public.compliance_check_reviews is 'COMPLIANCE-MODULE: "Mark reviewed" notes on compliance checks (append-only).';
alter table public.compliance_check_reviews enable row level security;
revoke all on table public.compliance_check_reviews from public, anon, authenticated;
grant select on table public.compliance_check_reviews to authenticated;
drop policy if exists compliance_check_reviews_read on public.compliance_check_reviews;
create policy compliance_check_reviews_read on public.compliance_check_reviews for select to authenticated
  using (public.compliance_can_read() and public.tenant_scope(tenant_id));

create table if not exists public.compliance_daily_scores (
  id bigint generated always as identity primary key,
  tenant_id uuid default public.tenant_current(),
  day date not null,
  ok_count integer not null check (ok_count >= 0),
  total integer not null check (total >= 0 and ok_count <= total),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): stored value check; no configurable value.
  fix_count integer not null default 0 check (fix_count >= 0),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): stored value check; no configurable value.
  watch_count integer not null default 0 check (watch_count >= 0),
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): each check's state that day; no configurable value.
  states jsonb not null default '{}'::jsonb check (jsonb_typeof(states) = 'object'),
  saved_by uuid,
  saved_at timestamptz not null default now()
);
create unique index if not exists compliance_daily_scores_day on public.compliance_daily_scores((coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)), day);
comment on table public.compliance_daily_scores is 'COMPLIANCE-MODULE: the compliance score of each day and each check''s state that day (score history).';
alter table public.compliance_daily_scores enable row level security;
revoke all on table public.compliance_daily_scores from public, anon, authenticated;
grant select on table public.compliance_daily_scores to authenticated;
drop policy if exists compliance_daily_scores_read on public.compliance_daily_scores;
create policy compliance_daily_scores_read on public.compliance_daily_scores for select to authenticated
  using (public.compliance_can_read() and public.tenant_scope(tenant_id));

-- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): reviews are never changed or deleted, and a past day's score never changes; no configurable value.
create or replace function skyline_private.compliance_keep() returns trigger language plpgsql set search_path to '' as $$
begin
  if tg_table_name = 'compliance_daily_scores' and tg_op = 'UPDATE' then
    if old.day = (now() at time zone 'Australia/Melbourne')::date and new.day = old.day then return new; end if;
  end if;
  raise exception 'Compliance history cannot be changed or deleted.' using errcode = '42501';
end $$;
revoke all on function skyline_private.compliance_keep() from public, anon, authenticated;
drop trigger if exists compliance_check_reviews_keep on public.compliance_check_reviews;
create trigger compliance_check_reviews_keep before update or delete on public.compliance_check_reviews
  for each row execute function skyline_private.compliance_keep();
drop trigger if exists compliance_daily_scores_keep on public.compliance_daily_scores;
create trigger compliance_daily_scores_keep before update or delete on public.compliance_daily_scores
  for each row execute function skyline_private.compliance_keep();

-- ------------------------------------------------------------------------------------------------ Mark reviewed
-- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only an Admin or RTO Manager marks a compliance check reviewed, never in Switch view; no configurable value.
create or replace function public.compliance_review_add(p_check text, p_note text, p_state text default null) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_note text := btrim(coalesce(p_note, '')); r public.compliance_check_reviews; v_name text;
begin
  -- rule-policy: security compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): admin only, never in Switch view; no configurable value.
  if not public.compliance_can_edit() then raise exception 'Only an Admin or RTO Manager can mark a compliance check reviewed.' using errcode = '42501'; end if;
  if public.admin_view_current() is not null then raise exception 'Switch view is read-only here.' using errcode = '42501'; end if;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): only a known check name is accepted; no configurable value.
  if p_check is null or p_check !~ '^[a-z0-9][a-z0-9-]{1,39}$' then raise exception 'Unknown compliance check.' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a review needs a note of at least 3 characters; no configurable value.
  if char_length(v_note) < 3 then raise exception 'Write a short note on what you checked.' using errcode = '22023'; end if;
  if char_length(v_note) > 1000 then raise exception 'The note is too long (1000 characters at most).' using errcode = '22023'; end if;
  -- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the review keeps the admin's name as shown in the CMS; no configurable value.
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_name from public.cms_users u where u.auth_user_id = auth.uid() limit 1;
  insert into public.compliance_check_reviews(check_id, note, state, reviewed_by, reviewer_name)
  values (p_check, v_note, case when p_state in ('ok', 'fix', 'watch', 'todo') then p_state end, auth.uid(), coalesce(v_name, 'Admin'))
  returning * into r;
  return jsonb_build_object('id', r.id, 'check', r.check_id, 'note', r.note, 'state', r.state, 'by', r.reviewer_name, 'at', r.at);
end $$;

-- ------------------------------------------------------------------------------------------------ the day's score
-- rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the score is saved once per Melbourne day and only that day's row is brought up to date; no configurable value.
create or replace function public.compliance_score_save(p_states jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_day date := (now() at time zone 'Australia/Melbourne')::date; v_ok int; v_fix int; v_watch int; v_total int; k text; v text;
begin
  if not public.compliance_can_edit() then raise exception 'Only an Admin or RTO Manager can save the compliance score.' using errcode = '42501'; end if;
  -- Switch view never writes: the score is simply not saved.
  if public.admin_view_current() is not null then return null; end if;
  if p_states is null or jsonb_typeof(p_states) <> 'object' then raise exception 'The check results are missing.' using errcode = '22023'; end if;
  v_ok := 0; v_fix := 0; v_watch := 0; v_total := 0;
  for k, v in select key, value #>> '{}' from jsonb_each(p_states) loop
    if k !~ '^[a-z0-9][a-z0-9-]{1,39}$' or v not in ('ok', 'fix', 'watch', 'todo') then raise exception 'The check results are not valid.' using errcode = '22023'; end if;
    v_total := v_total + 1;
    if v = 'ok' then v_ok := v_ok + 1; elsif v = 'fix' then v_fix := v_fix + 1; elsif v = 'watch' then v_watch := v_watch + 1; end if;
  end loop;
  if v_total = 0 or v_total > 200 then raise exception 'The check results are not valid.' using errcode = '22023'; end if;
  insert into public.compliance_daily_scores(day, ok_count, total, fix_count, watch_count, states, saved_by, saved_at)
  values (v_day, v_ok, v_total, v_fix, v_watch, p_states, auth.uid(), now())
  on conflict ((coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)), day) do update set ok_count = excluded.ok_count, total = excluded.total, fix_count = excluded.fix_count,
    watch_count = excluded.watch_count, states = excluded.states, saved_by = excluded.saved_by, saved_at = excluded.saved_at;
  return jsonb_build_object('day', v_day, 'ok', v_ok, 'total', v_total, 'fix', v_fix, 'watch', v_watch);
end $$;

revoke all on function public.compliance_review_add(text, text, text), public.compliance_score_save(jsonb) from public, anon, authenticated;
grant execute on function public.compliance_review_add(text, text, text), public.compliance_score_save(jsonb) to authenticated, service_role;
select public.admin_view_attach('public.compliance_check_reviews');
select public.admin_view_attach('public.compliance_daily_scores');
