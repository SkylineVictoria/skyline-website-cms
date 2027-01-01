import { brandText, rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { versionLabel } from "./documentFlows";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { supabase } from "@/pages/admin/lib/supabase";
import { usedVariables, type TemplateParts } from "@/lib/templateVariablesUsed";
import { agentDocOf, formSpecOf } from "@/lib/documentForms";
import { formPreview } from "@/lib/documentPreview";
import { currentFields, describeChange, readForm, sampleAnswer } from "../../../../../supabase/functions/_shared/document-form";
import { pdfBytes, signingAction, signingAdmin, type SigningTemplate } from "@/lib/signingApi";

// DOCUMENT-VERSIONS (owner 2026-12-24: "lets finish whole versioning"): every saved version of a document, newest first.
// Each can be previewed, its file downloaded, and compared with the current one (what it fills that the current one
// does not, and the other way round). Restore saves that version again as a new version: nothing is overwritten.
// rule-policy: technical document-versions 2026-12-24 owner (DOCUMENT-VERSIONS): version history display; no configurable value.

interface WhereUsed {
  connections: { kind: string; label: string }[];
  made: { requests: number; signed: number; byVersion: { version: number; n: number }[]; staffOffers: number; studentOffers: number; applicationForms: number; lastUsedAt: string | null };
}
const usageLine = (u: WhereUsed) => {
  const parts = [
    u.made.requests ? `${u.made.requests} signing request${u.made.requests === 1 ? "" : "s"} (${u.made.signed} signed)` : "",
    u.made.staffOffers ? `${u.made.staffOffers} staff offer letter${u.made.staffOffers === 1 ? "" : "s"}` : "",
    u.made.studentOffers ? `${u.made.studentOffers} student offer letter${u.made.studentOffers === 1 ? "" : "s"}` : "",
    u.made.applicationForms ? `${u.made.applicationForms} application form${u.made.applicationForms === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const before = u.made.byVersion.find((b) => b.version === 0)?.n ?? 0;
  return parts.length ? `Made from it: ${parts.join(", ")}${u.made.lastUsedAt ? `; last ${new Date(u.made.lastUsedAt).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() })}` : ""}${before ? ` (${before} from before versions were recorded)` : ""}.` : "Nothing has been made from it yet.";
};
interface VersionRow { version: number; version_major?: number | null; version_minor?: number | null; created_at: string; name: string; title?: string }
type FormNote = { file?: string; path?: string; changes?: string[]; restoredFrom?: number } | null;
type Snapshot = TemplateParts & { kind?: string; name?: string; source_path?: string | null; form?: unknown; version_major?: number; version_minor?: number; form_note?: FormNote };

// rule-policy: technical document-versions 2026-12-24 owner (DOCUMENT-VERSIONS): date display format; no configurable value.
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });
const fileName = (t: SigningTemplate, v: number) => `${t.name.replace(/[^\w .-]+/g, "").trim() || "document"} v${v}.pdf`;

function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value.
export default function TemplateVersionsDrawer({ template, onClose, onRestored, initialTab, managed = false }: { /** STUDIO-FORMS: managed in Document Studio: an earlier version is brought back there */ managed?: boolean; template: SigningTemplate; onClose: () => void; onRestored: (message: string) => void; initialTab?: "details" | "variables" | "versions" | "used" }) {
  const [versions, setVersions] = useState<VersionRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState<{ version: number; pdf: Uint8Array } | null>(null);
  const [changes, setChanges] = useState<Record<number, { added: string[]; dropped: string[]; form: string[]; note: FormNote }>>({});
  // DYNAMIC-DOCUMENTS: what bringing a version back changes is shown first
  const [asking, setAsking] = useState<{ version: number; label: string; lines: string[] } | null>(null);
  const spec = formSpecOf(template);
  const labels = new Map(spec ? currentFields(spec.sections, null, spec.steps).map((f) => [f.name, f.label]) : []);
  const linesOf = (from: unknown, to: unknown) => { const d = describeChange(readForm(from), readForm(to), (n) => labels.get(n) ?? n); return [...d.added.map((l) => `Asks ${l}`), ...d.removed.map((l) => `No longer asks ${l}`), ...d.changed, ...d.wording]; };
  const versionOf = async (version: number) => { const { data, error: e } = await supabase.rpc("signing_template_version", { p_id: template.id, p_version: version }); if (e) throw new Error(e.message); return data as Snapshot; };
  const [used, setUsed] = useState<WhereUsed | null>(null);
  const current = usedVariables(template);

  const load = useCallback(async () => {
    try { setVersions(await signingAdmin<VersionRow[]>("template_versions", template.id)); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The versions could not be loaded."); setVersions([]); }
  }, [template.id]);
  useEffect(() => { void load(); }, [load, template.version]);
  // DOCUMENT-WHERE-USED: what the document is connected to and what was made from it
  // rules-register: none (read-only view of where a document is used)
  useEffect(() => {
    let live = true;
    void supabase.rpc("signing_template_where_used", { p_id: template.id }).then(({ data }) => { if (live) setUsed((data as WhereUsed | null) ?? null); });
    return () => { live = false; };
  }, [template.id, template.version]);
  const [tab, setTab] = useState<"details" | "variables" | "versions" | "used">(initialTab ?? "versions");
  const [authors, setAuthors] = useState<Record<number, string>>({});
  useEffect(() => {
    let live = true;
    void supabase.rpc("signing_template_version_authors", { p_id: template.id }).then(({ data }) => {
      if (live && Array.isArray(data)) setAuthors(Object.fromEntries((data as { version: number; savedBy: string | null }[]).filter((x) => x.savedBy).map((x) => [x.version, x.savedBy!])));
    });
    return () => { live = false; };
  }, [template.id, template.version]);
  const madeBy = (version: number) => used?.made.byVersion.find((b) => b.version === version)?.n ?? 0;

  const run = async (key: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(key); setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(""); }
  };
  const openFile = (version: number) => run(`file-${version}`, async () => { const { url } = await signingAction<{ url: string }>({ action: "document_form_file", id: template.id, version }); window.open(url, "_blank", "noopener"); });
  const previewOf = async (version: number) => {
    // the enrolment form prints with that version's own fields
    // rule-policy: technical printed-version 2026-12-24 owner (PRINTED-VERSION): the version a document prints; no configurable value.
    if (template.category === "application_form") { const old = await versionOf(version); const form = readForm(old.form); return formPreview({ ...template, title: old.title ?? template.title, body_html: old.body_html, header_html: old.header_html, footer_html: old.footer_html, version, version_major: old.version_major, version_minor: old.version_minor }, form, Object.fromEntries((form?.added ?? []).map((f) => [f.key, sampleAnswer(f)]))); }
    if (agentDocOf(template)) { const old = readForm((await versionOf(version)).form); if (old) return formPreview(template, old, Object.fromEntries(old.added.map((f) => [f.key, sampleAnswer(f)])), version); }
    return pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", id: template.id, version })).pdfBase64);
  };
  const preview = (version: number) => run(`preview-${version}`, async () => setShown({ version, pdf: await previewOf(version) }));
  const save = (version: number) => run(`download-${version}`, async () => {
    if (template.kind === "pdf") {
      // The PDF as it was uploaded for that version (kept: a new upload never replaces the old file).
      const { url } = await signingAction<{ url: string }>({ action: "template_url", id: template.id, version });
      window.open(url, "_blank", "noopener");
    } else download(await previewOf(version), fileName(template, version));
  });
  const compare = (version: number) => run(`compare-${version}`, async () => {
    const data = await versionOf(version);
    const old = data.kind === "pdf" ? [] : usedVariables(data);
    setChanges((c) => ({ ...c, [version]: { added: current.filter((x) => !old.includes(x)), dropped: old.filter((x) => !current.includes(x)), form: linesOf(data.form, template.form), note: data.form_note ?? null } }));
  });
  const ask = (v: VersionRow) => run(`ask-${v.version}`, async () => {
    const old = await versionOf(v.version);
    const was = old.kind === "pdf" ? [] : usedVariables(old);
    setAsking({ version: v.version, label: versionLabel(v), lines: [...linesOf(template.form, old.form), ...was.filter((x) => !current.includes(x)).map((x) => `Fills ${x} again`), ...current.filter((x) => !was.includes(x)).map((x) => `No longer fills ${x}`)] });
  });
  const restore = (version: number) => {
    void run(`restore-${version}`, async () => {
      await signingAdmin("template_restore", template.id, { version, expected_version: template.version });
      setAsking(null);
      onRestored(`Version ${version} was saved again as the newest version.`);
    });
  };

  const fieldsOf = (role: string) => (template.fields ?? []).filter((f) => f.role === role).length;
  const roles = template.roles ?? [];
  const tabs = [["details", "Details"], ["variables", "Variables"], ["versions", "Versions"], ["used", "Where used"]] as const;

  // DOCUMENT-CENTRE (owner 2026-12-24): one drawer per document: Details, Variables, Versions (with who saved each), Where used.
  return (
    <Modal open title={template.name} width="max-w-3xl" onClose={onClose}>
      <div className="space-y-3" data-testid="template-versions">
        <div className="flex gap-1 border-b border-background-200" role="tablist">
          {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-testid={`document-tab-${id}`}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? "border-primary-600 text-foreground-950" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{label}</button>)}
        </div>
        {tab === "details" ? <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1.5 text-sm" data-testid="document-details">
          <dt className="text-foreground-600">Kind</dt><dd>{template.kind === "pdf" ? `PDF, ${template.source_pages ?? "?"} pages` : template.kind === "email" ? "Email" : "Text letter"}</dd>
          {/* // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value. */}
          <dt className="text-foreground-600">Status</dt><dd>{template.status === "archived" ? "Archived" : template.is_default ? "In use (the default)" : "Active"}</dd>
          <dt className="text-foreground-600">Version</dt><dd>{versionLabel(template)} · saved {when(template.updated_at ?? template.created_at ?? new Date().toISOString())}</dd>
          {/* // rule-policy: technical document-centre 2026-12-24 owner (DOCUMENT-CENTRE): read-only document drawer and checks; no configurable value. */}
          <dt className="text-foreground-600">Signed by</dt><dd>{roles.length ? roles.map((r) => `${r.label || r.key}${r.required ? "" : " (optional)"}`).join(", ") : "Nobody signs it"}</dd>
          {template.kind === "pdf" ? <><dt className="text-foreground-600">Boxes on the PDF</dt><dd>{(template.fields ?? []).length} ({fieldsOf("sender")} {brandText("filled by SLIT")}{roles.map((r) => `, ${fieldsOf(r.key)} for ${r.label || r.key}`).join("")})</dd></> : null}
          <dt className="text-foreground-600">Payment</dt><dd>{template.payment_enabled ? "Takes a payment when signed" : "No payment"}</dd>
        </dl> : null}
        {tab === "variables" ? <div className="space-y-2 text-sm" data-testid="document-variables">
          <p className="text-foreground-600">The details this document fills in. A new version of a document in use keeps the ones something needs (names, course, fees, signatures); others may be left out.</p>
          {template.kind === "pdf" ? <p className="text-foreground-700">A PDF fills its boxes: {(template.fields ?? []).filter((f) => f.role === "sender").map((f) => f.label || f.value || f.type).join(", ") || brandText("none filled by SLIT")}.</p>
            : current.length ? <ul className="flex flex-wrap gap-1.5">{current.map((v) => <li key={v}><code className="rounded bg-background-100 px-1.5 py-0.5 text-xs">{v}</code></li>)}</ul>
            : <p className="text-foreground-600">It fills no details.</p>}
        </div> : null}
        {tab === "used" ? (used ? <div className="space-y-2 text-sm" data-testid="template-where-used">
          {used.connections.length ? <ul className="ml-4 list-disc text-foreground-700">{used.connections.map((c) => <li key={c.label}>{c.label}</li>)}</ul>
            // rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
            : <p className="text-foreground-600">Not linked to a payment plan or unit{template.is_default ? "" : ", and not the default"}.</p>}
          <p className="text-foreground-700">{usageLine(used)}</p>
        </div> : <p className="text-sm text-foreground-500">Loading…</p>) : null}
        {tab === "versions" ? <>
        <p className="text-sm text-foreground-600">Every saved version is kept. Letters and requests already made keep the version they were made from.</p>
        {error ? <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{error}</p> : null}
        {versions === null ? <p className="text-sm text-foreground-500">Loading versions…</p>
          : !versions.length ? <p className="text-sm text-foreground-500">No earlier versions are on file for this document.</p>
          : <ul className="divide-y divide-background-200 rounded-md border border-background-200">
            {versions.map((v) => {
              const isCurrent = v.version === template.version;
              const diff = changes[v.version];
              return (
                <li key={v.version} className="px-3 py-2.5" data-testid="template-version-row" data-version={v.version}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground-950">{versionLabel(v)} {isCurrent ? <Badge tone="success">Current</Badge> : null}</p>
                      <p className="truncate text-xs text-foreground-600">{when(v.created_at)}{authors[v.version] ? ` · ${authors[v.version]}` : ""}{madeBy(v.version) ? ` · used for ${madeBy(v.version)} document${madeBy(v.version) === 1 ? "" : "s"}` : ""}{v.name && v.name !== template.name ? ` · named “${v.name}”` : ""}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void preview(v.version)} data-testid="template-version-preview">Preview</Button>
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void save(v.version)} data-testid="template-version-download">Download</Button>
                      {!isCurrent && template.kind !== "pdf" ? <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void compare(v.version)} data-testid="template-version-compare">Compare</Button> : null}
                      {/* // rule-policy: technical document-versions 2026-12-24 owner (DOCUMENT-VERSIONS): an archived document is restored before an earlier version is brought back; display only. */}
                      {!managed && (!isCurrent) ? <Button size="sm" variant="outline" disabled={Boolean(busy) || template.status === "archived"} title={template.status === "archived" ? "Restore the document from the archive first" : undefined}
                        onClick={() => void ask(v)} data-testid="template-version-restore">Bring back</Button> : null}
                    </div>
                  </div>
                  {diff ? <p className="mt-1.5 text-xs text-foreground-700" data-testid="template-version-diff">
                    {diff.note?.file ? <>From {diff.note.file}{diff.note.path ? <> (<button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => void openFile(v.version)}>open</button>)</> : null}. </> : null}{diff.note?.changes?.length ? <>Confirmed changes: {diff.note.changes.join("; ")}. </> : null}
                    {diff.form.length ? <>In the current version: {diff.form.join("; ")}. </> : null}
                    {!diff.added.length && !diff.dropped.length && diff.form.length ? null : !diff.added.length && !diff.dropped.length ? "Fills the same details as the current version (wording or design changed)."
                      : <>{diff.added.length ? <>The current version adds {diff.added.join(", ")}. </> : null}{diff.dropped.length ? <>This version also filled {diff.dropped.join(", ")}.</> : null}</>}
                  </p> : null}
                  {asking?.version === v.version ? <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="template-restore-ask">
                    <p className="font-medium">Bring back {asking.label}? It is saved as a new version, with its wording, form and PDF together. Every version stays on file.</p>
                    {asking.lines.length ? <ul className="ml-4 mt-1 list-disc">{asking.lines.map((l) => <li key={l}>{l}</li>)}</ul> : <p className="mt-1">Only the wording or look changes.</p>}
                    <div className="mt-2 flex gap-2"><Button size="sm" disabled={Boolean(busy)} onClick={() => restore(v.version)} data-testid="template-restore-confirm">Bring back</Button><Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => setAsking(null)}>Cancel</Button></div></div> : null}
                  {shown?.version === v.version ? <div className="mt-2 rounded-md border border-background-200"><PdfPages source={shown.pdf} /></div> : null}
                </li>
              );
            })}
          </ul>}
        </> : null}
      </div>
    </Modal>
  );
}
