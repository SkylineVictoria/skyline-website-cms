create or replace function public.course_trainers_review()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', z.id, 'code', z.code, 'title', z.name, 'confirmed', z.confirmed, 'suggested', z.suggested)
   order by z.suggested desc, z.code)
  from (select c.id, c.code, c.name, count(t.*) filter (where t.status = 'confirmed') confirmed, count(t.*) filter (where t.status = 'suggested') suggested
        from public.cms_courses c left join public.course_trainers t on t.course_id = c.id group by c.id, c.code, c.name) z), '[]'::jsonb);
end $f$;