// UNIT-UPLOADS (owner, 2026-12-04): the plain unit uploader (no AI). Several files or a ZIP go to one unit and one category; a ZIP is
// listed here (no file is unpacked in the browser) and unpacked and checked on the server by unit-content-upload, with the same checks
// as AI Bulk Upload. The browser checks only so the list can show what will be skipped before anything is sent.
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): file types and archive ceilings mirror the server; sizes come from Business Rules.
import { unzipSync } from "fflate";
import { supabase } from "@/pages/admin/lib/supabase";
import type { Category } from "@/pages/admin/lib/bulkResources";

// rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): videos (MP4, WebM) are unit files too; no configurable value.
export const UNIT_FILE_TYPES = ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "png", "jpg", "jpeg", "webp", "txt", "mp4", "webm"];
export const UNIT_FILE_ACCEPT = [...UNIT_FILE_TYPES, "zip"].map((extension) => "." + extension).join(",");
// The server's archive ceilings (lms-bulk-worker/archive.ts): expanded total and expansion per entry.
// UPLOAD-DIRECT: a ZIP is unpacked in the browser and each file sent on its own, so the whole may expand to 4 GB (bombs: the ratio check).
const ZIP_EXPANDED = 4096 * 1048576;
const ZIP_RATIO = 200;
const SYSTEM_FILES = new Set(["thumbs.db", "desktop.ini", ".ds_store", "ehthumbs.db"]);

export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
/** The default title: the file name without its folder and extension. */
export const titleFromName = (name: string) => (name.split("/").at(-1) ?? name).replace(/\.[^.]+$/, "").replace(/_+/g, " ").trim() || "Document";
/** File-name order, numbers counted as numbers ("Week 2" before "Week 10"). */
export const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Why a file or ZIP entry is not saved (null: it is a supported document). Same rule as the server. */
export function skipReason(path: string): string | null {
  if (path.endsWith("/")) return "Folder";
  const parts = path.split("/");
  const base = parts.at(-1) ?? "";
  if (parts.some((part) => part === "__MACOSX" || part.startsWith(".")) || SYSTEM_FILES.has(base.toLowerCase())) return "Hidden or system file";
  const extension = extensionOf(base);
  if (extension === "zip") return "ZIP inside a ZIP";
  if (!UNIT_FILE_TYPES.includes(extension)) return extension ? `Unsupported type (.${extension})` : "Unsupported type (no extension)";
  return null;
}

export type ZipListing = { entries: { path: string; size: number }[]; skipped: { name: string; reason: string }[]; error?: string };

/** Lists a ZIP without unpacking it and refuses, as the server would, archives with unsafe paths, empty files, files over the limit,
 *  too many entries or a suspicious expansion. */
export async function listZip(file: File, maxBytes: number, maxFiles: number): Promise<ZipListing> {
  const found: { path: string; size: number; compressed: number }[] = [];
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (file.size > maxBytes) return { entries: [], skipped: [], error: `${file.name} is larger than the ${Math.floor(maxBytes / 1048576)} MiB limit for a ZIP.` };
  try {
    unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (entry) => { found.push({ path: entry.name, size: entry.originalSize, compressed: entry.size }); return false; } });
  } catch { return { entries: [], skipped: [], error: `${file.name} is not a readable ZIP.` }; }
  const files = found.filter((entry) => !entry.path.endsWith("/"));
  const unsafe = found.find((entry) => entry.path.startsWith("/") || /[\\:]/.test(entry.path) || [...entry.path].some((ch) => ch.charCodeAt(0) < 32) ||entry.path.split("/").some((part, index, all) => part === ".." || part === "." || (!part && index < all.length - 1)));
  if (unsafe) return { entries: [], skipped: [], error: `${file.name} was refused: unsafe path ${unsafe.path}.` };
  const empty = files.find((entry) => entry.size === 0);
  if (empty) return { entries: [], skipped: [], error: `${file.name} has an empty file (${empty.path}). Remove it and zip the folder again.` };
  const big = files.find((entry) => entry.size > maxBytes);
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (big) return { entries: [], skipped: [], error: `${file.name} was refused: ${big.path} is larger than the ${Math.floor(maxBytes / 1048576)} MiB limit.` };
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (files.length > maxFiles) return { entries: [], skipped: [], error: `${file.name} has more than ${maxFiles} files.` };
  if (files.reduce((sum, entry) => sum + entry.size, 0) > ZIP_EXPANDED || files.some((entry) => entry.size > Math.max(entry.compressed, 1) * ZIP_RATIO)) {
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    return { entries: [], skipped: [], error: `${file.name} was refused: it expands beyond the safe limits (a possible ZIP bomb).` };
  }
  const skipped = found.filter((entry) => !entry.path.endsWith("/") && skipReason(entry.path)).map((entry) => ({ name: `${file.name} › ${entry.path}`, reason: skipReason(entry.path)! }));
  return { entries: files.filter((entry) => !skipReason(entry.path)).map(({ path, size }) => ({ path, size })), skipped };
}

export type UploadItem = { entry?: string; title: string; description: string; visible: boolean; sort: number; category?: Category };
export type UploadResult = { results: { key: string; ok: boolean; id?: string; error?: string }[]; skipped: { name: string; reason: string }[] };

/** Posts one upload to unit-content-upload; a refusal throws with the server's own message. */
async function invokeUpload<T>(meta: Record<string, unknown>, file: File): Promise<T> {
  const body = new FormData();
  body.set("meta", JSON.stringify(meta));
  body.set("file", file, file.name);
  const { data, error } = await supabase.functions.invoke("unit-content-upload", { body });
  if (error) {
    let message = "The upload did not reach the server. Try again.";
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) { try { const reply = await context.clone().json(); if (typeof reply?.message === "string") message = reply.message; } catch { /* keep */ } }
    throw new Error(message);
  }
  return data as T;
}

/** Sends one file (mode "file") or one ZIP with the entries to save (mode "zip") to unit-content-upload. */
export function sendUnitFiles(unitId: string, category: Category, mode: "file" | "zip", file: File, items: UploadItem[]): Promise<UploadResult> {
  return invokeUpload<UploadResult>({ unitId, category, mode, items }, file);
}

/** UPLOAD-PATHS: a single file into a unit (Add from documents): the server's checks, one row; throws with the reason it was refused. */
export async function sendUnitFile(unitId: string, category: Category, file: File, item: Omit<UploadItem, "entry">): Promise<string> {
  const reply = await sendUnitFiles(unitId, category, "file", file, [item]);
  const result = reply.results[0];
  if (!result?.ok || !result.id) throw new Error(result?.error ?? "The file could not be added to the unit.");
  return result.id;
}

/** UPLOAD-PATHS: outcome evidence for a student's unit result (LMS › Results), checked on the server; returns the stored path. */
export async function sendOutcomeEvidence(unitId: string, studentId: string, file: File): Promise<string> {
  const reply = await invokeUpload<{ path?: string }>({ unitId, studentId, mode: "evidence" }, file);
  if (!reply?.path) throw new Error("The file could not be stored. Try again.");
  return reply.path;
}

/** Why the server refused a call, from its own reply. */
async function refusal(error: unknown, fallback: string): Promise<string> {
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) { try { const reply = await context.clone().json(); if (typeof reply?.message === "string") return reply.message; } catch { /* keep */ } }
  return fallback;
}

/** UPLOAD-DIRECT (owner 2026-12-24, up to 500 MB): one file straight to storage, then checked and added on the server; returns the new row's id. */
export async function sendUnitFileDirect(unitId: string, category: Category, file: Blob, name: string, item: Omit<UploadItem, "entry" | "category">): Promise<string> {
  const ready = await supabase.functions.invoke("unit-content-upload", { body: { action: "prepare", unitId, name, size: file.size } });
  if (ready.error) throw new Error(await refusal(ready.error, "The upload could not be started. Try again."));
  const slot = ready.data as { path: string; token: string; contentType: string };
  const sent = await supabase.storage.from("unit-content").uploadToSignedUrl(slot.path, slot.token, new Blob([file], { type: slot.contentType }), { contentType: slot.contentType });
  if (sent.error) throw new Error("The file did not finish uploading. Check the connection and try again.");
  const done = await supabase.functions.invoke("unit-content-upload", { body: { action: "finish", unitId, name, path: slot.path, category, ...item } });
  if (done.error) throw new Error(await refusal(done.error, "The file could not be added to the unit."));
  return (done.data as { id: string }).id;
}

/** One file of a ZIP, unpacked in the browser (only that entry is inflated). */
export function zipEntry(zip: Uint8Array, entry: string): Blob {
  const out = unzipSync(zip, { filter: (f) => f.name === entry });
  const bytes = out[entry];
  if (!bytes) throw new Error("This file could not be read from the ZIP.");
  return new Blob([bytes.slice()]);
}
