-- DOCUMENT-LIBRARY (owner 2026-12-24: "yes build it with folders and use button"): Menu › Documents is one library; Admins make their own
-- folders (e.g. "Agent onboarding", "Enrolment pack") and put documents in them. A folder is only a label: it never changes a document,
-- its versions or the flows that use it, and a document can sit in several folders. Removing a folder removes the label only.
-- Who: Admins (the same people who keep the documents).
-- rules-register: DOCUMENT-LIBRARY

create table if not exists public.document_folders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical document-library 2026-12-24 owner (DOCUMENT-LIBRARY): a folder name is 2 to 60 characters; no configurable value.
  name text not null check (char_length(btrim(name)) between 2 and 60),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists document_folders_name on public.document_folders (tenant_id, lower(btrim(name)));

create table if not exists public.document_folder_items (
  folder_id uuid not null references public.document_folders(id) on delete cascade,
  tenant_id uuid default public.tenant_current(),
  -- rule-policy: technical document-library 2026-12-24 owner (DOCUMENT-LIBRARY): a folder holds documents of the library (signing documents, messages, flyers, certificates); no configurable value.
  item_kind text not null check (item_kind in ('template', 'message', 'flyer', 'certificate')),
  item_id text not null check (char_length(item_id) between 1 and 100),
  added_by uuid default auth.uid(),
  added_at timestamptz not null default now(),
  primary key (folder_id, item_kind, item_id)
);
create index if not exists document_folder_items_item on public.document_folder_items (item_kind, item_id);

-- rule-policy: security document-library 2026-12-24 owner (DOCUMENT-LIBRARY): table comments only; who may use the folders is set by the policies below.
comment on table public.document_folders is 'DOCUMENT-LIBRARY: folders Admins make in Menu › Documents (labels only).';
comment on table public.document_folder_items is 'DOCUMENT-LIBRARY: which documents sit in which folder (labels only; the document is unchanged).';

alter table public.document_folders enable row level security;
alter table public.document_folder_items enable row level security;
revoke all on table public.document_folders, public.document_folder_items from public, anon, authenticated;
grant select, insert, update, delete on table public.document_folders, public.document_folder_items to authenticated;

-- rule-policy: security document-library 2026-12-24 owner (DOCUMENT-LIBRARY): only Admins see and change document folders; no configurable value.
drop policy if exists document_folders_admin on public.document_folders;
create policy document_folders_admin on public.document_folders for all to authenticated
  using (public.cms_is_admin() and public.tenant_scope(tenant_id)) with check (public.cms_is_admin() and public.tenant_scope(tenant_id));
drop policy if exists document_folder_items_admin on public.document_folder_items;
create policy document_folder_items_admin on public.document_folder_items for all to authenticated
  using (public.cms_is_admin() and public.tenant_scope(tenant_id)) with check (public.cms_is_admin() and public.tenant_scope(tenant_id));

-- Switch view: writes made while viewing as someone else are logged, like every other table.
select public.admin_view_attach('public.document_folders');
select public.admin_view_attach('public.document_folder_items');
