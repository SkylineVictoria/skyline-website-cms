-- MULTI-TENANT phase 1 (numbering): student numbers of an organisation other than the first one start with the first letters of its own number prefix (e.g. HBR0000001), never with
-- the first organisation's SK. Ten letters and digits, as the student number has always been; the first organisation's numbers do not change.
do $$
begin
  if tenancy.rewrite(array['public.enrollment_students_avetmiss'], '''SK'' \|\| lpad\(tenancy\.next_number\(''public\.student_number_seq''\)::text, 8, ''0''\)', 'tenancy.student_number()', 'g') <> 1 then raise exception 'The student number was not found as expected'; end if;
end $$;
create or replace function tenancy.student_number() returns text language plpgsql volatile security definer set search_path = '' as $$
declare v text := case when tenancy.is_founding() then 'SK' else (select left(regexp_replace(upper(t.number_prefix), '[^A-Z0-9]', '', 'g'), 3) from public.tenants t where t.id = tenancy.ctx()) end;
begin
  if v is null then raise exception 'The organisation of this student is not known.' using errcode = '42501'; end if;
  return v || lpad(tenancy.next_number('public.student_number_seq')::text, 10 - length(v), '0');
end $$;
revoke all on function tenancy.student_number() from public, anon, authenticated;
grant execute on function tenancy.student_number() to tenant_definer, tenant_service, service_role;
