// The two agent onboarding blanks as PDFs (2026-11-17): reading their AcroForm fields into placed signing fields, flattening them into
// plain pages (the Sign module prints and overlays its own fields), joining them into the one document the agent signs, and splitting
// the signed document back into the two files kept on the agency. Runtime-neutral (Deno function and the offline tests); pdf-lib comes
// from the function's import map or node_modules. Loaded lazily by the function (the PDF engine never loads at boot).
import { clip, endPath, popGraphicsState, pushGraphicsState, rectangle, PDFDocument, PDFRadioGroup, PDFRef, rgb, StandardFonts } from "pdf-lib";
import { PAGE_H, PAGE_W, STRIP_H, wrapLabel, type AddedPages, type AgentForm } from "./agent-form.ts";
import { AGENT_ONBOARDING_DOCS, placeTemplateFields, type OnboardingDoc, type PlacedField, type WidgetBox } from "./agent-onboarding.ts";

export interface BlankTemplate { fields: PlacedField[]; flattened: Uint8Array; pages: number }

/**
 * A blank: every form field's widget (its page and rectangle) becomes a placed signing field through the registry, then the form is
 * flattened so the stored template has no interactive fields left (the page content keeps the printed boxes and lines).
 */
export async function readBlankTemplate(doc: OnboardingDoc, bytes: Uint8Array, print?: (pdf: PDFDocument) => Promise<void>): Promise<BlankTemplate> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = pdf.getPages();
  if (pages.length !== AGENT_ONBOARDING_DOCS[doc].pages) throw new Error(`The ${AGENT_ONBOARDING_DOCS[doc].name} blank has ${AGENT_ONBOARDING_DOCS[doc].pages} pages; this file has ${pages.length}.`);
  // Each widget annotation is listed in its page's Annots: the page of a widget is the page whose Annots holds its reference.
  const pageOfRef = new Map<string, number>();
  pages.forEach((page, index) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let k = 0; k < annots.size(); k++) { const ref = annots.get(k); if (ref instanceof PDFRef) pageOfRef.set(ref.toString(), index); }
  });
  const refOf = (dict: unknown) => { for (const [ref, object] of pdf.context.enumerateIndirectObjects()) if (object === dict) return ref.toString(); return null; };
  const form = pdf.getForm();
  const widgets: WidgetBox[] = [];
  for (const field of form.getFields()) {
    const name = field.getName();
    const radio = field instanceof PDFRadioGroup;
    for (const widget of field.acroField.getWidgets()) {
      const rect = widget.getRectangle();
      const ref = refOf(widget.dict);
      const index = ref ? pageOfRef.get(ref) : undefined;
      if (index === undefined) throw new Error(`The field ${name} is not on any page of the ${AGENT_ONBOARDING_DOCS[doc].name} blank.`);
      const page = pages[index];
      const option = radio ? widget.getOnValue()?.decodeText() ?? null : null;
      widgets.push({ name, option, page: index + 1, x: rect.x, y: rect.y, width: rect.width, height: rect.height, pageWidth: page.getWidth(), pageHeight: page.getHeight() });
    }
  }
  const fields = placeTemplateFields(doc, widgets);
  form.flatten();
  await print?.(pdf); // an organisation's own details on the neutral file
  return { fields, flattened: await pdf.save(), pages: pages.length };
}

/**
 * DYNAMIC-DOCUMENTS: a document's form drawn into it. The printed words of a renamed or removed question are covered (in the colour of the
 * page there) and the new words written; the added questions get pages of their own after `last` (0-based), under the document's own
 * letterhead, in its table style. `first` is the document's first page. The answers are not drawn here: they are fields like any other.
 */
export async function drawAgentForm(pdf: PDFDocument, form: AgentForm, layout: AddedPages, place: { first: number; last: number; source: string; title: string }): Promise<void> {
  const [regular, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const latin = (t: string) => t.normalize("NFKC").replace(/[^\x20-\x7e\xa0-\xff\u2018\u2019\u201c\u201d\u2013\u2014\u2022\u2026]/g, "");
  const pages = pdf.getPages();
  if (form.printed?.source === place.source) for (const spot of form.printed.spots) {
    const page = pages[place.first + spot.page - 1];
    const label = form.removed.includes(spot.name) ? "" : form.changed[spot.name]?.label ?? null;
    if (!page || label === null) continue;
    const { width: W, height: H } = page.getSize(), [r, g, b] = [1, 3, 5].map((i) => parseInt(spot.color.slice(i, i + 2), 16) / 255);
    const box = { x: spot.x * W, y: H - (spot.y + spot.h) * H, width: spot.w * W, height: spot.h * H };
    page.drawRectangle({ x: box.x - 1, y: box.y - 1.5, width: box.width + 2, height: box.height + 3, color: rgb(r, g, b) });
    if (!label) continue;
    // the same size as the words it replaces, smaller only when the new ones are longer
    let size = 9, lines = wrapLabel(latin(label), box.width + 8, size);
    while (size > 5.5 && (lines.length * size * 1.15 > Math.max(box.height + 3, size * 1.2) || lines.some((l) => regular.widthOfTextAtSize(l, size) > box.width + 8))) { size -= 0.5; lines = wrapLabel(latin(label), box.width + 8, size); }
    lines.forEach((l, i) => page.drawText(l, { x: box.x, y: box.y + box.height - size * (0.9 + i * 1.15), size, font: regular, color: rgb(0, 0, 0) }));
  }
  if (!layout.pages.length) return;
  const own = pages[place.last], { width: OW, height: OH } = own.getSize();
  // the letterhead: the line across the top, then only the badge that hangs below it (never the title or a side bar of that page)
  const head = await pdf.embedPage(own, { left: 0, right: OW, bottom: OH - STRIP_H, top: OH });
  const shape = [[0, 0, PAGE_W, 100], [45, 100, 125, 23], [85, 123, 40, STRIP_H - 123]].map(([x, y, w, h]) => rectangle(x, PAGE_H - y - h, w, h));
  const grey = rgb(0.75, 0.75, 0.75), line = rgb(0.55, 0.55, 0.55);
  layout.pages.forEach((rows, n) => {
    const page = pdf.insertPage(place.last + 1 + n, [PAGE_W, PAGE_H]);
    page.pushOperators(pushGraphicsState(), ...shape, clip(), endPath());
    page.drawPage(head, { x: 0, y: PAGE_H - STRIP_H, width: PAGE_W, height: STRIP_H });
    page.pushOperators(popGraphicsState());
    const title = latin(place.title);
    page.drawText(title, { x: Math.max(layout.left, (PAGE_W - bold.widthOfTextAtSize(title, 12)) / 2), y: PAGE_H - 154, size: 12, font: bold, color: rgb(0.45, 0.45, 0.45) });
    for (const row of rows) {
      const top = PAGE_H - row.y;
      if (row.kind === "heading") { page.drawText(latin(row.text[0]), { x: layout.left, y: top - 15, size: 10.5, font: bold, color: rgb(0.1, 0.1, 0.1) }); continue; }
      page.drawRectangle({ x: layout.left, y: top - row.h, width: layout.labelWidth, height: row.h, color: grey, borderColor: line, borderWidth: 0.6 });
      page.drawRectangle({ x: layout.left + layout.labelWidth, y: top - row.h, width: layout.right - layout.left - layout.labelWidth, height: row.h, borderColor: line, borderWidth: 0.6 });
      const start = top - (row.h - row.text.length * layout.line) / 2 - layout.size;
      row.text.forEach((t, i) => page.drawText(latin(t), { x: layout.left + 6, y: start - i * layout.line, size: layout.size, font: regular, color: rgb(0, 0, 0) }));
    }
    const foot = `Additional questions, page ${n + 1} of ${layout.pages.length}`;
    page.drawLine({ start: { x: layout.left - 40, y: 34 }, end: { x: layout.right, y: 34 }, thickness: 0.6, color: line });
    page.drawText(foot, { x: layout.right - regular.widthOfTextAtSize(foot, 8), y: 23, size: 8, font: regular, color: rgb(0.2, 0.2, 0.2) });
  });
}
/** One document with its form drawn into it. */
export async function withAgentForm(bytes: Uint8Array, form: AgentForm, layout: AddedPages, source: string, title: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  await drawAgentForm(pdf, form, layout, { first: 0, last: pdf.getPageCount() - 1, source, title });
  return await pdf.save({ useObjectStreams: false });
}

/** One document from several: the pages of each, in order. */
export async function mergePdfs(parts: Uint8Array[], edit?: (doc: PDFDocument) => void | Promise<void>): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const bytes of parts) {
    const source = await PDFDocument.load(bytes, { updateMetadata: false });
    for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page);
  }
  // A change to the merged pages before the one save (2026-11-21: the P06 Item 4 words removed); written in full, nothing old kept.
  await edit?.(out);
  return await out.save({ useObjectStreams: false });
}

/** The first `firstPages` pages and the rest, as two documents (the signed application form and the signed agreement). */
export async function splitPdf(bytes: Uint8Array, firstPages: number): Promise<[Uint8Array, Uint8Array]> {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const total = source.getPageCount();
  const cut = Math.min(Math.max(1, Math.floor(firstPages)), total - 1);
  const part = async (from: number, to: number) => {
    const out = await PDFDocument.create();
    const indices = []; for (let i = from; i < to; i++) indices.push(i);
    for (const page of await out.copyPages(source, indices)) out.addPage(page);
    out.setSubject(source.getSubject() ?? "");
    return await out.save({ useObjectStreams: false });
  };
  return [await part(0, cut), await part(cut, total)];
}

/**
 * A staff-edited revision of a signed application form (2026-11-18): the same pages, with a band across the top of each page saying it was
 * edited by SLIT staff and not signed again by the applicant. Latin-1 text only (the standard font).
 */
export async function markRevision(bytes: Uint8Array, note: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const text = note.replace(/[^\x20-\x7e]/g, "-").slice(0, 160);
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    let size = 8;
    while (size > 5 && font.widthOfTextAtSize(text, size) > width - 48) size -= 0.5;
    page.drawRectangle({ x: 18, y: height - 22, width: width - 36, height: 15, color: rgb(1, 0.95, 0.8), borderColor: rgb(0.85, 0.55, 0.1), borderWidth: 0.6 });
    page.drawText(text, { x: 24, y: height - 17.5, size, font, color: rgb(0.5, 0.25, 0) });
  }
  pdf.setSubject(`${pdf.getSubject() ?? ""} | ${text}`.slice(0, 250));
  return await pdf.save();
}
