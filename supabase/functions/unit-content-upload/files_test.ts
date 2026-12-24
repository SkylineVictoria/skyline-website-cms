import { strToU8, zipSync } from "npm:fflate@0.8.3";
import { extractEntry, readArchive } from "../lms-bulk-worker/archive.ts";
import { contentMatches, skipReason, storedTitle, titleFromName } from "./files.ts";

const mib = 1048576;
const verify = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const rejects = (run: () => unknown, message: string) => {
  try { run(); } catch (error) { verify(error instanceof Error && error.message.includes(message), String(error)); return; }
  throw new Error("Expected rejection");
};
const pdf = strToU8("%PDF-1.4\nUnit notes");
const docx = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w:document/>") });

Deno.test("a ZIP with 3 documents and junk keeps the documents and names what is skipped", () => {
  const archive = zipSync({
    "Week 2 Notes.pdf": pdf, "Week 1 Notes.pdf": pdf, "slides/Intro.docx": docx,
    "__MACOSX/._Week 1 Notes.pdf": strToU8("junk"), ".DS_Store": strToU8("junk"), "Thumbs.db": strToU8("junk"),
    "virus.exe": strToU8("MZ"), "inner.zip": zipSync({ "a.pdf": pdf }),
  });
  const entries = readArchive(archive, 25 * mib, 400);
  const kept = entries.filter((entry) => !skipReason(entry.path));
  verify(kept.map((entry) => entry.path).sort().join("|") === "Week 1 Notes.pdf|Week 2 Notes.pdf|slides/Intro.docx", "wrong kept entries");
  for (const entry of kept) verify(contentMatches(extractEntry(archive, entry), entry.path.split(".").at(-1)!, 25 * mib), `${entry.path} content`);
  verify(skipReason("__MACOSX/._Week 1 Notes.pdf") === "Hidden or system file", "macos junk");
  verify(skipReason("Thumbs.db") === "Hidden or system file" && skipReason(".DS_Store") === "Hidden or system file", "system files");
  verify(skipReason("virus.exe") === "Unsupported type (.exe)" && skipReason("inner.zip") === "ZIP inside a ZIP" && skipReason("folder/") === "Folder", "reasons");
  verify(titleFromName("slides/Week_1 Intro.docx") === "Week 1 Intro", "title from name");
});

Deno.test("unsafe ZIPs are refused by the same reader as AI Bulk Upload: ../ and absolute paths, bombs, over max_mib, damaged data", () => {
  rejects(() => readArchive(zipSync({ "../outside.pdf": pdf }), mib, 100), "unsafe");
  rejects(() => readArchive(zipSync({ "a/../../outside.pdf": pdf }), mib, 100), "unsafe");
  rejects(() => readArchive(zipSync({ "/etc/passwd.pdf": pdf }), mib, 100), "unsafe");
  rejects(() => readArchive(zipSync({ "dir\\name.pdf": pdf }), mib, 100), "unsafe");
  rejects(() => readArchive(zipSync({ "bomb.pdf": new Uint8Array(5_000_000) }), 25 * mib, 100), "expansion");
  rejects(() => readArchive(zipSync({ "big.pdf": new Uint8Array(4096) }, { level: 0 }), 4095, 100), "expansion");
  rejects(() => readArchive(zipSync(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`f${i}.pdf`, pdf]))), mib, 4), "expansion");
  rejects(() => readArchive(new Uint8Array(64), mib, 100), "Invalid");
  const stored = zipSync({ "a.pdf": pdf }, { level: 0 });
  const entry = readArchive(stored, mib, 100)[0];
  stored[entry.start] ^= 1;
  rejects(() => extractEntry(stored, entry), "unsafe");
});

Deno.test("the type is checked by content, not by extension", () => {
  verify(contentMatches(pdf, "pdf", mib) && !contentMatches(strToU8("<html><script>"), "pdf", mib), "pdf");
  verify(contentMatches(docx, "docx", mib) && !contentMatches(docx, "pptx", mib) && !contentMatches(pdf, "docx", mib), "office package");
  verify(!contentMatches(zipSync({ "[Content_Types].xml": strToU8("x"), "word/document.xml": strToU8("x"), "word/vbaProject.bin": strToU8("x") }), "docx", mib), "macros refused");
  verify(contentMatches(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "png", mib) && !contentMatches(new Uint8Array([0xff, 0xd8, 0xff]), "png", mib), "png");
  verify(contentMatches(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "jpg", mib) && contentMatches(strToU8("RIFF\0\0\0\0WEBPVP8 "), "webp", mib), "images");
  verify(contentMatches(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]), "doc", mib) && !contentMatches(pdf, "xls", mib), "ole");
  verify(contentMatches(strToU8("plain notes"), "txt", mib) && !contentMatches(new Uint8Array([0x41, 0, 0x42]), "txt", mib), "txt");
  verify(!contentMatches(pdf, "exe", mib) && !contentMatches(strToU8("PK\x03\x04"), "zip", mib), "not a unit file type");
});

Deno.test("titles carry the category, learning stays plain", () => {
  const labels = { learning: "Learning Materials", assessment: "Assessments", self_assessment: "Self-Assessment", assessor: "Assessor Resources" };
  verify(storedTitle("learning", "Week 1", labels) === "Week 1", "learning plain");
  verify(storedTitle("assessor", "Benchmarks", labels) === "Assessor Resources: Benchmarks", "assessor label");
  verify(storedTitle("learning", "Assessments: overview", labels) === "Learning Materials: Assessments: overview", "ambiguous learning title");
  verify(storedTitle("self_assessment", "  ", labels) === "Self-Assessment: Document", "blank title");
});

// UPLOAD-DIRECT: a big file is checked in parts (first bytes, a PDF's last bytes, an Office package's ZIP directory).
Deno.test("UPLOAD-DIRECT: a big file's parts are checked like the whole file", async () => {
  const { centralDirectory, directoryNames, headMatches, officeNamesOk } = await import("./direct.ts");
  const docx = zipSync({ "[Content_Types].xml": new TextEncoder().encode("<Types/>"), "word/document.xml": new TextEncoder().encode("<w:document/>") });
  const where = centralDirectory(docx.subarray(Math.max(0, docx.length - 65557)));
  if (!where) throw new Error("no directory");
  const names = directoryNames(docx.subarray(where.offset, where.offset + where.size), where.count) ?? [];
  if (!officeNamesOk(names, "docx")) throw new Error("a real Word package is refused");
  const macro = zipSync({ "[Content_Types].xml": new Uint8Array([1]), "word/document.xml": new Uint8Array([1]), "word/vbaProject.bin": new Uint8Array([1]) });
  const m = centralDirectory(macro)!;
  if (officeNamesOk(directoryNames(macro.subarray(m.offset, m.offset + m.size), m.count) ?? [], "docx")) throw new Error("a macro package is accepted");
  const pdfHead = new TextEncoder().encode("%PDF-1.7\n"), pdfTail = new TextEncoder().encode("trailer\n%%EOF\n");
  if (!headMatches(pdfHead, pdfTail, "pdf") || headMatches(pdfHead, new TextEncoder().encode("trailer"), "pdf")) throw new Error("PDF parts");
  const mp4 = new Uint8Array([0, 0, 0, 24, ...new TextEncoder().encode("ftypisom")]);
  if (!headMatches(mp4, new Uint8Array(), "mp4") || headMatches(pdfHead, new Uint8Array(), "mp4")) throw new Error("MP4 head");
  if (!headMatches(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), new Uint8Array(), "webm")) throw new Error("WebM head");
  if (headMatches(new TextEncoder().encode("hello"), new Uint8Array(), "txt")) throw new Error("a big text file is accepted");
});
