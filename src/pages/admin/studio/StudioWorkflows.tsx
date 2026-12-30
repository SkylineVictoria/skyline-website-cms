// DOCUMENT-STUDIO stage 3: workflow connections (the Application for Enrolment first), generating documents from published templates, and
// the issued documents register (exact versions, values and the stored file of every document made; reissues linked, nothing deleted).
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): workflow connections and issued documents (display and steps the server enforces); no configurable value.
import { rtoZone } from "@/lib/brandText";
import { STATUS_LABEL, type MatrixRow } from "@/lib/studioCompliance";
import { signingAdmin } from "@/lib/signingApi";
import HowTo from "@/components/ui/HowTo";
import { useEffect, useMemo, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { Button, Card, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { FormPreviewTab } from "./StudioFormTabs";
import { KIND_LABEL, byNumber, loadStudio, numberOf, versionInUse, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import {
  WORKFLOWS, isQuestionForm, applicationFormParts, applyConnection, connectionTarget, importWorkflowTemplate, loadCatalogue, templateProblems, issueDocument, issuedUrl, loadConnections, loadIssued, resolveValues, studioDocs,
  type Connection, type DataSource, type Issued, type TemplateContent,
} from "@/lib/studioTemplates";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm disabled:bg-background-50";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() }) : "");
const TEMPLATE_KINDS = ["document_template", "form_template", "email_template"];

export function WorkflowConnections({ items, versions, onOpen, onChanged, only }: { /** STUDIO-FORMS: inside one form's drawer: what uses it, and what it can be connected to */ only?: StudioItem; items: StudioItem[]; versions: StudioVersion[]; onOpen: (id: string, version?: string) => void; onChanged: () => Promise<void> | void }) {
  const [cons, setCons] = useState<Connection[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connecting, setConnecting] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [ending, setEnding] = useState<Connection | null>(null);
  const [note, setNote] = useState("");
  const [cat, setCat] = useState<DataSource[]>([]);
  useEffect(() => { void loadCatalogue().then(setCat).catch(() => undefined); }, []);
  const load = async () => { try { setCons(await loadConnections()); } catch (e) { setError(e instanceof Error ? e.message : "The connections could not be loaded."); } };
  useEffect(() => { void load(); }, [versions]);
  useDataChanged(() => void load());
  const run = async (work: () => Promise<string | void>) => {
    setBusy(true); setError(""); setNotice("");
    try { const said = await work(); await onChanged(); await load(); if (said) setNotice(said); } catch (e) { setError(e instanceof Error ? e.message : "That did not work."); } finally { setBusy(false); }
  };
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const templates = items.filter((i) => (i.kind === "document_template" || i.kind === "form_template") && i.status === "active" && (!only || i.id === only.id));
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const onlyKind = only ? (((only.working_content ?? versionInUse(versions, only.id)?.content ?? versions.find((v) => v.item_id === only.id)?.content) as TemplateContent | undefined)?.form_kind) : undefined;
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const workflows = WORKFLOWS.filter((w) => !only || cons?.some((c) => c.active && c.workflow === w.id && c.item_id === only.id) || (onlyKind ? w.id === onlyKind : true));
  // one workflow's full card: its connection, versions, warnings and actions (in a form's drawer, and in the workflow drawer)
  const facts = (w: (typeof WORKFLOWS)[number]) => {
    const con = cons?.find((c) => c.active && c.workflow === w.id);
    const target = con ? connectionTarget(con, versions) : null;
    const it = con ? items.find((i) => i.id === con.item_id) : null;
    const c = target?.content as TemplateContent | undefined;
    const problems = it && c ? workflowProblems(it, c, w.id, items, versions, cat) : [];
    // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): a workflow's status and next step come from its live connection and versions; display only.
    const state = !con ? "Using the existing system form or document" : con.last_error ? "Activation failed" : !target ? "No published version" : problems.length ? "Warnings to review" : target.id !== con.applied_version ? "Update available" : "Up to date";
    // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): the one next step shown for a workflow; display only.
    const next = !con ? "Import or select in Studio" : con.last_error ? "Retry activation" : !target ? "Publish a version" : problems.length ? "Review warnings" : target.id !== con.applied_version ? "Activate the update" : "View";
    return { con, target, it, problems, state, next, applied: con?.applied_version ? versions.find((v) => v.id === con.applied_version) : null, latest: con ? versionInUse(versions, con.item_id) : undefined };
  };
  const card = (w: (typeof WORKFLOWS)[number]) => {
      const con = cons?.find((c) => c.active && c.workflow === w.id);
      const target = con ? connectionTarget(con, versions) : null;
      const applied = con?.applied_version ? versions.find((v) => v.id === con.applied_version) : null;
      const it = con ? items.find((i) => i.id === con.item_id) : null;
      const latest = con ? versionInUse(versions, con.item_id) : undefined;
      const c = target?.content as TemplateContent | undefined;
      const problems = it && c ? workflowProblems(it, c, w.id, items, versions, cat) : [];
      const state = !con ? "Not connected" : !target ? "No published version" : problems.length ? "Missing mappings" : target.id !== con.applied_version ? "Update available" : "Up to date";
      const elsewhere = con ? (cons ?? []).filter((x) => x.active && x.item_id === con.item_id && x.workflow !== w.id).map((x) => WORKFLOWS.find((y) => y.id === x.workflow)?.label ?? x.workflow) : [];
      const history = (cons ?? []).filter((c) => c.workflow === w.id && !c.active);
      return <div key={w.id} className="rounded-md border border-background-200 px-4 py-3" data-testid={`studio-workflow-${w.id}`}>
        {/* WORKFLOW-WORDS (owner 2026-12-29: "fix it properly"): what the workflow uses now, in business words, then the two ways to manage it in Studio, one per line */}
        {/* // rule-policy: technical studio-workflows 2026-12-29 owner (STUDIO-WORKFLOWS): a workflow shows what it uses now and its two choices in plain words; display and steps only. */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="font-semibold text-foreground-900">{w.label}</p><p className="text-sm text-foreground-600">{w.detail}</p></div>
            <span className="whitespace-nowrap rounded-full bg-background-100 px-2 py-0.5 text-xs text-foreground-700" data-testid="studio-workflow-kind">{isQuestionForm(w.id) || w.id === "application_form" ? "Interactive online form" : "Generated document (PDF)"}</span></div>
          {/* // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step. */}
          <p className="text-sm" data-testid={con ? "studio-workflow-now" : "studio-workflow-status"}>Now: <strong>{con ? "Using Document Studio" : `Using the existing system ${isQuestionForm(w.id) || w.id === "application_form" ? "form" : "document"}`}</strong>{con ? null : <span className="text-foreground-600"> (not managed in Document Studio yet)</span>}</p>
          {con ? <div className="flex justify-end"><Button size="sm" variant="outline" disabled={busy} title={only && con.item_id !== only.id ? "Puts this form in the place of the one connected now" : undefined} onClick={() => setConnecting(w.id)}>Change</Button></div>
            : <div className="grid gap-2 sm:grid-cols-2">
              {only ? null : <div className="flex flex-col justify-between gap-2 rounded-md border border-background-200 p-3"><div><p className="text-sm font-medium text-foreground-900">Import the existing {w.label}</p>
                <p className="text-xs text-foreground-600">Copies {isQuestionForm(w.id) || w.id === "application_form" ? "its current questions" : "its current wording, header and footer"} into Document Studio as a draft. Nothing in the workflow changes until you publish it and use it here.</p></div>
                {/* // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step. */}
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { const r = await importWorkflowTemplate(w.id); onOpen(r.template); if (r.existing) return `The ${w.label} is already in Document Studio: nothing was made again.`; if (isQuestionForm(w.id)) return `The questions of the current ${w.label} are in Document Studio as a draft. Nothing else in the form changes. Publish it, then connect it here.`; return `The current ${w.label} is in Document Studio: its header, footer and body are published parts, and the document (a draft) has a variable for each field it prints. Review it, send it for approval, then connect it here.`; })}
                  data-testid={w.id === "application_form" ? "studio-import-application" : `studio-import-${w.id}`}>Import existing {isQuestionForm(w.id) || w.id === "application_form" ? "form" : "document"}</Button></div>}
              {templates.length ? <div className="sm:col-span-2"><ConnectDrawer inline workflow={w.id} items={items} cat={cat} templates={templates} versions={versions} current={null} onClose={() => undefined} onDone={(msg) => void run(async () => msg)} /></div>
                : <p className="rounded-md border border-dashed border-background-300 p-3 text-xs text-foreground-600">Nothing published in Document Studio fits the {w.label} yet: import the existing one, or make one, and publish it.</p>}
            </div>}
        </div>
        {/* // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value. */}
        {con?.last_error ? <p role="alert" className="mt-3 rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-900" data-testid="studio-workflow-failed">Published, but not in use yet: {con.last_error} ({when(con.last_error_at ?? null)}). {applied ? `Version ${numberOf(applied)} is still in use.` : "The workflow still uses its earlier document."} Try again below: it is safe to repeat.</p> : null}
        {con ? <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <p>Document: <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(con.item_id)}>{it?.name}</button></p>
          {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
          <p>Status: <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state === "Up to date" ? "bg-green-100 text-green-800" : state === "Update available" ? "bg-sky-100 text-sky-900" : "bg-red-100 text-red-800"}`} data-testid="studio-workflow-status">{state}</span></p>
          <p>Version in use: {applied ? <button type="button" className="font-mono text-primary-700 hover:underline" onClick={() => onOpen(con.item_id, applied.id)}>{numberOf(applied)}</button> : "not yet"}{con.applied_target?.version ? <span className="text-foreground-500"> · since {when(con.applied_at)}</span> : null}</p>
          {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
          <p>Latest version: {latest ? <button type="button" className="font-mono text-primary-700 hover:underline" onClick={() => onOpen(con.item_id, latest.id)}>{numberOf(latest)}</button> : "none"} <span className="text-foreground-500">({con.policy === "pinned" ? `fixed to ${target ? numberOf(target) : "?"}` : "follows the version in use"})</span></p>
          {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
          <p className="sm:col-span-2" data-testid="studio-workflow-variables">Required variables: {(c?.variables ?? []).filter((v) => v.required !== false).map((v) => v.label).join(", ") || "none"}</p>
          <p className="sm:col-span-2">Where used: {w.detail}{elsewhere.length ? ` Also in: ${elsewhere.join(", ")}.` : ""}</p>
          {problems.length ? <div className="rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-900 sm:col-span-2" data-testid="studio-workflow-missing"><p className="font-semibold">Missing mappings</p><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}
          <div className="flex flex-wrap gap-2">
            {target && target.id !== con.applied_version ? <Button size="sm" disabled={busy || problems.length > 0} title={problems.length ? "Finish the missing mappings in the document first" : undefined} onClick={() => void run(async () => { const r = await applyConnection(con, items, versions); return `The ${w.label} now ${isQuestionForm(w.id) ? "asks" : "prints"} ${numberOf(target)} (its version ${r.template_version}). Documents already made keep the version they were made with.`; })} data-testid="studio-apply">Put {numberOf(target)} into the workflow</Button>
              : <span className="text-xs text-green-800"><i className="ri-check-line" aria-hidden="true" /> Up to date</span>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEnding(con); setNote(""); }}>End the connection</Button>
          </div>
        </div> : null}
        {history.length ? <details className="mt-3 text-xs text-foreground-600"><summary className="cursor-pointer">Earlier connections ({history.length})</summary>
          <ul className="mt-1 space-y-1">{history.map((h) => <li key={h.id}>{items.find((i) => i.id === h.item_id)?.name} · {when(h.created_at)} to {when(h.ended_at)}{h.ended_note ? ` · ${h.ended_note}` : ""}</li>)}</ul></details> : null}
      </div>;
  };
  return <Card className="space-y-4 p-5" data-testid="studio-workflows">
    {only ? null : <div><h2 className="font-heading text-base font-bold">Workflow connections</h2>
      {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only. */}
      <p className="text-sm text-foreground-600">Which Studio form or document each workflow uses: approved updates automatically, or one selected version. Documents already made keep the version they were made from.</p></div>}
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    {notice ? <p role="status" className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
    {only ? workflows.map(card) : <WorkflowTable workflows={workflows} facts={facts} items={items} versions={versions} onPick={setDetail} />}
    {detail && !only ? <Modal open title={WORKFLOWS.find((w) => w.id === detail)?.label ?? "Workflow"} onClose={() => setDetail(null)} width="max-w-3xl">{card(WORKFLOWS.find((w) => w.id === detail)!)}</Modal> : null}
    {only ? null : <div className="rounded-md border border-dashed border-background-300 p-3 text-xs text-foreground-600">
      <p className="font-semibold text-foreground-700">Other documents</p>
      <p>Offer letters, agreements, HR letters and the other templates of Documents & Signatures keep working as they are. Documents made from Studio templates are listed under Issued documents.</p>
    </div>}
    {connecting ? <ConnectDrawer workflow={connecting} items={items} cat={cat} templates={templates} versions={versions} current={cons?.find((c) => c.active && c.workflow === connecting) ?? null} onClose={() => setConnecting(null)}
      onDone={(msg) => { setConnecting(null); void run(async () => msg); }} /> : null}
    {ending ? <Modal open title="End the connection" onClose={() => setEnding(null)} width="max-w-lg"
      footer={<><Button variant="outline" onClick={() => setEnding(null)}>Cancel</Button><Button disabled={busy || note.trim().length < 3} title={note.trim().length < 3 ? "Say why first" : undefined} onClick={() => { const c = ending; setEnding(null); void run(async () => { await studioDocs("disconnect", { connection: c.id, note }); return "The connection has ended. The workflow keeps the version it was given last."; }); }}>End it</Button></>}>
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): ending a connection needs a reason of at least 3 characters; no configurable value. */}
      <label className="block text-sm">Why<textarea className={FIELD} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="mt-2 text-xs text-foreground-600">The workflow keeps printing the version it was given last; later publications of the template no longer reach it.</p>
    </Modal> : null}
  </Card>;
}

/** What stops a document from working in a workflow: details without a variable, and what that workflow cannot fill in. */
function workflowProblems(it: StudioItem, c: TemplateContent, workflow: string, items: StudioItem[], versions: StudioVersion[], cat: DataSource[]): string[] {
  if (!cat.length) return [];
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  if ((c.form || isQuestionForm(workflow)) && c.form_kind !== workflow) return ["The questions of this form belong to another kind of form."];
  const out = templateProblems(it.kind, c, items, versions, cat).filter((p) => p.level === "error").map((p) => p.text);
  if (!isQuestionForm(workflow)) try { applicationFormParts(c, versions, c.title || it.name, workflow); } catch (e) { out.push(e instanceof Error ? e.message : "The workflow cannot print it."); }
  return [...new Set(out)];
}

function ConnectDrawer({ workflow, items, cat, templates, versions, current, onClose, onDone, inline }: { /** WORKFLOW-WIZARD: shown in place, as numbered steps with the preview */ inline?: boolean; workflow: string; items: StudioItem[]; cat: DataSource[]; templates: StudioItem[]; versions: StudioVersion[]; current: Connection | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [item, setItem] = useState(templates.length === 1 ? templates[0].id : current?.item_id ?? "");
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const [policy, setPolicy] = useState<"latest" | "pinned">(current?.policy ?? "latest");
  const [version, setVersion] = useState(current?.pinned_version ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pub = versions.filter((v) => v.item_id === item && v.state === "published").sort(byNumber);
  const label = WORKFLOWS.find((w) => w.id === workflow)?.label ?? workflow;
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const chosen = policy === "pinned" ? versions.find((v) => v.id === version) : versionInUse(versions, item); const it = templates.find((x) => x.id === item);
  const problems = it && chosen ? workflowProblems(it, chosen.content as TemplateContent, workflow, items, versions, cat) : [];
  const go = async () => {
    setBusy(true); setError("");
    try {
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      const con = await studioDocs<Connection>("connect", { workflow, item, policy, version: policy === "pinned" ? version : undefined });
      const data = await loadStudio();
      const r = await applyConnection(con, data.items, data.versions);
      onDone(`Connected. The ${label} now prints this template (its version ${r.template_version}). Documents already made keep the version they were made with.`);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be connected."); } finally { setBusy(false); }
  };
  const isFormFlow = isQuestionForm(workflow) || workflow === "application_form";
  // WORKFLOW-WIZARD (owner 2026-12-29: "no need to ask user to click, build the UI wizard, show how it will be"): in a workflow's drawer the
  // steps are shown at once: the form, the version, how it will look, then one button that puts it in use.
  // rule-policy: technical studio-workflows 2026-12-29 owner (STUDIO-WORKFLOWS): connecting a workflow shows its steps and a preview before anything changes; the server checks it.
  if (inline) return <div className="space-y-3 rounded-md border border-background-200 p-3" data-testid="studio-connect-wizard">
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    <ol className="space-y-3 text-sm">
      <li><p className="font-medium text-foreground-900">1. Pick the Studio {isFormFlow ? "form" : "document"}</p>
        <select className={FIELD} value={item} onChange={(e) => { setItem(e.target.value); setVersion(""); }} data-testid="studio-connect-template"><option value="">Pick one…</option>{templates.map((t) => <option key={t.id} value={t.id} disabled={!versions.some((v) => v.item_id === t.id && v.state === "published")}>{t.name}{versions.some((v) => v.item_id === t.id && v.state === "published") ? "" : " (not published yet)"}</option>)}</select></li>
      <li><p className="font-medium text-foreground-900">2. Which version</p>
        {/* // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step. */}
        <label className="flex items-center gap-2"><input type="radio" checked={policy === "latest"} onChange={() => setPolicy("latest")} />Always the latest approved version</label>
        {/* // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step. */}
        <label className="flex items-center gap-2"><input type="radio" checked={policy === "pinned"} onChange={() => setPolicy("pinned")} />Keep one version</label>
        {/* // rule-policy: technical studio-tidy 2026-12-29 owner (FORM-STEPS): Document Studio forms, publishing and workflow screens; display only, the server checks each step. */}
        {policy === "pinned" ? <select className={FIELD} value={version} onChange={(e) => setVersion(e.target.value)}><option value="">Pick the version…</option>{pub.map((v) => <option key={v.id} value={v.id}>{numberOf(v)}</option>)}</select> : null}</li>
      <li><p className="font-medium text-foreground-900">3. How it will look</p>
        {it && chosen ? <><p className="text-xs text-foreground-600">Now: the existing system {isFormFlow ? "form" : "document"} · After: <strong>{it.name} {numberOf(chosen)}</strong></p>
          {isFormFlow ? <FormPreviewTab item={it} content={chosen.content as TemplateContent} items={items} versions={versions} /> : <p className="text-xs text-foreground-600">Open {it.name} to see its pages: it prints on the letterhead it links.</p>}</>
          : <p className="text-xs text-foreground-500">Pick a published {isFormFlow ? "form" : "document"} to see it here.</p>}
        {problems.length ? <div className="mt-2 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-900" data-testid="studio-connect-problems"><p className="font-semibold">Finish these in the {isFormFlow ? "form" : "document"} first</p><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}</li>
      <li><p className="font-medium text-foreground-900">4. Use it</p>
        <Button size="sm" disabled={busy || !item || !chosen || problems.length > 0} title={!item ? "Pick the form or document" : !chosen ? "Pick the version" : problems.length ? "Finish the items above first" : `The ${label} uses it from now on; what was already made keeps its version`} onClick={() => void go()} data-testid="studio-connect-go">{busy ? "Putting it in use…" : `Use it for the ${label}`}</Button></li>
    </ol></div>;
  return <Modal open title={`Use a Studio ${isFormFlow ? "form" : "document"} for the ${label}`} onClose={onClose} width="max-w-xl"
    /* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !item || !chosen || problems.length > 0} title={!item ? "Pick the form or document" : !pub.length ? "Publish it first" : !chosen ? "Pick the version" : problems.length ? "Finish the missing mappings first" : undefined} onClick={() => void go()} data-testid="studio-connect-confirm">{busy ? "Activating…" : `Activate selected ${isQuestionForm(workflow) || workflow === "application_form" ? "form" : "document"}`}</Button></>}>
    <div className="space-y-3">
      {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
      <label className="block text-sm">{isQuestionForm(workflow) || workflow === "application_form" ? "Form" : "Document"}<select className={FIELD} value={item} onChange={(e) => { setItem(e.target.value); setVersion(""); }} data-testid="studio-connect-template">
        <option value="">Pick one…</option>{templates.map((t) => <option key={t.id} value={t.id} disabled={!versions.some((v) => v.item_id === t.id && v.state === "published")}>{t.name}{versions.some((v) => v.item_id === t.id && v.state === "published") ? "" : " (not published yet)"}</option>)}</select></label>
      <fieldset className="space-y-1 text-sm"><legend className="font-medium">Which version</legend>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <label className="flex items-center gap-2"><input type="radio" checked={policy === "latest"} onChange={() => setPolicy("latest")} />Automatically use approved updates (each newly approved version goes into the workflow)</label>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        <label className="flex items-center gap-2"><input type="radio" checked={policy === "pinned"} onChange={() => setPolicy("pinned")} />Keep using a selected version</label>
        {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
        {policy === "pinned" ? <select className={FIELD} value={version} onChange={(e) => setVersion(e.target.value)}><option value="">Pick the version…</option>{pub.map((v) => <option key={v.id} value={v.id}>{numberOf(v)}</option>)}</select> : null}
      </fieldset>
      {problems.length ? <div className="rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-900" data-testid="studio-connect-problems"><p className="font-semibold">Finish these in the document first</p><ul className="list-disc pl-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div> : null}
      <p className="text-xs text-foreground-600">The workflow's own checks still apply: the form must keep the fields the workflow needs (course, intake, date of birth, email, answers, declarations, signatures), and only the application form's own fields, fixed values and page numbers can be printed.</p>
    </div>
  </Modal>;
}

/** Make a document from a published template: for an application (its values filled in) or with details typed in. */
export function GenerateDrawer({ items, versions, templateId, reissue, onClose, onDone }: {
  items: StudioItem[]; versions: StudioVersion[]; templateId?: string; reissue?: Issued; onClose: () => void; onDone: (msg: string) => void;
}) {
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const templates = items.filter((i) => TEMPLATE_KINDS.includes(i.kind) && i.status === "active" && versions.some((v) => v.item_id === i.id && v.state === "published"));
  const [item, setItem] = useState(reissue?.item_id ?? templateId ?? templates[0]?.id ?? "");
  const pub = versions.filter((v) => v.item_id === item && v.state === "published" && Date.parse(v.effective_from ?? "") <= Date.now()).sort(byNumber);
  const version = pub[0];
  const content = useMemo(() => (version?.content ?? {}) as TemplateContent, [version]);
  const [subject, setSubject] = useState<"application" | "staff" | "manual">(reissue?.subject_kind === "application" ? "application" : reissue?.subject_kind === "staff" ? "staff" : "manual");
  // STUDIO-VALUES: a staff member as the subject (their details come from the staff and employment records)
  const [staff, setStaff] = useState<{ id: string; name: string } | null>(reissue?.subject_kind === "staff" && reissue.subject_id ? { id: reissue.subject_id, name: reissue.subject_label } : null);
  const [staffFound, setStaffFound] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const [filled, setFilled] = useState<string[]>([]);
  // one id per open dialog: pressing the button twice makes one document
  const [requestId] = useState(() => crypto.randomUUID());
  // STUDIO-REMAINING: sections that follow a Business rule get the rule's value
  useEffect(() => {
    if (!(content.variables ?? []).some((v) => v.source.kind === "record" && v.source.field?.startsWith("rule."))) return;
    void supabase.rpc("studio_rule_values").then(({ data }) => {
      const vals = (data ?? {}) as Record<string, string>;
      setGiven((g) => ({ ...Object.fromEntries((content.variables ?? []).filter((v) => v.source.kind === "record" && v.source.field && vals[v.source.field] !== undefined).map((v) => [v.key, vals[v.source.field!]])), ...g }));
    });
  }, [content]);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Array<{ id: string; reference: string | null }>>([]);
  const [application, setApplication] = useState<{ id: string; reference: string } | null>(reissue?.subject_id ? { id: reissue.subject_id, reference: reissue.subject_label } : null);
  const [given, setGiven] = useState<Record<string, string>>(reissue?.values ?? {});
  const [label, setLabel] = useState(reissue?.subject_label ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cons, setCons] = useState<Connection[]>([]);
  useEffect(() => { void loadConnections().then(setCons).catch(() => undefined); }, []);
  const workflow = cons.find((c) => c.active && c.item_id === item)?.workflow;
  useEffect(() => {
    if (subject !== "application" || search.trim().length < 3) { setFound([]); return; }
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    const t = setTimeout(() => { void supabase.from("enrollment_applications").select("id, reference").ilike("reference", `%${search.trim()}%`).limit(10).then(({ data }) => setFound((data ?? []) as Array<{ id: string; reference: string | null }>)); }, 300);
    return () => clearTimeout(t);
  }, [search, subject]);
  useEffect(() => {
    if (subject !== "staff" || search.trim().length < 2) { setStaffFound([]); return; }
    const t = setTimeout(() => { void signingAdmin<typeof staffFound>("subject_search", null, { type: "employee", query: search.trim() }).then(setStaffFound).catch(() => setStaffFound([])); }, 300);
    return () => clearTimeout(t);
  }, [search, subject]);
  // the record's values fill every "From the record" variable (fees and payment plans as the Letter of Offer calculates them)
  // rule-policy: technical studio-values 2026-12-26 owner (STUDIO-VALUES): a document's values come from the record (fixed rules STUDIO-VALUES); no configurable value.
  useEffect(() => {
    const who = subject === "application" && application ? { kind: "application", id: application.id, label: application.reference } : subject === "staff" && staff ? { kind: "staff", id: staff.id, label: staff.name } : null;
    if (!who || reissue) return;
    void supabase.rpc("studio_values", { p_kind: who.kind, p_id: who.id }).then(({ data, error: bad }) => {
      if (bad) { setError(bad.message || "The record's details could not be read."); return; }
      const vals = (data ?? {}) as Record<string, string>;
      const next: Record<string, string> = {};
      for (const v of content.variables ?? []) if (v.source.kind === "record" && v.source.field && vals[v.source.field]) next[v.key] = String(vals[v.source.field]);
      setGiven((g) => ({ ...Object.fromEntries(Object.entries(g).filter(([k]) => !(k in next))), ...next }));
      setFilled(Object.keys(next));
      setLabel(who.label);
    });
  }, [application, staff, item]); // eslint-disable-line react-hooks/exhaustive-deps
  const typed = (content.variables ?? []).filter((v) => v.source.kind === "manual" || v.source.kind === "form" || (v.source.kind === "record" && !(workflow === "application_form" && subject === "application")));
  const missing = useMemo(() => (version ? resolveValues(content, given, { versionNumber: numberOf(version) }).missing : []), [content, given, version]);
  const appFormDirect = workflow === "application_form" && subject === "application";
  const go = async () => {
    const it = items.find((i) => i.id === item);
    if (!it || !version) return;
    setBusy(true); setError("");
    try {
      const r = await issueDocument({ item: it, version, items, versions, given, subject: subject === "application" && application ? { kind: "application", id: application.id, label: application.reference } : subject === "staff" && staff ? { kind: "staff", id: staff.id, label: staff.name } : { kind: "manual", label: label || "Typed in" }, reissueOf: reissue?.id, note, workflow, requestId });
      onDone(`${r.title} was made from ${it.name} ${numberOf(version)} and kept under Issued documents.`);
    } catch (e) { setError(e instanceof Error ? e.message : "The document could not be made."); } finally { setBusy(false); }
  };
  return <Modal open title={reissue ? "Reissue a document" : "Generate a document"} onClose={onClose} width="max-w-2xl"
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !version || (subject === "application" && !application) || (subject === "staff" && !staff) || (!appFormDirect && missing.length > 0) || (!!reissue && note.trim().length < 3)}
      title={!version ? "The template has no published version in effect" : subject === "application" && !application ? "Pick the application" : subject === "staff" && !staff ? "Pick the staff member" : !appFormDirect && missing.length ? `Fill in: ${missing.join(", ")}` : reissue && note.trim().length < 3 ? "Say why it is reissued" : undefined}
      onClick={() => void go()} data-testid="studio-generate-confirm">{busy ? "Making…" : reissue ? "Reissue" : "Make the document"}</Button></>}>
    <div className="space-y-3" data-testid="studio-generate">
      {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
      <label className="block text-sm">{isQuestionForm(workflow) || workflow === "application_form" ? "Form" : "Document"}<select className={FIELD} value={item} disabled={!!reissue} onChange={(e) => { setItem(e.target.value); setGiven({}); }} data-testid="studio-generate-template">
        {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({KIND_LABEL[t.kind].one.toLowerCase()})</option>)}</select></label>
      {version ? <p className="text-xs text-foreground-600">Version {numberOf(version)} (the latest published version in effect) is used, and recorded with the document.{workflow ? ` Connected to the ${WORKFLOWS.find((w) => w.id === workflow)?.label}.` : ""}</p> : <p className="text-xs text-amber-900">This template has no published version in effect yet.</p>}
      <fieldset className="flex gap-4 text-sm"><legend className="sr-only">For</legend>
        <label className="flex items-center gap-2"><input type="radio" checked={subject === "application"} disabled={!!reissue} onChange={() => setSubject("application")} />For an application</label>
        <label className="flex items-center gap-2"><input type="radio" checked={subject === "staff"} disabled={!!reissue} onChange={() => { setSubject("staff"); setApplication(null); setSearch(""); }} data-testid="studio-generate-staff" />For a staff member</label>
        <label className="flex items-center gap-2"><input type="radio" checked={subject === "manual"} disabled={!!reissue} onChange={() => { setSubject("manual"); setApplication(null); setStaff(null); }} />Type the details in</label>
      </fieldset>
      {subject === "application" ? <div className="space-y-1">
        {application ? <p className="text-sm">Application <strong>{application.reference}</strong>{!reissue ? <button type="button" className="ml-2 text-xs text-primary-700 underline" onClick={() => setApplication(null)}>Change</button> : null}</p> : <>
          <input className={FIELD} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Application reference (3 characters or more)" data-testid="studio-generate-search" />
          <ul className="divide-y divide-background-100 rounded border border-background-200">{found.map((a) => <li key={a.id}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-background-50" onClick={() => setApplication({ id: a.id, reference: a.reference ?? a.id })}>{a.reference ?? a.id}</button></li>)}</ul>
        </>}
        {appFormDirect ? <p className="text-xs text-foreground-600">Printed with the application form's own renderer: the answers, declarations and signatures exactly as the student gave them.</p> : null}
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
      </div> : subject === "staff" ? <div className="space-y-1">
        {staff ? <p className="text-sm">Staff member <strong>{staff.name}</strong>{!reissue ? <button type="button" className="ml-2 text-xs text-primary-700 underline" onClick={() => setStaff(null)}>Change</button> : null}</p> : <>
          <input className={FIELD} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Staff name or email (2 characters or more)" data-testid="studio-generate-staff-search" />
          <ul className="divide-y divide-background-100 rounded border border-background-200">{staffFound.map((p) => <li key={p.id}><button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-background-50" onClick={() => setStaff({ id: p.id, name: p.name })}>{p.name} <span className="text-xs text-foreground-500">{p.email}</span></button></li>)}</ul>
        </>}
      </div> : <label className="block text-sm">Who or what it is for<input className={FIELD} value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Asha Patel" /></label>}
      {filled.length ? <p className="rounded-md border border-green-300 bg-green-50 p-2 text-xs text-green-900" data-testid="studio-generate-filled">{filled.length} detail{filled.length === 1 ? " was" : "s were"} filled in from the record. Check them below; anything you change here applies to this document only.</p> : null}
      {typed.length ? <div className="space-y-2"><p className="text-sm font-medium">Details</p>
        {typed.map((v) => <label key={v.id} className="block text-xs text-foreground-700">{v.label}{v.missing === "block" || !v.missing ? " *" : ""}
          {v.type === "rich_text" || v.type === "table" || v.type === "list" ? <textarea className={FIELD} rows={3} value={given[v.key] ?? ""} onChange={(e) => setGiven({ ...given, [v.key]: e.target.value })} placeholder={v.type === "list" ? "One per line" : v.type === "table" ? 'e.g. [{"code":"BSB50120","name":"Diploma"}]' : ""} />
            : v.type === "boolean" ? <select className={FIELD} value={given[v.key] ?? ""} onChange={(e) => setGiven({ ...given, [v.key]: e.target.value })}><option value="">Not set</option><option value="true">Yes</option><option value="false">No</option></select>
              : <input className={FIELD} type={v.type === "date" ? "date" : v.type === "number" || v.type === "currency" ? "number" : "text"} value={given[v.key] ?? ""} onChange={(e) => setGiven({ ...given, [v.key]: e.target.value })} />}
        </label>)}</div> : null}
      {!appFormDirect && missing.length ? <p className="text-xs text-amber-900">Still needed: {missing.join(", ")}.</p> : null}
      {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a reissue needs a reason of at least 3 characters; no configurable value. */}
      {reissue ? <label className="block text-sm">Why it is reissued<textarea className={FIELD} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label> : null}
    </div>
  </Modal>;
}

export function IssuedDocuments({ items, versions }: { items: StudioItem[]; versions: StudioVersion[] }) {
  const [rows, setRows] = useState<Issued[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<Issued | null>(null);
  const [making, setMaking] = useState<{ reissue?: Issued } | null>(null);
  // the compliance matrix kept when the document's version was published
  const [snapshot, setSnapshot] = useState<MatrixRow[] | null>(null);
  useEffect(() => {
    setSnapshot(null);
    if (!open) return;
    void supabase.from("studio_compliance_snapshots").select("matrix").eq("version_id", open.version_id).maybeSingle().then(({ data }) => setSnapshot(((data?.matrix ?? []) as MatrixRow[])));
  }, [open]);
  const [q, setQ] = useState("");
  const load = async () => { try { setRows(await loadIssued()); } catch (e) { setError(e instanceof Error ? e.message : "The issued documents could not be loaded."); } };
  useEffect(() => { void load(); }, []);
  useDataChanged(() => void load());
  const view = async (r: Issued) => { try { window.open(await issuedUrl(r.file_path), "_blank", "noopener"); } catch (e) { setError(e instanceof Error ? e.message : "The file could not be opened."); } };
  const name = (id: string) => items.find((i) => i.id === id)?.name ?? "";
  const num = (id: string) => { const v = versions.find((x) => x.id === id); return v ? numberOf(v) : ""; };
  const shown = (rows ?? []).filter((r) => !q.trim() || `${r.title} ${r.subject_label} ${name(r.item_id)}`.toLowerCase().includes(q.trim().toLowerCase()));
  return <Card className="space-y-3 p-5" data-testid="studio-issued">
    <HowTo testId="studio-issued-help" items={[{ name: "Generate a document", does: "Makes a document from a published template with the values you fill in." },
      { name: "Open / Open the file", does: "Shows the document exactly as it was made." },
      { name: "Details", does: "Lists the template and component versions and the values it was made from." },
      { name: "Reissue", does: "Makes a corrected new document linked to the old one; the old one never changes." }]} />
    <div className="flex flex-wrap items-center gap-3"><h2 className="flex-1 font-heading text-base font-bold">Issued documents</h2>
      <input type="search" className="w-56 rounded-md border border-background-300 px-3 py-1.5 text-sm" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      <Button size="sm" icon="ri-add-line" disabled={!items.some((i) => TEMPLATE_KINDS.includes(i.kind) && versions.some((v) => v.item_id === i.id && v.state === "published"))} title="Publish a template first" onClick={() => setMaking({})} data-testid="studio-generate">Generate a document</Button></div>
    <p className="text-sm text-foreground-600">Every document made from a Document Studio template, with the exact template and component versions and the values it was made from. A document is never changed: a correction is a reissue, linked to the one it replaces.</p>
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
    {notice ? <p role="status" className="rounded-md border border-green-200 bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
    {!rows ? <p className="text-sm text-foreground-500">Loading…</p> : shown.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-issued-list">
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Document</th><th className="px-3 py-2">For</th><th className="px-3 py-2">Template version</th><th className="px-3 py-2">Made</th><th className="px-3 py-2" /></tr></thead>
      <tbody className="divide-y divide-background-200">{shown.map((r) => { const replaced = (rows ?? []).some((x) => x.reissue_of === r.id);
        return <tr key={r.id} className={replaced ? "text-foreground-400" : ""}>
          <td className="px-3 py-2"><span className="font-medium">{r.title}</span>{r.reissue_of ? <span className="ml-1 rounded bg-sky-100 px-1 text-xs text-sky-900">Reissue</span> : null}{replaced ? <span className="ml-1 rounded bg-background-100 px-1 text-xs">Replaced</span> : null}</td>
          <td className="px-3 py-2">{r.subject_label}</td>
          <td className="px-3 py-2">{name(r.item_id)} <span className="font-mono">{num(r.version_id)}</span></td>
          <td className="px-3 py-2 text-foreground-600">{when(r.issued_at)}</td>
          <td className="whitespace-nowrap px-3 py-2 text-right"><button type="button" className="text-primary-700 hover:underline" onClick={() => void view(r)}>Open</button> · <button type="button" className="text-primary-700 hover:underline" onClick={() => setOpen(r)}>Details</button> · <button type="button" className="text-primary-700 hover:underline" onClick={() => setMaking({ reissue: r })}>Reissue</button></td>
        </tr>; })}</tbody></table></div> : <p className="text-sm text-foreground-500">{q ? "Nothing matches the search." : "No documents issued yet: use Generate a document."}</p>}
    {open ? <Modal open title={open.title} onClose={() => setOpen(null)} width="max-w-2xl" footer={<><Button variant="outline" onClick={() => setOpen(null)}>Close</Button><Button onClick={() => void view(open)}>Open the file</Button></>}>
      <div className="space-y-3 text-sm" data-testid="studio-issued-detail">
        <p>Made {when(open.issued_at)} for {open.subject_label || "—"} from <strong>{name(open.item_id)}</strong> <span className="font-mono">{num(open.version_id)}</span>{open.workflow ? ` (${WORKFLOWS.find((w) => w.id === open.workflow)?.label})` : ""}.</p>
        {open.note ? <p>Reason: {open.note}</p> : null}
        <p className="break-all text-xs text-foreground-500">File fingerprint (SHA-256): {open.file_sha256} · {Math.max(1, Math.round(open.file_size / 1024))} KB</p>
        <div><p className="font-semibold">Exact versions used</p><ul className="list-disc pl-5">{open.parts.map((p, i) => <li key={i}>{p.role}: {p.name} <span className="font-mono">{p.number}</span></li>)}{!open.parts.length ? <li>Only the template itself</li> : null}</ul></div>
        {/* // rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the compliance record a version was approved with, shown as kept (fixed rules STUDIO-COMPLIANCE); display only. */}
        <div data-testid="studio-issued-compliance"><p className="font-semibold">Compliance record of this version</p>
          {snapshot === null ? <p className="text-xs text-foreground-500">Loading…</p> : snapshot.length ? <ul className="list-disc pl-5 text-xs">{snapshot.map((m, i) => <li key={i}>{m.title} ({m.source_title}, {m.clause_ref}, version {m.source_version_label}): <strong>{STATUS_LABEL[m.status]?.label ?? m.status}</strong>{m.row?.section ? `, section “${m.row.section}”` : ""}</li>)}</ul>
            // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
            : <p className="text-xs text-foreground-500">No regulatory requirement applied to this version when it was approved, so no record was kept.</p>}</div>
        <div><p className="font-semibold">Values</p><table className="w-full text-xs"><tbody>{Object.entries(open.values).map(([k, v]) => <tr key={k} className="border-b border-background-100"><td className="py-1 pr-2 font-mono">{k}</td><td className="py-1">{String(v)}</td></tr>)}</tbody></table></div>
      </div>
    </Modal> : null}
    {making ? <GenerateDrawer items={items} versions={versions} reissue={making.reissue} onClose={() => setMaking(null)} onDone={(msg) => { setMaking(null); setNotice(msg); void load(); }} /> : null}
  </Card>;
}

/* WORKFLOW-TABLE (owner 2026-12-29, spec "Complete and Simplify" section 9): every workflow SLIT has, as one searchable table with live
   counts; a row opens its drawer with the connection, versions, warnings and actions. The list of workflows is the shared WORKFLOWS. */
// rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): the department each workflow is listed under; display only.
const DEPARTMENT: Record<string, string> = {
  application_form: "Admissions", student_offer_letter: "Admissions", offer_letter: "Human Resources", staff_registration_form: "Human Resources",
  agency_agreement: "Education Agents", agent_application_form: "Education Agents", agent_agreement: "Education Agents", agent_referee_check_form: "Education Agents",
};
const deptOf = (id: string) => DEPARTMENT[id] ?? "Student Services";
type Facts = { con?: Connection; it?: StudioItem | null; state: string; next: string; applied?: StudioVersion | null; latest?: StudioVersion };

function WorkflowTable({ workflows, facts, items, versions, onPick }: { workflows: ReadonlyArray<(typeof WORKFLOWS)[number]>; facts: (w: (typeof WORKFLOWS)[number]) => Facts; items: StudioItem[]; versions: StudioVersion[]; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [show, setShow] = useState("");
  const rows = workflows.map((w) => ({ w, f: facts(w), dept: deptOf(w.id), kind: isQuestionForm(w.id) || w.id === "application_form" ? "Online form" : "Document" }));
  const n = (fn: (r: (typeof rows)[number]) => boolean) => rows.filter(fn).length;
  // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): the summary counts come from live connections and versions; display only.
  const waiting = items.filter((i) => (i.kind === "document_template" || i.kind === "form_template") && i.status === "active" && versions.some((v) => v.item_id === i.id && v.state === "in_review")).length;
  const counts: Array<[string, string, number]> = [["", "Workflows", rows.length], ["studio", "Using Document Studio", n((r) => !!r.f.con)], ["existing", "Using the existing system form or document", n((r) => !r.f.con)],
    ["errors", "With errors or warnings", n((r) => r.f.state === "Activation failed" || r.f.state === "Warnings to review")], ["updates", "Updates available", n((r) => r.f.state === "Update available")]];
  // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): filters for the workflow table; display only.
  const shown = rows.filter((r) => (!dept || r.dept === dept) && (!q || `${r.w.label} ${r.w.detail} ${r.f.it?.name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))
    && (!show || (show === "studio" ? !!r.f.con : show === "existing" ? !r.f.con : show === "updates" ? r.f.state === "Update available" : r.f.state === "Activation failed" || r.f.state === "Warnings to review")));
  const depts = [...new Set(rows.map((r) => r.dept))].sort();
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2" data-testid="workflow-counts">{counts.map(([id, label, c]) => <button key={label} type="button" onClick={() => setShow(id)}
      className={`rounded-md border px-3 py-1.5 text-left text-sm ${show === id ? "border-primary-500 bg-primary-50" : "border-background-200"}`}><strong className="block text-base">{c}</strong>{label}</button>)}
      {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only. */}
      {waiting ? <span className="self-center text-xs text-foreground-600">{waiting} form{waiting === 1 ? "" : "s"} or document{waiting === 1 ? "" : "s"} waiting for approval</span> : null}</div>
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" className="w-56 rounded-md border border-background-300 px-3 py-1.5 text-sm" placeholder="Search workflows…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="workflow-search" />
      <select className="rounded-md border border-background-300 px-2 py-1.5 text-sm" value={dept} onChange={(e) => setDept(e.target.value)} data-testid="workflow-dept"><option value="">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</select>
      <span className="text-xs text-foreground-500">{shown.length} of {rows.length}</span></div>
    <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-sm" data-testid="workflow-table">
      {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only. */}
      <thead className="bg-background-50 text-left text-xs uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Workflow</th><th className="px-3 py-2">Uses</th><th className="px-3 py-2">Version in use</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
      <tbody className="divide-y divide-background-200">{shown.map(({ w, f, dept: d, kind }) => <tr key={w.id} className="cursor-pointer hover:bg-background-50" onClick={() => onPick(w.id)} data-testid={`workflow-row-${w.id}`}>
        <td className="px-3 py-2"><span className="font-medium text-foreground-900">{w.label}</span><span className="block text-xs text-foreground-500">{d} · {kind}</span></td>
        <td className="px-3 py-2">{f.it ? f.it.name : <span className="text-foreground-500">The existing system form or document</span>}</td>
        {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): versions shown from the live connection; display only. */}
        <td className="px-3 py-2 font-mono text-xs">{f.applied ? numberOf(f.applied) : "–"}{f.latest && f.applied && f.latest.id !== f.applied.id ? <span className="block font-sans text-foreground-500">latest {numberOf(f.latest)}</span> : null}</td>
        {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): status colours; display only. */}
        <td className="px-3 py-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${f.state === "Up to date" ? "bg-green-100 text-green-800" : f.state === "Update available" ? "bg-sky-100 text-sky-900" : f.state === "Using the existing system form or document" ? "bg-background-100 text-foreground-700" : "bg-red-100 text-red-800"}`}>{f.state}</span></td>
        <td className="px-3 py-2 text-right"><Button size="sm" variant={f.next === "View" ? "outline" : undefined} onClick={(e) => { e.stopPropagation(); onPick(w.id); }}>{f.next}</Button></td>
      </tr>)}</tbody></table></div>
  </div>;
}
