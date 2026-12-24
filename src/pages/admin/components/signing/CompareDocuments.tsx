// rule-policy: technical document-compare 2026-12-24 owner (DOCUMENT-COMPARE): side-by-side display of two versions; no configurable value.
// DOCUMENT-COMPARE (owner 2026-12-24: "show me doc which uploaded and version u created with review"): the document as it was
// (uploaded / earlier version) on the left, the one made in the standard form on the right, each as the real preview.
import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { supabase } from "@/pages/admin/lib/supabase";
import { pdfBytes, signingAction, signingAdmin, type SigningTemplate } from "@/lib/signingApi";
import { keepsItsDesign } from "@/pages/admin/components/signing/standardTemplate";
import { previewApplicationForm } from "@/pages/agency/lib/applicationPdf";
import { nextNumber, versionLabel } from "@/pages/admin/components/signing/documentFlows";
import { printedDocument, versionNumber } from "../../../../../supabase/functions/_shared/document-version";
import LetterPreview from "@/components/shared/offer-letter/LetterPreview";
import { isStudentLetterCategory, loadLetterRegistry, sampleValues } from "@/lib/offerLetters";
import type { LetterVariable } from "../../../../../supabase/functions/_shared/letter-variables";
import { isTemplateType, sanitizeTemplateHtml } from "../../../../../supabase/functions/_shared/hr-template";

type Parts = { body_html: string; header_html: string; footer_html: string; title?: string | null };
type Letter = { title?: string | null; header_html?: string | null; body_html?: string | null; footer_html?: string | null };
type Side = { label: string; note: string; pdf?: Uint8Array; html?: string; letter?: Letter; error?: string };
interface VersionRow { version: number; version_major?: number | null; version_minor?: number | null }

const label = (v: VersionRow) => versionLabel(v as never);
const htmlOf = (p: { header_html?: string | null; body_html?: string | null; footer_html?: string | null }) =>
  sanitizeTemplateHtml([p.header_html, p.body_html, p.footer_html].filter((x) => x?.trim()).join("<hr/>"));

export default function CompareDocuments({ template, rebuilt, onClose, onConfirm }: { template: SigningTemplate; rebuilt?: Parts; onClose: () => void; onConfirm?: () => void }) {
  const [sure, setSure] = useState(false);
  const [sides, setSides] = useState<[Side, Side] | null>(null);
  const [error, setError] = useState("");
  // Student letters are made by the letter renderer (picture variables such as the logo), so they are shown with it, filled with sample values.
  const letterKind = isStudentLetterCategory(template.category);
  const [registry, setRegistry] = useState<LetterVariable[] | null>(null);
  useEffect(() => { if (letterKind) void loadLetterRegistry().then(setRegistry, (e: Error) => setError(e.message)); }, [letterKind]);
  useEffect(() => {
    let live = true;
    const hr = isTemplateType(template.category);
    // PRINTED-VERSION: each side prints its own version number; a rebuilt one the number it is saved with
    const next = nextNumber(template, true);
    const asLetter = (p: Letter): Letter => ({ title: p.title ?? template.title, header_html: p.header_html, body_html: p.body_html, footer_html: p.footer_html });
    const pdfOf = async (request: Record<string, unknown>) => pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", ...request })).pdfBase64);
    const side = async (base: Side, make: () => Promise<Partial<Side>>): Promise<Side> => {
      try { return { ...base, ...(await make()) }; } catch (e) { return { ...base, error: e instanceof Error ? e.message : "This preview could not be made." }; }
    };
    // ENROLMENT-FORM-LOOK: the enrolment form is shown as it really prints, filled with a made-up application.
    const form = keepsItsDesign(template);
    const formPdf = (p: Parts) => previewApplicationForm({ title: p.title ?? template.title, header_html: p.header_html, body_html: p.body_html, footer_html: p.footer_html }, null);
    void (async () => {
      try {
        let pair: [Side, Side];
        if (rebuilt) {
          pair = await Promise.all([
            side({ label: `Your document now (${versionLabel(template)})`, note: "As it is saved and used today." },
              async () => (hr ? { html: htmlOf(template) } : letterKind ? { letter: asLetter(printedDocument(template)) } : { pdf: form ? await formPdf(printedDocument(template) as Parts) : await pdfOf({ id: template.id }) })),
            side({ label: "Standard form (made from it, not saved yet)", note: "Its own wording and variables, with the standard letterhead, title and footer." },
              async () => (hr ? { html: htmlOf(rebuilt) } : letterKind ? { letter: asLetter(printedDocument({ ...template, ...rebuilt }, next)) } : { pdf: form ? await formPdf(printedDocument(rebuilt, next)) : await pdfOf({ template: printedDocument({ ...template, ...rebuilt }, next) }) })),
          ]) as [Side, Side];
        } else {
          const versions = (await signingAdmin<VersionRow[]>("template_versions", template.id)).slice().sort((a, b) => b.version - a.version);
          const now = versions.find((v) => v.version === template.version) ?? versions[0];
          const before = versions.find((v) => v.version < (now?.version ?? template.version));
          if (!before) { if (live) setError("This document has only one version, so there is nothing to compare yet."); return; }
          const snapshot = async (v: number) => {
            const { data, error: e } = await supabase.rpc("signing_template_version", { p_id: template.id, p_version: v });
            if (e) throw new Error(e.message);
            return printedDocument(data as Parts, versionNumber(versions.find((x) => x.version === v) ?? template));
          };
          pair = await Promise.all([
            side({ label: `Before: ${label(before)}`, note: "The earlier version (as uploaded or last saved)." },
              async () => (hr ? { html: htmlOf(await snapshot(before.version)) } : letterKind ? { letter: asLetter(await snapshot(before.version)) } : { pdf: form ? await formPdf(await snapshot(before.version)) : await pdfOf({ id: template.id, version: before.version }) })),
            side({ label: `Now: ${label(now ?? (template as VersionRow))}`, note: "The version in use now." },
              async () => (hr ? { html: htmlOf(template) } : letterKind ? { letter: asLetter(printedDocument(template)) } : { pdf: form ? await formPdf(printedDocument(template) as Parts) : await pdfOf({ id: template.id }) })),
          ]) as [Side, Side];
        }
        if (live) setSides(pair);
      } catch (e) { if (live) setError(e instanceof Error ? e.message : "The two versions could not be shown."); }
    })();
    return () => { live = false; };
  }, [template, rebuilt, letterKind]);

  return (
    <Modal open title={onConfirm ? `Rebuild: ${template.name}` : `Compare: ${template.name}`} width="max-w-7xl" onClose={onClose}
      footer={onConfirm ? <div className="flex w-full flex-wrap items-center justify-end gap-3">
        <label className="mr-auto flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={sure} disabled={!sides || sides.some((s) => s.error)} onChange={(e) => setSure(e.target.checked)} data-testid="rebuild-sure" />
          I have compared both. The document on the right loses the design on the left, and I want to use it.</label>
        <Button variant="outline" onClick={onClose}>Keep it as it is</Button>
        <Button disabled={!sure} onClick={onConfirm} data-testid="rebuild-confirm">Rebuild and open the editor</Button>
      </div> : undefined}>
      <div data-testid="document-compare">
        {onConfirm ? <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">This document has its own design: colours, title band and boxes. Rebuilding keeps its wording only. Nothing changes until you save in the editor.</p> : null}
        {error ? <p className="rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm text-foreground-700">{error}</p>
          : !sides ? <p className="text-sm text-foreground-600">Making both previews…</p>
          : <div className="grid gap-4 lg:grid-cols-2">
            {sides.map((s, i) => (
              <section key={i} className="min-w-0 rounded-lg border border-background-300" data-testid={i === 0 ? "document-compare-before" : "document-compare-after"}>
                <header className={`rounded-t-lg border-b border-background-300 px-3 py-2 ${i === 0 ? "bg-background-50" : "bg-primary-50"}`}>
                  <p className="text-sm font-semibold text-foreground-950">{s.label}</p>
                  <p className="text-xs text-foreground-600">{s.note}</p>
                </header>
                <div className="max-h-[70vh] overflow-auto p-2">
                  {s.error ? <p className="p-2 text-sm text-red-800">{s.error}</p>
                    : s.letter ? (registry ? <LetterPreview testId={`letter-compare-${i}`} input={{ template: { title: s.letter.title ?? "", headerHtml: s.letter.header_html ?? "", bodyHtml: s.letter.body_html ?? "", footerHtml: s.letter.footer_html ?? "" }, registry, values: sampleValues(registry), sample: true }} /> : <p className="p-2 text-sm text-foreground-600">Loading…</p>)
                    : s.pdf ? <PdfPages source={s.pdf} />
                    : <div className="rte-content prose max-w-none bg-white p-4 text-sm" dangerouslySetInnerHTML={{ __html: s.html ?? "" }} />}
                </div>
              </section>
            ))}
          </div>}
      </div>
    </Modal>
  );
}
