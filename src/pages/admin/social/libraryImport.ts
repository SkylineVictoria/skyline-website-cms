// SOCIAL part 8: "Bring in many". Turns a sheet into posts for the Library. No network here, so it is tested offline.
import { parseCsv } from "../../../lib/holidayImport";
export interface Incoming { key: string; topic: string; body: string; bigWords: string; alt: string; once: boolean; courseId?: string; linkUrl?: string; file?: File; photo?: boolean }
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const MAX_ROWS = 200;
const HEAD: Record<string, "body" | "bigWords" | "topic" | "use" | "alt"> = { message: "body", words: "body", post: "body", text: "body", "big words": "bigWords", headline: "bigWords", title: "bigWords", topic: "topic", use: "use", reuse: "use", "picture description": "alt", description: "alt" };
/** The first sentence, short enough for a picture. */
export const firstWords = (t: string) => { const s = t.trim().split(/(?<=[.!?])\s|\n/)[0].replace(/[.]$/, ""); return s.length <= 90 ? s : `${s.slice(0, 88).replace(/\s+\S*$/, "")}…`; };
export function sheetPosts(rows: unknown[][]): { posts: Incoming[]; problems: string[] } {
  const at = rows.findIndex((r) => r.some((c) => String(c ?? "").trim())), problems: string[] = [], posts: Incoming[] = [];
  if (at < 0) return { posts, problems: ["The sheet is empty."] };
  const col: Partial<Record<"body" | "bigWords" | "topic" | "use" | "alt", number>> = {}; rows[at].forEach((c, i) => { const k = HEAD[String(c ?? "").trim().toLowerCase()]; if (k && col[k] === undefined) col[k] = i; });
  if (col.body === undefined) return { posts, problems: ["The first row needs a column called Message."] };
  const get = (r: unknown[], k: keyof typeof col) => (col[k] === undefined ? "" : String(r[col[k]!] ?? "").trim()), seen = new Set<string>();
  rows.slice(at + 1).forEach((r, i) => {
    const body = get(r, "body"); if (!r.some((c) => String(c ?? "").trim())) return; if (!body) { problems.push(`Row ${at + i + 2} has no message.`); return; }
    if (seen.has(body.toLowerCase())) { problems.push(`Row ${at + i + 2} is there twice.`); return; } seen.add(body.toLowerCase());
    const bigWords = (get(r, "bigWords") || firstWords(body)).slice(0, 120); posts.push({ key: String(posts.length), topic: get(r, "topic"), body: body.slice(0, 6000), bigWords, alt: get(r, "alt") || `A picture with the words: ${bigWords}`, once: /once|one/i.test(get(r, "use")) }); });
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (posts.length > MAX_ROWS) { problems.push(`Only the first ${MAX_ROWS} rows are used.`); posts.length = MAX_ROWS; } return { posts, problems };
}
export async function readPosts(file: File): Promise<{ posts: Incoming[]; problems: string[] }> {
  if (file.size > 2 * 1048576) return { posts: [], problems: ["The file must be 2 MB or smaller."] }; const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) return sheetPosts(parseCsv(await file.text()));
  if (name.endsWith(".xlsx")) { try { const { readSheet } = await import("read-excel-file/browser"); return sheetPosts((await readSheet(file)) as unknown[][]); } catch { return { posts: [], problems: ["The Excel file could not be read. Save it as .xlsx or .csv and try again."] }; } }
  return { posts: [], problems: ["Choose an Excel (.xlsx) or CSV (.csv) file."] };
}
/** The words under a new picture: Skyline does not know what it shows, so a person fills in the [gap]. */
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const picturePost = (file: File, key: string): Incoming => ({ key, topic: "", body: "[What does this picture show?]", bigWords: "", alt: "", once: true, file, photo: true });
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const pagePost = (p: { id: string; title: string; words?: string; link: string; courseId?: string }): Incoming => { const big = p.title.replace(/^[A-Z]{2,4}\d{4,6}\s+/, "").slice(0, 120); return { key: p.id, topic: "", body: p.words?.trim() || `Learn more about ${big} on our website.`, bigWords: big, alt: `A picture with the words: ${big}`, once: false, linkUrl: p.link, courseId: p.courseId }; };
