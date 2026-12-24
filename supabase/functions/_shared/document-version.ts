// PRINTED-VERSION (owner 2026-12-24): the version printed in a document is a detail, never typed text. The document keeps {{document.version}};
// the real number of the version it is made from is written in when it is printed (letters and the enrolment form: the database does it,
// hr.document_printed; documents to sign and previews: here).
// rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
export const DOCUMENT_VERSION = "{{document.version}}";
const DETAIL = /\{\{\s*document\.version\s*(?:\|[^{}]*)?\}\}/gi;
const GAP = "(?:\\s|&nbsp;|:|<[^>]*>)*";
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?(?:\\s|&nbsp;)+\\d{4}";
/** "Version 1.1", "Ver. 2", "Version JAN 2026", "v1.2": the words before the number stay. The same rule as hr.document_version_detail. */
const TYPED = new RegExp(`\\b((?:version|ver\\.?)${GAP})(\\d{1,4}(?:\\.\\d{1,3}){0,2}|${MONTH})(?!\\d)|\\b(v)(\\d{1,3}\\.\\d{1,3})(?!\\d)`, "gi");

export interface Versioned { version?: number | null; version_major?: number | null; version_minor?: number | null }
/** "6.1": the version staff see in Templates, without the v. */
// rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
export const versionNumber = (t: Versioned) => `${t.version_major ?? t.version ?? 1}.${t.version_minor ?? 0}`;
export const printVersion = (html: string, number: string) => html.replace(DETAIL, number);
/** The version number typed in a text, as written ("Version 1.1"), or null. */
export function typedVersion(html: string | null | undefined): string | null {
  const m = String(html ?? "").match(TYPED)?.[0];
  return m ? m.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() : null;
}
/** The typed number replaced by the detail; the rest of the text is untouched. */
export const versionAsDetail = (html: string) => html.replace(TYPED, (_whole, words: string | undefined, _number, v: string | undefined) => `${words ?? v}${DOCUMENT_VERSION}`);

const PARTS = ["title", "body", "body_html", "header_html", "header_later_html", "footer_html"] as const;
/** A document as it prints: the detail filled with its own version (or the number given). A ready-made PDF is left as it is. */
export function printedDocument<T extends object>(t: T, number?: string): T {
  const row = t as Versioned & { kind?: string } & Partial<Record<(typeof PARTS)[number], string | null>>;
  if (row.kind === "pdf") return t;
  const out: Record<string, unknown> = {};
  for (const part of PARTS) { const text = row[part]; if (typeof text === "string") out[part] = printVersion(text, number ?? versionNumber(row)); }
  return { ...t, ...out };
}
