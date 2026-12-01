-- USI-ADMIN-ONLY + USI-AUTO-SUBMIT (owner, 2026-12-01: "students / agents lose Verify (auto-verify once on application submit instead);
-- manual Verify / Bulk verify / Locate / Create for Admin and RTO Manager only; refused in Switch view").
-- (1) usi_staff_can_use(): an Admin or RTO Manager, not in Switch view.
-- (2) usi_access (every manual Verify / Locate / Create, and each item of a bulk verify): refused unless usi_staff_can_use(); the existing
--     consent, limits and audit are unchanged. Students and agents still give or withdraw the student's permission (usi_consent_set).
-- (3) usi_state: canVerify / canLocate / canCreate follow usi_staff_can_use() (the panel hides the buttons; the server refuses anyway).
-- (4) On the first submit of an application with a well-formed USI that was never verified, the USI is queued for one automatic check
--     (application_usi status stale, due now; usi_reverify_dispatch calls usi-service reverify; automatic calls have their own daily cap and
--     stop after the usual attempts). While usi-service runs on the 3PT test secrets only TEST applications reach the Registry (test-mode
--     gate in usi-service); the others are closed with test_mode and checked again only by an Admin later.
-- Additive; existing results and consent are unchanged.

create or replace function public.usi_staff_can_use() returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
 select (public.cms_is_admin() or public.cms_is_rto_manager()) and public.admin_view_current() is null; -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY (owner 2026-12-01): USI calls by an Admin or RTO Manager outside Switch view; no configurable value.
$$;
revoke all on function public.usi_staff_can_use() from public, anon;
grant execute on function public.usi_staff_can_use() to authenticated;

create function pg_temp.usi_patch(p_fn regprocedure, p_from text, p_to text, p_count integer) returns void language plpgsql as $f$
declare d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n'); n integer;
begin
  if position(p_to in d) > 0 then return; end if;
  n := (length(d) - length(replace(d, p_from, ''))) / length(p_from);
  if n <> p_count then raise exception 'USI-ADMIN-ONLY anchor in %: found % (expected %): %', p_fn, n, p_count, left(p_from, 80); end if;
  execute replace(d, p_from, p_to);
end $f$;

-- (2) manual calls: Admin / RTO Manager only, never in Switch view
select pg_temp.usi_patch('public.usi_access(uuid, text)',
  ' if v_role is null then raise exception ''You cannot use the USI service for this application'' using errcode = ''42501''; end if;',
  ' if v_role is null then raise exception ''You cannot use the USI service for this application'' using errcode = ''42501''; end if;
 if public.admin_view_current() is not null then raise exception ''Switch view: USI checks are not allowed while you are signed in as another person. Go Back to admin.'' using errcode = ''42501''; end if; -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no configurable value.
 if not (public.cms_is_admin() or public.cms_is_rto_manager()) then raise exception ''Only an Admin or an RTO Manager can check, find or create a USI. The USI is checked automatically when the application is submitted.'' using errcode = ''42501''; end if;', 1);

-- (3) the panel's buttons
select pg_temp.usi_patch('public.usi_state(uuid)', '''canVerify'', v_role in (''staff'', ''student'', ''agent''),',
  '''canVerify'', v_role = ''staff'' and public.usi_staff_can_use(),', 1);
select pg_temp.usi_patch('public.usi_state(uuid)', '''canLocate'', v_role in (''staff'', ''student'', ''agent'') and u.consent_at is not null,',
  '''canLocate'', v_role = ''staff'' and public.usi_staff_can_use() and u.consent_at is not null,', 1);
select pg_temp.usi_patch('public.usi_state(uuid)', '''canCreate'', v_role = ''staff'' and u.consent_at is not null,',
  '''canCreate'', v_role = ''staff'' and public.usi_staff_can_use() and u.consent_at is not null,', 1);

-- (3b) Bulk verify list (Admin / RTO Manager, not in Switch view): submitted applications with a well-formed USI that is not verified valid
create or replace function public.usi_bulk_candidates(p_limit integer default 25) -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no configurable value.
returns table(application_id uuid, reference text, student_name text, usi text, usi_result text, checked_at timestamptz, is_test boolean)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if not public.usi_staff_can_use() then raise exception 'Only an Admin or an RTO Manager can check USIs (never in Switch view).' using errcode = '42501'; end if;
  return query
  select e.id, coalesce(e.reference, ''), coalesce(e.student_name, ''), v.usi, u.status, u.verified_at, coalesce(e.is_test, false)
    from public.enrollment_applications e
    cross join lateral (select nullif(upper(regexp_replace(coalesce(public.usi_values(e.id) ->> 'usi_number', ''), '[\s-]', '', 'g')), '') as usi) v
    left join public.application_usi u on u.application_id = e.id
   where e.submitted_at is not null and lower(coalesce(e.status, '')) <> 'draft' -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY / USI-TEST-MODE (owner 2026-12-01): USI checks by Admin / RTO Manager, test-mode gate, automatic check on submit; no configurable value.
     and v.usi ~ '^[A-HJ-NP-Z2-9]{10}$' -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY (owner 2026-12-01): only a well-formed USI is listed; no configurable value.
     and (u.application_id is null or u.status is distinct from 'valid' or u.usi is distinct from v.usi)
   order by e.submitted_at desc
   limit least(greatest(coalesce(p_limit, 25), 1), 100); -- rule-policy: technical usi-admin-only USI-ADMIN-ONLY (owner 2026-12-01): a screen page of at most 100 rows; no configurable value.
end $$;
revoke all on function public.usi_bulk_candidates(integer) from public, anon;
grant execute on function public.usi_bulk_candidates(integer) to authenticated;

-- (4) one automatic check on the first submit
create or replace function public.usi_submit_check() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_usi text;
begin
  if lower(coalesce(new.status, '')) <> 'submitted' or lower(coalesce(old.status, '')) = 'submitted' then return null; end if; -- rule-policy: technical usi-auto-submit USI-AUTO-SUBMIT (owner 2026-12-01): the USI is checked once when the application is submitted; no configurable value.
  v_usi := nullif(upper(regexp_replace(coalesce(public.usi_values(new.id) ->> 'usi_number', ''), '[\s-]', '', 'g')), '');
  if v_usi is null or v_usi !~ '^[A-HJ-NP-Z2-9]{10}$' then return null; end if; -- rule-policy: technical usi-auto-submit USI-AUTO-SUBMIT (owner 2026-12-01): only a well-formed USI is sent; no configurable value.
  if exists (select 1 from public.application_usi u where u.application_id = new.id and (u.verified_at is not null or u.status is not null)) then return null; end if; -- rule-policy: technical usi-auto-submit USI-AUTO-SUBMIT (owner 2026-12-01): once per application; no configurable value.
  insert into public.application_usi(application_id, usi, status, reverify_attempts, reverify_next_at, updated_at)
  values (new.id, v_usi, 'stale', 0, now(), now()) -- rule-policy: technical usi-auto-submit USI-AUTO-SUBMIT (owner 2026-12-01): queued as an automatic check; no configurable value.
  on conflict (application_id) do update set usi = excluded.usi, status = 'stale', reverify_attempts = 0, reverify_next_at = now(), reverify_last_error = null, updated_at = now() -- rule-policy: technical usi-auto-submit USI-AUTO-SUBMIT (owner 2026-12-01): queued as an automatic check; no configurable value.
   where public.application_usi.verified_at is null and public.application_usi.status is null;
  begin perform public.usi_reverify_dispatch(); exception when others then null; end;  -- the 10-minute job picks it up otherwise
  return null;
end $$;
revoke all on function public.usi_submit_check() from public, anon, authenticated;
drop trigger if exists zz_usi_submit_check on public.enrollment_applications;
create trigger zz_usi_submit_check after update of status on public.enrollment_applications
  for each row execute function public.usi_submit_check();
