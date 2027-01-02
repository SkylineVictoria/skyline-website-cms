-- WEBSITE-MENU (owner, 2027-01-02: "fix menu too properly"): the website menu in one row, with what does not fit under a last group.
-- The group's name is site wording. The menu's one nameless entry is switched off (it showed as an empty gap), Contact goes last,
-- and News and Events are added switched off, ready to be shown under Website, Header and Navigation once there is something to read.
-- rules-register: WEBSITE-MENU
insert into public.cms_site_texts(key, value, area, note) values
  ('header.more', 'More', 'Header', 'The name of the last menu group, which holds the menu items that do not fit on the row');

update public.cms_navigation_items set visible = false where tenant_id is null and btrim(coalesce(label, '')) = '' and visible;

insert into public.cms_navigation_items(id, parent_id, label, to_path, external, visible, sort)
select v.id, null, v.label, v.path, false, false, (select coalesce(max(sort), 0) from public.cms_navigation_items where tenant_id is null and parent_id is null and to_path <> '/contact') + v.n
from (values ('nav-news', 'News', '/news', 1), ('nav-events', 'Events', '/events', 2)) as v(id, label, path, n)
where exists (select 1 from public.cms_navigation_items where tenant_id is null)
  and exists (select 1 from public.cms_pages p where p.tenant_id is null and p.slug = v.path)
  and not exists (select 1 from public.cms_navigation_items x where x.tenant_id is null and x.to_path = v.path);

-- rule-policy: technical website-menu 2027-01-02 owner (WEBSITE-MENU): Contact is the last menu item; an Admin can reorder it; no configurable value.
update public.cms_navigation_items n set sort = m.top + 1
from (select coalesce(max(sort), 0) top from public.cms_navigation_items where tenant_id is null and parent_id is null) m
where n.tenant_id is null and n.parent_id is null and n.to_path = '/contact';
