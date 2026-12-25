// DOCUMENT-LIBRARY (owner 2026-12-24: "yes build it with folders and use button"): the folders Admins make in Menu › Documents. A folder is
// a label only (public.document_folders / document_folder_items, Admins only): it never changes a document, its versions or its flows.
import { supabase } from "@/pages/admin/lib/supabase";

export type FolderItemKind = "template" | "message" | "flyer" | "certificate";
export interface DocumentFolder { id: string; name: string; items: Array<{ kind: FolderItemKind; id: string }> }

const say = (e: { message: string; code?: string } | null, fallback: string) => {
  if (!e) return;
  if (e.code === "23505") throw new Error("A folder with that name is already there.");
  if (e.code === "23514") throw new Error("A folder name is 2 to 60 characters.");
  throw new Error(e.message || fallback);
};

export async function loadFolders(): Promise<DocumentFolder[]> {
  const [folders, items] = await Promise.all([
    supabase.from("document_folders").select("id, name").order("name"),
    supabase.from("document_folder_items").select("folder_id, item_kind, item_id"),
  ]);
  say(folders.error, "The folders could not be loaded."); say(items.error, "The folders could not be loaded.");
  return ((folders.data ?? []) as Array<{ id: string; name: string }>).map((f) => ({
    id: f.id, name: f.name,
    items: ((items.data ?? []) as Array<{ folder_id: string; item_kind: FolderItemKind; item_id: string }>).filter((i) => i.folder_id === f.id).map((i) => ({ kind: i.item_kind, id: i.item_id })),
  }));
}
export async function createFolder(name: string): Promise<string> {
  const { data, error } = await supabase.from("document_folders").insert({ name: name.trim() }).select("id").single();
  say(error, "The folder could not be made.");
  return (data as { id: string }).id;
}
export async function renameFolder(id: string, name: string): Promise<void> {
  const { error } = await supabase.from("document_folders").update({ name: name.trim() }).eq("id", id);
  say(error, "The folder could not be renamed.");
}
export async function removeFolder(id: string): Promise<void> {
  const { error } = await supabase.from("document_folders").delete().eq("id", id);
  say(error, "The folder could not be removed.");
}
export async function setInFolder(folderId: string, kind: FolderItemKind, itemId: string, inside: boolean): Promise<void> {
  const { error } = inside
    ? await supabase.from("document_folder_items").upsert({ folder_id: folderId, item_kind: kind, item_id: itemId }, { onConflict: "folder_id,item_kind,item_id", ignoreDuplicates: true })
    : await supabase.from("document_folder_items").delete().eq("folder_id", folderId).eq("item_kind", kind).eq("item_id", itemId);
  say(error, "The folder could not be changed.");
}
