/**
 * OFFICE-USE-IN-BOX (owner 2026-12-02): office use is stamped into each workbook's own office-use box, never on an added page.
 * This finds the office-use rows in a workbook's text ("Office Use Only", "Administrative use only", "Entered onto Student
 * Management", ... with "Initial:" / "Updated:") and places four fields on each: a tick after "Initial:", the admin's initials,
 * a tick after "Updated:" and the office-use date. Pure: it reads text items (the workbook's text positions), nothing else.
 * The admin confirms or adjusts the placement in the assessment's setup; when nothing is found the office-use page is the fallback.
 */
import type { OfficeField } from "./stamp";

/** A text run of a page: x / y in points from the top-left, its width and height. */
export interface TextItem { str: string; x: number; y: number; w: number; h: number }
export interface PageText { page: number; width: number; height: number; items: TextItem[] }
/** A label of an office-use row: where it starts (x0) and ends (x), its line (y, top) and height. */
export interface OfficeLabel { x0: number; x: number; y: number; h: number }
export interface OfficeRow { page: number; text: string; initial: OfficeLabel | null; updated: OfficeLabel | null }

// rule-policy: technical office-use-in-box OFFICE-USE-IN-BOX (owner 2026-12-02): the wording that marks an office-use row; no configurable value.
export const OFFICE_ROW = /office use only|for office use|administrative use only|office use|entered (?:onto|into) (?:the )?student (?:management|database)|student management (?:system|database)/i;
const LABEL = /\b(initials?|updated)\s*:?/gi;

/** Approximate Helvetica / Arial advance widths (share of the font size), enough to find a label inside a run of text. */
function charWidth(c: string): number {
  if (/[ il.,:;!|'`]/.test(c)) return 0.28;
  if (/[fjrtI]/.test(c)) return 0.33;
  if (/[mw]/.test(c)) return 0.83;
  if (/[MW]/.test(c)) return 0.9;
  if (/[A-Z]/.test(c)) return 0.68;
  if (/[0-9]/.test(c)) return 0.56;
  return 0.54;
}
const textWidth = (s: string) => [...s].reduce((n, c) => n + charWidth(c), 0);
/** Where (x) a slice of a run starts / ends: the run's width shared out by character widths (runs have no per-character positions). */
function xAt(item: TextItem, index: number): number {
  const full = textWidth(item.str);
  return full ? item.x + item.w * (textWidth(item.str.slice(0, index)) / full) : item.x;
}

/** The office-use rows of the workbook, with where their Initial / Updated labels end. */
export function findOfficeRows(pages: PageText[]): OfficeRow[] {
  const rows: OfficeRow[] = [];
  for (const p of pages) {
    const anchors = p.items.filter((i) => OFFICE_ROW.test(i.str));
    if (!anchors.length) continue;
    // the labels that belong to a row: on the anchors' lines or the next lines of the same row (within 30 pt below the anchor)
    const labelled: ({ key: "initial" | "updated" } & OfficeLabel)[] = [];
    for (const it of p.items) {
      if (!anchors.some((a) => it.y >= a.y - 4 && it.y <= a.y + 30)) continue;
      for (const m of it.str.matchAll(LABEL)) {
        const key = /^updated/i.test(m[1]) ? "updated" : "initial";
        const at = m.index ?? 0;
        labelled.push({ key, x0: xAt(it, at), x: xAt(it, at + m[0].trimEnd().length), y: it.y, h: it.h || 8 });
      }
    }
    // one row per anchor block: the labels close to it (rows of one page are far apart)
    const used = new Set<number>();
    for (const a of anchors) {
      if (used.has(Math.round(a.y / 40))) continue;
      used.add(Math.round(a.y / 40));
      const mine = labelled.filter((l) => l.y >= a.y - 4 && l.y <= a.y + 30);
      const initial = mine.find((l) => l.key === "initial") ?? null;
      const updated = mine.find((l) => l.key === "updated") ?? null;
      if (!initial && !updated) continue;
      rows.push({ page: p.page, text: a.str.trim().slice(0, 80), initial, updated });
    }
  }
  return rows;
}

/** Fields for the rows: tick after "Initial:" then the initials; tick after "Updated:" then the date (page fractions, top-left). */
export function officeFields(pages: PageText[], rows: OfficeRow[]): OfficeField[] {
  const out: OfficeField[] = [];
  for (const r of rows) {
    const p = pages.find((x) => x.page === r.page); if (!p) continue;
    const W = p.width, H = p.height;
    const box = (x: number, top: number, w: number, h: number) => ({ x: x / W, y: top / H, w: w / W, h: h / H });
    const s = 8;
    const id = (k: string, y: number) => `office-${r.page}-${Math.round(y)}-${k}`;
    const last = r.updated ?? r.initial!;
    const tickAt = (l: OfficeLabel, x: number) => box(x, l.y + (l.h - s) / 2, s, s);
    const roomAfterInitial = r.initial && r.updated && r.updated.x0 > r.initial.x ? r.updated.x0 - r.initial.x : Infinity;
    if (roomAfterInitial >= s + 4) {
      // a box printed after each label ("Initial: ☐ Updated: ☐"): the ticks go into them; the initials and date follow the last box
      if (r.initial) out.push({ id: id("it", r.initial.y), page: r.page, key: "initial_tick", row: r.text, ...tickAt(r.initial, r.initial.x + 2) });
      if (r.updated) out.push({ id: id("ut", r.updated.y), page: r.page, key: "updated_tick", row: r.text, ...tickAt(r.updated, r.updated.x + 2) });
      const ix = last.x + 2 + s + 6;
      out.push({ id: id("in", last.y), page: r.page, key: "initials", row: r.text, ...box(ix, last.y - 1, 22, s + 2) });
      out.push({ id: id("dt", last.y), page: r.page, key: "date", row: r.text, ...box(ix + 26, last.y - 1, Math.max(30, Math.min(52, W - (ix + 26) - 16)), s + 2) });
    } else {
      // labels with no room between them ("Initial: Updated:"): after the last label, in order: Initial tick, initials, Updated tick, date
      let x = last.x + 4;
      if (r.initial) { out.push({ id: id("it", last.y), page: r.page, key: "initial_tick", row: r.text, ...tickAt(last, x) }); x += s + 2; }
      out.push({ id: id("in", last.y), page: r.page, key: "initials", row: r.text, ...box(x, last.y - 1, 20, s + 2) }); x += 24;
      if (r.updated) { out.push({ id: id("ut", last.y), page: r.page, key: "updated_tick", row: r.text, ...tickAt(last, x) }); x += s + 2; }
      out.push({ id: id("dt", last.y), page: r.page, key: "date", row: r.text, ...box(x, last.y - 1, Math.max(30, Math.min(52, W - x - 16)), s + 2) });
    }
  }
  return out;
}

/** The pages' text from a pdf.js document (the same text the setup's detector reads). */
export async function pdfPageTexts(doc: { numPages: number; getPage(n: number): Promise<{ getViewport(o: { scale: number }): { width: number; height: number }; getTextContent(): Promise<{ items: unknown[] }> }> }): Promise<PageText[]> {
  const pages: PageText[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = (tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[])
      .filter((i) => typeof i.str === "string" && i.str.trim() && i.transform)
      .map((i) => ({ str: i.str as string, x: i.transform![4], y: vp.height - i.transform![5] - (i.height || 8) * 0.8, w: i.width ?? 0, h: i.height || 8 }));
    pages.push({ page: n, width: vp.width, height: vp.height, items });
  }
  return pages;
}

/** Detects the office-use layout of a workbook: its rows, its fields and whether anything was found (else: the fallback page). */
export async function detectOfficeLayout(doc: Parameters<typeof pdfPageTexts>[0]): Promise<{ rows: OfficeRow[]; fields: OfficeField[]; found: boolean }> {
  const pages = await pdfPageTexts(doc);
  const rows = findOfficeRows(pages);
  const fields = officeFields(pages, rows);
  return { rows, fields, found: fields.length > 0 };
}
