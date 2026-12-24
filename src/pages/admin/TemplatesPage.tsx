import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, Card, Modal, PageHeader } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import StandardFormPreview from "@/pages/admin/components/signing/StandardFormPreview";
import FlyerTemplatesCard from "@/pages/admin/components/FlyerTemplatesCard";
import CertificateTemplatesCard from "@/pages/admin/components/CertificateTemplatesCard";
import CommunicationTemplates from "@/pages/admin/components/CommunicationTemplates";
import TemplateEditor from "@/pages/admin/components/signing/TemplateEditor";
import TemplatePreviewDialog from "@/pages/admin/components/signing/TemplatePreviewDialog";
import TemplateVersionsDrawer from "@/pages/admin/components/signing/TemplateVersionsDrawer";
import DocumentCheck from "@/pages/admin/components/signing/DocumentCheck";
import KeptFiles from "@/pages/admin/components/signing/KeptFiles";
import DocumentFormDrawer from "@/pages/admin/components/signing/DocumentFormDrawer";
import { agentDocOf, hasFields } from "@/lib/documentForms";
import { formPreview } from "@/lib/documentPreview";
import { readForm, sampleAnswer } from "../../../supabase/functions/_shared/document-form";
import ReplaceWizard from "@/pages/admin/components/signing/ReplaceWizard";
import CompareDocuments from "@/pages/admin/components/signing/CompareDocuments";
import { LetterTestDialog } from "@/pages/admin/components/signing/LetterTemplateTools";
import { SCHOLARSHIP_LETTER_CATEGORY, isStudentLetterCategory, loadLetterRegistry } from "@/lib/offerLetters";
import type { LetterVariable } from "../../../supabase/functions/_shared/letter-variables";
import { documentFlowLinks, versionLabel, type FlowLink } from "@/pages/admin/components/signing/documentFlows";
import { printedDocument, versionNumber } from "../../../supabase/functions/_shared/document-version";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { usedVariables } from "@/lib/templateVariablesUsed";
import { pdfToDocumentHtml } from "@/lib/pdfToStandard";
import { canRebuild, keepsItsDesign, rebuildDocument, saveRebuilt } from "@/pages/admin/components/signing/standardTemplate";
import { pdfBytes, signingAction, signingAdmin, type SigningContext, type SigningTemplate } from "@/lib/signingApi";
import { TEMPLATE_MODULES, isTemplateModule, templateModule, type TemplateModule } from "@/pages/admin/lib/templateModules";
import { SIGN_CATEGORIES } from "../../../supabase/functions/_shared/signing";
import { TEMPLATE_TYPES, isTemplateType, textToHtml, type TemplateType } from "../../../supabase/functions/_shared/hr-template";

const ALERT = "rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
const NOTICE = "rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-900";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
/** The category a new template of a module starts with, and who signs it. */
// rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): the starting kind of a new template per module; the editor can change it; no configurable value.
const NEW_IN: Partial<Record<TemplateModule, { category: string; audience: SigningTemplate["audience"] }>> = {
  students: { category: "enrolment_agreement", audience: "student" }, agents: { category: "agency_agreement", audience: "agent" },
  hr: { category: "employment_contract", audience: "employee" }, documents: { category: "other", audience: "any" },
};

/**
 * Templates (owner 2026-12-22, TEMPLATES-HUB: "move templates as seprate part in menu where we can see module wise templates which are
 * getting used and allow to be replaced with same variable in case user dont like preview"): every template, by module (Students &
 * Admissions, Agents, HR, Other documents, Messages, Course flyers), each marked In use or Not in use. Replace opens the template as a new
 * version that must keep the same variables; the earlier version stays on file and letters already made keep their own copy.
 */
export default function TemplatesPage() {
  const [params, setParams] = useSearchParams();
  const moduleParam = params.get("module");
  const active: TemplateModule = isTemplateModule(moduleParam) ? moduleParam : "students";
  const [templates, setTemplates] = useState<SigningTemplate[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<{ template: SigningTemplate | null; kind?: "text" | "email" | "pdf"; category?: string; audience?: SigningTemplate["audience"]; keep?: string[]; start?: { body_html: string; header_html: string; footer_html: string; name?: string; title?: string; bracket_variables?: boolean; roles?: SigningTemplate["roles"]; signing_mode?: SigningTemplate["signing_mode"] } } | null>(null);
  // ONE-DOCUMENT-FORM: rebuild one document (opens it for checking) or every document of the module (saved as new versions).
  // DOCUMENT-COMPARE: the document before and after, side by side (rebuilt = the standard form not saved yet).
  const [comparing, setComparing] = useState<{ template: SigningTemplate; rebuilt?: { body_html: string; header_html: string; footer_html: string }; confirm?: boolean } | null>(null);
  const compareRebuilt = async (t: SigningTemplate) => {
    setBusy(`compare-${t.id}`); setError("");
    try { setComparing({ template: t, rebuilt: await rebuildDocument(t) }); }
    catch (e) { setError(e instanceof Error ? e.message : "The document could not be rebuilt. Please try again."); }
    finally { setBusy(""); }
  };
  // PDF-TO-STANDARD: an uploaded PDF's wording and boxes, put in the standard form and opened in the editor as a NEW document (the PDF
  // stays the one in use until the new one is chosen in its flow).
  const fromPdf = async (t: SigningTemplate) => {
    setBusy(`frompdf-${t.id}`); setError("");
    try {
      const { url } = await signingAction<{ url: string }>({ action: "template_url", id: t.id });
      const response = await fetch(url);
      if (!response.ok) throw new Error("The PDF could not be opened. Please try again.");
      const read = await pdfToDocumentHtml(new Uint8Array(await response.arrayBuffer()), t.fields as never);
      // The PDF's own first heading is the document's title (printed once, by the standard form).
      const first = read.html.match(/^<h2>(.*?)<\/h2>\n?/);
      const title = first ? new DOMParser().parseFromString(first[1], "text/html").body.textContent?.trim() || t.title || t.name : t.title || t.name;
      const html = first ? read.html.slice(first[0].length) : read.html;
      if (!html.trim()) throw new Error("No words could be read from this PDF (it may be a scan). Write the document in the editor instead.");
      const rebuilt = await rebuildDocument({ ...t, kind: "text", title, body_html: html, body: null, header_html: "", footer_html: "" });
      setEditing({ template: null, kind: "text", category: t.category, audience: t.audience,
        start: { ...rebuilt, name: `${t.name} (standard form)`.slice(0, 120), title, bracket_variables: true, roles: t.roles, signing_mode: t.signing_mode } });
    } catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be read. Please try again."); }
    finally { setBusy(""); }
  };
  const [rebuildAll, setRebuildAll] = useState<{ list: SigningTemplate[]; done: Record<string, string>; running: boolean } | null>(null);
  const rebuildOne = async (t: SigningTemplate) => {
    setBusy(`rebuild-${t.id}`); setError("");
    try {
      const start = await rebuildDocument(t);
      if (keepsItsDesign(t)) setComparing({ template: t, rebuilt: start, confirm: true }); // both shown first, then a clear yes
      else setEditing({ template: t, keep: usedVariables(t), start });
    }
    catch (e) { setError(e instanceof Error ? e.message : "The document could not be rebuilt. Please try again."); }
    finally { setBusy(""); }
  };
  const runRebuildAll = async () => {
    if (!rebuildAll) return;
    setRebuildAll({ ...rebuildAll, running: true });
    const done: Record<string, string> = {};
    for (const t of rebuildAll.list) {
      try { await saveRebuilt(t, await rebuildDocument(t)); done[t.id] = "Rebuilt"; }
      catch (e) { done[t.id] = e instanceof Error ? e.message : "Could not be rebuilt"; }
      setRebuildAll((r) => (r ? { ...r, done: { ...done } } : r));
    }
    setRebuildAll((r) => (r ? { ...r, running: false } : r));
    void load();
  };
  const [previewing, setPreviewing] = useState<SigningTemplate | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{ name: string; bytes: Uint8Array } | null>(null); const [stdPreview, setStdPreview] = useState<SigningTemplate | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { const list = (await signingAdmin<SigningContext>("list")).templates; setTemplates(list); setError(""); return list; }
    catch (e) { setError(e instanceof Error ? e.message : "The templates could not be loaded."); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  // DOC-FLOWS-COLUMN: the flows each document feeds (database connections), loaded with the list.
  const [connections, setConnections] = useState<Record<string, FlowLink[]>>({});
  const [flowsOf, setFlowsOf] = useState<SigningTemplate | null>(null);
  const loadFlows = useCallback(async () => { const { data } = await supabase.rpc("signing_template_flows"); if (data && typeof data === "object") setConnections(data as Record<string, FlowLink[]>); }, []);
  useEffect(() => { void loadFlows(); }, [loadFlows]);
  useDataChanged(loadFlows);

  const act = async (key: string, work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try { await work(); await load(); setNotice(done); }
    catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); }
    finally { setBusy(""); }
  };
  // Student letters carry picture variables (logo, signature) only the letter renderer draws: they preview with it, on sample values.
  const [letterPreview, setLetterPreview] = useState<{ template: SigningTemplate; registry: LetterVariable[] } | null>(null);
  const preview = (t: SigningTemplate) => {
    // PDF-PREVIEW-STANDARD: an uploaded PDF previews as the standard form made from it; the uploaded PDF is its second tab.
    if (t.kind === "pdf") { setStdPreview(t); return; }
    if (isTemplateType(t.category)) { setPreviewing(t); return; }
    if (isStudentLetterCategory(t.category)) { void act(`preview-${t.id}`, async () => setLetterPreview({ template: t, registry: await loadLetterRegistry() }), ""); return; }
    const form = agentDocOf(t) ? readForm(t.form) : null;
    if (form) { void act(`preview-${t.id}`, async () => setPdfPreview({ name: t.name, bytes: await formPreview(t, form, Object.fromEntries(form.added.map((f) => [f.key, sampleAnswer(f)])), t.version) }), ""); return; }
    void act(`preview-${t.id}`, async () => setPdfPreview({ name: t.name, bytes: pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", id: t.id })).pdfBase64) }), "");
  };
  /** The uploaded PDF as its flow prints it (an agent document with its form's sample answers). */
  const uploadedPdf = async (t: SigningTemplate): Promise<Uint8Array> => {
    const form = agentDocOf(t) ? readForm(t.form) : null;
    if (form) return formPreview(t, form, Object.fromEntries(form.added.map((f) => [f.key, sampleAnswer(f)])), t.version);
    return pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", id: t.id })).pdfBase64);
  };
  // DOCUMENT-VERSIONS: the Versions drawer, its document in the address (?versions=<id>) so it stays open over the list.
  const versionsId = params.get("versions");
  const versionsOf = versionsId ? templates?.find((t) => t.id === versionsId) ?? null : null;
  const openVersions = (id: string | null, tab?: "details" | "versions") => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("versions", id); else n.delete("versions"); if (id && tab) n.set("doctab", tab); else n.delete("doctab"); return n; }, { replace: !id });
  // REPLACE-WIZARD: the new-version wizard, its document in the address (?replace=<id>) so it stays open over the list.
  // DYNAMIC-DOCUMENTS: the fields of a document's form, the document in the address (?fields=<id>).
  const fieldsId = params.get("fields");
  const fieldsOf = fieldsId ? templates?.find((t) => t.id === fieldsId && t.status === "active" && hasFields(t)) ?? null : null;
  const openFields = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("fields", id); else n.delete("fields"); return n; }, { replace: !id });
  const replaceId = params.get("replace");
  const replacing = replaceId ? templates?.find((t) => t.id === replaceId) ?? null : null;
  const openReplace = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("replace", id); else n.delete("replace"); return n; }, { replace: !id });
  /** After the wizard: reload, then open the editor on the document when staff asked to adjust its boxes. */
  const editAfter = async (id: string | null) => { const list = await load(); const t = id ? list?.find((x) => x.id === id) : null; if (t) setEditing({ template: t }); };
  // In use: an active template (for the application form, the default one that prints new applications).
  // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display of whether a template is used; no configurable value.
  const inUse = (t: SigningTemplate) => t.status === "active" && (t.category !== "application_form" || t.is_default === true);

  // DOCUMENTS-TABLE (owner 2026-12-24: "fix ui and make it look proper showing version, status"): one table row per document: name and
  // type, version, status, last update; Preview and Replace up front, the rest under More.
  const row = (t: SigningTemplate) => {
    const vars = t.kind === "pdf" ? [] : usedVariables(t);
    const kind = t.kind === "pdf" ? `PDF, ${t.source_pages ?? "?"} pages` : t.kind === "email" ? "Email" : "Text";
    return (
      <tr key={t.id} className="align-middle hover:bg-background-50 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:py-2" data-testid="template-row" data-template-id={t.id}>
        <td className="px-3 py-2.5 max-md:w-full max-md:pb-0">
          <button type="button" className="text-left text-sm font-semibold text-foreground-950 hover:underline" onClick={() => openVersions(t.id, "details")} data-testid="template-open">{t.name}</button>
          <p className="truncate text-xs text-foreground-600" title={vars.join(", ")}>
            {SIGN_CATEGORIES[t.category]?.label ?? TEMPLATE_TYPES.find((x) => x.type === t.category)?.label ?? t.category} · {kind}{vars.length ? ` · ${vars.length} variable${vars.length === 1 ? "" : "s"}` : ""}
          </p>
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-sm font-semibold text-foreground-900 max-md:py-1" data-testid="template-version">{versionLabel(t)}</td>
        <td className="whitespace-nowrap px-3 py-2.5 text-sm max-md:px-0 max-md:py-1">{(() => { const flows = documentFlowLinks(t, connections[t.id]); return flows.length
          ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setFlowsOf(t)} data-testid="template-flows">{flows.length} flow{flows.length === 1 ? "" : "s"}</button>
          : <span className="text-foreground-500" data-testid="template-flows">None</span>; })()}</td>
        {/* // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display of whether a template is used; no configurable value. */}
        <td className="whitespace-nowrap px-3 py-2.5 max-md:px-0 max-md:py-1">{t.status === "archived" ? <Badge tone="muted">Archived</Badge> : inUse(t) ? <Badge tone="success">In use</Badge> : <Badge tone="muted">Not in use</Badge>}</td>
        <td className="whitespace-nowrap px-3 py-2.5 text-sm text-foreground-600 max-md:px-0 max-md:py-1">{day(t.updated_at)}</td>
        <td className="px-3 py-2.5 max-md:w-full max-md:pt-1">
          <div className="flex items-center justify-end gap-1.5 max-md:justify-start">
            <Button size="sm" variant="outline" disabled={busy === `preview-${t.id}`} onClick={() => preview(t)} data-testid="template-preview">Preview</Button>
            {/* // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value. */}
            {t.status !== "archived" && hasFields(t) ? <Button size="sm" variant="outline" onClick={() => openFields(t.id)} data-testid="template-fields" title="Add, remove or change what the form asks; upload the new document or edit by hand">Fields</Button> : null}
            {t.status === "archived" ? (
              <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void act(`restore-${t.id}`, () => signingAdmin("template_archive", t.id), "The template was restored.")} data-testid="template-restore">Restore</Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => openReplace(t.id)} data-testid="template-replace"
                title="Write or upload a new version that keeps the same variables">New version</Button>
            )}
            <details className="relative">
              <summary className="flex h-8 w-8 cursor-pointer list-none items-center justify-center rounded-md border border-background-300 text-foreground-700 hover:bg-background-100" aria-label={`More for ${t.name}`} data-testid="template-more"><i className="ri-more-2-fill" aria-hidden="true" /></summary>
              <div className="absolute z-20 mt-1 w-64 rounded-md border border-background-200 bg-white py-1 text-sm shadow-lg right-0">
{/* // rule-policy: technical documents-table 2026-12-24 owner (DOCUMENTS-TABLE): documents table layout and words; no configurable value. */}
                <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50" onClick={() => openVersions(t.id)} data-testid="template-versions-open">Versions &amp; where used</button>
                {t.status !== "archived" ? <>
                  <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50" onClick={() => setEditing({ template: t, keep: inUse(t) ? vars : undefined })} data-testid="template-edit">Edit</button>
                  {canRebuild(t) ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50 disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void compareRebuilt(t)} data-testid="template-compare-standard">Compare with the standard form</button> : null}
                  {t.kind === "pdf" ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50 disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void fromPdf(t)} data-testid="template-from-pdf">Make an editable version from this PDF</button> : null}
                  {t.version > 1 ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50" onClick={() => setComparing({ template: t })} data-testid="template-compare">Compare with the earlier version</button> : null}
                  {canRebuild(t) ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50 disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void rebuildOne(t)} data-testid="template-rebuild">Rebuild in the standard form</button> : null}
                  <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50 disabled:opacity-50" disabled={Boolean(busy)} onClick={() => void act(`copy-${t.id}`, () => signingAction({ action: "template_duplicate", id: t.id }), "A copy was made.")} data-testid="template-duplicate">Duplicate</button>
                  <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50 disabled:opacity-50" disabled={Boolean(busy)}
                    onClick={() => { if (window.confirm(`Archive “${t.name}”? It stays on file and can be restored, but is not used.`)) void act(`archive-${t.id}`, () => signingAdmin("template_archive", t.id), "The template was archived."); }} data-testid="template-archive">Archive</button>
                </> : null}
                <button type="button" className="block w-full px-3 py-2 text-left text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={Boolean(busy)}
                  onClick={() => { if (window.confirm(`Delete “${t.name}”? Letters and requests already made from it keep their own copy.`)) void act(`delete-${t.id}`, () => signingAdmin("template_delete", t.id), "The template was deleted."); }} data-testid="template-delete">Delete</button>
              </div>
            </details>
          </div>
        </td>
      </tr>
    );
  };
  const table = (list: SigningTemplate[]) => (
    <div className="rounded-md border border-background-200">
      <table className="w-full text-left md:min-w-[640px]">
        <thead className="max-md:hidden bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500">
{/* // rule-policy: technical documents-table 2026-12-24 owner (DOCUMENTS-TABLE): documents table layout and words; no configurable value. */}
          <tr><th className="px-3 py-2">Document</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Flows</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Updated</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
        </thead>
        <tbody className="divide-y divide-background-200 max-md:block">{list.map(row)}</tbody>
      </table>
    </div>
  );
  // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value.
  const visible = (list: SigningTemplate[]) => list.filter((t) => showArchived || t.status !== "archived")
    .sort((a, b) => Number(inUse(b)) - Number(inUse(a)) || a.name.localeCompare(b.name));
  const mod = TEMPLATE_MODULES.find((m) => m.id === active)!;
  // ONE-DOCUMENT-FORM: every module lists its documents in one table (HR letters and emails included).
  const mine = templates ? visible(templates.filter((t) => templateModule(t) === active)) : [];
  const fresh = NEW_IN[active];
  // rule-policy: technical one-document-form 2026-12-24 owner (ONE-DOCUMENT-FORM): which documents Rebuild all lists; display only.
  const rebuildable = templates ? visible(templates.filter((t) => templateModule(t) === active && t.status !== "archived" && canRebuild(t) && !keepsItsDesign(t))) : [];

  return (
    <div>
      {/* DOCUMENTS-TABLE (owner 2026-12-24: "student page cant show agents, hr all other"): the menu picks the module; no module chips here. */}
      <PageHeader title={mod.label} description={active === "check" || active === "kept" ? mod.description : `${mod.description} In use = the one used now. New version keeps the same variables; earlier versions stay on file.`}
        actions={active === "messages" || active === "flyers" || active === "certificates" || active === "check" || active === "kept" ? undefined : <span className="flex flex-wrap items-center gap-3">
          {/* ONE-DOCUMENT-FORM: Rebuild all at the top of the page, so it is easy to find. */}
          {rebuildable.length ? <Button size="sm" icon="ri-magic-line" onClick={() => setRebuildAll({ list: rebuildable, done: {}, running: false })} data-testid="template-rebuild-all">Rebuild all in the standard form</Button> : null}
          <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground-700"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} data-testid="templates-show-archived" /> Show archived</label></span>} />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`} data-testid="templates-error">{error}</p> : null}
      {notice ? <p role="status" className={`mb-4 ${NOTICE}`} data-testid="templates-notice">{notice}</p> : null}

      {active === "check" ? <DocumentCheck templates={templates} inUse={inUse} onOpen={(id) => openVersions(id, "details")} /> : active === "kept" ? <KeptFiles /> : active === "messages" ? <CommunicationTemplates /> : active === "flyers" ? <FlyerTemplatesCard /> : active === "certificates" ? <CertificateTemplatesCard /> : !templates && !error ? <LoadingState variant="table" columns={4} label="Loading templates" /> : templates ? (
        <div className="space-y-5">
          <Card className="p-5"><section data-testid={`templates-module-${active}`}>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
{/* // rule-policy: technical documents-table 2026-12-24 owner (DOCUMENTS-TABLE): documents table layout and words; no configurable value. */}
              <h2 className="font-heading text-base font-bold text-foreground-950">{`${mine.length} ${mine.length === 1 ? "document" : "documents"}`}</h2>
              {fresh || active === "hr" ? <span className="flex gap-1.5">
                {/* // rule-policy: technical one-document-form 2026-12-24 owner (ONE-DOCUMENT-FORM): one document form and variable chips; no configurable value. */}
                {active === "hr" ? <details className="relative" data-testid="template-new-menu">
                  <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border border-background-300 px-3 text-sm font-medium text-foreground-800 hover:bg-background-100"><i className="ri-add-line" aria-hidden="true" />New document<i className="ri-arrow-down-s-line" aria-hidden="true" /></summary>
                  <div className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-background-200 bg-white py-1 text-sm shadow-lg">
                    {TEMPLATE_TYPES.map((spec) => <button key={spec.type} type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50" data-testid={`template-new-${spec.type}`}
                      onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open"); setEditing({ template: null, kind: spec.kind === "email" ? "email" : "text", category: spec.type }); }}>{spec.label}</button>)}
                    {fresh ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50" data-testid="template-new-document"
                      onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open"); setEditing({ template: null, kind: "text", category: fresh.category, audience: fresh.audience }); }}>Document employees sign</button> : null}
                    {fresh ? <button type="button" className="block w-full px-3 py-2 text-left hover:bg-background-50" data-testid="template-new-pdf"
                      onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open"); setEditing({ template: null, kind: "pdf", category: fresh.category, audience: fresh.audience }); }}>Document employees sign, from a PDF</button> : null}
                  </div>
                </details> : fresh ? <>
                <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setEditing({ template: null, kind: "text", category: fresh.category, audience: fresh.audience })} data-testid="template-new-document">New document</Button>
                <Button size="sm" variant="outline" icon="ri-file-pdf-2-line" onClick={() => setEditing({ template: null, kind: "pdf", category: fresh.category, audience: fresh.audience })} data-testid="template-new-pdf">New from a PDF</Button>
                </> : null}
              </span> : null}
            </div>
            {/* // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value. */}
            {mine.length ? table(mine)
              : <p className="text-sm text-foreground-500">No templates here yet.</p>}
          </section></Card>
        </div>
      ) : null}

      {editing ? <TemplateEditor savedTemplates={templates ?? []} lockCategory={!!editing.template || isTemplateType(editing.category ?? "")} separateLetterTitle={isTemplateType(editing.template?.category ?? editing.category ?? "")}
        template={editing.template} start={editing.start} newKind={editing.kind} newCategory={editing.category} audience={editing.audience} keepVariables={editing.keep}
        onClose={() => setEditing(null)} onSaved={(message) => { setEditing(null); setNotice(message); setError(""); void load(); }} /> : null}
      {previewing ? <TemplatePreviewDialog template={{ id: previewing.id, type: previewing.category as TemplateType, name: previewing.name, subject: previewing.subject ?? previewing.title, bodyHtml: previewing.body_html?.trim() ? previewing.body_html : textToHtml(previewing.body ?? "") }} onClose={() => setPreviewing(null)} /> : null}
      {versionsOf ? <TemplateVersionsDrawer key={versionsOf.id} initialTab={params.get("doctab") === "details" ? "details" : "versions"} template={versionsOf} onClose={() => openVersions(null)} onRestored={(message) => { setNotice(message); setError(""); void load(); }} /> : null}
      {flowsOf ? <Modal open title={`Flows that use “${flowsOf.name}”`} onClose={() => setFlowsOf(null)}>
        <p className="mb-3 text-sm text-foreground-600">These flows make documents from it. Check them before you change it; documents already made keep their own version.</p>
        <ul className="space-y-2" data-testid="template-flow-list">{documentFlowLinks(flowsOf, connections[flowsOf.id]).map((f) => <li key={f.label} className="rounded-md border border-background-300 px-3 py-2 text-sm">
          {f.link ? <Link to={f.link} className="font-medium text-primary-700 hover:underline" data-testid="template-flow-link" onClick={() => setFlowsOf(null)}>{f.label} →</Link> : <span className="font-medium">{f.label}</span>}
        </li>)}</ul>
      </Modal> : null}
      {fieldsOf ? <DocumentFormDrawer key={fieldsOf.id} template={fieldsOf} onClose={() => openFields(null)} onPublished={(message) => { openFields(null); setNotice(message); setError(""); void load(); }} /> : null}
      {replacing ? <ReplaceWizard key={replacing.id} template={replacing} flowLinks={documentFlowLinks(replacing, connections[replacing.id])} inUse={inUse(replacing)} onClose={() => openReplace(null)}
        onPublished={(message, adjust) => { const id = replacing.id; openReplace(null); setNotice(message); setError(""); void editAfter(adjust ? id : null); }} /> : null}
      {rebuildAll ? <Modal open title="Rebuild in the standard form" closable={!rebuildAll.running} onClose={() => { if (!rebuildAll.running) setRebuildAll(null); }}
        footer={<div className="flex w-full justify-end gap-2"><Button variant="outline" disabled={rebuildAll.running} onClick={() => setRebuildAll(null)}>{Object.keys(rebuildAll.done).length ? "Close" : "Cancel"}</Button>
          {!Object.keys(rebuildAll.done).length ? <Button disabled={rebuildAll.running} onClick={() => void runRebuildAll()} data-testid="template-rebuild-run">{`Rebuild ${rebuildAll.list.length} document${rebuildAll.list.length === 1 ? "" : "s"}`}</Button> : null}</div>}>
        <div className="space-y-3 text-sm" data-testid="template-rebuild-list">
          <p className="text-foreground-700">Each document keeps its own wording and variables, and gets the standard letterhead, title and footer. Fonts, colours and its old header and footer are not kept. Each is saved as a new version: the current one stays on file under Versions and can be brought back. You can change any of them afterwards.</p>
          <ul className="divide-y divide-background-200 rounded-md border border-background-300">{rebuildAll.list.map((t) => <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="font-medium">{t.name}</span>
            <span className="ml-auto flex items-center gap-2">
            {/* // rule-policy: technical document-compare 2026-12-24 owner (DOCUMENT-COMPARE): compare buttons; no configurable value. */}
            {rebuildAll.done[t.id] === "Rebuilt"
              ? <Button size="sm" variant="outline" onClick={() => setComparing({ template: templates?.find((x) => x.id === t.id) ?? t })} data-testid="template-rebuild-show">Show what was made</Button>
              : !rebuildAll.running ? <Button size="sm" variant="outline" disabled={busy === `compare-${t.id}`} onClick={() => void compareRebuilt(t)} data-testid="template-rebuild-compare">Compare</Button> : null}
            <span className={rebuildAll.done[t.id] === "Rebuilt" ? "text-success-800" : rebuildAll.done[t.id] ? "text-red-800" : "text-foreground-500"}>{rebuildAll.done[t.id] ?? (rebuildAll.running ? "Waiting…" : versionLabel(t))}</span>
            </span>
          </li>)}</ul>
          {/* // rule-policy: technical enrolment-form-look 2026-12-24 owner (ENROLMENT-FORM-LOOK): the enrolment form keeps its own design; no configurable value. */}
          <p className="text-xs text-foreground-600">Ready-made PDFs are not listed: they have no wording to take.{active === "students" ? " The enrolment form is not listed either: it keeps its own design." : ""}</p>
        </div>
      </Modal> : null}
      {letterPreview ? <LetterTestDialog template={printedDocument({ title: letterPreview.template.title, header_html: letterPreview.template.header_html ?? "", body_html: letterPreview.template.body_html ?? "", footer_html: letterPreview.template.footer_html ?? "" }, versionNumber(letterPreview.template))}
        registry={letterPreview.registry} mode="sample" sampleOnly={letterPreview.template.category === SCHOLARSHIP_LETTER_CATEGORY} onClose={() => setLetterPreview(null)} /> : null}
      {comparing ? <CompareDocuments template={comparing.template} rebuilt={comparing.rebuilt} onClose={() => setComparing(null)}
        onConfirm={comparing.confirm && comparing.rebuilt ? () => { const { template: t, rebuilt: start } = comparing; setComparing(null); setEditing({ template: t, keep: usedVariables(t), start }); } : undefined} /> : null}
      {/* // rule-policy: technical standard-pdf-version 2026-12-24 owner (STANDARD-PDF-VERSION): only the version in use (active) can be replaced by its standard-form PDF; no configurable value. */}
      {stdPreview ? <StandardFormPreview key={stdPreview.id} template={stdPreview} uploaded={() => uploadedPdf(stdPreview)} onClose={() => setStdPreview(null)} onMakeEditable={() => { const t = stdPreview; setStdPreview(null); void fromPdf(t); }} onSaved={stdPreview.status === "active" ? (m, adjust) => { const id = stdPreview.id; setStdPreview(null); setNotice(m); setError(""); void editAfter(adjust ? id : null); } : undefined} /> : null}
      {pdfPreview ? <Modal open title={`Preview: ${pdfPreview.name}`} width="max-w-4xl" onClose={() => setPdfPreview(null)}><PdfPages source={pdfPreview.bytes} /></Modal> : null}
    </div>
  );
}
