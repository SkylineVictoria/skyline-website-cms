import { useEffect, useState } from "react";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { isStudentLetterCategory, rehostImagesIn } from "@/lib/offerLetters";
import { addAtEnd, compareVariables, fieldsPastLastPage, writeInstead } from "@/lib/replaceGaps";
import { pdfBytes, signingAction, signingAdmin, type SigningTemplate } from "@/lib/signingApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { richPlainText, sanitizeRichHtml } from "../../../../../supabase/functions/_shared/rich-html";
import { isTemplateType, sanitizeTemplateHtml, templateText, textToHtml } from "../../../../../supabase/functions/_shared/hr-template";

// REPLACE-WIZARD (owner 2026-12-24: "build the wizard"; "Only Allow AI to generate new Design or upload pdf and show if any variable is
// mismatch"; "when document has any flow depend on it can be broke show, give drop down allow manual upload or not"): a new version of a
// document in eight steps: 1 the document and the flows that depend on it (with the manual-upload choice), 2 how (AI design or PDF upload),
// 3 make it, 4 the details it fills compared with the version in use, 5 fixing mismatches, 6 preview, 7 check, 8 publish. The new
// version keeps the signers, boxes, payment and settings; earlier versions stay on file. No approval step (owner: "no approval needed").
// rules-register: REPLACE-WIZARD (fixedRules.ts)
// rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): a new version fills the same details as the one in use; no configurable value.

const STEPS = ["Document", "How", "New version", "Details found", "Fix mismatches", "Preview", "Check", "Publish"] as const;
const STYLES = [
  { id: "formal", label: "Formal", hint: "Numbered headings, bordered tables, generous spacing" },
  { id: "modern", label: "Modern", hint: "Short headings, one accent colour, clean tables" },
  { id: "compact", label: "Compact", hint: "Tighter, bulleted, fewer pages" },
] as const;
type Draft = { kind: "text"; html: string; style: string } | { kind: "pdf"; file: File; pages: number };
interface WhereUsed { connections: { kind: string; label: string }[]; made: { requests: number; staffOffers: number; studentOffers: number; applicationForms: number } }

/** The flows that make documents from this one: what a broken version would stop or spoil. */
// rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): display of the flows a document feeds; no configurable value.
function documentFlows(t: Pick<SigningTemplate, "category" | "status" | "system_key">, used: WhereUsed | null): string[] {
  const flows = (used?.connections ?? []).map((c) => c.label);
  // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
  if (t.status === "active" && isStudentLetterCategory(t.category)) flows.push("Student offer letters are made from it");
  // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
  if (t.status === "active" && isTemplateType(t.category)) flows.push("Staff letters and emails are made from it");
  if (t.system_key) flows.push("Agent onboarding sends it to every new agent");
  const made = used ? used.made.requests + used.made.staffOffers + used.made.studentOffers + used.made.applicationForms : 0;
  if (made) flows.push(`${made} document${made === 1 ? " was" : "s were"} made from it (they keep their own version)`);
  return [...new Set(flows)];
}

export default function ReplaceWizard({ template, inUse, onClose, onPublished }: {
  template: SigningTemplate; inUse: boolean; onClose: () => void;
  /** Published: the message, and for a PDF whether staff want to adjust its boxes next. */
  onPublished: (message: string, adjustBoxes?: boolean) => void;
}) {
  const [step, setStep] = useState(0);
  const [used, setUsed] = useState<WhereUsed | null>(null);
  const [manual, setManual] = useState<"" | "yes" | "no">("");
  const [how, setHow] = useState<"ai" | "pdf" | null>(null);
  const [style, setStyle] = useState<string>("formal");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [accept, setAccept] = useState(false);
  const [preview, setPreview] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const hrms = isTemplateType(template.category);
  const sections = template.kind === "text" && !hrms;
  const loo = isStudentLetterCategory(template.category);
  const written = template.kind !== "pdf";
  const signers = template.roles.map((r) => r.label || r.key);
  const run = async (work: () => Promise<void>) => { if (busy) return; setBusy(true); setError(""); try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } };

  useEffect(() => {
    let live = true;
    void supabase.rpc("signing_template_where_used", { p_id: template.id }).then(({ data }) => { if (live) setUsed((data as WhereUsed | null) ?? { connections: [], made: { requests: 0, staffOffers: 0, studentOffers: 0, applicationForms: 0 } }); });
    return () => { live = false; };
  }, [template.id]);
  const flows = documentFlows(template, used);
  // Manual upload: off by default while a flow depends on the document (a hand-made file may not fill what the flow needs).
  // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
  const manualAllowed = manual ? manual === "yes" : used !== null && flows.length === 0;

  const currentHtml = template.body_html?.trim() ? template.body_html : textToHtml(template.body ?? "");
  const after = draft?.kind === "text" ? { title: template.title, subject: template.subject, header_html: template.header_html, footer_html: template.footer_html, body_html: draft.html, fields: template.fields } : null;
  // A PDF fills no written variables: uploading one over a written document loses every one of them.
  const gaps = after ? compareVariables(template, after) : draft?.kind === "pdf" && written ? compareVariables(template, { fields: template.fields }) : null;
  const lostBoxes = draft?.kind === "pdf" ? fieldsPastLastPage(template.fields, draft.pages) : [];
  const mismatch = Boolean(gaps?.missing.length || gaps?.added.length) || lostBoxes.length > 0;
  // An AI design must be fixed; a manual PDF over a written document can only be accepted (the flows stop filling those details).
  const blocked = lostBoxes.length > 0 || (draft?.kind === "text" ? Boolean(gaps?.missing.length) : Boolean(gaps?.missing.length) && !accept);

  const html = () => { const h = draft?.kind === "text" ? draft.html : ""; return sections ? sanitizeRichHtml(h) : sanitizeTemplateHtml(h); };
  const payload = (body: string | null) => ({
    name: template.name, title: template.title, subject: template.subject ?? null, kind: body === null ? "pdf" : template.kind,
    body_html: body, body: body === null ? null : sections ? richPlainText(body).slice(0, 200000) || null : templateText(body),
    ...(sections && body !== null ? { header_html: sanitizeRichHtml(template.header_html ?? ""), footer_html: sanitizeRichHtml(template.footer_html ?? ""), bracket_variables: template.bracket_variables ?? false } : {}),
    audience: template.audience, category: template.category, signing_mode: template.signing_mode, expiry_days: template.expiry_days,
    reminder_days: template.reminder_days, roles: template.roles, fields: template.fields,
    // payment left out on purpose: the saved payment settings stay as they are.
  });

  const design = () => run(async () => {
    const made = await signingAction<{ html: string }>({ action: "template_design", id: template.id, html: currentHtml, style });
    setDraft({ kind: "text", html: made.html, style }); setPick({}); setPreview(null); setStep(3);
  });
  const readPdf = (file: File) => run(async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("This file is not a PDF.");
    const { PDFDocument } = await import("pdf-lib");
    const pages = (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
    setDraft({ kind: "pdf", file, pages }); setAccept(false); setPreview(bytes); setStep(3);
  });
  /** Step 5: a missing detail is written where the design names it differently, or added at the end. */
  const fixGaps = () => {
    if (draft?.kind !== "text" || !gaps) return;
    let h = draft.html;
    const atEnd: string[] = [];
    for (const v of gaps.missing) { const instead = pick[v]; if (instead) h = writeInstead(h, instead, v); else atEnd.push(v); }
    setDraft({ ...draft, html: addAtEnd(h, atEnd) }); setPick({}); setPreview(null);
  };
  const loadPreview = () => run(async () => {
    if (draft?.kind !== "text" || template.kind === "email") return;
    setPreview(pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", template: { ...payload(html()), fields: [] } })).pdfBase64));
  });
  useEffect(() => { if (step === 5 && draft?.kind === "text" && !preview) void loadPreview(); // eslint-disable-next-line react-hooks/exhaustive-deps -- when the preview step opens
  }, [step]);
  const publish = () => run(async () => {
    if (!draft || blocked) return;
    if (draft.kind === "pdf") await signingAction({ action: "template_upload", id: template.id, template: payload(null) }, draft.file);
    else {
      let body = html();
      if (loo && /<img\b[^>]*\ssrc="data:/.test(body)) { const r = await rehostImagesIn(body); if (r.failed) throw new Error(`${r.failed} picture(s) could not be copied to the picture store. Generate the design again.`); body = r.html; }
      await signingAdmin("template_save", template.id, payload(body));
    }
    setDone(`“${template.name}” is now version ${template.version + 1}. Version ${template.version} stays on file.`);
  });

  const canNext = [used !== null, Boolean(how), Boolean(draft), true, !blocked, true, !blocked][step] ?? false;
  const tokenList = (list: string[], tone: "success" | "warn" | "secondary") => <span className="flex flex-wrap gap-1">{list.map((v) => <Badge key={v} tone={tone}>{v}</Badge>)}</span>;
  const footer = done ? <div className="flex justify-end gap-2">
      {draft?.kind === "pdf" ? <Button variant="outline" onClick={() => onPublished(done, true)} data-testid="replace-adjust">Adjust boxes</Button> : null}
      <Button onClick={() => onPublished(done)} data-testid="replace-done">Done</Button></div>
    : <div className="flex justify-between gap-2">
      <Button variant="outline" disabled={busy || step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button>
      {step === 7 ? <Button disabled={busy || blocked} onClick={() => void publish()} data-testid="replace-publish">{busy ? "Publishing…" : `Publish version ${template.version + 1}`}</Button>
        : step === 2 ? null
        : <Button disabled={busy || !canNext} onClick={() => setStep((s) => s + 1)} data-testid="replace-next">Next</Button>}
    </div>;
  const choice = (id: "ai" | "pdf", title: string, text: string, off: string) => <button type="button" disabled={Boolean(off)} onClick={() => setHow(id)} data-testid={`replace-how-${id}`}
    // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
    className={`rounded-lg border p-4 text-left disabled:cursor-not-allowed disabled:opacity-50 ${how === id ? "border-primary-500 bg-primary-50" : "border-background-300 hover:border-primary-500"}`}>
    <p className="font-semibold">{title}</p><p className="mt-1 text-sm text-foreground-600">{off || text}</p></button>;

  return <Modal open title={`New version: ${template.name}`} width="max-w-3xl" onClose={onClose} footer={footer} busy={busy}>
    <ol className="mb-4 flex flex-wrap gap-1 text-xs" data-testid="replace-steps">
      {STEPS.map((s, i) => <li key={s} className={`rounded-full px-2.5 py-1 ${i === step ? "bg-primary-600 text-white" : i < step ? "bg-success-100 text-success-800" : "bg-background-100 text-foreground-500"}`}>{i + 1}. {s}</li>)}
    </ol>
    {error ? <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error}</p> : null}

    {done ? <div className="space-y-2 text-sm" data-testid="replace-published"><p className="font-semibold text-success-800">{done}</p>
      <p className="text-foreground-600">Documents made from now on use the new version. Documents already sent or signed keep the version they were made with.</p>
      {draft?.kind === "pdf" ? <p className="text-foreground-600">The signature and detail boxes stayed where they were. Use Adjust boxes if the new pages moved anything.</p> : null}</div>

    : step === 0 ? <div className="space-y-3 text-sm" data-testid="replace-step-document">
      <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1.5">
        {/* // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value. */}
        <dt className="text-foreground-500">Status</dt><dd>{inUse ? <Badge tone="success">In use</Badge> : <Badge tone="muted">Not in use</Badge>} v{template.version}</dd>
        <dt className="text-foreground-500">Kind</dt><dd>{template.kind === "pdf" ? `PDF, ${template.source_pages ?? "?"} pages, ${template.fields.length} box${template.fields.length === 1 ? "" : "es"}` : template.kind === "email" ? "Email" : "Written document"}</dd>
        <dt className="text-foreground-500">Signers</dt><dd>{signers.length ? signers.join(", ") : "No one signs it"}</dd>
        {written ? <><dt className="text-foreground-500">Fills in</dt><dd>{compareVariables(template, template).kept.length ? tokenList(compareVariables(template, template).kept, "secondary") : "No details"}</dd></> : null}
      </dl>
      <div className={`rounded-md border px-3 py-2 ${flows.length ? "border-amber-300 bg-amber-50" : "border-background-300"}`} data-testid="replace-flows">
        <p className="font-medium">{used === null ? "Checking what depends on it…" : flows.length ? "Flows that depend on this document (a wrong version can break them)" : "Nothing depends on this document yet."}</p>
        {flows.length ? <ul className="ml-4 mt-1 list-disc text-foreground-700">{flows.map((f) => <li key={f}>{f}</li>)}</ul> : null}
      </div>
      <label className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Allow manual upload (PDF)</span>
        {/* // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value. */}
        <select className="rounded-md border border-background-300 px-2 py-1" value={manualAllowed ? "yes" : "no"} disabled={used === null} onChange={(e) => { setManual(e.target.value as "yes" | "no"); if (e.target.value === "no" && how === "pdf") setHow(null); }} data-testid="replace-manual">
          <option value="no">No{flows.length ? " (recommended: keeps the flows working)" : ""}</option>
          <option value="yes">Yes</option>
        </select>
      </label>
      {/* // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value. */}
      {manualAllowed && flows.length && written ? <p className="text-amber-800">A PDF fills none of this document's details: the flows above would print it without them.</p> : null}
    </div>

    : step === 1 ? <div className="grid gap-3 sm:grid-cols-2" data-testid="replace-step-how">
      {choice("ai", "AI new design", "The AI redesigns the layout and wording and keeps every detail it fills. You check it before it is used.", written ? "" : "A PDF document has no wording for the AI to design. Upload a new PDF.")}
      {/* // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value. */}
      {choice("pdf", "Upload a PDF", "Upload a finished PDF; its pages are checked against the boxes of the version in use.", manualAllowed ? "" : "Manual upload is set to No for this document (step 1).")}
    </div>

    : step === 2 ? <div className="space-y-3 text-sm" data-testid="replace-step-make">
      {how === "ai" ? <>
        <p className="font-medium">Choose a style</p>
        <div className="grid gap-2 sm:grid-cols-3">{STYLES.map((s) => <button key={s.id} type="button" onClick={() => setStyle(s.id)} data-testid={`replace-style-${s.id}`}
          className={`rounded-lg border p-3 text-left ${style === s.id ? "border-primary-500 bg-primary-50" : "border-background-300 hover:border-primary-500"}`}><p className="font-semibold">{s.label}</p><p className="text-xs text-foreground-600">{s.hint}</p></button>)}</div>
        {/* // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value. */}
        <Button disabled={busy} onClick={() => void design()} data-testid="replace-generate">{busy ? "Designing… (up to a minute)" : "Generate the design"}</Button>
      </> : <label className="block rounded-lg border border-dashed border-background-400 p-4">
        <span className="font-semibold">Upload the new PDF</span>
        {template.fields.length ? <span className="mt-1 block text-foreground-600">It needs at least {Math.max(...template.fields.map((f) => f.page))} pages: the boxes of the version in use are on them.</span> : null}
        <input type="file" accept="application/pdf,.pdf" className="mt-2 block" disabled={busy} data-testid="replace-pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readPdf(f); e.target.value = ""; }} /></label>}
    </div>

    : step === 3 ? <div className="space-y-3 text-sm" data-testid="replace-step-found">
      {draft?.kind === "pdf" ? <p>The new PDF has <strong>{draft.pages}</strong> page{draft.pages === 1 ? "" : "s"}{template.kind === "pdf" ? ` (the one in use has ${template.source_pages ?? "?"})` : ""}. {lostBoxes.length ? <span className="text-red-800">{lostBoxes.length} box{lostBoxes.length === 1 ? " is" : "es are"} on a page it does not have.</span> : template.fields.length ? <span className="text-success-800">Every box has its page.</span> : null}</p> : null}
      {gaps ? <>
        <p className={mismatch ? "font-semibold text-red-800" : "font-semibold text-success-800"} data-testid="replace-mismatch">{mismatch ? "Variables do not match the version in use." : "Every variable matches the version in use."}</p>
        <div><p className="mb-1 font-medium">Matching ({gaps.kept.length})</p>{gaps.kept.length ? tokenList(gaps.kept, "success") : <span className="text-foreground-500">None</span>}</div>
        <div><p className="mb-1 font-medium">Missing from the new version ({gaps.missing.length})</p>{gaps.missing.length ? tokenList(gaps.missing, "warn") : <span className="text-foreground-500">None</span>}</div>
        <div><p className="mb-1 font-medium">Not in the version in use ({gaps.added.length})</p>{gaps.added.length ? tokenList(gaps.added, "secondary") : <span className="text-foreground-500">None</span>}</div>
      </> : null}
    </div>

    : step === 4 ? <div className="space-y-3 text-sm" data-testid="replace-step-fix">
      {lostBoxes.length ? <p className="text-red-800">Go back and upload a PDF with at least {Math.max(...template.fields.map((f) => f.page))} pages.</p> : null}
      {draft?.kind === "text" && gaps && (gaps.missing.length || gaps.added.length) ? <>
        {gaps.missing.length ? <p>For each missing detail, choose where it goes. Details added at the end can be moved in the editor later.</p> : null}
        {gaps.missing.map((v) => <div key={v} className="flex flex-wrap items-center gap-2 rounded-md border border-background-300 px-3 py-2">
          <Badge tone="warn">{v}</Badge>
          <select className="rounded-md border border-background-300 px-2 py-1" value={pick[v] ?? ""} onChange={(e) => setPick((p) => ({ ...p, [v]: e.target.value }))} data-testid="replace-gap-choice">
            <option value="">Add it at the end</option>
            {gaps.added.map((a) => <option key={a} value={a}>Use it instead of {a}</option>)}
          </select></div>)}
        {gaps.added.length && !gaps.missing.length ? <p className="text-foreground-600">{gaps.added.join(", ")} {gaps.added.length === 1 ? "is" : "are"} not filled by the version in use: printed documents show {gaps.added.length === 1 ? "it" : "them"} as written. Generate again if that is not wanted.</p> : null}
        <div className="flex gap-2">{gaps.missing.length ? <Button onClick={fixGaps} data-testid="replace-fix">Apply</Button> : null}
          <Button variant="outline" disabled={busy} onClick={() => void design()} data-testid="replace-regenerate">Generate again</Button></div>
      </> : draft?.kind === "pdf" && gaps?.missing.length ? <label className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-900">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="replace-accept" />
        <span>I understand the PDF fills none of {gaps.missing.join(", ")}{flows.length ? ", and the flows that depend on this document will print it without them" : ""}.</span></label>
      : !lostBoxes.length ? <p className="text-success-800">Nothing to fix: every variable matches.</p> : null}
    </div>

    : step === 5 ? <div data-testid="replace-step-preview">
      {draft?.kind === "pdf" ? <p className="mb-2 text-sm text-foreground-600">The boxes of the version in use are outlined on the new pages.</p> : template.kind === "email" ? null : <p className="mb-2 text-sm text-foreground-600">Sample values; [name] marks a detail with no sample value.</p>}
      {draft?.kind === "text" && template.kind === "email" ? <div className="prose max-w-none rounded-md border border-background-300 p-4" dangerouslySetInnerHTML={{ __html: html() }} />
        // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
        : preview ? <PdfPages source={preview} maxWidth={720} overlay={draft?.kind === "pdf" ? (page) => <>{template.fields.filter((f) => f.page === page).map((f, i) =>
          <div key={i} className="absolute border-2 border-primary-500 bg-primary-500/10" style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }} />)}</> : undefined} />
        : <p className="text-sm text-foreground-500">{busy ? "Making the preview…" : "The preview could not be made."}</p>}
    </div>

    : step === 6 ? <ul className="space-y-1.5 text-sm" data-testid="replace-step-check">
      <li>Version: v{template.version} → <strong>v{template.version + 1}</strong> ({draft?.kind === "pdf" ? "uploaded PDF" : `AI design, ${draft?.kind === "text" ? draft.style : ""}`})</li>
      {gaps ? <li>Variables: {gaps.kept.length} matching, <span className={gaps.missing.length ? "text-red-800" : "text-success-800"}>{gaps.missing.length} missing</span>{gaps.added.length ? `, ${gaps.added.length} not in the version in use` : ""}</li> : null}
      {draft?.kind === "pdf" ? <li>Pages: {draft.pages}; boxes: {template.fields.length} kept{lostBoxes.length ? `, ${lostBoxes.length} without a page` : ""}</li> : null}
      <li>Signers: {signers.length ? signers.join(", ") : "none"} (unchanged)</li>
      <li>Payment and settings: unchanged</li>
      {flows.length ? <li>Flows: {flows.length} depend on it; documents already made keep their version.</li> : null}
    </ul>

    : <div className="space-y-2 text-sm" data-testid="replace-step-publish">
      <p>Publish <strong>{template.name}</strong> as version {template.version + 1}? {inUse ? "It is in use: documents made from now on use the new version." : "It is not in use yet."}</p>
      <p className="text-foreground-600">Version {template.version} stays on file and can be brought back from Versions.</p>
    </div>}
  </Modal>;
}
