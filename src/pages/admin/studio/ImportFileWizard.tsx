// STUDIO-REMAINING (owner 2026-12-26): bring an outside file into Document Studio. A Word (.docx) file keeps its headings, lists,
// tables and bold / italic; a PDF gives its text. The file is read on this device (nothing goes to an AI or to a server until the draft
// is made). The places for details it finds ([Student Name], {{student.name}}) are matched to the catalogue; the rest are typed in.
// rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): the steps of the file import wizard (fixed rules STUDIO-REMAINING); display and steps the server enforces.
import { useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { docxToTemplateHtml } from "@/lib/docxImport";
import { loadCatalogue } from "@/lib/studioTemplates";
import { keyFrom, newId, type DataSource, type TemplateContent, type Variable } from "@/lib/studioAssembly";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";
import { defaultOf, studio, studioRel, type StudioVersion } from "@/lib/studioApi";
import { useStudioShared } from "@/lib/studioContext";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const PLACE = /\[([A-Z][A-Za-z0-9 '/-]{1,40})\]|\{\{\s*([A-Za-z][A-Za-z0-9 ._-]{1,60})\s*\}\}/g;
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);

/** The text of a PDF as paragraphs (one per line of the page), for a starting draft. */
async function pdfToHtml(bytes: Uint8Array): Promise<string> {
  const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdf.getDocument({ data: bytes.slice() }).promise;
  const out: string[] = [];
  // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): a PDF of up to 60 pages can be brought in; no configurable value.
  for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
    const text = await (await doc.getPage(n)).getTextContent();
    let line = "";
    for (const it of text.items as Array<{ str?: string; hasEOL?: boolean }>) { line += it.str ?? ""; if (it.hasEOL) { if (line.trim()) out.push(`<p>${esc(line.trim())}</p>`); line = ""; } }
    if (line.trim()) out.push(`<p>${esc(line.trim())}</p>`);
  }
  if (!out.length) throw new Error("No text was found in this PDF (it may be a scan). Use the Word file, or type the document in.");
  return sanitizeRichHtml(out.join(""));
}

export default function ImportFileWizard({ versions, onClose, onMade }: { versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const shared = useStudioShared();
  const [html, setHtml] = useState("");
  const [fileName, setFileName] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [catalogue, setCatalogue] = useState<DataSource[]>([]);
  const [map, setMap] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [docType, setDocType] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const places = useMemo(() => [...new Set([...html.matchAll(PLACE)].map((m) => (m[1] ?? m[2]).trim()))], [html]);
  const read = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError(""); setNotes([]);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const cat = catalogue.length ? catalogue : await loadCatalogue();
      setCatalogue(cat);
      let out = ""; const said: string[] = [];
      if (/\.docx$/i.test(file.name)) { const r = await docxToTemplateHtml(bytes); out = r.html.replace(/<img\b[^>]*>/gi, ""); if (r.droppedImages || /<img/i.test(r.html)) said.push("Pictures were left out: add the logo through the letterhead instead."); said.push(...r.warnings); }
      else if (/\.pdf$/i.test(file.name)) { out = await pdfToHtml(bytes); said.push("A PDF gives its text only: check the headings, lists and tables in the editor."); }
      else throw new Error("Choose a Word (.docx) or a PDF file.");
      setHtml(out); setFileName(file.name); setNotes(said);
      if (!name) setName(file.name.replace(/\.(docx|pdf)$/i, "").slice(0, 120));
      // each place found is matched to the catalogue field with the same name, when there is one
      const found = [...new Set([...out.matchAll(PLACE)].map((m) => (m[1] ?? m[2]).trim()))];
      setMap(Object.fromEntries(found.map((p) => { const k = p.toLowerCase(); const hit = cat.find((c) => c.key === k || c.label.toLowerCase() === k || `${c.grp} ${c.label}`.toLowerCase() === k); return [p, hit?.key ?? ""]; })));
    } catch (e) { setError(e instanceof Error ? e.message : "The file could not be read."); setHtml(""); } finally { setBusy(false); }
  };
  const finish = async () => {
    setBusy(true); setError("");
    try {
      const vars = new Map<string, Variable>();
      const body = html.replace(PLACE, (_w, b?: string, c?: string) => {
        const label = (b ?? c ?? "").trim(); const field = map[label]; const src = catalogue.find((x) => x.key === field);
        let key = keyFrom(src ? src.key : label); if (!/^[a-z]/.test(key)) key = `v_${key}`;
        if (!vars.has(key)) vars.set(key, src ? { id: newId(), key, label: src.label, type: src.type, source: { kind: "record", field: src.key }, required: true, missing: "block" }
          : { id: newId(), key, label, type: "text", source: { kind: "manual" }, required: true, missing: "block" });
        return `{{${key}}}`;
      });
      const lh = defaultOf(shared.defaults, "letterhead", "", docType.trim());
      const lhv = lh ? versions.filter((v) => v.item_id === lh && v.state === "published").sort((a, z) => z.major - a.major || z.minor - a.minor || z.patch - a.patch)[0] : undefined;
      const content: TemplateContent = { title: name.trim(), variables: [...vars.values()], blocks: [{ type: "text", html: body, label: "Imported text" }], ...(lh && lhv ? { letterhead: { item: lh, version: lhv.id, mode: "inherit" } } : {}) };
      const r = await studio<{ item: string }>("create", { kind: "document_template", name: name.trim(), description: `Brought in from the file ${fileName}.`, content });
      if (docType.trim()) await studioRel("set_scope", { item: r.item, doc_type: docType.trim() });
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "The draft could not be made."); } finally { setBusy(false); }
  };
  const steps: WizardStep[] = [
    { id: "file", title: "File", needs: busy ? "Reading the file…" : !html ? "Choose a Word or PDF file" : undefined, body: <>
      <p className="text-sm text-foreground-700">Choose the document as a Word (.docx) or PDF file. It is read on your device; it becomes a draft you then tidy up, link policies into, and send for approval.</p>
      <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-background-400 px-3 py-2 text-sm hover:bg-background-50"><i className="ri-upload-2-line" aria-hidden="true" />{fileName ? `Chosen: ${fileName} (choose another)` : "Choose a file"}
        <input type="file" className="sr-only" accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={busy} onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ""; }} data-testid="import-file-input" /></label>
      {notes.map((n) => <p key={n} className="text-xs text-amber-800">{n}</p>)}
      {html ? <div className="studio-html prose prose-sm max-h-64 max-w-none overflow-y-auto rounded-md border border-background-200 bg-white p-3" data-testid="import-preview" dangerouslySetInnerHTML={{ __html: html }} /> : null}</> },
    { id: "details", title: "Details", body: <div className="space-y-2 text-sm" data-testid="import-places">
      <p className="text-foreground-700">{places.length ? `The file has ${places.length} place${places.length === 1 ? "" : "s"} for a detail. Choose where each one comes from; one left as “typed in” is asked for each time the document is made.` : "No places for details were found (they look like [Student Name] or {{student.name}}). You can add variables in the editor."}</p>
      {places.map((p) => <label key={p} className="grid items-center gap-2 sm:grid-cols-[14rem_1fr]"><span className="rounded-full bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-900">{p}</span>
        <select className={FIELD} value={map[p] ?? ""} onChange={(e) => setMap({ ...map, [p]: e.target.value })} aria-label={`Where ${p} comes from`} data-testid="import-place-source"><option value="">Typed in when the document is made</option>
          {[...new Set(catalogue.map((c) => c.grp))].map((g) => <optgroup key={g} label={g}>{catalogue.filter((c) => c.grp === g).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>)}</select></label>)}</div> },
    { id: "name", title: "Name", needs: name.trim().length < 2 ? "Give the document a name" : undefined, body: <>
      <label className="block text-sm font-medium">Name<input className={FIELD} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="import-name" /></label>
      <label className="block text-sm font-medium">Type (optional; it picks the defaults and the requirements)<input className={FIELD} value={docType} maxLength={80} placeholder="e.g. Letter of Offer" onChange={(e) => setDocType(e.target.value)} data-testid="import-doctype" /></label></> },
    { id: "review", title: "Review", body: <div className="space-y-2 text-sm" data-testid="import-review">
      <p>You are about to make <strong>{name || "—"}</strong> as a draft document from <strong>{fileName}</strong>.</p>
      <ul className="list-disc space-y-1 pl-5"><li>{places.filter((p) => map[p]).length} detail{places.filter((p) => map[p]).length === 1 ? "" : "s"} filled from the record, {places.filter((p) => !map[p]).length} typed in.</li>
        <li>The default letterhead is used when there is one.</li><li>Nothing is published: review it, link your approved policies, finish its Compliance tab, then send it for approval.</li></ul></div> },
  ];
  return <Drawer title="Import a file" onClose={onClose} testId="import-file-wizard"><Wizard steps={steps} finishLabel="Make the draft" busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard" /></Drawer>;
}
