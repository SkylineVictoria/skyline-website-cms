// rule-policy: technical pdf-to-standard 2026-12-24 owner (PDF-PREVIEW-STANDARD): the Preview of an uploaded PDF shows the standard form made from it; display only, no configurable value.
// PDF-PREVIEW-STANDARD (owner 2026-12-24: "Preview is showing slit doc only show version which u created ... old version should be
// uploaded doc"; "variables are not showing properly"): the Preview drawer of an uploaded PDF opens on the standard-form version made
// from it in the browser (its words, tables and boxes, on the standard letterhead), with every variable as a coloured label: blue = filled
// from the record, yellow = the signer fills it in. The uploaded PDF is the second tab. Nothing is saved; the PDF stays in use.
import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { signingAction, type SigningTemplate } from "@/lib/signingApi";
import { pdfToDocumentHtml, withChips } from "@/lib/pdfToStandard";
import { standardFormPdf, type StandardPdf } from "@/lib/standardToPdf";
import { rebuildDocument } from "@/pages/admin/components/signing/standardTemplate";
import { sanitizeRichHtml } from "../../../../../supabase/functions/_shared/rich-html";
import { textToHtml } from "../../../../../supabase/functions/_shared/hr-template";
import { printedDocument } from "../../../../../supabase/functions/_shared/document-version";
import { nextNumber } from "./documentFlows";

// ONE-PREVIEW (owner 2026-12-24: "make all forms follow same thing ... enrollment form is using something else"): every document opens
// in this drawer. A written document shows its own wording with the same coloured labels; its second tab is the document filled with
// sample details as it prints. An uploaded PDF shows the standard form made from it and the uploaded PDF.
export default function StandardFormPreview({ template, uploaded, onClose, onMakeEditable, onSaved, onEdit, onTryReal }: {
  template: SigningTemplate;
  /** The uploaded PDF as the flow prints it (the second tab). */
  uploaded: () => Promise<Uint8Array>;
  onClose: () => void;
  onMakeEditable: () => void;
  /** STANDARD-PDF-VERSION: the standard form was saved as a new PDF version. */
  onSaved?: (message: string, adjust?: boolean) => void;
  /** ONE-PREVIEW: a written document opens in the editor. */
  onEdit?: () => void;
  /** ONE-PREVIEW: letters and application forms show their sample details (or a real record) with the letter renderer. */
  onTryReal?: () => void;
}) {
  const written = template.kind !== "pdf";
  const [tab, setTab] = useState<"standard" | "pdf">("standard");
  const [html, setHtml] = useState<string | null>(null);
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [error, setError] = useState("");
  const [source, setSource] = useState<Uint8Array | null>(null);
  // STANDARD-PDF-VERSION: the standard form printed as a PDF, checked here before it is saved as the next version
  const [made, setMade] = useState<StandardPdf | null>(null);
  const [busy, setBusy] = useState<"" | "make" | "save">("");

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        if (written) {
          const own = template.body_html?.trim() ? template.body_html : textToHtml(template.body ?? "");
          const page = [template.header_html, own, template.footer_html].filter((x) => x?.trim()).join("<hr/>");
          if (live) setHtml(withChips(sanitizeRichHtml(page), {}, { brackets: template.bracket_variables === true }));
          return;
        }
        const { url } = await signingAction<{ url: string }>({ action: "template_url", id: template.id });
        const response = await fetch(url);
        if (!response.ok) throw new Error("The PDF could not be opened. Please try again.");
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (live) setSource(bytes);
        const read = await pdfToDocumentHtml(bytes, template.fields as never);
        const first = read.html.match(/^<h2>(.*?)<\/h2>\n?/);
        const title = first ? new DOMParser().parseFromString(first[1], "text/html").body.textContent?.trim() || template.title || template.name : template.title || template.name;
        const body = first ? read.html.slice(first[0].length) : read.html;
        if (!body.trim()) throw new Error("No words could be read from this PDF (it may be a scan). The uploaded PDF is shown instead.");
        const rebuilt = printedDocument(await rebuildDocument({ ...template, kind: "text", title, body_html: body, body: null, header_html: "", footer_html: "" }), nextNumber(template, true));
        const labels: Record<string, string> = {};
        for (const f of template.fields) {
          const m = /^\{\{\s*([a-z][a-z0-9_.]*)\s*\}\}$/i.exec(String(f.value ?? "").trim());
          if (f.label) { if (m) labels[m[1]] = f.label; if (f.key) labels[f.key] = f.label; }
        }
        const page = [rebuilt.header_html, rebuilt.body_html, rebuilt.footer_html].filter((x) => x?.trim()).join("<hr/>");
        if (live) setHtml(withChips(sanitizeRichHtml(page), labels));
      } catch (e) {
        if (!live) return;
        setError(e instanceof Error ? e.message : "The standard form could not be made from this PDF.");
        setTab("pdf");
      }
    })();
    return () => { live = false; };
  }, [template, written]);

  useEffect(() => {
    if (tab !== "pdf" || pdf) return;
    let live = true;
    uploaded().then((b) => { if (live) setPdf(b); }, (e) => { if (live) setError(e instanceof Error ? e.message : "The PDF could not be opened."); });
    return () => { live = false; };
  }, [tab, pdf, uploaded]);

  const makePdf = async () => {
    if (!source) return;
    setBusy("make"); setError("");
    try { setMade(await standardFormPdf(template, source)); }
    catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be made."); }
    finally { setBusy(""); }
  };
  const save = async (adjust = false) => {
    if (!made) return;
    setBusy("save"); setError("");
    try {
      const file = new File([made.bytes.slice()], `${template.name.replace(/[^\w .-]+/g, " ").trim() || "document"} (standard form).pdf`, { type: "application/pdf" });
      await signingAction({ action: "template_upload", id: template.id, template: {
        name: template.name, title: template.title, subject: template.subject ?? null, kind: "pdf", body_html: null, body: null,
        audience: template.audience, category: template.category, signing_mode: template.signing_mode, expiry_days: template.expiry_days,
        reminder_days: template.reminder_days, roles: template.roles, fields: made.fields, expected_version: template.version,
      } }, file);
      onSaved?.(`“${template.name}” now uses the standard form. The uploaded PDF stays on file under Versions.`, adjust);
    } catch (e) { setError(e instanceof Error ? e.message : "The new version could not be saved."); }
    finally { setBusy(""); }
  };

  const tabButton = (key: "standard" | "pdf", label: string) => <button type="button" onClick={() => setTab(key)} data-testid={`preview-tab-${key}`}
    className={`rounded-full px-3 py-1.5 text-sm ${tab === key ? "bg-primary-600 text-white" : "bg-background-100 text-foreground-700"}`}>{label}</button>;

  return <Modal open title={`Preview: ${template.name}`} width="max-w-4xl" onClose={onClose}
    footer={made
      ? <><Button variant="outline" onClick={() => setMade(null)} disabled={busy === "save"}>Back</Button><Button variant="outline" onClick={() => void save(true)} disabled={busy === "save"} data-testid="save-pdf-adjust">Save, then change boxes and signers</Button><Button onClick={() => void save()} disabled={busy === "save"} data-testid="save-pdf-version">{busy === "save" ? "Saving…" : "Save as the new version"}</Button></>
      : written ? <><Button variant="outline" onClick={onClose}>Close</Button>{onEdit ? <Button onClick={onEdit} data-testid="preview-edit">Edit</Button> : null}</>
      : <><Button variant="outline" onClick={onMakeEditable} data-testid="preview-make-editable">Make it editable</Button>
        {onSaved ? <Button onClick={() => void makePdf()} disabled={!html || !source || busy === "make"} data-testid="make-pdf-version">{busy === "make" ? "Making the PDF…" : "Save as a PDF version"}</Button> : null}</>}>
    {made ? <div className="space-y-3" data-testid="made-pdf">
      {error && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p>}
      <p className="text-sm text-foreground-600">This PDF becomes the next version of “{template.name}”. All {made.fields.length} boxes keep what they are linked to and are moved to where they print now, so the flows that use this document keep working. The uploaded PDF stays on file under Versions. To change the wording, go Back and use Make it editable; to add initials, move a box or change who signs, use Save, then change boxes and signers.</p>
      <PdfPages source={made.bytes} />
    </div> : <div className="space-y-3" data-testid="standard-preview">
      <div className="flex flex-wrap gap-2">{tabButton("standard", written ? "Document" : "Standard form")}{onTryReal
        // letters and application forms fill their details with the letter renderer (sample or a real record), in its own drawer
        ? <button type="button" onClick={onTryReal} data-testid="preview-tab-pdf" className="rounded-full bg-background-100 px-3 py-1.5 text-sm text-foreground-700">With sample details</button>
        : tabButton("pdf", written ? "With sample details" : "Uploaded PDF")}</div>
      {error && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p>}
      {tab === "standard" ? <>
        <p className="text-sm text-foreground-600">{written ? "The wording of this document. " : "Made from the uploaded PDF: its words and boxes on the standard letterhead. "}<span className="rounded border border-blue-300 bg-blue-100 px-1 text-blue-900">Blue</span> is filled from the record, <span className="rounded border border-amber-300 bg-amber-100 px-1 text-amber-900">yellow</span> is filled in by the signer, <span className="rounded border border-violet-300 bg-violet-100 px-1 text-violet-900">purple</span> is filled in or decided automatically.{written ? "" : " The uploaded PDF stays in use until you save this version."}</p>
        {html === null ? <p className="text-sm text-foreground-600">Reading the PDF…</p>
          : <div className="overflow-x-hidden rounded-md border border-background-300 bg-white p-3 shadow-sm sm:p-8"><div className="rte-content doc-content text-sm [&_.var-chip]:whitespace-normal [&_table]:w-full [&_table]:table-fixed [&_td]:break-words" data-testid="standard-preview-body" dangerouslySetInnerHTML={{ __html: html }} /></div>}
      </> : pdf ? <PdfPages source={pdf} /> : <p className="text-sm text-foreground-600">Opening the PDF…</p>}
    </div>}
  </Modal>;
}
