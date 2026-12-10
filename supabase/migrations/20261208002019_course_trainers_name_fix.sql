create or replace function public.course_trainers_review()
 returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.name,
    'confirmed', count(t.*) filter (where t.status = 'confirmed'), 'suggested', count(t.*) filter (where t.status = 'suggested'))
   order by count(t.*) filter (where t.status = 'suggested') desc, c.code)
  from public.cms_courses c left join public.course_trainers t on t.course_id = c.id group by c.id, c.code, c.name), '[]'::jsonb);
end $f$;

create or replace function public.staff_courses_get(p_staff uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'hr' as $f$
begin
 if not public.course_trainers_can() then raise exception 'Admins and RTO Managers only' using errcode = '42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('courseId', c.id, 'code', c.code, 'title', c.name,
    'status', t.status, 'isMain', t.is_main, 'classesTaught', t.classes_taught, 'lastTaught', t.last_taught, 'source', t.source)
   order by (t.status = 'removed'), (t.status = 'confirmed') desc, t.classes_taught desc, c.code)
  from public.course_trainers t join public.cms_courses c on c.id = t.course_id where t.staff_id = p_staff), '[]'::jsonb);
end $f$;