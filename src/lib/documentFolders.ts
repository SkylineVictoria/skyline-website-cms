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

// DOCUMENT-FOLDERS (owner 2026-12-25: "allow only upload, rename and delete goes with folder"): files uploaded into a folder
// (bucket document-folder-files, <folder id>/<file>); deleting a file or its folder removes it from storage at once.
export const FOLDER_FILE_BUCKET = "document-folder-files";
// rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): a folder file is at most 20 MB and a PDF, an image, a Word or an Excel file (also checked by storage); no configurable value.
export const FOLDER_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const FOLDER_FILE_TYPES: Record<string, string> = {
  "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};
export interface FolderFile { id: string; folder_id: string; file_group: string; version: number; name: string; storage_path: string; size_bytes: number; mime_type: string; uploaded_at: string }

export async function loadFolderFiles(): Promise<FolderFile[]> {
  const { data, error } = await supabase.from("document_folder_files").select("id, folder_id, file_group, version, name, storage_path, size_bytes, mime_type, uploaded_at").order("name").order("version", { ascending: false });
  say(error, "The files could not be loaded.");
  return (data ?? []) as FolderFile[];
}
/** Why a file cannot go into a folder, or null when it can. */
export function folderFileProblem(file: File): string | null {
  if (!FOLDER_FILE_TYPES[file.type]) return `${file.name}: only PDF, PNG, JPG, WebP, Word (.docx) and Excel (.xlsx) files can be uploaded.`;
  // rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): 20 MB per folder file (also checked by storage); no configurable value.
  if (file.size > FOLDER_FILE_MAX_BYTES) return `${file.name} is larger than 20 MB.`;
  return null;
}
/** Uploads a file into a folder; with `group` (and its name) it is the next version of that file. */
export async function uploadFolderFile(folderId: string, file: File, group?: { id: string; name: string }): Promise<void> {
  const problem = folderFileProblem(file);
  if (problem) throw new Error(problem);
  const path = `${folderId}/${crypto.randomUUID()}.${FOLDER_FILE_TYPES[file.type]}`;
  const put = await supabase.storage.from(FOLDER_FILE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (put.error) throw new Error(`${file.name} could not be uploaded. Please try again.`);
  const { error } = await supabase.from("document_folder_files").insert({ folder_id: folderId, ...(group ? { file_group: group.id } : {}), name: (group?.name ?? file.name).slice(0, 200), storage_path: path, size_bytes: file.size, mime_type: file.type });
  if (error) { await supabase.storage.from(FOLDER_FILE_BUCKET).remove([path]); throw new Error(`${file.name} could not be saved: ${error.message}`); }
}
/** Renames a file (every version of it). */
export async function renameFolderFile(group: string, name: string): Promise<void> {
  if (!name.trim() || name.trim().length > 200) throw new Error("A file name is 1 to 200 characters.");
  const { error } = await supabase.from("document_folder_files").update({ name: name.trim() }).eq("file_group", group);
  if (error) throw new Error(error.message || "The file could not be renamed.");
}
/** Deletes a file with all its versions (removed from storage at once). */
export async function deleteFolderFile(group: string): Promise<void> {
  const { error } = await supabase.from("document_folder_files").delete().eq("file_group", group);
  say(error, "The file could not be deleted.");
}
export async function folderFileLink(file: FolderFile): Promise<string> {
  const { data, error } = await supabase.storage.from(FOLDER_FILE_BUCKET).createSignedUrl(file.storage_path, 120, { download: file.name });
  if (error || !data?.signedUrl) throw new Error("The file could not be opened. Please try again.");
  return data.signedUrl;
}
