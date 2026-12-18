-- INDUCTIONS-PAGE (owner 2026-12-18): LMS › Inductions lists the induction sessions; an Admin can correct a session's own date and time
-- (start and end) with a reason, logged with who, when, old and new. A running session cannot be moved (end it first); the end stays after
-- the start and at most 12 hours later (the table's own check). A student's induction date and form dates are corrected on that student's
-- form (INDUCTION-DATES, which makes a new stored copy of the PDF); moving a session does not rewrite the students' forms.
-- No AVETMISS data. rules-register: INDUCTIONS-PAGE (fixedRules.ts)
-- rule-policy: system inductions-page 2026-12-18 owner (INDUCTIONS-PAGE): only an Admin moves a session, with a reason; a running session is not moved; every change logged.

create or replace function public.induction_session_update(p_session uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.induction_sessions; v_reason text := left(btrim(coalesce(p_reason, '')), 1000); v_name text := public.qualification_actor_name();
begin
  if not public.portal_is_slit_admin() then raise exception 'Only an Admin can change an induction session.' using errcode = '42501'; end if;
  select * into s from public.induction_sessions where id = p_session for update;
  if s.id is null then raise exception 'Session not found.' using errcode = 'P0002'; end if;
  if p_starts_at is null or p_ends_at is null then raise exception 'Choose the date, the start and the end time.' using errcode = '22023'; end if;
  if v_reason = '' then raise exception 'Give the reason for the change.' using errcode = '22023'; end if;
  if s.ended_at is null and s.starts_at <= now() and now() < s.ends_at then
    raise exception 'The session is running: end it before changing its time.' using errcode = '22023'; end if;
  if p_ends_at <= p_starts_at then raise exception 'The end time must be after the start time.' using errcode = '22023'; end if;
  if p_ends_at > p_starts_at + interval '12 hours' then raise exception 'A session lasts at most 12 hours.' using errcode = '22023'; end if;
  if s.ended_at is null and p_starts_at <= now() and now() < p_ends_at then
    raise exception 'A session that has not run cannot be moved to a time that has already started: pick a later start, or start it from the Induction drawer.' using errcode = '22023'; end if;
  if s.starts_at = p_starts_at and s.ends_at = p_ends_at then raise exception 'The session already has this date and time.' using errcode = '22023'; end if;
  update public.induction_sessions set starts_at = p_starts_at, ends_at = p_ends_at,
    ended_at = case when ended_at is not null then greatest(least(ended_at, p_ends_at), p_starts_at) end where id = s.id;
  insert into public.portal_audit_log(actor, actor_name, actor_role, action, target_type, target_id, tenant_id, detail)
  values (auth.uid(), coalesce(nullif(v_name, ''), auth.jwt()->>'email', 'Admin'), 'slit_admin', 'induction_session_edit', 'induction_session', s.id::text, s.tenant_id,
          jsonb_build_object('oldStartsAt', s.starts_at, 'oldEndsAt', s.ends_at, 'newStartsAt', p_starts_at, 'newEndsAt', p_ends_at, 'reason', v_reason));
  return skyline_private.induction_session_json((select x from public.induction_sessions x where x.id = s.id));
end $$;
revoke all on function public.induction_session_update(uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.induction_session_update(uuid, timestamptz, timestamptz, text) to authenticated;

/** The changes made to a session's date and time (who, when, old, new, reason), newest first; Admins only. */
create or replace function public.induction_session_changes(p_session uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.portal_is_slit_admin() then coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'by', l.actor_name, 'reason', l.detail->>'reason',
      'oldStartsAt', l.detail->>'oldStartsAt', 'oldEndsAt', l.detail->>'oldEndsAt', 'newStartsAt', l.detail->>'newStartsAt', 'newEndsAt', l.detail->>'newEndsAt') order by l.created_at desc)
    from public.portal_audit_log l where l.action = 'induction_session_edit' and l.target_type = 'induction_session' and l.target_id = p_session::text), '[]'::jsonb) else '[]'::jsonb end
$$;
revoke all on function public.induction_session_changes(uuid) from public, anon;
grant execute on function public.induction_session_changes(uuid) to authenticated;
