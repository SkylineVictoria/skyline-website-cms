import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import { Badge, Button, Card, Modal, PageHeader, SectionTabs } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import FlyerTemplatesCard from "@/pages/admin/components/FlyerTemplatesCard";
import CertificateTemplatesCard from "@/pages/admin/components/CertificateTemplatesCard";
import CommunicationTemplates from "@/pages/admin/components/CommunicationTemplates";
import TemplateEditor from "@/pages/admin/components/signing/TemplateEditor";
import TemplatePreviewDialog from "@/pages/admin/components/signing/TemplatePreviewDialog";
import { usedVariables } from "@/lib/templateVariablesUsed";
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
  const setModule = (id: string) => { const next = new URLSearchParams(params); next.set("module", id); setParams(next); };
  const [templates, setTemplates] = useState<SigningTemplate[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<{ template: SigningTemplate | null; kind?: "text" | "email" | "pdf"; category?: string; audience?: SigningTemplate["audience"]; keep?: string[] } | null>(null);
  const [previewing, setPreviewing] = useState<SigningTemplate | null>(null);
  const [pdfPreview, setPdfPreview] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { setTemplates((await signingAdmin<SigningContext>("list")).templates); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The templates could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const act = async (key: string, work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try { await work(); await load(); setNotice(done); }
    catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); }
    finally { setBusy(""); }
  };
  const preview = (t: SigningTemplate) => {
    if (isTemplateType(t.category) && t.kind !== "pdf") { setPreviewing(t); return; }
    void act(`preview-${t.id}`, async () => setPdfPreview(pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", id: t.id })).pdfBase64)), "");
  };
  // In use: an active template (for the application form, the default one that prints new applications).
  // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display of whether a template is used; no configurable value.
  const inUse = (t: SigningTemplate) => t.status === "active" && (t.category !== "application_form" || t.is_default === true);

  const row = (t: SigningTemplate) => {
    const vars = t.kind === "pdf" ? [] : usedVariables(t);
    return (
      <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-testid="template-row" data-template-id={t.id}>
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-semibold text-foreground-950">{t.name}
            {/* // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display of whether a template is used; no configurable value. */}
            <span className="ml-2 align-middle">{t.status === "archived" ? <Badge tone="muted">Archived</Badge> : inUse(t) ? <Badge tone="success">In use</Badge> : <Badge tone="muted">Not in use</Badge>}</span></p>
          <p className="truncate text-xs text-foreground-600" title={vars.join(", ")}>
            {SIGN_CATEGORIES[t.category]?.label ?? TEMPLATE_TYPES.find((x) => x.type === t.category)?.label ?? t.category}
            {` · ${t.kind === "pdf" ? `PDF, ${t.source_pages ?? "?"} pages` : t.kind === "email" ? "Email" : "Text"}`}
            {vars.length ? ` · ${vars.length} variable${vars.length === 1 ? "" : "s"}` : ""}{` · version ${t.version} · updated ${day(t.updated_at)}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={busy === `preview-${t.id}`} onClick={() => preview(t)} data-testid="template-preview">Preview</Button>
          {/* // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value. */}
          {t.status === "archived" ? (
            <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void act(`restore-${t.id}`, () => signingAdmin("template_archive", t.id), "The template was restored.")} data-testid="template-restore">Restore</Button>
          ) : <>
            <Button size="sm" variant="outline" onClick={() => setEditing({ template: t, keep: vars })} data-testid="template-replace"
              title="Write or upload a new version that keeps the same variables">Replace</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing({ template: t })} data-testid="template-edit">Edit</Button>
            <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => void act(`copy-${t.id}`, () => signingAction({ action: "template_duplicate", id: t.id }), "A copy was made.")} data-testid="template-duplicate">Duplicate</Button>
            <Button size="sm" variant="ghost" disabled={Boolean(busy)}
              onClick={() => { if (window.confirm(`Archive “${t.name}”? It stays on file and can be restored, but is not used.`)) void act(`archive-${t.id}`, () => signingAdmin("template_archive", t.id), "The template was archived."); }} data-testid="template-archive">Archive</Button>
          </>}
          <Button size="sm" variant="ghost" disabled={Boolean(busy)}
            onClick={() => { if (window.confirm(`Delete “${t.name}”? Letters and requests already made from it keep their own copy.`)) void act(`delete-${t.id}`, () => signingAdmin("template_delete", t.id), "The template was deleted."); }} data-testid="template-delete">Delete</Button>
        </div>
      </li>
    );
  };
  // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value.
  const visible = (list: SigningTemplate[]) => list.filter((t) => showArchived || t.status !== "archived")
    .sort((a, b) => Number(inUse(b)) - Number(inUse(a)) || a.name.localeCompare(b.name));
  const mod = TEMPLATE_MODULES.find((m) => m.id === active)!;
  const mine = templates ? visible(templates.filter((t) => templateModule(t) === active && !isTemplateType(t.category))) : [];
  const fresh = NEW_IN[active];

  return (
    <div>
      <PageHeader title="Templates" description="Every template the system uses, by module. In use = the one used now. Replace writes a new version that keeps the same variables; the earlier version stays on file."
        actions={active === "messages" || active === "flyers" || active === "certificates" ? undefined : <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground-700"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} data-testid="templates-show-archived" /> Show archived</label>} />
      <SectionTabs tabs={TEMPLATE_MODULES.map((m) => ({ id: m.id, label: m.label, icon: m.icon }))} active={active} onChange={setModule} />
      <p className="mb-4 mt-3 text-sm text-foreground-600">{mod.description}</p>
      {error ? <p role="alert" className={`mb-4 ${ALERT}`} data-testid="templates-error">{error}</p> : null}
      {notice ? <p role="status" className={`mb-4 ${NOTICE}`} data-testid="templates-notice">{notice}</p> : null}

      {active === "messages" ? <CommunicationTemplates /> : active === "flyers" ? <FlyerTemplatesCard /> : active === "certificates" ? <CertificateTemplatesCard /> : !templates && !error ? <LoadingState variant="table" columns={4} label="Loading templates" /> : templates ? (
        <div className="space-y-5">
          {active === "hr" ? TEMPLATE_TYPES.map((spec) => {
            const list = visible(templates.filter((t) => t.category === spec.type));
            return (
              <Card key={spec.type} className="p-5"><section data-testid={`templates-${spec.type}`}>
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-heading text-base font-bold text-foreground-950">{spec.label}</h2>
                    <p className="text-sm text-foreground-600">{spec.description}</p>
                  </div>
                  <Button size="sm" variant="outline" icon="ri-add-line" data-testid={`template-new-${spec.type}`}
                    onClick={() => setEditing({ template: null, kind: spec.kind === "email" ? "email" : "text", category: spec.type })}>New {spec.label.toLowerCase()}</Button>
                </div>
                {list.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200">{list.map(row)}</ul>
                  : <p className="text-sm text-foreground-500">None yet{spec.kind === "email" ? ": the built-in email is used until you add one" : ""}.</p>}
              </section></Card>
            );
          }) : null}
          <Card className="p-5"><section data-testid={`templates-module-${active}`}>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <h2 className="font-heading text-base font-bold text-foreground-950">{active === "hr" ? "Documents employees sign" : mod.label}</h2>
              {fresh ? <span className="flex gap-1.5">
                <Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setEditing({ template: null, kind: "text", category: fresh.category, audience: fresh.audience })} data-testid="template-new-document">New document</Button>
                <Button size="sm" variant="outline" icon="ri-file-pdf-2-line" onClick={() => setEditing({ template: null, kind: "pdf", category: fresh.category, audience: fresh.audience })} data-testid="template-new-pdf">New from a PDF</Button>
              </span> : null}
            </div>
            {/* // rule-policy: technical templates-hub 2026-12-22 owner (TEMPLATES-HUB): display / design data; no configurable value. */}
            {mine.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200">{mine.map(row)}</ul>
              : <p className="text-sm text-foreground-500">No templates here yet.</p>}
          </section></Card>
        </div>
      ) : null}

      {editing ? <TemplateEditor savedTemplates={templates ?? []} lockCategory={!!editing.template || isTemplateType(editing.category ?? "")} separateLetterTitle={isTemplateType(editing.template?.category ?? editing.category ?? "")}
        template={editing.template} newKind={editing.kind} newCategory={editing.category} audience={editing.audience} keepVariables={editing.keep}
        onClose={() => setEditing(null)} onSaved={(message) => { setEditing(null); setNotice(message); setError(""); void load(); }} /> : null}
      {previewing ? <TemplatePreviewDialog template={{ id: previewing.id, type: previewing.category as TemplateType, name: previewing.name, subject: previewing.subject ?? previewing.title, bodyHtml: previewing.body_html?.trim() ? previewing.body_html : textToHtml(previewing.body ?? "") }} onClose={() => setPreviewing(null)} /> : null}
      {pdfPreview ? <Modal open title="Template preview (PDF)" width="max-w-4xl" onClose={() => setPdfPreview(null)}><PdfPages source={pdfPreview} /></Modal> : null}
    </div>
  );
}
