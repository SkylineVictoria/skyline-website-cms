-- VERSION-KEEP-FILES (owner 2026-12-24, MANDATORY-DOCUMENT-VERSIONING first step): Website › Documents & Policies keeps every earlier file
-- of a document. The list of earlier files (version, file name, bucket, path, url, type, size, replaced at) is stored on the document, so it
-- survives a reload; cms_commit saves it like any other column. Additive: existing rows start with an empty list.
-- rule-policy: technical version-keep-files 2026-12-24 owner (VERSION-KEEP-FILES): earlier document files kept as a list; no configurable value.
alter table public.cms_documents add column if not exists file_history jsonb not null default '[]'::jsonb;
-- rule-policy: technical version-keep-files 2026-12-24 owner (VERSION-KEEP-FILES): the earlier-files list is a list; no configurable value.
alter table public.cms_documents drop constraint if exists cms_documents_file_history_is_list;
alter table public.cms_documents add constraint cms_documents_file_history_is_list check (jsonb_typeof(file_history) = 'array');
comment on column public.cms_documents.file_history is 'VERSION-KEEP-FILES: earlier files of this document, oldest first; a replaced file is kept, never deleted.';

-- An earlier version, once listed, is never dropped from the list or changed (only new entries are added at the end).
create or replace function public.cms_documents_keep_file_history() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  -- rule-policy: technical version-keep-files 2026-12-24 owner (VERSION-KEEP-FILES): earlier file versions are append-only; no configurable value.
  if jsonb_typeof(new.file_history) is distinct from 'array' then
    raise exception 'The list of earlier files must be a list.' using errcode = '23514';
  end if;
  if jsonb_array_length(new.file_history) < jsonb_array_length(old.file_history)
     or (select coalesce(jsonb_agg(e order by i), '[]'::jsonb) from jsonb_array_elements(new.file_history) with ordinality as x(e, i) where i <= jsonb_array_length(old.file_history))
        is distinct from old.file_history then
    raise exception 'Earlier versions of a document file cannot be removed or changed.' using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists cms_documents_keep_file_history on public.cms_documents;
create trigger cms_documents_keep_file_history before update of file_history on public.cms_documents
  for each row execute function public.cms_documents_keep_file_history();
