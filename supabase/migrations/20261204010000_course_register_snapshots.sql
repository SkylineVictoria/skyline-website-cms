-- COURSE-REGISTER-ONCE (owner, 2026-12-04: "when a course is onboarded we need to grab the data once; we can't call training.gov all
-- the time"). The course Overview showed Training.gov.au and the CRICOS register live on every open ("did not answer in time" when the
-- register was slow). Now the register answer is stored on the course the first time it is read (at onboarding, or the first open of a
-- course added before this change) and the Overview reads it from the database; staff refresh it only on purpose ("Refresh from ...").
-- cms_courses.tga_snapshot / tga_snapshot_at hold Training.gov.au's whole answer; CRICOS keeps its existing cricos_snapshot /
-- cricos_fetched_at (set here only when empty or on a refresh; the course's CRICOS fields stay as staff saved them).
-- rule-policy: technical course-register-once 2026-12-04 owner (COURSE-REGISTER-ONCE): register data read once and stored on the course; no configurable value.
begin;

alter table public.cms_courses add column if not exists tga_snapshot jsonb, add column if not exists tga_snapshot_at timestamptz;
comment on column public.cms_courses.tga_snapshot is 'Training.gov.au''s answer for the course''s qualification, stored once (COURSE-REGISTER-ONCE); refreshed only on purpose.';

create or replace function public.course_register_snapshot_save(p_course text, p_kind text, p_data jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare c public.cms_courses; v_at timestamptz := now();
begin
  if not coalesce(public.cms_is_staff(), false) then raise exception 'Staff only' using errcode = '42501'; end if;
  select * into c from public.cms_courses where id = p_course;
  if c.id is null then raise exception 'Course not found.' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid register data.' using errcode = '22023'; end if;
  if p_kind = 'tga' then
    if upper(coalesce(p_data->>'code', '')) <> upper(btrim(c.code)) then raise exception 'This Training.gov.au answer is for another qualification.' using errcode = '22023'; end if;
    update public.cms_courses set tga_snapshot = p_data, tga_snapshot_at = v_at where id = c.id;
  elsif p_kind = 'cricos' then
    if jsonb_typeof(p_data->'fields') is distinct from 'object' or upper(coalesce(p_data->'fields'->>'cricos_course_code', '')) <> upper(btrim(coalesce(c.cricos_course_code, ''))) then
      raise exception 'This CRICOS answer is for another course.' using errcode = '22023';
    end if;
    update public.cms_courses set cricos_snapshot = p_data, cricos_fetched_at = v_at where id = c.id;
  else
    raise exception 'Unknown register.' using errcode = '22023';
  end if;
  return v_at;
end $$;
revoke all on function public.course_register_snapshot_save(text, text, jsonb) from public, anon;
grant execute on function public.course_register_snapshot_save(text, text, jsonb) to authenticated;

commit;
