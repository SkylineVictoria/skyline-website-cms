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
import { rebuildDocument } from "@/pages/admin/components/signing/standardTemplate";
import { sanitizeRichHtml } from "../../../../../supabase/functions/_shared/rich-html";

export default function StandardFormPreview({ template, uploaded, onClose, onMakeEditable }: {
  template: SigningTemplate;
  /** The uploaded PDF as the flow prints it (the second tab). */
  uploaded: () => Promise<Uint8Array>;
  onClose: () => void;
  onMakeEditable: () => void;
}) {
  const [tab, setTab] = useState<"standard" | "pdf">("standard");
  const [html, setHtml] = useState<string | null>(null);
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { url } = await signingAction<{ url: string }>({ action: "template_url", id: template.id });
        const response = await fetch(url);
        if (!response.ok) throw new Error("The PDF could not be opened. Please try again.");
        const read = await pdfToDocumentHtml(new Uint8Array(await response.arrayBuffer()), template.fields as never);
        const first = read.html.match(/^<h2>(.*?)<\/h2>\n?/);
        const title = first ? new DOMParser().parseFromString(first[1], "text/html").body.textContent?.trim() || template.title || template.name : template.title || template.name;
        const body = first ? read.html.slice(first[0].length) : read.html;
        if (!body.trim()) throw new Error("No words could be read from this PDF (it may be a scan). The uploaded PDF is shown instead.");
        const rebuilt = await rebuildDocument({ ...template, kind: "text", title, body_html: body, body: null, header_html: "", footer_html: "" });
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
  }, [template]);

  useEffect(() => {
    if (tab !== "pdf" || pdf) return;
    let live = true;
    uploaded().then((b) => { if (live) setPdf(b); }, (e) => { if (live) setError(e instanceof Error ? e.message : "The PDF could not be opened."); });
    return () => { live = false; };
  }, [tab, pdf, uploaded]);

  const tabButton = (key: "standard" | "pdf", label: string) => <button type="button" onClick={() => setTab(key)} data-testid={`preview-tab-${key}`}
    className={`rounded-full px-3 py-1.5 text-sm ${tab === key ? "bg-primary-600 text-white" : "bg-background-100 text-foreground-700"}`}>{label}</button>;

  return <Modal open title={`Preview: ${template.name}`} width="max-w-4xl" onClose={onClose}
    footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button onClick={onMakeEditable} data-testid="preview-make-editable">Make it editable</Button></>}>
    <div className="space-y-3" data-testid="standard-preview">
      <div className="flex flex-wrap gap-2">{tabButton("standard", "Standard form")}{tabButton("pdf", "Uploaded PDF")}</div>
      {error && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p>}
      {tab === "standard" ? <>
        <p className="text-sm text-foreground-600">Made from the uploaded PDF: its words and boxes on the standard letterhead. <span className="rounded border border-blue-300 bg-blue-100 px-1 text-blue-900">Blue</span> is filled from the record, <span className="rounded border border-amber-300 bg-amber-100 px-1 text-amber-900">yellow</span> is filled in by the signer. The uploaded PDF stays in use until you save this version.</p>
        {html === null ? <p className="text-sm text-foreground-600">Reading the PDF…</p>
          : <div className="overflow-x-hidden rounded-md border border-background-300 bg-white p-3 shadow-sm sm:p-8"><div className="rte-content doc-content text-sm [&_.var-chip]:whitespace-normal [&_table]:w-full [&_table]:table-fixed [&_td]:break-words" data-testid="standard-preview-body" dangerouslySetInnerHTML={{ __html: html }} /></div>}
      </> : pdf ? <PdfPages source={pdf} /> : <p className="text-sm text-foreground-600">Opening the PDF…</p>}
    </div>
  </Modal>;
}
