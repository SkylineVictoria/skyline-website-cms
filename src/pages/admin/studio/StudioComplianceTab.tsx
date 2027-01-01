// STUDIO-COMPLIANCE (owner 2026-12-26): the compliance matrix of one document: every requirement that applies, the regulation and
// policy versions behind it, and the reviewer's decision. A document is never called compliant by the system: a person decides each row.
// rule-policy: technical studio-compliance 2026-12-26 owner (STUDIO-COMPLIANCE): the compliance review screen; display and steps the server enforces.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import HowTo from "@/components/ui/HowTo";
import type { StudioItem } from "@/lib/studioApi";
import { STATUS_LABEL, VERIFY_LABEL, blocks, compliance, type Matrix, type MatrixRow, type MatrixStatus } from "@/lib/studioCompliance";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const DECISIONS: MatrixStatus[] = ["verified", "requires_review", "missing", "conflicting", "not_applicable"];

export default function StudioComplianceTab({ item, people, onChanged, onOpen }: { item: StudioItem; people: Record<string, string>; onChanged: () => Promise<void> | void; onOpen?: (id: string) => void }) {
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ row: MatrixRow; status: MatrixStatus; section: string; decision: string; outstanding: string; policy: string } | null>(null);
  const load = useCallback(async () => { try { setMatrix(await compliance<Matrix>("matrix", { item: item.id })); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The compliance review could not be loaded."); } }, [item.id]);
  useEffect(() => { void load(); }, [load]);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await work(); await load(); await onChanged(); return true; } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); return false; } finally { setBusy(false); }
  };
  if (!matrix) return error ? <p role="alert" className="text-sm text-amber-900">{error}</p> : <p className="text-sm text-foreground-500">Loading…</p>;
  const ctx = matrix.context as { student_type?: string; cricos?: boolean; under_18?: boolean };
  const setCtx = (patch: Record<string, unknown>) => { const next = { ...matrix.context, ...patch }; for (const k of Object.keys(next)) if (next[k] === "" || next[k] === undefined) delete next[k]; void run(() => compliance("context", { item: item.id, context: next })); };
  const open = matrix.rows.filter(blocks);
  return <div className="space-y-4" data-testid="studio-compliance">
    <HowTo testId="studio-compliance-help" intro="This lists the regulatory requirements that apply to this document, taken from the Regulatory Register. A reviewer decides each one; the system never marks a document compliant by itself."
      items={[{ name: "Who the document is for", does: "Answer these so only the requirements that really apply are listed. A question left open cannot rule a requirement out, so it stays listed." },
        { name: "Verified", does: "You checked that the document meets the requirement, and say where (the section). Only possible when the source itself has been verified in the register." },
        { name: "Not applicable", does: "The requirement does not apply to this document: say why." },
        { name: "Requires review / Missing / Conflicting", does: "Something still has to be done: write what is outstanding. These stop the document from being published." },
        { name: "Goes stale", does: "When the regulation or the linked policy gets a new version, the decision shows Requires review again until someone looks at it." }]} />
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="compliance-error">{error}</p> : null}
    <section className="grid gap-2 rounded-md border border-background-200 p-3 text-sm sm:grid-cols-3" data-testid="compliance-context">
      <p className="sm:col-span-3 font-semibold text-foreground-800">Who the document is for{matrix.doc_type ? <span className="ml-2 font-normal text-foreground-600">Document type: {matrix.doc_type}</span> : <span className="ml-2 font-normal text-amber-800">No document type yet (set it under Relationships)</span>}</p>
      <label>Students<select className={FIELD} value={ctx.student_type ?? ""} disabled={busy} onChange={(e) => setCtx({ student_type: e.target.value })} data-testid="compliance-students"><option value="">Not answered</option><option value="international">Overseas students</option><option value="domestic">Domestic students</option></select></label>
      <label>CRICOS course<select className={FIELD} value={ctx.cricos === undefined ? "" : String(ctx.cricos)} disabled={busy} onChange={(e) => setCtx({ cricos: e.target.value === "" ? "" : e.target.value === "true" })}><option value="">Not answered</option><option value="true">Yes</option><option value="false">No</option></select></label>
      <label>Students under 18<select className={FIELD} value={ctx.under_18 === undefined ? "" : String(ctx.under_18)} disabled={busy} onChange={(e) => setCtx({ under_18: e.target.value === "" ? "" : e.target.value === "true" })}><option value="">Not answered</option><option value="true">Yes</option><option value="false">No</option></select></label>
    </section>
    {matrix.rows.length ? <p className={`rounded-md border p-2 text-sm ${open.length ? "border-amber-300 bg-amber-50 text-amber-900" : "border-green-300 bg-green-50 text-green-900"}`} data-testid="compliance-summary">
      {open.length ? `${open.length} mandatory requirement${open.length === 1 ? "" : "s"} still need${open.length === 1 ? "s" : ""} a decision${matrix.required ? ": the document cannot be published until then." : "."}` : "Every mandatory requirement has a current decision by a reviewer."}</p>
      : <p className="text-sm text-foreground-500" data-testid="compliance-none">No requirement in the Regulatory Register applies to this document yet. Add sources and requirements under Shared Content › Regulatory requirements.</p>}
    <ul className="space-y-2">{matrix.rows.map((r) => <li key={r.requirement} className="space-y-1 rounded-md border border-background-200 p-3 text-sm" data-testid="compliance-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_LABEL[r.status].tone}`} data-testid="compliance-status">{STATUS_LABEL[r.status].label}</span>
        <span className="font-medium text-foreground-900">{r.title}</span><span className="rounded-full bg-background-100 px-2 py-0.5 text-xs">{r.obligation === "mandatory" ? "Mandatory" : "Guidance"}</span>
        <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => setEditing({ row: r, status: r.row?.status && DECISIONS.includes(r.row.status) ? r.row.status : "requires_review", section: r.row?.section ?? "", decision: r.row?.decision ?? "", outstanding: r.row?.outstanding ?? "", policy: r.row?.policy_item ?? r.policies[0]?.item ?? "" })} data-testid="compliance-decide">{r.row ? "Review again" : "Decide"}</Button></div>
      <p className="text-xs text-foreground-700"><a href={r.source_url} target="_blank" rel="noopener noreferrer" className="text-primary-700 underline">{r.source_title}</a> · {r.clause_ref} · version {r.source_version_label} ({VERIFY_LABEL[r.source_verification].toLowerCase()})</p>
      <p className="text-xs text-foreground-600">Applies because: {r.reason}.</p>
      <p className="text-xs text-foreground-700">Policy: {r.policies.length ? r.policies.map((p, i) => <span key={p.item}>{i ? ", " : ""}{onOpen ? <button type="button" className="text-primary-700 underline" onClick={() => onOpen(p.item)}>{p.name}</button> : p.name} {p.number ? <span className="font-mono">{p.number}</span> : <span className="text-amber-800">(not published)</span>}</span>) : <span className="text-amber-800">none linked in the register</span>}</p>
      {r.row ? <p className="text-xs text-foreground-600">{r.stale ? "Earlier decision (now stale): " : "Decision: "}{STATUS_LABEL[r.row.status].label}{r.row.section ? ` · section: ${r.row.section}` : ""}{r.row.decision ? ` · ${r.row.decision}` : ""}{r.row.outstanding ? ` · outstanding: ${r.row.outstanding}` : ""} · {people[r.row.decided_by] ?? "Someone"}, {new Date(r.row.decided_at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() })}</p> : null}
      {editing?.row.requirement === r.requirement ? <div className="mt-2 space-y-2 rounded-md border border-primary-200 bg-primary-50 p-3" data-testid="compliance-form">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs">Decision<select className={FIELD} value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as MatrixStatus })} data-testid="compliance-form-status">{DECISIONS.map((s) => <option key={s} value={s} disabled={s === "verified" && r.source_verification !== "verified"}>{STATUS_LABEL[s].label}{s === "verified" && r.source_verification !== "verified" ? " (verify the source first)" : ""}</option>)}</select></label>
          <label className="text-xs">Policy it relies on<select className={FIELD} value={editing.policy} onChange={(e) => setEditing({ ...editing, policy: e.target.value })}><option value="">None</option>{r.policies.map((p) => <option key={p.item} value={p.item} disabled={!p.version}>{p.name}{p.number ? ` ${p.number}` : " (not published)"}</option>)}</select></label>
        </div>
        <label className="block text-xs">Where the document answers it (section)<input className={FIELD} value={editing.section} maxLength={300} onChange={(e) => setEditing({ ...editing, section: e.target.value })} data-testid="compliance-form-section" /></label>
        <label className="block text-xs">{editing.status === "not_applicable" ? "Why it does not apply (needed)" : "Reviewer's note"}<textarea className={FIELD} rows={2} maxLength={2000} value={editing.decision} onChange={(e) => setEditing({ ...editing, decision: e.target.value })} data-testid="compliance-form-note" /></label>
        {editing.status !== "verified" && editing.status !== "not_applicable" ? <label className="block text-xs">What is outstanding<input className={FIELD} value={editing.outstanding} maxLength={1000} onChange={(e) => setEditing({ ...editing, outstanding: e.target.value })} /></label> : null}
        <div className="flex gap-2"><Button size="sm" disabled={busy || (editing.status === "not_applicable" && editing.decision.trim().length < 3)} title={editing.status === "not_applicable" && editing.decision.trim().length < 3 ? "Say why it does not apply" : undefined}
          onClick={() => void run(() => compliance("decide", { item: item.id, requirement: r.requirement, status: editing.status, section: editing.section, decision: editing.decision, outstanding: editing.outstanding, ...(editing.policy ? { policy: editing.policy } : {}) })).then((ok) => { if (ok) setEditing(null); })} data-testid="compliance-form-save">Record the decision</Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button></div>
      </div> : null}
    </li>)}</ul>
  </div>;
}
