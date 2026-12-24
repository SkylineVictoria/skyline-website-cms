// UNIT-UPLOADS (owner, 2026-12-04: "+ Add learning content › File: multi-select and .zip; check the type by content, not just the
// extension; reject ZIP bombs and path traversal"; "both uploaders must share the same server checks, so one isn't safer than the
// other"). Pure helpers of unit-content-upload. The ZIP reader (bombs, ../ and absolute paths, encryption, damaged data) and the
// content signatures are the AI Bulk Upload worker's own code (lms-bulk-worker/archive.ts, classify.ts checkSignature), and an
// Office package is held to the worker's rule; only the types AI Bulk Upload does not take (.doc, .ppt, .xls, .txt) have their own check.
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): file signatures and archive checks shared with lms-bulk-worker; no configurable value.
import { readArchive } from "../lms-bulk-worker/archive.ts";
import { checkSignature } from "../lms-bulk-worker/classify.ts";

/** The types a unit file may have, with the content type it is stored under (never the browser's). */
export const MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  txt: "text/plain",
  // rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): videos are unit files too (owner: "Yes, add videos"); no configurable value.
  mp4: "video/mp4", webm: "video/webm",
  // rule-policy: technical upload-paths 2026-12-04 owner (UPLOAD-PATHS): the content type a CSV is stored under; no configurable value.
  csv: "text/plain", // UPLOAD-PATHS: Add from documents keeps a CSV as plain text (text/csv is not allowed in the bucket)
};
export const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
const SYSTEM_FILES = new Set(["thumbs.db", "desktop.ini", ".ds_store", "ehthumbs.db"]);

/** Why an archive entry is not saved (null: it is a supported document). Hidden / system files, nested ZIPs, other types. */
export function skipReason(path: string): string | null {
  if (path.endsWith("/")) return "Folder";
  const parts = path.split("/");
  const base = parts.at(-1) ?? "";
  if (parts.some((part) => part === "__MACOSX" || part.startsWith(".")) || SYSTEM_FILES.has(base.toLowerCase())) return "Hidden or system file";
  const extension = extensionOf(base);
  if (extension === "zip") return "ZIP inside a ZIP";
  if (!Object.hasOwn(MIME, extension)) return extension ? `Unsupported type (.${extension})` : "Unsupported type (no extension)";
  return null;
}

/** A storage-safe file name (same rule as the screens): letters, digits, dot, dash, underscore; at most 120 characters. */
export const safeName = (name: string) =>
  name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").replace(/\.{2,}/g, ".").slice(-120) || "file";
/** The default title of a file: its name without folder and extension. */
export const titleFromName = (name: string) => (name.split("/").at(-1) ?? name).replace(/\.[^.]+$/, "").replace(/_+/g, " ").trim() || "Document";

// The worker's Office rule (lms-bulk-worker/index.ts): [Content_Types].xml and the main part, no macros, no embedded objects.
const OFFICE_PART: Record<string, string> = { docx: "word/document.xml", pptx: "ppt/presentation.xml", xlsx: "xl/workbook.xml" };
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Whether a file's content is what its extension says. */
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
export function contentMatches(bytes: Uint8Array, extension: string, maxBytes: number): boolean {
  switch (extension) {
    case "doc": case "ppt": case "xls": return OLE.every((byte, index) => bytes[index] === byte);
    case "txt": case "csv": {
      if (bytes.includes(0)) return false;
      try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); return true; } catch { return false; }
    }
  }
  if (!Object.hasOwn(MIME, extension)) return false;
  try { checkSignature(bytes, extension); } catch { return false; }
  if (!OFFICE_PART[extension]) return true;
  try {
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    const entries = readArchive(bytes, maxBytes, 3000);
    return entries.some((entry) => entry.path === "[Content_Types].xml") && entries.some((entry) => entry.path === OFFICE_PART[extension])
      && !entries.some((entry) => /(?:^|\/)(vbaProject\.bin|embeddings\/)/i.test(entry.path));
  } catch { return false; }
}

export const CATEGORIES = ["learning", "assessment", "self_assessment", "assessor"] as const;
export type Category = typeof CATEGORIES[number];
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
const DEFAULT_LABELS: Record<Category, string> = { learning: "Learning Materials", assessment: "Assessments", self_assessment: "Self-Assessment", assessor: "Assessor Resources" };

/** The stored title: a unit file carries its category as "Label: title" (the Units screen and My learning read it back). A learning
 *  file keeps its plain title unless that title itself starts with a category label. */
export function storedTitle(category: Category, title: string, labels: Partial<Record<Category, string>>): string {
  const clean = title.replace(/\s+/g, " ").trim().slice(0, 180) || "Document";
  const all = CATEGORIES.flatMap((c) => [labels[c], DEFAULT_LABELS[c]].filter(Boolean) as string[]);
  const ambiguous = all.some((label) => clean.toLowerCase().startsWith(label.toLowerCase() + ":"));
  if (category === "learning" && !ambiguous) return clean;
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  return `${labels[category] || DEFAULT_LABELS[category]}: ${clean}`.slice(0, 200);
}
