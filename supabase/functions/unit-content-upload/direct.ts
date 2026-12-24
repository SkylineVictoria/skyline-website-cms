// UPLOAD-DIRECT (owner 2026-12-24: "Allow to upload big size" -> 500 MB per file, videos too): a big file goes from the browser straight
// to storage (a one-time signed upload link into incoming/<unit>/, which no student or trainer can read) and is checked here without
// reading it whole: its first bytes (the type's signature), for a PDF its last bytes (%%EOF), and for a Word / PowerPoint / Excel package
// its ZIP directory (the same Office rule as files.ts: [Content_Types].xml and the main part, no macros, no embedded objects).
// rule-policy: technical upload-direct 2026-12-24 owner (UPLOAD-DIRECT): content checks of a big file read in parts; no configurable value.
import { checkSignature } from "../lms-bulk-worker/classify.ts";

const OFFICE_PART: Record<string, string> = { docx: "word/document.xml", pptx: "ppt/presentation.xml", xlsx: "xl/workbook.xml" };
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

/** Where a ZIP's central directory is, read from the file's last bytes (null: no end record, or a ZIP64 file). */
export function centralDirectory(tail: Uint8Array): { offset: number; size: number; count: number } | null {
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) !== 0x06054b50) continue;
    const count = u16(tail, i + 10), size = u32(tail, i + 12), offset = u32(tail, i + 16);
    if (offset === 0xffffffff || size === 0xffffffff) return null;
    return { offset, size, count };
  }
  return null;
}

/** The entry names of a ZIP central directory. */
export function directoryNames(directory: Uint8Array, count: number): string[] | null {
  const names: string[] = [];
  let i = 0;
  for (let n = 0; n < count; n++) {
    if (i + 46 > directory.length || u32(directory, i) !== 0x02014b50) return null;
    const nameLength = u16(directory, i + 28), extra = u16(directory, i + 30), comment = u16(directory, i + 32);
    if (i + 46 + nameLength > directory.length) return null;
    names.push(new TextDecoder().decode(directory.subarray(i + 46, i + 46 + nameLength)));
    i += 46 + nameLength + extra + comment;
  }
  return names;
}

/** The Office rule on a package's entry names. */
export const officeNamesOk = (names: string[], extension: string) =>
  names.includes("[Content_Types].xml") && names.includes(OFFICE_PART[extension])
  && !names.some((name) => /(?:^|\/)(vbaProject\.bin|embeddings\/)/i.test(name));

export const isOffice = (extension: string) => Object.hasOwn(OFFICE_PART, extension);

/** Whether a big file's first bytes (and, for a PDF, last bytes) are what its extension says. Text files are never checked this way. */
export function headMatches(head: Uint8Array, tail: Uint8Array, extension: string): boolean {
  if (["doc", "ppt", "xls"].includes(extension)) return OLE.every((byte, index) => head[index] === byte);
  if (["txt", "csv"].includes(extension)) return false;
  try { checkSignature(head, extension); } catch { return false; }
  if (extension === "pdf") return new TextDecoder("latin1").decode(tail).includes("%%EOF");
  return true;
}
