-- COURSE-ENROLMENT-PAUSE (owner, 2026-12-08), follow-up: offer letters made from a template (portal_offer_letter_issue_template) do
-- not pass through portal_offer_letter_issue, so every new offer letter row is checked here; the same Admin override applies.
-- rule-policy: technical course-enrolment-pause 2026-12-08 owner (COURSE-ENROLMENT-PAUSE): every new offer letter checked for a paused course side; no configurable value.
create or replace function public.enrolment_pause_offer_letter() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.application_id is not null then
    perform public.course_enrolment_guard_application(new.application_id, 'offer_letter');
  end if;
  return new;
end $$;
drop trigger if exists a000_enrolment_pause_offer on public.enrollment_offer_letters;
create trigger a000_enrolment_pause_offer before insert on public.enrollment_offer_letters
  for each row execute function public.enrolment_pause_offer_letter();

create or replace function public.portal_offer_letter_issue_template(p_override_reason text, p_application uuid, p_template uuid, p_template_version integer,
  p_file_name text, p_content_base64 text, p_manual jsonb default '[]'::jsonb, p_conditions text default '', p_message text default '',
  p_override_note text default '', p_payment jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform set_config('lms.enrolment_override', coalesce(p_override_reason, ''), true);
  v := public.portal_offer_letter_issue_template(p_application => p_application, p_template => p_template, p_template_version => p_template_version,
    p_file_name => p_file_name, p_content_base64 => p_content_base64, p_manual => p_manual, p_conditions => p_conditions, p_message => p_message,
    p_override_note => p_override_note, p_payment => p_payment);
  perform set_config('lms.enrolment_override', '', true);
  return v;
end $$;
revoke all on function public.portal_offer_letter_issue_template(text, uuid, uuid, integer, text, text, jsonb, text, text, text, jsonb) from public, anon;
grant execute on function public.portal_offer_letter_issue_template(text, uuid, uuid, integer, text, text, jsonb, text, text, text, jsonb) to authenticated;
