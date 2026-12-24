import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import { supabase } from "@/pages/admin/lib/supabase";
import { usedVariables, type TemplateParts } from "@/lib/templateVariablesUsed";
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
  return parts.length ? `Made from it: ${parts.join(", ")}${u.made.lastUsedAt ? `; last ${new Date(u.made.lastUsedAt).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}` : ""}${before ? ` (${before} from before versions were recorded)` : ""}.` : "Nothing has been made from it yet.";
};
interface VersionRow { version: number; created_at: string; name: string; title?: string }
type Snapshot = TemplateParts & { kind?: string; name?: string; source_path?: string | null };

// rule-policy: technical document-versions 2026-12-24 owner (DOCUMENT-VERSIONS): date display format; no configurable value.
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const fileName = (t: SigningTemplate, v: number) => `${t.name.replace(/[^\w .-]+/g, "").trim() || "document"} v${v}.pdf`;

function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function TemplateVersionsDrawer({ template, onClose, onRestored }: { template: SigningTemplate; onClose: () => void; onRestored: (message: string) => void }) {
  const [versions, setVersions] = useState<VersionRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [shown, setShown] = useState<{ version: number; pdf: Uint8Array } | null>(null);
  const [changes, setChanges] = useState<Record<number, { added: string[]; dropped: string[] }>>({});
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
  const madeBy = (version: number) => used?.made.byVersion.find((b) => b.version === version)?.n ?? 0;

  const run = async (key: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(key); setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(""); }
  };
  const previewOf = async (version: number) => pdfBytes((await signingAction<{ pdfBase64: string }>({ action: "template_preview", id: template.id, version })).pdfBase64);
  const preview = (version: number) => run(`preview-${version}`, async () => setShown({ version, pdf: await previewOf(version) }));
  const save = (version: number) => run(`download-${version}`, async () => {
    if (template.kind === "pdf") {
      // The PDF as it was uploaded for that version (kept: a new upload never replaces the old file).
      const { url } = await signingAction<{ url: string }>({ action: "template_url", id: template.id, version });
      window.open(url, "_blank", "noopener");
    } else download(await previewOf(version), fileName(template, version));
  });
  const compare = (version: number) => run(`compare-${version}`, async () => {
    const { data, error: e } = await supabase.rpc("signing_template_version", { p_id: template.id, p_version: version });
    if (e) throw new Error(e.message);
    const old = (data as Snapshot).kind === "pdf" ? [] : usedVariables(data as Snapshot);
    setChanges((c) => ({ ...c, [version]: { added: current.filter((x) => !old.includes(x)), dropped: old.filter((x) => !current.includes(x)) } }));
  });
  const restore = (version: number) => {
    if (!window.confirm(`Bring back version ${version} of “${template.name}”? It is saved as a new version; every version stays on file.`)) return;
    void run(`restore-${version}`, async () => {
      await signingAdmin("template_restore", template.id, { version });
      onRestored(`Version ${version} was saved again as the newest version.`);
    });
  };

  return (
    <Modal open title={`Versions · ${template.name}`} width="max-w-3xl" onClose={onClose}>
      <div className="space-y-3" data-testid="template-versions">
        <p className="text-sm text-foreground-600">Every saved version is kept. Letters and requests already made keep the version they were made from.</p>
        {used ? <div className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm" data-testid="template-where-used">
          <p className="font-semibold text-foreground-950">Where used</p>
          {used.connections.length ? <ul className="ml-4 list-disc text-foreground-700">{used.connections.map((c) => <li key={c.label}>{c.label}</li>)}</ul>
            // rule-policy: technical document-where-used 2026-12-24 owner (DOCUMENT-WHERE-USED): read-only display of where a document is used; no configurable value.
            : <p className="text-foreground-600">Not linked to a payment plan or unit{template.is_default ? "" : ", and not the default"}.</p>}
          <p className="mt-1 text-xs text-foreground-600">{usageLine(used)}</p>
        </div> : null}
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
                      <p className="text-sm font-semibold text-foreground-950">v{v.version} {isCurrent ? <Badge tone="success">Current</Badge> : null}</p>
                      <p className="truncate text-xs text-foreground-600">{when(v.created_at)}{madeBy(v.version) ? ` · used for ${madeBy(v.version)} document${madeBy(v.version) === 1 ? "" : "s"}` : ""}{v.name && v.name !== template.name ? ` · named “${v.name}”` : ""}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void preview(v.version)} data-testid="template-version-preview">Preview</Button>
                      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void save(v.version)} data-testid="template-version-download">Download</Button>
                      {!isCurrent && template.kind !== "pdf" ? <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void compare(v.version)} data-testid="template-version-compare">Compare</Button> : null}
                      {/* // rule-policy: technical document-versions 2026-12-24 owner (DOCUMENT-VERSIONS): an archived document is restored before an earlier version is brought back; display only. */}
                      {!isCurrent ? <Button size="sm" variant="outline" disabled={Boolean(busy) || template.status === "archived"} title={template.status === "archived" ? "Restore the document from the archive first" : undefined}
                        onClick={() => restore(v.version)} data-testid="template-version-restore">Bring back</Button> : null}
                    </div>
                  </div>
                  {diff ? <p className="mt-1.5 text-xs text-foreground-700" data-testid="template-version-diff">
                    {!diff.added.length && !diff.dropped.length ? "Fills the same details as the current version (wording or design changed)."
                      : <>{diff.added.length ? <>The current version adds {diff.added.join(", ")}. </> : null}{diff.dropped.length ? <>This version also filled {diff.dropped.join(", ")}.</> : null}</>}
                  </p> : null}
                  {shown?.version === v.version ? <div className="mt-2 rounded-md border border-background-200"><PdfPages source={shown.pdf} /></div> : null}
                </li>
              );
            })}
          </ul>}
      </div>
    </Modal>
  );
}
