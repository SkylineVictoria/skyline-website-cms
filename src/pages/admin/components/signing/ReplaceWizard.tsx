import { printedDocument } from "../../../../../supabase/functions/_shared/document-version";
import { detailReason } from "../../../../../supabase/functions/_shared/document-form";
import { useEffect, useRef, useState } from "react";
import { openLogi, registerDesignTarget } from "@/lib/designChat";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { isStudentLetterCategory, rehostImagesIn } from "@/lib/offerLetters";
import { addAtEnd, compareVariables, fieldsPastLastPage, writeInstead } from "@/lib/replaceGaps";
import { pdfBytes, signingAction, signingAdmin, type SigningTemplate } from "@/lib/signingApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { Link } from "react-router-dom";
import { nextNumber, nextVersionLabel, versionLabel, type FlowLink } from "./documentFlows";
import { richPlainText, sanitizeRichHtml } from "../../../../../supabase/functions/_shared/rich-html";
import { isTemplateType, sanitizeTemplateHtml, templateText, textToHtml } from "../../../../../supabase/functions/_shared/hr-template";

// REPLACE-WIZARD (owner 2026-12-24: "build the wizard"; "Only Allow AI to generate new Design or upload pdf and show if any variable is
// mismatch"; "when document has any flow depend on it can be broke show, give drop down allow manual upload or not"): a new version of a
// document in eight steps: 1 the document and the flows that depend on it (with the manual-upload choice), 2 how (AI design or PDF upload),
// 3 make it, 4 the details it fills compared with the version in use, 5 fixing mismatches, 6 preview, 7 check, 8 publish. The new
// version keeps the signers, boxes, payment and settings; earlier versions stay on file. No approval step (owner: "no approval needed").
// rules-register: REPLACE-WIZARD (fixedRules.ts)
// rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): a new version fills the same details as the one in use; no configurable value.

// DESIGN-PICKER (owner 2026-12-24: "Generate design is no need. details found no need since variable not getting changed mismatched is no
// need it should give user 5 ui design to pick at time and he can choose another 5 and so on"): the AI makes five designs at once, each
// keeping the details of the version in use (a detail the AI still lost is added at the end, one it made up is taken out), and Show 5 more
// makes the next five. A PDF upload still shows what it cannot fill, in the same step. rules-register: DESIGN-PICKER (fixedRules.ts)
const STEPS = ["Document", "How", "Pick a design", "Preview", "Check", "Publish"] as const;
// rule-policy: technical design-picker 2026-12-24 owner (DESIGN-PICKER): design looks and the variation number; no configurable value.
const STYLES = ["formal", "modern", "compact", "classic", "minimal", "bold", "elegant", "corporate", "friendly", "boxed", "two-column", "timeline", "letterhead", "banded", "airy"] as const;
const styleName = (id: string) => id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
/** asked: the Logi message that made it; prompt: the exact text the AI was given (first try). */
type Option = ({ style: string; html: string } | { style: string; error: string } | { style: string; loading: true }) & { asked?: string; prompt?: string };
type Draft = { kind: "text"; html: string; style: string } | { kind: "pdf"; file: File; pages: number };
interface WhereUsed { connections: { kind: string; label: string }[]; made: { requests: number; staffOffers: number; studentOffers: number; applicationForms: number } }

export default function ReplaceWizard({ template, flowLinks, inUse, onClose, onPublished }: {
  template: SigningTemplate; inUse: boolean; onClose: () => void;
  /** DOC-FLOWS-COLUMN: the flows that make documents from it, each with the screen it lives on. */
  flowLinks: FlowLink[];
  /** Published: the message, and for a PDF whether staff want to adjust its boxes next. */
  onPublished: (message: string, adjustBoxes?: boolean) => void;
}) {
  const [step, setStep] = useState(0);
  const [used, setUsed] = useState<WhereUsed | null>(null);
  const [manual, setManual] = useState<"" | "yes" | "no">("");
  const [how, setHow] = useState<"ai" | "pdf" | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  // where the next designs go in the list (Show 5 more and Logi both add to the end)
  const count = useRef(0);
  const [round, setRound] = useState(0);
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
  // The flows (with links) plus how many documents were made from it: what a broken version would stop or spoil.
  const madeCount = used ? used.made.requests + used.made.staffOffers + used.made.studentOffers + used.made.applicationForms : 0;
  const flows = flowLinks.map((f) => f.label).concat(madeCount ? [`${madeCount} document${madeCount === 1 ? " was" : "s were"} made from it (they keep their own version)`] : []);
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
  // DYNAMIC-DOCUMENTS: a detail something needs cannot be left out of a document in use; the others may, once confirmed.
  // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): the details a document in use keeps because something needs them; no configurable value.
  const needed = inUse ? (gaps?.missing ?? []).filter((v) => detailReason(v)) : [];
  const blocked = lostBoxes.length > 0 || needed.length > 0 || (draft?.kind === "text" ? Boolean(gaps?.missing.length) : Boolean(gaps?.missing.length) && !accept);

  // DOC-VERSION-MINOR-MAJOR: the same details = a minor version, changed details = a major version (the database sets it the same way).
  const sameDetails = !gaps || (!gaps.missing.length && !gaps.added.length);
  const next = nextVersionLabel(template, sameDetails);
  const html = () => { const h = draft?.kind === "text" ? draft.html : ""; return sections ? sanitizeRichHtml(h) : sanitizeTemplateHtml(h); };
  const payload = (body: string | null) => ({
    name: template.name, title: template.title, subject: template.subject ?? null, kind: body === null ? "pdf" : template.kind,
    body_html: body, body: body === null ? null : sections ? richPlainText(body).slice(0, 200000) || null : templateText(body),
    ...(sections && body !== null ? { header_html: sanitizeRichHtml(template.header_html ?? ""), footer_html: sanitizeRichHtml(template.footer_html ?? ""), bracket_variables: template.bracket_variables ?? false } : {}),
    audience: template.audience, category: template.category, signing_mode: template.signing_mode, expiry_days: template.expiry_days,
    reminder_days: template.reminder_days, roles: template.roles, fields: template.fields,
    // payment left out on purpose: the saved payment settings stay as they are.
    expected_version: template.version,
  });

  /** A design with the details of the version in use: a lost detail is added at the end, a made-up one taken out. */
  const keepDetails = (h: string) => {
    const g = compareVariables(template, { ...template, body_html: h, body: null });
    let out = h;
    for (const v of g.added) out = writeInstead(out, v, "");
    return addAtEnd(out, g.missing);
  };
  /** Five designs at once (round n shows styles 5n..5n+4; after the fifteenth a variation number makes them look new). */
  const designFive = (n: number) => {
    const batch = Array.from({ length: 5 }, (_, i) => STYLES[(n * 5 + i) % STYLES.length]);
    const variant = Math.floor((n * 5) / STYLES.length);
    const start = count.current; count.current += batch.length;
    setRound(n); setOptions((o) => [...o, ...batch.map((style) => ({ style, loading: true as const }))]);
    batch.forEach((style, i) => {
      void signingAction<{ html: string }>({ action: "template_design", id: template.id, html: currentHtml, style, variant })
        .then((made) => ({ style, html: keepDetails(made.html) }), (e: unknown) => ({ style, error: e instanceof Error ? e.message : "This design could not be made." }))
        .then((made) => setOptions((o) => o.map((x, j) => (j === start + i ? made : x))));
    });
  };
  // LOGI-DESIGN (owner 2026-12-25: "Yes build with Logi"): on the pick step Logi is the design chat. A message with no design picked makes
  // three new designs that follow it; with a design picked it makes one changed copy of that design. A design idea picture goes with it.
  // rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): Logi makes three designs, or one change of the picked design, per message; no configurable value.
  const earlier = useRef<string[]>([]);
  const chatRound = useRef(0);
  const fromLogi = async (text: string, picture: string | null): Promise<string> => {
    const t = text.trim();
    const base = draft?.kind === "text" ? draft : null;
    const n = chatRound.current++;
    const batch = base ? [base.style] : Array.from({ length: 3 }, (_, i) => STYLES[(n * 3 + i + 5) % STYLES.length]);
    const ask = { instruction: t, earlier: earlier.current.slice(-8), changing: Boolean(base) };
    if (t) earlier.current = [...earlier.current, t];
    const start = count.current; count.current += batch.length;
    setOptions((o) => [...o, ...batch.map((style) => ({ style, loading: true as const, asked: t }))]);
    const made = await Promise.all(batch.map((style, i) =>
      signingAction<{ html: string; prompt?: string }>({ action: "template_design", id: template.id, html: base ? base.html : currentHtml, style, variant: 0, ask, picture })
        .then((d) => ({ style, html: keepDetails(d.html), asked: t, prompt: d.prompt }), (e: unknown) => ({ style, error: e instanceof Error ? e.message : "This design could not be made.", asked: t }))
        .then((d) => { setOptions((o) => o.map((x, j) => (j === start + i ? d : x))); return d; })));
    const good = made.filter((d) => "html" in d).length;
    if (!good) throw new Error("error" in made[0] ? made[0].error : "The AI designer could not make a design. Please try again.");
    return base ? `Done: the changed copy of the "${styleName(base.style)}" design is at the end of the list. Click it to pick it.`
      : `Here ${good === 1 ? "is 1 new design" : `are ${good} new designs`} that follow your message, at the end of the list. Pick one, or pick one and tell me what to change.`;
  };
  const logiRef = useRef(fromLogi);
  logiRef.current = fromLogi;
  const designing = step === 2 && how === "ai";
  useEffect(() => designing ? registerDesignTarget({
    label: template.name,
    greeting: `I'm your designer for "${template.name}". Tell me what you want (the feeling, layout, colours, what must stand out), or upload a picture of a document you like. With no design picked I make 3 new designs; pick one first and I change just that one. Every detail and variable is kept and checked.`,
    suggestions: ["More formal and official", "Fees and dates in clear tables", "Simpler, more white space", "Navy headings, less colour"],
    send: (text, picture) => logiRef.current(text, picture),
  }) : undefined, [designing, template.name]);
  useEffect(() => { if (step === 2 && how === "ai" && !options.length) designFive(0); // eslint-disable-next-line react-hooks/exhaustive-deps -- when the pick step opens
  }, [step, how]);
  const choose = (o: Option) => { if ("html" in o) { setDraft({ kind: "text", html: o.html, style: o.style }); setPick({}); setPreview(null); } };
  const readPdf = (file: File) => run(async () => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("This file is not a PDF.");
    const { PDFDocument } = await import("pdf-lib");
    const pages = (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
    setDraft({ kind: "pdf", file, pages }); setAccept(false); setPreview(bytes);
  });
  const loadPreview = () => run(async () => {
    if (draft?.kind !== "text" || template.kind === "email") return;
    setPreview(pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", template: printedDocument({ ...payload(html()), fields: [] }, nextNumber(template, sameDetails)) })).pdfBase64));
  });
  useEffect(() => { if (step === 3 && draft?.kind === "text" && !preview) void loadPreview(); // eslint-disable-next-line react-hooks/exhaustive-deps -- when the preview step opens
  }, [step]);
  const publish = () => run(async () => {
    if (!draft || blocked) return;
    if (draft.kind === "pdf") await signingAction({ action: "template_upload", id: template.id, template: payload(null) }, draft.file);
    else {
      let body = html();
      if (loo && /<img\b[^>]*\ssrc="data:/.test(body)) { const r = await rehostImagesIn(body); if (r.failed) throw new Error(`${r.failed} picture(s) could not be copied to the picture store. Generate the design again.`); body = r.html; }
      await signingAdmin("template_save", template.id, payload(body));
    }
    setDone(`“${template.name}” is now ${next}. ${versionLabel(template)} stays on file.`);
  });

  const canNext = [used !== null, Boolean(how), Boolean(draft) && !blocked, true, !blocked][step] ?? false;
  const tokenList = (list: string[], tone: "success" | "warn" | "secondary") => <span className="flex flex-wrap gap-1">{list.map((v) => <Badge key={v} tone={tone}>{v}</Badge>)}</span>;
  const footer = done ? <div className="flex justify-end gap-2">
      {draft?.kind === "pdf" ? <Button variant="outline" onClick={() => onPublished(done, true)} data-testid="replace-adjust">Adjust boxes</Button> : null}
      <Button onClick={() => onPublished(done)} data-testid="replace-done">Done</Button></div>
    : <div className="flex justify-between gap-2">
      <Button variant="outline" disabled={busy || step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</Button>
      {step === 5 ? <Button disabled={busy || blocked} onClick={() => void publish()} data-testid="replace-publish">{busy ? "Publishing…" : `Publish ${next}`}</Button>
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
        <dt className="text-foreground-500">Status</dt><dd>{inUse ? <Badge tone="success">In use</Badge> : <Badge tone="muted">Not in use</Badge>} {versionLabel(template)}</dd>
        <dt className="text-foreground-500">Kind</dt><dd>{template.kind === "pdf" ? `PDF, ${template.source_pages ?? "?"} pages, ${template.fields.length} box${template.fields.length === 1 ? "" : "es"}` : template.kind === "email" ? "Email" : "Written document"}</dd>
        <dt className="text-foreground-500">Signers</dt><dd>{signers.length ? signers.join(", ") : "No one signs it"}</dd>
        {written ? <><dt className="text-foreground-500">Fills in</dt><dd>{compareVariables(template, template).kept.length ? tokenList(compareVariables(template, template).kept, "secondary") : "No details"}</dd></> : null}
      </dl>
      <div className={`rounded-md border px-3 py-2 ${flows.length ? "border-amber-300 bg-amber-50" : "border-background-300"}`} data-testid="replace-flows">
        <p className="font-medium">{used === null ? "Checking what depends on it…" : flows.length ? "Flows that depend on this document (a wrong version can break them)" : "Nothing depends on this document yet."}</p>
        {flows.length ? <ul className="ml-4 mt-1 list-disc text-foreground-700">{flowLinks.map((f) => <li key={f.label}>{f.link ? <Link to={f.link} className="text-primary-700 underline" data-testid="replace-flow-link">{f.label}</Link> : f.label}</li>)}
          {madeCount ? <li>{flows[flows.length - 1]}</li> : null}</ul> : null}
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
        <p className="text-foreground-600">Pick the design you like. Each one keeps every detail of the version in use; signers, boxes and settings stay the same.</p>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border-2 border-purple-300 bg-purple-50/40 px-3 py-2" data-testid="replace-logi">
          <i className="ri-robot-2-line text-lg text-purple-800" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-purple-900">Not quite right? Tell Logi what you want, or upload a picture of a document you like. {draft?.kind === "text" ? `Logi will change the "${styleName(draft.style)}" design you picked.` : "Pick a design first to change just that one."}</span>
          <Button size="sm" onClick={() => openLogi()} data-testid="replace-open-logi">Chat in Logi</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{options.map((o, i) => {
          const picked = draft?.kind === "text" && "html" in o && draft.html === o.html;
          return <div key={i} className="min-w-0 space-y-1"><button type="button" disabled={!("html" in o)} onClick={() => choose(o)} data-testid="replace-design"
            // rule-policy: technical design-picker 2026-12-24 owner (DESIGN-PICKER): design looks and the variation number; no configurable value.
            className={`block w-full overflow-hidden rounded-lg border text-left ${picked ? "border-primary-500 ring-2 ring-primary-500" : "border-background-300 hover:border-primary-500"} disabled:cursor-default`}>
            <div className="flex items-center justify-between border-b border-background-200 bg-background-50 px-3 py-1.5">
              <span className="min-w-0 truncate font-semibold" title={o.asked}>{o.asked ? `Your message: ${o.asked}` : styleName(o.style)}</span>{picked ? <Badge tone="success">Picked</Badge> : null}</div>
            <div className="relative h-64 overflow-hidden bg-white">
              {"html" in o ? <div className="pointer-events-none absolute left-0 top-0 w-[182%] origin-top-left scale-[0.55] p-5 text-[13px] leading-snug text-black" dangerouslySetInnerHTML={{ __html: sections ? sanitizeRichHtml(o.html) : sanitizeTemplateHtml(o.html) }} />
                : "error" in o ? <p className="p-4 text-red-800">{o.error}</p>
                // rule-policy: technical design-picker 2026-12-24 owner (DESIGN-PICKER): design looks and the variation number; no configurable value.
                : <p className="animate-pulse p-4 text-foreground-500">Designing… (up to a minute)</p>}
            </div></button>
            {o.prompt ? <details className="text-xs" data-testid="replace-design-prompt"><summary className="cursor-pointer text-purple-900">See the exact text the AI was given</summary>
              <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border border-background-200 bg-white p-2 text-[11px] leading-snug">{o.prompt}</pre></details> : null}</div>;
        })}</div>
        <Button variant="outline" disabled={options.some((o) => "loading" in o)} onClick={() => designFive(round + 1)} data-testid="replace-more">Show 5 more</Button>
      </> : <label className="block rounded-lg border border-dashed border-background-400 p-4">
        <span className="font-semibold">Upload the new PDF</span>
        {template.fields.length ? <span className="mt-1 block text-foreground-600">It needs at least {Math.max(...template.fields.map((f) => f.page))} pages: the boxes of the version in use are on them.</span> : null}
        <input type="file" accept="application/pdf,.pdf" className="mt-2 block" disabled={busy} data-testid="replace-pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readPdf(f); e.target.value = ""; }} /></label>}
      {draft?.kind === "pdf" ? <div className="space-y-2" data-testid="replace-pdf-check">
        <p>The new PDF has <strong>{draft.pages}</strong> page{draft.pages === 1 ? "" : "s"}. {lostBoxes.length ? <span className="text-red-800">{lostBoxes.length} box{lostBoxes.length === 1 ? " is" : "es are"} on a page it does not have: upload a PDF with at least {Math.max(...template.fields.map((f) => f.page))} pages.</span> : template.fields.length ? <span className="text-success-800">Every box has its page.</span> : null}</p>
        {needed.length ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-900" role="alert" data-testid="replace-needed">This document is in use and the PDF leaves out {needed.map((v) => `${v} (${detailReason(v)})`).join(", ")}. Use the AI design, or duplicate the document and change the copy.</p>
          : gaps?.missing.length ? <label className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-900">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="replace-accept" />
          <span>I understand the PDF fills none of {gaps.missing.join(", ")}{flows.length ? ", and the flows that depend on this document will print it without them" : ""}.</span></label> : null}
      </div> : null}
    </div>

    : step === 3 ? <div data-testid="replace-step-preview">
      {draft?.kind === "pdf" ? <p className="mb-2 text-sm text-foreground-600">The boxes of the version in use are outlined on the new pages.</p> : template.kind === "email" ? null : <p className="mb-2 text-sm text-foreground-600">Sample values; [name] marks a detail with no sample value.</p>}
      {draft?.kind === "text" && template.kind === "email" ? <div className="prose max-w-none rounded-md border border-background-300 p-4" dangerouslySetInnerHTML={{ __html: html() }} />
        // rule-policy: technical replace-wizard 2026-12-24 owner (REPLACE-WIZARD): wizard display; no configurable value.
        : preview ? <PdfPages source={preview} maxWidth={720} overlay={draft?.kind === "pdf" ? (page) => <>{template.fields.filter((f) => f.page === page).map((f, i) =>
          <div key={i} className="absolute border-2 border-primary-500 bg-primary-500/10" style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }} />)}</> : undefined} />
        : <p className="text-sm text-foreground-500">{busy ? "Making the preview…" : "The preview could not be made."}</p>}
    </div>

    : step === 4 ? <ul className="space-y-1.5 text-sm" data-testid="replace-step-check">
      {/* // rule-policy: technical doc-version-minor-major 2026-12-24 owner (DOC-VERSION-MINOR-MAJOR): version labels and flows display; no configurable value. */}
      <li>Version: {versionLabel(template)} → <strong>{next}</strong> ({sameDetails ? "minor: the same details" : "major: the details change"}) · ({draft?.kind === "pdf" ? "uploaded PDF" : `AI design, ${draft?.kind === "text" ? styleName(draft.style) : ""}`})</li>
      {gaps ? <li>Variables: {gaps.kept.length} matching, <span className={gaps.missing.length ? "text-red-800" : "text-success-800"}>{gaps.missing.length} missing</span>{gaps.added.length ? `, ${gaps.added.length} not in the version in use` : ""}</li> : null}
      {draft?.kind === "pdf" ? <li>Pages: {draft.pages}; boxes: {template.fields.length} kept{lostBoxes.length ? `, ${lostBoxes.length} without a page` : ""}</li> : null}
      <li>Signers: {signers.length ? signers.join(", ") : "none"} (unchanged)</li>
      <li>Payment and settings: unchanged</li>
      {flows.length ? <li>Flows: {flows.length} depend on it; documents already made keep their version.</li> : null}
    </ul>

    : <div className="space-y-2 text-sm" data-testid="replace-step-publish">
      <p>Publish <strong>{template.name}</strong> as {next}? {inUse ? "It is in use: documents made from now on use the new version." : "It is not in use yet."}</p>
      <p className="text-foreground-600">{versionLabel(template)} stays on file and can be brought back from Versions.</p>
    </div>}
  </Modal>;
}
