-- BLOG-STUDIO: extend the existing cms_articles model; Social continues to own posts.
-- rules-register: WEBSITE-CMS-2 (preserve existing article draft/review/publish workflow; enforce already registered blog schedule approval)
begin;
-- rule-policy: business website.blog_timer_enabled Opt-in automatic publishing of explicitly approved drafts.
select public.business_rule_add_setting('website.blog_timer_enabled','Blog scheduled publishing','Website','social-automation','social','boolean','false'::jsonb,'{}','Publish approved SLIT blog drafts at their scheduled Melbourne time. Off pauses publishing.');
select public.business_rule_register('', 'website.blog_timer_enabled','{"scope":"social-automation","entity":"social","value_type":"boolean","schema_version":1,"handler":"setting"}');
alter table public.cms_articles add column blog_publish_at timestamptz, add column blog_approved_by text,
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): bounds, review, and existing article integrity; no configurable value.
 add column seo_title text not null default '' check(length(seo_title)<=70),
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): bounds, review, and existing article integrity; no configurable value.
 add column seo_description text not null default '' check(length(seo_description)<=160),
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): bounds, review, and existing article integrity; no configurable value.
 add column seo_keywords text not null default '' check(length(seo_keywords)<=800);
-- rule-policy: security website 2027-01-02 owner (BLOG-STUDIO): primary SLIT CMS only; use existing MFA and role checks.
create or replace function skyline_private.blog_need(p_admin boolean default false) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if public.tenant_current() is not null or not public.tenant_scope(null) or public.staff_mfa_uid() is null or not public.cms_is_staff() or (p_admin and not public.cms_is_admin()) then
  -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
  raise exception 'SLIT CMS administrator access required.' using errcode='42501';
 end if;
end $$;
revoke all on function skyline_private.blog_need(boolean) from public,anon,authenticated,service_role;
create or replace function skyline_private.blog_check(p_text text) returns boolean language sql stable security definer set search_path='' as $$
 select not skyline_private.social_promise(p_text) and (not skyline_private.social_visa_words(p_text) or skyline_private.social_visa_safe(p_text))
$$;
revoke all on function skyline_private.blog_check(text) from public,anon,authenticated,service_role;

create or replace function public.cms_article_save(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare who text := public.cms_website_actor(); v_id uuid := nullif(p ->> 'id', '')::uuid; v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
begin
  perform skyline_private.blog_need(false);
  if v_slug = '' then v_slug := btrim(regexp_replace(lower(coalesce(p ->> 'title', '')), '[^a-z0-9]+', '-', 'g'), '-'); end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,80}$' then raise exception 'Give the article a title of at least three letters.' using errcode = '23514'; end if;
  if exists (select 1 from public.cms_articles where slug = v_slug and id is distinct from v_id) then raise exception 'Another article already uses this address. Change the title or the address.' using errcode = '23514'; end if;
  if coalesce(p ->> 'course_slug', '') <> '' and not exists (select 1 from public.cms_courses where slug = p ->> 'course_slug') then raise exception 'That course does not exist.' using errcode = '23514'; end if;
  if coalesce(p ->> 'image', '') <> '' and (p ->> 'image') !~ '^https://[^\s"''<>]+$' then raise exception 'A picture must be chosen from Media.' using errcode = '23514'; end if;
  if v_id is null then
    insert into public.cms_articles(slug, title, summary, body, topic, image, image_alt, author, course_slug, updated_by, seo_title, seo_description, seo_keywords)
    values (v_slug, btrim(coalesce(p ->> 'title', '')), coalesce(p ->> 'summary', ''), coalesce(p ->> 'body', ''), coalesce(p ->> 'topic', ''), coalesce(p ->> 'image', ''),
      coalesce(p ->> 'image_alt', ''), coalesce(p ->> 'author', ''), coalesce(p ->> 'course_slug', ''), who, coalesce(p->>'seo_title',''), coalesce(p->>'seo_description',''), coalesce(p->>'seo_keywords','')) returning id into v_id;
  else
    update public.cms_articles set slug = v_slug, title = btrim(coalesce(p ->> 'title', '')), summary = coalesce(p ->> 'summary', ''), body = coalesce(p ->> 'body', ''),
      seo_title=coalesce(p->>'seo_title',seo_title), seo_description=coalesce(p->>'seo_description',seo_description), seo_keywords=coalesce(p->>'seo_keywords',seo_keywords),
      topic = coalesce(p ->> 'topic', ''), image = coalesce(p ->> 'image', ''), image_alt = coalesce(p ->> 'image_alt', ''), author = coalesce(p ->> 'author', ''),
      -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): explicit AI refresh saves the existing article as draft; no configurable value.
      course_slug = coalesce(p ->> 'course_slug', ''), status = case when p->>'ai_draft'='true' then 'draft' else status end, updated_at = clock_timestamp(), updated_by = who where id = v_id;
    if not found then raise exception 'That article does not exist.' using errcode = '23514'; end if;
  end if;
  return v_id;
end; $$;


-- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): existing public feed includes optional SEO metadata only.
select public.business_rule_patch_function('public.cms_website_public()'::regprocedure,
 $o$'published_at', a.published_at)$o$,
 $n$'published_at', a.published_at, 'seo_title', a.seo_title, 'seo_description', a.seo_description)$n$,1);

-- Never send arbitrary drafts or master records; only scrubbed topic and published page/course facts.
create or replace function public.cms_blog_context(p_topic text, p_page text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb; a public.cms_articles;
begin
 perform skyline_private.blog_need(false);
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 if coalesce((select enabled from public.comms_testing_mode limit 1),true) then raise exception 'Testing mode is on. No AI request was made.' using errcode='42501'; end if;
 c:=public.social_ai_start(jsonb_build_object('action','blog','words',jsonb_build_object('topic',left(coalesce(p_topic,''),500))));
 if p_page is not null then
  select * into a from public.cms_articles where id::text=p_page;
  if not found then raise exception 'Blog not found'; end if;
 end if;
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): bounds, review, and existing article integrity; no configurable value.
 return c || jsonb_build_object('article',case when a.id is not null and a.status='published' then skyline_private.social_ai_clean(left(a.body,8000)) else '' end,
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 'links',coalesce((select jsonb_agg(jsonb_build_object('title',skyline_private.social_ai_clean(title),'path',slug)) from (select title,slug from public.cms_pages where tenant_id is null and status='Published' and slug ~ '^/[a-z0-9/-]+$' order by slug limit 35) q),'[]'::jsonb),
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 'courses',coalesce((select jsonb_agg(jsonb_build_object('title',skyline_private.social_ai_clean(name),'path','/courses/'||slug)) from (select id,name,slug from public.cms_courses where tenant_id is null and skyline_private.social_course_open(id) and slug ~ '^[a-z0-9-]+$' order by name limit 30) q),'[]'::jsonb));
end $$;
revoke all on function public.cms_blog_context(text,text) from public,anon;
grant execute on function public.cms_blog_context(text,text) to authenticated;
-- rule-policy: security website 2027-01-02 owner (BLOG-STUDIO): a change invalidates approval; use the existing article publish pathway and preserve its checks.
create or replace function skyline_private.blog_ready(a public.cms_articles) returns boolean language sql stable security definer set search_path='' as $$
 select btrim(a.summary)<>'' and btrim(a.body)<>'' and a.body !~ '\[[A-Z][A-Z ,:]{3,}\]'
 and skyline_private.blog_check(concat_ws(' ',a.title,a.summary,a.body,a.seo_title,a.seo_description))
$$;
revoke all on function skyline_private.blog_ready(public.cms_articles) from public,anon,authenticated,service_role;
create or replace function skyline_private.blog_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): any edit or publication cancels an outstanding schedule.
 if tg_op='UPDATE' and (new.updated_at is distinct from old.updated_at or row(new.status,new.slug,new.title,new.summary,new.body,new.topic,new.image,new.image_alt,new.author,new.course_slug,new.seo_title,new.seo_description,new.seo_keywords) is distinct from row(old.status,old.slug,old.title,old.summary,old.body,old.topic,old.image,old.image_alt,old.author,old.course_slug,old.seo_title,old.seo_description,old.seo_keywords)) then
  new.blog_publish_at:=null; new.blog_approved_by:=null;
 end if;
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): bounds, review, and existing article integrity; no configurable value.
 if new.status='published' and not skyline_private.blog_ready(new) then raise exception 'Review article summary, text, gaps and visa or outcome claims before publishing.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function skyline_private.blog_guard() from public,anon,authenticated,service_role;
create trigger cms_blog_guard before insert or update on public.cms_articles for each row execute function skyline_private.blog_guard();
create or replace function public.cms_blog_schedule(p_id text,p_when timestamptz,p_review jsonb) returns void language plpgsql security definer set search_path='' as $$
declare a public.cms_articles; who text;
begin
 perform skyline_private.blog_need(true);
 who:=public.cms_website_actor();
 select * into a from public.cms_articles where id::text=p_id for update;
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scheduling only a reviewed saved draft.
 if not found or a.status<>'draft' then raise exception 'Save an article draft before scheduling.'; end if;
 if p_when is not null then
  if p_when<=now() then raise exception 'Choose a future time'; end if;
  if p_review->>'updated_at' is null or (p_review->>'updated_at')::timestamptz is distinct from a.updated_at then raise exception 'Article changed. Reload and review it again.' using errcode='PT409'; end if;
  if not skyline_private.blog_ready(a) then raise exception 'Review the article before scheduling.'; end if;
  -- rule-policy: business website.blog_timer_enabled Refuse new schedules until the administrator enables publishing.
  if public.business_rule_evaluate('','website.blog_timer_enabled','{}'::jsonb) is distinct from 'true'::jsonb then raise exception 'Enable Blog scheduled publishing in Business Rules first.'; end if;
 end if;
 update public.cms_articles set blog_publish_at=p_when,blog_approved_by=case when p_when is null then null else who end where id=a.id;
end $$;
revoke all on function public.cms_blog_schedule(text,timestamptz,jsonb) from public,anon;
grant execute on function public.cms_blog_schedule(text,timestamptz,jsonb) to authenticated;
create or replace function skyline_private.blog_tick() returns text language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 -- rule-policy: business website.blog_timer_enabled Never publish while the timer is disabled.
 if public.business_rule_evaluate('','website.blog_timer_enabled','{}'::jsonb) is distinct from 'true'::jsonb then return 'paused'; end if;
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): only pre-approved due articles; existing publication trigger rechecks every row.
 update public.cms_articles a set status='published',published_at=coalesce(a.published_at,now()),updated_at=now(),updated_by='Blog scheduler: '||a.blog_approved_by
 where a.status='draft' and a.blog_publish_at<=now() and a.blog_approved_by is not null and skyline_private.blog_ready(a);
 get diagnostics n=row_count;
 return n::text;
end $$;
revoke all on function skyline_private.blog_tick() from public,anon,authenticated,service_role;
-- rule-policy: business website.blog_timer_enabled Reuse the existing system tick rather than creating a cron job.
select public.business_rule_patch_function('public.system_tick()'::regprocedure,
 $o$when 'integration-token-refresh' then public.integration_refresh_dispatch()::text$o$,
 $n$when 'integration-token-refresh' then public.integration_refresh_dispatch()::text
        when 'blog' then skyline_private.blog_tick()$n$,1);
insert into public.system_tick_tasks(task,kind,enabled) values ('blog','tick',true) on conflict(task) do nothing;
-- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): no visitor identity, only daily page-load counts.
create table public.cms_blog_views(article_id uuid not null references public.cms_articles(id) on delete cascade, day date not null, views bigint not null default 0, primary key(article_id,day));
alter table public.cms_blog_views enable row level security;
revoke all on public.cms_blog_views from public,anon,authenticated;
-- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
select public.admin_view_attach('public.cms_blog_views'::regclass);
create or replace function public.cms_blog_view(p_slug text) returns void language sql security definer set search_path='' as $$
 insert into public.cms_blog_views(article_id,day,views)
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 select id,(now() at time zone 'Australia/Melbourne')::date,1 from public.cms_articles where public.tenant_current() is null and public.tenant_scope(null) and slug=p_slug and status='published'
 on conflict(article_id,day) do update set views=public.cms_blog_views.views+1
$$;
revoke all on function public.cms_blog_view(text) from public;
grant execute on function public.cms_blog_view(text) to anon,authenticated;
create or replace function public.cms_blog_stats(p_id text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a public.cms_articles; u text;
begin
 perform skyline_private.blog_need(false);
 select * into a from public.cms_articles where id::text=p_id;
 if not found then raise exception 'Blog not found'; end if;
 u:='https://'||public.main_site_host()||'/news/'||a.slug;
 return jsonb_build_object('views',coalesce((select sum(views) from public.cms_blog_views where article_id=a.id),0),
 'clicks',(select count(*) from public.social_link_clicks c join public.social_post_targets t on t.id=c.target_id join public.social_posts p on p.id=t.post_id where p.tenant_id is null and p.link_url=u),
 'enquiries',(select count(*) from public.social_leads l join public.social_posts p on p.id=l.post_id where p.tenant_id is null and l.tenant_id is null and p.link_url=u));
end $$;
revoke all on function public.cms_blog_stats(text) from public,anon;
grant execute on function public.cms_blog_stats(text) to authenticated;
-- Single transaction and deterministic per-article batch: use existing Social post save, never approve or publish.
create or replace function public.cms_blog_social(p_id text,p_captions jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare a public.cms_articles; u text; q text; n integer:=0;
begin
 perform skyline_private.blog_need(false);
 perform skyline_private.social_need('writer');
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 select * into a from public.cms_articles where id::text=p_id and status='published';
 if not found then raise exception 'Publish the blog first.'; end if;
 u:='https://'||public.main_site_host()||'/news/'||a.slug;
 perform pg_advisory_xact_lock(hashtextextended('blog-social:'||a.id,0));
 if exists(select 1 from public.social_audit where tenant_id is null and action='blog-social-drafts' and subject=a.id::text) then raise exception 'Social drafts already exist for this blog. Open Social Planner.'; end if;
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): a fixed five-post starter set; channel selection remains in Social.
 if jsonb_typeof(p_captions)<>'array' or jsonb_array_length(p_captions)<>5 then raise exception 'Five captions are required'; end if;
 for q in select jsonb_array_elements_text(p_captions) loop
  if length(btrim(q)) not between 1 and 1500 or public.social_ai_check(q) is not null then raise exception 'Review the captions before creating drafts.'; end if;
  perform public.social_post_save(jsonb_build_object('title',left(a.title,80)||' — '||(n+1),'body',q,'bigWords',left(a.title,120),'kind','post','linkUrl',u,'people','none','platforms','[]'::jsonb));
  n:=n+1;
 end loop;
 perform skyline_private.social_log('blog-social-drafts',a.id::text);
 return n;
end $$;
revoke all on function public.cms_blog_social(text,jsonb) from public,anon;
grant execute on function public.cms_blog_social(text,jsonb) to authenticated;
create or replace function public.cms_blog_source(p_id text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a public.cms_articles;
begin
 perform skyline_private.blog_need(false);
 perform skyline_private.social_need('writer');
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 select * into a from public.cms_articles where id::text=p_id and status='published';
 if not found then raise exception 'Publish the blog first.'; end if;
 -- rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): scope, authorization, publication integrity or bounded data selection; no configurable value.
 return jsonb_build_object('title',a.title,'caption',a.summary,'link','https://'||public.main_site_host()||'/news/'||a.slug,'headings',coalesce((select jsonb_agg(left(regexp_replace(m[1],'<[^>]*>',' ','g'),120)) from (select regexp_matches(a.body,'^## ([^\n]+)','gm') m limit 4) q),'[]'::jsonb));
end $$;
revoke all on function public.cms_blog_source(text) from public,anon;
grant execute on function public.cms_blog_source(text) to authenticated;
commit;
